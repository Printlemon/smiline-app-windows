// Downloads: receipts, statements, CSV exports and case files are saved straight to
// Documents\Smiline (receipts go to Documents\Smiline\Receipts), never
// into a "Save as" box. After saving, the app offers to open or print it.

const { app, dialog, shell, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const settings = require("./settings");

let log = console;

function defaultDir() {
    return path.join(app.getPath("documents"), "Smiline");
}

function getDir() {
    const chosen = settings.get("downloadsDir");
    if (chosen) {
        try {
            if (fs.statSync(chosen).isDirectory()) return chosen;
        } catch (e) { /* folder was removed: fall back */ }
    }
    return defaultDir();
}

function safeName(name) {
    const cleaned = String(name || "download").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim();
    return cleaned || "download";
}

// "file.pdf" -> "file (2).pdf" when the name is taken.
function uniquePath(full) {
    if (!fs.existsSync(full)) return full;
    const dir = path.dirname(full);
    const ext = path.extname(full);
    const base = path.basename(full, ext);
    for (let i = 2; i < 1000; i++) {
        const candidate = path.join(dir, `${base} (${i})${ext}`);
        if (!fs.existsSync(candidate)) return candidate;
    }
    return path.join(dir, `${base}-${Date.now()}${ext}`);
}

function isPdf(file) {
    return /\.pdf$/i.test(file);
}

// Opens a PDF in an app window that uses the built-in PDF viewer.
// Its toolbar has the printer button.
function openPdfWindow(file) {
    const win = new BrowserWindow({
        width: 900,
        height: 1000,
        title: path.basename(file) + " - Smiline Lab",
        icon: path.join(__dirname, "assets", process.platform === "win32" ? "icon.ico" : "icon.png"),
        autoHideMenuBar: true,
        webPreferences: { plugins: true, sandbox: true, contextIsolation: true }
    });
    win.setMenuBarVisibility(false);
    win.loadURL(pathToFileURL(file).href);
    return win;
}

async function afterSave(parent, file) {
    const pdf = isPdf(file);
    const buttons = pdf ? ["Open to print", "Show in folder", "OK"] : ["Open", "Show in folder", "OK"];
    const { response } = await dialog.showMessageBox(parent && !parent.isDestroyed() && parent.isVisible() ? parent : undefined, {
        type: "info",
        title: "File saved",
        message: `Saved "${path.basename(file)}"`,
        detail: `Folder: ${path.dirname(file)}`,
        buttons,
        defaultId: 0,
        cancelId: 2,
        noLink: true
    });
    if (response === 0) {
        if (pdf) openPdfWindow(file);
        else shell.openPath(file);
    } else if (response === 1) {
        shell.showItemInFolder(file);
    }
}

function setup(ses, getParentWindow, logger) {
    if (logger) log = logger;
    ses.on("will-download", (event, item) => {
        const name = safeName(item.getFilename());
        const sub = /receipt/i.test(name) && isPdf(name) ? "Receipts" : "";
        const dir = path.join(getDir(), sub);
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch (e) {
            log.error("Cannot create downloads folder", dir, e);
        }
        const target = uniquePath(path.join(dir, name));
        item.setSavePath(target);

        const win = getParentWindow();
        item.on("updated", () => {
            const total = item.getTotalBytes();
            if (win && !win.isDestroyed() && total > 0) win.setProgressBar(item.getReceivedBytes() / total);
        });
        item.once("done", (e, state) => {
            if (win && !win.isDestroyed()) win.setProgressBar(-1);
            if (state === "completed") {
                log.info("Saved download", item.getSavePath());
                afterSave(win, item.getSavePath());
            } else if (state === "interrupted") {
                log.warn("Download interrupted", name);
                dialog.showErrorBox("Download failed", `"${name}" could not be saved. Please try again.`);
            }
        });
    });
}

async function chooseDir(parent) {
    const { canceled, filePaths } = await dialog.showOpenDialog(parent, {
        title: "Choose where Smiline Lab saves files",
        defaultPath: getDir(),
        properties: ["openDirectory", "createDirectory"]
    });
    if (canceled || !filePaths.length) return;
    settings.set("downloadsDir", filePaths[0]);
}

function openDir() {
    const dir = getDir();
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
}

module.exports = { setup, getDir, chooseDir, openDir, uniquePath, afterSave };
