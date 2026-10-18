/**
 * Per-provider daily spend limits (E6.1; 18 «регистрация у fal, RunPod, BytePlus, Google AI с дневными
 * лимитами трат»). Money in micro-dollars, days in UTC. A job reserves its estimated cost at submit;
 * the result settles the actual cost (or releases the estimate). A provider over its limit is skipped
 * by the router like an unavailable one; our accounts at the providers carry their own caps too.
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

export class SpendLimits {
  private readonly limits: ReadonlyMap<string, number | null>;
  private readonly now: () => number;

  /** `limitsUsd`: provider → USD per day; null or absent = no cap (still recorded). */
  constructor(limitsUsd: Record<string, number | null>, now: () => number = Date.now) {
    this.limits = new Map(Object.entries(limitsUsd).map(([k, v]) => [k, v === null ? null : usdToMicros(v)]));
    this.now = now;
  }

  limitMicros(provider: string): number | null {
    return this.limits.get(provider) ?? null;
  }

  /** Reserve `micros` of today's budget inside the caller's transaction; false when over the limit. */
  async tryReserve(q: SqlDb, provider: string, micros: number): Promise<{ ok: boolean; day: string; remainingMicros: number | null }> {
    const day = utcDay(this.now());
    await q.run("INSERT INTO provider_spend (provider, day, reserved_micros, spent_micros) VALUES (?, ?, 0, 0) ON CONFLICT (provider, day) DO NOTHING", [provider, day]);
    const row = await q.get<{ reserved_micros: unknown; spent_micros: unknown }>(
      `SELECT reserved_micros, spent_micros FROM provider_spend WHERE provider = ? AND day = ?${q.forUpdate}`,
      [provider, day],
    );
    const used = int(row?.reserved_micros) + int(row?.spent_micros);
    const limit = this.limitMicros(provider);
    if (limit !== null && used + micros > limit) return { ok: false, day, remainingMicros: Math.max(0, limit - used) };
    await q.run("UPDATE provider_spend SET reserved_micros = reserved_micros + ? WHERE provider = ? AND day = ?", [micros, provider, day]);
    return { ok: true, day, remainingMicros: limit === null ? null : limit - used - micros };
  }

  /** Replace a reservation by the actual cost (on the day it was reserved). */
  async settle(q: SqlDb, provider: string, day: string, reservedMicros: number, actualMicros: number): Promise<void> {
    await q.run(
      "UPDATE provider_spend SET reserved_micros = CASE WHEN reserved_micros >= ? THEN reserved_micros - ? ELSE 0 END, spent_micros = spent_micros + ? WHERE provider = ? AND day = ?",
      [reservedMicros, reservedMicros, Math.max(0, actualMicros), provider, day],
    );
  }

  async release(q: SqlDb, provider: string, day: string, reservedMicros: number): Promise<void> {
    await this.settle(q, provider, day, reservedMicros, 0);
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
