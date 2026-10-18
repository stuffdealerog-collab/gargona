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
  PROJECT_SCHEMA,
  cappedVideoKbps,
  evenSize,
  type ActivityEntry,
  type Clip,
  type CraftNoteLink,
  type Effect,
  type EffectType,
  type ExportCheck,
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
import { linkMarkerView, registerResearch } from "./research";
import { AssetLayer, assetFolder, legacyMotionPaths, migrateAssets, pathsInHtml, refreshRel, registerAssets, sameContent, type Identified } from "./assets";
import { Provenance, cleanPassport, cleanSources, importPassport, intakePassport, licenseReport, registerProvenance } from "./provenance";
import { Events, registerEvents } from "./events";
import { activeLabel, carryFast, cleanFast, exportedFast, fastSummary, fastWatches, forgetMedia, observeFast, registerFast, tagActivity, undoScreen } from "./fast";
import { hasMigrationsFrom, migrateRaw, migrateRevisions } from "./schema";
import { followSplit, readCraftFields, registerCraftData, shiftCraftTimes } from "./craft-data";
import { applyFilePassport, buildFilePassport, passportFormatOf, pictureOnly, readFilePassport, sealFile, verifyStoredPassport, type PassportRead } from "./passport-file";
import { readRights, registerRights, rightsDraft, rightsUnknown } from "./rights";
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
  /**
   * Fingerprint of the files it loads by gargona://asset (AssetLayer.assetStamp): part of the render
   * cache key, since an asset URL stays the same when a relink points it at another file.
   */
  assetStamp?: string;
}

export interface MotionRenderSpec extends MotionFrameSpec {
  from: number; // composition seconds
  to: number;
  renderFps?: number;
}

/** Implemented by the Electron main process (offscreen Chromium). Absent in headless use. */
export interface MotionHostLike {
  render(spec: MotionRenderSpec): Promise<string>;
  /** opts.height: scale the PNGs down to this height (timeline previews); default: the composition's size. */
  frames(spec: MotionFrameSpec, times: number[], opts?: { height?: number }): Promise<string[]>;
  /** Set by the engine: the file behind gargona://asset/<id> in the open project (null: not one of its assets). */
  resolveAsset?: (id: string) => string | null;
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
  /**
   * A call of a mutating command that only plans (e.g. timeline.autoCutSilence {dryRun: true}): it runs
   * as a read — no edit queue, no undo step, no journal line, no plan step finished, no edit counted.
   * The handler must then leave the project as it was.
   */
  dry?: (params: any) => boolean;
  /** Slow read-only work (analysis) done before the command enters the edit queue. */
  prepare?: (params: any, ctx: CommandContext) => Promise<void>;
  /**
   * Slow read-only work done after the edit is committed, outside the edit queue (e.g. rendering motion
   * preview frames), so it never blocks other edits. Returns the result the caller receives. Not run
   * for nested invoke() calls.
   */
  after?: (params: any, result: any, ctx: CommandContext) => Promise<any> | any;
  summary?: (params: any, result: any) => string;
}

/** Shortest clip the timeline accepts (one frame at 25 fps). */
export const MIN_CLIP = 0.04;

const cloneEffects = (fx: Effect[] | undefined): Effect[] => (fx || []).map((e) => ({ ...e, id: uid(), params: { ...(e.params || {}) } }));
const cloneText = (t: Clip["text"]) => (t ? { content: t.content, style: { ...t.style } } : undefined);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Program ranges to cut: longer than 10 ms, in order, those that touch or overlap merged. */
function mergeCuts(ranges: { start: number; end: number }[]): { start: number; end: number }[] {
  const sorted = ranges.filter((r) => r.end - r.start > 0.01).sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + 0.01) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

const uid = () => crypto.randomBytes(6).toString("hex");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const num = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
const isNum = (v: any): v is number => typeof v === "number" && isFinite(v);

/**
 * Validate a playback speed. Absent -> `d`. Anything else must be a positive number (0.1..20 after
 * clamping): an empty or zero value is a mistake (e.g. a cleared input field), never "slowest".
 */
export function speedValue(v: any, d: number): number {
  if (v === undefined || v === null) return d;
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  if (typeof n !== "number" || !isFinite(n) || n <= 0) throw new Error(`speed must be a positive number between 0.1 and 20 (got ${JSON.stringify(v)})`);
  return clamp(n, 0.1, 20);
}

/** Time of the last frame of a timeline of `dur` seconds (seeking past it would show nothing). */
export function lastFrameTime(dur: number, fps: number): number {
  const f = fps > 0 ? fps : 30;
  if (!(dur > 0)) return 0;
  return Math.max(0, Math.ceil(dur * f - 1e-6) - 1) / f;
}

/**
 * Where a finished export reports (taken when it starts: the creator may open another project before it
 * ends): the project and its journal, its mode, and its Fast run's start (first export → E10.1 figure).
 */
interface ExportWhere {
  p: string;
  file: string | null;
  mode: "pro" | "fast";
  fastStartedAt?: number;
  /** The run had an export already when this one started. */
  fastExported: boolean;
  /** The whole program, not a range: only that is the run's video (E10.1 «output.export», fastMinutes). */
  full: boolean;
  /** Outside media without a rights basis when it started (E2.6: «основание не указано» in the journal line). */
  rightsUnknown?: string[];
}

export interface Displaced {
  clipId: string;
  name: string;
  /** trimmed: shortened; split: cut in two around the new clip; removed: fully covered and deleted. */
  action: "trimmed" | "split" | "removed";
}

export function newProject(opts: Partial<Pick<Project, "name" | "width" | "height" | "fps">> = {}): Project {
  return {
    id: uid(),
    schema: PROJECT_SCHEMA,
    name: opts.name || "Untitled",
    // H.264 / yuv420p need even sizes.
    width: evenSize(Number(opts.width), 1920),
    height: evenSize(Number(opts.height), 1080),
    fps: num(opts.fps, 0) > 0 ? Math.min(240, opts.fps!) : 30,
    media: [],
    tracks: [
      { id: uid(), kind: "video", name: "V1", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "video", name: "V2", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "audio", name: "A1", muted: false, locked: false, clips: [] },
      { id: uid(), kind: "text", name: "T1", muted: false, locked: false, clips: [] },
    ],
    markers: [],
    modifiedAt: Date.now(),
    assets: [],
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
  /** Extra facts about a command result for the caller (e.g. clips an edit overwrote), see report(). */
  private reports = new WeakMap<object, { seq: number; data: Record<string, any> }>();
  /** Bumped by every top-level edit (edits are serialized), so reports never outlive their command. */
  private editSeq = 0;
  /** Fast runs (project id : run start) whose first finished export was counted (E10.1 fastMinutes). */
  private fastExportsSeen = new Set<string>();
  private children = new Set<ChildProcess>();
  /** Transcript cache file each media's current transcript came from (media.transcriptEdit saves there). */
  private transcriptFiles = new Map<string, string>();
  readonly cacheDir: string;
  readonly sttPython: string | null;
  readonly sttScript: string | null;
  /** Files of the open project by asset id (src/engine/assets.ts). */
  readonly assets: AssetLayer;
  /** Passports, value sources and the journal next to the project (src/engine/provenance.ts). */
  readonly provenance: Provenance;
  /** Product events of the beta, only with the creator's consent (src/engine/events.ts). */
  readonly events: Events;
  private host?: MotionHostLike;
  /** Folder with SKILL.md guides (served by the guide command). */
  skillsDir?: string;
  /** Folder with motion templates (*.html with a gargona-template JSON block). */
  templatesDir?: string;
  /**
   * Set by the host that runs craft reviews (src/main/craft-commands.ts): why a craft link is not one of
   * its own reviews' findings, or null when it is. Without it Claude's notes.add never carries a craft link.
   */
  vouchCraftLink?: (link: CraftNoteLink) => string | null;
  /**
   * The interface language ("ru", "uz", "en"), set by the app: refusals the creator reads (an undo
   * refused while Claude builds a draft) are worded in it. Unset: the project's language, else Russian.
   */
  uiLanguage?: () => string | undefined;

  /**
   * `dataDir`: where the engine keeps its own files (product events); default <home>/data next to the
   * cache folder, like the app's (src/shared/paths.ts).
   */
  constructor(opts: { cacheDir: string; sttPython?: string | null; sttScript?: string | null; dataDir?: string }) {
    super();
    this.cacheDir = opts.cacheDir;
    this.sttPython = opts.sttPython || null;
    this.sttScript = opts.sttScript || null;
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.assets = new AssetLayer(this);
    this.provenance = new Provenance(this);
    this.events = new Events(path.join(opts.dataDir || path.join(path.dirname(this.cacheDir), "data"), "events"));
    this.registerAll();
    registerStudio(this);
    registerResearch(this);
    registerAssets(this);
    registerProvenance(this);
    registerEvents(this);
    registerFast(this);
    registerCraftData(this);
    registerRights(this);
  }

  /** The motion head; it serves gargona://asset/<id> from the open project's assets. */
  get motionHost(): MotionHostLike | undefined {
    return this.host;
  }
  set motionHost(h: MotionHostLike | undefined) {
    this.host = h;
    if (h) h.resolveAsset = (id) => this.assets.resolve(id);
  }

  /** Run `fn` between edits: never inside a command, so what it changes is never part of an undo step. */
  whenIdle<T>(fn: () => T): Promise<T> {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }

  /** The undo and redo steps (project snapshots as JSON): what assets.gc must keep for them. */
  historySteps(): string[] {
    return [...this.undoStack, ...this.redoStack];
  }

  // ---------- plumbing ----------

  listCommands(): string[] {
    return [...this.commands.keys()];
  }

  async dispatch(method: string, params: any = {}, ctx: CommandContext = { source: "system" }): Promise<any> {
    const def = this.commands.get(method);
    if (!def) throw new Error(`Unknown command: ${method}`);
    const q = params && typeof params === "object" ? params : {};
    if (!def.mutates) return this.finish(def, method, q, await this.run(def, method, q, ctx), ctx, -1);
    if (def.dry?.(q)) return this.finish(def, method, q, await this.run(def, method, q, ctx, true), ctx, -1);
    if (def.prepare) {
      try {
        await def.prepare(q, ctx);
      } catch (e: any) {
        this.log(ctx, method, `${method} failed: ${e?.message || e}`, false, q);
        throw e;
      }
    }
    // Edits run one at a time, so every undo snapshot belongs to exactly one command.
    let seq = -1;
    const p = this.queue.then(() => {
      seq = ++this.editSeq;
      return this.run(def, method, q, ctx);
    });
    this.queue = p.catch(() => {});
    const result = await p;
    // Follow-up work (previews) happens after the queue is released.
    return this.finish(def, method, q, result, ctx, seq);
  }

  /**
   * Attach facts for the caller to a command result (e.g. clips an edit overwrote). dispatch() returns
   * them as extra fields of the edit that made them; they never leak into a later command's result.
   */
  report(result: object, extra: Record<string, any>) {
    if (!result || typeof result !== "object") return;
    const prev = this.reports.get(result);
    const data = prev && prev.seq === this.editSeq ? prev.data : {};
    this.reports.set(result, { seq: this.editSeq, data: { ...data, ...extra } });
  }

  /** Take (and forget) what the running edit report()ed on an object, e.g. after a nested invoke(). */
  takeReport(result: any, seq = this.editSeq): Record<string, any> | undefined {
    if (!result || typeof result !== "object") return undefined;
    const r = this.reports.get(result);
    if (!r) return undefined;
    this.reports.delete(result);
    return r.seq === seq ? r.data : undefined;
  }

  private async finish(def: CommandDef, method: string, q: any, result: any, ctx: CommandContext, seq: number): Promise<any> {
    let out = result;
    if (def.after) {
      try {
        out = await def.after(q, result, ctx);
      } catch (e: any) {
        // The edit itself is committed; a failed follow-up (preview) must not turn it into an error.
        this.emit("warn", `${method}: ${e?.message || e}`);
      }
    }
    if (seq < 0) return out;
    const extra = this.takeReport(out, seq);
    return extra && !Array.isArray(out) ? { ...out, ...extra } : out;
  }

  private async run(def: CommandDef, method: string, params: any, ctx: CommandContext, dry = false): Promise<any> {
    const snapshot = def.mutates && !dry ? JSON.stringify(this.project) : null;
    // Provenance (E2.2, E2.3): what the command starts from, for its journal line and value sources.
    // Bookkeeping never fails a command: a fault in it is a warning, never an undone edit. A dry run
    // (CommandDef.dry) changes nothing: no journal line, no event, no plan step.
    const pre = dry ? null : (this.quietly("provenance", () => this.provenance.before(method, params, ctx, def)) ?? null);
    let result: any;
    let pushed = false;
    try {
      result = await def.handler(params, ctx);
      // Whatever the edit wrote into a path field gets an asset, in the same undo step.
      if (snapshot !== null) this.assets.adopt();
      // ...and every new medium a passport, every changed key value of a clip its source.
      if (pre) this.quietly("provenance", () => this.provenance.stamp(pre));
      if (snapshot !== null && snapshot !== JSON.stringify(this.project)) {
        this.project.modifiedAt = Date.now();
        if (!def.noUndo) {
          this.undoStack.push(snapshot);
          if (this.undoStack.length > 100) this.undoStack.shift();
          this.redoStack = [];
          pushed = true;
        }
        this.pruneSelection();
        this.emitChange();
      }
      this.log(ctx, method, def.summary ? def.summary(params, result) : method, true, params, { result, undoable: pushed });
    } catch (e: any) {
      if (snapshot !== null && snapshot !== JSON.stringify(this.project)) {
        // A command that failed half-way must not leave a half-applied edit behind.
        this.project = JSON.parse(snapshot);
        this.pruneSelection();
        this.emitChange();
      }
      this.log(ctx, method, `${method} failed: ${e?.message || e}`, false, params);
      if (pre) this.quietly("provenance", () => this.provenance.record(pre, { ok: false, error: String(e?.message || e) }));
      if (!dry) this.quietly("events", () => this.events.observe(this, method, ctx, false));
      throw e;
    }
    if (pre) this.quietly("provenance", () => this.provenance.record(pre, { ok: true, result, undoable: pushed }));
    if (dry) return result;
    this.quietly("events", () => this.events.observe(this, method, ctx, true, result));
    // A planned Fast step the command finishes (E10.1). Outside the command's undo step: an edit runs it
    // here, inside the edit queue; a read (transcription) between edits, never in the middle of one.
    if (this.project.fast && fastWatches(method)) {
      const step = () => this.quietly("fast", () => observeFast(this.project, method, true, params) && this.emitChange());
      if (def.mutates) step();
      else void this.whenIdle(step);
    }
    return result;
  }

  /** Run bookkeeping that must never fail the work around it: a fault becomes a warning. */
  private quietly<T>(what: string, fn: () => T): T | undefined {
    try {
      return fn();
    } catch (e: any) {
      try {
        this.emit("warn", `${what}: ${e?.message || e}`);
      } catch {
        /* a listener failing too: nothing more to do */
      }
      return undefined;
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
    this.provenance.flush();
    this.events.endSession(this);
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

  /**
   * Cut merged timeline ranges out of the program: the one ripple model behind every composite cut
   * (timeline.autoCutSilence, timeline.removeWords).
   *
   * mode "all" (default) removes the time from the whole program so everything stays in sync:
   *  - the analysed speech tracks and every unlocked picture track (B-roll, overlays, motion graphics,
   *    titles, captions) are cut and rippled. A clip that straddles a cut is split around it, one inside
   *    a cut is removed;
   *  - audio that was not analysed (music beds, voice-over, sound effects) is never chopped mid-sound:
   *    clips after a cut move left with it, and a clip playing across a cut loses the cut length at its
   *    tail, so music plays on continuously and still ends with the program (reported as `beds`);
   *  - markers and review notes move with the program (see shiftProgram);
   *  - locked tracks are left alone (listed in `untouched`).
   * mode "speech" cuts only the tracks whose clips were analysed (and moves markers and notes); every
   * other track keeps its times (listed in `untouched`).
   */
  private async applyCuts(trackIds: Iterable<string>, ranges: { start: number; end: number }[], mode: "all" | "speech" = "all"): Promise<{ cuts: number; removedSeconds: number; rippled: string[]; beds: string[]; untouched: string[] }> {
    const merged = mergeCuts(ranges);
    const speech = new Set(trackIds);
    const cutTracks: Track[] = [];
    const beds: Track[] = [];
    const untouched: string[] = [];
    for (const t of this.project.tracks) {
      if (t.locked || (mode === "speech" && !speech.has(t.id))) {
        if (t.clips.length) untouched.push(t.name);
        continue;
      }
      if (!speech.has(t.id) && isBedTrack(t)) beds.push(t);
      else cutTracks.push(t);
    }
    let removed = 0;
    // From the end backwards: earlier ranges keep their coordinates while later ones are cut.
    for (const c of [...merged].reverse()) {
      for (const t of cutTracks) await this.dispatchInner("timeline.removeRange", { trackId: t.id, start: c.start, end: c.end, ripple: true, shiftMarkers: false });
      for (const t of beds) this.cutBed(t, c.start, c.end);
      this.shiftProgram(c.start, c.end);
      removed += c.end - c.start;
    }
    return { cuts: merged.length, removedSeconds: removed, rippled: cutTracks.filter((t) => t.clips.length).map((t) => t.name), beds: beds.filter((t) => t.clips.length).map((t) => t.name), untouched };
  }

  /**
   * Things pinned to program time follow a ripple cut of [cs, ce]: markers and review notes after the
   * cut move left by its length, those inside it land on the cut point (the frame that now plays there).
   */
  private shiftProgram(cs: number, ce: number) {
    const len = ce - cs;
    const move = (x: { time: number }) => {
      if (x.time >= ce) x.time = Math.max(0, x.time - len);
      else if (x.time > cs) x.time = cs;
    };
    for (const m of this.project.markers) move(m);
    for (const n of this.project.notes || []) move(n);
    // ...and so do the stretches of the notes' craft links and of «Это намеренно» marks (revision 2.2).
    shiftCraftTimes(this.project, cs, ce);
  }

  /** A program cut on a music bed: shift what follows, shorten what plays across it at the tail. */
  private cutBed(t: Track, cs: number, ce: number) {
    const next: Clip[] = [];
    for (const c of t.clips) {
      const s = c.start;
      const e = c.start + c.duration;
      const shift = Math.max(0, Math.min(s, ce) - cs); // removed time before the clip starts
      const inside = Math.max(0, Math.min(e, ce) - Math.max(s, cs)); // removed time while it plays
      if (shift <= 0 && inside <= 0) {
        next.push(c);
        continue;
      }
      const dur = c.duration - inside;
      if (dur < MIN_CLIP) continue; // the whole clip sat inside removed time
      c.start = s - shift;
      c.duration = dur;
      c.fadeIn = Math.min(c.fadeIn, dur);
      c.fadeOut = Math.min(c.fadeOut, dur);
      next.push(c);
    }
    t.clips = next;
    this.sortTrack(t);
  }

  private log(ctx: CommandContext, method: string, summary: string, ok: boolean, params?: any, extra: { result?: any; undoable?: boolean } = {}) {
    if (method === "playback.state" || method === "playback.report" || method === "project.get" || method === "project.summary" || method === "media.list" || method === "export.status" || method === "export.presets" || method === "export.check" || method === "editor.capabilities" || method === "fast.get" || method === "fast.compare" || method === "media.passport") return;
    // Product events, provenance reads and the Fast plan's own bookkeeping (its step stack shows it) are
    // not work to show in the activity feed.
    if (method.startsWith("events.") || method === "provenance.stats" || method === "fast.step" || method === "fast.plan") return;
    // The fan's frames the interface renders on every repaint are not the creator's work (Claude's looks are shown).
    if (method === "fast.draft.look" && ctx.source === "ui") return;
    const q = params && typeof params === "object" ? params : {};
    const r = ok && extra.result && typeof extra.result === "object" && !Array.isArray(extra.result) ? extra.result : null;
    const str = (v: any) => (typeof v === "string" && v ? v : undefined);
    // A clip that exists now (ids in results may be markers, effects, shots...: only real clips count).
    const liveClip = (v: any) => (typeof v === "string" && v && this.hasClip(v) ? v : undefined);
    const paramClips: string[] = Array.isArray(q.clipIds) ? q.clipIds.filter((x: any) => typeof x === "string" && x).slice(0, 50) : [];
    // Commands that create a clip name it in their result (the clip itself, { clip }, { clipId }, { clipIds }).
    const madeClips: string[] = r
      ? [liveClip(r.clipId), liveClip(r.clip?.id), liveClip(r.id), liveClip(r.left?.id), liveClip(r.right?.id), ...(Array.isArray(r.clipIds) ? r.clipIds.slice(0, 50).map(liveClip) : [])].filter((x): x is string => !!x)
      : [];
    const clipIds = [...new Set([str(q.clipId), ...paramClips, ...madeClips].filter((x): x is string => !!x))];
    const clipId = clipIds[0];
    let trackId = str(q.trackId) || (r ? str(r.trackId) || str(r.track?.id) : undefined);
    if (!trackId && clipId && !str(q.clipId) && !paramClips.length) {
      // A new clip: the track it landed on (motion overlays and defaults pick one themselves).
      for (const t of this.project.tracks) if (t.clips.some((c) => c.id === clipId)) trackId = t.id;
    }
    const mediaId = str(q.mediaId) || (r ? str(r.mediaId) || str(r.media?.id) : undefined);
    const target = clipId || trackId || mediaId ? { clipId, trackId, mediaId } : undefined;
    const entry: ActivityEntry = { id: uid(), at: Date.now(), source: ctx.source, client: ctx.client, method, summary, ok, target };
    if (extra.undoable) entry.undoable = true;
    if (clipIds.length > 1) entry.clipIds = clipIds.slice(0, 50);
    // DESIGN §6.4: the time the command is about (cut point, look time, playhead target, marker or note).
    const time = isNum(q.time) ? q.time : r && isNum(r.time) ? r.time : undefined;
    if (time !== undefined) entry.time = Math.max(0, time);
    if (Array.isArray(q.times)) {
      const times = q.times.filter(isNum).slice(0, 24);
      if (times.length) entry.times = times;
    }
    const ps = q.planStep;
    if (ps && typeof ps === "object" && isNum(ps.index) && isNum(ps.total) && ps.total > 0) entry.planStep = { index: Math.round(ps.index), total: Math.round(ps.total) };
    // Inside a running Fast step every command belongs to it (the brain need not pass planStep).
    tagActivity(this.project, entry, method);
    this.activity.push(entry);
    if (this.activity.length > 500) this.activity.shift();
    this.emit("activity", entry);
  }

  /** Whether a clip with this id is on the timeline now. */
  hasClip(id: string): boolean {
    for (const t of this.project.tracks) if (t.clips.some((c) => c.id === id)) return true;
    return false;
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
  registerCommand(name: string, def: { handler: Handler; mutates: boolean; noUndo?: boolean; dry?: (params: any) => boolean; prepare?: (params: any, ctx: CommandContext) => Promise<void>; after?: (params: any, result: any, ctx: CommandContext) => Promise<any> | any; summary?: (params: any, result: any) => string }) {
    this.commands.set(name, def);
  }

  /**
   * Run a command inside another one (no logging, no extra undo entry). `ctx`: the outer command's, when
   * the inner one must know who asked (a passport's author, Claude's path rules); default "system".
   */
  invoke(method: string, params: any, ctx?: CommandContext) {
    return this.dispatchInner(method, params, ctx);
  }

  /** Composition spec for a motion media item. */
  motionSpec(m: MediaItem): MotionFrameSpec {
    if (m.kind !== "motion" || !m.motion) throw new Error(`${m.name} is not a motion composition`);
    // A composition whose file moved while the project was open is found through its asset.
    const file = this.assets.compositionPath(m) || m.path;
    const assetStamp = this.assets.assetStamp(m);
    return { file, width: m.width || this.project.width, height: m.height || this.project.height, fps: m.fps || this.project.fps, duration: m.duration, params: m.motion.params || {}, transparent: m.motion.transparent !== false, background: m.motion.background, version: m.motion.version, ...(assetStamp ? { assetStamp } : {}) };
  }

  /**
   * Replace motion clips by pre-rendered ProRes files so the FFmpeg graph can composite them.
   * Only the composition time actually needed for [range] is rendered (cached by content).
   * `cancelled` is checked between clips: a cancelled export stops starting new renders. A render
   * already running is shared with whoever asks for the same piece (a new export right after a
   * cancel waits for it instead of rendering it a second time in parallel).
   */
  async prepareMotion(project: Project, range: { start: number; end: number }, cancelled?: () => boolean): Promise<Project> {
    const motionIds = new Set(project.media.filter((m) => m.kind === "motion").map((m) => m.id));
    if (!motionIds.size) return project;
    const p: Project = JSON.parse(JSON.stringify(project));
    for (const t of p.tracks) {
      if (t.kind !== "video" || t.muted) continue;
      for (const c of t.clips) {
        if (!c.mediaId || !motionIds.has(c.mediaId)) continue;
        if (!(c.start < range.end && c.start + c.duration > range.start)) continue;
        if (cancelled?.()) throw new Error("cancelled");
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
        const file = await this.renderMotionShared({ ...spec, from: a, to: b, renderFps });
        if (cancelled?.()) throw new Error("cancelled");
        const vid = `motion-render:${c.id}`;
        p.media.push({ ...m, id: vid, path: file, kind: "av", duration: b - a, fps: renderFps, hasAudio: false, hasVideo: true });
        c.mediaId = vid;
        c.inPoint = c.inPoint - a;
      }
    }
    return p;
  }

  private motionRenders = new Map<string, Promise<string>>();
  /** motionHost.render, with identical renders that are already running shared instead of repeated. */
  private renderMotionShared(spec: MotionRenderSpec): Promise<string> {
    const host = this.motionHost!;
    const key = JSON.stringify(spec);
    let p = this.motionRenders.get(key);
    if (!p) {
      p = host.render(spec).finally(() => this.motionRenders.delete(key));
      this.motionRenders.set(key, p);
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

  /** A new effect of a catalog type, its params clamped to the catalog ranges (missing ones get defaults). */
  makeEffect(type: any, raw?: any): Effect {
    const cat = EFFECT_CATALOG[type as EffectType];
    if (!cat) throw new Error(`Unknown effect ${type}. Available: ${Object.keys(EFFECT_CATALOG).join(", ")}`);
    const params: Record<string, number> = {};
    for (const [k, d] of Object.entries(cat.params)) params[k] = isNum(raw?.[k]) ? clamp(raw[k], d.min, d.max) : d.default;
    return { id: uid(), type: type as EffectType, params };
  }

  defaultTrack(kind: TrackKind): Track {
    // The captions track belongs to captions.generate (regenerating replaces what is on it).
    let t = this.project.tracks.find((t) => t.kind === kind && !t.locked && !isCaptionsTrack(t));
    if (!t) {
      t = { id: uid(), kind, name: this.nextTrackName(kind), muted: false, locked: false, clips: [] };
      this.project.tracks.push(t);
    }
    return t;
  }

  /** V3, A2, T2...: the first free name of the form <letter><n>. */
  nextTrackName(kind: TrackKind): string {
    const letter = kind[0].toUpperCase();
    const names = new Set(this.project.tracks.map((t) => t.name));
    let n = this.project.tracks.filter((x) => x.kind === kind).length + 1;
    while (names.has(`${letter}${n}`)) n++;
    return `${letter}${n}`;
  }

  /**
   * Where a transparent overlay (motion title, lower third, captions...) goes when no track is given:
   * the first unlocked video track above the base track that is free for [start, start + duration],
   * or a new video track on top. Overlays never overwrite each other or the footage this way.
   * Without a start time it is appended to the topmost overlay track. The captions track is never
   * used: captions.generate owns it.
   */
  overlayTrack(start: number | undefined, duration: number): Track {
    const video = this.project.tracks.filter((t) => t.kind === "video");
    const overlays = video.slice(1).filter((t) => !t.locked && !isCaptionsTrack(t));
    if (!isNum(start)) {
      const top = overlays[overlays.length - 1];
      if (top) return top;
    } else {
      const s = Math.max(0, start);
      const e = s + duration;
      const free = overlays.find((t) => t.clips.every((c) => c.start + c.duration <= s + 1e-6 || c.start >= e - 1e-6));
      if (free) return free;
    }
    const t: Track = { id: uid(), kind: "video", name: this.nextTrackName("video"), muted: false, locked: false, clips: [] };
    this.project.tracks.push(t);
    return t;
  }

  trackEnd(t: Track): number {
    return t.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  }

  private sortTrack(t: Track) {
    t.clips.sort((a, b) => a.start - b.start);
  }

  /**
   * Remove overlap: clips on a track that overlap `clip` are trimmed/split around it (or deleted when
   * fully covered). Returns what happened to them, so commands can tell the caller.
   */
  resolveOverlaps(t: Track, clip: Clip): Displaced[] {
    const s = clip.start;
    const e = clip.start + clip.duration;
    const next: Clip[] = [];
    const hit: Displaced[] = [];
    for (const c of t.clips) {
      if (c.id === clip.id) {
        next.push(c);
        continue;
      }
      const cs = c.start;
      const ce = c.start + c.duration;
      if (ce <= s + 1e-6 || cs >= e - 1e-6) {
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
      hit.push({ clipId: c.id, name: c.name, action: cs < s && ce > e ? "split" : cs >= s && ce <= e ? "removed" : "trimmed" });
    }
    t.clips = next;
    this.sortTrack(t);
    return hit;
  }

  /**
   * «Заменить…»: put other media under a clip in place. Position, length, speed, volume, fades and
   * effects stay; the in-point is kept when the new source is long enough, else moved back (and the
   * clip shortened only when the whole source is shorter than the clip). The name follows the media
   * unless the creator renamed the clip. Text clips have no media.
   */
  private replaceMedia(clip: Clip, track: Track, mediaId: string, keepName: boolean) {
    if (clip.kind === "text" || track.kind === "text") throw new Error("A text clip has no media to replace: change its text instead");
    const m = this.media(mediaId);
    if (track.kind === "video" && !m.hasVideo) throw new Error(`${m.name} has no picture: audio-only media must go on an audio track`);
    if (track.kind === "audio" && !m.hasAudio) throw new Error(`${m.name} has no sound: it cannot go on an audio track`);
    const old = clip.mediaId ? this.project.media.find((x) => x.id === clip.mediaId) : undefined;
    if (!keepName && (!old || clip.name === old.name || !clip.name)) clip.name = m.name;
    clip.mediaId = m.id;
    if (m.kind === "image") {
      clip.inPoint = 0;
      clip.speed = 1;
    } else {
      const need = clip.duration * clip.speed; // source seconds the clip plays
      if (m.duration >= need) clip.inPoint = clamp(clip.inPoint, 0, Math.max(0, m.duration - need));
      else {
        clip.inPoint = 0;
        clip.duration = Math.max(MIN_CLIP, m.duration / clip.speed);
        clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
        clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
      }
    }
    this.report(clip, { replaced: { from: old?.id || null, to: m.id } });
  }

  /** resolveOverlaps + tell the caller (through dispatch) which clips were overwritten. */
  private placeOn(t: Track, clip: Clip) {
    const hit = this.resolveOverlaps(t, clip);
    if (hit.length) this.report(clip, { displaced: hit, warning: `Overwrote ${hit.length} clip(s) on ${t.name}: ${hit.map((h) => `"${h.name}" ${h.action}`).join(", ")}` });
    return hit;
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
        // The strip is 90 px high: frames come at twice that (not full HD), which keeps the main thread free.
        const PREVIEW_H = 180;
        const frames = await this.motionHost.frames(spec, times, { height: PREVIEW_H });
        const stripDir = path.join(dir, `motion_v${m.motion?.version || 1}`);
        fs.mkdirSync(stripDir, { recursive: true });
        const { ffmpeg } = ff.findBinaries();
        const ph = Math.min(PREVIEW_H, spec.height);
        const pw = Math.max(2, Math.round((spec.width * ph) / spec.height));
        for (let i = 0; i < frames.length; i++) {
          const out = path.join(stripDir, `${String(i + 1).padStart(4, "0")}.jpg`);
          // Thumbnails show the composition over the checker so transparent graphics stay visible.
          await ff.run(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x1d1d21:s=${pw}x${ph}`, "-i", frames[i], "-filter_complex", "[1]scale=" + pw + ":" + ph + "[f];[0][f]overlay=format=auto,scale=-2:90", "-frames:v", "1", "-update", "1", "-q:v", "5", out]);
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
    L.push(...fastSummary(p));
    L.push(`Media (${p.media.length}):`);
    for (const m of p.media) {
      const a = this.analysis.get(m.id);
      const kind = m.kind === "motion" ? ` MOTION${m.motion?.template ? `(${m.motion.template})` : ""}` : m.kind === "image" ? " IMAGE" : "";
      L.push(`  [${m.id}]${kind} ${m.name} ${m.kind === "image" ? "" : fmt(m.duration)} ${m.hasVideo ? `${m.width}x${m.height}${m.kind === "image" ? "" : `@${m.fps.toFixed(2)}`}` : "audio-only"}${m.hasAudio || m.kind !== "av" ? "" : " (no audio)"}${a?.silences ? ` silences:${a.silences.length}` : ""}${a?.scenes ? ` scenes:${a.scenes.length}` : ""}${a?.transcript ? " transcribed" : ""}${m.gen ? ` origin=${m.gen.origin}${m.gen.model ? `(${m.gen.model})` : ""}${m.gen.license?.commercial === false ? " NON-COMMERCIAL" : ""}` : ""} path=${m.path}${m.assetId ? ` asset=${m.assetId}` : ""}`);
    }
    const issues = this.assets.issues.missing.length || this.assets.issues.compositions.length ? this.assets.currentIssues() : this.assets.issues;
    if (issues.missing.length) L.push(`Missing files (${issues.missing.length}): ${issues.missing.slice(0, 8).map((x) => `${x.name} [${x.id}]`).join(", ")} — assets_relink with the folder they moved to finds them (assets_check lists what is missing)`);
    if (issues.compositions.length) L.push(`Compositions still naming files by absolute path (${issues.compositions.length}): ${issues.compositions.slice(0, 8).map((x) => `${x.name} [${x.mediaId}]`).join(", ")} — assets_check lists the paths; rewrite them as gargona://asset URLs with motion_update`);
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
    if (ducked.length) L.push(`Ducked under speech on export (level automation, no compressor): ${ducked.join(", ")}`);
    const jobs = [...this.jobs.values()];
    if (jobs.length) L.push(`Export jobs: ${jobs.map((j) => `${j.id}:${j.status}${j.status === "running" && j.phase ? ` (${j.phase})` : ""} ${(j.progress * 100).toFixed(0)}% -> ${path.basename(j.outputPath)}`).join(", ")}`);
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
        // A new project may open in «Быстрый» (E10.1): its run starts with fast.start. An existing «Про»
        // project changes mode only by the creator's hand.
        if (q.mode === "fast") this.project.mode = "fast";
        const adj = sizeNote(q, this.project);
        if (adj) this.report(this.project, { note: adj });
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
        // H.264 / yuv420p need even sizes: an odd size would make every export fail.
        if (q.width) this.project.width = evenSize(Number(q.width), this.project.width);
        if (q.height) this.project.height = evenSize(Number(q.height), this.project.height);
        if (q.fps !== undefined && q.fps !== null && q.fps !== "") {
          const fps = Number(q.fps);
          if (!isFinite(fps) || fps <= 0 || fps > 240) throw new Error(`fps must be between 1 and 240 (got ${JSON.stringify(q.fps)})`);
          this.project.fps = fps;
        }
        const adj = sizeNote(q, this.project);
        if (adj) this.report(this.project, { note: adj });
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
        const json = JSON.parse(raw);
        const readWarnings: string[] = [];
        const p = normalizeProject(json, readWarnings);
        p.path = q.path;
        this.project = p;
        this.undoStack = [];
        this.redoStack = [];
        this.setSelection([]);
        // Moved folders, schema 1 compositions, missing files (reported to the caller).
        const fromSchema = typeof json?.schema === "number" ? json.schema : 1;
        const opened = await this.assets.afterOpen({ fromSchema });
        if (opened.moved || opened.missing.length || opened.migrated.length || opened.check.length) this.report(p, { assetReport: { fromSchema, ...opened } });
        // Parts of the file that could not be read and were left out (the project itself opened).
        if (readWarnings.length) {
          this.report(p, { readWarnings });
          for (const w of readWarnings) this.emit("warn", w);
        }
        if (fromSchema > PROJECT_SCHEMA) {
          const warning = `This project was saved by a newer Gargona (file format ${fromSchema}, this version writes ${PROJECT_SCHEMA}): what that version added may be lost when it is saved here.`;
          this.report(p, { warning });
          this.emit("warn", warning);
        }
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
        refreshRel(this.project);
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
      handler: async (q, ctx) => {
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
        // Internal: __sources (file -> URL it was downloaded from), __downloads (fresh downloads the
        // caller deletes when they turn out to be copies of media the project already has).
        const sources: Record<string, string> = q.__sources && typeof q.__sources === "object" ? q.__sources : {};
        const downloads = new Set<string>((Array.isArray(q.__downloads) ? q.__downloads : []).map((f: string) => path.resolve(f).toLowerCase()));
        delete q.__sources;
        delete q.__downloads;
        // Generation passports (E2.2): one for the whole call (gen; or derived from the cloud head's gateway
        // job `cloudJob`, a connector call `connector`, the creator's `own: true`) or one per file (passports
        // by path). Anything but a plain object is no passport (importPassport then writes what Gargona knows).
        const isPassport = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
        const passports = new Map<string, unknown>();
        if (isPassport(q.passports)) for (const [k, v] of Object.entries(q.passports)) if (isPassport(v)) passports.set(path.resolve(k).toLowerCase(), v);
        const callGen = intakePassport(q, ctx);
        const givenFor = (file: string) => passports.get(path.resolve(file).toLowerCase()) ?? callGen;
        const notes: string[] = [];
        // fileP: the Gargona passport the file itself carries (an export brought back in), read with the probe.
        type Probed = { item: MediaItem; found: Identified; fileP?: PassportRead | null } | { existing: MediaItem; copy?: { found: Identified; file: string } };
        const probed: Probed[] = [];
        const errors: string[] = [];
        const batch = new Map<string, MediaItem>(); // content id -> media made by this import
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
          // A composition Claude wrote as a file (Pro mode) follows the same rule as motion_create: files
          // by gargona://asset URL, never by absolute path. The creator's older files are migrated below.
          if (/\.html?$/i.test(pth) && ctx.source === "claude" && !legacyMotionPaths()) {
            let html = "";
            try {
              html = fs.readFileSync(pth, "utf8");
            } catch {
              /* unreadable: reported by the import below */
            }
            const refusal = this.assets.pathRefusal("media.import", pathsInHtml(html));
            if (refusal) throw new Error(refusal);
          }
          try {
            // The same content already in the project (a copy under another name) is that media.
            const found = await this.assets.identify(pth);
            let twin = found.twin ? this.project.media.find((m) => m.assetId === found.twin!.id) : undefined;
            if (!twin) {
              const same = batch.get(found.content.contentId);
              if (same && (await sameContent(pth, same.path, found.content.size))) twin = same;
            }
            if (twin) {
              probed.push({ existing: twin, copy: { found, file: pth } });
              continue;
            }
            let item: MediaItem;
            if (/\.html?$/i.test(pth)) {
              item = { id: uid(), path: pth, name: path.basename(pth), duration: num(q.duration, 5), width: this.project.width, height: this.project.height, fps: this.project.fps, hasVideo: true, hasAudio: false, kind: "motion", motion: { transparent: true, params: {}, version: 1 } };
            } else {
              const info = await ff.probe(pth);
              if (!info.hasVideo && !info.hasAudio) throw new Error("no audio or video streams");
              if (IMAGE_EXT.test(pth) || (info.hasVideo && !info.hasAudio && (info.duration <= 0.05 || /^(png|mjpeg|webp|bmp|tiff|gif)$/i.test(info.codec || "") && info.duration < 0.5))) {
                item = { id: uid(), ...info, duration: 3600, fps: this.project.fps, kind: "image" };
              } else item = { id: uid(), ...info, kind: "av" };
            }
            batch.set(found.content.contentId, item);
            probed.push({ item, found, fileP: item.kind === "motion" ? null : readFilePassport(pth) });
          } catch (e: any) {
            errors.push(`${path.basename(pth)}: ${e?.message || e}`);
          }
        }
        if (!probed.length && errors.length) throw new Error(errors.join("; "));
        const added: MediaItem[] = [];
        const deduplicated: { path: string; mediaId: string; assetId?: string }[] = [];
        for (const it of probed) {
          if ("existing" in it) {
            if (it.copy) {
              const twin = this.assets.get(it.existing.assetId);
              const fresh = downloads.has(it.copy.file.toLowerCase());
              if (twin) this.assets.take({ ...it.copy.found, twin, by: "content" }, { noAlt: fresh, managed: fresh });
              deduplicated.push({ path: it.copy.file, mediaId: it.existing.id, assetId: it.existing.assetId });
            }
            // The same file again: its first passport stays; one that had none gets the caller's facts.
            const given = givenFor(it.copy ? it.copy.file : it.existing.path);
            if (!it.existing.gen && given) it.existing.gen = importPassport(given, ctx, it.copy ? it.copy.file : it.existing.path, this.assets.get(it.existing.assetId), notes);
            added.push(it.existing);
            continue;
          }
          const original = it.item.path;
          const { asset } = this.assets.take(it.found, { sourceUrl: sources[it.item.path], managed: downloads.has(path.resolve(it.item.path).toLowerCase()) });
          it.item.assetId = asset.id;
          if (asset.path) it.item.path = asset.path;
          it.item.gen = importPassport(givenFor(original), ctx, original, asset, notes);
          // A passport Gargona wrote into the file (E2.2): verified, it gives the medium its facts; anything
          // else it carries is ignored with a warning. Never own shooting (applyFilePassport).
          if (it.fileP?.passport) applyFilePassport(it.item.gen, it.fileP.passport, this.project, givenFor(original), original);
          else if (it.fileP?.problem) notes.push(`${path.basename(original)}: its Gargona passport was ignored (${it.fileP.problem}): nothing it says was taken.`);
          this.project.media.push(it.item);
          if (it.item.kind === "motion" && !legacyMotionPaths()) {
            // An older composition file naming files by absolute path: its migrated version goes into the
            // project's asset folder (the creator's file is left as it is); what cannot be resolved is listed.
            const mig = await this.assets.migrateComposition(it.item, { dir: path.join(assetFolder(this.project, this.cacheDir), "motion") });
            if (mig.check) {
              this.assets.issues.compositions = [...this.assets.issues.compositions.filter((c) => c.mediaId !== it.item.id), mig.check];
              this.emit("warn", `${it.item.name}: still names ${mig.check.paths.length} file(s) by absolute path (${mig.check.reason})`);
            }
          }
          added.push(it.item);
          this.analyzeMedia(it.item).catch(() => {});
        }
        if (errors.length) this.emit("warn", `Skipped: ${errors.join("; ")}`);
        for (const n of notes) this.emit("warn", n);
        return q.report ? { added, skipped: errors, ...(deduplicated.length ? { deduplicated } : {}), ...(notes.length ? { warnings: notes } : {}) } : added;
      },
      summary: (_q, r) => `Imported ${(Array.isArray(r) ? r : r.added).map((m: MediaItem) => m.name).join(", ")}`,
    });
    R("media.remove", {
      mutates: true,
      handler: (q) => {
        this.project.media = this.project.media.filter((m) => m.id !== q.mediaId);
        // Its rights line goes with it (the same undo step brings both back).
        if (this.project.rights) {
          this.project.rights = this.project.rights.filter((r) => r.mediaId !== q.mediaId);
          if (!this.project.rights.length) delete this.project.rights;
        }
        const gone = new Set<string>();
        for (const t of this.project.tracks) {
          for (const c of t.clips) if (c.mediaId === q.mediaId) gone.add(c.id);
          t.clips = t.clips.filter((c) => c.mediaId !== q.mediaId);
        }
        // ...and from the Fast drafts kept aside (a draft brought back on screen must not name it).
        forgetMedia(this.project, q.mediaId);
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
      handler: (q) => this.lookAt(this.project, num(q.time, this.playback.time), q.maxWidth),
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
        const t = this.track(q.trackId);
        this.editable(t); // a locked track keeps its clips
        if (t.clips.length && !this.project.tracks.some((x) => x !== t && x.kind === t.kind)) throw new Error(`${t.name} is the only ${t.kind} track and holds ${t.clips.length} clip(s): remove the clips first`);
        this.project.tracks = this.project.tracks.filter((x) => x !== t);
        return { ok: true, removedClips: t.clips.length };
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
        // The source range: never past the end of the media (no zero-length clips).
        const inPoint = m.kind === "image" ? 0 : clamp(num(q.inPoint, 0), 0, Math.max(0, m.duration - MIN_CLIP));
        const speed = m.kind === "image" ? 1 : speedValue(q.speed, 1);
        const maxDur = (m.duration - inPoint) / speed;
        if (!(maxDur >= MIN_CLIP - 1e-9)) throw new Error(`${m.name} is too short to place (${fmt(m.duration)})`);
        const duration = clamp(num(q.duration, m.kind === "image" ? 4 : maxDur), MIN_CLIP, maxDur);
        // Transparent motion (titles, lower thirds, captions) without a track goes on a free overlay
        // track instead of overwriting whatever sits on the top video track.
        const overlay = !q.trackId && m.kind === "motion" && m.motion?.transparent !== false;
        let track: Track;
        if (q.trackId) track = this.track(q.trackId);
        else if (q.newTrack) {
          // "Insert at the playhead" when every track is busy there: a new track in the same undo step.
          track = { id: uid(), kind, name: `${kind[0].toUpperCase()}${this.project.tracks.filter((x) => x.kind === kind).length + 1}`, muted: false, locked: false, clips: [] };
          this.project.tracks.push(track);
        } else track = overlay ? this.overlayTrack(q.start, duration) : this.defaultTrack(kind);
        this.editable(track);
        if (track.kind === "text") throw new Error("Cannot add media to a text track");
        if (track.kind === "video" && !m.hasVideo) throw new Error("Audio-only media must go on an audio track");
        const start = Math.max(0, num(q.start, this.trackEnd(track)));
        // Paste, duplicate and replace carry the clip's look in the same step (one undo): volume,
        // fades and effects (validated like timeline.addEffect, with fresh ids).
        const effects = Array.isArray(q.effects) ? q.effects.map((x: any) => this.makeEffect(x?.type, x?.params)) : [];
        const clip: Clip = {
          id: uid(),
          kind: track.kind === "audio" ? "audio" : "video",
          name: typeof q.name === "string" && q.name ? q.name : m.name,
          mediaId: m.id,
          start,
          duration,
          inPoint,
          speed,
          volume: isNum(q.volume) ? clamp(q.volume, 0, 4) : 1,
          fadeIn: isNum(q.fadeIn) ? clamp(q.fadeIn, 0, duration) : 0,
          fadeOut: isNum(q.fadeOut) ? clamp(q.fadeOut, 0, duration) : 0,
          effects,
        };
        track.clips.push(clip);
        this.placeOn(track, clip);
        this.report(clip, { trackId: track.id, trackName: track.name });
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
        this.placeOn(track, clip);
        return clip;
      },
      summary: (q, r) => `Added text "${String(q.content).slice(0, 30)}" at ${fmt(r.start)}`,
    });
    R("timeline.addClips", {
      mutates: true,
      handler: async (q) => {
        // Several clips in ONE undo step (Ctrl+D on a selection, Ctrl+V): each item is a timeline.addClip
        // call, or a timeline.addText call when it has `content`. If one item fails nothing is placed
        // (run() rolls the whole command back).
        const items: any[] = Array.isArray(q.items) ? q.items.filter((x: any) => x && typeof x === "object") : [];
        if (!items.length) throw new Error("items must list at least one clip");
        if (items.length > 200) throw new Error("Too many clips in one call (200 max)");
        const clips: Clip[] = [];
        for (const it of items) clips.push(await this.dispatchInner(typeof it.content === "string" ? "timeline.addText" : "timeline.addClip", it));
        return { clips, clipIds: clips.map((c) => c.id) };
      },
      summary: (_q, r) => `Added ${r.clips.length} clip${r.clips.length === 1 ? "" : "s"} at ${fmt(Math.min(...r.clips.map((c: Clip) => c.start)))}`,
    });
    R("timeline.splitClip", {
      mutates: true,
      handler: (q) => {
        const { clip, track } = this.findClip(q.clipId);
        this.editable(track);
        const time = num(q.time, this.playback.time);
        if (time <= clip.start + 0.01 || time >= clip.start + clip.duration - 0.01) throw new Error("Split time is outside the clip");
        const leftDur = time - clip.start;
        // The right part is a new clip cut from this one (splitOf): what was pinned to it there follows.
        const right: Clip = { ...clip, id: uid(), splitOf: clip.id, start: time, duration: clip.duration - leftDur, inPoint: clip.inPoint + leftDur * clip.speed, fadeIn: 0, effects: cloneEffects(clip.effects), text: cloneText(clip.text) };
        followSplit(this.project, clip.id, right.id, { start: time, end: time });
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
              // A cut through the middle: the right part is a new clip cut from this one (splitOf), and
              // what was pinned to the clip right of the cut follows it (followSplit, before any shift).
              const right: Clip = { ...c, id: split ? uid() : c.id, start: end, duration: ce - end, inPoint: c.inPoint + skipped * c.speed, fadeIn: 0, effects: split ? cloneEffects(c.effects) : c.effects, text: split ? cloneText(c.text) : c.text };
              if (split) {
                right.splitOf = c.id;
                followSplit(this.project, c.id, right.id, { start, end });
              }
              next.push(right);
            }
          }
          if (ripple) for (const c of next) if (c.start >= end - 0.001) c.start -= end - start;
          t.clips = next;
          this.sortTrack(t);
        }
        if (ripple && shiftMarkers) this.shiftProgram(start, end);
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
        this.placeOn(target, clip);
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
        // Stills (and text) have no source range: they extend freely; footage stops at its first frame.
        const sourced = !!m && m.kind !== "image";
        const oldEnd = clip.start + clip.duration;
        if (isNum(q.start)) {
          const lo = sourced ? Math.max(0, clip.start - clip.inPoint / clip.speed) : 0;
          const ns = clamp(q.start, lo, oldEnd - MIN_CLIP);
          const delta = ns - clip.start;
          if (sourced) clip.inPoint = Math.max(0, clip.inPoint + delta * clip.speed);
          clip.start = ns;
          clip.duration = oldEnd - ns;
        }
        if (isNum(q.end)) {
          const maxEnd = m ? clip.start + (m.duration - clip.inPoint) / clip.speed : Infinity;
          clip.duration = clamp(q.end, clip.start + MIN_CLIP, Math.max(clip.start + MIN_CLIP, maxEnd)) - clip.start;
        }
        if (isNum(q.duration)) {
          const maxEnd = m ? clip.start + (m.duration - clip.inPoint) / clip.speed : Infinity;
          clip.duration = clamp(clip.start + q.duration, clip.start + MIN_CLIP, Math.max(clip.start + MIN_CLIP, maxEnd)) - clip.start;
        }
        clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
        clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
        this.placeOn(track, clip);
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
        if (typeof patch.mediaId === "string" && patch.mediaId && patch.mediaId !== clip.mediaId) this.replaceMedia(clip, track, patch.mediaId, typeof patch.name === "string");
        if (typeof patch.name === "string") clip.name = patch.name;
        if (isNum(patch.volume)) clip.volume = clamp(patch.volume, 0, 4);
        if (isNum(patch.fadeIn)) clip.fadeIn = clamp(patch.fadeIn, 0, clip.duration);
        if (isNum(patch.fadeOut)) clip.fadeOut = clamp(patch.fadeOut, 0, clip.duration);
        if (patch.speed !== undefined && patch.speed !== null && clip.kind !== "text") {
          // Throws on '' / 0 / NaN: a cleared input field must never become 0.1x.
          const ns = speedValue(patch.speed, clip.speed);
          const oldEnd = clip.start + clip.duration;
          const srcDur = clip.duration * clip.speed;
          clip.speed = ns;
          clip.duration = srcDur / ns;
          clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
          clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
          // A clip that got longer pushes the clips after it on its track (just as far as needed)
          // instead of overwriting them.
          const newEnd = clip.start + clip.duration;
          if (newEnd > oldEnd + 1e-6) {
            const later = track.clips.filter((c) => c !== clip && c.start >= oldEnd - 1e-3);
            const next = later.reduce((m, c) => Math.min(m, c.start), Infinity);
            const push = isFinite(next) ? Math.max(0, newEnd - next) : 0;
            if (push > 1e-6) {
              for (const c of later) c.start += push;
              this.report(clip, { rippled: { clips: later.length, seconds: Math.round(push * 1000) / 1000 } });
            }
          }
          this.placeOn(track, clip);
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
        const e = this.makeEffect(q.type, q.params);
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
      // dryRun: the ranges it would cut (program time, merged, in order) and nothing changes (ВЗ.36).
      dry: (q) => q?.dryRun === true,
      prepare: async (q) => {
        // Detection can take a while on long media: do it before entering the edit queue.
        for (const m of this.silenceTargets(q).media) await this.silencesFor(m, num(q.noiseDb, -30), num(q.minDuration, 0.6));
      },
      handler: async (q) => {
        const padding = clamp(num(q.padding, 0.15), 0, 2);
        const noiseDb = num(q.noiseDb, -30);
        const minDuration = num(q.minDuration, 0.6);
        // pauses "natural" (E4.1): a pause keeps a length that grows with how long it was, so the rhythm
        // of the speech survives; "trim" (default): every pause is cut down to 2 x padding.
        const natural = q.pauses === "natural";
        const keepMin = 2 * padding;
        const { clips, media } = this.silenceTargets(q);
        if (!clips.length) throw new Error("No unlocked clips with audio to process");
        const cuts: { start: number; end: number }[] = [];
        const trackIds = new Set<string>();
        for (const { clip, track } of clips) {
          const m = media.find((x) => x.id === clip.mediaId)!;
          trackIds.add(track.id);
          const ranges = await this.silencesFor(m, noiseDb, minDuration);
          for (const r of ranges) {
            const keep = natural ? naturalPause(r.end - r.start, keepMin) : keepMin;
            // The middle of the pause goes: the breath after a phrase and before the next one stay.
            const tr = this.srcToTimeline(clip, r.start + keep / 2, r.end - keep / 2);
            if (tr && tr.end - tr.start >= 0.1) cuts.push(tr);
          }
        }
        if (q.dryRun === true) {
          const ranges = mergeCuts(cuts).map((r) => ({ start: r3(r.start), end: r3(r.end) }));
          const removedSeconds = r3(ranges.reduce((s, r) => s + r.end - r.start, 0));
          const duration = projectDuration(this.project);
          return { dryRun: true, ranges, cuts: ranges.length, removedSeconds, duration: r3(duration), durationAfter: r3(Math.max(0, duration - removedSeconds)), ...(natural ? { pauses: "natural" } : {}) };
        }
        const res = await this.applyCuts(trackIds, cuts, q.rippleTracks === "speech" ? "speech" : "all");
        return natural ? { ...res, pauses: "natural" } : res;
      },
      summary: (_q, r) => (r?.dryRun ? `Auto-cut silence (dry run): ${r.cuts} cuts planned, ${fmt(r.removedSeconds)}` : `Auto-cut silence: ${r.cuts} cuts, removed ${fmt(r.removedSeconds)}`),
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
        // Corrections (media.transcriptEdit) are written back to this file, so they survive a reopen.
        this.transcriptFiles.set(m.id, cacheFile);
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
    R("media.transcriptEdit", {
      // Analysis lives outside the project document, so this is not an undo step: the result carries
      // `previous`, and calling it again with that text puts the word back.
      mutates: false,
      handler: (q) => {
        const m = this.media(q.mediaId);
        const a = this.getAnalysis(m.id);
        const t = a.transcript;
        if (!t) throw new Error("Not transcribed yet: call media.transcribe first");
        const text = String(q.text ?? "").replace(/\s+/g, " ").trim();
        if (!text) throw new Error("text required (to cut a word out of the video use timeline.removeRanges)");
        if (text.length > 200) throw new Error("text is too long for one word (200 characters at most)");
        let si = -1;
        let wi = -1;
        if (Number.isInteger(q.segment) && Number.isInteger(q.word)) {
          si = q.segment;
          wi = q.word;
        } else if (isNum(q.time)) {
          // By source time (media_find_text / timeline_transcript give times): the word playing then,
          // else the nearest one within half a second.
          let best = Infinity;
          t.segments.forEach((s, i) =>
            s.words.forEach((w, j) => {
              const dist = q.time < w.start ? w.start - q.time : q.time > w.end ? q.time - w.end : 0;
              if (dist < best) {
                best = dist;
                si = i;
                wi = j;
              }
            }),
          );
          if (best > 0.5) si = wi = -1;
        } else throw new Error("segment and word (indexes), or time (source seconds), required");
        const seg = t.segments[si];
        const w = seg?.words[wi];
        if (!seg || !w) throw new Error(`No word at ${isNum(q.time) ? `${fmt(q.time)}` : `segment ${q.segment}, word ${q.word}`} in ${m.name}`);
        const previous = w.word;
        if (previous === text) return { mediaId: m.id, segment: si, word: wi, previous, text, changed: false, undoable: false, persisted: false };
        // Keep the segment text in step: align the words with the text in order to find this word's
        // place (a neighbour like "wrld," must not be taken for "wrld"), else rebuild it from the words.
        let at = -1;
        for (let k = 0, from = 0; k <= wi; k++) {
          const idx = seg.text.indexOf(seg.words[k].word, from);
          if (idx < 0) {
            at = -1;
            break;
          }
          at = idx;
          from = idx + seg.words[k].word.length;
        }
        const heard = w.edited ? w.heard : previous;
        w.word = text;
        // Putting the model's own word back clears the mark.
        if (heard !== undefined && heard !== text) {
          w.edited = true;
          w.heard = heard;
        } else {
          delete w.edited;
          delete w.heard;
        }
        seg.text = at >= 0 ? seg.text.slice(0, at) + text + seg.text.slice(at + previous.length) : seg.words.map((x) => x.word).join(" ");
        let persisted = false;
        const stored = this.transcriptFiles.get(m.id);
        // Only the cache of this very file (a duplicated project may point the same media id elsewhere).
        const file = stored && path.dirname(stored) === this.mediaCacheDir(m) ? stored : undefined;
        if (file) {
          try {
            const tmp = `${file}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(t));
            fs.renameSync(tmp, file);
            persisted = true;
          } catch (e: any) {
            this.emit("warn", `Could not save the transcript correction: ${e?.message || e}`);
          }
        }
        this.emit("analysis", { mediaId: m.id, analysis: a });
        return { mediaId: m.id, segment: si, word: wi, start: w.start, end: w.end, previous, text, changed: true, undoable: false, persisted };
      },
      summary: (_q, r) => (r.changed ? `Corrected a transcript word: "${r.previous}" → "${r.text}"` : "Transcript word unchanged"),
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
        const r = await this.applyCuts(trackIds, cuts, q.rippleTracks === "speech" ? "speech" : "all");
        return { occurrences: found, removedSeconds: r.removedSeconds, cuts: r.cuts, rippled: r.rippled, beds: r.beds, untouched: r.untouched };
      },
      summary: (_q, r) => `Removed ${r.occurrences} filler word(s), ${fmt(r.removedSeconds)} cut`,
    });
    R("timeline.removeRanges", {
      mutates: true,
      handler: async (q) => {
        // Several pieces cut out of the program in ONE undo step (the transcript's «Применить», Claude
        // cutting by content), with the same ripple model as removeWords / autoCutSilence.
        const ranges = (Array.isArray(q.ranges) ? q.ranges : [])
          .map((r: any) => ({ start: Math.max(0, num(Number(r?.start), NaN)), end: num(Number(r?.end), NaN) }))
          .filter((r: { start: number; end: number }) => isNum(r.start) && isNum(r.end) && r.end > r.start);
        if (!ranges.length) throw new Error("ranges required: [{ start, end }] in timeline seconds, end > start");
        let speech: string[];
        if (Array.isArray(q.trackIds) && q.trackIds.length) {
          speech = q.trackIds.map((id: any) => this.track(String(id)).id);
        } else {
          // The speech tracks: those holding transcribed clips. Without transcripts every unlocked
          // picture or sound track is cut (like timeline.removeRange on each piece).
          const transcribed = this.project.tracks.filter((t) => t.kind !== "text" && t.clips.some((c) => c.mediaId && this.analysis.get(c.mediaId)?.transcript));
          speech = (transcribed.length ? transcribed : this.project.tracks.filter((t) => t.kind !== "text")).map((t) => t.id);
        }
        const r = await this.applyCuts(speech, ranges, q.rippleTracks === "speech" ? "speech" : "all");
        return { ranges: ranges.length, ...r };
      },
      summary: (_q, r) => `Removed ${r.cuts} range(s), ${fmt(r.removedSeconds)} cut`,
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
        this.playback.time = this.clampTime(num(q.time, 0));
        // A seek never carries the play state: the renderer owns play/pause, and an echo of the last
        // 250 ms report could flip it (GL-7).
        this.emit("playback", { time: this.playback.time, seek: true });
        return this.playback;
      },
      summary: (q) => `Seek to ${fmt(num(q.time, 0))}`,
    });
    R("playback.play", {
      mutates: false,
      handler: (q) => {
        if (isNum(q.time)) this.playback.time = this.clampTime(q.time);
        this.playback.playing = true;
        this.emit("playback", { ...this.playback, seek: typeof q.time === "number", play: true });
        return this.playback;
      },
      summary: () => "Play",
    });
    R("playback.pause", {
      mutates: false,
      handler: () => {
        this.playback.playing = false;
        this.emit("playback", { ...this.playback, play: true });
        return this.playback;
      },
      summary: () => "Pause",
    });

    // --- history ---
    // The Fast plan is a log: timelines come back, finished steps and verdicts stay (fast.ts carryFast).
    // While Claude builds a draft the creator's undo may not take it off the screen (fast.ts undoScreen):
    // checked before either stack moves, so a refusal leaves history as it was. The «Брак» feedback log
    // is a log too (craft.feedback.add is never an undo step): it stays as it is now.
    const travel = (from: string[], to: string[], ctx: CommandContext) => {
      const s = from[from.length - 1];
      if (!s) return null;
      const leaving = this.project;
      const next: Project = JSON.parse(s);
      next.path = leaving.path;
      carryFast(leaving, next);
      if (leaving.craftFeedback) next.craftFeedback = leaving.craftFeedback;
      else delete next.craftFeedback;
      const screen = undoScreen(leaving, next, ctx.source === "ui", this.uiLanguage?.());
      from.pop();
      to.push(JSON.stringify(leaving));
      this.project = next;
      return screen ? { ok: true, ...screen } : { ok: true };
    };
    R("history.undo", {
      mutates: true,
      noUndo: true,
      handler: (_q, ctx) => travel(this.undoStack, this.redoStack, ctx) ?? { ok: false, reason: "nothing to undo" },
      summary: () => "Undo",
    });
    R("history.redo", {
      mutates: true,
      noUndo: true,
      handler: (_q, ctx) => travel(this.redoStack, this.undoStack, ctx) ?? { ok: false, reason: "nothing to redo" },
      summary: () => "Redo",
    });

    // --- export ---
    R("export.presets", { mutates: false, handler: () => EXPORT_PRESETS });
    R("export.check", {
      mutates: false,
      // Before the creator presses «Экспорт»: the same findings export.start puts on its job, with codes for the interface.
      handler: (q) => {
        const range = q?.range && isNum(q.range.start) && isNum(q.range.end) && q.range.end > q.range.start ? { start: Math.max(0, q.range.start), end: q.range.end } : undefined;
        const { checks, warnings } = this.exportChecks(this.project, range);
        return { ok: !checks.some((c) => c.level === "block"), checks, warnings, duration: range ? range.end - range.start : projectDuration(this.project) };
      },
    });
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
  private async dispatchInner(method: string, params: any, ctx: CommandContext = { source: "system" }) {
    const def = this.commands.get(method);
    if (!def) throw new Error(`Unknown command: ${method}`);
    return def.handler(params, ctx);
  }

  /**
   * The composed frame of `project` at `time` (timeline.look, and a Fast draft that is not on screen):
   * effects, titles and motion graphics included, as a JPEG in the frames cache.
   */
  async lookAt(project: Project, time: number, maxWidth?: unknown): Promise<{ time: number; path: string }> {
    const dur = projectDuration(project);
    const t = clamp(num(time, 0), 0, Math.max(0, dur - 0.001));
    const dir = path.join(this.cacheDir, "frames");
    fs.mkdirSync(dir, { recursive: true });
    const pth = path.join(dir, `look_${Date.now()}_${uid()}.jpg`);
    const frame = 1 / Math.max(1, project.fps || 30);
    const lookRange = { start: t, end: t + Math.max(frame, 0.04) };
    const prepared = await this.prepareMotion(project, lookRange);
    const g = buildRenderGraph(prepared, { range: lookRange, videoOnly: true, outputWidth: clamp(num(maxWidth, 960), 64, 3840) });
    try {
      const { ffmpeg } = ff.findBinaries();
      const r = await ff.run(ffmpeg, ["-y", "-v", "error", ...g.args, "-frames:v", "1", "-update", "1", "-q:v", "4", pth]);
      if (r.code !== 0 || !fs.existsSync(pth)) throw new Error(`frame render failed: ${r.stderr.trim().slice(-400)}`);
    } finally {
      g.temp.cleanup();
    }
    this.pruneFrames();
    return { time: t, path: pth };
  }

  /**
   * What the creator should know before rendering `project` (export.check; the job of export.start
   * carries the same): blocking problems (nothing to render, missing files, motion without the app),
   * licences at creation followed through derived files and compositions (note 26 §8.5), credits and
   * duties, media of unknown origin, YouTube link markers that are not part of the video, and a Fast
   * project whose drafts are not chosen yet. `warnings` are the licence sentences of ExportJob.warnings.
   */
  exportChecks(project: Project, range?: { start: number; end: number }): { checks: ExportCheck[]; warnings: string[] } {
    const checks: ExportCheck[] = [];
    const inRange = (c: Clip) => !range || (c.start < range.end && c.start + c.duration > range.start);
    const playing = project.tracks.filter((t) => !t.muted).flatMap((t) => t.clips.filter((c) => c.duration > 0 && inRange(c)));
    if (!(projectDuration(project) > 0) || !playing.length) checks.push({ code: "empty", level: "block", text: range ? "Nothing plays in this range: there is nothing to export." : "The timeline is empty: there is nothing to export." });
    const used = new Map<string, MediaItem>();
    for (const c of playing) {
      const m = c.mediaId ? project.media.find((x) => x.id === c.mediaId) : undefined;
      if (m) used.set(m.id, m);
    }
    const media = [...used.values()];
    const named = (list: MediaItem[]) => list.map((m) => ({ id: m.id, name: m.name }));
    const missing = media.filter((m) => {
      const f = m.kind === "motion" ? this.assets.compositionPath(m) || m.path : m.path;
      return !f || !fs.existsSync(f);
    });
    if (missing.length) checks.push({ code: "missing_file", level: "block", text: `The files of ${missing.length} medium${missing.length === 1 ? "" : "s"} are missing (${missing.slice(0, 5).map((m) => m.name).join(", ")}): relink them (assets_relink) before exporting.`, media: named(missing), count: missing.length });
    const motion = media.filter((m) => m.kind === "motion");
    if (motion.length && !this.motionHost) checks.push({ code: "motion_needs_app", level: "block", text: "Motion compositions are rendered by the Gargona app: open the editor and export from there.", media: named(motion), count: motion.length });
    const lic = licenseReport(project, range, (m) => this.assets.compositionAssets(m));
    const warnings: string[] = [];
    if (lic.nonCommercial.length) {
      const text = `Non-commercial assets in this export (${lic.nonCommercial.map((x) => `${x.name}: ${x.license}${x.via ? ` (via ${x.via})` : ""}`).join("; ")}): the video must not be used commercially, e.g. in advertising for clients.`;
      warnings.push(text);
      checks.push({ code: "non_commercial", level: "warn", text, media: lic.nonCommercial.map((x) => ({ id: x.mediaId, name: x.name, license: x.license, ...(x.via ? { via: x.via } : {}) })), count: lic.nonCommercial.length });
    }
    if (lic.attributions.length) {
      const text = `When you publish, credit: ${lic.attributions.join("; ")}`;
      warnings.push(text);
      checks.push({ code: "attribution", level: "warn", text, values: lic.attributions });
    }
    if (lic.obligations.length) checks.push({ code: "obligation", level: "warn", text: `Duties of the licences in this export: ${lic.obligations.join("; ")}`, values: lic.obligations });
    const unknown = media.filter((m) => !m.gen);
    if (unknown.length) checks.push({ code: "unknown_origin", level: "info", text: `${unknown.length} medium${unknown.length === 1 ? " has" : "s have"} no passport (added before E2.2): their origin counts as imported.`, media: named(unknown), count: unknown.length });
    const links = (project.references || []).map((r) => linkMarkerView(r)).filter((m): m is NonNullable<ReturnType<typeof linkMarkerView>> => !!m && (!range || (m.timelineStart < range.end && m.timelineStart + (m.out - m.in) > range.start)));
    if (links.length) checks.push({ code: "link_markers", level: "info", text: `${links.length} YouTube link marker${links.length === 1 ? " is a note" : "s are notes"} for the edit, not clips: not in the exported video.`, count: links.length });
    // E2.6 (note 22 §3.6): outside media without a rights basis make the export a draft — never a block.
    const noBasis = rightsUnknown(project, range);
    if (noBasis.length)
      checks.push({ code: "rights_unknown", level: "warn", text: `${noBasis.length} outside medi${noBasis.length === 1 ? "um has" : "a have"} no rights basis yet (${noBasis.slice(0, 5).map((m) => m.name).join(", ")}): the export is a draft (marked gargona:draft=1 in the file) until the creator says where each came from and on what basis, in the rights window.`, media: named(noBasis), count: noBasis.length });
    const run = project.fast;
    if (project.mode === "fast" && run && !run.chosen && run.drafts.filter((d) => d.status === "ready").length >= 2) {
      const on = activeLabel(project);
      checks.push({ code: "fast_unchosen", level: "info", text: `No draft is chosen yet: the export is draft ${on ?? "?"}, the one on screen.`, values: on ? [on] : [] });
    }
    return { checks, warnings };
  }

  /** Clamp a timeline time to [0, last frame] (an empty timeline only clamps at 0). */
  clampTime(t: number): number {
    const dur = projectDuration(this.project);
    if (!(dur > 0)) return Math.max(0, t);
    return clamp(t, 0, lastFrameTime(dur, this.project.fps));
  }

  /**
   * Start an export job. Returns at once: the job exists (status "running", phase "preparing") while
   * motion clips are pre-rendered, so the UI and Claude see it immediately and a second export to the
   * same file is refused instead of racing the first one.
   */
  private async startExport(q: any): Promise<ExportJob> {
    if (!q.outputPath || typeof q.outputPath !== "string") throw new Error("outputPath required");
    let outputPath = path.resolve(String(q.outputPath));
    if (!path.extname(outputPath)) outputPath += ".mp4";
    // A .png output is a still: the composed frame at `at` (timeline seconds; default the range's start or 0).
    const still = /\.png$/i.test(outputPath);
    const preset = still ? "still" : String(q.preset || "youtube");
    if (!still && !EXPORT_PRESETS.find((p) => p.id === preset)) throw new Error(`Unknown preset ${preset}. Options: ${EXPORT_PRESETS.map((p) => p.id).join(", ")}`);
    const busy = [...this.jobs.values()].find((j) => j.status === "running" && path.resolve(j.outputPath).toLowerCase() === outputPath.toLowerCase());
    if (busy) throw new Error(`An export to ${outputPath} is already running (job ${busy.id}, ${Math.round(busy.progress * 100)}%). Wait for it, cancel it with export.cancel, or choose another file.`);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    let range = q.range && isNum(q.range.start) && isNum(q.range.end) && q.range.end > q.range.start ? { start: Math.max(0, q.range.start), end: q.range.end } : undefined;
    const size = preset === "social" ? { width: 1080, height: 1920 } : {};
    // Export what the timeline is now; edits made while motion clips render do not leak in half-way.
    const project: Project = JSON.parse(JSON.stringify(this.project));
    const total = projectDuration(project);
    let at: number | undefined;
    if (still) {
      at = clamp(isNum(q.at) ? q.at : (range?.start ?? 0), 0, Math.max(0, total - 0.001));
      range = { start: at, end: at + Math.max(1 / Math.max(1, project.fps || 30), 0.04) };
    }
    const loudness = typeof q.loudness === "number" && isFinite(q.loudness) ? clamp(q.loudness, -30, -5) : undefined;
    const job: ExportJob & { abort?: () => void } = { id: uid(), outputPath, preset, status: "running", phase: "preparing", progress: 0, startedAt: Date.now(), durationSeconds: still ? 0 : range ? range.end - range.start : total, ...(at !== undefined ? { at } : {}) };
    // E2.6: a draft when asked for or when an outside medium has no rights basis (rights.ts rightsDraft).
    const draft = rightsDraft(still ? pictureOnly(project) : project, { range, requested: q.draft === true, lang: this.uiLanguage?.() });
    if (draft.draft) {
      job.draft = true;
      // A container that cannot carry the draft mark (.mkv, .webm, .avi…: no passport) carries the plate in
      // its picture instead: a draft never passes for a clean file.
      job.plate = draft.plate && !draft.plate.drawn && !passportFormatOf(outputPath) ? { ...draft.plate, drawn: true } : draft.plate;
    }
    // Licences at creation (note 26 §8.5): said before rendering, never a refusal (the project may not be commercial).
    // Followed through derived files and compositions: a free-tariff voice trimmed by FFmpeg is still free-tariff.
    // The same findings with codes (export.check) go on the job for the interface.
    const { checks, warnings } = this.exportChecks(project, range);
    if (warnings.length) job.warnings = warnings;
    job.checks = checks;
    this.jobs.set(job.id, job);
    // Cancelling while motion clips pre-render finishes the job at once: the UI and Claude see it
    // cancelled now, not when the (possibly minutes long) pre-render returns.
    // The journal line of the finished export goes to this project's journal, whatever is open by then;
    // the product event says whether it was a Fast project and how long its run had taken (E10.1).
    const where: ExportWhere = { p: project.id, file: this.provenance.fileFor(project), mode: project.mode === "fast" ? "fast" : "pro", fastStartedAt: project.fast?.startedAt, fastExported: !!project.fast?.exportedAt, full: !range && !still, ...(draft.plate?.unknown.length ? { rightsUnknown: draft.plate.unknown.map((m) => m.id) } : {}) };
    job.abort = () => {
      if (job.status !== "running") return;
      job.status = "cancelled";
      job.finishedAt = Date.now();
      delete job.phase;
      this.emit("export", strip(job));
      this.log({ source: "system" }, "export.finished", "Export cancelled", false);
      this.exportNote(job, where);
    };
    const fail = (e: any) => {
      if (job.status !== "running") return; // already finished and reported (cancelled while preparing)
      job.status = "error";
      job.error = e?.message || String(e);
      job.finishedAt = Date.now();
      delete job.phase;
      this.emit("export", strip(job));
      this.log({ source: "system" }, "export.finished", `Export error: ${job.error}`, false);
      this.exportNote(job, where);
    };
    this.emit("export", strip(job));
    this.renderExport(job, project, { preset, range, size, loudness, total, where, still }).catch(fail);
    return strip(job);
  }

  /** Journal line, product event and Fast plan step of an export that finished, failed or was cancelled. */
  private exportNote(job: ExportJob, where: ExportWhere) {
    // A draft says so in its line, with the outside media that had no basis («основание не указано», E2.6).
    const rights = job.draft ? { draft: true, ...(where.rightsUnknown?.length ? { rightsUnknown: where.rightsUnknown.slice(0, 50) } : {}) } : {};
    this.provenance.note({ method: "export.finished", source: "system", ok: job.status === "done", ...(job.error ? { error: job.error.slice(0, 300) } : {}), params: { jobId: job.id, preset: job.preset, status: job.status, ...rights }, ...(job.status === "done" ? { out: { files: [job.outputPath] } } : {}) }, { p: where.p, file: where.file });
    // The first finished export of a Fast run is the E10.1 figure (median ≤ 15 min from the prompt): the
    // whole video only (a range is a piece to check, decision of sprint 3), once per run even when two
    // exports finish together.
    const runKey = where.fastStartedAt ? `${where.p}:${where.fastStartedAt}` : "";
    const firstOfRun = where.mode === "fast" && !!runKey && where.full && !where.fastExported && job.status === "done" && !this.fastExportsSeen.has(runKey);
    if (firstOfRun) this.fastExportsSeen.add(runKey);
    const fastMinutes = firstOfRun ? (Date.now() - where.fastStartedAt!) / 60000 : undefined;
    // export.done says "a video was exported" (E19.8): a still is not one (the catalog stays as it is).
    if (job.preset !== "still") this.events.exportFinished(job, { mode: where.mode, fastMinutes });
    // The run the export was started in, if it is still the one open (another project, or a restarted
    // run, is not touched): checked when the edit queue gets to it, not now.
    if (job.status === "done" && where.full && where.fastStartedAt !== undefined)
      void this.whenIdle(() => this.quietly("fast", () => this.project.id === where.p && exportedFast(this.project, true, where.fastStartedAt).changed && this.emitChange()));
  }

  /** Sounding clips of the program that ducked tracks dip under: unmuted, not ducked, not text, with audio. */
  private foregroundSound(p: Project, range?: { start: number; end: number }): { c: Clip; m: MediaItem }[] {
    const out: { c: Clip; m: MediaItem }[] = [];
    for (const t of p.tracks) {
      if (t.muted || t.duck || t.kind === "text") continue;
      for (const c of t.clips) {
        if (c.kind === "text" || !c.mediaId || c.volume <= 0) continue;
        const m = p.media.find((x) => x.id === c.mediaId);
        if (!m || !m.hasAudio) continue;
        if (range && (c.start >= range.end || c.start + c.duration <= range.start)) continue;
        out.push({ c, m });
      }
    }
    return out;
  }

  /** Transcribed words of a medium (a segment without word times counts as one word), or null. */
  private wordsOf(mediaId: string): { start: number; end: number }[] | null {
    const words = this.analysis.get(mediaId)?.transcript?.segments.flatMap((s) => (s.words?.length ? s.words : [{ start: s.start, end: s.end }]));
    return words && words.length ? words : null;
  }

  /**
   * Where speech (or any foreground sound) plays on the program, in timeline seconds: what the music
   * and ambience tracks dip under on export (render-graph duck automation). Transcribed words first,
   * then the complement of detected silences (renderExport detects them first when a ducked track
   * plays), else the clips themselves.
   */
  speechActivity(p: Project, range?: { start: number; end: number }): { start: number; end: number }[] {
    const out: { start: number; end: number }[] = [];
    for (const { c, m } of this.foregroundSound(p, range)) {
      const a = this.analysis.get(m.id);
      const words = this.wordsOf(m.id);
      if (words) {
        for (const w of words) {
          const r = this.srcToTimeline(c, w.start, w.end);
          if (r) out.push(r);
        }
      } else if (a?.silences) {
        // Sound between the silences inside the clip's source range.
        let cur = c.inPoint;
        const srcEnd = c.inPoint + c.duration * c.speed;
        for (const s of [...a.silences].sort((x, y) => x.start - y.start)) {
          if (s.end <= cur) continue;
          if (s.start >= srcEnd) break;
          const r = this.srcToTimeline(c, cur, Math.min(s.start, srcEnd));
          if (r) out.push(r);
          cur = Math.max(cur, s.end);
        }
        const r = this.srcToTimeline(c, cur, srcEnd);
        if (r) out.push(r);
      } else out.push({ start: c.start, end: c.start + c.duration });
    }
    return out.sort((a, b) => a.start - b.start);
  }

  /**
   * Before an export with a ducked track: silence detection (-30 dB, 0.6 s) for every foreground medium
   * that has neither a transcript nor detected silences, so the bed dips where sound plays (b-roll noise,
   * effects) instead of under the whole length of every sounding clip. A failure leaves the clip as it was.
   */
  private async speechReady(p: Project, range: { start: number; end: number } | undefined, cancelled: () => boolean) {
    const inRange = (c: Clip) => !range || (c.start < range.end && c.start + c.duration > range.start);
    if (!p.tracks.some((t) => t.duck && !t.muted && t.clips.some((c) => c.kind !== "text" && c.volume > 0 && inRange(c)))) return;
    const todo = new Map<string, MediaItem>();
    for (const { m } of this.foregroundSound(p, range)) if (!this.wordsOf(m.id) && !this.analysis.get(m.id)?.silences) todo.set(m.id, m);
    for (const m of todo.values()) {
      if (cancelled()) return;
      try {
        await this.silencesFor(m, -30, 0.6);
      } catch (e: any) {
        this.emit("warn", `${m.name}: no silence detection for ducking (${e?.message || e}); the music dips under the whole clip`);
      }
    }
  }

  private async renderExport(job: ExportJob & { abort?: () => void }, project: Project, o: { preset: string; range?: { start: number; end: number }; size: { width?: number; height?: number }; loudness?: number; total: number; where: ExportWhere; still?: boolean }) {
    const { preset, range, size, loudness, still } = o;
    const outputPath = job.outputPath;
    const prepared = await this.prepareMotion(project, range || { start: 0, end: o.total }, () => job.status !== "running");
    if (job.status !== "running") throw new Error("cancelled");
    if (!still) await this.speechReady(prepared, range, () => job.status !== "running");
    if (job.status !== "running") throw new Error("cancelled");
    // A draft asked for carries its plate in the picture (note 22 §3.6): the watermark and the link markers' places.
    const plate = job.plate?.drawn ? { watermark: job.plate.watermark, markers: job.plate.markers } : undefined;
    // The draft is composed at project size and scaled down at the end (titles keep their proportions).
    // A still is one frame in full colour (no 4:2:0 chroma), without sound.
    const graph = still
      ? buildRenderGraph(prepared, { range, videoOnly: true, pixelFormat: "rgb24", plate })
      : buildRenderGraph(prepared, { ...size, range, loudness, plate, activity: this.speechActivity(prepared, range), ...(preset === "fast" ? { maxShortSide: 720 } : {}) });
    let encoders: Set<string>;
    try {
      encoders = await ff.availableEncoders();
    } catch (e) {
      graph.temp.cleanup();
      throw e;
    }
    if (job.status !== "running") {
      graph.temp.cleanup();
      throw new Error("cancelled");
    }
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
      case "telegram": {
        // Quality-first (crf 21) with a bitrate ceiling from the length, so the file stays under 2 GB.
        const kbps = cappedVideoKbps(graph.duration);
        codec = ["-c:v", "libx264", "-preset", "medium", "-crf", "21", "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`, "-profile:v", "high"];
        break;
      }
      default:
        codec = ["-c:v", "libx264", "-preset", "medium", "-crf", "18"];
    }
    // Render to a side file (unique per job) and rename on success, so a cancelled or failed export
    // never leaves a truncated video under the requested name, and two jobs never share a side file.
    const ext = path.extname(outputPath) || ".mp4";
    const partial = path.join(path.dirname(outputPath), `${path.basename(outputPath, ext)}.gargona-partial-${job.id}${ext}`);
    const args = still ? [...graph.args, "-frames:v", "1", "-update", "1", "-c:v", "png", partial] : [...graph.args, ...codec, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", partial];
    if (!still) job.durationSeconds = graph.duration;
    job.phase = "rendering";
    let proc: ReturnType<typeof ff.spawnProgress>;
    try {
      proc = ff.spawnProgress(args, (p) => {
        if (job.status !== "running") return;
        job.progress = clamp(p.outTimeSec / graph.duration, 0, 0.999);
        job.fps = p.fps;
        job.speed = p.speed;
        this.emit("export", strip(job));
      });
    } catch (e: any) {
      graph.temp.cleanup();
      throw new Error(`could not start ffmpeg: ${e?.message || e}`);
    }
    job.abort = () => {
      job.status = "cancelled";
      proc.child.kill("SIGKILL");
    };
    this.emit("export", strip(job));
    proc.done.then(async ({ code, stderr }) => {
      graph.temp.cleanup();
      if (job.status === "cancelled") {
        job.finishedAt = Date.now();
        fs.rmSync(partial, { force: true });
      } else if (code === 0) {
        // The passport goes into the file before it takes its name (E2.2): PNG, MP4, MOV. A draft whose
        // mark cannot be written fails (it must never pass for a clean file); a clean export keeps going
        // with a warning.
        const format = passportFormatOf(outputPath);
        if (format) {
          try {
            const body = buildFilePassport(project, { format, draft: !!job.draft, range, compositionAssets: (m) => this.assets.compositionAssets(m) });
            job.passport = await sealFile(partial, body);
          } catch (e: any) {
            if (job.draft) {
              fs.rmSync(partial, { force: true });
              job.status = "error";
              job.error = `rendered, but the draft mark could not be written into the file: ${e?.message || e}`;
            } else (job.warnings ||= []).push(`The Gargona passport could not be written into the file: ${e?.message || e}`);
          }
        } else (job.warnings ||= []).push(`${ext} files carry no Gargona passport${job.draft ? " and no draft mark, so the draft plate is drawn into the picture" : ""}: export to MP4, MOV or PNG to keep them.`);
        job.finishedAt = Date.now();
        if (job.status !== "running") {
          fs.rmSync(partial, { force: true });
        } else
          try {
            fs.renameSync(partial, outputPath);
            job.status = "done";
            job.progress = 1;
          } catch (e: any) {
            job.status = "error";
            job.error = `rendered, but could not write ${outputPath}: ${e?.message || e}`;
          }
      } else {
        job.finishedAt = Date.now();
        fs.rmSync(partial, { force: true });
        job.status = "error";
        job.error = stderr.trim().split(/\r?\n/).slice(-6).join("\n") || `ffmpeg exited with ${code}`;
      }
      delete job.phase;
      this.emit("export", strip(job));
      this.log({ source: "system" }, "export.finished", job.status === "done" ? `Export finished: ${outputPath}` : job.status === "cancelled" ? "Export cancelled" : `Export ${job.status}: ${job.error || ""}`, job.status === "done");
      this.exportNote(job, o.where);
    });
  }
}

/**
 * The subtitle track captions.generate made (role "captions"; projects from before the role existed:
 * the track named "Captions"). Overlays and default placements skip it.
 */
export function isCaptionsTrack(t: Track): boolean {
  return t.role === "captions" || t.name === "Captions";
}

/**
 * Tracks that keep playing across program cuts instead of being chopped (see Engine.applyCuts): audio
 * tracks that were not analysed for the cut (music, voice-over, sound effects).
 */
export function isBedTrack(t: Track): boolean {
  return t.kind === "audio";
}

/**
 * How much of a pause of `len` seconds the natural pause mode keeps (E4.1): `min` (2 x padding), plus a
 * quarter of the rest, at most 1 s. 0.7 s -> 0.4 s, 2 s -> ~0.73 s, 4 s and longer -> 1 s (with the
 * default padding 0.15): long pauses stay longer than short ones, as the speaker meant them.
 */
export function naturalPause(len: number, min: number): number {
  const lo = Math.max(0, min);
  return Math.min(Math.max(lo, 1), Math.max(lo, lo + (len - lo) * 0.25));
}

/** "width 641 -> 642" when a requested size was adjusted to an even one. */
function sizeNote(q: any, p: Project): string | undefined {
  const parts: string[] = [];
  for (const k of ["width", "height"] as const) {
    if (q[k] === undefined || q[k] === null || q[k] === "" || q[k] === 0) continue;
    if (Number(q[k]) !== p[k]) parts.push(`${k} ${q[k]} -> ${p[k]}`);
  }
  return parts.length ? `Video sizes must be even for H.264: ${parts.join(", ")}` : undefined;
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

/**
 * Validate and fill defaults for a project read from disk, migrating older files to PROJECT_SCHEMA
 * (schema 1 -> 2: the asset table, see migrateAssets; files are found and compositions migrated by
 * AssetLayer.afterOpen when the project is opened).
 */
export function normalizeProject(raw: any, warnings: string[] = []): Project {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks) || !Array.isArray(raw.media)) throw new Error("Not a Gargona project");
  // Schema changes after the 01.11 freeze migrate here (src/engine/schema.ts MIGRATIONS, on the raw JSON).
  // 1 -> 2 is migrateAssets, run on the normalized project: a schema 1 file becomes schema 2 first, and
  // the migrations from 2 then run on that, so the chain never skips a step. Revisions of schema 2 that
  // reshape an interim field (REVISION_MIGRATIONS) run on every file first. `warnings`: what could not be
  // read and was left out (an invalid «Это намеренно» store), for the caller to tell the creator.
  migrateRevisions(raw);
  const from = typeof raw.schema === "number" && isFinite(raw.schema) ? Math.floor(raw.schema) : 1;
  if (from >= 2) {
    migrateRaw(raw, from);
    return normalizeOnce(raw, warnings);
  }
  const two = normalizeOnce(raw, warnings);
  if (!hasMigrationsFrom(2)) return two;
  const raw2 = JSON.parse(JSON.stringify(two));
  raw2.schema = 2;
  migrateRaw(raw2, 2);
  return normalizeOnce(raw2, warnings);
}

function normalizeOnce(raw: any, warnings: string[]): Project {
  const n = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
  const p: Project = {
    id: typeof raw.id === "string" ? raw.id : uid(),
    name: typeof raw.name === "string" && raw.name ? raw.name : "Untitled",
    width: evenSize(n(raw.width, 1920), 1920),
    height: evenSize(n(raw.height, 1080), 1080),
    fps: n(raw.fps, 30) > 0 ? n(raw.fps, 30) : 30,
    media: raw.media
      // A medium needs its file: a path, or (files written without paths, e.g. by the web version) an asset.
      .filter((m: any) => m && typeof m.id === "string" && (typeof m.path === "string" || typeof m.assetId === "string"))
      .map((m: any) => {
        const item = { ...m, path: typeof m.path === "string" ? m.path : "", name: m.name || (typeof m.path === "string" ? path.basename(m.path) : m.id), duration: n(m.duration, 0), width: n(m.width, 0), height: n(m.height, 0), fps: n(m.fps, 0), hasVideo: !!m.hasVideo, hasAudio: !!m.hasAudio };
        // The passport as written (known fields, bounded sizes); a damaged one is dropped, never invented.
        const gen = m.gen !== undefined ? cleanPassport(m.gen) : null;
        if (gen) item.gen = gen;
        else delete item.gen;
        // Revision 2.3: the passport the file carried, checked again (shape and digest); else left out.
        const embedded = gen && m.gen?.embedded !== undefined ? verifyStoredPassport(m.gen.embedded) : null;
        if (embedded) gen!.embedded = embedded;
        else if (gen && m.gen?.embedded !== undefined) warnings.push(`${item.name}: the passport its file carried could not be verified and was left out.`);
        return item;
      }),
    tracks: normalizeTracks(raw.tracks),
    markers: normalizeMarkers(raw.markers),
    modifiedAt: n(raw.modifiedAt, Date.now()),
  };
  if (raw.storyboard && typeof raw.storyboard === "object" && Array.isArray(raw.storyboard.shots)) {
    p.storyboard = {
      brief: String(raw.storyboard.brief ?? ""),
      format: typeof raw.storyboard.format === "string" ? raw.storyboard.format : undefined,
      shots: raw.storyboard.shots.filter((s: any) => s && typeof s.id === "string").map((s: any) => ({ ...s, title: String(s.title ?? ""), description: String(s.description ?? ""), duration: Math.max(0.1, n(s.duration, 3)), kind: s.kind || "footage", status: s.status || "planned" })),
      updatedAt: n(raw.storyboard.updatedAt, Date.now()),
    };
    if (Array.isArray(raw.storyboard.placedClipIds)) p.storyboard.placedClipIds = raw.storyboard.placedClipIds.filter((x: any) => typeof x === "string");
  }
  if (Array.isArray(raw.references)) p.references = raw.references.filter((r: any) => r && typeof r.id === "string");
  if (Array.isArray(raw.notes)) p.notes = raw.notes.filter((x: any) => x && typeof x.id === "string" && typeof x.text === "string").map((x: any) => ({ ...x, time: Math.max(0, n(x.time, 0)), status: x.status === "resolved" ? "resolved" : "open" }));
  if (raw.brand && typeof raw.brand === "object") p.brand = raw.brand;
  if (typeof raw.speechLanguage === "string" && raw.speechLanguage) p.speechLanguage = raw.speechLanguage;
  // Revision 2.1 (E10.1): the work mode and the Fast run, its stored timelines cleaned like the project's.
  if (raw.mode === "fast" || raw.mode === "pro") p.mode = raw.mode;
  if (raw.fast !== undefined) {
    const fast = cleanFast(raw.fast, { tracks: normalizeTracks, markers: normalizeMarkers });
    if (fast) p.fast = fast;
  }
  // Revision 2.2 (E1.4): notes' craft links and resolvers, «Это намеренно» stores (validateMarks: an
  // invalid one is dropped with a warning), the feedback log.
  readCraftFields(raw, p, warnings);
  // Revision 2.3 (E2.6): the rights journal, lines of media the project has.
  readRights(raw, p, warnings);
  migrateAssets(p, raw);
  return p;
}

const fnum = (v: any, d: number) => (typeof v === "number" && isFinite(v) ? v : d);

/** Tracks read from a file (a project's, or a Fast draft's kept aside): known kinds, clips with sane values. */
export function normalizeTracks(raw: unknown): Track[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((t: any) => t && typeof t.id === "string" && ["video", "audio", "text"].includes(t.kind))
    .map((t: any) => ({
      id: t.id,
      kind: t.kind,
      name: typeof t.name === "string" ? t.name : t.kind,
      muted: !!t.muted,
      locked: !!t.locked,
      ...(t.duck ? { duck: true } : {}),
      ...(t.role === "captions" ? { role: "captions" as const } : {}),
      clips: (Array.isArray(t.clips) ? t.clips : [])
        .filter((c: any) => c && typeof c.id === "string")
        .map(({ splitOf, ...c }: any) => ({
          ...c,
          ...(c.src !== undefined ? { src: cleanSources(c.src) } : {}),
          // Revision 2.2: the clip a split took this part from (an id, or nothing).
          ...(typeof splitOf === "string" && splitOf && splitOf.length <= 200 ? { splitOf } : {}),
          kind: ["video", "audio", "text"].includes(c.kind) ? c.kind : t.kind,
          name: typeof c.name === "string" ? c.name : "",
          start: Math.max(0, fnum(c.start, 0)),
          duration: Math.max(0.04, fnum(c.duration, 1)),
          inPoint: Math.max(0, fnum(c.inPoint, 0)),
          speed: Math.min(20, Math.max(0.1, fnum(c.speed, 1))),
          volume: Math.min(4, Math.max(0, fnum(c.volume, 1))),
          fadeIn: Math.max(0, fnum(c.fadeIn, 0)),
          fadeOut: Math.max(0, fnum(c.fadeOut, 0)),
          effects: (Array.isArray(c.effects) ? c.effects : []).filter((e: any) => e && typeof e.type === "string").map((e: any) => ({ id: typeof e.id === "string" ? e.id : uid(), type: e.type, params: e.params && typeof e.params === "object" ? e.params : {} })),
          text: c.text && typeof c.text === "object" ? { content: String(c.text.content ?? ""), style: { ...DEFAULT_TEXT_STYLE, ...(c.text.style || {}) } } : undefined,
        })),
    }));
}

/** Markers read from a file. */
export function normalizeMarkers(raw: unknown): Marker[] {
  return (Array.isArray(raw) ? raw : []).filter((m: any) => m && typeof m.id === "string").map((m: any) => ({ id: m.id, time: Math.max(0, fnum(m.time, 0)), label: String(m.label ?? "Marker"), color: typeof m.color === "string" ? m.color : "#f5a623" }));
}
