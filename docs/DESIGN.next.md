# DESIGN.md — черновик правок «Взгляд 2.0» (ВЗ.6)

**Статус: черновик.** `docs/DESIGN.md` не тронут. Правки вносятся одним отдельным коммитом после «да» владельца (план 18, ВЗ.6; 27 §10). Источник — заметка 27 «Интерфейс и анимации — Взгляд 2.0», редакция 3 от 18.10.2026: «Правила против хаоса» Х1–Х5, §1–§6 и список §10. Номера строк ниже — по `docs/DESIGN.md` на 18.10.2026.

## Кратко (для владельца)

Почти всё здесь — прямое следствие вашего указания от 18.10 («анимации не ради анимаций»): в покое ничего не движется, одно заметное движение на экране, змея — единственный персонаж, рука человека не анимируется, работа не ждёт анимацию. Отдельного «да» ждут четыре места:

| # | Что | Где ниже | Срок (27 §0.1) |
|---|---|---|---|
| 1 | Текст §3.9 п. 4–5: «в покое не движется ничего» и «один персонаж и его тихие следы» — по кадрам ВЗ.4a | §2.4, §3.9 | 01.11 |
| 2 | «Сначала план» вместо «План \| Делать», с автовключением на больших правках | §4.11, §5.6, §5.12 | 25.10 |
| 3 | «Создать» = генерация, «Добавить ▾», раскладка «Создание» → «Сборка» — после проверки на 5 тестерах | §5.3, §5.5, §10 | 08.11 |
| 7 | «Про» по умолчанию → пресет «Студийный»; в онбординге «Про» спрашиваем раскладку клавиш | §5.2, §5.12 | 08.11 |

Остальное (ниже по разделам) — по таблицам 27 и «Проверке каталога». В конце — пять мест, которых нет в списке 27 §10, но которые нарушают Х3 так же, как убранные; предлагаю внести тем же коммитом.

Как читать: **Сейчас** — цитата или суть текущего текста; **Станет** — готовый текст на английском, как весь DESIGN.md (строки интерфейса — по-русски).

---

## §2.3 The gorgon without kitsch

**Сейчас (стр. 123):** «There is at most one serpent motif per screen region, and the copy has no serpent puns.»

**Станет:**
> There is **one noticeable motion per screen** (X2): while a peak plays, nothing else noticeable moves anywhere in the window; a second peak waits or plays its short variant. Priority: the nest → the crown → everything else. The credits ring is not in the toolbar. The copy has no serpent puns.

## §2.4 Principles, п. 2

**Сейчас (стр. 127):** «Calm by default, alive when Claude works. The workspace has no idle animation except the snake's slow breathing in the nest, which is off in reduced motion.»

**Станет:**
> 2. **Calm by default, alive only while Claude works.** At rest nothing moves, the nest included. The one exception is the snake's quiet presence while Claude works (X3).

## §3.4 Colour rules

**Сейчас (стр. 329):** «The ambient frame glow (§5.5) is the only decorative colour, and it comes from the user's own footage.»

**Станет:** строка удаляется вместе со свечением кадра (§5.5). Вместо неё:
> - **Lilac is a line and a light, never a fill.** No lilac gradients, radial glows or sparkles ✦ anywhere (the existing ones go in ВЗ.30). The margins around the frame stay neutral.

## §3.9 Motion tokens

**Токены — заменить блок CSS (стр. 523–541) на:**

```css
:root{
  --dur-instant:80ms;    /* press, checkbox, toggle; the seam flash of a human ripple */
  --dur-fast:140ms;      /* hover, tooltip in, chip, list insert, play/pause morph */
  --dur-base:200ms;      /* popover, tab indicator, segmented */
  --dur-slow:320ms;      /* sheet/dialog, island collapse */
  --dur-scene:560ms;     /* lights-down, intro beats, onboarding step */
  --dur-afterglow:1600ms;/* lilac ring fade on Claude-touched elements */
  --dur-intro:2600ms;    /* first-run intro; later launches 500ms */
  --dur-fade:120ms;      /* opacity change; stays under reduce */
  --dur-peak:1200ms;     /* tier T3 */
  --dur-hatch:480ms;
  --dur-coil:300ms;      /* the «done» ring */
  --dur-petrify:140ms;
  --dur-revive:360ms;
  --stagger-wave:24ms;
  --cascade-max:300ms;   /* the whole cascade, T3 only */
  --ease-out:cubic-bezier(.16,1,.3,1);
  --ease-in:cubic-bezier(.4,0,1,1);
  --ease-in-out:cubic-bezier(.65,0,.35,1);
  --ease-coil:cubic-bezier(.7,0,.2,1);
  --ease-snap:cubic-bezier(.2,0,0,1);
  --spring-soft:cubic-bezier(.16,1,.3,1);   /* fallback without linear() */
  --spring-pop:cubic-bezier(.34,1.56,.64,1); /* fallback without linear(); SCALE ONLY on small things */
}
@supports (transition-timing-function: linear(0, 1)){
  :root{
    --spring-soft:linear(0,.06 2.4%,.24 5.2%,.55 9.6%,.84 15.2%,1.01 21.6%,1.04 26%,1.035 31%,1.01 40%,.998 52%,1);
    --spring-pop:linear(0,.151,.468,.799,1.048,1.182,1.213,1.175,1.106,1.036,.986,.959,.955,.964,.98,.994,1.004,1.009,1.01,1.007,1);
  }
}
/* the person's choice beats the system: no attribute = «Как в системе» */
:root[data-motion="studio"]{--dur-peak:400ms;--dur-hatch:200ms;--dur-scene:200ms;--dur-afterglow:800ms;--stagger-wave:0ms;--cascade-max:0ms}
:root[data-motion="reduce"]{--dur-fast:0ms;--dur-base:0ms;--dur-slow:0ms;--dur-scene:0ms;--dur-peak:0ms;--dur-hatch:0ms;--dur-coil:0ms;--dur-petrify:0ms;--dur-revive:0ms;--stagger-wave:0ms;--cascade-max:0ms;--dur-afterglow:600ms}
@media (prefers-reduced-motion: reduce){
  :root:not([data-motion]){--dur-fast:0ms;--dur-base:0ms;--dur-slow:0ms;--dur-scene:0ms;--dur-peak:0ms;--dur-hatch:0ms;--dur-coil:0ms;--dur-petrify:0ms;--dur-revive:0ms;--stagger-wave:0ms;--cascade-max:0ms;--dur-afterglow:600ms}
}
```

Под блоком — три примечания:
> - `data-motion` takes `studio`, `full` («Обычный») or `reduce`; no attribute means «Как в системе». `prefs.motion` grows from `system | full | reduce` to `system | studio | full | reduce`. There is no `show`: the «Показ» preset is gone (X4).
> - The reduced-motion rule is `:root:not([data-motion])`. The old `:root:not([data-motion="full"])` also fired over the person's «Студийный» or «Выкл» (bug in `tokens.css:280`).
> - `linear()` sits behind `@supports`: a `var()` holding an unknown `linear()` is invalid at computed-value time and falls back to `ease`, not to the previous line (Telegram on iOS 16). `@supports` guards CSS only: JS reads the curve from the computed token or checks `CSS.supports('transition-timing-function','linear(0,1)')` before `element.animate` (`intro/boot.ts:223` holds `linear(...)` as a string).

**Правила — п. 1–6 (стр. 544–549) станут:**
> 1. A response to a direct action of the person is instant (tier T0): no animation, at most an 80ms opacity flash of a guide or seam. Undo and redo are not animated. Scene transitions (the intro, lights-down) are the only longer ones, and any input interrupts them.
> 2. Animate `transform` and `opacity` freely. `clip-path`, `stroke-dashoffset` and `filter` only on layers under ≈ 0.1 Mpx, never during playback and at most two at once. Never animate `backdrop-filter`, `width`, `height`, `top`, `left` or `background-position` (use FLIP). Never animate `grid-template-*` over the timeline: layout presets switch with a 200ms cross-fade of the islands' content plus a FLIP of the island rects.
> 3. **Motion explains state** (X1). Every animation shows one of four things: cause and effect of an action, a change of state, the progress of a long operation, or what Claude is doing. If turning it off loses nothing, it does not exist. There are no spinners and nothing animates on scroll inside the app.
> 4. **At rest nothing moves** (X3). The only exception is the snake's quiet presence while Claude works. The nest does not breathe.
> 5. **One character and its quiet traces** (X2). The snake is the only character; everything else is its trace without a head — a thin line, an opacity change, a short stitch — and only on a change of state, by frequency tier. One choreographed sequence (the intro); Home appears with one opacity change, without a staggered entrance.
> 6. **Reduced motion and «Выкл»** (OS setting or Settings › Движение): only opacity changes of `--dur-fade` (120ms) or less, numbers change without rolling; the snake switches to «Только подсветка» (§6.7); the intro becomes a static mark.

**Новые п. 7–15:**
> 7. **Who started it, and frequency tiers.** A direct action of the person: T0, white guide, no head. A batch command of the person (3+ edits) and system processes (export, import, generation, transcription): white, no head, progress by events, the finale by tier. Claude: lilac, with the head (only `source: "claude"` animates the snake, §6.4). A note of the person: vermilion, appears instantly. Tiers: T0 every second (none, or opacity ≤ 80ms, `--dur-instant`); T1 every minute (140–200ms, a spring without visible overshoot, `--dur-fast`/`--dur-base`); T2 a few times per project (≤ 600ms, interruptible, `--dur-scene`/`--dur-hatch`); T3 rare events only (≤ 1.2s, `--dur-peak`); T4 weekly or rarer (the member card).
> 8. **Presets** «Студийный / Обычный / Выкл»: T1 ≤ 140 / 140–200 / opacity ≤ 120ms; T2 ≤ 200 / ≤ 600 / opacity ≤ 120ms; T3 ≤ 400ms without the head over the timeline / ≤ 1.2s / opacity ≤ 120ms with numbers at once; cascade 0 / ≤ 300ms (T3 only) / 0. «Про» starts in «Студийный», «Быстрый» and «Авто» in «Обычный»; `prefers-reduced-motion` gives «Выкл» until the person picks a preset. The snake's pace («Медленно / Обычно / Быстро», ×1.4 / ×1 / ×0.6) changes only its travel; tier ceilings are absolute.
> 9. **One peak per action, one result per action, one peak per screen.** The result is the text of the status pill (М6), never a second result in the header or a toast.
> 10. **Any input ends a peak within one frame** (`finish()`), and the input still happens: a click targets the object id under the pointer taken before `finish()`; a drag offset is recomputed from the final rect; a click on the ruler during a peak uses the final layout. A single press of Shift, Ctrl or Alt ends the peak and does nothing else.
> 11. **No loops.** An indicator without a percentage («slit») runs at most 5s, then becomes a static label with the elapsed time. Progress moves only on real progress events, at most once a second and only by ≥ 1 physical pixel, as a `linear` CSS transition as long as the gap between events; progress has no rAF of its own. At rest: no rAF, no snake tweens, empty `document.getAnimations()`. Progress shows the real share of work, never a timer.
> 12. **Colour says who acts:** Claude — lilac with the head; the system — white without the head; notes — vermilion.
> 13. **Repeat is short** (X4). The same action again within 10 minutes (estimate) plays the short variant; after its fifth showing a peak plays the short variant for good.
> 14. **Battery and software compositing** (§6.6): the speech bubble becomes solid, presence draws every other frame, T3 plays short; without the GPU only «Студийный» and «Только подсветка».
> 15. **Rules against chaos X1–X5 are binding** (owner, 18.10.2026): every animation has a job; one noticeable motion per screen; nothing moves at rest except the snake's presence while Claude works; work never waits for an animation; full peaks and «Сохранить момент» happen only on the rare events (the first export of a project, a master's verdict, the first «Убрать паузы» in a project, the first Spira run, the camera pass over a previz, the member card). Every animation in code carries its catalogue id and what it shows (27 «Проверка каталога»); an animation without that entry fails the test.

## §4.10 Timeline parts

**Сейчас (стр. 764):** «**Ripple:** neighbours slide via FLIP, `--dur-base` `--ease-out`.»

**Станет:**
> **Ripple of the person** (Shift+Del, drag, trim): neighbours are in place at once; the closed seam flashes for 80ms (opacity, `--dur-instant`). A ripple by Claude moves via FLIP (≤ 200ms) with the afterglow; a click during it targets the clip that was under the pointer.

## §4.11 Brain parts

**Сейчас (стр. 810–811):** нижняя строка поля ввода «+ @ / mic · · · План / Делать segmented · send»; «Esc pauses Claude».

**Станет:**
> - Bottom row: + (files, links), @, /, mic · · · the chip **«Сначала план»** · send. With the chip on, Claude shows the plan before touching the project; a change that would touch more than 10 clips or 30 s of timeline (estimate) shows the plan first even with the chip off. The word «режим» belongs to Быстрый, Про and Авто only.
> - Enter sends, Shift+Enter makes a new line, Esc pauses Claude **from the composer or the Claude line only**, ↑ in an empty composer edits the last message.

**Сейчас (стр. 813–817):** «Agent bar: a glass pill at `--z-hud`, centred on the top edge of the timeline island, overlapping its toolbar row…» с «Пауза Esc», «Взять управление», «Следить».

**Станет:**
> - **The Claude line.** Claude's status line merges into the tab row of the Claude island. It carries the agent controls: «Пауза», «Взять управление», «Следить», **«Скрыть змею»**. Nothing floats over the timeline toolbar any more (that row holds Привязка · Сдвиг · масштаб · Вписать · Бит · Титры · Высота · ⋯ exactly while Claude works). With the Claude island collapsed, the same controls open from the status pill in the toolbar.
>   - «Взять управление» pauses Claude and gives the timeline back; «Продолжить» resumes with a re-plan.
>   - «Следить» scrolls the timeline to follow the snake, but never scrolls an island that is under the pointer.
>   - «Скрыть змею» leaves «Только подсветка», shows «Змея скрыта · Показать» in the line and makes the crown and progress strands static.
> - **Next-step chips** under the Claude line, in a fixed set and order: «Убрать паузы · Субтитры · Проверить кадры · Экспорт», without an entrance animation. A chip that does not apply is grey with the reason in its tooltip; it never disappears. Every chip has a palette entry with a key.

## §4.12 Command palette (Ctrl+K)

**Сейчас (стр. 821):** «Opens with `--spring-soft` from scale .96, translateY 8px and opacity 0, over `--dur-base`.»

**Станет:**
> - Opens with an opacity change of 80ms or less: no spring, no scale, no slide (T0).
> - Groups: Недавние · Действия · Спиры · Проекты · Медиа · Головы · Настройки · Навыки (/). Settings are reachable straight from the palette: «Движение: Студийный», «Скрыть змею», «Тема».

## §5.1 Launch intro

**Сейчас (стр. 867–868):** «Home sections fade up 8px, staggered 40ms (the only stagger in the product)».

**Станет:**
> 2150–2600  mark + wordmark fly to the Home rail logo (shared element, 400ms `--ease-in-out`); Home appears with one opacity change (no stagger).

## §5.2 Onboarding

**Сейчас:** 7 шагов (§10: welcome, язык, интересы, канал, Claude, «Выделите — и спросите», готово); тема переключается «View Transition circular reveal» (стр. 899); гнездо «breathing» на схеме (стр. 885).

**Станет:**
> - **New step 2 «Как будете работать?»** right after the language:
>   - «Сниму — смонтируйте за меня» → **Быстрый**: the Home prompt in Быстрый, the Teacher explains in detail, preset «Обычный»; aha: three drafts from one shoot (М15).
>   - «Монтирую сам, Claude помогает» → **Про**: layout «Монтаж», preset «Студийный» and the question «Какая раскладка клавиш вам привычна?» (Gargona / Premiere Pro / DaVinci Resolve / CapCut, with ВЗ.31) instead of a question about animation; aha: «Выделите — и спросите».
>   - «Веду канал или клиентов» → **Авто**: the 5-minute channel wizard; aha: the week plan in the calendar (static).
>   - Skipping is always possible; the mode changes on Home.
> - The theme switches with a 200ms opacity change (the circular reveal is gone).
> - The nest on the onboarding screen is still (no breathing). One Enter hint, the column at the optical centre, no radial lilac glow behind the mark (ВЗ.30).
> - The coach tour lights the whole island, puts its card to the right above the viewer and leads the snake through the viewer.

## §5.3 Home dashboard

**Станет:**
> - **No format tiles** (стр. 982–984): the format lives in the format chip of the hero prompt; the hero prompt holds «Быстрый | Про», the format chip and «Сначала план». Three mode tiles stay.
> - **Posters without media** (стр. 987): the format outline and the first line of the brief; the «0:00» badge is hidden.
> - **Empty Home** (стр. 996): the ghost 16:9 frame is still from the first frame (no breathing hairline).
> - **Plan chip** (стр. 970–974): the credits/days ring is static, grey during the trial; no animation of spending; red only after the end.
> - **Opening a project** (стр. 995): a 200ms opacity change; the poster no longer zooms into the viewer. The workspace is interactive at once.

## §5.5 Project workspace

**Ambient frame glow (стр. 1154–1157)** — удаляется целиком. Поля вокруг вьювера нейтральные в любом пресете.

**Lights down (стр. 1150–1153)** — по пресету:
> - «Обычный»: after 1.2s of playback with no pointer movement the Claude and side islands fade to .5 (as now).
> - «Студийный»: only in Ревью and Stage, after 3s.
> - «Выкл»: off.

**Выделение (новый пункт под Side island):**
> - **Actions on the selection** live in the Inspector header and the context menu: «Спросить ⌃⏎ · Разрезать S · Заметка N · Заменить… · Удалить». Not in the timeline toolbar (no room at 1100px in Russian) and never a floating bar over the clip.

**Keyboard map (стр. 1160–1167) — дополнения и правки:**
> - **Esc order:** menus and popovers → modes (note, Stage) → the selection → the drawer. Esc pauses Claude only from the composer or the Claude line; elsewhere it never touches Claude («Esc Esc» clears the selection and the plan keeps running).
> - **Keys are bound by `e.code`** (`BracketLeft`, `Digit1`, `F8`…), so they work on EN, RU and UZ layouts. Ctrl+Shift+Enter and Ctrl+Alt+S are not used (AltGr+S types ś on some layouts).
> - Review: F8 / Shift+F8 — next / previous master finding or note; Enter in the findings list — «Исправить».
> - Editing: I / O in / out; ↑ / ↓ previous / next edit point (lists keep their arrows); Q / W ripple-trim to the playhead left / right; Alt+← / Alt+→ nudge the clip by a frame (with Shift by 10); digits, «+» and «−» then Enter jump to a timecode («1:23», «+30»).
> - Markers: M adds, Shift+M / Ctrl+Shift+M next / previous marker. Ctrl+F in the transcript searches; Enter goes to the next hit.
> - A single press of Shift, Ctrl or Alt ends a playing peak and does nothing else.
> - «Сохранить момент» and «Скрыть змею» have no global key: ⋯ of the project, the palette (and the export toast for the moment).
> - Key layouts «Gargona / Premiere Pro / DaVinci Resolve / CapCut» (ВЗ.31); in the Premiere layout Ctrl+K is «add edit» and the palette moves to Ctrl+Shift+P (check for conflicts).

## §5.6 Brain chat (Claude tab)

**Сейчас (стр. 1173, 1208, 1212–1216):** сегмент «План | Делать» в шапке и в поле ввода; «Modes: План … Делать …; A new project from Home starts in План».

**Станет:**
> - The header row is the **Claude line** (§4.11): status, then «Пауза · Взять управление · Следить · Скрыть змею».
> - **«Сначала план»** (a chip in the composer and in the Home prompt) replaces «План | Делать». On: Claude describes the change and the timeline is untouched; the plan card offers «Запустить». Off: Claude executes, and the approval gates still stop for spend and destructive actions. It switches itself on for a change of more than 10 clips or 30 s (estimate). Remembered per project; a new project from Home starts with it on.
> - Under the line: the next-step chips in their fixed order (§4.11).
> - «Pause, don't stop» stays; Esc pauses from the composer or the Claude line only.

## §5.8 Heads (Головы)

**Сейчас (стр. 1303–1307):** «Status as the slit eye» — открытая щель / полуприкрытая / закрытая линия / лиловая щель с прогрессом.

**Станет:**
> - **Status as the crown's teeth** (top-right, 16px): the head's tooth in the crown glyph. Lit `--text-1`: «Подключена». `--warn`: «Нужен вход». A dim stub `--text-4`: «Не подключена». Working: the tooth is `--agent` with the job line «⟲ 1 задача · 40 %» (2px progress by events). The tooth goes out with a 120ms opacity change; no pulse, no glint.
> - The status text is always present for screen readers. The crown on the titlebar mark mirrors this list.

## §5.11 Export

**Сейчас (стр. 1362–1365):** «Claude gazes at 6 key frames and reports in the Brain before rendering»; диалог остаётся открытым или сворачивается.

**Станет:**
> - **«Проверить кадры перед экспортом»** never delays the render: the render starts at once from a snapshot of the timeline, and Claude's check of 6 key frames runs in parallel (М23 «Финальный взгляд»: the full variant only on the first export of a project; later the thumbnails go straight into the findings list). Default: on in «Обычный» (except the Черновик preset), off in «Студийный».
> - After «Экспортировать» the dialog collapses into the toolbar button **«Экспорт 34 %»** (fixed width for the longest RU/UZ/EN string); editing stays allowed. Render progress lives only in that button; there is no second line under the viewer.
> - **Several formats per run** (ВЗ.32): tick 9:16, 16:9 and 1:1 presets in one dialog; one job each, one toast at the end.
> - The snake carries the poster into the toast only when Claude started the export.

## §5.12 Settings

**Станет (таблица разделов):**
> | Внешний вид | Тема · Контраст · Плотность · Меньше прозрачности |
> | **Движение** | Движение: Как в системе / Студийный / Обычный / Выкл · Присутствие Claude: Змея / Курсор / Только подсветка / Выкл · Раскладка клавиш: Gargona / Premiere Pro / DaVinci Resolve / CapCut. «Подробнее» (collapsed): темп змеи (Медленно / Обычно / Быстро), подпись змеи, «Следить», «Свет в зале», экономить на батарее (on), звуки студии (off), предлагать «Сохранить момент» (only after rare events). Changing any of them turns the preset into «Свой (на основе …)» |
> | Claude | Модель · Усилие · «Сначала план» по умолчанию · Автоодобрение до N кр. · Инструкции студии · Показывать авторство Claude на клипах |
> | Горячие клавиши | the layouts above and a searchable list; rebinding with ВЗ.31 |

> «Свечение кадра» and «Меньше движения» leave Внешний вид; «Скорость присутствия (Спокойно / Обычно / Быстро)» becomes the snake's pace «Медленно / Обычно / Быстро» under «Подробнее». There is no switch for the frame glow or for «show peaks in full»: they contradicted X1 and X4. The section opens from the palette («Движение: …») and from the Claude line.

## §6.1 Choice (presence modes)

**Добавить под таблицей режимов (стр. 1447–1452):**
> - **«Скрыть змею»** is one click in the Claude line (and a palette entry): it leaves «Только подсветка» for this session and project, and the line says «Змея скрыта · Показать». This is the WCAG 2.2.2 control (pause, stop, hide): Gargona stays interactive during export and generation, so the loading-indicator exemption does not apply.
> - **No loops** except the snake's presence while Claude works (X3). Under «Выкл» motion the default presence is «Только подсветка», and the line says so (it can be brought back).

## §6.3 Behaviours (verb → choreography)

**Правки таблицы глаголов:**
> - **look** (стр. 1481): the slit and the brackets stay; **the scan band is gone**. Frames petrify with a grey copy over them (opacity, `--dur-petrify` 140ms) instead of a per-frame `filter: grayscale()` from JS, and **revive by verdict**: when Claude releases a frame («fine»), colour returns from the centre (`clip-path: circle()` on a small layer, `--dur-revive` 360ms); a frame with a finding stays stone with a mark. During playback there is no slit or strip at the frame: thumbnails appear in the findings list in place.
> - **strike chains → the zip** (стр. 1482): one command that removes 3+ gaps (Claude's `auto_cut_silence`, `remove_ranges`, `remove_words`, or the person's «Убрать паузы › Применить») no longer plays 90ms strike chains. The track is in its final layout from the first frame; a 4px **«было» lane** above it shows the old layout with hatched cut-outs; the head runs along the lane, the cut-outs collapse behind it (≤ 1.2s whatever the count, ≤ 16 animated on screen), the lane fades, the result goes to the status pill («Готово · 41 пауза · −3:33»). Full variant only on the first «Убрать паузы» in a project; repeats and «Студийный»: no head, one 240ms collapse, ≤ 0.4s; the person's batch: white, no head.
> - **export** (стр. 1493): the final gaze (М23) when the frame check is on; otherwise travel to «Экспорт 34 %» once.
> - **flinch**: only in «Обычный»; «Студийный» shows the ✕ row without the flinch.
> - **Offscreen targets** (стр. 1497–1499): «Следить» (default on in «Сборка» under «Обычный», off in «Студийный») scrolls to the target, but **never scrolls the island under the pointer**; otherwise the head points out with «→ 0:42».

## §6.6 Performance budget

**Станет (вместо стр. 1564–1567):**
> - **Reference machines:** the acceptance laptop is a 4-core notebook with Intel UHD 620 / Iris Xe / Vega, 8 GB, 1920×1080 at 125 %, on battery (estimate): ≥ 60fps video during a peak, ≤ 1 % dropped video frames, ≤ 16 moving layers. The owner's PC (RTX 5080, 239 Hz) is for filming (ВЗ.4b), not for acceptance.
> - **Dropped frames are the main signal:** rAF `dt` jitter with hysteresis (e.g. 3 of the last 30 frames longer than 1.5 periods → degrade: the speech bubble becomes solid, then peaks go short and headless; 2s clean → restore).
> - **Long Animation Frames** (`PerformanceObserver`, `long-animation-frame`) on the main thread; `video.getVideoPlaybackQuality().droppedVideoFrames` during peaks; a Perfetto GPU trace for the two peaks of ВЗ.8.
> - **Frame-rate divisor:** presence draws every k-th frame, k = round(refresh / 60), always, not only on battery. WAAPI on `transform`/`opacity` is not affected.
> - **No-GPU mode:** `app.getGPUFeatureStatus()` reports software compositing → «Студийный», «Только подсветка», a solid bubble.
> - At rest: 0 rAF after 2s of silence, even with a generation running; renderer CPU < 1 % after 10s. During a long Claude plan: renderer + GPU ≤ 15 % of one core on the reference laptop (estimate).
> - `stats()` in `controller.ts` measures only the time to issue canvas commands; «snake ≤ 0.6ms» is a developer hint, not acceptance.

## §6.7 Accessibility

**Добавить:**
> - **Flashes (WCAG 2.3.1):** every rendered moment clip passes IRIS automatically; more than 3 luminance or red flashes per second fails it.
> - **Odometers** and swapped labels are `aria-hidden`, with the real text visually hidden next to them; `aria-live` announces once per batch, never digit columns.
> - **Reduced motion** (стр. 1574): «no scan sweep» goes (there is no scan any more); the rest stays.

## §9.3 Acceptance checklist

**Добавить пункты:**
> - [ ] Rest: after 2s of silence 0 rAF, empty `document.getAnimations()`, `stats().running === false` — also while a generation, a transcription and an export are running. No infinite animation in CSS; nothing from 27 «Отклонено и почему» in the build.
> - [ ] Presets: under «Выкл» no animation longer than 120ms except opacity; under «Студийный» no peak longer than 400ms; `data-motion` has no `show`.
> - [ ] Hit-testing: a click at 50 % of a Claude move selects the clip that was under the pointer; a drag never jumps; a click on the ruler during the zip uses the final layout. A key press mid-peak gives the final state in one frame and loses no input; a lone Shift changes nothing.
> - [ ] Key layouts: every shortcut of §5.5 works on EN, RU and UZ (Latin) layouts.
> - [ ] Esc: with Claude working and a selection, Esc clears the selection and the plan keeps running; Esc Esc outside the composer and the Claude line never stops the plan.
> - [ ] «Скрыть змею» is one click in the Claude line; the palette opens in ≤ 80ms without a spring.

**Правка пунктов (стр. 1833 и 1828):** «Snake at 60fps during playback with a 7-cut plan» → «On the reference laptop: ≤ 1 % dropped video frames during playback with a 30-cut zip, 3 forks and an export; no LoAF over 50ms caused by motion.» Пункт «With reduced motion: no travel, no springs, no scan…» → «…no travel, no springs, the intro is static…».

## §10 Implementation notes

**Добавить:**
> - **J/K/L** stay «−5 s / pause / play» until ВЗ.27b adds the viewer rate API; then J/L shuttle 1×/2×/4× and K+J / K+L go slow (closes the gap noted above).
> - **Snake size:** `DEFAULT_SIZE = 1.3` in `src/renderer-next/presence/snake.ts` (neck ≈ 3.9px): at the spec size the snake read as a hairline on 1440×900 captures.
> - После проверки на тестерах (вопрос 3, 08.11): toolbar «Новое» → **«Добавить ▾»** with «+» (no lilac ✦ on a human action); layout «Создание» → **«Сборка»**; «Создать» means generation everywhere.

---

## Сверх списка 27 §10 (решает владелец)

Пять мест DESIGN.md, которые нарушают Х3 («циклов нет, кроме присутствия змеи») так же, как убранные пункты, но в список §10 не попали. Предлагаю внести тем же коммитом:

| Где | Сейчас | Станет | Основание |
|---|---|---|---|
| §3.2, стр. 231 | `--hatch-agent` «(animated)» | неподвижная штриховка | 27 §3.2 «движение штриховки убрано», §5.2 |
| §4.4, стр. 654; §4.10, стр. 728; §5.7, стр. 1275 | штриховка «animated at 12px/s» на карточке, заглушке генерации и карточке кадра | штриховка неподвижна с первого кадра; ход — прядь и «40 %» по событиям (М3) | то же |
| §4.11, стр. 776 | «◐ running (a 10px `--agent` arc rotating)» | статичный ◐; ход виден по змее и по тексту шага | Х3: бесконечный цикл вне змеи |
| §4.13, стр. 832, 834 | «щель» дышит 1,2 с без конца; скелетон мерцает .55↔.8 | щель — первые 5 с, потом статичная надпись с прошедшим временем; скелетон без мерцания | 27 «Проверка каталога», строка «Индикатор без процента… скелетон» |
| §6.3, стр. 1491 | **wait**: «blinks slowly every 4s» | вопрос: моргание во время ожидания одобрения — это «присутствие, пока Claude работает» или цикл? Предлагаю: одно моргание при входе в ожидание, дальше неподвижно | Х3 (проверить на кадрах ВЗ.4a) |

Карточки 27 §3.4 (М1–М24) и каталог моментов §4 в DESIGN.md не переносятся: это спецификация ВЗ.8 и последующих задач, DESIGN ссылается на заметку 27.
