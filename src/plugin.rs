//! Plugins: a folder with `plugin.json` plus plain JS files. No per-plugin process or runtime.
use crate::{config::Config, paths::{inside, is_safe_name, read_text, Paths, PLUGINS_LINK}, css::{percent, Classes}, rules::{folder_stamp, translate, Body, Rule, RuleSet, Script}, theme::LOOPBACK};
use serde::Deserialize;
use std::{io, path::PathBuf, rc::Rc};

#[derive(Deserialize)]
pub struct Entry { #[serde(rename = "match")] on: Vec<String>, src: Files, #[serde(default)] world: World }
/// One file, or several that are joined in this order and share one scope.
#[derive(Deserialize)]
#[serde(untagged)]
pub enum Files { One(String), Many(Vec<String>) }
impl Files {
    fn list(&self) -> &[String] { match self { Self::One(f) => std::slice::from_ref(f), Self::Many(v) => v } }
}
#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum World { #[default] Isolated, Main }
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Permissions { pub http: Vec<String> }
/// A value the user can change in the panel: a list of choices, or free text such as an API key.
/// Left empty, it takes the value of the same setting in the plugin named by `same_as`.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Setting { pub name: String, pub label: String, pub description: String, pub default: String, pub values: Vec<String>, pub secret: bool, pub same_as: String }
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Plugin {
    #[serde(skip)] pub id: String,
    pub name: String, pub version: String, pub author: String, pub description: String,
    pub scripts: Vec<Entry>, pub css: Vec<Entry>, pub permissions: Permissions, pub settings: Vec<Setting>,
    /// Played by Steam when Big Picture opens, while this plugin is on.
    startup_movie: Option<String>,
}

pub fn scan(p: &Paths) -> Vec<Plugin> {
    let mut v: Vec<_> = std::fs::read_dir(p.plugins()).into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().into_string().ok()).filter(|id| is_safe_name(id))
        .filter_map(|id| {
            let text = read_text(&p.plugins().join(&id).join("plugin.json")).ok()?;
            match serde_json::from_str::<Plugin>(&text) {
                Ok(x) => Some(Plugin { name: if x.name.is_empty() { id.clone() } else { x.name.clone() }, id, ..x }),
                Err(e) => { crate::log!("plugin {id}: {e}"); None }
            }
        }).collect();
    v.sort_by_key(|x| x.id.to_lowercase());
    v
}

impl Plugin {
    /// Key in `Config::options`. Themes are keyed by folder name, which cannot contain a colon.
    pub fn options_key(id: &str) -> String { format!("plugin:{id}") }

    fn value<'a>(&'a self, cfg: &'a Config, s: &'a Setting) -> &'a str {
        let saved = |id: &str| cfg.options.get(&Self::options_key(id)).and_then(|o| o.get(&s.name)).filter(|v| !v.is_empty());
        saved(&self.id).or_else(|| saved(&s.same_as)).filter(|v| s.values.is_empty() || s.values.contains(v)).unwrap_or(&s.default)
    }

    pub fn settings(&self, cfg: &Config) -> serde_json::Value {
        self.settings.iter().map(|s| (s.name.clone(), self.value(cfg, s).into())).collect::<serde_json::Map<_, _>>().into()
    }

    pub fn startup_movie(&self, p: &Paths) -> Option<PathBuf> { inside(&p.plugins().join(&self.id), self.startup_movie.as_deref()?) }

    /// Class names such as `appdetails_Container` in scripts and CSS become the ones this Steam version uses.
    pub fn load(&self, p: &Paths, cfg: &Config, classes: Classes, out: &mut RuleSet) {
        // Part of the key, so a changed setting restarts the plugin.
        let settings = self.settings(cfg).to_string();
        let dir = p.plugins().join(&self.id);
        // Any change in the folder restarts the plugin and renews the addresses of its files.
        let version = format!("{:x}", folder_stamp(&dir));
        let url = format!("{LOOPBACK}{PLUGINS_LINK}/{}/", percent(&self.id));
        for e in &self.css {
            for (on, f) in e.on.iter().flat_map(|on| e.src.list().iter().map(move |f| (on, f))) { if let Some(m) = out.matcher(on, None) { out.push_css(m, &dir, &url, f, Some(classes)); } }
        }
        for (i, e) in self.scripts.iter().enumerate() {
            let read = |f: &String| inside(&dir, f).ok_or_else(|| io::Error::other(format!("bad path {f}"))).and_then(|p| read_text(&p)).map_err(|e| io::Error::other(format!("{f}: {e}")));
            let source = match e.src.list().iter().map(read).collect::<io::Result<Vec<_>>>() { Ok(s) => translate(&s.join("\n"), Some(classes)), Err(err) => { crate::log!("plugin {}: {err}", self.id); continue } };
            let s = Rc::new(Script { plugin: self.id.clone(), key: format!("{}/{i}@{version}{:x}", self.id, crate::rules::hash(&settings)), source, settings: settings.clone(), files: serde_json::json!([url, version]).to_string(), main_world: e.world == World::Main });
            for on in &e.on { if let Some(m) = out.matcher(on, None) { out.rules.push(Rule { on: m, body: Body::Script(s.clone()) }); } }
        }
    }
    /// Exact host, or `*.example.com` for subdomains. HTTPS only, default port, no credentials.
    pub fn may_fetch(&self, url: &str) -> bool {
        let Some(rest) = url.strip_prefix("https://") else { return false };
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        !host.is_empty() && host.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'.')
            && self.permissions.http.iter().any(|h| match h.strip_prefix("*.") {
                Some(d) => host.strip_suffix(d).is_some_and(|s| s.ends_with('.')),
                None => host.eq_ignore_ascii_case(h),
            })
    }
    pub fn describe(&self, cfg: &Config) -> serde_json::Value {
        serde_json::json!({ "id": self.id, "name": self.name, "version": self.version, "author": self.author,
            "description": self.description, "key": Self::options_key(&self.id), "options": self.settings.iter().map(|s| serde_json::json!({
                "name": s.name, "label": s.label, "description": s.description, "secret": s.secret, "values": s.values, "value": self.value(cfg, s) })).collect::<Vec<_>>(),
            "active": cfg.plugins.contains(&self.id), "hosts": self.permissions.http })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_fall_back_to_defaults_when_missing_or_no_longer_offered() {
        let p: Plugin = serde_json::from_str(r#"{"settings":[{"name":"key"},{"name":"size","default":"M","values":["S","M"]}]}"#).unwrap();
        let p = Plugin { id: "x".into(), ..p };
        let mut cfg = Config::default();
        assert_eq!(p.settings(&cfg), serde_json::json!({ "key": "", "size": "M" }));
        cfg.options.insert("plugin:x".into(), [("key".into(), "abc".into()), ("size".into(), "XL".into())].into());
        assert_eq!(p.settings(&cfg), serde_json::json!({ "key": "abc", "size": "M" }));
    }
    #[test]
    fn fetch_is_limited_to_declared_https_hosts() {
        let p = Plugin { permissions: Permissions { http: vec!["api.a.com".into(), "*.b.com".into()] }, ..Default::default() };
        for ok in ["https://api.a.com/x", "https://API.a.com", "https://x.b.com?q"] { assert!(p.may_fetch(ok), "{ok}"); }
        for bad in ["http://api.a.com/", "https://api.a.com@evil.com/", "https://api.a.com:8080/", "https://evilb.com/", "https://b.com/",
            "https://evil.com/api.a.com", "https://evil.com\\@api.a.com/", "https://"] { assert!(!p.may_fetch(bad), "{bad}"); }
    }
}
