# Gargona design system v1: «Взгляд» (GAZE)

Status: approved direction for S3–S7. This file is the single source of truth for the visual language, tokens, components, screens, agent presence, copy and the Gargona subscription website. When code and this file disagree, this file wins, unless a measured accessibility or performance problem says otherwise. In that case, fix this file in the same commit.

## Кратко (для владельца)

- Победило направление **C «Взгляд»**: тёмный «кинозал», где самое яркое на экране — ваш кадр. Хром спокойный и графитовый. Лиловый означает Claude, красно-оранжевый — ваши заметки, белый — ваши действия. Других цветов в интерфейсе нет.
- Из **A «Базальт»** взяли рабочую дисциплину: раскладки, контрольные точки, уровни разрешений, «корону» голов на логотипе и сам образ змеи (укус, удар-разрез, возвращение в логотип).
- Из **B «Террариум»** взяли тёплый онбординг для блогеров («Что вы снимаете?», «Покажите ваш канал»), карточку участника, кольцо-уробороса для дней подписки и понятный лист нового проекта.
- Присутствие Claude — **змея**: светящаяся лиловая линия с головой и вертикальным зрачком. Она ползёт к клипу, кусает и переносит его, «жалит» в месте разреза, рисует новые клипы, смотрит на кадр. Пока Claude свободен, она свёрнута в логотип. Параллельные задачи голов видны как ответвления. В настройках змею можно заменить курсором, оставить только подсветку или выключить.
- Шрифты: Inter для интерфейса, Unbounded для «голоса бренда», JetBrains Mono только для таймкода. Все три уже лежат в проекте и поддерживают кириллицу и узбекскую латиницу.
- Сайт подписки Gargona использует ту же систему: тёмная сцена, живое видео продукта в первом экране, тарифы, вход через Telegram, кабинет с картой участника. Оплата идёт через страницу провайдера.

---

## 1. Verdict

### 1.1 Scores

Each criterion is scored from 1 to 10. Scores were given after reading all three proposals against the current app (screenshots in `scratchpad/s1/ui-audit`), the bundled fonts, the renderer CSP and the competitor measurements in `scratchpad/s1/site-research/site-measurements.json`.

| Criterion | A «Basalt» | B «Terrarium» | C «Gaze» |
|---|---|---|---|
| Distinctiveness vs Higgsfield, CapCut, Descript, Runway, Adobe | 7 | 6 | **9** |
| Usability for multi-hour editing sessions | **9** | 6 | 8 |
| Beauty and premium feel | 8 | 7 | **9** |
| Brand fit (gorgon with many heads; Russian/Uzbek creators; sold through a Telegram channel) | 8 | 7 | **9** |
| Feasibility (Electron + React + plain CSS, no heavy libraries) | **9** | 7 | 7 |
| Accessibility (AA contrast, keyboard, reduced motion) | **9** | 7 | **9** |
| **Total (of 60)** | **50** | **40** | **51** |

### 1.2 Rationale

**A «Basalt»** is the most operable proposal. It specifies clamp-based layout tokens, breakpoints, a single z-scale, permission tiers, checkpoints, a «Сделано Claude» marker on inspector fields, research cards for YouTube and Telegram, and a coach tour led by the snake. It is also the calmest for an eight-hour session. Its weakness is identity: without the snake it reads as one more Linear- or Resolve-style dark tool. Its warm stone neutrals (hue 80°) tint the chrome slightly yellow next to footage, and it adds lucide-react, a dependency we do not need. Its literal snake (strike, bite, coil back into the mark) is the strongest *character* idea of the three, and the owner asked for a snake.

**B «Terrarium»** has the warmest voice for bloggers who are not professional editors. The best parts are the onboarding questions («Что вы снимаете?», «Покажите ваш канал»), the New Project sheet with platform names under each format, «Инструкции студии», the holographic member card and the ouroboros progress ring. The base is wrong for a video tool, for four reasons:
- Lime as the primary colour on near-black is Higgsfield's signature, so the product would look like a Higgsfield skin.
- Plum-tinted chrome and five saturated track colours compete with the footage.
- Pill buttons and radii up to 28px cost density.
- It puts glass on eight kinds of layer over playing video, which is expensive.

Its light theme also needs a second "lime ink" token because lime fails as text. Finally, «ok» is in the lime family, so "approved" and "primary action" share a colour.

**C «Gaze»** has the best single idea: the agent is *light* in a dark screening room. Its rules make that work:
- A strict light hierarchy, so the frame is always the brightest thing.
- Islands on a void.
- A slit-pupil motif.
- "Lights down" during playback.
- An ambient glow from the frame.
- The Style Dossier, which is the best reference UX of the three.
- Forked strands for parallel heads, which turns "many heads" into something you can see happen.

All of its text colours are AA and were computed. Its weaknesses:
- The Claude island runs full height in every layout, which steals timeline width while editing.
- Lights-down and the ambient glow are on by default everywhere.
- 560ms grid animations and a `filter: brightness()` push on modal open risk jank over video.
- The S-shaped mark loses the G of Gargona.
- An abstract filament alone does not satisfy "a snake that visibly drags clips".

### 1.3 Winner and grafts

**Winner: C «Gaze»**, kept as the base: tokens, light hierarchy, islands, slit motif, Style Dossier and strands. The final system fixes C's weaknesses with ideas from A and B:

| Idea | Source | Where it lives in v1 |
|---|---|---|
| The strand gets a real snake body and head; behaviours bite, strike (cut), ink (create), gaze, coil back into the mark | A + C | §6 Presence |
| Crown: ticks around the titlebar mark, one per head, lit while that head works | A | §3.10, §5.5 |
| Timeline spans the full width in «Монтаж»; the full-height Claude island exists only in «Создание» | A | §5.5 |
| Clamp layout tokens, breakpoints, z-scale, React-computed collapse | A + C | §3.6 |
| Permission tiers, approval gates, auto-approve under N credits | A | §5.6 |
| Lilac marker on inspector fields Claude changed, showing before and after | A | §4.9 |
| Research cards (watched-segments strip for YouTube, posts read for Telegram) | A | §5.4, §5.6 |
| Coach tour led by the snake, with a spotlight cut-out | A + B | §5.2 |
| "Petrified" frames: frames Claude looked at fly to the chat in greyscale and regain colour | A + B + C | §6.3 |
| Onboarding questions «Что вы снимаете?» and «Покажите ваш канал» (background style study) | B | §5.2 |
| Format tiles with platform names; one New Project sheet | B + C | §5.4 |
| «Инструкции студии» (persistent editing preferences for Claude) | B | §5.6, §5.12 |
| Member card with pointer tilt and a share-to-Telegram PNG | B + C | §5.2, §5.13, §8 |
| Ouroboros ring for days left | B | §5.3 |
| Heads status as slit-eye states (open, half, closed) | B + C | §5.8 |
| Human time by default, Pro timecode on toggle | B | §3.5 |
| «Пауза, а не стоп»: Esc pauses and the remaining steps become editable | B | §5.6 |
| Lights-down and ambient glow as limited, opt-out signatures | C, limited | §5.5 |
| Mark redrawn as a G-coil with a slit-pupil head (rendered and checked) | A + C | §3.10 |

---

## 2. Final concept

**Name:** «Взгляд» / Gaze. **Brand line:** «Много голов. Один взгляд.» (EN: *Many heads. One gaze.*)

Gargona is a dark screening room. The frame is the brightest and most saturated thing on screen. The chrome is calm graphite that recedes. Claude is present as a living lilac line: a snake that leaves its nest in the logo, travels across the docked islands, bites a clip and carries it, strikes where it cuts, inks new clips into existence and opens a vertical-slit eye over the frame it checks. The gorgon's gaze turns motion into stone, and a frame is exactly that. Claude's looks at frames are therefore the brand's hero moment, and the proof that the work was verified.

### 2.1 Light hierarchy (non-negotiable)

1. **Footage**: the brightest and most saturated pixels.
2. **Claude**: lilac light (`--agent`), only where Claude acts or acted.
3. **Creator notes**: vermilion ink (`--note`), only where a human marked the frame.
4. **Chrome**: graphite, `--text-*` and `--line-*`. It dims further ("lights down") while you watch.

### 2.2 Meaning colours (the only chromatic UI colours)

| Colour | Means | Never used for |
|---|---|---|
| Paper white `--accent` (ink-black in light theme) | **You**: primary actions, selection, playhead, snap guides, focus | decoration |
| Lilac `--agent` | **Claude** did or is doing this: the snake, afterglow, approvals, plan progress, Claude's marks | user selection, links, hover, "info" |
| Vermilion `--note` | **The creator's hand**: note pins, note regions, ink loops, the record dot | errors, fills of destructive buttons |

State colours (`--ok`, `--warn`, `--danger`) always come with an icon and text. Track colours appear only as a 2px stripe, the track-header stripe, icons and waveforms, never as full clip fills.

### 2.3 The gorgon without kitsch

There are no scales, Medusa faces, meanders, columns, stone textures or reptile green. The myth appears only as function:

1. **The Coil (mark).** One tapered stroke coiled into a **G**. Its crossbar ends in a head with a vertical slit pupil. When Claude is idle, the snake *is* the mark.
2. **The Crown.** Short ticks around the titlebar mark, one per connected head. A tick lights lilac while its head works.
3. **The Strike.** A cut is a fang strike: one lilac hairline drawn top to bottom.
4. **The Gaze.** When Claude looks, a slit opens over the viewer and viewfinder brackets snap onto the frame. The frames it looked at "petrify" (greyscale) and fly to the chat as proof.
5. **Strands.** Each parallel head job forks a thin strand from the snake's body, with that head's glyph at its tip.
6. **Ouroboros.** The ring for subscription days left: a ring whose end carries the head.

There is at most one serpent motif per screen region, and the copy has no serpent puns.

### 2.4 Principles

1. **The frame wins.** No chrome colour is more saturated than the footage.
2. **Calm by default, alive when Claude works.** The workspace has no idle animation except the snake's slow breathing in the nest, which is off in reduced motion.
3. **Show, then tell.** Claude's actions are visible on the canvas *and* listed in the Brain. Neither one replaces the other.
4. **The user is never blocked.** The snake illustrates edits that are already applied. It never delays a command or captures input.
5. **One key that works everywhere.** Select anything and press Ctrl+Enter to ask Claude about it. Ctrl+K does everything else.
6. **Russian first.** Every fixed width is sized for Russian (about 25–30% longer than English). Uzbek in Latin script (with ʻ U+02BB) is supported in fonts and in the layout.
7. **Docked, not floating.** Islands are fixed and resizable. Only HUDs and Stage mode float.
8. **Accessible by construction.** AA contrast is computed, every function is reachable by keyboard, and reduced motion and reduced transparency are honoured.

---

## 3. Foundations

### 3.1 Architecture

- **One file of tokens:** `src/renderer-next/styles/tokens.css` (with `fonts.css` and the `g-*` kit in `ui.css`), imported first by `src/renderer/main.tsx`. The old Folio `styles.css` / `studio.css` were removed in S4b; the viewer's engine layers live in `src/renderer/ws/legacy.css`, and each workspace area has its own stylesheet in `src/renderer/ws/*.css`. Components use tokens only; there are no raw hex values in component CSS.
- **Themes on `<html>`, not on `.app`:** `<html data-theme="dark|light" data-contrast="normal|high|focus" data-motion="full|reduce" data-transparency="full|reduce" data-density="s|m|l">`. Portals, modals and the palette inherit them. `html, body { background: var(--bg-0); color: var(--text-1); }` is declared once. This fixes the audit bug where the light theme rendered white text on white.
- **Theme «Как в системе»:** JavaScript sets `data-theme` from `matchMedia('(prefers-color-scheme: dark)')` and listens for changes.
- **Window background:** when the main process creates the BrowserWindow, it reads the saved theme and sets `backgroundColor` to `#08080A` (dark) or `#E8E7E3` (light). This removes the blank `#0b0b0c` boot frame.
- **Title bar:** use a frameless window with `titleBarStyle: 'hidden'` and `titleBarOverlay: { color: <--bg-0 hex>, symbolColor: <--text-2 hex>, height: 44 }`. Call `win.setTitleBarOverlay()` again on theme change.
- **Migration:** done — the Folio names and aliases are gone (S4b).

(The Folio migration aliases were deleted at the end of S4.)


### 3.2 Colour tokens (paste-ready)

```css
/* src/renderer/tokens.css · Gargona «Взгляд» v1 */
:root,
:root[data-theme="dark"] {
  color-scheme: dark;

  /* surfaces: depth by lightness only (base hue 270°, chroma ≈ 0.006) */
  --bg-0: #08080A;   /* void: window floor, 6px gutters between islands */
  --bg-1: #0F0F12;   /* islands (panels), sheets, dialogs */
  --bg-2: #16161A;   /* raised: inputs, cards, composer, project cards */
  --bg-3: #1D1D22;   /* hover, menus, popovers, user chat bubble */
  --bg-4: #26262C;   /* pressed, selected row, active segment, tooltip */
  --bg-5: #303037;   /* slider track, scrollbar thumb, kbd on --bg-3 */
  --stage: #000000;  /* viewer letterbox: dark in BOTH themes */
  --scrim: rgba(0, 0, 0, .62);

  /* glass: floating layers only (§3.8) */
  --glass: rgba(22, 22, 27, .84);
  --glass-edge: rgba(255, 255, 255, .10);
  --glass-blur: blur(20px) saturate(1.4);

  /* hairlines */
  --line-1: rgba(255, 255, 255, .06);  /* separators inside islands */
  --line-2: rgba(255, 255, 255, .10);  /* inputs, cards, island edge */
  --line-3: rgba(255, 255, 255, .18);  /* hover borders, clip borders, splitter pill */
  --hi: inset 0 1px 0 rgba(255, 255, 255, .045); /* top light edge of raised surfaces */

  /* text */
  --text-1: #EDEDF0;  /* primary */
  --text-2: #A6A6B0;  /* secondary, default icons */
  --text-3: #8F8F9A;  /* meta, placeholders, section labels (AA on bg-0..bg-4) */
  --text-4: #50505A;  /* disabled and decorative ONLY, never readable content */

  /* YOU: paper */
  --accent: #EDEDF0;        /* primary button fill */
  --accent-hover: #FFFFFF;
  --on-accent: #0B0B0C;     /* 16.8:1 */
  --select: #EDEDF0;        /* selection ring, playhead, snap guide */
  --focus: #EDEDF0;
  --focus-ring: 0 0 0 2px var(--bg-0), 0 0 0 3.5px var(--focus);

  /* CLAUDE: lilac */
  --agent: #B6A8FF;         /* text, glyphs, strokes on dark (8.0–9.6:1) */
  --agent-core: #8E74FF;    /* snake core, filled agent buttons */
  --agent-deep: #4B3BB0;    /* pressed agent button, gradient start */
  --on-agent: #0B0B0C;      /* text on --agent-core: 5.7:1 */
  --agent-soft: rgba(182, 168, 255, .12);  /* running chips, driving tint, default option chip */
  --agent-line: rgba(182, 168, 255, .55);  /* afterglow ring, Claude signature underline */
  --agent-glow: rgba(142, 116, 255, .42);  /* additive glow (dark only) */
  --agent-blend: lighter;                  /* canvas composite for the snake glow */

  /* CREATOR NOTES: vermilion */
  --note: #FF5F45;          /* text and strokes on chrome (5.0–6.7:1) */
  --note-fill: #FF5F45;     /* pin and tag fills; they sit on the dark stage in both themes */
  --on-note: #0B0B0C;       /* text on a note tag: 6.5:1. Never white (3.0:1) */
  --note-soft: rgba(255, 95, 69, .14);

  /* states: always icon + text */
  --ok: #3DD68C;     --ok-soft: rgba(61, 214, 140, .12);
  --warn: #FFA24A;   --warn-soft: rgba(255, 162, 74, .12);
  --danger: #FF4D6A; --danger-soft: rgba(255, 77, 106, .12);

  /* tracks: stripe, header stripe, icons, waveforms */
  --trk-video: #6F9CFF;
  --trk-image: #A3BDFF;
  --trk-audio: #3FCF9E;
  --trk-text: #F2C14E;
  --trk-motion: #E9E4D4;    /* bone: no hue collides with lilac, vermilion or crimson */
  --lane: #0C0C0F;
  --lane-alt: #0E0E11;
  --clip: #1A1A1F;
  --clip-hover: #202026;
  --wave-alpha: .7;
  --thumb-alpha: .85;
  --clip-label-scrim: linear-gradient(180deg, rgba(0,0,0,.62) 0, rgba(0,0,0,0) 22px); /* only over thumbnails */

  /* patterns: each has ONE meaning */
  --hatch-remove: repeating-linear-gradient(135deg, transparent 0 3px, rgba(255,255,255,.12) 3px 4px); /* "will be removed" */
  --hatch-agent: repeating-linear-gradient(135deg, transparent 0 5px, rgba(182,168,255,.22) 5px 7px);  /* "Claude is generating here" (animated) */

  /* brand moments only: intro, member card, activation, website */
  --gaze-gradient: linear-gradient(115deg, #4B3BB0 0%, #8E74FF 38%, #B6A8FF 68%, #EDEDF0 100%);

  /* elevation (§3.8) */
  --e-1: var(--hi), 0 0 0 1px var(--line-1);
  --e-2: 0 12px 32px -8px rgba(0,0,0,.60), 0 0 0 1px var(--line-2), inset 0 1px 0 rgba(255,255,255,.06);
  --e-3: 0 40px 120px -24px rgba(0,0,0,.80), 0 0 0 1px var(--line-2);
  --e-agent: 0 0 0 1px var(--agent-core), 0 0 28px -6px var(--agent-glow);
}

:root[data-theme="light"] {
  color-scheme: light;
  --bg-0: #E8E7E3; --bg-1: #F6F5F2; --bg-2: #FFFFFF; --bg-3: #EEEDE9; --bg-4: #E3E2DD; --bg-5: #D3D2CC;
  --stage: #0B0B0C;                      /* still dark: colour judgement */
  --scrim: rgba(20, 20, 24, .40);
  --glass: rgba(250, 250, 248, .86); --glass-edge: rgba(20, 20, 30, .10);
  --line-1: rgba(20, 20, 30, .07); --line-2: rgba(20, 20, 30, .12); --line-3: rgba(20, 20, 30, .22);
  --hi: inset 0 1px 0 rgba(255, 255, 255, .7);
  --text-1: #141416; --text-2: #4A4A52; --text-3: #5F5F6B; --text-4: #A2A2AA;
  --accent: #141416; --accent-hover: #000000; --on-accent: #F6F5F2;
  --select: #141416; --focus: #141416;
  --agent: #5A40E0; --agent-core: #6E55F2; --agent-deep: #3A2A9E; --on-agent: #FFFFFF;
  --agent-soft: rgba(90, 64, 224, .10); --agent-line: rgba(90, 64, 224, .50); --agent-glow: rgba(110, 85, 242, .28);
  --agent-blend: source-over;
  --note: #B3311A; --note-fill: #FF5F45; --on-note: #0B0B0C; --note-soft: rgba(179, 49, 26, .10);
  --ok: #0E6B41; --ok-soft: rgba(14, 107, 65, .10);
  --warn: #8F5108; --warn-soft: rgba(143, 81, 8, .10);
  --danger: #B51C3A; --danger-soft: rgba(181, 28, 58, .10);
  --trk-video: #2A5BCC; --trk-image: #4F6FB8; --trk-audio: #0F7656; --trk-text: #836100; --trk-motion: #3A3A40;
  --lane: #EFEEEA; --lane-alt: #EBEAE6; --clip: #E4E3DE; --clip-hover: #DCDBD5;
  --wave-alpha: .85; --thumb-alpha: 1;
  --hatch-remove: repeating-linear-gradient(135deg, transparent 0 3px, rgba(20,20,30,.14) 3px 4px);
  --hatch-agent: repeating-linear-gradient(135deg, transparent 0 5px, rgba(90,64,224,.18) 5px 7px);
  --e-1: var(--hi), 0 0 0 1px var(--line-2);
  --e-2: 0 12px 32px -8px rgba(20,20,40,.16), 0 0 0 1px var(--line-2);
  --e-3: 0 40px 120px -24px rgba(20,20,40,.22), 0 0 0 1px var(--line-2);
  --e-agent: 0 0 0 1px var(--agent-core), 0 0 20px -6px var(--agent-glow);
}

/* Anything drawn ON the stage (transport HUD, note tags, viewer brackets) is always "dark room" */
.on-stage {
  --glass: rgba(22, 22, 27, .84); --glass-edge: rgba(255, 255, 255, .10);
  --text-1: #EDEDF0; --text-2: #A6A6B0; --text-3: #8F8F9A;
  --line-2: rgba(255, 255, 255, .10); --line-3: rgba(255, 255, 255, .18);
  --agent: #B6A8FF; --accent: #EDEDF0; --on-accent: #0B0B0C; --select: #EDEDF0;
}

/* Contrast: High */
:root[data-contrast="high"] {
  --line-1: rgba(255,255,255,.22); --line-2: rgba(255,255,255,.32); --line-3: rgba(255,255,255,.45);
  --text-3: var(--text-2); --glass: var(--bg-3); --glass-blur: none;
  --focus-ring: 0 0 0 2px var(--bg-0), 0 0 0 4px var(--focus);
}
:root[data-theme="light"][data-contrast="high"] {
  --line-1: rgba(20,20,30,.22); --line-2: rgba(20,20,30,.32); --line-3: rgba(20,20,30,.50);
}
/* Contrast: Focus (low-contrast chrome for long review/grading sessions) */
:root[data-contrast="focus"] { --bg-1: #0B0B0D; --bg-2: #121215; --text-2: #8F8F9A; --line-2: rgba(255,255,255,.07); }
:root[data-theme="light"][data-contrast="focus"] { --bg-1: #F0EFEC; --text-2: #5F5F6B; --line-2: rgba(20,20,30,.08); }

/* Reduce transparency (setting or OS) */
:root[data-transparency="reduce"] { --glass: var(--bg-3); --glass-blur: none; }
@media (prefers-reduced-transparency: reduce) { :root:not([data-transparency="full"]) { --glass: var(--bg-3); --glass-blur: none; } }
```

### 3.3 Contrast (computed, WCAG 2.x)

Computed with `scratchpad/s1/design-judge/contrast.mjs` and `c2.mjs` (sRGB luminance). Text needs at least 4.5:1, UI marks at least 3:1.

| Token | Dark: worst / best over bg-0…bg-4, lane, clip | Light: worst / best | Use |
|---|---|---|---|
| `--text-1` | 12.9 / 17.1 | 14.2 / 18.4 | all text |
| `--text-2` | 6.2 / 8.3 | 6.8 / 8.8 | secondary |
| `--text-3` | 4.70 / 6.3 | 4.85 / 6.3 | meta (AA everywhere, including bg-4) |
| `--text-4` | 1.9 / 2.5 | 2.0 / 2.5 | disabled only |
| `--agent` | 7.2 / 9.6 | 4.99 / 6.5 | Claude text and glyphs |
| `--note` | 5.0 / 6.7 | 4.80 / 6.2 | note text on chrome |
| `--ok` / `--warn` / `--danger` | ≥8.0 / ≥7.5 / ≥4.67 | ≥5.06 / ≥4.83 / ≥5.07 | with icon |
| Tracks (marks) | ≥5.6 | ≥3.7 | stripes, icons, waves |
| `--on-accent` on `--accent` | 16.8 | 16.9 | primary button |
| `--on-agent` on `--agent-core` | 5.7 | 4.95 (white) | Approve and Run buttons |
| `--on-note` on `--note-fill` | 6.5 | 6.5 | note tags |
| `--text-1` on stage glass over a pure white frame | 9.5 | n/a (stage HUD is dark in both themes) | transport HUD |
| `--text-2` on stage glass over a pure white frame | 4.62 | n/a | HUD secondary |

Rules:
- White text on vermilion is forbidden (3.0:1).
- Lilac text on `--agent-soft` passes (7.6 dark, 4.8 light).
- `--text-4` never carries information.

### 3.4 Colour rules

- **Lilac is Claude only.** Selection, hover, links and "info" are never lilac. Links are `--text-1` with an underline on hover.
- **Primary buttons are paper** (white in dark, ink in light). There is one primary button per surface. The chrome has no brand-coloured CTA.
- **Claude-made or Claude-changed clips are not filled lilac.** They carry the signature underline and get an afterglow when they have just changed (§4.10).
- **Errors are never red fills on the canvas,** so they are never confused with notes. Destructive buttons use danger-coloured text and outline, never a filled red.
- **The ambient frame glow (§5.5) is the only decorative colour,** and it comes from the user's own footage.

### 3.5 Typography

Families. All are bundled (`@fontsource-variable/*` 5.3.0, already in `dependencies`) and all cover Cyrillic, Cyrillic-ext (Uzbek ў қ ғ ҳ) and U+02BB `ʻ`. The CSP allows fonts only from `'self'`, so never load web fonts from a CDN.

```ts
// src/renderer/main.tsx (first lines)
import "@fontsource-variable/inter/opsz.css";     // 'Inter Variable', wght 100–900 + opsz 14–32
import "@fontsource-variable/unbounded";          // 'Unbounded Variable', wght 200–900
import "@fontsource-variable/jetbrains-mono";     // 'JetBrains Mono Variable'
```

| Family | Role | Rules |
|---|---|---|
| **Inter Variable** (opsz, so it turns into the Display cut at 20px and up) | All UI and reading text | `font-optical-sizing: auto; font-feature-settings: "cv11", "ss01";` |
| **Unbounded Variable** | Brand voice: wordmark, intro, the Home question, onboarding and activation titles, hero empty states, member card, website headlines | **Never below 24px, never inside working panels, never on buttons.** Keep display lines to 24 characters or fewer in Russian, because Unbounded is wide. |
| **JetBrains Mono Variable** | Timecodes, frame numbers, live numeric readouts in the transport | Never for labels or captions |

Manrope, Montserrat, Rubik, Oswald, Russo One, Playfair Display and Bebas Neue stay **content fonts** for titles and motion templates. They never appear in the chrome. Bebas Neue has no Cyrillic: the template picker must flag it «без кириллицы» when the project language is RU or UZ. There is no serif anywhere in the chrome (the audit found "serif at random").

**Type scale**

| Token | Family | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|---|
| `--t-micro` | Inter | 11/14 | 550 | +0.01em | badges, counts, kbd, ruler labels (mono variant) |
| `--t-caption` | Inter | 12/16 | 450 | 0 | meta, chips, track names, field labels, timestamps |
| `--t-body` | Inter | 13/18 | 450 (light theme 420) | 0 | **default UI**: buttons, menus, rows, inputs |
| `--t-read` | Inter | 14/22 | 420 | 0 | Brain messages, brief, transcript, notes; measure 62ch |
| `--t-title` | Inter | 14/20 | 600 | −0.005em | island titles, card titles, dialog section heads |
| `--t-h3` | Inter | 16/22 | 600 | −0.01em | dialog and sheet titles, empty-state headlines |
| `--t-h2` | Inter Display | 20/26 | 600 | −0.015em | Home section heads, Settings section titles |
| `--t-h1` | Inter Display | 28/34 | 650 | −0.02em | Settings page title, Export done state |
| `--t-display-s` | Unbounded | 28/34 | 400 | −0.02em | onboarding step titles, activation, hero empty states |
| `--t-display-m` | Unbounded | 44/50 | 300 | −0.03em | Home «Что снимаем сегодня?» |
| `--t-display-l` | Unbounded | 64/64 | 300 | −0.035em | intro wordmark; the site hero uses `clamp(36px, 6vw, 88px)` |
| `--t-tc` | JetBrains Mono | 12/16 | 500 | 0 | timecode in panels, durations, ETA |
| `--t-tc-l` | JetBrains Mono | 16/20 | 500 | 0 | transport timecode (grows to 18/22 while scrubbing) |
| `--t-ruler` | JetBrains Mono | 11/14 | 500 | 0 | ruler |

```css
:root{
  --font-ui:"Inter Variable","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
  --font-display:"Unbounded Variable","Inter Variable",sans-serif;
  --font-mono:"JetBrains Mono Variable","Cascadia Mono",Consolas,monospace;
  --w-body:450;
  --t-micro:550 11px/14px var(--font-ui);      --t-caption:450 12px/16px var(--font-ui);
  --t-body:var(--w-body) 13px/18px var(--font-ui); --t-read:420 14px/22px var(--font-ui);
  --t-title:600 14px/20px var(--font-ui);      --t-h3:600 16px/22px var(--font-ui);
  --t-h2:600 20px/26px var(--font-ui);         --t-h1:650 28px/34px var(--font-ui);
  --t-display-s:400 28px/34px var(--font-display); --t-display-m:300 44px/50px var(--font-display);
  --t-display-l:300 64px/64px var(--font-display);
  --t-tc:500 12px/16px var(--font-mono); --t-tc-l:500 16px/20px var(--font-mono); --t-ruler:500 11px/14px var(--font-mono);
  --num:"tnum" 1,"zero" 0;
}
:root[data-theme="light"]{--w-body:420}
html{font:var(--t-body);font-optical-sizing:auto;font-feature-settings:"cv11","ss01";-webkit-font-smoothing:antialiased}
```

Use it as `font: var(--t-title); letter-spacing: -0.005em;`.

Rules:
- 12px is the minimum for readable text. 11px is allowed only for badges, counts, kbd and ruler numerals.
- **Use sentence case everywhere.** No tracked uppercase micro-headers: «Медиа», not «MEDIA». Section labels inside islands are `--t-caption` at weight 600 in `--text-3`.
- Every number column (durations, sizes, sliders, counts) gets `font-feature-settings: var(--num)`.
- Wordmark: `gargona` in lowercase, Unbounded 500, tracking −0.01em. The Latin wordmark is used in the RU UI too. «Гаргона» appears only in running text.

**Time formats: one formatter (`src/shared/time.ts`), two modes, never mixed inside one panel**

| Mode | RU | EN | Where |
|---|---|---|---|
| **Human** (default) | `0:12,3` · `1:02:05` · `12,3 с` | `0:12.3` · `12.3 s` | transport and ruler (default), notes, shots, Brain, Board, Home, Export ETA |
| **Pro** | `00:00:12:08` with the frame field `:08` in `--text-3` | same | transport, ruler and Inspector when Settings › Монтаж › Время = «Таймкод» |

- Clicking the transport timecode toggles the mode, and the choice persists per user.
- Clicking the timecode also lets you type a time (`12,3`, `0:12`, `00:00:12:08` and `+2s` are all accepted).
- The ruler adapts to zoom: `0:05` up to frames `0:05:12`.
- Decimals follow the UI locale everywhere (RU comma), with a non-breaking space before units: `12,3 с`, `130 %`, `−3 дБ` (real minus U+2212).

### 3.6 Spacing, sizes, layout

**Spacing (4-based):** `--sp-0: 2px; --sp-1: 4px; --sp-2: 6px; --sp-3: 8px; --sp-4: 12px; --sp-5: 16px; --sp-6: 20px; --sp-7: 24px; --sp-8: 32px; --sp-9: 40px; --sp-10: 56px; --sp-11: 80px.`

**Control heights**

| Token | px | Use |
|---|---|---|
| `--h-xs` | 20 | chips inside clips, status pills (18 for pills) |
| `--h-s` | 24 | dense icon buttons, inline chips, kbd rows |
| `--h-m` | 28 | **default**: inputs, island buttons, segmented controls in islands, inspector rows, menu rows |
| `--h-l` | 36 | toolbar controls, dialog buttons |
| `--h-xl` | 44 | Home and onboarding buttons |
| `--h-hero` | 56 | Home prompt bar (grows to 160) |

Minimum hit target is 24×24 (WCAG 2.2 target size). Icons smaller than that get padding.

**Layout tokens**

```css
:root{
  --toolbar-h:44px; --gutter:6px; --rail-w:48px;
  --claude-w:clamp(320px,24vw,440px);
  --side-w:clamp(280px,20vw,380px);
  --tl-h:clamp(220px,38vh,52vh);
  --head-w:160px;            /* track header */
  --ruler-h:28px; --tl-bar-h:36px; --viewer-head-h:28px; --transport-h:44px;
  --row-video:56px; --row-audio:44px; --row-text:28px; --row-motion:40px;
  --measure:62ch;
}
:root[data-density="s"]{--row-video:44px;--row-audio:36px;--row-text:24px;--row-motion:32px}
:root[data-density="l"]{--row-video:72px;--row-audio:56px;--row-text:36px;--row-motion:52px}
```

- **Collapse is computed in React, never overridden by a stale inline px.** Write `style={{"--claude-w": collapsed ? "var(--rail-w)" : `${w}px`}}`. This fixes the audit's empty 420px void, where an inline width beat the attribute selector.
- User-resized sizes are stored per layout and per project.
- The viewer island is `grid-template-columns: minmax(0,1fr); overflow: hidden`, and the transport row is `minmax(0,1fr) auto minmax(0,1fr)`. This fixes the overflow at 1280px.
- **The viewer is never narrower than 55% of the window.** The layout solver shrinks the side island, then the Claude island, then collapses them to rails.

**Breakpoints (window inner width; `minWidth` stays 1100)**

| Width | Behaviour |
|---|---|
| 1680 and up | Everything open at preferred sizes. |
| 1440–1679 | Claude and side islands at their clamp minimum. |
| 1280–1439 | The side island collapses to a 48px rail. The Inspector opens as an overlay drawer from the right (e-2, scrim .3) when a clip is selected. The Claude island stays. |
| 1100–1279 | The Claude island also collapses to a rail; Ctrl+J opens it as a 360px drawer. While Claude works, the agent bar (§4.11) carries the status. |

### 3.7 Radii

| Token | px | Use |
|---|---|---|
| `--r-xs` | 4 | kbd, badges, chips inside clips, markers |
| `--r-s` | 6 | **clips** (4 at density S), inputs, small buttons, tooltips |
| `--r-m` | 8 | buttons, menu rows, thumbnails, media tiles |
| `--r-l` | 12 | **islands**, cards (shot, reference, head, project), approval cards, chat bubble |
| `--r-xl` | 16 | sheets and dialogs, the Home prompt bar, the composer |
| `--r-2xl` | 20 | member card, onboarding card, website cards |
| `--r-pill` | 999 | status pills, segmented controls, the agent bar, scope chips, the transport HUD |

Nested corners are concentric: inner radius = outer radius − padding.

### 3.8 Elevation, glass, depth

Depth comes from **light edges** (a top inner highlight plus a hairline ring) and from surface lightness. Shadows appear only from e-2 upward.

| Level | Token | Use |
|---|---|---|
| 0 | none | islands sit flat on the void (their edge is `0 0 0 1px var(--line-1)`) |
| 1 | `--e-1` | cards, inputs, clips, project cards |
| 2 | `--e-2` | menus, popovers, tooltips, dragged clip, HUDs |
| 3 | `--e-3` | dialogs, sheets, command palette |
| agent | `--e-agent` | an island Claude is driving right now |

**Glass** is allowed only on these, and nowhere else:
- the transport HUD;
- the agent bar;
- the snake's speech label;
- toasts;
- Stage-mode controls;
- onboarding coach marks;
- the Home top bar while it scrolls over posters.

Glass rules:
- Menus, dialogs, the palette and islands are **solid**.
- At most 3 glass layers are visible at once.
- Never animate `backdrop-filter`.
- The hierarchy must still read with `--glass-blur: none` (High contrast and Reduce transparency).
- No glass under text longer than 2 lines.

Recipe: `background: var(--glass); backdrop-filter: var(--glass-blur); box-shadow: var(--e-2); border: 1px solid var(--glass-edge);`.

**Z-scale (tokens only; a raw z-index fails review)**

| Token | Value | Layer |
|---|---|---|
| `--z-stage` | 5 | note regions, ink, viewfinder brackets. `.viewer-stage { isolation: isolate }` |
| `--z-island-ui` | 10 | sticky headers inside islands |
| `--z-hud` | 20 | transport HUD, agent bar |
| `--z-agent` | 30 | snake canvas and speech label |
| `--z-popover` | 40 | menus, popovers, tooltips |
| `--z-palette` | 45 | Ctrl+K |
| `--z-modal` | 50 | dialogs, sheets |
| `--z-toast` | 60 | toasts |
| `--z-intro` | 100 | intro and onboarding |

While a modal, sheet or the palette is open:
- stage overlays (notes, ink) are hidden;
- the snake parks in its nest;
- HUDs fade to 0.

This fixes the audit bug where notes were drawn over the Export and Settings dialogs.

### 3.9 Motion tokens

```css
:root{
  --dur-instant:80ms;    /* press, checkbox, toggle */
  --dur-fast:140ms;      /* hover, tooltip in, chip, list insert, play/pause morph */
  --dur-base:200ms;      /* popover, palette, tab indicator, segmented, ripple slide */
  --dur-slow:320ms;      /* sheet/dialog, island collapse, Home→project poster zoom */
  --dur-scene:560ms;     /* lights-down, intro beats, onboarding step */
  --dur-afterglow:1600ms;/* lilac ring fade on Claude-touched elements */
  --dur-intro:2600ms;    /* first-run intro; later launches 500ms */
  --ease-out:cubic-bezier(.16,1,.3,1);        /* all enters (expo-out) */
  --ease-in:cubic-bezier(.4,0,1,1);           /* exits only, at 70% of the enter duration */
  --ease-in-out:cubic-bezier(.65,0,.35,1);    /* moves between two resting states, snake travel */
  --ease-coil:cubic-bezier(.7,0,.2,1);        /* the strike: slow gather, decisive arrival */
  --spring-soft:linear(0,.06 2.4%,.24 5.2%,.55 9.6%,.84 15.2%,1.01 21.6%,1.04 26%,1.035 31%,1.01 40%,.998 52%,1); /* palette, clip drop, brackets */
  --spring-pop:linear(0,.151,.468,.799,1.048,1.182,1.213,1.175,1.106,1.036,.986,.959,.955,.964,.98,.994,1.004,1.009,1.01,1.007,1); /* SCALE ONLY on small things: snake head, pin drop, approve tick */
}
:root[data-motion="reduce"]{--dur-fast:0ms;--dur-base:0ms;--dur-slow:0ms;--dur-scene:0ms;--dur-afterglow:600ms}
@media (prefers-reduced-motion: reduce){:root:not([data-motion="full"]){--dur-fast:0ms;--dur-base:0ms;--dur-slow:0ms;--dur-scene:0ms;--dur-afterglow:600ms}}
```

Rules:
1. Any response to a user action finishes within **200ms**. Scene transitions (intro, Home→project, lights-down) are the only longer ones, and they are interruptible.
2. Animate only `transform`, `opacity` and `clip-path`; `filter` is allowed on small layers only. Never animate `width`, `height`, `top` or `left` (use FLIP). Never animate `grid-template-*` over the timeline: layout presets switch with a 200ms cross-fade of the islands' content plus a FLIP of the island rects.
3. **Motion explains state.** There are no spinners. Progress is a slit, a strand or a filling bar. Nothing animates on scroll inside the app.
4. The workspace has nothing animating at rest, except the snake breathing in its nest (scale 1↔1.03 over 4s, off in reduced motion).
5. Exactly one choreographed sequence (the intro), one staggered entrance (Home after the intro, 40ms per section) and one living character (the snake).
6. **Reduced motion** (OS setting or Settings › Меньше движения): durations go to 0 except opacity fades of 120ms or less; the snake switches to «Только подсветка» (§6.7); the intro becomes a static mark; the ambient glow updates only on pause.

### 3.10 Iconography and brand mark

**Icons.** Keep and extend the in-house `components/Icons.tsx` (no icon library dependency). Generic glyphs may be ported from Lucide's SVG paths (ISC licence; keep the licence notice in `Icons.tsx`).
- Grid 20px, stroke 1.5px, round caps and joins, 2px corner radius on rectilinear shapes.
- Render at 16 (islands), 18 (toolbar) and 20 (Home rail).
- Outline at rest; the active or toggled state is the same outline plus a 20% `currentColor` fill.
- Colour: `--text-2` by default, `--text-1` on hover or active, `--agent` only for Claude's marks, `--note` only for note pins, track colour for track-type icons.
- No emoji anywhere in the UI.

Custom glyphs to draw (same grammar), about 28:
- **Heads:** Монтаж (edit), Моушн, Слух (ears), Зрение (eyes), Изображение, Видео, Голос, Музыка, Звуки, 3D, Исследование, Telegram, YouTube (monochrome, generic play-rect, not the logo).
- **Tracks:** video, image, audio, text, motion.
- **Actions:** strike (cut), bite (move), ink (create), slit-eye (look), checkpoint (⟲ with notch), approve, nest (coil), fork (strand split), ouroboros, effects (two stacked sliders), note pin.

**Third-party logos** appear only on Heads cards, Create cards and approval cards, as 14px monochrome at 60% opacity, full colour on hover. They never appear in the chrome.

**The Coil (logomark).** One tapered body (thin tail at upper right, heavy at the bottom) coiling into a G. The crossbar ends in an almond head pointing inward, with a vertical slit pupil. It was rendered and checked at 16, 18, 48, 128 and 200px (`scratchpad/s1/design-judge/mark3.png`).

```svg
<!-- 24×24 grid, fill = currentColor. Body and head are two subpaths. -->
<svg viewBox="0 0 24 24" fill="currentColor">
  <path d="M18.894 6.215A9 9 0 1 0 20.955 12.9H16.4V11.1H19.194A7.2 7.2 0 1 1 17.515 6.771A.745 .745 0 0 0 18.894 6.215Z"/>
  <path d="M10.4 12C11.6 10 14.6 9.6 16.2 10.4C17.2 10.9 17.2 13.1 16.2 13.6C14.6 14.4 11.6 14 10.4 12Z"/>
  <!-- eye: only at ≥32px -->
  <rect x="12.55" y="10.95" width=".7" height="2.1" rx=".35" fill="var(--bg-0)"/>
  <!-- tongue: intro and onboarding only -->
  <!-- <path d="M10.5 12H8.9M8.9 12L8.1 11.4M8.9 12L8.1 12.6" stroke="var(--note-fill)" stroke-width=".45" stroke-linecap="round" fill="none"/> -->
</svg>
```

- **Titlebar (the "nest"):** the mark at 18px in `--text-2`. While Claude works it becomes `--agent`, and the canvas snake takes over from it (§6.2).
- **The Crown:** up to 9 ticks around the 18px mark inside a 30px box, on radius 13, spread over the upper 200° arc. Each tick is 1.5×4px with round caps, one per connected head.
  - Connected and idle: `--text-4`.
  - Working: `--agent`, pulsing opacity .5↔1 over 1.6s (static in reduced motion).
  - Needs sign-in: `--warn`.
  - More than 9 heads: the popover lists the rest.
  - Hover shows «Головы: 6 подключено · 1 работает». A click opens the jobs popover.
- **App icon:** the mark in `--agent` on an obsidian squircle (radial `#16161A`→`#08080A`), with a 1px `rgba(255,255,255,.08)` rim and a faint `--agent-glow` bloom behind the head. The eye is shown.
- **Wordmark lock-up:** mark plus `gargona` (Unbounded 500); the gap is 0.4× the mark size, baseline-aligned.

---

## 4. Components

These rules apply to every component:
- States: rest, hover (`--dur-fast`), pressed (`scale(.98)`, `--dur-instant`), focus-visible (`box-shadow: var(--focus-ring)`, only on `:focus-visible`), disabled (40% opacity, `cursor: not-allowed`, no hover), and loading (label stays, a 2px slit bar runs along the bottom).
- Every icon-only control has `aria-label` and a tooltip that shows its shortcut.

### 4.1 Buttons

| Variant | Fill / text | Border | Hover | Use |
|---|---|---|---|---|
| **Primary** | `--accent` / `--on-accent` | none | `--accent-hover` | one per surface: «Экспорт», «Создать», «Дальше» |
| **Secondary** | `--bg-3` / `--text-1` | `1px --line-2` | `--bg-4` | most actions |
| **Ghost** | transparent / `--text-2` | none | `--bg-3`, `--text-1` | toolbars, low-emphasis actions |
| **Agent** | `--agent-core` / `--on-agent` | none | `filter: brightness(1.08)` | only to approve or run Claude's work: «Одобрить», «Запустить» |
| **Danger** | transparent / `--danger` | `1px` danger at 45% | `--danger-soft` | «Удалить», «Отменить экспорт». Never filled. |
| **Link** | none / `--text-1` | underline on hover | none | inline |

| Size | Height | Padding x | Font | Radius | Icon |
|---|---|---|---|---|---|
| S | 24 | 8 | 12/16 550 | `--r-s` | 14 |
| M (default) | 28 | 10 | 13/18 550 | `--r-m` | 16 |
| L | 36 | 14 | 13/18 550 | `--r-m` | 16 |
| XL | 44 | 18 | 14/20 600 | `--r-m` | 18 |

- Icon plus label gap: 6px.
- A shortcut hint inside a button uses a `Kbd` at 60% opacity, right-aligned («Создать ⏎»).
- **Icon button:** 28×28 (dense 24×24), `--r-s`, icon 16 in `--text-2`. Hover is `--bg-3` with `--text-1`. Toggled on is `--bg-4` with `--text-1` and the filled glyph.
- **Round send button** (composer, Home prompt): 32px, `--accent`, arrow-up icon. While Claude runs, it becomes ■ «Пауза».

### 4.2 Inputs

- **Text input:** height 28 (L 36, hero 56), `--bg-2`, border `1px --line-2`, `--r-s` (hero `--r-xl`), padding 0 10px, text `--t-body`, placeholder `--text-3`. Hover border `--line-3`. Focus border `--text-2` plus `--focus-ring`.
- **Inputs that talk to Claude** (composer, Home prompt, Create prompt, inline ask box): on focus, border `--agent-line` plus `0 0 0 4px var(--agent-soft)`. What you type there goes to Claude, so the colour says so.
- **Error:** border `--danger`, a caption below in `--danger` with an icon, and `aria-describedby`.
- **NumberScrub:** a value field with the unit as a suffix inside it (`130 %`, `0,6 с`, `−3 дБ`).
  - Drag the *label* horizontally to scrub (cursor `ew-resize`). Shift multiplies the step by 10, Alt by 0.1.
  - ↑/↓ steps; Enter commits; Esc reverts; double-click on the label resets to the default.
  - Values use tabular numerals.
- **Search:** ⌕ icon on the left, ✕ clear on the right, Ctrl+F focuses it when its island is active.
- **Textarea:** same as text input, auto-grows. Composer limits are in §4.11.
- **Select / dropdown:** looks like an input with a chevron and opens a menu (§4.6). Typing selects (type-ahead).
- **Checkbox:** 16px, `--r-xs`, border `--line-3`. Checked: `--accent` fill with an `--on-accent` tick.
- **Radio:** 16px. Selected: 6px `--accent` dot.
- **Switch:** 28×16 pill. Off: `--bg-5` track with a `--text-2` knob. On: `--accent` track with an `--on-accent` knob. Monochrome on purpose.
- **Slider:** 4px `--bg-5` track, fill `--text-2`, 12px `--text-1` thumb with `--e-1`. A value tooltip shows while dragging. Double-click resets. ←/→ step.

### 4.3 Tabs and segmented controls

- **Island tabs** (Claude · Доска · Текст · Головы, and Медиа · Создать): text tabs, 28px high, `--t-body` at weight 550.
  - Inactive: `--text-3`. Active: `--text-1` on a `--bg-3` pill (`--r-pill`, padding 0 10px).
  - The pill slides with FLIP (`--dur-base`, `--ease-out`).
  - A tab with something waiting shows a 6px dot: lilac when Claude needs you, vermilion for open notes.
  - Keyboard: ←/→ moves between tabs; Ctrl+Tab cycles.
- **Segmented control:** container `--bg-2`, `--r-pill`, `1px --line-1`, padding 2px. Item heights: 24 (island), 32 (toolbar layout switcher), 40 (onboarding).
  - Active item: `--bg-4` with `--text-1` and `--e-1`. Others: `--text-2`.
  - Each segment is labelled; icon-only segments get tooltips.
  - `role="radiogroup"` with roving tabindex.

### 4.4 Cards

- **Base:** `--bg-2`, `--r-l`, `--e-1`, padding 12 (dense) or 16.
- Hover: ring `--line-3`. Selected: ring `1.5px --select`. **Claude is working on it:** ring `1px --agent-line` plus a 2px `--hatch-agent` bar along the bottom, animated at 12px/s.
- **Media tile** (Media bin, Home templates): 16:9 thumbnail, `--r-m`.
  - Duration badge bottom-right (glass on the image, `--t-micro`, mono numerals). Type glyph top-left.
  - A lilac coil dot if Claude generated the item. While transcribing, a 2px slit progress runs along the bottom.
- **Project card:** see §5.3.
- **Shot card:** see §5.7.
- **Head card:** see §5.8.

### 4.5 Chips and pills

| Kind | Geometry | Style | Use |
|---|---|---|---|
| Scope chip | h22, `--r-pill`, padding 0 8 | `--bg-3`, icon + label + ✕ | @clip, @0:12–0:18, @reference in the composer |
| Option chip | h28, `--r-pill`, padding 0 12 | `1px --line-2`, hover `--bg-3`. Claude's suggested default: `--agent-soft` bg, `--agent` text | answers to Claude's questions, prompt suggestions |
| Filter chip | h24, `--r-pill` | off: `--line-2` outline; on: `--bg-4` + `--text-1` | Media filters, reference roles (Темп, Цвет, Титры, Хук) |
| Status pill | h18, `--r-pill`, `--t-micro` | neutral: outline `--line-2` + `--text-2`; ok/warn/danger: 6px dot + text; agent: `--agent-soft` + `--agent`; note: `--note-soft` + `--note` | shot status, head status, plan |
| Kbd | h18, min-w 18, `--r-xs`, padding 0 5 | `--bg-4`, `--text-2`, `--t-micro` | shortcuts everywhere |
| Count badge | h16, min-w 16, `--r-pill` | `--bg-5` + `--text-1`; agent variant `--agent-core` + `--on-agent`; note variant `--note-fill` + `--on-note` | counts on tabs and cards |

### 4.6 Menus, popovers, context menus

- Solid `--bg-3`, `--r-m`, `--e-2`, padding 4. Rows are 28px with padding 0 10, a 16px icon, the label, a right-aligned shortcut in `--text-3` (or Kbd), and a submenu chevron.
- Hover or active row: `--bg-4`, `--r-s`. Separators are `--line-1` with 4px margins. Group labels are `--t-caption` 600 `--text-3`.
- Danger rows: `--danger` text and icon, last in the menu, after a separator.
- Opening: opacity 0→1, translateY 4→0 (or −4 from the bottom), `--dur-base` `--ease-out`. Closing: `--dur-fast` `--ease-in`.
- Keyboard: ↑/↓, Home/End, type-ahead, → opens a submenu, Esc closes and returns focus.
- **Context menu on clips:** Разрезать (S) · Копировать · Вставить · Дублировать · Скорость… · Заменить… · Показать в медиа · Спросить Claude (Ctrl+Enter) · ─ · Удалить (Del) · Удалить со сдвигом (Shift+Del).

### 4.7 Dialogs and sheets

- Centred, `--bg-1`, `--r-xl`, `--e-3`. Width 480 (confirm), 560 (New project), 640 (Export), 880×640 (Settings, Create gallery).
- Header: padding 20 24 12, title `--t-h3`, optional subtitle `--t-caption` `--text-3`, close ✕ icon button top-right.
- Body: padding 0 24 20. Footer: padding 16 24, a `--line-1` top border, actions right-aligned (secondary, then primary). The primary is activated by Enter when focus is not in a textarea.
- Scrim `--scrim`, with no blur. Opening: scrim opacity over `--dur-base`; dialog opacity 0→1 and scale .98→1 with `--spring-soft` over `--dur-slow`. Closing at 70% of that.
- Focus trap: initial focus goes to the first field or the primary button, and focus returns to the trigger on close. Esc closes unless the dialog holds unsaved input; in that case it asks «Закрыть без сохранения?».
- There are never two stacked modals. A second step replaces the content of the same sheet, with a ← Back control.
- **Confirm destructive:** title as a question («Удалить 3 клипа?»), body with the consequence in one line, buttons «Отмена» and a Danger-variant «Удалить».

### 4.8 Toasts and tooltips

- **Toasts:** top-right, 8px under the toolbar, over the side island. Up to 3 stacked, 360px wide, glass, `--r-l`, padding 10 12.
  - Content: icon, text in `--t-body`, an optional action (Ghost S, e.g. «Вернуть (Ctrl+Z)»), and ✕.
  - Auto-dismiss after 4s. Errors stay until dismissed. Hover pauses the timer.
  - Enter: translateY(−6px) and opacity 0→1 over `--dur-base`.
  - Announced through an `aria-live="polite"` region (errors: `assertive`).
- **Tooltips:** solid `--bg-4`, `--r-s`, padding 5 8, `--t-caption` `--text-1`, max 280px, with a Kbd on the right.
  - Delay 500ms; 0ms when moving between tooltipped controls within 1s.
  - Placement prefers top, then flips; offset 6px. No arrow.
  - Never put essential information only in a tooltip.

### 4.9 Inspector rows

- **Header (44px):** type glyph in track colour, clip name (`--t-title`, double-click to rename), type pill (Видео / Фото / Моушн v2 / Текст / Аудио), ⋯ menu (Удалить, Удалить со сдвигом, Заменить, Показать в медиа).
- **Section:** a 32px header (`--t-caption` 600 `--text-3`, sentence case) with a chevron to collapse; collapse state persists per type. Sections are separated by `--line-1`.
- **Row:** 28px (S 24, L 32), grid `96px 1fr auto`. Label in `--t-caption` `--text-3` (the label is the scrub handle); control; reset ↺ on hover, shown only when the value differs from the default.
- **Changed by Claude:** a 6px `--agent` dot before the label for 30s after Claude changed the field, then it fades. Hovering shows «Claude: было 100 % → стало 130 % · Вернуть». Screen readers get the same text.
- **Position:** a 3×3 anchor grid (20px cells) plus drag on the viewer. **Ken Burns («Наезд»):** start and end rectangles drawn on the viewer, dragged there, with a row «Зум 100 % → 130 %».
- **Generation history** (generated media only, last section): versions as 56×32 thumbnails with the head glyph, prompt excerpt, cost, «Вернуть» and «Ещё вариант».
- **Empty state:** «Выберите клип — или спросите Claude» plus the 6 most useful shortcuts as Kbd rows.

### 4.10 Timeline parts

**Clip anatomy (all kinds):**
- `--r-s`, body `--clip`, `--e-1`, and a 2px top stripe in the track colour.
- Label band 18px: name `--t-caption` 550 `--text-1` on the left and a duration chip (`--t-tc` `--text-2`) on the right. The duration chip is hidden when the clip is narrower than 72px. Over thumbnails the label sits on `--clip-label-scrim` in `#EDEDF0` in both themes.
- **The source in-point timecode is removed from clips** (it was noise in the audit).

| Kind | Stripe | Content | Extras |
|---|---|---|---|
| Video | `--trk-video` | filmstrip thumbnails at `--thumb-alpha`; an audio sub-lane of RMS bars at the bottom 30% if the clip has audio | speed chip «1,5×» |
| Image | `--trk-image` | one thumbnail, repeated to fill | Ken Burns ↗ glyph if applied |
| Audio | `--trk-audio` | **RMS bars**, mirrored: 2px bars with 1px gaps, 80% of lane height, track colour at `--wave-alpha`, peaks at 100% | fades drawn as corner triangles |
| Text / captions | `--trk-text` | the text excerpt in `--text-1`, `--t-caption`; caption clips split by phrase | style preset name on hover |
| Motion | `--trk-motion` | a thumbnail **sampled at 50% of the clip** (never empty), template glyph in the label | «Моушн» pill in the Inspector |
| Generating placeholder | `--agent-core` | `--hatch-agent` animated at 12px/s, the head glyph, «Генерирую · 40 %» | becomes the real clip with a left-to-right `clip-path` reveal |

**States**

| State | Treatment |
|---|---|
| Hover | border `--line-3` |
| Selected | `1.5px --select` ring plus trim handles. Handles are 8px hit zones; on hover they show a 2px `--select` bar with a grip dot. |
| Claude signature | 1px `--agent-line` underline along the clip bottom, shown until the user edits that clip. Toggle: Вид › «Показывать авторство Claude». |
| Afterglow | when Claude just changed a clip: `0 0 0 1px var(--agent-core), 0 0 12px -2px var(--agent-glow)`, fading over `--dur-afterglow` |
| Removal preview | `--hatch-remove` overlay plus a strikethrough on the label (from the Transcript or a plan preview) |
| Track muted | clip content at 45% opacity |
| Track locked | lock glyph in the header, clips at 70% opacity, `cursor: not-allowed` |
| Dragging | lift: `--e-2`, translateY(−2px); retarget shows the target lane at `--bg-3` |
| Effects | a 14px effects glyph plus count («2»). The tooltip lists effects by human name. Replaces «fx1». |

**Track header (`--head-w` 160):**
- 2px left stripe in track colour; type glyph; name (`--t-caption` 550, double-click to rename).
- Toggles Без звука / Соло / Блок as 20px icon buttons, visible on hover or when active.
- Volume slider on hover (audio tracks); a height grip on the bottom edge.
- After the last track, a «+ Дорожка» row (28px, ghost).
- A vertical scrollbar is always visible when tracks overflow. Shift+Z fits all tracks.

**Ruler (28px, `--bg-1`):**
- `--t-ruler` labels in `--text-3`, major ticks `--line-3`, minor ticks `--line-1`.
- Beat markers: 2px `--trk-audio` ticks.
- Note pins: 8px `--note-fill` drops.
- Claude "look" ticks: 2px `--agent` lines that fade after 3s.
- Click seeks; dragging on the ruler sets a range.

**Playhead:**
- A 1px `--select` line through all lanes, with a 1px `rgba(0,0,0,.6)` edge on each side for legibility over light clips.
- Cap: a vertical lozenge (the slit), 9×14 on the ruler.
- **The time tag lives inside the ruler band (top 14px)**, never over clip names.
- During playback the tag hides and the transport shows the time.

**Snapping:** a 1px `--select` guide at 60% plus a magnet pip at the snap point. **Ripple:** neighbours slide via FLIP, `--dur-base` `--ease-out`.

### 4.11 Brain parts

- **User message:** right-aligned, `--bg-3`, radius 12 12 4 12, padding 10 12, max 85%, `--t-read`. Attachments appear above as 56px thumbnails or scope chips.
- **Claude message:** no bubble, full width, `--t-read`.
  - The first message in a group has a 16px coil glyph, «Claude» (`--t-caption` 600 `--text-2`) and the time (`--text-3`).
  - Markdown: h2 15/20 600, h3 14/20 600; lists with `--agent` bullets; `code` in mono 12.5 on `--bg-3` with `--r-xs`.
  - **Code blocks longer than 6 lines start collapsed** («Показать код моушна»).
  - Tables at 12/16 with `--line-1` rows. Blockquotes: 2px `--agent-line` left rule. Links: `--text-1` underlined.
- **Step card (tool calls):** consecutive tool calls are grouped. Header: «Монтаж · 9 действий · 4,2 с ▾».
  - Rows (28px): action glyph, **human label from the presentation layer** («Разрезал talk.mp4 на 0:12,3»), target thumbnail (24×14), status.
  - Status: ○ pending `--text-4`, ◐ running (a 10px `--agent` arc rotating), ✓ done `--text-3`, ✕ failed `--danger` with «Почему?».
  - Repeats collapse to «×7». Clicking a row selects the target, scrolls the timeline to it and makes the snake point at it.
  - Read-only calls (get, list, status) are hidden behind «Показать служебные».
  - **Never show raw IDs.** The audit showed «Added effect kenburns to 582ee3453a56».
- **Plan ledger:** a card (`--bg-2`, `--r-l`) titled «План · 5 шагов · ~2 мин · 0 кр.».
  - Steps: ● done `--text-2`, ◐ running `--agent`, ○ pending `--text-3`, ⏸ paused, ✕ failed.
  - In План mode: drag handles, inline rename, ✕ per step, «+ Шаг». Footer: «Изменить» (secondary), «Запустить ⏎» (Agent button).
  - While running it becomes a live ledger. After Esc the remaining steps become editable, with a diff highlight in `--agent-soft`.
- **Checkpoint row:** a hairline row in `--t-caption` `--text-3`: «⟲ Точка возврата · 14:32 · перед 7 действиями», with «Вернуть» as a ghost S button on the right.
  - Reverting cross-fades the timeline (`--dur-base`) and shows the toast «Вернул к 14:32 · Ctrl+Shift+Z — отменить».
  - Checkpoints are persisted in the project.
- **Approval card:** `--bg-2`, `--r-l`, ring `1px --agent-line`. Header: head glyph and «Нужно одобрение · Higgsfield».
  - Body: what will be made, a preview thumbnail or prompt, and a cost line in `--text-1` («~90 кр. · ~2 мин»).
  - Quality segmented control: Черновик / Финал.
  - Actions: «Изменить» (secondary), «Одобрить ⏎» (Agent). Link: «Одобрять такие автоматически до 100 кр.» (sets the Settings value).
  - A lilac dot appears on the Claude tab, on the rail and on the titlebar status pill. If the window is unfocused, a system notification is sent.
- **Question card:** the question in `--t-read`, then option chips. Claude's suggested default uses the agent variant. «Свой ответ…» focuses the composer.
- **Gaze filmstrip:** «Что я посмотрел» followed by 56×32 frames with human timestamps.
  - Frames arrive greyscale (`filter: grayscale(1) contrast(1.1)`) and regain colour 400ms after landing.
  - Clicking a frame seeks to it.
- **Verification footer:** three optional lines in `--t-caption`:
  - «✓ Проверено: длина 0:29, хук на 0:01» (`--ok` icon)
  - «~ Допущение: музыка без вокала» (`--text-3`)
  - «✕ Не вышло: нет логотипа канала» (`--danger` icon) plus an action button
- **Research card** (YouTube or Telegram):
  - YouTube: a 16:9 thumbnail, title, channel, then a **watched-segments strip**: a hairline track with `--agent` blocks for the minutes Claude watched or sampled, and keyframes under it.
  - Telegram: a monochrome avatar, «Прочитано 48 постов за 3 месяца», and the top 3 motifs as chips.
  - Both end with «Сохранить в референсы» and «Досье стиля».
- **Media-first replies:** generated outputs render as a grid (2 or 3 columns, `--r-m`).
  - Hover actions: «На таймлайн», «Вариации», «@ссылка».
  - Items can be dragged onto the timeline, onto Board shots, or back into the composer to redirect.
- **Composer:** `--bg-2`, `--r-xl`, min 72px high, grows to 8 lines.
  - Placeholder: «Что поменять?» in a project, «Попросите Claude…» when the project is empty. It rotates real examples every 6s while empty and unfocused.
  - Scope chips sit above the text (from the current selection: «Выделено: 2 клипа ✕», «Кадр 0:12 ✕»).
  - Bottom row: + (files, links), @, /, mic (hold to dictate; local EARS head, RU/UZ/EN) · · · План / Делать segmented · send.
  - Enter sends, Shift+Enter makes a new line, Esc pauses Claude, ↑ in an empty composer edits the last message.
  - `/` lists skills, including «Сохранить беседу как навык». `@` mentions clips, shots, timestamps («@0:12»), references and media.
- **Agent bar:** a glass pill at `--z-hud`, centred on the top edge of the timeline island, overlapping its toolbar row. Height 32, `--r-pill`. It appears only while Claude acts on the project.
  - Content: a 16px nest glyph in `--agent`, the step text «Режу паузы · 3/7», Kbd «Пауза Esc», «Взять управление», and the toggle «Следить».
  - «Взять управление» pauses Claude and gives the timeline back. «Продолжить» resumes with a re-plan.
  - «Следить» makes the timeline auto-scroll to follow the snake.

### 4.12 Command palette (Ctrl+K)

- 640px wide, top at 18vh, solid `--bg-2`, `--r-l`, `--e-3`. The scrim is .4 with no blur.
- Opens with `--spring-soft` from scale .96, translateY 8px and opacity 0, over `--dur-base`.
- Input: 48px, `--t-title`. Rows: 32px with a 16px icon, label and a right-aligned Kbd.
- Groups: Недавние, Действия, Проекты, Медиа, Навыки (/).
- **The last row is always «Спросить Claude: “…”» (Tab jumps to it).**
- A bottom action bar (32px, `--bg-1`, `--line-1` top) shows the selected item's context actions with shortcuts. A footer tip teaches the shortcut of the last command run from the palette.
- Esc goes back one level, then closes.

### 4.13 Misc

- **Progress:**
  - Determinate: a 2px bar, `--accent` for user jobs (export), `--agent` for Claude and head jobs.
  - Indeterminate: a "slit", a 2px segment 24–40% wide whose width breathes as it slides (1.2s).
  - Days ring: the ouroboros (§5.3).
- **Skeleton:** `--bg-3` blocks, opacity .55↔.8 over 1.2s (static in reduced motion).
- **Empty state:** a 32px glyph in `--text-3`, a `--t-h3` headline, one line of `--t-body` `--text-2`, and 1–2 actions.
- **Scrollbars:** 10px, transparent track, thumb `--bg-5` `--r-pill`, hover `--line-3`. Overlay style, except the timeline's vertical scrollbar, which is always visible when tracks overflow.
- **Splitters:** an invisible 8px hit zone centred in the 6px gutter. Hover shows a 2px × 32px `--line-3` pill. Dragging shows a live px readout (`--t-micro` on `--bg-4`). Double-click restores the preset size.
- **Focus:** `:focus-visible { outline: none; box-shadow: var(--focus-ring); }`. Inside clips and thumbnails, the ring is drawn inset.

---

## 5. Screens

Routes in the renderer: `intro` → (`onboarding` on first run) → `home` ⇄ `project`. Ctrl+Shift+H or a click on the mark goes Home. The last open project is reopened only if Settings › Общие › «При запуске» = «Последний проект» (default: «Главная»).

### 5.1 Launch intro

**How it is built:**
- Inline SVG and CSS keyframes in `index.html` paint before React mounts. The CSP allows inline styles but not inline scripts.
- `main.tsx` mounts `<Intro full={!prefs.welcomed}>`, which continues from the state the CSS has already drawn. Skip handling (any key or click) lives in `Intro.tsx`.
- The strand and the coil are **one SVG path** with `pathLength="1"`: a lead-in curve from the left, then the G body. That way `stroke-dashoffset` animates the strand straight into the mark. The head is a separate path that scales in.

```
t=0        ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  --bg-0 (theme-aware)
200        ░░░░░░░░░░░░░░░░ ·  ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  2px --agent point at 38% x, soft bloom
200–900    ░░░░░░░░░ ~~~~~~~~∽∽∽═══●  ░░░░░░░░░░░░░░░░░░░░░░  point travels right drawing the strand
                                                              (dashoffset, --ease-coil); only the last
                                                              40% stays lit (mask-image gradient)
900–1300   ░░░░░░░░░░░░░░░░░░░  ⟲G  ░░░░░░░░░░░░░░░░░░░░░░░░  the strand coils into the G (same path)
1300–1450  ░░░░░░░░░░░░░░░░░░░  G◖|◗ ░░░░░░░░░░░░░░░░░░░░░░░  head scales in (--spring-pop), slit pupil
                                                              opens scaleY 0→1 (120ms); tongue flicks
                                                              once, 140ms (first run only)
1350–1850  ░░░░░░░░░░░░░░  G  gargona  ░░░░░░░░░░░░░░░░░░░░  wordmark Unbounded 500 40px, letters rise
                                                              8px with a 30ms stagger; mark cross-fades
                                                              --agent → --text-1, the eye stays --agent
1850–2150  ░░░░░░░░░░  Много голов. Один взгляд.  ░░░░░░░░░  --t-read --text-3, fade in
2150–2600  mark + wordmark fly to the Home rail logo (shared element, 400ms --ease-in-out);
           Home sections fade up 8px, staggered 40ms (the only stagger in the product)
```

- **Skip:** any key or click jumps to 2150ms.
- **Later launches:** the mark draws in 500ms (CSS only) while the app boots, then cross-fades to Home. If the app is ready in under 300ms, there is no intro.
- **Reduced motion:** a static mark and wordmark, then a 600ms cross-fade.
- **Sound:** off by default. Settings › Общие › «Звук запуска» plays a soft low swell at −24 LUFS, 900ms.
- **Fallback:** if fonts have not loaded by 1350ms, the wordmark uses the SVG-outlined version shipped in `assets/brand/wordmark.svg`.

### 5.2 Onboarding (first run, about 90 seconds, one input per step)

Full window on `--bg-0`. A centred column 560px wide with the step title in `--t-display-s`. Dot progress at the top centre. «Пропустить» (ghost) at top-right on every step except 2. Back is ←, Next is Enter. Steps cross-fade with a 12px slide over `--dur-scene`, `--ease-out`. The nest snake breathes above the title and hops to whatever the step teaches.

```
┌────────────────────────────────────────────────────────────────────────────┐
│                      ● ○ ○ ○ ○ ○ ○                          Пропустить     │
│                                                                            │
│                        ⟲G  (nest, breathing)                               │
│                    Подключим Claude                ← Unbounded 28/34        │
│        Gargona работает на вашей подписке Claude. Ключи не нужны.          │
│                                                                            │
│        ┌──────────────────────────────────────────────────────┐            │
│        │ ◉  Claude Code найден · v2.x                ✓ Готово │            │
│        └──────────────────────────────────────────────────────┘            │
│                                                                            │
│                              [ Дальше  ⏎ ]          ← primary XL           │
└────────────────────────────────────────────────────────────────────────────┘
```

| # | Title (RU / EN) | The one input | Done when |
|---|---|---|---|
| 1 | «Язык и тема» / Language and theme | Segmented Русский · English · Oʻzbekcha (disabled, «скоро»). Segmented Тёмная · Светлая · Как в системе. Theme switches live with a View Transition circular reveal from the clicked segment. | Дальше |
| 2 | «Подключим Claude» / Connect Claude | Auto-detects the Claude Code CLI. States: «Найден · v2.x» (the snake's eye opens); «Не найден» with a 3-step inline guide, copyable commands and «Проверить снова». Secondary: «Подключить Claude Desktop» (asks before editing its config). **Never asks for keys or passwords.** | Detected, or «Позже» (editor-only mode) |
| 3 | «Что вы снимаете?» / What do you make? | Multi-select chips: Shorts и Reels · YouTube · Подкасты · Telegram-канал · Реклама · Обучение | Pre-sets default formats, export presets and «Инструкции студии» |
| 4 | «Покажите ваш канал» / Show us your channel (optional) | One field: a YouTube or Telegram link. Below it: «Claude изучит стиль в фоне — досье появится в Референсах · ~4 мин · бесплатно» | Дальше. The study runs in the background (§5.4). |
| 5 | «Выделите — и спросите» / Select, then ask | The sample project «Пример: интро канала» (12 s, 3 clips) opens in a mini workspace behind the card, which docks to the side as a coach mark. «Выделите клип и нажмите Ctrl+Enter». An inline ask box appears with the chip «Сделай динамичнее». The snake bites, strikes two cuts, inks a title and gazes. Result: «0:12 → 0:08 · +титр». Offline, a recorded choreography labelled «демо» plays the same activity events. **This is the aha moment.** | Choreography ends |
| 6 | «Заметка на кадре» / A note on the frame | «Нажмите N и обведите место». The user draws a vermilion box and types «крупнее»; Claude answers in lilac and the note resolves (scripted if offline). Then: «Ctrl+K — всё остальное». | Note resolved |
| 7 | «Вы в студии» / You're in the studio | **Member card** (below) | «Начать» or «Поделиться в Telegram» |

**Member card:**
- 360×220, `--r-2xl`, obsidian `--bg-1` with a 1px `--gaze-gradient` edge.
- Pointer tilt up to 6° with a sheen that follows the pointer (static in reduced motion).
- Contents: the coil mark; the name from the OS user or Telegram (editable inline); «Участник № 0427»; «с октября 2026»; the plan («Пробный · 7 дней») with an ouroboros ring.
- It flips in once (rotateY 180°, 360ms).
- «Поделиться в Telegram» saves a PNG and opens `https://t.me/share/url?...` in the browser. **The user posts it themselves; Gargona never posts.** There is no confetti.

**After onboarding:**
- `prefs.welcomed = true`.
- Home shows a dismissible **«Освоиться»** checklist card. Each item unlocks a hint for the next:
  1. Создать проект
  2. Импорт или генерация
  3. Попросить Claude (Ctrl+Enter)
  4. Заметка на кадре (N)
  5. Экспорт
- **First project open, coach tour led by the snake** (5 stops). A 64% scrim with a rounded cut-out (`--r-l`) moves between targets over `--dur-slow` `--ease-in-out`. The glass coach card holds the snake's label and «Дальше» / «Хватит». The stops:
  1. Claude island: «Здесь я думаю вслух»
  2. Side › Создать: «Отсюда я зову головы»
  3. Доска: «Бриф и кадры — наш план»
  4. Viewer + N: «Обведите — я исправлю»
  5. Экспорт: «Готово — сюда»
- Replay with Ctrl+K «обучение» or Справка › «Пройти тур заново».

### 5.3 Home dashboard

```
┌ 44px drag region ───────────────────────────────────────────────────────────────── ─ □ ✕ ┐
│ G gargona   (crown ticks)                ⌕ Найти проект, референс, действие…  Ctrl K   (ИС)│
├───────────────┬───────────────────────────────────────────────────────────────────────────┤
│ ⌂ Главная     │   Добрый вечер, Ислам                                  --t-body --text-3  │
│ ▦ Проекты     │   Что снимаем сегодня?                                 --t-display-m      │
│ ◎ Референсы   │   ┌───────────────────────────────────────────────────────────────────┐   │
│ ▤ Шаблоны     │   │ Опишите идею или вставьте ссылку на ролик или канал…              │   │ 56→160, r16
│ ⟲ Головы  6   │   │ (+) (mic)                 [▯ 9:16 ▾]   [ План | Делать ]    ( ↑ ) │   │ --bg-2
│ ◇ Обучение    │   └───────────────────────────────────────────────────────────────────┘   │
│               │    Шортс из интервью · Интро канала · Разбор чужого ролика · Подкаст-клип │ option chips
│               │                                                                           │
│ Закреплённые  │   Новый проект                                                            │
│  ▪ Шортс №12  │   ┌───┐ ┌──────┐ ┌────┐ ┌───┐   ┌──────────┐ ┌──────────┐ ┌──────────┐   │
│  ▪ Интро      │   │9: │ │ 16:9 │ │1:1 │ │4: │   │ Из идеи  │ │По ролику │ │ Из файлов│   │ 72px tiles
│               │   │16 │ └──────┘ └────┘ │5  │   │ Claude   │ │или каналу│ │ импорт и │   │
│               │   └───┘ YouTube  Пост   └───┘   │ соберёт  │ │стиль, не │ │ нарезка  │   │
│               │   Shorts         Telegram Лента └──────────┘ └──────────┘ └──────────┘   │
│               │                                                                           │
│               │   Продолжить                         ▦ ≡   ─●── размер   Изменён ▾   ⌕   │
│               │   ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌ ─ ─ ─ ┐  │
│               │   │ poster     │ │ ▯9:16▯ on  │ │            │ │            │  + Новый   │
│               │   │ hover=scrub│ │ blurred    │ │            │ │            │ │ проект │  │
│               │   │        ◉2  │ │ fill    ●1 │ │            │ │            │  └ ─ ─ ─ ┘ │
│               │   └────────────┘ └────────────┘ └────────────┘ └────────────┘            │
│ ───────────── │   Интро канала   Шортс №12      Reels: кофе    Подкаст 7                  │
│ ◔ Pro         │   2 ч · 0:48     вчера · 0:31   3 дня · 0:15   12 окт · 6:10              │
│ ещё 23 дня    │                                                                           │
│ Управлять     │   Освоиться ●●○○○  Следующее: попросите Claude (Ctrl+Enter)          ✕    │
│ ⚙  ?          │   Начать с шаблона   [loop][loop][loop][loop]               Все шаблоны → │
│               │   Уроки и разборы  [4-мин карточки с прогрессом]           Что нового 1.0 │
└───────────────┴───────────────────────────────────────────────────────────────────────────┘
```

- **Rail:** 232px, `--bg-0` (Home has no islands; the content area is `--bg-1` with `--r-l` and 6px gutters, like the workspace).
  - Items are 32px rows; `--text-3`, icons at 70% opacity. Active: `--text-1` on `--bg-3`.
  - «Закреплённые» lists pinned projects.
  - Bottom: the **plan chip**, then Settings and Help.
- **Plan chip:** a 28px ouroboros ring (2px stroke; the arc shows days left; the arc's end carries the coil head) plus «Pro · ещё 23 дня» and the link «Управлять».
  - Trial and Pro: ring `--text-1`.
  - 3 days or fewer: `--warn` and «Истекает через 2 дня».
  - Expired: `--danger` and «Продлить».
  - Click opens Activation (§5.13).
- **Top bar:** global search (the same engine as the palette), the theme toggle and the avatar. It turns glass while it scrolls over posters.
- **Hero prompt (search and create in one field):**
  - Up to 760px wide, `--r-xl`, `--bg-2`, Claude-input focus style.
  - Typing shows a dropdown. Its first row is always «Создать проект: “…”», then matching projects. Matches cover names, notes and transcript text, and each row says why («нашлось в расшифровке: “…кофе…”»).
  - **Enter** creates the project. Format comes from the format chip; the default comes from onboarding step 3. The project opens in the «Создание» layout, the prompt is sent to the Brain in the chosen mode, and Plan is the default for a new project.
  - Pasting a YouTube or t.me URL turns it into a reference chip («Канал: @name · Изучить стиль») with a thumbnail, and switches the primary action to «Изучить и начать» (§5.4).
  - Dropping files anywhere on Home shows «Отпустите — создам проект и импортирую», then creates a project with an import step.
- **Format tiles:** each is the aspect outline drawn to scale (1px `--line-3`) with the platform name below («Shorts, Reels, TikTok»).
  - Hover: fill `--bg-3` and show «1080×1920».
  - Click: opens the New Project sheet with that format.
- **Mode tiles** (Из идеи, По ролику или каналу, Из файлов; Шаблон is in the section below): 180×112, `--bg-2`, `--r-l`, glyph, a two-line description. Each opens the New Project sheet in that mode.
- **Project cards:**
  - Poster area is a uniform 16:9 frame. A 9:16 or 4:5 poster is centred on a blurred, darkened copy of itself.
  - `--r-l`, `--e-1`.
  - **Hover scrub:** pointer x maps to one of 10 frames from the sprite `<project>/.gargona/thumbs/scrub.jpg`, regenerated on save in the background.
  - Badges: a lilac count when Claude has unread results or a pending approval; a vermilion count for open notes.
  - Meta: name (`--t-title`), then «2 ч назад · 0:48 · 9:16» (`--t-caption` `--text-3`, `Intl.RelativeTimeFormat`).
  - Hover shows ⋯ and a pin star. Right-click or ⋯ offers Открыть · Переименовать · Дублировать · Закрепить · Показать в папке · Удалить в корзину. Deletion uses the OS trash, never a permanent delete.
  - Pinned projects come first. Double-click on empty grid space creates a new project.
  - Size slider S/M/L = 200/260/340px. Sort: Изменён / Название / Длительность / Формат.
- **Opening a project:** the poster is the shared element. It zooms into the viewer rect over `--dur-slow` `--ease-in-out`, the islands fade in at 150ms, and the workspace is interactive immediately.
- **Empty Home (no projects):** the grid area shows a ghost 16:9 frame with a slow breathing hairline and «Первый проект — за минуту. Начните с идеи, с видео или с примера.», plus «Открыть пример» and «Импортировать видео».
- **Templates and Learn:** looping 2s WebM previews pre-rendered by MotionHost. They play only on hover; at rest they show a poster. Badges «Новое» and «Популярное» are `--t-micro` outline pills. Learn cards («Уроки и разборы») are the publisher's lessons and breakdowns; they show duration and a progress bar.

### 5.4 New project flow, reference study, Style Dossier

**New Project sheet** (560px, `--r-xl`, e-3), the single sheet for every mode:

```
┌ Новый проект ────────────────────────────────────────────────── ✕ ┐
│ Название  [ Без названия 3                                    ]   │  preselected
│ Формат    ┌───┐  ┌──────┐  ┌────┐  ┌───┐                          │
│           │9: │  │ 16:9 │  │1:1 │  │4: │       1080×1920           │
│           │16 │  └──────┘  └────┘  │5  │                          │
│           └───┘  YouTube,  Telegram,└───┘                          │
│           Shorts, вебинар  лента   Instagram                       │
│           Reels                                                    │
│ Частота   [ 24 | 25 | 30 | 60 ]      Качество [ 1080p ▾ ]          │
│ Начать    ( ) Пустой  (•) Из идеи  ( ) По референсу  ( ) Шаблон   │
│           ┌ Идея ──────────────────────────────────────────────┐   │
│           │ 30-секундное интро про нейросети, дерзко…          │   │  changes per mode
│           └────────────────────────────────────────────────────┘   │
│ Папка     ~/Gargona Projects/Без названия 3            Изменить    │
│ [■] Сразу выбрать файлы                                            │
│                                         [Отмена]  [ Создать  ⏎ ]   │
└────────────────────────────────────────────────────────────────────┘
```

- The project is saved as `~/Gargona Projects/<name>/<name>.gargona` with an `assets/` folder, and autosaves.
- **Пустой:** opens the workspace in «Монтаж». If «Сразу выбрать файлы» is on, the OS file picker opens.
- **Из идеи:** the idea field. On Create, Claude asks 1–3 questions as **option chips with prefilled defaults** (Длина 30 с · Площадка Reels · Тон «живой»); one click accepts all. Then the brief and storyboard appear on the Board, and the workspace opens in «Создание».
- **По референсу:** a links field (1–5 YouTube or Telegram links, or local files), then the study flow below.
- **Шаблон:** a gallery of looping cards inside the sheet. Picking one locks the format.

**Reference study (the «Изучить» step):**
- The sheet shows what Claude will do: «Посмотрю 10 последних роликов (кадры и речь) и прочитаю 50 постов», with the estimate «~4 мин · бесплатно». Buttons: «Изучить», or «Начать без изучения».
- While it runs, a research card in the Brain shows the snake sitting on it, its eye scanning, with a live ledger:
  - «Нашёл 6 роликов»
  - «Смотрю 2 из 6 · 4:12 / 9:30»
  - «Слушаю речь»
  - «Считаю ритм монтажа»
  - «Собираю цвет и шрифты»
  - «Читаю посты 34/50»
- YouTube items show the watched-segments strip. The study continues if the user leaves, and the Home card shows its progress.

**Style Dossier («Досье стиля»):** a designed card (`--bg-2`, `--r-l`), saved as a Board reference and in Home › Референсы.

```
┌ Досье стиля · @channel ──────────────────────────────── 6 роликов · 50 постов ┐
│ Ритм      ▁▂▅▇▅▃▂▁▂▆█▆▃   1,8 с на склейку; к призыву ускоряется              │
│ Хук       вопрос в лоб в 0–1,5 с · лицо крупно · текст сверху                 │
│ Палитра   ■ ■ ■ ■ ■   холодная, высокий контраст                              │
│ Шрифты    ≈ Montserrat 800 капсом, обводка 2 px                               │
│ Субтитры  по слову, жёлтое выделение ударных                                  │
│ Звук      бит 120–128 BPM, свуши на склейках, речь −14 LUFS                   │
│ Структура хук → проблема → 3 факта → призыв (≈ 45 с)                           │
│ Тон постов коротко, с иронией, много цифр                                     │
│ [▭ ▭ ▭ ▭ ▭ ▭  what Claude looked at — click to see the source moment]         │
│ ────────────────────────────────────────────────────────────────────────────── │
│ Три своих подхода — не копия:                                                  │
│ ┌ A ─────────────────┐ ┌ B ─────────────────┐ ┌ C ─────────────────┐           │
│ │ Тот же темп,       │ │ Хук-загадка        │ │ Один длинный план  │           │
│ │ но без лица        │ │                    │ │ и 3 факта текстом  │           │
│ └────────────────────┘ └────────────────────┘ └────────────────────┘           │
│ [ Использовать как направление ]   [ Только ритм ]   [ Сохранить ]            │
└────────────────────────────────────────────────────────────────────────────────┘
```

- Rows are a 96px label column in `--text-3` plus values in `--t-body`. Swatches are 14px squares with `--r-xs`.
- The rhythm sparkline uses 4px bars in `--text-2`.
- **Originality rule, shown as a line under the card:** «Gargona берёт приёмы, а не кадры. Ничего из чужих роликов не попадёт в ваш проект без вашего решения.»
- «Использовать как направление» writes the brief and storyboard. It never imports third-party footage. The copy never says «скопировать» or «как у них».

### 5.5 Project workspace

```
┌ toolbar 44 (bg-0, drag region) ───────────────────────────────────────────────────────────────────────┐
│ G·crown  Интро канала ▾  ● Сохранено    [ Монтаж | Создание | Ревью | Моушн ]   ◉ Claude монтирует 3/7   [Экспорт] ⋯ ─□✕│
├─6─┬────────────────────────────┬─6─┬──────────────────────────────────────────┬─6─┬─────────────────────────┬─6─┤
│   │ CLAUDE island (bg-1, r12)  │   │ VIEWER island (stage, r12)               │   │ SIDE island             │   │
│   │ [Claude Доска Текст Головы]│   │ 9:16 · 1080p · 30 к/с   Зоны  ◐ Вписать ⋯ │   │ [ Медиа | Создать ]     │   │
│   │ ─────────────────────────  │   │         ┌──────────────┐                 │   │ ⌕ Найти…    Все ▾  ▦ ≡  │   │
│   │ thread (§5.6)              │   │         │              │                 │   │ [▭][▭][▭]               │   │
│   │                            │   │         │    FRAME     │                 │   │ [▭][▭][+]               │   │
│   │                            │   │         │              │                 │   ├─────────────────────────┤   │
│   │                            │   │         └──────────────┘                 │   │ INSPECTOR (§4.9)        │   │
│   │ ┌ composer ─────────────┐  │   │   ╭ glass HUD ──────────────────────╮    │   │ ▭ talk.mp4  Видео  ⋯    │   │
│   │ │ Что поменять?         │  │   │   │ |◁ ◁ ▶ ▷ ▷|  0:12,3 / 0:48  ⟲ ◁) ⤢│    │   │ Кадр ▾ …                │   │
│   │ └───────────────────────┘  │   │   ╰─────────────────────────────────╯    │   │                         │   │
├───┴────────────────────────────┴───┴──────────────────────────────────────────┴───┴─────────────────────────┴───┤
│ TIMELINE island (full width in Монтаж)          ╭ agent bar: ⟲ Режу паузы · 3/7  Пауза Esc  Взять управление  Следить ╮│
│ ↖V ✂C  ⊓ Привязка  ⇥ Сдвиг     ─●── масштаб  Подогнать   Бит  Титры  Высота ▾                                    │
│ ruler  0:00      0:05      0:10   ◆0:12   0:15      0:20      0:25      0:30                                     │
│ ▭ V2  ◉ ◌ ⊘ │            [ Моушн: Кинетический титр ]                                                           │
│ ▭ V1        │ [talk.mp4 ▓▓▓▓▓▓▓▓ 4,1 с][talk.mp4 ▓▓▓▓▓ 3,0 с][hero.png ░░░ 3 с]                                 │
│ T T1        │      [Подпишись]                                                                                   │
│ ♪ A1        │ [▁▃▅▇▅▃▁▃▅▇█▇▅▃▁▃▅▇▅▃▁ music.mp3 ─────────────────────────────────]                           ▕     │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Grid (paste-ready):**

```css
.app{display:grid;height:100vh;background:var(--bg-0);gap:var(--gutter);padding:0 var(--gutter) var(--gutter);
  grid-template-rows:var(--toolbar-h) minmax(0,1fr) var(--tl-h);
  grid-template-columns:var(--claude-w) minmax(0,1fr) var(--side-w);
  grid-template-areas:"bar bar bar" "claude viewer side" "tl tl tl";}
.app[data-layout="create"]{grid-template-areas:"bar bar bar" "claude viewer side" "claude tl tl";}
.island{background:var(--bg-1);border-radius:var(--r-l);box-shadow:0 0 0 1px var(--line-1);overflow:hidden;min-width:0;min-height:0}
.island[data-driving]{box-shadow:var(--e-agent)}
```

**Toolbar (44px, `--bg-0`, drag region; interactive controls are `-webkit-app-region: no-drag`):**
- **Left:**
  - The nest mark with its crown. Click goes Home; hovering the crown shows the heads popover.
  - The project name (`--t-title`) with a ▾ menu: Настройки проекта, Переименовать, Дублировать, Версии, Показать в папке, На главную (Ctrl+Shift+H).
  - Save state: «● Сохранено» (`--text-3`), «Сохраняю…», «Не сохранено» (`--warn` dot).
- **Centre:** the layout segmented control (32px), Ctrl+1…4.
- **Right:**
  - The **Claude status pill**, visible only when Claude is active or waiting. 28px, `--r-pill`, `--agent-soft`, `--agent` text, nest glyph.
    - States: «Claude думает…», «Claude монтирует · 3/7», «Claude смотрит кадры», «Claude изучает канал · 4/10», «Ждёт вашего одобрения» (with a dot), «Готово · 7 правок» (fades after 4s), «Не получилось — открыть».
    - Click jumps to the current step in the Brain.
  - **Экспорт:** primary L.
  - ⋯ menu: Настройки (Ctrl+,), Горячие клавиши (?), Справка, Аккаунт и подписка.
  - Native window controls via `titleBarOverlay`.

**Layouts** (stored per project). Switching cross-fades the content and FLIPs the islands; nothing animates `grid-template` over the timeline.

| Layout | Claude island | Viewer | Side island | Timeline | When |
|---|---|---|---|---|---|
| **Монтаж** (Ctrl+1) | `--claude-w`, upper row | max | Медиа + Inspector | full width, `clamp(220px,38vh,52vh)` | default for existing footage |
| **Создание** (Ctrl+2) | **full height**, `clamp(380px,34vw,560px)`, Board and Brain | medium | Создать (gallery) | 26vh, right of the Claude island | default for «Из идеи» and «По референсу» |
| **Ревью** (Ctrl+3) | rail | max | notes rail, 300px | 18vh minimap | watching and leaving notes |
| **Моушн** (Ctrl+4) | `--claude-w` | max | Inspector full height (MotionParams, «Открыть код») | 30vh | motion clip selected; offered as a chip on double-click of a motion clip |

A 9:16 project centres the viewer and widens the side islands by 10%.

**Viewer island:**
- Head row 28px in `--text-3`: format, resolution and fps; «Зоны» (platform UI overlays for Shorts, Reels and TikTok, plus title-safe); zoom (Вписать / 50 / 100 / 200 %); «Заметки» (N); A/B compare against a checkpoint; ⋯.
- The stage is `--stage` with no frame border.
- **Transport HUD:** glass, 44px, `--r-pill`, centred 12px above the bottom of the stage area, class `.on-stage`.
  - Order: |◁ (start), ◁ (frame back), ▶ (play, 36px `--accent` circle), ▷ (frame), ▷| (end) · timecode `--t-tc-l` «0:12,3 / 0:48» (click toggles Pro, double-click edits) · loop · volume · fullscreen.
  - Play morphs ▶↔‖ over 140ms. While scrubbing, the timecode grows to 18/22.
- **Drag-over:** a dashed `--line-3` frame (`--r-l`) on the stage with «Отпустите — импортирую и расшифрую». The snake looks at the drop point.
- **Notes on the frame:**
  - Vermilion regions (2px `--note-fill`, `--r-xs`) with a tag (`--note-fill` bg, `--on-note` text, `--t-caption` 550).
  - Claude's reply to a note shows as a lilac thread line ending in a reply chip.
  - Overlays live in `.viewer-stage { isolation: isolate }` at `--z-stage`.
- **InkLayer, "circle and say":** hold Alt and drag to draw a vermilion ink loop. An ask box appears at the loop («Что здесь сделать?»), and Claude receives the region and the frame.

**Side island:** tabs «Медиа | Создать».
- **Медиа:** filters Все / Видео / Аудио / Фото / Сгенерировано, grid or list, and drag to the timeline.
- When a clip is selected, Медиа collapses to a 56px strip and the Inspector takes the column. Deselecting restores it.

**Signatures (setting-controlled):**
- **Lights down** (Settings › Внешний вид › «Свет в зале при просмотре»: Приглушать / Не трогать; default Приглушать):
  - After 1.2s of playback with no pointer movement, the **Claude and side islands** fade to opacity .5 over `--dur-scene`.
  - The timeline dims only in Ревью and Stage mode, and even then the playhead and the current clip (`.is-current`) stay at full opacity.
  - Any pointer movement or keypress restores everything within 140ms.
- **Ambient frame glow** («Свечение кадра», default on in dark; off in light, High contrast and Focus contrast):
  - A 32×18 canvas samples the current frame every 200ms during playback, and on seek or pause (only on pause in reduced motion).
  - It is drawn behind the viewer island, scaled to the island plus 64px, with `filter: blur(48px) saturate(1.3)` at 22% opacity, so the void gutters take on the light of the shot.
  - Budget: 0.3ms or less per sample.
- **Stage mode** (F or Ctrl+.): the islands slide out (`--dur-slow`) and the viewer fills the void with 24px margins. Transport, agent bar and notes become glass HUDs that auto-hide after 2s idle. T peeks the timeline. Esc or F exits.
- **Driving state:** while Claude acts inside an island, that island gets `data-driving` (`--e-agent`) and a corner badge «Claude монтирует» (`--t-micro`, `--agent-soft`). Fade in and out over `--dur-base`.

**Keyboard map (shown in the ? sheet, grouped):**
- Playback: Space play/pause, J/K/L shuttle, ←/→ one frame, Shift+←/→ 1 s, Home/End.
- Editing: V select, C blade, S split at playhead, Del delete, Shift+Del ripple delete, Shift+S snapping, Ctrl+Z / Ctrl+Shift+Z undo/redo, Ctrl+D duplicate, T title, M marker.
- Timeline: +/− zoom, Shift+Z fit.
- Notes: N note mode, Alt+drag ink.
- Claude: Ctrl+Enter ask about the selection, Esc pause Claude (when focus is not in a field).
- Navigation: Ctrl+K palette, Ctrl+J Claude island, Ctrl+I side island, Ctrl+1…4 layouts, F stage, Ctrl+E export, Ctrl+S save, Ctrl+Shift+H Home, Ctrl+, settings, ? shortcuts.

### 5.6 Brain chat (Claude tab)

```
┌ Claude island ─────────────────────────────────────────────┐
│ ⟲ Claude · Монтирует          [ План | Делать ]   ⋯         │  ⋯ = Новая беседа · История ·
│ ─────────────────────────────────────────────────────────  │      Инструкции студии · Навыки
│                         ┌──────────────────────────────┐   │
│                         │ Убери паузы и сделай         │   │  you: bg-3, right
│                         │ субтитры как у @канала       │   │
│                         │ ▭ talk.mp4   ◎ Досье @channel│   │
│                         └──────────────────────────────┘   │
│ ⟲ Точка возврата · 14:32 · перед 7 действиями     Вернуть  │
│ ⟲ Claude · 14:32                                           │
│ Понял. Сначала план — таймлайн не трогаю:                  │  no bubble, --t-read
│ ┌ План · 4 шага · ~2 мин · 0 кр. ────────────────────────┐ │
│ │ ●  Найти паузы длиннее 0,6 с                           │ │
│ │ ◐  Вырезать паузы                                      │ │  ◐ = --agent arc
│ │ ○  Субтитры по слову ▸ стиль из досье                  │ │
│ │ ○  Проверить на кадрах                                 │ │
│ │                                [Изменить] [Запустить ⏎]│ │
│ └────────────────────────────────────────────────────────┘ │
│ ┌ Монтаж · 7 действий · 4,2 с ─────────────────────── ▾ ┐ │
│ │ ✂ Разрезал talk.mp4 ×5                    [▭]  ✓      │ │
│ │ ⌫ Убрал 5 пауз (−4,2 с)                   [▭]  ✓      │ │
│ │ T Добавил субтитры 0:00–0:48              [▭]  ◐      │ │
│ └────────────────────────────────────────────────────────┘ │
│ Что я посмотрел  [▭ 0:03][▭ 0:09][▭ 0:14][▭ 0:22]          │  greyscale → colour
│ ✓ Проверено: длина 0:44, хук на 0:01                       │
│ ~ Допущение: субтитры жёлтые, как в досье                  │
│ ┌ Нужно одобрение · Higgsfield ──────────────────────────┐ │
│ │ 4 кадра-обложки 9:16 · ~90 кр. · ~2 мин                │ │
│ │ [ Черновик | Финал ]        [Изменить] [Одобрить ⏎]    │ │  Одобрить = Agent button
│ │ Одобрять такие автоматически до 100 кр.                │ │
│ └────────────────────────────────────────────────────────┘ │
│ Какой финал?  [● Призыв подписаться] [Вопрос] [Свой…]      │
│ ─────────────────────────────────────────────────────────  │
│ [Выделено: 2 клипа ✕] [Кадр 0:12 ✕]                        │
│ ┌────────────────────────────────────────────────────────┐ │
│ │ Что поменять?                                          │ │  composer, r16, agent focus
│ │ +  @  /  (mic)                 [План|Делать]      (↑)  │ │
│ └────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────┘
```

**Modes:**
- **План:** Claude describes the changes and the timeline is untouched. The plan card offers «Запустить».
- **Делать:** Claude executes, but the approval gates still stop for spend and destructive actions.
- The mode is remembered per project. A new project from Home starts in План.

**Permission tiers** (also explained in Settings › Claude):

| Action type | Behaviour |
|---|---|
| Reads (look, transcribe, research, list) | never ask |
| Edits on the timeline | run; a checkpoint is written before each batch |
| Spend (head generation with credits) | approval card. Auto-approve under N credits per item (Settings, default 0 = always ask). |
| Destructive outside the timeline (delete media files, overwrite an export, edit another app's config) | ask every time |

**Pause, don't stop:**
- Esc pauses after the current tool call. The ledger shows ⏸ and the remaining steps become editable.
- «Продолжить» resumes; «Отменить остальное» ends the run. A checkpoint is always available.

**Header:**
- The status word: Готов / Думает / Монтирует / Смотрит / Ждёт.
- While running, a one-line summary of what Claude is thinking appears under the header in `--text-3` («Ищу лучший хук в интервью…»).

**⋯ menu:**
- Новая беседа · История (per project).
- **Инструкции студии:** persistent preferences sent with every request, e.g. «режь плотно, титры крупные, без мата». Also in Settings › Claude.
- Навыки.

**Scroll:**
- The thread sticks to the bottom while Claude streams, unless the user scrolled up. In that case a «↓ Новое» chip appears.
- Long replies stream smoothly: no layout jumps; images reserve their aspect ratio.

**Errors:**
- Claude unavailable: a banner in the island «Claude Code не отвечает · Проверить» with the reason. The editor keeps working.
- Tool failure: a ✕ row with «Почему?», which expands to the human-readable error and «Попробовать снова».

### 5.7 Board (Доска)

Narrow (in the Монтаж island): a vertical list. In Создание (≥ 520px): a grid of 2–3 columns, plus an optional storyboard filmstrip docked above the timeline.

```
┌ Доска ─────────────────────────────── [Сетка | Лента]  [▶ Аниматик] ┐
│ Бриф                                                       Изменить │
│ 30-секундный шортс для канала: новый Kling за 3 факта,             │  --t-read, click to edit
│ для тех, кто ещё не пробовал. Тон — уверенный, без хайпа.          │
│ ──────────────────────────────────────────────────────────────────  │
│ Кадры · 6 · 0:29                               [Собрать на таймлайн] │
│ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌ ─ ─ ─ ─ ┐                  │
│ │ thumb    │ │ thumb    │ │░░hatch░░ │   нет      │                  │
│ │       ✓  │ │          │ │ ⟲ 40 %   │ │ кадра   │                  │
│ └──────────┘ └──────────┘ └──────────┘ └ ─ ─ ─ ─ ┘                  │
│ 1 Хук «Это…»  2 Факт 1    3 Факт 2     4 Факт 3                     │
│ 3 с · Готов   4 с · На тл 5 с · Higgs  3 с · План                   │
│ ──────────────────────────────────────────────────────────────────  │
│ Референсы                              [+ Ссылка, файл или канал]   │
│ [▶ yt thumb] [tg avatar] [image]   roles: [Темп] [Цвет] [Титры] [Хук]│
│ Досье стиля · @channel (collapsed card, §5.4)            Открыть   │
│ ──────────────────────────────────────────────────────────────────  │
│ Заметки · 3 открыты      (list; click = seek + open region)         │
└─────────────────────────────────────────────────────────────────────┘
```

- **Shot card:** 16:9 thumbnail (96px tall in narrow mode), number and title (`--t-title`), then a duration chip and a status pill.
  - Statuses: План (outline), Генерируется (`--hatch-agent` animated plus %, head glyph), Готов, На таймлайне (✓), Одобрен (`--ok` dot).
  - While Claude works on a shot, the card gets a lilac ring.
  - Drag to reorder. Drop media onto a shot to fill it.
- **Reference roles** are filter chips (toggles), not selects.
- **«▶ Аниматик»** plays the shots in sequence in the viewer with their durations.

### 5.8 Heads (Головы)

A grid of head cards (2 columns in the island; 3–4 in the Home › Головы page).

```
┌ Головы · 6 подключено · 1 работает ───────────────────────────────┐
│ Встроенные                                                        │
│ ┌ ✂ Монтаж ──────── ◖|◗ ┐ ┌ ✦ Моушн ───────── ◖|◗ ┐                 │
│ │ таймлайн, разрезы,   │ │ HTML/GSAP/three.js,  │                 │
│ │ субтитры             │ │ кадр в кадр          │                 │
│ └──────────────────────┘ └──────────────────────┘                 │
│ Подключённые                                                      │
│ ┌ ▣ Higgsfield ─── ◖|◗ ┐ ┌ ♪ ElevenLabs ─── ◖–◗ ┐                  │
│ │ видео · ~15–90 кр.   │ │ голос, музыка, SFX   │                  │
│ │ ⟲ 1 задача · 40 %    │ │ нужен вход            │                  │
│ └──────────────────────┘ └──────────────────────┘                  │
│ Стоит подключить                                                  │
│ ┌ ◇ Tripo 3D ───── ◖ ◗ ┐  [Как подключить]                           │
└───────────────────────────────────────────────────────────────────┘
```

- **Card:** `--bg-2`, `--r-l`. Monochrome head glyph tile (28px, `--bg-3`, `--r-m`), name (`--t-title`), what it makes (`--t-caption` `--text-2`), and a cost or speed hint.
- **Status as the slit eye** (top-right, 16px):
  - Open slit, `--text-1`: «Подключена».
  - Half-closed, `--warn`: «Нужен вход».
  - A closed line, `--text-4`: «Не подключена».
  - Working: the slit is `--agent` with a job line «⟲ 1 задача · 40 %» (2px progress).
  - The status text is always present for screen readers.
- **Actions:** «Как подключить» (an inline guide that copies the command or opens the official page; **Gargona never stores third-party credentials**), «Задачи» (the job list with ETA and cost), «Отключить».
- The crown on the titlebar mark mirrors this list.

### 5.9 Transcript (Текст)

- Header: «Расшифровка · talk.mp4 ▾», the speech language («Русский / Oʻzbekcha / English / Авто»; Uzbek uses the dedicated model), search, and «Убрать слова-паразиты (12)».
- Body: `--t-read`, measure 62ch. Paragraphs per speaker, with the speaker label (`--t-caption` 600 `--text-3`) and a human timestamp.
  - The current word during playback: `--bg-4` background.
  - Filler words: dotted underline in `--text-3`.
  - Low-confidence words: a dashed `--warn` underline.
- **Editing by text:** select words and press Del. The words get `--hatch-remove` and a strikethrough in `--text-4`; the timeline shows the same hatch on the affected range. «Применить» ripples the cut; Ctrl+Z restores.
- Click a word to seek. Double-click a word to correct it (this does not change the audio).
- Uzbek text renders `ʻ` (U+02BB) correctly; never substitute an apostrophe.

### 5.10 Create gallery (side island › Создать)

- Top: the prompt «Опишите — Claude сделает» (Claude-input focus style).
- Left column of categories:
  - Титры, Плашки, Данные, Переходы, Субтитры.
  - «Сгенерировать»: Изображение, Видео, Голос, Музыка, Звуки, 3D.
- Grid of 16:9 cards with 2s loops (hover to play, posters at rest).
- Generation cards describe outcomes («Кадр-обложка», «Голос за кадром»), with the provider glyph (14px, 60%) and a cost line («~40 кр. · ~1 мин» or «бесплатно · локально»).
- Every card offers «Вставить» (at the playhead) and «Спросить Claude» (a variation in the project's style). Cards can be dragged to the timeline.
- Unavailable heads show the card greyed with «Подключить ▸».

### 5.11 Export

```
┌ Экспорт ───────────────────────────────────────────────────── ✕ ┐
│ ┌ YouTube ┐ ┌ Shorts · Reels ┐ ┌ Telegram ┐ ┌ Черновик ┐ ┌ С альфой ┐ │  preset cards 112×72
│ │ 1080p   │ │ 1080×1920      │ │ ≤ 2 ГБ   │ │ 720p     │ │ ProRes   │ │  selected: 1.5px --select
│ └─────────┘ └────────────────┘ └──────────┘ └──────────┘ └──────────┘ │
│ Файл      [ Интро канала.mp4                                   ]   │
│ Сохранить ~/Gargona Projects/Интро канала/exports      Изменить   │
│ ▸ Подробнее: кодек H.264 · 30 к/с · 12 Мбит/с · AAC 320           │
│ [■] Проверить кадры перед экспортом (Claude)                      │
│ Примерно 84 МБ · ~40 с                                            │
│                                        [Отмена]  [ Экспортировать ⏎ ] │
└────────────────────────────────────────────────────────────────────┘
```

- **Presets** (mapped to the existing `youtube`, `social`, `fast` and `hevc`, plus Telegram and alpha):

  | Preset | Output |
  |---|---|
  | YouTube | H.264 1080p |
  | Shorts · Reels · TikTok | H.264 1080×1920 |
  | Telegram | H.264, size-capped |
  | Черновик | 720p, fast |
  | HEVC | under «Подробнее» |
  | С альфой | ProRes 4444 or WebM alpha, for motion only |

  The preset follows the project format by default.
- **«Проверить кадры перед экспортом»:** Claude gazes at 6 key frames and reports in the Brain before rendering. Off by default for Черновик.
- **Progress** (the dialog stays open, or it can be minimised to the toolbar):
  - A live thumbnail of the current frame, a 2px `--accent` bar, «Экспортирую… 42 % · осталось ~20 с», and «Отменить» (Danger).
  - When minimised, a toolbar pill shows the progress. The snake visits the Export button once at the start, then returns to the nest.
- **Done:** a «Готово» check, then «Показать в папке», «Открыть», «Поделиться в Telegram» (opens a share sheet and never posts). A toast appears if the dialog was minimised.
- **Failure:** the human-readable reason, «Попробовать снова» and «Сохранить журнал».

### 5.12 Settings

A sheet 880×640 with a left nav (200px; rows 32px). Changes apply live, and there is no Save button.

| Section | Contents |
|---|---|
| Общие | Язык интерфейса · При запуске (Главная / Последний проект) · Папка проектов · Автосохранение (каждые 30 с) · Звук запуска |
| Внешний вид | Тема (Тёмная / Светлая / Как в системе) · Контраст (Обычный / Высокий / Приглушённый) · Плотность (S / M / L) · Меньше движения · Меньше прозрачности · Свечение кадра · Свет в зале при просмотре |
| Claude | Модель · Усилие · Режим по умолчанию (План / Делать) · Автоодобрение до N кр. · Инструкции студии (textarea) · **Присутствие Claude** (Змея / Курсор / Только подсветка / Выключено) · Скорость присутствия (Спокойно / Обычно / Быстро) · Показывать авторство Claude на клипах |
| Монтаж | Время (Минуты и секунды / Таймкод) · Привязка · Слова-паразиты · Язык речи по умолчанию · Длина паузы для вырезания |
| Головы | the same cards as §5.8 |
| Горячие клавиши | searchable list; rebinding later |
| Подписка | §5.13 inline |
| О программе | version, «© 2026 ARTIFICIUM», licences, «Пройти тур заново», «Сохранить журнал» |

Project-specific settings (name, frame rate, resolution, speech language) live in **Настройки проекта** (project ▾ menu), not here.

### 5.13 Activation (subscription)

Shown when there is no valid licence (after the trial ends or on a new machine), and inline in Settings › Подписка. It is a full-window card on `--bg-0`, like onboarding.

```
┌──────────────────────────────────────────────────────────────────────┐
│                         ⟲G                                           │
│                  Подписка Gargona          ← --t-display-s           │
│          Gargona работает по подписке: оформите её на сайте          │
│                     или войдите через Telegram.                      │
│                                                                      │
│   ┌ Войти через Telegram ──────────────┐  ┌ Ввести ключ ───────────┐  │
│   │ 1. Откройте бота   [Открыть бота]  │  │ [ GRG-XXXX-XXXX-XXXX ] │  │
│   │ 2. Отправьте код:  K7Q-2MX  ⧉      │  │ [ Активировать ]       │  │
│   │    [QR 120px]                      │  │                        │  │
│   │ ◐ Жду подтверждения…               │  │                        │  │
│   └────────────────────────────────────┘  └────────────────────────┘  │
│                                                                      │
│        Нет подписки?  [ Купить на сайте ↗ ]     Вопросы — @support    │
└──────────────────────────────────────────────────────────────────────┘
```

- **Telegram (primary):**
  - «Открыть бота» opens the `t.me/<bot>?start=<code>` deep link.
  - A 6-character code (mono, copy button) and a QR are shown. The app polls the licence API.
  - Success: the member card flips in, «Активировано · Pro до 12 ноября», then «В студию».
- **Key:**
  - The mask `GRG-XXXX-XXXX-XXXX` is auto-uppercased and auto-dashed, and paste is accepted.
  - Error: «Ключ не подошёл — проверьте символы или войдите через Telegram».
- **States:**
  - Пробный (N дней).
  - Активна (до date).
  - Истекает (3 days or fewer; a `--warn` chip on Home and in the toolbar ⋯).
  - Истекла.
  - Офлайн: «Нет сети — работаем ещё 6 дней», a 7-day grace period.
  - Устройств слишком много: «Отключите старое устройство в кабинете».
- **When expired** (proposal; the owner decides the policy): projects open, play and export what already exists. Editing and Claude features show «Продлите подписку, чтобы продолжить», with «Продлить» linking to the site. Never lock users out of their own files.
- **Never** take card data in the app. Payment happens only on the website's provider page in the browser.

### 5.14 Review notes flow

1. Press N (or «Заметки» in the viewer head). The cursor becomes a crosshair; drag a region.
2. A note composer appears at the region: «Что не так?», with Enter to send.
3. Choose «Отправить Claude» (default) or «Только заметка».
4. The pin appears on the ruler and in Board › Заметки, and the tab shows a vermilion count.
5. Claude takes the note: the snake gazes at that frame, fixes it, and replies on the note thread in lilac.
6. The creator marks it «Решено», or Claude does when instructed. Resolved notes collapse to a grey pin. Ревью lists notes in time order.

---

## 6. Agent presence: the Snake («Змея»)

### 6.1 Choice

The final choice is **a luminous lilac snake**: C's strand of light given A's body and behaviours. Why:
- It is the brand (Gargona is a gorgon).
- It is what the owner asked for.
- A line of light reads as "Claude" rather than as a cartoon mascot, so it stays premium during long sessions.
- A body that *travels* between islands makes Claude's work legible: you see where it is, what it touches, and what it is about to do.

Alternatives stay in Settings › Claude › «Присутствие Claude»:

| Mode | What it shows |
|---|---|
| **Змея** (default) | the full presence |
| **Курсор** | a lilac pointer with a «Claude» tag, Figma-style, with the same choreography |
| **Только подсветка** | afterglow, driving border, status pill and toasts only. This is the default under reduced motion. |
| **Выключено** | the status pill only |

### 6.2 Anatomy

- **Body:** a chain of 28 points spaced 6px apart (about 168px long). It shortens to 12 points (72px) when the snake travels less than 160px.
  - Drawn as one stroke tapering from 3px at the neck to 0.75px at the tail, colour `--agent-core`.
  - **Dark theme:** a glow pass underneath at line width +6px, `globalAlpha .22`, composite `--agent-blend` (`lighter`). No `shadowBlur`.
  - **Light theme:** no glow; the core is `--agent`, with a 1px `--bg-1` outline pass for separation.
- **Head:** the logomark's almond, 11×7px, oriented along the velocity, filled with `--agent-core` in dark and `--agent` in light.
  - Vertical slit pupil, 1×4px, in `--on-agent` (dark) or `#FFF` (light).
  - The pupil widens (scaleX 1→2.4) when gazing and closes to a line when listening.
- **Tongue:** two 4px vermilion lines that flick for 120ms. Shown **only** at the start of a task and in onboarding, never per action.
- **Speech label:** a glass pill 14px from the head, `--t-caption` `--text-1`, max 240px. A verb plus an object: «Режу паузы», «Переношу клип», «Смотрю кадры».
  - Shown on the first action of each plan step; lingers 2.4s.
  - Never covers the playhead or the current selection: it flips side to avoid them.
- **Nest:** the titlebar mark. At rest the canvas is hidden and the SVG mark is the snake.
  - On the first activity event, the mark turns `--agent`. The canvas snake is born at the mark's head position and **uncoils**: its points start on the mark's arc and unwind over 240ms.
  - When the queue is empty for 1.5s, it travels back and **coils** into the mark (300ms), the canvas hides, and the mark blinks once (the eye scaleY 1→0.1→1 over 160ms).

### 6.3 Behaviours (verb → choreography)

Every edit is **already applied** when the animation starts. The snake illustrates; it never delays or blocks the engine.

Durations below are for «Обычно». «Спокойно» is ×1.4 and «Быстро» is ×0.6.

| Verb | Triggering methods | Choreography | Duration |
|---|---|---|---|
| **travel** | any target change | the head follows a cubic Bézier from the current position to the target anchor. Control points are offset perpendicular to the path by 15% of the distance (an arc that bends toward the window centre). `--ease-in-out`. The body follows by physics. | clamp(distance / 1.4 px·ms⁻¹, 180, 480) ms |
| **look** (gaze) | `timeline_look`, `motion_look`, `notes_look`, `media_frames` | the snake travels to the top centre of the viewer and the slit widens. **Viewfinder brackets** (four 12px corners, 1.5px `--agent`) snap onto the frame with `--spring-soft`. A scan band (24px, `--agent-soft` gradient) sweeps top to bottom. Each frame looked at is cloned in greyscale and flies to the Brain's gaze filmstrip (`--ease-in-out`), where it regains colour after 400ms. | brackets 240ms, scan 600ms, each fly 320ms |
| **strike** (cut) | `timeline_split_clip`, `split_all`, `auto_cut_silence`, `remove_words` | the head hovers 8px above the cut x on the clip's lane and rises 8px (80ms), then **strikes** down (`--ease-coil`, 140ms), drawing a 1px `--agent` line through the lane. The two halves FLIP apart by 2px and back (`--spring-soft`), and the line fades over the afterglow. Chains: up to 12 strikes 90ms apart, hopping along; more than that shows the first 12 plus a «×N» badge. | 220ms per strike |
| **bite and carry** (move) | `timeline_move_clip`, drag between tracks | the head nudges into the clip's top-left corner (the clip lifts: `--e-2`, translateY −2px), then the clip FLIPs from the old rect to the new one along the head's path. It drops with `--spring-soft`, then afterglow. | travel plus 320ms |
| **pull** (trim) | `timeline_trim_clip` | the head grabs the moved edge, the edge slides (FLIP on a width proxy via `scaleX` of an overlay), then afterglow | 260ms |
| **ink** (create) | `add_clip`, `add_text`, `motion_create`, `motion_from_template`, `captions_generate`, `storyboard_assemble` | if the source is a Media tile, the head bites the tile and carries a 48px ghost to the lane. Then the head traces the new clip's top edge left to right while the clip reveals with `clip-path: inset(0 100% 0 0)` → `inset(0)`. Afterglow. | 360ms |
| **swallow** (remove) | `timeline_remove_clip`, `remove_range`, delete media | a ghost of the removed clip (from the rect cache) is bitten and pulled down 12px while it fades. Ripple neighbours slide via FLIP. | 300ms |
| **tune** (set) | `timeline_set_clip`, `add_effect`, `set_effect`, `set_track`, `motion_update`, `brand_set` | if the Inspector shows that field, the head touches the row (`data-inspector-field`); otherwise it touches the clip. The row's agent dot appears, numbers tick to the new value (`--dur-base`), then afterglow. | 240ms |
| **fork** (head job) | generation through any connected head (image, video, voice, music, 3D) | a thin strand (1px, no head body) forks off the snake's body and travels to the placeholder (Media bin or timeline lane) with the head's glyph (12px) at its tip. The placeholder shows `--hatch-agent` plus %. The main snake keeps working. When the job is done, the fork retracts and the placeholder **hatches** (left-to-right fill reveal). The crown tick for that head pulses while the job runs. | fork 400ms; lives while the job runs |
| **listen** | `media_transcribe`, `media_beats` | the head rests on the media tile with its slit closed; a 2px slit progress runs along the tile | while running |
| **read** (research) | YouTube watch, Telegram read, web research | the head sits on the research card in the Brain and the eye scans left and right (0.9s cycle) | while running |
| **wait** | approval or question pending | the head rests on the approval card's border; it blinks slowly every 4s | until answered |
| **flinch** (error) | any `ok:false` | the head recoils 6px, the body kinks (2 jitter cycles over 160ms), the stroke flashes `--warn` for 400ms, and a toast appears | 400ms |
| **export** | `export_start` | travel to the Export button, one tongue flick, back to the nest | travel × 2 |
| **undo** | `history_undo` by Claude | the reverse choreography of the undone verb, at ×0.6 | — |
| **done** | queue empty for 1.5s | travel to the nest, coil, blink; the status pill shows «Готово · 7 правок» | 300ms |

**Offscreen targets:**
- If «Следить» is on (default in Создание), the timeline or list scrolls smoothly (`--dur-base`) to bring the target into view before the action.
- If it is off, the snake stops at the island edge with its head pointing out and the label «→ 0:42». Clicking the label scrolls there.

### 6.4 Event contract

The `ActivityEntry` in `src/shared/types.ts` already has `source`, `method`, `summary`, `ok` and `target {clipId, trackId, mediaId}`. S5 extends it, keeping backward compatibility:

```ts
export interface ActivityEntry {
  id: ID; at: number; source: "ui" | "claude" | "system"; client?: string;
  method: string; summary: string; ok: boolean;
  target?: { clipId?: string; trackId?: string; mediaId?: string };
  // S5 additions
  verb?: "look" | "strike" | "move" | "trim" | "ink" | "remove" | "tune" | "fork" | "listen" | "read" | "wait" | "export" | "undo";
  clipIds?: string[];                 // every clip touched (splits create new ids)
  time?: number;                      // seconds: cut point, look time, playhead target
  times?: number[];                   // batched cuts / looked-at frames
  from?: { trackId: string; start: number; end: number };  // pre-change geometry
  to?: { trackId: string; start: number; end: number };
  field?: string;                     // inspector field key for "tune"
  head?: string;                      // head id for "fork" / approval
  jobId?: string; progress?: number;  // fork lifecycle
  stepLabel?: string;                 // RU/EN human label for the speech bubble and the step card
  planStep?: { index: number; total: number };
}
```

- **Presentation layer:** `src/shared/activity-labels.ts` maps `method` and the arguments to `verb`, `stepLabel` and a human summary. It is the only place that turns tool calls into words. It never outputs IDs and resolves names («talk.mp4», «Кинетический титр»).
- **Only `source: "claude"` animates the snake.** UI-originated events never do.

### 6.5 Choreography engine (renderer)

Files:
- `src/renderer/presence/controller.ts`: queue, pacing, target resolution.
- `src/renderer/presence/snake.ts`: physics and canvas drawing.
- `src/renderer/presence/flip.ts`: FLIP helpers.
- `src/renderer/presence/Presence.tsx`: canvas, label, brackets.
- `src/renderer/presence/cursor.ts`: the cursor variant.

1. **Targets are resolved from the DOM through data attributes** that components must render:
   - `data-clip-id` (already on clips) and `data-media-id` (already on media tiles);
   - `data-track-id`;
   - `data-region="viewer|timeline|inspector|media|board|brain|export|heads"`;
   - `data-inspector-field="<key>"`;
   - `data-shot-id`, `data-note-id`, `data-approval-id`.
   The anchor is the element's top-left plus (12, 8) for clips, the centre for buttons, and the top centre for the viewer.
2. **Rect cache for FLIP and ghosts:** after every timeline commit (`useLayoutEffect`), store `{clipId → DOMRect}`. When an event names clips:
   - For moves and trims, compute the inverse transform from the cached rect to the new rect, apply it before paint, then animate to identity in step with the head.
   - For removals, render a ghost `div` at the cached rect.
3. **Queue and pacing:**
   - Events are queued in arrival order. Consecutive same-verb events on the same track merge into a chain.
   - If the queue latency exceeds 1.5s, the controller **fast-forwards**: it collapses the backlog into one summarised gesture per verb (for example, 7 strikes become 3 visible strikes plus «×7»), then resumes real time.
   - Animations are interruptible: a new event for the same clip cancels the old animation at its current value.
4. **Yielding to the user:**
   - The canvas has `pointer-events: none`.
   - If the user's pointer comes within 64px of the head, the snake glides 32px away.
   - If the user starts a drag, trim or text input in the island Claude is driving, the snake parks at the island corner and that clip's animations are skipped (afterglow only).
   - The agent bar offers «Взять управление».
5. **Modals:** when a modal, sheet or the palette opens, the snake returns to the nest immediately (120ms fade) and the queue keeps advancing silently.
6. **Frame loop:**
   - One `requestAnimationFrame` loop runs only while the snake is out of the nest or brackets or forks are visible.
   - The canvas covers the window at `--z-agent` with `devicePixelRatio` capped at 2, and is resized on window resize.
7. **Physics:** follow-the-leader. Each point moves toward the previous point until it is at the spacing distance. A sine undulation is added perpendicular to travel: amplitude 3px × speed factor, wavelength 48px. At rest there is no undulation, only breathing.

### 6.6 Performance budget

- Snake draw: 0.6ms per frame or less at 1920×1080. No `shadowBlur`, one path per pass.
- No layout reads in the loop: rects are resolved once per action and on scroll or resize through a `ResizeObserver` and scroll listeners.
- At most 2 forks drawn at once; more show as «+N» on the crown.
- While video plays, the snake must not drop the viewer below 60fps on the reference machine (RTX-class GPU, 1080p project). Checked in S8 with a 30s capture during playback and a 7-cut plan.

### 6.7 Accessibility

- An `aria-live="polite"` region announces actions in text («Claude: разрезал talk.mp4 на 0:12,3»), throttled to one message per 2s with summaries («ещё 4 разреза»).
- **Reduced motion:**
  - The default mode becomes «Только подсветка».
  - If the user picks «Змея» anyway: no travel (teleport plus a 120ms fade), no strike animation (the line just appears), brackets without spring, no scan sweep, no undulation.
- **High contrast:** the strand gets +1px width and the glow is replaced by a 1px `--bg-0` outline.
- The snake never carries information that is not also in the Brain step card and the status pill.

### 6.8 Cursor variant («Курсор»)

- A 16px lilac arrow (`--agent-core`, 1px `--bg-0` outline) plus a name tag pill («Claude», `--agent-core` bg, `--on-agent` 11/14 550) at 10px offset. Same travel.
- The glyph swaps per verb:
  - strike: blade
  - move: grab hand
  - look: slit eye
  - ink: pen
  - tune: slider
  - wait: hourglass ring
- Brackets, afterglow, forks (as a thin dotted line) and the FLIP choreography are the same as for the snake.

---

## 7. UI copy

### 7.1 Voice

- **Calm, short, concrete.** Address the user as «вы» (lowercase), with no capitalised «Вы». Exclamation marks appear only in the onboarding greeting. There is no hype vocabulary: «магия», «революционный», «ИИ сделает всё» never appear.
- **Buttons are infinitive verbs:** «Создать», «Экспортировать», «Вернуть», «Одобрить». Never «ОК» or «Да»: name the action. Confirm dialogs ask a question («Удалить 3 клипа?») and the button repeats the verb («Удалить»).
- **Claude speaks in the first person, past tense for done actions and present for running ones:** «Разрезал talk.mp4 на 0:12,3», «Смотрю кадры». Russian convention treats «Claude» as masculine. Claude never says «я ИИ» and never apologises at length.
- **Errors say what happened, why if known, and what to do:** «Не получилось экспортировать: на диске нет места. Освободите 2 ГБ или выберите другую папку.»
- **Cost and time come before commitment:** «~90 кр. · ~2 мин». Never surprise spend.
- **Originality language:** «направление», «приёмы», «свой подход». Never «скопировать», «как у них» or «клон».
- **No emoji in UI strings.** Claude's chat replies may contain them only if the user wrote them first.

### 7.2 Typography of strings

- Quotes are «ёлочки», with „лапки“ inside them. Use «ё» everywhere («Тёмная», «ещё»).
- Use an em dash with spaces for clauses (« — »), an en dash for ranges («0–3 с»), and a real minus («−3 дБ»).
- Put a non-breaking space before units and between a number and its noun: «12,3 с», «130 %», «84 МБ», «6 роликов».
- Use the decimal comma in RU and the decimal point in EN. Thousands use a narrow no-break space in RU («12 400»).
- Dates and relative times: «2 ч назад», «вчера», «12 окт», «до 12 ноября» (via `Intl`).
- Plurals use `Intl.PluralRules` (one / few / many): «1 клип, 2 клипа, 5 клипов». Never «клип(ов)».
- **Length budget:** RU strings run about 25–30% longer than EN. Every fixed-width control is sized for RU. Truncation uses an ellipsis plus a tooltip, and never cuts numbers.
- **Uzbek (next):** Latin script with `ʻ` (U+02BB) in «Oʻzbekcha», «oʻ», «gʻ». Never substitute an ASCII apostrophe in UI strings.

### 7.3 Key strings (RU / EN)

| Key | RU | EN |
|---|---|---|
| brand.line | Много голов. Один взгляд. | Many heads. One gaze. |
| brand.tagline | Студия, где монтирует Claude | The studio where Claude edits |
| brand.publisher | © 2026 ARTIFICIUM | © 2026 ARTIFICIUM |
| home.greeting | Добрый вечер, {name} | Good evening, {name} |
| home.question | Что снимаем сегодня? | What are we making today? |
| home.prompt.ph | Опишите идею или вставьте ссылку на ролик или канал | Describe an idea or paste a link to a video or channel |
| home.create | Создать проект: «{q}» | Create project: “{q}” |
| home.continue | Продолжить | Continue |
| home.empty | Первый проект — за минуту. Начните с идеи, с видео или с примера. | Your first project takes a minute. Start from an idea, a video or an example. |
| home.drop | Отпустите — создам проект и импортирую | Drop to create a project and import |
| home.getstarted | Освоиться | Get started |
| home.learn | Уроки и разборы | Lessons and breakdowns |
| mode.blank / idea / ref / template / files | Пустой проект / Из идеи / По ролику или каналу / Шаблон / Из файлов | Blank / From an idea / From a video or channel / Template / From files |
| np.title | Новый проект | New project |
| np.untitled | Без названия {n} | Untitled {n} |
| np.create | Создать | Create |
| layout.* | Монтаж / Создание / Ревью / Моушн | Edit / Create / Review / Motion |
| save.* | Сохранено / Сохраняю… / Не сохранено | Saved / Saving… / Unsaved |
| status.thinking | Claude думает… | Claude is thinking… |
| status.editing | Claude монтирует · {i}/{n} | Claude is editing · {i}/{n} |
| status.looking | Claude смотрит кадры | Claude is checking frames |
| status.studying | Claude изучает канал · {i}/{n} | Claude is studying the channel · {i}/{n} |
| status.waiting | Ждёт вашего одобрения | Waiting for your approval |
| status.done | Готово · {n} правок | Done · {n} edits |
| agentbar.pause / resume / takeover / follow | Пауза / Продолжить / Взять управление / Следить | Pause / Resume / Take over / Follow |
| brain.ph.empty | Попросите Claude… | Ask Claude… |
| brain.ph | Что поменять? | What should change? |
| brain.mode | План / Делать | Plan / Do |
| plan.run | Запустить | Run |
| plan.edit | Изменить | Edit |
| checkpoint | Точка возврата · {time} · перед {n} действиями | Checkpoint · {time} · before {n} actions |
| checkpoint.revert | Вернуть | Revert |
| checkpoint.toast | Вернул к {time} · Ctrl+Shift+Z — отменить | Reverted to {time} · Ctrl+Shift+Z to undo |
| approve.title | Нужно одобрение · {head} | Needs approval · {head} |
| approve.ok | Одобрить | Approve |
| approve.auto | Одобрять такие автоматически до {n} кр. | Auto-approve these up to {n} credits |
| gaze.title | Что я посмотрел | What I looked at |
| verify.ok / assume / fail | Проверено / Допущение / Не вышло | Checked / Assumed / Couldn't |
| step.why | Почему? | Why? |
| step.service | Показать служебные | Show service calls |
| code.show | Показать код моушна | Show motion code |
| brain.instructions | Инструкции студии | Studio instructions |
| brain.skill.save | Сохранить беседу как навык | Save conversation as a skill |
| ref.study | Изучить стиль | Study the style |
| ref.estimate | Посмотрю {v} последних роликов и прочитаю {p} постов · ~{m} мин · бесплатно | I'll watch the last {v} videos and read {p} posts · ~{m} min · free |
| dossier.title | Досье стиля | Style dossier |
| dossier.approaches | Три своих подхода — не копия | Three original approaches, not a copy |
| dossier.use | Использовать как направление | Use as direction |
| dossier.rule | Gargona берёт приёмы, а не кадры. Ничего из чужих роликов не попадёт в ваш проект без вашего решения. | Gargona borrows techniques, not footage. Nothing from other people's videos enters your project without your decision. |
| viewer.drop | Отпустите — импортирую и расшифрую | Drop to import and transcribe |
| note.prompt | Что не так? | What's wrong here? |
| ink.prompt | Что здесь сделать? | What should happen here? |
| note.send | Отправить Claude | Send to Claude |
| note.resolved | Решено | Resolved |
| clip.menu.delete / ripple | Удалить / Удалить со сдвигом | Delete / Ripple delete |
| track.mute / solo / lock | Без звука / Соло / Заблокировать | Mute / Solo / Lock |
| inspector.empty | Выберите клип — или спросите Claude | Select a clip, or ask Claude |
| inspector.changed | Claude: было {a} → стало {b} · Вернуть | Claude: {a} → {b} · Revert |
| export.title / run | Экспорт / Экспортировать | Export / Export |
| export.progress | Экспортирую… {p} % · осталось ~{t} | Exporting… {p}% · ~{t} left |
| export.check | Проверить кадры перед экспортом | Check frames before export |
| export.done | Готово · Показать в папке | Done · Show in folder |
| heads.state | Подключена / Нужен вход / Не подключена | Connected / Sign-in needed / Not connected |
| heads.how | Как подключить | How to connect |
| presence.* | Змея / Курсор / Только подсветка / Выключено | Snake / Cursor / Highlights only / Off |
| onb.lang | Язык и тема | Language and theme |
| onb.claude | Подключим Claude | Connect Claude |
| onb.claude.sub | Gargona работает на вашей подписке Claude. Ключи не нужны. | Gargona runs on your Claude subscription. No keys needed. |
| onb.claude.missing | Claude Code не найден | Claude Code not found |
| onb.recheck / later | Проверить снова / Позже | Check again / Later |
| onb.what | Что вы снимаете? | What do you make? |
| onb.channel | Покажите ваш канал | Show us your channel |
| onb.channel.sub | Claude изучит стиль в фоне — досье появится в Референсах | Claude will study the style in the background; the dossier will appear in References |
| onb.ask | Выделите — и спросите | Select, then ask |
| onb.note | Заметка на кадре | A note on the frame |
| onb.done | Вы в студии | You're in the studio |
| member.no | Участник № {n} | Member #{n} |
| share.tg | Поделиться в Telegram | Share to Telegram |
| nav.skip / next / back / start | Пропустить / Дальше / Назад / Начать | Skip / Next / Back / Start |
| plan.trial | Пробный · осталось {n} дней | Trial · {n} days left |
| plan.pro | Pro · до {date} | Pro · until {date} |
| plan.expiring | Истекает через {n} дня | Expires in {n} days |
| plan.expired | Подписка закончилась · Продлить | Subscription ended · Renew |
| act.title | Подписка Gargona | Gargona subscription |
| act.sub | Gargona работает по подписке: оформите её на сайте или войдите через Telegram. | Gargona works by subscription: get it on the website or sign in with Telegram. |
| act.tg | Войти через Telegram | Sign in with Telegram |
| act.code | Отправьте боту код | Send this code to the bot |
| act.key | Ввести ключ | Enter a key |
| act.ok | Активировано · Pro до {date} | Activated · Pro until {date} |
| act.badkey | Ключ не подошёл — проверьте символы или войдите через Telegram | That key didn't work. Check the characters or sign in with Telegram. |
| act.offline | Нет сети — работаем ещё {n} дней | Offline: {n} days of access left |
| act.buy | Купить на сайте | Buy on the website |
| link.channel | Наш Telegram-канал | Our Telegram channel |
| err.claude | Claude Code не отвечает · Проверить | Claude Code isn't responding · Check |
| err.generic | Не получилось: {reason}. {fix} | That didn't work: {reason}. {fix} |
| confirm.close | Закрыть без сохранения? | Close without saving? |
| snake.labels | Режу паузы · Переношу клип · Смотрю кадры · Делаю титры · Подбираю музыку · Слушаю речь · Изучаю канал | Cutting pauses · Moving a clip · Checking frames · Making titles · Picking music · Listening · Studying the channel |

---

## 8. Website direction: the Gargona subscription site

> **Владелец, 2026-10-11:** издатель Gargona — **ARTIFICIUM** (именно так, заглавными, на всех языках). Подписка называется просто «Подписка Gargona» / «Gargona obunasi» / «Gargona subscription»; название Telegram-канала нигде не пишется — ссылка на него подписана «Наш Telegram-канал» / «Telegram kanalimiz» / «Our Telegram channel», а адрес задаётся в настройках. Сайт — на трёх языках: русский (по умолчанию), oʻzbekcha (латиница, апостроф U+02BB ʻ в oʻ/gʻ), English. Переключатель языка в шапке, выбор сохраняется, по умолчанию — язык браузера (`uz*` → узбекский, `ru*` → русский, иначе английский), `<html lang>` и hreflang на каждую локаль. Приложение тоже получает три языка интерфейса (S4).

**Purpose:** sell the Gargona subscription through the owner's Telegram channel and this site. The publisher is **ARTIFICIUM**: every page footer and the legal pages carry «© 2026 ARTIFICIUM». The site has 3 jobs:
1. Make the product feel inevitable in 10 seconds.
2. Take payment through a provider's hosted page.
3. Give the member a calm account area: subscription, licence, devices, downloads.

The site is in `site/` (S7). It reuses `tokens.css` and is built with Vite and React, so there is no new UI stack. A small Node API handles licence checks and the payment webhook.

### 8.1 Look

- **Visual system:** the same «Взгляд» system on the web: the dark void (`--bg-0`), islands, paper CTAs, lilac only for Claude, Unbounded for headlines (hero `clamp(36px, 6vw, 88px)`, weight 300) and Inter for everything else.
- **One brand flourish:** the `--gaze-gradient` glow behind the hero product shot and on the member card edge. There is no lime and no conic "AI aurora".
- **Hero = the product itself, not a stock render.** A frameless app window mock (an `--r-l` island set on the void) plays a silent 20–24s loop: the snake uncoils, gazes at the frame, strikes three cuts, inks captions, and coils back. The ambient frame glow spills onto the page.
  - Pattern references: Framer and Granola put the live product in the hero; Linear uses product UI with captions.
  - Under the window there is a «Fig.»-style caption in `--text-3`: «Claude монтирует шортс за 40 секунд. Реальная запись, без ускорения.» Use this caption only if it is literally true.
- **Measured pattern targets** (`site-measurements.json`): the hero h1 is at least 56px on desktop with tight tracking (−2% to −3.5%); the background is near-black (`#08080A`, compare Linear `#08090A`); one CTA plus one ghost link.
- **Phone layout:** the hero becomes a 9:16 loop of the app on a Shorts project, which suits the audience.

### 8.2 Pages

| Route | Content |
|---|---|
| `/` | **Hero:** h1 «Много голов. Один взгляд.»; sub «Студия, где монтирует Claude: идея, генерация, монтаж, моушн и звук — в одном окне.»; CTA «Попробовать 7 дней» (paper) and «Как это работает» (ghost, scrolls to the demo). **Sections:** (1) «Claude работает у вас на глазах»: three looping clips (strike, carry, gaze) with one-line captions. (2) «Головы»: the heads strip with monochrome glyphs and what each makes; «подключайте свои подписки — без наших кредитов». (3) «Изучает ваш канал»: an animated Style Dossier card. (4) «Правки по кадру»: the notes flow. (5) «Вместо пяти вкладок»: a plain text list of what Gargona replaces (no competitor logos, no unverifiable claims). (6) Тарифы. (7) FAQ. (8) Footer: «Наш Telegram-канал» (configurable URL, the channel is never named), legal links, «© 2026 ARTIFICIUM». |
| `/pricing` | The same pricing block, full. A Monthly / Yearly toggle (yearly −20%, owner decides). Cards: «Пробный · 7 дней · бесплатно», «Pro · месяц», «Pro · год». **Prices are placeholders the owner sets.** Below, a plain-text feature matrix (Raycast-style) and «Генерации идут через ваши подписки — мы не продаём кредиты» as the differentiator. |
| `/login` | «Войти через Telegram» (Telegram Login Widget or the bot deep link). No passwords. Email is optional, only for receipts. |
| `/app` (кабинет) | The member dashboard (§8.3). |
| `/checkout/:plan` | Server creates the invoice and redirects to the **provider's hosted page** (lava.top was researched: `scratchpad/s1/site-research/lava-top-openapi.yaml`). Test mode first; real keys are the owner's. Return URLs: `/app?paid=1`, `/pricing?cancelled=1`. |
| `/download` | Windows installer, version, size, SHA-256, «Что нового». |
| `/legal/*` | Оферта, политика конфиденциальности, возвраты (required for RU payments). |

### 8.3 Member dashboard (`/app`)

```
┌──────────────┬────────────────────────────────────────────────────────────────────┐
│ G gargona    │  Добрый вечер, Ислам                                    (ИС) Выйти │
│              │  ┌ member card (r20, gaze edge, tilt) ┐  ┌ Подписка ──────────────┐ │
│ ⌂ Обзор      │  │ G  Ислам С.                         │  │ Pro · до 12 ноября      │ │
│ ⇩ Скачать    │  │    Участник № 0427 · с окт 2026     │  │ ◔ ещё 23 дня            │ │
│ ⌘ Устройства │  │    Pro · годовая                    │  │ [Продлить] [Сменить]    │ │
│ ₽ Платежи    │  └─────────────────────────────────────┘  └────────────────────────┘ │
│ ? Помощь     │  ┌ Приложение ────────────────────┐  ┌ Устройства · 1 из 2 ──────┐ │
│              │  │ Gargona 1.0 для Windows · 312 МБ│  │ DESKTOP-7Q · 2 ч назад  ✕ │ │
│ ──────────── │  │ [Скачать]  Что нового →         │  │ [Привязать устройство]    │ │
│ Наш          │  └─────────────────────────────────┘  └───────────────────────────┘ │
│ Telegram-    │  ┌ Ключ лицензии ─────────────────────────────────────────────────┐ │
│ канал ↗      │  │ GRG-••••-••••-7K2Q   [Показать] [Копировать]                     │ │
│              │  └─────────────────────────────────────────────────────────────────┘ │
│              │  Платежи   12.10.2026 · Pro год · 9 990 ₽ · Оплачено · Чек ↗          │
└──────────────┴────────────────────────────────────────────────────────────────────┘
```

- The layout uses islands on the void, just like the app. Cards are `--bg-1` with `--r-l`.
- The licence key is masked by default. «Показать» asks for nothing extra, because the session is already authenticated.
- Device unbinding asks for confirmation.
- The prices in the mock-up are illustrative only.
- Expiry states mirror the app: a `--warn` banner at 3 days or fewer; «Продлить» is the only primary button.

### 8.4 Rules

- No fabricated testimonials, user counts or "as seen in" logos. Use only real numbers the owner provides.
- No dark patterns: the price and renewal terms appear next to the button; cancelling is one click in `/app`.
- Telegram share links open `t.me/share`, and the user posts.
- Accessibility is the same as in the app (AA contrast, keyboard, reduced motion: the hero video becomes a poster with a play button).
- Performance: hero video at 2 MB or less (AV1/H.264 fallback, poster first), LCP under 2.5s on 4G, no third-party scripts except the Telegram widget and the payment redirect.
- Russian first, English second, Uzbek later. `<html lang>` is set per locale; hreflang alternates.

---

## 9. Implementation plan and acceptance

### 9.1 Order (maps to `docs/ROADMAP.md`)

| Stage | Build |
|---|---|
| **S3** | `tokens.css` and font imports; `<html>` data attributes and the `prefs` → attributes sync; window `backgroundColor` and `titleBarOverlay`; inline intro in `index.html` plus `Intro.tsx`; `Onboarding.tsx` (7 steps, sample project); `Home.tsx` (rail, prompt, tiles, grid with scrub sprite, checklist); `NewProjectSheet.tsx`; project save to `~/Gargona Projects/<name>/<name>.gargona` with autosave; `Activation.tsx` shell; routing intro → onboarding → home ⇄ project. |
| **S4** | Island grid and layouts (Монтаж, Создание, Ревью, Моушн); toolbar with crown and status pill; the timeline reskin (clip kinds, RMS waveforms, ruler, playhead, track headers, scrollbar); Inspector rows (NumberScrub, Claude-changed dots, generation history); Brain (step cards via the presentation layer, plan ledger, checkpoints, approval cards, gaze filmstrip, composer); Board; Heads; Transcript; Create gallery; Export; Settings; command palette; menus, dialogs, toasts and tooltips; High and Focus contrast; reduced motion and transparency; delete the migration aliases. |
| **S5** | `presence/*` (snake, cursor, highlights-only), the ActivityEntry extension, `activity-labels.ts`, the data attributes in all components, FLIP, ghosts, forks, the crown, the aria-live announcer, the presence settings. |
| **S6** | Research cards, the reference study flow, Style Dossier rendering, Board reference roles. |
| **S7** | `site/` per §8, plus Activation wired to the licence API. |

### 9.2 Audit fixes this system closes

| Audit finding | Fix |
|---|---|
| Light theme: white text on white surfaces | tokens on `:root[data-theme]`, colour re-declared on `html` (§3.1) |
| Notes drawn over the Export and Settings dialogs | z-scale, `isolation: isolate` on the stage, overlays hidden under modals (§3.8) |
| A collapsed column leaves an empty 420px void | collapse computed in React through custom properties (§3.6) |
| The viewer overflows at 1280px | `minmax(0,1fr)` grid plus breakpoints (§3.6) |
| Fixed-px panels at 1100–1920px | clamp tokens (§3.6) |
| «fx1» badge | effects glyph plus count plus tooltip (§4.10) |
| Six timecode formats | one formatter, Human and Pro modes (§3.5) |
| Light theme leaves clips dark | per-theme clip tokens; label scrim only over thumbnails (§3.2, §4.10) |
| Serif text at random | no serif in the chrome (§3.5) |
| Blank frame at boot | inline intro plus window `backgroundColor` (§3.1, §5.1) |
| Empty motion clips | thumbnail sampled at 50% (§4.10) |
| Playhead tag covers clip names | tag inside the ruler band (§4.10) |
| Tracked uppercase headers (MEDIA, INSPECTOR) | sentence case (§3.5) |
| Raw IDs in chat («…kenburns to 582ee3453a56») | presentation layer, human labels (§4.11, §6.4) |
| Grey, faint audio waveforms | RMS bars in track colour, theme-aware (§4.10) |
| Two visual languages (Folio serif and sans pills) | one token set, one component grammar (§4) |

### 9.3 Acceptance checklist (every screen, S4 and S8)

- [ ] No raw hex values in component CSS (`grep -E '#[0-9a-fA-F]{3,8}' src/renderer/components` only finds `tokens.css` and SVG brand assets).
- [ ] Every text/background pair passes AA in dark, light and High contrast. Re-run `contrast.mjs` after any token change.
- [ ] Every action is reachable by keyboard and focus is always visible; the palette, menus and dialogs trap and return focus.
- [ ] With reduced motion: no travel, no springs, no scan, the intro is static, and everything still works.
- [ ] With reduced transparency or High contrast: no glass, and the hierarchy still reads.
- [ ] 1100×680, 1280×800, 1440×900 and 1920×1080 screenshots: the viewer is at least 55% wide, there is no horizontal overflow and no empty voids.
- [ ] RU strings fit (no clipped labels). Uzbek sample text renders `ʻ`.
- [ ] Notes and the snake never draw over modals.
- [ ] Snake at 60fps during playback with a 7-cut plan. The draw cost is logged.
- [ ] Every Claude action shows up both on the canvas and in the step card, with human labels.

## 10. Implementation notes (S3–S4b, as built)

Deviations from this spec that were decided during implementation:

- **G-coil mark** was redrawn: a tapering body and an almond head with a vertical slit (geometry generated in `src/renderer-next/brand/geometry.ts`, two optical sizes, the eye from 32 px). §3.10's equal-weight path is superseded.
- **Onboarding** has 7 steps: welcome, language (RU/UZ/EN — Uzbek is full, not «скоро»), interests, channel, Claude (with the heads strip), «Выделите — и спросите» (a procedural sample studio where the real snake engine edits; always marked «демо»), done.
- **Keyboard:** Ctrl+I stays «import media»; the side island toggles with Ctrl+\. J/K/L are «−5 s / pause / play» (no variable-speed shuttle: the viewer has no rate API yet).
- **Toolbar** button «Новое / Yangi / New» (to avoid three different «Создать» words); Home › Головы and Home › Референсы are pages of Home (Референсы shows an empty state until dossiers exist across projects); the «Освоиться» checklist hides step labels below 1320 px; workspace toasts sit below the island heads.
- **Transcript word correction** (`media.transcriptEdit`) is not part of undo (analysis lives outside the project): it is reverted from the toast or «Вернуть» on the corrected word.
- **Engine additions used by the UI:** `timeline.addClips` (several clips, one undo), `timeline.removeRanges` (transcript cuts, one undo), `timeline.setClip {mediaId}` (Заменить…), `project.duplicate`, export presets `telegram` (≤ 2 GB) and `fast` (720p draft).
- **Licence card:** the site sends `holder {name, telegram, memberNo, memberSince}` with `/api/license`; until the first refresh the card shows the OS user name without «№».
