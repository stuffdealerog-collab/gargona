---
name: gargona-sound
description: Sound for video in Gargona — voice-over generation and cleanup, music choice and beat editing, sound effects for motion graphics and transitions, ducking, loudness targets for YouTube/Reels/TikTok/podcasts/broadcast, ElevenLabs prompting. Use when the user asks about audio, voice, music, SFX, "звук", "озвучка", "музыка", "громкость", or when a video sounds flat, too quiet, too loud or messy.
---

# Sound in Gargona

Sound carries the emotion and the rhythm of an edit. You cannot hear the mix, so work from what you can
measure and read: the transcript and its word times, `media_beats` (tempo, beats, downbeats, energy
sections), loudness figures, `media_detect_silence`, and the creator's notes. Decide levels and accents from the
structure of the piece and from the references; the numbers at the end are only a fallback.

## Voice first
- The voice must be understood everywhere. Everything else (music, ambience, effects) makes room for it.
- The creator's own voice is the most valuable voice in the piece. Make it sound like them on a good day,
  not like a preset: clean what is wrong (rumble, hiss, harsh peaks, room echo), keep the character.
- Clean a recorded voice with `tools_ffmpeg` (highpass, `afftdn` or `arnndn` denoise, a gentle compressor,
  a limiter), then `media_import` and replace the clip (`timeline_set_clip` with `mediaId`). Measure before and
  after (`tools_ffmpeg` with `ebur128` or `astats`); a fallback chain is at the end.
- Pauses inside speech should not drop to digital silence: if a cut left dead-silent gaps, lay room tone from
  the same recording under them. Silence between blocks can be a deliberate effect.
- Transcribe (`media_transcribe`; Uzbek: `language: "uz"`) to cut fillers and to build captions.

## Synthetic voice (ElevenLabs and others)
- Pick a voice that fits the audience and the brand. Write the script for speaking (punctuation for pacing:
  commas, dashes, ellipses) and generate per scene, not one giant file, so lines can move. Import with
  `media_import_url`.
- Vary pace and pauses by meaning in the edit; one intonation and one pause length for every line is the
  giveaway. Never add synthetic breaths to make it pass as human; synthetic voice stays labelled as synthetic.
- Russian: check stress and numbers before generating. Uzbek: transcribe the result back with
  `media_transcribe` (`language: "uz"`) and compare with the script.

## Music
- Choose by the job: what should the viewer feel, where is the peak, what is the tempo of the edit.
  `media_beats` gives tempo, downbeats and sections; the sections are where the energy changes.
- The music level answers the structure: a bed under speech, room between lines, a lift at the turn, an
  accent at the end. One flat level from start to finish is the "carpet".
- Enter and leave on a strong beat. End on a musical phrase on an accent, never with a fade in the middle of
  a phrase or a bar.
- Ducking (`timeline_set_track` `duck=true`) is quick but can pump with speech (Engine facts). When it pumps,
  split the music at phrase boundaries and give each part its own level and fades with `timeline_set_clip`
  (`volume`, `fadeIn`, `fadeOut`), like hand-drawn level moves.

## Sound effects
- Effects mark events that matter: a reveal, a landing of the key title, a UI action that the viewer must
  notice, a transition that changes place or time. Choose them per event and per piece.
- Too few is flat; too many is the template. The same whoosh at every transition or the same hit under every
  title says "preset". Ask of each effect: what event does it mark, and would the viewer miss it?
- ElevenLabs SFX prompts: describe material, action, length and space, e.g. "short airy whoosh, left to right,
  clean, no reverb tail". Keep effects on their own SFX track.

## Engine facts
- Export `loudness` normalises the whole mix with `loudnorm` to the integrated loudness you pass, with a true
  peak ceiling of -1.5 dBTP.
- `duck=true` is a sidechain compressor keyed by the other tracks (attack 15 ms, release 350 ms): with speech it
  can make the music pump.
- Clip `volume` is 0..4 (1 = unity). Split, remove-range and auto-cut give new clip edges no fade, so
  continuous sound can click at the cut: give those edges short `fadeIn` / `fadeOut`.

## Platform facts
- Integrated loudness references: -14 LUFS for YouTube, Instagram, TikTok and Spotify; -16 LUFS for podcasts
  (Apple); -23 LUFS for EBU broadcast. Platforms turn louder masters down, so a hotter mix gains nothing.
- For short videos the loudness range (LRA) says little; watch short-term peaks against the integrated level
  and the true peak instead.

## Anti-template self-check (before you show it)
Read the timeline against the transcript and the beats, then:
- Is the voice clear everywhere, and consistent between clips?
- Does the music level change with the structure, or is it one carpet? Does the music end on an accent at the
  end of a phrase, or stop mid-phrase?
- Does ducking pump under speech? Then replace it with level changes by phrase.
- Is every transition whooshed and every title hit? Is there any accent where the piece needs one?
- Do synthetic lines all have the same intonation and the same pauses?
- Dead digital silence inside speech pauses? Clicks at cuts on continuous sound?
- Would this soundtrack fit any video? Then the choices were not made for this one.
Levels the creator set by hand stay as they are.

## If you have no reference (fallback)
_Only when the brief, the brand kit, the references and the creator's own work give you nothing. Say in one
line that you used a fallback, so the creator can redirect you._
- Music under continuous speech: about 18–24 dB below the voice; between lines it can come up.
- Sound effects: about 6–12 dB under the voice; a whoosh starts about 0.1 s before its cut.
- Fades at cuts on continuous sound: 0.02–0.05 s; a crossfade of 10–20 ms at a cut inside one take.
- Music ending: cut on a downbeat at the end of a 4- or 8-bar phrase, fade 1–2 s only at the very end.
- Voice clean-up starting chain, then measure and adjust:
  `["-i", IN, "-af", "highpass=f=80,afftdn=nr=12,acompressor=threshold=-18dB:ratio=3:attack=10:release=120,alimiter=limit=0.95", "-y", "voice_clean.wav"]`
