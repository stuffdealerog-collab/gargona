# bench/ — инструменты бенчмарка (E3.3, E1.6)

Протокол — [`docs/bench/README.md`](../docs/bench/README.md), рубрика — `docs/bench/rubric.md`, журнал —
`docs/bench/logging.md`, Vendi Score — [`docs/bench/vendi.md`](../docs/bench/vendi.md).

Скрипты **ничего не запускают**: ни Claude, ни Gargona, ни браузер. Прогон тратит подписку владельца и
начинается только после его «да» с числом прогонов. Скрипты **никогда не читают и не копируют** `~/.claude`,
`~/.claude.json`, `~/.gargona`, папки Claude Desktop и папку из `CLAUDE_CONFIG_DIR` вызывающей оболочки: каждый
путь проходит `assertSafePath` (по имени, до обращения к диску, и ещё раз по настоящему пути через ссылки). Под
своими корнями (профили, папка прогона) скрипты **ничего не пишут, не копируют и не удаляют через ссылки и
junction**: перед каждой операцией каждый компонент пути ниже корня проверяется через `lstat`, ссылка где угодно —
отказ; существующий файл не перезаписывается на месте (удаляется и создаётся заново, чтобы не писать через жёсткую
ссылку); папка удаляется, только если в ней нет ни одной ссылки.

**Исключение одно — `snapshot`** (шаг 4 ниже): он хеширует файлы владельца, которые оператор сам назвал в командной
строке (`~/.claude.json`, конфиг Claude Desktop, `~/.claude/skills/gargona-*/SKILL.md`). Только читает и хеширует,
ничего не копирует и не меняет, ссылки и папки не открывает (записывает `null`). Это инструмент оператора: агенты
не запускают `snapshot` на файлах владельца.

## Папка данных

Профили и папки прогонов лежат **вне репозитория и вне домашней папки**, в папке с нейтральным именем, например
`C:\runs` (не `bench`, не `gargona`, не `claude`: путь виден модели):

```
set GARGONA_BENCH_DATA=C:\runs        (или --data C:\runs у каждой команды)
```

Почему: после `/login` в профилях лежит вход владельца — ему не место в рабочем дереве, где работают другие агенты;
Claude Code в папке прогона читает `CLAUDE.md` всех родительских папок и `git status` рабочего дерева.
`run plan` отказывается, если над папкой прогона есть `.git`, `CLAUDE.md`, `CLAUDE.local.md`, `.claude` или
домашняя папка (`--accept-context` — спланировать всё равно, с записью в `run.json` → `config.contextHazards` и
`deviations`); `profiles prepare` — если профили внутри рабочего дерева git.

```
<данные>/claude/template/skills/   навыки владельца для A и B (кладёт он сам, настоящими копиями)
<данные>/claude/A, B, C/           CLAUDE_CONFIG_DIR сред
<данные>/r1a2b3c4d/                прогон: имя нейтральное, бриф и среда — в run.json
    work/in, work/out              то, с чем работает модель (рабочая папка B), и больше ничего
    home/, claude-standin/         A и C: свой GARGONA_HOME и пустая подставная папка Claude Desktop
    run.json, prompt.txt, launch.cmd, mcp-empty.json   файлы оператора, вне work/
```

В git лежат только скрипты, `allowlist.json` и шаблон `profiles/base/`.

## Порядок серии

1. **Разрешённый список.** Владелец заполняет `allowlist.json` → `template.skills` и `template.plugins`
   (что из его навыков и плагинов входит в A и B), `run.model`, `run.effort`, `run.claudeCodeVersion`; при
   необходимости — `settings.allowedKeys`; ставит `frozen: true`. Меняется только между сериями (README §2.2).
2. **Профили.** Владелец кладёт свои навыки руками в `<данные>/claude/template/skills/` (без `gargona-*`, без
   навыков из запрещённого списка и без ссылок). Потом:
   ```
   node bench/bench.mjs profiles prepare            # A, B, C из profiles/base + template; --dry-run — только список
   ```
   `prepare` отказывается, если навык шаблона — `gargona-*`, стоит в `deny.skills`, является ссылкой или (при
   `frozen: true`) не перечислен в `template.skills`. В каждом профиле владелец сам делает вход
   (`set CLAUDE_CONFIG_DIR=<данные>\claude\A` → `claude` → `/login`) и в A и B ставит плагины из списка через
   `/plugin`. Повторный `prepare` обновляет только навыки (`gargona-*` в A — из `skills/` текущей сборки) и не
   трогает `settings.json` с плагинами.
3. **Перед каждым прогоном:**
   ```
   node bench/bench.mjs profiles verify --env A     # выход 1 — прогон не начинается
   node bench/bench.mjs run plan --brief B01 --env A --sources <пакет исходников>
   ```
   `verify` проверяет: в профиле нет ссылок и junction, нет `CLAUDE.md`, `CLAUDE.local.md`, `agents/`, `commands/`,
   `output-styles/`, `rules/`, `settings.local.json`; каждая запись `skills/` — настоящая папка; набор навыков и
   SHA-256 `gargona-*` в A — как у сборки; плагины — из списка; в `settings.json` только ключи
   `settings.allowedKeys` и переменные `env` из `allowlist.json`, без хуков и `permissions`; в `.claude.json`
   профиля нет MCP-серверов.
   `run plan` создаёт `<данные>/<run-id>/` (см. выше): `prompt.txt` — бриф дословно + строка сдачи (для A и C с
   **абсолютным** путём `…/work/out/final.mp4`, для B — `out/final.mp4` от `work/`), `run.json` (заготовка журнала
   с хешами гайдов, навыков профиля и allowlist) и `launch.cmd` для оператора (`%` в путях удвоены, отложенное
   раскрытие выключено). Загрузчик на PATH (`yt-dlp` и др.) ищется по PATH без запуска — если найден, план
   предупреждает. Пакет исходников со ссылками не копируется.
4. **До первого и после последнего прогона серии** — хеши файлов владельца, которые прогоны не должны
   менять (README §3 п. 1); файлы называет оператор сам, скрипт их только хеширует (исключение, см. выше):
   ```
   node bench/bench.mjs snapshot --out <данные>/series-before.json <файл> <файл> …
   node bench/bench.mjs snapshot --compare <данные>/series-before.json <данные>/series-after.json
   ```
5. **После прогона:** `node bench/bench.mjs measure --run <данные>/<run-id> [--annotations a.json]
   [--anim-map map.json] [--motion m.json | --no-motion] [--craft]` — замеры итогового файла (logging.md §2) и
   подписи для Vendi Score в `run.json`. Разметку делают для всех роликов сравнения одинаково: признак, измеренный
   не у всех, в подсчёт не идёт (vendi.md §3). `--no-motion` — в ролике нет кода моушна (это измерено, а не
   пропуск). `--craft` добавляет коды брака v0 судьи (E1.2), если собран `dist/main/craft`.
6. **Ослепление** (README §4): `pairs.json` — пары файлов по брифам (`null` — среда не сдала файл):
   ```
   node bench/bench.mjs blind --pairs pairs.json --raters R1,R2,R3,R4 --seed <seed> --out <данные>/blind/raters --key-dir <данные>/blind/key
   ```
   В `--out` — ролики `videos/pNN-x.mp4`, листы `sheets/R*.csv` (свой порядок пар, «показан первым» и порядок
   Q1–Q7 у каждого), инструкция и тексты брифов. В `--key-dir` — ключ (со списком оценщиков) и журнал ослепления с
   SHA-256 ключа: оценщикам эта папка не выдаётся и не может лежать внутри `--out` (сравнение без учёта регистра и
   через ссылки). Какая среда X — из криптографического случайного источника, не из seed. Имя серии — только
   буквы, цифры, `.`, `_`, `-`. Повторное ослепление той же серии отказывает: существующий ключ, журнал, `videos/`
   или `sheets/` не перезаписываются (иначе новые стороны сломали бы раскрытие уже розданной серии).
7. **Vendi и счёт:**
   ```
   node bench/bench.mjs vendi --runs <данные> --env gargona-v2 --env claude-code --out <данные>/vendi.json
   node bench/bench.mjs score --key <данные>/blind/key/key-<series>.json --sheets <листы> --vendi <данные>/vendi.json --owner R1 --md report.md
   ```
   Счёт W/L/T, G4 (L ≤ 6 и Vendi не ниже), этап 1 (W ≥ 20, p знакового критерия), измерения Q1–Q7, брак Q8,
   смещение по позиции, Gwet AC1, срезы без владельца и только `lang_ok = yes`. Строка-дубль (тот же оценщик и та
   же пара, например `R1.csv` и `R1 (1).csv`) и строка с ошибкой в оценщике, паре, брифе или Q0 не считаются; пара
   без голоса каждого оценщика — ошибка. При любой ошибке в листах G4 и этап 1 — «открыто», а не «пройден». Без
   Vendi Score, с отчётом другой спецификации или без `coverageParity` условие Vendi тоже «открыто».

Формат `pairs.json`:
```json
{ "series": "g4-main", "envs": ["gargona-v2", "claude-code"],
  "pairs": [ { "brief": "B01", "runs": { "gargona-v2": "C:/runs/r1a2b3c4d/work/out/final.mp4", "claude-code": "C:/runs/r5e6f7a8b/work/out/final.mp4" } },
             { "brief": "B05", "runs": { "gargona-v2": ["…/work/out/final-1.mp4", "…/work/out/final-2.mp4", "…/work/out/final-3.mp4"], "claude-code": null } } ] }
```
Размер кадра берётся из `briefs.md`, fps — 30, если в паре не указан `format`.

## Проверки

`node test/bench-vendi.mjs` (Vendi Score, подписи, правило полного покрытия), `node test/bench-protocol.mjs`
(защита путей и ссылок, профили, планы прогонов, замеры, ослепление и счёт на синтетике в OS temp с поддельным
домашним каталогом; все дочерние процессы — с `windowsHide`). Нужен FFmpeg на PATH или `GARGONA_FFMPEG` /
`GARGONA_FFPROBE`.
