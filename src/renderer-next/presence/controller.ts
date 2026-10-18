// Choreography engine (DESIGN §6.5): queue and pacing, target resolution, the verbs of §6.3, the
// nest (uncoil / coil), forks, the speech label, the announcer and the single rAF frame loop.
//
// Contract: every edit is already applied when its event arrives. dispatch() never waits; it only
// "holds" the before-picture (a static ghost at the old rect, or a CSS rule that keeps a new clip
// clipped) until the snake gets there, and the queue fast-forwards when it falls 1.5 s behind.
import { getLang, subscribeLang, fmt } from "../i18n";
import type { Lang } from "../prefs";
import { isReducedMotion } from "../theme";
import { playUiSound, soundForVerb } from "../sounds";
import { blinkMark, markPointsInClient } from "../brand/useCoil";
import type { IconName } from "../icons";
import { realClock } from "./clock";
import { HEAD_GLYPHS, glyphSvg } from "./glyph";
import { Holds, RectCache, cloneVisual, islandOf, keyFor, resolveEl, scrollParent, selectorFor } from "./dom";
import {
  EASE, approach, clamp, cubicAt, cubicAtLength, dist, inflate, insideRect, intersects, lerp, lerpRect, makeCubic, makePath, pathAtLength, rectCentre, rectOf, routeAround,
  sameRect, smoothstep, travelCurve, type Ease, type Path, type Pt,
} from "./math";
import { pm, type PresenceMessageKey } from "./messages";
import { createOverlay, cursorGlyphFor, mixColor, readPalette, setCursorGlyph, withAlpha, type OverlayDom, type Palette } from "./overlay";
import { DEFAULT_SIZE, LEN_LONG, LEN_SHORT, Snake, drawStrand, type Bounds } from "./snake";
import type {
  Presence, PresenceClock, PresenceEvent, PresenceMode, PresenceOptions, PresenceState, PresenceStats, PresenceTarget, PresenceTempo, PresenceVerb, RectLike,
} from "./types";

const ABORT = Symbol("presence-abort");
const TEMPO: Record<PresenceTempo, number> = { calm: 1.4, normal: 1, fast: 0.6 };
const EDIT_VERBS = new Set<PresenceVerb>(["move", "strike", "trim", "ink", "remove", "tune", "import", "undo"]);
const MAX_STRIKES = 12;
const MAX_FORKS_DRAWN = 2;
const LATENCY_FF = 1500;
/** body length while looking: 12 of the 28 points of a short hop */
const LOOK_LEN = Math.round((LEN_SHORT * 12) / 27);
/** body alpha over the footage while looking */
const LOOK_BODY_ALPHA = 0.35;
const HOLD_MAX = 5000;
const AFTERGLOW = 1600;
const DOWN: Pt = { x: 0, y: 1 };
const RIGHT: Pt = { x: 1, y: 0 };

let seq = 0;
const uid = () => `pe${(seq++).toString(36)}`;

class Token {
  aborted = false;
  abort() {
    this.aborted = true;
  }
}

interface Tween {
  start: number;
  dur: number;
  ease: Ease;
  update: (k: number, raw: number) => void;
  resolve: () => void;
  reject: (e: unknown) => void;
  token: Token | null;
  moves: boolean;
}

interface QItem {
  ev: PresenceEvent;
  /** consecutive strikes merged into one hopping chain */
  chain?: PresenceEvent[];
  /** apply without choreography (fast-forward, user busy, parked) */
  instant?: boolean;
  /** cuts represented but not in `chain` (fast-forward: «×7») */
  extra?: number;
  /** strikes drawn at most (12; 3 when fast-forwarding) */
  limit?: number;
  internal?: boolean;
}

class Ghost {
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  sx = 1;
  sy = 1;
  o = 1;
  lift = 0;
  gray = 0;
  /** corner radius in final (unscaled) px, compensated for the scale so corners stay crisp */
  radius: number | null = null;
  private baseShadow: string;
  private last = "";

  constructor(layer: HTMLElement, source: Element | null, rect: RectLike) {
    let el: HTMLElement;
    if (source && source.isConnected) el = cloneVisual(source);
    else if (source) {
      el = source.cloneNode(true) as HTMLElement;
      for (const a of ["id", "data-clip-id", "data-media-id", "data-gaze-frame", "data-job-id", "tabindex", "role"]) el.removeAttribute(a);
      el.querySelectorAll("[data-clip-id],[data-media-id]").forEach((n) => {
        n.removeAttribute("data-clip-id");
        n.removeAttribute("data-media-id");
      });
      el.setAttribute("aria-hidden", "true");
      if (!el.className) el.dataset.fallback = "";
    } else {
      el = document.createElement("div");
      el.dataset.fallback = "";
    }
    el.classList.add("gp-ghost");
    const s = el.style;
    for (const p of ["position", "left", "top", "right", "bottom", "inset", "margin-top", "margin-left", "margin-right", "margin-bottom", "translate", "rotate", "scale"]) s.removeProperty(p);
    s.width = `${rect.width}px`;
    s.height = `${rect.height}px`;
    s.boxSizing = "border-box";
    s.transformOrigin = "0 0";
    this.baseShadow = s.boxShadow;
    this.el = el;
    this.x = rect.left;
    this.y = rect.top;
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    layer.appendChild(el);
    this.apply();
  }

  setRect(r: RectLike): void {
    this.x = r.left;
    this.y = r.top;
    this.sx = r.width / this.w;
    this.sy = r.height / this.h;
  }

  rect(): RectLike {
    return { left: this.x, top: this.y, width: this.w * this.sx, height: this.h * this.sy };
  }

  apply(): void {
    const key = `${this.x.toFixed(2)}|${this.y.toFixed(2)}|${this.sx.toFixed(4)}|${this.sy.toFixed(4)}|${this.o.toFixed(3)}|${this.lift.toFixed(3)}|${this.gray.toFixed(3)}|${this.radius}`;
    if (key === this.last) return;
    this.last = key;
    const s = this.el.style;
    s.transform = `translate3d(${this.x}px, ${this.y - this.lift * 2}px, 0) scale(${this.sx}, ${this.sy})`;
    s.opacity = String(this.o);
    s.boxShadow = this.lift > 0.02 ? "var(--e-2)" : this.baseShadow;
    s.filter = this.gray > 0.01 ? `grayscale(${this.gray.toFixed(3)}) contrast(${(1 + 0.1 * this.gray).toFixed(3)})` : "none";
    if (this.radius !== null) s.borderRadius = `${(this.radius / Math.max(0.01, Math.min(this.sx, this.sy))).toFixed(2)}px`;
  }

  remove(): void {
    this.el.remove();
  }
}

interface Ring {
  el: Element | null;
  rect: RectLike;
  radius: number;
  start: number;
  dur: number;
  clip: RectLike | null;
  island: Element | null;
}
interface CutLine {
  x: number;
  y0: number;
  y1: number;
  start: number;
  draw: number;
  clip: RectLike | null;
}
interface Brackets {
  el: Element | null;
  rect: RectLike;
  start: number;
  dur: number;
  spring: boolean;
  out: number | null;
}
interface Scan {
  rect: RectLike;
  start: number;
  dur: number;
}
interface Tick {
  x: number;
  y0: number;
  y1: number;
  start: number;
}
interface Slit {
  key: string;
  el: Element | null;
  rect: RectLike;
  progress: number | null;
  start: number;
  out: number | null;
  clip: RectLike | null;
}
interface Fork {
  id: string;
  ev: PresenceEvent;
  headId?: string;
  el: Element | null;
  b: Pt;
  a: Pt;
  grow: number;
  state: "queued" | "grow" | "live" | "retract" | "gone";
  t0: number;
  progress?: number;
  tip: HTMLDivElement | null;
  endEv: PresenceEvent | null;
  phase: number;
  order: number;
  tipShown: boolean;
  /** 0 = whole strand from the body; → 0.8 = a short tether above the placeholder (snake is home) */
  tether: number;
}

class BoundsAcc {
  x0 = Infinity;
  y0 = Infinity;
  x1 = -Infinity;
  y1 = -Infinity;
  reset(): this {
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
    return this;
  }
  add(x0: number, y0: number, x1: number, y1: number) {
    if (x0 < this.x0) this.x0 = x0;
    if (y0 < this.y0) this.y0 = y0;
    if (x1 > this.x1) this.x1 = x1;
    if (y1 > this.y1) this.y1 = y1;
  }
  addRect(r: RectLike, m = 0) {
    this.add(r.left - m, r.top - m, r.left + r.width + m, r.top + r.height + m);
  }
  get empty() {
    return this.x1 < this.x0;
  }
}

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

function isAbort(e: unknown): boolean {
  return e === ABORT;
}

/** The polyline point at a fraction of its length. */
function along(pts: readonly Pt[], f: number, out: Pt): Pt {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let target = clamp(f, 0, 1) * total;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (target <= d || i === pts.length - 1) {
      const u = d > 0 ? clamp(target / d, 0, 1) : 0;
      out.x = lerp(pts[i - 1].x, pts[i].x, u);
      out.y = lerp(pts[i - 1].y, pts[i].y, u);
      return out;
    }
    target -= d;
  }
  out.x = pts[pts.length - 1].x;
  out.y = pts[pts.length - 1].y;
  return out;
}

function polyLength(pts: readonly Pt[]): number {
  let t = 0;
  for (let i = 1; i < pts.length; i++) t += dist(pts[i - 1], pts[i]);
  return t;
}

function splitCubic(a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): [Pt, Pt, Pt, Pt] {
  const L = (p: Pt, q: Pt) => ({ x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t) });
  const q1 = L(a, c1), m = L(c1, c2), r2 = L(c2, b);
  const q2 = L(q1, m), r1 = L(m, r2);
  return [a, q1, q2, L(q2, r1)];
}

export function createPresence(root: HTMLElement, opts: PresenceOptions = {}): Presence {
  return new Controller(root, opts).api;
}

class Controller {
  readonly api: Presence;
  private root: HTMLElement;
  private opts: PresenceOptions;
  private clock: PresenceClock;
  private dom: OverlayDom;
  private pal: Palette;
  private snake = new Snake();
  private mode: PresenceMode;
  private modeExplicit: boolean;
  private tempo: PresenceTempo;
  private follow: boolean;
  private holds = new Holds();
  private cache = new RectCache();
  private queue: QItem[] = [];
  private current: { item: QItem; token: Token; keys: Set<string> } | null = null;
  private pumping = false;
  private tweens = new Set<Tween>();
  private ghosts = new Set<Ghost>();
  private holdGhosts = new Map<string, Ghost>();
  private holdKeys = new Map<string, string[]>();
  private rings: Ring[] = [];
  private cuts: CutLine[] = [];
  private brackets: Brackets | null = null;
  private scans: Scan[] = [];
  private ticks: Tick[] = [];
  private slits: Slit[] = [];
  private forks = new Map<string, Fork>();
  private forkOrder = 0;
  private phase: "nest" | "out" | "coiling" = "nest";
  private edits = 0;
  private doneUntil = 0;
  private lastActivity = -1e9;
  private waiting = false;
  private speedK = 1;
  private flash = 0;
  private label = { text: "", until: 0, alpha: 0, x: 0, y: 0, w: 0, h: 0, side: -1, placed: false, click: null as PresenceTarget | null, step: -1, shown: false };
  private restPos: Pt = { x: 0, y: 0 };
  private avoid: Pt = { x: 0, y: 0 };
  private pointer: Pt = { x: -1e4, y: -1e4 };
  private raf = 0;
  private lastNow = 0;
  private now = 0;
  private layoutDirty = true;
  private vw = 0;
  private vh = 0;
  private dpr = 1;
  private prevDirty: Bounds | null = null;
  /** per-frame scratch, reused (the frame loop allocates as little as it can: GC pauses land in the draw) */
  private drawAcc = new BoundsAcc();
  private dirtyBox: Bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private forkList: Fork[] = [];
  private obscured = false;
  private parked = false;
  private userBusyUntil = 0;
  private busyIsland: Element | null = null;
  private drivingEl: HTMLElement | null = null;
  private avoidRects: RectLike[] = [];
  /** updateLabel scratch (reused every frame): candidate anchors, their clamped positions, boxes */
  private labelRaw: Pt[] = [];
  private labelCands: Pt[] = [];
  private labelBox: RectLike = { left: 0, top: 0, width: 0, height: 0 };
  private labelHead: RectLike = { left: 0, top: 0, width: 20, height: 20 };
  /** every clip near the head: the label never sits on a clip's name band or thumbnail (§6.2) */
  private clipRects: RectLike[] = [];
  /** the ruler band above the lanes: the preferred anchor while working on the timeline */
  private rulerRect: RectLike | null = null;
  private avoidAt = -1e9;
  /** look: the body (not the head) fades over the viewer frame so the footage stays the brightest thing */
  private lookFade: { rect: RectLike; k: number; target: number } | null = null;
  /** dark-room palette for the part of the snake over the stage (cached: no allocation per frame) */
  private stagePal: Palette | null = null;
  private stagePalFor: Palette | null = null;
  private extentBox: Bounds = { x0: 0, y0: 0, x1: 0, y1: 0 };
  /** ms since the previous frame, for draw-time easing */
  private drawDt = 16;
  /** the element being edited: the speech label never covers it */
  private focusRect: RectLike | null = null;
  /** the viewer stage ([data-stage]): dark room in both themes — the snake switches palette over it */
  private stageRect: RectLike | null = null;
  private announceQ: string[] = [];
  private lastAnnounce = -1e9;
  private announceTimer = 0;
  private cleanup: (() => void)[] = [];
  private destroyed = false;
  private lastStateKey = "";
  private stat = { drawMs: 0, frameMs: 0, drawMax: 0, drawMaxWin: 0, winStart: 0, frames: 0, over: 0 };
  private cursorShown = false;
  private nestCache: { pts: Pt[]; len: number; at: number } | null = null;
  private lastVerb: PresenceVerb | undefined;
  /** a run of work: opens on the first event, closes when Claude goes idle («Готово · N правок») */
  private sessionOpen = false;
  private planStep: { index: number; total: number } | undefined;

  constructor(root: HTMLElement, opts: PresenceOptions) {
    this.root = root;
    this.opts = opts;
    this.clock = opts.clock ?? realClock;
    this.modeExplicit = !!opts.mode;
    this.mode = opts.mode ?? (this.reduced() ? "highlights" : "snake");
    this.tempo = opts.tempo ?? "normal";
    this.follow = opts.follow ?? true;
    this.dom = createOverlay(opts.container ?? document.body);
    this.dom.wrap.dataset.mode = this.mode;
    this.snake.size = DEFAULT_SIZE * (opts.size ?? 1);
    this.pal = readPalette(this.dom.probe);
    this.now = this.lastNow = this.clock.now();
    this.resize();
    this.listen();
    this.scheduleWarmUp();
    const api: Presence = {
      dispatch: (e) => this.dispatch(e),
      setMode: (m) => this.setMode(m, true),
      getMode: () => this.mode,
      setTempo: (t) => {
        this.tempo = t;
      },
      setFollow: (on) => {
        this.follow = on;
      },
      snapshot: () => this.cache.snapshot(this.root),
      point: (target, label) => this.dispatch({ verb: "travel", target, label, edit: false }),
      park: (on = true) => this.setParked(on),
      clear: () => this.clear(),
      getState: () => this.state(),
      stats: () => this.stats(),
      // one frame now, in place of the pending one: frame() asks for the next on its own, so a tick that left
      // the pending request alive would start a second loop (and every stepped frame of a capture another)
      tick: () => {
        if (this.raf) cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.frame();
      },
      destroy: () => this.destroy(),
    };
    this.api = api;
    this.cache.snapshot(root);
    this.warmUp();
  }

  /** One invisible draw at creation, so the first real frame does not pay for JIT and canvas setup (§6.6). */
  private warmUp(): void {
    try {
      const ctx = this.dom.ctx;
      const s = this.snake;
      const a = s.alpha;
      s.collapseTo(-200, -200, 0);
      s.alpha = 0.01;
      ctx.save();
      ctx.globalAlpha = 0;
      s.draw(ctx, this.pal, null);
      s.draw(ctx, this.stagePalette(), null, "body");
      s.draw(ctx, this.pal, null, "head");
      ctx.restore();
      ctx.clearRect(0, 0, 1, 1);
      s.alpha = a;
    } catch {
      /* a context that is not ready yet: the first frame warms up instead */
    }
  }

  // ── environment ─────────────────────────────────────────────────────────────────────────

  private lang(): Lang {
    const l = this.opts.lang;
    return typeof l === "function" ? l() : l ?? getLang();
  }

  private tr(key: PresenceMessageKey, params?: Record<string, string | number>): string {
    return (pm.translate as (l: Lang, k: string, p?: Record<string, string | number>) => string)(this.lang(), key, params);
  }

  /** The preset the person chose wins over the system (note 27 §1.3, §5.1): theme.ts isReducedMotion. */
  private reduced(): boolean {
    return isReducedMotion();
  }

  /**
   * «Студийный» has no caption at the snake's head (note 27 §1.3, 0.1 №7). A label that is a control
   * (the offscreen hint «→ 1:23» that scrolls to Claude's action) still shows: it is not a caption.
   */
  private captionsOff(): boolean {
    return document.documentElement.dataset.motion === "studio";
  }

  private animating(): boolean {
    return (this.mode === "snake" || this.mode === "cursor") && !this.parked && !this.obscured;
  }

  private dur(ms: number): number {
    return ms * TEMPO[this.tempo] * this.speedK;
  }

  private listen(): void {
    const onResize = () => {
      this.resize();
      this.layoutDirty = true;
      this.nestCache = null;
      this.ensureLoop();
    };
    const onScroll = () => {
      this.layoutDirty = true;
      this.nestCache = null;
      this.ensureLoop();
    };
    const onMove = (e: PointerEvent) => {
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      if (this.phase === "out") this.ensureLoop();
    };
    const onDown = (e: PointerEvent) => this.userInterfere(e.target as Element | null);
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) this.userInterfere(t);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    this.root.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    this.root.addEventListener("focusin", onFocus);
    const mo = new MutationObserver(() => {
      this.pal = readPalette(this.dom.probe);
      if (!this.modeExplicit) {
        const m = this.reduced() ? "highlights" : "snake";
        if (m !== this.mode) this.setMode(m, false);
      }
      this.ensureLoop();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-contrast", "data-motion", "data-transparency"] });
    // a new layout or the stage mode moves every island: the gesture in flight aims at where things were
    const sceneMo = new MutationObserver(() => this.sceneChanged());
    sceneMo.observe(this.root, { attributes: true, subtree: true, attributeFilter: ["data-layout", "data-stage-mode"] });
    let modalMo: MutationObserver | null = null;
    let watchMo: MutationObserver | null = null;
    let modalRaf = 0;
    let onModalFocus: ((e: FocusEvent) => void) | null = null;
    if (this.opts.watchModals !== false) {
      // open = an aria-modal (or <dialog> shown modally) that is not in its closing animation
      const modalOpen = (): Element | null => {
        for (const el of document.querySelectorAll('[aria-modal="true"], dialog[open]')) {
          if (el.tagName === "DIALOG" && !(el as HTMLDialogElement).matches(":modal")) continue;
          if (el.closest('[data-state="closed"]') || el.closest("[hidden], [inert]")) continue;
          return el;
        }
        return null;
      };
      const schedule = () => {
        if (!modalRaf) modalRaf = requestAnimationFrame(check);
      };
      const check = () => {
        modalRaf = 0;
        const el = modalOpen();
        const open = !!el;
        // while one is open, watch just it (and its parent) for closing: never the whole app,
        // whose mutations during playback would cost a check every frame
        watchMo?.disconnect();
        watchMo = null;
        if (el) {
          watchMo = new MutationObserver(schedule);
          const attrs = { attributes: true, attributeFilter: ["aria-modal", "data-state", "open", "hidden", "inert"] };
          watchMo.observe(el, attrs);
          if (el.parentElement) watchMo.observe(el.parentElement, { childList: true, ...attrs });
        }
        if (open !== this.obscured) {
          this.obscured = open;
          if (open) this.sendHome(true);
        }
      };
      // portalled dialogs land in <body> (its child list). A dialog rendered inside the app is
      // found when it takes focus (an aria-modal dialog moves focus into itself when it opens).
      modalMo = new MutationObserver(schedule);
      modalMo.observe(document.body, { childList: true });
      onModalFocus = (e: FocusEvent) => {
        const t = e.target;
        if (!this.obscured && t instanceof Element && t.closest('[aria-modal="true"], dialog[open]')) schedule();
      };
      document.addEventListener("focusin", onModalFocus, true);
      schedule();
    }
    const unLang = subscribeLang(() => {
      if (this.label.text) this.label.until = Math.min(this.label.until, this.now + 200);
    });
    this.cleanup.push(() => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointermove", onMove);
      this.root.removeEventListener("pointerdown", onDown, { capture: true });
      this.root.removeEventListener("focusin", onFocus);
      mo.disconnect();
      sceneMo.disconnect();
      modalMo?.disconnect();
      watchMo?.disconnect();
      if (onModalFocus) document.removeEventListener("focusin", onModalFocus, true);
      cancelAnimationFrame(modalRaf);
      unLang();
    });
    this.dom.label.addEventListener("click", () => {
      const t = this.label.click;
      if (!t) return;
      if (this.opts.onOffscreenClick) this.opts.onOffscreenClick(t);
      else resolveEl(this.root, t)?.scrollIntoView({ block: "nearest", inline: "center", behavior: this.reduced() ? "auto" : "smooth" });
    });
  }

  private resize(): void {
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = this.dom.canvas;
    c.width = Math.round(this.vw * this.dpr);
    c.height = Math.round(this.vh * this.dpr);
    this.dom.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.prevDirty = null;
  }

  /** The user grabbed the island Claude is driving: park at its corner, skip clip animations there. */
  private userInterfere(t: Element | null): void {
    if (!t || !this.drivingEl || !this.drivingEl.contains(t)) return;
    this.userBusyUntil = this.clock.now() + 1500;
    this.busyIsland = this.drivingEl;
    if (this.current && !this.current.item.internal) this.current.token.abort();
    const r = this.drivingEl.getBoundingClientRect();
    if (this.phase === "out" && this.animating()) {
      this.moveHead(r.right - 22, r.top + 18);
      this.snake.restHeading = Math.PI * 0.75;
    }
  }

  // ── public: mode, park, clear ───────────────────────────────────────────────────────────

  private setMode(m: PresenceMode, explicit: boolean): void {
    if (explicit) this.modeExplicit = true;
    if (m === this.mode) return;
    const wasAnimating = this.animating();
    this.mode = m;
    this.dom.wrap.dataset.mode = m;
    if (wasAnimating && !this.animating()) this.sendHome(true);
    if (this.current) this.current.token.abort();
    this.emitState();
    this.ensureLoop();
  }

  /**
   * The layout or the stage mode changed: stop the gesture in flight (its target moved), drop the holds
   * that hide clips until a gesture shows them, and measure again. The queue goes on from the new places.
   */
  private sceneChanged(): void {
    this.layoutDirty = true;
    this.nestCache = null;
    const cur = this.current;
    if (cur && !cur.item.internal) {
      cur.token.abort();
      for (const e of cur.item.chain ?? [cur.item.ev]) this.releaseHolds(e);
    }
    for (const q of this.queue) for (const e of q.chain ?? [q.ev]) this.releaseHolds(e);
    this.ensureLoop();
  }

  private setParked(on: boolean): void {
    this.parked = on;
    if (on) this.sendHome(true);
    this.ensureLoop();
  }

  /** Immediately back to the nest (modal, mode change): 120 ms fade, no travel. */
  private sendHome(abort: boolean): void {
    if (abort && this.current) this.current.token.abort();
    if (this.phase === "nest") return;
    const s = this.snake;
    const from = s.alpha;
    void this.tween(this.reduced() ? 0 : 120, EASE.linear, (k) => {
      s.alpha = from * (1 - k);
      this.cursorAlpha(1 - k);
    }, null).then(() => {
      if (this.phase !== "nest") this.settleInNest(false);
    });
  }

  private clear(): void {
    if (this.current) this.current.token.abort();
    for (const q of this.queue) this.releaseHolds(q.ev);
    this.queue = [];
    this.holds.clear();
    for (const g of this.holdGhosts.values()) g.remove();
    this.holdGhosts.clear();
    this.emitState();
  }

  /**
   * The first frame of each drawing path pays for compiling it (the snake, the strand): measured
   * 0.5–2.2 ms on the first strike against ~0.1–0.3 ms after. Draw both once into a throwaway
   * 16 px canvas while the app is idle, so the first real frame stays inside the 0.6 ms budget.
   */
  private scheduleWarmUp(): void {
    const run = () => {
      if (this.destroyed || this.phase !== "nest") return;
      try {
        const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(16, 16) : document.createElement("canvas");
        const ctx = c.getContext("2d") as unknown as CanvasRenderingContext2D | null;
        if (!ctx) return;
        const s = this.snake;
        const alpha = s.alpha;
        s.alpha = 1;
        for (const pal of this.pal.dark ? [this.pal] : [this.pal, this.stagePalette()]) {
          s.prepareFrame(pal.highContrast);
          s.draw(ctx, pal, null, "all", true);
          s.draw(ctx, pal, null, "head", true);
          drawStrand(ctx, pal, { x: 0, y: 0 }, { x: 4, y: 2 }, { x: 8, y: 6 }, { x: 12, y: 12 }, 1, 0.5, false);
        }
        s.alpha = alpha;
        s.bounds.x0 = s.bounds.y0 = s.bounds.x1 = s.bounds.y1 = 0;
      } catch {
        /* warm-up is best effort */
      }
    };
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(run, { timeout: 3000 });
    else window.setTimeout(run, 800);
  }

  private destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    for (const tw of this.tweens) tw.reject(ABORT);
    this.tweens.clear();
    this.holds.clear();
    this.holds.destroy();
    for (const g of this.ghosts) g.remove();
    for (const g of this.holdGhosts.values()) g.remove();
    for (const f of this.forks.values()) f.tip?.remove();
    this.setDriving(null);
    const nest = this.nestEl();
    if (nest) {
      nest.removeAttribute("data-presence-active");
      this.setMarkCoil(nest, 0);
    }
    if (this.announceTimer) clearTimeout(this.announceTimer);
    this.cleanup.forEach((f) => f());
    this.dom.wrap.remove();
    this.dom.announcer.remove();
  }

  // ── dispatch, holds, queue ──────────────────────────────────────────────────────────────

  private keysOf(ev: PresenceEvent): Set<string> {
    const s = new Set<string>();
    const add = (t?: PresenceTarget) => {
      const k = t && keyFor(t);
      if (k) s.add(k);
    };
    add(ev.target);
    ev.targets?.forEach(add);
    ev.clipIds?.forEach((id) => s.add(`clip:${id}`));
    return s;
  }

  private dispatch(input: PresenceEvent | readonly PresenceEvent[]): void {
    if (this.destroyed) return;
    const list = Array.isArray(input) ? (input as readonly PresenceEvent[]) : [input as PresenceEvent];
    const now = this.clock.now();
    let queued = false;
    for (const raw of list) {
      const ev: PresenceEvent = { ...raw, id: raw.id ?? uid(), at: raw.at ?? now };
      // lifecycle updates never wait in the queue
      if (ev.verb === "fork" && ev.phase && ev.phase !== "start") {
        this.forkLifecycle(ev);
        continue;
      }
      if ((ev.verb === "listen" || ev.verb === "read") && (ev.phase === "progress" || ev.phase === "end" || ev.phase === "fail")) {
        this.slitLifecycle(ev);
        continue;
      }
      // a new event for a clip that is animating cancels that animation at its current value
      if (this.current) {
        const keys = this.keysOf(ev);
        const cur = this.current;
        if (cur.item.internal || cur.item.ev.verb === "wait" || cur.item.ev.verb === "listen" || cur.item.ev.verb === "read" || [...keys].some((k) => cur.keys.has(k))) cur.token.abort();
      }
      if (this.waiting) this.waiting = false;
      if (!this.sessionOpen) {
        this.sessionOpen = true;
        this.edits = 0;
        this.doneUntil = 0;
      }
      if (this.animating()) this.placeHolds(ev);
      if (ev.verb === "fork") this.registerFork(ev);
      this.queue.push({ ev });
      queued = true;
    }
    if (queued) this.lastActivity = now;
    this.emitState();
    void this.pump();
    this.ensureLoop();
  }

  private hold(ev: PresenceEvent, key: string, selector: string, kind: "hide" | "clip"): void {
    const hk = `${ev.id}:${key}`;
    this.holds.set(hk, selector, kind, this.clock.now() + HOLD_MAX);
    const list = this.holdKeys.get(ev.id!) ?? [];
    list.push(hk);
    this.holdKeys.set(ev.id!, list);
  }

  private holdGhost(ev: PresenceEvent, key: string, source: Element | null, rect: RectLike): void {
    const hk = `${ev.id}:${key}`;
    const g = new Ghost(this.dom.ghosts, source, rect);
    this.holdGhosts.set(hk, g);
    const list = this.holdKeys.get(ev.id!) ?? [];
    list.push(hk);
    this.holdKeys.set(ev.id!, list);
  }

  private takeGhost(ev: PresenceEvent, key: string): Ghost | null {
    const hk = `${ev.id}:${key}`;
    const g = this.holdGhosts.get(hk);
    if (!g) return null;
    this.holdGhosts.delete(hk);
    this.ghosts.add(g);
    this.dom.ghosts.appendChild(g.el); // the clip being carried is on top of every held picture
    return g;
  }

  private releaseHolds(ev: PresenceEvent): void {
    const list = this.holdKeys.get(ev.id!);
    if (!list) return;
    for (const hk of list) {
      this.holds.release(hk);
      const g = this.holdGhosts.get(hk);
      if (g) {
        g.remove();
        this.holdGhosts.delete(hk);
      }
    }
    this.holdKeys.delete(ev.id!);
  }

  private releaseHold(ev: PresenceEvent, key: string): void {
    const hk = `${ev.id}:${key}`;
    this.holds.release(hk);
    const g = this.holdGhosts.get(hk);
    if (g) {
      g.remove();
      this.holdGhosts.delete(hk);
    }
  }

  private beforeRect(ev: PresenceEvent, t: PresenceTarget, now: RectLike | null, primary: boolean): RectLike | null {
    const k = keyFor(t);
    const id = t.clipId ?? t.mediaId;
    if (id && ev.rects?.[id]?.before) return ev.rects[id].before!;
    if (primary && ev.before) return ev.before;
    return k ? this.cache.before(k, now) : null;
  }

  private afterRect(ev: PresenceEvent, t: PresenceTarget, el: Element | null, primary: boolean): RectLike | null {
    const id = t.clipId ?? t.mediaId;
    if (id && ev.rects?.[id]?.after) return ev.rects[id].after!;
    if (primary && ev.after) return ev.after;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width || r.height ? rectOf(r) : null;
  }

  /** Keep the before-picture until the snake arrives (§6.5.2). */
  private placeHolds(ev: PresenceEvent): void {
    const t = ev.target;
    const sel = t ? selectorFor(t) : null;
    const key = t ? keyFor(t) : null;
    switch (ev.verb) {
      case "move":
      case "trim": {
        if (!t || !sel || !key) return;
        const el = resolveEl(this.root, t);
        const after = this.afterRect(ev, t, el, true);
        const before = this.beforeRect(ev, t, after, true);
        if (el && before && after && !sameRect(before, after)) {
          this.holdGhost(ev, key, el, before);
          this.hold(ev, key, sel, "hide");
        }
        return;
      }
      case "remove": {
        if (t && key) {
          const el = resolveEl(this.root, t);
          const before = ev.before ?? this.cache.last(key);
          const src = el ?? this.cacheEl(key);
          if (before) this.holdGhost(ev, key, src, before);
          if (el && sel) this.hold(ev, key, sel, "hide");
        }
        for (const id of ev.clipIds ?? []) {
          const nt: PresenceTarget = { clipId: id };
          const nk = keyFor(nt)!;
          if (nk === key) continue;
          const el = resolveEl(this.root, nt);
          const after = this.afterRect(ev, nt, el, false);
          const before = this.beforeRect(ev, nt, after, false);
          if (el && before && after && !sameRect(before, after)) {
            this.holdGhost(ev, nk, el, before);
            this.hold(ev, nk, selectorFor(nt)!, "hide");
          }
        }
        return;
      }
      case "ink":
        if (t && sel && key) this.hold(ev, key, sel, "clip");
        return;
      case "import":
        if (t && sel && key) this.hold(ev, key, sel, "hide");
        return;
      case "look":
        for (const f of ev.frames ?? []) {
          const s = selectorFor(f), k = keyFor(f);
          if (s && k) this.hold(ev, k, s, "hide");
        }
        return;
      case "undo": {
        const u = ev.undoes;
        if (u) this.placeHolds({ ...this.reverse(u), id: ev.id });
        return;
      }
      default:
        return;
    }
  }

  private cacheEl(key: string): Element | null {
    return this.cache.element(key);
  }

  private trackOf(ev: PresenceEvent): string | null {
    if (ev.target?.trackId) return ev.target.trackId;
    const el = resolveEl(this.root, ev.target);
    return (el?.closest("[data-track-id]") as HTMLElement | null)?.dataset.trackId ?? null;
  }

  /** Next gesture: merges strike chains; collapses the backlog when it falls 1.5 s behind (§6.5.3). */
  private take(): QItem[] {
    const first = this.queue.shift();
    if (!first) return [];
    const now = this.clock.now();
    const latency = now - (first.ev.at ?? now);
    if (latency > LATENCY_FF && this.queue.length) {
      const backlog = [first, ...this.queue.splice(0)];
      const out: QItem[] = [];
      const lastOf = new Map<PresenceVerb, number>();
      backlog.forEach((q, i) => lastOf.set(q.ev.verb, i));
      const strikes = backlog.filter((q) => q.ev.verb === "strike" && !q.instant);
      let strikeEmitted = false;
      backlog.forEach((q, i) => {
        const v = q.ev.verb;
        if (q.internal && v === "done") return;
        if (v === "strike") {
          if (strikeEmitted) return;
          strikeEmitted = true;
          const all = strikes.flatMap((s) => s.chain ?? [s.ev]);
          const total = all.reduce((n, e) => n + this.cutCount(e), 0);
          const chain = all.slice(0, 3);
          const inChain = chain.reduce((n, e) => n + this.cutCount(e), 0);
          out.push({ ev: all[0], chain, extra: Math.max(0, total - inChain), limit: 3 });
          return;
        }
        if (v === "fork" || v === "wait" || v === "export" || v === "flinch") {
          out.push(q);
          return;
        }
        out.push(lastOf.get(v) === i ? q : { ...q, instant: true });
      });
      // §6.5.3: never more than ~1.5 s behind. Of the collapsed backlog only the last two gestures still
      // travel; everything before lands at once, and its holds go now (the new clips show where they are).
      let travel = 0;
      for (let k = out.length - 1; k >= 0; k--) {
        const q = out[k];
        const v = q.ev.verb;
        if (q.instant || v === "fork" || v === "wait" || v === "export" || v === "flinch") continue;
        if (travel < 2) travel++;
        else out[k] = { ...q, instant: true };
      }
      for (const q of out) if (q.instant) for (const e of q.chain ?? [q.ev]) this.releaseHolds(e);
      return out;
    }
    if (first.ev.verb === "strike" && !first.chain) {
      const track = this.trackOf(first.ev);
      const chain = [first.ev];
      while (this.queue.length && this.queue[0].ev.verb === "strike" && this.trackOf(this.queue[0].ev) === track) chain.push(this.queue.shift()!.ev);
      return [{ ev: first.ev, chain, limit: MAX_STRIKES }];
    }
    return [first];
  }

  private totalCuts(item: QItem): number {
    return (item.chain ?? [item.ev]).reduce((n, e) => n + this.cutCount(e), 0) + (item.extra ?? 0);
  }

  private cutCount(e: PresenceEvent): number {
    return Math.max(1, e.count ?? 0, e.cuts?.length ?? 0, e.times?.length ?? 0, e.targets?.length ?? 0);
  }

  private async pump(): Promise<void> {
    if (this.pumping || !this.queue.length) return;
    this.pumping = true;
    try {
      while (this.queue.length && !this.destroyed) {
        const batch = this.take();
        for (const item of batch) {
          if (this.destroyed) break;
          await this.perform(item);
        }
      }
    } finally {
      this.pumping = false;
    }
    this.emitState();
    this.ensureLoop();
  }

  private async perform(item: QItem): Promise<void> {
    const ev = item.ev;
    const token = new Token();
    const keys = this.keysOf(ev);
    (item.chain ?? []).forEach((e) => this.keysOf(e).forEach((k) => keys.add(k)));
    this.current = { item, token, keys };
    this.lastVerb = ev.verb;
    if (ev.planStep) this.planStep = ev.planStep;
    this.emitState();
    const busy = this.clock.now() < this.userBusyUntil && this.busyIsland && this.inIsland(ev, this.busyIsland);
    try {
      if (item.instant || busy || !this.animating() || this.mode === "off") {
        this.instant(item);
      } else {
        if (ev.verb !== "done") await this.ensureOut(token);
        this.speakFor(item);
        this.emitState();
        if (this.mode === "cursor") setCursorGlyph(this.dom, cursorGlyphFor(ev.verb));
        // the verb's sound, only when the moment is really played and went well (27 §3.5: an error has no
        // sound); off in this build until ВЗ.20 and off by default after it (sounds.ts gates it)
        const sound = ev.ok !== false && this.mode === "snake" && !(this.clock as { virtual?: boolean }).virtual ? soundForVerb(ev.verb) : null;
        if (sound) playUiSound(sound);
        await this.run(item, token);
        if (ev.ok === false && ev.verb !== "flinch") await this.vFlinch(ev, token);
      }
    } catch (e) {
      if (!isAbort(e)) console.error("[presence]", e);
    } finally {
      for (const e of item.chain ?? [ev]) this.releaseHolds(e);
      this.releaseHolds(ev);
      if (!item.internal) {
        const n = ev.verb === "strike" ? this.totalCuts(item) : ev.count ?? 1;
        if (ev.edit ?? EDIT_VERBS.has(ev.verb)) this.edits += n;
        this.announceFor(item);
      }
      if (this.current?.token === token) this.current = null;
      if (!item.internal) this.lastActivity = this.clock.now();
      this.emitState();
    }
  }

  private inIsland(ev: PresenceEvent, island: Element): boolean {
    const el = resolveEl(this.root, ev.target);
    return !!el && island.contains(el);
  }

  /** Highlights-only (and fast-forward): afterglow on whatever changed, nothing travels. */
  private instant(item: QItem): void {
    const ev = item.ev;
    for (const e of item.chain ?? [ev]) this.releaseHolds(e);
    if (this.mode === "off") return;
    const els: Element[] = [];
    const add = (t?: PresenceTarget) => {
      const el = resolveEl(this.root, t);
      if (el) els.push(el);
    };
    for (const e of item.chain ?? [ev]) {
      add(e.target);
      e.targets?.forEach(add);
      e.clipIds?.forEach((id) => add({ clipId: id }));
      e.frames?.forEach(add);
    }
    els.forEach((el) => this.ring(el));
    const first = els[0];
    if (first) this.setDriving(first, ev.verb);
  }

  private run(item: QItem, token: Token): Promise<void> {
    const ev = item.ev;
    switch (ev.verb) {
      case "travel":
        return this.vTravel(ev, token);
      case "move":
        return this.vMove(ev, token);
      case "strike":
        return this.vStrike(item, token);
      case "trim":
        return this.vTrim(ev, token);
      case "ink":
        return this.vInk(ev, token);
      case "remove":
        return this.vRemove(ev, token);
      case "tune":
        return this.vTune(ev, token);
      case "look":
        return this.vLook(ev, token);
      case "fork":
        return this.vFork(ev, token);
      case "listen":
        return this.vListen(ev, token);
      case "read":
        return this.vRead(ev, token);
      case "wait":
        return this.vWait(ev, token);
      case "import":
        return this.vImport(ev, token);
      case "export":
        return this.vExport(ev, token);
      case "flinch":
        return this.vFlinch(ev, token);
      case "undo":
        return this.vUndo(ev, token);
      case "done":
        return this.goHome(token);
    }
  }

  // ── primitives ──────────────────────────────────────────────────────────────────────────

  private tween(dur: number, ease: Ease, update: (k: number, raw: number) => void, token: Token | null, moves = false): Promise<void> {
    if (token?.aborted) return Promise.reject(ABORT);
    return new Promise<void>((resolve, reject) => {
      if (dur <= 0) {
        update(1, 1);
        resolve();
        return;
      }
      const tw: Tween = { start: this.clock.now(), dur, ease, update, resolve, reject, token, moves };
      this.tweens.add(tw);
      update(ease(0), 0);
      this.ensureLoop();
    });
  }

  private sleep(ms: number, token: Token | null): Promise<void> {
    return this.tween(ms, EASE.linear, () => {}, token);
  }

  private moveHead(x: number, y: number): void {
    this.restPos.x = x;
    this.restPos.y = y;
    this.snake.setHead(x + this.avoid.x, y + this.avoid.y);
  }

  private centre(): Pt {
    return { x: this.vw / 2, y: this.vh / 2 };
  }

  /** §6.3 travel: Bézier arc, clamp(d / 1.4, 180, 480) ms, --ease-in-out; the body follows by physics. */
  private async travel(to: Pt, o: { token: Token; arrive?: Pt | null; carry?: (p: Pt) => void; durScale?: number; len?: number; ease?: Ease } ): Promise<void> {
    const s = this.snake;
    const from = { x: this.restPos.x, y: this.restPos.y };
    const d = dist(from, to);
    if (d < 0.5) {
      o.carry?.(to);
      if (o.arrive) s.restHeading = Math.atan2(o.arrive.y, o.arrive.x);
      return;
    }
    s.targetLen = o.len ?? (d < 160 ? LEN_SHORT : LEN_LONG);
    if (this.reduced()) {
      await this.tween(60, EASE.linear, (k) => {
        s.alpha = 1 - k;
        this.cursorAlpha(1 - k);
      }, o.token);
      const h = o.arrive ? Math.atan2(o.arrive.y, o.arrive.x) : Math.atan2(to.y - from.y, to.x - from.x);
      this.restPos = { ...to };
      s.collapseTo(to.x, to.y, h);
      s.restHeading = h;
      o.carry?.(to);
      await this.tween(60, EASE.linear, (k) => {
        s.alpha = k;
        this.cursorAlpha(k);
      }, o.token);
      return;
    }
    s.restHeading = null;
    const leave = { x: Math.cos(s.heading), y: Math.sin(s.heading) };
    const curve = travelCurve(from, to, this.centre(), leave, o.arrive ?? null);
    const route = this.routeAroundViewer(from, to, curve, leave, o.arrive ?? null);
    const len = route ? route.length : d;
    const ms = this.dur(clamp(len / 1.4, 180, route ? 600 : 480)) * (o.durScale ?? 1);
    const p = { x: 0, y: 0 };
    await this.tween(ms, o.ease ?? EASE.inOut, (k) => {
      if (route) pathAtLength(route, k, p);
      else cubicAtLength(curve, k, p);
      this.moveHead(p.x, p.y);
      o.carry?.(p);
    }, o.token, true);
    if (o.arrive) s.restHeading = Math.atan2(o.arrive.y, o.arrive.x);
  }

  /** The viewer's footage and the gutter ring around its island (null: no viewer in this root). */
  private viewerObstacle(): { frame: RectLike; ring: RectLike } | null {
    const v = this.root.querySelector('[data-region="viewer"]');
    if (!v) return null;
    const f = v.querySelector("[data-frame]") ?? v.querySelector("[data-stage]");
    if (!f) return null;
    const fr = f.getBoundingClientRect();
    if (fr.width < 40 || fr.height < 40) return null;
    const isl = (v.closest("[data-island]") ?? v).getBoundingClientRect();
    return { frame: inflate(rectOf(fr), 2), ring: inflate(rectOf(isl), 3) };
  }

  /**
   * §2.1: the footage stays the brightest thing on screen. When the travel arc would cross the
   * viewer frame, the head takes the island gutters around it instead (the body follows the head).
   */
  private routeAroundViewer(from: Pt, to: Pt, curve: ReturnType<typeof travelCurve>, leave: Pt, arrive: Pt | null): Path | null {
    const ob = this.viewerObstacle();
    if (!ob) return null;
    let hits = insideRect(from, ob.frame) || insideRect(to, ob.frame);
    const q = { x: 0, y: 0 };
    for (let i = 1; i < 20 && !hits; i++) hits = insideRect(cubicAtLength(curve, i / 20, q), ob.frame);
    if (!hits) return null;
    const pts = routeAround(from, to, ob.frame, ob.ring);
    return makePath(pts ?? [from, to], leave, arrive);
  }

  /** Straight head move (strike, nudge, trace). */
  private headTo(to: Pt, ms: number, ease: Ease, token: Token, carry?: (p: Pt) => void): Promise<void> {
    const from = { x: this.restPos.x, y: this.restPos.y };
    const p = { x: 0, y: 0 };
    return this.tween(ms, ease, (k) => {
      p.x = lerp(from.x, to.x, k);
      p.y = lerp(from.y, to.y, k);
      this.moveHead(p.x, p.y);
      carry?.(p);
    }, token, true);
  }

  private cursorAlpha(a: number): void {
    if (this.mode === "cursor") this.dom.cursor.style.opacity = String(a);
  }

  private measure(t: PresenceTarget | undefined): { el: Element | null; rect: RectLike } | null {
    if (!t) return null;
    if (t.rect) return { el: null, rect: t.rect };
    if (t.point) return { el: null, rect: { left: t.point.x, top: t.point.y, width: 0, height: 0 } };
    const el = resolveEl(this.root, t);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { el, rect: rectOf(r) };
  }

  /** Anchor per target kind (§6.5.1): clips top-left + (12, 8), buttons centre, viewer top centre. */
  private anchor(t: PresenceTarget | undefined, r: RectLike): Pt {
    if (t?.region === "viewer") return { x: r.left + r.width / 2, y: r.top + 10 };
    if (t?.clipId || t?.mediaId || t?.trackId || t?.shotId || t?.jobId) return { x: r.left + Math.min(12, r.width * 0.3), y: r.top + Math.min(8, r.height * 0.4) };
    if (t?.field) return { x: r.left + 10, y: r.top + r.height / 2 };
    if (t?.approvalId || t?.noteId) return { x: r.left + 14, y: r.top + 1 };
    return rectCentre(r);
  }

  /** Offscreen targets (§6.3): «Следить» scrolls them in; otherwise stop at the edge with «→ 0:42». */
  private async ensureVisible(el: Element, ev: PresenceEvent, token: Token): Promise<boolean> {
    const sp = scrollParent(el);
    if (!sp) return true;
    const vr = sp.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const inside = r.right > vr.left + 4 && r.left < vr.right - 4 && r.bottom > vr.top + 2 && r.top < vr.bottom - 2;
    if (inside) return true;
    if (this.follow) {
      el.scrollIntoView({ block: "nearest", inline: "center", behavior: this.reduced() ? "auto" : "smooth" });
      await this.sleep(this.reduced() ? 0 : 280, token);
      this.layoutDirty = true;
      return true;
    }
    const right = r.left >= vr.right - 4, left = r.right <= vr.left + 4, below = r.top >= vr.bottom - 2;
    const dir: Pt = right ? RIGHT : left ? { x: -1, y: 0 } : below ? DOWN : { x: 0, y: -1 };
    const p = {
      x: right ? vr.right - 16 : left ? vr.left + 16 : clamp(r.left + r.width / 2, vr.left + 16, vr.right - 16),
      y: below ? vr.bottom - 14 : !right && !left ? vr.top + 14 : clamp(r.top + r.height / 2, vr.top + 14, vr.bottom - 14),
    };
    await this.travel(p, { token, arrive: dir });
    const time = ev.time ?? ev.times?.[0];
    this.showLabel(time !== undefined ? this.tr("label.offscreen", { time: this.fmtTime(time) }) : "→", ev.target ?? null);
    this.ring(el);
    return false;
  }

  private fmtTime(s: number): string {
    return this.opts.formatTime ? this.opts.formatTime(s, this.lang()) : fmt.formatTimeHuman(this.lang(), s);
  }

  /** Afterglow ring (§4.10): 0 0 0 1px --agent-core + soft glow, fading over --dur-afterglow. */
  private ring(target: Element | null, rect?: RectLike): void {
    // a target may name the part that carries its outline (a tile inside a tile + caption wrapper)
    const el = target ? (target.matches("[data-presence-ring]") ? target : target.querySelector("[data-presence-ring]") ?? target) : null;
    const r = rect ?? (el ? rectOf(el.getBoundingClientRect()) : null);
    if (!r || (!r.width && !r.height)) return;
    let radius = 6;
    if (el) {
      const br = parseFloat(getComputedStyle(el).borderTopLeftRadius);
      if (Number.isFinite(br)) radius = br;
    }
    const island = islandOf(el);
    this.rings = this.rings.filter((x) => !(x.el && x.el === el));
    this.rings.push({ el, rect: r, radius, start: this.clock.now(), dur: this.reduced() ? 600 : AFTERGLOW, clip: island ? rectOf(island.getBoundingClientRect()) : null, island });
    this.ensureLoop();
  }

  private setDriving(el: Element | null, verb?: PresenceVerb): void {
    const island = el ? islandOf(el) : null;
    // an island as a whole is not "the thing being edited": the label may still sit inside it
    this.focusRect = el && el !== island ? inflate(rectOf(el.getBoundingClientRect()), 2) : null;
    if (island === this.drivingEl) {
      if (island && verb && island.dataset.driving !== this.drivingText(verb)) {
        island.dataset.driving = this.drivingText(verb);
        this.emitState();
      }
      return;
    }
    if (this.drivingEl) this.drivingEl.removeAttribute("data-driving");
    this.drivingEl = island;
    if (island) island.dataset.driving = this.drivingText(verb ?? "move");
    this.emitState();
  }

  private drivingText(v: PresenceVerb): string {
    switch (v) {
      case "look":
        return this.tr("driving.look");
      case "read":
        return this.tr("driving.read");
      case "listen":
        return this.tr("driving.listen");
      case "import":
        return this.tr("driving.media");
      case "wait":
        return this.tr("driving.wait");
      case "fork":
        return this.tr("driving.create");
      default:
        return this.tr("driving.edit");
    }
  }

  // ── label & announcer ───────────────────────────────────────────────────────────────────

  private nameOf(ev: PresenceEvent): string | undefined {
    return ev.name;
  }

  private headName(id?: string): string {
    if (!id) return this.tr("head.other");
    const custom = this.opts.headNames?.[id];
    if (custom) return custom;
    const k = `head.${id}` as PresenceMessageKey;
    const s = this.tr(k);
    return s === k ? id : s;
  }

  private defaultLabel(item: QItem): string {
    const ev = item.ev;
    const n = this.nameOf(ev);
    const w = (a: PresenceMessageKey, b: PresenceMessageKey) => (n ? this.tr(b, { name: n }) : this.tr(a));
    switch (ev.verb) {
      case "move":
        return w("label.move", "label.moveName");
      case "strike":
        return w("label.strike", "label.strikeName");
      case "trim":
        return w("label.trim", "label.trimName");
      case "ink":
        return w("label.ink", "label.inkName");
      case "remove":
        return w("label.remove", "label.removeName");
      case "tune":
        return w("label.tune", "label.tuneName");
      case "look":
        return this.tr("label.look");
      case "listen":
        return this.tr("label.listen");
      case "read":
        return w("label.read", "label.readName");
      case "wait":
        return this.tr("label.wait");
      case "import":
        return w("label.import", "label.importName");
      case "export":
        return this.tr("label.export");
      case "fork":
        return this.tr("label.fork", { head: this.headName(ev.headId) });
      case "flinch":
        return this.tr("label.flinch");
      case "undo":
        return this.tr("label.undo");
      default:
        return "";
    }
  }

  /** The label shows on the first action of each plan step and lingers 2.4 s (§6.2). */
  private speakFor(item: QItem): void {
    const ev = item.ev;
    if (ev.verb === "done") return;
    let text = ev.label ?? this.defaultLabel(item);
    if (!text) return;
    if (ev.verb === "strike") {
      const total = this.totalCuts(item);
      if (total > (item.limit ?? MAX_STRIKES) || (item.extra ?? 0) > 0) text = this.tr("label.times", { label: text, n: total });
    }
    const step = ev.planStep?.index ?? -1;
    const L = this.label;
    if (text !== L.text || step !== L.step || this.now > L.until) this.showLabel(text, null);
    L.step = step;
    L.until = this.clock.now() + 2400 + 2000;
  }

  private showLabel(text: string, click: PresenceTarget | null): void {
    const L = this.label;
    const changed = text !== L.text;
    L.text = text;
    L.click = click;
    L.until = this.clock.now() + 2400 + (click ? 4000 : 2000);
    if (changed) {
      this.dom.labelText.textContent = text;
      L.w = this.dom.label.offsetWidth || 120;
      L.h = this.dom.label.offsetHeight || 24;
      if (L.alpha < 0.05) L.placed = false;
    }
    this.dom.label.toggleAttribute("data-click", !!click);
    this.refreshAvoid();
    this.ensureLoop();
  }

  private refreshAvoid(): void {
    this.avoidAt = this.clock.now();
    const sel = this.opts.avoidSelector ?? '[data-playhead], [data-selected], .is-selected, [aria-selected="true"][data-clip-id]';
    const out: RectLike[] = [];
    try {
      this.root.querySelectorAll(sel).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width || r.height) out.push(inflate(rectOf(r), 4));
      });
    } catch {
      /* bad selector */
    }
    this.avoidRects = out;
    const clips: RectLike[] = [];
    this.root.querySelectorAll("[data-clip-id], [data-job-id]").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < this.vh && r.right > 0 && r.left < this.vw) clips.push(inflate(rectOf(r), 2));
    });
    this.clipRects = clips;
    const ruler = this.root.querySelector('[data-region="ruler"]');
    const rr = ruler?.getBoundingClientRect();
    this.rulerRect = rr && rr.width > 0 && rr.height > 0 ? rectOf(rr) : null;
  }

  private announceFor(item: QItem): void {
    if (this.opts.announce === false) return;
    const ev = item.ev;
    if (ev.announce) {
      this.announce(ev.announce);
      return;
    }
    const n = ev.name ?? (ev.verb === "import" ? this.tr("name.file") : ev.verb === "read" ? this.tr("name.text") : this.tr("name.clip"));
    let text = "";
    switch (ev.verb) {
      case "move":
        text = this.tr("ann.move", { name: n });
        break;
      case "strike": {
        const total = this.totalCuts(item);
        text = total > 1 ? this.tr("ann.strikeMany", { n: total }) : ev.time !== undefined ? this.tr("ann.strikeAt", { name: n, time: this.fmtTime(ev.time) }) : this.tr("ann.strike", { name: n });
        break;
      }
      case "trim":
        text = this.tr("ann.trim", { name: n });
        break;
      case "ink":
        text = this.tr("ann.ink", { name: n });
        break;
      case "remove":
        text = this.tr("ann.remove", { name: n });
        break;
      case "tune":
        text = this.tr("ann.tune", { name: n });
        break;
      case "look":
        text = this.tr("ann.look");
        break;
      case "listen":
        text = this.tr("ann.listen", { name: n });
        break;
      case "read":
        text = this.tr("ann.read", { name: n });
        break;
      case "wait":
        text = this.tr("ann.wait");
        break;
      case "import":
        text = this.tr("ann.import", { name: n });
        break;
      case "export":
        text = this.tr("ann.export");
        break;
      case "fork":
        text = this.tr("ann.fork", { head: this.headName(ev.headId) });
        break;
      case "flinch":
        text = this.tr("ann.flinch", { name: n });
        break;
      case "undo":
        text = this.tr("ann.undo");
        break;
      default:
        return;
    }
    this.announce(text);
  }

  /** aria-live, throttled to one message per 2 s with a summary of the rest (§6.7). */
  private announce(text: string): void {
    this.announceQ.push(text);
    if (this.announceTimer) return;
    const wait = Math.max(0, this.lastAnnounce + 2000 - performance.now());
    this.announceTimer = window.setTimeout(() => {
      this.announceTimer = 0;
      const q = this.announceQ.splice(0);
      if (!q.length || this.destroyed) return;
      this.dom.announcer.textContent = q.length === 1 ? q[0] : `${q[0]}, ${this.tr("ann.more", { n: q.length - 1 })}`;
      this.lastAnnounce = performance.now();
    }, wait);
  }

  // ── the nest ────────────────────────────────────────────────────────────────────────────

  private nestEl(): SVGSVGElement | null {
    const n = this.opts.nest;
    const el = typeof n === "function" ? n() : n ?? this.root.querySelector("[data-presence-nest]") ?? document.querySelector("[data-presence-nest]");
    if (!el) return null;
    if (el instanceof SVGSVGElement) return el;
    return el.querySelector("svg");
  }

  private nestPoints(): { pts: Pt[]; len: number } {
    const now = this.clock.now();
    if (this.nestCache && now - this.nestCache.at < 500) return this.nestCache;
    const svg = this.nestEl();
    let pts: Pt[];
    if (svg) pts = markPointsInClient(svg, 28);
    else {
      const r = this.root.getBoundingClientRect();
      pts = Array.from({ length: 28 }, (_, i) => ({ x: r.left + 22 - i * 0.6, y: r.top + 22 }));
    }
    const res = { pts, len: Math.max(8, polyLength(pts)), at: now };
    this.nestCache = res;
    return res;
  }

  private nestScale(): number {
    const svg = this.nestEl();
    const size = Number(svg?.dataset.size ?? 18) || 18;
    return clamp(size / 30, 0.45, 1);
  }

  private setMarkCoil(svg: SVGSVGElement, v: number): void {
    const el = svg.querySelector<SVGPathElement>("[data-coil-reveal]");
    if (el) {
      el.getAnimations().forEach((a) => a.cancel());
      el.style.strokeDashoffset = String(-v * 1.08);
    }
    svg.dataset.coil = String(v);
    if (!el) svg.style.opacity = v >= 1 ? "0" : "";
  }

  /** Born on the mark's arc; the head leaves and the body unwinds (§6.2). */
  private async ensureOut(token: Token): Promise<void> {
    const s = this.snake;
    if (this.phase === "out") {
      if (s.alpha < 1) await this.tween(this.reduced() ? 0 : 100, EASE.linear, (k) => {
        s.alpha = Math.max(s.alpha, k);
        this.cursorAlpha(k);
      }, token);
      return;
    }
    if (this.phase === "coiling") {
      this.phase = "out";
      const svg = this.nestEl();
      if (svg) this.setMarkCoil(svg, 1);
      s.frozen = false;
      s.alpha = 1;
      const sc = s.scale;
      void this.tween(200, EASE.out, (k) => (s.scale = lerp(sc, 1, k)), null);
      return;
    }
    // birth
    const svg = this.nestEl();
    const { pts, len } = this.nestPoints();
    if (svg) svg.setAttribute("data-presence-active", "");
    this.phase = "out";
    this.emitState();
    s.place(pts, len);
    s.targetLen = LEN_LONG;
    s.frozen = false;
    s.undulate = !this.reduced();
    s.breathe = !this.reduced();
    s.relax = !this.reduced();
    this.restPos = { x: pts[0].x, y: pts[0].y };
    this.avoid = { x: 0, y: 0 };
    const sc0 = this.nestScale();
    s.scale = sc0;
    if (this.mode === "cursor") {
      s.alpha = 0;
      this.cursorShown = true;
      this.dom.cursor.style.opacity = "0";
      if (svg) this.setMarkCoil(svg, 0);
      await this.tween(this.reduced() ? 0 : 160, EASE.out, (k) => this.cursorAlpha(k), token);
      return;
    }
    s.alpha = 1;
    if (svg) this.setMarkCoil(svg, 1);
    if (this.reduced()) {
      s.scale = 1;
      return;
    }
    // the tongue flicks once at the start of a task (§6.2), then the body grows to full size
    void this.tween(240, EASE.out, (k) => (s.scale = lerp(sc0, 1, k)), null);
    void this.flick(null);
  }

  private flick(token: Token | null): Promise<void> {
    const s = this.snake;
    return this.tween(this.reduced() ? 0 : 140, EASE.linear, (_k, raw) => {
      s.tongue = raw < 0.35 ? raw / 0.35 : raw < 0.6 ? 1 : 1 - (raw - 0.6) / 0.4;
    }, token).then(() => {
      s.tongue = 0;
    });
  }

  /** Travel back and coil into the mark (300 ms), hide the canvas, blink once (§6.2). */
  private async goHome(token: Token): Promise<void> {
    if (this.phase === "nest") return;
    const s = this.snake;
    this.setDriving(null);
    this.label.until = Math.min(this.label.until, this.clock.now());
    const svg = this.nestEl();
    const { pts, len } = this.nestPoints();
    const tail = pts[pts.length - 1];
    if (this.mode === "cursor" || this.reduced() || !svg) {
      await this.travel(pts[0], { token });
      await this.tween(this.reduced() ? 0 : 140, EASE.linear, (k) => {
        s.alpha = Math.min(s.alpha, 1 - k);
        this.cursorAlpha(1 - k);
      }, token);
      this.settleInNest(true);
      return;
    }
    const pre = pts[pts.length - 2];
    const dir = { x: pre.x - tail.x, y: pre.y - tail.y };
    const dl = Math.hypot(dir.x, dir.y) || 1;
    await this.travel(tail, { token, arrive: { x: dir.x / dl, y: dir.y / dl }, len: LEN_SHORT });
    this.phase = "coiling";
    this.emitState();
    s.restHeading = null;
    const path = [...pts].reverse(); // tail → snout
    const sc0 = s.scale, sc1 = this.nestScale();
    const len0 = s.len;
    const p = { x: 0, y: 0 };
    await this.tween(this.dur(300), EASE.inOut, (k) => {
      along(path, k, p);
      this.moveHead(p.x, p.y);
      s.len = s.targetLen = lerp(len0, len, Math.min(1, k * 1.25));
      s.scale = lerp(sc0, sc1, k);
    }, token, true);
    s.place(pts, len);
    s.frozen = true;
    await this.tween(70, EASE.linear, (k) => (s.alpha = 1 - k), token);
    this.settleInNest(true);
  }

  private settleInNest(blink: boolean): void {
    const s = this.snake;
    s.alpha = 0;
    s.frozen = false;
    s.restHeading = null;
    this.phase = "nest";
    this.cursorShown = false;
    this.dom.cursor.style.opacity = "0";
    this.setDriving(null);
    const svg = this.nestEl();
    if (svg) {
      this.setMarkCoil(svg, 0);
      if (blink) void blinkMark(svg);
      const keep = this.forks.size > 0;
      if (!keep) window.setTimeout(() => {
        if (this.phase === "nest" && this.forks.size === 0) svg.removeAttribute("data-presence-active");
      }, 900);
    }
    if (blink) this.closeSession();
    this.label.until = Math.min(this.label.until, this.clock.now());
    this.emitState();
  }

  private closeSession(): void {
    if (!this.sessionOpen) return;
    this.sessionOpen = false;
    if (this.edits > 0) this.doneUntil = this.clock.now() + 4000;
    this.setDriving(null);
    this.emitState();
  }

  // ── verbs ───────────────────────────────────────────────────────────────────────────────

  private async reach(ev: PresenceEvent, t: PresenceTarget | undefined, token: Token, arrive?: Pt): Promise<{ el: Element | null; rect: RectLike } | null> {
    let m = this.measure(t);
    if (!m) return null;
    if (m.el) {
      if (!(await this.ensureVisible(m.el, ev, token))) return null;
      m = this.measure(t) ?? m;
      this.setDriving(m.el, ev.verb);
    }
    await this.travel(this.anchor(t, m.rect), { token, arrive });
    return m;
  }

  private async vTravel(ev: PresenceEvent, token: Token): Promise<void> {
    const m = await this.reach(ev, ev.target, token);
    if (m?.el && ev.edit !== false) this.ring(m.el);
  }

  /** bite and carry (§6.3): nudge the corner, lift, FLIP along the head's path, drop with --spring-soft. */
  private async vMove(ev: PresenceEvent, token: Token, reverse = false): Promise<void> {
    const t = ev.target;
    if (!t) return;
    const key = keyFor(t);
    const el = resolveEl(this.root, t);
    if (!el || !key) return;
    if (!(await this.ensureVisible(el, ev, token))) return;
    const after = this.afterRect(ev, t, el, true);
    if (!after) return;
    let ghost = this.takeGhost(ev, key);
    const before = ghost ? ghost.rect() : this.beforeRect(ev, t, after, true);
    this.setDriving(el, "move");
    if (!before || sameRect(before, after)) {
      await this.travel(this.anchor(t, after), { token, arrive: { x: 0.6, y: 0.8 } });
      this.ring(el);
      return;
    }
    if (!ghost) {
      ghost = new Ghost(this.dom.ghosts, el, before);
      this.ghosts.add(ghost);
      this.hold(ev, key, selectorFor(t)!, "hide");
    }
    const g = ghost;
    try {
      const a0 = this.anchor(t, before);
      await this.travel(a0, { token, arrive: { x: 0.55, y: 0.83 } });
      // bite: the head nudges into the corner, the clip lifts (--e-2, −2 px)
      const nx = this.restPos.x, ny = this.restPos.y;
      await this.tween(this.dur(90), EASE.out, (k) => {
        g.lift = k;
        this.moveHead(nx + 2 * Math.sin(k * Math.PI), ny + 2 * Math.sin(k * Math.PI));
      }, token, true);
      const off = { x: before.left - this.restPos.x, y: before.top - this.restPos.y };
      const a1 = this.anchor(t, after);
      const dw = after.width - before.width, dh = after.height - before.height;
      const p0 = { x: this.restPos.x, y: this.restPos.y };
      const total = Math.max(1, dist(p0, a1));
      await this.travel(a1, {
        token,
        arrive: { x: 0.55, y: 0.83 },
        len: LEN_SHORT,
        carry: (p) => {
          const f = clamp(1 - dist(p, a1) / total, 0, 1);
          g.setRect({ left: p.x + off.x, top: p.y + off.y, width: before.width + dw * f, height: before.height + dh * f });
        },
      });
      g.setRect(after);
      await this.tween(this.dur(320), EASE.springSoft, (k) => (g.lift = 1 - k), token);
    } finally {
      this.releaseHold(ev, key);
      this.ghosts.delete(g);
      g.remove();
    }
    this.cache.settle(key, after);
    this.ring(el);
    void reverse;
  }

  /** strike (§6.3): hover 8 px above the cut, rise, strike down with --ease-coil drawing a hairline. */
  private async vStrike(item: QItem, token: Token): Promise<void> {
    const events = item.chain ?? [item.ev];
    type Cut = { x: number; lane: RectLike; pieces: Element[]; clip: RectLike | null };
    const cuts: Cut[] = [];
    for (const ev of events) {
      for (const c of this.resolveCuts(ev)) cuts.push(c);
    }
    if (!cuts.length) return;
    const first = cuts[0];
    const anyEl = first.pieces[0] ?? resolveEl(this.root, item.ev.target);
    if (anyEl && !(await this.ensureVisible(anyEl, item.ev, token))) return;
    if (anyEl) this.setDriving(anyEl, "strike");
    const reduced = this.reduced();
    const shown = cuts.slice(0, item.limit ?? MAX_STRIKES);
    const s = this.snake;
    const headOff = (2 + 5.5) * s.scale * s.size; // head centre → snout
    for (let i = 0; i < shown.length; i++) {
      const c = shown[i];
      const top = c.lane.top;
      const hover = { x: c.x, y: top - 8 - headOff };
      this.focusRect = { left: c.x - 90, top, width: 180, height: c.lane.height };
      if (i === 0) await this.travel(hover, { token, arrive: DOWN, len: LEN_SHORT });
      else await this.travel(hover, { token, arrive: DOWN, len: LEN_SHORT, durScale: 0.55 });
      const line: CutLine = { x: c.x, y0: top - 1, y1: top + c.lane.height + 1, start: Infinity, draw: reduced ? 0 : this.dur(170), clip: c.clip };
      this.cuts.push(line);
      if (!reduced) {
        await this.headTo({ x: c.x, y: top - 16 - headOff }, this.dur(80), EASE.out, token);
        line.start = this.clock.now();
        await this.headTo({ x: c.x, y: top + 3 - headOff }, this.dur(140), EASE.coil, token);
      } else line.start = this.clock.now();
      // the two halves FLIP apart by 2 px and back (--spring-soft)
      const [l, r] = c.pieces;
      if (!reduced && (l || r)) {
        void this.tween(this.dur(260), EASE.springSoft, (_k, raw) => {
          const d = 2 * Math.sin(Math.min(1, raw * 1.6) * Math.PI);
          if (l) (l as HTMLElement).style.translate = d > 0.05 ? `${-d}px 0` : "";
          if (r) (r as HTMLElement).style.translate = d > 0.05 ? `${d}px 0` : "";
        }, null).catch(() => {});
      }
      await this.headTo({ x: c.x, y: top - 10 - headOff }, this.dur(80), EASE.out, token);
      if (i < shown.length - 1) await this.sleep(this.dur(40), token);
    }
    for (const c of shown) for (const p of c.pieces) this.ring(p);
  }

  private resolveCuts(ev: PresenceEvent): { x: number; lane: RectLike; pieces: Element[]; clip: RectLike | null }[] {
    const out: { x: number; lane: RectLike; pieces: Element[]; clip: RectLike | null }[] = [];
    const ids = ev.clipIds ?? [];
    const els = ids.map((id) => resolveEl(this.root, { clipId: id })).filter((e): e is Element => !!e);
    const primary = resolveEl(this.root, ev.target) ?? els[0] ?? null;
    const laneOf = (el: Element | null): RectLike | null => {
      if (!el) return null;
      const lane = el.closest("[data-track-id]") ?? el;
      const lr = lane.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      return { left: lr.left, top: Math.max(lr.top, er.top), width: lr.width, height: Math.min(lr.bottom, er.bottom) - Math.max(lr.top, er.top) };
    };
    const islandClip = (el: Element | null) => {
      const isl = islandOf(el);
      return isl ? rectOf(isl.getBoundingClientRect()) : null;
    };
    let xs: number[] = [];
    if (ev.cuts?.length) xs = ev.cuts;
    else if (els.length >= 2) {
      const rs = els.map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      for (let i = 1; i < rs.length; i++) xs.push((rs[i - 1].right + rs[i].left) / 2);
    } else if ((ev.times?.length || ev.time !== undefined) && this.opts.timeToClientX) {
      for (const t of ev.times ?? [ev.time!]) {
        const x = this.opts.timeToClientX(t, ev.target?.trackId);
        if (x !== null && x !== undefined) xs.push(x);
      }
    } else if (primary) {
      const r = primary.getBoundingClientRect();
      xs.push(r.right);
    }
    const lane = laneOf(primary);
    if (!lane) return out;
    const clip = islandClip(primary);
    for (const x of xs) {
      const pieces = els.filter((e) => {
        const r = e.getBoundingClientRect();
        return Math.abs(r.right - x) < 6 || Math.abs(r.left - x) < 6;
      });
      out.push({ x: Math.round(x) + 0.5, lane, pieces, clip });
    }
    return out;
  }

  /** pull (§6.3): grab the moved edge; the edge slides (scaleX of a proxy), then afterglow. */
  private async vTrim(ev: PresenceEvent, token: Token): Promise<void> {
    const t = ev.target;
    const el = resolveEl(this.root, t);
    const key = t && keyFor(t);
    if (!t || !el || !key) return;
    if (!(await this.ensureVisible(el, ev, token))) return;
    const after = this.afterRect(ev, t, el, true)!;
    let g = this.takeGhost(ev, key);
    const before = g ? g.rect() : this.beforeRect(ev, t, after, true);
    this.setDriving(el, "trim");
    if (!before || sameRect(before, after)) {
      await this.travel(this.anchor(t, after), { token });
      this.ring(el);
      return;
    }
    const endEdge = ev.edge ? ev.edge === "end" : Math.abs(before.left - after.left) < Math.abs(before.left + before.width - (after.left + after.width));
    const ex0 = endEdge ? before.left + before.width : before.left;
    const ex1 = endEdge ? after.left + after.width : after.left;
    const y = before.top + Math.min(10, before.height / 2);
    if (!g) {
      g = new Ghost(this.dom.ghosts, el, before);
      this.ghosts.add(g);
      this.hold(ev, key, selectorFor(t)!, "hide");
    }
    const ghost = g;
    try {
      await this.travel({ x: ex0, y: y - 4 }, { token, arrive: DOWN, len: LEN_SHORT });
      // the edge slides with the head: the proxy interpolates from the before rect to the after rect
      await this.headTo({ x: ex1, y: y - 4 }, this.dur(260), EASE.inOut, token, (p) => {
        const f = ex1 === ex0 ? 1 : clamp((p.x - ex0) / (ex1 - ex0), 0, 1);
        ghost.setRect(lerpRect(before, after, f));
      });
      ghost.setRect(after);
    } finally {
      this.releaseHold(ev, key);
      this.ghosts.delete(ghost);
      ghost.remove();
    }
    this.cache.settle(key, after);
    this.ring(el);
  }

  /** ink (§6.3): (bite a Media tile and carry a 48 px ghost,) trace the top edge while the clip reveals left → right. */
  private async vInk(ev: PresenceEvent, token: Token): Promise<void> {
    const t = ev.target;
    const el = resolveEl(this.root, t) as HTMLElement | null;
    const key = t && keyFor(t);
    if (!t || !el || !key) return;
    let carried: Ghost | null = null;
    try {
      if (ev.source) {
        const src = this.measure(ev.source);
        if (src?.el) {
          this.setDriving(src.el, "ink");
          await this.travel(this.anchor(ev.source, src.rect), { token, arrive: { x: 0.55, y: 0.83 } });
          const sw = 48, sh = (src.rect.height / Math.max(1, src.rect.width)) * 48;
          carried = new Ghost(this.dom.ghosts, src.el, src.rect);
          this.ghosts.add(carried);
          const c0 = { ...src.rect };
          const hx = this.restPos.x, hy = this.restPos.y;
          await this.tween(this.dur(160), EASE.out, (k) => {
            carried!.lift = k;
            carried!.setRect(lerpRect(c0, { left: hx - 6, top: hy + 6, width: sw, height: sh }, k));
          }, token);
          const cg = carried;
          if (!(await this.ensureVisible(el, ev, token))) return;
          const r0 = rectOf(el.getBoundingClientRect());
          await this.travel({ x: r0.left + 4, y: r0.top - 3 }, {
            token,
            arrive: RIGHT,
            carry: (p) => cg.setRect({ left: p.x - 6, top: p.y + 6, width: sw, height: sh }),
          });
        }
      }
      if (!carried && !(await this.ensureVisible(el, ev, token))) return;
      const r = rectOf(el.getBoundingClientRect());
      this.setDriving(el, "ink");
      if (!carried) await this.travel({ x: r.left + 4, y: r.top - 3 }, { token, arrive: RIGHT });
      // reveal: inline clip-path takes over from the hold in the same frame
      el.style.clipPath = "inset(0 100% 0 0)";
      this.releaseHold(ev, key);
      const cg = carried;
      const from = { x: this.restPos.x, y: this.restPos.y };
      const ms = this.dur(360) * clamp(Math.sqrt(r.width / 220), 0.8, 1.6);
      await this.tween(ms, EASE.inOut, (k) => {
        el.style.clipPath = `inset(0 ${((1 - k) * 100).toFixed(2)}% 0 0)`;
        this.moveHead(lerp(from.x, r.left + r.width - 2, k), from.y);
        if (cg) {
          cg.o = 1 - smoothstep(0, 0.45, k);
          cg.setRect({ left: this.restPos.x - 6, top: this.restPos.y + 6, width: 48 * (1 - 0.4 * k), height: cg.rect().height });
        }
      }, token, true);
    } finally {
      el.style.clipPath = "";
      this.releaseHold(ev, key);
      if (carried) {
        this.ghosts.delete(carried);
        carried.remove();
      }
    }
    this.cache.snapshot(this.root);
    this.ring(el);
  }

  /** swallow (§6.3): the cached ghost is bitten and pulled down 12 px while it fades; neighbours ripple via FLIP. */
  private async vRemove(ev: PresenceEvent, token: Token): Promise<void> {
    const t = ev.target;
    const key = t && keyFor(t);
    if (!t || !key) return;
    let g = this.takeGhost(ev, key);
    if (!g) {
      const r = ev.before ?? this.cache.last(key);
      if (!r) return;
      g = new Ghost(this.dom.ghosts, resolveEl(this.root, t) ?? this.cacheEl(key), r);
      this.ghosts.add(g);
    }
    const ghost = g;
    const r0 = ghost.rect();
    const island = islandOf(resolveEl(this.root, { trackId: t.trackId ?? "" }) ?? (ev.clipIds?.length ? resolveEl(this.root, { clipId: ev.clipIds[0] }) : null));
    if (island) this.setDriving(island, "remove");
    // the clip being swallowed is what the label must not cover (not the whole island)
    this.focusRect = inflate(r0, 2);
    // neighbours that slid (ripple)
    const neighbours: { g: Ghost; to: RectLike; key: string; el: Element }[] = [];
    for (const id of ev.clipIds ?? []) {
      const nt: PresenceTarget = { clipId: id };
      const nk = keyFor(nt)!;
      if (nk === key) continue;
      const ng = this.takeGhost(ev, nk);
      const nel = resolveEl(this.root, nt);
      if (ng && nel) neighbours.push({ g: ng, to: rectOf(nel.getBoundingClientRect()), key: nk, el: nel });
    }
    try {
      const top = { x: r0.left + r0.width / 2, y: r0.top - 2 };
      await this.travel(top, { token, arrive: DOWN });
      const hx = this.restPos.x, hy = this.restPos.y;
      await this.tween(this.dur(70), EASE.out, (k) => this.moveHead(hx, hy + 4 * k), token, true);
      const froms = neighbours.map((n) => n.g.rect());
      await this.tween(this.dur(300), EASE.inOut, (k, raw) => {
        ghost.setRect({ left: r0.left, top: r0.top + 12 * k, width: r0.width, height: r0.height });
        ghost.o = 1 - k;
        this.moveHead(hx, hy + 4 + 12 * k);
        const rk = EASE.out(clamp((raw - 0.35) / 0.65, 0, 1));
        neighbours.forEach((n, i) => n.g.setRect(lerpRect(froms[i], n.to, rk)));
      }, token, true);
      await this.headTo({ x: hx, y: hy - 6 }, this.dur(90), EASE.out, token);
    } finally {
      this.ghosts.delete(ghost);
      ghost.remove();
      for (const n of neighbours) {
        this.releaseHold(ev, n.key);
        this.ghosts.delete(n.g);
        n.g.remove();
      }
    }
    for (const n of neighbours) {
      this.cache.settle(n.key, n.to);
      this.ring(n.el);
    }
  }

  /** tune (§6.3): touch the Inspector row if it shows the field, else the clip; afterglow. */
  private async vTune(ev: PresenceEvent, token: Token): Promise<void> {
    const field = ev.target?.field ? ev.target : undefined;
    const fieldEl = field ? resolveEl(this.root, field) : null;
    const t = fieldEl ? field : ev.target;
    const m = await this.reach(ev, t, token, fieldEl ? RIGHT : { x: 0.55, y: 0.83 });
    if (!m) return;
    await this.sleep(this.dur(240), token);
    if (m.el) this.ring(m.el);
  }

  /** look (§6.3): top centre of the viewer, slit widens, brackets snap, scan, frames petrify and fly to the chat. */
  private async vLook(ev: PresenceEvent, token: Token): Promise<void> {
    const vt: PresenceTarget = ev.target ?? { region: "viewer" };
    const m = this.measure(vt);
    if (!m) return;
    const frame = m.rect;
    const s = this.snake;
    const reduced = this.reduced();
    this.setDriving(m.el, "look");
    // glide in along the top edge, then raise the head and look down into the frame
    const dir = frame.left + frame.width / 2 >= this.restPos.x ? 1 : -1;
    // a short body (≈ 12 of the 28 points' worth) that fades over the footage; the head stays bright
    if (!reduced) this.lookFade = { rect: inflate(frame, 1), k: this.lookFade?.k ?? 0, target: 1 };
    await this.travel({ x: frame.left + frame.width / 2, y: frame.top + 12 }, { token, arrive: { x: 0.92 * dir, y: 0.39 }, len: LOOK_LEN });
    s.restHeading = Math.PI / 2;
    const br: Brackets = { el: m.el, rect: frame, start: this.clock.now(), dur: reduced ? 0 : this.dur(240), spring: !reduced, out: null };
    this.brackets = br;
    const w0 = s.widen;
    await this.tween(reduced ? 0 : this.dur(200), EASE.out, (k) => (s.widen = lerp(w0, 1, k)), token);
    // ruler ticks: 2 px --agent, fade after 3 s
    const times = ev.times ?? (ev.time !== undefined ? [ev.time] : []);
    if (this.opts.timeToClientX && times.length) {
      const ruler = this.measure({ region: "ruler" });
      if (ruler) for (const tm of times) {
        const x = this.opts.timeToClientX(tm);
        if (x !== null && x !== undefined) this.ticks.push({ x: Math.round(x), y0: ruler.rect.top, y1: ruler.rect.top + ruler.rect.height, start: this.clock.now() });
      }
    }
    if (!reduced) {
      this.scans.push({ rect: frame, start: this.clock.now(), dur: this.dur(600) });
      await this.sleep(this.dur(600), token);
    }
    // the frames looked at "petrify" and fly to the gaze filmstrip
    const flights: Promise<void>[] = [];
    (ev.frames ?? []).forEach((f, i) => flights.push(this.petrify(ev, f, frame, i, token)));
    try {
      await Promise.all(flights);
    } finally {
      br.out = this.clock.now();
      if (this.lookFade) this.lookFade.target = 0;
      void this.tween(reduced ? 0 : this.dur(200), EASE.out, (k) => (s.widen = lerp(1, 0, k)), null);
    }
  }

  private async petrify(ev: PresenceEvent, f: PresenceTarget, frame: RectLike, i: number, token: Token): Promise<void> {
    const key = keyFor(f);
    const thumb = resolveEl(this.root, f) as HTMLElement | null;
    if (!thumb || !key) {
      if (key) this.releaseHold(ev, key);
      return;
    }
    const pic = thumb.querySelector("img, canvas, video") ?? thumb;
    const to = rectOf(pic.getBoundingClientRect());
    const reduced = this.reduced();
    await this.sleep(i * this.dur(180), token);
    const g = new Ghost(this.dom.ghosts, pic, to);
    g.el.style.overflow = "hidden";
    this.ghosts.add(g);
    // fit the frame's aspect inside the viewer frame
    const ar = to.width / Math.max(1, to.height);
    let fw = frame.width, fh = fw / ar;
    if (fh > frame.height) {
      fh = frame.height;
      fw = fh * ar;
    }
    const from = { left: frame.left + (frame.width - fw) / 2, top: frame.top + (frame.height - fh) / 2, width: fw, height: fh };
    g.setRect(from);
    g.o = 0;
    const r0 = 2, r1 = parseFloat(getComputedStyle(thumb).borderTopLeftRadius) || 6;
    g.radius = r0;
    try {
      // stone: the copy greys out over the frame…
      await this.tween(reduced ? 0 : this.dur(140), EASE.out, (k) => {
        g.o = k;
        g.gray = k;
      }, token);
      // …and flies to the filmstrip
      await this.tween(reduced ? 0 : this.dur(320), EASE.inOut, (k) => {
        g.setRect(lerpRect(from, to, k));
        g.radius = lerp(r0, r1, k);
        g.lift = Math.sin(k * Math.PI) * 0.8;
      }, token);
    } finally {
      this.ghosts.delete(g);
      g.remove();
      thumb.style.filter = "grayscale(1) contrast(1.1)";
      this.releaseHold(ev, key);
    }
    this.ring(thumb);
    // regains colour after 400 ms (detached: the snake does not wait for it)
    void this.sleep(reduced ? 0 : 400, null)
      .then(() =>
        this.tween(reduced ? 0 : 360, EASE.out, (k) => {
          thumb.style.filter = k >= 1 ? "" : `grayscale(${(1 - k).toFixed(3)}) contrast(${(1.1 - 0.1 * k).toFixed(3)})`;
        }, null),
      )
      .catch(() => {
        thumb.style.filter = "";
      });
  }

  // forks ------------------------------------------------------------------------------------

  private registerFork(ev: PresenceEvent): void {
    const id = ev.jobId ?? ev.id!;
    if (this.forks.has(id)) return;
    this.forks.set(id, { id, ev, headId: ev.headId, el: null, b: { x: 0, y: 0 }, a: { x: 0, y: 0 }, grow: 0, state: "queued", t0: 0, progress: ev.progress, tip: null, endEv: null, phase: Math.random() * 6, order: this.forkOrder++, tipShown: false, tether: 0 });
    const nest = this.nestEl();
    if (nest) nest.setAttribute("data-presence-active", "");
  }

  private forkLifecycle(ev: PresenceEvent): void {
    const id = ev.jobId ?? "";
    const f = this.forks.get(id);
    if (!f) {
      if (ev.phase === "end" && ev.target) {
        const el = resolveEl(this.root, ev.target);
        if (el) this.hatch(el as HTMLElement, null);
      }
      return;
    }
    if (ev.phase === "progress") {
      f.progress = ev.progress;
      this.emitState();
      return;
    }
    // end / fail: keep the result clipped until the strand has retracted
    f.endEv = ev;
    if (ev.target && ev.phase === "end") {
      const sel = selectorFor(ev.target), k = keyFor(ev.target);
      if (sel && k) this.hold(ev, k, sel, "clip");
    }
    if (f.state === "queued") {
      // never drawn: hatch straight away
      this.finishFork(f);
      return;
    }
    if (f.state === "grow" || f.state === "live") {
      f.state = "retract";
      f.t0 = this.clock.now();
    }
    this.ensureLoop();
  }

  private finishFork(f: Fork): void {
    f.state = "gone";
    f.tip?.remove();
    f.tip = null;
    this.forks.delete(f.id);
    const ev = f.endEv;
    if (ev) {
      const el = ev.target ? (resolveEl(this.root, ev.target) as HTMLElement | null) : null;
      const k = ev.target ? keyFor(ev.target) : null;
      if (el && ev.phase === "end") {
        el.style.clipPath = "inset(0 100% 0 0)";
        if (k) this.releaseHold(ev, k);
        this.hatch(el, ev);
      } else if (k) this.releaseHold(ev, k);
      if (ev.phase === "end") this.announce(ev.announce ?? this.tr("ann.forkDone", { head: this.headName(f.headId) }));
    }
    if (this.forks.size === 0 && this.phase === "nest") this.nestEl()?.removeAttribute("data-presence-active");
    this.emitState();
  }

  /** The placeholder hatches: left → right fill reveal, then afterglow. */
  private hatch(el: HTMLElement, ev: PresenceEvent | null): void {
    void ev;
    void this.tween(this.reduced() ? 0 : 620, EASE.inOut, (k) => {
      el.style.clipPath = k >= 1 ? "" : `inset(0 ${((1 - k) * 100).toFixed(2)}% 0 0)`;
    }, null).then(() => {
      el.style.clipPath = "";
      this.ring(el);
      this.cache.snapshot(this.root);
    }).catch(() => {
      el.style.clipPath = "";
    });
  }

  private async vFork(ev: PresenceEvent, token: Token): Promise<void> {
    const id = ev.jobId ?? ev.id!;
    const f = this.forks.get(id);
    if (!f || f.state !== "queued") return;
    const m = this.measure(ev.target);
    f.el = m?.el ?? null;
    f.state = "grow";
    f.t0 = this.clock.now();
    const head = this.headName(ev.headId);
    void head;
    if (m?.el) this.setDriving(m.el, "fork");
    // the head glances toward the job, the strand leaves the body; the snake keeps working
    if (m) {
      const c = rectCentre(m.rect);
      this.snake.restHeading = Math.atan2(c.y - this.restPos.y, c.x - this.restPos.x);
    }
    await this.sleep(this.dur(220), token);
    this.snake.restHeading = null;
  }

  /** Forks on screen (not queued, not gone) in start order, in a reused array. */
  private drawnForks(): Fork[] {
    const list = this.forkList;
    list.length = 0;
    for (const f of this.forks.values()) if (f.state !== "queued" && f.state !== "gone") list.push(f);
    if (list.length > 1) list.sort(byOrder);
    return list;
  }

  private forkTip(f: Fork): HTMLDivElement {
    if (f.tip) return f.tip;
    const tip = document.createElement("div");
    tip.className = "gp-tip";
    const icon: IconName = (f.headId && (this.opts.headGlyphs?.[f.headId] ?? HEAD_GLYPHS[f.headId])) || "fork";
    tip.appendChild(glyphSvg(icon, 12));
    tip.style.opacity = "0";
    this.dom.tips.appendChild(tip);
    f.tip = tip;
    return tip;
  }

  private updateForks(dt: number, now: number): void {
    if (!this.forks.size) return;
    const alive = this.drawnForks();
    const attachTarget: Pt = { x: 0, y: 0 };
    if (this.phase === "out" && this.mode === "snake") this.snake.pointAt(0.42, attachTarget);
    else if (this.phase === "out") {
      attachTarget.x = this.snake.hx;
      attachTarget.y = this.snake.hy;
    } else {
      const n = this.nestPoints().pts;
      attachTarget.x = n[0].x;
      attachTarget.y = n[0].y;
    }
    alive.forEach((f, i) => {
      if (this.layoutDirty || !f.el || !f.el.isConnected || !f.b.x) {
        const el = f.el && f.el.isConnected ? f.el : resolveEl(this.root, f.ev.target);
        f.el = el;
        if (el) {
          const r = el.getBoundingClientRect();
          f.b = { x: r.left + r.width / 2, y: r.top };
        }
      }
      if (f.state === "grow" && f.grow === 0) {
        f.a = { ...attachTarget };
      } else {
        const k = approach(dt, 90);
        f.a.x += (attachTarget.x - f.a.x) * k;
        f.a.y += (attachTarget.y - f.a.y) * k;
      }
      const tetherTarget = this.phase === "out" ? 0 : 1;
      f.tether += (tetherTarget - f.tether) * approach(dt, this.reduced() ? 0 : 160);
      const raw = (now - f.t0) / (this.reduced() ? 1 : this.dur(f.state === "retract" ? 320 : 400));
      if (f.state === "grow") {
        f.grow = EASE.out(clamp(raw, 0, 1));
        if (raw >= 1) f.state = "live";
      } else if (f.state === "retract") {
        f.grow = 1 - EASE.inOut(clamp(raw, 0, 1));
        if (raw >= 1) this.finishFork(f);
      } else f.grow = 1;
      const tip = this.forkTip(f);
      const visible = i < MAX_FORKS_DRAWN && f.state !== "gone";
      tip.style.display = visible ? "" : "none";
    });
  }

  private strandCurve(f: Fork, now: number): [Pt, Pt, Pt, Pt] {
    const a = f.a, b = { x: f.b.x, y: f.b.y - 11 };
    const d = dist(a, b);
    const sway = this.reduced() ? 0 : Math.sin(now / 1100 + f.phase) * Math.min(10, d * 0.04);
    const dx = b.x - a.x, dy = b.y - a.y;
    const nx = -dy / (d || 1), ny = dx / (d || 1);
    const c1 = { x: a.x + dx * 0.3 + nx * (d * 0.12 + sway), y: a.y + dy * 0.3 + ny * (d * 0.12 + sway) - Math.min(40, d * 0.15) };
    const c2 = { x: b.x - nx * sway * 0.5, y: b.y - Math.min(90, d * 0.38) };
    const k = f.tether;
    if (k <= 0.001) return [a, c1, c2, b];
    // home: the strand draws up into a short thread hanging above the job, swaying
    const sw = this.reduced() ? 0 : Math.sin(now / 1300 + f.phase) * 5;
    const ta = { x: b.x + sw * 1.4, y: b.y - 54 }, tc1 = { x: b.x + sw, y: b.y - 38 }, tc2 = { x: b.x - sw * 0.4, y: b.y - 16 };
    const mix = (p: Pt, q: Pt): Pt => ({ x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k) });
    return [mix(a, ta), mix(c1, tc1), mix(c2, tc2), b];
  }

  private slitLifecycle(ev: PresenceEvent): void {
    const k = ev.target ? keyFor(ev.target) : null;
    const s = this.slits.find((x) => x.key === k && x.out === null);
    if (ev.phase === "progress") {
      if (s) s.progress = ev.progress ?? null;
    } else {
      if (s) s.out = this.clock.now();
      if (this.current && (this.current.item.ev.verb === "listen" || this.current.item.ev.verb === "read")) this.current.token.abort();
    }
    this.ensureLoop();
  }

  /** listen (§6.3): head rests on the tile with the slit closed; a 2 px slit progress runs along it. */
  private async vListen(ev: PresenceEvent, token: Token): Promise<void> {
    const m = await this.reach(ev, ev.target, token, DOWN);
    if (!m) return;
    const s = this.snake;
    const key = (ev.target && keyFor(ev.target)) ?? "listen";
    const slit: Slit = { key, el: m.el, rect: m.rect, progress: ev.progress ?? null, start: this.clock.now(), out: null, clip: m.el && islandOf(m.el) ? rectOf(islandOf(m.el)!.getBoundingClientRect()) : null };
    this.slits.push(slit);
    try {
      await this.tween(this.dur(160), EASE.out, (k) => (s.close = k), token);
      await this.stay(ev, token);
    } finally {
      if (slit.out === null) slit.out = this.clock.now();
      void this.tween(160, EASE.out, (k) => (s.close = 1 - k), null);
    }
  }

  /** Stay until the queue has work (min 400 ms), an `end` arrives, or `duration` passes. */
  private async stay(ev: PresenceEvent, token: Token): Promise<void> {
    const until = this.clock.now() + (ev.duration ?? 1600);
    const min = this.clock.now() + 400;
    while (!token.aborted) {
      const now = this.clock.now();
      if (now >= until) break;
      if (now >= min && this.queue.length) break;
      await this.sleep(100, token);
    }
  }

  /** read (§6.3): the head glides along the lines of the text card; the eye scans. */
  private async vRead(ev: PresenceEvent, token: Token): Promise<void> {
    const m = this.measure(ev.target);
    if (!m) return;
    if (m.el && !(await this.ensureVisible(m.el, ev, token))) return;
    this.setDriving(m.el, "read");
    const lines: { el: Element | null; r: RectLike }[] = [];
    m.el?.querySelectorAll("[data-line]").forEach((l) => lines.push({ el: l, r: rectOf(l.getBoundingClientRect()) }));
    if (!lines.length) {
      const r = m.rect;
      for (let i = 0; i < 3; i++) lines.push({ el: null, r: { left: r.left + 12, top: r.top + 16 + i * 20, width: r.width - 24, height: 18 } });
    }
    const until = this.clock.now() + (ev.duration ?? Math.max(1600, lines.length * 900));
    const s = this.snake;
    let i = 0;
    try {
      while (!token.aborted && i < lines.length && (this.clock.now() < until || i === 0)) {
        const L = lines[i];
        const y = L.r.top - 2;
        const textW = Math.min(L.r.width, this.textWidth(L.el) ?? L.r.width);
        await this.travel({ x: L.r.left + 2, y }, { token, arrive: RIGHT, len: LEN_SHORT, durScale: i ? 0.7 : 1 });
        L.el?.setAttribute("data-presence-reading", "");
        const x0 = this.restPos.x;
        await this.tween(this.dur(900) * clamp(textW / 260, 0.6, 1.4), EASE.inOut, (k) => {
          this.moveHead(lerp(x0, L.r.left + textW, k), y);
          s.widen = 0.3 + 0.3 * Math.sin(k * Math.PI);
        }, token, true);
        L.el?.removeAttribute("data-presence-reading");
        i++;
        if (this.queue.length && i >= 1) break;
      }
    } finally {
      lines.forEach((l) => l.el?.removeAttribute("data-presence-reading"));
      s.widen = 0;
    }
  }

  private textWidth(el: Element | null): number | null {
    if (!el) return null;
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return r.width || null;
    } catch {
      return null;
    }
  }

  /** wait (§6.3): rest on the approval card's border; blink slowly every 4 s; until answered. */
  private async vWait(ev: PresenceEvent, token: Token): Promise<void> {
    const m = await this.reach(ev, ev.target, token, RIGHT);
    if (!m) return;
    this.waiting = true;
    const s = this.snake;
    try {
      while (!token.aborted && this.waiting && !this.queue.length) {
        await this.sleep(4000, token);
        await this.tween(320, EASE.sine, (_k, raw) => (s.blink = Math.sin(raw * Math.PI)), token);
        s.blink = 0;
      }
    } finally {
      s.blink = 0;
      this.waiting = false;
    }
  }

  /** import: reach out to the window edge, take the file in, carry it to its slot in the bin. */
  private async vImport(ev: PresenceEvent, token: Token): Promise<void> {
    const t = ev.target;
    const el = resolveEl(this.root, t);
    const key = t && keyFor(t);
    if (!t || !el || !key) return;
    if (!(await this.ensureVisible(el, ev, token))) return;
    const r = rectOf(el.getBoundingClientRect());
    this.setDriving(el, "import");
    const c = rectCentre(r);
    const toRight = c.x > this.vw / 2;
    const edge = { x: toRight ? this.vw - 10 : 10, y: clamp(c.y - 40, 40, this.vh - 40) };
    const out = toRight ? RIGHT : { x: -1, y: 0 };
    const g = new Ghost(this.dom.ghosts, el, r);
    this.ghosts.add(g);
    const sw = r.width * 0.8, sh = r.height * 0.8;
    g.setRect({ left: toRight ? this.vw + 8 : -sw - 8, top: edge.y - sh / 2, width: sw, height: sh });
    try {
      await this.travel(edge, { token, arrive: out });
      const hx = this.restPos.x;
      // reach: the head pokes out and pulls the file in
      await this.tween(this.dur(160), EASE.inOut, (k) => {
        const reach = Math.sin(k * Math.PI) * 8;
        this.moveHead(hx + (toRight ? reach : -reach), edge.y);
        const gx = toRight ? lerp(this.vw + 8, this.vw - sw * 0.55, k) : lerp(-sw - 8, -sw * 0.45, k);
        g.setRect({ left: gx, top: edge.y - sh / 2, width: sw, height: sh });
        g.lift = k;
      }, token, true);
      const off = { x: g.x - this.restPos.x, y: g.y - this.restPos.y };
      const dest = { x: r.left + Math.min(12, r.width * 0.3), y: r.top + 8 };
      const g0 = g.rect();
      const p0 = { x: this.restPos.x, y: this.restPos.y };
      const total = Math.max(1, dist(p0, dest));
      await this.travel(dest, {
        token,
        arrive: { x: toRight ? -0.55 : 0.55, y: 0.83 },
        carry: (p) => {
          const f = clamp(1 - dist(p, dest) / total, 0, 1);
          const w = lerp(g0.width, r.width, f), h = lerp(g0.height, r.height, f);
          g.setRect({ left: lerp(p.x + off.x, r.left, f * f), top: lerp(p.y + off.y, r.top, f * f), width: w, height: h });
        },
      });
      g.setRect(r);
      await this.tween(this.dur(320), EASE.springSoft, (k) => (g.lift = 1 - k), token);
    } finally {
      this.ghosts.delete(g);
      g.remove();
      this.releaseHold(ev, key);
    }
    this.cache.snapshot(this.root);
    this.ring(el);
  }

  /** export (§6.3): travel to the Export button, one tongue flick, back to the nest. */
  private async vExport(ev: PresenceEvent, token: Token): Promise<void> {
    const t = ev.target ?? { region: "export" };
    const m = await this.reach(ev, t, token);
    if (!m) return;
    await this.flick(token);
    await this.sleep(this.dur(160), token);
    if (m.el) this.ring(m.el);
    await this.goHome(token);
  }

  /** flinch (§6.3): recoil 6 px, two jitter cycles over 160 ms, the stroke flashes --warn 400 ms. */
  private async vFlinch(ev: PresenceEvent, token: Token): Promise<void> {
    void ev;
    const s = this.snake;
    const hx = this.restPos.x, hy = this.restPos.y;
    const bx = -Math.cos(s.heading) * 6, by = -Math.sin(s.heading) * 6;
    this.showLabel(ev.label ?? this.tr("label.flinch"), null);
    void this.tween(400, EASE.linear, (_k, raw) => (this.flash = raw < 0.25 ? raw / 0.25 : 1 - (raw - 0.25) / 0.75), null).then(() => (this.flash = 0));
    if (this.reduced()) return;
    await this.tween(160, EASE.linear, (_k, raw) => {
      const e = Math.sin(raw * Math.PI);
      this.moveHead(hx + bx * e, hy + by * e);
      s.kink = 3 * Math.sin(raw * Math.PI * 4) * (1 - raw);
    }, token, true);
    s.kink = 0;
    await this.sleep(240, token);
  }

  private reverse(u: PresenceEvent): PresenceEvent {
    const swap = (e: PresenceEvent): PresenceEvent => ({ ...e, before: e.after, after: e.before });
    switch (u.verb) {
      case "move":
      case "trim":
        return swap(u);
      case "ink":
        return { ...u, verb: "remove" };
      case "remove":
        return { ...u, verb: "ink" };
      default:
        return { ...u, verb: "tune" };
    }
  }

  /** undo: the reverse choreography of the undone verb at ×0.6. */
  private async vUndo(ev: PresenceEvent, token: Token): Promise<void> {
    const u = ev.undoes;
    if (!u) {
      await this.vTune(ev, token);
      return;
    }
    const rev: PresenceEvent = { ...this.reverse(u), id: ev.id, label: ev.label ?? this.tr("label.undo") };
    const k = this.speedK;
    this.speedK = 0.6;
    try {
      await this.run({ ev: rev }, token);
    } finally {
      this.speedK = k;
    }
  }

  // ── frame loop ──────────────────────────────────────────────────────────────────────────

  private isActive(): boolean {
    return (
      this.phase !== "nest" ||
      this.tweens.size > 0 ||
      this.ghosts.size > 0 ||
      this.rings.length > 0 ||
      this.cuts.length > 0 ||
      !!this.brackets ||
      this.scans.length > 0 ||
      this.ticks.length > 0 ||
      this.slits.length > 0 ||
      this.forks.size > 0 ||
      this.label.alpha > 0.001 ||
      this.sessionOpen ||
      this.doneUntil > 0 ||
      this.holds.size > 0 ||
      this.queue.length > 0 ||
      this.prevDirty !== null
    );
  }

  private ensureLoop(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (): void => {
    this.raf = 0;
    if (this.destroyed) return;
    const p0 = performance.now();
    const now = this.clock.now();
    const dt = Math.min(64, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    this.now = now;
    if (this.layoutDirty) this.remeasure();
    // tweens
    let moving = false;
    // a Set tolerates deleting the current entry while iterating (no copy per frame)
    for (const tw of this.tweens) {
      if (tw.token?.aborted) {
        this.tweens.delete(tw);
        tw.reject(ABORT);
        continue;
      }
      const raw = clamp((now - tw.start) / tw.dur, 0, 1);
      tw.update(tw.ease(raw), raw);
      if (tw.moves && raw < 1) moving = true;
      if (raw >= 1) {
        this.tweens.delete(tw);
        tw.resolve();
      }
    }
    // yield to the pointer: glide 32 px away when it comes within 64 px of the resting head
    if (this.phase !== "nest") {
      let tx = 0, ty = 0;
      if (!moving && this.phase === "out") {
        const dx = this.restPos.x - this.pointer.x, dy = this.restPos.y - this.pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < 64 && d > 0.01) {
          tx = (dx / d) * 32;
          ty = (dy / d) * 32;
        }
      }
      const k = approach(dt, 140);
      this.avoid.x += (tx - this.avoid.x) * k;
      this.avoid.y += (ty - this.avoid.y) * k;
      this.snake.setHead(this.restPos.x + this.avoid.x, this.restPos.y + this.avoid.y);
      this.snake.update(dt);
    }
    this.updateForks(dt, now);
    const d0 = performance.now();
    this.drawDt = dt;
    this.draw(now);
    const d1 = performance.now();
    this.updateLabel(dt, now);
    this.updateCursor();
    for (const g of this.ghosts) g.apply();
    for (const g of this.holdGhosts.values()) g.apply();
    if (this.holds.size) this.holds.expire(now);
    // idle: the queue has been empty for 1.5 s → go home (§6.2)
    if (
      this.phase === "out" &&
      !this.current &&
      !this.queue.length &&
      !this.waiting &&
      now - this.lastActivity > (this.opts.idleMs ?? 1500)
    ) {
      this.queue.push({ ev: { verb: "done", id: uid(), at: now, edit: false }, internal: true });
      void this.pump();
    }
    // highlights / off / parked: the session ends when the queue has been quiet for 1.5 s
    if (this.phase === "nest" && this.sessionOpen && !this.current && !this.queue.length && now - this.lastActivity > (this.opts.idleMs ?? 1500)) this.closeSession();
    if (this.doneUntil && now > this.doneUntil) {
      this.doneUntil = 0;
      this.emitState();
    }
    // stats
    const drawMs = d1 - d0;
    const st = this.stat;
    st.frames++;
    st.drawMs = st.drawMs * 0.9 + drawMs * 0.1;
    st.frameMs = st.frameMs * 0.9 + (performance.now() - p0) * 0.1;
    if (drawMs > st.drawMaxWin) st.drawMaxWin = drawMs;
    if (drawMs > 0.6) st.over++;
    if (p0 - st.winStart > 1000) {
      st.drawMax = st.drawMaxWin;
      st.drawMaxWin = 0;
      st.winStart = p0;
    }
    if (this.isActive()) this.ensureLoop();
  };

  private remeasure(): void {
    this.layoutDirty = false;
    const stage = this.root.querySelector("[data-stage]");
    this.stageRect = stage ? rectOf(stage.getBoundingClientRect()) : null;
    for (const r of this.rings) {
      if (r.el?.isConnected) r.rect = rectOf(r.el.getBoundingClientRect());
      if (r.island?.isConnected) r.clip = rectOf(r.island.getBoundingClientRect());
    }
    for (const s of this.slits) if (s.el?.isConnected) s.rect = rectOf(s.el.getBoundingClientRect());
    if (this.brackets?.el?.isConnected) this.brackets.rect = rectOf(this.brackets.el.getBoundingClientRect());
    if (this.label.alpha > 0) this.refreshAvoid();
    for (const f of this.forks.values()) {
      // the placeholder re-rendered (React replaced the node): find it again by id / selector
      if (!f.el?.isConnected && f.ev.target) f.el = resolveEl(this.root, f.ev.target) as HTMLElement | null;
      if (f.el?.isConnected) {
        const r = f.el.getBoundingClientRect();
        f.b = { x: r.left + r.width / 2, y: r.top };
      }
    }
  }

  /** The dark-room palette used over the stage in the light theme (cached per palette). */
  private stagePalette(): Palette {
    const pal = this.pal;
    if (this.stagePal && this.stagePalFor === pal) return this.stagePal;
    this.stagePalFor = pal;
    this.stagePal = { ...pal, core: pal.stageAgent, glow: pal.stageAgent, outline: pal.highContrast ? "#000000" : null, pupil: "#0B0B0C", additive: !pal.highContrast };
    return this.stagePal;
  }

  /**
   * Light theme: draw `fn` with the chrome palette outside the stage and the dark-room palette on it.
   * `ext` (the drawing's extent) skips a pass that cannot paint anything (§6.6 budget).
   */
  private stageSplit(fn: (p: Palette) => void, ext?: Bounds): void {
    const ctx = this.dom.ctx;
    const pal = this.pal;
    const st = this.stageRect;
    if (pal.dark || !st) {
      fn(pal);
      return;
    }
    const over = !ext || (ext.x1 > st.left && ext.x0 < st.left + st.width && ext.y1 > st.top && ext.y0 < st.top + st.height);
    if (!over) {
      fn(pal);
      return;
    }
    const inside = !!ext && ext.x0 >= st.left && ext.x1 <= st.left + st.width && ext.y0 >= st.top && ext.y1 <= st.top + st.height;
    if (!inside) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.vw, this.vh);
      ctx.rect(st.left, st.top, st.width, st.height);
      ctx.clip("evenodd");
      fn(pal);
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(st.left, st.top, st.width, st.height);
    ctx.clip();
    fn(this.stagePalette());
    ctx.restore();
  }

  /** The snake, with the look fade: outside the frame as usual; over it the body at LOOK_BODY_ALPHA, the head bright. */
  private drawSnake(dt: number): void {
    const ctx = this.dom.ctx;
    const s = this.snake;
    const ext = s.extent(this.extentBox);
    const flash = (p: Palette) => (this.flash > 0.01 ? mixColor(p.core, p.warn, this.flash) : null);
    s.prepareFrame(this.pal.highContrast);
    const lf = this.lookFade;
    if (lf) {
      lf.k += (lf.target - lf.k) * approach(dt, 90);
      if (lf.target === 0 && lf.k < 0.01) this.lookFade = null;
    }
    const fr = this.lookFade?.rect;
    const k = this.lookFade?.k ?? 0;
    if (!fr || k < 0.01 || !(ext.x1 > fr.left && ext.x0 < fr.left + fr.width && ext.y1 > fr.top && ext.y0 < fr.top + fr.height)) {
      this.stageSplit((p) => s.draw(ctx, p, flash(p), "all", true), ext);
      return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.vw, this.vh);
    ctx.rect(fr.left, fr.top, fr.width, fr.height);
    ctx.clip("evenodd");
    this.stageSplit((p) => s.draw(ctx, p, flash(p), "all", true), ext);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(fr.left, fr.top, fr.width, fr.height);
    ctx.clip();
    const a = s.alpha;
    s.alpha = a * (1 - (1 - LOOK_BODY_ALPHA) * k);
    this.stageSplit((p) => s.draw(ctx, p, flash(p), "body", true), ext);
    s.alpha = a;
    this.stageSplit((p) => s.draw(ctx, p, flash(p), "head", true), ext);
    ctx.restore();
  }

  private draw(now: number): void {
    const ctx = this.dom.ctx;
    const pal = this.pal;
    const prev = this.prevDirty;
    if (prev) ctx.clearRect(prev.x0, prev.y0, prev.x1 - prev.x0, prev.y1 - prev.y0);
    const acc = this.drawAcc.reset();
    const glow = pal.additive && !pal.highContrast;

    // afterglow rings
    if (this.rings.length) {
      // compact in place (no new array per frame: fewer young-generation GCs inside the draw)
      const list = this.rings;
      let kept = 0;
      for (const r of list) {
        const raw = (now - r.start) / r.dur;
        if (raw >= 1) continue;
        list[kept++] = r;
        const a = 1 - smoothstep(0.08, 1, raw);
        const R = inflate(r.rect, 0.5);
        ctx.save();
        if (r.clip) {
          ctx.beginPath();
          ctx.rect(r.clip.left, r.clip.top, r.clip.width, r.clip.height);
          ctx.clip();
        }
        if (glow) {
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = pal.glow;
          ctx.globalAlpha = a * 0.16;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.roundRect(R.left, R.top, R.width, R.height, r.radius + 0.5);
          ctx.stroke();
          ctx.globalAlpha = a * 0.06;
          ctx.lineWidth = 14;
          ctx.stroke();
          ctx.globalCompositeOperation = "source-over";
        } else {
          ctx.strokeStyle = pal.agentGlow;
          ctx.globalAlpha = a * 0.5;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.roundRect(R.left, R.top, R.width, R.height, r.radius + 0.5);
          ctx.stroke();
        }
        ctx.globalAlpha = a;
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = pal.highContrast ? 2 : 1;
        ctx.beginPath();
        ctx.roundRect(R.left, R.top, R.width, R.height, r.radius + 0.5);
        ctx.stroke();
        ctx.restore();
        acc.addRect(R, 10);
      }
      list.length = kept;
    }

    // strike hairlines
    if (this.cuts.length) {
      // compact in place (no new array per frame: fewer young-generation GCs inside the draw)
      const list = this.cuts;
      let kept = 0;
      for (const c of list) {
        if (c.start === Infinity) {
          list[kept++] = c;
          continue;
        }
        const t = now - c.start;
        const fade = t - c.draw;
        const life = this.reduced() ? 600 : AFTERGLOW;
        if (fade > life) continue;
        list[kept++] = c;
        const prog = c.draw > 0 ? EASE.coil(clamp(t / c.draw, 0, 1)) : 1;
        const a = fade > 0 ? 1 - smoothstep(0, 1, fade / life) : 1;
        const y1 = lerp(c.y0, c.y1, prog);
        ctx.save();
        if (c.clip) {
          ctx.beginPath();
          ctx.rect(c.clip.left, c.clip.top, c.clip.width, c.clip.height);
          ctx.clip();
        }
        if (glow) {
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = pal.glow;
          ctx.globalAlpha = a * 0.3;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(c.x, c.y0);
          ctx.lineTo(c.x, y1);
          ctx.stroke();
          ctx.globalCompositeOperation = "source-over";
        }
        ctx.globalAlpha = a;
        ctx.strokeStyle = pal.agent;
        ctx.lineWidth = pal.highContrast ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(c.x, c.y0);
        ctx.lineTo(c.x, y1);
        ctx.stroke();
        ctx.restore();
        acc.add(c.x - 6, c.y0 - 2, c.x + 6, c.y1 + 2);
      }
      list.length = kept;
    }

    // viewfinder brackets + scan band (on the stage: dark room in both themes)
    const br = this.brackets;
    if (br) {
      const raw = br.dur > 0 ? clamp((now - br.start) / br.dur, 0, 1) : 1;
      const k = br.spring ? EASE.springSoft(raw) : 1;
      const outA = br.out !== null ? 1 - clamp((now - br.out) / 200, 0, 1) : 1;
      if (outA <= 0) this.brackets = null;
      else {
        const R = lerpRect(inflate(br.rect, 18), br.rect, k);
        const a = Math.min(1, raw * 3) * outA;
        const L = 12;
        const path = () => {
          ctx.beginPath();
          const x0 = R.left, y0 = R.top, x1 = R.left + R.width, y1 = R.top + R.height;
          ctx.moveTo(x0, y0 + L);
          ctx.lineTo(x0, y0);
          ctx.lineTo(x0 + L, y0);
          ctx.moveTo(x1 - L, y0);
          ctx.lineTo(x1, y0);
          ctx.lineTo(x1, y0 + L);
          ctx.moveTo(x1, y1 - L);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1 - L, y1);
          ctx.moveTo(x0 + L, y1);
          ctx.lineTo(x0, y1);
          ctx.lineTo(x0, y1 - L);
        };
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (!pal.highContrast) {
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = pal.stageAgent;
          ctx.globalAlpha = a * 0.22;
          ctx.lineWidth = 5;
          path();
          ctx.stroke();
          ctx.globalCompositeOperation = "source-over";
        }
        ctx.globalAlpha = a;
        ctx.strokeStyle = pal.stageAgent;
        ctx.lineWidth = pal.highContrast ? 2.5 : 1.5;
        path();
        ctx.stroke();
        ctx.globalAlpha = 1;
        acc.addRect(R, 8);
      }
    }
    if (this.scans.length) {
      // compact in place (no new array per frame: fewer young-generation GCs inside the draw)
      const list = this.scans;
      let kept = 0;
      for (const s of list) {
        const raw = (now - s.start) / s.dur;
        if (raw >= 1) continue;
        list[kept++] = s;
        const band = 24;
        const y = lerp(s.rect.top - band, s.rect.top + s.rect.height, EASE.inOut(raw));
        const a = Math.sin(raw * Math.PI);
        ctx.save();
        ctx.beginPath();
        ctx.rect(s.rect.left, s.rect.top, s.rect.width, s.rect.height);
        ctx.clip();
        const g = ctx.createLinearGradient(0, y, 0, y + band);
        g.addColorStop(0, withAlpha(pal.stageAgent, 0));
        g.addColorStop(0.85, withAlpha(pal.stageAgent, 0.2 * a));
        g.addColorStop(1, withAlpha(pal.stageAgent, 0));
        ctx.fillStyle = g;
        ctx.fillRect(s.rect.left, y, s.rect.width, band);
        ctx.globalAlpha = 0.55 * a;
        ctx.fillStyle = pal.stageAgent;
        ctx.fillRect(s.rect.left, Math.round(y + band * 0.85), s.rect.width, 1);
        ctx.restore();
        acc.addRect(s.rect, 2);
      }
      list.length = kept;
    }
    if (this.ticks.length) {
      // compact in place (no new array per frame: fewer young-generation GCs inside the draw)
      const list = this.ticks;
      let kept = 0;
      for (const t of list) {
        const age = now - t.start;
        if (age > 3400) continue;
        list[kept++] = t;
        const a = age < 3000 ? Math.min(1, age / 120) : 1 - (age - 3000) / 400;
        ctx.globalAlpha = a;
        ctx.fillStyle = pal.agent;
        ctx.fillRect(t.x - 1, t.y0, 2, t.y1 - t.y0);
        acc.add(t.x - 3, t.y0, t.x + 3, t.y1);
      }
      ctx.globalAlpha = 1;
      list.length = kept;
    }
    if (this.slits.length) {
      // compact in place (no new array per frame: fewer young-generation GCs inside the draw)
      const list = this.slits;
      let kept = 0;
      for (const s of list) {
        const outA = s.out !== null ? 1 - clamp((now - s.out) / 240, 0, 1) : 1;
        if (outA <= 0) continue;
        list[kept++] = s;
        const inA = clamp((now - s.start) / 160, 0, 1);
        const a = inA * outA;
        const r = s.rect;
        const y = r.top + r.height - 2;
        ctx.save();
        if (s.clip) {
          ctx.beginPath();
          ctx.rect(s.clip.left, s.clip.top, s.clip.width, s.clip.height);
          ctx.clip();
        }
        ctx.globalAlpha = a * 0.35;
        ctx.fillStyle = pal.agentSoft;
        ctx.fillRect(r.left, y, r.width, 2);
        ctx.globalAlpha = a;
        ctx.fillStyle = pal.agent;
        if (s.progress !== null) ctx.fillRect(r.left, y, r.width * clamp(s.progress, 0, 1), 2);
        else {
          const ph = ((now - s.start) / 1200) % 1;
          const w = r.width * 0.3;
          const x = lerp(r.left - w, r.left + r.width, ph);
          ctx.fillRect(Math.max(r.left, x), y, Math.min(w, r.left + r.width - Math.max(r.left, x)), 2);
        }
        ctx.restore();
        acc.add(r.left, y - 2, r.left + r.width, y + 4);
      }
      list.length = kept;
    }

    // strands (forks)
    if (this.forks.size) {
      let shown = 0;
      for (const f of this.drawnForks()) {
        if (shown >= MAX_FORKS_DRAWN) break;
        shown++;
        const [a, c1, c2, b] = this.strandCurve(f, now);
        // grow / retract from the body; while the snake is home the strand is a short thread above the job
        const seg = f.grow < 1 ? splitCubic(a, c1, c2, b, Math.max(0.001, f.grow)) : [a, c1, c2, b];
        const live = f.state === "live";
        const pulse = live && !this.reduced() ? ((now - f.t0) / 1400 + f.phase) % 1 : null;
        const dotted = this.mode === "cursor";
        const alpha = this.phase === "out" ? 1 : 0.6;
        this.stageSplit((p) => drawStrand(ctx, p, seg[0], seg[1], seg[2], seg[3], alpha, pulse, dotted));
        const tip = f.tip;
        if (tip) {
          const e = seg[3];
          tip.style.transform = `translate3d(${(e.x - 11).toFixed(2)}px, ${(e.y - 11).toFixed(2)}px, 0) scale(${(0.6 + 0.4 * f.grow).toFixed(3)})`;
          tip.style.opacity = String(clamp(f.grow * 2, 0, 1));
        }
        for (const p of seg) acc.add(p.x - 8, p.y - 8, p.x + 8, p.y + 8);
        // bounding box of a cubic lies within the hull of its control points
      }
    }

    // the snake
    if (this.mode === "snake" && this.phase !== "nest" && this.snake.alpha > 0.002) {
      this.drawSnake(this.drawDt);
      const b = this.snake.bounds;
      acc.add(b.x0, b.y0, b.x1, b.y1);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (acc.empty) this.prevDirty = null;
    else {
      const d = this.dirtyBox;
      d.x0 = Math.floor(acc.x0 - 2);
      d.y0 = Math.floor(acc.y0 - 2);
      d.x1 = Math.ceil(acc.x1 + 2);
      d.y1 = Math.ceil(acc.y1 + 2);
      this.prevDirty = d;
    }
    void cubicAt;
    void makeCubic;
    void intersects;
  }

  private updateLabel(dt: number, now: number): void {
    const L = this.label;
    const el = this.dom.label;
    const visible = !!L.text && now < L.until && this.phase !== "nest" && this.animating() && (!!L.click || !this.captionsOff());
    const target = visible ? 1 : 0;
    L.alpha += (target - L.alpha) * approach(dt, visible ? 70 : 90);
    if (!visible && L.alpha < 0.01) {
      L.alpha = 0;
      if (L.shown) {
        el.style.opacity = "0";
        L.shown = false;
        if (L.click) {
          L.click = null;
          el.removeAttribute("data-click");
        }
      }
      return;
    }
    L.shown = true;
    // clips slide while a label is up (ripple, FLIP): re-measure what it must not cover a few times a second
    if (now - this.avoidAt > 350) this.refreshAvoid();
    const hx = this.mode === "cursor" ? this.snake.hx + 4 : this.snake.hx;
    const hy = this.snake.hy;
    const gap = 14;
    const w = L.w, h = L.h;
    // candidates (pooled points: this runs every frame while the label is up)
    const raw = this.labelRaw, placed = this.labelCands;
    let n = 0;
    const put = (x: number, y: number) => {
      const p = raw[n] ?? (raw[n] = { x: 0, y: 0 });
      p.x = x;
      p.y = y;
      n++;
    };
    // the four corners round the head, then beside it (left / right, vertically centred)
    put(hx + gap, hy - gap - h);
    put(hx - gap - w, hy - gap - h);
    put(hx + gap, hy + gap);
    put(hx - gap - w, hy + gap);
    put(hx + gap, hy - h / 2);
    put(hx - gap - w, hy - h / 2);
    // clear of the thing being edited: just above or below it, beside the head
    const fr = this.focusRect;
    if (fr) {
      put(hx + gap, fr.top - 6 - h);
      put(hx - gap - w, fr.top - 6 - h);
      put(hx + gap, fr.top + fr.height + 6);
      put(hx - gap - w, fr.top + fr.height + 6);
    }
    // on the timeline: the ruler band above the lanes (never over a clip name or the playhead tag)
    const rl = this.rulerRect;
    if (rl && hx > rl.left - 40 && hx < rl.left + rl.width + 40 && hy > rl.top - 60 && hy < rl.top + rl.height + 260) {
      const ry = rl.top + (rl.height - h) / 2;
      put(hx + gap, ry);
      put(hx - gap - w, ry);
    }
    const NEAR = 6;
    const maxX = Math.max(8, this.vw - w - 8), maxY = Math.max(8, this.vh - h - 8);
    let best = L.side >= 0 && L.side < n ? L.side : 0, bestScore = Infinity;
    const box = this.labelBox;
    box.width = w;
    box.height = h;
    const headBox = this.labelHead;
    headBox.left = hx - 10;
    headBox.top = hy - 10;
    for (let i = 0; i < n; i++) {
      const c0 = raw[i];
      // score the box where it will really sit: clamped to the window edge. A corner pushed down
      // from y = −16 onto the project title then pays for covering it (it used to be scored where
      // it could not be, and won with nothing under it).
      const c = placed[i] ?? (placed[i] = { x: 0, y: 0 });
      c.x = clamp(c0.x, 8, maxX);
      c.y = clamp(c0.y, 8, maxY);
      // near the head first (corners, then beside); the far anchors only win when the near ones cover something
      let score = (i < NEAR ? (i < 4 ? i * 0.1 : 0.45 + (i - 4) * 0.1) : 0.9 + Math.hypot(c.x + w / 2 - hx, c.y + h / 2 - hy) / 240) + (i === L.side ? -0.6 : 0);
      if (c.x !== c0.x || c.y !== c0.y) score += 2;
      box.left = c.x;
      box.top = c.y;
      for (const r of this.avoidRects) if (intersects(box, r)) score += 4;
      if (fr && intersects(box, fr)) score += 5;
      let onClip = 0;
      for (const r of this.clipRects) if (intersects(box, r)) onClip = Math.max(onClip, 3);
      score += onClip;
      // never over the head itself, and preferably not over the body
      if (intersects(box, headBox)) score += 6;
      if (this.mode === "snake") for (let j = 4; j < this.snake.n; j += 4) {
        const bx = this.snake.xs[j], by = this.snake.ys[j];
        if (bx > box.left - 4 && bx < box.left + box.width + 4 && by > box.top - 4 && by < box.top + box.height + 4) score += 1.2;
      }
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    L.side = best;
    const tx = placed[best].x, ty = placed[best].y;
    if (!L.placed) {
      L.x = tx;
      L.y = ty;
      L.placed = true;
    } else {
      const k = approach(dt, 60);
      L.x += (tx - L.x) * k;
      L.y += (ty - L.y) * k;
    }
    el.style.opacity = L.alpha.toFixed(3);
    el.style.transform = `translate3d(${L.x.toFixed(1)}px, ${(L.y + (1 - L.alpha) * 4).toFixed(1)}px, 0)`;
  }

  private updateCursor(): void {
    if (this.mode !== "cursor") return;
    const el = this.dom.cursor;
    if (this.phase === "nest") {
      if (this.cursorShown) {
        el.style.opacity = "0";
        this.cursorShown = false;
      }
      return;
    }
    this.cursorShown = true;
    el.style.transform = `translate3d(${this.snake.hx.toFixed(1)}px, ${this.snake.hy.toFixed(1)}px, 0)`;
  }

  // ── state ───────────────────────────────────────────────────────────────────────────────

  private state(): PresenceState {
    const forks = [...this.forks.values()].filter((f) => f.state !== "gone").sort((a, b) => a.order - b.order);
    return {
      mode: this.mode,
      phase: this.phase,
      busy: (!!this.current && !this.current.item.internal) || this.queue.some((q) => !q.internal),
      active: this.sessionOpen,
      verb: this.current && !this.current.item.internal ? this.current.item.ev.verb : undefined,
      label: this.label.text && this.clock.now() < this.label.until ? this.label.text : undefined,
      planStep: this.planStep,
      edits: this.edits,
      done: this.doneUntil > 0,
      queue: this.queue.filter((q) => !q.internal).length,
      forks: forks.map((f) => ({ jobId: f.id, headId: f.headId, progress: f.progress, label: f.ev.label })),
      hiddenForks: Math.max(0, forks.length - MAX_FORKS_DRAWN),
      workingHeads: [...new Set(forks.map((f) => f.headId).filter((h): h is string => !!h))],
      driving: this.drivingEl ? { region: this.drivingEl.dataset.region ?? null, label: this.drivingEl.dataset.driving ?? "" } : null,
    };
  }

  private emitState(): void {
    const cb = this.opts.onState;
    if (!cb) return;
    const s = this.state();
    const key = JSON.stringify(s);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    cb(s);
  }

  private stats(): PresenceStats {
    const s = this.snake;
    return {
      drawMs: this.stat.drawMs,
      frameMs: this.stat.frameMs,
      drawMaxMs: this.stat.drawMax,
      drawOverBudget: this.stat.over,
      frames: this.stat.frames,
      running: !!this.raf,
      head: { x: s.hx, y: s.hy, heading: s.heading, scale: s.scale, alpha: s.alpha },
      live: { tweens: this.tweens.size, ghosts: this.ghosts.size + this.holdGhosts.size, holds: this.holds.size, rings: this.rings.length, forks: this.forks.size, scans: this.scans.length, idleMs: this.clock.now() - this.lastActivity, current: this.current ? this.current.item.ev.verb : null, waiting: this.waiting, pumping: this.pumping },
      reduced: this.reduced(),
      captionsOff: this.captionsOff(),
    };
  }
}
