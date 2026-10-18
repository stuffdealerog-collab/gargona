# Прогоны бенчмарка — памятка владельца (одна страница)

Прогоны идут **только на вашей подписке и только после вашего `approval.json`** (Почта п. 34). Агенты Claude не
запускают и `approval.json` не пишут. Подробно: протокол — [README.md](README.md), скрипты — [bench/README.md](../../bench/README.md).
Срок: G4 — 29.11; без чисел G4 читается как «хуже» (13 №362). `<данные>` = `C:\runs`, `<пакет>` = папка исходников.

## 0. Сухой прогон (агент, ≈ 1 мин, бесплатно)

`node bench/bench.mjs dry-run --out C:\runs-dry\g4-synthetic.md` — вся цепочка (серия → проверка → папки → журналы →
пары → ослепление → листы → счёт → Vendi → отчёт) на выдуманных данных во временной папке. Отчёт помечен
**SYNTHETIC — NOT G4**: так выглядит отчёт, но чисел о Gargona в нём нет. `C:\runs` он не трогает.

## 1. Один раз (≈ 1 ч)

1. `setx GARGONA_BENCH_DATA C:\runs` (новое окно терминала). Навыки — копиями в `C:\runs\claude\template\skills`.
2. `bench/allowlist.json`: навыки, плагины, модель, effort, версия Claude Code (может заполнить агент), затем вы ставите `"frozen": true`.
3. `node bench/bench.mjs profiles prepare`, затем в каждом профиле A, B (и C для «как было») — `claude` с этим
   `CLAUDE_CONFIG_DIR`, `/login`, плагины через `/plugin` (≈ 20 мин). Проверка: `node bench/bench.mjs profiles verify --env A` (B, C).
4. До серии и после — `node bench/bench.mjs snapshot --out C:\runs\snap-before.json <ваши файлы>` (README §3 п. 1).

## 2. Серия: пилот, потом основная

```
node bench/bench.mjs series init --kind pilot --name pilot
node bench/bench.mjs series sources-template --name pilot --out <пакет>\sources.json    # basis и consent заполняете вы
node bench/bench.mjs series approval-template --name pilot                              # → C:\runs\series\pilot\approval.json
node bench/bench.mjs series check --name pilot --sources <пакет>                        # все строки ok
```

`approval.json` — **пишете только вы** (≈ 2 мин); число прогонов с запасом на повторы:

```json
{ "schema": "gargona.bench-approval/1", "series": "pilot", "runs": 22, "approvedBy": "Javohir", "approvedAt": "2026-11-20", "decisions": {}, "note": "" }
```

Основная серия — `series init --kind main --name main --pilot pilot` (пилот идёт в зачёт, если ничего не менялось),
свой `approval.json` (60 прогонов или 40 с пилотом).

## 3. День прогонов (≈ 1 ч на прогон)

1. Агент: `node bench/bench.mjs series plan --name pilot --sources <пакет> --day 1` — папки прогонов дня в нужном
   порядке (обе среды брифа в один день по Ташкенту; нечётные — сначала A, чётные — сначала B; до 6 в день).
2. Вы, для каждой папки по очереди: `launch.cmd` → бриф из `prompt.txt` дословно → только реплики из списка
   (`reply-continue` «Продолжай.», `reply-decide` «Решай сам…» — не больше 3; `reply-yes`, `reply-no`) → лимит
   **60 минут** → в `run.json`: время, вывод `/mcp`, реплики и `outcome` (`delivered`, `no-deliverable`, `annulled`,
   `infra-failure`). Пилот — 20 прогонов (≈ 20 ч, 4 дня), основная серия — 60 (≈ 60 ч, 10 дней).
3. Агент: `measure --run <папка>` для каждого сданного, `series status --name pilot` — флаги протокола.
   Сбой инфраструктуры — один повтор: `series plan … --repeat s07`. Второй сбой — решаете вы: в `approval.json`
   `"decisions": { "s07": "repeat" }` (или `"repeat:2"`, `"lost"`).

## 4. Слепая оценка и отчёт

```
node bench/bench.mjs series pairs --name main
node bench/bench.mjs blind --pairs C:\runs\series\main\pairs.json --raters R1,R2,R3 --seed <секрет> --out D:\blind\raters --key-dir D:\blind\key
node bench/bench.mjs score --key D:\blind\key\key-main.json --sheets D:\blind\raters\sheets --owner R1 --out score.json
node bench/bench.mjs series vendi --name main
node bench/bench.mjs series report --name main --score score.json --vendi C:\runs\series\main\vendi.json --key D:\blind\key\key-main.json --md g4-report.md
```

Оценщикам — `videos\` и их `rate-R*.html` (≈ 10 мин на пару), ключ — никогда. Вердикт G4 — только у основной
серии из 30 брифов: не больше 6 проигрышей из 30 и Vendi не ниже. Разделы 12–13 отчёта дописывают люди.
