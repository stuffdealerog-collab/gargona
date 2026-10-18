/**
 * Periodic work of the site process (every 5 minutes, best effort):
 * - the hourly digest of activations queued above 10 an hour (lib/notify.ts);
 * - the daily anchor and summary for the owner (Obsidian «24 Кабинет» §4.9, §4.11): even with no admin
 *   action that day, the journal head leaves the server once a day, with what was issued and activated;
 * - limit raises whose 48 hours are over take effect (also applied whenever caps are read);
 * - YouTube connections not checked for 7 days: a token Google refuses deletes the connection (III.D.2.c);
 * - the Telegram webhook address (getWebhookInfo, E22.3): a change is an alarm (domain/ops-monitor.ts);
 * - month boundaries of the journal: past months closed with their anchor, months past 5 years dropped;
 * - Founders plan-B reservations older than 7 days are released (their numbers go to the next taker);
 * - housekeeping: expired passkey challenges, failure buckets older than two hours, admin sessions and one-time
 *   links long dead, licence revocations older than the longest token.
 */
import type { Deps } from "./deps.ts";
import { DAY_MS } from "./deps.ts";
import { releaseExpiredReservations } from "./domain/founders.ts";
import { applyDueLimitChanges } from "./domain/limits.ts";
import { auditSegmentJobs, checkTelegramWebhook } from "./domain/ops-monitor.ts";
import { pruneRevocations } from "./domain/revocations.ts";
import { recheckYoutubeConnections } from "./domain/youtube.ts";
import { flushQueuedActivations, notifyOwner } from "./lib/notify.ts";

export async function runJobs(deps: Deps): Promise<void> {
  const now = deps.now();
  await flushQueuedActivations(deps);
  applyDueLimitChanges(deps);
  await recheckYoutubeConnections(deps);
  await checkTelegramWebhook(deps);
  await auditSegmentJobs(deps);
  releaseExpiredReservations(deps);
  const last = deps.db.prepare("SELECT MAX(created_at) AS t FROM audit_anchors WHERE reason = 'daily'").get() as { t: number | null };
  if (!last.t || now - last.t >= DAY_MS) await dailySummary(deps);
  deps.db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(now - DAY_MS);
  deps.db.prepare("DELETE FROM redeem_failures WHERE window_start < ?").run(now - 2 * 3_600_000);
  deps.db.prepare("DELETE FROM admin_sessions WHERE expires_at < ?").run(now - 90 * DAY_MS);
  deps.db.prepare("DELETE FROM admin_tokens WHERE expires_at < ?").run(now - 30 * DAY_MS);
  pruneRevocations(deps);
}

export async function dailySummary(deps: Deps): Promise<void> {
  const now = deps.now();
  const since = now - DAY_MS;
  const one = (sql: string, ...a: unknown[]) => (deps.db.prepare(sql).get(...a) as { n: number }).n;
  const issued = one("SELECT COALESCE(SUM(code_count), 0) AS n FROM grant_batches WHERE created_by NOT IN ('migration','system') AND approved_at >= ?", since);
  const activated = one("SELECT COUNT(*) AS n FROM grant_redemptions WHERE at >= ?", since);
  const cost = one("SELECT COALESCE(SUM(cost_estimate_cents), 0) AS n FROM grant_batches WHERE created_by NOT IN ('migration','system') AND approved_at >= ?", now - 30 * DAY_MS);
  const pending = one("SELECT COUNT(*) AS n FROM grant_batches WHERE status = 'pending_approval' AND redeem_by > ?", now);
  await notifyOwner(deps, {
    kind: "daily",
    anchor: "daily",
    text: [
      "Сводка за сутки",
      `Выдано кодов: ${issued}; активаций: ${activated}; партий ждут подтверждения: ${pending}`,
      `Себестоимость бесплатного за 30 дней (оценка): $${(cost / 100).toFixed(2)}`,
    ].join("\n"),
  });
}

/** Start the timer (server/index.ts). Returns a stop function. */
export function startJobs(deps: Deps, everyMs = 5 * 60_000): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runJobs(deps)
      .catch((err) => deps.log.error("jobs failed", { error: String((err as Error)?.stack ?? err) }))
      .finally(() => {
        running = false;
      });
  };
  const timer = setInterval(tick, everyMs);
  timer.unref();
  setTimeout(tick, 30_000).unref();
  return () => clearInterval(timer);
}
