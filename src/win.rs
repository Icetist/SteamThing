//! Win32: registry, junctions, file watching, menu, single instance.
use crate::{config::{toggle, Config}, engine::{self, Msg, STATUS}, paths::Paths, plugin, theme};
use std::{io, os::windows::process::CommandExt, path::Path, process::Command, ptr::{null, null_mut}, sync::{atomic::Ordering::Relaxed, mpsc::Sender, OnceLock}, time::Duration};
use windows_sys::Win32::{
    Foundation::*, Security::{GetLengthSid, GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER}, Storage::FileSystem::*, System::{Console::*, Diagnostics::ToolHelp::*, LibraryLoader::GetModuleHandleW, Registry::*, RemoteDesktop::ProcessIdToSessionId, Threading::*},
    UI::{Shell::*, WindowsAndMessaging::*},
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const STEAM_PROCESS: &str = "Software\\Valve\\Steam\\ActiveProcess";
const APP: &str = "SteamThing";
/// An answer to use instead of checking the Steam process, for tests.
pub static STEAM_RUNS: OnceLock<bool> = OnceLock::new();
const EXIT_TIMEOUT_MS: u32 = 15_000;

pub fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }

pub fn reg_string(key: &str, name: &str) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut len = size_of_val(&buf) as u32;
    // SAFETY: `buf` and `len` describe the same live buffer; RRF_RT_REG_SZ guarantees termination.
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_SZ, null_mut(), buf.as_mut_ptr().cast(), &mut len) };
    (r == 0).then(|| String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]))
}

/// A number Steam keeps about itself while it runs; 0 if there is none.
fn steam_number(name: &str) -> u32 {
    let (mut n, mut len) = (0u32, 4u32);
    // SAFETY: plain out-parameters of the stated sizes.
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, wide(STEAM_PROCESS).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_DWORD, null_mut(), (&mut n as *mut u32).cast(), &mut len) };
    if r == 0 { n } else { 0 }
}

/// The account Steam is signed in with, as the long number the web uses; None while nobody is.
pub fn steam_account() -> Option<u64> {
    const FIRST_ACCOUNT: u64 = 76_561_197_960_265_728;
    if STEAM_RUNS.get().is_some() { return None; }
    match steam_number("ActiveUser") { 0 => None, n => Some(FIRST_ACCOUNT + u64::from(n)) }
}

pub fn steam_running() -> bool {
    if let Some(runs) = STEAM_RUNS.get() { return *runs; }
    is_alive(steam_number("pid"))
}

/// Whether Steam is open on this desktop as another Windows user, usually because SteamThing was started from an
/// administrator's window. That Steam cannot read this user's themes, so connecting to it would be of no use.
pub fn steam_is_elsewhere() -> bool { STEAM_RUNS.get().is_none() && !steam_running() && is_open("steam.exe") }

fn is_alive(pid: u32) -> bool {
    if pid == 0 { return false; }
    let mut code = 0u32;
    // SAFETY: `code` is a plain out-parameter; the process handle is closed below.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() { return false; }
        let alive = GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(h);
        alive
    }
}

/// Whether this runs as another Windows user than the one at the desktop, as in an administrator's window that asked for
/// a different account. Everything would go to that account, where Steam never runs.
pub fn is_other_user() -> bool {
    let mut pid = 0;
    // SAFETY: a window that has gone away leaves `pid` at 0.
    unsafe { GetWindowThreadProcessId(GetShellWindow(), &mut pid); }
    pid != 0 && !is_mine(pid)
}

/// Whether the same Windows user runs this process. Windows shows another user's only to some, so not knowing means no.
fn is_mine(pid: u32) -> bool { user_of(pid).is_some_and(|u| user_of(std::process::id()).is_none_or(|me| me == u)) }

fn user_of(pid: u32) -> Option<Vec<u8>> {
    // SAFETY: both handles are checked and closed once. `buf` is large enough for the longest user id and aligned for
    // TOKEN_USER, whose pointer leads into `buf` itself.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() { return None; }
        let (mut token, mut buf, mut len) = (null_mut(), [0u64; 16], 0u32);
        let opened = OpenProcessToken(process, TOKEN_QUERY, &mut token) != 0;
        CloseHandle(process);
        if !opened { return None; }
        let known = GetTokenInformation(token, TokenUser, buf.as_mut_ptr().cast(), size_of_val(&buf) as u32, &mut len) != 0;
        CloseHandle(token);
        if !known { return None; }
        let sid = (*buf.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        Some(std::slice::from_raw_parts(sid.cast::<u8>(), GetLengthSid(sid) as usize).to_vec())
    }
}

/// Whether a program of this name runs on this desktop. Needs no rights over it, so it also finds a Steam that
/// was started as another user. Takes a few milliseconds.
fn is_open(name: &str) -> bool {
    // SAFETY: the snapshot is checked, closed once, and `e` has its size set as the call requires.
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if all == INVALID_HANDLE_VALUE { return false; }
        let mut e = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..std::mem::zeroed() };
        let (mut more, mut found) = (Process32FirstW(all, &mut e), false);
        while more != 0 && !found {
            let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            found = String::from_utf16_lossy(&e.szExeFile[..len]).eq_ignore_ascii_case(name) && on_this_desktop(e.th32ProcessID);
            more = Process32NextW(all, &mut e);
        }
        CloseHandle(all);
        found
    }
}

/// False for programs of someone else who is signed in to this PC as well.
fn on_this_desktop(pid: u32) -> bool {
    let (mut theirs, mut ours) = (0u32, 0u32);
    // SAFETY: plain out-parameters.
    unsafe { ProcessIdToSessionId(pid, &mut theirs) != 0 && ProcessIdToSessionId(std::process::id(), &mut ours) != 0 && theirs == ours }
}

/// Sleeps in the kernel until Steam writes its process id.
pub fn wait_for_steam_change() {
    let mut key = null_mut();
    // SAFETY: `key` is only used after a successful open and closed once.
    unsafe {
        if RegOpenKeyExW(HKEY_CURRENT_USER, wide(STEAM_PROCESS).as_ptr(), 0, KEY_NOTIFY, &mut key) != 0 {
            return std::thread::sleep(Duration::from_secs(5));
        }
        let event = CreateEventW(null(), 0, 0, null());
        let armed = !event.is_null() && RegNotifyChangeKeyValue(key, 0, REG_NOTIFY_CHANGE_LAST_SET, event, 1) == 0;
        // Checked after arming, so a start in between is never missed.
        if !steam_running() { if armed { WaitForSingleObject(event, INFINITE); } else { std::thread::sleep(Duration::from_secs(5)); } }
        RegCloseKey(key);
        if !event.is_null() { CloseHandle(event); }
    }
}

pub fn junction(link: &Path, target: &Path) -> io::Result<()> {
    let out = Command::new("cmd").raw_arg(format!("/d /c mklink /J \"{}\" \"{}\"", link.display(), target.display())).creation_flags(CREATE_NO_WINDOW).output()?;
    if out.status.success() { return Ok(()); }
    Err(io::Error::other(format!("cannot link {}: {}", link.display(), String::from_utf8_lossy(&out.stderr).trim())))
}

pub fn autostart(on: bool) -> io::Result<()> {
    let (key, name) = (wide(RUN_KEY), wide(APP));
    // SAFETY: value buffer is a live NUL-terminated wide string with its exact byte length.
    let r = unsafe {
        if on {
            let v = wide(&format!("\"{}\"", std::env::current_exe()?.display()));
            RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_SZ, v.as_ptr().cast(), (v.len() * 2) as u32)
        } else {
            match RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()) { ERROR_FILE_NOT_FOUND => 0, r => r }
        }
    };
    if r == 0 { Ok(()) } else { Err(io::Error::from_raw_os_error(r as i32)) }
}

/// False if another instance already runs. The handle is deliberately held until exit.
pub fn first_instance() -> bool {
    // SAFETY: the name is a live NUL-terminated string.
    unsafe { !CreateMutexW(null(), 0, wide("Local\\SteamThing").as_ptr()).is_null() && GetLastError() != ERROR_ALREADY_EXISTS }
}

/// Lets the terminal commands print to the window they were typed in.
pub fn attach_console() { unsafe { AttachConsole(ATTACH_PARENT_PROCESS); } }
/// Windows ends every process attached to a console when its window closes, so the background copy lets go.
pub fn detach_console() { unsafe { FreeConsole(); } }

/// Keeps this program's input and output from the ones it starts, which would hold them open for as long as they run.
pub fn keep_streams() {
    for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: changes a flag of a handle this process owns; without a valid one it only fails.
        unsafe { SetHandleInformation(GetStdHandle(id), HANDLE_FLAG_INHERIT, 0); }
    }
}

/// Blocks on change notifications and reports each burst once.
pub fn watch(root: &Path, tx: Sender<Msg>) -> io::Result<()> {
    let dir = wide(&root.to_string_lossy());
    // SAFETY: the handle is checked, owned by the thread below, and used synchronously only;
    // the buffer is u32-aligned as the API requires.
    let h = unsafe { CreateFileW(dir.as_ptr(), FILE_LIST_DIRECTORY, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, null_mut()) };
    if h == INVALID_HANDLE_VALUE { return Err(io::Error::last_os_error()); }
    let h = h as usize;
    engine::spawn("watch", move || {
        let mut buf = [0u32; 2048];
        loop {
            let mut n = 0;
            let ok = unsafe { ReadDirectoryChangesW(h as HANDLE, buf.as_mut_ptr().cast(), size_of_val(&buf) as u32, 1,
                FILE_NOTIFY_CHANGE_LAST_WRITE | FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME, &mut n, null_mut(), None) };
            if ok == 0 { return crate::log!("file watching stopped: {}", io::Error::last_os_error()); }
            // Let editors finish writing before reading the files back.
            std::thread::sleep(Duration::from_millis(60));
            if tx.send(Msg::Reload).is_err() { return; }
        }
    });
    Ok(())
}

static PATHS: OnceLock<Paths> = OnceLock::new();
const WM_MENU: u32 = WM_APP + 1;
const WINDOW_CLASS: &str = "SteamThingWindow";
const CMD_FOLDER: usize = 1;
const CMD_AUTOSTART: usize = 2;
const CMD_QUIT: usize = 3;
const CMD_THEME: usize = 1000;
const CMD_PLUGIN: usize = 2000;

/// The hidden window of the running instance, if there is one.
fn running_window() -> Option<HWND> {
    // SAFETY: the class name is a live NUL-terminated string.
    let hwnd = unsafe { FindWindowW(wide(WINDOW_CLASS).as_ptr(), null()) };
    (!hwnd.is_null()).then_some(hwnd)
}

/// The letters of the hard disks, as "C:\\".
pub fn drives() -> Vec<std::path::PathBuf> {
    const FIXED: u32 = 3;
    // SAFETY: the path is a live NUL-terminated string.
    unsafe { let all = GetLogicalDrives(); ('A'..='Z').enumerate().filter(|(i, _)| all >> i & 1 == 1).map(|(_, c)| format!("{c}:\\")).filter(|d| GetDriveTypeW(wide(d).as_ptr()) == FIXED).map(Into::into).collect() }
}

/// Asks the running instance to show its menu. False if it has no window.
pub fn show_menu() -> bool {
    // SAFETY: posting to a window that has just gone away only fails.
    running_window().is_some_and(|hwnd| unsafe {
        // This process was started by the user, so it may hand over the foreground, which the menu needs.
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        AllowSetForegroundWindow(pid);
        PostMessageW(hwnd, WM_MENU, 0, 0) != 0
    })
}

/// Asks the running instance to exit. False if there is none.
pub fn quit() -> bool {
    // SAFETY: as above.
    running_window().is_some_and(|hwnd| unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) != 0 })
}

/// Ends the running instance and waits until it is gone. False if there is none.
pub fn stop_running() -> io::Result<bool> {
    let Some(hwnd) = running_window() else { return Ok(false) };
    let mut pid = 0;
    // SAFETY: a plain out-parameter; a window that has just gone away leaves it at 0.
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid); }
    if !quit() { return Err(io::Error::other("the running SteamThing cannot be stopped from here")); }
    if wait_for_exit(pid) { Ok(true) } else { Err(io::Error::other("the running SteamThing does not stop")) }
}

/// False if process `pid` still runs after a while.
pub fn wait_for_exit(pid: u32) -> bool {
    // SAFETY: the handle is checked and closed once.
    unsafe {
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if h.is_null() { return true; }
        let gone = WaitForSingleObject(h, EXIT_TIMEOUT_MS) == WAIT_OBJECT_0;
        CloseHandle(h);
        gone
    }
}

/// Waits on the calling thread, without any visible window or icon, until the user quits.
pub fn wait_hidden(paths: Paths) -> io::Result<()> {
    let _ = PATHS.set(paths);
    // SAFETY: standard window creation; class name and strings outlive the calls that read them.
    unsafe {
        let class = wide(WINDOW_CLASS);
        let instance = GetModuleHandleW(null());
        let wc = WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: instance, lpszClassName: class.as_ptr(), ..std::mem::zeroed() };
        if RegisterClassW(&wc) == 0 { return Err(io::Error::last_os_error()); }
        let hwnd = CreateWindowExW(0, class.as_ptr(), class.as_ptr(), 0, 0, 0, 0, 0, null_mut(), null_mut(), instance, null());
        if hwnd.is_null() { return Err(io::Error::last_os_error()); }
        let mut m: MSG = std::mem::zeroed();
        while GetMessageW(&mut m, null_mut(), 0, 0) > 0 { DispatchMessageW(&m); }
    }
    Ok(())
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_MENU => { if let Some(p) = PATHS.get() { menu(hwnd, p); } 0 }
        WM_DESTROY => { PostQuitMessage(0); 0 }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}

unsafe fn menu(hwnd: HWND, p: &Paths) {
    let cfg = Config::load(p).unwrap_or_default();
    let (themes, plugins) = (theme::scan(p), plugin::scan(p));
    let auto = reg_string(RUN_KEY, APP).is_some();
    let m = CreatePopupMenu();
    let add = |id: usize, text: &str, flags: u32| { AppendMenuW(m, MF_STRING | flags, id, wide(&text.replace('&', "&&")).as_ptr()); };
    let mark = |on: bool| if on { MF_CHECKED } else { 0 };
    add(0, match STATUS.load(Relaxed) {
        engine::CONNECTED => "Connected to Steam (Ctrl+Shift+K opens settings)",
        engine::BLOCKED => "Not connected: restart Steam, and disable Millennium",
        engine::CONNECTING => "Steam is open, connecting",
        _ if steam_is_elsewhere() => "Steam is open under another Windows account: install SteamThing from there",
        _ => "Waiting for Steam to open",
    }, MF_GRAYED);
    AppendMenuW(m, MF_SEPARATOR, 0, null());
    for (i, t) in themes.iter().enumerate() { add(CMD_THEME + i, &format!("Theme: {}", t.id), mark(cfg.themes.contains(&t.id))); }
    for (i, x) in plugins.iter().enumerate() { add(CMD_PLUGIN + i, &format!("Plugin: {}", x.name), mark(cfg.plugins.contains(&x.id))); }
    AppendMenuW(m, MF_SEPARATOR, 0, null());
    add(CMD_FOLDER, "Open themes and plugins folder", 0);
    add(CMD_AUTOSTART, "Start with Windows", mark(auto));
    add(CMD_QUIT, "Quit", 0);
    let mut pt = POINT { x: 0, y: 0 };
    GetCursorPos(&mut pt);
    // Without foreground status the menu would not close when clicking elsewhere.
    SetForegroundWindow(hwnd);
    let pick = TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, null()) as usize;
    DestroyMenu(m);
    let result = match pick {
        CMD_FOLDER => { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(&p.root.to_string_lossy()).as_ptr(), null(), null(), SW_SHOWNORMAL); Ok(()) }
        CMD_AUTOSTART => autostart(!auto),
        CMD_QUIT => { DestroyWindow(hwnd); Ok(()) }
        n if n >= CMD_PLUGIN => plugins.get(n - CMD_PLUGIN).map_or(Ok(()), |x| Config::update(p, |c| { let on = !c.plugins.contains(&x.id); toggle(&mut c.plugins, &x.id, on) })),
        n if n >= CMD_THEME => themes.get(n - CMD_THEME).map_or(Ok(()), |t| Config::update(p, |c| { let on = !c.themes.contains(&t.id); toggle(&mut c.themes, &t.id, on) })),
        _ => Ok(()),
    };
    if let Err(e) = result { crate::log!("{e}"); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_running_program_by_name_and_by_id() {
        let me = std::env::current_exe().unwrap().file_name().unwrap().to_string_lossy().to_uppercase();
        let start = std::time::Instant::now();
        assert!(!is_open("no-such-program.exe"));
        println!("looking through every program took {:?}", start.elapsed());
        assert!(is_open(&me));
        assert!(is_alive(std::process::id()) && !is_alive(0));
    }

    #[test]
    fn tells_the_users_own_programs_from_others() {
        const SYSTEM: u32 = 4;
        assert!(is_mine(std::process::id()) && !is_mine(SYSTEM) && !is_mine(0));
        assert!(!is_other_user());
    }
}
