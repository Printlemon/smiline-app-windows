//! Settings kept in %APPDATA%\me.smiline.lab\settings.json

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WidgetState {
    pub enabled: bool,
    pub x: Option<i32>,
    pub y: Option<i32>,
}

impl Default for WidgetState {
    fn default() -> Self {
        Self { enabled: true, x: None, y: None }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Settings {
    pub window: Option<WindowState>,
    pub zoom: f64,
    pub dark_mode: bool,
    pub close_to_tray: bool,
    pub tray_hint_shown: bool,
    pub downloads_dir: Option<String>,
    pub widgets: BTreeMap<String, WidgetState>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            window: None,
            zoom: 1.0,
            dark_mode: false,
            close_to_tray: true,
            tray_hint_shown: false,
            downloads_dir: None,
            widgets: BTreeMap::new(),
        }
    }
}

impl Settings {
    pub fn load(path: &PathBuf) -> Self {
        let mut s: Settings = fs::read_to_string(path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        if !(0.25..=5.0).contains(&s.zoom) {
            s.zoom = 1.0;
        }
        s
    }

    pub fn save(&self, path: &PathBuf) {
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let tmp = path.with_extension("json.tmp");
        if let Ok(text) = serde_json::to_string_pretty(self) {
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, path);
            }
        }
    }

    pub fn widget(&self, id: &str) -> WidgetState {
        self.widgets.get(id).cloned().unwrap_or_default()
    }
}
