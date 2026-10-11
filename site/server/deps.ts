/**
 * Everything a request handler needs, passed explicitly so tests can swap the clock,
 * outbound HTTP (fetch), the Telegram client and the mailer.
 */
import type { Config } from "./config.ts";
import type { DB } from "./db/index.ts";
import type { Logger } from "./lib/log.ts";
import type { Mailer } from "./lib/mailer.ts";
import type { RateLimiter } from "./lib/ratelimit.ts";
import type { LicenceKeys } from "./lib/secrets.ts";
import type { ProviderRegistry } from "./payments/registry.ts";
import type { TelegramClient } from "./telegram/client.ts";

export interface BaseDeps {
  config: Config;
  db: DB;
  log: Logger;
  /** Clock in Unix ms. Tests move it to check expiry and grace. */
  now: () => number;
  /** Outbound HTTP (payment providers, Telegram). */
  fetch: typeof fetch;
  appSecret: Buffer;
  licenceKeys: LicenceKeys;
  limiter: RateLimiter;
  telegram: TelegramClient | null;
  mailer: Mailer;
}

export interface Deps extends BaseDeps {
  providers: ProviderRegistry;
}

export const DAY_MS = 86_400_000;
