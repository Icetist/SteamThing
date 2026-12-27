use crate::paths::{read_text, write_atomic, Paths};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, io};

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// Active theme folders, applied in order.
    pub themes: Vec<String>,
    pub plugins: Vec<String>,
    /// theme -> option -> chosen value
    pub options: BTreeMap<String, BTreeMap<String, String>>,
    /// theme -> css variable -> value
    pub colors: BTreeMap<String, BTreeMap<String, String>>,
    /// New releases come only through `steamthing update`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub manual_updates: bool,
}

impl Config {
    pub fn load(p: &Paths) -> io::Result<Self> {
        if !p.config().exists() { return Ok(Self::default()); }
        serde_json::from_str(&read_text(&p.config())?).map_err(|e| io::Error::other(format!("config.json: {e}")))
    }
    /// Read-modify-write, one at a time across every running copy. A malformed file is an error, never silently replaced.
    pub fn update(p: &Paths, f: impl FnOnce(&mut Self)) -> io::Result<()> {
        let _turn = p.lock("config.lock")?;
        let old = Self::load(p)?;
        let mut new = old.clone();
        f(&mut new);
        if new == old { return Ok(()); }
        write_atomic(&p.config(), &serde_json::to_vec_pretty(&new)?)
    }
}

pub fn toggle(list: &mut Vec<String>, id: &str, on: bool) {
    list.retain(|x| x != id);
    if on { list.push(id.to_owned()); }
}
