# src/craft — «Взгляд мастера» (craft judge), stage 0

| Part | What |
|---|---|
| `core/` | Pure TypeScript (desktop, server, browser): code registry of note 17 (`codes.ts`), the verdict `gargona.craft-report/1` (`report.ts`, `validate.ts`), the animation map `gargona.anim-map/1` (`anim-map.ts`), findings with fixes (`findings.ts`), motion and text signals, report assembly (`review.ts`) |
| `signals/` | Node + FFmpeg: media probe and decoding, picture and sound signals, `reviewMedia(file, { origin, cuts, beats, voice })` |
| `docs/` | `craft-report.md`, `anim-map.md`, `minimal-pairs.md` |

Runtime side: `assets/motion/runtime.js` (`gargona.animMap()`, `gargona.layerBoxes()`). Tools: `scripts/craft/anim-map.mjs` (headless map of a composition), `scripts/craft/make-pairs.mjs` (minimal pairs). Tests: `test/craft-report.mjs`, `test/craft-anim-map.mjs`, `test/craft-media.mjs`, `test/craft-pairs.mjs` (`--extended 60 [--seed S]` for the acceptance count).

Build: `npx tsc -p src/craft/tsconfig.json` (into `dist/main/craft`, where the main build puts it once `tsconfig.main.json` includes `src/craft`). The tests build it themselves when it is stale.

FFmpeg: the app passes its own binaries (`{ ffmpeg, ffprobe }` from `findBinaries()`); standalone, `GARGONA_FFMPEG` / `GARGONA_FFPROBE` or the PATH.
