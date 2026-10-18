# Minimal pairs and the v0 defect signals

Status: stage 0, E1.5 and E1.2 (Obsidian `Стратегия 2026-10/18`; note 17 §10.1, §13). Generator: `scripts/craft/make-pairs.mjs`. Manifest: `test/fixtures/craft/pairs.json`. Signals: `src/craft/signals/` (media), `src/craft/core/motion-signals.ts`, `src/craft/core/text-signals.ts`. Tests: `test/craft-pairs.mjs` (pairs), `test/craft-media.mjs` (robustness and provenance of `reviewMedia`).

## Кратко (для владельца)

- **Минимальная пара** — один и тот же ролик с одним внесённым дефектом и без него. Это бесплатная разметка без шума: детектор обязан найти дефект в одной половине и промолчать в другой.
- Генератор собирает пары локально из синтетики FFmpeg, синтеза речи flite, HTML-композиций моушна (в том числе шаблона субтитров из поставки) и субтитров. Основной набор — **75 пар**: 67 с дефектом и 8 «контролей» — законных вариантов, которые нельзя считать браком (склейки за 2 кадра до доли, одна склейка мимо доли среди ровных, вход текста из-за края, апостроф в адресе сайта, затемнение в чёрное посреди ролика, удержание титра и стоп-кадр в конце, музыка громче после склейки).
- Для приёмки этапа 0 («≥ 85 % на ≥ 60 парах на код») есть **расширенный набор**: 60 случайных вариантов на каждое семейство с фиксированным зерном. Пороги подбирались на зерне 0, поэтому приёмка считается на **отложенном наборе с зерном 1**, которого при настройке никто не видел.
- Медиа пар в git не кладём (их собирает скрипт), манифест — кладём. Пара пересобирается сама, когда меняется её рецепт.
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
| Z7 click at cut | 4 | tone, chord, bass flip, sound stopping dead; clean side has a 15 ms crossfade |
| Z5 digital silence | 3 | 0.4–1 s of zeros inside speech with room tone |
| K10 black bars | 4 | letterbox, horizontal in vertical, thin 8 px all round, pillarbox |
| K10 soft upscale | 4 | 1/3–1/4 size upscaled, four bases |
| K10 frame-rate judder | 3 | 24, 15, 20 fps shown at 30 |
| T2 cuts against the beat | 4 + 1 + 2 controls | six cuts all 4, 6, 8 frames late or 6 early; cuts on every beat for 9 beats; controls: every cut 2 frames early (craft), one cut late among cuts on the beat (a decision) |
| M11 strobing | 3 | fast motion with and without shutter blur (for labelling; no detector yet) |
| M12 banding | 3 | dark gradients posterized vs dithered |
| M8 text outside the frame | 5 + control | right edge, bottom of a vertical frame, a line too long to fit, a slide that stops half outside, a static `<h1>` without the layer contract; control: entrance from off-screen |
| N1 caption / text under the platform UI | 4 + 1 | Shorts bottom band and button rail, Reels top bar, TikTok description; the shipped captions template (`assets/motion/templates/captions.html`, no layer contract) with full-width captions under the Shorts rail |
| N3 Uzbek ʻ / mixed script | 4 + 1 + control | ' ` ‘ instead of ʻ, a title in capitals (O'ZBEKISTON BO'YLAB), a Cyrillic suffix; control: an apostrophe in a URL and in O'Brien |

Bases move on every frame (a still base would look frozen) and have no black edges: `testsrc2`, a Mandelbrot zoom, Life, a gradient with a moving box. Sound beds: a chord with tremolo, flite speech over room tone, a click track. Encoded H.264 + AAC like real uploads (banding pairs at CRF 8 with grain tuning so the dither survives). Shots of the Т2 pairs are cut by frame number (`trim=start_frame`): trimming in seconds at half frames rounds down and put every cut a frame early.

The extended set has 60 seeded variants per family (D1, D2, D3, Z6 clipping, Z6 true peak, Z4, IS8, Z7, Z5, K10 bars, soft upscale and judder, T2 off the beat or on every beat, M12, M8, N1, N3 ʻ — every fourth in capitals — and mixed script) plus two control families (a dip to black in a generation; music louder after a cut). `--seed S` mixes S into every family's seed.

```sh
node scripts/craft/make-pairs.mjs                 # build what is missing or changed (≈ 1 min)
node scripts/craft/make-pairs.mjs --list          # what is in the set
node scripts/craft/make-pairs.mjs --extended 60   # seed 0 (tuning) → <os temp>/gargona-craft-pairs-ext/ (≈ 1.7 GB)
node scripts/craft/make-pairs.mjs --extended 60 --seed 1   # the held-out set → <os temp>/gargona-craft-pairs-ext-s1/
node test/craft-pairs.mjs --extended 60 --seed 1  # builds what is missing, then counts
```

## Signals (v0)

All thresholds are hypotheses until calibrated on a genre corpus (17 §4.6); for defects they are rules. A check runs only where it applies to the origin (17 §4.3); otherwise it is listed in `skipped` with the reason. Measurements are worded in Russian.

| Code | Signal |
|---|---|
| D1 | runs of frames with ≥ 98 % pixels at luma ≤ 30, cut in hard; a ramp into or out of black next to the run (at the start, the end, or a dip in the middle) is a transition, not a defect. Critical for a generation; a question for other material |
| D2 | ≥ 4 identical frames (after decoding) in a clip that otherwise moves; solid frames left out. Critical for a generation; a question for other material (a title hold, a freeze frame) |
| D3 | > 3 flashes in any second: luma jumps ≥ 25 or saturated-red share jumps ≥ 0.25, a flash being a pair of opposite changes; the finding covers the stretch where transitions keep coming less than a second apart |
| Z6 | clipping: peak ≥ 0.9 and a pile-up of samples at the ceiling (samples ≥ 0.9 of the peak, full scale at most, over samples at 0.7–0.8 of it ≥ 0.55; on the pairs unclipped sound peaking over −1 dBFS gives ≤ 0.43, clipped ≥ 0.68); true peak over −1 dBTP without clipping |
| Z4 | momentary loudness ≥ 7.5 LU over the 30th percentile of the sounding stretches for ≥ 0.3 s (short form, 17 §4.5: no LRA under 2 min). Not integrated loudness: in a clip of a few seconds the loud stretch itself lifts it by 5 LU and more. Stretches inside the louder clip of a voice level jump are left to Ис8. Style, minor |
| IS8 | integrated loudness per clip between cuts, from the one whole-file frame log (BS.1770 gating over the 400 ms blocks); only clips that carry speech (the transcript's `voice` ranges, else an energy test in the speech band: pauses between words, no beat-like repetition); a voiced clip ≥ 4 LU off the one before (norm ±1 LU). No speech: skipped, no input |
| Z7 | at each cut: the largest first-difference jump ±10 ms, ≥ 6× the sound around it and ≥ 2.5× anything in the next 25 ms (a beat or a consonant that starts at the cut keeps changing and is not a click) |
| Z5 | ≥ 120 ms of exact zeros (RMS < −100 dBFS) with sound, room tone included, on both sides |
| K10 bars | rows/columns at luma ≤ 22 from opposite edges, ending at a hard edge (a dark gradient is picture, not a bar), ≥ 1 % of the frame |
| K10 soft upscale | energy of the finest octave under 10 % of the octave two steps coarser, with texture present (8 frames sampled over the file at the coded size) |
| K10 judder | 12–60 % of frames are single repeats of the previous one while the clip moves |
| T2 | the phase of all cuts on the music against the beat (17 §5.6), ≥ 5 cuts: Rayleigh test; locked (p < 0.05) at a mean offset later than 1.5 frames or earlier than 2.5 frames → «cut-off-beat»; locked on the beat with cuts on ≥ 8 consecutive beats → «cut-every-beat». One cut off the beat among cuts on it is not a finding; phases spread evenly are left alone until the genre says the edit follows the music. Off for external videos |
| M12 | dark area (luma ≤ 80) made of flat 3×3 neighbourhoods (≥ 55 %) with small steps between ≥ 4 levels |
| M8 | a text layer visible with some glyphs inside the frame and some (partly) outside for ≥ 0.5 s (glyph boxes from `gargona.anim-map/1`; text layers include text found in the DOM without the contract) |
| N1 | a vertical frame: caption layers (role, id or name), or every text layer when none is marked, under the platform's interface areas for ≥ 0.5 s: two letters at least half covered (glyph boxes), or ≥ 10 % of the box without them («caption-under-ui», «text-under-ui»; areas in `PLATFORM_UI`, a rough norm to check against each platform's guide). No text the map can see: skipped, no input |
| N3 | Uzbek Latin: o/g followed by ' ` ‘ ’ ʼ ´ and a lower-case letter, gʻ at the end of a word, and both in words in capitals (URLs, e-mail, @handles, #tags, O'Brien and DOG'S left alone; O'BRIEN in capitals cannot be told from Uzbek); words mixing Latin and Cyrillic |

Motion metrics by code in a full review (`reviewAnimMap(map, { mode: "full" })`, minor at most): М1 roles entering on one curve, duration and moment; М2 an exit mirroring the entrance; М3 three or more main moves at once; М10 overshoot share outside 5–40 % of ≥ 6 key moves; М14 a title shown less than chars / 15 + 0.5 s.

Not yet: М11 strobing (pairs kept for labelling), Н1 captions on faces (face detector, stage 1), text on canvas or in WebGL (the map cannot see it: М8 and Н1 are skipped), К1–К8 and В1–В9 generation signals (stage 1, after the real-footage negative set of 17 §4.3).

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
