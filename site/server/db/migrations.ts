/**
 * Schema migrations, applied in order inside a transaction on every start.
 * Never edit a shipped migration: append a new one.
 * All timestamps are Unix milliseconds (INTEGER). Secrets are stored only as hashes.
 * Model follows docs/research/site-payments.md §C3 plus three helper tables
 * (checkouts, oauth_states, magic_links, bot_logins) the flows need.
 */
import type Database from "better-sqlite3";
import { AUDIT_GENESIS, audit, auditRowHash, auditSegment, type AuditRow } from "../domain/audit.ts";

export interface MigrationContext {
  /** The migration clock (db/index.ts MigrateOptions.now). */
  now: number;
}

export type MigrationStep = string | ((db: Database.Database, ctx: MigrationContext) => void);

export interface Migration {
  version: number;
  name: string;
  /** Plain SQL; or `steps` for SQL mixed with data code, run in order in one transaction. */
  sql?: string;
  steps?: MigrationStep[];
  /** Rebuilds a referenced table: run with foreign keys off, then every reference is checked. */
  rebuild?: boolean;
}

const DAY = 86_400_000;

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
  {
    version: 6,
    name: "k0a_grants_passkeys_journal",
    // К0a and the passkey / journal part the owner needs for the first tester batch (Obsidian «24 Кабинет,
    // оплата и ключи» §4.2–4.11, §5.2; «23 Пользователи из России» §3.10; decision 13 №99):
    // - grant_batches rebuilt: credits-only batches (no plan, no days), activations per code, reserves of the
    //   full value, sign-in requirement, region (std | ru_by), cost estimate, the passkey operation that
    //   approved it; CLI batches get their codes only when the owner approves them (codes_minted).
    // - license_keys stays the code table (24 §5.2 calls it grant_codes), rebuilt so a credits code needs no
    //   plan or days: recipient by numeric Telegram id or confirmed e-mail, a label, redemptions, two kinds of
    //   revocation, the version of the hash secret.
    // - grant_redemptions: who activated which code (multi-activation codes, personal caps, end of access);
    //   credit_grants: the «bonus» bucket the gateway ledger takes over (E8.3).
    // - grant_limits / limit_changes: caps in the database; raising a hard cap waits 48 h.
    // - staff (one owner), webauthn_credentials, webauthn_challenges, owner_bootstrap, admin_ops (one passkey
    //   assertion per operation, bound to its canonical record), admin_state (failures, quarantine).
    // - audit_log becomes a hash chain with IP tags and monthly segments; triggers refuse UPDATE and DELETE of
    //   open segments; audit_anchors records what was sent off the server.
    // - redeem_failures: failure limits in the database (IPv6 per /64); bot_contacts: who wrote /start to the
    //   bot (to pick a recipient by id); owner_notices: messages to the owner (activations batched hourly).
    // - users.region_profile: std | ru_by | closed (23 §3.1); a profile never switches features off.
    rebuild: true,
    steps: [
      /* sql */ `
CREATE TABLE grant_batches_k0a (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  kind                 TEXT    NOT NULL CHECK (kind IN ('licence','credits','beta','founders','ru_tester')),
  plan                 TEXT,
  access_days          INTEGER NOT NULL DEFAULT 0 CHECK (access_days >= 0),
  credits              INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
  credits_ttl_days     INTEGER,
  code_count           INTEGER NOT NULL CHECK (code_count > 0),
  max_redemptions      INTEGER NOT NULL DEFAULT 1 CHECK (max_redemptions >= 1),
  reserved_activations INTEGER NOT NULL DEFAULT 0,
  reserved_credits     INTEGER NOT NULL DEFAULT 0,
  reserved_days        INTEGER NOT NULL DEFAULT 0,
  redeem_by            INTEGER NOT NULL,
  identity_required    INTEGER NOT NULL DEFAULT 1 CHECK (identity_required IN (0, 1)),
  region               TEXT    NOT NULL DEFAULT 'std' CHECK (region IN ('std','ru_by')),
  series               TEXT    NOT NULL,
  purpose              TEXT    NOT NULL CHECK (purpose IN ('tester','friend','partner','blogger','compensation','giveaway','other')),
  note                 TEXT,
  cost_estimate_cents  INTEGER NOT NULL DEFAULT 0,
  override_reason      TEXT,
  status               TEXT    NOT NULL CHECK (status IN ('pending_approval','active','paused','revoked','expired')),
  created_by           TEXT    NOT NULL,
  created_at           INTEGER NOT NULL,
  approved_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at          INTEGER,
  approved_op_id       INTEGER,
  codes_minted         INTEGER NOT NULL DEFAULT 0 CHECK (codes_minted IN (0, 1)),
  paused_at            INTEGER,
  pause_reason         TEXT,
  revoked_at           INTEGER,
  CHECK (kind = 'credits' OR (plan IS NOT NULL AND access_days > 0)),
  CHECK (kind <> 'credits' OR credits > 0)
);
INSERT INTO grant_batches_k0a (id, kind, plan, access_days, code_count, max_redemptions, reserved_activations, reserved_days,
  redeem_by, identity_required, series, purpose, note, status, created_by, created_at, approved_by, approved_at, codes_minted, revoked_at)
SELECT id, kind, plan, access_days, code_count, 1, code_count, code_count * access_days,
  redeem_by, 1, series, purpose, note, status, created_by, created_at, approved_by, approved_at, 1, revoked_at
FROM grant_batches;
DROP TABLE grant_batches;
ALTER TABLE grant_batches_k0a RENAME TO grant_batches;
CREATE INDEX grant_batches_approved ON grant_batches(approved_at);

CREATE TABLE license_keys_k0a (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash       TEXT    NOT NULL UNIQUE,
  code_last4      TEXT    NOT NULL,
  plan            TEXT,
  days            INTEGER NOT NULL DEFAULT 0 CHECK (days >= 0),
  note            TEXT,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL,
  redeemed_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at     INTEGER,
  revoked_at      INTEGER,
  batch_id        INTEGER REFERENCES grant_batches(id),
  recipient_tg_id TEXT,
  recipient_email TEXT,
  recipient_label TEXT,
  redemptions     INTEGER NOT NULL DEFAULT 0,
  revoke_mode     TEXT    CHECK (revoke_mode IN ('unredeemed','end_access')),
  revoke_reason   TEXT,
  hash_v          INTEGER NOT NULL DEFAULT 1
);
INSERT INTO license_keys_k0a (id, code_hash, code_last4, plan, days, note, created_by, created_at, redeemed_by, redeemed_at, revoked_at, batch_id, redemptions)
SELECT id, code_hash, code_last4, plan, days, note, created_by, created_at, redeemed_by, redeemed_at, revoked_at, batch_id,
  CASE WHEN redeemed_at IS NOT NULL THEN 1 ELSE 0 END
FROM license_keys;
DROP TABLE license_keys;
ALTER TABLE license_keys_k0a RENAME TO license_keys;
CREATE INDEX license_keys_batch ON license_keys(batch_id);
CREATE INDEX license_keys_created ON license_keys(created_at);

CREATE TABLE grant_redemptions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code_id         INTEGER NOT NULL REFERENCES license_keys(id),
  batch_id        INTEGER REFERENCES grant_batches(id),
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at              INTEGER NOT NULL,
  days            INTEGER NOT NULL DEFAULT 0,
  credits         INTEGER NOT NULL DEFAULT 0,
  subscription_id INTEGER,
  credit_grant_id INTEGER,
  device_fph      TEXT,
  ended_at        INTEGER,
  ended_reason    TEXT,
  UNIQUE (code_id, user_id)
);
CREATE INDEX grant_redemptions_user ON grant_redemptions(user_id, at);
CREATE INDEX grant_redemptions_batch ON grant_redemptions(batch_id, at);
INSERT INTO grant_redemptions (code_id, batch_id, user_id, at, days, subscription_id)
SELECT k.id, k.batch_id, k.redeemed_by, k.redeemed_at, k.days,
  (SELECT s.id FROM subscriptions s WHERE s.provider = 'key' AND s.provider_sub_id = 'key:' || k.id)
FROM license_keys k WHERE k.redeemed_at IS NOT NULL AND k.redeemed_by IS NOT NULL;

CREATE TABLE credit_grants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credits       INTEGER NOT NULL CHECK (credits > 0),
  bucket        TEXT    NOT NULL DEFAULT 'bonus' CHECK (bucket IN ('bonus')),
  source        TEXT    NOT NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  revoke_reason TEXT,
  synced_at     INTEGER
);
CREATE INDEX credit_grants_user ON credit_grants(user_id, created_at);

CREATE TABLE grant_limits (
  name       TEXT    PRIMARY KEY,
  value      INTEGER NOT NULL CHECK (value >= 0),
  hard       INTEGER NOT NULL CHECK (hard IN (0, 1)),
  updated_by TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO grant_limits (name, value, hard, updated_by, updated_at) VALUES
  ('codes_day', 50, 1, 'migration', 0),
  ('codes_month', 200, 1, 'migration', 0),
  ('activations_month', 300, 1, 'migration', 0),
  ('credits_month', 6000, 1, 'migration', 0),
  ('days_month', 3600, 1, 'migration', 0),
  ('ru_tester_active', 20, 1, 'migration', 0),
  ('person_days_year', 180, 0, 'migration', 0),
  ('person_credits_month', 2000, 0, 'migration', 0),
  ('code_days', 90, 0, 'migration', 0);

CREATE TABLE limit_changes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL REFERENCES grant_limits(name),
  old_value    INTEGER NOT NULL,
  new_value    INTEGER NOT NULL,
  op_id        INTEGER NOT NULL,
  cancel_hash  TEXT    NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  effective_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  applied_at   INTEGER
);

CREATE TABLE staff (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id),
  role       TEXT    NOT NULL CHECK (role IN ('owner','support')),
  granted_by TEXT    NOT NULL,
  granted_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE UNIQUE INDEX staff_one_owner ON staff(role) WHERE role = 'owner' AND revoked_at IS NULL;

CREATE TABLE webauthn_credentials (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT    NOT NULL UNIQUE,
  public_key    BLOB    NOT NULL,
  alg           INTEGER NOT NULL,
  counter       INTEGER NOT NULL DEFAULT 0,
  backed_up     INTEGER NOT NULL DEFAULT 0,
  transports    TEXT,
  label         TEXT,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  revoked_at    INTEGER
);

CREATE TABLE webauthn_challenges (
  challenge  TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  purpose    TEXT    NOT NULL CHECK (purpose IN ('register')),
  ref        TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

CREATE TABLE owner_bootstrap (
  token_hash TEXT    PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  session_id INTEGER,
  user_id    INTEGER,
  registered INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER
);

CREATE TABLE admin_ops (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  session_id    INTEGER,
  kind          TEXT    NOT NULL,
  payload       TEXT    NOT NULL,
  op_hash       TEXT    NOT NULL,
  challenge     TEXT    NOT NULL UNIQUE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  confirmed_at  INTEGER,
  credential_id INTEGER,
  executed_at   INTEGER,
  result_ref    TEXT,
  failed_reason TEXT
);

CREATE TABLE admin_state (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  fail_count       INTEGER NOT NULL DEFAULT 0,
  locked_until     INTEGER,
  quarantine_until INTEGER,
  updated_at       INTEGER NOT NULL
);
INSERT INTO admin_state (id, fail_count, updated_at) VALUES (1, 0, 0);

ALTER TABLE audit_log ADD COLUMN actor TEXT;
ALTER TABLE audit_log ADD COLUMN ip_tag TEXT;
ALTER TABLE audit_log ADD COLUMN segment TEXT;
ALTER TABLE audit_log ADD COLUMN prev_hash TEXT;
ALTER TABLE audit_log ADD COLUMN hash TEXT;

CREATE TABLE audit_retention (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  min_open TEXT    NOT NULL
);
INSERT INTO audit_retention (id, min_open) VALUES (1, '0000-00');

CREATE TABLE audit_anchors (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  segment      TEXT    NOT NULL,
  last_id      INTEGER NOT NULL,
  last_hash    TEXT    NOT NULL,
  reason       TEXT    NOT NULL CHECK (reason IN ('action','daily','segment_close')),
  created_at   INTEGER NOT NULL,
  sent_tg_at   INTEGER,
  sent_mail_at INTEGER
);

CREATE TABLE redeem_failures (
  bucket       TEXT    NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE bot_contacts (
  tg_id         TEXT    PRIMARY KEY,
  username      TEXT,
  language_code TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL
);

CREATE TABLE owner_notices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT    NOT NULL,
  text       TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  sent_at    INTEGER
);
CREATE INDEX owner_notices_kind ON owner_notices(kind, created_at);

ALTER TABLE users ADD COLUMN region_profile TEXT NOT NULL DEFAULT 'std' CHECK (region_profile IN ('std','ru_by','closed'));
`,
      // the journal before К0a joins the chain: segments, actors and hashes for every existing row
      (db) => {
        const rows = db.prepare("SELECT * FROM audit_log ORDER BY id").all() as AuditRow[];
        const update = db.prepare("UPDATE audit_log SET actor = ?, segment = ?, prev_hash = ?, hash = ? WHERE id = ?");
        let prev = AUDIT_GENESIS;
        for (const r of rows) {
          const actor = r.actor_user_id != null ? `user:${r.actor_user_id}` : "system";
          const segment = auditSegment(r.at);
          const hash = auditRowHash(prev, { ...r, actor, segment, ip_tag: null });
          update.run(actor, segment, prev, hash, r.id);
          prev = hash;
        }
      },
      /* sql */ `
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
WHEN OLD.segment >= (SELECT min_open FROM audit_retention WHERE id = 1)
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`,
      // 24 §4.7: keys issued before К0a (admin keys, the old CLI with up to 3 660 days) stop being bearer
      // documents. The number of usable keys is journaled first; the batch-less ones go into one «legacy»
      // batch that needs a signed-in account, dies 30 days after the migration and gives at most 90 days.
      // The owner can revoke the whole batch in the admin if he does not know who has the keys.
      (db, { now }) => {
        const one = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
        const keysUnused = one(
          `SELECT COUNT(*) AS n FROM license_keys k LEFT JOIN grant_batches b ON b.id = k.batch_id
           WHERE k.redeemed_at IS NULL AND k.revoked_at IS NULL AND (k.batch_id IS NULL OR (b.status = 'active' AND b.redeem_by >= ?))`,
          now,
        );
        const legacyTotal = one("SELECT COUNT(*) AS n FROM license_keys WHERE batch_id IS NULL");
        const legacyUnused = one("SELECT COUNT(*) AS n FROM license_keys WHERE batch_id IS NULL AND redeemed_at IS NULL AND revoked_at IS NULL");
        let batch: number | null = null;
        const redeemBy = now + 30 * DAY;
        if (legacyTotal > 0) {
          batch = Number(
            db
              .prepare(
                `INSERT INTO grant_batches (kind, plan, access_days, code_count, redeem_by, identity_required, series, purpose, note,
                   status, created_by, created_at, approved_at, codes_minted)
                 VALUES ('licence', 'pro_month', 90, ?, ?, 1, 'legacy', 'other', 'Keys issued before К0a (migration 6)', 'active', 'migration', ?, ?, 1)`,
              )
              .run(legacyTotal, redeemBy, now, now).lastInsertRowid,
          );
          db.prepare("UPDATE license_keys SET batch_id = ? WHERE batch_id IS NULL").run(batch);
          db.prepare("UPDATE license_keys SET days = MIN(days, 90) WHERE batch_id = ? AND redeemed_at IS NULL").run(batch);
        }
        audit({ db, now: () => now }, "keys.legacy_migrated", {
          actor: "migration",
          target: batch,
          meta: { keysUnused, legacyTotal, legacyUnused, redeemBy: batch ? new Date(redeemBy).toISOString() : null, maxDays: 90 },
        });
      },
    ],
  },
  {
    version: 7,
    name: "hub_youtube",
    // E15.1, Obsidian «22 Импорт с YouTube» §4.6, §4.12 and «16 Понимание трендов» §3.1: a creator connects
    // their own channel through Google sign-in on the Hub page. Kept while connected: the channel id and
    // title and the refresh token (AES-256-GCM, key derived from the server secret). Video data from the
    // API is fetched when the page asks and never stored. Disconnecting deletes the row at once (III.D.2.c
    // allows 7 days); a token Google reports revoked deletes it the same way.
    sql: /* sql */ `
CREATE TABLE youtube_connections (
  user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  channel_id        TEXT    NOT NULL,
  channel_title     TEXT    NOT NULL,
  refresh_token_enc TEXT    NOT NULL,
  scope             TEXT    NOT NULL,
  connected_at      INTEGER NOT NULL,
  last_used_at      INTEGER
);
`,
  },
  {
    version: 8,
    name: "k0a_override_caps",
    // Review of К0a: a batch's written reason lifts only the soft caps it was given for (24 §4.4), not
    // every personal cap at activation. The caps check stores them when the batch is issued or approved;
    // a batch without the column filled (none in production yet) lifts nothing.
    sql: /* sql */ `
ALTER TABLE grant_batches ADD COLUMN override_caps TEXT;
`,
  },
  {
    version: 9,
    name: "k0b_admin_sessions",
    // К0b (Obsidian «24 Кабинет, оплата и ключи» §4.1, §4.9–4.11, §8 К0b) and the sprint-3 site tasks:
    // - admin_sessions: the admin's own session after a passkey assertion (or a recovery code), a separate
    //   SameSite=Strict cookie, 12 hours at most and 30 minutes of inactivity; role owner | support.
    // - recovery_codes: 10 one-time codes (HMAC only) the owner keeps on paper; one turns on the quarantine.
    // - admin_tokens: one-time links — «Это не я — закрыть админку» after a recovery sign-in, and the
    //   invitation of a «support» helper to register a passkey (10 minutes, one browser session).
    // - webauthn_challenges gains the 'login' purpose (a transient table: rebuilt empty).
    // - admin_state.closed_at: the admin closed by that link until a new owner:bootstrap.
    // - webauthn_credentials.added_via: bootstrap | op | invite | recovery:<admin session> (the close link
    //   revokes keys a recovery session added).
    // - licence_revocations: what the gateway must stop accepting before a token's exp (users whose access
    //   ended early); unlinked devices come from devices.revoked_at.
    // - ops_state: small monitor state (the Telegram webhook address seen last, the last SSH alert).
    // - page_counts: the cookie-less visit counter (E19.8): day × path × source, no IP, no identifiers.
    steps: [
      /* sql */ `
CREATE TABLE admin_sessions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  role          TEXT    NOT NULL CHECK (role IN ('owner','support')),
  token_hash    TEXT    NOT NULL UNIQUE,
  via           TEXT    NOT NULL CHECK (via IN ('passkey','recovery')),
  credential_id INTEGER,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  revoked_at    INTEGER,
  revoke_reason TEXT,
  passkey_added INTEGER NOT NULL DEFAULT 0 CHECK (passkey_added IN (0, 1))
);
CREATE INDEX admin_sessions_user ON admin_sessions(user_id, revoked_at);

CREATE TABLE recovery_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  code_hash  TEXT    NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  used_at    INTEGER,
  revoked_at INTEGER
);

CREATE TABLE admin_tokens (
  token_hash TEXT    PRIMARY KEY,
  kind       TEXT    NOT NULL CHECK (kind IN ('close','invite')),
  user_id    INTEGER NOT NULL,
  ref        INTEGER,
  session_id INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

DROP TABLE webauthn_challenges;
CREATE TABLE webauthn_challenges (
  challenge  TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  purpose    TEXT    NOT NULL CHECK (purpose IN ('register','login')),
  ref        TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

ALTER TABLE admin_state ADD COLUMN closed_at INTEGER;
ALTER TABLE webauthn_credentials ADD COLUMN added_via TEXT;

CREATE TABLE licence_revocations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT    NOT NULL CHECK (kind IN ('user','device')),
  subject    TEXT    NOT NULL,
  before_at  INTEGER NOT NULL,
  reason     TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX licence_revocations_created ON licence_revocations(created_at);

CREATE TABLE ops_state (
  key        TEXT    PRIMARY KEY,
  value      TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE page_counts (
  day    TEXT    NOT NULL,
  path   TEXT    NOT NULL,
  source TEXT    NOT NULL,
  n      INTEGER NOT NULL,
  PRIMARY KEY (day, path, source)
);
`,
    ],
  },
  {
    version: 10,
    name: "wave2_founders_regions",
    // - grant_batches.cohort: «Тестеры, волна 2» (E19.3, 23.11) — the cloud-brain group; R0.5: nobody located in
    //   Russia or Belarus activates it; the licence carries the cohort so the cloud side can tell its testers.
    // - founders_seats (E8.2, 24 §2.11, 04 §13): the Founders run — its own member numbers in order (not the
    //   account id), 300 lifetime seats at most, «Год» its own series; a seat is reserved (plan B of gate K: the
    //   number and the price are fixed, payment when the checkout is ready), paid, gifted or refunded.
    // - region_reviews: «Я не в России — проверить» (23 §2.5 (з), 24 К1 criterion 11) — a request the owner reviews.
    sql: /* sql */ `
ALTER TABLE grant_batches ADD COLUMN cohort TEXT CHECK (cohort IS NULL OR cohort IN ('wave2'));

CREATE TABLE founders_seats (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  series      TEXT    NOT NULL CHECK (series IN ('lifetime','year')),
  number      INTEGER NOT NULL CHECK (number >= 1),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  status      TEXT    NOT NULL CHECK (status IN ('reserved','paid','gift','refunded','released')),
  price_minor INTEGER,
  currency    TEXT,
  provider    TEXT,
  payment_ref TEXT,
  created_at  INTEGER NOT NULL,
  paid_at     INTEGER,
  cloud_until INTEGER,
  ended_at    INTEGER,
  UNIQUE (series, number)
);
CREATE UNIQUE INDEX founders_one_live_seat ON founders_seats(user_id, series) WHERE status IN ('reserved','paid','gift');
CREATE UNIQUE INDEX founders_payment ON founders_seats(provider, payment_ref) WHERE payment_ref IS NOT NULL;

CREATE TABLE region_reviews (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  declared_country TEXT,
  ip_country       TEXT,
  created_at       INTEGER NOT NULL,
  resolved_at      INTEGER,
  outcome          TEXT
);
CREATE INDEX region_reviews_open ON region_reviews(resolved_at, created_at);
`,
  },
  {
    version: 11,
    name: "founders_expiry_audit_segment_index",
    // Review of 18.10:
    // - founders_seats.expires_at: a plan-B reservation costs nothing, so it lapses after 7 days (the jobs and every
    //   write that assigns a number release lapsed ones: their number goes to the next taker). NULL for paid,
    //   gifted and refunded seats.
    // - audit_log(segment, id): the 5-minute segment job finds a month's first and last row by index instead of
    //   grouping the whole journal.
    // - licence_revocations(kind, subject, before_at): every licence refresh looks up its account's last revocation
    //   (a token issued in the second of a revocation gets the next second as iat, domain/licence.ts).
    sql: /* sql */ `
ALTER TABLE founders_seats ADD COLUMN expires_at INTEGER;
CREATE INDEX founders_reserved_expiry ON founders_seats(expires_at) WHERE status = 'reserved';
CREATE INDEX audit_log_segment ON audit_log(segment, id);
CREATE INDEX licence_revocations_subject ON licence_revocations(kind, subject, before_at);
`,
  },
  {
    version: 12,
    name: "owner_decisions",
    // The owner's decisions for the gateway (contract v1 §3, domain/owner-decisions.ts):
    // - gateway_pending: the gateway's last snapshot of what waits for the owner, replaced whole on every push (no
    //   evidence: kind, ref, the site's user id, when, a short summary). Its arrival time sits in ops_state.
    // - owner_decisions: one row per decision the owner signed with a passkey operation; the EdDSA JWT is signed once
    //   and stored (the feed serves it as is); ack_* is the gateway's first acknowledgement.
    sql: /* sql */ `
CREATE TABLE gateway_pending (
  kind       TEXT    NOT NULL CHECK (kind IN ('csam_hold', 'grant_over_cap', 'moderation_event')),
  ref        TEXT    NOT NULL,
  user_ref   TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  summary    TEXT    NOT NULL,
  PRIMARY KEY (kind, ref)
);

CREATE TABLE owner_decisions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  jti             TEXT    NOT NULL UNIQUE,
  kind            TEXT    NOT NULL CHECK (kind IN ('hold_release', 'grant_approve', 'grant_reject', 'false_positive')),
  pending_kind    TEXT    NOT NULL CHECK (pending_kind IN ('csam_hold', 'grant_over_cap', 'moderation_event')),
  ref             TEXT    NOT NULL,
  user_ref        TEXT    NOT NULL,
  summary         TEXT    NOT NULL,
  item_created_at INTEGER NOT NULL,
  note            TEXT,
  op_id           INTEGER REFERENCES admin_ops(id),
  actor           INTEGER NOT NULL,
  kid             TEXT    NOT NULL,
  jwt             TEXT    NOT NULL,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  ack_state       TEXT    CHECK (ack_state IN ('applied', 'rejected')),
  ack_reason      TEXT,
  acked_at        INTEGER
);
CREATE INDEX owner_decisions_item ON owner_decisions(pending_kind, ref, id);
`,
  },
  {
    version: 13,
    name: "k1_handoff_founders_checkout",
    // К1 (E8.2, 24 §3.2, §2.8):
    // - sessions.via: NULL for a sign-in, 'handoff' for the one-hour session a linked desktop opens (no sliding, no
    //   linking codes, keys, sign-ins or admin); device_id names the computer behind it.
    // - handoff_codes: the one-time desktop link — only the SHA-256 of a 128-bit code, 60 s, used once.
    // - devices.handoff_at: the first cabinet opened from a computer tells its owner once.
    // - founders_checkouts: a Freemius checkout opened for a seat — the number held for an hour, the price shown
    //   honoured for 48 h (a late webhook or 3-D Secure); the buyer is matched by the confirmed e-mail.
    // - refund_requests: a member's Founders refund within 14 days, executed by the owner at the checkout (money
    //   operations stay with the owner); tg_id/email keep «one refund per person» across accounts.
    // - payments.refunded_at: the refund line of the money journal; waitlist.early_mail_at: the 07.12 letter, once.
    sql: /* sql */ `
ALTER TABLE sessions ADD COLUMN via TEXT;
ALTER TABLE sessions ADD COLUMN device_id TEXT;

CREATE TABLE handoff_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash  TEXT    NOT NULL UNIQUE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  TEXT    NOT NULL,
  next       TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX handoff_codes_expiry ON handoff_codes(expires_at);
ALTER TABLE devices ADD COLUMN handoff_at INTEGER;

CREATE TABLE founders_checkouts (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  series      TEXT    NOT NULL CHECK (series IN ('lifetime','year')),
  number      INTEGER NOT NULL,
  price_minor INTEGER NOT NULL,
  plan_id     TEXT    NOT NULL,
  email       TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  hold_until  INTEGER NOT NULL,
  price_until INTEGER NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid')),
  payment_ref TEXT
);
CREATE INDEX founders_checkouts_user ON founders_checkouts(user_id, series, created_at);

CREATE TABLE refund_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id   INTEGER NOT NULL UNIQUE REFERENCES payments(id),
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('founders','subscription')),
  amount_minor INTEGER NOT NULL,
  currency     TEXT    NOT NULL,
  tg_id        TEXT,
  email        TEXT,
  created_at   INTEGER NOT NULL,
  resolved_at  INTEGER,
  outcome      TEXT
);

ALTER TABLE payments ADD COLUMN refunded_at INTEGER;
ALTER TABLE waitlist ADD COLUMN early_mail_at INTEGER;
`,
  },
  {
    version: 14,
    name: "k2_credit_lines",
    // К2 v0 (24 §2.5, contract §4 of gateway/src/site/contract.ts): the cabinet's credit journal. The gateway pushes
    // the lines it derives from its double-entry ledger; the site keeps the first copy of each id (idempotent) and
    // never computes balances of its own — the cabinet's totals are sums of these rows.
    // - credits: signed whole credits; wholesale_micros / our_cents: the contract's USD magnitudes, exact integers.
    // - accrual: which of the four ways credits come in (payment | owner | refund | invite) for a positive line,
    //   NULL for charge / expire / revoke; site_grant_id: the site's credit_grants row a bonus grant line was matched
    //   to when the line carries no `source` (one line per row).
    sql: /* sql */ `
CREATE TABLE credit_lines (
  id               TEXT    PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at               INTEGER NOT NULL,
  kind             TEXT    NOT NULL CHECK (kind IN ('grant','renew','charge','refund','expire','revoke')),
  credits          INTEGER NOT NULL,
  bucket           TEXT    NOT NULL CHECK (bucket IN ('bonus','subscription','pack')),
  job_id           TEXT,
  model            TEXT,
  wholesale_micros INTEGER,
  our_cents        INTEGER,
  source           TEXT,
  accrual          TEXT    CHECK (accrual IN ('payment','owner','refund','invite')),
  site_grant_id    INTEGER,
  received_at      INTEGER NOT NULL
);
CREATE INDEX credit_lines_user_at ON credit_lines(user_id, at DESC, id DESC);
CREATE INDEX credit_lines_user_job ON credit_lines(user_id, job_id) WHERE job_id IS NOT NULL;
CREATE UNIQUE INDEX credit_lines_site_grant ON credit_lines(site_grant_id) WHERE site_grant_id IS NOT NULL;
`,
  },
  {
    version: 15,
    name: "declared_closed_sticky",
    // R0.4 (23 §2.5 (з)): once a member declares Russia, Belarus or a closed country, the checkout stays closed for
    // the account even if he changes the answer later — only the owner's confirmed region.resolve («Я не в России —
    // проверить») clears declared_closed_at. region_profile is not touched (features never depend on the region,
    // owner decision 18.10.2026). The list is the one of this date (domain/regions.ts RU_BY + CLOSED_COUNTRIES).
    sql: /* sql */ `
ALTER TABLE users ADD COLUMN declared_closed_at INTEGER;
UPDATE users SET declared_closed_at = COALESCE(declared_country_at, created_at) WHERE declared_country IN ('RU','BY','CU','IR','KP','SY');
`,
  },
];
