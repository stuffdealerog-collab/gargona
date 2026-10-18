/**
 * HTTP client of the site's internal API for the gateway (contract.ts). Only GATEWAY_SITE_URL with
 * GATEWAY_SITE_SYNC_TOKEN turns it on; https is required unless the site is on loopback (one VPS).
 */
import { parseDecisionsPage, parseGrantsPage, SITE_SYNC_VERSION, type GrantAck, type LedgerLine, type OwnerDecisionAck, type PendingItem } from "./contract.ts";

export interface SiteClient {
  listGrants(limit: number): Promise<{ grants: unknown[]; more: boolean }>;
  ackGrants(acks: GrantAck[]): Promise<void>;
  /** The signed revocation list (the caller verifies `jwt`; the plain fields are not trusted). */
  revocations(): Promise<{ jwt: string }>;
  /** Contract §3: the full snapshot of what waits for the owner. */
  pushPending(items: PendingItem[]): Promise<void>;
  /** Contract §3: signed decisions after the cursor (the caller verifies each `jwt`). */
  listDecisions(after: string | null, limit: number): Promise<{ decisions: unknown[]; more: boolean }>;
  ackDecisions(acks: OwnerDecisionAck[]): Promise<void>;
  /** Contract §4: lines of the credit history (idempotent by id on the site). */
  pushLedgerLines(lines: LedgerLine[]): Promise<void>;
}

export class SiteError extends Error {
  /** HTTP status when the site answered (404: the route is not served, e.g. not deployed yet). */
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

export interface SiteClientOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i;

/** The site's origin as configured: https, or http on loopback only. */
export function siteOrigin(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("GATEWAY_SITE_URL must be a URL (the site's origin)");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.test(u.hostname))) throw new Error("GATEWAY_SITE_URL must be https:// (http only on loopback)");
  return u.origin;
}

export function createSiteClient(o: SiteClientOptions): SiteClient {
  const origin = siteOrigin(o.baseUrl);
  if (o.token.length < 32) throw new Error("GATEWAY_SITE_SYNC_TOKEN must be at least 32 characters");
  const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> => {
    let res: Response;
    try {
      res = await (o.fetch ?? fetch)(`${origin}${path}`, {
        method,
        headers: { authorization: `Bearer ${o.token}`, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
        redirect: "error",
      });
    } catch (e) {
      throw new SiteError(`site ${path}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    if (!res.ok) throw new SiteError(`site ${path}: HTTP ${res.status}`, res.status);
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new SiteError(`site ${path}: not JSON`);
    }
  };
  return {
    async listGrants(limit) {
      return parseGrantsPage(await call("GET", `/api/license/credit-grants?limit=${Math.max(1, Math.min(200, Math.floor(limit)))}`));
    },
    async ackGrants(acks) {
      if (!acks.length) return;
      await call("POST", "/api/license/credit-grants/ack", { v: SITE_SYNC_VERSION, acks });
    },
    async revocations() {
      const body = (await call("GET", "/api/license/revocations")) as { jwt?: unknown } | null;
      if (!body || typeof body.jwt !== "string") throw new SiteError("site /api/license/revocations: no signed list (jwt)");
      return { jwt: body.jwt };
    },
    async pushPending(items) {
      await call("POST", "/api/license/gateway-pending", { v: SITE_SYNC_VERSION, items });
    },
    async listDecisions(after, limit) {
      const q = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, Math.floor(limit)))) });
      if (after !== null) q.set("after", after);
      return parseDecisionsPage(await call("GET", `/api/license/owner-decisions?${q.toString()}`));
    },
    async ackDecisions(acks) {
      if (!acks.length) return;
      await call("POST", "/api/license/owner-decisions/ack", { v: SITE_SYNC_VERSION, acks });
    },
    async pushLedgerLines(lines) {
      if (!lines.length) return;
      await call("POST", "/api/license/ledger-lines", { v: SITE_SYNC_VERSION, lines });
    },
  };
}
