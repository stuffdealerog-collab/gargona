/**
 * The Founders run (E8.2; Obsidian «04 Экономика» §3.6, §13; «24 Кабинет» §2.11, К1 criterion 6; 13 №10):
 *
 * - Lifetime seats: numbers №1–300 in order in their own series — never the account id. №1–100 at the first
 *   price, №101–300 at the second. A number that was paid is never given again (it is on someone's card, even
 *   after a refund); an unpaid reservation that is released — by the member, or when it expires — frees its
 *   number for the next taker, so the run stays №1–300. «Год» has its own series and no run limit.
 * - The sale closes on 07.03.2027 at 23:59 Tashkent time (18:59 UTC) or when the 300th lifetime seat is taken.
 * - How a seat is taken depends on gate K (FOUNDERS_SALE): `reserve` — plan B: the number and the price are fixed
 *   now for FOUNDERS_RESERVATION_DAYS, payment when a checkout is approved; `freemius` — the paid checkout (week 7):
 *   opening it pins the number and the price (13 №334) for an hour (an abandoned checkout frees the number), and the
 *   paid event makes the seat paid (applyFoundersPayment); `lava` — no paid checkout yet (production refuses it);
 *   `off` — closed. Early access (E19.4): with FOUNDERS_ACCESS=waitlist only the waitlist takes seats.
 * - A reservation costs nothing, so it is guarded (review of 18.10): only an account signed in with Telegram or a
 *   confirmed e-mail reserves (never a key-only account), a reservation expires after 7 days, and the whole site
 *   takes at most FOUNDERS_RESERVE_PER_HOUR reservations an hour — above that the owner gets an alarm.
 * - The checkout rules of R0.4 apply first (domain/regions.ts): no seat, reservation or checkout for a declared
 *   country, profile or IP in Russia, Belarus or a closed territory; a location Anthropic does not serve sees the
 *   cloud warning (23 §2.5 (б)) before paying.
 * - Cloud part: 24 months from the purchase for the lifetime seat, the paid year for «Год» (`cloud_until`); the
 *   desktop licence of the lifetime seat has no end. A paid seat is a `founders` subscription row (the licence names
 *   the seat and adds a 60-day offline token, domain/licence.ts) and a line of the money journal (payments).
 *
 * Prices here are the owner's 04 §3.6 figures, still flagged as placeholders until G1–G3 (PRICES_ARE_PLACEHOLDERS).
 */
import { FOUNDERS, PRICES_ARE_PLACEHOLDERS, type FoundersSeries } from "../../src/config/plans.ts";
import type { FoundersSeatView } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { DAY_MS } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { audit } from "./audit.ts";
import { uuid } from "../lib/crypto.ts";
import { findSubscription, grantPeriod, updateSubscriptionStatus } from "./entitlements.ts";
import { markPaymentRefunded, refundRefused } from "./refunds.ts";
import { hasLoginIdentity, normalizeEmail } from "./users.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;

/** 07.03.2027 23:59:59 in Tashkent (UTC+5). */
export const FOUNDERS_SALE_ENDS_AT = Date.UTC(2027, 2, 7, 18, 59, 59);
export const FOUNDERS_LIFETIME_RUN = 300;
export const FOUNDERS_FIRST_TIER = 100;
export const FOUNDERS_CLOUD_MONTHS = 24;
/** A plan-B reservation holds its number and price this long; then the number goes to the next taker. */
export const FOUNDERS_RESERVATION_DAYS = 7;
/** Reservations the whole site takes in one hour; the first refusal above it is an alarm for the owner. */
export const FOUNDERS_RESERVE_PER_HOUR = 30;
const HOUR_MS = 3_600_000;

export type FoundersMode = "off" | "reserve" | "lava" | "freemius";

export interface SeatRow {
  id: number;
  series: FoundersSeries;
  number: number;
  user_id: number;
  status: "reserved" | "paid" | "gift" | "refunded" | "released";
  price_minor: number | null;
  currency: string | null;
  provider: string | null;
  payment_ref: string | null;
  created_at: number;
  paid_at: number | null;
  cloud_until: number | null;
  ended_at: number | null;
  /** When an unpaid reservation lapses (null for paid, gifted and refunded seats). */
  expires_at: number | null;
}

/** A seat someone holds now: paid, gifted, or reserved and not yet expired (`:now` bound by the caller). */
const LIVE = "(status IN ('paid','gift') OR (status = 'reserved' AND (expires_at IS NULL OR expires_at > :now)))";
/** A number nobody may take: every row except a lapsed reservation (a refunded number stays taken). */
const HELD = "(status <> 'reserved' OR expires_at IS NULL OR expires_at > :now)";

export function foundersMode(deps: Pick<BaseDeps, "config">): FoundersMode {
  return deps.config.FOUNDERS_SALE;
}

/** Lifetime seats held now (reserved and not expired, paid, gifted). */
export function lifetimeTaken(deps: Pick<BaseDeps, "db" | "now">): number {
  return (deps.db.prepare(`SELECT COUNT(*) AS n FROM founders_seats WHERE series = 'lifetime' AND ${LIVE}`).get({ now: deps.now() }) as { n: number }).n;
}

/** The smallest number of the series nobody holds (a released or lapsed reservation frees it; a refunded one stays). */
function nextNumber(deps: Pick<BaseDeps, "db" | "now">, series: FoundersSeries): number {
  const row = deps.db
    .prepare(
      `WITH held AS (SELECT number FROM founders_seats WHERE series = :s AND ${HELD})
       SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM held WHERE number = 1) THEN 1
         ELSE (SELECT MIN(a.number) + 1 FROM held a WHERE NOT EXISTS (SELECT 1 FROM held b WHERE b.number = a.number + 1)) END AS n`,
    )
    .get({ s: series, now: deps.now() }) as { n: number };
  return row.n;
}

/** The price of the next seat of a series (USD minor units): 04 §3.6, flagged as a placeholder until G1–G3. */
export function nextPrice(deps: Pick<BaseDeps, "db" | "now">, series: FoundersSeries): number {
  if (series === "year") return FOUNDERS.year.priceUsd;
  return nextNumber(deps, "lifetime") <= FOUNDERS_FIRST_TIER ? FOUNDERS.lifetime.firstTierUsd : FOUNDERS.lifetime.priceUsd;
}

export interface FoundersStatus {
  mode: FoundersMode;
  /** Early access (E19.4): the waitlist first, then everyone. */
  access: "waitlist" | "public";
  open: boolean;
  /** Why it is closed: off (gate K not decided), ended (07.03.2027), sold_out (300). */
  closedReason: "off" | "ended" | "sold_out" | null;
  endsAt: string;
  lifetimeLeft: number;
  nextLifetimeNumber: number;
  /** How long a plan-B reservation holds (days). */
  reservationDays: number;
  prices: { lifetime: number; year: number; currency: "USD"; placeholders: boolean };
}

export function foundersStatus(deps: D): FoundersStatus {
  const mode = foundersMode(deps);
  const next = nextNumber(deps, "lifetime");
  const held = (deps.db.prepare(`SELECT COUNT(*) AS n FROM founders_seats WHERE series = 'lifetime' AND ${HELD}`).get({ now: deps.now() }) as { n: number }).n;
  const closedReason = mode === "off" ? "off" : deps.now() > FOUNDERS_SALE_ENDS_AT ? "ended" : next > FOUNDERS_LIFETIME_RUN ? "sold_out" : null;
  return {
    mode,
    access: deps.config.FOUNDERS_ACCESS,
    open: closedReason == null,
    closedReason,
    endsAt: new Date(FOUNDERS_SALE_ENDS_AT).toISOString(),
    lifetimeLeft: Math.max(0, FOUNDERS_LIFETIME_RUN - held),
    nextLifetimeNumber: next,
    reservationDays: FOUNDERS_RESERVATION_DAYS,
    prices: { lifetime: nextPrice(deps, "lifetime"), year: nextPrice(deps, "year"), currency: "USD", placeholders: PRICES_ARE_PLACEHOLDERS },
  };
}

export function liveSeat(deps: Pick<BaseDeps, "db" | "now">, userId: number, series: FoundersSeries): SeatRow | null {
  return (deps.db.prepare(`SELECT * FROM founders_seats WHERE user_id = :u AND series = :s AND ${LIVE}`).get({ u: userId, s: series, now: deps.now() }) as SeatRow | undefined) ?? null;
}

export function assertOpen(deps: D, series: FoundersSeries): void {
  const s = foundersStatus(deps);
  if (s.closedReason === "off" || s.closedReason === "ended") throw new HttpError(409, "founders_closed", { detail: s.closedReason });
  if (series === "lifetime" && s.closedReason === "sold_out") throw new HttpError(409, "founders_closed", { detail: "sold_out" });
}

/** The end of the cloud part: 24 months for the lifetime seat, the paid year for «Год» (04 §3.6). */
function cloudUntil(from: number, series: FoundersSeries): number {
  const d = new Date(from);
  const months = series === "lifetime" ? FOUNDERS_CLOUD_MONTHS : 12;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
}

/**
 * Reservations whose 7 days ran out: the row goes (its number is free again — it was never on a card), one journal
 * row each. Runs in the 5-minute jobs and at the start of every write that assigns a number. Returns how many.
 */
export function releaseExpiredReservations(deps: Pick<BaseDeps, "db" | "now">): number {
  const now = deps.now();
  const rows = deps.db.prepare("SELECT id, series, number, user_id FROM founders_seats WHERE status = 'reserved' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id LIMIT 500").all(now) as Array<{
    id: number;
    series: FoundersSeries;
    number: number;
    user_id: number;
  }>;
  if (!rows.length) return 0;
  return deps.db.transaction(() => {
    let n = 0;
    for (const r of rows) {
      if (deps.db.prepare("DELETE FROM founders_seats WHERE id = ? AND status = 'reserved' AND expires_at <= ?").run(r.id, now).changes !== 1) continue;
      audit(deps, "founders.released", { actor: "system", target: r.id, meta: { series: r.series, number: r.number, user: r.user_id, reason: "expired" } });
      n++;
    }
    return n;
  })();
}

/** A plan-B reservation and a checkout hold both take a number for free: one hourly cap counts both. */
const HOLD_ACTIONS = "('founders.reserved', 'founders.checkout_held')";

/** Plan-B reservations and checkout holds the site took in the last hour (the journal is the counter: it survives a restart). */
export function reservationsLastHour(deps: Pick<BaseDeps, "db" | "now">): { count: number; retryAfter: number } {
  const since = deps.now() - HOUR_MS;
  const count = (deps.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE at > ? AND action IN ${HOLD_ACTIONS}`).get(since) as { n: number }).n;
  if (count < FOUNDERS_RESERVE_PER_HOUR) return { count, retryAfter: 0 };
  // the moment the cap-th newest reservation leaves the hour, one more fits
  const t = (deps.db.prepare(`SELECT at FROM audit_log WHERE at > ? AND action IN ${HOLD_ACTIONS} ORDER BY at DESC LIMIT 1 OFFSET ?`).get(since, FOUNDERS_RESERVE_PER_HOUR - 1) as { at: number } | undefined)?.at ?? deps.now();
  return { count, retryAfter: Math.max(1, Math.ceil((t + HOUR_MS - deps.now()) / 1000)) };
}

/**
 * The first refusal above the hourly cap: one journal row an hour, and true — the caller alarms the owner (a burst of
 * reservations is either a launch post or someone taking the run with throwaway accounts).
 */
export function noteReservationCap(deps: Pick<BaseDeps, "db" | "now">): boolean {
  if (deps.db.prepare("SELECT 1 FROM audit_log WHERE at > ? AND action = 'founders.reserve_capped' LIMIT 1").get(deps.now() - HOUR_MS)) return false;
  audit(deps, "founders.reserve_capped", { actor: "system", meta: { perHour: FOUNDERS_RESERVE_PER_HOUR } });
  return true;
}

/** Plan B of gate K: the next number and today's price are fixed for this account for 7 days; payment comes later. */
export function reserveSeat(deps: D, input: { userId: number; series: FoundersSeries }): SeatRow {
  return deps.db.transaction(() => {
    releaseExpiredReservations(deps);
    assertOpen(deps, input.series);
    if (foundersMode(deps) !== "reserve") throw new HttpError(409, "founders_closed", { detail: "not_reservation" });
    // free to take, so it needs a person behind it: Telegram or a confirmed e-mail, never a key-only account
    if (!hasLoginIdentity(deps, input.userId)) throw new HttpError(403, "founders_identity");
    if (liveSeat(deps, input.userId, input.series)) throw new HttpError(409, "founders_taken");
    const cap = reservationsLastHour(deps);
    if (cap.count >= FOUNDERS_RESERVE_PER_HOUR) throw new HttpError(429, "founders_busy", { retryAfter: cap.retryAfter }, { "Retry-After": String(cap.retryAfter) });
    const number = nextNumber(deps, input.series);
    const price = nextPrice(deps, input.series);
    const now = deps.now();
    const expiresAt = now + FOUNDERS_RESERVATION_DAYS * DAY_MS;
    const id = Number(
      deps.db
        .prepare("INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, created_at, expires_at) VALUES (?, ?, ?, 'reserved', ?, 'USD', ?, ?)")
        .run(input.series, number, input.userId, price, now, expiresAt).lastInsertRowid,
    );
    audit(deps, "founders.reserved", { actor: input.userId, target: id, meta: { series: input.series, number, priceMinor: price, expiresAt } });
    return deps.db.prepare("SELECT * FROM founders_seats WHERE id = ?").get(id) as SeatRow;
  }).immediate();
}

/** The member releases an unpaid reservation: its number goes to the next taker (it was never on a card). */
export function releaseReservation(deps: D, input: { userId: number; series: FoundersSeries }): void {
  deps.db.transaction(() => {
    const seat = liveSeat(deps, input.userId, input.series);
    if (!seat || seat.status !== "reserved") throw new HttpError(404, "not_found");
    deps.db.prepare("DELETE FROM founders_seats WHERE id = ? AND status = 'reserved'").run(seat.id);
    audit(deps, "founders.released", { actor: input.userId, target: seat.id, meta: { series: seat.series, number: seat.number, reason: "member" } });
  }).immediate();
}

/**
 * A verified paid event for a Founders product (Freemius, week 7): the seat this account holds — a checkout hold
 * (an hour) or a plan-B reservation (7 days) — becomes paid at its pinned price, or the next number is assigned now.
 * Only the provider the sale runs on (FOUNDERS_SALE) gives a seat. The amount must reach the price the buyer was
 * shown — the hold's, or a checkout of the last 48 h whose hold lapsed (13 №323: «не меньше цены места»; a higher
 * one is a tax or a currency rounding, kept as paid); a lower one gives nothing (24 К1 criterion 10). Idempotent per
 * provider payment id. A payment after the run sold out gives no seat: `overflow` — the caller alarms the owner to
 * refund it. A paid seat writes the money journal (payments) and the access (a `founders` subscription row).
 */
export function applyFoundersPayment(
  deps: D,
  input: { userId: number; series: FoundersSeries; provider: string; paymentRef: string; amountMinor: number; currency: string },
): { seat: SeatRow | null; overflow: boolean; duplicate: boolean } {
  return deps.db.transaction(() => {
    const dup = deps.db.prepare("SELECT * FROM founders_seats WHERE provider = ? AND payment_ref = ?").get(input.provider, input.paymentRef) as SeatRow | undefined;
    if (dup) return { seat: dup, overflow: false, duplicate: true };
    if (foundersMode(deps) !== input.provider) throw new HttpError(409, "founders_closed", { detail: "sale_mode" });
    if (input.currency.toUpperCase() !== "USD") throw new HttpError(400, "webhook_invalid", { detail: "currency" });
    releaseExpiredReservations(deps);
    const now = deps.now();
    const reserved = liveSeat(deps, input.userId, input.series);
    if (reserved?.status === "paid" || reserved?.status === "gift") throw new HttpError(409, "founders_taken");
    const shown = deps.db
      .prepare("SELECT price_minor FROM founders_checkouts WHERE user_id = ? AND series = ? AND status = 'open' AND price_until > ? ORDER BY created_at DESC LIMIT 1")
      .get(input.userId, input.series, now) as { price_minor: number } | undefined;
    const price = reserved?.price_minor ?? shown?.price_minor ?? nextPrice(deps, input.series);
    if (input.amountMinor < price) throw new HttpError(400, "webhook_invalid", { detail: "amount" });
    let seatId: number;
    if (reserved) {
      deps.db
        .prepare("UPDATE founders_seats SET status = 'paid', provider = ?, payment_ref = ?, paid_at = ?, cloud_until = ?, expires_at = NULL WHERE id = ?")
        .run(input.provider, input.paymentRef, now, cloudUntil(now, input.series), reserved.id);
      seatId = reserved.id;
      audit(deps, "founders.paid", { actor: `webhook:${input.provider}`, target: reserved.id, meta: { series: input.series, number: reserved.number, reserved: true, amountMinor: input.amountMinor } });
    } else {
      if (input.series === "lifetime" && nextNumber(deps, "lifetime") > FOUNDERS_LIFETIME_RUN) {
        audit(deps, "founders.overflow", { actor: `webhook:${input.provider}`, target: input.userId, meta: { paymentRef: input.paymentRef.slice(0, 40) } });
        return { seat: null, overflow: true, duplicate: false };
      }
      const number = nextNumber(deps, input.series);
      seatId = Number(
        deps.db
          .prepare(
            `INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, provider, payment_ref, created_at, paid_at, cloud_until)
             VALUES (?, ?, ?, 'paid', ?, 'USD', ?, ?, ?, ?, ?)`,
          )
          .run(input.series, number, input.userId, price, input.provider, input.paymentRef, now, now, cloudUntil(now, input.series)).lastInsertRowid,
      );
      audit(deps, "founders.paid", { actor: `webhook:${input.provider}`, target: seatId, meta: { series: input.series, number, reserved: false, amountMinor: input.amountMinor } });
    }
    const seat = deps.db.prepare("SELECT * FROM founders_seats WHERE id = ?").get(seatId) as SeatRow;
    // the money journal: exactly the cents the checkout took (24 §2.7), the refund later marks this line
    deps.db
      .prepare(
        `INSERT INTO payments (user_id, provider, provider_payment_id, plan, amount_minor, currency, status, paid_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'USD', 'paid', ?, ?)`,
      )
      .run(input.userId, input.provider, input.paymentRef, `founders_${input.series}`, input.amountMinor, now, now);
    deps.db.prepare("UPDATE founders_checkouts SET status = 'paid', payment_ref = ? WHERE user_id = ? AND series = ? AND status = 'open'").run(input.paymentRef, input.userId, input.series);
    grantFoundersAccess(deps, seat);
    return { seat, overflow: false, duplicate: false };
  }).immediate();
}

/** «Навсегда» of the lifetime seat as a period end: the desktop licence never runs out while the seat is paid. */
export const FOUNDERS_LIFETIME_UNTIL = Date.UTC(2100, 0, 1);
/** «Год»: Studio for a year from the payment. */
const YEAR_MS = 365 * DAY_MS;
/** The seat's bonus credits last 12 months (04 §3.6; 30-day months, like the other grants). */
const FOUNDERS_BONUS_MONTHS = 12;

/**
 * The access a paid or gifted seat gives: one `founders` subscription row per seat (entitlements.ts recomputes), and
 * its bonus credits (04 §3.6: 1 000 for the lifetime seat, 500 for «Год», 12 months) as a credit grant the gateway
 * pulls into its ledger (domain/credit-sync.ts, source `founders:<seat id>`).
 */
function grantFoundersAccess(deps: D, seat: SeatRow): void {
  const from = seat.paid_at ?? deps.now();
  deps.db
    .prepare("INSERT INTO credit_grants (user_id, credits, bucket, source, created_at, expires_at) VALUES (?, ?, 'bonus', ?, ?, ?)")
    .run(seat.user_id, FOUNDERS[seat.series].bonusCredits, `founders:${seat.id}`, from, from + FOUNDERS_BONUS_MONTHS * 30 * DAY_MS);
  grantPeriod(deps, {
    userId: seat.user_id,
    provider: "founders",
    providerSubId: `founders:${seat.series}:${seat.number}`,
    plan: "pro_year",
    periodEnd: seat.series === "lifetime" ? FOUNDERS_LIFETIME_UNTIL : from + YEAR_MS,
    renews: false,
    meta: { series: seat.series, number: seat.number },
  });
}

/**
 * A refund of a paid seat (the checkout's refund event, 24 К1 criterion 8): the seat ends (its number is never
 * given again), its money-journal line is marked refunded, its access ends now (the gateway's revocation list
 * follows from the entitlement), a waiting refund request is closed. Idempotent. Returns the seat it ended, or null.
 */
export function refundFoundersSeat(deps: D, input: { provider: string; paymentRef: string; actor: string }): SeatRow | null {
  return deps.db.transaction(() => {
    const seat = deps.db.prepare("SELECT * FROM founders_seats WHERE provider = ? AND payment_ref = ?").get(input.provider, input.paymentRef) as SeatRow | undefined;
    if (!seat || seat.status !== "paid") return null;
    const now = deps.now();
    deps.db.prepare("UPDATE founders_seats SET status = 'refunded', ended_at = ? WHERE id = ?").run(now, seat.id);
    const pay = deps.db.prepare("SELECT id FROM payments WHERE provider = ? AND provider_payment_id = ?").get(input.provider, input.paymentRef) as { id: number } | undefined;
    // the journal line and the request; a refund the owner made at the checkout unasked still counts for «one per person»
    if (pay) markPaymentRefunded(deps, pay.id);
    const sub = findSubscription(deps, "founders", `founders:${seat.series}:${seat.number}`);
    if (sub) updateSubscriptionStatus(deps, sub, { status: "refunded" });
    // the seat's bonus credits: the gateway annuls what is left of them (the grant is listed again, revoked)
    deps.db.prepare("UPDATE credit_grants SET revoked_at = ?, revoke_reason = 'refund', synced_at = NULL WHERE source = ? AND revoked_at IS NULL").run(now, `founders:${seat.id}`);
    // the journal line «аннулировано: возврат» (24 §2.8): access and the seat's bonus credits end with it
    audit(deps, "founders.refunded", { actor: input.actor, target: seat.id, meta: { series: seat.series, number: seat.number, user: seat.user_id, annulled: "refund" } });
    return { ...seat, status: "refunded" as const, ended_at: now };
  }).immediate();
}

// ── the paid checkout (Freemius): the number and the price are pinned when it opens (13 №334) ─────────

/** A checkout hold keeps its number this long (an abandoned checkout frees it; the hourly cap counts holds). */
export const FOUNDERS_CHECKOUT_HOLD_MS = 60 * 60_000;
/** The price shown at a checkout is honoured this long (Freemius retries webhooks; 3-D Secure can be slow). */
export const FOUNDERS_CHECKOUT_PRICE_MS = 48 * 3_600_000;

/** The account's confirmed e-mail: the checkout opens prefilled and locked with it, the paid event finds it. */
export function confirmedEmail(deps: Pick<BaseDeps, "db">, userId: number): string | null {
  const row = deps.db
    .prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'email' AND verified_at IS NOT NULL ORDER BY id LIMIT 1")
    .get(userId) as { provider_uid: string } | undefined;
  return row?.provider_uid ?? null;
}

/**
 * Early access (E19.4): while FOUNDERS_ACCESS=waitlist (07.12 → 13.01) a seat is only for an account whose confirmed
 * e-mail is on the waitlist; `public` opens it to everyone.
 */
export function hasEarlyAccess(deps: Pick<BaseDeps, "db" | "config">, userId: number): boolean {
  if (deps.config.FOUNDERS_ACCESS === "public") return true;
  const rows = deps.db.prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'email' AND verified_at IS NOT NULL").all(userId) as Array<{ provider_uid: string }>;
  const has = deps.db.prepare("SELECT 1 FROM waitlist WHERE email = ?");
  return rows.some((r) => has.get(normalizeEmail(r.provider_uid)) != null);
}

export function assertEarlyAccess(deps: Pick<BaseDeps, "db" | "config">, userId: number): void {
  if (!hasEarlyAccess(deps, userId)) throw new HttpError(403, "founders_early_access");
}

/** The Freemius plan of the seat's price: the first lifetime price, the second, or «Год». */
export function freemiusPlanFor(deps: Pick<BaseDeps, "config">, series: FoundersSeries, priceMinor: number): string | null {
  const c = deps.config;
  if (series === "year") return c.FREEMIUS_PLAN_YEAR;
  return priceMinor <= FOUNDERS.lifetime.firstTierUsd ? c.FREEMIUS_PLAN_LIFETIME : c.FREEMIUS_PLAN_LIFETIME_2;
}

/**
 * Open a paid checkout for a seat (FOUNDERS_SALE=freemius): the seat this account already holds keeps its number and
 * price (a plan-B reservation, or the previous hold — renewed for another hour); otherwise the next number at today's
 * price is held for FOUNDERS_CHECKOUT_HOLD_MS. The region rules (R0.4) and early access are checked by the caller.
 */
export function openFoundersCheckout(deps: D, input: { userId: number; series: FoundersSeries; email: string }): { seat: SeatRow; checkoutId: string; planId: string; holdUntil: number } {
  return deps.db.transaction(() => {
    releaseExpiredReservations(deps);
    assertOpen(deps, input.series);
    if (foundersMode(deps) !== "freemius") throw new HttpError(409, "founders_closed", { detail: "not_checkout" });
    const now = deps.now();
    let seat = liveSeat(deps, input.userId, input.series);
    if (seat && seat.status !== "reserved") throw new HttpError(409, "founders_taken");
    if (seat) {
      const until = Math.max(seat.expires_at ?? 0, now + FOUNDERS_CHECKOUT_HOLD_MS);
      deps.db.prepare("UPDATE founders_seats SET expires_at = ? WHERE id = ?").run(until, seat.id);
      seat = { ...seat, expires_at: until };
    } else {
      const cap = reservationsLastHour(deps);
      if (cap.count >= FOUNDERS_RESERVE_PER_HOUR) throw new HttpError(429, "founders_busy", { retryAfter: cap.retryAfter }, { "Retry-After": String(cap.retryAfter) });
      const number = nextNumber(deps, input.series);
      const price = nextPrice(deps, input.series);
      const id = Number(
        deps.db
          .prepare("INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, created_at, expires_at) VALUES (?, ?, ?, 'reserved', ?, 'USD', ?, ?)")
          .run(input.series, number, input.userId, price, now, now + FOUNDERS_CHECKOUT_HOLD_MS).lastInsertRowid,
      );
      audit(deps, "founders.checkout_held", { actor: input.userId, target: id, meta: { series: input.series, number, priceMinor: price } });
      seat = deps.db.prepare("SELECT * FROM founders_seats WHERE id = ?").get(id) as SeatRow;
    }
    const price = seat.price_minor ?? nextPrice(deps, input.series);
    const planId = freemiusPlanFor(deps, input.series, price);
    if (!planId) throw new HttpError(503, "provider_disabled");
    const checkoutId = uuid();
    deps.db
      .prepare(
        `INSERT INTO founders_checkouts (id, user_id, series, number, price_minor, plan_id, email, created_at, hold_until, price_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(checkoutId, input.userId, input.series, seat.number, price, planId, input.email, now, seat.expires_at ?? now + FOUNDERS_CHECKOUT_HOLD_MS, now + FOUNDERS_CHECKOUT_PRICE_MS);
    return { seat, checkoutId, planId, holdUntil: seat.expires_at ?? now + FOUNDERS_CHECKOUT_HOLD_MS };
  }).immediate();
}

/** The member's paid or gifted seat that the licence names (the lifetime one first). */
export function foundersSeatOf(deps: Pick<BaseDeps, "db">, userId: number): SeatRow | null {
  return (
    (deps.db.prepare("SELECT * FROM founders_seats WHERE user_id = ? AND status IN ('paid','gift') ORDER BY series = 'lifetime' DESC, id LIMIT 1").get(userId) as SeatRow | undefined) ?? null
  );
}

// ── refunds the member may ask for (24 §2.8, К1 criterion 8) ─────────────────────────────────────────

/** Founders: in full within 14 days of the payment. */
export const FOUNDERS_REFUND_DAYS = 14;

/**
 * One refund per person (24 §2.8): no refund is offered when this account, or any account with the same Telegram id
 * or confirmed e-mail, already had one (a refunded payment or a request).
 */
export function hadRefund(deps: Pick<BaseDeps, "db">, userId: number, exceptPaymentId: number | null = null): boolean {
  const ids = deps.db.prepare("SELECT provider, provider_uid FROM identities WHERE user_id = ? AND (provider = 'telegram' OR (provider = 'email' AND verified_at IS NOT NULL))").all(userId) as Array<{ provider: string; provider_uid: string }>;
  const tg = ids.filter((i) => i.provider === "telegram").map((i) => i.provider_uid);
  const mail = ids.filter((i) => i.provider === "email").map((i) => i.provider_uid);
  const paid = deps.db.prepare("SELECT 1 FROM payments WHERE user_id = ? AND status = 'refunded' AND id IS NOT ? LIMIT 1").get(userId, exceptPaymentId);
  if (paid) return true;
  const req = deps.db.prepare("SELECT tg_id, email, user_id FROM refund_requests WHERE payment_id IS NOT ? AND (outcome IS NULL OR outcome <> 'refused')").all(exceptPaymentId) as Array<{ tg_id: string | null; email: string | null; user_id: number | null }>;
  return req.some((r) => r.user_id === userId || (r.tg_id != null && tg.includes(r.tg_id)) || (r.email != null && mail.includes(r.email)));
}

/** The refund a paid Founders seat may get now, or null (its payment line, 14 days, once per person). */
export function foundersRefundOffer(deps: Pick<BaseDeps, "db" | "now">, seat: SeatRow): { paymentId: number; amountMinor: number; currency: string; until: number; requested: boolean } | null {
  if (seat.status !== "paid" || !seat.paid_at || !seat.payment_ref || !seat.provider) return null;
  const until = seat.paid_at + FOUNDERS_REFUND_DAYS * DAY_MS;
  if (deps.now() > until) return null;
  const pay = deps.db.prepare("SELECT id, amount_minor, currency, status FROM payments WHERE provider = ? AND provider_payment_id = ?").get(seat.provider, seat.payment_ref) as
    | { id: number; amount_minor: number; currency: string; status: string }
    | undefined;
  if (!pay || pay.status !== "paid" || refundRefused(deps, pay.id)) return null;
  const requested = deps.db.prepare("SELECT 1 FROM refund_requests WHERE payment_id = ? AND resolved_at IS NULL").get(pay.id) != null;
  if (!requested && hadRefund(deps, seat.user_id, pay.id)) return null;
  return { paymentId: pay.id, amountMinor: pay.amount_minor, currency: pay.currency, until, requested };
}

export function seatView(s: SeatRow | null): FoundersSeatView | null {
  if (!s) return null;
  return {
    series: s.series,
    number: s.number,
    status: s.status,
    priceMinor: s.price_minor,
    currency: s.currency,
    reservedAt: new Date(s.created_at).toISOString(),
    expiresAt: s.status === "reserved" && s.expires_at ? new Date(s.expires_at).toISOString() : null,
    paidAt: s.paid_at ? new Date(s.paid_at).toISOString() : null,
    cloudUntil: s.cloud_until ? new Date(s.cloud_until).toISOString() : null,
  };
}
