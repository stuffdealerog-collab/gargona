# Minimal pairs and the v0 defect signals

Status: stage 0, E1.5 and E1.2 (Obsidian `Стратегия 2026-10/18`; note 17 §10.1, §13). Generator: `scripts/craft/make-pairs.mjs`. Manifest: `test/fixtures/craft/pairs.json`. Signals: `src/craft/signals/` (media), `src/craft/core/motion-signals.ts`, `src/craft/core/text-signals.ts`. Tests: `test/craft-pairs.mjs` (pairs), `test/craft-media.mjs` (robustness and provenance of `reviewMedia`).

## Кратко (для владельца)

- **Минимальная пара** — один и тот же ролик с одним внесённым дефектом и без него. Это бесплатная разметка без шума: детектор обязан найти дефект в одной половине и промолчать в другой.
- Генератор собирает пары локально из синтетики FFmpeg, синтеза речи flite, HTML-композиций моушна (в том числе шаблона субтитров из поставки) и субтитров. Основной набор — **112 пар** (спринт 2: +2 пары М11 по карте анимаций; спринт 4, E1.8: +35 пар щелчков на склейках, полос одного плана и формата под площадку): 96 с дефектом и 16 «контролей» — законных вариантов, которые нельзя считать браком (склейки за 2 кадра до доли, одна склейка мимо доли среди ровных, вход текста из-за края, апостроф в адресе сайта, затемнение в чёрное посреди ролика, удержание титра и стоп-кадр в конце, музыка громче после склейки; с E1.8 — удар малого барабана на склейке, плавное затемнение краёв, тёмная полоса только сверху, «скоуп» 2,39:1 для YouTube, размеры поставщиков в пределах 3 % и вертикальный клип телефона, записанный горизонтально с поворотом 90°).
- Для приёмки этапа 0 («≥ 85 % на ≥ 60 парах на код») есть **расширенный набор**: 60 случайных вариантов на каждое семейство с фиксированным зерном. Пороги подбирались на зерне 0, поэтому приёмка считается на **отложенном наборе**, которого при настройке никто не видел: в спринте 1 — зерно 1; его четыре промаха разобраны в спринте 2 (см. ниже), поэтому зерно 1 «потрачено», и приёмка спринта 2 — на **новом зерне 2**.
- Медиа пар в git не кладём (их собирает скрипт), манифест — кладём. Пара пересобирается сама, когда меняется её рецепт. Расширенный набор (≈ 1,7 ГБ) больше не лежит на диске: тест собирает его по одному семейству, считает и сразу удаляет (на диске ≈ 100–200 МБ за раз); генератор детерминирован — то же зерно даёт побайтно те же файлы.
- Для разметки людьми (E1.5: владелец и два монтажёра, 40 пар) годятся пары основного набора: в каждой папке `clean` и `defect`, в манифесте — что внесено и где.

## Pairs

Each pair: `{ id, code, kind: video | motion | text, origin, title, control, params, context, expected: { clean: [], defect: [{ code, time }] }, files }`. `origin` is the material's origin as the decision log would know it (17 §4.3) and decides which checks apply; `context` is what the project would know: cut times, beat times, the platform, the language. A control's second side is a legitimate variant: no counted finding of its code may appear there (a question, which may be intended, does not count).

| Code | Pairs | What is varied |
|---|---|---|
| D1 black frames | 4 + control | 1, 3, 10 frames inside; 6 at the start; control: a dip to black in the middle of a generation |
| D2 frozen frames | 4 + 2 controls | 8–30 frames, middle and end; controls: a title holding for the last second (motion), a live edit ending on a freeze frame (both a question, not a defect) |
| D3 flashing | 4 | 5, 8, 10 Hz white; 6 Hz saturated red |
| Z6 clipping / true peak | 3 + 1 | music +12 dB, louder music +6 dB, clipped speech; a true-peak-only case |
| Z4 loudness jump | 4 | music and speech +11…14 dB for 0.5–2 s |
| IS8 voice level between clips | 3 + control | second clip −9, +6, −12 dB (cut crossfaded: no click on either side); control: music 5 dB louder after the cut (no voice) |
| Z7 click at cut | 4 + 9 + 3 controls | tone, chord, bass flip, sound stopping dead; clean side has a 15 ms crossfade. E1.8: the splice 12, 20, 33 (a one-frame L or J cut) and 38 ms off the cut the project knows; no cut times (the cut found in the picture, two shots); two cuts with a click at the second only; a tone starting at its crest out of silence; two cuts 60 ms apart with the splice between them (Z7-13, `params.reportOnce`: the one click must be one finding). Controls: a snare (noise burst) starting on the cut, a hi-hat 25 ms after it, a plosive (a noise burst, then the vowel) 20 ms before it — each over a tone that runs through |
| Z5 digital silence | 3 | 0.4–1 s of zeros inside speech with room tone |
| K10 black bars | 4 + 8 + 5 controls | letterbox, horizontal in vertical, thin 8 px all round, pillarbox. E1.8, bars of one shot inside an edit: a 4:3 shot pillarboxed in the middle, a scope shot letterboxed then full frame, the last shot of a vertical edit letterboxed, a shot shrunk with bars all round, the middle of three shots; whole clip: 9:16 pillarboxed in 16:9, a square in 9:16, a 3:5 render padded to 9:16. Controls: top and bottom fading smoothly to black (no hard edge), a black band across the top only; sprint 4 review: the same vignette over a bright picture (its last step is as steep as a bar's), a dip to black (0.5 s out, 0.5 s in) over a vignette, a low-key night shot (a near-black sky and a dark field of about the same height, the light in between) |
| K10 aspect for the platform | 12 + 4 controls | the clean side in the platform's format, the defect side the same base in another: 16:9, 4:3, 1:1, 4:5, 3:4, 5:8 for Shorts, Reels, TikTok; 9:16, 4:3, 1:1 for YouTube (context `platform`). Controls: scope 2.39:1 for YouTube, 368×640 for Shorts and 640×352 for YouTube (provider sizes within 3 %), a phone clip coded 640×360 with a 90° turn for Reels |
| K10 soft upscale | 4 | 1/3–1/4 size upscaled, four bases |
| K10 frame-rate judder | 3 | 24, 15, 20 fps shown at 30 |
| T2 cuts against the beat | 4 + 1 + 2 controls | six cuts all 4, 6, 8 frames late or 6 early; cuts on every beat for 9 beats; controls: every cut 2 frames early (craft), one cut late among cuts on the beat (a decision) |
| M11 strobing | 3 + 1 + control | video: fast motion with and without a shutter blur; map (full review): a card crossing 1500 px in 0.35 s vs the same path over 2 s; control: the fast slide with a blur on the card while it moves |
| M12 banding | 3 | dark gradients posterized vs dithered |
| M8 text outside the frame | 5 + control | right edge, bottom of a vertical frame, a line too long to fit, a slide that stops half outside, a static `<h1>` without the layer contract; control: entrance from off-screen |
| N1 caption / text under the platform UI | 4 + 1 | Shorts bottom band and button rail, Reels top bar, TikTok description; the shipped captions template (`assets/motion/templates/captions.html`, no layer contract) with full-width captions under the Shorts rail |
| N3 Uzbek ʻ / mixed script | 4 + 1 + control | ' ` ‘ instead of ʻ, a title in capitals (O'ZBEKISTON BO'YLAB), a Cyrillic suffix; control: an apostrophe in a URL and in O'Brien |

Bases move on every frame (a still base would look frozen) and have no black edges: `testsrc2`, a Mandelbrot zoom, Life, a gradient with a moving box. Sound beds: a chord with tremolo, flite speech over room tone, a click track. Encoded H.264 + AAC like real uploads (banding pairs at CRF 8 with grain tuning so the dither survives). Shots of the Т2 pairs are cut by frame number (`trim=start_frame`): trimming in seconds at half frames rounds down and put every cut a frame early.

The extended set has 60 seeded variants per family (D1, D2, D3, Z6 clipping, Z6 true peak, Z4, IS8, Z7, Z5, K10 bars, soft upscale and judder, T2 off the beat or on every beat, M12, M8, N1, N3 ʻ — every fourth in capitals — and mixed script) plus two control families (a dip to black in a generation; music louder after a cut). `--seed S` mixes S into every family's seed.

```sh
node scripts/craft/make-pairs.mjs                 # build what is missing or changed (≈ 1 min)
node scripts/craft/make-pairs.mjs --list          # what is in the set
node scripts/craft/make-pairs.mjs --extended 60 --codes M11   # one family of seed 0 (tuning) → <os temp>/gargona-craft-pairs-ext/
node scripts/craft/make-pairs.mjs --clean          # remove the built media of the curated set (the manifest stays)
node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4  # the held-out count (seeds 0–3 are spent; refused without --held-out-ok): builds, counts and deletes one family at a time
node test/craft-pairs.mjs --extended 60 --seed 0 --families M11,M11slow --keep   # tuning on seed 0, media kept
```

## Signals (v0)

All thresholds are hypotheses until calibrated on a genre corpus (17 §4.6); for defects they are rules. A check runs only where it applies to the origin (17 §4.3); otherwise it is listed in `skipped` with the reason. Measurements are worded in Russian.

| Code | Signal |
|---|---|
| D1 | runs of frames with ≥ 98 % pixels at luma ≤ 30, cut in hard; a ramp into or out of black next to the run (at the start, the end, or a dip in the middle) is a transition, not a defect. Critical for a generation; a question for other material |
| D2 | ≥ 4 identical frames (after decoding) in a clip that otherwise moves; solid frames left out; a single keyframe refresh inside a still (between two exact repeats, changing under min(2, 0.35 × the clip's motion)) belongs to the still. Critical for a generation; a question for other material (a title hold, a freeze frame) |
| D3 | > 3 flashes in any second: luma jumps ≥ 25 or saturated-red share jumps ≥ 0.25, a flash being a pair of opposite changes; the finding covers the stretch where transitions keep coming less than a second apart |
| Z6 | clipping: peak ≥ 0.9 and a pile-up of samples at the ceiling (samples ≥ 0.9 of the peak, full scale at most, over samples at 0.7–0.8 of it ≥ 0.55 for the file, or ≥ 0.7 inside one of the stretches that reach the peak; on the seed-0 pairs unclipped sound peaking over −1 dBFS gives ≤ 0.43 for the file and ≤ 0.53 for a stretch, clipped ≥ 1.08 and ≥ 1.42); true peak over −1 dBTP without clipping |
| Z4 | momentary loudness ≥ 7.5 LU over the 30th percentile of the sounding stretches for ≥ 0.3 s (short form, 17 §4.5: no LRA under 2 min). Not integrated loudness: in a clip of a few seconds the loud stretch itself lifts it by 5 LU and more. Stretches inside the louder clip of a voice level jump are left to Ис8. Style, minor |
| IS8 | integrated loudness per clip between cuts, from the one whole-file frame log (BS.1770 gating over the 400 ms blocks); only clips that carry speech (the transcript's `voice` ranges, else an energy test in the speech band: pauses between words, no beat-like repetition); a voiced clip ≥ 4 LU off the one before (norm ±1 LU). No speech: skipped, no input |
| Z7 | at each cut: within ±40 ms of it (`CLICK_WINDOW_MS`, E1.8: a cut time is a frame boundary — the timeline's or one found in the picture — and the sound may be spliced a frame off it, or shifted by a codec), the six strongest local first-difference jumps are tested in turn: ≥ 0.02, ≥ 6× the sound around it and ≥ 2.5× anything in the next 25 ms (a beat, a consonant or a noise burst that starts at the cut keeps changing and is not a click); one finding per cut and one per click (two cuts closer than two windows see the same splice: reported once), its time at the splice, the offset from the cut in the measurement (until sprint 4: the one largest jump within ±10 ms) |
| Z5 | ≥ 120 ms of exact zeros (RMS < −100 dBFS) with sound, room tone included, on both sides |
| K10 bars of one shot (E1.8) | when the whole clip has none: a run of ≥ 0.5 s (and ≥ 8 frames) whose frames carry bars on two opposite sides, centred (the two within 25 % or 2 lines of each other: a scaler pads both sides alike) and stable (±2 lines); black frames break a run. One finding per shot, with its time and the picture's region |
| K10 aspect for the platform (E1.8) | `core/formats.ts`: the frame as shown (rotation and sample aspect, `displayFrame`: a separate FFprobe call that never fails a review) against the platform: 9:16 for Shorts, Reels, TikTok; 16:9 up to 2.4:1 for YouTube; off by more than 3 % (`ASPECT_TOLERANCE`) is a finding over the whole clip. Runs only with a platform (`reviewMedia({ platform })`, `craft_review { platform }`, `reviewAnimMap({ platform })`); without one it is skipped as «nothing to check» (never a gap of the review) |
| K10 bars | rows/columns at luma ≤ 22 from opposite edges, ending at a hard edge (a step ≥ 10 over one or two lines: the scaler may blend the edge line; a dark gradient is picture, not a bar) and flat inside (from three lines on, the lines one away from the edge brighten by no more than max(2, a quarter of the step): a vignette or a graduated filter to black over a bright picture ramps line by line), ≥ 1 % of the frame |
| K10 soft upscale | energy of the finest octave under 10 % of the octave two steps coarser, with texture present (8 frames sampled over the file at the coded size) |
| K10 judder | 12–60 % of frames are single repeats of the previous one while the clip moves |
| T2 | the phase of all cuts on the music against the beat (17 §5.6), ≥ 5 cuts: Rayleigh test; locked (p < 0.05) at a mean offset later than 1.5 frames or earlier than 2.5 frames → «cut-off-beat»; locked on the beat with cuts on ≥ 8 consecutive beats → «cut-every-beat». One cut off the beat among cuts on it is not a finding; phases spread evenly are left alone until the genre says the edit follows the music. Off for external videos |
| M12 | dark area (luma ≤ 80) made of flat 3×3 neighbourhoods (≥ 55 %) with small steps between ≥ 4 levels, no level holding over half of it (a solid dark ground is not a ramp) |
| M11 | a compact moving object (what differs from the per-pixel median of the 9 frames around it, inside the region that changed) displaced ≥ 36 px per frame on a 1080p frame (17 §5.5 «около 30–40», a hypothesis) with sharp edges — edge ramps (15 → 85 % of its contrast, measured on three lines along the motion, median) shorter than a quarter of the step, and no smear over most of the step — on 3 analysed frames in a row moving the same way. Objects that move less than a quarter of their size per frame are not judged (the median cannot separate them). By code: `strobingMoves(map)` from the ease curves, full review only |
| M8 | a text layer visible with some glyphs inside the frame and some (partly) outside for ≥ 0.5 s (glyph boxes from `gargona.anim-map/1`; text layers include text found in the DOM without the contract) |
| N1 | a vertical frame: caption layers (role, id or name), or every text layer when none is marked, under the platform's interface areas for ≥ 0.5 s: two letters at least half covered (glyph boxes), or ≥ 10 % of the box without them («caption-under-ui», «text-under-ui»; areas in `PLATFORM_UI`, a rough norm to check against each platform's guide). No text the map can see: skipped, no input |
| N3 | Uzbek Latin: o/g followed by ' ` ‘ ’ ʼ ´ and a lower-case letter, gʻ at the end of a word, and both in words in capitals (URLs, e-mail, @handles, #tags, O'Brien and DOG'S left alone; O'BRIEN in capitals cannot be told from Uzbek); words mixing Latin and Cyrillic |

Motion metrics by code in a full review (`reviewAnimMap(map, { mode: "full" })`): М11 strobing (major, see above) and М4 dark ground, glow, blob and glass (a question, `anim-map.md` «Look»); minor at most: М1 roles entering on one curve, duration and moment; М2 an exit mirroring the entrance; М3 three or more main moves at once; М10 overshoot share outside 5–40 % of ≥ 6 key moves; М14 a title shown less than chars / 15 + 0.5 s.

Not yet: Н1 captions on faces (face detector, stage 1), text on canvas or in WebGL (the map cannot see it: М8 and Н1 are skipped), К1–К8 and В1–В9 generation signals (stage 1, after the real-footage negative set of 17 §4.3).

`reviewMedia` streams the per-frame pass (memory does not grow with the length of the file) and decodes only the 8 sampled frames at full size; a pass that fails is listed as `skipped: error` and the rest of the review goes on. Paths go to FFmpeg as `file:<absolute path>`.

## Results

`node test/craft-pairs.mjs` (curated set, ≈ 1 min with the motion maps) and `node test/craft-pairs.mjs --extended 60 [--seed S]` (acceptance count, ≈ 5–8 min once built; building ≈ 15 min). Accuracy per code = (defect sides found at the right time + clean sides silent) / all sides of that code's pairs; a control counts its both sides as "must stay silent".

Measured 18.10.2026 (generator `make-pairs/2`):

| Set | Result |
|---|---|
| Curated, 75 pairs (8 controls) | every implemented code 100 %; no counted finding on any clean side or control; the two stills of D2 controls are asked as questions without an auto-fix |
| Extended, seed 0 (tuning), 1 200 pairs (120 controls) | every code 100 % except K10 soft upscale 99 % (a 1/5.8 upscale too soft to tell from a flat picture) and one Ис8 pair with a 5 dB step that measures under 4 LU between two different voices (still 100 % after rounding); no finding on any clean side or control |
| **Extended, seed 1 (held out), 1 200 pairs (120 controls)** | **D1, D3, Ис8, K10 judder and soft upscale, M12, M8, N1, N3 (ʻ and mixed script), Т2 (off the beat and on every beat), З4, З5, З6 true peak, З7: 100 %; D2 99 % (a 5-frame freeze in the slow part of the fractal zoom); З6 clipping 99 % (speech pushed into clipping mostly over a pause: only the true peak shows); K10 bars 98 % (two pillarboxed Life pictures in a vertical frame); no finding on any of the 1 200 clean sides and controls** |

The stage-0 bar (≥ 85 % per code on ≥ 60 pairs, plan 18 E1) is met on the held-out set for the five v0 codes — text outside the frame (М8), captions under the interface (Н1), clipping and true peak (З6), ʻ (Н3), black and frozen frames (D1, D2) — and for every other implemented code.

How the thresholds were set, so the numbers can be read honestly: they were tuned on the curated pairs and on the extended set with seed 0; Z6 (ceiling at full scale), Z4 (30th-percentile reference) and the gʻ rule of N3 were adjusted after seeing the seed-0 misses, and the M8 generator was corrected then. The seed-0 numbers are therefore not unseen data. Seed 1 was generated and counted once, after every threshold and detector change of this review was in; nothing was changed after it (the four misses above are left as they are, for the next calibration round on seed 0). Between the two runs the Т2 family of the generator was fixed (some variants had fewer than 5 cuts and could not carry a phase at all) and D1 black frames inside a flashing stretch were folded into D3; neither touches a threshold.

These are synthetic pairs: they prove that a signal sees its defect and keeps quiet on the same clip without it. The false-positive rate on real footage (beauty filters, LED flicker, motion blur, noise reduction, calm speech — 17 §4.3, §13) needs the negative set of real recordings; that is stage 1. The speech test of Ис8 is a v0 stand-in until the transcript's segments are passed in (`voice`).

Shipped templates through the map and the defects review (1920×1080 and 1080×1920, default params): no finding. The one true finding of the first pass, `lower-third.html` in a vertical frame (Н1 «text-under-ui»: the name and role sat in the bottom interface band of Shorts / Reels / TikTok because the template kept its landscape position in 9:16), is fixed: in a vertical frame the plate keeps its lower edge at least 0.22·H above the bottom, as `captions.html` does. `three-orbit.html` (WebGL) and `transition-wipe.html` without a label show no text to the map: М8 and Н1 are skipped there, not passed.

## Sprint 2 (18.10.2026, generator `make-pairs/3`)

### The four held-out misses of sprint 1, analysed on seed 0

The misses were identified on seed 1 (only their class, no threshold was fitted there); every fix was then checked on the seed-0 families (tuning data), and the acceptance count moved to a new held-out seed.

| Seed-1 miss | Cause | Fix (checked on seed 0) |
|---|---|---|
| X-D2-009, a 5-frame freeze from frame 28 | the GOP is 30 frames: the keyframe at frame 30 re-encodes the still with a little noise (diff 0.96 against ≤ 0.08), splitting the run into pieces under 4 frames | a single frame between two exact repeats that changes under min(2, 0.35 × the clip's motion) belongs to the still |
| X-K10b-005, X-K10b-033, pillarboxed Life pictures in a vertical frame | the scaler to 320×180 blends the bar's last column with the picture (9.7 against 0.3): the first non-black line steps by 9.4, under the 10 of the hard-edge test, and the edge read as a dark gradient | the step is taken over one or two lines |
| X-Z6c-059, speech clipped over 0.66 s, mostly a pause | the pile-up at the ceiling is diluted by the loud but clean rest of the file (0.51 for the file, 0.85 for the stretch) | the pile-up is also measured inside each stretch that reaches the peak (≥ 0.7 there; seed-0 clean sound ≤ 0.53, clipped ≥ 1.42) |

Seed 0 after the fixes: D2, K10 bars, З6 clipping and true peak, З4, Ис8, З7, З5 unchanged at 100 % (the known 5-dB Ис8 near-miss stays), no finding on a clean side. The four seed-1 pairs are found after the fixes.

### New: М11 strobing

Families `M11` (an object of 16–80 px at 640×360 or 360×640 crossing across, down or diagonally at 50–200 px per frame on a 1080p frame, solid or grainy ground; the clean side averages 4–6 of 8 sub-frames, a 180–270° shutter) and the control `M11slow` (the same object, sharp, at 8–24 px per frame). Calibrated on seed 0: averaging the three profile lines smeared oblique edges (diagonal misses: ramps measured per line, median); a 5-frame median could not separate objects that move less than half their size (window of 9, objects moving under a fifth of their size along the motion are not judged); М12 read a flat dark ground under a soft object as banding (a dark area mostly on one level is not a ramp).

### Held-out results

| Set | Result |
|---|---|
| Curated, 77 pairs (9 controls) | every code 100 %; no counted finding on any clean side or control |
| Curated, 112 pairs (16 controls), sprint 4 (E1.8) | every code 100 %, the E1.8 codes included: З7 12/12 + control, К10 bars 12/12 + 2 controls, К10 aspect 12/12 + 4 controls; no counted finding on any clean side or control |
| Curated, 118 pairs (21 controls), sprint 4 review | З7 13/13 + 3 controls (Z7-13 one finding), К10 bars 12/12 + 5 controls, D1, D2 and the other К10 codes unchanged at 100 %; no counted finding on any clean side or control |
| Extended, seed 0 (tuning), sprint 4 review: families K10b, D1, Z7 after the bars' flatness rule and the one-finding-per-click rule | K10 bars 60/60, D1 60/60, Z7 60/60; seed 4 untouched |
| Extended, seed 0 (tuning), sprint 4: families Z7, K10b, K10j, IS8, IS8m, T2, D1dip after the ±40 ms З7 window and the bars of one shot | Z7 60/60, K10 bars 60/60, K10 judder 60/60, Т2 100 %, Ис8 100 % (the known 5-dB near-miss X-IS8-031 stays), no counted finding on any clean side or control. Seed 4 untouched |
| **Extended, seed 2 (held out), 1 320 pairs (180 controls)**, counted once with every change of this sprint in | **D1, D2, D3, Ис8, K10 bars, judder and soft upscale, М12, М8, Н1, Н3 mixed script, Т2 (both), З4, З5, З6 true peak, З7: 100 %; Н3 ʻ 99 % (X-N3o-016: «TOʼGʼRI» in capitals with U+02BC — the tutuq sign letter instead of ʻ); З6 clipping 99 % (X-Z6c-018: speech clipped 5.01–5.72 s); М11 98 % (5 large objects moving down in vertical frames); no finding on any of the 1 320 clean sides and controls** |
| М11 after the fix of its size rule (seed 0 → **seed 3, held out, 180 pairs** with М12) | **М11 100 %, М12 100 %, no finding on a clean side or control** |

The М11 misses of seed 2 had one cause: the size rule took the object's largest extent in the scan, and the scan of a vertical frame is squeezed vertically, so objects moving down were dropped as «too big for their step». The rule now takes the size along the motion; it was checked on seed 0 and counted on a fresh held-out seed 3. Seed 2 is therefore spent for М11 only; the misses of Н3 and З6 stay as they are for the next calibration round on seed 0.

Shipped templates in the full review (1920×1080 and 1080×1920, default params): no М4; `transition-wipe.html` strobes — its three panels cross the frame at up to 1 170 px per frame (expo.inOut, 0.51 s) with no blur (М11, major, full review only). Defects review of every template: no finding.

### Sprint 3: seed 2 counted again, Н3 in capitals

The whole seed-2 set was counted again with the sprint-3 build (2026-10-18, before the Н3 fix): every code ≥ 99 % — Н3 ʻ 59/60 (X-N3o-016 again), З6 clipping 59/60 (X-Z6c-018 again: the AAC-smoothed flat top of speech pushed 12.4 dB over leaves a pile-up under both thresholds, so only З6 true peak is raised there — the right code id at the right moment, another slug), М11 60/60. One clean side is flagged: **X-M11-047/clean** (the shutter-blurred side) reads as strobing at 0.60–0.73 s and 2.03–2.23 s (blur measured 5–6 px at a step of 56–59 px) — new since the М11 size rule of sprint 2, which was only re-counted on seed 3. М11 is not one of the five stage-0 codes; it goes to the next calibration round on seed 0 with the З6 miss.

Н3 fix: in a word in capitals a correct ʻ after the wrong mark hid it — ʻ (U+02BB) and ʼ (U+02BC) are letters (category Lm), so «every following letter is a capital» failed at the ʻ of «TOʼGʻRI». The rule now lets ʻ and the marks stand inside the rest of a word in capitals. Checked on seeds 0 and 1 and on seed 2 (where the miss was), counted on **seed 3, held out for Н3 (N3o and N3m never counted there before): 120/120, no finding on a clean side**. Seeds 0–3 are now all spent somewhere; the gate count (week 6, `docs/accuracy.md`) takes seed 4.

### How the extended set lives now

`node test/craft-pairs.mjs --extended 60 --seed S` builds one family, counts it and deletes its media before the next (`--keep` keeps them, `--families` picks some); the whole count takes ≈ 25 min on this machine and never holds more than one family on disk. Files are written under a temporary name and renamed into place, the stamp last: two test runs building the same set at once no longer mix their writes (corrupted curated files were found once during this sprint, most likely from two builds at the same time).
