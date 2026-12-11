// Settings menu (opened from the top bar) and keyboard shortcuts.

const { app, Menu, dialog, shell } = require("electron");

// Runs a small script in the dashboard page. Returns false when the
// element does not exist (for example on the sign-in page).
function clickFirstVisible(webContents, selectors) {
    const script = `(function () {
        var list = ${JSON.stringify(selectors)};
        for (var i = 0; i < list.length; i++) {
            var el = document.querySelector(list[i]);
            if (el && el.offsetParent !== null) { el.click(); return true; }
        }
        return false;
    })()`;
    return webContents.executeJavaScript(script, true).catch(() => false);
}

// Opens a page of the lab dashboard (app.php#/calendar...).
function goTo(webContents, route) {
    const script = `(function () {
        if (/\\/app\\.php$/.test(location.pathname)) { location.hash = ${JSON.stringify(route)}; return true; }
        if (/\\/portal\\.php$/.test(location.pathname)) return false;
        location.href = location.origin + "/app.php" + ${JSON.stringify(route)};
        return true;
    })()`;
    return webContents.executeJavaScript(script, true).catch(() => false);
}

function focusSearch(webContents) {
    const script = `(function () {
        var ids = ["global-search"];
        for (var i = 0; i < ids.length; i++) {
            var el = document.getElementById(ids[i]);
            if (el && el.offsetParent !== null) { el.focus(); if (el.select) el.select(); return true; }
        }
        var any = document.querySelector('input[type="search"]');
        if (any && any.offsetParent !== null) { any.focus(); return true; }
        return false;
    })()`;
    return webContents.executeJavaScript(script, true).catch(() => false);
}

const SHORTCUTS = [
    ["Ctrl+F or Ctrl+K", "Search patients, doctors and cases"],
    ["Ctrl+N", "New case"],
    ["Ctrl+T", "Calendar"],
    ["Ctrl+H", "Dashboard home"],
    ["Ctrl+P", "Print this page"],
    ["Ctrl+S", "Save this page as PDF"],
    ["F5 / Ctrl+R", "Refresh"],
    ["Alt+Left / Alt+Right", "Back / Forward"],
    ["Ctrl+Plus / Ctrl+Minus / Ctrl+0", "Zoom in / out / reset"],
    ["Ctrl+Shift+D", "Dark mode on/off"],
    ["F11", "Full screen"],
    ["F1", "List of shortcuts"],
    ["Ctrl+Q", "Quit the app"]
];

function showShortcuts(win) {
    dialog.showMessageBox(win, {
        type: "info",
        title: "Keyboard shortcuts",
        message: "Keyboard shortcuts",
        detail: SHORTCUTS.map(([keys, what]) => `${keys}\t${what}`).join("\n"),
        buttons: ["OK"]
    });
}

// actions: callbacks provided by main.js
let actions = null;

// The Settings menu, opened by the Settings button in the app's top bar.
// Shortcuts shown next to items are handled by handleKey below.
function buildSettings(a) {
    actions = a;
    const wc = (win) => actions.targetContents(win);
    const key = (accelerator) => ({ accelerator, registerAccelerator: false });
    const updateLabel = actions.updateReady()
        ? `Restart to install version ${actions.updateReady()}`
        : "Check for updates…";

    return Menu.buildFromTemplate([
                {
                    label: "Start with Windows",
                    type: "checkbox",
                    checked: actions.isOpenAtLogin(),
                    enabled: app.isPackaged,
                    click: (m) => actions.setOpenAtLogin(m.checked)
                },
                {
                    label: "Keep running in the tray when closed",
                    type: "checkbox",
                    checked: actions.isCloseToTray(),
                    click: (m) => actions.setCloseToTray(m.checked)
                },
                {
                    label: "Dark mode",
                    type: "checkbox",
                    ...key("CmdOrCtrl+Shift+D"),
                    checked: actions.isDarkMode(),
                    click: (m) => actions.setDarkMode(m.checked)
                },
                {
                    label: "Zoom",
                    submenu: [
                        { label: "Zoom in", ...key("CmdOrCtrl+="), click: (m, win) => actions.zoom(win, +0.5) },
                        { label: "Zoom out", ...key("CmdOrCtrl+-"), click: (m, win) => actions.zoom(win, -0.5) },
                        { label: "Actual size", ...key("CmdOrCtrl+0"), click: (m, win) => actions.zoom(win, 0) }
                    ]
                },
                { label: "Widgets", submenu: actions.widgetMenu() },
                { type: "separator" },
                { label: "Print…", ...key("CmdOrCtrl+P"), click: (m, win) => actions.print(wc(win)) },
                { label: "Save page as PDF…", ...key("CmdOrCtrl+S"), click: (m, win) => actions.savePdf(wc(win)) },
                { label: "Open saved files folder", click: () => actions.openDownloads() },
                { label: "Change saved files folder…", click: (m, win) => actions.chooseDownloads(win) },
                { type: "separator" },
                { label: updateLabel, click: () => actions.checkUpdates() },
                { label: "Keyboard shortcuts", ...key("F1"), click: (m, win) => showShortcuts(win) },
                {
                    label: "Troubleshooting",
                    submenu: [
                        { label: "Clear cache and reload (stays logged in)", click: () => actions.clearCache() },
                        { label: "Open log folder", click: () => actions.openLogs() },
                        { label: "Developer tools", ...key("CmdOrCtrl+Shift+I"), click: (m, win) => wc(win).toggleDevTools() }
                    ]
                },
                { label: "Open website in browser", click: () => shell.openExternal(actions.homeUrl()) },
                { label: "About Smiline Lab", click: (m, win) => actions.about(win) },
                { type: "separator" },
                { label: "Sign out", click: () => actions.logout() },
                { label: "Quit Smiline Lab", ...key("CmdOrCtrl+Q"), click: () => actions.quit() }
    ]);
}

// Keyboard shortcuts, checked on every key press in any app window.
// Returns true when the key was used (so the page does not also get it).
function handleKey(input, contents) {
    if (!actions || input.type !== "keyDown") return false;
    const win = actions.windowFor(contents);
    const ctrl = input.control || input.meta;
    const k = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const main = () => actions.mainContents();
    const nav = contents.navigationHistory;

    const run = (fn) => { fn(); return true; };

    if (k === "F5") return run(() => (ctrl ? contents.reloadIgnoringCache() : contents.reload()));
    if (k === "F11") return run(() => win && win.setFullScreen(!win.isFullScreen()));
    if (k === "F1") return run(() => showShortcuts(win));
    if (input.alt && !ctrl && k === "ArrowLeft") return run(() => nav.canGoBack() && nav.goBack());
    if (input.alt && !ctrl && k === "ArrowRight") return run(() => nav.canGoForward() && nav.goForward());
    if (!ctrl || input.alt) return false;

    if (input.shift) {
        if (k === "d") return run(() => actions.setDarkMode(!actions.isDarkMode()));
        if (k === "i") return run(() => contents.toggleDevTools());
        if (k === "r") return run(() => contents.reloadIgnoringCache());
        if (k === "+") return run(() => actions.zoom(win, +0.5)); // Ctrl+Shift+= on most keyboards
        return false;
    }
    switch (k) {
        case "r": return run(() => contents.reload());
        case "f": return run(() => focusSearch(main()));
        case "n": return run(() => clickFirstVisible(main(), ['[data-quick="case"]', 'a[href="#/new"]']));
        case "t": return run(() => goTo(main(), "#/calendar"));
        case "h": return run(() => actions.home());
        case "p": return run(() => actions.print(contents));
        case "s": return run(() => actions.savePdf(contents));
        case "q": return run(() => actions.quit());
        case "=": case "+": return run(() => actions.zoom(win, +0.5));
        case "-": return run(() => actions.zoom(win, -0.5));
        case "0": return run(() => actions.zoom(win, 0));
        default: return false;
    }
}

function setActions(a) {
    actions = a;
}

module.exports = { buildSettings, handleKey, setActions, SHORTCUTS };
