/**
 * The hero loop (22 s, DESIGN.md §8.1): the snake uncoils from the G mark, gazes at the frame
 * (viewfinder brackets, scan band, frames petrify and fly to the Claude island), strikes three cuts,
 * the pauses are swallowed and the clip ripples, it inks the captions along the text lane, coils back
 * into the mark, and the edited cut plays with the lights down. Then everything resets.
 * Every DOM write is a function of the loop time `t`.
 */
import { SHOT_ORDER, type ShotId } from "../shots.ts";
import {
  attr,
  clamp,
  coilEntry,
  coilPath,
  css,
  ease,
  headAt,
  lerp,
  prog,
  text,
  type Choreo,
  type Move,
  type Pt,
  type SnakePose,
  type StageScene,
} from "../stage.ts";
import {
  CAPTIONS,
  CUTS,
  DUR,
  DUR_AFTER,
  GAZE_AT,
  humanTime,
  PIECES,
  SHIFT,
  shotAt,
  tipOffset,
  x,
  type HeroGeom,
} from "./model.ts";

export const LOOP = 22;
export const POSTER = 12.7;

export interface HeroStrings {
  thinking: string;
  looking: string;
  editing: (i: number, n: number) => string;
  done: string;
  decimal: string;
}

// ── timing (s) ────────────────────────────────────────────────────────────────
const T = {
  bubble: 0.3,
  status: 0.9,
  markAgent: 1.0,
  born: 1.3,
  out: [1.45, 2.35] as const,
  gaze: 2.4,
  snaps: [2.55, 3.8, 5.05],
  scanLen: 0.6,
  flyLen: 0.32,
  gazeEnd: 6.25,
  hatch: 6.35,
  edit1: 6.4,
  toCut: [6.4, 7.25] as const,
  strikes: [7.38, 8.58, 9.78],
  swallow: 10.35,
  ripple: [10.4, 10.75] as const,
  edit3: 10.9,
  toInk: [10.85, 11.55] as const,
  ink: [11.55, 14.05] as const,
  coil: [14.15, 14.7, 15.1] as const,
  done: 15.1,
  markRest: 16.2,
  play: [15.6, 20.4] as const,
  reset: [20.6, 20.95, 21.0, 21.4] as const,
};
const scanStart = (i: number) => T.snaps[i] + 0.24;
const flyStart = (i: number) => scanStart(i) + T.scanLen;
const flyEnd = (i: number) => flyStart(i) + T.flyLen;

function fadeOutIn(t: number): number {
  const [a, b, c, d] = T.reset;
  if (t < a) return 1;
  if (t < b) return 1 - ease.in((t - a) / (b - a));
  if (t < c) return 0;
  if (t < d) return ease.out((t - c) / (d - c));
  return 1;
}

function appear(t: number, at: number, until = T.reset[0]): number {
  if (t < at) return 0;
  if (t < at + 0.3) return ease.out((t - at) / 0.3);
  if (t < until) return 1;
  if (t < until + 0.35) return 1 - ease.in((t - until) / 0.35);
  return 0;
}

export function buildChoreo(g: HeroGeom): { choreo: Choreo; coilSpacing: number; coilTrail: Pt[] } {
  const tip = tipOffset(g);
  const coil = coilPath({ x: g.nest.x, y: g.nest.y }, g.nest.size);
  const neck = coil[coil.length - 1];
  let coilLen = 0;
  for (let i = 1; i < coil.length; i++) coilLen += Math.hypot(coil[i].x - coil[i - 1].x, coil[i].y - coil[i - 1].y);
  const coilSpacing = coilLen / (g.look.points - 1);
  const entry = coilEntry({ x: g.nest.x, y: g.nest.y }, g.nest.size, 26);

  const fcx = g.frame.x + g.frame.w / 2;
  const hover = (i: number) => ({ x: x(g, CUTS[i]), y: g.video.y - 8 - tip });
  const rise = (i: number) => ({ x: x(g, CUTS[i]), y: g.video.y - 16 - tip });
  const strike = (i: number) => ({ x: x(g, CUTS[i]), y: g.video.y + g.video.h / 2 - tip });
  const inkY = g.text.y + 3;
  const inkStart = { x: g.x0 - tip, y: inkY };
  const inkEnd = { x: x(g, CAPTIONS[CAPTIONS.length - 1][1]) - tip, y: inkY };
  const big = g.kind === "wide";

  const moves: Move[] = [
    { t0: T.out[0], t1: T.out[1], to: { x: fcx, y: g.frame.y - 4 - tip }, via: g.exitVia, ease: ease.inOut },
    { t0: T.toCut[0], t1: T.toCut[1], to: hover(0), via: g.toCutVia, ease: ease.inOut },
  ];
  T.strikes.forEach((s, i) => {
    if (i > 0) moves.push({ t0: s - 0.63, t1: s - 0.13, to: hover(i), bend: 0.35, ease: ease.inOut });
    moves.push({ t0: s - 0.08, t1: s, to: rise(i), ease: ease.out });
    moves.push({ t0: s, t1: s + 0.14, to: strike(i), ease: ease.coil });
    moves.push({ t0: s + 0.22, t1: s + 0.47, to: hover(i), ease: ease.out });
  });
  moves.push({ t0: T.toInk[0], t1: T.toInk[1], to: inkStart, via: g.inkApproach, ease: ease.inOut });
  moves.push({ t0: T.ink[0], t1: T.ink[1], to: inkEnd, ease: ease.linear });
  moves.push({ t0: T.coil[0], t1: T.coil[1], to: entry.approach, bend: 0.2, wave: big ? 2.5 : 1.5 });
  moves.push({ t0: T.coil[1], t1: T.coil[2], to: neck, via: coil.slice(0, -1), ease: ease.out });

  return { choreo: { start: neck, moves, center: { x: g.W / 2, y: g.H / 2 } }, coilSpacing, coilTrail: coil };
}

export function heroPose(g: HeroGeom, coilSpacing: number) {
  const sp = g.look.spacing;
  const forced: Array<[number, number, number]> = [
    [0, T.out[0] + 0.05, Math.PI],
    [T.out[1] - 0.12, T.toCut[0], Math.PI / 2],
    [T.toCut[1] - 0.1, T.strikes[0] + 0.5, Math.PI / 2],
    [T.strikes[1] - 0.2, T.strikes[1] + 0.5, Math.PI / 2],
    [T.strikes[2] - 0.2, T.strikes[2] + 0.5, Math.PI / 2],
    [T.ink[0] - 0.05, T.ink[1] + 0.05, 0],
  ];
  return (t: number): SnakePose => {
    const visible = t >= T.born && t < T.coil[2];
    let size = 1;
    let spacing = sp;
    if (t < T.out[0]) {
      size = 0.5;
      spacing = coilSpacing;
    } else if (t < T.out[0] + 0.5) {
      const u = ease.out((t - T.out[0]) / 0.5);
      size = lerp(0.5, 1, u);
      spacing = lerp(coilSpacing, sp, u);
    } else if (t > T.coil[1] - 0.1) {
      const u = prog(t, T.coil[1] - 0.1, T.coil[2], ease.inOut);
      size = lerp(1, 0.5, u);
      spacing = lerp(sp, coilSpacing, u);
    }
    let pupil = 1;
    if (t >= T.gaze && t < T.gazeEnd + 0.2) {
      pupil = t < T.gaze + 0.2 ? lerp(1, 2.4, prog(t, T.gaze, T.gaze + 0.2, ease.out)) : t > T.gazeEnd ? lerp(2.4, 1, prog(t, T.gazeEnd, T.gazeEnd + 0.2)) : 2.4;
    }
    const f = forced.find(([a, b]) => t >= a && t < b);
    return {
      visible,
      angle: f ? f[2] : undefined,
      pupil,
      size,
      spacing,
      tongue: t >= T.born && t < T.born + 0.14 ? (t - T.born) / 0.14 : 0,
      alpha: 1,
    };
  };
}

/** Element lookup by data-k. */
export type Els = (k: string) => HTMLElement | null;

export function heroScene(g: HeroGeom, els: Els, glows: Partial<Record<ShotId, HTMLElement | null>>, str: HeroStrings): StageScene {
  const { choreo, coilSpacing, coilTrail } = buildChoreo(g);
  const tip = tipOffset(g);
  const pose = heroPose(g, coilSpacing);
  const wide = g.kind === "wide";
  const capX = CAPTIONS.map(([a, b]) => [x(g, a), x(g, b)] as const);

  // static lookups
  const frames = SHOT_ORDER.map((s) => els(`frame-${s}`));
  const caps = CAPTIONS.map((_, i) => els(`cap-${i}`));
  const capWords = caps.map((c) => Array.from(c?.querySelectorAll<HTMLElement>("[data-w]") ?? []));
  const vPieces = PIECES.map((_, k) => els(`pv-${k}`));
  const aPieces = PIECES.map((_, k) => els(`pa-${k}`));
  const lines = CUTS.map((_, i) => els(`line-${i}`));
  const steps = [0, 1, 2].map((i) => els(`step-${i}`));
  const slots = [0, 1, 2].map((i) => els(`slot-${i}`));
  const clones = [0, 1, 2].map((i) => els(`clone-${i}`));
  const ticks = [0, 1, 2, 3, 4, 5].map((i) => els(`tick-${i}`));
  const tickOn: Array<[number, number]> = [
    [T.gaze, T.gazeEnd],
    [T.edit1, T.ripple[1]],
    [T.edit3, T.ink[1]],
  ];
  const k = {
    mark: els("mark"),
    status: els("status"),
    statusText: els("status-text"),
    frame: els("frame"),
    brackets: els("brackets"),
    scan: els("scan"),
    tc: els("tc"),
    play: els("play"),
    content: els("content"),
    caps: els("caps"),
    playhead: els("playhead"),
    bubble: els("bubble"),
    done: els("done"),
    plan: els("plan"),
    gaze: els("gaze"),
    reply: els("reply"),
    toolbar: els("toolbar"),
    brain: els("isl-brain"),
    timeline: els("isl-timeline"),
  };

  const apply = (t: number) => {
    const live = t < T.reset[2];

    // ── status pill ────────────────────────────────────────────────────────────
    let status = "";
    if (t >= T.status && live) {
      if (t < T.gaze) status = str.thinking;
      else if (t < T.edit1) status = str.looking;
      else if (t < T.done) {
        const i = t < T.strikes[1] ? 1 : t < T.edit3 ? 2 : 3;
        status = str.editing(i, 3);
      } else status = str.done;
    }
    if (status) text(k.statusText, status);
    attr(k.status, "data-state", t >= T.done ? "done" : "work");
    const pillIn = t < T.status ? 0 : t < T.status + 0.3 ? ease.out((t - T.status) / 0.3) : 1;
    css(k.status, "opacity", String(live ? Math.min(pillIn, fadeOutIn(t)) : 0));

    // ── the mark (nest) and the crown ─────────────────────────────────────────
    attr(k.mark, "data-agent", t >= T.markAgent && t < T.markRest ? "true" : null);
    const inNest = t < T.born || t >= T.coil[2];
    const pulse = t >= T.done && t < T.done + 0.35 ? Math.sin(Math.PI * ((t - T.done) / 0.35)) : 0;
    css(k.mark, "opacity", inNest ? "1" : "0.22");
    css(k.mark, "transform", `scale(${1 + 0.14 * pulse})`);
    ticks.forEach((el, i) => {
      const on = tickOn[i] ? t >= tickOn[i][0] && t < tickOn[i][1] : false;
      attr(el, "data-on", on ? "true" : null);
    });

    // ── playhead time ─────────────────────────────────────────────────────────
    const edited = t >= T.ripple[0] && live;
    let pt = 0;
    if (t < T.snaps[0]) pt = 0;
    else if (t < T.ripple[0]) {
      pt = GAZE_AT[0];
      for (let i = 1; i < 3; i++) if (t >= T.snaps[i] - 0.05) pt = GAZE_AT[i];
    } else if (t < T.ink[0]) pt = GAZE_AT[2] - SHIFT[2];
    else if (t < T.ink[1]) {
      const head = headAt(choreo, t);
      pt = clamp((head.x + tip - g.x0) / g.pxps, 0, DUR_AFTER);
    } else if (t < T.play[0]) pt = CAPTIONS[CAPTIONS.length - 1][1];
    else if (t < T.play[1]) pt = lerp(0, DUR_AFTER, (t - T.play[0]) / (T.play[1] - T.play[0]));
    else if (live) pt = DUR_AFTER;
    else pt = 0;

    // ── viewer ────────────────────────────────────────────────────────────────
    const shot = shotAt(pt, edited);
    frames.forEach((el, i) => css(el, "opacity", SHOT_ORDER[i] === shot ? "1" : "0"));
    for (const s of SHOT_ORDER) css(glows[s] ?? null, "opacity", s === shot ? "1" : "0");

    const inked = t >= T.ink[1] ? CAPTIONS.length : t >= T.ink[0] ? capX.filter(([a]) => headAt(choreo, t).x + tip >= a).length : 0;
    CAPTIONS.forEach(([a, b], i) => {
      const on = edited && i < inked && pt >= a && pt < b;
      css(caps[i], "opacity", on ? "1" : "0");
      if (on) {
        const words = capWords[i];
        const w = Math.min(words.length - 1, Math.floor(((pt - a) / (b - a)) * words.length));
        words.forEach((el, j) => attr(el, "data-on", j === w ? "true" : null));
      }
    });

    // viewfinder brackets and the scan band
    let bOpacity = 0;
    let bScale = 1;
    if (t >= T.snaps[0] && t < T.gazeEnd + 0.15) {
      const i = t >= T.snaps[2] ? 2 : t >= T.snaps[1] ? 1 : 0;
      const u = prog(t, T.snaps[i], T.snaps[i] + 0.24);
      bScale = lerp(i === 0 ? 1.1 : 1.04, 1, ease.spring(u));
      bOpacity = i === 0 ? ease.out(Math.min(1, u * 2)) : 1;
      if (t > T.gazeEnd) bOpacity = 1 - (t - T.gazeEnd) / 0.15;
    }
    css(k.brackets, "opacity", String(bOpacity));
    css(k.brackets, "transform", `scale(${bScale})`);
    let sOpacity = 0;
    let sy = 0;
    for (let i = 0; i < 3; i++) {
      const a = scanStart(i);
      if (t >= a && t < a + T.scanLen) {
        const u = (t - a) / T.scanLen;
        sy = lerp(-24, g.frame.h, ease.inOut(u));
        sOpacity = Math.sin(Math.PI * u);
      }
    }
    css(k.scan, "opacity", sOpacity.toFixed(3));
    css(k.scan, "transform", `translateY(${sy.toFixed(1)}px)`);

    // frames petrify: fly to the Claude island (wide) or flash grey in place (tall)
    if (wide) {
      clones.forEach((el, i) => {
        const fs = flyStart(i);
        const fe = flyEnd(i);
        const slot = g.slots?.[i];
        if (!el || !slot) return;
        if (t >= fs && t < fe && live) {
          const u = ease.inOut((t - fs) / (fe - fs));
          const sx = lerp(1, slot.w / g.frame.w, u);
          const sy2 = lerp(1, slot.h / g.frame.h, u);
          const tx = lerp(0, slot.x - g.frame.x, u);
          const ty = lerp(0, slot.y - g.frame.y, u);
          css(el, "opacity", "1");
          css(el, "transform", `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy2.toFixed(4)})`);
        } else css(el, "opacity", "0");
        const landed = t >= fe && live;
        css(slots[i], "opacity", landed ? String(fadeOutIn(t)) : "0");
        css(slots[i], "filter", `grayscale(${(1 - prog(t, fe, fe + 0.4)).toFixed(2)})`);
      });
    } else {
      let grey = 0;
      for (let i = 0; i < 3; i++) {
        const fs = flyStart(i);
        if (t >= fs && t < fs + 0.55) grey = 1 - prog(t, fs + 0.15, fs + 0.55);
      }
      css(k.frame, "filter", grey > 0 ? `grayscale(${grey.toFixed(2)})` : "none");
    }

    // ── timeline ──────────────────────────────────────────────────────────────
    css(k.content, "opacity", fadeOutIn(t).toFixed(3));
    const rip = live ? prog(t, T.ripple[0], T.ripple[1], ease.out) : 0;
    const drop = live ? prog(t, T.swallow, T.swallow + 0.3, ease.in) : 0;
    const struck = (i: number) => live && t >= T.strikes[i] + 0.14;
    PIECES.forEach((p, idx) => {
      let tx = 0;
      let ty = 0;
      let op = 1;
      if (p.kind === "seg") {
        tx = -SHIFT[p.i] * g.pxps * rip;
        // the halves part by 2px at a strike and come back
        for (let s = 0; s < 3; s++) {
          const u = prog(t, T.strikes[s] + 0.14, T.strikes[s] + 0.42);
          const bump = live && u > 0 && u < 1 ? Math.sin(Math.PI * u) * 2 : 0;
          if (p.i === s) tx -= bump;
          if (p.i === s + 1) tx += bump;
        }
        attr(vPieces[idx], "data-l", p.i === 0 || struck(p.i - 1) ? "" : null);
        attr(vPieces[idx], "data-r", p.i === 3 || struck(p.i) ? "" : null);
        attr(aPieces[idx], "data-l", p.i === 0 || struck(p.i - 1) ? "" : null);
        attr(aPieces[idx], "data-r", p.i === 3 || struck(p.i) ? "" : null);
      } else {
        ty = 12 * drop;
        op = 1 - drop;
        const cut = struck(p.i) ? "" : null;
        attr(vPieces[idx], "data-l", cut);
        attr(vPieces[idx], "data-r", cut);
        attr(aPieces[idx], "data-l", cut);
        attr(aPieces[idx], "data-r", cut);
        const hatch = live && t >= T.hatch ? Math.min(1, (t - T.hatch) / 0.25) : 0;
        attr(vPieces[idx], "data-hatch", hatch > 0 ? "" : null);
        attr(aPieces[idx], "data-hatch", hatch > 0 ? "" : null);
      }
      const tf = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px)`;
      css(vPieces[idx], "transform", tf);
      css(aPieces[idx], "transform", tf);
      css(vPieces[idx], "opacity", op.toFixed(3));
      css(aPieces[idx], "opacity", op.toFixed(3));
    });

    lines.forEach((el, i) => {
      const s = T.strikes[i];
      const draw = live ? prog(t, s + 0.02, s + 0.14) : 0;
      const glow = live && t >= s ? 1 - prog(t, s + 0.6, s + 1.9, ease.in) : 0;
      css(el, "clipPath", `inset(0 0 ${((1 - draw) * 100).toFixed(1)}% 0)`);
      css(el, "opacity", glow.toFixed(3));
    });

    // captions revealed behind the head
    let reveal = 0;
    if (live && t >= T.ink[0]) {
      reveal = t >= T.ink[1] ? g.text.w : clamp(headAt(choreo, t).x + tip - g.x0, 0, g.text.w);
    }
    css(k.caps, "clipPath", `inset(0 ${(g.text.w - reveal).toFixed(1)}px 0 0)`);

    css(k.playhead, "transform", `translateX(${(pt * g.pxps).toFixed(1)}px)`);
    text(k.tc, `${humanTime(pt, str.decimal)} / ${humanTime(edited ? DUR_AFTER : DUR, str.decimal)}`);
    attr(k.play, "data-playing", t >= T.play[0] && t < T.play[1] ? "true" : null);

    // lights down while the edited cut plays
    const dim = t >= T.play[0] && t < T.play[1] + 0.4 ? Math.min(prog(t, T.play[0], T.play[0] + 0.4), 1 - prog(t, T.play[1], T.play[1] + 0.4)) : 0;
    const chrome = (1 - 0.42 * dim).toFixed(3);
    css(k.toolbar, "opacity", chrome);
    css(k.timeline, "opacity", chrome);
    css(k.brain, "opacity", chrome);

    // ── Claude island ─────────────────────────────────────────────────────────
    if (wide) {
      const bub = appear(t, T.bubble);
      css(k.bubble, "opacity", bub.toFixed(3));
      css(k.bubble, "transform", `translateY(${((1 - Math.min(1, bub * 1.2)) * 6).toFixed(1)}px)`);
      const stepAt = [T.gaze, T.edit1, T.edit3];
      const doneAt = [T.gazeEnd + 0.05, T.ripple[1], T.ink[1] + 0.05];
      const rise = (el: HTMLElement | null, v: number) => {
        css(el, "opacity", v.toFixed(3));
        css(el, "transform", `translateY(${((1 - Math.min(1, v * 1.2)) * 6).toFixed(1)}px)`);
      };
      rise(k.plan, appear(t, T.born + 0.4));
      steps.forEach((el, i) => attr(el, "data-state", live && t >= doneAt[i] ? "done" : live && t >= stepAt[i] ? "run" : "wait"));
      rise(k.gaze, appear(t, flyStart(0) - 0.15));
      rise(k.done, appear(t, T.done));
      rise(k.reply, appear(t, T.done + 0.3));
    }
  };

  return {
    width: g.W,
    height: g.H,
    duration: LOOP,
    poster: POSTER,
    snake: {
      look: g.look,
      choreo,
      initial: () => ({ trail: coilTrail, angle: Math.PI }),
      pose,
    },
    apply,
  };
}
