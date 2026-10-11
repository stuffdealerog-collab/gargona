// Easing (the §3.9 motion tokens, evaluated in JS so every choreography runs on one clock),
// vectors, Bézier paths and rect helpers. No allocations in the hot paths that run per frame.
import type { PointLike, RectLike } from "./types";

export type Ease = (t: number) => number;

/** CSS cubic-bezier(x1, y1, x2, y2) solved with Newton + bisection. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - x;
      if (Math.abs(e) < 1e-5) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 20; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-5) break;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

/** CSS linear(...) easing from the token stops: [value, position%] (position optional = evenly spaced). */
export function linearEase(stops: readonly (readonly [number, number?])[]): Ease {
  const n = stops.length;
  const pos = stops.map((s, i) => (s[1] !== undefined ? s[1] / 100 : i / (n - 1)));
  return (x: number) => {
    if (x <= 0) return stops[0][0];
    if (x >= 1) return stops[n - 1][0];
    let i = 1;
    while (i < n - 1 && pos[i] < x) i++;
    const a = pos[i - 1], b = pos[i];
    const k = b > a ? (x - a) / (b - a) : 1;
    return stops[i - 1][0] + (stops[i][0] - stops[i - 1][0]) * k;
  };
}

export const EASE = {
  linear: ((t: number) => t) as Ease,
  out: cubicBezier(0.16, 1, 0.3, 1),
  in: cubicBezier(0.4, 0, 1, 1),
  inOut: cubicBezier(0.65, 0, 0.35, 1),
  coil: cubicBezier(0.7, 0, 0.2, 1),
  /** --spring-soft: palette, clip drop, brackets */
  springSoft: linearEase([[0], [0.06, 2.4], [0.24, 5.2], [0.55, 9.6], [0.84, 15.2], [1.01, 21.6], [1.04, 26], [1.035, 31], [1.01, 40], [0.998, 52], [1, 100]]),
  /** --spring-pop: scale only, small things */
  springPop: linearEase([[0], [0.151], [0.468], [0.799], [1.048], [1.182], [1.213], [1.175], [1.106], [1.036], [0.986], [0.959], [0.955], [0.964], [0.98], [0.994], [1.004], [1.009], [1.01], [1.007], [1]]),
  sine: ((t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t)) as Ease,
};

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach: fraction to move this frame for a time constant. */
export const approach = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

export interface Pt {
  x: number;
  y: number;
}

export const pt = (x: number, y: number): Pt => ({ x, y });
export const dist = (a: PointLike, b: PointLike) => Math.hypot(b.x - a.x, b.y - a.y);

/** Shortest signed angle difference b − a in (−π, π]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export interface Cubic {
  p0: Pt;
  p1: Pt;
  p2: Pt;
  p3: Pt;
  /** arc-length table: LUT_N + 1 cumulative lengths */
  lut: Float32Array;
  length: number;
}

const LUT_N = 40;

export function cubicAt(c: Cubic, t: number, out: Pt = { x: 0, y: 0 }): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  out.x = a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x;
  out.y = a * c.p0.y + b * c.p1.y + d * c.p2.y + e * c.p3.y;
  return out;
}

export function makeCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt): Cubic {
  const c: Cubic = { p0, p1, p2, p3, lut: new Float32Array(LUT_N + 1), length: 0 };
  let prev = cubicAt(c, 0);
  let acc = 0;
  const q = { x: 0, y: 0 };
  for (let i = 1; i <= LUT_N; i++) {
    cubicAt(c, i / LUT_N, q);
    acc += Math.hypot(q.x - prev.x, q.y - prev.y);
    c.lut[i] = acc;
    prev = { x: q.x, y: q.y };
  }
  c.length = acc;
  return c;
}

/** Position at a fraction of the arc length (uniform speed along the curve). */
export function cubicAtLength(c: Cubic, f: number, out: Pt = { x: 0, y: 0 }): Pt {
  if (c.length <= 0) return cubicAt(c, f, out);
  const target = clamp(f, 0, 1) * c.length;
  let i = 1;
  while (i < LUT_N && c.lut[i] < target) i++;
  const a = c.lut[i - 1], b = c.lut[i];
  const t = (i - 1 + (b > a ? (target - a) / (b - a) : 0)) / LUT_N;
  return cubicAt(c, t, out);
}

/**
 * The travel arc (§6.3): control points offset perpendicular to the path by 15 % of the distance,
 * bending toward the window centre. `leave` keeps the tangent of the current heading for a short
 * way (no instant U-turns); `arrive` makes the head land pointing that way (strike: down).
 */
export function travelCurve(from: Pt, to: Pt, centre: Pt, leave?: Pt | null, arrive?: Pt | null): Cubic {
  const dx = to.x - from.x, dy = to.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  let nx = -dy / d, ny = dx / d;
  const mx = (from.x + to.x) / 2, my = (from.y + to.y) / 2;
  if ((centre.x - mx) * nx + (centre.y - my) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const bend = 0.15 * d;
  const p1 = { x: from.x + dx / 3 + nx * bend, y: from.y + dy / 3 + ny * bend };
  const p2 = { x: from.x + (2 * dx) / 3 + nx * bend, y: from.y + (2 * dy) / 3 + ny * bend };
  if (leave) {
    const k = Math.min(d * 0.22, 28);
    p1.x = lerp(p1.x, from.x + leave.x * Math.max(k, d / 3), 0.45);
    p1.y = lerp(p1.y, from.y + leave.y * Math.max(k, d / 3), 0.45);
  }
  if (arrive) {
    const k = Math.min(d * 0.35, 64);
    p2.x = to.x - arrive.x * k;
    p2.y = to.y - arrive.y * k;
  }
  return makeCubic(from, p1, p2, to);
}

export function rectOf(r: RectLike | DOMRect): RectLike {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

export function sameRect(a: RectLike | null | undefined, b: RectLike | null | undefined, eps = 0.75): boolean {
  if (!a || !b) return false;
  return Math.abs(a.left - b.left) < eps && Math.abs(a.top - b.top) < eps && Math.abs(a.width - b.width) < eps && Math.abs(a.height - b.height) < eps;
}

export function intersects(a: RectLike, b: RectLike, pad = 0): boolean {
  return a.left - pad < b.left + b.width && a.left + a.width + pad > b.left && a.top - pad < b.top + b.height && a.top + a.height + pad > b.top;
}

export function inflate(r: RectLike, d: number): RectLike {
  return { left: r.left - d, top: r.top - d, width: r.width + d * 2, height: r.height + d * 2 };
}

export function lerpRect(a: RectLike, b: RectLike, t: number): RectLike {
  return { left: lerp(a.left, b.left, t), top: lerp(a.top, b.top, t), width: lerp(a.width, b.width, t), height: lerp(a.height, b.height, t) };
}

export function rectCentre(r: RectLike): Pt {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// ── routed travel: around the viewer through the island gutters (§2.1: the footage stays the brightest thing) ──

/** A smooth path through several points (one cubic per leg), walked by arc length. */
export interface Path {
  segs: Cubic[];
  length: number;
}

/** Does the segment a→b cross the rect (Liang–Barsky)? */
export function segmentHitsRect(a: Pt, b: Pt, r: RectLike): boolean {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.left, r.left + r.width - a.x, a.y - r.top, r.top + r.height - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 < t1;
}

export function insideRect(p: Pt, r: RectLike): boolean {
  return p.x > r.left && p.x < r.left + r.width && p.y > r.top && p.y < r.top + r.height;
}

/** Nearest point on the rect's outline to p (where a path enters or leaves it). */
export function nearestOnRectEdge(p: Pt, r: RectLike): Pt {
  const l = r.left, t = r.top, rr = r.left + r.width, b = r.top + r.height;
  const dl = Math.abs(p.x - l), dr = Math.abs(rr - p.x), dt = Math.abs(p.y - t), db = Math.abs(b - p.y);
  const m = Math.min(dl, dr, dt, db);
  if (m === dt) return { x: clamp(p.x, l, rr), y: t };
  if (m === db) return { x: clamp(p.x, l, rr), y: b };
  if (m === dl) return { x: l, y: clamp(p.y, t, b) };
  return { x: rr, y: clamp(p.y, t, b) };
}

/**
 * Waypoints from `from` to `to` that never cross `avoid` (the footage), walking the corners of `ring`
 * (the gutter around the viewer island). A point inside `avoid` (look lands in the frame) first
 * enters through the nearest ring edge. Returns null when the direct way is already clear.
 */
export function routeAround(from: Pt, to: Pt, avoid: RectLike, ring: RectLike): Pt[] | null {
  const fromIn = insideRect(from, avoid), toIn = insideRect(to, avoid);
  const a = fromIn ? nearestOnRectEdge(from, ring) : from;
  const b = toIn ? nearestOnRectEdge(to, ring) : to;
  if (!fromIn && !toIn && !segmentHitsRect(a, b, avoid)) return null;
  const corners: Pt[] = [
    { x: ring.left, y: ring.top },
    { x: ring.left + ring.width, y: ring.top },
    { x: ring.left + ring.width, y: ring.top + ring.height },
    { x: ring.left, y: ring.top + ring.height },
  ];
  // Dijkstra over a, b and the four corners (6 nodes): edges are segments clear of the footage
  const nodes = [a, b, ...corners];
  const n = nodes.length;
  const best = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  best[0] = 0;
  for (let k = 0; k < n; k++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0 || best[u] === Infinity) break;
    done[u] = true;
    if (u === 1) break;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      if (segmentHitsRect(nodes[u], nodes[v], avoid)) continue;
      const d = best[u] + dist(nodes[u], nodes[v]);
      if (d < best[v]) {
        best[v] = d;
        prev[v] = u;
      }
    }
  }
  if (best[1] === Infinity) return null;
  const chain: Pt[] = [];
  for (let v = 1; v >= 0; v = prev[v]) {
    chain.unshift(nodes[v]);
    if (v === 0) break;
  }
  const out: Pt[] = [from];
  for (const p of chain) if (dist(p, out[out.length - 1]) > 1) out.push(p);
  if (dist(to, out[out.length - 1]) > 1) out.push(to);
  return out;
}

/**
 * One cubic per leg with tangents along the neighbours (Catmull-Rom-like, short handles so the path
 * hugs the gutter corners), `leave` / `arrive` as the end tangents.
 */
export function makePath(points: readonly Pt[], leave?: Pt | null, arrive?: Pt | null): Path {
  const m = points.length;
  const tan: Pt[] = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(m - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    return { x: dx / d, y: dy / d };
  });
  if (leave) tan[0] = leave;
  if (arrive) tan[m - 1] = arrive;
  const segs: Cubic[] = [];
  let length = 0;
  for (let i = 0; i < m - 1; i++) {
    const p = points[i], q = points[i + 1];
    const d = dist(p, q);
    const h0 = Math.min(d * 0.32, i === 0 ? 64 : 40), h1 = Math.min(d * 0.32, i === m - 2 ? 64 : 40);
    const c = makeCubic(p, { x: p.x + tan[i].x * h0, y: p.y + tan[i].y * h0 }, { x: q.x - tan[i + 1].x * h1, y: q.y - tan[i + 1].y * h1 }, q);
    segs.push(c);
    length += c.length;
  }
  return { segs, length };
}

export function pathAtLength(path: Path, f: number, out: Pt = { x: 0, y: 0 }): Pt {
  let target = clamp(f, 0, 1) * path.length;
  for (let i = 0; i < path.segs.length; i++) {
    const c = path.segs[i];
    if (target <= c.length || i === path.segs.length - 1) return cubicAtLength(c, c.length > 0 ? target / c.length : 1, out);
    target -= c.length;
  }
  out.x = path.segs[0]?.p0.x ?? 0;
  out.y = path.segs[0]?.p0.y ?? 0;
  return out;
}
