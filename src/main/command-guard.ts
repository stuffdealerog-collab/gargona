// The Studio guard of the in-app Brain: what Claude may read, write, fetch and run on its own inside the
// project (Studio, the «Про» sandbox), decided by path and network rather than by tool set. Tool inputs of
// Read / Glob / Grep / Write / Edit and web addresses (fileDecision, writeDecision, urlDecision), and the
// static reading of Bash / PowerShell command lines (splitCommand, analyzeCommand). Before a command
// overwrites a project file, backupBeforeWrite keeps a copy in the project's trash. Files named in the
// arguments of heads (headPathsDecision: the project's own only, never secrets in any tier), files
// imported into the project (importPathsDecision) and files FFprobe reads (probePathDecision).
//
// An «ask» decision is a refusal with a question attached; brain.ts (decideTool, Brain.answerApproval)
// shows the question to the creator and turns it into allow or deny. Moved out of brain.ts unchanged.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheDir, gargonaHome } from "../shared/paths";

/**
 * What a «ask» decision is about: files outside the project, the network, installing packages,
 * spending a head's money or credits, starting or stopping programs, commands Gargona cannot read,
 * a script that deletes files, overwriting a project file too big to keep a copy of, the first use of a
 * tool of a head Gargona has not checked («own», note 26 §4.2), or moving a previz shot to final before
 * a library or a paid 3D generation (МП0а-3D, note 26 §4.5).
 */
export type AskKind = "outside" | "network" | "install" | "spend" | "process" | "opaque" | "script" | "overwrite" | "head" | "final";

export interface Ask {
  kind: AskKind;
  /**
   * The creator's «yes for this conversation» is remembered by these keys (all must be known): a
   * folder, a host, a program, a package list, or the hash of the exact code or command.
   */
  keys: string[];
  /** For the creator: one sentence about what Claude wants to do. */
  title: string;
  /** What exactly: paths, hosts or the command. */
  detail?: string;
  /** What it may cost, when known. */
  price?: string;
  /** Only «allow once»: what would run cannot be read (piped-in code, code starting other programs). */
  once?: boolean;
}

/** Reference docs Studio may open without a link from the creator (no way to read back what is sent there). */
const DOC_HOSTS = ["gsap.com", "greensock.com", "threejs.org", "developer.mozilla.org", "ffmpeg.org", "fonts.google.com", "wikipedia.org", "airbnb.io", "lottiefiles.com", "docs.anthropic.com", "elevenlabs.io", "tripo3d.ai", "blender.org", "docs.godotengine.org"];
/** Files Studio never reads, even inside the project's folders. */
const SECRET_FILE = /(^|[\\/])(\.ssh|\.aws|\.azure|\.gnupg|\.git|\.docker|\.kube)([\\/]|$)|(^|[\\/])(\.env(\.[^\\/]*)?|\.npmrc|\.netrc|\.git-credentials|\.credentials\.json|credentials(\.json)?|bridge\.json|mcp\.json|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|[^\\/]*\.(pem|key|p12|pfx|kdbx))$/i;
const URL_RE = /\b(?:https?|wss?|ftps?|rtmps?|rtsps?|srt|tcp|udp|rtp|sftp)\\?:\\?\/\\?\/[^\s"'<>`\\)\]}]+/gi;

/**
 * allow, deny, or ask the creator (`ask`): an «ask» is a refusal with a question attached; the Brain
 * shows the question and turns it into allow or deny (Brain.answerApproval). Without an approval UI
 * the refusal stands. `backup`: existing project files a command overwrites, copied into the
 * project's trash before it runs.
 */
export type Decision = { allow: true; backup?: string[] } | { allow: false; message: string; ask?: Ask; backup?: string[] };

/** What a Studio turn may read and fetch on its own. Full access is not limited by it. */
export interface ToolScope {
  /** Folders (and single files) of the open project, its media, the workspace and the caches. */
  roots: string[];
  /**
   * Where Studio may write and run commands without asking: the project's own folders (its folder and
   * .assets) and the workspace (default: `roots`). Media and reference folders, paths the creator typed
   * and the caches are readable only: writing there asks.
   */
  writeRoots?: string[];
  /** The project's trash (<project>.assets/.trash): deleting means moving files here. */
  trash?: string;
  /** Where the CLI's commands start (the Brain's own folder): relative paths resolve here. */
  cwd?: string;
  /** Exact URLs the creator wrote, or a web search or a web page returned, in this conversation. */
  urls: Set<string>;
  /** Hosts of the URLs the creator wrote. */
  hosts: Set<string>;
  /**
   * Public URLs a head (an external MCP server) returned: trusted only for importing them into the
   * project (media_import_url), never for web pages, commands, FFmpeg or other heads (note 26 §7.4).
   */
  headUrls?: Set<string>;
  /** The creator moved this conversation's 3D shots from previz to final (МП0а-3D). */
  final?: boolean;
  /** The CLI session: its saved tool outputs (frames, long results) may be read. */
  session?: string;
  /** Where Claude Code keeps its sessions (~/.claude/projects). */
  sessionsDir?: string;
  /** Gargona Cloud prices from this conversation's cloud_models answers (shown on each generation's card). */
  cloudPrices?: CloudPrices;
}

/** What the Brain learned from cloud_models in a conversation (note 03: the price before each generation). */
export interface CloudPrices {
  /** cloud_models answered in this conversation (even when no price could be read from it). */
  asked: boolean;
  /** Model id → its kind, the price line («оптом $X · у нас N кр. (≈ $Y)») and its credits when the answer gave them. */
  models: Map<string, { kind?: string; price: string; credits?: number }>;
}

export const ALLOW: Decision = { allow: true };
export const FULL_HINT = "switch the Brain to Full access in the composer";
export const ASK_HINT = "Gargona asks the creator for this in the Brain panel";
/** In place of ASK_HINT while the editor shows no approval cards (Brain approvals off). */
const NO_ASK_HINT = "Gargona cannot ask the creator for this in this version yet";
export const deny = (message: string): Decision => ({ allow: false, message });
export const ask = (message: string, a: Ask): Decision => ({ allow: false, message, ask: a });

/**
 * The refusal Claude gets for an «ask» while the editor shows no approval cards: no promise of a
 * question in the Brain panel; spending says it is off.
 */
export function withoutApprovals(message: string, a: Ask): string {
  if (a.kind === "spend") return `${a.title}: this may spend the creator's money or credits (${a.price || "a paid call"}), and spending through heads is off in this version, so Gargona did not run it.${a.detail ? ` ${a.detail}` : ""} Tell the creator in one sentence what you wanted to make; they can do it in the head themselves.`;
  if (a.kind === "final") return "This is previz: libraries and 3D generation are for final shots, and spending through heads is off in this version (Gargona cannot ask the creator to move the shot to final), so Gargona did not run it. Build the blockout yourself in code (three.js in motion_create, or primitives in Blender); tell the creator in one sentence what a final model would add.";
  return message.split(ASK_HINT).join(NO_ASK_HINT).replace("This command needs the creator's yes", "Studio does not run this command on its own");
}

/** Absolute file paths in the creator's words (quoted ones may contain spaces). */
export function pathsIn(text: string): string[] {
  const s = String(text || "");
  const out: string[] = [];
  for (const m of s.matchAll(/["'«“`]((?:[A-Za-z]:[\\/]|\\\\|\/)[^"'»”`\r\n]{1,400})["'»”`]/g)) out.push(m[1].trim());
  for (const m of s.matchAll(/(?:^|[\s(])((?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|?*«»“”`]{1,400})/g)) out.push(m[1].replace(/[.,;:!?)]+$/, ""));
  return [...new Set(out)].slice(0, 40);
}

/** Every web address in a tool input (strings, arrays and objects, a few levels deep). */
export function urlsIn(v: any, depth = 0, out: string[] = []): string[] {
  if (out.length > 64 || depth > 5 || v == null) return out;
  if (typeof v === "string") {
    for (const m of v.matchAll(URL_RE)) out.push(m[0].replace(/\\(?=[:/])/g, ""));
  } else if (Array.isArray(v)) for (const x of v.slice(0, 200)) urlsIn(x, depth + 1, out);
  else if (typeof v === "object") for (const x of Object.values(v).slice(0, 200)) urlsIn(x, depth + 1, out);
  return out;
}

export function hostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** URL in the one spelling used for comparisons. */
export function normUrl(u: string): string {
  try {
    return new URL(u.trim()).href;
  } catch {
    return u.trim();
  }
}

function knownUrl(u: string, scope?: ToolScope): boolean {
  const host = hostOf(u);
  if (!host) return false;
  if (DOC_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  if (!scope) return false;
  return scope.hosts.has(host) || scope.urls.has(normUrl(u));
}

/**
 * Hosts on this computer or the local network: never trusted from a head's or a page's answer, and
 * Studio never opens them unless the creator wrote the address.
 */
const INTERNAL_HOST = /^(localhost|[^.]+|.+\.(localhost|local|internal|lan|home|corp|intranet)|127(\.\d{1,3}){3}|0\.0\.0\.0|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])(\.\d{1,3}){2}|\[[0-9a-f:.]*\])$/i;
/** Variant C (owner's decision): no downloading from YouTube inside Gargona. */
const YOUTUBE_HOST = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|googlevideo\.com)$/i;

export function isInternalHost(host: string): boolean {
  return !!host && INTERNAL_HOST.test(host);
}

/**
 * Web addresses a call may reach: the creator's links and sites, search results and pages, reference
 * docs; `opts.headUrls` (only media_import_url) also accepts public results a head returned.
 */
export function urlDecision(urls: string[], scope: ToolScope | undefined, what: string, opts: { headUrls?: boolean } = {}): Decision {
  const unknown = new Set<string>();
  const shown: string[] = [];
  for (const u of urls) {
    if (knownUrl(u, scope)) continue;
    if (opts.headUrls && scope?.headUrls?.has(normUrl(u)) && !isInternalHost(hostOf(u))) continue;
    const host = hostOf(u);
    if (!host || isInternalHost(host)) return deny(`${what} (${host || u.slice(0, 60)}) is on this computer or the local network and did not come from you, so Studio does not open it. Paste the link in your message, or ${FULL_HINT}.`);
    unknown.add(host);
    if (shown.length < 5) shown.push(u.slice(0, 300));
  }
  if (!unknown.size) return ALLOW;
  const hosts = [...unknown];
  return ask(`${what} (${hosts.join(", ")}) did not come from you or a web search (a head's results only come in with media_import_url), so Studio does not open it on its own: ${ASK_HINT}. You can also paste the link in your message, or ${FULL_HINT}.`, { kind: "network", keys: hosts.map((h) => `network:${h}`), title: `${what}: ${hosts.join(", ")}`, detail: shown.join("\n") });
}

/** Absolute, symlinks resolved, case-folded on Windows. */
export function canon(p: string): string {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    // Does not exist (yet): resolve the nearest folder that does, so a link inside the project that
    // points outside is followed for new files too.
    let dir = path.dirname(r);
    let rest = path.basename(r);
    for (let i = 0; i < 64 && dir !== path.dirname(dir); i++) {
      try {
        r = path.join(fs.realpathSync.native(dir), rest);
        break;
      } catch {
        rest = path.join(path.basename(dir), rest);
        dir = path.dirname(dir);
      }
    }
  }
  return process.platform === "win32" ? r.toLowerCase() : r;
}

export function inside(p: string, root: string): boolean {
  return p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

function pathAllowed(p: string, scope?: ToolScope): boolean {
  if (!scope || !p) return false;
  const c = canon(p);
  if (SECRET_FILE.test(c)) return false;
  if (scope.roots.some((r) => inside(c, canon(r)))) return true;
  // Frames and long results Claude Code saved for this session.
  if (scope.session && scope.sessionsDir && inside(c, canon(scope.sessionsDir)) && c.split(/[\\/]/).includes(scope.session.toLowerCase())) return true;
  return false;
}

/** Settings folders of tools that would run code from them later (hooks, tasks, MCP servers). */
const TOOL_SETTINGS = /(^|[\\/])(\.claude|\.mcp\.json|\.vscode|\.idea)([\\/]|$)/i;

/**
 * Why a path is never changed (or read by a command) in Studio, or null: Gargona's own data (except
 * the workspace and the caches), Claude's and Claude Desktop's settings, tool settings folders,
 * autostart, system and program folders, shell and PowerShell profiles.
 */
export function protectedReason(c: string): string | null {
  if (TOOL_SETTINGS.test(c)) return "a tool's settings folder (it could run code later)";
  const home = canon(gargonaHome());
  if (inside(c, home) && !inside(c, canon(path.join(home, "workspace"))) && !inside(c, canon(cacheDir()))) return "Gargona's own data";
  const u = os.homedir();
  const env = process.env;
  const dirs: [string | undefined, string][] = [
    [env.CLAUDE_CONFIG_DIR?.trim() || undefined, "Claude's settings"],
    [path.join(u, ".claude"), "Claude's settings"],
    [env.APPDATA && path.join(env.APPDATA, "Claude"), "Claude Desktop's settings"],
    [path.join(u, "Library", "Application Support", "Claude"), "Claude Desktop's settings"],
    [path.join(u, ".config", "Claude"), "Claude Desktop's settings"],
    [env.APPDATA && path.join(env.APPDATA, "Microsoft", "Windows", "Start Menu"), "the Start menu and autostart"],
    [env.PROGRAMDATA && path.join(env.PROGRAMDATA, "Microsoft", "Windows", "Start Menu"), "the Start menu and autostart"],
    [path.join(u, ".config", "autostart"), "autostart"],
    [path.join(u, "Library", "LaunchAgents"), "autostart"],
    [env.WINDIR || env.SystemRoot, "Windows"],
    [env.ProgramFiles, "installed programs"],
    [env["ProgramFiles(x86)"], "installed programs"],
    [path.join(u, "Documents", "PowerShell"), "PowerShell profiles"],
    [path.join(u, "Documents", "WindowsPowerShell"), "PowerShell profiles"],
  ];
  // The temp folder is scratch space even where it lives under the system folder (C:\Windows\Temp).
  const temp = canon(os.tmpdir());
  for (const [d, why] of dirs) if (d && inside(c, canon(d)) && !(inside(c, temp) && !inside(canon(d), temp))) return why;
  if (process.platform !== "win32" && /^\/(etc|usr|bin|sbin|boot|System|Library)(\/|$)/.test(c)) return "the system";
  if (c === canon(path.join(u, ".claude.json"))) return "Claude's settings";
  for (const f of [".bashrc", ".bash_profile", ".profile", ".zshrc", ".zprofile", ".gitconfig", ".condarc", ".pypirc"]) if (c === canon(path.join(u, f))) return "a shell or tool profile";
  return null;
}

type PathClass = "write" | "read" | "outside" | "protected" | "secret";

function classifyPath(p: string, scope: ToolScope): { cls: PathClass; canon: string; why?: string } {
  const c = canon(p);
  if (SECRET_FILE.test(c)) return { cls: "secret", canon: c };
  const why = protectedReason(c);
  if (why) return { cls: "protected", canon: c, why };
  if ((scope.writeRoots || scope.roots).some((r) => inside(c, canon(r)))) return { cls: "write", canon: c };
  if (pathAllowed(p, scope)) return { cls: "read", canon: c };
  return { cls: "outside", canon: c };
}

/** Approvals for files outside the project are remembered per folder. */
function outsideKey(c: string): string {
  let dir = c;
  try {
    if (!fs.statSync(c).isDirectory()) dir = path.dirname(c);
  } catch {
    dir = path.dirname(c);
  }
  return `outside:${dir}`;
}

/** The fixed part of an absolute glob ("C:/media/*.mp4" -> "C:/media"). */
function globBase(pattern: string): string {
  const parts = pattern.split(/[\\/]/);
  const i = parts.findIndex((x) => /[*?[\]{}]/.test(x));
  return (i < 0 ? parts : parts.slice(0, i)).join("/") || "/";
}

const PARENT = /(^|[\\/])\.\.([\\/]|$)/;
const SECRET_MSG = "holds secrets (keys, passwords, tokens) or repository internals, which the Brain never reads or changes";

export function fileDecision(name: string, input: any, scope?: ToolScope): Decision {
  const where = scope?.roots.length ? ` Studio reads only this project's folders (${scope.roots.slice(0, 3).join("; ")}${scope.roots.length > 3 ? "; …" : ""}).` : " Studio reads only this project's folders.";
  const outside = (what: string, p: string = what) => {
    const c = scope && path.isAbsolute(p) ? classifyPath(p, scope) : null;
    if (c?.cls === "secret") return deny(`${what} ${SECRET_MSG}.`);
    if (!c || c.cls === "protected") return deny(`${what} is outside this project's folders.${where} Import the file with media_import, or ${FULL_HINT}.`);
    return ask(`${what} is outside this project's folders.${where} ${ASK_HINT}; you can also import the file with media_import, or ${FULL_HINT}.`, { kind: "outside", keys: [outsideKey(c.canon)], title: "Read files outside the project", detail: what });
  };
  if (name === "Read") {
    const p = typeof input.file_path === "string" ? input.file_path : "";
    if (!p) return ALLOW; // the tool itself rejects a call without a path
    if (scope && SECRET_FILE.test(canon(p))) return deny(`${p} ${SECRET_MSG}.`);
    return pathAllowed(p, scope) ? ALLOW : outside(p);
  }
  const dir = typeof input.path === "string" ? input.path : "";
  if (!dir) return deny(`${name} needs a folder of this project as its path.${where}`);
  if (!pathAllowed(dir, scope)) return outside(dir);
  const pattern = name === "Glob" ? input.pattern : input.glob;
  if (typeof pattern === "string" && pattern) {
    if (PARENT.test(pattern)) return deny(`${pattern} climbs out of this project's folders.${where}`);
    if (path.isAbsolute(pattern) && !pathAllowed(globBase(pattern), scope)) return outside(pattern, globBase(pattern));
  }
  return ALLOW;
}

/** Write / Edit in Studio: inside the project's folders; outside asks; secrets and settings never. */
export function writeDecision(name: string, input: any, scope?: ToolScope): Decision {
  const p = typeof input.file_path === "string" ? input.file_path : "";
  if (!scope) return deny(`${name} works inside the open project's folders, and the Brain does not know them yet (${FULL_HINT} to write elsewhere).`);
  if (!p) return ALLOW; // the tool itself rejects a call without a path
  if (!path.isAbsolute(p)) return deny(`${name} needs an absolute path inside this project's folders.`);
  const c = classifyPath(p, scope);
  if (c.cls === "secret") return deny(`${p} ${SECRET_MSG}.`);
  if (c.cls === "protected") return deny(`${p} is ${c.why}, which the Brain never changes.`);
  if (/\.gargona$/i.test(c.canon)) return deny(`${p} is a Gargona project file: change it through Gargona's tools, so the open editor stays in sync.`);
  if (scope.trash && inside(c.canon, canon(scope.trash)) && fs.existsSync(c.canon)) return deny(`${p} is a copy kept in the project's trash: leave it as it is, and write the new version elsewhere.`);
  if (c.cls === "write") return ALLOW;
  return ask(`${name} ${p}: this file is outside this project's folders, so ${ASK_HINT}. Write inside the project instead (project_workspace), or ${FULL_HINT}.`, { kind: "outside", keys: [outsideKey(c.canon)], title: "Write files outside the project", detail: p });
}

/**
 * A local path named by a whole string value of a tool input (not a path inside free text): `abs` when it
 * resolves to an absolute path (absolute, file://, «~», %VAR%, $VAR, ${VAR}, $env:VAR), or why it cannot
 * be placed: a relative path that climbs with «..», or a form Gargona cannot resolve (an unknown
 * variable, «~user», a drive-relative path). A head resolves such paths against its own folder.
 */
export interface ArgPathRef {
  raw: string;
  abs?: string;
  why?: "climbs" | "unresolved";
}

/** A variable of this process's environment by name (case-insensitive on Windows). */
function envVar(name: string): string | undefined {
  const v = process.env[name];
  if (v !== undefined || process.platform !== "win32") return v;
  const k = Object.keys(process.env).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? process.env[k] : undefined;
}

const ABS_PATH = (s: string) => /^[a-z]:[\\/]/i.test(s) || /^\\\\[^\\]/.test(s) || (process.platform !== "win32" && s.startsWith("/") && !s.startsWith("//"));

function argPathRef(v: string): ArgPathRef | null {
  let s = v.trim();
  if (!s || s.length >= 1024 || /[\r\n]/.test(s)) return null;
  if (/^file:\/\//i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch {
      return { raw: v.trim(), why: "unresolved" };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return null; // a web address (checked as one), not a path
  // Win32 namespace prefixes (\\?\C:\…, \\.\C:\…, \\?\UNC\server\share) name the same files.
  s = s.replace(/^[\\/]{2}[?.][\\/](UNC[\\/])?/i, (_m, unc) => (unc ? "\\\\" : ""));
  if (ABS_PATH(s)) return { raw: v.trim(), abs: s };
  // «~», «~/…», «~\…» (the home folder); «~user/…» cannot be placed.
  const tilde = /^~([\\/].*)?$/s.exec(s);
  if (tilde) return { raw: s, abs: path.join(os.homedir(), tilde[1] || "") };
  if (/^~[^\\/\s]+[\\/]/.test(s)) return { raw: s, why: "unresolved" };
  // A variable at the start: %NAME%\…, $NAME/…, ${NAME}/…, $env:NAME\…
  const env = /^(?:%([A-Za-z_][\w()]*)%|\$env:([A-Za-z_]\w*)|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*))(?=$|[\\/])(.*)$/s.exec(s);
  if (env) {
    const val = envVar(env[1] || env[2] || env[3] || env[4]);
    const full = val ? val + env[5] : "";
    return full && ABS_PATH(full) ? { raw: s, abs: full } : { raw: s, why: "unresolved" };
  }
  // A drive-relative path (C:foo\bar) is relative to that drive's current folder.
  if (/^[a-z]:(?![\\/])[^\s]*[\\/]/i.test(s)) return { raw: s, why: "unresolved" };
  // A relative path climbing with «..» (a head resolves it against its own folder).
  if (s.length < 400 && /[\\/]|^\.\.$/.test(s) && PARENT.test(s)) return { raw: s, why: "climbs" };
  return null;
}

/** Local paths named by whole string values of a tool input, a few levels deep (see ArgPathRef). */
export function argPathRefs(v: any, depth = 0, out: ArgPathRef[] = []): ArgPathRef[] {
  if (out.length > 64 || depth > 5 || v == null) return out;
  if (typeof v === "string") {
    const r = argPathRef(v);
    if (r) out.push(r);
  } else if (Array.isArray(v)) for (const x of v.slice(0, 200)) argPathRefs(x, depth + 1, out);
  else if (typeof v === "object") for (const x of Object.values(v).slice(0, 200)) argPathRefs(x, depth + 1, out);
  return out;
}

/** Absolute local paths that are whole string values of a tool input (not paths inside free text). */
export function argPaths(v: any): string[] {
  return argPathRefs(v)
    .map((r) => r.abs)
    .filter((p): p is string => !!p);
}

/**
 * Why no client may make the engine's FFmpeg or FFprobe open a path (secrets, Gargona's data, Claude's
 * settings, autostart, the system), or null. The engine checks it for every client and access level,
 * mode A included (note 26 §7.4 «Проверка — в движке»).
 */
export function closedPath(p: string): string | null {
  const c = canon(p);
  if (SECRET_FILE.test(c)) return "holds secrets (keys, passwords, tokens) or repository internals, which Gargona's tools never open";
  const why = protectedReason(c);
  return why ? `is ${why}, which Gargona's tools never open` : null;
}

/** Why a path is never handed to a tool in any access level (secrets, Gargona's data, settings), or null. */
function neverPath(p: string): string | null {
  const c = canon(p);
  if (SECRET_FILE.test(c)) return SECRET_MSG;
  const why = protectedReason(c);
  return why ? `is ${why}, which the Brain never hands out` : null;
}

/**
 * Local paths in the arguments of a head (an external MCP server), note 26 §4.4 п.1, §7.9 п.9: in Studio
 * only the project's own folders (the same classes as Read) — a path outside, a relative path climbing
 * with «..» or one Gargona cannot resolve is refused, not asked: a «yes» to reading a folder must never
 * let a head receive files from it. In every access level secrets, Gargona's data and Claude's settings
 * are never handed to a head; Full access only skips the project-folder rule.
 */
export function headPathsDecision(input: any, scope: ToolScope | undefined, what: string, full = false): Decision {
  const refs = argPathRefs(input);
  if (!refs.length) return ALLOW;
  for (const r of refs) {
    const never = r.abs ? neverPath(r.abs) : null;
    if (never) return deny(`${what}: ${r.raw} ${never}.`);
  }
  if (full) return ALLOW;
  const how = `A head gets every file it is given, so Studio hands heads only this project's own files. Import the file into the project first (media_import) and pass that, or ${FULL_HINT}.`;
  if (!scope) return deny(`${what} names files (${refs[0].raw}), and the Brain does not know this project's folders yet.`);
  const climbing = refs.find((r) => r.why === "climbs");
  if (climbing) return deny(`${what}: ${climbing.raw} climbs out of a folder with «..», and Studio cannot tell where it leads. ${how}`);
  const unresolved = refs.find((r) => r.why === "unresolved");
  if (unresolved) return deny(`${what}: Gargona cannot tell where ${unresolved.raw} points. ${how}`);
  const outside = refs.filter((r) => r.abs && classifyPath(r.abs, scope).cls === "outside").map((r) => r.raw);
  if (outside.length) return deny(`${what} names files outside this project's folders (${outside.slice(0, 3).join("; ")}). ${how}`);
  return ALLOW;
}

/**
 * Files Gargona imports into the project (media_import, a file: URL in media_import_url): never secrets,
 * Gargona's data or Claude's settings (every tier). In Studio the project's folders and paths the creator
 * wrote import at once; another folder asks first (remembered per folder, apart from reading it), since an
 * imported file becomes part of the project that Claude reads and may hand to heads.
 */
export function importPathsDecision(paths: string[], scope: ToolScope | undefined, full = false): Decision {
  const list = paths.filter((p) => typeof p === "string" && p.trim()).map((p) => p.trim());
  for (const p of list) {
    if (!path.isAbsolute(p)) continue; // the engine refuses relative paths itself
    const never = neverPath(p);
    if (never) return deny(`Importing ${p}: it ${never}.`);
  }
  if (full || !list.length) return ALLOW;
  if (!scope) return deny("Importing files: the Brain does not know this project's folders yet.");
  const outside: string[] = [];
  const keys: string[] = [];
  for (const p of list) {
    if (!path.isAbsolute(p)) continue;
    const c = classifyPath(p, scope);
    if (c.cls === "outside") {
      outside.push(p);
      keys.push(outsideKey(c.canon).replace(/^outside:/, "import:"));
    }
  }
  if (!outside.length) return ALLOW;
  return ask(`Importing ${outside.slice(0, 3).join("; ")}: these files are outside this project's folders and the creator did not name them, so ${ASK_HINT}. Once imported they are part of the project.`, { kind: "outside", keys: [...new Set(keys)], title: "Import files from outside the project", detail: outside.slice(0, 8).join("\n") });
}

/**
 * A file FFprobe reads (tools_ffprobe) in Studio: secrets and settings never (every tier), the project's
 * folders at once, another folder asks like Read.
 */
export function probePathDecision(p: string, scope: ToolScope | undefined, full = false): Decision {
  const never = neverPath(p);
  if (never) return deny(`FFprobe: ${p} ${never}.`);
  if (full) return ALLOW;
  if (!scope) return deny("FFprobe works on the open project's files, and the Brain does not know them yet.");
  const c = classifyPath(p, scope);
  if (c.cls === "read" || c.cls === "write" || pathAllowed(p, scope)) return ALLOW;
  return ask(`FFprobe ${p}: this file is outside this project's folders, so ${ASK_HINT}; you can also import it with media_import, or ${FULL_HINT}.`, { kind: "outside", keys: [outsideKey(c.canon)], title: "Read files outside the project", detail: p });
}

/** The first bytes of a file as text (FFmpeg checks look for playlists and manifests), or null. */
function peekFile(p: string): string | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(p, "r");
    const buf = Buffer.alloc(2048);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined)
      try {
        fs.closeSync(fd);
      } catch {
        /* closed */
      }
  }
}

/**
 * The folder checks tools_ffmpeg (mcp-manager-ffmpeg.ts) needs for a Studio turn: what may be read and
 * written, a look at the first bytes of an input, and where relative paths resolve (the engine's renders
 * folder inside the project's .assets, when the turn knows it).
 */
export function ffmpegPaths(scope: ToolScope): { canRead(p: string): boolean; canWrite(p: string): boolean; peek(p: string): string | null; base?: string } {
  const assets = (scope.writeRoots || []).find((r) => /\.assets[\\/]?$/i.test(r));
  return {
    canRead: (p) => {
      const c = classifyPath(p, scope).cls;
      return c === "read" || c === "write";
    },
    canWrite: (p) => classifyPath(p, scope).cls === "write",
    peek: (p) => (path.isAbsolute(p) ? peekFile(p) : null),
    ...(assets ? { base: path.join(assets, "renders") } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------
// Studio commands (Bash / PowerShell): guarded by path and network, not by tool set. A best-effort
// static reading of the command line, not an OS sandbox: it reads every simple command (also inside
// PowerShell blocks, subshells, bash -c, pwsh -Command, cmd /c, $(...), heredocs, npm scripts, script
// files in the project and the project modules they import), resolves the paths it names against
// the folder the command runs in, and finds network, install, process, deletion and system commands.
// What it cannot read (code piped in from another command, built at run time, or starting other
// programs) asks the creator, and such a «yes» is never remembered.

/** A word of a command line: quotes removed; `redir`: the target of a redirect (`input`: <, `append`: >>). */
interface Word {
  t: string;
  quoted: boolean;
  redir?: boolean;
  input?: boolean;
  append?: boolean;
}

/**
 * A simple command. `pipe`: its input is the previous command's output; `stdin`: the text a heredoc
 * or a here-string feeds it (`expands`: an unquoted heredoc delimiter, so $(...) in it runs);
 * `call`: PowerShell's & operator runs it.
 */
export type Segment = Word[] & { pipe?: boolean; stdin?: string; call?: boolean; expands?: boolean };
/** The simple commands of a line; `text`: the line without its heredoc bodies (data, not commands). */
export type Split = Segment[] & { text: string };

/** A short content hash: «yes for this conversation» to code covers that exact code only. */
function sha(s: string): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
}

/** The index of the ")" closing the "(" at `i` (quoted text skipped), or the last index. */
function closeParen(s: string, i: number, shell: "bash" | "powershell" = "bash"): number {
  const esc = shell === "bash" ? "\\" : "`";
  let depth = 0;
  let q: string | null = null;
  for (let k = i; k < s.length; k++) {
    const ch = s[k];
    if (q) {
      if (ch === q) q = null;
      else if (ch === esc && q === '"') k++;
      continue;
    }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === esc) k++;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return k;
  }
  return s.length - 1;
}

/** Command substitutions inside a word: bash $(...), `...`, <(...), >(...); PowerShell $(...), @(...). */
const SUBST_BASH = /\$\(([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*)\)|`([^`]*)`|[<>]\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
const SUBST_PS = /[$@]\(([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*)\)/g;

/**
 * Split a command line into simple commands (&&, ||, ;, |, &, new lines, and the blocks and subshells
 * of { } and ( )) made of words. Heredoc bodies and PowerShell here-strings are text, not commands:
 * a heredoc becomes the `stdin` of its command, a here-string a quoted word.
 */
export function splitCommand(cmd: string, shell: "bash" | "powershell" = "bash"): Split {
  const segs = [] as unknown as Split;
  const bodies: [number, number][] = [];
  const fresh = () => [] as unknown as Segment;
  let cur = fresh();
  let tok = "";
  let has = false;
  let quoted = false;
  let paren = 0; // a "(" inside a word (scale=trunc(iw/2), ::Delete('x')): its ")" stays in the word
  let redir: "" | "out" | "append" | "in" | "heredoc" | "herestr" = "";
  let strip = false;
  let q: string | null = null;
  const docs: { delim: string; strip: boolean; seg: Segment; expands: boolean }[] = [];
  const push = () => {
    if (has) {
      if (redir === "heredoc") docs.push({ delim: tok, strip, seg: cur, expands: !quoted }); // <<'EOF' keeps $(...) as text
      else if (redir === "herestr") cur.stdin = tok;
      else if (redir) cur.push({ t: tok, quoted, redir: true, ...(redir === "in" ? { input: true } : redir === "append" ? { append: true } : {}) });
      else cur.push({ t: tok, quoted });
      redir = "";
    }
    tok = "";
    has = false;
    quoted = false;
    paren = 0;
  };
  const end = (next: { pipe?: boolean; call?: boolean } = {}) => {
    push();
    redir = "";
    if (cur.length || cur.stdin !== undefined) segs.push(cur);
    cur = fresh();
    if (next.pipe) cur.pipe = true;
    if (next.call) cur.call = true;
  };
  // Heredoc bodies start on the line after their <<: read them up to the delimiter line.
  const readDocs = (from: number): number => {
    let at = from;
    for (const d of docs.splice(0)) {
      const start = at;
      const body: string[] = [];
      while (at < cmd.length) {
        let nl = cmd.indexOf("\n", at);
        if (nl < 0) nl = cmd.length;
        let line = cmd.slice(at, nl).replace(/\r$/, "");
        at = nl + 1;
        if (d.strip) line = line.replace(/^\t+/, "");
        if (line === d.delim) break;
        body.push(line);
      }
      d.seg.stdin = body.join("\n");
      if (d.expands) d.seg.expands = true;
      bodies.push([start, Math.min(at, cmd.length)]);
    }
    return at;
  };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (q) {
      if (ch === q) q = null;
      else if (ch === "\\" && q === '"' && shell === "bash" && /["\\$`\n]/.test(cmd[i + 1] || "")) {
        i++;
        if (cmd[i] !== "\n") tok += cmd[i];
      } else if (ch === "`" && q === '"' && shell === "powershell" && i + 1 < cmd.length) tok += cmd[++i];
      else tok += ch;
      continue;
    }
    // PowerShell here-strings (@' ... '@, @" ... "@): text with any quotes and new lines.
    if (shell === "powershell" && !has && ch === "@" && (cmd[i + 1] === "'" || cmd[i + 1] === '"') && /^\r?\n/.test(cmd.slice(i + 2, i + 4))) {
      const close = new RegExp(`\\n${cmd[i + 1]}@`, "g");
      close.lastIndex = i + 2;
      const m = close.exec(cmd);
      tok = cmd
        .slice(i + 2, m ? m.index : cmd.length)
        .replace(/^\r?\n/, "")
        .replace(/\r$/, "");
      has = true;
      quoted = true;
      i = m ? m.index + m[0].length - 1 : cmd.length - 1;
      continue;
    }
    if ((ch === "\\" && shell === "bash") || (ch === "`" && shell === "powershell")) {
      // The shell's escape character keeps the next character as it is; at a line end it continues the line.
      if (cmd[i + 1] === "\r" && cmd[i + 2] === "\n") i += 2;
      else if (cmd[i + 1] === "\n") i++;
      else if (i + 1 < cmd.length) {
        tok += cmd[++i];
        has = true;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      q = ch;
      has = true;
      quoted = true;
    } else if (ch === "$" && cmd[i + 1] === "{") {
      const j = cmd.indexOf("}", i + 2);
      const stop = j < 0 ? cmd.length - 1 : j;
      tok += cmd.slice(i, stop + 1);
      has = true;
      i = stop;
    } else if ((ch === "$" && cmd[i + 1] === "(") || (shell === "powershell" && ch === "@" && cmd[i + 1] === "(") || (shell === "bash" && ch === "`")) {
      // $(...), $((...)), `...` (and PowerShell's @(...)) stay inside their word: walkCommand reads what runs inside them.
      const stop = ch === "`" ? (cmd.indexOf("`", i + 1) + 1 || cmd.length) - 1 : closeParen(cmd, i + 1, shell);
      tok += cmd.slice(i, stop + 1);
      has = true;
      i = stop;
    } else if (ch === "\n") {
      end();
      if (docs.length) i = readDocs(i + 1) - 1;
    } else if (ch === " " || ch === "\t" || ch === "\r") push();
    else if (ch === ";") end();
    else if (ch === "&" || ch === "|") {
      const double = cmd[i + 1] === ch;
      if (double) i++;
      end(double ? {} : ch === "|" ? { pipe: true } : shell === "powershell" ? { call: true } : {});
    } else if (ch === "(" || ch === ")") {
      if (ch === "(" && has) {
        paren++;
        tok += ch;
      } else if (ch === ")" && paren > 0) {
        paren--;
        tok += ch;
      } else end(); // a subshell, block or subexpression: the commands in it are simple commands too
    } else if (ch === "{" || ch === "}") {
      // PowerShell script blocks; bash command groups ({ and } as words of their own, not brace expansion).
      if (shell === "powershell" || (!has && (ch === "}" || /^(\s|;|&|\||$)/.test(cmd.slice(i + 1, i + 2))))) end();
      else {
        tok += ch;
        has = true;
      }
    } else if (ch === ">" || ch === "<") {
      if (shell === "bash" && cmd[i + 1] === "(") {
        // <(...) / >(...): a file name for the program; walkCommand reads what runs inside.
        push();
        const stop = closeParen(cmd, i + 1);
        tok = cmd.slice(i, stop + 1);
        has = true;
        i = stop;
        push();
        continue;
      }
      if (has && !quoted && /^\d$/.test(tok)) {
        tok = ""; // the 2 of 2>file
        has = false;
      }
      push();
      if (ch === "<" && cmd[i + 1] === "<") {
        if (cmd[i + 2] === "<") {
          i += 2;
          redir = "herestr"; // <<< "text": the text is the command's input
        } else {
          i++;
          strip = cmd[i + 1] === "-";
          if (strip) i++;
          redir = shell === "bash" ? "heredoc" : "in";
        }
        continue;
      }
      let append = false;
      while (cmd[i + 1] === ">") {
        i++;
        append = true;
      }
      if (cmd[i + 1] === "&") {
        i++; // 2>&1
        while (/\d/.test(cmd[i + 1] || "")) i++;
        continue;
      }
      redir = ch === "<" ? "in" : append ? "append" : "out";
    } else {
      tok += ch;
      has = true;
    }
  }
  end();
  if (docs.length) readDocs(cmd.length);
  let text = cmd;
  for (const [a, b] of bodies.reverse()) text = text.slice(0, a) + text.slice(b);
  segs.text = text;
  return segs;
}

const NULL_DEVICE = /^(\/dev\/(null|stdout|stderr|stdin)|nul:?|\$null|-)$/i;
const SECRET_NAME = /(key|token|secret|passw|_pwd$|credential|auth|cookie|session|private)/i;
/** Environment variables a command reads ($X, ${X}, %X%, $env:X, ${env:X}, env:X), in any case. */
const ENV_IN_COMMAND = /\$env:([A-Za-z_]\w*)|\$\{env:([A-Za-z_]\w*)\}|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|%([A-Za-z_]\w*)%|\benv:\\?([A-Za-z_]\w*)/gi;
/** Environment variables code reads by name (process.env.X, os.environ["X"], getenv("X"), $env:X, ENV["X"]). */
const ENV_IN_CODE = /(?:process\.env\.|process\.env\[\s*['"`]|os\.environ(?:\.get)?\s*[([]\s*['"]|getenv\s*\(\s*['"]|\$env:|\$\{env:|Deno\.env\.get\s*\(\s*['"]|Bun\.env\.|import\.meta\.env\.|ENV\[\s*['"]|ENV\.fetch\s*\(\s*['"]|\$ENV\{\s*['"]?)([A-Za-z_]\w*)/gi;
/** Code that reads the whole environment (every key the creator has set) instead of one variable by its name. */
const ENV_DUMP_CODE = /\bos\.environ\b(?!\s*(?:\.get\s*\(\s*['"]|\[\s*['"]|\.setdefault\s*\(\s*['"]|\.pop\s*\(\s*['"]))|\bos\.environb\b|\bprocess\.env\b(?!\s*(?:\.[A-Za-z_$]|\[\s*['"`]))|\b(?:os\.)?getenv\s*\(\s*\)|\bENV\.(to_h|to_a|to_hash|each\w*|keys|values|inspect|map|select|filter|sort|reject|find|dup|clone)\b|\$_ENV\b|\$_SERVER\b|\bDeno\.env\.toObject\b|\bBun\.env\b(?!\.)|%ENV\b/;
/** Listing the whole environment from a command or code (PowerShell's Env: drive, .NET, /proc). */
const ENV_DUMP_ANY = /\[(System\.)?Environment\]::GetEnvironmentVariables?\b|\b(Get-ChildItem|gci|dir|ls)\s+(-Path\s+|-LiteralPath\s+)?Env:|\/proc\/[\w-]+\/environ\b/i;
const ENV_MSG = "it reads the whole environment, which holds the creator's keys: read only the variable you need, by its name (programs a script starts get the environment anyway)";
const ENV_CMD_MSG = "it reads the environment or stored credentials, which may hold secrets";
/** Secret files named anywhere in a command or a script (also inside code). */
const SECRET_WORD = /(^|[^\w.-])(\.env(\.[\w-]+)?|\.npmrc|\.netrc|\.pgpass|\.git-credentials|\.credentials\.json|credentials\.json|bridge\.json|mcp\.json|mcp-empty\.json|settings-guard\.json|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|[\w-]+\.(pem|p12|pfx|kdbx|keychain))(?=$|[^\w.-])/i;
/** Absolute paths inside a command or code (drive, escaped drive, UNC). */
const ABS_IN_TEXT = /(?<![\w$%\\/])([A-Za-z])\\?:[\\/][^\s"'`|&;<>()[\]{},*?]*/g;
const UNC_IN_TEXT = /(?<![\w\\])\\\\[\w.$-]+\\[^\s"'`|&;<>()[\]{},*?]*/g;
const REGISTRY = /\b(HKCU|HKLM|HKCR|HKU|HKCC|HKEY_[A-Z_]+)(:|\\)|Registry::/i;
/** Network APIs in code (python -c, node -e, scripts). */
const NET_CODE = /\b(urllib|urlopen|urllib3|requests\.(get|post|put|patch|delete|head|request|Session)|http\.client|httpx|aiohttp|pycurl|socket\.(socket|create_connection)|websocket|smtplib|ftplib|paramiko|XMLHttpRequest|fetch\s*\(|axios|undici|node-fetch|got\s*\(|net\.(connect|createConnection|Socket)|https?\.(get|request)\s*\(|require\(\s*['"](https?|net|dgram|tls)['"]\s*\)|from\s+['"](node:)?(https?|net|dgram|tls)['"]|curl_(init|exec)|Net::HTTP|open-uri|HTTParty|LWP::|HTTP::Tiny|IO::Socket|Net\.WebClient|System\.Net\.|DownloadString|DownloadFile|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer)/i;
/** Code that starts other programs or runs code it builds: what then runs cannot be read before it runs. */
const SPAWN_CODE = /\b(subprocess|os\.(system|popen\d?|exec[lv]p?e?|spawn[lv]p?e?|startfile|posix_spawnp?)|pty\.spawn|child_process|execSync|spawnSync|execFileSync|execFile|Popen|Start-Process|System\.Diagnostics\.Process|ProcessStartInfo|Invoke-Expression|Invoke-Command|Add-Type|__import__|importlib|runpy|ctypes|cffi|webbrowser|shell_exec|passthru|proc_open|IO\.popen|Open3|Kernel\.(spawn|system|exec)|Runtime\.getRuntime|ProcessBuilder|Bun\.spawn|Deno\.(Command|run)|execa|shelljs|vm\.(runIn\w+|Script|compileFunction)|worker_threads)\b|\[scriptblock\]::Create|(?<![.\w$])(eval|exec|execfile|system|popen|spawn|compile)\s*\(|\b(system|exec)\s+['"]|\bnew\s+Function\s*\(|\bqx\s*[({[/]|%x[({[]|\bfrom\s+['"]zx(\/[\w-]+)?['"]/;
/** Deleting from code: deleting goes only to the project's trash, which code cannot be made to do. */
const DELETE_CODE = /\b(os\.(remove|unlink|rmdir|removedirs|truncate)|shutil\.rmtree|send2trash|fs\.(rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|truncate|truncateSync)|fs\.promises\.(rm|unlink|rmdir)|fsp?\.(rm|unlink|rmdir)\s*\(|rimraf|Remove-Item|\[(System\.)?IO\.(File|Directory)\]::Delete|FileUtils\.(rm|rm_r|rm_rf|rm_f|remove\w*)|File\.delete|unlink)\b|\.(unlink|unlinkSync|rmdir|rmdirSync|rm|rmSync|truncateSync)\s*\(|(?<![.\w$])(rm|rmSync|rmdir|rmdirSync|unlinkSync)\s*\(/i;
/** Code that builds paths outside the project from the user profile. */
const HOME_CODE = /\b(expanduser|expandvars|Path\.home|os\.homedir|homedir\s*\(|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMDATA|HOMEPATH|GetFolderPath|SpecialFolder)\b|(?:process\.env|os\.environ|getenv)\W{1,4}HOME\b/;

const CD_CMDS = new Set(["cd", "chdir", "set-location", "sl", "pushd", "push-location"]);
const DELETE_CMDS = new Set(["rm", "rmdir", "del", "erase", "rd", "unlink", "shred", "srm", "rimraf", "trash", "trash-put", "remove-item", "ri", "clear-content", "clc", "clear-item", "cli", "remove-itemproperty", "rp", "truncate"]);
const SYSTEM_CMDS = new Set(["sudo", "doas", "runas", "su", "regedit", "schtasks", "netsh", "setx", "bcdedit", "diskpart", "vssadmin", "wmic", "takeown", "icacls", "cacls", "crontab", "launchctl", "systemctl", "chsh", "visudo", "shutdown", "restart-computer", "stop-computer", "logoff", "set-executionpolicy", "new-service", "set-service", "register-scheduledtask", "new-scheduledtask", "set-mppreference", "add-mppreference", "rundll32", "mshta", "regsvr32", "wscript", "cscript", "msiexec", "certutil", "bitsadmin", "mount", "umount", "chown", "net", "net1", "powercfg", "reagentc", "sfc", "dism", "fsutil", "cipher", "auditpol", "gpupdate", "secedit", "winget", "choco", "scoop", "brew", "apt", "apt-get", "dnf", "yum", "pacman", "snap", "flatpak", "port"]);
const SECRET_CMDS = new Set(["printenv", "cmdkey", "vaultcmd", "get-storedcredential", "security", "dpapi"]);
const PUBLISH_CMDS = new Set(["gh", "twine", "vercel", "netlify", "firebase", "wrangler", "heroku", "flyctl", "fly", "gsutil", "rclone", "aws", "az", "gcloud", "doctl", "send-mailmessage", "sendmail", "mail", "mutt"]);
const DOWNLOAD_CMDS = new Set(["yt-dlp", "youtube-dl", "gallery-dl", "you-get", "streamlink", "lux", "annie", "yt-dlp_x86"]);
const NET_CMDS = new Set(["curl", "wget", "aria2c", "iwr", "irm", "invoke-webrequest", "invoke-restmethod", "start-bitstransfer", "nc", "ncat", "netcat", "socat", "telnet", "ssh", "scp", "sftp", "ftp", "tftp", "test-netconnection", "tnc", "nslookup", "resolve-dnsname", "dig", "host", "ping", "tracert", "traceroute", "http", "https", "xh"]);
const PROCESS_CMDS = new Set(["taskkill", "tskill", "kill", "pkill", "killall", "stop-process", "spps", "start-process", "saps", "start", "open", "xdg-open", "explorer", "invoke-item", "ii", "osascript", "docker", "podman", "wsl"]);
const OPAQUE_CMDS = new Set(["eval", "invoke-expression", "iex", "invoke-command", "icm", "start-job", "sajb"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd"]);
/** Programs that run code: python, python3.12, node22, perl, ... */
const INTERPRETER = /^(python(\d+(\.\d+)?)?w?|py|pypy\d*|node\d*|nodejs|deno|bun|tsx|ts-node|esno|jiti|ruby\d*(\.\d+)?|perl\d*(\.\d+)?|php\d*(\.\d+)?|rscript|lua(jit|\d+(\.\d+)?)?)$/;
/** Wrappers that run the next word as the command. */
const WRAPPERS = new Set(["time", "nohup", "nice", "command", "builtin", "exec", "xargs", "stdbuf", "timeout", "call", "env", "busybox", "toybox"]);
/** Environment managers whose `run` runs the rest as a command (poetry run python x.py). */
const RUNNERS = new Set(["poetry", "pipenv", "pdm", "hatch", "rye", "conda", "mamba", "micromamba"]);
const SCRIPT_EXT = /\.(py|pyw|js|mjs|cjs|ts|mts|cts|rb|pl|php|lua|r|sh|bash|zsh|ps1|psm1|bat|cmd)$/i;
const PKG_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun", "cnpm"]);
const PKG_INSTALL = new Set(["install", "i", "add", "ci", "update", "upgrade", "up", "dlx", "exec", "x", "create", "rebuild", "link", "dedupe"]);
const PKG_PUBLISH = new Set(["publish", "unpublish", "deprecate", "owner", "access", "login", "adduser", "logout", "token", "dist-tag"]);
const YARN_BUILTIN = new Set([...PKG_INSTALL, ...PKG_PUBLISH, "run", "remove", "rm", "uninstall", "init", "info", "why", "list", "ls", "outdated", "config", "cache", "set", "workspace", "workspaces", "help", "audit", "pack", "version", "bin", "global"]);
/** Build tools and test runners: they run the commands of a build file or the project's tests. */
const BUILD_CMDS = new Set(["make", "gmake", "nmake", "mingw32-make", "just", "ninja", "gulp", "grunt", "rake", "invoke", "inv", "mvn", "gradle", "gradlew", "ant", "scons", "bazel", "bazelisk", "meson", "msbuild", "task", "turbo", "nx", "pytest", "py.test", "tox", "nox", "jest", "vitest", "mocha", "ava", "playwright", "cypress", "karma", "phpunit", "rspec"]);
const BUILD_FILES = ["Makefile", "makefile", "GNUmakefile", "justfile", "Justfile", ".justfile", "build.ninja", "gulpfile.js", "Gruntfile.js", "Rakefile", "tasks.py", "noxfile.py", "tox.ini", "pytest.ini", "pyproject.toml", "pom.xml", "build.gradle", "build.xml", "SConstruct", "CMakeLists.txt", "Taskfile.yml", "turbo.json", "package.json", "Cargo.toml", "go.mod"];
/** git settings that make git run other programs or connect elsewhere (never set from Studio). */
const GIT_RUNS = /^(alias\.|core\.(hookspath|sshcommand|fsmonitor|pager|editor|askpass|gitproxy|worktree)|diff\.|difftool\.|merge\.|mergetool\.|filter\.|credential|gpg\.|protocol\.|uploadpack\.|receivepack\.|sequence\.editor|include\.|includeif\.|remote\.[^.]+\.(uploadpack|receivepack|proxy)|http\.|url\.)/i;
const BASH_KEYWORDS = /^(do|then|else|elif|if|while|until|!|done|fi|esac|case|select|function|\{|\}|\(|\))$/;
const PS_KEYWORDS = /^(if|elseif|else|try|catch|finally|foreach|while|do|until|switch|trap|function|filter|param|begin|process|end|return|exit|throw|break|continue|\{|\}|\(|\))$/i;

function cmdName(t: string): string {
  return t
    .replace(/\\/g, "/")
    .split("/")
    .pop()!
    .toLowerCase()
    .replace(/\.(exe|com|cmd|bat)$/, "");
}

function envValue(name: string, cwd: string, vars?: Map<string, string>): string | undefined {
  const own = vars?.get(name.toLowerCase());
  if (own !== undefined) return own;
  if (/^home$/i.test(name)) return os.homedir();
  if (/^pwd$/i.test(name)) return cwd;
  const k = Object.keys(process.env).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? process.env[k] : undefined;
}

/** A word that names a file or folder (not a flag, a number, a URL, user@host or code). `quoted`: it may hold spaces. */
function pathish(t: string, quoted = false): boolean {
  const win = process.platform === "win32";
  if (!t || t.length > 1024 || NULL_DEVICE.test(t)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return false; // URLs: the network pass
  if (/^[A-Za-z]\\?:[\\/]/.test(t) || /^\\\\/.test(t) || /^~([\\/]|$)/.test(t)) return true;
  if (/^(\$env:\w+|\$\{?\w+\}?|%\w+%)([\\/]|$)/i.test(t)) return true;
  if (t.startsWith("/")) return !win || /^\/[A-Za-z]\/./.test(t) || /^\/[^/\s]+\/./.test(t) || /^\/(tmp|dev|etc|usr|home|mnt|proc|var|opt)$/.test(t);
  if (t.startsWith("-") || t.startsWith("+")) return false;
  if (/^[\w.-]*@[\w.-]+/.test(t) || /^[\w-]+(\.[\w-]+)+:/.test(t)) return false; // ssh / scp: user@host, host:path
  if (quoted ? /[\r\n<>|"'`=]|\$\(/.test(t) : /[(){}<>;,|"'`=$\s]/.test(t)) return false;
  if (/^\d+([.:x]\d+)*%?$/i.test(t)) return false; // 1.5, 0:12, 1920x1080
  if (t === "." || t === ".." || t === "*" || /[\\/]/.test(t)) return true;
  return /\.[A-Za-z][A-Za-z0-9_-]{0,7}$/.test(t) || /^\.[A-Za-z]/.test(t);
}

/** A path word, resolved against the folder the command runs in (null: names a variable we cannot resolve). */
function resolveWord(t: string, cwd: string, vars?: Map<string, string>): string | null {
  let s = t.replace(/^~(?=[\\/]|$)/, os.homedir());
  let unknown = false;
  s = s.replace(/\$env:([A-Za-z_][\w()]*)|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|%([A-Za-z_][\w()]*)%/g, (m, a, b, c, d) => {
    const v = envValue(a || b || c || d, cwd, vars);
    if (v === undefined) unknown = true;
    return v ?? m;
  });
  if (unknown) return null;
  if (process.platform === "win32") {
    const m = s.match(/^\/([A-Za-z])(\/.*)?$/); // Git Bash: /c/Users -> C:\Users
    if (m) s = `${m[1].toUpperCase()}:${(m[2] || "/").replace(/\//g, "\\")}`;
  }
  s = s.replace(/^([A-Za-z])\\:/, "$1:"); // FFmpeg filter escaping: C\:/x
  return path.resolve(cwd, s);
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** A file's size and time: a remembered «yes» to an unreadable file holds while the file is unchanged. */
function statKey(p: string): string {
  try {
    const st = fs.statSync(p);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return "missing";
  }
}

interface Finding {
  level: "deny" | "ask";
  msg: string;
  kind?: AskKind;
  keys?: string[];
  title?: string;
  detail?: string;
  /** Only «allow once»: what runs cannot be read, so a remembered «yes» would cover anything. */
  once?: boolean;
}

interface CmdCtx {
  scope: ToolScope;
  shell: "bash" | "powershell";
  depth: number;
  out: Finding[];
  /** The folder commands start in (the Brain's own folder). */
  home: string;
  /** Paths already looked at (each path is classified once). */
  seen: Set<string>;
  /** Variables the command line sets itself ($f = "x.mp4", f=x.mp4, for f in *.mp4), lower-case names. */
  vars: Map<string, string>;
  /** Files the command line writes: a script read from one of them is not what is on disk now. */
  written: Set<string>;
  /** Existing project files the command overwrites: copied into the project's trash before it runs. */
  backups: Set<string>;
  /** Something in the command runs code Gargona did not read (eval, iex, a shell reading another command's output). */
  unread: boolean;
  /** Something in the command reaches the network (a download tool, network code). */
  net: boolean;
}

function inWriteRoots(p: string, scope: ToolScope): boolean {
  const c = canon(p);
  return !protectedReason(c) && (scope.writeRoots || scope.roots).some((r) => inside(c, canon(r)));
}

function opaque(ctx: CmdCtx, msg: string, key: string, detail: string, once = false) {
  ctx.out.push({ level: "ask", kind: "opaque", keys: [key], msg, title: "Run a command Gargona cannot check", detail: detail.slice(0, 400), ...(once ? { once } : {}) });
}

/**
 * Classify one path a command names. `write`: the command writes it (a redirect, a copy's destination,
 * an output file): then a path that is only readable (media folders, a file the creator mentioned, the
 * caches) asks too, and an existing project file is kept in the trash first.
 */
function notePath(ctx: CmdCtx, abs: string | null, word: string, cwd: string, write = false) {
  const { scope, out } = ctx;
  if (abs === null) {
    out.push({ level: "ask", kind: "opaque", keys: [`opaque:var:${word}`], msg: `the path ${word} uses a variable Gargona cannot resolve`, title: "Run a command Gargona cannot check", detail: word });
    return;
  }
  const c = classifyPath(abs, scope);
  const key = write ? `${c.canon}|w` : c.canon;
  if (ctx.seen.has(key)) return;
  ctx.seen.add(key);
  if (write) {
    ctx.written.add(c.canon);
    if (/\.gargona$/i.test(c.canon)) {
      out.push({ level: "deny", msg: `${word} is a Gargona project file: change it through Gargona's tools, so the open editor stays in sync` });
      return;
    }
    if (scope.trash && inside(c.canon, canon(scope.trash)) && fs.existsSync(c.canon)) {
      out.push({ level: "deny", msg: `${word} is already kept in the project's trash: leave it, and give the new file another name` });
      return;
    }
    if (c.cls === "read") {
      out.push({ level: "ask", kind: "outside", keys: [outsideKey(c.canon)], msg: `${word} would be written, and it is outside the project's own folders`, title: "Write files outside the project", detail: abs });
      return;
    }
    if (c.cls === "write") noteOverwrite(ctx, abs, word);
  }
  if (c.cls === "secret") out.push({ level: "deny", msg: `${word} ${SECRET_MSG}` });
  else if (c.cls === "protected") {
    const fromHome = !path.isAbsolute(word.replace(/^~/, "/")) && inside(canon(cwd), canon(ctx.home));
    out.push({ level: "deny", msg: fromHome ? `${word} resolves inside Gargona's own folder, where commands start: begin the command with cd "<project folder>" && (project_workspace gives the folder)` : `${word} is ${c.why}, which the Brain never touches from a command` });
  } else if (c.cls === "outside") out.push({ level: "ask", kind: "outside", keys: [outsideKey(c.canon)], msg: `${word} is outside this project's folders`, title: "Use files outside the project", detail: abs });
}

/** An existing project file the command overwrites: copied into the trash first; a very big one asks. */
function noteOverwrite(ctx: CmdCtx, abs: string, word: string) {
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return; // a new file
  }
  if (!st.isFile()) return;
  if (st.size <= BACKUP_MAX_FILE) ctx.backups.add(abs);
  else ctx.out.push({ level: "ask", kind: "overwrite", keys: [`overwrite:${canon(abs)}`], msg: `it overwrites ${word} (${Math.round(st.size / 1048576)} MB), too big to keep a copy in the project's trash`, title: "Overwrite a big file without a copy", detail: abs });
}

/** Paths, secret files, registry keys, the environment and network addresses named in a text (a command or code). */
function scanText(ctx: CmdCtx, text: string, cwd: string, code: boolean, dir = cwd) {
  const { out, scope } = ctx;
  const sw = text.match(SECRET_WORD);
  if (sw) out.push({ level: "deny", msg: `${sw[2]} ${SECRET_MSG}` });
  if (REGISTRY.test(text)) out.push({ level: "deny", msg: "it changes or reads the Windows registry (system settings)" });
  if (ENV_DUMP_ANY.test(text) || (code && ENV_DUMP_CODE.test(text))) out.push({ level: "deny", msg: code ? ENV_MSG : ENV_CMD_MSG });
  for (const m of text.matchAll(code ? ENV_IN_CODE : ENV_IN_COMMAND)) {
    const name = m.slice(1).find(Boolean) || "";
    if (SECRET_NAME.test(name) && !ctx.vars.has(name.toLowerCase())) {
      out.push({ level: "deny", msg: `it reads the environment variable ${name}, which may hold a secret` });
      break;
    }
  }
  if (code) for (const p of absPathsIn(text)) notePath(ctx, resolveWord(p, cwd, ctx.vars), p, cwd);
  const urls = urlsIn(text).map((u) => u.replace(/[.,;:!?)]+$/, ""));
  // Code that reaches the network may send what it read (the project's files) to any address it names.
  const net = code && NET_CODE.test(text);
  if (net) ctx.net = true;
  if (urls.length) netFinding(ctx, urls, text, net);
  if (!code) return;
  const h = sha(text);
  const detail = text.slice(0, 400);
  if (net && !urls.length) out.push({ level: "ask", kind: "network", keys: [`network:code:${h}`], msg: "the code reaches the network", title: "Run code that reaches the internet", detail });
  if (SPAWN_CODE.test(text)) out.push({ level: "ask", kind: "opaque", keys: [`opaque:spawn:${h}`], once: true, msg: "the code starts other programs or runs code it builds, which Gargona cannot check", title: "Run code that starts other programs", detail });
  if (DELETE_CODE.test(text)) out.push({ level: "ask", kind: "script", keys: [`script:delete:${h}`], msg: `the code deletes files (deleting is only moving them into the project's trash${scope.trash ? `: ${scope.trash}` : ""})`, title: "Run code that deletes files", detail });
  if (HOME_CODE.test(text)) out.push({ level: "ask", kind: "outside", keys: [`outside:profile-code:${h}`], msg: "the code builds paths from the user profile", title: "Run code that uses files in the user profile", detail });
  // The project's own modules it imports run too: read them like the script.
  for (const f of localImports(text, dir, cwd)) runScript(ctx, f, cwd, "code");
}

/** Absolute paths inside code or a filter string: whole quoted literals first (they may hold spaces), then bare ones. */
function absPathsIn(text: string): string[] {
  const out: string[] = [];
  const rest = text.replace(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g, (_m, a, b, c) => {
    const lit = String(a ?? b ?? c ?? "").trim();
    if (/^([A-Za-z]\\?:[\\/]|\\\\)/.test(lit) && lit.length < 1024) out.push(lit);
    else for (const x of lit.matchAll(ABS_IN_TEXT)) out.push(x[0]);
    return " ";
  });
  for (const m of rest.matchAll(ABS_IN_TEXT)) out.push(m[0]);
  for (const m of rest.matchAll(UNC_IN_TEXT)) out.push(m[0]);
  return out.slice(0, 64);
}

/**
 * Network addresses a command or code reaches: known ones download, the rest ask; never YouTube or the
 * local network. Sending data (an upload, or code that reaches the network) asks for every address.
 */
function netFinding(ctx: CmdCtx, urls: string[], text: string, code = false) {
  const { out, scope } = ctx;
  const upload = code || /(^|\s)(-d|--data[\w-]*|-F|--form[\w-]*|-T|--upload-file|-X\s*(POST|PUT|PATCH|DELETE)|--request\s+(POST|PUT|PATCH|DELETE)|--post-(data|file)|-Method\s+(Post|Put|Patch|Delete)|-InFile|-Body)(\s|=|$)/i.test(text);
  const hosts = new Set<string>();
  for (const u of urls) {
    const host = hostOf(u);
    if (host && YOUTUBE_HOST.test(host)) {
      out.push({ level: "deny", msg: "Gargona does not download from YouTube (owner's decision): ask the creator for their own file, or put a link marker on the timeline" });
      return;
    }
    if (!host || isInternalHost(host)) {
      if (knownUrl(u, scope)) continue;
      out.push({ level: "deny", msg: `${host || u.slice(0, 60)} is on this computer or the local network, which Studio commands never reach on their own (${FULL_HINT})` });
      return;
    }
    if (!upload && knownUrl(u, scope)) continue;
    hosts.add(host);
  }
  if (hosts.size) out.push({ level: "ask", kind: "network", keys: [...hosts].map((h) => `network:${upload ? "send:" : ""}${h}`), msg: `it ${code ? "runs code that reaches" : upload ? "sends data to" : "reaches"} ${[...hosts].join(", ")}`, title: upload ? "Send data to the internet" : "Reach the internet", detail: urls.slice(0, 5).join("\n") });
}

/** Read a small text file of the project (scripts, package.json); null when missing or too big. */
function readSmall(p: string): string | null {
  try {
    const st = fs.statSync(p);
    if (!st.isFile() || st.size > 256 * 1024) return null;
    return fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

/** The project's own modules code imports (Python, JavaScript, Ruby, PHP): files that exist next to it or in the folder it runs in. */
function localImports(code: string, dir: string, cwd: string): string[] {
  const found: string[] = [];
  const first = (cands: string[]) => {
    const f = cands.find(isFile);
    if (f) found.push(f);
  };
  for (const m of code.matchAll(/^[ \t]*(?:from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+([^\n#]+)|import[ \t]+([^\n#]+))/gm)) {
    const names = (s: string) =>
      s
        .replace(/[()]/g, "")
        .split(",")
        .map((x) => x.trim().split(/\s+/)[0])
        .filter((x) => /^[A-Za-z_][\w.]*$/.test(x));
    const mods = m[4] !== undefined ? names(m[4]) : m[2] ? [m[2]] : names(m[3] || "");
    for (const mod of mods) {
      const rel = mod.split(".");
      for (const d of [...new Set([dir, cwd])]) first([`${path.join(d, ...rel)}.py`, path.join(d, ...rel, "__init__.py"), `${path.join(d, rel[0])}.py`, path.join(d, rel[0], "__init__.py")]);
    }
  }
  for (const m of code.matchAll(/(?:require\s*\(\s*|import\s*\(\s*|\bfrom\s*|\bimport\s+)['"`](\.{1,2}\/[^'"`\n]+)['"`]/g)) {
    const p = path.resolve(dir, m[1]);
    first([p, ...[".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"].map((e) => p + e), ...["index.js", "index.mjs", "index.ts"].map((f) => path.join(p, f))]);
  }
  for (const m of code.matchAll(/\b(?:require_relative|include(?:_once)?|require_once)\s*\(?\s*['"]([\w./-]+)['"]/g)) {
    const p = path.resolve(dir, m[1]);
    first([p, `${p}.rb`, `${p}.php`]);
  }
  return [...new Set(found)].slice(0, 20);
}

/** python -m <module>: the project's own module file, when there is one. */
function localModule(mod: string, cwd: string): string | undefined {
  if (!/^[A-Za-z_][\w.]*$/.test(mod)) return undefined;
  const rel = mod.split(".");
  return [`${path.join(cwd, ...rel)}.py`, path.join(cwd, ...rel, "__main__.py")].find(isFile);
}

/** What an interpreter's arguments run: inline code, a module, a script (or "-": its input), preloaded files. */
function interpArgs(name: string, plain: string[]): { code: string[]; module?: string; script?: string; preload: string[]; none?: boolean; opaque?: boolean } {
  const fam = /^(py|pypy)/.test(name) ? "py" : /^(node|nodejs|bun|tsx|ts-node|esno|jiti|deno)/.test(name) ? "js" : /^ruby/.test(name) ? "rb" : /^perl/.test(name) ? "pl" : /^php/.test(name) ? "php" : /^lua/.test(name) ? "lua" : "r";
  const codeFlag = { py: /^-[bBdEhiIOqsSuvx]*c$/, js: /^(-e|--eval|-p|--print|-pe)$/, rb: /^-[a-zA-Z]*e$/, pl: /^-[a-zA-Z]*[eE]$/, php: /^-r$/, lua: /^-e$/, r: /^(-e|--expr)$/ }[fam];
  const valueFlag = { py: /^-[WX]$/, js: /^(-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--input-type|--title)$/, rb: /^-[rIC]$/, pl: /^-[IM]$/, php: /^-[cdzt]$/, lua: /^-l$/, r: /^$/ }[fam];
  const res: { code: string[]; module?: string; script?: string; preload: string[]; none?: boolean; opaque?: boolean } = { code: [], preload: [] };
  let k = 0;
  if (name === "deno") {
    const at = plain.findIndex((x) => !x.startsWith("-"));
    const s = at < 0 ? "" : plain[at];
    if (s === "eval") return { ...res, code: [plain.slice(at + 1).filter((x) => !x.startsWith("-")).join(" ")] };
    if (s !== "run") return /^(|fmt|lint|check|info|doc|types|completions|upgrade|help)$/.test(s) ? { ...res, none: true } : { ...res, opaque: true };
    k = at + 1;
  }
  if (name === "bun" && plain[0] === "run") k = 1;
  for (; k < plain.length; k++) {
    const a = plain[k];
    if (a === "--") return { ...res, script: plain[k + 1] };
    if (a === "-") return { ...res, script: "-" };
    if (codeFlag.test(a)) {
      res.code.push(plain[k + 1] ?? "");
      k++;
      if (fam === "pl" || fam === "rb") continue; // perl -e ... -e ...
      return res;
    }
    if (fam === "py" && /^-[bBdEhiIOqsSuvx]*m$/.test(a)) return { ...res, module: plain[k + 1] };
    if (fam === "php" && a === "-f") return { ...res, script: plain[k + 1] };
    if (valueFlag.test(a)) {
      if (fam === "js" && /^\.{1,2}[\\/]/.test(plain[k + 1] || "")) res.preload.push(plain[k + 1]); // node -r ./setup.js
      k++;
      continue;
    }
    if (a.startsWith("-")) continue;
    return { ...res, script: a };
  }
  return res;
}

/** git's subcommand after its global options, the settings it is given (-c key=value) and the folders it is pointed at. */
function gitParts(plain: string[]): { sub?: string; si: number; configs: string[] } {
  const configs: string[] = [];
  let k = 0;
  let sub: string | undefined;
  for (; k < plain.length; k++) {
    const a = plain[k];
    if (a === "-c" || a === "--config-env") configs.push(plain[++k] || "");
    else if (a.startsWith("--config-env=")) configs.push(a.slice(13));
    else if (/^(-C|--git-dir|--work-tree|--namespace|--exec-path)$/.test(a)) k++;
    else if (!a.startsWith("-")) {
      sub = a.toLowerCase();
      break;
    }
  }
  // git clone -c key=value / --config key=value sets the new repository's settings.
  if (sub === "clone") {
    for (let j = k + 1; j < plain.length; j++) {
      if (plain[j] === "-c" || plain[j] === "--config") configs.push(plain[++j] || "");
      else if (plain[j].startsWith("--config=")) configs.push(plain[j].slice(9));
    }
  }
  return { sub, si: k, configs };
}

/** git subcommands that throw away work with no copy anywhere. */
function gitDiscards(sub: string | undefined, rest: string[]): boolean {
  switch (sub) {
    case "reset":
      return rest.some((x) => /^--(hard|merge|keep)$/.test(x));
    case "checkout": {
      if (rest.some((x) => /^(-b|-B|--orphan)$/.test(x))) return false;
      return rest.some((x) => /^(--|\.|-f|--force|--theirs|--ours|-p|--patch)$/.test(x)) || rest.filter((x) => !x.startsWith("-")).length > 1;
    }
    case "restore":
      return !(rest.some((x) => x === "-S" || x === "--staged") && !rest.some((x) => x === "-W" || x === "--worktree"));
    case "switch":
      return rest.some((x) => /^(-f|--force|--discard-changes)$/.test(x));
    case "stash":
      return /^(drop|clear)$/.test(rest.find((x) => !x.startsWith("-")) || "");
    case "clean":
    case "rm":
      return true;
    default:
      return false;
  }
}

/** The program a process command starts or stops: a «yes for this conversation» covers that program only. */
function processTarget(name: string, lower: string[]): string {
  const after = (re: RegExp) => {
    const i = lower.findIndex((x) => re.test(x));
    return i >= 0 ? lower[i + 1] : undefined;
  };
  let t: string | undefined;
  if (name === "taskkill" || name === "tskill") t = after(/^\/(im|pid)$/);
  else if (name === "stop-process" || name === "spps") t = after(/^-(name|id|processname)$/);
  else if (name === "start-process" || name === "saps") t = after(/^-(filepath|file)$/);
  t ??= lower.filter((x) => !x.startsWith("-") && !/^\/[a-z?]{1,3}$/.test(x)).join(" ");
  return t.length > 160 ? sha(t) : t;
}

/** Where a command that reads code from its input gets it: a heredoc, a file (<), or the command before the pipe. */
function stdinSource(ctx: CmdCtx, seg: Segment, prev: Segment | undefined): { text?: string; files: string[]; net?: boolean; unknown?: boolean } {
  if (seg.stdin !== undefined) return { text: seg.stdin, files: [] };
  const fromFile = seg.filter((w) => w.redir && w.input).map((w) => w.t);
  if (fromFile.length) return { files: fromFile };
  if (!seg.pipe || !prev) return { files: [] }; // nothing comes in: an empty input
  const pw = prev.filter((w) => !w.redir);
  const pn = pw.length ? cmdName(pw[0].t) : "";
  if (prev.stdin !== undefined && (!pw.length || /^(cat|type|get-content|gc)$/.test(pn))) return { text: prev.stdin, files: [] };
  if (!pw.length) return { unknown: true, files: [] };
  if (NET_CMDS.has(pn) || NET_CODE.test(pw.map((w) => w.t).join(" "))) return { net: true, files: [] };
  if (pw.length === 1 && pw[0].quoted) return { text: pw[0].t, files: [] }; // PowerShell: "code" | python -
  if (pw.length === 1 && /^\$[A-Za-z_]\w*$/.test(pw[0].t)) {
    const v = ctx.vars.get(pw[0].t.slice(1).toLowerCase());
    return v !== undefined ? { text: v, files: [] } : { unknown: true, files: [] };
  }
  if (/^(echo|printf|write-output|write-host)$/.test(pn)) return { text: pw.slice(1).filter((w) => w.quoted || !w.t.startsWith("-")).map((w) => w.t).join(" "), files: [] };
  if (/^(cat|type|get-content|gc)$/.test(pn)) {
    const files = pw.slice(1).filter((w) => !w.t.startsWith("-")).map((w) => w.t);
    return files.length ? { files } : { unknown: true, files: [] };
  }
  return { unknown: true, files: [] };
}

/** Analyze a command line (or a script's text) in `cwd`; findings go to ctx.out. */
function walkCommand(ctx: CmdCtx, cmd: string, shell: "bash" | "powershell", cwd0: string) {
  const { out, scope } = ctx;
  if (ctx.depth > 5) {
    opaque(ctx, "the command nests too deeply to check", `opaque:nested:${sha(cmd)}`, cmd);
    return;
  }
  const sub = (text: string, sh: "bash" | "powershell", cwd: string) => {
    ctx.depth++;
    walkCommand(ctx, text, sh, cwd);
    ctx.depth--;
  };
  // A script block built from a literal: read the literal (what is built at run time stays a question).
  if (shell === "powershell") for (const m of cmd.matchAll(/\[scriptblock\]::Create\(\s*(['"])([\s\S]*?)\1\s*\)/gi)) sub(m[2], "powershell", cwd0);
  if (/(^|[\s;|&(])(base64\s+(-d|--decode)|-enc(odedcommand)?\s|-e\s+[A-Za-z0-9+/=]{16,}|FromBase64String)/i.test(cmd)) opaque(ctx, "it runs encoded text Gargona cannot read", `opaque:encoded:${sha(cmd)}`, cmd);
  if (/\[(System\.)?IO\.(File|Directory)\]::Delete|\.Delete\(\s*\)/i.test(cmd)) out.push({ level: "deny", msg: `it deletes files; deleting is only moving them into the project's trash${scope.trash ? ` (${scope.trash})` : ""}` });
  if (shell === "powershell" && /\[scriptblock\]::Create|\.InvokeScript\s*\(|\bAdd-Type\b|\$ExecutionContext\b|\[System\.Reflection\./i.test(cmd)) opaque(ctx, "it builds code at run time, which Gargona cannot read first", `opaque:dynamic:${sha(cmd)}`, cmd, true);
  const split = splitCommand(cmd, shell);
  let cwd = cwd0;
  for (let si = 0; si < split.length; si++) {
    const seg = split[si];
    const prev = si > 0 ? split[si - 1] : undefined;
    // Command substitutions run first, in the folder this command runs in: read what runs inside them
    // as commands too (also inside double quotes, and in a heredoc whose delimiter is not quoted).
    const re = shell === "bash" ? SUBST_BASH : SUBST_PS;
    for (const text of [...seg.map((w) => w.t), ...(seg.expands && seg.stdin ? [seg.stdin] : [])]) for (const m of text.matchAll(re)) sub(m[1] ?? m[2] ?? m[3] ?? "", shell, cwd);
    let words = seg.filter((w) => w.t !== "");
    // Shell keywords; variables the line sets (they resolve later words); for-loop variables.
    const keywords = shell === "powershell" ? PS_KEYWORDS : BASH_KEYWORDS;
    while (words.length && !words[0].quoted && keywords.test(words[0].t)) words = words.slice(1);
    if (!words.length) continue;
    // PowerShell: a string or a variable on its own is a value (printed or piped on); only & runs one.
    const value = shell === "powershell" && !seg.call && (words[0].quoted || /^\$[\w:]+$/.test(words[0].t)) && words[1]?.t !== "=";
    if (shell === "powershell" && words.length >= 3 && /^\$(env:)?[A-Za-z_]\w*$/i.test(words[0].t) && words[1].t === "=") {
      const v = words.slice(2).map((w) => w.t).join(" ");
      const text = words.length === 3 && words[2].quoted;
      ctx.vars.set(words[0].t.replace(/^\$(env:)?/i, "").toLowerCase(), v);
      if (text || pathish(v)) {
        if (pathish(v, text)) notePath(ctx, resolveWord(v, cwd, ctx.vars), v, cwd);
        continue;
      }
      words = words.slice(2); // $x = Get-Something ...: read the command on the right
    }
    if (words[0] && !words[0].quoted && words[0].t === "for" && words[2]?.t === "in") {
      ctx.vars.set(words[1].t.toLowerCase(), words[3]?.t || "");
      for (const w of words.slice(3)) if (pathish(w.t, w.quoted)) notePath(ctx, resolveWord(w.t, cwd, ctx.vars), w.t, cwd);
      continue;
    }
    // NAME=value (also NAME="a value", export NAME=value): the variable resolves later words.
    if (/^(export|local|readonly|declare|typeset)$/.test(words[0].t) && words.slice(1).some((w) => /^[A-Za-z_]\w*=/.test(w.t)) && words.slice(1).every((w) => /^[A-Za-z_]\w*=/.test(w.t) || /^-[a-z]+$/.test(w.t))) words = words.slice(1).filter((w) => !/^-[a-z]+$/.test(w.t));
    while (words.length && /^[A-Za-z_]\w*=/.test(words[0].t)) {
      const eq = words[0].t.indexOf("=");
      const v = words[0].t.slice(eq + 1);
      ctx.vars.set(words[0].t.slice(0, eq).toLowerCase(), v);
      if (pathish(v, words[0].quoted)) notePath(ctx, resolveWord(v, cwd, ctx.vars), v, cwd);
      words = words.slice(1);
    }
    // Wrappers (time, nohup, xargs, env, ...) and environment runners (poetry run, conda run -n x) run the rest.
    for (let changed = true; changed && words.length; ) {
      changed = false;
      const w = cmdName(words[0].t);
      if (WRAPPERS.has(w) && !words[0].redir) {
        if (w === "env" && words.slice(1).every((x) => /^[A-Za-z_]\w*=/.test(x.t) || x.t.startsWith("-"))) {
          out.push({ level: "deny", msg: "it prints the environment, which may hold secrets" });
          words = [];
          break;
        }
        words = words.slice(1);
        while (words.length && (words[0].t.startsWith("-") || /^[A-Za-z_]\w*=/.test(words[0].t) || (w === "timeout" && /^\d/.test(words[0].t)) || (w === "nice" && /^-?\d+$/.test(words[0].t)))) words = words.slice(1);
        changed = true;
      } else if (words.length > 2 && RUNNERS.has(w) && words[1].t === "run") {
        words = words.slice(2);
        while (words.length && words[0].t.startsWith("-")) words = words.slice(/^(-n|--name|-p|--prefix|-e|--env)$/.test(words[0].t) && words.length > 1 ? 2 : 1);
        changed = true;
      }
    }
    if (!words.length) continue;
    const head = words.find((w) => !w.redir);
    const name = head ? cmdName(head.t) : "";
    const args = words.filter((w) => w !== head);
    const plain = args.filter((w) => !w.redir).map((w) => w.t);
    const lower = plain.map((x) => x.toLowerCase());
    const git = name === "git" ? gitParts(plain) : null;
    const first = git ? git.sub : lower.find((x) => !x.startsWith("-") && !(process.platform === "win32" && /^\/[a-z?]{1,3}$/.test(x)));
    const all = [name, ...lower].join(" ");
    const deletion = `deleting is only moving files into the project's trash${scope.trash ? ` (${scope.trash}): mv or Move-Item the file there` : ""}`;
    // Shells and interpreters run more commands or code: read those too, from the project's own folders only.
    const needsScoped = () => {
      if (inWriteRoots(cwd, scope)) return true;
      out.push({ level: "deny", msg: inside(canon(cwd), canon(ctx.home)) ? `commands start in Gargona's own folder: begin with cd "<project folder>" && to run ${name} there (project_workspace gives the folder)` : `${name} runs code, which Studio runs only from the project's own folder or the workspace: cd there first` });
      return false;
    };
    // The command reads code from its input: a heredoc, a file, or what the command before the pipe prints.
    const fromStdin = (mode: "bash" | "powershell" | "code") => {
      const src = stdinSource(ctx, seg, prev);
      if (src.net) out.push({ level: "deny", msg: `${name} would run code downloaded from the internet without Gargona reading it first: download the file into the project, read it, then run it` });
      else if (src.text !== undefined) {
        if (needsScoped()) mode === "code" ? scanText(ctx, src.text, cwd, true) : sub(src.text, mode, cwd);
      } else if (src.files.length) {
        if (needsScoped()) for (const f of src.files) runScript(ctx, f, cwd, mode);
      } else if (src.unknown) {
        ctx.unread = true;
        opaque(ctx, `${name} runs what another command prints, which Gargona cannot read first`, `opaque:stdin:${sha(cmd)}`, cmd, true);
      }
    };
    const byOutput = () => {
      ctx.unread = true;
      opaque(ctx, `${name} runs the output of another command, which Gargona cannot read first`, `opaque:output:${sha(cmd)}`, cmd, true);
    };

    if (head && !value) {
      // The command itself comes from a variable or another command's output.
      if (/^(\$\(|`|<\()/.test(head.t)) {
        byOutput();
        continue;
      }
      const dyn = /^\$\{?([A-Za-z_]\w*)\}?$|^%([A-Za-z_]\w*)%$/.exec(head.t);
      if (dyn && (shell === "bash" || seg.call || /^%/.test(head.t))) {
        const known = ctx.vars.get((dyn[1] || dyn[2]).toLowerCase());
        if (known !== undefined) sub(`${known} ${plain.join(" ")}`, shell, cwd);
        else {
          ctx.unread = true;
          opaque(ctx, `the command ${head.t} is a variable Gargona cannot resolve`, `opaque:dyn:${sha(cmd)}`, cmd, true);
        }
        continue;
      }
      if (shell === "powershell" && words.some((w) => /^env:/i.test(w.t))) {
        out.push({ level: "deny", msg: ENV_CMD_MSG });
        continue;
      }
      // Scripts run in this shell (source x.sh, . .\x.ps1).
      if ((name === "." || name === "source") && plain[0]) {
        if (plain[0].startsWith("<(")) byOutput();
        else if (needsScoped()) runScript(ctx, plain[0], cwd, "auto");
        continue;
      }
      // Where the command runs: cd sets it for the rest of the line.
      if (CD_CMDS.has(name)) {
        const target = plain.filter((x) => !/^(-path|-literalpath|\/d)$/i.test(x) && !x.startsWith("-"))[0];
        if (target && !NULL_DEVICE.test(target)) {
          const abs = resolveWord(target, cwd, ctx.vars);
          notePath(ctx, abs, target, cwd);
          if (abs) cwd = abs;
        } else if (!target && shell === "bash") cwd = os.homedir();
        continue;
      }
      // Commands that are never run from Studio.
      const gitRuns = !!git && (git.configs.some((c) => GIT_RUNS.test(c)) || (git.sub === "config" && GIT_RUNS.test(plain.slice(git.si + 1).find((x) => !x.startsWith("-")) || "")) || lower.some((x) => /^--(template|upload-pack|receive-pack|exec)(=|$)/.test(x)) || (/^(clone|fetch|ls-remote|pull|archive)$/.test(git.sub || "") && lower.includes("-u")));
      if (SYSTEM_CMDS.has(name) || gitRuns || (name === "reg" && /^(add|delete|import|load|unload|restore|copy|save)$/.test(first || "")) || (name === "sc" && /^(create|config|delete|start|stop|failure)$/.test(first || "")) || (name === "defaults" && first === "write") || /-verb\s+runas/.test(all) || (name === "git" && /\bconfig\s+(--global|--system)/.test(all)) || (PKG_MANAGERS.has(name) && first === "config" && /\b(set|delete|edit)\b/.test(all)) || (/^pip3?$/.test(name) && first === "config")) {
        out.push({ level: "deny", msg: gitRuns ? "it makes git run other programs or connect elsewhere (aliases, hooks, ssh, filters, credential helpers), which the Brain never sets: the creator can run it themselves" : `${name} changes the computer's or a tool's settings or installs programs, which the Brain never does: the creator can run it themselves` });
        continue;
      }
      if (SECRET_CMDS.has(name) || (name === "set" && (shell === "bash" ? !plain.length : !plain.some((x) => x.includes("=")))) || (name === "export" && (!plain.length || lower[0] === "-p")) || (/^(declare|typeset)$/.test(name) && (!plain.length || (/^-[a-z]*[px]/.test(lower[0] || "") && !plain.slice(1).some((x) => x.includes("="))))) || (/^(get-childitem|gci|dir|ls|get-item|gi|get-content|gc|cat|type)$/.test(name) && /^env:/i.test(plain[0] || ""))) {
        out.push({ level: "deny", msg: ENV_CMD_MSG });
        continue;
      }
      if (DELETE_CMDS.has(name) || (/^(%|foreach-object)$/.test(name) && lower.includes("delete")) || (name === "find" && (lower.includes("-delete") || /-exec(dir)?\s+(rm|del|unlink|shred)\b/.test(all))) || (name === "xargs" && /\b(rm|del)\b/.test(all)) || (/^(mv|move|move-item|mi)$/.test(name) && plain.some((x) => NULL_DEVICE.test(x) && x !== "-"))) {
        out.push({ level: "deny", msg: `${name === "%" ? "ForEach-Object Delete" : name} ${name === "truncate" ? "empties files with no copy" : "deletes files"}; ${deletion}` });
        continue;
      }
      if (git && gitDiscards(git.sub, plain.slice(git.si + 1))) {
        out.push({ level: "deny", msg: git.sub === "rm" || git.sub === "clean" ? `git ${git.sub} deletes files; ${deletion}` : `git ${git.sub} throws away changes with no copy in the project's trash: commit first, or copy the files into the trash, or ask the creator to run it` });
        continue;
      }
      if (/^(mv|move|move-item|mi|ren|rename|rename-item|rni)$/.test(name) && plain.some((x) => /\.gargona$/i.test(x))) {
        out.push({ level: "deny", msg: "moving or renaming the Gargona project file breaks the open project: use Gargona's tools (project_save, project_duplicate)" });
        continue;
      }
      if (PUBLISH_CMDS.has(name) || (git && git.sub === "push") || (PKG_MANAGERS.has(name) && PKG_PUBLISH.has(first || ""))) {
        out.push({ level: "deny", msg: `${name} publishes, uploads or changes an account, which the Brain never does: the creator can run it themselves` });
        continue;
      }
      if (DOWNLOAD_CMDS.has(name)) {
        out.push({ level: "deny", msg: "Gargona does not download videos from YouTube or other sites (owner's decision): ask the creator for the file, or put a link marker on the timeline" });
        continue;
      }
      if (OPAQUE_CMDS.has(name)) {
        ctx.unread = true;
        if (seg.pipe && prev && stdinSource(ctx, seg, prev).net) out.push({ level: "deny", msg: `${name} would run code downloaded from the internet without Gargona reading it first` });
        // eval "literal" / iex 'literal': read the literal too (what it builds at run time stays a question).
        const lits = args.filter((w) => !w.redir);
        if (lits.length && lits.every((w) => w.quoted)) sub(lits.map((w) => w.t).join(" "), shell, cwd);
        opaque(ctx, `${name} runs text as a command, which Gargona cannot check`, `opaque:${name}:${sha(cmd)}`, cmd);
        continue;
      }
      // Packages from the internet go into the project (venv, node_modules), with the creator's yes.
      const install =
        (PKG_MANAGERS.has(name) && (PKG_INSTALL.has(first || "") || (name === "yarn" && !first) || (name === "npm" && first === "init" && lower.some((x, i) => i > 0 && !x.startsWith("-"))))) ||
        ["npx", "pnpx", "bunx", "uvx", "pipx"].includes(name) ||
        (/^(pip3?|pip3\.\d+)$/.test(name) && /^(install|download|wheel)$/.test(first || "")) ||
        (INTERPRETER.test(name) && /^-[a-z]*m$/.test(lower[0] || "") && /^pip$/.test(lower[1] || "") && /^(install|download)$/.test(lower[2] || "")) ||
        (name === "uv" && (/^(add|sync|tool|run|lock)$/.test(first || "") || (first === "pip" && /\b(install|sync)\b/.test(all)))) ||
        (name === "poetry" && /^(add|install|update|lock)$/.test(first || "")) ||
        (name === "pipenv" && /^(install|update|sync)$/.test(first || "")) ||
        (/^(conda|mamba|micromamba)$/.test(name) && /^(install|create|update|env)$/.test(first || "")) ||
        (name === "gem" && first === "install") ||
        (name === "cargo" && /^(install|add|build|fetch|update)$/.test(first || "")) ||
        (name === "go" && /^(get|install|mod)$/.test(first || "")) ||
        (name === "dotnet" && /^(add|restore|tool|new)$/.test(first || ""));
      if (install) {
        if (!inWriteRoots(cwd, scope)) out.push({ level: "deny", msg: `packages are installed only into the project: begin the command with cd "<project folder>" && (project_workspace gives the folder)` });
        else out.push({ level: "ask", kind: "install", keys: [`install:${name}:${lower.join(" ").slice(0, 300)}:${canon(cwd)}`], msg: "it installs packages from the internet", title: "Install packages from the internet into the project", detail: `${cmd.slice(0, 400)}\nin ${cwd}` });
        continue;
      }
      if (git && /^(clone|fetch|pull|submodule|ls-remote|remote)$/.test(git.sub || "")) {
        ctx.net = true;
        const urls = urlsIn(plain.join(" "));
        if (urls.length) netFinding(ctx, urls, plain.join(" "));
        else out.push({ level: "ask", kind: "network", keys: [`network:git:${canon(cwd)}`], msg: "git reaches a remote repository", title: "Reach the internet", detail: cmd.slice(0, 400) });
      }
      if (NET_CMDS.has(name) || (name === "rsync" && plain.some((x) => /^[\w.-]+@?[\w.-]*:|::/.test(x) && !/^[A-Za-z]:[\\/]/.test(x)))) {
        ctx.net = true;
        const urls = urlsIn(plain.join(" "));
        const hosts = plain.map((x) => x.match(/^(?:[\w.-]+@)?([\w-]+(?:\.[\w-]+)+):/)?.[1] || x.match(/^[\w.-]+@([\w-]+(?:\.[\w-]+)+)$/)?.[1]).filter((x): x is string => !!x);
        if (urls.length) netFinding(ctx, urls, plain.join(" "));
        else out.push({ level: "ask", kind: "network", keys: hosts.length ? hosts.map((h) => `network:${h.toLowerCase()}`) : [`network:${name}:${sha(lower.join(" "))}`], msg: `${name} reaches the network`, title: "Reach the internet", detail: cmd.slice(0, 400) });
      }
      if (PROCESS_CMDS.has(name) || (INTERPRETER.test(name) && /^-[a-z]*m$/.test(lower[0] || "") && /^(http\.server|simplehttpserver|smtpd)$/.test(lower[1] || "")) || (git && /^(difftool|mergetool)$/.test(git.sub || ""))) {
        out.push({ level: "ask", kind: "process", keys: [`process:${name}:${processTarget(name, lower)}`], msg: `${name} starts or stops a program`, title: "Start or stop a program", detail: cmd.slice(0, 400) });
        if (/^(taskkill|tskill|kill|pkill|killall|stop-process|spps)$/.test(name)) continue; // program names and ids, not paths
      }
      // Build tools and test runners run the project's build file or tests, which Gargona does not read.
      const build = BUILD_CMDS.has(name) || (name === "cmake" && lower.some((x) => x === "--build" || x === "-p")) || (name === "dotnet" && /^(build|run|test|msbuild|publish|pack|watch)$/.test(first || "")) || (name === "cargo" && /^(run|test|bench)$/.test(first || "")) || (name === "go" && /^(run|test|generate|build)$/.test(first || "")) || (INTERPRETER.test(name) && /^-[a-z]*m$/.test(lower[0] || "") && /^(pytest|unittest|doctest|nose2|tox|nox|behave|invoke|build)$/.test(lower[1] || "")) || (/^(deno|bun)$/.test(name) && first === "test") || (/^node\d*$/.test(name) && lower.includes("--test")) || (!!git && /^(filter-branch|filter-repo)$/.test(git.sub || ""));
      if (build) {
        const files = BUILD_FILES.map((f) => readSmall(path.join(cwd, f)) ?? "").join("\n");
        opaque(ctx, `${name} runs the commands of the project's build file or its tests, which Gargona does not read first`, `opaque:build:${sha(`${canon(cwd)}\n${name} ${plain.join(" ")}\n${files}`)}`, `${cmd.slice(0, 300)}\nin ${cwd}`);
      }
      // Commands git and find run for each item.
      if (git) {
        const rest = plain.slice(git.si + 1);
        const x = rest.findIndex((a) => a === "-x" || a === "--exec");
        if (git.sub === "rebase" && x >= 0 && rest[x + 1]) sub(rest[x + 1], "bash", cwd);
        for (const a of rest) if (git.sub === "rebase" && a.startsWith("--exec=")) sub(a.slice(7), "bash", cwd);
        if (git.sub === "bisect" && rest[0] === "run") sub(rest.slice(1).join(" "), "bash", cwd);
        if (git.sub === "submodule" && rest.includes("foreach")) sub(rest.slice(rest.indexOf("foreach") + 1).filter((a) => !a.startsWith("--")).join(" "), "bash", cwd);
      }
      if (name === "find") {
        lower.forEach((a, i) => {
          if (!/^-(exec|execdir|ok|okdir)$/.test(a)) return;
          const j = plain.findIndex((y, k) => k > i && (y === ";" || y === "+"));
          sub(plain.slice(i + 1, j < 0 ? undefined : j).join(" "), shell, cwd);
        });
      }
      if (SHELLS.has(name)) {
        const lang = name === "pwsh" || name === "powershell" || name === "cmd" ? "powershell" : "bash";
        const fileI = lang === "powershell" && name !== "cmd" ? lower.findIndex((x) => x === "-file" || x === "-f") : -1;
        const ci = lower.findIndex((x) => (lang === "powershell" ? /^(-c|-command|\/c|\/k)$/ : /^-[a-z]*c$/).test(x));
        if (fileI >= 0 && plain[fileI + 1]) {
          if (needsScoped()) runScript(ctx, plain[fileI + 1], cwd, lang);
        } else if (ci >= 0) {
          const inner = plain.slice(ci + 1).join(" ");
          if (inner === "-") fromStdin(lang);
          else if (inner) sub(inner, lang, cwd);
        } else {
          const pi = plain.findIndex((x) => !x.startsWith("-") && !(name === "cmd" && x.startsWith("/")) && !/^(bypass|unrestricted|remotesigned|allsigned|restricted|hidden|normal|minimized)$/i.test(x));
          if (pi < 0) fromStdin(lang);
          else if (plain[pi].startsWith("<(")) byOutput();
          else if (lang === "bash" || SCRIPT_EXT.test(plain[pi])) {
            if (needsScoped()) runScript(ctx, plain[pi], cwd, lang); // bash x.sh, bash tool (no extension)
          } else sub(plain.slice(pi).join(" "), lang, cwd); // powershell Get-ChildItem ...
        }
      }
      if (INTERPRETER.test(name)) {
        const ia = interpArgs(name, plain);
        if (ia.opaque) opaque(ctx, `${name} ${first || ""} runs the project's code in ways Gargona does not read first`, `opaque:${name}:${sha(`${canon(cwd)} ${plain.join(" ")}`)}`, cmd);
        for (const p of ia.preload) if (needsScoped()) runScript(ctx, p, cwd, "code");
        if (ia.code.length) {
          if (needsScoped()) {
            for (const c of ia.code) {
              // Code that comes from a variable or another command: what runs is not in the line.
              if (!c.trim() || /^[$`]|\$\(/.test(c.trim())) byOutput();
              else scanText(ctx, c, cwd, true);
            }
          }
        } else if (ia.module) {
          if (needsScoped()) {
            const own = localModule(ia.module, cwd);
            if (own) runScript(ctx, own, cwd, "code");
          }
        } else if (ia.script === "-" || (ia.script === undefined && !ia.none && !ia.opaque)) fromStdin("code");
        else if (ia.script?.startsWith("<(")) byOutput();
        else if (ia.script && needsScoped()) runScript(ctx, ia.script, cwd, "code");
      } else if (head && !SHELLS.has(name) && ((/[\\/]/.test(head.t) && !head.redir) || (SCRIPT_EXT.test(head.t) && pathish(head.t)))) {
        // A script or a program the project holds (./run.sh, .\build.ps1, tools/x).
        if (needsScoped()) runScript(ctx, head.t, cwd, "auto", true);
      }
      // npm / yarn / pnpm / bun scripts: read the script's command line from package.json.
      if (PKG_MANAGERS.has(name)) {
        const script = first === "run" || first === "run-script" ? lower.find((x, i) => i > lower.indexOf(first) && !x.startsWith("-")) : first === "start" || first === "test" || first === "t" ? (first === "t" ? "test" : first) : name !== "npm" && first && !YARN_BUILTIN.has(first) ? first : undefined;
        if (script) {
          if (!needsScoped()) continue;
          const pkg = readSmall(path.join(cwd, "package.json"));
          let scripts: Record<string, any> = {};
          try {
            scripts = pkg ? JSON.parse(pkg).scripts || {} : {};
          } catch {
            scripts = {};
          }
          for (const k of [`pre${script}`, script, `post${script}`]) if (typeof scripts[k] === "string") sub(scripts[k], "bash", cwd);
        }
      }
    }
    // Every path the command names; outputs are writes (redirects, copy and move destinations, the
    // last file of ffmpeg, tee's files, in-place edits, the word after -o / --output / -OutFile / -Destination).
    const pathWords = args.filter((w) => !w.redir && pathish(w.t, w.quoted)).map((w) => w.t);
    const outputs = new Set<string>();
    if (!value) {
      if (/^(cp|copy|mv|move|ln|copy-item|cpi|move-item|mi|ffmpeg|rsync|robocopy|xcopy|install)$/.test(name) && pathWords.length) {
        const dst = pathWords[pathWords.length - 1];
        outputs.add(dst);
        // Into a folder: the files land inside it under their own names.
        const dabs = resolveWord(dst, cwd, ctx.vars);
        if (dabs && /^(cp|copy|mv|move|copy-item|cpi|move-item|mi|install)$/.test(name) && isDir(dabs)) for (const src of pathWords.slice(0, -1)) notePath(ctx, path.join(dabs, path.basename(src)), src, cwd, true);
      }
      if (/^(tee|tee-object)$/.test(name)) for (const w of pathWords) outputs.add(w);
      if (/^(set-content|sc|out-file|export-csv|export-clixml|new-item|ni)$/.test(name)) {
        const i = lower.findIndex((x) => /^-(path|literalpath|filepath)$/.test(x));
        const target = i >= 0 ? plain[i + 1] : pathWords[0];
        if (target) outputs.add(target);
      }
      if ((name === "sed" && lower.some((x) => /^-[a-z]*i/.test(x) || x.startsWith("--in-place"))) || (/^perl/.test(name) && lower.some((x) => /^-[a-z]*i/.test(x)))) for (const w of pathWords) outputs.add(w);
      if (name === "dd") for (const w of plain) if (/^of=/i.test(w)) outputs.add(w);
      plain.forEach((x, i) => {
        if (/^(-o|--output|-outfile|-destination|-outputpath|--out|--outdir|--out-dir)$/i.test(x) && plain[i + 1]) outputs.add(plain[i + 1]);
      });
    }
    for (const w of words) {
      let t = w.t;
      const eq = t.match(/^-{0,2}[\w.-]+=(.+)$/);
      if (eq && !pathish(t, w.quoted)) t = eq[1];
      if (!(w.redir ? !NULL_DEVICE.test(t) : pathish(t, w.quoted))) {
        if (/\$\(|`/.test(w.t) && /[\\/]/.test(w.t)) notePath(ctx, null, w.t, cwd); // a path built by a command substitution
        for (const p of absPathsIn(w.t)) notePath(ctx, resolveWord(p, cwd, ctx.vars), p, cwd); // C\:/x inside a filter string
        continue;
      }
      if (w === head && !/[\\/]/.test(t)) continue; // a program on PATH
      const bare = t.match(/^(?:\$env:([A-Za-z_]\w*)|\$\{?([A-Za-z_]\w*)\}?|%([A-Za-z_]\w*)%)$/i);
      const v = bare ? envValue(bare[1] || bare[2] || bare[3], cwd, ctx.vars) : undefined;
      if (v !== undefined && !pathish(v)) continue; // a variable holding a word, not a path
      notePath(ctx, resolveWord(t, cwd, ctx.vars), t, cwd, (!!w.redir && !w.input) || outputs.has(w.t));
    }
  }
  scanText(ctx, split.text, cwd0, false);
}

/** How a script file runs: PowerShell / cmd, a shell, or code (by its extension or its #! line). */
function scriptMode(file: string, text: string): "bash" | "powershell" | "code" {
  if (/\.(ps1|psm1|bat|cmd)$/i.test(file)) return "powershell";
  if (/\.(sh|bash|zsh)$/i.test(file)) return "bash";
  if (SCRIPT_EXT.test(file)) return "code";
  const bang = text.match(/^#!\s*(\S+)(?:[ \t]+(\S+))?/);
  if (!bang) return "bash"; // a text file without #! runs as a shell script
  const prog = /(^|\/)env$/.test(bang[1]) && bang[2] ? bang[2] : bang[1];
  return /(^|\/)(ba|z|da|k)?sh$/.test(prog) ? "bash" : "code";
}

/**
 * A script (or a program) the command runs: inside the project its text is read like a command (shell)
 * or code; `program`: the command line names it directly (./run.sh, tools/x).
 */
function runScript(ctx: CmdCtx, file: string, cwd: string, mode: "bash" | "powershell" | "code" | "auto", program = false) {
  const abs = resolveWord(file, cwd, ctx.vars);
  notePath(ctx, abs, file, cwd);
  if (!abs) return;
  const c = canon(abs);
  if (ctx.written.has(c)) {
    opaque(ctx, `${file} is written by this same command, so Gargona cannot read it before it runs`, `opaque:script:${c}`, abs, true);
    return;
  }
  if (!inWriteRoots(abs, ctx.scope)) {
    // Readable but not the project's own (a file the creator mentioned, a media folder): its effects cannot be checked.
    if (classifyPath(abs, ctx.scope).cls === "read") opaque(ctx, `${file} is not in the project's own folders, so Gargona does not read it before it runs`, `opaque:script:${c}:${statKey(abs)}`, abs);
    return;
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return; // not there: the program reports it
  }
  if (st.isDirectory()) {
    // python <folder> runs its __main__.py, node <folder> its index.js
    const main = mode === "code" ? ["__main__.py", "index.js", "index.mjs", "index.cjs"].map((f) => path.join(abs, f)).find(isFile) : undefined;
    if (main) runScript(ctx, main, cwd, "code");
    return;
  }
  const key = `run:${c}`;
  if (ctx.seen.has(key)) return;
  ctx.seen.add(key);
  // Installed packages (node_modules, a venv) came in with the creator's yes to the install.
  if (program && /[\\/](node_modules|\.venv|venv|__pypackages__)[\\/]/i.test(c)) return;
  const text = /\.(exe|com|dll|msi|scr)$/i.test(c) ? "\u0000" : readSmall(abs);
  if (text === null) {
    opaque(ctx, `${file} is too big for Gargona to read`, `opaque:script:${c}:${statKey(abs)}`, abs);
    return;
  }
  if (text.slice(0, 4096).includes("\u0000")) {
    opaque(ctx, `${file} is a program saved in the project, which Gargona cannot read`, `opaque:program:${c}:${statKey(abs)}`, abs);
    return;
  }
  const m = mode === "auto" ? scriptMode(c, text) : mode;
  ctx.depth++;
  if (m === "code") scanText(ctx, text, cwd, true, path.dirname(abs));
  else walkCommand(ctx, text, m, cwd); // a script runs where it was started
  ctx.depth--;
}

/**
 * Studio's check of a Bash or PowerShell command: allow (inside the project's folders, no network),
 * deny (secrets, Gargona's or Claude's settings, system settings, deleting, publishing, downloading
 * videos), or ask the creator (outside the project, the network, installs, programs, unreadable).
 * `backup`: existing project files the command overwrites, copied into the trash before it runs.
 * Best effort by reading the command, not an OS sandbox (note 11 №58).
 */
export function analyzeCommand(command: string, scope: ToolScope | undefined, shell: "bash" | "powershell" = "bash"): Decision {
  const cmd = String(command || "").trim();
  if (!cmd) return deny("The command is empty.");
  if (!scope) return deny(`Commands run inside the open project's folders, and the Brain does not know them yet; ${FULL_HINT}.`);
  if (cmd.length > 20000) return ask(`The command is too long for Gargona to check: ${ASK_HINT}.`, { kind: "opaque", keys: [`opaque:long:${sha(cmd)}`], title: "Run a command Gargona cannot check", detail: cmd.slice(0, 600), once: true });
  const home = scope.cwd || path.join(gargonaHome(), "brain");
  const ctx: CmdCtx = { scope, shell, depth: 0, out: [], home, seen: new Set(), vars: new Map(), written: new Set(), backups: new Set(), unread: false, net: false };
  walkCommand(ctx, cmd, shell, home);
  if (ctx.unread && (ctx.net || NET_CODE.test(cmd))) ctx.out.push({ level: "deny", msg: "it runs code it downloads from the internet without Gargona reading it first: download the file into the project, read it, then run it" });
  const denied = ctx.out.find((f) => f.level === "deny");
  if (denied) return deny(`Studio does not run this command: ${denied.msg}.`);
  const backup = [...ctx.backups];
  const asks = ctx.out.filter((f) => f.level === "ask");
  if (!asks.length) return backup.length ? { allow: true, backup } : ALLOW;
  const keys = [...new Set(asks.flatMap((f) => f.keys || []))];
  const reasons = [...new Set(asks.map((f) => f.msg))];
  const first = asks[0];
  const once = asks.some((f) => f.once);
  return {
    allow: false,
    message: `This command needs the creator's yes: ${reasons.slice(0, 4).join("; ")}. ${ASK_HINT}; ${FULL_HINT} to run such commands without asking.`,
    ask: { kind: first.kind || "opaque", keys, title: first.title || "Run a command", detail: [...new Set(asks.map((f) => f.detail).filter(Boolean))].slice(0, 4).join("\n") || cmd.slice(0, 600), ...(once ? { once } : {}) },
    ...(backup.length ? { backup } : {}),
  };
}

/** Files bigger than this are not copied into the trash before they are overwritten. */
const BACKUP_MAX_FILE = 64 * 1024 * 1024;
/** The copies Gargona keeps in a project's trash stay under this size: its oldest copies go first. */
const BACKUP_BUDGET = 1024 * 1024 * 1024;
/** <trash>/.backups.jsonl: one line per copy (the copy's name, the original path, its size and time). */
const BACKUP_MANIFEST = ".backups.jsonl";

interface BackupRec {
  copy: string;
  src: string;
  path?: string;
  size: number;
  mtimeMs: number;
  at: number;
}

function readBackups(trash: string): BackupRec[] {
  try {
    return fs
      .readFileSync(path.join(trash, BACKUP_MANIFEST), "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter((r): r is BackupRec => !!r && typeof r.copy === "string" && typeof r.src === "string");
  } catch {
    return [];
  }
}

/**
 * Before Studio overwrites a file, keep the old version in the project's trash, so every change can be
 * undone (files up to 64 MB). An unchanged file already kept is not copied again (a failed Edit, a
 * second overwrite); the manifest names each copy's original path. Returns the copy's path.
 */
export function backupBeforeWrite(file: string, trash: string | undefined): string | null {
  if (!file || !trash) return null;
  try {
    const src = path.resolve(file);
    const st = fs.statSync(src);
    if (!st.isFile() || st.size > BACKUP_MAX_FILE || inside(canon(src), canon(trash))) return null;
    fs.mkdirSync(trash, { recursive: true });
    const recs = readBackups(trash);
    const key = canon(src);
    const last = [...recs].reverse().find((r) => r.src === key);
    if (last && last.size === st.size && last.mtimeMs === st.mtimeMs && fs.existsSync(path.join(trash, path.basename(last.copy)))) return path.join(trash, path.basename(last.copy));
    const d = new Date();
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
    // The folder's tag tells apart files of the same name from different folders.
    const copy = `${stamp}-${sha(path.dirname(key)).slice(0, 6)}-${path.basename(src)}`;
    fs.copyFileSync(src, path.join(trash, copy));
    const rec: BackupRec = { copy, src: key, path: src, size: st.size, mtimeMs: st.mtimeMs, at: Date.now() };
    fs.appendFileSync(path.join(trash, BACKUP_MANIFEST), `${JSON.stringify(rec)}\n`);
    pruneBackups(trash, [...recs, rec]);
    return path.join(trash, copy);
  } catch {
    return null; // nothing to keep (a new file) or the trash is not writable
  }
}

/** Keep Gargona's own copies under the budget, oldest first (files moved into the trash are never touched). */
function pruneBackups(trash: string, recs: BackupRec[]) {
  if (recs.reduce((n, r) => n + (Number(r.size) || 0), 0) <= BACKUP_BUDGET) return;
  let total = 0;
  const live = recs.filter((r) => {
    try {
      total += fs.statSync(path.join(trash, path.basename(r.copy))).size;
      return true;
    } catch {
      return false;
    }
  });
  while (total > BACKUP_BUDGET && live.length > 1) {
    const r = live.shift()!;
    try {
      fs.rmSync(path.join(trash, path.basename(r.copy)), { force: true });
    } catch {
      /* still there: counted out anyway */
    }
    total -= Number(r.size) || 0;
  }
  atomicWrite(path.join(trash, BACKUP_MANIFEST), live.map((r) => `${JSON.stringify(r)}\n`).join(""));
}

function atomicWrite(file: string, data: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
