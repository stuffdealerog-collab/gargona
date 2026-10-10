---
name: gargona-motion-design
description: Design and code motion graphics in Gargona's motion head — kinetic typography, titles, lower thirds, infographics, animated captions, logo stings, transitions, UI/product animations, 3D (three.js) scenes — as HTML/CSS/SVG/canvas/GSAP compositions rendered frame-exactly with alpha. Use for any request to animate text or graphics, make an intro/outro, motion design, "моушн", "анимируй", "сделай графику", or to fix how a motion graphic looks or moves.
---

# Motion design in Gargona

A composition is an HTML page Gargona renders frame by frame (any size, transparent by default).
Write it with `motion_create`, look with `motion_look`, iterate with `motion_update` (use `edits` find/replace
for small changes, `params` for content changes). Templates (`motion_templates`) are good starting points.

## Runtime contract
- Preloaded globals: `gsap` + every plugin registered (SplitText, DrawSVGPlugin, MorphSVGPlugin, MotionPathPlugin,
  CustomEase, ScrambleTextPlugin, TextPlugin, Flip, Physics2DPlugin, CustomBounce, CustomWiggle), `lottie`.
- three.js: `<script type="module"> import * as THREE from "three"; import {...} from "three/addons/...";`
- Fonts (Latin + Cyrillic): Inter Variable, Montserrat Variable, Manrope Variable, Unbounded Variable,
  Playfair Display Variable, Oswald Variable, JetBrains Mono Variable, Rubik Variable, Russo One, Bebas Neue.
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
    const s = new SplitText("#t", { type: "chars", mask: "lines" });
    tl.from(s.chars, { yPercent: 110, duration: 0.8, ease: "expo.out", stagger: 0.03 }, 0);
    tl.to(s.chars, { yPercent: -110, duration: 0.45, ease: "expo.in", stagger: 0.015 }, D - 0.6);
  }
</script>
```
- Rules: no network requests (everything is local), seeded `gargona.random` instead of `Math.random`,
  local files through `gargona.asset(path)`, wait for fonts/images/models with `gargona.ready`.
  Draw canvas/WebGL inside `onFrame`. Keep `preserveDrawingBuffer: true` for WebGL.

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
