# Smiline Lab (Windows app)

Windows desktop app for the **Smiline Aligners** lab dashboard and doctor portal
(<https://smiline.me/>, from the [Smiline-dashboard](https://github.com/Printlemon/Smiline-dashboard) repository).
It is a copy of the NOVADENT Admin app (Electron), adapted to Smiline.

The app shows the **live** dashboard, so any change pushed to the website
appears in the app right away, without a new app version. Around the
dashboard, the app adds desktop features and updates itself.

## Features

| | |
|---|---|
| **Top bar** | A Smiline-blue bar with two buttons: **Reload** and **Settings** (Start with Windows, tray, dark mode, zoom, print, PDF, saved files, updates, shortcuts, sign out, quit). A green **Update ready** button appears when a new version has downloaded. There is no Windows menu bar. |
| **Desktop widgets** | Four small boxes on the desktop that refresh every minute: **Next visit** (time, doctor, countdown), **Today's summary** (visits done and left), **Today's visits** (done / now / next) and **To-dos** (late and today's calendar tasks: tick off or add, saved to the dashboard). They stay behind other windows, so you see them when you minimize the app. Drag them anywhere; turn each on or off under Settings → Widgets. Clicking one opens the calendar in the app. |
| **Installer** | `Smiline-Lab-Setup-x.y.z.exe`, with desktop and Start menu shortcuts. Installs for the current Windows user, so no administrator password is needed. |
| **Automatic updates** | Checks 15 seconds after start and then every 4 hours. Downloads in the background, shows progress on the taskbar icon, then asks *Restart now / Later*. *Later* installs on the next quit. Also available under Settings → Check for updates. |
| **Stays signed in** | The dashboard's 30-day sign-in is kept between launches. |
| **Remembers the window** | Size, position, maximized state and zoom are restored. |
| **Start with Windows** | Settings → Start with Windows. |
| **Tray icon** | Closing the window keeps the app in the tray (Smiline icon near the clock), so it reopens instantly and stays signed in. Right-click the icon → Quit to close it completely. You can turn this off under Settings. |
| **Keyboard shortcuts** | See the table below, or press F1 in the app. |
| **Printing** | Ctrl+P prints the current page. Receipts open in a PDF window with a print button. File → Save page as PDF. |
| **Saved files** | Receipts go straight to `Documents\Smiline\Receipts`, and statements, case files, CSV exports and other files go to `Documents\Smiline`, without a "Save as" box. After saving, the app offers *Open / Show in folder*. You can change the folder under Settings. |
| **Offline screen** | If the internet drops, a clear "No connection" screen appears and the app reconnects by itself when the server is reachable again. |
| **Continue with Google** | Google's sign-in window opens inside the app (not in Chrome), so the sign-in comes straight back to the dashboard. The app presents itself to Google as a normal Chrome browser, because Google refuses sign-in from apps that name themselves Electron. No extra Client ID is needed: it uses the website's. |
| **Safe links** | Only smiline.me opens inside the app. WhatsApp, Maps, email and other links open in the normal browser. |
| **Splash screen and About** | Logo while the dashboard loads. Settings → About shows the version. |
| **Dark mode** | Settings → Dark mode (Ctrl+Shift+D). Photos, logos and X-rays keep their real colours. |
| **Right-click menu** | Spelling suggestions, cut/copy/paste, copy link, copy or save an image. |
| **Chat notifications** | A new chat message shows a Windows notification (with its sound), also while the app is closed to the tray; a click opens that conversation. The taskbar icon gets a red dot and the tray icon's tooltip says how many messages are unread. (Version 2.1 or later. Notifications only come while the app runs: it starts with Windows if you turn that on in Settings.) |
| **Calls** | Voice and video calls from the chat use the PC's microphone and camera. An incoming call rings and opens a small **Incoming call** window in the corner of the screen, on top of other windows, with **Answer** and **Decline**; it closes by itself when the call is answered on another device or the caller hangs up. |
| **Several lab PCs** | Install the app on each PC; each person signs in with their own account. |

### Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+F or Ctrl+K | Search patients, doctors and cases |
| Ctrl+N | New case |
| Ctrl+T | Calendar |
| Ctrl+H | Dashboard home |
| Ctrl+P | Print |
| Ctrl+S | Save page as PDF |
| F5 / Ctrl+R | Refresh |
| Alt+Left / Alt+Right | Back / Forward |
| Ctrl+Plus / Ctrl+Minus / Ctrl+0 | Zoom |
| Ctrl+Shift+D | Dark mode |
| F11 | Full screen |
| F1 | List of shortcuts |
| Ctrl+Q | Quit |

## Installing on a lab PC

1. Download `Smiline-Lab-Setup-x.y.z.exe` from the
   [latest release](https://github.com/Printlemon/smiline-app-windows/releases/latest).
2. Run it. The app is not code-signed (signing certificates are paid), so
   Windows SmartScreen shows "Windows protected your PC". Click
   **More info → Run anyway**. This happens only for the first install;
   updates install without it.
3. Sign in once. From then on, the app updates itself.

## Publishing a new version

Each release is built for free by GitHub Actions on a Windows machine.

1. Raise `"version"` in `package.json` (for example `2.0.0` → `2.0.1`), or
   run `npm version patch --no-git-tag-version`.
2. Commit and push to `main`.

GitHub Actions sees that `v2.0.1` has no release yet, builds the installer
and publishes the release, which creates the `v2.0.1` tag. About 5–10
minutes later, the release appears under *Releases*, and every installed
app picks it up at its next check. Pushes to `main` that keep the same
version build the installer without publishing anything. (Pushing a `v*`
tag yourself also publishes.)

Only app changes (the menus, tray, updates and so on) need a new version.
Changes to the dashboard itself are made in the
[Smiline-dashboard](https://github.com/Printlemon/Smiline-dashboard) repository and
appear in the app immediately.

> **Automatic updates need this repository to be public** (Settings →
> General → Danger zone → Change visibility). Installed apps download
> updates from this repository's Releases, and GitHub only allows that
> without a password when the repository is public. The repository has no
> passwords or patient data: it contains only the app code, and the
> dashboard stays behind its sign-in on the website.

## Development

```bash
npm install
npm start                                   # run the app from source
SMILINE_URL=http://localhost:8080 npm start   # point it at a local copy of the dashboard
npm run check                               # syntax check
npm run dist                                # build the installer locally (on Windows)
```

| File | Purpose |
|---|---|
| `src/main.js` | App start, main window, tray, security rules, offline handling |
| `src/menu.js` | Settings menu and keyboard shortcuts |
| `src/pages/toolbar.html`, `src/toolbar-preload.js` | The top bar with Reload and Settings |
| `src/desktopAlerts.js`, `src/dashboard-preload.js` | Chat notifications, unread badge and the call window, asked for by the dashboard page (`window.smilineDesktop`: `notify`, `badge`, `call`, `onOpen` only; every message is checked to come from the Smiline site) |
| `src/pages/call.html`, `src/call-preload.js` | The "Incoming call" window |
| `src/updater.js` | Automatic updates (electron-updater, GitHub Releases) |
| `src/downloads.js` | Saved-files folder, receipt printing window |
| `src/darkmode.js` | Dark mode |
| `src/contextMenu.js` | Right-click menu |
| `src/settings.js` | Settings stored in `%APPDATA%\Smiline Lab\settings.json` |
| `src/config.js` | Website address and timing settings |
| `src/widgets.js`, `src/widgetData.js`, `src/widget-preload.js`, `src/pages/widget.html` | Desktop widgets and the data they load |
| `src/pages/` | Splash, offline, top bar, widget and call pages |
| `build/` | App and installer icons |
| `.github/workflows/build.yml` | Builds the installer; publishes releases on `v*` tags |

Logs are in `%APPDATA%\Smiline Lab\logs` (Settings → Troubleshooting → Open log folder).
