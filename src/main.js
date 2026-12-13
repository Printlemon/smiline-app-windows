// Smiline Lab: Windows app for the Smiline Aligners lab dashboard.
// The app shows the live dashboard (always up to date with the website)
// and adds desktop features around it: a top bar with Reload and
// Settings, tray, shortcuts, printing, downloads folder, offline screen,
// dark mode, chat notifications and calls, and automatic updates.
//
// Window layout:
//   mainWindow            the window; its own page is the top bar (toolbar.html)
//   └─ dashboardView      the Smiline dashboard, below the top bar

const { app, BrowserWindow, WebContentsView, Tray, Menu, dialog, shell, session, screen, net, ipcMain, webContents: allContents } = require("electron");
const path = require("path");
const fs = require("fs");
const log = require("electron-log/main");

const config = require("./config");
const settings = require("./settings");
const downloads = require("./downloads");
const updater = require("./updater");
const darkmode = require("./darkmode");
const contextMenu = require("./contextMenu");
const appMenu = require("./menu");
const widgets = require("./widgets");
const desktopAlerts = require("./desktopAlerts");

log.initialize();
log.transports.file.level = "info";
log.info(`Smiline Lab ${app.getVersion()} starting`);

const ICON = path.join(__dirname, "assets", process.platform === "win32" ? "icon.ico" : "icon.png");
const PAGES = path.join(__dirname, "pages");
const TOOLBAR_HEIGHT = 46;
const TOOLBAR_COLOR = "#145d97";

let mainWindow = null;
let dashboardView = null;
let splashWindow = null;
let tray = null;
let isQuitting = false;
let reconnectTimer = null;

// The app's own top bar. It gets no right-click menu and passes keyboard
// shortcuts on to the dashboard.
const ownUi = new WeakSet();

// ---------------------------------------------------------------- helpers

function isAllowedUrl(url) {
    try {
        const u = new URL(url);
        const base = new URL(config.BASE_URL);
        return u.protocol === base.protocol && config.ALLOWED_HOSTS.includes(u.hostname) && u.port === base.port;
    } catch (e) {
        return false;
    }
}

function openExternal(url) {
    try {
        const u = new URL(url);
        if (["https:", "http:", "mailto:", "tel:", "whatsapp:"].includes(u.protocol)) {
            shell.openExternal(url);
        } else {
            log.warn("Blocked external link with protocol", u.protocol);
        }
    } catch (e) { /* not a URL */ }
}

function isLocalPage(url) {
    return typeof url === "string" && url.startsWith("file:");
}

function dash() {
    return dashboardView.webContents;
}

// The window a page belongs to (the dashboard view belongs to mainWindow).
function windowFor(contents) {
    if (!contents) return mainWindow;
    if (dashboardView && contents === dash()) return mainWindow;
    return BrowserWindow.fromWebContents(contents) || mainWindow;
}

// The page an action should act on: the dashboard for the main window,
// otherwise the pop-up window's own page.
function targetContents(win) {
    if (!win || win.isDestroyed() || win === mainWindow) return dash();
    return win.webContents;
}

function showMain() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
    dash().focus();
}

// A widget was clicked: bring the app forward and, for "today", show
// the calendar.
function openFromWidget(what) {
    showMain();
    if (what !== "today") return;
    const wc = dash();
    if (!/\/app\.php/.test(wc.getURL())) {
        wc.loadURL(config.DASHBOARD_URL + "#/calendar");
        return;
    }
    wc.executeJavaScript(`location.hash = "#/calendar"`, true).catch(() => {});
}

function quitApp() {
    isQuitting = true;
    app.quit();
}

// ------------------------------------------------------------ window state

function restoredBounds() {
    const st = settings.get("window");
    const bounds = { width: st.width || 1400, height: st.height || 900 };
    if (Number.isFinite(st.x) && Number.isFinite(st.y)) {
        // Only reuse the position if it is still on a connected screen.
        const visible = screen.getAllDisplays().some((d) => {
            const a = d.workArea;
            return st.x < a.x + a.width - 100 && st.x + bounds.width > a.x + 100 && st.y >= a.y - 20 && st.y < a.y + a.height - 100;
        });
        if (visible) {
            bounds.x = st.x;
            bounds.y = st.y;
        }
    }
    return bounds;
}

function saveWindowState() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const b = mainWindow.getNormalBounds();
    settings.set("window", { width: b.width, height: b.height, x: b.x, y: b.y, maximized: mainWindow.isMaximized() });
}

function layoutDashboard() {
    if (!mainWindow || mainWindow.isDestroyed() || !dashboardView) return;
    const [width, height] = mainWindow.getContentSize();
    dashboardView.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) });
}

// ------------------------------------------------------------ top bar

let dashLoading = false;

function sendToolbarState() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("toolbar:state", {
        loading: dashLoading,
        updateVersion: updater.getDownloadedVersion() || null
    });
}

function fromToolbar(event) {
    return mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
}

function setupToolbarIpc() {
    ipcMain.on("toolbar:reload", (event) => {
        if (!fromToolbar(event)) return;
        dash().reload();
        dash().focus();
    });
    ipcMain.on("toolbar:install-update", (event) => {
        if (fromToolbar(event)) updater.installNow();
    });
    ipcMain.handle("toolbar:settings", (event, point) => {
        if (!fromToolbar(event)) return;
        const x = Math.max(0, Math.round(Number(point && point.x) || 0));
        const y = Math.max(0, Math.round(Number(point && point.y) || TOOLBAR_HEIGHT));
        return new Promise((resolve) => {
            appMenu.buildSettings(actions).popup({ window: mainWindow, x, y, callback: resolve });
        });
    });
}

// ------------------------------------------------------------ offline page

function showOffline(failedUrl, reason) {
    if (!dashboardView) return;
    const target = isAllowedUrl(failedUrl) ? failedUrl : config.START_URL;
    log.warn("Cannot load", failedUrl, reason);
    dash().loadFile(path.join(PAGES, "offline.html"), { query: { target, reason: reason || "" } });

    clearInterval(reconnectTimer);
    reconnectTimer = setInterval(async () => {
        try {
            const res = await net.fetch(config.BASE_URL + "/", { method: "HEAD", cache: "no-store" });
            if (res.status < 500) {
                clearInterval(reconnectTimer);
                reconnectTimer = null;
                log.info("Server reachable again, reloading");
                if (dashboardView) dash().loadURL(target);
            }
        } catch (e) { /* still offline */ }
    }, config.RECONNECT_INTERVAL_MS);
}

// ------------------------------------------------------------ splash

function createSplash() {
    splashWindow = new BrowserWindow({
        width: 420,
        height: 340,
        frame: false,
        resizable: false,
        movable: true,
        skipTaskbar: true,
        center: true,
        show: true,
        backgroundColor: "#ffffff",
        icon: ICON,
        webPreferences: { sandbox: true, contextIsolation: true }
    });
    splashWindow.loadFile(path.join(PAGES, "splash.html"), { query: { version: app.getVersion() } });
    splashWindow.on("closed", () => { splashWindow = null; });
}

function closeSplash() {
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
}

// ------------------------------------------------------------ main window

function createMainWindow() {
    const st = settings.get("window");
    const dark = settings.get("darkMode");

    mainWindow = new BrowserWindow({
        ...restoredBounds(),
        minWidth: 900,
        minHeight: 600,
        show: false,
        title: "Smiline Lab",
        icon: ICON,
        backgroundColor: TOOLBAR_COLOR,
        // Our own styled top bar instead of the plain Windows menu bar.
        // Windows still draws its minimize / maximize / close buttons.
        titleBarStyle: "hidden",
        titleBarOverlay: { color: TOOLBAR_COLOR, symbolColor: "#ffffff", height: TOOLBAR_HEIGHT },
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: path.join(__dirname, "toolbar-preload.js")
        }
    });
    ownUi.add(mainWindow.webContents);
    mainWindow.loadFile(path.join(PAGES, "toolbar.html"));
    mainWindow.webContents.on("did-finish-load", sendToolbarState);

    dashboardView = new WebContentsView({
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: true,
            // Chat notifications, unread badge and ringing calls (desktopAlerts.js).
            preload: path.join(__dirname, "dashboard-preload.js"),
            // Keeps checking for messages and calls while the app is in the tray,
            // and lets a call ring before anyone has clicked the page.
            backgroundThrottling: false,
            autoplayPolicy: "no-user-gesture-required"
        }
    });
    dashboardView.setBackgroundColor(dark ? "#1b1b1f" : "#ffffff");
    mainWindow.contentView.addChildView(dashboardView);
    layoutDashboard();
    mainWindow.on("resize", layoutDashboard);
    mainWindow.on("maximize", layoutDashboard);
    mainWindow.on("unmaximize", layoutDashboard);
    mainWindow.on("enter-full-screen", layoutDashboard);
    mainWindow.on("leave-full-screen", layoutDashboard);

    let shown = false;
    const reveal = () => {
        if (shown || !mainWindow || mainWindow.isDestroyed()) return;
        shown = true;
        if (st.maximized) mainWindow.maximize();
        layoutDashboard();
        // Started by Windows at login with "--hidden": stay in the tray.
        if (!process.argv.includes("--hidden")) {
            mainWindow.show();
            dash().focus();
        }
        closeSplash();
    };
    setTimeout(reveal, 15000); // never leave the user looking at the splash

    const wc = dash();

    wc.once("did-finish-load", reveal);
    wc.on("did-start-loading", () => { dashLoading = true; sendToolbarState(); });
    wc.on("did-stop-loading", () => { dashLoading = false; sendToolbarState(); });

    // Log in / log out or any page change in the dashboard: widgets follow.
    wc.on("did-navigate", () => widgets.dashboardChanged({ login: true }));

    wc.on("did-fail-load", (e, code, description, url, isMainFrame) => {
        // -3 = navigation aborted (a normal redirect or a new click).
        if (!isMainFrame || code === -3 || isLocalPage(url)) return;
        showOffline(url, description);
    });

    wc.on("dom-ready", () => {
        const url = wc.getURL();
        if (!isLocalPage(url)) darkmode.apply(wc, settings.get("darkMode"));
        wc.setZoomLevel(settings.get("zoomLevel") || 0);
    });

    // Taskbar title follows the dashboard page.
    wc.on("page-title-updated", (e, title) => {
        const raw = String(title || "");
        if (isLocalPage(wc.getURL())) return mainWindow.setTitle(raw); // the app's own pages
        const clean = raw.replace(/^Smiline\s*/i, "").replace(/^[-–·|\s]+/, "").replace(/\s*[-–·|]\s*Smiline$/i, "");
        mainWindow.setTitle(clean && !/lab dashboard/i.test(clean) ? `${clean} - Smiline Lab` : "Smiline Lab");
    });

    wc.on("zoom-changed", (e, direction) => zoom(mainWindow, direction === "in" ? +0.5 : -0.5));

    wc.on("render-process-gone", (e, details) => {
        log.error("Page crashed:", details.reason);
        if (details.reason !== "clean-exit") setTimeout(() => !wc.isDestroyed() && wc.reload(), 1000);
    });

    wc.on("unresponsive", async () => {
        const { response } = await dialog.showMessageBox(mainWindow, {
            type: "warning",
            title: "Not responding",
            message: "The dashboard is not responding.",
            buttons: ["Wait", "Reload"],
            defaultId: 0,
            noLink: true
        });
        if (response === 1) wc.reload();
    });

    let saveTimer = null;
    const queueSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveWindowState, 500); };
    ["resize", "move", "maximize", "unmaximize"].forEach((ev) => mainWindow.on(ev, queueSave));

    mainWindow.on("show", () => updater.onWindowShown());

    mainWindow.on("close", (e) => {
        saveWindowState();
        if (isQuitting || !settings.get("closeToTray") || !tray) return;
        e.preventDefault();
        mainWindow.hide();
        if (!settings.get("trayHintShown")) {
            settings.set("trayHintShown", true);
            dialog.showMessageBox({
                type: "info",
                title: "Smiline Lab",
                message: "Smiline Lab is still running in the tray.",
                detail: "Click the Smiline icon near the clock to open it again. To close it completely, right-click that icon and choose Quit. You can change this in Settings.",
                buttons: ["OK", "Quit now"],
                defaultId: 0,
                noLink: true
            }).then(({ response }) => { if (response === 1) quitApp(); });
        }
    });

    mainWindow.on("closed", () => {
        mainWindow = null;
        dashboardView = null;
    });

    wc.loadURL(config.START_URL);
}

// ------------------------------------------------------------ actions

function zoom(win, step) {
    const wc = targetContents(win);
    const level = step === 0 ? 0 : Math.max(-3, Math.min(4, wc.getZoomLevel() + step));
    wc.setZoomLevel(level);
    if (dashboardView && wc === dash()) settings.set("zoomLevel", level);
}

function print(wc) {
    wc.print({ printBackground: true }, (ok, reason) => {
        if (!ok && reason && reason !== "Print job canceled" && reason !== "cancelled") log.warn("Print failed:", reason);
    });
}

async function savePdf(wc) {
    const win = windowFor(wc);
    const stamp = new Date().toISOString().slice(0, 10);
    const name = (wc.getTitle() || "Smiline").replace(/[<>:"/\\|?*]/g, "").slice(0, 60).trim() || "Smiline";
    const dir = downloads.getDir();
    fs.mkdirSync(dir, { recursive: true });
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: "Save page as PDF",
        defaultPath: downloads.uniquePath(path.join(dir, `${name} ${stamp}.pdf`)),
        filters: [{ name: "PDF", extensions: ["pdf"] }]
    });
    if (canceled || !filePath) return;
    try {
        const data = await wc.printToPDF({ printBackground: true, pageSize: "A4", landscape: true });
        fs.writeFileSync(filePath, data);
        downloads.afterSave(win, filePath);
    } catch (e) {
        log.error("Save as PDF failed", e);
        dialog.showErrorBox("Could not save PDF", String(e && e.message || e));
    }
}

function setDarkMode(on) {
    settings.set("darkMode", !!on);
    allContents.getAllWebContents().forEach((wc) => {
        if (!ownUi.has(wc) && isAllowedUrl(wc.getURL())) darkmode.apply(wc, !!on);
    });
    widgets.broadcast();
    refreshMenus();
}

function setOpenAtLogin(on) {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: !!on, args: [] });
    refreshMenus();
}

function isOpenAtLogin() {
    if (!app.isPackaged) return false;
    return app.getLoginItemSettings().openAtLogin;
}

async function clearCache() {
    await session.defaultSession.clearCache();
    if (dashboardView) dash().reloadIgnoringCache();
}

function about(win) {
    dialog.showMessageBox(win || mainWindow, {
        type: "info",
        title: "About Smiline Lab",
        message: `Smiline Lab ${app.getVersion()}`,
        detail: [
            "Windows app for the Smiline Aligners lab dashboard.",
            `Dashboard: ${config.START_URL}`,
            "Updates install automatically.",
            "",
            `Electron ${process.versions.electron} · Chrome ${process.versions.chrome}`
        ].join("\n"),
        buttons: ["OK"],
        icon: ICON
    });
}

const actions = {
    targetContents,
    windowFor,
    mainContents: () => dash(),
    print,
    savePdf,
    openDownloads: () => downloads.openDir(),
    chooseDownloads: (win) => downloads.chooseDir(win || mainWindow),
    logout: () => { showMain(); dash().loadURL(config.LOGOUT_URL); },
    quit: quitApp,
    home: () => { showMain(); dash().loadURL(config.START_URL); },
    homeUrl: () => config.START_URL,
    zoom,
    isDarkMode: () => !!settings.get("darkMode"),
    setDarkMode,
    isOpenAtLogin,
    setOpenAtLogin,
    isCloseToTray: () => !!settings.get("closeToTray"),
    setCloseToTray: (on) => { settings.set("closeToTray", !!on); refreshMenus(); },
    checkUpdates: () => updater.checkManually(),
    updateReady: () => updater.getDownloadedVersion(),
    clearCache,
    widgetMenu: () => widgets.menuItems(),
    openLogs: () => shell.openPath(path.dirname(log.transports.file.getFile().path)),
    about
};

// ------------------------------------------------------------ tray + menus

function trayMenu() {
    const ready = updater.getDownloadedVersion();
    return Menu.buildFromTemplate([
        { label: "Open Smiline Lab", click: showMain },
        { label: "Reload", click: () => { showMain(); dash().reload(); } },
        { type: "separator" },
        ready
            ? { label: `Restart to install version ${ready}`, click: () => updater.installNow() }
            : { label: "Check for updates…", click: () => { showMain(); updater.checkManually(); } },
        { label: "Start with Windows", type: "checkbox", checked: isOpenAtLogin(), enabled: app.isPackaged, click: (m) => setOpenAtLogin(m.checked) },
        { type: "separator" },
        { label: "Quit", click: quitApp }
    ]);
}

function createTray() {
    try {
        tray = new Tray(ICON);
        tray.setToolTip("Smiline Lab");
        tray.setContextMenu(trayMenu());
        tray.on("click", showMain);
        tray.on("double-click", showMain);
    } catch (e) {
        log.warn("Tray not available:", e.message);
        tray = null;
    }
}

// The Settings menu is built fresh each time it opens; this keeps the
// tray menu and the top bar's "Update ready" button up to date.
function refreshMenus() {
    if (tray) tray.setContextMenu(trayMenu());
    sendToolbarState();
}

// ------------------------------------------------------------ security & links
// Applied to every page the app opens (dashboard, pop-ups, PDF viewer).

const childWindowOptions = {
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true }
};

// ------------------------------------------------------------ Google sign-in
// "Continue with Google" on the sign-in page opens Google's window as a
// pop-up. It has to stay inside the app, so the sign-in comes back to the
// dashboard, and Google has to see a normal Chrome browser: Google refuses
// to sign in from apps that call themselves Electron ("This browser or app
// may not be secure").

const googlePopups = new WeakSet();
const GOOGLE_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

function isGoogleSignInUrl(url) {
    try {
        const u = new URL(url);
        return u.protocol === "https:" && u.hostname === "accounts.google.com";
    } catch (e) {
        return false;
    }
}

// Pages Google's sign-in window may move between (account chooser, 2-step
// check, consent screen).
function isGoogleUrl(url) {
    try {
        const u = new URL(url);
        const h = u.hostname;
        return u.protocol === "https:" && (h === "google.com" || h.endsWith(".google.com") ||
            h === "accounts.youtube.com" || h.endsWith(".gstatic.com"));
    } catch (e) {
        return false;
    }
}

const googleWindowOptions = {
    ...childWindowOptions,
    width: 500,
    height: 680,
    title: "Sign in with Google",
    webPreferences: { ...childWindowOptions.webPreferences, spellcheck: false }
};

app.on("web-contents-created", (event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
        // Blank pop-ups are used by the dashboard to print estimates.
        if (url === "about:blank" || url === "" || isAllowedUrl(url)) {
            return { action: "allow", overrideBrowserWindowOptions: childWindowOptions };
        }
        // Google's sign-in window, opened by a Smiline page.
        if (isGoogleSignInUrl(url) && isAllowedUrl(contents.getURL())) {
            return { action: "allow", overrideBrowserWindowOptions: googleWindowOptions };
        }
        openExternal(url);
        return { action: "deny" };
    });

    contents.on("did-create-window", (win, details) => {
        if (!isGoogleSignInUrl(details.url)) return;
        googlePopups.add(win.webContents);
        win.webContents.setUserAgent(GOOGLE_UA);
        win.setMenuBarVisibility(false);
    });

    contents.on("will-navigate", (e, url) => {
        // Dashboard pages (including "Try again" on the offline screen) stay
        // in the app; every other site opens in the normal browser.
        if (isAllowedUrl(url)) return;
        if (googlePopups.has(contents) && isGoogleUrl(url)) return;
        e.preventDefault();
        openExternal(url);
    });

    contents.on("will-attach-webview", (e) => e.preventDefault());

    contents.on("will-prevent-unload", (e) => {
        const choice = dialog.showMessageBoxSync(windowFor(contents), {
            type: "question",
            title: "Leave this page?",
            message: "You have changes that are not saved yet.",
            detail: "Leave anyway? Your changes will be lost.",
            buttons: ["Leave", "Stay"],
            defaultId: 1,
            cancelId: 1,
            noLink: true
        });
        if (choice === 0) e.preventDefault();
        else isQuitting = false;
    });

    contents.on("destroyed", () => darkmode.forget(contents));

    contextMenu.attach(contents, isAllowedUrl, () => ownUi.has(contents) || widgets.isWidget(contents));

    // Keyboard shortcuts. Keys pressed while the top bar has focus act on
    // the dashboard.
    contents.on("before-input-event", (e, input) => {
        if (widgets.isWidget(contents)) return; // widgets keep normal typing keys
        const target = ownUi.has(contents) && dashboardView ? dash() : contents;
        if (appMenu.handleKey(input, target)) e.preventDefault();
    });
});

function setupSession() {
    const ses = session.defaultSession;
    // A plain Chrome name (without "Electron"), so Google lets people sign
    // in; "SmilineLab" tells the dashboard it runs in the app.
    app.userAgentFallback = `${GOOGLE_UA} SmilineLab/${app.getVersion()}`;

    // Google's pages get exactly the Chrome name, also on the first request
    // of the sign-in window.
    ses.webRequest.onBeforeSendHeaders(
        { urls: ["https://accounts.google.com/*", "https://*.google.com/*", "https://accounts.youtube.com/*"] },
        (details, callback) => {
            details.requestHeaders["User-Agent"] = GOOGLE_UA;
            callback({ requestHeaders: details.requestHeaders });
        }
    );

    // Only the Smiline website may use clipboard, camera and microphone
    // (case photos, calls) and full screen. The website's own web
    // notifications stay off: the app shows chat notifications itself
    // (desktopAlerts.js), also from the tray.
    const allowed = new Set(["clipboard-read", "clipboard-sanitized-write", "fullscreen", "media"]);
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
        const origin = details && (details.requestingUrl || details.securityOrigin);
        callback(allowed.has(permission) && isAllowedUrl(origin || wc.getURL()));
    });
    ses.setPermissionCheckHandler((wc, permission, origin) => allowed.has(permission) && isAllowedUrl(origin));

    downloads.setup(ses, () => mainWindow, log);
}

// ------------------------------------------------------------ start

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on("second-instance", showMain);

    if (process.platform === "win32") app.setAppUserModelId(config.APP_ID);

    app.whenReady().then(() => {
        settings.load();
        Menu.setApplicationMenu(null); // no Windows menu bar: the top bar replaces it
        appMenu.setActions(actions);
        setupSession();
        setupToolbarIpc();
        createSplash();
        createMainWindow();
        createTray();
        desktopAlerts.init({
            log,
            icon: ICON,
            pages: PAGES,
            getWindow: () => mainWindow,
            dash: () => (dashboardView ? dash() : null),
            tray: () => tray,
            showMain,
            isAllowedUrl,
            markOwn: (wc) => ownUi.add(wc)
        });
        refreshMenus();
        widgets.init({
            log,
            openApp: openFromWidget,
            isDark: () => !!settings.get("darkMode"),
            onChange: refreshMenus
        });
        updater.init({
            log,
            getWindow: () => mainWindow,
            onChange: refreshMenus,
            beforeInstall: () => { isQuitting = true; saveWindowState(); settings.saveNow(); }
        });
    });

    app.on("before-quit", () => {
        isQuitting = true;
        saveWindowState();
        settings.saveNow();
        // Make sure the login cookie is written to disk.
        session.defaultSession.cookies.flushStore().catch(() => {});
    });

    app.on("activate", showMain);

    app.on("window-all-closed", () => {
        if (process.platform !== "darwin") app.quit();
    });
}
