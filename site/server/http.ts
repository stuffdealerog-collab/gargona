/** Hono environment, request helpers and guards shared by all routes. */
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { z } from "zod";
import { isLocale, parseAcceptLanguage, pickLocale, type Locale } from "../src/i18n/locales.ts";
import type { Deps } from "./deps.ts";
import { isAdmin } from "./domain/users.ts";
import { HttpError } from "./lib/errors.ts";
import { RULES, type LimitRule } from "./lib/ratelimit.ts";

export type AppEnv = {
  Variables: {
    ip: string;
    userId: number | null;
    sessionId: number | null;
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

export function requireAdmin(deps: Deps, c: Ctx): number {
  const id = requireUser(c);
  if (!isAdmin(deps, id)) throw new HttpError(403, "admin_only");
  return id;
}

export function rateLimit(deps: Deps, rule: LimitRule, key: string): void {
  const r = deps.limiter.hit(rule, key);
  if (!r.ok) throw new HttpError(429, "rate_limited", { retryAfter: r.retryAfter }, { "Retry-After": String(r.retryAfter) });
}

/**
 * Run a key redemption with failure-only limits: refused up front when the IP, the user or the whole
 * site has too many recent failures; a failed attempt (unknown, revoked or used key) is counted after
 * the fact. Successful redemptions never count, so many people redeeming giveaway keys from one
 * carrier IP are not locked out, while guessing keys stays blocked.
 */
export function withRedeemLimits<T>(deps: Deps, ip: string, userId: number | null, fn: () => T): T {
  const buckets: Array<[LimitRule, string]> = [
    [RULES.redeemFailGlobal, "redeem-fail:global"],
    [RULES.redeemFailIp, `redeem-fail-ip:${ip}`],
    ...(userId ? ([[RULES.redeemFailUser, `redeem-fail-user:${userId}`]] as Array<[LimitRule, string]>) : []),
  ];
  for (const [rule, key] of buckets) {
    const r = deps.limiter.check(rule, key);
    if (!r.ok) throw new HttpError(429, "rate_limited", { retryAfter: r.retryAfter }, { "Retry-After": String(r.retryAfter) });
  }
  try {
    return fn();
  } catch (err) {
    if (err instanceof HttpError && (err.code === "key_invalid" || err.code === "key_used")) {
      for (const [rule, key] of buckets) deps.limiter.hit(rule, key);
    }
    throw err;
  }
}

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

