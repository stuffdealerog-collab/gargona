// The nest (§6.2): the titlebar mark IS the snake while Claude is idle. When Claude starts, the
// canvas snake is born on the mark's arc and the SVG body unwinds head-first (240 ms); when the
// queue empties it coils back tail-first (300 ms) and the mark blinks once (160 ms).
//
//   const coil = useCoil();
//   <Mark ref={coil.ref} coilable size={18} />
//   const pts = coil.points(28);      // client px, snout first → seed the canvas snake
//   await coil.uncoil();              // SVG body disappears as the canvas body takes over
//   … later …
//   await coil.coil();                // body lays back into the G, then blinks
import { useMemo, useRef, type RefObject } from "react";
import { centrelinePoints, type Pt } from "./geometry";
import { isReducedMotion } from "../theme";

export interface CoilApi {
  /** Client-space points along the mark's centreline, snout first (index 0 = head). */
  points(count?: number): Pt[];
  /** Hide the body from the head toward the tail (default 240 ms). Resolves when hidden. */
  uncoil(duration?: number): Promise<void>;
  /** Lay the body back from the tail to the head (default 300 ms), then blink once. */
  coil(duration?: number, opts?: { blink?: boolean }): Promise<void>;
  /** Eye scaleY 1 → 0.1 → 1 over 160 ms (a small nod when the eye is not drawn). */
  blink(): Promise<void>;
  /** 0 = coiled (whole mark visible) … 1 = gone (the canvas snake is out). */
  progress(): number;
}

const EASE_IN_OUT = "cubic-bezier(.65,0,.35,1)";

/** Points along a rendered mark, in client coordinates. Works on any <Mark> svg element. */
export function markPointsInClient(svg: SVGSVGElement, count = 28): Pt[] {
  const ctm = svg.getScreenCTM();
  const pts = centrelinePoints(count, "head", Number(svg.dataset.size) <= 24 ? "s" : "l");
  if (!ctm) return pts;
  return pts.map((p) => {
    const q = new DOMPoint(p.x, p.y).matrixTransform(ctm);
    return { x: q.x, y: q.y };
  });
}

function revealEl(svg: SVGSVGElement | null): SVGPathElement | null {
  return svg?.querySelector<SVGPathElement>("[data-coil-reveal]") ?? null;
}

/** The mask stroke has round caps (2.75 grid units ≈ 5 % of the path): overshoot so nothing is left. */
const OVERSHOOT = 1.08;

function animateReveal(svg: SVGSVGElement | null, fromP: number, toP: number, duration: number): Promise<void> {
  const el = revealEl(svg);
  if (!el) return Promise.resolve();
  const from = fromP * OVERSHOOT, to = toP * OVERSHOOT;
  const set = (v: number) => {
    el.style.strokeDashoffset = String(-v);
    if (svg) svg.dataset.coil = String(v / OVERSHOOT);
  };
  if (isReducedMotion() || duration <= 0) {
    set(to);
    return Promise.resolve();
  }
  el.getAnimations().forEach((a) => a.cancel());
  // motion-id: snake-coil (the snake coils in the nest / uncoils: «Рождение змеи и свивание в гнездо»)
  const anim = el.animate([{ strokeDashoffset: String(-from) }, { strokeDashoffset: String(-to) }], {
    duration,
    easing: EASE_IN_OUT,
    fill: "forwards",
  });
  return anim.finished
    .then(() => {
      set(to);
      anim.cancel();
    })
    .catch(() => set(to));
}

/** One blink of the mark's eye on a state change (motion-id: snake-blink; never on a timer — Х3). */
export function blinkMark(svg: SVGSVGElement | null): Promise<void> {
  if (!svg || isReducedMotion()) return Promise.resolve();
  const eye = svg.querySelector<SVGElement>("[data-eye]");
  if (eye) {
    return eye
      .animate([{ transform: "scaleY(1)" }, { transform: "scaleY(.1)", offset: 0.45 }, { transform: "scaleY(1)" }], { duration: 160, easing: "ease-in-out" })
      .finished.then(() => undefined)
      .catch(() => undefined);
  }
  const body = svg.querySelector<SVGGElement>(".g-mark-coil");
  if (!body) return Promise.resolve();
  body.style.transformOrigin = "12px 12px";
  return body
    .animate([{ transform: "scale(1)" }, { transform: "scale(.92)", offset: 0.45 }, { transform: "scale(1)" }], { duration: 160, easing: "ease-in-out" })
    .finished.then(() => undefined)
    .catch(() => undefined);
}

export function useCoil(): { ref: RefObject<SVGSVGElement | null>; api: CoilApi } & CoilApi {
  const ref = useRef<SVGSVGElement | null>(null);
  const api = useMemo<CoilApi>(() => {
    const progress = () => Number(ref.current?.dataset.coil ?? 0);
    return {
      points: (count = 28) => (ref.current ? markPointsInClient(ref.current, count) : []),
      uncoil: (duration = 240) => animateReveal(ref.current, progress(), 1, duration),
      coil: async (duration = 300, opts) => {
        await animateReveal(ref.current, progress(), 0, duration);
        if (opts?.blink !== false) await blinkMark(ref.current);
      },
      blink: () => blinkMark(ref.current),
      progress,
    };
  }, []);
  return { ref, api, ...api };
}
