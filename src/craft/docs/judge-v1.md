# Judge v1 — E1.8

Status: sprint 4, start of E1.8 (plan 18; note 17 §6.8, §6.3, §6.5, §11). Code: `src/craft/core/judge.ts` (pure TypeScript) on top of the request of `core/cost.ts`. Test: `test/craft-judge-v1.mjs` (fake model, no network). The live caller is not wired yet (handoff below).

## Кратко (для владельца)

- Судья v1 — смысловой слой «Взгляда мастера»: 12 вопросов рубрики (мысль, поворот, пик, концовка, обещание хука, авторское, склейки без мотива, буквальный b-roll, свет, композиция, лишние фразы, тон). Ответ — «да / нет / не уверен» с доказательством.
- Один отдельный вызов без контекста сессии, effort low. **Кэш вердиктов**: тот же ролик с той же версией промпта второй раз не спрашивается; если часть ответов уже есть, спрашиваются только остальные.
- Сломанный ответ, сбой вызова или обрезанный ответ — «не уверен», без падения и без повторов.
- Оценка стоимости: обычный 60-секундный разбор на Sonnet 5.5 ≈ $0.04 (холодный кэш), в пределах бюджета $0.06 (G3); на Haiku 5.5 — в разы дешевле. Если материал большой, план урезается до бюджета.

## The call

`runJudgeV1({ report, facts, model, contentId, cache?, origin?, effort?, ttl?, budget?, render? })`:

1. Prompt version `judgePromptVersion(model, effort)` = `craft-judge/1:<hash of rubric version, system prompt, answer schema, model, effort>`.
2. Cached answers: `verdictKey(contentId, q, promptVersion)` for q = 1…12 (`VerdictCache`, `MemoryVerdictCache`; may be async). Only `yes` / `no` with evidence are cached; unsure answers are asked again next time.
3. The rest is asked in a shuffled order seeded by the content id and prompt version (17 §6.8), named in a last text block (`questionsLine`): the system prompt (rubric, cached) stays byte-stable.
4. `planJudgeV1(facts)` → images and text; `render(plan)` fills JPEG data on the live path; `buildJudgeRequest(plan)` → one Messages API body: one user message, no tools, no metadata, `effort` low, `JUDGE_ANSWER_SCHEMA` as structured output (`q` enum 1–12, `answer` yes / no / unsure, `evidence` required).
5. `model.call(body)` once (`JudgeModel`: `{ model, call(body) → { text, usage, stopReason } }`; `replyFromMessage` reads a Messages API response). No retries.
6. `parseJudgeV1(text, asked, { duration })`: not JSON, another rubric or not the schema's shape → every asked question unsure; per answer: unknown or unasked q ignored, two different answers or a bad enum → unsure, an answer without evidence → unsure, a time outside the video dropped.
7. `mergeJudgeV1(report, items, run)` (17 §6.3: one code, one finding):
   - bad answer (yes to 7, 8, 9, 11; no to the others) with a signal finding of the question's codes → that finding becomes `judge-confirmed` (an unsure one becomes minor); without one → a new finding `<first code>.<slug>` (`JUDGE_SLUGS`, id `j<q>`), `judge-confirmed`, «minor» at most (the judge is not calibrated, 17 §6.5), with the judge's time and frames;
   - good answer with a signal finding of its codes → the signal is refuted: `judgement` and `severity` «unsure», it stops counting;
   - unsure → nothing changes;
   - objective defects (`defect` codes) and «намеренно» findings are never touched;
   - `report.judge` = `{ rubric, model, effort, promptHash, context: "separate", calibrated: false, answers (12), raw ≤ 8 kB, usage }`; answered codes become checks (`<code>.judge-q<n>` detectors) and the report is finalized again.

## Images (17 §6.8) and cost

`JUDGE_V1_LAYOUT`: sheets of 3×2 frames in 512×288 tiles (1536×576; 1 sheet up to 10 s, else 2, one more per minute past two, ≤ 4), each label listing its frames' times; packets of cuts: the last frame before and the first after at 384×216 (768×216), every flagged cut first, then up to 10 random others (seeded), ≤ 20; speech ±3 s of each packet goes into the transcript block (data, never an image label); crops: 768 px on the long side around findings with a region, ≤ 6, ≥ 1 s apart. `judgeFactsFromReport(report, { cuts, transcript, brief?, frame? })` flags a cut when an edit or sound finding touches it (±0.1 s) and takes crops from findings with a region.

`judgeCost(plan, budget)`: tokens by `estimateRequest`, output = 1.5k × asked / 12 + thinking at the effort (low 1k), cold and warm cache. `planJudgeV1` trims until the cold estimate fits the budget (`REVIEW_COST_GATE.median`, $0.06): random packets, crops down to 4, flagged packets down to 10, the remaining crops, extra sheets; `within: false` says honestly when it still does not fit (Sonnet 5.5 cannot reach note 04's $0.03 — the output alone is ≈ $0.025).

17 §6.8 says «2 листа по 6 кадров 1536×864 (плитки 512×288)»: 6 tiles of 512×288 make 1536×576 (3×2); 1536×864 would be 9 tiles. We keep 6 frames per sheet at 1536×576.

## Handoffs

- **Live caller (cloud brain or the gateway's worker, stream 5/6):** a `JudgeModel` whose `call` POSTs the body to the Messages API with the key from the environment (never logged), returns `replyFromMessage(json)`, and on any error throws (the judge turns it into unsure, no retry). A persistent `VerdictCache` (a table keyed by `verdictKey`). The content id: the file's sha256 (`report.target.hash`) or `judgeContentId([...])`.
- **Renderer:** `render(plan)` returns the plan's images with `data` (base64 JPEG): `at` gives the frame times, `region` the crop; `scripts/craft/review-cost.mjs` already extracts strips and crops with FFmpeg and can be the model for it.
- **Calibration:** `calibrated` stays false until the judge is calibrated on labelled answers (G4-style accuracy per question); then the «minor at most» cap can be lifted per code.
