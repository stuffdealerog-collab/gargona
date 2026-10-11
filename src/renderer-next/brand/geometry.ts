// The Coil (DESIGN §3.10): one tapered body coiled into a G whose crossbar ends in an almond head
// with a vertical slit pupil. Geometry is generated from a centreline ("turtle" path) and a width
// profile, so the same data drives the SVG mark, the intro strand, and the canvas snake that is
// born on the mark's arc (§6.2). Coordinates are in the 24×24 mark grid, y down.

export interface Pt {
  x: number;
  y: number;
}

/** Optical size: "s" is drawn heavier for 14–24 px, "l" has the full taper for 25 px and up. */
export type MarkOpsz = "s" | "l";

export interface MarkTune {
  /** widths in grid units */
  tail: number;
  body: number;
  neck: number;
  head: number;
  /** ring radius of the centreline */
  ring: number;
  /** tail position on the ring, degrees (0° = 3 o'clock, negative = above) */
  tailDeg: number;
  /** where the ring hands over to the turn into the crossbar, degrees (below 3 o'clock) */
  turnAtDeg: number;
  /** radius of that turn */
  turnR: number;
  /** straight neck length before the head */
  bar: number;
  /** head length, neck end → snout tip */
  headLen: number;
  /** widest point of the head from the back (0) to the snout (1) */
  headMaxAt: number;
  /** snout roundness: 1 = pointed almond, 2 = elliptical */
  snout: number;
  /** eye position from the snout (0) to the back of the head (1) */
  eyeAt: number;
  eyeW: number;
  eyeH: number;
  /** optical centring offset of the ring centre */
  cx: number;
  cy: number;
}

const TUNES: Record<MarkOpsz, MarkTune> = {
  s: {
    tail: 1.1, body: 3.0, neck: 2.3, head: 4.7,
    ring: 8.2, tailDeg: -42, turnAtDeg: 24, turnR: 2.35, bar: 0.7, headLen: 5.9, headMaxAt: 0.4, snout: 1.4,
    eyeAt: 0.42, eyeW: 0.95, eyeH: 2.6, cx: 12.1, cy: 11.9,
  },
  l: {
    tail: 0.42, body: 2.75, neck: 1.95, head: 4.3,
    ring: 8.2, tailDeg: -42, turnAtDeg: 24, turnR: 2.35, bar: 0.75, headLen: 6.2, headMaxAt: 0.38, snout: 1.25,
    eyeAt: 0.4, eyeW: 0.74, eyeH: 2.3, cx: 12.1, cy: 11.9,
  },
};

const rad = (d: number) => (d * Math.PI) / 180;

interface Sample extends Pt {
  /** heading, radians (screen coords) */
  a: number;
  /** arc length from the tail */
  s: number;
}

interface Centreline {
  pts: Sample[];
  ringEnd: number;
  turnEnd: number;
  neckEnd: number;
  total: number;
}

function buildCentreline(t: MarkTune, step = 0.06): Centreline {
  const pts: Sample[] = [];
  const R = t.ring;
  // Ring: moving counter-clockwise on screen means the polar angle decreases.
  const th0 = rad(t.tailDeg);
  const th1 = rad(t.turnAtDeg - 360);
  const ringLen = R * (th0 - th1);
  for (let u = 0; u <= ringLen + 1e-9; u += step) {
    const th = th0 - u / R;
    pts.push({ x: t.cx + R * Math.cos(th), y: t.cy + R * Math.sin(th), a: th - Math.PI / 2, s: u });
  }
  let s = ringLen;
  // Turn: keep turning left (heading decreases) until the head points left (heading −π).
  const p0 = { x: t.cx + R * Math.cos(th1), y: t.cy + R * Math.sin(th1) };
  const a0 = th1 - Math.PI / 2;
  let aEnd = -Math.PI;
  while (aEnd > a0) aEnd -= 2 * Math.PI;
  while (aEnd < a0 - 2 * Math.PI) aEnd += 2 * Math.PI;
  const turnAngle = a0 - aEnd;
  const cx = p0.x + t.turnR * Math.cos(a0 - Math.PI / 2);
  const cy = p0.y + t.turnR * Math.sin(a0 - Math.PI / 2);
  const turnLen = t.turnR * turnAngle;
  for (let u = step; u <= turnLen + 1e-9; u += step) {
    const a = a0 - u / t.turnR;
    pts.push({ x: cx + t.turnR * Math.cos(a + Math.PI / 2), y: cy + t.turnR * Math.sin(a + Math.PI / 2), a, s: s + u });
  }
  s += turnLen;
  const turnEnd = s;
  const q = { x: cx + t.turnR * Math.cos(aEnd + Math.PI / 2), y: cy + t.turnR * Math.sin(aEnd + Math.PI / 2) };
  const straight = t.bar + t.headLen;
  for (let u = step; u < straight - 1e-9; u += step) pts.push({ x: q.x - u, y: q.y, a: Math.PI, s: s + u });
  pts.push({ x: q.x - straight, y: q.y, a: Math.PI, s: s + straight });
  return { pts, ringEnd: ringLen, turnEnd, neckEnd: turnEnd + t.bar, total: s + straight };
}

const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;

function widthAt(s: number, cl: Centreline, t: MarkTune): number {
  const bodyPeak = cl.ringEnd * 0.58; // lower left
  if (s <= bodyPeak) {
    const k = s / bodyPeak;
    return lerp(t.tail, t.body, 1 - Math.pow(1 - k, 2.1));
  }
  if (s <= cl.neckEnd) return lerp(t.body, t.neck, smooth((s - bodyPeak) / (cl.neckEnd - bodyPeak)));
  const k = (s - cl.neckEnd) / (cl.total - cl.neckEnd); // 0 back … 1 snout
  if (k <= t.headMaxAt) {
    const u = k / t.headMaxAt;
    return lerp(t.neck, t.head, Math.sin((u * Math.PI) / 2));
  }
  const u = (k - t.headMaxAt) / (1 - t.headMaxAt);
  // superellipse falloff: rounded almond, never a spike
  return t.head * Math.pow(Math.max(0, 1 - Math.pow(u, t.snout + 0.6)), 1 / t.snout);
}

const f = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

/** Catmull-Rom through points → cubic Bézier segments (no initial M). */
function catmull(points: Pt[]): string {
  let d = "";
  const n = points.length;
  const at = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += `C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p2.x)} ${f(p2.y)}`;
  }
  return d;
}

/** Adaptive resampling: sparse along the ring, dense through the turn and the head. */
function pickIndices(cl: Centreline): number[] {
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 0; i < cl.pts.length; i++) {
    const s = cl.pts[i].s;
    const gap = s < cl.ringEnd - 2 ? 1.25 : s < cl.neckEnd ? 0.55 : 0.32;
    if (s - last >= gap - 1e-9 || i === 0) {
      out.push(i);
      last = s;
    }
  }
  if (out[out.length - 1] !== cl.pts.length - 1) out.push(cl.pts.length - 1);
  return out;
}

export interface MarkGeometry {
  /** filled outline of body + head (one subpath) */
  body: string;
  /** slit pupil as a closed subpath (cut out of the head with evenodd, or filled on its own) */
  eye: string;
  /** eye centre and size, for transforms (blink, gaze widen) */
  eyeBox: { cx: number; cy: number; w: number; h: number };
  /** tongue: two-pronged stroke path from the snout (intro and onboarding only) */
  tongue: string;
  /** centreline from the TAIL to the snout (use with pathLength="1") */
  centreline: string;
  /** centreline from the snout back to the tail */
  centrelineReversed: string;
  /** snout tip */
  snout: Pt;
  /** tail tip */
  tail: Pt;
}

const cache = new Map<MarkOpsz, MarkGeometry>();

export function markGeometry(opsz: MarkOpsz = "l", tune?: Partial<MarkTune>): MarkGeometry {
  const hit = !tune && cache.get(opsz);
  if (hit) return hit;
  const t: MarkTune = { ...TUNES[opsz], ...tune };
  const cl = buildCentreline(t);
  const idx = pickIndices(cl);
  const L: Pt[] = [];
  const Rr: Pt[] = [];
  for (const i of idx) {
    const p = cl.pts[i];
    const w = widthAt(p.s, cl, t) / 2;
    const nx = Math.cos(p.a - Math.PI / 2);
    const ny = Math.sin(p.a - Math.PI / 2);
    L.push({ x: p.x + nx * w, y: p.y + ny * w });
    Rr.push({ x: p.x - nx * w, y: p.y - ny * w });
  }
  Rr.reverse();
  // Tail cap: a round end bulging backwards from the tail (cubic ≈ half circle).
  const t0 = cl.pts[0];
  const tw = t.tail / 2;
  const k = tw * 1.33;
  const dx = Math.cos(t0.a), dy = Math.sin(t0.a);
  const R0 = Rr[Rr.length - 1];
  let body = `M${f(L[0].x)} ${f(L[0].y)}` + catmull(L);
  body += `L${f(Rr[0].x)} ${f(Rr[0].y)}` + catmull(Rr);
  body += `C${f(R0.x - dx * k)} ${f(R0.y - dy * k)} ${f(L[0].x - dx * k)} ${f(L[0].y - dy * k)} ${f(L[0].x)} ${f(L[0].y)}Z`;

  // Eye: vertical slit, perpendicular to the head axis.
  const tip = cl.pts[cl.pts.length - 1];
  const headLen = cl.total - cl.neckEnd;
  const eyeX = tip.x + headLen * t.eyeAt;
  const eyeY = tip.y;
  const ew = t.eyeW, eh = t.eyeH, r = ew / 2;
  const ex = eyeX - ew / 2, ey = eyeY - eh / 2;
  const eye =
    `M${f(ex + r)} ${f(ey)}A${f(r)} ${f(r)} 0 0 1 ${f(ex + ew)} ${f(ey + r)}` +
    `V${f(ey + eh - r)}A${f(r)} ${f(r)} 0 0 1 ${f(ex)} ${f(ey + eh - r)}V${f(ey + r)}A${f(r)} ${f(r)} 0 0 1 ${f(ex + r)} ${f(ey)}Z`;

  const tongue =
    `M${f(tip.x + 0.3)} ${f(tip.y)}H${f(tip.x - 1.7)}` +
    `M${f(tip.x - 1.7)} ${f(tip.y)}L${f(tip.x - 2.45)} ${f(tip.y - 0.7)}` +
    `M${f(tip.x - 1.7)} ${f(tip.y)}L${f(tip.x - 2.45)} ${f(tip.y + 0.7)}`;

  const cpts = pickIndices(cl).map((i) => ({ x: cl.pts[i].x, y: cl.pts[i].y }));
  const centreline = `M${f(cpts[0].x)} ${f(cpts[0].y)}` + catmull(cpts);
  const rev = [...cpts].reverse();
  const centrelineReversed = `M${f(rev[0].x)} ${f(rev[0].y)}` + catmull(rev);

  const g: MarkGeometry = {
    body,
    eye,
    eyeBox: { cx: eyeX, cy: eyeY, w: ew, h: eh },
    tongue,
    centreline,
    centrelineReversed,
    snout: { x: tip.x, y: tip.y },
    tail: { x: t0.x, y: t0.y },
  };
  if (!tune) cache.set(opsz, g);
  return g;
}

/**
 * Points along the centreline in mark-grid units, evenly spaced by arc length.
 * `from: "head"` starts at the snout: what the canvas snake needs to be born on the mark (§6.2).
 */
export function centrelinePoints(count: number, from: "head" | "tail" = "head", opsz: MarkOpsz = "l"): Pt[] {
  const cl = buildCentreline(TUNES[opsz], 0.03);
  const out: Pt[] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / Math.max(1, count - 1)) * cl.total;
    while (j < cl.pts.length - 2 && cl.pts[j + 1].s < target) j++;
    const a = cl.pts[j], b = cl.pts[Math.min(j + 1, cl.pts.length - 1)];
    const span = b.s - a.s || 1;
    const u = Math.min(1, Math.max(0, (target - a.s) / span));
    out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
  }
  return from === "head" ? out.reverse() : out;
}

/** Total centreline length in mark-grid units. */
export function centrelineLength(opsz: MarkOpsz = "l"): number {
  return buildCentreline(TUNES[opsz]).total;
}

/** Pick the optical size for a rendered pixel size. */
export function opszFor(px: number): MarkOpsz {
  return px <= 24 ? "s" : "l";
}
