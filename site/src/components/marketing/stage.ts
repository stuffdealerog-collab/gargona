/**
 * A tiny choreography engine for the marketing mock-ups (DESIGN.md §6: the Snake).
 *
 * - Everything on a stage is a pure function of the loop time `t` (seconds), so a stage can be paused,
 *   seeked (for the reduced-motion poster) and looped without drift.
 * - The snake is a "train": its body follows the exact path its head took (a trail), which is how a
 *   real snake moves and how it uncoils out of, and coils back into, the G mark.
 * - Drawing: one canvas per stage, devicePixelRatio capped at 2, a glow pass (additive) and a tapered
 *   core, no shadowBlur. DOM effects (cuts, brackets, captions) are written by the stage's `apply(t)`
 *   as transform / opacity / clip-path only.
 * - The loop runs only while the stage is on screen and not paused.
 */

export interface Pt {
  x: number;
  y: number;
}

// ── easing ────────────────────────────────────────────────────────────────────

export type Ease = (x: number) => number;

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (sx(t) - x) / d;
    }
    t = Math.min(1, Math.max(0, t));
    return sy(t);
  };
}

/** CSS linear() easing as a function (points spread evenly unless a stop is given). */
function linearEase(stops: Array<[number, number]>): Ease {
  return (x: number) => {
    if (x <= 0) return stops[0][0];
    if (x >= 1) return stops[stops.length - 1][0];
    for (let i = 1; i < stops.length; i++) {
      const [v1, p1] = stops[i];
      if (x <= p1) {
        const [v0, p0] = stops[i - 1];
        return v0 + ((v1 - v0) * (x - p0)) / (p1 - p0 || 1);
      }
    }
    return 1;
  };
}

export const ease = {
  linear: ((x: number) => x) as Ease,
  out: cubicBezier(0.16, 1, 0.3, 1),
  in: cubicBezier(0.4, 0, 1, 1),
  inOut: cubicBezier(0.65, 0, 0.35, 1),
  coil: cubicBezier(0.7, 0, 0.2, 1),
  /** --spring-soft */
  spring: linearEase([
    [0, 0],
    [0.06, 0.024],
    [0.24, 0.052],
    [0.55, 0.096],
    [0.84, 0.152],
    [1.01, 0.216],
    [1.04, 0.26],
    [1.035, 0.31],
    [1.01, 0.4],
    [0.998, 0.52],
    [1, 1],
  ]),
  /** --spring-pop (scale only, small things) */
  pop: linearEase(
    [0, 0.151, 0.468, 0.799, 1.048, 1.182, 1.213, 1.175, 1.106, 1.036, 0.986, 0.959, 0.955, 0.964, 0.98, 0.994, 1.004, 1.009, 1.01, 1.007, 1].map(
      (v, i, a) => [v, i / (a.length - 1)] as [number, number],
    ),
  ),
};

/** 0→1 progress of t inside [t0, t1], eased. */
export function prog(t: number, t0: number, t1: number, e: Ease = ease.linear): number {
  if (t <= t0) return 0;
  if (t >= t1) return 1;
  return e((t - t0) / (t1 - t0));
}

/** A fade-in at [a, a+fi] and fade-out at [b, b+fo]; 0 outside. */
export function window01(t: number, a: number, b: number, fi = 0.2, fo = 0.2): number {
  if (t < a || t > b + fo) return 0;
  if (t < a + fi) return ease.out((t - a) / fi);
  if (t > b) return 1 - ease.in((t - b) / fo);
  return 1;
}

export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ── head choreography ─────────────────────────────────────────────────────────

export interface Move {
  t0: number;
  t1: number;
  to: Pt;
  ease?: Ease;
  /** Perpendicular bend of the arc as a share of the distance (0.15 per spec; default 0 = straight), toward `center`. */
  bend?: number;
  /** Follow this polyline instead of an arc (ends at `to`). */
  via?: Pt[];
  /** Serpentine amplitude in px (wavelength 48px). */
  wave?: number;
  /** Cached smooth path through `via` (built on first use). */
  path?: Pt[];
}

export interface Choreo {
  start: Pt;
  moves: Move[];
  /** The arcs bend toward this point (the window centre). */
  center: Pt;
}

/** Uniform Catmull-Rom spline through the points, sampled densely. */
function smooth(points: Pt[], perSeg = 14): Pt[] {
  if (points.length < 3) return points;
  const out: Pt[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function polyAt(pts: Pt[], u: number): Pt {
  if (pts.length === 1) return pts[0];
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    lens.push(l);
    total += l;
  }
  let d = u * total;
  for (let i = 1; i < pts.length; i++) {
    const l = lens[i - 1];
    if (d <= l || i === pts.length - 1) {
      const k = l ? clamp(d / l, 0, 1) : 1;
      return { x: lerp(pts[i - 1].x, pts[i].x, k), y: lerp(pts[i - 1].y, pts[i].y, k) };
    }
    d -= l;
  }
  return pts[pts.length - 1];
}

/** Head (neck) position at time t. */
export function headAt(c: Choreo, t: number): Pt {
  let from = c.start;
  for (const m of c.moves) {
    if (t < m.t0) return from;
    if (t <= m.t1) {
      const u = (m.ease ?? ease.inOut)(clamp((t - m.t0) / Math.max(1e-6, m.t1 - m.t0), 0, 1));
      let p: Pt;
      const dx = m.to.x - from.x;
      const dy = m.to.y - from.y;
      const dist = Math.hypot(dx, dy) || 1;
      if (m.via) {
        // dense paths (the coil) are followed as they are; sparse ones are smoothed
        m.path ??= m.via.length > 12 ? [from, ...m.via, m.to] : smooth([from, ...m.via, m.to]);
        p = polyAt(m.path, u);
      } else {
        // quadratic arc bending toward the centre
        let nx = -dy / dist;
        let ny = dx / dist;
        const mid = { x: from.x + dx / 2, y: from.y + dy / 2 };
        if ((c.center.x - mid.x) * nx + (c.center.y - mid.y) * ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        const b = (m.bend ?? 0) * dist;
        const cp = { x: mid.x + nx * b, y: mid.y + ny * b };
        const a = 1 - u;
        p = {
          x: a * a * from.x + 2 * a * u * cp.x + u * u * m.to.x,
          y: a * a * from.y + 2 * a * u * cp.y + u * u * m.to.y,
        };
      }
      if (m.wave) {
        const nx = -dy / dist;
        const ny = dx / dist;
        const w = m.wave * Math.sin((2 * Math.PI * u * dist) / 48) * Math.sin(Math.PI * u);
        p = { x: p.x + nx * w, y: p.y + ny * w };
      }
      return p;
    }
    from = m.to;
  }
  return from;
}

// ── the G coil (DESIGN.md §3.10), as a centreline in 24-unit mark space ───────

/** Centreline of the mark from the tail (upper right) round the arc and along the crossbar to the neck. */
export function coilPath(origin: Pt, size: number, step = 0.6): Pt[] {
  const k = size / 24;
  const pts: Pt[] = [];
  const r = 8.1;
  const a0 = (-41.7 * Math.PI) / 180;
  const a1 = -2 * Math.PI; // counter-clockwise on screen, ending at 3 o'clock
  const n = Math.ceil((Math.abs(a1 - a0) * r) / step);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push({ x: origin.x + (12 + r * Math.cos(a)) * k, y: origin.y + (12 + r * Math.sin(a)) * k });
  }
  // crossbar: from (20.1, 12) left to the neck (16.6, 12)
  for (let x = 20.1 - step; x >= 16.6; x -= step) pts.push({ x: origin.x + x * k, y: origin.y + 12 * k });
  pts.push({ x: origin.x + 16.6 * k, y: origin.y + 12 * k });
  return pts;
}

/** The direction in which the head enters the tail of the coil (to approach it tangentially). */
export function coilEntry(origin: Pt, size: number, back = 18): { tail: Pt; approach: Pt } {
  const k = size / 24;
  const a0 = (-41.7 * Math.PI) / 180;
  const r = 8.1;
  const tail = { x: origin.x + (12 + r * Math.cos(a0)) * k, y: origin.y + (12 + r * Math.sin(a0)) * k };
  // moving with decreasing angle: direction (sin a, -cos a)
  const dir = { x: Math.sin(a0), y: -Math.cos(a0) };
  return { tail, approach: { x: tail.x - dir.x * back, y: tail.y - dir.y * back } };
}

// ── the snake ─────────────────────────────────────────────────────────────────

export interface SnakeLook {
  points: number;
  spacing: number;
  neck: number;
  tail: number;
  /** Head length in px (the almond is 11×7 at 1). */
  head: number;
}

export interface SnakePose {
  visible: boolean;
  /** Forced head angle in radians (otherwise it follows the motion). */
  angle?: number;
  /** 0 = closed line, 1 = normal slit, 2.4 = wide (gazing). */
  pupil: number;
  /** Width and head multiplier: 0.5 in the nest, 1 outside. */
  size: number;
  /** Body spacing override (shrinks while coiling). */
  spacing?: number;
  /** Tongue flick 0..1 (0 hidden). */
  tongue: number;
  alpha: number;
}

export interface SnakeColors {
  core: string;
  glow: string;
  pupil: string;
  tongue: string;
  additive: boolean;
}

export class Snake {
  trail: Pt[] = [];
  angle = 0;
  look: SnakeLook;
  constructor(look: SnakeLook) {
    this.look = look;
  }

  reset(trail: Pt[], angle: number) {
    this.trail = trail.map((p) => ({ ...p }));
    this.angle = angle;
  }

  push(p: Pt) {
    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 0.6) this.trail.push({ x: p.x, y: p.y });
    else {
      last.x = p.x;
      last.y = p.y;
    }
    // keep a little more than the body length
    const max = this.look.points * this.look.spacing * 1.6;
    let len = 0;
    for (let i = this.trail.length - 1; i > 0; i--) {
      len += Math.hypot(this.trail[i].x - this.trail[i - 1].x, this.trail[i].y - this.trail[i - 1].y);
      if (len > max && i > 2) {
        this.trail.splice(0, i - 1);
        break;
      }
    }
  }

  /** Body points from the neck backwards, `spacing` apart along the trail. */
  body(spacing: number): Pt[] {
    const out: Pt[] = [];
    const tr = this.trail;
    if (!tr.length) return out;
    let i = tr.length - 1;
    let cur = { ...tr[i] };
    out.push({ ...cur });
    let need = spacing;
    while (out.length < this.look.points && i > 0) {
      const prev = tr[i - 1];
      const seg = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      if (seg >= need) {
        const k = need / seg;
        cur = { x: cur.x + (prev.x - cur.x) * k, y: cur.y + (prev.y - cur.y) * k };
        out.push({ ...cur });
        need = spacing;
      } else {
        need -= seg;
        cur = { ...prev };
        i--;
      }
    }
    return out;
  }

  draw(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D | null, pose: SnakePose, c: SnakeColors) {
    if (!pose.visible || pose.alpha <= 0) return;
    const L = this.look;
    const pts = this.body(pose.spacing ?? L.spacing);
    if (pts.length < 2) return;

    // head angle: forced, or along the neck, smoothed
    const target = pose.angle ?? Math.atan2(pts[0].y - pts[1].y, pts[0].x - pts[1].x);
    let d = target - this.angle;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    this.angle += d * (pose.angle !== undefined ? 0.25 : 0.45);

    const n = pts.length;
    const width = (i: number) => lerp(L.neck, L.tail, i / Math.max(1, L.points - 1)) * pose.size;

    // glow: the tapered body drawn opaque on its own canvas, then added twice (wide and soft, narrow and brighter)
    if (glow && c.additive) {
      const pass = (extra: number, alpha: number) => {
        const g = glow;
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, g.canvas.width, g.canvas.height);
        g.setTransform(ctx.getTransform());
        g.strokeStyle = c.glow;
        g.lineCap = "round";
        g.lineJoin = "round";
        for (let i = 0; i < n - 1; i++) {
          g.lineWidth = width(i) + extra * pose.size;
          g.beginPath();
          g.moveTo(pts[i].x, pts[i].y);
          g.lineTo(pts[i + 1].x, pts[i + 1].y);
          g.stroke();
        }
        g.restore();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha * pose.alpha;
        ctx.drawImage(g.canvas, 0, 0);
        ctx.restore();
      };
      pass(11, 0.12);
      pass(4, 0.26);
    }

    ctx.save();
    ctx.globalAlpha = pose.alpha;
    ctx.strokeStyle = c.core;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < n - 1; i++) {
      ctx.lineWidth = width(i);
      ctx.beginPath();
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
      ctx.stroke();
    }

    // head: the mark's almond, tip forward; slit pupil across the axis
    const k = (L.head / 6.6) * (0.55 + 0.45 * pose.size);
    ctx.translate(pts[0].x, pts[0].y);
    ctx.rotate(this.angle);
    ctx.scale(k, k);
    if (pose.tongue > 0) {
      const s = Math.sin(Math.PI * clamp(pose.tongue, 0, 1));
      ctx.strokeStyle = c.tongue;
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      ctx.moveTo(6.2, 0);
      ctx.lineTo(6.2 + 2.2 * s, 0);
      ctx.moveTo(6.2 + 2.2 * s, 0);
      ctx.lineTo(6.2 + 3 * s, -0.7 * s);
      ctx.moveTo(6.2 + 2.2 * s, 0);
      ctx.lineTo(6.2 + 3 * s, 0.7 * s);
      ctx.stroke();
    }
    ctx.fillStyle = c.core;
    ctx.beginPath();
    ctx.moveTo(6.2, 0);
    ctx.bezierCurveTo(5, -2, 2, -2.4, 0.4, -1.6);
    ctx.bezierCurveTo(-0.6, -1.1, -0.6, 1.1, 0.4, 1.6);
    ctx.bezierCurveTo(2, 2.4, 5, 2, 6.2, 0);
    ctx.fill();
    const pw = 0.7 * Math.max(0.6, pose.pupil);
    const ph = 2.1 * Math.min(1, pose.pupil + 0.08);
    ctx.fillStyle = c.pupil;
    ctx.beginPath();
    ctx.roundRect(3.7 - pw / 2, -ph / 2, pw, ph, Math.min(pw, ph) / 2);
    ctx.fill();
    ctx.restore();
  }
}

// ── the stage loop ────────────────────────────────────────────────────────────

export interface StageScene {
  /** Design size in px; the stage element is scaled to fit its container width. */
  width: number;
  height: number;
  /** Loop length in seconds. */
  duration: number;
  /** Time shown when motion is reduced or the animation is paused before playing. */
  poster: number;
  snake?: {
    look: SnakeLook;
    choreo: Choreo;
    /** Trail and angle at t = 0. */
    initial: () => { trail: Pt[]; angle: number };
    pose: (t: number) => SnakePose;
  };
  apply: (t: number) => void;
}

export interface StageController {
  play: () => void;
  pause: () => void;
  isPlaying: () => boolean;
  destroy: () => void;
}

function cssVar(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

/**
 * Runs a scene on `stage` (the element at design size) inside `frame` (the responsive box).
 * The canvas (optional) lies over the stage at design size.
 */
export function runStage(
  frame: HTMLElement,
  stage: HTMLElement,
  canvas: HTMLCanvasElement | null,
  scene: StageScene,
  opts: { autoplay: boolean; onState?: (playing: boolean) => void },
): StageController {
  const ctx = canvas?.getContext("2d") ?? null;
  const glowCanvas = canvas ? document.createElement("canvas") : null;
  const gctx = glowCanvas?.getContext("2d") ?? null;
  const snake = scene.snake ? new Snake(scene.snake.look) : null;
  const colors: SnakeColors = {
    core: cssVar(stage, "--agent-core", "#8E74FF"),
    glow: cssVar(stage, "--agent-core", "#8E74FF"),
    pupil: cssVar(stage, "--on-agent", "#0B0B0C"),
    tongue: cssVar(stage, "--note-fill", "#FF5F45"),
    additive: cssVar(stage, "--agent-blend", "lighter") === "lighter",
  };

  let scale = 1;
  let dpr = 1;
  let t = scene.poster;
  let simT = 0; // time the snake trail has been simulated up to
  let playing = false;
  let visible = false;
  let raf = 0;
  let last = 0;
  let destroyed = false;

  const resize = () => {
    const w = frame.clientWidth;
    if (!w) return;
    scale = w / scene.width;
    stage.style.transform = `scale(${scale})`;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas && ctx) {
      const bw = Math.round(scene.width * scale * dpr);
      const bh = Math.round(scene.height * scale * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
        if (glowCanvas) {
          glowCanvas.width = bw;
          glowCanvas.height = bh;
        }
      }
    }
    render();
  };

  const resetSnake = () => {
    if (!snake || !scene.snake) return;
    const init = scene.snake.initial();
    snake.reset(init.trail, init.angle);
    simT = 0;
  };

  /** Advance the trail to time `to` in small steps (exact path even at low frame rates). */
  const simulate = (to: number) => {
    if (!snake || !scene.snake) return;
    if (to < simT) resetSnake();
    const step = 1 / 120;
    while (simT < to) {
      simT = Math.min(to, simT + step);
      snake.push(headAt(scene.snake.choreo, simT));
    }
  };

  const render = () => {
    scene.apply(t);
    if (!ctx || !canvas || !snake || !scene.snake) return;
    simulate(t);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    snake.draw(ctx, gctx, scene.snake.pose(t), colors);
  };

  const loop = (now: number) => {
    raf = 0;
    if (!playing || !visible || destroyed) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    let next = t + dt;
    if (next >= scene.duration) {
      next -= scene.duration;
      resetSnake();
    }
    t = next;
    render();
    raf = requestAnimationFrame(loop);
  };

  const kick = () => {
    if (!raf && playing && visible && !destroyed) {
      last = 0;
      raf = requestAnimationFrame(loop);
    }
  };

  const ro = new ResizeObserver(resize);
  ro.observe(frame);
  const io = new IntersectionObserver(
    (entries) => {
      visible = entries.some((e) => e.isIntersecting);
      kick();
    },
    { rootMargin: "80px" },
  );
  io.observe(frame);

  resetSnake();
  resize();

  const ctl: StageController = {
    play() {
      if (playing) return;
      playing = true;
      opts.onState?.(true);
      kick();
    },
    pause() {
      if (!playing) return;
      playing = false;
      opts.onState?.(false);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    isPlaying: () => playing,
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    },
  };
  if (opts.autoplay) {
    t = 0;
    resetSnake();
    ctl.play();
  } else {
    opts.onState?.(false);
  }
  return ctl;
}

// ── tiny DOM writer that skips unchanged values ──────────────────────────────

const cache = new WeakMap<object, Map<string, string>>();

/** Set a style property (or a CSS custom property) only when it changed. */
export function css(el: HTMLElement | SVGElement | null | undefined, prop: string, value: string) {
  if (!el) return;
  let m = cache.get(el);
  if (!m) cache.set(el, (m = new Map()));
  if (m.get(prop) === value) return;
  m.set(prop, value);
  if (prop.startsWith("--")) el.style.setProperty(prop, value);
  else (el.style as unknown as Record<string, string>)[prop] = value;
}

/** Set textContent only when it changed. */
export function text(el: Element | null | undefined, value: string) {
  if (!el) return;
  let m = cache.get(el);
  if (!m) cache.set(el, (m = new Map()));
  if (m.get("#text") === value) return;
  m.set("#text", value);
  el.textContent = value;
}

/** Toggle a data attribute only when it changed. */
export function attr(el: Element | null | undefined, name: string, value: string | null) {
  if (!el) return;
  let m = cache.get(el);
  if (!m) cache.set(el, (m = new Map()));
  const v = value ?? "\u0000";
  if (m.get(`@${name}`) === v) return;
  m.set(`@${name}`, v);
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

export function prefersReducedMotion(): boolean {
  const forced = document.documentElement.dataset.motion;
  if (forced === "reduce") return true;
  if (forced === "full") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
