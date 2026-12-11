// Desktop widgets: small windows on the desktop that show lab
// information and refresh by themselves.
//
// "Stuck to the desktop": widgets never take the focus when they appear,
// stay out of the taskbar and Alt+Tab, and sit behind normal windows.
// You see them when you minimize the app (or other windows).

const { BrowserWindow, ipcMain, screen } = require("electron");
const path = require("path");
const settings = require("./settings");
const data = require("./widgetData");

const WIDGETS = [
    { id: "next", title: "Next visit", width: 300, height: 156 },
    { id: "summary", title: "Today's summary", width: 300, height: 176 },
    { id: "appointments", title: "Today's visits", width: 300, height: 380 },
    { id: "todos", title: "To-dos", width: 300, height: 330 }
];

const REFRESH_MS = 60 * 1000;
const ICON = path.join(__dirname, "assets", process.platform === "win32" ? "icon.ico" : "icon.png");

let log = console;
let openApp = () => {};
let isDark = () => false;
let onChange = () => {};
const windows = new Map(); // id -> BrowserWindow
let latest = { status: "loading" };
let timer = null;
let loading = null;

// ------------------------------------------------------------ settings

function state() {
    const stored = settings.get("widgets") || {};
    const out = {};
    WIDGETS.forEach((w) => {
        out[w.id] = Object.assign({ enabled: true }, stored[w.id] || {});
    });
    return out;
}

function saveState(id, patch) {
    const all = state();
    all[id] = Object.assign(all[id], patch);
    settings.set("widgets", all);
}

// Default spot: a column on the right of the main screen.
function defaultPosition(index) {
    const area = screen.getPrimaryDisplay().workArea;
    let y = area.y + 16;
    for (let i = 0; i < index; i++) y += WIDGETS[i].height + 12;
    return { x: area.x + area.width - WIDGETS[index].width - 16, y };
}

function onScreen(x, y, w) {
    return screen.getAllDisplays().some((d) => {
        const a = d.workArea;
        return x < a.x + a.width - 60 && x + w.width > a.x + 60 && y >= a.y - 10 && y < a.y + a.height - 40;
    });
}

// ------------------------------------------------------------ windows

function create(def, index) {
    if (windows.has(def.id)) return windows.get(def.id);
    const saved = state()[def.id];
    const pos = Number.isFinite(saved.x) && Number.isFinite(saved.y) && onScreen(saved.x, saved.y, def)
        ? { x: saved.x, y: saved.y }
        : defaultPosition(index);

    const win = new BrowserWindow({
        ...pos,
        width: def.width,
        height: def.height,
        frame: false,
        transparent: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: false,
        show: false,
        title: def.title,
        icon: ICON,
        type: process.platform === "win32" ? "toolbar" : undefined, // not in Alt+Tab
        hasShadow: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, "widget-preload.js")
        }
    });
    win.loadFile(path.join(__dirname, "pages", "widget.html"), { query: { type: def.id, title: def.title } });
    win.once("ready-to-show", () => {
        win.showInactive(); // never steal the focus from the dashboard
        send(win);
    });
    win.on("moved", () => {
        const [x, y] = win.getPosition();
        saveState(def.id, { x, y });
    });
    win.on("closed", () => windows.delete(def.id));
    windows.set(def.id, win);
    return win;
}

function send(win) {
    if (win && !win.isDestroyed()) win.webContents.send("widget:data", { ...latest, dark: isDark() });
}

function broadcast() {
    windows.forEach(send);
}

function syncWindows() {
    const st = state();
    WIDGETS.forEach((def, i) => {
        if (st[def.id].enabled) create(def, i);
        else if (windows.has(def.id)) windows.get(def.id).destroy();
    });
    if (windows.size && !timer) {
        timer = setInterval(refresh, REFRESH_MS);
        refresh();
    } else if (!windows.size && timer) {
        clearInterval(timer);
        timer = null;
    }
}

// ------------------------------------------------------------ data

function refresh() {
    if (!windows.size) return Promise.resolve();
    if (loading) return loading;
    loading = data.load()
        .then((d) => { latest = d; })
        .catch((e) => {
            if (e instanceof data.LoggedOut) {
                data.resetLogin();
                latest = { status: "loggedOut" };
            } else {
                log.warn("Widget data failed:", e && e.message);
                // Keep showing the last data, marked as not up to date.
                latest = latest && latest.status === "ok" ? { ...latest, stale: true } : { status: "offline" };
            }
        })
        .finally(() => {
            loading = null;
            broadcast();
        });
    return loading;
}

// ------------------------------------------------------------ messages from widgets

function fromWidget(event) {
    for (const w of windows.values()) if (!w.isDestroyed() && w.webContents === event.sender) return true;
    return false;
}

function setupIpc() {
    ipcMain.handle("widget:todo", async (event, payload) => {
        if (!fromWidget(event)) return { ok: false };
        try {
            await data.todoAction(payload);
            await refresh();
            return { ok: true };
        } catch (e) {
            log.warn("Widget to-do failed:", e && e.message);
            return { ok: false, message: e && e.message };
        }
    });
    ipcMain.on("widget:open", (event, what) => {
        if (fromWidget(event)) openApp(String(what || ""));
    });
    ipcMain.on("widget:refresh", (event) => {
        if (fromWidget(event)) refresh();
    });
    ipcMain.on("widget:hide", (event, id) => {
        if (!fromWidget(event)) return;
        const def = WIDGETS.find((w) => w.id === id);
        if (def) setEnabled(def.id, false);
    });
}

// ------------------------------------------------------------ public

function init(options) {
    log = options.log || console;
    openApp = options.openApp || openApp;
    isDark = options.isDark || isDark;
    onChange = options.onChange || onChange;
    data.setLogger(log);
    setupIpc();
    syncWindows();
}

function setEnabled(id, on) {
    saveState(id, { enabled: !!on });
    syncWindows();
    onChange();
}

function setAll(on) {
    WIDGETS.forEach((w) => saveState(w.id, { enabled: !!on }));
    syncWindows();
    onChange();
}

function resetPositions() {
    WIDGETS.forEach((w, i) => {
        saveState(w.id, { x: undefined, y: undefined });
        const win = windows.get(w.id);
        if (win && !win.isDestroyed()) {
            const p = defaultPosition(i);
            win.setPosition(p.x, p.y);
        }
    });
}

// Settings → Widgets submenu items.
function menuItems() {
    const st = state();
    return [
        ...WIDGETS.map((w) => ({
            label: w.title,
            type: "checkbox",
            checked: st[w.id].enabled,
            click: (m) => setEnabled(w.id, m.checked)
        })),
        { type: "separator" },
        { label: "Show all widgets", click: () => setAll(true) },
        { label: "Hide all widgets", click: () => setAll(false) },
        { label: "Put widgets back in their places", click: resetPositions },
        { label: "Refresh widgets now", click: () => refresh() }
    ];
}

// After logging in or out in the dashboard, or a change there.
function dashboardChanged({ login } = {}) {
    if (login) data.resetLogin();
    refresh();
}

function isWidget(contents) {
    for (const w of windows.values()) if (!w.isDestroyed() && w.webContents === contents) return true;
    return false;
}

function closeAll() {
    if (timer) clearInterval(timer);
    timer = null;
    windows.forEach((w) => { if (!w.isDestroyed()) w.destroy(); });
    windows.clear();
}

module.exports = { init, menuItems, refresh, dashboardChanged, broadcast, closeAll, setEnabled, isWidget };
