/**
 * The hero mock-up's project and its two layouts (DESIGN.md §8.1):
 * - wide: the desktop app window in the «Создание» layout (viewer, timeline, Claude island);
 * - tall: a 9:16 Shorts project for phones (viewer and timeline, the status lives in the toolbar).
 * All numbers are design pixels; the stage is scaled to its container.
 */
import type { SnakeLook } from "../stage.ts";
import type { ShotId } from "../shots.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LayoutKind = "wide" | "tall";

export interface HeroGeom {
  kind: LayoutKind;
  W: number;
  H: number;
  /** Mark origin and size in the toolbar (the snake's nest). */
  nest: { x: number; y: number; size: number };
  crownRadius: number;
  viewer: Rect;
  viewerHead: Rect | null;
  stage: Rect;
  frame: Rect;
  transport: Rect;
  timeline: Rect;
  ruler: Rect;
  headers: Rect | null;
  text: Rect;
  video: Rect;
  voice: Rect;
  music: Rect;
  /** Lane x of t = 0 and px per second. */
  x0: number;
  pxps: number;
  brain: Rect | null;
  /** Gaze filmstrip slots in the Claude island. */
  slots: Rect[] | null;
  look: SnakeLook;
  /** Path from the last cut to the start of the text lane (arrives moving right). */
  inkApproach: Array<{ x: number; y: number }>;
  /** Path out of the nest (continues the way the head faces, then turns). */
  exitVia: Array<{ x: number; y: number }>;
  /** From the gaze to the first cut, around the frame through the dark stage (the frame wins). */
  toCutVia: Array<{ x: number; y: number }>;
}

// ── the project ───────────────────────────────────────────────────────────────

/** Source length (s) before the pauses are cut. */
export const DUR = 42;
/** Pauses Claude cuts (s, in source time). */
export const PAUSES: Array<[number, number]> = [
  [9.0, 10.4],
  [20.4, 21.8],
  [31.2, 32.6],
];
/** Scenes of the source clip, between the pauses. */
export const SEGMENTS: Array<{ a: number; b: number; shot: ShotId }> = [
  { a: 0, b: 9.0, shot: "talk" },
  { a: 10.4, b: 20.4, shot: "city" },
  { a: 21.8, b: 31.2, shot: "hills" },
  { a: 32.6, b: 42, shot: "desk" },
];
/** Leftward shift of each segment after the pauses are removed (s). */
export const SHIFT = [0, 1.4, 2.8, 4.2];
export const DUR_AFTER = DUR - 4.2;
/** Cut points (centre of each pause). */
export const CUTS = PAUSES.map(([a, b]) => (a + b) / 2);
/** Captions in edited time. */
export const CAPTIONS: Array<[number, number]> = [
  [0.3, 5.6],
  [6.0, 11.6],
  [12.0, 17.8],
  [18.2, 24.2],
  [24.6, 30.6],
  [31.0, 37.4],
];
/** Frames Claude looks at (source time). */
export const GAZE_AT = [4.0, 15.0, 25.5];
export const GAZE_SHOTS: ShotId[] = ["talk", "city", "hills"];

export function shotAt(time: number, edited: boolean): ShotId {
  if (edited) {
    if (time < 9.0) return "talk";
    if (time < 19.0) return "city";
    if (time < 28.4) return "hills";
    return "desk";
  }
  if (time < 10.4) return "talk";
  if (time < 21.8) return "city";
  if (time < 32.6) return "hills";
  return "desk";
}

/** Pieces of the source clip on the video and voice lanes: four scenes and three pauses between them. */
export interface Piece {
  a: number;
  b: number;
  kind: "seg" | "pause";
  /** Index of the scene (seg) or pause. */
  i: number;
  shot: ShotId;
}
export const PIECES: Piece[] = [];
SEGMENTS.forEach((s, i) => {
  PIECES.push({ a: s.a, b: s.b, kind: "seg", i, shot: s.shot });
  if (i < PAUSES.length) PIECES.push({ a: PAUSES[i][0], b: PAUSES[i][1], kind: "pause", i, shot: s.shot });
});

// ── layouts ───────────────────────────────────────────────────────────────────

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

export const WIDE: HeroGeom = {
  kind: "wide",
  W: 1200,
  H: 720,
  nest: { x: 16, y: 12, size: 20 },
  crownRadius: 14,
  viewer: r(6, 44, 832, 402),
  viewerHead: r(6, 44, 832, 28),
  stage: r(6, 72, 832, 330),
  frame: r(150, 84, 544, 306),
  transport: r(6, 402, 832, 44),
  timeline: r(6, 452, 832, 262),
  ruler: r(126, 486, 704, 22),
  headers: r(6, 508, 116, 180),
  text: r(126, 512, 704, 26),
  video: r(126, 542, 704, 56),
  voice: r(126, 602, 704, 42),
  music: r(126, 648, 704, 34),
  x0: 126,
  pxps: 704 / DUR,
  brain: r(844, 44, 350, 670),
  slots: [0, 1, 2].map((i) => r(872 + i * 104, 312, 96, 54)),
  look: { points: 30, spacing: 5, neck: 3.4, tail: 0.8, head: 14 },
  inkApproach: [
    { x: 560, y: 490 },
    { x: 320, y: 482 },
    { x: 140, y: 486 },
    { x: 104, y: 502 },
  ],
  toCutVia: [
    { x: 300, y: 64 },
    { x: 150, y: 70 },
    { x: 120, y: 120 },
    { x: 118, y: 330 },
    { x: 150, y: 460 },
  ],
  exitVia: [
    { x: 22.5, y: 22 },
    { x: 18.5, y: 30 },
    { x: 30, y: 44 },
    { x: 130, y: 64 },
    { x: 300, y: 60 },
  ],
};

export const TALL: HeroGeom = {
  kind: "tall",
  W: 390,
  H: 600,
  nest: { x: 12, y: 10, size: 20 },
  crownRadius: 14,
  viewer: r(6, 40, 378, 386),
  viewerHead: null,
  stage: r(6, 40, 378, 352),
  frame: r(100, 48, 190, 336),
  transport: r(6, 392, 378, 34),
  timeline: r(6, 430, 378, 164),
  ruler: r(14, 434, 362, 18),
  headers: null,
  text: r(14, 456, 362, 22),
  video: r(14, 482, 362, 44),
  voice: r(14, 530, 362, 30),
  music: r(14, 564, 362, 22),
  x0: 14,
  pxps: 362 / DUR,
  brain: null,
  slots: null,
  look: { points: 24, spacing: 4, neck: 2.8, tail: 0.7, head: 11 },
  inkApproach: [
    { x: 250, y: 446 },
    { x: 100, y: 444 },
    { x: 26, y: 446 },
    { x: 8, y: 454 },
  ],
  toCutVia: [
    { x: 140, y: 38 },
    { x: 82, y: 70 },
    { x: 64, y: 220 },
    { x: 66, y: 400 },
    { x: 84, y: 450 },
  ],
  exitVia: [
    { x: 18.5, y: 20 },
    { x: 14.5, y: 28 },
    { x: 26, y: 38 },
    { x: 110, y: 40 },
  ],
};

export const x = (g: HeroGeom, time: number) => g.x0 + time * g.pxps;
export const tipOffset = (g: HeroGeom) => g.look.head * (6.2 / 6.6);

/** Deterministic pseudo-random numbers for waveforms. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Human time «0:12,3» (RU/UZ decimal comma) or «0:12.3» (EN). */
export function humanTime(sec: number, decimal: string): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const tenth = Math.min(9, Math.floor((rest - whole) * 10 + 1e-6));
  return `${m}:${String(whole).padStart(2, "0")}${decimal}${tenth}`;
}
