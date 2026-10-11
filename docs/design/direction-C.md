# GAZE («Взгляд»): design direction for Gargona v1

*A cinematic, AI-native direction for the desktop app and the Gargona subscription website. This is a design spec for direct implementation in React and CSS. Nothing in the project was modified.*

I checked a few facts against the codebase before writing:
- **Bundled fonts.** `@fontsource-variable/*` is a dependency, but today only `motion-host.ts` imports it; the renderer does not.
- **CSS family names.** They are `'Inter Variable'`, `'Unbounded Variable'`, `'JetBrains Mono Variable'` and `'Manrope Variable'`.
- **Inter Display.** Inter ships `opsz.css`, which gives the display cut.
- **Character coverage.** Inter, Manrope, Unbounded and JetBrains Mono cover Cyrillic, Cyrillic-ext (Uzbek ў қ ғ ҳ) and U+02BB `ʻ` in their latin subset. Bebas Neue has no Cyrillic, so it is excluded from the UI.
- **Activity events.** `ActivityEntry` already carries `source` and `target {clipId, trackId, mediaId}`, which the agent layer builds on.
- **Window.** `minWidth` is 1100 and the window background is `#0b0b0c`.
- **Contrast.** I computed every contrast ratio below with a WCAG luminance script (`scratchpad/s1/design-cinematic/contrast.mjs`).

---

## 1. Concept

**Name:** GAZE / «Взгляд». The brand line is «Много голов. Один взгляд.» (*Many heads. One gaze.*)

**Concept.** Gargona is a dark screening room, and the footage is the brightest thing in it. Every competitor makes the AI a chat column. Runway and Higgsfield make it a feed of generations, CapCut buries it in tab soup, Descript in a document, Adobe and Resolve in grey pro chrome. GAZE treats the agent as a physical presence of light. While Claude works, a thin lilac filament (the **Strand**) leaves its nest in the Claude column and travels across the docked "islands" of the workspace:
- it bites a clip and carries it;
- it snips a cut with a flash of light;
- it inks a new clip into existence;
- it opens a vertical-slit eye over the frame it is inspecting.

The interface follows a strict **light hierarchy**:
1. Your frames are the brightest and most saturated thing on screen.
2. Claude's lilac light comes next.
3. The creator's vermilion ink comes after that.
4. The chrome is calm, warm-neutral graphite that recedes, and dims further ("lights down") when you press play.

Depth comes from light, not drop shadows. The islands sit on a near-black void. The viewer throws an ambient glow of the current frame into that void. Glass is used only for things that float above the work: the transport HUD, the agent bar, the palette and toasts.

**The gorgon without kitsch.** No scales, no Medusa faces, no green-and-gold mythology, and at most one serpent pun per screen. The myth appears as structure:
1. **The mark** is one continuous stroke that coils into an S. Its terminal is a tiny head with a *vertical slit pupil*. It replaces the current five-ball, lime icon.
2. **The heads are strands.** Each running job is a strand. Parallel work (Claude editing while a Higgsfield head renders) shows as a second, thinner strand forking from the first, with that head's glyph at its tip. "Many heads" is something you *see* happen, not a picture of a monster.
3. **The slit** is a recurring motif:
   - the playhead cap is a narrow vertical lozenge;
   - when Claude looks at frames, a slit opens over the viewer;
   - the loading indicator is a slit that widens and narrows.
   It reads as a pupil only once you know.
4. **The gaze.** The gorgon's gaze freezes motion into a still image, which is exactly what a frame is. Claude's "look" moments (`timeline_look`, `motion_look`, `notes_look`) are the brand's hero animation.

**Five signature moves no competitor has together:**
1. The Strand: the agent as visible, choreographed light that also serves as the oversight surface.
2. Lights down: side islands dim on play, plus an ambient glow of the frame.
3. Islands on a void: docked, rounded, resizable panels with 6 px void gutters.
4. The Style Dossier: reference understanding (YouTube and Telegram channels) presented as a designed artifact, not a chat paragraph.
5. Media-first Brain replies: filmstrips of the frames Claude checked, checkpoints, cost gates.

**A note on "floating panels".** Figma reverted UI3's floating panels because the canvas felt smaller and the gaps were distracting. GAZE therefore *docks* everything:
- Islands are fixed and resizable. Rounding and the 6 px void gutter give the spatial feel without letting content peek behind panels.
- True floating exists only in **Stage mode** (`F`) and in HUDs.
- Chrome "on demand" means dimming and auto-hide during playback, not disappearing controls while you edit.

---

## 2. Design tokens

### 2.1 Color

Every theme generates from 3 OKLCH inputs, as in Linear: **base** (hue 270, chroma 0.006, a barely warm graphite), **agent** (hue 285) and **contrast** (0 to 1). The hex values below are the baked output for v1. All text roles pass WCAG AA (4.5:1) on every surface `s1`–`s3` except `fg-4`, which is reserved for disabled and decorative use.

| Role | Token | Dark | Light | Notes |
|---|---|---|---|---|
| Window floor (between islands) | `--void` | `#08080A` | `#E8E7E3` | The deepest layer, visible in 6 px gutters |
| Video stage (letterbox) | `--stage` | `#000000` | `#0B0B0C` | Stays dark in light theme too (pro convention) |
| Island surface | `--s1` | `#0F0F12` | `#F6F5F2` | Panels |
| Raised (inputs, cards) | `--s2` | `#16161A` | `#FFFFFF` | |
| Hover, popover | `--s3` | `#1D1D22` | `#EEEDE9` | |
| Selected row, pressed | `--s4` | `#26262C` | `#E3E2DD` | |
| Glass (floating only) | `--glass` | `rgba(22,22,27,.68)` + blur 20 + saturate 1.4 | `rgba(250,250,248,.74)` + blur 20 | Solid `--s3` in high contrast |
| Glass edge | `--glass-edge` | `rgba(255,255,255,.10)` | `rgba(20,20,30,.10)` | |
| Hairline subtle | `--line-1` | `rgba(255,255,255,.06)` | `rgba(20,20,30,.07)` | Separators inside islands |
| Hairline default | `--line-2` | `rgba(255,255,255,.10)` | `rgba(20,20,30,.12)` | Inputs, cards |
| Hairline strong | `--line-3` | `rgba(255,255,255,.18)` | `rgba(20,20,30,.22)` | Hover borders, clip borders |
| Text primary | `--fg-1` | `#EDEDF0` (15.4–17.1:1) | `#141416` | |
| Text secondary | `--fg-2` | `#A6A6B0` (7.0–8.3:1) | `#4A4A52` | |
| Text meta | `--fg-3` | `#8A8A94` (≥4.9:1) | `#646470` (≥4.98:1) | Timestamps, hints |
| Disabled, decor | `--fg-4` | `#50505A` | `#A2A2AA` | Never for readable text |
| Primary action fill | `--paper` | `#EDEDF0` | `#141416` | Primary buttons are "paper", not colored |
| Primary action ink | `--paper-ink` | `#0B0B0C` | `#F6F5F2` | 16.8:1 |
| Focus ring | `--focus` | `0 0 0 2px var(--void), 0 0 0 3.5px #EDEDF0` | same with `#141416` | |
| **Agent (Claude): text and glyphs** | `--agent` | `#B6A8FF` (8.0–9.6:1) | `#5E45E6` (5.2–6.1:1) | Only Claude |
| Agent core (strand, fills) | `--agent-core` | `#8E74FF` | `#6E55F2` | Dark text on it: 5.7:1 |
| Agent deep | `--agent-deep` | `#4B3BB0` | `#3A2A9E` | Pressed, gradients |
| Agent soft (tint) | `--agent-soft` | `rgba(182,168,255,.12)` | `rgba(94,69,230,.10)` | Running chips, driving tint |
| Agent line | `--agent-line` | `rgba(182,168,255,.55)` | `rgba(94,69,230,.50)` | Signatures, afterglow |
| Agent glow | `--agent-glow` | `rgba(142,116,255,.42)` | `rgba(110,85,242,.28)` | Additive glow (dark only) |
| **Creator notes** | `--note` | `#FF5F45` (5.6–6.7:1) | `#C2361A` (≥4.67:1) | Only creator ink: pins, regions, the record dot |
| Note soft | `--note-soft` | `rgba(255,95,69,.14)` | `rgba(194,54,26,.10)` | |
| Success | `--ok` | `#3DD68C` | `#147A4B` | Always paired with a check glyph |
| Warning | `--warn` | `#FFA24A` | `#94540A` | |
| Error | `--danger` | `#FF4D6A` | `#C8213F` | Never used as a fill on the canvas, so it is never confused with notes |
| Track: video and image | `--trk-video` | `#6F9CFF` | `#2A5BCC` | |
| Track: audio | `--trk-audio` | `#3FCF9E` | `#0F7656` | Waveform at 70% |
| Track: text and captions | `--trk-text` | `#F2C14E` | `#836100` | |
| Track: motion | `--trk-motion` | `#E9E4D4` (bone) + 135° hatch | `#3A3A40` + hatch | Monochrome on purpose: no hue collides with lilac, vermilion or crimson |
| Lane background | `--lane` | `#0C0C0F` | `#EFEEEA` | |
| Clip body | `--clip` | `#1A1A1F` | `#E4E3DE` | Light theme gets light clip bodies, which fixes audit item 21a |
| Scrim | `--scrim` | `rgba(0,0,0,.62)` | `rgba(20,20,24,.40)` | |

**Color rules:**
- **Lilac means Claude did it or is doing it, and nothing else.** Selection is never lilac. Selection uses `--fg-1` outlines.
- **Vermilion means a human hand made it (notes), and nothing else.**
- Primary buttons are paper-white in dark mode and ink-black in light mode. The chrome has no brand-colored CTAs, which keeps the footage the most saturated thing on screen.
- Track colors appear only as a 2 px top stripe, the track-header stripe, and waveforms. They are never full clip fills.
- The ambient frame glow is the only "decorative" color, and it comes from the user's footage.

### 2.2 Theme variants
- **Dark** (default) and **Light**, both written to `<html data-theme>`, not `.app`. This fixes the audit's white-on-white bug: `color: var(--fg-1)` is declared on `html`, so portals and modals inherit it.
- **Contrast: High.** Lines become `.22/.32/.45`; `--fg-3` becomes `--fg-2`; glass becomes solid `--s3` with a `--line-3` border; the focus ring grows to 3 px; the strand gets 1 px wider; the ambient glow turns off.
- **Contrast: Focus (low).** `--s1` becomes `#0B0B0D`; chrome text drops one level (`fg-2` to `fg-3` for labels); icons go to 70% opacity. This is for long grading or review sessions (after Adobe's Spectrum low-contrast mode).
- `prefers-color-scheme` is followed when Theme is set to «Как в системе» (*As system*).

### 2.3 Typography

There are three families, each with a distinct job. No serif in the app.

| Family | Load | Role |
|---|---|---|
| **Inter Variable** (with `opsz`, so 20 px and up use the Display cut) | `import '@fontsource-variable/inter/opsz.css'` | All UI and reading text. Handles Cyrillic, Uzbek ʻ and tabular figures. `font-optical-sizing:auto` |
| **Unbounded Variable** (wght 200–900) | `import '@fontsource-variable/unbounded'` | The display voice: wordmark, Home question, onboarding titles, hero empty states, member card, website headlines. **Never below 24 px and never inside working panels.** Its wide Cyrillic is the signature competitors cannot copy with Inter, Geist or Suisse |
| **JetBrains Mono Variable** | `import '@fontsource-variable/jetbrains-mono'` | Timecodes and frame numbers only. Never labels or captions |

Fallbacks are `"Segoe UI Variable Text", system-ui` for UI and `"Cascadia Mono", Consolas` for mono. Manrope, Montserrat, Rubik, Oswald, Russo One, Playfair and Bebas remain **motion-template fonts** (creator content), not UI fonts.

**Type scale.** Twelve px is the minimum for readable text; 11 px is allowed only for badges and ruler numerals.

| Token | Family | Size/Line | Weight | Tracking | Use |
|---|---|---|---|---|---|
| `--t-micro` | Inter | 11/14 | 550 | +0.01em | Badges, counts, ruler labels |
| `--t-caption` | Inter | 12/16 | 450 | 0 | Meta, chips, track names, field labels |
| `--t-body` | Inter | 13/20 | 400 | 0 | Default UI text, inputs, menu rows |
| `--t-read` | Inter | 14/22 | 400 | 0 | Brain messages, brief, transcript, notes (measure 62ch) |
| `--t-title` | Inter | 15/20 | 600 | −0.005em | Island titles, dialog sections |
| `--t-h2` | Inter (Display via opsz) | 20/26 | 600 | −0.015em | Dialog titles, Home section headers |
| `--t-h1` | Inter (Display) | 28/34 | 650 | −0.02em | Settings page titles, Export title |
| `--t-display-s` | Unbounded | 28/34 | 400 | −0.02em | Onboarding step titles, empty-state heroes |
| `--t-display-m` | Unbounded | 44/48 | 300 | −0.03em | Home «Что снимаем сегодня?» |
| `--t-display-l` | Unbounded | 64/64 | 300 | −0.035em | Intro wordmark; site hero uses `clamp(36px, 6vw, 88px)` |
| `--t-tc` | JetBrains Mono | 12/16 | 500 | 0 | Timecodes in panels, chips |
| `--t-tc-l` | JetBrains Mono | 16/20 | 500 | 0 | Transport timecode |

Numeric contexts get `font-feature-settings: "tnum" 1, "zero" 0`. Section labels inside islands are **sentence case** 12/16 at weight 600 in `--fg-3` (for example «Эффекты»). No tracked uppercase micro-headers. They read as 2019 and caused the "two visual languages" problem in the audit.

### 2.4 Spacing and sizes

**Spacing (4-based):**

| Token | Value | Token | Value |
|---|---|---|---|
| `--sp-0` | 2 | `--sp-6` | 20 |
| `--sp-1` | 4 | `--sp-7` | 24 |
| `--sp-2` | 6 | `--sp-8` | 32 |
| `--sp-3` | 8 | `--sp-9` | 40 |
| `--sp-4` | 12 | `--sp-10` | 56 |
| `--sp-5` | 16 | `--sp-11` | 80 |

**Control heights:**

| Token | Height | Use |
|---|---|---|
| `--h-xs` | 20 | Chips inside clips |
| `--h-s` | 24 | Inline chips, badges, icon buttons in dense rows |
| `--h-m` | 28 | Inputs, panel buttons, segmented controls in islands |
| `--h-l` | 36 | Toolbar controls, dialog buttons |
| `--h-xl` | 44 | Home buttons, onboarding |
| `--h-hero` | 56 | Home prompt bar |

**Layout:**

| Token | Value |
|---|---|
| `--toolbar-h` | 44 (frameless, `titleBarOverlay` with native window controls on the right) |
| `--gutter` | 6 (void between islands and to the window edge) |
| `--claude-w` | `clamp(320px, 24vw, 440px)`; rail 52 when collapsed |
| `--side-w` | `clamp(280px, 20vw, 380px)`; rail 44 when collapsed |
| `--tl-h` | `clamp(220px, 34vh, 46vh)`, with auto-fit track heights |
| `--head-w` | 148 (track header) |
| Rows: video / audio / text / motion | 56 / 44 / 28 / 36 (density S scales ×0.8, L ×1.25) |
| `--measure` | 62ch |

Collapse widths are computed in React as `'--claude-w': collapsed ? 'var(--rail-w)' : px`. This fixes the audit's empty 420 px void, which happened because an inline style beat the attribute selector.

### 2.5 Radii

| Token | px | Use |
|---|---|---|
| `--r-xs` | 4 | Badges, shortcut keys, chips inside clips |
| `--r-s` | 6 | Clips, inputs, small buttons |
| `--r-m` | 8 | Buttons, menu rows, thumbnails |
| `--r-l` | 12 | Cards (shots, references, heads, messages) |
| `--r-island` | 14 | Islands, HUDs |
| `--r-sheet` | 20 | Dialogs and sheets, Home cards, the prompt bar uses 16 |
| `--r-pill` | 999 | Status pills, segmented controls, the agent bar |

Inner radius equals outer radius minus padding, so nested corners stay concentric.

### 2.6 Elevation, glass and z-scale

Depth is expressed with **light edges**: an inner top highlight plus a hairline ring. Shadows appear only from e2 upward.

```
--e1 (island):  inset 0 1px 0 rgba(255,255,255,.045), 0 0 0 1px rgba(255,255,255,.06)
--e2 (HUD/popover): 0 12px 32px -8px rgba(0,0,0,.60), 0 0 0 1px var(--glass-edge), inset 0 1px 0 rgba(255,255,255,.08)
--e3 (modal/sheet): 0 40px 120px -24px rgba(0,0,0,.80), 0 0 0 1px rgba(255,255,255,.10)
--e-agent (driving): 0 0 0 1px var(--agent-core), 0 0 28px -6px var(--agent-glow)
light theme: same geometry, shadow color rgba(20,20,40,.10/.16/.22); no inset white
```

**Glass rules.** Glass is allowed only on: transport HUD, agent bar, Ctrl+K palette, toasts and HUD messages, the Strand's speech bubble, Stage-mode controls, and onboarding coach marks.
- Never on islands, menus or dialogs, which are solid.
- Blur 20 px with `saturate(1.4)`, no refraction.
- **Test:** the hierarchy must still read with `backdrop-filter: none`.
- When a modal opens, the background islands recede: `scale(.985)` plus `filter: brightness(.7)` over 320 ms. That is the "spatial push".

**Z-scale (tokens only, no raw numbers):**

| Token | Value | Layer |
|---|---|---|
| `--z-stage` | 5 | Note overlays and ink inside the viewer. `.viewer-stage{isolation:isolate}` fixes the audit's notes-over-modals bug |
| `--z-island-ui` | 10 | |
| `--z-hud` | 20 | |
| `--z-agent` | 30 | The Strand canvas |
| `--z-popover` | 40 | |
| `--z-modal` | 50 | |
| `--z-toast` | 60 | |
| `--z-intro` | 100 | |

The Strand stays *below* popovers and modals and never covers a dialog.

### 2.7 Iconography and brand mark
- **Grid and stroke.** A 20 px grid with a 1.5 px stroke, round caps and joins, 2 px corner radius, rendered at 16 (islands), 18 (toolbar) and 20 (Home rail). Outline at rest; the filled variant marks the active state.
- **Base set.** Lucide (MIT) for generic glyphs, plus a **custom set of about 24** in the same grammar: heads (Монтаж/Edit, Моушн/Motion, Слух/Ears, Зрение/Eyes, Изображение, Видео, Голос, Музыка, 3D, Исследование), track types, the scissors, the slit eye, checkpoint, approve, nest.
- No emoji anywhere in the UI. Provider logos appear only on Heads tiles and Create cards, monochrome at 60% opacity, full color on hover.
- **Mark ("Coil").** One 2 px stroke on a 24 grid: a tail that sweeps left, an S coil, and a terminal head (an almond 7×5) with a vertical slit pupil (1×3.5).
  - App icon: the mark in `--agent` on an obsidian squircle (`#0F0F12` to `#08080A` radial), with a 1 px `rgba(255,255,255,.08)` rim and a faint `--agent-glow` bloom behind the head.
  - Titlebar: the mark at 18 px in `--fg-2`. It turns `--agent` while Claude works. This is the "nest".
- **Wordmark.** `gargona` in lowercase Unbounded 500, tracking −0.01em. The Latin wordmark is used in the RU UI as well; «Гаргона» appears only in running text.

### 2.8 Motion tokens

```
--dur-instant: 80ms   /* press feedback, checkbox */
--dur-fast:   140ms   /* hover, toggles, tooltips in, list item enter */
--dur-base:   200ms   /* palette open, popovers, tab switch, chip morphs */
--dur-slow:   320ms   /* sheets, island resize/collapse, modal depth push */
--dur-scene:  560ms   /* Home ↔ project, lights-down, workspace switch */
--dur-intro: 2600ms

--ease-out:    cubic-bezier(.16, 1, .3, 1)     /* entering UI (expo-out) */
--ease-in:     cubic-bezier(.4, 0, 1, 1)       /* exits (use 70% of enter duration) */
--ease-in-out: cubic-bezier(.65, 0, .35, 1)    /* moves between two resting states */
--ease-coil:   cubic-bezier(.7, 0, .2, 1)      /* the Strand's strike: slow gather, decisive arrival */
--spring-pop:  linear(0, .40 8%, .82 18%, 1.04 30%, 1.06 38%, 1.01 55%, .996 72%, 1)  /* palette, bubble, approve */
```

**Motion rules:**
- Any response to a user action finishes within **200 ms**. Scene transitions are the only exception, and they are interruptible.
- Exits run at 70% of the enter duration.
- Animate only `transform`, `opacity`, `clip-path` and `filter` on small layers.
- Nothing animates on scroll inside the app.
- **Motion explains state.** No spinners: progress is a slit, a strand or a filling bar.
- `prefers-reduced-motion` plus the in-app setting «Меньше движения» set all durations to 0 except opacity fades, which become ≤120 ms.

### 2.9 CSS token block (`src/renderer/tokens.css`, dark shown; light overrides the same names)

```css
:root, :root[data-theme="dark"] {
  color-scheme: dark;
  --void:#08080A; --stage:#000; --s1:#0F0F12; --s2:#16161A; --s3:#1D1D22; --s4:#26262C;
  --glass:rgba(22,22,27,.68); --glass-edge:rgba(255,255,255,.10); --scrim:rgba(0,0,0,.62);
  --line-1:rgba(255,255,255,.06); --line-2:rgba(255,255,255,.10); --line-3:rgba(255,255,255,.18);
  --fg-1:#EDEDF0; --fg-2:#A6A6B0; --fg-3:#8A8A94; --fg-4:#50505A;
  --paper:#EDEDF0; --paper-ink:#0B0B0C;
  --agent:#B6A8FF; --agent-core:#8E74FF; --agent-deep:#4B3BB0;
  --agent-soft:rgba(182,168,255,.12); --agent-line:rgba(182,168,255,.55); --agent-glow:rgba(142,116,255,.42);
  --note:#FF5F45; --note-soft:rgba(255,95,69,.14);
  --ok:#3DD68C; --warn:#FFA24A; --danger:#FF4D6A;
  --trk-video:#6F9CFF; --trk-audio:#3FCF9E; --trk-text:#F2C14E; --trk-motion:#E9E4D4;
  --lane:#0C0C0F; --clip:#1A1A1F;
  --font-ui:"Inter Variable","Segoe UI Variable Text",system-ui,sans-serif;
  --font-display:"Unbounded Variable","Inter Variable",sans-serif;
  --font-mono:"JetBrains Mono Variable","Cascadia Mono",Consolas,monospace;
  --agent-blend: lighter;   /* light theme: source-over */
}
html { background:var(--void); color:var(--fg-1); font:400 13px/20px var(--font-ui); }
```

**Migration map from Folio:**

| Folio token | GAZE token |
|---|---|
| `--ink-0` | `--void` |
| `--ink-1` | `--s1` |
| `--ink-2` | `--s2` |
| `--ink-3` | `--s3` |
| `--ink-4` | `--s4` |
| `--hair*` | `--line-*` |
| `--fg*` | `--fg-*` |
| `--claude*` | `--agent*` |
| `--live*` | `--note*` |
| `--t-1..4` | `--dur-fast / base / slow / scene` |
| `--font-serif` | removed. Its uses go to `--font-ui` 14/22, or to `--font-display` for heroes |

---

## 3. Screens

### 3.1 Launch intro (first run)

The intro is inline SVG and CSS in `index.html`, so it paints **before React mounts**. That replaces the blank `#0b0b0c` frame the audit captured. Set BrowserWindow `backgroundColor:'#08080A'`.

```
t=0        ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  void #08080A
0-240      ░░░░░░░░░░░░░░░░░ ·  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░  a 2px lilac point at 42% x, bloom
240-1000   ░░░░░░░░░ ~~~~~~~~~∽∽∽═══●  ░░░░░░░░░░░░░░░░░░░░  it travels right, drawing the strand
                                                             (stroke-dashoffset, --ease-coil);
                                                             only the last 40% stays lit (mask)
1000-1250  ░░░░░░░░░░░░░░░░░░░ ʃ●  ░░░░░░░░░░░░░░░░░░░░░░░  the path ends AS the mark: it coils
1250-1450  ░░░░░░░░░░░░░░░░░░░ ʃ◖|◗ ░░░░░░░░░░░░░░░░░░░░░░  slit pupil opens (scaleY 0→1, 120ms),
                                                             1px glint sweeps the head (200ms)
1350-1850  ░░░░░░░░░░░░░░░  ʃ  gargona  ░░░░░░░░░░░░░░░░░░  wordmark 40px rises 8px, 30ms letter stagger
1850-2150  ░░░░░░░░░░░░░  Много голов. Один взгляд.  ░░░░░  fg-3, fade
2150-2600  the pupil glances down 2px → the whole scene scales 1→0.92 + fades;
           Home (or Onboarding) rises from scale 1.04→1, opacity 0→1 (depth dolly)
```

- **Skip.** Any key or click jumps to 2150 ms.
- **Later launches.** The mark draws in 500 ms while the app boots. If the app is ready in under 300 ms there is no intro at all.
- **Reduced motion.** A static mark and wordmark, crossfaded in 600 ms.
- **Sound.** Off by default. Settings has a «Звук запуска» option: a soft low swell, −24 LUFS.

### 3.2 Onboarding tour (first run, after the intro)

Each step asks for one input (Linear/Arc style) and takes a full-window card on the void. The Strand acts as the guide: it hops to whatever the step teaches. A dot progress indicator sits at the top; «Пропустить» (*Skip*) sits top-right on every step. Replay any time with Ctrl+K «Обучение» (*Tutorial*). Completion is stored in `prefs.welcomed`, which is currently a dead flag.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● ○ ○ ○ ○ ○                                                    Пропустить   │
│                                                                              │
│                ʃ  (nest, breathing)                                          │
│                Язык и тема                       ← Unbounded 28/34           │
│                Это можно поменять в настройках.  ← Inter 14/22 fg-2          │
│                                                                              │
│                [ Русский | English ]                                         │
│                [ Тёмная | Светлая | Как в системе ]  (live: void behind      │
│                                                       cross-fades)           │
│                                         [ Дальше  ⏎ ]  ← paper button 44     │
└──────────────────────────────────────────────────────────────────────────────┘
```

| # | RU title / EN title | The one input | Done when |
|---|---|---|---|
| 1 | «Язык и тема» / *Language and theme* | Two segmented controls | Дальше (*Next*) |
| 2 | «Подключим Claude» / *Connect Claude* | Auto-detects the Claude Code CLI. States: «Найден · v2.x» (green check), or «Не найден» with a «Как установить» guide and a «Проверить снова» button. A secondary action, «Подключить Claude Desktop», asks before it edits that app's config. **The app never asks for keys.** | Detected, or «Позже» (*Later*) |
| 3 | «Одна клавиша на всё» / *One key for everything* | «Нажмите Ctrl+K». The palette opens over the dimmed card, the user types «титр» and sees commands plus «Спросить Claude: титр» | The palette is used once |
| 4 | «Выделите — и спросите» / *Select, then ask* | A sample project («Пример: интро канала») opens in a mini-workspace. «Выделите клип и нажмите Ctrl+Enter». An inline ask box appears at the clip with the chip «Сделай динамичнее». The Strand bites the clip, snips two pauses and inks a title. **This is the aha moment.** Without Claude, a recorded choreography labelled «демо» plays the same activity events | The choreography ends |
| 5 | «Заметка на кадре» / *A note on the frame* | «Нажмите N и обведите место». The user draws a vermilion box and types «крупнее». Claude replies in lilac and the note resolves (scripted if offline) | The note is resolved |
| 6 | «Вы в студии» / *You're in the studio* | **Member card**: an obsidian card (r 20) with the mark, the user name from the OS (editable), «Участник № 0427», «с октября 2026», plan «Пробный · 7 дней», and a faint strand looping its border. Buttons: «Поделиться в Telegram» (saves a PNG and opens a `t.me/share` link; the user posts it themselves) and «В студию» | Either button |

After the tour, Home shows a dismissible **«Освоиться»** (*Get familiar*) checklist with five items:
1. Import footage.
2. Ask with Ctrl+Enter.
3. Leave a note.
4. Try a template.
5. Export.

Each completed item unlocks a hint for the next.

### 3.3 Home Dashboard

```
┌ 40px drag region ────────────────────────────────────────────────────────────── ─ □ ✕ ┐
│ ʃ gargona                                    ⌕ Найти или создать…  Ctrl+K              │
├──────────────┬──────────────────────────────────────────────────────────────────────────┤
│ ⌂ Главная    │                                                                          │
│ ▦ Проекты    │                     Что снимаем сегодня?          Unbounded 300 44/48    │
│ ◎ Референсы  │   ┌──────────────────────────────────────────────────────────────────┐   │
│ ▤ Шаблоны    │   │ +  Опишите идею или вставьте ссылку на канал…                    │   │
│ ʃ Головы     │   │                         [16:9 ▾]  [ План | Сразу ]   (mic)  ( ↑ ) │   │ 56, r16, s2
│ ◇ Обучение   │   └──────────────────────────────────────────────────────────────────┘   │
│              │   ┌──────┐┌────┐┌─────┐┌────┐ ┌───────────┐ ┌──────────────────┐         │
│ (232px,      │   │16:9  ││9:16││ 1:1 ││4:5 │ │ Из идеи   │ │ По референсу /   │         │ 72px tiles,
│  dimmed:     │   │YouTube││Shorts││Квадрат││Пост│ │ Claude    │ │ каналу           │         │ aspect silhouettes
│  fg-3 text,  │   └──────┘└────┘└─────┘└────┘ └───────────┘ └──────────────────┘         │
│  active fg-1)│                                                                          │
│              │   Продолжить                         ▭ ─●── ▭▭▭   Недавние ▾   ⌕         │
│              │   ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌ ─ ─ ─ ─ ┐        │
│              │   │  poster  │ │  poster  │ │ ▯9:16▯   │ │  poster  │   + Новый           │
│              │   │  ʃ ←agent│ │          │ │ blurfill │ │          │ │ проект  │        │
│              │   └──────────┘ └──────────┘ └──────────┘ └──────────┘ └ ─ ─ ─ ─ ┘        │
│              │   Интро канала  Shorts № 12   Reels: кофе   Подкаст 7                     │
│              │   2 ч назад·0:48 вчера·0:31  3 дня·0:15    …                              │
│              │                                                                          │
│              │   Начать с шаблона                                   Учиться             │
│              │   [loop 16:9][loop 9:16][loop][loop]  Все →          [loop card][card]   │
│ ──────────── │                                                                          │
│ ◔ Pro        │   Освоиться  ●●●○○  Следующее: оставьте заметку (N)          ✕           │
│ осталось 23 дн│                                                                         │
│ Управлять    │                                                                          │
└──────────────┴──────────────────────────────────────────────────────────────────────────┘
```

**Prompt bar** (search and create in one field):
- Typing shows a dropdown of matching projects. Matches cover name, notes and transcript text, and each row shows the reason, for example «нашлось в расшифровке: "…кофе…"».
- The first row is always «Создать проект: “…”».
- **Enter** opens the New Project sheet prefilled with the format chip. On Create, the workspace opens in **Create layout** with the Brain in the chosen mode and the prompt already sent.
- A pasted YouTube or Telegram URL turns into a chip «Канал: @name · Изучить стиль» and starts the Reference flow (§3.4).
- Dropping files onto Home creates a project with an import step.

**Recent projects grid:**
- Each card has a poster at the project's real aspect. A 9:16 poster sits inside a 16:9 card on a blurred fill.
- Below the poster: name, «изменён 2 ч назад», duration, and a format badge.
- A lilac **ʃ** in the corner means Claude edited it in the last session.
- Hover scrub uses a 10-frame sprite cached in `<project>/.gargona/thumbs`, with 140 ms enter.
- There is a size slider (S/M/L = 200/260/340 px) and sorting (Недавние / Имя / Длительность).
- Double-click on empty space creates a new project (Resolve). Right-click offers Открыть, Закрепить, Показать в папке, Дублировать, Удалить в корзину.
- Pinned projects come first.

**Templates.** Looping 2 s WebM previews pre-rendered by MotionHost. They play on hover only, and the posters are static. Badges: «Новое», «Популярное».

**Learn.** Three cards with 4 s loops:
- «Монтаж за 60 секунд»
- «Моушн без кода»
- «Как Claude учится у канала»

**Plan chip.** A ring shows days left. States: Пробный / Pro / Истекает / Нужна активация (*Trial / Pro / Expiring / Activation needed*). Clicking it opens Activation (§3.16).

**Empty state (no projects).** The grid area shows a ghost 16:9 frame with a slow breathing hairline and «Первый проект — за минуту. Начните с идеи, с видео или с примера.» Buttons: «Открыть пример», «Импортировать видео».

### 3.4 New Project sheet, the Reference flow and the Style Dossier

**New Project** is a single sheet (r 20, 560 px, e3), following Premiere 25:

```
┌ Новый проект ─────────────────────────────────────────────── ✕ ┐
│ Название   [ Интро канала                                   ]  │
│ Формат     [▭ 16:9] [▯ 9:16] [□ 1:1] [▯ 4:5]   1920×1080        │
│ Частота    [ 24 | 25 | 30 | 60 ]                                │
│ Начать     ( ) Пустой  (•) Из идеи  ( ) По референсу ( ) Шаблон │
│            ┌ Идея ──────────────────────────────────────────┐   │
│            │ 30-секундное интро про нейросети, дерзко…     │   │
│            └────────────────────────────────────────────────┘   │
│ Папка      ~/Gargona/Проекты/Интро канала            Изменить  │
│ [✓] Пропустить импорт                                          │
│                                     [Отмена]  [ Создать  ⏎ ]   │
└────────────────────────────────────────────────────────────────┘
```

**Reference flow** («По референсу / каналу», *From reference or channel*):
1. The user pastes one or more links: a YouTube video or channel, a Telegram channel or post, or local files.
2. A **watching card** appears in the Brain. The Strand sits on it with its eye open, and a step ledger runs:
   - «Нашёл 6 последних роликов»
   - «Смотрю 2 из 6 · 4:12 / 9:30» (YouTube thumbnails with progress slits)
   - «Слушаю речь»
   - «Считаю ритм монтажа»
   - «Собираю цвет и шрифты»
3. The result is a **Style Dossier** («Досье стиля»), a designed card that is saved as a Board reference:

```
┌ Досье стиля · @channel ───────────────────────── 6 роликов ┐
│ Ритм     ▁▂▅▇▅▃▂▁▂▆█▆▃  в среднем 1,8 с/склейка; ускоряется к CTA │
│ Хук      «вопрос в лоб» за 0,0–1,5 с · лицо крупно · текст сверху  │
│ Палитра  ■ ■ ■ ■ ■   холодная, высокий контраст                    │
│ Шрифты   ≈ Montserrat 800 капсом, обводка 2 px                     │
│ Субтитры по слову, жёлтое выделение ударных                        │
│ Звук     бит 120–128 BPM, свуши на склейках, речь −14 LUFS          │
│ Структура хук → проблема → 3 факта → CTA (≈ 45 с)                   │
│ [frames filmstrip ▭▭▭▭▭▭ — what Claude looked at]                    │
│ ───────────────────────────────────────────────────────────────── │
│ Три своих подхода (не копия):                                       │
│  A  «Тот же темп, но без лица»    B  «Хук-загадка»   C  «Длинный план» │
│ [ Использовать как направление ]   [ Только ритм ]   [ Сохранить ]  │
└────────────────────────────────────────────────────────────────────┘
```

**Originality rule (UI copy):** «Gargona берёт приёмы, а не кадры. Ничего из чужих роликов не попадёт в ваш проект без вашего согласия.» (*Gargona borrows techniques, not footage. Nothing from someone else's videos goes into your project without your consent.*) "Use as direction" writes the brief and storyboard. It never imports third-party footage.

### 3.5 Project workspace

```
┌ toolbar 44 ──────────────────────────────────────────────────────────────────────────────────────┐
│ ʃ  Интро канала ▾  ✓ сохранено   [ Монтаж | Создание | Ревью | Моушн ]  ◦◦ 2   ʃ Claude монтирует 3/7  [Поделиться] [Экспорт] │
├─6─┬────────────────────────┬─6─┬───────────────────────────────────────────────┬─6─┬──────────────────────┬─6─┤
│   │ CLAUDE island (s1,r14) │   │ VIEWER island (stage #000, r14)               │   │ SIDE island          │   │
│   │ [Claude|Доска|Текст|Головы]│ 16:9 · 1080p · 25 к/с         ⤢  ◐ 50%  ⋯   │   │ [ Медиа | Создать ]  │   │
│   │ ─────────────────────── │   │                                               │   │ ⌕ Найти…        ▦ ≡  │   │
│   │ thread                  │   │        ┌─────────────────────────────┐        │   │ [▭][▭][▭]            │   │
│   │  …                      │   │        │                             │        │   │ [▭][▭][+]            │   │
│   │  ▸ Действия · 7  ↶      │   │        │          FRAME              │        │   ├──────────────────────┤   │
│   │  [▭▭▭▭ filmstrip]       │   │        │                             │        │   │ INSPECTOR            │   │
│   │  ⟲ Точка возврата 14:32 │   │        └─────────────────────────────┘        │   │ ▭ talk.mp4  Видео ⋯  │   │
│   │                         │   │   ┌ glass HUD ───────────────────────────┐    │   │ Кадр  Цвет  Звук     │   │
│   │ ┌ composer ──────────┐  │   │   │ |◁ ◁◁ ▷ ▷▷ ▷|  00:00:12:08 / 00:01:30 │    │   │ …                    │   │
│   │ │@ talk.mp4  …       │  │   │   └──────────────────────────────────────┘    │   │                      │   │
│   │ └────────────────────┘  │   │                                               │   │                      │   │
│   │                         ├─6─┴───────────────────────────────────────────────┴───┴──────────────────────┤   │
│   │                         │ TIMELINE island                                                            │   │
│   │                         │ ✂ ⇥ ◫ ⌁  magnet   ─●── zoom          V1 ▸ … ruler 00:00  00:05  00:10 …     │   │
│   │                         │ ▭ V2  ◉ ◌ 🔒│ [clip][clip]         ║◆                                        │   │
│   │                         │ ▭ V1        │ [clip     ][clip    ]║                                         │   │
│   │                         │ ♪ A1        │ [▂▅▇▅▃▂▁▂▅▇▅▃▂ wave ]║                                         │   │
└───┴─────────────────────────┴─────────────┴────────────────────────────────────────────────────────────┴───┘
```

The text-mode sketch uses `🔒` once as a lock glyph; the real UI uses the custom lock icon.

**Structure:**
- The Claude island runs **full height** on the left. It is "the brain", and a long thread needs the height.
- The viewer and side islands sit on top; the timeline spans under both.
- All islands are separated by a 6 px `--void` gutter.
- Splitters are invisible 8 px hit zones in the gutters. On hover they show a 2 px `--line-3` pill; while dragging, a live px readout appears.

**Toolbar:**
- Left: nest mark, project name menu (Настройки проекта, Переименовать, Показать в папке), save state.
- Center: workspace switcher.
- Right: job pips (head jobs, each a small slit filling, with a popover listing jobs), the Claude status pill (click jumps to the Brain), «Поделиться», «Экспорт» (paper button).

**Workspaces** (layout presets with animated grid templates, 560 ms; the last layout is remembered per project):

| Workspace | Claude | Viewer | Side | Timeline |
|---|---|---|---|---|
| **Монтаж** (Edit) | 24% | max | 20% | 38vh |
| **Создание** (Create) | 34%, Board/Brain | medium | Create gallery | 26vh |
| **Ревью** (Review) | Notes rail 280 | max | hidden | 18vh (mini-map) |
| **Моушн** (Motion) | 24% | max | Inspector full height (MotionParams) | 30vh |

**Breakpoints:**

| Window width | Behavior |
|---|---|
| ≥1680 | All open |
| 1280–1679 | Side island stays docked; Claude island at 320 |
| 1100–1279 | Side island becomes an overlay drawer (slides over the viewer from the right, e2, scrim 0.3); Claude can collapse to its rail |

The viewer never drops below 55% of the window width. Implementation: `.viewer{grid-template-columns:minmax(0,1fr);overflow:hidden}`, which fixes the overflow at 1280 px.

**Lights down** (signature; setting «Свет в зале при воспроизведении: Приглушать / Не трогать»):
- After 1.2 s of playback with no pointer movement, the Claude, side and timeline islands fade to `opacity .45` over 560 ms (`--ease-in-out`).
- The playhead and the current clip in the timeline stay at full opacity through a `.is-current` exception.
- Any pointer move restores them in 140 ms.

**Ambient frame glow** (setting «Свечение кадра», default on):
- A 32×18 canvas samples the current video frame every 200 ms during playback, and on seek or pause.
- It is placed behind the viewer island, scaled to island size + 64 px, with `filter: blur(48px) saturate(1.3)` at 22% opacity.
- It spills into the void gutters, so the room takes on the light of the shot.
- Cost is ≤0.3 ms per sample. It is off in High contrast and in the Light theme (where it would muddy the paper).

**Stage mode** (`F`, or `Ctrl+.`):
- All islands slide out (320 ms).
- The viewer fills the void with 24 px margins.
- Transport, agent bar and notes become glass HUDs that auto-hide after 2 s idle.
- Esc or F exits.

**Driving state.** When Claude acts in an island, that island gets `--e-agent` (a 1 px agent ring plus a soft glow) and a corner badge «Claude монтирует». This is Claude in Chrome's border, done in lilac.

### 3.6 Timeline

**Clips:**
- Radius 6; a 2 px top stripe in the track color; `--clip` body; thumbnails at 30% opacity with a header scrim.
- A label chip (name, plus duration on hover) in Inter 12/16 weight 500.
- Selected: 1.5 px `--fg-1` outline plus 8 px trim handles with a grip dot.

**Claude's signature:** a 1 px `--agent-line` underline along the clip bottom plus a 10 px ʃ in the header for clips Claude created or changed. Toggle: View → «Показывать авторство Claude».

**Audio:** real RMS bars filling 80% of the lane height at 70% track color, with peaks at 100%. Light theme uses the darker track color, so waveforms never vanish.

**Motion clips:** bone hatch with a thumbnail sampled at 50% of the clip, so they are never empty.

**Text and captions:** a marigold stripe and the text excerpt in `--fg-1`. No white serif pill.

**Effects:** an `fx` glyph that lists effects on hover, replacing «fx1».

**Track header (148 px):**
- 2 px left color stripe, type glyph, name.
- Mute, solo and lock as 20 px icon toggles; a volume slider appears on hover.
- An «+ Дорожка» row at the end.
- A vertical scrollbar is always visible when tracks overflow; auto-fit (`Shift+Z`) fits all tracks.

**Ruler (28 px):** JetBrains Mono 11. The labels adapt to zoom (`0:05`, `0:10`, then `00:00:10:00` when zoomed to frames).

**Markers:**
- Note pins are 8 px vermilion drops.
- Claude "look" ticks are 2 px lilac lines that fade after 3 s.

**Playhead:** a 1 px `--fg-1` line with a **vertical lozenge cap** (9×14, the slit). The time label sits *above* the ruler and never over clip names.

**Snapping:** guide line in `--fg-1` at 60% plus a magnet pip.

**Ripple:** neighbours slide over 200 ms `--ease-out`.

**Timecode policy.** One formatter, two modes, never mixed inside one panel:

| Mode | Example | Used in |
|---|---|---|
| **Pro** | `00:00:12:08`, with the frame field `:08` in `--fg-3` | Transport, ruler (when zoomed), Inspector |
| **Human** | RU `1,6 с`, `0:18`, `1:02:05`; EN `1.6 s` | Notes, shots, Brain, Home |

Decimals follow the UI locale, consistently.

### 3.7 Viewer

**Header (28 px, fg-3):** format, resolution, fps, a safe-area toggle, a zoom menu (Вписать / 50% / 100%), and ⋯.

**Transport:** a glass HUD 44 px high, r pill, centered at the bottom of the stage area, always visible in Edit layouts.
- Order: |◁ ◁◁ ▷ ▷▷ ▷| · `--t-tc-l` timecode / duration · loop · volume.
- The play button morphs ▷ to ‖ over 140 ms.

**Notes on frame:** vermilion regions. Claude's replies on a note show a lilac thread line. Overlays live in an isolated stacking context, and while a sheet, palette or modal is open they dim to 30%.

**Empty state:** see §5.3. A drag-over animates a ghost frame: a dashed `--line-3` rectangle becomes a solid `--fg-2` rectangle with a scale of 1.02.

**InkLayer ("circle and say"):** hold Alt and drag to draw an ink loop. A floating ask box appears at the loop: «Что здесь сделать?» Claude receives the region.

### 3.8 Side island: Media, Create and Inspector

**Media** is a grid of 16:9 tiles:
- duration badge (glass, bottom-right);
- type glyph;
- a lilac ʃ dot if Claude generated it;
- a background-transcription slit along the bottom while transcribing.

There are filters (Все / Видео / Аудио / Фото / Сгенерировано) and a list view.

**Create** is the gallery that replaces the text-list Create menu:
- Top: a prompt field «Опишите — Claude сделает» (*Describe it and Claude makes it*).
- Left column of categories: Титры, Плашки, Данные, Переходы, Субтитры; then «Сгенерировать»: Изображение, Видео, Голос, Музыка, 3D.
- Right: a grid of 16:9 cards with 2 s looping previews (hover to play) and provider logos in the corner (60% monochrome).
- Every card offers «Вставить» (insert at the playhead) and «Спросить Claude» (make a variation).

**Inspector:**
- **Header:** type glyph, name, type chip (Видео / Фото / Моушн v1 / Текст / Аудио) and a ⋯ menu (Удалить, Удалить со сдвигом, Заменить, Показать в медиа).
- **Type-aware sections:**

| Clip type | Sections |
|---|---|
| Image | Кадр (transform), Наезд (Ken Burns with start and end rectangles drawn on the viewer), Цвет |
| Motion | Содержимое, Стиль, Тайминг. No Volume or Speed |
| Text | Шрифт, Стиль (presets row), Положение (9-grid plus drag on viewer), Появление / Исчезание |
| Video | Кадр, Цвет, Скорость, Звук |
| Audio | Громкость, Затухания, Голос (enhance), Ритм |

- **Number fields:** scrub by dragging the label; units inside the field (`130 %`, `0,6 с`); human labels from template metadata.
- **Generation history** («История генерации») sits at the bottom for generated media. Each version is a thumbnail with its prompt, «Вернуть» and «Ещё вариант».
- When a clip is selected, the Inspector takes the full side height and Media collapses to a 56 px strip.

### 3.9 Brain (Claude chat)

```
┌ Claude island ─────────────────────────────────────┐
│ ʃ Claude · Монтирует             [ План | Режиссура ] ⋯ │  ← status word changes
│ ───────────────────────────────────────────────── │
│ ┌ you (s2, r12) ───────────────────────────────┐  │
│ │ Убери паузы и сделай субтитры как у @канала │  │  14/22, scope chips inline
│ │ ▭ talk.mp4   ◎ Досье: @channel               │  │
│ └──────────────────────────────────────────────┘  │
│  ⟲ Точка возврата · 14:32 · перед 7 действиями  Вернуть │ ← hairline row, fg-3
│                                                    │
│  План                                               │ ← plan ledger (Plan mode: editable)
│  ●  Найти паузы длиннее 0,6 с                       │
│  ●  Вырезать 5 пауз                                 │
│  ◐  Сделать субтитры по слову ▸ стиль из досье      │ ← animated arc in --agent
│  ○  Проверить на кадрах                             │
│                                                    │
│  Вырезал 5 пауз — ролик стал короче на 4,2 с.        │ ← Claude text, no bubble, 14/22, md
│  ▸ Действия · 7   ✂✂✂✂✂ ▤ ▤            ↶ все        │ ← collapsed tool group
│  [▭ 0:03][▭ 0:09][▭ 0:14][▭ 0:22]  проверено ✓      │ ← filmstrip of looked-at frames
│                                                    │
│  ┌ Нужно одобрение ─────────────────────────────┐  │
│  │ ʃ Higgsfield · Видео 5 с · ≈ 90 кр. (≈ 4,5 $)│  │
│  │ «пролёт над ночным городом, неон»             │  │
│  │ [ Одобрить ]  Изменить   Отмена               │  │
│  └───────────────────────────────────────────────┘  │
│  Длительность?  [ 30 с ] 45 с  60 с                  │ ← question chips, default preselected
│  Проверено: склейки, субтитры · Предположил: язык ru │ ← result footer, fg-3
│ ─────────────────────────────────────────────────  │
│ ┌ composer (s2, r12) ──────────────────────────┐   │
│ │ @ talk.mp4 (выделено) ✕                       │   │ ← scope chips from selection
│ │ Скажите, что поменять в выделенном клипе…     │   │
│ │ +  /  @                 (mic)   [ Отправить ⏎ ]│   │
│ └───────────────────────────────────────────────┘   │
└────────────────────────────────────────────────────┘
```

**Modes:**
- **План** (*Plan*): Claude describes the change and the timeline is untouched. The plan is editable: drag to reorder, ✕ to delete, «+ шаг» to add. Then «Выполнить план».
- **Режиссура** (*Direct*): Claude edits.

The toggle appears in the header and again in the composer footer.

**Status words:** Готов · Думает · Монтирует · Смотрит · Слушает · Ждёт вас · Пауза · Нет связи. «Ждёт вас» turns the toolbar pill amber (`--warn`) and plays the optional chime.

**Thinking:** one line, «Думает: ищу паузы длиннее 0,6 с», with an agent-tinted shimmer sweeping the text every 1.6 s.

**Tool group:**
- Collapsed: a row of action glyphs plus a count.
- Expanded rows show human text («Разрезал talk.mp4 на 0:12», never IDs), a time chip and a per-row ↶.
- Hovering a row outlines its target in the timeline. Clicking seeks there.
- A failed row shows a `--danger` glyph, «Не вышло: …» and «Повторить».

**Checkpoint:**
- A row is written before every batch of edits.
- «Вернуть» restores it and confirms with a toast that has undo.
- Checkpoints persist in the project file (better than Descript's session-only checkpoints).

**Approval gate:**
- Any paid or long head action needs approval.
- Reads (look, transcribe) run silently. Timeline edits in Direct mode run freely. Destructive actions (deleting media, overwriting an export) always ask.
- An optional cost cap lives in Settings → Claude.

**Media-first replies:**
- Generated assets appear as cards with «На таймлайн», «Ещё 3 варианта» and «В медиа».
- Assets drag both ways between chat, bin and timeline.
- Frames Claude checked appear as a filmstrip (3–6 frames, 56 px high, timecodes). That is the proof.

**Composer:**
- Grows from 1 to 8 lines.
- `/` opens skills, including «Сохранить разговор как навык».
- `@` attaches clips, shots, notes, a timestamp («@0:12») or a Dossier.
- Files can be dropped onto it.
- The mic is push-to-talk with a live waveform.
- Enter sends. Esc stops Claude, unless the focus is in a field with text.
- The send button morphs to ■ (Stop) while Claude runs.

**Markdown:**
- h3 at 15/20 weight 600; lists with 6 px dots; inline code in mono 12 on `--s3` r4; tables with hairline rows; links underlined in `--fg-2`.
- Claude's text is never lilac. Lilac is for action, not speech.

**Feedback:** 👍/👎 equivalents as icons on hover of each reply, with an optional note.

**Empty state:** see §5.3.

### 3.10 Board (Доска)

```
┌ Доска ─────────────────────────────── [Собрать на таймлайне] ⋯ ┐
│ Бриф                                                    Изменить │
│ 30-секундное интро про нейросети для нашего канала.             │ 14/22
│ Тон: дерзко, быстро. Финал — подписка.                          │
│ ─────────────────────────────────────────────────────────────── │
│ Кадры · 6 · 0:30                 [ ▦ сетка | ▭▭▭ лента ]          │
│ ┌──────────┐ ┌──────────┐ ┌──────────┐                           │
│ │ thumb    │ │ cocoon ◐ │ │ ghost    │   cocoon = generating     │
│ │ 1 Хук    │ │ 2 Город  │ │ 3 Факт   │                           │
│ │ 3 с  ● Готов ʃMOTION │ 5 с  ◐ Higgsfield │ 4 с ○ План        │
│ └──────────┘ └──────────┘ └──────────┘                           │
│ ─────────────────────────────────────────────────────────────── │
│ Референсы                                    + Ссылка  + Файл     │
│ [▶ YouTube thumb, title, 9:30]  [◎ Досье стиля @channel]          │
│ роли: (стиль) (ритм) (бренд)  ← toggle chips                      │
│ ─────────────────────────────────────────────────────────────── │
│ Заметки · 3 открыто                          Открытые ▾          │
│ ● 0:12  «Крупнее и лиловым»   ʃ Сделал — посмотрите ✓ Закрыть     │
└──────────────────────────────────────────────────────────────────┘
```

- **Shot cards** are read-only by default. Clicking one opens an inline editor with kind, duration, head, prompt, camera and size fields (Kling-style per-shot camera).
- **Status pills** are 20 px with a common recipe:
  - Plan: `--fg-3` outline
  - Ready: `--fg-1` outline
  - Generating: `--agent-soft` fill with a slit animation
  - On timeline: `--agent` outline
  - Approved: `--ok` fill tint
- **Reference cards** use oEmbed title and thumbnail. They never show a raw URL.
- **Board actions** in the ⋯ menu: «Описать как промпт», «Объединить выбранные», «Расставить», «Презентация». Presentation is a full-window carousel of shots with a mild 8° rotateY coverflow, for showing clients.
- In the Create layout, the shots become a horizontal filmstrip above the timeline.

### 3.11 Transcript (Текст)

- Inter 14/24 text with speaker labels.
- The current word gets a 2 px `--fg-1` underline that follows the playhead.
- Filler words get a dotted `--fg-3` underline plus «Убрать все (12)».
- Selecting text shows a floating glass bar: «Вырезать», «Субтитры», «Спросить Claude».
- Music-only media shows «Найти текст песни» instead of «Расшифровать».
- The local-model line moves to Settings.

### 3.12 Heads (Головы)

```
┌ Головы ──────────────────────────────────────────────────────────┐
│        ʃ ── ʃ ── (◉) ── ʃ ── ʃ        ← the crown: 120px SVG arc,  │
│     Монтаж Моушн  ГЛАЗ  Слух  +3       lit = connected, dim = off, │
│                                         2–4px pointer parallax     │
│ Встроенные                                                        │
│ [▭ Монтаж ● ] [◇ Моушн ● ] [◎ Зрение ● ] [♪ Слух ● ]               │
│ Изображение                                                       │
│ ┌ GPT Image ───────────── ● Подключено ┐ ┌ Higgsfield ── ○ Не подключено ┐ │
│ │ быстро ●●○  качество ●●●  ≈ бесплатно │ │ кино-камера, движение          │ │
│ │ Попробовать: «ключевой кадр для интро» │ │ [ Подключить ]  Как это работает │ │
│ └───────────────────────────────────────┘ └────────────────────────────────┘ │
│ Видео · Голос · Музыка · 3D · Исследование  (same tiles)          │
│ ▸ Другие инструменты (3)   ← Supabase, Vercel, Context7, collapsed │
└──────────────────────────────────────────────────────────────────┘
```

- Tiles are grouped by output, not by provider.
- Each tile shows status (● Подключено / ◐ Нужен вход / ○ Не подключено), meters (speed, quality, cost) and one «Попробовать» prompt, which sends to the Brain.
- The `how` LLM text is never shown.
- «Подключить» opens a short guide sheet.
- A head with a running job shows a strand-slit progress on its tile and in the crown.

### 3.13 Command palette (Ctrl+K)

- 640 px wide, glass, r 16. Opens with `--spring-pop` over 200 ms (scale .96→1, 8 px rise).
- A 48 px search field with 20 px leading icons.
- Sections: Действия, Проекты, Медиа, Настройки. The last row is always «Спросить Claude: “…”» (Ctrl+Enter).
- **Footer action bar** (Raycast): the selected item on the left; context actions with **shortcut badges** on the right (6×2 padding, r4, `--s3`).
- Enter runs the item, Esc goes back one level, and destructive items are listed last.

### 3.14 Export (Ctrl+E)

```
┌ Экспорт ──────────────────────────────────────────────────────── ✕ ┐
│ Куда                                         │ Итог                  │
│ ┌──────────┐┌──────────┐┌──────────┐          │ ┌ cover frame ──────┐ │
│ │▭ YouTube ││▯ Shorts/ ││✈ Telegram│          │ │                   │ │
│ │  16:9    ││  Reels   ││  ≤ 2 ГБ  │          │ └───────────────────┘ │
│ └──────────┘└──────────┘└──────────┘          │ обложка ─────●───── │
│ ┌──────────┐┌──────────┐┌──────────┐          │ 1920×1080 · 25 к/с    │
│ │◆ Мастер- ││♪ Только  ││▣ Кадр PNG│          │ ≈ 24 МБ · ≈ 40 с      │
│ │  копия   ││  звук    ││          │          │ Весь ролик ▾          │
│ └──────────┘└──────────┘└──────────┘          │ Папка: …/exports/  ✎  │
│ ▸ Дополнительно (кодек, битрейт, GPU)         │ [   Экспортировать ⏎ ]│
└───────────────────────────────────────────────┴───────────────────────┘
```

- The default path is `<project>/exports/<name>.mp4`, so export takes one click.
- Range options: Весь ролик / Вход–выход / Выделение.
- **Progress:** the sheet collapses into a toolbar pip. A strand of light fills a mini-map of the timeline, and a percentage shows.
- **Done:** a toast «Готово · 24 МБ» with «Показать в папке», «Открыть» and «Отправить в Telegram». The last opens Telegram's share flow, and the user sends it.
- Codec names appear only under Дополнительно (*Advanced*).

### 3.15 Settings

App Preferences open with Ctrl+, or the gear in the Home rail and the project menu. Project settings are separate: name, format, fps, brand.

```
┌ Настройки ───────────────────────────────────────────────────────┐
│ Основное      │ Вид                                                │
│ Вид        ●  │ Тема        [ Тёмная | Светлая | Как в системе ]  │
│ Claude        │ Контраст    [ Обычный | Высокий | Фокус на кадре ] │
│ Головы        │ Плотность   [ S | M | L ]                          │
│ Расшифровка   │ Свет в зале при воспроизведении   [● Приглушать]   │
│ Клавиши       │ Свечение кадра                    [●]              │
│ Хранилище     │ Цвета дорожек                     [●]              │
│ Подписка      │ Меньше движения                   [ ] (системное: нет) │
│ О программе   │                                                    │
└──────────────────────────────────────────────────────────────────┘
```

**Sections:**
- **Основное**: language RU/EN; startup (Главная / Последний проект).
- **Claude**:
  - Presence: Змея / Курсор / Только подсветка / Выкл.
  - Speed: Спокойно / Быстро / Мгновенно.
  - «Следить за Claude».
  - Sounds.
  - Permissions: a cost cap, plus «всегда спрашивать перед платными головами».
  - «Инструкции студии»: a persistent style memory, edited as text.
  - Connection details (port and client status) live here, not in the footer.
- **Расшифровка**: default language, Uzbek model, filler words as removable chips.
- **Клавиши**: a searchable list with rebinding.
- **Хранилище**: cache size with «Очистить кэш превью».
- **Подписка**: see §3.16.

### 3.16 Activation and subscription

```
┌──────────────────────────────────────────────────────────────────┐
│                         ʃ                                         │
│              Активируйте Gargona            Unbounded 28          │
│   Подписка оформляется на сайте или в нашем Telegram-канале.      │
│                                                                    │
│   ┌ Через Telegram ─────────────────┐  ┌ Код устройства ─────────┐ │
│   │ [ Открыть бота ]                │  │   GRG-7K4P-Q9           │ │ ← mono 28
│   │ Бот привяжет это устройство     │  │   [ QR ]                │ │
│   │ к вашему Telegram-аккаунту.     │  │ Введите код на сайте    │ │
│   └─────────────────────────────────┘  │ в разделе «Устройства». │ │
│                                         └─────────────────────────┘ │
│   ◐ Ждём подтверждения…  (slit loader)        Ввести ключ          │
│   Нет подписки? 7 дней бесплатно → сайт                            │
└──────────────────────────────────────────────────────────────────┘
```

**States** (also shown as the Home plan chip and in Settings → Подписка):

| State | RU copy | Behavior |
|---|---|---|
| Trial | «Пробный период · осталось 5 дн.» | Full access |
| Pro | «Pro · продление 12 нояб.» | «Управлять» opens the provider page in the browser |
| Expiring (≤3 d) | «Подписка заканчивается через 2 дня» | Amber ring, one quiet banner on Home |
| Expired | «Подписка закончилась» | **Projects stay openable, editable by hand and exportable.** Claude actions and paid heads are disabled, with an inline «Продлить» button. Creators are never locked out of their own work |
| Offline grace | «Нет связи · лицензия действует до 18 окт.» | Signed token checked offline |

- **Success:** the member card animates in with a strand trace around the border (600 ms), then «Готово».
- The app never shows payment fields. Payment always happens on the provider or site side.

---

## 4. Agent presence: the Strand

### 4.1 Choice and settings

**Default: the Snake ("Strand").** The alternatives live in Settings → Claude → «Присутствие»:
- **Змея** (*Snake*, default): the full spec below.
- **Курсор** (*Cursor*): a 14 px arrow in `--agent-core` with a «Claude» name tag. Same choreography with no body, a 120 ms trail and a click ripple for actions.
- **Только подсветка** (*Highlight only*): no traveller. Targets get the afterglow and a bubble beside them.
- **Выкл** (*Off*): the feed only.

No cartoon "Claude character". Anthropic's marks are not ours to animate, and a mascot would fight the footage. The Strand is abstract and brand-owned.

### 4.2 Anatomy

| Part | Spec |
|---|---|
| Body | 28 points, follow-the-leader with a distance constraint. Spacing 4 px while travelling (112 px long); lerps to 2 px at rest (56 px, coiled). Tapered stroke: 5 px at the head to 0.75 px at the tail |
| Color | Gradient from `--agent-core` at the head to `--agent` at 60% to transparent at the tail. Dark theme adds a glow pass: the same path at 3× width, alpha 0.18, `globalCompositeOperation:'lighter'`. Light theme has no additive glow, just a 1.5× width pass at alpha 0.12 `source-over` |
| Head | Almond 10×7 in `--agent-core`, with a vertical slit pupil of 1.5×4 in `--void`. It rotates toward the next target, and the pupil leads the motion by 2 px |
| Light trail | Ring buffer of head positions over the last 600 ms, drawn as a 1 px line with alpha from 0.5 to 0 by age. It shows where it came from |
| Nest | Its home is the Brain island header beside «Claude». At rest it is the static SVG mark, breathing (scale 1↔1.03, 3.2 s, CSS only), so the canvas loop is stopped |
| Bubble | Glass chip, 24 px high, r pill, Inter 12/16 weight 500 `--fg-1`, max 52 characters. Offset +14/−18 px from the head and flipped near edges. Spring-pops in over 200 ms and hides 1.6 s after the action |

### 4.3 Movement

- **Path.** A cubic Bézier from head P0 to the anchor P3, with D = P3 − P0 and N = the unit normal.
  - P1 = P0 + 0.30·D + N·b and P2 = P0 + 0.70·D − 0.6·N·b, where b = clamp(0.22·|D|, 16, 120) × side.
  - `side` alternates ±1 per trip, which gives the S-curve slither.
  - A lateral sway of sin(8π·t)·4 px·(1−t) is added to the head only.
- **Duration** = clamp(160 + 0.32·|D|, 200, 680) ms × the speed factor (Спокойно ×1, Быстро ×0.5, Мгновенно = no travel). Easing is `--ease-coil`.
- **Body.** Each frame, every segment is pulled toward its predecessor to keep the spacing. The serpentine follow emerges on its own.
- **Backlog.**

| Queued actions | Behavior |
|---|---|
| > 3 | Speed ×0.5 and no sway |
| > 8 | **Blink mode**: fade out for 100 ms, reappear at the target, and batch-highlight all targets with afterglow at once |

- **Anchors** are resolved from *model geometry*, not DOM reads per frame:
  - Clip rect: `start`, `duration`, the track index and the timeline's zoom and scroll transform. This also works for removed clips by using `target.from`.
  - Media tile, shot card, note pin and tab label: a rect cached via ResizeObserver on action start.
  - Viewer: the island rect.
- **Offscreen targets.** If the timeline is scrolled away, the Strand stops at the island edge and shows an edge chip «→ 0:42». It does not scroll your timeline unless **«Следить за Claude»** is on.
- **Hidden tabs.** If the target is in a hidden tab (say Board while the Brain is open), the Strand goes to the tab label. The tab gets a lilac dot and the bubble reads «На доске: добавил кадр 4».

### 4.4 Action choreography

The engine applies commands immediately; the layer *stages the reveal*. For Claude-sourced `add` and `move`, the timeline marks the clip `data-arriving` (opacity 0, or a ghost at the old position) until the layer dispatches `agent:reveal(clipId)`. There is a **hard 900 ms safety timeout**, and the reveal is instant if the user touches that clip. In Мгновенно mode nothing is staged.

| Action (`act`) | Choreography | Duration after arrival |
|---|---|---|
| **move** (grab and drag) | The head arrives at the clip's top-left grip and **bites**: head scale 1→0.85→1, 120 ms. A ghost of the clip (1 px `--agent-line` outline, 12% agent fill, lifted −2 px with e2) travels with the head along a second Bézier to the destination. On drop the ghost dissolves into the real clip, which gets a 1.2 s afterglow (`--e-agent` fading out) | 120 + travel + 160 |
| **trim** | The head rides the edge handle from the old to the new edge; the handle glows | 220 |
| **split** (the scissors moment) | The head hovers 10 px above the cut x. A 1 px light line draws top to bottom through the clip in 140 ms. Two blade strokes (a V, 6 px) close on the line with a **snip**. The halves separate by 4 px (transform) and spring back in 220 ms. Six 1.5 px sparks fly 8 px and fade over 300 ms. Optional "tick" sound | 360 |
| **remove** | The head flicks its tail. The ghost (rect from `from`) collapses vertically to a 1 px line and fades over 200 ms. The real ripple animation of the neighbours plays | 260 |
| **add / text / motion** (create) | The head *traces* the new clip's outline: dashoffset around the rect over 260 ms. Then the fill **inks in** from left to right (`clip-path: inset(0 100% 0 0)` → 0) over 220 ms. A ʃ signature tick lands last | 500 |
| **effect / color** | The head circles the clip once (r 12 px orbit, 300 ms) and leaves a brief agent-tinted shimmer across the thumbnail | 300 |
| **generate** (head job, long) | A **second strand forks** from the main one (thinner, 3 px head) with the head's glyph at its tip. It goes to the **cocoon**: a placeholder card or clip with a diagonal shimmer and a slit progress. The fork stays coiled around the cocoon at 30% opacity, and the main Strand is free to keep working. **At most 3 strands.** On completion the cocoon cracks (a clip-path wipe) and the asset inks in | Async |
| **look** (the eye moment) | The head moves over the viewer, centered at the top edge. The pupil **dilates** (slit 1.5→6 px, 160 ms) and a 1 px scan line sweeps left to right over the frame (300 ms per sampled frame). Lilac ticks appear on the ruler at each sampled time. The frames then fly as tiny thumbnails (scale 0.1, 280 ms) into the Brain filmstrip | 300 × n (max 6) |
| **listen** (transcribe) | The head sits on the media tile and three concentric ripples (r 8→28) pulse, 900 ms period, until done | Async |
| **note** (resolve or reply) | The head goes to the vermilion pin. A lilac thread line draws from the pin to the reply, the pin turns into a check in `--ok` and fades | 400 |
| **board** | Same as add, on the shot card | 400 |
| **research** (YouTube or Telegram) | The head sits on the watching card in the Brain, its pupil tracking left and right across the video thumbnail as it "reads" | Async |
| **export** | The head coils around the toolbar export pip until done, then returns | Async |

**Bubble copy** comes from the humanized `label` (§4.6). Examples:
- «Режу на паузе · 0:12»
- «Ставлю титр»
- «Смотрю 4 кадра»
- «Беру ритм из досье»
- «Генерирую в Higgsfield»

### 4.5 Idle, thinking and away

- **Idle:** coiled in the nest. The canvas is stopped and the breathing SVG takes over.
- **Thinking:** text streaming but no tool call. The nest mark's pupil drifts left and right slowly, and the toolbar pill reads «Думает».
- **Waiting for you:** the head lifts out of the nest, leaning toward the composer, and pulses once every 4 s. The toolbar pill turns amber.
- **Sleep:** after 60 s idle, the nest dims to 40% opacity.
- **Easter egg:** clicking the nest 7 times fans **all strands** out as a crown for 1 s, then they coil back.

### 4.6 Never block the user

- The canvas has `pointer-events:none`, sits at `--z-agent`, and stays below popovers and modals.
- **Proximity yield.** If the user's pointer comes within 48 px of the head, the Strand slides 24 px away and drops to 50% opacity.
- **No competing for the pointer.** While the user has a pointer down (dragging or trimming), queued animations skip travel and show only the end-state afterglow.
- **Agent bar.** A glass pill centered at the top of the viewer island, visible only while Claude acts:
  `ʃ Claude монтирует · шаг 3 из 7 — Режу паузы   [Пауза  Esc] [Взять управление] [Следить]`
  - **Пауза** interrupts `brain.ts`. The remaining plan shows in the Brain as an editable diff: «Осталось 4 шага · Продолжить / Изменить / Отменить».
  - **Взять управление** (*Take control*) pauses Claude and sends the Strand back to the nest.
  - **Следить** (*Follow*) draws a 1 px lilac border around the whole window (Figma follow). The timeline auto-scrolls and zooms to targets, and the viewer seeks to the action time when paused.
- Esc pauses Claude when no text field has focus and no dialog is open.

### 4.7 Data contract (engine and bridge, proposed)

```ts
interface ActivityEntry {            // existing fields kept
  act?: 'move'|'trim'|'split'|'add'|'remove'|'effect'|'text'|'motion'|'look'|'listen'
      |'generate'|'export'|'note'|'board'|'research'|'other';
  phase?: 'start'|'progress'|'end';  // long ops emit start/progress/end
  target?: { clipId?: string; trackId?: string; mediaId?: string; shotId?: string; noteId?: string;
             time?: number; times?: number[];                       // look/split
             from?: { start: number; duration: number; trackId: string } };  // move/remove
  label?: { ru: string; en: string }; // ≤52 chars, no IDs ("Разрезал talk.mp4 на 0:12")
  head?: string;                      // 'higgsfield' etc. for forked strands
}
```

**Renderer:** `useAgentChoreographer()` subscribes to `source==='claude'` entries.

```
queue → resolve anchor (geometry) → travel → perform(act) → bubble → reveal → afterglow
empty for 900ms → return to nest → settle → stop rAF
```

### 4.8 Performance budget

- **One canvas for the whole window** (`position:fixed; inset:0`), DPR-aware with the DPR capped at 2.
- **Dirty-rect clearing.** Only the bounding box of the previous and current strands, trails and glow (+24 px) is cleared. The full-window canvas is never cleared.
- **Per frame:** ≤ 2 path passes per strand (glow and core), ≤ 3 strands, ≤ 90 segments in total. No `shadowBlur`: the glow is the wide low-alpha pass.
- **Target:** main-thread draw p95 ≤ 1.5 ms at 60 fps on integrated GPUs. If it measures over 4 ms for 30 frames, auto-degrade: drop the glow pass, then the trail.
- **Layout:** `getBoundingClientRect` is called only at action start and on resize or scroll (ResizeObserver plus scroll listeners update cached transforms). Never per frame.
- Ghosts and reveals are DOM elements animated only via `transform`, `opacity` and `clip-path`.
- **rAF runs only while moving.** With the window hidden or blurred, travel is skipped and only state highlights apply.
- Optional later step: move drawing to an OffscreenCanvas in a worker. The API is already isolated for it.

### 4.9 Reduced motion

Triggered by `prefers-reduced-motion` or «Меньше движения»:
- No travel, sway, sparks or ghost flight.
- The target gets an instant `--e-agent` ring for 2 s, plus the bubble placed at the target.
- Split shows a static 1 px lilac line on the cut that fades over 1 s.
- The look moment becomes lilac ruler ticks plus the filmstrip in the Brain.
- The ambient glow is static, sampled on pause only.
- Lights-down becomes an instant dim with no fade.

---

## 5. Micro-interactions, language and copy

### 5.1 Language policy

- **Bilingual RU and EN**, default RU, switchable live in Settings → Основное and at onboarding step 1. Uzbek (Latin) is planned as a third locale.
- All strings live in `i18n/{ru,en}.json` with keys like `brain.status.editing`.
- Layouts budget **+30% length** for RU. Buttons never truncate; they wrap to icon-only only in rails.
- **Tone:** direct, collegial, informal «вы» in lowercase, verbs first. Claude speaks in first person past tense for actions («Вырезал», «Поставил»).
- One unit and number style per locale:
  - RU: `1,6 с`, `24 МБ`, `12 нояб.`
  - EN: `1.6 s`, `24 MB`, `Nov 12`
  - Timecodes are always colon-separated.

### 5.2 Micro-interactions

| # | Trigger | Response | Timing |
|---|---|---|---|
| 1 | Button press | scale .97, return | 80 ms / `--ease-out` |
| 2 | Hover on island row | `--s3` background | 140 ms |
| 3 | Segmented switch | Pill indicator slides (FLIP) | 200 ms |
| 4 | Island collapse or expand | Grid template animates; content fades at 60% of the time | 320 ms |
| 5 | Workspace switch | Grid morph + 4 px content crossfade | 560 ms |
| 6 | Modal open | Background islands scale .985 + brightness .7; sheet rises 12 px | 320 ms |
| 7 | Ctrl+K open | `--spring-pop` scale .96→1, 8 px rise | 200 ms |
| 8 | HUD toast | Rises 8 px with spring; auto-hides after 1.6 s; teaches the shortcut («Ещё быстрее: S») | 200 / 140 |
| 9 | Undo (Ctrl+Z) | Toast «Отменено: Разрез» with ↷; the affected clip flashes `--fg-1` outline | 300 |
| 10 | Clip drag | Lifts 2 px with e2; others dim to .8; snap pip pops on magnet | live |
| 11 | Snap | Guide line fades in; a 1-frame "click" haptic of the clip (2 px overshoot) | 120 |
| 12 | Split by user (S) | Same light line as Claude's, but in `--fg-1`, with no sparks | 140 |
| 13 | Ripple delete | Neighbours slide | 200 |
| 14 | Playback start | ▷→‖ morph; lights-down arms after 1.2 s idle | 140 / 560 |
| 15 | Scrub on ruler | Playhead follows 1:1; the timecode label pops above the ruler | live |
| 16 | Drop files on window | Ghost frame in the viewer brightens; island outline turns `--fg-2`; «Отпустите, чтобы добавить» | 140 |
| 17 | Import progress | Each tile shows a bottom slit filling; transcription chains as a second slit | async |
| 18 | Note create (N) | Cursor becomes a crosshair; region draws with a vermilion 1.5 px stroke; input pops at the corner | 200 |
| 19 | Note resolve by Claude | Lilac thread draws pin → reply; pin turns into a check | 400 |
| 20 | Claude starts acting | Nest mark turns lilac; driving ring fades in on the island; agent bar slides down 8 px | 200 |
| 21 | Claude finishes | Agent bar collapses into a toast «Готово · 7 действий · Вернуть»; nest settles | 300 |
| 22 | Approval card | Spring-pop; «Одобрить» shows the cost; Enter confirms when focused | 200 |
| 23 | Checkpoint revert | The timeline crossfades between states (snapshot of clips → new) | 320 |
| 24 | Home → project | View Transition: the poster morphs into the viewer; the rest recedes (scale .96, blur 8, fade) | 560 |
| 25 | Project → Home (Ctrl+Shift+H) | Reverse of #24 | 420 |
| 26 | Template hover | Preview starts after a 150 ms hover-intent delay; stops on leave | — |
| 27 | Recent-card hover scrub | Frame index follows pointer X | live |
| 28 | Mic push-to-talk | Composer border becomes `--fg-2`; live waveform; release sends to the field, not auto-submit | live |
| 29 | Plan step progress | ○→◐ (arc spins 1.2 s/turn)→● with a 120 ms scale pop | — |
| 30 | Copy timecode (click on transport) | «Скопировано» micro-toast at the pointer | 1.2 s |
| 31 | Settings toggle | Knob slides; theme changes crossfade the whole window through a View Transition | 200 / 320 |
| 32 | Error | Inline `--danger` glyph + text; island shakes 4 px only for blocking errors | 240 |

### 5.3 Empty states (RU / EN)

| Surface | RU | EN | Action(s) |
|---|---|---|---|
| Home, no projects | **Первый проект — за минуту.** Начните с идеи, с видео или с примера. | **Your first project takes a minute.** Start from an idea, footage or a sample. | Открыть пример · Импортировать видео |
| Viewer, empty project | **Кадр пока пустой.** Перетащите видео сюда или попросите Claude собрать черновик. | **Nothing on screen yet.** Drop footage here or ask Claude for a first cut. | Три карточки: Импорт · Из идеи · Шаблон |
| Media, empty | Здесь будут ваши исходники и всё, что сделают головы. | Your footage and everything the heads make will live here. | Импортировать · Пакет примеров |
| Timeline, empty | Перетащите клип на дорожку — или нажмите «Собрать» на доске. | Drag a clip onto a track, or press Assemble on the Board. | — |
| Inspector, nothing selected | **Ничего не выбрано.** Выделите клип — тут появятся его настройки. Подсказка: S — разрезать, Ctrl+Enter — спросить Claude. | **Nothing selected.** Select a clip to see its settings. Tip: S splits, Ctrl+Enter asks Claude. | — |
| Brain, connected, no messages | **О чём снимаем?** Опишите ролик — я предложу план, соберу черновик и покажу кадры. | **What are we making?** Describe the video: I'll propose a plan, build a draft and show you frames. | Chips: «Собери черновик из медиа» · «Убери паузы и паразиты» · «Субтитры как у канала…» · «Подбери музыку под ритм» |
| Brain, Claude not found | **Claude не подключён.** Gargona работает через Claude Code на этом компьютере. | **Claude isn't connected.** Gargona works through Claude Code on this computer. | Как подключить · Проверить снова |
| Board, no brief | Опишите идею в двух фразах — Claude разложит её на кадры. | Describe the idea in two sentences, and Claude will break it into shots. | Написать бриф · Из референса |
| Shots, empty | Кадров пока нет. | No shots yet. | Разложить бриф на кадры |
| References, empty | Добавьте ролик или канал — Claude изучит стиль, а не скопирует его. | Add a video or channel: Claude learns the style, it doesn't copy it. | + Ссылка · + Файл |
| Notes, empty | Заметок нет. Нажмите N, чтобы обвести место на кадре. | No notes. Press N to circle a spot on the frame. | — |
| Transcript, none | Расшифровка появится после импорта речи. | A transcript appears after you import speech. | Расшифровать |
| Heads, none external | Встроенные головы готовы. Подключите генерацию изображений, видео или голоса. | Built-in heads are ready. Connect image, video or voice generation. | Подключить голову |
| Search, no results | Ничего не нашлось по «…». Создать проект с таким названием? | Nothing matches "…". Create a project with this name? | Создать |
| Export, nothing to export | На таймлайне пусто — экспортировать нечего. | The timeline is empty, so there's nothing to export. | — |
| Subscription expired | **Подписка закончилась.** Проекты открываются и экспортируются, а Claude и головы ждут продления. | **Your subscription ended.** Projects still open and export; Claude and heads are paused until you renew. | Продлить · Ввести ключ |

---

## 6. Website (sells the Gargona subscription)

### 6.1 Direction

The site is **the same screening room**. It shares `tokens.css`, the islands on a void, Unbounded and Inter, and the Strand. The research's case for a light editorial site is noted: competitors are dark. In GAZE the differentiation is **the moving Strand and the wide Cyrillic display face**, not the background color.
- The site is dark everywhere except the legal pages (оферта, политика ПДн), which use the light "paper" theme for long reading.
- **Performance:** no WebGL. The hero is a pre-rendered video, edited in Gargona (AV1 + H.264 fallback, poster, ≤3.5 MB, 12 s loop), with HTML overlays. Fonts are self-hosted with cyrillic and latin subsets.
- **Motion:** one choreographed load moment and one scroll-pinned sequence. Everything else is static. GSAP is acceptable on the site.

### 6.2 Hero

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ʃ gargona                     Возможности  Головы  Цены  FAQ   [Войти] [7 дней бесплатно] │
│                                                                              │
│  Claude монтирует.              ┌ app window (video, r14, e3) ─────────────┐ │
│  Вы — режиссёр.                 │  ~~~ʃ strand bites a clip, snips, inks   │ │
│  ← Unbounded 300, clamp 36–88   │  a title; a red note "крупнее" resolves  │ │
│                                 │  HTML bubbles synced: «Режу на паузе»    │ │
│  Gargona — видеостудия с Claude │  ambient glow spills into the page       │ │
│  внутри: идея, раскадровка,     └──────────────────────────────────────────┘ │
│  монтаж, моушн, звук и экспорт                                               │
│  в одном окне. Учится у ваших                                                │
│  референсов — и делает по-своему.                                            │
│                                                                              │
│  [ 7 дней бесплатно ]  [ Скачать для Windows — v1.0, 140 МБ ]                 │
│  Работает через ваш Claude Code. Windows 10 и 11.                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Load moment (one only):**
1. A strand of light enters from the left edge.
2. It writes an underline beneath «Вы — режиссёр.»
3. It travels into the app window, where the video takes over.

The whole moment is 1.4 s. Reduced motion shows a static poster.

### 6.3 Sections

1. **Hero** (above).
2. **«Смотрите на руки»** (*Watch the hands*): a scroll-pinned sequence, the only scroll animation. Four beats, with the Strand moving between pinned frames of the app:
   1. Бриф (*brief*)
   2. Раскадровка (*storyboard*)
   3. Сборка (*assembly*)
   4. Правки по заметкам (*fixes from notes*)

   Each beat has one sentence of copy.
3. **«Много голов. Один взгляд.»** The crown visual from §3.12, at site scale.
   - Built-in heads: Монтаж, Моушн, Слух, Зрение.
   - Connected heads: Higgsfield, ElevenLabs, GPT Image, Tripo, Blender. These are named in text, with logos only per each brand's guidelines.
   - Hovering a head plays a 3 s clip of its output.
4. **«Учится у референсов, а не копирует»**: an animated Style Dossier card (§3.4) built from a real channel, by permission, ideally the owner's own.
5. **«Сделано в Gargona»**: a vertical carousel of Shorts from the owner's channel, each badged «Сделано в Gargona» with render time.
6. **«Честно о конкурентах»**: a comparison table with CapCut, Descript, Higgsfield, Runway and Premiere, using words, not checkmarks («Есть», «Частично», «Нет»), sourced from `docs/CONCEPT.md`.
7. **Цены** (*Pricing*), §6.4.
8. **FAQ:**
   - Нужна ли своя подписка Claude?
   - Только Windows?
   - Как отменить?
   - Возвраты.
   - Оплата из Узбекистана.
   - Что будет с проектами, если подписка закончится? Answer: they stay yours, and export keeps working.
9. **Footer:** «Наш Telegram-канал», оферта, политика ПДн, контакты, «© 2026 ARTIFICIUM».

### 6.4 Pricing

```
            [ Месяц | Год −33% ]                     [ ₽ | сўм | $ ]
┌ Пробный ─────────┐ ┌ Pro ───────────────── ʃ ┐ ┌ Pro на год ──────────┐
│ 0 ₽ · 7 дней     │ │ 1 290 ₽ / мес           │ │ 10 290 ₽ / год        │
│ Всё из Pro,      │ │ Claude-монтаж, моушн,   │ │ ≈ 858 ₽ / мес          │
│ без карты        │ │ головы, досье стиля,    │ │ Экономия 5 190 ₽       │
│                  │ │ 2 устройства            │ │ 3 устройства           │
│ [ Начать ]       │ │ [ Оформить в Telegram ] │ │ [ Оформить ]           │
└──────────────────┘ └─────────────────────────┘ └────────────────────────┘
   Оплата: карта РФ, СБП, Telegram Stars, крипто, PayPal  (icon row)
   Нужен свой Claude Code (подписка Claude Pro или Max).
```

- **Prices are a hypothesis** for the owner to validate. The UZS and $ figures are placeholders, rounded to friendly numbers from the live rate.
- **Recommended card** (Pro): `--agent-core` 1 px border. On hover, a strand traces the border once (900 ms). This is the only animated card.
- **Feature table** below the cards uses the words «Включено / Не включено» and carries JSON-LD (`SoftwareApplication`, `FAQPage`).
- **Mobile:** the cards stack, with Pro first.

### 6.5 Account dashboard («Кабинет»)

```
┌ ʃ Кабинет ────────────────────────────────────────────────────────────────┐
│ ⌂ Обзор      │ ┌ Pro ─────────────────────── ◔ 23 дня ┐ ┌ Скачать ───────┐ │
│ ▭ Устройства │ │ Продление 12 нояб. · Tribute          │ │ Gargona 1.0.3  │ │
│ ₽ Платежи    │ │ [ Управлять подпиской ]  [ Открыть в Gargona ] │ Windows · 140 МБ│ │
│ ↓ Загрузки   │ └───────────────────────────────────────┘ │ Что нового →   │ │
│ ⌗ Ключи      │ Устройства · 2 из 3                       └────────────────┘ │
│ ◎ Профиль    │ ▭ DESKTOP-ST3  · активно сегодня          [ Отвязать ]       │
│              │ ▭ Ноутбук       · 4 дня назад              [ Отвязать ]       │
│              │ [ + Привязать по коду ]                                     │
│              │ Платежи                                                      │
│              │ 12 окт · Pro месяц · 1 290 ₽ · Карта · Чек ↓                 │
└──────────────┴──────────────────────────────────────────────────────────────┘
```

- Same islands, rail and tokens as the app, so buying feels like walking into the product.
- «Открыть в Gargona» uses the `gargona://` deep link.
- Device binding mirrors §3.16: a code plus QR.
- On mobile, the rail becomes a bottom tab bar (5 items) and the islands become stacked full-width cards.
- Card data never touches the site; «Управлять подпиской» goes to the payment provider.

---

## 7. Implementation notes

**Files** (renderer, on top of the existing structure):
- `tokens.css`: both themes plus contrast variants on `:root[data-theme][data-contrast]`.
- `base.css`: html, typography, focus.
- `islands.css`, `timeline.css`, `brain.css`, `home.css`, `agent.css`.
- `studio.css` is merged into these, which ends the two visual languages.
- Font imports go in `main.tsx`: Inter `opsz.css`, Unbounded, JetBrains Mono.

**Primitives:** `Island`, `IslandHeader`, `Section`, `Segmented`, `Chip`, `StatusPill`, `IconButton`, `Field`, `NumberField` (scrub and unit), `Sheet`, `Hud`, `Toast`, `Bubble`, `Filmstrip`, `Ledger`, `ApprovalCard`, `CheckpointRow`.

**Agent layer:** `AgentLayer` (canvas), `AgentBar`, `Nest` (SVG), `useAgentChoreographer`, and `timelineGeometry` (model to rect).

**Engine and bridge:** extend `ActivityEntry` as in §4.7. Humanized `label` strings are generated in the engine with media and clip names, never IDs.

**Phasing:**

| Phase | Scope |
|---|---|
| G1 | Tokens, fonts, theme on `<html>`, z-scale. Fixes light theme, notes over modals, typography |
| G2 | Islands grid, breakpoints, workspaces, collapse fix, Stage mode, lights-down, ambient glow |
| G3 | The Strand: activity contract, choreographer, canvas, agent bar, reduced motion |
| G4 | Brain: Plan/Direct, ledger, checkpoints, approvals, filmstrip, i18n |
| G5 | Intro, onboarding, Home, New Project, Reference flow and Dossier |
| G6 | Timeline, Inspector, Create gallery, Heads, Export, Settings, Activation |
| G7 | Website and account dashboard |

**QA gates** (extending `test/studio-ui.mjs`):
- **Screenshot matrix:** {dark, light, high-contrast} × {1100×680, 1280×800, 1440×900, 1920×1080}.
- **Assertions:**
  - No element's computed `color` equals its background.
  - `.viewer` width ≥ 55% of the window.
  - No overlay above `.modal`.
- **Agent:** a perf trace over a 20-action MCP batch, with draw p95 ≤ 1.5 ms and no dropped frames over 2.
- **Reduced motion:** the run asserts that no element has a running animation longer than 120 ms.

### Audit coverage

| Audit P1/P2 | Resolved by |
|---|---|
| Light theme white-on-white; light clips stay dark | §2.2 (theme on `<html>` with `color` set); light clip tokens in §2.1 |
| Notes over modals | z-scale and viewer `isolation` (§2.6); notes dim under sheets |
| Viewer overflow at 1280; collapse voids | §2.4 computed widths; §3.5 breakpoints and the 55% rule |
| No Dashboard, intro or onboarding; blank boot | §3.1–3.3 |
| Brain hero clipped | §3.9 empty state, not auto-scrolled |
| Heads as prompt text | §3.12 |
| Jargon and IDs | §4.7 `label`; §3.14 Advanced; §5 copy |
| Six timecode formats | §3.6 timecode policy |
| Two visual languages; typography | §2.3 and §7 primitives |
| No brand | §1 and §2.7 mark, wordmark, Strand |
| Prototype timeline | §3.6 |
| Create menu as a list | §3.8 Create gallery |
| Inspector | §3.8 |
| No Claude presence | §4 |
| Export, Settings, empty states, Board, density | §3.14, §3.15, §5.3, §3.10, §3.5 |