// The per-task dollar budget, enforced before every request.
//
// A response cannot be stopped half-way for money, so the ceiling is enforced up front: before each
// request the ledger prices the request's WORST case and clamps max_tokens so that even that case
// stays inside what is left. When not even a minimal response fits, the request is not sent.
//
// The worst case of one request (worstCaseTerms) is the sum of every attempt the API may bill:
//   - the main attempt: the prompt (the cached prefix at the cache-read rate, the newly appended part
//     at the cache-write rate of the TTL in use; the WHOLE prompt at the cache-write rate when the
//     cache may be cold) plus max_tokens of output, on the dearest model that may serve it (after a
//     server-side fallback, sticky routing may serve later requests on the fallback model);
//   - with server-side fallbacks: a decline at full output followed by a rescue on the dearest
//     allowed fallback model, with a cold cache, plus max_tokens of its output;
//   - with the advisor tool: each allowed consultation re-reads the transcript on the advisor model
//     and writes up to its max_tokens, and the executor resumes after it.
// Actual spend comes from each response's usage (messageCost); a failed attempt that may have been
// billed is charged by the harness too.
import { ratesFor, type Rates } from "./models.ts";

/** Below this the model has no room to think and call a tool: stop instead of sending. */
export const MIN_OUTPUT_TOKENS = 4096;
/** Prompt estimates are rough: price them 10% high. */
export const ESTIMATE_MARGIN = 1.1;
/** Conservative characters per token for ASCII prose, JSON and code (newer tokenizers count more). */
export const CHARS_PER_TOKEN = 3;
/** Cyrillic, Uzbek ʻ and other non-ASCII text tokenizes denser (about 2 characters per token). */
export const NON_ASCII_CHARS_PER_TOKEN = 1.5;
/** Most image tokens one image can cost on the current models (2576 px long edge). */
export const IMAGE_TOKENS_MAX = 4784;

export type CacheTtl = "5m" | "1h";

export interface PromptEstimate {
  /** Tokens the previous request already sent (read from the cache when it is warm). */
  prefixTokens: number;
  /** Tokens appended since (previous output, tool results, the new user turn): written to the cache. */
  newTokens: number;
}

export interface AdvisorShape {
  model: string;
  /** The advisor tool's max_uses (consultations per request). */
  maxUses: number;
  /** The advisor tool's max_tokens (output per consultation). */
  maxTokens: number;
  /** Transcript tokens the advisor's own cache still holds from an earlier consultation (0 = cold). */
  warmPrefixTokens: number;
}

/** Everything the worst case of one request depends on. */
export interface RequestShape {
  /** Models that may serve the main attempt: the requested one, plus a sticky fallback model. */
  models: readonly string[];
  prompt: PromptEstimate;
  /** The cache may be cold (first request, TTL nearly over, another model served, a re-send): price every prompt token as a cache write. */
  cold: boolean;
  ttl: CacheTtl;
  /** Server-side fallbacks are on: a declined attempt can be followed by a rescue on one of these. */
  fallbackModels?: readonly string[];
  advisor?: AdvisorShape;
}

/** The worst case of one request as fixed dollars plus dollars per max_tokens token (no margin yet). */
export interface CostTerms {
  fixedUsd: number;
  perTokenUsd: number;
}

const write = (r: Rates, ttl: CacheTtl) => (ttl === "1h" ? r.cacheWrite1h : r.cacheWrite5m);

export function worstCaseTerms(s: RequestShape): CostTerms {
  const total = s.prompt.prefixTokens + s.prompt.newTokens;
  // Haiku 5.5 switches to its long-prompt card above 100K: decide with the margin applied.
  const card = (model: string) => ratesFor(model, Math.ceil(total * ESTIMATE_MARGIN));
  let mainIn = 0;
  let mainOut = 0;
  let mainWrite = 0;
  for (const model of s.models) {
    const r = card(model);
    const input = s.cold ? total * write(r, s.ttl) : s.prompt.prefixTokens * r.cacheRead + s.prompt.newTokens * write(r, s.ttl);
    mainIn = Math.max(mainIn, input);
    mainOut = Math.max(mainOut, r.output);
    mainWrite = Math.max(mainWrite, write(r, s.ttl));
  }
  let fixed = mainIn;
  let perToken = mainOut;
  if (s.fallbackModels?.length) {
    // A mid-output decline bills the declined attempt in full (above); the rescue reads the whole
    // prompt on a model whose cache for this conversation may be cold.
    let fbIn = 0;
    let fbOut = 0;
    for (const model of s.fallbackModels) {
      const r = card(model);
      fbIn = Math.max(fbIn, total * write(r, s.ttl));
      fbOut = Math.max(fbOut, r.output);
    }
    fixed += fbIn;
    perToken += fbOut;
  }
  const a = s.advisor;
  if (a && a.maxUses > 0) {
    const n = a.maxUses;
    const ra = card(a.model);
    // Each consultation reads the transcript so far (the prompt, the executor's output, earlier
    // advice) on the advisor model: what its cache still holds at the read rate, the rest written.
    const warm = Math.min(Math.max(0, a.warmPrefixTokens), total);
    const read = warm * ra.cacheRead + (total - warm + n * a.maxTokens) * write(ra, s.ttl);
    fixed += n * (read + a.maxTokens * ra.output);
    perToken += n * write(ra, s.ttl);
    // The executor resumes after each consultation: it re-reads the transcript plus the advice and
    // may generate up to max_tokens again.
    fixed += n * (total + n * a.maxTokens) * mainWrite;
    perToken += n * (mainWrite + mainOut);
  }
  return { fixedUsd: fixed / 1e6, perTokenUsd: perToken / 1e6 };
}

export class CostLedger {
  readonly limitUsd: number;
  spentUsd = 0;

  constructor(limitUsd: number) {
    this.limitUsd = limitUsd;
  }

  add(usd: number): void {
    this.spentUsd += usd;
  }

  get remainingUsd(): number {
    return Math.max(0, this.limitUsd - this.spentUsd);
  }

  get exhausted(): boolean {
    return this.spentUsd >= this.limitUsd;
  }

  /** Worst-case cost of a request of this shape with this max_tokens (margin included). */
  worstCaseUsd(shape: RequestShape, maxTokens: number): number {
    const t = worstCaseTerms(shape);
    return (t.fixedUsd + t.perTokenUsd * maxTokens) * ESTIMATE_MARGIN;
  }

  /**
   * The largest max_tokens (up to `desired`) for which the worst case of this request, plus
   * `reserveUsd` kept for something else, stays inside the budget; 0 when not even
   * MIN_OUTPUT_TOKENS fits.
   */
  affordableMaxTokens(shape: RequestShape, desired: number, reserveUsd = 0): number {
    const t = worstCaseTerms(shape);
    const left = this.remainingUsd - reserveUsd - t.fixedUsd * ESTIMATE_MARGIN;
    if (left <= 0 || t.perTokenUsd <= 0) return 0;
    const tokens = Math.floor(left / (t.perTokenUsd * ESTIMATE_MARGIN));
    if (tokens < MIN_OUTPUT_TOKENS) return 0;
    return Math.min(desired, tokens);
  }
}

// CJK ideographs, kana and Hangul: about one token per character.
const DENSE = /[⺀-鿿가-힯豈-﫿]/g;

/** Token estimate of a string: ASCII by length, other scripts denser. */
export function textTokens(s: string): number {
  let ascii = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) < 0x80) ascii++;
  const dense = s.match(DENSE)?.length || 0;
  const other = s.length - ascii - dense;
  return ascii / CHARS_PER_TOKEN + other / NON_ASCII_CHARS_PER_TOKEN + dense;
}

/**
 * Tokens of a base64 image: from its pixel size (PNG, JPEG, GIF, WebP headers; about w*h/750),
 * never more than IMAGE_TOKENS_MAX, and IMAGE_TOKENS_MAX when the size cannot be read.
 */
export function imageTokens(base64: unknown): number {
  if (typeof base64 !== "string" || !base64) return IMAGE_TOKENS_MAX;
  let head: Buffer;
  try {
    head = Buffer.from(base64.slice(0, 87_384), "base64"); // the first 64 KiB hold every header we read
  } catch {
    return IMAGE_TOKENS_MAX;
  }
  const size = imageSize(head);
  if (!size) return IMAGE_TOKENS_MAX;
  return Math.min(IMAGE_TOKENS_MAX, Math.max(1, Math.ceil((size.w * size.h) / 750)));
}

function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length >= 10 && b.toString("latin1", 0, 3) === "GIF") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++; // fill byte
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/** Token estimate of content about to be appended: text by script, images by their pixel size. */
export function estimateTokens(value: unknown): number {
  let tokens = 0;
  const walk = (v: unknown, depth: number): void => {
    if (v == null || depth > 12) return;
    if (typeof v === "string") {
      tokens += textTokens(v);
      return;
    }
    if (typeof v === "number" || typeof v === "boolean") {
      tokens += 2;
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.type === "image") {
        const src = o.source as { data?: unknown } | undefined;
        tokens += imageTokens(src?.data ?? o.data);
        return;
      }
      for (const [k, x] of Object.entries(o)) {
        tokens += (k.length + 4) / CHARS_PER_TOKEN;
        walk(x, depth + 1);
      }
    }
  };
  walk(value, 0);
  return Math.ceil(tokens);
}
