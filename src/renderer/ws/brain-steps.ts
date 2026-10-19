// Presentation layer for Claude's tool calls (DESIGN §4.11): MCP / built-in tool names and inputs
// become human steps in RU / UZ / EN («Разрезал talk.mp4 на 0:12,3»), grouped by area, with a glyph,
// a target to select, frames Claude looked at and readable errors. Never shows raw ids.
import type { IconName } from "../../renderer-next";
import { fmt, getLang } from "../../renderer-next";
import { presenceMessages } from "../../renderer-next/presence";
import type { Clip, Project, Track } from "../../shared/types";
import { getState } from "../store";
import { bm, sm } from "./brain.messages";
import { fmtClock, timeMode } from "./time";

/** The parts of a Brain tool call this layer reads (structurally the same as brain.ts ToolItem). */
export interface StepTool {
  id: string;
  name: string;
  input: any;
  status: "running" | "done" | "error" | "denied" | "stopped";
  result?: string;
  startedAt?: number;
  endedAt?: number;
  images?: string[];
  note?: string;
  /** a ready-made label (actions another client logged: Claude Desktop) */
  label?: string;
}

export type Area = "edit" | "look" | "listen" | "motion" | "media" | "board" | "heads" | "project" | "research" | "files" | "service";
export type Form = "done" | "ing" | "many" | "fail";

const G = "mcp__gargona__";

/** "mcp__gargona__timeline_split_clip" → "timeline_split_clip"; built-ins stay as they are. */
export function shortName(name: string): string {
  return name.startsWith(G) ? name.slice(G.length) : name;
}

/** MCP server of a call to another head (null for Gargona and built-ins). */
export function headServer(name: string): string | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  return m && m[1] !== "gargona" ? m[1] : null;
}

/** What kind of head an MCP server is, from its id, when heads.get does not know it (§6, the crown). */
function headKindOf(server: string): string {
  if (/image|picture|photo|comfy|flux|midjourney|dall/i.test(server)) return "image";
  if (/video|kling|runway|luma|pika|veo|sora|minimax|hailuo|higgsfield/i.test(server)) return "video";
  if (/voice|tts|speech|eleven/i.test(server)) return "voice";
  if (/music|suno|udio|fl[-_]?studio|daw/i.test(server)) return "music";
  if (/sound|sfx|foley/i.test(server)) return "sounds";
  if (/3d|tripo|blender|mesh|meshy|godot/i.test(server)) return "3d";
  if (/research|search|web|youtube|telegram|browser/i.test(server)) return "research";
  return "other";
}

/**
 * Display name of a head from its tool prefix (mcp__<server>): its label from heads.get, a known
 * product name, else a noun by kind in the creator's language («Видео», «Голос»), as the snake says
 * it. A raw MCP server id («kling video bridge») never reaches the creator.
 */
export function headLabel(server: string): string {
  const heads = getState().heads || [];
  const h = heads.find((x) => x.tools === `mcp__${server}`);
  if (h) return h.label;
  if (/chatgpt|gpt[-_]?image|image[-_]bridge/i.test(server)) return "GPT Image";
  if (/elevenlabs/i.test(server)) return "ElevenLabs";
  if (/tripo/i.test(server)) return "Tripo 3D";
  if (/blender/i.test(server)) return "Blender";
  if (/higgsfield/i.test(server)) return "Higgsfield";
  if (/fl[-_]?studio/i.test(server)) return "FL Studio";
  if (/godot/i.test(server)) return "Godot";
  const kind = headKindOf(server);
  return presenceMessages.translate(getLang(), `head.${kind}` as "head.other");
}

// ─────────────────────────────────────────────────────────── classification

const AREA: Record<string, Area> = {
  timeline_remove_words: "edit", timeline_add_track: "edit", timeline_set_track: "edit", timeline_add_clip: "edit", timeline_add_text: "edit",
  timeline_split_clip: "edit", timeline_split_all: "edit", timeline_remove_clip: "edit", timeline_remove_range: "edit", timeline_move_clip: "edit",
  timeline_trim_clip: "edit", timeline_set_clip: "edit", timeline_add_effect: "edit", timeline_set_effect: "edit", timeline_remove_effect: "edit",
  timeline_close_gaps: "edit", timeline_auto_cut_silence: "edit", markers_add: "edit", markers_remove: "edit", history_undo: "edit", history_redo: "edit",
  montage_beat_sync: "edit", captions_generate: "edit", storyboard_assemble: "edit", timeline_remove_ranges: "edit", timeline_add_clips: "edit",
  media_transcript_edit: "listen", project_duplicate: "project", projects_create: "project",
  editor_screenshot: "look", timeline_look: "look", media_frames: "look", motion_look: "look", notes_look: "look", media_detect_scenes: "look",
  media_transcribe: "listen", timeline_transcript: "listen", media_detect_silence: "listen", media_find_text: "listen", media_beats: "listen",
  motion_create: "motion", motion_from_template: "motion", motion_update: "motion", motion_export: "motion",
  media_import: "media", media_import_url: "media", refs_add: "media", refs_remove: "media",
  storyboard_set: "board", storyboard_add_shot: "board", storyboard_update_shot: "board", storyboard_remove_shot: "board", notes_add: "board", notes_resolve: "board",
  project_new: "project", project_open: "project", project_save: "project", project_settings: "project", export_start: "project", export_cancel: "project", brand_set: "project",
  youtube_search: "research", youtube_watch: "research", youtube_transcript: "research", channel_style: "research", telegram_channel: "research",
  link_marker_add: "edit", link_marker_update: "edit", link_marker_remove: "edit", link_marker_list: "research",
  web_research: "research", research_save: "research", style_dna: "research", media_analyze_style: "research", ideas_save: "research",
  idea_check: "research", content_plan: "research", channel_report: "research",
  graph_list: "project", graph_catalog: "project", graph_get: "project", graph_create: "project", graph_save_recipe: "project", graph_estimate: "project",
  graph_run: "project", graph_step: "project", graph_status: "project", graph_cancel: "project", graph_resume: "project",
  WebSearch: "research", WebFetch: "research",
  Read: "files", Write: "files", Edit: "files", Bash: "files", PowerShell: "files", tools_ffmpeg: "files",
};

/** Read-only and housekeeping calls: hidden behind «Показать служебные». */
const SERVICE = new Set([
  "ToolSearch", "editor_status", "editor_focus", "editor_recent_activity", "project_get", "project_workspace", "heads_list", "gargona_guide",
  "storyboard_get", "refs_list", "notes_list", "motion_templates", "motion_get", "export_status", "selection_set", "playback_seek", "playback_play",
  "playback_pause", "tools_ffprobe", "research_list", "ideas_list", "research_job", "gaze_status", "TodoWrite", "Glob", "Grep", "LS", "content_plan",
  "graph_list", "graph_catalog", "graph_get", "graph_status",
]);

/** Tool calls that change the project (an engine undo snapshot each). */
const MUTATES = new Set([
  "project_settings", "media_import", "media_import_url", "timeline_add_track", "timeline_set_track", "timeline_add_clip", "timeline_add_text",
  "timeline_split_clip", "timeline_split_all", "timeline_remove_clip", "timeline_remove_range", "timeline_move_clip", "timeline_trim_clip",
  "timeline_set_clip", "timeline_add_effect", "timeline_set_effect", "timeline_remove_effect", "timeline_close_gaps", "timeline_auto_cut_silence",
  "timeline_remove_words", "markers_add", "markers_remove", "storyboard_set", "storyboard_add_shot", "storyboard_update_shot", "storyboard_remove_shot",
  "storyboard_assemble", "refs_add", "refs_remove", "brand_set", "notes_add", "notes_resolve", "motion_create", "motion_from_template", "motion_update",
  "montage_beat_sync", "captions_generate", "research_save", "ideas_save", "timeline_remove_ranges", "timeline_add_clips",
]);

/** Engine methods that push an undo snapshot (src/engine registerCommand mutates && !noUndo). */
export const UNDOABLE_METHODS = new Set([
  "project.settings", "media.import", "media.remove", "timeline.addTrack", "timeline.removeTrack", "timeline.setTrack", "timeline.addClip", "timeline.addText",
  "timeline.splitClip", "timeline.splitAll", "timeline.removeClip", "timeline.removeRange", "timeline.moveClip", "timeline.trimClip", "timeline.setClip",
  "timeline.addEffect", "timeline.setEffect", "timeline.removeEffect", "timeline.closeGaps", "timeline.autoCutSilence", "timeline.removeWords", "markers.add",
  "markers.remove", "research.attach", "research.save", "research.styleDnaUpdate", "research.ideasSave", "storyboard.set", "storyboard.addShot",
  "storyboard.updateShot", "storyboard.removeShot", "storyboard.moveShot", "storyboard.assemble", "refs.add", "refs.update", "refs.remove", "brand.set",
  "notes.add", "notes.resolve", "notes.remove", "motion.create", "motion.fromTemplate", "motion.update", "media.importUrl", "montage.beatSync", "captions.generate",
  "timeline.removeRanges", "timeline.addClips", "research.channelImport",
]);

const ICON: Record<string, IconName> = {
  timeline_split_clip: "scissors", timeline_split_all: "scissors", timeline_remove_clip: "strike", timeline_remove_range: "strike", timeline_remove_words: "strike",
  timeline_auto_cut_silence: "gaps", timeline_close_gaps: "gaps", timeline_add_clip: "ink", timeline_add_text: "type", captions_generate: "captions",
  timeline_move_clip: "bite", timeline_trim_clip: "crop", timeline_set_clip: "sliders", timeline_set_track: "sliders", timeline_add_track: "plus",
  timeline_add_effect: "effects", timeline_set_effect: "effects", timeline_remove_effect: "effects", markers_add: "marker", markers_remove: "marker",
  history_undo: "undo", history_redo: "redo", montage_beat_sync: "beat", storyboard_assemble: "storyboard",
  timeline_remove_ranges: "strike", timeline_add_clips: "duplicate", media_transcript_edit: "quote", project_duplicate: "duplicate", projects_create: "folder",
  editor_screenshot: "monitor", timeline_look: "gaze", media_frames: "gaze", motion_look: "gaze", notes_look: "gaze", media_detect_scenes: "film",
  media_transcribe: "headEars", timeline_transcript: "quote", media_detect_silence: "waveform", media_find_text: "search", media_beats: "beat",
  motion_create: "headMotion", motion_from_template: "headMotion", motion_update: "headMotion", motion_export: "export", motion_templates: "templates", motion_get: "headMotion",
  media_import: "filePlus", media_import_url: "download", refs_add: "references", refs_remove: "references", refs_list: "references",
  storyboard_set: "storyboard", storyboard_add_shot: "storyboard", storyboard_update_shot: "storyboard", storyboard_remove_shot: "storyboard", storyboard_get: "storyboard",
  notes_add: "notePin", notes_resolve: "notePin", notes_list: "notePin",
  project_new: "folder", project_open: "folder", project_save: "folder", project_settings: "settings", project_get: "folder", project_workspace: "folder",
  export_start: "export", export_cancel: "export", export_status: "export", brand_set: "palette",
  youtube_search: "youtube", youtube_watch: "youtube", youtube_transcript: "youtube", channel_style: "dossier", telegram_channel: "telegram",
  link_marker_add: "link", link_marker_update: "link", link_marker_remove: "link", link_marker_list: "link",
  web_research: "globe", research_save: "research", research_list: "research", style_dna: "dossier", media_analyze_style: "dossier", ideas_save: "star",
  ideas_list: "star", research_job: "research", gaze_status: "research", idea_check: "star", content_plan: "list", channel_report: "youtube",
  WebSearch: "search", WebFetch: "globe", Read: "file", Write: "file", Edit: "file", Glob: "search", Grep: "search", Bash: "command", PowerShell: "command",
  tools_ffmpeg: "wand", tools_ffprobe: "info", ToolSearch: "search", editor_status: "list", editor_focus: "monitor", editor_recent_activity: "list",
  heads_list: "heads", gargona_guide: "learn", selection_set: "cursor", playback_seek: "play", playback_play: "play", playback_pause: "pause", TodoWrite: "list",
  graph_list: "ouroboros", graph_catalog: "ouroboros", graph_get: "ouroboros", graph_create: "ouroboros", graph_save_recipe: "ouroboros", graph_estimate: "ouroboros",
  graph_run: "play", graph_step: "play", graph_status: "ouroboros", graph_cancel: "stop", graph_resume: "play",
};

type HeadKind = "image" | "editImage" | "voice" | "music" | "sfx" | "video" | "3d" | "code" | "look" | "check";

function headKind(tool: string): HeadKind | null {
  const t = tool.toLowerCase();
  if (/(^|_)(get_job|job|jobs|task|tasks|status|list|balance|check|help|info|search|history|cancel|recent|download|preview_list)(_|$)/.test(t) && !/generate|create|make/.test(t)) return "check";
  if (/edit_image|image_to_image|inpaint|upscale/.test(t)) return "editImage";
  if (/execute|run_code|blender_code|script/.test(t)) return "code";
  if (/look|screenshot|get_result|scene_info|observe/.test(t)) return "look";
  if (/music|compose|song/.test(t)) return "music";
  if (/sfx|sound_effect|sound/.test(t)) return "sfx";
  if (/speech|voice|tts|dub/.test(t)) return "voice";
  if (/video|animate/.test(t)) return "video";
  if (/model|3d|mesh|rig|texture|retopo|studio_generate/.test(t)) return "3d";
  if (/image|picture|photo|draw/.test(t)) return "image";
  return null;
}

const HEAD_ICON: Record<HeadKind, IconName> = { image: "headImage", editImage: "headImage", voice: "headVoice", music: "headMusic", sfx: "headSounds", video: "headVideo", "3d": "head3d", code: "command", look: "gaze", check: "heads" };

/** Research tools that read only, unless asked to save: idea_check is a service step without save. */
function serviceByInput(n: string, input: any): boolean {
  return n === "idea_check" && input?.save !== true;
}

/** …and change the project only then: idea_check with save, channel_report given CSV paths (research.channelImport). */
function mutatesByInput(n: string, input: any): boolean {
  if (n === "idea_check") return input?.save === true;
  if (n === "channel_report") return Array.isArray(input?.paths) && input.paths.length > 0 && input?.source !== "oauth";
  return false;
}

export function areaOf(t: Pick<StepTool, "name"> & { input?: unknown }): Area {
  const server = headServer(t.name);
  if (server) return headKind(t.name.split("__").pop() || "") === "check" ? "service" : "heads";
  const n = shortName(t.name);
  if (SERVICE.has(n) || serviceByInput(n, t.input)) return "service";
  return AREA[n] || (n.startsWith("timeline_") ? "edit" : "files");
}

/** The step layer has its own words for this tool (a Gargona tool with labels, or a head call). */
export function hasStepWords(name: string): boolean {
  if (headServer(name)) return true;
  const n = shortName(name);
  return [n, `${n}.ing`, `${n}.none`].some((k) => tr(sm, k) !== k);
}

export function isService(t: Pick<StepTool, "name"> & { input?: unknown }): boolean {
  return areaOf(t) === "service";
}

export function mutates(t: Pick<StepTool, "name"> & { input?: unknown }): boolean {
  const n = shortName(t.name);
  return MUTATES.has(n) || mutatesByInput(n, t.input);
}

export function iconOf(t: Pick<StepTool, "name">): IconName {
  const server = headServer(t.name);
  if (server) {
    const k = headKind(t.name.split("__").pop() || "");
    return k ? HEAD_ICON[k] : "heads";
  }
  return ICON[shortName(t.name)] || "dot";
}

/** Status word for the header while a tool runs (§5.6). */
export function busyKindOf(t: Pick<StepTool, "name">): "editing" | "looking" | "listening" | "reading" | "creating" | "thinking" {
  switch (areaOf(t)) {
    case "edit":
    case "board":
    case "project":
      return "editing";
    case "look":
      return "looking";
    case "listen":
      return "listening";
    case "research":
    case "files":
      return "reading";
    case "motion":
    case "heads":
    case "media":
      return "creating";
    default:
      return "thinking";
  }
}

/** Translate a key computed at run time (unknown keys come back as the key itself). */
export function tr(m: { t: unknown }, key: string, params?: Record<string, unknown>): string {
  return (m.t as (k: string, p?: Record<string, unknown>) => string)(key, params);
}

// ─────────────────────────────────────────────────────────── names and params

const fileOf = (s: unknown) => String(s || "").split(/[\\/]/).pop() || "";
const hostOf = (u: unknown) => {
  try {
    return new URL(String(u)).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const clip1 = (s: unknown, n = 28) => {
  const v = String(s ?? "").replace(/\s+/g, " ").trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};

function findClip(p: Project | null, id: unknown): { clip: Clip; track: Track } | null {
  if (!p || typeof id !== "string") return null;
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { clip, track };
  }
  return null;
}

const mediaName = (p: Project | null, id: unknown) => (p && typeof id === "string" ? p.media.find((m) => m.id === id)?.name : undefined);
const trackName = (p: Project | null, id: unknown) => (p && typeof id === "string" ? p.tracks.find((t) => t.id === id)?.name : undefined);

/** Human time in the editor's mode (Human 0:12,3 or Pro 00:00:12:08). */
export function clock(sec: number): string {
  const s = getState();
  return fmtClock(sec, s.project?.fps || 30, timeMode(s.prefs));
}

/** Seconds as «4,2 с» / «4.2 s» (non-breaking space before the unit). */
export function seconds(sec: number): string {
  const lang = getLang();
  const v = Math.max(0, sec || 0);
  if (v >= 60) {
    const m = Math.floor(v / 60);
    const r = Math.round(v - m * 60);
    return `${fmt.withUnit(lang, m, bm.t("unit.min"), 0)} ${fmt.withUnit(lang, r, bm.t("unit.s"), 0)}`;
  }
  return fmt.withUnit(lang, v, bm.t("unit.s"), v < 10 ? 1 : 0);
}

/** The effect's name («Наезд»); undefined when the type is not known (the label then says «эффект»). */
function effectLabel(type: unknown): string | undefined {
  const k = `fx.${String(type || "")}`;
  const s = tr(sm, k);
  return s === k ? String(type || "") || undefined : s;
}

function findEffect(p: Project | null, effectId: unknown): { type: string; clip: Clip } | null {
  if (!p || typeof effectId !== "string") return null;
  for (const t of p.tracks) for (const c of t.clips) for (const e of c.effects || []) if (e.id === effectId) return { type: e.type, clip: c };
  return null;
}

const PROP_OF: Record<string, string> = { volume: "volume", gain: "volume", speed: "speed", fadeIn: "fadeIn", fadeOut: "fadeOut", name: "name", style: "style", text: "text", content: "text", x: "transform", y: "transform", scale: "transform", rotation: "transform", position: "transform", transform: "transform", opacity: "opacity" };

const SKILL_NAME: Record<string, string> = { director: "skill.director", "motion-design": "skill.motion", "editing-craft": "skill.editing", sound: "skill.sound", references: "skill.references" };

export function skillName(topic: unknown): string {
  const k = SKILL_NAME[String(topic || "director")];
  return k ? tr(bm, k) : String(topic || "");
}

function parseJson(s: unknown): any {
  if (typeof s !== "string") return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function filesLabel(paths: unknown): string | undefined {
  const list = Array.isArray(paths) ? paths.map(fileOf).filter(Boolean) : [];
  if (!list.length) return undefined;
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]}, ${list[1]}`;
  return sm.t("name.andMore", { name: list[0], n: list.length - 1 });
}

interface Params {
  name?: string;
  time?: string;
  text?: string;
  head?: string;
  /** fallback object noun («клип», «файл») when the target has no name */
  noun?: string;
}

function paramsOf(t: StepTool, p: Project | null): Params {
  const n = shortName(t.name);
  const i = t.input || {};
  const out: Params = {};
  const c = findClip(p, i.clipId ?? (Array.isArray(i.clipIds) ? i.clipIds[0] : undefined));
  if (c) out.name = c.clip.name;
  else if (i.clipId || i.clipIds) out.noun = sm.t("name.clip");
  const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);
  switch (n) {
    case "project_new":
    case "graph_create":
      out.name = i.name ? clip1(i.name, 36) : undefined;
      break;
    case "graph_save_recipe":
      out.name = i.graph?.name ? clip1(i.graph.name, 36) : undefined;
      break;
    case "project_open":
      out.name = fileOf(i.path).replace(/\.gargona$/i, "") || undefined;
      break;
    case "media_import":
      out.name = filesLabel(i.paths);
      out.noun = sm.t("name.file");
      break;
    case "media_detect_silence":
    case "media_detect_scenes":
    case "media_frames":
    case "media_transcribe":
    case "media_beats":
      out.name = mediaName(p, i.mediaId);
      break;
    case "media_analyze_style":
      out.name = mediaName(p, i.mediaId) || fileOf(i.path) || undefined;
      break;
    case "media_find_text":
    case "youtube_search":
    case "WebSearch":
      out.text = i.query ? clip1(i.query, 32) : undefined;
      break;
    case "timeline_remove_words": {
      const w: string[] = Array.isArray(i.words) ? i.words.map(String) : [];
      out.text = w.length ? (w.length > 4 ? `${w.slice(0, 4).join(", ")}…` : w.join(", ")) : undefined;
      break;
    }
    case "timeline_look":
    case "playback_seek":
    case "timeline_split_clip":
    case "timeline_split_all":
    case "notes_add": {
      const v = num(i.time) ?? (n === "timeline_look" ? num(Number(String(t.result || "").match(/at (\d+(?:\.\d+)?)s/)?.[1])) : undefined);
      out.time = v !== undefined ? clock(v) : n === "timeline_look" ? clock(getState().playhead) : undefined;
      break;
    }
    case "notes_look": {
      const note = (p?.notes || []).find((x: any) => x && x.id === i.noteId);
      const v = note ? note.time : num(Number(String(t.result || "").match(/note at (\d+(?:\.\d+)?)s/)?.[1]));
      out.time = v !== undefined && !isNaN(v) ? clock(v) : undefined;
      break;
    }
    case "timeline_add_clip": {
      out.name = i.name ? clip1(i.name) : mediaName(p, i.mediaId);
      out.noun = sm.t("name.file");
      const v = num(i.start);
      out.time = v !== undefined ? clock(v) : undefined;
      break;
    }
    case "timeline_move_clip": {
      const v = num(i.start) ?? num(i.time);
      out.time = v !== undefined ? clock(v) : undefined;
      break;
    }
    case "timeline_add_text":
      out.text = i.content || i.text ? clip1(i.content ?? i.text, 26) : undefined;
      break;
    case "timeline_remove_range": {
      const a = num(i.start);
      const b = num(i.end);
      out.text = a !== undefined && b !== undefined ? `${clock(a)}–${clock(b)}` : undefined;
      break;
    }
    case "timeline_remove_ranges": {
      // «Вырезал 0,5 с»: how much came out (the result, or the activity log's summary)
      const sec = num(i.removedSeconds) ?? num(Number(parseJson(t.result)?.removedSeconds));
      out.text = sec !== undefined && sec > 0 ? seconds(sec) : undefined;
      break;
    }
    case "media_transcript_edit":
      out.text = typeof i.text === "string" && i.text.trim() ? clip1(i.text, 24) : undefined;
      break;
    case "project_duplicate":
    case "projects_create": {
      const nm = typeof i.name === "string" && i.name ? i.name : parseJson(t.result)?.name;
      out.name = nm ? clip1(nm, 36) : undefined;
      break;
    }
    case "timeline_add_track":
      out.name = i.name ? clip1(i.name) : i.kind ? tr(sm, `kind.${i.kind}`) : undefined;
      break;
    case "timeline_set_track":
      out.name = trackName(p, i.trackId) || (i.name ? clip1(i.name) : undefined);
      break;
    case "timeline_set_clip": {
      const keys = Object.keys(i).filter((k) => k !== "clipId");
      const props = [...new Set(keys.map((k) => PROP_OF[k] || "settings"))].map((k) => tr(sm, `prop.${k}`));
      out.text = props.length ? props.slice(0, 3).join(", ") : undefined;
      break;
    }
    case "timeline_add_effect":
      out.text = effectLabel(i.type);
      break;
    case "timeline_set_effect":
    case "timeline_remove_effect": {
      const fx = findEffect(p, i.effectId);
      out.text = fx ? effectLabel(fx.type) : i.type ? effectLabel(i.type) : undefined;
      if (fx && !out.name) out.name = fx.clip.name;
      break;
    }
    case "markers_add":
      out.text = i.label ? clip1(i.label, 24) : undefined;
      break;
    case "export_start":
      out.name = fileOf(i.outputPath) || undefined;
      break;
    case "gargona_guide":
      out.text = skillName(i.topic);
      break;
    case "storyboard_add_shot":
      out.text = i.title ? clip1(i.title, 26) : undefined;
      break;
    case "motion_create":
      out.name = i.name ? clip1(i.name) : undefined;
      break;
    case "motion_from_template":
      out.name = i.name ? clip1(i.name) : i.template ? clip1(String(i.template).replace(/[-_]+/g, " ")) : undefined;
      break;
    case "motion_update":
      out.name = mediaName(p, i.mediaId);
      break;
    case "web_research":
    case "WebFetch":
      out.name = hostOf(i.url) || undefined;
      break;
    case "Read":
    case "Write":
    case "Edit":
      out.name = fileOf(i.file_path || i.path) || undefined;
      break;
  }
  if (out.name === "") out.name = undefined;
  return out;
}

/** First translation in `keys` that exists and has every placeholder filled. */
function pick(keys: string[], params: Record<string, unknown>): string | null {
  for (const k of keys) {
    const s = tr(sm, k, params);
    if (s === k || /\{\w+\}/.test(s)) continue;
    return s;
  }
  return null;
}

/** Words of a tool name for heads we do not know («generate_image» → «generate image»). */
const words = (s: string) => s.replace(/^mcp__.+?__/, "").replace(/[-_]+/g, " ").trim();

/**
 * The step in a creator's words. `form`: done (past), ing (running), many (repeats collapsed;
 * per-instance details like the time are left out).
 */
export function stepLabel(t: StepTool, form: Form = t.status === "running" ? "ing" : "done", project: Project | null = getState().project): string {
  if (form === "fail") return failLabel(t, project);
  if (t.label && form !== "ing") return t.label;
  const server = headServer(t.name);
  if (server) {
    const head = headLabel(server);
    const kind = headKind(t.name.split("__").pop() || "");
    const base = kind ? `head.${kind}` : "head.other";
    return pick(form === "ing" ? [`${base}.ing`] : [base], { head, text: words(t.name) }) || `${head}: ${words(t.name)}`;
  }
  const n = shortName(t.name);
  const p = paramsOf(t, project);
  const i = t.input || {};
  if (form !== "ing") {
    if (n === "timeline_auto_cut_silence" && t.status === "done") {
      const r = parseJson(t.result);
      const cuts = Number(r?.cuts ?? String(t.result || "").match(/"cuts"\s*:\s*(\d+)/)?.[1]);
      const sec = Number(r?.removedSeconds ?? String(t.result || "").match(/"removedSeconds"\s*:\s*([\d.]+)/)?.[1]);
      if (cuts > 0 && isFinite(sec)) return sm.t("cutPauses", { n: cuts, text: seconds(sec) });
    }
    if (n === "storyboard_set" && Array.isArray(i.shots) && i.shots.length) return sm.t("shots", { n: i.shots.length });
    if (n === "media_beats" && t.status === "done") {
      const bpm = Number(parseJson(t.result)?.bpm ?? String(t.result || "").match(/"bpm"\s*:\s*([\d.]+)/)?.[1]);
      if (bpm > 0) return sm.t("beats", { text: String(Math.round(bpm)) });
    }
    if (n === "storyboard_update_shot" && i.mediaId) return sm.t("storyboard_attach");
  }
  const withNoun = p.noun && !p.name ? { ...p, name: p.noun } : p;
  const keys =
    form === "ing"
      ? [[`${n}.ing`, p], [`${n}.ing`, withNoun], [`${n}.none`, p]]
      : form === "many"
        ? [[`${n}.many`, p], [`${n}.none`, p], [n, p], [`${n}.many`, withNoun], [n, withNoun]]
        : [[n, p], [`${n}.none`, p], [`${n}.many`, p], [n, withNoun], [`${n}.many`, withNoun]];
  for (const [k, params] of keys as [string, Params][]) {
    const s = pick([k], params as Record<string, unknown>);
    if (s) return s;
  }
  // A tool this layer does not know yet: its words, never an id.
  return words(n).replace(/^\w/, (c) => c.toUpperCase());
}

// ─────────────────────────────────────────────────────────── failed steps (§7.1)

/** RU: a past-tense verb first («Добавил», «Нашёл», «Принёс»). */
const RU_PAST = /^[А-ЯЁа-яё]+(?:л|ла|ло|ли|лся|лась|лось|лись|ёс|ёк)$/;

/** EN: past-tense first words of the step labels → base form («Added» → «add»). */
const EN_BASE: Record<string, string> = {
  added: "add", adjusted: "adjust", analysed: "analyse", analyzed: "analyze", assembled: "assemble", attached: "attach", brought: "bring", browsed: "browse",
  cancelled: "cancel", changed: "change", estimated: "estimate", checked: "check", closed: "close", created: "create", cut: "cut", designed: "design", edited: "edit", found: "find", fixed: "fix",
  got: "get", imported: "import", inspected: "inspect", left: "leave", looked: "look", made: "make", moved: "move", opened: "open", paused: "pause",
  placed: "place", planned: "plan", processed: "process", ran: "run", read: "read", redid: "redo", refined: "refine", removed: "remove", rendered: "render",
  resolved: "resolve", resumed: "resume", saved: "save", searched: "search", selected: "select", set: "set", started: "start", stopped: "stop", studied: "study", transcribed: "transcribe",
  trimmed: "trim", undid: "undo", updated: "update", voiced: "voice", watched: "watch", wrote: "write", split: "split", put: "put", took: "take", gave: "give",
};

/** «Добавил эффект…» → «Не добавил эффект…»; null when the label does not start with a verb. */
function negRu(s: string): string | null {
  const m = s.match(/^(\S+)(.*)$/s);
  if (!m || !RU_PAST.test(m[1])) return null;
  return `Не ${m[1].toLowerCase()}${m[2]}`;
}

/** «Effekt qoʻshildi: talk.mp4» → «Effekt qoʻshilmadi: talk.mp4» (quoted names are left alone). */
function negUz(s: string): string | null {
  const re = /«[^»]*»|([\p{L}ʻʼ]+?[ln])di(?=$|[\s:,.·—)])/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (!m[1]) continue;
    return `${s.slice(0, m.index)}${m[1]}madi${s.slice(m.index + m[0].length)}`;
  }
  return null;
}

/** «Added Vignette to talk.mp4» → «Couldn’t add Vignette to talk.mp4». */
function negEn(s: string): string | null {
  const m = s.match(/^(\S+)(.*)$/s);
  const base = m && EN_BASE[m[1].toLowerCase()];
  return base ? `Couldn’t ${base}${m![2]}` : null;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * A step that failed, was refused or was stopped, in the past and negated («Не добавил эффект «Виньетка» на
 * talk.mp4», «Couldn’t add Vignette to talk.mp4»): never the present tense, which is for running steps.
 */
export function failLabel(t: StepTool, project: Project | null = getState().project): string {
  if (t.label) return t.label; // another client's failed action, already worded by the activity log
  const done = stepLabel({ ...t, status: "done" }, "done", project);
  const lang = getLang();
  const neg = lang === "ru" ? negRu : lang === "uz" ? negUz : negEn;
  const state = lowerFirst(bm.t(t.status === "denied" ? "step.denied" : t.status === "stopped" ? "step.stopped" : "step.failed"));
  const server = headServer(t.name);
  const k = server ? done.indexOf(": ") : -1;
  if (k > 0) {
    // «GPT Image: сделал изображение» → «GPT Image: не сделал изображение»
    const head = done.slice(0, k);
    const body = done.slice(k + 2);
    const n = neg(body);
    return n ? `${head}: ${lowerFirst(n)}` : bm.t("step.failHead", { head, state, text: body });
  }
  return neg(done) ?? bm.t("step.failAny", { state: state.charAt(0).toUpperCase() + state.slice(1), label: done });
}

/** Key for collapsing repeats: same tool on the same target. */
export function repeatKey(t: StepTool): string {
  const i = t.input || {};
  return `${t.name}|${i.clipId ?? i.mediaId ?? i.trackId ?? ""}|${t.status === "error" || t.status === "denied" ? t.id : t.status}`;
}

/** Where a step points in the editor: a clip to select, a time to seek, or nothing. */
export function stepTarget(t: StepTool, project: Project | null = getState().project): { clipId?: string; time?: number } | null {
  const i = t.input || {};
  const c = findClip(project, i.clipId ?? (Array.isArray(i.clipIds) ? i.clipIds[0] : undefined));
  const time = typeof i.time === "number" ? i.time : typeof i.start === "number" ? i.start : undefined;
  if (c) return { clipId: c.clip.id, time: time ?? c.clip.start };
  if (time !== undefined) return { time };
  return null;
}

// ─────────────────────────────────────────────────────────── errors

const ID_RE = /(?<![\w\\/.:-])[0-9a-f]{12}(?![\w\\/-]|\.\w)/g;

/** Engine errors creators meet most, in their words (the raw text stays behind «Как ответил Claude Code»). */
const KNOWN_ERRORS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/is locked on track (.+?)\.?$|^Track (.+?) is locked/i, (m) => sm.t("err.locked", { track: (m[1] || m[2] || "").replace(/^[«"“]|[»"”]$/g, "") })],
  [/\bis locked\b|\blocked track\b/i, () => sm.t("err.lockedAny")],
  [/^Clip not found|clip .* not found/i, () => sm.t("err.clipGone")],
  [/^Media not found/i, () => sm.t("err.mediaGone")],
  [/^Track not found/i, () => sm.t("err.trackGone")],
  [/^Effect not found/i, () => sm.t("err.fxGone")],
  [/^Unknown effect/i, () => sm.t("err.fxUnknown")],
  [/Split time is outside the clip/i, () => sm.t("err.splitOutside")],
  [/Not transcribed yet|No transcribed clips/i, () => sm.t("err.noTranscript")],
  [/Speech-to-text is not installed/i, () => sm.t("err.noStt")],
  [/has no video\b/i, () => sm.t("err.noVideo")],
  [/has no audio\b|No unlocked clips with audio/i, () => sm.t("err.noAudio")],
  [/is too short to place/i, () => sm.t("err.tooShort")],
  [/Cannot move an? \w+ clip to an? \w+ track|must go on an? \w+ track|Cannot add media to a text track/i, () => sm.t("err.wrongTrack")],
  [/An export to .* is already running/i, () => sm.t("err.exportBusy")],
  [/ENOSPC|no space left|disk (?:is )?full/i, () => sm.t("err.disk")],
  [/ENOENT|no such file/i, () => sm.t("err.fileMissing")],
  [/no audio or video streams|Invalid data found|unsupported (?:format|codec|file)|could not (?:read|decode)/i, () => sm.t("err.media")],
  [/ETIMEDOUT|timed? ?out\b/i, () => sm.t("err.timeout")],
  [/ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed|network error/i, () => sm.t("err.network")],
];

/** A failed step's result in plain words: no protocol prefixes, no stack, no ids. */
export function humanError(t: StepTool, project: Project | null = getState().project): string {
  const raw = rawError(t, project);
  if (t.note) return raw; // a refusal already explains itself
  for (const [re, say] of KNOWN_ERRORS) {
    const m = raw.match(re);
    if (m) return say(m);
  }
  return raw;
}

/** The error as Claude Code reported it, cleaned of protocol prefixes, stacks and ids. */
export function rawError(t: StepTool, project: Project | null = getState().project): string {
  let s = String(t.note || t.result || "").trim();
  const j = parseJson(s);
  if (j && typeof j === "object") s = String(j.error || j.message || j.reason || s);
  s = s
    .replace(/^MCP error -?\d+:\s*/i, "")
    .replace(/^Error executing tool [\w-]+:\s*/i, "")
    .replace(/^(Error|Ошибка):\s*/i, "")
    .replace(/<\/?tool_use_error>/g, "")
    .replace(/\n\s+at .*$/gs, "")
    .replace(/\b[\w.]+ failed:\s*/i, "")
    .trim();
  const names = new Map<string, string>();
  if (project) {
    for (const m of project.media) names.set(m.id, `«${m.name}»`);
    for (const tr of project.tracks) {
      names.set(tr.id, tr.name);
      for (const c of tr.clips) names.set(c.id, `«${c.name}»`);
    }
  }
  s = s.replace(ID_RE, (id) => names.get(id) || "…");
  if (!s) return bm.t("step.noReason");
  return s.length > 280 ? `${s.slice(0, 277)}…` : s;
}

// ─────────────────────────────────────────────────────────── frames Claude looked at

export interface GazeFrame {
  id: string;
  path: string;
  /** timeline time the frame shows (seekable), when known */
  time?: number;
  toolId: string;
}

const LOOK_TOOLS = /^(timeline_look|notes_look|media_frames|motion_look|editor_screenshot)$/;

function mediaTimeToTimeline(p: Project | null, mediaId: unknown, t: number): number | undefined {
  if (!p || typeof mediaId !== "string") return undefined;
  for (const tr of p.tracks)
    for (const c of tr.clips) {
      if (c.mediaId !== mediaId) continue;
      const speed = c.speed || 1;
      const end = c.inPoint + c.duration * speed;
      if (t >= c.inPoint - 0.001 && t <= end + 0.001) return c.start + (t - c.inPoint) / speed;
    }
  return undefined;
}

/** Frames of look tools in a turn, oldest first, with the timeline time when it can be known. */
export function gazeFrames(items: readonly StepTool[], project: Project | null = getState().project): GazeFrame[] {
  const out: GazeFrame[] = [];
  for (const t of items) {
    if (!t.images?.length) continue;
    const n = shortName(t.name);
    if (!LOOK_TOOLS.test(n) && !headServer(t.name)) continue;
    const i = t.input || {};
    const res = String(t.result || "");
    const times = [...res.matchAll(/at (\d+(?:\.\d+)?)s/g)].map((m) => Number(m[1]));
    t.images.forEach((path, k) => {
      let time: number | undefined;
      if (n === "timeline_look") time = typeof i.time === "number" ? i.time : times[0];
      else if (n === "notes_look") time = (project?.notes || []).find((x: any) => x && x.id === i.noteId)?.time ?? times[0];
      else if (n === "media_frames" || n === "motion_look") {
        const src = Array.isArray(i.times) && typeof i.times[k] === "number" ? i.times[k] : times[k];
        if (typeof src === "number") time = mediaTimeToTimeline(project, i.mediaId, src);
      }
      out.push({ id: `${t.id}:${k}`, path, time: typeof time === "number" && isFinite(time) ? time : undefined, toolId: t.id });
    });
  }
  return out.slice(-24);
}
