/**
 * Generation jobs (E6.1 job model): price before launch, reserve → submit → poll → capture, and
 * automatic refunds for the narrow list of critical defects only (03 «Проверка взглядом», 04 §6.2).
 *
 *   create   duration within the price → account on hold? → prompt screen (prompt and negative
 *            prompt) → closed territory? → moderation cooldown? → external moderator → route plan
 *            (route_ok + owner terms + licence + reservation ceiling) → job row and credit reservation
 *            in one transaction → submit to the first candidate whose daily spend limit has room; an
 *            outage of one provider falls through to the next (within the reservation); a submit
 *            whose answer was lost (timeout, reset, 5xx, unreadable) keeps its estimate counted as
 *            spent (`submit_unknown`): the provider may have created the job
 *   refresh  poll the provider (at most every few seconds); success → the delivered file is measured
 *            (ffprobe: duration, streams) → technical checks (empty, broken, wrong format or duration)
 *            → capture, or release on a defect; provider failure or a permanent poll error (job
 *            unknown, unreadable answer) → release
 *   defect   a judge (E1.3) reports a defect after delivery → refund, only for codes on the list and
 *            for metric codes only when the metric's measured precision ≥ threshold (85 % beta, 90 % paid)
 *   cancel   poll first (a finished job settles as usual and is charged when delivered) → per-user
 *            daily cap → the provider's cancel (once per job per 30 s); only a confirmed cancel
 *            settles the provider budget with the reported cost (the estimate when none is reported)
 *            and gives the credits back; an unconfirmed one keeps both reserved until a poll reports
 *            how the job ended (a failure without a cost then counts the estimate; a moderation
 *            block keeps its code for the cooldown)
 *
 * Money we may owe a provider is never released on a guess: a timeout, an abandoned or ambiguous
 * submit, an unreadable poll and an unpriced cancel settle the provider's daily budget with the
 * estimate unless the provider confirmed a cancel with its cost. Every route decision is written as a route event without the IP; every
 * provider cost (also of canceled and timed-out jobs) goes to the cost journal. Prompts live only in
 * the job row (needed to run it).
 */
import { randomUUID } from "node:crypto";
import type { Ledger } from "../ledger/ledger.ts";
import { DAY_MS, LedgerError } from "../ledger/ledger.ts";
import { ProbeError, TIMED_KINDS, type MediaProbe } from "../media/probe.ts";
import { isClosedRequest, type LicenceContext, type RouteRequest } from "../registry/route.ts";
import type { LogicalModel, Registry } from "../registry/types.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { lockUser } from "../storage/users.ts";
import type { ModerationService } from "../moderation/service.ts";
import { cleanPrompt, cleansPrompt } from "../providers/byteplus.ts";
import { microsToUsd, usdToMicros, type SpendLimits } from "../providers/limits.ts";
import { planRoute, type RouterDecision, type RoutePlan } from "../providers/router.ts";
import { ProviderError, type CancelResult, type JobOutput, type JobParams, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "../providers/types.ts";

export type JobStatus = "queued" | "submitted" | "succeeded" | "failed" | "refunded" | "canceled";

/** Refunded automatically whenever detected (technical failures; 04 §6.2 first list). */
export const TECHNICAL_DEFECTS = ["provider_error", "timeout", "empty_output", "broken_file", "wrong_format", "wrong_duration", "no_provider"] as const;
/**
 * A provider's moderation blocked the request. Not on the 04 §6.2 list: refunded (nothing was
 * delivered), but after `blockedPerDay` blocks in 24 hours the user's new cloud jobs are refused until
 * the window passes (`moderation_cooldown`) — free probing of a provider's filter and repeated blocks
 * on our accounts stop there; GET /admin/blocked lists the cases for manual review.
 */
export const MODERATION_BLOCK = "content_blocked";
/** Refunded only while the judge's metric for the code is precise enough (17 §8.1, §12.4). */
export const METRIC_DEFECTS = ["black_frames", "frozen_frames", "flicker", "morphing", "face_drift", "garbled_text"] as const;
export type DefectCode = (typeof TECHNICAL_DEFECTS)[number] | (typeof METRIC_DEFECTS)[number];

export interface Passport {
  model: string;
  requestedModel: string;
  title: string;
  provider: string;
  providerModel: string;
  licence: string;
  attribution: string | null;
  substitutedFrom: string | null;
  /** Text (д) of note 23 §2.5 when the model was replaced for the region. */
  substitutionNote: string | null;
  routeSnapshot: string | null;
  /** Partner model on an aggregator: the owner's snapshot that allowed it (Veo on fal → google-…). */
  ownerTermsSnapshot: string | null;
  priceCredits: number;
  createdAt: number;
}

export interface Job {
  id: string;
  userId: string;
  model: string;
  servedModel: string | null;
  provider: string | null;
  providerModel: string | null;
  providerJobId: string | null;
  status: JobStatus;
  params: JobParams;
  priceCredits: number;
  reservationId: string | null;
  estCostMicros: number | null;
  costMicros: number | null;
  output: JobOutput | null;
  error: string | null;
  refundReason: string | null;
  passport: Passport | null;
  /** A cancel was sent to the provider and not confirmed yet (the job settles on a later poll). */
  cancelRequestedAt: number | null;
  /** 1, or 2 for the automatic regeneration after a defect (E1.3, 17 §8.1 p. 1–2). */
  attempt: number;
  regenerationOf: string | null;
  regeneratedAs: string | null;
  /** The server-side check of the delivered file (check/service.ts); null when none runs. */
  check: { status: CheckStatus; result: CheckResult | null } | null;
  createdAt: number;
  updatedAt: number;
}

/** pending → running → accepted | refunded | regenerated | blind_pending | keep_out | unchecked. */
export type CheckStatus = "pending" | "running" | "accepted" | "refunded" | "regenerated" | "blind_pending" | "keep_out" | "unchecked";

/** What the check found and decided (no file paths; the gen-check document stays server-side). */
export interface CheckResult {
  action?: string;
  codes?: string[];
  /** The judge's finding code behind a refund ("D1.black-frames"), for the accuracy report's cases. */
  craftCode?: string | null;
  /** For the creator, in Russian (from the judge's decision). */
  reason?: string;
  intoProject?: boolean;
  report?: string | null;
  /** No verdict: why (an environment failure is never a refund). */
  error?: string;
  regeneration?: { jobId: string } | { notStarted: string };
  /** A blind check waits for the judge: the strip's labels and times, and the question (the frames are in check_blind). */
  blind?: { frames: Array<{ label: string; t: number }>; question: string };
  /** keep-out held back only by the refund policy: the code a refund would have had (a case for a person, never sent). */
  shadow?: string | null;
}

export type JobErrorCode =
  | "invalid_params"
  | "unknown_model"
  | "region_closed"
  | "no_route"
  | "insufficient_credits"
  | "idempotency_conflict"
  | "not_found"
  | "invalid_state"
  | "defect_not_auto_refundable"
  | "moderation_cooldown"
  | "cancel_limit"
  | "not_cancelable"
  | "price_changed";

export class JobError extends Error {
  readonly code: JobErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: JobErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export interface RefundPolicy {
  /** Minimum measured precision of a metric for automatic refunds (0.85 beta, 0.90 paid launch). */
  threshold: number;
  /** Measured precision per metric code on the labelled set (E1.7); absent → not automatic. */
  metricPrecision: Record<string, number>;
}

export interface JobServiceDeps {
  db: SqlDb;
  registry: Registry;
  ledger: Ledger;
  limits: SpendLimits;
  adapters: ReadonlyMap<string, ProviderAdapter>;
  refund: RefundPolicy;
  licence?: LicenceContext;
  /** Blocks by provider moderation allowed per user in 24 hours before the cooldown (default 3). */
  blockedPerDay?: number;
  /**
   * Cancels a user may send to providers in 24 hours (default 10). A cancel gives the credits back
   * while the provider may bill the part that ran, so submit-and-cancel loops stop here.
   */
  cancelsPerDay?: number;
  /** A cancel is sent to the provider at most once per job in this window (default 30 s): repeated clicks do not hammer it. */
  cancelResendMs?: number;
  /** Measures delivered media before the checks (ffprobe); absent → outputs settle unmeasured. */
  probe?: MediaProbe | null;
  /** Server-side polling: called after a job is submitted (the queue polls it even when no client asks). */
  schedule?: (jobId: string) => Promise<void>;
  /** The server-side check of a delivered file (E1.3): called after a job of a checked kind is captured. */
  scheduleCheck?: ((jobId: string) => Promise<void>) | null;
  /** Hold, prompt screen and external moderator before a job (E22.6); provider blocks are recorded here too. */
  moderation?: ModerationService | null;
  now?: () => number;
  ids?: () => string;
}

/** A poll answer that ends the job. */
type FinalPoll = Exclude<ProviderPoll, { status: "running" }>;

/**
 * Submit errors after which the provider may have created the job anyway: the request went out and
 * the answer was lost (`unavailable`: timeout, connection reset, 5xx) or could not be read
 * (`bad_response`). `rejected`, `rate_limited` and `not_configured` mean nothing was created.
 */
const AMBIGUOUS_SUBMIT: ReadonlySet<string> = new Set(["unavailable", "bad_response"]);

/** Default window in which a repeated cancel of one job is not sent to the provider again. */
export const CANCEL_RESEND_MS = 30_000;

interface SettleExtra {
  /** A defect found by measuring the file (overrides the output checks). */
  defect?: DefectCode;
  /** Cost-journal outcome when it is not the defect code / "succeeded". */
  outcome?: string;
}

export interface Quote {
  model: string;
  title: string;
  kind: string;
  tier: string;
  credits: number;
  ourUsd: number;
  /** API models: the cheapest wholesale price; own models: null (we show the API analogue instead, 04 §4.4). */
  wholesaleUsd: number | null;
  analogueApiUsd: readonly [number, number] | null;
  display: string;
  attribution: string | null;
}

export interface CreateJobInput {
  userId: string;
  model: string;
  params: unknown;
  location: RouteRequest;
  idempotencyKey: string;
  /** The substitute model the client was shown with its price and text (д) and accepted; never "any". */
  allowSubstitute?: string | null;
  /**
   * The most the client agreed to pay (the price it showed the creator): when the model that would serve
   * costs more now, the job is refused with price_changed before anything is reserved.
   */
  maxCredits?: number | null;
  /** Internal (the check worker): the automatic regeneration of a defective job. */
  attempt?: number;
  regenerationOf?: string | null;
}

/** Kinds the judge's check-generation can check (no 3D). */
export const CHECKED_KINDS: ReadonlySet<string> = new Set(["video", "image", "voice", "music"]);

const ASPECTS = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
/**
 * Control characters a prompt may not hold (C0 except tab and line breaks, DEL, C1): a NUL cannot be a
 * process argument (the check worker's spawn throws on it) and none of them is text a model reads.
 */
const PROMPT_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const usd = (n: number) => `$${n.toFixed(2).replace(".", ",")}`;

export function validateParams(raw: unknown): JobParams {
  const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const bad = (msg: string): never => {
    throw new JobError("invalid_params", msg);
  };
  if (!p) return bad("params must be an object");
  if (typeof p.prompt !== "string" || !p.prompt.trim()) bad("prompt is required");
  if ((p.prompt as string).length > 4000) bad("prompt is longer than 4000 characters");
  if (PROMPT_CONTROL.test(p.prompt as string)) bad("prompt holds control characters (only tab and line breaks are allowed)");
  const out: JobParams = { prompt: (p.prompt as string).trim() };
  if (p.negativePrompt !== undefined) {
    if (typeof p.negativePrompt !== "string" || p.negativePrompt.length > 2000) bad("negativePrompt must be a string up to 2000 characters");
    if (PROMPT_CONTROL.test(p.negativePrompt as string)) bad("negativePrompt holds control characters (only tab and line breaks are allowed)");
    out.negativePrompt = p.negativePrompt as string;
  }
  if (p.durationSec !== undefined) {
    if (typeof p.durationSec !== "number" || !(p.durationSec > 0 && p.durationSec <= 20)) bad("durationSec must be in (0, 20]");
    out.durationSec = p.durationSec as number;
  }
  if (p.aspectRatio !== undefined) {
    if (typeof p.aspectRatio !== "string" || !ASPECTS.has(p.aspectRatio)) bad(`aspectRatio must be one of ${[...ASPECTS].join(", ")}`);
    out.aspectRatio = p.aspectRatio as string;
  }
  if (p.seed !== undefined) {
    if (typeof p.seed !== "number" || !Number.isSafeInteger(p.seed) || p.seed < 0) bad("seed must be a non-negative integer");
    out.seed = p.seed as number;
  }
  if (p.imageUrl !== undefined) {
    if (typeof p.imageUrl !== "string" || !/^https:\/\//.test(p.imageUrl) || p.imageUrl.length > 2048) bad("imageUrl must be an https URL");
    out.imageUrl = p.imageUrl as string;
  }
  if (p.textInPrompt !== undefined) out.textInPrompt = p.textInPrompt === true;
  return out;
}

/**
 * Tie the request to the price: a model's price covers `durationSec` (5 s, 6.7 s for LTX-2), so a
 * longer clip is refused and a missing duration becomes the model's own — providers always get the
 * length explicitly (Veo would default to 8 s). Models without a duration (images) drop the field.
 * The result has a fixed key order: it is stored and compared for idempotent replays.
 */
export function fitParams(model: LogicalModel, p: JobParams): JobParams {
  let durationSec: number | undefined;
  if (model.durationSec !== null) {
    if (p.durationSec !== undefined && p.durationSec > model.durationSec + 1e-9) {
      throw new JobError("invalid_params", `${model.id} makes clips up to ${model.durationSec} s for ${model.credits} credits`, {
        maxDurationSec: model.durationSec,
      });
    }
    durationSec = p.durationSec ?? model.durationSec;
  }
  const out: JobParams = { prompt: p.prompt };
  if (p.negativePrompt !== undefined) out.negativePrompt = p.negativePrompt;
  if (durationSec !== undefined) out.durationSec = durationSec;
  if (p.aspectRatio !== undefined) out.aspectRatio = p.aspectRatio;
  if (p.seed !== undefined) out.seed = p.seed;
  if (p.imageUrl !== undefined) out.imageUrl = p.imageUrl;
  if (p.textInPrompt !== undefined) out.textInPrompt = p.textInPrompt;
  return out;
}

/** What the serving model gets: a substitute with a shorter clip makes its own length (never longer). */
export function servedParams(p: JobParams, served: LogicalModel | undefined): JobParams {
  if (!served) return p;
  if (served.durationSec === null) {
    const { durationSec: _drop, ...rest } = p;
    return rest;
  }
  return { ...p, durationSec: Math.min(p.durationSec ?? served.durationSec, served.durationSec) };
}

interface JobRow {
  id: string;
  user_id: string;
  model: string;
  served_model: string | null;
  provider: string | null;
  provider_model: string | null;
  provider_job_id: string | null;
  status: JobStatus;
  params: string;
  price_credits: unknown;
  reservation_id: string | null;
  est_cost_micros: unknown;
  cost_micros: unknown;
  spend_day: string | null;
  output: string | null;
  error: string | null;
  refund_reason: string | null;
  passport: string | null;
  idempotency_key: string;
  cancel_requested_at: unknown;
  cancel_sent_at: unknown;
  attempt: unknown;
  regeneration_of: string | null;
  regenerated_as: string | null;
  check_status: CheckStatus | null;
  check_result: string | null;
  created_at: unknown;
  updated_at: unknown;
}

const intOrNull = (v: unknown) => (v === null || v === undefined ? null : int(v));

/** The stored check result without what only the check worker reads (its pending decision). */
function publicCheck(raw: string | null): CheckResult | null {
  if (!raw) return null;
  const { pending: _p, ...pub } = JSON.parse(raw) as CheckResult & { pending?: unknown };
  return pub;
}

function toJob(r: JobRow): Job {
  return {
    id: r.id,
    userId: r.user_id,
    model: r.model,
    servedModel: r.served_model,
    provider: r.provider,
    providerModel: r.provider_model,
    providerJobId: r.provider_job_id,
    status: r.status,
    params: JSON.parse(r.params) as JobParams,
    priceCredits: int(r.price_credits),
    reservationId: r.reservation_id,
    estCostMicros: intOrNull(r.est_cost_micros),
    costMicros: intOrNull(r.cost_micros),
    output: r.output ? (JSON.parse(r.output) as JobOutput) : null,
    error: r.error,
    refundReason: r.refund_reason,
    passport: r.passport ? (JSON.parse(r.passport) as Passport) : null,
    cancelRequestedAt: intOrNull(r.cancel_requested_at),
    attempt: Math.max(1, int(r.attempt)),
    regenerationOf: r.regeneration_of ?? null,
    regeneratedAs: r.regenerated_as ?? null,
    check: r.check_status ? { status: r.check_status, result: publicCheck(r.check_result) } : null,
    createdAt: int(r.created_at),
    updatedAt: int(r.updated_at),
  };
}

export class JobService {
  private readonly d: JobServiceDeps;
  private readonly now: () => number;
  private readonly ids: () => string;

  constructor(deps: JobServiceDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
    this.ids = deps.ids ?? randomUUID;
  }

  // ----- price before launch ------------------------------------------------------------------

  quote(model: LogicalModel): Quote {
    const ourUsd = model.credits * this.d.registry.creditUsd;
    const api = model.offerings.filter((o) => o.weights === "api");
    const wholesaleUsd = model.tier === "own" || !api.length ? null : Math.min(...api.map((o) => o.estCostUsd));
    const display =
      wholesaleUsd !== null
        ? `оптом ${usd(wholesaleUsd)} · у нас ${model.credits} кр. (≈ ${usd(ourUsd)})`
        : `у нас ${model.credits} кр. (≈ ${usd(ourUsd)})${model.analogueApiUsd ? ` · похожая модель по API ≈ ${usd(model.analogueApiUsd[0])}–${usd(model.analogueApiUsd[1]).slice(1)}` : ""}`;
    return {
      model: model.id,
      title: model.title,
      kind: model.kind,
      tier: model.tier,
      credits: model.credits,
      ourUsd,
      wholesaleUsd,
      analogueApiUsd: model.analogueApiUsd,
      display,
      attribution: model.attribution,
    };
  }

  plan(model: LogicalModel, location: RouteRequest, allowSubstitute: boolean | string = true): RoutePlan {
    return planRoute(this.d.registry, model, location, { allowSubstitute, adapters: new Set(this.d.adapters.keys()), licence: this.d.licence });
  }

  // ----- reads ----------------------------------------------------------------------------------

  async get(id: string): Promise<Job | null> {
    const r = await this.d.db.get<JobRow>("SELECT * FROM jobs WHERE id = ?", [id]);
    return r ? toJob(r) : null;
  }

  private async mustGet(q: SqlDb, id: string, lock = false): Promise<JobRow> {
    const r = await q.get<JobRow>(`SELECT * FROM jobs WHERE id = ?${lock ? q.forUpdate : ""}`, [id]);
    if (!r) throw new JobError("not_found", `job ${id} not found`);
    return r;
  }

  private async logRoutes(q: SqlDb, decisions: RouterDecision[], location: RouteRequest, jobId: string | null): Promise<void> {
    for (const d of decisions) {
      await q.run(
        `INSERT INTO route_events (id, at, job_id, provider, model, ok, reason, basis, snapshot_id, declared_country, ip_country, ip_region)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          this.ids(),
          this.now(),
          jobId,
          d.provider,
          d.model,
          d.ok ? 1 : 0,
          d.reason,
          d.route.basis,
          d.route.snapshotId,
          location.declared?.country ?? null,
          location.ip?.country ?? null,
          location.ip?.region ?? null,
        ],
      );
    }
  }

  // ----- create ---------------------------------------------------------------------------------

  async create(input: CreateJobInput): Promise<Job> {
    const requestParams = validateParams(input.params);
    if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new JobError("invalid_params", "Idempotency-Key (1-200 characters) is required");
    const model = this.d.registry.models.get(input.model);
    if (!model) throw new JobError("unknown_model", `unknown model ${input.model}`);
    const params = fitParams(model, requestParams);
    const db = this.d.db;
    const prior = await db.get<JobRow>("SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?", [input.userId, input.idempotencyKey]);
    if (prior) return this.replay(prior, input.model, params);
    // E22.6: an account on hold gets nothing new; the free prompt screen (prompt and negative prompt)
    // runs first, the external moderator (paid per call) after the free checks below; both before
    // anything is reserved (a refused prompt never becomes a job row).
    const screenInput = { userId: input.userId, model: model.id, kind: model.kind, prompt: params.prompt, negativePrompt: params.negativePrompt ?? null };
    if (this.d.moderation) {
      await this.d.moderation.assertNotHeld(input.userId);
      await this.d.moderation.screenLocal(screenInput);
    }

    const substitute = input.allowSubstitute ?? null;
    if (substitute !== null && !model.substitutes.includes(substitute)) {
      throw new JobError("invalid_params", `${substitute} is not a substitute of ${model.id}`, { substitutes: model.substitutes });
    }
    // A prompt made only of "--" commands is empty for the providers that get the cleaned text: a
    // 400 here, not a refusal inside the adapter that would fall through to 503 no_provider.
    const mayServe = [model, ...(substitute ? [this.d.registry.models.get(substitute)] : [])];
    if (mayServe.some((m) => m?.offerings.some((o) => cleansPrompt(o.provider, o.providerModel))) && !cleanPrompt(params.prompt)) {
      throw new JobError("invalid_params", 'the prompt holds only commands ("--…"): describe the clip in words; length, ratio and seed are separate parameters', { field: "prompt" });
    }
    const closed = isClosedRequest(this.d.registry, input.location);
    if (closed.closed) throw new JobError("region_closed", "no cloud service for this territory", { by: closed.by });
    await this.checkModerationCooldown(input.userId);
    if (this.d.moderation) await this.d.moderation.screenExternal(screenInput);

    const plan = this.plan(model, input.location, substitute ?? false);
    if (!plan.served) {
      await db.tx((q) => this.logRoutes(q, plan.decisions, input.location, null));
      const substitutes = this.availableSubstitutes(model, input.location);
      throw new JobError("no_route", `no provider may serve ${model.id} for this request`, {
        reasons: plan.decisions.filter((d) => d.model === model.id).map((d) => ({ provider: d.provider, reason: d.reason, basis: d.route.basis })),
        substitutes,
      });
    }
    const served = plan.served;
    // The price the client showed is a ceiling: a dearer route is refused here, before the reserve (no job row).
    if (typeof input.maxCredits === "number" && served.credits > input.maxCredits) {
      throw new JobError("price_changed", `${served.id} costs ${served.credits} credits now, more than the ${input.maxCredits} the client agreed to`, { price: served.credits, maxCredits: input.maxCredits, model: served.id });
    }
    const jobId = this.ids();
    const now = this.now();

    let job: Job;
    try {
      job = await db.tx(async (q) => {
        const again = await q.get<JobRow>(`SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?${q.forUpdate}`, [input.userId, input.idempotencyKey]);
        if (again) return this.replay(again, input.model, params);
        await q.run(
          `INSERT INTO jobs (id, user_id, model, served_model, status, params, price_credits, idempotency_key, attempt, regeneration_of, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
          [jobId, input.userId, model.id, served.id, JSON.stringify(params), served.credits, input.idempotencyKey, Math.max(1, Math.floor(input.attempt ?? 1)), input.regenerationOf ?? null, now, now],
        );
        const res = await this.d.ledger.reserve({ userId: input.userId, amount: served.credits, idempotencyKey: `job:${jobId}`, jobId, meta: { model: served.id } });
        await q.run("UPDATE jobs SET reservation_id = ? WHERE id = ?", [res.id, jobId]);
        await this.logRoutes(q, plan.decisions, input.location, jobId);
        return toJob(await this.mustGet(q, jobId));
      });
    } catch (e) {
      if (e instanceof LedgerError && e.code === "insufficient_credits") {
        throw new JobError("insufficient_credits", e.message, { ...e.details, price: served.credits, model: served.id });
      }
      throw e;
    }
    if (job.id !== jobId) return job; // a concurrent duplicate won the race
    return this.submit(job, plan);
  }

  /**
   * After `blockedPerDay` moderation blocks in 24 hours (provider blocks and the gateway's own
   * refusals of the prompt screen), new jobs wait until the oldest counted block is a day old.
   */
  private async checkModerationCooldown(userId: string): Promise<void> {
    const limit = this.d.blockedPerDay ?? 3;
    const since = this.now() - DAY_MS;
    const rows = await this.d.db.all<{ updated_at: unknown }>(
      "SELECT updated_at FROM jobs WHERE user_id = ? AND error = ? AND updated_at > ? ORDER BY updated_at",
      [userId, MODERATION_BLOCK, since],
    );
    const times = [...rows.map((r) => int(r.updated_at)), ...((await this.d.moderation?.refusalTimes(userId, since)) ?? [])].sort((a, b) => a - b);
    if (times.length < limit) return;
    const retryAfterMs = times[times.length - limit] + DAY_MS - this.now();
    throw new JobError("moderation_cooldown", `${times.length} requests were blocked by moderation in the last 24 hours`, {
      blocked: times.length,
      retryAfterMs,
    });
  }

  /** Jobs blocked by provider moderation, for the owner's manual review (no prompts here: open the job). */
  async blockedJobs(sinceMs = 0): Promise<Array<{ jobId: string; userId: string; model: string; provider: string | null; at: number }>> {
    const rows = await this.d.db.all<{ id: string; user_id: string; served_model: string | null; model: string; provider: string | null; updated_at: unknown }>(
      "SELECT id, user_id, model, served_model, provider, updated_at FROM jobs WHERE error = ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT 500",
      [MODERATION_BLOCK, sinceMs],
    );
    return rows.map((r) => ({ jobId: r.id, userId: r.user_id, model: r.served_model ?? r.model, provider: r.provider, at: int(r.updated_at) }));
  }

  private replay(prior: JobRow, model: string, params: JobParams): Job {
    if (prior.model !== model || prior.params !== JSON.stringify(params)) {
      throw new JobError("idempotency_conflict", "this Idempotency-Key was used for a different job", { jobId: prior.id });
    }
    return toJob(prior);
  }

  private availableSubstitutes(model: LogicalModel, location: RouteRequest): Array<{ model: string; credits: number; note: string }> {
    const out: Array<{ model: string; credits: number; note: string }> = [];
    for (const id of model.substitutes) {
      const sub = this.d.registry.models.get(id);
      if (!sub) continue;
      if (this.plan(sub, location, false).served) out.push({ model: sub.id, credits: sub.credits, note: substitutionText(model, sub) });
    }
    return out;
  }

  private async submit(job: Job, plan: RoutePlan): Promise<Job> {
    const db = this.d.db;
    const attempts: Array<{ provider: string; result: string }> = [];
    for (const c of plan.candidates) {
      const adapter = this.d.adapters.get(c.offering.provider);
      if (!adapter) continue;
      const est = usdToMicros(c.offering.estCostUsd);
      const budget = await db.tx((q) => this.d.limits.tryReserve(q, c.offering.provider, est));
      if (!budget.ok) {
        attempts.push({ provider: c.offering.provider, result: "daily_limit" });
        continue;
      }
      const input: ProviderJobInput = { jobId: job.id, kind: c.model.kind, providerModel: c.offering.providerModel, params: servedParams(job.params, c.model) };
      let providerJobId: string;
      try {
        providerJobId = (await adapter.submit(input)).providerJobId;
      } catch (e) {
        if (e instanceof ProviderError && e.code === "content_blocked") {
          // The provider's moderation refused the request itself: nothing was created, and the
          // prompt is not shopped around the other providers. Credits back, counted for the cooldown.
          await db.tx(async (q) => {
            await this.d.limits.release(q, c.offering.provider, budget.day, est);
            await this.d.ledger.refund({ reservationId: job.reservationId!, reason: MODERATION_BLOCK, meta: { jobId: job.id, provider: c.offering.provider } });
            await q.run("UPDATE jobs SET status = 'failed', provider = ?, provider_model = ?, error = ?, refund_reason = ?, updated_at = ? WHERE id = ? AND status = 'queued'", [
              c.offering.provider,
              c.offering.providerModel,
              MODERATION_BLOCK,
              MODERATION_BLOCK,
              this.now(),
              job.id,
            ]);
            await this.d.moderation?.recordProviderBlock(q, { userId: job.userId, jobId: job.id, provider: c.offering.provider, model: c.model.id, source: "provider_submit" });
          });
          return (await this.get(job.id))!;
        }
        if (e instanceof ProviderError && AMBIGUOUS_SUBMIT.has(e.code)) {
          // The request went out and the answer was lost (timeout, reset, 5xx, an unreadable 2xx):
          // the provider may have created the job and will bill it, with nobody to poll or cancel
          // it. The estimate stays counted against its budget and goes to the cost journal; the user
          // pays nothing for this attempt and the job moves on to the next candidate.
          await db.tx(async (q) => {
            await this.d.limits.settle(q, c.offering.provider, budget.day, est, est);
            await this.journal(q, { jobId: job.id, provider: c.offering.provider, model: c.model.id, costMicros: est, priceCredits: 0, refunded: true, outcome: "submit_unknown" });
          });
          console.warn(`[gateway] job ${job.id}: submit to ${c.offering.provider} may have created a job we cannot track (${e.message}); its estimate is counted`);
        } else {
          // Refused (4xx), rate limited, not configured, or a bug before the request: nothing was created.
          await db.tx((q) => this.d.limits.release(q, c.offering.provider, budget.day, est));
        }
        if (!(e instanceof ProviderError)) throw e;
        attempts.push({ provider: c.offering.provider, result: e.code });
        continue;
      }
      const decision = plan.decisions.find((d) => d.model === c.model.id && d.provider === c.offering.provider && d.ok);
      const passport: Passport = {
        model: c.model.id,
        requestedModel: plan.requested.id,
        title: c.model.title,
        provider: c.offering.provider,
        providerModel: c.offering.providerModel,
        licence: c.offering.licence,
        attribution: c.model.attribution,
        substitutedFrom: c.substitutedFrom,
        substitutionNote: c.substitutedFrom ? substitutionText(plan.requested, c.model) : null,
        routeSnapshot: decision?.route.snapshotId ?? null,
        ownerTermsSnapshot: decision?.ownerRoute?.snapshotId ?? null,
        priceCredits: c.model.credits,
        createdAt: this.now(),
      };
      const marked = await db.run(
        `UPDATE jobs SET status = 'submitted', provider = ?, provider_model = ?, provider_job_id = ?, est_cost_micros = ?, spend_day = ?, passport = ?, updated_at = ?
         WHERE id = ? AND status = 'queued'`,
        [c.offering.provider, c.offering.providerModel, providerJobId, est, budget.day, JSON.stringify(passport), this.now(), job.id],
      );
      if (marked.changes !== 1) {
        // The stale sweep gave the credits back while the provider was answering: cancel the
        // provider job; unless the provider confirms (with its cost), it may still run and bill, so
        // the estimate stays counted against the provider's daily budget.
        const result = await this.tryCancel(adapter, providerJobId, input);
        const confirmed = result?.status === "canceled";
        const actual = confirmed && result.costUsd !== undefined ? usdToMicros(result.costUsd) : est;
        await db.tx(async (q) => {
          await this.d.limits.settle(q, c.offering.provider, budget.day, est, actual);
          await this.journal(q, { jobId: job.id, provider: c.offering.provider, model: c.model.id, costMicros: actual, priceCredits: 0, refunded: true, outcome: confirmed ? "abandoned_canceled" : "abandoned" });
        });
      } else if (this.d.schedule) {
        await this.d.schedule(job.id).catch((e: unknown) => console.error("[gateway] could not schedule the job poll", e));
      }
      return (await this.get(job.id))!;
    }
    // Nobody took it: give the credits back.
    const reason = attempts.length && attempts.every((a) => a.result === "daily_limit") ? "daily_limit" : "no_provider";
    await db.tx(async (q) => {
      await this.d.ledger.refund({ reservationId: job.reservationId!, reason: "no_provider", meta: { jobId: job.id, attempts } });
      await q.run("UPDATE jobs SET status = 'failed', error = ?, refund_reason = 'no_provider', updated_at = ? WHERE id = ?", [reason, this.now(), job.id]);
    });
    return (await this.get(job.id))!;
  }

  // ----- poll and settle ------------------------------------------------------------------------

  private inputOf(row: JobRow): ProviderJobInput {
    const model = this.d.registry.models.get(row.served_model ?? row.model);
    return { jobId: row.id, kind: model?.kind ?? "video", providerModel: row.provider_model ?? "", params: servedParams(JSON.parse(row.params) as JobParams, model) };
  }

  /**
   * One poll of the provider: the final answer (settled through `finish`) or "running". A refused or
   * unreadable poll (4xx: job unknown; garbage) does not get better with retries: the job fails with
   * a refund, and the provider's budget keeps the estimate (we cannot know what it billed).
   * Outages, 429 and not_configured are "running": poll again later; the stale sweep times it out.
   */
  private async pollOnce(row: JobRow, adapter: ProviderAdapter): Promise<{ done: Job } | { running: true }> {
    const input = this.inputOf(row);
    let poll: ProviderPoll;
    try {
      poll = await adapter.poll(row.provider_job_id!, input);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      if (e.code === "content_blocked") return { done: await this.settle(row.id, { status: "failed", error: MODERATION_BLOCK, message: e.message }) };
      if (e.code === "rejected" || e.code === "bad_response") {
        const est = microsToUsd(int(row.est_cost_micros));
        return { done: await this.settle(row.id, { status: "failed", error: "provider_error", message: e.message, costUsd: est }, { outcome: "poll_error" }) };
      }
      return { running: true };
    }
    if (poll.status === "running") return { running: true };
    return { done: await this.finish(row.id, poll, input.kind) };
  }

  /**
   * Poll the provider of a submitted job and settle it; other states are returned as they are.
   * `minIntervalMs` (the HTTP API passes GATEWAY_POLL_MIN_INTERVAL_MS): a job polled or submitted
   * more recently is returned from the database, so a client polling in a loop cannot make us hammer
   * the provider into 429s. The right to poll is claimed atomically (claimPoll), so concurrent
   * requests for one job do not all reach the provider either.
   */
  async refresh(id: string, opts: { minIntervalMs?: number } = {}): Promise<Job> {
    const row = await this.mustGet(this.d.db, id);
    if (row.status !== "submitted" || !row.provider || !row.provider_job_id) return toJob(row);
    const adapter = this.d.adapters.get(row.provider);
    if (!adapter) return toJob(row);
    if (!(await this.claimPoll(id, opts.minIntervalMs))) return (await this.get(id))!;
    const r = await this.pollOnce(row, adapter);
    if ("done" in r) return r.done;
    await this.d.db.run("UPDATE jobs SET polls = polls + 1, updated_at = ? WHERE id = ?", [this.now(), id]);
    return (await this.get(id))!;
  }

  /**
   * A final poll answer: a delivered file is measured first (outside any transaction: ffprobe may
   * take seconds), then the job settles. Unreadable for ffprobe → broken_file; a video without a
   * video stream or audio without an audio stream → wrong_format; ffprobe missing, slow or refused
   * (non-public address) → settled unmeasured, as before E6.1.
   */
  private async finish(id: string, poll: FinalPoll, kind: string): Promise<Job> {
    if (poll.status !== "succeeded" || !poll.output?.url || !this.d.probe) return this.settle(id, poll);
    if (!TIMED_KINDS.has(kind as never) || poll.output.durationSec !== undefined) return this.settle(id, poll);
    try {
      const facts = await this.d.probe.probe(poll.output.url, kind as never);
      const output: JobOutput = {
        ...poll.output,
        durationSec: facts.durationSec,
        width: poll.output.width ?? facts.width,
        height: poll.output.height ?? facts.height,
        bytes: poll.output.bytes ?? facts.bytes,
        measured: "ffprobe",
      };
      const noStream = kind === "video" ? !facts.hasVideo : !facts.hasAudio;
      return this.settle(id, { ...poll, output }, noStream ? { defect: "wrong_format" } : {});
    } catch (e) {
      if (!(e instanceof ProbeError)) throw e;
      if (e.code === "unreadable") return this.settle(id, poll, { defect: "broken_file" });
      console.warn(`[gateway] job ${id}: result not measured (${e.code}: ${e.message})`);
      return this.settle(id, poll);
    }
  }

  /**
   * Technical checks of a delivered file: the first defect found, or null. The duration is checked
   * only when it was measured (`output.durationSec`: ffprobe in `finish`, or a mock); adapters never
   * copy the requested length into the output.
   */
  checkOutput(job: Job, output: JobOutput | null, served: LogicalModel | undefined): DefectCode | null {
    const kind = served?.kind ?? "video";
    if (!output || !output.url) return "empty_output";
    if (output.bytes !== undefined && output.bytes <= 0) return "broken_file";
    const family = kind === "video" ? "video/" : kind === "image" ? "image/" : kind === "voice" || kind === "music" ? "audio/" : null;
    if (family && output.mime && !output.mime.startsWith(family)) return "wrong_format";
    const want = servedParams(job.params, served).durationSec;
    if (kind === "video" && want && output.durationSec !== undefined) {
      if (Math.abs(output.durationSec - want) > Math.max(0.5, want * 0.2)) return "wrong_duration";
    }
    return null;
  }

  private async journal(
    q: SqlDb,
    e: { jobId: string; provider: string; model: string; costMicros: number; priceCredits: number; refunded: boolean; outcome: string },
  ): Promise<void> {
    await q.run(
      "INSERT INTO cost_journal (id, job_id, provider, model, kind, cost_micros, price_credits, refunded, outcome, created_at) VALUES (?, ?, ?, ?, 'generation', ?, ?, ?, ?, ?)",
      [this.ids(), e.jobId, e.provider, e.model, Math.max(0, e.costMicros), e.priceCredits, e.refunded ? 1 : 0, e.outcome, this.now()],
    );
  }

  /**
   * Settle a submitted job with a final answer: the provider's daily budget takes the reported cost
   * (a success without one: the estimate), the cost journal records it, then capture or refund. A
   * failure after our cancel request is a cancel (status canceled): without a reported cost it counts
   * the estimate (the cancel may have stopped a job that ran and bills; fal never reports a cost), and
   * a moderation block keeps its code so the cooldown still counts it. A "canceled" we never asked
   * for is a provider error.
   */
  private async settle(id: string, poll: FinalPoll, extra: SettleExtra = {}): Promise<Job> {
    let check = false;
    await this.d.db.tx(async (q) => {
      const row = await this.mustGet(q, id, true);
      if (row.status !== "submitted") return; // another poll settled it first
      const job = toJob(row);
      const model = this.d.registry.models.get(row.served_model ?? row.model);
      const est = int(row.est_cost_micros);
      const canceled = poll.status === "failed" && job.cancelRequestedAt !== null;
      const blocked = poll.status === "failed" && poll.error === MODERATION_BLOCK;
      // Unpriced cancel → the estimate (never released on a guess); a block ended the job itself.
      const unpricedCancel = canceled && !blocked && poll.costUsd === undefined;
      const actual = poll.costUsd !== undefined ? usdToMicros(poll.costUsd) : poll.status === "succeeded" || unpricedCancel ? est : 0;
      await this.d.limits.settle(q, row.provider!, row.spend_day!, est, actual);
      const defect: string | null =
        poll.status === "succeeded"
          ? (extra.defect ?? this.checkOutput(job, poll.output, model))
          : blocked
            ? MODERATION_BLOCK
            : canceled
              ? "canceled"
              : poll.error === "canceled"
                ? "provider_error"
                : poll.error;
      if (actual > 0 || poll.status === "succeeded" || canceled) {
        await this.journal(q, {
          jobId: id,
          provider: row.provider!,
          model: row.served_model ?? row.model,
          costMicros: actual,
          priceCredits: defect ? 0 : int(row.price_credits),
          refunded: defect !== null,
          outcome: extra.outcome ?? (unpricedCancel ? "canceled_cost_estimated" : (defect ?? "succeeded")),
        });
      }
      if (blocked) await this.d.moderation?.recordProviderBlock(q, { userId: row.user_id, jobId: id, provider: row.provider!, model: row.served_model ?? row.model, source: "provider_output" });
      if (defect) {
        await this.d.ledger.refund({ reservationId: row.reservation_id!, reason: defect, meta: { jobId: id } });
        await q.run("UPDATE jobs SET status = ?, error = ?, refund_reason = ?, cost_micros = ?, output = ?, updated_at = ? WHERE id = ?", [
          canceled ? "canceled" : "failed",
          defect,
          defect,
          actual,
          poll.status === "succeeded" && poll.output ? JSON.stringify(poll.output) : null,
          this.now(),
          id,
        ]);
        return;
      }
      if (poll.status !== "succeeded") return; // unreachable: a failure always has a defect code
      await this.d.ledger.capture({ reservationId: row.reservation_id!, meta: { jobId: id, provider: row.provider } });
      // E1.3: a delivered file of a checked kind waits for the server-side check (the app keeps it out
      // of the project until the check says so: `check.status` in the job view).
      check = !!this.d.scheduleCheck && CHECKED_KINDS.has(model?.kind ?? "video");
      await q.run("UPDATE jobs SET status = 'succeeded', cost_micros = ?, output = ?, check_status = ?, check_at = ?, updated_at = ? WHERE id = ?", [
        actual,
        JSON.stringify(poll.output),
        check ? "pending" : null,
        check ? this.now() : null,
        this.now(),
        id,
      ]);
    });
    if (check) await this.d.scheduleCheck!(id).catch((e: unknown) => console.error("[gateway] could not schedule the check of job", id, e));
    return (await this.get(id))!;
  }

  // ----- defects after delivery (E1.3) and cancel ----------------------------------------------

  isAutoRefundable(code: string, job: Job): { ok: boolean; why?: string } {
    if ((TECHNICAL_DEFECTS as readonly string[]).includes(code)) return { ok: true };
    if (!(METRIC_DEFECTS as readonly string[]).includes(code)) return { ok: false, why: "not on the auto-refund list (dislike is not a defect)" };
    if (code === "garbled_text" && !job.params.textInPrompt) return { ok: false, why: "garbled text counts only when the prompt asked for text" };
    const precision = this.d.refund.metricPrecision[code];
    if (precision === undefined || precision < this.d.refund.threshold) {
      return { ok: false, why: `metric ${code} precision ${precision ?? "not measured"} is below ${this.d.refund.threshold}` };
    }
    return { ok: true };
  }

  async reportDefect(id: string, code: string, evidence: Record<string, unknown> = {}): Promise<Job> {
    const job = await this.get(id);
    if (!job) throw new JobError("not_found", `job ${id} not found`);
    if (job.status === "refunded") {
      if (job.refundReason === code) return job;
      throw new JobError("invalid_state", `job already refunded for ${job.refundReason}`);
    }
    if (job.status !== "succeeded") throw new JobError("invalid_state", `job is ${job.status}`);
    const verdict = this.isAutoRefundable(code, job);
    if (!verdict.ok) throw new JobError("defect_not_auto_refundable", verdict.why ?? "not auto-refundable", { code });
    await this.d.db.tx(async (q) => {
      const row = await this.mustGet(q, id, true);
      if (row.status !== "succeeded") return;
      await this.d.ledger.refund({ reservationId: row.reservation_id!, reason: code, meta: { jobId: id, evidence } });
      await q.run("UPDATE cost_journal SET refunded = 1 WHERE job_id = ?", [id]);
      await q.run("UPDATE jobs SET status = 'refunded', refund_reason = ?, updated_at = ? WHERE id = ?", [code, this.now(), id]);
    });
    return (await this.get(id))!;
  }

  /**
   * One poll of a job per `minIntervalMs`, claimed with a conditional update (not a read and a later
   * check): of N concurrent requests one polls, the others answer from the database. No interval → always.
   */
  private async claimPoll(id: string, minIntervalMs: number | undefined): Promise<boolean> {
    if (!minIntervalMs) return true;
    const now = this.now();
    const r = await this.d.db.run("UPDATE jobs SET updated_at = ? WHERE id = ? AND status = 'submitted' AND updated_at <= ?", [now, id, now - minIntervalMs]);
    return r.changes === 1;
  }

  /** A cancel request that did not get through counts as "requested": nothing is released on it. */
  private async tryCancel(adapter: ProviderAdapter, providerJobId: string, input: ProviderJobInput): Promise<CancelResult | null> {
    if (!adapter.cancel) return null;
    try {
      return await adapter.cancel(providerJobId, input);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      return { status: "requested" };
    }
  }

  /**
   * Claim the right to send a provider cancel for this job, in one transaction under the user's row
   * lock: the first request for a job counts against the user's daily cap (over the cap →
   * cancel_limit: the job runs on and is charged when delivered); a repeated click does not count,
   * and within `cancelResendMs` of the last cancel sent nothing is sent again (false).
   */
  private async claimCancelSend(row: JobRow): Promise<boolean> {
    const cap = this.d.cancelsPerDay ?? 10;
    const resendMs = this.d.cancelResendMs ?? CANCEL_RESEND_MS;
    return this.d.db.tx(async (q) => {
      // Serialise the cancels of one user (Postgres: the account row lock; SQLite: transactions are serial).
      await lockUser(q, row.user_id, this.now());
      const cur = await q.get<{ status: string; cancel_requested_at: unknown; cancel_sent_at: unknown }>(
        `SELECT status, cancel_requested_at, cancel_sent_at FROM jobs WHERE id = ?${q.forUpdate}`,
        [row.id],
      );
      if (!cur || cur.status !== "submitted") return false;
      const now = this.now();
      if (cur.cancel_sent_at !== null && cur.cancel_sent_at !== undefined && now - int(cur.cancel_sent_at) < resendMs) return false;
      if (cur.cancel_requested_at !== null && cur.cancel_requested_at !== undefined) {
        await q.run("UPDATE jobs SET cancel_sent_at = ? WHERE id = ?", [now, row.id]);
        return true;
      }
      const recent = await q.all<{ cancel_requested_at: unknown }>(
        "SELECT cancel_requested_at FROM jobs WHERE user_id = ? AND cancel_requested_at > ? ORDER BY cancel_requested_at",
        [row.user_id, now - DAY_MS],
      );
      if (recent.length >= cap) {
        throw new JobError("cancel_limit", `${recent.length} cancels in the last 24 hours (limit ${cap}): this job runs on`, {
          limit: cap,
          retryAfterMs: int(recent[recent.length - cap].cancel_requested_at) + DAY_MS - now,
        });
      }
      await q.run("UPDATE jobs SET cancel_requested_at = ?, cancel_sent_at = ? WHERE id = ?", [now, now, row.id]);
      return true;
    });
  }

  /**
   * Cancel a submitted job. The provider is polled first (at most every `minIntervalMs`, like
   * refresh): a job that already finished settles through the normal path (a delivered clip is
   * charged). Otherwise the cancel goes to the provider (within the per-user daily cap, and at most
   * once per job every `cancelResendMs`: a client clicking in a loop cannot hammer the provider on
   * our account): a confirmed cancel settles the provider budget with the cost the provider reports
   * (the estimate when it says nothing), journals it and gives the credits back; an unconfirmed one
   * (`requested`, `not_cancelable`, no answer) keeps credits and budget reserved and returns the job
   * still submitted with `cancelRequestedAt` set — a later poll settles it with the cost the provider
   * reports (a failure then counts as the cancel). A provider without cancel → not_cancelable.
   */
  async cancel(id: string, opts: { minIntervalMs?: number } = {}): Promise<Job> {
    const row = await this.mustGet(this.d.db, id);
    if (row.status === "canceled") return toJob(row);
    if (row.status !== "submitted" || !row.provider || !row.provider_job_id) throw new JobError("invalid_state", `job is ${row.status}`);
    const adapter = this.d.adapters.get(row.provider);
    if (!adapter) throw new JobError("not_cancelable", `provider ${row.provider} is not configured`, { provider: row.provider });
    const now = this.now();
    const sentAt = intOrNull(row.cancel_sent_at);
    // The provider has our cancel already: neither poll nor send again (the queue's poll settles the job).
    if (sentAt !== null && now - sentAt < (this.d.cancelResendMs ?? CANCEL_RESEND_MS)) return toJob(row);
    if (await this.claimPoll(id, opts.minIntervalMs)) {
      const polled = await this.pollOnce(row, adapter);
      if ("done" in polled) return polled.done;
      await this.d.db.run("UPDATE jobs SET polls = polls + 1, updated_at = ? WHERE id = ? AND status = 'submitted'", [now, id]);
    }
    if (!adapter.cancel) throw new JobError("not_cancelable", `${row.provider} cannot cancel a started job: it finishes and is charged when delivered`, { provider: row.provider });
    if (!(await this.claimCancelSend(row))) return (await this.get(id))!;
    const result = await this.tryCancel(adapter, row.provider_job_id, this.inputOf(row));
    if (result?.status === "canceled") {
      const costUsd = result.costUsd ?? microsToUsd(int(row.est_cost_micros));
      return this.settle(id, { status: "failed", error: "canceled", message: "canceled by the user", costUsd }, { outcome: result.costUsd === undefined ? "canceled_cost_estimated" : "canceled" });
    }
    return (await this.get(id))!;
  }

  /**
   * Recover jobs a crash or a silent provider left behind, so no credits stay held forever:
   * queued longer than `queuedMs` (the process died between reservation and submit) → released;
   * submitted longer than `submittedMs` → one last poll, then a cancel and a timeout with an
   * automatic refund. Unless the provider confirms the cancel with its cost, the job may still run
   * and bill: the provider's daily budget keeps the estimate. One job that cannot be swept (a provider
   * adapter bug, a lock timeout) is logged and counted in `failed`; the others are still swept.
   */
  async sweepStale(opts: { queuedMs?: number; submittedMs?: number } = {}): Promise<{ released: number; timedOut: number; failed: number }> {
    const db = this.d.db;
    const now = this.now();
    let released = 0;
    let timedOut = 0;
    let failed = 0;
    const each = async (id: string, fn: () => Promise<boolean>): Promise<boolean> => {
      try {
        return await fn();
      } catch (e) {
        failed++;
        console.error(`[gateway] stale sweep: job ${id} not swept:`, e instanceof Error ? e.message : e);
        return false;
      }
    };
    const queued = await db.all<{ id: string }>("SELECT id FROM jobs WHERE status = 'queued' AND updated_at <= ?", [now - (opts.queuedMs ?? 5 * 60_000)]);
    for (const { id } of queued) {
      const done = await each(id, () =>
        db.tx(async (q) => {
          const row = await this.mustGet(q, id, true);
          if (row.status !== "queued") return false;
          if (row.reservation_id) await this.d.ledger.refund({ reservationId: row.reservation_id, reason: "no_provider", meta: { jobId: id, stale: true } });
          await q.run("UPDATE jobs SET status = 'failed', error = 'no_provider', refund_reason = 'no_provider', updated_at = ? WHERE id = ?", [now, id]);
          return true;
        }),
      );
      if (done) released++;
    }
    const submitted = await db.all<{ id: string }>("SELECT id FROM jobs WHERE status = 'submitted' AND created_at <= ?", [now - (opts.submittedMs ?? 60 * 60_000)]);
    for (const { id } of submitted) {
      const done = await each(id, async () => {
        const fresh = await this.refresh(id);
        if (fresh.status !== "submitted") return false;
        const row = await this.mustGet(db, id);
        const adapter = row.provider ? this.d.adapters.get(row.provider) : undefined;
        const result = adapter && row.provider_job_id ? await this.tryCancel(adapter, row.provider_job_id, this.inputOf(row)) : null;
        const confirmed = result?.status === "canceled";
        const costUsd = confirmed && result.costUsd !== undefined ? result.costUsd : microsToUsd(int(row.est_cost_micros));
        const settled = await this.settle(id, { status: "failed", error: "timeout", message: "no result before the deadline", costUsd }, { outcome: confirmed ? "timeout_canceled" : "timeout" });
        return settled.status === "failed" || settled.status === "canceled";
      });
      if (done) timedOut++;
    }
    return { released, timedOut, failed };
  }

  /** Cost journal summary for the admin: our cost vs charged credits (the "price of a good clip" basis). */
  async costSummary(sinceMs = 0): Promise<Array<{ provider: string; model: string; jobs: number; costUsd: number; chargedCredits: number; refunded: number }>> {
    const rows = await this.d.db.all<{ provider: string; model: string; n: unknown; cost: unknown; charged: unknown; refunded: unknown }>(
      `SELECT provider, model, COUNT(*) AS n, SUM(cost_micros) AS cost, SUM(CASE WHEN refunded = 0 THEN price_credits ELSE 0 END) AS charged,
              SUM(refunded) AS refunded
       FROM cost_journal WHERE created_at >= ? GROUP BY provider, model ORDER BY provider, model`,
      [sinceMs],
    );
    return rows.map((r) => ({
      provider: r.provider,
      model: r.model,
      jobs: int(r.n),
      costUsd: microsToUsd(int(r.cost)),
      chargedCredits: int(r.charged),
      refunded: int(r.refunded),
    }));
  }
}

/** Text (д) of note 23 §2.5. */
export function substitutionText(requested: LogicalModel, served: LogicalModel): string {
  const where = served.tier === "own" ? " на наших серверах" : "";
  return `Модель ${requested.title} через Gargona в вашем регионе недоступна: её поставщик не обслуживает пользователей, которые там находятся. Похожий результат даст ${served.title}${where} — ${served.credits} кр. В паспорте клипа будет отметка о замене.`;
}
