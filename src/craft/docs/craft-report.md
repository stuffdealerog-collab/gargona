# gargona.craft-report/1 — the verdict of «Взгляд мастера»

Status: stage 0, E1.1 of the plan (Obsidian `Стратегия 2026-10/18`, §4 and E1; note 17 §4, §5, §6). Types: `src/craft/core/report.ts`. Validator: `src/craft/core/validate.ts`. Code registry: `src/craft/core/codes.ts`. Example: `test/fixtures/craft/report-example.json`. Test: `test/craft-report.mjs`.

## Кратко (для владельца)

- Один формат вердикта на всё: проверка генераций, «Про», «Быстрый», «Авто», тренды, спиры, Hub, маркетплейс читают один и тот же отчёт.
- В отчёте **нет общего балла** — валидатор отклоняет поля `score`, `overall`, `percentile` и подобные на верхнем уровне (17 §6.3, решение №8). Есть: статус ворот («брак есть / нет»), полосы и балл внутри каждого измерения, перцентиль **только вместе** с тем, с чем сравнивали (класс данных, корпус, n).
- Каждое замечание — с кодом из таксономии 17 (латиницей: М8 → `M8`, Ид5 → `ID5`), таймкодом, областью кадра, слоем, замером словами, «почему плохо» языком монтажёра и вариантами исправления; «Это намеренно» есть у каждого.
- Правила 17 зашиты в валидатор: «критично» — только объективный брак и правила площадок; авто-правка — только брак и никогда на «вопросе» или «не уверен»; у чужих роликов стиль не выше «мелко»; ответ судьи без доказательства — «не уверен».
- Применимость по происхождению (17 §4.3) проверена на всём реестре: любой код × любое происхождение (включая неизвестное) даёт отчёт, который проходит собственный валидатор. Чёрные и застывшие кадры — брак генерации; в моушне, живой съёмке и чужих роликах это «вопрос» (может быть намеренно: удержание титра, стоп-кадр, затемнение).

## Shape

```ts
interface CraftReport {
  schema: "gargona.craft-report/1";
  id: string;
  createdAt: string;                       // ISO
  target: { kind: "project" | "timeline" | "file" | "motion" | "generation" | "text"; id?; path?; duration?; width?; height?; fps?; hash? };
  depth: "quick" | "standard" | "deep";
  mode: "defects-only" | "full";           // «только брак» is the default in «Про» (17 §7 p. 3)
  intent?: { genre?; platform?; style?; intentional?: string[] };
  provenance: { known: boolean; shares?: { generated?, tts?, live?, imported?, motion? } };
  gates: Gate[];                           // "defects" always first
  dimensions: DimensionResult[];
  findings: Finding[];
  metrics?: Metric[];
  skipped: Skipped[];                      // checks that did not run and why
  judge?: JudgeRun | null;
  engine: { craftCore; detectors: { id; version }[]; ffmpeg? };
  usage?: { inputTokens?; outputTokens?; cacheReadTokens?; thinkingTokens?; usd? };
  automatic: true;                         // «автоматический разбор» (17 §19 #13)
}
```

### Finding (17 §6.6)

| Field | Meaning |
|---|---|
| `id` | unique in the report |
| `dim` | `idea`, `frame`, `motion`, `edit`, `sound`, `voice`, `text`, `script`, `channel` (17 §6.2) |
| `code` | `<id>.<slug>`, e.g. `M8.text-outside-frame`, `Z6.clipping`; the id must be in the registry |
| `severity` | `critical` (any viewer notices, or a platform rule: the defects gate fails), `major`, `minor`, `question` (may be intended), `unsure` (no confident answer: listed apart, not scored) — 17 §4.7 |
| `time` | `[start, end]` seconds, or null for the whole thing |
| `region` | `{x, y, w, h}` as fractions of the frame, or null |
| `layers` | motion layer ids (`gargona.anim-map/1`) or clip ids |
| `evidence.measured` | the measurement in words (required) |
| `evidence.value`, `unit`, `threshold` | the number, and the two-sided band it was held to (`low`/`high`, 17 §4.2) with the norm status: `rough-norm` (our hypothesis), `corpus-norm` (calibrated on a genre corpus), `rule` |
| `evidence.reference` | `{class, text, corpus?, n?}`: data class of 17 §6.4 — `A` licensed corpus, `B` public videos (signals on the user's device only), `C` the author's best works, `D` project references — or `rough-norm` |
| `evidence.frames`, `timecodes` | contact-sheet refs (`sheet-3#4`) or `{t, file?}`; more moments |
| `evidence.detector` | which signal produced it and its version |
| `provenance` | where the value came from (decision log): «кривая из гайда по умолчанию», «генерация (из журнала)» |
| `why` | why it is bad, in an editor's words |
| `measurement_confidence` | accuracy of the measurement, 0..1 |
| `judgement` | where the "this is bad" comes from: `signal-only`, `judge-confirmed`, `human-confirmed`, `unsure` (a different thing from the measurement's accuracy) |
| `fixes` | `{label, by: claude | user | engine, tool?, auto?, cost?, needs_reason?, remember?: ["project" | "style"]}`; `auto` only for objective defects raised as `critical` or `major` (never on a `question`, which may be intended, or an `unsure` finding) |
| `intentional` | set when the creator marked it «Это намеренно» (`{scope: project | style, reason?}`): kept for the record, ignored by gates and scores |

### Gates

`{ id, status: "pass" | "fail" | "unknown", blocking: [finding ids], note? }`. The `defects` gate is always there: it fails exactly when a counted `critical` finding exists (not unsure, not marked intentional). `auto-publish` (E1.12) and `gen-refund` (E1.3) are added by their epics.

### Dimensions — bands, not one number

| Field | Meaning |
|---|---|
| `status` | `measured`, `partial`, `not-measured`, `not-applicable` |
| `band` | `genre-level`, `close`, `below-genre` (or null until there is a reference) |
| `score` | 0..100 inside the dimension: severity-weighted share of passed checks (minor 1, major and critical 3; questions and unsure left out; 17 §6.3). Internal; never summed across dimensions |
| `interval` | bootstrap interval of the score |
| `percentile` | `{value 0..100, method: leave-one-out | empirical, n, interval?, of}` — only together with `reference` |
| `reference` | `{class, genre?, corpus?, n?, compared}` — «с чем сравнивали», shown to the creator |
| `checks` | `{passed, failed, unsure, skipped}` counts of codes |

There is no top-level score or percentile: a mean of percentiles is not a percentile, and an overall number waits for the preference model (17 §6.3, §10.5).

`metrics[]` carry single measured values (e.g. `motion.overshoot-share`) with the same optional `band`, `percentile`, `reference`.

### Judge (17 §6.8, §8.2)

`{ rubric: "craft-rubric/1", model, effort?, promptHash, context: "separate" | "same-session", calibrated, answers, raw?, usage? }`. Each answer: `{q: 1..12, codes, answer: "yes" | "no" | "unsure", evidence}`. An answer without evidence (text, quote, time or frames) is `unsure`: `finalizeReport` converts it, the validator rejects a stored one. A judge in the same session that made the video (Claude Desktop over MCP) is never `calibrated`. The 12 questions and their codes are `RUBRIC_V1` in `codes.ts`.

### Skipped

`{ code, reason: provenance | intent | not-implemented | no-input | short-form | error, note? }`. Checks run only where they apply to the material's origin (17 §4.3: generation, synthesized voice, the author's own footage, imported, motion code); the rest are listed with the reason, so "nothing found" never hides "not checked". A file without a decision log (origin unknown) is external material: the "imported" column. A check whose input is missing (no text the animation map can see, no speech for Ис8, under 5 cuts on the music for Т2) is `no-input`; a pass that failed (a broken stream) is `error` and the rest of the review goes on.

## Codes

`codes.ts` holds every code of note 17 §5 — Ид1–8, Ис1–9, К1–13, В1–9, М1–16, Т1–11, З1–9, Г1–5, Н1–10, Сц1–5, Кн1–6 — with its dimension, how it is caught (signal, reference, judge, rule), whether it is an objective defect (auto-fix allowed, 17 §5.13), the norm status, the default severity and where it applies (17 §4.3). Latin ids: Ид→ID, Ис→IS, К→K, В→V, М→M, Т→T, З→Z, Г→G, Н→N, Сц→SC, Кн→KN.

D1–D5 are our extension for defects 17 names without a taxonomy number (§4.7, §8.1): D1 black frames, D2 frozen frames, D3 flashing (photosensitivity rule), D4 wrong duration, resolution or format of a generation, D5 an empty frame from a provider filter. Proposed for note 17 §5. The registry holds 106 codes: 101 from §5 and these five.

Applicability worth knowing (17 §4.3, §4.7, §5.6, §5.13):

| Code | Generation | Synth voice | Live | Imported / unknown | Motion |
|---|---|---|---|---|---|
| D1, D2 black / frozen frames | defect (critical) | — | question | question | question |
| З4 loudness jump | style (minor) | minor | minor | minor | minor |
| Т2 cuts against the beat | minor | minor | minor | off (no source separation) | minor |
| Н1 captions or text under the platform UI | defect | defect | defect | defect | defect |
| D4 against the order, D5 empty frame (with a generation spec; D5 only for video and image jobs) | defect (critical) | — | — | defect | — |
| М11 strobing | — | — | — | question (by pixels; calibrated on synthetic objects only, until live footage is labelled) | defect (major); by code in the full review only |
| М4 dark ground, glow, blob, glass | — | — | — | question | question |

З4 is style and craft in 17 §5.13 (only the auto-fix list there is objective defects); its threshold is a rough norm, so it stays minor. Severity of external material is capped at minor for every non-defect code, whatever the registry row says.

## Building and checking reports

```ts
import { ReportBuilder, validateReport, assertReport } from "dist/main/craft/core/index.js";
const b = new ReportBuilder({ kind: "file", path, duration }, "generated");
if (b.applies("D1.black-frames")) b.add("D1.black-frames", hits);   // makeFinding fills severity, why, fixes
const report = b.finish();                                         // gates, dimension counts, scores
validateReport(report);                                            // { ok, problems, warnings }
```

D4 slugs: `wrong-duration`, `wrong-size`, `wrong-fps`, `wrong-format`, `broken-file`; their mapping to the gateway's refund codes is in `generation-check.md`. A timeline report (`target.kind: "timeline"`) is merged from its clips' reviews and the render's (`mergeReports`, `src/craft/core/merge.ts`): times in timeline seconds, `layers` name the clip ids.

`reviewMedia(file, { origin, cuts, beats, voice, spec })` (`src/craft/signals/review.ts`, Node + FFmpeg), `reviewAnimMap(map, { platform })` and `reviewCues(srt, { language })` (pure) produce complete reports; see `minimal-pairs.md` for what they detect and how well.
