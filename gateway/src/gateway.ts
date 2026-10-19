/**
 * Wires the gateway from explicit parts so tests can pass an in-memory database, a fake clock, a test
 * registry, mock providers, a fake probe and a fake brain; `src/index.ts` passes the real ones.
 */
import { randomUUID } from "node:crypto";
import { createOwnerAlerts, type OwnerAlerts } from "./alerts.ts";
import { createCraftChecker, type GenChecker } from "./check/craft.ts";
import { createHttpsFetcher, type DownloadAuth, type OutputFetcher } from "./check/download.ts";
import { GOOGLE_API_HOST } from "./providers/google.ts";
import { GenCheckService } from "./check/service.ts";
import { loadHashList, type InputHashList } from "./moderation/hashes.ts";
import { loadDenyList, type DenyList } from "./moderation/screen.ts";
import { ModerationService, type MediaModerationHook, type ModerationHook } from "./moderation/service.ts";
import { createSiteClient, type SiteClient } from "./site/client.ts";
import { OwnerDecisionSync } from "./site/decisions.ts";
import { LedgerLineSync } from "./site/ledger-lines.ts";
import { SiteGrantSync } from "./site/grants.ts";
import { RevocationList, RevocationSync } from "./site/revocations.ts";
import { BRAIN_PROVIDER, BrainTasks } from "./brain/journal.ts";
import { loadBrainModule } from "./brain/load.ts";
import { SqlConversationStore } from "./brain/conversations.ts";
import type { BrainModule } from "./brain/types.ts";
import type { GatewayConfig } from "./config.ts";
import { JobService } from "./jobs/service.ts";
import type { FalAnyService } from "./owner/fal-any.ts";
import { Ledger } from "./ledger/ledger.ts";
import { createFfprobe, type MediaProbe } from "./media/probe.ts";
import { createAdapters } from "./providers/index.ts";
import { SpendLimits } from "./providers/limits.ts";
import type { ProviderAdapter } from "./providers/types.ts";
import { gatewayHandlers, jobCheckScheduler, jobPollScheduler, PERIODIC_RESCHEDULE_MS, schedulePeriodic } from "./queue/handlers.ts";
import { Queue } from "./queue/queue.ts";
import { Worker } from "./queue/worker.ts";
import { loadRegistry } from "./registry/load.ts";
import type { Registry } from "./registry/types.ts";
import { openSqlite, type SqlDb } from "./storage/db.ts";
import { UploadService } from "./uploads/service.ts";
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
  /** E22.6: hold, prompt screen, external moderator, the input screen of uploads, the owner's review of cases. */
  moderation: ModerationService;
  /** Contract A4: uploaded job inputs (null when this gateway has no upload store). */
  uploads: UploadService | null;
  /** Contract A5: fal's catalogue, schemas, estimates and fal.any jobs — the owner-local gateway with FAL_KEY only. */
  falAny: FalAnyService | null;
  /** E1.3: the judge's check of delivered files (null when GATEWAY_GEN_CHECK=off). */
  checks: GenCheckService | null;
  /** E8.3: bonus credit grants of the site → the ledger. */
  siteGrants: SiteGrantSync;
  /** Licence tokens the site revoked: the sync and the in-memory list the auth reads. */
  revocationSync: RevocationSync;
  revocations: RevocationList;
  /** Contract §3: the owner's passkey-signed decisions from the site, and the snapshot of what waits for them. */
  ownerDecisions: OwnerDecisionSync;
  /** Contract §4 (K2): the lines of the credit history pushed to the site's cabinet. */
  ledgerLines: LedgerLineSync;
  alerts: OwnerAlerts;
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
  /** Spend caps (the owner-local gateway passes one pooled daily cap; default: the registry's and GATEWAY_*_LIMITS). */
  limits?: SpendLimits;
  now?: () => number;
  ids?: () => string;
  fetch?: typeof fetch;
  /** Media measurement (tests pass a fake; null disables; default from GATEWAY_FFPROBE). */
  probe?: MediaProbe | null;
  /** The cloud brain (tests pass a fake; default: loaded from GATEWAY_BRAIN_DIR when GATEWAY_BRAIN=live). */
  brain?: BrainModule | null;
  /** The prompt screen's deny list (default: GATEWAY_DENYLIST / moderation/denylist.json). */
  denyList?: DenyList;
  /** An external moderator (none by default). */
  moderationHook?: ModerationHook | null;
  /** Digests of refused input files (default: GATEWAY_INPUT_HASHLIST, else empty); tests pass a list they change. */
  inputHashList?: InputHashList;
  /** A media moderator for uploads (none by default). */
  mediaModerationHook?: MediaModerationHook | null;
  alerts?: OwnerAlerts;
  /** The check of delivered files (tests pass a fake; default from GATEWAY_GEN_CHECK). */
  checker?: GenChecker | null;
  fetcher?: OutputFetcher;
  /** Where the check's private download folders go. */
  checkTmpRoot?: string;
  /** The site's internal API (tests pass a fake; default from GATEWAY_SITE_URL). */
  siteClient?: SiteClient | null;
  /** fal.any and fal's Platform APIs (owner-local.ts passes it with FAL_KEY; never on the normal gateway). */
  falAny?: FalAnyService | null;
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

/** Result URLs that need the provider's key to download (Veo on the Gemini API), live mode only. */
function downloadAuth(config: GatewayConfig): DownloadAuth[] {
  if (config.providersMode !== "live" || !config.keys.gemini) return [];
  return [{ host: GOOGLE_API_HOST, headers: { "x-goog-api-key": config.keys.gemini } }];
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
  const limits = opts.limits ?? new SpendLimits(limitsUsd, now, config.monthlyLimitsUsd);
  if (config.brain.mode === "live" && limits.limitMicros(BRAIN_PROVIDER) === null && limits.monthlyLimitMicros(BRAIN_PROVIDER) === null) {
    throw new Error(`GATEWAY_BRAIN=live is refused: provider "${BRAIN_PROVIDER}" has neither a daily nor a monthly spend cap (GATEWAY_DAILY_LIMITS / GATEWAY_MONTHLY_LIMITS)`);
  }
  const ledger = new Ledger(db, { now, ids });
  const adapters = opts.adapters ?? createAdapters(config, registry, opts.fetch);
  const queue = new Queue(db, { now, ids });
  const alerts = opts.alerts ?? createOwnerAlerts({ telegram: config.alerts.telegram, fetch: opts.fetch, now });
  // Set once the brain exists (below): a hold stops the user's brain tasks running in this process.
  let stopBrainTasks: ((userId: string) => Promise<void>) | null = null;
  const moderation = new ModerationService({
    db,
    denyList: opts.denyList ?? loadDenyList(config.moderation.denyListFile),
    hook: opts.moderationHook ?? null,
    inputHashes: opts.inputHashList ?? loadHashList(config.moderation.inputHashListFile),
    mediaHook: opts.mediaModerationHook ?? null,
    alerts,
    retainDays: config.moderation.retainDays,
    onHold: (userId) => stopBrainTasks?.(userId),
    decideOnSite: config.ownerDecisions === "site",
    now,
    ids,
  });
  const uploads = config.uploads ? new UploadService({ db, config: config.uploads, moderation, now }) : null;
  const checker =
    opts.checker !== undefined ? opts.checker : config.genCheck.mode === "craft" ? createCraftChecker({ script: config.genCheck.script }) : null;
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
    scheduleCheck: checker ? jobCheckScheduler(queue) : null,
    moderation,
    ownerLocal: !!config.ownerLocal,
    uploads,
    // fal ToS 4(b)(2): fal's API reaches nobody but the owner — only the owner-local configuration takes it.
    falAny: config.ownerLocal ? (opts.falAny ?? null) : null,
  });
  const checks = checker
    ? new GenCheckService({
        db,
        jobs,
        registry,
        checker,
        fetcher: opts.fetcher ?? createHttpsFetcher({ maxBytes: config.genCheck.maxBytes, auth: downloadAuth(config) }),
        refund: { threshold: config.refundThreshold, metricPrecision: config.refundMetrics },
        freeRegenerationsPerMonth: config.genCheck.freeRegenerationsPerMonth,
        tmpRoot: opts.checkTmpRoot,
        now,
      })
    : null;
  const siteClient = opts.siteClient !== undefined ? opts.siteClient : config.site ? createSiteClient({ baseUrl: config.site.url, token: config.site.token, fetch: opts.fetch }) : null;
  const revocations = new RevocationList(db, { now });
  await revocations.refresh();
  const siteGrants = new SiteGrantSync({ db, ledger, client: siteClient, policy: config.siteGrants, alerts, decideOnSite: config.ownerDecisions === "site", now });
  const verifier = config.licence ? { keys: config.licence.keys, issuer: config.licence.issuer } : null;
  const revocationSync = new RevocationSync({ db, client: siteClient, verifier, list: revocations, now });
  // Only in GATEWAY_OWNER_DECISIONS=site: with the static token the site's decisions are not pulled (unchanged behaviour).
  const ownerDecisions = new OwnerDecisionSync({ db, client: config.ownerDecisions === "site" ? siteClient : null, verifier, moderation, siteGrants, alerts, now });
  const ledgerLines = new LedgerLineSync({ db, client: siteClient, registry, now });
  const brain =
    opts.brain !== undefined
      ? opts.brain
      : config.brain.mode === "live"
        ? await loadBrainModule({ dir: config.brain.dir, db, registry, now, usageFile: config.brain.usageFile })
        : null;
  const brainTasks = new BrainTasks({ db, ledger, limits, now, ids, policy: config.brain });
  const brainActive = new Set<string>();
  stopBrainTasks = async (userId) => {
    if (!brain) return;
    const rows = await db.all<{ id: string }>("SELECT id FROM brain_tasks WHERE user_id = ? AND status = 'running'", [userId]);
    for (const r of rows) {
      if (!brainActive.has(r.id)) continue; // another process holds it: its next relay is refused (http/app.ts)
      try {
        brain.service.cancel(r.id, userId);
      } catch {
        // already finished
      }
    }
  };
  const conversations = new SqlConversationStore(db, { now });
  const worker = new Worker(
    queue,
    gatewayHandlers({
      jobs,
      ledger,
      queue,
      now,
      checks,
      // Both syncs run even when one fails; the periodic wrapper logs the failure and runs again.
      siteSync: async () => {
        if (!siteClient) return;
        // The owner's decisions after the grants: a grant held for review this tick is in this tick's snapshot.
        const grants = siteGrants.syncOnce();
        const decisions = grants.catch(() => undefined).then(() => ownerDecisions.syncOnce());
        // The ledger lines after the grants: a grant issued this tick is in this tick's push.
        const lines = grants.catch(() => undefined).then(() => ledgerLines.syncOnce());
        const results = await Promise.allSettled([grants, revocationSync.syncOnce(), decisions, lines]);
        const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
        if (failed.length) throw failed.length === 1 ? failed[0] : new AggregateError(failed, "site sync failed");
      },
      moderationPurge: async () => {
        await moderation.purge();
        await revocationSync.purge();
      },
      uploadsSweep: async () => uploads?.sweep(),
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
    moderation,
    uploads,
    falAny: config.ownerLocal ? (opts.falAny ?? null) : null,
    checks,
    siteGrants,
    revocationSync,
    revocations,
    ownerDecisions,
    ledgerLines,
    alerts,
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
