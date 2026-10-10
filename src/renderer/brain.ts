// Renderer-side state for the in-app Brain (Claude Code CLI). Pure logic, no UI.
import { useSyncExternalStore } from "react";

export interface ToolItem {
  type: "tool";
  id: string;
  name: string;
  input: any;
  status: "running" | "done" | "error";
  result?: string;
}
export interface TextItem {
  type: "text";
  text: string;
  streaming?: boolean;
}
export type TurnItem = ToolItem | TextItem;

export interface BrainMessage {
  id: string;
  role: "user" | "assistant";
  at: number;
  text?: string; // user
  items: TurnItem[]; // assistant
  turnId?: string;
  error?: string;
  auth?: boolean; // failed because Claude Code needs sign-in (shown once, as the Sign-in prompt)
  done?: boolean;
  costUsd?: number;
  durationMs?: number;
}

export interface BrainState {
  messages: BrainMessage[];
  running: boolean;
  status: string;
  cliPath: string | null;
  cliVersion: string | null;
  authError: string | null;
  sessionId: string | null;
  lastTool: { id: string; name: string; input: any; at: number } | null;
}

let state: BrainState = { messages: [], running: false, status: "", cliPath: null, cliVersion: null, authError: null, sessionId: null, lastTool: null };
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

function updateAssistant(turnId: string, fn: (m: BrainMessage) => BrainMessage) {
  set((s) => ({ messages: s.messages.map((m) => (m.role === "assistant" && m.turnId === turnId ? fn(m) : m)) }));
}

export function handleBrainEvent(e: any) {
  switch (e.kind) {
    case "start":
      set((s) => ({
        running: true,
        status: "thinking",
        sessionId: e.sessionId,
        messages: [...s.messages, { id: nid(), role: "assistant", at: Date.now(), items: [], turnId: e.turnId }],
      }));
      break;
    case "status":
      set({ status: e.text });
      break;
    case "text":
      updateAssistant(e.turnId, (m) => {
        const items = [...m.items];
        const last = items[items.length - 1];
        if (last && last.type === "text" && last.streaming) items[items.length - 1] = { ...last, text: last.text + e.delta };
        else items.push({ type: "text", text: e.delta, streaming: true });
        return { ...m, items };
      });
      set({ status: "writing" });
      break;
    case "text_final":
      updateAssistant(e.turnId, (m) => {
        const items = [...m.items];
        // Replace the streamed block (if any) with the final text; otherwise append.
        const idx = items.map((i) => i.type === "text" && i.streaming).lastIndexOf(true);
        if (idx >= 0) items[idx] = { type: "text", text: e.text };
        else if (!items.some((i) => i.type === "text" && i.text === e.text)) items.push({ type: "text", text: e.text });
        return { ...m, items };
      });
      break;
    case "tool":
      updateAssistant(e.turnId, (m) => {
        const items = [...m.items];
        // Close any streaming text block before a tool call
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.type === "text" && it.streaming) items[i] = { ...it, streaming: false };
        }
        const idx = items.findIndex((i) => i.type === "tool" && i.id === e.id);
        const tool: ToolItem = { type: "tool", id: e.id, name: e.name, input: e.input, status: e.status, result: e.result };
        if (idx >= 0) items[idx] = { ...(items[idx] as ToolItem), ...tool };
        else items.push(tool);
        return { ...m, items };
      });
      set({ status: e.status === "running" ? `using ${e.name}` : "thinking", lastTool: e.status === "running" ? { id: e.id, name: e.name, input: e.input, at: Date.now() } : state.lastTool });
      break;
    case "done":
      updateAssistant(e.turnId, (m) => {
        const items: TurnItem[] = m.items.map((i) => (i.type === "text" ? { ...i, streaming: false } : i));
        // Successful turns may end without a separate text block; failures are shown once via `error`.
        if (e.ok && !items.some((i) => i.type === "text") && e.text) items.push({ type: "text", text: String(e.text) });
        return { ...m, items, done: true, error: e.ok || m.auth ? undefined : m.error || e.error, costUsd: e.costUsd, durationMs: e.durationMs };
      });
      set({ running: false, status: "" });
      break;
    case "error":
      if (e.turnId) updateAssistant(e.turnId, (m) => (e.authRequired ? { ...m, auth: true } : { ...m, error: e.message }));
      set((s) => ({ authError: e.authRequired ? e.message : s.authError }));
      break;
  }
}

const CONTEXT_RE = /\n\n\[context: [^\]]*\]$/;

/** Send a message. `context` (selection, playhead) goes to Claude but is not shown in the thread. */
export async function brainSend(prompt: string, opts?: { model?: string; effort?: string; autonomy?: string; context?: string }): Promise<{ ok: boolean; message?: string }> {
  const p = prompt.trim();
  if (!p) return { ok: false };
  set((s) => ({ messages: [...s.messages, { id: nid(), role: "user", at: Date.now(), text: p, items: [] }], authError: null }));
  const full = opts?.context ? `${p}\n\n[context: ${opts.context}]` : p;
  const r = await window.gargona.brain.send(full, { model: opts?.model || undefined, effort: opts?.effort || undefined, autonomy: opts?.autonomy });
  if (!r.ok) set((s) => ({ messages: [...s.messages, { id: nid(), role: "assistant", at: Date.now(), items: [{ type: "text", text: r.message || "Could not start Claude." }], done: true, error: r.message }] }));
  return r;
}

export async function brainStop() {
  await window.gargona.brain.stop();
  set({ running: false, status: "" });
}

export async function brainReset() {
  await window.gargona.brain.reset();
  set({ messages: [], running: false, status: "", sessionId: null });
}

export async function brainLogin() {
  const r = await window.gargona.brain.login();
  set({ authError: null });
  return r;
}

export async function brainInit() {
  const st = await window.gargona.brain.status();
  set({ cliPath: st.cliPath, cliVersion: st.cliVersion, running: st.running, sessionId: st.sessionId, authError: st.authError });
  const hist = await window.gargona.brain.history();
  if (hist?.length) {
    set({
      messages: hist.map((h) => {
        if (h.role === "user") return { id: nid(), role: h.role, at: h.at, text: h.text.replace(CONTEXT_RE, ""), items: [], done: true };
        const items: TurnItem[] = h.items?.length ? h.items.map((i: any) => (i.type === "text" ? { type: "text", text: i.text } : { ...i })) : h.ok === false ? [] : [{ type: "text", text: h.text }];
        const auth = h.ok === false && /authenticat|oauth|log ?in|sign ?in/i.test(h.text);
        return { id: nid(), role: h.role, at: h.at, items, done: true, auth, error: h.ok === false && !auth ? h.text : undefined };
      }),
    });
  }
  window.gargona.on("brain", handleBrainEvent);
}

/** Human-readable label for a tool call chip. */
export function toolLabel(t: ToolItem): string {
  const n = t.name.replace(/^mcp__gargona__/, "");
  const i = t.input || {};
  const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
  switch (n) {
    case "editor_status":
      return "Reading the project";
    case "editor_screenshot":
      return "Looking at the editor";
    case "timeline_look":
      return `Looking at ${typeof i.time === "number" ? fmt(i.time) : "the viewer"}`;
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
    case "timeline_auto_cut_silence":
      return "Cutting pauses";
    case "timeline_remove_words":
      return `Removing ${(i.words || []).join(", ")}`;
    case "timeline_add_clip":
      return "Placing a clip";
    case "timeline_add_text":
      return `Adding title “${String(i.content || "").slice(0, 24)}”`;
    case "timeline_split_clip":
      return `Splitting at ${typeof i.time === "number" ? fmt(i.time) : "playhead"}`;
    case "timeline_remove_range":
      return `Cutting ${fmt(i.start ?? 0)}–${fmt(i.end ?? 0)}`;
    case "timeline_remove_clip":
      return "Deleting clip";
    case "timeline_move_clip":
      return "Moving clip";
    case "timeline_trim_clip":
      return "Trimming clip";
    case "timeline_set_clip":
      return "Adjusting clip";
    case "timeline_add_effect":
      return `Adding ${i.type || "effect"}`;
    case "timeline_close_gaps":
      return "Closing gaps";
    case "markers_add":
      return `Marker “${String(i.label || "").slice(0, 20)}”`;
    case "playback_seek":
      return `Seeking to ${typeof i.time === "number" ? fmt(i.time) : ""}`;
    case "playback_play":
      return "Playing";
    case "playback_pause":
      return "Pausing";
    case "export_start":
      return `Exporting ${String(i.outputPath || "").split(/[\\/]/).pop()}`;
    case "export_status":
      return "Checking export";
    case "history_undo":
      return "Undo";
    case "project_save":
      return "Saving project";
    case "gargona_guide":
      return `Reading the ${i.topic || "director"} guide`;
    case "heads_list":
      return "Checking connected heads";
    case "storyboard_set":
      return `Planning ${(i.shots || []).length} shots`;
    case "storyboard_add_shot":
      return `Adding shot “${String(i.title || "").slice(0, 24)}”`;
    case "storyboard_update_shot":
      return i.mediaId ? "Attaching media to a shot" : "Updating a shot";
    case "storyboard_assemble":
      return "Assembling the storyboard";
    case "refs_list":
      return "Reading references";
    case "notes_list":
      return "Reading your notes";
    case "notes_look":
      return "Looking at a note";
    case "notes_resolve":
      return "Resolving a note";
    case "motion_create":
      return `Designing motion “${String(i.name || "graphic").slice(0, 24)}”`;
    case "motion_from_template":
      return `Motion from ${i.template || "template"}`;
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
      return `FFmpeg ${(i.args || []).slice(0, 4).join(" ")}`;
    default:
      return foreignToolLabel(t.name) || n.replace(/_/g, " ");
  }
}

/** Calls to other heads (MCP servers other than Gargona). */
function foreignToolLabel(name: string): string | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m || m[1] === "gargona") return null;
  const server = m[1].replace(/^claude_ai_/, "").replace(/[-_]+/g, " ");
  const tool = m[2].replace(/[-_]+/g, " ");
  if (/image/i.test(m[1]) && /generate|edit/i.test(m[2])) return `GPT Image · ${tool}`;
  if (/elevenlabs/i.test(m[1])) return `ElevenLabs · ${tool}`;
  if (/tripo/i.test(m[1])) return `Tripo 3D · ${tool}`;
  if (/blender/i.test(m[1])) return `Blender · ${tool}`;
  if (/higgsfield/i.test(m[1])) return `Higgsfield · ${tool}`;
  return `${server} · ${tool}`;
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
