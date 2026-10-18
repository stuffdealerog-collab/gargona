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
  const guarded = (p: string): Decision | null => {
    const why = protectedReason(p);
    return why ? deny(`${words}: ${p} is in ${why}, which the cloud brain never reads or writes.`) : null;
  };
  const readable = (p: string): Decision | null => {
    if (!isAbsolutePath(p)) return deny(`${words}: ${p} is not an absolute path. Use absolute paths inside the project's folders (project_workspace gives the folder for new files).`);
    if (!pathAllowed(p, readRoots)) return deny(`${words}: ${p} is outside the project's folders. Use project_workspace for files the task creates.`);
    return guarded(p);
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
        if (!pathAllowed(v, scope.writeRoots, { write: true })) return deny(`${words}: ${v} is outside the folders this task may write to. Save new files under the folder project_workspace gives.`);
        const d = guarded(v);
        if (d) return d;
      } else if (rule.kind === "read" || looksLikePath(v)) {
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
// JavaScript's toLowerCase for some letters (the Kelvin sign K folds to "k" in JS, not in NTFS). Only
// letters with a plain one-to-one pair in Latin, Greek and Cyrillic (the scripts of Gargona's
// creators) are folded; any other difference in case keeps two names apart, so a mismatch can only
// refuse a path, never let one through.

type PathShape = "win" | "posix";

interface ParsedPath {
  shape: PathShape;
  /** "c:" for a drive, "\\server\share" for UNC, "" for POSIX (folded). */
  root: string;
  /** The root is a whole disk: a drive letter or its administrative share ("\\host\c$"). */
  disk: boolean;
  /** Folded names below the root ("." and empty names dropped). */
  segments: string[];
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

/** An 8.3 short alias ("GIT~1", "PROGRA~1", "VSCODE~1.JSO"): it may stand for any long name, a protected one included. */
const WIN_SHORT_ALIAS = /^[^~.]{1,6}~\d{1,6}(\.[^.]{1,3})?$/;

/** Administrative shares that are no disk of files (folded). */
const ADMIN_SHARES = new Set(["admin$", "ipc$", "print$"]);

function winNameOk(s: string): boolean {
  if (WIN_BAD_CHARS.test(s) || /[. ]$/.test(s) || WIN_SHORT_ALIAS.test(s)) return false;
  return !WIN_DEVICE.test(s.split(".")[0].trimEnd());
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
    // The Windows folder (ADMIN$), named pipes (IPC$) and printer drivers (PRINT$): never a project's files.
    if (ADMIN_SHARES.has(s)) return null;
    root = `\\\\${foldName(server)}\\${s}`;
    rest = unc[3] ?? "";
    disk = /^[a-z]\$$/.test(s);
  } else if (p.startsWith("/") && !p.startsWith("//")) {
    const segments: string[] = [];
    for (const s of p.slice(1).split("/")) {
      if (s === "" || s === ".") continue;
      if (s === ".." || POSIX_BAD_CHARS.test(s)) return null;
      segments.push(s);
    }
    return { shape: "posix", root: "", disk: false, segments };
  } else return null;
  const segments: string[] = [];
  for (const s of rest.split(/[\\/]/)) {
    if (s === "" || s === ".") continue;
    if (s === ".." || !winNameOk(s)) return null;
    segments.push(foldName(s));
  }
  return { shape: "win", root, disk, segments };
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
  // Protected names are matched without case on both shapes (macOS volumes are case-insensitive too).
  const names = p.shape === "win" ? p.segments : p.segments.map(foldName);
  if (p.shape === "win" && p.disk && names.length) {
    if (names[0] === "windows") return "Windows";
    if (names[0] === "program files" || names[0] === "program files (x86)") return "installed programs";
  }
  if (p.shape === "posix" && names.length && POSIX_SYSTEM.has(names[0]) && !POSIX_OPEN.some((run) => startsWith(names, run))) return "the system";
  for (const [run, why] of PROTECTED_RUNS) if (hasRun(names, run)) return why;
  for (let i = 0; i < names.length; i++) {
    const n = names[i];
    if (SECRET_DIRS.has(n)) return "a secrets folder";
    if (TOOL_SETTING_DIRS.has(n)) return "a tool's settings folder";
    if (GARGONA_DATA.has(n) && !GARGONA_OPEN.has(names[i + 1] ?? "")) return "Gargona's own data";
  }
  const last = names.at(-1);
  if (last && SECRET_OR_PROFILE_FILE.test(last)) return "a secret or a shell profile";
  return null;
}

/** Why the cloud brain never touches this path (a protected folder or file), or null. */
export function protectedReason(p: string): string | null {
  const parsed = parsePath(p);
  return parsed ? protectedOf(parsed) : "an unplaceable path";
}

/**
 * Where folded `names` sit among the user profiles ("C:\Users", also as "\\host\C$\Users"; "/Users",
 * "/home", "/var/home"): "all" for the folder of all profiles, the names below a profile ([] for the
 * profile itself), or null outside them.
 */
function profilePlace(r: ParsedPath, names: readonly string[]): "all" | string[] | null {
  const n = r.shape === "posix" && names[0] === "var" && names[1] === "home" ? names.slice(1) : names;
  const profiles = r.shape === "win" ? r.disk && n[0] === "users" : n[0] === "home" || n[0] === "users";
  if (!profiles) return null;
  return n.length < 2 ? "all" : n.slice(2);
}

/** A root must name a project-sized folder: not a whole drive or share, not a profile or above it, not protected. */
function rootProblemOf(r: ParsedPath): string | null {
  const names = r.shape === "win" ? r.segments : r.segments.map(foldName);
  // A media share of a NAS can be a root as a whole; a drive, "/", an administrative share ("\\host\C$")
  // and the other hidden shares cannot.
  if (!names.length && (r.shape === "posix" || r.disk || r.root.endsWith("$"))) return "a whole drive or share";
  const place = profilePlace(r, names);
  if (place === "all" || place?.length === 0) return "a user profile or the folder of all profiles";
  if (r.shape === "posix" && names[0] === "root" && names.length === 1) return "a user profile";
  return protectedOf(r);
}

/**
 * Why a folder cannot be a root of a cloud task (the contract drops such roots), or null. The
 * desktop's rootsFor applies the same idea with the real home folder and links resolved.
 */
export function rootProblem(root: string): string | null {
  const parsed = parsePath(root);
  return parsed ? rootProblemOf(parsed) : "not a plainly absolute path";
}

/**
 * Shared folders of a profile: media often lives there (readable), but a task never writes straight
 * into one. English names as on disk, plus the Russian names OneDrive gives the folders it moves
 * ("Known Folder Move" creates them under their localized names).
 */
const SHARED_PROFILE_DIRS = new Set(["downloads", "desktop", "documents", "videos", "pictures", "music", "movies", "загрузки", "рабочий стол", "документы", "видео", "изображения", "музыка"]);
/** OneDrive's folder in a profile: "OneDrive" (personal) or "OneDrive - <organisation>". */
const isOneDrive = (name: string) => name === "onedrive" || name.startsWith("onedrive - ");

function writeRootProblemOf(r: ParsedPath): string | null {
  const problem = rootProblemOf(r);
  if (problem) return problem;
  const names = r.shape === "win" ? r.segments : r.segments.map(foldName);
  const rel = profilePlace(r, names);
  if (!Array.isArray(rel)) return null;
  if (rel.length === 1 && (SHARED_PROFILE_DIRS.has(rel[0]) || isOneDrive(rel[0]))) return "a shared folder of the profile (Downloads, Desktop, Documents and the like)";
  // Known Folder Move (on by default on many Windows 11 PCs): Desktop, Documents and Pictures live in OneDrive.
  if (rel.length === 2 && isOneDrive(rel[0]) && SHARED_PROFILE_DIRS.has(rel[1])) return "a shared folder of the profile kept in OneDrive (Desktop, Documents and the like)";
  return null;
}

/** Why a folder cannot be a write root of a cloud task, or null (rootProblem plus the profile's shared folders). */
export function writeRootProblem(root: string): string | null {
  const parsed = parsePath(root);
  return parsed ? writeRootProblemOf(parsed) : "not a plainly absolute path";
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
