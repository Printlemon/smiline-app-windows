// The app's top bar: Back, Reload, Settings and "Update ready".
(function () {
    var T = window.__TAURI__;
    function act(action, extra) {
        var args = { action: action, x: null, y: null };
        if (extra) { args.x = extra.x; args.y = extra.y; }
        return T.core.invoke("toolbar_action", args);
    }

    var settings = document.getElementById("settings");
    document.getElementById("back").addEventListener("click", function () { act("back"); });
    document.getElementById("reload").addEventListener("click", function () { act("reload"); });
    document.getElementById("update").addEventListener("click", function () { act("install-update"); });
    settings.addEventListener("click", function () {
        var r = settings.getBoundingClientRect();
        settings.classList.add("open");
        act("settings", { x: r.left, y: r.bottom + 4 }).finally(function () { settings.classList.remove("open"); });
    });
    document.addEventListener("contextmenu", function (e) { e.preventDefault(); });

    // Shortcuts work here too (when the bar has the focus).
    document.addEventListener("keydown", function (e) {
        var ctrl = e.ctrlKey || e.metaKey;
        var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        var a = null;
        if (k === "F5" || (ctrl && k === "r")) a = "reload";
        else if (k === "F1") a = "shortcuts";
        else if (k === "F11") a = "fullscreen";
        else if (ctrl && e.shiftKey && k === "d") a = "dark";
        else if (ctrl && k === "q") a = "quit";
        if (a) { e.preventDefault(); act(a); }
    });

    T.event.listen("toolbar-state", function (ev) {
        var s = ev.payload || {};
        document.body.classList.toggle("loading", !!s.loading);
        document.body.classList.toggle("has-update", !!s.updateVersion);
        if (s.updateVersion) document.getElementById("updateText").textContent = "Update " + s.updateVersion + " ready · Restart";
    });
})();
