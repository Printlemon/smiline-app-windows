//! Automatic updates from this app's GitHub Releases.
//!
//! Each release carries `latest.json` ({ version, file, sha256 }) next to
//! the installer. The app checks 15 seconds after start and then every
//! 4 hours, downloads a newer installer in the background (progress on
//! the taskbar icon), checks its SHA-256, then asks "Restart now / Later".
//! "Later" installs it quietly when the app quits.

use crate::{http, AppState};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::thread;
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

#[derive(Deserialize, Debug)]
struct UpdateInfo {
    version: String,
    file: String,
    sha256: String,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Ready {
    pub version: String,
    pub path: PathBuf,
}

fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let v = v.trim().trim_start_matches('v');
    let core = v.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(|p| p.parse::<u64>().ok());
    Some((parts.next()??, parts.next().flatten().unwrap_or(0), parts.next().flatten().unwrap_or(0)))
}

pub fn current_version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

pub fn ready(app: &AppHandle) -> Option<Ready> {
    app.state::<AppState>().update_ready.lock().ok()?.clone()
}

/// Background checks: 15 seconds after start, then every 4 hours.
pub fn start(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(crate::config::FIRST_UPDATE_CHECK_DELAY);
        loop {
            check(&app, false);
            thread::sleep(crate::config::UPDATE_CHECK_INTERVAL);
        }
    });
}

/// Settings → Check for updates.
pub fn check_manually(app: &AppHandle) {
    if let Some(r) = ready(app) {
        ask_restart(app, &r.version);
        return;
    }
    let app = app.clone();
    thread::spawn(move || check(&app, true));
}

fn message(app: &AppHandle, title: &str, text: &str, kind: MessageDialogKind) {
    let mut d = app.dialog().message(text).title(title).kind(kind);
    if let Some(w) = app.get_window("main") {
        d = d.parent(&w);
    }
    d.show(|_| {});
}

fn check(app: &AppHandle, manual: bool) {
    let state = app.state::<AppState>();
    if state.update_busy.swap(true, Ordering::SeqCst) {
        if manual {
            message(app, "Updates", "Already looking for an update. Please wait a moment.", MessageDialogKind::Info);
        }
        return;
    }
    let result = run_check(app);
    state.update_busy.store(false, Ordering::SeqCst);
    match result {
        Ok(Some(version)) => ask_restart(app, &version),
        Ok(None) => {
            if manual {
                let text = format!("You have the latest version ({}).", current_version(app));
                message(app, "Updates", &text, MessageDialogKind::Info);
            }
        }
        Err(e) => {
            warn!("Update check failed: {e}");
            if manual {
                let text = format!("Could not check for updates.\n\n{e}\n\nCheck the internet connection and try again.");
                message(app, "Updates", &text, MessageDialogKind::Warning);
            }
        }
    }
}

/// Returns the version that is ready to install, if there is a newer one.
fn run_check(app: &AppHandle) -> Result<Option<String>, String> {
    if let Some(r) = ready(app) {
        return Ok(Some(r.version));
    }
    let mut res = http::agent()
        .get(crate::config::UPDATE_INFO_URL)
        .call()
        .map_err(|e| format!("No connection ({e})"))?;
    if res.status().as_u16() == 404 {
        return Ok(None); // no release published yet
    }
    if !res.status().is_success() {
        return Err(format!("The update server answered {}", res.status()));
    }
    let info: UpdateInfo = res.body_mut().read_json().map_err(|e| format!("Bad update information ({e})"))?;

    let current = parse_version(&current_version(app)).ok_or("bad current version")?;
    let latest = parse_version(&info.version).ok_or("bad version in latest.json")?;
    if latest <= current {
        return Ok(None);
    }
    if info.file.contains(['/', '\\']) || !info.file.to_ascii_lowercase().ends_with(".exe") {
        return Err("bad installer name in latest.json".into());
    }
    info!("Version {} is available, downloading", info.version);

    let url = info.url.clone().filter(|u| u.starts_with("https://github.com/")).unwrap_or_else(|| {
        format!("{}/download/v{}/{}", crate::config::RELEASES_URL, info.version, info.file)
    });
    let dir = std::env::temp_dir().join("smiline-lab-update");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&info.file);

    let result = download(app, &url, &path, &info.sha256);
    set_progress(app, None);
    result?;

    info!("Version {} downloaded to {}", info.version, path.display());
    *app.state::<AppState>().update_ready.lock().unwrap() = Some(Ready { version: info.version.clone(), path });
    crate::refresh_ui(app);
    Ok(Some(info.version))
}

fn set_progress(app: &AppHandle, value: Option<u64>) {
    if let Some(w) = app.get_window("main") {
        let _ = w.set_progress_bar(ProgressBarState {
            status: Some(if value.is_some() { ProgressBarStatus::Normal } else { ProgressBarStatus::None }),
            progress: value,
        });
    }
}

fn download(app: &AppHandle, url: &str, path: &PathBuf, sha256: &str) -> Result<(), String> {
    let mut res = http::download_agent().get(url).call().map_err(|e| format!("Download failed ({e})"))?;
    if !res.status().is_success() {
        return Err(format!("Download failed: the server answered {}", res.status()));
    }
    let total: u64 = res
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut reader = res.body_mut().as_reader();
    let mut file = File::create(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut done: u64 = 0;
    let mut last_pct = u64::MAX;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("Download interrupted ({e})"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if total > 0 {
            let pct = done * 100 / total;
            if pct != last_pct {
                last_pct = pct;
                set_progress(app, Some(pct));
            }
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    let got: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !got.eq_ignore_ascii_case(sha256.trim()) {
        let _ = fs::remove_file(path);
        return Err("The downloaded installer is damaged (checksum mismatch). It will be downloaded again later.".into());
    }
    Ok(())
}

fn ask_restart(app: &AppHandle, version: &str) {
    let state = app.state::<AppState>();
    if state.update_asked.swap(true, Ordering::SeqCst) {
        return; // asked already: the top bar shows "Update ready"
    }
    let app2 = app.clone();
    let mut d = app
        .dialog()
        .message(format!(
            "Smiline Lab {version} is ready to install.\n\nRestart now to update? The app reopens by itself in a few seconds. If you choose Later, it updates the next time you quit."
        ))
        .title("Update ready")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom("Restart now".into(), "Later".into()));
    if let Some(w) = app.get_window("main") {
        d = d.parent(&w);
    }
    d.show(move |restart| {
        if restart {
            install_now(&app2);
        }
    });
}

/// Starts the installer and quits. `relaunch` reopens the app afterwards.
fn run_installer(r: &Ready, relaunch: bool) -> bool {
    // /P = progress bar only, /UPDATE = keep shortcuts and settings,
    // /R = start the app again when done.
    let mut cmd = std::process::Command::new(&r.path);
    cmd.arg("/P").arg("/UPDATE");
    if relaunch {
        cmd.arg("/R");
    }
    match cmd.spawn() {
        Ok(_) => {
            info!("Installer for {} started", r.version);
            true
        }
        Err(e) => {
            warn!("Could not start the installer: {e}");
            false
        }
    }
}

pub fn install_now(app: &AppHandle) {
    let Some(r) = ready(app) else { return };
    crate::before_exit(app);
    if run_installer(&r, true) {
        app.state::<AppState>().update_ready.lock().unwrap().take();
        app.exit(0);
    } else {
        message(app, "Update", "The update could not be started. Please try again later.", MessageDialogKind::Warning);
    }
}

/// Called when the app quits with an update waiting ("Later").
pub fn install_on_quit(app: &AppHandle) {
    if let Some(r) = app.state::<AppState>().update_ready.lock().ok().and_then(|mut g| g.take()) {
        run_installer(&r, false);
    }
}

#[cfg(test)]
mod tests {
    use super::parse_version;
    #[test]
    fn versions() {
        assert_eq!(parse_version("1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_version("v1.10.0"), Some((1, 10, 0)));
        assert!(parse_version("1.10.0") > parse_version("1.9.9"));
        assert_eq!(parse_version("2"), Some((2, 0, 0)));
        assert_eq!(parse_version("x"), None);
    }
}
