/**
 * gargona.anim-map/1 — the animation map the motion runtime (assets/motion/runtime.js) produces with
 * gargona.animMap(). Our own schema, not tied to GSAP (decision 13 #81, GSAP option B): the craft
 * judge reads it (motion metrics, 17 §5.5) and the layer editor's own preview engine plays it
 * (WAAPI or Motion, 08 §2, §6). Schema doc: src/craft/docs/anim-map.md. Pure TypeScript.
 */

export const ANIM_MAP_SCHEMA = "gargona.anim-map/1" as const;

export type LayerKind = "text" | "element" | "svg" | "image" | "video" | "canvas" | "object";

export interface AnimLayer {
  /** data-layer value (contract), "#<element id>", "el<n>" or "obj<n>" (plain objects, no box). */
  id: string;
  name: string | null;
  /** Has data-layer (the layer contract of 08 §1). */
  contract: boolean;
  role: string | null;
  /** data-edit: properties the editor may change. */
  edit: string[] | null;
  kind: LayerKind;
  selector: string | null;
  tag: string | null;
  text: string | null;
  font: { family: string | null; weight: number | string | null; style: string | null; size: number; letterSpacing: number } | null;
  /** The nearest enclosing layer in the DOM (the layer tree), null at the top. Maps made before it existed leave it out. */
  parent?: string | null;
  /** Style tells of an element layer (computed style, largest over the sampled times); absent in older maps. */
  look?: LayerLook | null;
}

/** What the computed style of a layer shows (17 §5.5: М4 glass and glow, М11 the blur that hides strobing). */
export interface LayerLook {
  /** filter: blur() radius, px. */
  blur: number;
  /** backdrop-filter: blur() radius, px (frosted glass). */
  backdrop: number;
  /** The widest coloured glow (box-shadow, text-shadow, drop-shadow in a light or saturated colour), blur px. */
  glow: number;
  /** radial-gradient() layers in its background (blobs, spotlights). */
  radial: number;
  /** Corners rounded to a pill or a circle. */
  round: boolean;
  /** Its own background is see-through (0.02 < alpha < 0.9): with a backdrop blur, glass. */
  translucent: boolean;
}

/** The ground of the composition: the last opaque background of html, body and frame-covering elements. */
export interface MapLook {
  /** Darkest opaque ground over the sampled times; color null for a transparent overlay. */
  ground: { color: string | null; luminance: number | null; radial: number };
  /** Elements that are not layers but carry a tell (a blurred blob, a glow), up to 40, merged over the times. */
  decor?: Array<{ selector: string | null; look: LayerLook; box: Box }>;
  /** Composition times the look was sampled at. */
  times: number[];
}

export interface AnimTarget {
  id: string;
  layer: string;
  kind: "element" | "object";
  selector: string | null;
  /** A part of the layer (a SplitText char, a child) rather than the layer element itself. */
  part: boolean;
  keys: string[] | null;
}

export interface AnimTimeline {
  id: string;
  parent: string | null;
  name: string | null;
  start: number;
  duration: number;
  repeat: number;
  yoyo: boolean;
  paused: boolean;
  /** For a paused timeline the composition drives: composition time → its time, local = t·scale + offset. */
  clock: { scale: number; offset: number; driver: "runtime" | "composition" } | null;
}

export interface AnimGroup {
  id: string;
  engine: "gsap" | "css" | "waapi";
  /** gsap: to | from | fromTo | set; css-animation; animate (Web Animations). */
  method: string;
  /** Order of the GSAP call in the code (instrumented), null when not seen. */
  call: number | null;
  timeline: string | null;
  name?: string | null;
  start: number;
  duration: number;
  repeat: number;
  yoyo: boolean;
  ease: string;
  stagger: boolean;
  keyframes: boolean;
  /** The vars the code wrote itself (before timeline defaults were merged): provenance for the judge. */
  declared: Record<string, unknown> | null;
  declaredFrom: Record<string, unknown> | null;
  offClock: boolean;
}

export interface Animation {
  id: string;
  /** Override address of the layer editor: "anim:<layer>:<k>" (08 §3). */
  key: string;
  group: string;
  layer: string;
  target: string;
  /** Neutral name: x, y, z, xPercent, yPercent, rotate, rotateX, rotateY, scale, scaleX, scaleY,
   *  skewX, skewY, opacity; CSS properties in kebab-case; attr:<name>; text; plugin names (opaque). */
  property: string;
  unit: string | null;
  /** Composition seconds, first iteration. */
  start: number;
  duration: number;
  /** End of all repeats; null when it repeats forever. */
  end: number | null;
  /** Key into AnimMap.eases. */
  ease: string;
  from: number | string | null;
  to: number | string | null;
  /** -1: forever. */
  repeat: number;
  yoyo: boolean;
  repeatDelay: number;
  engine: "gsap" | "css" | "waapi";
  /** A plugin value a generic engine cannot interpolate (morphSVG, drawSVG, motionPath...). */
  opaque: boolean;
  declared: unknown;
  /** Values or timing are approximate (overlap, whole-iteration easing, unsolvable ease). */
  approx: boolean;
  /** A later animation of the same property starts before this one ends. */
  overlap: boolean;
  /** Under a paused timeline that does not follow composition time: times are its own. */
  offClock: boolean;
  /** A repeating timeline above it: only its first cycle is listed. */
  repeatedBy: string | null;
}

export interface Ease {
  family: string | null;
  direction: "in" | "out" | "inOut" | null;
  /** Leaves 0..1 (back, elastic, overshooting bezier). */
  overshoot: boolean;
  /** Eased progress at p = 0, 1/40, ..., 1 (41 points): playable as CSS linear(...). */
  samples: number[];
}

/** Box: [x, y, width, height, effective opacity] in composition pixels; null when not rendered. */
export type Box = [number, number, number, number, number] | null;

export interface AnimFrames {
  fps: number;
  times: number[];
  boxes: Record<string, Box[]>;
  /** Per text layer and frame: the glyphs (no spaces) and their rects, 4 numbers each. */
  glyphs: Record<string, Array<{ chars: string; rects: number[] } | null>> | null;
}

/**
 * What the runtime measured of one text a text layer showed (17 §5.9 Н6, Н8, Н9; E18.2). Facts only:
 * core/typography.ts decides.
 */
export interface TypeSample {
  layer: string;
  /** The text, whitespace collapsed, up to 200 characters. */
  text: string;
  /** First and last composition time this text was on the layer (to = last sampled frame + one frame). */
  from: number;
  to: number;
  /** Characters a font of the layer lacks (drawn by a fallback font), per primary family; `all` when every
   *  character of that font's text falls back (the font itself is missing). Generic families are not checked. */
  missing: Array<{ family: string; chars: string; all?: boolean }>;
  /** Н7: a bold or italic the browser fakes because the web font family declares no such face (`bold`: a
   *  weight ≥ 600 asked, the matched faces stop under 600; `slant`: italic asked, no italic or oblique face).
   *  `faces` lists what the family declares. Absent when nothing is faked; system fonts are not judged. */
  synthetic?: Array<{ family: string; weight: number; italic: boolean; bold: boolean; slant: boolean; faces: string }>;
  /** The layout once the text stood still (glyph rects equal on two frames in a row); null until then
   *  and in maps without frames. */
  rest: TypeRest | null;
}

export interface TypeRest {
  /** Composition time of the measurement. */
  at: number;
  /** Rendered font size of the layer, px (computed size × the layer's scale on screen). */
  size: number;
  /** Rendered lines, words separated by one space. */
  lines: string[];
  /** All letter pairs within a word and a line and one font: [pair, kerning the font has (em), how far the
   *  pair sits from where the font with its kerning and letter-spacing puts it (em)]. Up to 160 pairs. */
  pairs: Array<[string, number, number]>;
}

export interface MapTypography {
  samples: TypeSample[];
  /** More texts than the sampler keeps (300). */
  truncated?: boolean;
}

export interface AnimMap {
  schema: typeof ANIM_MAP_SCHEMA;
  composition: { width: number; height: number; fps: number; duration: number };
  time: number;
  engines: { gsap: string | null; waapi: boolean };
  layers: AnimLayer[];
  targets: AnimTarget[];
  timelines: AnimTimeline[];
  groups: AnimGroup[];
  animations: Animation[];
  eases: Record<string, Ease>;
  labels: Array<{ name: string; time: number; timeline: string }>;
  events: Array<{ time: number; kind: "call"; timeline: string | null }>;
  frames?: AnimFrames;
  /** Style tells of the whole composition (runtime with the look sampler; absent in older maps). */
  look?: MapLook;
  /** Typography facts per text layer and text (runtime with the type sampler, E18.2; absent in older maps). */
  typography?: MapTypography;
  warnings: string[];
  truncated: boolean;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

/** Shape check of a map (from the runtime or a stored file). Returns problems; empty means valid. */
export function validateAnimMap(input: unknown): string[] {
  const out: string[] = [];
  if (!isObj(input)) return ["map must be an object"];
  const m = input as Partial<AnimMap>;
  if (m.schema !== ANIM_MAP_SCHEMA) out.push(`schema must be "${ANIM_MAP_SCHEMA}"`);
  const c = m.composition as any;
  if (!isObj(c) || ![c.width, c.height, c.fps, c.duration].every(isNum)) out.push("composition: { width, height, fps, duration }");
  for (const k of ["layers", "targets", "timelines", "groups", "animations", "labels", "events", "warnings"] as const) if (!Array.isArray(m[k])) out.push(`${k}: array required`);
  if (!isObj(m.eases)) out.push("eases: object required");
  if (out.length) return out;
  const layers = new Set(m.layers!.map((l) => l.id));
  if (layers.size !== m.layers!.length) out.push("layer ids must be unique");
  const targets = new Set(m.targets!.map((t) => t.id));
  const groups = new Set(m.groups!.map((g) => g.id));
  for (const l of m.layers!) if (l.parent != null && (!layers.has(l.parent) || l.parent === l.id)) out.push(`layer ${l.id}: unknown parent ${l.parent}`);
  for (const t of m.targets!) if (!layers.has(t.layer)) out.push(`target ${t.id}: unknown layer ${t.layer}`);
  for (const g of m.groups!) if (!m.eases![g.ease]) out.push(`group ${g.id}: unknown ease ${g.ease}`);
  const ids = new Set<string>();
  m.animations!.forEach((a, i) => {
    const p = `animations[${i}]`;
    if (ids.has(a.id)) out.push(`${p}: duplicate id ${a.id}`);
    ids.add(a.id);
    if (!layers.has(a.layer)) out.push(`${p}: unknown layer ${a.layer}`);
    if (!targets.has(a.target)) out.push(`${p}: unknown target ${a.target}`);
    if (!groups.has(a.group)) out.push(`${p}: unknown group ${a.group}`);
    if (!m.eases![a.ease]) out.push(`${p}: unknown ease ${a.ease}`);
    if (!isNum(a.start) || !isNum(a.duration) || a.duration < 0) out.push(`${p}: start and duration (≥ 0) in seconds`);
    if (a.end !== null && !(isNum(a.end) && a.end >= a.start - 1e-6)) out.push(`${p}: end ≥ start or null`);
    if (!/^anim:.+:\d+$/.test(String(a.key))) out.push(`${p}: key "anim:<layer>:<k>"`);
    if (typeof a.property !== "string" || !a.property) out.push(`${p}: property`);
  });
  for (const [k, e] of Object.entries(m.eases!)) {
    if (!Array.isArray(e.samples) || e.samples.length !== 41 || !e.samples.every(isNum)) out.push(`ease ${k}: 41 samples`);
    else if (Math.abs(e.samples[0]) > 1e-3 || Math.abs(e.samples[40] - 1) > 1e-3) {
      // steps() and some custom curves do not start at 0 / end at 1: allowed, but say so
      if (!/steps|step-|custom/.test(k)) out.push(`ease ${k}: should run from 0 to 1`);
    }
  }
  if (m.frames) {
    const f = m.frames;
    if (!isNum(f.fps) || !Array.isArray(f.times) || !isObj(f.boxes)) out.push("frames: { fps, times[], boxes{} }");
    else
      for (const [id, list] of Object.entries(f.boxes)) {
        if (!layers.has(id)) out.push(`frames.boxes: unknown layer ${id}`);
        if (!Array.isArray(list) || list.length !== f.times.length) out.push(`frames.boxes.${id}: one box per time`);
        else if (!list.every((b) => b === null || (Array.isArray(b) && b.length === 5 && b.every(isNum)))) out.push(`frames.boxes.${id}: [x, y, w, h, opacity] or null`);
      }
  }
  if (m.typography != null) {
    const ty = m.typography as any;
    if (!isObj(ty) || !Array.isArray(ty.samples)) out.push("typography: { samples[] }");
    else
      ty.samples.forEach((s: any, i: number) => {
        const p = `typography.samples[${i}]`;
        if (!isObj(s) || !layers.has(s.layer) || typeof s.text !== "string" || !isNum(s.from) || !isNum(s.to) || !Array.isArray(s.missing)) out.push(`${p}: { layer, text, from, to, missing[], rest }`);
        else if (s.rest != null && (!isObj(s.rest) || !isNum(s.rest.at) || !isNum(s.rest.size) || !Array.isArray(s.rest.lines) || !Array.isArray(s.rest.pairs))) out.push(`${p}.rest: { at, size, lines[], pairs[] }`);
        else if (s.rest && !s.rest.pairs.every((x: any) => Array.isArray(x) && x.length === 3 && typeof x[0] === "string" && isNum(x[1]) && isNum(x[2]))) out.push(`${p}.rest.pairs: [pair, kern, shift]`);
        else if (s.synthetic != null && (!Array.isArray(s.synthetic) || !s.synthetic.every((x: any) => isObj(x) && typeof x.family === "string" && isNum(x.weight) && typeof x.bold === "boolean" && typeof x.slant === "boolean"))) out.push(`${p}.synthetic: [{ family, weight, italic, bold, slant, faces }]`);
      });
  }
  return out;
}

/** Eased progress of a map ease at p (0..1), linear between the 41 samples. */
export function easeAt(map: Pick<AnimMap, "eases">, key: string, p: number): number {
  const s = map.eases[key]?.samples;
  if (!s) return p;
  const x = Math.min(1, Math.max(0, p)) * (s.length - 1);
  const i = Math.min(s.length - 2, Math.floor(x));
  return s[i] + (s[i + 1] - s[i]) * (x - i);
}

/** Value of a numeric animation at composition time t (repeat and yoyo included); null when not numeric. */
export function valueAt(map: Pick<AnimMap, "eases">, a: Animation, t: number): number | null {
  if (typeof a.from !== "number" || typeof a.to !== "number") return null;
  if (t <= a.start || a.duration <= 0) return t < a.start ? a.from : a.to;
  const cycle = a.duration + a.repeatDelay;
  let local = t - a.start;
  const last = a.repeat < 0 ? Infinity : a.repeat;
  let iter = Math.floor(local / cycle);
  if (iter > last) {
    iter = last;
    local = iter * cycle + a.duration;
  }
  let p = Math.min(1, (local - iter * cycle) / a.duration);
  if (a.yoyo && iter % 2 === 1) p = 1 - p;
  return a.from + (a.to - a.from) * easeAt(map, a.ease, p);
}

/** Box of a layer at frame index i, with its center and the speed since the previous frame (px/s). */
export function layerMotion(map: AnimMap, layer: string): Array<{ t: number; box: Box; cx: number | null; cy: number | null; speed: number | null }> {
  const f = map.frames;
  if (!f || !f.boxes[layer]) return [];
  let prev: { t: number; cx: number; cy: number } | null = null;
  return f.times.map((t, i) => {
    const b = f.boxes[layer][i];
    if (!b) {
      prev = null;
      return { t, box: b, cx: null, cy: null, speed: null };
    }
    const cx = b[0] + b[2] / 2;
    const cy = b[1] + b[3] / 2;
    const speed = prev && t > prev.t ? Math.hypot(cx - prev.cx, cy - prev.cy) / (t - prev.t) : null;
    prev = { t, cx, cy };
    return { t, box: b, cx, cy, speed };
  });
}
