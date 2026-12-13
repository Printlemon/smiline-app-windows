// Chat notifications, the unread badge and the "Incoming call" window.
// The dashboard page asks for them through dashboard-preload.js
// (window.smilineDesktop); this file checks and shows them.
//
//   notify   a Windows notification for a new chat message; a click opens
//            the conversation in the app (also from the tray)
//   badge    a red dot on the taskbar icon and the count in the tray tooltip
//   call     a small window in the corner, on top of everything, with
//            Answer / Decline while a call rings (the page plays the ringtone)

const { app, BrowserWindow, Notification, nativeImage, screen, ipcMain } = require("electron");
const path = require("path");

let ctx = null;
const shown = new Map();      // tag -> Notification (a newer one replaces it)
let recent = [];              // times of the last notifications (flood limit)
let callWin = null;
let callInfo = null;
let callTimer = null;
let badgeCount = 0;
let dot = null;

const clean = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);

function fromDashboard(event) {
    const d = ctx && ctx.dash();
    if (!d || event.sender !== d) return false;
    const url = event.senderFrame ? event.senderFrame.url : event.sender.getURL();
    return ctx.isAllowedUrl(url);
}

function open(m) {
    const d = ctx.dash();
    if (!d) return;
    ctx.showMain();
    d.send("desktop:open", m);
}

// ------------------------------------------------------------ notifications

function notify(o) {
    if (!o || typeof o !== "object" || !Notification.isSupported()) return;
    const now = Date.now();
    recent = recent.filter((t) => now - t < 10000);
    if (recent.length >= 8) return;
    recent.push(now);

    const title = clean(o.title, 120) || "Smiline";
    const body = clean(o.body, 300);
    const tag = clean(o.tag, 60) || "chat";
    const hash = /^#\/[A-Za-z0-9/_-]{0,80}$/.test(String(o.hash || "")) ? String(o.hash) : "";

    const old = shown.get(tag);
    if (old) { try { old.close(); } catch (e) { /* gone */ } }
    const n = new Notification({ title, body, icon: ctx.icon, silent: false });
    n.on("click", () => open({ hash }));
    n.on("close", () => { if (shown.get(tag) === n) shown.delete(tag); });
    shown.set(tag, n);
    n.show();
    const win = ctx.getWindow();
    if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
}

// ------------------------------------------------------------ unread badge

function redDot() {
    if (dot) return dot;
    const size = 16, r = 6.5, c = 7.5;
    const buf = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const d = Math.hypot(x - c, y - c);
            const a = Math.max(0, Math.min(1, r + 0.5 - d));       // soft edge
            const ring = d > r - 1.6 ? 1 : 0;                       // white rim
            const i = (y * size + x) * 4;
            const [R, G, B] = ring ? [255, 255, 255] : [0xe5, 0x48, 0x4d];
            buf[i] = Math.round(B * a); buf[i + 1] = Math.round(G * a); buf[i + 2] = Math.round(R * a); buf[i + 3] = Math.round(255 * a);
        }
    }
    dot = nativeImage.createFromBitmap(buf, { width: size, height: size });
    return dot;
}

function badge(n) {
    n = Math.max(0, Math.min(999, Math.floor(Number(n) || 0)));
    if (n === badgeCount) return;
    badgeCount = n;
    const win = ctx.getWindow();
    if (win && !win.isDestroyed() && typeof win.setOverlayIcon === "function") {
        win.setOverlayIcon(n > 0 ? redDot() : null, n > 0 ? `${n} unread message${n === 1 ? "" : "s"}` : "");
    }
    try { app.setBadgeCount(n); } catch (e) { /* not on this system */ }
    const tray = ctx.tray();
    if (tray) tray.setToolTip(n > 0 ? `Smiline Lab · ${n} unread message${n === 1 ? "" : "s"}` : "Smiline Lab");
}

function getBadge() { return badgeCount; }

// ------------------------------------------------------------ incoming call

function closeCall() {
    clearTimeout(callTimer);
    callTimer = null;
    callInfo = null;
    const win = ctx.getWindow();
    if (win && !win.isDestroyed()) win.flashFrame(false);
    if (callWin && !callWin.isDestroyed()) callWin.close();
    callWin = null;
}

function call(o) {
    if (!o || typeof o !== "object") return;
    const id = Math.floor(Number(o.id) || 0);
    if (id <= 0) return;
    if (!o.ringing) {
        if (callInfo && callInfo.id === id) closeCall();
        return;
    }
    if (callInfo && callInfo.id === id && callWin && !callWin.isDestroyed()) return;
    closeCall();
    callInfo = { id, title: clean(o.title, 120) || "Smiline", body: clean(o.body, 80) || "Incoming call" };

    const W = 400, H = 136;
    const area = screen.getPrimaryDisplay().workArea;
    callWin = new BrowserWindow({
        width: W,
        height: H,
        x: area.x + area.width - W - 16,
        y: area.y + area.height - H - 16,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        title: "Incoming call",
        icon: ctx.icon,
        backgroundColor: "#145d97",
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, "call-preload.js")
        }
    });
    ctx.markOwn(callWin.webContents);
    callWin.setAlwaysOnTop(true, "screen-saver");
    callWin.setMenuBarVisibility(false);
    callWin.loadFile(path.join(ctx.pages, "call.html"), {
        query: { title: callInfo.title, body: callInfo.body, video: /video/i.test(callInfo.body) ? "1" : "" }
    });
    // Shown without taking the keyboard away from what the person is typing.
    callWin.once("ready-to-show", () => { if (callWin && !callWin.isDestroyed()) callWin.showInactive(); });
    callWin.on("closed", () => { callWin = null; });
    const win = ctx.getWindow();
    if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
    callTimer = setTimeout(closeCall, 60000); // the call stops ringing after 45 seconds anyway
}

function fromCallWindow(event) {
    return callWin && !callWin.isDestroyed() && event.sender === callWin.webContents && callInfo;
}

// ------------------------------------------------------------ setup

function init(o) {
    ctx = o;
    ipcMain.on("desktop:notify", (e, m) => { if (fromDashboard(e)) notify(m); });
    ipcMain.on("desktop:badge", (e, n) => { if (fromDashboard(e)) badge(n); });
    ipcMain.on("desktop:call", (e, m) => { if (fromDashboard(e)) call(m); });
    ipcMain.on("call:answer", (e) => {
        if (!fromCallWindow(e)) return;
        const id = callInfo.id;
        closeCall();
        open({ call: id, answer: true });
    });
    ipcMain.on("call:decline", (e) => {
        if (!fromCallWindow(e)) return;
        const id = callInfo.id;
        closeCall();
        const d = ctx.dash();
        if (d) d.send("desktop:open", { call: id, decline: true });
    });
}

module.exports = { init, getBadge, closeCall, isCallWindow: (wc) => !!(callWin && !callWin.isDestroyed() && wc === callWin.webContents) };
