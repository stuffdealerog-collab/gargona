import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, shell } from "electron";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import { Engine } from "../engine/engine";
import { ControlServer } from "./control-server";
import { installClaudeDesktop, installStatus, isClaudeDesktopRunning, keepClaudeDesktopRegistration, refreshInstalledSkills, reregisterIfMoved, restartClaudeDesktop, unregisterClaude } from "./install";
import { Brain } from "./brain";
import { MotionHost } from "./motion-host";
import { HeadsRegistry } from "./heads";
import { ProjectStore, registerProjects } from "../engine/projects";
import { License, licenseRpc } from "./license";
import { bridgeFilePath, cacheDir, dataDir, gargonaHome } from "../shared/paths";
import { appId, flavorHome, product, unpackedPath } from "./product";
import { initUpdater, registerUpdaterIpc, scheduleUpdateChecks, stopUpdater } from "./updater";
import { applyToEngine, initComponents, registerComponentsIpc, removeAllComponents, shutdownComponents } from "./components";
import { WindowRecorder } from "./recorder";
import { findBinaries } from "../engine/ffmpeg";

// resources/app.asar in a packaged build. Files other programs must read (Python reads
// tools/stt/transcribe.py) come from its real-file twin, app.asar.unpacked (see electron-builder.yml).
const appRoot = path.resolve(__dirname, "..", "..", "..");
const filesRoot = unpackedPath(appRoot);
/** A file shipped with the app as a real file on disk (the unpacked copy when there is one). */
const shippedFile = (...p: string[]) => {
  const real = path.join(filesRoot, ...p);
  return filesRoot !== appRoot && fs.existsSync(real) ? real : path.join(appRoot, ...p);
};

// Command-line modes that never open a window (the uninstaller, the Setup):
//   --unregister-claude  remove this installation's `gargona` entries from Claude Desktop / Claude Code;
//                        exit 0, or 3 when an entry was removed while Claude Desktop runs (it may write the
//                        entry back from memory: the uninstaller then asks the user to restart Claude)
//   --register-claude    connect this installation to Claude Desktop and Claude Code (+ skills)
//   --remove-components  delete the downloaded tools (<data>/components: FFmpeg, speech engine, models);
//                        projects and settings stay (the uninstaller, after asking)
// They print one JSON line and exit. GARGONA_CLAUDE_CONFIG_DIR points them at a stand-in profile (tests).
const CLI_MODE = ["--unregister-claude", "--register-claude", "--remove-components"].find((f) => process.argv.includes(f));
/** Started by Gargona-Setup: the boot intro plays in full so the Setup's last frame flows into it. */
const FROM_INSTALLER = process.argv.includes("--from-installer");

function runCli(mode: string): number {
  try {
    if (mode === "--unregister-claude") {
      const r = unregisterClaude(appRoot);
      // A stand-in profile (tests) is never the one a running Claude Desktop holds in memory.
      const claudeRunning = process.env.GARGONA_TEST_CLAUDE_RUNNING === "1" || (!process.env.GARGONA_CLAUDE_CONFIG_DIR && r.desktop.some((d) => d.removed) && isClaudeDesktopRunning());
      process.stdout.write(`${JSON.stringify({ ok: true, ...r, claudeRunning })}\n`);
      return claudeRunning && r.desktop.some((d) => d.removed) ? 3 : 0;
    }
    if (mode === "--remove-components") {
      const r = removeAllComponents();
      process.stdout.write(`${JSON.stringify(r)}\n`);
      return r.ok ? 0 : 1;
    }
    const r = installClaudeDesktop(appRoot);
    process.stdout.write(`${JSON.stringify(r)}\n`);
    return r.ok ? 0 : 1;
  } catch (e: any) {
    process.stderr.write(`${mode} failed: ${e?.stack || e}\n`);
    // The uninstaller must never get stuck on these steps.
    return mode === "--register-claude" ? 1 : 0;
  }
}

/** What the preload exposes as window.gargona.app. */
const APP_INFO = { packaged: app.isPackaged, version: app.getVersion(), fromInstaller: FROM_INSTALLER };


// The QA flavour lives in ~/.gargona-qa unless GARGONA_HOME says otherwise (product.ts flavorHome).
if (app.isPackaged && !process.env.GARGONA_HOME?.trim()) {
  const home = flavorHome();
  if (home) process.env.GARGONA_HOME = home;
}

// One data location for every way the editor can be started (shortcut, Claude Desktop, Claude Code):
// see shared/paths.ts for why it is not %APPDATA%.
app.setPath("userData", dataDir());
// Shortcuts carry the appId as their AppUserModelID: the taskbar groups the window with them.
if (app.isPackaged) app.setAppUserModelId(appId());

// Development only, for product-footage instances (recorder.ts): GARGONA_OFFSCREEN=1 renders the window
// offscreen, so it never appears on the desktop (its "paint" frames feed the recorder), at the device
// scale GARGONA_CAPTURE_SCALE (e.g. 2: a 1920×1080 layout in 3840×2160 frames, for sharp close-ups).
const OFFSCREEN = !app.isPackaged && process.env.GARGONA_OFFSCREEN === "1";
const CAPTURE_SCALE = Math.max(1, Math.min(4, Number(process.env.GARGONA_CAPTURE_SCALE) || 1));

protocol.registerSchemesAsPrivileged([{ scheme: "gargona", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true } }]);

/** Files the editor may hand to the OS («Открыть» after an export): media only, never executables. */
const OPENABLE = /\.(mp4|m4v|mov|webm|mkv|avi|gif|png|jpe?g|webp|mp3|wav|m4a|aac|flac|ogg|opus)$/i;

/** Per-launch key the editor UI appends to gargona://file URLs (composition iframes never see it). */
const MEDIA_KEY = crypto.randomBytes(16).toString("hex");

let win: BrowserWindow | null = null;
let engine: Engine | undefined;
let control: ControlServer | undefined;
let brain: Brain | undefined;
let stopKeeper: (() => void) | undefined;
let projects: ProjectStore | undefined;
let license: License | undefined;

function send(channel: string, payload: any) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function mimeFor(p: string): string {
  const ext = path.extname(p).toLowerCase();
  const map: Record<string, string> = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
  };
  return map[ext] || "application/octet-stream";
}

function serveFile(filePath: string, req: Request): Response {
  let st: fs.Stats;
  try {
    st = fs.statSync(filePath);
    if (!st.isFile()) return new Response("not found", { status: 404 });
  } catch {
    return new Response("not found", { status: 404 });
  }
  const size = st.size;
  const range = req.headers.get("range");
  // CORS headers let the viewer load media with crossOrigin=anonymous (WebAudio gain and fades).
  const headers: Record<string, string> = { "Content-Type": mimeFor(filePath), "Accept-Ranges": "bytes", "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" };
  const stream = (start?: number, end?: number) => {
    const s = fs.createReadStream(filePath, start === undefined ? undefined : { start, end });
    s.on("error", () => {});
    return Readable.toWeb(s) as any;
  };
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    headers["Content-Length"] = String(end - start + 1);
    return new Response(stream(start, end), { status: 206, headers });
  }
  headers["Content-Length"] = String(size);
  return new Response(stream(), { status: 200, headers });
}

function showWindow() {
  if (!win || win.isDestroyed() || OFFSCREEN) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

/** Window colours per theme (DESIGN §3.1; the same values as WINDOW_CHROME in renderer-next/theme.ts). */
const WINDOW_CHROME = {
  dark: { backgroundColor: "#08080A", overlay: { color: "#08080A", symbolColor: "#A6A6B0", height: 44 } },
  light: { backgroundColor: "#E8E7E3", overlay: { color: "#E8E7E3", symbolColor: "#4A4A52", height: 44 } },
} as const;
type ChromeTheme = keyof typeof WINDOW_CHROME;
const uiFile = () => path.join(gargonaHome(), "ui.json");
/** The theme the renderer resolved last time: the window opens in its colour, so there is no flash. */
function savedTheme(): ChromeTheme {
  try {
    return JSON.parse(fs.readFileSync(uiFile(), "utf8")).theme === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}
/** Frameless window with native controls drawn over the 44 px top bar (the new shell owns the title bar). */
const CHROMELESS = process.env.GARGONA_FRAME !== "1";

async function createWindow() {
  const theme = savedTheme();
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: WINDOW_CHROME[theme].backgroundColor,
    ...(CHROMELESS ? { titleBarStyle: "hidden" as const, titleBarOverlay: { ...WINDOW_CHROME[theme].overlay } } : {}),
    title: "Gargona",
    autoHideMenuBar: true,
    // Opened by the Setup: show the window only once its first frame is painted (the G on the void,
    // exactly where the Setup's last frame has it), so the Setup dissolves into the intro, not into an
    // empty window. Other launches show at once (the dark background is the fastest first frame).
    show: !FROM_INSTALLER && !OFFSCREEN,
    icon: path.join(appRoot, "assets", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      ...(OFFSCREEN ? { offscreen: { deviceScaleFactor: CAPTURE_SCALE } } : {}),
      additionalArguments: [`--gargona-media-key=${MEDIA_KEY}`, `--gargona-app=${Buffer.from(JSON.stringify(APP_INFO), "utf8").toString("base64url")}`],
    },
  });
  win.on("closed", () => (win = null));
  if (FROM_INSTALLER) {
    const w = win;
    const reveal = () => {
      if (!w.isDestroyed() && !w.isVisible()) w.show();
    };
    w.once("ready-to-show", reveal);
    setTimeout(reveal, 5000).unref?.();
  }
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  // Composition iframes may only navigate inside Gargona's own schemes.
  win.webContents.on("will-frame-navigate", (e: any) => {
    if (!e.isMainFrame && !/^(gargona|about|data|blob):/i.test(e.url)) e.preventDefault();
  });
  // Compositions strip RTCPeerConnection, but WebRTC ignores CSP: never let it reach the network directly.
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  // Motion iframes are sandboxed without allow-popups, so only the editor UI itself can open links.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // GARGONA_START=workspace|home|onboarding|activation opens that screen first (tests open the editor directly).
  const start = process.env.GARGONA_START;
  // GARGONA_RENDERER_DIR: load a renderer built elsewhere (parallel UI work builds into its own folder).
  const rendererDir = process.env.GARGONA_RENDERER_DIR || path.join(appRoot, "dist", "renderer");
  // GARGONA_LANG=ru|uz|en: UI language for this launch only (tests pin English).
  const query: Record<string, string> = {};
  if (start) query.start = start;
  if (process.env.GARGONA_LANG) query.lang = process.env.GARGONA_LANG;
  // Opened by the Setup: the full boot intro, even on a later launch (boot-flags.js reads ?intro=).
  if (FROM_INSTALLER) query.intro = "full";
  await win.loadFile(path.join(rendererDir, "index.html"), Object.keys(query).length ? { query } : undefined);
}

async function start() {
  // Managed tools first (Settings › Components, components.ts): initComponents() points GARGONA_FFMPEG /
  // _FFPROBE / _STT_PYTHON / _YTDLP at installed components (or system ones) before the engine looks.
  try {
    initComponents();
  } catch (e: any) {
    console.error(`[gargona] components init failed: ${e?.message || e}`);
  }
  const sttPython = process.env.GARGONA_STT_PYTHON || path.join(filesRoot, "tools", "stt", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const eng = new Engine({ cacheDir: cacheDir(), sttPython, sttScript: shippedFile("tools", "stt", "transcribe.py") });
  engine = eng;
  try {
    // Remembers the engine: a later install or removal re-points eng.sttPython (FFmpeg and yt-dlp are
    // looked up again on their next use).
    applyToEngine(eng);
  } catch (e: any) {
    console.error(`[gargona] components could not configure the engine: ${e?.message || e}`);
  }
  // Motion head: HTML/GSAP/three.js compositions rendered by offscreen Chromium.
  const motion = new MotionHost(appRoot);
  motion.onProgress = (p) => send("motion-progress", p);
  // Compositions may read only the open project's media and asset folder (CB-2).
  motion.projectAccess = () => {
    const p = eng.project;
    const assets = p.path ? path.join(path.dirname(p.path), `${path.basename(p.path, path.extname(p.path))}.assets`) : path.join(gargonaHome(), "workspace", p.id);
    const files = [...p.media.map((m) => m.path), ...(p.references || []).map((r) => r.path || "").filter(Boolean), p.brand?.logoPath || ""].filter(Boolean);
    return { key: p.id, files, dirs: [assets] };
  };
  eng.motionHost = motion;
  eng.templatesDir = path.join(appRoot, "assets", "motion", "templates");
  eng.skillsDir = path.join(appRoot, "skills");
  // Heads: built-in + every MCP server the user connected to Claude Code / claude.ai / Claude Desktop.
  // Optional: a broken Claude Desktop/Code config or a missing CLI must never keep the editor from opening.
  const heads = new HeadsRegistry();
  // The speech component may be installed while the editor runs (applyToEngine updates eng.sttPython).
  heads.sttReady = () => {
    const py = eng.sttPython || sttPython;
    return !!py && fs.existsSync(py);
  };
  const headsList = () => {
    try {
      return heads.list().map(({ config, ...h }) => (void config, h));
    } catch (e: any) {
      eng.emit("warn", `Heads: ${e?.message || e}`);
      return [];
    }
  };
  if (!heads.fresh()) setTimeout(() => heads.refresh().then(() => send("heads", headsList())).catch(() => {}), 4000);
  eng.registerCommand("heads.list", {
    mutates: false,
    handler: () => {
      try {
        return heads.describe();
      } catch (e: any) {
        return `Gargona heads: built-in edit, motion, ears (transcription) and eyes (frames) are ready. Connected MCP servers could not be listed (${e?.message || e}); check the Claude Desktop / Claude Code config.`;
      }
    },
  });
  // Subscription licence (Gargona site). Only the editor UI reaches it (license.* over IPC below),
  // never MCP clients. A build may pin the site's public key in assets/license-public.json.
  let embeddedKey: any = null;
  try {
    embeddedKey = JSON.parse(fs.readFileSync(path.join(appRoot, "assets", "license-public.json"), "utf8"));
  } catch {}
  license = new License({
    appVersion: app.getVersion(),
    embeddedPublicKey: embeddedKey,
    protect: { available: () => safeStorage.isEncryptionAvailable(), encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) },
  });
  license.onChange((s) => send("license", s));
  license.start();
  // Projects: folders under ~/Documents/Gargona, recent list, autosave and crash recovery.
  projects = new ProjectStore(eng, { home: gargonaHome() });
  registerProjects(eng, projects);
  projects.enableAutosave();
  eng.registerCommand("heads.get", {
    mutates: false,
    handler: async (q: any) => {
      if (q?.refresh) await heads.refresh().catch(() => {});
      return headsList();
    },
  });
  // How an MCP bridge starts this editor when it is closed. The app root is recorded so a bridge of
  // another copy (a dev checkout next to an installed Gargona) never starts this one by mistake.
  const launch = { cmd: process.execPath, args: app.isPackaged ? ([] as string[]) : [appRoot], appRoot };
  const ctl = new ControlServer(eng, bridgeFilePath(), launch);
  control = ctl;
  ctl.onClientsChanged = (clients) => send("clients", clients);
  await ctl.start();
  ctl.extra["editor.screenshot"] = async (q: any) => {
    if (!win || win.isDestroyed()) throw new Error("Editor window is not open");
    // A minimized/hidden window has no compositor frame to capture.
    if (!OFFSCREEN && (win.isMinimized() || !win.isVisible())) {
      showWindow();
      await new Promise((r) => setTimeout(r, 400));
    }
    // A throttled or occluded window may hold a stale frame: force a fresh one first.
    try {
      win.webContents.invalidate();
      await Promise.race([win.webContents.executeJavaScript("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))", true), new Promise((r) => setTimeout(r, 500))]);
    } catch {}
    let img;
    try {
      img = await win.webContents.capturePage();
    } catch {
      showWindow();
      await new Promise((r) => setTimeout(r, 600));
      img = await win.webContents.capturePage();
    }
    const maxWidth = Number(q?.maxWidth) || 1280;
    const resized = img.getSize().width > maxWidth ? img.resize({ width: maxWidth }) : img;
    const dir = path.join(cacheDir(), "frames");
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `ui_${Date.now()}.png`);
    fs.writeFileSync(p, resized.toPNG());
    eng.pruneFrames();
    return { path: p, width: resized.getSize().width, height: resized.getSize().height };
  };
  ctl.extra["editor.resize"] = async (q: any) => {
    if (!win || win.isDestroyed()) throw new Error("Editor window is not open");
    const w = Math.max(800, Math.min(3840, Number(q?.width) || 1500));
    const h = Math.max(600, Math.min(2160, Number(q?.height) || 920));
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(Math.min(1100, w), Math.min(680, h));
    win.setContentSize(w, h);
    await new Promise((r) => setTimeout(r, 300));
    const [cw, ch] = win.getContentSize();
    return { width: cw, height: ch };
  };
  ctl.extra["editor.reload"] = async () => {
    if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache();
    return { ok: true };
  };
  ctl.extra["editor.focus"] = async () => {
    showWindow();
    return { ok: true };
  };
  if (!app.isPackaged) {
    // Development only: lets test scripts drive the UI (test/ui-drive.mjs).
    ctl.extra["editor.eval"] = async (q: any) => {
      if (!win || win.isDestroyed()) throw new Error("Editor window is not open");
      const result = await win.webContents.executeJavaScript(String(q?.code || ""), true);
      return result === undefined ? null : result;
    };
    // Development only: product footage. Records the window's own frames (never the desktop) to a
    // video, with marks for the edit; editor.zoom re-lays the UI out larger for crisp close-ups.
    const recorder = new WindowRecorder(() => win, () => findBinaries().ffmpeg);
    ctl.extra["editor.record.start"] = async (q: any) => recorder.start(q || {});
    ctl.extra["editor.record.mark"] = async (q: any) => recorder.mark(String(q?.label || ""), Number(q?.at) || undefined);
    ctl.extra["editor.record.stop"] = async () => recorder.stop();
    ctl.extra["editor.record.status"] = async () => recorder.status();
    ctl.extra["editor.zoom"] = async (q: any) => {
      if (!win || win.isDestroyed()) throw new Error("Editor window is not open");
      const factor = Math.max(0.5, Math.min(3, Number(q?.factor) || 1));
      win.webContents.setZoomFactor(factor);
      return { factor };
    };
  }

  eng.on("change", (p) => send("project", p));
  eng.on("analysis", (a) => send("analysis", a));
  eng.on("activity", (e) => send("activity", e));
  eng.on("playback", (s) => send("playback", s));
  eng.on("export", (j) => send("export", j));
  eng.on("selection", (s) => send("selection", s));
  eng.on("warn", (w) => send("warn", w));
  eng.on("saved", (s) => send("saved", s));
  eng.on("research", (e) => send("research", e));
  eng.on("stt-progress", (p) => send("stt", p));

  protocol.handle("gargona", (req) => {
    const url = new URL(req.url);
    if (url.hostname === "file") {
      const p = decodeURIComponent(url.pathname.replace(/^\//, ""));
      // The editor UI carries a per-launch key; anything else (motion compositions) is limited to the project.
      if (url.searchParams.get("k") !== MEDIA_KEY && !motion.fileAllowed(p)) return new Response("forbidden", { status: 403 });
      return serveFile(p, req);
    }
    const r = motion.handle(url, req);
    if (r) return r;
    return new Response("bad request", { status: 400 });
  });

  ipcMain.handle("rpc", async (_e, { method, params }) => {
    try {
      if (typeof method === "string" && method.startsWith("license.") && license) {
        const r = await licenseRpc(license, method, params);
        return { result: r === undefined ? null : r };
      }
      const result = await eng.dispatch(method, params, { source: "ui" });
      return { result: result === undefined ? null : result };
    } catch (e: any) {
      return { error: e?.message || String(e) };
    }
  });
  ipcMain.handle("state", () => ({
    project: eng.project,
    analysis: Object.fromEntries(eng.analysis),
    activity: eng.activity.slice(-200),
    selection: eng.selection,
    jobs: [...eng.jobs.values()].map(({ abort, ...j }) => (void abort, j)),
    clients: [...ctl.clients.values()],
    bridge: { port: ctl.port, file: bridgeFilePath(), home: gargonaHome() },
    install: installStatus(appRoot),
  }));
  ipcMain.handle("dialog.openMedia", async () => {
    const r = await dialog.showOpenDialog(win!, {
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Media", extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v", "mts", "m2ts", "mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "avif", "html"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle("dialog.openProject", async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ["openFile"], filters: [{ name: "Gargona project", extensions: ["gargona", "json"] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("dialog.saveProject", async () => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${eng.project.name}.gargona`, filters: [{ name: "Gargona project", extensions: ["gargona"] }] });
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle("dialog.saveExport", async (_e, defaultName: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: path.join(app.getPath("videos"), defaultName || "export.mp4"), filters: [{ name: "MP4 video", extensions: ["mp4"] }] });
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle("dialog.openFolder", async (_e, defaultPath?: string) => {
    const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"], defaultPath: typeof defaultPath === "string" && defaultPath ? defaultPath : undefined });
    return r.canceled ? null : r.filePaths[0];
  });
  // The renderer reports its resolved theme: recolour the native window controls and remember it for the next boot.
  ipcMain.handle("window.chrome", (_e, o: { theme?: string }) => {
    const theme: ChromeTheme = o?.theme === "light" ? "light" : "dark";
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(WINDOW_CHROME[theme].backgroundColor);
      if (CHROMELESS) {
        try {
          win.setTitleBarOverlay({ ...WINDOW_CHROME[theme].overlay });
        } catch {}
      }
    }
    try {
      fs.writeFileSync(uiFile(), JSON.stringify({ theme }));
    } catch {}
    return { ok: true, chromeless: CHROMELESS };
  });
  ipcMain.handle("system.user", () => {
    let name = "";
    try {
      name = os.userInfo().username;
    } catch {}
    return { name, platform: process.platform, version: app.getVersion() };
  });
  ipcMain.handle("shell.showItem", (_e, p: string) => shell.showItemInFolder(p));
  // «Открыть» after an export: open a finished file in its default app. Only media files and folders,
  // never programs or scripts. Returns "" on success, else the reason (shell.openPath's contract).
  ipcMain.handle("shell.openPath", async (_e, p: string) => {
    if (typeof p !== "string" || !p || !path.isAbsolute(p)) return "not an absolute path";
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      return "file not found";
    }
    if (!st.isDirectory() && !OPENABLE.test(p)) return "only media files and folders can be opened from Gargona";
    return shell.openPath(p);
  });
  // Settings › Components: components.list | install | cancel | remove; pushes "components".
  registerComponentsIpc(ipcMain, (channel, payload) => {
    send(channel, payload);
    // Claude Code installed from Settings › Components: the Brain and the heads list find it at once.
    const c = payload as { id?: string; state?: string } | null;
    if (channel === "components" && c?.id === "claude" && (c.state === "ready" || c.state === "external" || c.state === "missing")) {
      if (brain?.recheckCli()) heads.refresh().then(() => send("heads", headsList())).catch(() => {});
    }
  });

  // Auto-update (packaged builds with an update URL; see updater.ts). The project is saved before the
  // installer replaces the app.
  initUpdater({ send, flush: () => projects?.flush() });
  registerUpdaterIpc(ipcMain);

  ipcMain.handle("install.claudeDesktop", () => installClaudeDesktop(appRoot));
  ipcMain.handle("install.status", () => installStatus(appRoot));
  ipcMain.handle("install.restartClaude", () => restartClaudeDesktop(appRoot));

  // The in-app Brain (Claude Code CLI on the user's subscription). Optional: when it cannot start, the
  // editor still opens and the Brain panel reports why.
  let brainError = "";
  try {
    brain = new Brain(appRoot, path.join(gargonaHome(), "brain"), heads);
    brain.on("event", (e) => send("brain", e));
  } catch (e: any) {
    brainError = e?.message || String(e);
    console.error(`[gargona] Brain unavailable: ${brainError}`);
  }
  const noBrain = () => ({ ok: false as const, message: `The in-app Brain could not start: ${brainError || "unknown error"}` });
  const brainCall = <T>(fn: (b: Brain) => T): T | { ok: false; message: string } => {
    if (!brain) return noBrain();
    try {
      return fn(brain);
    } catch (e: any) {
      return { ok: false, message: e?.message || String(e) };
    }
  };
  ipcMain.handle("brain.send", (_e, { prompt, model, effort, autonomy }) => brainCall((b) => b.send(String(prompt || ""), { model, effort, autonomy })));
  ipcMain.handle("brain.warm", (_e, o) => brainCall((b) => b.warm(o || {})));
  ipcMain.handle("brain.stop", () =>
    brainCall((b) => {
      b.stop();
      return { ok: true };
    }),
  );
  ipcMain.handle("brain.status", () => (brain ? brainCall((b) => b.status()) : { cliPath: null, cliVersion: null, running: false, sessionId: null, turns: 0, authError: null, error: brainError }));
  ipcMain.handle("brain.login", () => brainCall((b) => b.login()));
  ipcMain.handle("brain.reset", () =>
    brainCall((b) => {
      b.reset();
      return { ok: true };
    }),
  );
  ipcMain.handle("brain.history", () => (brain ? brain.history : []));
  // «История»: earlier conversations of a project (New thread keeps the old one on disk), and making
  // one of them the project's current conversation again.
  ipcMain.handle("brain.archives", (_e, projectId?: string) => (brain ? brain.archives(typeof projectId === "string" ? projectId : undefined) : []));
  ipcMain.handle("brain.restoreArchive", (_e, file: string) => brainCall((b) => b.restoreArchive(String(file || ""))));

  // Keep Gargona registered in Claude Desktop's config while the editor runs (see install.ts).
  try {
    stopKeeper = keepClaudeDesktopRegistration(appRoot, (file) => {
      eng.emit("activity", { id: `k${Date.now()}`, at: Date.now(), source: "system", method: "claude.register", summary: `Restored the Gargona entry in Claude Desktop's config (${path.basename(path.dirname(path.dirname(path.dirname(file))))})`, ok: true });
    });
  } catch (e: any) {
    console.error(`[gargona] Claude Desktop registration keeper failed: ${e?.message || e}`);
  }

  await createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  scheduleUpdateChecks();

  // A packaged Gargona that the user connected to Claude from another install folder: point Claude at
  // this copy, and keep the skills the user installed up to date. Never for the QA flavour.
  if (app.isPackaged && product().channel === "stable") {
    setTimeout(() => {
      try {
        const moved = reregisterIfMoved(appRoot);
        if (moved) eng.emit("activity", { id: `r${Date.now()}`, at: Date.now(), source: "system", method: "claude.register", summary: `Gargona moved: Claude now starts it from the new folder (${moved.desktop.length} Claude Desktop config${moved.desktop.length === 1 ? "" : "s"}; ${moved.claudeCode})`, ok: true });
        refreshInstalledSkills(appRoot);
      } catch (e: any) {
        console.error(`[gargona] re-registration failed: ${e?.message || e}`);
      }
    }, 5000).unref?.();
  }
}

function shutdown() {
  stopUpdater();
  try {
    shutdownComponents();
  } catch {}
  projects?.flush();
  stopKeeper?.();
  license?.stop();
  control?.stop();
  brain?.dispose();
  engine?.shutdown();
}

// One editor per user: a second launch (shortcut, Claude Desktop, Claude Code) focuses the first one,
// which keeps serving every bridge from the same bridge.json.
if (CLI_MODE) {
  process.exitCode = runCli(CLI_MODE);
  app.exit(process.exitCode);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  // Never leave a windowless process behind: a second launch could only focus a window that does not exist.
  app
    .whenReady()
    .then(start)
    .catch((e: any) => {
      console.error(`[gargona] start failed: ${e?.stack || e}`);
      dialog.showErrorBox("Gargona could not start", String(e?.message || e));
      if (!win || win.isDestroyed()) {
        shutdown();
        app.quit();
      }
    });
  app.on("window-all-closed", () => {
    shutdown();
    app.quit();
  });
  app.on("before-quit", shutdown);
}
