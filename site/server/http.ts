/** Hono environment, request helpers and guards shared by all routes. */
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { z } from "zod";
import { isLocale, parseAcceptLanguage, pickLocale, type Locale } from "../src/i18n/locales.ts";
import type { Deps } from "./deps.ts";
import type { AdminCtx } from "./domain/admin-auth.ts";
import { HttpError } from "./lib/errors.ts";
import type { LimitRule } from "./lib/ratelimit.ts";

export type AppEnv = {
  Variables: {
    ip: string;
    userId: number | null;
    sessionId: number | null;
    /** `handoff`: the cabinet session a linked desktop opened (24 §3.2); null for a sign-in or no session. */
    sessionVia: "handoff" | null;
    /** The admin session (К0b: passkey sign-in, its own cookie) on /api/admin/* requests; null otherwise. */
    admin: AdminCtx | null;
    /** An admin write already told the owner (with the journal anchor); otherwise a short anchor follows. */
    ownerNotified?: boolean;
  };
};

export type Ctx = Context<AppEnv>;

export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) {
      const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1].slice(0, 64);
    }
    const real = c.req.header("x-real-ip");
    if (real) return real.trim().slice(0, 64);
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "local";
  }
}

/** Parse and validate a JSON body; 400 bad_request / validation with field messages. */
export async function jsonBody<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    const text = await c.req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, "bad_request");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    throw new HttpError(400, "validation", { fields });
  }
  return parsed.data;
}

export function queryParams<T extends z.ZodType>(c: Ctx, schema: T): z.infer<T> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw new HttpError(400, "validation");
  return parsed.data;
}

export function requireUser(c: Ctx): number {
  const id = c.get("userId");
  if (!id) throw new HttpError(401, "unauthorized");
  return id;
}

/**
 * A member action that needs a real sign-in (24 §3.2): a session the desktop opened (`via = handoff`) may look, buy,
 * cancel and enter codes, but never shows or makes linking codes and keys, links a computer, adds a sign-in or an
 * e-mail, opens the admin's setup — 403 fresh_login_required (a stolen refresh token stays a small loss).
 */
export function requireFullSession(c: Ctx): number {
  const id = requireUser(c);
  if (c.get("sessionVia") === "handoff") throw new HttpError(403, "fresh_login_required");
  return id;
}

/**
 * К0b (24 §8 criterion 1): the admin answers only to an admin session that a passkey assertion (or a recovery
 * code) started. A cabinet session — even of an account in ADMIN_TELEGRAM_IDS — gives nothing: 403 admin_only.
 */
export function requireStaff(c: Ctx): AdminCtx {
  const admin = c.get("admin");
  if (!admin) throw new HttpError(403, "admin_only");
  return admin;
}

/** Owner-only: every operation, the journal export, webhook bodies. A «support» helper gets 403 owner_only. */
export function requireOwner(c: Ctx): AdminCtx {
  const admin = requireStaff(c);
  if (admin.role !== "owner") throw new HttpError(403, "owner_only");
  return admin;
}

export function rateLimit(deps: Deps, rule: LimitRule, key: string): void {
  const r = deps.limiter.hit(rule, key);
  if (!r.ok) throw new HttpError(429, "rate_limited", { retryAfter: r.retryAfter }, { "Retry-After": String(r.retryAfter) });
}

/** Failure limits on activation live in the database since К0a (domain/redeem-limits.ts). */
export { withRedeemLimits } from "./domain/redeem-limits.ts";

/** Locale of this request: ?lang → X-Locale header → cookie → Accept-Language → ru. */
export function requestLocale(c: Context): Locale {
  const q = c.req.query("lang");
  if (isLocale(q)) return q;
  const h = c.req.header("x-locale");
  if (isLocale(h)) return h;
  const cookie = /(?:^|;\s*)grg_lang=([a-z]{2})/.exec(c.req.header("cookie") ?? "")?.[1];
  if (isLocale(cookie)) return cookie;
  const tags = parseAcceptLanguage(c.req.header("accept-language"));
  return tags.length ? pickLocale(tags) : "ru";
}

