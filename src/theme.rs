//! Loads Millennium (`skin.json`) and Decky CSS Loader (`theme.json`) themes into one rule list.
use crate::{config::Config, css::{percent, ClassMap, Classes}, paths::{is_safe_name, read_text, Paths}, rules::{Body, Matcher, Rule, RuleSet}};
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::Path};

pub const LOOPBACK: &str = "https://steamloopback.host/";

const MILLENNIUM_DEFAULTS: &[(&str, &str)] = &[
    ("^Steam$", "libraryroot"), ("^OverlayBrowser_Browser$", "libraryroot"), ("^SP Overlay:", "libraryroot"),
    ("Supernav$", "libraryroot"), ("^notificationtoasts_", "libraryroot"), ("^SteamBrowser_Find$", "libraryroot"),
    ("^OverlayTab\\d+_Find$", "libraryroot"), ("^Steam Big Picture Mode$", "bigpicture"), ("^QuickAccess_", "bigpicture"),
    ("^MainMenu_", "bigpicture"), (".friendsui-container", "friends"), ("Menu$", "libraryroot"),
    (".ModalDialogPopup", "libraryroot"), (".FullModalOverlay", "libraryroot"),
];

/// CSS Loader's named tabs, already expanded.
fn decky_tab(name: &str) -> Option<&'static [&'static str]> {
    Some(match name {
        "desktop" | "Steam" | "SteamLibraryWindow" => &["Steam|SteamLibraryWindow"],
        "desktopchat" => &["!friendsui-container"],
        "desktoppopup" | "desktopoverlay" => &["OverlayBrowser_Browser", "SP Overlay:.*", "notificationtoasts_.*",
            "SteamBrowser_Find", "OverlayTab\\d+_Find", "!ModalDialogPopup", "!FullModalOverlay"],
        "desktopcontextmenu" => &[".*Menu", ".*Supernav"],
        "bigpicture" | "SP" | "Steam Big Picture Mode" => &["Steam Big Picture Mode", "~Valve Steam Gamepad/default~", "~Valve%20Steam%20Gamepad~"],
        "bigpictureoverlay" => &["QuickAccess.*", "MainMenu.*"],
        "QuickAccess" | "QuickAccess_.*" => &["QuickAccess.*"],
        "MainMenu" | "MainMenu_.*" => &["MainMenu.*"],
        "store" => &["~https://store.steampowered.com~", "~https://steamcommunity.com~"],
        "All" => &["Steam Big Picture Mode", "~Valve Steam Gamepad/default~", "~Valve%20Steam%20Gamepad~", "QuickAccess.*", "MainMenu.*"],
        _ => return None,
    })
}

pub struct Manifest { pub id: String, json: Value, is_decky: bool }

pub fn scan(p: &Paths) -> Vec<Manifest> {
    let mut v: Vec<_> = std::fs::read_dir(p.themes()).into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().into_string().ok()).filter_map(|id| open(p, &id)).collect();
    v.sort_by_key(|m| m.id.to_lowercase());
    v
}

pub fn open(p: &Paths, id: &str) -> Option<Manifest> {
    if !is_safe_name(id) { return None; }
    let dir = p.themes().join(id);
    let (file, is_decky) = [("skin.json", false), ("theme.json", true)].into_iter().find(|(f, _)| dir.join(f).is_file())?;
    match serde_json::from_str(&read_text(&dir.join(file)).ok()?) {
        Ok(json) => Some(Manifest { id: id.to_owned(), json, is_decky }),
        Err(e) => { crate::log!("theme {id}: {file}: {e}"); None }
    }
}

fn text(v: &Value) -> String { v.as_str().map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, str::to_owned) }
fn entries(v: &Value) -> impl Iterator<Item = (&String, &Value)> { v.as_object().into_iter().flatten() }
fn strings(v: &Value) -> Vec<&str> {
    match v { Value::String(s) => vec![s], Value::Array(a) => a.iter().filter_map(Value::as_str).collect(), _ => vec![] }
}

/// Turns a theme on together with the themes it depends on, which go before it so it can override them.
/// Option values a dependency is given are only used where the user has not chosen one.
pub fn enable(installed: &[Manifest], cfg: &mut Config, id: &str) {
    if let Some(m) = installed.iter().find(|m| m.id == id) { enable_tree(installed, cfg, m, &mut Vec::new()); }
}

fn enable_tree<'a>(installed: &'a [Manifest], cfg: &mut Config, m: &'a Manifest, seen: &mut Vec<&'a str>) {
    if seen.contains(&m.id.as_str()) { return; }
    seen.push(&m.id);
    for (name, values) in m.dependencies() {
        let Some(dep) = installed.iter().find(|d| d.id == *name || d.json["name"] == json!(name)) else {
            crate::log!("theme {}: needs {name:?}, which is not installed", m.id);
            continue;
        };
        for (option, value) in entries(values) {
            cfg.options.entry(dep.id.clone()).or_default().entry(option.clone()).or_insert_with(|| text(value));
        }
        enable_tree(installed, cfg, dep, seen);
    }
    if !cfg.themes.contains(&m.id) { cfg.themes.push(m.id.clone()); }
}

type Chosen = BTreeMap<String, String>;
fn pick(chosen: Option<&Chosen>, name: &str, def: &Value) -> String {
    chosen.and_then(|c| c.get(name)).cloned().unwrap_or_else(|| text(def))
}

impl Manifest {
    /// CSS Loader: other themes this one needs, with option values for them.
    pub fn dependencies(&self) -> impl Iterator<Item = (&String, &Value)> {
        entries(if self.is_decky { &self.json["dependencies"] } else { &Value::Null })
    }

    /// Description for the settings panel.
    pub fn describe(&self, cfg: &Config) -> Value {
        let j = &self.json;
        let chosen = cfg.options.get(&self.id);
        let mut options = Vec::new();
        for (name, c) in entries(&j[if self.is_decky { "patches" } else { "Conditions" }]) {
            let values: Vec<&String> = entries(&c["values"]).map(|(k, _)| k).collect();
            let mut o = json!({ "name": name, "tab": text(&c["tab"]), "description": text(&c["description"]),
                "values": values, "value": pick(chosen, name, &c["default"]) });
            if c["slider"].is_object() { o["slider"] = c["slider"].clone(); }
            options.push(o);
            for part in c["components"].as_array().into_iter().flatten().filter(|p| p["type"] == "color-picker") {
                let key = component_key(name, part);
                options.push(json!({ "name": key, "color": true, "value": pick(chosen, &key, &part["default"]) }));
            }
        }
        let name = ["display_name", "name"].iter().find_map(|k| j[*k].as_str()).unwrap_or(&self.id);
        json!({ "id": self.id, "name": name, "author": text(&j["author"]), "version": text(&j["version"]),
            "kind": if self.is_decky { "CSS Loader" } else { "Millennium" },
            "active": cfg.themes.contains(&self.id), "options": options })
    }

    pub fn load(&self, p: &Paths, cfg: &Config, classes: &ClassMap, out: &mut RuleSet) {
        let classes = Some(Classes { map: classes, bare: self.is_decky });
        let dir = p.themes().join(&self.id);
        let mut b = Builder { dir: &dir, url: format!("{LOOPBACK}steamthing/{}/", percent(&self.id)), out, classes };
        let chosen = cfg.options.get(&self.id);
        if self.is_decky { self.load_decky(chosen, &mut b) } else { self.load_millennium(chosen, &mut b) }
        if let Some(c) = cfg.colors.get(&self.id).filter(|c| !c.is_empty()) {
            b.vars(Matcher::Any, c.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        }
    }

    fn load_millennium(&self, chosen: Option<&Chosen>, b: &mut Builder) {
        let j = &self.json;
        if let Some(c) = j["RootColors"].as_str() { b.css(Matcher::Any, c); }
        if let Some(c) = j["Steam-WebKit"].as_str() { b.css(Matcher::Web, c); }
        match j["Patches"].as_array() {
            Some(list) if j["UseDefaultPatches"] != json!(true) => for patch in list {
                let Some(m) = patch["MatchRegexString"].as_str().and_then(|s| b.out.matcher(s, b.classes)) else { continue };
                for f in strings(&patch["TargetCss"]) { b.css(m.clone(), f); }
                for f in strings(&patch["TargetJs"]) { b.js(m.clone(), f); }
            },
            _ => for (pattern, stem) in MILLENNIUM_DEFAULTS {
                let Some(m) = b.out.matcher(pattern, b.classes) else { continue };
                b.css(m.clone(), &format!("{stem}.custom.css"));
                b.js(m, &format!("{stem}.custom.js"));
            },
        }
        for (name, c) in entries(&j["Conditions"]) {
            let value = pick(chosen, name, &c["default"]);
            if let Some(var) = c["slider"]["cssVariable"].as_str() {
                let v = format!("{value}{}", text(&c["slider"]["unit"]));
                b.vars(Matcher::Any, [(var, v.as_str())].into_iter());
                continue;
            }
            // A saved value that a theme update removed falls back to the default.
            let sel = c["values"].get(&value).unwrap_or(&c["values"][&text(&c["default"])]);
            for (key, is_js) in [("TargetCss", false), ("TargetJs", true)] {
                let Some(src) = sel[key]["src"].as_str() else { continue };
                for a in strings(&sel[key]["affects"]) {
                    let Some(m) = b.out.matcher(a, b.classes) else { continue };
                    if is_js { b.js(m, src) } else { b.css(m, src) }
                }
            }
        }
    }

    fn load_decky(&self, chosen: Option<&Chosen>, b: &mut Builder) {
        let j = &self.json;
        self.inject(&j["inject"], b);
        for (name, patch) in entries(&j["patches"]) {
            let value = pick(chosen, name, &patch["default"]);
            // Manifest v1 put the option map directly on the patch.
            let values = if patch["values"].is_object() { &patch["values"] } else { patch };
            self.inject(values.get(&value).unwrap_or(&values[&text(&patch["default"])]), b);
            for part in patch["components"].as_array().into_iter().flatten() {
                if text(&part["on"]) != value { continue; }
                let Some(var) = part["css_variable"].as_str() else { continue };
                let var = format!("--{}", var.trim_start_matches("--"));
                let v = pick(chosen, &component_key(name, part), &part["default"]);
                let v = if part["type"] == "image-picker" { format!("url({LOOPBACK}steamthing/{})", percent(&v)) } else { v };
                for m in self.tabs(&strings(&part["tabs"]), b.out) {
                    b.vars(m.clone(), [(var.as_str(), v.as_str())].into_iter());
                    if let Some(c) = v.strip_prefix('#').filter(|_| part["type"] == "color-picker").and_then(rgb) {
                        b.vars(m, [(format!("{var}-rgb").as_str(), c.as_str())].into_iter());
                    }
                }
            }
        }
    }

    fn inject(&self, map: &Value, b: &mut Builder) {
        for (file, tabs) in entries(map) {
            let tabs = strings(tabs);
            if file.starts_with("--") {
                let Some((value, tabs)) = tabs.split_first() else { continue };
                for m in self.tabs(tabs, b.out) { b.vars(m, [(file.as_str(), *value)].into_iter()); }
            } else {
                for m in self.tabs(&tabs, b.out) { b.css(m, file); }
            }
        }
    }

    fn tabs(&self, names: &[&str], out: &mut RuleSet) -> Vec<Matcher> {
        let mut v = Vec::new();
        for n in names {
            // "default" and custom groups come from the theme's own "tabs" table.
            let own = strings(&self.json["tabs"][*n]);
            for n in if own.is_empty() { vec![*n] } else { own } {
                match decky_tab(n) {
                    Some(list) => v.extend(list.iter().filter_map(|n| out.decky_matcher(n))),
                    None => v.extend(out.decky_matcher(n)),
                }
            }
        }
        v
    }
}

fn component_key(patch: &str, part: &Value) -> String { format!("{patch} / {}", text(&part["name"])) }

fn rgb(hex: &str) -> Option<String> {
    let n = u32::from_str_radix(hex.get(..6)?, 16).ok()?;
    Some(format!("{}, {}, {}", n >> 16, n >> 8 & 255, n & 255))
}

struct Builder<'a> { dir: &'a Path, url: String, out: &'a mut RuleSet, classes: Option<Classes<'a>> }

impl Builder<'_> {
    fn css(&mut self, m: Matcher, rel: &str) { self.out.push_css(m, self.dir, &self.url, rel, self.classes); }
    fn js(&mut self, m: Matcher, rel: &str) {
        let Some(path) = crate::paths::inside(self.dir, rel).filter(|p| p.is_file()) else { return };
        let v = crate::rules::stamp(&path);
        let rel = rel.trim_start_matches("./").replace('\\', "/");
        self.out.rules.push(Rule { on: m, body: Body::Module(format!("{}{}?v={v}", self.url, percent(&rel))) });
    }
    fn vars<'v>(&mut self, m: Matcher, vars: impl Iterator<Item = (&'v str, &'v str)>) {
        // Values come from settings; drop anything that could break out of the declaration.
        let own_files = |v: &str| v.replace("/themes_custom/", &format!("{LOOPBACK}steamthing/"));
        let body: String = vars.filter(|(k, v)| k.starts_with("--") && !format!("{k}{v}").contains(['{', '}', ';']))
            .map(|(k, v)| format!("{k}:{};", own_files(v))).collect();
        if !body.is_empty() { self.out.push_inline(m, format!(":root{{{body}}}")); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn decky(id: &str, json: Value) -> Manifest { Manifest { id: id.into(), json, is_decky: true } }

    #[test]
    fn enabling_a_theme_enables_its_dependencies_first() {
        let all = [
            decky("Hero", json!({ "dependencies": { "Mini": { "Size": "0.7", "Tone": "a" }, "Missing": {} } })),
            decky("mini-folder", json!({ "name": "Mini", "dependencies": { "Hero": {} } })),
        ];
        let mut cfg = Config::default();
        cfg.options.entry("mini-folder".into()).or_default().insert("Tone".into(), "mine".into());
        enable(&all, &mut cfg, "Hero");
        assert_eq!(cfg.themes, ["mini-folder", "Hero"]);
        assert_eq!(cfg.options["mini-folder"]["Size"], "0.7");
        assert_eq!(cfg.options["mini-folder"]["Tone"], "mine");
    }

    #[test]
    fn variables_can_point_at_theme_files() {
        let mut out = RuleSet::default();
        let mut b = Builder { dir: Path::new("x"), url: String::new(), out: &mut out, classes: None };
        b.vars(Matcher::Any, [("--i", "url(\"/themes_custom/A%20B/i.svg\")")].into_iter());
        let Body::Inline(css) = &out.rules[0].body else { panic!() };
        assert_eq!(css, ":root{--i:url(\"https://steamloopback.host/steamthing/A%20B/i.svg\");}");
    }
}
