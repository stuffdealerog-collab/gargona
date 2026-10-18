// Renderer-side state for the in-app Brain (Claude Code CLI). Pure logic, no UI.
//
// Threads are per project: the main process keeps them on disk and returns recent turns tagged with
// their projectId; this module shows the open project's thread and follows project switches. Every
// message carries an <editor_context> block (project, playhead, selection, tab) that Claude sees but
// the thread does not show; its private keys (`_thread`, `_from`, `_roots`) tell the main process to
// start a new thread, to move the conversation along with a project Claude opened, and which folders
// Studio may read.
//
// Project switches during a turn: when Claude itself opened or created the project (its project_open /
// project_new call is running), the conversation follows it. When the creator (or another client)
// switches, the new project's own thread is shown and the running turn keeps going in its project.
import { useSyncExternalStore } from "react";
import { toast as gToast } from "../renderer-next";
import { findClip, fmtTime, getState as getStore, projectDuration, rpc, setPrefs, setState as setStore } from "./store";
import { bm } from "./ws/brain.messages";
import { busyKindOf, headLabel as stepHeadLabel, stepLabel } from "./ws/brain-steps";
import { silenceMinSeconds } from "./ws/local-prefs";

export type ToolStatus = "running" | "done" | "error" | "denied" | "stopped";
export type ErrorKind = "auth" | "too_long" | "rate_limit" | "overloaded" | "network" | "cli" | "busy" | "other";

export interface ToolItem {
  type: "tool";
  id: string;
  name: string;
  input: any;
  status: ToolStatus;
  result?: string;
  startedAt?: number;
  endedAt?: number;
  images?: string[];
  /** Why a call was not allowed. */
  note?: string;
  /** A ready-made label (actions another client logged, shown as steps). */
  label?: string;
}
export interface TextItem {
  type: "text";
  text: string;
  streaming?: boolean;
}
export type TurnItem = ToolItem | TextItem;

export interface TurnUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface BrainMessage {
  id: string;
  role: "user" | "assistant";
  at: number;
  text?: string; // user
  items: TurnItem[]; // assistant
  turnId?: string;
  error?: string;
  errorKind?: ErrorKind;
  /** Raw error text (for Copy error). */
  detail?: string;
  auth?: boolean; // failed because Claude Code needs sign-in
  done?: boolean;
  stopped?: boolean;
  /** The creator's words of a failed or stopped turn, for Retry. */
  retryPrompt?: string;
  endedAt?: number;
  costUsd?: number;
  durationMs?: number;
  model?: string;
  usage?: TurnUsage;
  summary?: string;
  /** User message: still being handed to Claude / could not be sent. */
  pending?: boolean;
  failed?: boolean;
  /** User message sent in «План» mode (Claude proposes steps and changes nothing yet). */
  plan?: boolean;
  /** User message: attached files and the skill, shown above the bubble (this session only). */
  chips?: string[];
  /**
   * A message Gargona sent the brain itself (an `auto: true` turn: the Fast correction turn), not the
   * creator: shown as Gargona's message, never recalled with ↑, never in «История», never retried.
   */
  auto?: boolean;
}

export interface ModelInfo {
  value: string;
  label: string;
  description?: string;
  resolved?: string;
  effort: boolean;
  effortLevels: string[];
}

export interface QueuedMessage {
  id: string;
  text: string;
  context?: string;
  plan?: boolean;
  extra?: Record<string, any>;
  chips?: string[];
}

/** What an approval card asks about (main/command-guard.ts AskKind). */
export type AskKind = "outside" | "network" | "install" | "spend" | "process" | "opaque" | "script" | "overwrite" | "head" | "final";

/**
 * A question Claude's call waits on (main/brain.ts ApprovalRequest): the card offers «yes for this
 * conversation» (remember "conversation"), «yes, and N more calls this turn» (spending, "turn") or
 * only «allow once» ("never": what would run cannot be read).
 */
export interface ApprovalRequest {
  id: string;
  turnId: string;
  projectId: string;
  tool: string;
  input: any;
  kind: AskKind;
  title: string;
  detail?: string;
  price?: string;
  remember: "conversation" | "turn" | "never";
  rememberCalls?: number;
  at: number;
}

/** Spending the creator allowed for the running turn: `left` more calls of that head. */
export interface SpendGrant {
  turnId: string;
  key: string;
  left: number;
}

export interface RateLimit {
  status: string;
  type?: string;
  utilization?: number;
  resetsAt?: number;
  fiveHour?: number;
  sevenDay?: number;
}

export interface BrainState {
  messages: BrainMessage[];
  running: boolean;
  /** Human status line ("Thinking…", "Writing…"). */
  status: string;
  phase: string;
  cliPath: string | null;
  cliVersion: string | null;
  authError: string | null;
  loggedIn: boolean | null;
  signingIn: boolean;
  sessionId: string | null;
  /** Most recent running tool (the ink layer follows it). Null when no tool runs. */
  lastTool: { id: string; name: string; input: any; at: number } | null;
  runningTools: { id: string; name: string; input: any; at: number }[];
  models: ModelInfo[];
  warm: boolean;
  /** Project whose thread is shown. */
  projectId: string | null;
  queue: QueuedMessage[];
  sending: boolean;
  rateLimit: RateLimit | null;
  /** Text for the screen-reader live region (one line per finished turn). */
  announce: string;
  /** When the thread was last cleared (desktop turns before it are hidden). */
  resetAt: number;
  turnId: string | null;
  /** The main process answered a status request at least once (cliPath is known). */
  checked: boolean;
  /** The creator's brain mode as the main process last said it (status().mode); null before it answers. */
  mode: "auto" | "claude" | "cloud" | null;
  /** Questions waiting for the creator (approval cards), oldest first. */
  approvals: ApprovalRequest[];
  /** Spending allowed for the running turn (from the main process's status). */
  spendGrants: SpendGrant[];
}

let state: BrainState = {
  messages: [],
  running: false,
  status: "",
  phase: "",
  cliPath: null,
  cliVersion: null,
  authError: null,
  loggedIn: null,
  signingIn: false,
  sessionId: null,
  lastTool: null,
  runningTools: [],
  models: [],
  warm: false,
  projectId: null,
  queue: [],
  sending: false,
  rateLimit: null,
  announce: "",
  resetAt: 0,
  turnId: null,
  checked: false,
  mode: null,
  approvals: [],
  spendGrants: [],
};
const listeners = new Set<() => void>();
function set(patch: Partial<BrainState> | ((s: BrainState) => Partial<BrainState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useBrain<T>(sel: (s: BrainState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}
export const getBrain = () => state;

let seq = 1;
const nid = () => `b${seq++}`;

// ------------------------------------------------------------------ new-thread marks (per project)

const NEW_KEY = "gargona.brain.newThread";
function newMarks(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(NEW_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
function setNewMark(projectId: string, at: number | null) {
  try {
    const m = newMarks();
    if (at === null) delete m[projectId];
    else m[projectId] = at;
    localStorage.setItem(NEW_KEY, JSON.stringify(m));
  } catch {
    /* storage unavailable: the thread just is not hidden after a reload */
  }
}

// ------------------------------------------------------------------ studio instructions (§5.6 ⋯ menu)

/** Persistent preferences sent with every request (Settings › Claude edits the same key). */
export const STUDIO_INSTRUCTIONS_KEY = "gargona.studioInstructions";
export const STUDIO_INSTRUCTIONS_MAX = 2000;
const instructionListeners = new Set<() => void>();

export function getStudioInstructions(): string {
  try {
    return (localStorage.getItem(STUDIO_INSTRUCTIONS_KEY) || "").slice(0, STUDIO_INSTRUCTIONS_MAX);
  } catch {
    return "";
  }
}

export function setStudioInstructions(text: string) {
  const v = text.replace(/\s+$/, "").slice(0, STUDIO_INSTRUCTIONS_MAX);
  try {
    if (v.trim()) localStorage.setItem(STUDIO_INSTRUCTIONS_KEY, v);
    else localStorage.removeItem(STUDIO_INSTRUCTIONS_KEY);
  } catch {
    /* storage unavailable: kept for this session only through the listeners */
  }
  instructionListeners.forEach((l) => l());
}

function subscribeInstructions(l: () => void) {
  instructionListeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === STUDIO_INSTRUCTIONS_KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    instructionListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useStudioInstructions(): string {
  return useSyncExternalStore(subscribeInstructions, getStudioInstructions, getStudioInstructions);
}

// ------------------------------------------------------------------ «План» mode (§5.6)

/**
 * Prefix of a message sent in «План» mode: Claude proposes numbered steps and changes nothing until
 * the creator says «Запускай». The thread never shows it (stripPlanPrefix).
 */
export const PLAN_PREFIX =
  "[Plan mode] Do not change the project, media or files yet: looking and reading are fine. Reply with a short numbered plan (one line per step: what you will change and why), then wait until I say «Запускай» / “Go ahead”.\n\n";
/** The prefix above, and the Russian one the Home screen used before. */
const PLAN_RE = /^(?:\[Plan mode\][^\n]*|Режим «План»:[^\n]*)\n\n/;

/** The creator's words without a plan prefix, and whether it was there. */
export function stripPlanPrefix(text: string): { text: string; plan: boolean } {
  const m = text.match(PLAN_RE);
  return m ? { text: text.slice(m[0].length), plan: true } : { text, plan: false };
}

// ------------------------------------------------------------------ status copy

const PHASE_TEXT: Record<string, string> = {
  starting: "Starting Claude…",
  thinking: "Thinking…",
  writing: "Writing…",
  compacting: "Condensing the conversation…",
  stopping: "Stopping…",
  finishing: "Wrapping up…",
  tool: "Working…",
  waiting: "Waiting for your answer…",
};

function phaseText(phase: string, raw?: string): string {
  if (raw && raw.length > 24 && /\s/.test(raw)) return raw; // a sentence from the main process
  return PHASE_TEXT[phase] || "Working…";
}

// ------------------------------------------------------------------ events from the main process

function updateAssistant(turnId: string, fn: (m: BrainMessage) => BrainMessage) {
  set((s) => ({ messages: s.messages.map((m) => (m.role === "assistant" && m.turnId === turnId ? fn(m) : m)) }));
}

/** Text deltas arrive per token: apply them once per frame. */
let pendingDeltas: { turnId: string; text: string } | null = null;
let deltaFrame = 0;
function flushDeltas() {
  deltaFrame = 0;
  const d = pendingDeltas;
  pendingDeltas = null;
  if (!d) return;
  updateAssistant(d.turnId, (m) => {
    const items = [...m.items];
    const last = items[items.length - 1];
    if (last && last.type === "text" && last.streaming) items[items.length - 1] = { ...last, text: last.text + d.text };
    else items.push({ type: "text", text: d.text, streaming: true });
    return { ...m, items };
  });
}
function queueDelta(turnId: string, text: string) {
  if (pendingDeltas && pendingDeltas.turnId !== turnId) flushDeltas();
  pendingDeltas = pendingDeltas ? { turnId, text: pendingDeltas.text + text } : { turnId, text };
  if (!deltaFrame) deltaFrame = requestAnimationFrame(flushDeltas);
}

/** Project of the running turn (its thread on disk). */
let turnProjectId: string | null = null;
/** Claude switched from this project during a turn: the next message moves the conversation along. */
let movedFrom: string | null = null;
let stopFallback: number | undefined;
/** Project whose thread the panel shows (differs from the open project while Claude's switch is pending). */
let shownSource: string | null = null;
/** When Claude's last project_open / project_new call of the running turn started or ended. */
let projectToolAt = 0;
const PROJECT_TOOL = /^mcp__gargona__project_(open|new)$/;

/** True when the running turn is opening or creating a project right now (the switch is Claude's). */
function claudeSwitchingProject(): boolean {
  if (!state.running) return false;
  if (state.runningTools.some((t) => PROJECT_TOOL.test(t.name))) return true;
  return Date.now() - projectToolAt < 4000;
}

function closeTools(items: TurnItem[], status: ToolStatus, at: number): TurnItem[] {
  return items.map((i) => (i.type === "tool" && i.status === "running" ? { ...i, status, endedAt: i.endedAt || at } : i.type === "text" && i.streaming ? { ...i, streaming: false } : i));
}

/** One line for screen readers per finished turn (never every token). */
function announceDone(e: any, tools: number): string {
  if (e.stopped) return bm.t("ann.stopped");
  if (!e.ok) return bm.t("ann.failed", { text: String(e.error || "error").replace(/\.$/, "") });
  const base = e.summary ? bm.t("ann.doneSummary", { text: String(e.summary).replace(/\.$/, "") }) : bm.t("ann.done");
  return tools ? `${base} (${bm.t("steps.count", { n: tools })}).` : `${base}.`;
}

export function handleBrainEvent(e: any) {
  switch (e.kind) {
    case "start": {
      turnProjectId = e.projectId || state.projectId;
      projectToolAt = 0;
      set((s) => {
        const exists = s.messages.some((m) => m.role === "assistant" && m.turnId === e.turnId);
        // A turn of another project (the creator switched while it was being sent) is not shown here.
        const here = !e.projectId || !s.projectId || e.projectId === s.projectId || e.projectId === shownSource;
        // A turn Gargona started itself (auto): its words show as Gargona's message above Claude's answer.
        const autoMsg: BrainMessage[] =
          e.auto && typeof e.prompt === "string" && e.prompt.trim() && !exists && here && !s.messages.some((m) => m.role === "user" && m.auto && m.turnId === e.turnId)
            ? [{ id: nid(), role: "user", auto: true, at: e.at || Date.now(), text: e.prompt.trim(), items: [], done: true, turnId: e.turnId }]
            : [];
        return {
          running: true,
          turnId: e.turnId,
          phase: e.warm ? "thinking" : "starting",
          status: phaseText(e.warm ? "thinking" : "starting"),
          sessionId: e.sessionId,
          lastTool: null,
          runningTools: [],
          messages: exists || !here ? s.messages : [...s.messages, ...autoMsg, { id: nid(), role: "assistant", at: e.at || Date.now(), items: [], turnId: e.turnId }],
        };
      });
      break;
    }
    case "status":
      if (e.turnId && e.turnId !== state.turnId) break;
      if (e.phase === "tool") break; // the running tool names the activity
      set({ phase: e.phase || "thinking", status: phaseText(e.phase || "thinking", e.text) });
      break;
    case "text":
      queueDelta(e.turnId, e.delta);
      if (state.phase !== "writing") set({ phase: "writing", status: phaseText("writing") });
      break;
    case "text_final":
      flushDeltas();
      updateAssistant(e.turnId, (m) => {
        const items = [...m.items];
        // Replace the streamed block (if any) with the final text; otherwise append.
        const idx = items.map((i) => i.type === "text" && i.streaming).lastIndexOf(true);
        if (idx >= 0) items[idx] = { type: "text", text: e.text };
        else if (!items.some((i) => i.type === "text" && i.text === e.text)) items.push({ type: "text", text: e.text });
        return { ...m, items };
      });
      break;
    case "tool": {
      flushDeltas();
      if (PROJECT_TOOL.test(e.name || "")) projectToolAt = Date.now();
      updateAssistant(e.turnId, (m) => {
        // Close any streaming text block before a tool call
        const items = m.items.map((it) => (it.type === "text" && it.streaming ? { ...it, streaming: false } : it));
        const idx = items.findIndex((i) => i.type === "tool" && i.id === e.id);
        const tool: ToolItem = { type: "tool", id: e.id, name: e.name, input: e.input, status: e.status, result: e.result, startedAt: e.startedAt, endedAt: e.endedAt, images: e.images, note: e.note };
        if (idx >= 0) items[idx] = { ...(items[idx] as ToolItem), ...Object.fromEntries(Object.entries(tool).filter(([, v]) => v !== undefined)) } as ToolItem;
        else items.push(tool);
        return { ...m, items };
      });
      set((s) => {
        const others = s.runningTools.filter((t) => t.id !== e.id);
        const runningTools = e.status === "running" ? [...others, { id: e.id, name: e.name, input: e.input, at: e.startedAt || Date.now() }] : others;
        const lastTool = e.status === "running" ? runningTools[runningTools.length - 1] : s.lastTool && s.lastTool.id === e.id ? runningTools[runningTools.length - 1] || null : s.lastTool;
        return { runningTools, lastTool, phase: runningTools.length ? "tool" : s.phase === "tool" ? "thinking" : s.phase, status: runningTools.length ? s.status : s.phase === "tool" ? phaseText("thinking") : s.status };
      });
      // A call covered by a spending grant used one of its calls.
      if (e.status === "running" && state.spendGrants.some((g) => String(e.name || "").startsWith(g.key.replace(/^spend:/, "")))) refreshGrants();
      break;
    }
    case "done": {
      flushDeltas();
      window.clearTimeout(stopFallback);
      const at = e.endedAt || Date.now();
      updateAssistant(e.turnId, (m) => {
        let items: TurnItem[] = closeTools(m.items, e.stopped ? "stopped" : "error", at);
        // Successful turns may end without a separate text block; failures are shown once via `error`.
        if (e.ok && !e.stopped && !items.some((i) => i.type === "text") && e.text) items = [...items, { type: "text", text: String(e.text) }];
        const auth = m.auth || e.errorKind === "auth";
        return { ...m, at: e.at || m.at, items, done: true, stopped: !!e.stopped, auth, error: e.ok || e.stopped ? undefined : auth ? undefined : e.error || m.error, errorKind: e.errorKind, detail: e.detail, retryPrompt: e.retryPrompt, endedAt: at, costUsd: e.costUsd, durationMs: e.durationMs, model: e.model, usage: e.usage, summary: e.summary };
      });
      const tools = state.messages.find((m) => m.turnId === e.turnId)?.items.filter((i) => i.type === "tool").length || 0;
      // Questions and spending grants live as long as their turn.
      set((s) => ({ running: false, turnId: null, status: "", phase: "", lastTool: null, runningTools: [], announce: announceDone(e, tools), approvals: s.approvals.filter((a) => a.turnId !== e.turnId), spendGrants: s.spendGrants.filter((g) => g.turnId !== e.turnId) }));
      // Messages typed while Claude worked go out now, one at a time.
      if (state.queue.length && !e.stopped && e.errorKind !== "auth") {
        const [next, ...rest] = state.queue;
        set({ queue: rest });
        setTimeout(() => void brainSend(next.text, { context: next.context, plan: next.plan, extra: next.extra, chips: next.chips }), 150);
      }
      break;
    }
    case "error":
      if (e.turnId) updateAssistant(e.turnId, (m) => (e.authRequired ? { ...m, auth: true } : { ...m, error: e.message, errorKind: e.errorKind }));
      else set((s) => ({ messages: [...s.messages, { id: nid(), role: "assistant", at: Date.now(), items: [], done: true, error: e.message, errorKind: e.errorKind }] }));
      if (e.authRequired) set({ authError: e.message });
      break;
    case "approval":
      // Claude's call waits for the creator: the card shows in the thread until it is answered.
      if (e.request?.id) set((s) => ({ approvals: [...s.approvals.filter((a) => a.id !== e.request.id), e.request] }));
      break;
    case "approval_done":
      set((s) => ({ approvals: s.approvals.filter((a) => a.id !== e.id) }));
      // A «yes» to spending leaves a few calls for the rest of the turn (status().spendGrants).
      if (e.allow) refreshGrants();
      break;
    case "info":
      applyStatus(e.status);
      break;
  }
}

/** Spending grants change with each «yes» and each paid call: read them again (one request at a time). */
let grantsTimer = 0;
function refreshGrants() {
  window.clearTimeout(grantsTimer);
  grantsTimer = window.setTimeout(async () => {
    const st: any = await window.gargona.brain.status().catch(() => null);
    if (st && Array.isArray(st.spendGrants)) set({ spendGrants: st.spendGrants });
  }, 250);
}

/**
 * The creator's answer to an approval card: allow once, allow and remember (for the conversation, or
 * for a few more calls this turn when spending), or no. The card leaves at once; when the question is
 * already gone (it timed out or its turn ended) the creator is told.
 */
export async function brainAnswerApproval(id: string, allow: boolean, remember = false): Promise<{ ok: boolean; message?: string }> {
  set((s) => ({ approvals: s.approvals.filter((a) => a.id !== id) }));
  let r: { ok: boolean; message?: string };
  try {
    r = await window.gargona.brain.answerApproval(id, { allow, remember });
  } catch (e: any) {
    r = { ok: false, message: String(e?.message || e) };
  }
  if (!r?.ok) gToast({ text: bm.t("approve.gone"), tone: "warn" });
  else if (allow && remember) refreshGrants();
  return r || { ok: false };
}

let headsAt = 0;
function applyStatus(st: any) {
  if (!st) return;
  const wasOut = state.loggedIn === false;
  set({
    cliPath: st.cliPath ?? state.cliPath,
    cliVersion: st.cliVersion ?? state.cliVersion,
    authError: st.loggedIn === true ? null : st.authError ?? state.authError,
    loggedIn: st.loggedIn ?? state.loggedIn,
    signingIn: !!st.signingIn,
    models: Array.isArray(st.models) && st.models.length ? st.models : state.models,
    warm: !!st.warm,
    rateLimit: st.rateLimit ?? state.rateLimit,
    checked: true,
    // every brain.setMode emits a status (main/brain.ts emitInfo): the choice follows it, never a stale flag
    mode: st.mode === "auto" || st.mode === "claude" || st.mode === "cloud" ? st.mode : state.mode,
    approvals: Array.isArray(st.approvals) ? st.approvals : state.approvals,
    spendGrants: Array.isArray(st.spendGrants) ? st.spendGrants : state.spendGrants,
  });
  if (wasOut && st.loggedIn === true) set({ announce: bm.t("ann.signedIn") });
  // Live MCP statuses come with each session start: refresh the Heads tab now and then.
  if (Date.now() - headsAt > 15000) {
    headsAt = Date.now();
    rpc<any[]>("heads.get", {}, { silent: true }).then((heads) => heads && setStore({ heads }));
  }
}

// ------------------------------------------------------------------ editor context

/** What Claude should know about the editor right now (it never shows in the thread). */
export function editorContext(extra?: string, opts: { selection?: boolean; playhead?: boolean } = {}): Record<string, any> {
  const s = getStore();
  const p = s.project;
  const fps = p?.fps || 30;
  const ctx: Record<string, any> = {};
  if (p) ctx.project = { id: p.id, name: p.name, fps, size: `${p.width}x${p.height}`, duration: Number(projectDuration(p).toFixed(2)), clips: p.tracks.reduce((n, t) => n + t.clips.length, 0), media: p.media.length };
  // «Быстрый | Про» (E10.1): the main process wraps a Fast project's message into the Fast task, and tells
  // the first Pro message after «Открыть в Про» which draft was chosen (src/main/brain.ts fastModeOf).
  if (p) ctx.projectMode = p.mode === "fast" ? "fast" : "pro";
  if (p?.mode !== "fast" && p?.fast?.chosen) {
    const chosen = p.fast.drafts.find((d) => d.id === p.fast!.chosen)?.label;
    if (chosen) ctx.fast = { chosen };
  }
  if (opts.playhead !== false) ctx.playhead = { seconds: Number(s.playhead.toFixed(2)), timecode: fmtTime(s.playhead, fps) };
  if (opts.selection !== false && s.selection.length) {
    ctx.selection = s.selection.slice(0, 12).map((id) => {
      const f = findClip(p, id);
      return f ? { id, name: f.clip.name, track: f.track.name, start: Number(f.clip.start.toFixed(2)), end: Number((f.clip.start + f.clip.duration).toFixed(2)) } : { id };
    });
  }
  ctx.tab = s.prefs.voicesTab;
  const open = (p?.notes || []).filter((n) => n && n.status === "open").length;
  if (open) ctx.openNotes = open;
  if (extra && extra.trim()) ctx.note = extra.trim();
  const instructions = getStudioInstructions().trim();
  if (instructions) ctx.studioInstructions = instructions;
  // Settings › Монтаж › «Длина паузы для вырезания»: what timeline_auto_cut_silence should take as
  // minDuration (only when the creator changed it from the engine's 0.6 s). The reply format the
  // panel reads (✓ / ~ / ✕, answer options) is in the main process's system prompt.
  const pause = silenceMinSeconds();
  if (Math.abs(pause - 0.6) > 1e-6) ctx.pauseCutMinSeconds = pause;
  return ctx;
}

/** Status of the Brain in one word (header, toolbar pill, agent bar). */
export type BrainStatusKind = "offline" | "ready" | "starting" | "thinking" | "writing" | "editing" | "looking" | "listening" | "reading" | "creating" | "stopping" | "waiting";

export function brainStatusKind(s: BrainState = state): BrainStatusKind {
  if (s.running) {
    if (s.phase === "stopping") return "stopping";
    if (s.phase === "starting") return "starting";
    if (s.approvals.some((a) => a.turnId === s.turnId)) return "waiting";
    const last = s.runningTools[s.runningTools.length - 1];
    if (last) return busyKindOf(last);
    return s.phase === "writing" ? "writing" : "thinking";
  }
  if (s.checked && !s.cliPath) return "offline";
  if (s.loggedIn === false || s.authError) return "waiting";
  return "ready";
}

// ------------------------------------------------------------------ actions

export interface SendOptions {
  model?: string;
  effort?: string;
  autonomy?: string;
  /** The creator's own Claude skills and plugins (composer › «Мои навыки и плагины Claude»). */
  skills?: boolean;
  /** Extra context for Claude (not shown in the thread). */
  context?: string;
  /** Leave the selection or playhead out of the context. */
  include?: { selection?: boolean; playhead?: boolean };
  /** «План» mode for this message (default: the creator's mode, or a plan prefix in the text). */
  plan?: boolean;
  /** More keys for the editor context (attachments, mentions, a skill to follow). */
  extra?: Record<string, any>;
  /** Labels shown above the creator's bubble (attached files, skill), this session only. */
  chips?: string[];
}

/**
 * Folders and files of the open project that Studio may read: the project's folder and its .assets
 * folder, and every media and reference file with its folder. The main process drops folders that are
 * too broad (a whole drive, the user profile) and keeps the single files.
 */
function projectRoots(): string[] {
  const p = getStore().project;
  if (!p) return [];
  const dirs = new Set<string>();
  const files = new Set<string>();
  const add = (f?: string) => {
    if (!f || typeof f !== "string" || !/^([A-Za-z]:[\\/]|\/|\\\\)/.test(f)) return;
    files.add(f);
    const d = f.replace(/[\\/][^\\/]*$/, "");
    if (d && d !== f) dirs.add(d);
  };
  if (p.path) {
    add(p.path);
    dirs.add(`${p.path.replace(/\.[^.\\/]*$/, "")}.assets`);
  }
  for (const m of p.media || []) add(m.path);
  for (const r of p.references || []) add(r.path);
  return [...dirs, ...files].slice(0, 64);
}

/** Send a message (or queue it while Claude works). Context goes to Claude but is not shown. */
export async function brainSend(prompt: string, opts: SendOptions = {}): Promise<{ ok: boolean; message?: string; queued?: boolean; errorKind?: ErrorKind }> {
  const stripped = stripPlanPrefix(prompt.trim());
  const p = stripped.text.trim();
  if (!p) return { ok: false };
  const store = getStore();
  const prefs = store.prefs;
  const plan = opts.plan ?? (stripped.plan || prefs.agentMode === "plan");
  if (state.running) {
    set((s) => ({ queue: [...s.queue, { id: nid(), text: p, context: opts.context, plan, extra: opts.extra, chips: opts.chips }] }));
    return { ok: true, queued: true };
  }
  if (state.sending) return { ok: false, message: "Already sending." };
  const projectId = store.project?.id || state.projectId || "default";
  if (!state.projectId) set({ projectId });
  const ctx = editorContext(opts.context, opts.include);
  if (opts.extra) for (const [k, v] of Object.entries(opts.extra)) if (v !== undefined && !k.startsWith("_")) ctx[k] = v;
  if (plan) ctx.mode = "plan";
  const mark = newMarks()[projectId];
  if (mark) {
    ctx._thread = "new";
    ctx._resetAt = mark;
  }
  const from = movedFrom && movedFrom !== projectId ? movedFrom : null;
  if (from) ctx._from = from;
  const roots = projectRoots();
  if (roots.length) ctx._roots = roots;
  const userMsg: BrainMessage = { id: nid(), role: "user", at: Date.now(), text: p, items: [], pending: true, plan: plan || undefined, chips: opts.chips?.length ? opts.chips : undefined };
  set((s) => ({ sending: true, messages: [...s.messages, userMsg] }));
  let r: { ok: boolean; message?: string; turnId?: string; errorKind?: ErrorKind; moved?: boolean };
  try {
    // "<" is escaped inside the block, so nothing in it can look like the block's own tags.
    const outgoing = `${plan ? PLAN_PREFIX : ""}${p}\n\n<editor_context>${JSON.stringify(ctx).replace(/</g, "\\u003c")}</editor_context>`;
    const how = { model: opts.model ?? prefs.model ?? "", effort: opts.effort ?? prefs.effort ?? "", autonomy: opts.autonomy ?? prefs.autonomy ?? "studio", skills: opts.skills ?? prefs.claudeSkills === true };
    r = interceptSend ? await interceptSend(outgoing, how) : await window.gargona.brain.send(outgoing, how);
  } catch (e: any) {
    r = { ok: false, message: String(e?.message || e) };
  }
  if (!r || typeof r !== "object") r = { ok: false, message: "Could not reach the Brain." };
  if (r.ok) {
    if (mark) setNewMark(projectId, null);
    movedFrom = null;
    set((s) => ({ sending: false, messages: s.messages.map((m) => (m.id === userMsg.id ? { ...m, pending: false, turnId: r.turnId } : m)) }));
    if (from && r.moved === false && state.projectId === projectId) {
      // This project has a conversation of its own: it continues there (nothing was archived).
      gToast({ text: bm.t("moved"), tone: "agent" });
      void loadThread(projectId);
    }
  } else {
    const auth = r.errorKind === "auth";
    set((s) => ({ sending: false, authError: auth ? r.message || "Sign in to Claude to continue." : s.authError, messages: s.messages.map((m) => (m.id === userMsg.id ? { ...m, pending: false, failed: true, error: r.message || "Could not send.", errorKind: r.errorKind } : m)) }));
  }
  return r;
}

/** Tests only (window.__gargonaBrain.intercept): see what would be sent, without sending it. */
let interceptSend: ((text: string, how: { model: string; effort: string; autonomy: string; skills: boolean }) => Promise<any>) | null = null;

/** Send a failed or stopped request again. */
export function brainRetry(m: BrainMessage) {
  const text = m.role === "user" ? m.text : m.retryPrompt;
  if (!text) return;
  if (m.role === "user" && m.failed) set((s) => ({ messages: s.messages.filter((x) => x.id !== m.id) }));
  // A retried request keeps its own mode (the prefix in retryPrompt, or the user message's flag).
  const stripped = stripPlanPrefix(text);
  return brainSend(stripped.text, { plan: m.role === "user" ? !!m.plan : stripped.plan });
}

/** «Запустить» on a plan card: switch to «Делать» and tell Claude to go ahead. */
export function brainRunPlan() {
  setPrefs({ agentMode: "do" });
  return brainSend(bm.t("plan.go"), { plan: false });
}

export function brainUnqueue(id: string) {
  set((s) => ({ queue: s.queue.filter((q) => q.id !== id) }));
}

export async function brainStop() {
  if (!state.running) return;
  set({ phase: "stopping", status: phaseText("stopping"), queue: [] });
  const turnId = state.turnId;
  await window.gargona.brain.stop();
  // If the main process never answers (it lost the turn), do not leave the panel spinning.
  window.clearTimeout(stopFallback);
  stopFallback = window.setTimeout(async () => {
    if (!state.running || state.turnId !== turnId) return;
    const st: any = await window.gargona.brain.status().catch(() => null);
    if (st && !st.running && state.turnId === turnId) handleBrainEvent({ kind: "done", turnId, ok: false, stopped: true, text: "", endedAt: Date.now() });
  }, 8000);
}

let undoReset: { projectId: string; messages: BrainMessage[]; resetAt: number } | null = null;

/** Start a new thread for the open project (the old one is archived when the next message goes out). */
export async function brainReset() {
  if (state.running) await brainStop();
  const projectId = getStore().project?.id || state.projectId || "default";
  undoReset = { projectId, messages: state.messages, resetAt: state.resetAt };
  await window.gargona.brain.reset();
  setNewMark(projectId, Date.now());
  movedFrom = null;
  set({ messages: [], running: false, status: "", phase: "", lastTool: null, runningTools: [], authError: null, queue: [], resetAt: Date.now(), turnId: null });
}

/** Undo "New thread" before anything was sent in the new one. */
export function brainUndoReset(): boolean {
  const u = undoReset;
  undoReset = null;
  if (!u || state.messages.length || (getStore().project?.id || state.projectId || "default") !== u.projectId) return false;
  setNewMark(u.projectId, null);
  set({ messages: u.messages, resetAt: u.resetAt });
  return true;
}

/** Earlier conversations of the open project (kept on disk by New thread), newest first. */
export async function brainArchives(): Promise<BrainArchive[]> {
  const projectId = getStore().project?.id || state.projectId || "default";
  try {
    const list = await window.gargona.brain.archives(projectId);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Make an archived conversation the project's current one again (History). The main process archives
 * the current one first and resumes the restored Claude session with the next message.
 */
export async function brainRestoreArchive(file: string): Promise<{ ok: boolean; message?: string; errorKind?: string }> {
  if (state.running) return { ok: false, errorKind: "busy" };
  let r: Awaited<ReturnType<GargonaAPI["brain"]["restoreArchive"]>>;
  try {
    r = await window.gargona.brain.restoreArchive(file);
  } catch (e: any) {
    return { ok: false, message: String(e?.message || e) };
  }
  if (!r?.ok) return r || { ok: false };
  const projectId = r.projectId || getStore().project?.id || state.projectId || "default";
  // the restored turns are older than a pending New thread mark: they must show again
  setNewMark(projectId, null);
  undoReset = null;
  movedFrom = null;
  if (state.projectId === projectId) {
    set({ messages: [], queue: [] });
    await loadThread(projectId);
  }
  return r;
}

/** Ask the main process for Claude Code's state again (banner «Проверить»). True when it answers. */
export async function brainCheck(): Promise<boolean> {
  const st: any = await window.gargona.brain.status().catch(() => null);
  if (st) applyStatus(st);
  return !!st?.cliPath;
}

export async function brainLogin() {
  const r = await window.gargona.brain.login();
  if (r.ok) set({ signingIn: true });
  return r;
}

/**
 * Messages of one project's thread from the main process's history, and when that thread was started
 * with New thread (desktop turns before it stay hidden, also after an editor reload).
 */
function threadMessages(hist: any[], projectId: string): { messages: BrainMessage[]; resetAt: number } {
  const mark = newMarks()[projectId] || 0;
  let resetAt = mark;
  const out: BrainMessage[] = [];
  for (const h of hist) {
    if ((h.projectId || "default") !== projectId) continue;
    if (typeof h.threadResetAt === "number" && h.threadResetAt > resetAt) resetAt = h.threadResetAt;
    if (mark && h.at < mark) continue;
    if (h.role === "user") {
      const u = stripPlanPrefix(String(h.text || "").replace(/\n\n\[context: [^\n]*\]$/, ""));
      out.push({ id: nid(), role: "user", at: h.at, text: u.text, items: [], done: true, turnId: h.turnId, plan: u.plan || undefined, auto: h.auto === true || undefined });
      continue;
    }
    const endedAt = h.endedAt || h.at;
    const items: TurnItem[] = Array.isArray(h.items) && h.items.length ? closeTools(h.items.map((i: any) => (i.type === "text" ? { type: "text", text: i.text } : { ...i })), h.stopped ? "stopped" : "error", endedAt) : h.ok === false || h.stopped || !h.text ? [] : [{ type: "text", text: h.text }];
    const auth = h.errorKind === "auth" || (h.ok === false && !h.errorKind && /not logged in|please run \/login|authentication/i.test(String(h.text || h.error || "")));
    out.push({ id: nid(), role: "assistant", at: h.at, items, turnId: h.turnId, done: true, stopped: !!h.stopped, auth, error: h.ok === false && !auth ? h.error || h.text || "Failed." : undefined, errorKind: h.errorKind, detail: h.detail, retryPrompt: h.retryPrompt, endedAt: h.endedAt, costUsd: h.costUsd, durationMs: h.durationMs, model: h.model, usage: h.usage, summary: h.summary });
  }
  return { messages: out, resetAt };
}

/** Events that arrive while a thread loads wait here, so they apply to the loaded messages. */
let loading = 0;
let buffered: any[] = [];
function onBrainEvent(e: any) {
  if (loading) buffered.push(e);
  else handleBrainEvent(e);
}

/**
 * Show the thread of `source` (normally the open project itself) for the open project `projectId`.
 * They differ only while Claude's switch to another project is still pending (the conversation follows
 * Claude to it with the next message).
 */
async function loadThread(projectId: string, again = false, source = projectId) {
  loading++;
  let reload = false;
  let liveSeq: { turnId: string; seq: number } | null = null;
  try {
    const hist = (await window.gargona.brain.history().catch(() => [])) as any[];
    const { messages: msgs, resetAt } = threadMessages(Array.isArray(hist) ? hist : [], source);
    // A turn that is still running (after an editor reload) continues live, with what it did so far.
    const st: any = await window.gargona.brain.status().catch(() => null);
    const live = st?.live;
    if (st?.running && live && (live.projectId || "default") === source && !msgs.some((m) => m.role === "assistant" && m.turnId === live.turnId)) {
      const items: TurnItem[] = (live.items || []).map((i: any) => (i.type === "text" ? { type: "text", text: i.text } : { ...i }));
      if (live.partial) items.push({ type: "text", text: live.partial, streaming: true });
      liveSeq = { turnId: live.turnId, seq: Number(live.seq) || 0 };
      msgs.push({ id: nid(), role: "assistant", at: live.at || Date.now(), items, turnId: live.turnId });
      turnProjectId = source;
      const runningTools = items.filter((i): i is ToolItem => i.type === "tool" && i.status === "running").map((t) => ({ id: t.id, name: t.name, input: t.input, at: t.startedAt || Date.now() }));
      set({ running: true, turnId: live.turnId, phase: "thinking", status: phaseText("thinking"), runningTools, lastTool: runningTools[runningTools.length - 1] || null });
    } else if (st?.running && live && !state.running) {
      // A turn of another project is running (after a reload): the panel shows it as busy, not here.
      turnProjectId = live.projectId || null;
      set({ running: true, turnId: live.turnId, phase: "thinking", status: phaseText("thinking"), runningTools: [], lastTool: null });
    } else if (st && !st.running && state.running) set({ running: false, turnId: null, status: "", phase: "", runningTools: [], lastTool: null });
    if (state.projectId === projectId) {
      shownSource = source;
      set({ messages: msgs, resetAt });
    }
  } finally {
    loading--;
    if (!loading) {
      const evs = buffered;
      buffered = [];
      // A turn of this thread that ended while loading may be missing from the history read above: read
      // it again. (Turns of other projects end here without being shown.)
      const mine = new Set<string>(liveSeq ? [liveSeq.turnId] : []);
      for (const e of evs) if (e.kind === "start" && (e.projectId || "default") === source) mine.add(e.turnId);
      const ours = (id: string) => mine.has(id) || (id === state.turnId && turnProjectId === source);
      reload = !again && evs.some((e) => e.kind === "done" && ours(e.turnId) && !state.messages.some((m) => m.role === "assistant" && m.turnId === e.turnId));
      // Deltas already contained in the snapshot's partial text are skipped.
      if (!reload) for (const e of evs) if (!(liveSeq && e.kind === "text" && e.turnId === liveSeq.turnId && Number(e.seq) <= liveSeq.seq)) handleBrainEvent(e);
    }
  }
  if (reload) {
    set({ running: false, turnId: null, status: "", phase: "", runningTools: [], lastTool: null });
    await loadThread(projectId, true, source);
  }
}

function onProject(p: any) {
  const id = p?.id;
  if (!id || id === state.projectId) return;
  const prev = state.projectId;
  set({ projectId: id });
  if (claudeSwitchingProject()) {
    // Claude opened or created this project during its turn: the conversation follows it. The next
    // message moves it here (a project with a conversation of its own keeps that one instead).
    const from = turnProjectId || prev;
    if (from && from !== id && !movedFrom) movedFrom = from;
    if (from && shownSource !== from) {
      // The creator had switched away from the turn's project meanwhile: show Claude's conversation again.
      set({ messages: [] });
      void loadThread(id, false, from);
    }
    return;
  }
  // The creator (or another client) switched projects: show this project's own thread. A running turn
  // keeps going in its own project; its events are not shown here (see "start" and updateAssistant).
  movedFrom = null;
  set({ messages: [], queue: [] });
  void loadThread(id);
}

let inited = false;
export async function brainInit() {
  if (inited) return;
  inited = true;
  loading++; // hold events until the thread is loaded
  window.gargona.on("brain", onBrainEvent);
  window.gargona.on("project", onProject);
  let projectId: string | null = null;
  try {
    const st: any = await window.gargona.brain.status();
    applyStatus(st);
    set({ sessionId: st.sessionId });
    projectId = getStore().project?.id || null;
    // The store loads the project asynchronously at startup.
    for (let i = 0; i < 40 && !projectId; i++) {
      await new Promise((r) => setTimeout(r, 100));
      projectId = getStore().project?.id || null;
    }
  } finally {
    loading--;
  }
  if (projectId && !state.projectId) set({ projectId });
  if (state.projectId) await loadThread(state.projectId);
  else {
    const evs = buffered;
    buffered = [];
    for (const e of evs) handleBrainEvent(e);
  }
  // A debugging hook for tests (the renderer has no other way in).
  (window as any).__gargonaBrain = { handle: handleBrainEvent, get: getBrain, moved: () => movedFrom, shown: () => shownSource, roots: projectRoots, put: (patch: Partial<BrainState>) => set(patch), intercept: (fn: typeof interceptSend) => (interceptSend = fn) };
}

// ------------------------------------------------------------------ labels

/**
 * Human label of a tool call in the UI language (ws/brain-steps.ts): present tense while it runs,
 * past tense once done («Режу talk.mp4» → «Разрезал talk.mp4 на 0:12,3»).
 */
export function toolLabel(t: Pick<ToolItem, "name" | "input"> & Partial<Pick<ToolItem, "status" | "result" | "id">>): string {
  return stepLabel({ id: t.id || "", name: t.name, input: t.input, status: t.status || "running", result: t.result });
}

function tc(sec: any): string {
  const fps = getStore().project?.fps || 30;
  return typeof sec === "number" && isFinite(sec) ? fmtTime(sec, fps) : "";
}

/** The old English label (kept for callers that log in English; the UI uses toolLabel). */
export function toolLabelEn(t: Pick<ToolItem, "name" | "input">): string {
  const n = t.name.replace(/^mcp__gargona__/, "");
  const i = t.input || {};
  switch (n) {
    case "ToolSearch":
      return "Getting tools ready";
    case "Read":
      return `Reading ${String(i.file_path || "").split(/[\\/]/).pop() || "a file"}`;
    case "Glob":
    case "Grep":
      return "Searching files";
    case "WebSearch":
      return `Searching the web${i.query ? ` for “${String(i.query).slice(0, 30)}”` : ""}`;
    case "WebFetch":
      return `Reading ${(() => {
        try {
          return new URL(String(i.url)).hostname;
        } catch {
          return "a web page";
        }
      })()}`;
    case "Write":
    case "Edit":
      return `Writing ${String(i.file_path || "").split(/[\\/]/).pop() || "a file"}`;
    case "Bash":
    case "PowerShell":
      return "Running a command";
    case "editor_status":
      return "Reading the project";
    case "editor_screenshot":
      return "Looking at the editor";
    case "editor_recent_activity":
      return "Checking recent edits";
    case "timeline_look":
      return `Looking at ${typeof i.time === "number" ? tc(i.time) : "the viewer"}`;
    case "media_frames":
      return "Looking at footage";
    case "media_import":
      return `Importing ${(i.paths || []).map((p: string) => p.split(/[\\/]/).pop()).join(", ")}`;
    case "media_transcribe":
      return "Transcribing speech";
    case "timeline_transcript":
      return "Reading the transcript";
    case "media_detect_silence":
      return "Detecting silence";
    case "media_detect_scenes":
      return "Detecting scene cuts";
    case "media_find_text":
      return "Searching the transcript";
    case "timeline_auto_cut_silence":
      return "Cutting pauses";
    case "timeline_remove_words":
      return `Removing ${(i.words || []).join(", ")}`;
    case "timeline_add_clip":
      return "Placing a clip";
    case "timeline_add_track":
      return "Adding a track";
    case "timeline_add_text":
      return `Adding title “${String(i.content || "").slice(0, 24)}”`;
    case "timeline_split_clip":
      return `Splitting at ${typeof i.time === "number" ? tc(i.time) : "the playhead"}`;
    case "timeline_split_all":
      return `Splitting all tracks at ${typeof i.time === "number" ? tc(i.time) : "the playhead"}`;
    case "timeline_remove_range":
      return `Cutting ${tc(i.start ?? 0)}–${tc(i.end ?? 0)}`;
    case "timeline_remove_clip":
      return "Deleting a clip";
    case "timeline_move_clip":
      return "Moving a clip";
    case "timeline_trim_clip":
      return "Trimming a clip";
    case "timeline_set_clip":
      return "Adjusting a clip";
    case "timeline_set_track":
      return "Adjusting a track";
    case "timeline_add_effect":
      return `Adding ${i.type || "an effect"}`;
    case "timeline_set_effect":
      return "Adjusting an effect";
    case "timeline_remove_effect":
      return "Removing an effect";
    case "timeline_close_gaps":
      return "Closing gaps";
    case "markers_add":
      return `Marker “${String(i.label || "").slice(0, 20)}”`;
    case "markers_remove":
      return "Removing a marker";
    case "selection_set":
      return "Selecting clips";
    case "playback_seek":
      return `Moving the playhead to ${tc(i.time)}`;
    case "playback_play":
      return "Playing";
    case "playback_pause":
      return "Pausing";
    case "export_start":
      return `Exporting ${String(i.outputPath || "").split(/[\\/]/).pop()}`;
    case "export_status":
      return "Checking the export";
    case "export_cancel":
      return "Cancelling the export";
    case "history_undo":
      return "Undo";
    case "history_redo":
      return "Redo";
    case "project_save":
      return "Saving the project";
    case "project_get":
      return "Reading the project";
    case "project_new":
      return "Creating a project";
    case "project_open":
      return "Opening a project";
    case "project_settings":
      return "Changing project settings";
    case "project_workspace":
      return "Finding the project folder";
    case "brand_set":
      return "Setting the brand";
    case "gargona_guide":
      return `Reading the ${i.topic || "director"} guide`;
    case "heads_list":
      return "Checking connected heads";
    case "storyboard_get":
      return "Reading the storyboard";
    case "storyboard_set":
      return `Planning ${(i.shots || []).length} shots`;
    case "storyboard_add_shot":
      return `Adding shot “${String(i.title || "").slice(0, 24)}”`;
    case "storyboard_update_shot":
      return i.mediaId ? "Attaching media to a shot" : "Updating a shot";
    case "storyboard_remove_shot":
      return "Removing a shot";
    case "storyboard_assemble":
      return "Assembling the storyboard";
    case "refs_list":
      return "Reading references";
    case "refs_add":
      return "Adding references";
    case "refs_remove":
      return "Removing a reference";
    case "notes_list":
      return "Reading your notes";
    case "notes_add":
      return "Adding a note";
    case "notes_look":
      return "Looking at a note";
    case "notes_resolve":
      return "Resolving a note";
    case "motion_create":
      return `Designing motion “${String(i.name || "graphic").slice(0, 24)}”`;
    case "motion_from_template":
      return `Motion from the ${i.template || ""} template`;
    case "motion_templates":
      return "Browsing motion templates";
    case "motion_get":
      return "Reading a motion graphic";
    case "motion_update":
      return "Refining motion";
    case "motion_look":
      return "Looking at motion frames";
    case "motion_export":
      return "Rendering motion";
    case "media_import_url":
      return "Bringing generated media in";
    case "media_beats":
      return "Listening for the beat";
    case "montage_beat_sync":
      return "Cutting to the beat";
    case "captions_generate":
      return "Making captions";
    case "tools_ffmpeg":
      return "Running FFmpeg";
    case "tools_ffprobe":
      return "Inspecting a file";
    default:
      return foreignToolLabel(t.name) || n.replace(/_/g, " ");
  }
}

/** Display name of a head from its tool prefix (mcp__<server>). */
export const headLabel = stepHeadLabel;

/** Calls to other heads (MCP servers other than Gargona). */
function foreignToolLabel(name: string): string | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m || m[1] === "gargona") return null;
  return `${headLabel(m[1])} · ${m[2].replace(/[-_]+/g, " ")}`;
}

/** Which editor element a tool call touches (for the nerve overlay). */
export function toolTarget(t: ToolItem): { selector: string } | null {
  const i = t.input || {};
  if (i.clipId) return { selector: `[data-clip-id="${i.clipId}"]` };
  if (Array.isArray(i.clipIds) && i.clipIds[0]) return { selector: `[data-clip-id="${i.clipIds[0]}"]` };
  if (i.trackId) return { selector: `[data-track-id="${i.trackId}"]` };
  if (i.mediaId) return { selector: `[data-media-id="${i.mediaId}"]` };
  const n = t.name.replace(/^mcp__gargona__/, "");
  if (/^timeline_(look|remove_range|close_gaps|auto_cut|remove_words|transcript)|^playback_/.test(n)) return { selector: ".tl-playhead" };
  if (/^export_|^project_/.test(n)) return { selector: ".toolbar" };
  if (/^editor_screenshot/.test(n)) return { selector: ".preview-box" };
  if (/^media_import/.test(n)) return { selector: ".bin" };
  return null;
}
