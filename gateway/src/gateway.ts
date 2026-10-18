/**
 * Wires the gateway from explicit parts so tests can pass an in-memory database, a fake clock, a test
 * registry, mock providers, a fake probe and a fake brain; `src/index.ts` passes the real ones.
 */
import { randomUUID } from "node:crypto";
import { BRAIN_PROVIDER, BrainTasks } from "./brain/journal.ts";
import { loadBrainModule } from "./brain/load.ts";
import { SqlConversationStore } from "./brain/conversations.ts";
import type { BrainModule } from "./brain/types.ts";
import type { GatewayConfig } from "./config.ts";
import { JobService } from "./jobs/service.ts";
import { Ledger } from "./ledger/ledger.ts";
import { createFfprobe, type MediaProbe } from "./media/probe.ts";
import { createAdapters } from "./providers/index.ts";
import { SpendLimits } from "./providers/limits.ts";
import type { ProviderAdapter } from "./providers/types.ts";
import { gatewayHandlers, jobPollScheduler, PERIODIC_RESCHEDULE_MS, schedulePeriodic } from "./queue/handlers.ts";
import { Queue } from "./queue/queue.ts";
import { Worker } from "./queue/worker.ts";
import { loadRegistry } from "./registry/load.ts";
import type { Registry } from "./registry/types.ts";
import { openSqlite, type SqlDb } from "./storage/db.ts";
import { migrate } from "./storage/migrations.ts";
import { openPostgres } from "./storage/pg.ts";
import { openPglite } from "./storage/pglite.ts";

export interface Gateway {
  config: GatewayConfig;
  db: SqlDb;
  registry: Registry;
  ledger: Ledger;
  limits: SpendLimits;
  adapters: Map<string, ProviderAdapter>;
  jobs: JobService;
  queue: Queue;
  worker: Worker;
  /** The cloud brain (null unless GATEWAY_BRAIN=live or a test passes one). */
  brain: BrainModule | null;
  brainTasks: BrainTasks;
  /** Brain tasks running in this process. */
  brainActive: Set<string>;
  now: () => number;
  ids: () => string;
  /** Start the queue worker and its periodic jobs (index.ts; tests call worker.drain() instead). */
  startWorker(): Promise<void>;
  close(): Promise<void>;
}

export interface CreateGatewayOptions {
  config: GatewayConfig;
  db?: SqlDb;
  registry?: Registry;
  adapters?: Map<string, ProviderAdapter>;
  now?: () => number;
  ids?: () => string;
  fetch?: typeof fetch;
  /** Media measurement (tests pass a fake; null disables; default from GATEWAY_FFPROBE). */
  probe?: MediaProbe | null;
  /** The cloud brain (tests pass a fake; default: loaded from GATEWAY_BRAIN_DIR when GATEWAY_BRAIN=live). */
  brain?: BrainModule | null;
}

/** The store GATEWAY_DATABASE_URL / GATEWAY_DB names. */
export async function openStore(config: GatewayConfig): Promise<SqlDb> {
  const url = config.databaseUrl;
  if (url?.startsWith("pglite:")) {
    const dir = url.slice("pglite:".length);
    return openPglite(dir && dir !== "memory" ? dir : undefined);
  }
  if (url) return openPostgres(url, { max: config.pgPoolMax });
  return openSqlite(config.dbFile);
}

export async function createGateway(opts: CreateGatewayOptions): Promise<Gateway> {
  const { config } = opts;
  const now = opts.now ?? Date.now;
  const ids = opts.ids ?? randomUUID;
  const db = opts.db ?? (await openStore(config));
  await migrate(db, now);
  const registry = opts.registry ?? loadRegistry(config.registryDir, { allowReconstructed: config.allowReconstructed });
  const limitsUsd: Record<string, number | null> = {};
  for (const p of registry.providers.values()) limitsUsd[p.id] = p.dailyLimitUsd;
  Object.assign(limitsUsd, config.dailyLimitsUsd);
  const limits = new SpendLimits(limitsUsd, now, config.monthlyLimitsUsd);
  if (config.brain.mode === "live" && limits.limitMicros(BRAIN_PROVIDER) === null && limits.monthlyLimitMicros(BRAIN_PROVIDER) === null) {
    throw new Error(`GATEWAY_BRAIN=live is refused: provider "${BRAIN_PROVIDER}" has neither a daily nor a monthly spend cap (GATEWAY_DAILY_LIMITS / GATEWAY_MONTHLY_LIMITS)`);
  }
  const ledger = new Ledger(db, { now, ids });
  const adapters = opts.adapters ?? createAdapters(config, registry, opts.fetch);
  const queue = new Queue(db, { now, ids });
  const jobs = new JobService({
    db,
    registry,
    ledger,
    limits,
    adapters,
    now,
    ids,
    refund: { threshold: config.refundThreshold, metricPrecision: config.refundMetrics },
    licence: { companyRevenueUsd12m: config.companyRevenueUsd12m },
    blockedPerDay: config.blockedPerDay,
    cancelsPerDay: config.cancelsPerDay,
    probe: opts.probe !== undefined ? opts.probe : config.ffprobe ? createFfprobe({ bin: config.ffprobe }) : null,
    // Always: the queue lives in the shared database, so an HTTP-only process (GATEWAY_WORKER=0)
    // schedules the poll and the process that runs the worker picks it up.
    schedule: jobPollScheduler(queue),
  });
  const brain =
    opts.brain !== undefined
      ? opts.brain
      : config.brain.mode === "live"
        ? await loadBrainModule({ dir: config.brain.dir, db, registry, now, usageFile: config.brain.usageFile })
        : null;
  const brainTasks = new BrainTasks({ db, ledger, limits, now, ids, policy: config.brain });
  const brainActive = new Set<string>();
  const conversations = new SqlConversationStore(db, { now });
  const worker = new Worker(
    queue,
    gatewayHandlers({
      jobs,
      ledger,
      queue,
      now,
      // Both halves run even when one fails; the periodic wrapper logs the failure and runs again.
      brainSweep: async () => {
        const results = await Promise.allSettled([brainTasks.sweep(brainActive), conversations.purgeExpired()]);
        const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
        if (failed.length) throw failed.length === 1 ? failed[0] : new AggregateError(failed, "brain sweep failed");
      },
    }),
    { onError: (e, job) => console.error(`[gateway] queue job ${job.name} failed:`, e instanceof Error ? e.message : e) },
  );
  let started = false;
  let reschedule: NodeJS.Timeout | null = null;
  return {
    config,
    db,
    registry,
    ledger,
    limits,
    adapters,
    jobs,
    queue,
    worker,
    brain,
    brainTasks,
    brainActive,
    now,
    ids,
    async startWorker() {
      if (started) return;
      started = true;
      await schedulePeriodic(queue);
      worker.start();
      // The singletons make this a no-op while the periodic rows are alive; a row that ended
      // "failed" anyway (a crash during its last attempt) comes back within minutes, not at restart.
      reschedule = setInterval(() => {
        schedulePeriodic(queue).catch((e: unknown) => console.error("[gateway] could not re-send the periodic jobs:", e instanceof Error ? e.message : e));
      }, PERIODIC_RESCHEDULE_MS);
      reschedule.unref();
    },
    async close() {
      if (reschedule) clearInterval(reschedule);
      reschedule = null;
      await worker.stop();
      await db.close();
    },
  };
}
