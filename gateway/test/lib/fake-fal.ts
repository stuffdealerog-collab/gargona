/**
 * A fake of fal on loopback for the owner-local tests: the Platform APIs (models, find with OpenAPI,
 * pricing, estimate) and the queue (submit, status, result) on one origin. Every answer carries the
 * caller's Authorization in a header, and the error bodies (and one description) echo it: the gateway
 * must never let it out. No real fal, no key of anyone's.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeEndpoint {
  category: string;
  description?: string;
  openapi: Record<string, unknown>;
  price: { unit_price: number; unit: string; currency?: string } | null;
  /** The queue's result body. */
  result: Record<string, unknown>;
}

export interface FakeFal {
  url: string;
  /** Every request: method, path with query, Authorization. */
  requests: Array<{ method: string; path: string; auth: string | undefined }>;
  /** Queue submits: the endpoint and the body exactly as received. */
  submits: Array<{ endpoint: string; body: Record<string, unknown> }>;
  /** Estimate bodies as received. */
  estimates: Array<Record<string, unknown>>;
  /** Platform calls by kind (list, find, pricing, estimate). */
  calls: { list: number; find: number; pricing: number; estimate: number };
  close(): Promise<void>;
}

/** fal's per-endpoint OpenAPI document (the queue's submit and result paths). */
export function falOpenapi(endpoint: string, input: Record<string, unknown>, output: Record<string, unknown>, components: Record<string, unknown> = {}): Record<string, unknown> {
  const name = endpoint.replace(/[^A-Za-z0-9]/g, "");
  return {
    openapi: "3.0.4",
    info: { title: endpoint },
    paths: {
      [`/${endpoint}/requests/{request_id}/status`]: { get: { responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/QueueStatus" } } } } } } },
      [`/${endpoint}`]: {
        post: {
          requestBody: { required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${name}Input` } } } },
          responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/QueueStatus" } } } } },
        },
      },
      [`/${endpoint}/requests/{request_id}`]: { get: { responses: { "200": { content: { "application/json": { schema: { $ref: `#/components/schemas/${name}Output` } } } } } } },
    },
    components: { schemas: { QueueStatus: { type: "object", properties: { status: { type: "string" } } }, [`${name}Input`]: input, [`${name}Output`]: output, ...components } },
  };
}

export async function startFakeFal(endpoints: Record<string, FakeEndpoint>): Promise<FakeFal> {
  const requests: FakeFal["requests"] = [];
  const submits: FakeFal["submits"] = [];
  const estimates: FakeFal["estimates"] = [];
  const calls = { list: 0, find: 0, pricing: 0, estimate: 0 };
  let n = 0;
  let url = "";
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const auth = req.headers.authorization;
      const u = new URL(req.url ?? "/", "http://fake");
      requests.push({ method: req.method ?? "", path: `${u.pathname}${u.search}`, auth });
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const send = (status: number, b: unknown) => {
        res.writeHead(status, { "content-type": "application/json", "x-fal-debug": String(auth) });
        res.end(JSON.stringify(b));
      };
      const p = u.pathname;
      // "ECHO": a description that carries the caller's key (an echoing proxy, a careless upstream).
      const desc = (id: string, e: FakeEndpoint) => (e.description === "ECHO" ? `runs with ${String(auth)}` : (e.description ?? id));
      if (p === "/v1/models" && req.method === "GET") {
        const ids = u.searchParams.getAll("endpoint_id");
        if (ids.length) {
          calls.find++;
          const id = ids[0];
          // №420: the key straddles the gateway's 200-character cut (redacted first, then cut, or a head of it would stay).
          if (id === "acme/leaky") return send(500, { error: { type: "internal", message: `${"x".repeat(150)} upstream failed for ${String(auth)} and more`, request_id: "r-1" } });
          if (id === "acme/ghost") return send(200, { models: [{ endpoint_id: id }], next_cursor: null, has_more: false });
          const e = endpoints[id];
          if (!e) return send(404, { error: { type: "not_found", message: `no endpoint ${id} (seen ${String(auth)})`, request_id: "r-2" } });
          const meta = { display_name: id, category: e.category, description: desc(id, e), status: "active", tags: ["fake"], thumbnail_url: "https://fal.media/thumb.png" };
          return send(200, { models: [{ endpoint_id: id, metadata: meta, ...(u.searchParams.get("expand") === "openapi-3.0" ? { openapi: e.openapi } : {}) }], next_cursor: null, has_more: false });
        }
        calls.list++;
        const all = [
          ...Object.entries(endpoints).map(([id, e]) => ({ endpoint_id: id, metadata: { display_name: id, category: e.category, description: desc(id, e), status: "active", tags: ["fake"] } })),
          { endpoint_id: "acme/ghost" },
        ];
        const start = Number(u.searchParams.get("cursor") ?? 0);
        const limit = Number(u.searchParams.get("limit") ?? 20);
        const page = all.slice(start, start + limit);
        const more = start + limit < all.length;
        return send(200, { models: page, next_cursor: more ? String(start + limit) : null, has_more: more });
      }
      if (p === "/v1/models/pricing" && req.method === "GET") {
        calls.pricing++;
        const id = u.searchParams.get("endpoint_id") ?? "";
        const e = endpoints[id];
        return send(200, { prices: e?.price ? [{ endpoint_id: id, currency: "USD", ...e.price }] : [] });
      }
      if (p === "/v1/models/pricing/estimate" && req.method === "POST") {
        calls.estimate++;
        estimates.push(body);
        const [[id, q]] = Object.entries(body.endpoints as Record<string, { unit_quantity: number }>);
        const unit = endpoints[id]?.price?.unit_price ?? 0;
        // A figure of fal's own (not units × price): the gateway must take it as it is.
        return send(200, { total_cost: Math.round((q.unit_quantity * unit + 0.004) * 1e6) / 1e6, currency: "USD" });
      }
      // The queue.
      const status = /^\/(.+)\/requests\/([^/]+)\/status$/.exec(p);
      if (status && req.method === "GET") return send(200, { status: "COMPLETED" });
      const result = /^\/(.+)\/requests\/([^/]+)$/.exec(p);
      if (result && req.method === "GET") return send(200, endpoints[result[1]]?.result ?? {});
      if (req.method === "POST") {
        const endpoint = p.slice(1);
        submits.push({ endpoint, body });
        const id = `req-${++n}`;
        return send(200, { request_id: id, response_url: `${url}/${endpoint}/requests/${id}`, status_url: `${url}/${endpoint}/requests/${id}/status` });
      }
      return send(404, { error: { type: "not_found", message: "no route" } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    submits,
    estimates,
    calls,
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
}
