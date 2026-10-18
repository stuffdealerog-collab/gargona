# gargona.anim-map/1 — the animation map of a motion composition

Status: stage 0, E5.1 of the plan (Obsidian `Стратегия 2026-10/18`, E5; note 08 §2). Producer: `assets/motion/runtime.js`. TypeScript types and validator: `src/craft/core/anim-map.ts`. Headless tool: `scripts/craft/anim-map.mjs`. Test: `test/craft-anim-map.mjs`.

## Кратко (для владельца)

- Рантайм моушна теперь умеет отдать **карту анимаций**: какие слои есть, что в каждом движется, с какого момента, сколько, по какой кривой, от какого значения к какому, и где каждый слой (и каждая буква текста) стоит на каждом кадре.
- Карта — **в нашей схеме, не в форматах GSAP** (решение по варианту Б, 13 №81): её читает судья «Взгляд мастера», и её же сможет проигрывать наш движок предпросмотра на WAAPI или Motion в редакторе слоёв. GSAP при этом только наблюдается: вызовы записываются, работа GSAP не меняется (одно исключение — ниже, это исправление рендера).
- Работает и с кодом без контракта слоёв: слоем становится то, что двигает GSAP, CSS-анимация или Web Animations, **и любой видимый текст** — статичный заголовок, субтитры, которые пишет onFrame (как в шаблоне captions.html). SplitText-буквы собираются в один слой текста.
- Исправлены ошибки рантайма: (1) после перемотки вперёд за конец «корневого» твина перемотка назад показывала его конечное состояние; (2) `gsap.set` внутри onFrame рисовался только на следующем кадре и оставался «будущим» твином после перемотки назад, а корневой таймлайн копил по твину на кадр. Теперь один и тот же момент всегда даёт одну и ту же картинку, а память не растёт.

## How to get it

```js
// inside a composition (or through webContents.executeJavaScript in the motion head)
const map = await gargona.animMap();                                  // the map
const withBoxes = await gargona.animMap({ frames: { fps: 10 } });     // + layer boxes per frame
const withGlyphs = await gargona.animMap({ frames: { fps: 10, glyphs: true, start: 0, end: 3 } });
gargona.layerBoxes({ glyphs: true });                                 // boxes at the current time only
window.__gargonaAnimMap(opts);                                        // same as gargona.animMap, for the host
```

```sh
npx electron scripts/craft/anim-map.mjs composition.html --width 1080 --height 1920 --duration 6 --frames 10 --glyphs --out map.json
npx electron scripts/craft/anim-map.mjs --batch jobs.json   # many compositions in one process
```

The tool opens a private offscreen window with a temporary profile and `GARGONA_HOME`; the window cannot reach the network. It builds the page with the motion head's own `MotionHost.document` when `dist/main` is built.

Taking a map is read-only for the composition: it waits for `gargona.ready`, measures, and returns the composition to the time it showed. GSAP callbacks are suppressed while it reads values and probes clocks; while it samples frames and on the way back they run as in any render (an `onUpdate` that writes a counter's text must have written it before glyphs are measured). Seeks asked for meanwhile run right after it, and their promises resolve once that frame is done. Rendering never pays for it: nothing is computed until a map is asked for.

## What is observed

| Engine | How | What becomes an animation |
|---|---|---|
| GSAP 3 (`gargona://lib/gsap`, or a copy a composition loads) | `gsap.to/from/fromTo/set` and the same on timelines are wrapped the moment `window.gsap` is defined; each call is noted by its vars object (method, call order, the keys the code wrote before timeline defaults were merged). The map walks the GSAP tree: the global timeline and every paused timeline or tween the composition drives itself. | One entry per tween × target × property. Stagger and keyframes come from GSAP's nested tweens (one per target or keyframe). |
| CSS animations, Web Animations | `document.getAnimations()`, keyframes and computed timing | One entry per property and keyframe interval (CSS applies the timing function per interval). CSS transitions are left out (reactions, not authored motion). |
| Anything else (canvas, three.js, onFrame code) | — | Not in `animations`; layers and boxes still come from `[data-layer]` and from the text in the DOM. |

Paused timelines are the common pattern (`tl.totalTime(t)` in `gargona.onFrame`). Their clock is measured: the map seeks across the composition, reads the timeline's time and fits `local = t · scale + offset` (`timelines[].clock`), and every probe in between must lie on that line within a frame. Times in the map are always composition seconds; an animation under a paused timeline that does not follow time, or follows it unevenly (`tl.progress(ease(t))`, a remap), is marked `offClock`, keeps its own times, and the map says so in `warnings`.

Values are observed through public APIs, not read from GSAP internals: the owning timeline is scrubbed to the start of the tween (`from`) and just before its end; the end value is solved through the tween's own ease, so another tween starting exactly at the end cannot be read by mistake. When a later tween of the same property starts before this one ends (`overlap`), the end value written in the code stands in and `approx` is set.

## Schema

```ts
interface AnimMap {
  schema: "gargona.anim-map/1";
  composition: { width; height; fps; duration };   // pixels, seconds
  time: number;                                   // the time the composition showed
  engines: { gsap: string | null; waapi: boolean };
  layers: AnimLayer[];
  targets: AnimTarget[];
  timelines: AnimTimeline[];
  groups: AnimGroup[];        // one tween / CSS animation / Web Animation
  animations: Animation[];    // one property of one target over one interval
  eases: Record<string, Ease>;
  labels: { name; time; timeline }[];
  events: { time; kind: "call"; timeline }[];     // tl.call / delayedCall
  frames?: AnimFrames;        // only with animMap({ frames })
  warnings: string[];
  truncated: boolean;         // more than 5 000 animations
}
```

**Layer** — what the editor shows and the judge talks about.

| Field | Meaning |
|---|---|
| `id` | `data-layer` value (the contract of note 08 §1); else `#<element id>`; else `el<n>`; plain objects (counters, three.js vectors) get `obj<n>` and have no box |
| `name`, `role`, `edit` | `data-name`, `data-role` (title, card, caption…), `data-edit` (properties the editor may change) |
| `contract` | the element has `data-layer` |
| `kind` | `text`, `element`, `svg`, `image`, `video`, `canvas`, `object` |
| `selector`, `tag`, `text` | a CSS path to the element, its tag, its text (120 chars) |
| `font` | for text: family, weight, style, size (px), letter-spacing (px) |
| `parent` | the nearest enclosing layer in the DOM (the layer tree: a panel around a name and a role), null at the top; the text checks report the inner layer, not the panel that repeats its glyphs |

A target that is a small text fragment (a SplitText char, word or line) belongs to the nearest element with an id or `data-layer` up to three levels up; `targets[].part` is then true.

Text that no engine moves and no contract marks is found in the DOM, when the map starts and again on every sampled frame (captions written by `onFrame` appear later; their boxes are null before). Its layer is the block around the text: inline elements and SplitText-like fragments belong to it, a short pure-text block with an id up to three levels higher wins; text inside an existing layer stays with that layer. SVG `<text>` is a `text` layer. Scripts, styles, templates and invisible (`display: none`) elements are left out; text drawn on canvas or in WebGL cannot be seen, and the judge then skips the text checks (`no-input`) instead of passing them.

**Animation**

| Field | Meaning |
|---|---|
| `key` | override address for the layer editor, `anim:<layer>:<k>` (note 08 §3); `k` counts the layer's tweens in time order |
| `group`, `layer`, `target` | the tween it belongs to, its layer and target |
| `property` | neutral name: `x`, `y`, `z`, `xPercent`, `yPercent`, `rotate`, `rotateX`, `rotateY`, `scale`, `scaleX`, `scaleY`, `skewX`, `skewY`, `opacity` (GSAP `rotation`, `autoAlpha` map here); other CSS properties in kebab-case (`clip-path`, `background-color`, `transform` from CSS keyframes); `attr:<name>`; `text`; plugin names (`morphSVG`, `drawSVG`, `motionPath`…) with `opaque: true`; object keys as written |
| `unit` | `px`, `%`, `deg`, … or null |
| `start`, `duration` | composition seconds, first iteration |
| `end` | end of all repeats, null when it repeats forever |
| `ease` | key into `eases` |
| `from`, `to` | number or string (colours, clip paths, text) |
| `repeat`, `yoyo`, `repeatDelay` | `repeat: -1` is forever |
| `engine` | `gsap`, `css`, `waapi` |
| `declared` | the value the code wrote for this property (informational, e.g. `"+=100"`) |
| `approx`, `overlap`, `offClock`, `repeatedBy` | see above; `repeatedBy` names a repeating parent of which only the first cycle is listed |

**Group** carries `method` (`to`, `from`, `fromTo`, `set`, `css-animation`, `animate`), `call` (order of the GSAP call in the code), `declared` and `declaredFrom` (vars as the code wrote them: the judge's provenance for "an ease nobody chose"), `stagger`, `keyframes`, `timeline`.

**Ease** — `samples`: eased progress at 41 points (p = 0, 1/40 … 1); `overshoot`: leaves 0..1 (back, elastic); `family` and `direction` parsed from the name. A preview engine plays it as CSS `linear(...)` from the samples, so no GSAP is needed to reproduce a curve.

**Frames** (`animMap({ frames })`) — `times` and, per layer, `boxes`: `[x, y, width, height, opacity]` in composition pixels (opacity multiplied up the tree; 0 when hidden), null when not rendered. With `glyphs: true`, per text layer and frame: `chars` (no spaces) and `rects` (4 numbers per glyph) — what М8 «текст за краем», Н6 tracking and Н8 fallback glyphs need.

**Look** (sprint 2: М4 and the blur that hides М11; absent in older maps) — read-only computed styles, merged (largest value) over five sampled times (start, quarters, end of the frames window; the current time without `frames`):

| Field | What |
|---|---|
| `layers[].look` | per element layer: `blur` (`filter: blur()` px), `backdrop` (`backdrop-filter: blur()` px — frosted glass), `glow` (widest box-, text- or drop-shadow in a light or saturated colour, blur px), `radial` (radial-gradient layers in its background), `round` (pill or circle corners), `translucent` (own background alpha 0.02–0.9) |
| `look.ground` | the darkest opaque ground over the times: the last opaque background among `html`, `body` and frame-covering elements (`color`, relative `luminance`, `radial`); `color: null` for a transparent overlay |
| `look.decor` | up to 40 elements that are not layers but carry a tell (a blurred blob, a glow behind a title): `selector`, `look`, `box` |
| `look.times` | composition times the look was sampled at |

The judge reads it in `lookTells(map)` / `glassGlow(map)` (М4: two or more of dark ground, coloured glow, frosted glass — in the centre or not —, blob, asked as a question) and in `strobingMoves(map)` (М11: a layer moving faster than 36 px per frame on a 1080p frame for 1.5 frames or more, seen in the frame, with no blur on it or an ancestor — a static CSS blur or a filter animation with a blur at that time). Both run in the full review only (`reviewAnimMap(map, { mode: "full" })`); the decision is in `docs/minimal-pairs.md`.

**Typography** (sprint 4, E18.2; absent in older maps) — `typography.samples`, one per text layer and text it showed (≤ 300; `typography.truncated` past that): `layer`, `text` (whitespace collapsed, `innerText` so a `<br>` stays a break), `from` / `to` (first and last time on screen), `missing` (per primary family: the characters it lacks, drawn by a fallback font; `all` when the family draws nothing of its text and no `H`, `a`, `0`, `Ж` — the font itself is missing; generic families are not checked) `synthetic` (optional, Н7: per web font family whose declared faces cannot serve the text — `{ family, weight, italic, bold, slant, faces }`, `bold` when a weight ≥ 600 is asked and the faces CSS matching picks stop under 600, `slant` when italic is asked and no italic or oblique face is declared; absent when nothing is faked, never for system fonts or with `font-synthesis: none`) and `rest` — the layout measured once the text stood still (glyph rects equal on two frames in a row; needs `frames` with `glyphs`): `at`, `size` (rendered px: the computed size × the scale on screen, read from the letters' rect heights against the font's ascent + descent, not from widths — kerned letters are narrower), `lines` (rendered lines, words joined by one space) and `pairs` (≤ 160, `[pair, kern, shift]` in em: the kerning the font has for the pair, and how far the pair sits from where the font with its kerning and letter-spacing puts it — 0 when kerned, ≈ −kern when the kerning was lost). Pairs are letters within a word, a line and one font; a boundary between text nodes is a word break unless both nodes are single letters under one parent (split text). Coverage by canvas metrics: a character the first family lacks is drawn exactly like the generic family behind it — compared for two generics that draw it differently (monospace, serif, cursive, fantasy); when every generic draws it alike, only a web font is called lacking. The faces a text needs are loaded first (`document.fonts.load`, ≤ 3 s), so an unloaded unicode-range subset is not taken for a missing glyph. The judge reads it in `core/typography.ts` (`docs/typography.md`).

`craft/core/anim-map.ts` adds `easeAt(map, ease, p)`, `valueAt(map, animation, t)` (repeat and yoyo included) and `layerMotion(map, layer)` (centres and speeds from the boxes).

## Decisions

- Our own schema, not GSAP's (13 №81, GSAP option B); the GSAP instrumentation only reads (08 §6: "перехват gsap.* для судьи только читает код"), with one fix of rendering: a `gsap.set` (or a zero-duration `gsap.to` / `fromTo`) made while a frame renders gets `immediateRender` on a copy of its vars. GSAP renders such calls at once unless an ancestor is paused, and the runtime pauses the global timeline to drive it: the set waited for the next frame (the frame showed the previous value) and lingered as a future tween after a scrub back. Timeline sets keep their positions.
- Observation through public APIs instead of reading GSAP's PropTweens: survives GSAP updates and works for any CSS property GSAP animates.
- The runtime keeps finished children on GSAP's global timeline (`autoRemoveChildren = false`): it scrubs that timeline backwards, and a removed tween stayed at its end state (a real rendering bug, `test/craft-anim-map.mjs` covers it). Zero-duration tweens made after the first frame (sets in `onFrame`, delayed calls) are removed once rendered, as GSAP does, so the root timeline does not grow frame after frame (300 seeks: no growth, tested); not after a seek with callbacks suppressed, where a passed delayed call has not fired yet. Cached renders made with the old runtime must be invalidated (handoff: `RUNTIME_VERSION` 5 → 6 in `src/main/motion-host.ts`).
- Limits: 5 000 animations per map, 5 000 sampled frames, 400 glyphs per layer and frame.
- The typography sampler only measures (canvas `measureText`, Range rects, `document.fonts.load` of the faces a text needs): rendering is unchanged, no `RUNTIME_VERSION` bump. `scripts/craft/anim-map.mjs` now starts a template's params from their declared defaults (`<script id="gargona-template">`), as `src/main/motion-host.ts` does: before, the shipped captions template asked for `font-family: "undefined"` in the harness.
- The look sampler only reads computed styles; it does not change rendering, so `RUNTIME_VERSION` in `src/main/motion-host.ts` (render cache key) needs no bump for it.
