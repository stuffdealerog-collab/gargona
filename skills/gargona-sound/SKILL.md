---
name: gargona-sound
description: Sound for video in Gargona — voice-over generation and cleanup, music choice and beat editing, sound effects for motion graphics and transitions, ducking, loudness targets for YouTube/Reels/TikTok/podcasts/broadcast, ElevenLabs prompting. Use when the user asks about audio, voice, music, SFX, "звук", "озвучка", "музыка", "громкость", or when a video sounds flat, too quiet, too loud or messy.
---

# Sound in Gargona

## Loudness & levels
- Export `loudness`: -14 LUFS (YouTube, Instagram, TikTok, Spotify), -16 (podcasts, Apple), -23 (EBU broadcast),
  true peak ≤ -1.5 dBTP (Gargona's export does both with loudnorm).
- Mix: voice is king. Music under voice sits ~18–24 dB below the voice; between lines it can come up.
  Mark music/ambience tracks `duck=true` (`timeline_set_track`) and Gargona compresses them under everything else.
- Clip `volume` 0..4 (1 = unity). Short fades (0.02–0.05 s) at every cut on continuous sound avoid clicks.

## Voice
- ElevenLabs: pick a voice that fits the audience; write the script with punctuation for pacing (commas, dashes,
  ellipses); generate per scene, not one giant file, so lines can be moved; import with `media_import_url`.
- Clean recorded voice with `tools_ffmpeg`, e.g.
  `["-i", IN, "-af", "highpass=f=80,afftdn=nr=12,acompressor=threshold=-18dB:ratio=3:attack=10:release=120,alimiter=limit=0.95", "-y", "voice_clean.wav"]`
  then `media_import` and replace the clip.
- Transcribe (`media_transcribe`; Uzbek: `language: "uz"`) to cut fillers and to build captions.

## Music
- Match energy to the edit: `media_beats` gives BPM, beats, downbeats and energy `sections`.
- Social: start on an energetic section (`musicIn` = a downbeat just before a rise). YouTube: intro theme, then a
  bed under voice, swell at chapter changes.
- Never end mid-phrase: cut at a downbeat at the end of a 4/8-bar phrase and fade 1–2 s.

## Sound effects (the glue of motion design)
- Whoosh on every wipe/whip transition (starting ~0.1 s before the cut), riser into drops/reveals, impact/hit on
  title landings, clicks/pops on UI and counter ticks, subtle swells under logo stings.
- ElevenLabs SFX prompts: describe material, action, length and space, e.g. "short airy whoosh, left to right,
  0.6 seconds, clean, no reverb tail".
- Keep SFX 6–12 dB under the voice, on their own SFX track.
