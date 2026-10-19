// The Cloud head's downloader (E6.2): fetches a finished job's file from the address the gateway gave,
// into the project's workspace. The gateway is ours, but an answer from the network never makes the
// app fetch from the creator's own computer or network (decision 13 №233; cloud/brain cloud-head.ts
// safeDownloadUrl, L266–300 of the source):
//   - every address, the first and each redirect, passes safeDownloadUrl (https, a public host name, no
//     IP literal, no local name, no credentials) and assertPublicUrl (every address the name resolves to
//     is public), and the socket connects to an address checked at connect time (publicLookup: no second
//     lookup a rebinding DNS server could answer differently);
//   - the only exception is the exact origin (scheme, host, port) of the owner's local gateway that the
//     app started itself: never another loopback address or port, and its headers (the owner token) go
//     to that origin only;
//   - the body stops at maxBytes as it streams, whatever Content-Length says or does not say; a
//     compressed answer is refused (no decompression bomb), and the whole download has a deadline and an
//     idle timeout;
//   - the answer's type must be one of CLOUD_MEDIA_TYPES or CLOUD_MODEL_TYPES (a 3D model: .glb), and a
//     generic octet-stream takes the job's own type.
// The file is written as <name>.part and renamed when complete; a refused or broken download leaves nothing.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { assertPublicUrl, publicLookup } from "../engine/research";
import { CLOUD_MEDIA_TYPES, safeDownloadUrl, trustedLocalUrl } from "./cloud-vendor/cloud-head.js";

export type CloudDownloadCode = "unsafe_url" | "too_many_redirects" | "http_status" | "unsupported_type" | "encoding" | "too_large" | "timeout" | "network" | "aborted";

export class CloudDownloadError extends Error {
  readonly code: CloudDownloadCode;
  constructor(code: CloudDownloadCode, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

export interface CloudDownloadOptions {
  /** Stop here while the body streams (CloudImportPlan.maxBytes). */
  maxBytes: number;
  /** The exact origin of the owner's local gateway the app started, the one non-public address allowed. */
  trustedOrigin?: string | null;
  /** Headers for the trusted origin only (never sent anywhere else, not across a redirect). */
  trustedHeaders?: Record<string, string>;
  /** The type the job declared: a generic answer type (octet-stream, none) takes it. */
  expectedMime?: string;
  /** The whole download (default 15 min). */
  timeoutMs?: number;
  /** No byte for this long (default 60 s). */
  idleMs?: number;
  /** Default 5. */
  maxRedirects?: number;
  signal?: AbortSignal;
}

export interface CloudDownloadResult {
  file: string;
  bytes: number;
  mime: string;
  /** The address the file finally came from. */
  url: string;
}

export const GENERIC_TYPES: ReadonlySet<string> = new Set(["", "application/octet-stream", "binary/octet-stream", "application/binary"]);
const GENERIC = GENERIC_TYPES;

/** 3D models a Cloud job may deliver (kind 3d, sprint 5a): a binary glTF only (one file, no side files). */
export const CLOUD_MODEL_TYPES: Readonly<Record<string, { ext: string; media: "model" }>> = { "model/gltf-binary": { ext: "glb", media: "model" } };
/** Every type the downloader takes. */
const TYPES: Readonly<Record<string, { ext: string; media: string }>> = { ...CLOUD_MEDIA_TYPES, ...CLOUD_MODEL_TYPES };

/** An address for messages: no query (a signed address is a credential), no credentials. */
export function shownUrl(u: URL | string): string {
  try {
    const x = typeof u === "string" ? new URL(u) : u;
    return `${x.protocol}//${x.host}${x.pathname}`.slice(0, 200);
  } catch {
    return "(not an address)";
  }
}

/** Whether `u` may be fetched: the trusted origin as it is, anything else public only (throws). */
async function checkAddress(u: URL, trustedOrigin: string | null | undefined, from?: URL): Promise<boolean> {
  if (trustedLocalUrl(u.href, trustedOrigin)) return true;
  const where = from ? `${shownUrl(from)} redirects to ${shownUrl(u)}` : shownUrl(u);
  const safe = safeDownloadUrl(u.href);
  if (!safe) throw new CloudDownloadError("unsafe_url", `${where}: Gargona downloads Cloud files only from public https addresses`);
  try {
    await assertPublicUrl(safe);
  } catch (e: any) {
    throw new CloudDownloadError(e?.code === "NETWORK" ? "network" : "unsafe_url", `${where}: ${e?.message || e}`);
  }
  return false;
}

function request(u: URL, trusted: boolean, headers: Record<string, string>, signal: AbortSignal): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const opts: https.RequestOptions & { autoSelectFamilyAttemptTimeout?: number } = {
      method: "GET",
      headers: { "Accept-Encoding": "identity", "User-Agent": "Gargona", ...headers },
      agent: false,
      signal,
      // a public address connects only where publicLookup checked it resolves (no second lookup)
      ...(trusted ? {} : { lookup: publicLookup as any, autoSelectFamilyAttemptTimeout: 2500 }),
    };
    const req = mod.request(u, opts, resolve);
    req.on("error", reject);
    req.end();
  });
}

/**
 * Download a Cloud job's file to `dest` (its folder must exist). Throws CloudDownloadError; on any
 * failure nothing is left at `dest` or `dest.part`.
 */
export async function downloadCloudFile(address: string, dest: string, o: CloudDownloadOptions): Promise<CloudDownloadResult> {
  const maxBytes = Math.max(1, Math.floor(o.maxBytes));
  const maxRedirects = o.maxRedirects ?? 5;
  const ctrl = new AbortController();
  let why: "timeout" | "idle" | "aborted" | null = null;
  const stop = (w: "timeout" | "idle" | "aborted") => {
    if (!why) why = w;
    ctrl.abort();
  };
  const onAbort = () => stop("aborted");
  if (o.signal?.aborted) stop("aborted");
  o.signal?.addEventListener("abort", onAbort, { once: true });
  const deadline = setTimeout(() => stop("timeout"), o.timeoutMs ?? 15 * 60_000);
  const idleMs = o.idleMs ?? 60_000;
  let idle = setTimeout(() => stop("idle"), idleMs);
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stop("idle"), idleMs);
  };
  const part = `${dest}.part`;
  let out: fs.WriteStream | null = null;
  const failed = (e: any): CloudDownloadError => {
    if (e instanceof CloudDownloadError) return e;
    if (why === "timeout") return new CloudDownloadError("timeout", `the download took longer than ${Math.round((o.timeoutMs ?? 15 * 60_000) / 1000)} s`);
    if (why === "idle") return new CloudDownloadError("timeout", `no data for ${Math.round(idleMs / 1000)} s`);
    if (why === "aborted") return new CloudDownloadError("aborted", "the download was cancelled");
    if (e?.code === "PRIVATE_HOST") return new CloudDownloadError("unsafe_url", String(e?.message || e));
    return new CloudDownloadError("network", String(e?.message || e).slice(0, 300));
  };
  try {
    let cur: URL;
    try {
      cur = new URL(address);
    } catch {
      throw new CloudDownloadError("unsafe_url", "the job's file address is not an address");
    }
    let trusted = await checkAddress(cur, o.trustedOrigin);
    // the local gateway's origin is trusted only in a chain that starts there (no public answer leads to it)
    const localChain = trusted;
    let res: http.IncomingMessage;
    for (let hop = 0; ; hop++) {
      res = await request(cur, trusted, trusted ? o.trustedHeaders || {} : {}, ctrl.signal);
      touch();
      const status = res.statusCode || 0;
      const loc = status >= 300 && status < 400 ? res.headers.location : undefined;
      if (!loc) break;
      res.resume();
      if (hop >= maxRedirects) throw new CloudDownloadError("too_many_redirects", `more than ${maxRedirects} redirects from ${shownUrl(address)}`);
      let next: URL;
      try {
        next = new URL(loc, cur);
      } catch {
        throw new CloudDownloadError("unsafe_url", `${shownUrl(cur)} redirects to an invalid address`);
      }
      trusted = await checkAddress(next, localChain ? o.trustedOrigin : null, cur);
      cur = next;
    }
    const status = res.statusCode || 0;
    if (status < 200 || status >= 300) {
      res.resume();
      throw new CloudDownloadError("http_status", `HTTP ${status} from ${shownUrl(cur)}`);
    }
    const enc = String(res.headers["content-encoding"] || "identity").trim().toLowerCase();
    if (enc && enc !== "identity") {
      res.destroy();
      throw new CloudDownloadError("encoding", `${shownUrl(cur)} answered with a ${enc}-compressed body, which Gargona does not unpack`);
    }
    const said = String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const expected = String(o.expectedMime || "").split(";")[0].trim().toLowerCase();
    const mime = TYPES[said] ? said : GENERIC.has(said) && TYPES[expected] ? expected : null;
    if (!mime || (TYPES[expected] && TYPES[expected].media !== TYPES[mime].media)) {
      res.destroy();
      throw new CloudDownloadError("unsupported_type", `${shownUrl(cur)} answered with ${said || "no type"}${expected ? ` for a ${expected} job` : ""}`);
    }
    const declared = Number(res.headers["content-length"]);
    if (res.headers["content-length"] !== undefined && Number.isFinite(declared) && declared > maxBytes) {
      res.destroy();
      throw new CloudDownloadError("too_large", `${shownUrl(cur)} announces ${declared} bytes, more than ${maxBytes}`);
    }
    out = fs.createWriteStream(part, { flags: "w" });
    const sink = out;
    const sinkError = new Promise<never>((_, reject) => sink.once("error", reject));
    sinkError.catch(() => {});
    let bytes = 0;
    for await (const chunk of res as AsyncIterable<Buffer>) {
      touch();
      bytes += chunk.length;
      // counted as it streams: a missing or lying Content-Length changes nothing
      if (bytes > maxBytes) {
        res.destroy();
        throw new CloudDownloadError("too_large", `${shownUrl(cur)} sent more than ${maxBytes} bytes`);
      }
      if (!sink.write(chunk)) await Promise.race([new Promise((r) => sink.once("drain", r)), sinkError]);
    }
    if (res.headers["content-length"] !== undefined && Number.isFinite(declared) && bytes !== declared) throw new CloudDownloadError("network", `${shownUrl(cur)} ended after ${bytes} of ${declared} bytes`);
    if (!bytes) throw new CloudDownloadError("network", `${shownUrl(cur)} sent an empty file`);
    await Promise.race([new Promise<void>((r) => sink.end(() => r())), sinkError]);
    out = null;
    fs.renameSync(part, dest);
    return { file: dest, bytes, mime, url: cur.href };
  } catch (e: any) {
    const open = out as fs.WriteStream | null;
    // closed before the file is removed (Windows keeps an open file)
    if (open && !open.closed)
      await new Promise<void>((r) => {
        open.once("close", () => r());
        open.destroy();
      });
    try {
      fs.rmSync(part, { force: true });
    } catch {
      /* gone */
    }
    throw failed(e);
  } finally {
    clearTimeout(deadline);
    clearTimeout(idle);
    o.signal?.removeEventListener("abort", onAbort);
  }
}
