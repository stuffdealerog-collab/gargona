/**
 * Founders (E8.2, 24 §2.11) and the checkout rules (R0.4): the sale status, plan-B reservations (gate K), the paid
 * Freemius checkout (week 7: the number and the price are pinned when it opens, 13 №334) and its webhook, early
 * access (E19.4), «Я не в России — проверить», and the owner's read-only lists.
 */
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { FoundersCheckoutResponse, FoundersStatusView } from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import {
  applyFoundersPayment,
  assertEarlyAccess,
  assertOpen,
  confirmedEmail,
  FOUNDERS_RESERVE_PER_HOUR,
  foundersStatus,
  hasEarlyAccess,
  liveSeat,
  noteReservationCap,
  openFoundersCheckout,
  refundFoundersSeat,
  releaseReservation,
  reserveSeat,
  seatView,
  type SeatRow,
} from "../domain/founders.ts";
import { refundRequestsView } from "../domain/refunds.ts";
import { accountCheckoutBlock, assertCheckoutOpen, checkoutBlock, CLOSED_COUNTRIES, cloudRegionWarning, fileRegionReview, RU_BY } from "../domain/regions.ts";
import { getUser, normalizeEmail } from "../domain/users.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater, notifyOwner } from "../lib/notify.ts";
import { RULES } from "../lib/ratelimit.ts";
import { FREEMIUS_SIGNATURE_HEADER, freemiusCheckoutUrl, parseFreemiusEvent, verifyFreemiusSignature } from "../payments/freemius.ts";
import { jsonBody, rateLimit, requireStaff, requireUser, type AppEnv } from "../http.ts";

const seriesSchema = z.object({ series: z.enum(["lifetime", "year"]) });
/** `cloudWarningSeen`: the buyer read warning (б) — the checkout of a place Anthropic does not serve needs it. */
const checkoutSchema = seriesSchema.extend({ cloudWarningSeen: z.boolean().optional() });

/** The same 256 KB as the other providers (payments.ts): /api/webhooks/* is outside the 64 KB API limit. */
const WEBHOOK_LIMIT = bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "payload_too_large" }, 413) });

const seriesName = (s: "lifetime" | "year") => (s === "lifetime" ? "пожизненного" : "«Год»");

export function foundersRoutes(app: Hono<AppEnv>, deps: Deps): void {
  // the sale as anyone sees it; a signed-in member also sees his seats, the region rule, the cloud warning and early access
  app.get("/api/founders", (c) => {
    const status = foundersStatus(deps);
    const userId = c.get("userId");
    if (!userId) return c.json({ ...status, seats: null, checkout: null } satisfies FoundersStatusView);
    const block = checkoutBlock(deps, c, userId);
    return c.json({
      ...status,
      seats: { lifetime: seatView(liveSeat(deps, userId, "lifetime")), year: seatView(liveSeat(deps, userId, "year")) },
      checkout: {
        blocked: block?.detail ?? null,
        cloudWarning: !block && cloudRegionWarning(deps, c, userId),
        earlyAccess: hasEarlyAccess(deps, userId),
        emailConfirmed: confirmedEmail(deps, userId) != null,
      },
    } satisfies FoundersStatusView);
  });

  // plan B of gate K: the next number and today's price, fixed for this account
  app.post("/api/founders/reserve", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `checkout:${userId}`);
    const { series } = await jsonBody(c, seriesSchema);
    assertOpen(deps, series);
    assertCheckoutOpen(deps, c, userId);
    assertEarlyAccess(deps, userId);
    let seat: SeatRow;
    try {
      seat = reserveSeat(deps, { userId, series });
    } catch (err) {
      capAlarm(deps, err);
      throw err;
    }
    notifyLater(deps, { kind: "founders", text: `Founders: бронь ${seriesName(series)} №${seat.number} за $${((seat.price_minor ?? 0) / 100).toFixed(2)} (аккаунт #${userId})` });
    return c.json({ seat: seatView(seat), cloudWarning: cloudRegionWarning(deps, c, userId) });
  });

  app.delete("/api/founders/reserve", async (c) => {
    const userId = requireUser(c);
    const series = c.req.query("series") === "year" ? "year" : "lifetime";
    releaseReservation(deps, { userId, series });
    return c.json({ ok: true });
  });

  /**
   * The paid checkout (FOUNDERS_SALE=freemius). In order: the sale runs on Freemius and is configured; R0.4 — never
   * for a declared country, profile or IP in Russia, Belarus or a closed territory (403 checkout_region, text (з));
   * early access; a confirmed e-mail (the paid event finds the buyer by it); warning (б) read for a place Anthropic
   * does not serve; then the number and the price are pinned for an hour and the hosted checkout opens.
   */
  app.post("/api/founders/checkout", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `checkout:${userId}`);
    const body = await jsonBody(c, checkoutSchema);
    if (deps.config.FOUNDERS_SALE !== "freemius") throw new HttpError(409, "founders_closed", { detail: deps.config.FOUNDERS_SALE === "off" ? "off" : "not_checkout" });
    const cfg = deps.config;
    if (!cfg.FREEMIUS_SECRET_KEY || !cfg.FREEMIUS_PRODUCT_ID || !cfg.FREEMIUS_PLAN_LIFETIME || !cfg.FREEMIUS_PLAN_LIFETIME_2 || !cfg.FREEMIUS_PLAN_YEAR) {
      throw new HttpError(503, "provider_disabled");
    }
    assertOpen(deps, body.series);
    assertCheckoutOpen(deps, c, userId);
    assertEarlyAccess(deps, userId);
    const email = confirmedEmail(deps, userId);
    if (!email) throw new HttpError(403, "email_required");
    if (!body.cloudWarningSeen && cloudRegionWarning(deps, c, userId)) throw new HttpError(409, "cloud_warning");
    let opened: ReturnType<typeof openFoundersCheckout>;
    try {
      opened = openFoundersCheckout(deps, { userId, series: body.series, email });
    } catch (err) {
      capAlarm(deps, err);
      throw err;
    }
    const url = freemiusCheckoutUrl({
      base: cfg.FREEMIUS_CHECKOUT_URL,
      productId: cfg.FREEMIUS_PRODUCT_ID,
      planId: opened.planId,
      email,
      series: body.series,
      locale: getUser(deps, userId)?.locale ?? "ru",
    });
    return c.json({ checkoutId: opened.checkoutId, url, seat: seatView(opened.seat)!, holdUntil: new Date(opened.holdUntil).toISOString() } satisfies FoundersCheckoutResponse);
  });

  // «Я не в России — проверить» (23 §2.5 (з)): a request for the owner; the profile changes only after his review
  app.post("/api/me/region-review", (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `region-review:${userId}`);
    const r = fileRegionReview(deps, c, userId);
    if (r.created) notifyLater(deps, { kind: "region", text: `Заявка «Я не в России — проверить» от аккаунта #${userId} (№${r.id})` });
    return c.json({ ok: true, requestId: r.id });
  });

  // Freemius: signed paid / refund events for Founders (payments/freemius.ts)
  app.post("/api/webhooks/freemius", WEBHOOK_LIMIT, async (c) => {
    const secret = deps.config.FREEMIUS_SECRET_KEY;
    if (!secret) throw new HttpError(404, "provider_disabled");
    const raw = await c.req.text();
    if (!verifyFreemiusSignature(raw, c.req.header(FREEMIUS_SIGNATURE_HEADER), secret)) throw new HttpError(401, "bad_signature");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "webhook_invalid");
    }
    const ev = parseFreemiusEvent(body);
    if (!ev) throw new HttpError(400, "webhook_invalid");
    // replay protection by the signed event id (no timestamp in the signature): processed once, never pruned
    const seen = deps.db.prepare("SELECT processed_at FROM webhook_events WHERE provider = 'freemius' AND event_id = ?").get(ev.id) as { processed_at: number | null } | undefined;
    if (seen?.processed_at) return c.json({ ok: true, duplicate: true });
    if (!seen) deps.db.prepare("INSERT INTO webhook_events (provider, event_id, received_at, signature_ok, raw_body) VALUES ('freemius', ?, ?, 1, ?)").run(ev.id, deps.now(), raw.slice(0, 64 * 1024));
    const done = (error: string | null) => deps.db.prepare("UPDATE webhook_events SET processed_at = ?, error = ? WHERE provider = 'freemius' AND event_id = ?").run(error ? null : deps.now(), error, ev.id);
    // a refusal that no later delivery can change: the event is closed for good, the owner alarmed once
    const closeFor = (reason: string) => deps.db.prepare("UPDATE webhook_events SET processed_at = ?, error = ? WHERE provider = 'freemius' AND event_id = ?").run(deps.now(), reason, ev.id);
    const evShort = ev.id.slice(0, 40);

    if (ev.type === "payment.created") {
      // a payment gives a seat only while the sale runs on Freemius, and only a live one in production: a sandbox
      // event or an early key would otherwise burn run numbers that are never given again
      const refusal = deps.config.FOUNDERS_SALE !== "freemius" ? "sale_mode" : deps.config.isProd && !ev.live ? "sandbox" : null;
      if (refusal) {
        closeFor(refusal);
        await notifyOwner(deps, {
          kind: "alarm",
          alarm: true,
          text:
            refusal === "sale_mode"
              ? `Freemius: оплата Founders, хотя продажа сейчас не через Freemius (FOUNDERS_SALE=${deps.config.FOUNDERS_SALE}; событие ${evShort}): место не выдано — проверьте платёж и верните деньги`
              : `Freemius: тестовое (sandbox) событие оплаты на боевом сервере (событие ${evShort}): место не выдано`,
        });
        return c.json({ ok: true, ignored: refusal });
      }
      const cfg = deps.config;
      const plan = ev.planId;
      const series = plan && (plan === cfg.FREEMIUS_PLAN_LIFETIME || plan === cfg.FREEMIUS_PLAN_LIFETIME_2) ? "lifetime" : plan && plan === cfg.FREEMIUS_PLAN_YEAR ? "year" : null;
      // every refusal below is final: no redelivery can change it, so the event is closed and the owner alarmed once
      // (anything but a 2xx makes Freemius resend it, and each resend would alarm again)
      if (!series || !ev.paymentId || ev.amountMinor == null || !ev.currency) {
        closeFor("unknown plan or incomplete payment");
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: платёж с неизвестным планом или без суммы (событие ${evShort}): ничего не выдано` });
        return c.json({ ok: true, ignored: "plan" });
      }
      const user = ev.email
        ? (deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'email' AND provider_uid = ? AND verified_at IS NOT NULL").get(normalizeEmail(ev.email)) as { user_id: number } | undefined)
        : undefined;
      if (!user) {
        done("no account with this confirmed e-mail");
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: оплата Founders без аккаунта с подтверждённой почтой (событие ${evShort}): свяжитесь с покупателем` });
        return c.json({ ok: true, matched: false });
      }
      // R0.4 behind the closed checkout: a payment from Russia, Belarus or a closed territory (the account's own
      // country or profile, or the country the checkout saw) gives nothing — the owner refunds it
      const payCountry = ev.country;
      if (accountCheckoutBlock(deps, user.user_id) || (payCountry && ((RU_BY as readonly string[]).includes(payCountry) || (CLOSED_COUNTRIES as readonly string[]).includes(payCountry)))) {
        closeFor("region");
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: оплата Founders из региона, где касса закрыта (R0.4; аккаунт #${user.user_id}, событие ${evShort}): место не выдано — верните деньги` });
        return c.json({ ok: true, ignored: "region" });
      }
      // E19.4 behind the gate: the product and plan ids are in the checkout URL, so while FOUNDERS_ACCESS=waitlist
      // anyone could open Freemius directly. A checkout or a reservation this site opened passed the gate already;
      // a payment around it gives no seat — the run's numbers and prices of early access are the waitlist's (decision:
      // refuse and refund, not give the seat and alarm).
      const openedHere =
        deps.db.prepare("SELECT 1 FROM founders_checkouts WHERE user_id = ? AND series = ? LIMIT 1").get(user.user_id, series) != null ||
        deps.db.prepare("SELECT 1 FROM founders_seats WHERE user_id = ? AND series = ? AND status = 'reserved' LIMIT 1").get(user.user_id, series) != null;
      if (!openedHere && !hasEarlyAccess(deps, user.user_id)) {
        closeFor("early_access");
        await notifyOwner(deps, {
          kind: "alarm",
          alarm: true,
          text: `Freemius: оплата Founders в обход раннего доступа (FOUNDERS_ACCESS=waitlist, почты нет в листе ожидания; аккаунт #${user.user_id}, событие ${evShort}): место не выдано — верните деньги`,
        });
        return c.json({ ok: true, ignored: "early_access" });
      }
      let res: ReturnType<typeof applyFoundersPayment>;
      try {
        res = applyFoundersPayment(deps, { userId: user.user_id, series, provider: "freemius", paymentRef: ev.paymentId, amountMinor: ev.amountMinor, currency: ev.currency });
      } catch (err) {
        const code = err instanceof HttpError ? err.code : "internal";
        // a transient failure: no answer to keep, Freemius sends the event again
        if (!(err instanceof HttpError) || (code !== "founders_taken" && code !== "founders_closed" && code !== "webhook_invalid")) {
          done(code);
          throw err;
        }
        const detail = typeof err.extra.detail === "string" ? err.extra.detail : null;
        closeFor(detail ? `${code}:${detail}` : code);
        const who = `аккаунт #${user.user_id}, событие ${evShort}, платёж ${ev.paymentId.slice(0, 40)}`;
        await notifyOwner(deps, {
          kind: "alarm",
          alarm: true,
          text:
            code === "webhook_invalid"
              ? `Freemius: сумма или валюта не совпадает с ценой места Founders (${who}): место не выдано — верните деньги`
              : `Freemius: оплата Founders без места — верните деньги (${code === "founders_taken" ? `у аккаунта уже есть место «${series === "lifetime" ? "пожизненный" : "Год"}»: вторая касса, повтор или продление` : "продажа закрыта"}; ${who})`,
        });
        return c.json({ ok: true, ignored: code === "webhook_invalid" ? (detail ?? "amount") : code });
      }
      done(null);
      if (res.overflow) {
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: оплата пожизненного Founders сверх тиража 300 (аккаунт #${user.user_id}): верните деньги` });
      } else if (res.seat && !res.duplicate) {
        await notifyOwner(deps, { kind: "founders", text: `Founders ${series === "lifetime" ? "пожизненный" : "«Год»"} №${res.seat.number} оплачен (аккаунт #${user.user_id})` });
      }
      return c.json({ ok: true });
    }

    if (ev.type === "payment.refund" || ev.type === "payment.refunded") {
      const seat = ev.paymentId ? refundFoundersSeat(deps, { provider: "freemius", paymentRef: ev.paymentId, actor: "webhook:freemius" }) : null;
      if (seat) await notifyOwner(deps, { kind: "founders", text: `Founders №${seat.number} (${seat.series}) возвращён через Freemius: доступ закрыт` });
      done(null);
      return c.json({ ok: true });
    }
    done(null);
    return c.json({ ok: true, ignored: ev.type.slice(0, 40) });
  });
}

/** Above the hourly cap: a launch post or someone taking the run with throwaway accounts — the owner decides. */
function capAlarm(deps: Deps, err: unknown): void {
  if (err instanceof HttpError && err.code === "founders_busy" && noteReservationCap(deps)) {
    notifyLater(deps, {
      kind: "alarm",
      alarm: true,
      text: `Founders: больше ${FOUNDERS_RESERVE_PER_HOUR} броней за час — новые брони отклоняются до конца часа. Если это не ваш анонс, выключите продажу (FOUNDERS_SALE=off) и проверьте брони в админке.`,
    });
  }
}

/** The owner's read-only lists: registered after adminRoutes, so its admin guard and anchor run before them. */
export function foundersAdminRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.get("/api/admin/founders", (c) => {
    requireStaff(c);
    const rows = deps.db.prepare("SELECT * FROM founders_seats ORDER BY series, number").all() as SeatRow[];
    return c.json({ status: foundersStatus(deps), seats: rows.map((s) => ({ ...seatView(s), userId: s.user_id, provider: s.provider })) });
  });

  app.get("/api/admin/region-reviews", (c) => {
    requireStaff(c);
    const rows = deps.db.prepare("SELECT * FROM region_reviews ORDER BY resolved_at IS NOT NULL, created_at DESC LIMIT 200").all() as Array<{
      id: number;
      user_id: number;
      declared_country: string | null;
      ip_country: string | null;
      created_at: number;
      resolved_at: number | null;
      outcome: string | null;
    }>;
    return c.json(rows.map((r) => ({ id: r.id, userId: r.user_id, declared: r.declared_country, ipCountry: r.ip_country, createdAt: new Date(r.created_at).toISOString(), resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null, outcome: r.outcome })));
  });

  // members' refund requests (24 §2.8): the owner answers each with refund.resolve; a helper reads the list (no
  // Telegram id or e-mail in it)
  app.get("/api/admin/refund-requests", (c) => {
    requireStaff(c);
    return c.json(refundRequestsView(deps));
  });
}
