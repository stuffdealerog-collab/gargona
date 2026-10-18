// Downloads for Settings › Components (components.ts): streamed to a file with SHA-256 on the fly,
// resumed with HTTP ranges after a dropped connection, cancellable, with errors sorted into codes the
// UI can act on ("network" is retryable).
//
// Transport: Electron's net module inside the app (Chromium's network stack, so the system proxy and
// certificates apply); plain Node http/https elsewhere (tests, scripts), which honours HTTPS_PROXY /
// HTTP_PROXY / NO_PROXY through a CONNECT tunnel. No Electron import at load time: this file also runs
// in plain Node.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import crypto from "node:crypto";
import type { Duplex } from "node:stream";

export type ComponentErrorCode = "network" | "checksum" | "disk" | "cancelled" | "unsupported" | "failed";

/** An install failure with a stable code (ComponentInfo.errorCode). */
export class ComponentError extends Error {
  readonly code: ComponentErrorCode;
  constructor(code: ComponentErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const cancelled = () => new ComponentError("cancelled", "cancelled");

const NET_CODES = /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ESOCKETTIMEDOUT|EPIPE|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPROTO|ERR_SSL_.*|UND_ERR_.*|CERT_.*|UNABLE_TO_.*|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN)$/;
const NET_TEXT = /net::ERR_|fetch failed|socket hang up|network|timed? ?out|getaddrinfo|ECONN|EAI_AGAIN|ENOTFOUND|certificate|TLS|SSL|proxy|tunnel/i;

/** Sort any error into a ComponentError (cancellation wins when the signal fired). */
export function classify(e: any, signal?: AbortSignal): ComponentError {
  if (signal?.aborted) return cancelled();
  if (e instanceof ComponentError) return e;
  const code = String(e?.code || e?.cause?.code || "");
  const msg = String(e?.message || e || "unknown error");
  if (e?.name === "AbortError") return cancelled();
  if (code === "ENOSPC" || /ENOSPC|not enough space|disk (is )?full/i.test(msg)) return new ComponentError("disk", "not enough disk space");
  if (NET_CODES.test(code) || NET_TEXT.test(msg) || NET_TEXT.test(String(e?.cause?.message || ""))) return new ComponentError("network", `network error: ${msg}${code && !msg.includes(code) ? ` (${code})` : ""}`);
  return new ComponentError("failed", msg);
}

/** Retry behaviour (tests shorten the back-off). */
export const tuning = { retries: 4, backoffMs: 1000, idleMs: 60_000 };

export const USER_AGENT = "Gargona-Components/1 (+https://github.com/; one download at a time)";

// ---------------------------------------------------------------------------------------------
// transport

interface Opened {
  status: number;
  headers: Record<string, string>;
  /** Chunks of the body; throws on a broken connection. */
  body: AsyncIterable<Uint8Array>;
  /** Stop reading (releases the connection). */
  close(): void;
}
type Transport = (url: string, headers: Record<string, string>, signal: AbortSignal) => Promise<Opened>;

let forced: "node" | "electron" | null = null;
/** Tests: force a transport ("node" in plain Node is the default anyway). */
export function setTransport(t: "node" | "electron" | null) {
  forced = t;
}

function electronNet(): any | null {
  if (forced === "node" || process.env.GARGONA_COMPONENTS_NET === "node") return null;
  if (!process.versions.electron) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const e = require("electron");
    if (e && typeof e === "object" && e.net && typeof e.net.fetch === "function" && e.app?.isReady?.()) return e.net;
  } catch {
    /* not the main process */
  }
  return null;
}

/**
 * Downloads go over https only, on every redirect hop too (a tool's integrity must never rest on a
 * plain-http hop; published checksums come from the same server as the archive). Plain http is accepted for
 * this machine only (tests serve archives from 127.0.0.1).
 */
export function allowedUrl(u: URL): boolean {
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127\./.test(h);
}

function refuse(u: URL): never {
  throw new ComponentError("failed", `refusing a non-https download address (${u.protocol}//${u.host})`);
}

const viaElectron: Transport = async (url, headers, signal) => {
  const net = electronNet();
  if (!allowedUrl(new URL(url))) refuse(new URL(url));
  const res: Response = await net.fetch(url, { headers, signal, redirect: "follow", cache: "no-store" });
  // where the redirects ended: the body of a plain-http hop is never used
  if (res.url && !allowedUrl(new URL(res.url))) {
    try {
      await res.body?.cancel();
    } catch {
      /* ignore */
    }
    refuse(new URL(res.url));
  }
  const h: Record<string, string> = {};
  res.headers.forEach((v, k) => (h[k.toLowerCase()] = v));
  const reader = res.body ? res.body.getReader() : null;
  return {
    status: res.status,
    headers: h,
    body: {
      async *[Symbol.asyncIterator]() {
        if (!reader) return;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          if (value) yield value;
        }
      },
    },
    close: () => {
      try {
        reader?.cancel().catch(() => {});
      } catch {
        /* ignore */
      }
    },
  };
};

function noProxy(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || /^127\./.test(h)) return true;
  const list = (process.env.NO_PROXY || process.env.no_proxy || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.some((p) => p === "*" || h === p.replace(/^\./, "") || h.endsWith(p.startsWith(".") ? p : `.${p}`));
}

function proxyFor(u: URL): URL | null {
  if (noProxy(u.hostname)) return null;
  const raw = u.protocol === "https:" ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy : process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (!raw) return null;
  try {
    const p = new URL(/^\w+:\/\//.test(raw) ? raw : `http://${raw}`);
    return /^https?:$/.test(p.protocol) ? p : null;
  } catch {
    return null;
  }
}

function proxyAuth(p: URL): Record<string, string> {
  return p.username ? { "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString("base64")}` } : {};
}

/** A TLS socket to host:port through an HTTP CONNECT proxy. */
function tunnel(p: URL, host: string, port: number, signal: AbortSignal): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const mod = p.protocol === "https:" ? https : http;
    const req = mod.request({ host: p.hostname, port: Number(p.port) || (p.protocol === "https:" ? 443 : 80), method: "CONNECT", path: `${host}:${port}`, headers: { host: `${host}:${port}`, ...proxyAuth(p) }, signal });
    req.once("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(Object.assign(new Error(`proxy refused the tunnel (HTTP ${res.statusCode})`), { code: "ECONNREFUSED" }));
      }
      const t = tls.connect({ socket, servername: host });
      t.once("secureConnect", () => resolve(t));
      t.once("error", reject);
    });
    req.once("error", reject);
    req.end();
  });
}

const viaNode: Transport = async (url, headers, signal) => {
  let current = new URL(url);
  for (let hop = 0; hop < 10; hop++) {
    const isHttps = current.protocol === "https:";
    if (!allowedUrl(current)) refuse(current);
    const proxy = proxyFor(current);
    const port = Number(current.port) || (isHttps ? 443 : 80);
    const opts: https.RequestOptions = { method: "GET", headers: { "accept-encoding": "identity", ...headers }, signal };
    let req: http.ClientRequest;
    if (proxy && isHttps) {
      const sock = await tunnel(proxy, current.hostname, port, signal);
      req = https.request({ ...opts, host: current.hostname, port, path: current.pathname + current.search, createConnection: () => sock as any, agent: false });
    } else if (proxy) {
      req = http.request({ ...opts, host: proxy.hostname, port: Number(proxy.port) || 80, path: current.href, headers: { ...opts.headers, ...proxyAuth(proxy) } });
    } else {
      req = (isHttps ? https : http).request(current, opts);
    }
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      req.once("response", resolve);
      req.once("error", reject);
      req.end();
    });
    const status = res.statusCode || 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, current);
      continue;
    }
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
    return {
      status,
      headers: h,
      body: res,
      close: () => res.destroy(),
    };
  }
  throw new ComponentError("network", "too many redirects");
};

const transport = (): Transport => (forced === "electron" || electronNet() ? viaElectron : viaNode);

/** Link an outer signal to a fresh controller (aborting either stops the request). */
function linked(signal?: AbortSignal): AbortController {
  const c = new AbortController();
  if (signal) {
    if (signal.aborted) c.abort();
    else signal.addEventListener("abort", () => c.abort(), { once: true });
  }
  return c;
}

function httpError(status: number, url: string): ComponentError {
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();
  // 429 / 5xx: the server or the network is busy; 403/404/410: the file is gone (needs an app update).
  if (status === 408 || status === 429 || status >= 500) return new ComponentError("network", `${host} answered HTTP ${status}`);
  return new ComponentError("failed", `${host} answered HTTP ${status}`);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", on);
      resolve();
    }, ms);
    const on = () => {
      clearTimeout(t);
      reject(cancelled());
    };
    signal?.addEventListener("abort", on, { once: true });
  });

/** A small text resource (checksum lists, release metadata). */
export async function fetchText(url: string, o: { signal?: AbortSignal; headers?: Record<string, string>; maxBytes?: number; timeoutMs?: number; retries?: number } = {}): Promise<string> {
  const retries = o.retries ?? Math.min(2, tuning.retries);
  for (let attempt = 0; ; attempt++) {
    const c = linked(o.signal);
    const timer = setTimeout(() => c.abort(), o.timeoutMs ?? 30_000);
    try {
      const r = await transport()(url, { "user-agent": USER_AGENT, ...(o.headers || {}) }, c.signal);
      if (r.status !== 200) {
        r.close();
        throw httpError(r.status, url);
      }
      const parts: Buffer[] = [];
      let n = 0;
      for await (const chunk of r.body) {
        n += chunk.length;
        if (n > (o.maxBytes ?? 4_000_000)) {
          r.close();
          throw new ComponentError("failed", `${url} is unexpectedly large`);
        }
        parts.push(Buffer.from(chunk));
      }
      return Buffer.concat(parts).toString("utf8");
    } catch (e: any) {
      const err = o.signal?.aborted ? cancelled() : c.signal.aborted ? new ComponentError("network", `timed out reading ${url}`) : classify(e);
      if (err.code === "network" && attempt < retries) {
        await sleep(tuning.backoffMs * 0.8 * 2 ** attempt, o.signal);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface DownloadResult {
  sha256: string;
  bytes: number;
}

/**
 * Stream `url` into `dest` (created or truncated), hashing as it goes. A dropped connection resumes
 * with a Range request (up to `retries` times); a server without ranges restarts from zero. A stalled
 * connection (no data for `idleMs`) counts as dropped.
 */
export async function downloadFile(url: string, dest: string, o: { signal?: AbortSignal; onProgress?: (bytes: number, total?: number) => void; retries?: number; idleMs?: number; maxBytes?: number } = {}): Promise<DownloadResult> {
  const retries = o.retries ?? tuning.retries;
  let hash = crypto.createHash("sha256");
  let have = 0;
  let total: number | undefined;
  const fh = await fs.promises.open(dest, "w");
  try {
    for (let attempt = 0; ; attempt++) {
      const c = linked(o.signal);
      let idle: NodeJS.Timeout | null = null;
      let stalled = false;
      const arm = () => {
        if (idle) clearTimeout(idle);
        idle = setTimeout(() => ((stalled = true), c.abort()), o.idleMs ?? tuning.idleMs);
      };
      try {
        arm();
        const r = await transport()(url, { "user-agent": USER_AGENT, ...(have ? { range: `bytes=${have}-` } : {}) }, c.signal);
        if (have && r.status === 200) {
          // The server ignored the range: start over.
          hash = crypto.createHash("sha256");
          have = 0;
          await fh.truncate(0);
        } else if (have && r.status !== 206) {
          r.close();
          throw httpError(r.status, url);
        } else if (!have && r.status !== 200) {
          r.close();
          throw httpError(r.status, url);
        }
        const len = Number(r.headers["content-length"]);
        const range = r.headers["content-range"]?.match(/\/(\d+)\s*$/);
        total = range ? Number(range[1]) : isFinite(len) && len > 0 ? have + len : total;
        if (o.maxBytes && total && total > o.maxBytes) {
          r.close();
          throw new ComponentError("failed", `${url} is larger than expected (${total} bytes)`);
        }
        o.onProgress?.(have, total);
        for await (const chunk of r.body) {
          arm();
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
          await fh.write(b, 0, b.length, have);
          hash.update(b);
          have += b.length;
          if (o.maxBytes && have > o.maxBytes) {
            r.close();
            throw new ComponentError("failed", `${url} is larger than expected`);
          }
          o.onProgress?.(have, total);
        }
        if (total !== undefined && have !== total) throw Object.assign(new Error(`connection closed after ${have} of ${total} bytes`), { code: "ECONNRESET" });
        return { sha256: hash.digest("hex"), bytes: have };
      } catch (e: any) {
        const err = o.signal?.aborted ? cancelled() : stalled ? new ComponentError("network", `the download stalled (${url})`) : classify(e);
        if (err.code === "network" && attempt < retries) {
          await sleep(tuning.backoffMs * 2 ** attempt, o.signal);
          continue;
        }
        throw err;
      } finally {
        if (idle) clearTimeout(idle);
      }
    }
  } finally {
    await fh.close().catch(() => {});
  }
}

/** SHA-256 of a file on disk (hex). */
export async function sha256File(file: string, signal?: AbortSignal): Promise<string> {
  const h = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
    if (signal?.aborted) throw cancelled();
    h.update(chunk as Buffer);
  }
  return h.digest("hex");
}

/** The hash for `name` from a checksum list ("<hex>  name", "<hex> *name", or a bare hash). */
export function pickChecksum(text: string, name?: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const l of lines) {
    const m = l.match(/^([a-f0-9]{64})(?:\s+\*?(.+))?$/i);
    if (!m) continue;
    if (!name || !m[2] || m[2].trim().replace(/^\.\//, "") === name) return m[1].toLowerCase();
  }
  return null;
}

/**
 * The system proxy Chromium would use for `url` as HTTP(S)_PROXY values for child processes (uv,
 * Python), when Electron is available and the user has not set them. Empty when direct.
 */
export async function proxyEnvFor(url: string): Promise<Record<string, string>> {
  if (process.env.HTTPS_PROXY || process.env.https_proxy || !process.versions.electron) return {};
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const e = require("electron");
    if (!e?.session?.defaultSession || !e.app?.isReady?.()) return {};
    const r: string = await e.session.defaultSession.resolveProxy(url);
    const m = r.match(/^(?:PROXY|HTTPS)\s+([^\s;]+)/i);
    if (!m) return {};
    const p = `http://${m[1]}`;
    return { HTTPS_PROXY: p, HTTP_PROXY: p };
  } catch {
    return {};
  }
}
