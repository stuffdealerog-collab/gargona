// Tiny external store for the renderer. The main-process Engine is the source of truth for the
// project; this store mirrors it and holds UI-only state (layout, zoom, playhead, dialogs, prefs).
import { useSyncExternalStore } from "react";
import type { ActivityEntry, Clip, ExportJob, MediaAnalysis, Project, Track } from "../shared/types";

export interface ClientSession {
  id: string;
  name: string;
  connectedAt: number;
  lastSeen: number;
  calls: number;
  /** Calls of this client running right now. */
  busy?: number;
  /** Method of the most recent call. */
  lastMethod?: string;
}

export interface Toast {
  id: number;
  kind: "error" | "info" | "claude";
  text: string;
  undo?: boolean;
}

export type VoicesTab = "brain" | "board" | "transcript" | "heads";

/** Workspace layout presets (DESIGN §5.5): Монтаж, Создание, Ревью, Моушн. */
export type Layout = "edit" | "create" | "review" | "motion";
export const LAYOUTS: readonly Layout[] = ["edit", "create", "review", "motion"];

/** Sizes the creator dragged, per layout (px). Absent = the preset size from DESIGN §5.5. */
export interface LayoutSizes {
  claudeW?: number;
  sideW?: number;
  tlH?: number;
}

export interface HeadInfo {
  id: string;
  label: string;
  role: string;
  source: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested";
  status: string;
  tools?: string;
  how: string;
  setup?: string;
}

export interface Prefs {
  voicesW: number;
  sideW: number;
  tlH: number;
  mediaH: number; // percent
  voicesCollapsed: boolean;
  sideCollapsed: boolean;
  voicesTab: VoicesTab;
  hair: "strong" | "subtle";
  tints: "off" | "on";
  density: "s" | "m" | "l";
  theme: "dark" | "light";
  fillers: string;
  welcomed: boolean;
  /** Brain model alias or id ("" = Claude Code default). */
  model: string;
  effort: "" | "low" | "medium" | "high" | "xhigh" | "max";
  autonomy: "studio" | "full";
  /** Time display (ws/time.ts): human 0:12,3 or pro HH:MM:SS:FF. */
  timecode: "human" | "pro";
  /** Workspace layout (DESIGN §5.5): Монтаж, Создание, Ревью, Моушн. */
  layout: Layout;
  /**
   * Island sizes the creator dragged (ws/shell-layout.ts), per layout and per project: keyed by the
   * layout (the default for projects without their own) and by `${projectId}:${layout}`.
   */
  layoutSizes: Partial<Record<string, LayoutSizes>>;
  /** Layout remembered per project id (DESIGN §5.5: layouts are stored per project). */
  layoutByProject: Record<string, Layout>;
  /** «Свет в зале при просмотре»: dim the Claude and side islands while footage plays (DESIGN §5.5). */
  lightsDown: boolean;
  /** Claude's presence on the canvas (DESIGN §6, Settings › Claude). "auto" = snake, highlights under reduced motion. */
  presence: "auto" | "snake" | "cursor" | "highlights" | "off";
  presenceTempo: "calm" | "normal" | "fast";
  /** Brain mode (DESIGN §5.6): plan first, or do. */
  agentMode: "plan" | "do";
}

/** English, Russian and Uzbek fillers. Uzbek "endi" and "mana" often carry meaning: not included. */
export const DEFAULT_FILLERS = "um, uh, uhm, erm, hmm, mm, ah, er, like, эм, ээ, мм, ну, эээ, ммм, ee, eee, mmm, haligi, xullas, ya’ni, yani, anuv, anavi";
const OLD_DEFAULT_FILLERS = "um, uh, uhm, erm, hmm, mm, ah, er, like, эм, ээ, мм, ну, эээ, ммм";

export const DEFAULT_PREFS: Prefs = {
  voicesW: 420,
  sideW: 320,
  tlH: 300,
  mediaH: 45,
  voicesCollapsed: false,
  sideCollapsed: false,
  voicesTab: "brain",
  hair: "strong",
  tints: "off",
  density: "m",
  theme: "dark",
  fillers: DEFAULT_FILLERS,
  welcomed: false,
  model: "",
  effort: "",
  autonomy: "studio",
  timecode: "human",
  layout: "edit",
  layoutSizes: {},
  layoutByProject: {},
  lightsDown: true,
  presence: "auto",
  presenceTempo: "normal",
  agentMode: "do",
};

/** Settings › Внешний вид keeps «Свет в зале» in its own local key (ws/settings-sections LOCAL_KEYS). */
const LIGHTS_KEY = "gargona.lightsDown";

function loadPrefs(): Prefs {
  const p = loadStoredPrefs();
  try {
    const l = localStorage.getItem(LIGHTS_KEY);
    if (l === "0" || l === "1") p.lightsDown = l === "1";
  } catch {
    /* ignore */
  }
  return p;
}

function loadStoredPrefs(): Prefs {
  try {
    const raw = localStorage.getItem("fc.prefs");
    if (raw) {
      const p = { ...DEFAULT_PREFS, ...JSON.parse(raw) } as Prefs;
      if (!LAYOUTS.includes(p.layout)) p.layout = "edit";
      if (!p.layoutSizes || typeof p.layoutSizes !== "object") p.layoutSizes = {};
      if (!p.layoutByProject || typeof p.layoutByProject !== "object") p.layoutByProject = {};
      // Users who never edited the list get the new (Uzbek-aware) defaults.
      if (p.fillers === OLD_DEFAULT_FILLERS) p.fillers = DEFAULT_FILLERS;
      return p;
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_PREFS };
}

export interface State {
  ready: boolean;
  project: Project | null;
  analysis: Record<string, MediaAnalysis>;
  selection: string[];
  playhead: number;
  playing: boolean;
  seekNonce: number;
  pps: number;
  activity: ActivityEntry[];
  jobs: ExportJob[];
  clients: ClientSession[];
  install: { desktopConfig: string; desktopInstalled: boolean; claudeCodeInstalled: boolean; locations?: { path: string; kind: string; registered: boolean }[] } | null;
  bridge: { port: number; file: string } | null;
  toasts: Toast[];
  showExport: boolean;
  showSettings: boolean;
  showActivity: boolean;
  savedAt: number; // modifiedAt value at last save/open
  prefs: Prefs;
  selectedMedia: string | null;
  transcriptNew: boolean; // a transcript arrived while the tab was not open
  heads: HeadInfo[];
  motionProgress: { label: string; done: number; total: number } | null;
  /** Viewer is in "pin a note" mode. */
  noteMode: boolean;
  /** Text pushed into the Brain composer from elsewhere (Create menu, Board). */
  composerDraft: { text: string; nonce: number } | null;
  /** Stage mode (F / Ctrl+.): the viewer fills the window, islands slide out (DESIGN §5.5). */
  stageMode: boolean;
  /** Stage mode: the timeline peeks in from the bottom (T). */
  stagePeek: boolean;
  /** The keyboard map sheet («?»). */
  showShortcuts: boolean;
  /** A manual save is being written. */
  saving: boolean;
  /** Narrow windows: an island collapsed by the breakpoint opens as an overlay drawer (DESIGN §3.6). */
  drawer: "claude" | "side" | null;
}

let state: State = {
  ready: false,
  project: null,
  analysis: {},
  selection: [],
  playhead: 0,
  playing: false,
  seekNonce: 0,
  pps: 40,
  activity: [],
  jobs: [],
  clients: [],
  install: null,
  bridge: null,
  toasts: [],
  showExport: false,
  showSettings: false,
  showActivity: false,
  savedAt: 0,
  prefs: loadPrefs(),
  selectedMedia: null,
  transcriptNew: false,
  heads: [],
  motionProgress: null,
  noteMode: false,
  composerDraft: null,
  stageMode: false,
  stagePeek: false,
  showShortcuts: false,
  saving: false,
  drawer: null,
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

/** playback.report calls in flight: until they land, the engine's idea of play/pause is stale. */
let pendingPlayReports = 0;

function reportPlaying() {
  pendingPlayReports++;
  const done = () => {
    pendingPlayReports--;
  };
  try {
    window.gargona.rpc("playback.report", { time: state.playhead, playing: state.playing }).then(done, done);
  } catch {
    done();
  }
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>), opts: { fromEngine?: boolean } = {}) {
  const prev = state;
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  for (const l of listeners) l();
  // Tell the engine about play/pause right away (not with the next 250 ms report), so a seek from
  // Claude does not echo a stale playing flag back.
  if (!opts.fromEngine && state.playing !== prev.playing) reportPlaying();
}

export function setPrefs(patch: Partial<Prefs>) {
  const prefs = { ...state.prefs, ...patch };
  setState({ prefs });
  try {
    localStorage.setItem("fc.prefs", JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

let toastId = 1;
export function toast(text: string, kind: Toast["kind"] = "info", opts: { undo?: boolean } = {}) {
  const id = toastId++;
  setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, kind, text, undo: opts.undo }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === "error" ? 7000 : 4000);
}

export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** Dispatch a command to the engine. Errors become toasts; returns the result or undefined. */
export async function rpc<T = any>(method: string, params?: any, opts: { silent?: boolean } = {}): Promise<T | undefined> {
  const r = await window.gargona.rpc(method, params);
  if (r.error) {
    if (!opts.silent) toast(r.error, "error");
    return undefined;
  }
  return r.result as T;
}

/** Time of the last whole frame of the sequence (the end itself shows nothing). */
export function lastFrameTime(p: Project | null): number {
  const fps = p?.fps || 30;
  const dur = projectDuration(p);
  return dur > 0 ? Math.max(0, Math.ceil(dur * fps - 1e-6) - 1) / fps : 0;
}

/** Snap a time to the project's frame grid, within [0, last frame]. */
export function quantizeTime(time: number, p: Project | null = state.project): number {
  const fps = p?.fps || 30;
  const dur = projectDuration(p);
  const last = dur > 0 ? Math.max(0, Math.ceil(dur * fps - 1e-6) - 1) : Number.MAX_SAFE_INTEGER;
  const f = Math.max(0, Math.min(last, Math.round((isFinite(time) ? time : 0) * fps)));
  return f / fps;
}

/** Seek to a whole frame. */
export function seek(time: number) {
  const t = quantizeTime(time);
  setState((s) => ({ playhead: t, seekNonce: s.seekNonce + 1 }));
}

/** Move the playhead by whole frames (integer frame index, no float drift). */
export function stepFrames(n: number) {
  const fps = state.project?.fps || 30;
  const f = Math.round(state.playhead * fps);
  seek((f + n) / fps);
}

export function setPlaying(playing: boolean) {
  setState({ playing });
}

export function projectDuration(p: Project | null): number {
  if (!p) return 0;
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

export function findClip(p: Project | null, id: string): { clip: Clip; track: Track } | null {
  if (!p) return null;
  for (const t of p.tracks) {
    const c = t.clips.find((c) => c.id === id);
    if (c) return { clip: c, track: t };
  }
  return null;
}

/** HH:MM:SS:FF (hours only when needed). Counts whole frames first, so f/fps always reads as frame f. */
export function fmtTime(sec: number, fps = 30): string {
  if (!isFinite(sec)) sec = 0;
  if (!(fps > 0)) fps = 30;
  const total = Math.floor(Math.max(0, sec) * fps + 1e-4);
  const whole = Math.floor((total + 1e-6) / fps);
  const fr = total - Math.ceil(whole * fps - 1e-6);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const r = whole % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(r).padStart(2, "0");
  const ff = String(fr).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}:${ff}` : `${mm}:${ss}:${ff}`;
}

/** Split a timecode into [main, frames] for the transport display. */
export function fmtTimeParts(sec: number, fps = 30): [string, string] {
  const full = fmtTime(sec, fps);
  const i = full.lastIndexOf(":");
  return [full.slice(0, i), full.slice(i)];
}

/** M:SS.s compact. */
export function fmtShort(sec: number): string {
  const s = Math.max(0, sec || 0);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, "0")}`;
}

/** MM:SS for durations. */
export function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

let selectionTimer: number | undefined;
export function select(ids: string[], additive = false) {
  const next = additive ? Array.from(new Set([...state.selection, ...ids])) : ids;
  setState({ selection: next });
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(() => window.gargona.rpc("selection.set", { clipIds: next }), 150);
}

/** Same normalization as transcript words: lower case, letters and digits only (ya’ni = ya'ni = yani). */
export function fillerKey(w: string): string {
  return w.toLowerCase().replace(/[ʻʼ‘’`']/g, "").replace(/[^\p{L}\p{N}]/gu, "");
}

export function fillerSet(): Set<string> {
  return new Set(state.prefs.fillers.split(",").map(fillerKey).filter(Boolean));
}

/** The filler list as typed (for prompts and timeline.removeWords). */
export function fillerList(): string[] {
  return state.prefs.fillers.split(",").map((w) => w.trim()).filter(Boolean);
}

/** Wire main-process events into the store. Call once. */
export async function connect() {
  const st = await window.gargona.getState();
  setState({ ready: true, project: st.project, analysis: st.analysis, activity: st.activity, selection: st.selection, jobs: st.jobs, clients: st.clients, bridge: st.bridge, install: st.install, savedAt: st.project?.modifiedAt || 0 });
  window.gargona.on("project", (p: Project) => setState({ project: p }));
  window.gargona.on("analysis", ({ mediaId, analysis }: { mediaId: string; analysis: MediaAnalysis }) =>
    setState((s) => {
      const had = !!s.analysis[mediaId]?.transcript;
      const nowHas = !!analysis.transcript;
      return { analysis: { ...s.analysis, [mediaId]: { ...analysis } }, transcriptNew: s.transcriptNew || (!had && nowHas && s.prefs.voicesTab !== "transcript") };
    }),
  );
  window.gargona.on("activity", (e: ActivityEntry) => {
    setState((s) => ({ activity: [...s.activity.slice(-300), e] }));
    if (e.method === "project.save" && e.ok) setState((s) => ({ savedAt: s.project?.modifiedAt || Date.now() }));
    if ((e.method === "project.open" || e.method === "projects.create") && e.ok) setState((s) => ({ savedAt: s.project?.modifiedAt || Date.now() }));
  });
  window.gargona.on("playback", (pb: { time: number; playing?: boolean; seek?: boolean; play?: boolean }) => {
    setState(
      (s) => {
        const patch: Partial<State> = {};
        if (pb.seek) {
          patch.playhead = quantizeTime(pb.time, s.project);
          patch.seekNonce = s.seekNonce + 1;
        }
        // An explicit playback.play / playback.pause (`play: true` from the engine) always applies.
        // A plain seek only echoes the engine's last known play state: while our own play/pause report is
        // still in flight that echo is stale and must not flip the user's play/pause.
        if (typeof pb.playing === "boolean" && (pb.play === true || !(pb.seek && pendingPlayReports > 0))) patch.playing = pb.playing;
        return patch;
      },
      { fromEngine: true },
    );
  });
  window.gargona.on("export", (j: ExportJob) =>
    setState((s) => {
      const jobs = s.jobs.some((x) => x.id === j.id) ? s.jobs.map((x) => (x.id === j.id ? j : x)) : [...s.jobs, j];
      return { jobs };
    }),
  );
  window.gargona.on("selection", (sel: string[]) => setState({ selection: sel }));
  // Autosave (engine/projects.ts) writes the file a few seconds after an edit: the toolbar shows «Сохранено».
  window.gargona.on("saved", (sv: { path?: string; modifiedAt?: number }) => setState((s) => ({ savedAt: sv?.modifiedAt || s.project?.modifiedAt || Date.now(), saving: false })));
  window.gargona.on("clients", (clients: ClientSession[]) => setState({ clients }));
  window.gargona.on("warn", (w: string) => toast(w, "error"));
  window.gargona.on("heads", (heads: HeadInfo[]) => setState({ heads }));
  let motionTimer: number | undefined;
  window.gargona.on("motion-progress", (p: { label: string; done: number; total: number }) => {
    setState({ motionProgress: p });
    window.clearTimeout(motionTimer);
    if (p.done >= p.total) motionTimer = window.setTimeout(() => setState({ motionProgress: null }), 1200);
  });
  rpc<HeadInfo[]>("heads.get", {}, { silent: true }).then((heads) => heads && setState({ heads }));
}

/**
 * Show a tab of the Claude island. When a narrow window collapsed the island to a rail (DESIGN §3.6),
 * it opens as a drawer instead of fighting the breakpoint.
 */
export function openClaudeTab(tab: VoicesTab) {
  const narrow = typeof document !== "undefined" && document.querySelector(".app")?.getAttribute("data-claude-island") === "auto-rail";
  setPrefs({ voicesTab: tab, ...(narrow ? {} : { voicesCollapsed: false }) });
  if (narrow) setState({ drawer: "claude" });
}

/** «Свет в зале при просмотре» on/off, shared with Settings (its local key and same-window event). */
export function setLightsDown(on: boolean) {
  setPrefs({ lightsDown: on });
  try {
    localStorage.setItem(LIGHTS_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent("gargona:local-pref", { detail: { key: LIGHTS_KEY, value: on ? "1" : "0", from: "shell" } }));
}

if (typeof window !== "undefined") {
  window.addEventListener("gargona:local-pref", (e: Event) => {
    const d = (e as CustomEvent<{ key?: string; value?: string; from?: string }>).detail;
    if (d?.key === LIGHTS_KEY && d.from !== "shell" && (d.value === "0" || d.value === "1")) setPrefs({ lightsDown: d.value === "1" });
  });
}

/** Put text into the Brain composer (and open it). */
export function draftToBrain(text: string) {
  openClaudeTab("brain");
  setState((s) => ({ composerDraft: { text, nonce: (s.composerDraft?.nonce || 0) + 1 } }));
}
