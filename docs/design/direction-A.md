# BASALT: a design direction for Gargona v1 (desktop app and the Gargona subscription website)

*A premium pro tool: calm, dense and precise. Dark-first. The character comes from motion and from one snake.*

---

## 1. Concept

**Basalt.** In the myth, the gorgon's gaze turns movement into stone. Video editing does the same thing: it stops motion into frames, decisions and a cut. In Basalt the whole interface is calm stone: warm-neutral layered surfaces, separated by hairlines rather than boxes. Inter is the only working typeface, and nothing moves unless it means something. **One thing is alive: the snake.** It is Claude's body in the app. It slithers to a clip, bites to cut, drags, spawns new clips and "gazes" at frames. When Claude is idle, the snake coils back into the logomark.

**How it beats the competitors visually:**
- **CapCut and Higgsfield** compete on loudness: tab soup, neon, badges. Basalt competes on calm and speed, like Linear and Figma, which are the tools pros actually respect.
- **Descript, Premiere's Firefly Assistant and Resolve 21.1** (which has a native MCP) put the agent in a sidebar log. Basalt puts the agent on the canvas, so you can watch it work, interrupt it and trust it. That is the one thing none of them have.

**Three meaning-colors, and nothing else:**
- **Bone white** is you: selection, playhead, primary actions.
- **Lilac** is Claude: its body, its edits, its afterglow, its approvals.
- **Vermilion** is your notes on frames.

Track hues are muted, low-chroma tints that do information work, not decoration.

**The gorgon without kitsch.** There is no Medusa face, no scales and no green. "Many heads" shows up only as function:
1. **The Crown.** The titlebar logomark is a coiled "G" with short tick-strokes around it, one per connected head. A tick lights up lilac while that head is running a job. This is the live job indicator.
2. **The Gaze.** When Claude inspects frames, viewfinder brackets snap onto the viewer and a scan line sweeps. Each frame Claude looked at is briefly "petrified" (shown desaturated and embossed) and then lands in the chat as proof.
3. **The Strike.** A cut is a fang strike: one lilac hairline drawn top to bottom.

The brand lives in about five moments: intro, idle coil, gaze, strike and member card. Everything else is quiet.

---

## 2. Design tokens

### 2.1 Color: the canonical token sheet

Rules that apply to every token:
- Put themes on `<html data-theme>`, not on `.app`. This fixes the audit's white-on-white bug and portal inheritance.
- Always re-declare `color: var(--fg-1)` on `body`.
- Surfaces differ by lightness only. Warm-neutral means hue about 80°, chroma no more than 0.004.

```css
:root, :root[data-theme="dark"] {
  color-scheme: dark;
  /* Surfaces: stone strata */
  --bg-0: #0A0A09;   /* floor: window, panel gutters, lane gaps */
  --bg-1: #111110;   /* panels */
  --bg-2: #171716;   /* raised: cards, inputs, menus' rows base */
  --bg-3: #1E1D1B;   /* hover; popovers/menus surface */
  --bg-4: #262523;   /* active/pressed; selected list row */
  --bg-5: #31302D;   /* slider tracks, scrollbar thumbs */
  --stage: #060606;  /* viewer surround - stays dark in BOTH themes */

  /* Text */
  --fg-1: #ECEAE5;   /* primary text, active icons */
  --fg-2: #B1AEA7;   /* secondary text, default icons */
  --fg-3: #7C7A74;   /* tertiary, placeholders, dimmed rail */
  --fg-4: #52504C;   /* disabled, ruler minor ticks */

  /* Hairlines: structure is felt, not seen */
  --hair-1: rgb(236 234 229 / .055); /* section dividers inside panels */
  --hair-2: rgb(236 234 229 / .09);  /* panel borders, card borders, inputs */
  --hair-3: rgb(236 234 229 / .16);  /* hover borders, focus-adjacent */
  --hair-hi: rgb(255 255 255 / .035);/* 1px top inner highlight on raised surfaces */

  /* YOU: bone */
  --primary: #ECEAE5; --primary-hover: #FFFFFF; --on-primary: #0A0A09;
  --you: #ECEAE5;               /* selection ring, snap guides, playhead, user markers */

  /* CLAUDE: lilac (agent + brand) */
  --claude: #A797FF;            /* snake body, ticks, outlines, Claude markers */
  --claude-strong: #8C78FF;     /* filled buttons (Approve), pips */
  --on-claude: #0A0A09;         /* text on --claude-strong (5.9:1) */
  --claude-ink: #CBC2FF;        /* lilac text on dark */
  --claude-wash: rgb(167 151 255 / .12);
  --claude-line: rgb(167 151 255 / .45);
  --claude-glow: rgb(140 120 255 / .32);

  /* CREATOR NOTES: vermilion */
  --note: #FF5B3C; --note-ink: #FF8A70; --note-wash: rgb(255 91 60 / .12);

  /* States (always icon + text; never a full red fill - red belongs to notes) */
  --ok: #4FBF87; --ok-wash: rgb(79 191 135 / .12);
  --warn: #E9B44C; --warn-wash: rgb(233 180 76 / .12);
  --err: #F2486A; --err-wash: rgb(242 72 106 / .12);

  /* Tracks: stripe = 2px top stripe + header icon; body = clip fill; lane = track bg */
  --trk-video: #7389B8;  --clip-video: #161B24;
  --trk-image: #93A3C6;  --clip-image: #181D27;
  --trk-audio: #5FA383;  --clip-audio: #121F19;  --wave: #6FB896;
  --trk-text:  #BDB4A2;  --clip-text:  #1E1C18;
  --trk-motion:#D69A47;  --clip-motion:#221B11;
  --lane: #0E0E0D; --lane-alt: #0C0C0B;   /* alternating track lanes */
  --clip-label-scrim: linear-gradient(rgb(0 0 0 / .55), rgb(0 0 0 / 0)); /* only over thumbnails */
  --playhead: var(--you);
  --scrim: rgb(0 0 0 / .6);
}

:root[data-theme="light"] {
  color-scheme: light;
  --bg-0: #EDECE8; --bg-1: #F7F6F3; --bg-2: #FFFFFF; --bg-3: #F0EFEB; --bg-4: #E6E4DF; --bg-5: #D6D4CE;
  --stage: #121211;                       /* viewer stays dark for color judgment */
  --fg-1: #151514; --fg-2: #4B4A46; --fg-3: #78766F; --fg-4: #AAA7A0;
  --hair-1: rgb(21 21 20 / .07); --hair-2: rgb(21 21 20 / .11); --hair-3: rgb(21 21 20 / .20);
  --hair-hi: rgb(255 255 255 / .7);
  --primary: #151514; --primary-hover: #000000; --on-primary: #F7F6F3;
  --you: #151514;
  --claude: #6A55EE; --claude-strong: #5B45E6; --on-claude: #FFFFFF; --claude-ink: #4B36D0;
  --claude-wash: rgb(106 85 238 / .09); --claude-line: rgb(106 85 238 / .40); --claude-glow: rgb(106 85 238 / .22);
  --note: #E5462B; --note-ink: #C2361D; --note-wash: rgb(229 70 43 / .09);
  --ok: #1E8A57; --warn: #B07400; --err: #D42A50;
  --trk-video: #4F68A3; --clip-video: #E3E8F2;
  --trk-image: #6D80AE; --clip-image: #E8ECF4;
  --trk-audio: #3E8463; --clip-audio: #E1EEE7; --wave: #3E8463;
  --trk-text:  #8A826F; --clip-text:  #EFECE5;
  --trk-motion:#B87821; --clip-motion:#F4EADB;
  --lane: #F2F1EE; --lane-alt: #EEEDE9;
  --scrim: rgb(20 20 19 / .35);
}

/* High-contrast (Settings > Appearance > Contrast: High) */
:root[data-contrast="high"] { --hair-1: var(--hair-2); --hair-2: var(--hair-3); --fg-3: var(--fg-2); --fg-4: var(--fg-3); }
/* Low-contrast "focus on content" chrome (Spectrum-style) */
:root[data-contrast="low"]  { --fg-2: var(--fg-3); --hair-2: var(--hair-1); }
```

**Contrast check:**

| Pair | Ratio |
|---|---|
| `--claude` on `--bg-1` (dark) | 7.6:1 |
| `--claude` on white (light) | 5.0:1 |
| `--note` on `--bg-1` (dark) | 6.1:1 |
| Text on `--claude-strong` (`--on-claude`) | at least 5.9:1 in both themes |

Use `--note-ink` (light theme) for vermilion text below 18px.

**Lilac is the only chromatic UI accent.** Never use it for user selection, hover, links or "info". Links are `--fg-1` with an underline on hover.

**Generated or Claude-touched clips** get no lilac fill. They carry a 6px lilac corner tick in the clip's top-right, and an afterglow when they were just changed.

### 2.2 Typography

Load with `@fontsource-variable/inter/opsz.css` (wght 100–900 and opsz 14–32, with Cyrillic), `@fontsource-variable/unbounded` and `@fontsource-variable/jetbrains-mono`. All three are bundled, so there is no dependence on OS fonts. The Charter serif is dropped from the app.

```css
--font-ui: "Inter Variable", "Segoe UI Variable Text", system-ui, sans-serif;
--font-brand: "Unbounded Variable", "Inter Variable", sans-serif;   /* wordmark, intro, member card, site headlines */
--font-mono: "JetBrains Mono Variable", "Cascadia Mono", monospace; /* timecode + numeric readouts ONLY */
font-optical-sizing: auto;   /* Inter becomes "Inter Display" at ≥20px automatically */
font-feature-settings: "cv05", "cv11", "ss03";  /* tailed l, single-storey a, round quotes */
--num: "tnum" 1, "zero" 1;   /* every number column, durations, sizes */
```

**Why these fonts:**
- **Inter in one family.** Optical sizing gives it a Display cut for headings. This is the Linear choice: one family doing all the work keeps the tool calm.
- **Unbounded** is wide, geometric and fully Cyrillic. It is the brand voice and appears only in brand moments, never in working UI.
- **Mono** is used only for timecode and live numeric readouts. Mono is not used for labels.
- **Playfair, Oswald, Bebas, Russo One and Montserrat** stay as content fonts for titles and captions inside videos and motion templates. They never appear in the chrome.

| Token | Size / line-height | Weight | Tracking | Use |
|---|---|---|---|---|
| `--t-micro` | 11/14 | 500 | +0.01em | badges, pills, ruler labels (mono), kbd |
| `--t-xs` | 12/16 | 450 | 0 | inspector labels, metadata, timestamps, track names |
| `--t-sm` | 13/18 | 450 | 0 | **base UI**: buttons, menus, list rows, inputs |
| `--t-md` | 14/20 | 520 | −0.005em | panel titles, card titles, dialog section heads |
| `--t-read` | 14/22 | 420 | 0 | Brain messages, transcript, brief (reading text, max 64ch) |
| `--t-lg` | 16/22 | 560 | −0.01em | dialog titles, empty-state headlines |
| `--t-xl` | 20/26 | 600 | −0.015em | dashboard section heads |
| `--t-2xl` | 28/34 | 620 | −0.02em | dashboard hero ("Что снимаем сегодня?") |
| `--t-3xl` | 40/44 | 640 | −0.025em | onboarding headlines |
| `--t-brand` | Unbounded 500, 14–56 | 500/600 | +0.12em caps (wordmark), −0.02em (headlines) | wordmark, intro, member card |
| `--t-tc` | JetBrains Mono 12/16 (transport 15/20) | 500 | 0, tnum | timecode; the frame field is drawn in `--fg-3` |

**Rules:**
- The minimum size for readable text is 12px. 11px is only for badges and the ruler.
- Use sentence case everywhere: no caps micro-headers. Section heads are `--t-xs` 550 in `--fg-3`.
- RU strings run about 25% longer than EN, so every fixed-width element is sized for RU.

**Timecode has two modes:**
- **Pro** (transport, ruler, inspector): `00:00:12:08`, with the frames field dimmed. Click it to type a new value.
- **Human** (notes, shots, Brain, Dashboard): `12,3 с`, `0:42` in RU and `12.3 s` in EN.
- Never mix the two modes inside one panel.

### 2.3 Spacing, sizing and layout

- **Spacing scale (4-based):** `--s-0: 2, --s-1: 4, --s-2: 6, --s-3: 8, --s-4: 12, --s-5: 16, --s-6: 20, --s-7: 24, --s-8: 32, --s-9: 40, --s-10: 48, --s-11: 64`.
- **Control heights:** `--h-xs 22` (inline chips), `--h-sm 26` (dense inspector), `--h-md 30` (default), `--h-lg 36` (dialog buttons), `--h-xl 44` (onboarding), `--h-hero 56` (home prompt).
- **Panel padding:** 12px horizontal, 8px between rows, 16px between sections. Sections are separated by `--hair-1` with no titles in boxes.

**Workspace layout tokens.** These are proportional and clamped, to fix the audit's fixed-px problems.

| Token | Value |
|---|---|
| `--titlebar-h` | 40px |
| `--claude-w` | clamp(320px, 24vw, 460px) |
| `--side-w` | clamp(280px, 19vw, 380px) |
| `--rail-w` | 44px |
| `--tl-h` | clamp(220px, 34vh, 52vh) |
| `--track-head-w` | 168px |
| `--row-video` / `--row-audio` / `--row-text` / `--row-motion` | 56 / 44 / 28 / 40 (density S×0.8, L×1.35) |
| `--ruler-h` | 24px |
| `--tl-bar-h` | 36px |
| `--transport-h` | 48px |
| `--viewer-head-h` | 32px |

**Breakpoints (window inner width):**

| Width | Layout |
|---|---|
| ≥1680 | Full layout. |
| 1440–1679 | Claude column at its minimum. |
| 1280–1439 | The Claude column collapses to the rail unless pinned. While Claude is working, a 320px peek drawer can be opened. |
| <1280 (min 1100) | The Inspector becomes an overlay drawer from the right edge. The Claude column stays a rail. |

Invariants:
- The viewer is never narrower than 55% of the window.
- `.preview { grid-template-columns: minmax(0,1fr); overflow: hidden }`.
- Collapsed widths are computed in React, never overridden by inline px.

**Z-index scale.** Use only these values.

| Layer | z-index | Notes |
|---|---|---|
| `--z-stage` | 1 | Note overlays and viewfinder; `.preview-stage { isolation: isolate }` |
| `--z-panel-float` | 10 | Floating transport in focus mode |
| `--z-presence` | 20 | Snake canvas |
| `--z-agentbar` | 25 | |
| `--z-popover` | 40 | |
| `--z-palette` | 45 | |
| `--z-modal` | 50 | |
| `--z-toast` | 60 | |
| `--z-intro` | 100 | |

While a modal or palette is open, the presence and stage overlays are hidden.

### 2.4 Radii

| Token | Value | Use |
|---|---|---|
| `--r-xs` | 3 | kbd, tick marks, timeline markers |
| `--r-sm` | 5 | inputs, buttons, pills, clips |
| `--r-md` | 8 | cards, menus, popovers, media tiles |
| `--r-lg` | 12 | dialogs, project cards, Brain approval cards |
| `--r-xl` | 16 | home prompt bar, onboarding card |
| `--r-pill` | 999 | status pills, scope chips |

Clips use 5px: precise, not bubbly. Nested radius equals the parent radius minus the padding.

### 2.5 Elevation, depth and glass

Depth comes from the stone strata (`--bg-n`), the hairline and the `--hair-hi` top highlight. Shadows are only for floating layers.

```css
--e-0: none;                                                      /* panels */
--e-1: inset 0 1px 0 var(--hair-hi), 0 0 0 1px var(--hair-2);    /* cards, inputs, clips */
--e-2: 0 0 0 1px var(--hair-2), 0 2px 6px rgb(0 0 0 / .28), 0 12px 28px -8px rgb(0 0 0 / .55); /* menus, popovers, dragged clip */
--e-3: 0 0 0 1px var(--hair-2), 0 32px 80px -16px rgb(0 0 0 / .7);                             /* dialogs, palette */
/* light theme: same geometry, shadow alpha ×0.35, color rgb(30 28 24) */
```

**Glass** is allowed on exactly four things:
1. The Agent bar.
2. The snake's speech label.
3. The floating transport in focus mode.
4. The Ctrl+K backdrop, which is a scrim at blur(8px), not glass panels.

The recipe is `background: rgb(17 17 16 / .72); backdrop-filter: blur(20px) saturate(140%); box-shadow: --e-2; border-top: 1px solid var(--hair-hi)`.
- Never animate `backdrop-filter`.
- "Reduce transparency" (Settings, and `prefers-reduced-transparency`) replaces it with solid `--bg-3`.
- Test: with blur removed, the hierarchy must still read.

### 2.6 Iconography

- **Set:** use one set: lucide-react, pinned to an exact version. Add a custom brand set drawn on the same grid: coil, crown, head, strike, gaze, note-pin, track types and heads categories.
- **Grid:** 16px icons in UI and 20px in the rail and dashboard. Stroke 1.5px at 16 and 1.75px at 20. Round caps and joins. No filled icons except state dots and the coil's eye.
- **Color:** `--fg-2` by default, `--fg-1` on hover or active, `--claude` only for Claude's marks, `--note` only for note pins.
- **Icon buttons:** 28×28 (dense 24), radius `--r-sm`, hover `--bg-3`. Every icon button has a tooltip with its shortcut.
- **Head logos:** third-party marks only appear as 14px monochrome glyphs on Heads cards and approval cards, desaturated to `--fg-2`. They are never in color in the chrome.
- **Logomark, "the Coil":** one continuous stroke coiled into a G, with the head forming the G's crossbar and a negative-space eye. Starter SVG on a 24-unit grid:
  ```svg
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <path d="M18.13 6.86 A8 8 0 1 0 19.88 13.39 L19.88 12 H15.4"/>   <!-- body: tail top-right, coil, crossbar -->
    <ellipse cx="14.2" cy="12" rx="2" ry="1.55" fill="currentColor" stroke="none"/> <!-- head -->
    <circle cx="13.6" cy="11.55" r=".5" fill="var(--bg-1)" stroke="none"/>        <!-- eye -->
  </svg>
  ```
  The Crown is 8 ticks, each 2.5px long, on a radius of 11.5 around the mark, at 22.5° steps across the upper arc. A tick is `--fg-4` when its head is connected and `--claude` when running, with a pulse of opacity 0.5↔1 over 1.6s.

### 2.7 Motion tokens

```css
--d-instant: 80ms;    /* hover bg, press */
--d-fast: 120ms;      /* tooltips, toggles, menu items */
--d-base: 180ms;      /* tabs, popovers, panel collapse */
--d-slow: 240ms;      /* dialogs, sheets, theme crossfade */
--d-deliberate: 360ms;/* onboarding steps, dashboard -> workspace */
--d-afterglow: 1600ms;/* Claude-touched outline fade */
--d-intro: 1800ms;

--ease-out: cubic-bezier(.22, 1, .36, 1);      /* default for entering/moving */
--ease-in: cubic-bezier(.5, 0, .75, 0);        /* exits only, ≤120ms */
--ease-in-out: cubic-bezier(.65, 0, .35, 1);   /* snake travel, shared-element */
--ease-strike: cubic-bezier(.7, 0, .84, 0);    /* fang strike down */
--spring-soft: linear(0, .06 2.4%, .24 5.2%, .55 9.6%, .84 15.2%, 1.01 21.6%, 1.04 26%, 1.035 31%, 1.01 40%, .998 52%, 1);
/* palette open, pin drop, viewfinder brackets: use with --d-base..--d-slow */
```

**Rules:**
- Animate only `transform`, `opacity` and `clip-path`.
- Nothing animates on page load inside the workspace. Speed is the luxury: no route transitions over 240ms.
- Exactly one choreographed sequence (the intro) and one living character (the snake).
- Use the View Transitions API for theme switches and the Dashboard→Workspace shared poster.

---

## 3. Screens

### 3.1 Launch intro

- **First run:** 1.8s.
- **Later launches:** a 0.4s mark-only version.
- **Skipping:** any key or click skips it. If boot takes under 300ms, it is skipped entirely.

```
0 ms            400 ms                 900 ms                   1300 ms               1800 ms
┌───────────┐  ┌───────────┐          ┌───────────┐            ┌───────────┐         ┌─────┬─────────────┐
│           │  │    ╭─     │          │    ╭──╮   │            │    ╭──╮   │         │◉ Gar│ Что снимаем │
│           │  │   (       │  coil    │   (  ●══  │  eye blink │   (  ●══  │  FLIP   │gona │ сегодня?    │
│           │  │           │  draws   │    ╰──╯   │  + tongue  │    ╰──╯   │  to     │     │ [_________] │
│   #0A0A09 │  │           │  (lilac) │           │            │ G A R G O N A │ rail   │     │ ▢ ▢ ▢ ▢     │
└───────────┘  └───────────┘          └───────────┘            └───────────┘         └─────┴─────────────┘
```

| Time | What happens |
|---|---|
| 0–200 | Floor color only. Fonts preload during this. |
| 200–900 | The Coil body draws by `stroke-dashoffset`, tail to head, in `--claude`, over 700ms `--ease-in-out`. The head ellipse scales 0→1 at 820ms with `--spring-soft`. |
| 900–1050 | Eye blink: the eye scales 1→0.1→1 vertically. A forked tongue (two 4px lines) flicks out and back in 140ms. |
| 1000–1400 | Wordmark "GARGONA" in Unbounded 500, 28px, `--fg-1`. Letter-spacing goes 0.42em→0.14em and opacity 0→1 over 400ms `--ease-out`. The coil stroke cross-fades lilac→bone; only the eye stays lilac. Under it, "ARTIFICIUM" in `--t-xs` `--fg-3` fades in at 1200. |
| 1400–1800 | Shared-element FLIP: mark and wordmark shrink to the Dashboard rail logo position (scale about 0.45, `--ease-in-out`, 400ms). The Dashboard fades in behind it, with sections staggered by 40ms. This is the only stagger in the product. |
| Sound | Off by default. Settings has "Звук запуска". |
| Reduced motion | The mark appears fully drawn for 600ms, then cross-fades to the Dashboard. |

### 3.2 Onboarding (first run, about 90s, one input per step)

Full-window floor, with a centered column 520px wide. Progress is shown as 6 hairline segments at the top, the active one in `--fg-1`. Shortcuts: Back is ←, Next is Enter, "Пропустить" sits top-right on skippable steps. Steps change with 240ms cross-fade and a 12px slide.

```
┌───────────────────────────────────────────────────────────────┐
│  ━━━━ ━━━━ ──── ──── ──── ────                    Пропустить │
│                                                               │
│                Подключим режиссёра                            │
│      Gargona работает на вашей подписке Claude.               │
│                                                               │
│      ┌─────────────────────────────────────────────┐          │
│      │ ◉  Claude Code найден · v2.x       ✓ Готово │          │
│      └─────────────────────────────────────────────┘          │
│                                                               │
│                    [ Продолжить  ⏎ ]                          │
└───────────────────────────────────────────────────────────────┘
```

1. **Язык / Language.** Two large segmented tiles, «Русский» (default) and «English», with a live preview of the headline in both.
2. **Тема.** Three thumbnails: Тёмная, Светлая, Системная. Each is a miniature real workspace render, and choosing one switches the theme live.
3. **Claude.** Auto-detects the Claude Code CLI and MCP and shows the status row. If missing: "Установить Claude Code" opens a 3-step inline guide with copyable commands, and a "Проверить снова" button. This step can't be skipped, but "Позже" lets the user continue with the editor only.
4. **Доступ.** Two cards: "Войти через Telegram" (deep link to the bot, a 6-character code and a QR) and "У меня есть ключ". The 7-day trial starts here automatically. Skippable.
5. **Одно движение (the aha moment).** A tiny sample project (12s, 3 clips) in a mini workspace.
   - Copy: "Выделите что угодно — и спросите." The user clicks a clip and presses **Ctrl+Enter**. An inline box appears prefilled with «сделай короче и динамичнее»; Enter sends it.
   - The user watches the snake do 4 actions: strike, drag, spawn a caption, gaze. A before/after line follows: «0:12 → 0:07, +титры».
   - Teaching Ctrl+Enter here teaches the one move that works everywhere. Ctrl+K is mentioned as "всё остальное".
6. **Карта участника.** The member card (§6.4) flips in once (rotateY 180°, 360ms). "Добро пожаловать в Gargona". Buttons: "Поделиться в Telegram" (PNG plus a link) and **"Начать"**. No confetti.

**After onboarding:**
- The Dashboard shows a **"Освоиться"** checklist card. Each item unlocks the next: Создать проект → Импорт или генерация → Попросить Claude смонтировать → Оставить заметку на кадре (N) → Экспорт. The card collapses when done and can be replayed from Ctrl+K "обучение".
- **The workspace tour is guided by the snake** on the first project open. It is 5 coach steps; each time the snake slithers to an area and its speech label explains:
  1. Brain: "Здесь я думаю вслух"
  2. Create: "Отсюда я зову головы"
  3. Board: "Бриф и кадры — наш план"
  4. Viewer + N: "Обведите — я исправлю"
  5. Export
- Each step dims everything except the target, with a `--scrim` cut-out at 40% alpha. "Дальше" and "Хватит" are in the label.

### 3.3 Home Dashboard

```
┌──────────────────┬──────────────────────────────────────────────────────────────────────────────────┐
│ ◉ GARGONA        │  ⌕ Найти проект, референс, шаблон…                   Ctrl K        ◐   (@nick) │
│                  │                                                                                  │
│ ▣ Главная        │                          Что снимаем сегодня?                                    │
│ ▤ Проекты        │       ┌──────────────────────────────────────────────────────────────────┐      │
│ ◎ Референсы      │       │ Опишите идею или вставьте ссылку на ролик / Telegram-канал        │      │
│ ▦ Шаблоны        │       │                                                                  │      │
│ ⌬ Головы    6/9  │       │ [▭ 9:16 ▾] [+ Референс] [◉ Изучить канал]     [План|Делать] [↑] │      │
│ ◇ Обучение       │       └──────────────────────────────────────────────────────────────────┘      │
│                  │        Шортс из интервью · Интро канала · Разбор чужого ролика · Подкаст-клип   │
│ Закреплённые     │                                                                                  │
│  • Шортс #12     │  Новый проект                                                                    │
│  • Интро канала  │  ┌──────┐ ┌───┐ ┌────┐ ┌───┐   ┌──────────┐ ┌──────────┐ ┌──────────┐        │
│                  │  │      │ │   │ │    │ │   │   │ ✦        │ │ ◎        │ │ ▦        │        │
│                  │  │ 16:9 │ │9: │ │1:1 │ │4: │   │ Из идеи  │ │По каналу │ │ Шаблон   │        │
│                  │  └──────┘ │16 │ └────┘ │5  │   │ Claude   │ │или ролику│ │          │        │
│                  │  YouTube  └───┘ Пост   └───┘   │ соберёт  │ │стиль, не │ │          │        │
│                  │           Shorts       Лента   └──────────┘ └──────────┘ └──────────┘        │
│                  │                                                                                  │
│                  │  Продолжить                               [▦ ≡]  ─●── размер   Изменён ▾  ⌕     │
│                  │  ┌────────────────┐ ┌────────────────┐ ┌────────────────┐ ┌────────────────┐    │
│                  │  │  poster (hover │ │                │ │                │ │   ┌ ─ ─ ─ ┐    │    │
│                  │  │  = scrub)   ◉3 │ │                │ │                │ │   + Новый     │    │
│                  │  └────────────────┘ └────────────────┘ └────────────────┘ │   └ ─ ─ ─ ┘    │    │
│                  │  Шортс #12 ★        Интро канала         Обзор Kling 3       └────────────────┘    │
│ ──────────────── │  9:16 · 0:42 · 2 ч  16:9 · 0:18 · вчера  16:9 · 6:10 · 3 дня                      │
│ ◉ Pro · 23 дня   │                                                                                  │
│   Управлять      │  Освоиться  ▢▢▢▢▢ 2/5          Учиться                                           │
│ ⚙   ?            │  ┌───────────────┐  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐              │
│                  │  │ ✓ Проект      │  │ loop    │ │ loop    │ │ loop    │ │ loop    │              │
│                  │  │ ✓ Импорт      │  │ Хук за  │ │ Монтаж  │ │ Титры в │ │ Стиль   │              │
│                  │  │ ○ Спросить ◉  │  │ 3 сек   │ │ под бит │ │ стиле   │ │ канала  │              │
│                  │  └───────────────┘  └─────────┘ └─────────┘ └─────────┘ └─────────┘              │
└──────────────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Rail.** 232px, `--bg-1`, dimmed: items in `--fg-3` with icons at 70% opacity, active item `--fg-1` on `--bg-3`. The plan chip sits at the bottom:
- Its dot is `--ok` when active, `--warn` when 3 or fewer days are left, and `--fg-4` when expired.
- "Управлять" opens Activation (§3.11).

**Hero prompt bar.**
- Size: 720×auto (min 56px, grows to 160px), `--r-xl`, `--bg-2`, `--e-1`.
- Focus state: border `--claude-line` plus a `0 0 0 4px var(--claude-wash)` ring, because what you type here goes to Claude.
- Placeholder: when empty and unfocused, it cycles through 4 examples every 4s with a 200ms fade.
- It searches and creates at once. Matching projects appear in a dropdown above the "Создать с Claude ⏎" row.
- Pasting a YouTube or t.me URL turns it into a reference chip with title and thumbnail, and offers «Изучить канал» or «Взять как референс».
- Sending creates the project with the chosen format, opens the workspace and sends the prompt to the Brain.

**Format tiles.** Each tile is an outlined aspect rectangle drawn to scale, with a 1px `--hair-3` stroke and a label under it. Hover fills it with `--bg-3` and shows the resolution ("1080×1920"). Click opens a **one-sheet New Project popover** with:
- Name (auto: «Без названия 3»), FPS (30 ▾), Location (default `~/Gargona/Projects`), "Пропустить импорт" toggle.
- "Создать" with Enter.

**"По каналу или ролику".** Opens a sheet: paste a link, then Claude studies it, then a **Паспорт стиля** (§3.6) with 3 original approaches.

**Project cards.**
- 16:9 poster area for every format: vertical projects are pillarboxed on `--stage`.
- `--r-lg`, `--e-1`. Hover: the hairline goes to `--hair-3`, horizontal pointer movement scrubs 12 sampled frames, a `⋯` menu appears top-right (Открыть, Переименовать, Дублировать, Показать в папке, Закрепить, Удалить → в корзину), and a star to pin.
- A lilac ◉ counter means Claude has unread results or a pending approval.
- Double-click on empty grid space creates a new project, Resolve-style.
- Search also covers notes and transcript text.
- Sort options: Изменён / Название / Длительность / Формат. A size slider sets 160–320px cards.

**Opening a project.** The poster is the shared element: it morphs into the viewer in 360ms `--ease-in-out` while the panels fade in.

### 3.4 Project workspace

```
┌◉Crown─ Шортс #12 ▾ ─────── [Монтаж│Создание│Ревью] ─────── ◉ Claude монтирует · 3/7 ───── ⌬●●○ ── [Ревью ↗] [Экспорт]┐ 40
├───────────────────────────┬─────────────────────────────────────────────────────┬───────────────────────────────────┤
│ Claude  Доска  Текст  Головы│ Вписать ▾  ⌗ Зоны  ✎ Заметки N   A/B     1080×1920 │ Медиа             ⌕   + Создать ▾ │
│───────────────────────────│ ┌─────────────────────────────────────────────────┐ │ ┌────┐┌────┐┌────┐┌────┐          │
│                           │ │                    ┌───────┐                    │ │ │▶ ♪ ││    ││ ◇  ││ ◉  │          │
│   (Brain thread, §3.5)    │ │                    │       │                    │ │ └────┘└────┘└────┘└────┘          │
│                           │ │      --stage       │ frame │                    │ │ talk  hero  title  gen-1          │
│                           │ │                    │       │                    │ ├───────────────────────────────────┤
│                           │ │                    └───────┘                    │ │ ▣ Видео · talk.mp4            ⋯  │
│                           │ └─────────────────────────────────────────────────┘ │ ─────────────────────────────────  │
│                           │ 00:00:12:08 / 00:00:42      ⏮  ◀  ▶  ▶  ⏭     ⟲ ◁) ⛶│ Кадр      Масштаб 100 %  ⊹ ⟳      │
│ ┌───────────────────────┐ │                                                     │ Цвет      Яркость ───●── 0        │
│ │ Попросите Claude…     │ │                                                     │ Звук      Громкость ──●─ −3 дБ    │
│ │ [@][/][⌇]   План|Делать↑│ │                                                     │ Скорость  1×  ▾                   │
│ └───────────────────────┘ │                                                     │ Эффекты   + Добавить              │
├───────────────────────────┴─────────────────────────────────────────────────────┴───────────────────────────────────┤
│ ▸ V   ✂ C   ⇔ T   ⧉ Привязка   ⇥ Сдвиг       ┌─ ◉ Режу паузы · 3/7 · Пауза Esc · Взять управление · Следить ─┐  ─●─ ⊟ │ 36
│        00:00          00:05          00:10        ▼        00:15          00:20          00:25          00:30      │ 24
│ ▣ V2  ◐ ◑ ⊘ │                ┌─ ◇ Kinetic title ─ 2,0 с ┐                                                           │
│ ▣ V1  ◐ ◑ ⊘ │ ┌▬▬ talk.mp4 ── 4,1 с ┐┌▬▬ talk.mp4 ── 3,0 с ◥┐┌▬▬ hero.png ─ 3 с ┐                                        │
│             │ │▓▓thumb▓▓▓▓▓▓▓▓▓▓▓▓▓▓││▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓││░░░░░░░░░░░░░░░░░░│                                        │
│ T T1  ◐ ◑ ⊘ │       ┌ Подпишись ┐                                                                               │
│ ♪ A1  ◐ ◑ ⊘ │ ┌─ music.mp3 ───────────────────────────────────────────────────────────┐                         ▲ │
│             │ │ ▁▂▅▇▅▃▂▃▆▇▆▃▂▁▂▅▇▆▄▂▁▂▄▆▇▅▃▁▂▃▅▆▄▂▁▂▃▆▇▅▃▂▁▂▄▆▇▅▃▂▁                      │                         ▼ │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Titlebar (40px, `--bg-0`, draggable).**
- Left: the Crown (14px coil, its ticks are the live heads). Then the project name, with a ▾ menu: Настройки проекта, Переименовать, Дублировать, На главную (Ctrl+Shift+H).
- Center: the **layout switcher** pill: Монтаж (timeline 40%), Создание (Claude column 460px, timeline 26%) and Ревью (viewer maximized, notes rail on the right, timeline collapsed to a scrubber). The layout is remembered per project.
- Center-right: the **agent status pill**, only while Claude works: «◉ Claude монтирует · 3/7». Clicking it scrolls the Brain to the current step.
- Right: head job pips (hover shows a popover with each job, ETA and cost), "Ревью" (share or review mode) and **Экспорт** as the one primary bone button.

**Claude column (left).**
- Tabs are compact text pills at `--t-sm`: Claude · Доска · Текст · Головы. The active pill is `--bg-3`. The indicator slides with FLIP over 180ms.
- Ctrl+J collapses the column to the 44px rail: icons, with a lilac dot when Claude wants attention.
- The **driving border**: while Claude acts inside a panel (timeline, viewer, inspector), that panel gets `box-shadow: inset 0 0 0 1px var(--claude-line), 0 0 0 1px var(--claude-wash)`, fading in and out over 180ms.

**Viewer.**
- On `--stage`, the frame has no border.
- Viewer head (32px): zoom (Вписать / 50 / 100 / 200), safe zones (9:16 platform UI overlays for Shorts, Reels and TikTok), Заметки toggle (N), and A/B compare against a checkpoint.
- Transport (48px): timecode on the left in mono 15px, the frames field dimmed. Center: frame-step, play and loop. Right: volume and fullscreen.
- Ctrl+. is **Minimize UI**: everything slides out over 240ms, the transport floats in glass at the bottom-center, and the timeline is reachable with T.

**Right side (Media + Inspector).**
- With nothing selected, Media takes 60% and the Inspector 40%. When a clip is selected, Media **collapses to a 72px strip** and the Inspector takes the rest.
- The "+ Создать" menu (§3.4.2) opens from the Media header.

**Inspector.** Its sections depend on the selection type:

| Selection | Sections |
|---|---|
| Video | Кадр (transform), Цвет, Звук, Скорость, Эффекты |
| Image | Кадр, Ken Burns (start and end rectangles drawn on the viewer and dragged there), Цвет |
| Motion | Содержание, Стиль, Тайминг, plus "Открыть код" for Claude-made motion |
| Text / captions | Шрифт, Стиль (preset chips: "Фирменный", "Чистый", "Каракули"…), Позиция (a 9-grid plus drag on the canvas), Появление / Исчезновение |
| Audio | Громкость, Шумоподавление, Голос ярче, Фейды, "Найти биты" |

- Header: type icon in the track color, name, a type chip ("Моушн v2"), and a ⋯ menu (Удалить, Удалить со сдвигом, Заменить, Показать в медиа).
- Labels are nouns in `--fg-3` `--t-xs`, in a 96px label column.
- Values use `NumberScrub` controls: drag the label to scrub, Shift ×10, Alt ×0.1. Units are shown as suffixes (`%`, `дБ`, `с`) and decimals follow the locale (`1,3` in RU) consistently.
- **"Сделано Claude"** appears as a lilac corner tick on any field Claude changed in the last 30s. Hovering it shows "Было: 100 % → стало 130 %, Откатить".
- **Generation history.** For a generated clip, the last section is "История генерации": the prompt, the head, its cost, and variants as thumbnails you can swap in.

**Timeline.**
- Toolbar (36px): Select V, Blade C, Trim T; Привязка (S), Сдвиг (ripple); zoom slider; fit (Shift+Z); track height menu. The Agent bar floats centered in this row (§4.7).
- Ruler (24px): mono 11px. The playhead is a 1px `--you` line with a 9px pentagon cap. Its timecode tag sits **above** the ruler, never over clip names.
- Track header (168px): type icon in the track color, name (double-click to rename), and toggles Mute ◐, Solo ◑, Lock ⊘ (16px icons, shown on hover or when active). A volume slider appears on audio-track hover. A 2px track-color bar sits at the left edge.

**Clips.**
- `--r-sm`, `--e-1`, body in `--clip-*`, a 2px stripe at the top in `--trk-*`.
- Header row (18px): name at 12px 520 on `--clip-label-scrim` only where there is a thumbnail, plus a duration chip at the right (`4,1 с`). The source in-point shows only when the clip is trimmed.
- Effects show as small icon glyphs (✦ count) with a tooltip listing them; there is no "fx1".
- Motion thumbnails are sampled at 50% of the clip.
- Waveforms are real RMS bars filling 80% of the height in `--wave`, aware of both themes.
- Selected clip: a 1.5px `--you` ring.
- Claude tick: a 6px lilac right triangle in the top-right corner.
- Generation placeholders get a diagonal hatch in `--claude-wash`, moving at 12px/s.
- A vertical scrollbar always shows when tracks overflow. "Вписать дорожки" auto-fits track heights.

#### 3.4.1 Command palette (Ctrl+K)

- 640px wide, top 18vh, `--r-lg`, `--e-3`. Opens over 200ms with `--spring-soft` from scale 0.96, translateY 8px and opacity 0.
- Input is 48px at `--t-md`. Rows are 32px, each with a 16px icon, label and right-aligned `Kbd` badges (padding 6×2, radius 3, `--bg-4`).
- Groups: Недавние, Действия, Проекты, Медиа, Навыки (/).
- **The last row is always "Спросить Claude: «…typed text…»" (Tab).**
- A bottom action bar (32px, `--bg-2`, `--hair-1` top) shows the selected item's title on the left and context actions with shortcuts on the right. A footer tip teaches the shortcut of the last command you ran.
- Esc goes back one level.

#### 3.4.2 Create menu: a "+ Создать" sheet, 720×520

- Left: categories (Титры, Плашки, Данные, Переходы, Субтитры; then Генерация: Изображение, Видео, Голос, Музыка, 3D).
- Right: a grid of 16:9 cards with looping 2s previews pre-rendered by MotionHost as cached WebM. The video plays only on hover; at rest it shows the poster.
- Top: "Опишите — Claude сделает", a prompt field.
- Generation cards show outcomes («Кадр-обложка», «Голос за кадром»), with the provider as a monochrome 14px glyph and a cost line («~15 кр. · ~40 с»).

### 3.5 Brain chat

```
┌ Claude ───────────────────────────── [План│Делать]  ⋯ ┐
│                                                       │
│                         ┌─────────────────────────┐   │
│                         │ сделай шортс 30 сек      │   │  ← you: bone-tinted bubble (--bg-3), right
│                         │ в стиле моего канала     │   │
│                         └─────────────────────────┘   │
│ ◉ Claude                                       14:02  │  ← Claude: no bubble, full width, coil mark
│ Посмотрел 6 последних роликов канала. Темп высокий —  │
│ **34 склейки в минуту**, хук в первые 2 секунды.      │
│ ┌ План · 5 шагов · ~2 мин · 0 кр. ─────────────────┐  │
│ │ ● Расшифровать интервью                    0:04  │  │  ● done  ◐ running  ○ pending  ✕ failed
│ │ ◐ Вырезать паузы и «эээ»                         │  │
│ │ ○ Титры в стиле канала                           │  │  (steps editable before run: drag, ✕, rename)
│ │ ○ Музыка под бит                                 │  │
│ │ ○ Проверить кадры                                │  │
│ │                              [Изменить] [Пауза]  │  │
│ └──────────────────────────────────────────────────┘  │
│ ↺ Точка возврата · 14:02                    Откатить  │  ← checkpoint row, persisted in project
│ ▸ 12 действий на таймлайне   ✂6  ⇔4  ＋2              │  ← collapsed tool chips; click = snake replays
│ ┌ Что я посмотрел ─────────────────────────────────┐  │
│ │ [▢ 0:02][▢ 0:07][▢ 0:12][▢ 0:18][▢ 0:25][▢ 0:29] │  │  ← filmstrip proof (timeline_look frames)
│ └──────────────────────────────────────────────────┘  │
│ ✓ Проверено: длина 0:29, хук на 0:01                  │
│ ~ Допущение: музыка без вокала                        │
│ ✕ Не вышло: нет логотипа канала    [Загрузить логотип]│
│ ┌ Генерация · ⌬ Higgsfield ────────────────────────┐  │
│ │ 4 кадра-обложки 9:16 · ~90 кр. · ~2 мин           │  │  ← approval gate, cost always visible
│ │ ◉ Черновик 480p   ○ Финал                         │  │
│ │ [▢ превью-кадр]          [Изменить] [Одобрить ⏎]  │  │  ← Одобрить = --claude-strong fill
│ └──────────────────────────────────────────────────┘  │
│ Какой хук сильнее?  [ Вопрос в лоб ] [ Цифра ] [ Свой ]│  ← question as option chips
│                                         👍 👎  ⧉  ↻   │  ← (rendered as icons, not emoji)
├───────────────────────────────────────────────────────┤
│ @клип talk.mp4 ×   @00:12–00:18 ×                      │  ← scope chips
│ Попросите Claude…  / навыки · @ ссылки                │
│ [⊕] [◎ ссылка] [⌇ голос]                 План│Делать [↑]│
└───────────────────────────────────────────────────────┘
```

**Messages.** Claude's text uses `--t-read` with markdown: headings at `--t-md`, lists, `code` in mono on `--bg-3`, and tables with hairlines. Your messages are right-aligned, `--bg-3`, `--r-lg`, max 85% width. Claude has no bubble, because the content is the message.

**Media first.** Generated outputs render as a grid in the reply (2 or 3 columns, `--r-md`). Each has hover actions ("На таймлайн", "Вариации", "@ссылка"), can be dragged onto the timeline, and can be **dragged back into the composer** to redirect.

**Plan / Делать.** A segmented control in both the header and the composer.
- In План mode, Claude only describes changes: the plan card appears with "Запустить" and the timeline is untouched.
- In Делать mode, the plan runs at once, but approval gates still stop for any spend or destructive action.

**Permission tiers:**

| Action type | Behavior |
|---|---|
| Reads (look, transcribe) | Never ask. |
| Edits | Run, with a checkpoint written first. |
| Spend (head generation) | Approval card, with "Одобрять автоматически до N кр." in Settings. |
| Destructive (delete media files, overwrite export) | Ask every time. |

**Tool chips.** Repeated actions are grouped, with counts, into a collapsed row. Expanded, each chip shows icon, human text ("Разрезал talk.mp4 на 00:12:08") and a "↗" that makes the snake fly there and the timeline scroll there.

**Research cards** (Claude watching YouTube or reading Telegram):
- **YouTube.** Thumbnail, title, channel, and a progress strip of the watched segments. Lilac blocks on a hairline track show which minutes Claude watched or sampled, with keyframes under it.
- **Telegram.** Channel avatar (monochrome), "Прочитано 48 постов за 3 месяца", and the top 3 motifs.
- **Both.** End with "Добавить в референсы", "Паспорт стиля".

**Composer.**
- Auto-grows from 1 to 8 lines.
- `/` lists skills (project and global) with "Сохранить диалог как навык".
- `@` attaches clips, shots, timestamps, references and Elements.
- Mic is first-class: hold Space while the composer is focused to dictate. It uses the local EARS head.
- Enter sends, Shift+Enter is a newline, Esc pauses Claude.

**States.**
- While running, the header shows a 1-line "думает" summary in `--fg-3` («Ищу лучший хук в интервью…»).
- A pending approval puts a lilac dot on the Claude tab and the rail. If the window is unfocused, a system notification fires.

### 3.6 Board (Доска)

```
┌ Доска ─────────────────────────── [Сетка│Лента] [▶ Презентация] ┐
│ Бриф                                                    Изменить │
│ 30-секундный шортс для канала: новый Kling за 3 факта,          │  ← --t-read, 15/24, editable on click
│ для тех, кто ещё не пробовал. Тон — уверенный, без хайпа.       │
│ ─────────────────────────────────────────────────────────────── │
│ Кадры · 6 · 0:29                            [Собрать на таймлайн]│
│ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐             │
│ │ 16:9 thmb│ │          │ │ ░░hatch░░│ │ ┌ ─ ─ ┐  │             │
│ │      ◉   │ │          │ │  ◉ 40 %  │ │  нет    │  │             │
│ └──────────┘ └──────────┘ └──────────┘ │ └ ─ ─ ┘  │             │
│ 1 Хук: «Это…»  2 Факт 1     3 Генерация 4 Факт 3                 │
│ 3 с · Готов    4 с · На тл  5 с · Higgs 3 с · План               │
│ ─────────────────────────────────────────────────────────────── │
│ Референсы                              [+ Ссылка, файл, канал]  │
│ ┌────────────┐ ┌────────────┐ ┌────────────┐                    │
│ │ ▶ yt thumb │ │ tg avatar  │ │ image      │                    │
│ └────────────┘ └────────────┘ └────────────┘                    │
│ Как снимают ИИ…  @gargona_app  moodboard-3                       │
│ [Темп] [Цвет]    [Титры] [Хук]  [Стиль]                          │  ← role chips (toggle), not selects
│ ─────────────────────────────────────────────────────────────── │
│ Паспорт стиля · @gargona_app                        Обновить ↻   │
│ Темп      ▁▃▇▅▂  34 склейки/мин · кадр 1,8 с                    │
│ Цвет      ■ ■ ■ ■ ■   холодный, контраст высокий                │
│ Титры     Unbounded, жёлтая подложка, по 2–3 слова              │
│ Хук       вопрос в лоб в 0–2 с · цифра на экране                 │
│ Звук      голос 70 % · музыка lo-fi · SFX на склейках            │
│ Три своих подхода — не копия:                                   │
│ [A Обратный отсчёт] [B Спор с камерой] [C Один кадр — 3 факта]  │
└─────────────────────────────────────────────────────────────────┘
```

- **Shot cards.** Read-only by default: a 96px-tall 16:9 thumbnail, number and title, then a duration chip and a status pill.
  - Every status pill is 18px tall with the same geometry. The neutral states (План, Готов, На тл) are outline pills. Одобрен is an `--ok` dot with text. A shot Claude is working on gets a lilac outline.
  - The head glyph sits in the thumbnail corner.
  - Click opens an inline editor in place, with fields: Тип, Длительность, Камера, План, Движение, Подсказка. Each card has `⋯` and drag handles.
  - "Лента" mode turns the shots into a horizontal filmstrip docked above the timeline.
- **Reference cards.** Fetched with oEmbed: title, thumbnail and channel. Role chips toggle.
  - Board actions on a selection: "Описать как промпт", "Объединить выбранное", "Выстроить в ряд".
- **Паспорт стиля (Style Passport).** This is the core of real reference understanding. It contains measured facts: a cut-rhythm sparkline, a shot-length median, palette swatches extracted from frames, caption typography, hook pattern and audio mix.
  - It always ends with **three original approach cards** that reuse principles, not assets.
  - The cards' only button is "Взять как направление". There is never a "Повторить" or "Recreate".
- **Presentation mode.** Full-screen brief, shots and refs on `--stage`, for showing a client.

### 3.7 Heads (Головы)

```
┌ Головы ── 6 из 9 подключено ── [Все│Подключённые] ⌕ ┐
│ ◉ crown diagram 64px: coil + 9 ticks, lit = running  │
│                                                      │
│ Встроенные                                           │
│ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐   │
│ │ ✂ Монтаж   ●│ │ ◇ Моушн    ●│ │ ◁) Слух    ●│   │  ● --ok = connected
│ │ Таймлайн,    │ │ HTML/3D      │ │ Расшифровка  │   │
│ │ всегда с вами│ │ титры        │ │ локально, uz │   │
│ └──────────────┘ └──────────────┘ └──────────────┘   │
│ Изображение                                          │
│ ┌──────────────┐ ┌──────────────┐                    │
│ │ ⌬ GPT Image ●│ │ ⌬ Higgsfield○│                    │  ○ --fg-4 = not connected
│ │ Быстро · 0 кр│ │ Кино-кадры   │                    │
│ │ Сильна: текст│ │ ~15 кр/кадр  │                    │
│ │ Попробовать: │ │ [Подключить] │                    │
│ │ «обложка»  ↵ │ │ 2 мин, гайд  │                    │
│ └──────────────┘ └──────────────┘                    │
│ Видео · Голос · Музыка · 3D · Исследование (YouTube, │
│ Telegram, Веб)                                       │
│ ▸ Другие инструменты (3)  — Supabase, Vercel, …      │
└──────────────────────────────────────────────────────┘
```

- Cards are grouped by output, not by provider. Each card has a status dot with words (Подключено / Нужен вход / Не подключено), a strength line, cost and speed («~15 кр. · ~40 с»), and one **"Попробовать: «…»"** action that sends a prompt to Claude.
- A missing head gets a bone secondary "Подключить" button that opens a 3-step guide sheet. Red is never used here.
- Claude-facing `how` text is never shown. Non-creative MCP servers stay collapsed.

### 3.8 Export

```
┌ Экспорт ─────────────────────────────────────────────────────── ✕ ┐
│ Куда                                │ ┌──────────────────────────┐ │
│ ┌──────────────────────────────────┐│ │   cover frame preview    │ │
│ │ ▶ YouTube · 16:9 · 1080p      ◉  ││ └──────────────────────────┘ │
│ │ ▯ Shorts / Reels · 9:16          ││ Обложка ──────●──────── 0:03 │
│ │ ✈ Telegram · до 50 МБ             ││                              │
│ │ ◆ Мастер · ProRes 422             ││ 1080×1920 · 30 к/с · 0:29    │
│ │ ♪ Только звук · WAV / MP3         ││ ≈ 24 МБ · ≈ 40 с на RTX      │
│ └──────────────────────────────────┘│                              │
│ Что   (◉ Весь проект ○ Вход–выход ○ Выделение)                    │
│ Файл  ~/Gargona/Projects/Шортс-12/exports/Шортс-12.mp4  [Изменить]│
│ ▸ Дополнительно (кодек, битрейт, GPU, громкость −14 LUFS)         │
│                                       [Отмена]  [Экспортировать ⏎]│
└───────────────────────────────────────────────────────────────────┘
```

- Size 760×480, `--r-lg`, `--e-3`. The path has a sensible default, so export is one click.
- **Progress.** The dialog becomes a compact card. A bone progress line sweeps across the timeline ruler and the titlebar Export button shows its %. Export is your action, so nothing about it is lilac.
- **Done.** "Готово · 24 МБ · 0:29", with [Показать в папке] [Отправить в Telegram] [Открыть]. A system notification fires if the window is unfocused.
- **History.** Under the project ▾ menu: Экспорты.

### 3.9 Settings (Ctrl+,): app preferences, separate from Project settings

```
┌ Настройки ──────────────────────────────────────────────────── ✕ ┐
│ Общие            │ Внешний вид                                    │
│ Внешний вид   ●  │ Тема          [Тёмная│Светлая│Системная]       │
│ Claude и головы  │ Контраст      [Низкий│Обычный│Высокий]         │
│ Присутствие      │ Плотность     [S│M│L]                          │
│ Расшифровка      │ Рамки панелей [Тонкие│Заметные]                │
│ Горячие клавиши  │ Цвет дорожек  ◉ Вкл                            │
│ Аккаунт          │ Прозрачность  ○ Уменьшить                      │
│ Хранилище        │ Язык          [Русский ▾]                      │
└──────────────────┴────────────────────────────────────────────────┘
```

Left nav 200px. Every section has rows of 36px, with label left and control right. Sections:
- **Общие:** startup (Главная / последний проект), default project folder, autosave.
- **Внешний вид:** as in the wireframe.
- **Claude и головы:**
  - Connection status, the CLI path and port, which live only here.
  - "Указания для Claude", the persistent style memory: a textarea such as «режь плотно, титры по 3 слова, без переходов-шторок».
  - Auto-approve limit in credits. Default mode: План / Делать.
- **Присутствие:**
  - Аватар: Змея / Курсор / Только подсветка.
  - Скорость: Спокойно / Быстро.
  - Подписи действий: on/off.
  - Анимация: Полная / Сдержанная / Выкл.
  - Звук «нужно решение»: on/off.
- **Расшифровка:** model, language (default auto; uz forces the dedicated model), and the filler-words list as removable chips.
- **Горячие клавиши:** searchable and rebindable.
- **Аккаунт:** member card, plan, devices; "Управлять подпиской" opens the website.
- **Хранилище:** cache size and clear, proxies.

Project settings (from the project-name menu) are a small sheet: name, resolution or format, FPS, brand (logo, colors, fonts, which feed motion template defaults).

### 3.10 Agent bar

Covered in §4.7.

### 3.11 Activation and subscription

This is a full-window sheet, also opened from the rail plan chip.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                         ◉                                                │
│               Gargona Pro                                                │
│      Пробный период: осталось 3 дня из 7                ━━━━━━━━━━──────  │
│                                                                          │
│  ┌──────────────────────────────┐   ┌──────────────────────────────┐     │
│  │ ✈ Войти через Telegram       │   │ ⌘ Ввести ключ                │     │
│  │ Откройте бота и нажмите      │   │ GRG-____-____-____           │     │
│  │ «Start». Код: K7Q-2MX        │   │                              │     │
│  │ [▣ QR]      Ждём бота… ◌     │   │ [Активировать]               │     │
│  └──────────────────────────────┘   └──────────────────────────────┘     │
│                                                                          │
│   Нет подписки?  [Оформить на сайте ↗]   1 290 ₽/мес · карта, СБП, Stars │
│   Работает офлайн до 7 дней после последней проверки.                    │
└──────────────────────────────────────────────────────────────────────────┘
```

| State | What the screen shows |
|---|---|
| Trial | Day bar plus both activation methods. |
| Waiting for the bot | A spinner made of the coil rotating at 1.2s per turn, 0.6 opacity. |
| Activated | The member card flips in, with "Pro до 11 ноября 2026" and "Устройства: 1 из 3". |
| Expired | The editor still opens and exports existing projects. Claude actions show a calm inline banner in the Brain («Подписка закончилась — режиссёр отдыхает. Продлить»). It never blocks the timeline. |

The key field auto-formats and pastes in one go.

---

## 4. Agent presence: the snake

### 4.1 Choice

- **The default is the snake.** It is the brand, it's original, and tldraw Fairies shows that agent creatures are loved.
- Settings > Присутствие offers three options:
  - **Змея** (default).
  - **Курсор:** a lilac 16px pointer with a "Claude" name pill, Figma-style.
  - **Только подсветка:** outlines, ticks and the Agent bar only.
- Do not build a "Claude character" from Anthropic brand marks. The snake *is* Claude's embodiment in Gargona.

### 4.2 Anatomy

| Part | Spec |
|---|---|
| Head | A teardrop 10×7.5px, `--claude` fill, oriented along the path tangent. The eye is a 1.6px dot in `--bg-0`, and while gazing it becomes a 2px `--claude-ink` glint. |
| Jaw | The head's front is drawn as 2 arcs. "Open" separates them by 3px for 60ms: the bite. |
| Tongue | A forked 2-line stroke, 6px plus a 2px fork, `--claude-ink`, 1px. It flicks out and in over 140ms. |
| Body | 18 segments sampled every 5px of arc length from a head-position history ring of 256 points. Width tapers 5.5px→1.2px from head to tail, with alpha falling 1→0.35 toward the tail. The total length is about 90px, and 64px in compact mode. |
| Glow | A second, wider stroke under the body (+4px width, `--claude-glow`), drawn only while moving. canvas `shadowBlur` is not used. |
| Label | A DOM pill: glass, 24px tall, `--r-pill`, 12px text in `--fg-1` with a 6px lilac dot. It is offset 14px from the head, auto-flipped to stay in the viewport, holds at most 40 characters and is truncated with "…". |

### 4.3 States

| State | Visual |
|---|---|
| **Скрыта** | Claude is not working. The snake *is* the titlebar Coil. |
| **Думает** | It emerges from the Coil (about 300ms, unwinding along a short path) and coils up in the Brain header next to "Claude": a 20px coil that breathes (scale 1↔1.04 over 2.4s) and flicks its tongue every 5–8s at random. If the Brain is collapsed, it does this on the rail icon. |
| **Путь** | It travels to a target (§4.4). |
| **Действие** | It plays one choreography (§4.5). |
| **Ждёт вас** | It slithers to the approval card or question chips and coils beside them. The coil pulses its opacity at 0.6↔1. The Agent bar reads "Нужно ваше решение". After 10s idle, it plays a single tongue flick. A notification fires if the window is unfocused. |
| **Ошибка** | It recoils: the head snaps back 6px in 90ms and settles. The label reads e.g. «Не вышло: нет файла». There is no red flash. |
| **Готово** | It returns to the Coil with a "Готово" label for 1s. Touched clips keep their afterglow. |

### 4.4 Motion math

```ts
// Travel from P0 (current head) to P3 (target anchor)
dist = |P3 - P0|
duration = clamp(220 + 0.45 * dist, 260, 680) ms        // calm mode; fast mode × 0.6
// Arc: cubic Bezier, control points pushed perpendicular to the chord
n = normalize(perp(P3 - P0)) * sign(prefer side away from the user's pointer)
P1 = P0 + (P3-P0)*0.3 + n * 0.22*dist
P2 = P0 + (P3-P0)*0.7 + n * 0.12*dist
t = easeInOut(u)                                         // cubic-bezier(.65,0,.35,1)
// Slither: lateral sine on the path, faded at both ends
s = arcLength(t);  A = 3px * sin(π * t);  λ = 36px
head = B(t) + normal(B,t) * A * sin(2π * s / λ)
// Body: follow-the-leader. Push head into history every frame; render 18 samples at 5px arc spacing
```

- **Anchors.** Every target element carries a `data-pid` (`clip:<id>`, `track:<id>`, `viewer`, `inspector:<field>`, `note:<id>`, `card:<id>`).
- **Rects** are read once when the action is planned, then kept fresh from scroll and resize observers. Nothing reads layout per frame.
- **Avoid the user's pointer.** If the path passes within 56px of the pointer, flip the side of `n`. If the snake still comes within 56px, fade it to 35% opacity.
- **Queue compression:**

| Situation | Behavior |
|---|---|
| Normal | 1 action at a time. |
| More than 3 pending | Travel is 160ms and labels are suppressed except the last. |
| More than 8 pending, or events less than 100ms apart | **Sweep**: the snake goes to the centroid of the targets and all of them ink in with a 40ms stagger. Each later event still counts in the bar ("12 действий"). |
| Visual lag over 1.5s behind the engine state | **Dive**: it fades into the nearest hairline over 120ms and emerges at the latest target. |

### 4.5 Action choreographies

The engine state changes **instantly**. Every choreography is a visual replay made with FLIP from the cached "before" rects; it never holds back the real state.

| Action (engine event) | Choreography | Total |
|---|---|---|
| **Move or drag** (`timeline.moveClip`) | Arrive at the clip's left edge at header height. **Bite**: the head pushes 3px with the jaw open for 60ms. A ghost of the clip lifts (translateY −3px, scale 1.015, `--e-2`) over 120ms while the real clip at its destination stays hidden. The snake travels and the ghost follows with spring lag (k=0.22 per frame). **Drop**: the ghost settles into the destination rect over 160ms `--ease-out`, the real clip is revealed and the ghost removed. Clips moved by ripple shift with FLIP over 180ms. Then the afterglow. | 500–900ms |
| **Cut** (`splitClip`) | Arrive above the cut x. The head turns to point down (100ms). **Strike**: the head drops 8px in 70ms `--ease-strike`, and a 1px `--claude` line draws through the track height in 90ms. On impact, a 10px ring flashes (opacity 0.6→0, 220ms). The halves part by 3px each over 120ms and close again over 180ms. Label: «Разрезал · 00:12:08». | about 600ms |
| **Spawn** (`addClip`, `addText`, motion) | Slither along the track to the start time. The head **traces the clip outline**: for clips up to 320px wide it goes all the way round; wider clips get the top edge, then a fill sweep. The body follows the rectangle (240–420ms). The fill reveals left to right with `clip-path: inset()` over 200ms, then the thumbnail fades in over 120ms and the lilac tick appears. | 500–700ms |
| **Generate** (head job) | Spawn a placeholder clip (hatch plus "Higgsfield · 0 %"). A 1px lilac progress line runs along its bottom edge. The snake **lays it like an egg and leaves**. The Crown tick for that head stays lit, and on completion the placeholder plays a cross-dissolve of 240ms. | — |
| **Gaze** (`timeline_look`, `motion_look`, `notes_look`) | Travel to the viewer's top-left. **Viewfinder**: 4 L-brackets (14px, 1.5px, `--claude`) spring from the viewer corners inward by 8px over 200ms. The eye glints. A **scan line** (1px lilac with a 24px gradient trail) sweeps top to bottom in 420ms. Each sampled frame appears as a 48px thumbnail in a strip under the viewer, **petrified** (grayscale(1) contrast(1.3), 200ms) and then colored, then flies into the Brain filmstrip (320ms arc). **The user's playhead never moves.** | 800–1400ms |
| **Trim** | Bite the clip's edge handle, which turns lilac. The edge moves with the head and the clip width animates with FLIP over 220ms. | 400–600ms |
| **Text or caption edit** | Arrive at the text clip. The new label "types in" at 18ms per character (visually capped at 400ms). | ≤600ms |
| **Inspector parameter** | Travel to the field. A lilac underline draws in 120ms and the number tweens over 240ms. The field gets a "сделано Claude" tick for 30s. | about 500ms |
| **Resolve note** | Travel to the vermilion pin. The pin flips (rotateY over 180ms) into a lilac check, then fades over 600ms. Claude's reply appears in the note thread. | about 900ms |
| **Delete** | Bite. The clip shrinks to its center line (scaleY 1→0, 160ms `--ease-in`), and a 1px lilac dust line fades over 300ms. | about 400ms |
| **Undo by Claude** (checkpoint revert) | No travel. The timeline cross-fades over 160ms and the snake returns to the coil. | 160ms |

**Afterglow** on every touched clip: a 1px `--claude` inset outline plus a 6% `--claude-wash` fill, fading over `--d-afterglow` (1600ms). The 6px corner tick stays.

### 4.6 It never blocks the user

- The presence canvas has `pointer-events: none`. The label pill is the only interactive part: clicking it opens the matching Brain step.
- **The user always wins.** When the user starts a drag, trim, scrub or typing in a panel Claude is acting on:
  - Every running choreography jumps to its end state at once.
  - The snake waits at that panel's edge, coiled at 50% opacity, until the user has been idle for 800ms.
  - Engine commands are not paused by this; it only affects the visuals.
- **Esc pauses Claude.** It holds the Brain's tool loop at the next tool boundary through the bridge pause gate. The bar then reads "На паузе · Продолжить (Enter) · Отменить шаг".
- **"Взять управление" (Ctrl+Shift+Esc):** pause, then the snake retreats into the Coil and the Brain shows "Вы управляете. Скажите, когда продолжить".
- **Ctrl+Z during Claude's work** works normally. The snake shows "Отменено вами" and the plan step is marked ✕.
- **Off-screen targets.** The snake goes to the panel edge nearest the target and shows an edge arrow tag such as "→ 01:12". It **does not scroll your view.** Turn on **Следить** in the Agent bar to make the timeline and inspector follow Claude. While following, the window gets a 1px lilac frame.
- **When a modal, the palette or a menu is open,** presence hides (opacity 0, 120ms) and queued visuals compress into a sweep on close.

### 4.7 Agent bar and driving cues

```
┌─ ◉ Claude режет паузы · 3/7 ──── ⏸ Пауза Esc ── ✋ Взять управление ── ◎ Следить ── ⌄ ─┐
```

- Glass, 32px tall, `--r-pill`. It floats centered in the timeline toolbar row, or above the viewer in the Ревью layout.
- It appears with a 180ms slide-up when the first action starts and hides 2s after "Готово".
- A step counter and a 1px progress line run along its bottom.
- `⌄` collapses it to a 10px lilac dot.

**Panel driving border.** While Claude acts in a panel, the panel gets an inset 1px `--claude-line`.

### 4.8 Architecture and performance budget

```
engine 'activity' event {kind, ids, before?, after?, time}
   → PresenceDirector (queue, compression, user-yield, pause)
       → planAction(): resolve data-pid rects (cached), FLIP snapshots
       → Choreo timeline (pure functions of t)
           → SnakeRenderer: one <canvas id="presence"> (fixed, full window, DPR-aware)
           → DomFx: WAAPI on transform/opacity/clip-path (ghost, strike line, brackets, afterglow)
           → Label: one DOM pill, transform-positioned
```

- One rAF loop, running **only** while something animates. Idle means zero frames.
- **Budget:** at most 1.5ms of scripting per frame. The canvas draw is about 0.3ms: one path for the body, two for head and glow. No layout reads inside rAF and no animated `backdrop-filter`.
- `will-change` is applied only for the length of an action.
- Clear only the dirty bbox, the previous body bounds plus 16px.
- Target: 60fps at 2560×1440 on an integrated GPU, and at least 45fps under 6× CPU throttle.
- Pause everything when `document.hidden`.
- **Do not use GSAP for presence.** Presence uses WAAPI and rAF only, which keeps it out of the GSAP license question that affects the MOTION head.
- **Accessibility:** an `aria-live="polite"` region announces summarized actions («Claude разрезал talk.mp4 на 12 секунде»), throttled to 1 every 2s.

### 4.9 Reduced motion

`prefers-reduced-motion` or "Анимация: Сдержанная":
- No travel and no slither.
- The snake fades in at the target (120ms), the action becomes an instant outline plus label, and the afterglow stays at opacity 1 for 1s and then fades over 300ms.
- Gaze is shown as static brackets for 600ms.
- The intro becomes the static mark.

"Выкл" leaves only ticks, outlines and the Agent bar.

### 4.10 Cursor variant

A 16px lilac arrow with a 2px `--bg-0` outline and a "Claude" pill. It follows the same paths with a spring (no slither). It becomes a closed hand while dragging, a blade glyph while cutting and an eye glyph while gazing.

### 4.11 Easter egg

Click the idle coil 7 times quickly: for 1.2s it splits into a **gorgon crown**, 7 small snake heads fanning out of the coil (each the head primitive at 60%), then folds back. It shows once per session and is never shown in reduced motion.

---

## 5. Micro-interactions, copy, language

### 5.1 Micro-interactions

| # | Interaction | Spec |
|---|---|---|
| 1 | Button hover / press | bg up one step over 80ms. Press scale 0.98 over 60ms. The primary bone button goes to `--primary-hover`. |
| 2 | Focus | `:focus-visible` only: 2px `--you` ring, offset 1px, never on mouse focus. |
| 3 | Tooltip | 500ms delay the first time, 0ms for the next 1s. Label plus `Kbd`. 120ms fade. |
| 4 | Ctrl+K | See §3.4.1. Open over 200ms with `--spring-soft`, close over 120ms `--ease-in`. |
| 5 | Ctrl+Enter on any selection | An "Спросить Claude" popover (360px) anchored to the clip, shot, word or region, with the scope chip prefilled. Opens with a 160ms spring. |
| 6 | Tabs | The active pill slides with FLIP over 180ms. Content swaps instantly with no fade. |
| 7 | Panel resize | The handle hairline becomes a 2px `--you` line after 150ms of hover. Double-click resets. Live, no lag. |
| 8 | Panel collapse | `grid-template-columns` animates over 200ms `--ease-out`. Ctrl+J for Claude, Ctrl+\ for the side. |
| 9 | Clip drag | Lift over 120ms (`--e-2`). Snap guides are 1px `--you`, and on snap the guide flashes to full opacity for 80ms. Ghost overlap shows an insertion line. |
| 10 | Blade tool (C) | A full-height hairline follows the pointer, with a mono timecode tag above the ruler. |
| 11 | Scrubbing | The timecode tag is above the ruler. Audio scrub on Alt. |
| 12 | Timecode click | Becomes an input; type `1208` for 00:00:12:08 and press Enter to jump. |
| 13 | NumberScrub | Drag the label with an ew-resize cursor. Shift ×10, Alt ×0.1. Double-click to type. |
| 14 | HUD toast | Bottom-center, 32px, glass, auto-hides after 1.6s, and teaches a shortcut: «Разрезано · совет: C — лезвие». |
| 15 | Undo toast | «Отменено: разрез · Ctrl+Shift+Z — вернуть». Countdown hairline over 5s. |
| 16 | Note (N) | The pointer becomes a vermilion crosshair. Drag a region and a composer pops at the region. On Enter, the pin drops with `--spring-soft` over 200ms. |
| 17 | Window drag-over | A drop overlay: a dashed 16:9 ghost frame whose corners animate in over 160ms, with «Отпустите — импортирую 3 файла». |
| 18 | Import | Cards appear immediately with a 1px progress line. Waveforms draw in left to right as analysis completes. A background "Слух · 34 %" chip appears in the Media header. |
| 19 | Head job pips | Crown ticks pulse. Hover shows a popover with jobs, ETA, cost and Отменить. |
| 20 | Approve | The approval card collapses into the running plan step (height animates over 200ms). The cost is debited in the plan chip as a count-down tween. |
| 21 | Checkpoint revert | Timeline cross-fades over 160ms. Toast: «Вернул к 14:02 · Повторить». |
| 22 | Theme switch | View Transition cross-fade over 240ms. |
| 23 | Project card hover | Poster scrub by pointer x. The border goes to `--hair-3`. **No scale.** |
| 24 | Prompt bar | Lilac focus ring. URL paste becomes a chip over 160ms. Placeholder cycles while empty. |
| 25 | Minimize UI (Ctrl+.) | Panels slide out over 240ms and the transport floats. Press again to restore. |
| 26 | Inspector on selection change | Content swaps with no stagger; only an 80ms opacity cross-fade. |
| 27 | Loading | Static `--bg-2` skeleton blocks with no shimmer. The only moving hatch belongs to Claude's generation placeholders. |
| 28 | Export | Bone sweep line across the ruler and % on the Export button. On done, a 1-shot chime (optional). |
| 29 | Claude tick hover | Tooltip: «Изменено Claude · 14:03 · Откатить это». |
| 30 | Sounds (all off by default except "нужно решение") | Soft woody tick for the strike, low chime for done, two-note rise for "needs you". At most −24 LUFS, at most 1 per 400ms. |

### 5.2 Language

- **RU by default; EN in Settings and at onboarding step 1.**
- Use ICU MessageFormat for plurals: «1 клип / 3 клипа / 5 клипов».
- Numbers use a non-breaking thin space as the thousands separator in RU («1 240 кр.»), and decimals use a comma in RU and a point in EN. Timecode always uses colons and mono.
- The tone is a calm, competent director: no exclamation marks and no "Упс!". Claude speaks in the first person, past tense, in short phrases.
- Uzbek interface strings come later. Uzbek speech is already handled by EARS.

**Core strings:**

| Key | RU | EN |
|---|---|---|
| home.hero | Что снимаем сегодня? | What are we making today? |
| home.prompt.ph | Опишите идею или вставьте ссылку на ролик / Telegram-канал | Describe an idea, or paste a video or Telegram channel link |
| home.new | Новый проект | New project |
| home.fromIdea | Из идеи | From an idea |
| home.fromRef | По каналу или ролику | From a channel or video |
| home.template | Шаблон | Template |
| home.continue | Продолжить | Continue |
| mode.plan / mode.direct | План / Делать | Plan / Direct |
| agent.editing | Claude монтирует | Claude is editing |
| agent.pause / agent.take / agent.follow | Пауза / Взять управление / Следить | Pause / Take control / Follow |
| agent.needsYou | Нужно ваше решение | Needs your call |
| chat.checkpoint | Точка возврата · {time} | Checkpoint · {time} |
| chat.revert | Откатить | Revert |
| chat.approve | Одобрить | Approve |
| chat.verified / assumed / failed | Проверено / Допущение / Не вышло | Verified / Assumed / Couldn't do |
| chat.looked | Что я посмотрел | What I looked at |
| board.passport | Паспорт стиля | Style passport |
| board.useDirection | Взять как направление | Use as direction |
| heads.try | Попробовать: «{prompt}» | Try: “{prompt}” |
| heads.connect | Подключить | Connect |
| export.done | Готово · {size} · {dur} | Done · {size} · {dur} |

### 5.3 Empty states

Each empty state has a centered 32px line icon in `--fg-3`, a headline at `--t-lg`, one helper line in `--fg-2`, one primary action and at most one secondary action.

| Surface | RU | EN | Actions |
|---|---|---|---|
| Projects | **Здесь будут ваши проекты.** Начните с идеи — Claude соберёт первый черновик. | **Your projects will live here.** Start with an idea and Claude will cut a first draft. | Начать с идеи · Открыть пример |
| Viewer (empty project) | **Кадр пуст.** Перетащите видео — или попросите Claude начать. | **Nothing on screen yet.** Drop footage, or ask Claude to start. | 3 cards: Импорт · Из идеи · Шаблон |
| Timeline | Перетащите клип сюда или нажмите Ctrl+K. | Drag a clip here or press Ctrl+K. | (ghost lane) |
| Media | **Пока пусто.** Файлы, ссылка на ролик или генерация — всё сюда. | **Empty for now.** Files, a video link or a generation all land here. | Импорт · Набор примеров |
| Inspector | **Ничего не выбрано.** V — выбор · C — лезвие · Ctrl+Enter — спросить Claude | **Nothing selected.** V select · C blade · Ctrl+Enter ask Claude | — |
| Brain (fresh) | **Я Claude, ваш режиссёр монтажа.** Расскажите, что снимаем, — или выделите клип и нажмите Ctrl+Enter. | **I'm Claude, your editing director.** Tell me what we're making, or select a clip and press Ctrl+Enter. | Chips: «Шортс из интервью» · «Убери паузы» · «Найди лучший хук» · «Изучи мой канал» |
| Board brief | **Бриф — одна фраза:** о чём ролик и для кого. | **A brief is one sentence:** what it's about and who it's for. | Написать · Попросить Claude |
| References | **Покажите, что нравится.** Ролик, канал или картинка — Claude разберёт стиль для направления, а не для копии. | **Show what you like.** A video, channel or image: Claude breaks the style down for direction, not for copying. | + Ссылка · + Файл |
| Notes | **Заметок нет.** Нажмите N и обведите место в кадре. | **No notes.** Press N and circle a spot in the frame. | — |
| Heads (only built-in) | **Монтаж, моушн, слух и зрение — всегда с вами.** Подключите генерацию, и Claude сможет снимать с нуля. | **Edit, motion, ears and eyes are always on.** Connect a generator and Claude can shoot from scratch. | Подключить голову |
| Transcript (music) | **Это музыка — расшифровывать нечего.** Найти биты? | **This is music, so there's nothing to transcribe.** Find the beats? | Найти биты |
| Search no results | Ничего по «{q}». Спросить Claude? | Nothing for “{q}”. Ask Claude? | Спросить Claude |
| Claude offline | **Режиссёр не на связи.** Монтаж работает, Claude подключится, когда вернётся. | **The director is offline.** Editing works; Claude reconnects when it's back. | Проверить подключение |

---

## 6. Website for the Gargona subscription

### 6.1 Direction

The site is the app's window: Basalt, dark-first, with the same tokens.

- **It stands out among the dark competitor sites through three things:**
  - Unbounded Cyrillic headlines.
  - One choreographed snake path on scroll.
  - Real product footage edited in Gargona.
- **Pricing is the one light section.** It uses the light theme tokens ("деньги — при дневном свете"), signaling honesty.
- **Fonts:** Unbounded Variable for headlines (600, −0.02em), Inter Variable for body (17/28 on site), and JetBrains Mono only for timecodes inside the product footage. All are self-hosted, with no Google Fonts calls, which helps RU network conditions.
- **Motion:** GSAP 3.15 with ScrollTrigger is fine on the site. There is one snake path and one load stagger, and everything else is static. With `prefers-reduced-motion`, the snake is a static drawn line.

### 6.2 Structure

```
┌ ◉ GARGONA  от ARTIFICIUM        Возможности  Как это работает  Цены  FAQ  Канал ↗     [Попробовать 7 дней] ┐
│                                                                                                            │
│   Вы — режиссёр.                                                                                           │
│   Монтирует змея.                       ← Unbounded 600, 72/76 desktop, 40/44 mobile                       │
│   Gargona — студия, где Claude сам собирает ролик: от идеи и референсов до экспорта.                       │
│   Вы видите каждое его движение и можете перехватить в любой момент.                                       │
│   [Попробовать 7 дней]  [⊞ Скачать для Windows · v1.0 · 140 МБ]                                            │
│   Работает на вашей подписке Claude                                                                        │
│  ┌────────────────────────────────────────────────────────────────────────────────────────────────────┐    │
│  │  REAL APP FOOTAGE (AV1/H.264 loop, 16:10): the snake bites, drags, cuts, a red note gets resolved  │    │
│  │                                                                    Сделано в Gargona ◉            │    │
│  └────────────────────────────────────────────────────────────────────────────────────────────────────┘    │
│      ╲ the snake exits the footage window here and becomes the page's left-margin progress line            │
├────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ 01 Головы — одна студия вместо шести подписок                                                              │
│   Crown diagram + row of head cards (Монтаж, Моушн, Слух, Зрение, Higgsfield, ElevenLabs, GPT Image,       │
│   Tripo, Blender). Hover = 2 s loop of that head's output. Monochrome provider glyphs.                     │
│ 02 Как это работает   (the snake line runs past 4 steps; each step lights as it passes)                    │
│   Бриф → Раскадровка → Сборка → Заметки на кадрах. Each step = real UI crop, not illustration.             │
│ 03 Изучает, а не копирует                                                                                  │
│   Interactive demo: a channel link → Паспорт стиля animates in → three original approaches.                │
│ 04 Сделано в Gargona — ролики нашего Telegram-канала (vertical video rail, click = play with sound)        │
│ 05 Честно о соседях — table vs CapCut, Descript, Runway, Higgsfield: words, not checkmarks                 │
├──────────────────────────── LIGHT SECTION (light tokens) ─────────────────────────────────────────────────┤
│ 06 Цены          [Месяц │ Год −30 %]          [₽ │ сум │ $]                                              │
│  ┌──────────────┐  ┌───────────────────────┐  ┌──────────────┐                                             │
│  │ Проба        │  │ Pro            ◉ coil │  │ Pro · год    │   ← the scroll snake ends coiled           │
│  │ 0 ₽ · 7 дней │  │ 1 290 ₽ / мес         │  │ 10 900 ₽     │     on the Pro card                        │
│  │ Всё как в Pro│  │ Все головы, обновления│  │ = 908 ₽/мес  │                                            │
│  │ [Начать]     │  │ [Оформить]            │  │ [Оформить]   │                                            │
│  └──────────────┘  └───────────────────────┘  └──────────────┘                                             │
│  Карта РФ · СБП · Telegram Stars · Крипта · PayPal       Нужна своя подписка Claude (Pro или Max).         │
│  Feature table in words: «Включено / Нет». JSON-LD Product + FAQPage.                                      │
├────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ 07 FAQ (accordion): нужна ли подписка Claude · только Windows? · как отменить · возвраты · оплата из        │
│    Узбекистана · работает ли офлайн · что с моими файлами (всё локально)                                   │
│ Footer: оферта · политика ПДн · Наш Telegram-канал · бот · © 2026 ARTIFICIUM                               │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**The single choreographed moment.**
- The snake leaves the hero footage window at its bottom-left and becomes a 1.5px lilac line in the left margin. Its head marks scroll progress through sections 01–05.
- In Pricing, it coils around the Pro card's corner (the coil mark) and stops.
- On mobile, the line runs at the left edge, 12px in.

Prices are hypotheses for the owner to validate (990–1 490 ₽ range). The currency toggle recalculates from a server table, not live FX.

### 6.3 Account page (кабинет)

```
┌ ◉ GARGONA ─────────────────────────────────────────────────── @nick ▾ ┐
│ Обзор        ●  │  ┌─────────────────────────┐  Pro · активна            │
│ Устройства      │  │ MEMBER CARD (§6.4)      │  Продление 11 ноября      │
│ Платежи         │  │                         │  через Tribute            │
│ Загрузки        │  └─────────────────────────┘  [Управлять подпиской ↗]  │
│ Ключи           │                                [Открыть в Gargona]     │
│ Привязки        │  Устройства 1 из 3 · Последняя загрузка v1.0.3         │
│                 │  ─────────────────────────────────────────────────     │
│                 │  Что нового в 1.0.3  · Змея теперь умеет…             │
└─────────────────┴────────────────────────────────────────────────────────┘
```

Left rail 232px, the same dimmed-rail rule as the app. Pages:

| Page | Contents |
|---|---|
| Обзор | Member card, plan, renewal date, provider link, deep link `gargona://`. |
| Устройства | Name, last check, "Отозвать". |
| Платежи | Date, amount, method, receipt link. |
| Загрузки | Installer and release notes. |
| Ключи | "Ввести ключ", plus issued GRG keys. |
| Привязки | Telegram and email. |

Rows are 44px with `--hair-1` dividers. Status words go with dots. The only lilac is the coil.

### 6.4 Member card (shared by onboarding, app and site)

- **Size and surface:** 340×214 (credit-card ratio). `--r-lg`, a stone gradient `#151514 → #0A0A09`, a 2% noise texture and `--e-2`.
- **Front:**
  - Top-left: the embossed coil, a 1px `--hair-3` stroke with a lilac eye.
  - Top-right: «GARGONA» in Unbounded 500 at 10px, +0.2em.
  - Center: «№ 0412» in Unbounded 600 at 28px.
  - Bottom row: «@nick», «Gargona Pro», «с октября 2026» in Inter 12px `--fg-2`.
- **Specular edge:** a 1px lilac highlight along the top edge follows the pointer angle, done with a CSS conic-gradient mask. It is static under reduced motion.
- **Export:** a 2× PNG for "Поделиться в Telegram", carrying a referral deep link into the channel. This is free marketing for the channel.

---

## 7. Implementation notes

1. **Tokens first.** Create `tokens.css` with §2 verbatim, put the theme on `<html>`, and add the fontsource imports. Replace the `.app[data-theme]` overrides. Light theme, z-scale and the layout clamps fix five P1 audit findings at once.
2. **Primitives.** Build Button, IconButton, Kbd, Pill/Badge (18px variants), Field, NumberScrub, Select (custom, never truncating its value), Segmented, Toggle, Tabs, PanelSection, Card, Popover, Sheet, Toast/HUD and EmptyState. Board, Heads, Inspector, Export and Settings use only these.
3. **Brand.** Build the Coil SVG plus a Crown component (props: heads[], running[]), the intro sequence, and the titlebar.
4. **Home route.** Add a view in `App.tsx`: Dashboard, the new-project popover, prompt-to-Brain, recent projects (poster plus scrub frames cached on save), and Activation.
5. **Presence.** Add `src/renderer/presence/` (Director, SnakeRenderer, DomFx, Label), the `data-pid` anchors in Timeline, Preview, Inspector, Board and Notes, the Agent bar, and the bridge pause gate.
6. **Brain.** Plan cards, checkpoints persisted in the project, approval cards with cost, the filmstrip proof, option chips, the verified/assumed/failed footer, `/` and `@`, and Plan/Direct.
7. **Onboarding** and the snake-guided tour, keyed on `prefs.welcomed`, which is already in `store.ts` but unused.
8. **Website** after the app tokens stabilize, reusing `tokens.css` and the Coil.

Visual regression: add a dark/light screenshot pair per screen at 1280×800 and 1920×1080 to `test/studio-ui.mjs`, so the audit's breakages (white-on-white text, overflow, rails) can't come back.