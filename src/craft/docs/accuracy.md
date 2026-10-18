# Accuracy of the defect signals and the codes report for G4

Status: stage 0, sprint 3 (plan 18 E1.4 «точность по разметке 40 пар», E1.5; note 17 §10.3, §13; stream 4 row of the sprint-3 plan: «каждый из 5 кодов ≥ 85 % (≥ 60 пар на код); авто-возврат ≥ 85 % на ≥ 100 случаях»). Code: `src/craft/core/accuracy.ts` (pure), `scripts/craft/accuracy-report.mjs` (CLI). Test: `test/craft-accuracy.mjs`.

## Кратко (для владельца)

- Пять кодов брака этапа 0: **М8** текст за краем, **Н1** субтитры на лице или под интерфейсом, **З6** клиппинг и true peak, **Н3** ʻ и смесь алфавитов, **D1+D2** чёрные и застывшие кадры генерации.
- Код проходит, когда (1) на **отложенном** расширенном наборе минимальных пар (≥ 60 пар, зерно ≥ 4 — на зерне 0 подбирались пороги, зёрна 1–3 потрачены в спринтах 1–3) точность ≥ 85 % и (2) на разметке 40 пар **люди не опровергают судью**: на парах, где большинство видит внесённый брак, верхняя граница интервала Уилсона не ниже 85 %. На коде 4–15 пар, и один спорный ответ одного разметчика не должен валить код; явное расхождение (например, 3 из 10) валит. Пока ответов монтажёров нет, вердикт кода — «ждёт разметки», а не «проходит».
- Разметка показывает ещё и то, **видят ли люди внесённый брак**: пара, где большинство не видит дефекта (или видит его в контрольной паре), попадает в список «на проверку пары» и в ворота людей не идёт — судью не наказывают за объективный брак, который на глаз и на слух не заметен (true peak, ʻ вместо ').
- **Авто-возврат**: ≥ 100 случаев, проверенных человеком по полосе кадров; точность ≥ 85 % и нижняя граница интервала Уилсона ≥ 78 %; **и хотя бы один код по метрике** (чёрные или застывшие кадры) подтверждён случаями — одни технические коды ворота не проходят.
- Пока код по метрике выключен, подтверждённый судьёй брак записывается **теневым случаем** (`action: "shadow"`): денег не двигает, но человек его проверяет — так у чёрных и застывших кадров появляется измеренная точность.
- Отчёт сразу даёт `RefundPolicy` для шлюза: коду по метрике число ставится по проверенным случаям (≥ 30 на код, нижняя граница ≥ 78 %); до этого чёрные и застывшие кадры может включить отложенный набор пар D1/D2 — только когда код D1+D2 прошёл G4 (пары и люди). Каждый такой возврат всё равно подтверждает слепой судья.
- Всё — сухой подсчёт по файлам: без сети, без вызова модели, без денег.

## Commands (owner, week 6)

```
node test/craft-pairs.mjs --extended 60 --seed 4 --json run-ext.json     # held-out pairs (OS temp, family by family, deleted after)
node test/craft-pairs.mjs --json run.json                                 # the curated pairs the labelling bundle is built from
node scripts/craft/accuracy-report.mjs --out <folder> --pairs run-ext.json \
  --key <bundle>/key.json --labels labels-*.json --detector run.json \
  [--refunds cases.jsonl] [--created 2026-11-29T00:00:00Z]
```

Writes `accuracy.json` / `accuracy.md` (with `--key`) and `codes-report.json` / `codes-report.md` into `<folder>` (only these names). Without `--labels` the accuracy report says «разметка не получена» and judges against the pair key only. Bad label files and refund lines are left out with a warning on stderr.

## The labelled pairs — `scoreLabelled(key, labels, detector)` → `gargona.craft-accuracy/1`

Inputs: the bundle key (`gargona.craft-label-key/1`, `scripts/craft/labelling/make-bundle.mjs`), the labellers' files (`gargona.craft-labels/1`; files of another bundle are left out), the judge's answers (`detectorAnswers(key, run)` — the same rule as `agreement.mjs`: the side whose report carries the pair's code as a counted finding; both or neither → «same»).

- **People's answer** (`majority`): a strict majority of the sure answers, at least 2; a split or all «не могу сказать» → none (the item does not count against people).
- Per group of codes (the five first, other codes «справочно»): `vsKey` (judge vs the pair's truth), `vsHumans` (judge vs the people on every item with a majority, for information), `vsAgreed` (the judge on the items where the people's majority agrees with the truth — the gate), `humansVsKey` (do people see the defect), `confusion` (on the people's answer when there are labels; a defect named on the wrong side is a miss and a false alarm), `pass` — false only when the Wilson upper bound of `vsAgreed` is under 85 % (on 4–15 pairs a point estimate would fail a code on one labeller's split), null without labels or agreed items. Items people cannot see (`disputed`) stay out of the gate and are listed for the owner.
- `disagreements` (judge ≠ people: item, pair, code, everyone's answer, comments), `disputed` (people ≠ truth: the pair needs a look), `status`: `labels-pending` | `partial` | `complete` (owner + two editors, every item).
- On 40 pairs a code has 4–15 pairs: this is the people's check of the signals; the «≥ 60 pairs per code» count comes from the extended set.

## Refund decisions — `scoreRefunds(cases)`

One JSON object a line: `{ "jobId", "gateway": "black_frames", "craftCode"?, "action"?: "refund" | "regenerate" | "shadow", "human": "defect" | "not-defect" | "unsure", "model"?, "at"?, "reviewer"? }` — a person's verdict on the strip of a decision the worker made (support, E22.8; appeals of 17 §8.10 too). `shadow` — a keep-out where only the RefundPolicy held the refund back (`GenDecision.shadowRefund`, `docs/generation-check.md`): never sent, checked all the same, so a metric code is measured while its refunds are off. The last line for a job wins (a second look replaces the first); «unsure» is left out of precision. Output: `precision` with Wilson interval (refunds made and shadow ones), `shadow` (decided shadow cases), `byGateway`, `pass` (null under 100 decided cases), `metric` (per metric code: `decided` = ≥ 30 decided cases, `enabled` = the set passes and the code's precision is at the threshold with a lower bound ≥ 78 %), `policy` = the gateway's `RefundPolicy { threshold: 0.85, metricPrecision }` from the cases alone.

## The RefundPolicy — `refundPolicy({ refunds, pairs, d1d2 })`

What the gateway loads (`gateway/src/jobs/service.ts`: «measured precision per metric code on the labelled set»), per metric code with its source in `codes`:

| Source | When |
|---|---|
| `cases` | the code has ≥ 30 decided cases: the cases settle it (enabled or not), whatever the pairs say — live evidence beats synthetic |
| `pairs` | black frames (D1) and frozen frames (D2) only, before they have 30 cases: the held-out minimal-pair run, only when the D1+D2 code passes G4 (≥ 60 held-out pairs at ≥ 85 % **and** people agree), with the code's precision tp / (tp + fp) at the threshold and a Wilson lower bound ≥ 78 % on ≥ 30 flagged sides |
| — | otherwise: no number, no auto-refund (the gateway's safe default) |

Every refund of a metric code still needs the blind judge's confirmation (`decideGeneration`).

## The codes report — `codesReport({ pairs, accuracy, refunds })` → `gargona.craft-codes-report/1`

Per stage-0 code: `pairs` (summed over the group's codes: n, controls, tp/fn/tn/fp, accuracy over side decisions with a Wilson interval, `enough` = ≥ 60 pairs on a held-out seed), `labels` (from the accuracy report), `verdict`:

| Verdict | When |
|---|---|
| `fail` | under 85 % on the pairs, or people clearly disagree with the judge (Wilson upper bound of `vsAgreed` under 85 %) |
| `insufficient` | under 60 pairs, or a seed that is not held out (0–3, `NOT_HELD_OUT`; or the curated set) |
| `pending-labels` | passes on held-out pairs; labels not in yet |
| `pass` | both |
| `no-data` | no rows, or the signal is not implemented |

`verdict.codes`: `pass` (all five), `fail` (any), `pending`; `verdict.refunds`: `pass` (≥ 100 decided cases pass **and** at least one metric code is enabled by people-checked cases — technical cases alone never pass), `fail` (the cases fail, or every metric code with ≥ 30 cases fails), `pending`; `policy` — the RefundPolicy above, printed in the Markdown with each code's source and reason; `verdict.summary` — one Russian paragraph for the G4 meeting, naming the enabled metric codes. `test/craft-pairs.mjs --json` writes `seed`, `extended`, `families`, `only` beside its table for this.

Caveat printed in every report: minimal pairs are synthetic — their accuracy is not the accuracy on live footage (the negative set of 17 §13 is stage 1).
