import type { Hono } from "hono";
import { z } from "zod";
import { isLocale } from "../../src/i18n/locales.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type {
  CancelPreview,
  EntitlementView,
  FoundersSeatView,
  MeResponse,
  PaymentView,
  PersonalKeyRevealResponse,
  PersonalKeyView,
  ProviderId,
} from "../../src/shared/api-types.ts";
import { personalKeyMeta, revealPersonalKey, rotatePersonalKey } from "../domain/personal-keys.ts";
import type { Deps } from "../deps.ts";
import { DAY_MS } from "../deps.ts";
import { foundersRefundOffer, hadRefund, seatView, type SeatRow } from "../domain/founders.ts";
import { refundRefused } from "../domain/refunds.ts";
import { notifyMemberLater } from "../domain/member-notify.ts";
import { emailOf, telegramIdOf } from "../domain/users.ts";
import { notifyLater } from "../lib/notify.ts";
import type { Ctx } from "../http.ts";
import { audit } from "../domain/audit.ts";
import { creditCsv, creditJournal } from "../domain/credit-lines.ts";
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
import { jsonBody, rateLimit, requireFullSession, requireUser, type AppEnv } from "../http.ts";

/** The member's paid or gifted Founders seats with the refund each may get now (24 §2.11, §2.8). */
export function foundersCards(deps: Deps, userId: number): FoundersSeatView[] {
  const rows = deps.db.prepare("SELECT * FROM founders_seats WHERE user_id = ? AND status IN ('paid','gift') ORDER BY series = 'lifetime' DESC, id").all(userId) as SeatRow[];
  return rows.map((s) => {
    const offer = foundersRefundOffer(deps, s);
    return { ...seatView(s)!, refund: offer ? { ...offer, until: new Date(offer.until).toISOString() } : null, portalUrl: s.provider === "freemius" ? deps.config.FREEMIUS_PORTAL_URL : null };
  });
}

/**
 * `ip` (the request's client address) hides the admin entry outside the admin network, where /admin
 * answers 404 anyway (security.ts). Without it (internal callers) the plain admin check is used. `c` adds the
 * session kind (a desktop's one-hour session, 24 §3.2).
 */
export function buildMe(deps: Deps, userId: number, ip?: string, c?: Ctx): MeResponse {
  const user = getUser(deps, userId);
  if (!user) throw new HttpError(401, "unauthorized");
  const founders = foundersCards(deps, userId);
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
      // a Founders member carries the seat number of the run, never the account id (24 §2.11)
      memberNo: founders[0]?.number ?? user.id,
      displayName: user.display_name || "—",
      locale: user.locale,
      createdAt: new Date(user.created_at).toISOString(),
      isAdmin: isAdmin(deps, userId) && (ip === undefined || adminNetworkAllowed(deps.config, ip)),
      identities: identityViews(deps, userId),
      declaredCountry: user.declared_country,
      regionProfile: user.region_profile ?? "std",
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
    founders,
    session: sessionView(deps, c),
  };
}

function sessionView(deps: Deps, c: Ctx | undefined): MeResponse["session"] {
  const id = c?.get("sessionId");
  if (!c || !id) return { via: "login", expiresAt: null };
  const row = deps.db.prepare("SELECT expires_at FROM sessions WHERE id = ?").get(id) as { expires_at: number } | undefined;
  return { via: c.get("sessionVia") === "handoff" ? "handoff" : "login", expiresAt: row ? new Date(row.expires_at).toISOString() : null };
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
    refunded_at: number | null;
  }>;
  return rows.map((p) => ({
    id: p.id,
    provider: p.provider,
    plan: (p.plan as PaymentView["plan"]) ?? null,
    refundedAt: p.refunded_at ? new Date(p.refunded_at).toISOString() : null,
    amountMinor: p.amount_minor,
    currency: p.currency,
    status: p.status,
    paidAt: p.paid_at ? new Date(p.paid_at).toISOString() : null,
    createdAt: new Date(p.created_at).toISOString(),
  }));
}

/** The subscription behind the member's access now (the entitlement's winning row). */
function currentSubscription(deps: Deps, userId: number): SubscriptionRow | null {
  const ent = getEntitlement(deps, userId);
  return ent?.subscription_id ? ((deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(ent.subscription_id) as SubscriptionRow | undefined) ?? null) : null;
}

/**
 * The refund a subscription may get now (24 §2.8, the fallback rules while the checkouts' partial refunds are unknown):
 * its first and only payment, in full, within 7 days for a month or a quarter and 14 days for a year; once per person.
 * The usage rule (the most used limit under 20 %) is the owner's check when he executes it — the site does not see
 * the gateway's usage yet (K2).
 */
function subscriptionRefundOffer(deps: Deps, sub: SubscriptionRow): { paymentId: number; amountMinor: number; currency: string; until: number; requested: boolean } | null {
  if (sub.provider === "trial" || sub.provider === "key" || sub.provider === "founders" || sub.status === "refunded") return null;
  const pays = deps.db.prepare("SELECT id, amount_minor, currency, paid_at FROM payments WHERE subscription_id = ? AND status = 'paid'").all(sub.id) as Array<{ id: number; amount_minor: number | null; currency: string | null; paid_at: number | null }>;
  if (pays.length !== 1) return null;
  const p = pays[0];
  if (p.amount_minor == null || !p.currency || !p.paid_at || refundRefused(deps, p.id)) return null;
  const until = p.paid_at + (sub.plan === "pro_year" ? 14 : 7) * DAY_MS;
  if (deps.now() > until) return null;
  const requested = deps.db.prepare("SELECT 1 FROM refund_requests WHERE payment_id = ? AND resolved_at IS NULL").get(p.id) != null;
  if (!requested && hadRefund(deps, sub.user_id, p.id)) return null;
  return { paymentId: p.id, amountMinor: p.amount_minor, currency: p.currency, until, requested };
}

export function meRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.get("/api/me", (c) => c.json(buildMe(deps, requireUser(c), c.get("ip"), c)));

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
    return c.json(buildMe(deps, userId, c.get("ip"), c));
  });

  app.get("/api/me/devices", (c) => c.json(listDevices(deps, requireUser(c))));

  app.delete("/api/me/devices/:id", (c) => {
    const userId = requireUser(c);
    revokeDevice(deps, userId, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/api/me/payments", (c) => c.json(paymentViews(deps, requireUser(c))));

  // К2 v0: the credit journal the gateway pushes (domain/credit-lines.ts); a desktop-opened session may look too
  app.get("/api/me/credits", (c) => c.json(creditJournal(deps, requireUser(c), c.req.query())));
  app.get("/api/me/credits.csv", (c) => {
    const userId = requireUser(c);
    const day = new Date(deps.now()).toISOString().slice(0, 10);
    return c.body(creditCsv(deps, userId), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gargona-credits-${day}.csv"`,
      "Cache-Control": "no-store",
    });
  });

  // one screen before «Отменить продление» (24 §2.8): until when access lasts, the refund the rules allow, where to cancel
  app.get("/api/me/subscription/cancel-preview", (c) => {
    const userId = requireUser(c);
    const sub = currentSubscription(deps, userId);
    if (!sub || !sub.renews || sub.cancel_at_period_end || sub.status !== "active") throw new HttpError(409, "nothing_to_cancel");
    const provider = deps.providers.get(sub.provider);
    const offer = subscriptionRefundOffer(deps, sub);
    return c.json({
      accessUntil: new Date(sub.current_period_end).toISOString(),
      refund: offer ? { ...offer, until: new Date(offer.until).toISOString() } : null,
      canCancel: Boolean(provider?.cancel),
      manageUrl: provider?.manageUrl?.(sub) ?? null,
    } satisfies CancelPreview);
  });

  app.post("/api/me/subscription/cancel", async (c) => {
    const userId = requireUser(c);
    const sub = currentSubscription(deps, userId);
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
    // a message and a letter with the date and time (24 К1 criterion 7)
    notifyMemberLater(deps, userId, { kind: "renewal_canceled", at: deps.now(), until: sub.current_period_end });
    return c.json({ ok: true, entitlement: entitlementView(deps, userId) });
  });

  // «Возобновить» until the period ends (24 §2.8 p. 4): through the provider's API, or its own page
  app.post("/api/me/subscription/resume", async (c) => {
    const userId = requireUser(c);
    const sub = currentSubscription(deps, userId);
    if (!sub || !sub.renews || !sub.cancel_at_period_end || sub.status === "refunded" || sub.current_period_end <= deps.now()) throw new HttpError(409, "nothing_to_cancel");
    const provider = deps.providers.get(sub.provider);
    if (!provider?.resume) return c.json({ ok: false, manageUrl: provider?.manageUrl?.(sub) ?? null });
    let result;
    try {
      result = await provider.resume(sub);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      deps.log.error("resume failed", { provider: sub.provider, error: String(err) });
      throw new HttpError(502, "cancel_failed");
    }
    if (result.kind === "manage") return c.json({ ok: false, manageUrl: result.url });
    updateSubscriptionStatus(deps, sub, { status: "active", cancelAtPeriodEnd: false });
    audit(deps, "subscription.resumed", { actor: userId, target: sub.id, meta: { provider: sub.provider } });
    notifyMemberLater(deps, userId, { kind: "renewal_resumed", until: sub.current_period_end });
    return c.json({ ok: true, entitlement: entitlementView(deps, userId) });
  });

  /**
   * A refund the rules allow (24 §2.8, К1 criterion 8), with the exact amount shown before the button. Money
   * operations stay with the owner: this files the request and tells him; he refunds at the checkout, and its
   * refund event ends the purchase's access (Founders: the seat, its bonus credits, the licence).
   */
  app.post("/api/me/refund", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `refund:${userId}`);
    const { paymentId } = await jsonBody(c, z.object({ paymentId: z.number().int().positive() }));
    const pay = deps.db.prepare("SELECT * FROM payments WHERE id = ? AND user_id = ?").get(paymentId, userId) as { id: number; plan: string | null; provider: string; provider_payment_id: string; subscription_id: number | null } | undefined;
    if (!pay) throw new HttpError(404, "not_found");
    let offer: { amountMinor: number; currency: string; requested: boolean } | null = null;
    let kind: "founders" | "subscription";
    if (pay.plan === "founders_lifetime" || pay.plan === "founders_year") {
      kind = "founders";
      const seat = deps.db.prepare("SELECT * FROM founders_seats WHERE provider = ? AND payment_ref = ?").get(pay.provider, pay.provider_payment_id) as SeatRow | undefined;
      offer = seat ? foundersRefundOffer(deps, seat) : null;
    } else {
      kind = "subscription";
      const sub = pay.subscription_id ? (deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(pay.subscription_id) as SubscriptionRow | undefined) : undefined;
      const o = sub ? subscriptionRefundOffer(deps, sub) : null;
      offer = o && o.paymentId === pay.id ? o : null;
    }
    if (!offer) throw new HttpError(409, "refund_unavailable");
    if (offer.requested) return c.json({ ok: true, requested: true });
    deps.db
      .prepare(
        `INSERT INTO refund_requests (payment_id, user_id, kind, amount_minor, currency, tg_id, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(payment_id) DO NOTHING`,
      )
      .run(pay.id, userId, kind, offer.amountMinor, offer.currency, telegramIdOf(deps, userId), emailOf(deps, userId), deps.now());
    audit(deps, "refund.requested", { actor: userId, target: pay.id, meta: { kind, amountMinor: offer.amountMinor, currency: offer.currency, provider: pay.provider } });
    const amount = `${(offer.amountMinor / 100).toFixed(2)} ${offer.currency}`;
    notifyLater(deps, { kind: "refund", alarm: true, text: `Возврат: аккаунт #${userId} просит вернуть ${amount} (${kind === "founders" ? "Founders" : "подписка"}, платёж ${pay.provider} ${pay.provider_payment_id.slice(0, 40)}). Проверьте правила (14 дней, использовано < 20 %) и верните деньги в кассе — доступ закроет её событие возврата.` });
    notifyMemberLater(deps, userId, { kind: "refund_requested", amount: offer.currency === "USD" ? `$${(offer.amountMinor / 100).toFixed(2)}` : amount });
    return c.json({ ok: true, requested: true });
  });

  app.post("/api/trial/start", (c) => {
    const userId = requireUser(c);
    startTrial(deps, userId);
    return c.json({ ok: true, entitlement: entitlementView(deps, userId) satisfies EntitlementView });
  });

  // ── personal activation key (/app «Ключ лицензии») ─────────────────────────
  // the personal key links a computer: never from the desktop's one-hour session (24 §3.2)
  app.get("/api/me/key", (c) => {
    const meta = personalKeyMeta(deps, requireFullSession(c));
    return c.json({ masked: meta?.masked ?? null, createdAt: meta ? new Date(meta.createdAt).toISOString() : null } satisfies PersonalKeyView);
  });

  app.post("/api/me/key/reveal", (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.personalKey, `pkey:${userId}`);
    const { key, meta } = revealPersonalKey(deps, userId);
    return c.json({ key, masked: meta.masked, createdAt: new Date(meta.createdAt).toISOString() } satisfies PersonalKeyRevealResponse);
  });

  app.post("/api/me/key/rotate", (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.personalKey, `pkey:${userId}`);
    const { key, meta } = rotatePersonalKey(deps, userId);
    return c.json({ key, masked: meta.masked, createdAt: new Date(meta.createdAt).toISOString() } satisfies PersonalKeyRevealResponse);
  });

  // POST /api/keys/redeem lives in routes/device.ts (website session, linked app or unlinked app).
}
