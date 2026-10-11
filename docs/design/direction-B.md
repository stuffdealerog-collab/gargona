# Gargona v1, design direction "Terrarium" (Террариум)

**Angle:** a creator-first, expressive studio. It is warm, bold and visual, with lime and lilac brand energy and a snake mascot you can see working. It is built for bloggers who are not professional editors. It is specified to be implemented directly in React + CSS on the existing Electron renderer.

---

## 1. Name and concept

**Terrarium.** Gargona is a warm, glass-lit room where your footage is the biggest thing on screen and a small lilac snake works in plain view. That snake is Claude. The direction beats the competition in four ways:

- **CapCut's "tab soup".** We use one prompt bar and panels that change with what you select.
- **Descript, Runway, Premiere Firefly and Resolve 21.1, which treat AI as a chat sidebar.** In Gargona the agent is a creature on the canvas. You watch it bite, cut, carry and look, so seeing it work is also how you supervise it.
- **Higgsfield's hype grid (lime on near-black, ALL CAPS Space Grotesk).** We use warm plum-tinted surfaces, a full light theme, wide rounded Unbounded headlines and a character with warmth.
- **Adobe's dense professional chrome.** Pro controls sit behind "Ещё" (More), and the defaults are outcomes, not codecs.

The surfaces are soft rounded "islands" on a darker backdrop. Media sits large on every screen: posters, looping previews and filmstrips. Color is strictly semantic:

| Color | Meaning |
|---|---|
| Lime | "Now / go": the primary action, the playhead, progress |
| Lilac | "Claude did this" |
| Coral | "The creator said this" (review notes) |
| Track colors | What kind of media a clip is |

**How the gorgon idea shows without kitsch.** It appears only as motifs that carry meaning, never as decoration:

1. **The coil.** The logomark is a single snake coiled into a **G**. The head is the G's terminal and the lime-tipped tail is the crossbar.
2. **Heads are eyes.** Every connected resource (EDIT, MOTION, EARS, EYES, Higgsfield, ElevenLabs and so on) is a "head" with two small eyes. Open eyes mean connected, half-open means it needs sign-in, closed means not connected. So the gorgon's many heads become a status display.
3. **The gaze.** When Claude inspects frames, each frame it looks at "freezes" into a stone-grey thumbnail and flies into the chat as proof. This is Medusa's gaze turned into verification.
4. **Ouroboros.** Every progress indicator (export, render, checkpoint icon, subscription days left) is a snake biting its tail.
5. **Eggs.** Background generation jobs show as small egg pips in the toolbar that hatch into media.

**Never use:** snake-hair illustrations, Greek meanders or columns, stone textures, scale patterns, or reptile green. The snake is lilac because it is Claude. Lime appears only on its tail tip, as the brand signature.

---

## 2. Design tokens

### 2.0 Architecture rules (these fix audit P1s)

- Themes live on **`<html data-theme="dark|light">`**, not on `.app`, so portals, modals and the palette inherit them.
- `body { color: var(--fg-1); background: var(--bg-0) }` must be declared again after the theme override. This fixes the white-on-white light theme.
- All tokens go in a new `src/renderer/tokens.css`, imported first. The old Folio names stay as aliases during migration (see §2.11).
- There is one z-scale (§2.9). Nothing uses a raw z-index.
- **The stage (viewer) stays neutral and dark in both themes** ("сцена всегда тёмная", the stage is always a dark room). Tinted chrome must never bias how footage colors are judged.

### 2.1 Color: dark theme "Ночь" (default)

Contrast was measured with WCAG 2.x against `--bg-1`.

| Role | Token | Hex | Contrast / notes |
|---|---|---|---|
| Backdrop (behind islands) | `--bg-0` | `#0F0D12` | Warm plum-black |
| Island / panel | `--bg-1` | `#17141B` | |
| Raised: cards, inputs, clip base | `--bg-2` | `#1F1B24` | |
| Hover / selected row | `--bg-3` | `#29242F` | |
| Pressed / strong fill | `--bg-4` | `#352F3C` | |
| Stage (viewer) | `--stage` | `#0B0B0B` | Neutral, no tint |
| Stage surround | `--stage-surround` | `#141414` | |
| Text 1 (primary) | `--fg-1` | `#F6F3FA` | 16.6 |
| Text 2 (secondary) | `--fg-2` | `#BDB6C6` | 9.3 |
| Text 3 (meta, placeholder) | `--fg-3` | `#8E879A` | 5.3, passes AA |
| Text 4 (disabled only) | `--fg-4` | `#5E5868` | 2.7, never for content |
| Hairline ghost | `--line-1` | `rgba(246,243,250,.07)` | |
| Hairline | `--line-2` | `rgba(246,243,250,.12)` | |
| Hairline strong | `--line-3` | `rgba(246,243,250,.22)` | |
| **Lime** (go / now / primary / playhead) | `--lime` | `#C8F25A` | 14.2; text on it `--on-lime #14180A` (14.0) |
| Lime hover / pressed | `--lime-hi` / `--lime-lo` | `#D9FA85` / `#A9D63C` | |
| Lime soft fill | `--lime-soft` | `rgba(200,242,90,.14)` | |
| **Claude** (agent, snake, Claude ink) | `--claude` | `#B9A8FF` | 8.8; text on it `--on-claude #140F2A` (8.9) |
| Claude light / deep | `--claude-hi` / `--claude-lo` | `#CFC3FF` / `#8F78FF` | |
| Claude soft / line | `--claude-soft` / `--claude-line` | `rgba(185,168,255,.14)` / `rgba(185,168,255,.45)` | |
| **Creator notes** (coral pen) | `--note` | `#FF6A4D` | 6.4; on-note `#1A0905` |
| Note soft | `--note-soft` | `rgba(255,106,77,.16)` | |
| Success / approved | `--ok` | `#B5EB4A` | 13.0, lime family because "approved = go" |
| Warning / needs you | `--warn` | `#FFB84D` | 10.6 |
| Error | `--err` | `#FF5C7A` | 6.1, raspberry, deliberately not the coral note hue. Always shown with an icon. |
| Info / "ready" | `--info` | `#7CC8FF` | 10.0 |
| Track: video | `--trk-video` | `#6AA8FF` | 7.5 |
| Track: image (stills) | `--trk-image` | `#4CCFC0` | 9.5 |
| Track: audio (voice and music) | `--trk-audio` | `#5FD68A` | 10.0 |
| Track: text / captions | `--trk-text` | `#FFC85C` | 11.9 |
| Track: motion | `--trk-motion` | `#FF7EB6` | 7.7 |

### 2.2 Color: light theme "День"

| Role | Token | Hex | Contrast on `--bg-1` |
|---|---|---|---|
| Backdrop | `--bg-0` | `#ECE9F1` | Lilac-grey |
| Island | `--bg-1` | `#FAF9FC` | |
| Raised | `--bg-2` | `#FFFFFF` | |
| Hover | `--bg-3` | `#F1EEF6` | |
| Pressed | `--bg-4` | `#E4E0EC` | |
| Stage / surround | `--stage` / `--stage-surround` | `#141414` / `#1C1B1F` | Stays dark |
| Text 1–4 | `--fg-1..4` | `#17131C` / `#4A4453` / `#6B6576` / `#A39DAB` | 17.5 / 8.9 / 5.3 / disabled |
| Hairlines | `--line-1..3` | `rgba(23,19,28,.07 / .12 / .22)` | |
| Lime fill | `--lime` | `#C8F25A` | Fills only, text on it `#14180A` |
| Lime as text or icon | `--lime-ink` | `#4A7A00` | 4.9 |
| Claude text / stroke | `--claude` | `#5B43E0` | 6.0; white on it 6.3 |
| Claude fill (snake body) | `--claude-fill` | `#8C78FF` | |
| Claude soft / line | | `rgba(91,67,224,.10)` / `rgba(91,67,224,.40)` | |
| Note text | `--note` | `#BF3517` | 5.4 |
| Note pin fill | `--note-fill` | `#FF6A4D` | |
| ok / warn / err / info | | `#3B7A0E` / `#9A5B00` / `#C8254A` / `#0B6FBF` | 5.0 / 5.2 / 5.2 / 5.0 |
| Tracks (stripes and icons) | video / image / audio / text / motion | `#2F6FE0` / `#0B8F80` / `#21894B` / `#A66F00` / `#C7337A` | All ≥ 3:1 for UI marks |

**High-contrast option** (Settings › Внешний вид › Контраст): hairlines go to `.20/.32/.50`, `--fg-3` becomes `--fg-2`, glass becomes solid, and the snake body gets a 1.5px outline.

### 2.3 Gradients and glass

```css
@property --aurora-angle { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
--aurora:       linear-gradient(115deg, #8F78FF 0%, #B9A8FF 32%, #7CE0D0 66%, #C8F25A 100%);
--aurora-conic: conic-gradient(from var(--aurora-angle), #8F78FF, #B9A8FF, #7CE0D0, #C8F25A, #8F78FF);
```

The teal midpoint `#7CE0D0` stops lilac→lime from turning grey in the middle.

**Where the aurora is allowed (this list is complete):**
- The snake body
- The "Claude is driving" border
- The prompt-bar focus ring
- The member card and subscription ring
- The intro mark
- The website hero glow

It never fills buttons. Lime buttons are flat lime.

**Glass is allowed only on floating layers:** the transport pill, the agent bar, Ctrl+K, toasts, the snake speech bubble, menus over media, onboarding coach cards, and the Home top bar when it scrolls over posters.

```css
--glass-bg: rgba(31,27,36,.72);          /* light: rgba(255,255,255,.72) */
--glass-line: var(--line-2);
--glass-hi: inset 0 1px 0 rgba(255,255,255,.06);   /* light: inset 0 1px 0 #fff */
--glass-blur: blur(20px) saturate(160%);
```

**Glass rules:**
- No refraction.
- No glass under body text longer than 2 lines.
- The hierarchy must still read with the blur removed. The fallback is solid `--bg-2`, used under `@supports not (backdrop-filter: blur(1px))` or with Settings › "Меньше прозрачности".

### 2.4 Typography

All of these are bundled through `@fontsource-variable/*` and import in `src/renderer/main.tsx`. All have Cyrillic, which I verified in node_modules.

| Role | Family | Why |
|---|---|---|
| Display / brand voice | **Unbounded Variable** (200–900) | Wide, rounded and confident. It reads "creator tool", not "enterprise". Its Cyrillic is distinctive, and no direct competitor uses it. |
| UI and reading | **Manrope Variable** (200–800) | Warm geometric-humanist with excellent Cyrillic. It is softer than Inter and matches Unbounded's roundness. |
| Timecode and counters only | **JetBrains Mono Variable** | Tabular, with clear 0/O. |

- Bebas Neue has **no Cyrillic** and is never used in the UI. Montserrat, Rubik, Oswald, Russo One and Playfair Display remain as **motion-template fonts only**.
- There is no serif in the chrome, which ends the audit's "serif at random" problem.
- Fallbacks: `"Manrope Variable", "Segoe UI Variable Text", system-ui, sans-serif`.
- Manrope: confirm `tnum` works for numeric Inspector fields. If it does not, those fields use mono.

**Type scale (app):**

| Token | Family | Size / line height | Weight | Tracking | Use |
|---|---|---|---|---|---|
| `--t-display-1` | Unbounded | 48/52 | 700 | −0.02em | Intro wordmark, onboarding headline |
| `--t-display-2` | Unbounded | 32/38 | 650 | −0.015em | Home greeting, big empty-state headline |
| `--t-display-3` | Unbounded | 22/28 | 600 | −0.01em | Modal and sheet titles, Home section heads, plan price |
| `--t-title-1` | Manrope | 17/24 | 750 | −0.005em | Panel titles, card titles on Home |
| `--t-title-2` | Manrope | 14/20 | 700 | 0 | Inspector clip name, card titles in panels |
| `--t-body-l` | Manrope | 14/22 | 500 | 0 | Brain messages, brief, transcript |
| `--t-body` | Manrope | 13/19 | 550 (light theme: 500) | 0 | Default UI |
| `--t-label` | Manrope | 12/16 | 650 | 0.005em | Field labels, **section headers in sentence case** (no spaced caps) |
| `--t-caption` | Manrope | 11/14 | 650 | 0.01em | Badges, counts. The minimum size for text. |
| `--t-tc-l` | JetBrains Mono | 20/24 | 600 | 0 | Transport timecode |
| `--t-tc` | JetBrains Mono | 11/14 | 500 | 0 | Ruler, clip durations, job ETA |

**Typography rules:**
- Unbounded is never used below 20px (except the 13px shot-number badge) and never on buttons.
- Keep ≤ 28 characters per line for Russian display lines, because Unbounded is wide.
- Buttons use Manrope 13/700.
- Timecode policy (fixes the "6 formats" audit item):
  - **Human by default:** "0:12,3" in RU, "0:12.3" in EN. Used in the transport, ruler ("0:05"), notes, Brain and Board.
  - Clicking the transport timecode toggles **Pro** "00:00:12:08" with the frame field in `--fg-3`. The choice is remembered per user.
  - The ruler follows that mode.
  - Never mix the two modes within one panel.

### 2.5 Spacing

The scale is based on 4: `--s-0 2 · --s-1 4 · --s-2 6 · --s-3 8 · --s-4 12 · --s-5 16 · --s-6 20 · --s-7 24 · --s-8 32 · --s-9 40 · --s-10 56 · --s-11 80`.

| Element | Spacing |
|---|---|
| Island gutter | 6px |
| Island inner padding | 12px (S density) / 16px (M) |
| List rows | 36px high, 12px side padding |
| Home grid gap | 20px |
| Dashboard content max width | 1280px with 40px side padding |

### 2.6 Radii (generous and concentric)

**Rule:** inner radius = outer radius − padding.

| Token | px | Use |
|---|---|---|
| `--r-1` | 4 | kbd badges, tiny tags, the Claude tick |
| `--r-2` | 8 | **Timeline clips** (6 at density S), chips, small inputs |
| `--r-3` | 12 | Inputs, menu items, speech bubble, thumbnails inside cards |
| `--r-4` | 16 | **Islands**, cards, popovers, media tiles |
| `--r-5` | 22 | Modals, sheets, prompt bar, Brain composer |
| `--r-6` | 28 | Home hero cards, onboarding card, member card, website cards |
| `--r-pill` | 999 | **All buttons** (primary, secondary, ghost), segmented controls, status pills |

### 2.7 Elevation

```css
/* dark */
--e-0: inset 0 0 0 1px var(--line-1);                                  /* islands: no shadow */
--e-1: inset 0 1px 0 rgba(255,255,255,.04), 0 6px 16px -8px rgba(0,0,0,.55);  /* hovered card */
--e-2: 0 0 0 1px var(--line-2), 0 14px 36px -10px rgba(0,0,0,.6);      /* popover, menu, ghost clip */
--e-3: 0 0 0 1px var(--line-2), 0 36px 90px -24px rgba(0,0,0,.72);     /* modal, sheet */
--glow-claude: 0 0 0 1px var(--claude-line), 0 0 24px -4px rgba(185,168,255,.45);
--glow-lime:   0 0 0 1px rgba(200,242,90,.6), 0 10px 26px -10px rgba(200,242,90,.55); /* primary hover only */
/* light: same geometry, shadow color rgba(36,20,64,.10/.16/.22) */
```

### 2.8 Iconography

- Keep the in-house `Icons.tsx` (no icon library).
- Grid: 20px, with 16 and 24 variants.
- Stroke 1.75 at 20px, round caps and joins, 2px corner radius on rectilinear shapes, 2px optical padding.
- Active state is "duotone": the same outline plus a 20% `currentColor` fill.
- Track and type icons take their track color.
- The Claude glyph is **the snake head**, not Anthropic's spark mark. The name "Claude" appears as text only, as nominative use.
- Head (provider) glyphs are monochrome tiles in our style. Third-party logos appear only on the "Подключить" (Connect) sheet, small.
- Action glyphs needed for the presence feed: cut (scissors), move, trim, create, remove, look (eye), listen (ear), render (ouroboros), hatch (egg), resolve (check-pin).

### 2.9 Layering

`--z-stage-overlay 5` (notes inside the viewer, with `isolation:isolate` on `.preview-stage`), `--z-panel-float 20` (transport pill), `--z-agent 30` (snake canvas and bubble), `--z-popover 40`, `--z-palette 45`, `--z-modal 50`, `--z-toast 60`, `--z-intro 70`.

**Note overlays are hidden while any modal or the palette is open.** This fixes the audit bug where notes drew over Export and Settings.

### 2.10 Motion tokens

| Token | Value | Use |
|---|---|---|
| `--dur-1` | 90ms | Press, toggle, checkbox |
| `--dur-2` | 150ms | Hover, chip, list insert |
| `--dur-3` | 220ms | Popover, palette, panel state, layout switch |
| `--dur-4` | 320ms | Modal, sheet, Home → Project zoom |
| `--dur-5` | 520ms | Onboarding step, intro beats |
| `--dur-afterglow` | 2000ms | Lilac glow on clips Claude touched |
| `--dur-bubble` | 2400ms | Snake bubble linger |

| Easing | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(.22,1,.36,1)` | All enters |
| `--ease-in` | `cubic-bezier(.55,0,1,.45)` | Exits only, at 0.75× the enter duration |
| `--ease-in-out` | `cubic-bezier(.65,0,.35,1)` | Snake travel, spotlight moves |
| `--ease-spring` | `linear(0, 0.08, 0.26, 0.459, 0.643, 0.798, 0.908, 0.98, 1.023, 1.043, 1.047, 1.043, 1.034, 1.025, 1.016, 1.009, 1)` | k=300, c=24, about 5% overshoot. Palette open, card drops, clip landing. |
| `--ease-pop` | `linear(0, 0.151, 0.468, 0.799, 1.048, 1.182, 1.213, 1.175, 1.106, 1.036, 0.986, 0.959, 0.955, 0.964, 0.98, 0.994, 1.004, 1.009, 1.01, 1.007, 1)` | About 21% overshoot. **Scale only, on small things:** snake head, egg hatch, note pin drop. |

**Motion rules:**
- Motion explains state. No scroll fade-ins in the app.
- No page-transition delays, with one exception: a 320ms shared-element zoom from a Home card's poster into the viewer.
- Nothing in the editor exceeds 520ms except the agent.
- All of it respects §4.10.

### 2.11 Ready-to-paste token block (excerpt) and migration aliases

```css
:root{color-scheme:dark;
--bg-0:#0F0D12;--bg-1:#17141B;--bg-2:#1F1B24;--bg-3:#29242F;--bg-4:#352F3C;--stage:#0B0B0B;--stage-surround:#141414;
--fg-1:#F6F3FA;--fg-2:#BDB6C6;--fg-3:#8E879A;--fg-4:#5E5868;
--line-1:rgba(246,243,250,.07);--line-2:rgba(246,243,250,.12);--line-3:rgba(246,243,250,.22);
--lime:#C8F25A;--lime-hi:#D9FA85;--lime-lo:#A9D63C;--lime-ink:#C8F25A;--on-lime:#14180A;--lime-soft:rgba(200,242,90,.14);
--claude:#B9A8FF;--claude-hi:#CFC3FF;--claude-lo:#8F78FF;--claude-fill:#B9A8FF;--on-claude:#140F2A;--claude-soft:rgba(185,168,255,.14);--claude-line:rgba(185,168,255,.45);
--note:#FF6A4D;--note-fill:#FF6A4D;--on-note:#1A0905;--note-soft:rgba(255,106,77,.16);
--ok:#B5EB4A;--warn:#FFB84D;--err:#FF5C7A;--info:#7CC8FF;
--trk-video:#6AA8FF;--trk-image:#4CCFC0;--trk-audio:#5FD68A;--trk-text:#FFC85C;--trk-motion:#FF7EB6;--clip-mix:20%;
--playhead:var(--lime);--focus:var(--fg-1);--scrim:rgba(8,6,10,.64);
--font-display:"Unbounded Variable",system-ui,sans-serif;--font-ui:"Manrope Variable","Segoe UI Variable Text",system-ui,sans-serif;--font-mono:"JetBrains Mono Variable",ui-monospace,Consolas,monospace;}
:root[data-theme="light"]{color-scheme:light;
--bg-0:#ECE9F1;--bg-1:#FAF9FC;--bg-2:#FFFFFF;--bg-3:#F1EEF6;--bg-4:#E4E0EC;--stage:#141414;--stage-surround:#1C1B1F;
--fg-1:#17131C;--fg-2:#4A4453;--fg-3:#6B6576;--fg-4:#A39DAB;
--line-1:rgba(23,19,28,.07);--line-2:rgba(23,19,28,.12);--line-3:rgba(23,19,28,.22);
--lime-ink:#4A7A00;--lime-soft:rgba(140,190,20,.16);
--claude:#5B43E0;--claude-hi:#7A64F2;--claude-lo:#4A33C8;--claude-fill:#8C78FF;--on-claude:#FFFFFF;--claude-soft:rgba(91,67,224,.10);--claude-line:rgba(91,67,224,.40);
--note:#BF3517;--note-soft:rgba(255,106,77,.14);--ok:#3B7A0E;--warn:#9A5B00;--err:#C8254A;--info:#0B6FBF;
--trk-video:#2F6FE0;--trk-image:#0B8F80;--trk-audio:#21894B;--trk-text:#A66F00;--trk-motion:#C7337A;--clip-mix:12%;--playhead:#17131C;}
body{background:var(--bg-0);color:var(--fg-1);font:550 13px/19px var(--font-ui)}
/* migration aliases (delete after reskin) */
:root{--ink-0:var(--bg-0);--ink-1:var(--bg-1);--ink-2:var(--bg-2);--ink-3:var(--bg-3);--ink-4:var(--bg-4);
--fg:var(--fg-1);--hair:var(--line-2);--hair-strong:var(--line-3);--hair-ghost:var(--line-1);--live:var(--note);--live-soft:var(--note-soft);}
```

**Light-theme playhead.** In the light theme the playhead is `--fg-1` with a lime knob, because a lime line on white fails contrast. In dark it is a full lime line.

**Clip recipe:**

```css
.clip{--trk:var(--trk-video);background:color-mix(in oklch,var(--trk) var(--clip-mix),var(--bg-2));border-radius:var(--r-2);box-shadow:inset 0 3px 0 var(--trk),inset 0 0 0 1px var(--line-1)}
.clip[data-kind=image]{--trk:var(--trk-image)} .clip[data-kind=audio]{--trk:var(--trk-audio)}
.clip[data-kind=text]{--trk:var(--trk-text)}   .clip[data-kind=motion]{--trk:var(--trk-motion)}
```

The dark label scrim is applied only over thumbnails, never over flat clip bodies. That fixes "light theme leaves clips dark".

---

## 3. Screens

### 3.1 Launch intro (first run 2.4s; later launches 0.6s; skip on any key or click)

```
 t=0          t=350ms          t=900ms             t=1350ms             t=1900ms             t=2400ms
 ┌────────┐   ┌────────┐       ┌────────┐          ┌────────┐           ┌────────────┐       ┌──────────────┐
 │        │   │   ╭─   │       │  ╭──╮  │          │ ◖╭──╮◗ │           │   ╭──╮     │       │(G)│ Home     │
 │   •    │   │  (     │       │ (  ═╡  │          │ (  ═╡  │           │  (  ═╡     │       │   │ fades up │
 │        │   │   ╰─   │       │  ╰──╯  │          │  ╰──╯◗ │           │  gargona   │       │   │          │
 └────────┘   └────────┘       └────────┘          └────────┘           │ Студия, где│       └──────────────┘
 lilac dot    head draws the   coil closes, aurora  3 heads sprout      │ монтирует  │       mark flies to rail
 blinks once  G (dashoffset,   flows head→tail,     (--ease-pop, 60ms   │ Claude     │       (shared element,
 (2 blinks)   ease-in-out)     tail tip turns lime  stagger) then merge └────────────┘       320ms ease-in-out)
```

- **Rendering:** a single inline SVG. The stroke is drawn with `stroke-dasharray/dashoffset` and an aurora `linearGradient`. The sprouting heads are 3 copies of the head path at rotations of −28°/0°/+28°.
- **Wordmark:** "gargona" in lowercase, Unbounded 700 at 48px, letters staggered by 30ms (translateY 12→0, opacity 0→1).
- **Tagline:** Manrope 15/500 `--fg-2`. RU «Студия, где монтирует Claude»; EN «The studio where Claude edits».
- **Sound:** an optional soft 400ms "shh" (ш-ш) that is off when the OS is muted. Setting: Звуки.
- **Background:** `--bg-0` with one radial lilac glow (8% opacity) behind the mark.
- **Later launches:** the mark draws in 500ms while the app boots, then flies to the rail. No wordmark.
- **Reduced motion:** a static mark plus a 200ms crossfade.
- **Fixes the blank boot frame:** the intro SVG is inlined in `index.html`, so it paints before React mounts.

### 3.2 Onboarding (about 90 seconds, one input per step; Linear/Arc model)

Layout: a centered glass card (`--r-6`, 560px wide) over a slowly drifting, blurred Home behind it. Progress dots sit at the bottom. "Пропустить" (Skip) is in the top-right of every step.

| # | Step (RU headline / EN) | Single input | Notes |
|---|---|---|---|
| 1 | «Привет! На каком языке?» / "Hi! Which language?" | Segmented: Русский · English (O'zbekcha "скоро") | Sets the UI language. Claude's reply language follows by default. |
| 2 | «Ночь или день?» | Two big theme tiles, previewed live | View Transition circular reveal from the clicked tile |
| 3 | «Подключим Claude» | Auto-check result: «Claude Code найден» with eyes opening, or a 3-step guide plus [Проверить снова] | Never asks for passwords. Opens the official install page in the browser. |
| 4 | «Что вы снимаете?» | Multi-select chips: Shorts/Reels · YouTube · Подкасты · Telegram-канал · Реклама · Обучение | Pre-sets formats and the "Studio instructions" |
| 5 | «Покажите ваш канал» (optional) | One field: YouTube or Telegram link | «Claude изучит стиль в фоне — результат появится в Референсах». Shows the estimate «~3 мин, бесплатно». |
| 6 | «Один приём, который работает везде» | The sample project opens behind the card, and the card docks to the side as a coach mark | Teaches **select → Ctrl+Enter → ask**. The suggested chip «Сделай динамичнее» makes the snake do one real cut. |
| 7 | Member card | [Начать] · [Поделиться в Telegram] | See below |

**The member card in step 7:**
- A `--r-6` card with an aurora edge and a holographic sheen that follows the pointer (tilt up to 6°).
- It shows the coiled snake, the name/handle, «Участник №0042», the plan «Пробный · 7 дней», and the date.
- Sharing exports a PNG and opens Telegram's share link; it never posts automatically. This is marketing for the owner's channel.

**After onboarding:**
- A **«Первые шаги 0/5»** checklist card stays at the top of the Brain empty state. Each task unlocks the next: Импорт → Спросить Claude → Заметка (N) → Создать → Экспорт.
- Coach marks are glass cards with a **spotlight cutout**: a 64% scrim with a rounded hole (`--r-4`) that moves between targets over 320ms ease-in-out.
- Replay: Help › «Пройти тур заново», or type «тур» in Ctrl+K.
- `prefs.welcomed` becomes true after step 7.

### 3.3 Home Dashboard (a new route before the workspace)

```
┌──────────────────┬───────────────────────────────────────────────────────────────────────────────────┐
│ (G) gargona      │  ⌕ Найти проект, шаблон или действие          Ctrl K        (o)(o) 3 головы   (ИС) │
│                  │                                                                                   │
│ ▣ Главная        │  Добрый вечер, Ислам                                    [Unbounded 32/38]          │
│   Проекты        │ ╭────────────────────────────────────────────────────────────────────────────╮  │
│   Референсы      │ │  Что снимаем сегодня?                                   [Unbounded 22 ph]  │  │
│   Шаблоны        │ │                                                                            │  │
│   Головы         │ │  (+) Файлы  (∞) Ссылка   │ 9:16 │16:9│ 1:1│ 4:5│    План | Делать   ( ↑ )  │  │
│   Обучение       │ ╰────────────────────────────────────────────────────────────────────────────╯  │
│                  │  ┌─────────────┐┌─────────────┐┌─────────────┐┌─────────────┐┌─────────────┐     │
│                  │  │ ▢ Пустой    ││ ✦ Из идеи   ││ ◉ По каналу ││ ⇪ Из файлов ││ ▦ Шаблон    │     │
│                  │  │ проект      ││ Claude      ││ или ролику  ││ импорт и    ││ 40+ готовых │     │
│                  │  │             ││ напишет бриф││ разбор стиля││ авто-нарезка││             │     │
│                  │  └─────────────┘└─────────────┘└─────────────┘└─────────────┘└─────────────┘     │
│                  │                                                                                   │
│                  │  Продолжить                             ⇅ Изменено ▾   ▦ ≡   ──●── размер        │
│                  │  ┌────────────────────┐ ┌──────────┐ ┌────────────────────┐ ┌────────────────────┐ │
│                  │  │                    │ │          │ │                    │ │  + Новый проект    │ │
│                  │  │  poster, hover =   │ │  9:16    │ │                    │ │  (double-click     │ │
│                  │  │  scrub preview     │ │  poster  │ │                    │ │   empty space)     │ │
│                  │  └────────────────────┘ └──────────┘ └────────────────────┘ └────────────────────┘ │
│                  │  Кофе-рилс            Утро в Ташкенте  Обзор камеры                                │
│                  │  9:16 · 0:32 · 2 ч    9:16 · 0:58      16:9 · 8:14                                 │
│ ╭──────────────╮ │  ● 2 заметки Claude                    ◐ генерация 1                               │
│ │ ◯ Pro        │ │                                                                                   │
│ │   ещё 23 дня │ │  Шаблоны   [looping 16:9 / 9:16 cards with badges НОВОЕ / ТОП]       Все шаблоны  │
│ │   Управлять  │ │  Обучение  [«Уроки и разборы» cards: poster, 4 мин, progress bar]                 │
│ ╰──────────────╯ │  Что нового в 1.0   [one changelog card]                                          │
│  ⚙  Настройки    │                                                                                   │
└──────────────────┴───────────────────────────────────────────────────────────────────────────────────┘
```

**Rail (240px):**
- Text is `--fg-3` and the active item is `--fg-1` on `--bg-3`, so the rail stays dim and content wins (Linear).
- The plan card at the bottom has an ouroboros ring showing days left:
  - Lime for Trial and Pro.
  - `--warn` when 3 or fewer days remain.
  - `--err` when expired, with the copy «Продлить».

**Prompt bar:**
- 760×120px, `--r-5`, `--bg-2`. On focus it gets an aurora conic border that rotates once (600ms) and then stays static.
- One field both **searches** and **creates**. Typing an existing project name shows matches in a dropdown, and Enter on an idea starts a project.
- Pasting a YouTube or Telegram link switches the chip to «По референсу».
- Format chips are tiny frame icons whose aspect ratio morphs over 200ms.
- Plan | Делать is remembered.
- Send is a 40px lime circle.

**Start tiles:**
- 5 tiles, each 180×120, `--r-4`, `--bg-2`. Each has an icon in its own track tint and a two-line description.
- They open the New Project sheet in the matching mode.

**Project cards:**
- Poster in the project's own aspect inside a uniform 16:9 frame; a 9:16 poster is centered on a blurred copy of itself.
- `--r-4` radius. Hover lifts the card 2px with `--e-1`.
- **Hover scrub:** pointer x maps to a time in the cached proxy sprite (Resolve-style).
- Meta: title (title-2), format, duration, edited time ("2 ч назад" via `Intl.RelativeTimeFormat`).
- Status line: lilac "● 2 заметки Claude" or coral "● 3 ваши заметки".
- Right-click menu: Открыть / Переименовать / Дублировать / Закрепить / Показать в папке / В корзину. Deletion goes to the OS trash, never permanent.
- **Pinned projects** appear first.
- Double-clicking empty grid space creates a new project.
- The size slider runs from 160 to 320px.
- Search covers names, **notes and transcript text**.

**Opening a project:** the poster zooms into the viewer position over 320ms ease-in-out, and the workspace islands fade in at 150ms.

### 3.4 New project sheet (one sheet; Premiere 25 / ElevenLabs model)

```
╭───────────────────────────────────────────────────────────────────────────╮
│  Новый проект                                                     ✕       │
│  ┌────────────────────────────────────────────┐                           │
│  │ Без названия 12                            │   ← name, preselected     │
│  └────────────────────────────────────────────┘                           │
│  Формат                                                                   │
│  ┌──────┐   ┌───────────┐   ┌──────┐   ┌──────┐                           │
│  │      │   │           │   │      │   │      │                           │
│  │ 9:16 │   │   16:9    │   │ 1:1  │   │ 4:5  │                           │
│  │      │   │           │   │      │   │      │                           │
│  └──────┘   └───────────┘   └──────┘   └──────┘                           │
│  Shorts,     YouTube,        Telegram,   Instagram                        │
│  Reels,      вебинар         лента       портрет                          │
│  TikTok                                                                   │
│  Ещё: 30 к/с ▾  1080p ▾   Папка: ~/Gargona/Проекты  [Изменить]            │
│  [■] Сразу выбрать файлы                                                  │
│                                              [Отмена]  [ Создать ]  lime  │
╰───────────────────────────────────────────────────────────────────────────╯
```

**Modes reached from the Home tiles or the prompt bar:**

- **«Из идеи»** (from idea). The sheet becomes the Brief flow:
  - Claude asks 1–3 questions as **chips with prefilled defaults**: Длина 30 с · Площадка Reels · Тон «живой». One click accepts all.
  - A storyboard then appears on the Board, and the workspace opens in **Создание** (Create) layout.

- **«По каналу или ролику»** (from channel or video). Paste 1–5 links, then see the **«Изучить»** (Study) sheet:
  - What Claude will do: «Посмотрю 10 последних видео (кадры + речь), прочитаю 50 постов» (watch the 10 latest videos as frames + speech, read 50 posts).
  - Estimate: «~4 мин · бесплатно». Then [Изучить].
  - Progress: the snake is in "reading" pose with its eyes scanning left and right, and counters run: «Посмотрел 6/10 · прочитал 34/50».
  - The result is a **Style DNA card** (§3.6).
  - Then [Начать проект в этом стиле]. The format is preselected from the channel (Shorts → 9:16).
  - Copy rule: «Использовать как направление» (use as direction), never «скопировать» (copy).

- **«Шаблон»** (template). A gallery of looping cards; picking one opens the sheet with its format locked.

### 3.5 Project workspace

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ (G)  Кофе-рилс ▾  ● сохранено     ( Монтаж | Создание | Ревью )      ◖◗◖◗ 2   [≈ Claude режет · 3/7]  [+ Создать] [ Экспорт ] ⋯ │
├────────────────────────────┬──────────────────────────────────────────────────┬──────────────────────────────┤
│╭──────────────────────────╮│╭────────────────────────────────────────────────╮│╭────────────────────────────╮│
││ Claude  Доска  Текст  Головы││  9:16 ▾   Зоны   Сетка          100% ▾     ⤢   │││ Медиа   Сгенерировано  ⌕ ⇪ ││
││──────────────────────────││ ┌──────────────────────────────────────────┐ │││ ┌─────┐┌─────┐┌─────┐       ││
││  (snake) Claude   14:32  ││ │                                          │ │││ │     ││  ✦  ││  ♪  │       ││
││  Вот план на 32 секунды: ││ │                                          │ │││ └─────┘└─────┘└─────┘       ││
││ ╭ План ───────────────╮  ││ │            STAGE (neutral, dark)          │ │││ talk  hero  music          ││
││ │ ● Хук 0–3 с          │  ││ │                                          │ ││├────────────────────────────┤│
││ │ ◐ Нарезка по речи    │  ││ │     [coral note pin]                      │ │││ ▣ talk.mp4    [Видео]  ⋯   ││
││ │ ○ Титры по 2 слова   │  ││ └──────────────────────────────────────────┘ │││ Кадр                       ││
││ │ ~2 мин · без кредитов│  ││   ╭ glass ─────────────────────────────────╮ │││  Масштаб  [ 100 %]         ││
││ ╰─────────────────────╯  ││   │ ⏮  ( ▶ )  ⏭   0:12,3 / 0:32    ◁)) ⟲ ⤢ │ │││  Позиция  [3×3 grid]       ││
││ ─ Точка возврата 14:31 [Откатить]│ ╰────────────────────────────────────────╯ │││ Цвет  ▸                    ││
││ ╭──────────────────────╮ ││  ╭ agent bar (glass) ─────────────────────╮  │││ Скорость  ▸                ││
││ │ Что поменять?        │ ││  │ ≈ Монтирую: шаг 3 из 7  Пауза Esc  Взять│  │││ Звук  ▸                    ││
││ │ + @ /  План|Делать 🎙 ↑ │ ││  ╰────────────────────────────────────────╯  │││                            ││
││ ╰──────────────────────╯ ││                                                │││                            ││
│╰──────────────────────────╯│╰────────────────────────────────────────────────╯│╰────────────────────────────╯│
├────────────────────────────┴──────────────────────────────────────────────────┴──────────────────────────────┤
│╭────────────────────────────────────────────────────────────────────────────────────────────────────────────╮│
││ ↖ V  ✂ B  ✋ H   ⊓ Магнит  ⇥ Сдвиг     ──●──── масштаб   Подогнать        ♪ Бит   CC Титры   ≡ Высота     ││
││ 0:00      0:05      0:10   ▼0:12   0:15      0:20      0:25      0:30        (ruler, lime knob, coral pins) ││
││ ▣ V1 Видео  ◉ ◎ 🔒 ┃▔▔talk.mp4▔▔▔▔ 0:12 ┃▔▔talk.mp4▔▔▔▔▔▔ 0:09 ┃▔▔hero.png▔▔ 0:04 ┃                    ││
││ ✦ M1 Моушн        ┃▔Кинетический титр▔┃                 (pink stripe, preview thumb at 50%)              ││
││ T  T1 Титры       ┃Привет┃Это кофе┃за 30┃секунд┃            (honey stripe, text preview)                 ││
││ ♪  A1 Музыка      ┃▁▃▅▇▅▃▁▃▅▇█▇▅▃▁▃▅▇▅▃▁▃▅▇▅▃▁▁▃▅▇▅▃▁▃▅▇▅▃▁ music.mp3 ┃  (green RMS bars, mirrored)      ││
││                                                                                        ▕ scrollbar     ││
│╰────────────────────────────────────────────────────────────────────────────────────────────────────────────╯│
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Toolbar (52px, transparent over `--bg-0`):**
- **Left:** the coil-G mark (click → Home, Ctrl+Shift+H), the project name (title-2) with a ▾ menu (Переименовать / Настройки проекта / Версии / Показать в папке), and the save dot.
- **Center:** the layout segmented control. Each layout is remembered per project.
  - **Монтаж** (Edit): timeline 38% of the height.
  - **Создание** (Create): Claude column 520px with Board/Brain, timeline 26%.
  - **Ревью** (Review): viewer maximized, notes rail on the right, timeline collapsed to a strip.
  - A 9:16 project auto-enables "vertical viewer" (the viewer centered, side columns 10% wider).
- **Right:**
  - Job eggs.
  - The Claude status pill: a 24px nest snake plus state text. Clicking it opens the Brain tab.
  - [+ Создать]: a secondary pill on `--bg-2` with a lime "+".
  - [Экспорт]: **the only lime pill** in the workspace.
  - ⋯ menu: Настройки (Ctrl+,), Справка, Горячие клавиши, Аккаунт.

**Islands:**
- `--bg-1`, `--r-4`, 6px gutters, `--e-0`.
- **Column widths:**
  - Claude column `clamp(320px, 24vw, 440px)`.
  - Right column `clamp(280px, 20vw, 380px)`.
  - Timeline height `clamp(220px, 34vh, 420px)`.
- **Grid CSS:** `.preview{grid-template-columns:minmax(0,1fr);overflow:hidden}`, and the transport uses `minmax(0,1fr) auto minmax(0,1fr)`. This fixes the viewer overflow.
- **Collapsing:** computed in React, not inline-overridden. A collapsed column becomes a 48px icon rail and the grid animates over 220ms (fixes the empty-void bug).
- **Breakpoints:**
  - At 1440px or more, everything is open.
  - Between 1280 and 1439px, the right column becomes a rail and the Inspector slides in as a drawer when something is selected.
  - Below 1280px, the Claude column becomes a drawer (Ctrl+J).
  - The viewer never drops below 55% of the window width.
- **"Свернуть интерфейс"** (Minimize UI, Ctrl+.) leaves only the viewer and the floating transport.

**Viewer:**
- Head row (28px): format ▾, safe zones (platform-specific overlays for Reels, Shorts and TikTok UI), grid, zoom, fullscreen.
- The stage is neutral black with a `--stage-surround` mat.
- **Transport:** a floating glass pill 44px high, 12px under the stage.
  - Play is a 36px lime circle.
  - Timecode is `--t-tc-l` in Human mode by default.
  - While scrubbing, the timecode grows from 20 to 22px.
- **Drag-over:** dragging files over the window shows a lime dashed frame (`--r-4`) on the stage reading «Отпустите — импортирую и расшифрую» (release to import and transcribe), and the snake looks at the drop point.

**Timeline:**
- **Clip anatomy:**
  - `--r-2` radius with a 3px top stripe in the track color.
  - A 20px label band: name (12/16 650) on the left and a duration chip (`--t-tc`) on the right. **The in-point timecode is removed.**
  - Video shows a thumbnail filmstrip; motion clips sample a thumbnail at 50% of the clip.
  - Audio shows **RMS bars** (2px bars, 1px gaps, mirrored, track color at 75%) that stay visible in light theme.
- **Selection:** a 2px `--fg-1` outline plus 6px handles that scale in over 120ms.
- **Claude's mark:** a 6px lilac corner notch (top-left) stays until the user edits that clip.
- **Effects badge:** a ✦ icon with the count, and a tooltip listing effects by human name (replaces "fx1").
- **Track header (176px):** type icon in the track color, name, Mute/Solo/Lock icon toggles, volume slider on hover, and a height grip.
- **Ruler and markers:**
  - Ruler in `--t-tc`.
  - Playhead: lime, 2px wide, with a 12px rounded "drop" knob on the ruler. Its timecode tag sits **above** the ruler, never over clip names.
  - Beat markers are lime ticks; creator notes are coral pins on the ruler.
- **Track heights:** at density M, video 72px, motion 56px, text 36px and audio 52px. A visible vertical scrollbar, plus "Подогнать треки" (fit tracks).

**Inspector (type-aware; header with type icon, name, a type chip in the track color, and ⋯ holding Delete and Ripple delete):**

| Clip type | Sections |
|---|---|
| Video | Кадр (scale, position 3×3 grid + drag on stage, rotation, crop) · Цвет · Скорость · Звук · Эффекты |
| Image | Кадр · **Ken Burns** (start and end rectangles drawn on the stage, «Зум 100% → 130%») · Цвет. No Speed or Volume. |
| Motion | Содержание (human labels from template metadata) · Стиль (brand colors) · Тайминг. No Volume. |
| Text | Шрифт · Стиль (presets with "apply to all" and "save preset") · Положение · Анимация вход/выход |
| Audio | Громкость · Fade · Улучшить голос · Нормализовать · Бит |

- Numeric fields use a unit suffix inside the field.
- Labels are scrubbable (drag the label, ew-resize cursor).
- Decimals follow the locale (RU comma). Timecodes are locale-free.
- When a clip is selected, Media collapses to a 64px strip and the Inspector takes the column.

**Create sheet (+ Создать):**
- 880×600, two panes.
- Left: categories — Титры, Плашки, Данные, Переходы, Субтитры; then a «Сгенерировать» group: Картинка, Видео, Голос, Музыка, Звуки, 3D.
- Right: a grid of 16:9 cards with **looping 2-second previews** pre-rendered by MotionHost to WebM. Provider glyphs sit in the card corner.
- Top: a prompt field «Опишите — Claude сделает» (describe it, Claude makes it).
- Generation cards show cost and speed, e.g. «≈ 40 кр. Higgsfield · ~1 мин».

**Ctrl+K palette:**
- 640px wide, glass, opens with `--ease-spring` from scale .96 and 8px lower.
- Results show leading icons and inline shortcut badges (`--r-1`, filled at 20% opacity).
- A **bottom action bar** shows context actions with shortcuts.
- A query that matches nothing becomes «Спросить Claude: …».

### 3.6 Brain chat (Claude tab)

```
╭────────────────────────────────────────╮
│ Claude ● на связи        История  ⋯    │
│────────────────────────────────────────│
│                    ┌──────────────────┐│  user: right bubble, --bg-3,
│                    │ Сделай хук и     ││  radius 18 18 6 18, max 85%
│                    │ нарежь по речи   ││  attachments as 56px thumbs above
│                    └──────────────────┘│
│ (snake) Claude · 14:31                 │  Claude: no bubble, body-l 14/22
│ Понял. Сначала план — без изменений:   │
│ ╭ План ──────────────────── Режим План╮│  editable plan card (--bg-2, r-4)
│ │ 1  Хук: вопрос + крупный план 0–3 с ││  click to edit, drag to reorder, ✕
│ │ 2  Убрать паузы > 0,4 с              ││
│ │ 3  Титры по 2 слова, жёлтые          ││
│ │ ~2 мин · без кредитов                ││  cost gate; Higgsfield steps show
│ │            [Изменить]  [ Выполнить ] ││  "≈ 90 кр." with the head glyph
│ ╰──────────────────────────────────────╯│
│ ─◯ Точка возврата · 14:32     Откатить │  checkpoint row (persisted in project)
│ ╭ Монтаж · 9 действий · 4,2 с       ▾ ╮│  step card, collapsed repeats
│ │ ✂ Разрезал talk.mp4 ×7    [thumb] ✓ ││  row click = select + snake points
│ │ ⌫ Убрал 7 пауз (−5,8 с)    [thumb] ✓ ││
│ │ T Добавил титры 0:00–0:32  [thumb] ◐ ││  ◐ = mini ouroboros spinner
│ ╰──────────────────────────────────────╯│
│ Посмотрел кадры:                       │  "gaze" filmstrip, stone-grey tint
│ [▢0:01][▢0:04][▢0:09][▢0:15]            │  click = seek
│ Проверил: 4 кадра. Предположил: темп   │  verified / assumed / couldn't footer
│ 1,8 с. Не смог: нет музыки — подключите│
│ «Музыку» в Головах.            👍 👎    │  outline icons, on hover only
│ Какой финал?                           │  question card with option chips
│ [● Призыв подписаться] [Вопрос] [Свой…] │  default highlighted lime-soft
│────────────────────────────────────────│
│ [Выделено: 2 клипа ✕] [Кадр 0:12 ✕]    │  scope chips from selection
│ ╭──────────────────────────────────────╮│
│ │(nest) Что поменять?                  ││  composer --bg-2 r-5, aurora on focus
│ │ +  @  /     План | Делать   🎙   (↑) ││  send = 32px lime circle
│ ╰──────────────────────────────────────╯│
╰────────────────────────────────────────╯
```

**Messages and Markdown:**
- Claude groups: a 20px snake avatar on the group's first line, then "Claude · time" in label `--fg-3`.
- Headings: h2 15/20/700, h3 14/20/700.
- Lists have lilac bullets.
- Inline code: mono 12.5 on `--bg-3` with `--r-1`.
- **Code blocks longer than 6 lines start collapsed** («Показать код моушна»).
- Tables are compact (12/16, `--line-1` rows). Links use `--claude-hi` with a 3px underline offset. Blockquotes have a 2px `--claude-line` left rule.

**Tool chips:**
- Consecutive tool calls are grouped into a **step card**. Each row has an action glyph, a human label from the presentation layer (never IDs), the target thumbnail, and a status glyph (○ pending · ◐ running · ✓ done · ✕ failed with «Почему?»).
- Repeats collapse with a ×N count.
- Read-only calls (get/list/status) are hidden. They appear under «Показать служебные» (show service calls).

**Plan mode:**
- **План** describes the changes and leaves the timeline untouched.
- **Делать** (Do) executes.
- The plan card turns into the live ledger.
- **Pause, don't stop:** Esc pauses, and the remaining steps become editable with a diff highlight.
- Any step that spends credits shows the cost and requires [Выполнить] (Run).

**Checkpoints:** a row is written just before each batch of edits and saved in the project. [Откатить] (Revert) crossfades the timeline over 200ms and shows a toast «Откатил к 14:32 · Ctrl+Shift+Z — вернуть».

**Media first:**
- Generated images and frames appear as a 2-column grid (`--r-3`).
- **Everything is draggable:** onto the timeline, onto Board shots, or back into the composer to redirect (Runway model).

**Composer:**
- Textarea grows to 8 lines. The placeholder rotates real examples: «Сделай хук на первые 3 секунды», «Подложи музыку под бит», «Найди моменты, где я смеюсь».
- `+` attaches files or links (they become chips with thumbnails).
- `@` mentions clips, shots, timestamps («@0:12») and references.
- `/` opens skills: «Нарезка подкаста», «Субтитры TikTok», «Сохранить беседу как навык».
- 🎙 dictation (rendered as an outline icon): hold to talk, transcribed locally by EARS (RU/UZ/EN).
- Enter sends; Shift+Enter makes a new line.

**Header ⋯ menu:** Новая беседа · История (per project) · **Инструкции студии** (persistent editing preferences, e.g. «режь плотно, титры крупные»).

### 3.7 Board (Доска)

- **Narrow column (≤ 440px):** a vertical list.
- **Создание layout (520px+):** a 2–3 column grid. Optionally a horizontal storyboard filmstrip docks above the timeline.

```
╭ Доска ───────────────────────────────────────────────╮
│ Бриф                                         ✎       │
│ «Кофе за 30 секунд: почему я перестал пить   │       │  creator words, body-l 15/24
│  растворимый». Живо, с юмором, для Reels.    │       │
│ [Длина 30 с] [Reels 9:16] [Тон: живой] [+]           │  param chips
│                                                      │
│ Кадры · 6 · 0:30                 [ Собрать на таймлайне ] lime
│ ┌────┐ 1  Хук: «Вы пьёте не кофе»   [3 с] [Готов]  ✦ │  read-only card; click = inline edit
│ │thmb│    крупный план, вопрос в камеру              │  number = Unbounded 13
│ └────┘                                               │
│ ┌────┐ 2  Растворимый vs зерно      [5 с] [◐ Генерирую ~40 с] (Higgsfield glyph)
│ │░░░░│    aurora shimmer placeholder                 │
│ └────┘                                               │
│ Референсы                                  [+ Ссылка]│
│ ┌──────────┐ Как я варю кофе — Канал «…»             │  oEmbed thumb + title + channel
│ │ ▶ thumb  │ 8:14 · YouTube                          │
│ └──────────┘ [Стиль] [Темп] [Цвет] [Звук]  Разобрать │  role chips = toggles
│ ╭ ДНК стиля ─────────────────────────────────────╮   │
│ │ ■■■■■  палитра         ▮▯▮▮▯▮▮▮ темп 1 склейка/1,8 с │
│ │ Хук: вопрос + крупный план за 1,5 с            │   │
│ │ Титры: крупные, жёлтые, по 2 слова             │   │
│ │ Музыка: ~120 BPM, склейки в бит                │   │
│ │ Структура: хук → проблема → 3 пункта → призыв  │   │
│ │ [Использовать как направление] [Сравнить с моим] │ │
│ ╰────────────────────────────────────────────────╯   │
│ Заметки · 2 открытые                                 │  coral pins list, click = seek
╰──────────────────────────────────────────────────────╯
```

**Status pills** are all 20px high, `--r-pill`, caption type:

| Status | Style |
|---|---|
| Запланирован (planned) | `--line-3` outline, `--fg-3` |
| Генерирую (generating) | `--claude-soft` + shimmer |
| Готов (ready) | `--info-soft` / `--info` |
| На таймлайне (placed) | `--claude-soft` / `--claude` |
| Утверждён (approved) | `--lime-soft` / `--lime-ink` |

### 3.8 Heads (Головы)

```
╭ Головы ─────────────────────────────────────────────╮
│ Встроенные                                          │
│ ╭────────╮ ╭────────╮ ╭────────╮ ╭────────╮         │  4 tiles, each a rounded "head"
│ │ ◉ ◉    │ │ ◉ ◉    │ │ ◉ ◉    │ │ ◉ ◉    │         │  with two eyes (open = ready)
│ │ Монтаж │ │ Моушн  │ │ Уши    │ │ Глаза  │         │
│ ╰────────╯ ╰────────╯ ╰────────╯ ╰────────╯         │
│ Видео                                               │
│ ┌───────────────────────────────────────────────┐   │
│ │ [H] Higgsfield            ◡ ◡ не подключена   │   │  closed eyes
│ │ Кинематографичные видео из текста и кадра     │   │  outcome, not tool names
│ │ ≈ 1–3 мин · кредиты Higgsfield                │   │
│ │                                  [ Подключить ]│  │  → 3-step sheet, test, eyes open
│ └───────────────────────────────────────────────┘   │
│ Картинки                                            │
│ ┌───────────────────────────────────────────────┐   │
│ │ [G] GPT Image             ◉ ◉ на связи        │   │
│ │ Превью, ключевые кадры, обложки               │   │
│ │ [Попробовать: «обложка в стиле канала»]       │   │  one-click try → Brain prompt
│ └───────────────────────────────────────────────┘   │
│ Голос и звук · Музыка · 3D · Исследование           │  Исследование = YouTube, Telegram, веб
│ ▸ Другие инструменты (3)                            │  Supabase/Vercel/etc., collapsed
╰─────────────────────────────────────────────────────╯
```

- **Eye states:** ◉◉ connected · half-lid "нужен вход" (sign-in needed, `--warn`) · ◡◡ not connected · eyes with a lilac glow = busy (this head is currently working).
- **Missing heads** never show red. They show [Подключить] with a short guide.

### 3.9 Export

```
╭ Экспорт ─────────────────────────────────────────────────────────────────────────╮
│ Куда                               │  ┌──────────────┐  Обложка  ──●───── 0:04    │
│ ▣ YouTube          16:9 · 1080p    │  │              │                             │
│ ▣ Shorts, Reels, TikTok  9:16  ●   │  │  cover frame │  Диапазон: (Весь) In–Out Выделение
│ ▣ Telegram         сжатый, до 2 ГБ │  │              │  Качество: Черновик (Хорошо) Лучшее
│ ▣ Instagram лента  4:5             │  └──────────────┘                             │
│ ▣ Мастер-копия     макс. качество  │  1080×1920 · 30 к/с · ~24 МБ · ~40 с          │
│ ▣ Только звук      WAV / MP3       │  ~/Gargona/Кофе-рилс/exports/Кофе-рилс.mp4  Изменить
│ ▣ Кадр или обложка PNG             │  ▸ Дополнительно (кодек, битрейт, видеокарта)  │
│                                    │                       [Отмена] [ Экспортировать ] │
╰──────────────────────────────────────────────────────────────────────────────────╯
```

**Behavior:**
- The default path is `<project>/exports/<name>.mp4`, so export works in one click.
- Codec details live only under «Дополнительно» (Advanced).
- **Progress:** the same sheet. An ouroboros ring wraps the cover, with an ETA. [Свернуть] (Minimize) sends the job to a toolbar egg.
- **Done:** the cover pops with `--ease-pop` and a lime check appears. Buttons: [Показать в папке] [Открыть] [Скопировать файл] [Отправить в Telegram]. The last one only opens Telegram's share dialog.
- The export history list sits underneath.
- **First export ever:** a single 12-particle lime and lilac confetti burst (achievement-only rule).

### 3.10 Settings (Ctrl+,) and Project settings (from the project-name menu)

**App Preferences:** an 880×620 modal with left navigation.

1. **Общие** (General): language RU/EN, projects folder, autosave, «Звуки интерфейса».
2. **Внешний вид** (Appearance):
   - Theme: Ночь / День / Как в системе.
   - Contrast: Обычный / Высокий / Низкий ("focus on content").
   - Density S/M/L. «Цвет дорожек» (was "Track tints").
   - «Рамки панелей» (was "Hairlines").
   - Animations: Полные / Спокойные / Выкл.
   - **«Присутствие Claude»** (Claude presence): Змейка / Курсор / Только подсветка, with a live preview tile.
   - Timecode: Простой / Профессиональный.
   - «Меньше прозрачности» (reduce transparency).
3. **Claude и головы** (Claude and heads):
   - Connection status with eyes.
   - **Инструкции студии** (Studio instructions), a textarea.
   - Permissions by tier:
     - Reads: always.
     - Edits: «спрашивать один раз за беседу» (ask once per conversation).
     - Deletion and credit spending: «спрашивать каждый раз» (ask every time).
   - The bridge port lives here, not in the footer.
4. **Расшифровка** (Transcription): models and languages including O'zbek; filler words as removable chips.
5. **Горячие клавиши** (Shortcuts): searchable, rebindable.
6. **Аккаунт и подписка** (Account and subscription): the member card, plan, renewal date, [Управлять] (opens the site), devices, key entry.
7. **Хранилище** (Storage): cache size, proxies, [Очистить кэш].

**Project settings** are a separate small sheet: Name, Format, Resolution, Frame rate, Brand (colors and fonts used as motion-template defaults instead of neon lime).

### 3.11 Activation and subscription

Full window when unlicensed, or a modal from Settings.

```
╭──────────────────────────────────────────────────────────────╮
│                         (G coil)                             │
│        Подключите подписку Gargona                           │  Unbounded 22
│                                                              │
│  ( Через Telegram )   ( У меня есть ключ )   ( Купить )      │  segmented
│ ┌──────────┐                                                 │
│ │  QR      │   1. Откройте @gargona_bot                      │
│ │  160px   │   2. Отправьте код:                             │
│ └──────────┘        GRG-7K2M        [Скопировать]            │  Unbounded 28, tabular
│                 ◯ Жду подтверждения…  (ouroboros)            │
│                                                              │
│  Нужна ещё и ваша подписка Claude — Gargona работает на ней. │  --fg-3
╰──────────────────────────────────────────────────────────────╯
```

**States:**
- **Success:** the member card flips in (rotateY with `--ease-spring`), «Готово! Pro до 12 ноября», then [Начать].
- **Expired:** «Подписка закончилась 3 дня назад» with [Продлить] (opens the website). Projects stay readable and exportable for 7 days.
- **Offline grace:** a toolbar banner `--warn-soft` «Нет связи с сервером лицензий — работает ещё 6 дней».
- **Key tab:** one input with mask `GRG-____-____`, then [Активировать].
- **The app never takes payment or passwords.** "Купить" (Buy) opens the website.

---

## 4. Agent presence: «Змейка» (the snake)

### 4.1 Modes (Settings › Присутствие Claude)

All three modes share one engine: target resolution, queue, bubble and driving signals. Only the renderer differs.

- **Змейка** (snake, default).
- **Курсор** (cursor): a lilac 16px arrow with a pill name tag "Claude" (aurora border). It uses the same paths without undulation and shows a ripple on each action.
- **Только подсветка** (highlight only): targets light up, nothing travels.

### 4.2 Anatomy

**Spine:**
- 16 points, 6px apart, about 90px long. It keeps a constant on-screen size regardless of timeline zoom. In compact panels (Board), 10 points.

**Width profile:**
- `w(i) = 9·(1 − (i/N)^1.6) + 1.5` px.
- The head is a separate rounded teardrop, 16×12.

**Fill:**
- Dark theme: a gradient along the spine, head `#CFC3FF` → body `#B9A8FF` → tail `#8F78FF`, **with the last 10% of the tail in lime `#C8F25A`** (the brand signature).
- Light theme: body `#8C78FF` → `#5B43E0`, lime tail tip, and a 1px `rgba(255,255,255,.7)` outline.
- Dark theme gets a 1px `rgba(0,0,0,.35)` outline to separate it from clips.
- Shadow: a cheap underlay copy of the path at 25% alpha, offset y+3. **No canvas `shadowBlur`.**

**Eyes:**
- Two 3px white circles with 1.6px pupils, 35% back from the snout.
- Pupils aim at the current target (max 0.8px offset).
- Blinks at random intervals of 3.5–7s: scaleY to 0.1 over 60ms and back over 90ms.

**Jaw:** the front 40% of the head splits into upper and lower halves hinged at the middle, opening up to ±18°.

**Tongue:** a forked lime line, 2px wide, that extends 6px. It flicks twice in 260ms.

### 4.3 Movement

**Path:**
- The head follows a cubic Bézier from P0 to P3, with control points lifted perpendicular to the chord by `0.22·d`.
- The arc side alternates. It flips if the route would pass within 40px of the user's pointer or selection.

**Undulation:**
- A lateral offset `A·sin(2π·s/λ)·sin(π·u)`, with A=5px and λ=48px. The envelope is zero at both ends, so the head lands exactly on target.

**Duration and easing:**
- `T = clamp(240ms, 140 + 0.42·d, 650ms)`.
- Easing `--ease-in-out`.

**Body:**
- Follow-the-leader distance constraints, where each point is pulled to exactly 6px behind the previous one, plus 0.12 smoothing.
- That gives a natural slither at O(N) per frame.

**Arrival:** a 3px overshoot along the tangent, then a spring back over 140ms.

**Perches (where the head lands):**

| Target | Perch |
|---|---|
| Clip | Head at (action x, clip top − 4px) facing down; the body lies along the clip's label band, tail pointing back where it came from |
| Track | Right edge of the track header |
| Viewer | Top-center of the stage frame, head down |
| Board shot / note / Inspector field | Top-left corner of the element |

**Off-screen target** (timeline scrolled away): the snake goes to the timeline edge, points with its head, and the bubble says «0:42 →». **Follow mode** (Ctrl+Shift+F, «Следить за Claude») auto-scrolls and zooms the timeline to Claude's targets and draws a 2px lilac inner border around the whole window.

### 4.4 Choreographies

The engine has already applied every change. The presence layer only **reveals** it.

| Activity method(s) | Choreography | Timing (after travel) |
|---|---|---|
| `timeline.splitClip`, `split_all` | **Scissors moment.** Jaw opens (90ms). A lilac 2px slash with glow draws top→bottom across the clip (120ms). Jaw snaps shut (60ms). The two halves nudge 3px apart and spring back (`--ease-spring`, 220ms). Three lilac sparks (6px, 300ms fade). Optional 40ms "snip" sound. | ~500ms |
| `timeline.moveClip` | **Grab and drag.** Travel to the clip's label band. Bite (jaw closes 80ms); a ghost of the clip (DOM clone) lifts with scale 1.015, `--e-2` and a lilac outline. The real clip is held at opacity 0, at most 700ms. The snake carries the ghost along a Bézier to the new position with the body trailing. Drop: the ghost settles with scale-only `--ease-pop` (160ms). The real clip is revealed and the ghost removed. Afterglow. | 200 + carry + 160 |
| `timeline.trimClip` | Bite the edge handle and pull. An edge ghost slides from the old x to the new x (`--ease-spring`, 260ms). | ~350ms |
| `timeline.addClip`, `addText`, `motion.fromTemplate`, `motion_create`, `storyboard_assemble`, `media.import` from a head | **Create.** The snake leaves its source (the nest, the Media thumbnail when `mediaId` is known, or a hatched egg) carrying a 24×14 "seed" (`--r-1`, the media thumbnail) in its mouth. It arrives at the track and time. The seed expands into the clip: `clip-path: inset(0 100% 0 0)` → `inset(0)` over 260ms `--ease-out`, with a lilac leading edge. Afterglow. | ~400ms |
| `timeline.removeClip`, `removeRange`, `remove_words` | Bite. The hatch texture (kept from Folio, meaning "about to be removed") flashes 160ms. Width collapses to 0 (`--ease-in`, 200ms). Neighbors ripple with `--ease-spring`. | ~420ms |
| `timeline_auto_cut_silence` (batch) | **"Eating silence."** One traversal along the track (600–900ms total). Each silent gap collapses as the head passes it. Bubble: «Убираю паузы: 7 шт.» | ≤ 900ms total |
| `timeline_set_clip`, effects | Tap: head dips 4px for 80ms. One sparkle. The changed Inspector field (if visible) flashes `--claude-soft` for 600ms. | ~250ms |
| `timeline_look`, `motion_look`, `notes_look`, `media_frames`, `editor_screenshot` | **Gaze («Взгляд»).** Travel to the stage top edge. Head rises (scale 1.15) and pupils dilate (1.6→2.4px). A lilac scan line sweeps the stage left→right (420ms). Each inspected frame becomes a 48px thumbnail tinted 40% stone-grey that flies into the Brain filmstrip (300ms `--ease-out`, staggered 60ms). | ~800ms |
| `media_transcribe` | **Listen.** The snake coils beside the audio clip or the Text tab, head tilted 12°. Three concentric arcs pulse from the clip every 900ms until the job finishes, while words stream into the transcript. | Loop |
| `export_start`, `motion_export` | **Ouroboros.** The snake moves to the Export ring (or the toolbar egg area) and forms a ring biting its tail. The ring's sweep matches progress. When done it uncoils and nods. | Loop |
| Head generation job started | Lays an **egg** pip in the toolbar. While the job runs the egg wobbles ±4° every 2s. When done it cracks (two halves rotate apart over 260ms, `--ease-pop`) and the media appears in Media with the lilac notch. | — |
| `notes_resolve` | Travel to the coral note pin. The pin flips (rotateY 180°, 260ms) into a lilac check. The bubble shows the first 52 characters of Claude's reply. | ~450ms |
| `storyboard_*` | If the Board is visible, the snake travels to the shots and they ink in. If not, it **never switches tabs**: the Board tab label gets a «+3» badge and a pulse. | — |
| Read-only calls (`get`, `list`, `status`, `heads_list`) | No travel. At most one tongue flick in the nest every 2s. | — |

### 4.5 Queue, batching and never blocking

**Event mapping:** `ActivityEntry (source:"claude")` → `toStep()` → queue.

**Engine extension required:** `ActivityEntry.target` gets `time?`, `shotId?` and `noteId?`, plus a `before?: {start, end, trackId}` field for move and trim. Timeline DOM already exposes `data-clip-id` and `data-track-id`. Board cards and note pins need `data-shot-id` and `data-note-id`.

**Lag cap of 1200ms:** if a step would start more than 1.2s after its event, switch to **batch mode**:
- Skip travel.
- All pending targets glow at once.
- The snake makes one sweep across their bounding box.
- The bubble says «Ещё 12 правок».

**Coalescing:** consecutive events of the same method on the same track merge into one traversal with N moments (for example, 8 splits become one path with 8 slashes).

**Cancellation:** if the user touches a target, or a new event hits the same clip, the current choreography jumps to its end state instantly.

**Pointer events:** the overlay has `pointer-events: none`. Only the snake's head hitbox (24px) is interactive.

**The user's hand wins:**
- While the user drags or trims in the timeline, the snake freezes where it is at 60% opacity and resumes on pointerup.
- If the user's pointer is within 48px of the snake's target, the snake waits 64px away.

### 4.6 Speech bubble

- DOM element, glass, `--r-3` with a 4px corner toward the head. Manrope 12/16 650.
- **At most 52 characters**, with ellipsis.
- Placed 10px above-right of the head, flipping on collision.
- Appears at each step start and fades `--dur-bubble` after the last step.
- Mirrored to an `aria-live="polite"` region, rate-limited to one message per 2s.

**Copy pattern:** verb + object + time, in first person.

| RU | EN |
|---|---|
| «Режу «talk.mp4» на 0:12» | "Cutting talk.mp4 at 0:12" |
| «Двигаю титр на 0:04» | "Moving the title to 0:04" |
| «Смотрю кадры 0:04–0:09» | "Looking at 0:04–0:09" |
| «Кладу музыку под бит» | "Laying music on the beat" |
| «Убираю паузы: 7» | "Removing 7 pauses" |
| «Жду вашего ответа» | "Waiting for you" |

### 4.7 Nest, idle states and touching the snake

**Nest:** a 40×28 slot at the left edge of the Brain composer. If the Brain tab is collapsed, it moves into the toolbar Claude pill. The idle snake is a **static DOM SVG**, not canvas.

| State | Visual | Toolbar pill text |
|---|---|---|
| Offline | Eyes closed, 40% desaturated, slow breathing | «Claude не на связи» |
| Idle | Breathing (scale 1→1.03, 3.2s CSS loop); random blinks; pupils follow the pointer within 240px | «Claude свободен» |
| Thinking | Head bob 6px / 900ms; tongue flick every 1.2s | «Думаю…» |
| Working | The snake is out on the canvas; the nest shows an empty coil outline | «Claude режет · 3/7» |
| Needs you | Head turns to the composer; `--warn` ring pulses (1.6s); OS notification plus a soft sound if the window is unfocused | «Нужен ваш ответ» |
| Done | Head nod plus a 400ms lime check flash | «Готово» for 3s |

**Touching the snake:**
- **Click** opens a popover «Что я делаю» (what I'm doing): current plan step, [Пауза], [Стоп].
- **Drag** picks it up (scale 1.1 and a wiggle). **Dropping it on a clip, shot or frame opens the inline Ask box anchored there**, with the target pre-attached («@клип talk.mp4»).
- Held for more than 3s, it wriggles impatiently.
- **Seven quick clicks** is the easter egg: three heads sprout for 1.2s with a «Ш-ш-ш» bubble.

### 4.8 Driving signals (also the safety surface)

**While any write tool is in flight:**
- The island being changed gets `data-driving`, which draws a 1.5px aurora conic border. It rotates `--aurora-angle` 0→360° over 8s linear; static under reduced motion.
- A corner badge reads «Claude монтирует».

**Agent bar:**
- A glass pill 40px high, bottom-center of the viewer island: `[nest] Монтирую: шаг 3 из 7 — нарезка по речи  [Пауза · Esc] [Взять управление] [Стоп]`.
- **Esc** pauses: Claude finishes the current atomic operation, then waits.
- **Взять управление** (take control) pauses and focuses the timeline, and [Продолжить] (resume) appears.

### 4.9 Performance budget

**Rendering:**
- One overlay `<canvas>` (`position:fixed; inset:0; pointer-events:none; z-index:var(--z-agent)`), DPR clamped to 2.
- The rAF loop runs **only while a choreography is active**. Idle states are CSS on the nest SVG.

**Per-frame budget:**
- ≤ 1.0ms scripting and ≤ 0.8ms raster.
- One body path fill, one underlay path, the head, eyes and jaw. No filters, no `shadowBlur`.
- Steady 60fps. Never a long task over 50ms.

**DOM:**
- Ghosts are DOM clones moved with `translate3d` and `scale` through WAAPI (compositor only).
- **Layout is read only at step start** (batched `getBoundingClientRect`).
- Timeline scroll updates an offset without re-measuring.

**Size and dependencies:**
- ≤ 8KB gzipped.
- **No GSAP in the app UI.** The research flags that GSAP's licence may not cover the MOTION head, which lets users build animations without code. A cubic-Bézier and spring utility of about 60 lines plus WAAPI is enough.

**Background:** when `document.hidden` or the window has been unfocused for 10s, running choreographies finish instantly and the loop stops.

**Verification:**
- `presence.stats` in dev builds (fps, frame ms).
- A UI test in `test/studio-ui.mjs` runs 50 splits through RPC and asserts there are no long tasks and that the final DOM state is correct.

**Files:**
- `src/renderer/presence/engine.ts`: queue, `toStep`, targets.
- `presence/paths.ts`: Bézier, undulation, spine.
- `presence/SnakeCanvas.tsx`
- `presence/Nest.tsx`
- `presence/Bubble.tsx`
- `presence/AgentBar.tsx`

**Step type:**
```ts
type PresenceAction = "cut"|"move"|"trim"|"create"|"remove"|"tweak"|"look"|"listen"|"render"|"hatch"|"resolve"|"board"|"ping";
interface PresenceStep { id: string; at: number; action: PresenceAction; label: string;
  target: { clipId?: string; trackId?: string; mediaId?: string; shotId?: string; noteId?: string; time?: number };
  before?: { start: number; end?: number; trackId?: string }; }
```

### 4.10 Reduced motion

Triggered by `prefers-reduced-motion` or Settings › Анимации.

**«Спокойные»** (calm):
- No travel; the snake stays in the nest.
- Targets get an instant lilac outline that fades over 1.2s.
- A cut shows a static slash mark that fades over 400ms.
- A new clip fades in over 150ms.
- Bubble text appears in the agent bar instead.
- The ouroboros becomes a static ring with a numeric percent.
- The driving border is static.

**«Выкл»** (off): only the persistent lilac notches, the agent bar text and the Brain feed remain.

The intro becomes a static mark, View Transitions become crossfades, and spring easings become `--ease-out`.

---

## 5. Micro-interactions, language and empty states

### 5.1 Micro-interactions

1. **Primary button press:** scale .97 over `--dur-1`, release on `--ease-spring`. Hover adds `--glow-lime` (lime buttons only).
2. **Project card hover:** lifts 2px with `--e-1`; the poster scrubs to the pointer's x.
3. **Files dragged over the window:** lime dashed frame on the stage; the Media island expands 15%; the snake looks at the drop point.
4. **Import:** thumbnails "develop" (blur 8px → 0 over 300ms) as proxies arrive. An ear-glyph progress shows background transcription.
5. **Clip select:** 2px `--fg-1` outline; handles scale in over 120ms.
6. **User blade (B):** scissors cursor; a blade preview line follows the pointer.
7. **Snap:** a lime guide line grows from 1px to 2px over 80ms; the magnet icon in the timeline bar flashes.
8. **Scrub:** the transport timecode grows from 20 to 22px; the ruler tag follows the knob.
9. **Ctrl+K:** opens over 220ms with `--ease-spring` from scale .96 and y+8. A footer tip suggests the shortcut for the last command.
10. **Ctrl+Enter on a selection:** an inline glass Ask box anchored to the clip, with chips «Динамичнее», «Убери паузы», «Титры», «Сделай вертикальным».
11. **N (note):** the cursor becomes a coral pen. Drag a region; the pin drops with `--ease-pop`. The note field autofocuses.
12. **Undo / redo:** a HUD toast «Отменено: разрез · Ctrl+Shift+Z», auto-dismissed after 1.5s.
13. **Checkpoint revert:** timeline crossfade over 200ms, then a toast.
14. **Approve gate:** the cost on the button counts up from 0 to its value over 300ms. Enter confirms.
15. **Layout switch:** grid-template columns and rows animate over 220ms.
16. **Panel collapse:** the content fades and the icon rail slides in (150ms each, overlapping).
17. **Theme switch:** View Transitions circular reveal from the toggle over 400ms.
18. **Prompt-bar focus:** one aurora conic rotation (600ms), then a static aurora border.
19. **Format chip:** the frame icon morphs its aspect over 200ms; the viewer frame animates to match in the New Project sheet.
20. **Board reorder:** cards spring; a drop placeholder shows a lilac edge if Claude placed the card, `--fg-1` if you did.
21. **Style DNA reveal:** swatches drop in staggered by 40ms; the rhythm bars grow from 0.
22. **Scrubbable labels:** drag a label to scrub its value. Alt gives fine steps, Shift gives ×10.
23. **Save indicator:** an unsaved dot changes to «сохранено» and fades after 2s.
24. **Toasts:** glass, bottom-center, with a shortcut hint: «В следующий раз: Ctrl+E».
25. **Error:** the failing control shakes 3px twice (120ms) and shows `--err` text with an icon. The window never shakes.
26. **Generation egg:** wobble while running, crack on done, and the result slides into Media.
27. **Head connects:** the eyes blink open over 200ms with a small «на связи» pill.
28. **Member card:** tilts up to 6° with a pointer-following holographic sheen.
29. **First export:** a single confetti burst (12 particles) that never blocks.
30. **Snake:** pick it up and drop it to ask (see §4.7).

### 5.2 Language

- **Bilingual UI, RU default, EN available.** O'zbekcha (Latin, `ʻ` U+02BB) comes later; plan for it now.
- **Where to change it:** onboarding step 1 and Settings › Общие.
- **Implementation:**
  - Strings live in `src/renderer/i18n/{ru,en}.ts` with keys like `home.prompt.placeholder`.
  - Plurals use `Intl.PluralRules('ru')` (one/few/many: «1 клип, 2 клипа, 5 клипов»).
  - Relative dates use `Intl.RelativeTimeFormat`.
- **Length budget:** RU runs about 25% longer. Buttons have a minimum width and never wrap; cards may wrap.
- **Claude's chat language** follows the UI language by default. This is written into the Studio instructions and is editable.
- **Tone:** the system addresses the user as «вы», with short imperative buttons («Создать», «Экспортировать»). Claude speaks in first person and keeps it short («Режу», «Готово»).

### 5.3 Empty states copy

| Surface | RU (headline / line / CTA) | EN |
|---|---|---|
| Home, no projects | **«Здесь будут ваши ролики»** / «Начните с идеи, ссылки на канал или файлов — Claude подхватит» / [Попробовать на примере] | "Your videos will live here" / "Start from an idea, a channel link or files — Claude takes it from there" / [Try a sample project] |
| Home search, no results | «Ничего не нашлось по «{q}»» / «Создать проект «{q}» или спросить Claude?» | "Nothing for "{q}"" / "Create a project called "{q}" or ask Claude?" |
| Viewer, empty project | **«Что снимаем?»** (display-2) plus 3 big cards: [Импорт видео] [Начать с идеи] [Открыть шаблон]; under them «или просто перетащите файлы сюда» | "What are we making?" / [Import footage] [Start from an idea] [Open a template] / "or just drop files here" |
| Media | «Пока пусто» / «Перетащите видео, фото и музыку — речь расшифруется сама» / [Импорт] [Примеры] | "Nothing yet" / "Drop video, photos and music — speech gets transcribed automatically" / [Import] [Sample pack] |
| Timeline | A dashed 16:9 ghost lane: «Перетащите сюда первый клип» | "Drop your first clip here" |
| Inspector, nothing selected | «Выберите клип, чтобы настроить его» plus 3 hints: «Ctrl+Enter — спросить Claude», «S — разрезать», «N — заметка» | "Select a clip to adjust it" / "Ctrl+Enter ask Claude · S split · N note" |
| Brain, first open | **«Чем помочь?»** / «Опишите ролик, вставьте ссылку на референс или выделите клип» plus the «Первые шаги 0/5» checklist and 3 prompt chips | "How can I help?" / "Describe the video, paste a reference link, or select a clip" |
| Brain, Claude offline | (sleeping snake) «Claude спит» / «Запустите Claude Code или подключите Claude Desktop» / [Как подключить] | "Claude is asleep" / "Start Claude Code or connect Claude Desktop" / [How to connect] |
| Board, no brief | «Доска пуста» / «Напишите идею в двух строках — Claude разложит её на кадры» / [Написать бриф] | "The board is empty" / "Write your idea in two lines — Claude will break it into shots" / [Write a brief] |
| References | «Нет референсов» / «Вставьте ссылку на ролик или канал — разберу стиль, а не скопирую» / [Добавить ссылку] | "No references" / "Paste a video or channel link — I'll break down the style, not copy it" |
| Transcript, music-only media | «Речи не слышно» / «Это похоже на музыку. Найти бит?» / [Найти бит] | "No speech here" / "Sounds like music. Find the beat?" |
| Transcript, not yet run | «Расшифровка ещё не готова» / «Работает на вашем компьютере, без интернета» / [Расшифровать] | "No transcript yet" / "Runs on your computer, offline" / [Transcribe] |
| Notes | «Заметок нет» / «Нажмите N и обведите место на кадре — Claude поправит» | "No notes" / "Press N and circle a spot on the frame — Claude will fix it" |
| Heads, nothing extra connected | «Пока работают только встроенные головы» / «Подключите генерацию видео, голоса и музыки — всё в одном окне» / [Подключить] | "Only the built-in heads are awake" / "Connect video, voice and music generation — all in one window" |
| Export history | «Вы ещё ничего не экспортировали» | "Nothing exported yet" |
| License expired | «Подписка закончилась» / «Проекты открываются и экспортируются ещё 7 дней» / [Продлить] | "Your subscription ended" / "Projects still open and export for 7 days" / [Renew] |

---

## 6. Website (the Gargona subscription site)

### 6.1 Direction

- **Same tokens, same snake, same member card.** The page alternates "night" sections (the dark theme) and "day" sections (light theme tokens).
  - Hero, demos and heads are night.
  - Pricing and FAQ are day, for readability.
  - This differs from every all-dark competitor while staying expressive.
- **Fonts:** Unbounded for headlines (72/76 desktop, 40/44 mobile, weight 700, −0.025em) and Manrope for body (18/30). Both are self-hosted WOFF2 from @fontsource, with no external font CDN.
- **One directed motion moment:**
  - The snake slides out of the hero's app window, becomes the scroll-progress spine along the left margin, and at Pricing coils around the recommended card as its border.
  - Everything else is static except the looping demo videos.
  - GSAP and ScrollTrigger are fine on the website. `prefers-reduced-motion` gives a static snake.
- **Performance for RU and UZ mobile networks:**
  - No WebGL.
  - Hero video: AV1 + H.264 with a poster, under 2.5MB, **edited in Gargona itself** with a «Сделано в Gargona» tag.
  - First load JS under 120KB.
  - Hosted on a VPS behind Caddy, not Cloudflare or Vercel, per the research.

### 6.2 Hero

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ (G) gargona     Возможности   Головы   Тарифы   Вопросы          [Войти]  [Попробовать 7 дней] │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│                                           ╭──────────────────────────────────────────────╮ │
│  Придумали —                              │ real app window (video loop, 14 s):          │ │
│  смонтировано.                            │ timeline; snake bites a clip, cuts, carries  │ │
│                                           │ a title in; coral note on frame → snake      │ │
│  Gargona — студия для блогеров, где       │ resolves it, pin flips lilac                 │ │
│  Claude сам режет, двигает и анимирует    ╰──────────────────────────────────────────────╯ │
│  ролик у вас на глазах. Идея, референсы,      soft lilac radial glow behind (one, 10%)     │
│  генерация, монтаж, моушн, звук и экспорт —                                                 │
│  в одном окне.                                                                              │
│                                                                                            │
│  [ Попробовать 7 дней ]   [ ⊞ Скачать для Windows  v1.0, 140 МБ ]                           │
│  Работает на вашей подписке Claude. Оплата в Telegram, картой РФ, СБП, Stars или криптой.   │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

Alternative H1 options for A/B testing: «Одна студия вместо шести подписок», «Ваш монтажёр живёт в приложении».

### 6.3 Sections (in order)

1. **Hero** (night).
2. **«Сделано в Gargona»** (night): a strip of six muted, autoplaying 9:16 reels from the owner's channel and creators, each with its @handle.
3. **«Скажите — смонтировано»** (night): three before/after demos on tabs.
   - «Говорящая голова → без пауз и с титрами»
   - «Идея → раскадровка → ролик»
   - «Ссылка на канал → ДНК стиля»
   - Each tab is a short looping video with a caption of what was typed.
4. **«Головы»** (night): the head tiles with eyes, exactly as in the app. Hovering a tile makes the margin snake turn its head toward it. Copy: «Каждая голова — отдельный ресурс: монтаж, моушн, слух, зрение, а ещё Higgsfield, ElevenLabs, GPT Image, Tripo, Blender».
5. **«Изучает ваш канал»** (day): a large Style DNA card demo. Copy: «Не шаблоны — понимание: темп, хуки, титры, цвет, музыка. Направление, а не копия».
6. **«Как это работает»** (day): four numbered steps, Бриф → Раскадровка → Сборка → Заметки на кадрах. Numbering is justified because this is the real sequence.
7. **«Честно о сравнении»** (day): a table in words, not checkmarks, comparing Gargona with CapCut, Descript, Runway and Higgsfield on «Агент виден на таймлайне», «Изучает референсы», «Локально», «Генерация из одного окна», «Цена».
8. **Тарифы** (day): see §6.4.
9. **Вопросы** (FAQ, day). Required items:
   - Нужна ли подписка Claude (да)
   - Только Windows
   - Как отменить
   - Возвраты
   - Оплата из Узбекистана
   - Где хранятся файлы (у вас)
   - Сколько стоят генерации (по тарифам провайдеров)
10. **Final CTA and footer** (night): the snake coils into the G. Links: оферта, политика ПДн, «Наш Telegram-канал», поддержка в Telegram, «© 2026 ARTIFICIUM».

### 6.4 Pricing

Prices are a hypothesis and are set by the owner. UZS and USD figures are placeholders until the rate is fixed.

```
            ( Месяц | Год  −33% )                 ( ₽ | сум | $ )
┌──────────────────────┐ ╭══════════════════════════╮ ┌──────────────────────┐
│ Проба                │ ║ Pro              ХИТ     ║ │ Pro на год           │
│ 0 ₽                  │ ║ 1 290 ₽ / мес            ║ │ 10 320 ₽ / год       │
│ 7 дней, всё включено │ ║ отмена в один клик       ║ │ = 860 ₽ / мес        │
│                      │ ║                          ║ │ экономия 5 160 ₽     │
│ [Начать пробу]       │ ║ [ Оплатить в Telegram ]  ║ │ [Оплатить в Telegram]│
│                      │ ║ [ Картой или СБП ]       ║ │ [Картой или СБП]     │
│                      │ ║ Stars · Крипта           ║ │                      │
└──────────────────────┘ ╰══════════════════════════╯ └──────────────────────┘
   the snake's coil forms the recommended card's border (aurora stroke)
   Карта РФ, СБП, Telegram Stars, крипта, PayPal          Нужна ваша подписка Claude
```

- **Payment routing:** «Оплатить в Telegram» goes to Tribute (primary). «Картой или СБП» goes to lava.top. Stars and crypto are text links.
- **Feature table:** written in words («Включено» / «Нет»).
- **Card styling:** the plan price uses Unbounded 40/44. The surrounding cards are flat `--bg-2` with no shadows, which avoids the "identical rounded cards with one shadow" look.

### 6.5 Кабинет (the account dashboard, mirrors the app's Home)

```
┌──────────────────┬──────────────────────────────────────────────────────────────────────┐
│ (G) gargona      │  ╭ member card (aurora edge, holo sheen) ─────────────────────────╮  │
│ ▣ Обзор          │  │ (snake)  Ислам · @islam        Участник №0042                  │  │
│   Устройства     │  │ Pro · продлится 12 ноября      ◯ ouroboros: 23 дня             │  │
│   Платежи        │  │ [Управлять подпиской]  [Открыть в Gargona]                     │  │
│   Загрузки       │  ╰────────────────────────────────────────────────────────────────╯  │
│   Ключ           │  Устройства 2 из 3       Загрузки                 Платежи             │
│   Привязки       │  ▣ ПК-студия  сегодня   ⊞ Gargona 1.0 · 140 МБ   12.10  1 290 ₽  чек  │
│                  │  ▣ Ноутбук    3 дня ✕   Что нового в 1.0 ›        12.09  1 290 ₽  чек  │
│ Выйти            │  Ключ: [GRG-____-____] [Активировать]   Привязки: Telegram ✓  Email + │
└──────────────────┴──────────────────────────────────────────────────────────────────────┘
```

- **Login:** Telegram Login (OIDC) is primary; email magic link is the fallback. No passwords anywhere.
- **«Управлять подпиской»** links to the provider's own management page. «Открыть в Gargona» uses `gargona://`.
- **Device revoke** uses an ✕ with an undo toast (5s) before it commits.
- **Share image:** the member card is also the OG image for sharing.

---

## 7. Do and don't for this direction

**Do:**
- Media large.
- One lime action per screen.
- Lilac only where Claude acted.
- Coral only for the creator's notes.
- Islands with 6px gutters.
- Pill buttons.
- Sentence-case section headers.
- Human timecode by default.
- Outcomes before specs.
- Cost before spend.
- Every Claude change both visible and undoable.

**Don't:**
- Gradient-filled buttons.
- Glass panels.
- Spaced-caps micro-headers.
- Mono type for captions.
- A "big gradient number" in the hero.
- Identical shadowed card grids.
- "→" in button labels.
- Raw IDs or codec names in the main UI.
- Serif in the chrome.
- The snake covering what the user's hand is doing.
- Tab switching by Claude.
- Neon-lime motion-template defaults: they use the project brand, or lilac and white.

**Rollout order:**
1. Tokens, fonts and theme fixes.
2. Intro, Home and onboarding.
3. Workspace reskin, timeline, Inspector, Export and Settings.
4. Presence engine.
5. Brain chat ledger and checkpoints.
6. Website and account dashboard.

The WCAG contrast ratios quoted above and the two spring curves were computed by `C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\design-expressive\contrast.mjs` and `c2.mjs`. Cyrillic support for each bundled font was checked in `node_modules/@fontsource-variable/*`; Bebas Neue has none. I made no changes to the project and did not start an app instance.