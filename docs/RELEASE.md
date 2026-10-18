# Releasing Gargona for Windows

How a customer gets Gargona, and how to ship a new version.

```
site /download ──▶ Gargona-Setup-<v>.exe ──(silent /S)──▶ Gargona-Core-<v>.exe ──▶ %LOCALAPPDATA%\Programs\Gargona
 (release.json)     animated WPF window,                     electron-builder NSIS,      Gargona.exe --from-installer
                    installer/ (stream "setup")              one-click, per-user         (the boot intro plays in full)

installed Gargona ──(every 6 h, 10 s after start)──▶ https://<site>/downloads/latest.yml
                  ◀── Gargona-Core-<v+1>.exe (only the changed blocks, via .blockmap) ── «Обновить» → silent install → restart
```

| File | What it is | Goes to |
|---|---|---|
| `Gargona-Setup-<v>.exe` | What customers download: the animated Setup with the Core inside (it extracts the Core to a private temp folder, runs it silently, shows progress, starts Gargona). | site `downloads/` |
| `Gargona-Core-<v>.exe` | The electron-builder NSIS installer (one-click, per user, no admin, `/S` and `/D=<dir>` capable). Windows «Apps» runs its uninstaller. Auto-updates download and run it. | site `downloads/` |
| `Gargona-Core-<v>.exe.blockmap` | Block hashes of the Core: updates download only the changed blocks (≈2 MB instead of ≈105 MB when only the app code changed). | site `downloads/` |
| `latest.yml` | The update feed: version, Core file name, SHA-512, size. | site `downloads/` |
| `release.json` | The site's /download page: version, date, Setup URL, size, SHA-256, «Что нового» ru/uz/en. | site `DATA_DIR/release.json` |
| `SHA256SUMS.txt` | SHA-256 of the Setup and the Core. | keep / publish in the channel if wanted |
| `build-info.json` | Version, exe name, unpacked size (the Setup's progress estimate), Core and Setup records. | build only |

## Ship a new version

1. **Version.** `npm version 0.3.0 --no-git-tag-version` (or edit `package.json`). Updates only go *up*: the app ignores a feed whose version is not newer.
2. **Changelog.** Add `## 0.3.0 — YYYY-MM-DD` to `CHANGELOG.md` with `### ru`, `### uz`, `### en` lists (customer language, 3–6 items). Uzbek uses ʻ (U+02BB) and ʼ (U+02BC), never `'`. The release script copies these lists into `release.json`.
3. **Checks.** `npm test` (includes `test/packaging.mjs`).
4. **Build.**
   ```
   npm run dist -- --license-url https://<site> --update-url https://<site>/downloads/ [--require-license]
   ```
   - `--license-url`: the Gargona subscription site that issues licences (the app's `product.json` `licenseUrl`); `https://` for a stable build.
   - `--update-url`: the folder with `latest.yml`; must be `https://` for a stable build.
   - `--require-license`: editing needs an active licence (see `site/README.md` for the policy). The site's licence key is then **pinned** into the build (`assets/license-public.json`): fetched from `<license-url>/api/license/public-key` at build time, or given with `--license-key <licence-ed25519.pub.pem>`. Without a pinned key the app trusts the first key its licence server sends.
   - `--download-url`: only when the Setup is served from somewhere other than `--update-url`.
   - `--gateway-url`: Gargona's cloud gateway (the Cloud head, the cloud brain), written as `product.json` `gatewayUrl`; `https://` for a stable build (the packaged stable app ignores an http one). Without it the build has no cloud.
   - `--dry-run`: no compile and no packaging: writes `product.json` and the pinned key set (`license-public.json`) into `--out` (default: a new temp folder), reads them back and checks them; the tree's `build/product.json` and `assets/` stay untouched and no certificate is needed.
   - A stable build **must be signed** (`CSC_LINK` + `CSC_KEY_PASSWORD`, or `CSC_SHA1`, see «Code signing» below). `--unsigned` builds one without a certificate on purpose (a test build: SmartScreen warns, electron-updater cannot check the publisher).
   The script writes `build/product.json` for this build (and restores the dev defaults afterwards), runs `npm run typecheck`, compiles the main process, builds the renderer, packages the app with electron-builder (`electron-builder.yml`), checks that the packaged app has what it needs (`app.asar.unpacked/tools/stt/transcribe.py`, `product.json` in `app.asar`, …), builds the Setup (`scripts/build-setup.mjs`, needs the .NET SDK), and writes `release.json`, `SHA256SUMS.txt`, `build-info.json` into `release/`.
5. **Smoke-test the build** (optional, ~1 min): `node test/packaging.mjs --built release/win-unpacked` starts the packaged app with a private data folder, talks to its MCP bridge in node mode, closes it like the installer does.
6. **Upload** to the site's `downloads/` folder (next to `docker-compose.yml`; Caddy serves it at `https://<site>/downloads/`), in this order:
   1. `Gargona-Core-<v>.exe` and `Gargona-Core-<v>.exe.blockmap`, `Gargona-Setup-<v>.exe`;
   2. `latest.yml` **last** (installed apps then never see a feed that points at a file that is not there yet).
   **Keep the previous versions' `.blockmap` files** (and preferably their Core): an installed 0.2.0 downloads the 0.3.0 update differentially only when `Gargona-Core-0.2.0.exe.blockmap` is still in the folder; without it the update is a full ≈105 MB download (it still works).
7. **Publish on the site:** copy `release/release.json` to the site's `DATA_DIR/release.json` (Docker: `docker compose cp release/release.json site:/data/release.json`). /download picks it up at once (it re-reads the file when it changes).
8. **Verify:** /download shows the new version and size; `curl -s https://<site>/downloads/latest.yml` shows it; an installed older Gargona finds it within 6 hours or 10 s after its next start (Settings shows the update; «Обновить» installs it).

Rolling back: put the previous `latest.yml` back. Installed apps that already updated stay on the newer version (downgrades are off); ship a fixed `0.3.1` instead.

## What the Core installer does

- Installs per user into `%LOCALAPPDATA%\Programs\Gargona` (no administrator rights, no UAC prompt); `/D=<folder>` installs elsewhere.
- Start Menu and desktop shortcut «Gargona» (AppUserModelID `com.artificium.gargona`), an entry in Windows «Apps» with the brand icon and publisher **ARTIFICIUM**.
- Before replacing or removing files it closes a running Gargona from **that** folder gracefully (`build/close-gargona.ps1`: WM_CLOSE to the editor, so the open project is saved, up to 12 s), then stops what is left at once — Claude's MCP bridges run `Gargona.exe` in node mode and have no window (with only bridges running there is no wait). Another copy of Gargona (a dev checkout, the QA flavour) is never touched.
- **Install folder guard.** Gargona only goes into a new or empty folder, or the folder of an earlier install (it holds `Gargona.exe`); `/D=` a folder with other files in it (a picked `Documents\Gargona`, a shared tools folder) installs into a `Gargona` subfolder instead (`customInit`; the Setup applies the same rule and refuses the user's own folders — profile root, Documents, Desktop, Downloads, OneDrive, `~/.gargona`). Updates and the uninstaller remove **only the app's own files** (`customRemoveFiles`: the exe, the uninstaller, Chromium's `*.dll`/`*.pak`/`*.bin`, `resources\`, `locales\` …); anything else in the folder stays, and the folder itself goes only when empty. An update stays atomic: a busy file puts everything back and stops (exit 2).
- Uninstall (not an update): runs `Gargona.exe --unregister-claude` first, which removes the `gargona` entries that start **this** installation from every Claude Desktop config (classic and Microsoft Store) and from Claude Code; Gargona's skills in `~/.claude/skills` go too once no copy of Gargona is registered any more. When an entry was removed while Claude Desktop runs (exit 3), an interactive uninstall asks to restart Claude Desktop. An interactive uninstall also offers to remove the downloaded tools (`Gargona.exe --remove-components`: `~/.gargona/components`, FFmpeg / speech / models, up to several GB); a silent one keeps them. The updater's cached installer (`%LOCALAPPDATA%\gargona-updater`) goes. Projects (`Documents\Gargona`) and settings (`~/.gargona`) stay.
- A silent install (`/S`) does not start the app: the Setup starts it with `--from-installer`; updates start it with `--force-run`.

## What is in the app

- `resources/app.asar`: `dist/main`, `dist/renderer`, `product.json`, `assets`, `skills` and the runtime `node_modules` (MCP SDK, zod, electron-updater; gsap / three (+ `examples/jsm` as `three/addons`) / lottie / anime.js / fonts that the motion head serves through `gargona://lib`). Renderer-only packages (React, marked, DOMPurify) are bundled by Vite and not shipped again; sources, tests, `site/`, venvs, docs and type declarations are excluded (`electron-builder.yml` `files`).
- `resources/app.asar.unpacked`: real files for other programs — `tools/stt/*.py` (Python), `tools/gaze/winocr.ps1` and `scripts/restart-claude-desktop.ps1` (PowerShell), `assets/**`, `skills/**`.
- FFmpeg, speech-to-text, yt-dlp and Claude Code are **not** in the installer: Settings › Components installs them on demand into `~/.gargona/components` (src/main/components.ts).
- The MCP bridge needs no Node.js: Claude Desktop / Claude Code / the in-app Brain start `Gargona.exe` with `ELECTRON_RUN_AS_NODE=1` and `resources/app.asar/dist/main/mcp/server.js`. When the editor is closed, the bridge starts `Gargona.exe` on the first tool call.
- Chromium UI strings: `en-US` and `ru` only (Gargona's own UI carries RU/UZ/EN).
- **Publisher: ARTIFICIUM** — the same everywhere Windows or a customer sees it: «Apps» Publisher, the exe's file version info (CompanyName ARTIFICIUM, «Copyright (c) 2026 ARTIFICIUM» from `electron-builder.yml` `copyright`), `package.json` author, the Setup's assembly identity `Artificium.Gargona.Setup` and its footer «ARTIFICIUM», the app's and the site's «© 2026 ARTIFICIUM».
- **Electron fuses** (`electron-builder.yml` `electronFuses`): `RunAsNode` stays on (the MCP bridge); `NODE_OPTIONS` and `--inspect` are ignored, the app loads only from `app.asar` and checks its integrity against the hash in the exe, cookies are encrypted. `GrantFileProtocolExtraPrivileges` stays on (the UI is loaded from inside `app.asar` with `loadFile`). yt-dlp, when it uses `Gargona.exe` as its JavaScript runtime, runs it with `--permission` (no file system access).
- **Speech engine pins** (Settings › Components): `tools/stt/speech-cpu.lock.txt` / `speech-cuda.lock.txt` list every Python package with its SHA-256 (installed with `uv pip install --require-hashes --no-deps --only-binary :all:`); the Whisper and Uzbek models download at pinned commits, yt-dlp at a pinned release (`src/main/components-recipes.ts` `SOURCES`). To move to newer versions: regenerate the locks (the command is in the lock files' header), update the pins, run `node test/components.mjs` and a real install from Settings › Components.
- Sizes (0.2.0): unpacked app ≈349 MB (Electron itself is most of it), Core ≈105 MB, Setup ≈107 MB, install ≈3 s.

## Product settings (`build/product.json`)

| Field | Dev default | Set by | Environment override |
|---|---|---|---|
| `licenseUrl` | `null` (→ `http://localhost:8787`) | `--license-url` | `GARGONA_LICENSE_URL` |
| `licenseRequired` | `false` | `--require-license` | `GARGONA_LICENSE_REQUIRED=1` / `0` |
| `updateUrl` | `null` (no updates) | `--update-url` | `GARGONA_UPDATE_URL` (empty = off) |
| `channel` | `stable` | `--qa` → `qa` | — |
| `gatewayUrl` | absent (no cloud) | `--gateway-url` | `GARGONA_GATEWAY_URL` (dev and QA only) |

`src/main/product.ts` reads `<app root>/product.json` (packaged) or `build/product.json` (dev). The environment overrides work in a developer checkout and in the QA flavour only: a packaged **stable** build is exactly what was built (an env var cannot switch the subscription off or point updates elsewhere), and it trusts an `https://` licence server only. The committed `build/product.json` must keep the dev defaults; the release script restores it after every build. `GARGONA_UPDATES=0` turns updates off for one run.

## Updates (src/main/updater.ts)

- electron-updater, generic provider at `updateUrl`; on only in packaged builds with an update URL (`https://` for stable).
- First check ≈10 s after the window shows, then every 6 h; the download runs in the background (differential via the blockmaps), and the UI gets `update` pushes: `checking → downloading (progress) → ready`.
- Nothing installs or restarts without the user's click: `updates.install()` saves the project, runs the Core silently with `--updated` (Claude registration and data are kept) and restarts Gargona. Installing on quit is off on purpose: it would stop Claude's running Gargona bridges without warning.
- Log: `~/.gargona/logs/updater.log`.

## The QA flavour

`npm run dist:qa` builds «Gargona QA» into `release/qa/`: app id `com.artificium.gargona.qa`, `Gargona QA.exe`, files `Gargona-QA-Setup-<v>.exe` / `Gargona-QA-Core-<v>.exe`, install folder `%LOCALAPPDATA%\Programs\Gargona-QA`, Start Menu shortcut only (no desktop shortcut), update channel `qa` (`qa.yml`, http allowed for local tests) and its own data folder `~/.gargona-qa`. It can sit next to a real Gargona and a developer checkout without touching either.

**The QA rebuild for testers** (13 №363: testers get only a build that knows the site and pins its keys), one command once the site is live:
```
node scripts/qa-rebuild.mjs --site https://<site> --gateway-url https://<gateway> [--dry-run]
```
It fetches the site's licence keys (`/api/license/public-key`: the current kid and the next one; a set without an issuer, two keys under one kid or a site without a next key are refused — `--single-key` accepts one key), runs `release.mjs --qa --license-url <site> --update-url <site>/downloads/ --gateway-url … --license-key <the fetched set>`, runs the offscreen part of `test/packaging.mjs --built` on the new `win-unpacked`, and prints the SHA-256 and the installation steps of `installer/QA-testers.md`. `--dry-run` builds nothing: `product.json` and the key set go into a temp folder and are checked against what the site published (`test/qa-rebuild.mjs` runs it against a loopback site). Plain http is accepted only on a loopback address.

Tests (`test/packaging.mjs`):

| Command | What it checks |
|---|---|
| `node test/packaging.mjs` | bridge entry (packaged/dev), `product.json` precedence, `--unregister-claude` / `--register-claude` on stand-in Claude configs, `window.gargona.app` / `updates` / `components` and `?intro=full` with `--from-installer` (part of `npm test`) |
| `… --built [dir]` | the packaged app: unpacked files, `app.asar` contents, the CLI with the real exe, start with a private home, control server, the MCP bridge in node mode (initialize, tools/list, a tool call), graceful close by `close-gargona.ps1`, the bridge starting the editor on the first call |
| `… --install` | silent QA install into a temp folder, Start Menu entry, «Apps» entry, reinstall over the running app (graceful close, registration kept), silent uninstall (`--unregister-claude` ran), the owner's «Gargona*»/«FableCut» shortcuts unchanged |
| `… --setup [exe]` | the customer path through the QA **Setup** (the animated installer with the Core inside): `--silent --dir` into a folder with Cyrillic letters and spaces, the Setup log and its private `%TEMP%\gargona-setup-*` cleanup, Start Menu / «Apps» entries, the installed app (control server, `project.get`, the MCP bridge in node mode), a second Setup refused while the app runs (exit 6, nothing killed), `--register-claude`, a re-run that finds the install in the registry, silent uninstall, data kept, no processes left, the owner's shortcuts unchanged |
| `GARGONA_VISIBLE=1 node test/qa-youtube.mjs [dir]` | visible, with the network (22 §7 №7): the real YouTube player in the unpacked QA build with a private home and TEMP — no configuration error (152/153), Referer `https://com.artificium.gargona.qa`, nothing plays before the click (a mouse event sent over DevTools to the player's own view), one player, no programmatic mute; two screenshots at most |
| `node test/setup.mjs` | the Setup against a stub Core: build, silent install, every error exit code, the live window on autopilot (install → done → launch with `--from-installer`), offscreen snapshots of every state |
| `… --update` | end to end: installs QA 0.2.0, serves a 0.2.1 feed on `127.0.0.1:47999`, the app downloads it differentially in the background, «Update» (driven over DevTools) installs it and restarts the app |

Build the two QA versions for `--update` with:
```
node scripts/release.mjs --qa --update-url http://127.0.0.1:47999/
node scripts/release.mjs --qa --version 0.2.1 --update-url http://127.0.0.1:47999/ --out release/qa-update --no-setup
```
Every test sets `GARGONA_CLAUDE_CONFIG_DIR` to a stand-in profile and checks that the real Claude configs' `gargona` entries did not change.

## Code signing and SmartScreen

Unsigned builds work, but Windows SmartScreen shows «Windows protected your PC» for a new, unknown publisher until the file earns reputation (many downloads), and some antivirus products are stricter with unsigned installers.

- Get a code-signing certificate issued to **ARTIFICIUM** (OV from Sectigo/SSL.com/Certum, or **Azure Trusted Signing**, which is the cheapest route for an individual/company in supported countries), so SmartScreen and the signature show the same publisher as «Apps». EV certificates no longer skip SmartScreen by themselves; reputation still builds per certificate.
- Sign: set `CSC_LINK` (path or base64 of the `.pfx`) and `CSC_KEY_PASSWORD` before `npm run dist`, or — no password on any command line — import the certificate into the Windows store and set `CSC_SHA1=<thumbprint>`. electron-builder signs `Gargona.exe`, the uninstaller and the Core; `scripts/build-setup.mjs` signs and verifies the Setup (signtool from the Windows SDK or electron-builder's cache; signing that was asked for and cannot happen stops the build). `release.mjs` then checks that the exe, the Core and the Setup carry a **Valid** Authenticode signature and that `app-update.yml` has `publisherName` (electron-updater verifies updates against it). Azure Trusted Signing: configure `win.azureSignOptions` in `electron-builder.yml` instead.
- Until the certificate has reputation, the site's /download page tells visitors what to click in SmartScreen («Подробнее» → «Выполнить в любом случае»).
- Once releases are signed, electron-updater checks that each update is signed by the same publisher (the certificate subject is written into `app-update.yml`). Keep the subject name when you renew the certificate, or ship one release signed with both.
- Always publish the SHA-256 from `SHA256SUMS.txt` (the /download page shows the Setup's).

## Troubleshooting

- `release: … failed` — the step that failed is printed; `npm run dist:dir` (`--dir`) builds only `release/win-unpacked` for a quick look.
- electron-builder downloads its NSIS and signing tools once (GitHub `electron-userland/electron-builder-binaries`, checksummed) into `%LOCALAPPDATA%\electron-builder\Cache`; the Electron runtime is taken from `node_modules/electron/dist`.
- Updates not found: check `https://<site>/downloads/latest.yml`, then `~/.gargona/logs/updater.log` on the customer's machine.
- An install that cannot replace files ends with exit code 2: something outside the install folder holds them (antivirus scan, an elevated Gargona); retry.
