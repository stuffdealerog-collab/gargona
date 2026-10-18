// Launch intro, React side (DESIGN §5.1). The boot snippet in index.html (boot.ts → boot-snippet.html)
// paints the whole 0–2150 ms choreography in CSS before React exists. <Intro> adopts that DOM:
//   · any key or click skips to 2150 ms (the resolved lock-up);
//   · at 2150 ms (and once `ready`) it hands off: the lock-up flies into the shared-element target
//     (the Home rail logo or the onboarding nest, 400 ms --ease-in-out) while the floor fades away;
//   · later launches (`full={false}`) draw only the mark in 500 ms, or show nothing if the app was
//     ready within 300 ms; reduced motion shows the static lock-up, then a 600 ms cross-fade.
// It renders nothing itself. With `replay`, it inserts the same markup (playground, Help › replay).
// motion-id (file): intro — note 27 «Интро — оставить» (every .animate() here is part of it).
//
//   <Intro full={!prefs.welcomed} ready={booted} onHandoff={() => setShowHome(true)} onDone={…} />
//   …and mark the landing spot:  <Mark data-intro-target="mark" …/>  <Wordmark data-intro-target="word" …/>
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { BOOT_HANDOFF, BOOT_ROOT_ID, BOOT_T, bootIntroMarkup } from "./boot";
import { isReducedMotion } from "../theme";

export interface IntroTarget {
  /** the <svg> of a <Mark> (or any element) the intro mark lands on */
  mark?: Element | null;
  /** the wordmark the intro wordmark lands on; without it the intro wordmark fades out */
  word?: Element | null;
}

export interface IntroProps {
  /** First run: the full 2.6 s choreography. Later launches: a 500 ms mark (or nothing when the app is ready within 300 ms). */
  full: boolean;
  /** The screen underneath can be revealed (default true). Until then the intro holds its resolved frame. */
  ready?: boolean;
  /** Shared-element target of the fly-out. Default: [data-intro-target="mark"] and [data-intro-target="word"]. */
  target?: () => IntroTarget | Element | null;
  /**
   * ≈1850 ms (or at a skip): mount the next screen NOW, hidden under the floor, so the 2150 ms hand-off
   * has no main-thread hitch. Hold its entrance until onHandoff. Optional: without it, onHandoff mounts.
   */
  onPrepare?: () => void;
  /** The reveal starts (2150 ms, or right after a skip): start the staggered entrance underneath. */
  onHandoff?: () => void;
  /** The intro is gone and its DOM removed. */
  onDone?: () => void;
  /** Insert the boot markup when index.html has none (playground, «Посмотреть интро ещё раз»). */
  replay?: boolean;
  /** Any key or click skips (default true). */
  skippable?: boolean;
}

type Phase = "idle" | "playing" | "holding" | "leaving" | "done";

const EASE_IN_OUT = "cubic-bezier(.65,0,.35,1)";
const FLY_MS = 420;
/** the wordmark leaves before the flight when it has no landing spot */
const WORD_OUT_MS = 100;
/** the floor stays opaque until the mark is this far along its path, so nothing it passes shows */
const FLOOR_HOLD = 0.55;

/** Pending removal after an unmount; a remount within the same tick (StrictMode) cancels it. */
let pendingRemoval: number | undefined;

/** Opened by Gargona-Setup: the intro continues from the Setup's last frame (boot.ts BOOT_HANDOFF). */
const fromInstaller = () => document.documentElement.dataset.introFrom === "installer";

function bootRoot(): HTMLElement | null {
  return document.getElementById(BOOT_ROOT_ID);
}

/** Remove the boot intro immediately (error boundaries, tests). */
export function dismissBootIntro(): void {
  bootRoot()?.remove();
  document.getElementById("g-boot-style")?.remove();
  delete document.documentElement.dataset.intro;
}

/** True while the boot intro is on screen. */
export function isBootIntroActive(): boolean {
  return !!bootRoot();
}

function insertMarkup(): HTMLElement | null {
  const tpl = document.createElement("template");
  tpl.innerHTML = bootIntroMarkup();
  document.body.append(tpl.content);
  return bootRoot();
}

/** The 24-unit coil box of a <Mark> svg (a crowned mark has a larger viewBox), in client px. */
function coilBox(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  if (el instanceof SVGSVGElement && el.viewBox?.baseVal && el.viewBox.baseVal.width) {
    const vb = el.viewBox.baseVal;
    const k = r.width / vb.width;
    return new DOMRect(r.left + (0 - vb.x) * k, r.top + (0 - vb.y) * k, 24 * k, 24 * k);
  }
  return r;
}

function resolveTarget(fn?: IntroProps["target"]): IntroTarget {
  const got = fn?.();
  if (got instanceof Element) return { mark: got };
  if (got) return got;
  return {
    mark: document.querySelector('[data-intro-target="mark"]'),
    word: document.querySelector('[data-intro-target="word"]'),
  };
}

const visible = (el: Element | null | undefined): el is Element => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};

const nextFrames = (n = 2) =>
  new Promise<void>((res) => {
    const step = (k: number) => (k <= 0 ? res() : requestAnimationFrame(() => step(k - 1)));
    step(n);
  });

class IntroController {
  private phase: Phase = "idle";
  private root: HTMLElement | null = null;
  private timers: number[] = [];
  private hidden: { el: HTMLElement | SVGElement; v: string }[] = [];
  private ready = true;
  private waitingReady = false;
  private shortStart = 0;
  private prepared = false;
  private props: RefObject<IntroProps>;

  constructor(props: RefObject<IntroProps>) {
    this.props = props;
    this.ready = props.current.ready ?? true;
  }

  start() {
    window.clearTimeout(pendingRemoval);
    pendingRemoval = undefined;
    const p = this.props.current;
    let root = bootRoot();
    if (!root && p.replay) root = insertMarkup();
    if (!root) {
      this.phase = "done";
      p.onHandoff?.();
      p.onDone?.();
      return;
    }
    this.root = root;
    const html = document.documentElement;
    const reduce = isReducedMotion();
    if (!p.full) {
      // later launch: nothing at all when the app is ready almost at once
      if (performance.now() < 300 && this.ready && !p.replay) {
        this.phase = "playing";
        this.leave(true);
        return;
      }
      if (html.dataset.intro !== "short") html.dataset.intro = "short";
    } else if (html.dataset.intro === "short") {
      delete html.dataset.intro;
    }
    this.shortStart = performance.now();
    this.phase = "playing";
    if (p.skippable !== false) {
      window.addEventListener("keydown", this.onKey, true);
      window.addEventListener("pointerdown", this.onPointer, true);
    }
    const t = this.elapsed();
    const handoff = p.full && fromInstaller();
    const total = reduce ? 700 : handoff ? BOOT_HANDOFF.hold : p.full ? BOOT_T.hold : BOOT_T.short;
    // the next screen mounts under the floor while the tagline fades in (compositor-only animations)
    this.later(Math.max(0, (p.full && !reduce ? (handoff ? BOOT_HANDOFF.line : BOOT_T.line) : total) - t), () => this.prepare());
    this.later(Math.max(0, total - t), () => this.reachHold());
  }

  private prepare() {
    if (this.prepared) return;
    this.prepared = true;
    this.props.current.onPrepare?.();
  }

  setReady(r: boolean) {
    this.ready = r;
    if (r && this.waitingReady) {
      this.waitingReady = false;
      this.leave();
    }
  }

  /** ms into the choreography (the master --gb-p animation's clock, which includes its delay). */
  private elapsed(): number {
    const p = this.props.current;
    if (!p.full) return performance.now() - this.shortStart;
    const anim = this.root?.getAnimations().find((a) => (a as CSSAnimation).animationName?.startsWith("gb-p"));
    const ct = anim?.currentTime;
    return typeof ct === "number" ? ct : performance.now();
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private onKey = (e: KeyboardEvent) => {
    if (this.phase !== "playing" && this.phase !== "holding") return;
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    if (!e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
    }
    this.skip();
  };

  private onPointer = (e: PointerEvent) => {
    if (this.phase !== "playing" && this.phase !== "holding") return;
    e.preventDefault();
    e.stopPropagation();
    this.skip();
  };

  /** Jump to the resolved frame (2150 ms), then leave as soon as the app is ready. */
  skip() {
    if (!this.root || (this.phase !== "playing" && this.phase !== "holding")) return;
    const p = this.props.current;
    const to = p.full && fromInstaller() ? BOOT_HANDOFF.hold : p.full ? BOOT_T.hold : BOOT_T.short;
    for (const a of this.root.getAnimations({ subtree: true })) {
      try {
        const end = a.effect?.getComputedTiming().endTime;
        a.currentTime = typeof end === "number" ? Math.min(to, end) : to;
      } catch {
        /* a finished animation can refuse seeking; harmless */
      }
    }
    this.clearTimers();
    this.prepare();
    this.reachHold();
  }

  private reachHold() {
    if (this.phase !== "playing" && this.phase !== "holding") return;
    this.phase = "holding";
    if (!this.ready) {
      this.waitingReady = true;
      return;
    }
    this.leave();
  }

  private async leave(instant = false) {
    const root = this.root;
    if (!root || this.phase === "leaving" || this.phase === "done") return;
    this.phase = "leaving";
    this.detach();
    root.dataset.leaving = "";
    const p = this.props.current;
    this.prepare();
    p.onHandoff?.();
    const reduce = isReducedMotion();
    if (instant) {
      await root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "linear", fill: "forwards" }).finished.catch(() => undefined);
      this.finish();
      return;
    }
    if (reduce || !p.full) {
      await root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduce ? 600 : 260, easing: "ease-in-out", fill: "forwards" }).finished.catch(() => undefined);
      this.finish();
      return;
    }
    // let React commit whatever onHandoff mounted, so the target exists and has its final rect
    await nextFrames(2);
    if (this.phase !== "leaving") return;
    const landed = await this.fly(root);
    this.finish();
    if (landed) this.crownIn(landed);
  }

  /** §5.1 / §5.3: after the landing, the target's crown ticks come in one by one (40 ms stagger). */
  private crownIn(mark: Element) {
    if (isReducedMotion()) return;
    mark.querySelectorAll<SVGElement>(".g-crown-tick").forEach((tick, i) => {
      tick.style.transformBox = "fill-box";
      tick.style.transformOrigin = "50% 50%";
      tick.animate([{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: i * 40, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" });
    });
  }

  /** The hand-off flight. Returns the mark it landed on (or null when there was nowhere to land). */
  private async fly(root: HTMLElement): Promise<Element | null> {
    const q = <T extends Element>(s: string) => root.querySelector<T>(s);
    const lock = q<HTMLElement>(".gb-lockup");
    const mark = q<SVGSVGElement>(".gb-mark");
    const word = q<HTMLElement>(".gb-word");
    const line = q<HTMLElement>(".gb-line");
    const bg = q<HTMLElement>(".gb-bg");
    const bloom = q<HTMLElement>(".gb-bloom");
    const eye = q<SVGPathElement>(".gb-eye");
    const opts = (duration: number, easing = EASE_IN_OUT): KeyframeAnimationOptions => ({ duration, easing, fill: "forwards" });
    const anims: Animation[] = [];
    if (line) anims.push(line.animate([{ opacity: 1 }, { opacity: 0 }], opts(160, "ease-in")));
    if (bloom) anims.push(bloom.animate([{ opacity: getComputedStyle(bloom).opacity }, { opacity: 0 }], opts(240, "ease-in")));
    const tg = resolveTarget(this.props.current.target);
    let landed: Element | null = null;
    if (lock && mark && visible(tg.mark)) {
      landed = tg.mark;
      const wordTarget = visible(tg.word) ? tg.word : null;
      // no landing spot for the wordmark: it leaves first, so it never rides over the next screen
      if (word && !wordTarget) {
        await word.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-6px)" }], opts(WORD_OUT_MS, "ease-in")).finished.catch(() => undefined);
        if (this.phase !== "leaving") return null;
      }
      const from = mark.getBoundingClientRect();
      const to = coilBox(tg.mark);
      const lr = lock.getBoundingClientRect();
      const s = to.width / from.width;
      const dx = to.left + to.width / 2 - (from.left + from.width / 2);
      const dy = to.top + to.height / 2 - (from.top + from.height / 2);
      lock.style.transformOrigin = `${from.left + from.width / 2 - lr.left}px ${from.top + from.height / 2 - lr.top}px`;
      this.hide(tg.mark);
      if (wordTarget) this.hide(wordTarget);
      // an arc, not a line: rise first, then glide across, so the mark clears titles and rail items
      const frames: Keyframe[] = [];
      const N = 14;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const u = 1 - t;
        const x = t * t * dx; // control point (0, dy): vertical first
        const y = 2 * u * t * dy + t * t * dy;
        frames.push({ offset: t, transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(1 + (s - 1) * t).toFixed(4)})` });
      }
      anims.push(lock.animate(frames, opts(FLY_MS)));
      anims.push(mark.animate([{ color: getComputedStyle(mark).color }, { color: getComputedStyle(tg.mark).color }], opts(FLY_MS)));
      // the slit is only drawn on marks of 32 px and up
      const keepEye = to.width >= 32 && !!tg.mark.querySelector("[data-eye]");
      if (eye && !keepEye) anims.push(eye.animate([{ opacity: 1 }, { opacity: 0 }], opts(200, "ease-in")));
      if (word && wordTarget) anims.push(word.animate([{ color: getComputedStyle(word).color }, { color: getComputedStyle(wordTarget).color }], opts(FLY_MS)));
      // the floor stays until the mark is most of the way there: nothing it flies over is visible yet
      if (bg) anims.push(bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: FLY_MS * FLOOR_HOLD, easing: "ease-out", fill: "forwards" }));
    } else {
      if (lock) anims.push(lock.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }], opts(320, "ease-in")));
      if (bg) anims.push(bg.animate([{ opacity: 1 }, { opacity: 0 }], opts(FLY_MS)));
    }
    await Promise.all(anims.map((a) => a.finished.catch(() => undefined)));
    return landed;
  }

  private hide(el: Element) {
    if (el instanceof HTMLElement || el instanceof SVGElement) {
      this.hidden.push({ el, v: el.style.visibility });
      el.style.visibility = "hidden";
    }
  }

  private finish() {
    if (this.phase === "done") return;
    this.phase = "done";
    for (const h of this.hidden) h.el.style.visibility = h.v;
    this.hidden = [];
    this.root?.remove();
    document.getElementById("g-boot-style")?.remove();
    delete document.documentElement.dataset.intro;
    this.root = null;
    this.props.current.onDone?.();
  }

  private clearTimers() {
    this.timers.forEach((t) => window.clearTimeout(t));
    this.timers = [];
  }

  private detach() {
    this.clearTimers();
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("pointerdown", this.onPointer, true);
  }

  dispose() {
    this.detach();
    if (this.phase === "done") return;
    for (const h of this.hidden) h.el.style.visibility = h.v;
    this.hidden = [];
    // StrictMode remounts at once and re-adopts the same DOM; a real unmount removes it
    window.clearTimeout(pendingRemoval);
    pendingRemoval = window.setTimeout(() => {
      pendingRemoval = undefined;
      dismissBootIntro();
    }, 0);
  }
}

/**
 * Adopts the boot intro painted by index.html and hands off to the app. Renders nothing.
 * Mount it once at the root, next to the first screen (onboarding or Home).
 */
export function Intro(props: IntroProps) {
  const latest = useRef(props);
  latest.current = props;
  const ctl = useRef<IntroController | null>(null);
  useLayoutEffect(() => {
    const c = new IntroController(latest);
    ctl.current = c;
    c.start();
    return () => {
      c.dispose();
      if (ctl.current === c) ctl.current = null;
    };
  }, []);
  useEffect(() => {
    ctl.current?.setReady(props.ready ?? true);
  }, [props.ready]);
  return null;
}
