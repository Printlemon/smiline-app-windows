// Runs in every dashboard page the app opens (added by the app, not the
// website). It gives the app's keyboard shortcuts, dark mode and Ctrl+wheel
// zoom, and tells the app the page loaded (for the offline screen).
(function () {
    if (window.top !== window || window.__smlApp) return;

    function invoke(action) {
        try {
            var t = window.__TAURI_INTERNALS__;
            if (t && t.invoke) t.invoke("page_action", { action: action }).catch(function () {});
        } catch (e) { /* not available */ }
    }

    // ---------------------------------------------------------- dark mode
    // The website has no dark theme, so the colours are inverted and
    // photos, logos and X-rays are turned back to their real colours.
    var KEY = "smiline-app-dark";
    var CSS = "html{filter:invert(.9) hue-rotate(180deg)!important;background:#fff!important}" +
        "img,video,picture,canvas,iframe,embed,object,[style*=\"background-image\"]{filter:invert(1) hue-rotate(180deg)!important}";
    var style = null;

    function attach() {
        if (!style) return;
        var parent = document.head || document.documentElement;
        if (parent && style.parentNode !== parent) parent.appendChild(style);
    }

    function setDark(on) {
        try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) { /* storage off */ }
        if (on) {
            if (!style) {
                style = document.createElement("style");
                style.id = "smiline-app-dark";
                style.textContent = CSS;
            }
            attach();
        } else if (style && style.parentNode) {
            style.parentNode.removeChild(style);
        }
    }

    var wasDark = false;
    try { wasDark = localStorage.getItem(KEY) === "1"; } catch (e) { /* storage off */ }
    if (wasDark) setDark(true);
    document.addEventListener("DOMContentLoaded", function () {
        attach();
        // Only a real Smiline page counts as loaded (not the browser's
        // own "can't reach this page" screen).
        var real = /smiline/i.test(document.title) || document.querySelector('link[href*="assets/"], script[src*="assets/"]');
        if (/^https?:$/.test(location.protocol) && real) invoke("ready");
    });

    // ---------------------------------------------------------- shortcuts
    function visible(el) { return el && el.offsetParent !== null; }

    function focusSearch() {
        var el = document.getElementById("global-search");
        if (!visible(el)) el = document.querySelector('input[type="search"]');
        if (!visible(el)) return false;
        el.focus();
        if (el.select) el.select();
        return true;
    }

    function newCase() {
        var el = document.querySelector('[data-quick="case"]');
        if (visible(el)) { el.click(); return true; }
        if (/portal\.php$/.test(location.pathname)) { location.hash = "#/new"; return true; }
        return false;
    }

    function route(hash) {
        if (/app\.php$/.test(location.pathname)) { location.hash = hash; return true; }
        return false;
    }

    function home() {
        if (route("#/overview")) return true;
        location.href = location.origin + "/";
        return true;
    }

    document.addEventListener("keydown", function (e) {
        var ctrl = e.ctrlKey || e.metaKey;
        var k = e.key || "";
        var lk = k.length === 1 ? k.toLowerCase() : k;
        var act = null;
        var local = null;

        if (k === "F5") local = function () { location.reload(); return true; };
        else if (k === "F11") act = "fullscreen";
        else if (k === "F1") act = "shortcuts";
        else if (e.altKey && !ctrl && k === "ArrowLeft") local = function () { history.back(); return true; };
        else if (e.altKey && !ctrl && k === "ArrowRight") local = function () { history.forward(); return true; };
        else if (ctrl && !e.altKey) {
            if (e.shiftKey) {
                if (lk === "d") act = "dark";
                else if (lk === "i") act = "devtools";
                else if (lk === "r") local = function () { location.reload(); return true; };
                else if (k === "+") act = "zoom-in";
            } else {
                switch (lk) {
                    case "r": local = function () { location.reload(); return true; }; break;
                    case "f": local = focusSearch; break;
                    case "n": local = newCase; break;
                    case "t": local = function () { return route("#/calendar"); }; break;
                    case "h": local = home; break;
                    case "q": act = "quit"; break;
                    case "=": case "+": act = "zoom-in"; break;
                    case "-": act = "zoom-out"; break;
                    case "0": act = "zoom-reset"; break;
                }
            }
        }
        if (act) {
            e.preventDefault();
            e.stopPropagation();
            invoke(act);
        } else if (local && local()) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    // Ctrl + mouse wheel zooms, unless the page uses it itself (calendar).
    var lastWheel = 0;
    window.addEventListener("wheel", function (e) {
        if (!e.ctrlKey || e.defaultPrevented) return;
        e.preventDefault();
        var now = Date.now();
        if (now - lastWheel < 150) return;
        lastWheel = now;
        invoke(e.deltaY < 0 ? "zoom-in" : "zoom-out");
    }, { passive: false });

    window.__smlApp = { setDark: setDark };
})();
