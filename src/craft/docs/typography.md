# Typography checks — E18.2

Status: sprint 4 (plan 18 E18.2; note 17 §5.9 Н4, Н6, Н7, Н8, Н9; Н10 deferred, see below). Code: `src/craft/core/typography.ts` (decisions), `assets/motion/runtime.js` (facts: `map.typography`, schema in `docs/anim-map.md`), wired in `core/review.ts` (`reviewAnimMap`, `reviewCues`). Test: `test/craft-typography.mjs` with `test/fixtures/craft/compositions/typography.html`.

## Кратко (для владельца)

- Судья теперь видит **типографику**: знак, которого нет в шрифте (узбекская ʻ и кириллица в латинском дисплейном шрифте), потерянный кернинг и буквы не на своём месте в крупном кегле, короткий предлог или союз в конце строки (в, к, с, и, а; va, bilan, yoki…) и субтитры, которые висят меньше, чем нужно на чтение.
- **Поддельный жирный или курсив — брак** (Н7): если у веб-шрифта нет начертания 700 или курсива, браузер «дорисовывает» его сам — обводкой и наклоном. Проверяется всегда, только для веб-шрифтов (у системного шрифта список начертаний не прочитать).
- **Шкала кеглей и сетка (Н10) пока не проверяются**: в полном разборе они честно помечены «не реализовано».
- **Запасной глиф — брак** (как в 17: «Авто: брак»), проверяется всегда. Кернинг, висячие слова и время на чтение — ремесло, «мелко», только в полном разборе.
- Узбекская латиница с ʻ (U+02BB) обрабатывается правильно: ʻ — часть слова (togʻ — одно слово), скорость чтения для узбекского своя.

## Checks

| Code | Where | Rule (hypothesis until calibrated, 17 §4.6) |
|---|---|---|
| `N8.fallback-glyph` | motion text layers, both modes | characters the layer's primary family lacks (drawn by a fallback font); one finding per layer and font over every text it showed; «major», a defect |
| `N8.font-missing` | motion, both modes | the family draws none of its text and no `H`, `a`, `0`, `Ж`: the font itself is not there |
| `N7.synthetic-style` | motion text layers, both modes | a web font family (declared by `@font-face` or a `FontFace`) whose faces cannot serve what the text asks: a weight ≥ 600 while the faces CSS matching picks stop under 600 (the browser emboldens), or italic while the family has no italic or oblique face (the browser slants). Style first, then weight, as CSS matches; `font-synthesis: none` (or `font-synthesis-weight/-style: none`) fakes nothing and is not flagged. One finding per layer and family over every text it showed; «major», a defect |
| `N6.kerning-outlier` | motion, full mode, display sizes (≥ 3.3 % of the short side, ≥ 28 px) | lost kerning: the font kerns the pair by ≥ 0.03 em (≥ 2 px) and the pair sits within a third of that from the unkerned distance (split text, `font-kerning: none`); a hole: ≥ 0.15 em farther than the font sets it; a collision: ≥ 0.15 em closer. Only layouts measured at rest |
| `N9.hanging-preposition` | captions (explicit line breaks) and rendered lines of motion text, full mode | a line other than the last ends with a hanging word: ru в во к ко с со у о об обо и а но да на по за из от до не ни без для под над при про; uz Latin va bilan yoki hamda ammo lekin biroq yaʼni (only in Uzbek text); uz Cyrillic ва билан ёки ҳамда аммо лекин бироқ |
| `N4.text-too-short` | captions with times, full mode | shown time < characters / speed; speeds `READING_CPS`: ru 15, uz 16, en 17, other 15 characters a second (spaces count, markup and line breaks do not); captions shorter than 12 characters closer than 0.25 s are read as one phrase; a caption that repeats the previous one and adds words counts the new words only |

## Not implemented

- `N10.type-scale` (Н10, «кегли без шкалы, выравнивание вне сетки», style): skipped as `not-implemented` in the full review. It needs every text layer of a project (or a brand kit) at once — a scale is a relation between sizes, a grid a relation between positions — while a review sees one composition; deferred until project-wide reviews (plan 18 E18 after E18.2). `N6.default-tracking` stays unimplemented for the reason below.

## Decisions

- Н7 judges web fonts only: their faces are declared (`document.fonts`), a system font's faces cannot be listed from the page, and a wrong guess would call a real bold fake (precision first, Н7 is a defect). A declared face counts even if its file failed to load (that is Н8's case). Unicode-range subsets are not split: a bold face for any range counts for the family (conservative).
- Coverage by canvas metrics, not by a font file parser: what is measured is what Chromium draws (unicode-range subsets included). Exact when two generic families draw the character differently; when all of them draw it alike, only a web font is called lacking (a system font could be the fallback itself) — precision first, Н8 is a defect.
- Kerning is compared with the font's own kerning, not with a typographer's ideal: a font without kerning pairs is not flagged (17's «трекинг по умолчанию» on large type, `N6.default-tracking`, is not implemented: flagging every title with letter-spacing 0 would be noise).
- Layout facts only at rest: a text measured mid-animation would show holes that are motion.
- Uzbek ʻ (U+02BB) and ʼ (U+02BC) are letters (category Lm): a word ending in ʻ stays whole. «bilan» is in the list as the brief has it; after a noun it is a postposition and may still read as torn from the next name — a style finding, «Это намеренно» is there.
- Reading speed per language: ru 15 is 17's norm; uz 16 because digraphs (sh, ch, ng) and the ʻ of oʻ, gʻ add ≈ 6–8 % characters at the same reading load; en 17 (Netflix's adult English is 20; short-video viewers read while watching).
- Fallback glyphs in a caption file cannot be checked (the file has no font): a burnt-in caption is checked through the motion map of its template.
