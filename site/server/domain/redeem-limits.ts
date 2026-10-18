/**
 * Failure limits on code activation, kept in the database (Obsidian «24 Кабинет» §4.6, К0a): counters in
 * memory were reset by every restart. Only FAILED attempts count (unknown, revoked, expired, used codes, a
 * wrong recipient), so a giveaway redeemed by many people behind one carrier IP is never blocked. The
 * person's own code entered again is not a failure at all.
 * - per network: 20 failures an hour; IPv6 counts by /64 (rotating addresses inside one /64 does not help);
 * - per account: 10 an hour; a signed-in account with a clean history is not blocked by its network;
 * - the whole site: 500 an hour no longer stops activation for everyone — it raises the alarm and pauses
 *   the batch the attempts go to (the active batch with the most attributed failures in the hour, at least
 *   20). Nothing below that threshold pauses a batch: whoever holds one code must not be able to close a
 *   whole batch for its other recipients (24 §4.6 — that was the point of dropping the global stop).
 * Which failures are attributed to a batch is decided where they are refused (redeem.ts `refuse`).
 * Sliding hour in one-minute buckets.
 */
import net from "node:net";
import type { Deps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { normalizeIp } from "../lib/net.ts";
import { notifyLater } from "../lib/notify.ts";
import { ipNetwork } from "./audit.ts";
import { batchSummaryLine, pauseBatch } from "./grants.ts";

/** `batch`: the least share of a site-wide attack (attributed failures in the hour) that pauses a batch. */
export const FAIL_LIMITS = { ip: 20, user: 10, global: 500, batch: 20 } as const;
const MINUTE = 60_000;
const WINDOW = 3_600_000;

/** Bucket of a client address: IPv6 → its /64, IPv4 → the address itself (CGNAT shares one already). */
export function ipBucket(ip: string): string {
  const a = normalizeIp(ip);
  return net.isIP(a) === 6 ? `net:${ipNetwork(a)}` : `ip:${a}`;
}

type D = Pick<Deps, "db" | "now">;

function count(deps: D, bucket: string): { n: number; oldest: number | null } {
  const r = deps.db.prepare("SELECT COALESCE(SUM(count), 0) AS n, MIN(window_start) AS oldest FROM redeem_failures WHERE bucket = ? AND window_start > ?").get(bucket, deps.now() - WINDOW) as {
    n: number;
    oldest: number | null;
  };
  return r;
}

function hit(deps: D, bucket: string): void {
  const minute = Math.floor(deps.now() / MINUTE) * MINUTE;
  deps.db
    .prepare("INSERT INTO redeem_failures (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1")
    .run(bucket, minute);
}

function limited(deps: D, bucket: string, limit: number): void {
  const c = count(deps, bucket);
  if (c.n >= limit) {
    const retryAfter = Math.max(1, Math.ceil(((c.oldest ?? deps.now()) + WINDOW + MINUTE - deps.now()) / 1000));
    throw new HttpError(429, "rate_limited", { retryAfter }, { "Retry-After": String(retryAfter) });
  }
}

/** Refusals that are not guesses: a valid code that needs sign-in or is over a personal cap; one's own code again. */
function counts(err: HttpError): boolean {
  if ((err as HttpError & { notCounted?: boolean }).notCounted) return false;
  if (err.code === "key_used") return true;
  if (err.code !== "key_invalid") return false;
  return err.extra.reason !== "identity_required" && err.extra.reason !== "grant_cap";
}

/**
 * Run an activation (or a preview) under the failure limits. Refused up front when the network or the
 * account has too many recent failures; a failed attempt is counted afterwards.
 */
export function withRedeemLimits<T>(deps: Deps, ip: string, userId: number | null, fn: () => T): T {
  const ipKey = ipBucket(ip);
  const userKey = userId ? `user:${userId}` : null;
  const userFails = userKey ? count(deps, userKey).n : 0;
  if (userKey) limited(deps, userKey, FAIL_LIMITS.user);
  // a signed-in account with a clean history is not blocked by its network
  if (!(userKey && userFails === 0)) limited(deps, ipKey, FAIL_LIMITS.ip);
  try {
    return fn();
  } catch (err) {
    if (err instanceof HttpError && counts(err)) recordFailure(deps, ipKey, userKey, (err as HttpError & { batchId?: number }).batchId ?? null);
    throw err;
  }
}

function recordFailure(deps: Deps, ipKey: string, userKey: string | null, batchId: number | null): void {
  deps.db.transaction(() => {
    hit(deps, ipKey);
    if (userKey) hit(deps, userKey);
    hit(deps, "global");
    if (batchId != null) hit(deps, `batch:${batchId}`);
  })();
  const now = deps.now();
  const global = count(deps, "global").n;
  if (global === FAIL_LIMITS.global) {
    notifyLater(deps, { kind: "alarm", alarm: true, text: `Подбор кодов: ${FAIL_LIMITS.global} неудачных активаций за час по всему сайту. Активация для всех не остановлена; смотрите журнал.` });
  }
  // a site-wide attack: pause the batch it goes to — at the crossing, and while it lasts, when the batch
  // whose code was just refused is the most attacked one (an owner's resume during the attack holds until then)
  if (global >= FAIL_LIMITS.global) {
    const top = mostAttackedBatch(deps);
    if (top && top.n >= FAIL_LIMITS.batch && (global === FAIL_LIMITS.global || top.id === batchId)) {
      try {
        const b = pauseBatch(deps, top.id, "system", `failures: ${top.n} of ${global} failed attempts in an hour`);
        notifyLater(deps, { kind: "alarm", alarm: true, text: `Партия #${b.id} на паузе: подбор кодов по всему сайту (${global} неудач за час), из них ${top.n} по кодам этой партии\n${batchSummaryLine(b)}` });
      } catch {
        /* not active any more */
      }
    }
  }
  // old buckets go away with the next failure (the table stays tiny)
  deps.db.prepare("DELETE FROM redeem_failures WHERE window_start < ?").run(now - 2 * WINDOW);
}

/** The active batch with the most attributed failures in the last hour. */
function mostAttackedBatch(deps: D): { id: number; n: number } | null {
  const r = deps.db
    .prepare(
      `SELECT b.id AS id, SUM(f.count) AS n FROM redeem_failures f
       JOIN grant_batches b ON b.id = CAST(substr(f.bucket, 7) AS INTEGER)
       WHERE f.bucket LIKE 'batch:%' AND f.window_start > ? AND b.status = 'active'
       GROUP BY b.id ORDER BY n DESC, b.id LIMIT 1`,
    )
    .get(deps.now() - WINDOW) as { id: number; n: number } | undefined;
  return r ?? null;
}
