/**
 * fal's Platform APIs, for the owner-local gateway only (contract A5; facts of fal's docs checked 19.10, not
 * yet run against the live API — no key in this sprint):
 *
 *   models    GET  https://api.fal.ai/v1/models?q&category&status&limit&cursor
 *                  → { models: [{ endpoint_id, metadata: { display_name, category, description, status, tags, thumbnail_url } }], next_cursor, has_more }
 *   find      GET  …/v1/models?endpoint_id=<id>&expand=openapi-3.0   the entry with its OpenAPI spec in `openapi`
 *   pricing   GET  …/v1/models/pricing?endpoint_id=<id>              → { prices: [{ endpoint_id, unit_price, unit, currency }] }
 *   estimate  POST …/v1/models/pricing/estimate { estimate_type: "unit_price", endpoints: { <id>: { unit_quantity: N } } }
 *                  → { total_cost, currency }
 *   errors    { error: { type, message, request_id } } with 400 / 404 / 429 / 500
 *
 * `Authorization: Key <FAL_KEY>` is added by the fal adapter's closure (providers/fal.ts), and only for
 * fal's own platform origin: this module never sees the key. Every string of an answer (the OpenAPI spec
 * included) passes the closure's redaction before it leaves, and fal's error texts are redacted before
 * they are cut (№420). fal ToS 4(b)(2): only the owner's own gateway, on the owner's own key, calls this.
 */
import { asObj, asStr } from "./types.ts";

export type FalPlatformErrorCode = "not_configured" | "not_found" | "invalid" | "rate_limited" | "unavailable" | "bad_response";

/** A refused or failed platform call; the message never carries the key (redacted, then cut). */
export class FalPlatformError extends Error {
  readonly code: FalPlatformErrorCode;
  constructor(code: FalPlatformErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** One endpoint of fal's catalogue as the owner's app sees it (GET /v1/owner/fal/models). */
export interface FalModelEntry {
  endpointId: string;
  displayName: string | null;
  category: string | null;
  description: string | null;
  status: string | null;
  tags: string[];
  thumbnailUrl: string | null;
  /** fal echoed the id without metadata: it may not exist or not be public (never used for a job). */
  unverified?: true;
}

export interface FalModelPage {
  models: FalModelEntry[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface FalListQuery {
  q?: string;
  category?: string;
  status?: "active" | "deprecated";
  cursor?: string;
  limit?: number;
}

export interface FalUnitPrice {
  endpointId: string;
  unitPriceUsd: number;
  unit: string;
  currency: string;
}

export interface FalPlatform {
  listModels(q: FalListQuery): Promise<FalModelPage>;
  /** The endpoint with its OpenAPI spec; null when fal does not know it (or only echoes the id). */
  findModel(endpointId: string): Promise<{ entry: FalModelEntry; openapi: unknown } | null>;
  /** fal's price per unit of the endpoint; null when fal lists none. */
  unitPrice(endpointId: string): Promise<FalUnitPrice | null>;
  /** fal's own estimate of `units` units of the endpoint. */
  estimate(endpointId: string, units: number): Promise<{ totalUsd: number; currency: string }>;
}

/** One request to fal's platform origin; the caller's closure adds the key header (and refuses any other origin). */
export type FalPlatformSend = (pathAndQuery: string, init: { method: "GET" | "POST"; body?: unknown }) => Promise<Response>;

/**
 * Characters no catalogue text keeps (the same class as owner/fal-any.ts UNSAFE_INPUT and the app's FAL_UNSAFE):
 * C0/C1 controls (but tab and line breaks), every format character (bidi, zero-width, BOM, tag characters) and
 * the line and paragraph separators.
 */
const UNSAFE_CHARS = /(?![\t\n\r])[\p{Cc}\p{Cf}\u2028\u2029]/gu;
export const cleanText = (s: string): string => s.replace(UNSAFE_CHARS, "");

const text = (v: unknown, max: number): string | null => (typeof v === "string" ? cleanText(v).trim().slice(0, max) || null : null);
const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
};

/** Every string of a JSON value through `redact` (keys too); deeper than 64 levels is cut off. */
export function redactDeep(v: unknown, redact: (s: string) => string, depth = 0): unknown {
  if (typeof v === "string") return redact(v);
  if (depth > 64 || v === null || typeof v !== "object") return typeof v === "object" ? null : v;
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, redact, depth + 1));
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [redact(k), redactDeep(x, redact, depth + 1)]));
}

function entryOf(raw: unknown): FalModelEntry | null {
  const r = asObj(raw);
  const id = asStr(r.endpoint_id);
  if (!id || id.length > 300) return null;
  const hasMeta = r.metadata !== null && typeof r.metadata === "object" && !Array.isArray(r.metadata);
  const m = asObj(r.metadata);
  return {
    endpointId: cleanText(id),
    displayName: text(m.display_name, 200),
    category: text(m.category, 64),
    description: text(m.description, 1000),
    status: text(m.status, 32),
    tags: Array.isArray(m.tags) ? m.tags.flatMap((t) => (typeof t === "string" && cleanText(t).trim() ? [cleanText(t).trim().slice(0, 64)] : [])).slice(0, 20) : [],
    thumbnailUrl: httpsUrl(m.thumbnail_url),
    ...(hasMeta ? {} : { unverified: true as const }),
  };
}

/** The largest platform answer read (an OpenAPI spec is tens of KB; a catalogue page of 50 entries less). */
export const PLATFORM_MAX_BYTES = 8 * 1024 * 1024;

/** The answer's text, at most `max` bytes: a larger Content-Length is refused before reading, a longer stream is cut off and refused. */
export async function readCapped(res: Response, max: number): Promise<string> {
  const tooLarge = () => new FalPlatformError("bad_response", `fal's answer is larger than ${Math.round(max / 1024 / 1024)} MB`);
  const declared = Number(res.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let step: Awaited<ReturnType<typeof reader.read>>;
    try {
      step = await reader.read();
    } catch {
      // No text of the failure: it never passed the closure's redaction.
      throw new FalPlatformError("unavailable", "fal's answer broke off");
    }
    if (step.done) break;
    total += step.value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(step.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createFalPlatform(o: { send: FalPlatformSend; redact: (text: string) => string }): FalPlatform {
  const call = async (pathAndQuery: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<Record<string, unknown>> => {
    let res: Response;
    try {
      res = await o.send(pathAndQuery, init);
    } catch (e) {
      if (e instanceof FalPlatformError) throw e;
      throw new FalPlatformError("unavailable", o.redact(`fal's platform API did not answer: ${(e as Error).message}`).slice(0, 200));
    }
    const body = await readCapped(res, PLATFORM_MAX_BYTES);
    let json: unknown = null;
    try {
      json = body ? (JSON.parse(body) as unknown) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const err = asObj(asObj(json).error);
      // Redact first, then cut (№420): a key straddling the cut would keep its head.
      const said = o.redact(`${asStr(err.type) ?? "error"}: ${asStr(err.message) ?? "no message"}`).slice(0, 200);
      const code: FalPlatformErrorCode =
        res.status === 404 ? "not_found" : res.status === 429 ? "rate_limited" : res.status === 401 || res.status === 403 ? "not_configured" : res.status >= 500 ? "unavailable" : "invalid";
      throw new FalPlatformError(code, `fal: HTTP ${res.status}: ${cleanText(said)}`);
    }
    if (!json || typeof json !== "object" || Array.isArray(json)) throw new FalPlatformError("bad_response", "fal's answer is not a JSON object");
    return redactDeep(json, o.redact) as Record<string, unknown>;
  };
  return {
    async listModels(q) {
      const qs = new URLSearchParams();
      if (q.q) qs.set("q", q.q);
      if (q.category) qs.set("category", q.category);
      if (q.status) qs.set("status", q.status);
      if (q.limit !== undefined) qs.set("limit", String(q.limit));
      if (q.cursor) qs.set("cursor", q.cursor);
      const query = qs.toString();
      const res = await call(`/v1/models${query ? `?${query}` : ""}`, { method: "GET" });
      const models = (Array.isArray(res.models) ? res.models : []).flatMap((m) => {
        const e = entryOf(m);
        return e ? [e] : [];
      });
      const next = asStr(res.next_cursor);
      return { models, nextCursor: next && next.length <= 1000 ? next : null, hasMore: res.has_more === true };
    },
    async findModel(endpointId) {
      const res = await call(`/v1/models?endpoint_id=${encodeURIComponent(endpointId)}&expand=openapi-3.0`, { method: "GET" });
      const raw = (Array.isArray(res.models) ? res.models : []).find((m) => asObj(m).endpoint_id === endpointId);
      const entry = raw ? entryOf(raw) : null;
      if (!entry || entry.unverified) return null;
      const openapi = asObj(raw).openapi;
      if (!openapi || typeof openapi !== "object") throw new FalPlatformError("bad_response", `fal sent no OpenAPI spec for ${endpointId}`);
      return { entry, openapi };
    },
    async unitPrice(endpointId) {
      const res = await call(`/v1/models/pricing?endpoint_id=${encodeURIComponent(endpointId)}`, { method: "GET" });
      const p = asObj((Array.isArray(res.prices) ? res.prices : []).find((x) => asObj(x).endpoint_id === endpointId));
      if (!Object.keys(p).length) return null;
      const price = p.unit_price;
      const unit = text(p.unit, 64);
      if (typeof price !== "number" || !Number.isFinite(price) || price < 0 || !unit) throw new FalPlatformError("bad_response", `fal's price of ${endpointId} is not a number per unit`);
      return { endpointId, unitPriceUsd: price, unit, currency: text(p.currency, 8) ?? "USD" };
    },
    async estimate(endpointId, units) {
      const res = await call("/v1/models/pricing/estimate", {
        method: "POST",
        body: { estimate_type: "unit_price", endpoints: Object.fromEntries([[endpointId, { unit_quantity: units }]]) },
      });
      const total = res.total_cost;
      if (typeof total !== "number" || !Number.isFinite(total) || total < 0) throw new FalPlatformError("bad_response", "fal's estimate has no total_cost");
      return { totalUsd: total, currency: text(res.currency, 8) ?? "USD" };
    },
  };
}
