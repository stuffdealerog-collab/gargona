# Gargona Cloud gateway (v0)

The server between the app's cloud head (E6.2) and the generation providers: a double-entry credits
ledger, a provider router with per-provider daily spend limits, generation jobs with automatic refunds
for critical defects, and the registry of providers, dated country snapshots and model licences that
decides which of **our** accounts may serve a request (`route_ok`, note 23 «ось 1»). Plan: E6.1, E6.4
(18 «Полный план работ»); specs 03, 04 §6, 23 §2.1/§3.

Same stack as `site/`: Node 24 running TypeScript directly, Hono, `node --test`. Storage is a small
async SQL interface: `node:sqlite` for local dev and tests, a dependency-free Postgres adapter for
production (`src/storage/postgres.ts`, takes a `pg.Pool`; tested on a fake pool only, see «Not in v0»).

## Кратко (для владельца)

- Запуск без ключей и денег: `npm install`, затем `GATEWAY_DEV=1 npm start` → http://127.0.0.1:8790/health. Поставщики — заглушки; токены `dev-user-token` (пользователь из Узбекистана) и `dev-admin-token` (вы). С `GATEWAY_DEV=1` шлюз стартует только на 127.0.0.1 / ::1 / localhost и только с заглушками: эти токены публичны.
- Бонус-кредиты тестерам: `POST /admin/grants` `{ "userId": "...", "amount": 200 }` с заголовком `Idempotency-Key` — корзина «бонус» на 90 дней. Пакетные кредиты не сгорают никогда, подписочные — по 04 §6.1 (перенос в пределах двух норм).
- Реестр стран и лицензий — файлы `registry/*.json`. Новая проверка списка — **новый файл** `snapshots/<поставщик>-<дата>.json` и его id в `providers.json`; старые не правим. `npm run registry:check` проверяет, `npm run registry:table` печатает таблицу для Obsidian.
- **Маршрут идёт только по проверенному.** Полные списки Anthropic, OpenAI и Gemini записаны по памяти агента (`reconstructed`), поэтому пока через них обслуживаются только страны, сверенные 18.10.2026 (`verifiedCountries`): Anthropic — UZ, KZ, KG, UA (кроме пяти областей); OpenAI — UZ, KZ, KG; Google — UZ. Чтобы открыть остальные страны, сверьте список с живой страницей и добавьте новый снимок с `verification: "confirmed"` или, если согласны с записанным списком, включите `GATEWAY_ALLOW_RECONSTRUCTED=1` (это видно в `/health`). MiniMax и Kling (условия API не прочитаны) — только UZ, KZ, KG; BytePlus — только UZ, KZ, KG, пока вы не допишете список.
- `/health` показывает возраст снимков: старше 30 дней — предупреждение (еженедельная сверка 23 §3.13 пока не автоматизирована).
- Живые вызовы поставщиков только с `GATEWAY_PROVIDERS=live` и ключами; у каждого поставщика дневной лимит трат (`providers.json`, переопределение `GATEWAY_DAILY_LIMITS`).

## Layout

| Path | What |
|---|---|
| `registry/groups.json` | territory groups (`@EU`, `@UA_ANTHROPIC_EXCLUDED`, …) |
| `registry/providers.json` | providers and connectors: role, dated snapshot ids, `closesTerritory`, daily limit, adapter |
| `registry/snapshots/*.json` | one file per check: allow/deny list, verification and `verifiedCountries`, excluded regions (whole / occupied parts), countries pending a written answer, KYB flag, confirmed facts, source |
| `registry/licences.json` | Wan (Apache-2.0), LTX-2, MiniMax H3 (V.4 territory), Krea 2 ($1M cap, 30-day termination), Hunyuan3D (EU/UK/KR), … |
| `registry/models.json` | logical models with prices in credits (04 §4.3), the clip length the price covers, 2–3 offerings each, `ownerTerms` of partner models |
| `src/registry/` | loader with validation, `routeOk`, closed territories, licence checks, the table |
| `src/ledger/ledger.ts` | grant → reserve → capture / release / refund, expiry, subscription renewal, audit |
| `src/providers/` | adapter interface, mock, fal / BytePlus / Google / RunPod stubs, daily limits, router |
| `src/jobs/service.ts` | job lifecycle, duration bound to price, technical checks, auto-refund list, moderation cooldown, cost journal, route events |
| `src/http/` | Hono API, geo normalisation (RU/UA region tables; no IP stored) |
| `src/storage/` | SQL interface, node:sqlite, Postgres adapter, migrations |

## Ledger rules

- Every change is one transaction of entries summing to zero; user-side accounts can never go negative
  (code + CHECK); `GET /admin/audit` re-checks every invariant on one snapshot (REPEATABLE READ READ
  ONLY on Postgres, a deferred read transaction on SQLite; `balance` reads the same way).
- Spend order: earliest expiry first; at an equal date bonus → subscription → pack; packs last.
- Purchased credits (pack) never expire; bonus expires at its date; subscription credits stop being
  spendable at the period end and are swept 2 days later unless a renewal carries them over (bucket
  capped at 2 monthly norms, the excess expires).
- A renewal closes the previous subscription grants at once; credits of a job held before it come back
  into the current subscription grant (an early renewal or an upgrade never loses a refund). Other
  refunds into a grant that expired meanwhile come back as a 7-day grace grant.
- Idempotency: grant / reserve / job creation take keys, a renewal **requires** one (the checkout
  invoice id — the cabinet / E8.3 webhooks must pass it); capture and refund are idempotent by state
  and accept keys too. Every key is scoped per user.
- Concurrency: SQLite transactions are `BEGIN IMMEDIATE` and serialised; on Postgres every ledger write
  locks user accounts in account-id order (`COLLATE "C"`), which rules out the reserve-vs-release
  deadlock; deadlocks and serialization failures are retried. Hot rows: `sys:revenue` and
  `sys:issued:*` take every capture / grant of every user (fine for v0; shard under load).

## Routing rules

- `route_ok(provider, request)`: the declared country **and** the IP country (with the region for RU/UA)
  must pass the provider's newest snapshot checked on or before the request date; Anthropic also needs
  no KYB flag. No IP (bot messages), no declared country, no snapshot → not routed.
- Only what was verified routes: `reconstructed` lists pass their `verifiedCountries` unless
  `GATEWAY_ALLOW_RECONSTRUCTED=1`; a `partial` denylist passes its `verifiedCountries`; a `partial`
  allowlist its listed countries. Everything else is `unverified_country`.
- Partner models on an aggregator carry their owner's terms (`ownerTerms`): Veo and Nano Banana on fal
  need route_ok of Google too, Kling on fal that of Kling.
- Closed territories = the embargo snapshot + exclusions of `closesTerritory` providers (RunPod).
- Open weights also pass the licence: H3 never runs on servers or serves users in the US/EU/UK/KR and
  waits for MiniMax's answer; Hunyuan3D is not used on our GPUs; Krea 2 stops at $1M company revenue.
- A fallback provider is used only within the reservation (its cost ≤ the job's price). A substitute
  model only when the client names it (`allowSubstitute: "<id>"`, the one shown with its price in a
  `no_route` answer), never costs more than the requested model (loader check), and gets text (д) of
  23 §2.5 in the passport.
- The price covers the model's `durationSec`: a longer request is `invalid_params`, a missing duration
  becomes the model's; adapters always send it explicitly; Seedance flags typed into the prompt are
  cut out.
- Auto-refund (no claim needed): provider error (also a poll the provider refuses or answers with
  garbage), timeout, empty / broken file, wrong format, wrong duration (only when measured: adapters
  leave `output.durationSec` unset until E6.2 re-hosts the file and runs ffprobe); metric codes
  (flicker, morphing, …) only when the judge's measured precision ≥ 85 % (beta), 90 % for the paid
  launch (`GATEWAY_REFUND_METRICS`). Only a judge or admin token may report defects.
- Clients poll `GET /v1/jobs/:id`; the provider is asked at most every `GATEWAY_POLL_MIN_INTERVAL_MS`
  (3 s) per job.

## Geo headers (Caddy in front of the gateway)

The gateway reads the IP location only from `X-Gargona-Geo-Country` / `X-Gargona-Geo-Region`, set by our
reverse proxy from the local DB-IP City Lite database (names like "Moscow", "Lviv Oblast"; bare
MaxMind codes and ISO 3166-2 also work). With `GATEWAY_TRUST_GEO_HEADERS=1`:

- Caddy must first remove both headers from every client request (`request_header -X-Gargona-Geo-Country`
  and `request_header -X-Gargona-Geo-Region`) and only then set them from the geo database;
- the gateway must not be reachable around Caddy (listen on 127.0.0.1 or a private network only);
- a missing or unusable header means "IP location unknown" (nothing is routed); `GATEWAY_DEV_GEO` is
  ignored in this mode.

## Решения (18.10.2026, по ревью)

1. **«Закрыто» = эмбарго + RunPod.** В 23 §2.1 текст называет и ElevenLabs (и Anthropic), но таблица того же раздела оставляет Россию, Беларусь и Китай открытыми, а их списки эти страны исключают. Шлюз следует таблице: списки Anthropic и ElevenLabs решают только маршрут, «Закрыто» строится из эмбарго и поставщиков инфраструктуры с `closesTerritory` (сейчас RunPod). Сирия закрыта через RunPod.
2. **Маршрут только по проверенному** (см. «Routing rules»): восстановленные по памяти списки и частично прочитанные условия не пропускают страны, которых никто не сверил. Для MiniMax и Kling проверенными считаем UZ, KZ, KG: читаемые условия стран не называют, это наши рынки запуска; остальное ждёт E9.14.
3. **Модели партнёров на fal** проверяются и по списку владельца: Veo и Nano Banana → Google, Kling → Kling. Seedance и Seedream на fal — без владельца: fal распространяет их как партнёр ByteDance, а список доступности BytePlus относится к платформе BytePlus, а не к модели (подтвердить в E9.14).
4. **Блокировка модерацией** (`content_blocked`) не входит в узкий список 04 §6.2, но кредиты за неё возвращаются: клип не выдан. Защита от бесплатного прощупывания фильтра и от частых блокировок на наших аккаунтах — после 3 блокировок за 24 часа новые облачные задачи пользователя не принимаются до конца окна (`moderation_cooldown`, HTTP 429; `GATEWAY_BLOCKED_PER_DAY`), случаи видны в `GET /admin/blocked` для ручной проверки.
5. **Замена модели — только названная клиентом и не дороже исходной.** Две замены в реестре были дороже (GPT Image 2 → Nano Banana 2, Krea 2 → Seedream) — заменены на Seedream и Qwen-Image.
6. **Неопознанная область России или Украины не угадывается** (например, «Altai» без слова «край» или «республика»): там, где поставщик исключает области, такой запрос не маршрутизируется (`region_unknown`).

## Not in v0

Licence-JWT auth (tokens are a placeholder); **Postgres in production — the adapter ran only against a
fake pool: concurrency, lock order and the audit snapshot are not checked on a real Postgres**; pg-boss
queue; webhooks from providers (clients poll); storage of results in R2 and ffprobe of results (until
then wrong_duration fires on mocks only); moderation of prompts and results; premium free regeneration
after a defect and the manual "defect" button (04 §6.2); sanctions screening of LTX-2 buyers
(`sanctionsScreening` is recorded, not enforced); H3 `outputsRestrictedOutsideTerritory` (recorded, not
enforced: H3 weights are off until MiniMax answers); the weekly snapshot hash check (23 §3.13; `/health`
only warns about age); Veo's allowed lengths (4/6/8 s) against our 5 s price — reconcile at live wiring.
