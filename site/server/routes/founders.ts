/**
 * Founders (E8.2, 24 §2.11) and the checkout rules (R0.4): the sale status, plan-B reservations (gate K), the
 * Freemius webhook for paid Founders checkouts, «Я не в России — проверить», and the owner's read-only lists.
 */
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Deps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import { applyFoundersPayment, FOUNDERS_RESERVE_PER_HOUR, foundersStatus, liveSeat, noteReservationCap, releaseReservation, reserveSeat, seatView, type SeatRow } from "../domain/founders.ts";
import { assertCheckoutOpen, checkoutBlock, cloudRegionWarning, fileRegionReview } from "../domain/regions.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater, notifyOwner } from "../lib/notify.ts";
import { RULES } from "../lib/ratelimit.ts";
import { FREEMIUS_SIGNATURE_HEADER, parseFreemiusEvent, verifyFreemiusSignature } from "../payments/freemius.ts";
import { jsonBody, rateLimit, requireStaff, requireUser, type AppEnv } from "../http.ts";

const seriesSchema = z.object({ series: z.enum(["lifetime", "year"]) });

/** The same 256 KB as the other providers (payments.ts): /api/webhooks/* is outside the 64 KB API limit. */
const WEBHOOK_LIMIT = bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "payload_too_large" }, 413) });

export function foundersRoutes(app: Hono<AppEnv>, deps: Deps): void {
  // the sale as anyone sees it; a signed-in member also sees his seat, the region rule and the cloud warning
  app.get("/api/founders", (c) => {
    const status = foundersStatus(deps);
    const userId = c.get("userId");
    if (!userId) return c.json({ ...status, seats: null, checkout: null });
    const block = checkoutBlock(deps, c, userId);
    return c.json({
      ...status,
      seats: { lifetime: seatView(liveSeat(deps, userId, "lifetime")), year: seatView(liveSeat(deps, userId, "year")) },
      checkout: { blocked: block?.detail ?? null, cloudWarning: !block && cloudRegionWarning(deps, c, userId) },
    });
  });

  // plan B of gate K: the next number and today's price, fixed for this account
  app.post("/api/founders/reserve", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.checkout, `checkout:${userId}`);
    const { series } = await jsonBody(c, seriesSchema);
    assertCheckoutOpen(deps, c, userId);
    let seat: SeatRow;
    try {
      seat = reserveSeat(deps, { userId, series });
    } catch (err) {
      // above the hourly cap: a launch post or someone taking the run with throwaway accounts — the owner decides
      if (err instanceof HttpError && err.code === "founders_busy" && noteReservationCap(deps)) {
        notifyLater(deps, {
          kind: "alarm",
          alarm: true,
          text: `Founders: больше ${FOUNDERS_RESERVE_PER_HOUR} броней за час — новые брони отклоняются до конца часа. Если это не ваш анонс, выключите продажу (FOUNDERS_SALE=off) и проверьте брони в админке.`,
        });
      }
      throw err;
    }
    notifyLater(deps, { kind: "founders", text: `Founders: бронь ${series === "lifetime" ? "пожизненного" : "«Год»"} №${seat.number} за $${((seat.price_minor ?? 0) / 100).toFixed(2)} (аккаунт #${userId})` });
    return c.json({ seat: seatView(seat), cloudWarning: cloudRegionWarning(deps, c, userId) });
  });

  app.delete("/api/founders/reserve", async (c) => {
    const userId = requireUser(c);
    const series = c.req.query("series") === "year" ? "year" : "lifetime";
    releaseReservation(deps, { userId, series });
    return c.json({ ok: true });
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

    if (ev.type === "payment.created") {
      // a payment gives a seat only while the sale runs on Freemius, and only a live one in production: a sandbox
      // event or an early key would otherwise burn run numbers that are never given again
      const refusal = deps.config.FOUNDERS_SALE !== "freemius" ? "sale_mode" : deps.config.isProd && !ev.live ? "sandbox" : null;
      if (refusal) {
        // processed for good: the same signed event never gives a seat later, whatever the sale mode becomes
        deps.db.prepare("UPDATE webhook_events SET processed_at = ?, error = ? WHERE provider = 'freemius' AND event_id = ?").run(deps.now(), refusal, ev.id);
        await notifyOwner(deps, {
          kind: "alarm",
          alarm: true,
          text:
            refusal === "sale_mode"
              ? `Freemius: оплата Founders, хотя продажа сейчас не через Freemius (FOUNDERS_SALE=${deps.config.FOUNDERS_SALE}; событие ${ev.id.slice(0, 40)}): место не выдано — проверьте платёж и верните деньги`
              : `Freemius: тестовое (sandbox) событие оплаты на боевом сервере (событие ${ev.id.slice(0, 40)}): место не выдано`,
        });
        return c.json({ ok: true, ignored: refusal });
      }
      const series = ev.planId && ev.planId === deps.config.FREEMIUS_PLAN_LIFETIME ? "lifetime" : ev.planId && ev.planId === deps.config.FREEMIUS_PLAN_YEAR ? "year" : null;
      if (!series || !ev.paymentId || ev.amountMinor == null || !ev.currency) {
        done("unknown plan or incomplete payment");
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: платёж с неизвестным планом или без суммы (событие ${ev.id.slice(0, 40)}): ничего не выдано` });
        throw new HttpError(400, "webhook_invalid");
      }
      const user = ev.email
        ? (deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'email' AND provider_uid = ? AND verified_at IS NOT NULL").get(ev.email) as { user_id: number } | undefined)
        : undefined;
      if (!user) {
        done("no account with this confirmed e-mail");
        await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: оплата Founders без аккаунта с подтверждённой почтой (событие ${ev.id.slice(0, 40)}): свяжитесь с покупателем` });
        return c.json({ ok: true, matched: false });
      }
      let res: ReturnType<typeof applyFoundersPayment>;
      try {
        res = applyFoundersPayment(deps, { userId: user.user_id, series, provider: "freemius", paymentRef: ev.paymentId, amountMinor: ev.amountMinor, currency: ev.currency });
      } catch (err) {
        done(err instanceof HttpError ? `${err.code}${err.extra.detail ? `:${err.extra.detail}` : ""}` : "internal");
        if (err instanceof HttpError && err.code === "webhook_invalid") {
          await notifyOwner(deps, { kind: "alarm", alarm: true, text: `Freemius: сумма или валюта не совпадает с ценой места Founders (событие ${ev.id.slice(0, 40)}): ничего не выдано` });
        }
        throw err;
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
      const seat = ev.paymentId ? (deps.db.prepare("SELECT * FROM founders_seats WHERE provider = 'freemius' AND payment_ref = ?").get(ev.paymentId) as SeatRow | undefined) : undefined;
      if (seat && seat.status === "paid") {
        deps.db.prepare("UPDATE founders_seats SET status = 'refunded', ended_at = ? WHERE id = ?").run(deps.now(), seat.id);
        audit(deps, "founders.refunded", { actor: "webhook:freemius", target: seat.id, meta: { series: seat.series, number: seat.number } });
        await notifyOwner(deps, { kind: "founders", text: `Founders №${seat.number} (${seat.series}) возвращён через Freemius` });
      }
      done(null);
      return c.json({ ok: true });
    }
    done(null);
    return c.json({ ok: true, ignored: ev.type.slice(0, 40) });
  });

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
}
