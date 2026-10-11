// The nervous system of Gargona: every edit (from the UI, from Claude via MCP, from anywhere)
// is a command dispatched through this Engine. It owns the project document, undo/redo,
// media analysis, export jobs and emits events for every observer.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as ff from "./ffmpeg";
import { buildRenderGraph, projectDuration } from "./render-graph";
import {
  DEFAULT_TEXT_STYLE,
  EFFECT_CATALOG,
  EXPORT_PRESETS,
  type ActivityEntry,
  type Clip,
  type Effect,
  type EffectType,
  type ExportJob,
  type MediaAnalysis,
  type MediaItem,
  type Marker,
  type PlaybackState,
  type Project,
  type Track,
  type TrackKind,
  type Transcript,
} from "../shared/types";
import { spawn, type ChildProcess } from "node:child_process";
import { registerStudio } from "./studio";
import { UZBEK_LOOKALIKES, UZBEK_STT_MODEL_SIZE, isUzbekModel, sttCacheKey, sttModelFor } from "../shared/stt";

export interface MotionFrameSpec {
  file: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  params: Record<string, any>;
  transparent: boolean;
  background?: string;
  /** Bumped when the composition or its assets change (part of the cache key). */
  version?: number;
}

export interface MotionRenderSpec extends MotionFrameSpec {
  from: number; // composition seconds
  to: number;
  renderFps?: number;
}

/** Implemented by the Electron main process (offscreen Chromium). Absent in headless use. */
export interface MotionHostLike {
  render(spec: MotionRenderSpec): Promise<string>;
  frames(spec: MotionFrameSpec, times: number[]): Promise<string[]>;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|tiff?|gif|avif)$/i;

export interface CommandContext {
  source: "ui" | "claude" | "system";
  client?: string;
}

type Handler = (params: any, ctx: CommandContext) => Promise<any> | any;
interface CommandDef {
  handler: Handler;
  mutates: boolean;
  /** Mutation that must not create an undo entry (project switches, undo/redo themselves). */
  noUndo?: boolean;
  /** Slow read-only work (analysis) done before the command enters the edit queue. */
  prepare?: (params: any) => Promise<void>;
  summary?: (params: any, result: any) => string;
}

const cloneEffects = (fx: Effect[] | undefined): Effect[] => (fx || []).map((e) => ({ ...e, id: uid(), params: { ...(e.params || {}) } }));
const cloneText = (t: Clip["text"]) => (t ? { content: t.content, style: { ...t.style } } : undefined);

const uid = () => crypto.randomBytes(6).toString("hex");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const num = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);

export function newProject(opts: Partial<Pick<Project, "name" | "width" | "height" | "fps">> = {}): Project {
  return {
    id: uid(),
    name: opts.name || "Untitled",
    width: opts.width || 1920,
    height: opts.height || 1080,
    fps: opts.fps || 30,
    media: [],
    tracks: [
      { id: uid(), kind: "video", name: "V1", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "video", name: "V2", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "audio", name: "A1", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "text", name: "T1", muted: false, locked: false, clips: [] },
    ],
    markers: [],
    modifiedAt: Date.now(),
  };
}

export class Engine extends EventEmitter {
  project: Project = newProject();
  analysis = new Map<string, MediaAnalysis>();
  playback: PlaybackState = { time: 0, playing: false };
  selection: string[] = [];
  activity: ActivityEntry[] = [];
  jobs = new Map<string, ExportJob & { abort?: () => void }>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private commands = new Map<string, CommandDef>();
  private queue: Promise<unknown> = Promise.resolve();
  private children = new Set<ChildProcess>();
  readonly cacheDir: string;
  readonly sttPython: string | null;
  readonly sttScript: string | null;
  motionHost?: MotionHostLike;
  /** Folder with SKILL.md guides (served by the guide command). */
  skillsDir?: string;
  /** Folder with motion templates (*.html with a gargona-template JSON block). */
  templatesDir?: string;

  constructor(opts: { cacheDir: string; sttPython?: string | null; sttScript?: string | null }) {
    super();
    this.cacheDir = opts.cacheDir;
    this.sttPython = opts.sttPython || null;
    this.sttScript = opts.sttScript || null;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.registerAll();
    registerStudio(this);
  }

  // ---------- plumbing ----------

  listCommands(): string[] {
    return [...this.commands.keys()];
  }

  async dispatch(method: string, params: any = {}, ctx: CommandContext = { source: "system" }): Promise<any> {
    const def = this.commands.get(method);
    if (!def) throw new Error(`Unknown command: ${method}`);
    const q = params && typeof params === "object" ? params : {};
    if (!def.mutates) return this.run(def, method, q, ctx);
    if (def.prepare) {
      try {
        await def.prepare(q);
      } catch (e: any) {
        this.log(ctx, method, `${method} failed: ${e?.message || e}`, false, q);
        throw e;
      }
    }
    // Edits run one at a time, so every undo snapshot belongs to exactly one command.
    const p = this.queue.then(() => this.run(def, method, q, ctx));
    this.queue = p.catch(() => {});
    return p;
  }

  private async run(def: CommandDef, method: string, params: any, ctx: CommandContext): Promise<any> {
    const snapshot = def.mutates ? JSON.stringify(this.project) : null;
    try {
      const result = await def.handler(params, ctx);
      if (snapshot !== null && snapshot !== JSON.stringify(this.project)) {
        this.project.modifiedAt = Date.now();
        if (!def.noUndo) {
          this.undoStack.push(snapshot);
          if (this.undoStack.length > 100) this.undoStack.shift();
          this.redoStack = [];
        }
        this.pruneSelection();
        this.emitChange();
      }
      this.log(ctx, method, def.summary ? def.summary(params, result) : method, true, params);
      return result;
    } catch (e: any) {
      if (snapshot !== null && snapshot !== JSON.stringify(this.project)) {
        // A command that failed half-way must not leave a half-applied edit behind.
        this.project = JSON.parse(snapshot);
        this.pruneSelection();
        this.emitChange();
      }
      this.log(ctx, method, `${method} failed: ${e?.message || e}`, false, params);
      throw e;
    }
  }

  private pruneSelection() {
    if (!this.selection.length) return;
    const ids = new Set<string>();
    for (const t of this.project.tracks) for (const c of t.clips) ids.add(c.id);
    const next = this.selection.filter((id) => ids.has(id));
    if (next.length !== this.selection.length) this.setSelection(next);
  }

  /** Stop background work (exports, transcription) when the app quits. */
  shutdown() {
    for (const j of this.jobs.values()) if (j.status === "running") j.abort?.();
    for (const c of this.children) {
      try {
        c.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
    this.children.clear();
  }

  /** Keep the frames cache (looks, samples, UI screenshots) bounded. */
  pruneFrames(keep = 300) {
    const dir = path.join(this.cacheDir, "frames");
    try {
      const files = fs
        .readdirSync(dir)
        .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const f of files.slice(keep)) fs.rmSync(path.join(dir, f.n), { force: true });
    } catch {
      /* ignore */
    }
  }

  editable(t: Track) {
    if (t.locked) throw new Error(`Track ${t.name} is locked`);
  }

  /** Cached silence detection keyed by its parameters. */
  private async silencesFor(m: MediaItem, noiseDb: number, minDuration: number) {
    const a = this.getAnalysis(m.id);
    const key = `${noiseDb}|${minDuration}`;
    if (a.silences && a.silenceKey === key) return a.silences;
    const ranges = await ff.detectSilence(m.path, noiseDb, minDuration);
    a.silences = ranges;
    a.silenceKey = key;
    this.emit("analysis", { mediaId: m.id, analysis: a });
    return ranges;
  }

  /** Clips (and their media) that silence cutting works on: unlocked, non-text, with audio. */
  private silenceTargets(q: any): { clips: { clip: Clip; track: Track }[]; media: MediaItem[] } {
    const clips: { clip: Clip; track: Track }[] = [];
    if (q.clipId) {
      const f = this.findClip(q.clipId);
      this.editable(f.track);
      clips.push(f);
    } else {
      for (const t of this.project.tracks) {
        if (t.locked || t.kind === "text") continue;
        for (const c of t.clips) if (c.mediaId && (!q.mediaId || c.mediaId === q.mediaId) && (q.mediaId || c.kind === "video" || !!q.includeAudioTracks)) clips.push({ clip: c, track: t });
      }
    }
    const media: MediaItem[] = [];
    const out = clips.filter(({ clip }) => {
      const m = this.project.media.find((x) => x.id === clip.mediaId);
      if (!m || !m.hasAudio) return false;
      if (!media.includes(m)) media.push(m);
      return true;
    });
    return { clips: out, media };
  }

  /** Ripple-cut the same merged timeline ranges from every given track, then shift markers once. */
  private async applyCuts(trackIds: Iterable<string>, ranges: { start: number; end: number }[]): Promise<{ cuts: number; removedSeconds: number }> {
    const sorted = ranges.filter((r) => r.end - r.start > 0.01).sort((a, b) => a.start - b.start);
    const merged: { start: number; end: number }[] = [];
    for (const r of sorted) {
      const last = merged[merged.length - 1];
      if (last && r.start <= last.end + 0.01) last.end = Math.max(last.end, r.end);
      else merged.push({ ...r });
    }
    const ids = [...trackIds];
    let removed = 0;
    for (const c of merged.reverse()) {
      for (const tid of ids) await this.dispatchInner("timeline.removeRange", { trackId: tid, start: c.start, end: c.end, ripple: true, shiftMarkers: false });
      for (const m of this.project.markers) {
        if (m.time >= c.end) m.time -= c.end - c.start;
        else if (m.time > c.start) m.time = c.start;
      }
      removed += c.end - c.start;
    }
    return { cuts: merged.length, removedSeconds: removed };
  }

  private log(ctx: CommandContext, method: string, summary: string, ok: boolean, params?: any) {
    if (method === "playback.state" || method === "playback.report" || method === "project.get" || method === "project.summary" || method === "media.list" || method === "export.status" || method === "export.presets" || method === "editor.capabilities") return;
    const target = params && typeof params === "object" ? { clipId: params.clipId || (Array.isArray(params.clipIds) ? params.clipIds[0] : undefined), trackId: params.trackId, mediaId: params.mediaId } : undefined;
    const entry: ActivityEntry = { id: uid(), at: Date.now(), source: ctx.source, client: ctx.client, method, summary, ok, target: target && (target.clipId || target.trackId || target.mediaId) ? target : undefined };
    this.activity.push(entry);
    if (this.activity.length > 500) this.activity.shift();
    this.emit("activity", entry);
  }

  emitChange() {
    this.emit("change", this.project);
  }

  setSelection(ids: string[]) {
    this.selection = ids;
    this.emit("selection", this.selection);
  }

  /** Map a source-time range of a clip onto the timeline (null when outside the clip). */
  srcToTimeline(clip: Clip, s: number, e: number): { start: number; end: number } | null {
    const srcStart = clip.inPoint;
    const srcEnd = clip.inPoint + clip.duration * clip.speed;
    const a = Math.max(s, srcStart);
    const b = Math.min(e, srcEnd);
    if (b <= a) return null;
    return { start: clip.start + (a - clip.inPoint) / clip.speed, end: clip.start + (b - clip.inPoint) / clip.speed };
  }

  private register(name: string, def: CommandDef) {
    this.commands.set(name, def);
  }

  /** Extension point used by studio modules (storyboard, references, motion...). */
  registerCommand(name: string, def: { handler: Handler; mutates: boolean; noUndo?: boolean; prepare?: (params: any) => Promise<void>; summary?: (params: any, result: any) => string }) {
    this.commands.set(name, def);
  }

  /** Run a command inside another one (no logging, no extra undo entry). */
  invoke(method: string, params: any) {
    return this.dispatchInner(method, params);
  }

  /** Composition spec for a motion media item. */
  motionSpec(m: MediaItem): MotionFrameSpec {
    if (m.kind !== "motion" || !m.motion) throw new Error(`${m.name} is not a motion composition`);
    return { file: m.path, width: m.width || this.project.width, height: m.height || this.project.height, fps: m.fps || this.project.fps, duration: m.duration, params: m.motion.params || {}, transparent: m.motion.transparent !== false, background: m.motion.background, version: m.motion.version };
  }

  /**
   * Replace motion clips by pre-rendered ProRes files so the FFmpeg graph can composite them.
   * Only the composition time actually needed for [range] is rendered (cached by content).
   */
  async prepareMotion(project: Project, range: { start: number; end: number }): Promise<Project> {
    const motionIds = new Set(project.media.filter((m) => m.kind === "motion").map((m) => m.id));
    if (!motionIds.size) return project;
    const p: Project = JSON.parse(JSON.stringify(project));
    for (const t of p.tracks) {
      if (t.kind !== "video" || t.muted) continue;
      for (const c of t.clips) {
        if (!c.mediaId || !motionIds.has(c.mediaId)) continue;
        if (!(c.start < range.end && c.start + c.duration > range.start)) continue;
        if (!this.motionHost) throw new Error("Motion compositions are rendered by the Gargona app: open the editor and retry.");
        const m = p.media.find((x) => x.id === c.mediaId)!;
        const spec = this.motionSpec(m);
        const skipped = Math.max(range.start, c.start) - c.start;
        const segEnd = Math.min(range.end, c.start + c.duration) - c.start;
        const needFrom = skipped > 0 && (c.fadeIn > 0 || c.fadeOut > 0) ? 0 : skipped;
        const frame = 1 / Math.max(1, project.fps);
        const a = clamp(c.inPoint + needFrom * c.speed, 0, spec.duration);
        const b = clamp(c.inPoint + segEnd * c.speed + frame * c.speed * 2, a + frame, spec.duration);
        const renderFps = project.fps / Math.min(1, c.speed);
        const file = await this.motionHost.render({ ...spec, from: a, to: b, renderFps });
        const vid = `motion-render:${c.id}`;
        p.media.push({ ...m, id: vid, path: file, kind: "av", duration: b - a, fps: renderFps, hasAudio: false, hasVideo: true });
        c.mediaId = vid;
        c.inPoint = c.inPoint - a;
      }
    }
    return p;
  }

  // ---------- lookups ----------

  media(id: string): MediaItem {
    const m = this.project.media.find((m) => m.id === id);
    if (!m) throw new Error(`Media not found: ${id}`);
    return m;
  }

  track(id: string): Track {
    const t = this.project.tracks.find((t) => t.id === id);
    if (!t) throw new Error(`Track not found: ${id}`);
    return t;
  }

  findClip(id: string): { clip: Clip; track: Track } {
    for (const t of this.project.tracks) {
      const c = t.clips.find((c) => c.id === id);
      if (c) return { clip: c, track: t };
    }
    throw new Error(`Clip not found: ${id}`);
  }

  defaultTrack(kind: TrackKind): Track {
    let t = this.project.tracks.find((t) => t.kind === kind && !t.locked);
    if (!t) {
      t = { id: uid(), kind, name: `${kind[0].toUpperCase()}${this.project.tracks.filter((x) => x.kind === kind).length + 1}`, muted: false, locked: false, clips: [] };
      this.project.tracks.push(t);
    }
    return t;
  }

  trackEnd(t: Track): number {
    return t.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  }

  private sortTrack(t: Track) {
    t.clips.sort((a, b) => a.start - b.start);
  }

  /** Remove overlap: clips on a track that overlap `clip` are trimmed/split around it. */
  resolveOverlaps(t: Track, clip: Clip) {
    const s = clip.start;
    const e = clip.start + clip.duration;
    const next: Clip[] = [];
    for (const c of t.clips) {
      if (c.id === clip.id) {
        next.push(c);
        continue;
      }
      const cs = c.start;
      const ce = c.start + c.duration;
      if (ce <= s || cs >= e) {
        next.push(c);
        continue;
      }
      if (cs < s) {
        const left = { ...c, id: c.id, duration: s - cs, fadeOut: 0 };
        next.push(left);
      }
      if (ce > e) {
        const skipped = e - cs;
        const split = cs < s;
        const right: Clip = { ...c, id: split ? uid() : c.id, start: e, duration: ce - e, inPoint: c.inPoint + skipped * c.speed, fadeIn: 0, effects: split ? cloneEffects(c.effects) : c.effects, text: split ? cloneText(c.text) : c.text };
        next.push(right);
      }
    }
    t.clips = next;
    this.sortTrack(t);
  }

  // ---------- media cache ----------

  mediaCacheDir(m: MediaItem): string {
    let stamp = "";
    try {
      const st = fs.statSync(m.path);
      stamp = `${st.size}-${Math.floor(st.mtimeMs)}`;
    } catch {
      /* ignore */
    }
    const h = crypto.createHash("sha1").update(m.path + stamp).digest("hex").slice(0, 16);
    return path.join(this.cacheDir, h);
  }

  getAnalysis(id: string): MediaAnalysis {
    let a = this.analysis.get(id);
    if (!a) {
      a = {};
      this.analysis.set(id, a);
    }
    return a;
  }

  async analyzeMedia(m: MediaItem) {
    const dir = this.mediaCacheDir(m);
    fs.mkdirSync(dir, { recursive: true });
    const a = this.getAnalysis(m.id);
    const tasks: Promise<unknown>[] = [];
    if (m.kind === "image") {
      try {
        const thumb = path.join(dir, "thumb.jpg");
        if (!fs.existsSync(thumb)) await ff.thumbnail(m.path, 0, thumb, 180);
        a.thumbnail = thumb;
        this.emit("analysis", { mediaId: m.id, analysis: a });
      } catch (e: any) {
        this.emit("warn", `thumbnail ${m.name}: ${e.message}`);
      }
      return;
    }
    if (m.kind === "motion") {
      if (!this.motionHost) return;
      try {
        const spec = this.motionSpec(m);
        const count = clamp(Math.ceil(m.duration * 2), 2, 40);
        const step = m.duration / count;
        const times = Array.from({ length: count }, (_, i) => Math.min(m.duration - 0.001, (i + 0.5) * step));
        const frames = await this.motionHost.frames(spec, times);
        const stripDir = path.join(dir, `motion_v${m.motion?.version || 1}`);
        fs.mkdirSync(stripDir, { recursive: true });
        const { ffmpeg } = ff.findBinaries();
        for (let i = 0; i < frames.length; i++) {
          const out = path.join(stripDir, `${String(i + 1).padStart(4, "0")}.jpg`);
          // Thumbnails show the composition over the checker so transparent graphics stay visible.
          await ff.run(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x1d1d21:s=${spec.width}x${spec.height}`, "-i", frames[i], "-filter_complex", "[0][1]overlay=format=auto,scale=-2:90", "-frames:v", "1", "-update", "1", "-q:v", "5", out]);
        }
        a.filmstrip = { dir: stripDir, step, count: frames.length, ext: "jpg" };
        a.thumbnail = path.join(stripDir, `${String(Math.min(frames.length, Math.max(1, Math.round(frames.length * 0.6)))).padStart(4, "0")}.jpg`);
        this.emit("analysis", { mediaId: m.id, analysis: a });
      } catch (e: any) {
        this.emit("warn", `motion preview ${m.name}: ${e.message}`);
      }
      return;
    }
    if (m.hasVideo) {
      tasks.push(
        (async () => {
          const thumb = path.join(dir, "thumb.jpg");
          if (!fs.existsSync(thumb)) await ff.thumbnail(m.path, Math.min(1, m.duration / 2), thumb, 180);
          a.thumbnail = thumb;
          this.emit("analysis", { mediaId: m.id, analysis: a });
        })().catch((e) => this.emit("warn", `thumbnail ${m.name}: ${e.message}`)),
      );
      tasks.push(
        (async () => {
          const stripDir = path.join(dir, "strip");
          const meta = path.join(dir, "strip.json");
          let cached: any = null;
          try {
            if (fs.existsSync(meta)) cached = JSON.parse(fs.readFileSync(meta, "utf8"));
          } catch {
            cached = null;
          }
          if (cached && cached.count > 0) {
            a.filmstrip = { ...cached, dir: stripDir };
          } else {
            const r = await ff.filmstrip(m.path, m.duration, stripDir);
            a.filmstrip = { dir: stripDir, ...r };
            fs.writeFileSync(meta, JSON.stringify(a.filmstrip));
          }
          this.emit("analysis", { mediaId: m.id, analysis: a });
        })().catch((e) => this.emit("warn", `filmstrip ${m.name}: ${e.message}`)),
      );
    }
    if (m.hasAudio) {
      tasks.push(
        (async () => {
          const wf = path.join(dir, "waveform.json");
          let cached: any = null;
          try {
            if (fs.existsSync(wf)) cached = JSON.parse(fs.readFileSync(wf, "utf8"));
          } catch {
            cached = null;
          }
          if (cached && Array.isArray(cached.peaks)) {
            a.waveform = cached.peaks;
            a.waveformRate = cached.rate || 50;
          } else {
            const peaks = await ff.waveform(m.path, 50);
            a.waveform = peaks;
            a.waveformRate = 50;
            fs.writeFileSync(wf, JSON.stringify({ rate: 50, peaks }));
          }
          this.emit("analysis", { mediaId: m.id, analysis: a });
        })().catch((e) => this.emit("warn", `waveform ${m.name}: ${e.message}`)),
      );
    }
    await Promise.all(tasks);
  }

  // ---------- summary for Claude ----------

  summary(): string {
    const p = this.project;
    const dur = projectDuration(p);
    const L: string[] = [];
    L.push(`Project "${p.name}" ${p.width}x${p.height} @${p.fps}fps, duration ${fmt(dur)}${p.path ? `, file ${p.path}` : " (unsaved)"}`);
    L.push(`Playhead ${fmt(this.playback.time)}${this.playback.playing ? " (playing)" : ""}; selection: ${this.selection.join(", ") || "none"}`);
    L.push(`Media (${p.media.length}):`);
    for (const m of p.media) {
      const a = this.analysis.get(m.id);
      const kind = m.kind === "motion" ? ` MOTION${m.motion?.template ? `(${m.motion.template})` : ""}` : m.kind === "image" ? " IMAGE" : "";
      L.push(`  [${m.id}]${kind} ${m.name} ${m.kind === "image" ? "" : fmt(m.duration)} ${m.hasVideo ? `${m.width}x${m.height}${m.kind === "image" ? "" : `@${m.fps.toFixed(2)}`}` : "audio-only"}${m.hasAudio || m.kind !== "av" ? "" : " (no audio)"}${a?.silences ? ` silences:${a.silences.length}` : ""}${a?.scenes ? ` scenes:${a.scenes.length}` : ""}${a?.transcript ? " transcribed" : ""} path=${m.path}`);
    }
    L.push(`Tracks (${p.tracks.length}):`);
    for (const t of p.tracks) {
      L.push(`  [${t.id}] ${t.name} ${t.kind}${t.muted ? " MUTED" : ""}${t.locked ? " LOCKED" : ""} — ${t.clips.length} clips`);
      for (const c of [...t.clips].sort((a, b) => a.start - b.start)) {
        const fx = c.effects.length ? ` fx:[${c.effects.map((e) => `${e.type}#${e.id}`).join(",")}]` : "";
        const extra = c.kind === "text" ? ` text="${(c.text?.content || "").slice(0, 40)}"` : ` src=${c.mediaId} in=${fmt(c.inPoint)}`;
        const props = `${c.speed !== 1 ? ` speed=${c.speed}` : ""}${c.volume !== 1 ? ` vol=${c.volume}` : ""}${c.fadeIn ? ` fadeIn=${c.fadeIn}` : ""}${c.fadeOut ? ` fadeOut=${c.fadeOut}` : ""}`;
        L.push(`    [${c.id}] ${fmt(c.start)}–${fmt(c.start + c.duration)} (${fmt(c.duration)}) "${c.name}"${extra}${props}${fx}`);
      }
    }
    if (p.markers.length) {
      L.push("Markers:");
      for (const m of p.markers) L.push(`  [${m.id}] ${fmt(m.time)} ${m.label}`);
    }
    const sb = p.storyboard;
    if (sb && sb.shots.length) {
      L.push(`Storyboard (${sb.shots.length} shots${sb.format ? `, ${sb.format}` : ""}): ${sb.brief.slice(0, 160)}`);
      for (const s of sb.shots) L.push(`  [${s.id}] ${s.status.toUpperCase()} ${s.kind} ${fmt(s.duration)} "${s.title}"${s.clipId ? ` clip=${s.clipId}` : ""}${s.mediaId ? ` media=${s.mediaId}` : ""}`);
    }
    const open = (p.notes || []).filter((n) => n.status === "open");
    if (open.length) {
      L.push(`Open review notes (${open.length}):`);
      for (const n of open) L.push(`  [${n.id}] at ${fmt(n.time)}${n.region ? ` region x=${n.region.x.toFixed(2)} y=${n.region.y.toFixed(2)} w=${n.region.w.toFixed(2)} h=${n.region.h.toFixed(2)}` : ""}: ${n.text}`);
    }
    if (p.references?.length) L.push(`References: ${p.references.length} (${[...new Set(p.references.map((r) => r.role || r.kind))].join(", ")}) — use refs_list`);
    if (p.brand && Object.keys(p.brand).length) L.push(`Brand: ${JSON.stringify(p.brand).slice(0, 200)}`);
    const ducked = p.tracks.filter((t) => t.duck).map((t) => t.name);
    if (ducked.length) L.push(`Ducked under voice on export: ${ducked.join(", ")}`);
    const jobs = [...this.jobs.values()];
    if (jobs.length) L.push(`Export jobs: ${jobs.map((j) => `${j.id}:${j.status} ${(j.progress * 100).toFixed(0)}%`).join(", ")}`);
    return L.join("\n");
  }

  // ---------- commands ----------

  private registerAll() {
    const R = (name: string, def: CommandDef) => this.register(name, def);

    // --- project ---
    R("project.get", { mutates: false, handler: () => this.project });
    R("project.summary", { mutates: false, handler: () => this.summary() });
    R("project.new", {
      mutates: true,
      noUndo: true,
      handler: (q) => {
        this.project = newProject({ name: q.name, width: q.width, height: q.height, fps: q.fps });
        this.undoStack = [];
        this.redoStack = [];
        this.setSelection([]);
        return this.project;
      },
      summary: (q) => `New project "${q.name || "Untitled"}"`,
    });
    R("project.settings", {
      mutates: true,
      handler: (q) => {
        if (q.name) this.project.name = String(q.name);
        if (q.width) this.project.width = Math.round(q.width);
        if (q.height) this.project.height = Math.round(q.height);
        if (q.fps) this.project.fps = q.fps;
        if (typeof q.speechLanguage === "string") {
          const lang = q.speechLanguage.trim().toLowerCase();
          if (lang) this.project.speechLanguage = lang;
          else delete this.project.speechLanguage;
        }
        return this.project;
      },
      summary: (q) => `Project settings ${JSON.stringify(q)}`,
    });
    R("project.open", {
      mutates: true,
      noUndo: true,
      handler: async (q) => {
        if (!q.path || typeof q.path !== "string") throw new Error("path required");
        let raw = fs.readFileSync(q.path, "utf8");
        if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
        const p = normalizeProject(JSON.parse(raw));
        p.path = q.path;
        this.project = p;
        this.undoStack = [];
        this.redoStack = [];
        this.setSelection([]);
        for (const m of p.media) this.analyzeMedia(m).catch(() => {});
        return this.project;
      },
      summary: (q) => `Opened ${q.path}`,
    });
    R("project.save", {
      mutates: false,
      handler: (q) => {
        const target = q.path || this.project.path;
        if (!target) throw new Error("No path given and project has never been saved");
        this.project.path = target;
        // Atomic write: a crash mid-save never leaves a truncated project file.
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.project, null, 2));
        fs.renameSync(tmp, target);
        this.emitChange();
        return { path: target };
      },
      summary: (_q, r) => `Saved ${r.path}`,
    });

    // --- media ---
    R("media.list", { mutates: false, handler: () => this.project.media });
    R("media.import", {
      mutates: true,
      handler: async (q) => {
        const rawPaths: string[] = (Array.isArray(q.paths) ? q.paths : [q.path]).filter((x: any) => typeof x === "string" && x.trim());
        if (!rawPaths.length) throw new Error("paths required");
        const seen = new Set<string>();
        const paths = rawPaths.filter((x) => {
          const k = path.resolve(x).toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        // Probe everything first so a bad file leaves the project untouched (atomic import).
        const probed: (MediaItem | { existing: MediaItem })[] = [];
        const errors: string[] = [];
        for (const raw of paths) {
          const pth = path.resolve(String(raw));
          if (!fs.existsSync(pth) || fs.statSync(pth).isDirectory()) {
            errors.push(`not a file: ${pth}`);
            continue;
          }
          const existing = this.project.media.find((m) => m.path.toLowerCase() === pth.toLowerCase());
          if (existing) {
            probed.push({ existing });
            continue;
          }
          try {
            if (/\.html?$/i.test(pth)) {
              probed.push({ id: uid(), path: pth, name: path.basename(pth), duration: num(q.duration, 5), width: this.project.width, height: this.project.height, fps: this.project.fps, hasVideo: true, hasAudio: false, kind: "motion", motion: { transparent: true, params: {}, version: 1 } });
              continue;
            }
            const info = await ff.probe(pth);
            if (!info.hasVideo && !info.hasAudio) throw new Error("no audio or video streams");
            if (IMAGE_EXT.test(pth) || (info.hasVideo && !info.hasAudio && (info.duration <= 0.05 || /^(png|mjpeg|webp|bmp|tiff|gif)$/i.test(info.codec || "") && info.duration < 0.5))) {
              probed.push({ id: uid(), ...info, duration: 3600, fps: this.project.fps, kind: "image" });
            } else probed.push({ id: uid(), ...info, kind: "av" });
          } catch (e: any) {
            errors.push(`${path.basename(pth)}: ${e?.message || e}`);
          }
        }
        if (!probed.length && errors.length) throw new Error(errors.join("; "));
        const added: MediaItem[] = [];
        for (const it of probed) {
          if ("existing" in it) {
            added.push(it.existing);
            continue;
          }
          this.project.media.push(it);
          added.push(it);
          this.analyzeMedia(it).catch(() => {});
        }
        if (errors.length) this.emit("warn", `Skipped: ${errors.join("; ")}`);
        return q.report ? { added, skipped: errors } : added;
      },
      summary: (_q, r) => `Imported ${(Array.isArray(r) ? r : r.added).map((m: MediaItem) => m.name).join(", ")}`,
    });
    R("media.remove", {
      mutates: true,
      handler: (q) => {
        this.project.media = this.project.media.filter((m) => m.id !== q.mediaId);
        const gone = new Set<string>();
        for (const t of this.project.tracks) {
          for (const c of t.clips) if (c.mediaId === q.mediaId) gone.add(c.id);
          t.clips = t.clips.filter((c) => c.mediaId !== q.mediaId);
        }
        if (this.selection.some((id) => gone.has(id))) this.setSelection(this.selection.filter((id) => !gone.has(id)));
        return { ok: true };
      },
      summary: (q) => `Removed media ${q.mediaId}`,
    });
    R("media.silence", {
      mutates: false,
      handler: async (q) => {
        const m = this.media(q.mediaId);
        if (!m.hasAudio) throw new Error(`${m.name} has no audio`);
        return this.silencesFor(m, num(q.noiseDb, -30), num(q.minDuration, 0.5));
      },
      summary: (q, r) => `Silence detection on ${q.mediaId}: ${r.length} ranges`,
    });
    R("media.scenes", {
      mutates: false,
      handler: async (q) => {
        const m = this.media(q.mediaId);
        if (!m.hasVideo) throw new Error(`${m.name} has no video`);
        const times = await ff.detectScenes(m.path, num(q.threshold, 0.4));
        this.getAnalysis(m.id).scenes = times;
        this.emit("analysis", { mediaId: m.id, analysis: this.getAnalysis(m.id) });
        return times;
      },
      summary: (q, r) => `Scene detection on ${q.mediaId}: ${r.length} cuts`,
    });
    R("media.frames", {
      mutates: false,
      handler: async (q) => {
        const m = this.media(q.mediaId);
        if (!m.hasVideo) throw new Error("Media has no video");
        let times: number[] = Array.isArray(q.times) ? q.times.map(Number) : [];
        if (!times.length) {
          const n = clamp(Math.round(num(q.count, 6)), 1, 24);
          times = m.kind === "image" ? [0] : Array.from({ length: n }, (_, i) => ((i + 0.5) * m.duration) / n);
        }
        if (m.kind === "motion") return this.invoke("motion.look", { mediaId: m.id, times });
        const dir = path.join(this.cacheDir, "frames");
        fs.mkdirSync(dir, { recursive: true });
        const out: { time: number; path: string }[] = [];
        for (const t of times) {
          const pth = path.join(dir, `${m.id}_${Math.round(t * 1000)}.jpg`);
          await ff.thumbnail(m.path, clamp(t, 0, Math.max(0, m.duration - 0.05)), pth, Math.round(num(q.maxWidth, 640) * 0.5625));
          out.push({ time: t, path: pth });
        }
        this.pruneFrames();
        return out;
      },
      summary: (q, r) => `Sampled ${r.length} frames from ${q.mediaId}`,
    });

    // --- timeline ---
    R("timeline.look", {
      mutates: false,
      handler: async (q) => {
        const dur = projectDuration(this.project);
        const time = clamp(num(q.time, this.playback.time), 0, Math.max(0, dur - 0.001));
        const dir = path.join(this.cacheDir, "frames");
        fs.mkdirSync(dir, { recursive: true });
        const pth = path.join(dir, `look_${Date.now()}_${uid()}.jpg`);
        const frame = 1 / Math.max(1, this.project.fps || 30);
        const lookRange = { start: time, end: time + Math.max(frame, 0.04) };
        const prepared = await this.prepareMotion(this.project, lookRange);
        const g = buildRenderGraph(prepared, { range: lookRange, videoOnly: true, outputWidth: clamp(num(q.maxWidth, 960), 64, 3840) });
        try {
          const { ffmpeg } = ff.findBinaries();
          const r = await ff.run(ffmpeg, ["-y", "-v", "error", ...g.args, "-frames:v", "1", "-update", "1", "-q:v", "4", pth]);
          if (r.code !== 0 || !fs.existsSync(pth)) throw new Error(`frame render failed: ${r.stderr.trim().slice(-400)}`);
        } finally {
          g.temp.cleanup();
        }
        this.pruneFrames();
        return { time, path: pth };
      },
      summary: (q) => `Looked at timeline ${fmt(num(q.time, this.playback.time))}`,
    });
    R("timeline.addTrack", {
      mutates: true,
      handler: (q) => {
        const kind: TrackKind = q.kind || "video";
        const t: Track = { id: uid(), kind, name: q.name || `${kind[0].toUpperCase()}${this.project.tracks.filter((x) => x.kind === kind).length + 1}`, muted: false, locked: false, clips: [] };
        this.project.tracks.push(t);
        return t;
      },
      summary: (_q, r) => `Added track ${r.name}`,
    });
    R("timeline.removeTrack", {
      mutates: true,
      handler: (q) => {
        this.project.tracks = this.project.tracks.filter((t) => t.id !== q.trackId);
        return { ok: true };
      },
      summary: (q) => `Removed track ${q.trackId}`,
    });
    R("timeline.setTrack", {
      mutates: true,
      handler: (q) => {
        const t = this.track(q.trackId);
        const patch = q.patch || q;
        if (typeof patch.muted === "boolean") t.muted = patch.muted;
        if (typeof patch.locked === "boolean") t.locked = patch.locked;
        if (typeof patch.name === "string") t.name = patch.name;
        if (typeof patch.duck === "boolean") t.duck = patch.duck;
        return t;
      },
      summary: (q) => `Track ${q.trackId} updated`,
    });
    R("timeline.addClip", {
      mutates: true,
      handler: (q) => {
        const m = this.media(q.mediaId);
        const kind = m.hasVideo ? "video" : "audio";
        const videoTracks = this.project.tracks.filter((t) => t.kind === "video" && !t.locked);
        const track = q.trackId ? this.track(q.trackId) : m.kind === "motion" && m.motion?.transparent !== false && videoTracks.length > 1 ? videoTracks[videoTracks.length - 1] : this.defaultTrack(kind);
        this.editable(track);
        if (track.kind === "text") throw new Error("Cannot add media to a text track");
        if (track.kind === "video" && !m.hasVideo) throw new Error("Audio-only media must go on an audio track");
        const inPoint = m.kind === "image" ? 0 : clamp(num(q.inPoint, 0), 0, m.duration);
        const speed = m.kind === "image" ? 1 : clamp(num(q.speed, 1), 0.1, 20);
        const maxDur = (m.duration - inPoint) / speed;
        const duration = clamp(num(q.duration, m.kind === "image" ? 4 : maxDur), 0.04, maxDur);
        const start = Math.max(0, num(q.start, this.trackEnd(track)));
        const clip: Clip = { id: uid(), kind: track.kind === "audio" ? "audio" : "video", name: q.name || m.name, mediaId: m.id, start, duration, inPoint, speed, volume: 1, fadeIn: 0, fadeOut: 0, effects: [] };
        track.clips.push(clip);
        this.resolveOverlaps(track, clip);
        return clip;
      },
      summary: (_q, r) => `Added clip "${r.name}" at ${fmt(r.start)} (${fmt(r.duration)})`,
    });
    R("timeline.addText", {
      mutates: true,
      handler: (q) => {
        const track = q.trackId ? this.track(q.trackId) : this.defaultTrack("text");
        this.editable(track);
        if (track.kind !== "text") throw new Error("Text must go on a text track");
        const start = Math.max(0, num(q.start, this.playback.time));
        const duration = clamp(num(q.duration, 3), 0.1, 36000);
        const style = { ...DEFAULT_TEXT_STYLE, ...(q.style || {}) };
        const clip: Clip = { id: uid(), kind: "text", name: String(q.content || "Text").slice(0, 30), start, duration, inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [], text: { content: String(q.content ?? ""), style } };
        track.clips.push(clip);
        this.resolveOverlaps(track, clip);
        return clip;
      },
      summary: (q, r) => `Added text "${String(q.content).slice(0, 30)}" at ${fmt(r.start)}`,
    });
    R("timeline.splitClip", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const time = num(q.time, this.playback.time);
        if (time <= clip.start + 0.01 || time >= clip.start + clip.duration - 0.01) throw new Error("Split time is outside the clip");
        const leftDur = time - clip.start;
        const right: Clip = { ...clip, id: uid(), start: time, duration: clip.duration - leftDur, inPoint: clip.inPoint + leftDur * clip.speed, fadeIn: 0, effects: cloneEffects(clip.effects), text: cloneText(clip.text) };
        clip.duration = leftDur;
        clip.fadeOut = 0;
        track.clips.push(right);
        this.sortTrack(track);
        return { left: clip, right };
      },
      summary: (q) => `Split clip ${q.clipId} at ${fmt(num(q.time, this.playback.time))}`,
    });
    R("timeline.splitAll", {
      mutates: true,
      handler: async (q) => {
        const time = num(q.time, this.playback.time);
        const out: any[] = [];
        for (const t of this.project.tracks) {
          if (t.locked) continue;
          for (const c of [...t.clips]) {
            if (time > c.start + 0.01 && time < c.start + c.duration - 0.01) out.push(await this.dispatchInner("timeline.splitClip", { clipId: c.id, time }));
          }
        }
        return out;
      },
      summary: (q) => `Split all tracks at ${fmt(num(q.time, this.playback.time))}`,
    });
    R("timeline.removeClip", {
      mutates: true,
      handler: (q) => {
        const ids: string[] = [...new Set<string>((Array.isArray(q.clipIds) ? q.clipIds : [q.clipId]).filter(Boolean).map(String))];
        if (!ids.length) throw new Error("clipIds required");
        // Resolve everything first: unknown ids fail before anything is mutated; locked tracks are skipped.
        const found = ids.map((id) => this.findClip(id)).filter((f) => !f.track.locked);
        const removed: string[] = [];
        for (const { clip, track } of found) {
          track.clips = track.clips.filter((c) => c.id !== clip.id);
          if (q.ripple) for (const c of track.clips) if (c.start >= clip.start + clip.duration - 0.001) c.start -= clip.duration;
          removed.push(clip.id);
        }
        if (this.selection.some((s) => removed.includes(s))) this.setSelection(this.selection.filter((s) => !removed.includes(s)));
        return { removed, skippedLocked: ids.length - found.length };
      },
      summary: (q) => `Removed clip(s) ${(q.clipIds || [q.clipId]).join(", ")}${q.ripple ? " (ripple)" : ""}`,
    });
    R("timeline.removeRange", {
      mutates: true,
      handler: (q) => {
        const start = num(q.start, 0);
        const end = num(q.end, 0);
        if (end <= start) throw new Error("end must be greater than start");
        const ripple = q.ripple !== false;
        const shiftMarkers = typeof q.shiftMarkers === "boolean" ? q.shiftMarkers : !q.trackId;
        if (q.trackId) this.editable(this.track(q.trackId));
        const tracks = q.trackId ? [this.track(q.trackId)] : this.project.tracks.filter((t) => !t.locked);
        for (const t of tracks) {
          const next: Clip[] = [];
          for (const c of t.clips) {
            const cs = c.start;
            const ce = c.start + c.duration;
            if (ce <= start || cs >= end) {
              next.push(c);
              continue;
            }
            if (cs < start) next.push({ ...c, duration: start - cs, fadeOut: 0 });
            if (ce > end) {
              const skipped = end - cs;
              const split = cs < start;
              next.push({ ...c, id: split ? uid() : c.id, start: end, duration: ce - end, inPoint: c.inPoint + skipped * c.speed, fadeIn: 0, effects: split ? cloneEffects(c.effects) : c.effects, text: split ? cloneText(c.text) : c.text });
            }
          }
          if (ripple) for (const c of next) if (c.start >= end - 0.001) c.start -= end - start;
          t.clips = next;
          this.sortTrack(t);
        }
        if (ripple && shiftMarkers)
          for (const m of this.project.markers) {
            if (m.time >= end) m.time -= end - start;
            else if (m.time > start) m.time = start;
          }
        return { ok: true };
      },
      summary: (q) => `Removed range ${fmt(q.start)}–${fmt(q.end)}${q.ripple === false ? "" : " (ripple)"}`,
    });
    R("timeline.moveClip", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        let target = track;
        if (q.trackId && q.trackId !== track.id) {
          target = this.track(q.trackId);
          this.editable(target);
          if (target.kind !== track.kind && !(target.kind === "video" && clip.kind === "video")) throw new Error(`Cannot move a ${clip.kind} clip to a ${target.kind} track`);
          track.clips = track.clips.filter((c) => c.id !== clip.id);
          target.clips.push(clip);
        }
        clip.start = Math.max(0, num(q.start, clip.start));
        this.resolveOverlaps(target, clip);
        return clip;
      },
      summary: (q) => `Moved clip ${q.clipId} to ${fmt(q.start)}`,
    });
    R("timeline.trimClip", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const m = clip.mediaId ? this.media(clip.mediaId) : null;
        const oldEnd = clip.start + clip.duration;
        if (typeof q.start === "number") {
          const ns = clamp(q.start, m ? clip.start - clip.inPoint / clip.speed : 0, oldEnd - 0.04);
          const delta = ns - clip.start;
          clip.inPoint += delta * clip.speed;
          clip.start = ns;
          clip.duration = oldEnd - ns;
        }
        if (typeof q.end === "number") {
          const maxEnd = m ? clip.start + (m.duration - clip.inPoint) / clip.speed : Infinity;
          clip.duration = clamp(q.end, clip.start + 0.04, maxEnd) - clip.start;
        }
        if (typeof q.duration === "number") {
          const maxEnd = m ? clip.start + (m.duration - clip.inPoint) / clip.speed : Infinity;
          clip.duration = clamp(clip.start + q.duration, clip.start + 0.04, maxEnd) - clip.start;
        }
        this.resolveOverlaps(track, clip);
        return clip;
      },
      summary: (q, r) => `Trimmed clip ${q.clipId} → ${fmt(r.start)}–${fmt(r.start + r.duration)}`,
    });
    R("timeline.setClip", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const patch = q.patch || q;
        if (typeof patch.name === "string") clip.name = patch.name;
        if (typeof patch.volume === "number") clip.volume = clamp(patch.volume, 0, 4);
        if (typeof patch.fadeIn === "number") clip.fadeIn = clamp(patch.fadeIn, 0, clip.duration);
        if (typeof patch.fadeOut === "number") clip.fadeOut = clamp(patch.fadeOut, 0, clip.duration);
        if (typeof patch.speed === "number" && clip.kind !== "text") {
          const ns = clamp(patch.speed, 0.1, 20);
          const srcDur = clip.duration * clip.speed;
          clip.speed = ns;
          clip.duration = srcDur / ns;
          clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
          clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
          // A longer clip must not overlap its neighbours.
          this.resolveOverlaps(track, clip);
        }
        if (clip.text) {
          const before = clip.text.content;
          if (typeof patch.text === "string") clip.text.content = patch.text;
          if (patch.content && typeof patch.content === "string") clip.text.content = patch.content;
          if (patch.style && typeof patch.style === "object") clip.text.style = { ...clip.text.style, ...patch.style };
          if (clip.text.content !== before && typeof patch.name !== "string") clip.name = clip.text.content.slice(0, 30);
        }
        return clip;
      },
      summary: (q) => `Updated clip ${q.clipId}: ${JSON.stringify(q.patch || q).slice(0, 80)}`,
    });
    R("timeline.addEffect", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const type = q.type as EffectType;
        const cat = EFFECT_CATALOG[type];
        if (!cat) throw new Error(`Unknown effect ${q.type}. Available: ${Object.keys(EFFECT_CATALOG).join(", ")}`);
        const params: Record<string, number> = {};
        for (const [k, d] of Object.entries(cat.params)) params[k] = typeof q.params?.[k] === "number" ? clamp(q.params[k], d.min, d.max) : d.default;
        const e: Effect = { id: uid(), type, params };
        clip.effects.push(e);
        return e;
      },
      summary: (q) => `Added effect ${q.type} to ${q.clipId}`,
    });
    R("timeline.setEffect", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const e = clip.effects.find((e) => e.id === q.effectId);
        if (!e) throw new Error("Effect not found");
        const cat = EFFECT_CATALOG[e.type];
        if (!cat) throw new Error(`Unknown effect type ${e.type}`);
        for (const [k, v] of Object.entries(q.params || {})) if (cat.params[k] && typeof v === "number") e.params[k] = clamp(v, cat.params[k].min, cat.params[k].max);
        return e;
      },
      summary: (q) => `Updated effect ${q.effectId}`,
    });
    R("timeline.removeEffect", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        clip.effects = clip.effects.filter((e) => e.id !== q.effectId);
        return { ok: true };
      },
      summary: (q) => `Removed effect ${q.effectId}`,
    });
    R("timeline.closeGaps", {
      mutates: true,
      handler: (q) => {
        if (q.trackId) this.editable(this.track(q.trackId));
        const tracks = q.trackId ? [this.track(q.trackId)] : this.project.tracks.filter((t) => !t.locked && t.kind !== "text");
        let moved = 0;
        for (const t of tracks) {
          this.sortTrack(t);
          let cursor = 0;
          for (const c of t.clips) {
            if (c.start > cursor + 0.001) {
              c.start = cursor;
              moved++;
            }
            cursor = c.start + c.duration;
          }
        }
        return { moved };
      },
      summary: (_q, r) => `Closed gaps (${r.moved} clips moved)`,
    });
    R("timeline.autoCutSilence", {
      mutates: true,
      prepare: async (q) => {
        // Detection can take a while on long media: do it before entering the edit queue.
        for (const m of this.silenceTargets(q).media) await this.silencesFor(m, num(q.noiseDb, -30), num(q.minDuration, 0.6));
      },
      handler: async (q) => {
        const padding = clamp(num(q.padding, 0.15), 0, 2);
        const noiseDb = num(q.noiseDb, -30);
        const minDuration = num(q.minDuration, 0.6);
        const { clips, media } = this.silenceTargets(q);
        if (!clips.length) throw new Error("No unlocked clips with audio to process");
        const cuts: { start: number; end: number }[] = [];
        const trackIds = new Set<string>();
        for (const { clip, track } of clips) {
          const m = media.find((x) => x.id === clip.mediaId)!;
          trackIds.add(track.id);
          const ranges = await this.silencesFor(m, noiseDb, minDuration);
          for (const r of ranges) {
            const tr = this.srcToTimeline(clip, r.start + padding, r.end - padding);
            if (tr && tr.end - tr.start >= 0.1) cuts.push(tr);
          }
        }
        return this.applyCuts(trackIds, cuts);
      },
      summary: (_q, r) => `Auto-cut silence: ${r.cuts} cuts, removed ${fmt(r.removedSeconds)}`,
    });

    // --- speech to text ---
    R("media.transcribe", {
      mutates: false,
      handler: async (q) => {
        const m = this.media(q.mediaId);
        if (!m.hasAudio) throw new Error("Media has no audio");
        // Explicit language > the project's speech language > auto-detect. Uzbek gets its own model.
        const language = String(q.language || this.project.speechLanguage || "").trim().toLowerCase() || undefined;
        const model = sttModelFor(language, q.model ? String(q.model) : undefined);
        const a = this.getAnalysis(m.id);
        const dir = this.mediaCacheDir(m);
        fs.mkdirSync(dir, { recursive: true });
        // v2: Uzbek words are re-joined at apostrophes (zo'r, sun'iy); older Uzbek caches are stale.
        const cacheFile = path.join(dir, `transcript_${sttCacheKey(model)}${isUzbekModel(model) ? "_v2" : ""}${language ? "_" + sttCacheKey(language) : ""}.json`);
        if (!q.force && fs.existsSync(cacheFile)) {
          a.transcript = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
        } else {
          const t = await this.runStt(m.path, model, language);
          t.requestedLanguage = language || "";
          a.transcript = t;
          fs.writeFileSync(cacheFile, JSON.stringify(a.transcript));
        }
        this.emit("analysis", { mediaId: m.id, analysis: a });
        const t = a.transcript!;
        const hint = !language && UZBEK_LOOKALIKES.includes(t.language) ? `Auto-detection says "${t.language}". If the speech is Uzbek, transcribe again with language "uz" (Gargona then uses its Uzbek model).` : undefined;
        return { mediaId: m.id, language: t.language, device: t.device, model: t.model, segments: t.segments.length, words: t.segments.reduce((n, s) => n + s.words.length, 0), ...(hint ? { hint } : {}), text: t.segments.map((s) => s.text).join(" ") };
      },
      summary: (q, r) => `Transcribed ${q.mediaId}: ${r.segments} segments (${r.language}, ${r.device})`,
    });
    R("media.transcript", {
      mutates: false,
      handler: (q) => {
        const t = this.getAnalysis(this.media(q.mediaId).id).transcript;
        if (!t) throw new Error("Not transcribed yet: call media.transcribe first");
        return q.words ? t : { ...t, segments: t.segments.map((s) => ({ start: s.start, end: s.end, text: s.text })) };
      },
    });
    R("media.findText", {
      mutates: false,
      handler: (q) => {
        const m = this.media(q.mediaId);
        const t = this.getAnalysis(m.id).transcript;
        if (!t) throw new Error("Not transcribed yet: call media.transcribe first");
        const query = normWord(String(q.query || ""));
        if (!query) throw new Error("query required");
        const qWords = query.split(" ").filter(Boolean);
        const hits: { start: number; end: number; text: string }[] = [];
        for (const seg of t.segments) {
          const words = seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }];
          for (let i = 0; i + qWords.length <= words.length; i++) {
            let ok = true;
            for (let j = 0; j < qWords.length; j++) if (normWord(words[i + j].word) !== qWords[j]) ok = false;
            if (ok) hits.push({ start: words[i].start, end: words[i + qWords.length - 1].end, text: words.slice(i, i + qWords.length).map((w) => w.word).join(" ") });
          }
        }
        return hits;
      },
      summary: (q, r) => `Found "${q.query}" ${r.length} time(s) in ${q.mediaId}`,
    });
    R("timeline.transcript", {
      mutates: false,
      handler: (q) => {
        const L: string[] = [];
        let missing = 0;
        for (const t of this.project.tracks) {
          if (t.kind === "text") continue;
          if (q.trackId && t.id !== q.trackId) continue;
          for (const c of [...t.clips].sort((a, b) => a.start - b.start)) {
            if (!c.mediaId) continue;
            const tr = this.getAnalysis(c.mediaId).transcript;
            if (!tr) {
              missing++;
              continue;
            }
            for (const seg of tr.segments) {
              const r = this.srcToTimeline(c, seg.start, seg.end);
              if (!r) continue;
              let line = `[${c.id}] ${fmt(r.start)}-${fmt(r.end)}: ${seg.text}`;
              if (q.words && seg.words.length) {
                line +=
                  "\n    " +
                  seg.words
                    .map((w) => {
                      const wr = this.srcToTimeline(c, w.start, w.end);
                      return wr ? `${w.word}@${wr.start.toFixed(2)}` : null;
                    })
                    .filter(Boolean)
                    .join(" ");
              }
              L.push(line);
            }
          }
        }
        if (!L.length) return missing ? "No transcripts yet. Call media.transcribe for the media on the timeline first." : "Timeline is empty or has no speech.";
        return (missing ? `(${missing} clip(s) have no transcript yet)\n` : "") + L.join("\n");
      },
    });
    R("timeline.removeWords", {
      mutates: true,
      handler: async (q) => {
        const words: string[] = (Array.isArray(q.words) ? q.words : String(q.words || "").split(",")).map((w: string) => normWord(w)).filter(Boolean);
        if (!words.length) throw new Error('words required, e.g. ["um", "uh"]');
        const padding = clamp(num(q.padding, 0.04), 0, 1);
        const set = new Set(words);
        const cuts: { start: number; end: number }[] = [];
        const trackIds = new Set<string>();
        let found = 0;
        let transcribed = 0;
        for (const t of this.project.tracks) {
          if (t.locked || t.kind === "text") continue;
          for (const c of t.clips) {
            if (!c.mediaId || (q.mediaId && c.mediaId !== q.mediaId)) continue;
            const tr = this.getAnalysis(c.mediaId).transcript;
            if (!tr) continue;
            transcribed++;
            for (const seg of tr.segments)
              for (const w of seg.words)
                if (set.has(normWord(w.word))) {
                  const r = this.srcToTimeline(c, w.start - padding, w.end + padding);
                  if (!r) continue;
                  found++;
                  trackIds.add(t.id);
                  cuts.push(r);
                }
          }
        }
        if (!transcribed) throw new Error("No transcribed clips on unlocked tracks: call media.transcribe first");
        const r = await this.applyCuts(trackIds, cuts);
        return { occurrences: found, removedSeconds: r.removedSeconds };
      },
      summary: (_q, r) => `Removed ${r.occurrences} filler word(s), ${fmt(r.removedSeconds)} cut`,
    });

    // --- markers / selection / playback ---
    R("markers.add", {
      mutates: true,
      handler: (q) => {
        const m: Marker = { id: uid(), time: Math.max(0, num(q.time, this.playback.time)), label: String(q.label || "Marker"), color: q.color || "#f5a623" };
        this.project.markers.push(m);
        this.project.markers.sort((a, b) => a.time - b.time);
        return m;
      },
      summary: (_q, r) => `Marker "${r.label}" at ${fmt(r.time)}`,
    });
    R("markers.remove", {
      mutates: true,
      handler: (q) => {
        this.project.markers = this.project.markers.filter((m) => m.id !== q.markerId);
        return { ok: true };
      },
      summary: (q) => `Removed marker ${q.markerId}`,
    });
    R("selection.set", {
      mutates: false,
      handler: (q) => {
        this.setSelection(Array.isArray(q.clipIds) ? q.clipIds.map(String) : []);
        return this.selection;
      },
      summary: (q) => `Selected ${(q.clipIds || []).length} clip(s)`,
    });
    R("playback.state", { mutates: false, handler: () => this.playback });
    R("playback.report", {
      mutates: false,
      handler: (q) => {
        this.playback = { time: num(q.time, this.playback.time), playing: !!q.playing };
        return this.playback;
      },
    });
    R("playback.seek", {
      mutates: false,
      handler: (q) => {
        this.playback.time = Math.max(0, num(q.time, 0));
        this.emit("playback", { ...this.playback, seek: true });
        return this.playback;
      },
      summary: (q) => `Seek to ${fmt(num(q.time, 0))}`,
    });
    R("playback.play", {
      mutates: false,
      handler: (q) => {
        if (typeof q.time === "number") this.playback.time = Math.max(0, q.time);
        this.playback.playing = true;
        this.emit("playback", { ...this.playback, seek: typeof q.time === "number" });
        return this.playback;
      },
      summary: () => "Play",
    });
    R("playback.pause", {
      mutates: false,
      handler: () => {
        this.playback.playing = false;
        this.emit("playback", { ...this.playback });
        return this.playback;
      },
      summary: () => "Pause",
    });

    // --- history ---
    R("history.undo", {
      mutates: true,
      noUndo: true,
      handler: () => {
        const s = this.undoStack.pop();
        if (!s) return { ok: false, reason: "nothing to undo" };
        this.redoStack.push(JSON.stringify(this.project));
        const keepPath = this.project.path;
        this.project = JSON.parse(s);
        this.project.path = keepPath;
        return { ok: true };
      },
      summary: () => "Undo",
    });
    R("history.redo", {
      mutates: true,
      noUndo: true,
      handler: () => {
        const s = this.redoStack.pop();
        if (!s) return { ok: false, reason: "nothing to redo" };
        this.undoStack.push(JSON.stringify(this.project));
        const keepPath = this.project.path;
        this.project = JSON.parse(s);
        this.project.path = keepPath;
        return { ok: true };
      },
      summary: () => "Redo",
    });

    // --- export ---
    R("export.presets", { mutates: false, handler: () => EXPORT_PRESETS });
    R("export.start", {
      mutates: false,
      handler: async (q) => this.startExport(q),
      summary: (q, r) => `Export started → ${q.outputPath} (job ${r.id})`,
    });
    R("export.status", {
      mutates: false,
      handler: (q) => {
        if (q.jobId) {
          const j = this.jobs.get(q.jobId);
          if (!j) throw new Error("Job not found");
          return strip(j);
        }
        return [...this.jobs.values()].map(strip);
      },
    });
    R("export.cancel", {
      mutates: false,
      handler: (q) => {
        const j = this.jobs.get(q.jobId);
        if (!j) throw new Error("Job not found");
        if (j.status === "running") j.abort?.();
        return strip(j);
      },
      summary: (q) => `Export ${q.jobId} cancelled`,
    });

    R("editor.capabilities", {
      mutates: false,
      handler: () => ({
        commands: this.listCommands(),
        effects: EFFECT_CATALOG,
        presets: EXPORT_PRESETS,
        ffmpeg: ff.findBinaries(),
      }),
    });
  }

  /** Run the local faster-whisper script (tools/stt/transcribe.py). */
  private runStt(file: string, model: string, language?: string): Promise<Transcript> {
    const py = this.sttPython;
    const script = this.sttScript;
    if (!py || !script || !fs.existsSync(py) || !fs.existsSync(script)) throw new Error("Speech-to-text is not installed. Run the installer (install.ps1), or create tools/stt/.venv and pip install faster-whisper.");
    const args = [script, file, "--model", model];
    if (language) args.push("--language", language);
    if (isUzbekModel(model)) args.push("--model-size", UZBEK_STT_MODEL_SIZE);
    return new Promise((resolve, reject) => {
      const child = spawn(py, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
      this.children.add(child);
      const out: Buffer[] = [];
      let err = "";
      child.stdout.on("data", (d: Buffer) => out.push(d));
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d: string) => {
        err += d;
        if (err.length > 20000) err = err.slice(-10000);
        // Download progress bars redraw with \r: report the latest state.
        const line = d.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean).pop();
        if (line) this.emit("stt-progress", { file, line });
      });
      child.on("error", (e) => {
        this.children.delete(child);
        reject(e);
      });
      child.on("close", (code) => {
        this.children.delete(child);
        const text = Buffer.concat(out).toString("utf8");
        if (code !== 0) {
          let reason = err.trim().split(/\r?\n/).slice(-3).join(" ");
          try {
            const j = JSON.parse(text);
            if (j && j.error) reason = j.error;
          } catch {
            /* stdout was not JSON */
          }
          return reject(new Error(`transcription failed: ${reason || `exit code ${code}`}`));
        }
        try {
          const j = JSON.parse(text);
          if (j.error) return reject(new Error(j.error));
          resolve(j as Transcript);
        } catch (e) {
          reject(new Error(`bad transcription output: ${String(e)}`));
        }
      });
    });
  }

  /** Dispatch without logging/undo (used by composite commands). */
  private async dispatchInner(method: string, params: any) {
    const def = this.commands.get(method);
    if (!def) throw new Error(`Unknown command: ${method}`);
    return def.handler(params, { source: "system" });
  }

  private async startExport(q: any): Promise<ExportJob> {
    if (!q.outputPath || typeof q.outputPath !== "string") throw new Error("outputPath required");
    let outputPath = path.resolve(String(q.outputPath));
    if (!path.extname(outputPath)) outputPath += ".mp4";
    const preset = String(q.preset || "youtube");
    if (!EXPORT_PRESETS.find((p) => p.id === preset)) throw new Error(`Unknown preset ${preset}. Options: ${EXPORT_PRESETS.map((p) => p.id).join(", ")}`);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const range = q.range && typeof q.range.start === "number" && typeof q.range.end === "number" ? q.range : undefined;
    const size = preset === "social" ? { width: 1080, height: 1920 } : {};
    const total = projectDuration(this.project);
    const prepared = await this.prepareMotion(this.project, range || { start: 0, end: total });
    const loudness = typeof q.loudness === "number" && isFinite(q.loudness) ? clamp(q.loudness, -30, -5) : undefined;
    const graph = buildRenderGraph(prepared, { ...size, range, loudness });
    const encoders = await ff.availableEncoders();
    let codec: string[];
    switch (preset) {
      case "fast":
        codec = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24"];
        break;
      case "hevc":
        codec = encoders.has("libx265") ? ["-c:v", "libx265", "-preset", "medium", "-crf", "24", "-tag:v", "hvc1"] : ["-c:v", "libx264", "-preset", "medium", "-crf", "20"];
        break;
      case "nvenc":
        codec = encoders.has("h264_nvenc") ? ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "21", "-b:v", "0"] : ["-c:v", "libx264", "-preset", "fast", "-crf", "20"];
        break;
      case "social":
        codec = ["-c:v", "libx264", "-preset", "medium", "-crf", "20"];
        break;
      default:
        codec = ["-c:v", "libx264", "-preset", "medium", "-crf", "18"];
    }
    // Render to a side file and rename on success, so a cancelled or failed export never leaves a
    // truncated video under the requested name.
    const ext = path.extname(outputPath) || ".mp4";
    const partial = path.join(path.dirname(outputPath), `${path.basename(outputPath, ext)}.gargona-partial${ext}`);
    const args = [...graph.args, ...codec, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", partial];
    const job: ExportJob & { abort?: () => void } = { id: uid(), outputPath, preset, status: "running", progress: 0, startedAt: Date.now(), durationSeconds: graph.duration };
    let proc: ReturnType<typeof ff.spawnProgress>;
    try {
      proc = ff.spawnProgress(args, (p) => {
        job.progress = clamp(p.outTimeSec / graph.duration, 0, 0.999);
        job.fps = p.fps;
        job.speed = p.speed;
        this.emit("export", strip(job));
      });
    } catch (e: any) {
      graph.temp.cleanup();
      throw new Error(`could not start ffmpeg: ${e?.message || e}`);
    }
    this.jobs.set(job.id, job);
    job.abort = () => {
      job.status = "cancelled";
      proc.child.kill("SIGKILL");
    };
    proc.done.then(({ code, stderr }) => {
      graph.temp.cleanup();
      job.finishedAt = Date.now();
      if (job.status === "cancelled") {
        fs.rmSync(partial, { force: true });
      } else if (code === 0) {
        try {
          fs.renameSync(partial, outputPath);
          job.status = "done";
          job.progress = 1;
        } catch (e: any) {
          job.status = "error";
          job.error = `rendered, but could not write ${outputPath}: ${e?.message || e}`;
        }
      } else {
        fs.rmSync(partial, { force: true });
        job.status = "error";
        job.error = stderr.trim().split(/\r?\n/).slice(-6).join("\n") || `ffmpeg exited with ${code}`;
      }
      this.emit("export", strip(job));
      this.log({ source: "system" }, "export.finished", job.status === "done" ? `Export finished: ${outputPath}` : `Export ${job.status}: ${job.error || ""}`, job.status === "done");
    });
    this.emit("export", strip(job));
    return strip(job);
  }
}

function normWord(w: string): string {
  return w
    .toLowerCase()
    // Uzbek apostrophes (o', g', tutuq belgisi) come in many forms; ʻ and ʼ are Unicode letters.
    .replace(/[ʻʼ‘’`']/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function strip(j: ExportJob & { abort?: () => void }): ExportJob {
  const { abort, ...rest } = j;
  void abort;
  return rest;
}

export function fmt(sec: number): string {
  if (!isFinite(sec)) return "0:00.00";
  const cs = Math.round(Math.max(0, sec) * 100); // round once, then split: never "0:60.00"
  const total = Math.floor(cs / 100);
  const frac = String(cs % 100).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = `${String(total % 60).padStart(2, "0")}.${frac}`;
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Validate and fill defaults for a project read from disk. */
export function normalizeProject(raw: any): Project {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks) || !Array.isArray(raw.media)) throw new Error("Not a Gargona project");
  const n = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
  const p: Project = {
    id: typeof raw.id === "string" ? raw.id : uid(),
    name: typeof raw.name === "string" && raw.name ? raw.name : "Untitled",
    width: Math.max(16, Math.round(n(raw.width, 1920))),
    height: Math.max(16, Math.round(n(raw.height, 1080))),
    fps: n(raw.fps, 30) > 0 ? n(raw.fps, 30) : 30,
    media: raw.media
      .filter((m: any) => m && typeof m.id === "string" && typeof m.path === "string")
      .map((m: any) => ({ ...m, name: m.name || path.basename(m.path), duration: n(m.duration, 0), width: n(m.width, 0), height: n(m.height, 0), fps: n(m.fps, 0), hasVideo: !!m.hasVideo, hasAudio: !!m.hasAudio })),
    tracks: raw.tracks
      .filter((t: any) => t && typeof t.id === "string" && ["video", "audio", "text"].includes(t.kind))
      .map((t: any) => ({
        id: t.id,
        kind: t.kind,
        name: typeof t.name === "string" ? t.name : t.kind,
        muted: !!t.muted,
        locked: !!t.locked,
        ...(t.duck ? { duck: true } : {}),
        clips: (Array.isArray(t.clips) ? t.clips : [])
          .filter((c: any) => c && typeof c.id === "string")
          .map((c: any) => ({
            ...c,
            kind: ["video", "audio", "text"].includes(c.kind) ? c.kind : t.kind,
            name: typeof c.name === "string" ? c.name : "",
            start: Math.max(0, n(c.start, 0)),
            duration: Math.max(0.04, n(c.duration, 1)),
            inPoint: Math.max(0, n(c.inPoint, 0)),
            speed: Math.min(20, Math.max(0.1, n(c.speed, 1))),
            volume: Math.min(4, Math.max(0, n(c.volume, 1))),
            fadeIn: Math.max(0, n(c.fadeIn, 0)),
            fadeOut: Math.max(0, n(c.fadeOut, 0)),
            effects: (Array.isArray(c.effects) ? c.effects : []).filter((e: any) => e && typeof e.type === "string").map((e: any) => ({ id: typeof e.id === "string" ? e.id : uid(), type: e.type, params: e.params && typeof e.params === "object" ? e.params : {} })),
            text: c.text && typeof c.text === "object" ? { content: String(c.text.content ?? ""), style: { ...DEFAULT_TEXT_STYLE, ...(c.text.style || {}) } } : undefined,
          })),
      })),
    markers: (Array.isArray(raw.markers) ? raw.markers : []).filter((m: any) => m && typeof m.id === "string").map((m: any) => ({ id: m.id, time: Math.max(0, n(m.time, 0)), label: String(m.label ?? "Marker"), color: typeof m.color === "string" ? m.color : "#f5a623" })),
    modifiedAt: n(raw.modifiedAt, Date.now()),
  };
  if (raw.storyboard && typeof raw.storyboard === "object" && Array.isArray(raw.storyboard.shots)) {
    p.storyboard = {
      brief: String(raw.storyboard.brief ?? ""),
      format: typeof raw.storyboard.format === "string" ? raw.storyboard.format : undefined,
      shots: raw.storyboard.shots.filter((s: any) => s && typeof s.id === "string").map((s: any) => ({ ...s, title: String(s.title ?? ""), description: String(s.description ?? ""), duration: Math.max(0.1, n(s.duration, 3)), kind: s.kind || "footage", status: s.status || "planned" })),
      updatedAt: n(raw.storyboard.updatedAt, Date.now()),
    };
  }
  if (Array.isArray(raw.references)) p.references = raw.references.filter((r: any) => r && typeof r.id === "string");
  if (Array.isArray(raw.notes)) p.notes = raw.notes.filter((x: any) => x && typeof x.id === "string" && typeof x.text === "string").map((x: any) => ({ ...x, time: Math.max(0, n(x.time, 0)), status: x.status === "resolved" ? "resolved" : "open" }));
  if (raw.brand && typeof raw.brand === "object") p.brand = raw.brand;
  if (typeof raw.speechLanguage === "string" && raw.speechLanguage) p.speechLanguage = raw.speechLanguage;
  return p;
}
