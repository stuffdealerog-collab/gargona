# Gargona — subscription website

The website that sells the Gargona subscription (publisher: **ARTIFICIUM**), takes payment on the provider's own page, gives members a dashboard, and issues offline-verifiable licences to the desktop app. Trilingual: Russian (default), Uzbek (Latin), English.

Spec: `../docs/DESIGN.md` §8 (site), §3 (tokens), §5.13 (app activation), §7 (copy voice); `../docs/research/site-payments.md` (providers, licensing, data model, security).

## Кратко (для владельца)

- Локально всё работает без настоящих ключей: `npm install`, `npm run dev`, откройте http://localhost:5173 → «Войти как тестовый пользователь» → «Тарифы» → тестовая оплата → кабинет. Платёж проходит через подписанный вебхук, как у настоящего провайдера.
- Цены в `src/config/plans.ts` — **примеры**. Поставьте свои, затем `PRICES_ARE_PLACEHOLDERS = false`.
- Ссылка на канал, бот, способы оплаты включаются переменными в `.env` (образец — `.env.example`, там описана каждая переменная). Без ключей способ оплаты скрыт.
- Коды `GRG-XXXX-XXXX-XXXX` выдаёте только вы (К0a): «Админка → Выдача», только через туннель WireGuard (`ADMIN_ALLOWED_NETS`), каждая выдача — подтверждение вашим passkey (первая настройка: `npm run owner:bootstrap` на сервере). Партия: тип (бета, лицензия, кредиты), серия, цель, срок активации, по желанию получатели по Telegram ID; потолки считают полную стоимость (коды × активации × кредиты и дни). `npm run grants:create -- --kind beta --count 15 --series "Тестеры, волна 1" --purpose tester --redeem-within 30` создаёт партию без кодов — коды появятся, когда вы подтвердите её passkey. Тестерам из России — бета с регионом `ru_by`, «анонимно», без бонус-кредитов до R1.4. Журнал — цепочка хешей, якорь после каждого действия уходит вам в Telegram и письмом; проверка на вашем ПК — `npm run audit:verify`.
- Страница Hub (`/hub`) — для аудита YouTube: подключение своего канала через вход Google (только чтение), что мы делаем с данными YouTube и как отозвать доступ. Включается переменными `GOOGLE_OAUTH_CLIENT_ID` и `GOOGLE_OAUTH_CLIENT_SECRET`.
- Лист ожидания с опросом о цене — `/waitlist` (страна обязательна; из России и Беларуси почту не храним). Сводка, точки Ван Вестендорпа и выгрузка CSV — «Админка → Лист ожидания». Страну проживания участник указывает и в кабинете; функции от неё не зависят.
- Выкладка на VPS по шагам, туннель, SSH, копии и тревоги — `deploy/README.md` (ничего не развёрнуто).
- Публикация: VPS + Docker Compose + Caddy (раздел «Deploy»). Cloudflare-прокси и Vercel для российской аудитории не подходят.
- Юридические тексты на сайте — черновики, их утверждаете вы.

## Stack

| Layer | Choice |
|---|---|
| Pages | Vite 8 + React 19 + TypeScript SPA, react-router 7 |
| API | Hono 4 on `@hono/node-server`, one Node 24 process (serves `dist/` and `/api`) |
| Data | SQLite via better-sqlite3 (`DATA_DIR`, default `./data`, gitignored), WAL, migrations in `server/db/migrations.ts` |
| Licences | Ed25519 JWT (`jose`), keypair generated on first start into `DATA_DIR/keys` (0600) |
| Validation | zod |
| Fonts | `@fontsource-variable/inter`, `unbounded`, `jetbrains-mono` (self-hosted, Cyrillic + Latin ext incl. ʻ U+02BB) |
| Extras | `gsap` (optional, for the hero), `uqr` (QR codes); no UI kit, in-house icons |

Node 24 runs the server's `.ts` files directly (type stripping): no server build step. Only erasable TypeScript is allowed there (no `enum`, no parameter properties) and relative imports keep their `.ts` extension.

```
site/
  index.html              SPA entry (<!--app-head--> is filled by the server)
  src/
    main.tsx, App.tsx, routes.tsx (route table, preloading), router.tsx, entry-prerender.tsx (SSR of public pages)
    fonts.css, tokens.css, base.css  self-hosted font subsets, DESIGN.md tokens, shared component classes
    i18n/                 ru.ts + member/ru.ts (source of keys), uz/en, types.ts, dicts.ts (registry, loaders, typograph), all.ts (server), index.tsx, locales.ts
    config/plans.ts       plans and PLACEHOLDER prices (RUB, UZS, USD; Stars)
    config/seo.ts         route → title/description keys, index/noindex, sitemap
    shared/               API types and the desktop-app contract, error codes, safeNext, GRG key / device code helpers (used by server too)
    lib/                  api.ts, session.tsx, config.tsx, pricing.ts, theme.ts, lazy.tsx (lazyWithPreload)
    components/           Header, Footer, LanguageSwitcher, RouteMeta, RouteError, CurrencySwitch, Okina, Mark/Logo, Icons, Qr, Feedback, Layout
    pages/                Home*, Pricing*, Login, LoginEmail, Activate, Checkout, MockPay, Account*, Download, Legal*, Admin, NotFound
  server/
    index.ts, app.ts, config.ts, http.ts, security.ts, html.ts, static.ts
    db/                   SQLite + migrations
    auth/                 sessions, Telegram OIDC (PKCE), bot sign-in, email magic link
    domain/               users, entitlements, devices, licence, keys, audit
    payments/             types (PaymentProvider), process (idempotent apply), mock, tribute, lava, stars, cryptopay
    telegram/             Bot API client, bot handler, ru/uz/en bot messages
    routes/               public, auth, me, payments (checkout + webhooks), device, admin
  scripts/                dev.mjs, seed.ts, grants-create.ts, keys-create.ts (retired: refuses), telegram-setup.ts, alert-test.ts, backup*.ts
  deploy/                 VPS kit: production .env template, WireGuard, SSH hardening, backup timer, runbook (deploy/README.md)
  test/                   node:test suites (flow, webhooks, providers, keys, devices, auth, security, hardening, i18n, marketing, k0, waitlist, backup)
  dist/, dist-ssr/        build output: the SPA, and the prerender bundle the server imports
```
`*` = shell placeholder that the page design work replaces.

## Local run

```bash
cd site
npm install
cp .env.example .env        # optional: defaults already enable MOCK_AUTH and MOCK_PAYMENTS
npm run dev                 # API on :8787 (node --watch) + Vite on :5173 with /api proxied
```

Open http://localhost:5173.

1. **Sign in:** `/login` → «Войти как тестовый пользователь» (MOCK_AUTH). Email magic links are printed in the API console.
2. **Pay:** `/pricing` → a plan → `/checkout/:plan` → «Тестовая оплата» → `/mock-pay/:id` → «Оплатить». The server signs a webhook (`X-Mock-Signature: t=…,v1=HMAC-SHA256`) and posts it to `/api/webhooks/mock`; access is granted only by that webhook.
3. **Link the app** (what the desktop app does):
   ```bash
   curl -s -X POST localhost:8787/api/device/start -H 'content-type: application/json' \
     -d '{"deviceName":"DESKTOP-7Q","platform":"Windows","appVersion":"1.0.0","fingerprint":"machine-id-123"}'
   # open verifyUrl (/activate?code=K7Q2MX) in the signed-in browser, press «Привязать», then:
   curl -s "localhost:8787/api/device/poll?deviceCode=<deviceCode>"     # → refreshToken (once)
   curl -s localhost:8787/api/license -H "Authorization: Bearer <refreshToken>"
   curl -s localhost:8787/api/license/public-key
   ```
4. **Admin:** put your test Telegram id in `ADMIN_TELEGRAM_IDS` (the mock user is `100000001`) → `/admin`.

Other commands:

| Command | What it does |
|---|---|
| `npm run seed -- --subscription --keys 3` | test user (Telegram id 100000001) + admin user; `--subscription` gives a paid Pro month, `--trial` the trial, `--keys N` prints N keys, `--reset` deletes the local DB first. In production every one of these is refused, `--force` or not |
| `npm run grants:create -- --count 5 --days 30 --series "…" --purpose tester [--plan pro_month] [--redeem-within 30] [--note "…"]` | a batch of licence codes in `pending_approval`: printed once, **inactive until the owner approves the batch in /admin → Партии** (≤ 50 codes × ≤ 90 days; approval applies the caps 50/day, 200/30 days). `keys:create` is retired and refuses |
| `npm run alert:test` | send a test alarm to `ALERT_EMAIL` through `SMTP_URL` |
| `npm run backup:keygen -- --out <dir>` / `npm run backup:decrypt -- --key … --in …` | on the owner's PC: the backup key pair (public line for `.env`) / open and integrity-check an encrypted backup. The key passphrase comes from `BACKUP_KEY_PASSPHRASE`, not from the command line (shell history) |
| `npm test` | all tests (in-memory DB, fake clock, fake provider HTTP, fake Telegram) |
| `npm run typecheck` | SPA + server/scripts/tests (a missing dictionary key fails here) |
| `npm run build` | typecheck + `vite build` → `dist/` + `npm run build:ssr` → `dist-ssr/entry-prerender.js` (prerender of /, /pricing, /download) |
| `npm start` | production-like single process (set `PUBLIC_URL=http://localhost:8787` locally) |
| `npm run telegram:setup` | after deploy: register the bot webhook (with secret) and /start /status /buy /help in ru/uz/en |
| `npm run backup [-- --out dir]` | consistent SQLite backup with `PRAGMA integrity_check`; encrypted (`.sqlite.enc`, plaintext removed) when `BACKUP_PUBLIC_KEY` is set; keeps 14; the last line is `FILE=<this run's copy>`; in production without the key it exits 2 |
| `npm run og [-- ru uz en] [-- --out dir]` | regenerate the link-preview images `public/og-{ru,uz,en}.png` (1200×630: Coil + wordmark, «ARTIFICIUM» from `brand.publisher`, `brand.line`, `brand.tagline`, site fonts and tokens). Renders offscreen with Electron from the parent repo (`../node_modules/electron`, or `ELECTRON_PATH`); nothing is shown on screen |

## For page work (conventions)

- **Strings:** add every key to `src/i18n/ru.ts` first, then `uz.ts` and `en.ts`; `npm run typecheck` fails until all three match. `t("key", { name })`, plurals `tp("plural.days", n)` (`{ one, few, many, other }`), formatters `fmt.money(minor, "RUB")`, `fmt.date(iso)`, `fmt.dayMonth`, `fmt.relative`, `fmt.bytes`. Inline links: `<Rich text={t("checkout.agree")} tags={{ offer: (s) => <Link to="/legal/offer">{s}</Link> }} />`.
- **Uzbek:** Latin script, `oʻ`/`gʻ` with **ʻ U+02BB**, tutuq belgisi with **ʼ U+02BC** (`maʼlumot`, `aʼzo`); never `'` or `’`. `test/i18n.test.ts` checks this. Product: **Gargona**; publisher: **ARTIFICIUM** (always in capitals, every language; `brand.publisher`, footer «© 2026 ARTIFICIUM»). The Telegram channel is never named: «Наш Telegram-канал» / «Telegram kanalimiz» / «Our Telegram channel».
- **Long texts** (legal drafts, FAQ answers) can live in per-locale modules loaded by their page (e.g. `src/content/legal/{ru,uz,en}.ts` with a dynamic `import()`), so the main bundle does not carry all three languages of long copy. Keep UI strings in the dictionaries.
- **New page:** `src/pages/Name.tsx` (default export) → `src/router.tsx` → head metadata in `src/config/seo.ts` (+ `meta.*` keys). The server writes the same localized title/description/hreflang into the HTML for link previews.
- **Locale:** `?lang=ru|uz|en` (hreflang URLs) → saved choice (localStorage + `grg_lang` cookie) → `navigator.languages` (uz* → uz, ru* → ru, else en). `<html lang>` follows.
- **Only the visitor's language is downloaded:** core strings (`ru.ts`, `uz.ts`, `en.ts`) load before the first render; member strings (`member/*.ts`) load with the pages that need them — declare that in `routes.tsx` (`page(load, ["member"])`). A language switch loads the new language first, then re-renders once. The server registers everything (`src/i18n/all.ts`).
- **Typography is automatic:** `t()`/`tp()` put a no-break space between a number and the next word (all languages), after short Russian prepositions/conjunctions, before « —» (ru, uz) and before a « ·» separator. Don't hand-insert NBSPs in new strings.
- **Uzbek in display type:** wrap Unbounded strings (headlines, prices, card titles) in `okina()` (`components/Okina.tsx`) so ʻ/ʼ keep their room under tight tracking. In Uzbek copy, attach suffixes to their word (no `{date} gacha`, `three.js da`): use «Amal qilish muddati: {date}», «{date} sanasigacha», «yordamida» — `test/i18n.test.ts` checks it.
- **Currency:** use `<CurrencySwitch>` (₽ RUB · UZS · $ USD, full names as accessible labels) — one control everywhere.
- **Heavy, below-the-fold or animated parts** load lazily with a same-size static stand-in (`components/marketing/posters.tsx`); anything the first screen shows is preloaded (`lazyWithPreload` + `preloadPath`) so the prerendered HTML is never replaced by a placeholder.
- **Design:** tokens only (`src/tokens.css`), no raw hex in component CSS. Paper-white primary (one per surface), **lilac `--agent` only for Claude**, vermilion `--note` only for creator notes, states always icon + text. Unbounded 300 for headlines (never below 24px, never on buttons), Inter for text, JetBrains Mono for codes only. Shared classes in `src/base.css` (`.btn--primary/secondary/ghost/danger/agent`, `.input`, `.field`, `.pill`, `.notice`, `.slit`, `.island`, `.card`, `.table`, `.container`). No spinners (use `<Slit>`). Respect reduced motion.
- **Data in pages:** `useSession()` (`me`, `refresh`), `useConfig()` (`channelUrl`/`botUsername` are null when unset: hide those links), `api()` + `<ErrorNote error={e}/>` (API error codes → `err.*`). Prices from `src/config/plans.ts` only; `useCurrency()`, `usePrice()`.
- **No fabricated content:** no testimonials, user counts or partner logos; the hero caption only if literally true (DESIGN.md §8.1).
- **CSP:** scripts and styles from `'self'` only; React `style={{}}` is fine, `<style>`/`style=""` strings injected as HTML are not. No third-party scripts.

## API (summary)

Errors are `{"error":"<code>", ...}` (`src/shared/errors.ts`); the SPA translates `err.<code>`.

| Route | Who | Purpose |
|---|---|---|
| `GET /api/config` | public | enabled providers and sign-in methods, channel URL, bot, limits |
| `GET /api/release` | public | installer info from `release.json` |
| `GET /api/me`, `PATCH /api/me`, `GET /api/me/devices`, `DELETE /api/me/devices/:id`, `GET /api/me/payments`, `POST /api/me/subscription/cancel` | session | dashboard |
| `POST /api/trial/start` | session | trial (once per account and per computer) |
| `POST /api/keys/redeem` | session, or app (Bearer / device info) | access code: adds days and bonus credits (see the app contract); refusals `key_invalid` + `reason` |
| `POST /api/keys/redeem/preview` `{code}` | session or anonymous | what a code would give and whether this account can use it; same failure limits |
| `GET /api/hub/youtube`, `GET /start`, `GET /callback`, `POST /disconnect` | browser (session for start/disconnect) | Hub (E15.1): the creator's own YouTube channel through Google sign-in, read-only; nothing but the connection is stored |
| `GET /api/checkout/:id` | session | checkout status (pending / completed / failed) — the /app «payment received» banner waits for `completed` |
| `GET /api/me/key`, `POST /api/me/key/reveal`, `POST /api/me/key/rotate` | session | the member's personal licence key (masked / shown / replaced) |
| `GET /api/auth/telegram/start`, `/callback` | browser | Telegram Login (OIDC + PKCE) |
| `POST /api/auth/telegram-bot/start`, `POST /poll {token}` | browser | sign in through the bot (poll bound to the starting browser by an httpOnly SameSite=Strict nonce cookie) |
| `POST /api/auth/email/start`, `GET /peek?token=`, `POST /verify` | browser | magic link; peek = masked address + «requested in another browser?» for the confirm page |
| `POST /api/auth/mock`, `/logout` | browser | test user (dev), sign out |
| `POST /api/checkout/:provider` `{plan,currency}` | session | → `{url}` of the provider page |
| `POST /api/webhooks/{mock,tribute,lava,cryptopay}` | providers | signed webhooks (raw-body verification, idempotent) |
| `POST /api/telegram/webhook` | Telegram | bot updates + Stars payments (secret-token header) |
| `POST /api/device/start`, `GET /api/device/poll`, `POST /api/device/redeem`, `POST /api/device/release` (alias `DELETE /api/devices/:id`) | desktop app | linking, key-only activation, sign-out |
| `GET /api/device/lookup`, `POST /api/device/confirm`, `POST /api/device/deny` | session | /activate page |
| `GET /api/license` (Bearer refresh token), `GET /api/license/public-key`, `/jwks.json` | desktop app | licence JWT + key (during a planned rotation also the next key: public-key `next`, jwks.json `keys[1]`); the licence answer also carries `flags` |
| `GET /api/app/flags` | desktop app without a licence (at start, then daily) | the app's server switches `{youtube, reason, minVersion, telegramAi}` (note 22 §4.9); the app writes them to `feature-flags.json` |
| `POST /api/waitlist` `{country, email?, consent?, role?, hasClaude?, quickPrice?, source?}`, `POST /api/waitlist/survey` `{ticket, currency, tooCheap, cheap, expensive, tooExpensive}` | public | waitlist with the declared country (RU/BY: no contact stored) and the Van Westendorp survey (one per sign-up, ticket 24 h) |
| `GET/POST /api/admin/*` | admins **from `ADMIN_ALLOWED_NETS` only** (404 elsewhere) | stats, users, payments, `keys` (codes, masked), `grants` (`/preview`, create → passkey operation, `/:id`, `/:id/approve` → passkey, `/:id/pause`, `/:id/resume`, `/:id/revoke {mode}`), `codes/:id/revoke {mode}`, `codes/:id/rebind`, `limits` (+ `changes` → passkey, 48 h for a raise, `changes/:id/cancel`), `owner` (+ `bootstrap/options`, `bootstrap/register`), `passkeys` (add/remove → passkey), `ops/:id/confirm {credential}` (executes exactly the signed record), `audit` (+ `export`, JSON lines), `bot-contacts`, `waitlist` (+ `export`), webhooks, `app-flags` |
| `GET /limits/cancel`, `GET /limits/cancel.js`, `POST /limits/cancel` | public (the owner's letter) | cancel a pending cap raise: the letter links to `/limits/cancel#<token>` (the token never reaches a log); the same-origin script moves it into the form, the button POSTs it in the body |

### Desktop app contract (DESIGN.md §5.13)

The types and paths live in `src/shared/api-types.ts` («Desktop app contract», `APP_API`): import them in the app's main process instead of re-declaring them. The renderer comments in `gargona/src/renderer-next/activation/{rpc-client,types}.ts` name `POST /api/keys/redeem` and `DELETE /api/devices/:id`; both work (aliases below), the canonical paths are `/api/device/redeem` and `/api/device/release`.

1. `POST /api/device/start {deviceName, platform, appVersion, fingerprint}` — `fingerprint` is a stable machine id (e.g. Windows MachineGuid), **required**: it keeps one slot per computer, ties the free trial to the computer and is bound into the licence. → `{deviceCode, userCode, userCodeDisplay ("K7Q-2MX"), verifyUrl, botDeepLink (t.me/<bot>?start=link_<code>), expiresIn: 900, interval: 5}`. Show the code, a QR of `botDeepLink` (or `verifyUrl`), «Открыть бота».
2. Poll `GET /api/device/poll?deviceCode=` every `interval` s: `{status:"pending"}` → `{status:"approved", refreshToken, deviceId, entitlement}` (once). Errors: `device_link_expired` (410), `device_link_denied` (403), `device_limit` (409, the user frees a slot and the app keeps polling), `slow_down` (429).
3. Or a key: `POST /api/device/redeem {code, deviceName, platform, appVersion, fingerprint}` (or the same body to `POST /api/keys/redeem` without a Bearer) → same `approved` shape. A linked app adds days with `POST /api/keys/redeem {code}` + `Authorization: Bearer <refreshToken>` → `{ok, days, entitlement}`. The code may be the member's **personal licence key** from /app (links the computer to that account, within the device limit) or an **access code** from the owner (К0a). An access code creates a key-only account only when its batch is «анонимно», and that account holds ONE computer (another one → `409 device_limit {limit: 1}`; the owner can rebind it). Every other code answers `400 key_invalid` with `reason: "identity_required"` — open the Telegram confirmation (`/api/device/start`) and redeem with the Bearer token afterwards. New refusals keep the old code with a `reason`: `key_expired`, `key_paused` (the batch is on hold, the code is fine), `identity_required`, `recipient_mismatch`, `grant_cap`. The licence JWT carries `region` (`std` | `ru_by`) for routing our own cloud accounts; it never switches features off.
4. Store the refresh token with Electron `safeStorage`. Once a day `GET /api/license` with `Authorization: Bearer <refreshToken>` (+ `X-App-Version`) → `{token, state, periodEnd, validUntil, expiresAt, refreshToken}`. **The refresh token rotates on every call: save the new one.** The previous one keeps working for 24 h (a lost response, a crash before saving), then stops. A computer that has not called for `REFRESH_IDLE_DAYS` (60) is unlinked. `401 device_revoked|invalid_token` → show activation; `403 no_entitlement` → «Продлите подписку»; `403 trial_device_used` → this computer already had a free trial (offer Pro).
5. Verify `token` offline: EdDSA (Ed25519), `iss` = site origin, `aud` = `gargona-desktop`, check `exp`. Embed the public key (`DATA_DIR/keys/licence-ed25519.pub.pem` or `/api/license/public-key`) in the app build; `kid` identifies it. Claims: `sub` (user id), `device_id`, `tier` (trial|pro), `plan`, `features[]`, `state` (active|grace), `period_end`, `valid_until`, `fph`, `exp = min(period end + grace, now + 7 days)`. **Machine binding:** recompute `sha256hex("fph:" + device_id + ":" + sha256hex("fp:" + fingerprint))` on the live machine and refuse a token whose `fph` differs (a copied data folder must not license another PC).
6. `POST /api/device/release` (Bearer) when the user signs out of the app.
7. «Купить», «Устройства», «Платежи» in the app: `POST /api/handoff {next}` with the Bearer refresh token → `{url, expiresAt}`; open `url` in the system browser. The link works 60 s and once; the page asks «Войти как …?» before anything and opens a one-hour cabinet session (`via = handoff`: no linking codes, keys, new sign-ins or admin — 403 `fresh_login_required`). A Founders licence response also carries `offlineToken` (audience `gargona-desktop-offline`, up to 60 days offline, local features only; never sent to the gateway) and `holder.memberNo` = the seat number.

### Access rules

- Every grant (provider subscription, one-off payment, trial, redeemed key) is a row in `subscriptions`; `entitlements` is recomputed after each change: period end = latest live row; **grace = 3 days** after it (not for the trial). One-off purchases and keys stack after the current period.
- Device limit **2** (`DEVICE_LIMIT`); re-linking the same computer (same fingerprint) reuses its slot — the old sign-in on it stops, the audit log records it and /app/devices shows «Переподключено …».
- Trial: 7 days, once per account **and once per computer** (`trial_devices` keeps the machine-id hashes that ran a trial; another account on that computer gets no trial and no trial licence), only if the account never had access. With `TRIAL_ON_FIRST_DEVICE=1` it also starts automatically when a new user links the first computer through the bot or /activate (owner can switch this off). Emails are normalised (`name+tag@gmail.com` = `name@gmail.com`, Gmail dots ignored; same for Yandex, Outlook, iCloud, Proton, Fastmail).
- A payment is applied once whatever happens to it later: a refunded or charged-back payment redelivered under a new event id grants nothing. A completed checkout grants once; later money for it must be a renewal of the subscription it created. A subscription never changes owner (an event that mixes two members is refused and logged).
- A payment never attaches the payer's Telegram account to the checkout owner (a Stars invoice link may be paid by someone else as a gift); the payer id is kept only in `subscriptions.meta_json` for cancelling.
- **Admin (К0b).** `ADMIN_TELEGRAM_IDS` (proven by a Telegram sign-in) only allows the first passkey setup. The admin opens only with an admin session started by a passkey assertion (or one recovery code: 72-hour quarantine) — its own SameSite=Strict cookie, 12 h, 30 min idle; with `ADMIN_URL` on its own host (`admin.<domain>`) that serves nothing else. **Every mutating `/api/admin/*` route is an operation** executed only after a fresh passkey assertion bound to its record (`test/admin-parity.test.ts` enumerates the routes). The «support» role reads only.
- **Checkout rules (R0.4).** No rubles before gate R (none in `plans.ts`; Tribute off without `RUB_PAYMENTS`, which production refuses). No checkout — on the site or with Stars in Telegram — for a declared country, profile or IP in Russia, Belarus or a closed territory — text (з); «Я не в России — проверить» files a request the owner resolves with a passkey operation (`region.resolve`). The IP country comes from a local MaxMind DB file (`GEO_DB_PATH`, DB-IP Lite refreshed monthly by `deploy/geo/geo-update.sh`, read by `server/lib/mmdb.ts`), or from our proxy's headers. The closed and Anthropic lists follow `gateway/registry` (`test/regions.test.ts`). Features are never switched off by region.
- **Founders (E8.2).** `FOUNDERS_SALE` by gate K: `reserve` (plan B) fixes the next member number (№1–300, own series, never the account id) and the price for 7 days — only for an account signed in with Telegram or a confirmed e-mail, at most 30 reservations an hour site-wide (then an alarm); a lapsed reservation frees its number. `freemius` webhooks (256 KB limit) are HMAC-checked, idempotent by event id and payment id, amount-checked, give a seat only in `FOUNDERS_SALE=freemius` and, in production, only for live events. Production refuses `lava`/`freemius` until the paid checkout of week 7. The sale ends 07.03.2027 23:59 Tashkent or at seat 300.
- **Founders paid checkout (week 7).** With `FOUNDERS_SALE=freemius` (production: only with the complete Freemius config, `config.ts freemiusMissing`) `POST /api/founders/checkout {series, cloudWarningSeen?}` checks the sale, R0.4 (403 `checkout_region`), early access (`FOUNDERS_ACCESS=waitlist`: a confirmed e-mail on the waitlist; `public` from 13.01), a confirmed e-mail (403 `email_required`) and warning (б) (409 `cloud_warning` until read), then holds the next number at today's price for an hour (13 №334) and returns the hosted checkout URL. The signed `payment.created` gives the seat, a `payments` line (the money journal, to the cent) and a `founders` subscription row; a refund event ends all three. Members ask for a refund in the cabinet (14 days, once per person: a request the owner executes at the checkout).
- **Licence revocations for the gateway.** `GET /api/license/revocations` (bearer `GATEWAY_REVOCATIONS_TOKEN`): unlinked devices and accounts whose access shrank, plain and as an EdDSA JWT (`typ: revocations+jwt`, `aud: gargona-gateway`); `before` in whole seconds, rule `iat ≤ before` (a token issued just after a revocation in the same second carries the next second).
- **Bonus credit grants for the gateway (E8.3).** `GET /api/license/credit-grants?limit=N` and `POST /api/license/credit-grants/ack` (same bearer): contract v1 of `gateway/src/site/contract.ts` — grants not yet acknowledged, oldest first; a revoked grant is listed again (`synced_at` cleared); acks by state; `rejected` and `review` alarm the owner (`server/domain/credit-sync.ts`).
- **Credit journal lines from the gateway (К2 v0, contract §4).** `POST /api/license/ledger-lines {v: 1, lines}` (same bearer, ≤ 1 000 lines, ≤ 1 MB): idempotent by `id` (the first copy is kept; other content under a known id or a malformed line → dropped with an owner alarm, still 204; unknown user ids — a static-token ref of the gateway such as `dev`, or an id the site does not have — dropped quietly, no alarm). The cabinet shows them at `/app/credits` (`GET /api/me/credits`, `GET /api/me/credits.csv` with the pinned `CREDIT_CSV_COLUMNS`); totals are sums of the received lines only (`server/domain/credit-lines.ts`). Every positive line carries one of the four ways credits come in: payment, owner, refund, invite.
- **Region by IP (R1.1, R1.7).** `GET /api/region` → `{country, region?, profile: std|ru_by|closed, source: ip|none, token}`; `token` is the same answer signed with the licence key (EdDSA, `typ: region+jwt`, `aud: gargona-app`, 7 days). The IP is never stored or logged (the rate limit keys on an HMAC of it, in memory). The default display currency follows the profile and the country, never the language (`defaultCurrencyForLocale`).
- **Visit counter (E19.8).** `POST /api/hit` from public pages: day × page × source only; no cookies, IP or ids; DNT/GPC respected; only pages that exist, at most 200 sources a day (then «other»).

## Member area (/app, /activate, /checkout, /admin)

| Route | What |
|---|---|
| `/login` | Telegram Login (OIDC) when configured, sign-in through the bot, email magic link; in development the MOCK_AUTH test user. `?next=` returns there after sign-in. |
| `/app` | Обзор: member card (pointer tilt, gaze edge, member number), subscription with the ouroboros ring, app download, devices (unlink with confirmation), personal licence key (masked · show · copy · change), recent payments, sign-in methods. Banners for expiring (≤3 days), grace, expired, payment pending. |
| `/app/devices`, `/app/billing`, `/app/download`, `/app/help` | devices and linking by code; subscription, plans, access keys, payment history; installer and steps; FAQ and support contacts (only those configured). |
| `/activate?code=` | confirm a desktop link: shows computer, system and version first; success flips the member card in. Signed out → sign in and come back with the same code. |
| `/checkout/:plan` | plan, price (UZS/USD — no rubles before gate R), renewal terms next to the button, enabled methods → the provider page (the local mock page in development). `/checkout/trial` starts the trial. |
| `/admin` | its own frame (no cabinet session), from the admin network only, after a passkey sign-in (К0b; recovery code → quarantine; on `admin.<domain>` with `ADMIN_URL`). Role «support» sees the reading tabs only. Summary; «Выдача» (form → «Проверить» shows cost, reserve and caps → «Выдать» shows the full operation record → passkey → codes once, CSV, or sent to recipients who wrote /start to the bot; batches with approve / pause / revoke / end access, codes with revoke and rebind); codes; caps; owner passkeys, recovery codes, helpers and admin sessions (first setup from `#bootstrap=`, helper invitation from `#invite=`); the journal with monthly segments and exports; visits (E19.8); users, payments, waitlist, provider notifications, the app's switches. |
| `/hub` | public, prerendered (E15.1): connect your own YouTube channel with Google sign-in; what Gargona does with YouTube API data, what it never does, retention, how to revoke access, YouTube ToS and Google Privacy Policy links, contacts. |
| `/waitlist` | public: country (honest wording; RU/BY without e-mail), role, own Claude, then four optional price questions. `?src=` tags the source. |

- Strings: `src/i18n/member/{ru,uz,en}.ts` (loaded with the member pages; typed by `MemberDict`, same typecheck guarantees).
- After a provider redirect (`/app?paid=1&checkout=<id>`) the page polls `GET /api/checkout/:id`: «Оплата прошла» only when that checkout is completed, a failure notice when it failed.
- Grace: the subscription line says «Списание {date} не прошло · {provider}» instead of a renewal date in the past.
- Code: `src/pages/app/*` (shell `MemberLayout.tsx`, cards in `parts.tsx`, state model in `model.ts`), `src/components/member/*` (MemberCard, Ouroboros, ConfirmSheet).
- If the API is unreachable, signed-in pages show «Нет связи с сервером» with a retry instead of sending the member to /login.
- The personal licence key is stored as an HMAC (lookup) plus AES-256-GCM ciphertext under a key derived from `APP_SECRET`, so only the signed-in owner can see it again; rotating it stops the old key at once, linked devices stay.

## Performance

- `/`, `/pricing` and `/download` are prerendered per locale on the server (`dist-ssr/entry-prerender.js`, cached in memory): headline, lead, buttons, prices and texts are on screen before any JavaScript. React then renders the same page over it (no hydration) with the page's code preloaded, so nothing flashes or moves.
- The server writes `<link rel=modulepreload>` for the visitor's dictionary and the page chunk (and the hero animation on `/`), `<link rel=preload as=font>` for the 2–4 font subsets the language needs, and inlines the public config (no `/api/config` round trip).
- Fonts: own `@font-face` rules (`src/fonts.css`): no greek/vietnamese faces, and ₽ comes from the system font («Rub» face), so a Russian page no longer downloads two latin-ext files (~250 KB) for one glyph. Metric-matched local fallbacks (size-adjust for Segoe UI and Arial) keep line breaks stable while web fonts load.
- Measured locally (Electron, gzip, 4× CPU throttle, 390 × 844): home LCP ≈ 1.7–1.9 s on 4G (9 Mbit/s, was 2.8 s) and ≈ 3.0 s on slow 4G (1.6 Mbit/s, was 5.3 s); CLS ≤ 0.002 on /, /pricing, /download (was up to 0.41).

## Marketing pages (/, /pricing, /download, /legal/*)

| Route | What |
|---|---|
| `/` | Hero «Много голов. Один взгляд.» with an animated mock of the app window (the snake uncoils from the G mark, gazes at the frame, cuts three pauses, inks captions, coils back; 22 s loop). Then «Claude работает у вас на глазах» (`#how`: strike, carry, gaze loops), «Головы» (crown + heads), «Изучает ваш канал» (Style Dossier: the owner's own channel after a Google sign-in, own videos and files; Telegram formats counted by code — YouTube variant C, Obsidian «22» §4.8), «Правки по кадру» (notes flow), «Вместо пяти вкладок», pricing, FAQ, closing call to action. |
| `/pricing` | Monthly / yearly toggle, trial and Pro cards, RUB / UZS / USD, «мы не продаём кредиты», feature matrix (`#compare`), how payment works, payment questions. `?cancelled=1` shows the cancelled notice. |
| `/download` | Installer from `release.json` (`RELEASE_FILE`): version, date, size, SHA-256 with copy, «Что нового» per language; steps after installing. Without a release: «Сборка скоро появится» and «Наш Telegram-канал» (if `TELEGRAM_CHANNEL_URL` is set). |
| `/legal/offer`, `/legal/privacy`, `/legal/refunds` | Trilingual **drafts** with a draft notice; text in `[square brackets]` is highlighted for the owner to fill in. |

- Strings: `src/i18n/marketing/{ru,uz,en}.ts`. Legal drafts: `src/content/legal/{ru,uz,en}.ts` (a missing locale or document fails the typecheck; `test/marketing.test.ts` checks that sections, lists and placeholders match across languages and that Uzbek uses ʻ / ʼ).
- Prices on the cards come from `src/config/plans.ts` (placeholders, with the «Цены указаны для примера» note while `pricesArePlaceholders` is true). Trial days, device limit and offline days come from `/api/config`.
- Code: `src/pages/{Home,Pricing,Download,Legal}.tsx`, `src/components/marketing/*`. The animations share one small engine (`stage.ts`: snake trail physics, easing, a loop that runs only on screen); every frame is a pure function of time, so pause, posters and loops never drift. The stand-in footage is SVG (`shots.ts`).
- Swapping the hero for a real screen recording later: keep the `<figure>` in `hero/HeroStudio.tsx`, replace `.mk-studio-frame` with a `<video>` (poster first, ≤ 2 MB) and keep the pause button and caption. The caption says «схема, а не запись экрана» on purpose: change it only when the clip is a real recording.
- Accessibility: every loop has a pause button; with reduced motion the hero and demos show still posters (a play button starts them on request); reveals and the one-shot sequences show their final state.

## Payment providers: setup for the owner

All are optional; each appears on the site only when its keys are set. Card data never touches this server.

**Telegram bot** (needed for bot sign-in, linking the app in Telegram, Stars; Telegram must reach the webhook over https, so test the bot on the deployed site or through an https tunnel):
1. @BotFather → `/newbot` → `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` (without @).
2. Generate `TELEGRAM_WEBHOOK_SECRET` (32+ chars of `A-Za-z0-9_-`).
3. After deploy: `docker compose exec site npm run telegram:setup`.
4. Telegram Login (optional, the «Войти через Telegram» button): @BotFather → bot → Login Widget → add `https://<domain>` and `https://<domain>/api/auth/telegram/callback` to Allowed URLs → copy Client ID / Secret into `TELEGRAM_OIDC_CLIENT_ID` / `TELEGRAM_OIDC_CLIENT_SECRET`. Keep the default RS256 signing (EdDSA there disables the `profile` scope we need for the Telegram id).

**Tribute** (subscription inside Telegram, Russian cards): create the subscription «Gargona Pro» (monthly/quarterly/yearly periods; prices set in Tribute must match `plans.ts`) → Creator Dashboard → Settings → API Keys → `TRIBUTE_API_KEY`; webhook URL `https://<domain>/api/webhooks/tribute`; `TRIBUTE_CHECKOUT_URL` = the subscription link; `TRIBUTE_SUBSCRIPTION_ID` = its numeric id. Buyers are matched by Telegram id, so they should sign in to the site with Telegram.

**lava.top** (cards RUB/USD/EUR, SBP, PayPal): create a product with one offer per period (monthly / 90 days / year; RUB and USD prices) → `LAVA_OFFER_PRO_MONTH` / `_QUARTER` / `_YEAR`; API key → `LAVA_API_KEY`; Webhooks → URL `https://<domain>/api/webhooks/lava`, auth «API key» = your random `LAVA_WEBHOOK_KEY`. lava.top has no webhook signature, so every purchase, failure and cancellation event is re-read with `GET /api/v1/invoices/{id}` and only the API's answer counts: the contract (or its parent, for renewals) must be the invoice our checkout created, the first payment's amount and currency must match the checkout, a failure must be FAILED and a cancellation CANCELLED in the API. Refunds/chargebacks carry no contract id: one is applied only to the single paid lava.top payment with the same buyer email, amount and currency — otherwise it is logged («lava.top refund not applied automatically») for you to handle in the dashboard. Buyers need an email on their account (they add it in /app or sign in by email).

**Telegram Stars**: `STARS_ENABLED=1` with the bot above. The month is a 30-day Stars subscription (auto-renews); longer plans are one-off invoices. Stars prices are in `plans.ts`.

**Crypto Pay** (@CryptoBot → Crypto Pay → Create App): token → `CRYPTOPAY_TOKEN`; enable webhooks with `https://<domain>/api/webhooks/cryptopay`. Testnet: an app in @CryptoTestnetBot and `CRYPTOPAY_TESTNET=1`. One-off invoices for 1, 3 or 12 months.

**Email** (optional sign-in and receipts): `SMTP_URL=smtps://user:pass@smtp.yandex.ru:465`, `MAIL_FROM`.

**Downloads and updates:** build a release in the app repo with `npm run dist -- --license-url https://<domain> --update-url https://<domain>/downloads/` (see `../docs/RELEASE.md`). Put into `./downloads/` next to `docker-compose.yml` (served at `https://<domain>/downloads/<file>`): `Gargona-Setup-<v>.exe` (what /download offers), `Gargona-Core-<v>.exe` + `Gargona-Core-<v>.exe.blockmap` (auto-updates download it, differentially), and `latest.yml` **last** (the installed apps' update feed). Keep older `.blockmap` files there: they make updates small. Copy the generated `release/release.json` to `DATA_DIR/release.json` (or set `RELEASE_FILE`); its `url` points to the Setup, with size, SHA-256 and «Что нового» in ru/uz/en from `CHANGELOG.md`. `release.example.json` shows the format.

Later options from the research (not built): Robokassa / Prodamus once the owner is self-employed in Russia; Payme / Click for an Uzbek legal entity. Add them as new `PaymentProvider` adapters in `server/payments/`.

## Security

- Webhooks: signature checked over the raw body with constant-time comparison (Tribute HMAC-SHA256 with the API key; Crypto Pay HMAC with SHA-256(token); Mock HMAC with timestamp; Telegram secret-token header); lava.top re-verified via its API. Idempotent by provider event id (`webhook_events`) and payment id (`payments`). Access is granted only from verified events.
- Sessions: 256-bit random token in an httpOnly SameSite=Lax cookie (`__Host-` + Secure on https), stored as SHA-256. CSRF: state-changing cookie requests must be same-origin JSON. OAuth state bound to a cookie; PKCE S256; id_token verified via JWKS.
- Stored only as hashes: session tokens, refresh tokens, device codes, magic links, bot-login poll tokens; licence keys as HMAC with a server secret.
- Rate limits on `device/*`, `keys/redeem`, email and sign-in starts, checkout, admin writes. Polls are limited per device code / poll token (plus a generous per-IP cap), and key redemption counts only failed attempts (per IP, per user, site-wide), so many people behind one mobile-carrier IP (CGNAT) are not blocked. Body limits 64 KB (256 KB for webhooks).
- Sign-in links are bound to the browser that asked for them: the bot sign-in poll is a POST and needs the httpOnly SameSite=Strict nonce cookie set by `/start`; the email confirm page shows the masked address and warns when the link was requested elsewhere. `?next=` is checked by one `safeNext` (server and SPA): no backslashes, control characters or encoded `//`.
- Names (display names, device names) are stripped of control, zero-width and bidi-override characters.
- Pages show a translated error screen (`RouteError`) instead of React Router's developer page; a stale chunk after a deploy reloads the page once by itself.
- Headers: strict CSP (`'self'`, inline scripts only by hash), `frame-ancestors 'none'`, nosniff, Referrer-Policy, COOP/CORP, Permissions-Policy, HSTS in production over https.
- Production refuses `MOCK_AUTH`/`MOCK_PAYMENTS`, plain-http `PUBLIC_URL`, and a bot token without a webhook secret. The mocks are also refused unless `HOST` is loopback and `PUBLIC_URL` is localhost (whatever `NODE_ENV` says), and a test login can never take over a Telegram id that a real sign-in created.
- Prerendered pages keep the strict CSP: the markup's style attributes are moved into one `<style>` block allowed by its sha256 for that response.
- Personal data kept to the minimum: Telegram id/username/name, optional email. No phone numbers, no card data. Waitlist sign-ups from Russia and Belarus store no contact at all (country, date, price answer); a price-survey answer is cut from its sign-up when the 24-hour ticket expires (time rounded to the day); the declared country is stored for payment routing and tax and never limits features.
- **К0a** (Obsidian «24 Кабинет, оплата и ключи» §4, §8): every issue, approval of a CLI batch, revocation with end of access, cap change and passkey change is an operation record (canonical JSON) whose one-time 2-minute challenge = 32 random bytes ‖ SHA-256(record); the owner's passkey (WebAuthn, user verification required; own verifier in `server/lib/webauthn.ts`, no new dependency) signs it and the server executes exactly the stored record. 5 failed confirmations → 15 minutes closed + alarm. One owner (`staff`), set up by `npm run owner:bootstrap` (one-time link in the URL fragment, 10 minutes, one browser session, Telegram id from `ADMIN_TELEGRAM_IDS`); a repeated bootstrap revokes every passkey, alarms and quarantines the admin for 72 h. Caps live in the database and reserve the full value (codes × activations × credits/days), the reserve returns after the deadline or a revocation; raising a hard cap waits 48 h (cancel link in the letter). Activation: sign-in unless «анонимно» (one device slot), recipient by numeric Telegram id or confirmed e-mail, one code per person per batch, personal caps (180 free days / 365, 2 000 credits / 30 days); failure limits in the database, IPv6 by /64, a batch under attack pauses itself. The journal is a hash chain (`audit_log`, triggers refuse UPDATE/DELETE), an anchor (number + hash) goes to the owner in Telegram and by letter after every admin action and daily; `npm run audit:verify` on the owner's PC checks an export against those anchors. Keys issued before К0a were moved into a «legacy» batch (sign-in, 30 days, ≤ 90 days).
- **К0-0** (Obsidian «24 Кабинет, оплата и ключи» §8): `/admin` and `/api/admin/*` answer 404 outside `ADMIN_ALLOWED_NETS` (the site checks it and so does Caddy; empty = closed for everyone in production). Direct key issue ≤ 50 × ≤ 90 days per call within 50 a day / 200 in 30 days; CLI batches stay invalid until approved in the admin; no script mints working keys or grants access (`keys:create` retired; `seed --keys/--subscription/--trial` refused in production). `ADMIN_ALLOWED_NETS` is space-separated: Caddy reads the same list, and the site refuses commas.
- Payments must match their order: a first payment (and, for Stars, every renewal) whose amount or currency differs from the checkout is refused, journaled (`payment.mismatch`) and raises an alarm — once per event, however often the provider or Telegram redelivers it (Telegram gets 200, lava.top's API-side mismatch is a 400 like the others). While `STARS_ENABLED` is off, a Stars payment update is journaled (`stars_disabled`, for reconciliation and refunds) and never fulfilled; production refuses `STARS_ENABLED=1` until `getStarTransactions` re-checks each charge.
- Logs: secret values from the config (bot token, webhook secret, provider keys, SMTP password, the licence signing key; in the CLI scripts too) and anything shaped like a secret (bot tokens, Bearer tokens, `deviceCode=`/`token=` in URLs, licence keys) are cut from every log line; Caddy's access log drops the webhook secret and key headers, payment signatures, Referer and secret query parameters.
- Alarms (`ALERT_EMAIL`, separate mailbox): payment/order mismatches and Stars updates while Stars are off. `npm run alert:test` checks the channel.

## Deploy (VPS + Docker Compose + Caddy) — documented, not executed

Why: Russian ISPs throttle Cloudflare-proxied sites and some Vercel IPs (research §C2). If the data operator is in Russia (152-FZ), use a VPS in Russia (Timeweb Cloud, Selectel); otherwise EU or Kazakhstan, and check reachability from RU and UZ.

The full step-by-step runbook (VPS, SSH by key only, updates, firewall, WireGuard for the admin, first start, encrypted backups with a systemd timer, alarm mailbox, the К0-0 acceptance checklist) is **`deploy/README.md`**. In short:

```bash
# on the VPS (Docker + compose plugin installed, "userland-proxy": false), DNS A record → VPS IP (no AAAA before step 5б of the runbook)
git clone <repo> && cd gargona/site
cp deploy/env.production.example .env && chmod 600 .env
#   SITE_DOMAIN, PUBLIC_URL=https://your-domain, ADMIN_TELEGRAM_IDS, ADMIN_ALLOWED_NETS (WireGuard subnet),
#   ALERT_EMAIL + SMTP_URL, BACKUP_PUBLIC_KEY, bot / provider keys
mkdir -p downloads
docker compose up -d --build             # build runs typecheck + tests
docker compose logs -f site
docker compose exec site npm run telegram:setup
docker compose exec site npm run alert:test
docker compose exec site npm run owner:bootstrap   # → open the link through the tunnel, register two passkeys
docker compose exec site npm run grants:create -- --kind beta --count 15 --series "Тестеры, волна 1" --purpose tester --redeem-within 30
#   → approve the batch in /admin → Выдача with the passkey; the codes appear there once
```

- Data lives in the `site-data` volume (`/data`: SQLite + `keys/`). **Store `keys/` once, offline and encrypted** (two USB sticks; losing the Ed25519 key forces every app to fetch a new public key). Database: `deploy/backup.sh` via `deploy/systemd/gargona-backup.timer` makes an integrity-checked copy, encrypted with `BACKUP_PUBLIC_KEY`, and ships only the encrypted file this run made — without the key the unit fails instead of shipping an old copy; the owner restores with `npm run backup:decrypt`.
- Update: `git pull && docker compose up -d --build`. Caddy runs on an exact image version (`docker-compose.yml`); bump it by hand.
- Caddy issues TLS automatically, compresses responses, serves `/downloads/*`, passes the real client IP (`TRUST_PROXY=1`), answers 404 for the admin outside `ADMIN_ALLOWED_NETS`, accepts the Telegram webhook only from Telegram's networks and filters secrets out of its access log.

## Placeholders and owner decisions

- Prices (`plans.ts`, Stars prices too), yearly discount, which plans show on /pricing.
- `TELEGRAM_CHANNEL_URL` (hidden until set), bot username, support contacts.
- Legal texts (offer with explicit auto-renewal consent per 376-FZ, privacy, refunds) — drafts until approved. Stream 2 writes them as Markdown in `../docs/legal/<doc>.<locale>.md` (`# Title`, a summary paragraph, `## Section {#id}`, paragraphs, `- ` lists); `npm run legal:import` turns them into `src/content/legal/*.ts` (`--check` to validate only). **Have a native Uzbek editor do a final pass on `src/content/legal/uz.ts`** (and ideally on all Uzbek copy).
- A «Популярный» badge may be added in `plans.ts` only once real sales numbers support it.
- `TRIAL_ON_FIRST_DEVICE`, `GRACE_DAYS` (3), `DEVICE_LIMIT` (2), `LICENCE_TTL_DAYS` (7).
- Policy when the subscription ends (DESIGN.md §5.13 proposal: projects open and export; editing and Claude features locked) — enforced by the app, the licence carries `state` and `features`.
