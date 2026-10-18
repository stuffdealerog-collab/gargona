import fs from "node:fs";
import type { Hono } from "hono";
import { z } from "zod";
import { PRICES_ARE_PLACEHOLDERS } from "../../src/config/plans.ts";
import { DEFAULT_LOCALE } from "../../src/i18n/locales.ts";
import type { PublicConfig, ReleaseInfo } from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import { readAppFlags } from "../domain/app-flags.ts";
import { publicKeyResponse } from "../domain/licence.ts";
import { revocationList, signedRevocationList } from "../domain/revocations.ts";
import { countVisit } from "../domain/visits.ts";
import { RULES } from "../lib/ratelimit.ts";
import { safeEqual } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { robotsTxt, sitemapXml } from "../html.ts";
import { rateLimit, type AppEnv } from "../http.ts";

const releaseSchema = z.object({
  version: z.string().min(1).max(40),
  date: z.string().optional(),
  url: z.string().url(),
  sizeBytes: z.number().int().positive().optional(),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  minOs: z.string().max(80).optional(),
  notes: z.object({ ru: z.array(z.string()), uz: z.array(z.string()), en: z.array(z.string()) }).optional(),
});

export function publicConfig(deps: Deps): PublicConfig {
  const c = deps.config;
  return {
    env: c.NODE_ENV,
    publicUrl: c.PUBLIC_URL,
    defaultLocale: DEFAULT_LOCALE,
    channelUrl: c.TELEGRAM_CHANNEL_URL,
    botUsername: c.telegramBotEnabled ? c.TELEGRAM_BOT_USERNAME : null,
    supportTelegram: c.SUPPORT_TELEGRAM,
    supportEmail: c.SUPPORT_EMAIL,
    auth: {
      telegramOidc: c.telegramOidcEnabled,
      telegramBot: c.telegramBotEnabled && Boolean(c.TELEGRAM_WEBHOOK_SECRET || !c.isProd),
      email: c.emailLoginEnabled,
      mock: c.MOCK_AUTH,
    },
    providers: deps.providers.publicList(),
    deviceLimit: c.DEVICE_LIMIT,
    trialDays: c.TRIAL_DAYS,
    graceDays: c.GRACE_DAYS,
    licenceOfflineDays: c.LICENCE_TTL_DAYS,
    pricesArePlaceholders: PRICES_ARE_PLACEHOLDERS,
  };
}

let releaseCache: { mtimeMs: number; info: ReleaseInfo } | null = null;

export function readRelease(deps: Deps): ReleaseInfo {
  const file = deps.config.releaseFile;
  try {
    const stat = fs.statSync(file);
    if (releaseCache && releaseCache.mtimeMs === stat.mtimeMs) return releaseCache.info;
    const parsed = releaseSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!parsed.success) {
      deps.log.warn("release.json is invalid", { file });
      return { available: false };
    }
    const info: ReleaseInfo = { available: true, ...parsed.data };
    releaseCache = { mtimeMs: stat.mtimeMs, info };
    return info;
  } catch {
    return { available: false };
  }
}

export function publicRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.get("/api/health", (c) => c.json({ ok: true, time: new Date(deps.now()).toISOString() }));
  app.get("/api/config", (c) => c.json(publicConfig(deps)));
  app.get("/api/release", (c) => c.json(readRelease(deps)));
  app.get("/api/license/public-key", (c) => c.json(publicKeyResponse(deps)));
  app.get("/api/license/jwks.json", (c) => c.json({ keys: [deps.licenceKeys.publicJwk] }));
  // The cookie-less visit counter (E19.8, domain/visits.ts): page, day, source — nothing about the visitor.
  app.post("/api/hit", async (c) => {
    rateLimit(deps, RULES.pageHit, `hit:${c.get("ip")}`);
    let body: { path?: unknown; ref?: unknown } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.body(null, 204);
    }
    countVisit(deps, { path: body?.path, ref: body?.ref }, { dnt: c.req.header("dnt"), gpc: c.req.header("sec-gpc"), ua: c.req.header("user-agent") });
    return c.body(null, 204);
  });
  // The licence-token revocation list for the gateway (domain/revocations.ts): bearer token, signed body.
  app.get("/api/license/revocations", async (c) => {
    const expected = deps.config.GATEWAY_REVOCATIONS_TOKEN;
    if (!expected) throw new HttpError(404, "not_found");
    const auth = c.req.header("authorization") ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!given || !safeEqual(given, expected)) throw new HttpError(401, "unauthorized");
    const list = revocationList(deps);
    return c.json({ ...list, jwt: await signedRevocationList(deps, list) });
  });
  // The app's server switches for an app without a licence (a licensed one gets them with /api/license).
  app.get("/api/app/flags", (c) => c.json({ flags: readAppFlags(deps) }));
  app.get("/sitemap.xml", (c) => c.body(sitemapXml(deps.config.publicOrigin), 200, { "Content-Type": "application/xml; charset=utf-8" }));
  app.get("/robots.txt", (c) => c.text(robotsTxt(deps.config.publicOrigin)));
}
