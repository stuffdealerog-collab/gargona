/**
 * One interface for every generation provider (fal, BytePlus ModelArk, Google Gemini API, RunPod
 * Serverless, mocks). The job service submits, polls and maps the outcome; the router never sees
 * provider-specific shapes.
 */
import type { ModelKind } from "../registry/types.ts";

export interface JobParams {
  prompt: string;
  negativePrompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  seed?: number;
  /** Image-to-video / edit input (an https URL the provider can fetch). */
  imageUrl?: string;
  /** The prompt asks for text in the frame: "garbled text" becomes an auto-refund code (04 §6.2). */
  textInPrompt?: boolean;
}

export interface ProviderJobInput {
  jobId: string;
  kind: ModelKind;
  /** The provider's own model or endpoint id from the registry offering. */
  providerModel: string;
  params: JobParams;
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
  const safe = (text: string) => redactKey(text, opts.apiKey);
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
