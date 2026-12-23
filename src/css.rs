//! CSS bundler: inlines relative `@import`s, rebases `url()`s, strips comments,
//! and (for CSS Loader themes) rewrites old Steam class names to current ones.
use crate::paths::{inside, read_text, resolve};
use std::{collections::HashMap, fs, path::{Path, PathBuf}};

/// Borrows from the text of the table, which has about 95,000 names.
pub type ClassMap<'a> = HashMap<&'a str, &'a str>;

/// Old class names to current ones.
#[derive(Clone, Copy)]
pub struct Classes<'a> {
    pub map: &'a ClassMap<'a>,
    /// Also translate bare names such as `Header`. CSS Loader themes rely on it; elsewhere
    /// those are as likely to be a theme's own classes.
    pub bare: bool,
}

impl<'a> Classes<'a> {
    pub fn get(self, name: &str) -> Option<&'a str> {
        (self.bare || is_generated(name)).then(|| self.map.get(name).copied()).flatten()
    }
}

/// `_3mz8wQ6Q44B8P7pzPP4Iyw` or `steamdesktop_OuterFrame`.
fn is_generated(n: &str) -> bool {
    let hashed = (18..=26).contains(&n.len()) && n.bytes().any(|c| c.is_ascii_digit());
    hashed || n.split_once('_').is_some_and(|(module, name)| !module.is_empty() && module.bytes().all(|c| c.is_ascii_lowercase()) && name.starts_with(|c: char| c.is_ascii_uppercase()))
}

pub struct Bundler<'a> {
    /// Theme folder; nothing outside it is ever read.
    pub base: &'a Path,
    /// Public URL of `base`, ending in `/`.
    pub url: &'a str,
    /// Web pages cannot rely on the loopback host, so small assets are embedded.
    pub embed: bool,
    pub classes: Option<Classes<'a>>,
}

#[derive(Default, Clone, Debug, PartialEq)]
pub struct Bundle { pub css: String, pub links: Vec<String>, files: usize }

const MAX_EMBED: u64 = 512 * 1024;
const MAX_DEPTH: usize = 16;
/// Per bundle. Repeated nested imports grow exponentially; real themes stay far below this.
const MAX_FILES: usize = 1000;
const MAX_BYTES: usize = 32 << 20;

impl Bundler<'_> {
    pub fn file(&self, rel: &str) -> Option<Bundle> {
        let path = inside(self.base, rel)?;
        let mut out = Bundle::default();
        self.append(&path, &mut out, &mut Vec::new());
        Some(out)
    }

    fn append(&self, path: &Path, out: &mut Bundle, stack: &mut Vec<PathBuf>) {
        if stack.len() >= MAX_DEPTH || stack.iter().any(|p| p == path) { return; }
        if out.files >= MAX_FILES || out.css.len() >= MAX_BYTES { return; }
        out.files += 1;
        if out.files == MAX_FILES { crate::log!("css: too many imports in {}", self.base.display()); }
        let src = match read_text(path) {
            Ok(s) => s,
            // Most themes leave out some of the default files.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && stack.is_empty() => return,
            Err(e) => return crate::log!("css {}: {e}", path.display()),
        };
        stack.push(path.to_owned());
        out.css.reserve(src.len());
        self.scan(&src, path.parent().unwrap_or(self.base), out, stack);
        stack.pop();
        out.css.push('\n');
    }

    fn scan(&self, src: &str, dir: &Path, out: &mut Bundle, stack: &mut Vec<PathBuf>) {
        let b = src.as_bytes();
        let (mut i, mut copied) = (0, 0);
        // Everything matched below starts and ends on ASCII, so slicing is always on char boundaries.
        while i < b.len() {
            match b[i] {
                b'/' if b.get(i + 1) == Some(&b'*') => {
                    out.css.push_str(&src[copied..i]);
                    i = src[i + 2..].find("*/").map_or(b.len(), |n| i + n + 4);
                    copied = i;
                }
                b'"' | b'\'' => i = string_end(b, i),
                b'\\' => i += 2,
                b'@' if starts_ci(b, i, b"@import") => {
                    out.css.push_str(&src[copied..i]);
                    let end = statement_end(b, i);
                    self.import(&src[i + 7..end], dir, out, stack);
                    i = (end + 1).min(b.len());
                    copied = i;
                }
                b'@' if starts_ci(b, i, b"@charset") => {
                    out.css.push_str(&src[copied..i]);
                    i = (statement_end(b, i) + 1).min(b.len());
                    copied = i;
                }
                b'u' | b'U' if starts_ci(b, i, b"url(") && (i == 0 || !is_ident(b[i - 1])) => {
                    let (raw, end) = url_body(src, i + 4);
                    if let Some(new) = self.rebase(raw, dir) {
                        out.css.push_str(&src[copied..i]);
                        out.css.push_str("url(\"");
                        out.css.push_str(&new);
                        out.css.push_str("\")");
                        copied = end;
                    }
                    i = end;
                }
                b'.' if self.classes.is_some() => {
                    let end = ident_end(b, i + 1);
                    if let Some(new) = self.classes.and_then(|m| m.get(&src[i + 1..end])) {
                        out.css.push_str(&src[copied..=i]);
                        out.css.push_str(new);
                        copied = end;
                    }
                    i = end.max(i + 1);
                }
                b'[' if self.classes.is_some() && starts_ci(b, i, b"[class") => {
                    let end = src[i..].find(']').map_or(b.len(), |n| i + n);
                    if let Some(q) = src[i..end].find(['"', '\'']).map(|n| i + n + 1) {
                        let close = string_end(b, q - 1).min(end).saturating_sub(1).max(q);
                        if let Some(new) = src.get(q..close).and_then(|name| self.classes?.get(name)) {
                            out.css.push_str(&src[copied..q]);
                            out.css.push_str(new);
                            copied = close;
                        }
                    }
                    i = end;
                }
                _ => i += 1,
            }
        }
        out.css.push_str(src.get(copied..).unwrap_or(""));
    }

    /// `rest` is everything between `@import` and `;`.
    fn import(&self, rest: &str, dir: &Path, out: &mut Bundle, stack: &mut Vec<PathBuf>) {
        let rest = rest.trim();
        let (target, tail) = if starts_ci(rest.as_bytes(), 0, b"url(") {
            let (raw, end) = url_body(rest, 4);
            (raw, rest[end..].trim())
        } else if rest.starts_with(['"', '\'']) {
            let end = string_end(rest.as_bytes(), 0);
            (rest[1..end].trim_end_matches(['"', '\'']), rest[end..].trim())
        } else { return };
        if is_absolute(target) {
            if target.starts_with("https://") && !out.links.iter().any(|l| l == target) { out.links.push(target.to_owned()); }
            return;
        }
        let Some(path) = self.locate(target, dir) else { return crate::log!("css: refused import {target} in {}", dir.display()) };
        // `layer(x)` / `supports(..)` / media queries become the equivalent wrapping block.
        let wrap = match tail {
            "" => None,
            t if t.starts_with("layer(") => t[6..].split(')').next().map(|n| format!("@layer {n}{{")),
            "layer" => Some("@layer{".to_owned()),
            t if t.starts_with("supports(") => Some(format!("@supports {}{{", &t[8..])),
            t => Some(format!("@media {t}{{")),
        };
        if let Some(w) = &wrap { out.css.push_str(w); }
        self.append(&path, out, stack);
        if wrap.is_some() { out.css.push('}'); }
    }

    fn locate(&self, target: &str, dir: &Path) -> Option<PathBuf> {
        // CSS Loader themes address their own files as /themes_custom/<theme>/<path>.
        if let Some(rest) = target.strip_prefix("/themes_custom/") {
            return inside(self.base, rest.split_once('/')?.1);
        }
        resolve(self.base, dir, target)
    }

    fn rebase(&self, raw: &str, dir: &Path) -> Option<String> {
        if raw.is_empty() || raw.starts_with('#') || is_absolute(raw) { return None; }
        if raw.starts_with('/') && !raw.starts_with("/themes_custom/") { return None; }
        let path = self.locate(raw, dir)?;
        if self.embed && fs::metadata(&path).is_ok_and(|m| m.len() <= MAX_EMBED) {
            return Some(format!("data:{};base64,{}", mime(&path), base64(&fs::read(&path).ok()?)));
        }
        let rel = path.strip_prefix(self.base).ok()?.to_string_lossy().replace('\\', "/");
        Some(format!("{}{}", self.url, percent(&rel)))
    }
}

fn is_absolute(u: &str) -> bool { u.starts_with("//") || u.split_once(':').is_some_and(|(s, _)| s.len() > 1 && s.bytes().all(|c| c.is_ascii_alphanumeric())) }
fn is_ident(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' || c == b'-' || c >= 0x80 }
fn ident_end(b: &[u8], mut i: usize) -> usize { while i < b.len() && is_ident(b[i]) { i += 1; } i }
fn starts_ci(b: &[u8], i: usize, pat: &[u8]) -> bool { b.get(i..i + pat.len()).is_some_and(|s| s.eq_ignore_ascii_case(pat)) }

/// Index just past the closing quote of the string opening at `i`.
fn string_end(b: &[u8], i: usize) -> usize {
    let mut j = i + 1;
    while j < b.len() {
        match b[j] { b'\\' => j += 2, c if c == b[i] => return j + 1, _ => j += 1 }
    }
    b.len()
}

fn statement_end(b: &[u8], mut i: usize) -> usize {
    while i < b.len() {
        match b[i] {
            b';' => return i,
            b'"' | b'\'' => i = string_end(b, i),
            // Semicolons are legal inside url(...).
            b'(' => while i < b.len() && b[i] != b')' { i = if matches!(b[i], b'"' | b'\'') { string_end(b, i) } else { i + 1 } },
            _ => i += 1,
        }
    }
    b.len()
}

/// Contents of `url(` starting at `i`, and the index just past `)`.
fn url_body(src: &str, i: usize) -> (&str, usize) {
    let b = src.as_bytes();
    let start = (i..b.len()).find(|&k| !b[k].is_ascii_whitespace()).unwrap_or(b.len());
    let scan_from = match b.get(start) { Some(b'"' | b'\'') => string_end(b, start), _ => start };
    let close = src[scan_from..].find(')').map_or(b.len(), |n| scan_from + n);
    let body = src[start..close].trim();
    let body = body.strip_prefix(['"', '\'']).map_or(body, |s| s.strip_suffix(['"', '\'']).unwrap_or(s));
    (body, (close + 1).min(b.len()))
}

pub fn percent(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for &c in s.as_bytes() {
        if c.is_ascii_alphanumeric() || b"-_.~/".contains(&c) { o.push(c as char) } else { o.push_str(&format!("%{c:02X}")) }
    }
    o
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "svg" => "image/svg+xml", "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "webp" => "image/webp",
        "gif" => "image/gif", "woff2" => "font/woff2", "woff" => "font/woff", "ttf" => "font/ttf", "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut o = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 { o.push(if k <= c.len() { T[(n >> (18 - 6 * k) & 63) as usize] as char } else { '=' }); }
    }
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("steamthing-css-{name}-{}", std::process::id()));
        fs::create_dir_all(d.join("sub")).unwrap();
        d
    }
    fn bundle(d: &Path, classes: Option<&ClassMap>, embed: bool) -> Bundle {
        let classes = classes.map(|map| Classes { map, bare: true });
        Bundler { base: d, url: "https://h/t/", embed, classes }.file("a.css").unwrap()
    }

    #[test]
    fn inlines_nested_imports_and_rebases_their_urls() {
        let d = dir("nest");
        fs::write(d.join("a.css"), "/* c */@import url('sub/b.css') screen;\n@import \"https://f/x;y.css\";.a{x:url(sub/i.png)}").unwrap();
        fs::write(d.join("sub/b.css"), ".é{y:url('i.png')} .k{content:\"url(no) /*no*/\"}").unwrap();
        fs::write(d.join("sub/i.png"), "abcd").unwrap();
        let b = bundle(&d, None, false);
        assert_eq!(b.links, ["https://f/x;y.css"]);
        assert!(b.css.contains("@media screen{.é{y:url(\"https://h/t/sub/i.png\")}"), "{}", b.css);
        assert!(b.css.contains("content:\"url(no) /*no*/\""));
        assert!(b.css.contains(".a{x:url(\"https://h/t/sub/i.png\")}") && !b.css.contains("/* c */"));
        assert!(bundle(&d, None, true).css.contains("data:image/png;base64,YWJjZA=="));
    }

    #[test]
    fn survives_cycles_escapes_and_truncated_input() {
        let d = dir("cycle");
        fs::write(d.join("a.css"), "@import 'a.css'; @import '../../../Windows/win.ini'; .b{c:url(").unwrap();
        assert!(bundle(&d, None, false).css.contains(".b{c:url("));
        for s in ["\\", "\"", "/*", "@import", "@import url(", "url('", ".", "[class", "[class=\"", "a\\é"] {
            fs::write(d.join("a.css"), s).unwrap();
            bundle(&d, Some(&ClassMap::new()), false);
        }
    }

    #[test]
    fn exponential_imports_are_cut_off() {
        let d = dir("exp");
        fs::write(d.join("a.css"), "@import 'l0.css';").unwrap();
        for i in 0..12 { fs::write(d.join(format!("l{i}.css")), format!("@import 'l{}.css';", i + 1).repeat(10)).unwrap(); }
        assert_eq!(bundle(&d, None, false).files, MAX_FILES);
    }

    #[test]
    fn never_panics_on_scrambled_input() {
        let d = dir("fuzz");
        let parts = ["[class", "[class*=\"", "é", "\"", "'", "]", "\\", "/*", "*/", "@import ", "@charset", "url(", ")", ";", ".", "old", "{", "}", "😀", " ", "layer(", "a.css", "data:x"];
        let (mut seed, classes) = (7u64, ClassMap::from([("old".into(), "né".into())]));
        for _ in 0..20_000 {
            let mut s = String::new();
            for _ in 0..12 { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); s.push_str(parts[(seed >> 33) as usize % parts.len()]); }
            Bundler { base: &d, url: "u/", embed: false, classes: Some(Classes { map: &classes, bare: true }) }.scan(&s, &d, &mut Bundle::default(), &mut vec![d.join("a.css")]);
        }
    }

    #[test]
    fn translates_class_names() {
        let d = dir("cls");
        fs::write(d.join("a.css"), ".old:hover,.x .old2>[class*=\"old\"]{margin:.5em}").unwrap();
        let m = ClassMap::from([("old".into(), "NEW".into())]);
        assert_eq!(bundle(&d, Some(&m), false).css.trim(), ".NEW:hover,.x .old2>[class*=\"NEW\"]{margin:.5em}");
    }

    #[test]
    fn only_generated_names_are_translated_outside_css_loader_themes() {
        let map = ClassMap::from([("_3mz8wQ6Q44B8P7pzPP4Iyw", "a-"), ("steamdesktop_OuterFrame", "b-"), ("Header", "c-")]);
        let c = Classes { map: &map, bare: false };
        assert_eq!([c.get("_3mz8wQ6Q44B8P7pzPP4Iyw"), c.get("steamdesktop_OuterFrame"), c.get("Header")], [Some("a-"), Some("b-"), None]);
        assert_eq!(Classes { bare: true, ..c }.get("Header"), Some("c-"));
    }

    #[test]
    fn base64_padding() { assert_eq!([base64(b"a"), base64(b"ab"), base64(b"abc")], ["YQ==", "YWI=", "YWJj"]); }
}
