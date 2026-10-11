---
name: gargona-motion-design
description: Design and code motion graphics in Gargona's motion head — kinetic typography, titles, lower thirds, infographics, animated captions, logo stings, transitions, UI/product animations, 3D (three.js) scenes — as HTML/CSS/SVG/canvas/GSAP (or anime.js) compositions rendered frame-exactly with alpha. Use for any request to animate text or graphics, make an intro/outro, motion design, "моушн", "анимируй", "сделай графику", or to fix how a motion graphic looks or moves.
---

# Motion design in Gargona

A composition is an HTML page Gargona renders frame by frame (any size, transparent by default).
Write it with `motion_create`, look with `motion_look`, iterate with `motion_update` (use `edits` find/replace
for small changes, `params` for content changes). Templates (`motion_templates`) are good starting points.

## Runtime contract
- Preloaded globals: `gsap` + every plugin registered (SplitText, DrawSVGPlugin, MorphSVGPlugin, MotionPathPlugin,
  CustomEase, ScrambleTextPlugin, TextPlugin, Flip, Physics2DPlugin, CustomBounce, CustomWiggle), `lottie`.
  GSAP is the main library: use it unless there is a reason not to.
- three.js: `<script type="module"> import * as THREE from "three"; import {...} from "three/addons/...";`
- Fonts (Latin + Cyrillic): Inter Variable, Montserrat Variable, Manrope Variable, Unbounded Variable,
  Playfair Display Variable, Oswald Variable, JetBrains Mono Variable, Rubik Variable, Russo One, Bebas Neue.
  Real italics: Inter, Montserrat, Playfair Display, JetBrains Mono, Rubik (others are slanted by the browser).
- `gargona`: `time, duration, fps, width, height, params, progress`, `onFrame(fn(t))`, `ready(promise)`,
  `ease.*`, `lerp, clamp, mapRange, smooth, stagger`, `random(seed)`, `asset(absolutePath)`.
- Time is virtual and deterministic. Canonical pattern:
```html
<div id="t">Headline</div>
<script>
  const P = gargona.params, W = gargona.width, H = gargona.height, D = gargona.duration;
  const u = Math.min(W, H) / 1080;            // design at 1080p, scale everything by u
  const tl = gsap.timeline({ paused: true });
  gargona.onFrame((t) => { tl.totalTime(t); }); // block body: never return the timeline
  gargona.ready(document.fonts.load(`800 ${100*u}px "Unbounded Variable"`).then(build));
  function build() {
    // Mask only what you split: "lines,chars" + mask "lines". With type "chars" alone mask:"lines" is
    // ignored and the letters sit visible (and tilted) on frame 0. linesClass "ln" names the masks
    // "ln-mask": give them room for descenders, e.g. .ln-mask{padding-bottom:.2em;margin-bottom:-.2em}
    const s = new SplitText("#t", { type: "lines,chars", mask: "lines", linesClass: "ln" });
    tl.from(s.chars, { yPercent: 110, duration: 0.8, ease: "expo.out", stagger: 0.03 }, 0);
    tl.to(s.chars, { yPercent: -110, duration: 0.45, ease: "expo.in", stagger: 0.015 }, D - 0.6);
  }
</script>
```
- Rules: compositions are sandboxed. `fetch`/XHR/WebSocket reach local files only. Libraries, styles and
  fonts may load from Google Fonts and public CDNs (cdn.jsdelivr.net, unpkg.com, cdnjs) as `<script src>`,
  `<link>` or `import`, never through `fetch`. A blocked request is reported back as a page error.
  Local files: the composition's folder, its project folder (workspace or `<name>.assets`) and files whose
  absolute paths you pass in `params`: pass media, logos and models as params and load them with
  `gargona.asset(gargona.params.logo)` (anything else is 403). Download remote images first
  (`media_import_url`, `project_workspace`).
  Wait for fonts/images/models with `gargona.ready`. Draw canvas/WebGL inside `onFrame`.
  Keep `preserveDrawingBuffer: true` for WebGL. Size from `gargona.width/height`, not `innerWidth/innerHeight`.
- Determinism: the same time always renders the same frame (any window, any order). `Math.random` is
  seeded (per frame inside `onFrame`), so build random layouts at load time, or use `gargona.random(seed)`
  for explicit control. `Date.now()` is virtual too.
- Fit text on real glyphs after fonts load (measure with a Range or `getBoundingClientRect`), not on a
  character count: wide display fonts (Unbounded) overflow a 9:16 frame otherwise.

### anime.js (optional alternative)
anime.js 4 (MIT) is available when a composition opts in. Its autoplaying `animate()`, `createTimeline()` and
`createTimer()` follow composition time exactly like GSAP (scrubbing, any start frame).
```html
<meta name="gargona-libs" content="anime">
<div class="dot"></div>
<script>
  const { animate, createTimeline, stagger } = anime;           // global from the opt-in
  animate(".dot", { x: 600, rotate: 180, duration: 1200, ease: "outExpo", delay: 200 });
  const tl = createTimeline({ defaults: { ease: "outQuad" } });
  tl.add(".dot", { scale: [0, 1], duration: 500 }, 0);
</script>
```
Or in a module: `import { animate, stagger } from "animejs";` (no meta needed). Times are milliseconds unless
`const { engine } = anime; engine.timeUnit = "s"` (set it first; durations, delays and positions are then in
seconds). Driving it yourself also works: `createTimeline({ autoplay: false })` and
`gargona.onFrame((t) => tl.seek(t * 1000))` (`tl.seek(t)` in seconds mode). Do not mix GSAP and anime.js on the same property.

## Craft
- **Timing**: entrances 0.4–0.9 s with `expo.out` / `power3.out`; exits 0.3–0.5 s with `expo.in`; hold readable
  text at least 1 s per 3 words. Stagger chars 0.02–0.04, words 0.06–0.1, items 0.08–0.15.
- **Overlap** everything: the next element starts before the previous one ends (offsets 0.1–0.2 s).
- **Hierarchy**: one hero element per moment; secondary info enters later and smaller.
- **Type**: max 2 families; headline 90–170 px at 1080p, body ≥ 28 px; tight tracking for display (-0.02em),
  wide tracking for small caps (0.15–0.3em). Keep 5% action-safe, 10% title-safe margins (more on 9:16 for UI).
- **Color**: use the brand kit (`editor_status` shows it); one accent; ensure text contrast on footage
  (shadow, stroke or a panel with backdrop blur).
- **Movement language**: masks/reveals (SplitText mask, clip-path inset), draw-on lines (DrawSVG),
  morphs (MorphSVG), path motion (MotionPath), counters (tween a number object), kinetic camera
  (scale + translate a wrapper), parallax layers. Motion blur feel: brief `filter: blur()` during fast moves.
- **Loops/backgrounds**: drive with `onFrame` math (sin/noise) so any frame is reproducible.
- **3D**: `three-orbit` template for products/GLB from Tripo; PBR material + RoomEnvironment for instant
  studio light; ACES tone mapping; slow orbit (0.3–0.6 turns per 6 s).

## QA loop (always)
1. `motion_look` at 4–6 times incl. 0.1 s, mid-entrance, hold, mid-exit and the last frame; `over: "checker"` for overlays.
2. Fix any reported page errors first.
3. Check text fits at the target aspect ratio (also render a 9:16 copy with width/height if the project is vertical).
4. Place it (`start`) and `timeline_look` over the real footage — contrast and safe areas change everything.
