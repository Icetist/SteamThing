//! One thread owns all state and reacts to events; nothing polls while Steam is running or closed.
use crate::{config::{toggle, Config}, css::{ClassMap, Classes}, http, paths::{read_text, write_atomic, Paths, SHEETS_LINK}, plugin::{self, Plugin}, rules::{Ctx, Matcher, RuleSet, Script}, theme, win, ws};
use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use std::{collections::{HashMap, HashSet}, hash::{DefaultHasher, Hash, Hasher}, io, path::PathBuf, rc::Rc, sync::{atomic::{AtomicU8, AtomicUsize, Ordering::Relaxed}, mpsc::{Receiver, Sender}, Arc}, time::{Duration, Instant, SystemTime}};

const CORE_JS: &str = include_str!("js/core.js");
const API_JS: &str = include_str!("js/api.js");
const PANEL_JS: &str = include_str!("js/panel.js");
const MENU_JS: &str = include_str!("js/menu.js");
const MAIN_WINDOW: &str = "Steam";
/// The menu under the Steam logo.
const LOGO_MENU: &str = "Steam Root Menu";
/// Isolated world, invisible to page scripts.
const WORLD: &str = "steamthing";
const ISOLATED_BINDING: &str = "__stb";
const MAIN_BINDING: &str = "__stm";
const CLASS_URL: &str = "https://api.deckthemes.com/stable.json";
const CLASS_MAX_AGE: Duration = Duration::from_secs(24 * 3600);
const MAX_STORAGE: usize = 4 << 20;
const MAX_FETCHES: usize = 16;
const BLOCKED_AFTER: Duration = Duration::from_secs(20);
const FIRST_RETRY: Duration = Duration::from_millis(50);
const MAX_RETRY: Duration = Duration::from_secs(3);

pub static STATUS: AtomicU8 = AtomicU8::new(WAITING);
pub const WAITING: u8 = 0;
pub const CONNECTED: u8 = 1;
/// Steam runs but its debugging port is closed.
pub const BLOCKED: u8 = 2;

pub enum Msg { Ws(u32, String), Closed(u32, io::Error), Reload, Reply { session: String, context: i64, guard: String, js: String } }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Event<'a> {
    id: Option<u64>,
    #[serde(borrow)] method: Option<&'a str>,
    session_id: Option<&'a str>,
    #[serde(borrow)] params: Option<&'a RawValue>,
    #[serde(borrow)] result: Option<&'a RawValue>,
    #[serde(borrow)] error: Option<&'a RawValue>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Binding<'a> { name: &'a str, payload: String, execution_context_id: i64 }
#[derive(Deserialize)]
struct Call { #[serde(default)] p: String, #[serde(default)] i: u64, m: String, #[serde(default)] a: Value, #[serde(default)] k: String }

#[derive(Default)]
struct Session {
    ctx: Ctx,
    /// Isolated context of the current document; 0 until it reports in.
    iso: i64,
    /// Secret known only to our code in this document's main world; empty until that is in use.
    /// Bindings are also visible to iframes, which cannot read it.
    token: String,
    applied: Option<Vec<u32>>,
    modules: Vec<String>,
    script_keys: Vec<String>,
    core_script: Option<String>,
    /// Linked sheets failed to load here; send the CSS itself.
    inline: bool,
}

/// Everything derived from files on disk.
struct Loaded { cfg: Config, rules: RuleSet, plugins: Vec<Plugin>, cache: HashMap<(Vec<u32>, bool), Rc<Composed>> }
/// Ready-to-send form of a plan, shared by all windows with the same matches.
struct Composed { css: String, /* set when `css` only links to a file */ file: Option<PathBuf>, links: Value, modules: Vec<String>, scripts: Vec<Rc<Script>> }

pub struct Engine { paths: Paths, port: u16, tx: Sender<Msg>, state: Loaded, fetches: Arc<AtomicUsize>, fetching_classes: bool, generation: u32 }

struct Conn { out: ws::Sender, next: u64, sessions: HashMap<String, Session>, targets: HashSet<String>, pending: HashMap<u64, Pending> }

/// Commands whose reply matters.
enum Pending { Core(String), World(String) }

/// Holds only in Steam's own windows.
const CLIENT_GUARD: &str = "self.origin==='https://steamloopback.host'";
fn doc_guard(doc: u32) -> String { format!("globalThis.__stdoc==={doc}") }
fn random_token() -> String {
    // RandomState is seeded by the operating system's random generator.
    let part = || std::hash::BuildHasher::hash_one(&std::hash::RandomState::new(), 0u8);
    format!("{:016x}{:016x}", part(), part())
}

fn quote(s: &str) -> String { serde_json::to_string(s).unwrap_or_default() }

impl Conn {
    fn cmd(&mut self, session: Option<&str>, method: &str, params: &str) -> io::Result<u64> {
        self.next += 1;
        let s = session.map_or(String::new(), |s| format!("\"sessionId\":\"{s}\","));
        self.out.send(&format!("{{\"id\":{},{s}\"method\":\"{method}\",\"params\":{params}}}", self.next))?;
        Ok(self.next)
    }
    /// `context` 0 means the page's main world. `js` is already a JSON string literal.
    fn eval_quoted(&mut self, session: &str, context: i64, js: &str) -> io::Result<()> {
        let c = if context == 0 { String::new() } else { format!("\"contextId\":{context},") };
        self.cmd(Some(session), "Runtime.evaluate", &format!("{{{c}\"silent\":true,\"expression\":{js}}}")).map(drop)
    }
    /// Runs `js` only if `guard` holds in the page. The page may have navigated since we last heard
    /// from it, and context ids repeat, so nothing is ever evaluated unguarded.
    fn eval(&mut self, session: &str, context: i64, guard: &str, js: &str) -> io::Result<()> {
        self.eval_quoted(session, context, &quote(&format!("if({guard}){{{js}\n}}")))
    }
    /// Same for an already quoted script, without copying it twice. `guard` must not need escaping.
    fn eval_shared(&mut self, session: &str, context: i64, guard: &str, quoted: &str) -> io::Result<()> {
        self.eval_quoted(session, context, &format!("\"if({guard}){}", &quoted[1..]))
    }
}

fn load(paths: &Paths, tx: &Sender<Msg>, fetching: &mut bool, previous: Option<Config>) -> Loaded {
    let cfg = Config::load(paths).unwrap_or_else(|e| { crate::log!("{e}; keeping previous settings"); previous.unwrap_or_default() });
    let mut rules = RuleSet::default();
    let themes: Vec<_> = cfg.themes.iter().filter_map(|id| theme::open(paths, id)).collect();
    let plugins: Vec<_> = plugin::scan(paths).into_iter().filter(|p| cfg.plugins.contains(&p.id)).collect();
    let classes = if themes.is_empty() && plugins.is_empty() { String::new() } else { class_table(paths, tx, fetching) };
    let classes = class_map(&classes);
    for t in &themes { t.load(paths, &cfg, &classes, &mut rules); }
    for p in &plugins { p.load(paths, &cfg, Classes { map: &classes, bare: false }, &mut rules); }
    rules.push_css(Matcher::Any, &paths.root, theme::LOOPBACK, "quick.css", None);
    Loaded { cfg, rules, plugins, cache: HashMap::new() }
}

/// Steam looks for a replacement startup movie in a folder of its own; keeps that in line with the enabled plugins.
fn place_startup_movie(paths: &Paths, plugins: &[Plugin]) {
    let movie = plugins.iter().find_map(|p| p.startup_movie(paths));
    if let Err(e) = paths.set_startup_movie(movie.as_deref()) { crate::log!("startup movie: {e}"); }
}

fn inline_css(css: &str, links: &Value) -> String { quote(&format!("__st.css({},{links})", quote(css))) }

/// Saves composed CSS under a name derived from its content and returns its URL.
fn store_sheet(dir: &std::path::Path, css: &str) -> io::Result<(String, PathBuf)> {
    let mut h = DefaultHasher::new();
    css.hash(&mut h);
    let name = format!("{:016x}.css", h.finish());
    let file = dir.join(&name);
    if !file.exists() { write_atomic(&file, css.as_bytes())?; }
    Ok((format!("{}{SHEETS_LINK}/{name}", theme::LOOPBACK), file))
}

/// Old class name -> current one, from DeckThemes. Cached on disk and refreshed daily in the background.
fn class_table(paths: &Paths, tx: &Sender<Msg>, fetching: &mut bool) -> String {
    let file = paths.local.join("classes.txt");
    let fresh = std::fs::metadata(&file).and_then(|m| m.modified()).ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|a| a < CLASS_MAX_AGE);
    if !fresh && !*fetching {
        *fetching = true;
        let (tx, file) = (tx.clone(), file.clone());
        spawn("classes", move || match http::get(CLASS_URL).and_then(|b| {
            write_atomic(&file, compact_classes(&b)?.as_bytes())
        }) {
            Ok(()) => { let _ = tx.send(Msg::Reload); }
            Err(e) => crate::log!("class translations: {e}"),
        });
    }
    read_text(&file).unwrap_or_default()
}

/// Turns the published table into lines of "current name, then every older one", which are far quicker
/// to read back. The table also carries interface texts and unchanged names; those are left out.
fn compact_classes(json: &[u8]) -> io::Result<String> {
    let is_class = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-');
    let raw: HashMap<String, Vec<String>> = serde_json::from_slice(json)?;
    let mut out = String::new();
    for (uid, names) in &raw {
        let Some(latest) = names.last().filter(|n| is_class(n)) else { continue };
        let mut older = names.iter().chain([uid]).filter(|n| *n != latest && is_class(n)).peekable();
        if older.peek().is_none() { continue; }
        out.push_str(latest);
        for n in older { out.push(' '); out.push_str(n); }
        out.push('\n');
    }
    Ok(out)
}

fn class_map(table: &str) -> ClassMap<'_> {
    let mut map = ClassMap::with_capacity(table.len() / 32);
    for line in table.lines() {
        let mut names = line.split(' ');
        if let Some(latest) = names.next() { map.extend(names.map(|n| (n, latest))); }
    }
    map
}

pub fn spawn(name: &str, f: impl FnOnce() + Send + 'static) {
    let r = std::thread::Builder::new().name(name.into()).stack_size(512 << 10).spawn(f);
    if let Err(e) = r { crate::log!("cannot start {name} thread: {e}"); }
}

/// Times the work done per reload and per window, using the current settings.
pub fn bench(paths: &Paths) {
    let (tx, _rx) = std::sync::mpsc::channel();
    let ms = |t: Instant| t.elapsed().as_secs_f64() * 1e3;
    for round in ["cold", "warm"] {
        let t = Instant::now();
        let l = load(paths, &tx, &mut true, None);
        println!("{round}: load {} rules in {:.2} ms", l.rules.rules.len(), ms(t));
        for (title, url, web) in [("Steam", "https://steamloopback.host/index.html", false), ("Root Menu", "about:blank", false),
            ("Steam Big Picture Mode", "about:blank", false), ("", "https://store.steampowered.com/", true)] {
            let ctx = Ctx { title: title.into(), url: url.into(), web, ..Default::default() };
            let t = Instant::now();
            let hits = l.rules.matching(&ctx);
            let matched = ms(t);
            let p = l.rules.plan(&hits, web);
            println!("  {:24} {:3} rules, match {matched:.3} ms, build {:.2} ms, {} KB css, {} scripts", if web { url } else { title }, hits.len(), ms(t) - matched, p.css.len() / 1024, p.modules.len());
        }
    }
}

impl Engine {
    pub fn new(paths: Paths, port: u16, tx: Sender<Msg>) -> Self {
        // Sheets from earlier runs; anything still needed is written again.
        for f in std::fs::read_dir(paths.sheets()).into_iter().flatten().flatten() { let _ = std::fs::remove_file(f.path()); }
        let mut fetching_classes = false;
        let state = load(&paths, &tx, &mut fetching_classes, None);
        place_startup_movie(&paths, &state.plugins);
        Self { paths, port, tx, state, fetches: Arc::default(), fetching_classes, generation: 0 }
    }

    pub fn run(&mut self, rx: &Receiver<Msg>) -> ! {
        let (mut since, mut delay) = (Instant::now(), FIRST_RETRY);
        loop {
            if !win::steam_running() {
                STATUS.store(WAITING, Relaxed);
                win::wait_for_steam_change();
                (since, delay) = (Instant::now(), FIRST_RETRY);
                continue;
            }
            match ws::connect(self.port) {
                Ok((out, input)) => {
                    STATUS.store(CONNECTED, Relaxed);
                    crate::log!("connected to Steam");
                    if let Err(e) = self.serve(rx, out, input) { crate::log!("disconnected: {e}"); }
                    STATUS.store(WAITING, Relaxed);
                    (since, delay) = (Instant::now(), FIRST_RETRY);
                }
                Err(e) => {
                    if since.elapsed() > BLOCKED_AFTER && STATUS.swap(BLOCKED, Relaxed) != BLOCKED {
                        crate::log!("Steam is running but port {} is not available ({e}). Restart Steam once after setup; Millennium must be disabled.", self.port);
                    }
                    std::thread::sleep(delay);
                    delay = (delay * 3 / 2).min(MAX_RETRY);
                }
            }
        }
    }

    fn serve(&mut self, rx: &Receiver<Msg>, out: ws::Sender, mut input: ws::Receiver) -> io::Result<()> {
        self.generation += 1;
        let (generation, tx) = (self.generation, self.tx.clone());
        spawn("reader", move || {
            let end = loop { match input.next() { Ok(m) => if tx.send(Msg::Ws(generation, m)).is_err() { return }, Err(e) => break e } };
            let _ = tx.send(Msg::Closed(generation, end));
        });
        // Pick up edits made while Steam was closed.
        self.reload();
        let mut c = Conn { out, next: 0, sessions: HashMap::new(), targets: HashSet::new(), pending: HashMap::new() };
        // Never Target.setAutoAttach: with it Chromium holds every window.open() until we answer, even with
        // waitForDebuggerOnStart off, so one lost answer freezes all of Steam. Watching holds nothing.
        c.cmd(None, "Target.setDiscoverTargets", r#"{"discover":true}"#)?;
        let mut queued = None;
        let result = loop {
            let Some(msg) = queued.take().or_else(|| rx.recv().ok()) else { break Ok(()) };
            let r = match msg {
                Msg::Ws(g, m) if g == generation => self.on_message(&mut c, &m),
                Msg::Closed(g, e) if g == generation => break Err(e),
                Msg::Ws(..) | Msg::Closed(..) => Ok(()),
                Msg::Reload => {
                    // Collapse bursts, keeping whatever message ended the burst.
                    loop { match rx.try_recv() { Ok(Msg::Reload) => {} Ok(m) => { queued = Some(m); break } Err(_) => break } }
                    self.refresh(&mut c)
                }
                Msg::Reply { session, context, guard, js } => if c.sessions.contains_key(&session) { c.eval(&session, context, &guard, &js) } else { Ok(()) },
            };
            if let Err(e) = r { break Err(e); }
        };
        c.out.close();
        result
    }

    fn reload(&mut self) {
        let previous = Some(self.state.cfg.clone());
        self.state = load(&self.paths, &self.tx, &mut self.fetching_classes, previous);
        place_startup_movie(&self.paths, &self.state.plugins);
    }

    fn refresh(&mut self, c: &mut Conn) -> io::Result<()> {
        let old = std::mem::take(&mut self.state.rules.selectors);
        self.reload();
        let same_selectors = old == self.state.rules.selectors;
        let ids: Vec<String> = c.sessions.keys().cloned().collect();
        for id in ids {
            if let Some(s) = c.sessions.get_mut(&id) { s.applied = None; }
            if same_selectors { self.apply(c, &id)?; } else { self.inject_core(c, &id)?; }
        }
        self.prune_sheets();
        Ok(())
    }

    /// Drops sheets the current settings no longer use. A window still asking for one gets the text instead.
    fn prune_sheets(&self) {
        let used: Vec<_> = self.state.cache.values().filter_map(|p| p.file.as_deref()).collect();
        for f in std::fs::read_dir(self.paths.sheets()).into_iter().flatten().flatten() {
            if !used.contains(&f.path().as_path()) { let _ = std::fs::remove_file(f.path()); }
        }
    }

    fn on_message(&mut self, c: &mut Conn, text: &str) -> io::Result<()> {
        let e: Event = match serde_json::from_str(text) { Ok(e) => e, Err(e) => { crate::log!("bad DevTools message: {e}"); return Ok(()) } };
        if let Some(id) = e.id {
            // -32001 and -32000 "not found": the window closed while a command was on its way.
            if let Some(err) = e.error.filter(|e| !e.get().contains("not found") && !e.get().contains("No target with given id") && !e.get().contains("Cannot find context")) { crate::log!("DevTools error: {}", err.get()); }
            let (Some(pending), Some(r)) = (c.pending.remove(&id), e.result) else { return Ok(()) };
            let v: Value = serde_json::from_str(r.get()).unwrap_or_default();
            return match pending {
                Pending::Core(s) => { if let Some(s) = c.sessions.get_mut(&s) { s.core_script = v["identifier"].as_str().map(str::to_owned); } Ok(()) }
                Pending::World(s) => match v["executionContextId"].as_i64() { Some(ctx) => c.eval(&s, ctx, "globalThis.__st", "__st.report(true)"), None => Ok(()) },
            };
        }
        let (Some(method), Some(params)) = (e.method, e.params) else { return Ok(()) };
        match method {
            "Runtime.bindingCalled" => {
                let Some(session) = e.session_id else { return Ok(()) };
                let Ok(b) = serde_json::from_str::<Binding>(params.get()) else { return Ok(()) };
                self.on_binding(c, session, b)
            }
            "Target.attachedToTarget" => {
                let v: Value = serde_json::from_str(params.get()).unwrap_or_default();
                let Some(id) = v["sessionId"].as_str() else { return Ok(()) };
                c.sessions.insert(id.to_owned(), Session::default());
                c.cmd(Some(id), "Page.enable", "{}")?;
                // Documents that are already open need the world to exist before the binding is added.
                // A page target's id is also its main frame's id.
                c.cmd(Some(id), "Page.createIsolatedWorld", &json!({ "frameId": v["targetInfo"]["targetId"], "worldName": WORLD }).to_string())?;
                c.cmd(Some(id), "Runtime.addBinding", &json!({ "name": ISOLATED_BINDING, "executionContextName": WORLD }).to_string())?;
                self.inject_core(c, id)?;
                Ok(())
            }
            // A new window may be announced under another type first and become a page a moment later.
            "Target.targetCreated" | "Target.targetInfoChanged" => {
                let v: Value = serde_json::from_str(params.get()).unwrap_or_default();
                let t = &v["targetInfo"];
                let Some(id) = t["targetId"].as_str() else { return Ok(()) };
                if !matches!(t["type"].as_str(), Some("page" | "webview")) || !c.targets.insert(id.to_owned()) { return Ok(()); }
                c.cmd(None, "Target.attachToTarget", &json!({ "targetId": id, "flatten": true }).to_string()).map(drop)
            }
            "Target.targetDestroyed" => {
                let v: Value = serde_json::from_str(params.get()).unwrap_or_default();
                if let Some(id) = v["targetId"].as_str() { c.targets.remove(id); }
                Ok(())
            }
            // Chromium forgets bindings on every navigation, so restore ours and ask the page to report again.
            "Page.frameNavigated" => {
                let v: Value = serde_json::from_str(params.get()).unwrap_or_default();
                let (Some(id), Some(frame)) = (e.session_id, v["frame"]["id"].as_str()) else { return Ok(()) };
                if !v["frame"]["parentId"].is_null() { return Ok(()); }
                // Until the new document reports in, nothing may be sent to it.
                if let Some(s) = c.sessions.get_mut(id) { *s = Session { core_script: s.core_script.take(), ..Default::default() }; }
                c.cmd(Some(id), "Runtime.addBinding", &json!({ "name": ISOLATED_BINDING, "executionContextName": WORLD }).to_string())?;
                let n = c.cmd(Some(id), "Page.createIsolatedWorld", &json!({ "frameId": frame, "worldName": WORLD }).to_string())?;
                c.pending.insert(n, Pending::World(id.to_owned()));
                Ok(())
            }
            "Target.detachedFromTarget" => {
                let v: Value = serde_json::from_str(params.get()).unwrap_or_default();
                if let Some(id) = v["sessionId"].as_str() { c.sessions.remove(id); }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    fn inject_core(&self, c: &mut Conn, id: &str) -> io::Result<()> {
        if let Some(old) = c.sessions.get_mut(id).and_then(|s| s.core_script.take()) {
            c.cmd(Some(id), "Page.removeScriptToEvaluateOnNewDocument", &json!({ "identifier": old }).to_string())?;
        }
        let source = format!("{}({});", CORE_JS.trim_end(), serde_json::to_string(&self.state.rules.selectors).unwrap_or_default());
        let n = c.cmd(Some(id), "Page.addScriptToEvaluateOnNewDocument", &json!({ "source": source, "worldName": WORLD, "runImmediately": true }).to_string())?;
        c.pending.insert(n, Pending::Core(id.to_owned()));
        Ok(())
    }

    fn on_binding(&mut self, c: &mut Conn, id: &str, b: Binding) -> io::Result<()> {
        let Some(s) = c.sessions.get_mut(id) else { return Ok(()) };
        let isolated = b.name == ISOLATED_BINDING;
        let Ok(call) = serde_json::from_str::<Call>(&b.payload) else { return Ok(()) };
        if !isolated && (b.name != MAIN_BINDING || s.token.is_empty() || call.k != s.token) { return Ok(()); }
        if call.m == "ctx" {
            let Some(ctx) = isolated.then(|| serde_json::from_value::<Ctx>(call.a).ok()).flatten() else { return Ok(()) };
            let is_new = s.iso != b.execution_context_id || s.ctx.doc != ctx.doc;
            if is_new { *s = Session { iso: b.execution_context_id, core_script: s.core_script.take(), ..Default::default() }; }
            s.ctx = ctx;
            let guard = doc_guard(s.ctx.doc);
            if !s.ctx.web && (s.ctx.title == MAIN_WINDOW || s.ctx.title.contains("Big Picture")) {
                // Idempotent: the panel script installs itself once per document.
                let iso = s.iso;
                c.eval(id, iso, &guard, &format!("{API_JS}\n{PANEL_JS}"))?;
            } else if !s.ctx.web && s.ctx.title == LOGO_MENU {
                let iso = s.iso;
                c.eval(id, iso, &guard, MENU_JS)?;
            }
            return self.apply(c, id);
        }
        if call.m == "panel" {
            // The logo menu is a window of its own; the settings open in the main one.
            if !isolated || s.ctx.web { return Ok(()); }
            let main = c.sessions.iter().find(|(_, s)| !s.ctx.web && s.iso != 0 && s.ctx.title == MAIN_WINDOW).map(|(id, s)| (id.clone(), s.iso, doc_guard(s.ctx.doc)));
            return match main { Some((id, iso, guard)) => c.eval(&id, iso, &guard, "globalThis.__stpanel?.show()"), None => Ok(()) };
        }
        if call.m == "inline" {
            if s.inline || s.ctx.web { return Ok(()); }
            crate::log!("linked stylesheet did not load; sending CSS directly");
            (s.inline, s.applied) = (true, None);
            return self.apply(c, id);
        }
        let ui = isolated && !s.ctx.web;
        let guard = if isolated { doc_guard(s.ctx.doc) } else { format!("globalThis.__sttok==='{}'", s.token) };
        let reply = |r: Result<Value, String>| {
            let (ok, v) = match r { Ok(v) => (true, v), Err(e) => (false, Value::String(e)) };
            format!("__stp.reply({},{ok},{v})", call.i)
        };
        let result = match call.m.as_str() {
            m if m.starts_with("ui.") => if ui { self.on_ui(m, &call.a) } else { Err("not allowed".into()) },
            "fetch" => return match self.start_fetch(id, b.execution_context_id, guard.clone(), call.i, &call.p, &call.a) {
                Ok(()) => Ok(()),
                Err(e) => c.eval(id, b.execution_context_id, &guard, &reply(Err(e))),
            },
            m => self.on_plugin_call(&call.p, m, &call.a),
        };
        c.eval(id, b.execution_context_id, &guard, &reply(result))
    }

    fn plugin(&self, id: &str) -> Result<&Plugin, String> {
        self.state.plugins.iter().find(|p| p.id == id).ok_or_else(|| format!("plugin {id} is not enabled"))
    }

    fn on_plugin_call(&self, id: &str, method: &str, arg: &Value) -> Result<Value, String> {
        let file = self.paths.local.join("storage").join(format!("{}.json", self.plugin(id)?.id));
        match method {
            "log" => { crate::log!("[{id}] {}", arg.as_str().unwrap_or_default()); Ok(Value::Null) }
            "storage.get" => if file.exists() { serde_json::from_str(&read_text(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string()) } else { Ok(Value::Null) },
            "storage.set" => {
                let data = arg.to_string();
                if data.len() > MAX_STORAGE { return Err("storage is limited to 4 MB".into()); }
                write_atomic(&file, data.as_bytes()).map(|_| Value::Null).map_err(|e| e.to_string())
            }
            _ => Err(format!("unknown method {method}")),
        }
    }

    fn start_fetch(&self, session: &str, context: i64, guard: String, call: u64, plugin: &str, a: &Value) -> Result<(), String> {
        let url = a["url"].as_str().unwrap_or_default().to_owned();
        if !self.plugin(plugin)?.may_fetch(&url) { return Err(format!("{url}: host not listed in permissions.http")); }
        if self.fetches.load(Relaxed) >= MAX_FETCHES { return Err("too many requests in flight".into()); }
        self.fetches.fetch_add(1, Relaxed);
        let headers: Vec<_> = a["headers"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned()))).collect();
        let binary = a["base64"] == true;
        let (method, body) = (a["method"].as_str().unwrap_or("GET").to_owned(), a["body"].as_str().unwrap_or("").to_owned());
        let (tx, count, session) = (self.tx.clone(), self.fetches.clone(), session.to_owned());
        spawn("fetch", move || {
            let r = http::send(&http::Request { method: &method, url: &url, headers: &headers, body: body.as_bytes(), follow: false });
            count.fetch_sub(1, Relaxed);
            let js = match r {
                Ok((status, b)) => format!("__stp.reply({call},true,{})", json!({ "status": status, "body": if binary { crate::css::base64(&b).into() } else { String::from_utf8_lossy(&b) } })),
                Err(e) => format!("__stp.reply({call},false,{})", quote(&e.to_string())),
            };
            let _ = tx.send(Msg::Reply { session, context, guard, js });
        });
        Ok(())
    }

    fn on_ui(&self, method: &str, a: &Value) -> Result<Value, String> {
        let (id, on) = (a["id"].as_str().unwrap_or_default().to_owned(), a["on"] == true);
        let change: Box<dyn FnOnce(&mut Config)> = match method {
            "ui.state" => {
                let cfg = &self.state.cfg;
                return Ok(json!({
                    "themes": theme::scan(&self.paths).iter().map(|t| t.describe(cfg)).collect::<Vec<_>>(),
                    "plugins": plugin::scan(&self.paths).iter().map(|p| p.describe(cfg)).collect::<Vec<_>>(),
                }));
            }
            "ui.theme" if on => { let all = theme::scan(&self.paths); Box::new(move |c| theme::enable(&all, c, &id)) }
            "ui.theme" => Box::new(move |c| toggle(&mut c.themes, &id, false)),
            "ui.plugin" => Box::new(move |c| toggle(&mut c.plugins, &id, on)),
            "ui.option" => {
                let (name, value) = (a["name"].as_str().unwrap_or_default().to_owned(), a["value"].as_str().unwrap_or_default().to_owned());
                Box::new(move |c| { c.options.entry(id).or_default().insert(name, value); })
            }
            _ => return Err(format!("unknown method {method}")),
        };
        // The file watcher sees this write and triggers the reload.
        Config::update(&self.paths, change).map(|_| Value::Null).map_err(|e| e.to_string())
    }

    /// Brings one window in line with the current rules, sending only what changed.
    fn apply(&mut self, c: &mut Conn, id: &str) -> io::Result<()> {
        let Some(s) = c.sessions.get_mut(id) else { return Ok(()) };
        if s.iso == 0 { return Ok(()); }
        let hits = self.state.rules.matching(&s.ctx);
        if s.applied.as_ref() == Some(&hits) { return Ok(()); }
        let (iso, web) = (s.iso, s.ctx.web);
        let (rules, sheets, inline) = (&self.state.rules, self.paths.sheets(), s.inline);
        let plan = self.state.cache.entry((hits.clone(), web)).or_insert_with(|| {
            let p = rules.plan(&hits, web);
            let links = json!(p.links);
            // Remote pages may forbid loading from the loopback host, so they always get the text.
            let stored = if web { None } else { store_sheet(&sheets, &p.css).map_err(|e| crate::log!("stylesheet cache: {e}")).ok() };
            let (css, file) = match stored {
                Some((url, file)) => (quote(&format!("__st.href({},{links})", quote(&url))), Some(file)),
                None => (inline_css(&p.css, &links), None),
            };
            Rc::new(Composed { css, file, links, modules: p.modules, scripts: p.scripts })
        }).clone();
        let first = s.applied.is_none() && s.script_keys.is_empty();
        let guard = doc_guard(s.ctx.doc);
        // Lost cache file: rebuild the text rather than leave the window unstyled.
        let text = plan.file.as_ref().filter(|_| inline).map(|f| read_text(f).unwrap_or_else(|_| rules.plan(&hits, web).css));
        s.applied = Some(hits);
        let modules: Vec<_> = plan.modules.iter().filter(|m| !s.modules.contains(m)).cloned().collect();
        s.modules.extend(modules.iter().cloned());
        let scripts: Vec<_> = plan.scripts.iter().filter(|x| !web || !x.main_world).cloned().collect();
        let keys: Vec<String> = scripts.iter().map(|x| x.key.clone()).collect();
        let old_keys = std::mem::replace(&mut s.script_keys, keys.clone());
        let bind_main = s.token.is_empty() && scripts.iter().any(|x| x.main_world);
        if bind_main { s.token = random_token(); }
        let token = s.token.clone();

        c.eval_shared(id, iso, &guard, text.map(|t| inline_css(&t, &plan.links)).as_deref().unwrap_or(&plan.css))?;
        for m in modules { c.eval(id, 0, CLIENT_GUARD, &format!("import({}).catch(e=>console.error('[steamthing]',e))", quote(&m)))?; }
        if bind_main { c.cmd(Some(id), "Runtime.addBinding", &json!({ "name": MAIN_BINDING }).to_string())?; }
        let gone = old_keys.iter().any(|k| !keys.contains(k));
        let keep = format!("globalThis.__stp?.keep({})", json!(keys));
        if gone { c.eval(id, iso, &guard, &keep)?; }
        // On first contact the main world may still run plugins started before SteamThing restarted.
        if (gone || first) && !web { c.eval(id, 0, CLIENT_GUARD, &keep)?; }
        for x in scripts.iter().filter(|x| !old_keys.contains(&x.key)) {
            let alias = if x.main_world { format!("globalThis.__stb=globalThis.__stm;globalThis.__sttok='{token}';") } else { String::new() };
            let js = format!("{alias}{API_JS}\n__stp.run({},{},{},{},async(steamthing)=>{{{}\n}})", quote(&x.key), quote(&x.plugin), x.settings, x.files, x.source);
            if x.main_world { c.eval(id, 0, CLIENT_GUARD, &js)?; } else { c.eval(id, iso, &guard, &js)?; }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn class_table_survives_the_round_trip_without_its_noise() {
        let json = r#"{"m_Old_1":["m_Old_0","new"],"same":["same"],"text":["Steam\u00a0\"x\"","a b"],"none":[]}"#;
        let table = compact_classes(json.as_bytes()).unwrap();
        assert_eq!(table, "new m_Old_0 m_Old_1\n");
        let map = class_map(&table);
        assert_eq!((map.get("m_Old_0"), map.get("m_Old_1"), map.len()), (Some(&"new"), Some(&"new"), 2));
    }
}
