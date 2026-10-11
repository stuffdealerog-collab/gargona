/**
 * Website sign-in through the Telegram bot (needs only the bot token, no BotFather web-login setup):
 *   browser: POST /api/auth/telegram-bot/start → code + pollToken + t.me/<bot>?start=login_<code>
 *   bot:     /start login_<code> → "Sign in to <site>?" [Sign in] [Cancel]
 *   browser: POST /api/auth/telegram-bot/poll {token} → session cookie once approved
 * The poll is a POST (so the CSRF guard applies) and needs both the poll token and the httpOnly
 * SameSite=Strict nonce cookie set by /start, so only the browser that started the flow gets the
 * session: a link that makes a victim's browser poll an attacker's approved login gets nothing.
 */
import { CODE_ALPHABET } from "../../src/shared/codes.ts";
import type { BaseDeps } from "../deps.ts";
import { randomCode, randomToken, safeEqual, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;

export const BOT_LOGIN_TTL_MS = 10 * 60_000;

export interface BotLoginRow {
  code: string;
  poll_token_hash: string;
  status: "pending" | "approved" | "denied" | "consumed" | "expired";
  user_id: number | null;
  link_user_id: number | null;
  next: string;
  ua: string | null;
  created_at: number;
  expires_at: number;
  browser_nonce_hash: string | null;
}

/** Cookie that binds a bot sign-in (and an email link) to the browser that asked for it. */
export const BROWSER_NONCE_COOKIE = "grg_bn";

export function startBotLogin(deps: D, opts: { next: string; ua: string | null; linkUserId: number | null; browserNonce: string }) {
  const code = randomCode(CODE_ALPHABET, 10);
  const pollToken = randomToken(32);
  const now = deps.now();
  deps.db.prepare("DELETE FROM bot_logins WHERE expires_at <= ?").run(now - BOT_LOGIN_TTL_MS);
  deps.db
    .prepare(
      `INSERT INTO bot_logins (code, poll_token_hash, status, link_user_id, next, ua, created_at, expires_at, browser_nonce_hash)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
    )
    .run(code, sha256Hex(pollToken), opts.linkUserId, opts.next, opts.ua?.slice(0, 300) ?? null, now, now + BOT_LOGIN_TTL_MS, sha256Hex(opts.browserNonce));
  return { code, pollToken, expiresAt: now + BOT_LOGIN_TTL_MS };
}

export function findBotLogin(deps: D, code: string): BotLoginRow | null {
  const row = deps.db.prepare("SELECT * FROM bot_logins WHERE code = ?").get(code) as BotLoginRow | undefined;
  if (!row) return null;
  if ((row.status === "pending" || row.status === "approved") && row.expires_at <= deps.now()) {
    deps.db.prepare("UPDATE bot_logins SET status = 'expired' WHERE code = ?").run(code);
    return { ...row, status: "expired" };
  }
  return row;
}

export function setBotLoginResult(deps: D, code: string, status: "approved" | "denied", userId: number | null): void {
  deps.db.prepare("UPDATE bot_logins SET status = ?, user_id = ? WHERE code = ? AND status = 'pending'").run(status, userId, code);
}

/** Poll from the browser. Returns the user id exactly once, after approval. */
export function consumeBotLogin(
  deps: D,
  pollToken: string,
  browserNonce: string | null,
): { status: "pending" } | { status: "approved"; userId: number; next: string } {
  const row = deps.db.prepare("SELECT * FROM bot_logins WHERE poll_token_hash = ?").get(sha256Hex(pollToken)) as BotLoginRow | undefined;
  if (!row) throw new HttpError(404, "login_link_expired");
  // another browser holding the poll token (a forwarded or planted link) is treated as unknown
  if (!row.browser_nonce_hash || !browserNonce || !safeEqual(row.browser_nonce_hash, sha256Hex(browserNonce))) {
    throw new HttpError(404, "login_link_expired");
  }
  const now = deps.now();
  if (row.status === "denied") throw new HttpError(403, "login_link_denied");
  if (row.status === "consumed" || row.status === "expired" || row.expires_at <= now) throw new HttpError(410, "login_link_expired");
  if (row.status === "pending") return { status: "pending" };
  const res = deps.db.prepare("UPDATE bot_logins SET status = 'consumed' WHERE code = ? AND status = 'approved'").run(row.code);
  if (res.changes !== 1 || !row.user_id) throw new HttpError(410, "login_link_expired");
  return { status: "approved", userId: row.user_id, next: row.next };
}

/** "Chrome · Windows" from a User-Agent, for the bot's confirmation message. */
export function describeBrowser(ua: string | null): string {
  if (!ua) return "—";
  const browser = /YaBrowser/.test(ua)
    ? "Yandex Browser"
    : /Edg\//.test(ua)
      ? "Edge"
      : /OPR\//.test(ua)
        ? "Opera"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iOS"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} · ${os}` : browser;
}
