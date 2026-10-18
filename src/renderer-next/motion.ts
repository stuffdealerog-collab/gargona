// Motion presets at run time (note 27 §1.3, §6.3, rules Х1–Х5). The tokens in styles/tokens.css shorten
// everything written with --dur-*; this governor holds the presets' ceilings for the rest — CSS
// animations and transitions with their own durations, on elements and on their ::before / ::after:
//   • «Студийный»: no animation or transition runs longer than 400 ms (its active duration is cut to the
//     ceiling; iterations keep their count, each gets shorter). Opacity-only animations are left alone:
//     a change of opacity is not motion, and one may hold a state on purpose;
//   • «Выкл» (the preset, or the system's reduced motion while nothing is chosen): only opacity changes,
//     in ≤ 120 ms (§1.3, §5.6). An opacity-only animation is cut to 120 ms of activity — its delay stays,
//     so a state held «then faded» keeps its hold when the hold is written as a delay (timeline.css
//     .tl-look); any other animation or transition jumps to its end at once (finish());
//   • infinite loops are not touched: shortening a slow loop would make it flicker; the loops go away
//     with the anti-chaos cleanup (ВЗ.3b), and «Выкл» stops them in CSS;
//   • the boot intro (#g-boot, «Интро — оставить») and anything under [data-motion-exempt] keep their timing.
// New animations are caught on `animationstart` / `transitionrun` (capture, document-wide); choosing a
// preset applies it at once to everything already running (document.getAnimations()).
// JS animations go through animateCapped(), which applies the same rules (future peaks, ВЗ.8).
// Single-modifier skip (§2.4): a lone press and release of Shift, Ctrl or Alt finishes the peak that is
// running ([data-peak] animations and the snake's queue) and does nothing else. A click or a turn of
// the wheel in between (Ctrl+wheel zooms the timeline, Shift+wheel scrolls it) makes it a chord.

export type MotionPreset = "studio" | "full" | "reduce";

/** Longest animation each preset allows (ms); «Обычный» caps peaks at 1.2 s in its tokens, not here. */
export const MOTION_CEILING: Record<MotionPreset, number | null> = { studio: 400, full: null, reduce: 120 };

const EXEMPT = "#g-boot, [data-motion-exempt]";

/** Indicators without a percent (the register's «progress» rows): ≤ 5 s by their own count (ВЗ.3b). */
const PROGRESS_ANIMATIONS = new Set(["g-slit", "gb-spin", "gs-ind", "gs-ring-turn"]);

/** The preset on <html>, or null before the theme sync wrote one. */
export function currentPreset(root: HTMLElement = document.documentElement): MotionPreset | null {
  const m = root.dataset.motion;
  return m === "studio" || m === "full" || m === "reduce" ? m : null;
}

/** The preset in force: the one on <html>, else «Выкл» when the system asks for reduced motion. */
export function activePreset(): MotionPreset | null {
  const p = currentPreset();
  if (p) return p;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduce" : null;
}

/** The ceiling in force now (ms), or null when there is none. */
export function motionCeiling(): number | null {
  const p = activePreset();
  return p ? MOTION_CEILING[p] : null;
}

/**
 * True when the animation changes only opacity. A change of opacity is not motion (§6.3: «Выкл» keeps
 * it, shortened), and an opacity animation may hold a state for a while on purpose.
 */
export function opacityOnly(a: Animation): boolean {
  const tr = a as Animation & { transitionProperty?: string };
  if (typeof tr.transitionProperty === "string") return tr.transitionProperty === "opacity";
  const eff = a.effect as KeyframeEffect | null;
  if (!eff || typeof eff.getKeyframes !== "function") return false;
  const props = new Set<string>();
  for (const k of eff.getKeyframes()) for (const p of Object.keys(k)) if (!["offset", "computedOffset", "easing", "composite"].includes(p)) props.add(p);
  return props.size > 0 && [...props].every((p) => p === "opacity");
}

/**
 * Applies a ceiling to one animation; returns true when it changed it. A ceiling at or below «Выкл»'s
 * (120 ms) means «Выкл»: opacity-only animations are cut to the ceiling (delay kept, iterations kept),
 * all others finish at once. A higher ceiling («Студийный») cuts every animation but opacity-only ones.
 * Infinite and finished animations are left alone.
 */
export function capAnimation(a: Animation, cap: number): boolean {
  const eff = a.effect;
  if (!eff || a.playState === "finished") return false;
  const t = eff.getTiming();
  const iterations = typeof t.iterations === "number" ? t.iterations : 1;
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  const duration = typeof t.duration === "number" ? t.duration : Number(t.duration) || 0;
  const off = cap <= (MOTION_CEILING.reduce as number);
  // An indicator without a percent is progress, not a peak: «Студийный» keeps its ≤ 5 s (Х3), squeezing it
  // into 400 ms would make it flicker; «Выкл» still ends it at once (its CSS makes it a still line).
  if (!off && PROGRESS_ANIMATIONS.has((a as Animation & { animationName?: string }).animationName || "")) return false;
  const fade = opacityOnly(a);
  if (!off && fade) return false;
  if (off && !fade) {
    try {
      a.finish();
      return true;
    } catch {
      return false;
    }
  }
  if (duration * iterations <= cap + 0.5) return false;
  eff.updateTiming({ duration: Math.max(0, cap / iterations) });
  return true;
}

function exempt(a: Animation): boolean {
  const eff = a.effect as KeyframeEffect | null;
  const t = eff && "target" in eff ? (eff.target as Element | null) : null;
  return !!t && !!t.closest?.(EXEMPT);
}

/** Applies the ceiling to every animation running in the document now (a preset just chosen). */
function capRunning(doc: Document, cap: number): number {
  let n = 0;
  const all = typeof doc.getAnimations === "function" ? doc.getAnimations() : [];
  for (const a of all) if (!exempt(a) && capAnimation(a, cap)) n++;
  return n;
}

let installed = false;
let capped = 0;

/** How many animations the governor shortened or finished since start (tests). */
export function governorStats(): { capped: number; installed: boolean } {
  return { capped, installed };
}

/** Starts the governor once per document (theme.ts calls it with the theme sync). */
export function startMotionGovernor(doc: Document = document): void {
  if (installed || typeof doc.addEventListener !== "function") return;
  installed = true;
  const onStart = (e: Event) => {
    const cap = motionCeiling();
    if (cap === null) return;
    const el = e.target;
    if (!(el instanceof Element) || el.closest(EXEMPT)) return;
    // the element's own animations and its pseudo-elements' (their events fire on the element; a
    // pseudo-element's effect has the element as its target): descendants report their own
    for (const a of el.getAnimations({ subtree: true })) {
      const eff = a.effect as KeyframeEffect | null;
      if (!eff || eff.target !== el) continue;
      if (capAnimation(a, cap)) capped++;
    }
  };
  doc.addEventListener("animationstart", onStart, true);
  doc.addEventListener("transitionrun", onStart, true);
  doc.addEventListener("keydown", onModifierDown, true);
  doc.addEventListener("keyup", onModifierUp, true);
  doc.addEventListener("pointerdown", breakLone, true);
  doc.addEventListener("wheel", breakLone, { capture: true, passive: true });
  // A preset chosen while something runs applies to it at once.
  if (typeof MutationObserver === "function") {
    new MutationObserver(() => {
      const cap = motionCeiling();
      if (cap !== null) capped += capRunning(doc, cap);
    }).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  }
}

/** element.animate() under the preset's rules; «Выкл» keeps only an opacity change. */
export function animateCapped(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes, options: KeyframeAnimationOptions): Animation {
  const cap = motionCeiling();
  const a = el.animate(keyframes, options);
  if (cap !== null && !el.closest(EXEMPT)) capAnimation(a, cap);
  return a;
}

// ───────────────────────────── single-modifier skip ─────────────────────────────

const MODS = new Set(["Shift", "Control", "Alt", "Meta"]);
let lone: string | null = null;
const skipHandlers = new Set<() => void>();

function breakLone() {
  lone = null;
}

/** Something that can finish its running peak at once (the snake's queue registers here). */
export function onPeakSkip(fn: () => void): () => void {
  skipHandlers.add(fn);
  return () => skipHandlers.delete(fn);
}

/** Finishes every running peak: [data-peak] animations jump to their end, registered skippers run. */
export function skipPeaks(doc: Document = document): number {
  let n = 0;
  for (const el of doc.querySelectorAll("[data-peak]")) {
    for (const a of el.getAnimations({ subtree: true })) {
      try {
        a.finish();
        n++;
      } catch {
        /* infinite: cannot finish */
      }
    }
  }
  for (const fn of skipHandlers) {
    try {
      fn();
      n++;
    } catch {
      /* a skipper failed: the others still run */
    }
  }
  return n;
}

function onModifierDown(e: KeyboardEvent) {
  if (MODS.has(e.key) && !e.repeat && !lone) lone = e.key;
  else if (!MODS.has(e.key)) lone = null; // a chord, not a lone modifier
}
function onModifierUp(e: KeyboardEvent) {
  if (lone && e.key === lone) {
    lone = null;
    skipPeaks();
  } else if (!MODS.has(e.key)) lone = null;
}
