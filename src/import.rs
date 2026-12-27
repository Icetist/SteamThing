//! Bringing in themes and plugins: from GitHub, or from an existing Millennium install.
use crate::{config::Config, css::percent, http, paths::{is_safe_name, read_text, write_atomic, Paths}};
use serde_json::Value;
use std::{collections::BTreeMap, fs, io, os::windows::process::CommandExt, path::{Path, PathBuf}, process::Command};

/// theme -> name -> value
type Table = BTreeMap<String, BTreeMap<String, String>>;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const STORE: &str = "https://api.deckthemes.com";

/// Installs a theme from the CSS Loader store by its exact name, and everything it depends on.
pub fn store(p: &Paths, name: &str) -> io::Result<String> {
    let (mut queue, mut done) = (vec![name.to_owned()], Vec::new());
    while let Some(name) = queue.pop() {
        if done.contains(&name) { continue; }
        // The store search is a substring match; packs and look-alikes share words with the real name.
        let found: Value = serde_json::from_slice(&http::get(&format!("{STORE}/themes?perPage=50&search={}", percent(&name)))?)?;
        let theme = found["items"].as_array().into_iter().flatten()
            .filter(|t| t["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(&name)))
            .max_by_key(|t| t["download"]["downloadCount"].as_u64())
            .ok_or_else(|| io::Error::other(format!("the CSS Loader store has no theme named {name:?}")))?;
        let real = theme["name"].as_str().filter(|n| is_safe_name(n)).ok_or_else(|| io::Error::other("unusable theme name"))?;
        if !p.themes().join(real).exists() {
            let blob = theme["download"]["id"].as_str().ok_or_else(|| io::Error::other("theme has no download"))?;
            unpack(p, &http::get(&format!("{STORE}/blobs/{}", percent(blob)))?, real)?;
        }
        queue.extend(crate::theme::open(p, real).iter().flat_map(|m| m.dependencies()).map(|(n, _)| n.clone()));
        done.push(name);
    }
    Ok(done.join(", "))
}

pub fn github(p: &Paths, repo: &str) -> io::Result<String> {
    let repo = repo.trim_start_matches("https://github.com/").trim_end_matches('/').trim_end_matches(".git");
    let valid = |s: &str| is_safe_name(s) && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c));
    let (owner, name) = repo.split_once('/').filter(|(o, n)| valid(o) && valid(n)).ok_or_else(|| io::Error::other("expected owner/repo"))?;
    let zip = http::get(&format!("https://codeload.github.com/{owner}/{name}/zip/HEAD"))?;
    Ok(unpack(p, &zip, name)?.display().to_string())
}

/// Extracts an archive to the folder `x` in `tmp`, which is emptied first.
pub fn untar(zip: &[u8], tmp: &Path) -> io::Result<()> {
    if tmp.exists() { fs::remove_dir_all(tmp)?; }
    fs::create_dir_all(tmp.join("x"))?;
    fs::write(tmp.join("a.zip"), zip)?;
    // Windows ships bsdtar, which reads zip and refuses entries that point outside the target.
    let tar = Path::new(&std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32\\tar.exe");
    let out = Command::new(tar).args(["-xf", "a.zip", "-C", "x"]).current_dir(tmp).creation_flags(CREATE_NO_WINDOW).output()?;
    if !out.status.success() { return Err(io::Error::other(String::from_utf8_lossy(&out.stderr).into_owned())); }
    Ok(())
}

/// Extracts an archive holding one folder and moves that folder to where its kind belongs.
fn unpack(p: &Paths, zip: &[u8], name: &str) -> io::Result<PathBuf> {
    let tmp = p.local.join("install");
    untar(zip, &tmp)?;
    let src = fs::read_dir(tmp.join("x"))?.next().ok_or_else(|| io::Error::other("empty archive"))??.path();
    let is = |f: &str| src.join(f).is_file();
    let dest = if is("skin.json") || is("theme.json") { p.themes().join(name) }
        else if is("plugin.json") && !is("package.json") { p.plugins().join(name) }
        else { return Err(io::Error::other("no skin.json, theme.json or SteamThing plugin.json at the top level (Decky and Millennium plugins must be ported first)")) };
    if dest.exists() { return Err(io::Error::other(format!("{} already exists; remove it first to reinstall", dest.display()))); }
    copy_tree(&src, &dest)?;
    fs::remove_dir_all(&tmp)?;
    Ok(dest)
}

pub fn millennium(p: &Paths) -> io::Result<String> {
    let base = p.steam.join("millennium");
    let mut copied = Vec::new();
    for e in fs::read_dir(base.join("themes"))? {
        let e = e?;
        let Ok(id) = e.file_name().into_string() else { continue };
        let to = p.themes().join(&id);
        if e.path().join("skin.json").is_file() && !to.exists() { copy_tree(&e.path(), &to)?; copied.push(id); }
    }
    let cfg: Value = serde_json::from_str(&read_text(&base.join("config/config.json"))?).map_err(io::Error::other)?;
    let t = &cfg["themes"];
    let table = |v: &Value| -> Table { v.as_object().into_iter().flatten().map(|(id, m)| (id.clone(), m.as_object().into_iter().flatten()
        .map(|(k, v)| (k.clone(), v.as_str().map_or_else(|| v.to_string(), str::to_owned))).collect())).collect() };
    let quick = base.join("config/quick.css");
    if quick.is_file() && !p.root.join("quick.css").exists() { write_atomic(&p.root.join("quick.css"), read_text(&quick)?.as_bytes())?; }
    Config::update(p, |c| {
        c.options.extend(table(&t["conditions"]));
        c.colors.extend(table(&t["themeColors"]));
        if let Some(a) = t["activeTheme"].as_str().filter(|a| p.themes().join(a).is_dir()) { c.themes = vec![a.to_owned()]; }
    })?;
    Ok(format!("Copied themes: {}. Settings imported.", if copied.is_empty() { "none (already present)".into() } else { copied.join(", ") }))
}

pub fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let (kind, dest) = (e.file_type()?, to.join(e.file_name()));
        if e.file_name() == ".git" { continue; }
        if kind.is_dir() { copy_tree(&e.path(), &dest)? } else if kind.is_file() { fs::copy(e.path(), dest)?; }
    }
    Ok(())
}
