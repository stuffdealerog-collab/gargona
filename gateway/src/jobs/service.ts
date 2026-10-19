/**
 * Generation jobs (E6.1 job model): price before launch, reserve → submit → poll → capture, and
 * automatic refunds for the narrow list of critical defects only (03 «Проверка взглядом», 04 §6.2).
 *
 *   create   duration within the price → account on hold? → prompt screen (prompt and negative
 *            prompt) → the uploads it names (the caller's own, alive, of the right kind, inline-sized on
 *            the owner's gateway) → closed territory? → moderation cooldown? → external moderator → the
 *            input screen of the uploads (hash list, media moderator) → route plan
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
import { offeringCostUsd, PriceError, priceFor } from "../registry/price.ts";
import type { LogicalModel, ModelInputs, ModelKind, Offering, Registry } from "../registry/types.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { lockUser } from "../storage/users.ts";
import type { ModerationService } from "../moderation/service.ts";
import { cleanPrompt, cleansPrompt } from "../providers/byteplus.ts";
import { microsToUsd, usdToMicros, type SpendLimits } from "../providers/limits.ts";
import { planRoute, type RouterDecision, type RoutePlan } from "../providers/router.ts";
import { ProviderError, type CancelResult, type JobOutput, type JobParams, type ProviderAdapter, type ProviderJobInput, type ProviderMedia, type ProviderPoll } from "../providers/types.ts";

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
  | "price_changed"
  | "upload_not_found"
  | "upload_expired"
  | "input_too_large_local"
  | "fal_unavailable"
  | "fal_unpriced"
  | "fal_not_configured"
  | "fal_not_found";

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
  /** The owner-local gateway: ownerLocalOnly models are shown and served (fal ToS 4(b)(2): never to end users). */
  ownerLocal?: boolean;
  /**
   * Resolves upload ids (upl_…) to addresses a provider can read, after the owner, type and moderation
   * checks (contract A4; uploads/service.ts). Absent: jobs with uploads are refused with invalid_params.
   */
  uploads?: JobUploads | null;
  /** fal.any (contract A5): the owner-local gateway with FAL_KEY only (owner/fal-any.ts); absent → unknown_model. */
  falAny?: FalAnyJobs | null;
  now?: () => number;
  ids?: () => string;
}

/** An upload a job names, after the owner, expiry, kind and size checks (uploads/service.ts). */
export interface UploadRef {
  param: string;
  id: string;
  mime: string;
  bytes: number;
  sha256: string;
  /** The media moderator that already screened the file. */
  screenedBy: string | null;
}

/** The uploads of jobs (contract A4): every step runs before the credits are held. */
export interface JobUploads {
  /** The caller's own uploads, alive, of the param's kind: JobError upload_not_found / upload_expired / invalid_params / input_too_large_local. */
  lookup(userId: string, params: JobParams): Promise<UploadRef[]>;
  /** The same for named entries (fal.any's file fields): `kind` null takes any upload kind. */
  lookupEntries?(userId: string, entries: Array<{ param: string; id: string; kind: "image" | "audio" | "video" | null }>): Promise<UploadRef[]>;
  /** The input screen (hash list, media moderator): ModerationError content_refused on a hit (the upload is dropped). */
  screen(userId: string, refs: UploadRef[], ctx: { model: string; kind: string }): Promise<void>;
  /** What the provider reads, by upload id: a signed link (≤ 1 h) or a data URI. Never stored. */
  addresses(refs: UploadRef[]): Promise<Map<string, string>>;
}

/** The provider addresses of a job's uploads, for the params a model gets (its own or a substitute's). */
export function mediaFor(p: JobParams, addresses: ReadonlyMap<string, string>): ProviderMedia | undefined {
  const at = (id: string | undefined): string | undefined => {
    if (id === undefined) return undefined;
    const a = addresses.get(id);
    if (!a) throw new Error(`no address for upload ${id}`);
    return a;
  };
  const m: ProviderMedia = {};
  const put = <K extends keyof ProviderMedia>(k: K, v: ProviderMedia[K] | undefined) => {
    if (v !== undefined) m[k] = v;
  };
  put("image", at(p.imageUpload));
  put("endImage", at(p.endImageUpload));
  if (p.refUploads?.length) m.refs = p.refUploads.map((id) => at(id)!);
  put("audio", at(p.audioUpload));
  put("video", at(p.videoUpload));
  return Object.keys(m).length ? m : undefined;
}

// ----- fal.any (contract A5; owner/fal-any.ts implements FalAnyJobs) --------------------------------

/** Any fal endpoint on the owner's own key: the owner-local gateway only (fal ToS 4(b)(2)). */
export const FAL_ANY_MODEL = "fal.any";

/** The params of a fal.any job after their shape check; `text`: every string of the input, for the prompt screen. */
export interface FalAnyShaped {
  falEndpoint: string;
  falInput: Record<string, unknown>;
  text: string;
}

/** What a fal.any job is, before anything is held: from the endpoint's schema and fal's estimate. */
export interface FalAnyPlan {
  endpointId: string;
  kind: ModelKind;
  /** fal's estimate at creditUsd ×1. */
  credits: number;
  totalUsd: number;
  units: number;
  unit: string;
  /** The partner whose terms apply too (Veo → google…); null for fal's own and open models. */
  ownerTerms: string | null;
  /** The top-level file fields and their upload ids; fileKind null takes any upload kind. */
  files: Array<{ field: string; ids: string[]; fileKind: "image" | "audio" | "video" | null }>;
}

export interface FalAnyJobs {
  /** The params' shape (endpoint id pattern, falInput ≤ 64 KB, no control or bidi characters): JobError invalid_params. */
  shape(raw: unknown): FalAnyShaped;
  /** The schema check and fal's price: JobError invalid_params / fal_unpriced / fal_unavailable. Never calls the queue. */
  prepare(p: FalAnyShaped): Promise<FalAnyPlan>;
}

/**
 * The logical model of one fal.any job: one fal offering at fal's own estimate (no markup), its partner's
 * terms, owner-local only. Built per job (and from the job row on poll: the kind is params.falKind), never
 * in the registry: the normal gateway does not know it.
 */
export function falAnyModel(p: JobParams, price: { credits: number; totalUsd: number; ownerTerms: string | null } = { credits: 0, totalUsd: 0, ownerTerms: null }): LogicalModel {
  const endpoint = p.falEndpoint ?? "";
  return {
    id: FAL_ANY_MODEL,
    title: `fal · ${endpoint}`,
    kind: p.falKind ?? "image",
    tier: "mid",
    family: FAL_ANY_MODEL,
    variant: endpoint,
    credits: price.credits,
    durationSec: null,
    pricing: { unit: "job", creditsPerUnit: price.credits, minCredits: price.credits, maxUnits: 1, usdPerUnit: price.totalUsd },
    inputs: {},
    unverified: true,
    retireAt: null,
    retireAtMs: null,
    ownerLocalOnly: true,
    enabled: true,
    licence: "provider-terms",
    attribution: null,
    analogueApiUsd: null,
    substitutes: [],
    offerings: [{ provider: "fal", providerModel: endpoint, weights: "api", serverRegion: null, estCostUsd: price.totalUsd, priority: 1, licence: "provider-terms", ownerTerms: price.ownerTerms }],
  };
}

/**
 * The request body of a fal.any job: falInput as the owner sent it, each upload id of a top-level file
 * field replaced by its address (the input check refuses upload ids anywhere else). Built at submit, never stored.
 */
export function falBody(input: Record<string, unknown>, addresses: ReadonlyMap<string, string> | null): Record<string, unknown> {
  const at = (v: unknown): unknown => {
    if (typeof v !== "string" || !UPLOAD_ID.test(v)) return v;
    const a = addresses?.get(v);
    if (!a) throw new Error(`no address for upload ${v}`);
    return a;
  };
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, Array.isArray(v) && v.length && v.every((x) => typeof x === "string" && UPLOAD_ID.test(x)) ? v.map(at) : at(v)]));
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

/** The longest length any model takes (music; videos stop at 20 s in their own inputs). */
export const MAX_DURATION_SEC = 300;
/** An upload id of POST /v1/uploads. */
export const UPLOAD_ID = /^upl_[A-Za-z0-9_-]{8,64}$/;
/** A setting's value (resolution, quality, voice, language): checked against the model's list. */
const SETTING = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;

/** Each job param and the model input it needs (contract A3); null: a flag every model takes. */
export const PARAM_INPUTS: Readonly<Record<string, keyof ModelInputs | null>> = {
  prompt: "prompt",
  negativePrompt: "negative",
  durationSec: "durationSec",
  aspectRatio: "aspect",
  seed: "seed",
  resolution: "resolution",
  quality: "quality",
  generateAudio: "generateAudio",
  numImages: "numImages",
  voice: "voice",
  language: "language",
  instrumental: "instrumental",
  imageUpload: "image",
  endImageUpload: "endImage",
  refUploads: "refs",
  audioUpload: "audio",
  videoUpload: "video",
  textInPrompt: null,
};
const UPLOAD_PARAMS = ["imageUpload", "endImageUpload", "audioUpload", "videoUpload"] as const;

/** Whether a job carries uploaded media (resolved to provider addresses before submit). */
export const hasUploads = (p: JobParams): boolean => UPLOAD_PARAMS.some((k) => p[k] !== undefined) || (p.refUploads?.length ?? 0) > 0;

/**
 * The params of a job: shapeParams, then what the model takes (validateFor); without a model the prompt
 * is required (every model of contract v1 had one). Errors are invalid_params with `field` naming the param.
 */
export function validateParams(raw: unknown, model?: LogicalModel): JobParams {
  const out = shapeParams(raw);
  if (!model && !out.prompt) throw new JobError("invalid_params", "prompt is required", { field: "prompt" });
  return model ? validateFor(model, out) : out;
}

/** The shape of the params, whatever the model: known names only, types and global bounds (an image-to-3D job has no prompt). */
export function shapeParams(raw: unknown): JobParams {
  const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const bad = (msg: string, field?: string): never => {
    throw new JobError("invalid_params", msg, field ? { field } : {});
  };
  if (!p) return bad("params must be an object");
  for (const k of Object.keys(p)) {
    if (k === "imageUrl") bad("imageUrl is not taken any more: upload the image (POST /v1/uploads) and send its id as imageUpload", k);
    if (!(k in PARAM_INPUTS)) bad(`${k} is not a job param (known: ${Object.keys(PARAM_INPUTS).join(", ")})`, k);
  }
  const prompt = p.prompt === undefined ? "" : p.prompt;
  if (typeof prompt !== "string") bad("prompt must be a string", "prompt");
  if ((prompt as string).length > 4000) bad("prompt is longer than 4000 characters", "prompt");
  if (PROMPT_CONTROL.test(prompt as string)) bad("prompt holds control characters (only tab and line breaks are allowed)", "prompt");
  const out: JobParams = { prompt: (prompt as string).trim() };
  if (p.negativePrompt !== undefined) {
    if (typeof p.negativePrompt !== "string" || p.negativePrompt.length > 2000) bad("negativePrompt must be a string up to 2000 characters", "negativePrompt");
    if (PROMPT_CONTROL.test(p.negativePrompt as string)) bad("negativePrompt holds control characters (only tab and line breaks are allowed)", "negativePrompt");
    out.negativePrompt = p.negativePrompt as string;
  }
  if (p.durationSec !== undefined) {
    if (typeof p.durationSec !== "number" || !(p.durationSec > 0 && p.durationSec <= MAX_DURATION_SEC)) bad(`durationSec must be in (0, ${MAX_DURATION_SEC}]`, "durationSec");
    out.durationSec = p.durationSec as number;
  }
  if (p.aspectRatio !== undefined) {
    if (typeof p.aspectRatio !== "string" || !ASPECTS.has(p.aspectRatio)) bad(`aspectRatio must be one of ${[...ASPECTS].join(", ")}`, "aspectRatio");
    out.aspectRatio = p.aspectRatio as string;
  }
  if (p.seed !== undefined) {
    if (typeof p.seed !== "number" || !Number.isSafeInteger(p.seed) || p.seed < 0) bad("seed must be a non-negative integer", "seed");
    out.seed = p.seed as number;
  }
  for (const k of ["resolution", "quality", "voice", "language"] as const) {
    if (p[k] === undefined) continue;
    if (typeof p[k] !== "string" || !SETTING.test(p[k] as string)) bad(`${k} must be a short name (letters, digits, . _ - and spaces)`, k);
    out[k] = p[k] as string;
  }
  for (const k of ["generateAudio", "instrumental"] as const) {
    if (p[k] === undefined) continue;
    if (typeof p[k] !== "boolean") bad(`${k} must be true or false`, k);
    out[k] = p[k] as boolean;
  }
  if (p.numImages !== undefined) {
    if (typeof p.numImages !== "number" || !Number.isInteger(p.numImages) || p.numImages < 1 || p.numImages > 8) bad("numImages must be an integer 1..8", "numImages");
    out.numImages = p.numImages as number;
  }
  for (const k of UPLOAD_PARAMS) {
    if (p[k] === undefined) continue;
    if (typeof p[k] !== "string" || !UPLOAD_ID.test(p[k] as string)) bad(`${k} must be an upload id (upl_…) from POST /v1/uploads`, k);
    out[k] = p[k] as string;
  }
  if (p.refUploads !== undefined) {
    const refs = p.refUploads;
    if (!Array.isArray(refs) || refs.length > 16 || refs.some((x) => typeof x !== "string" || !UPLOAD_ID.test(x))) bad("refUploads must be a list of up to 16 upload ids (upl_…)", "refUploads");
    if (new Set(refs as string[]).size !== (refs as string[]).length) bad("refUploads lists an upload twice", "refUploads");
    if ((refs as string[]).length) out.refUploads = [...(refs as string[])];
  }
  if (p.textInPrompt !== undefined) out.textInPrompt = p.textInPrompt === true;
  return out;
}

/**
 * What one model takes (contract A3): a param whose input the model lacks is refused, named in `field`
 * (never dropped); values must be in the model's lists and ranges; required media must be there; the
 * price table must offer the combination.
 */
export function validateFor(model: LogicalModel, p: JobParams): JobParams {
  const inp = model.inputs;
  const bad = (msg: string, field: string, extra: Record<string, unknown> = {}): never => {
    throw new JobError("invalid_params", msg, { field, ...extra });
  };
  for (const [param, input] of Object.entries(PARAM_INPUTS)) {
    const v = (p as unknown as Record<string, unknown>)[param];
    if (v === undefined || input === null || (param === "prompt" && v === "")) continue;
    if (!inp[input]) bad(`${model.id} does not take ${param}`, param, { model: model.id });
  }
  if (inp.prompt?.required && !p.prompt) bad("prompt is required", "prompt");
  if (inp.prompt && p.prompt.length > inp.prompt.max) bad(`${model.id} takes a prompt of up to ${inp.prompt.max} characters`, "prompt", { max: inp.prompt.max });
  if (inp.negative && p.negativePrompt !== undefined && p.negativePrompt.length > inp.negative.max) bad(`${model.id} takes a negative prompt of up to ${inp.negative.max} characters`, "negativePrompt");
  const d = inp.durationSec;
  if (d && p.durationSec !== undefined) {
    const extra = { maxDurationSec: d.max, minDurationSec: d.min, ...(d.values ? { values: d.values } : {}) };
    if (p.durationSec > d.max + 1e-9) {
      bad(model.pricing.unit === "job" ? `${model.id} makes clips up to ${d.max} s for ${model.credits} credits` : `${model.id} makes up to ${d.max} s`, "durationSec", extra);
    }
    if (p.durationSec < d.min - 1e-9) bad(`${model.id} makes at least ${d.min} s`, "durationSec", extra);
    if (d.values && !d.values.includes(p.durationSec)) bad(`${model.id} makes ${d.values.join(", ")} s`, "durationSec", extra);
  }
  const oneOf = (param: keyof JobParams, values: readonly string[] | undefined) => {
    const v = p[param];
    if (v !== undefined && values && !values.includes(v as string)) bad(`${param} of ${model.id} is one of ${values.join(", ")}`, param, { values });
  };
  oneOf("aspectRatio", inp.aspect?.values);
  oneOf("resolution", inp.resolution?.values);
  oneOf("quality", inp.quality?.values);
  oneOf("language", inp.language?.values);
  if (p.voice !== undefined && inp.voice) {
    if (inp.voice.values && !inp.voice.values.includes(p.voice) && !inp.voice.free) bad(`voice of ${model.id} is one of ${inp.voice.values.join(", ")}`, "voice", { values: inp.voice.values });
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(p.voice)) bad("voice is a voice id: letters, digits, _ and -", "voice");
  }
  if (p.numImages !== undefined && inp.numImages && p.numImages > inp.numImages.max) bad(`${model.id} makes up to ${inp.numImages.max} images per job`, "numImages", { max: inp.numImages.max });
  if (p.refUploads && inp.refs && p.refUploads.length > inp.refs.max) bad(`${model.id} takes up to ${inp.refs.max} references`, "refUploads", { max: inp.refs.max });
  if (inp.image?.required && !p.imageUpload) bad(`${model.id} needs an image: imageUpload`, "imageUpload");
  if (inp.endImage?.required && !p.endImageUpload) bad(`${model.id} needs a last frame: endImageUpload`, "endImageUpload");
  if (inp.audio?.required && !p.audioUpload) bad(`${model.id} needs audio: audioUpload`, "audioUpload");
  if (inp.video?.required && !p.videoUpload) bad(`${model.id} needs a video: videoUpload`, "videoUpload");
  try {
    priceFor(model, p);
  } catch (e) {
    if (e instanceof PriceError) bad(e.message, e.field);
    throw e;
  }
  return p;
}

/**
 * Tie the request to the price: the defaults the price assumed become explicit params (the length,
 * resolution, quality, sound, image count, aspect where the model has a default), so providers never
 * fall back to defaults of their own (Veo would make 8 s). The result has a fixed key order: it is
 * stored and compared for idempotent replays. Idempotent: fitParams(m, fitParams(m, p)) equals it.
 */
export function fitParams(model: LogicalModel, p: JobParams): JobParams {
  const inp = model.inputs;
  const out: JobParams = { prompt: p.prompt };
  if (p.negativePrompt !== undefined) out.negativePrompt = p.negativePrompt;
  const durationSec = inp.durationSec ? (p.durationSec ?? inp.durationSec.default) : undefined;
  if (durationSec !== undefined) out.durationSec = durationSec;
  const aspect = p.aspectRatio ?? inp.aspect?.default;
  if (aspect !== undefined) out.aspectRatio = aspect;
  if (p.seed !== undefined) out.seed = p.seed;
  const resolution = p.resolution ?? inp.resolution?.default;
  if (resolution !== undefined) out.resolution = resolution;
  const quality = p.quality ?? inp.quality?.default;
  if (quality !== undefined) out.quality = quality;
  const generateAudio = p.generateAudio ?? inp.generateAudio?.default;
  if (generateAudio !== undefined) out.generateAudio = generateAudio;
  const numImages = p.numImages ?? (inp.numImages ? 1 : undefined);
  if (numImages !== undefined) out.numImages = numImages;
  if (p.voice !== undefined) out.voice = p.voice;
  if (p.language !== undefined) out.language = p.language;
  if (p.instrumental !== undefined) out.instrumental = p.instrumental;
  for (const k of UPLOAD_PARAMS) if (p[k] !== undefined) out[k] = p[k];
  if (p.refUploads?.length) out.refUploads = [...p.refUploads];
  if (p.imageUrl !== undefined) out.imageUrl = p.imageUrl;
  if (p.textInPrompt !== undefined) out.textInPrompt = p.textInPrompt;
  return out;
}

/**
 * The params of a job on another model (a substitute), or null when that model cannot make it: the
 * content (prompt, media, image count, voice, language, instrumental) must be taken as it is; settings
 * it does not take (negative prompt, seed, aspect, resolution, quality, sound) give way to its own
 * defaults; the length moves into its range (a shorter clip, never a longer one than it makes).
 */
export function adaptParams(p: JobParams, m: LogicalModel): JobParams | null {
  const inp = m.inputs;
  if (p.prompt && (!inp.prompt || p.prompt.length > inp.prompt.max)) return null;
  const out: JobParams = { prompt: inp.prompt ? p.prompt : "" };
  if (p.negativePrompt !== undefined && inp.negative && p.negativePrompt.length <= inp.negative.max) out.negativePrompt = p.negativePrompt;
  const d = inp.durationSec;
  if (d) {
    let want = Math.min(Math.max(p.durationSec ?? d.default, d.min), d.max);
    if (d.values) want = [...d.values].sort((a, b) => a - b).find((v) => v >= want - 1e-9) ?? Math.max(...d.values);
    out.durationSec = want;
  }
  if (p.aspectRatio !== undefined && inp.aspect?.values.includes(p.aspectRatio)) out.aspectRatio = p.aspectRatio;
  if (p.seed !== undefined && inp.seed) out.seed = p.seed;
  if (p.resolution !== undefined && inp.resolution?.values.includes(p.resolution)) out.resolution = p.resolution;
  if (p.quality !== undefined && inp.quality?.values.includes(p.quality)) out.quality = p.quality;
  if (p.generateAudio !== undefined && inp.generateAudio) out.generateAudio = p.generateAudio;
  if (p.numImages !== undefined && p.numImages > 1 && !(inp.numImages && inp.numImages.max >= p.numImages)) return null;
  if (p.numImages !== undefined && inp.numImages) out.numImages = p.numImages;
  if (p.voice !== undefined) {
    if (!inp.voice || (inp.voice.values && !inp.voice.values.includes(p.voice) && !inp.voice.free)) return null;
    out.voice = p.voice;
  }
  if (p.language !== undefined) {
    if (!inp.language?.values.includes(p.language)) return null;
    out.language = p.language;
  }
  if (p.instrumental === true && !inp.instrumental) return null;
  if (p.instrumental !== undefined && inp.instrumental) out.instrumental = p.instrumental;
  const media: Array<[(typeof UPLOAD_PARAMS)[number], keyof ModelInputs]> = [
    ["imageUpload", "image"],
    ["endImageUpload", "endImage"],
    ["audioUpload", "audio"],
    ["videoUpload", "video"],
  ];
  for (const [k, input] of media) {
    if (p[k] === undefined) continue;
    if (!inp[input]) return null;
    out[k] = p[k];
  }
  if (p.refUploads?.length) {
    if (!inp.refs || inp.refs.max < p.refUploads.length) return null;
    out.refUploads = [...p.refUploads];
  }
  if (inp.image?.required && !out.imageUpload) return null;
  if (inp.endImage?.required && !out.endImageUpload) return null;
  if (inp.audio?.required && !out.audioUpload) return null;
  if (inp.video?.required && !out.videoUpload) return null;
  if (p.imageUrl !== undefined) out.imageUrl = p.imageUrl; // jobs stored before contract A3
  if (p.textInPrompt !== undefined) out.textInPrompt = p.textInPrompt;
  const fitted = fitParams(m, out);
  try {
    priceFor(m, fitted);
  } catch {
    return null;
  }
  return fitted;
}

/** What the serving model gets: the job's own params on its model, adapted ones on a substitute. */
export function servedParams(p: JobParams, served: LogicalModel | undefined): JobParams {
  // fal.any has no substitute and no inputs list: its params are what it sends.
  if (!served || p.falEndpoint !== undefined) return p;
  return adaptParams(p, served) ?? p;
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

  /**
   * The price line at the default inputs (the catalogue) or for given params: «оптом $X · у нас N кр.»
   * — the wholesale price of these units at the reference API offering (own models: the API analogue).
   */
  quote(model: LogicalModel, params?: JobParams): Quote {
    const price = priceFor(model, params ?? {});
    const ourUsd = price.credits * this.d.registry.creditUsd;
    const wholesaleUsd = model.tier === "own" ? null : price.wholesaleUsd;
    const display =
      wholesaleUsd !== null
        ? `оптом ${usd(wholesaleUsd)} · у нас ${price.credits} кр. (≈ ${usd(ourUsd)})`
        : `у нас ${price.credits} кр. (≈ ${usd(ourUsd)})${model.analogueApiUsd ? ` · похожая модель по API ≈ ${usd(model.analogueApiUsd[0])}–${usd(model.analogueApiUsd[1]).slice(1)}` : ""}`;
    return {
      model: model.id,
      title: model.title,
      kind: model.kind,
      tier: model.tier,
      credits: price.credits,
      ourUsd,
      wholesaleUsd,
      analogueApiUsd: model.analogueApiUsd,
      display,
      attribution: model.attribution,
    };
  }

  /** Shown and served here: not retired (the injected clock), owner-local-only models only on the owner's gateway. */
  visible(model: LogicalModel): boolean {
    if (model.retireAtMs !== null && this.now() >= model.retireAtMs) return false;
    return !model.ownerLocalOnly || this.d.ownerLocal === true;
  }

  /**
   * The route for a request. `params` (fitted to `model`): every model is priced for them — the
   * requested one as they are, a substitute for its adapted params (one that cannot take them, or would
   * cost more, is skipped); without params the catalogue prices (default inputs) apply.
   */
  plan(model: LogicalModel, location: RouteRequest, allowSubstitute: boolean | string = true, params?: JobParams): RoutePlan {
    const priceOn = params
      ? (m: LogicalModel) => {
          if (!this.visible(m)) return null;
          const sp = m.id === model.id ? params : adaptParams(params, m);
          if (!sp) return null;
          return { credits: priceFor(m, sp).credits, costUsd: (o: Offering) => offeringCostUsd(m, o, sp) };
        }
      : (m: LogicalModel) => (this.visible(m) ? { credits: m.credits, costUsd: (o: Offering) => o.estCostUsd } : null);
    // A job with uploads goes only to adapters that place uploaded media (never a silent drop of the input),
    // a fal.any job only to one that sends its body as it is.
    const media = !!params && hasUploads(params);
    const passthrough = params?.falEndpoint !== undefined;
    const adapters = new Set([...this.d.adapters].filter(([, a]) => (!media || a.media === true) && (!passthrough || a.passthrough === true)).map(([id]) => id));
    return planRoute(this.d.registry, model, location, { allowSubstitute, adapters, licence: this.d.licence, priceOn });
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
    if (input.model === FAL_ANY_MODEL) return this.createFalAny(input);
    const shaped = shapeParams(input.params);
    if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new JobError("invalid_params", "Idempotency-Key (1-200 characters) is required");
    const model = this.d.registry.models.get(input.model);
    if (!model) throw new JobError("unknown_model", `unknown model ${input.model}`);
    const db = this.d.db;
    // The replay first: a retry of a job that runs must find it even after the model's retireAt day or a
    // change of its price table — unknown_model / invalid_params are not-started codes, so the app would
    // give back the allowance of a job that is charged.
    const prior = await db.get<JobRow>("SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?", [input.userId, input.idempotencyKey]);
    if (prior) return this.replay(prior, input.model, fitParams(model, shaped));
    // Retired models and owner-local-only models elsewhere do not exist for this gateway.
    if (!this.visible(model)) throw new JobError("unknown_model", `unknown model ${input.model}`);
    const params = fitParams(model, validateFor(model, shaped));
    // Uploaded media are resolved (owner, type, moderation) before any provider sees them.
    const uploads = hasUploads(params) ? (this.d.uploads ?? null) : null;
    if (hasUploads(params) && !uploads) {
      throw new JobError("invalid_params", "uploaded media are not taken by this gateway (no upload store: GATEWAY_UPLOAD_DIR)", { field: UPLOAD_PARAMS.find((k) => params[k] !== undefined) ?? "refUploads" });
    }
    // E22.6: an account on hold gets nothing new; the free prompt screen (prompt and negative prompt)
    // runs first, the external moderator (paid per call) after the free checks below; both before
    // anything is reserved (a refused prompt never becomes a job row).
    const screenInput = { userId: input.userId, model: model.id, kind: model.kind, prompt: params.prompt, negativePrompt: params.negativePrompt ?? null };
    if (this.d.moderation) {
      await this.d.moderation.assertNotHeld(input.userId);
      await this.d.moderation.screenLocal(screenInput);
    }
    // The caller's own uploads, alive, of the right kind (and inline-sized on the owner's gateway): free checks first.
    const refs = uploads ? await uploads.lookup(input.userId, params) : [];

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
    // The input screen before any provider sees a file: the hash list again (it may have grown), the media moderator once per file.
    if (uploads && refs.length) await uploads.screen(input.userId, refs, { model: model.id, kind: model.kind });

    const plan = this.plan(model, input.location, substitute ?? false, params);
    if (!plan.served || plan.servedCredits === null) {
      await db.tx((q) => this.logRoutes(q, plan.decisions, input.location, null));
      const substitutes = this.availableSubstitutes(model, input.location, params);
      throw new JobError("no_route", `no provider may serve ${model.id} for this request`, {
        reasons: plan.decisions.filter((d) => d.model === model.id).map((d) => ({ provider: d.provider, reason: d.reason, basis: d.route.basis })),
        substitutes,
      });
    }
    const served = plan.served;
    // priceFor(served model, its params): what the creator saw before launch and what is reserved.
    const price = plan.servedCredits;
    // The price the client showed is a ceiling: a dearer route is refused here, before the reserve (no job row).
    if (typeof input.maxCredits === "number" && price > input.maxCredits) {
      throw new JobError("price_changed", `${served.id} costs ${price} credits now, more than the ${input.maxCredits} the client agreed to`, { price, maxCredits: input.maxCredits, model: served.id });
    }
    // The provider addresses of the uploads (a signed link or a data URI): built before the hold, never stored.
    const addresses = uploads && refs.length ? await uploads.addresses(refs) : null;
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
          [jobId, input.userId, model.id, served.id, JSON.stringify(params), price, input.idempotencyKey, Math.max(1, Math.floor(input.attempt ?? 1)), input.regenerationOf ?? null, now, now],
        );
        const res = await this.d.ledger.reserve({ userId: input.userId, amount: price, idempotencyKey: `job:${jobId}`, jobId, meta: { model: served.id } });
        await q.run("UPDATE jobs SET reservation_id = ? WHERE id = ?", [res.id, jobId]);
        await this.logRoutes(q, plan.decisions, input.location, jobId);
        return toJob(await this.mustGet(q, jobId));
      });
    } catch (e) {
      if (e instanceof LedgerError && e.code === "insufficient_credits") {
        throw new JobError("insufficient_credits", e.message, { ...e.details, price, model: served.id });
      }
      throw e;
    }
    if (job.id !== jobId) return job; // a concurrent duplicate won the race
    return this.submit(job, plan, addresses);
  }

  /**
   * A fal.any job (contract A5, owner-local only): idempotent replay → FAL_KEY (503 fal_not_configured) →
   * shape → hold and prompt screen over every text of the input → region → cooldown → the endpoint's schema
   * (404 fal_not_found when fal does not list it) and fal's estimate (platform calls,
   * never the queue) → the uploads of its file fields (the caller's own, alive, of the field's kind) →
   * external moderator → input screen → route (fal, the partner's terms) → maxCredits (409 before the
   * hold) → job row and reservation → submit with the body as the owner sent it (uploads as addresses).
   */
  private async createFalAny(input: CreateJobInput): Promise<Job> {
    // The normal gateway does not know fal.any at all (fal ToS 4(b)(2)).
    if (this.d.ownerLocal !== true) throw new JobError("unknown_model", `unknown model ${input.model}`);
    if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new JobError("invalid_params", "Idempotency-Key (1-200 characters) is required");
    if (input.allowSubstitute) throw new JobError("invalid_params", `${FAL_ANY_MODEL} has no substitutes`, { substitutes: [] });
    const db = this.d.db;
    // The replay before anything that may change between two tries (the key, fal's catalogue): the params
    // as they were sent (shaping keeps falInput as it is).
    const prior = await db.get<JobRow>("SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?", [input.userId, input.idempotencyKey]);
    const raw = input.params && typeof input.params === "object" && !Array.isArray(input.params) ? (input.params as Record<string, unknown>) : {};
    if (prior) return this.replayFal(prior, { falEndpoint: raw.falEndpoint, falInput: raw.falInput });
    const fal = this.d.falAny;
    if (!fal) throw new JobError("fal_not_configured", `${FAL_ANY_MODEL} needs FAL_KEY on the owner's gateway`);
    const shaped = fal.shape(input.params);
    const screenInput = { userId: input.userId, model: FAL_ANY_MODEL, kind: "any", prompt: shaped.text, negativePrompt: null };
    if (this.d.moderation) {
      await this.d.moderation.assertNotHeld(input.userId);
      await this.d.moderation.screenLocal(screenInput);
    }
    const closed = isClosedRequest(this.d.registry, input.location);
    if (closed.closed) throw new JobError("region_closed", "no cloud service for this territory", { by: closed.by });
    await this.checkModerationCooldown(input.userId);
    const prepared = await fal.prepare(shaped);
    const params: JobParams = {
      prompt: typeof shaped.falInput.prompt === "string" ? shaped.falInput.prompt.trim().slice(0, 4000) : "",
      falEndpoint: shaped.falEndpoint,
      falInput: shaped.falInput,
      falKind: prepared.kind,
    };
    const entries = prepared.files.flatMap((f) => f.ids.map((id) => ({ param: `falInput.${f.field}`, id, kind: f.fileKind })));
    const uploads = entries.length ? (this.d.uploads ?? null) : null;
    if (entries.length && !uploads?.lookupEntries) throw new JobError("invalid_params", "uploaded files are not taken by this gateway (no upload store)", { field: entries[0].param });
    const refs = uploads?.lookupEntries ? await uploads.lookupEntries(input.userId, entries) : [];
    if (this.d.moderation) await this.d.moderation.screenExternal({ ...screenInput, kind: prepared.kind });
    if (uploads && refs.length) await uploads.screen(input.userId, refs, { model: FAL_ANY_MODEL, kind: prepared.kind });

    const model = falAnyModel(params, prepared);
    const plan = this.plan(model, input.location, false, params);
    if (!plan.served || plan.servedCredits === null) {
      await db.tx((q) => this.logRoutes(q, plan.decisions, input.location, null));
      throw new JobError("no_route", `no provider may serve ${shaped.falEndpoint} for this request`, {
        reasons: plan.decisions.map((d) => ({ provider: d.provider, reason: d.reason, basis: d.route.basis })),
        substitutes: [],
      });
    }
    const price = plan.servedCredits;
    if (typeof input.maxCredits === "number" && price > input.maxCredits) {
      throw new JobError("price_changed", `${shaped.falEndpoint} costs ${price} credits now (fal's estimate $${prepared.totalUsd}), more than the ${input.maxCredits} the client agreed to`, {
        price,
        maxCredits: input.maxCredits,
        model: FAL_ANY_MODEL,
        totalUsd: prepared.totalUsd,
      });
    }
    const addresses = uploads && refs.length ? await uploads.addresses(refs) : null;
    const jobId = this.ids();
    const now = this.now();
    let job: Job;
    try {
      job = await db.tx(async (q) => {
        const again = await q.get<JobRow>(`SELECT * FROM jobs WHERE user_id = ? AND idempotency_key = ?${q.forUpdate}`, [input.userId, input.idempotencyKey]);
        if (again) return this.replayFal(again, shaped);
        await q.run(
          `INSERT INTO jobs (id, user_id, model, served_model, status, params, price_credits, idempotency_key, attempt, regeneration_of, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, 1, NULL, ?, ?)`,
          [jobId, input.userId, FAL_ANY_MODEL, FAL_ANY_MODEL, JSON.stringify(params), price, input.idempotencyKey, now, now],
        );
        const res = await this.d.ledger.reserve({ userId: input.userId, amount: price, idempotencyKey: `job:${jobId}`, jobId, meta: { model: FAL_ANY_MODEL, falEndpoint: shaped.falEndpoint } });
        await q.run("UPDATE jobs SET reservation_id = ? WHERE id = ?", [res.id, jobId]);
        await this.logRoutes(q, plan.decisions, input.location, jobId);
        return toJob(await this.mustGet(q, jobId));
      });
    } catch (e) {
      if (e instanceof LedgerError && e.code === "insufficient_credits") throw new JobError("insufficient_credits", e.message, { ...e.details, price, model: FAL_ANY_MODEL });
      throw e;
    }
    if (job.id !== jobId) return job;
    return this.submit(job, plan, addresses);
  }

  /** The same Idempotency-Key again: the same fal.any job (endpoint and input as sent), else a conflict. */
  private replayFal(prior: JobRow, sent: { falEndpoint: unknown; falInput: unknown }): Job {
    const p = JSON.parse(prior.params) as JobParams;
    if (prior.model !== FAL_ANY_MODEL || p.falEndpoint !== sent.falEndpoint || JSON.stringify(p.falInput) !== JSON.stringify(sent.falInput)) {
      throw new JobError("idempotency_conflict", "this Idempotency-Key was used for a different job", { jobId: prior.id });
    }
    return toJob(prior);
  }

  /** The logical model of a job row: the registry's, or fal.any's built from the row's params. */
  private modelOf(id: string, params: JobParams): LogicalModel | undefined {
    return id === FAL_ANY_MODEL ? falAnyModel(params) : this.d.registry.models.get(id);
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

  /** Substitutes that could serve this job here, each priced for its own params (never dearer than the job). */
  private availableSubstitutes(model: LogicalModel, location: RouteRequest, params: JobParams): Array<{ model: string; credits: number; note: string }> {
    const out: Array<{ model: string; credits: number; note: string }> = [];
    const ceiling = priceFor(model, params).credits;
    for (const id of model.substitutes) {
      const sub = this.d.registry.models.get(id);
      const sp = sub ? adaptParams(params, sub) : null;
      if (!sub || !sp) continue;
      const plan = this.plan(sub, location, false, sp);
      if (plan.served && plan.servedCredits !== null && plan.servedCredits <= ceiling) out.push({ model: sub.id, credits: plan.servedCredits, note: substitutionText(model, sub, plan.servedCredits) });
    }
    return out;
  }

  private async submit(job: Job, plan: RoutePlan, addresses: ReadonlyMap<string, string> | null = null): Promise<Job> {
    const db = this.d.db;
    const attempts: Array<{ provider: string; result: string }> = [];
    for (const c of plan.candidates) {
      const adapter = this.d.adapters.get(c.offering.provider);
      if (!adapter) continue;
      // A fal.any body goes only to an adapter that sends it as it is (checked before any budget is held).
      if (job.params.falEndpoint !== undefined && adapter.passthrough !== true) continue;
      const est = usdToMicros(c.estCostUsd);
      const budget = await db.tx((q) => this.d.limits.tryReserve(q, c.offering.provider, est));
      if (!budget.ok) {
        attempts.push({ provider: c.offering.provider, result: "daily_limit" });
        continue;
      }
      const params = servedParams(job.params, c.model);
      const media = addresses ? mediaFor(params, addresses) : undefined;
      const passthrough = params.falInput ? falBody(params.falInput, addresses) : undefined;
      const input: ProviderJobInput = { jobId: job.id, kind: c.model.kind, providerModel: c.offering.providerModel, params, ...(media ? { media } : {}), ...(passthrough ? { passthrough } : {}) };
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
        substitutionNote: c.substitutedFrom ? substitutionText(plan.requested, c.model, job.priceCredits) : null,
        routeSnapshot: decision?.route.snapshotId ?? null,
        ownerTermsSnapshot: decision?.ownerRoute?.snapshotId ?? null,
        priceCredits: job.priceCredits,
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
    const params = JSON.parse(row.params) as JobParams;
    const model = this.modelOf(row.served_model ?? row.model, params);
    return { jobId: row.id, kind: model?.kind ?? "video", providerModel: row.provider_model ?? "", params: servedParams(params, model) };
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
    const family = kind === "video" ? "video/" : kind === "image" ? "image/" : kind === "voice" || kind === "music" || kind === "sfx" ? "audio/" : kind === "3d" ? "model/" : null;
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
      const model = this.modelOf(row.served_model ?? row.model, job.params);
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
/** Text (д) of note 23 §2.5; `credits`: the substitute's price for this job (the catalogue price by default). */
export function substitutionText(requested: LogicalModel, served: LogicalModel, credits: number = served.credits): string {
  const where = served.tier === "own" ? " на наших серверах" : "";
  return `Модель ${requested.title} через Gargona в вашем регионе недоступна: её поставщик не обслуживает пользователей, которые там находятся. Похожий результат даст ${served.title}${where} — ${credits} кр. В паспорте клипа будет отметка о замене.`;
}
