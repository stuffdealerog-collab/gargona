# Accuracy of the defect signals and the codes report for G4

Status: stage 0, sprint 3, extended in sprint 4 (dry run, readiness, the refund-policy calculator, the ≥ 30-case rule) (plan 18 E1.4 «точность по разметке 40 пар», E1.5; note 17 §10.3, §13; stream 4 row of the sprint-3 plan: «каждый из 5 кодов ≥ 85 % (≥ 60 пар на код); авто-возврат ≥ 85 % на ≥ 100 случаях»). Code: `src/craft/core/accuracy.ts` (pure), `scripts/craft/accuracy-report.mjs` and `scripts/craft/refund-policy.mjs` (CLI), fixtures `test/fixtures/craft/accuracy/` (synthetic). Test: `test/craft-accuracy.mjs`.

## Кратко (для владельца)

- Пять кодов брака этапа 0: **М8** текст за краем, **Н1** субтитры на лице или под интерфейсом, **З6** клиппинг и true peak, **Н3** ʻ и смесь алфавитов, **D1+D2** чёрные и застывшие кадры генерации.
- Код проходит, когда (1) на **отложенном** расширенном наборе минимальных пар (≥ 60 пар, зерно ≥ 4 — на зерне 0 подбирались пороги, зёрна 1–3 потрачены в спринтах 1–3) точность ≥ 85 % и (2) на разметке 40 пар **люди не опровергают судью**: на парах, где большинство видит внесённый брак, верхняя граница интервала Уилсона не ниже 85 %. На коде 4–15 пар, и один спорный ответ одного разметчика не должен валить код; явное расхождение (например, 3 из 10) валит. Пока ответов монтажёров нет, вердикт кода — «ждёт разметки», а не «проходит».
- Разметка показывает ещё и то, **видят ли люди внесённый брак**: пара, где большинство не видит дефекта (или видит его в контрольной паре), попадает в список «на проверку пары» и в ворота людей не идёт — судью не наказывают за объективный брак, который на глаз и на слух не заметен (true peak, ʻ вместо ').
- **Авто-возврат**: ≥ 100 случаев, проверенных человеком по полосе кадров; точность ≥ 85 % и нижняя граница интервала Уилсона ≥ 78 %; **и хотя бы один код по метрике** (чёрные или застывшие кадры) подтверждён случаями — одни технические коды ворота не проходят.
- Пока код по метрике выключен, подтверждённый судьёй брак записывается **теневым случаем** (`action: "shadow"`): денег не двигает, но человек его проверяет — так у чёрных и застывших кадров появляется измеренная точность.
- Отчёт сразу даёт `RefundPolicy` для шлюза и готовую строку `GATEWAY_REFUND_METRICS=…`: код по метрике входит в неё **только при ≥ 30 решённых случаях** (решение по G4, спринт 4), с точностью ≥ 85 % и нижней границей ≥ 78 %, и когда весь набор случаев проходит. Отложенные пары D1/D2 показаны рядом справочно и ничего не включают. Каждый такой возврат всё равно подтверждает слепой судья. Строку ставит только владелец; до этого возвраты по метрике — теневые.
- Отдельный калькулятор `scripts/craft/refund-policy.mjs` считает то же прямо по выгрузке шлюза `GET /admin/checks/cases`: точность по каждому коду (отправленные и теневые раздельно), «not enough cases» ниже 30 и рекомендуемую строку; с `--current` — что добавить, убрать, обновить.
- Пробный прогон `--dry-run` на синтетических фикстурах (`test/fixtures/craft/accuracy/`) проверяет всю цепочку до прихода настоящих файлов; всё, что построено на синтетике, помечено «СИНТЕТИКА» и для G4 не годится.
- Всё — сухой подсчёт по файлам: без сети, без вызова модели, без денег.

## Commands (owner, week 6)

```
node scripts/craft/accuracy-report.mjs --dry-run --out <folder>           # first: the whole chain on synthetic fixtures (marked СИНТЕТИКА)
node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4 --json run-ext.json     # held-out pairs (OS temp, family by family, deleted after) — seed 4 is single-use: only with the owner's «да»
node test/craft-pairs.mjs --json run.json                                 # the curated pairs the labelling bundle is built from
node scripts/craft/accuracy-report.mjs --out <folder> --pairs run-ext.json \
  --bundle <bundle folder> --detector run.json \
  [--refunds cases.jsonl] [--created 2026-11-29T00:00:00Z]
node scripts/craft/refund-policy.mjs --cases cases.jsonl [--current "<GATEWAY_REFUND_METRICS now>"] [--out <folder>]
```

Writes `accuracy.json` / `accuracy.md` (with a key) and `codes-report.json` / `codes-report.md` into `<folder>` (only these names). `--bundle <folder>` takes `key.json` and every `labels*.json` in the folder (put the files the labellers sent back there); or `--key <key.json> --labels …`, where a folder or a pattern (`labels-*.json`) is expanded by the script — PowerShell and cmd do not expand it. Without labels the accuracy report says «разметка не получена» and judges against the pair key only. Bad label files and refund lines are left out with a warning on stderr; a key that is not 40 pairs is warned about.

### Dry run and synthetic inputs

`--dry-run` fills every input not given from `test/fixtures/craft/accuracy/` (built by `make.mjs`, deterministic; `test/craft-accuracy.mjs` checks they are in sync): a 40-pair key chosen from the curated pairs the way `make-bundle.mjs` chooses them, three labellers (owner and two editors; a true peak nobody hears → disputed, a ʻ the judge misses → a disagreement, one editor wrong, one unsure), the judge's run on those pairs, an **invented** extended run (`seed: 90`, never the real seed 4) and 141 refund-case lines in the gateway's format. An input is synthetic when it is marked `synthetic: true` (runs, keys, case lines), its bundle id starts with «synthetic» (the labels' schema has no room for a flag) or its run's generator says «synthetic»/«fixture» (`syntheticReason`). Then every output is marked: `synthetic: { reasons }` in the JSON, «СИНТЕТИКА» in the Markdown title and a banner, the summary starts with «СИНТЕТИКА», the first printed line is `SYNTHETIC — …`, and the policy line is printed as «do not load». A real report has `synthetic: null`.

### Readiness

`codesReport().readiness` (and «Готовность данных к G4» in the Markdown, «ready for G4» printed): `pairs` — a held-out seed, `--extended` ≥ 60, a full run (no `--families` / `--only`), each of the five codes ≥ 60 pairs; `labels` — 40 pairs (`LABEL_SET_SIZE`), all five codes present, owner and two editors on every pair, the judge's answer on every pair; `refunds` — ≥ 100 decided cases. A real run on a held-out seed adds a note that the seed is spent now: add it to `NOT_HELD_OUT` before any threshold change; the next held-out run is seed + 1, again only with the owner's «да».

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

Binding rule (G4, sprint 4): **a code enters the refund policy only with ≥ 30 resolved cases.**

| Source | When |
|---|---|
| `cases` | the code has decided cases. With ≥ 30 they settle it (enabled when its precision is at the threshold, the Wilson lower bound ≥ 78 % and the whole set passes); with fewer: «not enough cases», off |
| `pairs` | black frames (D1) and frozen frames (D2) without any case, once the D1+D2 code passes G4: the held-out pairs' precision tp / (tp + fp) is shown **for information only** — never enabled (until sprint 3 the pairs could seed these two codes; the binding rule ended that: synthetic clips are not the live generations the refunds are paid on) |
| — | otherwise: no number, no auto-refund (the gateway's safe default) |

Every refund of a metric code still needs the blind judge's confirmation (`decideGeneration`). `codesReport().env` is the same policy as the line `GATEWAY_REFUND_METRICS=code=precision,…` (`refundMetricsEnv`; empty value = no metric refund).

## The refund-policy calculator — `refundPolicyFromCases(cases, { threshold?, current? })` → `gargona.craft-refund-policy/1`

CLI: `node scripts/craft/refund-policy.mjs --cases <cases.jsonl | -> [--threshold "$GATEWAY_REFUND_THRESHOLD"] [--current "<value>"] [--out <dir>] [--json] [--created ISO] [--dry-run]` (exit 0 with a result, 2 bad arguments, 4 not built; `--out` writes only `refund-policy.json` and `refund-policy.md`). Input: the gateway's `GET /admin/checks/cases` as it comes (`curl -s -H "Authorization: Bearer $TOKEN" https://<gateway>/admin/checks/cases > cases.jsonl`, or piped into `--cases -`). Both CLIs read files saved by Windows PowerShell 5 (`>` writes UTF-16LE) or with a UTF-8 BOM the same (`scripts/craft/lib/text.mjs`).

Per gateway code: `all` (decided cases, sent and shadow — the code's precision), `sent` (refund or regenerate), `shadow` (held back by the policy, never sent), `unsure`, and a `status`: `enabled` | `not-enough-cases` («not enough cases: n of 30 resolved») | `below-threshold` | `set-not-ready` (the code is ready, the set is under 100 decided cases or fails) | `technical` (refunded as it is, never in the line) | `not-metric`. Then `metricPrecision`, `env` (the recommended line, codes sorted, values as measured to 4 decimals) and, with `--current` (parsed by `parseRefundMetrics`, the gateway's `code=precision` format), `changes: { add, remove, update }`. The rule is `scoreRefunds`' own, so this line and `codesReport().env` on the same cases are identical (tested). `--threshold` is the gateway's `GATEWAY_REFUND_THRESHOLD` (0.85 beta, 0.90 at the paid launch); without it the calculator takes `GATEWAY_REFUND_THRESHOLD` from its own environment, else 0.85 (the gateway's default), and an empty value (the variable unset) counts as not given. The threshold used and where it came from are printed first (after the SYNTHETIC line of a dry run). The line must be computed at the gateway's threshold: a code between the two would be listed here and silently refused there. Synthetic case lines (`synthetic: true`) or `--dry-run` mark the result «СИНТЕТИКА, не загружать».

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
