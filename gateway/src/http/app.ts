/**
 * HTTP API of the gateway (Hono, like site/server). Used by the cloud head of the app (E6.2) and the
 * owner's admin tools. Errors are `{ error: code, ...details }`.
 *
 *   GET  /health                      registry, mode, snapshot age and warnings (no auth)
 *   GET  /v1/models                   catalogue: price before launch + availability for this request
 *   GET  /v1/models/:id               one model, same
 *   GET  /v1/balance                  credits by bucket, held
 *   GET  /v1/ledger?limit=N&before=   users: { lines, next } the caller's own credit history, newest first (ledger/lines.ts,
 *                                     the lines of contract §4: credits, bucket, job, model, wholesale / our USD)
 *   POST /v1/jobs                     { model, params, allowSubstitute?: "<substitute model id>", maxCredits?: n }   Idempotency-Key required
 *                                     (maxCredits: the price the client showed; a dearer route → 409 price_changed, nothing reserved)
 *                                     (allowSubstitute names the substitute the client was shown in
 *                                     `substitutes` of a no_route answer — or `substitute` of the catalogue —
 *                                     with its price and text (д)); the job then has `substituteOf`
 *   GET  /v1/jobs/:id                 polls the provider (at most every GATEWAY_POLL_MIN_INTERVAL_MS) unless ?refresh=0
 *   POST /v1/jobs/:id/cancel          polls first (a finished job is settled, not canceled; at most every
 *                                     GATEWAY_POLL_MIN_INTERVAL_MS); then the provider's cancel within
 *                                     GATEWAY_CANCELS_PER_DAY, sent at most once per job every 30 s; unconfirmed →
 *                                     still submitted, `cancelRequested: true`; 409 not_cancelable, 429 cancel_limit
 *   POST /v1/jobs/:id/defect          { code, evidence }   judge or admin (E1.3 server-side auto-refund)
 *   GET  /v1/checks/blind?limit=N     judge or admin: { jobs: [{ jobId, since }] } the checks waiting for the blind judge, oldest first
 *   GET  /v1/jobs/:id/check           judge or admin: the blind judge's Messages API body of a check that waits for it,
 *                                     with `since` (ms: when the check began to wait, as in /v1/checks/blind)
 *   POST /v1/jobs/:id/check/blind     { answer } | { flagged: ["A", …] } | { unavailable: true }   judge or admin:
 *                                     the blind judge's answer (E1.3, 17 §8.1 p. 1; stream 4's worker protocol, step 3)
 *   GET  /v1/route/:provider          route_ok for this request: reason and its category («Почему?»)
 *   POST /v1/uploads                  users: the raw file (Content-Type image/png|jpeg|webp, audio/mpeg|wav, video/mp4|webm;
 *                                     X-Content-Sha256) → { uploadId, mime, bytes, expiresAt } (201; 200: the same file again);
 *                                     400 invalid_upload { reason }, 422 content_refused, 503 uploads_unavailable (contract A4)
 *   GET  /v1/uploads/:id              users: their own upload (anyone else's is 404)
 *   GET  /v1/uploads/:id/:sig         no bearer: the provider's HMAC-signed link (≤ 1 h) to an upload a job uses; 403 when
 *                                     tampered or expired
 *   GET  /v1/jobs/:id/output/:n       only with an output server (the owner-local gateway): the n-th delivered file,
 *                                     streamed from this origin; job views then carry this URL (http/outputs.ts)
 *   GET  /v1/owner/fal/models?q&category&status&cursor&limit≤50     owner-local only (404 elsewhere, before auth; contract A5,
 *   GET  /v1/owner/fal/schema?endpointId=                           owner/fal-any.ts): fal's catalogue, an endpoint's inputs and
 *   POST /v1/owner/fal/estimate { endpointId, input }               output kind, fal's estimate → credits ×1 (404 fal_not_found,
 *                                     400 fal_refused, 429 fal_rate_limited, 503 fal_not_configured without FAL_KEY, 502 fal_unavailable).
 *                                     POST /v1/jobs takes model "fal.any" with params { falEndpoint, falInput } there: nothing is
 *                                     started on 503 fal_not_configured (no FAL_KEY, or fal refused it), 404 fal_not_found (fal does
 *                                     not list the endpoint; field falEndpoint), 422 fal_unpriced, 503 fal_unavailable, 400
 *                                     invalid_params (field falInput.<name>); on the normal gateway it is 404 unknown_model
 *   POST /admin/grants                bonus credits (beta keys) and other buckets   Idempotency-Key required
 *   PUT  /admin/users/:id             declared country / region / KYB, only the fields sent (placeholder until the site syncs profiles)
 *   GET  /admin/audit | /admin/spend | /admin/costs | /admin/registry | /admin/blocked | /admin/queue | /admin/brain ;  POST /admin/expire
 *   GET  /admin/checks ; POST /admin/checks/:id/label ; GET /admin/checks/cases   the server-side check: counts, measured
 *                                     precision of auto-refunds, the refund cases for stream 4's accuracy report
 *   GET  /admin/moderation/events[/:id] ; POST /admin/moderation/events/:id/review ; GET /admin/moderation/holds ;
 *   POST|DELETE /admin/users/:id/hold                    E22.6: cases, the CSAM report flow, account holds
 *   GET  /admin/site-grants ; POST /admin/site-grants/:id/approve|reject ; GET|POST /admin/site-sync   E8.3 sync with the site
 *   GET  /admin/owner-decisions       the owner's passkey decisions pulled from the site (site/decisions.ts), applied or rejected
 *
 * GATEWAY_OWNER_DECISIONS=site (24 §4.10): releasing a hold (DELETE /admin/users/:id/hold), approving a grant
 * held over a cap, a review that closes a CSAM case or the case an account is held by, calls it a false
 * positive, releases its hold or drops its evidence, and POST /admin/grants answer the static admin token
 * 403 passkey_required — the owner decides on the site with a passkey and the gateway applies the signed
 * decision. Read-only admin routes stay; cases the site never sees (deny, external, provider_block) stay
 * the token's. The default mode is site wherever the site sync and the licence keys are configured.
 *   /v1/brain/*                       the cloud task endpoint (brain/routes.ts, contract v1 of cloud/brain)
 *
 * Auth: a licence JWT issued by the site (Ed25519, auth/licence.ts) → a user whose id is the site's
 * user id (its declared country comes from the token once the site adds it, else from the account
 * row); or a static bearer token from GATEWAY_TOKENS (the owner's admin, the judge, dev, testers
 * before their licences). A licence token that fails verification, or that the site revoked (its device
 * or its user, for tokens issued up to an instant: site/revocations.ts), is 401 with the reason.
 * An account on moderation hold gets 403 account_on_hold for new jobs and brain tasks, and for the relay
 * replies of a brain task it was running (the task is stopped).
 *
 * The IP location comes only from X-Gargona-Geo-* set by our Caddy (GATEWAY_TRUST_GEO_HEADERS=1);
 * Caddy must strip those headers from client requests and the gateway must not be reachable around
 * Caddy (README «Geo headers»).
 */
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { LicenceError, looksLikeJwt, verifyLicence } from "../auth/licence.ts";
import { BrainGateError } from "../brain/journal.ts";
import { BrainUnavailable, registerBrainRoutes } from "../brain/routes.ts";
import { CheckError, HUMAN } from "../check/service.ts";
import { ModerationError, REVIEW_STATUSES } from "../moderation/service.ts";
import { DECISIONS_SYNC, PENDING_CASE_CATEGORIES } from "../site/decisions.ts";
import { SiteGrantError } from "../site/grants.ts";
import { REVOCATIONS_STALE_MS } from "../site/revocations.ts";
import { readSyncState } from "../site/state.ts";
import { isContractError } from "../brain/types.ts";
import { parseLocation, type Principal, type Role } from "../config.ts";
import type { Gateway } from "../gateway.ts";
import { JobError, substitutionText, type Job } from "../jobs/service.ts";
import { BUCKETS, DAY_MS, LedgerError, type Bucket } from "../ledger/ledger.ts";
import { LedgerCursorError, userLedgerLines } from "../ledger/lines.ts";
import { LEDGER_LINES_SYNC } from "../site/ledger-lines.ts";
import { microsToUsd, utcDay } from "../providers/limits.ts";
import { isClosedRequest, routeOk, snapshotFor, type RouteRequest } from "../registry/route.ts";
import { modelSpec } from "../registry/price.ts";
import { registryTable } from "../registry/table.ts";
import type { LogicalModel } from "../registry/types.ts";
import { int } from "../storage/db.ts";
import { requestLocation } from "./geo.ts";
import { UploadError } from "../uploads/service.ts";
import { FalPlatformError } from "../providers/fal-platform.ts";
import { OutputUnavailable, ownOutputPath, type OutputServer } from "./outputs.ts";

export type AppEnv = { Variables: { principal: Principal } };
type Ctx = Context<AppEnv>;

const JOB_STATUS: Record<string, 400 | 402 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 503> = {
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
  cancel_limit: 429,
  not_cancelable: 409,
  price_changed: 409,
  upload_not_found: 404,
  upload_expired: 410,
  input_too_large_local: 413,
  fal_unavailable: 503,
  fal_unpriced: 422,
  fal_not_configured: 503,
  fal_not_found: 404,
};

/** fal's Platform APIs on the owner's gateway (contract A5): their refusals as our answers. */
const FAL_PLATFORM: Record<string, { status: 400 | 404 | 429 | 502 | 503; error: string }> = {
  not_found: { status: 404, error: "fal_not_found" },
  invalid: { status: 400, error: "fal_refused" },
  rate_limited: { status: 429, error: "fal_rate_limited" },
  not_configured: { status: 503, error: "fal_not_configured" },
  unavailable: { status: 502, error: "fal_unavailable" },
  bad_response: { status: 502, error: "fal_unavailable" },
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
  readonly status: 400 | 401 | 403 | 404 | 409 | 428;
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 428, code: string, message = code, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const DEFAULT_BODY_LIMIT = 64 * 1024;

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
    /** E6.5: the requested model this job's served model replaces for the region (the passport has text (д)). */
    substituteOf: j.servedModel && j.servedModel !== j.model ? j.model : null,
    status: j.status,
    priceCredits: j.priceCredits,
    output: j.output,
    error: j.error,
    refundReason: j.refundReason,
    passport: j.passport,
    /** A cancel is on its way to the provider: the job settles (and is charged only if delivered) on a later poll. */
    cancelRequested: j.status === "submitted" && j.cancelRequestedAt !== null,
    attempt: j.attempt,
    regenerationOf: j.regenerationOf,
    regeneratedAs: j.regeneratedAs,
    /**
     * The server-side check of the delivered file (E1.3): while `pending` / `running` the clip waits
     * outside the project; `intoProject: false` keeps it out (refunded, regenerated, kept out, blind check).
     */
    check: j.check
      ? {
          status: j.check.status,
          intoProject: j.check.result?.intoProject ?? (j.check.status === "accepted" || j.check.status === "unchecked"),
          reason: j.check.result?.reason ?? null,
          codes: j.check.result?.codes ?? [],
          regeneratedAs: j.regeneratedAs,
        }
      : null,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
  return admin
    ? { ...base, userId: j.userId, provider: j.provider, providerJobId: j.providerJobId, reservationId: j.reservationId, estCostUsd: j.estCostMicros === null ? null : microsToUsd(j.estCostMicros), costUsd: j.costMicros === null ? null : microsToUsd(j.costMicros) }
    : base;
}

export interface AppOptions {
  /** Serve delivered files from this origin (the owner-local gateway); absent → the provider's URL. */
  outputs?: OutputServer;
}

export function createApp(gw: Gateway, opts: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db } = gw;
  /** A job as its caller sees it; with an output server the file's URL is this gateway's own. */
  const view = (c: Ctx, j: Job, admin = false) => {
    const v = jobView(j, admin);
    if (!opts.outputs || !v.output) return v;
    return { ...v, output: { ...v.output, url: new URL(ownOutputPath(j.id), c.req.url).toString() } };
  };

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message, ...err.details }, err.status);
    if (err instanceof JobError) return c.json({ error: err.code, message: err.message, ...err.details }, JOB_STATUS[err.code] ?? 400);
    if (err instanceof LedgerError) return c.json({ error: err.code, message: err.message, ...err.details }, LEDGER_STATUS[err.code] ?? 400);
    if (err instanceof BrainGateError) return c.json({ error: err.code, message: err.message, ...err.details }, err.status);
    if (err instanceof BrainUnavailable) return c.json({ error: "brain_unavailable", message: err.message }, 503);
    if (err instanceof ModerationError) return c.json({ error: err.code, message: err.message, ...err.details }, err.status);
    if (err instanceof CheckError) return c.json({ error: err.code, message: err.message }, err.code === "not_found" ? 404 : err.code === "invalid_state" ? 409 : 503);
    if (err instanceof OutputUnavailable) return c.json({ error: "output_unavailable", message: err.message }, 502);
    if (err instanceof UploadError) return c.json({ error: err.code, message: err.message, ...err.details }, err.status);
    if (err instanceof FalPlatformError) {
      const m = FAL_PLATFORM[err.code] ?? FAL_PLATFORM.unavailable;
      return c.json({ error: m.error, message: err.message }, m.status);
    }
    if (err instanceof SiteGrantError) return c.json({ error: err.code, message: err.message }, err.code === "not_found" ? 404 : 409);
    if (isContractError(err)) return c.json(err.toJSON(), err.status as 400 | 404 | 409);
    console.error("[gateway] unhandled", err);
    return c.json({ error: "internal" }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  // Bodies: 64 KB everywhere except the brain task (the contract's 256 KB), relay replies (16 MB: frames) and
  // uploads (their own caps per type, enforced while the file streams in: uploads/service.ts).
  const tooLarge = (c: Context) => c.json({ error: "payload_too_large" }, 413);
  const limits = gw.brain?.limits;
  const smallBody = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT, onError: tooLarge });
  const taskBody = bodyLimit({ maxSize: limits?.maxRequestBytes ?? DEFAULT_BODY_LIMIT, onError: tooLarge });
  const relayBody = bodyLimit({ maxSize: limits?.maxRelayReplyBytes ?? DEFAULT_BODY_LIMIT, onError: tooLarge });
  app.use("*", async (c, next) => {
    const p = c.req.path;
    if (p === "/v1/brain/tasks") return taskBody(c, next);
    if (/^\/v1\/brain\/tasks\/[^/]+\/relay$/.test(p)) return relayBody(c, next);
    if (p === "/v1/uploads" && c.req.method === "POST") return next();
    return smallBody(c, next);
  });

  /**
   * A licence token → the site's user (verified on every request; ≤ 7 days old, Ed25519 is cheap),
   * then the site's revocation list (reloaded from the database every 15 s).
   */
  const licencePrincipal = async (token: string): Promise<Principal> => {
    const lic = gw.config.licence;
    if (!lic) throw new HttpError(401, "unauthorized", "licence tokens are not accepted by this gateway yet");
    let claims;
    try {
      claims = verifyLicence(token, lic, gw.now());
    } catch (e) {
      if (e instanceof LicenceError) throw new HttpError(401, "unauthorized", "licence token refused", { reason: e.code });
      throw e;
    }
    await gw.revocations.maybeRefresh();
    const revoked = gw.revocations.revoked({ sub: claims.sub, jti: claims.jti, deviceId: claims.device_id, iat: claims.iat, iatMs: claims.iatMs });
    if (revoked) throw new HttpError(401, "unauthorized", "licence token revoked", { reason: "revoked", by: revoked });
    return {
      role: "user",
      id: claims.sub,
      declared: claims.country ? parseLocation(claims.region ? `${claims.country}/${claims.region}` : claims.country) : null,
      licence: { deviceId: claims.device_id, plan: claims.plan, tier: claims.tier, jti: claims.jti, exp: claims.exp, iat: claims.iat, regionProfile: claims.regionProfile },
    };
  };

  /** Users whose row exists: the account row is written once per process, not on every request. */
  const knownUsers = new Set<string>();
  const auth = async (c: Ctx, next: Next) => {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
    const token = m?.[1];
    const p = token ? (gw.config.tokens.get(token) ?? (looksLikeJwt(token) ? await licencePrincipal(token) : undefined)) : undefined;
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
  /**
   * Decisions that release an account, money or evidence (24 §4.10): with GATEWAY_OWNER_DECISIONS=site the
   * owner makes them on the site with a passkey (site/decisions.ts); the static admin token is refused.
   */
  const passkeyRequired = (what: string) =>
    new HttpError(403, "passkey_required", `${what} is the owner's decision on the site with a passkey (GATEWAY_OWNER_DECISIONS=site)`);
  const passkeyOnly = (what: string) => async (_c: Ctx, next: Next) => {
    if (gw.config.ownerDecisions === "site") throw passkeyRequired(what);
    await next();
  };

  /** Declared country and KYB from the account, IP location from the trusted proxy header. */
  const locate = async (c: Ctx): Promise<RouteRequest> => {
    const p = c.get("principal");
    const u = await db.get<{ declared_country: string | null; declared_region: string | null; kyb_restricted: unknown }>(
      "SELECT declared_country, declared_region, kyb_restricted FROM users WHERE id = ?",
      [p.id],
    );
    // A licence token that carries the declared country is the site's word (the source of truth); the
    // account row (admin placeholder) fills in until the site adds the claim.
    const fromToken = p.licence && p.declared ? p.declared : null;
    return {
      declared: fromToken ?? (u?.declared_country ? { country: u.declared_country, region: u.declared_region } : p.declared),
      ip: requestLocation(c.req, gw.config),
      kybRestricted: int(u?.kyb_restricted) === 1,
      at: gw.now(),
    };
  };

  /**
   * One model of the catalogue: the price line at the default inputs, then contract A1 — kind, family,
   * variant, pricing (with the wholesale price per unit), the inputs a Spira node shows, the flags.
   */
  const modelView = (m: LogicalModel, loc: RouteRequest) => {
    const plan = gw.jobs.plan(m, loc, true);
    const credits = plan.servedCredits ?? 0;
    return {
      ...gw.jobs.quote(m),
      ...modelSpec(m),
      available: plan.served?.id === m.id,
      // Shown before launch with its price and text (д) of 23 §2.5; POST /v1/jobs names it in allowSubstitute.
      substitute: plan.served && plan.served.id !== m.id ? { model: plan.served.id, credits, note: substitutionText(m, plan.served, credits) } : null,
      reasons: plan.served?.id === m.id ? [] : plan.decisions.filter((d) => d.model === m.id).map((d) => ({ provider: d.provider, reason: d.reason, basis: d.route.basis })),
    };
  };
  const listed = (m: LogicalModel) => m.enabled && gw.jobs.visible(m);

  /**
   * Snapshots have no expiry date of their own; the weekly check (23 §3.13) is not automated yet, so
   * /health says how old the current snapshot of each provider is and warns past the limit.
   */
  app.get("/health", async (c) => {
    const now = gw.now();
    const checks = [...gw.registry.snapshots.values()].map((s) => s.checkedAt).sort();
    const current = [...gw.registry.providers.values()].flatMap((p) => {
      const s = snapshotFor(gw.registry, p.id, now);
      return s ? [{ provider: p.id, snapshot: s.id, verification: s.verification, ageDays: Math.floor((now - s.checkedAtMs) / DAY_MS) }] : [];
    });
    const stale = current.filter((s) => s.ageDays > gw.config.snapshotMaxAgeDays);
    const reconstructed = current.filter((s) => s.verification === "reconstructed").map((s) => s.provider);
    const live = gw.config.providersMode === "live";
    const ownGpu = live && gw.adapters.has("runpod") && [...gw.registry.models.values()].some((m) => m.enabled && m.offerings.some((o) => o.provider === "runpod"));
    const grantsSync = gw.siteGrants.enabled ? await readSyncState(db, "grants") : null;
    const revocationsSync = gw.revocationSync.enabled ? await readSyncState(db, "revocations") : null;
    const decisionsSync = gw.ownerDecisions.enabled ? await readSyncState(db, DECISIONS_SYNC) : null;
    const linesSync = gw.ledgerLines.enabled ? await readSyncState(db, LEDGER_LINES_SYNC) : null;
    const warnings = [
      ...stale.map((s) => `snapshot ${s.snapshot} is ${s.ageDays} days old (limit ${gw.config.snapshotMaxAgeDays}): check the provider's list`),
      ...(ownGpu && !gw.moderation.hookId ? ["our GPUs (RunPod) have no provider moderation and no external moderator is configured: only the deny list screens their prompts (E22.6)"] : []),
      ...(live && !gw.checks ? ["GATEWAY_GEN_CHECK=off: delivered clips are not checked by the judge (black, frozen, empty frames are not refunded automatically)"] : []),
      ...(revocationsSync && (revocationsSync.lastOkAt === null || now - revocationsSync.lastOkAt > REVOCATIONS_STALE_MS)
        ? [`licence revocations last synced ${revocationsSync.lastOkAt === null ? "never" : `${Math.round((now - revocationsSync.lastOkAt) / 60_000)} min ago`}: revoked tokens may still pass`]
        : []),
      ...(gw.config.licence && !gw.revocationSync.enabled ? ["licence tokens are accepted but no site sync is configured: revoked tokens pass until they expire"] : []),
      ...(live && gw.config.ownerDecisions === "token" && !gw.config.ownerLocal ? ["owner decisions (hold release, grants over a cap, credits by hand) are made with the static admin token: GATEWAY_OWNER_DECISIONS=site moves them to the owner's passkey on the site"] : []),
      ...(gw.registry.allowReconstructed && reconstructed.length ? [`GATEWAY_ALLOW_RECONSTRUCTED=1: reconstructed lists route as written (${reconstructed.join(", ")})`] : []),
      ...(gw.config.embeddedStore && !gw.config.ownerLocal && (gw.config.providersMode === "live" || gw.config.brain.mode === "live")
        ? [`live money on an embedded store (${gw.db.dialect === "sqlite" ? "node:sqlite" : "PGlite"}, GATEWAY_ALLOW_SQLITE=1): one process only, move to Postgres before users`]
        : []),
    ];
    return c.json({
      ok: true,
      service: "gargona-gateway",
      providers: gw.config.providersMode,
      ...(gw.config.ownerLocal ? { ownerLocal: { dailyUsd: gw.config.ownerLocal.dailyUsd } } : {}),
      store: gw.db.dialect,
      licenceAuth: gw.config.licence !== null,
      brain: gw.brain !== null,
      worker: gw.config.worker,
      moderation: { denyList: gw.moderation.denyListVersion, moderator: gw.moderation.hookId },
      genCheck: gw.checks ? gw.checks.checkerId : "off",
      uploads: gw.uploads ? gw.uploads.delivery : "off",
      inputScreen: { hashList: gw.moderation.inputHashListVersion, moderator: gw.moderation.mediaHookId },
      site: {
        sync: gw.siteGrants.enabled,
        grantsLastOkAt: grantsSync?.lastOkAt ?? null,
        ownerDecisions: gw.config.ownerDecisions,
        ownerDecisionsLastOkAt: decisionsSync?.lastOkAt ?? null,
        ledgerLinesLastOkAt: linesSync?.lastOkAt ?? null,
        revocationsLastOkAt: revocationsSync?.lastOkAt ?? null,
        revocations: gw.revocations.size,
      },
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

  /**
   * A provider fetches a job's upload here (no bearer token: the HMAC signature of the link is the
   * authority, ≤ 1 h). Registered before the auth middleware, which it ends.
   */
  app.get("/v1/uploads/:id/:sig", async (c) => {
    if (!gw.uploads) throw new HttpError(404, "not_found");
    const file = await gw.uploads.open(c.req.param("id"), c.req.param("sig"));
    return new Response(file.body, {
      status: 200,
      headers: { "content-type": file.mime, "content-length": String(file.bytes), "cache-control": "private, no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" },
    });
  });

  // Contract A5: fal's catalogue, schemas and estimates exist on the owner's gateway only (fal ToS 4(b)(2)):
  // elsewhere every /v1/owner/* path is a 404, before the token is even read.
  if (!gw.config.ownerLocal) app.all("/v1/owner/*", (c) => c.json({ error: "not_found" }, 404));

  app.use("/v1/*", auth);
  app.use("/admin/*", auth, role("admin"));

  // ----- catalogue and balance -----------------------------------------------------------------

  app.get("/v1/models", async (c) => {
    const loc = await locate(c);
    const closed = isClosedRequest(gw.registry, loc).closed;
    const models = [...gw.registry.models.values()].filter(listed).map((m) => modelView(m, loc));
    return c.json({ closed, creditUsd: gw.registry.creditUsd, models });
  });

  app.get("/v1/models/:id", async (c) => {
    const m = gw.registry.models.get(c.req.param("id"));
    if (!m || !listed(m)) throw new JobError("unknown_model", `unknown model ${c.req.param("id")}`);
    return c.json(modelView(m, await locate(c)));
  });

  app.get("/v1/balance", async (c) => c.json(await gw.ledger.balance(c.get("principal").id)));

  /** K2: the caller's own credit history (ledger/lines.ts; contract §4 is the same lines for the cabinet). */
  app.get("/v1/ledger", role("user"), async (c) => {
    const limit = Number(c.req.query("limit") ?? 100);
    try {
      return c.json(await userLedgerLines(db, gw.registry, c.get("principal").id, { limit: Number.isFinite(limit) ? limit : 100, before: c.req.query("before") ?? null }));
    } catch (e) {
      if (e instanceof LedgerCursorError) throw new HttpError(400, "bad_request", e.message);
      throw e;
    }
  });

  app.get("/v1/route/:provider", async (c) => {
    const d = routeOk(gw.registry, c.req.param("provider"), await locate(c));
    return c.json({ provider: d.provider, ok: d.ok, reason: d.reason, basis: d.basis, snapshot: d.snapshotId, checkedAt: d.checkedAt });
  });

  // ----- uploads (contract A4) ----------------------------------------------------------------

  app.post("/v1/uploads", role("user"), async (c) => {
    if (!gw.uploads) throw new UploadError("uploads_unavailable", "this gateway takes no uploads (GATEWAY_UPLOAD_DIR, GATEWAY_PUBLIC_URL, GATEWAY_UPLOAD_SIGNING_KEY)");
    // 23 §2.1: no cloud service for a closed territory, storing its files included.
    const closed = isClosedRequest(gw.registry, await locate(c));
    if (closed.closed) throw new JobError("region_closed", "no cloud service for this territory", { by: closed.by });
    const len = c.req.header("content-length");
    const r = await gw.uploads.put({
      userId: c.get("principal").id,
      contentType: c.req.header("content-type"),
      sha256: c.req.header("x-content-sha256"),
      contentLength: len !== undefined && /^[0-9]{1,15}$/.test(len.trim()) ? Number(len.trim()) : null,
      body: c.req.raw.body,
    });
    return c.json(r.upload, r.created ? 201 : 200);
  });

  app.get("/v1/uploads/:id", role("user"), async (c) => {
    const v = gw.uploads ? await gw.uploads.view(c.get("principal").id, c.req.param("id") ?? "") : null;
    if (!v) throw new HttpError(404, "not_found", "no such upload");
    return c.json(v);
  });

  // ----- owner-local: any fal endpoint (contract A5) ---------------------------------------------

  if (gw.config.ownerLocal) {
    const fal = () => {
      if (!gw.falAny) throw new FalPlatformError("not_configured", "fal.any needs FAL_KEY on the owner's gateway");
      return gw.falAny;
    };
    app.get("/v1/owner/fal/models", role("user"), async (c) =>
      c.json(await fal().models({ q: c.req.query("q"), category: c.req.query("category"), status: c.req.query("status"), cursor: c.req.query("cursor"), limit: c.req.query("limit") })),
    );
    app.get("/v1/owner/fal/schema", role("user"), async (c) => c.json(await fal().schema(c.req.query("endpointId") ?? "")));
    app.post("/v1/owner/fal/estimate", role("user"), async (c) => {
      const body = await jsonBody(c);
      return c.json(await fal().estimate(body.endpointId, body.input));
    });
  }

  // ----- jobs -------------------------------------------------------------------------------

  app.post("/v1/jobs", role("user"), async (c) => {
    const key = idempotencyKey(c);
    const body = await jsonBody(c);
    if (typeof body.model !== "string") throw new HttpError(400, "bad_request", "model is required");
    const sub = body.allowSubstitute;
    if (sub !== undefined && sub !== null && sub !== false && typeof sub !== "string") {
      throw new HttpError(400, "bad_request", "allowSubstitute is the id of the substitute model you were offered (see `substitutes` of a no_route answer)");
    }
    const max = body.maxCredits;
    if (max !== undefined && max !== null && !(typeof max === "number" && Number.isFinite(max) && max >= 0)) {
      throw new HttpError(400, "bad_request", "maxCredits is the most the job may cost, in credits (a number ≥ 0)");
    }
    const job = await gw.jobs.create({
      userId: c.get("principal").id,
      model: body.model,
      params: body.params,
      location: await locate(c),
      idempotencyKey: key,
      allowSubstitute: typeof sub === "string" ? sub : null,
      maxCredits: typeof max === "number" ? max : null,
    });
    const status = job.status === "submitted" ? 201 : job.status === "failed" && (job.error === "no_provider" || job.error === "daily_limit") ? 503 : 200;
    return c.json(view(c, job), status);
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
    return c.json(view(c, fresh, c.get("principal").role === "admin"));
  });

  app.post("/v1/jobs/:id/cancel", role("user", "admin"), async (c) => {
    const job = await ownJob(c);
    return c.json(view(c, await gw.jobs.cancel(job.id, { minIntervalMs: gw.config.pollMinIntervalMs })));
  });

  if (opts.outputs) {
    const outputs = opts.outputs;
    app.get("/v1/jobs/:id/output/:n", async (c) => {
      const job = await ownJob(c);
      const raw = c.req.param("n") ?? "";
      const n = /^[0-9]{1,2}$/.test(raw) ? Number(raw) : -1;
      if (n < 0) throw new HttpError(404, "not_found", "no such output");
      if (job.status !== "succeeded" || !job.output) throw new HttpError(409, "invalid_state", "the job has no delivered file");
      const file = await outputs.open(job, n);
      if (!file) throw new HttpError(404, "not_found", "no such output");
      const headers: Record<string, string> = { "content-type": file.mime, "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
      if (file.bytes !== undefined) headers["content-length"] = String(file.bytes);
      return new Response(file.body, { status: 200, headers });
    });
  }

  app.post("/v1/jobs/:id/defect", role("judge", "admin"), async (c) => {
    const job = await ownJob(c);
    const body = await jsonBody(c);
    if (typeof body.code !== "string") throw new HttpError(400, "bad_request", "code is required");
    const evidence = body.evidence && typeof body.evidence === "object" ? (body.evidence as Record<string, unknown>) : {};
    return c.json(view(c, await gw.jobs.reportDefect(job.id, body.code, evidence), true));
  });

  const needChecks = () => {
    if (!gw.checks) throw new CheckError("check_unavailable", "the server-side check is off on this gateway (GATEWAY_GEN_CHECK)");
    return gw.checks;
  };

  /** Checks waiting for the blind judge, oldest first (stream 4's worker polls this; then GET /v1/jobs/:id/check). */
  app.get("/v1/checks/blind", role("judge", "admin"), async (c) => {
    const limit = Number(c.req.query("limit") ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "bad_request", "limit must be an integer 1..200");
    return c.json({ jobs: await needChecks().blindPending(limit) });
  });

  /** What the blind judge's caller sends (the Messages API body, frames inside); never the findings. */
  app.get("/v1/jobs/:id/check", role("judge", "admin"), async (c) => {
    const job = await ownJob(c);
    return c.json(await needChecks().blindView(job.id));
  });

  app.post("/v1/jobs/:id/check/blind", role("judge", "admin"), async (c) => {
    const job = await ownJob(c);
    const body = await jsonBody(c);
    let answer: unknown;
    if (body.unavailable === true) answer = null;
    else if (body.answer !== undefined && body.answer !== null) answer = body.answer;
    else if (Array.isArray(body.flagged) && body.flagged.length <= 64 && body.flagged.every((x) => typeof x === "string" && x.length <= 8)) answer = { defect_frames: body.flagged };
    else throw new HttpError(400, "bad_request", "send { answer } (the judge's response as it came back), { flagged: [labels] } or { unavailable: true }");
    return c.json(view(c, await needChecks().blind(job.id, answer), true));
  });

  // ----- cloud brain (contract v1 of cloud/brain) ------------------------------------------------

  // An account on moderation hold starts no brain task either (E22.6), and a task it already runs is
  // stopped at its next relay (the process that holds it also stops it when the hold is set: gateway.ts).
  app.use("/v1/brain/tasks", async (c, next) => {
    const p = c.get("principal");
    if (c.req.method === "POST" && p?.role === "user") await gw.moderation.assertNotHeld(p.id);
    await next();
  });
  app.use("/v1/brain/tasks/:taskId/relay", async (c, next) => {
    const p = c.get("principal");
    if (c.req.method === "POST" && p?.role === "user") {
      try {
        await gw.moderation.assertNotHeld(p.id);
      } catch (e) {
        if (e instanceof ModerationError) {
          try {
            gw.brain?.service.cancel(c.req.param("taskId"), p.id);
          } catch {
            // not running in this process
          }
        }
        throw e;
      }
    }
    await next();
  });

  registerBrainRoutes(app, {
    module: gw.brain,
    tasks: gw.brainTasks,
    active: gw.brainActive,
    locate,
    // 23 §2.1: no cloud for a closed territory — not even the open-model brain a region refusal may fall back to.
    assertOpen: (loc) => {
      const closed = isClosedRequest(gw.registry, loc);
      if (closed.closed) throw new JobError("region_closed", "no cloud service for this territory", { by: closed.by });
    },
    userId: (c) => (c as Ctx).get("principal").id,
    idempotencyKey: (c) => idempotencyKey(c as Ctx),
    requireUser: (c) => {
      if ((c as Ctx).get("principal").role !== "user") throw new HttpError(403, "forbidden", "cloud-brain tasks are started by users");
    },
  });

  // ----- admin (the owner) ---------------------------------------------------------------------

  // Credits by hand are money: in site mode they come from the site (its grants, contract §2), not from the token.
  app.post("/admin/grants", passkeyOnly("Granting credits by hand"), async (c) => {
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

  app.get("/admin/queue", async (c) => c.json(await gw.queue.stats()));

  /** Cloud-brain tasks since `since`: by status, our cost and the credits charged (no prompts anywhere). */
  app.get("/admin/brain", async (c) => {
    const rows = await db.all<{ status: string; n: unknown; cost: unknown; charged: unknown }>(
      "SELECT status, COUNT(*) AS n, COALESCE(SUM(cost_micros), 0) AS cost, COALESCE(SUM(charged_credits), 0) AS charged FROM brain_tasks WHERE created_at >= ? GROUP BY status ORDER BY status",
      [sinceParam(c)],
    );
    return c.json({
      enabled: gw.brain !== null,
      running: gw.brainActive.size,
      byStatus: rows.map((r) => ({ status: r.status, tasks: int(r.n), costUsd: microsToUsd(int(r.cost)), chargedCredits: int(r.charged) })),
    });
  });

  // ----- the server-side check (E1.3) ---------------------------------------------------------

  app.get("/admin/checks", async (c) => c.json(await needChecks().summary(sinceParam(c))));

  app.post("/admin/checks/:id/label", async (c) => {
    const body = await jsonBody(c);
    if (!HUMAN.includes(body.human as string)) throw new HttpError(400, "bad_request", `human must be one of ${HUMAN.join(", ")}`);
    await needChecks().label(c.req.param("id"), body.human, body.note, c.get("principal").id);
    return c.json({ ok: true });
  });

  /** The labelled refund decisions as JSON lines: the --refunds input of scripts/craft/accuracy-report.mjs. */
  app.get("/admin/checks/cases", async (c) => {
    const lines = (await needChecks().cases(sinceParam(c))).map((x) => JSON.stringify(x)).join("\n");
    return c.body(lines ? `${lines}\n` : "", 200, { "content-type": "application/x-ndjson; charset=utf-8" });
  });

  // ----- moderation (E22.6) ---------------------------------------------------------------------

  app.get("/admin/moderation/events", async (c) =>
    c.json(await gw.moderation.list({ status: c.req.query("status") || undefined, category: c.req.query("category") || undefined, since: sinceParam(c) })),
  );

  app.get("/admin/moderation/events/:id", async (c) => {
    const e = await gw.moderation.get(c.req.param("id"));
    if (!e) throw new HttpError(404, "not_found", "no such case");
    return c.json(e);
  });

  app.post("/admin/moderation/events/:id/review", async (c) => {
    const body = await jsonBody(c);
    if (!REVIEW_STATUSES.includes(body.status as never)) throw new HttpError(400, "bad_request", `status must be one of ${REVIEW_STATUSES.join(", ")}`);
    const id = c.req.param("id");
    const cur = await gw.moderation.get(id);
    if (!cur) throw new HttpError(404, "not_found", "no such case");
    // Site mode: the passkey's are the cases the site can decide — CSAM cases (any status) and the case an
    // account is held by. On those the token may still confirm or report (evidence and hold kept);
    // whatever releases the hold or lets the evidence go is the passkey's. Every other case (deny,
    // external, provider_block without a hold) stays the token's: the site never sees them.
    const risky = body.status === "false_positive" || body.status === "closed" || body.releaseHold === true || body.preserve === false;
    if (gw.config.ownerDecisions === "site" && risky) {
      const csam = (PENDING_CASE_CATEGORIES as readonly string[]).includes(cur.category);
      const holds = csam || (await db.get<{ id: string }>("SELECT id FROM users WHERE moderation_hold_event = ? LIMIT 1", [id])) !== undefined;
      if (holds) throw passkeyRequired("Closing a CSAM case or the case an account is held by, a false positive, releasing its hold or dropping its evidence");
    }
    return c.json(await gw.moderation.review(id, { ...body, status: body.status }, c.get("principal").id));
  });

  app.get("/admin/moderation/holds", async (c) => c.json(await gw.moderation.holds()));

  app.post("/admin/users/:id/hold", async (c) => {
    const body = await jsonBody(c);
    return c.json(await gw.moderation.setHold(c.req.param("id"), typeof body.reason === "string" ? body.reason : "owner"), 201);
  });

  app.delete("/admin/users/:id/hold", passkeyOnly("Releasing an account hold"), async (c) => {
    if (!(await gw.moderation.releaseHold(c.req.param("id") ?? ""))) throw new HttpError(404, "not_found", "this account is not on hold");
    return c.body(null, 204);
  });

  // ----- sync with the site (E8.3) --------------------------------------------------------------

  app.get("/admin/site-grants", async (c) => c.json(await gw.siteGrants.list(c.req.query("state") || undefined)));

  app.post("/admin/site-grants/:id/approve", passkeyOnly("Approving a grant held over a cap"), async (c) => c.json(await gw.siteGrants.approve(c.req.param("id") ?? "", c.get("principal").id)));

  app.post("/admin/site-grants/:id/reject", async (c) => {
    const body = await jsonBody(c).catch(() => ({}) as Record<string, unknown>);
    return c.json(await gw.siteGrants.reject(c.req.param("id"), c.get("principal").id, typeof body.note === "string" ? body.note.slice(0, 300) : null));
  });

  app.get("/admin/site-sync", async (c) =>
    c.json({
      enabled: gw.siteGrants.enabled,
      grants: await readSyncState(db, "grants"),
      revocations: await readSyncState(db, "revocations"),
      revoked: gw.revocations.size,
      ownerDecisions: { mode: gw.config.ownerDecisions, ...(await readSyncState(db, DECISIONS_SYNC)) },
      ledgerLines: await readSyncState(db, LEDGER_LINES_SYNC),
    }),
  );

  /** The audit of the owner's passkey decisions from the site: applied or rejected, with the reason (read-only). */
  app.get("/admin/owner-decisions", async (c) => c.json({ mode: gw.config.ownerDecisions, decisions: await gw.ownerDecisions.list(Number(c.req.query("limit") ?? 200) || 200) }));

  /** Sync now (the queue does it every minute). */
  app.post("/admin/site-sync", async (c) => {
    if (!gw.siteGrants.enabled) throw new HttpError(409, "not_configured", "GATEWAY_SITE_URL / GATEWAY_SITE_SYNC_TOKEN are not set");
    const grantsRun = gw.siteGrants.syncOnce();
    const afterGrants = grantsRun.catch(() => undefined);
    const [grants, revocations, ownerDecisions, ledgerLines] = await Promise.allSettled([
      grantsRun,
      gw.revocationSync.syncOnce(),
      afterGrants.then(() => gw.ownerDecisions.syncOnce()),
      afterGrants.then(() => gw.ledgerLines.syncOnce()),
    ]);
    const view = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" ? r.value : { error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
    return c.json({ grants: view(grants), revocations: view(revocations), ownerDecisions: view(ownerDecisions), ledgerLines: view(ledgerLines) });
  });

  app.get("/admin/registry", (c) =>
    c.json({
      rows: registryTable(gw.registry, gw.now()),
      anthropic: snapshotFor(gw.registry, "anthropic", gw.now())?.confirmedFacts ?? [],
    }),
  );

  return app;
}
