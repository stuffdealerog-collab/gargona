/**
 * Three small loops for «Claude работает у вас на глазах» (DESIGN.md §6.3): strike (cut),
 * bite and carry (move), gaze (look). Design size 360×220; every DOM write is a function of t.
 */
import { attr, clamp, css, ease, headAt, lerp, prog, type Choreo, type Move, type Pt, type SnakeLook, type SnakePose, type StageScene } from "../stage.ts";

export const DW = 360;
export const DH = 220;
export const LOOK: SnakeLook = { points: 24, spacing: 4.2, neck: 2.8, tail: 0.7, head: 12 };
const TIP = LOOK.head * (6.2 / 6.6);
const CENTER = { x: DW / 2, y: DH / 2 };

type Els = (k: string) => HTMLElement | null;

/** A trail lying offscreen, ending at `end` and pointing along +x. */
function offscreenTrail(end: Pt, len = 130): Pt[] {
  const pts: Pt[] = [];
  for (let d = len; d >= 0; d -= 2) pts.push({ x: end.x - d, y: end.y });
  return pts;
}

function basePose(forced: Array<[number, number, number]>, extra?: (t: number) => Partial<SnakePose>) {
  return (t: number): SnakePose => {
    const f = forced.find(([a, b]) => t >= a && t < b);
    return { visible: true, angle: f ? f[2] : undefined, pupil: 1, size: 1, tongue: 0, alpha: 1, ...(extra?.(t) ?? {}) };
  };
}

/** Group fade at the loop seam: 1 → 0 → 1 with the state reset in the middle. */
function seam(t: number, a: number, mid: number, b: number): number {
  if (t < a) return 1;
  if (t < mid) return 1 - ease.in((t - a) / (mid - a));
  if (t < b) return ease.out((t - mid) / (b - mid));
  return 1;
}

// ── 1. strike ─────────────────────────────────────────────────────────────────
export const STRIKE = {
  lane: { x: 22, y: 112, w: 316, h: 56 },
  voice: { x: 22, y: 174, w: 316, h: 30 },
  clip: { a: 36, b: 324, cut: 176 },
};

export function strikeScene(els: Els): StageScene {
  const L = 4.6;
  const S = STRIKE;
  const cutX = S.clip.cut;
  const hover = { x: cutX, y: S.lane.y - 8 - TIP };
  const start = { x: -30, y: 46 };
  const moves: Move[] = [
    { t0: 0, t1: 0.9, to: hover, via: [{ x: 50, y: 52 }, { x: 128, y: 62 }], ease: ease.inOut },
    { t0: 1.0, t1: 1.08, to: { x: cutX, y: hover.y - 8 }, ease: ease.out },
    { t0: 1.08, t1: 1.22, to: { x: cutX, y: S.lane.y + S.lane.h / 2 - TIP }, ease: ease.coil },
    { t0: 1.32, t1: 1.6, to: hover, ease: ease.out },
    { t0: 2.1, t1: 3.0, to: { x: 430, y: 24 }, bend: 0.2, wave: 2 },
  ];
  const choreo: Choreo = { start, moves, center: CENTER };
  const k = {
    group: els("group"),
    left: els("left"),
    right: els("right"),
    vleft: els("vleft"),
    vright: els("vright"),
    line: els("line"),
  };
  return {
    width: DW,
    height: DH,
    duration: L,
    poster: 1.26,
    snake: {
      look: LOOK,
      choreo,
      initial: () => ({ trail: offscreenTrail(start), angle: 0 }),
      pose: basePose([[0.75, 1.75, Math.PI / 2]]),
    },
    apply(t) {
      const live = t < 4.15;
      const cut = live && t >= 1.22;
      const u = prog(t, 1.22, 1.5);
      const bump = live && u > 0 && u < 1 ? Math.sin(Math.PI * u) * 2 : 0;
      for (const [el, dx] of [
        [k.left, -bump],
        [k.vleft, -bump],
        [k.right, bump],
        [k.vright, bump],
      ] as const)
        css(el, "transform", `translateX(${dx.toFixed(2)}px)`);
      attr(k.left, "data-r", cut ? "" : null);
      attr(k.vleft, "data-r", cut ? "" : null);
      attr(k.right, "data-l", cut ? "" : null);
      attr(k.vright, "data-l", cut ? "" : null);
      const draw = live ? prog(t, 1.1, 1.22) : 0;
      css(k.line, "clipPath", `inset(0 0 ${((1 - draw) * 100).toFixed(1)}% 0)`);
      css(k.line, "opacity", (live && t >= 1.1 ? 1 - prog(t, 1.9, 3.3, ease.in) : 0).toFixed(3));
      css(k.group, "opacity", seam(t, 3.95, 4.15, 4.45).toFixed(3));
    },
  };
}

// ── 2. bite and carry ─────────────────────────────────────────────────────────
export const CARRY = {
  v2: { x: 22, y: 60, w: 316, h: 50 },
  v1: { x: 22, y: 122, w: 316, h: 50 },
  still: { x: 182, w: 146 },
  from: { x: 32, y: 124 },
  to: { x: 192, y: 62 },
  clip: { w: 128, h: 46 },
};

export function carryScene(els: Els): StageScene {
  const L = 5.0;
  const C = CARRY;
  const d = Math.SQRT1_2 * TIP;
  const neckAt = (corner: Pt) => ({ x: corner.x + 2 - d, y: corner.y + 2 - d });
  const start = { x: -40, y: 96 };
  const grab = neckAt(C.from);
  const drop = neckAt(C.to);
  const moves: Move[] = [
    { t0: 0, t1: 0.8, to: grab, via: [{ x: -6, y: 100 }, { x: 8, y: 108 }], ease: ease.inOut },
    { t0: 0.85, t1: 0.95, to: { x: grab.x + 2.5, y: grab.y + 2.5 }, ease: ease.out },
    { t0: 1.0, t1: 1.9, to: { x: drop.x + 2.5, y: drop.y + 2.5 }, bend: 0.28, ease: ease.inOut },
    { t0: 2.35, t1: 3.2, to: { x: 430, y: 18 }, bend: 0.2, wave: 2 },
  ];
  const choreo: Choreo = { start, moves, center: { x: 230, y: 40 } };
  const k = { clip: els("clip"), group: els("group") };
  return {
    width: DW,
    height: DH,
    duration: L,
    poster: 1.5,
    snake: {
      look: LOOK,
      choreo,
      initial: () => ({ trail: offscreenTrail(start), angle: 0 }),
      pose: basePose([[0.6, 2.1, Math.PI / 4]]),
    },
    apply(t) {
      const live = t < 4.4;
      let x = C.from.x;
      let y = C.from.y;
      let lift = 0;
      if (live && t >= 0.95) {
        if (t < 1.9) {
          const h = headAt(choreo, t);
          x = h.x - 2 + d - 2.5;
          y = h.y - 2 + d - 2.5;
          lift = 1;
        } else {
          x = C.to.x;
          y = C.to.y;
          lift = 1 - ease.spring(prog(t, 1.9, 2.25));
        }
      }
      css(k.clip, "transform", `translate(${(x - C.from.x).toFixed(1)}px, ${(y - C.from.y - 2 * clamp(lift, 0, 1.2)).toFixed(1)}px)`);
      attr(k.clip, "data-lift", lift > 0.05 ? "" : null);
      const glow = live && t >= 1.95 ? 1 - prog(t, 2.2, 3.8, ease.in) : 0;
      css(k.clip, "--glow", glow.toFixed(3));
      css(k.group, "opacity", seam(t, 4.25, 4.45, 4.85).toFixed(3));
    },
  };
}

// ── 3. gaze ───────────────────────────────────────────────────────────────────
export const GAZE = {
  viewer: { x: 22, y: 14, w: 316, h: 146 },
  frame: { x: 76, y: 24, w: 208, h: 117 },
  slots: [0, 1, 2].map((i) => ({ x: 76 + i * 72, y: 172, w: 64, h: 36 })),
  shots: ["talk", "city", "hills"] as const,
};

export function gazeScene(els: Els): StageScene {
  const L = 5.8;
  const G = GAZE;
  const fcx = G.frame.x + G.frame.w / 2;
  const start = { x: -30, y: 8 };
  const moves: Move[] = [
    { t0: 0, t1: 0.8, to: { x: fcx, y: G.frame.y - 3 - TIP }, via: [{ x: 40, y: 6 }, { x: 128, y: 4 }], ease: ease.inOut },
    { t0: 4.85, t1: 5.5, to: { x: 430, y: -10 }, bend: 0.1 },
  ];
  const choreo: Choreo = { start, moves, center: CENTER };
  const snaps = [1.0, 2.25, 3.5];
  const frames = G.shots.map((s) => els(`frame-${s}`));
  const slots = [0, 1, 2].map((i) => els(`slot-${i}`));
  const clones = [0, 1, 2].map((i) => els(`clone-${i}`));
  const k = { brackets: els("brackets"), scan: els("scan") };
  return {
    width: DW,
    height: DH,
    duration: L,
    poster: 1.55,
    snake: {
      look: LOOK,
      choreo,
      initial: () => ({ trail: offscreenTrail(start), angle: 0 }),
      pose: basePose([[0.65, 4.9, Math.PI / 2]], (t) => ({
        pupil: t < 0.8 ? 1 : t < 1.0 ? lerp(1, 2.4, prog(t, 0.8, 1.0)) : t < 4.7 ? 2.4 : lerp(2.4, 1, prog(t, 4.7, 4.9)),
      })),
    },
    apply(t) {
      const live = t < 5.3;
      let cur = 0;
      for (let i = 0; i < 3; i++) if (t >= snaps[i] - 0.05) cur = i;
      frames.forEach((el, i) => css(el, "opacity", i === cur ? "1" : "0"));
      let bo = 0;
      let bs = 1;
      if (t >= snaps[0] && t < 4.85) {
        const u = prog(t, snaps[cur], snaps[cur] + 0.24);
        bs = lerp(cur === 0 ? 1.1 : 1.04, 1, ease.spring(u));
        bo = cur === 0 ? Math.min(1, u * 2) : 1;
        if (t > 4.7) bo = 1 - (t - 4.7) / 0.15;
      }
      css(k.brackets, "opacity", bo.toFixed(3));
      css(k.brackets, "transform", `scale(${bs.toFixed(4)})`);
      let so = 0;
      let sy = -20;
      snaps.forEach((s) => {
        const a = s + 0.24;
        if (t >= a && t < a + 0.6) {
          const u = (t - a) / 0.6;
          sy = lerp(-20, G.frame.h, ease.inOut(u));
          so = Math.sin(Math.PI * u);
        }
      });
      css(k.scan, "opacity", so.toFixed(3));
      css(k.scan, "transform", `translateY(${sy.toFixed(1)}px)`);
      snaps.forEach((s, i) => {
        const fs = s + 0.84;
        const fe = fs + 0.32;
        const slot = G.slots[i];
        if (t >= fs && t < fe) {
          const u = ease.inOut((t - fs) / (fe - fs));
          css(clones[i], "opacity", "1");
          css(
            clones[i],
            "transform",
            `translate(${lerp(0, slot.x - G.frame.x, u).toFixed(1)}px, ${lerp(0, slot.y - G.frame.y, u).toFixed(1)}px) scale(${lerp(1, slot.w / G.frame.w, u).toFixed(4)}, ${lerp(1, slot.h / G.frame.h, u).toFixed(4)})`,
          );
        } else css(clones[i], "opacity", "0");
        const landed = live && t >= fe;
        css(slots[i], "opacity", landed ? (1 - prog(t, 5.3, 5.6)).toFixed(3) : t >= 5.3 ? (1 - prog(t, 5.3, 5.6)).toFixed(3) : "0");
        css(slots[i], "filter", `grayscale(${(1 - prog(t, fe, fe + 0.4)).toFixed(2)})`);
      });
    },
  };
}
