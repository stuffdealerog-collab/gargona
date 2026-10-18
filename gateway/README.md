# Gargona Cloud gateway

The server between the app's cloud head (E6.2) and the generation providers: a double-entry credits
ledger, a provider router with per-provider spend limits, generation jobs with automatic refunds for
critical defects and measured results, the cloud task endpoint of the cloud brain (contract v1 of
`cloud/brain`), a background queue, licence-JWT auth, and the registry of providers, dated country
snapshots and model licences that decides which of **our** accounts may serve a request (`route_ok`,
note 23 «ось 1»). Plan: E6.1, E6.3, E6.4 (18 «Полный план работ»); specs 03, 04 §6, 23 §2.1/§3.

Same stack as `site/`: Node 24 running TypeScript directly, Hono, `node --test`. Storage is a small
async SQL interface: **Postgres in production** (`pg`), `node:sqlite` for local dev, PGlite
(Postgres in WASM) for tests and a Postgres-dialect dev run.

## Кратко (для владельца)

- Запуск без ключей и денег: `npm install`, затем `GATEWAY_DEV=1 npm start` → http://127.0.0.1:8790/health. Поставщики — заглушки; токены `dev-user-token` (пользователь из Узбекистана) и `dev-admin-token` (вы). С `GATEWAY_DEV=1` шлюз стартует только на 127.0.0.1 / ::1 / localhost, только с заглушками и без облачного мозга: эти токены публичны.
- **База в бою — Postgres**: `GATEWAY_DATABASE_URL=postgres://…`. Без неё — файл SQLite (`GATEWAY_DB`), но только с заглушками: живые поставщики или живой мозг без Postgres шлюз не запустит (разовая проба — `GATEWAY_ALLOW_SQLITE=1`, тогда `/health` предупреждает). Схема создаётся сама; несколько процессов шлюза могут стартовать одновременно.
- **Вход пользователей — лицензионный токен сайта**: `GATEWAY_LICENCE_PUBLIC_KEYS` (публичный ключ сайта: PEM, JWK или ответ `/api/license/public-key`) и `GATEWAY_LICENCE_ISSUER` (адрес сайта). Ваш админ-токен и токен судьи по-прежнему в `GATEWAY_TOKENS`.
- Бонус-кредиты тестерам: `POST /admin/grants` `{ "userId": "...", "amount": 200 }` с заголовком `Idempotency-Key` — корзина «бонус» на 90 дней. `userId` — номер пользователя на сайте (из лицензии).
- **Облачный мозг** (`POST /v1/brain/tasks`) включается только `GATEWAY_BRAIN=live` и ключом `ANTHROPIC_API_KEY` — это реальные деньги. Потолки: 20 задач в сутки на человека, 2 одновременно, $5 в месяц на человека в бете (`GATEWAY_BRAIN_USER_MONTHLY_USD`) и общий месячный потолок $50 (бета, E19.3). `GATEWAY_MONTHLY_LIMITS` добавляет потолки других поставщиков, а потолок мозга остаётся, пока его не назвали явно. В бете задачи бесплатны (`GATEWAY_BRAIN_TASK_CREDITS=0`); платно — 75 кр. за задачу Sonnet, 150 за Opus.
- **Лицензионный токен нельзя отозвать на шлюзе**: отозванный ключ, отвязанное устройство или возврат денег на сайте действуют здесь до конца срока токена (до 7 дней), и токен не привязан к машине. Нужен список отзыва с сайта (передано потоку 7); до этого — короткий срок токена на сайте.
- **Отмена генерации** возвращает кредиты, только когда поставщик подтвердил отмену; иначе задача доживает и списывается, если ролик выдан. Не больше 10 отмен в сутки на человека; повторные нажатия уходят поставщику не чаще раза в 30 секунд.
- **Фоновые проверки не останавливаются**: свип зависших задач, сгорание бонусов и закрытие упавших задач мозга после сбоя пишут ошибку в лог и повторяются через минуту; одна «плохая» задача не останавливает свип остальных.
- **Длина ролика измеряется** (ffprobe) до списания: ролик не той длины, без видео или битый — возврат автоматически.
- Реестр стран и лицензий — файлы `registry/*.json`. Новая проверка списка — **новый файл** `snapshots/<поставщик>-<дата>.json` (вторая проверка в тот же день — `-2`) и его id в `providers.json`; старые не правим. `npm run registry:check` проверяет, `npm run registry:table` печатает таблицу для Obsidian.
- **Списки стран 18.10 сверены с живыми страницами.** OpenAI (208 стран) и Google Gemini API (230) — теперь `confirmed`, маршрут идёт по всему списку. Anthropic (185 стран + зависимые территории) — подтверждённый снимок лежит в `registry/staged/` и включается вместе с зеркалом в облачном мозге (передача потоку 5); до этого облако через Anthropic — только UZ, KZ, KG, UA. BytePlus: список платформы (185 стран) сверен, но Seedance, похоже, «ограниченная модель» со своим списком — маршрут по-прежнему UZ, KZ, KG; страны вне списка платформы теперь явно исключены. MiniMax (страница не читается без JavaScript), Kling (стран не называет) и Lava сверить не удалось — без изменений.
- `/health` показывает базу, вход по лицензии, мозг, очередь и возраст снимков (старше 30 дней — предупреждение).
- Живые вызовы поставщиков только с `GATEWAY_PROVIDERS=live` и ключами; у каждого поставщика дневной лимит трат (`providers.json`, переопределение `GATEWAY_DAILY_LIMITS`).
- RunPod (E6.3): `npm run runpod:endpoint` проверяет настройки эндпоинта и печатает запросы для RunPod; `npm run runpod:measure` — замер G2 (без ключа и `--live --yes --max-usd` — только план, код выхода 2 при попытке живого запуска).

## Layout

| Path | What |
|---|---|
| `registry/groups.json` | territory groups (`@EU`, `@UA_ANTHROPIC_EXCLUDED`, …) |
| `registry/providers.json` | providers and connectors: role, dated snapshot ids, `closesTerritory`, daily limit, adapter |
| `registry/snapshots/*.json` | one file per check: allow/deny list, verification, excluded regions, pending countries, KYB flag, confirmed facts, source |
| `registry/staged/*.json` | checked snapshots waiting for activation (not loaded): the confirmed Anthropic list |
| `registry/licences.json`, `registry/models.json` | model licences with territory clauses; logical models, prices, offerings |
| `src/registry/` | loader with validation, `routeOk`, closed territories, licence checks, the table |
| `src/ledger/ledger.ts` | grant → reserve → capture / release / refund, expiry, subscription renewal, audit |
| `src/providers/` | adapter interface (incl. cancel answers), mock, fal / BytePlus / Google / RunPod, spend limits (daily + monthly), router |
| `src/jobs/service.ts` | job lifecycle, duration bound to price, measured technical checks, confirmed-only cancel, cancel cap, auto-refund list, moderation cooldown, cost journal, route events |
| `src/media/probe.ts` | ffprobe of delivered media (public https only) |
| `src/queue/` | the background queue (SKIP LOCKED leases), worker, handlers: server-side job polling, sweeps |
| `src/auth/licence.ts` | Ed25519 licence JWT verification in the site's key formats |
| `src/brain/` | the cloud task endpoint (HTTP side of contract v1), its journal and caps, the SQL conversation store, the run-time loader of `cloud/brain` |
| `src/runpod/` | E6.3: endpoint settings check and payloads; the G2 measurement (model, client, offline simulator) |
| `src/http/` | Hono API, geo normalisation (RU/UA region tables; no IP stored) |
| `src/storage/` | SQL interface, node:sqlite, Postgres (`pg`), PGlite pool, migrations |
| `scripts/` | registry check / table, `test-store.ts` (the suite on PGlite; the concurrency tests on a real Postgres server) |

## Ledger rules

- Every change is one transaction of entries summing to zero; user-side accounts can never go negative
  (code + CHECK); `GET /admin/audit` re-checks every invariant on one snapshot (REPEATABLE READ READ
  ONLY on Postgres, a deferred read transaction on SQLite; `balance` reads the same way).
- Spend order: earliest expiry first; at an equal date bonus → subscription → pack; packs last.
- Purchased credits (pack) never expire; bonus expires at its date; subscription credits stop being
  spendable at the period end and are swept 2 days later unless a renewal carries them over (bucket
  capped at 2 monthly norms, the excess expires).
- A renewal closes the previous subscription grants at once; credits of a job held before it come back
  into the current subscription grant. Other refunds into a grant that expired meanwhile come back as a
  7-day grace grant.
- Idempotency: grant / reserve / job creation / brain tasks take keys, a renewal **requires** one (the
  checkout invoice id); capture and refund are idempotent by state and accept keys too. Keys are per user.
- Concurrency: SQLite transactions are `BEGIN IMMEDIATE` and serialised; on Postgres every ledger write
  locks user accounts in account-id order (`COLLATE "C"`); deadlocks, serialization failures and the
  unique violation of a concurrent duplicate are retried. **Checked on a real PostgreSQL 17 server**
  (`test/pg-server.test.ts`, `npm run test:pg-server`): 60 parallel reservations on 12 connections, a
  storm of reserve → capture / refund with audits in between (every audit consistent), duplicate keys,
  parallel job creates, queue claims, the spend, monthly (across two days of a month) and cancel caps
  under contention, parallel brain tasks under one key, migrations from three processes.
- Per-user caps (cancels a day, brain tasks a day / at once / per month) count under the user's row
  lock (`storage/users.ts`; the row is created when missing, since Postgres locks only rows that exist).
  Hot rows: `sys:revenue` and `sys:issued:*` take every capture / grant (fine for v0; shard under load).

## Jobs: cancel, spend caps, measured results

- **Cancel** (`POST /v1/jobs/:id/cancel`): the provider is polled first — a job that already finished
  settles through the normal path (a delivered clip is charged). Otherwise the provider's cancel is
  called, within `GATEWAY_CANCELS_PER_DAY` (10) per user. Only a **confirmed** cancel (RunPod
  `CANCELLED`, BytePlus delete of a queued task) settles the provider's daily budget with the cost the
  provider reports (the estimate when it reports none), journals it (`cost_journal.outcome`) and gives the
  credits back. `requested` (fal's 202), `not_cancelable` and a cancel that did not get through keep the
  credits and the budget reserved; the job answers `cancelRequested: true` and settles on a later poll
  with the cost the provider reports (a failure then counts as the cancel; without a cost, the estimate:
  `canceled_cost_estimated`). No cancel at the provider (Google) → 409 `not_cancelable`; over the cap →
  429 `cancel_limit`. The cancel's poll respects `GATEWAY_POLL_MIN_INTERVAL_MS`, and one job's cancel goes
  to the provider at most once every 30 s (`cancel_sent_at`): a client clicking in a loop cannot hammer
  fal / RunPod / BytePlus on our accounts. A moderation block that arrives after a cancel request keeps
  `content_blocked` (status `canceled`), so submit-then-cancel probes still reach the cooldown.
- **Money we may owe is never released on a guess**: a timeout of the stale sweep, an abandoned submit
  (the sweep refunded while the provider was answering), a submit whose answer was lost (timeout, reset,
  5xx, an unreadable 2xx: the provider may have created the job — journaled as `submit_unknown`, the job
  falls through to the next candidate and the user pays only for the one that serves), a refused /
  unreadable poll and an unpriced cancel keep the estimate counted against the provider's budget unless
  the provider confirmed a cancel with its cost. Refused (4xx), rate-limited and not-configured submits
  created nothing and are released.
- **BytePlus prompts**: Seedance reads `--flag value` commands from the text. Every generation parameter
  goes as a structured body field only, and the text is cleaned: NFKC, invisible characters removed
  (zero-width, bidi, tags, soft hyphen, variation selectors), dash look-alikes mapped to `-`, every `--`
  command removed wherever it appears, and finally no `--` left at all. A prompt that is only commands
  is 400 `invalid_params` at `POST /v1/jobs` for models with such an offering (nothing reserved, no
  provider called). ByteDance models on fal get the same cleaning and no negative prompt (Seedance has
  none; it would be one more uncleaned text field).
- **Measured results** (`GATEWAY_FFPROBE`, default with live providers): before a job settles, ffprobe
  reads the delivered file — only public https addresses (DNS checked; IPv6 parsed to bytes and
  allow-listed to global unicast, IPv4 inside IPv6 — mapped `[::ffff:127.0.0.1]`, NAT64, 6to4 — judged as
  that IPv4), `-protocol_whitelist https,tls,tcp`, timeouts. Not covered: ffprobe resolves the name again
  itself (a DNS answer that changes in between) and follows redirects — results come from providers we
  pay, and E6.2 re-hosts them. Wrong length → `wrong_duration`, no video (or audio) stream → `wrong_format`,
  unreadable → `broken_file`, all refunded; ffprobe missing / slow / refused → settled unmeasured.
- Jobs are polled **server-side** by the queue (`job.poll`: 5 s, then 10 s, then 30 s): credits are
  captured or refunded even when the app is closed. Clients may still poll `GET /v1/jobs/:id`; the
  provider is asked at most every `GATEWAY_POLL_MIN_INTERVAL_MS` (3 s) per job.

## Routing rules

- `route_ok(provider, request)`: the declared country **and** the IP country (with the region for RU/UA)
  must pass the provider's newest snapshot checked on or before the request date (a `-2` check of the
  same day beats the first); Anthropic also needs no KYB flag. No IP, no declared country, no snapshot →
  not routed.
- Only what was verified routes: `reconstructed` lists pass their `verifiedCountries` unless
  `GATEWAY_ALLOW_RECONSTRUCTED=1`; a `partial` denylist passes its `verifiedCountries`; a `partial`
  allowlist its listed countries; `confirmed` lists route as written.
- Partner models on an aggregator carry their owner's terms (`ownerTerms`): Veo and Nano Banana on fal
  need route_ok of Google too, Kling on fal that of Kling.
- Closed territories = the embargo snapshot + exclusions of `closesTerritory` providers (RunPod).
- Open weights also pass the licence (H3, Hunyuan3D, Krea 2 — see `registry/licences.json`).
- A fallback provider is used only within the reservation; a substitute model only when the client
  names it (`allowSubstitute: "<id>"`), never dearer, with text (д) of 23 §2.5 in the passport.
- The price covers the model's `durationSec`; adapters always send it explicitly.
- Auto-refund (no claim needed): provider error, timeout, empty / broken file, wrong format, wrong
  duration (measured); metric codes only when the judge's measured precision ≥ 85 % (beta), 90 % paid.

## Cloud task endpoint (contract v1, `cloud/brain/src/contract.ts`)

| Route | |
|---|---|
| `POST /v1/brain/tasks` | body ≤ 256 KB, `Idempotency-Key` → `text/event-stream`: `task`, `route`, text / progress / tool / usage / retry / relay, `result`; keepalive comments |
| `POST /v1/brain/tasks/:taskId/relay` | body ≤ 16 MB → 204 (the app's answer to a `relay` event) |
| `POST /v1/brain/tasks/:taskId/cancel` | → 204 (ends "stopped") |
| `DELETE /v1/brain/conversations/:id` | → 204 |
| `GET /v1/brain/tasks/:taskId` | the journal entry (status, units, credits, result) — after a lost stream |

The gateway keeps auth, geo, the ledger and the transport; stream 5's `CloudTaskService` runs the task
with the registry's route_ok as region policy and the gateway's database as conversation store
(`brain_conversations`, 7 days). Before the stream (JSON): contract errors (400 / 404 / 409), 402
`insufficient_credits`, 428, 429 `brain_task_limit` / `brain_busy` / `brain_spend_limit`, 409
`task_running` / `idempotency_conflict`, 503 `brain_unavailable`. `brain_spend_limit` carries `period`:
`day` / `month` (the brain's caps on provider `anthropic`) or `user_month` (the user's monthly allowance,
`GATEWAY_BRAIN_USER_MONTHLY_USD`: $5 in beta, none when tasks are paid; finished tasks count their cost,
running ones their full reservation; with `remainingUsd`, `neededUsd`, `retryAfterMs`). A region refusal
and Anthropic's own spend limit are `result` events. A repeated key replays `task` + `result`; two
parallel POSTs with one key are decided under the user's row lock (one runs, the other 409 `task_running`). Credits (when
`GATEWAY_BRAIN_TASK_CREDITS` > 0) are held for the units allowed and charged for the tasks used
(Opus = 2 units, «up to N tasks» charges only the tasks spent) for done / budget / max_steps /
max_tokens / context_full / stopped; nothing for refused / error / spend_limit / region_unavailable.
The task's whole budget is reserved against provider `anthropic` (daily and monthly caps) and settled
with its cost. A task left "running" by a crash is closed by the sweep (credits back, the reservation
counted). One process holds a running task: with several processes, pin `/v1/brain/tasks/:id/*` to it.

## Queue

`queue_jobs` with `FOR UPDATE SKIP LOCKED` claims on Postgres, leases (`locked_until`) a dead worker
loses, retries with backoff, singletons (`poll:<jobId>`, `cron:<name>`). Jobs: `job.poll`,
`jobs.sweep` (5 min), `ledger.expire` (hourly), `brain.sweep` (5 min), `queue.purge` (daily). Every
process schedules; processes with `GATEWAY_WORKER=1` (default) run them. `GET /admin/queue` shows counts.
The periodic jobs are the safety nets and never stop: a failing run is logged and tried again after a
minute (the handler does not throw); `again` resets a row's failure count, so `max_attempts` counts
failures in a row, not over weeks; the worker re-sends the singletons every 5 minutes, which brings
back a row that failed anyway; one job or brain task that cannot be swept is logged and skipped.
Own table instead of pg-boss: the same code runs on Postgres, SQLite and PGlite, and the needs are small.

## Tests

`npm test` (offline, no servers): every suite on SQLite, the Postgres dialect on PGlite
(`storage-postgres.test.ts`), the contract test with the real `cloud/brain` service and stream 5's fake
Messages API (skipped without `cloud/brain/node_modules`), a real ffprobe on a generated clip (skipped
without ffmpeg). `npm run test:pg`: every suite on PGlite. `npm run test:pg-server`: the concurrency
checks on a real Postgres — run before E6.2 and before every schema change. It uses
`GATEWAY_TEST_PG_URL=postgres://…` (an existing server, a schema per test) or a throwaway local server
(started hidden on loopback, deleted afterwards) from `GATEWAY_PG_BIN=<bin folder>` or binaries it finds
itself: `pg_config` on PATH, `C:\Program Files\PostgreSQL\<v>\bin`, `/usr/lib/postgresql/<v>/bin`,
Homebrew, Postgres.app, or `npm install --no-save @embedded-postgres/<platform>-<arch>` in `gateway/`.
Without any it fails and says how to get one (plain `npm test` skips the file).

## Licence tokens: what the gateway cannot check yet

A token is verified on every request (signature, issuer, audience, expiry ≤ 8 days), but the gateway has
no way to learn that the site revoked it: a revoked licence key, an unlinked device or a refund stays
valid here until `exp` (up to 7 days). The `fph` machine binding is not checked on the server, so a token
copied out of a data folder works from any machine until it expires. Handoff to stream 7: either a
denylist of `jti` / device ids the gateway pulls from the site (e.g. every minute, cached), or short-lived
gateway access tokens (minutes) the app exchanges its licence token for. Until then keep the site's token
lifetime short.

## Geo headers (Caddy in front of the gateway)

The gateway reads the IP location only from `X-Gargona-Geo-Country` / `X-Gargona-Geo-Region`, set by our
reverse proxy from the local DB-IP City Lite database. With `GATEWAY_TRUST_GEO_HEADERS=1`: Caddy must
first remove both headers from every client request and only then set them; the gateway must not be
reachable around Caddy; a missing or unusable header means "IP location unknown" (nothing is routed).

## Решения (18.10.2026, по ревью)

1. **«Закрыто» = эмбарго + RunPod.** Списки Anthropic и ElevenLabs решают только маршрут; «Закрыто» строится из эмбарго и поставщиков инфраструктуры с `closesTerritory`.
2. **Маршрут только по проверенному**: восстановленные по памяти списки и частично прочитанные условия не пропускают страны, которых никто не сверил. MiniMax и Kling — UZ, KZ, KG до E9.14.
3. **Модели партнёров на fal** проверяются и по списку владельца: Veo и Nano Banana → Google, Kling → Kling.
4. **Блокировка модерацией** возвращает кредиты, но после 3 за 24 часа новые облачные задачи ждут (`moderation_cooldown`).
5. **Замена модели — только названная клиентом и не дороже исходной.**
6. **Неопознанная область России или Украины не угадывается** (`region_unknown`).

## Решения спринта 2 (поток 6)

7. **Отмена возвращает деньги только по подтверждению поставщика.** Неподтверждённая отмена оставляет резерв кредитов и бюджета поставщика; стоимость отменённых задач — в журнале себестоимости; не больше 10 отмен в сутки на человека (`GATEWAY_CANCELS_PER_DAY`). Отмена, пришедшая поздно, списывает выданный ролик.
8. **Неизвестная стоимость считается по оценке.** Таймаут, брошенная отправка, нечитаемый опрос и подтверждённая отмена без цены — бюджет поставщика получает оценку, а не ноль.
9. **Параметры Seedance — только полями запроса**; из текста вырезается любая команда `--…` в любом юникод-обличье; пустой после чистки промпт отклоняется. То же для моделей ByteDance на fal.
10. **Своя очередь вместо pg-boss** (одна и та же таблица на Postgres, SQLite и PGlite); задачи генерации опрашиваются сервером.
11. **Лицензионный токен = пользователь сайта** (`sub`); страна — из токена, когда сайт её добавит (передача потоку 7), до того — из учётной записи шлюза. Токен проверяется на каждом запросе; срок жизни больше 8 дней не принимается.
12. **Облачный мозг в бете бесплатен, но с потолками**: 20 задач в сутки, 2 одновременно, $50 в месяц на всех (`GATEWAY_MONTHLY_LIMITS` по умолчанию `anthropic=50`); весь бюджет задачи резервируется до запуска. Платно — по 04 (75 / 150 кр.), списание по израсходованным задачам.
13. **Длина ролика — по ffprobe до списания**; ffprobe ходит только на публичные https-адреса; недоступный замер не валит задачу.
14. **Вторая проверка списка в тот же день — снимок `-2`**, он новее первого; первый не правится.
15. **OpenAI и Google — `confirmed`** по двум совпавшим прочтениям живых страниц 18.10. Исключения Украины у OpenAI не названы — исключаем Крым, Севастополь, Донецкую и Луганскую области целиком и оккупированные части Херсонской и Запорожской. BytePlus — второй снимок `partial`: список платформы сверен, но доступность самих Seedance и Seedream ("Restricted Models") со страницы не проверить; маршрут прежний, страны вне списка платформы — `country_excluded`. **Anthropic — снимок готов, но не включён**: облачный мозг держит зеркало списка, включение — одним коммитом с потоком 5. Зависимые территории перечисленных стран добавлены (страница прямо их поддерживает); Острова Кука, Ниуэ и Западная Сахара — нет.
16. **Настоящий Postgres проверен** на PostgreSQL 17.10 (бинарники пакета `@embedded-postgres/windows-x64`, вне репозитория, скрытый процесс на loopback): гонки журнала кредитов, очереди и потолков закрыты тестами.

## Решения по ревью спринта 2 (поток 6)

17. **Фоновые проверки не умирают.** Периодический обработчик сам ловит ошибку, пишет её в лог и повторяется через минуту; `again` обнуляет счётчик попыток (`max_attempts` — это сбои подряд); воркер раз в 5 минут переотправляет синглтоны; свипы пропускают одну сломанную задачу и идут дальше.
18. **Адрес для ffprobe проверяется по байтам.** IPv6 разбирается в 16 байт; публичным считается только глобальный unicast (2000::/3) без служебных блоков; IPv4 внутри IPv6 (mapped, совместимый, NAT64, 6to4) проверяется как сам IPv4; Teredo, документационные, site-local и прочие — отказ. Заодно 192.0.0.0/16 сужен до 192.0.0.0/24 и 192.0.2.0/24 и добавлены TEST-NET-2/3.
19. **Личный месячный лимит облачного мозга в бете — $5** (`GATEWAY_BRAIN_USER_MONTHLY_USD`; ≈ $50 на ≥ 10 тестеров без Claude, E19.3). Считаются завершённые задачи по стоимости и идущие — по полному резерву. Отказ — тот же `brain_spend_limit` с `period: "user_month"`, чтобы приложение предложило локальный мозг без новой ветки. `maxTasks` не урезается: это контракт потока 5; задача «до 10 задач» на Opus ($10) в бете просто не помещается и получает отказ с остатком. При платных задачах лимита по умолчанию нет.
20. **`GATEWAY_MONTHLY_LIMITS` дополняет**, а не заменяет `anthropic=50`; мозг не стартует live без дневного или месячного потолка у `anthropic`.
21. **Живые деньги — только на Postgres.** `GATEWAY_PROVIDERS=live` или `GATEWAY_BRAIN=live` на SQLite или PGlite — отказ при старте; `GATEWAY_ALLOW_SQLITE=1` — разовая проба с предупреждением в `/health`.
22. **Ответ на отправку потерян → оценка остаётся в трате** (`submit_unknown` в журнале себестоимости): поставщик мог создать задачу. Задача всё равно переходит к следующему кандидату — пользователь получает ролик, мы рискуем двойной ценой, но дневной лимит считает её честно. `bad_response` на отправке — тоже неоднозначный.
23. **Отмена без цены → оценка**; блокировка модерацией после запроса отмены остаётся `content_blocked` (статус `canceled`) и считается в паузу модерации.
24. **Отмена не чаще раза в 30 секунд на задачу** у поставщика; опрос внутри отмены — с тем же минимальным интервалом, что и `GET`.
25. **Месячный потолок сериализуется строкой месяца** (`day = "YYYY-MM"`) и считается по всему месяцу, а не «до сегодня»: тест на настоящем Postgres нашёл, что процесс с часами на 20-м не видел броней 21-го (14 броней вместо 10).
26. **Промпт из одних команд — 400 `invalid_params`** до резерва; negative prompt моделям ByteDance на fal не отправляется.
27. **Идемпотентность облачных задач решается под блокировкой пользователя**: параллельный дубль — 409 `task_running`, уже завершённый — повтор результата, нарушение уникальности — 409, а не 500.

## Not done yet

Provider webhooks (the queue polls); storage of results in R2 / re-hosting (E6.2: results are measured
where the provider keeps them); moderation of prompts and results (E22.6); premium free regeneration
after a defect (04 §6.2); sanctions screening of LTX-2 buyers; H3 `outputsRestrictedOutsideTerritory`
(recorded, not enforced); the weekly snapshot hash check (23 §3.13); Veo's allowed lengths (4/6/8 s)
against our 5 s price; revocation of licence tokens and the server-side machine binding (section «Licence
tokens», handoff to stream 7); recovering a job a lost submit answer may have created (no provider gives
us a client reference to look it up by; journaled as `submit_unknown`); feeding provider spend
into stream 5's SpendMonitor (E22.3); lists that could not be verified on 2026-10-18 — MiniMax (the terms page needs JavaScript),
Kling (its user policy names no countries; the API contract is separate), Lava (payments), and
whether Seedance / Seedream are BytePlus "Restricted Models" with narrower lists (model cards, E9.14); the Anthropic list must be
re-checked on 2026-11-12, when the new policy takes effect.
