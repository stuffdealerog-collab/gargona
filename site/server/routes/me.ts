import type { Hono } from "hono";
import { z } from "zod";
import { isLocale } from "../../src/i18n/locales.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type {
  EntitlementView,
  MeResponse,
  PaymentView,
  PersonalKeyRevealResponse,
  PersonalKeyView,
  ProviderId,
} from "../../src/shared/api-types.ts";
import { personalKeyMeta, revealPersonalKey, rotatePersonalKey } from "../domain/personal-keys.ts";
import type { Deps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import { activeDeviceCount, listDevices, revokeDevice } from "../domain/devices.ts";
import {
  entitlementView,
  getEntitlement,
  startTrial,
  subscriptionView,
  trialAvailable,
  updateSubscriptionStatus,
  type SubscriptionRow,
} from "../domain/entitlements.ts";
import { cleanName, getUser, identityViews, isAdmin, setDeclaredCountry, setUserLocale } from "../domain/users.ts";
import { isCountryCode } from "../../src/shared/countries.ts";
import { adminNetworkAllowed } from "../security.ts";
import { HttpError } from "../lib/errors.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, rateLimit, requireUser, type AppEnv } from "../http.ts";

/**
 * `ip` (the request's client address) hides the admin entry outside the admin network, where /admin
 * answers 404 anyway (security.ts). Without it (internal callers) the plain admin check is used.
 */
export function buildMe(deps: Deps, userId: number, ip?: string): MeResponse {
  const user = getUser(deps, userId);
  if (!user) throw new HttpError(401, "unauthorized");
  const keys = deps.db
    // every activation of this account, multi-use codes included (grant_redemptions, К0a)
    .prepare(
      `SELECT k.code_last4, r.days, r.at AS redeemed_at FROM grant_redemptions r JOIN license_keys k ON k.id = r.code_id
       WHERE r.user_id = ? ORDER BY r.at DESC, r.id DESC`,
    )
    .all(userId) as Array<{ code_last4: string; days: number; redeemed_at: number }>;
  return {
    user: {
      id: user.id,
      memberNo: user.id,
      displayName: user.display_name || "—",
      locale: user.locale,
      createdAt: new Date(user.created_at).toISOString(),
      isAdmin: isAdmin(deps, userId) && (ip === undefined || adminNetworkAllowed(deps.config, ip)),
      identities: identityViews(deps, userId),
      declaredCountry: user.declared_country,
    },
    entitlement: entitlementView(deps, userId),
    subscription: subscriptionView(
      deps,
      userId,
      (sub) => deps.providers.get(sub.provider)?.manageUrl?.(sub) ?? null,
      (sub) => Boolean(deps.providers.get(sub.provider)?.cancel),
    ),
    trialAvailable: trialAvailable(deps, userId),
    devices: { used: activeDeviceCount(deps, userId), limit: deps.config.DEVICE_LIMIT },
    redeemedKeys: keys.map((k) => ({ masked: maskLicenceKey(k.code_last4), days: k.days, redeemedAt: new Date(k.redeemed_at).toISOString() })),
  };
}

export function paymentViews(deps: Deps, userId: number): PaymentView[] {
  const rows = deps.db
    .prepare("SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 100")
    .all(userId) as Array<{
    id: number;
    provider: ProviderId;
    plan: string | null;
    amount_minor: number | null;
    currency: string | null;
    status: PaymentView["status"];
    paid_at: number | null;
    created_at: number;
  }>;
  return rows.map((p) => ({
    id: p.id,
    provider: p.provider,
    plan: (p.plan as PaymentView["plan"]) ?? null,
    amountMinor: p.amount_minor,
    currency: p.currency,
    status: p.status,
    paidAt: p.paid_at ? new Date(p.paid_at).toISOString() : null,
    createdAt: new Date(p.created_at).toISOString(),
  }));
}

export function meRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.get("/api/me", (c) => c.json(buildMe(deps, requireUser(c), c.get("ip"))));

  app.patch("/api/me", async (c) => {
    const userId = requireUser(c);
    const body = await jsonBody(
      c,
      z.object({
        // same cleaning as on sign-up: no control, zero-width or bidi-override characters
        displayName: z.string().max(200).transform((v) => cleanName(v)).pipe(z.string().min(1)).optional(),
        locale: z.string().optional(),
        // R0.2: ISO 3166-1 alpha-2 or null to clear
        declaredCountry: z
          .string()
          .trim()
          .toUpperCase()
          .refine(isCountryCode, "ISO 3166-1 alpha-2")
          .nullable()
          .optional(),
      }),
    );
    if (body.displayName) deps.db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(body.displayName, userId);
    if (body.locale && isLocale(body.locale)) setUserLocale(deps, userId, body.locale);
    if (body.declaredCountry !== undefined) {
      const before = getUser(deps, userId)?.declared_country ?? null;
      if (before !== body.declaredCountry) {
        setDeclaredCountry(deps, userId, body.declaredCountry);
        audit(deps, "user.country_declared", { actor: userId, meta: { country: body.declaredCountry } });
      }
    }
    return c.json(buildMe(deps, userId, c.get("ip")));
  });

  app.get("/api/me/devices", (c) => c.json(listDevices(deps, requireUser(c))));

  app.delete("/api/me/devices/:id", (c) => {
    const userId = requireUser(c);
    revokeDevice(deps, userId, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/api/me/payments", (c) => c.json(paymentViews(deps, requireUser(c))));

  app.post("/api/me/subscription/cancel", async (c) => {
    const userId = requireUser(c);
    const ent = getEntitlement(deps, userId);
    const sub = ent?.subscription_id
      ? (deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(ent.subscription_id) as SubscriptionRow | undefined)
      : undefined;
    if (!sub || !sub.renews || sub.cancel_at_period_end || sub.status !== "active") throw new HttpError(409, "nothing_to_cancel");
    const provider = deps.providers.get(sub.provider);
    if (!provider?.cancel) {
      const manageUrl = provider?.manageUrl?.(sub) ?? null;
      return c.json({ ok: false, manageUrl });
    }
    let result;
    try {
      result = await provider.cancel(sub);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      deps.log.error("cancel failed", { provider: sub.provider, error: String(err) });
      throw new HttpError(502, "cancel_failed");
    }
    if (result.kind === "manage") return c.json({ ok: false, manageUrl: result.url });
    updateSubscriptionStatus(deps, sub, { status: "canceled", cancelAtPeriodEnd: true });
    audit(deps, "subscription.cancel_requested", { actor: userId, target: sub.id, meta: { provider: sub.provider } });
    return c.json({ ok: true, entitlement: entitlementView(deps, userId) });
  });

  app.post("/api/trial/start", (c) => {
    const userId = requireUser(c);
    startTrial(deps, userId);
    return c.json({ ok: true, entitlement: entitlementView(deps, userId) satisfies EntitlementView });
  });

  // ── personal activation key (/app «Ключ лицензии») ─────────────────────────
  app.get("/api/me/key", (c) => {
    const meta = personalKeyMeta(deps, requireUser(c));
    return c.json({ masked: meta?.masked ?? null, createdAt: meta ? new Date(meta.createdAt).toISOString() : null } satisfies PersonalKeyView);
  });

  app.post("/api/me/key/reveal", (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.personalKey, `pkey:${userId}`);
    const { key, meta } = revealPersonalKey(deps, userId);
    return c.json({ key, masked: meta.masked, createdAt: new Date(meta.createdAt).toISOString() } satisfies PersonalKeyRevealResponse);
  });

  app.post("/api/me/key/rotate", (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.personalKey, `pkey:${userId}`);
    const { key, meta } = rotatePersonalKey(deps, userId);
    return c.json({ key, masked: meta.masked, createdAt: new Date(meta.createdAt).toISOString() } satisfies PersonalKeyRevealResponse);
  });

  // POST /api/keys/redeem lives in routes/device.ts (website session, linked app or unlinked app).
}
