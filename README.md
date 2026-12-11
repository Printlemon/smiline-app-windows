# Smiline Lab (Windows app)

Windows desktop app for the **Smiline Aligners** lab dashboard and doctor
portal (<https://smiline.me/>, from the
[Smiline-dashboard](https://github.com/Printlemon/Smiline-dashboard) repository).
It is the same app as NOVADENT Admin, adapted to Smiline, but built to be small.

The app shows the **live** dashboard, so any change pushed to the website
appears in the app right away, without a new app version. Around the
dashboard, the app adds desktop features and updates itself.

## Why it is small

NOVADENT Admin is built with Electron, which ships a whole copy of Chrome
inside the app (about 100 MB). Smiline Lab is built with
[Tauri](https://tauri.app): it uses Microsoft Edge WebView2, which is already
part of Windows 10 and 11, so it only ships the app itself.

| | NOVADENT Admin (Electron) | Smiline Lab (Tauri) |
|---|---|---|
| Installer | ~100 MB | **~2 MB** |
| Installed app | includes Chrome | **~6 MB** |

If a PC is missing WebView2 (only very old Windows 10 installs), the
installer downloads it by itself.

## Features

| | |
|---|---|
| **Top bar** | A Smiline-blue bar with **Back**, **Reload** and **Settings** (Start with Windows, tray, dark mode, zoom, desktop widgets, print, saved files, updates, shortcuts, sign out, quit). A green **Update ready** button appears when a new version has downloaded. On Windows 11 the title bar takes the same blue. |
| **Desktop widgets** | Two small boxes on the desktop that refresh every 2 minutes: **Today's visits** (time, doctor, Now / Done / Next) and **To do** (late tasks and today's; tick them off, saved to the dashboard). They stay behind other windows, so you see them when you minimize the app. Drag them anywhere by their title; × hides one; Settings → Desktop widgets turns them on or off. Clicking one opens the calendar in the app. Doctors (portal accounts) see "sign in to the lab dashboard". |
| **Installer** | `Smiline-Lab-Setup-x.y.z.exe`, with desktop and Start menu shortcuts. Installs for the current Windows user, so no administrator password is needed. |
| **Automatic updates** | Checks 15 seconds after start and then every 4 hours. Downloads in the background, shows progress on the taskbar icon, checks the file's SHA-256, then asks *Restart now / Later*. *Later* installs on the next quit. Also under Settings → Check for updates. |
| **Stays signed in** | The dashboard's 30-day sign-in is kept between launches. |
| **Remembers the window** | Size, position, maximized state and zoom are restored. |
| **Start with Windows** | Settings → Start with Windows (starts in the tray). |
| **Tray icon** | Closing the window keeps the app in the tray (Smiline icon near the clock), so it reopens instantly and stays signed in. Right-click the icon → Quit to close it completely. You can turn this off under Settings. |
| **Keyboard shortcuts** | See the table below, or press F1 in the app. |
| **Printing** | Ctrl+P (or Settings → Print or save as PDF) opens the print window, which can also save a PDF. Invoices, receipts and statements open in their own window with their Print / PDF button. |
| **Saved files** | Receipts, statements, case files and CSV exports go straight to `Documents\Smiline`, without a "Save as" box. After saving, the app offers *Open / Show in folder*. You can change the folder under Settings. |
| **Offline screen** | If the internet drops, a clear "No connection" screen appears and the app comes back by itself when the server is reachable again. |
| **Safe links** | Only smiline.me opens inside the app. WhatsApp, Maps, email and other links open in the normal browser. |
| **Splash screen and About** | Logo while the dashboard loads. Settings → About shows the version. |
| **Dark mode** | Settings → Dark mode (Ctrl+Shift+D). Photos, logos and X-rays keep their real colours. The widgets follow. |
| **Several lab PCs** | Install the app on each PC; each person signs in with their own account. |

There are no pop-up notifications.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+K or Ctrl+F | Search patients, doctors and cases |
| Ctrl+N | New case |
| Ctrl+T | Calendar |
| Ctrl+H | Dashboard home |
| Ctrl+P | Print or save as PDF |
| F5 / Ctrl+R | Refresh |
| Alt+Left / Alt+Right | Back / Forward |
| Ctrl+Plus / Ctrl+Minus / Ctrl+0 (or Ctrl+mouse wheel) | Zoom |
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

1. Raise `"version"` in `package.json` (for example `1.0.0` → `1.0.1`), or
   run `npm version patch --no-git-tag-version`. (`src-tauri/tauri.conf.json`
   reads it from there.)
2. Commit and push to `main`.

GitHub Actions sees that `v1.0.1` has no release yet, builds the installer
and publishes the release (with `latest.json`, which installed apps read),
which creates the `v1.0.1` tag. About 10 minutes later the release appears
under *Releases*, and every installed app picks it up at its next check.
Pushes to `main` that keep the same version build the installer without
publishing anything; pushes to other branches build it too (download it
from the run's *Artifacts*). Pushing a `v*` tag yourself also publishes.

Only app changes (the menus, tray, widgets, updates and so on) need a new
version. Changes to the dashboard itself are made in the
[Smiline-dashboard](https://github.com/Printlemon/Smiline-dashboard)
repository and appear in the app immediately.

> **Automatic updates need this repository to stay public.** Installed apps
> download updates from this repository's Releases, and GitHub only allows
> that without a password when the repository is public. The repository has
> no passwords or patient data: it contains only the app code, and the
> dashboard stays behind its sign-in on the website.

## Development

Needs [Node.js](https://nodejs.org) and [Rust](https://rustup.rs) (on
Windows, with the "Desktop development with C++" tools).

```bash
npm install
npm run dev                                   # run the app from source
SMILINE_URL=http://127.0.0.1:8080 npm run dev # point it at a local copy of the dashboard
npm run build                                 # build the installer (on Windows)
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

| File | Purpose |
|---|---|
| `src-tauri/src/lib.rs` | App start, main window (top bar + dashboard), offline screen, actions, security rules for links |
| `src-tauri/src/menu.rs` | Settings menu, tray icon and menu, keyboard shortcut list |
| `src-tauri/src/updater.rs` | Automatic updates (GitHub Releases, `latest.json`, SHA-256 check) |
| `src-tauri/src/downloads.rs` | Saved-files folder, Open / Show in folder |
| `src-tauri/src/widgets.rs`, `ui/widget.*` | Desktop widgets and the data they load from `api.php` |
| `src-tauri/src/page.js` | Added to the dashboard pages: shortcuts, dark mode, Ctrl+wheel zoom, "page loaded" |
| `src-tauri/src/settings.rs` | Settings stored in `%APPDATA%\me.smiline.lab\settings.json` |
| `src-tauri/src/config.rs` | Website address and timings |
| `src-tauri/capabilities/` | What each page may ask the app to do (the website may only send shortcuts) |
| `ui/` | The app's own pages: top bar, splash, offline screen, widgets |
| `src-tauri/icons/` | App and installer icons (`npm run icons` remakes them from `source.png`) |
| `.github/workflows/build.yml` | Builds the installer; publishes releases from `main` |

Logs are in `%LOCALAPPDATA%\me.smiline.lab\logs` (Settings → Troubleshooting → Open log folder).
