//! Where everything lives on disk, and the two changes made to the Steam folder.
use crate::win;
use std::{fs, io, path::{Path, PathBuf}};

/// Links under `steamui`, which Steam serves as `https://steamloopback.host/<name>/`.
const THEMES_LINK: &str = "steamthing";
pub const SHEETS_LINK: &str = "steamthing-sheets";
pub const PLUGINS_LINK: &str = "steamthing-plugins";
/// Steam plays this file, when it exists, instead of its own movie. Nothing of Steam's is replaced.
const STARTUP_MOVIE: &str = "config\\uioverrides\\movies\\bigpicture_startup.webm";
/// Written next to our config while the movie there is ours, so nobody else's is overwritten or removed.
const MOVIE_OWNED: &str = ".owns-startup-movie";
const CEF_FLAG: &str = ".cef-enable-remote-debugging";
/// Written next to our config when we created the flag, so uninstall never removes someone else's.
const FLAG_OWNED: &str = ".owns-cef-flag";

#[derive(Clone)]
pub struct Paths {
    /// User-editable and watched: config, themes, plugins, quick.css.
    pub root: PathBuf,
    /// Not watched: plugin storage, log, caches.
    pub local: PathBuf,
    pub steam: PathBuf,
}

impl Paths {
    pub fn discover(home: Option<PathBuf>, steam: Option<PathBuf>) -> io::Result<Self> {
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from).ok_or_else(|| io::Error::other(format!("%{k}% is not set")));
        let (root, local) = match home {
            Some(h) => (h.join("roaming"), h.join("local")),
            None => (env("APPDATA")?.join("SteamThing"), env("LOCALAPPDATA")?.join("SteamThing")),
        };
        let steam = steam
            .or_else(|| win::reg_string("Software\\Valve\\Steam", "SteamPath").map(|s| PathBuf::from(s.replace('/', "\\"))))
            .ok_or_else(|| io::Error::other("Steam is not installed (no SteamPath in the registry)"))?;
        for d in [root.join("themes"), root.join("plugins"), local.join("storage"), local.join("sheets")] {
            fs::create_dir_all(d)?;
        }
        Ok(Self { root, local, steam })
    }
    pub fn themes(&self) -> PathBuf { self.root.join("themes") }
    pub fn plugins(&self) -> PathBuf { self.root.join("plugins") }
    /// Composed stylesheets, one file per distinct set of rules.
    pub fn sheets(&self) -> PathBuf { self.local.join("sheets") }
    fn links(&self) -> [(PathBuf, PathBuf); 3] {
        let ui = self.steam.join("steamui");
        [(ui.join(THEMES_LINK), self.themes()), (ui.join(SHEETS_LINK), self.sheets()), (ui.join(PLUGINS_LINK), self.plugins())]
    }
    pub fn config(&self) -> PathBuf { self.root.join("config.json") }
    /// Waits for its turn across every running copy. Ends when the file closes. Lies outside the watched folder, so it causes no reload.
    pub fn lock(&self, name: &str) -> io::Result<fs::File> {
        let file = fs::File::options().read(true).write(true).create(true).truncate(false).open(self.local.join(name))?;
        file.lock()?;
        Ok(file)
    }

    /// Turns on Steam's own debugging switch and links the themes folder. Idempotent.
    pub fn setup(&self) -> io::Result<()> {
        let flag = self.steam.join(CEF_FLAG);
        if !flag.exists() {
            fs::write(&flag, "")?;
            fs::write(self.local.join(FLAG_OWNED), "")?;
        }
        for (link, target) in self.links() {
            let current = fs::read_link(&link).ok();
            if current.as_deref() == Some(target.as_path()) { continue; }
            if current.is_some() { fs::remove_dir(&link)?; }
            win::junction(&link, &target)?;
        }
        Ok(())
    }

    /// Makes Steam play `movie` when Big Picture opens, or its own movie again.
    pub fn set_startup_movie(&self, movie: Option<&Path>) -> io::Result<()> {
        let (target, owned) = (self.steam.join(STARTUP_MOVIE), self.local.join(MOVIE_OWNED));
        let Some(movie) = movie else {
            if owned.exists() {
                if target.exists() { fs::remove_file(&target)?; }
                fs::remove_file(owned)?;
            }
            return Ok(());
        };
        // Copying keeps the time, so the same size and time means the same file.
        let same = |a: &fs::Metadata, b: &fs::Metadata| a.len() == b.len() && a.modified().ok() == b.modified().ok();
        let (new, old) = (fs::metadata(movie)?, fs::metadata(&target).ok());
        if old.as_ref().is_some_and(|old| same(&new, old)) { return Ok(()); }
        if old.is_some() && !owned.exists() { return Err(io::Error::other(format!("{} is not ours, so it stays", target.display()))); }
        if let Some(dir) = target.parent() { fs::create_dir_all(dir)?; }
        fs::write(owned, "")?;
        fs::copy(movie, target).map(drop)
    }

    /// Reverts `setup`. User themes and settings are left alone.
    pub fn teardown(&self) -> io::Result<()> {
        self.set_startup_movie(None)?;
        for (link, _) in self.links() {
            // remove_dir on a junction removes the link only, never the target's contents.
            if fs::read_link(&link).is_ok() { fs::remove_dir(&link)?; }
        }
        let owned = self.local.join(FLAG_OWNED);
        if owned.exists() {
            let _ = fs::remove_file(self.steam.join(CEF_FLAG));
            fs::remove_file(owned)?;
        }
        Ok(())
    }
}

/// Resolves `rel` (from `dir`, a folder in `base`) without letting it leave `base`.
/// Purely textual: asking the file system costs about a millisecond per path with antivirus running.
pub fn resolve(base: &Path, dir: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = dir.to_owned();
    for part in rel.split(['?', '#']).next()?.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => { if out == base || !out.pop() { return None; } }
            // A colon would name a drive or an alternate data stream.
            p if p.contains(':') => return None,
            p => out.push(p),
        }
    }
    (out != base && out.starts_with(base)).then_some(out)
}
pub fn inside(base: &Path, rel: &str) -> Option<PathBuf> { resolve(base, base, rel) }

/// True for names usable as a single folder/file name (theme and plugin ids).
pub fn is_safe_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && !s.starts_with('.') && !s.ends_with([' ', '.'])
        && !s.contains(|c: char| c.is_control() || "\\/:*?\"<>|".contains(c))
}

pub fn read_text(p: &Path) -> io::Result<String> {
    let mut b = fs::read(p)?;
    if b.starts_with(b"\xEF\xBB\xBF") { b.drain(..3); }
    Ok(String::from_utf8(b).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
}

pub fn write_atomic(p: &Path, data: &[u8]) -> io::Result<()> {
    let tmp = p.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(tmp, p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saving_works_while_others_read_the_file() {
        let file = std::env::temp_dir().join(format!("steamthing-save-{}.json", std::process::id()));
        write_atomic(&file, b"0").unwrap();
        let done = std::sync::atomic::AtomicBool::new(false);
        let failed = std::thread::scope(|s| {
            for _ in 0..3 { s.spawn(|| while !done.load(std::sync::atomic::Ordering::Relaxed) { assert!(!read_text(&file).unwrap().is_empty()); }); }
            let failed: Vec<_> = (0..150).filter_map(|n| write_atomic(&file, n.to_string().as_bytes()).err()).collect();
            done.store(true, std::sync::atomic::Ordering::Relaxed);
            failed
        });
        let _ = fs::remove_file(&file);
        assert!(failed.is_empty(), "{} of 150 failed, first: {}", failed.len(), failed[0]);
    }
    #[test]
    fn startup_movie_comes_and_goes_but_never_replaces_someone_elses() {
        let root = std::env::temp_dir().join(format!("steamthing-movie-{}", std::process::id()));
        let p = Paths { root: root.join("r"), local: root.join("l"), steam: root.join("s") };
        fs::create_dir_all(&p.local).unwrap();
        let (mine, target) = (root.join("mine.webm"), p.steam.join(STARTUP_MOVIE));
        fs::write(&mine, "mine").unwrap();
        p.set_startup_movie(Some(&mine)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"mine");
        fs::write(&mine, "newer").unwrap();
        p.set_startup_movie(Some(&mine)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"newer");
        p.set_startup_movie(None).unwrap();
        assert!(!target.exists());
        fs::write(&target, "theirs").unwrap();
        assert!(p.set_startup_movie(Some(&mine)).is_err());
        p.set_startup_movie(None).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"theirs");
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn paths_cannot_leave_their_folder() {
        let b = Path::new("C:\\t\\theme");
        assert_eq!(inside(b, "./a//b/../c.css?v=1").unwrap(), b.join("a").join("c.css"));
        assert_eq!(resolve(b, &b.join("sub"), "../x.css").unwrap(), b.join("x.css"));
        for bad in ["../x", "a/../../x", "..\\x", "C:/x", "a.css:stream", "", ".", "a/.."] { assert!(inside(b, bad).is_none(), "{bad}"); }
        assert_eq!(inside(b, "/etc/x").unwrap(), b.join("etc").join("x"));
    }
}
