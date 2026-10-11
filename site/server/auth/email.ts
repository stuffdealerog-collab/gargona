/**
 * Email magic link (optional sign-in, mainly for receipts and lava.top buyers).
 * The link opens the SPA page /login/email?token=…, which POSTs the token: mail scanners that
 * prefetch GET links cannot burn it. Tokens are single-use, 15 minutes, stored as SHA-256.
 * In development the email (with the link) is printed to the server console.
 *
 * Login CSRF by mail (someone requests a link for their own address and sends it to you): the
 * confirm page shows which account it signs into (masked address, GET /api/auth/email/peek), and
 * warns when the link is opened in a browser other than the one that asked for it (nonce cookie).
 */
import type { Locale } from "../../src/i18n/locales.ts";
import type { BaseDeps } from "../deps.ts";
import { maskEmail } from "../domain/users.ts";
import { randomToken, safeEqual, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "mailer">;

export const MAGIC_LINK_TTL_MS = 15 * 60_000;

const TEXT: Record<Locale, { subject: string; body: (link: string) => string }> = {
  ru: {
    subject: "Вход в Gargona",
    body: (l) => `Чтобы войти в Gargona, откройте ссылку (она действует 15 минут):\n\n${l}\n\nЕсли вы не запрашивали вход, просто удалите это письмо.`,
  },
  uz: {
    subject: "Gargonaga kirish",
    body: (l) =>
      `Gargonaga kirish uchun havolani oching (u 15 daqiqa amal qiladi):\n\n${l}\n\nAgar kirishni soʻramagan boʻlsangiz, bu xatni oʻchirib tashlang.`,
  },
  en: {
    subject: "Sign in to Gargona",
    body: (l) => `Open this link to sign in to Gargona (it works for 15 minutes):\n\n${l}\n\nIf you didn't ask to sign in, just delete this email.`,
  },
};

export async function startEmailLogin(
  deps: D,
  opts: { email: string; next: string; linkUserId: number | null; locale: Locale; browserNonce: string | null },
): Promise<void> {
  const token = randomToken(32);
  const now = deps.now();
  deps.db.prepare("DELETE FROM magic_links WHERE expires_at <= ?").run(now - MAGIC_LINK_TTL_MS);
  deps.db
    .prepare(
      "INSERT INTO magic_links (token_hash, email, next, link_user_id, created_at, expires_at, browser_nonce_hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(sha256Hex(token), opts.email, opts.next, opts.linkUserId, now, now + MAGIC_LINK_TTL_MS, opts.browserNonce ? sha256Hex(opts.browserNonce) : null);
  const link = `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/login/email?token=${encodeURIComponent(token)}&lang=${opts.locale}`;
  const text = TEXT[opts.locale];
  await deps.mailer.send({ to: opts.email, subject: text.subject, text: text.body(link) });
}

export function consumeEmailLogin(deps: D, token: string): { email: string; next: string; linkUserId: number | null } {
  const row = deps.db.prepare("SELECT * FROM magic_links WHERE token_hash = ?").get(sha256Hex(token)) as
    | { token_hash: string; email: string; next: string; link_user_id: number | null; expires_at: number; used_at: number | null }
    | undefined;
  if (!row || row.used_at) throw new HttpError(400, "magic_link_invalid");
  if (row.expires_at <= deps.now()) throw new HttpError(410, "magic_link_expired");
  const res = deps.db.prepare("UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").run(deps.now(), row.token_hash);
  if (res.changes !== 1) throw new HttpError(400, "magic_link_invalid");
  return { email: row.email, next: row.next, linkUserId: row.link_user_id };
}

/** What the confirm page shows before the click: the masked address and whether this browser asked. */
export function peekEmailLogin(
  deps: D,
  token: string,
  browserNonce: string | null,
): { email: string; sameBrowser: boolean } {
  const row = deps.db.prepare("SELECT email, expires_at, used_at, browser_nonce_hash FROM magic_links WHERE token_hash = ?").get(sha256Hex(token)) as
    | { email: string; expires_at: number; used_at: number | null; browser_nonce_hash: string | null }
    | undefined;
  if (!row || row.used_at) throw new HttpError(400, "magic_link_invalid");
  if (row.expires_at <= deps.now()) throw new HttpError(410, "magic_link_expired");
  const sameBrowser = Boolean(row.browser_nonce_hash && browserNonce && safeEqual(row.browser_nonce_hash, sha256Hex(browserNonce)));
  return { email: maskEmail(row.email), sameBrowser };
}
