// The heads of the gorgon: every resource Claude can use from Gargona. Built-in heads live in the app;
// the rest are MCP servers the user already connected to Claude Code (incl. claude.ai connectors) or
// to Claude Desktop. The registry tells Claude what each head is for and how its output gets into
// the project, tells the creator (Heads tab) what each head makes, and decides which servers the
// in-app Brain loads: only Gargona itself and creative heads (images, video, voice, music, 3D, design).
// Mail, files, calendars, databases, deploy and doc servers stay out of the Brain.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeDesktopConfigLocations, findClaudeCli, readJsonConfig } from "./install";
import { gargonaHome } from "../shared/paths";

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
  /** Registry state, carried on built-in heads so the Heads tab knows whether discovery finished. */
  registry?: { checked: boolean; checking: boolean; cli: boolean };
}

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

const IGNORE = /^(gargona|fablecut)$/i;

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

/** Claude Code's own config (user-scope MCP servers). */
function claudeCodeConfigFile(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir && dir.trim() ? path.join(dir, ".claude.json") : path.join(os.homedir(), ".claude.json");
}

export interface BrainAccess {
  /** Servers for the Brain's --mcp-config (besides Gargona). */
  servers: Record<string, any>;
  /** True when --strict-mcp-config can be used (every creative head has a config Gargona can pass on). */
  strict: boolean;
  /** Tool prefixes of the creative heads the Brain may call (mcp__<key>). */
  creative: string[];
  /** Tool prefixes of known servers the Brain must not load (for --disallowedTools when not strict). */
  blocked: string[];
  /** Display label per tool prefix. */
  labels: Record<string, string>;
}

export class HeadsRegistry {
  private cache: { at: number; code: { name: string; status: Head["status"] }[] } | null = null;
  private refreshing: Promise<void> | null = null;
  private checked = false;
  private cliFound = true;
  private file = path.join(gargonaHome(), "heads.json");
  /** Live status from the Brain's last session init, keyed by serverKey(name). */
  live = new Map<string, string>();
  sttReady = () => true;

  constructor() {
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

  /** True when the cached server list is recent enough to skip a background re-check. */
  fresh(maxAgeMs = 12 * 3600 * 1000): boolean {
    return !!this.cache && Date.now() - this.cache.at < maxAgeMs;
  }

  /** Record a server status reported by Claude Code (names as Claude Code prints them). */
  setLive(name: string, status: string) {
    this.live.set(serverKey(name), status);
  }

  /** `claude mcp list` is slow (it health-checks every server): run it in the background. */
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = new Promise<void>((resolve) => {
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
        // An empty list is a valid answer (no servers configured): cache it too, or the registry would
        // say "still being discovered" forever and re-run the slow check on every launch.
        if (code === 0 || list.length) {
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

  list(): Head[] {
    const registry = { checked: this.checked, checking: !!this.refreshing, cli: this.cliFound };
    const heads: Head[] = BUILT_IN.map((h) => ({ ...h, registry }));
    const ears = heads.find((h) => h.id === "ears")!;
    if (!this.sttReady()) {
      ears.role += " (speech engine not installed yet)";
      ears.blurb += " The speech engine is not installed yet: the creator installs it in Gargona (Settings › Components › Speech recognition, one click).";
    }
    const seen = new Set<string>();
    for (const s of this.cache?.code || []) {
      if (IGNORE.test(s.name)) continue;
      seen.add(s.name.toLowerCase());
      const live = liveStatus(this.live.get(serverKey(s.name)));
      heads.push({ id: s.name, ...describeServer(s.name), source: s.name.startsWith("claude.ai ") ? "claude.ai" : "claude-code", status: live || s.status, tools: toolPrefix(s.name) });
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
      heads.push({ id: name, ...describeServer(name), source: "claude-desktop", status: live || "configured", tools: toolPrefix(name), config: entry });
    }
    for (const s of SUGGESTED) {
      const has = heads.some((h) => h.source !== "suggested" && new RegExp(s.id, "i").test(h.id));
      if (!has) heads.push({ ...s });
    }
    return heads;
  }

  /**
   * What the in-app Brain loads: Gargona plus creative heads, nothing else. Mail, drive, calendar,
   * database, deploy and documentation servers are never loaded, so they can neither cost tokens nor be
   * called. --strict-mcp-config is used when every creative head can be passed on through the Brain's
   * own config; claude.ai connectors (e.g. ElevenLabs) only load without it, and then every other known
   * server is excluded with --disallowedTools.
   */
  brainAccess(): BrainAccess {
    const heads = this.list().filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.tools);
    const creative = heads.filter((h) => h.creative && h.status !== "missing");
    const servers: Record<string, any> = {};
    const labels: Record<string, string> = { mcp__gargona: "Gargona" };
    let strict = true;
    const code = this.claudeCodeServers();
    for (const h of creative) {
      labels[h.tools!] = h.label;
      if (h.source === "claude-desktop" && h.config) servers[h.id] = h.config;
      else if (h.source === "claude.ai") strict = false;
      else if (h.source === "claude-code") {
        const entry = code[h.id];
        if (entry && typeof entry === "object") servers[h.id] = entry;
        else strict = false; // project/local/plugin scope: let Claude Code load it itself
      }
    }
    for (const h of heads) if (!labels[h.tools!]) labels[h.tools!] = h.label;
    const blocked = heads.filter((h) => !h.creative && h.source !== "claude-desktop").map((h) => h.tools!);
    return { servers, strict, creative: [...new Set(creative.map((h) => h.tools!))], blocked: [...new Set(blocked)], labels };
  }

  /** Text for Claude (heads_list tool). */
  describe(): string {
    const all = this.list();
    const L: string[] = ["Gargona heads (resources you can use):"];
    for (const h of all) {
      if (h.source === "suggested" || !h.creative) continue;
      L.push(`• ${h.label} [${h.source}${h.status !== "ready" && h.status !== "connected" ? `, ${h.status}` : ""}]${h.tools && h.source !== "built-in" ? ` tools ${h.tools}__*` : ""}\n  for: ${h.role}\n  into the project: ${h.how}`);
    }
    const other = all.filter((h) => !h.creative && h.source !== "suggested");
    if (other.length) L.push(`Other connected tools (not creative heads; the in-app Brain does not load them): ${other.map((h) => h.label).join(", ")}.`);
    const missing = all.filter((h) => h.source === "suggested");
    if (missing.length) L.push(`Not connected (mention only when the creator asks how to get this kind of result): ${missing.map((h) => `${h.label} — ${h.setup}`).join("; ")}`);
    if (!this.cliFound) L.push("(Claude Code CLI not found, so heads connected to Claude Code cannot be listed.)");
    else if (!this.checked) L.push("(Connected servers are still being discovered; call again in a minute for the full list.)");
    return L.join("\n");
  }
}
