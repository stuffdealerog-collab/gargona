// Components and updates as seen by the renderer: one module-level store fed by components.list /
// updates.status and the main process pushes ("components", "update"). Screens read it with hooks;
// actions are optimistic (the card turns to «installing» at once) and the main process stays the
// source of truth (every push replaces the row; a quiet install is re-listed every 1.5 s).
import { useSyncExternalStore } from "react";
import { asComponent, asComponentList, asUpdate, listen, onBridgeSwap, rpc, setupBridge } from "./api";
import { CATALOG, RECOMMENDED, isUsable, metaOf, placeholder } from "./catalog";
import type { ComponentId, ComponentInfo, UpdateInfo } from "./types";

export interface ComponentsSnapshot {
  /** components.list answered, or we know this build has no components API */
  loaded: boolean;
  /** this build manages components (window.gargona.components exists) */
  available: boolean;
  /** catalog order; rows the main process did not report yet are placeholders («missing») */
  items: readonly ComponentInfo[];
  byId: Readonly<Record<ComponentId, ComponentInfo>>;
  /** waiting in «Установить всё нужное» (not started yet) */
  queued: readonly ComponentId[];
  /** installing right now */
  active: readonly ComponentId[];
}

export interface UpdateSnapshot {
  /** this build has an updater (window.gargona.updates) */
  available: boolean;
  info: UpdateInfo;
  /** «Перезапустить» was pressed: saving and handing over to the installer */
  restarting: boolean;
}

// ───────────────────────── state ─────────────────────────

const byId = new Map<ComponentId, ComponentInfo>();
let loaded = false;
let available = false;
let queue: ComponentId[] = [];
let queueRunning = false;
/** installs started from this window: since when, and whether the main process has pushed since */
const tracking = new Map<ComponentId, { since: number; pushed: boolean; lastPush: number }>();
const settleWaiters = new Set<() => void>();

let update: UpdateInfo = { state: "disabled" };
let updatesAvailable = false;
let restarting = false;

let compSnap: ComponentsSnapshot = buildComponents();
let updSnap: UpdateSnapshot = { available: false, info: update, restarting: false };
const compListeners = new Set<() => void>();
const updListeners = new Set<() => void>();

function buildComponents(): ComponentsSnapshot {
  const items = CATALOG.map((m) => byId.get(m.id) ?? placeholder(m.id));
  const rec = Object.fromEntries(items.map((c) => [c.id, c])) as Record<ComponentId, ComponentInfo>;
  const active = items.filter((c) => c.state === "installing").map((c) => c.id);
  return { loaded, available, items, byId: rec, queued: queue.filter((id) => rec[id]?.state !== "installing"), active };
}

function emitComponents() {
  compSnap = buildComponents();
  compListeners.forEach((l) => l());
  settleWaiters.forEach((w) => w());
}

function emitUpdate() {
  updSnap = { available: updatesAvailable, info: update, restarting };
  updListeners.forEach((l) => l());
}

function put(c: ComponentInfo) {
  const prev = byId.get(c.id);
  byId.set(c.id, { ...c, sizeHint: c.sizeHint || prev?.sizeHint || metaOf(c.id).size });
}

// ───────────────────────── wiring ─────────────────────────

let started = false;
let offs: (() => void)[] = [];
let pollTimer: number | undefined;

function onComponentsPush(payload: unknown) {
  const list = asComponentList(payload);
  const rows = list ?? [asComponent(payload)].filter((c): c is ComponentInfo => !!c);
  if (!rows.length) return;
  const now = Date.now();
  for (const c of rows) {
    put(c);
    const t = tracking.get(c.id);
    if (t) {
      t.pushed = true;
      t.lastPush = now;
    }
  }
  // a push carries one row: «loaded» waits for the full list
  emitComponents();
}

function onUpdatePush(payload: unknown) {
  const u = asUpdate(payload);
  if (!u) return;
  update = u;
  emitUpdate();
}

function attach() {
  const b = setupBridge();
  available = !!b?.components;
  updatesAvailable = !!b?.updates;
  if (available) {
    offs.push(listen("components", onComponentsPush));
    void refreshComponents();
  } else {
    loaded = true;
    emitComponents();
  }
  if (updatesAvailable) {
    offs.push(listen("update", onUpdatePush));
    void b!.updates!.status().then(onUpdatePush, () => undefined);
  } else {
    update = { state: "disabled" };
    emitUpdate();
  }
}

function detach() {
  offs.forEach((o) => o());
  offs = [];
  window.clearInterval(pollTimer);
  pollTimer = undefined;
  byId.clear();
  tracking.clear();
  queue = [];
  loaded = false;
  restarting = false;
  update = { state: "disabled" };
}

/** Start listening (idempotent). Hooks call it; Root calls it at boot to have the list early. */
export function startSetup(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  attach();
  onBridgeSwap(() => {
    detach();
    attach();
    emitComponents();
    emitUpdate();
  });
}

/** Ask the main process for the full list again (authoritative). */
export async function refreshComponents(): Promise<ComponentsSnapshot> {
  const b = setupBridge();
  if (!b?.components) {
    loaded = true;
    emitComponents();
    return compSnap;
  }
  try {
    const list = asComponentList(await b.components.list());
    if (list) {
      for (const c of list) put(c);
      loaded = true;
    }
  } catch {
    /* keep what we have; the next push or list repairs it */
  }
  emitComponents();
  return compSnap;
}

/** Wait for the first answer of components.list (boot decides on it; `loaded` is false on a timeout). */
export async function loadComponents(timeoutMs = 2500): Promise<ComponentsSnapshot> {
  startSetup();
  if (loaded) return compSnap;
  return new Promise((resolve) => {
    const done = () => {
      if (!loaded) return;
      settleWaiters.delete(done);
      window.clearTimeout(timer);
      resolve(compSnap);
    };
    const timer = window.setTimeout(() => {
      settleWaiters.delete(done);
      resolve(compSnap);
    }, timeoutMs);
    settleWaiters.add(done);
  });
}

function ensurePolling() {
  if (pollTimer !== undefined) return;
  pollTimer = window.setInterval(() => {
    if (!tracking.size) {
      window.clearInterval(pollTimer);
      pollTimer = undefined;
      return;
    }
    const now = Date.now();
    const quiet = [...tracking.values()].some((t) => now - Math.max(t.lastPush, t.since) > 3000);
    if (quiet) void refreshComponents();
  }, 1500);
}

function isSettled(id: ComponentId): boolean {
  const c = byId.get(id);
  if (!c) return true;
  if (c.state === "installing") return false;
  if (c.state === "missing") {
    const t = tracking.get(id);
    // right after the click the main process may not have flipped the row yet
    return !t || t.pushed || Date.now() - t.since > 4000;
  }
  return true;
}

function waitSettled(id: ComponentId): Promise<ComponentInfo | null> {
  return new Promise((resolve) => {
    const check = () => {
      if (!isSettled(id)) return;
      settleWaiters.delete(check);
      tracking.delete(id);
      resolve(byId.get(id) ?? null);
    };
    settleWaiters.add(check);
    check();
  });
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e ?? ""));

// ───────────────────────── actions ─────────────────────────

/** Install one component; resolves when it is ready, failed or cancelled. */
export async function installComponent(id: ComponentId): Promise<ComponentInfo | null> {
  startSetup();
  const b = setupBridge();
  if (!b?.components) return null;
  // decide on the main process's view of the row, not on a placeholder
  if (!loaded) await loadComponents();
  const cur = byId.get(id) ?? placeholder(id);
  if (cur.state === "installing") return waitSettled(id);
  tracking.set(id, { since: Date.now(), pushed: false, lastPush: 0 });
  // optimistic: the card reacts within a frame
  put({ ...cur, state: "installing", stage: undefined, progress: undefined, bytes: undefined, total: undefined, error: undefined, errorCode: undefined });
  emitComponents();
  ensurePolling();
  try {
    const r = await b.components.install(id);
    const c = asComponent(r);
    if (c && (c.state !== "missing" || tracking.get(id)?.pushed)) put(c);
    else if (r && typeof r === "object" && (r as { ok?: boolean }).ok === false) {
      const o = r as { error?: string; errorCode?: ComponentInfo["errorCode"] };
      put({ ...(byId.get(id) ?? cur), state: "error", error: o.error, errorCode: o.errorCode ?? "failed" });
    }
  } catch (e) {
    put({ ...(byId.get(id) ?? cur), state: "error", error: errText(e), errorCode: /network|ENOTFOUND|ECONN|ETIMEDOUT|fetch/i.test(errText(e)) ? "network" : "failed" });
  }
  emitComponents();
  return waitSettled(id);
}

/** Queue several installs (one at a time, in order). Ready and system tools are skipped. */
export async function installMany(ids: readonly ComponentId[]): Promise<void> {
  startSetup();
  if (!loaded) await loadComponents();
  // one at a time: a needed tool that is already installing is waited for, not started twice
  for (const id of ids) {
    const c = byId.get(id);
    if (!queue.includes(id) && !isUsable(c)) queue.push(id);
  }
  emitComponents();
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (queue.length) {
      const id = queue[0];
      const c = byId.get(id);
      if (c?.state === "installing") await waitSettled(id);
      else if (!isUsable(c)) await installComponent(id);
      queue = queue.filter((x) => x !== id);
      emitComponents();
    }
  } finally {
    queueRunning = false;
    emitComponents();
  }
}

/** «Установить всё нужное»: FFmpeg, speech, yt-dlp. */
export function installRecommended(): Promise<void> {
  return installMany(RECOMMENDED);
}

export async function cancelComponent(id: ComponentId): Promise<void> {
  if (queue.includes(id) && byId.get(id)?.state !== "installing") {
    queue = queue.filter((x) => x !== id);
    emitComponents();
    return;
  }
  queue = queue.filter((x) => x !== id);
  try {
    await setupBridge()?.components?.cancel(id);
  } catch {
    /* the push or the next list tells the truth */
  }
  void refreshComponents();
}

/** Delete Gargona's own copy. A refusal (an install running, a system tool) comes back as `error`. */
export async function removeComponent(id: ComponentId): Promise<{ ok: boolean; error?: string }> {
  const b = setupBridge();
  if (!b?.components) return { ok: false };
  let error: string | undefined;
  try {
    const c = asComponent(await b.components.remove(id));
    if (c?.error && (c.state === "ready" || c.state === "external" || c.state === "installing")) error = c.error;
    else if (c) put(c);
  } catch (e) {
    error = errText(e);
  }
  await refreshComponents();
  return error ? { ok: false, error } : { ok: true };
}

export function getComponents(): ComponentsSnapshot {
  return compSnap;
}

function subscribeComponents(cb: () => void): () => void {
  startSetup();
  compListeners.add(cb);
  return () => compListeners.delete(cb);
}

export function useComponents(): ComponentsSnapshot {
  return useSyncExternalStore(subscribeComponents, getComponents, getComponents);
}

export function useComponent(id: ComponentId): ComponentInfo {
  return useComponents().byId[id];
}

// ───────────────────────── updates ─────────────────────────

export async function checkUpdates(): Promise<void> {
  startSetup();
  const b = setupBridge();
  if (!b?.updates) return;
  update = { ...update, state: "checking", error: undefined };
  emitUpdate();
  try {
    const r = asUpdate(await b.updates.check());
    if (r) update = r;
    else if (update.state === "checking") update = (asUpdate(await b.updates.status()) ?? { state: "none" });
  } catch (e) {
    update = { ...update, state: "error", error: errText(e) };
  }
  emitUpdate();
}

/** Save the open project, then let the updater quit and install. */
export async function restartToUpdate(): Promise<void> {
  const b = setupBridge();
  if (!b?.updates || restarting) return;
  restarting = true;
  emitUpdate();
  await rpc("projects.saveNow");
  try {
    const r = (await b.updates.install()) as { ok?: boolean; message?: string } | undefined;
    if (r && r.ok === false) update = { ...update, state: "error", error: r.message || "" };
  } catch (e) {
    update = { ...update, state: "error", error: errText(e) };
  }
  emitUpdate();
  // if the app is still here a moment later, the hand-over did not happen
  window.setTimeout(() => {
    restarting = false;
    emitUpdate();
  }, 8000);
}

export function getUpdate(): UpdateSnapshot {
  return updSnap;
}

function subscribeUpdate(cb: () => void): () => void {
  startSetup();
  updListeners.add(cb);
  return () => updListeners.delete(cb);
}

export function useUpdate(): UpdateSnapshot {
  return useSyncExternalStore(subscribeUpdate, getUpdate, getUpdate);
}

// ───────────────────────── «Нужен FFmpeg» ─────────────────────────

export type FfmpegNeed = { reason: "import" | "export"; at: number } | null;
let need: FfmpegNeed = null;
const needListeners = new Set<() => void>();

/** Show «Нужен FFmpeg — Установить» (import or export hit a missing FFmpeg). */
export function requestFfmpeg(reason: "import" | "export"): void {
  need = { reason, at: Date.now() };
  needListeners.forEach((l) => l());
}

export function closeFfmpegRequest(): void {
  need = null;
  needListeners.forEach((l) => l());
}

export function useFfmpegRequest(): FfmpegNeed {
  return useSyncExternalStore(
    (cb) => {
      needListeners.add(cb);
      return () => needListeners.delete(cb);
    },
    () => need,
    () => need,
  );
}

/** Engine errors that mean «FFmpeg is not installed» (components.ts code or the engine's message). */
export function isFfmpegMissingError(text: string | null | undefined): boolean {
  return !!text && /ffmpeg_missing|FFmpeg\/FFprobe not found|ffmpeg(\.exe)?\W+(is )?not found|spawn\s+\S*ffmpeg\S*\s+ENOENT/i.test(text);
}
