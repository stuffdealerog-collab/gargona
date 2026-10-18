// What the cloud brain may run on its own: the "Fast" toolset and the cloud version of decideTool.
//
// The desktop Brain (src/main/brain.ts) runs the creator's own Claude and decides per autonomy tier.
// The cloud brain runs on OUR account, so it is narrower: only Gargona's editing tools that the Fast
// mode needs, never delete / account / money / publishing / messaging tools (NEVER_TOOL, kept in sync
// with the desktop list by a test), network addresses only from the creator, and file paths only
// inside the folders the task was given.
import path from "node:path";

/**
 * Tool names Gargona never approves on its own: destructive, account, money, publishing, messaging and
 * secret tools. Same pattern as NEVER_TOOL in src/main/brain.ts (test/policy.test.ts checks that).
 */
export const NEVER_TOOL =
  /(^|_)(delete|deletes|destroy|drop|purge|trash|erase|wipe|revoke|publish|unpublish|phone|phones|sms|outbound|call|calls|send_email|send_message|send_sms|invite|transfer_to|transfer_ownership|purchase|buy|payment|payments|billing|subscribe|subscription|unsubscribe|share|sharing|secret|secrets|credential|credentials|password|passwords|api_key|api_keys|deploy|deploys|deployment|deployments|webhook|webhooks|mcp_server|mcp_servers|permission|permissions|oauth)(_|$)/i;

/**
 * The Fast-mode toolset (note 02 §2: a whole video from a prompt or files, 2-3 drafts, edits by
 * phrases). Left out on purpose: the editor window (editor_screenshot, editor_focus, playback_play /
 * pause), verbose dumps (project_get), opening arbitrary files (project_open), raw FFmpeg
 * (tools_ffmpeg, tools_ffprobe), the creator's own MCP heads (heads_list: not connected to the cloud
 * in v0), YouTube and Telegram research (variant C: nothing is downloaded inside Gargona; Telegram data
 * never goes to Claude, decision 13 №40) and token-heavy web research.
 */
export const FAST_TOOLSET: readonly string[] = [
  "brand_set",
  "captions_generate",
  "editor_recent_activity",
  "editor_status",
  "export_cancel",
  "export_start",
  "export_status",
  "gargona_guide",
  "history_redo",
  "history_undo",
  "job_result",
  "markers_add",
  "markers_remove",
  "media_analyze_style",
  "media_beats",
  "media_detect_scenes",
  "media_detect_silence",
  "media_find_text",
  "media_frames",
  "media_import",
  "media_import_url",
  "media_transcribe",
  "media_transcript_edit",
  "montage_beat_sync",
  "motion_create",
  "motion_export",
  "motion_from_template",
  "motion_get",
  "motion_look",
  "motion_templates",
  "motion_update",
  "notes_add",
  "notes_list",
  "notes_look",
  "notes_resolve",
  "playback_seek",
  "project_duplicate",
  "project_new",
  "project_save",
  "project_settings",
  "project_workspace",
  "refs_add",
  "refs_list",
  "refs_remove",
  "selection_set",
  "storyboard_add_shot",
  "storyboard_assemble",
  "storyboard_get",
  "storyboard_remove_shot",
  "storyboard_set",
  "storyboard_update_shot",
  "timeline_add_clip",
  "timeline_add_clips",
  "timeline_add_effect",
  "timeline_add_text",
  "timeline_add_track",
  "timeline_auto_cut_silence",
  "timeline_close_gaps",
  "timeline_look",
  "timeline_move_clip",
  "timeline_remove_clip",
  "timeline_remove_effect",
  "timeline_remove_range",
  "timeline_remove_ranges",
  "timeline_remove_words",
  "timeline_set_clip",
  "timeline_set_effect",
  "timeline_set_track",
  "timeline_split_all",
  "timeline_split_clip",
  "timeline_transcript",
  "timeline_trim_clip",
];

/** Routine tasks on Haiku 5.5 (transcript clean-up, first-pass frame triage, descriptions): read-mostly. */
export const ROUTINE_TOOLSET: readonly string[] = [
  "editor_status",
  "job_result",
  "media_detect_scenes",
  "media_find_text",
  "media_frames",
  "media_transcript_edit",
  "notes_list",
  "refs_list",
  "storyboard_get",
  "timeline_transcript",
];

/**
 * How a checked input field is judged:
 *   read     — a file the tool reads: an absolute path inside the task's folders;
 *   write    — a file the tool creates or overwrites: an absolute path inside the folders the task may write to;
 *   idOrPath — an id, or (when it looks like a path) a file the tool reads;
 *   url      — a web address: only one the creator gave, or a data: URL;
 *   params   — free JSON handed to a motion composition: every absolute path in it becomes readable
 *              by the composition (src/main/motion-host.ts pathsIn), so each must be inside the folders.
 */
export type FieldKind = "read" | "write" | "idOrPath" | "url" | "params";

export interface FieldRule {
  /** "key", or "list[].key" for a key of each item of a list. */
  field: string;
  kind: FieldKind;
}

/**
 * Every Fast-mode input that names a file, a folder or a web address (test/policy.test.ts scans the
 * zod shapes in src/mcp and fails when a path / URL field of a Fast tool is missing here).
 */
export const CHECKED_FIELDS: Readonly<Record<string, readonly FieldRule[]>> = {
  brand_set: [{ field: "logoPath", kind: "read" }],
  captions_generate: [{ field: "params", kind: "params" }],
  export_start: [{ field: "outputPath", kind: "write" }],
  media_analyze_style: [
    { field: "path", kind: "read" },
    { field: "compareTo", kind: "idOrPath" },
  ],
  media_import: [{ field: "paths", kind: "read" }],
  media_import_url: [{ field: "urls", kind: "url" }],
  motion_create: [{ field: "params", kind: "params" }],
  motion_export: [{ field: "outputPath", kind: "write" }],
  motion_from_template: [{ field: "params", kind: "params" }],
  motion_update: [{ field: "params", kind: "params" }],
  project_save: [{ field: "path", kind: "write" }],
  refs_add: [
    { field: "items[].path", kind: "read" },
    { field: "items[].url", kind: "url" },
  ],
  // Text styles take no files today (the renderer picks the font itself); checked anyway, so a style
  // key that someday names an image or a font cannot open a file outside the project.
  timeline_add_clips: [{ field: "items[].style", kind: "params" }],
  timeline_set_clip: [{ field: "style", kind: "params" }],
};

export interface ToolScope {
  /** Folders the brain may read from (project, media, workspace). Paths outside are refused. */
  roots?: string[];
  /** Folders the brain may write into (the project's workspace). Output paths outside are refused. */
  writeRoots?: string[];
  /** Exact web addresses the creator gave (normalized). */
  urls: Set<string>;
}

export type Decision = { allow: true } | { allow: false; message: string };

const ALLOW: Decision = { allow: true };
const deny = (message: string): Decision => ({ allow: false, message });

/** The values of a field ("key" or "list[].key"), flattened when a value is a list. */
function valuesAt(input: Record<string, unknown>, field: string): unknown[] {
  const [head, rest] = field.split("[].");
  const v = input[head];
  if (rest !== undefined) return Array.isArray(v) ? v.flatMap((item) => (item && typeof item === "object" ? valuesAt(item as Record<string, unknown>, rest) : [])) : [];
  return Array.isArray(v) ? v : [v];
}

/** The engine's test for a path a composition may then read (src/main/motion-host.ts ABS_PATH). */
const GRANTING_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/;
const PARAMS_DEPTH = 32;

/** Strings in a params value that the engine would treat as paths, or null when it is nested too deep to check. */
function grantingPaths(v: unknown, out: string[] = [], depth = 0): string[] | null {
  if (v == null) return out;
  if (depth > PARAMS_DEPTH) return null;
  if (typeof v === "string") {
    if (GRANTING_PATH.test(v) || GRANTING_PATH.test(v.trimStart())) out.push(v);
    return out;
  }
  const items = Array.isArray(v) ? v : typeof v === "object" ? Object.values(v as Record<string, unknown>) : [];
  for (const x of items) if (!grantingPaths(x, out, depth + 1)) return null;
  return out;
}

/** An id ("dna_3f2a") rather than a path: no separator, no drive, no scheme, no file extension of a JSON file. */
const looksLikePath = (s: string) => /[\\/]|^[a-zA-Z]:|^~|^file:|\.json$/i.test(s.trim());

/**
 * The cloud permission policy. `toolset` is the task's list (FAST_TOOLSET or ROUTINE_TOOLSET); a tool
 * outside it, or matching NEVER_TOOL, is refused whatever its input.
 */
export function decideCloudTool(name: string, input: unknown, scope: ToolScope, toolset: readonly string[]): Decision {
  const words = name.replace(/_/g, " ");
  if (NEVER_TOOL.test(name)) return deny(`${words}: Gargona never runs delete, account, payment, publishing or messaging tools on its own.`);
  if (!toolset.includes(name)) return deny(`${words} is not available to the cloud brain. The creator can do it in Gargona directly.`);
  const inp = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const readRoots = [...(scope.roots || []), ...(scope.writeRoots || [])];
  const readable = (p: string): Decision | null => {
    if (!isAbsolutePath(p)) return deny(`${words}: ${p} is not an absolute path. Use absolute paths inside the project's folders (project_workspace gives the folder for new files).`);
    if (!pathAllowed(p, readRoots)) return deny(`${words}: ${p} is outside the project's folders. Use project_workspace for files the task creates.`);
    return null;
  };
  for (const rule of CHECKED_FIELDS[name] || []) {
    const values = valuesAt(inp, rule.field);
    if (rule.kind === "params") {
      for (const v of values) {
        const paths = grantingPaths(v);
        if (!paths) return deny(`${words}: params are nested too deeply to check. Keep them flat.`);
        for (const p of paths) {
          const d = readable(p);
          if (d) return d;
        }
      }
      continue;
    }
    for (const v of values) {
      if (typeof v !== "string" || !v.trim()) continue;
      if (rule.kind === "url") {
        if (!urlAllowed(v, scope.urls)) return deny(`${words}: ${v} did not come from the creator. Only addresses the creator gave are opened.`);
      } else if (rule.kind === "write") {
        if (!isAbsolutePath(v)) return deny(`${words}: ${v} is not an absolute path. Save new files under the folder project_workspace gives.`);
        if (!pathAllowed(v, scope.writeRoots)) return deny(`${words}: ${v} is outside the folders this task may write to. Save new files under the folder project_workspace gives.`);
      } else if (rule.kind === "read" || looksLikePath(v)) {
        const d = readable(v);
        if (d) return d;
      }
    }
  }
  return ALLOW;
}

type PathShape = "win" | "posix";

/**
 * The shape of an absolute path, or null when it is not one we can place: relative paths (Gargona
 * resolves them against its own working folder, not the project), drive-relative "C:x", root-relative
 * "\x", "~", file: URLs and Win32 device paths ("\\?\", "\\.\") are all refused. Paths are the
 * creator's (usually Windows) paths, judged by their own shape, not by the gateway's OS.
 */
function pathShape(p: string): PathShape | null {
  if (!p || p.includes("\0")) return null;
  if (/^[\\/]{2}[?.][\\/]/.test(p)) return null;
  if (/^[A-Za-z]:[\\/]/.test(p)) return "win";
  if (/^[\\/]{2}[^\\/]+[\\/][^\\/]+/.test(p)) return "win"; // UNC \\server\share
  if (p.startsWith("/") && !p.startsWith("//")) return "posix";
  return null;
}

export const isAbsolutePath = (p: string): boolean => pathShape(p) !== null;

/**
 * An absolute path inside one of the roots (Windows paths compared case-insensitively, ".." resolved).
 * Windows also drops trailing dots and spaces from a name, so a segment ending in one is refused
 * rather than guessed at.
 */
export function pathAllowed(p: string, roots: readonly string[] | undefined): boolean {
  const shape = pathShape(p);
  if (!shape || !roots?.length) return false;
  const win = shape === "win";
  if (win && p.split(/[\\/]/).some((s) => s !== "." && s !== ".." && /[. ]$/.test(s))) return false;
  const P = win ? path.win32 : path.posix;
  const cmp = (s: string) => (win ? P.resolve(s).toLowerCase() : P.resolve(s));
  const target = cmp(p);
  return roots.some((r) => {
    if (pathShape(r) !== shape) return false;
    const rel = P.relative(cmp(r), target);
    return rel === "" || (rel !== ".." && !rel.startsWith(".." + P.sep) && !P.isAbsolute(rel));
  });
}

/** data: URLs carry content the model wrote itself; every other address must be one the creator gave. */
export function urlAllowed(u: string, allowed: Set<string>): boolean {
  if (/^data:/i.test(u.trim())) return true;
  return allowed.has(normUrl(u));
}

export function normUrl(u: string): string {
  try {
    return new URL(u.trim()).href;
  } catch {
    return u.trim();
  }
}

const URL_RE = /\bhttps?:\/\/[^\s"'<>`)\]}]+/gi;
const EDITOR_CONTEXT_RE = /<editor_context>[\s\S]*?(?:<\/editor_context>|$)/gi;

/** The creator's own words: the editor's <editor_context> block (written by the editor, not by the creator) removed. */
export function creatorWords(text: string): string {
  return String(text || "").replace(EDITOR_CONTEXT_RE, " ");
}

/** Web addresses in the creator's words (trailing punctuation dropped), normalized. */
export function urlsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of creatorWords(text).matchAll(URL_RE)) out.add(normUrl(m[0].replace(/[.,;:!?]+$/, "")));
  return [...out];
}
