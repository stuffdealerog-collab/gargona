// Auto-update of a packaged Gargona (electron-updater, generic feed).
//
// The feed is product().updateUrl: the site's downloads folder, which holds latest.yml (qa.yml for the
// QA flavour), the Core installer Gargona-Core-<v>.exe and its .blockmap (differential downloads).
// Updates are checked ~10 s after the window shows and every 6 h, downloaded in the background, and
// installed only when the user clicks: updates.install() saves the project, then runs the Core
// installer silently and restarts Gargona. Nothing restarts without that click.
//
// IPC (UI only, never MCP): "updates.status" | "updates.check" | "updates.install"; pushes "update".
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { AppUpdater } from "electron-updater";
import { gargonaHome } from "../shared/paths";
import { product } from "./product";

export interface UpdateInfo {
  state: "disabled" | "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
  version?: string;
  /** 0…1 while downloading */
  progress?: number;
  notes?: string;
  error?: string;
}

const FIRST_CHECK_MS = 10_000;
const EVERY_MS = 6 * 3_600_000;

let state: UpdateInfo = { state: "disabled" };
let updater: AppUpdater | null = null;
let push: (channel: string, payload: unknown) => void = () => {};
let beforeInstall: () => void | Promise<void> = () => {};
let timer: NodeJS.Timeout | null = null;
let lastPushAt = 0;
let pending: NodeJS.Timeout | null = null;
let disabledReason = "";

/** Why updates are off for this build, or "" when they can run. Exported for tests. */
export function updatesDisabledReason(o: { packaged: boolean; url: string | null; channel: string }): string {
  if (!o.packaged) return "development build";
  if (!o.url) return "no update URL in this build";
  if (o.channel !== "qa" && !/^https:\/\//i.test(o.url)) return "the update URL must use https";
  return "";
}

function log(level: string, msg: unknown) {
  try {
    const f = path.join(gargonaHome(), "logs", "updater.log");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try {
      if (fs.statSync(f).size > 512 * 1024) fs.renameSync(f, `${f}.1`);
    } catch {}
    fs.appendFileSync(f, `${new Date().toISOString()} ${level} ${typeof msg === "string" ? msg : JSON.stringify(msg)}\n`);
  } catch {
    /* logging must never break updates */
  }
}

function set(next: UpdateInfo, throttle = false) {
  state = next;
  // Download progress arrives many times a second: at most ~4 pushes/s, the last one always lands.
  const fire = () => {
    pending = null;
    lastPushAt = Date.now();
    push("update", { ...state });
  };
  if (!throttle) {
    if (pending) clearTimeout(pending);
    return fire();
  }
  if (pending) return;
  const wait = Math.max(0, 250 - (Date.now() - lastPushAt));
  pending = setTimeout(fire, wait);
  pending.unref?.();
}

const notesText = (n: unknown): string | undefined => {
  if (typeof n === "string") return n.replace(/<[^>]+>/g, "").trim() || undefined;
  if (Array.isArray(n)) return n.map((x: any) => (typeof x?.note === "string" ? x.note : "")).join("\n").replace(/<[^>]+>/g, "").trim() || undefined;
  return undefined;
};

function errorText(e: any): string {
  const m = String(e?.message || e || "update failed");
  // electron-updater errors can carry whole HTTP responses: keep the first line.
  return m.split(/\r?\n/)[0].slice(0, 300);
}

/**
 * Set up the updater (call once from start()). `send` pushes to the UI; `flush` saves everything
 * before the installer replaces the app.
 */
export function initUpdater(opts: { send: (channel: string, payload: unknown) => void; flush: () => void | Promise<void> }): void {
  push = opts.send;
  beforeInstall = opts.flush;
  const p = product();
  disabledReason = updatesDisabledReason({ packaged: app.isPackaged && process.env.GARGONA_UPDATES !== "0", url: p.updateUrl, channel: p.channel });
  if (disabledReason) {
    state = { state: "disabled", error: disabledReason };
    return;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { autoUpdater } = require("electron-updater") as typeof import("electron-updater");
    updater = autoUpdater;
    autoUpdater.logger = { info: (m: unknown) => log("info", m), warn: (m: unknown) => log("warn", m), error: (m: unknown) => log("error", m), debug: () => {} } as any;
    autoUpdater.setFeedURL({ provider: "generic", url: p.updateUrl!, channel: p.channel === "qa" ? "qa" : "latest" });
    if (p.channel === "qa") autoUpdater.channel = "qa";
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = p.channel === "qa";
    autoUpdater.autoDownload = true;
    // Installing on quit would replace the app (and stop Claude's running Gargona bridges) without a click.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.on("checking-for-update", () => set({ state: "checking" }));
    autoUpdater.on("update-not-available", () => set({ state: "none" }));
    autoUpdater.on("update-available", (i: any) => set({ state: "downloading", version: i?.version, notes: notesText(i?.releaseNotes), progress: 0 }));
    autoUpdater.on("download-progress", (pr: any) => set({ ...state, state: "downloading", progress: Math.max(0, Math.min(1, Number(pr?.percent) / 100 || 0)) }, true));
    autoUpdater.on("update-downloaded", (i: any) => set({ state: "ready", version: i?.version || state.version, notes: notesText(i?.releaseNotes) || state.notes, progress: 1 }));
    autoUpdater.on("error", (e: any) => {
      log("error", errorText(e));
      set({ ...state, state: "error", error: errorText(e) });
    });
    state = { state: "idle" };
  } catch (e: any) {
    updater = null;
    disabledReason = `updater unavailable: ${errorText(e)}`;
    state = { state: "disabled", error: disabledReason };
  }
}

async function check(): Promise<UpdateInfo> {
  if (!updater) return { ...state };
  // A download in flight or a ready update: nothing to check.
  if (state.state === "downloading" || state.state === "ready" || state.state === "checking") return { ...state };
  try {
    await updater.checkForUpdates();
  } catch (e: any) {
    set({ ...state, state: "error", error: errorText(e) });
  }
  return { ...state };
}

/** Start the schedule: first check shortly after the window shows, then every 6 h. */
export function scheduleUpdateChecks(firstMs = FIRST_CHECK_MS): void {
  if (!updater || timer) return;
  timer = setTimeout(function tick() {
    void check();
    timer = setTimeout(tick, EVERY_MS);
    timer.unref?.();
  }, firstMs);
  timer.unref?.();
}

async function install(): Promise<{ ok: boolean; message?: string }> {
  if (!updater || state.state !== "ready") return { ok: false, message: state.state === "disabled" ? `Updates are off: ${disabledReason}` : "No update is ready yet." };
  try {
    await beforeInstall();
  } catch (e: any) {
    log("error", `flush before update: ${errorText(e)}`);
  }
  log("info", `installing ${state.version}`);
  // Silent Core installer, then Gargona starts again (--force-run).
  setImmediate(() => updater!.quitAndInstall(true, true));
  return { ok: true };
}

export function registerUpdaterIpc(ipcMain: Electron.IpcMain): void {
  ipcMain.handle("updates.status", () => ({ ...state }));
  ipcMain.handle("updates.check", () => check());
  ipcMain.handle("updates.install", () => install());
}

export function stopUpdater(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (pending) clearTimeout(pending);
  pending = null;
}
