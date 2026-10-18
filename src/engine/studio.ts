// Studio commands: the parts of Gargona that turn an editor into a creative studio Claude can direct.
// Storyboard (shot plan), references, review notes from the creator, brand kit, motion compositions
// (HTML/GSAP/three.js rendered by the app), URL import for generated assets, music analysis and
// beat-synced montage, captions, and a raw FFmpeg escape hatch so Claude is never boxed in.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import * as ff from "./ffmpeg";
import { fmt, isCaptionsTrack, type CommandContext, type Engine } from "./engine";
import { projectDuration } from "./render-graph";
import { cloudJobRefusal, inheritedLicense, intakePassport } from "./provenance";
import { eachStoredTimeline } from "./fast";
import { noteCraftParam, noteResolver } from "./craft-data";
import { buildFilePassport, passportFormatOf, sealFile } from "./passport-file";
import type { FilePassport, Project } from "../shared/types";
import { assetFolder, assetIdsIn, assetUrl, compositionFile, legacyMotionPaths, pathKey, pathsInHtml, pathsInParams, replacePaths, slug, type PathHit } from "./assets";
// research.ts imports assetDir from here: the cycle is safe, both sides only call each other at run time.
import { assertPublicUrl, isYouTubeUrl } from "./research";
import { closedPath } from "../main/command-guard";
import { FILE_PROTOCOLS, WEB_PROTOCOLS, checkFfmpegArgs, probeTarget, protectInputs, type FfmpegPaths } from "../main/mcp-manager-ffmpeg";
import { DEFAULT_TEXT_STYLE, evenSize, type BeatAnalysis, type Brand, type Clip, type MediaItem, type Reference, type ReviewNote, type Shot, type ShotKind, type Storyboard, type Track } from "../shared/types";

const uid = () => crypto.randomBytes(6).toString("hex");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const num = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const author = (ctx: CommandContext): "user" | "claude" => (ctx.source === "ui" ? "user" : "claude");

const SHOT_KINDS: ShotKind[] = ["footage", "image", "video", "motion", "3d", "voice", "music", "sfx", "text"];
const AUDIO_SHOTS = new Set<ShotKind>(["voice", "music", "sfx"]);

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  duration: number;
  transparent: boolean;
  tags: string[];
  params: Record<string, { type: string; default: any; description?: string }>;
  file: string;
}

/** Where the studio writes files for the open project (next to the project when it is saved). */
export function assetDir(engine: Engine, sub: string): string {
  const d = path.join(assetFolder(engine.project, engine.cacheDir), sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export function readTemplates(dir: string | undefined): TemplateInfo[] {
  if (!dir || !fs.existsSync(dir)) return [];
  const out: TemplateInfo[] = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".html")).sort()) {
    const file = path.join(dir, f);
    try {
      const html = fs.readFileSync(file, "utf8");
      const m = html.match(/<script[^>]*id=["']gargona-template["'][^>]*>([\s\S]*?)<\/script>/i);
      const meta = m ? JSON.parse(m[1]) : {};
      out.push({ id: f.replace(/\.html$/, ""), name: meta.name || f, description: meta.description || "", duration: num(meta.duration, 5), transparent: meta.transparent !== false, tags: meta.tags || [], params: meta.params || {}, file });
    } catch {
      /* skip broken template */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Music analysis: onset envelope (spectral flux) -> tempo (autocorrelation with a 120 BPM prior)
// -> beat tracking (dynamic programming, Ellis 2007) -> downbeat phase (low-band flux) -> sections.

function fftMag(frame: Float32Array, re: Float64Array, im: Float64Array, rev: Uint32Array, cos: Float64Array, sin: Float64Array, out: Float64Array) {
  const n = frame.length;
  for (let i = 0; i < n; i++) {
    re[rev[i]] = frame[i];
    im[rev[i]] = 0;
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j++) {
        const k = j * step;
        const tr = re[i + j + half] * cos[k] + im[i + j + half] * sin[k];
        const ti = -re[i + j + half] * sin[k] + im[i + j + half] * cos[k];
        re[i + j + half] = re[i + j] - tr;
        im[i + j + half] = im[i + j] - ti;
        re[i + j] += tr;
        im[i + j] += ti;
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
}

export async function analyzeBeats(file: string, opts: { minBpm?: number; maxBpm?: number } = {}): Promise<BeatAnalysis> {
  const sr = 22050;
  const { ffmpeg } = ff.findBinaries();
  const r = await ff.run(ffmpeg, ["-v", "error", "-i", file, "-t", "1200", "-vn", "-ac", "1", "-ar", String(sr), "-f", "f32le", "-"], { stdoutBinary: true });
  if (r.code !== 0) throw new Error(`audio decode failed: ${r.stderr.trim().slice(-300)}`);
  const buf = r.stdout;
  const pcm = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length - (buf.length % 4))));
  const duration = pcm.length / sr;
  if (duration < 2) throw new Error("audio too short for beat analysis");
  const N = 1024;
  const hop = 512;
  const fps = sr / hop;
  const bins = N / 2 + 1;
  const rev = new Uint32Array(N);
  for (let i = 0, bitsN = Math.log2(N); i < N; i++) {
    let x = i;
    let y = 0;
    for (let b = 0; b < bitsN; b++) {
      y = (y << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = y;
  }
  const cos = new Float64Array(N / 2);
  const sin = new Float64Array(N / 2);
  for (let k = 0; k < N / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / N);
    sin[k] = Math.sin((2 * Math.PI * k) / N);
  }
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const frames = Math.max(1, Math.floor((pcm.length - N) / hop) + 1);
  const env = new Float64Array(frames);
  const low = new Float64Array(frames);
  const rms = new Float64Array(frames);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(bins);
  let prev = new Float64Array(bins);
  let cur = new Float64Array(bins);
  const frame = new Float32Array(N);
  const maxBin = Math.floor((8000 / sr) * N);
  const lowBin = Math.max(2, Math.floor((160 / sr) * N));
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    let e = 0;
    for (let i = 0; i < N; i++) {
      const v = pcm[o + i] || 0;
      frame[i] = v * win[i];
      e += v * v;
    }
    rms[f] = Math.sqrt(e / N);
    fftMag(frame, re, im, rev, cos, sin, mag);
    let flux = 0;
    let lf = 0;
    for (let b = 1; b <= maxBin; b++) {
      cur[b] = Math.log1p(100 * mag[b]);
      const d = cur[b] - prev[b];
      if (d > 0) {
        flux += d;
        if (b <= lowBin) lf += d;
      }
    }
    env[f] = flux;
    low[f] = lf;
    const t = prev;
    prev = cur;
    cur = t;
  }
  // Remove the slow trend (local mean over ~0.5 s) and normalize.
  const w = Math.round(fps * 0.25);
  const onset = new Float64Array(frames);
  let acc = 0;
  const pref = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) pref[i + 1] = pref[i] + env[i];
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - w);
    const b = Math.min(frames, i + w + 1);
    onset[i] = Math.max(0, env[i] - (pref[b] - pref[a]) / (b - a));
    acc += onset[i] * onset[i];
  }
  const sd = Math.sqrt(acc / frames) || 1;
  for (let i = 0; i < frames; i++) onset[i] /= sd;

  // Tempo
  const minBpm = clamp(num(opts.minBpm, 60), 30, 300);
  const maxBpm = clamp(num(opts.maxBpm, 200), minBpm + 1, 400);
  const lagMin = Math.max(2, Math.floor((60 * fps) / maxBpm));
  const lagMax = Math.min(frames - 1, Math.ceil((60 * fps) / minBpm));
  const ac = new Float64Array(lagMax + 2);
  let bestLag = lagMin;
  let bestScore = -Infinity;
  for (let L = lagMin; L <= lagMax; L++) {
    let s = 0;
    for (let i = 0; i + L < frames; i++) s += onset[i] * onset[i + L];
    ac[L] = s / (frames - L);
    const bpm = (60 * fps) / L;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const score = ac[L] * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = L;
    }
  }
  let period = bestLag;
  if (bestLag > lagMin && bestLag < lagMax) {
    const a = ac[bestLag - 1];
    const b = ac[bestLag];
    const c = ac[bestLag + 1];
    const den = a - 2 * b + c;
    if (den < 0) period = bestLag + clamp((0.5 * (a - c)) / den, -0.5, 0.5);
  }
  const bpm = (60 * fps) / period;

  // Beat tracking
  const score = new Float64Array(frames);
  const back = new Int32Array(frames).fill(-1);
  const tight = 400;
  for (let t = 0; t < frames; t++) {
    const lo = Math.max(0, Math.round(t - 2 * period));
    const hi = Math.round(t - period / 2);
    let best = 0;
    let arg = -1;
    for (let p = lo; p <= hi; p++) {
      const x = Math.log((t - p) / period);
      const v = score[p] - tight * x * x;
      if (arg < 0 || v > best) {
        best = v;
        arg = p;
      }
    }
    score[t] = onset[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  let end = frames - 1;
  let endBest = -Infinity;
  for (let t = Math.max(0, Math.floor(frames - period)); t < frames; t++) {
    if (score[t] > endBest) {
      endBest = score[t];
      end = t;
    }
  }
  const beatFrames: number[] = [];
  for (let t = end; t >= 0; t = back[t]) {
    beatFrames.push(t);
    if (back[t] < 0) break;
  }
  beatFrames.reverse();
  const beats = beatFrames.map((f) => r3((f * hop + N / 2) / sr));

  // Downbeats: the phase (of 4) with the strongest low-frequency onsets.
  let phase = 0;
  let phaseBest = -Infinity;
  for (let k = 0; k < 4; k++) {
    let s = 0;
    for (let i = k; i < beatFrames.length; i += 4) s += low[beatFrames[i]] + 0.25 * onset[beatFrames[i]];
    if (s > phaseBest) {
      phaseBest = s;
      phase = k;
    }
  }
  const downbeats = beats.filter((_, i) => i % 4 === phase);

  // Energy envelope at 2 Hz and big changes.
  const per = Math.max(1, Math.round(fps / 2));
  const energy: number[] = [];
  for (let i = 0; i < frames; i += per) {
    let s = 0;
    let n = 0;
    for (let j = i; j < Math.min(frames, i + per); j++, n++) s += rms[j];
    energy.push(n ? s / n : 0);
  }
  const emax = Math.max(1e-6, ...energy);
  for (let i = 0; i < energy.length; i++) energy[i] = Math.round((energy[i] / emax) * 100) / 100;
  const span = 8; // 4 s each side
  const nov: number[] = energy.map((_, i) => {
    if (i < span || i + span > energy.length) return 0;
    let a = 0;
    let b = 0;
    for (let j = 1; j <= span; j++) {
      a += energy[i - j];
      b += energy[i + j - 1];
    }
    return (b - a) / span;
  });
  const sections: BeatAnalysis["sections"] = [];
  const snap = (t: number) => (downbeats.length ? downbeats.reduce((best, d) => (Math.abs(d - t) < Math.abs(best - t) ? d : best), downbeats[0]) : t);
  for (let i = 1; i < nov.length - 1; i++) {
    const v = nov[i];
    if (Math.abs(v) < 0.18) continue;
    if (Math.abs(v) < Math.abs(nov[i - 1]) || Math.abs(v) < Math.abs(nov[i + 1])) continue;
    const time = snap(i / 2);
    const last = sections[sections.length - 1];
    if (last && time - last.time < 6) {
      if (Math.abs(v) > last.strength) sections[sections.length - 1] = { time, kind: v > 0 ? "rise" : "fall", strength: Math.round(Math.abs(v) * 100) / 100 };
      continue;
    }
    sections.push({ time, kind: v > 0 ? "rise" : "fall", strength: Math.round(Math.abs(v) * 100) / 100 });
  }
  return { bpm: Math.round(bpm * 10) / 10, beats, downbeats, sections, energy, duration: r3(duration) };
}

// ---------------------------------------------------------------------------------------------

function guessKind(p: string): Reference["kind"] {
  if (/^https?:/i.test(p)) return "link";
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?|avif|svg)$/i.test(p)) return "image";
  if (/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(p)) return "video";
  if (/\.(mp3|wav|flac|m4a|aac|ogg|opus)$/i.test(p)) return "audio";
  if (/\.(glb|gltf|fbx|obj|blend|usdz?)$/i.test(p)) return "model";
  if (/\.(txt|md)$/i.test(p)) return "text";
  return "file";
}

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
  "audio/mp4": ".m4a",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "model/gltf-binary": ".glb",
  "text/html": ".html",
};

/** Redirects media_import_url follows (each one checked, see download). */
const MAX_REDIRECTS = 5;

/** The answer to a YouTube address (note 22 §4.7): no download, a link marker instead. */
const youtubeRefusal = (u: string) => `${u} is YouTube: Gargona does not download YouTube videos. I'll put a link marker instead (link_marker_add); the file can come from the author.`;

async function download(url: string, dir: string, name?: string): Promise<string> {
  if (/^data:/i.test(url)) {
    const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if (!m) throw new Error("bad data URL");
    const ext = EXT_BY_TYPE[(m[1] || "").toLowerCase()] || ".bin";
    const file = path.join(dir, `${slug(name || "asset")}-${uid()}${ext}`);
    fs.writeFileSync(file, m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8"));
    return file;
  }
  if (/^file:/i.test(url)) return decodeURIComponent(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  if (!/^https?:/i.test(url)) throw new Error("url must be http(s), data: or file:");
  // Redirects are followed by hand (at most MAX_REDIRECTS) so that none of them leads to YouTube's pages,
  // player or media hosts (note 22 §4.1: Gargona never downloads from YouTube).
  let cur = url;
  let res: Response;
  for (let hop = 0; ; hop++) {
    if (isYouTubeUrl(cur)) throw new Error(youtubeRefusal(cur === url ? url : `${url} (redirects to ${new URL(cur).hostname})`));
    res = await fetch(cur, { redirect: "manual", headers: { "User-Agent": "Gargona/1.0" } });
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) break;
    await res.body?.cancel().catch(() => {});
    if (hop >= MAX_REDIRECTS) throw new Error(`download failed: more than ${MAX_REDIRECTS} redirects from ${url}`);
    let next: URL;
    try {
      next = new URL(loc, cur);
    } catch {
      throw new Error(`download failed: ${url} redirects to an invalid address`);
    }
    if (!/^https?:$/.test(next.protocol)) throw new Error(`download failed: ${url} redirects to a ${next.protocol} address, which Gargona does not follow`);
    // A redirect to another host must lead to the public internet (note 26 §7.4, rule (в) for URLs): a
    // page or a head's result must never point the import at this computer or the local network. The
    // first address is the caller's (the Brain checks where it came from; a local service such as
    // ComfyUI may be named on purpose), and a redirect within that same host stays as trusted as it.
    if (isYouTubeUrl(next.href)) throw new Error(youtubeRefusal(`${url} (redirects to ${next.hostname})`));
    if (next.host !== new URL(cur).host) {
      try {
        await assertPublicUrl(next);
      } catch (e: any) {
        throw new Error(`download failed: ${url} redirects to ${next.hostname}, which is not a public address (${e?.message || e})`);
      }
    }
    cur = next.href;
  }
  if (res.url && isYouTubeUrl(res.url)) throw new Error(youtubeRefusal(url));
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  let ext = path.extname(new URL(res.url || cur).pathname).toLowerCase();
  if (!ext || ext.length > 6) ext = EXT_BY_TYPE[type] || ".bin";
  const disp = res.headers.get("content-disposition") || "";
  const dn = disp.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const base = name ? slug(name) : dn ? slug(path.basename(decodeURIComponent(dn[1]), path.extname(dn[1]))) : slug(path.basename(new URL(url).pathname, ext));
  if (dn && path.extname(dn[1])) ext = path.extname(dn[1]).toLowerCase();
  const file = path.join(dir, `${base}-${uid()}${ext}`);
  const data = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(file, data);
  return file;
}

/** The first 2 KB of a file as text (FFmpeg checks look for playlists and manifests), or null. */
function peekStart(p: string): string | null {
  if (!path.isAbsolute(p)) return null;
  let fd: number | undefined;
  try {
    fd = fs.openSync(p, "r");
    const buf = Buffer.alloc(2048);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString("utf8");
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
 * What the engine's FFmpeg may open for any client: every file except secrets, Gargona's own data,
 * Claude's settings, autostart and the system (main/command-guard.ts closedPath); relative paths resolve
 * in the folder the call runs in. The project-folder rule of Studio is the Brain's, on top of this.
 */
function engineFfmpegPaths(cwd: string): FfmpegPaths {
  const open = (p: string) => !closedPath(p);
  return { canRead: open, canWrite: open, peek: peekStart, base: cwd, refusal: (p) => closedPath(p) };
}

/** An address FFmpeg or FFprobe would read: only the public internet (never this computer or the local network). */
async function publicOnly(u: string, who: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new Error(`${who}: ${u} is not a valid address`);
  }
  if (isYouTubeUrl(url.href)) throw new Error(youtubeRefusal(url.href));
  try {
    await assertPublicUrl(url);
  } catch (e: any) {
    throw new Error(`${who} reads public web addresses only: ${url.hostname} ${e?.message ? `(${e.message})` : "is not one"}. Import the file with media_import_url or media_import first.`);
  }
}

function snapshotDir(dir: string): Map<string, number> {
  const m = new Map<string, number>();
  try {
    for (const n of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, n));
      if (st.isFile()) m.set(n, st.mtimeMs + st.size);
    }
  } catch {
    /* ignore */
  }
  return m;
}

/** Words spoken on the timeline (timeline seconds), de-duplicated across tracks. */
function timelineWords(engine: Engine, trackId?: string): { word: string; start: number; end: number }[] {
  const out: { word: string; start: number; end: number }[] = [];
  for (const t of engine.project.tracks) {
    if (t.kind === "text" || t.muted) continue;
    if (trackId && t.id !== trackId) continue;
    for (const c of t.clips) {
      if (!c.mediaId) continue;
      const tr = engine.getAnalysis(c.mediaId).transcript;
      if (!tr) continue;
      for (const seg of tr.segments) {
        const words = seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }];
        for (const w of words) {
          const r = engine.srcToTimeline(c, w.start, w.end);
          if (r && w.word.trim()) out.push({ word: w.word.trim(), start: r.start, end: r.end });
        }
      }
    }
  }
  out.sort((a, b) => a.start - b.start);
  const dedup: typeof out = [];
  for (const w of out) {
    const last = dedup[dedup.length - 1];
    if (last && w.start < last.end - 0.05) continue;
    dedup.push(w);
  }
  return dedup;
}

function phrases(words: { word: string; start: number; end: number }[], maxWords: number, maxChars: number) {
  const out: { text: string; start: number; end: number; words: typeof words }[] = [];
  let cur: typeof words = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ text: cur.map((w) => w.word).join(" "), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of words) {
    const len = cur.map((x) => x.word).join(" ").length + w.word.length + 1;
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (cur.length >= maxWords || len > maxChars || gap > 0.5)) flush();
    cur.push(w);
    if (/[.!?…]$/.test(w.word)) flush();
  }
  flush();
  for (let i = 0; i < out.length - 1; i++) if (out[i + 1].start - out[i].end < 0.3) out[i].end = out[i + 1].start;
  return out;
}

// ---------------------------------------------------------------------------------------------

export function registerStudio(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  const sb = (): Storyboard => {
    if (!engine.project.storyboard) engine.project.storyboard = { brief: "", shots: [], updatedAt: Date.now() };
    return engine.project.storyboard;
  };
  const shot = (id: string): Shot => {
    const s = sb().shots.find((x) => x.id === id);
    if (!s) throw new Error(`Shot not found: ${id}`);
    return s;
  };
  const cleanShot = (q: any, base?: Shot): Shot => {
    const kind: ShotKind = SHOT_KINDS.includes(q.kind) ? q.kind : base?.kind || "footage";
    return {
      id: base?.id || uid(),
      title: String(q.title ?? base?.title ?? "Shot").slice(0, 120),
      description: String(q.description ?? base?.description ?? ""),
      duration: clamp(num(q.duration, base?.duration ?? 3), 0.1, 3600),
      kind,
      status: ["planned", "generating", "ready", "placed", "approved", "rejected"].includes(q.status) ? q.status : base?.status || (q.mediaId ? "ready" : "planned"),
      head: q.head ?? base?.head,
      prompt: q.prompt ?? base?.prompt,
      mediaId: q.mediaId === null ? undefined : q.mediaId ?? base?.mediaId,
      clipId: q.clipId === null ? undefined : q.clipId ?? base?.clipId,
      notes: q.notes ?? base?.notes,
    };
  };
  const touch = () => (sb().updatedAt = Date.now());

  // ---------------- storyboard ----------------
  R("storyboard.get", { mutates: false, handler: () => engine.project.storyboard || { brief: "", shots: [], updatedAt: 0 } });
  /** Clips placed for shots that leave the board stay owned by it: the next assemble removes them. */
  const disown = (gone: Shot[]) => {
    const board = sb();
    const ids = new Set(board.placedClipIds || []);
    for (const s of gone) if (s.clipId) ids.add(s.clipId);
    if (ids.size) board.placedClipIds = [...ids];
  };
  R("storyboard.set", {
    mutates: true,
    handler: (q) => {
      const prev = sb();
      const replacing = Array.isArray(q.shots);
      if (replacing) disown(prev.shots);
      const shots = replacing ? q.shots.map((s: any) => cleanShot(s)) : prev.shots;
      const next: Storyboard = { brief: String(q.brief ?? prev.brief ?? ""), format: q.format === "" || q.format === null ? undefined : q.format ?? prev.format, shots, updatedAt: Date.now() };
      if (prev.placedClipIds?.length) next.placedClipIds = prev.placedClipIds;
      engine.project.storyboard = next;
      return engine.project.storyboard;
    },
    summary: (_q, r) => `Storyboard: ${r.shots.length} shots`,
  });
  R("storyboard.addShot", {
    mutates: true,
    handler: (q) => {
      const s = cleanShot(q);
      const list = sb().shots;
      const at = typeof q.index === "number" ? clamp(Math.round(q.index), 0, list.length) : q.afterShotId ? list.findIndex((x) => x.id === q.afterShotId) + 1 : list.length;
      list.splice(at < 0 ? list.length : at, 0, s);
      touch();
      return s;
    },
    summary: (_q, r) => `Shot added: ${r.title}`,
  });
  R("storyboard.updateShot", {
    mutates: true,
    handler: (q) => {
      const s = shot(q.shotId);
      const next = cleanShot({ ...(q.patch || q) }, s);
      Object.assign(s, next);
      touch();
      return s;
    },
    summary: (_q, r) => `Shot "${r.title}" → ${r.status}`,
  });
  R("storyboard.removeShot", {
    mutates: true,
    handler: (q) => {
      const ids: string[] = Array.isArray(q.shotIds) ? q.shotIds : [q.shotId];
      disown(sb().shots.filter((s) => ids.includes(s.id)));
      sb().shots = sb().shots.filter((s) => !ids.includes(s.id));
      touch();
      return { ok: true };
    },
    summary: () => "Shot removed",
  });
  R("storyboard.moveShot", {
    mutates: true,
    handler: (q) => {
      const list = sb().shots;
      const i = list.findIndex((s) => s.id === q.shotId);
      if (i < 0) throw new Error(`Shot not found: ${q.shotId}`);
      const [s] = list.splice(i, 1);
      list.splice(clamp(Math.round(num(q.index, list.length)), 0, list.length), 0, s);
      touch();
      return list.map((x) => x.id);
    },
    summary: () => "Shot reordered",
  });
  R("storyboard.assemble", {
    mutates: true,
    handler: async (q) => {
      const board = sb();
      if (!board.shots.length) throw new Error("Storyboard is empty: plan shots with storyboard.set first");
      const p = engine.project;
      const findTrack = (kind: Track["kind"], name: string, duck = false): Track => {
        let t = p.tracks.find((x) => x.kind === kind && x.name === name);
        if (!t) {
          t = { id: uid(), kind, name, muted: false, locked: false, clips: [], ...(duck ? { duck: true } : {}) };
          p.tracks.push(t);
        }
        return t;
      };
      const video = q.trackId ? engine.track(q.trackId) : p.tracks.find((t) => t.kind === "video" && !t.locked && !isCaptionsTrack(t)) || findTrack("video", "V1");
      // Re-assembling replaces what earlier assembles placed, including clips of shots that were
      // replaced (storyboard.set) or removed since, and every piece of them: clips split by a cut
      // (split, remove range, auto-cut silence, overwrite) keep origin "storyboard" under new ids.
      const owned = new Set([...(board.shots.map((s) => s.clipId).filter(Boolean) as string[]), ...(board.placedClipIds || [])]);
      const ours = (c: Clip) => owned.has(c.id) || c.origin === "storyboard";
      let replaced = 0;
      for (const t of p.tracks) {
        const before = t.clips.length;
        t.clips = t.clips.filter((c) => !ours(c));
        replaced += before - t.clips.length;
      }
      const own = (c: Clip): Clip => ((c.origin = "storyboard"), c);
      for (const s of board.shots) if (s.clipId && owned.has(s.clipId)) s.clipId = undefined;
      let t0 = Math.max(0, num(q.start, 0));
      const placed: string[] = [];
      const music: { shot: Shot; start: number }[] = [];
      for (const s of board.shots) {
        if (s.status === "rejected") continue;
        const m = s.mediaId ? p.media.find((x) => x.id === s.mediaId) : undefined;
        if (AUDIO_SHOTS.has(s.kind)) {
          if (!m) continue;
          if (s.kind === "music") {
            music.push({ shot: s, start: t0 });
            continue;
          }
          const track = findTrack("audio", s.kind === "voice" ? "Voice" : "SFX");
          const c: Clip = own(await engine.invoke("timeline.addClip", { mediaId: m.id, trackId: track.id, start: t0 }));
          s.clipId = c.id;
          s.status = s.status === "approved" ? "approved" : "placed";
          placed.push(`${s.title} (${s.kind}) at ${fmt(t0)}`);
          continue;
        }
        if (s.kind === "text" && !m) {
          const textTrack = p.tracks.find((x) => x.kind === "text" && !x.locked && !isCaptionsTrack(x)) || findTrack("text", "T1");
          const c: Clip = own(await engine.invoke("timeline.addText", { trackId: textTrack.id, content: s.prompt || s.title, start: t0, duration: s.duration, style: { y: 0.5, fontSize: Math.round(p.height * 0.07), box: false } }));
          s.clipId = c.id;
          s.status = s.status === "approved" ? "approved" : "placed";
          placed.push(`${s.title} (title) at ${fmt(t0)}`);
          t0 += s.duration;
          continue;
        }
        if (!m) {
          t0 += s.duration; // keep the planned timing: a gap the shot will fill later
          continue;
        }
        const dur = m.kind === "image" ? s.duration : Math.min(s.duration, m.duration);
        const c: Clip = own(await engine.invoke("timeline.addClip", { mediaId: m.id, trackId: video.id, start: t0, duration: dur }));
        if (m.kind === "image" && q.kenBurns !== false) {
          const odd = placed.length % 2 === 1;
          await engine.invoke("timeline.addEffect", { clipId: c.id, type: "kenburns", params: { zoomFrom: odd ? 1.2 : 1, zoomTo: odd ? 1 : 1.2, x: odd ? 0.4 : 0.6, y: 0.5 } });
        }
        s.clipId = c.id;
        s.status = s.status === "approved" ? "approved" : "placed";
        placed.push(`${s.title} at ${fmt(t0)}`);
        t0 += dur;
      }
      const storyEnd = t0;
      for (const { shot: s, start } of music) {
        const m = engine.media(s.mediaId!);
        const track = findTrack("audio", "Music", true);
        const c: Clip = own(await engine.invoke("timeline.addClip", { mediaId: m.id, trackId: track.id, start, duration: Math.max(0.5, Math.min(m.duration, storyEnd - start)) }));
        if (c.duration > 3) Object.assign(c, { fadeIn: Math.min(1, c.duration / 4), fadeOut: Math.min(2, c.duration / 4) });
        s.clipId = c.id;
        s.status = s.status === "approved" ? "approved" : "placed";
        placed.push(`${s.title} (music) ${fmt(start)}-${fmt(storyEnd)}`);
      }
      board.placedClipIds = board.shots.map((s) => s.clipId).filter(Boolean) as string[];
      touch();
      const missing = board.shots.filter((s) => !s.mediaId && s.kind !== "text" && s.status !== "rejected").map((s) => s.title);
      const warnings: string[] = [];
      // The same facts, structured, for the Board to word in the creator's language.
      const audioPast: { shotId: string; kind: string; title: string; over: number }[] = [];
      for (const s of board.shots) {
        if (!s.clipId || !AUDIO_SHOTS.has(s.kind) || s.kind === "music") continue;
        const f = p.tracks.flatMap((t) => t.clips).find((c) => c.id === s.clipId);
        if (f && f.start + f.duration > storyEnd + 0.05) {
          const over = f.start + f.duration - storyEnd;
          warnings.push(`${s.kind} "${s.title}" runs ${fmt(over)} past the last visual: extend the visuals or trim the audio`);
          audioPast.push({ shotId: s.id, kind: s.kind, title: s.title, over: Math.round(over * 1000) / 1000 });
        }
      }
      const missingShotIds = board.shots.filter((s) => !s.mediaId && s.kind !== "text" && s.status !== "rejected").map((s) => s.id);
      return { placed, duration: storyEnd, missing, missingShotIds, warnings, audioPast, ...(replaced ? { replaced } : {}) };
    },
    summary: (_q, r) => `Assembled storyboard: ${r.placed.length} placed${r.missing.length ? `, ${r.missing.length} still missing` : ""}`,
  });

  // ---------------- references ----------------
  R("refs.list", { mutates: false, handler: () => engine.project.references || [] });
  R("refs.add", {
    mutates: true,
    handler: async (q, ctx) => {
      const items: any[] = Array.isArray(q.items) ? q.items : [q];
      const out: Reference[] = [];
      for (const it of items) {
        const src = it.path || it.url;
        if (!src && !it.text) throw new Error("path, url or text required");
        if (it.path && !fs.existsSync(it.path)) throw new Error(`not found: ${it.path}`);
        const kind: Reference["kind"] = it.kind || (it.text && !src ? "text" : guessKind(String(src)));
        const ref: Reference = { id: uid(), kind, path: it.path ? path.resolve(it.path) : undefined, url: it.url, text: it.text, role: it.role, note: it.note, addedBy: author(ctx), addedAt: Date.now() };
        if (ref.path) ref.assetId = engine.assets.register(ref.path).id;
        (engine.project.references ||= []).push(ref);
        out.push(ref);
      }
      return out;
    },
    summary: (_q, r) => `Reference${r.length > 1 ? "s" : ""} added: ${r.map((x: Reference) => (x.path ? path.basename(x.path) : x.url || (x.text || "").slice(0, 30))).join(", ")}`,
  });
  R("refs.update", {
    mutates: true,
    handler: (q) => {
      const r = (engine.project.references || []).find((x) => x.id === q.refId);
      if (!r) throw new Error(`Reference not found: ${q.refId}`);
      for (const k of ["role", "note", "text", "kind"] as const) if (q[k] !== undefined) (r as any)[k] = q[k];
      if (r.role === "" || (r.role as any) === null) delete r.role;
      return r;
    },
    summary: () => "Reference updated",
  });
  R("refs.remove", {
    mutates: true,
    handler: (q) => {
      engine.project.references = (engine.project.references || []).filter((x) => x.id !== q.refId);
      return { ok: true };
    },
    summary: () => "Reference removed",
  });

  // ---------------- brand ----------------
  R("brand.get", { mutates: false, handler: () => engine.project.brand || {} });
  R("brand.set", {
    mutates: true,
    handler: (q) => {
      const b: Brand = { ...(engine.project.brand || {}) };
      for (const k of ["name", "colors", "fonts", "logoPath", "voice", "notes"] as const) if (q[k] !== undefined) (b as any)[k] = q[k];
      engine.project.brand = b;
      return b;
    },
    summary: () => "Brand kit updated",
  });

  // ---------------- review notes ----------------
  R("notes.list", {
    mutates: false,
    handler: (q) => (engine.project.notes || []).filter((n) => !q.status || n.status === q.status).sort((a, b) => a.time - b.time),
  });
  R("notes.add", {
    mutates: true,
    handler: (q, ctx) => {
      if (!q.text || !String(q.text).trim()) throw new Error("text required");
      // craft (revision 2.2): the finding of the editor's own craft review this note is about (craft-data.ts).
      const craft = noteCraftParam(engine, q.craft, ctx);
      const reg = q.region && typeof q.region === "object" ? { x: clamp(num(q.region.x, 0), 0, 1), y: clamp(num(q.region.y, 0), 0, 1), w: clamp(num(q.region.w, 1), 0.005, 1), h: clamp(num(q.region.h, 1), 0.005, 1) } : undefined;
      // A review's note is Claude's purple note (27 М4) whoever pins it, unless the interface says "user".
      const by = craft && !(ctx.source !== "claude" && q.author === "user") ? "claude" : author(ctx);
      const n: ReviewNote = { id: uid(), time: Math.max(0, num(q.time, engine.playback.time)), region: reg, text: String(q.text).trim(), author: by, status: "open", createdAt: Date.now() };
      if (craft) n.craft = craft;
      (engine.project.notes ||= []).push(n);
      return n;
    },
    summary: (_q, r) => `Note at ${fmt(r.time)}: ${r.text.slice(0, 60)}`,
  });
  R("notes.resolve", {
    mutates: true,
    handler: (q, ctx) => {
      const n = (engine.project.notes || []).find((x) => x.id === q.noteId);
      if (!n) throw new Error(`Note not found: ${q.noteId}`);
      // resolvedBy (revision 2.2): Claude's resolve is Claude's whatever it passes; reopening forgets it.
      const by = q.reopen ? undefined : noteResolver(q.resolvedBy, ctx);
      n.status = q.reopen ? "open" : "resolved";
      if (by) n.resolvedBy = by;
      else delete n.resolvedBy;
      if (q.reply !== undefined) n.reply = String(q.reply);
      return n;
    },
    summary: (_q, r) => `Note ${r.status}: ${r.text.slice(0, 50)}`,
  });
  R("notes.remove", {
    mutates: true,
    handler: (q) => {
      engine.project.notes = (engine.project.notes || []).filter((x) => x.id !== q.noteId);
      return { ok: true };
    },
    summary: () => "Note removed",
  });
  R("notes.look", {
    mutates: false,
    handler: async (q) => {
      const n = (engine.project.notes || []).find((x) => x.id === q.noteId);
      if (!n) throw new Error(`Note not found: ${q.noteId}`);
      const look = await engine.invoke("timeline.look", { time: n.time, maxWidth: num(q.maxWidth, 1280) });
      if (!n.region) return { ...look, note: n };
      const out = look.path.replace(/\.jpg$/i, "_note.jpg");
      const { ffmpeg } = ff.findBinaries();
      const { x, y, w, h } = n.region;
      const r = await ff.run(ffmpeg, ["-y", "-v", "error", "-i", look.path, "-vf", `drawbox=x=iw*${x}:y=ih*${y}:w=iw*${w}:h=ih*${h}:color=0xff3b30@0.95:t=4`, "-frames:v", "1", "-update", "1", "-q:v", "3", out]);
      return { time: n.time, path: r.code === 0 && fs.existsSync(out) ? out : look.path, note: n };
    },
  });

  // ---------------- motion head ----------------
  const motionFile = (name: string, id: string, version: number, dir?: string) => compositionFile(dir || assetDir(engine, "motion"), name, id, version);
  /**
   * Compositions name files as gargona://asset/<assetId>. An absolute path works on this computer only:
   * it breaks when the project moves, in the web version and in cloud renders. So motion.create and
   * motion.update refuse new ones and say what to write instead.
   */
  const refusePaths = (method: string, hits: PathHit[]) => {
    if (legacyMotionPaths()) return;
    const refusal = engine.assets.pathRefusal(method, hits);
    if (refusal) throw new Error(refusal);
  };
  /**
   * Files a template takes as params (logo, model...) become assets and the params their gargona://asset
   * URLs, so the graphic keeps working wherever the project goes. Paths that name no file are refused.
   */
  const templateFiles = async (method: string, given: unknown, params: Record<string, any>): Promise<Record<string, any>> => {
    const hits = pathsInParams(given || {});
    if (!hits.length) return params;
    const map = new Map<string, string>();
    for (const h of hits) if (!map.has(pathKey(h.path)) && fs.existsSync(h.path)) map.set(pathKey(h.path), assetUrl((await engine.assets.addFile(h.path)).asset.id));
    refusePaths(method, hits.filter((h) => !map.has(pathKey(h.path))));
    return replacePaths(params, map);
  };
  const preview = async (m: MediaItem, times?: number[], maxWidth = 960, over = "dark") => {
    if (!engine.motionHost) return { frames: [] as { time: number; path: string }[], note: "Gargona app is not running the motion head (headless engine): frames unavailable" };
    const spec = engine.motionSpec(m);
    const ts = times && times.length ? times.map((t) => clamp(t, 0, Math.max(0, spec.duration - 1 / spec.fps))) : [0.15, 0.4, 0.7, 0.95].map((k) => k * spec.duration);
    const pngs = await engine.motionHost.frames(spec, ts);
    const err: string | undefined = (pngs as any).error;
    const { ffmpeg } = ff.findBinaries();
    const out: { time: number; path: string }[] = [];
    const bg =
      over === "checker"
        ? `color=c=0x2a2a30:s=${spec.width}x${spec.height},geq=lum='if(mod(floor(X/32)+floor(Y/32)\\,2)\\,72\\,48)':cb=128:cr=128`
        : `color=c=${over === "white" ? "0xffffff" : over === "black" ? "0x000000" : "0x1d1d21"}:s=${spec.width}x${spec.height}`;
    for (let i = 0; i < pngs.length; i++) {
      const jpg = pngs[i].replace(/\.png$/i, `_${over}_${maxWidth}.jpg`);
      const r = await ff.run(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", bg, "-i", pngs[i], "-filter_complex", `[0][1]overlay=format=auto,scale='min(${maxWidth},iw)':-2`, "-frames:v", "1", "-update", "1", "-q:v", "3", jpg]);
      out.push({ time: r3(ts[i]), path: r.code === 0 && fs.existsSync(jpg) ? jpg : pngs[i] });
    }
    engine.pruneFrames(400);
    return { frames: out, error: err };
  };
  /**
   * Write the composition and place it (fast: runs inside the edit queue). Preview frames and the
   * filmstrip are rendered afterwards by motionAfter(), outside the queue, so a slow or broken
   * composition never blocks the creator's edits.
   */
  const createMotion = async (q: any, html: string, template?: string) => {
    const p = engine.project;
    const id = uid();
    const name = String(q.name || template || "Motion").slice(0, 80);
    const file = motionFile(name, id, 1, q.dir);
    fs.writeFileSync(file, html, "utf8");
    const m: MediaItem = {
      id,
      assetId: engine.assets.register(file, { managed: true }).id,
      path: file,
      name,
      duration: clamp(num(q.duration, 5), 0.1, 3600),
      width: evenSize(num(q.width, p.width), p.width),
      height: evenSize(num(q.height, p.height), p.height),
      fps: num(q.fps, 0) > 0 ? Math.min(240, q.fps) : p.fps,
      hasVideo: true,
      hasAudio: false,
      kind: "motion",
      motion: { transparent: q.transparent !== false, params: q.params && typeof q.params === "object" ? q.params : {}, version: 1, template, background: q.background },
    };
    p.media.push(m);
    let clip: Clip | undefined;
    let placement: Record<string, any> | undefined;
    if (typeof q.start === "number" || q.place === true || q.trackId) {
      clip = await engine.invoke("timeline.addClip", { mediaId: m.id, start: num(q.start, engine.playback.time), trackId: q.trackId, duration: q.clipDuration });
      placement = engine.takeReport(clip);
    }
    return { media: m, clip, ...(placement?.trackName ? { track: { id: placement.trackId, name: placement.trackName } } : {}), ...(placement?.displaced ? { displaced: placement.displaced, warning: placement.warning } : {}) };
  };
  /** After a motion command: preview frames first (the caller waits for them), then the filmstrip. */
  const motionAfter = async (q: any, r: any) => {
    const m: MediaItem = r.media;
    const pv = q.preview === false ? undefined : await preview(m, q.previewTimes, 960).catch((e) => ({ frames: [] as { time: number; path: string }[], error: String(e?.message || e) }));
    engine.analyzeMedia(m).catch(() => {});
    return pv ? { ...r, preview: pv } : r;
  };
  R("motion.templates", {
    mutates: false,
    handler: () => readTemplates(engine.templatesDir).map(({ file, ...t }) => (void file, t)),
  });
  R("motion.create", {
    mutates: true,
    handler: async (q) => {
      if (typeof q.html !== "string" || !q.html.trim()) throw new Error("html required: a full HTML document or a fragment (body content + <style>/<script>)");
      refusePaths("motion.create", [...pathsInHtml(q.html), ...pathsInParams(q.params)]);
      return createMotion(q, q.html);
    },
    after: motionAfter,
    summary: (_q, r) => `Motion "${r.media.name}" created (${fmt(r.media.duration)})${r.clip ? ` at ${fmt(r.clip.start)}` : ""}`,
  });
  R("motion.fromTemplate", {
    mutates: true,
    handler: async (q) => {
      const t = readTemplates(engine.templatesDir).find((x) => x.id === q.template);
      if (!t) throw new Error(`Unknown template ${q.template}. Options: ${readTemplates(engine.templatesDir).map((x) => x.id).join(", ")}`);
      let params: Record<string, any> = {};
      for (const [k, d] of Object.entries(t.params)) params[k] = d.default;
      Object.assign(params, q.params || {});
      // Templates take files as params by contract (logo, model...).
      params = await templateFiles("motion.fromTemplate", q.params, params);
      return createMotion({ transparent: t.transparent, duration: t.duration, ...q, params, name: q.name || t.name }, fs.readFileSync(t.file, "utf8"), t.id);
    },
    after: motionAfter,
    summary: (q, r) => `Motion template ${q.template} → "${r.media.name}"${r.clip ? ` at ${fmt(r.clip.start)}` : ""}`,
  });
  R("motion.get", {
    mutates: false,
    handler: (q) => {
      const m = engine.media(q.mediaId);
      if (m.kind !== "motion") throw new Error(`${m.name} is not a motion composition`);
      const spec = engine.motionSpec(m);
      const html = fs.readFileSync(spec.file, "utf8");
      // The files it loads by asset URL, so a later edit can reuse them.
      const assets = [...new Set([...assetIdsIn(html), ...assetIdsIn(JSON.stringify(m.motion?.params || {}))])].map((id) => {
        const a = engine.assets.get(id);
        return { id, url: assetUrl(id), name: a?.name, exists: !!engine.assets.resolve(id) };
      });
      return { mediaId: m.id, assetId: m.assetId, name: m.name, path: spec.file, spec, template: m.motion?.template, html, ...(assets.length ? { assets } : {}) };
    },
  });
  R("motion.update", {
    mutates: true,
    handler: async (q) => {
      const m = engine.media(q.mediaId);
      if (m.kind !== "motion" || !m.motion) throw new Error(`${m.name} is not a motion composition`);
      // Where the composition is now (motion.get reads the same file): its path, or its asset's new place.
      const spec = engine.motionSpec(m);
      const current = fs.readFileSync(spec.file, "utf8");
      let html = current;
      if (typeof q.html === "string" && q.html.trim()) html = q.html;
      const edits: { find: string; replace: string; all?: boolean }[] = Array.isArray(q.edits) ? q.edits : [];
      for (const e of edits) {
        if (typeof e.find !== "string" || !e.find) throw new Error("each edit needs find/replace strings");
        const count = html.split(e.find).length - 1;
        if (!count) throw new Error(`edit not applied, text not found: ${e.find.slice(0, 80)}`);
        if (count > 1 && !e.all) throw new Error(`edit is ambiguous (${count} matches), add context or set all=true: ${e.find.slice(0, 80)}`);
        html = e.all ? html.split(e.find).join(String(e.replace ?? "")) : html.replace(e.find, () => String(e.replace ?? ""));
      }
      const changedHtml = html !== current;
      // Only what this update brings in is checked: paths an old composition already had (kept where
      // migration could not resolve them) do not block unrelated edits such as a colour.
      const had = changedHtml ? new Set(pathsInHtml(current).map((h) => pathKey(h.path))) : null;
      const hadParams = new Set(pathsInParams(m.motion.params).map((h) => pathKey(h.path)));
      // A template takes files as params (a new logo): they become assets, as in motion.fromTemplate.
      let given: Record<string, any> | undefined = q.params && typeof q.params === "object" ? q.params : undefined;
      if (given && m.motion.template) given = await templateFiles("motion.update", given, given);
      refusePaths("motion.update", [...(had ? pathsInHtml(html).filter((h) => !had.has(pathKey(h.path))) : []), ...pathsInParams(given).filter((h) => !hadParams.has(pathKey(h.path)))]);
      const motion = { ...m.motion, params: given ? (q.replaceParams ? given : { ...m.motion.params, ...given }) : m.motion.params };
      if (typeof q.transparent === "boolean") motion.transparent = q.transparent;
      if (q.background !== undefined) motion.background = q.background || undefined;
      motion.version = m.motion.version + 1;
      if (changedHtml) {
        // A new file per version: undo restores the previous path, so the old composition comes back too.
        // The composition keeps its asset id (the record follows the new file, in the same undo step)
        // unless something else shares that asset: then the new file gets its own. Gargona wrote it: managed.
        const file = motionFile(m.name, m.id, motion.version, path.dirname(spec.file));
        fs.writeFileSync(file, html, "utf8");
        const a = engine.assets.get(m.assetId);
        if (a && engine.assets.fieldRefs(a.id) <= 1) engine.assets.repoint(a, file, false, true);
        else m.assetId = engine.assets.register(file, { managed: true }).id;
        m.path = file;
      }
      m.motion = motion;
      if (typeof q.name === "string" && q.name.trim()) m.name = q.name.trim();
      if (typeof q.duration === "number") {
        m.duration = clamp(q.duration, 0.1, 3600);
        // Every clip of the composition, on screen and in the Fast drafts kept aside (fast.ts eachStoredTimeline).
        const fit = (tracks: Track[]) => {
          for (const t of tracks)
            for (const c of t.clips) {
              if (c.mediaId !== m.id) continue;
              if (c.inPoint >= m.duration) c.inPoint = 0;
              c.duration = Math.max(0.04, Math.min(c.duration, (m.duration - c.inPoint) / c.speed));
            }
        };
        fit(engine.project.tracks);
        eachStoredTimeline(engine.project, fit);
      }
      if (typeof q.width === "number") m.width = evenSize(q.width, m.width);
      if (typeof q.height === "number") m.height = evenSize(q.height, m.height);
      return { media: m };
    },
    after: motionAfter,
    summary: (_q, r) => `Motion "${r.media.name}" updated (v${r.media.motion.version})`,
  });
  R("motion.look", {
    mutates: false,
    handler: async (q) => {
      const m = engine.media(q.mediaId);
      if (m.kind !== "motion") throw new Error(`${m.name} is not a motion composition`);
      let times: number[] = Array.isArray(q.times) ? q.times.map(Number).filter((x: number) => isFinite(x)) : [];
      if (!times.length) {
        const n = clamp(Math.round(num(q.count, 4)), 1, 16);
        times = Array.from({ length: n }, (_, i) => ((i + 0.5) * m.duration) / n);
      }
      const r = await preview(m, times, clamp(num(q.maxWidth, 960), 160, 3840), q.over || "dark");
      if (!engine.motionHost) throw new Error(r.note || "motion head unavailable");
      return q.withError ? r : r.frames.map((f) => ({ ...f, error: r.error }));
    },
  });
  R("motion.export", {
    mutates: false,
    handler: async (q) => {
      const m = engine.media(q.mediaId);
      if (m.kind !== "motion") throw new Error(`${m.name} is not a motion composition`);
      if (!engine.motionHost) throw new Error("Motion export needs the Gargona app running");
      const spec = engine.motionSpec(m);
      const mov = await engine.motionHost.render({ ...spec, from: 0, to: spec.duration });
      let out = path.resolve(String(q.outputPath || path.join(assetDir(engine, "exports"), `${slug(m.name)}.mov`)));
      if (!path.extname(out)) out += ".mov";
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const ext = path.extname(out).toLowerCase();
      const { ffmpeg } = ff.findBinaries();
      let args: string[];
      if (ext === ".mov") args = ["-i", mov, "-c", "copy"];
      else if (ext === ".webm") args = ["-i", mov, "-c:v", "libvpx-vp9", "-pix_fmt", spec.transparent ? "yuva420p" : "yuv420p", "-b:v", "0", "-crf", "30", "-row-mt", "1"];
      else if (ext === ".gif") args = ["-i", mov, "-filter_complex", `fps=${Math.min(25, spec.fps)},scale='min(800,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse=dither=sierra2_4a`];
      else if (ext === ".png") args = ["-i", mov, "-frames:v", "1", "-update", "1"];
      else args = ["-f", "lavfi", "-i", `color=c=${(spec.background || "#000000").replace("#", "0x")}:s=${spec.width}x${spec.height}:r=${spec.fps}`, "-i", mov, "-filter_complex", "[0][1]overlay=format=auto:shortest=1", "-c:v", "libx264", "-crf", "17", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
      const r = await ff.run(ffmpeg, ["-y", "-v", "error", ...args, out]);
      if (r.code !== 0) throw new Error(`motion export failed: ${r.stderr.trim().slice(-400)}`);
      // The composition's passport in the file (E2.2): what it is and what it loads, as an export of it alone.
      const format = passportFormatOf(out);
      let passport: FilePassport | undefined;
      let warning: string | undefined;
      if (format) {
        const lone: Project = { ...engine.project, tracks: [{ id: "_", kind: "video", name: "_", muted: false, locked: false, clips: [{ id: "_", kind: "video", name: m.name, mediaId: m.id, start: 0, duration: m.duration, inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [] }] }] };
        try {
          passport = await sealFile(out, buildFilePassport(lone, { format, draft: false, compositionAssets: (x) => engine.assets.compositionAssets(x) }));
        } catch (e: any) {
          warning = `The Gargona passport could not be written into the file: ${e?.message || e}`;
        }
      }
      return { path: out, ...(passport ? { passport } : {}), ...(warning ? { warnings: [warning] } : {}) };
    },
    summary: (_q, r) => `Motion exported: ${r.path}`,
  });

  // ---------------- media: URL import, beats ----------------
  R("media.importUrl", {
    mutates: true,
    // Downloads happen before the command enters the edit queue.
    prepare: async (q, ctx) => {
      const urls: string[] = (Array.isArray(q.urls) ? q.urls : [q.url]).filter((u: any) => typeof u === "string" && u.trim());
      if (!urls.length) throw new Error("url required");
      // A cloud job that may not go into the project is refused before anything is downloaded.
      if (q.cloudJob !== undefined && q.cloudJob !== null) cloudJobRefusal(q.cloudJob, ctx);
      for (const u of urls) {
        let host = "";
        try {
          host = new URL(u.trim()).hostname.replace(/^www\.|^m\./, "").toLowerCase();
        } catch {}
        // Every YouTube host (pages, player, media, images: research.ts YOUTUBE_HOSTS); redirects are checked in download().
        if (isYouTubeUrl(u.trim())) throw new Error(youtubeRefusal(u));
        if (/^(t\.me|telegram\.me)$/.test(host)) throw new Error(`${u} is a Telegram page: Gargona does not import media of Telegram channels; ask the author for the file.`);
      }
      const dir = assetDir(engine, "downloads");
      const files: string[] = [];
      const sources: Record<string, string> = {};
      const fresh: string[] = [];
      for (const [i, u] of urls.entries()) {
        const f = await download(u.trim(), dir, urls.length > 1 && q.name ? `${q.name}-${i + 1}` : q.name);
        files.push(f);
        // file: URLs name the creator's own file (imported in place, never deleted); the rest we wrote.
        if (!/^file:/i.test(u.trim())) fresh.push(f);
        if (/^https?:/i.test(u.trim())) sources[f] = u.trim();
      }
      q.__files = files;
      q.__fresh = fresh;
      q.__sources = sources;
    },
    handler: async (q, ctx) => {
      let all: string[] = q.__files || [];
      const fresh: string[] = q.__fresh || [];
      const sources: Record<string, string> = q.__sources || {};
      // Generation passports (E2.2): one for every URL (gen, or the cloud head's job / a connector call /
      // the creator's own footage, see intakePassport) or one per URL (passports by URL).
      const byUrl: Record<string, unknown> = q.passports && typeof q.passports === "object" && !Array.isArray(q.passports) ? q.passports : {};
      const passports: Record<string, unknown> = {};
      const isPassport = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
      for (const [file, url] of Object.entries(sources)) if (isPassport(byUrl[url])) passports[file] = byUrl[url];
      const given = intakePassport(q, ctx);
      const gen = given ?? { tool: "media.importUrl" };
      delete q.__files;
      delete q.__fresh;
      delete q.__sources;
      if (!all.length) throw new Error("nothing downloaded");
      // A downloaded web page is never imported as a motion composition (that would run its scripts in
      // the viewer): it becomes a reference Claude can read. motion_create stays the explicit path.
      const pages = all.filter((f) => /\.(html?|xhtml)$/i.test(f));
      const files = all.filter((f) => !pages.includes(f));
      const refs: Reference[] = pages.length ? await engine.invoke("refs.add", { items: pages.map((f) => ({ path: f, kind: "file", role: "reference", note: "Downloaded web page (not executed). Read it, or rebuild the idea with motion_create." })) }) : [];
      if (!files.length) return { added: [], skipped: [], files: all, references: refs.map((x) => ({ id: x.id, path: x.path })), note: "The URL returned a web page, not media: saved as a reference (never executed)." };
      const r = await engine.invoke("media.import", { paths: files, report: true, __sources: sources, __downloads: fresh, gen, passports }, ctx);
      // A download that is a copy of media the project already has (the same generation fetched again)
      // is that media: the extra copy goes away and `files` names the file the project uses.
      for (const dup of (r.deduplicated || []) as { path: string; mediaId: string }[]) {
        if (!fresh.some((f) => pathKey(f) === pathKey(dup.path))) continue;
        const keep = engine.media(dup.mediaId).path;
        // The media's own file was gone and this download took its place: it is the file now, keep it.
        if (pathKey(keep) === pathKey(dup.path)) continue;
        fs.rmSync(dup.path, { force: true });
        all = all.map((f) => (pathKey(f) === pathKey(dup.path) ? keep : f));
      }
      const placed: Record<string, any>[] = [];
      if (typeof q.start === "number" || q.place === true) {
        for (const m of r.added as MediaItem[]) {
          const c: Clip = await engine.invoke("timeline.addClip", { mediaId: m.id, start: num(q.start, engine.playback.time), trackId: q.trackId });
          const rep = engine.takeReport(c);
          placed.push({ clipId: c.id, mediaId: m.id, start: c.start, duration: c.duration, track: rep?.trackName, ...(rep?.displaced ? { displaced: rep.displaced, warning: rep.warning } : {}) });
        }
      }
      return { ...r, files: all, ...(placed.length ? { placed } : {}), ...(refs.length ? { references: refs.map((x) => ({ id: x.id, path: x.path })) } : {}) };
    },
    summary: (_q, r) => (r.added.length ? `Downloaded and imported ${r.added.map((m: MediaItem) => m.name).join(", ")}` : `Saved a downloaded page as a reference`),
  });
  R("media.beats", {
    mutates: false,
    handler: async (q) => {
      const m = engine.media(q.mediaId);
      if (!m.hasAudio) throw new Error(`${m.name} has no audio`);
      const a = engine.getAnalysis(m.id);
      if (!a.beats || q.force) {
        a.beats = await analyzeBeats(m.path, { minBpm: q.minBpm, maxBpm: q.maxBpm });
        engine.emit("analysis", { mediaId: m.id, analysis: a });
      }
      return a.beats;
    },
  });
  R("montage.beatSync", {
    mutates: true,
    prepare: async (q) => {
      const music = engine.media(q.musicMediaId);
      const a = engine.getAnalysis(music.id);
      if (!a.beats && music.hasAudio) {
        a.beats = await analyzeBeats(music.path);
        engine.emit("analysis", { mediaId: music.id, analysis: a });
      }
    },
    handler: async (q) => {
      const p = engine.project;
      const music = engine.media(q.musicMediaId);
      if (!music.hasAudio) throw new Error(`${music.name} has no audio`);
      const a = engine.getAnalysis(music.id);
      if (!a.beats) a.beats = await analyzeBeats(music.path);
      const beats = a.beats;
      const ids: string[] = Array.isArray(q.mediaIds) && q.mediaIds.length ? q.mediaIds : p.media.filter((m) => m.hasVideo && m.id !== music.id && m.kind !== "motion").map((m) => m.id);
      const media = ids.map((id) => engine.media(id)).filter((m) => m.hasVideo);
      if (!media.length) throw new Error("no visual media to cut");
      const every = clamp(Math.round(num(q.beatsPerCut, 2)), 1, 16);
      const musicIn = clamp(num(q.musicIn, beats.downbeats[0] ?? 0), 0, Math.max(0, music.duration - 1));
      const start = Math.max(0, num(q.start, 0));
      const length = clamp(num(q.duration, music.duration - musicIn), 1, music.duration - musicIn);
      const grid = beats.beats.filter((b) => b >= musicIn - 0.01 && b <= musicIn + length + 0.01);
      const firstDown = beats.downbeats.find((d) => d >= musicIn - 0.01);
      const offset = firstDown !== undefined ? Math.max(0, grid.findIndex((b) => Math.abs(b - firstDown) < 0.02)) : 0;
      const cuts: number[] = [musicIn];
      for (let i = offset + every; i < grid.length; i += every) if (grid[i] - cuts[cuts.length - 1] > 0.25) cuts.push(grid[i]);
      if (musicIn + length - cuts[cuts.length - 1] > 0.3) cuts.push(musicIn + length);
      else cuts[cuts.length - 1] = musicIn + length;
      const video = q.trackId ? engine.track(q.trackId) : p.tracks.find((t) => t.kind === "video" && !t.locked) || engine.defaultTrack("video");
      engine.editable(video);
      const segs = cuts.length - 1;
      const perMedia = new Map<string, number>();
      for (let i = 0; i < segs; i++) perMedia.set(media[i % media.length].id, (perMedia.get(media[i % media.length].id) || 0) + 1);
      const used = new Map<string, number>();
      const placed: string[] = [];
      for (let i = 0; i < segs; i++) {
        const m = media[i % media.length];
        const len = cuts[i + 1] - cuts[i];
        const k = used.get(m.id) || 0;
        used.set(m.id, k + 1);
        let inPoint = 0;
        if (m.kind !== "image") {
          const count = perMedia.get(m.id) || 1;
          const scenes = engine.getAnalysis(m.id).scenes?.filter((s) => s + len < m.duration) || [];
          const room = Math.max(0, m.duration - len);
          inPoint = scenes.length >= count ? scenes[Math.floor((k * scenes.length) / count)] : count > 1 ? (room * k) / (count - 1) : Math.min(room, m.duration * 0.1);
          if (len > m.duration) inPoint = 0;
        }
        const c: Clip = await engine.invoke("timeline.addClip", { mediaId: m.id, trackId: video.id, start: start + (cuts[i] - musicIn), inPoint, duration: Math.min(len, m.kind === "image" ? len : m.duration - inPoint) });
        if (m.kind === "image" && q.kenBurns !== false) await engine.invoke("timeline.addEffect", { clipId: c.id, type: "kenburns", params: { zoomFrom: k % 2 ? 1.15 : 1, zoomTo: k % 2 ? 1 : 1.15, x: 0.5, y: 0.5 } });
        if (q.muteClips !== false && m.hasAudio) c.volume = 0;
        placed.push(c.id);
      }
      let mt = p.tracks.find((t) => t.kind === "audio" && t.name === "Music");
      if (!mt) {
        mt = { id: uid(), kind: "audio", name: "Music", muted: false, locked: false, clips: [] };
        p.tracks.push(mt);
      }
      const mc: Clip = await engine.invoke("timeline.addClip", { mediaId: music.id, trackId: mt.id, start, inPoint: musicIn, duration: length });
      mc.fadeOut = Math.min(1.5, length / 6);
      return { bpm: beats.bpm, cuts: segs, duration: r3(length), clipIds: placed, musicClipId: mc.id };
    },
    summary: (_q, r) => `Beat-synced montage: ${r.cuts} cuts at ${r.bpm} BPM (${fmt(r.duration)})`,
  });

  // ---------------- captions ----------------
  /**
   * The captions track for generated captions of `kind` covering [s, e]: the first captions track
   * (role "captions", or the legacy track named "Captions") whose other clips stay clear of [s, e],
   * else a new captions track on top. Clips the creator put on a captions track are never removed:
   * when they sit in the way, the captions go on a new track instead.
   */
  const captionsTrack = (kind: "video" | "text", s: number, e: number, generated: (c: Clip) => boolean): { track: Track; created: boolean; skipped: string[] } => {
    const p = engine.project;
    const skipped: string[] = [];
    for (const t of p.tracks) {
      if (t.kind !== kind || !isCaptionsTrack(t)) continue;
      const inWay = t.clips.some((c) => !generated(c) && c.start + c.duration > s + 1e-6 && c.start < e - 1e-6);
      if (!inWay) {
        t.role = "captions";
        return { track: t, created: false, skipped };
      }
      skipped.push(t.name);
    }
    const names = new Set(p.tracks.filter((t) => t.kind === kind).map((t) => t.name));
    let name = "Captions";
    for (let n = 2; names.has(name); n++) name = `Captions ${n}`;
    const track: Track = { id: uid(), kind, name, role: "captions", muted: false, locked: false, clips: [] };
    p.tracks.push(track);
    return { track, created: true, skipped };
  };
  const placementNote = (r: { track: Track; skipped: string[] }) => (r.skipped.length ? { note: `${r.skipped.join(", ")} holds other clips at that time (kept): captions went on ${r.track.name}` } : {});
  R("captions.generate", {
    mutates: true,
    handler: async (q) => {
      const p = engine.project;
      const words = timelineWords(engine, q.trackId);
      if (!words.length) throw new Error("No transcribed speech on the timeline: run media.transcribe on the media first");
      const groups = phrases(words, clamp(Math.round(num(q.maxWords, 3)), 1, 12), clamp(Math.round(num(q.maxChars, 28)), 8, 80));
      const upper = !!q.uppercase;
      const style = String(q.style || "clips");
      if (style === "motion") {
        const t = readTemplates(engine.templatesDir).find((x) => x.id === "captions");
        if (!t) throw new Error("captions template missing");
        const first = Math.max(0, groups[0].start - 0.1);
        const duration = groups[groups.length - 1].end - first + 0.3;
        const params: Record<string, any> = {};
        for (const [k, d] of Object.entries(t.params)) params[k] = d.default;
        Object.assign(params, q.params || {}, {
          phrases: groups.map((g) => ({ s: r3(g.start - first), e: r3(g.end - first), w: g.words.map((w) => ({ t: upper ? w.word.toUpperCase() : w.word, s: r3(w.start - first), e: r3(w.end - first) })) })),
        });
        // Replace earlier generated caption compositions.
        for (const m of p.media.filter((x) => x.kind === "motion" && x.motion?.template === "captions")) {
          for (const tr of p.tracks) tr.clips = tr.clips.filter((c) => c.mediaId !== m.id);
        }
        // Captions get their own video track on top: they cover the whole speech and would otherwise
        // overwrite titles and lower thirds on the shared overlay track (overlays never go there).
        const pick = q.targetTrackId ? { track: engine.track(q.targetTrackId), created: false, skipped: [] as string[] } : captionsTrack("video", first, first + duration, () => false);
        const ct = pick.track;
        if (ct.kind !== "video") throw new Error(`Animated captions need a video track; ${ct.name} is a ${ct.kind} track`);
        engine.editable(ct);
        const r: any = await createMotion({ name: "Captions", duration, transparent: true, params, start: first, trackId: ct.id, preview: false }, fs.readFileSync(t.file, "utf8"), "captions");
        if (r.clip) r.clip.origin = "captions";
        engine.analyzeMedia(r.media).catch(() => {});
        return { style, phrases: groups.length, mediaId: r.media.id, clipId: r.clip?.id, trackId: ct.id, trackName: ct.name, ...placementNote(pick), ...(r.displaced ? { displaced: r.displaced, warning: r.warning } : {}) };
      }
      // Caption clips from before clips carried an origin: everything on the legacy "Captions" text track.
      for (const tr of p.tracks) {
        if (tr.kind !== "text" || !isCaptionsTrack(tr) || tr.role) continue;
        tr.role = "captions";
        for (const c of tr.clips) c.origin = c.origin || "captions";
      }
      const generated = (c: Clip) => c.origin === "captions";
      const y = q.position === "top" ? 0.12 : q.position === "center" ? 0.5 : 0.84;
      const s = { ...DEFAULT_TEXT_STYLE, fontSize: Math.round(num(q.fontSize, p.height * 0.055)), y, color: q.color || "#ffffff", box: q.box !== false, boxColor: q.boxColor || "#000000a0", bold: true };
      const clips: Clip[] = groups.map((g) => ({ id: uid(), kind: "text", name: g.text.slice(0, 30), start: r3(g.start), duration: Math.max(0.2, r3(g.end - g.start)), inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [], text: { content: upper ? g.text.toUpperCase() : g.text, style: { ...s } }, origin: "captions" }));
      const cs = clips[0].start;
      const ce = Math.max(...clips.map((c) => c.start + c.duration));
      let pick: { track: Track; created: boolean; skipped: string[] };
      if (q.targetTrackId) {
        pick = { track: engine.track(q.targetTrackId), created: false, skipped: [] };
        if (pick.track.kind !== "text") throw new Error(`Caption clips need a text track; ${pick.track.name} is a ${pick.track.kind} track`);
        engine.editable(pick.track);
        pick.track.clips = pick.track.clips.filter((c) => !generated(c));
      } else {
        // Regenerating replaces the generated captions on the captions tracks, never the creator's clips.
        for (const tr of p.tracks) if (tr.kind === "text" && isCaptionsTrack(tr) && !tr.locked) tr.clips = tr.clips.filter((c) => !generated(c));
        pick = captionsTrack("text", cs, ce, generated);
        engine.editable(pick.track);
      }
      const track = pick.track;
      const overlapping = track.clips.filter((c) => clips.some((n) => c.start + c.duration > n.start + 1e-6 && c.start < n.start + n.duration - 1e-6));
      track.clips.push(...clips);
      track.clips.sort((a, b) => a.start - b.start);
      return {
        style,
        phrases: groups.length,
        trackId: track.id,
        trackName: track.name,
        ...placementNote(pick),
        ...(overlapping.length ? { warning: `${overlapping.length} clip(s) already on ${track.name} overlap the captions (kept): ${overlapping.map((c) => `"${c.name}"`).join(", ")}` } : {}),
      };
    },
    summary: (_q, r) => `Captions generated (${r.style}, ${r.phrases} phrases${r.trackName ? ` on ${r.trackName}` : ""})`,
  });

  // ---------------- raw tools: never box Claude in ----------------
  R("tools.ffmpeg", {
    // Not an edit: long renders must not block the edit queue. Imports go through their own command.
    mutates: false,
    handler: async (q, ctx) => {
      const args: string[] = Array.isArray(q.args) ? q.args.map(String) : [];
      if (!args.length) throw new Error("args required (array of ffmpeg arguments, without the ffmpeg binary)");
      const cwd = q.cwd ? path.resolve(q.cwd) : assetDir(engine, "renders");
      // Every client, every access level (note 26 §7.4: the check lives in the engine so it holds for mode A
      // too): the allowlist of options, input formats and filters, files only (never secrets, Gargona's data,
      // Claude's settings or autostart), http(s) inputs only to public addresses, and each input run with
      // -protocol_whitelist so a file that changes after this check still cannot reach anything else.
      // The Brain's Studio check (main/brain.ts) adds the project-folder rule on top.
      const check = checkFfmpegArgs(args, q.cwd ? cwd : undefined, engineFfmpegPaths(cwd));
      if (!check.ok) throw new Error(`FFmpeg: ${check.reason}. Gargona runs FFmpeg with common options on files (import from an address with media_import_url first).`);
      for (const u of check.urls) await publicOnly(u, "FFmpeg");
      fs.mkdirSync(cwd, { recursive: true });
      const before = snapshotDir(cwd);
      const { ffmpeg } = ff.findBinaries();
      const r = await new Promise<{ code: number; stderr: string }>((resolve) => {
        const child = spawn(ffmpeg, ["-hide_banner", "-nostdin", ...protectInputs(args)], { cwd, windowsHide: true });
        let err = "";
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (d: string) => {
          err += d;
          if (err.length > 200000) err = err.slice(-100000);
        });
        child.stdout.resume();
        const timer = setTimeout(() => child.kill("SIGKILL"), clamp(num(q.timeoutSec, 1800), 5, 6 * 3600) * 1000);
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code: code ?? -1, stderr: err });
        });
        child.on("error", (e) => resolve({ code: -1, stderr: String(e) }));
      });
      const after = snapshotDir(cwd);
      const outputs = [...after.entries()].filter(([n, v]) => before.get(n) !== v).map(([n]) => path.join(cwd, n));
      // New files are Gargona's own (managed once imported); a file that was there before stays the creator's.
      for (const [n] of after) if (!before.has(n)) engine.assets.markWritten(path.join(cwd, n));
      for (const a of args) if (path.isAbsolute(a) && fs.existsSync(a) && !outputs.includes(a) && args.indexOf(a) === args.length - 1) outputs.push(a);
      let imported: MediaItem[] = [];
      if (q.import && r.code === 0 && outputs.length) {
        // Passport (E2.2): made by Gargona from the project's files that FFmpeg read; it carries the
        // strictest licence of those files (a trimmed free-tariff voice stays non-commercial, note 26 §8.5).
        const inputs = [...new Set(args.filter((a, i) => args[i - 1] === "-i" || (path.isAbsolute(a) && !outputs.includes(a))).map((a) => engine.assets.byPath(path.resolve(cwd, a))?.id).filter((x): x is string => !!x))];
        const license = inheritedLicense(engine.project, inputs);
        const gen = { origin: "derived", head: "edit", tool: "tools.ffmpeg", ...(inputs.length ? { inputs } : {}), ...(license ? { license } : {}) };
        const res = await engine.dispatch("media.import", { paths: outputs.filter((o) => /\.(mp4|mov|mkv|webm|m4a|mp3|wav|flac|ogg|aac|png|jpe?g|webp|gif|html)$/i.test(o)), report: true, gen }, ctx);
        imported = res.added;
      }
      return { code: r.code, cwd, outputs, imported: imported.map((m) => ({ id: m.id, name: m.name })), log: r.stderr.trim().split(/\r?\n/).slice(-25).join("\n") };
    },
    summary: (q, r) => `ffmpeg ${(q.args || []).slice(0, 6).join(" ")} → exit ${r.code}${r.outputs.length ? `, ${r.outputs.length} file(s)` : ""}`,
  });
  R("tools.ffprobe", {
    mutates: false,
    handler: async (q) => {
      // Same rules as tools.ffmpeg for every client: a file by its full path (not secrets or settings, not a
      // playlist or manifest) opened with file access only, or a public http(s) address.
      const t = probeTarget(q.path, { peek: peekStart });
      if (t.kind === "refused") throw new Error(`FFprobe: ${t.reason}.`);
      if (t.kind === "url") await publicOnly(t.url, "FFprobe");
      else {
        const closed = closedPath(t.path);
        if (closed) throw new Error(`FFprobe: ${t.path} ${closed}.`);
      }
      const { ffprobe } = ff.findBinaries();
      const target = t.kind === "url" ? t.url : t.path;
      const r = await ff.run(ffprobe, ["-v", "error", "-protocol_whitelist", t.kind === "url" ? WEB_PROTOCOLS : FILE_PROTOCOLS, "-print_format", "json", "-show_format", "-show_streams", target]);
      if (r.code !== 0) throw new Error(r.stderr.trim().slice(-300));
      return JSON.parse(r.stdout.toString("utf8"));
    },
  });
  R("tools.workspace", {
    mutates: false,
    handler: (q) => ({ dir: assetDir(engine, String(q.sub || "").replace(/[^a-zA-Z0-9_-]/g, "") || "files") }),
  });

  // ---------------- guide (skills shipped with the app) ----------------
  R("guide.get", {
    mutates: false,
    handler: (q) => {
      const dir = engine.skillsDir;
      if (!dir || !fs.existsSync(dir)) return "Guides are not installed.";
      const topics = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, "SKILL.md")));
      const want = String(q.topic || "gargona-director");
      const hit = topics.find((t) => t === want || t === `gargona-${want}` || t.endsWith(want));
      if (!hit) return `Topics: ${topics.join(", ")}`;
      const body = fs.readFileSync(path.join(dir, hit, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "");
      return `${body}\n\n(Other guides: ${topics.filter((t) => t !== hit).join(", ")})`;
    },
  });
  void projectDuration;
}
