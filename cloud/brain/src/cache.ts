// E7.3: prompt-cache markers (note 05 §3 item 1: a frozen system prompt and toolset, cache reads at
// 0.1x on Sonnet 5.5 / Haiku 5.5 and 0.05x on Opus 5.5).
//
// Where the breakpoints go:
//   - the live loop (request.ts buildParams): one on the system prompt (it caches the tools before it
//     too) plus the top-level automatic marker that moves with the growing conversation;
//   - a routine series (routine.ts) and background batches (batch.ts): one on the system prompt and
//     one on the shared material (a transcript, the style guide, the library's listing) that every item
//     of the series repeats, and none after the item itself: an item is read once, so writing it to the
//     cache would cost 1.25x for nothing. Batches use the 1-hour TTL (a batch can take longer than
//     5 minutes to reach the next request with the same prefix).
//
// The checks (cacheMarkerProblems): at most 4 breakpoints per request (the automatic marker counts as
// one), and a longer TTL never after a shorter one in the prompt order tools -> system -> messages.
// Prefixes shorter than the model's minimum cacheable length are simply not cached (no error, no
// write charge), so short shared material may carry a marker.
import type { CacheTtl } from "./budget.ts";
import type { BrainConfig } from "./config.ts";
import { cacheControl } from "./request.ts";
import type { BetaMessageParam, BetaTextBlockParam, MessageStreamParams } from "./types.ts";

export const MAX_CACHE_BREAKPOINTS = 4;
/** Batches: the 1-hour TTL. */
export const BATCH_CACHE_TTL: CacheTtl = "1h";

export interface Breakpoint {
  /** "auto" (top-level), "tools[i]", "system[i]" or "messages[i].content[j]". */
  at: string;
  ttl: CacheTtl;
}

type Marked = { cache_control?: { type?: string; ttl?: string } | null };
const ttlOf = (c: Marked["cache_control"]): CacheTtl => (c && c.ttl === "1h" ? "1h" : "5m");

/** The breakpoints of a request body in prompt order (the automatic marker last: it lands on the final block). */
export function breakpointsOf(params: Pick<MessageStreamParams, "tools" | "system" | "messages"> & { cache_control?: unknown }): Breakpoint[] {
  const out: Breakpoint[] = [];
  (params.tools || []).forEach((t, i) => {
    const c = (t as Marked).cache_control;
    if (c) out.push({ at: `tools[${i}]`, ttl: ttlOf(c) });
  });
  if (Array.isArray(params.system)) {
    params.system.forEach((b, i) => {
      const c = (b as Marked).cache_control;
      if (c) out.push({ at: `system[${i}]`, ttl: ttlOf(c) });
    });
  }
  params.messages.forEach((m, i) => {
    if (typeof m.content === "string") return;
    m.content.forEach((b, j) => {
      const c = (b as Marked).cache_control;
      if (c) out.push({ at: `messages[${i}].content[${j}]`, ttl: ttlOf(c) });
    });
  });
  const auto = params.cache_control as Marked["cache_control"];
  if (auto) out.push({ at: "auto", ttl: ttlOf(auto) });
  return out;
}

/** What is wrong with a request's cache markers (empty: fine). */
export function cacheMarkerProblems(params: Parameters<typeof breakpointsOf>[0]): string[] {
  const bps = breakpointsOf(params);
  const problems: string[] = [];
  if (bps.length > MAX_CACHE_BREAKPOINTS) problems.push(`${bps.length} cache breakpoints (at most ${MAX_CACHE_BREAKPOINTS})`);
  let short: Breakpoint | null = null;
  for (const b of bps) {
    if (b.ttl === "5m") short ??= b;
    else if (short) problems.push(`a 1h breakpoint at ${b.at} after a 5m one at ${short.at}`);
  }
  return problems;
}

export interface SeriesPrompt {
  /** The fixed instructions of the series (cached). */
  system: string;
  /** Material every item repeats (cached with its own breakpoint), or none. */
  shared?: string;
  /** This item's own input (not cached). */
  item: string;
}

/**
 * One request of a routine series or a batch item: adaptive thinking at the config's effort, no
 * tools, the system prompt and the shared material marked, the item unmarked, no automatic marker.
 */
export function seriesParams(config: BrainConfig, p: SeriesPrompt, maxTokens: number, ttl: CacheTtl): MessageStreamParams {
  const system: BetaTextBlockParam[] = [{ type: "text", text: p.system, cache_control: cacheControl(ttl) }];
  const content: BetaTextBlockParam[] = [];
  if (p.shared) content.push({ type: "text", text: `<shared>\n${p.shared}\n</shared>`, cache_control: cacheControl(ttl) });
  content.push({ type: "text", text: p.item });
  const messages: BetaMessageParam[] = [{ role: "user", content }];
  return {
    model: config.model,
    max_tokens: maxTokens,
    system,
    messages,
    thinking: { type: "adaptive" },
    output_config: { effort: config.effort },
  };
}

