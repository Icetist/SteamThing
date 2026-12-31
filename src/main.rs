#![windows_subsystem = "windows"]
//! SteamThing: themes and plugins for the Steam client, in one small process.
mod config;
mod css;
mod engine;
mod http;
mod idler;
mod import;
mod paths;
mod plugin;
mod rules;
mod theme;
mod update;
mod win;
mod ws;

use config::{toggle, Config};
use paths::Paths;
use std::{fs::File, io::{self, Write}, path::PathBuf, sync::{mpsc, Mutex, OnceLock}};

const DEFAULT_PORT: u16 = 8080;
const MAX_LOG: u64 = 1 << 20;
static LOG: OnceLock<Mutex<File>> = OnceLock::new();

pub fn write_log(line: std::fmt::Arguments) {
    if let Some(f) = LOG.get() { let _ = writeln!(f.lock().unwrap_or_else(|e| e.into_inner()), "{line}"); } else { eprintln!("{line}"); }
}
#[macro_export]
macro_rules! log { ($($t:tt)*) => { $crate::write_log(format_args!($($t)*)) } }

const HELP: &str = "SteamThing - themes and plugins for Steam (desktop and Big Picture)

  steamthing                          run in the background and wait for Steam; if already running, show the menu
  steamthing quit                     stop the running copy
  steamthing setup                    enable Steam's debugging switch and link the themes folder
  steamthing uninstall                undo setup and autostart (keeps your themes)
  steamthing list                     show installed themes and plugins
  steamthing theme on|off <name>
  steamthing plugin on|off <name>
  steamthing install <owner/repo>     download a theme or plugin from GitHub
  steamthing install <theme name>     download a theme from the CSS Loader store
  steamthing update                   get the latest release now, also while Steam is open
  steamthing import-millennium        copy themes, their settings and quick CSS from Millennium
  steamthing bench                    time loading and applying the current settings
  steamthing version

Options: --home <dir>  --steam <dir>  --port <n>
For tests: --assume-running  --assume-closed  --updates-from <dir>  --asf <dir>";

fn run() -> io::Result<()> {
    let (mut home, mut steam, mut asf, mut port, mut previous, mut rest) = (None, None, None, DEFAULT_PORT, None, Vec::new());
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or_else(|| io::Error::other(format!("{a} needs a value")));
        match a.as_str() {
            "--home" => home = Some(PathBuf::from(value()?)),
            "--steam" => steam = Some(PathBuf::from(value()?)),
            "--asf" => asf = Some(PathBuf::from(value()?)),
            "--port" => port = value()?.parse().map_err(|_| io::Error::other("--port needs a number"))?,
            "--assume-running" | "--assume-closed" => { let _ = win::STEAM_RUNS.set(a == "--assume-running"); }
            "--updates-from" => { let _ = update::SOURCE.set(PathBuf::from(value()?)); }
            update::WAIT_FLAG => previous = Some(value()?.parse().map_err(|_| io::Error::other("--wait-for needs a process id"))?),
            _ => rest.push(a),
        }
    }
    let rest: Vec<&str> = rest.iter().map(String::as_str).collect();
    if matches!(rest[..], ["help" | "--help" | "-h"]) { println!("{HELP}"); return Ok(()); }
    if rest[..] == ["version"] { println!("{}", update::VERSION); return Ok(()); }
    let isolated = home.is_some();
    // A copy with a home of its own never touches the user's ArchiSteamFarm.
    if isolated || asf.is_some() { let _ = idler::ONLY.set(asf); }
    let p = Paths::discover(home, steam)?;
    match rest[..] {
        [] => serve(p, port, isolated, previous),
        ["update"] => { println!("{}", update::now(&p, isolated)?); Ok(()) }
        ["quit"] => { println!("{}", if win::quit() { "Stopped." } else { "Not running." }); Ok(()) }
        ["setup"] if !isolated && (win::is_other_user() || win::steam_is_elsewhere()) => Err(io::Error::other("this window belongs to another Windows account than the one you use Steam with. Nothing was set up. Open PowerShell from the Start menu without \"Run as administrator\" and try again there.")),
        ["setup"] => { p.setup()?; println!("Done. Restart Steam once, then run steamthing."); Ok(()) }
        ["uninstall"] => { p.teardown()?; if !isolated { win::autostart(false)?; } println!("Removed from Steam. Your files remain in {}", p.root.display()); Ok(()) }
        ["list"] => {
            let cfg = Config::load(&p)?;
            let mark = |on| if on { "*" } else { " " };
            for t in theme::scan(&p) { println!("{} theme   {}", mark(cfg.themes.contains(&t.id)), t.id); }
            for x in plugin::scan(&p) { println!("{} plugin  {}  {}", mark(cfg.plugins.contains(&x.id)), x.id, x.version); }
            Ok(())
        }
        [kind @ ("theme" | "plugin"), state @ ("on" | "off"), id] => {
            let known = if kind == "theme" { theme::open(&p, id).is_some() } else { plugin::scan(&p).iter().any(|x| x.id == id) };
            if !known { return Err(io::Error::other(format!("no {kind} named {id:?}; see `steamthing list`"))); }
            if kind == "theme" && state == "on" {
                let all = theme::scan(&p);
                return Config::update(&p, |c| theme::enable(&all, c, id));
            }
            Config::update(&p, |c| toggle(if kind == "theme" { &mut c.themes } else { &mut c.plugins }, id, state == "on"))
        }
        ["bench"] => { engine::bench(&p); Ok(()) }
        ["install", name] if !name.contains('/') => { println!("Installed {}", import::store(&p, name)?); Ok(()) }
        ["install", repo] => { println!("Installed {}", import::github(&p, repo)?); Ok(()) }
        ["import-millennium"] => { println!("{}", import::millennium(&p)?); Ok(()) }
        _ => { println!("{HELP}"); Err(io::Error::other("unknown command")) }
    }
}

/// `previous` is the process of the older version that this one takes over from.
fn serve(p: Paths, port: u16, isolated: bool, previous: Option<u32>) -> io::Result<()> {
    if let Some(pid) = previous { win::wait_for_exit(pid); }
    if !isolated && !win::first_instance() {
        return if win::show_menu() { Ok(()) } else { Err(io::Error::other("SteamThing is already running")) };
    }
    let log = p.local.join("log.txt");
    // Start over once the previous log has grown large.
    let too_big = std::fs::metadata(&log).is_ok_and(|m| m.len() > MAX_LOG);
    let file = if too_big { File::create(&log)? } else { File::options().create(true).append(true).open(&log)? };
    let _ = LOG.set(Mutex::new(file));
    win::detach_console();
    update::begin(p.clone(), isolated);
    if let Err(e) = p.setup() { log!("setup: {e}"); }
    idler::keep(p.clone());
    let (tx, rx) = mpsc::channel();
    win::watch(&p.root, tx.clone())?;
    let paths = p.clone();
    engine::spawn("engine", move || engine::Engine::new(paths, port, tx).run(&rx));
    if isolated { loop { std::thread::park(); } }
    win::wait_hidden(p)
}

fn main() {
    win::attach_console();
    if let Err(e) = run() {
        log!("error: {e}");
        std::process::exit(1);
    }
}
