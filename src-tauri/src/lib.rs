//! Smiline Lab: Windows app for the Smiline lab dashboard.
//!
//! The app shows the live dashboard (always up to date with the website)
//! and adds desktop features around it: a top bar with Reload and
//! Settings, tray, shortcuts, printing, saved-files folder, offline screen,
//! dark mode, desktop widgets and automatic updates.
//!
//! It is built with Tauri, which uses the Edge WebView2 already part of
//! Windows instead of shipping a browser, so the installer stays small.
//!
//! Window layout:
//!   main            the window (Windows' own title bar, tinted Smiline blue)
//!   ├─ toolbar      the app's top bar (ui/toolbar.html)
//!   └─ dashboard    the website, below the top bar

#[macro_use]
mod applog;
mod config;
mod downloads;
mod http;
mod menu;
mod settings;
mod updater;
mod widgets;

use settings::{Settings, WindowState};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::window::WindowBuilder;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Rect,
    RunEvent, Url, Webview, WebviewUrl, Window, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

pub const APP_NAME: &str = "Smiline Lab";
const BAR_COLOR: (u8, u8, u8) = (0x14, 0x5d, 0x97);
const PAGE_SCRIPT: &str = include_str!("page.js");
const ZOOM_STEPS: [f64; 11] = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

pub struct AppState {
    pub settings: Mutex<Settings>,
    settings_path: PathBuf,
    pub quitting: AtomicBool,
    pub update_ready: Mutex<Option<updater::Ready>>,
    pub update_busy: AtomicBool,
    pub update_asked: AtomicBool,
    loading: AtomicBool,
    revealed: AtomicBool,
    start_hidden: bool,
    /// Counts page loads, to match "page ready" messages to the right load.
    load_seq: AtomicU64,
    ready_seq: AtomicU64,
    finished_seq: AtomicU64,
    started_since_finish: AtomicBool,
    /// The dashboard page the app last went to (for the offline screen).
    last_target: Mutex<Option<Url>>,
    reconnecting: AtomicBool,
}

impl AppState {
    pub fn with_settings<T>(&self, f: impl FnOnce(&mut Settings) -> T) -> T {
        let mut s = self.settings.lock().unwrap();
        f(&mut s)
    }

    /// Changes a setting and saves the file.
    pub fn update_settings(&self, f: impl FnOnce(&mut Settings)) {
        let mut s = self.settings.lock().unwrap();
        f(&mut s);
        s.save(&self.settings_path);
    }

    pub fn save_settings(&self) {
        self.settings.lock().unwrap().save(&self.settings_path);
    }
}

// ------------------------------------------------------------------ helpers

pub fn dashboard(app: &AppHandle) -> Option<Webview> {
    app.get_webview("dashboard")
}

pub fn main_window(app: &AppHandle) -> Option<Window> {
    app.get_window("main")
}

/// The address of the app's own pages (offline screen), e.g. http://tauri.localhost/
fn app_page_url(app: &AppHandle, page: &str) -> Option<Url> {
    app.get_webview("toolbar")?.url().ok()?.join(page).ok()
}

fn is_app_page(app: &AppHandle, url: &Url) -> bool {
    match app.get_webview("toolbar").and_then(|w| w.url().ok()) {
        Some(own) => own.scheme() == url.scheme() && own.host_str() == url.host_str() && own.port() == url.port(),
        None => false,
    }
}

pub fn open_external(app: &AppHandle, url: &str) {
    match Url::parse(url) {
        Ok(u) if ["https", "http", "mailto", "tel", "whatsapp"].contains(&u.scheme()) => {
            if let Err(e) = app.opener().open_url(url, None::<&str>) {
                warn!("Could not open {url}: {e}");
            }
        }
        _ => warn!("Blocked a link that is not a web address"),
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(d) = dashboard(app) {
        let _ = d.set_focus();
    }
    app.state::<AppState>().revealed.store(true, Ordering::SeqCst);
}

pub fn navigate(app: &AppHandle, url: Url) {
    if let Some(d) = dashboard(app) {
        let _ = d.navigate(url);
    }
}

pub fn eval(app: &AppHandle, js: &str) {
    if let Some(d) = dashboard(app) {
        let _ = d.eval(js);
    }
}

pub fn reload(app: &AppHandle) {
    let Some(d) = dashboard(app) else { return };
    // On the offline screen, "reload" means "try the dashboard again".
    match d.url() {
        Ok(u) if is_app_page(app, &u) => navigate(app, offline_target(&u)),
        _ => {
            let _ = d.reload();
        }
    }
    let _ = d.set_focus();
}

/// Saves everything before the app closes.
pub fn before_exit(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    save_window_state(app);
    widgets::save_positions(app);
    state.save_settings();
}

pub fn quit(app: &AppHandle) {
    before_exit(app);
    app.exit(0);
}

/// Top bar and tray follow the app's state (loading, update ready...).
pub fn refresh_ui(app: &AppHandle) {
    let state = app.state::<AppState>();
    let update = updater::ready(app).map(|r| r.version);
    let _ = app.emit_to(
        "toolbar",
        "toolbar-state",
        serde_json::json!({ "loading": state.loading.load(Ordering::SeqCst), "updateVersion": update }),
    );
    menu::refresh_tray(app);
}

// ------------------------------------------------------------ window state

fn restore_window(app: &AppHandle, win: &Window) {
    let saved = app.state::<AppState>().with_settings(|s| s.window.clone());
    let Some(st) = saved else {
        let _ = win.center();
        return;
    };
    if st.width >= 600 && st.height >= 400 {
        let _ = win.set_size(PhysicalSize::new(st.width, st.height));
    }
    // Only reuse the position if it is still on a connected screen.
    let on_screen = app.available_monitors().unwrap_or_default().iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        st.x < p.x + s.width as i32 - 100
            && st.x + st.width as i32 > p.x + 100
            && st.y >= p.y - 20
            && st.y < p.y + s.height as i32 - 100
    });
    if on_screen {
        let _ = win.set_position(PhysicalPosition::new(st.x, st.y));
    } else {
        let _ = win.center();
    }
}

fn save_window_state(app: &AppHandle) {
    let Some(win) = main_window(app) else { return };
    let maximized = win.is_maximized().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);
    let visible = win.is_visible().unwrap_or(false);
    let state = app.state::<AppState>();
    if maximized || minimized || !visible || win.is_fullscreen().unwrap_or(false) {
        // Keep the last normal size and position; only remember "maximized".
        if visible && !minimized {
            state.with_settings(|s| {
                if let Some(w) = s.window.as_mut() {
                    w.maximized = maximized;
                }
            });
        }
        return;
    }
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else { return };
    state.with_settings(|s| {
        s.window = Some(WindowState { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: false });
    });
}

fn layout(win: &Window) {
    let Ok(size) = win.inner_size() else { return };
    let scale = win.scale_factor().unwrap_or(1.0);
    let bar = (config::TOOLBAR_HEIGHT * scale).round() as u32;
    let app = win.app_handle();
    if let Some(t) = app.get_webview("toolbar") {
        let _ = t.set_bounds(Rect {
            position: PhysicalPosition::new(0, 0).into(),
            size: PhysicalSize::new(size.width, bar.min(size.height)).into(),
        });
    }
    if let Some(d) = app.get_webview("dashboard") {
        let _ = d.set_bounds(Rect {
            position: PhysicalPosition::new(0, bar as i32).into(),
            size: PhysicalSize::new(size.width, size.height.saturating_sub(bar)).into(),
        });
    }
}

/// Windows 11: the title bar takes the Smiline blue so it and the top bar
/// read as one header. (Windows 10 keeps its normal title bar.)
#[cfg(windows)]
fn tint_title_bar(win: &Window) {
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR};
    let Ok(hwnd) = win.hwnd() else { return };
    let hwnd = HWND(hwnd.0 as _);
    let (r, g, b) = BAR_COLOR;
    let caption = COLORREF(r as u32 | (g as u32) << 8 | (b as u32) << 16);
    let text = COLORREF(0x00ff_ffff);
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &caption as *const _ as _, 4);
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR, &text as *const _ as _, 4);
    }
}

#[cfg(not(windows))]
fn tint_title_bar(_win: &Window) {}

// ------------------------------------------------------------ offline screen

fn offline_target(offline_page: &Url) -> Url {
    offline_page
        .query_pairs()
        .find(|(k, _)| k == "target")
        .and_then(|(_, v)| Url::parse(&v).ok())
        .filter(config::is_allowed)
        .unwrap_or_else(config::start_url)
}

fn server_reachable() -> bool {
    match http::agent().head(config::start_url().as_str()).call() {
        Ok(res) => res.status().as_u16() < 500,
        Err(_) => false,
    }
}

/// Watches each page load: if it never shows a real Smiline page (the
/// page script says "ready") and the server cannot be reached, the app
/// shows its own offline screen and comes back by itself.
fn watch_load(app: AppHandle, seq: u64) {
    thread::spawn(move || {
        let state = app.state::<AppState>();
        let mut waited = Duration::ZERO;
        let step = Duration::from_millis(500);
        // Give the page time: 2.5 s after it finished, at most 25 s in all.
        let mut since_finished = Duration::ZERO;
        while waited < Duration::from_secs(25) {
            thread::sleep(step);
            waited += step;
            if state.load_seq.load(Ordering::SeqCst) != seq || state.ready_seq.load(Ordering::SeqCst) >= seq {
                return; // another page is loading, or this one is fine
            }
            if state.finished_seq.load(Ordering::SeqCst) >= seq {
                since_finished += step;
                if since_finished >= Duration::from_millis(2500) {
                    break;
                }
            }
        }
        let current = dashboard(&app).and_then(|d| d.url().ok());
        if current.as_ref().map(|u| is_app_page(&app, u)).unwrap_or(false) {
            return; // already on the offline screen
        }
        if server_reachable() {
            return; // a page without the script (a PDF...) or a slow page
        }
        let target = state.last_target.lock().unwrap().clone().unwrap_or_else(config::start_url);
        warn!("Cannot reach the dashboard ({target})");
        let Some(mut page) = app_page_url(&app, "offline.html") else { return };
        page.query_pairs_mut().append_pair("target", target.as_str());
        navigate(&app, page);
        start_reconnecting(app.clone(), target);
    });
}

fn start_reconnecting(app: AppHandle, target: Url) {
    let state = app.state::<AppState>();
    if state.reconnecting.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        loop {
            thread::sleep(config::RECONNECT_INTERVAL);
            let on_offline_page = dashboard(&app).and_then(|d| d.url().ok()).map(|u| is_app_page(&app, &u)).unwrap_or(false);
            if !on_offline_page {
                break;
            }
            if server_reachable() {
                info!("Server reachable again, reloading");
                navigate(&app, target.clone());
                break;
            }
        }
        app.state::<AppState>().reconnecting.store(false, Ordering::SeqCst);
    });
}

// ------------------------------------------------------------ main window

fn reveal(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.revealed.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
    if state.start_hidden {
        return; // started by Windows at sign-in: stay in the tray
    }
    if let Some(w) = main_window(app) {
        if state.with_settings(|s| s.window.as_ref().map(|w| w.maximized).unwrap_or(false)) {
            let _ = w.maximize();
        }
        let _ = w.show();
        let _ = w.set_focus();
        layout(&w);
    }
    if let Some(d) = dashboard(app) {
        let _ = d.set_focus();
    }
}

fn title_for(raw: &str) -> String {
    let clean = raw
        .trim()
        .trim_start_matches("Smiline")
        .trim_start_matches(|c: char| c == '·' || c == '-' || c == '|' || c == '–' || c.is_whitespace())
        .trim();
    if clean.is_empty() || clean.eq_ignore_ascii_case("lab dashboard") {
        APP_NAME.to_string()
    } else {
        format!("{clean} - {APP_NAME}")
    }
}

fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<AppState>();
    let dark = state.with_settings(|s| s.dark_mode);

    let win = WindowBuilder::new(app, "main")
        .title(APP_NAME)
        .inner_size(1400.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .visible(false)
        .build()?;
    restore_window(app, &win);
    tint_title_bar(&win);

    let size: LogicalSize<f64> = win.inner_size()?.to_logical(win.scale_factor()?);
    let toolbar = WebviewBuilder::new("toolbar", WebviewUrl::App("toolbar.html".into()))
        .background_color(tauri::window::Color(BAR_COLOR.0, BAR_COLOR.1, BAR_COLOR.2, 255));
    win.add_child(toolbar, LogicalPosition::new(0.0, 0.0), LogicalSize::new(size.width, config::TOOLBAR_HEIGHT))?;

    let nav_app = app.clone();
    let popup_app = app.clone();
    let load_app = app.clone();
    let title_app = app.clone();
    let start = config::start_url();
    let dash = WebviewBuilder::new("dashboard", WebviewUrl::External(start))
        .initialization_script(PAGE_SCRIPT)
        .background_color(if dark { tauri::window::Color(27, 27, 31, 255) } else { tauri::window::Color(255, 255, 255, 255) })
        .on_navigation(move |url| {
            // Dashboard pages (and the app's own offline screen) stay in
            // the app; every other site opens in the normal browser.
            if config::is_allowed(url) {
                *nav_app.state::<AppState>().last_target.lock().unwrap() = Some(url.clone());
                return true;
            }
            if is_app_page(&nav_app, url) || url.scheme() == "about" || url.scheme() == "blob" || url.scheme() == "data" {
                return true;
            }
            open_external(&nav_app, url.as_str());
            false
        })
        .on_new_window(move |url, _features| {
            // Invoices, receipts and statements open in their own window
            // (with Print / Save as PDF); WhatsApp and other sites open in
            // the normal browser.
            if config::is_allowed(&url) || url.as_str() == "about:blank" {
                NewWindowResponse::Allow
            } else {
                open_external(&popup_app, url.as_str());
                NewWindowResponse::Deny
            }
        })
        .on_download(|webview, event| downloads::handle(&webview.app_handle().clone(), event))
        .on_document_title_changed(move |webview, title| {
            if let Ok(u) = webview.url() {
                if is_app_page(&title_app, &u) {
                    return;
                }
            }
            if let Some(w) = main_window(&title_app) {
                let _ = w.set_title(&title_for(&title));
            }
        })
        .on_page_load(move |webview, payload| {
            let app = &load_app;
            let state = app.state::<AppState>();
            match payload.event() {
                PageLoadEvent::Started => {
                    let seq = state.load_seq.fetch_add(1, Ordering::SeqCst) + 1;
                    state.started_since_finish.store(true, Ordering::SeqCst);
                    state.loading.store(true, Ordering::SeqCst);
                    refresh_ui(app);
                    watch_load(app.clone(), seq);
                }
                PageLoadEvent::Finished => {
                    // A load that failed early may only report "finished".
                    if !state.started_since_finish.swap(false, Ordering::SeqCst) {
                        let seq = state.load_seq.fetch_add(1, Ordering::SeqCst) + 1;
                        watch_load(app.clone(), seq);
                    }
                    state.finished_seq.store(state.load_seq.load(Ordering::SeqCst), Ordering::SeqCst);
                    state.loading.store(false, Ordering::SeqCst);
                    refresh_ui(app);
                    let url = payload.url().clone();
                    let zoom = state.with_settings(|s| s.zoom);
                    let _ = webview.set_zoom(zoom);
                    if config::is_allowed(&url) {
                        let dark = state.with_settings(|s| s.dark_mode);
                        let _ = webview.eval(format!("window.__smlApp && window.__smlApp.setDark({dark})"));
                        widgets::dashboard_changed(app);
                    }
                    reveal(app);
                }
            }
        });
    let bar = config::TOOLBAR_HEIGHT;
    win.add_child(dash, LogicalPosition::new(0.0, bar), LogicalSize::new(size.width, (size.height - bar).max(0.0)))?;
    layout(&win);

    let ev_app = app.clone();
    win.on_window_event(move |event| {
        let app = &ev_app;
        match event {
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                if let Some(w) = main_window(app) {
                    layout(&w);
                }
                save_window_state(app);
            }
            WindowEvent::Moved(_) => save_window_state(app),
            WindowEvent::CloseRequested { api, .. } => {
                save_window_state(app);
                let state = app.state::<AppState>();
                state.save_settings();
                if state.quitting.load(Ordering::SeqCst) || !state.with_settings(|s| s.close_to_tray) {
                    api.prevent_close();
                    quit(app);
                    return;
                }
                api.prevent_close();
                if let Some(w) = main_window(app) {
                    let _ = w.hide();
                }
                tray_hint(app);
            }
            WindowEvent::Focused(true) => {
                if let Some(d) = dashboard(app) {
                    let _ = d.set_focus();
                }
            }
            _ => {}
        }
    });
    Ok(())
}

fn tray_hint(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.with_settings(|s| s.tray_hint_shown) {
        return;
    }
    state.update_settings(|s| s.tray_hint_shown = true);
    let app2 = app.clone();
    app.dialog()
        .message("Smiline Lab is still running in the tray.\n\nClick the Smiline icon near the clock to open it again. To close it completely, right-click that icon and choose Quit. You can change this in Settings.")
        .title(APP_NAME)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom("OK".into(), "Quit now".into()))
        .show(move |ok| {
            if !ok {
                quit(&app2);
            }
        });
}

fn create_splash(app: &AppHandle) {
    let url = WebviewUrl::App(format!("splash.html#{}", updater::current_version(app)).into());
    let built = tauri::WebviewWindowBuilder::new(app, "splash", url)
        .title(APP_NAME)
        .inner_size(420.0, 320.0)
        .resizable(false)
        .decorations(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .center()
        .build();
    if let Err(e) = built {
        warn!("Splash failed: {e}");
    }
    // Never leave the user looking at the splash.
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(15));
        let a = app.clone();
        let _ = app.run_on_main_thread(move || reveal(&a));
    });
}

// ------------------------------------------------------------ actions

pub fn zoom(app: &AppHandle, step: i32) {
    let state = app.state::<AppState>();
    let current = state.with_settings(|s| s.zoom);
    let idx = ZOOM_STEPS.iter().position(|z| (z - current).abs() < 0.01).unwrap_or(5) as i32;
    let next = if step == 0 { 1.0 } else { ZOOM_STEPS[(idx + step).clamp(0, ZOOM_STEPS.len() as i32 - 1) as usize] };
    state.update_settings(|s| s.zoom = next);
    if let Some(d) = dashboard(app) {
        let _ = d.set_zoom(next);
    }
}

pub fn set_dark_mode(app: &AppHandle, on: bool) {
    app.state::<AppState>().update_settings(|s| s.dark_mode = on);
    eval(app, &format!("window.__smlApp && window.__smlApp.setDark({on})"));
    widgets::broadcast(app);
}

pub fn is_dark(app: &AppHandle) -> bool {
    app.state::<AppState>().with_settings(|s| s.dark_mode)
}

pub fn is_open_at_login(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

pub fn set_open_at_login(app: &AppHandle, on: bool) {
    let r = if on { app.autolaunch().enable() } else { app.autolaunch().disable() };
    if let Err(e) = r {
        warn!("Start with Windows: {e}");
    }
}

pub fn toggle_fullscreen(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let full = w.is_fullscreen().unwrap_or(false);
        let _ = w.set_fullscreen(!full);
    }
}

pub fn print(app: &AppHandle) {
    eval(app, "window.print()");
}

pub fn home(app: &AppHandle) {
    show_main(app);
    navigate(app, config::start_url());
}

pub fn logout(app: &AppHandle) {
    show_main(app);
    navigate(app, config::page_url("logout.php"));
}

/// Empties the browser cache (not the sign-in) and reloads.
pub fn clear_cache(app: &AppHandle) {
    #[cfg(windows)]
    if let Some(d) = dashboard(app) {
        let _ = d.with_webview(|w| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
            use windows::core::w;
            let core: windows::core::Result<ICoreWebView2> = w.controller().CoreWebView2();
            if let Ok(core) = core {
                let _ = core.CallDevToolsProtocolMethod(w!("Network.clearBrowserCache"), w!("{}"), None);
            }
        });
    }
    let app2 = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        reload(&app2);
    });
}

pub fn about(app: &AppHandle) {
    let webview = tauri::webview_version().unwrap_or_else(|_| "unknown".into());
    let text = format!(
        "{APP_NAME} {}\n\nWindows app for the Smiline lab dashboard.\nDashboard: {}\nUpdates install automatically.\n\nMicrosoft Edge WebView2 {webview}",
        updater::current_version(app),
        config::start_url()
    );
    let mut d = app.dialog().message(text).title(format!("About {APP_NAME}")).kind(MessageDialogKind::Info);
    if let Some(w) = main_window(app) {
        d = d.parent(&w);
    }
    d.show(|_| {});
}

pub fn open_devtools(app: &AppHandle) {
    if let Some(d) = dashboard(app) {
        d.open_devtools();
    }
}

pub fn open_logs(app: &AppHandle) {
    if let Some(dir) = applog::dir() {
        let _ = app.opener().open_path(dir.to_string_lossy(), None::<&str>);
    }
}

// ------------------------------------------------------------ commands

/// Buttons of the app's top bar.
#[tauri::command]
fn toolbar_action(app: AppHandle, webview: Webview, action: String, x: Option<f64>, y: Option<f64>) {
    if webview.label() != "toolbar" {
        return;
    }
    match action.as_str() {
        "reload" => reload(&app),
        "settings" => menu::popup_settings(&app, x.unwrap_or(0.0), y.unwrap_or(config::TOOLBAR_HEIGHT)),
        "install-update" => updater::install_now(&app),
        "back" => eval(&app, "history.back()"),
        "forward" => eval(&app, "history.forward()"),
        _ => page_action(app, webview, action),
    }
}

/// Keyboard shortcuts and "page ready" from the dashboard page (see page.js).
#[tauri::command]
fn page_action(app: AppHandle, webview: Webview, action: String) {
    let state = app.state::<AppState>();
    match action.as_str() {
        "ready" => {
            if webview.label() == "dashboard" {
                state.ready_seq.store(state.load_seq.load(Ordering::SeqCst), Ordering::SeqCst);
            }
        }
        "dark" => set_dark_mode(&app, !is_dark(&app)),
        "zoom-in" => zoom(&app, 1),
        "zoom-out" => zoom(&app, -1),
        "zoom-reset" => zoom(&app, 0),
        "fullscreen" => toggle_fullscreen(&app),
        "shortcuts" => menu::show_shortcuts(&app),
        "devtools" => open_devtools(&app),
        "quit" => quit(&app),
        _ => {}
    }
}

// ------------------------------------------------------------ start

pub fn run() {
    let start_hidden = std::env::args().any(|a| a == "--hidden");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            toolbar_action,
            page_action,
            widgets::widget_fetch,
            widgets::widget_task_done,
            widgets::widget_open,
            widgets::widget_hide,
            widgets::widget_info
        ])
        .on_menu_event(|app, event| menu::handle(app, event.id().as_ref()))
        .setup(move |app| {
            let handle = app.handle().clone();
            if let Ok(dir) = app.path().app_log_dir() {
                applog::init(dir);
            }
            info!("{APP_NAME} {} starting", updater::current_version(&handle));

            let settings_path = app.path().app_config_dir()?.join("settings.json");
            app.manage(AppState {
                settings: Mutex::new(Settings::load(&settings_path)),
                settings_path,
                quitting: AtomicBool::new(false),
                update_ready: Mutex::new(None),
                update_busy: AtomicBool::new(false),
                update_asked: AtomicBool::new(false),
                loading: AtomicBool::new(true),
                revealed: AtomicBool::new(false),
                start_hidden,
                load_seq: AtomicU64::new(0),
                ready_seq: AtomicU64::new(0),
                finished_seq: AtomicU64::new(0),
                started_since_finish: AtomicBool::new(false),
                last_target: Mutex::new(None),
                reconnecting: AtomicBool::new(false),
            });

            if !start_hidden {
                create_splash(&handle);
            }
            create_main_window(&handle)?;
            menu::create_tray(&handle)?;
            widgets::init(&handle);
            updater::start(handle.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Smiline Lab");

    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            // Closing the last window should not quit while the app lives
            // in the tray; Quit (or an update) sets `quitting`.
            let state = app.state::<AppState>();
            if code.is_none() && !state.quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
            before_exit(app);
            updater::install_on_quit(app);
        }
        _ => {}
    });
}
