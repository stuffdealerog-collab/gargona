/**
 * Schema migrations, applied in order inside a transaction on every start.
 * Never edit a shipped migration: append a new one.
 * All timestamps are Unix milliseconds (INTEGER). Secrets are stored only as hashes.
 * Model follows docs/research/site-payments.md §C3 plus three helper tables
 * (checkouts, oauth_states, magic_links, bot_logins) the flows need.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "init",
    sql: /* sql */ `
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    INTEGER NOT NULL,
  display_name  TEXT    NOT NULL DEFAULT '',
  locale        TEXT    NOT NULL DEFAULT 'ru' CHECK (locale IN ('ru','uz','en')),
  country       TEXT,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  trial_used_at INTEGER
);

CREATE TABLE identities (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider     TEXT    NOT NULL CHECK (provider IN ('telegram','email')),
  provider_uid TEXT    NOT NULL,
  username     TEXT,
  verified_at  INTEGER,
  created_at   INTEGER NOT NULL,
  UNIQUE (provider, provider_uid)
);
CREATE INDEX identities_user ON identities(user_id);

CREATE TABLE sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT    NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  ip           TEXT,
  ua           TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE subscriptions (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id              INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider             TEXT    NOT NULL,
  provider_sub_id      TEXT    NOT NULL,
  plan                 TEXT    NOT NULL,
  status               TEXT    NOT NULL CHECK (status IN ('active','past_due','canceled','expired','refunded')),
  current_period_end   INTEGER NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  renews               INTEGER NOT NULL DEFAULT 0,
  meta_json            TEXT,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL,
  UNIQUE (provider, provider_sub_id)
);
CREATE INDEX subscriptions_user ON subscriptions(user_id);

CREATE TABLE checkouts (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider     TEXT    NOT NULL,
  plan         TEXT    NOT NULL,
  currency     TEXT    NOT NULL,
  amount_minor INTEGER NOT NULL,
  status       TEXT    NOT NULL CHECK (status IN ('pending','completed','failed','cancelled')),
  provider_ref TEXT,
  created_at   INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX checkouts_user ON checkouts(user_id);
CREATE INDEX checkouts_ref ON checkouts(provider, provider_ref);

CREATE TABLE payments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  subscription_id     INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
  checkout_id         TEXT,
  provider            TEXT    NOT NULL,
  provider_payment_id TEXT    NOT NULL,
  plan                TEXT,
  amount_minor        INTEGER,
  currency            TEXT,
  status              TEXT    NOT NULL CHECK (status IN ('paid','failed','refunded','pending')),
  paid_at             INTEGER,
  created_at          INTEGER NOT NULL,
  raw_json            TEXT,
  UNIQUE (provider, provider_payment_id)
);
CREATE INDEX payments_user ON payments(user_id);

CREATE TABLE webhook_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  provider     TEXT    NOT NULL,
  event_id     TEXT    NOT NULL,
  received_at  INTEGER NOT NULL,
  signature_ok INTEGER NOT NULL,
  processed_at INTEGER,
  error        TEXT,
  raw_body     TEXT,
  UNIQUE (provider, event_id)
);

-- cache, recomputed from subscriptions (which include trials and redeemed keys)
CREATE TABLE entitlements (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tier            TEXT    NOT NULL,
  plan            TEXT    NOT NULL,
  period_end      INTEGER NOT NULL,
  valid_until     INTEGER NOT NULL,
  source          TEXT    NOT NULL,
  subscription_id INTEGER,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE devices (
  id                      TEXT    PRIMARY KEY,
  user_id                 INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_fingerprint_hash TEXT,
  name                    TEXT    NOT NULL,
  platform                TEXT    NOT NULL,
  app_version             TEXT    NOT NULL,
  refresh_token_hash      TEXT    NOT NULL UNIQUE,
  created_at              INTEGER NOT NULL,
  last_seen_at            INTEGER,
  revoked_at              INTEGER
);
CREATE INDEX devices_user ON devices(user_id);

CREATE TABLE device_links (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  device_code_hash        TEXT    NOT NULL UNIQUE,
  user_code               TEXT    NOT NULL,
  device_name             TEXT    NOT NULL,
  platform                TEXT    NOT NULL,
  app_version             TEXT    NOT NULL,
  device_fingerprint_hash TEXT,
  user_id                 INTEGER REFERENCES users(id) ON DELETE CASCADE,
  status                  TEXT    NOT NULL CHECK (status IN ('pending','approved','denied','consumed','expired')),
  created_at              INTEGER NOT NULL,
  expires_at              INTEGER NOT NULL,
  approved_at             INTEGER,
  last_poll_at            INTEGER,
  device_id               TEXT,
  ip                      TEXT
);
CREATE UNIQUE INDEX device_links_live_code ON device_links(user_code) WHERE status IN ('pending','approved');

CREATE TABLE license_keys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash   TEXT    NOT NULL UNIQUE,
  code_last4  TEXT    NOT NULL,
  plan        TEXT    NOT NULL,
  days        INTEGER NOT NULL CHECK (days > 0),
  note        TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  redeemed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at INTEGER,
  revoked_at  INTEGER
);

CREATE TABLE audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  action        TEXT    NOT NULL,
  target        TEXT,
  at            INTEGER NOT NULL,
  meta_json     TEXT
);
CREATE INDEX audit_at ON audit_log(at);

CREATE TABLE oauth_states (
  state         TEXT    PRIMARY KEY,
  code_verifier TEXT    NOT NULL,
  nonce         TEXT    NOT NULL,
  next          TEXT    NOT NULL,
  link_user_id  INTEGER,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);

CREATE TABLE magic_links (
  token_hash   TEXT    PRIMARY KEY,
  email        TEXT    NOT NULL,
  next         TEXT    NOT NULL,
  link_user_id INTEGER,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  used_at      INTEGER
);

CREATE TABLE bot_logins (
  code            TEXT    PRIMARY KEY,
  poll_token_hash TEXT    NOT NULL UNIQUE,
  status          TEXT    NOT NULL CHECK (status IN ('pending','approved','denied','consumed','expired')),
  user_id         INTEGER REFERENCES users(id) ON DELETE CASCADE,
  link_user_id    INTEGER,
  next            TEXT    NOT NULL,
  ua              TEXT,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL
);
`,
  },
  {
    version: 2,
    name: "personal_keys",
    // The member's own activation key (shown in /app, typed into the desktop app instead of the
    // Telegram link). Looked up by HMAC like sale keys; kept AES-256-GCM encrypted with a key derived
    // from the server secret so the signed-in owner can see it again («Показать»).
    sql: /* sql */ `
CREATE TABLE personal_keys (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT    NOT NULL UNIQUE,
  code_last4  TEXT    NOT NULL,
  code_enc    TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);
`,
  },
  {
    version: 3,
    name: "hardening",
    // - identities.via: how the identity was proven. 'login' = Telegram Login / the bot / email link,
    //   'payment' = taken from a signed payment event (never makes anyone an admin), 'mock' = dev login.
    // - trial_devices: one free trial per computer (fingerprint hash), whatever the account.
    // - bot_logins / magic_links .browser_nonce_hash: bind a sign-in to the browser that started it.
    // - devices: refresh-token rotation (previous token accepted for a short overlap) and the time a
    //   slot was taken over by re-linking the same computer.
    sql: /* sql */ `
ALTER TABLE identities ADD COLUMN via TEXT NOT NULL DEFAULT 'login';

CREATE TABLE trial_devices (
  fp_hash    TEXT    PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

ALTER TABLE bot_logins ADD COLUMN browser_nonce_hash TEXT;
ALTER TABLE magic_links ADD COLUMN browser_nonce_hash TEXT;

ALTER TABLE devices ADD COLUMN prev_refresh_token_hash TEXT;
ALTER TABLE devices ADD COLUMN prev_refresh_valid_until INTEGER;
ALTER TABLE devices ADD COLUMN relinked_at INTEGER;
CREATE INDEX devices_prev_refresh ON devices(prev_refresh_token_hash);
`,
  },
  {
    version: 4,
    name: "k0_waitlist_country",
    // К0-0 and R0.2 / E8.7 (Obsidian «24 Кабинет, оплата и ключи» §5.2, §8; «23 Пользователи из России»
    // §3.1, §3.9; «04 Экономика» §15):
    // - grant_batches: codes made outside the admin (the CLI) wait in 'pending_approval' and do not
    //   activate until the owner approves them in the admin. Column names follow the §5.2 sketch so
    //   К0a can extend this table (recipients, credits, reserves) instead of replacing it.
    // - license_keys.batch_id: NULL for codes the admin issued directly (capped, К0-0).
    // - users.declared_country: the country the member says they live in, for routing and tax only;
    //   it never switches features off (owner decision 18.10).
    // - waitlist: one row per sign-up. Russia and Belarus: no e-mail is ever stored (152-FZ), only the
    //   country, the date and the answer to the price question.
    // - price_survey: Van Westendorp answers; tied to a waitlist row only while that sign-up's ticket
    //   can still change its answer (24 h), then unlinked with the time rounded to the day
    //   (domain/waitlist.ts unlinkExpiredSurveyAnswers): no answer stays traceable to an e-mail.
    sql: /* sql */ `
CREATE TABLE grant_batches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL DEFAULT 'licence' CHECK (kind IN ('licence','credits','beta','founders','ru_tester')),
  plan        TEXT    NOT NULL,
  access_days INTEGER NOT NULL CHECK (access_days > 0),
  code_count  INTEGER NOT NULL CHECK (code_count > 0),
  redeem_by   INTEGER NOT NULL,
  series      TEXT    NOT NULL,
  purpose     TEXT    NOT NULL CHECK (purpose IN ('tester','friend','partner','blogger','compensation','giveaway','other')),
  note        TEXT,
  status      TEXT    NOT NULL CHECK (status IN ('pending_approval','active','paused','revoked','expired')),
  created_by  TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at INTEGER,
  revoked_at  INTEGER
);
ALTER TABLE license_keys ADD COLUMN batch_id INTEGER REFERENCES grant_batches(id);
CREATE INDEX license_keys_batch ON license_keys(batch_id);
CREATE INDEX license_keys_created ON license_keys(created_at);

ALTER TABLE users ADD COLUMN declared_country TEXT;
ALTER TABLE users ADD COLUMN declared_country_at INTEGER;

CREATE TABLE waitlist (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  country            TEXT    NOT NULL,
  email              TEXT    UNIQUE,
  locale             TEXT    NOT NULL CHECK (locale IN ('ru','uz','en')),
  role               TEXT    CHECK (role IN ('editor','creator','smm','other')),
  has_claude         TEXT    CHECK (has_claude IN ('yes','no','unsure')),
  quick_price        TEXT    CHECK (quick_price IN ('1200','1600','1950','no')),
  source             TEXT,
  survey_ticket_hash TEXT    UNIQUE,
  CHECK (email IS NULL OR country NOT IN ('RU','BY'))
);
CREATE INDEX waitlist_country ON waitlist(country);

CREATE TABLE price_survey (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    INTEGER NOT NULL,
  waitlist_id   INTEGER UNIQUE REFERENCES waitlist(id) ON DELETE SET NULL,
  country       TEXT    NOT NULL,
  locale        TEXT    NOT NULL,
  role          TEXT,
  has_claude    TEXT,
  product       TEXT    NOT NULL CHECK (product IN ('studio','cloud')),
  currency      TEXT    NOT NULL CHECK (currency IN ('USD','UZS','RUB')),
  too_cheap     INTEGER NOT NULL CHECK (too_cheap >= 0),
  cheap         INTEGER NOT NULL CHECK (cheap >= too_cheap),
  expensive     INTEGER NOT NULL CHECK (expensive >= cheap),
  too_expensive INTEGER NOT NULL CHECK (too_expensive >= expensive)
);
`,
  },
  {
    version: 5,
    name: "app_flags",
    // The app's server switches (note 22 §4.9): one row, changed only from the admin.
    sql: /* sql */ `
CREATE TABLE app_flags (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  youtube     INTEGER NOT NULL DEFAULT 1 CHECK (youtube IN (0, 1)),
  reason      TEXT,
  min_version TEXT,
  telegram_ai INTEGER NOT NULL DEFAULT 0 CHECK (telegram_ai IN (0, 1)),
  updated_at  INTEGER NOT NULL
);
INSERT INTO app_flags (id, youtube, reason, min_version, telegram_ai, updated_at) VALUES (1, 1, NULL, '0.2.0', 0, 0);
`,
  },
];
