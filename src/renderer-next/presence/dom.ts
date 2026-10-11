// DOM side of the presence: resolving targets through data attributes (§6.5.1), the rect cache
// for FLIP and ghosts (§6.5.2), visual clones that look identical outside their island, and
// "holds" — CSS rules that keep the before-picture on screen until the snake gets there. Holds are
// selector based (adopted stylesheet), so they survive React re-rendering or re-creating the node.
import type { PresenceTarget, RectLike } from "./types";
import { rectOf, sameRect } from "./math";

const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

/** The selector that finds a target (null for el / rect / point targets). */
export function selectorFor(t: PresenceTarget): string | null {
  if (t.clipId) return `[data-clip-id="${esc(t.clipId)}"]`;
  if (t.mediaId) return `[data-media-id="${esc(t.mediaId)}"]`;
  if (t.jobId) return `[data-job-id="${esc(t.jobId)}"]`;
  if (t.gazeId) return `[data-gaze-frame="${esc(t.gazeId)}"]`;
  if (t.field) return `[data-inspector-field="${esc(t.field)}"]`;
  if (t.shotId) return `[data-shot-id="${esc(t.shotId)}"]`;
  if (t.noteId) return `[data-note-id="${esc(t.noteId)}"]`;
  if (t.approvalId) return `[data-approval-id="${esc(t.approvalId)}"]`;
  if (t.trackId) return `[data-track-id="${esc(t.trackId)}"]`;
  if (t.region === "viewer") return `[data-region="viewer"] [data-frame]`;
  if (t.region === "ruler") return `[data-region="ruler"]`;
  if (t.region) return `[data-region="${esc(t.region)}"]`;
  if (t.selector) return t.selector;
  return null;
}

/** Stable key for caches and holds. */
export function keyFor(t: PresenceTarget): string | null {
  if (t.clipId) return `clip:${t.clipId}`;
  if (t.mediaId) return `media:${t.mediaId}`;
  if (t.jobId) return `job:${t.jobId}`;
  if (t.gazeId) return `gaze:${t.gazeId}`;
  if (t.field) return `field:${t.field}`;
  if (t.shotId) return `shot:${t.shotId}`;
  if (t.noteId) return `note:${t.noteId}`;
  if (t.approvalId) return `approval:${t.approvalId}`;
  if (t.trackId) return `track:${t.trackId}`;
  if (t.region) return `region:${t.region}`;
  if (t.selector) return `sel:${t.selector}`;
  return null;
}

/** Fallback chains for regions whose markup differs between the old and the new renderer. */
const FALLBACKS: Record<string, string[]> = {
  viewer: ['[data-region="viewer"] [data-frame]', '[data-region="viewer"] .preview-box', ".preview-box", '[data-region="viewer"]'],
  ruler: ['[data-region="ruler"]', "[data-ruler]", ".ruler"],
};

export function resolveEl(root: ParentNode, t: PresenceTarget | undefined | null): Element | null {
  if (!t) return null;
  if (t.el) return t.el.isConnected ? t.el : null;
  const chain = !t.clipId && !t.mediaId && !t.jobId && !t.gazeId && !t.field && !t.shotId && !t.noteId && !t.approvalId && !t.trackId && t.region && FALLBACKS[t.region];
  const sels = chain || [selectorFor(t)];
  for (const sel of sels) {
    if (!sel) continue;
    try {
      const el = root.querySelector(sel) ?? (root !== document ? document.querySelector(sel) : null);
      if (el) return el;
    } catch {
      return null;
    }
  }
  return null;
}

export function resolveRect(root: ParentNode, t: PresenceTarget | undefined | null): RectLike | null {
  if (!t) return null;
  if (t.rect) return t.rect;
  if (t.point) return { left: t.point.x, top: t.point.y, width: 0, height: 0 };
  const el = resolveEl(root, t);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width || r.height ? rectOf(r) : null;
}

/** Nearest scrolling ancestor (or [data-scroll]) — offscreen checks and «Следить». */
export function scrollParent(el: Element): HTMLElement | null {
  let p = el.parentElement;
  while (p && p !== document.body) {
    if (p.hasAttribute("data-scroll")) return p;
    const cs = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(cs.overflowX + cs.overflowY) && (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)) return p;
    p = p.parentElement;
  }
  return null;
}

/** The island an element lives in (driving state, label avoidance, ring clipping). */
export function islandOf(el: Element | null): HTMLElement | null {
  return (el?.closest("[data-island], .g-island") as HTMLElement | null) ?? null;
}

// ── rect cache ──────────────────────────────────────────────────────────────────────────────

interface CacheEntry {
  cur: RectLike;
  prev: RectLike | null;
  /** the element itself: a removed clip's ghost is cloned from the detached node */
  el: Element;
}

const CACHE_SELECTOR = "[data-clip-id], [data-media-id], [data-gaze-frame], [data-job-id]";

function cacheKey(el: Element): string | null {
  const h = el as HTMLElement;
  const d = h.dataset;
  if (d.clipId) return `clip:${d.clipId}`;
  if (d.mediaId) return `media:${d.mediaId}`;
  if (d.gazeFrame) return `gaze:${d.gazeFrame}`;
  if (d.jobId) return `job:${d.jobId}`;
  return null;
}

/**
 * Two generations per element: when a snapshot sees a new rect, the old one becomes `prev`. The
 * "before" of an edit is then whichever cached rect differs from what the DOM shows now, so it
 * does not matter whether snapshot() ran before or after the commit that moved the clip.
 */
export class RectCache {
  private map = new Map<string, CacheEntry>();

  snapshot(root: ParentNode): void {
    const seen = new Set<string>();
    root.querySelectorAll(CACHE_SELECTOR).forEach((el) => {
      const k = cacheKey(el);
      if (!k || seen.has(k)) return;
      seen.add(k);
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const rect = rectOf(r);
      const e = this.map.get(k);
      if (!e) this.map.set(k, { cur: rect, prev: null, el });
      else {
        e.el = el;
        if (!sameRect(e.cur, rect)) {
          e.prev = e.cur;
          e.cur = rect;
        }
      }
    });
    // keep removed elements for ghosts (swallow), but only for a while
    if (this.map.size > 4000) this.map.clear();
  }

  /** The rect before the latest change, given the rect the DOM shows now (null = unknown). */
  before(key: string, now: RectLike | null): RectLike | null {
    const e = this.map.get(key);
    if (!e) return null;
    if (!now) return e.cur; // element is gone: its last known rect (removal ghost)
    if (!sameRect(e.cur, now)) return e.cur;
    return e.prev;
  }

  last(key: string): RectLike | null {
    return this.map.get(key)?.cur ?? null;
  }

  element(key: string): Element | null {
    return this.map.get(key)?.el ?? null;
  }

  /** After an action played, the current picture is the new baseline. */
  settle(key: string, now: RectLike): void {
    const e = this.map.get(key);
    if (e) {
      e.cur = now;
      e.prev = null;
    }
  }
}

// ── visual clones ───────────────────────────────────────────────────────────────────────────

const COPY = [
  "display", "box-sizing", "position", "left", "top", "right", "bottom", "width", "height", "min-width", "min-height",
  "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius",
  "background-color", "background-image", "background-size", "background-position", "background-repeat", "background-clip",
  "color", "font-family", "font-size", "font-weight", "font-style", "font-variation-settings", "font-feature-settings", "line-height", "letter-spacing", "text-align", "text-transform", "white-space", "text-overflow", "overflow", "overflow-x", "overflow-y",
  "opacity", "box-shadow", "flex-direction", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis", "align-items", "align-self", "justify-content", "gap", "column-gap", "row-gap",
  "grid-template-columns", "grid-template-rows", "grid-column", "grid-row", "place-items",
  "transform", "transform-origin", "object-fit", "object-position", "filter", "mix-blend-mode", "z-index", "inset", "vertical-align",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "mask-image", "mask-size", "mask-repeat", "mask-position", "-webkit-mask-image", "-webkit-mask-size", "-webkit-mask-repeat", "-webkit-mask-position",
];

const STRIP = ["id", "data-clip-id", "data-media-id", "data-track-id", "data-gaze-frame", "data-job-id", "data-inspector-field", "data-region", "data-island", "data-presence-nest", "tabindex", "role", "aria-selected", "aria-label", "draggable"];

/**
 * A detached copy of `el` that looks the same anywhere: computed styles are inlined (ancestor
 * selectors no longer apply outside the island), ids and data attributes are stripped so holds do
 * not hide the ghost, <canvas>/<video> are painted into a canvas. Pseudo-elements are not copied.
 */
export function cloneVisual(el: Element, maxNodes = 160): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  const src: Element[] = [el, ...Array.from(el.querySelectorAll("*"))];
  const dst: Element[] = [clone, ...Array.from(clone.querySelectorAll("*"))];
  const n = Math.min(src.length, dst.length, maxNodes);
  for (let i = 0; i < n; i++) {
    const s = src[i], d = dst[i] as HTMLElement | SVGElement;
    const cs = getComputedStyle(s);
    const st = d.style;
    for (const p of COPY) {
      const v = cs.getPropertyValue(p);
      if (v) st.setProperty(p, v);
    }
    st.setProperty("transition", "none");
    st.setProperty("animation", "none");
    for (const a of STRIP) d.removeAttribute(a);
    for (const a of Array.from(d.attributes)) if (a.name.startsWith("data-presence")) d.removeAttribute(a.name);
    if (s instanceof HTMLCanvasElement || s instanceof HTMLVideoElement) {
      const c = document.createElement("canvas");
      const w = s instanceof HTMLVideoElement ? s.videoWidth || s.clientWidth : s.width;
      const h = s instanceof HTMLVideoElement ? s.videoHeight || s.clientHeight : s.height;
      c.width = Math.max(1, w);
      c.height = Math.max(1, h);
      try {
        c.getContext("2d")?.drawImage(s, 0, 0, c.width, c.height);
      } catch {
        /* tainted: keep the empty canvas */
      }
      for (const p of COPY) {
        const v = cs.getPropertyValue(p);
        if (v) c.style.setProperty(p, v);
      }
      d.replaceWith(c);
    }
  }
  for (let i = n; i < dst.length; i++) for (const a of STRIP) dst[i].removeAttribute(a);
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("inert", "");
  return clone;
}

// ── holds ───────────────────────────────────────────────────────────────────────────────────

export type HoldKind = "hide" | "clip" | "petrify";

const HOLD_CSS: Record<HoldKind, string> = {
  hide: "visibility: hidden !important;",
  clip: "clip-path: inset(0 100% 0 0) !important;",
  petrify: "visibility: hidden !important;",
};

/** Selector-based CSS that hides elements until their choreography reveals them. */
export class Holds {
  private sheet: CSSStyleSheet | null = null;
  private rules = new Map<string, { selector: string; kind: HoldKind; until: number }>();
  private dirty = false;

  constructor() {
    try {
      this.sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
    } catch {
      this.sheet = null;
    }
  }

  has(key: string): boolean {
    return this.rules.has(key);
  }

  set(key: string, selector: string, kind: HoldKind, until: number): void {
    this.rules.set(key, { selector, kind, until });
    this.dirty = true;
    this.flush();
  }

  release(key: string): void {
    if (this.rules.delete(key)) {
      this.dirty = true;
      this.flush();
    }
  }

  /** Safety valve: nothing is held longer than its deadline. */
  expire(now: number): void {
    for (const [k, r] of this.rules) if (r.until <= now) {
      this.rules.delete(k);
      this.dirty = true;
    }
    this.flush();
  }

  clear(): void {
    this.rules.clear();
    this.dirty = true;
    this.flush();
  }

  get size(): number {
    return this.rules.size;
  }

  private flush(): void {
    if (!this.dirty || !this.sheet) return;
    this.dirty = false;
    let css = "";
    for (const r of this.rules.values()) css += `${r.selector}{${HOLD_CSS[r.kind]}}\n`;
    try {
      this.sheet.replaceSync(css);
    } catch {
      /* invalid selector from a caller: drop all to stay safe */
      this.rules.clear();
      this.sheet.replaceSync("");
    }
  }

  destroy(): void {
    if (!this.sheet) return;
    const s = this.sheet;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s);
    this.sheet = null;
  }
}
