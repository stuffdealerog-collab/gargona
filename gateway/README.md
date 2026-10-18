# Gargona Cloud gateway

The server between the app's cloud head (E6.2) and the generation providers: a double-entry credits
ledger, a provider router with per-provider spend limits, generation jobs with automatic refunds for
critical defects and measured results, the judge's check of every delivered file on the server (E1.3),
moderation of prompts with a CSAM policy (E22.6), the cloud task endpoint of the cloud brain (contract
v1 of `cloud/brain`), a background queue, licence-JWT auth with the site's revocation list, the sync of
the site's bonus credit grants (E8.3), and the registry of providers, dated country snapshots and model
licences that decides which of **our** accounts may serve a request (`route_ok`, note 23 «ось 1»).
Plan: E6.1, E6.3, E6.4, E22.6, E1.3, E8.3 (18 «Полный план работ»); specs 03, 04 §6, 17 §8.1, 23 §2.1/§3, 24.

Same stack as `site/`: Node 24 running TypeScript directly, Hono, `node --test`. Storage is a small
async SQL interface: **Postgres in production** (`pg`), `node:sqlite` for local dev, PGlite
(Postgres in WASM) for tests and a Postgres-dialect dev run.

## Кратко (для владельца)

- Запуск без ключей и денег: `npm install`, затем `GATEWAY_DEV=1 npm start` → http://127.0.0.1:8790/health. Поставщики — заглушки; токены `dev-user-token` (пользователь из Узбекистана) и `dev-admin-token` (вы). С `GATEWAY_DEV=1` шлюз стартует только на 127.0.0.1 / ::1 / localhost, только с заглушками и без облачного мозга: эти токены публичны.
- **База в бою — Postgres**: `GATEWAY_DATABASE_URL=postgres://…`. Без неё — файл SQLite (`GATEWAY_DB`), но только с заглушками: живые поставщики или живой мозг без Postgres шлюз не запустит (разовая проба — `GATEWAY_ALLOW_SQLITE=1`, тогда `/health` предупреждает). Схема создаётся сама; несколько процессов шлюза могут стартовать одновременно.
- **Вход пользователей — лицензионный токен сайта**: `GATEWAY_LICENCE_PUBLIC_KEYS` (публичный ключ сайта: PEM, JWK или ответ `/api/license/public-key`) и `GATEWAY_LICENCE_ISSUER` (адрес сайта). Ваш админ-токен и токен судьи по-прежнему в `GATEWAY_TOKENS`.
- **Бонус-кредиты тестерам приходят с сайта сами** (E8.3): ключ «бета» (Studio 90 дней + 200 кредитов) на сайте → раз в минуту шлюз забирает выдачу и кладёт её в журнал кредитов с тем же сроком. Нужны `GATEWAY_SITE_URL` и `GATEWAY_SITE_SYNC_TOKEN` (тот же секрет — у сайта в `GATEWAY_REVOCATIONS_TOKEN`, ≥ 32 символов). Маршрут выдач на сайте ещё делает поток 7 (контракт — `src/site/contract.ts`). Отзыв кода «с окончанием доступа» на сайте гасит неизрасходованный остаток. Второй замок: больше 1 000 кредитов в одной выдаче или больше 6 000 за месяц (`GATEWAY_SYNC_GRANT_MAX`, `GATEWAY_SYNC_BONUS_MONTHLY_CAP`) — не начисляется, ждёт вашего решения: `GET /admin/site-grants?state=review`, `POST /admin/site-grants/<id>/approve` или `/reject`, и приходит тревога. Ручная выдача по-прежнему есть: `POST /admin/grants` `{ "userId": "...", "amount": 200 }` с `Idempotency-Key` — корзина «бонус» на 90 дней.
- **Модерация (E22.6, минимум).** Каждый промпт и его negative prompt до резерва кредитов проходят список запретов (`moderation/denylist.json`: английский, русский, узбекский; обходы через похожие буквы, в том числе греческие, цифры вместо букв, ударения и зачёркивания, притяжательное 's, разрядку, невидимые символы и возраст прописью учтены). Политика CSAM: упоминание ребёнка или подростка вместе с откровенным словом — отказ, случай с текстом запроса сохраняется как доказательство, облачные генерации и мозг аккаунта приостановлены до разбора, вам — тревога (без текста и без id пользователя). Разбор: `GET /admin/moderation/events?status=open`, `GET /admin/moderation/events/<id>`, `POST /admin/moderation/events/<id>/review` с `status`: `false_positive` (снимает приостановку), `confirmed`, `reported` (+ `reportRef` — номер вашего сообщения в органы; доказательство хранится), `closed`. Несохранённые доказательства разобранных случаев стираются через 90 дней; открытые случаи и случай, по которому держится приостановка, не стираются. «Голые стены», «голые деревья», «yalang'och daraxtlar» рядом с детьми приостановку не ставят; многозначное «голый»/«naked» дальше трёх слов от слова о ребёнке — отказ и случай на разбор без приостановки. Действия разбора и снятие приостановки идут по вашему админ-токену из `GATEWAY_TOKENS` — держите его только на своей машине (passkey на эти действия — через сайт, передача потоку 7). Отказы модерации поставщика (fal, BytePlus, Google) больше не перебрасываются на другого поставщика. **Наши GPU (RunPod) своей модерации не имеют**: пока не выбран поставщик модерации (04), их промпты проверяет только список запретов — `/health` об этом предупреждает. Тревоги в Telegram: `GATEWAY_ALERT_TELEGRAM_TOKEN` и `GATEWAY_ALERT_TELEGRAM_CHAT`.
- **Проверка готового ролика на сервере (E1.3)** — `GATEWAY_GEN_CHECK=craft`: шлюз скачивает результат к себе (только публичные https-адреса), запускает проверку судьи (`scripts/craft/check-generation.mjs`, на сервере шлюза нужны копия репозитория приложения, собранный в ней `dist/main/craft` и FFmpeg — шаги в разделе «Server-side check») и сам возвращает кредиты за брак из узкого списка; на премиум-моделях — одна автоматическая перегенерация (`GATEWAY_FREE_REGENERATIONS_PER_MONTH`, по умолчанию 10 в месяц, заглушка до цен 22.11). Пока проверка идёт, ролик не входит в проект (`check.status` в ответе). Сбой окружения — никогда не возврат. Точность: вердикт человека по ролику — `POST /admin/checks/<jobId>/label {"human":"defect"|"not-defect"|"unsure"}`, сводка — `GET /admin/checks` (цель плана — ≥ 85 % на ≥ 100 случаях), выгрузка случаев для отчёта судьи — `GET /admin/checks/cases` (вход `--refunds` у `scripts/craft/accuracy-report.mjs`; оттуда берутся `GATEWAY_REFUND_METRICS`).
- **Облачный мозг** (`POST /v1/brain/tasks`) включается только `GATEWAY_BRAIN=live` и ключом `ANTHROPIC_API_KEY` — это реальные деньги. Потолки: 20 задач в сутки на человека, 2 одновременно, $5 в месяц на человека в бете (`GATEWAY_BRAIN_USER_MONTHLY_USD`) и общий месячный потолок $50 (бета, E19.3). `GATEWAY_MONTHLY_LIMITS` добавляет потолки других поставщиков, а потолок мозга остаётся, пока его не назвали явно. В бете задачи бесплатны (`GATEWAY_BRAIN_TASK_CREDITS=0`); платно — 75 кр. за задачу Sonnet, 150 за Opus.
- **Отозванный на сайте лицензионный токен шлюз отклоняет в течение минуты** (тот же `GATEWAY_SITE_URL`, маршрут сайта `GET /api/license/revocations`): отвязанное устройство или досрочный конец доступа (возврат денег, «окончание доступа», понижение тарифа). Список подписан ключом лицензий — подделать или подменить его по дороге нельзя. Если сайт недоступен или список не проходит проверку, шлюз продолжает пускать по уже выданным токенам (как приложение без сети) и пишет предупреждение в `/health`. Привязки токена к машине на сервере по-прежнему нет.
- **Отмена генерации** возвращает кредиты, только когда поставщик подтвердил отмену; иначе задача доживает и списывается, если ролик выдан. Не больше 10 отмен в сутки на человека; повторные нажатия уходят поставщику не чаще раза в 30 секунд.
- **Фоновые проверки не останавливаются**: свип зависших задач, сгорание бонусов и закрытие упавших задач мозга после сбоя пишут ошибку в лог и повторяются через минуту; одна «плохая» задача не останавливает свип остальных.
- **Длина ролика измеряется** (ffprobe) до списания: ролик не той длины, без видео или битый — возврат автоматически.
- Реестр стран и лицензий — файлы `registry/*.json`. Новая проверка списка — **новый файл** `snapshots/<поставщик>-<дата>.json` (вторая проверка в тот же день — `-2`) и его id в `providers.json`; старые не правим. `npm run registry:check` проверяет, `npm run registry:table` печатает таблицу для Obsidian.
- **Списки стран 18.10 сверены с живыми страницами.** OpenAI (208 стран) и Google Gemini API (230) — теперь `confirmed`, маршрут идёт по всему списку. Anthropic (185 стран + зависимые территории) — подтверждённый снимок лежит в `registry/staged/` и включается вместе с зеркалом в облачном мозге (передача потоку 5); до этого облако через Anthropic — только UZ, KZ, KG, UA. BytePlus: список платформы (185 стран) сверен, но Seedance, похоже, «ограниченная модель» со своим списком — маршрут по-прежнему UZ, KZ, KG; страны вне списка платформы теперь явно исключены. MiniMax (страница не читается без JavaScript), Kling (стран не называет) и Lava сверить не удалось — без изменений.
- `/health` показывает базу, вход по лицензии, мозг, очередь и возраст снимков (старше 30 дней — предупреждение).
- Живые вызовы поставщиков только с `GATEWAY_PROVIDERS=live` и ключами; у каждого поставщика дневной лимит трат (`providers.json`, переопределение `GATEWAY_DAILY_LIMITS`).
- **Свой генератор у вас на компьютере** (owner-local): `npm run owner-local` с `GATEWAY_OWNER_TOKEN` (≥ 32 символов) и `GATEWAY_OWNER_DATA` (папка базы и готовых файлов). Слушает только 127.0.0.1, пользователь один — «owner», счёта нет: каждые сутки сам себе выдаёт бонус-кредиты, а настоящие деньги ограничены одним дневным потолком на всех поставщиков вместе (`GATEWAY_OWNER_DAILY_USD`, по умолчанию $5). fal — только с `FAL_KEY` (ключ не печатается, не пишется в журнал и в базу); ComfyUI на вашей RTX 5080 — `GATEWAY_COMFYUI_URL=http://127.0.0.1:8188` (что скачать и как запустить — `infra/comfyui/README.md`); `GATEWAY_OWNER_MOCK=1` — всё на заглушках. Список запретов и политика CSAM включены и здесь. Приложение (поток 5) запускает его само и ждёт строку `{"gargonaGateway":"ready","port":N}`.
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
| `src/ledger/ledger.ts` | grant → reserve → capture / release / refund, expiry, subscription renewal, revoke (site), audit |
| `moderation/denylist.json`, `src/moderation/` | E22.6: the prompt screen (deny list), holds, cases and the owner's review, the external-moderator hook |
| `src/check/` | E1.3: download of a result (pinned public https), the judge's check-generation as a process (stream 4's worker protocol), decisions, regeneration, labels |
| `src/site/` | E8.3: contract v1 with the site, its client, the credit-grant sync, the licence revocation list |
| `src/alerts.ts` | the owner's alerts (log, Telegram) |
| `src/providers/` | adapter interface (incl. cancel answers), mock, fal / BytePlus / Google / RunPod / ComfyUI (owner-local only), spend limits (daily + monthly, or one pool), router |
| `src/owner-local.ts`, `src/owner/mode.ts` | the owner's local generator: settings, in-memory registry additions (provider `comfyui`, `local.*` models), daily grant, pooled cap, outputs from its own origin |
| `../infra/comfyui/` | ComfyUI design for the RTX 5080 (README), workflow templates, `dry-run.ts` |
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
- E6.5 by region (23 §2.1, §3.6): a provider that excludes the request's place never gets the job through
  our account. Before launch the catalogue shows `available: false`, the reasons and
  `substitute: { model, credits, note }` (note = text (д)); `POST /v1/jobs` without consent is `409 no_route`
  with the same `substitutes`; with `allowSubstitute` the substitute serves at its own price and the job
  carries `substituteOf` (the requested model) and the passport `substitutedFrom` + `substitutionNote`.
  The licence's `region` (std / ru_by) is the commercial profile and never routes: KZ with a Russian card
  is served as usual on a Kazakh IP (`test/region-acceptance.test.ts` runs the §2.1 rows).
- A closed territory gets no cloud at all: jobs and cloud-brain tasks are `403 region_closed` before
  anything is held (a brain task from Crimea never reaches even the open-model brain of a region refusal).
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
loses, retries with backoff, singletons (`poll:<jobId>`, `check:<jobId>`, `cron:<name>`). Jobs: `job.poll`,
`job.check`, `jobs.sweep` (5 min), `checks.sweep` (5 min), `ledger.expire` (hourly), `brain.sweep` (5 min),
`site.sync` (1 min), `moderation.purge` (daily), `queue.purge` (daily). Every
process schedules; processes with `GATEWAY_WORKER=1` (default) run them. `GET /admin/queue` shows counts.
The periodic jobs are the safety nets and never stop: a failing run is logged and tried again after a
minute (the handler does not throw); `again` resets a row's failure count, so `max_attempts` counts
failures in a row, not over weeks; the worker re-sends the singletons every 5 minutes, which brings
back a row that failed anyway; one job or brain task that cannot be swept is logged and skipped.
Own table instead of pg-boss: the same code runs on Postgres, SQLite and PGlite, and the needs are small.

## Tests

`npm test` (offline, no servers): every suite on SQLite, the Postgres dialect on PGlite
(`storage-postgres.test.ts`), the contract test with the real `cloud/brain` service and stream 5's fake
Messages API (skipped without `cloud/brain/node_modules`), a real ffprobe on a generated clip and the
real check-generation on FFmpeg clips (skipped without ffmpeg or the built `dist/main/craft`).
`moderation.test.ts` (screen and its bypasses and false positives, negative prompt, CSAM flow, order
of the moderator, purge, providers' refusals), `gen-check.test.ts` (decisions, money, 120 scripted jobs,
a check that never loops, the blind deadline, the prompt file, the download guard and the Veo key),
`site-sync.test.ts` (grants, revocation, replays, ms precision, a fake site behind fetch), `adversarial.test.ts` (cancel, spend caps and Seedance flags under attack). `npm run test:pg`: every suite on PGlite. `npm run test:pg-server`: the concurrency
checks on a real Postgres — run before E6.2 and before every schema change. It uses
`GATEWAY_TEST_PG_URL=postgres://…` (an existing server, a schema per test) or a throwaway local server
(started hidden on loopback, deleted afterwards) from `GATEWAY_PG_BIN=<bin folder>` or binaries it finds
itself: `pg_config` on PATH, `C:\Program Files\PostgreSQL\<v>\bin`, `/usr/lib/postgresql/<v>/bin`,
Homebrew, Postgres.app, or `npm install --no-save @embedded-postgres/<platform>-<arch>` in `gateway/`.
Without any it fails and says how to get one (plain `npm test` skips the file).

## Licence tokens: revocation

A token is verified on every request (signature, issuer, audience, expiry ≤ 8 days), then checked
against the site's revocation list (`src/site/revocations.ts`; the site's `GET /api/license/revocations`,
stream 7): a `device` (unlinked, reused refresh token, idle) or a `user` (refund, end of access, a plan
going down) revokes every token with `iat ≤ before`. The list is a full snapshot of the last 8 days,
signed with the licence key (`typ` revocations+jwt, `aud` gargona-gateway, 10 minutes of life): the
gateway verifies it with the keys it trusts for licences and uses only the signed payload; a list signed
to live longer than 10 minutes (+ 60 s skew) is refused, and so is a list older than the stored one (a
replay within its 10 minutes would undo a newer revocation). The queue's `site.sync` fetches it every
minute and replaces `licence_revocations`; every process reloads the table every 15 s. `before` is in
whole seconds, so a token issued in the same second as a revocation counts as revoked (the site's rule
`iat ≤ before`); when the site adds `beforeMs` to the entries and `iat_ms` to tokens (handoff to stream
7), the gateway compares the instants in ms and a token issued just after the revocation passes. When the site cannot be reached or the list does not verify, the table stays as it was
(fail open, like the desktop offline) and `/health` warns after 10 minutes. The site's `region` claim is its region profile
(`std` / `ru_by`), kept as `regionProfile` and never read as a declared region. Still not checked: the
`fph` machine binding (the gateway never sees the fingerprint).

## Site sync (contract v1, `src/site/contract.ts`)

The gateway pulls; the site never calls it. `Authorization: Bearer <GATEWAY_SITE_SYNC_TOKEN>` (on the
site: `GATEWAY_REVOCATIONS_TOKEN`, ≥ 32 characters, compared in constant time; one secret for both):

| Route | |
|---|---|
| `GET /api/license/revocations` (site, stream 7) | `{ iss, generatedAt, windowSec, users: [{ sub, before }], devices: [{ id, before }], jwt }` — `before` in seconds; only the signed `jwt` is trusted |
| `GET /api/license/credit-grants?limit=N` (site: `server/domain/credit-sync.ts`) | `{ v: 1, grants: SiteGrant[], more }` — rows with `synced_at IS NULL`, oldest first; revoking a grant sets `revoked_at = now, synced_at = NULL` |
| `POST /api/license/credit-grants/ack` `{ v: 1, acks: [{ id, state }] }` | → 204; `synced_at = now` where the ack covers the current state: `revoked` only if `revoked_at` is set, `rejected` always, others only while `revoked_at IS NULL` |

Each grant is applied once (idempotency key `site-grant:<id>`) in one transaction with its
`site_grants` row: `granted` (bonus grant with the site's expiry), `revoked` (what is left goes to
`sys:revoked`; credits held by a running job follow when it is released), `expired` (arrived after its
expiry), `review` (over `GATEWAY_SYNC_GRANT_MAX` in one grant or `GATEWAY_SYNC_BONUS_MONTHLY_CAP` a month:
the owner decides), `rejected` (malformed). `GET|POST /admin/site-sync` shows the state or syncs now.

**Owner decisions (contract §3, `src/site/decisions.ts`; `GATEWAY_OWNER_DECISIONS=site`).** Every sync tick the gateway
pulls the owner's passkey-signed decisions and pushes what waits for him:

| Route | |
|---|---|
| `GET /api/license/owner-decisions?after=<cursor>&limit=N` | `{ v: 1, decisions: [{ id, jwt }], more }` — EdDSA with the licence key, `typ` owner-decision+jwt, `kid`, `aud` gargona-gateway, `exp ≤ iat + 86400`; payload `{ jti, kind, ref, note? }` |
| `POST /api/license/owner-decisions/ack` `{ v: 1, acks: [{ id, state, reason? }] }` | → 204; `applied` or `rejected` (signature, typ, aud, iss, kid, lifetime, a used jti, a ref no longer pending) |
| `POST /api/license/gateway-pending` `{ v: 1, items }` | → 204; full snapshot: `csam_hold` (ref `<userId>#<sinceMs>`), `grant_over_cap` (the site grant id), `moderation_event` (open CSAM case id); never evidence |

Each jti is applied once (`owner_decisions.jti` UNIQUE), in one transaction with its effect, which carries
`owner-decision:<id>` as `decided_by` / `reviewed_by`; every rejection alerts the owner (forged or replayed: critical).
In this mode the static admin token gets `403 passkey_required` on `DELETE /admin/users/:id/hold`,
`POST /admin/site-grants/:id/approve`, `POST /admin/grants` and a review that closes a case, calls it a false
positive, releases its hold or drops its evidence — for CSAM cases (any status) and a case an account is held
by; confirming or reporting a case and rejecting a grant stay. Other cases (deny, external, provider_block)
never reach the site, so the token still reviews them fully. `GET /admin/owner-decisions` is the audit.
**Default:** `site` when the site sync and the licence keys are both configured (the passkey per operation
replaces 13 №317); `token` only without them or by an explicit `GATEWAY_OWNER_DECISIONS=token` (`/health` warns).
**Known gap (sprint 5):** a CSAM case the token confirmed or reported leaves the snapshot; its preserved evidence
can then be released by nobody until contract §3 gets an `evidence_release` decision (handed to stream 7).

**Ledger lines (contract §4, K2; `src/ledger/lines.ts`, `src/site/ledger-lines.ts`).** Every sync tick the
gateway pushes `POST /api/license/ledger-lines { v: 1, lines }` (→ 204, idempotent by `id`) for the ledger
transactions not pushed yet. A line is one (transaction, kind, bucket): `grant`, `renew`, `charge`,
`refund`, `expire`, `revoke`, signed `credits`, the bucket, the job (or brain task) and model, and for
charges `ourUsd` (credits × the registry's `creditUsd`, today $0.01: rounded to the cent once per transaction
and split over its bucket lines, the last taking the remainder) and — API models only — `wholesaleUsd` (the provider's settled cost of
the job). Lines are derived from the system-account entries of each transaction, so a user's lines add up
to their available + held credits and over all users grant + renew = issued, −(charge + refund) = captured,
−expire = expired, −revoke = revoked (`GET /admin/audit`). A hold has no line. `ledger_line_push` (v10)
remembers what went out; due = unmarked transactions written at or after (newest mark − 10 min), so a
transaction that commits late still goes; marks older than that plus a day are pruned. **Gotcha:** a server
clock set back by more than 10 minutes hides the transactions written meanwhile from the push (GET /v1/ledger
still shows them; deleting the marks re-pushes everything harmlessly). The app reads the same lines at
`GET /v1/ledger?limit=N&before=<next>` (the caller's own only, newest first).

## Moderation (E22.6, minimum)

- **Before a job**, in this order: account on hold → 403 `account_on_hold` (also for `POST /v1/brain/tasks`
  and the relay replies of a brain task already running, which is stopped); the prompt screen of the
  prompt **and the negative prompt** (`src/moderation/screen.ts` over `moderation/denylist.json`,
  `GATEWAY_DENYLIST`; free) → 422 `content_refused` with `category` (`csam`, `csam_suspect`, `deny`,
  `moderation`) and `case`, never the matched word; the job's own free checks (closed territory, the
  moderation cooldown); then the external moderator (`ModerationHook`, paid per call; none wired by
  default; it gets the negative prompt apart from the prompt) → 422, or 503 `moderation_unavailable` when
  it cannot answer. Nothing is reserved and no job row is written. Prompts with control characters other
  than tab and line breaks are 400 `invalid_params`.
- **CSAM policy**: a hard phrase; a word about a minor and an **unambiguous** explicit word ("porn",
  "nudity", "без одежды", "kiyimsiz") in one clause or within 12 words; a word about a minor and an
  **ambiguous** nudity word ("nude", "naked", "topless", "голый", "обнажённый", "yalang'och" — also
  «bare») at most 3 words apart in one clause → the case keeps the prompt (and the negative prompt) as
  evidence, the account goes on hold (its running brain tasks are stopped), the owner gets a critical
  alert (sent without holding up the 422). Exceptions for the literal senses ("голые стены", "голыми
  руками", "yalang'och daraxtlar", "naked branches", "bottle nipple", "topless convertible"). A minor and
  a sexual or nudity word farther apart, a suggestive word, or a negative prompt that removes clothing
  from a prompt about a minor or adults from an explicit prompt (or holds a hard phrase) → refused, a case
  with the texts, no hold. Explicit words in a negative prompt are normal ("nsfw, nude" keeps a clip
  clean). Spelling tricks undone: NFKC, invisible characters, accents and combining marks, possessive
  's, Cyrillic/Greek/Latin look-alikes (also whole words), leetspeak, spaced-out and repeated letters.
  Ages under 18: digits or spelled-out numbers (EN, RU, UZ) before an age word, "aged 12", "в возрасте
  12", "двенадцатилетняя"; not after tens ("twenty two") or before "ago"/"назад". A negator right before
  the word ("no nudity", "без") cancels it; one further away or behind a comma does not; the Uzbek
  negations ("-siz" on the stem, "... emas", "... yo'q") apply to Uzbek words only.
- **Review**: `GET /admin/moderation/events[?status=&category=&since=]`, `GET /admin/moderation/events/:id`
  (with the retained prompt and negative prompt), `POST /admin/moderation/events/:id/review` `{ status:
  confirmed | false_positive | reported | closed, note?, reportRef?, preserve?, releaseHold? }`; `GET
  /admin/moderation/holds`, `POST|DELETE /admin/users/:id/hold`. Evidence of a reviewed case the owner
  did not preserve is purged after `GATEWAY_MODERATION_RETAIN_DAYS` (90) by the daily `moderation.purge`;
  an open case and the case an account is held by keep it; preserved evidence (`confirmed`, `reported`)
  stays until the owner sets `preserve: false` (№312).
- **Providers**: a moderation refusal at submit (BytePlus `…SensitiveContentDetected`, fal
  `content_policy_violation`, Gemini safety reasons) is `ProviderError("content_blocked")`: the job ends
  `content_blocked` with its credits back and is **not** sent to the next provider; a blocked result
  (also fal's `has_nsfw_concepts`, a fal status whose `error_type`/`error` is a policy violation, a Veo
  operation stopped for "usage guidelines") settles as `content_blocked` too. Both are `provider_block`
  cases and count towards the moderation cooldown, as do the screen's refusals.
- **Not covered yet**: images given to image-to-video (no hash database access yet, 14 §4.12),
  prompts in other languages on our own GPUs (an external moderator closes it), output moderation of our
  own GPUs, complaints and the takedown process, repeat offenders by the rights journal (February); a
  deny list is a keyword screen: paraphrases without any listed word pass it (the provider's moderation
  and, on our GPUs, the external moderator are the next layers).
- **Owner actions** (approving an over-cap site grant, lifting a CSAM hold, a false positive) take the
  static admin bearer of `GATEWAY_TOKENS`, not the per-operation passkey of the site's admin (К0b): keep
  that token on the owner's machine only (not in scripts or CI) until the site carries these approvals
  with a passkey and the gateway only follows them (№317, handoff to stream 7).

## Server-side check of delivered files (E1.3)

`GATEWAY_GEN_CHECK=craft` turns it on (needs FFmpeg and the built `dist/main/craft`; `/health` warns
when it is off with live providers). It follows «The worker's protocol» of
`src/craft/docs/generation-check.md` (stream 4). A captured job of a checked kind gets `check_status =
pending` and a queue job `job.check`: the result is downloaded to a private folder
(`src/check/download.ts`: https only, every resolved address public, the connection pinned to the
checked address, redirects re-checked, a size cap), step 1 of `scripts/craft/check-generation.mjs` runs
on it with the served spec, the attempt, the refund policy, the free regenerations left,
`--prompt-file` (the prompt in the private folder, never argv) and `--blind-frames`, and the decision is
**stored before it is applied** (a retry re-applies it; every step is idempotent). A Veo result
(`video.uri` on the Gemini API) is downloaded with `x-goog-api-key`, sent only to
`generativelanguage.googleapis.com` itself, never to a redirect target:

| Decision | `check.status` | Money |
|---|---|---|
| accept | `accepted` | charged |
| keep-out | `keep_out` | charged (warned by the linter, metric below the threshold); when the refund policy alone held the refund back (`decision.shadowRefund`, a metric code not enabled yet) the code is kept as `check.result.shadow`: a person's verdict exports it from `GET /admin/checks/cases` with `action: "shadow"` — never sent, and outside the precision of sent refunds |
| blind-check | `blind_pending` | charged until the blind judge answers: the cloud brain (stream 5) takes the judge's Messages API body (frames inside, never the findings) from `GET /v1/jobs/:id/check` and posts the answer as it came back to `POST /v1/jobs/:id/check/blind` `{ answer }` (or `{ unavailable: true }` after its retries; `{ flagged: [...] }` for a person); step 3 (`--decide`) decides. No strip could be rendered → `--blind-unavailable` at once; no answer within 24 h → the sweep decides with `--blind-unavailable` and deletes the waiting request: kept out, no refund |
| refund | `refunded` | `reportDefect` (the auto-refund list and precision policy) |
| regenerate | `regenerated` | refund + one regeneration: attempt 2, key `regen:<jobId>`, same model and parameters, the original route by country codes; premium models only, `GATEWAY_FREE_REGENERATIONS_PER_MONTH` a month |
| no verdict | `unchecked` | charged (download refused or gone, environment failure, not built; a crash or any other error is retried by the queue, and its last attempt ends here; the `checks.sweep` restarts a stale check at most 3 times) |

**On the gateway's server** (deploy, handoff to stream 7's `site/deploy`): `GATEWAY_GEN_CHECK=craft`
needs the desktop repository's `scripts/craft/check-generation.mjs` (`GATEWAY_GEN_CHECK_SCRIPT`), a
built `dist/main/craft` next to it (`npm ci && npm run build:main` in that checkout; the script never
compiles at work time) and `ffmpeg`/`ffprobe` on PATH. Check before the beta relies on auto-refunds:
`node scripts/craft/check-generation.mjs` prints its usage (exit 2), not exit 4 (`not built`).

The job view carries `check: { status, intoProject, reason, codes, regeneratedAs }`, `attempt`,
`regenerationOf`, `regeneratedAs`. A person's verdict on a clip (`POST /admin/checks/:id/label` `{ human:
defect | not-defect | unsure }`) feeds `GET /admin/checks` (the measured precision of automatic refunds,
«unsure» left out, and the misses) and `GET /admin/checks/cases` (JSON lines: the refund cases of stream
4's `scripts/craft/accuracy-report.mjs --refunds`, which yields `RefundPolicy.metricPrecision`).

## Owner-local mode (`src/owner-local.ts`)

The owner's own generator, started by the desktop app (stream 5) as `node gateway/src/owner-local.ts`.
It is a separate entry: `loadConfig`'s production rules (live needs Postgres, dev tokens) never apply to
it, and no production variable leaks in (the config is built from a clean environment).

| Variable | Meaning |
|---|---|
| `GATEWAY_OWNER_TOKEN` | bearer token of the one user, `owner` (≥ 32 printable characters, no spaces) — required |
| `GATEWAY_OWNER_DATA` | folder: PGlite in `pglite/`, fal results cached in `outputs/`, `owner-local.lock` (one gateway per folder) — required |
| `GATEWAY_PORT` / `GATEWAY_HOST` | 0 (any free port) / 127.0.0.1; a non-loopback host is refused |
| `FAL_KEY` | fal models only with it; deleted from the process environment (and the entry's copy) at start, then held only by the fal adapter's closure and the output redaction filter — never in the settings or the config; redacted before any provider message is cut, and out of every log line |
| `GATEWAY_COMFYUI_URL` | ComfyUI on the owner's GPU, loopback only; `GATEWAY_COMFYUI_DRY_RUN=1` prints its requests instead |
| `GATEWAY_OWNER_DAILY_USD` | 5: one daily cap over all providers together (a SpendLimits pool); ComfyUI jobs cost $0 and are never refused by it, even once a settle overshot the cap |
| `GATEWAY_OWNER_MOCK=1` | mocks for every provider (and ComfyUI): no network, no key used |
| `GATEWAY_OWNER_GEO` | UZ: declared and IP location of the owner — routing (E6.5) and the licence checks still apply |
| `GATEWAY_OWNER_FAL_URL` | tests only: a loopback fake of fal's queue API; refused (exit 2) unless `GATEWAY_OWNER_TEST_HOOKS=1` |

- stdout carries one line, `{"gargonaGateway":"ready","port":N}`; all logs go to stderr with the token and the key redacted.
  Exit: stdin closes (the app's pipe), SIGINT or SIGTERM → 0; a refused setting → 2 before any listening.
- One gateway per data folder: `<GATEWAY_OWNER_DATA>/owner-local.lock` holds the pid (PGlite is one process per
  directory). A second start while that process lives → exit 2 ("another owner gateway (pid N) uses this folder");
  a lock whose process is gone is replaced; the lock is removed on close and on process exit. The app restarting
  within the 15 s exit grace of the previous gateway should retry after it exits.
- Requests whose Host is not a loopback name get 403 (DNS rebinding); every route but `/health` needs the token.
- Billing: `owner-daily:<UTC day>` grants 100 000 bonus credits valid through the next day (bookkeeping only).
- Files: job views carry `<origin>/v1/jobs/<id>/output/0`; that route streams ComfyUI's `/view`, a fal result
  downloaded once through the checked https fetcher, or a 1×1 PNG for a mock image (other mock kinds: 404).
- The prompt screen, the CSAM policy (hold + case) and the provider-block cooldown are the production ones.
  There is no admin token, so a hold on `owner` stays until the data folder is replaced (decision 58).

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

## Решения спринта 3 (поток 6)

Пункты 28–52 записаны в заметку «13 Решения по умолчанию» под №294–№318 (пункт N → №N+266); в коде и здесь — эти номера.

28. **Модерация до резерва** (№294): удержание аккаунта → список запретов → внешний модератор; отказ — 422 `content_refused` без указания слова, ничего не резервируется и строки задачи нет. Список — файл `moderation/denylist.json` (EN, RU, UZ), загрузка с проверкой.
29. **CSAM: два уровня** (№295). Сильный (жёсткая фраза; слово о несовершеннолетнем и откровенное слово в одном предложении или ближе 12 слов) — отказ, доказательство (текст запроса), удержание облака и мозга, тревога владельцу. Слабый (порознь, или «suggestive»-слово) — отказ и случай без удержания. Отрицание действует только непосредственно перед словом.
30. **Доказательства — 90 дней**, если владелец не сохранил их (`confirmed`/`reported`); `false_positive` снимает удержание, поставленное этим случаем (№296).
31. **Отказ модерации поставщика при отправке — не переход к следующему поставщику** (№297): `content_blocked`, кредиты назад, счётчик паузы модерации. Отказы списка запретов тоже считаются в паузу.
32. **Наши GPU без модерации поставщика** (№298): пока поставщик модерации не выбран (04), их промпты защищает только список запретов, `/health` предупреждает; интерфейс внешнего модератора готов (`ModerationHook`), при его сбое — 503, а не пропуск.
33. **Возврат за брак шлёт только воркер шлюза по своей копии** (№299; 13 №188): скачивание только с публичных https-адресов с закреплённым адресом соединения; решение сохраняется до движения денег; отсутствие вердикта — никогда не возврат.
34. **Автоматическая перегенерация — только премиум** (04 §6.2), с месячным лимитом на аккаунт `GATEWAY_FREE_REGENERATIONS_PER_MONTH` = 10 (заглушка до цен 22.11); пользователь платит один раз — за перегенерацию; вторая с браком — возврат (№300).
35. **Слепой судья — по протоколу воркера потока 4**: шаг 1 с `--blind-frames`, тело запроса Messages API (кадры внутри) ждёт в `check_blind`, вызов делает облачный мозг (поток 5) через `GET /v1/jobs/:id/check` и `POST /v1/jobs/:id/check/blind`; шаг 3 — `check-generation.mjs --decide`; нет ответа или полосы — `--blind-unavailable` (без возврата). Правила в шлюз не копируются (№301).
36. **Выдачи сайта — только тянет шлюз** (№302): контракт v1 (`/api/license/credit-grants`, тот же секрет, что у списка отзыва), `synced_at IS NULL` как очередь, отзыв обнуляет `synced_at` (без сравнения времени — отзыв в ту же миллисекунду не теряется). Второй замок — потолки шлюза (1 000 в выдаче, 6 000 в месяц) с решением владельца.
37. **Отзыв выдачи гасит остаток в `sys:revoked`**, и кредиты задачи, державшей их, при освобождении тоже уходят туда, а не в «льготную» выдачу (№303). Операция журнала — `expire` с `meta.reason = "revoked"` (виды операций — CHECK версии 1).
38. **Отзыв токенов — по маршруту сайта `GET /api/license/revocations`** (поток 7: полный снимок, подпись ключом лицензий); шлюз верит только подписанной части и правилу сайта `iat ≤ before`. При недоступном сайте или неподписанном списке шлюз пускает по выданным токенам (как приложение без сети) и предупреждает в `/health` (№304). Список — в базе, каждый процесс перечитывает его раз в 15 с.
39. **Опрос поставщика — атомарный захват** (№305; найдено повторной проверкой): N одновременных `GET` или отмен одной задачи раньше все опрашивали поставщика (проверка интервала была «прочитать, потом сравнить»); теперь условный `UPDATE` — опрашивает один.
40. **Команда Seedance со значением через `=` или `:`** (`--duration=12`, `--ratio:21:9`) вырезается целиком (№306; найдено повторной проверкой): промпт только из таких команд — снова 400 до резерва, а не мусор «=12» поставщику.
41. **Клейм `region` сайта — профиль региона** (`std`/`ru_by`), а не ISO-код; шлюз хранит его отдельно (`regionProfile`) и не читает как заявленный регион (№307).

## Решения по ревью спринта 3 (поток 6)

42. **Два вида слов о наготе** (№308). Однозначные («porn», «nudity», «без одежды», «kiyimsiz») — удержание при слове о ребёнке в том же предложении или ближе 12 слов, как раньше. Многозначные («nude», «naked», «topless», «голый», «обнажённый», «yalang'och» — по-русски и по-узбекски часто «голые стены», «голые деревья») — удержание только если слово о ребёнке не дальше 3 слов в том же предложении; дальше — отказ и случай на разбор без удержания. Буквальные значения — в исключениях списка («голые стены», «голыми руками», «обнажённый меч», «yalang'och daraxtlar», «naked branches», «bottle nipple», «topless convertible»). Цена ошибки разная: ложное удержание отключает человека и будит владельца, а пропуск ловит модерация поставщика или внешний модератор.
43. **Negative prompt тоже проверяется** (№309). Откровенные слова в нём нормальны («nsfw, nude» — так делают ролик чистым). Отказ и случай на разбор (без удержания): одежда в negative prompt при слове о ребёнке в промпте; взрослые в negative prompt при откровенном промпте; жёсткая фраза в negative prompt. Термины владельца (`deny`) — отказ. Доказательство хранит оба текста; внешний модератор получает negative prompt отдельно, чтобы не принять «nude» за просьбу.
44. **Порядок проверок** (№310): удержание → бесплатный список запретов → закрытая территория и пауза модерации → платный внешний модератор. Случай CSAM записывается и во время паузы; люди в паузе и в закрытых регионах не стоят ни одного вызова модератора.
45. **Узбекские отрицания — только для узбекских слов** (№311): «-siz» — только как суффикс к найденной основе (не к термину, который сам на «-siz», как «kiyimsiz»), «emas», «yo'q» — только после слова и не как отрицание перед ним; запятая, скобка, косая черта и тире с пробелами — граница, через которую отрицание не действует. Списки в `denylist.json` размечены по языкам (`en`, `ru`, `uz`).
46. **Доказательства CSAM** (№312): открытый случай и случай, по которому держится удержание, не стираются никогда; разобранный без сохранения — через 90 дней; сохранённый (`confirmed`, `reported`) — пока владелец не снимет `preserve`, по умолчанию бессрочно, минимум — столько, сколько требует орган, принявший сообщение (сверить с юристом по праву Узбекистана; передача — юрист, E9.7).
47. **Удержание останавливает и уже идущий мозг** (№313): процесс, где идёт задача, отменяет её при постановке удержания; любой процесс отвечает 403 на relay такой задачи и отменяет её. Тревога владельцу не задерживает ответ пользователю.
48. **Проверка ролика не зацикливается** (№314): промпт передаётся файлом `--prompt-file` в личной папке задачи; управляющие символы (кроме табуляции и переводов строк) в промпте и negative prompt — 400; на последней попытке очереди любая ошибка (не только описанные протоколом) даёт `unchecked`, а принятое решение с уже сделанным возвратом — `refunded`; свип перезапускает зависшую проверку не больше 3 раз; слепая проверка без ответа 24 часа решается как «ответа нет» (вне проекта, без возврата), запрос с кадрами удаляется.
49. **Ролик Veo скачивается с ключом только у самого Gemini API** (№315): `x-goog-api-key` уходит лишь на `generativelanguage.googleapis.com` (точное совпадение, только https), на адрес редиректа — нет. Без этого каждый ролик Veo заканчивал бы проверку `unchecked` (HTTP 403).
50. **Список отзыва нельзя откатить повтором** (№316): список старше сохранённого — отказ; подписанный дольше 10 минут (+60 с) — отказ. Пока сайт публикует `before` в секундах, токен, выданный в ту же секунду, что и отзыв, считается отозванным (правило сайта); с `beforeMs` в списке и `iat_ms` в токене шлюз сравнивает миллисекунды (предложение потоку 7).
51. **Действия владельца на шлюзе — пока статический админ-токен** (№317): одобрение выдачи сверх потолка, снятие удержания CSAM, «ложное срабатывание». Это не passkey на операцию (К0b); до тех пор, пока сайт не передаёт такие решения с подтверждением passkey (а шлюз только исполняет), токен хранится только на машине владельца — не в скриптах и не в CI.
52. **Возраст прописью** (№318): числа 1–17 словами (EN, RU, UZ) перед словом возраста, «aged 12», «в возрасте 12», слитные «двенадцатилетняя»; после десятков («twenty two», «двадцать два», «o'n sakkiz») и перед «ago»/«назад»/«oldin» — не возраст. Голое «yosh» после числа прописью не возраст («bir yosh ayol» — «молодая женщина»).

## Решения спринта 4 (поток 6)

53. **Решения владельца — passkey на сайте** (24 §4.10, заменяет №317): с `GATEWAY_OWNER_DECISIONS=site` снятие удержания, одобрение выдачи сверх потолка, «ложное срабатывание» / закрытие случая / снятие сохранения доказательств и ручная выдача кредитов (`POST /admin/grants` — это деньги) делаются только подписанным решением с сайта; статический токен получает 403 `passkey_required`. Подтвердить или передать случай (`confirmed`, `reported` — доказательства и удержание остаются) и отклонить выдачу токен по-прежнему может: это только ужесточает. Без переменной (по умолчанию `token`) всё как раньше; на live /health предупреждает.
54. **Решение проверяется полностью и применяется один раз**: подпись текущим или следующим ключом лицензий (по `kid`, без `kid` — отказ), `typ`, `aud`, `iss`, срок и жизнь ≤ 24 ч; jti — один раз навсегда (и отклонённое «не ожидает» расходует jti); ref должен ещё ждать: ref удержания содержит момент его начала, так что решение по старому удержанию не снимет новое. Ошибка проверки — всегда `rejected` (не повтор), сбой базы — повтор на следующем такте.
55. **Снимок ожидающего — без доказательств**: только вид, ref, id пользователя сайта, время и короткая сводка (категория, правило, модель); промпт, negative prompt и хэш даже не читаются. В снимок идут открытые случаи `csam` и `csam_suspect`, удержания, выдачи в `review`.

56. **Owner-local — отдельный вход** (`src/owner-local.ts`), не режим `index.ts`: запрет «live без Postgres» остаётся для боевого шлюза, а владелец работает на PGlite в своей папке. Конфиг собирается из чистого окружения; ключ fal живёт только в замыкании адаптера (в конфиге `keys.fal = null`), из `process.env` удаляется, в stdout/stderr вырезается, в тексты ошибок поставщика не попадает (`redactKey` в `providerFetch` и в статусах fal); fal больше не следует редиректам.
57. **Дневной потолок владельца — один на всех поставщиков** (`SpendLimits` с `pool`: все траты пишутся в строку `owner`), а не по $5 на каждого: иначе с ключами BytePlus/Google потолок умножился бы. ComfyUI стоит $0 и потолку не мешает.
58. **CSAM в owner-local**: политика и удержание те же, что в бою; админ-токена нет, поэтому снять удержание с «owner» нечем — только новая папка данных. Это сознательно (политика не ослабляется); если владелец решит иначе — снятие через тот же passkey на сайте (контракт §3), не через токен.
59. **ComfyUI регистрируется только в owner-local**: провайдер `comfyui`, его снимок и модели `local.*` добавляются в реестр в памяти (`ownerRegistry`), файлы `registry/*.json` и `registry:check` их не видят. Лицензии — из реестра (Wan 2.2 и Qwen-Image — `apache-2.0`, `serverRegion` = страна владельца). ACE-Step (музыка) — только шаблон: его лицензии в реестре нет.
60. **Файлы выдаёт сам шлюз владельца** (`/v1/jobs/:id/output/:n`): ComfyUI без авторизации и только на loopback, поэтому его адрес клиенту не отдаётся; результат fal скачивается один раз (только публичные https, как у проверки E1.3) и дальше отдаётся из `outputs/`.
61. **E6.5: профиль `ru_by` не маршрутизирует** (23 §2.1: оси независимы): маршрут решают заявленная страна (клейм `country` лицензии) и IP. Замена показывается заранее — в каталоге `substitute.note` (текст (д)) рядом с ценой; задача с заменой несёт `substituteOf`, паспорт — `substitutedFrom` и текст (д).
62. **«Закрыто» закрывает и облачный мозг**: задача мозга с закрытой территории — 403 `region_closed` до потока (ничего не удержано, ничего не записано), а не «регион недоступен» с текстом: иначе после R2.5 её взял бы мозг на открытых моделях.
63. **Строки журнала (K2) выводятся из проводок, а не хранятся отдельно**: строка — проводки на системных счетах одной транзакции, поэтому суммы строк совпадают с аудитом до кредита (и до цента в USD). Одна строка на (транзакция, вид, корзина): списание из двух корзин — две строки, оптовая цена делится пропорционально, остаток — последней. `wholesaleUsd` — только у API-моделей (фактическая стоимость у поставщика из `jobs.cost_micros`); у наших моделей не показывается (04 §4.4), у мозга — пока нет. Суммы USD — модули, знак в `credits`.
64. **Отметки отправки вместо курсора** (`ledger_line_push`): курсор по времени терял бы транзакцию, закоммиченную позже более новой (две задачи на Postgres); окно 10 минут + отметки это ловят. Строки пользователя, которого сайт не знает (тестеры со статическим токеном), сайт отбрасывает с 204 — иначе один такой блокировал бы всех.
65. **Ключ сначала вырезается, потом обрезается** (ревью s6): текст ответа поставщика сперва проходит `redactKey`, и только потом режется до 300/200 символов — ключ на границе среза иначе терял бы хвост и не совпадал. Тест: ключ со смещения 290 в 400-символьном теле, ни одного 8-символьного куска ключа в ошибке, строках задач и журналах.
66. **`site` — режим решений по умолчанию, где он возможен**: при настроенных синхронизации с сайтом и ключах лицензий `GATEWAY_OWNER_DECISIONS` по умолчанию `site` (passkey заменяет №317); `token` — только без них или явно (с предупреждением в `/health`).
67. **Под passkey — только то, что видит сайт**: в режиме site токену закрыты закрытие / false_positive / снятие удержания / сброс улик лишь для случаев CSAM (любого статуса) и случая, по которому держат аккаунт. Случаи deny / external / provider_block сайт не получает — их по-прежнему закрывает токен (иначе их не закрыл бы никто). Пробел: улики подтверждённого токеном случая CSAM сейчас не может освободить никто — расширение §3 (`csam_evidence` / `evidence_release`) передано потоку 7 на спринт 5; до тех пор улики хранятся (это строже, не мягче).
68. **Один шлюз владельца на папку данных**: `owner-local.lock` с pid (`wx`); живой pid → отказ (код 2), мёртвый — замена; снимается при close и выходе процесса. PGlite — один процесс на каталог, второй испортил бы журнал и лимит $5.
69. **$0 никогда не упирается в лимит**: резерв 0 микродолларов (ComfyUI) проходит и после перерасхода пула, остаток в ответе не уходит ниже 0.
70. **`GATEWAY_OWNER_FAL_URL` — только с `GATEWAY_OWNER_TEST_HOOKS=1`**: иначе отказ (код 2), чтобы ключ fal никогда не ушёл по http на чужой адрес. `FAL_KEY` больше не лежит в `OwnerSettings` (там `fal: boolean`): ключ идёт из окружения прямо в замыкание адаптера, копия окружения после старта очищается.
71. **`ourUsd` округляется один раз на транзакцию**: цена транзакции в центах (целые микродоллары, половина вверх) делится по строкам корзин пропорционально, остаток — последней; так суммы строк совпадают с ценой при любой цене кредита (шаг 0.0001), не только $0.01.

## Not done yet

Provider webhooks (the queue polls); storage of results in R2 / re-hosting (E6.2: results are measured
and checked where the provider keeps them); output moderation of our own GPUs and the choice of a
moderation provider (04); complaints, takedown and repeat offenders (E22.6, February); hash matching of
input images (14 §4.12); the blind judge's call itself (stream 5 calls `POST /v1/jobs/:id/check/blind`);
the user's «брак» button on premium models (04 §6.2); sanctions screening of LTX-2 buyers; H3 `outputsRestrictedOutsideTerritory`
(recorded, not enforced); the weekly snapshot hash check (23 §3.13); the site's side of the owner's passkey decisions (stream 7: contract §3)
and of the ledger lines (contract §4; until then the push is recorded as 404 and everything goes out once the route is served);
the site's `country` claim in licence tokens (without it a licence user has no declared country and nothing routes until the
account row is set); `wholesaleUsd` of cloud-brain lines;
Veo's allowed lengths (4/6/8 s)
against our 5 s price; the server-side machine binding (`fph`); recovering a job a lost submit answer may
have created (no provider gives us a client reference to look it up by; journaled as `submit_unknown`); feeding provider spend
into stream 5's SpendMonitor (E22.3); lists that could not be verified on 2026-10-18 — MiniMax (the terms page needs JavaScript),
Kling (its user policy names no countries; the API contract is separate), Lava (payments), and
whether Seedance / Seedream are BytePlus "Restricted Models" with narrower lists (model cards, E9.14); the Anthropic list must be
re-checked on 2026-11-12, when the new policy takes effect.
