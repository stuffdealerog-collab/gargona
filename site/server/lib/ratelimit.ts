/**
 * In-memory fixed-window rate limiter (failed key activations are limited in the database instead). The site runs as one Node process, so memory is enough;
 * limits reset on restart, which is acceptable for abuse protection (not billing).
 *
 * Mobile carriers in Russia and Uzbekistan put many people behind one IP (CGNAT), so limits on
 * legitimate traffic are keyed by what the request is about (a device code, a poll token, a user),
 * and IP limits are either very generous or count only failures.
 */
export interface LimitRule {
  limit: number;
  windowMs: number;
}

export const RULES = {
  deviceStart: { limit: 30, windowMs: 10 * 60_000 },
  // per device code: a link lives 15 min and the app polls every 5 s (≈180 polls)
  devicePoll: { limit: 300, windowMs: 15 * 60_000 },
  // per IP, only against code spraying: dozens of people linking at once behind one CGNAT IP fit
  devicePollIp: { limit: 6_000, windowMs: 10 * 60_000 },
  // per poll token (≈ every 3 s for 10 min), and a generous per-IP cap
  botLoginPoll: { limit: 300, windowMs: 10 * 60_000 },
  botLoginPollIp: { limit: 6_000, windowMs: 10 * 60_000 },
  deviceConfirm: { limit: 20, windowMs: 10 * 60_000 },
  // key redemption failures are counted in the database (domain/redeem-limits.ts, К0a)
  personalKey: { limit: 30, windowMs: 10 * 60_000 },
  licence: { limit: 120, windowMs: 60 * 60_000 },
  emailStartIp: { limit: 10, windowMs: 60 * 60_000 },
  emailStartAddress: { limit: 3, windowMs: 15 * 60_000 },
  authStart: { limit: 30, windowMs: 10 * 60_000 },
  checkout: { limit: 20, windowMs: 10 * 60_000 },
  adminWrite: { limit: 60, windowMs: 10 * 60_000 },
  // admin sign-in (passkey or recovery code), per IP inside the tunnel: failures also count toward the lock
  adminLogin: { limit: 20, windowMs: 10 * 60_000 },
  // the cookie-less visit counter (E19.8), per IP: a page view or two a second is plenty
  pageHit: { limit: 120, windowMs: 60_000 },
  // GET /api/region (R1.1): the app asks at first launch and on update checks; per keyed hash of the IP (CGNAT)
  region: { limit: 120, windowMs: 60_000 },
  // public waitlist and survey, per IP: generous for CGNAT, enough to slow a script down
  waitlist: { limit: 30, windowMs: 60 * 60_000 },
  waitlistSurvey: { limit: 60, windowMs: 60 * 60_000 },
} satisfies Record<string, LimitRule>;

export type RuleName = keyof typeof RULES;

export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Count one hit. Returns ok=false with seconds to wait when over the limit. */
  hit(rule: LimitRule, key: string): { ok: boolean; retryAfter: number } {
    const now = this.now();
    this.sweep(now);
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
      return { ok: true, retryAfter: 0 };
    }
    b.count++;
    if (b.count > rule.limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
    return { ok: true, retryAfter: 0 };
  }

  /** Is the key already over the limit? Does not count a hit (used with failure-only counting). */
  check(rule: LimitRule, key: string): { ok: boolean; retryAfter: number } {
    const now = this.now();
    const b = this.buckets.get(key);
    if (!b || b.resetAt <= now || b.count < rule.limit) return { ok: true, retryAfter: 0 };
    return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }

  reset(): void {
    this.buckets.clear();
  }

  private sweep(now: number) {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }
}
