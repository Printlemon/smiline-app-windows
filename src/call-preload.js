// Bridge for the app's own "Incoming call" window (pages/call.html).

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("smilineCall", {
    answer: () => ipcRenderer.send("call:answer"),
    decline: () => ipcRenderer.send("call:decline")
});
