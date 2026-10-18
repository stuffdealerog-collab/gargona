/**
 * The blind judge's caller (note 17 §8.1 p. 1; plan 18 E1.3, step 2 of the worker protocol in
 * docs/generation-check.md): runs on the gateway's server next to check-generation, with the judge role's
 * token and the Messages API key from the environment (never from arguments, never in a log). One pass:
 *
 *   GET  <gateway>/v1/checks/blind?limit=N     checks that wait for the judge: { jobs: [{ jobId, since }] }
 *   GET  <gateway>/v1/jobs/:id/check           { status, request } — request is step 1's request.json
 *   POST <api>/v1/messages                     that body byte for byte: nothing added, removed or reordered
 *   POST <gateway>/v1/jobs/:id/check/blind     { answer } — the response as it came back (the gateway reads it
 *                                              with parseBlindAnswer in step 3) | { flagged } — a proxy that
 *                                              answered with the parsed { defect_frames } | { unavailable: true }
 *
 * The judge may only cancel a false positive, so no answer costs the creator nothing but the refund of an
 * unconfirmed signal: an API error, a 429 or an overload, a timeout or an unreadable reply posts
 * { unavailable: true } once for that job (keep-out, no refund) — never a retry storm. After a 429, an
 * overload or a server error the API is left alone until its retry-after (a minute by default); the other
 * jobs of the pass wait for the next pass, except those near the gateway's 24 h deadline (№314) or of an
 * unknown age, which get { unavailable: true } without a call. A key the API refuses (401, 403) is our
 * fault, not the clip's: nothing is posted, the worker says so and waits; the deadline rule still answers
 * before 24 h. Before paying for a call the request is checked against the blind contract
 * (core/blind-contract.ts: nothing that names a finding or a code), a Haiku model and a capped max_tokens;
 * a request that breaks any of them gets { unavailable: true } without a call.
 *
 * Every waiting check gets an answer before the deadline: a job is done only when the gateway took a post
 * (2xx) or says the check no longer waits (404, 409). A post the gateway did not take (down, 5xx) is kept and
 * sent again on the next passes, never with a second call to the model; a post it refuses (400, 422) or that
 * ran out of tries (MAX_POST_TRIES) is replaced by { unavailable: true }, and a refused { unavailable: true }
 * is tried again every stuckBackoffMs — never dropped. A check whose view cannot be read MAX_READ_FAILURES
 * passes in a row gets { unavailable: true } too. The listing is read deep enough to see past the checks
 * this worker already holds (at most LISTING_MAX), so a stuck head never starves the newer checks; at most
 * `limit` new checks are judged a pass.
 *
 * Network only through `fetch` (injectable for tests), redirects never followed (a 3xx would carry the key
 * or the token to another host); a base URL must be https or loopback, so a key never travels in clear. No
 * SDK: the body is already a Messages API request (core/blind-judge.ts).
 */
import { blindRequestProblems } from "../core/blind-contract.js";

export const BLIND_WORKER_VERSION = "blind-worker/1";

export const BLIND_WORKER_DEFAULTS = {
  apiBase: "https://api.anthropic.com",
  anthropicVersion: "2023-06-01",
  limit: 10,
  /** One Messages API call (a dozen small frames on Haiku: seconds; a minute is generous). */
  callTimeoutMs: 60_000,
  gatewayTimeoutMs: 15_000,
  /** After a 429, an overload or a 5xx without retry-after. */
  backoffMs: 60_000,
  /** After the API refused the key (401, 403): the owner has to fix it. */
  authBackoffMs: 15 * 60_000,
  /** A job waiting this long gets { unavailable: true } without a call while the API is backed off (the gateway decides at 24 h). */
  urgentAfterMs: 20 * 3600_000,
  /** A reply larger than this is not an answer of the schema (≈ 1 024 output tokens); read no further. */
  maxReplyBytes: 256 * 1024,
  /** A gateway reply larger than this is not one (a view of 12 frames is ≈ 0.5 MB, of 64 frames ≈ 3 MB). */
  maxViewBytes: 16 * 1024 * 1024,
  /** A refused { unavailable: true } (or one that ran out of tries) is sent again after this long. */
  stuckBackoffMs: 10 * 60_000,
  /** The largest max_tokens the worker pays for: an answer is a few labels and a sentence (step 1 asks 1 024). */
  maxTokens: 2048,
} as const;

/** Posts the gateway did not take are tried this many times (one per pass) before { unavailable: true } replaces them. */
export const MAX_POST_TRIES = 5;
/** A check whose view cannot be read this many passes in a row gets { unavailable: true }. */
export const MAX_READ_FAILURES = 3;
/** The listing is read this deep at most (the gateway's own cap, gateway/src/http/app.ts). */
export const LISTING_MAX = 200;
/** The only models the worker pays for (17 §9.1: Haiku for triage); a request for any other is never sent. */
export const BLIND_MODELS = /^claude-haiku-[a-z0-9-]+$/;

export type BlindPost = { answer: unknown } | { flagged: string[] } | { unavailable: true };

export type BlindOutcome =
  /** { answer } posted. */
  | "answered"
  /** { flagged } posted (a proxy answered with the parsed output). */
  | "flagged"
  /** { unavailable: true } posted. */
  | "unavailable"
  /** --dry-run: what would be sent was logged; no call, no post. */
  | "dry-run"
  /** Not waiting for the judge any more, or the API is backed off and the check is not near its deadline. */
  | "skipped"
  /** The payload is kept: the gateway did not take the post; sent again on a later pass. */
  | "queued"
  /** The gateway says the check no longer waits (404, 409): nothing more to send. */
  | "dropped"
  /** The API refused the key (nothing posted), or the gateway refused the judge token (the post is kept). */
  | "auth"
  /** The gateway's view of the job could not be read: tried again on the next pass ({ unavailable } after MAX_READ_FAILURES). */
  | "error";

export interface BlindJobResult {
  jobId: string;
  outcome: BlindOutcome;
  reason?: string;
}

export interface BlindPassResult {
  version: string;
  dryRun: boolean;
  listed: number;
  /** Listed checks this worker already answered or holds a post for: not read again (no result line). */
  known: number;
  results: BlindJobResult[];
  /** The listing failed (the gateway is down, the endpoint is missing, the token is refused). */
  error?: string;
}

export interface BlindWorkerConfig {
  /** The gateway's base URL, e.g. http://127.0.0.1:8790 (https or loopback only). */
  gatewayUrl: string;
  /** A bearer of GATEWAY_TOKENS with the role judge (or admin). */
  judgeToken: string;
  /** The Messages API key; not needed for a dry run. */
  apiKey?: string | null;
  apiBase?: string;
  anthropicVersion?: string;
  /** An anthropic-beta header, when a feature of the body still needs one. */
  anthropicBeta?: string | null;
  limit?: number;
  /** Lists and reads the jobs, logs what would be sent; no model call and no post. */
  dryRun?: boolean;
  /** Only these jobs (the owner's manual run; no listing). */
  jobs?: string[] | null;
  callTimeoutMs?: number;
  gatewayTimeoutMs?: number;
  backoffMs?: number;
  authBackoffMs?: number;
  urgentAfterMs?: number;
  maxReplyBytes?: number;
  maxViewBytes?: number;
  stuckBackoffMs?: number;
  maxTokens?: number;
  fetch?: typeof fetch;
  /** One redacted JSON line per event. */
  log?: (line: string) => void;
  now?: () => number;
}

export class BlindWorkerConfigError extends Error {}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** A base URL a secret may be sent to: https anywhere, http only on this machine. Trailing slashes dropped. */
export function safeBase(url: string, what: string): string {
  let u: URL;
  try {
    u = new URL(String(url || ""));
  } catch {
    throw new BlindWorkerConfigError(`${what}: not a URL`);
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.has(u.hostname))) throw new BlindWorkerConfigError(`${what}: https only (http only on 127.0.0.1 or localhost), got ${u.protocol}//${u.hostname}`);
  if (u.username || u.password) throw new BlindWorkerConfigError(`${what}: no credentials in the URL`);
  if (u.search || u.hash) throw new BlindWorkerConfigError(`${what}: no query or fragment`);
  return u.href.replace(/\/+$/, "");
}

/** Every secret and anything that looks like a key or a bearer, out of a log line. */
export function redact(text: string, secrets: Array<string | null | undefined>): string {
  let s = String(text);
  for (const k of secrets) if (k && k.length >= 6) s = s.split(k).join("[redacted]");
  return s.replace(/sk-ant-[A-Za-z0-9_-]{6,}/g, "sk-ant-[redacted]").replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[redacted]");
}

// ---------------------------------------------------------------- the raw request member

const WS = new Set([" ", "\n", "\r", "\t"]);
const skipWs = (s: string, i: number) => {
  while (i < s.length && WS.has(s[i])) i++;
  return i;
};
function skipString(s: string, i: number): number {
  for (i++; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === '"') return i + 1;
  }
  throw new Error("unterminated string");
}
function skipValue(s: string, i: number): number {
  const c = s[i];
  if (c === '"') return skipString(s, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '"') {
        i = skipString(s, i);
        continue;
      }
      if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    throw new Error("unterminated value");
  }
  while (i < s.length && !WS.has(s[i]) && s[i] !== "," && s[i] !== "}" && s[i] !== "]") i++;
  return i;
}

/**
 * The text of a top-level member of a JSON object, exactly as it stands in `text` (the last one when the
 * name repeats, as JSON.parse reads it); null when there is no such member or the text is not an object.
 * The request is forwarded from this slice, so the bytes the API gets are the bytes the gateway keeps.
 */
export function rawJsonMember(text: string, name: string): string | null {
  try {
    let i = skipWs(text, 0);
    if (text[i] !== "{") return null;
    i = skipWs(text, i + 1);
    if (text[i] === "}") return null;
    let found: string | null = null;
    while (i < text.length) {
      if (text[i] !== '"') return null;
      const end = skipString(text, i);
      const key = JSON.parse(text.slice(i, end));
      i = skipWs(text, end);
      if (text[i] !== ":") return null;
      const start = skipWs(text, i + 1);
      const stop = skipValue(text, start);
      if (key === name) found = text.slice(start, stop);
      i = skipWs(text, stop);
      if (text[i] === ",") i = skipWs(text, i + 1);
      else return text[i] === "}" ? found : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The model's reply → what the gateway takes. A Messages API response goes as it came back ({ answer }: the
 * gateway's step 3 reads refusals, cut-off answers and labels itself); a proxy's parsed output
 * { defect_frames: [...] } goes as { flagged } (as many and as short labels as the gateway accepts).
 * Anything else is no answer (null → { unavailable: true }).
 */
export function blindPayload(reply: unknown): BlindPost | null {
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) return null;
  const r = reply as { type?: unknown; role?: unknown; content?: unknown; defect_frames?: unknown };
  if (Array.isArray(r.content) && (r.type === "message" || r.role === "assistant")) return { answer: reply };
  if (Array.isArray(r.defect_frames) && r.defect_frames.length <= 64 && r.defect_frames.every((x) => typeof x === "string" && x.length <= 8)) return { flagged: r.defect_frames as string[] };
  return null;
}

const outcomeOf = (p: BlindPost): BlindOutcome => ("answer" in p ? "answered" : "flagged" in p ? "flagged" : "unavailable");
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

/**
 * What the worker refuses to pay for (empty: the call may be made): a request that breaks the blind contract
 * (core/blind-contract.ts: only the strip — no findings, no code ids, no times), a model that is not Haiku
 * (BLIND_MODELS) and a max_tokens over `maxTokens`. Checked on the parsed request right before the call.
 */
export function blindWorkerRequestProblems(req: unknown, o: { maxTokens?: number } = {}): string[] {
  const out = blindRequestProblems(req).problems;
  const r = (req && typeof req === "object" ? req : {}) as { model?: unknown; max_tokens?: unknown };
  if (typeof r.model === "string" && !BLIND_MODELS.test(r.model)) out.push(`model: ${r.model.slice(0, 48)} is not a Haiku model (the worker pays for Haiku only)`);
  const cap = o.maxTokens ?? BLIND_WORKER_DEFAULTS.maxTokens;
  if (typeof r.max_tokens === "number" && r.max_tokens > cap) out.push(`max_tokens: ${r.max_tokens} over the worker's cap of ${cap}`);
  return out;
}

/** The body of a reply, read no further than `max` bytes (a stream that grows past it is cancelled). */
async function readCapped(res: Response, max: number): Promise<{ text: string; over: boolean }> {
  const body = res.body as ReadableStream<Uint8Array> | null | undefined;
  if (!body || typeof body.getReader !== "function") {
    const text = await res.text();
    return Buffer.byteLength(text) > max ? { text: "", over: true } : { text, over: false };
  }
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > max) {
      await reader.cancel().catch(() => undefined);
      return { text: "", over: true };
    }
    parts.push(value);
  }
  return { text: Buffer.concat(parts).toString("utf8"), over: false };
}

type ApiResult =
  | { ok: true; payload: BlindPost; note: string }
  | { ok: false; reason: string; backoffMs: number | null; auth: boolean };

/** retry-after in seconds or as a date → ms (capped at an hour); null when absent or unreadable. */
function retryAfter(h: string | null, now: number): number | null {
  if (!h) return null;
  const s = Number(h);
  if (Number.isFinite(s) && s >= 0) return Math.min(3600_000, s * 1000);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.min(3600_000, Math.max(0, t - now)) : null;
}

const sinceMs = (x: unknown): number | null => {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string") {
    const t = Date.parse(x);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};

/** A payload the gateway has not taken yet. */
interface Kept {
  payload: BlindPost;
  /** Tries of this payload so far. */
  tries: number;
  /** Not sent again before (a refused { unavailable: true } waits stuckBackoffMs). */
  nextAt: number;
  reason?: string;
}

/** A check's view: the request to forward, or why there is none. */
interface CheckView {
  raw: string | null;
  waiting: boolean;
  why?: string;
  /** When the check began to wait, if the view says (the listing does). */
  since?: number | null;
  /** The gateway refused the judge token. */
  auth?: boolean;
}

/** A Map or Set that forgets its oldest entries past `max`. */
const trim = (m: Map<string, unknown> | Set<string>, max = 5000) => {
  while (m.size > max) m.delete(m.keys().next().value as string);
};

export class BlindWorker {
  readonly gateway: string;
  readonly apiBase: string;
  private readonly cfg: BlindWorkerConfig;
  private readonly f: typeof fetch;
  private readonly now: () => number;
  /** Payloads the gateway has not taken yet. */
  private readonly outbox = new Map<string, Kept>();
  /** Jobs the gateway took a post for, or that no longer wait: never called or posted again. */
  private readonly done = new Set<string>();
  /** Passes in a row a job's view could not be read. */
  private readonly readFails = new Map<string, number>();
  /** Listed checks of the last pass this worker already held (the listing reads that much deeper). */
  private lastKnown = 0;
  /** The API is left alone until then. */
  private quietUntil = 0;
  private quietWhy = "";

  constructor(cfg: BlindWorkerConfig) {
    this.cfg = cfg;
    this.gateway = safeBase(cfg.gatewayUrl, "gateway URL");
    this.apiBase = safeBase(cfg.apiBase || BLIND_WORKER_DEFAULTS.apiBase, "Messages API base URL");
    if (!cfg.judgeToken || /\s/.test(cfg.judgeToken)) throw new BlindWorkerConfigError("the judge token is missing (GARGONA_JUDGE_TOKEN)");
    if (!cfg.dryRun && !cfg.apiKey) throw new BlindWorkerConfigError("the Messages API key is missing (ANTHROPIC_API_KEY); --dry-run needs none");
    for (const id of cfg.jobs || []) if (!JOB_ID.test(id)) throw new BlindWorkerConfigError(`not a job id: ${JSON.stringify(String(id).slice(0, 40))}`);
    this.f = cfg.fetch ?? fetch;
    this.now = cfg.now ?? Date.now;
  }

  private log(ev: Record<string, unknown>): void {
    if (!this.cfg.log) return;
    this.cfg.log(redact(JSON.stringify({ at: new Date(this.now()).toISOString(), worker: BLIND_WORKER_VERSION, ...ev }), [this.cfg.judgeToken, this.cfg.apiKey]));
  }

  private opt<K extends keyof typeof BLIND_WORKER_DEFAULTS>(k: K): number {
    const v = (this.cfg as unknown as Record<string, unknown>)[k];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : (BLIND_WORKER_DEFAULTS[k] as number);
  }

  /** New checks judged a pass at most. */
  private limit(): number {
    return Math.max(1, Math.min(100, Math.floor(this.cfg.limit ?? BLIND_WORKER_DEFAULTS.limit)));
  }

  private async gw(method: "GET" | "POST", p: string, body?: unknown): Promise<{ status: number; text: string }> {
    const res = await this.f(this.gateway + p, {
      method,
      headers: { authorization: `Bearer ${this.cfg.judgeToken}`, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      // a redirect would carry the token (and a post's body) to wherever it points: never followed
      redirect: "error",
      signal: AbortSignal.timeout(this.opt("gatewayTimeoutMs")),
    });
    const r = await readCapped(res, this.opt("maxViewBytes"));
    if (r.over) throw new Error(`the gateway's reply is over ${this.opt("maxViewBytes")} bytes`);
    return { status: res.status, text: r.text };
  }

  /**
   * The jobs to look at: the listing (oldest first), or the jobs named in the config. The listing reads past
   * the checks this worker already holds (kept posts, answered checks the gateway still lists), so that
   * `limit` new ones are seen whatever sits at the head of the queue.
   */
  private async list(): Promise<{ jobs: Array<{ jobId: string; since: number | null }>; error?: string }> {
    if (this.cfg.jobs?.length) return { jobs: this.cfg.jobs.map((jobId) => ({ jobId, since: null })) };
    const limit = Math.min(LISTING_MAX, this.limit() + this.outbox.size + this.lastKnown);
    let r: { status: number; text: string };
    try {
      r = await this.gw("GET", `/v1/checks/blind?limit=${limit}`);
    } catch (e) {
      return { jobs: [], error: `the gateway did not answer the listing: ${(e as Error).message}` };
    }
    if (r.status === 404) return { jobs: [], error: "the gateway has no GET /v1/checks/blind yet (stream 6): name jobs with --job" };
    if (r.status !== 200) return { jobs: [], error: `the listing answered ${r.status}: ${r.text.slice(0, 200)}` };
    let body: { jobs?: unknown };
    try {
      body = JSON.parse(r.text);
    } catch {
      return { jobs: [], error: "the listing is not JSON" };
    }
    if (!body || !Array.isArray(body.jobs)) return { jobs: [], error: "the listing has no jobs array" };
    const jobs: Array<{ jobId: string; since: number | null }> = [];
    for (const j of body.jobs as Array<{ jobId?: unknown; since?: unknown }>) {
      if (!j || typeof j.jobId !== "string" || !JOB_ID.test(j.jobId)) {
        this.log({ ev: "listing-entry-ignored", entry: JSON.stringify(j).slice(0, 120) });
        continue;
      }
      if (!jobs.some((x) => x.jobId === j.jobId)) jobs.push({ jobId: j.jobId, since: sinceMs(j.since) });
    }
    jobs.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
    return { jobs };
  }

  /** The request body of a waiting check, as the gateway keeps it; null with the reason otherwise. */
  private async request(jobId: string): Promise<CheckView> {
    const r = await this.gw("GET", `/v1/jobs/${encodeURIComponent(jobId)}/check`);
    if (r.status === 404) return { raw: null, waiting: false, why: "no such job" };
    if (r.status === 401 || r.status === 403) return { raw: null, waiting: false, auth: true, why: `the gateway refused the judge token (${r.status})` };
    if (r.status !== 200) throw new Error(`GET check answered ${r.status}: ${r.text.slice(0, 200)}`);
    let view: { status?: unknown; request?: unknown; since?: unknown };
    try {
      view = JSON.parse(r.text);
    } catch {
      throw new Error("GET check is not JSON");
    }
    if (!view || typeof view !== "object") throw new Error("GET check is not an object");
    if (view.status !== "blind_pending") return { raw: null, waiting: false, why: `the check is ${String(view.status ?? "not running")}` };
    const since = sinceMs(view.since);
    const req = view.request as { model?: unknown; messages?: unknown } | null | undefined;
    if (!req || typeof req !== "object" || Array.isArray(req) || typeof req.model !== "string" || !Array.isArray(req.messages)) return { raw: null, waiting: true, since, why: "the check has no Messages API body" };
    const problems = blindWorkerRequestProblems(req, { maxTokens: this.opt("maxTokens") });
    if (problems.length) return { raw: null, waiting: true, since, why: `the request breaks the blind contract, no call (${problems.length}): ${problems.slice(0, 3).join("; ")}` };
    let raw = rawJsonMember(r.text, "request");
    // the slice must be the very object the gateway sent (a scanner fooled by odd input never forwards something else)
    if (raw === null || JSON.stringify(JSON.parse(raw)) !== JSON.stringify(req)) raw = JSON.stringify(req);
    return { raw, waiting: true, since };
  }

  private async call(raw: string): Promise<ApiResult> {
    const backoff = this.opt("backoffMs");
    const max = this.opt("maxReplyBytes");
    let res: Response;
    let text: string;
    let over: boolean;
    try {
      res = await this.f(`${this.apiBase}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": String(this.cfg.apiKey),
          "anthropic-version": this.cfg.anthropicVersion || BLIND_WORKER_DEFAULTS.anthropicVersion,
          ...(this.cfg.anthropicBeta ? { "anthropic-beta": this.cfg.anthropicBeta } : {}),
        },
        body: raw,
        // a cross-origin redirect would carry x-api-key and the frames along (fetch strips only authorization)
        redirect: "error",
        signal: AbortSignal.timeout(this.opt("callTimeoutMs")),
      });
      ({ text, over } = await readCapped(res, max));
    } catch (e) {
      const err = e as Error;
      const timeout = err.name === "TimeoutError" || err.name === "AbortError";
      return { ok: false, reason: timeout ? `no reply in ${Math.round(this.opt("callTimeoutMs") / 1000)} s` : `the call failed: ${err.message}`, backoffMs: backoff, auth: false };
    }
    if (res.status >= 300 && res.status < 400) return { ok: false, reason: `the API answered ${res.status}: a redirect is never followed (the key stays with ${new URL(this.apiBase).host})`, backoffMs: backoff, auth: false };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: `the API refused the key (${res.status})`, backoffMs: this.opt("authBackoffMs"), auth: true };
    const detail = () => {
      if (over) return `a reply over ${max} bytes`;
      try {
        const e = JSON.parse(text)?.error;
        return e ? `${e.type ?? ""} ${String(e.message ?? "").slice(0, 200)}`.trim() : text.slice(0, 120);
      } catch {
        return text.slice(0, 120);
      }
    };
    if (res.status === 429 || res.status === 529 || res.status >= 500) return { ok: false, reason: `the API answered ${res.status}: ${detail()}`, backoffMs: retryAfter(res.headers.get("retry-after"), this.now()) ?? backoff, auth: false };
    if (res.status < 200 || res.status >= 300) return { ok: false, reason: `the API answered ${res.status}: ${detail()}`, backoffMs: null, auth: false };
    if (over) return { ok: false, reason: `the reply is over ${max} bytes: not an answer of the schema`, backoffMs: null, auth: false };
    let reply: unknown;
    try {
      reply = JSON.parse(text);
    } catch {
      return { ok: false, reason: "the reply is not JSON", backoffMs: null, auth: false };
    }
    const payload = blindPayload(reply);
    if (!payload) return { ok: false, reason: "the reply is neither a Messages API response nor { defect_frames }", backoffMs: null, auth: false };
    const r = reply as { stop_reason?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } };
    return { ok: true, payload, note: `stop ${String(r.stop_reason ?? "-")}, tokens ${String(r.usage?.input_tokens ?? "?")}/${String(r.usage?.output_tokens ?? "?")}` };
  }

  /**
   * Posts a payload. Taken (2xx) or no longer waiting (404, 409): done. The judge token refused (401, 403):
   * kept as it is. Refused (another 4xx) or out of tries: { unavailable: true } instead, at once. A refused
   * or failing { unavailable: true } is kept and sent again after stuckBackoffMs — never dropped while the
   * check may still wait. Anything else (down, 5xx, 429): kept for the next pass.
   */
  private async post(jobId: string, payload: BlindPost, reason?: string): Promise<BlindJobResult> {
    const kept = this.outbox.get(jobId);
    const tries = (kept && outcomeOf(kept.payload) === outcomeOf(payload) ? kept.tries : 0) + 1;
    let status = 0;
    let why = "";
    try {
      const r = await this.gw("POST", `/v1/jobs/${encodeURIComponent(jobId)}/check/blind`, payload);
      status = r.status;
      why = r.text.slice(0, 200);
    } catch (e) {
      why = (e as Error).message;
    }
    const said = `the gateway answered ${status || "nothing"}${why ? `: ${why}` : ""}`;
    if (status >= 200 && status < 300) {
      this.outbox.delete(jobId);
      this.finish(jobId);
      const outcome = outcomeOf(payload);
      this.log({ ev: "posted", jobId, outcome, ...(reason ? { reason } : {}) });
      return { jobId, outcome, ...(reason ? { reason } : {}) };
    }
    if (status === 404 || status === 409) {
      this.outbox.delete(jobId);
      this.finish(jobId);
      this.log({ ev: "post-not-waiting", jobId, status, why });
      return { jobId, outcome: "dropped", reason: `the check no longer waits (${said})` };
    }
    if (status === 401 || status === 403) {
      // our token, not the check: the post stays as it is (tries not counted) until the owner fixes it
      this.outbox.set(jobId, { payload, tries: tries - 1, nextAt: 0, reason });
      trim(this.outbox);
      this.log({ ev: "post-auth", jobId, status, why: "the gateway refused the judge token: GATEWAY_TOKENS needs <token>=judge:blind-worker" });
      return { jobId, outcome: "auth", reason: `the gateway refused the judge token (${status}): the post is kept` };
    }
    const refused = status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429;
    const spent = refused || tries >= MAX_POST_TRIES;
    if (spent && !("unavailable" in payload)) {
      this.outbox.delete(jobId);
      const how = refused ? `refused (${said})` : `not taken after ${tries} tries (${said})`;
      this.log({ ev: "post-replaced", jobId, status, tries, why, by: "unavailable" });
      return this.post(jobId, { unavailable: true }, `the ${outcomeOf(payload) === "flagged" ? "flagged labels were" : "answer was"} ${how}: { unavailable: true } instead`);
    }
    const nextAt = spent ? this.now() + this.opt("stuckBackoffMs") : 0;
    this.outbox.set(jobId, { payload, tries, nextAt, reason });
    trim(this.outbox);
    this.log({ ev: "post-kept", jobId, status, tries, why, ...(spent ? { again: new Date(nextAt).toISOString() } : {}) });
    return { jobId, outcome: "queued", reason: spent ? `${said} (${tries} ${tries === 1 ? "try" : "tries"}): sent again in ${Math.round(this.opt("stuckBackoffMs") / 60_000)} min` : said };
  }

  private finish(jobId: string): void {
    this.done.add(jobId);
    this.readFails.delete(jobId);
    trim(this.done);
  }

  /** One pass over the waiting checks. Never throws for a job: each result says what happened. */
  async pass(): Promise<BlindPassResult> {
    const dryRun = !!this.cfg.dryRun;
    const out: BlindPassResult = { version: BLIND_WORKER_VERSION, dryRun, listed: 0, known: 0, results: [] };
    const { jobs, error } = await this.list();
    out.listed = jobs.length;
    if (error) {
      out.error = error;
      this.log({ ev: "listing-failed", error });
    }
    // posts the gateway did not take come first, listed or not (a listing that fails must not lose them)
    if (!dryRun) {
      for (const [jobId, k] of [...this.outbox]) {
        if (k.nextAt > this.now()) continue;
        const r = await this.post(jobId, k.payload, k.reason);
        out.results.push({ ...r, reason: r.reason ? `sent again — ${r.reason}` : "sent again" });
      }
    }
    const posted = new Set(out.results.map((r) => r.jobId));
    const seen = new Set<string>();
    const named = !!this.cfg.jobs?.length;
    let fresh = 0;
    for (const { jobId, since: listedSince } of jobs) {
      if (seen.has(jobId)) continue;
      seen.add(jobId);
      if (!dryRun && (posted.has(jobId) || this.done.has(jobId) || this.outbox.has(jobId))) {
        out.known++;
        continue;
      }
      if (!named && fresh >= this.limit()) break;
      fresh++;
      const quiet = this.now() < this.quietUntil;
      const urgentAfter = this.opt("urgentAfterMs");
      // backed off and far from the deadline: not even read
      if (quiet && !dryRun && listedSince !== null && this.now() - listedSince < urgentAfter) {
        out.results.push({ jobId, outcome: "skipped", reason: `the API is backed off: ${this.quietWhy}` });
        continue;
      }
      let req: CheckView;
      try {
        req = await this.request(jobId);
        this.readFails.delete(jobId);
      } catch (e) {
        const msg = (e as Error).message;
        const n = (this.readFails.get(jobId) ?? 0) + 1;
        this.readFails.set(jobId, n);
        trim(this.readFails);
        this.log({ ev: "check-read-failed", jobId, error: msg, n });
        const age = listedSince === null ? null : this.now() - listedSince;
        if (!dryRun && (n >= MAX_READ_FAILURES || (age !== null && age >= urgentAfter))) {
          out.results.push(await this.post(jobId, { unavailable: true }, `the check could not be read (${n} ${n === 1 ? "pass" : "passes"}): ${msg}`));
          this.readFails.delete(jobId);
        } else out.results.push({ jobId, outcome: "error", reason: msg });
        continue;
      }
      if (req.auth) {
        this.log({ ev: "check-auth", jobId, why: req.why });
        out.results.push({ jobId, outcome: "auth", reason: req.why });
        continue;
      }
      if (!req.waiting) {
        out.results.push({ jobId, outcome: "skipped", reason: req.why });
        continue;
      }
      if (dryRun) {
        const body = req.raw ? (JSON.parse(req.raw) as { model?: string; messages?: Array<{ content?: Array<{ type?: string }> }> }) : null;
        const images = body?.messages?.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b?.type === "image").length ?? 0;
        const would = req.raw ? `${body?.model} with ${images} frame(s), ${Buffer.byteLength(req.raw)} bytes` : `{ unavailable: true } (${req.why})`;
        this.log({ ev: "dry-run", jobId, would });
        out.results.push({ jobId, outcome: "dry-run", reason: would });
        continue;
      }
      if (!req.raw) {
        out.results.push(await this.post(jobId, { unavailable: true }, req.why));
        continue;
      }
      if (this.now() < this.quietUntil) {
        // a check of an unknown age (--job, a view without `since`) may be near its deadline: answered now
        const since = listedSince ?? req.since ?? null;
        const age = since === null ? null : this.now() - since;
        if (age === null || age >= urgentAfter) out.results.push(await this.post(jobId, { unavailable: true }, `the API is backed off (${this.quietWhy}) and the check waits ${age === null ? "an unknown time" : `${(age / 3600_000).toFixed(1)} h`} of 24`));
        else out.results.push({ jobId, outcome: "skipped", reason: `the API is backed off: ${this.quietWhy}` });
        continue;
      }
      const t0 = this.now();
      const r = await this.call(req.raw);
      if (r.ok) {
        this.log({ ev: "judged", jobId, ms: this.now() - t0, note: r.note });
        out.results.push(await this.post(jobId, r.payload));
        continue;
      }
      if (r.backoffMs !== null) {
        this.quietUntil = this.now() + r.backoffMs;
        this.quietWhy = r.reason;
      }
      this.log({ ev: "api-failed", jobId, reason: r.reason, backoffMs: r.backoffMs });
      if (r.auth) {
        out.results.push({ jobId, outcome: "auth", reason: r.reason });
        continue;
      }
      out.results.push(await this.post(jobId, { unavailable: true }, r.reason));
    }
    if (!error && !named) this.lastKnown = out.known;
    return out;
  }

  /** Passes every `intervalMs` until the signal aborts (the current job finishes first). */
  async run(o: { intervalMs?: number; signal?: AbortSignal } = {}): Promise<void> {
    const every = Math.max(1000, o.intervalMs ?? 30_000);
    while (!o.signal?.aborted) {
      try {
        const r = await this.pass();
        if (r.results.length || r.error) this.log({ ev: "pass", listed: r.listed, known: r.known, outcomes: r.results.map((x) => x.outcome) });
      } catch (e) {
        this.log({ ev: "pass-failed", error: (e as Error).message });
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, every);
        o.signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
      });
    }
  }
}
