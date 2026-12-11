// Right-click menu: spelling suggestions, cut/copy/paste, links and images.
// Electron has no right-click menu by default.

const { Menu, clipboard, shell } = require("electron");

function attach(webContents, isAllowedUrl, skip) {
    webContents.on("context-menu", (event, params) => {
        if (skip && skip()) return; // the app's own top bar
        const items = [];
        const flags = params.editFlags || {};

        if (params.misspelledWord) {
            const suggestions = (params.dictionarySuggestions || []).slice(0, 5);
            suggestions.forEach((word) => {
                items.push({ label: word, click: () => webContents.replaceMisspelling(word) });
            });
            if (!suggestions.length) items.push({ label: "No spelling suggestions", enabled: false });
            items.push({
                label: "Add to dictionary",
                click: () => webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
            });
            items.push({ type: "separator" });
        }

        if (params.linkURL) {
            const url = params.linkURL;
            if (!isAllowedUrl(url) && /^(https?|mailto|tel):/i.test(url)) {
                items.push({ label: "Open link in browser", click: () => shell.openExternal(url) });
            }
            items.push({ label: "Copy link", click: () => clipboard.writeText(url) });
            items.push({ type: "separator" });
        }

        if (params.mediaType === "image" && params.srcURL) {
            items.push({ label: "Copy image", click: () => webContents.copyImageAt(params.x, params.y) });
            items.push({ label: "Save image", click: () => webContents.downloadURL(params.srcURL) });
            items.push({ type: "separator" });
        }

        if (params.isEditable) {
            items.push(
                { label: "Undo", role: "undo", enabled: flags.canUndo },
                { label: "Redo", role: "redo", enabled: flags.canRedo },
                { type: "separator" },
                { label: "Cut", role: "cut", enabled: flags.canCut },
                { label: "Copy", role: "copy", enabled: flags.canCopy },
                { label: "Paste", role: "paste", enabled: flags.canPaste },
                { label: "Select all", role: "selectAll" }
            );
        } else if (params.selectionText && params.selectionText.trim()) {
            items.push({ label: "Copy", role: "copy" });
        }

        if (!items.length || items[items.length - 1].type === "separator") {
            if (items.length) items.pop();
            if (!params.isEditable) {
                if (items.length) items.push({ type: "separator" });
                items.push(
                    { label: "Back", enabled: webContents.navigationHistory.canGoBack(), click: () => webContents.navigationHistory.goBack() },
                    { label: "Reload", click: () => webContents.reload() }
                );
            }
        }

        Menu.buildFromTemplate(items).popup();
    });
}

module.exports = { attach };
