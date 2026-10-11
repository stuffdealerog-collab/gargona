// The onboarding sample project «Пример: интро канала» (DESIGN §5.2 step 5): 12 s, three clips, and the
// recorded choreography Claude plays on «Сделай динамичнее»: swap two shots → two strikes + swallow the
// pause (ripple) → ink a title → look at the frames. Result «0:12 → 0:08 · +титр».
// Like the real app, every edit is APPLIED first, then the presence event is dispatched: the snake only
// illustrates. Footage is procedural (SVG data URIs; the CSP allows img-src data:), so the step needs
// no assets and works offline.
import type { Presence } from "../presence";

export type SampleArtKind = "portrait" | "landscape" | "product";

export interface SampleClip {
  id: string;
  track: "v1" | "t1";
  start: number;
  dur: number;
  kind: "video" | "image" | "text";
  /** file name (not localised) or, for the title, a message key */
  name: string;
  art?: SampleArtKind;
  /** Claude touched it (lilac signature underline) */
  claude?: boolean;
}

export interface SampleState {
  clips: SampleClip[];
  /** plan step running: 0 = not started, 1…4, 5 = finished */
  step: number;
  /** the title is on the frame */
  caption: boolean;
}

export const SAMPLE_SECONDS = 12;
export const SAMPLE_RESULT_SECONDS = 8;
export const SAMPLE_PLAN = 4;
/** ruler span: a little air after the last clip */
export const SAMPLE_RULER = 12.5;
/** playhead (the viewer shows talk.mp4 here) */
export const SAMPLE_PLAYHEAD = 0.8;
export const SAMPLE_FIRST_CLIP = "c-talk";

export function initialSample(): SampleState {
  return {
    step: 0,
    caption: false,
    clips: [
      { id: "c-talk", track: "v1", start: 0, dur: 6.5, kind: "video", name: "talk.mp4", art: "portrait" },
      { id: "c-city", track: "v1", start: 6.5, dur: 3, kind: "video", name: "city.mp4", art: "landscape" },
      { id: "c-hero", track: "v1", start: 9.5, dur: 2.5, kind: "image", name: "hero.png", art: "product" },
    ],
  };
}

export interface SampleLabels {
  swap: string;
  cut: string;
  remove: string;
  title: string;
  look: string;
  /** the title text («Привет! Это Gargona») */
  caption: string;
}

export interface SampleCtx {
  presence: Presence;
  /** sleep that throws when the step is left */
  sleep: (ms: number) => Promise<void>;
  /** setState + synchronous commit (the rect cache snapshot runs in a layout effect) */
  apply: (fn: (s: SampleState) => SampleState) => void;
  labels: SampleLabels;
}

const plan = (i: number) => ({ index: i, total: SAMPLE_PLAN });

/** The recorded choreography (~10 s). Rejects with the ctx's stop value when the step is left. */
export async function runSample(ctx: SampleCtx): Promise<void> {
  const { presence: P, sleep, apply, labels } = ctx;
  await sleep(450);

  // 1 · the snake bites hero.png and carries it before city.mp4
  apply((s) => ({
    ...s,
    step: 1,
    clips: s.clips.map((c) => (c.id === "c-hero" ? { ...c, start: 6.5, claude: true } : c.id === "c-city" ? { ...c, start: 9, claude: true } : c)),
  }));
  P.dispatch([
    { verb: "move", target: { clipId: "c-hero" }, name: "hero.png", label: labels.swap, planStep: plan(1) },
    { verb: "move", target: { clipId: "c-city" }, name: "city.mp4", label: labels.swap, planStep: plan(1) },
  ]);
  await sleep(2300);

  // 2 · two strikes around the pause in talk.mp4, then the middle piece is swallowed (ripple −4 s)
  apply((s) => {
    const t = s.clips.find((c) => c.id === "c-talk")!;
    return {
      ...s,
      step: 2,
      clips: [
        ...s.clips.filter((c) => c.id !== "c-talk"),
        { ...t, id: "c-talk-a", dur: 1.8, claude: true },
        { ...t, id: "c-talk-b", start: 1.8, dur: 4, claude: true },
        { ...t, id: "c-talk-c", start: 5.8, dur: 0.7, claude: true },
      ],
    };
  });
  P.dispatch([
    { verb: "strike", target: { clipId: "c-talk-a", trackId: "v1" }, clipIds: ["c-talk-a", "c-talk-b"], name: "talk.mp4", time: 1.8, label: labels.cut, planStep: plan(2) },
    { verb: "strike", target: { clipId: "c-talk-b", trackId: "v1" }, clipIds: ["c-talk-b", "c-talk-c"], name: "talk.mp4", time: 5.8, label: labels.cut, planStep: plan(2) },
  ]);
  await sleep(1500);
  let slid: string[] = [];
  apply((s) => {
    slid = s.clips.filter((c) => c.track === "v1" && c.start >= 5.8 - 1e-6).map((c) => c.id);
    return { ...s, clips: s.clips.filter((c) => c.id !== "c-talk-b").map((c) => (slid.includes(c.id) ? { ...c, start: c.start - 4 } : c)) };
  });
  P.dispatch({ verb: "remove", target: { clipId: "c-talk-b", trackId: "v1" }, clipIds: slid, name: "talk.mp4", label: labels.remove, planStep: plan(2), count: 1 });
  await sleep(1400);

  // 3 · ink the title on T1
  apply((s) => ({ ...s, step: 3, clips: [...s.clips, { id: "t-title", track: "t1", start: 0.2, dur: 2.6, kind: "text", name: labels.caption, claude: true }] }));
  P.dispatch({ verb: "ink", target: { clipId: "t-title" }, name: `«${labels.caption}»`, label: labels.title, planStep: plan(3) });
  await sleep(1250);
  apply((s) => ({ ...s, caption: true }));
  await sleep(350);

  // 4 · gaze: the slit widens over the frame, brackets snap, the result is checked
  apply((s) => ({ ...s, step: 4 }));
  P.dispatch({ verb: "look", target: { region: "viewer" }, times: [0.8, 3.4], label: labels.look, planStep: plan(4), edit: false });
  await sleep(2300);
  apply((s) => ({ ...s, step: 5 }));
}

// ── procedural footage ───────────────────────────────────────────────────────────────────────

const PAL: Record<SampleArtKind, readonly [string, string, string, string]> = {
  portrait: ["#14182c", "#e2734f", "#f6c27a", "#2c2344"], // sunset studio, a talking head
  landscape: ["#0b1220", "#3f78c9", "#cfe3ff", "#162746"], // blue-hour city
  product: ["#17140c", "#c99a2e", "#fff0c2", "#2e2612"], // golden product shot
};

const cache = new Map<string, string>();

/** A poster for a sample clip as a data: URI (content, not chrome: it carries its own colours). */
export function sampleArt(kind: SampleArtKind, w = 320, h = 180): string {
  const key = `${kind}:${w}:${h}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [bg, a, b, d] = PAL[kind];
  const m = Math.min(w, h);
  let fig = "";
  if (kind === "portrait") {
    const fx = w * 0.47;
    fig = `<g filter="url(#s)" opacity=".94"><ellipse cx="${fx}" cy="${h * 0.44}" rx="${m * 0.15}" ry="${m * 0.19}" fill="${d}"/><path d="M${fx - m * 0.42} ${h} C${fx - m * 0.36} ${h * 0.7} ${fx - m * 0.16} ${h * 0.64} ${fx} ${h * 0.64} S${fx + m * 0.36} ${h * 0.7} ${fx + m * 0.42} ${h}Z" fill="${d}"/></g>`;
  } else if (kind === "landscape") {
    let towers = "";
    for (let i = 0; i < 14; i++) {
      const x = (i / 14) * w + ((i * 37) % 11);
      const tw = w * (0.035 + ((i * 13) % 5) * 0.008);
      const th = h * (0.22 + ((i * 29) % 7) * 0.06);
      towers += `<rect x="${x.toFixed(1)}" y="${(h - th).toFixed(1)}" width="${tw.toFixed(1)}" height="${th.toFixed(1)}" fill="${d}"/>`;
    }
    fig = `<g opacity=".96">${towers}</g><rect y="${h * 0.9}" width="${w}" height="${h * 0.1}" fill="${bg}"/>`;
  } else {
    const px = w * 0.5;
    fig = `<g filter="url(#s)"><rect x="${px - m * 0.13}" y="${h * 0.3}" width="${m * 0.26}" height="${m * 0.46}" rx="${m * 0.05}" fill="${d}"/><ellipse cx="${px}" cy="${h * 0.3 + m * 0.46}" rx="${m * 0.24}" ry="${m * 0.04}" fill="#000" opacity=".35"/></g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><radialGradient id="g1" cx=".58" cy=".3" r=".7"><stop offset="0" stop-color="${b}" stop-opacity=".95"/><stop offset=".35" stop-color="${a}" stop-opacity=".75"/><stop offset="1" stop-color="${bg}" stop-opacity="0"/></radialGradient><radialGradient id="g2" cx=".22" cy=".78" r=".55"><stop offset="0" stop-color="${a}" stop-opacity=".55"/><stop offset="1" stop-color="${bg}" stop-opacity="0"/></radialGradient><radialGradient id="v" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient><filter id="s"><feGaussianBlur stdDeviation="${(m * 0.012).toFixed(2)}"/></filter></defs><rect width="${w}" height="${h}" fill="${bg}"/><rect width="${w}" height="${h}" fill="url(#g1)"/><rect width="${w}" height="${h}" fill="url(#g2)"/>${fig}<rect width="${w}" height="${h}" fill="url(#v)"/></svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  cache.set(key, uri);
  return uri;
}

/** RMS bars as an SVG mask (2 px bars, 1 px gaps, mirrored, §4.10); the colour comes from CSS. */
export function sampleWave(seed: number, h = 16): string {
  const key = `w:${seed}:${h}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let s = (seed * 7919 + 13) % 233280;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  let env = 0.5;
  let bars = "";
  for (let i = 0; i < 160; i++) {
    env = Math.max(0.08, Math.min(1, env + (rnd() - 0.5) * 0.35));
    const bh = Math.max(0.06, env * (0.55 + rnd() * 0.45)) * h * 0.8;
    bars += `<rect x="${i * 3}" y="${((h - bh) / 2).toFixed(1)}" width="2" height="${bh.toFixed(1)}" rx=".6"/>`;
  }
  const uri = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="${h}" viewBox="0 0 480 ${h}"><g fill="#000">${bars}</g></svg>`)}")`;
  cache.set(key, uri);
  return uri;
}
