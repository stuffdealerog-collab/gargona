/**
 * Per-provider spend limits (E6.1; 18 «регистрация у fal, RunPod, BytePlus, Google AI с дневными
 * лимитами трат»). Money in micro-dollars, days in UTC. A job reserves its estimated cost at submit;
 * the result settles the actual cost (or releases the estimate). A provider over its limit is skipped
 * by the router like an unavailable one; our accounts at the providers carry their own caps too.
 * Optional monthly caps (calendar month, UTC) sit on top of the daily ones: the cloud brain's beta
 * ceiling (E19.3: ≈ $50 shared by the testers) is one. A provider with a monthly cap has one more row
 * per month (day = "YYYY-MM", always zero) that every reservation and settlement of that month locks
 * first: reservations on two days of one month (around UTC midnight) and a late settlement of an
 * earlier day are serialised with the month sum, so the cap cannot be passed by a race. The row sorts
 * before "YYYY-MM-01", so no day range or daily view ever counts it.
 *
 * A pool (`opts.pool`, the owner-local gateway): every provider's spend goes to one budget row named
 * after the pool, so one daily cap holds for the sum of all providers (GATEWAY_OWNER_DAILY_USD).
 */
import { int, type SqlDb } from "../storage/db.ts";

export const MICROS_PER_USD = 1_000_000;
export const usdToMicros = (usd: number): number => Math.round(usd * MICROS_PER_USD);
export const microsToUsd = (m: number): number => m / MICROS_PER_USD;
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export interface SpendRow {
  provider: string;
  day: string;
  reservedMicros: number;
  spentMicros: number;
  limitMicros: number | null;
}

export interface ReserveResult {
  ok: boolean;
  day: string;
  remainingMicros: number | null;
  /** Which cap said no (or would say no first). */
  period: "day" | "month" | null;
}

export class SpendLimits {
  private readonly limits: ReadonlyMap<string, number | null>;
  private readonly monthly: ReadonlyMap<string, number>;
  private readonly now: () => number;
  private readonly pool: string | null;

  /**
   * `limitsUsd`: provider → USD per day; null or absent = no cap (still recorded). `monthlyUsd`: provider → USD per calendar month.
   * `opts.pool`: one shared budget for every provider, capped by `limitsUsd[pool]` (and `monthlyUsd[pool]`).
   */
  constructor(limitsUsd: Record<string, number | null>, now: () => number = Date.now, monthlyUsd: Record<string, number> = {}, opts: { pool?: string } = {}) {
    this.limits = new Map(Object.entries(limitsUsd).map(([k, v]) => [k, v === null ? null : usdToMicros(v)]));
    this.monthly = new Map(Object.entries(monthlyUsd).map(([k, v]) => [k, usdToMicros(v)]));
    this.now = now;
    this.pool = opts.pool ?? null;
  }

  /** The budget row a provider's spend goes to: its own, or the pool's. */
  private key(provider: string): string {
    return this.pool ?? provider;
  }

  limitMicros(provider: string): number | null {
    return this.limits.get(this.key(provider)) ?? null;
  }

  monthlyLimitMicros(provider: string): number | null {
    return this.monthly.get(this.key(provider)) ?? null;
  }

  private async ensureRow(q: SqlDb, provider: string, day: string): Promise<void> {
    await q.run("INSERT INTO provider_spend (provider, day, reserved_micros, spent_micros) VALUES (?, ?, 0, 0) ON CONFLICT (provider, day) DO NOTHING", [provider, day]);
  }

  /** Lock the month row of a provider with a monthly cap (always before a day row: one lock order). */
  private async lockMonth(q: SqlDb, provider: string, day: string): Promise<void> {
    if (this.monthlyLimitMicros(provider) === null) return;
    const month = day.slice(0, 7);
    await this.ensureRow(q, provider, month);
    await q.get(`SELECT provider FROM provider_spend WHERE provider = ? AND day = ?${q.forUpdate}`, [provider, month]);
  }

  /** Reserve `micros` of today's budget inside the caller's transaction; not ok when over a cap. */
  async tryReserve(q: SqlDb, providerId: string, micros: number): Promise<ReserveResult> {
    const provider = this.key(providerId);
    const day = utcDay(this.now());
    await this.lockMonth(q, provider, day);
    await this.ensureRow(q, provider, day);
    // Today's row is locked (after the month row, when there is a monthly cap): two submits of one provider queue here.
    const row = await q.get<{ reserved_micros: unknown; spent_micros: unknown }>(
      `SELECT reserved_micros, spent_micros FROM provider_spend WHERE provider = ? AND day = ?${q.forUpdate}`,
      [provider, day],
    );
    const used = int(row?.reserved_micros) + int(row?.spent_micros);
    const limit = this.limitMicros(provider);
    let remaining = limit === null ? null : limit - used;
    let period: ReserveResult["period"] = limit === null ? null : "day";
    const monthLimit = this.monthlyLimitMicros(provider);
    if (monthLimit !== null) {
      // The whole month, not "up to today": around UTC midnight another process may already book the next day.
      const month = await q.get<{ s: unknown }>(
        "SELECT COALESCE(SUM(reserved_micros + spent_micros), 0) AS s FROM provider_spend WHERE provider = ? AND day >= ? AND day <= ?",
        [provider, `${day.slice(0, 7)}-01`, `${day.slice(0, 7)}-31`],
      );
      const monthLeft = monthLimit - int(month?.s);
      if (remaining === null || monthLeft < remaining) {
        remaining = monthLeft;
        period = "month";
      }
    }
    // A $0 reservation (ComfyUI on the owner's GPU) always fits, even after a settle overshot the cap.
    if (remaining !== null && micros > 0 && micros > remaining) return { ok: false, day, remainingMicros: Math.max(0, remaining), period };
    await q.run("UPDATE provider_spend SET reserved_micros = reserved_micros + ? WHERE provider = ? AND day = ?", [micros, provider, day]);
    return { ok: true, day, remainingMicros: remaining === null ? null : Math.max(0, remaining - micros), period };
  }

  /** Replace a reservation by the actual cost (on the day it was reserved). */
  async settle(q: SqlDb, providerId: string, day: string, reservedMicros: number, actualMicros: number): Promise<void> {
    const provider = this.key(providerId);
    await this.lockMonth(q, provider, day);
    await this.ensureRow(q, provider, day);
    await q.run(
      "UPDATE provider_spend SET reserved_micros = CASE WHEN reserved_micros >= ? THEN reserved_micros - ? ELSE 0 END, spent_micros = spent_micros + ? WHERE provider = ? AND day = ?",
      [reservedMicros, reservedMicros, Math.max(0, actualMicros), provider, day],
    );
  }

  async release(q: SqlDb, provider: string, day: string, reservedMicros: number): Promise<void> {
    await this.settle(q, provider, day, reservedMicros, 0);
  }

  /** Spend that was not reserved (a provider we did not plan for), counted today. */
  async record(q: SqlDb, provider: string, micros: number): Promise<void> {
    await this.settle(q, provider, utcDay(this.now()), 0, micros);
  }

  async usage(q: SqlDb, day: string = utcDay(this.now())): Promise<SpendRow[]> {
    const rows = await q.all<{ provider: string; day: string; reserved_micros: unknown; spent_micros: unknown }>(
      "SELECT provider, day, reserved_micros, spent_micros FROM provider_spend WHERE day = ? ORDER BY provider",
      [day],
    );
    return rows.map((r) => ({
      provider: r.provider,
      day: r.day,
      reservedMicros: int(r.reserved_micros),
      spentMicros: int(r.spent_micros),
      limitMicros: this.limitMicros(r.provider),
    }));
  }
}
