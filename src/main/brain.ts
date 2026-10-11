// The in-app Brain: the Claude Code CLI (the user's own Claude subscription) kept running as ONE
// long-lived process per conversation, talking stream-json both ways. Follow-up messages go straight to
// the running process, so there is no respawn, no MCP re-connect and no hook re-run between turns.
//
// What the Brain loads is curated: Gargona's own MCP server plus creative heads (images, video, voice,
// music, 3D, design). The user's other MCP servers (mail, drive, calendar, databases, deploy, docs),
// plugins, skills and hooks are not loaded, and MCP tools are deferred behind ToolSearch, so a turn
// costs tens of thousands of tokens instead of ~0.8M.
//
// Permissions: Gargona is the CLI's permission host (--permission-prompt-tool stdio). Every tool call
// that is not pre-approved comes to decideTool() here, which applies the autonomy tier (Studio / Full):
// per-head allowlists of creative tools, file reads limited to the project's folders, web addresses
// only from the creator, a search or a head, and never delete, account, messaging or non-creative
// tools. Denied calls are shown to the creator with the reason.
//
// Threads are per project: <dataDir>/history/<projectId>.json holds the CLI session id and the turns,
// so a restart resumes the same conversation. The renderer adds an <editor_context> block to every
// message; its `project.id` routes the turn, and private keys (`_thread`, `_from`) carry thread commands.
import { EventEmitter } from "node:events";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findClaudeCli, serverEntry } from "./install";
import { cacheDir, gargonaHome } from "../shared/paths";
import type { BrainAccess, HeadsRegistry } from "./heads";

export type Autonomy = "studio" | "full";
export type ToolStatus = "running" | "done" | "error" | "denied" | "stopped";
export type Phase = "starting" | "thinking" | "writing" | "tool" | "compacting" | "stopping" | "finishing";
export type ErrorKind = "auth" | "too_long" | "rate_limit" | "overloaded" | "network" | "cli" | "busy" | "other";

export interface ModelInfo {
  value: string;
  label: string;
  description?: string;
  resolved?: string;
  effort: boolean;
  effortLevels: string[];
}

export interface TurnUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface RateLimit {
  status: string;
  type?: string;
  utilization?: number;
  resetsAt?: number;
  fiveHour?: number;
  sevenDay?: number;
}

export type BrainEvent =
  | { kind: "start"; turnId: string; sessionId: string; prompt: string; projectId: string; at: number; context?: string; warm: boolean }
  | { kind: "status"; text: string; phase: Phase; turnId?: string }
  | { kind: "text"; delta: string; turnId: string; seq: number }
  | { kind: "text_final"; text: string; turnId: string; blockIndex: number }
  | { kind: "tool"; id: string; name: string; input: any; status: ToolStatus; result?: string; turnId: string; startedAt?: number; endedAt?: number; images?: string[]; note?: string }
  | {
      kind: "done";
      turnId: string;
      ok: boolean;
      stopped?: boolean;
      text: string;
      error?: string;
      errorKind?: ErrorKind;
      detail?: string;
      at: number;
      endedAt: number;
      costUsd?: number;
      durationMs?: number;
      model?: string;
      usage?: TurnUsage;
      summary?: string;
      retryPrompt?: string;
      firstTextMs?: number;
    }
  | { kind: "error"; message: string; turnId?: string; authRequired?: boolean; errorKind?: ErrorKind }
  | { kind: "info"; status: BrainStatus };

export interface BrainStatus {
  cliPath: string | null;
  cliVersion: string | null;
  running: boolean;
  sessionId: string | null;
  turns: number;
  authError: string | null;
  loggedIn: boolean | null;
  subscription: string | null;
  models: ModelInfo[];
  warm: boolean;
  projectId: string | null;
  turnId: string | null;
  rateLimit: RateLimit | null;
  signingIn: boolean;
  /** The running turn so far (lets a reloaded editor pick it up mid-way). */
  live: { turnId: string; at: number; projectId: string; prompt: string; items: any[]; partial: string; seq: number } | null;
}

export interface HistoryEntry {
  role: "user" | "assistant";
  text: string;
  at: number;
  projectId: string;
  turnId?: string;
  context?: string;
  items?: any[];
  ok?: boolean;
  stopped?: boolean;
  error?: string;
  errorKind?: ErrorKind;
  detail?: string;
  endedAt?: number;
  costUsd?: number;
  durationMs?: number;
  model?: string;
  usage?: TurnUsage;
  summary?: string;
  retryPrompt?: string;
  /** In history() results: when the creator started this thread with New thread (hides older desktop turns). */
  threadResetAt?: number;
}

/** An earlier conversation kept on disk by New thread (see Brain.archives). */
export interface ArchiveInfo {
  /** File name inside history/archive: pass it to restoreArchive. */
  file: string;
  projectId: string;
  projectName?: string;
  createdAt: number;
  updatedAt: number;
  /** Messages the creator sent. */
  turns: number;
  firstText: string;
  lastText: string;
  costUsd: number;
}

/** history/archive/<projectId>-<createdAt>.json */
const ARCHIVE_FILE = /^([A-Za-z0-9_-]+)-(\d+)\.json$/;

interface Thread {
  version: 1;
  projectId: string;
  projectName?: string;
  sessionId: string | null;
  /** Claude Code stored the session (safe to --resume). */
  confirmed: boolean;
  createdAt: number;
  updatedAt: number;
  /** Set when the thread was started with New thread. */
  resetAt?: number;
  /** Last total_cost_usd seen for the session (the CLI reports a running total). */
  costTotal: number;
  entries: HistoryEntry[];
}

const SYSTEM_PROMPT = [
  "You are the brain of Gargona, a creative studio (editor + motion designer + generation hub). The creator sits in front of it and talks to you from its Brain panel; everything you do appears live in the editor.",
  "Work like a senior editor and motion designer, not an assistant: decide, do, check, iterate. Use the gargona MCP tools (start with editor_status; gargona_guide once per creative task) and any connected head: images (GPT image bridge), voice/music/SFX (ElevenLabs), video (Higgsfield and others), 3D (Tripo, Blender). heads_list tells you what is connected and how to bring results into the project.",
  "Tools are deferred: load the ones you need with ToolSearch first, several in one call, e.g. select:mcp__gargona__editor_status,mcp__gargona__timeline_look,mcp__gargona__gargona_guide,mcp__gargona__heads_list; search by keyword for the rest ('gargona motion', 'gargona storyboard', 'elevenlabs speech', 'image generate').",
  "For a new video: storyboard_set -> generate/collect media for each shot -> storyboard_assemble -> refine (beats, captions, titles, motion graphics, sound) -> look at key frames -> export when asked. For feedback: notes_list(open) -> fix -> notes_resolve.",
  "Always verify visually (timeline_look / motion_look) before calling something done. Be concise: short progress sentences, then a 1-3 line summary of what changed. Answer in the creator's language. Use Markdown when it helps (short lists, a table for comparisons, fenced code only for code); write timecodes as 0:12 or 00:00:12:00 so the creator can click them.",
  "Every message ends with an <editor_context> block written by the editor (project, playhead, selection, open tab), not by the creator: use it, never quote it back.",
  "Only Gargona and creative heads are available here. If a tool call is denied, tell the creator in one sentence what you wanted to do and how they can do it themselves; do not retry it.",
  "File paths the creator mentions are on this machine. Read/Glob/Grep work in the project's folders (project, media, workspace) and on paths the creator wrote; for other files use media_import (any path) or ask the creator to switch the Brain to Full access. Web pages: the creator's links, web search results and reference docs open; other addresses need Full access. Save generated files into project_workspace.",
  "Transcription: pass the spoken language when known; for Uzbek ALWAYS media_transcribe with language 'uz' (Gargona's dedicated Uzbek model). Auto-detection mistakes Uzbek for az/tr/kk/tk/hy.",
  // Reply style (the Brain panel renders these lines as a verification footer and answer chips).
  "Optional last lines of a reply, in the creator's language: '✓ <what you verified>', '~ <assumption you made>', '✕ <what did not work>'. To let the creator choose, end with the question followed by a short list of 2–5 options (mark your default with (recommended) in their language). When the editor context says mode: plan, change nothing yet (looking and reading are fine): reply with a short numbered plan, one line per step, and wait for the creator's go-ahead («Запускай», «Boshla», “Go ahead”).",
].join(" ");

const AUTH_RE = /authentication|oauth token|not logged in|please run \/login|invalid api key|unauthorized|credential/i;
/** Built-ins without a file or network sink: always allowed, pre-approved. */
const FREE_BUILTINS = ["ToolSearch", "WebSearch"];
/** Read-only file tools: Studio reads only the project's folders; Full access reads anything. */
const FILE_BUILTINS = ["Read", "Glob", "Grep"];
/** Studio opens only pages the creator linked, a search or a head returned, or reference docs. */
const WEB_BUILTINS = ["WebFetch"];
/** The built-ins every tier loads. */
const SAFE_BUILTINS = [...FREE_BUILTINS, ...FILE_BUILTINS, ...WEB_BUILTINS];
/** Tools that change files or run commands: Full access only. */
const WRITE_BUILTINS = ["Write", "Edit", "Bash", ...(process.platform === "win32" ? ["PowerShell"] : [])];
/**
 * Tool names Gargona never approves on its own, whatever the head or tier: destructive, account,
 * money, publishing, messaging and secret tools.
 */
const NEVER_TOOL =
  /(^|_)(delete|deletes|destroy|drop|purge|trash|erase|wipe|revoke|publish|unpublish|phone|phones|sms|outbound|call|calls|send_email|send_message|send_sms|invite|transfer_to|transfer_ownership|purchase|buy|payment|payments|billing|subscribe|subscription|unsubscribe|share|sharing|secret|secrets|credential|credentials|password|passwords|api_key|api_keys|deploy|deploys|deployment|deployments|webhook|webhooks|mcp_server|mcp_servers|permission|permissions|oauth)(_|$)/i;

/**
 * What each known creative head may do on its own in Studio (an allowlist). Tools of a head that are
 * not on its list (running code, launching apps, changing the head's setup) need Full access; `never`
 * lists tools no tier approves.
 */
interface HeadRule {
  match: RegExp;
  studio: RegExp;
  never?: RegExp;
}
const HEAD_RULES: HeadRule[] = [
  // claude.ai connector: creative_* makes voice, music, SFX, images and video; agents_* configures the
  // user's ElevenLabs agent platform (account setup): never changed by Gargona, looked up only with
  // Full access. The local elevenlabs-mcp server names its creative tools text_to_speech etc.
  {
    match: /elevenlabs/i,
    studio: /^(creative_[a-z_]+|get_more_tools|text_to_[a-z_]+|speech_to_[a-z_]+|text_to_voice|create_voice_from_preview|voice_clone|isolate_audio|compose_music|create_composition_plan|search_voices|search_voice_library|get_voice|list_models|list_voices|check_subscription|play_audio)$/,
    never: /^agents_(?!(get|list|search|semantic_search|query|calculate)(_|$))/,
  },
  { match: /chatgpt[-_]?image|gpt[-_]?image|image[-_]bridge/i, studio: /^(generate_image|edit_image|get_job|get_result|bridge_status|cancel_job)$/ },
  { match: /tripo/i, studio: /^(studio_[a-z_]+|text_to_[a-z_]+|image_to_[a-z_]+|multiview_to_model|edit_multiview|texture_model|stylize_model|convert_model|complete_mesh|retopology|segment_mesh|rig_model|rig_check|retarget_animation|get_task|download_task|list_tasks|recent_tasks|upload_file|import_model|tripo_status|tripo_help|tripo_balance|bridge_check|bridge_apps|bridge_get_plugin|bridge_send)$/ },
  // execute_blender_code runs arbitrary Python: Full access.
  { match: /blender/i, studio: /^(get_scene_info|get_addon_status|look|search_assets|import_asset|generate_3d)$/ },
  { match: /fl[-_]?studio/i, studio: /^fl_[a-z_]+$/ },
  // run_project / launch_editor start processes: Full access.
  { match: /godot/i, studio: /^(get_[a-z_]+|list_projects|create_scene|add_node|load_sprite|save_scene|export_mesh_library)$/ },
];
/** Unknown creative heads: code, launching and setup need Full access; making and looking up things runs in Studio. */
const CODE_TOOL = /(^|_)(execute|exec|eval|run|runs|script|scripts|code|shell|command|commands|python|launch|spawn|install|uninstall|config|configure|settings|admin)(_|$)/i;
const GENERIC_STUDIO = /(^|_)(generate|generation|create|make|render|edit|upscale|remix|extend|animate|stylize|style|transcribe|speech|voice|voices|music|sound|sfx|image|images|video|videos|model|models|text_to|image_to|get|list|search|status|check|info|preview|look|download|upload|import|export|job|jobs|task|tasks|result|results|history|balance|help)(_|$)/i;
/** Reference docs Studio may open without a link from the creator (no way to read back what is sent there). */
const DOC_HOSTS = ["gsap.com", "greensock.com", "threejs.org", "developer.mozilla.org", "ffmpeg.org", "fonts.google.com", "wikipedia.org", "airbnb.io", "lottiefiles.com", "docs.anthropic.com", "elevenlabs.io", "tripo3d.ai", "blender.org", "docs.godotengine.org"];
/** Files Studio never reads, even inside the project's folders. */
const SECRET_FILE = /(^|[\\/])(\.ssh|\.aws|\.azure|\.gnupg|\.git|\.docker|\.kube)([\\/]|$)|(^|[\\/])(\.env(\.[^\\/]*)?|\.npmrc|\.netrc|\.git-credentials|\.credentials\.json|credentials(\.json)?|bridge\.json|mcp\.json|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|[^\\/]*\.(pem|key|p12|pfx|kdbx))$/i;
const URL_RE = /\b(?:https?|wss?|ftps?|rtmps?|rtsps?|srt|tcp|udp|rtp|sftp)\\?:\\?\/\\?\/[^\s"'<>`\\)\]}]+/gi;
const IDLE_MS = 20 * 60 * 1000;
const STOP_GRACE_MS = 5000;
const MAX_ENTRIES = 400;
/** How long a new process is asked for its heads' (MCP servers') connection state, for the Heads tab. */
const HEADS_POLL_MS = 15000;

const FALLBACK_MODELS: ModelInfo[] = [
  { value: "", label: "Default", description: "Claude Code's recommended model", effort: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "opus", label: "Opus", effort: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "sonnet", label: "Sonnet", effort: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "haiku", label: "Haiku", effort: false, effortLevels: [] },
];

// ---------------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)

/** The renderer's «План» instruction line (renderer/brain.ts PLAN_PREFIX) and the older Russian one. */
const PLAN_PREFIX_RE = /^(?:\[Plan mode\][^\n]*|Режим «План»:[^\n]*)\n\n/;
function withoutPlanPrefix(text: string): string {
  return text.replace(PLAN_PREFIX_RE, "");
}

const CTX_OPEN = "<editor_context>";
const CTX_CLOSE = "</editor_context>";

export interface Envelope {
  text: string;
  /** Context for Claude (private keys removed), or null. */
  context: Record<string, any> | null;
  projectId: string;
  projectName?: string;
  newThread: boolean;
  /** When the creator pressed New thread (editor clock): desktop turns before it stay hidden. */
  resetAt?: number;
  /** The conversation moved here from another project (Claude switched projects mid-turn). */
  from?: string;
  /** Folders and files of the open project that Studio may read (from the editor, never shown to Claude). */
  roots: string[];
}

/**
 * The editor context block at the very end of a message. The creator's own words (and values inside
 * the block) may contain the tag too, so the last block that parses as an object wins.
 */
function splitContext(raw: string): { text: string; ctx: Record<string, any> } | null {
  const t = raw.replace(/\s+$/, "");
  if (!t.endsWith(CTX_CLOSE)) return null;
  let at = t.length;
  for (let i = 0; i < 32 && at > 0; i++) {
    const start = t.lastIndexOf(CTX_OPEN, at - 1);
    if (start < 0) return null;
    try {
      const j = JSON.parse(t.slice(start + CTX_OPEN.length, t.length - CTX_CLOSE.length).trim());
      if (j && typeof j === "object" && !Array.isArray(j)) return { text: t.slice(0, start).replace(/\s+$/, ""), ctx: j };
    } catch {
      /* the tag inside the text or inside a value: try the one before */
    }
    at = start;
  }
  return null;
}

/** Split what the renderer sent into the creator's words and the editor context. */
export function parseEnvelope(raw: string): Envelope {
  const s = splitContext(raw);
  let text = s ? s.text : raw; // no (valid) block: keep the text as typed
  const ctx = s ? s.ctx : null;
  // Legacy suffix from older renderers.
  text = text.replace(/\n\n\[context: [^\n]*\]$/, "");
  const projectId = safeId(ctx?.project?.id) || "default";
  const newThread = ctx?._thread === "new";
  const resetAt = Number(ctx?._resetAt);
  const from = safeId(ctx?._from) || undefined;
  const roots = Array.isArray(ctx?._roots) ? ctx._roots.filter((r: any) => typeof r === "string" && r.length > 0 && r.length < 1024).slice(0, 64) : [];
  if (ctx) for (const k of Object.keys(ctx)) if (k.startsWith("_")) delete ctx[k];
  return {
    text,
    context: ctx && Object.keys(ctx).length ? ctx : null,
    projectId,
    projectName: typeof ctx?.project?.name === "string" ? ctx.project.name.slice(0, 120) : undefined,
    newThread,
    resetAt: newThread && Number.isFinite(resetAt) && Math.abs(Date.now() - resetAt) < 7 * 24 * 3600 * 1000 ? resetAt : undefined,
    from: from && from !== projectId ? from : undefined,
    roots,
  };
}

function safeId(v: any): string {
  return typeof v === "string" ? v.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) : "";
}

/** The message Claude receives: the creator's words plus the editor context. */
export function composeMessage(env: Envelope): string {
  return env.context ? `${env.text}\n\n<editor_context>\n${JSON.stringify(env.context)}\n</editor_context>` : env.text;
}

export type Decision = { allow: true } | { allow: false; message: string };

/** What a Studio turn may read and fetch on its own. Full access is not limited by it. */
export interface ToolScope {
  /** Folders (and single files) of the open project, its media, the workspace and the caches. */
  roots: string[];
  /** Exact URLs the creator wrote, or a web search, a web page or a head returned, in this conversation. */
  urls: Set<string>;
  /** Hosts of the URLs the creator wrote. */
  hosts: Set<string>;
  /** The CLI session: its saved tool outputs (frames, long results) may be read. */
  session?: string;
  /** Where Claude Code keeps its sessions (~/.claude/projects). */
  sessionsDir?: string;
}

const ALLOW: Decision = { allow: true };
const FULL_HINT = "switch the Brain to Full access in the composer";
const deny = (message: string): Decision => ({ allow: false, message });

/**
 * The permission policy: what the Brain may run on its own in each autonomy tier.
 * Studio: Gargona, the creative tools of creative heads (an allowlist per head), web search, reading
 * the project's folders, and web addresses that came from the creator, a search or a head.
 * Full access: also writing files, commands, code in Blender/Godot, other files and pages.
 * Never: non-creative servers, and delete, account, money, publishing, messaging or secret tools.
 */
export function decideTool(name: string, autonomy: Autonomy, access: Pick<BrainAccess, "creative" | "labels">, input: any = {}, scope?: ToolScope): Decision {
  const full = autonomy === "full";
  const inp = input && typeof input === "object" ? input : {};
  if (FREE_BUILTINS.includes(name)) return ALLOW;
  if (FILE_BUILTINS.includes(name)) return full ? ALLOW : fileDecision(name, inp, scope);
  if (WEB_BUILTINS.includes(name)) return full ? ALLOW : urlDecision(urlsIn(inp.url), scope, "This web page");
  if (WRITE_BUILTINS.includes(name)) return full ? ALLOW : deny(`${name} changes files or runs commands, which needs Full access (${FULL_HINT}).`);
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m) return deny(`${name} is not available to Gargona's Brain.`);
  const server = m[1];
  const tool = m[2];
  const prefix = `mcp__${server}`;
  const label = access.labels[prefix] || server.replace(/^claude_ai_/, "").replace(/[-_]+/g, " ");
  const words = tool.replace(/_/g, " ");
  if (server === "gargona") {
    if (full) return ALLOW;
    // Gargona tools that reach the network only open addresses from the creator, a search or a head.
    if (tool === "media_import_url") return urlDecision(urlsIn(inp.urls), scope, "Importing from this address");
    if (tool === "tools_ffmpeg") return urlDecision(urlsIn(inp.args), scope, "FFmpeg reading this address");
    if (tool === "tools_ffprobe") return urlDecision(urlsIn(inp.path), scope, "FFprobe reading this address");
    return ALLOW;
  }
  if (!access.creative.includes(prefix)) return deny(`${label} is not a creative head, so Gargona's Brain does not use it. Use it from Claude directly if you need it.`);
  const rule = HEAD_RULES.find((r) => r.match.test(server));
  if (NEVER_TOOL.test(tool) || rule?.never?.test(tool)) return deny(`${label} · ${words}: Gargona never runs delete, account, payment, publishing or messaging tools on its own. Do this in ${label} yourself.`);
  if (full) return ALLOW;
  const studio = rule ? rule.studio.test(tool) : !CODE_TOOL.test(tool) && GENERIC_STUDIO.test(tool);
  if (!studio) return deny(`${label} · ${words} runs code, starts programs or changes your ${label} setup, which needs Full access (${FULL_HINT}).`);
  return urlDecision(urlsIn(inp), scope, `${label} fetching this address`);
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

function hostOf(u: string): string {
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

function urlDecision(urls: string[], scope: ToolScope | undefined, what: string): Decision {
  for (const u of urls) {
    if (knownUrl(u, scope)) continue;
    return deny(`${what} (${hostOf(u) || u.slice(0, 60)}) did not come from you, a web search or a head, so Studio does not open it on its own. Paste the link in your message, or ${FULL_HINT}.`);
  }
  return ALLOW;
}

/** Absolute, symlinks resolved, case-folded on Windows. */
function canon(p: string): string {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    /* does not exist (yet) */
  }
  return process.platform === "win32" ? r.toLowerCase() : r;
}

function inside(p: string, root: string): boolean {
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

/** The fixed part of an absolute glob ("C:/media/*.mp4" -> "C:/media"). */
function globBase(pattern: string): string {
  const parts = pattern.split(/[\\/]/);
  const i = parts.findIndex((x) => /[*?[\]{}]/.test(x));
  return (i < 0 ? parts : parts.slice(0, i)).join("/") || "/";
}

const PARENT = /(^|[\\/])\.\.([\\/]|$)/;

function fileDecision(name: string, input: any, scope?: ToolScope): Decision {
  const where = scope?.roots.length ? ` Studio reads only this project's folders (${scope.roots.slice(0, 3).join("; ")}${scope.roots.length > 3 ? "; …" : ""}).` : " Studio reads only this project's folders.";
  const outside = (what: string) => deny(`${what} is outside this project's folders.${where} Import the file with media_import, or ${FULL_HINT}.`);
  if (name === "Read") {
    const p = typeof input.file_path === "string" ? input.file_path : "";
    if (!p) return ALLOW; // the tool itself rejects a call without a path
    return pathAllowed(p, scope) ? ALLOW : outside(p);
  }
  const dir = typeof input.path === "string" ? input.path : "";
  if (!dir) return deny(`${name} needs a folder of this project as its path.${where}`);
  if (!pathAllowed(dir, scope)) return outside(dir);
  const pattern = name === "Glob" ? input.pattern : input.glob;
  if (typeof pattern === "string" && pattern) {
    if (PARENT.test(pattern)) return outside(pattern);
    if (path.isAbsolute(pattern) && !pathAllowed(globBase(pattern), scope)) return outside(pattern);
  }
  return ALLOW;
}

/** Friendly copy for an error message from the CLI or the API. */
export function classifyError(raw: string, model?: string): { kind: ErrorKind; message: string } {
  const s = String(raw || "");
  if (/prompt is too long|context length|too many tokens|maximum context/i.test(s)) return { kind: "too_long", message: `This conversation no longer fits in ${model || "the model"}'s memory. Start a new thread, or switch to a model with a larger context.` };
  if (/rate.?limit|usage limit|limit reached|429|quota|too many requests|limit will reset/i.test(s)) return { kind: "rate_limit", message: "You have reached your Claude usage limit for now. Try again after it resets, or switch to a lighter model." };
  if (/overloaded|529|503|capacity/i.test(s)) return { kind: "overloaded", message: "Claude is overloaded right now. Try again in a minute." };
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|network|socket hang up|unable to connect/i.test(s)) return { kind: "network", message: "Could not reach Claude. Check your internet connection and try again." };
  if (AUTH_RE.test(s)) return { kind: "auth", message: "Sign in to Claude to continue." };
  return { kind: "other", message: s.length > 400 ? `${s.slice(0, 400)}…` : s || "Claude stopped with an error." };
}

function normalizeModels(list: any): ModelInfo[] {
  if (!Array.isArray(list)) return [];
  const out: ModelInfo[] = [];
  for (const m of list) {
    if (!m || typeof m.value !== "string") continue;
    const value = m.value === "default" ? "" : m.value;
    out.push({
      value,
      label: String(m.displayName || m.value).replace(/\s*\(recommended\)\s*/i, "") || m.value,
      description: typeof m.description === "string" ? m.description : undefined,
      resolved: typeof m.resolvedModel === "string" ? m.resolvedModel : undefined,
      effort: !!m.supportsEffort,
      effortLevels: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.map(String) : [],
    });
  }
  return out;
}

function prettyModel(id: string | undefined, models: ModelInfo[]): string | undefined {
  if (!id) return undefined;
  const hit = models.find((m) => m.resolved === id && m.value);
  if (hit) return hit.label;
  const m = id.match(/claude-([a-z]+)-(\d+)-(\d+)/i);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : id;
}

function atomicWrite(file: string, data: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
    else child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
}

// The Brain looks at the editor (editor_screenshot, and the creator asks it about what is on screen).
// Chromium on Windows stops painting a window that other windows cover, so captures of a covered
// editor came back stale (audit CH-13). Keep the editor painting: no native occlusion tracking (a
// command-line switch, so it must be set before the app is ready, i.e. when this module loads) and no
// background throttling of the editor's renderer. (Outside Electron, e.g. in tests, this is a no-op.)
const electronMain: any = (() => {
  try {
    const m = require("electron");
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
})();
try {
  const app = electronMain?.app;
  if (app?.commandLine && !app.isReady?.()) {
    const features = new Set(String(app.commandLine.getSwitchValue("disable-features") || "").split(",").filter(Boolean));
    features.add("CalculateNativeWinOcclusion");
    app.commandLine.appendSwitch("disable-features", [...features].join(","));
    app.on("browser-window-created", (_e: unknown, w: any) => {
      try {
        w.webContents.setBackgroundThrottling(false);
      } catch {
        /* window already gone */
      }
    });
  }
} catch {
  /* not fatal: screenshots of a covered window may just be stale */
}

// ---------------------------------------------------------------------------------------------------

interface ProcCfg {
  model: string;
  effort: string;
  autonomy: Autonomy;
}

interface Proc {
  child: ChildProcess;
  sessionId: string;
  resumed: boolean;
  cfg: ProcCfg;
  sig: string;
  access: BrainAccess;
  buf: string;
  stderr: string;
  turns: number;
  lastTotal: number;
  spawnedAt: number;
  closed: boolean;
  pending: Map<string, (resp: any) => void>;
  idleTimer?: NodeJS.Timeout;
}

/** URLs Studio may open, per conversation: what the creator wrote and what searches and heads returned. */
interface UrlState {
  urls: Set<string>;
  hosts: Set<string>;
  /** Tool inputs Claude sent (a URL a head merely echoes back is not trusted). */
  inputs: string[];
}

interface ToolRec {
  id: string;
  name: string;
  input: any;
  status: ToolStatus;
  startedAt: number;
  endedAt?: number;
  result?: string;
  images?: string[];
  note?: string;
}

interface Turn {
  id: string;
  proc: Proc;
  thread: Thread;
  prompt: string;
  message: string;
  startedAt: number;
  items: any[];
  tools: Map<string, ToolRec>;
  toolInputs: Record<number, { id: string; name: string; json: string }>;
  denied: Map<string, string>;
  finalText: string;
  stopping: boolean;
  stopTimer?: NodeJS.Timeout;
  model?: string;
  summary?: string;
  error?: { message: string; kind: ErrorKind; detail: string; auth: boolean };
  firstTextAt?: number;
  /** Text streamed since the last complete text block. */
  partial: string;
  /** Number of text deltas so far (lets a reloaded editor skip the ones it already has). */
  seq: number;
  attempt: number;
  gotOutput: boolean;
  warm: boolean;
  /** Folders Studio may read during this turn. */
  roots: string[];
}

export interface BrainOptions {
  /** Override the CLI (tests). */
  cli?: { script: string; node?: string };
  /** Spawn a blank session at startup when the Brain was used in the last week (default true). */
  warmOnStart?: boolean;
  /** Check sign-in and read the model list in the background at startup (default true). */
  probeOnStart?: boolean;
}

export class Brain extends EventEmitter {
  private proc: Proc | null = null;
  private turn: Turn | null = null;
  private turnsTotal = 0;
  private authError: string | null = null;
  private loggedIn: boolean | null = null;
  private subscription: string | null = null;
  private signingIn = false;
  private cli: { script: string; node?: string } | null = null;
  private cliVersion: string | null = null;
  private models: ModelInfo[] = [];
  private rateLimit: RateLimit | null = null;
  private lastCfg: ProcCfg = { model: "", effort: "", autonomy: "studio" };
  private activeProjectId: string | null = null;
  private threads = new Map<string, Thread>();
  private urlStates = new WeakMap<Thread, UrlState>();
  private mcpConfigPath: string;
  private historyDir: string;
  private framesDir: string;
  private stateFile: string;
  private loginTimer?: NodeJS.Timeout;
  private lastUsedAt = 0;
  /** Project of the last message: its conversation is resumed in the background at startup. */
  private lastProjectId: string | null = null;
  private exitHook = () => this.dispose();

  constructor(
    private appRoot: string,
    private dataDir: string,
    private heads?: HeadsRegistry,
    private options: BrainOptions = {},
  ) {
    super();
    fs.mkdirSync(dataDir, { recursive: true });
    this.mcpConfigPath = path.join(dataDir, "mcp.json");
    this.historyDir = path.join(dataDir, "history");
    this.framesDir = path.join(cacheDir(), "brain-frames");
    this.stateFile = path.join(dataDir, "state.json");
    try {
      const st = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
      if (st?.lastCfg) this.lastCfg = { model: String(st.lastCfg.model || ""), effort: String(st.lastCfg.effort || ""), autonomy: st.lastCfg.autonomy === "full" ? "full" : "studio" };
      if (Array.isArray(st?.models)) this.models = st.models;
      this.lastUsedAt = Number(st?.lastUsedAt) || 0;
      this.lastProjectId = typeof st?.lastProjectId === "string" ? st.lastProjectId : null;
    } catch {
      /* first run */
    }
    this.refreshCli();
    process.once("exit", this.exitHook);
    // Background checks: sign-in state, the model list, then (for regular users) a warm process.
    setTimeout(() => {
      if (this.options.probeOnStart !== false) {
        this.checkAuth().catch(() => {});
        this.probeModels().catch(() => {});
      }
      if (this.options.warmOnStart !== false && Date.now() - this.lastUsedAt < 7 * 24 * 3600 * 1000) setTimeout(() => this.warm(), 2500);
    }, 1500).unref?.();
  }

  private saveState() {
    try {
      atomicWrite(this.stateFile, JSON.stringify({ lastCfg: this.lastCfg, models: this.models, lastUsedAt: this.lastUsedAt, lastProjectId: this.lastProjectId }, null, 1));
    } catch {
      /* not critical */
    }
  }

  private refreshCli() {
    this.cli = this.options.cli || findClaudeCli();
    this.cliVersion = null;
    if (this.cli) {
      try {
        const r = this.cli.node ? spawnSync(this.cli.node, [this.cli.script, "--version"], { encoding: "utf8", timeout: 20000, windowsHide: true }) : spawnSync(this.cli.script, ["--version"], { encoding: "utf8", timeout: 20000, windowsHide: true });
        this.cliVersion = (r.stdout || "").trim().split(/\r?\n/)[0] || null;
      } catch {
        this.cliVersion = null;
      }
    }
  }

  private run(args: string[], opts: { cwd?: string } = {}) {
    const cli = this.cli!;
    return cli.node ? spawn(cli.node, [cli.script, ...args], { cwd: opts.cwd || this.dataDir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }) : spawn(cli.script, args, { cwd: opts.cwd || this.dataDir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  }

  status(): BrainStatus {
    return {
      cliPath: this.cli ? this.cli.script : null,
      cliVersion: this.cliVersion,
      running: !!this.turn,
      sessionId: this.proc?.sessionId || null,
      turns: this.turnsTotal,
      authError: this.authError,
      loggedIn: this.loggedIn,
      subscription: this.subscription,
      models: this.models.length ? this.models : FALLBACK_MODELS,
      warm: !!this.proc && !this.proc.closed,
      projectId: this.activeProjectId,
      turnId: this.turn?.id || null,
      rateLimit: this.rateLimit,
      signingIn: this.signingIn,
      live: this.turn ? { turnId: this.turn.id, at: this.turn.startedAt, projectId: this.turn.thread.projectId, prompt: this.turn.prompt, items: this.turn.items.map((i) => ({ ...i })), partial: this.turn.partial, seq: this.turn.seq } : null,
    };
  }

  private emitInfo() {
    this.emit("event", { kind: "info", status: this.status() } satisfies BrainEvent);
  }

  // ---------------------------------------------------------------- threads (per project, on disk)

  private threadFile(projectId: string) {
    return path.join(this.historyDir, `${projectId}.json`);
  }

  private loadThread(projectId: string): Thread {
    const cached = this.threads.get(projectId);
    if (cached) return cached;
    let t: Thread | null = null;
    try {
      const j = JSON.parse(fs.readFileSync(this.threadFile(projectId), "utf8"));
      if (j && Array.isArray(j.entries)) t = { version: 1, projectId, projectName: j.projectName, sessionId: typeof j.sessionId === "string" ? j.sessionId : null, confirmed: !!j.confirmed, createdAt: Number(j.createdAt) || Date.now(), updatedAt: Number(j.updatedAt) || Date.now(), costTotal: Number(j.costTotal) || 0, entries: j.entries, resetAt: Number(j.resetAt) || undefined };
    } catch {
      /* none yet */
    }
    if (!t) t = { version: 1, projectId, sessionId: null, confirmed: false, createdAt: Date.now(), updatedAt: Date.now(), costTotal: 0, entries: [] };
    this.threads.set(projectId, t);
    return t;
  }

  private saveThread(t: Thread) {
    t.updatedAt = Date.now();
    if (t.entries.length > MAX_ENTRIES) t.entries = t.entries.slice(-MAX_ENTRIES);
    try {
      atomicWrite(this.threadFile(t.projectId), JSON.stringify(t));
    } catch (e: any) {
      this.emit("event", { kind: "error", message: `Could not save the conversation: ${e?.message || e}` } satisfies BrainEvent);
    }
  }

  /** Keep the old conversation on disk (threads/archive) and start an empty one for the project. */
  private archiveThread(t: Thread, resetAt?: number): Thread {
    if (t.entries.length) {
      try {
        const dir = path.join(this.historyDir, "archive");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${t.projectId}-${t.createdAt}.json`), JSON.stringify(t));
      } catch {
        /* archive is best effort */
      }
    }
    const now = Date.now();
    const fresh: Thread = { version: 1, projectId: t.projectId, projectName: t.projectName, sessionId: null, confirmed: false, createdAt: now, updatedAt: now, costTotal: 0, entries: [], resetAt: resetAt && resetAt <= now ? resetAt : now };
    this.threads.set(t.projectId, fresh);
    this.saveThread(fresh);
    return fresh;
  }

  /**
   * The thread a message belongs to. `from`: Claude opened or created this project during the last
   * turn, so the conversation follows it, unless this project already has a conversation of its own:
   * then both stay as they are (nothing is archived without New thread) and Claude gets a short note
   * of where it came from. Returns whether the conversation moved.
   */
  private threadFor(env: Envelope): { thread: Thread; moved?: boolean } {
    let moved: boolean | undefined;
    if (env.from && !env.newThread) {
      const src = this.loadThread(env.from);
      const dst = this.loadThread(env.projectId);
      if (src.entries.length && dst.entries.length) {
        moved = false;
        const lastUser = [...src.entries].reverse().find((e) => e.role === "user");
        const lastReply = [...src.entries].reverse().find((e) => e.role === "assistant" && e.text);
        env.context = {
          ...(env.context || {}),
          continuedFrom: { project: src.projectName || env.from, lastRequest: lastUser?.text.slice(0, 300), lastReply: lastReply?.text.slice(0, 600), note: "You opened this project during that conversation; it has its own conversation, which continues here." },
        };
      } else if (src.entries.length) {
        moved = true;
        const t: Thread = { ...src, projectId: env.projectId, projectName: env.projectName || src.projectName, entries: src.entries.map((e) => ({ ...e, projectId: env.projectId })) };
        this.threads.set(env.projectId, t);
        this.saveThread(t);
        const empty: Thread = { version: 1, projectId: env.from, projectName: src.projectName, sessionId: null, confirmed: false, createdAt: Date.now(), updatedAt: Date.now(), costTotal: 0, entries: [] };
        this.threads.set(env.from, empty);
        try {
          fs.rmSync(this.threadFile(env.from), { force: true });
        } catch {
          /* ignore */
        }
      }
    }
    let t = this.loadThread(env.projectId);
    if (env.newThread) t = this.archiveThread(t, env.resetAt);
    if (env.projectName) t.projectName = env.projectName;
    return { thread: t, moved };
  }

  /**
   * Turns of the most recent project threads, oldest first, each tagged with its projectId. The
   * renderer shows the ones of the open project. (A getter: the IPC handler reads `brain.history`.)
   */
  get history(): HistoryEntry[] {
    const out: HistoryEntry[] = [];
    let files: { id: string; at: number }[] = [];
    try {
      files = fs
        .readdirSync(this.historyDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => ({ id: f.slice(0, -5), at: fs.statSync(path.join(this.historyDir, f)).mtimeMs }));
    } catch {
      /* no history yet */
    }
    for (const [id, t] of this.threads) if (!files.some((f) => f.id === id)) files.push({ id, at: t.updatedAt });
    files.sort((a, b) => b.at - a.at);
    for (const f of files.slice(0, 20)) {
      const t = this.loadThread(f.id);
      for (const e of t.entries.slice(-150)) out.push({ ...e, projectId: t.projectId, threadResetAt: t.resetAt, items: e.items?.map((i: any) => (i.type === "tool" && typeof i.result === "string" && i.result.length > 1500 ? { ...i, result: `${i.result.slice(0, 1500)}…` } : i)) });
    }
    return out;
  }

  private archiveDir() {
    return path.join(this.historyDir, "archive");
  }

  /**
   * Earlier conversations kept by New thread (history/archive/<projectId>-<createdAt>.json), newest
   * first: the project's when `projectId` is given, else every project's. Summaries only.
   */
  archives(projectId?: string): ArchiveInfo[] {
    const want = projectId === undefined ? null : safeId(projectId);
    if (want === "") return [];
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.archiveDir()).filter((f) => ARCHIVE_FILE.test(f));
    } catch {
      return [];
    }
    const out: ArchiveInfo[] = [];
    for (const file of names) {
      const m = ARCHIVE_FILE.exec(file)!;
      if (want !== null && m[1] !== want) continue;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(this.archiveDir(), file), "utf8"));
        const entries: HistoryEntry[] = Array.isArray(j?.entries) ? j.entries : [];
        const users = entries.filter((e) => e && e.role === "user" && typeof e.text === "string");
        const lastReply = [...entries].reverse().find((e) => e && e.role === "assistant" && typeof e.text === "string" && e.text);
        out.push({
          file,
          projectId: m[1],
          projectName: typeof j.projectName === "string" ? j.projectName : undefined,
          createdAt: Number(j.createdAt) || Number(m[2]),
          updatedAt: Number(j.updatedAt) || Number(m[2]),
          turns: users.length,
          // the «План» instruction the renderer puts before a plan-mode request is not the creator's words
          // (stripped before the cut, so old archives read right too)
          firstText: users[0] ? withoutPlanPrefix(users[0].text).slice(0, 200) : "",
          lastText: lastReply ? withoutPlanPrefix(lastReply.text).slice(0, 200) : "",
          costUsd: Number(j.costTotal) || 0,
        });
      } catch {
        /* unreadable archive: skip */
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Make an archived conversation its project's current one again. The current conversation (when it
   * has turns) is archived first, so nothing is lost; the restored one resumes its Claude session on
   * the next message (or starts a new session if Claude Code no longer has it).
   */
  restoreArchive(file: string): { ok: boolean; message?: string; errorKind?: ErrorKind; projectId?: string; turns?: number } {
    const name = path.basename(String(file || ""));
    const m = ARCHIVE_FILE.exec(name);
    if (!m || name !== file) return { ok: false, message: "Unknown conversation file" };
    const src = path.join(this.archiveDir(), name);
    let j: any;
    try {
      j = JSON.parse(fs.readFileSync(src, "utf8"));
    } catch {
      return { ok: false, message: "That conversation is no longer on disk" };
    }
    if (!j || !Array.isArray(j.entries)) return { ok: false, message: "That conversation file is damaged" };
    const projectId = m[1];
    if (this.turn && this.turn.thread.projectId === projectId) return { ok: false, message: "Claude is working in this project's conversation. Stop it or wait, then try again.", errorKind: "busy" };
    const cur = this.loadThread(projectId);
    if (cur.entries.length) {
      try {
        fs.mkdirSync(this.archiveDir(), { recursive: true });
        const keep = path.join(this.archiveDir(), `${cur.projectId}-${cur.createdAt}.json`);
        if (keep.toLowerCase() !== src.toLowerCase()) fs.writeFileSync(keep, JSON.stringify(cur));
      } catch (e: any) {
        return { ok: false, message: `Could not keep the current conversation: ${e?.message || e}` };
      }
    }
    const restored: Thread = {
      version: 1,
      projectId,
      projectName: typeof j.projectName === "string" ? j.projectName : cur.projectName,
      sessionId: typeof j.sessionId === "string" ? j.sessionId : null,
      confirmed: !!j.confirmed,
      createdAt: Number(j.createdAt) || Number(m[2]) || Date.now(),
      updatedAt: Date.now(),
      costTotal: Number(j.costTotal) || 0,
      entries: j.entries.filter((e: any) => e && (e.role === "user" || e.role === "assistant")).map((e: any) => ({ ...e, projectId })),
      resetAt: Number(j.resetAt) || undefined,
    };
    this.threads.set(projectId, restored);
    this.saveThread(restored);
    try {
      fs.rmSync(src, { force: true });
    } catch {
      /* a stale copy in the archive is harmless */
    }
    this.emitInfo();
    return { ok: true, projectId, turns: restored.entries.filter((e) => e.role === "user").length };
  }

  // ---------------------------------------------------------------- the CLI process

  private writeMcpConfig(access: BrainAccess): void {
    const entry = serverEntry(this.appRoot, "Gargona Brain");
    atomicWrite(this.mcpConfigPath, JSON.stringify({ mcpServers: { ...access.servers, gargona: entry } }, null, 2));
  }

  private access(): BrainAccess {
    try {
      return this.heads?.brainAccess() || { servers: {}, strict: true, creative: [], blocked: [], labels: { mcp__gargona: "Gargona" } };
    } catch {
      return { servers: {}, strict: true, creative: [], blocked: [], labels: { mcp__gargona: "Gargona" } };
    }
  }

  private buildArgs(cfg: ProcCfg, access: BrainAccess, session: { id: string; resume: boolean }): string[] {
    const builtins = cfg.autonomy === "full" ? [...SAFE_BUILTINS, ...WRITE_BUILTINS] : [...SAFE_BUILTINS];
    // Studio pre-approves only what has no file or network reach; file reads, web pages and Gargona's
    // network tools come to decideTool() with their input. Full access pre-approves its built-ins.
    const preApproved = cfg.autonomy === "full" ? ["mcp__gargona", ...SAFE_BUILTINS, ...WRITE_BUILTINS] : [...FREE_BUILTINS];
    const model = this.models.find((m) => m.value === cfg.model);
    const effortOk = cfg.effort && (!model || model.effort) && (!model?.effortLevels.length || model.effortLevels.includes(cfg.effort));
    return [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      // Gargona answers permission prompts itself (decideTool), over the same stdio stream.
      "--permission-prompt-tool",
      "stdio",
      "--mcp-config",
      this.mcpConfigPath,
      ...(access.strict ? ["--strict-mcp-config"] : access.blocked.length ? ["--disallowedTools", access.blocked.join(",")] : []),
      "--tools",
      builtins.join(","),
      "--allowedTools",
      preApproved.join(","),
      // No user plugins, hooks or settings, and no skill catalog: only what the studio needs.
      "--setting-sources",
      "project,local",
      "--disable-slash-commands",
      "--append-system-prompt",
      SYSTEM_PROMPT,
      ...(session.resume ? ["--resume", session.id] : ["--session-id", session.id]),
      ...(cfg.model ? ["--model", cfg.model] : []),
      ...(effortOk ? ["--effort", cfg.effort] : []),
    ];
  }

  private sigOf(cfg: ProcCfg, access: BrainAccess) {
    return JSON.stringify([cfg.model, cfg.effort, cfg.autonomy, access.strict, access.creative, access.blocked, Object.keys(access.servers)]);
  }

  private spawnProc(cfg: ProcCfg, session: { id: string; resume: boolean }): Proc | null {
    if (!this.cli) this.refreshCli();
    if (!this.cli) return null;
    const access = this.access();
    this.writeMcpConfig(access);
    const args = this.buildArgs(cfg, access, session);
    let child: ChildProcess;
    try {
      child = this.run(args);
    } catch (e: any) {
      this.emit("event", { kind: "error", message: `Could not start Claude Code: ${e?.message || e}`, errorKind: "cli" } satisfies BrainEvent);
      return null;
    }
    const proc: Proc = { child, sessionId: session.id, resumed: session.resume, cfg, sig: this.sigOf(cfg, access), access, buf: "", stderr: "", turns: 0, lastTotal: 0, spawnedAt: Date.now(), closed: false, pending: new Map() };
    child.stdin!.on("error", () => {});
    child.stdout!.setEncoding("utf8"); // decodes multi-byte characters across chunk boundaries
    child.stderr!.setEncoding("utf8");
    child.stdout!.on("data", (d: string) => {
      proc.buf += d;
      const lines = proc.buf.split(/\r?\n/);
      proc.buf = lines.pop() || "";
      for (const l of lines) {
        if (!l.trim()) continue;
        let j: any;
        try {
          j = JSON.parse(l);
        } catch {
          continue; // not a protocol line
        }
        try {
          this.onLine(proc, j);
        } catch (e: any) {
          console.error("[brain] event handling failed:", e?.message || e);
        }
      }
    });
    child.stderr!.on("data", (d: string) => {
      proc.stderr += d;
      if (proc.stderr.length > 8000) proc.stderr = proc.stderr.slice(-4000);
    });
    child.on("error", (e) => this.onExit(proc, null, e.message));
    child.on("close", (code) => this.onExit(proc, code));
    // The handshake also returns the real model list and the account.
    this.control(proc, { subtype: "initialize" }, (r) => {
      const models = normalizeModels(r?.models);
      if (models.length) {
        this.models = models;
        this.saveState();
      }
      if (r?.account && typeof r.account === "object") this.subscription = r.account.subscriptionType || this.subscription;
      this.emitInfo();
      this.pollHeads(proc, Date.now());
    });
    this.armIdle(proc);
    return proc;
  }

  /**
   * The heads' (MCP servers') connection state, as Claude Code reports it while it connects them, so
   * the Heads tab is live before the first turn. (The message itself is not held back: Claude Code
   * already waits for its servers before the first request.)
   */
  private pollHeads(proc: Proc, started: number) {
    if (proc.closed) return;
    this.control(proc, { subtype: "mcp_status" }, (r) => {
      const list: any[] | null = Array.isArray(r?.mcpServers) ? r.mcpServers : null;
      if (!list) return; // this CLI cannot tell
      let pending = 0;
      for (const m of list) {
        if (!m?.name) continue;
        this.heads?.setLive(String(m.name), String(m.status));
        if (m.status === "pending") pending++;
      }
      if (!pending || Date.now() - started > HEADS_POLL_MS) return;
      const t = setTimeout(() => this.pollHeads(proc, started), 500);
      t.unref?.();
    });
  }

  private write(proc: Proc, obj: any): boolean {
    if (proc.closed || !proc.child.stdin || proc.child.stdin.destroyed) return false;
    try {
      proc.child.stdin.write(`${JSON.stringify(obj)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  private control(proc: Proc, request: any, cb?: (resp: any) => void) {
    const id = crypto.randomBytes(6).toString("hex");
    if (cb) proc.pending.set(id, cb);
    this.write(proc, { type: "control_request", request_id: id, request });
  }

  private armIdle(proc: Proc) {
    if (proc.idleTimer) clearTimeout(proc.idleTimer);
    proc.idleTimer = setTimeout(() => {
      if (this.proc === proc && !this.turn) this.closeProc(proc);
    }, IDLE_MS);
    proc.idleTimer.unref?.();
  }

  /** End a process: close stdin (it exits by itself), then make sure. */
  private closeProc(proc: Proc) {
    if (this.proc === proc) this.proc = null;
    if (proc.idleTimer) clearTimeout(proc.idleTimer);
    if (proc.closed) return;
    try {
      proc.child.stdin?.end();
    } catch {
      /* ignore */
    }
    const t = setTimeout(() => {
      if (!proc.closed) killTree(proc.child);
    }, 3000);
    t.unref?.();
  }

  /**
   * Start the CLI before the next message so it answers without the cold start: the last project's
   * conversation (resumed), or a blank session for a new thread.
   */
  warm(opts?: { model?: string; effort?: string; autonomy?: string; blank?: boolean }) {
    if (this.turn || (this.proc && !this.proc.closed)) return;
    if (this.loggedIn === false) return;
    const cfg = opts && (opts.model !== undefined || opts.autonomy !== undefined) ? this.cfgOf(opts) : this.lastCfg;
    const t = !opts?.blank && this.lastProjectId ? this.loadThread(this.lastProjectId) : null;
    const resume = !!(t && t.sessionId && t.confirmed);
    this.proc = this.spawnProc(cfg, resume ? { id: t!.sessionId!, resume: true } : { id: crypto.randomUUID(), resume: false });
    if (this.proc && resume) this.proc.lastTotal = t!.costTotal;
    this.emitInfo();
  }

  private cfgOf(opts: { model?: string; effort?: string; autonomy?: string }): ProcCfg {
    return { model: typeof opts.model === "string" ? opts.model.trim() : "", effort: typeof opts.effort === "string" ? opts.effort.trim() : "", autonomy: opts.autonomy === "full" ? "full" : "studio" };
  }

  /** A process for this thread and settings: reuse the running one when it fits, else (re)spawn. */
  private procFor(thread: Thread, cfg: ProcCfg): { proc: Proc | null; warm: boolean } {
    const p = this.proc && !this.proc.closed ? this.proc : null;
    const access = this.access();
    const sig = this.sigOf(cfg, access);
    if (p && p.sig === sig) {
      if (thread.sessionId && p.sessionId === thread.sessionId) return { proc: p, warm: true };
      if (!thread.sessionId && p.turns === 0 && !p.resumed) {
        thread.sessionId = p.sessionId; // a blank warm session becomes this thread's conversation
        thread.confirmed = false;
        return { proc: p, warm: true };
      }
    }
    if (p) this.closeProc(p);
    const resume = !!(thread.sessionId && thread.confirmed);
    if (!resume) {
      thread.sessionId = crypto.randomUUID();
      thread.confirmed = false;
    }
    const proc = this.spawnProc(cfg, { id: thread.sessionId!, resume });
    if (proc) proc.lastTotal = resume ? thread.costTotal : 0;
    this.proc = proc;
    return { proc, warm: false };
  }

  // ---------------------------------------------------------------- public API

  send(raw: string, opts: { model?: string; effort?: string; autonomy?: string } = {}): { ok: boolean; message?: string; turnId?: string; errorKind?: ErrorKind; projectId?: string; moved?: boolean } {
    if (!this.cli) this.refreshCli();
    if (!this.cli) return { ok: false, message: "Claude Code is not installed. Run Install.cmd, or: npm install -g @anthropic-ai/claude-code", errorKind: "cli" };
    if (this.turn) return { ok: false, message: "Claude is still working. Wait for it to finish or press Stop.", errorKind: "busy" };
    const env = parseEnvelope(String(raw || ""));
    if (!env.text.trim()) return { ok: false, message: "Empty message" };
    if (this.loggedIn === false && !this.recheckAuthSync()) {
      this.authError = "Not signed in to Claude.";
      return { ok: false, message: "Sign in to Claude to continue.", errorKind: "auth" };
    }
    const cfg = this.cfgOf(opts);
    this.lastCfg = cfg;
    this.lastUsedAt = Date.now();
    this.saveState();
    const { thread, moved } = this.threadFor(env);
    this.activeProjectId = thread.projectId;
    if (this.lastProjectId !== thread.projectId) {
      this.lastProjectId = thread.projectId;
      this.saveState();
    }
    const { proc, warm } = this.procFor(thread, cfg);
    if (!proc) return { ok: false, message: "Could not start Claude Code.", errorKind: "cli" };
    const turnId = crypto.randomBytes(6).toString("hex");
    const now = Date.now();
    const contextText = env.context ? JSON.stringify(env.context) : undefined;
    const turn: Turn = { id: turnId, proc, thread, prompt: env.text, message: composeMessage(env), startedAt: now, items: [], tools: new Map(), toolInputs: {}, denied: new Map(), finalText: "", stopping: false, attempt: 1, gotOutput: false, warm, partial: "", seq: 0, roots: this.rootsFor(env, thread) };
    this.turn = turn;
    this.turnsTotal++;
    this.learnUrls(this.urlState(thread), env.text, true);
    thread.entries.push({ role: "user", text: env.text, at: now, projectId: thread.projectId, turnId, context: contextText });
    this.saveThread(thread);
    if (proc.idleTimer) clearTimeout(proc.idleTimer);
    this.emit("event", { kind: "start", turnId, sessionId: proc.sessionId, prompt: env.text, projectId: thread.projectId, at: now, context: contextText, warm } satisfies BrainEvent);
    this.emit("event", { kind: "status", text: warm ? "requesting" : "starting", phase: warm ? "thinking" : "starting", turnId } satisfies BrainEvent);
    this.writeUser(turn);
    return { ok: true, turnId, projectId: thread.projectId, moved };
  }

  private writeUser(turn: Turn) {
    const proc = turn.proc;
    proc.turns++;
    this.write(proc, { type: "user", message: { role: "user", content: [{ type: "text", text: turn.message }] }, parent_tool_use_id: null, session_id: proc.sessionId });
  }

  // ---------------------------------------------------------------- what Studio may read and open

  /** Folders Studio may read: the workspace, the caches, and the open project's folders the editor named. */
  private rootsFor(env: Envelope, thread: Thread): string[] {
    const home = gargonaHome();
    const out = new Set<string>([path.join(home, "workspace"), cacheDir()]);
    const guard = [os.homedir(), home, path.join(os.homedir(), ".claude")].map(canon);
    // Paths the creator wrote in this conversation count too (never a whole drive or the profile).
    const typed: string[] = [];
    for (const e of [...thread.entries.filter((x) => x.role === "user").slice(-30).map((x) => x.text), env.text]) typed.push(...pathsIn(e));
    for (const r of [...env.roots, ...typed.slice(-60)]) {
      if (!path.isAbsolute(r)) continue;
      const c = canon(r);
      if (path.parse(c).root === c) continue; // a whole drive
      if (guard.some((g) => inside(g, c))) continue; // the profile, Gargona's or Claude's folder, or above them
      out.add(r);
    }
    return [...out];
  }

  private urlState(t: Thread): UrlState {
    let st = this.urlStates.get(t);
    if (!st) {
      st = { urls: new Set(), hosts: new Set(), inputs: [] };
      for (const e of t.entries) if (e.role === "user") this.learnUrls(st, e.text, true);
      this.urlStates.set(t, st);
    }
    return st;
  }

  /** Remember web addresses Studio may open. The creator's own links also allow their whole site. */
  private learnUrls(st: UrlState, text: string, fromCreator: boolean) {
    for (const u of urlsIn(text)) {
      const clean = u.replace(/[.,;:!?]+$/, "");
      if (!fromCreator && st.inputs.some((i) => i.includes(clean))) continue; // Claude's own words echoed back
      st.urls.add(normUrl(u));
      st.urls.add(normUrl(clean));
      if (fromCreator) {
        try {
          st.hosts.add(new URL(clean).hostname.toLowerCase().replace(/^www\./, ""));
        } catch {
          /* not a URL after all */
        }
      }
      if (st.urls.size > 2000) st.urls.delete(st.urls.values().next().value as string);
    }
  }

  /** Remember what Claude sent to tools, so a head echoing it back does not make an address trusted. */
  private noteInput(turn: Turn, input: any) {
    let s = "";
    try {
      s = JSON.stringify(input ?? "");
    } catch {
      return;
    }
    if (!s.includes("://")) return;
    const st = this.urlState(turn.thread);
    st.inputs.push(s.slice(0, 20000));
    if (st.inputs.length > 300) st.inputs.shift();
  }

  private scopeFor(turn: Turn): ToolScope {
    const st = this.urlState(turn.thread);
    return { roots: turn.roots, urls: st.urls, hosts: st.hosts, session: turn.proc.sessionId, sessionsDir: path.join(process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), ".claude"), "projects") };
  }

  /** Stop the running turn. The process stays alive for the next message. */
  stop() {
    const turn = this.turn;
    if (!turn) return;
    if (turn.stopping) return;
    turn.stopping = true;
    this.emit("event", { kind: "status", text: "stopping", phase: "stopping", turnId: turn.id } satisfies BrainEvent);
    this.control(turn.proc, { subtype: "interrupt" });
    turn.stopTimer = setTimeout(() => {
      if (this.turn !== turn) return;
      // The CLI did not wind down in time: end the process and the turn.
      const p = turn.proc;
      this.finishTurn(turn, { stopped: true });
      if (this.proc === p) this.proc = null;
      killTree(p.child);
    }, STOP_GRACE_MS);
  }

  /** Stop and forget the live conversation process; the next message starts a new thread. */
  reset() {
    const turn = this.turn;
    if (turn) this.finishTurn(turn, { stopped: true });
    if (this.proc) {
      const p = this.proc;
      this.proc = null;
      this.closeProc(p);
    }
    this.authError = null;
    // A new thread is likely next: have a blank session ready.
    setTimeout(() => this.warm({ blank: true }), 300).unref?.();
  }

  /** End every process (app quit). */
  dispose() {
    if (this.turn) this.finishTurn(this.turn, { stopped: true });
    if (this.loginTimer) clearInterval(this.loginTimer);
    const p = this.proc;
    this.proc = null;
    if (p && !p.closed) killTree(p.child);
  }

  // ---------------------------------------------------------------- the stream

  private onLine(proc: Proc, j: any) {
    if (j.type === "control_response") {
      const r = j.response || {};
      const cb = proc.pending.get(r.request_id);
      if (cb) {
        proc.pending.delete(r.request_id);
        cb(r.response || {});
      }
      return;
    }
    if (j.type === "control_request") return this.onControlRequest(proc, j);
    if (j.type === "rate_limit_event" && j.rate_limit_info) {
      const i = j.rate_limit_info;
      this.rateLimit = { status: String(i.status || ""), type: i.rateLimitType, utilization: i.utilization, resetsAt: i.resetsAt, fiveHour: i.unifiedWindows?.five_hour?.utilization, sevenDay: i.unifiedWindows?.seven_day?.utilization };
      this.emitInfo();
      return;
    }
    const turn = this.turn && this.turn.proc === proc ? this.turn : null;
    if (j.type === "system") {
      if (j.subtype === "init") {
        for (const m of j.mcp_servers || []) if (m?.name) this.heads?.setLive(String(m.name), String(m.status));
        if (turn) turn.model = j.model;
        const bad = (j.mcp_servers || []).filter((m: any) => m && m.name === "gargona" && m.status && m.status !== "connected" && m.status !== "pending");
        for (const m of bad) this.emit("event", { kind: "error", message: `The editor bridge failed to start inside Claude Code (${m.status}). Rebuild Gargona (npm run build) and retry.`, turnId: turn?.id, errorKind: "cli" } satisfies BrainEvent);
        if (turn && this.heads) this.emit("event", { kind: "info", status: this.status() } satisfies BrainEvent);
      } else if (j.subtype === "status" && turn) {
        const s = String(j.status || "");
        const phase: Phase = /compact/i.test(s) ? "compacting" : "thinking";
        if (s) this.emit("event", { kind: "status", text: s, phase, turnId: turn.id } satisfies BrainEvent);
      } else if (j.subtype === "permission_denied" && turn) {
        const id = String(j.tool_use_id || "");
        if (id && !turn.denied.has(id)) turn.denied.set(id, String(j.message || "Not allowed."));
      } else if (j.subtype === "post_turn_summary" && turn) {
        if (typeof j.status_detail === "string") turn.summary = j.status_detail;
      }
      return;
    }
    if (!turn) return;
    if (j.type === "stream_event" && j.event) {
      const ev = j.event;
      turn.gotOutput = true;
      if (ev.type === "message_delta" && ev.delta?.stop_reason === "end_turn" && !turn.stopping) {
        // The answer is complete; Claude Code still wraps the turn up (summary, bookkeeping) before the result.
        this.emit("event", { kind: "status", text: "finishing", phase: "finishing", turnId: turn.id } satisfies BrainEvent);
      } else if (ev.type === "content_block_start" && ev.content_block) {
        if (ev.content_block.type === "tool_use") turn.toolInputs[ev.index] = { id: ev.content_block.id, name: ev.content_block.name, json: "" };
      } else if (ev.type === "content_block_delta" && ev.delta) {
        if (ev.delta.type === "text_delta" && ev.delta.text) {
          if (!turn.firstTextAt) turn.firstTextAt = Date.now();
          turn.partial += ev.delta.text;
          turn.seq++;
          this.emit("event", { kind: "text", delta: ev.delta.text, turnId: turn.id, seq: turn.seq } satisfies BrainEvent);
        } else if (ev.delta.type === "input_json_delta" && turn.toolInputs[ev.index]) turn.toolInputs[ev.index].json += ev.delta.partial_json;
      } else if (ev.type === "content_block_stop" && turn.toolInputs[ev.index]) {
        const t = turn.toolInputs[ev.index];
        let input: any = {};
        try {
          input = t.json ? JSON.parse(t.json) : {};
        } catch {
          input = { raw: t.json };
        }
        this.toolStarted(turn, t.id, t.name, input);
        delete turn.toolInputs[ev.index];
      }
      return;
    }
    if (j.type === "assistant" && j.message) {
      turn.gotOutput = true;
      if (j.is_api_error_message || j.error) {
        const msg = (j.message.content || []).map((c: any) => c.text || "").join("") || String(j.error);
        const auth = j.error === "authentication_failed" || /not logged in|please run \/login|invalid api key|oauth/i.test(msg);
        const c = auth ? { kind: "auth" as ErrorKind, message: "Sign in to Claude to continue." } : classifyError(msg, prettyModel(turn.model, this.models));
        turn.error = { message: c.message, kind: c.kind, detail: msg, auth };
        if (auth) {
          this.authError = msg;
          this.loggedIn = false;
        }
        this.emit("event", { kind: "error", message: c.message, turnId: turn.id, authRequired: auth, errorKind: c.kind } satisfies BrainEvent);
        return;
      }
      this.confirm(turn);
      (j.message.content || []).forEach((c: any, i: number) => {
        if (c.type === "text" && c.text) {
          turn.finalText = c.text;
          turn.partial = "";
          turn.items.push({ type: "text", text: c.text });
          this.emit("event", { kind: "text_final", text: c.text, turnId: turn.id, blockIndex: i } satisfies BrainEvent);
        } else if (c.type === "tool_use") this.toolStarted(turn, c.id, c.name, c.input);
      });
      return;
    }
    if (j.type === "user" && j.message) {
      for (const c of Array.isArray(j.message.content) ? j.message.content : []) {
        if (c.type === "tool_result" && turn.tools.has(c.tool_use_id)) this.toolFinished(turn, c);
      }
      return;
    }
    if (j.type === "result") this.onResult(turn, j);
  }

  private confirm(turn: Turn) {
    const t = turn.thread;
    if (!t.confirmed || t.sessionId !== turn.proc.sessionId) {
      t.sessionId = turn.proc.sessionId;
      t.confirmed = true;
      this.saveThread(t);
    }
  }

  private toolStarted(turn: Turn, id: string, name: string, input: any) {
    if (!id || turn.tools.has(id)) return;
    const rec: ToolRec = { id, name, input, status: "running", startedAt: Date.now() };
    turn.tools.set(id, rec);
    this.noteInput(turn, input);
    turn.items.push({ type: "tool", id, name, input, status: "running", startedAt: rec.startedAt });
    this.emit("event", { kind: "tool", id, name, input, status: "running", turnId: turn.id, startedAt: rec.startedAt } satisfies BrainEvent);
    this.emit("event", { kind: "status", text: `tool`, phase: "tool", turnId: turn.id } satisfies BrainEvent);
  }

  private toolFinished(turn: Turn, c: any) {
    const rec = turn.tools.get(c.tool_use_id)!;
    const parts = Array.isArray(c.content) ? c.content : [{ type: "text", text: String(c.content ?? "") }];
    const text = parts
      .filter((x: any) => x && x.type === "text")
      .map((x: any) => x.text)
      .join("\n");
    const images = this.saveImages(turn, rec.id, parts, text);
    const denied = turn.denied.get(rec.id);
    // Addresses a search, a web page or a head returned may be opened next (Studio policy).
    if (!denied && !c.is_error && (rec.name === "WebSearch" || rec.name === "WebFetch" || (/^mcp__/.test(rec.name) && !rec.name.startsWith("mcp__gargona__")))) this.learnUrls(this.urlState(turn.thread), text, false);
    rec.status = denied ? "denied" : c.is_error ? "error" : "done";
    rec.endedAt = Date.now();
    rec.result = text.replace(/\[Image: source: [^\]]+\]\n?/g, "").slice(0, 4000);
    rec.images = images.length ? images : undefined;
    if (denied) rec.note = denied;
    const it = turn.items.find((x) => x.type === "tool" && x.id === rec.id);
    if (it) Object.assign(it, { status: rec.status, result: rec.result, endedAt: rec.endedAt, images: rec.images, note: rec.note });
    this.emit("event", { kind: "tool", id: rec.id, name: rec.name, input: rec.input, status: rec.status, result: rec.result, turnId: turn.id, startedAt: rec.startedAt, endedAt: rec.endedAt, images: rec.images, note: rec.note } satisfies BrainEvent);
    this.emit("event", { kind: "status", text: "requesting", phase: "thinking", turnId: turn.id } satisfies BrainEvent);
  }

  /** Frames Claude looked at: copy them where the editor can show them (gargona://file/). */
  private saveImages(turn: Turn, toolId: string, parts: any[], text: string): string[] {
    const out: string[] = [];
    try {
      const sources = [...text.matchAll(/\[Image: source: ([^\]\r\n]+\.(?:jpe?g|png|webp|gif))\]/gi)].map((m) => m[1].trim());
      let n = 0;
      const dst = () => path.join(this.framesDir, `${turn.id}-${toolId.slice(-8)}-${n++}`);
      for (const src of sources.slice(0, 6)) {
        if (!fs.existsSync(src)) continue;
        fs.mkdirSync(this.framesDir, { recursive: true });
        const p = `${dst()}${path.extname(src).toLowerCase()}`;
        fs.copyFileSync(src, p);
        out.push(p);
      }
      // The CLI saves image blocks to files and names them in the text; base64 blocks are only used when
      // there is no such note (otherwise every frame would show twice).
      for (const x of sources.length ? [] : parts) {
        if (out.length >= 6) break;
        const data = x?.type === "image" ? x.source?.data || x.data : null;
        if (typeof data !== "string" || !data) continue;
        const mt = String(x.source?.media_type || x.mimeType || "image/png");
        fs.mkdirSync(this.framesDir, { recursive: true });
        const p = `${dst()}${/jpe?g/.test(mt) ? ".jpg" : ".png"}`;
        fs.writeFileSync(p, Buffer.from(data, "base64"));
        out.push(p);
      }
      if (out.length) this.pruneFrames();
    } catch {
      /* thumbnails are a convenience */
    }
    return out;
  }

  private pruneFrames() {
    try {
      const files = fs.readdirSync(this.framesDir).map((f) => ({ f, t: fs.statSync(path.join(this.framesDir, f)).mtimeMs }));
      if (files.length <= 400) return;
      files.sort((a, b) => a.t - b.t);
      for (const x of files.slice(0, files.length - 300)) fs.rmSync(path.join(this.framesDir, x.f), { force: true });
    } catch {
      /* ignore */
    }
  }

  private onControlRequest(proc: Proc, j: any) {
    const req = j.request || {};
    const id = j.request_id;
    if (req.subtype === "can_use_tool") {
      const name = String(req.tool_name || "");
      const turn = this.turn && this.turn.proc === proc ? this.turn : null;
      if (turn) this.noteInput(turn, req.input);
      const d = decideTool(name, proc.cfg.autonomy, proc.access, req.input || {}, turn ? this.scopeFor(turn) : undefined);
      if (!d.allow && turn && req.tool_use_id) turn.denied.set(String(req.tool_use_id), d.message);
      this.write(proc, { type: "control_response", response: { subtype: "success", request_id: id, response: d.allow ? { behavior: "allow", updatedInput: req.input || {} } : { behavior: "deny", message: d.message } } });
      return;
    }
    this.write(proc, { type: "control_response", response: { subtype: "error", request_id: id, error: `Gargona does not handle ${req.subtype || "this request"}` } });
  }

  private onResult(turn: Turn, j: any) {
    const total = typeof j.total_cost_usd === "number" ? j.total_cost_usd : undefined;
    let cost: number | undefined;
    if (total !== undefined) {
      cost = total >= turn.proc.lastTotal ? total - turn.proc.lastTotal : total;
      turn.proc.lastTotal = total;
      turn.thread.costTotal = total;
    }
    const u = j.usage || {};
    const usage: TurnUsage | undefined = j.usage ? { input: Number(u.input_tokens) || 0, output: Number(u.output_tokens) || 0, cacheRead: Number(u.cache_read_input_tokens) || 0, cacheWrite: Number(u.cache_creation_input_tokens) || 0 } : undefined;
    if (turn.stopping || j.subtype === "error_during_execution") {
      this.finishTurn(turn, { stopped: turn.stopping, error: turn.stopping ? undefined : turn.error || this.errorFrom(String(j.result || j.errors?.join?.(" ") || "Claude stopped during the turn."), turn), cost, usage, durationMs: j.duration_ms });
      return;
    }
    if (j.is_error) {
      const raw = typeof j.result === "string" ? j.result : (j.errors || []).join(" ");
      this.finishTurn(turn, { error: turn.error || this.errorFrom(raw, turn), cost, usage, durationMs: j.duration_ms });
      return;
    }
    this.confirm(turn);
    this.authError = null;
    if (this.loggedIn === false) this.loggedIn = true;
    const text = typeof j.result === "string" ? j.result : turn.finalText;
    this.finishTurn(turn, { text, cost, usage, durationMs: j.duration_ms });
  }

  private errorFrom(raw: string, turn: Turn): { message: string; kind: ErrorKind; detail: string; auth: boolean } {
    const c = classifyError(raw, prettyModel(turn.model, this.models));
    if (c.kind === "auth") {
      this.authError = raw;
      this.loggedIn = false;
    }
    return { message: c.message, kind: c.kind, detail: raw, auth: c.kind === "auth" };
  }

  private finishTurn(turn: Turn, r: { text?: string; stopped?: boolean; error?: { message: string; kind: ErrorKind; detail: string; auth: boolean }; cost?: number; usage?: TurnUsage; durationMs?: number }) {
    if (this.turn !== turn) return;
    this.turn = null;
    if (turn.stopTimer) clearTimeout(turn.stopTimer);
    const endedAt = Date.now();
    const stopped = !!r.stopped;
    const failed = !stopped && !!r.error;
    // Text the creator already saw stream in stays in the saved turn even when it never completed.
    if ((stopped || failed) && turn.partial.trim()) {
      turn.items.push({ type: "text", text: turn.partial });
      turn.partial = "";
    }
    // Nothing stays "running" after the turn: stopped by the creator, or failed with the turn.
    for (const rec of turn.tools.values()) {
      if (rec.status !== "running") continue;
      rec.status = stopped ? "stopped" : "error";
      rec.endedAt = endedAt;
      const it = turn.items.find((x) => x.type === "tool" && x.id === rec.id);
      if (it) Object.assign(it, { status: rec.status, endedAt });
      this.emit("event", { kind: "tool", id: rec.id, name: rec.name, input: rec.input, status: rec.status, turnId: turn.id, startedAt: rec.startedAt, endedAt } satisfies BrainEvent);
    }
    const model = prettyModel(turn.model, this.models);
    const text = stopped || failed ? turn.finalText : r.text || turn.finalText;
    const entry: HistoryEntry = {
      role: "assistant",
      text: text || "",
      at: turn.startedAt,
      endedAt,
      projectId: turn.thread.projectId,
      turnId: turn.id,
      items: turn.items,
      ok: !failed,
      stopped: stopped || undefined,
      error: failed ? r.error!.message : undefined,
      errorKind: failed ? r.error!.kind : undefined,
      detail: failed ? r.error!.detail : undefined,
      retryPrompt: failed || stopped ? turn.prompt : undefined,
      costUsd: r.cost,
      durationMs: r.durationMs ?? endedAt - turn.startedAt,
      model,
      usage: r.usage,
      summary: turn.summary,
    };
    turn.thread.entries.push(entry);
    this.saveThread(turn.thread);
    this.emit("event", {
      kind: "done",
      turnId: turn.id,
      ok: !failed,
      stopped: stopped || undefined,
      text: entry.text,
      error: entry.error,
      errorKind: entry.errorKind,
      detail: entry.detail,
      at: turn.startedAt,
      endedAt,
      costUsd: r.cost,
      durationMs: entry.durationMs,
      model,
      usage: r.usage,
      summary: turn.summary,
      retryPrompt: entry.retryPrompt,
      firstTextMs: turn.firstTextAt ? turn.firstTextAt - turn.startedAt : undefined,
    } satisfies BrainEvent);
    if (failed && r.error!.auth && this.proc === turn.proc) {
      // Credentials are read at start: a fresh process is needed after signing in.
      this.closeProc(turn.proc);
    } else if (this.proc === turn.proc) this.armIdle(turn.proc);
    this.emitInfo();
  }

  private onExit(proc: Proc, code: number | null, spawnError?: string) {
    if (proc.closed) return;
    proc.closed = true;
    if (proc.idleTimer) clearTimeout(proc.idleTimer);
    if (proc.buf.trim()) {
      try {
        this.onLine(proc, JSON.parse(proc.buf));
      } catch {
        /* partial line */
      }
      proc.buf = "";
    }
    if (this.proc === proc) this.proc = null;
    const turn = this.turn && this.turn.proc === proc ? this.turn : null;
    const tail = proc.stderr
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !/no stdin data received/i.test(l))
      .slice(-3)
      .join(" ");
    if (proc.resumed && /No conversation found/i.test(proc.stderr)) {
      // The stored session is gone (deleted, or another machine): continue in a new one.
      const t = turn?.thread || [...this.threads.values()].find((x) => x.sessionId === proc.sessionId);
      if (t) {
        t.sessionId = null;
        t.confirmed = false;
        this.saveThread(t);
      }
      if (turn && turn.attempt === 1 && !turn.gotOutput) {
        turn.attempt = 2;
        const { proc: np } = this.procFor(turn.thread, proc.cfg);
        if (np) {
          turn.proc = np;
          this.emit("event", { kind: "status", text: "The earlier conversation could not be found; starting a new one.", phase: "starting", turnId: turn.id } satisfies BrainEvent);
          this.writeUser(turn);
          return;
        }
      }
    }
    if (turn) {
      if (turn.stopping) this.finishTurn(turn, { stopped: true });
      else {
        const raw = spawnError ? `Could not start Claude Code: ${spawnError}` : `Claude Code stopped unexpectedly (exit code ${code}). ${tail}`.trim();
        const c = classifyError(tail || raw, prettyModel(turn.model, this.models));
        const err = turn.error || { message: c.kind === "other" ? raw : c.message, kind: c.kind === "other" ? ("cli" as ErrorKind) : c.kind, detail: raw, auth: c.kind === "auth" };
        if (err.auth) {
          this.authError = tail || raw;
          this.loggedIn = false;
        }
        this.finishTurn(turn, { error: err });
      }
    }
    this.emitInfo();
  }

  // ---------------------------------------------------------------- sign-in and models

  private authArgs(): string[] {
    return ["auth", "status", "--json"];
  }

  /** `claude auth status --json` (fast, no network). */
  checkAuth(): Promise<boolean | null> {
    return new Promise((resolve) => {
      if (!this.cli) return resolve(null);
      let out = "";
      let child: ChildProcess;
      try {
        child = this.run(this.authArgs(), { cwd: this.dataDir });
      } catch {
        return resolve(null);
      }
      child.stdin?.end();
      child.stdout?.on("data", (d) => (out += d));
      const timer = setTimeout(() => killTree(child), 15000);
      child.on("error", () => resolve(null));
      child.on("close", () => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(out);
          const before = this.loggedIn;
          this.loggedIn = !!j.loggedIn;
          if (j.subscriptionType) this.subscription = String(j.subscriptionType);
          if (this.loggedIn) this.authError = null;
          else if (!this.authError) this.authError = "Not signed in to Claude.";
          if (before !== this.loggedIn) this.emitInfo();
          resolve(this.loggedIn);
        } catch {
          resolve(null);
        }
      });
    });
  }

  private recheckAuthSync(): boolean {
    if (!this.cli) return false;
    try {
      const r = this.cli.node ? spawnSync(this.cli.node, [this.cli.script, ...this.authArgs()], { encoding: "utf8", timeout: 8000, windowsHide: true }) : spawnSync(this.cli.script, this.authArgs(), { encoding: "utf8", timeout: 8000, windowsHide: true });
      const j = JSON.parse(r.stdout || "{}");
      this.loggedIn = !!j.loggedIn;
      return this.loggedIn;
    } catch {
      return true; // cannot tell: let Claude Code answer
    }
  }

  /** The real model list (aliases and what they resolve to) from the CLI handshake. No API call. */
  probeModels(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.cli) return resolve();
      const empty = path.join(this.dataDir, "mcp-empty.json");
      try {
        fs.writeFileSync(empty, JSON.stringify({ mcpServers: {} }));
      } catch {
        return resolve();
      }
      let child: ChildProcess;
      try {
        child = this.run(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--mcp-config", empty, "--tools", "", "--setting-sources", "project,local", "--disable-slash-commands", "--no-session-persistence"]);
      } catch {
        return resolve();
      }
      let buf = "";
      const done = () => {
        clearTimeout(timer);
        try {
          child.stdin?.end();
        } catch {
          /* ignore */
        }
        resolve();
      };
      const timer = setTimeout(() => {
        killTree(child);
        resolve();
      }, 30000);
      child.stdin?.on("error", () => {});
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (d: string) => {
        buf += d;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const l of lines) {
          try {
            const j = JSON.parse(l);
            if (j.type === "control_response" && j.response?.request_id === "probe") {
              const models = normalizeModels(j.response.response?.models);
              if (models.length) {
                this.models = models;
                this.saveState();
              }
              const acc = j.response.response?.account;
              if (acc?.subscriptionType) this.subscription = String(acc.subscriptionType);
              this.emitInfo();
              done();
            }
          } catch {
            /* not JSON */
          }
        }
      });
      child.on("error", () => done());
      child.on("close", () => done());
      child.stdin?.write(`${JSON.stringify({ type: "control_request", request_id: "probe", request: { subtype: "initialize" } })}\n`);
    });
  }

  private loginArgs(): string[] {
    // CLI 2.x: `claude auth login`. Very old versions only had `claude login`.
    try {
      const r = this.cli!.node ? spawnSync(this.cli!.node, [this.cli!.script, "--help"], { encoding: "utf8", timeout: 15000, windowsHide: true }) : spawnSync(this.cli!.script, ["--help"], { encoding: "utf8", timeout: 15000, windowsHide: true });
      if (/^\s+auth\b/m.test(r.stdout || "")) return ["auth", "login"];
      if (/^\s+login\b/m.test(r.stdout || "")) return ["login"];
    } catch {
      /* fall through */
    }
    return ["auth", "login"];
  }

  /** Open a terminal where the creator signs in to Claude in the browser; watch until it is done. */
  login(): { ok: boolean; message: string } {
    if (!this.cli) this.refreshCli();
    if (!this.cli) return { ok: false, message: "Claude Code is not installed. Run Install.cmd, or: npm install -g @anthropic-ai/claude-code" };
    const sub = this.loginArgs();
    const argv = this.cli.node ? [this.cli.node, this.cli.script, ...sub] : [this.cli.script, ...sub];
    try {
      if (process.platform === "win32") {
        // Separate argv entries: libuv quotes each one so cmd /k receives a runnable command line.
        const child = spawn("cmd.exe", ["/c", "start", "Gargona: sign in to Claude", "cmd", "/k", ...argv], { detached: true, stdio: "ignore", windowsHide: false });
        child.on("error", () => {});
        child.unref();
      } else if (process.platform === "darwin") {
        const q = argv.map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(" ");
        spawn("osascript", ["-e", `tell application "Terminal" to do script ${JSON.stringify(q)}`], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn("x-terminal-emulator", ["-e", ...argv], { detached: true, stdio: "ignore" }).unref();
      }
    } catch (e: any) {
      return { ok: false, message: `Could not open a terminal: ${e?.message || e}` };
    }
    // Keep the auth error until Claude Code really reports a signed-in account.
    this.signingIn = true;
    this.emitInfo();
    if (this.loginTimer) clearInterval(this.loginTimer);
    const started = Date.now();
    this.loginTimer = setInterval(async () => {
      const ok = await this.checkAuth();
      if (ok || Date.now() - started > 10 * 60 * 1000) {
        clearInterval(this.loginTimer!);
        this.loginTimer = undefined;
        this.signingIn = false;
        if (ok) {
          this.authError = null;
          if (this.proc && !this.turn) this.closeProc(this.proc);
        }
        this.emitInfo();
      }
    }, 3000);
    this.loginTimer.unref?.();
    return { ok: true, message: "A terminal window opened. Finish signing in in the browser; Gargona notices when you are done." };
  }
}
