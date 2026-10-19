// What the cloud brain may run on its own: the "Fast" toolset and the cloud version of decideTool.
//
// The desktop Brain (src/main/brain.ts) runs the creator's own Claude and decides per autonomy tier.
// The cloud brain runs on OUR account, so it is narrower: only Gargona's editing tools that the Fast
// mode needs, never delete / account / money / publishing / messaging tools (NEVER_TOOL, kept in sync
// with the desktop list by a test), network addresses only from the creator, and file paths only
// inside the folders the task was given.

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

/**
 * The «Быстрый» run (E10.1, stream 1: src/mcp/studio-tools.ts FAST_TOOLS, engine src/engine/fast.ts):
 * the plan cards the creator sees and two drafts that differ by decisions. The Fast brain works with
 * the creator's own Claude and with the cloud brain v0 alike, so the cloud brain gets the run's tools
 * (a test keeps this list equal to stream 1's). None names a file: drafts are addressed by id or label.
 */
export const FAST_RUN_TOOLSET: readonly string[] = [
  "fast_choose",
  "fast_compare",
  "fast_draft_look",
  "fast_draft_new",
  "fast_draft_ready",
  "fast_draft_review",
  "fast_draft_show",
  "fast_draft_update",
  "fast_get",
  "fast_open_pro",
  "fast_plan",
  "fast_resume",
  "fast_start",
  "fast_step",
  "fast_stop",
];

/**
 * The Cloud head (E6.2; stream 1 registers its tools in src/mcp/cloud-tools.ts, CLOUD_TOOLS; a test
 * keeps this list equal to it): Gargona's built-in generation head on our gateway. Models, balance,
 * a job's status and cancelling a job cost nothing; a generation spends the creator's credits, so a
 * brain may start one only within the credits the creator allowed for the task
 * (ToolScope.cloudCredits), naming the model (its price is known before launch), and the app checks
 * the real price again before it calls the gateway (app-client.ts). Kinds as in note 03; the gateway's
 * registry has every kind since sprint 5a: video, image, voice, music, sound effects (sfx) and 3D (a .glb from an image).
 *
 * The money rule of the cloud brain (decision proposed by stream 5 in sprint 3 for note 13; the full
 * text is on CloudTaskRequest.cloudCredits in contract.ts): within the creator's explicit allowance
 * for this one task a generation runs without a question each time; above it only after the
 * creator's yes for that generation; no allowance (the default) means no generation at all. The
 * desktop's own Brain asks before every generation (src/main/brain.ts); the allowance is how the
 * creator says yes in advance, for one task.
 */
export const CLOUD_KINDS = ["image", "video", "voice", "music", "sfx", "3d"] as const;
export type CloudKind = (typeof CLOUD_KINDS)[number];
/**
 * Free Cloud head tools. cloud_fal_models / cloud_fal_schema (stream «cloud») read fal's catalogue and an
 * endpoint's input through the owner's local gateway only (contract A5, fal.any): elsewhere the editor
 * answers that they are not available, and they never spend.
 */
export const CLOUD_HEAD_FREE: readonly string[] = ["cloud_balance", "cloud_cancel", "cloud_fal_models", "cloud_fal_schema", "cloud_job", "cloud_models"];
export const CLOUD_HEAD_GENERATE: readonly string[] = CLOUD_KINDS.map((k) => `cloud_generate_${k}`);
export const CLOUD_HEAD_TOOLSET: readonly string[] = [...CLOUD_HEAD_FREE, ...CLOUD_HEAD_GENERATE].sort();

/** Creative tasks: the Fast toolset, the Fast run and the Cloud head (each offered only when the creator's editor lists its tools). */
export const CREATIVE_TOOLSET: readonly string[] = [...FAST_TOOLSET, ...FAST_RUN_TOOLSET, ...CLOUD_HEAD_TOOLSET].sort();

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
  /** A path of keys: "key", "list[].key" for a key of each item of a list, "object.key" inside an object. */
  field: string;
  kind: FieldKind;
}

/**
 * Every input of a creative tool that names a file, a folder or a web address (test/policy.test.ts
 * and test/cloud-head.test.ts scan the zod shapes in src/mcp and fail when one is missing here).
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
  // The Cloud head (src/mcp/cloud-tools.ts): images and videos it takes are the project's own media, an
  // asset or media id or a file inside the project (the app uploads them for the job). fal_input (model
  // "fal.any", the owner's local mode) is free-form: every absolute path at any depth must be readable.
  cloud_generate_image: [
    { field: "image", kind: "idOrPath" },
    { field: "refs", kind: "idOrPath" },
    { field: "fal_input", kind: "params" },
  ],
  cloud_generate_video: [
    { field: "image", kind: "idOrPath" },
    { field: "first_frame", kind: "idOrPath" },
    { field: "end_image", kind: "idOrPath" },
    { field: "last_frame", kind: "idOrPath" },
    { field: "refs", kind: "idOrPath" },
    { field: "audio", kind: "idOrPath" },
    { field: "video", kind: "idOrPath" },
    { field: "keyframes[].image", kind: "idOrPath" },
    { field: "control_video", kind: "idOrPath" },
    { field: "control_masks[].mask", kind: "idOrPath" },
    { field: "chain.from", kind: "idOrPath" },
    { field: "guide_video", kind: "idOrPath" },
    { field: "fal_input", kind: "params" },
  ],
  cloud_generate_voice: [{ field: "fal_input", kind: "params" }],
  cloud_generate_music: [{ field: "fal_input", kind: "params" }],
  cloud_generate_sfx: [{ field: "fal_input", kind: "params" }],
  // Image to 3D (sprint 5a): the picture and its extra views; stream «cloud» registers cloud_generate_3d
  // with these input names (image, refs), so the rule is in place before the tool is.
  cloud_generate_3d: [
    { field: "image", kind: "idOrPath" },
    { field: "refs", kind: "idOrPath" },
    { field: "fal_input", kind: "params" },
  ],
};

export interface ToolScope {
  /** Folders the brain may read from (project, media, workspace). Paths outside are refused. */
  roots?: string[];
  /** Folders the brain may write into (the project's workspace). Output paths outside are refused. */
  writeRoots?: string[];
  /** Exact web addresses the creator gave (normalized). */
  urls: Set<string>;
  /** Credits the creator allowed the brain to spend on Cloud head generations in this task (absent or 0: none). */
  cloudCredits?: number;
}

export type Decision = { allow: true } | { allow: false; message: string };

const ALLOW: Decision = { allow: true };
const deny = (message: string): Decision => ({ allow: false, message });

/** Lists nested deeper than this on the way to a checked field are refused rather than walked. */
const FIELD_LIST_DEPTH = 8;

/**
 * The values at a field path ("key", "list[].key", "object.key"). Lists are opened at every level,
 * marked in the path or not (`chain: [{ from }]` is checked like `chain: { from }`), and at the last
 * one unless `openLast` is false (free params keep their shape). `odd`: the input has another shape
 * on the way (a string or a number where an object holds the field, lists nested too deep), so the
 * caller refuses instead of skipping what it cannot see. The app runs this same check on the
 * creator's computer (app-client.ts), where no schema has validated the input before it.
 */
function valuesAt(input: Record<string, unknown>, field: string, openLast = true): { values: unknown[]; odd: boolean } {
  let odd = false;
  const open = (v: unknown, out: unknown[], depth = 0): void => {
    if (!Array.isArray(v)) out.push(v);
    else if (depth >= FIELD_LIST_DEPTH) odd = true;
    else for (const x of v) open(x, out, depth + 1);
  };
  const parts = field.split(".");
  let level: unknown[] = [input];
  parts.forEach((part, i) => {
    const key = part.endsWith("[]") ? part.slice(0, -2) : part;
    const next: unknown[] = [];
    for (const o of level) {
      if (o === null || o === undefined) continue;
      if (typeof o !== "object") {
        odd = true;
        continue;
      }
      const v = (o as Record<string, unknown>)[key];
      if (i < parts.length - 1 || openLast) open(v, next);
      else next.push(v);
    }
    level = next;
  });
  return { values: level, odd };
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
 * A path or address as the messages show it: text-direction controls written out ("<U+202E>"), so a
 * refusal (and the approval card or chat line that repeats it) reads the name as it is stored.
 */
export const shown = (s: string): string => s.replace(/\p{Bidi_Control}/gu, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);

/**
 * The cloud permission policy. `toolset` is the task's list (CREATIVE_TOOLSET or ROUTINE_TOOLSET); a
 * tool outside it, or matching NEVER_TOOL, is refused whatever its input.
 */
export function decideCloudTool(name: string, input: unknown, scope: ToolScope, toolset: readonly string[]): Decision {
  const words = name.replace(/_/g, " ");
  if (NEVER_TOOL.test(name)) return deny(`${words}: Gargona never runs delete, account, payment, publishing or messaging tools on its own.`);
  if (!toolset.includes(name)) return deny(`${words} is not available to the cloud brain. The creator can do it in Gargona directly.`);
  const inp = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (CLOUD_HEAD_GENERATE.includes(name)) {
    const allowed = typeof scope.cloudCredits === "number" && Number.isFinite(scope.cloudCredits) ? Math.max(0, Math.floor(scope.cloudCredits)) : 0;
    if (!allowed) return deny(`${words}: a generation spends the creator's credits, and the creator has not allowed generations in this task. Say what you would generate and its price (cloud_models); the creator can allow it or generate it in the Cloud head directly.`);
    if (typeof inp.model !== "string" || !inp.model.trim()) return deny(`${words}: name the model (cloud_models): its price is shown to the creator before launch.`);
    // The running total against the allowance is the app's (it knows the real price of each model and
    // what already ran): app-client.ts spendCheck.
  }
  const readRoots = [...(scope.roots || []), ...(scope.writeRoots || [])];
  const guarded = (p: string): Decision | null => {
    const why = protectedReason(p);
    return why ? deny(`${words}: ${shown(p)} is in ${why}, which the cloud brain never reads or writes.`) : null;
  };
  const lookAlike = (p: string): Decision | null =>
    hasLookAlike(p) ? deny(`${words}: ${shown(p)} has a sign that other programs may read as a different one (a dot, slash, colon, space or tilde, as in ‥, ／, ∕, ¥ or a no-break space) or a text-direction control. The cloud brain does not open such names; the creator can rename the file or folder.`) : null;
  const readable = (p: string): Decision | null => {
    if (!isAbsolutePath(p)) return lookAlike(p) ?? deny(`${words}: ${shown(p)} is not an absolute path. Use absolute paths inside the project's folders (project_workspace gives the folder for new files).`);
    if (!pathAllowed(p, readRoots)) return deny(`${words}: ${shown(p)} is outside the project's folders. Use project_workspace for files the task creates.`);
    return guarded(p);
  };
  for (const rule of CHECKED_FIELDS[name] || []) {
    const { values, odd } = valuesAt(inp, rule.field, rule.kind !== "params");
    // A field that names a file or an address is a string (or a list of them): any other container on
    // the way could hide a path from this check while the editor still finds it.
    if (odd || (rule.kind !== "params" && values.some((v) => v !== null && typeof v === "object"))) return deny(`${words}: ${rule.field} has an unexpected shape. Pass it as the tool's input schema says.`);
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
        if (!urlAllowed(v, scope.urls)) return deny(`${words}: ${shown(v)} did not come from the creator. Only addresses the creator gave are opened.`);
      } else if (rule.kind === "write") {
        if (!isAbsolutePath(v)) return lookAlike(v) ?? deny(`${words}: ${shown(v)} is not an absolute path. Save new files under the folder project_workspace gives.`);
        if (!pathAllowed(v, scope.writeRoots, { write: true })) return deny(`${words}: ${shown(v)} is outside the folders this task may write to. Save new files under the folder project_workspace gives.`);
        const d = guarded(v);
        if (d) return d;
      } else if (rule.kind === "read" || looksLikePath(v) || looksLikePath(v.normalize("NFKC"))) {
        const d = readable(v);
        if (d) return d;
      }
    }
  }
  return ALLOW;
}

// -----------------------------------------------------------------------------------------------
// File paths
//
// The paths are the creator's (usually Windows) paths, judged by their own shape and never by the
// gateway's OS or file system: the gateway cannot follow links or ask Windows what a name means. So a
// path is accepted only when its text alone says where it goes, and every form Windows would read
// differently from how it is written is refused rather than normalized:
//   - relative "a.mp4", root-relative "\x", drive-relative "C:x" / "C:..\x" (relative to the drive's
//     current folder in the editor's process), "~" (expanded by shells, not by Gargona), file: URLs;
//   - Win32 device and NT paths ("\\?\", "\\.\", "\??\", "\\?\UNC\"), reserved device names in any
//     folder ("NUL", "con.txt", "COM1", "CONIN$"): they reach devices, not files;
//   - ":" inside a name: an alternate data stream ("a.mp4:x", "dir::$INDEX_ALLOCATION") hides data
//     under a name the creator sees as something else;
//   - "..": refused outright instead of resolved. Win32 resolves it by text, but POSIX resolves it
//     after following links ("/proj/link/../x"), so no text rule is right for both;
//   - names Windows changes or cannot hold: a trailing dot or space, <>"|?* and control characters;
//   - 8.3 short aliases ("GIT~1", "PROGRA~1"): the text cannot say which long name they stand for;
//   - a backslash in a POSIX path (a name on macOS, a separator on Windows).
// UNC paths ("\\server\share\...") pass only inside a UNC root on the same share. The administrative
// share of a disk ("\\host\C$\...") is that whole disk: it keeps its own root (another host's C$ is
// another disk, and a drive root never covers it), but every rule for drive paths applies to it (the
// Windows folder, Program Files, profiles, Downloads). ADMIN$ (the Windows folder), IPC$ and PRINT$
// are refused outright.
//
// Letter case: Windows names compare case-insensitively by NTFS's upcase table, which differs from
// JavaScript's toLowerCase for some letters (the Kelvin sign K folds to "k" in JS, not in NTFS). For
// "is this path inside that root", only letters with a plain one-to-one pair in Latin, Greek and
// Cyrillic (the scripts of Gargona's creators) are folded; any other difference in case keeps two
// names apart, so a mismatch can only refuse a path, never let one through.
//
// Look-alikes (security review, sprint 3; narrowed after its review): the protected names below
// (".ssh", "credentials", "Windows", "Users", "C$"...) are refused, so here a narrow fold is the unsafe
// direction: "ſ", the Kelvin sign, the dotless "ı", fullwidth "Ｓ", ligatures, "…" and the like read as
// plain letters, dots or separators to NFKC, to full case folding, to macOS's case-insensitive volumes
// or to a program that converts names to its code page ("best fit"). Two rules, one per direction:
//   - every protected name, and every rule that refuses (a whole drive, a profile, a device, a short
//     alias, an administrative share), is matched on a wide key (denyKey: NFKC, full case folding,
//     marks and invisible characters dropped), so a letter that reads as another letter can only make
//     more names protected; every rule that opens a place up (the workspace, macOS's temporary
//     folders, "inside this root") needs the names as written. A look-alike letter ("Aydın", "Straße",
//     "λόγος", "™") is therefore safe and passes;
//   - what no key can make safe is a sign that another reading turns into structure: a dot, a slash or
//     backslash, a colon, a space or a tilde ("‥", "／", "：", a no-break space, "～"; best-fit ¥ and ₩ →
//     "\" in Japanese and Korean code pages, ∕ ⁄ → "/", ∶ → ":"), and the text-direction controls that
//     make a name read differently on screen (U+202E RIGHT-TO-LEFT OVERRIDE and the like). A name
//     holding one is refused outright, as an unplaceable path; so is a name whose key is empty, "."
//     or "..", or (Windows) ends in a dot or a space once marks and invisible characters are dropped,
//     or becomes an 8.3 alias when a best-fit tilde (a combining tilde, "∼", "≈") is read as "~".

type PathShape = "win" | "posix";

interface ParsedPath {
  shape: PathShape;
  /** "c:" for a drive, "\\server\share" for UNC, "" for POSIX (folded). */
  root: string;
  /** The root is a whole disk: a drive letter or its administrative share ("\\host\c$"). */
  disk: boolean;
  /** Names below the root ("." and empty names dropped): folded on Windows, as written on POSIX. What `within` compares. */
  segments: string[];
  /** The same names as wide keys (denyKey): what every protected-name rule compares. */
  keys: string[];
}

const WIN_BAD_CHARS = /[<>:"|?*\u0000-\u001f]/;
const POSIX_BAD_CHARS = /[\\:\u0000-\u001f]/;
/** Reserved DOS device names: with any extension ("nul.txt") and trailing spaces before it. */
const WIN_DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)$/i;
/** Blocks whose simple upper/lower pairs NTFS's upcase table has held since NT (Latin-1, Latin Extended-A, Greek, Cyrillic). */
const FOLD_BLOCKS: ReadonlyArray<readonly [number, number]> = [
  [0x00c0, 0x017f],
  [0x0386, 0x03ce],
  [0x0400, 0x04ff],
];

/** Case-fold a Windows name: ASCII letters, and letters of FOLD_BLOCKS with a one-to-one pair. */
function foldName(s: string): string {
  let out = "";
  for (const c of s) {
    const code = c.codePointAt(0)!;
    if (code >= 0x41 && code <= 0x5a) out += String.fromCharCode(code + 32);
    else if (FOLD_BLOCKS.some(([a, b]) => code >= a && code <= b)) {
      const lower = c.toLowerCase();
      out += lower.length === 1 && lower !== c && lower.toUpperCase() === c ? lower : c;
    } else out += c;
  }
  return out;
}

/** Full case folding, one code point at a time (no context rules such as the final sigma): "ẞ" → "ss", "ſ" → "s", "ı" → "i", "K" → "k". */
function foldFull(s: string): string {
  let out = "";
  for (const c of s) out += c.toLowerCase().toUpperCase().toLowerCase();
  return out;
}

/** NFKC with full case folding, closed under both (roughly Unicode's NFKC_Casefold without dropping ignorables). */
function compatFold(s: string): string {
  return foldFull(foldFull(s.normalize("NFKC")).normalize("NFKC")).normalize("NFKC");
}

const MARK_OR_INVISIBLE = /[\p{M}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * The wide key a name is matched on against protected names: compatibility forms, full case folding,
 * marks and invisible characters dropped ("ſ" → "s", "Ｓ" → "s", "ß" → "ss", "é" → "e", a soft hyphen →
 * nothing). Wider than any file system's own reading, so it can only make more names protected.
 */
export function denyKey(s: string): string {
  return compatFold(s).normalize("NFKD").replace(MARK_OR_INVISIBLE, "").normalize("NFC");
}

/**
 * Signs that read as path structure without any Unicode equivalence, in the best-fit tables of Windows
 * code pages (an ANSI program receives the converted name; measured 18.10.2026 with Windows's own
 * converter over code pages 1250-1254, 932, 936, 949, 950, 437, 850 and 866) or by their look: ¥ and ₩
 * are the backslash of the Japanese and Korean code pages, the division and fraction slashes and set
 * minus read as "/" or "\", ratio and the Armenian full stop as ":"; the big solidi and the modifier
 * colons look like them; "¦", the dental click and "∣" read as "|". Signs whose best fit is only a
 * quote, "<", ">", "*" or "?" («», “”, „, ‹›, arrows) pass: Windows holds none of those in a name, so a
 * converted name fails to open instead of reaching another file, and «» and “” are in many creators'
 * file names. Every other best fit to a slash, colon, dot, space or tilde is a compatibility form
 * (fullwidth signs, "…", the typographic spaces) that NFKC already reads as such.
 */
const STRUCTURE_LOOKALIKES: ReadonlySet<string> = new Set(["¥", "₩", "∕", "⁄", "∖", "⧵", "⧸", "⧹", "∶", "։", "꞉", "˸", "¦", "ǀ", "∣"]);
/** Signs whose best fit is "~" and that NFKC leaves alone (a combining tilde, "∼", "≈"): read as "~" for the 8.3 alias rule. */
const BEST_FIT_TILDE = /[̃∼≈]/g;
/** Text-direction controls (LRM, RLM, ALM, the embeddings, overrides and isolates). */
const BIDI_CONTROL = /\p{Bidi_Control}/u;
/** A wide reading made only of letters, marks and digits: it can change a name, never its structure. */
const PLAIN_READING = /^[\p{L}\p{M}\p{N}]*$/u;

/**
 * A sign another reading turns into path structure (see the rules above): a text-direction control, a
 * best-fit separator, or a character whose compatibility or case form is not itself and holds
 * something other than letters, marks and digits ("‥" → "..", "／" → "/", "～" → "~", "½" → "1⁄2",
 * a no-break space → " ", "´" → " ́"). "ſ", "K", "ı", "İ", "ß", "ς", fullwidth letters and digits,
 * ligatures, "µ", "™", "№" and superscripts read as letters and digits only: they pass, and the
 * protected names catch them on their keys.
 */
function lookAlikeChar(c: string): boolean {
  if (c.charCodeAt(0) < 0x80) return false;
  if (BIDI_CONTROL.test(c) || STRUCTURE_LOOKALIKES.has(c)) return true;
  const lower = c.toLowerCase();
  const plain = lower.length === 1 && lower !== c && lower.toUpperCase() === c ? lower : c;
  const wide = compatFold(c);
  if (c.normalize("NFKC") === c && wide === plain) return false;
  return !PLAIN_READING.test(wide);
}

/** The name holds a look-alike sign (see lookAlikeChar): the whole path is refused. */
function hasLookAlike(s: string): boolean {
  for (const c of s) if (lookAlikeChar(c)) return true;
  return false;
}

/** A key that no longer names one plain name: empty, "." or "..", or (Windows) ending in a dot or a space. */
const badKey = (key: string, shape: PathShape) => !key || key === "." || key === ".." || (shape === "win" && /[. ]$/.test(key));

/** An 8.3 short alias ("GIT~1", "PROGRA~1", "VSCODE~1.JSO"): it may stand for any long name, a protected one included. */
const WIN_SHORT_ALIAS = /^[^~.]{1,6}~\d{1,6}(\.[^.]{1,3})?$/;

/** Administrative shares that are no disk of files (wide keys). */
const ADMIN_SHARES = new Set(["admin$", "ipc$", "print$"]);

/** A Windows name that says what it is: no look-alike sign, no character Windows changes, no device or short alias (as written or by its key). */
function winNameOk(s: string): boolean {
  if (hasLookAlike(s) || WIN_BAD_CHARS.test(s) || /[. ]$/.test(s) || WIN_SHORT_ALIAS.test(s)) return false;
  const key = denyKey(s);
  if (badKey(key, "win") || WIN_BAD_CHARS.test(key) || WIN_SHORT_ALIAS.test(key)) return false;
  // An ANSI program's reading: "GIT̃1" (a combining tilde) is "GIT~1" in a best-fit code page.
  if (WIN_SHORT_ALIAS.test(compatFold(s.replace(BEST_FIT_TILDE, "~")))) return false;
  return !WIN_DEVICE.test(s.split(".")[0].trimEnd()) && !WIN_DEVICE.test(key.split(".")[0].trimEnd());
}

/**
 * The parts of a plainly absolute path, or null when its text does not say where it goes (see the
 * rules above). Exported as isAbsolutePath for callers that only need the yes/no.
 */
function parsePath(p: string): ParsedPath | null {
  if (typeof p !== "string" || !p || p.length > 4096 || p !== p.trim()) return null;
  let root: string;
  let rest: string;
  let disk = false;
  const drive = /^([A-Za-z]):[\\/](.*)$/s.exec(p);
  const unc = /^[\\/]{2}([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/s.exec(p);
  if (drive) {
    root = drive[1].toLowerCase() + ":";
    rest = drive[2];
    disk = true;
  } else if (unc) {
    const [, server, share] = unc;
    // "\\." and "\\?" are the device namespaces (also as "//./" and "\\?\UNC\..."); names of dots only are not servers.
    if (/^\.+$/.test(server) || !winNameOk(server) || !winNameOk(share)) return null;
    const s = foldName(share);
    const sk = denyKey(share);
    // The Windows folder (ADMIN$), named pipes (IPC$) and printer drivers (PRINT$): never a project's files.
    if (ADMIN_SHARES.has(sk)) return null;
    root = `\\\\${foldName(server)}\\${s}`;
    rest = unc[3] ?? "";
    disk = /^[a-z]\$$/.test(sk);
  } else if (p.startsWith("/") && !p.startsWith("//")) {
    const segments: string[] = [];
    for (const s of p.slice(1).split("/")) {
      if (s === "" || s === ".") continue;
      if (s === ".." || POSIX_BAD_CHARS.test(s) || hasLookAlike(s) || badKey(denyKey(s), "posix")) return null;
      segments.push(s);
    }
    return { shape: "posix", root: "", disk: false, segments, keys: segments.map(denyKey) };
  } else return null;
  const segments: string[] = [];
  const keys: string[] = [];
  for (const s of rest.split(/[\\/]/)) {
    if (s === "" || s === ".") continue;
    if (s === ".." || !winNameOk(s)) return null;
    segments.push(foldName(s));
    keys.push(denyKey(s));
  }
  return { shape: "win", root, disk, segments, keys };
}

/** Why a path is not plainly absolute, in words for the model: a look-alike sign, or its shape. */
function unplaceable(p: string): string {
  return typeof p === "string" && hasLookAlike(p) ? "a name with look-alike signs" : "an unplaceable path";
}

export const isAbsolutePath = (p: string): boolean => parsePath(p) !== null;

/** `p` is `root` or inside it (both parsed): same shape, same root, root's names a prefix of p's. */
function within(p: ParsedPath, root: ParsedPath): boolean {
  if (p.shape !== root.shape || p.root !== root.root || root.segments.length > p.segments.length) return false;
  return root.segments.every((s, i) => s === p.segments[i]);
}

/**
 * An absolute path inside one of the roots. Roots are held to the same rules plus rootProblem (a
 * whole drive, a profile, a protected folder never counts as a root, whatever the caller passed);
 * with `write`, writeRootProblem (a shared folder of the profile such as Downloads is not writable).
 */
export function pathAllowed(p: string, roots: readonly string[] | undefined, opts: { write?: boolean } = {}): boolean {
  const target = parsePath(p);
  if (!target || !roots?.length) return false;
  return roots.some((r) => {
    const root = parsePath(r);
    return !!root && !(opts.write ? writeRootProblemOf(root) : rootProblemOf(root)) && within(target, root);
  });
}

// -----------------------------------------------------------------------------------------------
// Protected places (mirrors protectedReason, SECRET_FILE and TOOL_SETTINGS of src/main/command-guard.ts
// by shape: the gateway does not know the creator's home folder, so folders are recognised by their
// names). Inside a root or not, the cloud brain never reads or writes these.

const SECRET_DIRS = new Set([".ssh", ".aws", ".azure", ".gnupg", ".git", ".docker", ".kube"]);
const TOOL_SETTING_DIRS = new Set([".claude", ".vscode", ".idea"]);
const SECRET_OR_PROFILE_FILE =
  /^(\.env(\..*)?|\.npmrc|\.netrc|\.git-credentials|\.credentials\.json|credentials(\.json)?|bridge\.json|mcp\.json|\.mcp\.json|\.claude\.json|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|kdbx)|\.bashrc|\.bash_profile|\.profile|\.zshrc|\.zprofile|\.gitconfig|\.condarc|\.pypirc)$/;
/** Gargona's own data (licence, bridge, settings) is protected; its workspace and caches are not. */
const GARGONA_DATA = new Set([".gargona", ".fablecut"]);
const GARGONA_OPEN = new Set(["workspace", "cache"]);

/** Name sequences (lower case) that mark a protected folder anywhere in a path, and why. */
const PROTECTED_RUNS: ReadonlyArray<readonly [readonly string[], string]> = [
  [["appdata", "roaming", "microsoft", "windows", "start menu"], "the Start menu and autostart"],
  [["programdata", "microsoft", "windows", "start menu"], "the Start menu and autostart"],
  [["appdata", "roaming", "claude"], "Claude Desktop's settings"],
  [["library", "application support", "claude"], "Claude Desktop's settings"],
  [[".config", "claude"], "Claude Desktop's settings"],
  [[".config", "autostart"], "autostart"],
  [["library", "launchagents"], "autostart"],
  [["documents", "powershell"], "PowerShell profiles"],
  [["documents", "windowspowershell"], "PowerShell profiles"],
  // Whatever leads there: Windows's compatibility junctions ("Application Data", "Start Menu" and "My
  // Documents" in a profile, "C:\Users\All Users" for ProgramData) reach the same folders.
  [["start menu", "programs", "startup"], "the Start menu and autostart"],
  [["all users", "microsoft", "windows", "start menu"], "the Start menu and autostart"],
  [["application data", "microsoft", "windows", "start menu"], "the Start menu and autostart"],
  [["application data", "claude"], "Claude Desktop's settings"],
  [["my documents", "powershell"], "PowerShell profiles"],
  [["my documents", "windowspowershell"], "PowerShell profiles"],
];

function hasRun(names: readonly string[], run: readonly string[]): boolean {
  for (let i = 0; i + run.length <= names.length; i++) if (run.every((r, j) => names[i + j] === r)) return true;
  return false;
}

/** Top-level system folders of macOS and Linux ("private" holds macOS's real /etc and /var, which are links to it). */
const POSIX_SYSTEM = new Set(["etc", "usr", "bin", "sbin", "boot", "system", "library", "proc", "dev", "private", "var", "opt"]);
/** User space below those: macOS's temporary folders, and the homes of image-based Linux (Fedora Silverblue's /var/home). */
const POSIX_OPEN: ReadonlyArray<readonly string[]> = [
  ["private", "tmp"],
  ["private", "var", "folders"],
  ["private", "var", "tmp"],
  ["var", "folders"],
  ["var", "tmp"],
  ["var", "home"],
];

const startsWith = (names: readonly string[], run: readonly string[]) => run.length <= names.length && run.every((r, i) => names[i] === r);

function protectedOf(p: ParsedPath): string | null {
  // Protected names are matched on wide keys on both shapes (macOS volumes are case-insensitive too);
  // the exceptions that open a place up (Gargona's workspace, macOS's temporary folders) need the
  // names as written (case aside).
  const keys = p.keys;
  const names = p.shape === "win" ? p.segments : p.segments.map(foldName);
  if (p.shape === "win" && p.disk && keys.length) {
    if (keys[0] === "windows") return "Windows";
    if (keys[0] === "program files" || keys[0] === "program files (x86)") return "installed programs";
  }
  if (p.shape === "posix" && keys.length && POSIX_SYSTEM.has(keys[0]) && !POSIX_OPEN.some((run) => startsWith(names, run))) return "the system";
  for (const [run, why] of PROTECTED_RUNS) if (hasRun(keys, run)) return why;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (SECRET_DIRS.has(k)) return "a secrets folder";
    if (TOOL_SETTING_DIRS.has(k)) return "a tool's settings folder";
    if (GARGONA_DATA.has(k) && !GARGONA_OPEN.has(names[i + 1] ?? "")) return "Gargona's own data";
  }
  const last = keys.at(-1);
  if (last && SECRET_OR_PROFILE_FILE.test(last)) return "a secret or a shell profile";
  return null;
}

/** Why the cloud brain never touches this path (a protected folder or file), or null. */
export function protectedReason(p: string): string | null {
  const parsed = parsePath(p);
  return parsed ? protectedOf(parsed) : unplaceable(p);
}

/**
 * Where the wide `keys` of a path sit among the user profiles ("C:\Users", also as "\\host\C$\Users";
 * "/Users", "/home", "/var/home"): "all" for the folder of all profiles, the keys below a profile ([]
 * for the profile itself), or null outside them.
 */
function profilePlace(r: ParsedPath, keys: readonly string[]): "all" | string[] | null {
  const n = r.shape === "posix" && keys[0] === "var" && keys[1] === "home" ? keys.slice(1) : keys;
  // "C:\Documents and Settings" is a junction to "C:\Users" on every Windows since Vista.
  const profiles = r.shape === "win" ? r.disk && (n[0] === "users" || n[0] === "documents and settings") : n[0] === "home" || n[0] === "users";
  if (!profiles) return null;
  return n.length < 2 ? "all" : n.slice(2);
}

/**
 * A profile's settings and application data (AppData, macOS's Library, and Windows's compatibility
 * junctions to them): never a root as such, nor the folders right below (AppData\Local, Library\
 * CloudStorage, the folder of every cloud drive). Wide keys.
 */
const PROFILE_SETTINGS_DIRS = new Set(["appdata", "library", "application data", "local settings"]);

/** A root must name a project-sized folder: not a whole drive or share, not a profile or above it, not its settings, not protected. */
function rootProblemOf(r: ParsedPath): string | null {
  const keys = r.keys;
  // A media share of a NAS can be a root as a whole; a drive, "/", an administrative share ("\\host\C$")
  // and the other hidden shares cannot.
  if (!keys.length && (r.shape === "posix" || r.disk || r.root.endsWith("$"))) return "a whole drive or share";
  const place = profilePlace(r, keys);
  if (place === "all" || place?.length === 0) return "a user profile or the folder of all profiles";
  if (place && place.length <= 2 && PROFILE_SETTINGS_DIRS.has(place[0])) return "a profile's settings folder (AppData, Library)";
  if (r.shape === "posix" && keys[0] === "root" && keys.length === 1) return "a user profile";
  return protectedOf(r);
}

/**
 * Why a folder cannot be a root of a cloud task (the contract drops such roots), or null. The
 * desktop's rootsFor applies the same idea with the real home folder and links resolved.
 */
export function rootProblem(root: string): string | null {
  const parsed = parsePath(root);
  return parsed ? rootProblemOf(parsed) : hasLookAlike(root) ? "a name with look-alike signs" : "not a plainly absolute path";
}

/**
 * Shared folders of a profile: media often lives there (readable), but a task never writes straight
 * into one. English names as on disk, plus the Russian names OneDrive gives the folders it moves
 * ("Known Folder Move" creates them under their localized names). Held as wide keys.
 */
const SHARED_PROFILE_DIRS = new Set(["downloads", "desktop", "documents", "my documents", "videos", "pictures", "music", "movies", "загрузки", "рабочий стол", "документы", "видео", "изображения", "музыка"].map(denyKey));
/**
 * OneDrive's folder (a wide key): "OneDrive" (personal) or "OneDrive - <organisation>" in a Windows
 * profile (and in a macOS one before 2022), "OneDrive-Personal" or "OneDrive-<organisation>" in
 * macOS's Library/CloudStorage.
 */
export const isOneDrive = (key: string) => key === "onedrive" || key.startsWith("onedrive - ") || key.startsWith("onedrive-");

/** How many names below a profile OneDrive's own folder takes ("OneDrive": 1; "Library/CloudStorage/OneDrive-Personal": 3), or 0 outside OneDrive. */
function oneDriveDepth(rel: readonly string[]): number {
  if (rel.length >= 1 && isOneDrive(rel[0])) return 1;
  if (rel.length >= 3 && rel[0] === "library" && rel[1] === "cloudstorage" && isOneDrive(rel[2])) return 3;
  return 0;
}

function writeRootProblemOf(r: ParsedPath): string | null {
  const problem = rootProblemOf(r);
  if (problem) return problem;
  const rel = profilePlace(r, r.keys);
  if (!Array.isArray(rel)) return null;
  const d = oneDriveDepth(rel);
  if ((rel.length === 1 && SHARED_PROFILE_DIRS.has(rel[0])) || (d && rel.length === d)) return "a shared folder of the profile (Downloads, Desktop, Documents and the like)";
  // Known Folder Move (on by default on many Windows 11 PCs; "Desktop & Documents" on macOS): Desktop, Documents and Pictures live in OneDrive.
  if (d && rel.length === d + 1 && SHARED_PROFILE_DIRS.has(rel[d])) return "a shared folder of the profile kept in OneDrive (Desktop, Documents and the like)";
  return null;
}

/** Why a folder cannot be a write root of a cloud task, or null (rootProblem plus the profile's shared folders). */
export function writeRootProblem(root: string): string | null {
  const parsed = parsePath(root);
  return parsed ? writeRootProblemOf(parsed) : hasLookAlike(root) ? "a name with look-alike signs" : "not a plainly absolute path";
}

/**
 * The app's own, stricter rule for the folders it sends (contract v1 client, app-client.ts): besides
 * rootProblem / writeRootProblem, never a folder on an administrative share ("\\host\C$\..." of any
 * host: the app knows its local drives, and a project reached that way is a sign of something
 * else), and never OneDrive's own folder (the whole cloud drive: too wide a root, its files may be
 * online-only and everything written there is uploaded). Project folders inside OneDrive stay fine.
 */
export function appRootProblem(root: string, opts: { write?: boolean } = {}): string | null {
  const parsed = parsePath(root);
  if (!parsed) return hasLookAlike(root) ? "a name with look-alike signs" : "not a plainly absolute path";
  if (parsed.shape === "win" && parsed.disk && parsed.root.startsWith("\\\\")) return "an administrative share";
  const rel = profilePlace(parsed, parsed.keys);
  if (Array.isArray(rel) && rel.length && rel.length === oneDriveDepth(rel)) return "OneDrive's own folder";
  return opts.write ? writeRootProblemOf(parsed) : rootProblemOf(parsed);
}

/**
 * First absolute folder in a tool's text output (project_workspace answers with one, maybe as JSON):
 * both the gateway's harness and the app's client widen the task's folders with it.
 */
export function firstAbsolutePath(out: { content: ReadonlyArray<{ type: string; text?: unknown }> }): string | null {
  for (const c of out.content) {
    if (c.type !== "text" || typeof c.text !== "string") continue;
    let s = c.text.trim();
    try {
      const j = JSON.parse(s);
      const v = typeof j === "string" ? j : j && typeof j === "object" ? (j.path ?? j.dir ?? j.folder) : null;
      if (typeof v === "string") s = v;
    } catch {
      /* plain text */
    }
    const m = s.replace(/\\\\/g, "\\").match(/(?:[A-Za-z]:[\\/]|\/)[^\s"'<>|?*]+/);
    if (m) return m[0].replace(/[.,;:]+$/, "");
  }
  return null;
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
