# Gargona

An AI creative studio — editor, motion designer and generation hub — whose brain is **Claude** on your own subscription (no API keys). Like the gorgon it is named after, Gargona has many heads, and each head is a resource: the **edit** head (timeline), the **motion** head (HTML/GSAP/three.js motion design rendered frame-exactly with alpha), **ears** (local speech recognition, beat analysis), **eyes** (Claude sees every frame), plus every MCP server you connected to Claude — GPT Image bridge, ElevenLabs, Higgsfield, Tripo 3D, Blender, FL Studio… Claude directs them all; you direct Claude with a brief, references and notes pinned on frames.

```
 You ──▶ Brain panel ──▶ Claude Code CLI ─┐                     ┌─ edit · motion · ears · eyes (built in)
 You ──▶ Claude Desktop ──────────────────┼─▶ gargona MCP ─▶ Gargona studio
 You ──▶ Board · notes on frames          │                     └─ connected heads: image, voice, music, video, 3D
                                          └── all on your Claude subscription
```

## What it does

- **Make a video from nothing.** Write a brief on the **Board** (or just tell Claude), drop references. Claude plans a storyboard, fills every shot with the right head (your footage, GPT images, ElevenLabs voice/music/SFX, Higgsfield video, Tripo/Blender 3D, motion graphics), assembles it, cuts to the music and exports.
- **Motion design without limits.** Claude writes compositions in HTML/CSS/SVG/canvas with GSAP (every plugin), three.js and Lottie; Gargona renders them deterministically at any resolution with transparency (ProRes 4444 / WebM alpha) and shows them live in the viewer. 11 templates (kinetic title, lower third, animated captions, logo reveal, stat counter, bar chart, 3D orbit, wipe transition, end card, quote card, callout); params (texts, colors, fonts) are editable in the Inspector without asking Claude.
- **Edit like an editor.** Transcript-based cutting, silence and filler removal, beat detection and beat-synced montage, Ken Burns on photos, auto-ducking music under voice, loudness normalization (-14/-16/-23 LUFS), captions from speech (plain or animated word-by-word), raw FFmpeg for anything else.
- **Direct with notes.** Pause, press **N**, drag a box over what should change and type the note. Claude reads open notes (`notes_list`), sees the marked frame (`notes_look`), fixes it and replies.
- **Hand editing.** Multi-track timeline, drag & drop, trims, snapping, split, ripple delete, markers, undo/redo, keyboard-first, command palette (Ctrl+K).
- **Model choice.** The Brain runs Fable 5.1, Opus 5.5, Sonnet 5.5 or Haiku 5.5 with selectable effort; *Studio* autonomy gives Claude every head plus reading files and the web, *Full access* adds shell and file writes.

## Install (Windows)

Double-click **`Install.cmd`** (or `powershell -ExecutionPolicy Bypass -File install.ps1`). It installs what is missing (Node.js, FFmpeg, Python via winget; Claude Code CLI), builds the app, sets up local speech-to-text, registers the `gargona` MCP server in Claude Desktop and Claude Code, installs the Gargona skills into `~/.claude/skills`, restarts Claude Desktop so it loads Gargona, and creates shortcuts.

Options: `-SkipSTT`, `-WithUzbek` (download the Uzbek speech model now, see below), `-SkipShortcuts`, `-NoRestartClaude`.

Then start **Gargona** from the shortcut (or ask Claude, which starts it on the first tool call), and sign in once in the Brain panel for the in-app Brain.

`npm run connect:status` shows where Gargona is registered. Gargona keeps its data in `~/.gargona` (Claude Desktop virtualizes `%APPDATA%`).

## Heads

The **Heads** tab lists what Claude can use right now: Gargona's built-in heads and every MCP server from Claude Code (including claude.ai connectors such as ElevenLabs) and Claude Desktop (such as the ChatGPT image bridge). The in-app Brain gets all of them automatically. Suggested extras: Higgsfield (`claude mcp add --transport http --scope user higgsfield https://mcp.higgsfield.ai/mcp`).

## Speech recognition and Uzbek

Speech is transcribed locally with faster-whisper (`tools/stt/transcribe.py`, CUDA with CPU fallback); nothing leaves the machine. Pick the spoken language in the **Transcript** panel (Auto / O‘zbekcha / Русский / English); it is stored in the project.

**Uzbek** uses a dedicated model because Whisper's auto-detection reports Uzbek as Azerbaijani/Turkish and generic models write Turkish spelling:

| Model (8 Uzbek voice-over files, 1058 words) | WER | CER |
|---|---|---|
| small (default) | ~81 % | — |
| large-v3-turbo | 85.3 % | 34.7 % |
| yuldashev222/uzbek_stt_v1-ct2, plain decoding | 12.1–12.5 % | 6.7–7.2 % |
| **yuldashev222/uzbek_stt_v1-ct2 as Gargona runs it** (used for `uz`) | **9.1–10.6 %** | **5.2–6.1 %** |

- How to use: choose **O‘zbekcha** in the Transcript panel and press Transcribe (or ↻ to redo). Claude: `media_transcribe` with `language: "uz"`. If auto-detection returns az/tr/kk/tk/hy, the panel suggests switching to O‘zbekcha (it never re-routes silently: real Azerbaijani exists).
- Download: 2.9 GB, once, the first time Uzbek speech is transcribed (the panel shows “Загружаю узбекскую модель… N%”), or ahead of time with `install.ps1 -WithUzbek`. Stored in the Hugging Face cache (`~/.cache/huggingface/hub`, or `GARGONA_STT_MODELS`).
- What Gargona adds on top of the model: a stricter compression-ratio check (re-decodes windows where the fine-tune loops on numbers, e.g. “yuz ellik ming ga” ×4), and re-joining words Whisper splits at apostrophes (“zo 'r” → “zo'r”, “sun 'iy” → “sun'iy”), so word cuts, filler search and captions see real Uzbek words. Apostrophe forms ' ʻ ʼ ‘ ’ are treated as the same letter when matching.
- Speed (RTX 5080, float16, idle GPU): ~5 s model load per run, then ~4× faster than real time (487 s of audio in 121 s); without the loop guard ~8×. Word timestamps vs forced alignment: median start error 0.035 s, 90th percentile 0.10 s (1018 matched words).
- `int8_float16` was measured too (WER 12.9 %, CER 8.0 %, slower than float16 on this GPU) and is not used.
- Swap the model with `GARGONA_STT_UZ_MODEL` (repo id or local folder); the name lives in `src/shared/stt.ts`. `GARGONA_STT_COMPUTE=int8_float16` quantizes at load time.
- Uzbek filler words (ee, eee, mmm, haligi, xullas, ya’ni, anuv, anavi) are highlighted and cut like English/Russian ones; “endi” and “mana” are left alone by default because they often carry meaning.
- Evaluate: `npm run eval:uz -- <dir with id.wav + id.json> <sections.json>` (WER, CER, speed, word-start error).

Attribution: [Kotib/uzbek_stt_v1](https://huggingface.co/Kotib/uzbek_stt_v1) (Whisper medium fine-tuned on ~1600 h of Uzbek speech) and its CTranslate2 conversion [yuldashev222/uzbek_stt_v1-ct2](https://huggingface.co/yuldashev222/uzbek_stt_v1-ct2), both Apache-2.0.

## Use

Ask, in the Brain panel or in Claude Desktop:

- “Make a 20-second teaser for my app from these screenshots: voice-over, music, kinetic titles, end card.”
- “Cut this interview into a punchy 30-second Reel with animated captions.”
- “Make a beat-synced montage from the clips and the song.”
- “Design an animated logo reveal in our brand colors.”
- “Apply my notes.”

Keyboard: Space play/pause · S split · Del delete (Shift+Del ripple) · T title · M marker · N pin a note · Ctrl+Z/Y undo/redo · Ctrl+I import · Ctrl+E export · ←/→ frame step (Shift: 1 s) · Home/End · Ctrl+K command strip.

## Tests

```bash
npm test                      # smoke + edge cases + studio + Uzbek STT + MCP end to end
npm run test:motion           # motion head in a private app instance (render, determinism, alpha, templates)
node test/studio-ui.mjs       # drives the studio UI and saves screenshots
npm run eval:uz               # Uzbek WER/CER/timestamp evaluation
```

## How it works

- `src/engine` — every edit from the UI or Claude is a command dispatched through one `Engine` (undo/redo, events). `studio.ts` adds storyboard, references, review notes, brand, motion, URL import, beats, montage, captions and raw FFmpeg.
- `src/engine/render-graph.ts` — the project as FFmpeg filtergraphs (picture and sound in two graphs), motion clips pre-rendered by the motion head.
- `src/main/motion-host.ts` + `assets/motion/runtime.js` — compositions run in offscreen Chromium with a virtual clock (GSAP, CSS/Web Animations, rAF, canvas, WebGL, Lottie, video), captured frame by frame.
- `src/main/heads.ts` — the heads registry (Claude Code / claude.ai / Claude Desktop MCP servers) used by the Heads tab and the Brain.
- `src/mcp/server.ts`, `src/mcp/studio-tools.ts` — the MCP bridge (100+ tools, prompts for Claude Desktop).
- `skills/` — Gargona's craft guides (director, motion design, editing, sound), installed as Claude skills.
- `tools/stt/transcribe.py` — local faster-whisper with language routing and first-use model download.

See `docs/CONCEPT.md` for the market analysis and product concept.
