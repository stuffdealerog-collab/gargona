// Side island state shared by MediaBin, Inspector, MotionParams, CreateGallery and CreateMenu:
//   · which tab is open (Медиа | Создать), the media view (grid | list), the media strip override;
//   · «Claude changed this field» marks (DESIGN §4.9): diffs of clips / motion params attributed to
//     Claude through the activity feed (source "claude", target clipId / mediaId), kept 30 s;
//   · media Claude brought in (the «Сгенерировано» filter and the lilac coil on tiles);
//   · media being transcribed (slit progress on the tile).
import { useSyncExternalStore } from "react";
import type { ActivityEntry, Clip, MediaItem, Project } from "../../shared/types";
import { getState, openClaudeTab, setPrefs, setState, type VoicesTab } from "../store";
import { flip, setLayout } from "./shell-layout";

type Listener = () => void;

function createSignal() {
  const ls = new Set<Listener>();
  let version = 0;
  return {
    emit() {
      version++;
      ls.forEach((l) => l());
    },
    subscribe(l: Listener) {
      ls.add(l);
      return () => ls.delete(l);
    },
    get version() {
      return version;
    },
  };
}

const ls = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode, blocked storage */
    }
  },
};

// ───────────────────────── tab, view, strip ─────────────────────────

export type SideTab = "media" | "create";
export type MediaView = "grid" | "list";

interface UiState {
  tab: SideTab;
  view: MediaView;
  /** the creator expanded the media strip while a clip is selected */
  stripOff: boolean;
  /** a media tile to scroll to and flash («Показать в медиа») */
  reveal: { id: string; nonce: number } | null;
  /** «Открыть в боковой панели»: the bin unfolds from its strip to show the gallery */
  showCreate: number;
}

let ui: UiState = {
  tab: "media",
  view: ls.get("gargona.side.view") === "list" ? "list" : "grid",
  stripOff: false,
  reveal: null,
  showCreate: 0,
};
const uiSignal = createSignal();

export function getSideUi(): UiState {
  return ui;
}

export function setSideUi(patch: Partial<UiState>) {
  ui = { ...ui, ...patch };
  if (patch.view) ls.set("gargona.side.view", patch.view);
  uiSignal.emit();
}

export function useSideUi(): UiState {
  return useSyncExternalStore(
    uiSignal.subscribe,
    () => ui,
    () => ui,
  );
}

/** Open the Создать tab of the side island (the bin's empty state). */
export function openCreateTab() {
  setSideUi({ tab: "create" });
}

const sideIsRail = () => document.querySelector(".ws-app")?.getAttribute("data-side-island") === "auto-rail";

/**
 * CreateMenu «Открыть в боковой панели»: the gallery in the side island, wherever the island is. Ревью
 * and Моушн have no media part there, so they switch to Создание; a window that keeps the island a
 * rail opens it as a drawer; a collapsed island expands; a bin folded into its strip unfolds.
 */
export function openSideCreate() {
  setSideUi({ tab: "create", stripOff: true, showCreate: ui.showCreate + 1 });
  const layout = getState().prefs.layout;
  const swap = layout === "review" || layout === "motion";
  const show = () => {
    if (sideIsRail()) setState({ drawer: "side" });
    else if (getState().prefs.sideCollapsed) flip(() => setPrefs({ sideCollapsed: false }));
  };
  if (!swap) return show();
  setLayout("create");
  // the solver decides rail or open for the new layout on the next frame
  requestAnimationFrame(() => requestAnimationFrame(show));
}

/** Event that opens the toolbar Create menu; the menu calls preventDefault() when it opened. */
export const OPEN_CREATE_EVENT = "gargona:open-create";

/** «Открыть «Создать»»: the toolbar popover where there is one, else the gallery in the side island. */
export function openCreate() {
  const e = new Event(OPEN_CREATE_EVENT, { cancelable: true });
  window.dispatchEvent(e);
  if (!e.defaultPrevented) openSideCreate();
}

/** A tab of the Claude island (Головы, Текст): a drawer when the window keeps that island a rail. */
export function showClaudeTab(tab: VoicesTab) {
  openClaudeTab(tab);
  if (tab === "transcript") setState({ transcriptNew: false });
}

/** Show a media item in the bin: Медиа tab, strip expanded, tile scrolled into view and flashed. */
export function revealMedia(id: string) {
  setSideUi({ tab: "media", stripOff: true, reveal: { id, nonce: (ui.reveal?.nonce || 0) + 1 } });
}

// ───────────────────────── Claude's changes (§4.9) ─────────────────────────

export type FieldValue = number | string | boolean;
export interface FieldChange {
  from: FieldValue;
  to: FieldValue;
  at: number;
}

/** How long the lilac dot stays after Claude changed a field. */
export const CHANGE_TTL = 30_000;
/** A project change and the activity entry that caused it arrive this close together. */
const PAIR_WINDOW = 2_000;

const changeSignal = createSignal();
/** "clip:<id>" / "media:<id>" → field → change */
const changes = new Map<string, Record<string, FieldChange>>();
/** last known flat values per target */
const snaps = new Map<string, Record<string, FieldValue>>();
/** diffs waiting for the activity entry that explains them */
const pending = new Map<string, { at: number; diff: Record<string, { from: FieldValue; to: FieldValue }> }>();
/** last Claude edit per target whose project change has not arrived yet */
const claudeAt = new Map<string, number>();
/** a project change already credited to Claude through claudeAt: its activity entry must not count twice */
const explained = new Map<string, number>();
/** commands that change clips or compositions (selection, playback and looks change nothing here) */
const EDITS = /^(timeline|motion|captions|brand|storyboard|montage)\./;

function flatClip(c: Clip): Record<string, FieldValue> {
  const f: Record<string, FieldValue> = { name: c.name, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut };
  if (c.text) {
    f.text = c.text.content;
    const st = c.text.style || ({} as Record<string, unknown>);
    for (const k of ["fontSize", "x", "y", "color", "box", "boxColor", "bold"] as const) {
      const v = (st as unknown as Record<string, unknown>)[k];
      if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") f[k] = v;
    }
  }
  for (const e of c.effects || []) for (const [k, v] of Object.entries(e.params || {})) f[`fx:${e.id}:${k}`] = v;
  return f;
}

function flatMedia(m: MediaItem): Record<string, FieldValue> | null {
  if (m.kind !== "motion" || !m.motion) return null;
  const f: Record<string, FieldValue> = { duration: m.duration };
  for (const [k, v] of Object.entries(m.motion.params || {})) f[`param:${k}`] = typeof v === "object" ? JSON.stringify(v) : (v as FieldValue);
  return f;
}

function targets(p: Project | null): Map<string, Record<string, FieldValue>> {
  const out = new Map<string, Record<string, FieldValue>>();
  if (!p) return out;
  for (const t of p.tracks) for (const c of t.clips) out.set(`clip:${c.id}`, flatClip(c));
  for (const m of p.media) {
    const f = flatMedia(m);
    if (f) out.set(`media:${m.id}`, f);
  }
  return out;
}

function record(key: string, diff: Record<string, { from: FieldValue; to: FieldValue }>, at: number) {
  const cur = { ...(changes.get(key) || {}) };
  for (const [field, d] of Object.entries(diff)) {
    const prev = cur[field];
    // a second change by Claude keeps the value from before its first one
    const from = prev && at - prev.at < CHANGE_TTL && prev.to === d.from ? prev.from : d.from;
    if (from === d.to) delete cur[field];
    else cur[field] = { from, to: d.to, at };
  }
  changes.set(key, cur);
}

let seeded = false;
let newMedia: { ids: string[]; at: number } | null = null;
let claudeImportAt = 0;

function onProject(p: Project) {
  const now = Date.now();
  if (!seeded) {
    seeded = true;
    for (const [k, f] of targets(getState().project)) snaps.set(k, f);
    for (const m of getState().project?.media || []) knownMedia.add(m.id);
  }
  let touched = false;
  const next = targets(p);
  for (const [key, f] of next) {
    const prev = snaps.get(key);
    snaps.set(key, f);
    if (!prev) continue;
    const diff: Record<string, { from: FieldValue; to: FieldValue }> = {};
    for (const [field, v] of Object.entries(f)) if (field in prev && prev[field] !== v) diff[field] = { from: prev[field], to: v };
    if (!Object.keys(diff).length) continue;
    if (now - (claudeAt.get(key) || 0) < PAIR_WINDOW) {
      // the activity arrived first: it explains this change and nothing after it
      claudeAt.delete(key);
      explained.set(key, now);
      record(key, diff, now);
      touched = true;
    } else {
      pending.set(key, { at: now, diff });
      // someone else changed a field Claude had changed: its mark no longer holds
      const cur = changes.get(key);
      if (cur)
        for (const field of Object.keys(diff))
          if (cur[field] && cur[field].to !== diff[field].to) {
            delete cur[field];
            touched = true;
          }
    }
  }
  for (const key of [...snaps.keys()]) if (!next.has(key)) snaps.delete(key);
  // media Claude brought in
  const added = p.media.filter((x) => !knownMedia.has(x.id)).map((x) => x.id);
  for (const id of added) knownMedia.add(id);
  if (added.length) {
    if (now - claudeImportAt < PAIR_WINDOW) {
      added.forEach((id) => generated.add(id));
      genSignal.emit();
    } else newMedia = { ids: added, at: now };
  }
  if (touched) changeSignal.emit();
}

/** Imports that bring generated media (URLs from generators); files Claude imports from disk stay "yours". */
const IMPORTS = new Set(["media.importUrl"]);

function onActivity(e: ActivityEntry) {
  if (e.source !== "claude" || !e.ok) {
    // the creator's own edit: the change waiting for an explanation is theirs
    for (const k of [e.target?.clipId && `clip:${e.target.clipId}`, e.target?.mediaId && `media:${e.target.mediaId}`]) if (k) pending.delete(k);
    return;
  }
  const now = Date.now();
  if (IMPORTS.has(e.method)) {
    claudeImportAt = now;
    if (newMedia && now - newMedia.at < PAIR_WINDOW) {
      newMedia.ids.forEach((id) => generated.add(id));
      newMedia = null;
      genSignal.emit();
    }
  }
  const keys = [e.target?.clipId && `clip:${e.target.clipId}`, e.target?.mediaId && `media:${e.target.mediaId}`].filter(Boolean) as string[];
  let touched = false;
  if (!EDITS.test(e.method)) return;
  for (const key of keys) {
    const p = pending.get(key);
    if (p && now - p.at < PAIR_WINDOW) {
      record(key, p.diff, now);
      pending.delete(key);
      touched = true;
    } else if (now - (explained.get(key) || 0) < PAIR_WINDOW) explained.delete(key);
    else claudeAt.set(key, now);
  }
  if (touched) changeSignal.emit();
}

if (typeof window !== "undefined" && window.gargona?.on) {
  window.gargona.on("project", onProject);
  window.gargona.on("activity", onActivity);
}

let timer = 0;
function scheduleExpiry() {
  window.clearTimeout(timer);
  const now = Date.now();
  let next = Infinity;
  for (const rec of changes.values()) for (const c of Object.values(rec)) if (now - c.at < CHANGE_TTL) next = Math.min(next, c.at + CHANGE_TTL - now);
  if (next < Infinity) timer = window.setTimeout(() => changeSignal.emit(), next + 50);
}

const EMPTY: Record<string, FieldChange> = {};

/** Fields of a clip ("clip:<id>") or motion media ("media:<id>") Claude changed in the last 30 s. */
export function useClaudeChanges(key: string | null): Record<string, FieldChange> {
  const version = useSyncExternalStore(
    changeSignal.subscribe,
    () => changeSignal.version,
    () => changeSignal.version,
  );
  void version;
  if (!key) return EMPTY;
  const rec = changes.get(key);
  if (!rec) return EMPTY;
  const now = Date.now();
  const live: Record<string, FieldChange> = {};
  for (const [f, c] of Object.entries(rec)) if (now - c.at < CHANGE_TTL) live[f] = c;
  if (Object.keys(live).length) scheduleExpiry();
  return Object.keys(live).length ? live : EMPTY;
}

/** Forget a mark (the creator reverted the field). */
export function clearClaudeChange(key: string, field: string) {
  const rec = changes.get(key);
  if (rec && rec[field]) {
    delete rec[field];
    changeSignal.emit();
  }
}

// ───────────────────────── generated media, transcription ─────────────────────────

const knownMedia = new Set<string>();
const generated = new Set<string>();
const genSignal = createSignal();
const transcribing = new Set<string>();

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/**
 * Folders the studio writes into for the open project (studio.ts assetDir): «<project>.assets/» next to
 * a saved project, «…/workspace/<project id>/» before it was saved. Only those: a folder of the
 * creator's that merely happens to be called «workspace» is not Claude's.
 */
function workspaceDirs(): { inside: string[]; prefix: string[] } {
  const p = getState().project;
  if (!p) return { inside: [], prefix: [] };
  return { inside: [`/workspace/${norm(p.id)}/`], prefix: p.path ? [`${norm(p.path).replace(/\.[^./]+$/, "")}.assets/`] : [] };
}

/** Claude made it: a motion composition, a generator result Claude fetched this session, or a file in the project workspace (where heads save). */
export function isGenerated(m: MediaItem): boolean {
  if (m.kind === "motion" || generated.has(m.id)) return true;
  const file = norm(m.path || "");
  if (!file) return false;
  const d = workspaceDirs();
  return d.inside.some((x) => file.includes(x)) || d.prefix.some((x) => file.startsWith(x));
}

export function useGeneratedVersion(): number {
  return useSyncExternalStore(
    genSignal.subscribe,
    () => genSignal.version,
    () => genSignal.version,
  );
}

export function setTranscribing(id: string, on: boolean) {
  if (on) transcribing.add(id);
  else transcribing.delete(id);
  genSignal.emit();
}

export function isTranscribing(id: string): boolean {
  return transcribing.has(id);
}
