// The snake's body: follow-the-leader physics and canvas drawing (§6.2, §6.5.7).
//
// Body: 28 points; the spacing is length / 27, so the same chain is 168 px when travelling far and
// 72 px on short hops (§6.2). The head is driven by the choreography; every other point moves toward
// its predecessor until it is one spacing away. Serpentine undulation is drawn as a lateral sine
// whose phase is the distance the head has travelled, so the wave stays still relative to the
// ground — amplitude 3 px × speed factor, wavelength 48 px; at rest only breathing remains.
//
// Drawing is one filled outline per pass (no shadowBlur): dark = additive glow + core; light =
// 1 px --bg-1 outline + core; high contrast = 1 px --bg-0 outline, +1 px width.
import { angleDelta, approach, clamp, lerp, smoothstep, type Pt } from "./math";

export interface SnakePalette {
  core: string;
  glow: string;
  outline: string | null;
  pupil: string;
  tongue: string;
  warn: string;
  /** dark theme: glow passes with globalCompositeOperation "lighter" */
  additive: boolean;
  highContrast: boolean;
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const SNAKE_N = 28;
export const LEN_LONG = 168;
export const LEN_SHORT = 72;
const NECK_W = 3;
const TAIL_W = 0.75;
const HEAD_L = 11;
const HEAD_W = 7;
const WAVE_A = 3;
/**
 * §6.2 gives a 3 px neck and an 11×7 head. Measured on 1440×900 captures that reads as a hairline
 * scribble, not a creature, so widths and the head are drawn 1.3× by default (still a line of
 * light: 3.9 px at the neck). Lengths stay as specified.
 */
export const DEFAULT_SIZE = 1.3;
const WAVE_L = 48;
const TONGUE_COS = Math.cos(0.55);
const TONGUE_SIN = Math.sin(0.55);

/** Which parts draw() paints: everything, the body without the head, or the head alone (look: the body fades over the frame). */
export type SnakeParts = "all" | "body" | "head";

export class Snake {
  readonly n = SNAKE_N;
  xs = new Float32Array(SNAKE_N);
  ys = new Float32Array(SNAKE_N);
  /** body length in px (spacing × 27) */
  len = LEN_LONG;
  targetLen = LEN_LONG;
  /** the chain is pinned (lying on the nest arc) */
  frozen = false;
  /** facing, radians (screen space, y down) */
  heading = 0;
  /** explicit facing while resting (null = follow the velocity) */
  restHeading: number | null = null;
  /** px per ms, smoothed */
  speed = 0;
  travelled = 0;
  /** size factor: < 1 while lying on the 18 px mark */
  scale = 1;
  /** width factor (PresenceOptions.size × the default optical boost; length is not scaled) */
  size = DEFAULT_SIZE;
  alpha = 1;
  /** gaze: pupil widens scaleX 1 → 2.4 */
  widen = 0;
  /** listening: the slit closes to a line */
  close = 0;
  /** blink 0 … 1 (eye scaleY 1 → 0.1) */
  blink = 0;
  /** tongue extension 0 … 1 */
  tongue = 0;
  /** flinch: stroke flashes --warn */
  flash = 0;
  /** flinch: kink amplitude in px */
  kink = 0;
  kinkPhase = 0;
  undulate = true;
  breathe = true;
  /** last drawn extent (for dirty-rect clearing) */
  bounds: Bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };

  /** settle into the rest pose (off under reduced motion) */
  relax = true;
  private restTime = 0;
  private restSide = 1;
  private lastHx = 0;
  private lastHy = 0;
  private breath = 0;
  // scratch buffers (no allocation per frame)
  private cx = new Float32Array(SNAKE_N);
  private cy = new Float32Array(SNAKE_N);
  private nx = new Float32Array(SNAKE_N);
  private ny = new Float32Array(SNAKE_N);
  private w = new Float32Array(SNAKE_N);

  get hx(): number {
    return this.xs[0];
  }
  get hy(): number {
    return this.ys[0];
  }

  /** Lay the whole chain on given points (index 0 = head). */
  place(points: readonly Pt[], length?: number): void {
    const m = points.length;
    for (let i = 0; i < this.n; i++) {
      const p = points[Math.min(m - 1, Math.round((i / (this.n - 1)) * (m - 1)))];
      this.xs[i] = p.x;
      this.ys[i] = p.y;
    }
    if (length !== undefined) this.len = this.targetLen = length;
    this.lastHx = this.xs[0];
    this.lastHy = this.ys[0];
    if (m > 1) this.heading = Math.atan2(points[0].y - points[1].y, points[0].x - points[1].x);
    this.speed = 0;
  }

  /** Put the whole snake at one point (teleport, reduced motion). */
  collapseTo(x: number, y: number, heading = this.heading): void {
    const seg = Math.min(this.len, LEN_SHORT) / (this.n - 1);
    for (let i = 0; i < this.n; i++) {
      this.xs[i] = x - Math.cos(heading) * i * seg;
      this.ys[i] = y - Math.sin(heading) * i * seg;
    }
    this.lastHx = x;
    this.lastHy = y;
    this.heading = heading;
    this.speed = 0;
  }

  setHead(x: number, y: number): void {
    this.xs[0] = x;
    this.ys[0] = y;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const hx = this.xs[0], hy = this.ys[0];
    const moved = Math.hypot(hx - this.lastHx, hy - this.lastHy);
    const v = moved / dt;
    this.speed = lerp(this.speed, v, approach(dt, 60));
    this.travelled += moved;
    if (moved > 0.05 && this.restHeading === null) {
      const a = Math.atan2(hy - this.lastHy, hx - this.lastHx);
      this.heading += angleDelta(this.heading, a) * approach(dt, 34);
    } else if (this.restHeading !== null) {
      this.heading += angleDelta(this.heading, this.restHeading) * approach(dt, 70);
    }
    this.lastHx = hx;
    this.lastHy = hy;
    this.len = lerp(this.len, this.targetLen, approach(dt, 160));
    this.breath += dt;
    this.kinkPhase += dt * 0.08;
    if (this.frozen) return;
    const seg = this.len / (this.n - 1);
    // at rest the body settles into a lazy S instead of lying as a straight stick
    this.restTime = this.speed < 0.025 ? this.restTime + dt : 0;
    if (this.relax && this.restTime > 140 && this.scale > 0.95) this.settle(dt, seg);
    for (let i = 1; i < this.n; i++) {
      const dx = this.xs[i] - this.xs[i - 1];
      const dy = this.ys[i] - this.ys[i - 1];
      const d = Math.hypot(dx, dy);
      if (d > seg) {
        const k = seg / d;
        this.xs[i] = this.xs[i - 1] + dx * k;
        this.ys[i] = this.ys[i - 1] + dy * k;
      }
    }
  }

  /**
   * Rest pose: from the head the body leaves backwards and bends into one soft S
   * (θ(s) = θ0 ± 0.75·sin(2πs / 0.95L)), so a resting snake reads as a creature, not a line.
   * The pose bends toward the side the body already lies on, so settling is a small motion.
   */
  private settle(dt: number, seg: number): void {
    const n = this.n, xs = this.xs, ys = this.ys;
    const back = this.heading + Math.PI;
    const mid = Math.floor(n / 3);
    // the body keeps the direction it already lies in (the neck turns, the body does not swing round)
    const bodyDir = Math.atan2(ys[mid] - ys[0], xs[mid] - xs[0]);
    const bx = Math.cos(bodyDir), by = Math.sin(bodyDir);
    const far = Math.floor((n * 2) / 3);
    const cross = bx * (ys[far] - ys[0]) - by * (xs[far] - xs[0]);
    if (Math.abs(cross) > 4) this.restSide = cross > 0 ? 1 : -1;
    const L = this.len;
    const k = approach(dt, 520) * smoothstep(140, 600, this.restTime);
    const breath = 1 + 0.06 * Math.sin((this.breath / 4000) * Math.PI * 2);
    const turn = angleDelta(back, bodyDir);
    let px = xs[0], py = ys[0];
    for (let i = 1; i < n; i++) {
      const sArc = i * seg;
      const base = back + turn * smoothstep(0, 22, sArc);
      const th = base + this.restSide * 0.7 * breath * Math.sin((2 * Math.PI * sArc) / (L * 0.95));
      px += Math.cos(th) * seg;
      py += Math.sin(th) * seg;
      const w = k * smoothstep(0, 0.22, i / (n - 1));
      xs[i] += (px - xs[i]) * w;
      ys[i] += (py - ys[i]) * w;
    }
  }

  /** Point along the body, f = 0 head … 1 tail. */
  pointAt(f: number, out: Pt = { x: 0, y: 0 }): Pt {
    const t = clamp(f, 0, 1) * (this.n - 1);
    const i = Math.min(this.n - 2, Math.floor(t));
    const u = t - i;
    out.x = lerp(this.xs[i], this.xs[i + 1], u);
    out.y = lerp(this.ys[i], this.ys[i + 1], u);
    return out;
  }

  /** Snout tip in client px. */
  snout(out: Pt = { x: 0, y: 0 }): Pt {
    const s = this.scale * this.size;
    out.x = this.xs[0] + Math.cos(this.heading) * (2 + HEAD_L / 2) * s;
    out.y = this.ys[0] + Math.sin(this.heading) * (2 + HEAD_L / 2) * s;
    return out;
  }

  private prepare(): void {
    const n = this.n, xs = this.xs, ys = this.ys;
    const s = this.scale * this.size;
    const hc = 0; // width bonus is added in draw()
    void hc;
    // tangents (head-ward) and normals
    for (let i = 0; i < n; i++) {
      const a = i === 0 ? 0 : i - 1;
      const b = i === n - 1 ? n - 1 : i + 1;
      let tx = xs[a] - xs[b], ty = ys[a] - ys[b];
      if (i === 0) {
        tx = Math.cos(this.heading);
        ty = Math.sin(this.heading);
      }
      const d = Math.hypot(tx, ty) || 1;
      this.nx[i] = -ty / d;
      this.ny[i] = tx / d;
    }
    const seg = this.len / (n - 1);
    const speedK = this.undulate ? smoothstep(0.08, 0.9, this.speed) : 0;
    const amp = WAVE_A * speedK * s;
    const breathK = this.breathe ? 1 + 0.03 * (0.5 - 0.5 * Math.cos((this.breath / 4000) * Math.PI * 2)) : 1;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const sArc = i * seg;
      let off = 0;
      if (amp > 0.01) off += amp * smoothstep(0, 26, sArc) * (1 - 0.35 * u) * Math.sin(((this.travelled - sArc) / WAVE_L) * Math.PI * 2);
      if (this.kink > 0.01) off += this.kink * Math.exp(-sArc / 46) * Math.sin(sArc / 7 + this.kinkPhase * 6);
      this.cx[i] = xs[i] + this.nx[i] * off;
      this.cy[i] = ys[i] + this.ny[i] * off;
      this.w[i] = lerp(NECK_W, TAIL_W, Math.pow(u, 0.9)) * s * breathK;
    }
  }

  /** Outline of the tapered body inflated by `extra` px (total width + extra), plus the head almond inflated by extra/2. */
  private outline(ctx: CanvasRenderingContext2D, extra: number, withHead: boolean): void {
    const n = this.n, cx = this.cx, cy = this.cy, nx = this.nx, ny = this.ny, w = this.w;
    const half = (i: number) => (w[i] + extra * (1 - 0.45 * (i / (n - 1)))) / 2;
    // left side, head → tail
    let h = half(0);
    ctx.moveTo(cx[0] + nx[0] * h, cy[0] + ny[0] * h);
    for (let i = 1; i < n - 1; i++) {
      const h1 = half(i), h2 = half(i + 1);
      const ax = cx[i] + nx[i] * h1, ay = cy[i] + ny[i] * h1;
      const bx = cx[i + 1] + nx[i + 1] * h2, by = cy[i + 1] + ny[i + 1] * h2;
      ctx.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    h = half(n - 1);
    const ang = Math.atan2(ny[n - 1], nx[n - 1]);
    ctx.lineTo(cx[n - 1] + nx[n - 1] * h, cy[n - 1] + ny[n - 1] * h);
    ctx.arc(cx[n - 1], cy[n - 1], h, ang, ang + Math.PI, false);
    // right side, tail → head
    for (let i = n - 2; i > 0; i--) {
      const h1 = half(i), h2 = half(i - 1);
      const ax = cx[i] - nx[i] * h1, ay = cy[i] - ny[i] * h1;
      const bx = cx[i - 1] - nx[i - 1] * h2, by = cy[i - 1] - ny[i - 1] * h2;
      ctx.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    h = half(0);
    ctx.lineTo(cx[0] - nx[0] * h, cy[0] - ny[0] * h);
    ctx.closePath();
    if (withHead) this.headPath(ctx, extra / 2);
  }

  /** Almond 11×7 along the heading, widest at 40 % from the back (the mark's head). No allocations. */
  private headPath(ctx: CanvasRenderingContext2D, grow: number): void {
    const s = this.scale * this.size;
    const hx = Math.cos(this.heading), hy = Math.sin(this.heading);
    const ox = this.cx[0] + hx * 2 * s, oy = this.cy[0] + hy * 2 * s;
    const a = (HEAD_L / 2) * s + grow;
    const b = (HEAD_W / 2) * s + grow;
    const m = -0.1 * HEAD_L * s; // widest point
    // head space (u along the heading, v across) → client: x = ox + u·hx − v·hy, y = oy + u·hy + v·hx
    const X = (u: number, v: number) => ox + u * hx - v * hy;
    const Y = (u: number, v: number) => oy + u * hy + v * hx;
    ctx.moveTo(X(-a, 0), Y(-a, 0));
    // back → widest → snout on one side, snout → widest → back on the other
    let v = -b;
    ctx.bezierCurveTo(X(-a, v * 0.62), Y(-a, v * 0.62), X(m - a * 0.42, v), Y(m - a * 0.42, v), X(m, v), Y(m, v));
    ctx.bezierCurveTo(X(m + a * 0.62, v), Y(m + a * 0.62, v), X(a - a * 0.18, v * 0.42), Y(a - a * 0.18, v * 0.42), X(a, 0), Y(a, 0));
    v = b;
    ctx.bezierCurveTo(X(a - a * 0.18, v * 0.42), Y(a - a * 0.18, v * 0.42), X(m + a * 0.62, v), Y(m + a * 0.62, v), X(m, v), Y(m, v));
    ctx.bezierCurveTo(X(m - a * 0.42, v), Y(m - a * 0.42, v), X(-a, v * 0.62), Y(-a, v * 0.62), X(-a, 0), Y(-a, 0));
    ctx.closePath();
  }

  private pupil(ctx: CanvasRenderingContext2D): void {
    const s = this.scale * this.size;
    const hx = Math.cos(this.heading), hy = Math.sin(this.heading);
    const ox = this.cx[0] + hx * 2.8 * s, oy = this.cy[0] + hy * 2.8 * s;
    const pw = (1 + 1.4 * this.widen) * s * 1.05; // along the head axis
    const shut = Math.max(this.close * 0.82, this.blink * 0.9);
    const ph = 4 * s * (1 - shut); // across the head axis (the "vertical" slit)
    const r = Math.min(pw, ph) / 2;
    const X = (u: number, v: number) => ox + u * hx - v * hy;
    const Y = (u: number, v: number) => oy + u * hy + v * hx;
    const u0 = -pw / 2, u1 = pw / 2, v0 = -ph / 2, v1 = ph / 2;
    // rounded rect in head space
    ctx.moveTo(X(u0 + r, v0), Y(u0 + r, v0));
    ctx.lineTo(X(u1 - r, v0), Y(u1 - r, v0));
    ctx.quadraticCurveTo(X(u1, v0), Y(u1, v0), X(u1, v0 + r), Y(u1, v0 + r));
    ctx.lineTo(X(u1, v1 - r), Y(u1, v1 - r));
    ctx.quadraticCurveTo(X(u1, v1), Y(u1, v1), X(u1 - r, v1), Y(u1 - r, v1));
    ctx.lineTo(X(u0 + r, v1), Y(u0 + r, v1));
    ctx.quadraticCurveTo(X(u0, v1), Y(u0, v1), X(u0, v1 - r), Y(u0, v1 - r));
    ctx.lineTo(X(u0, v0 + r), Y(u0, v0 + r));
    ctx.quadraticCurveTo(X(u0, v0), Y(u0, v0), X(u0 + r, v0), Y(u0 + r, v0));
    ctx.closePath();
  }

  private tonguePath(ctx: CanvasRenderingContext2D): void {
    const s = this.scale * this.size;
    const ext = this.tongue;
    const hx = Math.cos(this.heading), hy = Math.sin(this.heading);
    const sx = this.cx[0] + hx * (2 + HEAD_L / 2) * s, sy = this.cy[0] + hy * (2 + HEAD_L / 2) * s;
    const L = 4 * ext * s;
    const fx = sx + hx * L, fy = sy + hy * L;
    ctx.moveTo(sx, sy);
    ctx.lineTo(fx, fy);
    const p = 2.2 * ext * s;
    const c = TONGUE_COS, si = TONGUE_SIN;
    // the two forks at ±0.55 rad
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + (hx * c + hy * si) * p, fy + (-hx * si + hy * c) * p);
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + (hx * c - hy * si) * p, fy + (hx * si + hy * c) * p);
  }

  /** Bounding box of the chain right now (before drawing), with the glow margin. */
  extent(out: Bounds): Bounds {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const x = this.xs[i], y = this.ys[i];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const m = 26 * Math.max(1, this.scale * this.size);
    out.x0 = x0 - m;
    out.y0 = y0 - m;
    out.x1 = x1 + m;
    out.y1 = y1 + m;
    return out;
  }

  /** prepare() once per frame when draw() runs several passes (stage split, look fade). */
  prepareFrame(highContrast: boolean): void {
    this.prepare();
    if (highContrast) for (let i = 0; i < this.n; i++) this.w[i] += 1;
  }

  /** Path of the parts: body (+ head) outline, or the head almond alone. */
  private partPath(ctx: CanvasRenderingContext2D, extra: number, parts: SnakeParts): void {
    if (parts === "head") this.headPath(ctx, extra / 2);
    else this.outline(ctx, extra, parts === "all");
  }

  /** Paint the snake. `prepared`: prepareFrame() already ran this frame (multi-pass draws). */
  draw(ctx: CanvasRenderingContext2D, pal: SnakePalette, flashColor: string | null, parts: SnakeParts = "all", prepared = false): void {
    if (this.alpha <= 0.002) {
      this.bounds.x0 = this.bounds.y0 = this.bounds.x1 = this.bounds.y1 = 0;
      return;
    }
    if (!prepared) this.prepareFrame(pal.highContrast);
    const core = flashColor ?? pal.core;
    ctx.globalAlpha = this.alpha;
    if (pal.additive && !pal.highContrast) {
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = pal.glow;
      ctx.globalAlpha = this.alpha * 0.07;
      ctx.beginPath();
      this.partPath(ctx, 16 * this.scale * this.size, parts);
      ctx.fill();
      ctx.globalAlpha = this.alpha * 0.22;
      ctx.beginPath();
      this.partPath(ctx, 6 * this.scale * this.size, parts);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = this.alpha;
      ctx.fillStyle = core;
      ctx.beginPath();
      this.partPath(ctx, 0, parts);
      ctx.fill();
    } else {
      // light / high contrast: ONE path build; a 2 px stroke of the core path is the 1 px outline
      ctx.beginPath();
      this.partPath(ctx, 0, parts);
      if (pal.outline) {
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 2;
        ctx.lineJoin = "round";
        ctx.stroke();
      }
      ctx.fillStyle = core;
      ctx.fill();
    }
    if (parts !== "body") {
      ctx.fillStyle = pal.pupil;
      ctx.beginPath();
      this.pupil(ctx);
      ctx.fill();
      if (this.tongue > 0.01) {
        ctx.strokeStyle = pal.tongue;
        ctx.lineWidth = 1;
        ctx.lineCap = "round";
        ctx.beginPath();
        this.tonguePath(ctx);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // bounds (+ glow margin)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const x = this.cx[i], y = this.cy[i];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const m = 22 * Math.max(1, this.scale * this.size);
    const bd = this.bounds;
    bd.x0 = x0 - m;
    bd.y0 = y0 - m;
    bd.x1 = x1 + m;
    bd.y1 = y1 + m;
  }
}

/** A head-job strand (§6.3 fork): a 1 px line from the body to the placeholder. */
export function drawStrand(
  ctx: CanvasRenderingContext2D,
  pal: SnakePalette,
  a: Pt,
  c1: Pt,
  c2: Pt,
  b: Pt,
  alpha: number,
  pulse: number | null,
  dotted: boolean,
): void {
  if (alpha <= 0.002) return;
  ctx.lineCap = "round";
  if (pal.additive && !pal.highContrast) {
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = pal.glow;
    ctx.globalAlpha = alpha * 0.16;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  } else if (pal.outline) {
    ctx.strokeStyle = pal.outline;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = pal.core;
  ctx.lineWidth = pal.highContrast ? 2 : 1;
  if (dotted) ctx.setLineDash([1, 4]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
  ctx.stroke();
  if (dotted) ctx.setLineDash([]);
  if (pulse !== null) {
    // a bead of light running body → tip: the job is alive
    const t = pulse, u = 1 - t;
    const x = u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x;
    const y = u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y;
    const k = Math.sin(t * Math.PI);
    ctx.fillStyle = pal.core;
    ctx.globalAlpha = alpha * k;
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, Math.PI * 2);
    ctx.fill();
    if (pal.additive && !pal.highContrast) {
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = pal.glow;
      ctx.globalAlpha = alpha * 0.3 * k;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
  }
  ctx.globalAlpha = 1;
}
