//! Keeps the released program up to date, along with the themes and plugins that came with it.
//!
//! A new release is downloaded and checked in the background. It goes in only while Steam is closed or as
//! SteamThing starts, so nothing reloads in front of the user.
use crate::{config::Config, engine, http, import::{copy_tree, untar}, paths::{is_safe_name, read_text, Paths}, win};
use serde_json::Value;
use std::{ffi::OsString, fs, io, os::windows::process::CommandExt, path::{Path, PathBuf}, process::{Command, Stdio}, sync::{atomic::{AtomicBool, Ordering::Relaxed}, OnceLock}, time::Duration};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const LATEST: &str = "https://api.github.com/repos/Icetist/SteamThing/releases/latest";
const DOWNLOADS: &str = "https://github.com/Icetist/SteamThing/releases/download/";
const ARCHIVE: &str = "SteamThing.zip";
const PROGRAM: &str = "steamthing.exe";
const LICENCES: &str = "THIRD-PARTY-LICENSES.txt";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Leaves the network time to come up after signing in.
const FIRST_CHECK: Duration = Duration::from_secs(60);
const EVERY: Duration = Duration::from_secs(24 * 3600);
const AFTER_ERROR: Duration = Duration::from_secs(3600);

/// Tells the new program which process to wait for before it takes over.
pub const WAIT_FLAG: &str = "--wait-for";
/// Set while packaging. A program built from source never replaces itself on its own.
const PACKAGED: bool = option_env!("STEAMTHING_PACKAGED").is_some();
/// A folder that stands in for GitHub, for tests.
pub static SOURCE: OnceLock<PathBuf> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
/// Held while downloading or installing, because `steamthing update` may run beside the copy in the background.
const LOCK: &str = "update.lock";

struct Release { version: String, url: String, sha256: String }

/// Whether this copy updates itself.
pub fn active() -> bool { ACTIVE.load(Relaxed) }
fn wanted(p: &Paths) -> bool { Config::load(p).is_ok_and(|c| !c.manual_updates) }

/// Finishes an update that lies ready, then looks for new releases for as long as SteamThing runs.
/// `isolated` copies have a home of their own, for tests.
pub fn begin(p: Paths, isolated: bool) {
    if SOURCE.get().is_none() && (!PACKAGED || isolated) { return; }
    ACTIVE.store(true, Relaxed);
    apply(&p);
    engine::spawn("update", move || {
        if SOURCE.get().is_none() { std::thread::sleep(FIRST_CHECK); }
        // Kept until this version has run for a while, as a way back.
        if let Ok(exe) = std::env::current_exe() { let _ = fs::remove_file(exe.with_extension("old")); }
        loop {
            let result = if wanted(&p) { download(&p) } else { Ok(None) };
            if matches!(result, Ok(Some(_))) && !win::steam_running() { apply(&p); }
            std::thread::sleep(match result { Ok(_) => EVERY, Err(e) => { crate::log!("update: {e}"); AFTER_ERROR } });
        }
    });
}

/// Installs a release that lies ready and starts over as the new version. Returns if there is none or it fails.
pub fn apply(p: &Paths) {
    if !active() || ready(p).is_none() || !wanted(p) { return; }
    let args = std::env::args_os().skip(1).collect();
    let result = p.lock(LOCK).and_then(|_busy| {
        // Another thread or `steamthing update` may have been first.
        if ready(p).is_none() { return Ok(false); }
        let exe = std::env::current_exe()?;
        install(p, &exe)?;
        start(&exe, args).map(|()| true)
    });
    match result {
        Ok(true) => std::process::exit(0),
        Ok(false) => {}
        Err(e) => crate::log!("update: {e}"),
    }
}

/// `steamthing update`: the same at once, also while Steam is open.
pub fn now(p: &Paths, isolated: bool) -> io::Result<String> {
    let _busy = p.lock(LOCK)?;
    let Some(version) = download_locked(p)? else { return Ok(format!("SteamThing {VERSION} is up to date.")) };
    let exe = std::env::current_exe()?;
    let was_running = !isolated && win::stop_running()?;
    let result = install(p, &exe);
    // Whatever happened, what ran before runs again.
    if was_running { start(&exe, Vec::new())?; }
    result.map(|()| format!("Updated SteamThing {VERSION} to {version}."))
}

fn download(p: &Paths) -> io::Result<Option<String>> {
    let _busy = p.lock(LOCK)?;
    download_locked(p)
}

/// Gets the latest release if it is newer than this program, and gives its version once it lies ready.
fn download_locked(p: &Paths) -> io::Result<Option<String>> {
    let release = parse(&fetch(LATEST)?)?;
    if !is_newer(&release.version, VERSION) {
        // What is left of a release that got here another way.
        let _ = fs::remove_dir_all(folder(p));
        return Ok(None);
    }
    if ready(p).as_ref() == Some(&release.version) { return Ok(Some(release.version)); }
    let archive = fetch(&release.url)?;
    if sha256(&archive)? != release.sha256 { return Err(other("the download does not match its checksum")); }
    let dir = folder(p);
    untar(&archive, &dir)?;
    // What Windows blocks or cannot start must never replace a program that works.
    let out = Command::new(dir.join("x").join(PROGRAM)).arg("version").creation_flags(CREATE_NO_WINDOW).output()?;
    if String::from_utf8_lossy(&out.stdout).trim() != release.version { return Err(other("the new program does not start")); }
    fs::write(dir.join("ready"), &release.version)?;
    crate::log!("version {} is ready to install", release.version);
    Ok(Some(release.version))
}

fn folder(p: &Paths) -> PathBuf { p.local.join("update") }
/// The version that lies ready. Antivirus programs may have taken the program itself away since.
fn ready(p: &Paths) -> Option<String> { read_text(&folder(p).join("ready")).ok().filter(|v| is_newer(v, VERSION) && folder(p).join("x").join(PROGRAM).is_file()) }
fn other(e: &str) -> io::Error { io::Error::other(e) }

fn fetch(url: &str) -> io::Result<Vec<u8>> {
    match SOURCE.get() { Some(dir) => fs::read(dir.join(url.rsplit('/').next().unwrap_or(url))), None => http::get(url) }
}

fn parse(json: &[u8]) -> io::Result<Release> {
    let v: Value = serde_json::from_slice(json)?;
    let version = v["tag_name"].as_str().and_then(|t| t.strip_prefix('v')).filter(|v| numbers(v).is_some()).ok_or_else(|| other("the latest release has no usable version"))?;
    let asset = v["assets"].as_array().into_iter().flatten().find(|a| a["name"] == ARCHIVE).ok_or_else(|| other("the latest release has no download"))?;
    let url = asset["browser_download_url"].as_str().filter(|u| u.starts_with(DOWNLOADS)).ok_or_else(|| other("the download is in an unexpected place"))?;
    let sha256 = asset["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).filter(|d| d.len() == 64).ok_or_else(|| other("the download has no checksum"))?;
    Ok(Release { version: version.to_owned(), url: url.to_owned(), sha256: sha256.to_ascii_lowercase() })
}

/// "1.20.3" as numbers that compare in the right order; nothing else counts as a version.
fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split('.').map(|n| n.parse().ok().filter(|_| n.bytes().all(|b| b.is_ascii_digit())));
    let v = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(v)
}
fn is_newer(a: &str, b: &str) -> bool { numbers(a) > numbers(b) }

fn sha256(data: &[u8]) -> io::Result<String> {
    use windows_sys::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
    let (mut hash, len) = ([0u8; 32], u32::try_from(data.len()).map_err(io::Error::other)?);
    // SAFETY: both buffers are live and passed with their exact lengths; the algorithm handle is a constant.
    let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, std::ptr::null(), 0, data.as_ptr(), len, hash.as_mut_ptr(), hash.len() as u32) };
    if status != 0 { return Err(other("cannot compute the checksum")); }
    Ok(hash.iter().map(|b| format!("{b:02x}")).collect())
}

/// Puts the release that lies ready in place of the program `exe`. The program itself comes last: as long as the
/// old one starts, it finds the release still lying ready and does all of this again.
fn install(p: &Paths, exe: &Path) -> io::Result<()> {
    let new = folder(p).join("x");
    let result = swap(p, exe, &new);
    // A release that cannot be installed is downloaded afresh next time.
    if result.is_err() { let _ = fs::remove_file(folder(p).join("ready")); } else { let _ = fs::remove_dir_all(folder(p)); }
    result
}

fn swap(p: &Paths, exe: &Path, new: &Path) -> io::Result<()> {
    let app = exe.parent().ok_or_else(|| other("the program has no folder"))?;
    let (fresh, old) = (exe.with_extension("new"), exe.with_extension("old"));
    fs::copy(new.join(PROGRAM), &fresh)?;
    // On the disk before it gets the program's name, or a power cut could leave an empty file there.
    fs::File::options().write(true).open(&fresh)?.sync_all()?;
    if old.exists() { fs::remove_file(&old)?; }
    for (kind, theirs) in [("themes", p.themes()), ("plugins", p.plugins())] {
        for e in fs::read_dir(new.join(kind)).into_iter().flatten().flatten() {
            let Some(id) = e.file_name().into_string().ok().filter(|n| is_safe_name(n)) else { continue };
            // The program works without these, so one that cannot be replaced waits for the next release.
            if let Err(e) = update_folder(&e.path(), &app.join(kind).join(&id), &theirs.join(&id)) { crate::log!("update: {kind}\\{id}: {e}"); }
        }
    }
    let _ = fs::copy(new.join(LICENCES), app.join(LICENCES));
    // Windows lets a running program be renamed, but not overwritten.
    fs::rename(exe, &old)?;
    if let Err(e) = fs::rename(&fresh, exe) { fs::rename(&old, exe)?; return Err(e); }
    Ok(())
}

/// Brings one theme or plugin up to date. `shipped` is the untouched copy next to the program, `used` the one in use.
fn update_folder(new: &Path, shipped: &Path, used: &Path) -> io::Result<()> {
    for d in [shipped, used] {
        // An update that was cut off between the two renames in `replace` left it under this name.
        let old = beside(d, ".old-");
        if !d.exists() && old.exists() { fs::rename(old, d)?; }
    }
    let (was_shipped, is_used) = (shipped.exists(), used.exists());
    let untouched = is_used && was_shipped && same(shipped, used);
    // New in this release, or never changed by hand. One that was removed stays away.
    if untouched || (!is_used && !was_shipped) { replace(new, used)?; }
    else if is_used && !same(new, used) { crate::log!("update: {} was changed by hand, so it stays as it is", used.display()); }
    replace(new, shipped)
}

/// Names with a dot in front are never read as a theme or plugin.
fn beside(folder: &Path, prefix: &str) -> PathBuf { folder.with_file_name(format!("{prefix}{}", folder.file_name().unwrap_or_default().to_string_lossy())) }

/// Swaps in a copy of `from`, so that `to` is always either the old folder or the new one.
fn replace(from: &Path, to: &Path) -> io::Result<()> {
    let (fresh, old) = (beside(to, ".new-"), beside(to, ".old-"));
    for d in [&fresh, &old] { if d.exists() { fs::remove_dir_all(d)?; } }
    copy_tree(from, &fresh)?;
    if to.exists() { fs::rename(to, &old)?; }
    if let Err(e) = fs::rename(&fresh, to) { if old.exists() { fs::rename(&old, to)?; } return Err(e); }
    // The new one is in place already; what cannot be removed now goes with the next update.
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Whether two folders hold the same files with the same contents.
fn same(a: &Path, b: &Path) -> bool {
    let list = |d: &Path| -> io::Result<Vec<_>> {
        let mut v = fs::read_dir(d)?.map(|e| e.and_then(|e| Ok((e.file_name(), e.file_type()?.is_dir(), e.metadata()?.len())))).collect::<io::Result<Vec<_>>>()?;
        v.sort();
        Ok(v)
    };
    let (Ok(x), Ok(y)) = (list(a), list(b)) else { return false };
    x.len() == y.len() && x.iter().zip(&y).all(|(x, y)| {
        let (a, b) = (a.join(&x.0), b.join(&y.0));
        x.0 == y.0 && x.1 == y.1 && if x.1 { same(&a, &b) } else { x.2 == y.2 && fs::read(a).ok().is_some_and(|a| fs::read(b).is_ok_and(|b| a == b)) }
    })
}

/// Starts the program at `exe` with the same options; it takes over once this process has ended.
fn start(exe: &Path, args: Vec<OsString>) -> io::Result<()> {
    let mut args = args.into_iter();
    let mut keep = Vec::new();
    while let Some(a) = args.next() { if a == WAIT_FLAG { args.next(); } else { keep.push(a); } }
    // Whoever reads this program's output must not have to wait for the next one to end.
    win::keep_streams();
    Command::new(exe).args(keep).arg(WAIT_FLAG).arg(std::process::id().to_string())
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).spawn().map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, url: &str, digest: &str) -> Vec<u8> {
        serde_json::json!({ "tag_name": tag, "assets": [{ "name": "notes.txt" }, { "name": ARCHIVE, "browser_download_url": url, "digest": digest }] }).to_string().into_bytes()
    }

    #[test]
    fn versions_compare_as_numbers_and_only_plain_ones_count() {
        assert!(is_newer("0.10.0", "0.9.9") && is_newer("1.0.0", "0.99.99") && !is_newer("0.2.0", "0.2.0") && !is_newer("0.1.9", "0.2.0"));
        for bad in ["", "1", "1.2", "1.2.3.4", "1.2.x", "+1.2.3", "1.2.3-beta", "99999999999.0.0"] { assert!(numbers(bad).is_none() && !is_newer(bad, "0.0.0"), "{bad}"); }
    }

    #[test]
    fn a_release_needs_a_version_a_checksum_and_a_download_of_ours() {
        let (url, digest) = (format!("{DOWNLOADS}v1.2.3/{ARCHIVE}"), format!("sha256:{}", "A".repeat(64)));
        let good = parse(&release("v1.2.3", &url, &digest)).unwrap();
        assert_eq!((good.version.as_str(), good.url.as_str(), good.sha256.as_str()), ("1.2.3", url.as_str(), "a".repeat(64).as_str()));
        for (tag, url, digest) in [("nightly", url.as_str(), digest.as_str()), ("v1.2.3", "https://github.com/Someone/SteamThing/releases/download/v1.2.3/SteamThing.zip", &digest), ("v1.2.3", "http://github.com/", &digest), ("v1.2.3", &url, ""), ("v1.2.3", &url, "md5:00")] {
            assert!(parse(&release(tag, url, digest)).is_err(), "{tag} {url} {digest}");
        }
        assert!(parse(b"{}").is_err() && parse(b"<html>").is_err());
    }

    #[test]
    fn checksums_match_the_published_test_vector() {
        assert_eq!(sha256(b"abc").unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
