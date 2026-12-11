//! The Settings menu (opened from the top bar), the tray icon and its menu,
//! and the list of keyboard shortcuts.

use crate::{downloads, updater, widgets, AppState, APP_NAME};
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalPosition, Manager, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const SHORTCUTS: &[(&str, &str)] = &[
    ("Ctrl+K or Ctrl+F", "Search patients, doctors and cases"),
    ("Ctrl+N", "New case"),
    ("Ctrl+T", "Calendar"),
    ("Ctrl+H", "Dashboard home"),
    ("Ctrl+P", "Print or save as PDF"),
    ("F5 / Ctrl+R", "Refresh"),
    ("Alt+Left / Alt+Right", "Back / Forward"),
    ("Ctrl+Plus / Ctrl+Minus / Ctrl+0", "Zoom in / out / reset"),
    ("Ctrl+Shift+D", "Dark mode on/off"),
    ("F11", "Full screen"),
    ("F1", "List of shortcuts"),
    ("Ctrl+Q", "Quit the app"),
];

pub fn show_shortcuts(app: &AppHandle) {
    let text = SHORTCUTS.iter().map(|(k, what)| format!("{k}\t{what}")).collect::<Vec<_>>().join("\n");
    let mut d = app.dialog().message(text).title("Keyboard shortcuts").kind(MessageDialogKind::Info);
    if let Some(w) = crate::main_window(app) {
        d = d.parent(&w);
    }
    d.show(|_| {});
}

fn update_label(app: &AppHandle) -> String {
    match updater::ready(app) {
        Some(r) => format!("Restart to install version {}", r.version),
        None => "Check for updates…".into(),
    }
}

fn settings_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let state = app.state::<AppState>();
    let (tray, dark) = state.with_settings(|s| (s.close_to_tray, s.dark_mode));

    let zoom = SubmenuBuilder::new(app, "Zoom")
        .item(&MenuItemBuilder::with_id("zoom-in", "Zoom in").accelerator("Ctrl+=").build(app)?)
        .item(&MenuItemBuilder::with_id("zoom-out", "Zoom out").accelerator("Ctrl+-").build(app)?)
        .item(&MenuItemBuilder::with_id("zoom-reset", "Actual size").accelerator("Ctrl+0").build(app)?)
        .build()?;

    let mut widget_menu = SubmenuBuilder::new(app, "Desktop widgets");
    for (id, title, on) in widgets::menu_items(app) {
        widget_menu = widget_menu.item(&CheckMenuItemBuilder::with_id(format!("widget:{id}"), title).checked(on).build(app)?);
    }
    let widget_menu = widget_menu
        .separator()
        .item(&MenuItemBuilder::with_id("widgets-all-on", "Show all").build(app)?)
        .item(&MenuItemBuilder::with_id("widgets-all-off", "Hide all").build(app)?)
        .build()?;

    let trouble = SubmenuBuilder::new(app, "Troubleshooting")
        .item(&MenuItemBuilder::with_id("clear-cache", "Clear cache and reload (stays signed in)").build(app)?)
        .item(&MenuItemBuilder::with_id("logs", "Open log folder").build(app)?)
        .item(&MenuItemBuilder::with_id("devtools", "Developer tools").accelerator("Ctrl+Shift+I").build(app)?)
        .build()?;

    MenuBuilder::new(app)
        .item(&CheckMenuItemBuilder::with_id("autostart", "Start with Windows").checked(crate::is_open_at_login(app)).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("tray", "Keep running in the tray when closed").checked(tray).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("dark", "Dark mode").accelerator("Ctrl+Shift+D").checked(dark).build(app)?)
        .item(&zoom)
        .item(&widget_menu)
        .separator()
        .item(&MenuItemBuilder::with_id("print", "Print or save as PDF…").accelerator("Ctrl+P").build(app)?)
        .item(&MenuItemBuilder::with_id("downloads-open", "Open saved files folder").build(app)?)
        .item(&MenuItemBuilder::with_id("downloads-change", "Change saved files folder…").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("update", update_label(app)).build(app)?)
        .item(&MenuItemBuilder::with_id("shortcuts", "Keyboard shortcuts").accelerator("F1").build(app)?)
        .item(&trouble)
        .item(&MenuItemBuilder::with_id("browser", "Open dashboard in browser").build(app)?)
        .item(&MenuItemBuilder::with_id("about", format!("About {APP_NAME}")).build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("logout", "Sign out").build(app)?)
        .item(&MenuItemBuilder::with_id("quit", format!("Quit {APP_NAME}")).accelerator("Ctrl+Q").build(app)?)
        .build()
}

/// Opens the Settings menu under the top bar's Settings button.
pub fn popup_settings(app: &AppHandle, x: f64, y: f64) {
    let Some(win) = crate::main_window(app) else { return };
    match settings_menu(app) {
        Ok(menu) => {
            let _ = win.popup_menu_at(&menu, LogicalPosition::new(x.max(0.0), y.max(0.0)));
        }
        Err(e) => crate::warn!("Settings menu: {e}"),
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id("open", format!("Open {APP_NAME}")).build(app)?)
        .item(&MenuItemBuilder::with_id("reload", "Reload").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("update", update_label(app)).build(app)?)
        .item(&CheckMenuItemBuilder::with_id("autostart", "Start with Windows").checked(crate::is_open_at_login(app)).build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("quit", "Quit").build(app)?)
        .build()
}

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip(APP_NAME)
        .menu(&tray_menu(app)?)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }
            | TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } => crate::show_main(tray.app_handle()),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    if let Err(e) = builder.build(app) {
        crate::warn!("Tray not available: {e}");
    }
    Ok(())
}

/// The tray menu is rebuilt when the update or start-up state changes.
pub fn refresh_tray(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("main"), tray_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

/// Every menu item (Settings menu and tray) ends up here.
pub fn handle(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    match id {
        "open" => crate::show_main(app),
        "reload" => {
            crate::show_main(app);
            crate::reload(app);
        }
        "autostart" => {
            crate::set_open_at_login(app, !crate::is_open_at_login(app));
            refresh_tray(app);
        }
        "tray" => state.update_settings(|s| s.close_to_tray = !s.close_to_tray),
        "dark" => crate::set_dark_mode(app, !crate::is_dark(app)),
        "zoom-in" => crate::zoom(app, 1),
        "zoom-out" => crate::zoom(app, -1),
        "zoom-reset" => crate::zoom(app, 0),
        "widgets-all-on" => widgets::set_all(app, true),
        "widgets-all-off" => widgets::set_all(app, false),
        "print" => crate::print(app),
        "downloads-open" => downloads::open_dir(app),
        "downloads-change" => downloads::choose_dir(app),
        "update" => {
            crate::show_main(app);
            if updater::ready(app).is_some() {
                updater::install_now(app);
            } else {
                updater::check_manually(app);
            }
        }
        "shortcuts" => show_shortcuts(app),
        "clear-cache" => crate::clear_cache(app),
        "logs" => crate::open_logs(app),
        "devtools" => crate::open_devtools(app),
        "browser" => crate::open_external(app, crate::config::start_url().as_str()),
        "about" => crate::about(app),
        "logout" => crate::logout(app),
        "quit" => crate::quit(app),
        other => {
            if let Some(w) = other.strip_prefix("widget:") {
                widgets::toggle(app, w);
            }
        }
    }
}
