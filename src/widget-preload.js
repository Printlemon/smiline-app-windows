// Bridge for the desktop widgets (pages/widget.html).

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("widget", {
    onData: (callback) => ipcRenderer.on("widget:data", (event, data) => callback(data)),
    todo: (payload) => ipcRenderer.invoke("widget:todo", payload),
    open: (what) => ipcRenderer.send("widget:open", what),
    refresh: () => ipcRenderer.send("widget:refresh"),
    hide: (id) => ipcRenderer.send("widget:hide", id)
});
