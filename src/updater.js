// Automatic updates from GitHub Releases.
// - Checks shortly after start, then every few hours.
// - Downloads in the background (only the changed parts when possible)
//   and shows progress on the taskbar icon.
// - Asks "Restart now / Later". "Later" installs on the next quit.

const { app, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");
const config = require("./config");

let log = console;
let getWindow = () => null;
let onChange = () => {};
let beforeInstall = () => {};

let manualCheck = false;
let checking = false;
let downloadedVersion = null;
let pendingPrompt = false;

function visibleWindow() {
    const win = getWindow();
    return win && !win.isDestroyed() && win.isVisible() ? win : null;
}

function box(options) {
    const win = visibleWindow();
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

function installNow() {
    beforeInstall();
    // Silent install, then start the app again.
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
}

async function promptRestart() {
    if (!downloadedVersion) return;
    // A dialog behind a hidden (tray) window would be invisible: wait until
    // the window is shown again.
    if (!visibleWindow()) {
        pendingPrompt = true;
        return;
    }
    pendingPrompt = false;
    const { response } = await box({
        type: "info",
        title: "Update ready",
        message: `Smiline Lab ${downloadedVersion} is ready to install.`,
        detail: "Restart now to finish the update (it takes a few seconds). If you choose Later, it installs the next time you quit the app.",
        buttons: ["Restart now", "Later"],
        defaultId: 0,
        cancelId: 1,
        noLink: true
    });
    if (response === 0) installNow();
}

function check() {
    if (checking) return;
    checking = true;
    autoUpdater.checkForUpdates()
        .catch((err) => log.warn("Update check failed:", err && err.message))
        .finally(() => { checking = false; });
}

function init(options) {
    log = options.log || console;
    getWindow = options.getWindow;
    onChange = options.onChange || onChange;
    beforeInstall = options.beforeInstall || beforeInstall;

    if (!app.isPackaged) {
        log.info("Updater disabled: app is not installed (development run).");
        return;
    }

    autoUpdater.logger = log;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on("update-available", (info) => {
        log.info("Update available:", info.version);
        if (manualCheck) {
            manualCheck = false;
            box({
                type: "info",
                title: "Update found",
                message: `Version ${info.version} is downloading.`,
                detail: "You can keep working. The app will ask you to restart when it is ready.",
                buttons: ["OK"]
            });
        }
    });

    autoUpdater.on("update-not-available", () => {
        if (manualCheck) {
            manualCheck = false;
            box({
                type: "info",
                title: "No updates",
                message: "You have the latest version.",
                detail: `Smiline Lab ${app.getVersion()}`,
                buttons: ["OK"]
            });
        }
    });

    autoUpdater.on("download-progress", (p) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) win.setProgressBar(Math.max(0, Math.min(1, p.percent / 100)));
    });

    autoUpdater.on("update-downloaded", (info) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) win.setProgressBar(-1);
        downloadedVersion = info.version;
        log.info("Update downloaded:", info.version);
        onChange();
        promptRestart();
    });

    autoUpdater.on("error", (err) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) win.setProgressBar(-1);
        log.warn("Updater error:", err && err.message);
        if (manualCheck) {
            manualCheck = false;
            const text = String((err && err.message) || "");
            const notFound = /\b404\b|not found/i.test(text);
            box({
                type: "warning",
                title: "Update check failed",
                message: "Could not check for updates.",
                detail: notFound
                    ? "The update server did not answer (404). The app's GitHub page is probably private, so installed apps cannot see new versions."
                    : "Check the internet connection and try again later.\n\nDetails: " + text.split("\n")[0].slice(0, 200),
                buttons: ["OK"]
            });
        }
    });

    setTimeout(check, config.FIRST_UPDATE_CHECK_DELAY_MS);
    setInterval(check, config.UPDATE_CHECK_INTERVAL_MS);
}

function checkManually() {
    if (!app.isPackaged) {
        box({
            type: "info",
            title: "Updates",
            message: "Updates work only in the installed app.",
            detail: "This copy is running from source code.",
            buttons: ["OK"]
        });
        return;
    }
    if (downloadedVersion) {
        pendingPrompt = false;
        promptRestart();
        return;
    }
    manualCheck = true;
    check();
}

// Called when the main window is shown again (for example from the tray).
function onWindowShown() {
    if (pendingPrompt) setTimeout(promptRestart, 500);
}

function getDownloadedVersion() {
    return downloadedVersion;
}

module.exports = { init, checkManually, installNow, onWindowShown, getDownloadedVersion };
