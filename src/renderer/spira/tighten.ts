// М14 «Спира: пряди натягиваются» (note 27; tier Т2): when a stage of the run starts, the Пряди into it
// draw taut together — ONE motion of 0.24 s per stage, every Прядь of the stage at once, the same duration
// and easing. Not a cascade (note 27 §1.3 allows a cascade only at Т3, ≤ 300 ms, and never in «Студийный»),
// and still one thing moving at a time (Х2): the stage is the thing; the next stage's motion waits for this
// one to end. SVG paths, no beads. The taut path is already in the DOM when this runs (work never waits for
// the motion, Х4); the animation only shows the change from slack to taut. Nothing else on the canvas
// moves, nothing moves at rest (Х3).
//
// The first run on a profile is a rare event (Х5, Т3): its first stage with Пряди tightens once at the peak
// duration (--dur-peak: 1.2 s «Обычный», 0.4 s «Студийный», none under «Выкл»), marked [data-peak] so a
// lone modifier key, a click or a key press finishes it at once.
//
// Both go through animateCapped (the motion governor's presets); ids «spira-tighten» and «spira-first-run»
// are in renderer-next/motion-registry.ts (JS_MOTION) and on Animation.id, so tests can map what runs. The
// Animations of one stage share their start (one document timeline tick), which is how a test tells one
// motion from several.
import { activePreset, animateCapped, onPeakSkip } from "../../renderer-next";

/** One stage's motion (note 27 М14: 0.24 s), whatever its count of Пряди. */
export const TIGHTEN_MS = 240;
export const FIRST_RUN_FLAG = "gargona.spira.firstRunPeak";

interface Stage {
  paths: { path: SVGPathElement; from: string }[];
  ms: number;
  peak: boolean;
}

let queue: Stage[] = [];
let current: Animation[] = [];

function cssMs(name: string, fallback: number): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = /ms$/.test(v) ? parseFloat(v) : /s$/.test(v) ? parseFloat(v) * 1000 : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function next(): void {
  current = [];
  const stage = queue.shift();
  if (!stage) return;
  const live = stage.paths.filter((p) => p.path.isConnected);
  if (!live.length) return next();
  let left = live.length;
  const anims: Animation[] = [];
  for (const job of live) {
    const to = job.path.getAttribute("d") || "";
    if (stage.peak) job.path.setAttribute("data-peak", "");
    // motion-id: spira-first-run
    // motion-id: spira-tighten
    const a = animateCapped(job.path, [{ d: `path("${job.from}")` }, { d: `path("${to}")` }], { duration: stage.ms, easing: stage.peak ? "cubic-bezier(.2, .8, .2, 1)" : "cubic-bezier(.3, .7, .3, 1)" });
    a.id = stage.peak ? "spira-first-run" : "spira-tighten";
    anims.push(a);
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      job.path.removeAttribute("data-peak");
      left -= 1;
      // the stage ends when all its Пряди are taut: then (and only then) the next stage moves
      if (left === 0 && current === anims) next();
    };
    a.onfinish = done;
    a.oncancel = done;
  }
  current = anims;
}

/** Everything in flight jumps to its end (a click, a key, a lone modifier: Х4). */
export function finishTightening(): void {
  const rest = queue;
  queue = [];
  for (const s of rest) for (const p of s.paths) p.path.removeAttribute("data-peak");
  const now = current;
  current = [];
  for (const a of now) a.finish();
}

/**
 * Tighten these Пряди of one stage together (their `d` is already taut; `slack` is where each starts from).
 * `peak`: the first run's Т3 variant. Under «Выкл» nothing moves (the taut state is just there).
 */
export function tighten(paths: { path: SVGPathElement; slack: string }[], peak: boolean): void {
  if (!paths.length || activePreset() === "reduce") return;
  const ms = peak ? cssMs("--dur-peak", 1200) : TIGHTEN_MS;
  if (ms <= 0) return;
  queue.push({ paths: paths.map((p) => ({ path: p.path, from: p.slack })), ms, peak });
  if (!current.length) next();
}

if (typeof window !== "undefined") onPeakSkip(finishTightening);
