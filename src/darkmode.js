// Dark mode for the dashboard. The website has no dark theme, so the app
// inverts the page colours and turns photos, logos and X-rays back to
// their real colours. Inserted CSS is lost on each page load, so it is
// re-applied on every "dom-ready".

const DARK_CSS = `
html {
    filter: invert(0.9) hue-rotate(180deg) !important;
    background: #ffffff !important;
}
img, video, picture, canvas, iframe, embed, object,
[style*="background-image"], .fc-event-dot {
    filter: invert(1) hue-rotate(180deg) !important;
}
`;

const keys = new WeakMap();

async function apply(webContents, enabled) {
    if (!webContents || webContents.isDestroyed()) return;
    const key = keys.get(webContents);
    if (key) {
        keys.delete(webContents);
        try { await webContents.removeInsertedCSS(key); } catch (e) { /* page changed */ }
    }
    if (enabled) {
        try {
            keys.set(webContents, await webContents.insertCSS(DARK_CSS, { cssOrigin: "user" }));
        } catch (e) { /* page not ready */ }
    }
}

function forget(webContents) {
    keys.delete(webContents);
}

module.exports = { apply, forget };
