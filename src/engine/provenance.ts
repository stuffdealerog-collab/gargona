// Provenance (E2.2 v0, E2.3 minimum): where every piece of a project came from.
//
//   passport   MediaItem.gen: who and what made a medium (origin, head, model, prompt, seed, price,
//              licence at creation). Every medium gets one when it enters the project: the caller's
//              facts (media.import { gen }, the cloud head) or what Gargona itself knows (an import from
//              disk or a URL, a motion composition, an FFmpeg output).
//   sources    Clip.src: who set each key value of a clip (cut, volume, fades, effects, text): the
//              creator, Claude, or nobody (a command's or template's default). Written after every edit,
//              in the same undo step, from a before/after comparison of the values.
//   journal    provenance.jsonl next to the project: one line per command that changed the project or
//              wrote a file (parameters without long texts, input and output asset ids, the reason Claude
//              gave, the plan step). Append-only, no size limit; undo is a line of its own.
//
// The engine calls before() / stamp() / record() around every top-level command (Engine.run). The
// work per command is bounded by the number of clips and media (no file access on the command path:
// lines are written in a batch right after it); provenance.stats reports what it costs.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import type { CommandContext, Engine } from "./engine";
import { assetFolder, assetIdsIn } from "./assets";
import { activeLabel, currentStep } from "./fast";
import { youtubeSigns } from "./file-meta";
import type { Clip, ClipValueKey, GenPassport, MediaItem, MediaOrigin, PassportLicense, Project, ProvenanceEntry, ValueSource } from "../shared/types";

export const JOURNAL_FILE = "provenance.jsonl";
export const MEDIA_ORIGINS: readonly MediaOrigin[] = ["live", "generated", "tts", "imported", "motion", "derived"];
export const VALUE_KEYS: readonly ClipValueKey[] = ["cut", "volume", "fade", "effects", "text"];

/** Commands that change nothing in the project but write files or analysis worth a journal line. */
const JOURNALED_READS = new Set(["project.save", "export.start", "tools.ffmpeg", "motion.export", "media.transcribe", "media.transcriptEdit", "rights.csv"]);
/**
 * Commands that compose many clips at once: the values they pick themselves (Ken Burns on stills, music
 * fades, caption styles) are their defaults, not a choice of whoever asked for the composition. Listed
 * parameters are the caller's explicit choice for a key.
 */
const COMPOSITE: Record<string, Partial<Record<ClipValueKey, string[]>>> = {
  "storyboard.assemble": {},
  "montage.beatSync": { volume: ["muteClips"] },
  "captions.generate": { text: ["fontSize", "color", "position", "box", "boxColor", "uppercase", "params"] },
  "timeline.autoCutSilence": {},
  "timeline.removeWords": {},
  "timeline.removeRanges": {},
};

/**
 * Commands that swap whole timelines (a Fast draft brought on screen, E10.1): the clips that change are
 * another draft's, not edits of values, so they never stamp value sources (Clip.src).
 */
const SWAPS = new Set(["fast.draft.show", "fast.draft.new", "fast.choose"]);

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CONTENT_ID = /^c1:[0-9a-f]{32}$/;
const MAX_IDS = 200;
const MAX_HELD = 2000;

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
/**
 * A name-like fact (model, head, provider, job id...): letters, digits and `. _ : / @ + # ( ) -` with single
 * spaces, short. These go into Claude's project summary, and a project file is untrusted input (17 §9.5):
 * no quotes, brackets, newlines or markup can ride along.
 */
const ident = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = v
    .replace(/[^\p{L}\p{N} ._:/@+#()-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return s || undefined;
};
const fin = (v: unknown): number | undefined => (typeof v === "number" && isFinite(v) ? v : undefined);
const httpUrl = (v: unknown, max: number): string | undefined => {
  const s = str(v, max);
  return s && /^https?:\/\//i.test(s) ? s : undefined;
};

/** A flat bag of settings: up to 40 keys, short strings, finite numbers, booleans. */
function bag(v: unknown): Record<string, string | number | boolean> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (n >= 40) break;
    const key = k.trim().slice(0, 60);
    if (!key) continue;
    if (typeof x === "boolean") out[key] = x;
    else if (typeof x === "number" && isFinite(x)) out[key] = x;
    else if (typeof x === "string") out[key] = x.slice(0, 500);
    else continue;
    n++;
  }
  return n ? out : undefined;
}

export function cleanLicense(v: unknown): PassportLicense | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  const l: PassportLicense = {};
  const id = str(r.id, 80);
  if (id) l.id = id;
  const name = str(r.name, 120);
  if (name) l.name = name;
  const tariff = str(r.tariff, 80);
  if (tariff) l.tariff = tariff;
  if (typeof r.commercial === "boolean") l.commercial = r.commercial;
  const attribution = str(r.attribution, 500);
  if (attribution) l.attribution = attribution;
  if (Array.isArray(r.obligations)) {
    const ob = r.obligations.map((x) => str(x, 200)).filter((x): x is string => !!x).slice(0, 10);
    if (ob.length) l.obligations = ob;
  }
  const url = httpUrl(r.url, 500);
  if (url) l.url = url;
  return Object.keys(l).length ? l : undefined;
}

const byOf = (ctx: CommandContext): GenPassport["by"] => (ctx.source === "ui" ? "user" : ctx.source === "claude" ? "claude" : "system");

/**
 * A passport from untrusted input (a tool call, a project file): known fields only, bounded sizes,
 * name-like facts in a safe character set. `by` and `at` are the caller's to give (never taken from the
 * input when `fixed` says so); a passport read from a file without `at` gets 0 (unknown), never the
 * time it was opened. Returns null for something that is not an object.
 */
export function cleanPassport(raw: unknown, fixed: { by?: GenPassport["by"]; at?: number } = {}): GenPassport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const origin = MEDIA_ORIGINS.includes(r.origin as MediaOrigin) ? (r.origin as MediaOrigin) : "imported";
  const by = fixed.by || (["user", "claude", "system"].includes(r.by as string) ? (r.by as GenPassport["by"]) : "system");
  const at = fin(r.at);
  const g: GenPassport = { v: 1, origin, by, at: fixed.at ?? (at !== undefined && at >= 0 ? at : 0) };
  for (const [k, max] of [["head", 120], ["connector", 120], ["tool", 80], ["provider", 64], ["model", 100], ["modelVersion", 64], ["substitutedFor", 100], ["job", 120]] as const) {
    const s = ident(r[k], max);
    if (s) g[k] = s;
  }
  const file = str(r.file, 260);
  if (file) g.file = file;
  const prompt = str(r.prompt, 8000);
  if (prompt) g.prompt = prompt;
  const neg = str(r.negativePrompt, 4000);
  if (neg) g.negativePrompt = neg;
  if (typeof r.seed === "number" && isFinite(r.seed)) g.seed = r.seed;
  else if (typeof r.seed === "string" && r.seed.trim()) g.seed = r.seed.trim().slice(0, 100);
  const params = bag(r.params);
  if (params) g.params = params;
  const details = bag(r.details);
  if (details) g.details = details;
  if (r.cost && typeof r.cost === "object" && !Array.isArray(r.cost)) {
    const c = r.cost as Record<string, unknown>;
    const cost: NonNullable<GenPassport["cost"]> = {};
    const usd = fin(c.usd);
    if (usd !== undefined && usd >= 0) cost.usd = Math.round(usd * 1e6) / 1e6;
    const credits = fin(c.credits);
    if (credits !== undefined && credits >= 0) cost.credits = Math.round(credits * 1000) / 1000;
    const native = str(c.native, 120);
    if (native) cost.native = native;
    if (Object.keys(cost).length) g.cost = cost;
  }
  const license = cleanLicense(r.license);
  if (license) g.license = license;
  if (Array.isArray(r.inputs)) {
    const ins = [...new Set(r.inputs.filter((x): x is string => typeof x === "string" && ASSET_ID.test(x)))].slice(0, 50);
    if (ins.length) g.inputs = ins;
  }
  const url = httpUrl(r.sourceUrl, 2048);
  if (url) g.sourceUrl = url;
  if (typeof r.contentId === "string" && CONTENT_ID.test(r.contentId)) g.contentId = r.contentId;
  const updatedAt = fin(r.updatedAt);
  if (updatedAt !== undefined && !fixed.at) g.updatedAt = updatedAt;
  return g;
}

/** Clip.src from a project file: known keys and well-formed sources only (anything else is unknown). */
export function cleanSources(raw: unknown): Clip["src"] | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Partial<Record<ClipValueKey, ValueSource>> = {};
  for (const k of VALUE_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (v === "user" || v === "claude" || v === "default" || v === "brand" || (typeof v === "string" && /^ref:[A-Za-z0-9_-]{1,64}$/.test(v))) out[k] = v as ValueSource;
  }
  return out;
}

// ---------------------------------------------------------------------------------------- origins

/** What a clip is made of: its medium's origin, "text" for a typed title, null when unknown. */
export function clipOrigin(p: Project, c: Clip): MediaOrigin | "text" | null {
  if (c.kind === "text" || !c.mediaId) return c.text ? (c.src ? "text" : null) : null;
  const m = p.media.find((x) => x.id === c.mediaId);
  return m?.gen?.origin || null;
}

/**
 * Origin in the judge's vocabulary (src/craft Origin: generated, tts, live, imported, motion) for a
 * medium: "derived" takes the origin its inputs share (an FFmpeg re-encode of a generation is judged as
 * a generation), else imported. Null when the medium has no passport (decision 140: judged as imported).
 */
export function judgeOrigin(p: Project, mediaId: string, depth = 0): Exclude<MediaOrigin, "derived"> | null {
  const m = p.media.find((x) => x.id === mediaId);
  const g = m?.gen;
  if (!g) return null;
  if (g.origin !== "derived") return g.origin;
  if (depth > 4 || !g.inputs?.length) return "imported";
  const of = new Set<string>();
  for (const a of g.inputs) {
    const src = p.media.find((x) => x.assetId === a);
    of.add((src && judgeOrigin(p, src.id, depth + 1)) || "imported");
  }
  return of.size === 1 ? ([...of][0] as Exclude<MediaOrigin, "derived">) : "imported";
}

export interface ClipProvenance {
  clipId: string;
  trackId: string;
  track: string;
  kind: Clip["kind"];
  start: number;
  end: number;
  origin: MediaOrigin | "text" | null;
  mediaId?: string;
  assetId?: string;
  name: string;
  by?: GenPassport["by"] | ValueSource;
  head?: string;
  model?: string;
  license?: PassportLicense;
  src?: Clip["src"];
}

export interface TimelineProvenance {
  /** Seconds of the timeline where anything plays (muted tracks left out). */
  duration: number;
  /** Seconds where every clip playing has a known origin. */
  known: number;
  /** known / duration (1 for an empty timeline): the E2.2 acceptance figure (≥ 0.9). */
  coverage: number;
  /** Seconds where at least one clip playing has a known origin. */
  knownAny: number;
  /** Seconds of clips by origin (overlapping layers each count). */
  byOrigin: Record<string, number>;
  clips: ClipProvenance[];
  /** Clips whose origin is unknown (media without a passport, titles from before E2.3). */
  unknown: string[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Provenance of every clip on the timeline and how much of the timeline's length it explains. */
export function timelineProvenance(p: Project): TimelineProvenance {
  const clips: ClipProvenance[] = [];
  const events: { t: number; d: number; unknown: number }[] = [];
  const byOrigin: Record<string, number> = {};
  for (const t of p.tracks) {
    if (t.muted) continue;
    for (const c of t.clips) {
      if (!(c.duration > 0)) continue;
      const origin = clipOrigin(p, c);
      const m = c.mediaId ? p.media.find((x) => x.id === c.mediaId) : undefined;
      const g = m?.gen;
      const e: ClipProvenance = { clipId: c.id, trackId: t.id, track: t.name, kind: c.kind, start: r3(c.start), end: r3(c.start + c.duration), origin, name: c.name };
      if (m) {
        e.mediaId = m.id;
        if (m.assetId) e.assetId = m.assetId;
      }
      if (g) {
        e.by = g.by;
        if (g.head) e.head = g.head;
        if (g.model) e.model = g.model;
        if (g.license) e.license = g.license;
      } else if (origin === "text") e.by = c.src?.text || "default";
      if (c.src) e.src = c.src;
      clips.push(e);
      byOrigin[origin || "unknown"] = r3((byOrigin[origin || "unknown"] || 0) + c.duration);
      const unknown = origin ? 0 : 1;
      events.push({ t: c.start, d: 1, unknown }, { t: c.start + c.duration, d: -1, unknown: -unknown });
    }
  }
  events.sort((a, b) => a.t - b.t || a.d - b.d);
  let playing = 0;
  let unknown = 0;
  let last = 0;
  let duration = 0;
  let known = 0;
  let knownAny = 0;
  for (const ev of events) {
    const span = ev.t - last;
    if (span > 0 && playing > 0) {
      duration += span;
      if (unknown === 0) known += span;
      if (unknown < playing) knownAny += span;
    }
    playing += ev.d;
    unknown += ev.unknown;
    last = ev.t;
  }
  return { duration: r3(duration), known: r3(known), coverage: duration > 0 ? Math.round((known / duration) * 10000) / 10000 : 1, knownAny: r3(knownAny), byOrigin, clips, unknown: clips.filter((c) => !c.origin).map((c) => c.clipId) };
}

/** How deep licences are followed through derived files and compositions (as judgeOrigin). */
const LICENSE_DEPTH = 4;

export interface LicenseHit {
  mediaId: string;
  name: string;
  license: string;
  /** The medium on the timeline it reaches the export through (an FFmpeg output, a composition), if not itself. */
  via?: string;
  viaMediaId?: string;
}

/** Asset ids a composition loads by gargona://asset URL, from its params only (no file access). */
const paramsAssets = (m: MediaItem): string[] => assetIdsIn(JSON.stringify(m.motion?.params || {}).slice(0, 200000));

/**
 * Non-commercial media in the export and the credit lines a publication must carry (note 26 §8.5): the
 * media on the timeline, and what they were made from — the inputs of a derived file (an FFmpeg output of
 * a free-tariff TTS keeps its licence) and the files a composition loads (a non-commercial picture inside
 * a motion clip), followed up to LICENSE_DEPTH steps. `compositionAssets` reads a composition's HTML
 * (AssetLayer.compositionAssets); without it only the composition's params are searched.
 */
export function licenseReport(
  p: Project,
  range?: { start: number; end: number },
  compositionAssets?: (m: MediaItem) => string[],
): { nonCommercial: LicenseHit[]; attributions: string[]; obligations: string[] } {
  const byId = new Map(p.media.map((m) => [m.id, m]));
  const byAsset = new Map<string, MediaItem>();
  for (const m of p.media) if (m.assetId && !byAsset.has(m.assetId)) byAsset.set(m.assetId, m);
  // Breadth first: media on the timeline before what they were made from (a file used both ways is named once, as itself).
  const queue: { m: MediaItem; via?: MediaItem; depth: number }[] = [];
  const seen = new Set<string>();
  for (const t of p.tracks) {
    if (t.muted) continue;
    for (const c of t.clips) {
      if (!c.mediaId || seen.has(c.mediaId) || (range && !(c.start < range.end && c.start + c.duration > range.start))) continue;
      const m = byId.get(c.mediaId);
      if (!m) continue;
      seen.add(m.id);
      queue.push({ m, depth: 0 });
    }
  }
  const nonCommercial: LicenseHit[] = [];
  const attributions = new Set<string>();
  const obligations = new Set<string>();
  const flagged = new Set<string>(); // top medium + licence already reported
  for (let i = 0; i < queue.length; i++) {
    const { m, via, depth } = queue[i];
    const l = m.gen?.license;
    if (l) {
      const label = l.name || l.tariff || l.id || "non-commercial";
      const top = via || m;
      // A derived file that carries its input's licence already names it: the input is not listed twice.
      if (l.commercial === false && !flagged.has(`${top.id}|${label}`)) {
        flagged.add(`${top.id}|${label}`);
        nonCommercial.push({ mediaId: m.id, name: m.name, license: label, ...(via ? { via: via.name, viaMediaId: via.id } : {}) });
      }
      if (l.attribution) attributions.add(l.attribution);
      for (const o of l.obligations || []) obligations.add(o);
    }
    if (depth >= LICENSE_DEPTH) continue;
    const from = new Set<string>(m.gen?.inputs || []);
    if (m.kind === "motion") for (const a of compositionAssets ? compositionAssets(m) : paramsAssets(m)) from.add(a);
    for (const a of from) {
      const src = byAsset.get(a);
      if (!src || seen.has(src.id)) continue;
      seen.add(src.id);
      queue.push({ m: src, via: via || m, depth: depth + 1 });
    }
  }
  return { nonCommercial, attributions: [...attributions], obligations: [...obligations] };
}

/**
 * The licence a file made from `inputs` (asset ids) carries at creation (tools.ffmpeg): the strictest of
 * its inputs' licences. Non-commercial if any input is; commercial only if every input says so; every
 * credit line and duty. Undefined when no input has a licence.
 */
export function inheritedLicense(p: Project, inputs: string[]): PassportLicense | undefined {
  const ls: PassportLicense[] = [];
  let unknown = 0;
  for (const a of new Set(inputs)) {
    const m = p.media.find((x) => x.assetId === a);
    if (m?.gen?.license) ls.push(m.gen.license);
    else unknown++;
  }
  if (!ls.length) return undefined;
  if (ls.length === 1 && !unknown) return { ...ls[0], ...(ls[0].obligations ? { obligations: [...ls[0].obligations] } : {}) };
  const strict = ls.find((l) => l.commercial === false) || ls[0];
  const out: PassportLicense = {};
  for (const k of ["id", "name", "tariff", "url"] as const) if (strict[k]) out[k] = strict[k];
  if (ls.some((l) => l.commercial === false)) out.commercial = false;
  else if (!unknown && ls.every((l) => l.commercial === true)) out.commercial = true;
  const credits = [...new Set(ls.map((l) => l.attribution).filter((x): x is string => !!x))];
  if (credits.length) out.attribution = credits.join("; ").slice(0, 500);
  const duties = [...new Set(ls.flatMap((l) => l.obligations || []))].slice(0, 10);
  if (duties.length) out.obligations = duties;
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------------------------------- journal

/** Parameters kept in the journal as their length and hash: composition code and generation prompts (the passport has the prompt). */
const HASHED_PARAMS = new Set(["html", "code", "prompt", "negativePrompt"]);

/** Journal parameters: no internal keys, long texts cut, composition code and prompts replaced by their size and hash. */
export function journalParams(q: unknown): Record<string, unknown> | undefined {
  if (!q || typeof q !== "object") return undefined;
  const walk = (v: unknown, key: string, depth: number): unknown => {
    if (typeof v === "string") {
      if (HASHED_PARAMS.has(key)) return { chars: v.length, sha256: crypto.createHash("sha256").update(v).digest("hex").slice(0, 16) };
      return v.length > 300 ? `${v.slice(0, 300)}…(+${v.length - 300})` : v;
    }
    if (typeof v === "number" || typeof v === "boolean" || v === null) return v;
    if (Array.isArray(v)) {
      const items = v.slice(0, 50).map((x) => walk(x, key, depth + 1));
      if (v.length > 50) items.push(`…+${v.length - 50}`);
      return items;
    }
    if (v && typeof v === "object") {
      if (depth >= 3) return "{…}";
      const out: Record<string, unknown> = {};
      let n = 0;
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k.startsWith("__") || x === undefined || typeof x === "function") continue;
        if (++n > 40) break;
        out[k] = walk(x, k, depth + 1);
      }
      return out;
    }
    return undefined;
  };
  const out = walk(q, "", 0) as Record<string, unknown>;
  delete out.reason;
  delete out.planStep;
  return Object.keys(out).length ? out : undefined;
}

/** Journal lines of a file, oldest first (damaged lines skipped). */
export function readJournal(file: string): ProvenanceEntry[] {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: ProvenanceEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.method === "string" && typeof e.at === "number") out.push(e);
    } catch {
      /* a half-written last line */
    }
  }
  return out;
}

interface Pending {
  file: string;
  projectId: string;
  line: string;
  /** The command the line belongs to: its share of the write is added to its cost. */
  cost?: Cost;
}

/** What a command looked like before it ran (see Provenance.before). */
export interface PreImage {
  method: string;
  ctx: CommandContext;
  projectId: string;
  t0: number;
  cost: number;
  params?: Record<string, unknown>;
  reason?: string;
  planStep?: { index: number; total: number };
  /** The Fast step running and the draft on screen when the command started (E10.1). */
  step?: string;
  draft?: string;
  inputs: string[];
  /** Stamped commands: value signatures of every clip, and the media and asset ids there were. */
  stamp: boolean;
  composite?: Partial<Record<ClipValueKey, string[]>>;
  /** Composites only: the keys the caller set explicitly (COMPOSITE parameters). */
  explicit?: Set<ClipValueKey>;
  clips?: Map<string, PreClip>;
  media?: Set<string>;
  assets?: Set<string>;
  out?: ProvenanceEntry["out"];
}

/** A clip as it was before a command: what a piece cut from it inherits. */
interface PreClip {
  sig: string[];
  /** Media id, or the text of a title: pieces of one clip share it. */
  of: string;
  trackId: string;
  srcStart: number;
  srcEnd: number;
  src?: Clip["src"];
}

/** Signature of each key value of a clip (and the track it sits on, part of the cut). */
function signature(c: Clip, trackId: string): string[] {
  return [
    `${trackId}|${c.start}|${c.duration}|${c.inPoint}|${c.speed}`,
    String(c.volume),
    `${c.fadeIn}|${c.fadeOut}`,
    (c.effects || []).map((e) => `${e.type}${JSON.stringify(e.params || {})}`).join(";"),
    c.text ? `${c.text.content}\u0000${JSON.stringify(c.text.style || {})}` : "",
  ];
}
/** Signature values of a clip nobody set: unity volume, no fades, no effects. */
const DEFAULT_SIG: (string | null)[] = [null, "1", "0|0", "", null];

/** What pieces of one clip share: its medium, or a title's text. */
const pieceKey = (c: Clip): string => (c.mediaId ? `m:${c.mediaId}` : c.text ? `t:${c.text.content}` : "");

/**
 * Whether a piece cut from a clip still holds the clip's value of key `i` (so it keeps the clip's source,
 * known or unknown): the same value, or for fades the clip's fades with the side at the new edge dropped.
 */
function keepsValue(i: number, now: string[], was: string[]): boolean {
  if (now[i] === was[i]) return true;
  if (VALUE_KEYS[i] !== "fade") return false;
  const [ni, no] = now[i].split("|");
  const [wi, wo] = was[i].split("|");
  return (ni === wi || ni === "0") && (no === wo || no === "0");
}

export interface ProvenanceStats {
  entries: number;
  commands: number;
  /** Whole cost per command: the work around it plus its share of writing the journal file. */
  avgMs: number;
  p95Ms: number;
  maxMs: number;
  /** The part spent writing journal lines to disk (after the command, batched). */
  writeAvgMs: number;
  writeP95Ms: number;
  file: string | null;
}

/** Cost of one journaled command: in memory around it, and its share of the file write after it. */
interface Cost {
  mem: number;
  write: number;
}

export class Provenance {
  private pending: Pending[] = [];
  /** Lines of a project that is still empty and unsaved: written once it has a file or content. */
  private held: { projectId: string; lines: string[] } = { projectId: "", lines: [] };
  private timer: NodeJS.Immediate | null = null;
  /** Where each project's lines went last (a save moves the journal to the new asset folder). */
  private lastFile = new Map<string, string>();
  private seq = 0;
  private costs: Cost[] = [];
  private entries = 0;
  /** Journal files a write failed for (warned once per file until a write succeeds again). */
  private unwritable = new Set<string>();

  constructor(private engine: Engine) {}

  private get p(): Project {
    return this.engine.project;
  }

  /** The journal file of a project: in its asset folder; null while it is unsaved and empty. */
  fileFor(p: Project = this.p): string | null {
    if (!p.path && !p.media.length && !p.tracks.some((t) => t.clips.length)) return null;
    return path.join(assetFolder(p, this.engine.cacheDir), JOURNAL_FILE);
  }

  /** Called before a top-level command runs. Null for commands that are not journaled (reads). */
  before(method: string, q: any, ctx: CommandContext, def: { mutates: boolean; noUndo?: boolean }): PreImage | null {
    if (!def.mutates && !JOURNALED_READS.has(method)) return null;
    const t0 = performance.now();
    const p = this.p;
    const pre: PreImage = { method, ctx, projectId: p.id, t0, cost: 0, params: journalParams(q), inputs: this.inputsOf(q), stamp: def.mutates && !def.noUndo && !SWAPS.has(method) };
    const reason = str(q?.reason, 500) || str(q?.why, 500);
    if (reason) pre.reason = reason;
    const ps = q?.planStep;
    if (ps && typeof ps === "object" && fin(ps.index) !== undefined && fin(ps.total) !== undefined && ps.total > 0) pre.planStep = { index: Math.round(ps.index), total: Math.round(ps.total) };
    // Inside a running Fast step the command is part of that step's body (the Spira node it becomes, E10.2).
    if (!method.startsWith("fast.")) {
      const cur = currentStep(p);
      if (cur) {
        pre.planStep = pre.planStep ?? { index: cur.index, total: cur.total };
        pre.step = cur.step.id;
      }
    }
    const draft = activeLabel(p);
    if (draft) pre.draft = draft;
    if (pre.stamp) {
      const clips = new Map<string, PreClip>();
      for (const t of p.tracks) for (const c of t.clips) clips.set(c.id, { sig: signature(c, t.id), of: pieceKey(c), trackId: t.id, srcStart: c.inPoint, srcEnd: c.inPoint + c.duration * c.speed, ...(c.src ? { src: { ...c.src } } : {}) });
      pre.clips = clips;
      pre.media = new Set(p.media.map((m) => m.id));
      pre.assets = new Set((p.assets || []).map((a) => a.id));
      pre.composite = COMPOSITE[method];
      if (pre.composite) {
        // An atomic command sets what it changes by its caller's choice; a composite only the keys named here.
        const named = pre.composite;
        const patch = q?.patch && typeof q.patch === "object" ? { ...q, ...q.patch } : q || {};
        pre.explicit = new Set(VALUE_KEYS.filter((k) => (named[k] || []).some((x) => patch[x] !== undefined)));
      }
    }
    pre.cost = performance.now() - t0;
    return pre;
  }

  /** Asset ids a command reads: media it names, the media of the clips it names, files its code loads. */
  private inputsOf(q: any): string[] {
    if (!q || typeof q !== "object") return [];
    const p = this.p;
    const out = new Set<string>();
    const media = (id: unknown) => {
      if (typeof id !== "string") return;
      const m = p.media.find((x) => x.id === id);
      if (m?.assetId) out.add(m.assetId);
    };
    media(q.mediaId);
    media(q.musicMediaId);
    if (Array.isArray(q.mediaIds)) q.mediaIds.slice(0, MAX_IDS).forEach(media);
    const clipIds: unknown[] = [q.clipId, ...(Array.isArray(q.clipIds) ? q.clipIds.slice(0, MAX_IDS) : [])];
    if (clipIds.some((x) => typeof x === "string")) {
      const want = new Set(clipIds.filter((x): x is string => typeof x === "string"));
      for (const t of p.tracks) for (const c of t.clips) if (want.has(c.id)) media(c.mediaId);
    }
    if (typeof q.assetId === "string" && ASSET_ID.test(q.assetId)) out.add(q.assetId);
    if (typeof q.html === "string") for (const id of assetIdsIn(q.html)) out.add(id);
    if (q.params && typeof q.params === "object") for (const id of assetIdsIn(JSON.stringify(q.params).slice(0, 200000))) out.add(id);
    if (q.gen && Array.isArray(q.gen.inputs)) for (const id of q.gen.inputs) if (typeof id === "string" && ASSET_ID.test(id)) out.add(id);
    return [...out].slice(0, MAX_IDS);
  }

  /**
   * After a successful edit, inside its undo step: a passport for every new medium that came without
   * one, and the sources of the key values that changed. Never changes a project the command left as
   * it was (so a no-op edit still makes no undo step).
   */
  stamp(pre: PreImage) {
    if (!pre.stamp || pre.projectId !== this.p.id) return;
    const t = performance.now();
    const p = this.p;
    const by: ValueSource = pre.ctx.source === "ui" ? "user" : pre.ctx.source === "claude" ? "claude" : "default";
    const created: string[] = [];
    const changed: string[] = [];
    const seen = new Set<string>();
    const after: { c: Clip; trackId: string; now: string[] }[] = [];
    for (const track of p.tracks) {
      for (const c of track.clips) {
        seen.add(c.id);
        after.push({ c, trackId: track.id, now: signature(c, track.id) });
      }
    }
    // Clips this command cut (their cut changed, or they are gone), by what their pieces share: a new
    // clip cut from one of them is a piece and inherits its sources, known or unknown (E2.3).
    let cutFrom: Map<string, PreClip[]> | null = null;
    const parentOf = (c: Clip, trackId: string): PreClip | null => {
      const key = pieceKey(c);
      if (!key) return null;
      if (!cutFrom) {
        cutFrom = new Map();
        const cutNow = new Map(after.map((x) => [x.c.id, x.now[0]]));
        for (const [id, pc] of pre.clips!) {
          if (!pc.of || cutNow.get(id) === pc.sig[0]) continue;
          const list = cutFrom.get(pc.of);
          if (list) list.push(pc);
          else cutFrom.set(pc.of, [pc]);
        }
      }
      const from = c.inPoint;
      const to = c.inPoint + c.duration * c.speed;
      const inside = (cutFrom.get(key) || []).filter((pc) => from >= pc.srcStart - 1e-3 && to <= pc.srcEnd + 1e-3);
      return inside.find((pc) => pc.trackId === trackId) || inside[0] || null;
    };
    const isDefault = (i: number, now: string[]) => DEFAULT_SIG[i] !== null && now[i] === DEFAULT_SIG[i];
    for (const { c, trackId, now } of after) {
      const before = pre.clips!.get(c.id);
      let src: Partial<Record<ClipValueKey, ValueSource>> | undefined;
      if (!before) {
        created.push(c.id);
        // A piece of a split or cut: its cut is new, every other value it kept from its parent keeps the
        // parent's source — or none when the parent's was unknown (a clip from an older file), so a value
        // the creator once set never turns into Claude's or a default by being cut.
        const parent = parentOf(c, trackId);
        src = { ...(c.src || {}) };
        VALUE_KEYS.forEach((k, i) => {
          if (k === "cut") src![k] = by;
          else if (k === "text" && !c.text) return;
          else if (parent) {
            if (keepsValue(i, now, parent.sig)) {
              // A fade both of whose sides the cut dropped is no longer anyone's.
              const v = isDefault(i, now) && now[i] !== parent.sig[i] ? undefined : parent.src?.[k];
              if (v) src![k] = v;
              else delete src![k];
            } else if (isDefault(i, now)) delete src![k];
            else src![k] = this.sourceFor(pre, k, by);
          } else if (c.src && c.src[k]) return; // a copy of a clip (the spread copied its sources)
          else if (isDefault(i, now)) delete src![k];
          else src![k] = this.sourceFor(pre, k, by);
        });
      } else {
        let diff = false;
        const cut = now[0] !== before.sig[0];
        VALUE_KEYS.forEach((k, i) => {
          if (now[i] === before.sig[i]) return;
          if (!diff) {
            src = { ...(c.src || {}) };
            diff = true;
          }
          if (k === "cut") src![k] = by;
          else if (cut && k === "fade" && keepsValue(i, now, before.sig)) {
            // The cut dropped the fade at its new edge: what is left is the same choice, by the same hand.
            if (isDefault(i, now)) delete src![k];
          } else src![k] = this.sourceFor(pre, k, by);
        });
        if (diff) changed.push(c.id);
      }
      if (src && !sameSources(c.src, src)) c.src = src;
    }
    const removed = [...pre.clips!.keys()].filter((id) => !seen.has(id));
    const newMedia: string[] = [];
    for (const m of p.media) {
      if (pre.media!.has(m.id)) continue;
      newMedia.push(m.id);
      if (!m.gen) m.gen = this.defaultPassport(m, pre);
    }
    const newAssets = (p.assets || []).filter((a) => !pre.assets!.has(a.id)).map((a) => a.id);
    const out: NonNullable<ProvenanceEntry["out"]> = {};
    let more = 0;
    const put = (k: "assets" | "media" | "clips" | "removed" | "changed", ids: string[]) => {
      if (!ids.length) return;
      out[k] = ids.slice(0, MAX_IDS);
      more += Math.max(0, ids.length - MAX_IDS);
    };
    put("assets", newAssets);
    put("media", newMedia);
    put("clips", created);
    put("removed", removed);
    put("changed", changed);
    if (more) out.more = more;
    pre.out = out;
    pre.cost += performance.now() - t;
  }

  /** Source of a key value a command changed: its caller's, or the command's default (composites). */
  private sourceFor(pre: PreImage, k: ClipValueKey, by: ValueSource): ValueSource {
    if (by === "default") return "default";
    if (pre.composite && !pre.explicit!.has(k)) return "default";
    return by;
  }

  /** What Gargona knows about a medium that came without a passport (by the command that added it). */
  private defaultPassport(m: MediaItem, pre: PreImage): GenPassport {
    const a = m.assetId ? (this.p.assets || []).find((x) => x.id === m.assetId) : undefined;
    const g: GenPassport = { v: 1, origin: m.kind === "motion" ? "motion" : "imported", by: byOf(pre.ctx), at: Date.now(), tool: pre.method };
    if (m.kind === "motion") {
      g.head = "motion";
      if (m.motion?.template) g.details = { template: m.motion.template };
    }
    if (a?.sourceUrl) g.sourceUrl = a.sourceUrl;
    if (m.kind !== "motion" && m.name) g.file = m.name.slice(0, 260);
    if (a?.contentId) g.contentId = a.contentId;
    return g;
  }

  /** After a command (successful or not): its journal line. */
  record(pre: PreImage, r: { ok: boolean; result?: any; error?: string; undoable?: boolean }) {
    const t = performance.now();
    const e: ProvenanceEntry = { v: 1, p: this.p.id, seq: ++this.seq, at: Date.now(), ms: Math.round((t - pre.t0) * 10) / 10, method: pre.method, source: pre.ctx.source, ok: r.ok };
    if (pre.ctx.client) e.client = pre.ctx.client.slice(0, 64);
    if (!r.ok && r.error) e.error = r.error.slice(0, 300);
    if (r.undoable) e.undoable = true;
    if (pre.reason) e.reason = pre.reason;
    if (pre.planStep) e.planStep = pre.planStep;
    if (pre.step) e.step = pre.step;
    if (pre.draft) e.draft = pre.draft;
    if (pre.params) e.params = pre.params;
    if (pre.inputs.length) e.inputs = pre.inputs;
    const out: NonNullable<ProvenanceEntry["out"]> = r.ok && pre.out && pre.projectId === this.p.id ? { ...pre.out } : {};
    const files = r.ok ? filesOf(pre.method, r.result) : [];
    if (files.length) out.files = files;
    if (Object.keys(out).length) e.out = out;
    const cost: Cost = { mem: 0, write: 0 };
    this.append(e, cost);
    cost.mem = pre.cost + (performance.now() - t);
    this.measure(cost);
  }

  /**
   * A line for something that happened outside a command (an export finishing). `where`: the project it
   * belongs to and its journal (taken when the work started: the creator may have opened another since).
   */
  note(e: Omit<ProvenanceEntry, "v" | "p" | "seq" | "at"> & { at?: number }, where?: { p: string; file: string | null }) {
    const entry = { v: 1, p: where?.p ?? this.p.id, seq: ++this.seq, ...e, at: e.at ?? Date.now() } as ProvenanceEntry;
    if (where && where.p !== this.p.id) {
      if (!where.file) return;
      this.pending.push({ file: where.file, projectId: where.p, line: JSON.stringify(entry) });
      if (!this.timer) this.timer = setImmediate(() => this.flush());
      return;
    }
    this.append(entry);
  }

  private measure(c: Cost) {
    this.entries++;
    this.costs.push(c);
    if (this.costs.length > 2000) this.costs.splice(0, this.costs.length - 1000);
  }

  /** What the journal costs a command (the queued lines are written first, so their write counts). */
  stats(): ProvenanceStats {
    this.flush();
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const sorted = (xs: number[]) => xs.sort((a, b) => a - b);
    const q = (s: number[], f: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(f * s.length))] : 0);
    const avg = (s: number[]) => (s.length ? s.reduce((x, y) => x + y, 0) / s.length : 0);
    const total = sorted(this.costs.map((c) => c.mem + c.write));
    const write = sorted(this.costs.map((c) => c.write));
    return { entries: this.entries, commands: total.length, avgMs: round(avg(total)), p95Ms: round(q(total, 0.95)), maxMs: round(total[total.length - 1] || 0), writeAvgMs: round(avg(write)), writeP95Ms: round(q(write, 0.95)), file: this.fileFor() };
  }

  private append(e: ProvenanceEntry, cost?: Cost) {
    const line = JSON.stringify(e);
    const file = this.fileFor();
    if (!file) {
      if (this.held.projectId !== e.p) this.held = { projectId: e.p, lines: [] };
      this.held.lines.push(line);
      if (this.held.lines.length > MAX_HELD) this.held.lines.splice(0, this.held.lines.length - MAX_HELD);
      return;
    }
    if (this.held.lines.length) {
      if (this.held.projectId === e.p) for (const l of this.held.lines) this.pending.push({ file, projectId: e.p, line: l });
      this.held = { projectId: "", lines: [] };
    }
    this.pending.push({ file, projectId: e.p, line, cost });
    if (!this.timer) this.timer = setImmediate(() => this.flush());
  }

  /** Write what is queued (in order). Called right after commands, before reads, on save and on quit. */
  flush() {
    if (this.timer) {
      clearImmediate(this.timer);
      this.timer = null;
    }
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    let i = 0;
    while (i < batch.length) {
      const { file, projectId } = batch[i];
      let j = i;
      const lines: string[] = [];
      while (j < batch.length && batch[j].file === file && batch[j].projectId === projectId) lines.push(batch[j++].line);
      const t0 = performance.now();
      try {
        this.carry(projectId, file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, `${lines.join("\n")}\n`);
        this.lastFile.set(projectId, file);
        this.unwritable.delete(file);
      } catch (err: any) {
        // A read-only project folder: said once, not on every command.
        if (!this.unwritable.has(file)) {
          this.unwritable.add(file);
          this.engine.emit("warn", `Provenance journal not written (${file}): ${err?.message || err}`);
        }
      }
      const share = (performance.now() - t0) / lines.length;
      for (let k = i; k < j; k++) if (batch[k].cost) batch[k].cost!.write += share;
      i = j;
    }
  }

  /**
   * The project's journal moved (first save, save as): its earlier lines go to the new place first. A
   * journal of another project already there is kept under a dated name.
   */
  private carry(projectId: string, file: string) {
    const prev = this.lastFile.get(projectId);
    if (!prev || prev.toLowerCase() === file.toLowerCase() || !fs.existsSync(prev)) return;
    if (fs.existsSync(file)) {
      const first = readJournal(file)[0];
      if (!first || first.p === projectId) return;
      fs.renameSync(file, file.replace(/\.jsonl$/, `.${Date.now()}.jsonl`));
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(prev, file);
  }

  /** Journal lines of the open project (written ones and those still queued), filtered. */
  list(f: { clipId?: string; mediaId?: string; assetId?: string; method?: string; source?: string; since?: number; limit?: number; step?: string; draft?: string } = {}): ProvenanceEntry[] {
    this.flush();
    const file = this.fileFor();
    const all = file ? readJournal(file) : this.held.projectId === this.p.id ? this.held.lines.map((l) => JSON.parse(l) as ProvenanceEntry) : [];
    const assetOf = f.mediaId ? this.p.media.find((m) => m.id === f.mediaId)?.assetId : undefined;
    const hit = (e: ProvenanceEntry) => {
      if (f.method && e.method !== f.method && !e.method.startsWith(`${f.method}.`)) return false;
      if (f.source && e.source !== f.source) return false;
      if (f.step && e.step !== f.step) return false;
      if (f.draft && e.draft !== f.draft) return false;
      if (f.since !== undefined && e.at < f.since) return false;
      if (f.clipId) {
        const o = e.out || {};
        const named = [o.clips, o.removed, o.changed].some((l) => l?.includes(f.clipId!)) || JSON.stringify(e.params || {}).includes(f.clipId);
        if (!named) return false;
      }
      if (f.mediaId) {
        const named = JSON.stringify(e.params || {}).includes(f.mediaId) || !!e.out?.media?.includes(f.mediaId) || (!!assetOf && (!!e.inputs?.includes(assetOf) || !!e.out?.assets?.includes(assetOf)));
        if (!named) return false;
      }
      if (f.assetId && !e.inputs?.includes(f.assetId) && !e.out?.assets?.includes(f.assetId)) return false;
      return true;
    };
    const out = all.filter(hit);
    const limit = Math.max(1, Math.min(5000, Math.round(fin(f.limit) ?? 200)));
    return out.length > limit ? out.slice(-limit) : out;
  }
}

function sameSources(a: Clip["src"] | undefined, b: Clip["src"]): boolean {
  if (!a || !b) return a === b;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => (a as any)[k] === (b as any)[k]);
}

/** Files a journaled read wrote (export target, FFmpeg outputs, a motion export, the saved project). */
function filesOf(method: string, r: any): string[] {
  if (!r || typeof r !== "object") return [];
  const one = (v: unknown) => (typeof v === "string" && v ? [v] : []);
  switch (method) {
    case "export.start":
      return one(r.outputPath);
    case "motion.export":
    case "project.save":
    case "rights.csv":
      return one(r.path);
    case "tools.ffmpeg":
      return Array.isArray(r.outputs) ? r.outputs.filter((x: unknown) => typeof x === "string").slice(0, 50) : [];
    case "media.importUrl":
      return Array.isArray(r.files) ? r.files.filter((x: unknown) => typeof x === "string").slice(0, 50) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------- commands

/**
 * Passport for an imported file: the caller's facts (`given`: media.import { gen } or { passports } by
 * path) and what Gargona knows itself, which always wins: the address it downloaded the file from, the
 * file's name and its content id (never taken from the caller, 17 §9.5: a swap must stay visible).
 */
export function importPassport(given: unknown, ctx: CommandContext, file: string, asset: { sourceUrl?: string; contentId?: string } | undefined, notes: string[]): GenPassport {
  const fixed = { by: byOf(ctx), at: Date.now() };
  const g = cleanPassport(given, fixed) ?? cleanPassport({}, fixed)!;
  if (!given || typeof given !== "object" || Array.isArray(given)) g.tool = "media.import";
  if (g.origin === "live" && ctx.source !== "ui") {
    // The creator's own shooting is a statement about rights (E2.6): only the creator makes it.
    g.origin = "imported";
    notes.push(`${path.basename(file)}: only the creator can mark media as their own shooting (origin "live"); recorded as "imported".`);
  } else if (g.origin === "live" && youtubeSigns({ names: [file], urls: [asset?.sourceUrl, g.sourceUrl], file })) {
    g.origin = "imported";
    notes.push(`${path.basename(file)}: ${YOUTUBE_NOT_OWN} Recorded as "imported".`);
  }
  if (asset?.sourceUrl) g.sourceUrl = asset.sourceUrl;
  g.file = path.basename(file).slice(0, 260);
  delete g.contentId;
  if (asset?.contentId) g.contentId = asset.contentId;
  return g;
}

const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const prune = <T extends Record<string, unknown>>(o: T): T => {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || (typeof o[k] === "object" && !Array.isArray(o[k]) && !Object.keys(o[k] as object).length)) delete o[k];
  return o;
};

/**
 * Passport facts of a cloud head result (E6.2) from the job the gateway returned (GET /v1/jobs/:id, its
 * jobView): who served it (provider, model, the model asked for when the region routing replaced it),
 * the price in credits, the job id, the model licence and its credit line, the route snapshot. `extra`:
 * what the cloud head knows besides the job (the prompt and settings it sent, the input assets, the
 * tool name, origin "tts" for a voice). The job's facts win over `extra`'s. Raw facts: media.import
 * cleans them (cleanPassport) like any passport.
 */
export function cloudJobPassport(job: unknown, extra?: unknown): Record<string, unknown> {
  const j = objOf(job);
  const pp = objOf(j.passport);
  const params = objOf(j.params);
  const out = objOf(j.output);
  const x = objOf(extra);
  const xp = objOf(x.params);
  const model = (typeof pp.model === "string" && pp.model) || (typeof j.servedModel === "string" && j.servedModel) || (typeof j.model === "string" && j.model) || undefined;
  const voice = typeof out.mime === "string" && /^audio\//i.test(out.mime) && /tts|voice|speech/i.test(String(model || ""));
  // A refunded job cost nothing: no price goes into the passport.
  const credits = j.refundReason ? undefined : (fin(j.priceCredits) ?? fin(pp.priceCredits));
  const g: Record<string, unknown> = {
    origin: x.origin === "tts" || x.origin === "generated" ? x.origin : voice ? "tts" : "generated",
    head: "cloud",
    tool: typeof x.tool === "string" ? x.tool : "cloud.generate",
    provider: typeof pp.provider === "string" ? pp.provider : typeof j.provider === "string" ? j.provider : undefined,
    model,
    substitutedFor: pp.substitutedFrom && typeof pp.requestedModel === "string" ? pp.requestedModel : undefined,
    prompt: typeof params.prompt === "string" ? params.prompt : x.prompt,
    negativePrompt: typeof params.negativePrompt === "string" ? params.negativePrompt : x.negativePrompt,
    seed: fin(params.seed) ?? x.seed,
    params: prune({ ...xp, durationSec: fin(params.durationSec) ?? fin(out.durationSec) ?? xp.durationSec, aspectRatio: typeof params.aspectRatio === "string" ? params.aspectRatio : xp.aspectRatio, width: fin(out.width), height: fin(out.height) }),
    cost: credits !== undefined ? { credits } : undefined,
    license: prune({ id: typeof pp.licence === "string" ? pp.licence : undefined, attribution: typeof pp.attribution === "string" ? pp.attribution : undefined }),
    inputs: Array.isArray(x.inputs) ? x.inputs : undefined,
    job: typeof j.id === "string" ? j.id : undefined,
    sourceUrl: typeof out.url === "string" ? out.url : undefined,
    details: prune({ title: pp.title, providerModel: pp.providerModel, routeSnapshot: pp.routeSnapshot, ownerTermsSnapshot: pp.ownerTermsSnapshot, substitutionNote: pp.substitutionNote, createdAt: fin(pp.createdAt) } as Record<string, unknown>),
  };
  return prune(g);
}

/**
 * Licences of connector results that Gargona knows by the person's tariff (note 26 §8.5): fixed when the
 * file is made, never following a later upgrade. A connector or tariff not listed gets no licence (the
 * passport then says nothing about it, and the export does not guess).
 */
const CONNECTOR_LICENSES: Record<string, (tariff: string) => PassportLicense | undefined> = {
  // ElevenLabs: the free plan (any wording with "free", a trial) is non-commercial and must credit
  // elevenlabs.io in the title; what was made on it stays so after an upgrade. Only the paid plans named
  // below are commercial; any other word ("unknown", a typo) is no licence: nothing guessed either way.
  elevenlabs: (raw) => {
    const t = raw.replace(/\s+/g, " ").trim();
    if (/\bfree\b|trial/i.test(t)) return { id: "elevenlabs-free", name: "ElevenLabs Free", tariff: "ElevenLabs Free", commercial: false, attribution: "elevenlabs.io", obligations: ['"elevenlabs.io" in the title of the published video'] };
    const m = /^(?:elevenlabs )?(starter|creator|pro|scale|business|enterprise|independent publisher|growing business)(?: (?:plan|tier|subscription))?$/i.exec(t);
    if (!m) return undefined;
    const plan = m[1]
      .toLowerCase()
      .split(" ")
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(" ");
    return { id: "elevenlabs-paid", name: `ElevenLabs ${plan}`, tariff: `ElevenLabs ${plan}`, commercial: true };
  },
};

/** What a head's tool name says the file is (a voice, or another generation). */
const ttsTool = /(^|[_.\-\s])(tts|text_to_speech|speech|voice|dub|dubbing|clone)([_.\-\s]|$)/i;

/**
 * Passport facts of a file a connected MCP head made (ElevenLabs, Tripo, Higgsfield...), from what the
 * call was: the head (connector) and tool, the person's tariff there when known, and the kind of result.
 * Raw facts for media.import (it cleans them).
 */
export function connectorPassport(raw: unknown): Record<string, unknown> {
  const c = objOf(raw);
  // a head's name up to 120 characters (the Спира's HEAD_NAME, the head import's GARGONA_IMPORT_HEAD)
  const head = ident(c.head ?? c.connector, 120)?.toLowerCase();
  const tool = ident(c.tool, 80);
  const tariff = str(c.tariff, 60);
  const kind = typeof c.kind === "string" ? c.kind.toLowerCase() : "";
  const origin = kind === "voice" || kind === "tts" || (!!tool && ttsTool.test(tool)) ? "tts" : "generated";
  const lic = head && tariff ? CONNECTOR_LICENSES[head]?.(tariff) : undefined;
  return prune({ origin, head, connector: ident(c.connector, 120)?.toLowerCase() ?? head, tool, license: lic ? { ...lic } : undefined, job: ident(c.job, 120) } as Record<string, unknown>);
}

/**
 * Why a gateway job may not become a medium of the project (thrown), checked before anything is imported:
 *   - it comes from Claude: the job's facts win over the caller's, so only Gargona's cloud head (source
 *     "system") or the interface brings one — Claude passes what it knows as `gen`;
 *   - it did not succeed (failed, refunded, cancelled, still running);
 *   - the server's check keeps it out of the project (E1.3: check.intoProject false — refunded,
 *     regenerated, kept out, or still being checked).
 */
export function cloudJobRefusal(job: unknown, ctx?: CommandContext): void {
  if (ctx?.source === "claude") throw new Error("cloudJob is the gateway's job as Gargona's cloud head received it: only the app brings it. Pass what you know about the file as gen.");
  const j = objOf(job);
  if (!Object.keys(j).length) throw new Error("cloudJob must be the gateway's job (GET /v1/jobs/:id)");
  const id = typeof j.id === "string" ? j.id : "?";
  if (j.status !== "succeeded") throw new Error(`Cloud job ${id} is ${typeof j.status === "string" ? j.status : "of unknown status"}: only a finished (succeeded) job goes into the project.`);
  const check = j.check && typeof j.check === "object" ? (j.check as Record<string, unknown>) : null;
  if (check && check.intoProject === false) {
    const st = typeof check.status === "string" ? check.status : "";
    const why = typeof check.reason === "string" && check.reason ? `: ${check.reason.slice(0, 200)}` : "";
    throw new Error(st === "pending" || st === "running" ? `Cloud job ${id} is still being checked: it goes into the project when the check accepts it.` : `The check keeps the result of cloud job ${id} out of the project (${st || "not accepted"}${why}).`);
  }
}

/**
 * The passport a media.import / media.importUrl call brings (E2.2 intake), from `gen` (as given), the
 * cloud head's gateway job (`cloudJob`: its facts win; refused per cloudJobRefusal), a connector call
 * (`connector`: Gargona's licence table wins, the caller's origin and tool stay), and the creator's
 * «моя съёмка» (`own: true`: origin "live", which importPassport accepts from the creator only).
 * Undefined when the call brings nothing.
 */
export function intakePassport(q: any, ctx?: CommandContext): Record<string, unknown> | undefined {
  const gen = q?.gen && typeof q.gen === "object" && !Array.isArray(q.gen) ? (q.gen as Record<string, unknown>) : undefined;
  const g: Record<string, unknown> = { ...(gen || {}) };
  if (q?.cloudJob !== undefined && q?.cloudJob !== null) {
    cloudJobRefusal(q.cloudJob, ctx);
    Object.assign(g, cloudJobPassport(q.cloudJob, gen));
  } else if (q?.connector && typeof q.connector === "object") {
    const c = connectorPassport(q.connector);
    Object.assign(g, c, gen?.origin ? { origin: gen.origin } : {}, gen?.tool ? { tool: gen.tool } : {});
  }
  if (q?.own === true) {
    g.origin = "live";
    if (!gen && !q.cloudJob && !q.connector) g.tool = "media.import";
  }
  return Object.keys(g).length ? g : undefined;
}

/** YouTube variant C (owner's decision): nothing downloaded from YouTube ever counts as the creator's own shooting. */
export const YOUTUBE_NOT_OWN =
  "it shows signs of a YouTube download (a YouTube address or video id in its name, address or metadata): material downloaded from YouTube never counts as the creator's own shooting. The creator's own video comes from YouTube Studio: set that source in the rights window.";

/** Whether a medium's file shows signs of a YouTube download (file-meta youtubeSigns: name, addresses, metadata). */
export function mediaYouTubeSigns(engine: Engine, m: MediaItem): boolean {
  const asset = m.assetId ? engine.assets.get(m.assetId) : undefined;
  return m.kind !== "motion" && youtubeSigns({ names: [m.name, m.gen?.file, asset?.name], urls: [m.gen?.sourceUrl, asset?.sourceUrl], file: m.path });
}

/** Passport facts that, once recorded, only the creator can change (Claude may only fill empty ones). */
const FIXED_FACTS = ["origin", "head", "connector", "provider", "model", "modelVersion", "cost", "inputs", "job", "sourceUrl", "file", "license"] as const;

/** Media that can be the creator's own shooting: footage, recordings and pictures (not compositions). */
const canBeOwn = (m: MediaItem) => m.kind !== "motion";

/**
 * What the media panel shows for a medium (E2.2 interface, with stream 8): the passport, the judge's
 * origin, whether it is marked as the creator's own shooting, the facts only the creator may correct,
 * where it is used, and its licence at creation — its own or the one it inherits from what it was made of.
 */
export function passportView(engine: Engine, m: MediaItem) {
  const p = engine.project;
  const g = m.gen;
  let clips = 0;
  for (const t of p.tracks) for (const c of t.clips) if (c.mediaId === m.id) clips++;
  // Its licence as the export sees it: the medium alone on a timeline (derived files and compositions followed).
  const lone: Project = { ...p, tracks: [{ id: "_", kind: "video", name: "_", muted: false, locked: false, clips: [{ id: "_", kind: "video", name: m.name, mediaId: m.id, start: 0, duration: 1, inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [] }] }] };
  const lic = licenseReport(lone, undefined, (x) => engine.assets.compositionAssets(x));
  const own = g?.license;
  const inherited = lic.nonCommercial.find((x) => x.mediaId !== m.id);
  const youtube = mediaYouTubeSigns(engine, m);
  return {
    mediaId: m.id,
    assetId: m.assetId,
    name: m.name,
    kind: m.kind || "av",
    origin: g?.origin ?? null,
    judgeOrigin: judgeOrigin(p, m.id),
    gen: g ?? null,
    own: g?.origin === "live",
    canMarkOwn: canBeOwn(m) && !youtube,
    /** Signs of a YouTube download (variant C): never own footage; the rights window asks for its source. */
    youtube,
    /** The passport the file carried when it was imported (verified), and whether it claimed own shooting (never taken). */
    embedded: g?.embedded ?? null,
    ownClaim: !!g?.embedded?.sources.some((s) => s.origin === "live"),
    /** Facts recorded at creation: Claude cannot change them, the creator can correct them. */
    fixed: g ? FIXED_FACTS.filter((k) => g[k] !== undefined) : [],
    usedIn: { clips, onTimeline: clips > 0 },
    license: {
      commercial: lic.nonCommercial.length ? false : own?.commercial === true ? true : null,
      label: own ? own.name || own.tariff || own.id || null : null,
      attribution: lic.attributions,
      obligations: lic.obligations,
      inherited: inherited ? { from: inherited.name, mediaId: inherited.mediaId, license: inherited.license } : null,
    },
  };
}

/** details key where «Моя съёмка» keeps the origin it replaced (the engine's own: never taken from a patch). */
const OWN_FROM = "ownFrom";

/**
 * The passport `m` would have after media.setPassport's `patch` (nothing changes here: the caller assigns
 * it). Throws when the patch may not be applied: origin "live" from Claude, or a recorded fact Claude
 * would rewrite.
 */
function passportPatch(engine: Engine, m: MediaItem, patch: Record<string, unknown>, ctx: CommandContext): GenPassport {
  const human = ctx.source === "ui";
  if (patch.origin === "live" && !human) throw new Error('Only the creator can mark media as their own shooting (origin "live"), in the media panel.');
  const cur = m.gen;
  if (patch.origin === "live" && cur?.origin !== "live" && mediaYouTubeSigns(engine, m)) throw new Error(`${m.name}: ${YOUTUBE_NOT_OWN}`);
  if (cur?.origin === "live" && patch.origin !== undefined && patch.origin !== "live" && !human) throw new Error(`The creator marked ${m.name} as their own shooting; only they can change that.`);
  // Recorded facts stay as they were made (17 §9.5): Claude may fill what is empty, never rewrite a fact
  // (a generation re-labelled "imported" would leave the judge's checks for generations, §4.3). A licence
  // is the one the file was made under (note 26 §8.5): it never follows a later tariff. The one origin
  // Claude may change is "imported" — Gargona's word for "nothing known" — into what it knows.
  if (!human && cur) {
    const asked = cleanPassport({ ...patch, origin: patch.origin ?? cur.origin }, { by: cur.by, at: cur.at })!;
    for (const k of FIXED_FACTS) {
      if (patch[k] === undefined || cur[k] === undefined || JSON.stringify(asked[k]) === JSON.stringify(cur[k])) continue;
      if (k === "origin" && cur.origin === "imported") continue;
      const what = k === "license" ? "the licence the file was made under" : k === "connector" ? "the connector that made it" : `recorded as ${JSON.stringify(cur[k]).slice(0, 80)}`;
      throw new Error(`${k} of ${m.name} is fixed at creation (${what}); only the creator can correct it. Fill only what the passport does not have yet.`);
    }
  }
  // Who wrote the passport, when, and the content id stay the engine's: never taken from the input; so
  // does the origin «Моя съёмка» replaced (details.ownFrom).
  const facts: Record<string, unknown> = { ...patch };
  for (const k of ["by", "at", "contentId", "updatedAt"]) delete facts[k];
  if (facts.details && typeof facts.details === "object" && !Array.isArray(facts.details)) {
    const d: Record<string, unknown> = { ...(facts.details as Record<string, unknown>) };
    delete d[OWN_FROM];
    const kept = cur?.details?.[OWN_FROM];
    facts.details = kept !== undefined ? { ...d, [OWN_FROM]: kept } : d;
  }
  const merged = cleanPassport({ ...(cur || {}), ...facts, origin: facts.origin ?? cur?.origin ?? (m.kind === "motion" ? "motion" : "imported") }, { by: cur?.by ?? byOf(ctx), at: cur?.at ?? Date.now() })!;
  const asset = m.assetId ? engine.assets.get(m.assetId) : undefined;
  delete merged.contentId;
  const cid = cur?.contentId ?? asset?.contentId;
  if (cid) merged.contentId = cid;
  if (cur) merged.updatedAt = Date.now();
  // The file's own passport stays the engine's (read and verified at import): no patch changes it.
  if (cur?.embedded) merged.embedded = cur.embedded;
  return merged;
}

export function registerProvenance(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  R("media.passport", {
    mutates: false,
    // One medium (mediaId) or several (mediaIds, the media panel's selection).
    handler: (q) => {
      if (Array.isArray(q.mediaIds)) return { passports: q.mediaIds.slice(0, 200).map((id: unknown) => passportView(engine, engine.media(String(id)))) };
      return passportView(engine, engine.media(q.mediaId));
    },
  });
  R("media.markOwn", {
    mutates: true,
    // «Моя съёмка» in the media panel (E2.2 interface): the creator's statement that they shot or recorded
    // it (rights, E2.6), so only the creator makes it. own: false takes the mark back (the origin it replaced, else "imported").
    handler: (q, ctx) => {
      if (ctx.source !== "ui") throw new Error('Only the creator marks media as their own shooting («Моя съёмка» in the media panel); Claude cannot.');
      const ids: unknown[] = Array.isArray(q.mediaIds) ? q.mediaIds : [q.mediaId];
      const own = q.own !== false;
      const media = ids.slice(0, 200).map((id) => engine.media(String(id)));
      if (!media.length) throw new Error("mediaId or mediaIds required");
      const skipped: string[] = [];
      const changed: string[] = [];
      const youtube: string[] = [];
      for (const m of media) {
        if (own && !canBeOwn(m)) {
          skipped.push(m.id);
          continue;
        }
        // YouTube variant C: a file with signs of a YouTube download is never own footage.
        if (own && m.gen?.origin !== "live" && mediaYouTubeSigns(engine, m)) {
          skipped.push(m.id);
          youtube.push(m.id);
          continue;
        }
        const cur = m.gen;
        if (!own && cur?.origin !== "live") continue;
        // The mark remembers the origin it replaced (a generation, a voice...) and taking it back restores
        // it: «моя съёмка» by mistake must not turn a generation into "imported" for good.
        const details: Record<string, unknown> = { ...(cur?.details || {}) };
        let origin: MediaOrigin = "live";
        if (own) {
          if (cur && cur.origin !== "live" && cur.origin !== "imported") details[OWN_FROM] = cur.origin;
        } else {
          const was = details[OWN_FROM];
          origin = MEDIA_ORIGINS.includes(was as MediaOrigin) && was !== "live" ? (was as MediaOrigin) : "imported";
          delete details[OWN_FROM];
        }
        const merged = cleanPassport({ ...(cur || {}), origin, details }, { by: cur?.by ?? "user", at: cur?.at ?? Date.now() })!;
        delete merged.contentId;
        const cid = cur?.contentId ?? (m.assetId ? engine.assets.get(m.assetId)?.contentId : undefined);
        if (cid) merged.contentId = cid;
        if (cur) merged.updatedAt = Date.now();
        if (!cur) merged.tool = merged.tool ?? "media.import";
        if (cur?.embedded) merged.embedded = cur.embedded;
        if (cur && JSON.stringify({ ...cur, updatedAt: 0 }) === JSON.stringify({ ...merged, updatedAt: 0 })) continue;
        m.gen = merged;
        changed.push(m.id);
      }
      if (youtube.length && !changed.length && youtube.length === media.length) throw new Error(`${media.length === 1 ? media[0].name : `${youtube.length} media`}: ${YOUTUBE_NOT_OWN}`);
      return { own, changed, skipped, ...(youtube.length ? { youtube } : {}), passports: media.map((m) => passportView(engine, m)) };
    },
    summary: (_q, r) => `${r?.own === false ? "Unmarked" : "Marked"} ${r?.changed?.length ?? 0} medi${r?.changed?.length === 1 ? "um" : "a"} as own shooting`,
  });
  R("media.setPassport", {
    mutates: true,
    // One medium (mediaId) or several with one patch (mediaIds: the media panel's selection), in one undo
    // step and all or nothing: every medium is checked before any passport changes, so a refusal for one
    // (an unknown id, a fact Claude may not rewrite) reaches the caller and changes none.
    handler: (q, ctx) => {
      const patch = q.gen && typeof q.gen === "object" && !Array.isArray(q.gen) ? (q.gen as Record<string, unknown>) : null;
      if (!patch) throw new Error("gen required: the passport fields to set (origin, head, model, prompt, seed, cost, license...)");
      if (Array.isArray(q.mediaIds)) {
        const ids = [...new Set(q.mediaIds.slice(0, 200).map((id: unknown) => String(id)))] as string[];
        if (!ids.length) throw new Error("mediaIds is empty: name the media to update");
        const planned = ids.map((id) => {
          const m = engine.media(id);
          return { m, gen: passportPatch(engine, m, patch, ctx) };
        });
        for (const x of planned) x.m.gen = x.gen;
        return { passports: planned.map((x) => ({ mediaId: x.m.id, gen: x.gen })) };
      }
      const m = engine.media(q.mediaId);
      const gen = passportPatch(engine, m, patch, ctx);
      m.gen = gen;
      return { mediaId: m.id, gen };
    },
    summary: (q, r) => (Array.isArray(r?.passports) ? `Passports of ${r.passports.length} media updated` : `Passport of ${q.mediaId} updated`),
  });
  R("provenance.list", {
    mutates: false,
    // step / draft: the body of a Fast plan step (its journal lines) and what was done on a draft.
    handler: (q) => engine.provenance.list({ clipId: q.clipId, mediaId: q.mediaId, assetId: q.assetId, method: q.method, source: q.source, since: q.since, limit: q.limit, step: typeof q.step === "string" ? q.step : undefined, draft: typeof q.draft === "string" ? q.draft.toUpperCase() : undefined }),
  });
  R("provenance.timeline", { mutates: false, handler: () => timelineProvenance(engine.project) });
  R("provenance.licenses", { mutates: false, handler: (q) => licenseReport(engine.project, q?.range, (m) => engine.assets.compositionAssets(m)) });
  R("provenance.stats", { mutates: false, handler: () => engine.provenance.stats() });
}
