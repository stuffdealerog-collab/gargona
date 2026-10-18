/**
 * Motion signals from the animation map (gargona.anim-map/1 with frames): М8 text cut by the frame
 * edge (glyph boxes from the runtime) and Н1 captions or other text under the platform interface.
 * Text layers include text the runtime found in the DOM without the layer contract (static titles,
 * captions an onFrame writes). Pure TypeScript.
 */
import type { AnimMap, Box } from "./anim-map.js";
import type { Hit } from "./findings.js";

export type Platform = "shorts" | "reels" | "tiktok";
type Rect = [number, number, number, number]; // x, y, w, h as fractions of the frame

/**
 * Areas of a vertical frame the platform covers with its interface (rough norm, 17 §4.6: to be
 * checked against each platform's current safe-zone guide): top bar, bottom band with the
 * description and buttons, and the right-hand rail of action buttons.
 */
export const PLATFORM_UI: Readonly<Record<Platform, Rect[]>> = {
  shorts: [[0, 0, 1, 0.08], [0, 0.82, 1, 0.18], [0.86, 0.42, 0.14, 0.4]],
  reels: [[0, 0, 1, 0.09], [0, 0.8, 1, 0.2], [0.86, 0.45, 0.14, 0.35]],
  tiktok: [[0, 0, 1, 0.09], [0, 0.8, 1, 0.2], [0.85, 0.35, 0.15, 0.45]],
};

function runsOf(flags: boolean[], times: number[], fps: number, minDuration: number): Array<{ first: number; last: number; t0: number; t1: number }> {
  const out: Array<{ first: number; last: number; t0: number; t1: number }> = [];
  let s = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i];
    if (on && s < 0) s = i;
    if (!on && s >= 0) {
      const t0 = times[s];
      const t1 = times[i - 1] + 1 / fps;
      if (t1 - t0 >= minDuration - 1e-6) out.push({ first: s, last: i - 1, t0, t1 });
      s = -1;
    }
  }
  return out;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
function regionOf(b: Box, W: number, H: number) {
  if (!b) return null;
  const x0 = clamp01(b[0] / W);
  const y0 = clamp01(b[1] / H);
  const x1 = clamp01((b[0] + b[2]) / W);
  const y1 = clamp01((b[1] + b[3]) / H);
  return { x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0) };
}
const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A text layer that holds other text layers (a panel around a name and a role) repeats their glyphs: its
 * finding is left out where one of the layers inside it has its own at the same time (the more precise one).
 */
function withoutContainers(map: AnimMap, hits: Hit[]): Hit[] {
  const parent = new Map(map.layers.map((l) => [l.id, l.parent ?? null]));
  const encloses = (a: string, b: string) => {
    for (let p = parent.get(b), n = 0; p && n < 64; p = parent.get(p), n++) if (p === a) return true;
    return false;
  };
  const meet = (x: Hit["time"], y: Hit["time"]) => !x || !y || (x[0] < y[1] && y[0] < x[1]);
  return hits.filter((h) => !hits.some((o) => o !== h && !!h.layers?.[0] && !!o.layers?.[0] && encloses(h.layers[0], o.layers[0]) && meet(h.time, o.time)));
}

/**
 * М8. Text cut by the frame edge: a text layer that is visible with some glyphs inside the frame and
 * some (partly) outside, for at least `minDuration` (an entrance that passes the edge is quicker).
 */
export function textOutsideFrame(map: AnimMap, o: { minDuration?: number; tolerance?: number } = {}): Hit[] {
  const f = map.frames;
  if (!f) return [];
  const W = map.composition.width;
  const H = map.composition.height;
  const tol = o.tolerance ?? 1;
  const minDuration = o.minDuration ?? 0.5;
  const out: Hit[] = [];
  for (const layer of map.layers) {
    if (layer.kind !== "text" || !f.boxes[layer.id]) continue;
    const glyphs = f.glyphs?.[layer.id];
    const detail: Array<{ outside: number; total: number; edges: Set<string> } | null> = [];
    const flags = f.times.map((_, k) => {
      const box = f.boxes[layer.id][k];
      if (!box || box[4] <= 0.05) return (detail[k] = null), false;
      const rects: Rect[] = [];
      const g = glyphs?.[k];
      if (g && g.rects.length) for (let i = 0; i < g.rects.length; i += 4) rects.push([g.rects[i], g.rects[i + 1], g.rects[i + 2], g.rects[i + 3]]);
      else rects.push([box[0], box[1], box[2], box[3]]);
      let inside = 0;
      let outside = 0;
      const edges = new Set<string>();
      for (const [x, y, w, h] of rects) {
        const fullyOut = x + w <= 0 || y + h <= 0 || x >= W || y >= H;
        const cut = x < -tol || y < -tol || x + w > W + tol || y + h > H + tol;
        if (fullyOut) outside++;
        else if (cut) {
          outside++;
          inside++;
        } else inside++;
        if (x < -tol) edges.add("левым");
        if (x + w > W + tol) edges.add("правым");
        if (y < -tol) edges.add("верхним");
        if (y + h > H + tol) edges.add("нижним");
      }
      detail[k] = { outside, total: rects.length, edges };
      return inside > 0 && outside > 0;
    });
    for (const r of runsOf(flags, f.times, f.fps, minDuration)) {
      const d = detail[r.last]!;
      const edge = [...d.edges].join(" и ") || "краем";
      const text = textAt(layer, glyphs?.[r.last]);
      const what = text ? `«${text.slice(0, 40)}»` : `слой ${layer.id}`;
      out.push({
        time: [r.t0, r.t1],
        value: d.outside / Math.max(1, d.total),
        measured: `${what} обрезан ${edge} краем кадра: ${d.outside} из ${d.total} ${glyphs ? "глифов" : "частей"} за краем ${(r.t1 - r.t0).toFixed(1)} с`,
        confidence: glyphs ? 0.95 : 0.8,
        region: regionOf(f.boxes[layer.id][r.last], W, H),
        layers: [layer.id],
      });
    }
  }
  return withoutContainers(map, out);
}

// ---------------------------------------------------------------- motion metrics by code (17 §5.5)
// Rough norms until a corpus of professional motion with keyframes exists (17 §6.4): these give
// "minor" findings in a full review only and never touch the gates. Signals are not a target (§4.2).

const MOVE = new Set(["x", "y", "z", "xPercent", "yPercent", "scale", "scaleX", "scaleY", "rotate", "rotateX", "rotateY", "left", "top"]);

export interface MotionMetrics {
  /** Tweens (groups) that move, scale or turn something (opacity-only fades are not moves). */
  keyMoves: number;
  /** Share of key moves on an overshooting curve (back, elastic, overshooting bezier). */
  overshootShare: number | null;
  /** Distinct curves among key moves. */
  easeVariety: number;
  /** The most main moves that start together (within 0.15 s) on different layers. */
  maxSimultaneous: number;
}

interface Move {
  group: string;
  layers: Set<string>;
  start: number;
  duration: number;
  ease: string;
  amplitude: number;
  props: Set<string>;
  opacityFrom: number | null;
  opacityTo: number | null;
  method: string;
}

function moves(map: AnimMap): Move[] {
  const byGroup = new Map<string, Move>();
  const W = map.composition.width;
  for (const a of map.animations) {
    if (a.offClock || a.duration <= 0) continue;
    const g = map.groups.find((x) => x.id === a.group);
    let m = byGroup.get(a.group);
    if (!m) {
      m = { group: a.group, layers: new Set(), start: a.start, duration: a.duration, ease: a.ease, amplitude: 0, props: new Set(), opacityFrom: null, opacityTo: null, method: g?.method || "to" };
      byGroup.set(a.group, m);
    }
    m.layers.add(a.layer);
    m.start = Math.min(m.start, a.start);
    m.props.add(a.property);
    if (a.property === "opacity" && typeof a.from === "number" && typeof a.to === "number") {
      m.opacityFrom = a.from;
      m.opacityTo = a.to;
    }
    if (MOVE.has(a.property) && typeof a.from === "number" && typeof a.to === "number") {
      const d = Math.abs(a.to - a.from);
      // a common scale: pixels as a share of the frame width, scale and turns as their own share
      const amp = /^(x|y|z|left|top)$/.test(a.property) ? d / W : /Percent$/.test(a.property) ? d / 100 : /^scale/.test(a.property) ? d : d / 360;
      m.amplitude = Math.max(m.amplitude, amp);
    }
  }
  return [...byGroup.values()];
}

export function motionMetrics(map: AnimMap): MotionMetrics {
  const all = moves(map);
  const key = all.filter((m) => [...m.props].some((p) => MOVE.has(p)) && m.amplitude > 0.005);
  const over = key.filter((m) => map.eases[m.ease]?.overshoot).length;
  const main = key.filter((m) => m.amplitude >= 0.08);
  // a staggered set is one gesture: count tweens (groups), not the layers they move
  let maxSim = 0;
  for (const m of main) maxSim = Math.max(maxSim, main.filter((n) => Math.abs(n.start - m.start) <= 0.15).length);
  return { keyMoves: key.length, overshootShare: key.length ? over / key.length : null, easeVariety: new Set(key.map((m) => m.ease)).size, maxSimultaneous: maxSim };
}

/** М10. Spring on everything, or rails everywhere: overshoot share over 40 % or under 5 % of ≥ 6 key moves. */
export function overshootBalance(map: AnimMap): Hit[] {
  const m = motionMetrics(map);
  if (m.keyMoves < 6 || m.overshootShare == null) return [];
  const pct = Math.round(m.overshootShare * 100);
  if (m.overshootShare > 0.4) return [{ time: null, value: m.overshootShare, measured: `${pct} % ключевых движений с перелётом (back, elastic) — пружина на всём; полоса гипотезы 5–40 %`, confidence: 0.9, threshold: { low: 0.05, high: 0.4 } }];
  if (m.overshootShare < 0.05) return [{ time: null, value: m.overshootShare, measured: `ни одно из ${m.keyMoves} ключевых движений не доводится с перелётом: всё «по рельсам»; полоса гипотезы 5–40 %`, confidence: 0.8, threshold: { low: 0.05, high: 0.4 } }];
  return [];
}

/** М3. Three or more main moves (≥ 8 % of the frame) start together on different layers. */
export function competingMoves(map: AnimMap): Hit[] {
  const main = moves(map).filter((m) => [...m.props].some((p) => MOVE.has(p)) && m.amplitude >= 0.08);
  const out: Hit[] = [];
  const used = new Set<string>();
  for (const m of [...main].sort((a, b) => a.start - b.start)) {
    if (used.has(m.group)) continue;
    const together = main.filter((n) => Math.abs(n.start - m.start) <= 0.15);
    const layers = new Set<string>();
    together.forEach((n) => n.layers.forEach((l) => layers.add(l)));
    if (together.length >= 3 && layers.size >= 3) {
      together.forEach((n) => used.add(n.group));
      const t0 = Math.min(...together.map((n) => n.start));
      const t1 = Math.max(...together.map((n) => n.start + n.duration));
      out.push({ time: [t0, t1], value: together.length, measured: `${together.length} крупных движения стартуют вместе (${[...layers].slice(0, 4).join(", ")}): главного момента нет`, confidence: 0.85, layers: [...layers] });
    }
  }
  return out;
}

/** The tween that brings a layer in: fades it up from (near) zero or moves it home from an offset. */
function entrances(map: AnimMap): Map<string, Move> {
  const out = new Map<string, Move>();
  for (const m of moves(map).sort((a, b) => a.start - b.start)) {
    const comesIn = (m.opacityFrom != null && m.opacityFrom <= 0.05 && (m.opacityTo ?? 0) > 0.5) || (m.method === "from" || m.method === "fromTo");
    if (!comesIn) continue;
    for (const l of m.layers) if (!out.has(l)) out.set(l, m);
  }
  return out;
}

/** М1. Different roles enter the same way: one curve, one duration, one moment. */
export function rolesSameTiming(map: AnimMap): Hit[] {
  const ent = entrances(map);
  const roleOf = (id: string) => map.layers.find((l) => l.id === id)?.role || null;
  const entries = [...ent.entries()].filter(([id]) => roleOf(id));
  const roles = new Set(entries.map(([id]) => roleOf(id)));
  if (entries.length < 3 || roles.size < 2) return [];
  const groups = new Set(entries.map(([, m]) => m.group));
  const ms = [...groups].map((g) => entries.find(([, m]) => m.group === g)![1]);
  const sameEase = new Set(ms.map((m) => m.ease)).size === 1;
  const durs = ms.map((m) => m.duration);
  const sameDur = Math.max(...durs) - Math.min(...durs) <= 0.05 * Math.max(...durs);
  const starts = ms.map((m) => m.start);
  const together = Math.max(...starts) - Math.min(...starts) <= 0.1;
  if (!(sameEase && sameDur && together)) return [];
  return [{ time: [Math.min(...starts), Math.max(...ms.map((m) => m.start + m.duration))], value: roles.size, measured: `${[...roles].join(", ")}: одна кривая ${ms[0].ease}, одна длительность ${ms[0].duration.toFixed(2)} с и одновременный старт`, confidence: 0.9, layers: entries.map(([id]) => id) }];
}

/** М2. An exit that mirrors the entrance: as long and the same curve family turned around. */
export function mirroredExits(map: AnimMap): Hit[] {
  const ent = entrances(map);
  const all = moves(map);
  const out: Hit[] = [];
  for (const [layer, e] of ent) {
    const exit = all.filter((m) => m.layers.has(layer) && m.start >= e.start + e.duration - 1e-6 && m.group !== e.group && ((m.opacityTo != null && m.opacityTo <= 0.05) || m.method === "to")).sort((a, b) => b.start - a.start)[0];
    if (!exit) continue;
    const fe = map.eases[e.ease];
    const fx = map.eases[exit.ease];
    const mirrored = fe && fx && fe.family && fe.family === fx.family && ((fe.direction === "out" && fx.direction === "in") || (fe.direction === "in" && fx.direction === "out"));
    if (mirrored && exit.duration >= 0.9 * e.duration && exit.amplitude >= 0.9 * e.amplitude) {
      out.push({ time: [exit.start, exit.start + exit.duration], value: exit.duration / e.duration, measured: `выход слоя ${layer} зеркалит вход: ${e.ease} ${e.duration.toFixed(2)} с → ${exit.ease} ${exit.duration.toFixed(2)} с с той же амплитудой`, confidence: 0.85, layers: [layer] });
    }
  }
  return out;
}

/** М14. A title leaves before it can be read: shown less than chars / 15 + 0.5 s (hypothesis). */
export function titleTooShort(map: AnimMap): Hit[] {
  const f = map.frames;
  if (!f) return [];
  const out: Hit[] = [];
  const step = 1 / f.fps;
  for (const l of map.layers) {
    if (l.kind !== "text" || !l.text || !f.boxes[l.id] || (l.role && /caption|subtit/i.test(l.role))) continue;
    const vis = f.boxes[l.id].map((b) => !!b && b[4] >= 0.5);
    let s = -1;
    for (let k = 0; k <= vis.length; k++) {
      const on = k < vis.length && vis[k];
      if (on && s < 0) s = k;
      if (!on && s >= 0) {
        // shown to the very end: the next scene decides, nothing to say
        if (k < vis.length) {
          const shown = (k - s) * step;
          const chars = l.text.replace(/\s+/g, "").length;
          const need = chars / 15 + 0.5;
          if (shown < need) out.push({ time: [f.times[s], f.times[k - 1] + step], value: shown, measured: `«${l.text.slice(0, 40)}» виден ${shown.toFixed(1)} с, на прочтение ${chars} знаков нужно около ${need.toFixed(1)} с`, confidence: 0.85, layers: [l.id], threshold: { low: need, high: null } });
        }
        s = -1;
      }
    }
  }
  return withoutContainers(map, out);
}

const CAPTION = /caption|subtit|субтит|subs?$/i;
const isCaption = (l: AnimMap["layers"][number]) => (!!l.role && CAPTION.test(l.role)) || CAPTION.test(l.id) || (!!l.name && CAPTION.test(l.name));

/** Text layers marked as captions (role, id or name). */
export function captionLayers(map: AnimMap): AnimMap["layers"] {
  return map.layers.filter((l) => l.kind === "text" && isCaption(l));
}

/** Text layers the sampled frames show at least once (needs map.frames). */
export function visibleTextLayers(map: AnimMap): AnimMap["layers"] {
  const f = map.frames;
  if (!f) return [];
  return map.layers.filter((l) => l.kind === "text" && (f.boxes[l.id] || []).some((b) => !!b && b[4] > 0.05 && b[2] > 0 && b[3] > 0));
}

/** Н1. Captions under the platform interface of a vertical video for ≥ 0.5 s: two letters hidden
 *  (glyph boxes), or ≥ 10 % of the caption box without them. */
export function captionsUnderUi(map: AnimMap, o: UnderUiOptions = {}): Hit[] {
  return underUi(map, captionLayers(map), o, "субтитры");
}

/** Н1 for text nobody marked as captions: any text under the interface is unreadable. */
export function textUnderUi(map: AnimMap, o: UnderUiOptions = {}): Hit[] {
  return underUi(map, visibleTextLayers(map).filter((l) => !isCaption(l)), o, "текст");
}

interface UnderUiOptions {
  platform?: Platform | null;
  minDuration?: number;
  minCover?: number;
}

/**
 * How much of a text layer the interface masks cover in one frame. With glyph boxes: the share of
 * glyphs at least half covered, and the layer counts as covered once two letters are hidden (all of
 * a shorter text): a hidden letter is an unreadable word, and a wide block element or two text items
 * in one layer do not dilute it. Without glyphs: the covered share of the layer box against minCover.
 */
function coverAt(b: NonNullable<Box>, g: { chars: string; rects: number[] } | null | undefined, masks: Rect[], W: number, H: number, minCover: number): { share: number; hit: boolean } {
  const area = (x: number, y: number, w: number, h: number) => {
    let best = 0;
    for (const [mx, my, mw, mh] of masks) {
      const ix = Math.max(0, Math.min(x + w, (mx + mw) * W) - Math.max(x, mx * W));
      const iy = Math.max(0, Math.min(y + h, (my + mh) * H) - Math.max(y, my * H));
      best = Math.max(best, ix * iy);
    }
    return best;
  };
  if (g && g.rects.length >= 4) {
    let n = 0;
    let covered = 0;
    for (let i = 0; i + 3 < g.rects.length; i += 4) {
      const [x, y, w, h] = [g.rects[i], g.rects[i + 1], g.rects[i + 2], g.rects[i + 3]];
      if (w <= 0 || h <= 0) continue;
      n++;
      if (area(x, y, w, h) >= 0.5 * w * h) covered++;
    }
    if (n) return { share: covered / n, hit: covered >= Math.min(2, n) };
  }
  const share = area(b[0], b[1], b[2], b[3]) / (b[2] * b[3]);
  return { share, hit: share >= minCover };
}

function underUi(map: AnimMap, layers: AnimMap["layers"], o: UnderUiOptions, what: string): Hit[] {
  const f = map.frames;
  const W = map.composition.width;
  const H = map.composition.height;
  if (!f || H <= W) return [];
  const minCover = o.minCover ?? 0.1;
  const masks = o.platform ? PLATFORM_UI[o.platform] : [...PLATFORM_UI.shorts, ...PLATFORM_UI.reels, ...PLATFORM_UI.tiktok];
  const where = o.platform || "shorts/reels/tiktok";
  const out: Hit[] = [];
  for (const layer of layers) {
    if (layer.kind !== "text" || !f.boxes[layer.id]) continue;
    const glyphs = f.glyphs?.[layer.id];
    const cover: number[] = [];
    const flags = f.times.map((_, k) => {
      const b = f.boxes[layer.id][k];
      if (!b || b[4] <= 0.05 || b[2] <= 0 || b[3] <= 0) return (cover[k] = 0), false;
      const c = coverAt(b, glyphs?.[k], masks, W, H, minCover);
      cover[k] = c.share;
      return c.hit;
    });
    for (const r of runsOf(flags, f.times, f.fps, o.minDuration ?? 0.5)) {
      const c = Math.max(...cover.slice(r.first, r.last + 1));
      const text = textAt(layer, glyphs?.[r.last]);
      out.push({
        time: [r.t0, r.t1],
        value: c,
        measured: `${what} ${text ? `«${text.slice(0, 40)}» ` : ""}на ${Math.round(c * 100)} % под интерфейсом ${where} ${(r.t1 - r.t0).toFixed(1)} с${glyphs ? " (по глифам)" : ""}`,
        confidence: 0.85,
        region: regionOf(f.boxes[layer.id][r.last], W, H),
        layers: [layer.id],
      });
    }
  }
  return withoutContainers(map, out);
}

/** The text a layer shows in a frame: its recorded text, or the glyphs there when it changed since (captions). */
function textAt(layer: AnimMap["layers"][number], g: { chars: string } | null | undefined): string | null {
  if (g && g.chars && (!layer.text || layer.text.replace(/\s+/g, "") !== g.chars)) return g.chars;
  return layer.text;
}
