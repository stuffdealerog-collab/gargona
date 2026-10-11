// The presentation layer between the engine and the snake (DESIGN §6.4): project diffs and
// activity entries become PresenceEvents. The engine's ActivityEntry carries only method, target
// and ok, so what an edit did (which clips were cut, moved, trimmed, created, removed) is read from
// the project diff of the commit it caused. Pure functions: no DOM writes, no engine calls.
import type { ActivityEntry, Clip, MediaItem, Project, Track } from "../../shared/types";
import { METHOD_VERB, activityToPresence, type PresenceEvent, type PresenceTarget, type PresenceVerb } from "../../renderer-next/presence";

// ── project diff ────────────────────────────────────────────────────────────────────────────

export interface ClipGeo {
  id: string;
  trackId: string;
  kind: Clip["kind"];
  mediaId?: string;
  start: number;
  duration: number;
  inPoint: number;
  speed: number;
  /** everything else (volume, fades, effects, text…) for "tune" detection */
  props: string;
  clip: Clip;
}

export interface ClipChange {
  before: ClipGeo;
  after: ClipGeo;
  /** keys of Clip that changed besides geometry (volume, effects, text…) */
  fields: string[];
}

export interface ProjectDiff {
  at: number;
  addedClips: ClipGeo[];
  removedClips: ClipGeo[];
  changedClips: ClipChange[];
  addedMedia: MediaItem[];
  removedMedia: MediaItem[];
  changedMedia: MediaItem[];
  changedTracks: Track[];
}

const GEO_KEYS = new Set(["id", "start", "duration", "inPoint", "speed"]);

function geoOf(c: Clip, trackId: string): ClipGeo {
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(c).sort()) if (!GEO_KEYS.has(k)) rest[k] = (c as unknown as Record<string, unknown>)[k];
  return { id: c.id, trackId, kind: c.kind, mediaId: c.mediaId, start: c.start, duration: c.duration, inPoint: c.inPoint, speed: c.speed || 1, props: JSON.stringify(rest), clip: c };
}

/** Projects are immutable snapshots from the engine: each one is indexed once (big caption tracks). */
const indexMemo = new WeakMap<Project, Map<string, ClipGeo>>();

export function indexClips(p: Project | null): Map<string, ClipGeo> {
  if (!p) return new Map();
  const hit = indexMemo.get(p);
  if (hit) return hit;
  const m = new Map<string, ClipGeo>();
  for (const t of p.tracks) for (const c of t.clips) m.set(c.id, geoOf(c, t.id));
  indexMemo.set(p, m);
  return m;
}

const near = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) <= eps;

function changedFields(a: Clip, b: Clip): string[] {
  const out: string[] = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (GEO_KEYS.has(k)) continue;
    const va = (a as unknown as Record<string, unknown>)[k], vb = (b as unknown as Record<string, unknown>)[k];
    if (va === vb) continue;
    if (typeof va === "object" || typeof vb === "object") {
      if (JSON.stringify(va) !== JSON.stringify(vb)) out.push(k);
    } else out.push(k);
  }
  return out;
}

/** What one commit changed. null when the project itself was switched (new / open). */
export function diffProjects(a: Project | null, b: Project | null, at = Date.now()): ProjectDiff | null {
  if (!a || !b || a.id !== b.id) return null;
  const A = indexClips(a), B = indexClips(b);
  const d: ProjectDiff = { at, addedClips: [], removedClips: [], changedClips: [], addedMedia: [], removedMedia: [], changedMedia: [], changedTracks: [] };
  for (const [id, g] of B) {
    const o = A.get(id);
    if (!o) {
      d.addedClips.push(g);
      continue;
    }
    if (o.trackId !== g.trackId || !near(o.start, g.start) || !near(o.duration, g.duration) || !near(o.inPoint, g.inPoint) || !near(o.speed, g.speed) || o.props !== g.props) {
      d.changedClips.push({ before: o, after: g, fields: o.props !== g.props ? changedFields(o.clip, g.clip) : [] });
    }
  }
  for (const [id, g] of A) if (!B.has(id)) d.removedClips.push(g);
  const ma = new Map(a.media.map((m) => [m.id, m])), mb = new Map(b.media.map((m) => [m.id, m]));
  for (const m of b.media) {
    const o = ma.get(m.id);
    if (!o) d.addedMedia.push(m);
    else if (o !== m && JSON.stringify(o) !== JSON.stringify(m)) d.changedMedia.push(m);
  }
  for (const m of a.media) if (!mb.has(m.id)) d.removedMedia.push(m);
  const ta = new Map(a.tracks.map((t) => [t.id, t]));
  for (const t of b.tracks) {
    const o = ta.get(t.id);
    if (o && (o.muted !== t.muted || o.locked !== t.locked || !!o.duck !== !!t.duck || o.name !== t.name)) d.changedTracks.push(t);
  }
  return d;
}

export function isEmptyDiff(d: ProjectDiff | null): boolean {
  return !d || (!d.addedClips.length && !d.removedClips.length && !d.changedClips.length && !d.addedMedia.length && !d.removedMedia.length && !d.changedMedia.length && !d.changedTracks.length);
}

/** Several commits behind one activity entry (an edit made of inner edits) as one diff. */
export function mergeDiffs(list: ProjectDiff[]): ProjectDiff | null {
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  // net effect: first "before", last "after"
  const out: ProjectDiff = { at: list[list.length - 1].at, addedClips: [], removedClips: [], changedClips: [], addedMedia: [], removedMedia: [], changedMedia: [], changedTracks: [] };
  const before = new Map<string, ClipGeo | null>(); // null = did not exist before
  const after = new Map<string, ClipGeo | null>(); // null = gone
  for (const d of list) {
    for (const g of d.addedClips) {
      if (!before.has(g.id)) before.set(g.id, null);
      after.set(g.id, g);
    }
    for (const g of d.removedClips) {
      if (!before.has(g.id)) before.set(g.id, g);
      after.set(g.id, null);
    }
    for (const c of d.changedClips) {
      if (!before.has(c.after.id)) before.set(c.after.id, c.before);
      after.set(c.after.id, c.after);
    }
    out.addedMedia.push(...d.addedMedia);
    out.removedMedia.push(...d.removedMedia);
    out.changedMedia.push(...d.changedMedia);
    out.changedTracks.push(...d.changedTracks);
  }
  for (const [id, b] of before) {
    const a = after.get(id) ?? null;
    if (!b && a) out.addedClips.push(a);
    else if (b && !a) out.removedClips.push(b);
    else if (b && a) out.changedClips.push({ before: b, after: a, fields: b.props !== a.props ? changedFields(b.clip, a.clip) : [] });
  }
  const addedIds = new Set(out.addedMedia.map((m) => m.id));
  out.removedMedia = out.removedMedia.filter((m) => !addedIds.has(m.id));
  return out;
}

// ── names (never ids, §6.4) ─────────────────────────────────────────────────────────────────

export interface NameCtx {
  project: Project | null;
  quoted: (text: string) => string;
  title: string;
  /** a motion template's localized name when the media still carries the engine's default (English) name */
  template?: (templateId: string, mediaName: string) => string | undefined;
  /** the noun for an unnamed motion graphic («моушн») */
  motion?: string;
  /** where a Media bin tile is (scoped to the bin: the Brain's result tiles carry the same data-media-id) */
  mediaTarget?: (mediaId: string) => PresenceTarget;
}

/** Built-in motion templates (assets/motion/templates): their names are localized, never shown in English. */
export const MOTION_TEMPLATES = new Set(["kinetic-title", "logo-reveal", "end-card", "quote-card", "lower-third", "callout", "chart-bars", "stat-counter", "transition-wipe", "captions", "three-orbit"]);
/** Template params that hold the words on screen, most telling first. */
const TEXT_PARAMS = ["text", "title", "headline", "name", "quote", "label"];

function clean(s: string, max = 28): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function mediaName(m: MediaItem | undefined | null): string | undefined {
  if (!m) return undefined;
  const n = m.name || m.path.split(/[\\/]/).pop() || "";
  return n ? clean(n, 32) : undefined;
}

/**
 * A motion graphic by what it says («НОВЫЙ KLING»), else its template in the UI language («Плашка с
 * именем»), else the name Claude gave it; never the engine's English template name. Other media: the file.
 */
export function motionMediaName(m: MediaItem | undefined | null, ctx: NameCtx): string | undefined {
  if (!m) return undefined;
  if (m.kind !== "motion") return mediaName(m);
  const p = m.motion?.params as Record<string, unknown> | undefined;
  for (const k of TEXT_PARAMS) {
    const v = p?.[k];
    if (typeof v === "string" && v.trim()) return ctx.quoted(clean(v, 24));
  }
  const tpl = m.motion?.template ? ctx.template?.(m.motion.template, m.name || "") : undefined;
  if (tpl) return ctx.quoted(tpl);
  const own = (m.name || "").trim();
  if (!own || /^motion$/i.test(own) || (m.motion?.template && MOTION_TEMPLATES.has(m.motion.template) && !ctx.template)) return ctx.motion;
  return ctx.quoted(clean(own, 24));
}

export function clipName(c: Clip | undefined | null, ctx: NameCtx): string | undefined {
  if (!c) return undefined;
  if (c.text?.content) return ctx.quoted(clean(c.text.content, 24));
  const m = c.mediaId ? ctx.project?.media.find((x) => x.id === c.mediaId) : undefined;
  if (m) return motionMediaName(m, ctx);
  if (c.kind === "text") return ctx.title;
  return c.name ? clean(c.name) : undefined;
}

// ── diff → events ───────────────────────────────────────────────────────────────────────────

export interface FeedCtx extends NameCtx {
  /** the method label for the first event of an operation («Режу паузы»), already localized */
  label?: string;
  /** every event gets this label (undo / redo) */
  labelAll?: string;
  fps: number;
  /** is the element on screen (inspector field visible…) */
  exists: (selector: string) => boolean;
  /** the Inspector shows this clip */
  inspecting: (clipId: string) => boolean;
  /** the method that caused the diff (source tiles for addClip) */
  method: string;
  /** cap for animated events of one commit (the rest only count) */
  max?: number;
}

const css = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

/** Inspector field keys for clip properties (data-inspector-field), most specific first. */
function fieldFor(fields: string[]): string | null {
  for (const f of ["text", "effects", "volume", "fadeIn", "fadeOut", "speed", "transform", "opacity"]) if (fields.includes(f)) return f;
  return fields[0] ?? null;
}

/** Source end (seconds of the source) of a clip. */
const srcEnd = (g: ClipGeo) => g.inPoint + g.duration * g.speed;

/**
 * Turns one edit's net project change into choreography: cuts (strike), removals (swallow, with the
 * ripple neighbours that slid), new clips (ink, bitten from their Media tile), moves, trims, tunes,
 * imports. Ripple shifts that follow a cut or a removal are not separate moves.
 */
export function eventsFromDiff(d: ProjectDiff, ctx: FeedCtx): PresenceEvent[] {
  const out: PresenceEvent[] = [];
  const project = ctx.project;
  const frame = 1 / Math.max(1, ctx.fps || 30) + 1e-3;
  const consumed = new Set<string>();
  const after = indexClips(project);
  const tracksCut = new Set<string>();
  const name = (g: ClipGeo | undefined) => (g ? clipName(g.clip, ctx) : undefined);

  // cuts: an added piece that continues an existing clip which got shorter (split, or a cut that removed a range)
  const strikes: PresenceEvent[] = [];
  for (const x of [...d.addedClips].sort((a, b) => a.start - b.start)) {
    let left: ClipChange | undefined;
    for (const c of d.changedClips) {
      const L = c.after;
      if (L.trackId !== x.trackId) continue;
      if (!near(L.start + L.duration, x.start, frame)) continue;
      if (L.mediaId !== x.mediaId || L.kind !== x.kind) continue;
      if (x.mediaId && x.inPoint < srcEnd(L) - frame) continue;
      if (c.before.duration <= L.duration + 1e-3) continue;
      left = c;
      break;
    }
    // a split of an already-split piece: the new piece's left neighbour can itself be new
    if (!left) {
      const L = [...after.values()].find((g) => g.trackId === x.trackId && g.id !== x.id && near(g.start + g.duration, x.start, frame) && g.mediaId === x.mediaId && g.kind === x.kind && d.addedClips.some((a) => a.id === g.id));
      if (L && (!x.mediaId || x.inPoint >= srcEnd(L) - frame)) {
        strikes.push({ verb: "strike", target: { clipId: L.id, trackId: x.trackId }, clipIds: [L.id, x.id], time: x.start, name: name(L) });
        consumed.add(x.id);
        tracksCut.add(x.trackId);
        continue;
      }
    }
    if (!left) continue;
    consumed.add(x.id);
    consumed.add(left.after.id);
    tracksCut.add(x.trackId);
    strikes.push({ verb: "strike", target: { clipId: left.after.id, trackId: x.trackId }, clipIds: [left.after.id, x.id], time: x.start, name: name(left.after) });
  }
  // a range removed across two clips: the left one lost its tail, the right one its head
  for (const r of d.changedClips) {
    const B = r.after;
    if (consumed.has(B.id) || !(B.inPoint > r.before.inPoint + 1e-3)) continue;
    const A = d.changedClips.find((c) => c.after.trackId === B.trackId && c.after.id !== B.id && near(c.after.start + c.after.duration, B.start, frame) && c.before.duration > c.after.duration + 1e-3);
    if (!A) continue;
    consumed.add(B.id);
    consumed.add(A.after.id);
    tracksCut.add(B.trackId);
    strikes.push({ verb: "strike", target: { clipId: A.after.id, trackId: B.trackId }, clipIds: [A.after.id, B.id], time: B.start, name: name(A.after) });
  }
  out.push(...strikes);

  // removals: the ghost is bitten and pulled down; ripple neighbours on the same track slide
  const removedTracks = new Set(d.removedClips.map((g) => g.trackId));
  for (const g of d.removedClips) {
    const neighbours = d.changedClips
      .filter((c) => c.after.trackId === g.trackId && c.before.trackId === g.trackId && !consumed.has(c.after.id) && near(c.before.duration, c.after.duration) && c.after.start < c.before.start - 1e-3)
      .map((c) => c.after.id);
    neighbours.forEach((id) => consumed.add(id));
    out.push({ verb: "remove", target: { clipId: g.id, trackId: g.trackId }, clipIds: neighbours.length ? [g.id, ...neighbours] : undefined, name: name(g) });
  }

  // new clips: ink (the head bites the Media tile first when the clip came from one)
  const inks = d.addedClips.filter((g) => !consumed.has(g.id)).sort((a, b) => a.start - b.start);
  for (const g of inks) {
    consumed.add(g.id);
    const fromTile = ctx.method === "timeline.addClip" && g.mediaId && ctx.exists(`[data-media-id="${css(g.mediaId)}"]`);
    out.push({ verb: "ink", target: { clipId: g.id, trackId: g.trackId }, source: fromTile ? { mediaId: g.mediaId } : undefined, name: name(g) });
  }

  // moves, trims, tunes
  for (const c of d.changedClips) {
    const a = c.after, b = c.before;
    if (consumed.has(a.id)) continue;
    const geoSame = near(a.start, b.start) && near(a.duration, b.duration) && near(a.inPoint, b.inPoint) && a.trackId === b.trackId && near(a.speed, b.speed);
    // ripple: shifted left after a cut or a removal on its track, nothing else changed
    const rippled = (tracksCut.has(a.trackId) || removedTracks.has(a.trackId)) && a.trackId === b.trackId && near(a.duration, b.duration) && near(a.inPoint, b.inPoint) && !c.fields.length;
    if (rippled) continue;
    // a speed change also changes the length: it reads as a setting, not a trim
    if (!near(a.speed, b.speed) && a.trackId === b.trackId && near(a.start, b.start)) c.fields = [...new Set(["speed", ...c.fields])];
    else if (!geoSame) {
      if (a.trackId !== b.trackId || (near(a.duration, b.duration) && near(a.inPoint, b.inPoint))) {
        out.push({ verb: "move", target: { clipId: a.id, trackId: a.trackId }, name: name(a) });
      } else {
        const edge: "start" | "end" = !near(a.start, b.start) || !near(a.inPoint, b.inPoint) ? "start" : "end";
        out.push({ verb: "trim", target: { clipId: a.id, trackId: a.trackId }, edge, name: name(a) });
      }
      continue;
    }
    if (c.fields.length) {
      const f = fieldFor(c.fields);
      const fieldSel = f ? `[data-inspector-field="${css(f)}"]` : null;
      const target: PresenceTarget = f && fieldSel && ctx.inspecting(a.id) && ctx.exists(fieldSel) ? { field: f } : { clipId: a.id, trackId: a.trackId };
      out.push({ verb: "tune", target, name: name(a) });
    }
  }
  for (const t of d.changedTracks) out.push({ verb: "tune", target: { trackId: t.id }, name: clean(t.name) });

  // media: imports (carried in from the window edge), creations (motion, captions, storyboards: ink,
  // §6.3), removals, motion re-renders (tune the clip)
  const tile = (id: string): PresenceTarget => ctx.mediaTarget?.(id) ?? { mediaId: id };
  const creation = /^(motion|captions|storyboard|montage)\./.test(ctx.method);
  for (const m of d.addedMedia) {
    if (m.kind === "motion" || creation) {
      // placed on the timeline: the clip's ink already shows it
      if (!d.addedClips.some((g) => g.mediaId === m.id)) out.push({ verb: "ink", target: tile(m.id), name: motionMediaName(m, ctx) });
      continue;
    }
    out.push({ verb: "import", target: tile(m.id), name: mediaName(m) });
  }
  for (const m of d.removedMedia) out.push({ verb: "remove", target: { mediaId: m.id }, name: motionMediaName(m, ctx) });
  for (const m of d.changedMedia) {
    const clip = project?.tracks.flatMap((t) => t.clips.map((c) => ({ c, t }))).find((x) => x.c.mediaId === m.id);
    if (clip && !consumed.has(clip.c.id) && !out.some((e) => e.target?.clipId === clip.c.id)) out.push({ verb: "tune", target: { clipId: clip.c.id, trackId: clip.t.id }, name: motionMediaName(m, ctx) });
  }

  // one operation reads as one gesture: cap the animated events, the last one counts the rest
  const max = ctx.max ?? 8;
  let list = out;
  if (list.length > max) {
    const rest = list.slice(max);
    list = list.slice(0, max);
    const last = list[list.length - 1];
    last.count = (last.count ?? 1) + rest.reduce((n, e) => n + (e.count ?? 1), 0);
  }
  if (ctx.labelAll) for (const e of list) e.label = ctx.labelAll;
  else if (ctx.label && list.length) list[0].label = ctx.label;
  return list;
}

// ── activity → events (no diff: looks, listens, reads, exports, failures) ───────────────────

export const LOOK_METHODS = new Set(["timeline.look", "motion.look", "notes.look", "media.frames"]);
export const LISTEN_METHODS = new Set(["media.transcribe", "media.beats"]);
/** Research commands that start a job (the rest only read or save results). */
export const RESEARCH_JOB_METHODS = new Set(["research.youtubeSearch", "research.youtubeWatch", "research.youtubeTranscript", "research.channelStyle", "research.telegramChannel", "research.webRead", "research.analyzeStyle"]);

/** Methods whose effect is read from the project diff (any engine edit). */
export function isEditMethod(method: string): boolean {
  const v = METHOD_VERB[method];
  if (v && v !== "look" && v !== "listen" && v !== "read" && v !== "export") return true;
  return /^(timeline|media|motion|captions|storyboard|history|montage|brand)\./.test(method) && !LOOK_METHODS.has(method) && !LISTEN_METHODS.has(method) && !/\.(get|list|status|transcript|detectSilence|detectScenes|findText|look|frames|beats|export|templates)$/.test(method);
}

export function verbOf(method: string): PresenceVerb | undefined {
  return METHOD_VERB[method];
}

/** "mcp__gargona__timeline_split_clip" → "timeline.splitClip" (null for other servers). */
export function toolMethod(name: string): string | null {
  const m = name.match(/^mcp__gargona__([a-z]+)_(.+)$/);
  if (!m) return null;
  return `${m[1]}.${m[2].replace(/_([a-z])/g, (_s, c: string) => c.toUpperCase())}`;
}

/** "mcp__chatgpt-image-bridge__generate_image" → "chatgpt-image-bridge" (null for Gargona / built-ins). */
export function toolServer(name: string): string | null {
  const m = name.match(/^mcp__(.+?)__(.+)$/);
  if (!m || m[1] === "gargona") return null;
  return m[1];
}

/** Fallback for methods with a verb but no visible diff (a tune that set the same value…). */
export function fallbackEvent(e: ActivityEntry, name?: string): PresenceEvent | null {
  return activityToPresence(e, { name: () => name });
}
