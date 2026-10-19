/**
 * What the gateway's queue runs:
 *
 *   job.poll       poll one submitted generation job until it settles (server-side: a job settles and
 *                  its credits are captured or refunded even when the app is closed); 5 s while young,
 *                  then 10 s, then 30 s; the stale sweep times out a provider that never answers
 *   jobs.sweep     JobService.sweepStale every 5 minutes
 *   ledger.expire  expired bonus / subscription credits, hourly
 *   brain.sweep    cloud-brain tasks left "running" by a crash, every 5 minutes
 *   queue.purge    finished queue rows older than 7 days, daily
 *   job.check      the judge's check of one delivered file and the refund or regeneration it decides (E1.3)
 *   checks.sweep   checks left pending or running go back to the queue, every 5 minutes
 *   site.sync      credit grants and licence revocations from the site (E8.3), every minute
 *   moderation.purge  evidence past its retention and revocations past the longest token lifetime, daily
 *   uploads.sweep  uploaded job inputs past their 24 h and leftovers of interrupted uploads, hourly
 *
 * Periodic jobs are singletons (`cron:<name>`): however many gateway processes run, one of each is
 * pending at a time. They are the safety nets (credits held by stale jobs, expiring bonuses, crashed
 * brain tasks), so they must never stop: a periodic handler catches its own errors, logs them and
 * runs again (sooner, after PERIODIC_RETRY_MS); `again` resets the row's failure count; and the
 * worker process re-sends the singletons every PERIODIC_RESCHEDULE_MS, which brings back a row that
 * failed anyway (a lease lost to a crash on its last attempt) without a restart.
 */
import { DAY_MS } from "../ledger/ledger.ts";
import { JobError, type JobService } from "../jobs/service.ts";
import type { Ledger } from "../ledger/ledger.ts";
import type { GenCheckService } from "../check/service.ts";
import type { Queue } from "./queue.ts";
import type { Handler } from "./worker.ts";

export const JOB_POLL = "job.poll";
export const JOB_CHECK = "job.check";

export const PERIODIC: Readonly<Record<string, number>> = {
  "jobs.sweep": 5 * 60_000,
  "ledger.expire": 60 * 60_000,
  "brain.sweep": 5 * 60_000,
  "queue.purge": DAY_MS,
  "checks.sweep": 5 * 60_000,
  "site.sync": 60_000,
  "moderation.purge": DAY_MS,
  "uploads.sweep": 60 * 60_000,
};

/** Delay before the next poll of a job submitted `ageMs` ago. */
export function pollDelayMs(ageMs: number): number {
  if (ageMs < 60_000) return 5_000;
  if (ageMs < 5 * 60_000) return 10_000;
  return 30_000;
}

export interface HandlerDeps {
  jobs: JobService;
  ledger: Ledger;
  queue: Queue;
  /** Cloud-brain task sweep (brain/journal.ts); absent → the periodic job is a no-op. */
  brainSweep?: () => Promise<unknown>;
  /** The server-side check of delivered files (null when GATEWAY_GEN_CHECK=off). */
  checks?: GenCheckService | null;
  /** One sync with the site (credit grants, revocations); absent → no-op. */
  siteSync?: () => Promise<unknown>;
  /** Moderation evidence and old revocations; absent → no-op. */
  moderationPurge?: () => Promise<unknown>;
  /** Expired uploads (uploads/service.ts); absent → no-op. */
  uploadsSweep?: () => Promise<unknown>;
  now: () => number;
  /** Where a failed periodic run is reported (default console.error). */
  log?: (message: string, e: unknown) => void;
}

/** A failed periodic run is tried again after this (or its own period when shorter). */
export const PERIODIC_RETRY_MS = 60_000;
/** The worker process re-sends the periodic singletons this often (idempotent). */
export const PERIODIC_RESCHEDULE_MS = 5 * 60_000;

const defaultLog = (message: string, e: unknown) => console.error(message, e instanceof Error ? e.message : e);

export function gatewayHandlers(d: HandlerDeps): Record<string, Handler> {
  const log = d.log ?? defaultLog;
  /** A periodic handler never throws: it logs, and the row stays pending for the next run. */
  const periodic =
    (name: string, run: () => Promise<unknown>): Handler =>
    async () => {
      const period = PERIODIC[name];
      try {
        await run();
        return { againInMs: period };
      } catch (e) {
        log(`[gateway] periodic job ${name} failed; next try in ${Math.round(Math.min(period, PERIODIC_RETRY_MS) / 1000)} s:`, e);
        return { againInMs: Math.min(period, PERIODIC_RETRY_MS) };
      }
    };
  return {
    [JOB_POLL]: async (payload) => {
      const jobId = (payload as { jobId?: unknown }).jobId;
      if (typeof jobId !== "string") return;
      try {
        const job = await d.jobs.refresh(jobId);
        if (job.status !== "submitted") return;
        return { againInMs: pollDelayMs(d.now() - job.createdAt) };
      } catch (e) {
        if (e instanceof JobError && e.code === "not_found") return;
        throw e;
      }
    },
    "jobs.sweep": periodic("jobs.sweep", () => d.jobs.sweepStale()),
    "ledger.expire": periodic("ledger.expire", () => d.ledger.expireDue()),
    "brain.sweep": periodic("brain.sweep", async () => d.brainSweep?.()),
    "queue.purge": periodic("queue.purge", () => d.queue.purge(7 * DAY_MS)),
    [JOB_CHECK]: async (payload, job) => {
      const jobId = (payload as { jobId?: unknown }).jobId;
      if (typeof jobId !== "string" || !d.checks) return;
      // A failure is thrown for a retry with backoff; the last attempt ends the check "unchecked".
      await d.checks.run(jobId, { lastAttempt: job.attempts >= job.maxAttempts });
    },
    "checks.sweep": periodic("checks.sweep", async () => d.checks?.sweep(jobCheckScheduler(d.queue))),
    "site.sync": periodic("site.sync", async () => d.siteSync?.()),
    "moderation.purge": periodic("moderation.purge", async () => d.moderationPurge?.()),
    "uploads.sweep": periodic("uploads.sweep", async () => d.uploadsSweep?.()),
  };
}

/** Make sure one of each periodic job is pending (idempotent: singleton keys; a failed row gets a new one). */
export async function schedulePeriodic(queue: Queue): Promise<void> {
  for (const name of Object.keys(PERIODIC)) await queue.send(name, {}, { singletonKey: `cron:${name}`, maxAttempts: 3 });
}

/** JobService.scheduleCheck: check a just-delivered file from the queue (one row per job at a time). */
export function jobCheckScheduler(queue: Queue): (jobId: string) => Promise<void> {
  return async (jobId) => {
    await queue.send(JOB_CHECK, { jobId }, { singletonKey: `check:${jobId}`, maxAttempts: 4 });
  };
}

/** JobService.schedule: poll a just-submitted job from the queue. */
export function jobPollScheduler(queue: Queue): (jobId: string) => Promise<void> {
  return async (jobId) => {
    await queue.send(JOB_POLL, { jobId }, { singletonKey: `poll:${jobId}`, delayMs: pollDelayMs(0), maxAttempts: 10 });
  };
}
