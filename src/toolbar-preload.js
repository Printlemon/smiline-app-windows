// Bridge for the app's own top bar (pages/toolbar.html). The Smiline
// website never gets this: it runs in a separate view with its own small
// preload (dashboard-preload.js, chat notifications and calls only).

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("smiline", {
    reload: () => ipcRenderer.send("toolbar:reload"),
    installUpdate: () => ipcRenderer.send("toolbar:install-update"),
    // Resolves when the Settings menu closes.
    openSettings: (point) => ipcRenderer.invoke("toolbar:settings", point),
    onState: (callback) => ipcRenderer.on("toolbar:state", (event, state) => callback(state))
});
