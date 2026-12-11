//! Desktop widgets: small boxes on the desktop that stay behind other
//! windows, so they show when the app is minimized.
//!
//!   today   Today's visits and events (Now / Done / Next)
//!   todo    To do: late tasks and today's, tick them off
//!
//! Data comes from the dashboard's own api.php with the app's sign-in
//! (the WebView2 cookies), so nothing is stored and nothing changes on
//! the server. Doctors (portal accounts) see "sign in to the lab".

use crate::{config, AppState, APP_NAME};
use serde_json::Value;
use std::io::Read;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Webview, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct Def {
    id: &'static str,
    title: &'static str,
    width: f64,
    height: f64,
}

const WIDGETS: [Def; 2] = [
    Def { id: "today", title: "Today's visits", width: 300.0, height: 330.0 },
    Def { id: "todo", title: "To do", width: 300.0, height: 300.0 },
];

fn label(id: &str) -> String {
    format!("widget-{id}")
}

pub fn menu_items(app: &AppHandle) -> Vec<(&'static str, &'static str, bool)> {
    let state = app.state::<AppState>();
    WIDGETS.iter().map(|d| (d.id, d.title, state.with_settings(|s| s.widget(d.id).enabled))).collect()
}

pub fn init(app: &AppHandle) {
    sync(app);
}

fn sync(app: &AppHandle) {
    let state = app.state::<AppState>();
    for (index, def) in WIDGETS.iter().enumerate() {
        let on = state.with_settings(|s| s.widget(def.id).enabled);
        let existing = app.get_webview_window(&label(def.id));
        match (on, existing) {
            (true, None) => create(app, def, index),
            (false, Some(w)) => {
                let _ = w.destroy();
            }
            _ => {}
        }
    }
}

fn create(app: &AppHandle, def: &Def, index: usize) {
    let saved = app.state::<AppState>().with_settings(|s| s.widget(def.id));
    let script = format!("window.__SML_WIDGET__ = {{ id: {:?}, title: {:?} }};", def.id, def.title);
    let built = WebviewWindowBuilder::new(app, label(def.id), WebviewUrl::App("widget.html".into()))
        .title(format!("{} · {APP_NAME}", def.title))
        .initialization_script(&script)
        .inner_size(def.width, def.height)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_bottom(true)
        .shadow(true)
        .focused(false)
        .visible(false)
        .build();
    let win = match built {
        Ok(w) => w,
        Err(e) => {
            crate::warn!("Widget {} failed: {e}", def.id);
            return;
        }
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = match (saved.x, saved.y) {
        (Some(x), Some(y)) if on_screen(app, x, y) => PhysicalPosition::new(x, y),
        _ => default_position(app, index, scale),
    };
    let _ = win.set_position(pos);
    let _ = win.show();

    let id = def.id;
    let app2 = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Moved(p) = event {
            app2.state::<AppState>().with_settings(|s| {
                let mut w = s.widget(id);
                w.x = Some(p.x);
                w.y = Some(p.y);
                s.widgets.insert(id.to_string(), w);
            });
        }
    });
}

fn default_position(app: &AppHandle, index: usize, scale: f64) -> PhysicalPosition<i32> {
    let area = app.primary_monitor().ok().flatten().map(|m| *m.work_area());
    let (ax, ay, aw) = match area {
        Some(a) => (a.position.x, a.position.y, a.size.width as i32),
        None => (0, 0, 1280),
    };
    let margin = (16.0 * scale) as i32;
    let width = (WIDGETS[index].width * scale) as i32;
    let mut y = ay + margin;
    for d in WIDGETS.iter().take(index) {
        y += (d.height * scale) as i32 + (12.0 * scale) as i32;
    }
    PhysicalPosition::new(ax + aw - width - margin, y)
}

fn on_screen(app: &AppHandle, x: i32, y: i32) -> bool {
    app.available_monitors().unwrap_or_default().iter().any(|m| {
        let a = m.work_area();
        x < a.position.x + a.size.width as i32 - 60
            && x + 200 > a.position.x + 60
            && y >= a.position.y - 10
            && y < a.position.y + a.size.height as i32 - 40
    })
}

pub fn save_positions(app: &AppHandle) {
    let state = app.state::<AppState>();
    for def in WIDGETS.iter() {
        if let Some(w) = app.get_webview_window(&label(def.id)) {
            if let Ok(p) = w.outer_position() {
                state.with_settings(|s| {
                    let mut ws = s.widget(def.id);
                    ws.x = Some(p.x);
                    ws.y = Some(p.y);
                    s.widgets.insert(def.id.to_string(), ws);
                });
            }
        }
    }
}

pub fn toggle(app: &AppHandle, id: &str) {
    if !WIDGETS.iter().any(|d| d.id == id) {
        return;
    }
    save_positions(app);
    app.state::<AppState>().update_settings(|s| {
        let mut w = s.widget(id);
        w.enabled = !w.enabled;
        s.widgets.insert(id.to_string(), w);
    });
    sync(app);
}

pub fn set_all(app: &AppHandle, on: bool) {
    save_positions(app);
    app.state::<AppState>().update_settings(|s| {
        for d in WIDGETS.iter() {
            let mut w = s.widget(d.id);
            w.enabled = on;
            s.widgets.insert(d.id.to_string(), w);
        }
    });
    sync(app);
}

/// Sign in / out or a page change in the dashboard: widgets reload.
pub fn dashboard_changed(app: &AppHandle) {
    for def in WIDGETS.iter() {
        let _ = app.emit_to(label(def.id), "widget-refresh", ());
    }
}

/// Dark mode changed.
pub fn broadcast(app: &AppHandle) {
    let dark = crate::is_dark(app);
    for def in WIDGETS.iter() {
        let _ = app.emit_to(label(def.id), "widget-theme", dark);
    }
}

// ------------------------------------------------------------ dashboard API

fn from_widget(webview: &Webview) -> bool {
    webview.label().starts_with("widget-")
}

/// The app's sign-in cookies for the dashboard.
fn cookie_header(app: &AppHandle) -> Result<String, String> {
    let dash = crate::dashboard(app).ok_or("offline")?;
    let cookies = dash.cookies_for_url(config::start_url()).map_err(|e| e.to_string())?;
    Ok(cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; "))
}

fn valid_moment(s: &str) -> bool {
    // "2026-12-11" or "2026-12-11 00:00"
    let b = s.as_bytes();
    (b.len() == 10 || b.len() == 16)
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b' ',
            13 => *c == b':',
            _ => c.is_ascii_digit(),
        })
}

fn get_json(url: &str, cookies: &str) -> Result<Value, String> {
    let mut res = crate::http::agent()
        .get(url)
        .header("Cookie", cookies)
        .header("Accept", "application/json")
        .call()
        .map_err(|_| "offline".to_string())?;
    match res.status().as_u16() {
        200 => res.body_mut().read_json::<Value>().map_err(|_| "error".to_string()),
        401 | 403 => Err("signin".into()),
        _ => Err("error".into()),
    }
}

/// Today's visits and the open tasks, from api.php?action=appointments.list.
#[tauri::command]
pub async fn widget_fetch(app: AppHandle, webview: Webview, start: String, end: String) -> Result<Value, String> {
    if !from_widget(&webview) || !valid_moment(&start) || !valid_moment(&end) {
        return Err("error".into());
    }
    let cookies = cookie_header(&app)?;
    if cookies.is_empty() {
        return Err("signin".into());
    }
    let mut url = config::page_url("api.php");
    url.query_pairs_mut().append_pair("action", "appointments.list").append_pair("start", &start).append_pair("end", &end);
    let url = url.to_string();
    tauri::async_runtime::spawn_blocking(move || get_json(&url, &cookies)).await.map_err(|_| "error".to_string())?
}

/// The dashboard's CSRF token, read from the dashboard page itself.
fn csrf_token(cookies: &str) -> Result<String, String> {
    let mut res = crate::http::agent()
        .get(config::page_url("app.php").as_str())
        .header("Cookie", cookies)
        .call()
        .map_err(|_| "offline".to_string())?;
    if res.status().as_u16() != 200 {
        return Err("signin".into());
    }
    let mut html = String::new();
    res.body_mut().as_reader().take(2_000_000).read_to_string(&mut html).map_err(|_| "error".to_string())?;
    let key = "\"csrf\":\"";
    let start = html.find(key).ok_or("signin")? + key.len();
    let token: String = html[start..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
    if token.is_empty() {
        Err("signin".into())
    } else {
        Ok(token)
    }
}

/// Ticks a task off (or back on) for one day, like the dashboard's box.
#[tauri::command]
pub async fn widget_task_done(app: AppHandle, webview: Webview, id: u64, due_on: String, done: bool) -> Result<(), String> {
    if !from_widget(&webview) || due_on.len() != 10 || !valid_moment(&due_on) {
        return Err("error".into());
    }
    let cookies = cookie_header(&app)?;
    let url = {
        let mut u = config::page_url("api.php");
        u.query_pairs_mut().append_pair("action", "tasks.done");
        u.to_string()
    };
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let token = csrf_token(&cookies)?;
        let body = serde_json::json!({ "id": id, "due_on": due_on, "done": done });
        let mut res = crate::http::agent()
            .post(&url)
            .header("Cookie", &cookies)
            .header("X-CSRF-Token", &token)
            .header("Accept", "application/json")
            .send_json(&body)
            .map_err(|_| "offline".to_string())?;
        let ok = res.status().is_success()
            && res.body_mut().read_json::<Value>().ok().and_then(|v| v.get("ok").and_then(Value::as_bool)).unwrap_or(false);
        if ok { Ok(()) } else { Err("error".into()) }
    })
    .await
    .map_err(|_| "error".to_string())?;
    if result.is_ok() {
        dashboard_changed(&app);
        // The dashboard page reloads its own lists when it is next shown.
    }
    result
}

/// A widget was clicked: bring the app forward on the right page.
#[tauri::command]
pub fn widget_open(app: AppHandle, webview: Webview, what: String) {
    if !from_widget(&webview) {
        return;
    }
    crate::show_main(&app);
    let route = match what.as_str() {
        "calendar" => "#/calendar",
        "overview" => "#/overview",
        _ => return,
    };
    let on_dashboard = crate::dashboard(&app)
        .and_then(|d| d.url().ok())
        .map(|u| config::is_allowed(&u) && u.path().ends_with("/app.php"))
        .unwrap_or(false);
    if on_dashboard {
        crate::eval(&app, &format!("location.hash = {route:?}"));
    } else {
        let mut u = config::page_url("app.php");
        u.set_fragment(Some(&route[1..]));
        crate::navigate(&app, u);
    }
}

/// The × on a widget turns it off (Settings → Desktop widgets turns it on).
#[tauri::command]
pub fn widget_hide(app: AppHandle, webview: Webview) {
    if let Some(id) = webview.label().strip_prefix("widget-") {
        let id = id.to_string();
        let enabled = app.state::<AppState>().with_settings(|s| s.widget(&id).enabled);
        if enabled {
            toggle(&app, &id);
        }
    }
}

#[tauri::command]
pub fn widget_info(app: AppHandle) -> Value {
    serde_json::json!({ "dark": crate::is_dark(&app) })
}
