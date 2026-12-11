fn main() {
    // Each command the pages may call gets its own permission
    // (allow-<name>), granted per page in capabilities/.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "toolbar_action",
        "page_action",
        "widget_fetch",
        "widget_task_done",
        "widget_open",
        "widget_hide",
        "widget_info",
    ])))
    .expect("failed to run tauri-build");
}
