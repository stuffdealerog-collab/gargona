/**
 * Download of a delivered result to the check worker's own disk (E1.3: the judge checks our copy,
 * never a file the client hands us). Safer than ffprobe's own fetch (media/probe.ts):
 *   - https only; every address the name resolves to must be public (isPublicAddress), and the
 *     connection goes to the address we checked (`lookup` is pinned: no DNS rebinding in between);
 *   - redirects are followed by hand (at most 3), each target checked the same way;
 *   - a size cap (Content-Length and the bytes actually read) and an overall timeout;
 *   - a provider whose result URL needs its key (Veo's video.uri on the Gemini API) gets it only on a
 *     request to exactly that https host (`auth`), never on a redirect target elsewhere.
 * Failures: `refused` (not https, a non-public address, too many redirects), `too_large`, `gone`
 * (4xx: the provider no longer serves it), `unavailable` (network, 5xx, timeout). None is the file's
 * fault: the check then has no verdict and the job keeps its settlement (never a refund on a guess).
 */
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import net from "node:net";
import path from "node:path";
import { lookup } from "node:dns/promises";
import { isPublicAddress } from "../media/probe.ts";

export type DownloadErrorCode = "refused" | "too_large" | "gone" | "unavailable";

export class DownloadError extends Error {
  readonly code: DownloadErrorCode;
  constructor(code: DownloadErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface FetchedFile {
  path: string;
  bytes: number;
  mime: string | null;
}

export interface OutputFetcher {
  /** Save the result at `url` into `dir` (a fresh private folder) and say where. */
  fetch(url: string, dir: string): Promise<FetchedFile>;
}

/** What https.get gets: url, a pinned lookup and the abort signal; tests replace it. */
export type HttpsGet = (url: URL, opts: { lookup: LookupFunction; signal: AbortSignal; headers: Record<string, string> }) => Promise<IncomingMessage>;

/** Headers for one exact https host (e.g. x-goog-api-key for generativelanguage.googleapis.com). */
export interface DownloadAuth {
  host: string;
  headers: Record<string, string>;
}

export interface HttpsFetcherOptions {
  maxBytes?: number;
  auth?: readonly DownloadAuth[];
  timeoutMs?: number;
  maxRedirects?: number;
  resolve?: (host: string) => Promise<string[]>;
  get?: HttpsGet;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

const defaultGet: HttpsGet = (url, opts) =>
  new Promise((ok, fail) => {
    const req = https.get(url, { lookup: opts.lookup, signal: opts.signal, headers: opts.headers }, ok);
    req.on("error", fail);
  });

const EXT: Record<string, string> = { "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/ogg": ".ogg" };

/** A pinned lookup: whatever name the agent asks for, it connects to the address we checked. */
function pinned(address: string): LookupFunction {
  const family = net.isIP(address);
  return ((_host: string, options: { all?: boolean }, cb: (err: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void) => {
    if (options?.all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  }) as unknown as LookupFunction;
}

export function createHttpsFetcher(o: HttpsFetcherOptions = {}): OutputFetcher {
  const maxBytes = o.maxBytes ?? 200 * 1024 * 1024;
  const timeoutMs = o.timeoutMs ?? 120_000;
  const maxRedirects = o.maxRedirects ?? 3;
  const resolve = o.resolve ?? defaultResolve;
  const get = o.get ?? defaultGet;
  const authFor = (u: URL): Record<string, string> => (u.protocol === "https:" ? (o.auth ?? []).find((a) => a.host.toLowerCase() === u.hostname)?.headers : undefined) ?? {};
  return {
    async fetch(raw, dir) {
      const signal = AbortSignal.timeout(timeoutMs);
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new DownloadError("refused", "not a URL");
      }
      for (let hop = 0; ; hop++) {
        if (url.protocol !== "https:") throw new DownloadError("refused", `only https results are downloaded, not ${url.protocol}`);
        if (url.username || url.password) throw new DownloadError("refused", "credentials in the URL");
        const host = url.hostname.replace(/^\[|\]$/g, "");
        const addrs = net.isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
        if (!addrs.length) throw new DownloadError("unavailable", `cannot resolve ${host}`);
        if (!addrs.every(isPublicAddress)) throw new DownloadError("refused", `${host} resolves to a non-public address`);
        let res: IncomingMessage;
        try {
          res = await get(url, { lookup: pinned(addrs[0]), signal, headers: { accept: "*/*", "user-agent": "gargona-gateway-check/1", ...authFor(url) } });
        } catch (e) {
          throw new DownloadError("unavailable", `download failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (hop >= maxRedirects) throw new DownloadError("refused", "too many redirects");
          url = new URL(res.headers.location, url);
          continue;
        }
        if (status >= 400 && status < 500) {
          res.resume();
          throw new DownloadError("gone", `HTTP ${status}`);
        }
        if (status < 200 || status >= 300) {
          res.resume();
          throw new DownloadError("unavailable", `HTTP ${status}`);
        }
        const declared = Number(res.headers["content-length"] ?? NaN);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          throw new DownloadError("too_large", `${declared} bytes is over the ${maxBytes}-byte cap`);
        }
        const mime = typeof res.headers["content-type"] === "string" ? res.headers["content-type"].split(";")[0].trim().toLowerCase() : null;
        const ext = path.extname(url.pathname).toLowerCase();
        const file = path.join(dir, `output${(mime && EXT[mime]) ?? (/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ".bin")}`);
        let bytes = 0;
        await new Promise<void>((ok, fail) => {
          const out = fs.createWriteStream(file, { flags: "wx" });
          res.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              res.destroy();
              out.destroy();
              fail(new DownloadError("too_large", `more than ${maxBytes} bytes`));
            }
          });
          res.on("error", (e) => {
            out.destroy();
            fail(new DownloadError("unavailable", `download interrupted: ${e.message}`));
          });
          out.on("error", (e) => fail(new DownloadError("unavailable", `cannot write the copy: ${e.message}`)));
          out.on("finish", () => ok());
          res.pipe(out);
        });
        return { path: file, bytes, mime };
      }
    },
  };
}
