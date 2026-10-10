// The heads of the gorgon: every resource Claude can use from Gargona. Built-in heads live in the app;
// the rest are MCP servers the user already connected to Claude Code (incl. claude.ai connectors) or
// to Claude Desktop. The registry tells Claude what each head is for and how its output gets into
// the project, and gives the in-app Brain the list of servers it may call.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeDesktopConfigLocations, findClaudeCli, readJsonConfig } from "./install";
import { gargonaHome } from "../shared/paths";

export interface Head {
  id: string;
  label: string;
  role: string;
  source: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested";
  status: "ready" | "connected" | "needs-auth" | "failed" | "configured" | "missing";
  /** Prefix of the server's tools for --allowedTools (mcp__<name>). */
  tools?: string;
  how: string;
  /** Desktop-only servers are passed to the Brain through its own --mcp-config. */
  config?: any;
  setup?: string;
}

interface Known {
  match: RegExp;
  label: string;
  role: string;
  how: string;
}

/** What known heads are for. Order matters: first match wins. */
const KNOWN: Known[] = [
  { match: /chatgpt[-_ ]?image|gpt[-_ ]?image|image[-_ ]bridge/i, label: "GPT Image (ChatGPT subscription)", role: "images: stills, key art, thumbnails, storyboard frames, style frames, edits of a reference photo", how: "generate_image / edit_image -> poll get_job -> get_result returns a local file -> media_import (paths must be inside the bridge's allowed folders; use project_workspace when allowed)." },
  { match: /elevenlabs/i, label: "ElevenLabs", role: "voice-over (TTS, voice design, cloning), music, sound effects, dubbing, transcription", how: "Generate -> the result is a file path or URL -> media_import or media_import_url, then place it (voice on a Voice track, music on a ducked Music track)." },
  { match: /higgsfield/i, label: "Higgsfield", role: "AI video (image-to-video, text-to-video, cinematic camera moves), AI images", how: "Generate -> result URL -> media_import_url -> place on the storyboard shot (storyboard_update_shot mediaId)." },
  { match: /tripo/i, label: "Tripo 3D", role: "3D models from text or images (GLB), texturing, rigging, animation", how: "Generate -> download GLB into project_workspace -> motion_from_template three-orbit (params.model = path) for a product shot, or send to Blender for a full render." },
  { match: /blender/i, label: "Blender", role: "3D scenes, product renders, camera animation, simulations", how: "Build the scene with Python, render a PNG sequence or MP4 into project_workspace -> media_import (PNG with alpha also works as an overlay)." },
  { match: /fl[-_ ]?studio/i, label: "FL Studio", role: "music composition and mixing in the user's DAW", how: "Compose, export WAV from FL Studio into project_workspace -> media_import -> media_beats to cut on the beat." },
  { match: /comfy/i, label: "ComfyUI", role: "local image/video generation workflows", how: "Run a workflow, save outputs into project_workspace -> media_import." },
  { match: /runway|kling|luma|pika|veo|sora|minimax|hailuo|wan\b/i, label: "AI video", role: "AI video generation", how: "Generate -> result URL or file -> media_import_url / media_import." },
  { match: /suno|udio|stable[-_ ]?audio/i, label: "AI music", role: "music generation", how: "Generate -> URL -> media_import_url, then media_beats." },
  { match: /figma|canva/i, label: "Design tool", role: "brand assets, layouts, exports", how: "Export PNG/SVG into project_workspace -> media_import or use in motion_create." },
  { match: /godot/i, label: "Godot", role: "game engine (capture gameplay footage, real-time scenes)", how: "Run/record a scene to video in project_workspace -> media_import." },
  { match: /google drive|dropbox|onedrive|box/i, label: "Cloud files", role: "client footage and assets", how: "Download files into project_workspace -> media_import." },
];

const BUILT_IN: Head[] = [
  { id: "edit", label: "Edit", role: "timeline editing: cuts, trims, speed, effects (color, blur, zoom, Ken Burns...), text, markers, ducking, loudness, export", source: "built-in", status: "ready", tools: "mcp__gargona", how: "timeline_* / export_* tools." },
  { id: "motion", label: "Motion", role: "motion design without limits: HTML/CSS/SVG/canvas/GSAP (all plugins)/three.js/Lottie compositions rendered frame-exactly with alpha; 11 templates", source: "built-in", status: "ready", tools: "mcp__gargona", how: "motion_create / motion_from_template / motion_update / motion_look." },
  { id: "ears", label: "Ears", role: "local speech recognition (faster-whisper), music beat/tempo analysis, silence and scene detection", source: "built-in", status: "ready", tools: "mcp__gargona", how: "media_transcribe, media_beats, media_detect_silence, media_detect_scenes." },
  { id: "eyes", label: "Eyes", role: "you see frames: footage samples, composed timeline frames, motion frames, review-note regions, the editor UI", source: "built-in", status: "ready", tools: "mcp__gargona", how: "media_frames, timeline_look, motion_look, notes_look, editor_screenshot." },
];

const SUGGESTED: Head[] = [
  { id: "higgsfield", label: "Higgsfield", role: "AI video and images (Soul, Kling, Veo, Seedance... through one subscription)", source: "suggested", status: "missing", how: "Connect it, then media_import_url its results.", setup: "claude mcp add --transport http --scope user higgsfield https://mcp.higgsfield.ai/mcp" },
  { id: "elevenlabs", label: "ElevenLabs", role: "voice, music and sound effects", source: "suggested", status: "missing", how: "Connect the ElevenLabs connector in claude.ai settings (Connectors) or its MCP server.", setup: "claude.ai -> Settings -> Connectors -> ElevenLabs" },
];

/** Claude Code normalizes server names into tool prefixes. */
export const toolPrefix = (name: string) => `mcp__${name.replace(/[^A-Za-z0-9_-]/g, "_")}`;

function describe(name: string): Pick<Head, "label" | "role" | "how"> {
  const k = KNOWN.find((x) => x.match.test(name));
  return k ? { label: k.label, role: k.role, how: k.how } : { label: name.replace(/^claude\.ai /, ""), role: "connected MCP server", how: "Use its tools; bring any files it produces in with media_import / media_import_url." };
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

export class HeadsRegistry {
  private cache: { at: number; code: { name: string; status: Head["status"] }[] } | null = null;
  private refreshing: Promise<void> | null = null;
  private file = path.join(gargonaHome(), "heads.json");
  /** Live status from the Brain's last session init (name -> status). */
  live = new Map<string, string>();
  sttReady = () => true;

  constructor() {
    try {
      this.cache = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      /* first run */
    }
  }

  /** True when the cached server list is recent enough to skip a background re-check. */
  fresh(maxAgeMs = 12 * 3600 * 1000): boolean {
    return !!this.cache && Date.now() - this.cache.at < maxAgeMs;
  }

  /** `claude mcp list` is slow (it health-checks every server): run it in the background. */
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = new Promise<void>((resolve) => {
      const cli = findClaudeCli();
      if (!cli) return resolve();
      const child = cli.node ? spawn(cli.node, [cli.script, "mcp", "list"], { windowsHide: true, cwd: os.homedir() }) : spawn(cli.script, ["mcp", "list"], { windowsHide: true, cwd: os.homedir() });
      let out = "";
      child.stdout?.on("data", (d) => (out += d));
      child.stderr?.on("data", (d) => (out += d));
      const timer = setTimeout(() => child.kill(), 120000);
      child.on("error", () => resolve());
      child.on("close", () => {
        clearTimeout(timer);
        const code = parseMcpList(out);
        if (code.length) {
          this.cache = { at: Date.now(), code };
          try {
            fs.writeFileSync(this.file, JSON.stringify(this.cache, null, 2));
          } catch {
            /* ignore */
          }
        }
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
      const cfg = readJsonConfig(loc.path);
      for (const [name, entry] of Object.entries<any>(cfg?.mcpServers || {})) if (!IGNORE.test(name) && entry && !out[name]) out[name] = entry;
    }
    return out;
  }

  list(): Head[] {
    const heads: Head[] = BUILT_IN.map((h) => ({ ...h }));
    const ears = heads.find((h) => h.id === "ears")!;
    if (!this.sttReady()) ears.role += " (speech model not installed: run the installer)";
    const seen = new Set<string>();
    for (const s of this.cache?.code || []) {
      if (IGNORE.test(s.name)) continue;
      seen.add(s.name.toLowerCase());
      const live = this.live.get(s.name.replace(/[^A-Za-z0-9_-]/g, "_"));
      heads.push({ id: s.name, ...describe(s.name), source: s.name.startsWith("claude.ai ") ? "claude.ai" : "claude-code", status: live === "connected" ? "connected" : s.status, tools: toolPrefix(s.name) });
    }
    for (const [name, entry] of Object.entries(this.desktopServers())) {
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      heads.push({ id: name, ...describe(name), source: "claude-desktop", status: "configured", tools: toolPrefix(name), config: entry });
    }
    for (const s of SUGGESTED) {
      const has = heads.some((h) => h.source !== "suggested" && new RegExp(s.id, "i").test(h.id));
      if (!has) heads.push({ ...s });
    }
    return heads;
  }

  /** For the Brain: extra MCP servers (Desktop-only) and the tool prefixes it may call. */
  brainAccess(): { servers: Record<string, any>; allowed: string[] } {
    const heads = this.list();
    const servers: Record<string, any> = {};
    for (const h of heads) if (h.source === "claude-desktop" && h.config) servers[h.id] = h.config;
    const allowed = [...new Set(heads.filter((h) => h.tools && h.status !== "missing").map((h) => h.tools!))];
    return { servers, allowed };
  }

  /** Text for Claude (heads_list tool). */
  describe(): string {
    const L: string[] = ["Gargona heads (resources you can use):"];
    for (const h of this.list()) {
      if (h.source === "suggested") continue;
      L.push(`• ${h.label} [${h.source}${h.status !== "ready" && h.status !== "connected" ? `, ${h.status}` : ""}]${h.tools && h.source !== "built-in" ? ` tools ${h.tools}__*` : ""}\n  for: ${h.role}\n  into the project: ${h.how}`);
    }
    const missing = this.list().filter((h) => h.source === "suggested");
    if (missing.length) L.push(`Not connected (suggest to the user if useful): ${missing.map((h) => `${h.label} — ${h.setup}`).join("; ")}`);
    if (!this.cache) L.push("(Connected servers are still being discovered; call again in a minute for the full list.)");
    return L.join("\n");
  }
}
