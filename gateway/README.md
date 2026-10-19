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
- **Каталог «Спиры» (спринт 5a): все модели стратегии** — видео, картинки, голос, музыка, звуковые эффекты (`sfx`) и 3D, цена за единицу с открытой наценкой (раздел «Каталог Спиры: цены 19.10» ниже). Непроверенные модели (`unverified`) видны и работают только в вашем owner-local.
- **Загрузки для «картинка → видео», правок, референсов и первого/последнего кадра** (`POST /v1/uploads`, бесплатно, живут 24 ч): тип файла проверяется по содержимому, лимиты 20 / 50 / 200 МБ. Каждый файл до сохранения и ещё раз перед генерацией сверяется со списком хэшей (`GATEWAY_INPUT_HASHLIST`) по той же политике CSAM, что и промпты. На сервере нужны три переменные вместе: `GATEWAY_UPLOAD_DIR` (папка), `GATEWAY_PUBLIC_URL` (адрес шлюза снаружи, https) и `GATEWAY_UPLOAD_SIGNING_KEY` (≥ 32 символов) — поставщик забирает файл по подписанной ссылке на час. В owner-local файл до 5 МБ уходит прямо в запросе, больше — отказ без списания.
- `/health` показывает базу, вход по лицензии, мозг, очередь и возраст снимков (старше 30 дней — предупреждение).
- Живые вызовы поставщиков только с `GATEWAY_PROVIDERS=live` и ключами; у каждого поставщика дневной лимит трат (`providers.json`, переопределение `GATEWAY_DAILY_LIMITS`).
- **Свой генератор у вас на компьютере** (owner-local): `npm run owner-local` с `GATEWAY_OWNER_TOKEN` (≥ 32 символов) и `GATEWAY_OWNER_DATA` (папка базы и готовых файлов). Слушает только 127.0.0.1, пользователь один — «owner», счёта нет: каждые сутки сам себе выдаёт бонус-кредиты, а настоящие деньги ограничены одним дневным потолком на всех поставщиков вместе (`GATEWAY_OWNER_DAILY_USD`, по умолчанию $5). fal — только с `FAL_KEY` (ключ не печатается, не пишется в журнал и в базу); ComfyUI на вашей RTX 5080 — `GATEWAY_COMFYUI_URL=http://127.0.0.1:8188` (что скачать и как запустить — `infra/comfyui/README.md`); `GATEWAY_OWNER_MOCK=1` — всё на заглушках. Список запретов и политика CSAM включены и здесь. Приложение (поток 5) запускает его само и ждёт строку `{"gargonaGateway":"ready","port":N}`.
- **Любая модель fal у вас дома (`fal.any`, только owner-local)**: с `FAL_KEY` шлюз показывает весь каталог fal (`GET /v1/owner/fal/models`), поля любой модели (`/schema`) и цену до запуска по оценке самого fal (`POST /v1/owner/fal/estimate`) — без наценки, 1 кр. = $0,01 вашего ключа; задача — `model: "fal.any"` с `falEndpoint` и `falInput`. Считается в тот же дневной потолок $5. На боевом шлюзе этого нет совсем (условия fal запрещают открывать их API пользователям): маршруты — 404, модель — неизвестна. Модели, которые fal считает по времени работы («compute seconds»), не запускаются: цену заранее не узнать.
- RunPod (E6.3): `npm run runpod:endpoint` проверяет настройки эндпоинта и печатает запросы для RunPod; `npm run runpod:measure` — замер G2 (без ключа и `--live --yes --max-usd` — только план, код выхода 2 при попытке живого запуска).

## Layout

| Path | What |
|---|---|
| `registry/groups.json` | territory groups (`@EU`, `@UA_ANTHROPIC_EXCLUDED`, …) |
| `registry/providers.json` | providers and connectors: role, dated snapshot ids, `closesTerritory`, daily limit, adapter |
| `registry/snapshots/*.json` | one file per check: allow/deny list, verification, excluded regions, pending countries, KYB flag, confirmed facts, source |
| `registry/staged/*.json` | checked snapshots waiting for activation (not loaded): the confirmed Anthropic list |
| `registry/licences.json`, `registry/models.json` | model licences with territory clauses; logical models, prices, offerings |
| `src/registry/` | loader with validation (inputs, pricing, the 04 §4.2 floor at the most units), `routeOk`, closed territories, licence checks, the table; `price.ts` — priceFor (contract A2, mirrored in `cloud/brain/src/cloud-head.ts`, one fixture table `test/fixtures/price-cases.json` for both) |
| `src/ledger/ledger.ts` | grant → reserve → capture / release / refund, expiry, subscription renewal, revoke (site), audit |
| `moderation/denylist.json`, `src/moderation/` | E22.6: the prompt screen (deny list), the input screen of uploads (`hashes.ts`: exact SHA-256 list; the media-moderator hook), holds, cases and the owner's review, the external-moderator hook |
| `src/uploads/` | contract A4: `POST /v1/uploads` (magic-byte sniffing, caps, one upload per user and digest), a job's uploads (owner, expiry, kind, inline size), signed provider links / data URIs, the sweep |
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

## Uploads: media inputs of jobs (contract A4, `src/uploads/`)

- **`POST /v1/uploads`** (users): the raw file, `Content-Type` image/png | jpeg | webp, audio/mpeg | wav,
  video/mp4 | webm, and `X-Content-Sha256` (hex) → `201 { uploadId: "upl_…", mime, bytes, expiresAt }`.
  The type comes from the magic bytes (`sniff.ts`) and the header must agree; caps 20 / 50 / 200 MB
  (a `Content-Length` over the cap is refused before the body is read, a chunked body is stopped at the
  cap). Refusals are `400 invalid_upload` with `reason` (`type`, `magic`, `too_large`, `empty`,
  `sha_required`, `sha_mismatch`) and keep nothing: the bytes stream into `<dir>/.tmp/…part`, which is
  removed. The same file of the same user is the same upload (`200`, its 24 h renewed); another user's
  upload is 404 everywhere (`GET /v1/uploads/:id`, jobs). Uploads are free. An account on hold gets 403,
  a closed territory 403 `region_closed`, a full quota (200 live files or 2 GB per user) 429 `upload_quota`,
  a gateway without an upload store 503 `uploads_unavailable`.
- **Input screen before anything keeps or sends the file**: the input hash list (`GATEWAY_INPUT_HASHLIST`,
  exact SHA-256, `moderation/hashes.ts`) and a media moderator when one is configured (`MediaModerationHook`,
  asked once per file: `uploads.screened_by`). A hit is the prompt screen's policy: 422 `content_refused`
  (`input: true`), a case (`source: input_screen`, the digest in `promptSha256`, never the file), `csam` →
  account hold and the owner's critical alert; `deny` / moderator flags count towards the cooldown. A job
  screens its uploads again (the list may have grown); a hit then drops the upload.
- **A job's uploads** (`imageUpload`, `endImageUpload`, `refUploads`, `audioUpload`, `videoUpload`), all
  before the hold: the caller's own and alive (404 `upload_not_found`, 410 `upload_expired`, with `field`),
  of the param's kind (400 `invalid_params`), on the owner's gateway ≤ 5 MB (413 `input_too_large_local`) →
  the input screen → the addresses. Only adapters that place media (`ProviderAdapter.media`: fal, mocks)
  are candidates; fal puts every medium in its family's documented field (`FAL_MEDIA_FIELDS`) or refuses
  the job (never a silent drop). The job row keeps the ids; an idempotent replay returns its job even
  after the upload expired.
- **How a provider reads the file**: the server signs a link on `GATEWAY_PUBLIC_URL` —
  `/v1/uploads/<id>/<exp>.<HMAC-SHA256>` (≤ 1 h, `GATEWAY_UPLOAD_SIGNING_KEY`), served without a bearer
  token; a tampered, foreign or longer-lived signature is 403 `forbidden`, an old one 403 `link_expired`.
  The owner-local gateway (loopback: fal cannot reach it) sends a data URI instead. Links and data URIs are
  built per submit, never stored; provider texts are cut with `redactMedia` like the key. **Caddy**: the
  path of `GET /v1/uploads/<id>/<sig>` is a bearer for up to an hour — keep it out of the access log
  (`log_skip` for that path, or a filter that cuts the last segment).
- **Sweep**: `uploads.sweep` (hourly) deletes rows and files past their 24 h, temporary files of
  interrupted uploads and files without a row older than an hour.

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
- **Inputs**: uploaded files are screened by the exact input hash list and, when configured, a media
  moderator (see «Uploads»). **Not covered yet**: perceptual hash matching of input images (PhotoDNA and
  the like need database access, 14 §4.12; an edited copy of a listed file passes the exact list),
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
| `GATEWAY_OWNER_FAL_API_URL` | tests only: a loopback fake of fal's Platform APIs (models, pricing, estimate); the same rule (№425) |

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

## Owner-local: any fal endpoint (`fal.any`, contract A5, `src/owner/fal-any.ts`)

Only the owner's own gateway, on the owner's own `FAL_KEY` (fal ToS 4(b)(2): fal's API is never exposed to
end users). The normal gateway answers every `/v1/owner/*` path with 404 before it reads the token, and
`fal.any` is `unknown_model` there; on owner-local without `FAL_KEY` the routes and a `fal.any` job answer 503
`fal_not_configured`.

| Route | Answer |
|---|---|
| `GET /v1/owner/fal/models?q&category&status&cursor&limit` | `{ models: [{ endpointId, displayName, category, description, status, tags, thumbnailUrl, unverified? }], nextCursor, hasMore }` — fal's `GET /v1/models`; limit 1–50 (default 20); cached 10 min per query; `unverified`: fal only echoed the id |
| `GET /v1/owner/fal/schema?endpointId=` | `{ endpointId, inputs: [{ name, type, required, default, enum, min, max, exclusiveMin?, exclusiveMax?, description, fileKind }], outputKind }` — fal's `GET /v1/models?endpoint_id=…&expand=openapi-3.0`, simplified; cached 1 h |
| `POST /v1/owner/fal/estimate { endpointId, input }` | `{ unitPriceUsd, unit, units, totalUsd, credits }` — fal's price per unit (`/v1/models/pricing`, cached 1 h), the units counted from the input, fal's own total (`/v1/models/pricing/estimate`), credits = ceil(total / creditUsd), at least 1 |
| `POST /v1/jobs { model: "fal.any", params: { falEndpoint, falInput }, maxCredits }` | a job like any other; its kind comes from the endpoint's output |

- **Schema**: `type` is `string | number | integer | boolean | enum | file | files | object | array`; every key is
  present (null when the schema sets none); `min`/`max` are a number's range, a string's length or a list's
  count; `exclusiveMin` / `exclusiveMax` (present only when true; OpenAPI 3.0's flag or 3.1's bound) make a
  number's bound strict. Fields named `*_url`, `*_urls`, `url`, `file(s)` or with `format: uri` are files; `fileKind` (`image |
  video | audio`, null = any) from the name, else the description. `anyOf` fields (fal's `image_size`: a preset or
  `{width, height}`) show the enum and accept either shape. `outputKind`: `video`, `3d` (model_glb…), `audio` or
  `image` from the response schema; null → a job on it is refused (no file to deliver).
- **A job's checks, before anything is held**: the idempotent replay first (a retry finds its job even without
  the key now); the key (503 `fal_not_configured`); the endpoint id (2–6 segments of `[A-Za-z0-9._-]`), falInput a
  JSON object ≤ 56 KB (under the 64 KB body limit of `/v1/jobs`, so the refusal names the field) with no control or
  bidi characters at any depth; only the endpoint's fields (an unknown one → 400 `invalid_params`, `field:
  "falInput.<name>"`), required ones present, values by type, enum and range (exclusive bounds strict); file fields
  take upload ids only (resolved, kind-checked and screened as in part 2; ≤ 5 MB each and ≤ 20 MB per job, as data
  URIs); no other field may hold a link or an upload id; `sync_mode: true` is refused; **one file per run**: a job
  delivers one file, so `num_images`, `num_outputs`, `num_videos`, `num_samples`, `n`, `batch_size`… must be 1,
  asked or by the endpoint's default (400 naming the field). Then the prompt screen over every text of the input,
  region, cooldown, the media screen, the route (fal, plus the partner's terms for Veo / Nano Banana / Lyria /
  Gemini → google, Kling, MiniMax, OpenAI, ElevenLabs), `maxCredits` → 409 `price_changed`, the hold, the owner's
  pooled cap (503 `daily_limit`).
- **Units of fal's price** (`falUnits`), never a guess below fal's bill: images → the files of the run;
  megapixels → `image_size` (a preset, `{width, height}` or `"WxH"`) or width × height, from the input or the
  schema's default, 2^20 pixels, each image rounded up — no size (an edit or upscale whose output follows its
  input image) → unpriced; seconds → `duration` ("5", "8s", 5), `duration_seconds`, `num_frames / fps`, rounded up;
  minutes → begun minutes; characters / 1000 characters → the text's length; per video / request → 1; every unit
  × the files of the run. Any other count-like integer (`num_*` but a sampler's `*steps`) above 1, or `num_frames`
  above the schema's default on a non-time unit, compute seconds, tokens or a length the input does not give →
  422 `fal_unpriced`: nothing starts without a price.
- **Refusals**: the routes — 404 `fal_not_found`, 400 `fal_refused`, 429 `fal_rate_limited`, 503
  `fal_not_configured`, 502 `fal_unavailable`; jobs — 503 `fal_not_configured` (no key, or fal refused it), 404
  `fal_not_found` (`field: falEndpoint`), 400 `invalid_params`, 422 `fal_unpriced`, 503 `fal_unavailable`; nothing
  is started on any of them. fal's messages are redacted (key, upload addresses) before they are cut to 200
  characters; a platform answer is read up to 8 MB (a larger one is `fal_unavailable`, never parsed).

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

## Каталог Спиры: цены 19.10 (спринт 5a, контракт A)

Цена — за единицу: секунда ролика (вверх до целой), минута трека (начатая), 1000 символов текста, мегапиксель (вверх до целого) или задача; одна задача — одна картинка (`numImages` ≤ 1: задача отдаёт один файл, пока нет многих выходов); кредиты = max(минимум, вверх(единицы × ставка)), 1 кр. = $0,01. Ставка = оптовая цена fal 19.10 × множитель уровня: премиум ×1,5 (никогда ниже ×1,4 при самой длинной задаче), средний API ×1,8–2, наши GPU ×2–4. Загрузчик реестра проверяет и пол, и потолок: при любом числе единиц цена не выше вверх(×1,5) премиум / вверх(×2) средний от оптовой (только округление до целого кредита). `GET /v1/models` отдаёт `pricing` (с оптовой ценой за единицу — «оптом $X»), `inputs` (ровно то, что модель принимает: один узел Спиры на модель), `family`, `variant`, флаги. Параметр, которого нет во `inputs`, — 400 `invalid_params` с его именем, а не молчаливый пропуск.

Что изменилось против 04 §4.3:

| Модель | Было (04 §4.3) | Стало (19.10) | Почему |
|---|---|---|---|
| Seedance 2.5 · 720p · 5 с | 175 кр. | 355 кр. (70,95 кр./с) | fal 19.10: $0,473 за секунду 720p × 1,5 ровно (480p — 33,075 кр./с) |
| Nano Banana 2 · 1K | 13 кр. | 16 кр. | fal $0,08 × 2 (средний уровень не ниже ×1,8) |
| Lyria (трек) | 16 кр. | 20 кр. | fal $0,10 × 2 |
| ElevenLabs, 1000 символов | v3: 18 кр. | v4: 14,4 кр. | v4 на fal $0,08 × 1,8; v3 без проверенной цены — только owner-local, заглушка 18 |

По ревью спринта 5a (решения 100–102):

| Модель | Было (часть 1) | Стало | Почему |
|---|---|---|---|
| MiniMax H3 · за секунду 480p / 768p / 2K / 4K | премиум: 7,5 / 9 / 19,5 / 24 кр. | средний: 10 / 12 / 26 / 32 кр. | лицензия MiniMax не решена → API по средней цене (04 §4.2): $0,05 / 0,06 / 0,13 / 0,16 × 2 |
| MiniMax H3 Max · за секунду 480p / 768p / 2K+4K | премиум: 7,5 / 12 / 24 кр. | средний: 10 / 16 / 32 кр. | то же: $0,05 / 0,08 / 0,16 × 2 |
| GPT Image 2 · low / medium 1K | 2 / 11 кр. | 1 / 8 кр. | премиум ×1,5: $0,006 → 0,9 → 1; $0,053 → 7,95 → 8 (high 32 / 61 — ×1,5 с округлением вверх) |
| Seedream 5 Flash (t2i и edit) | 6 кр. | 5 кр. | $0,027 × 1,85 (6 кр. было ×2,22) |
| Seedance 2.5 · 720p · 20 с | 1420 кр. | 1419 кр. | ставка ровно ×1,5 (70,95, а не 71) |

**`unverified`** — у модели не подтверждён на странице fal 19.10 адрес (id) или цена (или fal сам помечает цену предварительной): такая модель включается только вместе с `ownerLocalOnly` (боевой шлюз её не показывает и не продаёт — загрузчик отказывает) по цене-заглушке не ниже самой высокой проверенной ставки своего семейства.

## Решения спринта 5a (поток 6, часть 1 — каталог)

72. **Цена — за единицу, считается одной функцией в двух копиях** (контракт A2): `src/registry/price.ts` и `cloud/brain/src/cloud-head.ts` — один и тот же код; общая таблица `test/fixtures/price-cases.json` (55 случаев) гоняется в обоих наборах, плюс каждая модель реестра сверяется копией приложения. Округление: сначала до 6 знаков (`15 × 25,2` = 378, а не 379), потом вверх. Минута — начатая (если fal считает посекундно, мы не теряем деньги; уточнить по первому счёту). Текст без длины (каталог) — цена 1000 символов.
73. **Резерв, `maxCredits` и потолки трат идут от цены задачи**, а не от цены модели: `priceFor(обслуживающая модель, её параметры)`; оценка нашей стоимости у поставщика масштабируется так же, как оптовая цена (`offeringCostUsd`). №450: `maxCredits` ниже — 409 `price_changed` до резерва, тест проверяет, что строки удержания нет.
74. **Замена дороже задачи не предлагается**: маршрутизатор считает цену каждой модели для этого запроса (`priceOn`); замена, которая не может принять содержимое (медиа, число картинок, голос, язык), пропускается; настройки, которых у неё нет (разрешение, звук, seed, negative), уступают её значениям по умолчанию; длина сдвигается в её диапазон.
75. **Параметры строго по модели** (A3): неизвестный ключ, параметр вне `inputs`, значение вне списка, длина вне диапазона или не из `values` (Veo: 4/6/8 с), нет обязательного медиа, комбинация вне таблицы — 400 с `field`. `imageUrl` больше не принимается (медиа — только через загрузки с модерацией, часть 2); задачи с `upl_…` до части 2 — 400. Значения по умолчанию, на которые рассчитана цена, становятся явными параметрами для поставщика.
76. **Прямые поставщики (BytePlus, Google, Kling, MiniMax, OpenAI) убраны из новых записей**, пока их адаптеры не переводят все входы: иначе задача за 1080p могла бы уйти туда, где разрешение не передаётся. Старые записи «за ролик» с несколькими поставщиками живут как тестовые фикстуры (`test/fixtures/legacy-models.json`) для механики маршрутизатора; в реестре остались свои GPU, `video.h3.turbo` и `video.veo31.lite.720p`.
77. **H3 Max по ставкам после 31.10, консервативно**: разрешения fal не названы, поэтому $0,05 / $0,08 / $0,16 легли на 480p / 768p / 2K+4K — каждое разрешение не дешевле любой возможной ставки. I2V — `unverified`.
78. **Многосегментные id fal** (`bytedance/seedance-2.5/us/…`) опрашиваются по `response_url` из ответа fal — только если он на том же origin, что очередь, путь вида `/…/requests/<этот id>` без query; путь хранится в id задачи (`<request_id>@/<путь>`). Иначе — корень приложения, как раньше; ключ никуда больше не уходит.
79. **Поля fal — только документированные, по семействам** (`falFamily`): Seedance — `duration` строкой, `resolution`, `aspect_ratio`, `generate_audio` (без negative); Nano Banana — `resolution`, `num_images`; GPT Image — `image_size`, `quality` (никакого `openai_api_key`); TTS — `text` (+ `voice`, `language_code`); SFX — `text` + `duration_seconds` (ElevenLabs), `prompt` + `duration` (Mirelo); музыка — `prompt` и длина. Имена полей Veo (`"8s"`), H3 (`"768P"`), LTX, Mirelo, Gemini TTS и размеры GPT Image 4K записаны по страницам fal без живого вызова — сверить схемой owner-local (часть 3) до первого живого запуска.
80. **Veo 3.1 скрывается с 2026-11-17** (`retireAt`, часы шлюза): и в каталоге, и для новых задач (`unknown_model`); тем же днём — Veo 3.1 Lite. Hunyuan3D 2.1 выключен (fal снял модель с продажи), вместо него Hunyuan 3D v3.1 Pro (75 кр. + 30 за PBR, + 30 за виды с других сторон; свой счёт граней в контракте A не выражается и не предлагается).

## Решения спринта 5a (поток 6, часть 2 — загрузки)

81. **Тип файла решают магические байты**, `Content-Type` должен с ними совпасть (PNG, JPEG, WebP, MP3, WAV, MP4, WebM); GIF и прочее — 400 `invalid_upload` (`reason: type`). Тело пишется во временный файл только после проверки первых байтов; превышение лимита или несовпадение SHA-256 удаляет его — ни строки, ни файла. `Content-Length` больше лимита — отказ до чтения тела.
82. **Одна загрузка на (пользователь, SHA-256)**: тот же файл ещё раз — тот же `uploadId` с продлёнными 24 ч (иначе клиент на 23:59 получал бы ту же истекающую загрузку по кругу). Чужая загрузка — 404 и в `GET /v1/uploads/:id`, и в задаче (`upload_not_found`, как несуществующая); своя истёкшая — 410 `upload_expired`. Повтор задачи с тем же ключом идемпотентности возвращает её и после истечения загрузки.
83. **Проверка входов = политика промптов** (№413): точный список хэшей (`GATEWAY_INPUT_HASHLIST`: `csam` → удержание аккаунта и критический алерт, `deny` → отказ) и модератор медиа (`MediaModerationHook`, не подключён — выбор поставщика открыт, 04; спрашивается один раз на файл). Проверка при загрузке (до сохранения) и снова при задаче (список мог вырасти) — до резерва и до поставщика. **Файл не храним как улику**: случай держит SHA-256 (`promptSha256`) и правило; при попадании во время задачи загрузка удаляется. Перцептивных хэшей (PhotoDNA) нет — нужен доступ к базе (14 §4.12). Если владелец решит хранить файлы CSAM-случаев для отчёта — отдельная карантинная папка с тем же сроком, что у улик (№312).
84. **Поля fal для медиа** (`FAL_MEDIA_FIELDS`): Seedance — `image_url`, `end_image_url`, reference-to-video — `reference_image_urls`; Kling 3.0 — `start_image_url`, `end_image_url`, motion control — `image_url` + `video_url`; Veo — `image_url`, первый/последний кадр — `first_frame_url` / `last_frame_url`; H3 — `image_url`, `end_image_url`; Wan, LTX — `image_url`; Seedream / Nano Banana / GPT Image edit — `image_urls` (картинка первой, потом референсы); Krea 2 Large — `image_urls`; Hunyuan 3D — `input_image_url` + виды `back_image_url`, `left_image_url`, `right_image_url`. Записаны по страницам fal без живого вызова (Kling 3.0 и Hunyuan 3D v3.1 — наименее уверенно) — сверить `GET /v1/owner/fal/schema` (часть 3) до первого живого запуска. Медиа без поля у семейства — отказ `rejected` (следующий поставщик, деньги не берутся), не тихий пропуск; задача с загрузками идёт только к адаптерам с `media: true` (fal, моки).
85. **Сервер: подписанная ссылка на шлюзе**, `GATEWAY_PUBLIC_URL/v1/uploads/<id>/<exp>.<HMAC-SHA256>`, ≤ 1 ч, ключ `GATEWAY_UPLOAD_SIGNING_KEY` (≥ 32 символа, один на все процессы за origin; три переменные — вместе или никак). Подпись покрывает id и срок: подмена, чужой id, срок длиннее часа — 403 `forbidden`, истёкшая — 403 `link_expired`. Ссылка строится при отправке и нигде не хранится (в строке задачи — только `upl_…`); `redactMedia` вырезает подпись и тело data URI из текстов поставщика вместе с ключом. Риск: задача, которая простоит в очереди fal дольше часа до скачивания входа, упадёт с ошибкой поставщика — возврат кредитов.
86. **Owner-local: data URI ≤ 5 МБ**, файлы — в `GATEWAY_OWNER_DATA/uploads`. Больше — 413 `input_too_large_local` до резерва и без вызова поставщика. **Загрузку в хранилище fal не используем**: сверить её с fal.ai/docs/model-apis/model-endpoints/file-uploads в этой сессии было нечем (нет сети), а непроверенный вызов ушёл бы с ключом владельца. То, что fal принимает data URI во входах-файлах, тоже взято из документации без живого вызова.
87. **Мягкая квота на пользователя**: не больше 200 живых загрузок и 2 ГБ одновременно (429 `upload_quota`; проверка до чтения тела по `Content-Length` и после — до платного модератора). Один аккаунт не заполнит диск шлюза; повтор уже загруженного файла места не требует. Подпись ссылки сравнивается как канонический текст base64url (у последнего символа два лишних бита — иначе изменённый символ проходил бы).
88. **Загрузки из закрытой территории не принимаются** (403 `region_closed`, 23 §2.1: облачной услуги там нет, хранение файлов — тоже услуга); аккаунт на удержании — 403. Загрузки бесплатны.

## Решения спринта 5a (поток 6, часть 3 — fal.any)

89. **Ключ — в одном замыкании**: платформенные API fal (`providers/fal-platform.ts`) получают от адаптера fal только функцию запроса и функцию вырезания; заголовок `Key` добавляется там же, где для очереди, и только для origin платформы (`https://api.fal.ai` или петлевой фейк тестов). Каждая строка ответа платформы (описания, OpenAPI-схема, сообщения ошибок) проходит вырезание ключа до выдачи; адрес результата очереди с ключом или не https не сохраняется (задача — `empty_output`, оценка учтена: fal списал).
90. **`GATEWAY_OWNER_FAL_API_URL` — по правилу №425**: только с `GATEWAY_OWNER_TEST_HOOKS=1` и только на loopback (иначе код 2); сам адаптер тоже отказывает в любой другой базе платформы.
91. **fal.any не в реестре**: модель строится на каждую задачу (`falAnyModel`: одно предложение fal по оценке fal, лицензия `provider-terms`, `ownerLocalOnly`), а при опросе — из строки задачи (`params.falKind`). Боевой шлюз не знает её вовсе; `createGateway` берёт сервис fal.any только при конфигурации owner-local. В каталоге `GET /v1/models` её нет: у неё нет постоянного вида, цены и входов — каталог для неё `/v1/owner/fal/*`.
92. **Цена = оценка fal, ×1**: кредиты = ceil(total_cost / creditUsd), минимум 1 — ключ владельца, наценки нет. Единицы считаем сами из входа (без живой сверки, решение 95); если вход не говорит, сколько единиц (compute seconds, токены, нет длины), — 422 `fal_unpriced`, а не запуск «на авось». Цена в валюте не USD — тоже отказ.
93. **Файлы — только верхнеуровневые поля-файлы и только `upl_…`**: ссылка или id загрузки в текстовом поле, во вложенном объекте или списке — 400 (fal скачал бы непроверенный файл мимо проверки входов). Поэтому LoRA по URL и вложенные кадры (Kling `elements`) через fal.any пока не идут. `sync_mode: true` — отказ: результат data URI лёг бы в строку задачи.
94. **Партнёрские условия по префиксу id**: `veo`, `nano-banana`, `imagen`, `gemini`, `lyria`, `google/…` → снимок google; `kling` → kling; `minimax`, `hailuo` → minimax; `openai`, `gpt-image`, `sora` → openai; `elevenlabs` → elevenlabs — та же проверка маршрута, что у моделей реестра (№416/№417). ByteDance на fal — без партнёрского снимка, как в реестре; его промпт чистится от «--» команд и в fal.any.
95. **Формы платформенных API fal взяты из документации 19.10 без живого вызова** (ключа нет): `GET /v1/models` (`endpoint_id` повторяемым параметром, `expand=openapi-3.0`), `GET /v1/models/pricing?endpoint_id=`, `POST /v1/models/pricing/estimate`, ошибки `{error:{type,message}}`. Пути входа/выхода в OpenAPI: `POST /<id>` (requestBody) и `GET /<id>/requests/{request_id}` (200), запасной вариант — схемы `…Input` / `…Output`. Первый живой запуск владельца — сверка этих форм и поля `units` с первым счётом fal.
96. **Кэш**: список — 10 мин на запрос, схема и цена за единицу — 1 ч на endpoint, ≤ 200 записей каждого, один запрос на ключ одновременно; ошибки не кэшируются, «нет такой модели» — кэшируется на час.
97. **Порядок проверок задачи fal.any**: форма → повтор по ключу идемпотентности (до любых сетевых вызовов: повтор не зовёт fal) → удержание аккаунта и экран промпта по всем текстам входа → закрытая территория → кулдаун → схема и оценка (платформа, не очередь) → загрузки → внешний модератор → экран медиа → маршрут → `maxCredits` (409 до удержания) → строка и резерв → отправка. Повтор с тем же ключом и другим входом — 409 `idempotency_conflict`.
98. **Инструменты облака**: `cloud_fal_models` / `cloud_fal_schema` (поток «cloud») добавлены в бесплатные инструменты политики облачного мозга; у каждого `cloud_generate_*` поле `fal_input` проверяется как свободные параметры — любой абсолютный путь на любой глубине должен быть внутри проекта.
99. **5xx при отправке в очередь fal по-прежнему «неизвестно»** (№400): по документации fal ответ ≥ 500 не оплачивается, но таймаут или обрыв выглядят так же, поэтому оценка остаётся учтённой в пуле владельца (`submit_unknown`), кредиты задачи возвращаются. Пул может недоиспользоваться на эту оценку — это строже, не мягче.

## Решения по ревью спринта 5a (поток 6)

100. **Одна задача — один файл, пока нет многих выходов** (вариант (a) ревью): `ProviderPoll`, строка задачи и вид задачи несут один выход, поэтому `numImages` в реестре — не больше 1 (загрузчик отказывает в большем: `MAX_IMAGES_PER_JOB`), а fal.any отказывает в `num_images` / `num_outputs` / `num_videos` / `num_samples` / `n` / `batch_size` больше 1 — и заданных, и по умолчанию схемы (400 с полем). Механика «цена × картинки» в `priceFor` осталась (её проверяет общая таблица): многие выходы — аддитивно `outputs[]` в опросе, строке, виде и `/v1/jobs/:id/output/:n`; тогда поднимается и предел. Приложение уже знает: `count` > 1 даст 400 `invalid_params` (`numImages`).
101. **Открытая наценка — и пол, и потолок** (04 §4.2): загрузчик проверяет каждую модель с `pricing` при любом числе единиц запроса (каждая секунда, каждый размер картинки, каждая длина текста — не только крайние): цена не выше вверх(×1,5) премиум / вверх(×2) средний от оптовой, минимум (`minCredits`) тоже. Округление до целого кредита допускается: 6 кр. за $0,027 = вверх(5,4) проходит загрузчик, поэтому Seedream 5 Flash (5 кр., ×1,85) закреплён тестом каталога. Легаси-записи («за ролик», оценка нашей себестоимости вместо опубликованной оптовой) проверяются только на пол; две боевые (H3 turbo, Veo 3.1 Lite) — ровно ×2, это проверяет тест. Seedance 2.5 переведён на ставки ровно ×1,5 (33,075 / 70,95 / 174,6 кр./с): 71 кр./с давало 1420 кр. за 20 с при потолке 1419.
102. **MiniMax H3 и H3 Max на fal — средний уровень** (лицензия MiniMax не решена → API по средней цене, ×2): H3 — 10 / 12 / 26 / 32 кр./с, H3 Max — 10 / 16 / 32 / 32. GPT Image 2 — премиум ×1,5: low 1K — 1 кр., medium 1K — 8 кр. (high 32 / 61 — ×1,5 с округлением вверх). Если владелец захочет исключение из полосы — записать отдельным решением.
103. **fal.any без размера не продаётся за 1 МП** (решение 92 дословно): единица «мегапиксель» без `image_size` или ширины × высоты (во входе или по умолчанию схемы) — 422 `fal_unpriced` (редактор и апскейлер, чей выход следует за входной картинкой, больше не резервируются за 1 МП). Любое другое «счётное» целое (`num_*`, кроме `*steps`) больше 1 — тоже 422; `num_frames` на не-временной единице — только не длиннее значения по умолчанию. Все единицы × число файлов запуска (после решения 100 — всегда 1).
104. **Коды fal.any в задачах — как в контракте** (выбран вариант «поменять коды», а не документацию: потоки cloud и spira-engine уже пишут код по документации): без `FAL_KEY` на шлюзе владельца — 503 `fal_not_configured` (и когда fal отверг ключ: 401/403), endpoint, которого fal не знает, — 404 `fal_not_found` с `field: falEndpoint`. `FAL_ANY.notStarted` теперь точен для `POST /v1/jobs`; ответы чтений `/v1/owner/fal/*` — в `FAL_ANY.ownerReadErrors`. На боевом шлюзе fal.any — по-прежнему `unknown_model`.
105. **Повтор по ключу идемпотентности — первым** (до видимости модели и проверки по таблице цен): повтор задачи после дня `retireAt` (Veo 3.1 — 2026-11-17) или после смены таблицы находит свою задачу, а не `unknown_model` / `invalid_params` (это коды «не начато» — приложение вернуло бы лимит за списанную задачу). Модель должна быть в реестре; сравнение — `fitParams(модель, параметры)` без `visible()` и `validateFor`. В fal.any повтор идёт до проверки ключа: повтор без `FAL_KEY` тоже находит задачу.
106. **falInput ≤ 56 КБ** (тело `POST /v1/jobs` — 64 КБ: у границы был голый 413 без поля). Зеркало — `FAL_ANY.maxInputBytes`.
107. **Ответ платформы fal — не больше 8 МБ** (`readCapped`): больший `Content-Length` — отказ до чтения, длиннее поток — обрыв и отказ (`fal_unavailable`), текст ошибки потока не выводится (он не проходил вырезание ключа).
108. **Все файлы задачи в одном запросе owner-local — не больше 20 МБ** (каждый ≤ 5 МБ, одна и та же загрузка считается один раз): иначе 16 × 5 МБ давали ~107 МБ base64 в памяти на одну отправку. Больше — 413 `input_too_large_local` (`totalBytes`, `maxTotalBytes`) до удержания. Зеркало — `CLOUD_UPLOADS.inlineMaxTotalBytes`.
109. **MP4 — только по основному бренду `ftyp`** (`isom`, `iso2`–`iso6`, `mp41`, `mp42`, `avc1`, `M4V `, `dash`): HEIC, AVIF, QuickTime и 3GP делят тот же ящик и раньше проходили как видео — теперь отказ по типу.
110. **Строгие границы схемы fal**: `exclusiveMinimum` / `exclusiveMaximum` (флаг OpenAPI 3.0 и граница 3.1) сравниваются строго и показываются в схеме (`exclusiveMin` / `exclusiveMax`, только когда истинны) — значение на границе отказывается у нас, а не у fal после отправки.
111. **Маршрут fal.any проверен сквозным тестом**: закрытая территория (Крым) — 403 `region_closed` без единого вызова fal (№417); Kling на fal из Германии (снимок Kling пропускает только UZ, KZ, KG) — 409 `no_route` без строки задачи, резерва и отправки, а endpoint без партнёра на том же шлюзе — 201 (№416).
112. **Оценка fal.any с полями файлов — правило контракта** (интеграция спринта 5a, по передаче потока cloud): `POST /v1/owner/fal/estimate` проверяет вход как у задачи, но загрузки не открывает. В поле файла можно положить любой id по шаблону загрузки — приложение кладёт заглушки `FAL_ANY.estimateStandIn-<n>` (`upl_gargona-estimate-1`…), потому что медиа уходят только после «да». Входные файлы — не единицы цены fal (`falUnits`), поэтому оценка равна цене задачи. Проверено в fal-any.test.ts.
113. **Невидимые символы во входе fal.any — как в приложении** (`FAL_UNSAFE`): отказ на `\p{Cc}` (кроме табуляции и переводов строки), на любой `\p{Cf}` (bidi, нулевой ширины U+200B–U+200D и U+2060–U+2064, BOM, теги U+E0000–U+E007F) и на U+2028 / U+2029. Тексты каталога fal (`cleanText`) чистятся тем же классом. Эмодзи с ZWJ и персидский ZWNJ во входе fal.any теперь — отказ: принято ради защиты от скрытого текста, как и в приложении.

## Not done yet

Provider webhooks (the queue polls); storage of results in R2 / re-hosting (E6.2: results are measured
and checked where the provider keeps them); output moderation of our own GPUs and the choice of a
moderation provider (04) and of a media moderator for uploads; complaints, takedown and repeat offenders (E22.6, February); perceptual
hash matching of input images (14 §4.12; the exact hash list is in); the blind judge's call itself (stream 5 calls `POST /v1/jobs/:id/check/blind`);
the user's «брак» button on premium models (04 §6.2); sanctions screening of LTX-2 buyers; H3 `outputsRestrictedOutsideTerritory`
(recorded, not enforced); the weekly snapshot hash check (23 §3.13); the site's side of the owner's passkey decisions (stream 7: contract §3)
and of the ledger lines (contract §4; until then the push is recorded as 404 and everything goes out once the route is served);
the site's `country` claim in licence tokens (without it a licence user has no declared country and nothing routes until the
account row is set); `wholesaleUsd` of cloud-brain lines;
fal.any: a live check of fal's Platform API shapes and of our unit counts against the first invoice (decision 95), nested
file fields and LoRA URLs (decision 93), endpoints billed per compute second; fal's storage upload for owner-local inputs over 5 MB (decision 86); the server-side machine binding (`fph`); recovering a job a lost submit answer may
have created (no provider gives us a client reference to look it up by; journaled as `submit_unknown`); feeding provider spend
into stream 5's SpendMonitor (E22.3); lists that could not be verified on 2026-10-18 — MiniMax (the terms page needs JavaScript),
Kling (its user policy names no countries; the API contract is separate), Lava (payments), and
whether Seedance / Seedream are BytePlus "Restricted Models" with narrower lists (model cards, E9.14); the Anthropic list must be
re-checked on 2026-11-12, when the new policy takes effect.
