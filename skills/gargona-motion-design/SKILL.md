---
name: gargona-motion-design
description: Design and code motion graphics for video in Gargona's motion head — kinetic typography, titles, lower thirds, infographics, animated captions, logo stings, transitions, UI/product animations, 3D (three.js) scenes — as HTML/CSS/SVG/canvas/GSAP (or anime.js) compositions rendered frame-exactly with alpha, including typography and fonts for Latin, Cyrillic and Uzbek (oʻ, gʻ) in titles and captions. Use for any request to animate text or graphics in a video, make an intro/outro, motion design, "моушн", "анимируй титры", "сделай графику для ролика", "шрифт для ролика или титров", or to fix how a motion graphic in a video looks or moves.
---

# Motion design in Gargona

A composition is an HTML page Gargona renders frame by frame (any size, transparent by default).
Write it with `motion_create`, look with `motion_look`, iterate with `motion_update` (`edits` find/replace
for small code changes, `params` for content and timing changes).

There is no house style. Every timing, curve, font and colour in a piece comes from somewhere you can name:
the creator's decision, the brand kit, the brief, a reference, the creator's earlier work, or your own reasoned
choice for this piece. A value you cannot trace to one of those is a default, and defaults are what make
work look like everyone else's.

**Templates.** `motion_templates` / `motion_from_template` only when the creator asks for one, or in the
Быстрый (Fast) mode. Even then re-decide font, colour, timing and layout from the brand kit and references.
In Про (Pro) a template is never the hidden first step.

## Runtime contract

These are facts about the motion head; they do not change with taste.

- Preloaded globals: `gsap` with every plugin registered (SplitText, DrawSVGPlugin, MorphSVGPlugin,
  MotionPathPlugin, CustomEase, ScrambleTextPlugin, TextPlugin, Flip, Physics2DPlugin, CustomBounce,
  CustomWiggle, EasePack) and `lottie`. GSAP is the main library: use it unless there is a reason not to.
- three.js: `<script type="module"> import * as THREE from "three"; import {...} from "three/addons/...";`
- anime.js 4 (MIT) when a composition opts in with `<meta name="gargona-libs" content="anime">` (global `anime`),
  or `import { animate } from "animejs"` in a module. Its autoplaying `animate()`, `createTimeline()` and
  `createTimer()` follow composition time like GSAP. Times are milliseconds unless `anime.engine.timeUnit = "s"`
  is set first. Driving it yourself also works: `createTimeline({ autoplay: false })` and
  `gargona.onFrame((t) => tl.seek(t * 1000))`. Do not animate one property with both libraries.
- `window.gargona`: `gargona.time`, `gargona.duration`, `gargona.fps`, `gargona.width`, `gargona.height`,
  `gargona.params` (your JSON params), `gargona.progress` (0..1), `gargona.mode` ("preview" in the editor, "render" in the offline renderer),
  `gargona.onFrame(fn(t, g))` (every frame, may be async), `gargona.ready(promise)` (the renderer waits for these
  before the first frame), `gargona.ease.*`, `gargona.lerp`, `gargona.clamp`, `gargona.mapRange`,
  `gargona.smooth`, `gargona.stagger(i, each)`, `gargona.random(seed)` (seeded generator), `gargona.asset(url)`.
- Time is virtual and deterministic: the same time always renders the same frame, in any window and any order.
  The GSAP global timeline, anime.js, CSS animations, Web Animations, `requestAnimationFrame`, `performance.now`,
  `Date.now` and `<video data-offset>` all follow composition time. `Math.random` is seeded (per frame inside
  `onFrame`), so build random layouts at load time or use `gargona.random(seed)`.
- Sandbox: `fetch`/XHR/WebSocket reach local files only. Scripts, styles and fonts may load from Google Fonts
  (fonts.googleapis.com, fonts.gstatic.com) and the public CDNs cdn.jsdelivr.net, unpkg.com and
  cdnjs.cloudflare.com as `<script src>`, `<link>` or `import`, never through `fetch`. A blocked request comes
  back to you as a page error. Project files are named only by `gargona://asset/<assetId>` (media show
  asset=… in `editor_status`; register logos, fonts and GLB models with `assets_register`); absolute paths
  are refused. Bring remote images in first (`media_import_url`, `project_workspace`).
- Assets by id: every file of the open project has an asset id (each media line of `editor_status` ends with
  it, as asset=…), and `gargona://asset/<id>` serves it in the editor and in renders alike. It works in `src`,
  CSS `url()`, loaders and params (`gargona.asset` returns such a URL unchanged), and it keeps working after
  the project folder moves, and it is the only way to name a project file.
- Size from `gargona.width/height`, never `innerWidth/innerHeight`. Draw canvas/WebGL inside `onFrame`; keep
  `preserveDrawingBuffer: true` for WebGL. Thrown errors and `console.error` messages of the page are reported
  back to you with the frames (warnings are not).
- Each frame is rendered at one instant: the runtime has **no motion blur** yet. A uniform `filter: blur()` is
  not motion blur (it blurs in every direction, not along the movement).
- Overlays render with alpha (ProRes 4444) for the timeline; the final export is 8-bit 4:2:0, so smooth dark
  gradients and glows can band.
- Fonts that ship with the motion head (offline, served from `gargona://lib`). The coverage below is read from
  the font files themselves (Gargona's guide tests check it); a "no" means the glyphs are missing and the browser
  would substitute another font (a defect):

| Bundled font | Kind | Weights | Real italic | Russian | Uzbek Latin ʻ ʼ | Uzbek Cyrillic |
|---|---|---|---|---|---|---|
| Manrope Variable | geometric grotesk | 200–800 | no | yes | no (no ʻ ʼ) | no (no Қ Ғ Ҳ) |
| Rubik Variable | soft grotesk | 300–900 | yes | yes | no (no ʻ) | no (no Ҳ) |
| Inter Variable | neutral UI grotesk | 100–900 | yes | yes | yes | yes |
| Montserrat Variable | geometric grotesk | 100–900 | yes | yes | yes | yes |
| Oswald Variable | condensed grotesk | 200–700 | no | yes | yes | yes |
| Unbounded Variable | wide display grotesk | 200–900 | no | yes | yes | no (no Қ Ғ Ҳ) |
| Russo One | techno display | 400 | no | yes | no (no ʻ ʼ) | no (no Қ Ғ Ҳ) |
| Bebas Neue | condensed caps, Latin only | 400 | no | no | no (no ʻ) | no |
| Playfair Display Variable | high-contrast display serif | 400–900 | yes | yes | yes | no (no Қ Ғ Ҳ) |
| JetBrains Mono Variable | monospace | 100–800 | yes | yes | no (no ʻ) | no (no Қ Ғ Ҳ) |

  Families without real italics get a slant faked by the browser, and weights outside the range get faked bold:
  both are defects. All ten are SIL OFL 1.1.
- Other open fonts load from Google Fonts or a CDN (needs the network at render time):
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@100..900&display=block">`.
  Fonts arrive in per-script pieces (unicode-range): wait for the pieces your text needs by passing the text,
  `gargona.ready(document.fonts.load(font, text))`, not just the font.

Canonical pattern. The timing decisions live in `params.plan`, so you and the creator can tune them with
`motion_update params` without touching code. The values come from your plan for this piece (see Craft):

```html
<div id="t"></div>
<script>
  const P = gargona.params, W = gargona.width, H = gargona.height, D = gargona.duration;
  const u = Math.min(W, H) / 1080;              // design in 1080p units, scale everything by u
  const plan = P.plan;                          // { at, in, inEase, each, out, outEase }: decided per piece
  const tl = gsap.timeline({ paused: true });
  gargona.onFrame((t) => { tl.totalTime(t); }); // block body: never return the timeline
  const font = `${P.weight} ${P.size * u}px "${P.font}"`;
  gargona.ready(document.fonts.load(font, P.text).then(build));
  function build() {
    const el = document.getElementById("t");
    el.style.font = font;
    el.textContent = P.text;
    // Mask only what you split: "lines,words" + mask "lines". With a type that has no "lines", mask:"lines"
    // is ignored and the words sit visible on frame 0. linesClass "ln" names the masks "ln-mask": give them
    // room for descenders, e.g. .ln-mask{padding-bottom:.2em;margin-bottom:-.2em}
    const s = new SplitText(el, { type: "lines,words", mask: "lines", linesClass: "ln" });
    tl.from(s.words, { yPercent: 100, duration: plan.in, ease: plan.inEase, stagger: plan.each }, plan.at);
    tl.to(el, { autoAlpha: 0, duration: plan.out, ease: plan.outEase }, D - plan.out);
  }
</script>
```

- Fit text on real glyphs after fonts load (a Range or `getBoundingClientRect`), not on a character count:
  wide display faces overflow a 9:16 frame otherwise.
- Check that a font really has the glyphs of your text before you use it (bundled or not). The browser
  silently substitutes missing glyphs; this check reports them back to you as a page error:

```js
function missingGlyphs(family, text) {
  const ctx = document.createElement("canvas").getContext("2d");
  const width = (font, ch) => { ctx.font = font; return ctx.measureText(ch).width; };
  return [...new Set(text.replace(/\s/g, ""))].filter((ch) =>
    ["monospace", "serif"].every((fb) => width(`100px "${family}", ${fb}`, ch) === width(`100px ${fb}`, ch)));
}
// after document.fonts.load(...) resolved:
const miss = missingGlyphs(P.font, P.text);
if (miss.length) console.error(`${P.font} lacks ${miss.join(" ")}: choose another font`);
```

## Craft: decide, then animate

### 1. Write a motion plan before code
One short paragraph in your head or in the reply, before `motion_create`:
- **The job** of the graphic (inform, emphasise, connect, transition, brand) and of each element in it.
  Give every element a role: hero, support, utility (labels, UI, captions), background.
- **The main moment** of each scene. There is one; the background may live, everything else serves it.
- **Where the timing comes from**: the speech under it (word times from `timeline_transcript words=true`),
  the music (`media_beats`: tempo, downbeats, sections), the cut it sits on, a reference's motion, the brand's
  motion system. Timing derived from the material is never a preset; a number you picked "because it feels
  standard" is.
- **The curve family per role** and why: decelerating entrances read as arrival, accelerating exits as
  departure, linear as mechanical or data, springs as physical weight.

### 2. Read motion references like a motion designer
For a reference you can see (the creator's files, a licensed or panel file, an image or GIF they attached):
for each move write its job, frames from start to peak to landing, ease family, anticipation,
follow-through and hold. `media_frames` and `media_analyze_style` measure a video file. For a reference you
cannot see (someone else's YouTube video: metadata and the creator's notes only, see the references guide),
work from the creator's words and ask what they liked. Rebuild the timing logic, not the artwork.

### 3. Motion principles (judge them in frames, not in code)
- **Roles move differently, each role consistently.** One curve system for the whole piece is normal (brand
  motion systems work that way); roles differ in duration, delay and overlap, and duration grows with
  distance travelled. Every element starting together at one speed is the template.
- **Exits are shorter and quieter than entrances.** A mirrored exit reads as a rewind.
- **One main move at a time.** Several heroes moving together is noise; background drift and particles are fine.
- **Weight where there is weight.** Anticipation, overshoot and follow-through on elements that "weigh"
  something; none on utility elements. A spring on everything is as templated as no spring anywhere.
- **Continuity between scenes.** Hand an object over to the next scene, match a shape or a position, instead
  of re-laying everything out in the centre each time.
- **Readable.** Text stays until it can be read at the speed of the piece; look at the frames, then count.
- **Fast moves strobe** without motion blur. Plan speeds so crisp elements do not jump visibly between frames,
  make the move happen in fewer, bigger states (a cut, a wipe), or draw a directional smear tied to velocity
  (an SVG `feGaussianBlur` with `stdDeviation` on one axis scaled by speed, or trailing copies on a canvas).
- **No banding.** Add subtle grain or dither (canvas noise, SVG `feTurbulence`) to smooth dark gradients and glows.
- **No shimmer.** Very slow drifts of text land on fractional pixels and shimmer: snap to whole pixels or move
  a larger container.
- **A grid and a spacing scale** for the layout; text inside the safe areas (Platform facts).

### 4. Look
- Brand kit first (`editor_status` shows it; `brand_set` stores it). One accent is usually enough.
- Contrast over footage: pick the method from the footage and the brand (placement in a calm area of the
  frame, a solid band, a scrim, a stroke, a shadow). Look at the frame (`timeline_look`) before choosing.
- The generic "AI promo" look — dark background, glow, a blob, a frosted glass panel in the centre, a
  purple-to-blue gradient, SaaS blue — is a question to answer with a reason from the brief, never a default.
- Vocabulary, not a formula: masks and reveals (SplitText, `clip-path`), draw-on lines (DrawSVG), morphs
  (MorphSVG), path motion (MotionPath), counters (tween a number), kinetic camera (scale and translate a
  wrapper), parallax layers, typographic transitions, generative canvas, 3D. The same reveal on every text
  in a piece is the template; pick per element and per job.
- Loops and backgrounds: drive them with `onFrame` maths (sin, noise) so every frame is reproducible.
- 3D (three.js): decide what the viewer must see (the silhouette, a detail, the scale) and move the camera for
  that; light from the brand and the footage it sits on. `RoomEnvironment` and ACES tone mapping are tools, not
  a look. GLB models from Tripo or Blender: `assets_register` them and load the `gargona://asset` URL
  (directly or as a param).

## Typography

Type is half of most motion graphics. Choose it; do not inherit it.

### Choosing a typeface
1. **The brand kit decides** when it names fonts. Check they cover the script of the text (table above, or
   `missingGlyphs`); if they do not, say so and propose the closest open alternative.
2. Without a brand kit, propose two or three candidates with a reason each: genre × tone of voice × length of
   text × platform × script. The script is a hard constraint: Uzbek Latin needs ʻ (U+02BB) and ʼ (U+02BC),
   Uzbek Cyrillic needs Ў Қ Ғ Ҳ.
3. **Pairs contrast in structure**, not only in weight: a grotesk with a serif, a proportional face with a
   monospace, a wide display face with a neutral text face. Every family in a piece needs a job; a second one
   is there for contrast in structure. Both faces of a pair must cover the script.
4. **Overused faces need a reason.** In short-form captions: Montserrat Black, Poppins, Bebas Neue, Anton,
   Komika Axis, The Bold Font, Bangers, Lobster, Pacifico. In product promos: Inter, Space Grotesk, DM Sans,
   Roboto. They are fine when the brand kit or an intentional style chose them (Swiss minimalism with a neutral
   grotesk is a choice), and covering the script is a reason too: among the bundled fonts only Inter,
   Montserrat and Oswald have Uzbek Cyrillic, so for Ў Қ Ғ Ҳ pick one of them (or an open font you checked)
   rather than a fresher face without Ҳ. As an unexamined default they are the look of a template.

### The open library (SIL OFL)
The ten bundled fonts work offline (table above). These open families load from Google Fonts or the
@fontsource packages on cdn.jsdelivr.net. Their coverage of ʻ ʼ and Ў Қ Ғ Ҳ is **not verified yet**: run
`missingGlyphs` on your real text before using any of them for Uzbek or Russian.

| Role | Families |
|---|---|
| Grotesk / sans for text and titles | Onest, Golos Text, Geologica, Commissioner, IBM Plex Sans, Source Sans 3, Fira Sans, PT Sans, Noto Sans, Wix Madefor Display, Nunito |
| Display and condensed | Alumni Sans, Exo 2, Tektur, Dela Gothic One, Comfortaa, Rubik Mono One, Yeseva One |
| Serif for text and editorial titles | PT Serif, Literata, Source Serif 4, Lora, Merriweather, Alegreya, Spectral, Noto Serif, IBM Plex Serif |
| Display serif | EB Garamond, Cormorant Garamond, Old Standard TT, Prata |
| Monospace for data, code, UI | IBM Plex Mono, Fira Code, PT Mono, Source Code Pro |
| Handwritten | Caveat, Marck Script, Bad Script, Neucha, Amatic SC |

### Hierarchy and setting
- One dominant element per frame. Build hierarchy with size, weight, case, colour, position and order of
  appearance; choose a size scale for the piece and stay on it.
- Tracking tightens as the size grows; small caps and tiny labels open up. Kern display sizes by eye in
  `motion_look`, especially around ʻ, quotes and figures.
- Only real weights and real italics (Runtime contract table). If the face has no italic, emphasise with
  weight or colour instead.
- Break lines by meaning, never inside a phrase. No short word left hanging at the end of a line: in Russian
  в, к, с, у, о, и, а, но, на, по, за, из; in Uzbek va, bu, u. Glue them to the next word with a no-break
  space (U+00A0). No one-word last line.
- Captions are text design too: their font, size, highlight and position come from the brand and the genre.
  `captions_generate` with `style: "motion"` takes the look only in `params` (`font`, `weight`, `size`,
  `color`, `highlight`, `stroke`, `strokeColor`, `position`, `animation`, `uppercase`); without `params` it
  uses the template's own look, a default nobody chose. The clip kind and its keys: the editing-craft guide.

### Uzbek
- Oʻ oʻ Gʻ gʻ are written with ʻ (U+02BB); the tutuq belgisi is ʼ (U+02BC). Never ' (U+0027), ‘ (U+2018)
  or ` (U+0060) inside Uzbek words. Leave brand names, nicknames, quotes and URLs exactly as written.
- SplitText "chars" separates ʻ from its letter. Animate Uzbek by words or lines, or wrap oʻ and gʻ into one
  span yourself before animating by character.
- Uzbek Cyrillic among the bundled fonts: Montserrat, Oswald and Inter only. That they are common faces does
  not rule them out: covering the script comes first. For anything else check first.

## Platform facts
- Safe areas: keep important text inside roughly 90 % of the frame (title-safe), action inside 95 %.
  On 9:16 the platform UI covers about the top 12 %, the bottom 20 % and the right 15 % of the frame
  (Reels, Shorts and TikTok differ slightly): check with `timeline_look` over the real footage.

## Anti-template self-check (before you show it)
Look at the frames (`motion_look` at the start, the main move, the hold, the exit and the last frame), then:
- Can you name where each timing, curve, font and colour came from? Re-decide anything that came from nowhere.
- Do roles move differently, and each role consistently? Is there one main move per scene?
- Are exits mirrored entrances? Is there a spring on everything, or on nothing that has weight?
- Is the same reveal on every text, or the same move on every scene?
- Dark background + glow + glass panel + gradient without a reason in the brief?
- A default font (Inter, Montserrat, Poppins, Bebas Neue) that nobody chose? Fallback glyphs, ' instead of ʻ,
  fake italics or fake bold?
- Strobing fast moves, banding on gradients, shimmering slow text, text outside the safe areas, text that
  leaves before it can be read?
- Would this look the same in any other project? Compare with the creator's earlier pieces in the project:
  constancy of the brand's system is good, sameness without a reason is not.
- Do not "fix" sameness with randomness: noise in curves and lengths is not a decision.
Values the creator set by hand are never changed by this check. If the piece still looks like a template,
change the decision, not the decoration, and look again.

## QA loop (always)
1. `motion_look` at times taken from your plan; `over: "checker"` for overlays.
2. Fix page errors (including missing glyphs) first.
3. Check the text fits at the target aspect ratio (render a 9:16 copy with width/height if the project is vertical).
4. Place it (`start`) and `timeline_look` over the real footage: contrast and safe areas change everything.

## If you have no reference (fallback)
_Only when the brief, the brand kit, the references and the creator's own work give you nothing. Say in one
line that you used a fallback, so the creator can redirect you._
- Timing at 1080p starts from the distance an element travels and its role, never one duration for every
  entrance: a short move of a label or an icon reads at around 0.2–0.35 s, a title settling into place at
  around 0.35–0.6 s, a full-frame move or a camera move at around 0.6–1.2 s (hypotheses). Utility elements take
  the short end and no overshoot, the hero the long end. Exits are shorter than the entrance of the same
  element; overlaps of 0.1–0.2 s between consecutive elements; stagger 0.02–0.04 s per character, 0.06–0.1 s per
  word, 0.08–0.15 s per list item.
- Reading time: at least characters ÷ 15 seconds plus 0.5 s for a title (a hypothesis until measured).
- Type at 1080p: headlines 90–170 px, body at least 28 px; tracking about -0.02em for large display sizes and
  0.15–0.3em for small caps; at most two families in one piece.
- Fast moves: crisp elements faster than about 30–40 px per frame at 1080p strobe visibly (a hypothesis).
- 3D product turntable: a slow orbit; decide the speed from the music or the voice-over, not from a constant.
