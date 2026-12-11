//! A tiny log file: %LOCALAPPDATA%\me.smiline.lab\logs\smiline-lab.log

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

static FILE: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let _ = fs::create_dir_all(&dir);
    let path = dir.join("smiline-lab.log");
    // Keep it small: start again when it grows past 1 MB.
    if fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = fs::rename(&path, dir.join("smiline-lab.old.log"));
    }
    let _ = FILE.set(Mutex::new(Some(path)));
}

pub fn dir() -> Option<PathBuf> {
    FILE.get()?.lock().ok()?.as_ref()?.parent().map(|p| p.to_path_buf())
}

pub fn write(level: &str, msg: &str) {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let line = format!("[{secs}] {level} {msg}\n");
    if cfg!(debug_assertions) {
        eprint!("{line}");
    }
    let Some(lock) = FILE.get() else { return };
    let Ok(guard) = lock.lock() else { return };
    if let Some(path) = guard.as_ref() {
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
            let _ = f.write_all(line.as_bytes());
        }
    }
}

#[macro_export]
macro_rules! info {
    ($($arg:tt)*) => { $crate::applog::write("INFO", &format!($($arg)*)) };
}

#[macro_export]
macro_rules! warn {
    ($($arg:tt)*) => { $crate::applog::write("WARN", &format!($($arg)*)) };
}
