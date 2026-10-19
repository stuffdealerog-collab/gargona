/**
 * Measurement of delivered media (E6.1 «замер длительности»): ffprobe reads the provider's result
 * before the job settles, so the technical checks (wrong_duration, wrong_format, broken_file) judge
 * the file itself and not what the provider says about it. Adapters never copy the requested length
 * into the output; only this measurement (or a mock) fills `durationSec`.
 *
 * Safety of probing a URL the provider gave us:
 *   - only https: URLs; hosts that are IP literals or names resolving to loopback, private,
 *     link-local or otherwise non-public addresses are refused (no probing our own network). IPv6 is
 *     parsed to bytes and allow-listed (global unicast only); IPv4 inside IPv6 (mapped, NAT64, 6to4)
 *     is judged as the IPv4 address it carries;
 *   - ffprobe resolves the name again itself: a DNS answer that changes between our check and its
 *     connect (rebinding) is not caught here — the same trust as redirects below;
 *   - ffprobe gets `-protocol_whitelist https,tls,tcp` (no file:, no concat or subfile tricks) and an
 *     I/O timeout; the whole run has a hard timeout and a cap on its output;
 *   - redirects inside ffprobe are not re-checked (libavformat follows them): the URLs come from the
 *     providers we pay, and E6.2 re-hosts results in our storage before the app imports them.
 *
 * Outcomes: facts → merged into the output (`measured: "ffprobe"`); `unreadable` (ffprobe ran and
 * found no usable stream or duration) → the job's broken_file defect; `unavailable` (no ffprobe,
 * timeout, network) and `refused` (address not allowed) → settled unmeasured, as before E6.1.
 */
import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import net from "node:net";
import type { ModelKind } from "../registry/types.ts";

export interface MediaFacts {
  durationSec?: number;
  width?: number;
  height?: number;
  bytes?: number;
  formatName?: string;
  hasVideo: boolean;
  hasAudio: boolean;
}

export type ProbeErrorCode = "unreadable" | "unavailable" | "refused";

export class ProbeError extends Error {
  readonly code: ProbeErrorCode;
  constructor(code: ProbeErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface MediaProbe {
  probe(url: string, kind: ModelKind): Promise<MediaFacts>;
}

/** Kinds whose length is measured (images and 3D have none). */
export const TIMED_KINDS: ReadonlySet<ModelKind> = new Set(["video", "voice", "music", "sfx"]);

interface FfStream {
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
}

/** Facts from `ffprobe -print_format json -show_format -show_streams`; unreadable when nothing usable is in it. */
export function factsFromFfprobe(json: unknown, kind: ModelKind): MediaFacts {
  const o = (json && typeof json === "object" ? json : {}) as { streams?: FfStream[]; format?: { duration?: string; size?: string; format_name?: string } };
  const streams = Array.isArray(o.streams) ? o.streams : [];
  // A cover image inside an audio file is a "video" stream with attached_pic: not a video.
  const video = streams.filter((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.filter((s) => s.codec_type === "audio");
  const num = (v: unknown) => (typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN);
  const durations = [num(o.format?.duration), ...[...video, ...audio].map((s) => num(s.duration))].filter((d) => Number.isFinite(d) && d > 0);
  const facts: MediaFacts = { hasVideo: video.length > 0, hasAudio: audio.length > 0 };
  if (durations.length) facts.durationSec = Math.round(durations[0] * 1000) / 1000;
  const size = num(o.format?.size);
  if (Number.isFinite(size) && size >= 0) facts.bytes = size;
  if (o.format?.format_name) facts.formatName = o.format.format_name;
  if (video[0]?.width) facts.width = video[0].width;
  if (video[0]?.height) facts.height = video[0].height;
  if (!streams.length) throw new ProbeError("unreadable", "no streams in the file");
  if (TIMED_KINDS.has(kind) && facts.durationSec === undefined) throw new ProbeError("unreadable", "no duration in the file");
  return facts;
}

/** IPv4 special-purpose ranges (IANA registry) that are not reachable on the public internet. */
function isPublicV4(b: readonly number[]): boolean {
  const [a, c, d] = b;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this network, private, loopback, multicast, reserved, broadcast
  if (a === 100 && c >= 64 && c <= 127) return false; // 100.64.0.0/10 CGNAT
  if (a === 169 && c === 254) return false; // link-local, cloud metadata
  if (a === 172 && c >= 16 && c <= 31) return false;
  if (a === 192 && c === 168) return false;
  if (a === 192 && c === 0 && (d === 0 || d === 2)) return false; // 192.0.0.0/24 IETF, 192.0.2.0/24 TEST-NET-1
  if (a === 192 && c === 88 && d === 99) return false; // 6to4 relay anycast (deprecated)
  if (a === 198 && (c === 18 || c === 19)) return false; // benchmarking
  if (a === 198 && c === 51 && d === 100) return false; // TEST-NET-2
  if (a === 203 && c === 0 && d === 113) return false; // TEST-NET-3
  return true;
}

/**
 * An IPv6 literal as 16 bytes; null when it is not one. Any spelling net.isIP accepts: "::"
 * compression, a dotted IPv4 tail, the hex form the URL parser writes ("[::ffff:127.0.0.1]" becomes
 * "::ffff:7f00:1"). A zone id ("fe80::1%eth0") is refused: scoped addresses are link-local.
 */
export function ipv6Bytes(ip: string): number[] | null {
  if (net.isIP(ip) !== 6 || ip.includes("%")) return null;
  let s = ip.toLowerCase();
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (dotted) s = `${s.slice(0, dotted.index)}0:0`; // two groups, overwritten below
  const groups = (part: string) => (part ? part.split(":").map((h) => parseInt(h, 16)) : []);
  let all: number[];
  const gap = s.indexOf("::");
  if (gap >= 0) {
    const head = groups(s.slice(0, gap));
    const tail = groups(s.slice(gap + 2));
    all = [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
  } else all = groups(s);
  if (all.length !== 8 || all.some((g) => !(g >= 0 && g <= 0xffff))) return null;
  const bytes = all.flatMap((g) => [g >> 8, g & 0xff]);
  if (dotted) bytes.splice(12, 4, ...dotted.slice(1, 5).map(Number));
  return bytes;
}

/**
 * Allow-list: only global unicast (2000::/3) outside its special blocks is public. Forms that carry
 * an IPv4 address (mapped, compatible, SIIT, NAT64 64:ff9b::/96, 6to4 2002::/16) are judged by that
 * IPv4 address, so [::ffff:127.0.0.1], [::ffff:a9fe:a9fe] (169.254.169.254) or [2002:a00:1::] (10.0.0.1)
 * cannot reach our network.
 */
function isPublicV6(b: readonly number[]): boolean {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = b.slice(12, 16);
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return isPublicV4(v4); // ::ffff:0:0/96 IPv4-mapped
  if (zero(0, 12)) return isPublicV4(v4); // ::/96 IPv4-compatible (also ::, ::1 → 0.0.0.x)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0) return isPublicV4(v4); // ::ffff:0:0:0/96 SIIT
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return zero(4, 12) ? isPublicV4(v4) : false; // NAT64; 64:ff9b:1::/48 is local
  if (b[0] === 0x20 && b[1] === 0x02) return isPublicV4(b.slice(2, 6)); // 2002::/16 6to4
  if ((b[0] & 0xe0) !== 0x20) return false; // outside 2000::/3: ULA fc00::/7, link-local, site-local fec0::/10, multicast, 100::/64, reserved
  if (b[0] === 0x20 && b[1] === 0x01) {
    if (b[2] === 0x00 && b[3] === 0x00) return false; // 2001::/32 Teredo (an obfuscated IPv4 inside)
    if (b[2] === 0x00 && b[3] === 0x02 && b[4] === 0x00 && b[5] === 0x00) return false; // 2001:2::/48 benchmarking
    if (b[2] === 0x00 && (b[3] & 0xf0) === 0x10) return false; // 2001:10::/28 ORCHID
    if (b[2] === 0x00 && (b[3] & 0xf0) === 0x20) return false; // 2001:20::/28 ORCHIDv2
    if (b[2] === 0x0d && b[3] === 0xb8) return false; // 2001:db8::/32 documentation
  }
  if (b[0] === 0x3f && (b[1] & 0xf0) === 0xf0) return false; // 3fff::/20 documentation
  return true;
}

/** Addresses we let ffprobe connect to: public IPv4 and global-unicast IPv6 (default deny). */
export function isPublicAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return isPublicV4(ip.split(".").map(Number));
  if (v === 6) {
    const bytes = ipv6Bytes(ip);
    return bytes !== null && isPublicV6(bytes);
  }
  return false;
}

export interface FfprobeOptions {
  /** ffprobe executable (GATEWAY_FFPROBE). */
  bin: string;
  timeoutMs?: number;
  /** Tests only: let `file:` paths through (never in the gateway). */
  allowFiles?: boolean;
  /** Tests: replace DNS. */
  resolve?: (host: string) => Promise<string[]>;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export function createFfprobe(opts: FfprobeOptions): MediaProbe {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const resolve = opts.resolve ?? defaultResolve;
  const run = (args: string[]) =>
    new Promise<string>((ok, fail) => {
      execFile(opts.bin, args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { killed?: boolean };
          if (e.code === "ENOENT") return fail(new ProbeError("unavailable", `ffprobe not found (${opts.bin})`));
          if (e.killed) return fail(new ProbeError("unavailable", "ffprobe timed out"));
          const msg = String(stderr || e.message).trim().slice(0, 300);
          // Network trouble is not the file's fault.
          if (/Connection|timed out|resolve|Server returned 5\d\d|I\/O error|Network/i.test(msg)) return fail(new ProbeError("unavailable", msg));
          return fail(new ProbeError("unreadable", msg || "ffprobe failed"));
        }
        ok(stdout);
      });
    });
  return {
    async probe(target, kind) {
      let input: string;
      let whitelist = "https,tls,tcp";
      if (opts.allowFiles && !/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
        input = target;
        whitelist = "file";
      } else {
        let url: URL;
        try {
          url = new URL(target);
        } catch {
          throw new ProbeError("refused", "not a URL");
        }
        if (url.protocol !== "https:") throw new ProbeError("refused", `only https URLs are probed, not ${url.protocol}`);
        const host = url.hostname.replace(/^\[|\]$/g, "");
        const addrs = net.isIP(host) ? [host] : await resolve(host).catch(() => [] as string[]);
        if (!addrs.length) throw new ProbeError("unavailable", `cannot resolve ${host}`);
        if (!addrs.every(isPublicAddress)) throw new ProbeError("refused", `${host} resolves to a non-public address`);
        input = url.toString();
      }
      const stdout = await run([
        "-v", "error",
        "-protocol_whitelist", whitelist,
        ...(whitelist === "file" ? [] : ["-rw_timeout", String(Math.min(timeoutMs, 20_000) * 1000)]),
        "-print_format", "json",
        "-show_format", "-show_streams",
        "-i", input,
      ]);
      let json: unknown;
      try {
        json = JSON.parse(stdout);
      } catch {
        throw new ProbeError("unreadable", "ffprobe output is not JSON");
      }
      return factsFromFfprobe(json, kind);
    },
  };
}
