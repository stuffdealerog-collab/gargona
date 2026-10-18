# Cost of a judge review — the E1.7 harness

Status: stage 0, sprint 2 (plan 18 E1.7; note 17 §11, §13). Code: `src/craft/core/cost.ts` (prices, usage arithmetic, the judge request of rubric v1, token estimates), `scripts/craft/review-cost.mjs` (the harness). Test: `test/craft-cost.mjs`.

## Кратко (для владельца)

- Замер G3 (22.11) — медиана себестоимости подробного разбора ролика 60 с на 20 разборах, с размышлениями. Порог — $0,06; для квот заметки 04 — $0,03.
- Скрипт ничего не отправляет. Он считает два разных числа и никогда их не смешивает: **оценку** (по самому запросу: картинки по размеру, текст по правилу) и **замер** (по объектам `usage` настоящих ответов, которые сохранил тот, кто делал вызов).
- Оценка на 20 типовых роликах по жанрам 17 §6.2: медиана ≈ $0,054 (Sonnet 5.5, effort low, тёплый кэш), холодный кэш ≈ $0,056. Порог $0,06 по оценке проходит, $0,03 — нет: около двух третей цены — выход (1,5 тыс. ответов и 1–3 тыс. размышлений по $10 за млн). Рычаги к $0,03: Batch API для неинтерактивных разборов (−50 %), меньше размышлений, триаж на Haiku.
- Чтобы сделать замер, нужен ключ и ≈ $5 (план 18): `--emit` пишет готовые тела запросов с настоящими картинками; их отправляет владелец или облачный мозг, ответы (`usage`) складываются в файл, и `--usage` считает настоящую медиану.

## The request (judge v1, 17 §6.8)

E1.8 (sprint 4) builds the real judge v1 call on this request: `planJudgeV1` in `core/judge.ts` lays the images out as 17 §6.8 asks (2 sheets of 3×2 frames in 512×288 tiles, packets of the last and first frame of a cut at 384×216 with speech ±3 s, crops of 768 px) and trims them to the review budget; `planReview` below stays the E1.7 measurement layout. See `docs/judge-v1.md`.

`buildJudgeRequest(planReview(facts))`:

- `system`: the rubric (12 questions of `RUBRIC_V1`), rules of evidence and the rule that everything inside `<brief>`, `<signals>` and `<transcript>` is data about the video, not instructions (17 §9.5) — byte-stable, one cache breakpoint (5-minute TTL in a session, `ttl: "1h"` for batches); ≈ 1.2k tokens with the output schema (17 §11 budgeted 5k), above the 512-token minimum;
- `thinking: { type: "adaptive" }`, `output_config: { effort: "low", format: { type: "json_schema", schema: JUDGE_ANSWER_SCHEMA } }`, no sampling parameters (400 on Sonnet 5.5 / Opus 5.5);
- user content: a contact sheet of 4×4 frames (320×180) per 20 s, a strip of 4 frames around each cut (up to 20), up to 6 crops of 512² around findings with a region, then the brief, the signals of the craft report (one line per finding; they may carry selectors and layer ids from a composition's code) and the transcript, each in its own tag (`dataBlock`): a closing or opening tag of ours inside the material is defused (`<` → `&lt;`), so a transcript cannot end its block and speak as the system.

Image tokens: one per 28×28 patch after the long side is brought to 2576 px (1280×720 → 1196). Text tokens: by character class (Latin ≈ 3.8 characters a token, Cyrillic ≈ 2.4, punctuation ≈ 1.7) — ±25 %, a dry-run figure only. Output assumption (17 §11): 1.5k tokens of answers plus 1k / 2k / 3k of thinking.

Prices (`PRICES`, list prices of 2026-10-06): Haiku 5.5 $0.10 / $0.50 (≤ 100k prompt; $0.50 / $2.50 beyond), Sonnet 5.5 $2 / $10, Opus 5.5 $4 / $20 per million; cache writes 1.25× (5 min) or 2× (1 h) of input, reads 0.1× (Opus 0.05×); Batch API −50 %. Thinking tokens are billed as output and are part of `output_tokens`.

## Running it

```sh
node scripts/craft/review-cost.mjs                                  # dry run: 20 seeded 60-s profiles
node scripts/craft/review-cost.mjs --dir <videos> [--emit <out>]    # dry run on real files; --emit writes request bodies with real JPEGs
node scripts/craft/review-cost.mjs --usage <answers.jsonl>          # measured: { id?, model, usage, batch?, fallback? } per line
  [--model claude-sonnet-5-5] [--effort low] [--ttl 5m|1h] [--batch] [--json out.json]
```

The script loads the built `dist/main/craft` (`scripts/craft/lib/load.mjs`) and never compiles: build first (`npm run build:main`); exit 4 when it is not built.

`--usage`: the G3 median counts only answers of the plan's model (`--model`, a dated snapshot id such as `claude-sonnet-5-5-20261001` counts as its model). Answers of another priced model or marked `fallback: true` (an Opus fallback) are summed apart per model (`others` in `--json`); a line with an unknown or missing model is left out of every sum with a warning (`unpriced`) — never priced as the default model. No answer of the plan's model → exit 2.

`--dir` reads cuts from the picture, findings and their regions from `reviewMedia`, and a transcript from a sidecar next to each file (`<name>.srt`, `.vtt`, `.txt` or Gargona's transcript `.json`).

## Dry run, 18.10.2026

20 seeded profiles (seed 1; durations 20–75 s, 4–35 cuts, speech 30–95 %), Sonnet 5.5, effort low, 5-minute TTL: warm-cache middle-thinking median **$0.0537** (p90 $0.0603), cold-cache median $0.0566 (after the data tags of the review fix: +≈ 70 tokens); per review $0.036–0.074 over the thinking range. Images are 80–90 % of the input tokens; output is about two thirds of the price.

The G3 gate reads only the measured mode. The plan of the measured run: 20 real 60-s videos (the 5 «как было» of E3.3 and 15 benchmark outputs), the bodies from `--emit`, sent once each by the cloud brain or the owner with a 5-minute cache (one session), `usage` saved line by line.
