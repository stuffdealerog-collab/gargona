/**
 * Wires the gateway from explicit parts so tests can pass an in-memory database, a fake clock, a test
 * registry and mock providers; `src/index.ts` passes the real ones.
 */
import { randomUUID } from "node:crypto";
import type { GatewayConfig } from "./config.ts";
import { JobService } from "./jobs/service.ts";
import { Ledger } from "./ledger/ledger.ts";
import { createAdapters } from "./providers/index.ts";
import { SpendLimits } from "./providers/limits.ts";
import type { ProviderAdapter } from "./providers/types.ts";
import { loadRegistry } from "./registry/load.ts";
import type { Registry } from "./registry/types.ts";
import { openSqlite, type SqlDb } from "./storage/db.ts";
import { migrate } from "./storage/migrations.ts";

export interface Gateway {
  config: GatewayConfig;
  db: SqlDb;
  registry: Registry;
  ledger: Ledger;
  limits: SpendLimits;
  adapters: Map<string, ProviderAdapter>;
  jobs: JobService;
  now: () => number;
  ids: () => string;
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
}

export async function createGateway(opts: CreateGatewayOptions): Promise<Gateway> {
  const { config } = opts;
  const now = opts.now ?? Date.now;
  const ids = opts.ids ?? randomUUID;
  const db = opts.db ?? openSqlite(config.dbFile);
  await migrate(db, now);
  const registry = opts.registry ?? loadRegistry(config.registryDir, { allowReconstructed: config.allowReconstructed });
  const limitsUsd: Record<string, number | null> = {};
  for (const p of registry.providers.values()) limitsUsd[p.id] = p.dailyLimitUsd;
  Object.assign(limitsUsd, config.dailyLimitsUsd);
  const limits = new SpendLimits(limitsUsd, now);
  const ledger = new Ledger(db, { now, ids });
  const adapters = opts.adapters ?? createAdapters(config, registry, opts.fetch);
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
  });
  return { config, db, registry, ledger, limits, adapters, jobs, now, ids, close: () => db.close() };
}
