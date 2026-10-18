# gargona.gen-check/1 — the check of a delivered generation

Status: stage 0, sprint 2 (plan 18 E1.3; note 17 §8.1, §12.4), with the fixes of the stream-4 review; sprint 3: the blind judge's request and answer, and the worker's two steps, with the fixes of the sprint-3 review (the exact frame in the strip, shadow refund cases, step 2 refusals). Code: `src/craft/core/generation.ts` (pure: rules, gateway mapping, blind strip, linter, partial charge), `src/craft/core/blind-judge.ts` (pure: the blind judge's request, cost and answer), `src/craft/signals/generation.ts` (`checkGeneration`, FFmpeg), `src/craft/signals/blind.ts` (the strip's frames, FFmpeg), `scripts/craft/check-generation.mjs` (the same as a process for the gateway's worker). Tests: `test/craft-generation.mjs`, `test/craft-blind.mjs`.

## Кратко (для владельца)

- Каждый клип, который вернул поставщик, проверяется до того, как попадёт в проект: длительность, размер и формат против заказа (D4), «пустой кадр» от фильтра поставщика (D5), чёрные и застывшие кадры и вспышки (D1–D3). Всё — сигналы FFmpeg, бесплатно, без сети.
- Результат — документ `gargona.gen-check/1` с кодами брака **шлюза** (`black_frames`, `wrong_duration`, `empty_output`…). Шлюзу не нужно знать судью: он получает тот же вызов `POST /v1/jobs/:id/defect { code, evidence }`, что уже умеет.
- Деньги двигает **только серверный воркер шлюза**: он сам скачивает результат к себе, сам проверяет свою копию и сам шлёт возврат (`/defect` принимает только роли judge и admin). Проверка в приложении — подсказка автору и Claude, не возврат.
- Что дальше, решает `decideGeneration` по правилам 17 §8.1: технический брак — сразу возврат и одна бесплатная перегенерация (если известно, что она есть в месячном лимите); брак по метрике — сначала судья смотрит кадры вслепую и может только отменить ложное срабатывание; вторая генерация с браком — возврат без третьей; о чём предупреждал линтер промпта — без авто-возврата; бракованный клип в проект не попадает, превью — с водяным знаком.
- Сбой окружения (нет файла, пустой или заблокированный файл, нет FFmpeg, завис) — **не брак**: вердикта нет, задача закрывается без замера. Брак файла (`broken_file`) — только когда FFprobe реально прочитал существующий непустой файл и не нашёл в нём потоков, или прочитал заголовок, а декодер не смог данные.
- Подмена лица, пропажа конечности и нечитаемый текст из промпта в списке §8.1 есть, но в этапе 0 не меряются: они перечислены как `notChecked` и автоматически не возвращаются.
- Слепой судья (спринт 3): 12 кадров клипа в случайном порядке под буквами, без кода, замера и времени, Haiku 5.5 с effort low и без размышлений (≈ $0,0005 за проверку, сухая оценка). Запрос и чтение ответа готовы здесь; сам вызов делает облачный мозг (поток 5). Ответ не прочитан, отказ, сбой, ответ с чужими подписями кадров или «брак везде, а не там, где сигналы» — **без авто-возврата**: неподтверждённый сигнал деньги не двигает.
- В полосе ровно тот кадр, который нашли сигналы: одиночный чёрный кадр и чёрный хвост до конца клипа судья видит (раньше поиск по округлённому времени давал соседний кадр или ни одного).
- **Теневые случаи.** Пока политика возврата шлюза не включила код по метрике (чёрные и застывшие кадры), подтверждённый судьёй брак уходит в «keep-out» с полем `shadowRefund`: возврата нет, но воркер записывает случай человеку на проверку. Так копится точность, по которой эти коды потом включаются (`docs/accuracy.md`).

## The document

| Field | What |
|---|---|
| `schema` | `"gargona.gen-check/1"` |
| `jobId`, `attempt` | the gateway job; 1 for the first generation, 2 for the automatic regeneration (`decision.nextAttempt`) |
| `spec` | what the **serving model** was asked for — `servedParams(job.params, servedModel)` of `gateway/src/jobs/service.ts`, not the creator's request (a substitute makes its own length: Veo 4, 6 or 8 s): `kind` (**required**: `video` \| `image` \| `voice` \| `music`), `durationSec`, `width`/`height` or `aspect` (`"9:16"` or a number), `fps`, `textInPrompt` |
| `verdict` | `clean` (no critical defect among the passes that ran), `defect`, `unchecked` (the defect passes did not run) |
| `defects[]` | `{ code: "D1.black-frames", gateway: "black_frames", kind: "technical" \| "metric", finding, time, measured, confidence }` |
| `notChecked[]` | classes of §8.1 stage 0 does not measure (face swap → `face_drift`, lost limb → `morphing`, garbled requested text → `garbled_text`); video and image jobs only |
| `errors[]` | defect passes that failed on the file's data (`skipped: error`) |
| `report` | the full `gargona.craft-report/1` the check comes from (target kind `generation`) |

`validateGenCheck(x)` checks the shape (it crosses process and service boundaries); `specProblems(spec)` checks a spec.

### Craft code → gateway code

| Craft code | Gateway | Kind |
|---|---|---|
| D1 black frames | `black_frames` | metric |
| D2 frozen frames | `frozen_frames` | metric |
| D3 flashing | `flicker` | metric |
| D4 `wrong-duration` — video only, as the gateway's `checkOutput`; outside max(0.5 s, 20 %), the gateway's own tolerance | `wrong_duration` | technical |
| D4 `wrong-size` — gross only (`SIZE_TOLERANCE`): the orientation changed; or the aspect is off by more than 8 % **and** more than 32 px of width; or, with an ordered size, the short side is under 85 % of it (a lower tier than paid for). Provider sizes divisible by 16 or 32 (1280×704, Wan 832×480, 1920×1088) and larger frames are fine | `wrong_format` | technical |
| D4 `wrong-fps` (±1 fps, only when the order names an fps) | `wrong_format` | technical |
| D4 `wrong-format` — no video stream for a video or image job, no audio stream for a voice or music job (a cover picture in an audio file is not video) | `wrong_format` | technical |
| D4 `broken-file` — FFprobe ran on an existing, non-empty, readable regular file and found no stream, or read it and the decoder failed on the data (or no frame came out of the video stream) | `broken_file` | technical |
| D5 `empty-frame` — ≥ 90 % of frames an even fill: on the 320×180 scan the brightest and the darkest pixel within 4 levels (`EMPTY_FILL.even`), deviation under 2; D1–D3 are not raised on top | `empty_output` | technical |
| D5 `near-empty` — a nearly even fill (spread within 8 levels): a flat fill with grain, or a picture of almost nothing (thick fog, a pale wall) | `empty_output` | technical, **blind judge first** (`BLIND_FIRST`) |
| V3 `face-swap`, K7 `limb-loss`, K6 `garbled-text` | `face_drift`, `morphing`, `garbled_text` | metric, not measured in stage 0 |

A low deviation alone proves nothing: a starry sky (sparse bright points on black), fog with weak noise or a pale minimal background keep it under 3 and are pictures. Their spread is far over 8, so D5 stays silent; a dark sky then reads as black frames (D1, metric: the blind judge decides). A provider's «blocked» frame with an icon or a caption on it is not D5 either (a known miss: no refund by itself).

`test/craft-generation.mjs` reads `TECHNICAL_DEFECTS` and `METRIC_DEFECTS` from `gateway/src/jobs/service.ts` and fails when a code the judge emits is not on the gateway's list.

### Environment failures

`checkGeneration` throws `MediaError` and gives no verdict when the failure is not the file's: `missing` (no such file), `not-file`, `empty` (0 bytes: a download that did not happen; the gateway judges an empty provider output itself), `access` (cannot be read, locked), `tool` (FFmpeg or FFprobe not found, not allowed to run, killed, no decoder or filter for this input), `timeout` (FFprobe over 30 s, as the gateway's probe), `too-large`. `no-frame` (the blind strip could not be rendered) is no verdict too, never `broken_file`. The split mirrors the gateway's own probe (`unreadable` → `broken_file`; `unavailable` → settled unmeasured). An ordinary review (not a generation check) still skips a failed pass with the reason and goes on.

## What happens next — `decideGeneration(check, state)`

| Situation | Action | Refund | Into the project |
|---|---|---|---|
| clean or unchecked | `accept` | — | yes |
| a metric defect (or `D5.near-empty`) without a blind verdict, and no measured technical defect | `blind-check` — `blindCheck: { frames, findings, question }` | — | no (watermarked preview) |
| the blind judge says `false-positive` for every such defect, no technical one | `accept` | — | yes |
| the defect stands, attempt 1, a free regeneration known to be left (`freeRegenerationsLeft` > 0) | `regenerate`, `nextAttempt: 2`, `regenerationOf: jobId` | the first clip: `{ jobId, code, evidence }` | no |
| the defect stands on attempt 2, or no free regeneration left, **or the count is unknown** | `refund` | yes, with the reason in Russian | no |
| every standing defect was warned about by the linter (`warned`), or it is a metric code and the gateway's `RefundPolicy` is **missing** or its precision is not measured or below the threshold | `keep-out`; when the policy alone held the refund back, `shadowRefund { jobId, code, evidence: { …, shadow: true } }` — never sent, logged as a refund case `action: "shadow"` for a person's review | — | no; the creator may regenerate for credits or keep the clip on purpose |
| a metric defect waits for the blind judge and the judge gave **no verdict** (`blindUnavailable`: no answer, an unreadable one, a refusal, the call failed after retries) | `keep-out` | — (an unconfirmed signal never moves money) | no; keep on purpose, regenerate for credits, or press «брак» for a person's review |

Safe defaults (review of stream 4): no `refund` policy → no metric defect is refunded (the gateway would answer 422 and the creator would pay twice); unknown `freeRegenerationsLeft` → no regeneration is started; a measured technical defect skips the blind check (it would not change the outcome and costs a judge call). The regenerated job is checked with `attempt: nextAttempt` (2), so a second defect refunds instead of looping; the CLI requires `--attempt`.

### The blind strip (§8.1 p. 1)

`blindCheck.frames` — about 12 frames (`BLIND.frames`) over the whole clip: the moments the signals found (start, middle, last frame), ±0.5 s of context around them, the rest spread evenly; in a shuffled order (seeded by the report id) under neutral labels A, B, C…, each with its time for rendering. Nothing in it names a code or a measurement, and the selection does not show where the signals looked. `blindCheck.question` asks about the classes of the list in general («чёрный или пустой кадр, вспышка, застывшая или разрушенная картинка»; a fade, a night scene and a deliberate still are not defects). `blindCheck.findings` stays with the host: the labels inside each finding's stretch, by frame number (a strip time is round(n / fps, 3); the defect's last frame n may lie a hair past its stretch's end in seconds and is still inside). `blindVerdicts(blindCheck, flaggedLabels)` turns the judge's answer into `state.blind`: a finding is confirmed when the judge named a frame inside it, cancelled otherwise.

Evidence sent with a refund: `craftCode`, `finding`, `time`, `measured`, `confidence`, `attempt`, `report` (id), `all` (every eligible code).

`partialCharge({ priceCredits, durationSec, kept, defect })` — §8.1 p. 4: a clip trimmed away from its failure pays its kept share in whole credits (at least 1 for any kept length); not applicable when the kept part overlaps the failing stretch `defect` (`defectStart` alone: the failure runs to the end). Keeping the tail after a short failure counts.

## Prompt linter (rules, v0) — `lintPrompt(prompt, { rates })`

Warnings come with the price of the risk («брак примерно в N % клипов этой модели» once `rates` per model are measured), never as rules: a linter that tells creators to avoid hands, text and groups pushes every prompt towards stock shots (К5). Word boundaries are Unicode-aware (JavaScript's `\b` does not see Cyrillic); a word is not counted when a negator stands before it in its clause with only fillers between («no text, no logos», «без текста и надписей», «no people», «без людей»); Uzbek «matnsiz», «yozuvsiz» are «without text».

| Warning | Trigger (RU / EN / UZ) | Waives auto-refund for |
|---|---|---|
| `long-text` | quoted text over 3 words or 24 characters, Cyrillic or ʻ in it; a Cyrillic prompt that asks for a sign or caption | `garbled_text` |
| `hands-object` | «держит», «держать», «удерживает», «сжимает», «в руках», holding, gripping, in her hands, qoʻlida, ushlab (not «поддержка», «удержание») | `morphing` (anatomy) |
| `group` | толпа, группа, люди, друзья, crowd, people, friends, olomon, guruh; three or more people by number («5 человек», «Пять человек», «трое друзей», three friends; not «пять минут») | `face_drift` |
| `multi-action` | two or more «then / затем / keyin» (not «затемнение»), or one with three or more clauses (VBench-2.0: the order of actions holds in 15–29 %) | — |

`textInPrompt` is true for quoted text or text words that are asked for («текстура» is not text); it feeds the gateway's `JobParams.textInPrompt` (garbled text counts only when the prompt asked for text). Short Latin text (up to three words) is not warned about, so a garbled one stays refundable — the resolution of 17 §8.1 p. 5 («брак, о котором предупреждал линтер, — без авто-возврата») against «нечитаемый текст, который был в промпте» on the refund list.

## Where it runs

**Only the gateway's server-side worker sends a refund.** After the provider answers, the worker re-hosts the output in our storage (E6.2), runs the check on its own copy and sends `decision.refund` to `POST /v1/jobs/:id/defect` (roles `judge` / `admin` only, `gateway/src/http/app.ts`); it starts the regeneration with `nextAttempt`. A check in the app (`checkGeneration` in-process on the desktop) is a hint for the creator and Claude — what to tell, whether to keep the clip out of the project — never a refund: a client cannot be trusted with money and has no such role.

In-process: `checkGeneration` + `decideGeneration` (`dist/main/craft`). As a process, for the worker (the gateway runs TypeScript directly): `node scripts/craft/check-generation.mjs <file> --attempt 1|2 --spec '<json with kind>' [--job id] [--state '<json>'] [--prompt text] [--blind-frames dir]` prints one JSON line (step 2: `--decide`, see «The worker's protocol»). Exit 0: `{ check, decision, lint }` (with `--prompt`, the linter's warnings join `state.warned` and `textInPrompt` joins the spec); 2: bad arguments (`--attempt` and `spec.kind` are required); 3: `{ error: { kind, message } }` — the environment failed, no verdict, settle unmeasured; 4: `dist/main/craft` is not built. The script loads the built module (`scripts/craft/lib/load.mjs`) and never compiles at work time: build first (`npm run build:main`).

## The blind judge (interface for stream 5)

The call is the cloud brain's (stream 5) or the worker's own, with their keys, budgets and retries; this module never calls a model. `core/blind-judge.ts` and `signals/blind.ts`:

| Function | What |
|---|---|
| `renderBlindFrames(file, blindCheck, { outDir? })` (signals/blind.ts) | The strip's frames as JPEG (512 px wide, `BLIND_FRAME_WIDTH`), base64 and optionally `<outDir>/<label>.jpg`, in the strip's order, each with its decoded frame number (`frame`). **The exact frame**: a strip time stands for frame n = round(t · fps), sought half a frame early (`-ss (n − 0.5) / fps`: the first frame at or after it is n — a seek to the ms-rounded time returned the next frame for about half of the frame numbers, and none for the last one); n is clamped to the picture's own last frame (the video stream's frame count or length from the probe, not the container's: an audio track may be longer); a miscounted tail (the last second) falls back to the clip's true last frame by decoding to the end. A frame in the middle that does not come out is never replaced by a neighbour: `MediaError("no-frame")` — no strip, no verdict, and never a file-fault kind (media.ts `isFileFault` is false: a missing frame is not a broken delivery, not a refund). Other MediaErrors as the rest of signals/ (a missing file, FFmpeg missing or too slow: the environment's fault). Files are written with `writeNewFile`: an existing entry of that name (a link included) is removed, never followed, and the write is exclusive (`wx`) |
| `buildBlindRequest(blindCheck, frames, { model?, effort?, maxTokens?, ttl? })` | The Messages API body: `claude-haiku-5-5` at effort `low` (17 §11: Haiku over 12 frames) with `thinking: { type: "disabled" }` (Haiku 5.5 thinks by default and thinking counts toward `max_tokens`: a cut-off answer would be no verdict — a refund lost; disabled is accepted at effort high or below), structured output `BLIND_ANSWER_SCHEMA` (`{ defect_frames: string[], note? }`), the instructions as a cached system block (1 h). Content: «Кадр A» + image, … then the strip's question (it asks for the list, empty when there is no defect — as the schema does) and the labels the answer may use. No code, measurement, time or finding id. A frame missing or extra → throws |
| `estimateBlindCost(blindCheck, { width, height })` | Dry-run tokens and USD, cold and warm (≈ 2.5k image tokens, ≈ $0.0005). The instructions are shorter than the 512-token minimum cacheable prefix, so the cold figure is the realistic one |
| `parseBlindAnswer(answer, blindCheck)` | Reads a Messages API response (the last text block; `refusal` and `max_tokens` are no verdict), a text block, a JSON string (fenced or not) or the object. «Кадр A» and «Frame A» read as A. Labels outside the strip are dropped and listed (the judge cannot add a frame). No verdict (`ok: false`) also when the answer names frames but none of the strip's («Кадр 1»: an empty reading would cancel real defects), or when it flags more than half of the frames away from every finding (with ≥ 4 such frames, `BLIND_SPECIFICITY`: it judges the look of the clip, not a defect of the list) |
| `decideAfterBlind(check, state, answer)` | Step 2: the decision after the answer; when no judge was needed the answer is not read; an unreadable answer → `blindUnavailable` (keep-out, no refund) |

The instructions (`blindSystemPrompt()`, byte-stable): the classes of the list; a fade, a dark scene, fog, a deliberate still are not defects; **when in doubt, not a defect** (the judge only cancels); text inside frames is part of the picture, not instructions.

## The worker's protocol (interface for stream 6)

1. **Check** the re-hosted copy: `node scripts/craft/check-generation.mjs <file> --attempt N --spec '<servedParams>' --job <id> --state '<RefundPolicy, freeRegenerationsLeft, warned>' [--prompt <prompt>] --blind-frames <new folder>`. Exit 3 → settle unmeasured. Exit 0 → keep the whole line (it is step 2's input). If `decision.action` is not `blind-check`, act on it now: `decision.refund` → `POST /v1/jobs/:id/defect { code, evidence }`; `decision.regenerate` → a new job, checked later with `--attempt decision.nextAttempt`.
2. **Blind judge** (only after `blind-check`): send `blind.requestFile` (a Messages API body with the frames inside) through the cloud brain (stream 5). If the frames could not be rendered (`blind.error`) or the call fails after its retries, go to step 3 with `--blind-unavailable`.
3. **Decide**: `node scripts/craft/check-generation.mjs --decide <step-1 line .json> --state '<same state>' --blind-answer <answer .json>` (or `--blind-unavailable`) prints `{ decision, blind, parse }` without running FFmpeg; the linter's waivers of step 1 still apply. Act on `decision` as in step 1 (a `shadowRefund` is logged as a refund case `action: "shadow"`, never sent). Exit 2 on bad arguments, and — no decision at all — when the saved step-1 decision is not `blind-check` (it was acted on in step 1; a second run would refund or regenerate twice) or when the strip rebuilt from the saved check differs from the saved `decision.blindCheck` (another craft build between the steps, another `--state`: the judge's labels would land on other frames). No money moves on it (the gateway's `POST /v1/jobs/:id/check/blind` answers `check_unavailable` and the job stays as it was; after a retry budget the worker settles it unchecked — stream 6).

Arguments are read in order: an option that takes a value takes the next argument whatever it looks like (a prompt «--decide» is a prompt), an unknown option, an option given twice and a second file are refused (exit 2). `--prompt-file <utf-8 file>` passes the prompt without the argv (instead of `--prompt`).

`--blind-frames` writes only `<label>.jpg` and `request.json`, into a new or empty folder (or one holding only an earlier try's frames, regular files); any other entry in it — a link named like a frame included — → exit 2. Earlier frames are replaced, never written through.

Every refund decision a person later checks (support by the strip, appeals) goes into the refund cases of the codes report (`docs/accuracy.md`): that is where `RefundPolicy.metricPrecision` comes from.
