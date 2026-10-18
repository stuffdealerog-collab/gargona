/**
 * HTTP API of the gateway (Hono, like site/server). Used by the cloud head of the app (E6.2) and the
 * owner's admin tools. Errors are `{ error: code, ...details }`.
 *
 *   GET  /health                      registry, mode, snapshot age and warnings (no auth)
 *   GET  /v1/models                   catalogue: price before launch + availability for this request
 *   GET  /v1/models/:id               one model, same
 *   GET  /v1/balance                  credits by bucket, held
 *   POST /v1/jobs                     { model, params, allowSubstitute?: "<substitute model id>" }   Idempotency-Key required
 *                                     (allowSubstitute names the substitute the client was shown in
 *                                     `substitutes` of a no_route answer, with its price and text (д))
 *   GET  /v1/jobs/:id                 polls the provider (at most every GATEWAY_POLL_MIN_INTERVAL_MS) unless ?refresh=0
 *   POST /v1/jobs/:id/cancel
 *   POST /v1/jobs/:id/defect          { code, evidence }   judge or admin (E1.3 server-side auto-refund)
 *   GET  /v1/route/:provider          route_ok for this request: reason and its category («Почему?»)
 *   POST /admin/grants                bonus credits (beta keys) and other buckets   Idempotency-Key required
 *   PUT  /admin/users/:id             declared country / region / KYB, only the fields sent (placeholder until the site syncs profiles)
 *   GET  /admin/audit | /admin/spend | /admin/costs | /admin/registry | /admin/blocked ;  POST /admin/expire
 *
 * Auth is a placeholder: bearer tokens from GATEWAY_TOKENS. The production gateway verifies the
 * licence JWT issued by the site (Ed25519) and reads the account's declared country from it.
 *
 * The IP location comes only from X-Gargona-Geo-* set by our Caddy (GATEWAY_TRUST_GEO_HEADERS=1);
 * Caddy must strip those headers from client requests and the gateway must not be reachable around
 * Caddy (README «Geo headers»).
 */
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Principal, Role } from "../config.ts";
import type { Gateway } from "../gateway.ts";
import { JobError, type Job } from "../jobs/service.ts";
import { BUCKETS, DAY_MS, LedgerError, type Bucket } from "../ledger/ledger.ts";
import { microsToUsd, utcDay } from "../providers/limits.ts";
import { isClosedRequest, routeOk, snapshotFor, type RouteRequest } from "../registry/route.ts";
import { registryTable } from "../registry/table.ts";
import type { LogicalModel } from "../registry/types.ts";
import { int } from "../storage/db.ts";
import { requestLocation } from "./geo.ts";

export type AppEnv = { Variables: { principal: Principal } };
type Ctx = Context<AppEnv>;

const JOB_STATUS: Record<string, 400 | 402 | 403 | 404 | 409 | 422 | 429> = {
  invalid_params: 400,
  unknown_model: 404,
  region_closed: 403,
  no_route: 409,
  insufficient_credits: 402,
  idempotency_conflict: 409,
  not_found: 404,
  invalid_state: 409,
  defect_not_auto_refundable: 422,
  moderation_cooldown: 429,
};
const LEDGER_STATUS: Record<string, 400 | 402 | 404 | 409> = {
  insufficient_credits: 402,
  idempotency_conflict: 409,
  invalid_state: 409,
  not_found: 404,
  invalid_amount: 400,
  invalid_grant: 400,
  invalid_request: 400,
};

class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 428;
  readonly code: string;
  constructor(status: 400 | 401 | 403 | 404 | 428, code: string, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function jsonBody(c: Ctx): Promise<Record<string, unknown>> {
  const body = (await c.req.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "bad_request", "JSON object body expected");
  return body as Record<string, unknown>;
}

function idempotencyKey(c: Ctx): string {
  const k = c.req.header("idempotency-key")?.trim();
  if (!k) throw new HttpError(428, "idempotency_key_required", "Idempotency-Key header is required");
  if (k.length > 200) throw new HttpError(400, "bad_request", "Idempotency-Key is longer than 200 characters");
  return k;
}

/** What the user sees of a job: no provider job id, no internal costs. */
function jobView(j: Job, admin = false) {
  const base = {
    id: j.id,
    model: j.model,
    servedModel: j.servedModel,
    status: j.status,
    priceCredits: j.priceCredits,
    output: j.output,
    error: j.error,
    refundReason: j.refundReason,
    passport: j.passport,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
  return admin
    ? { ...base, userId: j.userId, provider: j.provider, providerJobId: j.providerJobId, reservationId: j.reservationId, estCostUsd: j.estCostMicros === null ? null : microsToUsd(j.estCostMicros), costUsd: j.costMicros === null ? null : microsToUsd(j.costMicros) }
    : base;
}

export function createApp(gw: Gateway): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db } = gw;

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
    if (err instanceof JobError) return c.json({ error: err.code, message: err.message, ...err.details }, JOB_STATUS[err.code] ?? 400);
    if (err instanceof LedgerError) return c.json({ error: err.code, message: err.message, ...err.details }, LEDGER_STATUS[err.code] ?? 400);
    console.error("[gateway] unhandled", err);
    return c.json({ error: "internal" }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.use("*", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "payload_too_large" }, 413) }));

  /** Users whose row exists: the account row is written once per process, not on every request. */
  const knownUsers = new Set<string>();
  const auth = async (c: Ctx, next: Next) => {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
    const p = m ? gw.config.tokens.get(m[1]) : undefined;
    if (!p) throw new HttpError(401, "unauthorized");
    c.set("principal", p);
    if (p.role === "user" && !knownUsers.has(p.id)) {
      const now = gw.now();
      await db.run(
        "INSERT INTO users (id, declared_country, declared_region, kyb_restricted, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT (id) DO NOTHING",
        [p.id, p.declared?.country ?? null, p.declared?.region ?? null, now, now],
      );
      knownUsers.add(p.id);
    }
    await next();
  };
  const role =
    (...roles: Role[]) =>
    async (c: Ctx, next: Next) => {
      if (!roles.includes(c.get("principal").role)) throw new HttpError(403, "forbidden");
      await next();
    };

  /** Declared country and KYB from the account, IP location from the trusted proxy header. */
  const locate = async (c: Ctx): Promise<RouteRequest> => {
    const p = c.get("principal");
    const u = await db.get<{ declared_country: string | null; declared_region: string | null; kyb_restricted: unknown }>(
      "SELECT declared_country, declared_region, kyb_restricted FROM users WHERE id = ?",
      [p.id],
    );
    return {
      declared: u?.declared_country ? { country: u.declared_country, region: u.declared_region } : p.declared,
      ip: requestLocation(c.req, gw.config),
      kybRestricted: int(u?.kyb_restricted) === 1,
      at: gw.now(),
    };
  };

  const modelView = (m: LogicalModel, loc: RouteRequest) => {
    const plan = gw.jobs.plan(m, loc, true);
    return {
      ...gw.jobs.quote(m),
      available: plan.served?.id === m.id,
      substitute: plan.served && plan.served.id !== m.id ? { model: plan.served.id, credits: plan.served.credits } : null,
      reasons: plan.served?.id === m.id ? [] : plan.decisions.filter((d) => d.model === m.id).map((d) => ({ provider: d.provider, reason: d.reason, basis: d.route.basis })),
    };
  };

  /**
   * Snapshots have no expiry date of their own; the weekly check (23 §3.13) is not automated yet, so
   * /health says how old the current snapshot of each provider is and warns past the limit.
   */
  app.get("/health", (c) => {
    const now = gw.now();
    const checks = [...gw.registry.snapshots.values()].map((s) => s.checkedAt).sort();
    const current = [...gw.registry.providers.values()].flatMap((p) => {
      const s = snapshotFor(gw.registry, p.id, now);
      return s ? [{ provider: p.id, snapshot: s.id, verification: s.verification, ageDays: Math.floor((now - s.checkedAtMs) / DAY_MS) }] : [];
    });
    const stale = current.filter((s) => s.ageDays > gw.config.snapshotMaxAgeDays);
    const reconstructed = current.filter((s) => s.verification === "reconstructed").map((s) => s.provider);
    const warnings = [
      ...stale.map((s) => `snapshot ${s.snapshot} is ${s.ageDays} days old (limit ${gw.config.snapshotMaxAgeDays}): check the provider's list`),
      ...(gw.registry.allowReconstructed && reconstructed.length ? [`GATEWAY_ALLOW_RECONSTRUCTED=1: reconstructed lists route as written (${reconstructed.join(", ")})`] : []),
    ];
    return c.json({
      ok: true,
      service: "gargona-gateway",
      providers: gw.config.providersMode,
      registry: {
        providers: gw.registry.providers.size,
        snapshots: gw.registry.snapshots.size,
        oldestCheck: checks[0] ?? null,
        newestCheck: checks.at(-1) ?? null,
        oldestCurrentAgeDays: current.length ? Math.max(...current.map((s) => s.ageDays)) : null,
        maxAgeDays: gw.config.snapshotMaxAgeDays,
        stale: stale.map((s) => s.provider),
        reconstructed,
        allowReconstructed: gw.registry.allowReconstructed,
      },
      warnings,
    });
  });

  app.use("/v1/*", auth);
  app.use("/admin/*", auth, role("admin"));

  // ----- catalogue and balance -----------------------------------------------------------------

  app.get("/v1/models", async (c) => {
    const loc = await locate(c);
    const closed = isClosedRequest(gw.registry, loc).closed;
    const models = [...gw.registry.models.values()].filter((m) => m.enabled).map((m) => modelView(m, loc));
    return c.json({ closed, creditUsd: gw.registry.creditUsd, models });
  });

  app.get("/v1/models/:id", async (c) => {
    const m = gw.registry.models.get(c.req.param("id"));
    if (!m || !m.enabled) throw new JobError("unknown_model", `unknown model ${c.req.param("id")}`);
    return c.json(modelView(m, await locate(c)));
  });

  app.get("/v1/balance", async (c) => c.json(await gw.ledger.balance(c.get("principal").id)));

  app.get("/v1/route/:provider", async (c) => {
    const d = routeOk(gw.registry, c.req.param("provider"), await locate(c));
    return c.json({ provider: d.provider, ok: d.ok, reason: d.reason, basis: d.basis, snapshot: d.snapshotId, checkedAt: d.checkedAt });
  });

  // ----- jobs -------------------------------------------------------------------------------

  app.post("/v1/jobs", role("user"), async (c) => {
    const key = idempotencyKey(c);
    const body = await jsonBody(c);
    if (typeof body.model !== "string") throw new HttpError(400, "bad_request", "model is required");
    const sub = body.allowSubstitute;
    if (sub !== undefined && sub !== null && sub !== false && typeof sub !== "string") {
      throw new HttpError(400, "bad_request", "allowSubstitute is the id of the substitute model you were offered (see `substitutes` of a no_route answer)");
    }
    const job = await gw.jobs.create({
      userId: c.get("principal").id,
      model: body.model,
      params: body.params,
      location: await locate(c),
      idempotencyKey: key,
      allowSubstitute: typeof sub === "string" ? sub : null,
    });
    const status = job.status === "submitted" ? 201 : job.status === "failed" && (job.error === "no_provider" || job.error === "daily_limit") ? 503 : 200;
    return c.json(jobView(job), status);
  });

  const ownJob = async (c: Ctx): Promise<Job> => {
    const job = await gw.jobs.get(c.req.param("id") ?? "");
    const p = c.get("principal");
    if (!job || (p.role === "user" && job.userId !== p.id)) throw new JobError("not_found", "job not found");
    return job;
  };

  app.get("/v1/jobs/:id", async (c) => {
    const job = await ownJob(c);
    const fresh = c.req.query("refresh") === "0" ? job : await gw.jobs.refresh(job.id, { minIntervalMs: gw.config.pollMinIntervalMs });
    return c.json(jobView(fresh, c.get("principal").role === "admin"));
  });

  app.post("/v1/jobs/:id/cancel", role("user", "admin"), async (c) => {
    const job = await ownJob(c);
    return c.json(jobView(await gw.jobs.cancel(job.id)));
  });

  app.post("/v1/jobs/:id/defect", role("judge", "admin"), async (c) => {
    const job = await ownJob(c);
    const body = await jsonBody(c);
    if (typeof body.code !== "string") throw new HttpError(400, "bad_request", "code is required");
    const evidence = body.evidence && typeof body.evidence === "object" ? (body.evidence as Record<string, unknown>) : {};
    return c.json(jobView(await gw.jobs.reportDefect(job.id, body.code, evidence), true));
  });

  // ----- admin (the owner) ---------------------------------------------------------------------

  app.post("/admin/grants", async (c) => {
    const key = idempotencyKey(c);
    const body = await jsonBody(c);
    const bucket = (body.bucket ?? "bonus") as Bucket;
    if (!BUCKETS.includes(bucket)) throw new HttpError(400, "bad_request", `bucket must be one of ${BUCKETS.join(", ")}`);
    if (typeof body.userId !== "string" || !body.userId) throw new HttpError(400, "bad_request", "userId is required");
    const days = typeof body.expiresInDays === "number" ? body.expiresInDays : bucket === "bonus" ? 90 : null;
    const expiresAt = bucket === "pack" ? null : typeof body.expiresAt === "number" ? body.expiresAt : days !== null ? gw.now() + days * DAY_MS : null;
    const result = await gw.ledger.grant({
      userId: body.userId,
      bucket,
      amount: body.amount as number,
      expiresAt,
      source: typeof body.source === "string" && body.source ? body.source : `admin:${c.get("principal").id}`,
      idempotencyKey: key,
    });
    return c.json(result, 201);
  });

  /**
   * Only the fields sent change (correcting a country never clears the KYB flag): `kybRestricted`
   * changes only with an explicit true/false; a new country drops a region of the old one unless a
   * region is sent; null clears a field.
   */
  app.put("/admin/users/:id", async (c) => {
    const id = c.req.param("id");
    const body = await jsonBody(c);
    const cur = await db.get<{ declared_country: string | null; declared_region: string | null; kyb_restricted: unknown }>(
      "SELECT declared_country, declared_region, kyb_restricted FROM users WHERE id = ?",
      [id],
    );
    let country = cur?.declared_country ?? null;
    let region = cur?.declared_region ?? null;
    let kyb = int(cur?.kyb_restricted) === 1;
    if ("declaredCountry" in body) {
      const v = body.declaredCountry;
      if (v === null) country = null;
      else if (typeof v === "string" && /^[A-Z]{2}$/.test(v.toUpperCase())) {
        if (v.toUpperCase() !== country) region = null;
        country = v.toUpperCase();
      } else throw new HttpError(400, "bad_request", "declaredCountry must be ISO 3166-1 alpha-2 or null");
    }
    if (country === null) region = null;
    if ("declaredRegion" in body) {
      const v = body.declaredRegion;
      if (v === null) region = null;
      else if (typeof v === "string" && /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(v.toUpperCase())) region = v.toUpperCase();
      else throw new HttpError(400, "bad_request", "declaredRegion must be ISO 3166-2 or null");
      if (region && (!country || !region.startsWith(`${country}-`))) throw new HttpError(400, "bad_request", "declaredRegion must belong to declaredCountry");
    }
    if ("kybRestricted" in body) {
      if (typeof body.kybRestricted !== "boolean") throw new HttpError(400, "bad_request", "kybRestricted must be true or false");
      kyb = body.kybRestricted;
    }
    const now = gw.now();
    await db.run(
      `INSERT INTO users (id, declared_country, declared_region, kyb_restricted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET declared_country = excluded.declared_country, declared_region = excluded.declared_region,
         kyb_restricted = excluded.kyb_restricted, updated_at = excluded.updated_at`,
      [id, country, region, kyb ? 1 : 0, now, now],
    );
    return c.json({ id, declaredCountry: country, declaredRegion: region, kybRestricted: kyb });
  });

  app.get("/admin/audit", async (c) => {
    const report = await gw.ledger.audit();
    return c.json(report, report.ok ? 200 : 500);
  });

  app.post("/admin/expire", async (c) => c.json(await gw.ledger.expireDue()));

  app.get("/admin/spend", async (c) => {
    const rows = await gw.limits.usage(db, c.req.query("day") ?? utcDay(gw.now()));
    return c.json(
      rows.map((r) => ({
        provider: r.provider,
        day: r.day,
        reservedUsd: microsToUsd(r.reservedMicros),
        spentUsd: microsToUsd(r.spentMicros),
        limitUsd: r.limitMicros === null ? null : microsToUsd(r.limitMicros),
      })),
    );
  });

  const sinceParam = (c: Ctx): number => {
    const since = Number(c.req.query("since") ?? 0);
    if (!Number.isFinite(since) || since < 0) throw new HttpError(400, "bad_request", "since must be a timestamp in ms");
    return since;
  };

  app.get("/admin/costs", async (c) => c.json(await gw.jobs.costSummary(sinceParam(c))));

  /** Moderation blocks for manual review (MODERATION_BLOCK in jobs/service.ts). */
  app.get("/admin/blocked", async (c) => c.json(await gw.jobs.blockedJobs(sinceParam(c))));

  app.get("/admin/registry", (c) =>
    c.json({
      rows: registryTable(gw.registry, gw.now()),
      anthropic: snapshotFor(gw.registry, "anthropic", gw.now())?.confirmedFacts ?? [],
    }),
  );

  return app;
}
