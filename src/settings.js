// Small JSON settings store kept in %APPDATA%\Smiline Lab\settings.json.

const { app } = require("electron");
const fs = require("fs");
const path = require("path");

const DEFAULTS = {
    window: { width: 1400, height: 900, x: undefined, y: undefined, maximized: true },
    zoomLevel: 0,
    darkMode: false,
    closeToTray: true,
    trayHintShown: false,
    downloadsDir: null
};

let file = null;
let data = null;
let saveTimer = null;

function load() {
    file = path.join(app.getPath("userData"), "settings.json");
    let stored = {};
    try {
        stored = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
        stored = {};
    }
    data = Object.assign({}, DEFAULTS, stored);
    data.window = Object.assign({}, DEFAULTS.window, stored.window || {});
}

function get(key) {
    if (!data) load();
    return data[key];
}

function set(key, value) {
    if (!data) load();
    data[key] = value;
    scheduleSave();
}

function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
}

function saveNow() {
    clearTimeout(saveTimer);
    if (!data) return;
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, file);
    } catch (e) {
        // Settings are a convenience; never crash the app over them.
    }
}

module.exports = { load, get, set, saveNow };
