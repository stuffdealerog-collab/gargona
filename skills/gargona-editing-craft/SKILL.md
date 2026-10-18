---
name: gargona-editing-craft
description: Editing craft for Gargona — story, pacing, cutting talking heads and interviews, b-roll, beat-synced montages, jump cuts, J/L cuts, captions, retention for social video, color consistency. Use when editing existing footage in Gargona ("смонтируй", "нарежь", "сделай динамичнее", "убери паузы", "сделай рилс из видео"), or when an edit feels slow, confusing or flat.
---

# Editing craft in Gargona

## Priorities (Walter Murch's order, condensed)
Emotion > story > rhythm > eye-trace > continuity. A technically clean cut that kills the emotion is wrong.

A senior editor first asks whether there is a thought, a turn, a peak and an ending, and only then looks at
rhythm. Every cut has a motive you can name: the end of a phrase, an action, a look, a change of meaning,
a beat of the music. Cuts placed on a schedule have no motive, however "dynamic" they feel.

There is no house rhythm. Pacing, framing changes, transitions and caption style come from the material
(what is said, how it is said, what the music does), the brief and platform, the references, and the
creator's own best work. Numbers appear only in the fallback at the end.

## Where the rhythm comes from
1. **The speech.** Sentences, thoughts and pauses carry their own rhythm. Read the transcript before cutting.
2. **The music.** `media_beats` gives tempo, beats, downbeats and energy sections. Sections are where the
   music changes; cut on changes of meaning and section, not on every beat (unless the piece is a music edit).
3. **The references.** A reference's rhythm (Style DNA `rhythm`: median shot, IQR, pacing curve; or
   `media_analyze_style` on a file the creator owns) is evidence of what works for that audience. Use its
   distribution as a band to stay inside, never as a constant.
4. **The creator's own best work** in the project or channel: it beats any internet average.

## Talking head / interview / podcast
1. `media_transcribe` (language if known; **Uzbek: always `language: "uz"`**, Gargona then uses its fine-tuned
   Uzbek model — auto-detect calls Uzbek az/tr) → `timeline_transcript words=true`.
2. **Find the story first:** the one sentence the piece says, the best take of each idea, the turn, the peak,
   the ending. Drop repeats and tangents (`timeline_remove_range`, `timeline_remove_ranges`,
   `media_transcript_edit`). Pick takes by energy and clarity, not by order.
3. **Pauses by meaning.** `timeline_auto_cut_silence` removes dead air but leaves every remaining pause the same
   length (Engine facts). After it, give the key line room to land, keep a breath before a turn, tighten lists,
   and remove false starts and repeated sentence openings by words (`timeline_remove_words`). Identical pauses
   after every cut are the machine-gun template.
4. **Fillers:** ну, эм, типа, как бы / um, uh, like, you know / Uzbek: ee, eee, mmm, haligi, xullas, yaʼni
   (transcripts may spell it ya'ni), anuv, anavi — keep "endi" and "mana" unless they are clearly empty. Remove the ones that slow the thought,
   not every one: speech should still sound like a person.
5. **Jump cuts** are normal in a single-camera talking head. Change the framing (`zoom` effect) where the
   thought changes, not on a schedule; when two neighbouring shots have almost the same framing, change it
   clearly or cover the cut with b-roll or a graphic that carries information.
6. **J/L cuts** where they help (interviews, several speakers, documentary): the next sound arrives before the
   picture, or the sound lingers after it. How in Gargona today: Engine facts.

## Pacing by platform and genre
- Decide the structure from the idea: result first, in medias res, question or open loop, story, list,
  demonstration, contrast. "Hook → setup → value → payoff → CTA" is one option, not the form of every video.
- The opening must already show the promise; where it is paid off is a decision you can point to.
- Social vertical: the first change of picture or meaning comes early; the band comes from references in
  the genre. YouTube long form: chapters, re-hooks where attention would drop, not at fixed intervals.
- Ads: product and benefit early, call to action after the promise is kept and before attention drops.
- Slow cutting in a fast genre is a question, not a mistake: it may be the point.

## Music-driven edits
- Cut on changes of section and meaning; a cut that should feel "on the beat" usually lands a frame or two
  early. Save the strongest shot for the strongest musical moment (`sections`).
- `montage_beat_sync` cuts on a fixed beat grid with one `beatsPerCut` for the whole call. That is a style (a
  music edit, a fast montage), not a neutral default. When sections need different densities, run it once per
  section (`musicIn` and `duration` for that part of the song, `start` on the timeline, `mediaIds` for its
  shots), or re-cut by hand after it.
- Speed ramps only where the moment deserves it (`timeline_split_clip` at the beat, then `speed`).
- End on the end of a musical phrase on an accent, not with a fade in the middle of a bar.

## B-roll & visuals
- B-roll supports the meaning of the sentence, not the keyword in it ("money" does not need banknotes).
  Ask what the viewer should feel or understand, then pick the shot.
- Photos: a Ken Burns move (`kenburns` effect) has a direction and a speed for a reason (towards the detail
  that matters, away to reveal context), or the photo stays still. `storyboard_assemble` and
  `montage_beat_sync` add moves to photos by default: pass `kenBurns: false` when you will decide per photo.
- Colour: consistent light and colour inside a scene. `eq` per clip (brightness, contrast, saturation, gamma),
  `hue` for a tint, a LUT through `tools_ffmpeg` (lut3d) for a look; compare neighbours with `timeline_look`.

## Text on screen and captions
- Full captions of the speech are accessibility and sound-off viewing: fine in any style.
- Their **style** comes from the brand kit, the genre and the references: font, size, highlight, position,
  words per line. `captions_generate` has two kinds, each with its own keys (Engine facts): `style: "clips"`
  (editable text clips) and `style: "motion"` (word-timed animated captions, styled only through `params`).
  Typography rules and fonts with Uzbek coverage: the motion-design guide.
- Uzbek captions: oʻ and gʻ with ʻ (U+02BB), never ' or ‘.
- Titles, names, numbers: design them for this piece (motion-design guide). Templates only when the creator
  asks for one, or in Быстрый (Fast) mode.
- Never cover faces or important action; keep text out of the platform UI (Platform facts).

## Transitions
A transition is an event: a change of place, time or idea. Hard cuts carry most edits. The same transition at
every joint is the template; a whip or a match cut that means something is craft.

## Engine facts
- `timeline_auto_cut_silence` keeps `padding` seconds around speech (default 0.15 s) on every cut, so the
  remaining pauses are uniform until you shape them.
- Split, remove-range and auto-cut give the new clip edges no fade: continuous sound can click at each cut.
  Give those edges short fades (`timeline_set_clip` `fadeIn` / `fadeOut`).
- `duck=true` on a track (`timeline_set_track`) is a compressor keyed by the other tracks; on speech with music
  it can pump. When it pumps, split the music at phrase boundaries and give each part its own level and fades
  with `timeline_set_clip` (`volume`, `fadeIn`, `fadeOut`).
- J/L cuts: place the same media on an audio track aligned with the picture (a video file with sound can go on
  an audio track), set the video clip's `volume` to 0, then trim the audio clip's edges across the picture cut.
- Effects are static per clip (no keyframes yet): `zoom` is a fixed crop, `kenburns` moves from `zoomFrom` to
  `zoomTo` over the clip.
- `captions_generate` with `style: "clips"` takes `fontSize`, `color`, `position`, `maxWords`, `maxChars` and
  `uppercase` and draws bold text on a dark box. `captions_generate` with `style: "motion"` takes `maxWords`,
  `maxChars` and the look in `params` (`font`, `weight`, `size`, `color`, `highlight`, `stroke`,
  `strokeColor`, `position`, `animation`, `uppercase`, `maxWidth`); `animation` is `pop`, `karaoke`, `bounce`,
  `fade` or `box`. Keys the tool does not know are dropped without an error, so spell them exactly. Motion
  captions without `params` take the template's own look (Montserrat Variable at weight 900, upper case, a lime
  highlight, `pop`): that is a default nobody chose, not a style.

## Platform facts
- 9:16 UI zones (approximate; Reels, Shorts and TikTok differ): about the top 12 %, the bottom 20 % and the
  right 15 % of the frame are covered by the interface. Title-safe is roughly the inner 90 % of the frame.
- Loudness is set on export (sound guide).

## Anti-template self-check (before you show it)
Watch the cut (`timeline_look` at the opening, every turn, the peak and the last frame) and read the
transcript timings across each cut, then:
- Can you name the motive of every important cut? Cuts on a metronome, or on every beat outside a music edit?
- Is every pause the same length? Does the key line have room to land? Are false starts gone?
- Framing changes on a schedule (every other phrase, the same scale each time) instead of on changes of thought?
- B-roll that illustrates a word instead of the sentence?
- The same transition at every joint? Ken Burns moves with no reason for their direction?
- Captions in a default style nobody chose, or covering faces or the platform UI? ' instead of ʻ in Uzbek?
- Does the piece have a thought, a turn, a peak and an ending, or a sequence of nice shots?
- Would this edit look the same with any other footage? Then it is a template; change the decisions.
Values the creator set by hand stay as they are.

## Final pass checklist
No black frames or gaps (`timeline_close_gaps`), no clipped words at cuts, no clicks at cuts (Engine facts),
music under the voice without pumping, loudness on export, first and last frames intentional.

## If you have no reference (fallback)
_Only when the brief, the brand kit, the references and the creator's own work give you nothing. Say in one
line that you used a fallback, so the creator can redirect you._
- Social vertical: shots of 1.5–4 s on average, the first change of picture within 1.5–3 s; YouTube long form:
  shots of 3–8 s, re-hooks where attention would drop, which tends to fall around 30–60 s apart; ads: product
  within 2 s, benefit by 5 s, logo and CTA in the last 2–3 s.
- Silence cut: padding 0.1–0.2 s (more for calm content), then vary pauses by meaning; a breath of 0.3–0.6 s
  after a key line.
- A framing change that reads as a new shot: at least 10–15 % difference in scale (a hypothesis).
- J/L cuts: sound 0.2–0.5 s before or after the picture.
- Speed ramps: 0.5–0.7× into the moment, 1.5–2× out. Music fade at the very end: 1–2 s.
- Fades at cuts on continuous sound: 0.02–0.05 s.
- Captions for social: 1–3 words per line, placed low-centre, above the bottom UI zone.
