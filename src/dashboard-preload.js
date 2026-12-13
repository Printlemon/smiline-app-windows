// Bridge for the Smiline website in the app's dashboard view: chat
// notifications, the unread badge on the taskbar and ringing calls
// (desktopAlerts.js). The page can only ask for these; main checks that
// every message comes from the Smiline site. Nothing else is exposed.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("smilineDesktop", {
    notify: (o) => ipcRenderer.send("desktop:notify", o),
    call: (o) => ipcRenderer.send("desktop:call", o),
    badge: (n) => ipcRenderer.send("desktop:badge", n),
    // A notification or the call window was clicked: { hash, call, answer, decline }.
    onOpen: (callback) => {
        ipcRenderer.removeAllListeners("desktop:open");
        ipcRenderer.on("desktop:open", (event, m) => callback(m));
    }
});
