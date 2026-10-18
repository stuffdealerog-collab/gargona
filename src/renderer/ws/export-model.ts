// Export model (DESIGN §5.11): the five preset cards and how they map onto the engine's presets
// (youtube · social · telegram · fast · hevc · nvenc, src/engine/engine.ts startExport), size and time estimates,
// output paths, human failure reasons, the live frame preview, and a small module store for what
// the engine does not track as a job: «Проверить кадры» (Claude checks, then starts the export) and
// the alpha export (motion.export → ProRes 4444 / WebM with alpha). It also toasts when an export
// finishes while the dialog is closed (minimised), with «Показать в папке».
import { useSyncExternalStore } from "react";
import { cappedVideoKbps, type ExportJob, type MediaAnalysis, type MediaItem, type Project } from "../../shared/types";
import { dismissToast, fmt, getLang, getResolvedTheme, t as coreT, toast as uiToast } from "../../renderer-next";
import { getState, projectDuration, setState } from "../store";
import { xm } from "./dialogs.messages";

export type CardId = "youtube" | "social" | "telegram" | "draft" | "alpha";
export type Codec = "h264" | "hevc" | "gpu";
export type AlphaFormat = "mov" | "webm";

export const CARDS: readonly CardId[] = ["youtube", "social", "telegram", "draft", "alpha"];
/** Telegram's upload limit for a file. */
export const TELEGRAM_LIMIT = 2 * 1024 ** 3;

/**
 * The engine preset a card + codec choice renders with. Telegram with H.264 has its own preset (crf 21
 * with a bitrate cap from the length, so the file stays under 2 GB); the draft is «fast» (720p).
 */
export function enginePreset(card: CardId, codec: Codec): string {
  if (card === "social") return "social";
  if (card === "draft") return "fast";
  if (card === "telegram" && codec === "h264") return "telegram";
  if (codec === "hevc") return "hevc";
  if (codec === "gpu") return "nvenc";
  return "youtube";
}

/**
 * The card and codec that render with an engine preset (a failed job back in the setup view). The
 * current card wins when it maps onto the same preset (Telegram in HEVC renders with «hevc»).
 */
export function cardOf(preset: string, current: CardId, codec: Codec): { card: CardId; codec: Codec } {
  if (current !== "alpha" && enginePreset(current, codec) === preset) return { card: current, codec };
  if (preset === "social") return { card: "social", codec: "h264" };
  if (preset === "fast") return { card: "draft", codec: "h264" };
  if (preset === "telegram") return { card: "telegram", codec: "h264" };
  if (preset === "hevc") return { card: current === "telegram" ? "telegram" : "youtube", codec: "hevc" };
  if (preset === "nvenc") return { card: current === "telegram" ? "telegram" : "youtube", codec: "gpu" };
  return { card: current === "telegram" ? "telegram" : "youtube", codec: "h264" };
}

/** Cards whose codec is fixed by the engine preset. */
export function fixedCodec(card: CardId): string | null {
  if (card === "social" || card === "draft") return "H.264";
  if (card === "alpha") return "ProRes 4444";
  return null;
}

/** Card for the project's format: vertical projects start on Shorts · Reels. */
export function defaultCard(p: Project | null): CardId {
  return p && p.height > p.width ? "social" : "youtube";
}

export function outputSize(card: CardId, p: Project | null, motion?: MediaItem | null): { w: number; h: number } {
  if (card === "social") return { w: 1080, h: 1920 };
  if (card === "alpha" && motion?.width && motion?.height) return { w: motion.width, h: motion.height };
  const w = p?.width || 1920;
  const h = p?.height || 1080;
  return card === "draft" ? draftSize(w, h) : { w, h };
}

/** The draft (engine preset «fast») is 720p on the short side, never larger than the project. */
export function draftSize(w: number, h: number): { w: number; h: number } {
  if (Math.min(w, h) <= 720) return { w, h };
  const k = 720 / Math.min(w, h);
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return w <= h ? { w: 720, h: even(h) } : { w: even(w), h: 720 };
}

/** «1080p» for landscape, «4K», or «1080×1920» for vertical and square. */
export function resLabel(w: number, h: number): string {
  if (w > h) return h >= 2160 ? "4K" : `${h}p`;
  return `${w}×${h}`;
}

const MBPS: Record<string, number> = { youtube: 10, hevc: 5, nvenc: 9, social: 8, fast: 7, telegram: 8 };
/** Seconds of encoding per second of video at 1080p (a mid-range PC; it is an estimate, shown with «~»). */
const SPEED: Record<string, number> = { youtube: 0.9, hevc: 2.2, nvenc: 0.35, social: 0.8, fast: 0.3, telegram: 0.85 };

/** Video + audio bitrate in Mbit/s for an engine preset at a size and frame rate. */
export function bitrateMbps(preset: string, w: number, h: number, fps: number): number {
  const px = (w * h) / (1920 * 1080);
  return (MBPS[preset] ?? 10) * Math.pow(px, 0.85) * Math.pow(Math.max(1, fps) / 30, 0.6);
}

export interface Estimate {
  bytes: number;
  seconds: number;
  mbps: number;
}

export function estimate(card: CardId, codec: Codec, alpha: AlphaFormat, p: Project | null, motion?: MediaItem | null): Estimate {
  const { w, h } = outputSize(card, p, motion);
  const fps = (card === "alpha" ? motion?.fps : undefined) || p?.fps || 30;
  if (card === "alpha") {
    const dur = motion?.duration || 0;
    const px = (w * h) / (1920 * 1080);
    const mbps = (alpha === "mov" ? 330 : 6) * px * (fps / 30);
    return { bytes: (dur * mbps * 1e6) / 8, seconds: 3 + dur * 1.5 * px, mbps };
  }
  const dur = projectDuration(p);
  const preset = enginePreset(card, codec);
  // Telegram's own preset caps the bitrate from the length, so the file stays under 2 GB
  const mbps = preset === "telegram" ? Math.min(bitrateMbps(preset, w, h, fps), cappedVideoKbps(dur) / 1000) : bitrateMbps(preset, w, h, fps);
  const px = (w * h) / (1920 * 1080);
  const motionClips = p ? p.tracks.flatMap((t) => t.clips).filter((c) => p.media.find((m) => m.id === c.mediaId)?.kind === "motion").length : 0;
  return { bytes: (dur * (mbps + 0.192) * 1e6) / 8, seconds: 2 + dur * (SPEED[preset] ?? 1) * px + motionClips * 4, mbps };
}

/** «~20 с» / «~3 мин» without the tilde (the strings add it). */
export function fmtDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return xm.t("eta.s", { n: s < 10 ? s : Math.round(s / 5) * 5 });
  return xm.t("eta.min", { n: Math.round(s / 60) });
}

export function fmtBytes(bytes: number): string {
  return fmt.formatBytes(getLang(), Math.max(1024 * 100, bytes));
}

export function fmtPercent(p: number): string {
  return fmt.formatPercent(getLang(), Math.round(Math.max(0, Math.min(1, p)) * 100));
}

// ---------------------------------------------------------------- paths

const ILLEGAL = /[<>:"|?*\u0000-\u001f]/g;
export const isAbsolute = (p: string) => /^([A-Za-z]:[\\/]|\\\\|\/)/.test(p);
export const hasSep = (p: string) => /[\\/]/.test(p);
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
export const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
const sepOf = (p: string) => (p.includes("/") && !p.includes("\\") ? "/" : "\\");
export function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  return dir.replace(/[\\/]+$/, "") + sepOf(dir) + name.replace(/^[\\/]+/, "");
}
/** Windows paths compare case-insensitively and with either slash. */
export const samePath = (a: string, b: string) => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv)$/i;
/** File name for a card: illegal characters dropped, the right extension. */
export function fileFor(name: string, card: CardId, alpha: AlphaFormat): string {
  let n = name.trim().replace(ILLEGAL, "").replace(/[. ]+$/, "") || "export";
  if (card === "alpha") {
    n = n.replace(/\.(mp4|m4v|mov|mkv|webm)$/i, "");
    return `${n}.${alpha}`;
  }
  if (/\.webm$/i.test(n)) n = n.slice(0, -5);
  return VIDEO_EXT.test(n) ? n : `${n}.mp4`;
}

/** A failed job's file name back in the field: an extension the card cannot write is replaced («a.qqq» → «a.mp4»). */
export function fixName(name: string, card: CardId, alpha: AlphaFormat): string {
  const n = /\.(mp4|m4v|mov|mkv|webm)$/i.test(name) ? name : name.replace(/\.[^.\\/\s]{1,6}$/, "");
  return fileFor(n, card, alpha);
}

/** The full output path from the file field (which also takes a whole path) and the folder. */
export function resolveTarget(nameField: string, folder: string, card: CardId, alpha: AlphaFormat): string {
  const raw = nameField.trim();
  if (!raw) return "";
  if (hasSep(raw)) {
    const dir = isAbsolute(raw) ? dirName(raw) : joinPath(folder, dirName(raw));
    return joinPath(dir, fileFor(baseName(raw), card, alpha));
  }
  if (!folder) return "";
  return joinPath(folder, fileFor(raw, card, alpha));
}

/** Default folder: <project folder>/exports, else <projects root>/exports. */
export function defaultFolder(p: Project | null, root: string | null): string {
  if (p?.path) return joinPath(dirName(p.path), "exports");
  return root ? joinPath(root, "exports") : "";
}

const FOLDER_KEY = "gargona.export.dir";
export function rememberedFolder(projectId?: string): string | null {
  try {
    return (projectId && localStorage.getItem(`${FOLDER_KEY}:${projectId}`)) || null;
  } catch {
    return null;
  }
}
export function rememberFolder(projectId: string | undefined, dir: string) {
  try {
    if (projectId) localStorage.setItem(`${FOLDER_KEY}:${projectId}`, dir);
  } catch {
    /* a convenience */
  }
}

const CHECK_KEY = "gargona.export.check";
/**
 * «Проверить кадры» until the creator chooses: off under «Студийный» (Pro's motion preset, note 27 §1.3:
 * the export starts at once), on under «Обычный» and «Выкл» (§5.11). The dialog still turns it off for
 * Черновик, alpha and without Claude.
 */
export function checkPref(): boolean {
  try {
    const v = localStorage.getItem(CHECK_KEY);
    if (v === "1" || v === "0") return v === "1";
  } catch {
    /* private storage: the preset decides */
  }
  return getResolvedTheme().motion !== "studio";
}
export function setCheckPref(on: boolean) {
  try {
    localStorage.setItem(CHECK_KEY, on ? "1" : "0");
  } catch {
    /* a convenience */
  }
}

// ---------------------------------------------------------------- failure reasons

export type Reason = "nospace" | "access" | "busy" | "format" | "motion" | "source" | "encoder" | "generic";

/** What went wrong, in the creator's words (§7.1: what happened, why, what to do). */
export function reasonOf(error: string | undefined): Reason {
  const e = error || "";
  if (/no space left|ENOSPC|disk full|not enough space/i.test(e)) return "nospace";
  if (/EBUSY|being used by another process|resource busy/i.test(e)) return "busy";
  if (/EACCES|EPERM|permission denied|access is denied|could not write|read-only/i.test(e)) return "access";
  if (/Unable to choose an output format|Unable to find a suitable output format|Invalid argument/i.test(e)) return "format";
  if (/motion|composition|render(ing)? .*frame|motion host/i.test(e)) return "motion";
  if (/could not start ffmpeg|spawn|ENOENT.*ffmpeg|Unknown encoder|Encoder .* not found/i.test(e)) return "encoder";
  if (/Invalid data|moov atom|corrupt|Error while decoding|No such file|does not exist|ENOENT/i.test(e)) return "source";
  return "generic";
}

export function reasonText(r: Reason): { reason: string; fix: string } {
  return { reason: xm.t(`reason.${r}`), fix: xm.t(`fix.${r}`) };
}

/**
 * export.start refused before any encoding (the folder is gone, read-only, full, the file is open):
 * one human line in the creator's language for under the «Папка» row (§5.11). The raw engine text
 * goes to «Подробнее». Works on the engine's errorCode when it sends one, else on the message.
 */
export function startErrorText(error: string, dir: string, code?: string): string {
  const c = code || /\b(E[A-Z]{3,})\b/.exec(error)?.[1] || "";
  if (c === "ENOENT" || c === "ENOTDIR" || /no such file or directory|cannot find the path/i.test(error)) return xm.t("startErr.folder", { path: middlePath(dir) });
  if (c === "EACCES" || c === "EPERM" || c === "EROFS" || /permission denied|access is denied|read-only/i.test(error)) return xm.t("startErr.access");
  if (c === "ENOSPC" || /no space left|disk full/i.test(error)) return xm.t("startErr.space");
  if (c === "EBUSY" || /being used by another process|resource busy/i.test(error)) return xm.t("startErr.busy");
  const r = reasonText(reasonOf(error));
  return `${xm.t("failed.title")}: ${r.reason} ${r.fix}`;
}

/**
 * A long path cut in the middle so the folder's own name stays visible: the drive (or ~) … the last
 * two folders. «C:\Windows\…\s4b\projroot». The full path goes into the title.
 */
export function middlePath(p: string): string {
  const home = p.replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, "~");
  const sep = home.includes("\\") ? "\\" : "/";
  const parts = home.split(/[\\/]+/).filter((x, i) => x !== "" || i === 0);
  if (parts.length <= 4 || home.length <= 40) return home;
  return [parts[0], "…", ...parts.slice(-2)].join(sep);
}

// ---------------------------------------------------------------- live frame

/** Thumbnail of the timeline at `t` (the frame being encoded), from filmstrips and thumbnails. */
export function frameAt(p: Project | null, analysis: Record<string, MediaAnalysis>, t: number): string | null {
  if (!p) return null;
  const tracks = p.tracks.filter((tr) => tr.kind === "video");
  // Later video tracks sit on top; a full-frame clip there is what the viewer shows.
  for (let i = tracks.length - 1; i >= 0; i--) {
    const c = tracks[i].clips.find((x) => t >= x.start && t < x.start + x.duration && x.mediaId);
    if (!c) continue;
    const m = p.media.find((x) => x.id === c.mediaId);
    if (!m || m.kind === "motion") continue;
    const a = analysis[m.id];
    if (m.kind === "image") return a?.thumbnail || m.path;
    const fs = a?.filmstrip;
    if (fs && fs.count) {
      const src = c.inPoint + (t - c.start) * (c.speed || 1);
      const idx = Math.max(0, Math.min(fs.count - 1, Math.floor(src / fs.step)));
      return `${fs.dir}/${String(idx + 1).padStart(4, "0")}.${fs.ext}`;
    }
    if (a?.thumbnail) return a.thumbnail;
  }
  return null;
}

// ---------------------------------------------------------------- files the dialog writes

/** Save text through the browser download (Electron shows the save dialog). */
export function saveTextFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function jobLog(job: ExportJob | null, extra?: { error?: string; path?: string; preset?: string }): string {
  const p = getState().project;
  const lines = [
    `Gargona export log · ${new Date().toISOString()}`,
    `project: ${p?.name || "—"} · ${p?.width}x${p?.height} · ${p?.fps} fps · ${projectDuration(p).toFixed(2)} s`,
    `file: ${job?.outputPath || extra?.path || "—"}`,
    `preset: ${job?.preset || extra?.preset || "—"}`,
    `status: ${job?.status || "error"}${job?.phase ? ` (${job.phase})` : ""} · progress ${Math.round((job?.progress || 0) * 100)}%`,
    job?.startedAt ? `started: ${new Date(job.startedAt).toISOString()}` : "",
    job?.finishedAt ? `finished: ${new Date(job.finishedAt).toISOString()}` : "",
    job?.speed ? `speed: ${job.speed}` : "",
    "",
    "error:",
    job?.error || extra?.error || "—",
    "",
    "recent activity:",
    ...getState()
      .activity.slice(-40)
      .map((a) => `${new Date(a.at).toISOString()} ${a.source}${a.client ? `/${a.client}` : ""} ${a.ok ? "ok " : "ERR"} ${a.method} · ${a.summary}`),
  ];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
}

/** Telegram share sheet (it never posts by itself) plus the file in its folder to drag into the chat. */
export async function shareToTelegram(path: string, projectName: string) {
  void window.gargona.showItem(path);
  let site = "";
  try {
    const r = await window.gargona.rpc("license.peek");
    const s = (r.result as { server?: string } | undefined)?.server || "";
    if (/^https:\/\//i.test(s)) site = s;
  } catch {
    /* offline: share the text alone */
  }
  const text = xm.t("share.text", { name: projectName || baseName(path) });
  const url = site ? `https://t.me/share/url?url=${encodeURIComponent(site)}&text=${encodeURIComponent(text)}` : `https://t.me/share/url?url=${encodeURIComponent(text)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

/** «Открыть» needs the shell.openPath bridge (main process); the dialog hides the button without it. */
export function canOpenFile(): boolean {
  return typeof (window.gargona as unknown as { openPath?: unknown }).openPath === "function";
}
/** Open the finished file in its app; the main process answers "" or why it could not. */
export async function openFile(path: string) {
  if (!canOpenFile()) return;
  let reason = "";
  try {
    reason = await window.gargona.openPath(path);
  } catch (e) {
    reason = String((e as Error)?.message || e);
  }
  if (reason) uiToast({ tone: "error", text: xm.t("open.fail", { reason }), action: { label: xm.t("open.folder"), onClick: () => void window.gargona.showItem(path) } });
}

// ---------------------------------------------------------------- local jobs (Claude check, alpha)

export interface CheckState {
  target: string;
  preset: string;
  queued: boolean;
  at: number;
}

export interface AlphaJob {
  status: "running" | "done" | "error";
  path: string;
  mediaName: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

interface Local {
  checking: CheckState | null;
  alpha: AlphaJob | null;
}

let local: Local = { checking: null, alpha: null };
const listeners = new Set<() => void>();
function setLocal(patch: Partial<Local>) {
  local = { ...local, ...patch };
  listeners.forEach((l) => l());
}
export function getLocal(): Local {
  return local;
}
export function useLocal<T>(sel: (l: Local) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(local),
    () => sel(local),
  );
}

/**
 * Finished exports the creator has already seen in the dialog: reopening it then starts a new export
 * instead of showing the same result (or failure) again. A result that arrived while the dialog was
 * closed is shown once, when it opens (from the toast or the toolbar).
 */
const acknowledged = new Set<string>();
export function acknowledge(jobId: string) {
  acknowledged.add(jobId);
}
export function isAcknowledged(jobId: string): boolean {
  return acknowledged.has(jobId);
}

export function setChecking(c: CheckState | null) {
  setLocal({ checking: c });
}
export function clearAlpha() {
  setLocal({ alpha: null });
}

/** Export one motion composition with its transparency (motion.export, no progress events). */
export async function startAlphaExport(media: MediaItem, path: string) {
  if (local.alpha?.status === "running") return;
  setLocal({ alpha: { status: "running", path, mediaName: media.name, startedAt: Date.now() } });
  let r: { result?: { path?: string }; error?: string };
  try {
    r = await window.gargona.rpc("motion.export", { mediaId: media.id, outputPath: path });
  } catch (e) {
    r = { error: String((e as Error)?.message || e) };
  }
  const out = r.result?.path || path;
  const job: AlphaJob = r.error ? { status: "error", path, mediaName: media.name, error: r.error, startedAt: local.alpha?.startedAt || Date.now(), finishedAt: Date.now() } : { status: "done", path: out, mediaName: media.name, startedAt: local.alpha?.startedAt || Date.now(), finishedAt: Date.now() };
  setLocal({ alpha: job });
  if (!getState().showExport) notifyFinished(job.status === "done" ? "done" : "error", out);
}

// ---------------------------------------------------------------- toasts while minimised

const shownToasts: number[] = [];

/** The dialog opened: it shows the same news, so the export toasts go away. */
export function dismissExportToasts() {
  for (const id of shownToasts.splice(0)) dismissToast(id);
}

function notifyFinished(status: "done" | "error" | "cancelled", path: string) {
  const name = baseName(path);
  shownToasts.push(notify(status, name, path));
}

function notify(status: "done" | "error" | "cancelled", name: string, path: string): number {
  if (status === "done") {
    return uiToast({ tone: "ok", text: xm.t("toast.done", { name }), duration: 8000, action: { label: coreT("common.showInFolder"), onClick: () => void window.gargona.showItem(path) } });
  }
  if (status === "error") return uiToast({ tone: "error", text: xm.t("toast.failed", { name }), action: { label: xm.t("showDetails"), onClick: () => setState({ showExport: true }) } });
  return uiToast({ tone: "info", text: xm.t("toast.cancelled", { name }) });
}


const seen = new Map<string, ExportJob["status"]>();
let installed = false;

/** Toast when an export ends while the dialog is closed; clear the Claude check once its job starts. */
export function installExportWatch() {
  if (installed || typeof window === "undefined" || !window.gargona?.on) return;
  installed = true;
  try {
    window.gargona.on("export", (j: ExportJob) => {
      const prev = seen.get(j.id);
      seen.set(j.id, j.status);
      if (local.checking && j.status === "running" && samePath(j.outputPath, local.checking.target)) setChecking(null);
      if (prev === "running" && j.status !== "running" && !getState().showExport) notifyFinished(j.status === "done" ? "done" : j.status === "error" ? "error" : "cancelled", j.outputPath);
    });
  } catch {
    installed = false;
  }
}
