// Boot intro (DESIGN §5.1): pure HTML + CSS that paints before React mounts. The CSP allows inline
// styles but no inline scripts, so the whole 0–2150 ms choreography is CSS keyframes driven by one
// registered custom property (--gb-p, 0 → 1 along the strand). Intro.tsx adopts the same DOM,
// handles skip and flies the lock-up into the Home rail (2150–2600 ms).
//
// The strand and the coil are ONE path (pathLength = 1): a lead-in that swims in from the left,
// passes under the mark, loops up its right side and enters the tail, then the G centreline.
// A comet of stacked dashes rides it (only the last ~40 % stays lit); behind the comet a mask
// reveals the filled G body; the head is a separate copy that pops in with the slit pupil.
//
// The paste-ready file is generated from this module (see intro/tools/gen-boot.mjs), so the snippet
// in index.html and the playground replay can never drift apart.
import { markGeometry, type Pt } from "../brand/geometry";
import { translate } from "../i18n";

export const BOOT_ROOT_ID = "g-boot";

/** Mark size in the intro lock-up, px. Word 0.62×, gap 0.4×, the same proportions as <Lockup>. */
export const BOOT_MARK_PX = 64;

/** Choreography beats in ms from first paint (DESIGN §5.1). */
export const BOOT_T = {
  /** the lilac point appears */
  spark: 200,
  /** the point starts to travel */
  travel: 250,
  /** the comet reaches the snout; the head pops */
  head: 1300,
  /** the slit pupil opens */
  eye: 1390,
  /** one tongue flick (first run only) */
  tongue: 1470,
  /** wordmark letters start to rise (30 ms stagger) */
  word: 1350,
  /** «Много голов. Один взгляд.» */
  line: 1850,
  /** everything is resolved; skip jumps here; the hand-off starts */
  hold: 2150,
  /** hand-off (fly to the rail) is over */
  end: 2600,
  /** later launches: the mark draws in this long */
  short: 500,
} as const;

/**
 * Opened by Gargona-Setup (<html data-intro-from="installer">): the Setup ends on the drawn G alone,
 * mid-window, 64 px, on the void with the bloom; the app's window appears showing exactly that frame
 * (it is shown only once painted) while the Setup dissolves above it in 150 ms. From there the intro
 * continues instead of starting over: the G glides left into the lock-up as the letters rise, then the
 * line, then the usual hand-off to Home — no second drawing of the coil.
 */
export const BOOT_HANDOFF = {
  /** the Setup's last frame is held while the Setup window dissolves above it */
  holdStill: 150,
  /** the G slides from the window centre to its lock-up place */
  slide: 600,
  /** wordmark letters start to rise (30 ms stagger) */
  word: 230,
  /** «Много голов. Один взгляд.» */
  line: 640,
  /** resolved: the hand-off to Home / onboarding starts */
  hold: 1150,
} as const;

const f = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

interface Cubic {
  p0: Pt;
  c1: Pt;
  c2: Pt;
  p1: Pt;
}

function catmullCubics(points: Pt[]): Cubic[] {
  const out: Cubic[] = [];
  const n = points.length;
  const at = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    out.push({
      p0: p1,
      c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      p1: p2,
    });
  }
  return out;
}

function cubicAt(c: Cubic, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return { x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p1.x, y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p1.y };
}

function cubicLength(c: Cubic, steps = 48): number {
  let len = 0;
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const p = cubicAt(c, i / steps);
    len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return len;
}

const cubicsD = (cs: Cubic[]) => cs.map((c) => `C${f(c.c1.x)} ${f(c.c1.y)} ${f(c.c2.x)} ${f(c.c2.y)} ${f(c.p1.x)} ${f(c.p1.y)}`).join("");

/** Parse the "M x y C … C …" string the geometry module emits into cubics. */
function parseCubics(d: string): Cubic[] {
  const nums = d.replace(/[MC]/g, " ").trim().split(/[\s,]+/).map(Number);
  let p0 = { x: nums[0], y: nums[1] };
  const out: Cubic[] = [];
  for (let i = 2; i + 5 < nums.length; i += 6) {
    const c = { p0, c1: { x: nums[i], y: nums[i + 1] }, c2: { x: nums[i + 2], y: nums[i + 3] }, p1: { x: nums[i + 4], y: nums[i + 5] } };
    out.push(c);
    p0 = c.p1;
  }
  return out;
}

export interface BootGeometry {
  /** lead-in + G centreline, mark-grid units (24 = the mark box) */
  strand: string;
  /** short tail extension + G centreline: the body reveal mask */
  reveal: string;
  body: string;
  eye: string;
  eyeBox: { cx: number; cy: number; w: number; h: number };
  tongue: string;
  snout: Pt;
  /** head clip rectangle */
  headClip: { x: number; y: number; w: number; h: number };
  /** lengths in grid units */
  leadLen: number;
  gLen: number;
  revealLen: number;
  /** where the body reveal stops (fraction of the reveal path): the neck, where the head copy takes over */
  revealEnd: number;
  /** share of the strand that is the lead-in */
  leadShare: number;
}

let geoCache: BootGeometry | null = null;

export function bootGeometry(): BootGeometry {
  if (geoCache) return geoCache;
  const g = markGeometry("l");
  const T = g.tail;
  // heading at the tail: the ring runs counter-clockwise from −42°, so the body leaves the tail
  // pointing up-left (−132°)
  const a = ((-42 - 90) * Math.PI) / 180;
  const u = { x: Math.cos(a), y: Math.sin(a) };
  const Q = { x: T.x - u.x * 2.6, y: T.y - u.y * 2.6 };
  // Swims in from the left with a slow undulation, passes under the ring, loops up the right side
  // and slides into the G's opening: one inward spiral that ends as the coil.
  const leadPts: Pt[] = [
    { x: -62, y: 16.5 },
    { x: -50, y: 12.8 },
    { x: -37, y: 17.2 },
    { x: -24, y: 23.4 },
    { x: -11, y: 26.2 },
    { x: 2, y: 28.6 },
    { x: 15, y: 28.4 },
    { x: 24.6, y: 23.6 },
    { x: 28.6, y: 14.6 },
    Q,
    T,
  ];
  const lead = catmullCubics(leadPts);
  const gCubics = parseCubics(g.centreline);
  const leadLen = lead.reduce((s, c) => s + cubicLength(c), 0);
  const gLen = gCubics.reduce((s, c) => s + cubicLength(c), 0);
  const strand = `M${f(leadPts[0].x)} ${f(leadPts[0].y)}` + cubicsD(lead) + cubicsD(gCubics);
  // reveal: start 0.9 units behind the tail so the rounded tail cap is uncovered too
  const R0 = { x: T.x - u.x * 0.9, y: T.y - u.y * 0.9 };
  const reveal = `M${f(R0.x)} ${f(R0.y)}L${f(T.x)} ${f(T.y)}` + cubicsD(gCubics);
  const revealLen = 0.9 + gLen;
  // the head is 6.2 grid units (MarkTune "l".headLen); the reveal stops just past the neck
  const headLen = 6.2;
  const neckS = 0.9 + gLen - headLen + 0.32;
  const s = g.snout;
  return (geoCache = {
    strand,
    reveal,
    body: g.body,
    eye: g.eye,
    eyeBox: g.eyeBox,
    tongue: g.tongue,
    snout: s,
    headClip: { x: s.x - 0.8, y: s.y - 3.2, w: headLen + 0.8 + 0.06, h: 6.4 },
    leadLen,
    gLen,
    revealLen,
    revealEnd: neckS / revealLen,
    leadShare: leadLen / (leadLen + gLen),
  });
}

/** Comet layers along the strand: [dash length in grid units, width, opacity]. Tail is long and faint. */
const TRAIL: readonly [number, number, number][] = [
  [52, 0.34, 0.12],
  [36, 0.46, 0.2],
  [24, 0.6, 0.32],
  [14, 0.74, 0.5],
  [7, 0.88, 0.76],
  [2.6, 1.02, 1],
];
/** Glow pass under the comet (dark theme only). */
const GLOW: [number, number, number] = [16, 3.4, 0.14];
/** The travelling point: core, halo, bloom (tiny dashes with round caps = dots). */
const SPARK: readonly [number, number][] = [
  [1.45, 1],
  [2.6, 0.42],
  [4.4, 0.2],
  [7, 0.1],
  [11, 0.05],
];

const SPRING_POP = "linear(0,.151,.468,.799,1.048,1.182,1.213,1.175,1.106,1.036,.986,.959,.955,.964,.98,.994,1.004,1.009,1.01,1.007,1)";

function css(geo: BootGeometry): string {
  const LT = geo.leadLen + geo.gLen;
  const n = (v: number) => (Math.round(v * 10000) / 10000).toString();
  const S = BOOT_MARK_PX;
  const drop = S * (1 - 11.9 / 24) - (0.67 * 0.62 * S) / 2; // same baseline drop as <Lockup>
  const T = BOOT_T;
  const travel = T.head - T.travel;
  const eb = geo.eyeBox;
  const sn = geo.snout;
  const headC = { x: sn.x + 3.0, y: sn.y };
  const trail = TRAIL.map(([len, w, o], i) => `#g-boot .gb-t${i}{stroke-width:${w};opacity:${o};stroke-dasharray:${n(len / LT)} 2;stroke-dashoffset:calc(${n(len / LT)} - var(--gb-p))}`).join("\n");
  const spark = SPARK.map(([w, o], i) => `#g-boot .gb-k${i}{stroke-width:${w};opacity:${o}}`).join("\n");
  // reveal end r = clamp(0, g − lag, revealEnd), where g is the comet's progress along the G
  const lag = 3.2 / geo.revealLen;
  const gOf = `(var(--gb-p) * ${n(LT)} - ${n(geo.leadLen)} + 0.9) / ${n(geo.revealLen)}`;
  // installer hand-off: how far the resolved mark's centre sits above the window's centre. The centred
  // column holds the lock-up (the mark box stands on the word's baseline, the word's descender hangs
  // ~0.14 em below it), a 26 px gap and the 22 px line; its 3vh bottom padding adds 1.5vh (in the CSS).
  const HO = BOOT_HANDOFF;
  const wordPx = S * 0.62;
  const lockupH = S + 0.143 * wordPx; // measured: 69.7 px at 64 px (Unbounded 500, line-height 1)
  const handoffDy = (lockupH + 26 + 22) / 2 - (drop + S / 2);
  return `
@property --gb-p { syntax: "<number>"; inherits: true; initial-value: 0; }
#g-boot{--gb-bg:var(--bg-0,#08080A);--gb-ink:var(--text-1,#EDEDF0);--gb-dim:var(--text-3,#8F8F9A);--gb-agent:var(--agent,#B6A8FF);--gb-core:var(--agent-core,#8E74FF);--gb-glow:var(--agent-glow,rgba(142,116,255,.42));--gb-note:var(--note-fill,#FF5F45);--gb-spark:#ECE8FF;--gb-glow-on:1;
--gb-ease-out:cubic-bezier(.16,1,.3,1);--gb-spring:${SPRING_POP};
position:fixed;inset:0;z-index:calc(var(--z-intro,100) + 1);overflow:hidden;cursor:default;user-select:none;-webkit-user-select:none;color:var(--gb-ink);--gb-p:0;animation:gb-p ${travel}ms cubic-bezier(.42,0,.2,1) ${T.travel}ms both}
html[data-theme="light"] #g-boot{--gb-bg:var(--bg-0,#E8E7E3);--gb-ink:var(--text-1,#141416);--gb-dim:var(--text-3,#5F5F6B);--gb-agent:var(--agent,#5A40E0);--gb-core:var(--agent-core,#6E55F2);--gb-glow:var(--agent-glow,rgba(110,85,242,.28));--gb-spark:var(--agent-core,#6E55F2);--gb-glow-on:0}
#g-boot .gb-bg{position:absolute;inset:0;background:var(--gb-bg)}
#g-boot .gb-markbox{position:relative;top:${f(drop)}px;display:inline-block;width:${S}px;height:${S}px;flex:none}
#g-boot .gb-bloom{position:absolute;left:50%;top:50%;width:720px;height:720px;margin:-360px 0 0 -360px;border-radius:50%;pointer-events:none;opacity:0;
background:radial-gradient(closest-side,color-mix(in srgb,var(--gb-glow) 70%,transparent),color-mix(in srgb,var(--gb-glow) 22%,transparent) 34%,color-mix(in srgb,var(--gb-glow) 6%,transparent) 62%,transparent);animation:gb-bloom ${T.hold}ms linear both}
#g-boot .gb-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px;padding-bottom:3vh}
#g-boot .gb-lockup{display:inline-flex;align-items:baseline;gap:${f(S * 0.4)}px;line-height:1;will-change:transform}
#g-boot .gb-mark{position:relative;display:block;width:${S}px;height:${S}px;overflow:visible;color:var(--gb-agent);animation:gb-ink 520ms ease ${T.word}ms both}
#g-boot .gb-word{display:inline-block;font:500 ${f(S * 0.62)}px/1 "Unbounded Variable","Unbounded","Segoe UI",system-ui,sans-serif;letter-spacing:-.01em;white-space:nowrap;color:var(--gb-ink)}
#g-boot .gb-word>i{display:inline-block;font-style:normal;animation:gb-rise 560ms var(--gb-ease-out) ${T.word}ms both}
${[1, 2, 3, 4, 5, 6, 7].map((k) => `#g-boot .gb-word>i:nth-child(${k}){animation-delay:${T.word + (k - 1) * 30}ms}`).join("")}
#g-boot .gb-line{margin:0;font:420 14px/22px "Inter Variable","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;letter-spacing:.01em;color:var(--gb-dim);animation:gb-line 420ms var(--gb-ease-out) ${T.line}ms both}
#g-boot .gb-line>span{display:none}
html:not([lang^="uz"]):not([lang^="en"]) #g-boot .gb-line>[data-l="ru"],html[lang^="uz"] #g-boot .gb-line>[data-l="uz"],html[lang^="en"] #g-boot .gb-line>[data-l="en"]{display:inline}
#g-boot .gb-strand{fill:none;stroke:var(--gb-agent);stroke-linecap:round;stroke-linejoin:round;animation:gb-out 180ms ease-in ${T.head}ms both}
${trail}
#g-boot .gb-glowpass{stroke:var(--gb-core);stroke-width:${GLOW[1]};opacity:calc(${GLOW[2]} * var(--gb-glow-on));stroke-dasharray:${n(GLOW[0] / LT)} 2;stroke-dashoffset:calc(${n(GLOW[0] / LT)} - var(--gb-p))}
#g-boot .gb-spark{fill:none;stroke:var(--gb-core);stroke-linecap:round;stroke-dasharray:.0006 2;stroke-dashoffset:calc(.0006 - var(--gb-p));mix-blend-mode:plus-lighter;animation:gb-spark ${T.head + 260}ms linear both}
${spark}
#g-boot .gb-k0{stroke:var(--gb-spark)}
html[data-theme="light"] #g-boot .gb-spark{mix-blend-mode:normal}
html[data-theme="light"] #g-boot :is(.gb-k3,.gb-k4){display:none}
#g-boot .gb-reveal{fill:none;stroke:#fff;stroke-width:7.2;stroke-linecap:butt;stroke-linejoin:round;stroke-dasharray:1 3;stroke-dashoffset:calc(1 - clamp(0, ${gOf} - ${n(lag)}, ${n(geo.revealEnd)}))}
#g-boot .gb-body,#g-boot .gb-headshape{fill:currentColor}
#g-boot .gb-head{transform-box:view-box;transform-origin:${f(headC.x)}px ${f(headC.y)}px;animation:gb-pop 520ms var(--gb-spring) ${T.head}ms both,gb-in 90ms linear ${T.head}ms both}
#g-boot .gb-eye{fill:var(--gb-bg);transform-box:view-box;transform-origin:${f(eb.cx)}px ${f(eb.cy)}px;animation:gb-open 170ms var(--gb-ease-out) ${T.eye}ms both,gb-eyelit 520ms ease ${T.word}ms both}
#g-boot .gb-tongue{fill:none;stroke:var(--gb-note);stroke-width:.45;stroke-linecap:round;stroke-linejoin:round;transform-box:view-box;transform-origin:${f(sn.x + 0.3)}px ${f(sn.y)}px;animation:gb-flick 170ms ease-out ${T.tongue}ms both}
@keyframes gb-p{from{--gb-p:0}to{--gb-p:1}}
@keyframes gb-p-short{from{--gb-p:${n(geo.leadShare)}}to{--gb-p:1}}
@keyframes gb-spark{0%,${n((T.spark / (T.head + 260)) * 100)}%{opacity:0}${n(((T.spark + 140) / (T.head + 260)) * 100)}%,${n((T.head / (T.head + 260)) * 100)}%{opacity:1}100%{opacity:0}}
@keyframes gb-out{to{opacity:0}}
@keyframes gb-in{from{opacity:0}}
@keyframes gb-bloom{0%{opacity:0}${n((T.spark / T.hold) * 100)}%{opacity:.18}${n((T.head / T.hold) * 100)}%{opacity:.85}100%{opacity:.4}}
@keyframes gb-ink{to{color:var(--gb-ink)}}
@keyframes gb-pop{from{transform:scale(.18)}to{transform:scale(1)}}
@keyframes gb-open{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes gb-eyelit{to{fill:var(--gb-agent)}}
@keyframes gb-flick{0%{transform:scaleX(0)}45%{transform:scaleX(1)}100%{transform:scaleX(0)}}
@keyframes gb-rise{from{opacity:0;transform:translateY(8px);filter:blur(3px)}to{opacity:1;transform:none;filter:none}}
@keyframes gb-line{from{opacity:0;transform:translateY(4px)}}
html[data-intro="short"] #g-boot{animation:gb-p-short ${T.short}ms cubic-bezier(.45,0,.2,1) both}
html[data-intro="short"] #g-boot .gb-word,html[data-intro="short"] #g-boot .gb-line,html[data-intro="short"] #g-boot .gb-tongue{display:none}
html[data-intro="short"] #g-boot .gb-markbox{top:0}
html[data-intro="short"] #g-boot .gb-mark{animation:none;color:var(--gb-ink)}
html[data-intro="short"] #g-boot .gb-strand{animation:gb-out 140ms ease-in ${T.short - 60}ms both}
html[data-intro="short"] #g-boot .gb-spark{animation:gb-out 140ms ease-in ${T.short - 60}ms both}
html[data-intro="short"] #g-boot .gb-head{animation:gb-pop 360ms var(--gb-spring) ${T.short - 140}ms both,gb-in 80ms linear ${T.short - 140}ms both}
html[data-intro="short"] #g-boot .gb-eye{animation:gb-open 140ms var(--gb-ease-out) ${T.short - 40}ms both,gb-eyelit 1ms linear 0ms both}
html[data-intro="short"] #g-boot .gb-bloom{animation:none;opacity:.35}
html[data-intro-from="installer"] #g-boot{animation:gb-p-done ${HO.hold}ms linear both}
html[data-intro-from="installer"] #g-boot :is(.gb-strand,.gb-spark,.gb-tongue){display:none}
html[data-intro-from="installer"] #g-boot .gb-mark{animation:none;color:var(--gb-ink)}
html[data-intro-from="installer"] #g-boot .gb-head{animation:none}
html[data-intro-from="installer"] #g-boot .gb-eye{animation:none;fill:var(--gb-agent)}
html[data-intro-from="installer"] #g-boot .gb-bloom{animation:none;opacity:.4}
html[data-intro-from="installer"] #g-boot .gb-lockup{animation:gb-handoff ${HO.slide}ms cubic-bezier(.16,1,.3,1) ${HO.holdStill}ms both}
${[1, 2, 3, 4, 5, 6, 7].map((k) => `html[data-intro-from="installer"] #g-boot .gb-word>i:nth-child(${k}){animation-delay:${HO.word + (k - 1) * 30}ms}`).join("")}
html[data-intro-from="installer"] #g-boot .gb-line{animation-delay:${HO.line}ms}
@keyframes gb-p-done{from{--gb-p:1}to{--gb-p:1}}
@keyframes gb-handoff{from{transform:translate(calc(50% - ${f(S / 2)}px),calc(1.5vh + ${f(handoffDy)}px))}}
html[data-motion="reduce"] #g-boot,html[data-motion="reduce"] #g-boot *{animation-duration:1ms!important;animation-delay:0s!important}
html[data-motion="reduce"] #g-boot .gb-strand,html[data-motion="reduce"] #g-boot .gb-spark,html[data-motion="reduce"] #g-boot .gb-tongue{display:none}
@media (prefers-reduced-motion:reduce){
html:not([data-motion="full"]) #g-boot,html:not([data-motion="full"]) #g-boot *{animation-duration:1ms!important;animation-delay:0s!important}
html:not([data-motion="full"]) #g-boot .gb-strand,html:not([data-motion="full"]) #g-boot .gb-spark,html:not([data-motion="full"]) #g-boot .gb-tongue{display:none}}
#g-boot[data-leaving]{pointer-events:none}
`.trim();
}

function svg(geo: BootGeometry): string {
  const hc = geo.headClip;
  const uses = TRAIL.map((_, i) => `<use href="#gb-path" class="gb-t${i}"/>`).join("");
  const sparks = SPARK.map((_, i) => `<use href="#gb-path" class="gb-k${SPARK.length - 1 - i}"/>`).join("");
  return (
    `<svg class="gb-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">` +
    `<defs>` +
    `<path id="gb-path" d="${geo.strand}" pathLength="1"/>` +
    `<path id="gb-bodyp" d="${geo.body}"/>` +
    `<mask id="gb-mask" maskUnits="userSpaceOnUse" x="-4" y="-4" width="32" height="32"><path class="gb-reveal" d="${geo.reveal}" pathLength="1"/></mask>` +
    `<clipPath id="gb-clip"><rect x="${f(hc.x)}" y="${f(hc.y)}" width="${f(hc.w)}" height="${f(hc.h)}"/></clipPath>` +
    `</defs>` +
    `<use href="#gb-bodyp" class="gb-body" mask="url(#gb-mask)"/>` +
    `<g class="gb-head"><use href="#gb-bodyp" class="gb-headshape" clip-path="url(#gb-clip)"/><path class="gb-eye" d="${geo.eye}"/></g>` +
    `<path class="gb-tongue" d="${geo.tongue}"/>` +
    `<g class="gb-strand"><use href="#gb-path" class="gb-glowpass"/>${uses}</g>` +
    `<g class="gb-spark">${sparks}</g>` +
    `</svg>`
  );
}

/** The boot intro markup: one <style> and one #g-boot element. Paste right after <body>. */
export function bootIntroMarkup(): string {
  const geo = bootGeometry();
  const letters = "gargona".split("").map((c) => `<i>${c}</i>`).join("");
  const line = (["ru", "uz", "en"] as const).map((l) => `<span data-l="${l}">${translate(l, "brand.line")}</span>`).join("");
  return (
    `<style id="g-boot-style">\n${css(geo)}\n</style>\n` +
    `<div id="${BOOT_ROOT_ID}" aria-hidden="true">` +
    `<div class="gb-bg"></div>` +
    `<div class="gb-center"><div class="gb-lockup"><span class="gb-markbox"><span class="gb-bloom"></span>${svg(geo)}</span><span class="gb-word" translate="no">${letters}</span></div>` +
    `<p class="gb-line">${line}</p></div>` +
    `</div>`
  );
}

/** The paste-ready snippet with its header comment. */
export function bootIntroSnippet(): string {
  return (
    `<!-- Gargona boot intro (docs/DESIGN.md §5.1). GENERATED by src/renderer-next/intro/tools/gen-boot.mjs from\n` +
    `     src/renderer-next/intro/boot.ts; do not edit by hand. Paste as the first child of <body> in the renderer's\n` +
    `     index.html. Pure HTML + CSS (the CSP has no inline scripts); Intro.tsx adopts #g-boot, handles skip and\n` +
    `     the hand-off. <html data-intro="short"> = later launches (500 ms mark), data-motion="reduce" = static. -->\n` +
    bootIntroMarkup() +
    `\n<!-- /Gargona boot intro -->\n`
  );
}
