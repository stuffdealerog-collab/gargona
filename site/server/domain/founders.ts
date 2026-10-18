/**
 * The Founders run (E8.2; Obsidian «04 Экономика» §3.6, §13; «24 Кабинет» §2.11, К1 criterion 6; 13 №10):
 *
 * - Lifetime seats: numbers №1–300 in order in their own series — never the account id. №1–100 at the first
 *   price, №101–300 at the second. A number that was paid is never given again (it is on someone's card, even
 *   after a refund); an unpaid reservation that is released — by the member, or when it expires — frees its
 *   number for the next taker, so the run stays №1–300. «Год» has its own series and no run limit.
 * - The sale closes on 07.03.2027 at 23:59 Tashkent time (18:59 UTC) or when the 300th lifetime seat is taken.
 * - How a seat is taken depends on gate K (FOUNDERS_SALE): `reserve` — plan B: the number and the price are fixed
 *   now for FOUNDERS_RESERVATION_DAYS, payment when a checkout is approved; `lava` / `freemius` — the seat is
 *   assigned when the checkout's paid event arrives (applyFoundersPayment), so an abandoned checkout never burns
 *   a number; `off` — closed. Production accepts only `off` and `reserve` until the paid checkout of week 7.
 * - A reservation costs nothing, so it is guarded (review of 18.10): only an account signed in with Telegram or a
 *   confirmed e-mail reserves (never a key-only account), a reservation expires after 7 days, and the whole site
 *   takes at most FOUNDERS_RESERVE_PER_HOUR reservations an hour — above that the owner gets an alarm.
 * - The checkout rules of R0.4 apply first (domain/regions.ts): no seat, reservation or checkout for a declared
 *   country, profile or IP in Russia, Belarus or a closed territory; a location Anthropic does not serve sees the
 *   cloud warning (23 §2.5 (б)) before paying.
 * - Cloud part: 24 months from the purchase (`cloud_until`); the desktop licence is lifetime. The licence claims
 *   and the 60-day offline term follow with the paid checkout (week 7, E8.2 money part).
 *
 * Prices here are the owner's 04 §3.6 figures, still flagged as placeholders until G1–G3 (PRICES_ARE_PLACEHOLDERS).
 */
import { FOUNDERS, PRICES_ARE_PLACEHOLDERS, type FoundersSeries } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { DAY_MS } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { audit } from "./audit.ts";
import { hasLoginIdentity } from "./users.ts";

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

function assertOpen(deps: D, series: FoundersSeries): void {
  const s = foundersStatus(deps);
  if (s.closedReason === "off" || s.closedReason === "ended") throw new HttpError(409, "founders_closed", { detail: s.closedReason });
  if (series === "lifetime" && s.closedReason === "sold_out") throw new HttpError(409, "founders_closed", { detail: "sold_out" });
}

function cloudUntil(from: number): number {
  const d = new Date(from);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + FOUNDERS_CLOUD_MONTHS, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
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

/** Plan-B reservations the site took in the last hour (the journal is the counter: it survives a restart). */
export function reservationsLastHour(deps: Pick<BaseDeps, "db" | "now">): { count: number; retryAfter: number } {
  const since = deps.now() - HOUR_MS;
  const count = (deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE at > ? AND action = 'founders.reserved'").get(since) as { n: number }).n;
  if (count < FOUNDERS_RESERVE_PER_HOUR) return { count, retryAfter: 0 };
  // the moment the cap-th newest reservation leaves the hour, one more fits
  const t = (deps.db.prepare("SELECT at FROM audit_log WHERE at > ? AND action = 'founders.reserved' ORDER BY at DESC LIMIT 1 OFFSET ?").get(since, FOUNDERS_RESERVE_PER_HOUR - 1) as { at: number } | undefined)?.at ?? deps.now();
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
 * A verified paid event for a Founders product (Freemius / Lava.top, week 7): the seat this account reserved
 * (plan B, still within its 7 days) becomes paid at its fixed price, or the next number is assigned now. Only the
 * provider the sale runs on (FOUNDERS_SALE) gives a seat. The amount must reach the seat's price — a lower one
 * gives nothing (24 К1 criterion 10; a higher one is a tax or a currency rounding, kept as paid). Idempotent per
 * provider payment id. A payment after the run sold out gives no seat: `overflow` — the caller alarms the owner to
 * refund it.
 */
export function applyFoundersPayment(
  deps: D,
  input: { userId: number; series: FoundersSeries; provider: string; paymentRef: string; amountMinor: number; currency: string },
): { seat: SeatRow | null; overflow: boolean; duplicate: boolean } {
  return deps.db.transaction(() => {
    const dup = deps.db.prepare("SELECT * FROM founders_seats WHERE provider = ? AND payment_ref = ?").get(input.provider, input.paymentRef) as SeatRow | undefined;
    if (dup) return { seat: dup, overflow: false, duplicate: true };
    if (foundersMode(deps) !== input.provider) throw new HttpError(409, "founders_closed", { detail: "sale_mode" });
    if (input.currency.toUpperCase() !== "USD") throw new HttpError(400, "webhook_invalid");
    releaseExpiredReservations(deps);
    const now = deps.now();
    const reserved = liveSeat(deps, input.userId, input.series);
    if (reserved?.status === "paid" || reserved?.status === "gift") throw new HttpError(409, "founders_taken");
    const price = reserved?.price_minor ?? nextPrice(deps, input.series);
    if (input.amountMinor < price) throw new HttpError(400, "webhook_invalid", { detail: "amount" });
    if (reserved) {
      deps.db
        .prepare("UPDATE founders_seats SET status = 'paid', provider = ?, payment_ref = ?, paid_at = ?, cloud_until = ?, expires_at = NULL WHERE id = ?")
        .run(input.provider, input.paymentRef, now, cloudUntil(now), reserved.id);
      audit(deps, "founders.paid", { actor: `webhook:${input.provider}`, target: reserved.id, meta: { series: input.series, number: reserved.number, reserved: true } });
      return { seat: deps.db.prepare("SELECT * FROM founders_seats WHERE id = ?").get(reserved.id) as SeatRow, overflow: false, duplicate: false };
    }
    if (input.series === "lifetime" && nextNumber(deps, "lifetime") > FOUNDERS_LIFETIME_RUN) {
      audit(deps, "founders.overflow", { actor: `webhook:${input.provider}`, target: input.userId, meta: { paymentRef: input.paymentRef.slice(0, 40) } });
      return { seat: null, overflow: true, duplicate: false };
    }
    const number = nextNumber(deps, input.series);
    const id = Number(
      deps.db
        .prepare(
          `INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, provider, payment_ref, created_at, paid_at, cloud_until)
           VALUES (?, ?, ?, 'paid', ?, 'USD', ?, ?, ?, ?, ?)`,
        )
        .run(input.series, number, input.userId, input.amountMinor, input.provider, input.paymentRef, now, now, cloudUntil(now)).lastInsertRowid,
    );
    audit(deps, "founders.paid", { actor: `webhook:${input.provider}`, target: id, meta: { series: input.series, number, reserved: false } });
    return { seat: deps.db.prepare("SELECT * FROM founders_seats WHERE id = ?").get(id) as SeatRow, overflow: false, duplicate: false };
  }).immediate();
}

export function seatView(s: SeatRow | null) {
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
