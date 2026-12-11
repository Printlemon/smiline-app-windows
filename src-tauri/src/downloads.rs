//! Saved files: receipts, statements, case files and CSV exports go
//! straight to Documents\Smiline (changeable in Settings), without a
//! "Save as" box. After saving, the app offers Open / Show in folder.

use crate::{AppState, APP_NAME};
use std::path::{Path, PathBuf};
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

pub fn dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = app.state::<AppState>().with_settings(|s| s.downloads_dir.clone()) {
        let p = PathBuf::from(d);
        if p.is_absolute() {
            return p;
        }
    }
    app.path()
        .document_dir()
        .or_else(|_| app.path().download_dir())
        .map(|d| d.join("Smiline"))
        .unwrap_or_else(|_| std::env::temp_dir().join("Smiline"))
}

/// "name.pdf" → "name (2).pdf" when it exists already.
fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = p.extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    (2..1000).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|c| !c.exists()).unwrap_or(first)
}

fn clean_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() { "download".into() } else { n }
}

pub fn handle(app: &AppHandle, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { destination, .. } => {
            let name = destination.file_name().and_then(|n| n.to_str()).map(clean_name).unwrap_or_else(|| "download".into());
            let dir = dir(app);
            if std::fs::create_dir_all(&dir).is_ok() {
                *destination = unique_path(&dir, &name);
            }
            true
        }
        DownloadEvent::Finished { path, success, .. } => {
            if success {
                if let Some(p) = path {
                    after_save(app, p);
                }
            } else {
                crate::warn!("A download did not finish");
            }
            true
        }
        _ => true,
    }
}

fn after_save(app: &AppHandle, path: PathBuf) {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let folder = path.parent().map(|p| p.display().to_string()).unwrap_or_default();
    let app2 = app.clone();
    let mut d = app
        .dialog()
        .message(format!("Saved \"{name}\" in\n{folder}"))
        .title(APP_NAME)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNoCancelCustom("Open".into(), "Show in folder".into(), "Close".into()));
    if let Some(w) = crate::main_window(app) {
        d = d.parent(&w);
    }
    d.show_with_result(move |choice| {
        use tauri_plugin_dialog::MessageDialogResult as R;
        let opener = app2.opener();
        match choice {
            R::Yes => {
                let _ = opener.open_path(path.to_string_lossy(), None::<&str>);
            }
            R::No => {
                let _ = opener.reveal_item_in_dir(&path);
            }
            R::Custom(label) if label == "Open" => {
                let _ = opener.open_path(path.to_string_lossy(), None::<&str>);
            }
            R::Custom(label) if label == "Show in folder" => {
                let _ = opener.reveal_item_in_dir(&path);
            }
            _ => {}
        }
    });
}

pub fn open_dir(app: &AppHandle) {
    let d = dir(app);
    let _ = std::fs::create_dir_all(&d);
    let _ = app.opener().open_path(d.to_string_lossy(), None::<&str>);
}

pub fn choose_dir(app: &AppHandle) {
    let app = app.clone();
    let start = dir(&app);
    let mut picker = app.dialog().file().set_title("Where should the app save files?").set_directory(&start);
    if let Some(w) = crate::main_window(&app) {
        picker = picker.set_parent(&w);
    }
    picker.pick_folder(move |folder| {
        if let Some(path) = folder.and_then(|f| f.into_path().ok()) {
            let text = path.to_string_lossy().to_string();
            app.state::<AppState>().update_settings(|s| s.downloads_dir = Some(text));
        }
    });
}
