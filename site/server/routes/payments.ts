import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { defaultCurrencyForLocale, isCurrency, isPaidPlanId } from "../../src/config/plans.ts";
import { createFormatters } from "../../src/i18n/dicts.ts";
import type { CheckoutResponse, CheckoutView } from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import { notifyMemberLater } from "../domain/member-notify.ts";
import { getEntitlement } from "../domain/entitlements.ts";
import { assertCheckoutOpen, requestGeo } from "../domain/regions.ts";
import { emailOf, getUser, telegramIdOf } from "../domain/users.ts";
import { randomToken, uuid } from "../lib/crypto.ts";
import { sendAlert } from "../lib/alerts.ts";
import { HttpError, PaymentMismatchError, WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, rateLimit, requireUser, type AppEnv } from "../http.ts";
import { MOCK_SIGNATURE_HEADER, mockSecret, signMockWebhook, type MockEvent } from "../payments/mock.ts";
import { journalRefusal, processEvent } from "../payments/process.ts";
import { verifyTelegramSecret } from "../payments/stars.ts";
import type { NormalizedEvent } from "../payments/types.ts";
import type { TgUpdate } from "../telegram/client.ts";
import { handleBotUpdate } from "../telegram/bot.ts";
import { botText } from "../telegram/messages.ts";

interface CheckoutRow {
  id: string;
  user_id: number;
  provider: CheckoutView["provider"];
  plan: CheckoutView["plan"];
  currency: string;
  amount_minor: number;
  status: CheckoutView["status"];
  provider_ref: string | null;
}

const WEBHOOK_LIMIT = bodyLimit({
  maxSize: 256 * 1024,
  onError: (c) => c.json({ error: "payload_too_large" }, 413),
});

/** Tell a Telegram user that a payment went through (best effort). */
async function notifyPaid(deps: Deps, userId: number | null, kind: NormalizedEvent["kind"]) {
  if (!deps.telegram || !userId || (kind !== "payment_succeeded" && kind !== "subscription_renewed")) return;
  const tg = telegramIdOf(deps, userId);
  const user = getUser(deps, userId);
  const ent = getEntitlement(deps, userId);
  if (!tg || !user || !ent) return;
  const t = botText(user.locale);
  const date = createFormatters(user.locale).date(ent.period_end);
  await deps.telegram
    .call("sendMessage", { chat_id: Number(tg), text: kind === "subscription_renewed" ? t.renewed(date) : t.paid(date) })
    .catch(() => undefined);
}

export function paymentRoutes(app: Hono<AppEnv>, deps: Deps, selfRequest: (path: string, init: RequestInit) => Promise<Response>): void {
  // ── create a checkout and get the provider page URL ─────────────────────────
  app.post("/api/checkout/:provider", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `checkout:${userId}`);
    const provider = deps.providers.get(c.req.param("provider"));
    if (!provider) throw new HttpError(404, "provider_disabled");
    const body = await jsonBody(c, z.object({ plan: z.string(), currency: z.string().optional() }));
    if (!isPaidPlanId(body.plan) || !provider.plans().includes(body.plan)) throw new HttpError(400, "plan_unavailable");
    const user = getUser(deps, userId);
    if (!user) throw new HttpError(401, "unauthorized");
    // R0.4: no checkout for Russia, Belarus or a closed territory (declared, profile or IP) — text (з)
    assertCheckoutOpen(deps, c, userId);
    // R1.7: by the profile and the country (declared, else the IP), never by the language
    const display = isCurrency(body.currency)
      ? body.currency
      : defaultCurrencyForLocale(user.locale, { country: user.declared_country ?? requestGeo(deps, c).country, profile: user.region_profile });
    if (!provider.currencies().includes(display)) throw new HttpError(400, "currency_unsupported");
    const plan = body.plan;
    const currency = provider.chargeCurrency(display);
    const amountMinor = provider.amountFor(plan, display);
    const checkoutId = uuid();
    deps.db
      .prepare(
        "INSERT INTO checkouts (id, user_id, provider, plan, currency, amount_minor, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)",
      )
      .run(checkoutId, userId, provider.id, plan, currency, amountMinor, deps.now());
    const base = deps.config.PUBLIC_URL.replace(/\/+$/, "");
    let result;
    try {
      result = await provider.createCheckout(
        { id: userId, displayName: user.display_name, email: emailOf(deps, userId), telegramId: telegramIdOf(deps, userId), locale: user.locale },
        plan,
        {
          checkoutId,
          currency,
          amountMinor,
          successUrl: `${base}/app?paid=1&checkout=${checkoutId}`,
          cancelUrl: `${base}/pricing?cancelled=1`,
        },
      );
    } catch (err) {
      deps.db.prepare("UPDATE checkouts SET status = 'failed' WHERE id = ?").run(checkoutId);
      if (err instanceof HttpError) throw err;
      deps.log.error("createCheckout failed", { provider: provider.id, error: String(err) });
      throw new HttpError(502, "checkout_failed");
    }
    deps.db.prepare("UPDATE checkouts SET provider_ref = ? WHERE id = ?").run(result.providerRef ?? null, checkoutId);
    audit(deps, "checkout.created", { actor: userId, target: checkoutId, meta: { provider: provider.id, plan } });
    return c.json({ checkoutId, url: result.url } satisfies CheckoutResponse);
  });

  app.get("/api/checkout/:id", (c) => {
    const userId = requireUser(c);
    const row = deps.db.prepare("SELECT * FROM checkouts WHERE id = ?").get(c.req.param("id")) as CheckoutRow | undefined;
    if (!row || row.user_id !== userId) throw new HttpError(404, "checkout_not_found");
    return c.json({
      id: row.id,
      provider: row.provider,
      plan: row.plan,
      amountMinor: row.amount_minor,
      currency: row.currency,
      status: row.status,
    } satisfies CheckoutView);
  });

  // ── MockProvider "pay" button: the server signs and delivers the webhook ────
  app.post("/api/mock/checkout/:id/complete", async (c) => {
    if (!deps.providers.get("mock")) throw new HttpError(404, "provider_disabled");
    const userId = requireUser(c);
    const body = await jsonBody(c, z.object({ outcome: z.enum(["paid", "failed"]) }));
    const row = deps.db.prepare("SELECT * FROM checkouts WHERE id = ?").get(c.req.param("id")) as CheckoutRow | undefined;
    if (!row || row.user_id !== userId || row.provider !== "mock") throw new HttpError(404, "checkout_not_found");
    if (row.status !== "pending") throw new HttpError(409, "checkout_done");
    const nowS = Math.floor(deps.now() / 1000);
    const event: MockEvent = {
      id: `evt_${randomToken(12)}`,
      type: body.outcome === "paid" ? "checkout.paid" : "checkout.failed",
      created: nowS,
      checkoutId: row.id,
      subscriptionId: `sub_${row.id}`,
      plan: row.plan,
      amount: row.amount_minor,
      currency: row.currency,
    };
    const raw = JSON.stringify(event);
    const res = await selfRequest("/api/webhooks/mock", {
      method: "POST",
      headers: { "Content-Type": "application/json", [MOCK_SIGNATURE_HEADER]: signMockWebhook(mockSecret(deps), raw, nowS) },
      body: raw,
    });
    if (!res.ok) throw new HttpError(502, "checkout_failed");
    return c.json({ ok: true, redirect: body.outcome === "paid" ? `/app?paid=1&checkout=${row.id}` : "/pricing?cancelled=1" });
  });

  // ── provider webhooks ────────────────────────────────────────────────────────
  app.post("/api/webhooks/:provider", WEBHOOK_LIMIT, async (c) => {
    const id = c.req.param("provider");
    const provider = id === "stars" ? null : deps.providers.get(id);
    if (!provider) throw new HttpError(404, "provider_disabled");
    const raw = await c.req.text();
    let event: NormalizedEvent | null;
    try {
      event = await provider.verifyWebhook(raw, c.req.raw.headers);
    } catch (err) {
      if (err instanceof PaymentMismatchError && err.eventId) {
        // the provider's own API contradicts the order (lava.top): a final refusal, journaled once
        journalRefusal(deps, provider.id, err, err.eventId, raw);
        if (err.firstRefusal) {
          void sendAlert(deps, "Payment does not match its order: refused", { provider: id, eventId: err.eventId, ...err.details });
        }
        deps.log.warn("webhook refused: payment does not match its order", { provider: id, reason: err.message, repeat: !err.firstRefusal });
        throw new HttpError(400, "webhook_invalid");
      }
      if (err instanceof WebhookAuthError) {
        deps.log.warn("webhook rejected", { provider: id, reason: err.message, ip: c.get("ip") });
        throw new HttpError(401, "bad_signature");
      }
      if (err instanceof WebhookPayloadError) {
        deps.log.warn("webhook payload invalid", { provider: id, reason: err.message });
        throw new HttpError(400, "webhook_invalid");
      }
      throw err;
    }
    if (!event) return c.json({ ok: true, ignored: true });
    let result;
    try {
      result = processEvent(deps, event, raw);
    } catch (err) {
      // a redelivery of an already refused event is refused again, without a second alarm
      if (err instanceof PaymentMismatchError && err.firstRefusal) {
        void sendAlert(deps, "Payment does not match its order: refused", { provider: id, eventId: event.eventId, ...err.details });
      }
      throw err;
    }
    if (result.status === "processed") void notifyPaid(deps, result.userId, event.kind);
    // cancelled at the provider's own page: the same message and letter as a cancel in the cabinet (24 К1 criterion 7)
    if (result.status === "processed" && event.kind === "subscription_canceled" && result.userId && result.subscription?.renews && !result.subscription.cancel_at_period_end) {
      notifyMemberLater(deps, result.userId, { kind: "renewal_canceled", at: deps.now(), until: result.subscription.current_period_end });
    }
    return c.json({ ok: true, duplicate: result.status === "duplicate" });
  });

  // ── Telegram bot webhook (commands, device links, Stars payments) ───────────
  app.post("/api/telegram/webhook", WEBHOOK_LIMIT, async (c) => {
    if (!deps.telegram || !deps.config.TELEGRAM_WEBHOOK_SECRET) throw new HttpError(404, "not_found");
    try {
      verifyTelegramSecret(deps, c.req.raw.headers);
    } catch {
      throw new HttpError(401, "bad_signature");
    }
    let update: TgUpdate;
    try {
      update = JSON.parse(await c.req.text()) as TgUpdate;
    } catch {
      throw new HttpError(400, "webhook_invalid");
    }
    try {
      await handleBotUpdate(deps, update);
    } catch (err) {
      // A refused payment (amount or currency differs from the order) is final: it is already in
      // webhook_events and audit_log and the owner was alarmed once. Acknowledge it, or Telegram keeps
      // redelivering it for up to a day.
      if (err instanceof PaymentMismatchError) return c.json({ ok: true, refused: true });
      // Other failures of payment updates must be retried by Telegram; anything else is acknowledged to avoid loops.
      if (update.message?.successful_payment || update.message?.refunded_payment) throw err;
      deps.log.error("bot update failed", { error: String(err) });
    }
    return c.json({ ok: true });
  });
}
