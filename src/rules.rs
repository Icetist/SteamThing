//! A flat list of "in windows matching X, apply Y", and the composition of what one window gets.
use crate::css::{Bundle, Bundler, Classes};
use regex_lite::Regex;
use serde::Deserialize;
use std::{cell::OnceCell, collections::HashMap, path::{Path, PathBuf}, rc::Rc};

/// What a window reports about itself.
#[derive(Deserialize, Default, Clone, PartialEq, Debug)]
pub struct Ctx {
    #[serde(rename = "t")] pub title: String,
    #[serde(rename = "u")] pub url: String,
    /// Remote content (store, community), as opposed to Steam's own UI.
    #[serde(rename = "w")] pub web: bool,
    /// Indices into `RuleSet::selectors` that currently match.
    #[serde(rename = "s")] pub hits: Vec<usize>,
    /// Random id of the document.
    #[serde(rename = "d", default)] pub doc: u32,
}

#[derive(Clone)]
pub enum Matcher {
    Any,
    Web,
    Pattern(Rc<Regex>),
    /// Title only, whole string (CSS Loader semantics).
    Title(Rc<Regex>),
    UrlContains(String),
    Selector(usize),
}

impl Matcher {
    pub fn hit(&self, c: &Ctx) -> bool {
        match self {
            Self::Any => true,
            Self::Web => c.web,
            // Web pages choose their own titles, so only their URL counts.
            Self::Pattern(r) => (!c.web && r.is_match(&c.title)) || r.is_match(&c.url),
            Self::Title(r) => !c.web && r.is_match(&c.title),
            Self::UrlContains(s) => c.url.contains(s.as_str()),
            Self::Selector(i) => c.hits.contains(i),
        }
    }
    fn is_web(&self) -> bool { matches!(self, Self::Web) || matches!(self, Self::UrlContains(s) if s.starts_with("https://")) }
}

pub struct CssFile { dir: PathBuf, url: String, rel: String, client: OnceCell<Bundle>, web: OnceCell<Bundle> }

impl CssFile {
    fn get(&self, web: bool, classes: Option<Classes>) -> &Bundle {
        // Bundled on first use: options for windows that never open cost nothing.
        (if web { &self.web } else { &self.client }).get_or_init(|| {
            Bundler { base: &self.dir, url: &self.url, embed: web, classes }.file(&self.rel).unwrap_or_default()
        })
    }
}

pub struct Script { pub plugin: String, pub key: String, pub source: String, pub settings: String, /* where its folder is served, and the version */ pub files: String, pub main_world: bool }

pub enum Body { Css(Rc<CssFile>), Inline(String), Module(String), Script(Rc<Script>) }
pub struct Rule { pub on: Matcher, pub body: Body }

#[derive(Default)]
pub struct RuleSet {
    pub rules: Vec<Rule>,
    pub selectors: Vec<String>,
    files: HashMap<PathBuf, Rc<CssFile>>,
}

/// What one window should currently have.
#[derive(Default)]
pub struct Plan { pub css: String, pub links: Vec<String>, pub modules: Vec<String>, pub scripts: Vec<Rc<Script>> }

impl RuleSet {
    /// Millennium semantics: a CSS selector, or a regex searched in title and URL.
    pub fn matcher(&mut self, p: &str, classes: Option<Classes>) -> Option<Matcher> {
        if p == ".*" { return Some(Matcher::Any); }
        let second = p.as_bytes().get(1).copied().unwrap_or(0);
        let is_selector = match p.as_bytes().first() {
            Some(b'.' | b'#') => second.is_ascii_alphabetic() || second == b'_' || second == b'-',
            Some(b'[') => p.contains('=') && p.ends_with(']'),
            _ => false,
        };
        if is_selector { return Some(self.selector(translate(p, classes))); }
        regex(p).map(Matcher::Pattern)
    }
    /// CSS Loader semantics: `~url part~`, `!html class`, or an anchored title regex.
    pub fn decky_matcher(&mut self, p: &str) -> Option<Matcher> {
        if p.len() > 2 && p.starts_with('~') && p.ends_with('~') { return Some(Matcher::UrlContains(p[1..p.len() - 1].to_owned())); }
        if let Some(c) = p.strip_prefix('!') { return Some(self.selector(format!("html[class*={c:?}],body[class*={c:?}]"))); }
        regex(&format!("^(?:{p})$")).map(Matcher::Title)
    }
    fn selector(&mut self, s: String) -> Matcher {
        let i = self.selectors.iter().position(|x| *x == s).unwrap_or_else(|| { self.selectors.push(s); self.selectors.len() - 1 });
        Matcher::Selector(i)
    }

    pub fn push_css(&mut self, on: Matcher, dir: &Path, url: &str, rel: &str, classes: Option<Classes>) {
        let Some(path) = crate::paths::inside(dir, rel) else { return };
        let file = self.files.entry(path).or_insert_with(|| Rc::new(CssFile {
            dir: dir.to_owned(), url: url.to_owned(), rel: rel.to_owned(), client: OnceCell::new(), web: OnceCell::new(),
        })).clone();
        // The translation table is large and dropped after loading, so these are bundled now.
        // Web pages are built separately from the client and keep their own names.
        if classes.is_some_and(|c| c.bare || !on.is_web()) { file.get(on.is_web(), classes); }
        self.rules.push(Rule { on, body: Body::Css(file) });
    }
    pub fn push_inline(&mut self, on: Matcher, css: String) { self.rules.push(Rule { on, body: Body::Inline(css) }); }

    pub fn matching(&self, c: &Ctx) -> Vec<u32> {
        self.rules.iter().enumerate().filter(|(_, r)| r.on.hit(c)).map(|(i, _)| i as u32).collect()
    }

    pub fn plan(&self, hits: &[u32], web: bool) -> Plan {
        let mut p = Plan::default();
        let mut seen: Vec<*const CssFile> = Vec::new();
        for r in hits.iter().map(|&i| &self.rules[i as usize]) {
            match &r.body {
                Body::Css(f) if !seen.contains(&Rc::as_ptr(f)) => {
                    seen.push(Rc::as_ptr(f));
                    let b = f.get(web, None);
                    p.css.push_str(&b.css);
                    for l in &b.links { if !p.links.contains(l) { p.links.push(l.clone()); } }
                }
                Body::Css(_) => {}
                Body::Inline(s) => p.css.push_str(s),
                // Theme code never runs on remote pages.
                Body::Module(u) if !web && !p.modules.contains(u) => p.modules.push(u.clone()),
                Body::Module(_) => {}
                Body::Script(s) => p.scripts.push(s.clone()),
            }
        }
        p
    }
}

/// Replaces old class names wherever they stand as a whole word.
pub fn translate(selector: &str, classes: Option<Classes>) -> String {
    let Some(classes) = classes else { return selector.to_owned() };
    let outside = |c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-');
    // Whole plugins go through here, so words are appended to one string.
    let mut out = String::with_capacity(selector.len());
    for part in selector.split_inclusive(outside) {
        let name = part.trim_end_matches(outside);
        match classes.get(name) {
            Some(new) => { out.push_str(new); out.push_str(&part[name.len()..]); }
            None => out.push_str(part),
        }
    }
    out
}

fn regex(p: &str) -> Option<Rc<Regex>> {
    Regex::new(p).map(Rc::new).map_err(|e| crate::log!("unsupported pattern {p:?}: {e}")).ok()
}

pub fn hash(s: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::hash::DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

/// Modification time, for cache busting.
pub fn stamp(p: &Path) -> u128 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis())
}

/// Changes whenever a file in the folder, or its place, does. Windows lists size and time along with the names, so nothing is opened.
pub fn folder_stamp(dir: &Path) -> u64 {
    use std::hash::{Hash, Hasher};
    fn walk(dir: &Path, h: &mut std::hash::DefaultHasher) {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(m) = e.metadata() else { continue };
            e.file_name().hash(h);
            if m.is_dir() { walk(&e.path(), h) } else { (m.len(), m.modified().ok()).hash(h) }
        }
        // Where the folder ends, so that moving a file to the next one counts.
        u64::MAX.hash(h);
    }
    let mut h = std::hash::DefaultHasher::new();
    walk(dir, &mut h);
    h.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ctx(t: &str, u: &str, web: bool) -> Ctx { Ctx { title: t.into(), url: u.into(), web, ..Default::default() } }

    #[test]
    fn millennium_patterns_search_title_or_url() {
        let mut r = RuleSet::default();
        let m = r.matcher("^Steam$", None).unwrap();
        assert!(m.hit(&ctx("Steam", "", false)) && !m.hit(&ctx("Steam Menu", "", false)));
        let m = r.matcher("https://.*\\.steampowered\\.com(/.*)?", None).unwrap();
        assert!(m.hit(&ctx("x", "https://store.steampowered.com/app/1", true)));
        assert!(matches!(r.matcher(".*", None), Some(Matcher::Any)));
        assert!(matches!(r.matcher(".friendsui-container", None), Some(Matcher::Selector(0))));
        assert!(matches!(r.matcher("[href=\"/a.css\"]", None), Some(Matcher::Selector(1))));
        assert!(r.matcher("(", None).is_none());
    }
    #[test]
    fn a_folder_stamp_changes_with_contents_names_and_places() {
        let d = std::env::temp_dir().join(format!("steamthing-stamp-{}", std::process::id()));
        for f in ["a", "b"] { std::fs::create_dir_all(d.join(f)).unwrap(); }
        std::fs::write(d.join("a/x.css"), "1").unwrap();
        let mut seen = vec![folder_stamp(&d)];
        assert_eq!(folder_stamp(&d), seen[0]);
        std::fs::rename(d.join("a/x.css"), d.join("b/x.css")).unwrap();
        seen.push(folder_stamp(&d));
        std::fs::rename(d.join("b"), d.join("c")).unwrap();
        seen.push(folder_stamp(&d));
        std::fs::write(d.join("c/x.css"), "22").unwrap();
        seen.push(folder_stamp(&d));
        std::fs::remove_dir_all(&d).unwrap();
        assert!((1..seen.len()).all(|i| !seen[..i].contains(&seen[i])), "{seen:?}");
    }
    #[test]
    fn web_pages_cannot_impersonate_client_windows_by_title() {
        let mut r = RuleSet::default();
        for m in [r.matcher("Menu$", None).unwrap(), r.decky_matcher("Steam").unwrap()] {
            assert!(!m.hit(&ctx("Menu", "https://evil.example/", true)) && !m.hit(&ctx("Steam", "https://evil.example/", true)));
        }
    }
    #[test]
    fn window_selectors_follow_renamed_classes() {
        let map = crate::css::ClassMap::from([("_14wqdluDeDnnEcg3OSLEmd", "newname-")]);
        assert_eq!(translate("html ._14wqdluDeDnnEcg3OSLEmd:hover>.x", Some(Classes { map: &map, bare: false })), "html .newname-:hover>.x");
    }
    #[test]
    fn decky_titles_match_whole_string() {
        let mut r = RuleSet::default();
        let m = r.decky_matcher("Steam|SteamLibraryWindow").unwrap();
        assert!(m.hit(&ctx("Steam", "", false)) && !m.hit(&ctx("Steam Settings", "", false)));
        assert!(r.decky_matcher("~Valve%20Steam%20Gamepad~").unwrap().hit(&ctx("", "about:blank?x=Valve%20Steam%20Gamepad", false)));
    }
}
