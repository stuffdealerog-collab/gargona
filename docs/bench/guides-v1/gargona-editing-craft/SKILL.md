---
name: gargona-editing-craft
description: Editing craft for Gargona — story, pacing, cutting talking heads and interviews, b-roll, beat-synced montages, jump cuts, J/L cuts, captions, retention for social video, color consistency. Use when editing existing footage in Gargona ("смонтируй", "нарежь", "сделай динамичнее", "убери паузы", "сделай рилс из видео"), or when an edit feels slow, confusing or flat.
---

# Editing craft in Gargona

## Priorities (Walter Murch's order, condensed)
Emotion > story > rhythm > eye-trace > continuity. A technically clean cut that kills the emotion is wrong.

## Talking head / interview / podcast
1. `media_transcribe` (language if known; **Uzbek: always `language: "uz"`**, Gargona then uses its fine-tuned Uzbek model — auto-detect calls Uzbek az/tr) → `timeline_transcript words=true`.
2. Find the story: pick the best takes of each idea, drop repeats and tangents (`timeline_remove_range`).
3. `timeline_auto_cut_silence` (padding 0.1–0.2 s; more for calm content) and `timeline_remove_words`
   for fillers (ну, эм, типа, как бы / um, uh, like, you know / Uzbek: ee, eee, mmm, haligi, xullas, ya'ni, anuv, anavi —
   keep "endi" and "mana" unless they are clearly empty).
4. Hide jump cuts: alternate punch-ins (`zoom` effect 1.08–1.15 on every other segment), cut to b-roll,
   or motion graphics on key words.
5. J/L cuts: let the next speaker's audio start 0.2–0.5 s before the picture (split audio and video tracks).

## Pacing by platform
- Social vertical: new visual information every 1–2.5 s; hook in 1.5 s (bold statement + movement + caption);
  no logo intro; captions always (`captions_generate style=motion`, 1–3 words per line, center-low, avoid the
  UI zones: top 12%, bottom 20%, right 15% on 9:16).
- YouTube: 3–8 s shots, chapters with title cards, pattern interrupts every 30–60 s.
- Ads: product within 2 s, benefit by 5 s, CTA + logo last 2–3 s.

## Music-driven edits
- `media_beats` → cut on beats; change shots on downbeats; save the best shot for the drop (`sections` kind=rise).
- `montage_beat_sync` for photo/clip montages (beatsPerCut 1 = frantic, 2 = energetic, 4 = calm).
- Speed ramps: split at the beat, set `speed` 0.5–0.7 into the moment, 1.5–2 out.
- End on the musical phrase end, never mid-bar; fade music 1–2 s.

## B-roll & visuals
- Cover every cut in an interview with b-roll that shows what is being said (literal first, then metaphor).
- Photos: Ken Burns (`kenburns` effect, zoom 1→1.15 or reverse, alternate directions).
- Keep color consistent: `eq` effect per clip (brightness/contrast/saturation/gamma), `hue` for tint, a LUT via `tools_ffmpeg` (lut3d) for a look; compare with `timeline_look`.

## Text on screen
- Titles and names via motion templates (`kinetic-title`, `lower-third`), numbers via `stat-counter`/`chart-bars`.
- Never cover faces or important action with text; check every graphic with `timeline_look`.

## Final pass checklist
No black frames or gaps (`timeline_close_gaps`), no clipped words at cuts, audio continuous (no pops: short
fades 0.02–0.05 s), music ducked under voice (`timeline_set_track duck=true`), loudness on export, first and last
frames intentional.
