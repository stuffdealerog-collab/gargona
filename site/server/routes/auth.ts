import type { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { isLocale } from "../../src/i18n/locales.ts";
import type { BotLoginPollResponse, BotLoginStartResponse, EmailPeekResponse } from "../../src/shared/api-types.ts";
import { BOT_LOGIN_TTL_MS, BROWSER_NONCE_COOKIE, consumeBotLogin, startBotLogin } from "../auth/bot-login.ts";
import { consumeEmailLogin, peekEmailLogin, startEmailLogin } from "../auth/email.ts";
import { createSession, destroySession, safeNext } from "../auth/session.ts";
import { buildAuthorizationUrl, completeAuthorization, OAUTH_STATE_COOKIE } from "../auth/telegram-oidc.ts";
import type { Deps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import { findIdentity, findOrCreateUserByIdentity, linkIdentity, normalizeEmail, setUserLocale } from "../domain/users.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, rateLimit, requestLocale, requireFullSession, type AppEnv, type Ctx } from "../http.ts";

const emailSchema = z.string().trim().max(254).email();

const NONCE_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function authRoutes(app: Hono<AppEnv>, deps: Deps): void {
  const loginOk = (c: Ctx, userId: number, via: string) => {
    createSession(deps, c, userId, { ip: c.get("ip"), ua: c.req.header("user-agent") ?? null });
    audit(deps, "auth.login", { actor: userId, target: userId, meta: { via } });
  };

  /** The browser nonce (httpOnly, SameSite=Strict); created once and reused across tabs. */
  const browserNonce = (c: Ctx): string | null => {
    const v = getCookie(c, BROWSER_NONCE_COOKIE);
    return v && NONCE_RE.test(v) ? v : null;
  };
  const ensureBrowserNonce = (c: Ctx): string => {
    const existing = browserNonce(c);
    if (existing) return existing;
    const nonce = randomToken(32);
    setCookie(c, BROWSER_NONCE_COOKIE, nonce, {
      path: "/api/auth",
      httpOnly: true,
      secure: deps.config.secureCookies,
      sameSite: "Strict",
      maxAge: 30 * 24 * 3600,
    });
    return nonce;
  };

  // ── Telegram Login (OIDC + PKCE) ─────────────────────────────────────────────
  app.get("/api/auth/telegram/start", async (c) => {
    rateLimit(deps, RULES.authStart, `auth:${c.get("ip")}`);
    const next = safeNext(c.req.query("next"));
    // adding a sign-in to an account needs a real sign-in, never the desktop's one-hour session (24 §3.2)
    const linkUserId = c.req.query("link") === "1" ? requireFullSession(c) : null;
    const { url, state } = await buildAuthorizationUrl(deps, { next, linkUserId });
    setCookie(c, OAUTH_STATE_COOKIE, state, {
      path: "/api/auth/telegram",
      httpOnly: true,
      secure: deps.config.secureCookies,
      sameSite: "Lax",
      maxAge: 600,
    });
    return c.redirect(url, 302);
  });

  app.get("/api/auth/telegram/callback", async (c) => {
    const code = c.req.query("code");
    const state = c.req.query("state");
    const cookieState = getCookie(c, OAUTH_STATE_COOKIE);
    deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/api/auth/telegram", secure: deps.config.secureCookies });
    const fail = (err: string) => c.redirect(`/login?error=${err}`, 302);
    if (!code || !state) return fail(c.req.query("error") ? "auth_failed" : "auth_state");
    try {
      const profile = await completeAuthorization(deps, { code, state, cookieState });
      let userId: number;
      if (profile.linkUserId) {
        linkIdentity(deps, profile.linkUserId, "telegram", profile.tgId, { username: profile.username, verified: true, via: "login" });
        userId = profile.linkUserId;
      } else {
        userId = findOrCreateUserByIdentity(deps, "telegram", profile.tgId, {
          displayName: profile.name,
          username: profile.username,
          locale: requestLocale(c),
          verified: true,
          via: "login",
        }).user.id;
      }
      loginOk(c, userId, "telegram_oidc");
      return c.redirect(profile.next, 302);
    } catch (err) {
      if (err instanceof HttpError) return fail(err.code);
      deps.log.error("telegram callback failed", { error: String(err) });
      return fail("auth_failed");
    }
  });

  // ── Telegram bot deep-link sign-in ───────────────────────────────────────────
  app.post("/api/auth/telegram-bot/start", async (c) => {
    if (!deps.config.telegramBotEnabled) throw new HttpError(404, "auth_disabled");
    rateLimit(deps, RULES.authStart, `auth:${c.get("ip")}`);
    const body = await jsonBody(c, z.object({ next: z.string().optional() }));
    // No account linking through the bot: a forwarded t.me link could attach someone else's Telegram.
    const { code, pollToken } = startBotLogin(deps, {
      next: safeNext(body.next),
      ua: c.req.header("user-agent") ?? null,
      linkUserId: null,
      browserNonce: ensureBrowserNonce(c),
    });
    return c.json({
      code,
      pollToken,
      deepLink: `https://t.me/${deps.config.TELEGRAM_BOT_USERNAME}?start=login_${code}`,
      expiresIn: BOT_LOGIN_TTL_MS / 1000,
      interval: 3,
    } satisfies BotLoginStartResponse);
  });

  // POST, not GET: a top-level cross-site GET may carry and set SameSite=Lax cookies, so a planted
  // link could sign a victim into the attacker's account. POST goes through the CSRF guard, and the
  // nonce cookie ties the poll to the browser that started the sign-in.
  app.post("/api/auth/telegram-bot/poll", async (c) => {
    if (!deps.config.telegramBotEnabled) throw new HttpError(404, "auth_disabled");
    const body = await jsonBody(c, z.object({ token: z.string().min(10).max(100) }));
    rateLimit(deps, RULES.botLoginPoll, `botpoll:${sha256Hex(body.token).slice(0, 32)}`);
    rateLimit(deps, RULES.botLoginPollIp, `botpoll-ip:${c.get("ip")}`);
    const r = consumeBotLogin(deps, body.token, browserNonce(c));
    if (r.status === "pending") return c.json({ status: "pending" } satisfies BotLoginPollResponse);
    loginOk(c, r.userId, "telegram_bot");
    return c.json({ status: "approved", next: r.next } satisfies BotLoginPollResponse);
  });

  // ── Email magic link ─────────────────────────────────────────────────────────
  app.post("/api/auth/email/start", async (c) => {
    if (!deps.config.emailLoginEnabled) throw new HttpError(404, "auth_disabled");
    const body = await jsonBody(c, z.object({ email: z.string(), next: z.string().optional(), locale: z.string().optional(), link: z.boolean().optional() }));
    const parsed = emailSchema.safeParse(body.email);
    if (!parsed.success) throw new HttpError(400, "email_invalid");
    const email = normalizeEmail(parsed.data);
    rateLimit(deps, RULES.emailStartIp, `email-ip:${c.get("ip")}`);
    rateLimit(deps, RULES.emailStartAddress, `email:${email}`);
    const locale = isLocale(body.locale) ? body.locale : requestLocale(c);
    await startEmailLogin(deps, {
      email,
      next: safeNext(body.next),
      linkUserId: body.link ? requireFullSession(c) : null,
      locale,
      browserNonce: ensureBrowserNonce(c),
    });
    return c.json({ ok: true, mode: deps.mailer.mode });
  });

  // The confirm page shows which account the link signs into before the click (login CSRF by mail).
  app.get("/api/auth/email/peek", (c) => {
    if (!deps.config.emailLoginEnabled) throw new HttpError(404, "auth_disabled");
    rateLimit(deps, RULES.authStart, `auth:${c.get("ip")}`);
    const token = c.req.query("token") ?? "";
    if (token.length < 10 || token.length > 200) throw new HttpError(400, "magic_link_invalid");
    return c.json(peekEmailLogin(deps, token, browserNonce(c)) satisfies EmailPeekResponse);
  });

  app.post("/api/auth/email/verify", async (c) => {
    if (!deps.config.emailLoginEnabled) throw new HttpError(404, "auth_disabled");
    const body = await jsonBody(c, z.object({ token: z.string().min(10).max(200) }));
    const consumed = consumeEmailLogin(deps, body.token);
    const { email, next } = consumed;
    // Linking only completes in the session that asked for it; anywhere else it is a plain sign-in.
    const linkUserId = consumed.linkUserId && consumed.linkUserId === c.get("userId") ? consumed.linkUserId : null;
    let userId: number;
    if (linkUserId) {
      linkIdentity(deps, linkUserId, "email", email, { verified: true, via: "login" });
      userId = linkUserId;
    } else {
      userId = findOrCreateUserByIdentity(deps, "email", email, { verified: true, locale: requestLocale(c), via: "login" }).user.id;
    }
    loginOk(c, userId, "email");
    return c.json({ ok: true, next });
  });

  // ── Development test user (MOCK_AUTH=1: loopback dev servers only, see config.ts) ──
  app.post("/api/auth/mock", async (c) => {
    if (!deps.config.MOCK_AUTH || deps.config.isProd) throw new HttpError(404, "auth_disabled");
    const body = await jsonBody(
      c,
      z.object({
        name: z.string().trim().max(64).optional(),
        telegramId: z.string().regex(/^\d{1,15}$/).optional(),
        username: z.string().regex(/^[A-Za-z0-9_]{3,32}$/).optional(),
        next: z.string().optional(),
      }),
    );
    const locale = requestLocale(c);
    const telegramId = body.telegramId ?? "100000001";
    // a test login never takes over an identity that a real Telegram sign-in created
    const existing = findIdentity(deps, "telegram", telegramId);
    if (existing && existing.via !== "mock") throw new HttpError(409, "identity_taken");
    const { user } = findOrCreateUserByIdentity(deps, "telegram", telegramId, {
      displayName: body.name || { ru: "Тестовый пользователь", uz: "Test foydalanuvchisi", en: "Test user" }[locale],
      username: body.username ?? "gargona_tester",
      locale,
      verified: true,
      via: "mock",
    });
    loginOk(c, user.id, "mock");
    return c.json({ ok: true, next: safeNext(body.next) });
  });

  app.post("/api/auth/logout", (c) => {
    destroySession(deps, c, c.get("sessionId"));
    return c.json({ ok: true });
  });

  app.post("/api/me/locale", async (c) => {
    const body = await jsonBody(c, z.object({ locale: z.string() }));
    const id = c.get("userId");
    if (id && isLocale(body.locale)) setUserLocale(deps, id, body.locale);
    return c.json({ ok: true });
  });
}
