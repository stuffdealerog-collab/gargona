/**
 * One interface for every generation provider (fal, BytePlus ModelArk, Google Gemini API, RunPod
 * Serverless, mocks). The job service submits, polls and maps the outcome; the router never sees
 * provider-specific shapes.
 */
import type { ModelKind } from "../registry/types.ts";

/**
 * A job's params (contract v1 + A3). The job service validates them against the model's inputs (a
 * param the model does not take is refused, never dropped) and fills the defaults the price assumed,
 * so every adapter sends explicit values. Upload ids (`upl_…`, POST /v1/uploads) stay ids here (they are
 * what the job row keeps); their provider-readable addresses come in ProviderJobInput.media at submit.
 */
export interface JobParams {
  /** The prompt, or the text a voice model speaks ("" for models without a prompt input: image-to-3D). */
  prompt: string;
  negativePrompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  seed?: number;
  resolution?: string;
  quality?: string;
  generateAudio?: boolean;
  numImages?: number;
  voice?: string;
  language?: string;
  instrumental?: boolean;
  imageUpload?: string;
  endImageUpload?: string;
  refUploads?: string[];
  audioUpload?: string;
  videoUpload?: string;
  /** Legacy (contract v1): never accepted from clients any more (inputs are moderated uploads); kept for adapters' own tests. */
  imageUrl?: string;
  /** The prompt asks for text in the frame: "garbled text" becomes an auto-refund code (04 §6.2). */
  textInPrompt?: boolean;
  /**
   * fal.any only (the owner-local gateway, contract A5): the fal endpoint, its input as the owner sent it
   * (file fields hold upload ids) and the kind of its output (set by the gateway from the endpoint's schema,
   * never by the client). No other model takes them (400 invalid_params).
   */
  falEndpoint?: string;
  falInput?: Record<string, unknown>;
  falKind?: ModelKind;
}

/**
 * The uploaded inputs of one submit, as addresses the provider reads: a signed URL on the gateway (≤ 1 h)
 * or a data URI (the owner-local gateway). Built at submit only, never stored: a signature never reaches a
 * job row, a log line or a job view. An adapter must place every one of them or refuse the job.
 */
export interface ProviderMedia {
  image?: string;
  endImage?: string;
  refs?: string[];
  audio?: string;
  video?: string;
}

export interface ProviderJobInput {
  jobId: string;
  kind: ModelKind;
  /** The provider's own model or endpoint id from the registry offering. */
  providerModel: string;
  params: JobParams;
  /** Submit only (absent on poll and cancel): the addresses of the job's uploads (params.imageUpload…). */
  media?: ProviderMedia;
  /**
   * Submit only, fal.any: the request body as it is — params.falInput with its upload ids replaced by
   * their addresses. Built at submit, never stored; only an adapter with `passthrough` takes it.
   */
  passthrough?: Record<string, unknown>;
}

export interface JobOutput {
  url: string;
  mime: string;
  bytes?: number;
  /** Measured length (ffprobe of the delivered file, media/probe.ts). Adapters never copy the requested length here. */
  durationSec?: number;
  width?: number;
  height?: number;
  /** Set when the gateway measured the file itself (durationSec, streams) before settling. */
  measured?: "ffprobe";
}

/**
 * Technical failures of the narrow auto-refund list (03, 04 §6.2) that a provider can report, plus
 * `canceled`: the provider stopped the job (after our cancel request; unrequested it counts as a
 * provider error).
 */
export type ProviderFailure = "provider_error" | "timeout" | "rejected" | "content_blocked" | "canceled";

export type ProviderPoll =
  | { status: "running" }
  | { status: "succeeded"; output: JobOutput | null; costUsd?: number }
  | { status: "failed"; error: ProviderFailure; message?: string; costUsd?: number };

/**
 * What a provider answered to a cancel request. Only `canceled` is a confirmation that nothing more
 * will be billed: then the job's spend reservation is settled with `costUsd` (the estimate when the
 * provider does not say) and the credits come back. `requested` (accepted, not confirmed — the job may
 * still finish and bill) and `not_cancelable` (already running past the point of cancel, or done) keep
 * everything reserved until a later poll settles the job with the cost the provider reports.
 */
export type CancelResult = { status: "canceled"; costUsd?: number } | { status: "requested" } | { status: "not_cancelable" };

/**
 * `content_blocked`: the provider's moderation refused the request itself (a 4xx whose body names a
 * content-policy reason). Unlike `rejected`, the job does not fall through to the next provider:
 * shopping a refused prompt around our providers would only spread the refusal over our accounts.
 */
export type ProviderErrorCode = "not_configured" | "unavailable" | "rejected" | "rate_limited" | "bad_response" | "content_blocked";

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider: string;
  constructor(provider: string, code: ProviderErrorCode, message: string) {
    super(`${provider}: ${message}`);
    this.provider = provider;
    this.code = code;
  }
}

export interface ProviderAdapter {
  readonly id: string;
  /** The adapter places uploaded media (ProviderJobInput.media); a job with uploads never routes to one without. */
  readonly media?: boolean;
  /** The adapter sends ProviderJobInput.passthrough as the request body (fal: fal.any); a fal.any job never routes to one without. */
  readonly passthrough?: boolean;
  submit(input: ProviderJobInput): Promise<{ providerJobId: string }>;
  poll(providerJobId: string, input: ProviderJobInput): Promise<ProviderPoll>;
  /** Throws ProviderError when the request did not get through (treated like `requested`). */
  cancel?(providerJobId: string, input: ProviderJobInput): Promise<CancelResult>;
}

/** Settings shared by the HTTP adapters. Live calls need `live: true` AND a key (GATEWAY_PROVIDERS=live). */
export interface HttpAdapterOptions {
  apiKey: string | null;
  live: boolean;
  fetch?: typeof fetch;
  /** Override the API base (tests, regional endpoints). */
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * The API key never travels further than the request header: a provider that echoes it in an error
 * body (or a proxy that puts it in a message) would otherwise carry it into job rows, the audit and the
 * logs. Every text an adapter keeps from a provider answer goes through this first.
 */
export function redactKey(text: string, apiKey: string | null | undefined): string {
  return apiKey && apiKey.length >= 4 ? text.split(apiKey).join("[redacted]") : text;
}

/**
 * Upload addresses never travel back out of a provider's answer: a signed gateway URL keeps its id and
 * loses its signature, a data URI loses its payload (a provider that echoes its input in an error would
 * otherwise put the signature in a job row or a log line). Run with redactKey, before any cut.
 */
export function redactMedia(text: string): string {
  return text
    .replace(/(\/v1\/uploads\/upl_[A-Za-z0-9_-]{8,64}\/)[^\s"'<>\\]+/g, "$1[signature]")
    .replace(/data:([a-z]+\/[a-z0-9.+-]+);base64,[A-Za-z0-9+/=_-]+/gi, "data:$1;base64,[…]");
}

/** Shared guard + JSON fetch for the HTTP adapters. */
export async function providerFetch(
  provider: string,
  opts: HttpAdapterOptions,
  url: string,
  init: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    headers: Record<string, string>;
    body?: unknown;
    allowEmpty?: boolean;
    /** Recognises the provider's moderation refusal in a 4xx body → ProviderError content_blocked. */
    moderation?: (text: string) => boolean;
    /** "error": an API that never redirects (fal's queue) — a redirect is refused, the key header never follows it. */
    redirect?: "follow" | "error" | "manual";
  },
): Promise<Record<string, unknown>> {
  if (!opts.live || !opts.apiKey) throw new ProviderError(provider, "not_configured", "live calls are off (set GATEWAY_PROVIDERS=live and the API key)");
  const f = opts.fetch ?? fetch;
  const safe = (text: string) => redactMedia(redactKey(text, opts.apiKey));
  let res: Response;
  try {
    res = await f(url, {
      method: init.method,
      headers: { accept: "application/json", ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      ...(init.redirect ? { redirect: init.redirect } : {}),
    });
  } catch (e) {
    throw new ProviderError(provider, "unavailable", safe(`request failed: ${(e as Error).message}`));
  }
  const text = await res.text();
  if (res.status === 429) throw new ProviderError(provider, "rate_limited", "rate limited");
  if (res.status >= 500) throw new ProviderError(provider, "unavailable", `HTTP ${res.status}`);
  if (res.status >= 400 && init.moderation?.(text)) throw new ProviderError(provider, "content_blocked", `HTTP ${res.status}: refused by the provider's moderation`);
  // Redact first, then cut: a key straddling the cut would otherwise lose its tail and escape the match.
  if (res.status >= 400) throw new ProviderError(provider, "rejected", `HTTP ${res.status}: ${safe(text).slice(0, 300)}`);
  if (init.allowEmpty && !text.trim()) return {};
  try {
    const json = JSON.parse(text) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) return json as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new ProviderError(provider, "bad_response", "response is not a JSON object");
}

/** Video jobs always carry their length (the job service fills it from the model's price). */
export function videoDuration(provider: string, input: ProviderJobInput): number {
  const d = input.params.durationSec;
  if (!d) throw new ProviderError(provider, "rejected", "a video job needs durationSec");
  return d;
}

export const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const asStr = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
