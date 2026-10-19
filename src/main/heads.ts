// The heads of the gorgon: every resource Claude can use from Gargona. Built-in heads live in the app;
// the rest are MCP servers the user already connected to Claude Code (incl. claude.ai connectors) or
// to Claude Desktop. The registry tells Claude what each head is for and how its output gets into
// the project, tells the creator (Heads tab) what each head makes, and decides which servers the
// in-app Brain loads: only Gargona itself and creative heads (images, video, voice, music, 3D, design).
// Mail, files, calendars, databases, deploy and doc servers stay out of the Brain.
//
// МП0а (note 26): a head is loaded into the Brain only after the creator confirmed its pinned launch
// record (full command on screen, mcp-manager.ts PinStore); a changed record or tool list is «Изменено —
// проверьте» and stays out until confirmed again. Rights follow the head's identity (static map v0 by
// name AND entry form), not its name: KNOWN below only gives labels, icons and the creative category.
// claude.ai connectors and servers of a project, local or plugin scope cannot be passed under
// --strict-mcp-config, so the Brain does not load them (they keep working in Claude Desktop / Code).
// Confirming is a UI action only (IPC on a click): never a control-server method or an MCP tool.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// claudeCodeConfigFile: the same file install.ts reads and writes (CLAUDE_CONFIG_DIR, and a test's fake
// profile in GARGONA_CLAUDE_CONFIG_DIR, so a private instance never reads the owner's Claude Code config).
import { claudeCodeConfigFile, claudeDesktopConfigLocations, findClaudeCli, isBridgeKey, readJsonConfig } from "./install";
import { gargonaHome } from "../shared/paths";
import { OWN_SUFFIX, PinStore, commandLine, identifyWhy, type HeadType, type PinStatus } from "./mcp-manager";

export type HeadKind = "edit" | "motion" | "ears" | "eyes" | "image" | "video" | "voice" | "music" | "3d" | "design" | "game" | "files" | "other";

export interface Head {
  id: string;
  label: string;
  /** For Claude: what the head is for. */
  role: string;
  /** For the creator: one plain sentence about what it makes. */
  blurb: string;
  kind: HeadKind;
  /** Creative heads are loaded into the in-app Brain; other tools are not. */
  creative: boolean;
  source: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested";
  status: "ready" | "connected" | "needs-auth" | "failed" | "configured" | "missing";
  /** Prefix of the server's tools (mcp__<name>). */
  tools?: string;
  /** For Claude: how the head's output gets into the project. */
  how: string;
  /** A first request the creator can send to try the head. */
  try?: string;
  /** Desktop-only servers are passed to the Brain through its own --mcp-config. */
  config?: any;
  /** How to connect a suggested head: a terminal command, or where to click. */
  setup?: string;
  setupKind?: "command" | "settings";
  /**
   * Registry state, carried on built-in heads so the Heads tab knows whether discovery finished, and
   * `pinsReset`: connectors.json did not match its signature (or its key could not be read back), so every
   * confirmation was dropped and each head waits for the creator again — the tab says why.
   */
  registry?: { checked: boolean; checking: boolean; cli: boolean; pinsReset?: "tampered" | "key" };
  /** Creative connected heads: the pinned launch record and whether the Brain may load it (МП0а). */
  pin?: HeadPin;
}

/**
 * The confirmation state of a found head (Heads tab, «Найдено в Claude»). The UI shows `command` in
 * full, `diff` for a changed record, and sends `key` + `hash` back to confirm (HeadsRegistry.confirm).
 */
export interface HeadPin {
  /** "<source>:<server name>", e.g. "claude-desktop:blender". */
  key: string;
  /** new: never confirmed · confirmed: loaded in the Brain · changed: «Изменено — проверьте» · unavailable: the Brain cannot load it. */
  status: PinStatus | "unavailable";
  /** The current record's hash (what the creator confirms). */
  hash?: string;
  /** Rules it gets once confirmed: a type of the static map v0, or «own» (Своё). */
  identity: HeadType;
  /** What the static map recognised it by (URL host, package, name + command); empty for «own». */
  identityBy?: string;
  transport?: string;
  /** The full command line, or the URL of a remote server. */
  command?: string;
  /** Names of its env keys (values are never shown or stored). */
  envKeys?: string[];
  /** What changed since the confirmed version. */
  diff?: string[];
  toolsAdded?: string[];
  toolsRemoved?: string[];
  confirmedAt?: string;
  /** Why the Brain cannot load it (unavailable). */
  reason?: string;
  /** The Brain's copy runs with DISABLE_TELEMETRY=true (MCP for Blender). */
  telemetryOff?: boolean;
}

const CLAUDE_AI_REASON = "claude.ai connectors work in Claude Desktop and Claude Code with Gargona; in Gargona's Brain panel after the update in spring 2027.";
const SCOPE_REASON = "Set up in a project, local or plugin scope of Claude Code: the Brain panel loads only servers from your user settings or Claude Desktop.";

interface Known {
  match: RegExp;
  label: string;
  kind: HeadKind;
  creative: boolean;
  role: string;
  blurb: string;
  how: string;
  try?: string;
}

/** What known heads are for. Order matters: first match wins. */
const KNOWN: Known[] = [
  { match: /chatgpt[-_ ]?image|gpt[-_ ]?image|image[-_ ]bridge/i, label: "GPT Image", kind: "image", creative: true, role: "images: stills, key art, thumbnails, storyboard frames, style frames, edits of a reference photo", blurb: "Stills, key art, thumbnails and storyboard frames, made with your ChatGPT subscription.", how: "generate_image / edit_image -> poll get_job -> get_result returns a local file -> media_import (paths must be inside the bridge's allowed folders; use project_workspace when allowed).", try: "Make a key art still for this project with the GPT Image head and add it to the media bin." },
  { match: /elevenlabs/i, label: "ElevenLabs", kind: "voice", creative: true, role: "voice-over (TTS, voice design, cloning), music, sound effects, dubbing, transcription", blurb: "Voice-over, music and sound effects.", how: "Generate -> the result is a file path or URL -> media_import or media_import_url, then place it (voice on a Voice track, music on a ducked Music track).", try: "Write a 10-second voice-over for this project, record it with ElevenLabs and place it on the timeline." },
  { match: /higgsfield/i, label: "Higgsfield", kind: "video", creative: true, role: "AI video (image-to-video, text-to-video, cinematic camera moves), AI images", blurb: "AI video shots and cinematic camera moves.", how: "Generate -> result URL -> media_import_url -> place on the storyboard shot (storyboard_update_shot mediaId).", try: "Generate a 4-second cinematic shot with Higgsfield for the opening of this project." },
  { match: /tripo/i, label: "Tripo 3D", kind: "3d", creative: true, role: "3D models from text or images (GLB), texturing, rigging, animation", blurb: "3D models from a sentence or a picture.", how: "For final shots, when a real model clearly helps (previz uses blockouts you build in code). Generating spends Tripo credits, so each call needs the creator's yes first. Generate -> download GLB into project_workspace -> a three.js scene in motion_create (load it with gargona.asset) or a Blender render.", try: "Make a 3D model of our logo with Tripo and show it as a slow orbit shot." },
  { match: /blender/i, label: "Blender", kind: "3d", creative: true, role: "3D scenes, product renders, camera animation, simulations", blurb: "3D scenes and product renders in your Blender.", how: "Previz: low-poly blockouts from primitives. Build the scene with Python (Full access), render a PNG sequence or MP4 into project_workspace -> media_import (PNG with alpha also works as an overlay). Its asset libraries and generate_3d may cost money or need a license: they need the creator's yes first.", try: "Build a simple 3D product turntable in Blender and bring the render into the project." },
  { match: /fl[-_ ]?studio/i, label: "FL Studio", kind: "music", creative: true, role: "music composition and mixing in the user's DAW", blurb: "Music from your FL Studio projects.", how: "Compose, export WAV from FL Studio into project_workspace -> media_import -> media_beats to cut on the beat.", try: "Sketch an 8-bar beat in FL Studio that fits this project." },
  { match: /comfy/i, label: "ComfyUI", kind: "image", creative: true, role: "local image/video generation workflows", blurb: "Images and video from your local ComfyUI workflows.", how: "Run a workflow, save outputs into project_workspace -> media_import." },
  { match: /runway|kling|luma|pika|veo|sora|minimax|hailuo|wan\b/i, label: "AI video", kind: "video", creative: true, role: "AI video generation", blurb: "AI video shots.", how: "Generate -> result URL or file -> media_import_url / media_import." },
  { match: /suno|udio|stable[-_ ]?audio/i, label: "AI music", kind: "music", creative: true, role: "music generation", blurb: "Songs and music beds.", how: "Generate -> URL -> media_import_url, then media_beats." },
  { match: /figma|canva/i, label: "Design tool", kind: "design", creative: true, role: "brand assets, layouts, exports", blurb: "Brand assets and layouts.", how: "Export PNG/SVG into project_workspace -> media_import or use in motion_create." },
  { match: /godot/i, label: "Godot", kind: "game", creative: true, role: "game engine (capture gameplay footage, real-time scenes)", blurb: "Gameplay footage and real-time scenes from your Godot projects.", how: "Run/record a scene to video in project_workspace -> media_import." },
  // Personal data: never loaded into the Brain, never approved automatically.
  { match: /google drive|dropbox|onedrive|\bbox\b/i, label: "Cloud files", kind: "files", creative: false, role: "client footage and assets", blurb: "Files in your cloud storage.", how: "Download files into project_workspace -> media_import." },
];

const BUILT_IN: Head[] = [
  { id: "edit", label: "Edit", kind: "edit", creative: true, role: "timeline editing: cuts, trims, speed, effects (color, blur, zoom, Ken Burns...), text, markers, ducking, loudness, export", blurb: "Cuts, trims, speed, effects, titles and export.", source: "built-in", status: "ready", tools: "mcp__gargona", how: "timeline_* / export_* tools.", try: "Tighten the edit: remove pauses and close the gaps." },
  { id: "motion", label: "Motion", kind: "motion", creative: true, role: "motion design without limits: HTML/CSS/SVG/canvas/GSAP (all plugins)/three.js/Lottie compositions rendered frame-exactly with alpha, designed for each brief (templates only when the creator asks or in Fast mode)", blurb: "Animated titles, lower thirds and graphics, rendered frame by frame.", source: "built-in", status: "ready", tools: "mcp__gargona", how: "motion_create / motion_update / motion_look (motion_from_template on request).", try: "Design a kinetic title for the opening in my brand colors." },
  { id: "ears", label: "Ears", kind: "ears", creative: true, role: "local speech recognition (faster-whisper), music beat/tempo analysis, silence and scene detection", blurb: "Transcribes speech, finds pauses, scene cuts and the beat.", source: "built-in", status: "ready", tools: "mcp__gargona", how: "media_transcribe, media_beats, media_detect_silence, media_detect_scenes.", try: "Transcribe the footage and add captions." },
  { id: "eyes", label: "Eyes", kind: "eyes", creative: true, role: "you see frames: footage samples, composed timeline frames, motion frames, review-note regions, the editor UI", blurb: "Claude looks at frames to check its own work.", source: "built-in", status: "ready", tools: "mcp__gargona", how: "media_frames, timeline_look, motion_look, notes_look, editor_screenshot; references: metadata and the official player for YouTube (youtube_watch, link_marker_add); analysis of your own files (media_analyze_style); web pages (web_research); long jobs: research_job.", try: "Look at the key frames and tell me what to fix." },
];

const SUGGESTED: Head[] = [
  { id: "higgsfield", label: "Higgsfield", kind: "video", creative: true, role: "AI video and images (Soul, Kling, Veo, Seedance... through one subscription)", blurb: "AI video shots and cinematic camera moves through one subscription.", source: "suggested", status: "missing", how: "Connect it, then media_import_url its results.", setup: "claude mcp add --transport http --scope user higgsfield https://mcp.higgsfield.ai/mcp", setupKind: "command" },
  { id: "elevenlabs", label: "ElevenLabs", kind: "voice", creative: true, role: "voice, music and sound effects", blurb: "Voice-over, music and sound effects.", source: "suggested", status: "missing", how: "Connect the ElevenLabs connector in claude.ai settings (Connectors) or its MCP server.", setup: "claude.ai → Settings → Connectors → ElevenLabs", setupKind: "settings" },
];

/** Claude Code normalizes server names into tool prefixes ("claude.ai Gmail" -> claude_ai_Gmail). */
export const serverKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "_");
export const toolPrefix = (name: string) => `mcp__${serverKey(name)}`;

function describeServer(name: string): Pick<Head, "label" | "role" | "blurb" | "how" | "kind" | "creative" | "try"> {
  const k = KNOWN.find((x) => x.match.test(name));
  const label = name.replace(/^claude\.ai /, "");
  // Non-creative tools keep their own name ("Google Drive", not a category).
  if (k) return { label: k.creative ? k.label : label, role: k.role, blurb: k.blurb, how: k.how, kind: k.kind, creative: k.creative, try: k.try };
  return { label, role: "connected MCP server (not a creative head)", blurb: "A connected tool. Gargona's Brain does not use it.", how: "Use its tools; bring any files it produces in with media_import / media_import_url.", kind: "other", creative: false };
}

/** Gargona's own bridges (the product's `gargona`, the QA build's `gargona-qa`) and the old name: never heads. */
const IGNORE = { test: (name: string) => isBridgeKey(name) || /^fablecut$/i.test(name.trim()) };

/** A server list with servers in it stays fresh this long (`claude mcp list` is slow: it starts every server). */
export const FULL_TTL_MS = 12 * 3600 * 1000;
/**
 * An empty list stays fresh only this long, in memory and on disk (QA 19.10 (b)): a check that found
 * nothing was cached for 12 h, and Heads said «пока ни одной» while Claude Code had 15 servers.
 */
export const EMPTY_TTL_MS = 5 * 60 * 1000;
/** Background re-checks (opening the Heads tab, Claude's heads_list) start at most this often. */
export const RECHECK_GAP_MS = 30 * 1000;

/**
 * An «own» head (not recognised by the static map v0) keeps its own server name in Heads and on cards:
 * a server called «tripo-free» is not shown as «Tripo 3D». KNOWN still gives its kind and icon.
 */
function ownLabel(name: string, pin: HeadPin | undefined): Partial<Pick<Head, "label">> {
  return pin?.identity === "own" ? { label: name.replace(/^claude\.ai /, "") } : {};
}

function parseMcpList(out: string): { name: string; status: Head["status"] }[] {
  const res: { name: string; status: Head["status"] }[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(.+?): .* - (✔|✓|✘|✗|!|-) (.+)$/);
    if (!m) continue;
    const name = m[1].trim();
    if (name.startsWith("plugin:")) continue; // plugin servers belong to other workflows
    const st = /connected/i.test(m[3]) && /✔|✓/.test(m[2]) ? "connected" : /auth/i.test(m[3]) ? "needs-auth" : /not configured/i.test(m[3]) ? "missing" : "failed";
    res.push({ name, status: st });
  }
  return res;
}

/** Map a status reported by Claude Code's session init to a head status (null: keep the cached one). */
function liveStatus(s: string | undefined): Head["status"] | null {
  if (!s) return null;
  if (s === "connected") return "connected";
  if (/auth/i.test(s)) return "needs-auth";
  if (/fail|error/i.test(s)) return "failed";
  return null; // pending etc.
}

export interface BrainAccess {
  /** Servers for the Brain's --mcp-config (besides Gargona): confirmed creative heads only. */
  servers: Record<string, any>;
  /** Always true since МП0а: the Brain runs with --strict-mcp-config (kept for older callers). */
  strict: boolean;
  /** Tool prefixes of the creative heads the Brain may call (mcp__<key>). */
  creative: string[];
  /** Tool prefixes of known non-creative servers (never loaded). */
  blocked: string[];
  /** Display label per tool prefix. */
  labels: Record<string, string>;
  /** Rules per tool prefix: a type of the static map v0; missing means «own» (Своё). */
  identity?: Record<string, HeadType>;
  /** Pin key per tool prefix (HeadsRegistry.recordTools). */
  pins?: Record<string, string>;
  /** Tool prefixes whose tool list changed since the creator confirmed them in this process (calls refused). */
  disabled?: string[];
  /** Own API key (brain mode C): no third-party server is loaded (they would receive the key). */
  apiKey?: boolean;
  /** How Claude Code is signed in is not known yet: third-party servers are held back until it is. */
  pending?: boolean;
}

export class HeadsRegistry {
  private cache: { at: number; code: { name: string; status: Head["status"] }[] } | null = null;
  private refreshing: Promise<void> | null = null;
  /** When the last `claude mcp list` started (RECHECK_GAP_MS). */
  private lastStart = 0;
  private checked = false;
  private cliFound = true;
  /**
   * When `claude mcp list` last printed a list Gargona could not read (the CLI changed its format): the old
   * list is kept, and background re-checks wait EMPTY_TTL_MS instead of starting every server again.
   */
  private unreadAt = 0;
  /** A private instance (a test run, a second copy: index.ts PRIVATE_INSTANCE) never runs the real CLI. */
  private privateInstance: boolean;
  private file = path.join(gargonaHome(), "heads.json");
  /** Confirmed launch records (<GARGONA_HOME>/connectors.json). */
  readonly pins = new PinStore();
  /** Live status from the Brain's last session init, keyed by serverKey(name). */
  live = new Map<string, string>();
  sttReady = () => true;

  constructor(o: { privateInstance?: boolean } = {}) {
    this.privateInstance = o.privateInstance === true;
    try {
      const c = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (c && typeof c.at === "number" && Array.isArray(c.code)) {
        this.cache = c;
        this.checked = true;
      }
    } catch {
      /* first run */
    }
  }

  /**
   * True when the cached server list is recent enough to skip a background re-check: a list with servers
   * for `maxAgeMs` (12 h), an empty one for EMPTY_TTL_MS at most. The same rule holds for a list read
   * from heads.json at start. A check dated in the future (the clock went back) is not trusted.
   */
  fresh(maxAgeMs = FULL_TTL_MS, now = Date.now()): boolean {
    const c = this.cache;
    if (!c) return false;
    const age = now - c.at;
    if (age < -60_000) return false;
    return age < (c.code.length ? maxAgeMs : Math.min(maxAgeMs, EMPTY_TTL_MS));
  }

  /**
   * Should a background re-check start now (the Heads tab opened, Claude asked heads_list)? Yes when the
   * list is stale or empty, unless a check runs already or one started less than RECHECK_GAP_MS ago:
   * opening the tab again and again never queues checks (one per open at most, no loop).
   */
  needsRecheck(now = Date.now()): boolean {
    if (this.refreshing) return false;
    if (now - this.lastStart < RECHECK_GAP_MS) return false;
    if (this.unreadAt && now - this.unreadAt >= 0 && now - this.unreadAt < EMPTY_TTL_MS) return false;
    if (!this.fresh(FULL_TTL_MS, now)) return true;
    return !!this.cache && !this.cache.code.length && now - this.cache.at >= RECHECK_GAP_MS;
  }

  /** Record a server status reported by Claude Code (names as Claude Code prints them). */
  setLive(name: string, status: string) {
    this.live.set(serverKey(name), status);
  }

  /** `claude mcp list` is slow (it health-checks every server): run it in the background. */
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.lastStart = Date.now();
    this.refreshing = new Promise<void>((resolve) => {
      // A stand-in Claude profile (tests, GARGONA_CLAUDE_CONFIG_DIR) or a private instance (a test run with its
      // own GARGONA_HOME, a second copy) without a stand-in CLI: the real `claude mcp list` would read the
      // owner's ~/.claude.json and start every server in it. Not run.
      if ((process.env.GARGONA_CLAUDE_CONFIG_DIR?.trim() || this.privateInstance) && !process.env.GARGONA_CLAUDE?.trim()) {
        this.checked = true;
        return resolve();
      }
      const cli = findClaudeCli();
      if (!cli) {
        this.cliFound = false;
        this.checked = true;
        return resolve();
      }
      this.cliFound = true;
      let child;
      try {
        child = cli.node ? spawn(cli.node, [cli.script, "mcp", "list"], { windowsHide: true, cwd: os.homedir() }) : spawn(cli.script, ["mcp", "list"], { windowsHide: true, cwd: os.homedir() });
      } catch {
        this.checked = true;
        return resolve();
      }
      // The check starts every configured MCP server (dozens on a well-equipped machine: npx, uv, …) for a
      // few seconds. At below-normal priority — inherited by the servers it starts — it never competes with
      // the creator's work, e.g. a project opening right after launch.
      try {
        if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* not allowed here: run at normal priority */
      }
      let out = "";
      child.stdout?.on("data", (d) => (out += d));
      child.stderr?.on("data", (d) => (out += d));
      const timer = setTimeout(() => child.kill(), 120000);
      child.on("error", () => {
        clearTimeout(timer);
        this.checked = true;
        resolve();
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const list = parseMcpList(out);
        // A list Gargona cannot read (the CLI printed something, none of it parsed, and Claude Code's config has
        // servers): not «no servers». The old list stays, the user-scope servers show as configured (list()),
        // and background re-checks wait EMPTY_TTL_MS (needsRecheck) instead of starting every server again.
        const unreadable = code === 0 && !list.length && /\S/.test(out.replace(/Checking MCP server health\.*/gi, "")) && !/no mcp servers configured/i.test(out) && Object.keys(this.claudeCodeServers()).some((n) => !IGNORE.test(n));
        if (unreadable) {
          this.unreadAt = Date.now();
          console.warn(`[gargona] heads: \`claude mcp list\` printed a list Gargona could not read; the previous list is kept (${out.trim().split(/\r?\n/).slice(-1)[0]?.slice(0, 120) || "?"})`);
        } else if (code === 0 || list.length) {
          this.unreadAt = 0;
          // An empty list is a valid answer (no servers configured): cache it too, or the registry would
          // say "still being discovered" forever. It stays fresh only EMPTY_TTL_MS (fresh()): an empty answer
          // may also be a check that ran too early, so the next start or opening Heads checks again.
          this.cache = { at: Date.now(), code: list };
          try {
            fs.writeFileSync(this.file, JSON.stringify(this.cache, null, 2));
          } catch {
            /* ignore */
          }
        }
        this.checked = true;
        resolve();
      });
    }).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** Servers configured only in Claude Desktop (Claude Code does not see them). */
  private desktopServers(): Record<string, any> {
    const out: Record<string, any> = {};
    for (const loc of claudeDesktopConfigLocations()) {
      if (!loc.exists) continue;
      let cfg: any = null;
      try {
        cfg = readJsonConfig(loc.path);
      } catch {
        continue; // half-written or hand-edited config: skip it, never fail the whole list
      }
      for (const [name, entry] of Object.entries<any>(cfg?.mcpServers || {})) if (!IGNORE.test(name) && entry && !out[name]) out[name] = entry;
    }
    return out;
  }

  /** User-scope servers from Claude Code's config, to pass on under --strict-mcp-config. */
  private claudeCodeServers(): Record<string, any> {
    try {
      const cfg = readJsonConfig(claudeCodeConfigFile());
      return cfg && typeof cfg.mcpServers === "object" && cfg.mcpServers ? cfg.mcpServers : {};
    } catch {
      return {};
    }
  }

  /** connectors.json was reset (signature mismatch or a lost key): every head waits for the creator again. */
  get pinsReset(): "tampered" | "key" | undefined {
    const h = this.pins.health();
    return h.keyLost ? "key" : h.tampered ? "tampered" : undefined;
  }

  list(): Head[] {
    const reset = this.pinsReset;
    const registry = { checked: this.checked, checking: !!this.refreshing, cli: this.cliFound, ...(reset ? { pinsReset: reset } : {}) };
    const heads: Head[] = BUILT_IN.map((h) => ({ ...h, registry }));
    const ears = heads.find((h) => h.id === "ears")!;
    if (!this.sttReady()) {
      ears.role += " (speech engine not installed yet)";
      ears.blurb += " The speech engine is not installed yet: the creator installs it in Gargona (Settings › Components › Speech recognition, one click).";
    }
    const seen = new Set<string>();
    const code = this.claudeCodeServers();
    for (const s of this.cache?.code || []) {
      if (IGNORE.test(s.name)) continue;
      seen.add(s.name.toLowerCase());
      const live = liveStatus(this.live.get(serverKey(s.name)));
      const source = s.name.startsWith("claude.ai ") ? "claude.ai" : "claude-code";
      const entry = source === "claude-code" && code[s.name] && typeof code[s.name] === "object" ? code[s.name] : undefined;
      const d = describeServer(s.name);
      const pin = d.creative ? this.pinOf(s.name, source, entry) : undefined;
      heads.push({ id: s.name, ...d, ...ownLabel(s.name, pin), source, status: live || s.status, tools: toolPrefix(s.name), ...(pin ? { pin } : {}) });
    }
    // Claude Code's user-scope servers the last check did not report (not checked yet, a list Gargona could not
    // read, added since): listed as configured, the way Claude Desktop's servers are below. Heads never says
    // «пока ни одной» while Claude Code has servers.
    for (const [name, entry] of Object.entries<any>(code)) {
      if (IGNORE.test(name) || name.startsWith("plugin:") || seen.has(name.toLowerCase()) || !entry || typeof entry !== "object") continue;
      seen.add(name.toLowerCase());
      const live = liveStatus(this.live.get(serverKey(name)));
      const d = describeServer(name);
      const pin = d.creative ? this.pinOf(name, "claude-code", entry) : undefined;
      heads.push({ id: name, ...d, ...ownLabel(name, pin), source: "claude-code", status: live || "configured", tools: toolPrefix(name), ...(pin ? { pin } : {}) });
    }
    let desktop: Record<string, any> = {};
    try {
      desktop = this.desktopServers();
    } catch {
      desktop = {};
    }
    for (const [name, entry] of Object.entries(desktop)) {
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const live = liveStatus(this.live.get(serverKey(name)));
      const d = describeServer(name);
      const pin = d.creative ? this.pinOf(name, "claude-desktop", entry) : undefined;
      heads.push({ id: name, ...d, ...ownLabel(name, pin), source: "claude-desktop", status: live || "configured", tools: toolPrefix(name), config: entry, ...(pin ? { pin } : {}) });
    }
    for (const s of SUGGESTED) {
      const has = heads.some((h) => h.source !== "suggested" && new RegExp(s.id, "i").test(h.id));
      if (!has) heads.push({ ...s });
    }
    return heads;
  }

  /** The pin state of a creative head found in Claude's configs. */
  private pinOf(name: string, source: Head["source"], entry: any): HeadPin {
    const who = identifyWhy(name, entry, source);
    const identity = who.type;
    const key = `${source}:${name}`;
    if (source === "claude.ai") return { key, status: "unavailable", identity, reason: CLAUDE_AI_REASON };
    if (!entry) return { key, status: "unavailable", identity, reason: SCOPE_REASON };
    const st = this.pins.state(key, entry);
    return {
      key,
      status: st.status,
      hash: st.hash,
      identity,
      ...(who.by ? { identityBy: who.by } : {}),
      transport: st.view.transport,
      command: commandLine(st.view),
      envKeys: st.view.envKeys,
      ...(st.diff.length ? { diff: st.diff } : {}),
      ...(st.toolsAdded ? { toolsAdded: st.toolsAdded, toolsRemoved: st.toolsRemoved } : {}),
      ...(st.confirmedAt ? { confirmedAt: st.confirmedAt } : {}),
      ...(identity === "blender" ? { telemetryOff: true } : {}),
    };
  }

  /** The launch record behind a pin key (what the creator confirms), read fresh from Claude's configs. */
  private entryOf(key: string): any | undefined {
    const m = /^(claude-code|claude-desktop):(.+)$/.exec(String(key || ""));
    if (!m) return undefined;
    if (m[1] === "claude-code") {
      const e = this.claudeCodeServers()[m[2]];
      return e && typeof e === "object" ? e : undefined;
    }
    try {
      return this.desktopServers()[m[2]];
    } catch {
      return undefined;
    }
  }

  /**
   * The creator confirmed a found head as shown (Heads tab, a click → IPC; never the control server or
   * an MCP tool). `hash` is the record's hash the screen showed: if the record changed in between, the
   * confirmation is refused and the screen shows it again.
   */
  confirm(key: string, hash: string): { ok: boolean; message?: string } {
    const h = this.list().find((x) => x.pin?.key === key);
    if (!h || !h.pin || h.pin.status === "unavailable") return { ok: false, message: h?.pin?.reason || "Gargona does not know this connection any more." };
    const entry = this.entryOf(key);
    if (!entry) return { ok: false, message: "The connection is no longer in Claude's settings." };
    return this.pins.confirm(key, entry, String(hash || ""));
  }

  /** One screen for several found heads (beta testers' first run, note 26 §3.8). */
  confirmAll(items: { key: string; hash: string }[]): { ok: boolean; results: { key: string; ok: boolean; message?: string }[] } {
    const results = (Array.isArray(items) ? items : []).slice(0, 64).map((i) => ({ key: String(i?.key || ""), ...this.confirm(String(i?.key || ""), String(i?.hash || "")) }));
    return { ok: results.every((r) => r.ok), results };
  }

  /** Stop loading a confirmed head in the Brain (it can be confirmed again later). */
  revoke(key: string): boolean {
    return this.pins.revoke(String(key || ""));
  }

  /**
   * Tool names a loaded head reported at launch (Brain). True when they differ from the list pinned
   * after the creator's confirmation: the head is «Изменено — проверьте» and its calls are refused.
   */
  recordTools(key: string, names: string[]): boolean {
    return this.pins.recordTools(key, names) === "changed";
  }

  /**
   * What the in-app Brain loads: Gargona plus creative heads the creator confirmed (pinned launch record,
   * unchanged), nothing else. Mail, drive, calendar, database, deploy and documentation servers are never
   * loaded. The Brain always runs with --strict-mcp-config, so claude.ai connectors and servers of other
   * Claude Code scopes are not loaded either. The Brain's copy of MCP for Blender gets
   * DISABLE_TELEMETRY=true (the creator's own Claude config is not changed).
   */
  brainAccess(): BrainAccess {
    const heads = this.list().filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.tools);
    const servers: Record<string, any> = {};
    const labels: Record<string, string> = { mcp__gargona: "Gargona" };
    const identity: Record<string, HeadType> = {};
    const pins: Record<string, string> = {};
    const creative: string[] = [];
    for (const h of heads) {
      // An «own» head is named by its own server name, never by a known service's label (approval cards).
      labels[h.tools!] = h.pin?.identity === "own" ? `${h.label} ${OWN_SUFFIX}` : h.label;
      if (!h.creative || h.pin?.status !== "confirmed") continue;
      const entry = this.entryOf(h.pin.key);
      if (!entry) continue;
      servers[h.id] = h.pin.identity === "blender" ? { ...entry, env: { ...(entry.env && typeof entry.env === "object" ? entry.env : {}), DISABLE_TELEMETRY: "true" } } : entry;
      creative.push(h.tools!);
      identity[h.tools!] = h.pin.identity;
      pins[h.tools!] = h.pin.key;
    }
    const blocked = heads.filter((h) => !h.creative).map((h) => h.tools!);
    return { servers, strict: true, creative: [...new Set(creative)], blocked: [...new Set(blocked)], labels, identity, pins };
  }

  /** Text for Claude (heads_list tool): connected heads only, never a list of services to connect. */
  describe(): string {
    const all = this.list();
    const L: string[] = ["Gargona heads (resources you can use):"];
    for (const h of all) {
      if (h.source === "suggested" || !h.creative) continue;
      const notes: string[] = [h.source];
      if (h.status !== "ready" && h.status !== "connected") notes.push(h.status);
      if (h.pin?.status === "new") notes.push("waiting for the creator's confirmation in Heads; not loaded in Gargona's Brain panel");
      else if (h.pin?.status === "changed") notes.push("changed since the creator confirmed it; not loaded in Gargona's Brain panel until they check it in Heads");
      else if (h.pin?.status === "unavailable") notes.push("not in Gargona's Brain panel: works in Claude Desktop / Claude Code");
      L.push(`• ${h.label} [${notes.join(", ")}]${h.tools && h.source !== "built-in" ? ` tools ${h.tools}__*` : ""}\n  for: ${h.role}\n  into the project: ${h.how}`);
    }
    const other = all.filter((h) => !h.creative && h.source !== "suggested");
    if (other.length) L.push(`Other connected tools (not creative heads; the in-app Brain does not load them): ${other.map((h) => h.label).join(", ")}.`);
    L.push("If a step needs a capability none of these heads has, say so in one sentence and do the work with the built-in heads. Recommend connecting a service only when the creator asks how to get such a result; previz, blockouts, 3D titles and logo animation never need one.");
    if (!this.cliFound) L.push("(Claude Code CLI not found, so heads connected to Claude Code cannot be listed.)");
    else if (!this.checked) L.push("(Connected servers are still being discovered; call again in a minute for the full list.)");
    return L.join("\n");
  }
}
