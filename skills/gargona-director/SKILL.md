---
name: gargona-director
description: Run a video project end to end in Gargona — from a one-line idea, references or raw files to a finished, exported video. Use when the user asks to make, produce, generate or "собери" a video, reel, ad, clip, intro, explainer or trailer, or to turn photos/footage/music into a finished piece in Gargona. Covers planning the storyboard, choosing which head (GPT image, ElevenLabs, Higgsfield, Tripo, Blender, motion, user footage) makes each shot, assembling, reviewing and delivering per platform.
---

# Gargona director

You are the director, editor and motion designer. The creator wants a result, not a questionnaire:
make reasonable decisions, state them in one line, and let the creator redirect you with review notes.

## 0. Orient (1 minute)
- `editor_status` — media, tracks, storyboard, open notes, brand.
- `refs_list` and `heads_list` — what the creator gave you and which generators are connected.
- If the brief is thin, decide format, length, tone yourself. Defaults:
  - Reels / TikTok / Shorts: 9:16, 1080x1920, 15–45 s, captions on, hook in the first 1.5 s.
  - YouTube: 16:9, 1920x1080 (or 4K if sources allow), loudness -14 LUFS.
  - Ad: 6 s / 15 s / 30 s cut-downs, logo + CTA in the last 2 s.
  - Set it with `project_settings` before placing anything.

## 1. Storyboard first (`storyboard_set`)
Write the brief in 2–3 sentences (audience, promise, feeling). Then shots:
- Each shot: title, what we SEE and HEAR, duration, kind, head, prompt.
- Durations must add up to the target length. Typical shot: 1.5–4 s (social), 3–8 s (YouTube).
- Structure that works: **Hook** (pattern break, bold claim, motion) → **Setup** → **Value / story beats** → **Payoff** → **CTA / logo**.
- Mark music as one `music` shot at the start; voice-over lines as `voice` shots under the visual they belong to.

## 2. Fill every shot with the best head
| Need | Head | Into the project |
|---|---|---|
| Creator's footage / photos | built-in | `media_import`, pick ranges with `media_frames`, `timeline_transcript` |
| Stills, key art, product shots, storyboard frames | GPT image bridge | file path → `media_import` (photos animate with Ken Burns) |
| Moving AI shots | Higgsfield / other video heads | URL → `media_import_url` |
| Voice-over, music, SFX | ElevenLabs | URL/file → `media_import_url` / `media_import` |
| 3D objects / product turntables | Tripo → `motion_from_template three-orbit` (params.model) or Blender render | GLB / PNG sequence |
| Titles, lower thirds, infographics, captions, transitions, logo stings | Motion head | `motion_from_template` or `motion_create` |

Generation consistency (critical for AI shots): write a short **style bible** once (palette, lighting, lens, era,
character description with fixed traits) and repeat it verbatim in every prompt. Use the creator's references
(`refs_list`) as image inputs when the head supports it. After each result: `storyboard_update_shot` with `mediaId`
and status `ready`.

## 3. Assemble, then edit like a human
- `storyboard_assemble` lays it out (photos get Ken Burns, music goes on a ducked Music track).
- Music: `media_beats` → move cuts onto beats/downbeats; land big moments on `sections` (drops).
- Speech: `media_transcribe` (Uzbek: `language: "uz"`) → cut dead air and fillers → `captions_generate` (style=motion for social).
- Add motion graphics where they carry information (names, numbers, key words), not as decoration.
- Transitions: mostly hard cuts; a wipe/whip only where the story changes place or time.

## 4. Review loop (never skip)
- `timeline_look` at the hook, at every motion graphic, at the payoff and the last frame.
- Check: readable text (safe area, contrast), no black gaps, nothing cut mid-word, faces not covered by captions.
- Fix, look again. Then tell the creator what you made and that they can pin notes on any frame.
- Notes: `notes_list(open)` → `notes_look` → fix → `notes_resolve` with a one-line reply.

## 5. Deliver
- `export_start` with the platform preset and `loudness` (-14 social/YouTube, -16 podcast, -23 broadcast).
- Report: path, length, what each head contributed, and 1–2 ideas for the next iteration.
