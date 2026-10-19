#!/usr/bin/env node
// Gargona MCP bridge: Claude Desktop (or Claude Code) launches this over stdio. It connects to the
// running Gargona editor (starting it if needed) and exposes the editor's nervous system as tools.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { EFFECT_CATALOG, EXPORT_PRESETS } from "../shared/types";
import { bridgeFilePath } from "../shared/paths";
import { registerFastTools, registerStudioTools } from "./studio-tools";
import { registerResearchTools } from "./research-tools";
import { registerCloudTools } from "./cloud-tools";
import { registerConnectorsTools } from "./connectors-tools";
import { registerGraphTools } from "./graph-tools";

const appRoot = path.resolve(__dirname, "..", "..", "..");
const clientId = crypto.randomBytes(6).toString("hex");
const clientName = process.env.GARGONA_CLIENT_NAME || "MCP client";
const bridgeFile = bridgeFilePath();

interface Bridge {
  port: number;
  token: string;
  pid: number;
  startedAt: number;
  appRoot?: string;
  launch?: { cmd: string; args: string[] };
}

function readBridge(): Bridge | null {
  try {
    const b = JSON.parse(fs.readFileSync(bridgeFile, "utf8"));
    return b && typeof b.port === "number" && typeof b.token === "string" ? b : null;
  } catch {
    return null;
  }
}

class ConnectError extends Error {}

/** Minimal JSON request over loopback with no client-side timeout (long commands are legitimate). */
function request(port: number, method: "GET" | "POST", urlPath: string, body?: any, headers: Record<string, string> = {}, timeoutMs = 0): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body), "utf8");
    let connected = false;
    const req = http.request(
      { host: "127.0.0.1", port, method, path: urlPath, headers: { ...headers, ...(data ? { "Content-Type": "application/json", "Content-Length": String(data.length) } : {}) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d: Buffer) => chunks.push(d));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode || 0, json: text ? JSON.parse(text) : null });
          } catch {
            reject(new Error(`bad response from editor (HTTP ${res.statusCode}): ${text.slice(0, 200)}`));
          }
        });
        res.on("error", reject);
      },
    );
    req.on("socket", (sock) => {
      // Reused keep-alive sockets are already connected; new ones signal it once.
      if (!sock.connecting) connected = true;
      else sock.once("connect", () => (connected = true));
    });
    req.on("error", (e: any) => reject(connected ? e : new ConnectError(e?.message || String(e))));
    if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
    if (data) req.write(data);
    req.end();
  });
}

async function healthy(b: Bridge): Promise<boolean> {
  try {
    const r = await request(b.port, "GET", "/health", undefined, {}, 1500);
    return r.status === 200 && r.json?.ok === true && (!b.pid || r.json.pid === b.pid);
  } catch {
    return false;
  }
}

const samePath = (a?: string, b?: string) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/**
 * A packaged Gargona runs this bridge in its own Gargona.exe (ELECTRON_RUN_AS_NODE=1) from
 * resources/app.asar: the editor is that same exe started normally. A dev checkout uses the electron
 * package from node_modules.
 */
function packagedExe(): string | null {
  if (!process.versions.electron) return null;
  const res = (process as any).resourcesPath as string | undefined;
  const inAsar = /^app\.asar$/i.test(path.basename(appRoot));
  if (!inAsar && !(res && samePath(appRoot, path.join(res, "app")))) return null;
  return process.execPath;
}

function launchCommand(prev: Bridge | null): { cmd: string; args: string[] } {
  // Only reuse a recorded launch command if it belongs to this checkout (or this packaged build).
  if (prev?.launch && fs.existsSync(prev.launch.cmd) && (!prev.appRoot || samePath(prev.appRoot, appRoot))) return prev.launch;
  const exe = packagedExe();
  if (exe) return { cmd: exe, args: [] };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const electron = require("electron") as unknown as string;
  return { cmd: electron, args: [appRoot] };
}

let launching: Promise<Bridge> | null = null;
async function ensureApp(): Promise<Bridge> {
  const b = readBridge();
  if (b && (await healthy(b))) return b;
  if (!launching) {
    launching = (async () => {
      const { cmd, args } = launchCommand(b);
      const t0 = Date.now();
      let spawnErr: Error | null = null;
      try {
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: false, env });
        child.on("error", (e) => (spawnErr = e));
        child.unref();
      } catch (e: any) {
        spawnErr = e;
      }
      for (let i = 0; i < 90; i++) {
        if (spawnErr) throw new Error(`Could not start Gargona (${cmd}): ${(spawnErr as Error).message}`);
        await new Promise((r) => setTimeout(r, 500));
        const nb = readBridge();
        // A second launch exits at once (single-instance lock) and the first instance keeps serving.
        if (nb && (await healthy(nb)) && (nb.startedAt >= t0 - 1000 || !b || nb.pid !== b.pid)) return nb;
      }
      throw new Error("Gargona did not start within 45 s. Start it from the desktop shortcut and retry.");
    })().finally(() => (launching = null));
  }
  return launching;
}

/**
 * Tool groups that exist only when the editor offers their commands (its session.hello lists them):
 * the «Быстрый» run (engine fast.*, E10.1), the «Облако» head (cloud.*, E6.2) and the Спира (spira.*,
 * sprint 5a: graph_*). They are registered on the first hello that lists the command (MCP clients get
 * notifications/tools/list_changed), so Claude never sees tools this editor cannot run.
 * GARGONA_FAST_TOOLS / GARGONA_CLOUD_TOOLS / GARGONA_SPIRA_TOOLS: "1" registers at start, "0" never. The editor registers cloud.* (main/index.ts registerCloudHead → cloud.ts) only in a
 * build with a gateway, so a build without one never lists cloud_*. `done` means «registered already».
 */
const gatedGroups: { command: string; env: string; register: () => void; done: boolean }[] = [];
function enableGroups(commands?: unknown) {
  const list = Array.isArray(commands) ? commands : [];
  for (const g of gatedGroups) {
    if (g.done) continue;
    const env = (process.env[g.env] || "").trim();
    if (env === "0") continue;
    if (env !== "1" && !list.includes(g.command)) continue;
    g.done = true;
    try {
      g.register();
    } catch (e: any) {
      process.stderr.write(`gargona mcp: could not register ${g.command} tools: ${e?.message || e}\n`);
    }
  }
}

let helloSent = false;
async function rpc(method: string, params: any = {}, retry = true): Promise<any> {
  const b = await ensureApp();
  if (!helloSent) {
    helloSent = true;
    await post(b, "session.hello", {})
      .then((r) => enableGroups(r?.commands))
      .catch(() => (helloSent = false));
  }
  try {
    return await post(b, method, params);
  } catch (e: any) {
    // Retry only when the request never reached the editor (it was restarted); never re-run a command
    // that may already be executing.
    if (retry && e instanceof ConnectError) {
      helloSent = false;
      return rpc(method, params, false);
    }
    throw e;
  }
}

async function post(b: Bridge, method: string, params: any): Promise<any> {
  const r = await request(b.port, "POST", "/rpc", { method, params, clientId, client: clientName }, { Authorization: `Bearer ${b.token}` });
  if (r.status === 401) throw new ConnectError("editor token changed");
  if (r.json?.error) throw new Error(r.json.error);
  return r.json?.result;
}

// ---------- helpers for tool results ----------
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const text = (s: any): { content: Content[] } => ({ content: [{ type: "text", text: typeof s === "string" ? s : JSON.stringify(s, null, 2) }] });
const image = (p: string, caption: string): Content[] => [
  { type: "image", data: fs.readFileSync(p).toString("base64"), mimeType: /\.png$/i.test(p) ? "image/png" : "image/jpeg" },
  { type: "text", text: caption },
];
const fail = (e: any) => ({ content: [{ type: "text" as const, text: `Error: ${e?.message || e}` }], isError: true });

const server = new McpServer(
  { name: "gargona", version: "0.3.0" },
  {
    instructions: [
      "You are connected to Gargona, a creative studio (video editor + motion design + generation hub) whose brain is you. Every tool here acts on the open project and the creator sees changes live.",
      "Gargona is a gorgon with many heads, each a resource: EDIT (timeline), MOTION (HTML/GSAP/three.js compositions rendered frame-exactly with alpha), EARS (local transcription), EYES (frame rendering for you to see), plus connected MCP heads such as the GPT image bridge, ElevenLabs, Tripo 3D, Blender, Higgsfield. heads_list shows what is connected and how to bring results in (media_import / media_import_url).",
      "Start with editor_status (media, tracks, clip ids, storyboard, open review notes). For craft guidance call gargona_guide once per task (director, motion-design, editing-craft, sound, references).",
      "Choose the approach that fits the brief. From scratch you can plan with storyboard_set (brief + shots), fill shots with media from the heads, lay them out with storyboard_assemble and refine. Existing footage: media_transcribe, timeline_transcript, cut by content, timeline_auto_cut_silence, captions_generate, music with media_beats / montage_beat_sync.",
      "Speech in Uzbek: always media_transcribe with language 'uz' (dedicated Uzbek model). Auto-detection reports Uzbek as az/tr/kk/tk/hy.",
      "Motion design has no limits: motion_create writes any HTML/CSS/SVG/canvas/WebGL animation designed for this brief; motion_look shows frames; motion_update edits code or params. Templates (motion_templates, motion_from_template) only when the creator asks for one or the project is in Fast mode.",
      "3D: previz and blockouts you build yourself (three.js in motion_create, or primitives in Blender). Tripo, asset libraries and 3D generation are for final shots and only when they clearly help; they may spend the creator's money or credits.",
      "Спира — это workflow, узел — node. A Спира (Spira; workflow, воркфлоу, рецепт) is a saved plan of a job made of Узлы (nodes, ноды): when the creator says workflow, нода or рецепт, or wants a job repeated on new material, use the graph_* tools: graph_list / graph_get, graph_catalog to build, graph_create / graph_save_recipe, graph_estimate before every run (tell the creator the price), graph_run or graph_step, graph_status, graph_cancel, graph_resume. Every paid step asks the creator in Gargona's window once; never ask again in chat; nothing is spent above the run's reserve.",
      "The creator gives feedback as review notes pinned to frames: notes_list(open) -> notes_look -> fix -> notes_resolve with a reply.",
      "Always verify visually with timeline_look / motion_look before saying something is done. Everything is undoable (history_undo). When the editor has no command for something, tools_ffmpeg runs FFmpeg directly. Save generated files under project_workspace.",
      "Long work (transcription, renders, big downloads) keeps running in Gargona: a call that takes longer than about 45 s answers with a job id instead of its result; then call job_result with that id (repeat while it says still running). Never repeat the original call: it would do the work twice.",
    ].join("\n"),
  },
);

// ---------- long calls ----------
// Clients built on the MCP SDK give up on a request after 60 s by default (Claude Desktop does), while
// transcription, renders and downloads can take minutes. Two safety nets:
//  1. progress: when the client sends a progressToken, a notifications/progress goes out every few
//     seconds while the call runs (clients that reset their timeout on progress then wait);
//  2. detach: a call still running after DETACH seconds answers with a job id; the work continues in
//     the editor and job_result returns its result later. Clients known to wait for long tool calls
//     (Claude Code, the in-app Brain) get 10 minutes before detaching.
const envSeconds = (name: string, d: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return d;
  const v = Number(raw);
  return isFinite(v) && v >= 0 ? v : d;
};
const PROGRESS_MS = envSeconds("GARGONA_MCP_PROGRESS_SEC", 10) * 1000;
const JOB_WAIT_MAX_SEC = 40;
const JOB_KEEP_MS = 30 * 60 * 1000;
const DETACHED = Symbol("detached");

function detachMs(): number {
  const env = process.env.GARGONA_MCP_DETACH_SEC;
  if (env !== undefined && env.trim() !== "") return envSeconds("GARGONA_MCP_DETACH_SEC", 45) * 1000;
  let peer = "";
  try {
    peer = server.server.getClientVersion()?.name || "";
  } catch {
    /* not initialized */
  }
  if (/claude-code/i.test(peer) || /^(claude code|gargona brain)$/i.test(clientName)) return 10 * 60 * 1000;
  return 45_000;
}

interface PendingJob {
  id: string;
  tool: string;
  startedAt: number;
  done: boolean;
  finishedAt?: number;
  result?: any;
  promise: Promise<any>;
}
const pendingJobs = new Map<string, PendingJob>();

function detachJob(tool: string, work: Promise<any>, startedAt: number): PendingJob {
  for (const [k, j] of pendingJobs) if (j.done && Date.now() - (j.finishedAt || 0) > JOB_KEEP_MS) pendingJobs.delete(k);
  const job: PendingJob = { id: `job-${crypto.randomBytes(4).toString("hex")}`, tool, startedAt, done: false, promise: work };
  work.then((r) => {
    job.done = true;
    job.result = r;
    job.finishedAt = Date.now();
  });
  pendingJobs.set(job.id, job);
  return job;
}

const wait = (ms: number) =>
  new Promise<typeof DETACHED>((resolve) => {
    const t = setTimeout(() => resolve(DETACHED), ms);
    t.unref?.();
  });
const secs = (from: number) => Math.round((Date.now() - from) / 1000);

/** Send notifications/progress while a call runs, when the client asked for progress. */
function progressTicker(extra: any, label: string, startedAt: number): () => void {
  const token = extra?._meta?.progressToken;
  if (token === undefined || token === null || !PROGRESS_MS || typeof extra?.sendNotification !== "function") return () => {};
  let n = 0;
  const timer = setInterval(() => {
    n++;
    extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: n, message: `${label}: working in Gargona (${secs(startedAt)} s)` } }).catch(() => {});
  }, PROGRESS_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * A Спира head step's bridge (src/main/brain.ts headTask, sprint 5a): GARGONA_TOOLS_ONLY names the only tools
 * this bridge offers (comma-separated; job_result always comes along for a call that detaches), and
 * GARGONA_IMPORT_HEAD names the connected head whose files media_import brings in: their passport names it
 * (the engine's connector facts). Unset in every other client: all tools, no head.
 */
const TOOLS_ONLY: Set<string> | null = (() => {
  const raw = (process.env.GARGONA_TOOLS_ONLY || "").trim();
  if (!raw) return null;
  const s = new Set(
    raw
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );
  s.add("job_result");
  return s;
})();
// a head's server name as head-node.ts HEAD_NAME allows it (letters, digits and _ . : @ -, up to 120)
const IMPORT_HEAD = (process.env.GARGONA_IMPORT_HEAD || "").trim().replace(/[^A-Za-z0-9_.:@-]/g, "").slice(0, 120);

const T = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: (a: any) => Promise<any>) => {
  if (TOOLS_ONLY && !TOOLS_ONLY.has(name)) return undefined;
  return server.registerTool(name, { description, inputSchema: shape }, async (args: any, extra: any) => {
    const startedAt = Date.now();
    // Errors become isError results; the promise itself never rejects (it may outlive this request).
    const work = (async () => {
      try {
        return await handler(args);
      } catch (e) {
        return fail(e);
      }
    })();
    const stop = progressTicker(extra, name, startedAt);
    try {
      const limit = name === "job_result" ? 0 : detachMs();
      if (!limit) return await work;
      const r = await Promise.race([work, wait(limit)]);
      if (r !== DETACHED) return r;
      const job = detachJob(name, work, startedAt);
      return text(`${name} is still running in Gargona after ${secs(startedAt)} s (it keeps going, nothing is lost). Job id: ${job.id}. Call job_result with {"jobId": "${job.id}"} to wait for its result. Do not call ${name} again for the same work: it would run twice.`);
    } finally {
      stop();
    }
  });
};

T(
  "job_result",
  `Result of a long Gargona call that answered with a job id (calls running longer than about 45 s detach so the client does not time out). Waits up to waitSec (default and max ${JOB_WAIT_MAX_SEC}) for the job; call again while it says still running.`,
  { jobId: z.string(), waitSec: z.number().min(0).max(JOB_WAIT_MAX_SEC).optional() },
  async (a) => {
    const job = pendingJobs.get(String(a.jobId));
    if (!job) throw new Error(`Unknown job ${a.jobId}. Jobs live only while this connection to Gargona is open; check editor_status or editor_recent_activity to see whether the work finished.`);
    if (!job.done) await Promise.race([job.promise, wait(Math.min(JOB_WAIT_MAX_SEC, Math.max(0, Number(a.waitSec ?? JOB_WAIT_MAX_SEC))) * 1000)]);
    if (!job.done) return text(`${job.tool} is still running (${secs(job.startedAt)} s so far). Call job_result again with {"jobId": "${job.id}"}.`);
    return job.result;
  },
);

// How composite cuts (auto-cut silence, remove words) ripple the program; see Engine.applyCuts.
const RIPPLE_MODEL = "Cuts remove the time from the whole program so everything stays in sync: the speech and every unlocked picture track are cut and rippled (B-roll, overlays, titles, captions follow the speech); other audio (music, voice-over, sound effects) is never chopped mid-sound, it moves with the cut and ends earlier; markers and review notes move along; locked tracks are left alone. The result lists rippled tracks, beds (audio kept whole) and untouched tracks. rippleTracks='speech' cuts only the speech tracks.";

// ---------- status / project ----------
T("editor_status", "Compact summary of the open Gargona project: media (ids, durations), tracks, clips (ids, times, effects), playhead, selection, export jobs. Call this first and after large edits.", {}, async () => text(await rpc("project.summary")));
T("editor_screenshot", "SEE the editor window itself (UI screenshot: media bin, viewer, timeline, inspector). Use when the user refers to what they see on screen.", { maxWidth: z.number().int().optional() }, async (a) => {
  const r = await rpc("editor.screenshot", a);
  return { content: [{ type: "image", data: fs.readFileSync(r.path).toString("base64"), mimeType: "image/png" }, { type: "text", text: `editor window ${r.width}x${r.height}` }] };
});
T("editor_focus", "Bring the Gargona window to the front.", {}, async () => text(await rpc("editor.focus")));
T("editor_recent_activity", "Recent actions performed in the editor by the user or by Claude (for coordination).", { limit: z.number().int().min(1).max(200).optional() }, async (a) => text(await rpc("editor.activity", a)));
T("project_get", "Full project document as JSON (verbose; prefer editor_status).", {}, async () => text(await rpc("project.get")));
T("project_new", "Create a new empty project.", { name: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional(), fps: z.number().optional() }, async (a) => text(await rpc("project.new", a)));
T("project_settings", "Change project name, resolution or fps, and the spoken language of the footage used for transcription (speechLanguage: 'uz', 'ru', 'en', or '' for auto-detect). Width and height are rounded to even numbers (H.264 needs them); the result says so when it adjusts them.", { name: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional(), fps: z.number().optional(), speechLanguage: z.string().optional() }, async (a) => text(await rpc("project.settings", a)));
T("project_open", "Open a .gargona project file.", { path: z.string() }, async (a) => text(await rpc("project.open", a)));
T("project_save", "Save the project (to its current path, or to `path`).", { path: z.string().optional() }, async (a) => text(await rpc("project.save", a)));
T("project_duplicate", "Copy the open project (with its generated assets) into the creator's library under a new name and open the copy; the original stays as it was. Use it before risky experiments when the creator wants to keep the current cut.", { name: z.string().optional().describe("Default: the current name + 2") }, async (a) => {
  const r = await rpc("project.duplicate", a);
  return text({ name: r.name, path: r.path, id: r.id, duplicatedFrom: r.duplicatedFrom, copiedFiles: r.copiedFiles, sharedFiles: r.sharedFiles });
});

// ---------- media ----------
T("media_import", "Import media files into the project: video, audio, still images (png/jpg/webp...; placed as stills of any length) and .html motion compositions. Returns media ids, durations and stream info, plus any files that could not be imported.", { paths: z.array(z.string()).min(1).describe("Absolute file paths") }, async (a) => text(await rpc("media.import", { ...a, report: true, ...(IMPORT_HEAD ? { connector: { head: IMPORT_HEAD } } : {}) })));
T("media_detect_silence", "Detect silent ranges in a media file's audio (source-time seconds).", { mediaId: z.string(), noiseDb: z.number().optional().describe("Threshold, default -30"), minDuration: z.number().optional().describe("Minimum silence length in seconds, default 0.5") }, async (a) => text(await rpc("media.silence", a)));
T("media_detect_scenes", "Detect scene cuts (shot changes) in a media file. Returns source-time seconds.", { mediaId: z.string(), threshold: z.number().optional().describe("0..1, default 0.4; lower = more cuts") }, async (a) => text(await rpc("media.scenes", a)));
T("media_frames", "SEE the footage: sample frames from a media file as images. Give either explicit `times` (source seconds) or `count` evenly spaced frames.", { mediaId: z.string(), times: z.array(z.number()).optional(), count: z.number().int().min(1).max(24).optional(), maxWidth: z.number().int().optional() }, async (a) => {
  const frames: { time: number; path: string }[] = await rpc("media.frames", a);
  const content: Content[] = [];
  for (const f of frames) content.push(...image(f.path, `frame at ${f.time.toFixed(2)}s (source time)`));
  return { content };
});

// ---------- speech ----------
T(
  "media_transcribe",
  "Transcribe speech in a media file locally (faster-whisper, GPU when available). Returns language and full text; afterwards timeline_transcript / media_find_text / timeline_remove_words work. UZBEK: always pass language \"uz\" and leave model empty — Gargona then uses its dedicated Uzbek model (WER ~11% vs ~80% for generic Whisper; ~2.9 GB, downloaded on first use). Auto-detection mistakes Uzbek for az/tr/kk/tk/hy: if the result has a hint, ask or retry with language \"uz\". Without language, the project's speech language (set in the Transcript panel) is used. Models: tiny, base, small (default), medium, large-v3, large-v3-turbo, uzbek.",
  { mediaId: z.string(), model: z.enum(["tiny", "base", "small", "medium", "large-v3", "large-v3-turbo", "uzbek"]).optional().describe("Omit: small, or the Uzbek model when language is uz"), language: z.string().optional().describe("ISO code: 'uz' Uzbek, 'ru', 'en'...; omit to use the project's speech language or auto-detect"), force: z.boolean().optional() },
  async (a) => text(await rpc("media.transcribe", a)),
);
T("media_find_text", "Find where a word or phrase is said in a media file (source-time seconds). Requires media_transcribe.", { mediaId: z.string(), query: z.string() }, async (a) => text(await rpc("media.findText", a)));
T("timeline_transcript", "What is said WHEN on the timeline: transcript segments mapped to timeline times with clip ids. Use it to cut by content. words=true adds per-word timeline times.", { trackId: z.string().optional(), words: z.boolean().optional() }, async (a) => text(await rpc("timeline.transcript", a)));
T("media_transcript_edit", "Correct a misheard word in a media file's transcript (the text only: the audio is not touched) before captions or cutting by content. Address the word by `time` (source seconds, e.g. from media_find_text) or by segment and word indexes. Not undoable with history_undo: the result has `previous`; call again with that text to put it back.", { mediaId: z.string(), text: z.string().describe("The corrected word"), time: z.number().optional().describe("Source seconds inside (or within 0.5 s of) the word"), segment: z.number().int().min(0).optional(), word: z.number().int().min(0).optional() }, async (a) => text(await rpc("media.transcriptEdit", a)));
T("timeline_remove_words", `Cut filler words (um, uh, like; Russian 'эм', 'ну'; Uzbek 'ee', 'haligi', 'xullas', 'ya'ni', 'anuv') or any listed words out of the timeline with ripple. Apostrophes and case are ignored when matching. Requires media_transcribe. ${RIPPLE_MODEL}`, { words: z.array(z.string()).min(1), mediaId: z.string().optional(), padding: z.number().optional(), rippleTracks: z.enum(["all", "speech"]).optional() }, async (a) => text(await rpc("timeline.removeWords", a)));

// ---------- timeline ----------
T("timeline_look", "SEE the timeline: render the composed frame at a timeline time (what the viewer shows), including effects and text. Use to verify edits.", { time: z.number().optional().describe("Timeline seconds; default = playhead"), maxWidth: z.number().int().optional() }, async (a) => {
  const r = await rpc("timeline.look", a);
  return { content: image(r.path, `timeline at ${Number(r.time).toFixed(2)}s`) };
});
T("timeline_add_track", "Add a track.", { kind: z.enum(["video", "audio", "text"]), name: z.string().optional() }, async (a) => text(await rpc("timeline.addTrack", a)));
T("timeline_set_track", "Mute/unmute, lock or rename a track; duck=true makes an audio track (music, ambience) automatically dip under everything else (voice) on export.", { trackId: z.string(), muted: z.boolean().optional(), locked: z.boolean().optional(), name: z.string().optional(), duck: z.boolean().optional() }, async (a) => text(await rpc("timeline.setTrack", a)));
T("timeline_add_clip", "Place media on the timeline. Omit `start` to append at the end of the track; omit `trackId` for the first suitable track (transparent motion overlays go on the first overlay track that is free at that time, or a new one, so they never overwrite other graphics). `inPoint`/`duration` select a portion of the source (seconds). volume, fades and effects can be set in the same step (one undo). Placing over existing clips on a given track trims them: the result lists them under `displaced`.", {
  mediaId: z.string(),
  trackId: z.string().optional(),
  start: z.number().optional(),
  inPoint: z.number().optional(),
  duration: z.number().optional(),
  speed: z.number().optional(),
  name: z.string().optional(),
  volume: z.number().optional().describe("0..4, default 1"),
  fadeIn: z.number().optional(),
  fadeOut: z.number().optional(),
  effects: z.array(z.object({ type: z.enum(Object.keys(EFFECT_CATALOG) as [string, ...string[]]), params: z.record(z.string(), z.number()).optional() })).optional(),
}, async (a) => text(await rpc("timeline.addClip", a)));
T("timeline_add_clips", "Place several clips (and/or text items with `content`) in ONE step: one history_undo removes them all, and if one item fails nothing is placed. Each item takes the timeline_add_clip fields (or timeline_add_text fields). Use it for montages, B-roll passes and duplicates.", {
  items: z.array(z.object({
    mediaId: z.string().optional(),
    content: z.string().optional().describe("text item instead of media"),
    trackId: z.string().optional(),
    start: z.number().optional(),
    inPoint: z.number().optional(),
    duration: z.number().optional(),
    speed: z.number().optional(),
    name: z.string().optional(),
    volume: z.number().optional(),
    fadeIn: z.number().optional(),
    fadeOut: z.number().optional(),
    effects: z.array(z.object({ type: z.enum(Object.keys(EFFECT_CATALOG) as [string, ...string[]]), params: z.record(z.string(), z.number()).optional() })).optional(),
    style: z.record(z.string(), z.any()).optional(),
  })).min(1).max(200),
}, async (a) => text(await rpc("timeline.addClips", a)));
T("timeline_add_text", "Add a text/title overlay. Style: fontSize(px at project res), color '#rrggbb', x/y 0..1 (0.5 = centered), box (background), boxColor '#rrggbbaa'.", {
  content: z.string(),
  start: z.number().optional(),
  duration: z.number().optional(),
  trackId: z.string().optional(),
  style: z.object({ fontSize: z.number().optional(), color: z.string().optional(), x: z.number().optional(), y: z.number().optional(), box: z.boolean().optional(), boxColor: z.string().optional(), bold: z.boolean().optional() }).optional(),
}, async (a) => text(await rpc("timeline.addText", a)));
T("timeline_split_clip", "Split one clip at a timeline time into two clips.", { clipId: z.string(), time: z.number().optional().describe("default = playhead") }, async (a) => text(await rpc("timeline.splitClip", a)));
T("timeline_split_all", "Split every clip on every track at a timeline time.", { time: z.number().optional() }, async (a) => text(await rpc("timeline.splitAll", a)));
T("timeline_remove_clip", "Delete clips. ripple=true closes the gap by shifting later clips left.", { clipIds: z.array(z.string()).min(1), ripple: z.boolean().optional() }, async (a) => text(await rpc("timeline.removeClip", a)));
T("timeline_remove_range", "Cut a time range out of the timeline (all unlocked tracks including music, or one track). ripple defaults to true (later content shifts left; without trackId markers and review notes move with it).", { start: z.number(), end: z.number(), trackId: z.string().optional(), ripple: z.boolean().optional() }, async (a) => text(await rpc("timeline.removeRange", a)));
T("timeline_remove_ranges", `Cut several time ranges out of the program in ONE undo step (e.g. the sentences to drop after reading timeline_transcript). Ranges are timeline seconds; overlapping ones are merged. The speech tracks are the ones holding transcribed clips (or trackIds); without transcripts every picture and sound track is cut. ${RIPPLE_MODEL}`, { ranges: z.array(z.object({ start: z.number(), end: z.number() })).min(1), trackIds: z.array(z.string()).optional().describe("Speech tracks to cut (default: tracks with transcribed clips)"), rippleTracks: z.enum(["all", "speech"]).optional() }, async (a) => text(await rpc("timeline.removeRanges", a)));
T("timeline_move_clip", "Move a clip to a new start time and/or another track.", { clipId: z.string(), start: z.number(), trackId: z.string().optional() }, async (a) => text(await rpc("timeline.moveClip", a)));
T("timeline_trim_clip", "Trim clip edges: set a new `start` (keeps the source aligned, like dragging the left edge) and/or a new `end` or `duration`.", { clipId: z.string(), start: z.number().optional(), end: z.number().optional(), duration: z.number().optional() }, async (a) => text(await rpc("timeline.trimClip", a)));
T("timeline_set_clip", "Change clip properties: speed (0.1..20; changes duration; a slower clip pushes the clips after it on its track instead of overwriting them), volume (0..4), fadeIn/fadeOut seconds (titles fade in the export too), name, for text clips `text`/`style`, and mediaId to replace the clip's media in place (keeps position, length, effects and fades; not for text clips).", {
  clipId: z.string(),
  mediaId: z.string().optional().describe("Replace the media under the clip"),
  speed: z.number().optional(),
  volume: z.number().optional(),
  fadeIn: z.number().optional(),
  fadeOut: z.number().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
  style: z.record(z.string(), z.any()).optional(),
}, async (a) => text(await rpc("timeline.setClip", { clipId: a.clipId, patch: a })));
T("timeline_add_effect", `Add a visual effect to a clip. Types and params: ${Object.entries(EFFECT_CATALOG).map(([k, v]) => `${k}(${Object.entries(v.params).map(([p, d]) => `${p} ${d.min}..${d.max} default ${d.default}`).join(", ")})`).join("; ")}.`, { clipId: z.string(), type: z.enum(Object.keys(EFFECT_CATALOG) as [string, ...string[]]), params: z.record(z.string(), z.number()).optional() }, async (a) => text(await rpc("timeline.addEffect", a)));
T("timeline_set_effect", "Change parameters of an existing effect.", { clipId: z.string(), effectId: z.string(), params: z.record(z.string(), z.number()) }, async (a) => text(await rpc("timeline.setEffect", a)));
T("timeline_remove_effect", "Remove an effect from a clip.", { clipId: z.string(), effectId: z.string() }, async (a) => text(await rpc("timeline.removeEffect", a)));
T("timeline_close_gaps", "Remove empty gaps between clips (all tracks or one).", { trackId: z.string().optional() }, async (a) => text(await rpc("timeline.closeGaps", a)));
T("timeline_auto_cut_silence", `Automatically cut silent parts out of video clips (jump-cut style). Works on one clip, on all clips of a media, or on every clip. ${RIPPLE_MODEL}`, { clipId: z.string().optional(), mediaId: z.string().optional(), noiseDb: z.number().optional(), minDuration: z.number().optional(), padding: z.number().optional().describe("seconds kept around speech, default 0.15"), rippleTracks: z.enum(["all", "speech"]).optional().describe("all (default) or speech") }, async (a) => text(await rpc("timeline.autoCutSilence", a)));

// ---------- markers / selection / playback ----------
T("markers_add", "Add a timeline marker.", { time: z.number(), label: z.string(), color: z.string().optional() }, async (a) => text(await rpc("markers.add", a)));
T("markers_remove", "Remove a marker.", { markerId: z.string() }, async (a) => text(await rpc("markers.remove", a)));
T("selection_set", "Highlight clips in the UI (to show the user what you mean).", { clipIds: z.array(z.string()) }, async (a) => text(await rpc("selection.set", a)));
T("playback_seek", "Move the playhead.", { time: z.number() }, async (a) => text(await rpc("playback.seek", a)));
T("playback_play", "Start playback in the editor (optionally from a time).", { time: z.number().optional() }, async (a) => text(await rpc("playback.play", a)));
T("playback_pause", "Pause playback.", {}, async () => text(await rpc("playback.pause")));

// ---------- export / history ----------
T("export_start", `Render the timeline to an MP4 file. Presets: ${EXPORT_PRESETS.map((p) => `${p.id} (${p.label})`).join(", ")}. Returns a job id at once (phase "preparing" while motion graphics render, then "rendering"); poll export_status. A second export to a file that is still being written is refused.`, { outputPath: z.string(), preset: z.enum(EXPORT_PRESETS.map((p) => p.id) as [string, ...string[]]).optional(), range: z.object({ start: z.number(), end: z.number() }).optional(), loudness: z.number().optional().describe("Normalize the mix to this integrated loudness in LUFS: -14 YouTube/Spotify, -16 podcasts, -23 broadcast") }, async (a) => text(await rpc("export.start", a)));
T("export_status", "Progress of export jobs.", { jobId: z.string().optional() }, async (a) => text(await rpc("export.status", a)));
T("export_cancel", "Cancel an export job.", { jobId: z.string() }, async (a) => text(await rpc("export.cancel", a)));
T("history_undo", "Undo the last edit. In a Fast project the answer may name onScreen: the draft now on screen — check it (fast_get) before you build on.", {}, async () => text(await rpc("history.undo")));
T("history_redo", "Redo.", {}, async () => text(await rpc("history.redo")));

// Where a placed motion graphic landed and what it overwrote. The engine reports the track and any
// displaced clips with motion.create / motion.fromTemplate; the studio tools print motion results
// compactly, so the report is added here when their text does not already carry it.
const placement = new AsyncLocalStorage<{ result?: any }>();
const PLACING_TOOLS = new Set(["motion_create", "motion_from_template"]);
const PLACING_METHODS = new Set(["motion.create", "motion.fromTemplate"]);
const studioRpc = async (method: string, params?: any) => {
  const r = await rpc(method, params);
  const slot = placement.getStore();
  if (slot && PLACING_METHODS.has(method)) slot.result = r;
  return r;
};
function withPlacementReport(out: any, r: any): any {
  if (!r || !out || !Array.isArray(out.content)) return out;
  const first = out.content.find((c: any) => c && c.type === "text" && typeof c.text === "string");
  if (!first) return out;
  const extra: string[] = [];
  const track = r.track?.name;
  if (r.clip && track && !first.text.includes(`track ${track}`)) extra.push(`on track ${track}${r.track.id ? ` (${r.track.id})` : ""}`);
  if (r.warning && !first.text.includes(r.warning)) extra.push(`⚠ ${r.warning}`);
  if (extra.length) first.text = [first.text, ...extra].join("\n");
  return out;
}
const studioT: typeof T = (name, description, shape, handler) =>
  T(
    name,
    description,
    shape,
    PLACING_TOOLS.has(name)
      ? async (a) => {
          const slot: { result?: any } = {};
          const out = await placement.run(slot, () => handler(a));
          return withPlacementReport(out, slot.result);
        }
      : handler,
  );
registerStudioTools(studioT, studioRpc, server);
registerResearchTools(T, rpc, server);
// МП0б: whether a service is needed for a step (connectors-tools.ts; the editor's heads.advise journals it).
registerConnectorsTools(T, rpc);
gatedGroups.push(
  { command: "fast.start", env: "GARGONA_FAST_TOOLS", register: () => registerFastTools(studioT, studioRpc), done: false },
  { command: "cloud.generate", env: "GARGONA_CLOUD_TOOLS", register: () => registerCloudTools(T, rpc), done: false },
  // Sprint 5a «Спира» (graph-tools.ts): listed when the editor offers spira.run.
  { command: "spira.run", env: "GARGONA_SPIRA_TOOLS", register: () => registerGraphTools(T, rpc), done: false },
);
// Forced on by the environment: registered before the client connects (listed in the first tools/list).
enableGroups();

async function main() {
  // Say hello if the editor is already open — before connecting, so the first tools/list already carries
  // the tool groups it offers (the in-app Brain and the cloud brain's relay start this bridge while the
  // editor runs; a client that ignores tools/list_changed still sees them). At most a few seconds. Never
  // launch the editor here: Claude Code starts every registered server for every session (and for
  // `claude mcp list` health checks); the editor opens on the first tool call.
  const running = readBridge();
  if (running) {
    try {
      if (await healthy(running)) {
        let timer: NodeJS.Timeout | undefined;
        const r = await Promise.race([post(running, "session.hello", {}), new Promise<null>((res) => (timer = setTimeout(() => res(null), 2500)))]).finally(() => clearTimeout(timer));
        if (r) {
          helloSent = true;
          enableGroups(r.commands);
        }
      }
    } catch {
      /* the first tool call says hello again */
    }
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const bye = () => {
    const b = readBridge();
    if (b) post(b, "session.bye", {}).catch(() => {});
  };
  process.on("SIGINT", () => {
    bye();
    process.exit(0);
  });
  process.stdin.on("close", () => {
    bye();
    setTimeout(() => process.exit(0), 200);
  });
}

main().catch((e) => {
  process.stderr.write(`gargona mcp failed: ${e?.stack || e}\n`);
  process.exit(1);
});
