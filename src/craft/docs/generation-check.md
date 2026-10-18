# gargona.gen-check/1 — the check of a delivered generation

Status: stage 0, sprint 2 (plan 18 E1.3; note 17 §8.1, §12.4), with the fixes of the stream-4 review. Code: `src/craft/core/generation.ts` (pure: rules, gateway mapping, blind strip, linter, partial charge), `src/craft/signals/generation.ts` (`checkGeneration`, FFmpeg), `scripts/craft/check-generation.mjs` (the same as a process for the gateway's worker). Test: `test/craft-generation.mjs`.

## Кратко (для владельца)

- Каждый клип, который вернул поставщик, проверяется до того, как попадёт в проект: длительность, размер и формат против заказа (D4), «пустой кадр» от фильтра поставщика (D5), чёрные и застывшие кадры и вспышки (D1–D3). Всё — сигналы FFmpeg, бесплатно, без сети.
- Результат — документ `gargona.gen-check/1` с кодами брака **шлюза** (`black_frames`, `wrong_duration`, `empty_output`…). Шлюзу не нужно знать судью: он получает тот же вызов `POST /v1/jobs/:id/defect { code, evidence }`, что уже умеет.
- Деньги двигает **только серверный воркер шлюза**: он сам скачивает результат к себе, сам проверяет свою копию и сам шлёт возврат (`/defect` принимает только роли judge и admin). Проверка в приложении — подсказка автору и Claude, не возврат.
- Что дальше, решает `decideGeneration` по правилам 17 §8.1: технический брак — сразу возврат и одна бесплатная перегенерация (если известно, что она есть в месячном лимите); брак по метрике — сначала судья смотрит кадры вслепую и может только отменить ложное срабатывание; вторая генерация с браком — возврат без третьей; о чём предупреждал линтер промпта — без авто-возврата; бракованный клип в проект не попадает, превью — с водяным знаком.
- Сбой окружения (нет файла, пустой или заблокированный файл, нет FFmpeg, завис) — **не брак**: вердикта нет, задача закрывается без замера. Брак файла (`broken_file`) — только когда FFprobe реально прочитал существующий непустой файл и не нашёл в нём потоков, или прочитал заголовок, а декодер не смог данные.
- Подмена лица, пропажа конечности и нечитаемый текст из промпта в списке §8.1 есть, но в этапе 0 не меряются: они перечислены как `notChecked` и автоматически не возвращаются.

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

`checkGeneration` throws `MediaError` and gives no verdict when the failure is not the file's: `missing` (no such file), `not-file`, `empty` (0 bytes: a download that did not happen; the gateway judges an empty provider output itself), `access` (cannot be read, locked), `tool` (FFmpeg or FFprobe not found, not allowed to run, killed, no decoder or filter for this input), `timeout` (FFprobe over 30 s, as the gateway's probe), `too-large`. The split mirrors the gateway's own probe (`unreadable` → `broken_file`; `unavailable` → settled unmeasured). An ordinary review (not a generation check) still skips a failed pass with the reason and goes on.

## What happens next — `decideGeneration(check, state)`

| Situation | Action | Refund | Into the project |
|---|---|---|---|
| clean or unchecked | `accept` | — | yes |
| a metric defect (or `D5.near-empty`) without a blind verdict, and no measured technical defect | `blind-check` — `blindCheck: { frames, findings, question }` | — | no (watermarked preview) |
| the blind judge says `false-positive` for every such defect, no technical one | `accept` | — | yes |
| the defect stands, attempt 1, a free regeneration known to be left (`freeRegenerationsLeft` > 0) | `regenerate`, `nextAttempt: 2`, `regenerationOf: jobId` | the first clip: `{ jobId, code, evidence }` | no |
| the defect stands on attempt 2, or no free regeneration left, **or the count is unknown** | `refund` | yes, with the reason in Russian | no |
| every standing defect was warned about by the linter (`warned`), or it is a metric code and the gateway's `RefundPolicy` is **missing** or its precision is below the threshold | `keep-out` | — | no; the creator may regenerate for credits or keep the clip on purpose |

Safe defaults (review of stream 4): no `refund` policy → no metric defect is refunded (the gateway would answer 422 and the creator would pay twice); unknown `freeRegenerationsLeft` → no regeneration is started; a measured technical defect skips the blind check (it would not change the outcome and costs a judge call). The regenerated job is checked with `attempt: nextAttempt` (2), so a second defect refunds instead of looping; the CLI requires `--attempt`.

### The blind strip (§8.1 p. 1)

`blindCheck.frames` — about 12 frames (`BLIND.frames`) over the whole clip: the moments the signals found (start, middle, last frame), ±0.5 s of context around them, the rest spread evenly; in a shuffled order (seeded by the report id) under neutral labels A, B, C…, each with its time for rendering. Nothing in it names a code or a measurement, and the selection does not show where the signals looked. `blindCheck.question` asks about the classes of the list in general («чёрный или пустой кадр, вспышка, застывшая или разрушенная картинка»; a fade, a night scene and a deliberate still are not defects). `blindCheck.findings` stays with the host: the labels inside each finding's stretch. `blindVerdicts(blindCheck, flaggedLabels)` turns the judge's answer into `state.blind`: a finding is confirmed when the judge named a frame inside it, cancelled otherwise.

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

In-process: `checkGeneration` + `decideGeneration` (`dist/main/craft`). As a process, for the worker (the gateway runs TypeScript directly): `node scripts/craft/check-generation.mjs <file> --attempt 1|2 --spec '<json with kind>' [--job id] [--state '<json>'] [--prompt text]` prints one JSON line. Exit 0: `{ check, decision, lint }` (with `--prompt`, the linter's warnings join `state.warned` and `textInPrompt` joins the spec); 2: bad arguments (`--attempt` and `spec.kind` are required); 3: `{ error: { kind, message } }` — the environment failed, no verdict, settle unmeasured; 4: `dist/main/craft` is not built. The script loads the built module (`scripts/craft/lib/load.mjs`) and never compiles at work time: build first (`npm run build:main`).

The blind judge (a Claude call on the frames, 17 §8.1 p. 1) is not part of stage 0 code: until it exists the host passes `blind` from a person or leaves those defects at `blind-check`.
