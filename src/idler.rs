//! Idles one game of the user's choice through ArchiSteamFarm (ASF), if that is on this PC.
//!
//! ASF is a program of its own that signs in to Steam and says that a game is running. It is steered through its web
//! interface, which answers only on this PC. Nothing here runs before the logo menu opens or while no game idles.
use crate::{css::percent, engine, http, paths::{read_text, write_atomic, Paths}, win};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, io, os::windows::process::CommandExt, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{atomic::{AtomicBool, Ordering::Relaxed}, Mutex, MutexGuard, OnceLock}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

const PROGRAM: &str = "ArchiSteamFarm.exe";
const DEFAULT_PORT: u16 = 1242;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// ASF may first have to unpack itself or an update, then sign in.
const START_TIMEOUT: Duration = Duration::from_secs(180);
const ASK_AGAIN: Duration = Duration::from_secs(1);
/// What Windows calls a connection that is reset, or closed, before the answer.
const BROKE_OFF: [i32; 2] = [12030, 12152];
/// About three seconds after signing in ASF turns to the game in its own settings, on top of the chosen one.
const SETTLE: Duration = Duration::from_secs(6);
const CHECK_EVERY: Duration = Duration::from_secs(60);
/// So many checks in a row without an answer mean that ASF was closed, not that it restarts for an update.
const GONE_AFTER: u32 = 5;
/// ASF does not tell which game runs, so the choice is repeated now and then even if nothing seemed to happen.
const REPEAT_EVERY: u32 = 15;
const LOOK_AGAIN: Duration = Duration::from_secs(600);
/// Big folders on the system drive that nobody unpacks a program into.
const SKIPPED: [&str; 5] = ["Windows", "Users", "ProgramData", "$Recycle.Bin", "System Volume Information"];

/// For tests and copies with a home of their own: the only folder ASF may be in, or none.
pub static ONLY: OnceLock<Option<PathBuf>> = OnceLock::new();
/// Held while something is started or stopped, so that two clicks cannot cross.
static BUSY: Mutex<()> = Mutex::new(());
static KEEPING: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Game {
    app: u32, name: String,
    /// Seconds since 1970.
    since: u64,
    /// The account's name within ASF.
    bot: String,
    /// ASF runs only because of us, so it also ends with the game.
    ours: bool,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved { folder: Option<PathBuf>, game: Option<Game> }

/// One account in ASF. Everything else it tells about an account is not even read.
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
struct Bot { #[serde(rename = "s_SteamID")] id: String, keep_running: bool, is_connected_and_logged_on: bool, is_playing_possible: bool, required_input: Value, cards_farmer: Farmer }
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
struct Farmer { paused: bool }
type Bots = BTreeMap<String, Bot>;

#[derive(Debug, PartialEq)]
enum Turn { Ready(String), Start(String), Wait }

fn other(e: impl Into<String>) -> io::Error { io::Error::other(e.into()) }
fn file(p: &Paths) -> PathBuf { p.local.join("idler.json") }
fn load(p: &Paths) -> Saved { read_text(&file(p)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default() }
fn save(p: &Paths, change: impl FnOnce(&mut Saved)) -> io::Result<()> {
    static TURN: Mutex<()> = Mutex::new(());
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load(p);
    change(&mut s);
    write_atomic(&file(p), &serde_json::to_vec(&s)?)
}

/// The game that idles, for the picker.
pub fn state(p: &Paths) -> Value { load(p).game.map_or(Value::Null, |g| json!({ "app": g.app, "name": g.name, "since": g.since })) }
/// What the entry in the logo menu says; null leaves it out, because ASF is not on this PC.
pub fn label(p: &Paths) -> Value {
    if find(p).is_none() { return Value::Null; }
    load(p).game.map_or("Idle a game".into(), |g| format!("Idling {}", g.name).into())
}

/// Lets `app` idle, instead of whatever does so now.
pub fn start(p: &Paths, app: u32, name: &str) -> io::Result<()> {
    let _busy = busy()?;
    let asf = Asf::open(p)?;
    let before = load(p).game;
    let (child, ours) = if asf.answers()? { (None, before.is_some_and(|g| g.ours)) } else { (Some(asf.launch()?), true) };
    let launched = child.is_some();
    let played = asf.sign_in().and_then(|(bot, waited)| {
        asf.play(&bot, app)?;
        if launched || waited { std::thread::sleep(SETTLE); asf.play(&bot, app)?; }
        Ok(bot)
    });
    let bot = match played {
        Ok(bot) => bot,
        Err(e) => { if let Some(child) = child { asf.close(child); } return Err(e) }
    };
    let since = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    save(p, |s| s.game = Some(Game { app, name: name.to_owned(), since, bot, ours }))?;
    keep(p.clone());
    Ok(())
}

/// Ends the idling. An ASF that was running before goes back to what its own settings say.
pub fn stop(p: &Paths) -> io::Result<()> {
    let _busy = busy()?;
    let Some(game) = load(p).game else { return Ok(()) };
    let asf = Asf::open(p)?;
    if asf.answers()? {
        // An error may come after the fact, so what counts is whether it still idles.
        let paused = || Ok::<_, io::Error>(asf.bots()?.get(&game.bot).is_some_and(|b| b.cards_farmer.paused));
        if game.ours {
            if let Err(e) = asf.call("POST", "ASF/Exit", None) { if asf.answers()? { return Err(e); } }
        } else if paused()? {
            if let Err(e) = asf.call("POST", &format!("Bot/{}/Resume", percent(&target(&game.bot))), None) { if paused()? { return Err(e); } }
        }
    }
    save(p, |s| s.game = None)
}

fn busy() -> io::Result<MutexGuard<'static, ()>> { BUSY.try_lock().map_err(|_| other("Still busy with the last click. Try again in a moment.")) }

/// Keeps the chosen game selected: after a lost connection, an update of ASF or a game the user played in between,
/// ASF turns to its own settings again. Does nothing if no game idles.
pub fn keep(p: Paths) {
    if load(&p).game.is_none() || KEEPING.swap(true, Relaxed) { return; }
    engine::spawn("idler", move || {
        let (mut silent, mut round, mut lapsed) = (0, 0, true);
        loop {
            std::thread::sleep(CHECK_EVERY);
            // Whoever holds this is choosing a game right now.
            let Ok(_busy) = BUSY.try_lock() else { continue };
            let Some(game) = load(&p).game else { break };
            round += 1;
            match Asf::open(&p).and_then(|asf| asf.repeat(&game, lapsed || round % REPEAT_EVERY == 0)) {
                Ok(fine) => (silent, lapsed) = (0, !fine),
                Err(e) => {
                    (silent, lapsed) = (silent + 1, true);
                    if silent < GONE_AFTER { continue; }
                    crate::log!("idling {} ended: {e}", game.name);
                    if let Err(e) = save(&p, |s| s.game = None) { crate::log!("idler: {e}"); }
                    break;
                }
            }
        }
        KEEPING.store(false, Relaxed);
        // A game may have been chosen just before the line above.
        keep(p);
    });
}

struct Asf { folder: PathBuf, api: String }
impl Asf {
    fn open(p: &Paths) -> io::Result<Self> {
        let folder = find(p).ok_or_else(|| other("ArchiSteamFarm is no longer on this PC."))?;
        let config = read_text(&folder.join("config").join("IPC.config")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
        Ok(Self { api: format!("{}{}/Api/", http::LOCAL, port(&config)), folder })
    }

    /// Runs one call and gives its result, or ASF's own words for what went wrong.
    fn call(&self, method: &str, path: &str, body: Option<Value>) -> io::Result<Value> {
        let (url, headers, body) = (format!("{}{path}", self.api), [("Content-Type".to_owned(), "application/json".to_owned())], body.map_or(String::new(), |b| b.to_string()));
        let send = || http::send(&http::Request { method, url: &url, headers: &headers, body: body.as_bytes(), follow: false });
        let broke_off = |e: &io::Error| e.raw_os_error().is_some_and(|c| BROKE_OFF.contains(&c));
        // Once more, because a busy PC now and then drops a connection halfway.
        let sent = send().or_else(|e| if broke_off(&e) { std::thread::sleep(ASK_AGAIN); send() } else { Err(e) });
        let (status, answer) = sent.map_err(|e| if broke_off(&e) { other("The connection to ArchiSteamFarm broke off. Try again.") } else { e })?;
        if matches!(status, 401 | 403) { return Err(io::Error::new(io::ErrorKind::PermissionDenied, "ArchiSteamFarm wants its IPC password, which SteamThing cannot give.")); }
        let mut v: Value = serde_json::from_slice(&answer).map_err(|_| other(format!("ArchiSteamFarm answered with error {status}.")))?;
        if v["Success"] != true { return Err(other(format!("ArchiSteamFarm: {}", v["Message"].as_str().unwrap_or("it did not work")))); }
        Ok(v["Result"].take())
    }
    /// Whether ASF runs. One that runs but refuses to talk is an error.
    fn answers(&self) -> io::Result<bool> { match self.call("GET", "ASF", None) { Ok(_) => Ok(true), Err(e) if e.kind() == io::ErrorKind::PermissionDenied => Err(e), Err(_) => Ok(false) } }
    fn bots(&self) -> io::Result<Bots> { Ok(serde_json::from_value(self.call("GET", "Bot/ASF", None)?)?) }

    /// Starts ASF without a window. `--service` keeps it from waiting for something to be typed.
    fn launch(&self) -> io::Result<Child> {
        win::keep_streams();
        Command::new(self.folder.join(PROGRAM)).arg("--service").current_dir(&self.folder)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).spawn()
    }
    /// Ends an ASF that was launched for nothing.
    fn close(&self, mut child: Child) {
        if self.call("POST", "ASF/Exit", None).is_err() { let _ = child.kill(); }
    }

    /// Waits until the account Steam uses is signed in, and gives its name in ASF and whether that took any waiting.
    fn sign_in(&self) -> io::Result<(String, bool)> {
        let (from, mut waited, mut asked) = (Instant::now(), false, false);
        loop {
            let last = match self.bots() {
                Ok(bots) => match choose(&bots, win::steam_account())? {
                    Turn::Ready(bot) => return Ok((bot, waited)),
                    Turn::Start(bot) if !asked => { asked = true; self.call("POST", &format!("Bot/{}/Start", percent(&target(&bot))), None).err() }
                    _ => None,
                },
                Err(e) if e.kind() == io::ErrorKind::PermissionDenied => return Err(e),
                Err(e) => Some(e),
            };
            if from.elapsed() > START_TIMEOUT { return Err(last.unwrap_or_else(|| other("ArchiSteamFarm could not sign in to Steam. Open it once to see why."))); }
            waited = true;
            std::thread::sleep(ASK_AGAIN);
        }
    }

    fn play(&self, bot: &str, app: u32) -> io::Result<()> {
        let said = self.call("POST", "Command", Some(json!({ "Command": format!("play {} {app}", target(bot)) })))?;
        // The answer is a sentence in the user's language, but a chosen game always pauses the automatic choice.
        if self.bots()?.get(bot).is_some_and(|b| b.cards_farmer.paused) { return Ok(()); }
        Err(other(format!("ArchiSteamFarm: {}", said.as_str().unwrap_or("it did not work").trim())))
    }
    /// Chooses the game once more if it may have been dropped. False while the account is signed out or in another game.
    fn repeat(&self, game: &Game, lapsed: bool) -> io::Result<bool> {
        let bots = self.bots()?;
        let bot = bots.get(&game.bot).ok_or_else(|| other("its account is no longer in ArchiSteamFarm"))?;
        if !bot.is_connected_and_logged_on || !bot.is_playing_possible { return Ok(false); }
        if lapsed || !bot.cards_farmer.paused { self.play(&game.bot, game.app)?; }
        Ok(true)
    }
}

/// Which account to use, and what is still missing. `me` is the one Steam is signed in with.
fn choose(bots: &Bots, me: Option<u64>) -> io::Result<Turn> {
    let mine = |b: &Bot| me.is_none_or(|me| b.id == me.to_string());
    let (name, bot) = match bots.iter().find(|(_, b)| me.is_some() && mine(b)).or_else(|| bots.iter().next().filter(|_| bots.len() == 1)) {
        Some(found) => found,
        None if bots.is_empty() => return Err(other("ArchiSteamFarm has no account yet. Open it and add yours first.")),
        // An account has no number until it is signed in.
        None if bots.values().any(|b| b.keep_running && !b.is_connected_and_logged_on) => return Ok(Turn::Wait),
        None => return Err(other("None of the accounts in ArchiSteamFarm is the one Steam uses.")),
    };
    if !matches!(&bot.required_input, Value::Null) && bot.required_input != 0 && bot.required_input != "None" {
        return Err(other("ArchiSteamFarm needs you to sign in again. Open it yourself once, sign in, then try again."));
    }
    if !bot.keep_running { return Ok(Turn::Start(name.clone())); }
    if !bot.is_connected_and_logged_on { return Ok(Turn::Wait); }
    if !mine(bot) { return Err(other("ArchiSteamFarm uses another account than Steam.")); }
    Ok(Turn::Ready(name.clone()))
}

/// An account's name as ASF takes it. It splits what it is told at spaces and commas and gives dots and @ a meaning of their
/// own, so any but a plain name goes as a pattern that matches only that name.
fn target(bot: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '_';
    if bot.chars().all(plain) { return bot.to_owned(); }
    let letter = |c: u16| match char::from_u32(c.into()) { Some(c) if plain(c) => c.to_string(), _ => format!("\\u{c:04X}") };
    format!("r!^{}$", bot.encode_utf16().map(letter).collect::<String>())
}

/// The port in ASF's own IPC settings, if someone changed it.
fn port(config: &Value) -> u16 {
    config["Kestrel"]["Endpoints"].as_object().into_iter().flatten()
        .filter_map(|(_, e)| e["Url"].as_str()?.strip_prefix("http://")?.trim_end_matches('/').rsplit_once(':')?.1.parse().ok())
        .next().unwrap_or(DEFAULT_PORT)
}

/// The folder ASF is in. Remembered once found; until then the likely places are searched at most every few minutes.
fn find(p: &Paths) -> Option<PathBuf> {
    static LOOKED: Mutex<Option<Instant>> = Mutex::new(None);
    let has = |d: &PathBuf| d.join(PROGRAM).is_file();
    if let Some(only) = ONLY.get() { return only.clone().filter(has); }
    if let Some(known) = load(p).folder.filter(has) { return Some(known); }
    let mut looked = LOOKED.lock().unwrap_or_else(|e| e.into_inner());
    if looked.is_some_and(|t| t.elapsed() < LOOK_AGAIN) { return None; }
    let found = search(&places(), &win::drives()).into_iter().max_by_key(|d| fs::metadata(d.join("config")).and_then(|m| m.modified()).ok());
    *looked = found.is_none().then(Instant::now);
    let folder = found?;
    if let Err(e) = save(p, |s| s.folder = Some(folder.clone())) { crate::log!("idler: {e}"); }
    Some(folder)
}

/// Where people unpack programs. ASF has no installer that would tell.
fn places() -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let (user, local) = (env("USERPROFILE"), env("LOCALAPPDATA"));
    let within = |d: &Option<PathBuf>, name: &str| d.as_ref().map(|d| d.join(name));
    [within(&user, "Desktop"), within(&user, "Downloads"), within(&user, "Documents"), within(&local, "Programs"), env("ProgramFiles"), env("ProgramFiles(x86)"), env("APPDATA"), user, local].into_iter().flatten().collect()
}

/// Every folder with ASF directly in one of `places`, or up to two levels down in one of `drives`.
fn search(places: &[PathBuf], drives: &[PathBuf]) -> Vec<PathBuf> {
    let folders = |d: &Path| -> Vec<PathBuf> { fs::read_dir(d).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect() };
    let skipped = |d: &PathBuf| d.file_name().is_some_and(|n| SKIPPED.iter().any(|s| n.eq_ignore_ascii_case(s)));
    let mut all: Vec<PathBuf> = places.iter().flat_map(|d| folders(d)).collect();
    for top in drives.iter().flat_map(|d| folders(d)).filter(|d| !skipped(d) && !places.contains(d)) { all.extend(folders(&top)); all.push(top); }
    all.retain(|d| d.join(PROGRAM).is_file());
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    const ME: u64 = 76_561_197_960_265_729;
    fn bots(v: Value) -> Bots { serde_json::from_value(v).unwrap() }

    #[test]
    fn the_account_steam_uses_is_chosen_once_it_is_ready() {
        let two = |on: bool| bots(json!({ "alt": { "s_SteamID": "5", "KeepRunning": true, "IsConnectedAndLoggedOn": true }, "me": { "s_SteamID": if on { ME.to_string() } else { "0".into() }, "KeepRunning": true, "IsConnectedAndLoggedOn": on } }));
        assert_eq!(choose(&two(true), Some(ME)).unwrap(), Turn::Ready("me".into()));
        assert_eq!(choose(&two(false), Some(ME)).unwrap(), Turn::Wait);
        let one = |id: &str, run: bool, on: bool, input: Value| bots(json!({ "b": { "s_SteamID": id, "KeepRunning": run, "IsConnectedAndLoggedOn": on, "RequiredInput": input } }));
        assert_eq!(choose(&one("0", false, false, json!(0)), Some(ME)).unwrap(), Turn::Start("b".into()));
        assert_eq!(choose(&one("0", true, false, json!(0)), Some(ME)).unwrap(), Turn::Wait);
        assert_eq!(choose(&one("5", true, true, json!(0)), None).unwrap(), Turn::Ready("b".into()));
    }

    #[test]
    fn what_the_user_has_to_fix_is_said() {
        let says = |b: Value, words: &str| assert!(choose(&bots(b), Some(ME)).unwrap_err().to_string().contains(words), "{words}");
        says(json!({}), "no account yet");
        says(json!({ "b": { "s_SteamID": "5", "KeepRunning": true, "IsConnectedAndLoggedOn": true } }), "another account");
        says(json!({ "b": { "s_SteamID": "0", "RequiredInput": 2 } }), "sign in again");
        says(json!({ "b": { "s_SteamID": "0", "RequiredInput": "Password" } }), "sign in again");
        says(json!({ "a": { "s_SteamID": "5" }, "b": { "s_SteamID": "6" } }), "None of the accounts");
    }

    #[test]
    fn account_names_reach_asf_in_one_piece() {
        assert_eq!(target("Main_1"), "Main_1");
        assert_eq!(target("my bot"), "r!^my\\u0020bot$");
        assert_eq!(target("a..b,\u{e9}"), "r!^a\\u002E\\u002Eb\\u002C\\u00E9$");
    }

    /// Run by hand with ASF_DIR set to a folder with ASF and two accounts, "my bot" and "other", without a sign-in.
    #[test]
    #[ignore = "needs a real ArchiSteamFarm"]
    fn the_real_asf_understands_every_call() {
        let folder = PathBuf::from(std::env::var_os("ASF_DIR").expect("ASF_DIR"));
        let api = format!("{}{}/Api/", http::LOCAL, port(&serde_json::from_str(&read_text(&folder.join("config/IPC.config")).unwrap()).unwrap()));
        let asf = Asf { folder, api };
        assert!(!asf.answers().unwrap());
        let child = asf.launch().unwrap();
        while !asf.answers().unwrap() { std::thread::sleep(ASK_AGAIN); }
        let bots = asf.bots().unwrap();
        assert!(bots.len() == 2 && bots["my bot"].id == "0" && !bots["my bot"].keep_running && bots["my bot"].required_input == 0);
        for (path, bot) in [("Resume", "my bot"), ("Resume", "other")] {
            let said = asf.call("POST", &format!("Bot/{}/{path}", percent(&target(bot))), None).unwrap_err().to_string();
            assert!(!said.contains("find") && !said.contains("404"), "{bot}: {said}");
            println!("{bot}: {said}");
        }
        assert!(asf.call("POST", "Bot/nobody/Resume", None).unwrap_err().to_string().contains("nobody"));
        let said = asf.play("my bot", 10).unwrap_err().to_string();
        assert!(said.contains("<my bot>") && !said.contains("<other>"), "{said}");
        println!("play: {said}");
        asf.call("POST", &format!("Bot/{}/Start", percent(&target("my bot"))), None).unwrap();
        let end = Instant::now() + Duration::from_secs(40);
        let said = loop { match choose(&asf.bots().unwrap().into_iter().filter(|(n, _)| n == "my bot").collect(), None) { Err(e) => break e.to_string(), Ok(t) => assert!(Instant::now() < end, "{t:?}") } std::thread::sleep(ASK_AGAIN); };
        assert!(said.contains("sign in again"), "{said}");
        asf.close(child);
        std::thread::sleep(Duration::from_secs(4));
        assert!(!asf.answers().unwrap());
    }

    /// A program that cuts the first `cuts` connections and answers the others. Gives what a call to it says and how many came.
    fn call_through_cuts(cuts: usize) -> (io::Result<Value>, usize) {
        use std::io::{Read, Write};
        const ANSWER: &str = r#"{"Success":true,"Result":7}"#;
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let asf = Asf { folder: PathBuf::new(), api: format!("{}{}/Api/", http::LOCAL, server.local_addr().unwrap().port()) };
        let count = std::thread::spawn(move || {
            for n in 1.. {
                let mut s = server.accept().unwrap().0;
                let mut request = [0u8; 4096];
                // Closing without reading everything resets the connection; every other time it just closes.
                let got = if n % 2 == 1 { s.read(&mut request).unwrap() } else { s.read(&mut request[..8]).unwrap() };
                if request[..got].starts_with(b"GET /end") { return n - 1; }
                if n > cuts { while !request.contains(&b'}') { s.read(&mut request).unwrap(); } write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{ANSWER}", ANSWER.len()).unwrap(); }
            }
            0
        });
        let said = asf.call("POST", "Command", Some(json!({ "Command": "play" })));
        let _ = http::send(&http::Request { method: "GET", url: &asf.api.replace("Api/", "end"), headers: &[], body: b"", follow: false });
        (said, count.join().unwrap())
    }

    #[test]
    fn a_dropped_connection_is_tried_once_more() {
        let (said, _) = call_through_cuts(1);
        assert_eq!(said.unwrap(), 7);
    }

    #[test]
    fn a_connection_that_keeps_dropping_is_reported_in_plain_words() {
        let (said, _) = call_through_cuts(usize::MAX);
        assert_eq!(said.unwrap_err().to_string(), "The connection to ArchiSteamFarm broke off. Try again.");
    }

    #[test]
    fn a_changed_port_is_read_from_the_settings_of_asf() {
        assert_eq!(port(&Value::Null), DEFAULT_PORT);
        assert_eq!(port(&json!({ "Kestrel": { "Endpoints": { "HTTP": { "Url": "http://localhost:8242/" } } } })), 8242);
        assert_eq!(port(&json!({ "Kestrel": { "Endpoints": { "a": { "Url": "https://*:1" }, "b": { "Url": "http://*:99999" } } } })), DEFAULT_PORT);
    }

    #[test]
    fn asf_is_found_in_likely_places_and_two_levels_down_on_a_drive() {
        let root = std::env::temp_dir().join(format!("steamthing-asf-{}", std::process::id()));
        let (desktop, drive) = (root.join("Desktop"), root.join("drive"));
        let hits = ["Desktop\\any name", "drive\\ASF", "drive\\Games\\ASF"].map(|d| root.join(d));
        let misses = ["Desktop\\a\\too deep", "drive\\Windows\\ASF", "drive\\a\\b\\ASF"].map(|d| root.join(d));
        for d in hits.iter().chain(&misses) { fs::create_dir_all(d).unwrap(); fs::write(d.join(PROGRAM), "").unwrap(); }
        let mut found = search(&[desktop], &[drive]);
        found.sort();
        assert_eq!(found, hits);
        fs::remove_dir_all(root).unwrap();
    }
}
