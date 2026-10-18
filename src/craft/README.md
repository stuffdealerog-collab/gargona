# src/craft — «Взгляд мастера» (craft judge), stage 0

| Part | What |
|---|---|
| `core/` | Pure TypeScript (desktop, server, browser): code registry of note 17 (`codes.ts`), the verdict `gargona.craft-report/1` (`report.ts`, `validate.ts`), the animation map `gargona.anim-map/1` (`anim-map.ts`), findings with fixes (`findings.ts`), motion and text signals (М8, Н1, М1–М3, М10, М14, М11 by code, М4 look), report assembly (`review.ts`), generation checks `gargona.gen-check/1` with the gateway's codes, the §8.1 rules, the partial charge and the prompt linter (`generation.ts`), review cost and the judge v1 request (`cost.ts`), merging reports of clips into a timeline, notes and text for Claude (`merge.ts`) |
| `signals/` | Node + FFmpeg: media probe and decoding, picture and sound signals, `reviewMedia(file, { origin, cuts, beats, voice, spec })`, `checkGeneration(file, spec)`, the entry point for MCP and the timeline (`tool.ts`: `CRAFT_REVIEW_TOOL`, `craftReviewShape(z)`, `runCraftReview`, `reviewTimeline`) |
| `docs/` | `craft-report.md`, `anim-map.md`, `minimal-pairs.md`, `generation-check.md`, `review-cost.md` |

Runtime side: `assets/motion/runtime.js` (`gargona.animMap()` with `look`, `gargona.layerBoxes()`). Tools: `scripts/craft/anim-map.mjs` (headless map of a composition, offscreen; also stills), `scripts/craft/make-pairs.mjs` (minimal pairs; `--clean` removes built media), `scripts/craft/review-cost.mjs` (E1.7, no network), `scripts/craft/check-generation.mjs` (E1.3 for the gateway's worker; one JSON line), `scripts/craft/lib/load.mjs` (the built `dist/main/craft` for those two: they never compile at work time), `scripts/craft/labelling/` (form, bundle, agreement for E1.5). Tests: `test/craft-report.mjs`, `test/craft-anim-map.mjs`, `test/craft-media.mjs`, `test/craft-pairs.mjs` (`--extended 60 --seed 2` for the acceptance count, generated on demand family by family), `test/craft-generation.mjs`, `test/craft-cost.mjs`, `test/craft-tool.mjs`, `test/craft-labelling.mjs`.

Build: `npx tsc -p src/craft/tsconfig.json` (into `dist/main/craft`, where the main build puts it: `tsconfig.main.json` includes `src/craft`). The tests build it themselves when it is stale.

FFmpeg: the app passes its own binaries (`{ ffmpeg, ffprobe }` from `findBinaries()`); standalone, `GARGONA_FFMPEG` / `GARGONA_FFPROBE` or the PATH.

Fixtures: the media of the minimal pairs are never committed. The curated set (`test/fixtures/craft/pairs/`, ≈ 100 MB) is built on demand by the tests; the extended set (≈ 1.7 GB at 60 per family) is built into the OS temp folder one family at a time and deleted after counting. The generator is deterministic: the same seed rebuilds byte-identical files.
