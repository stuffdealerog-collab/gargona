// Models, list prices and the cost of one Messages API response.
//
// Prices are Anthropic's first-party list prices in USD per million tokens, from the claude-api
// reference (cached 2026-10-06) and note 05 §3. They feed the per-task budget and the usage log, so
// re-check them against the pricing page before the E7.2 measurement and before any tariff decision.
import type { BetaMessage, BetaUsage } from "./types.ts";

export const MODELS = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
} as const;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Rates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface ModelPrice extends Rates {
  /** Prompts longer than this (input + cache read + cache write) bill at `long` (Haiku 5.5: 100K). */
  longAbove?: number;
  long?: Rates;
}

export const PRICES_AS_OF = "2026-10-06";

/** Cache writes: 1.25x input for the 5-minute TTL, 2x for 1 hour. Cache reads differ per model. */
function rates(input: number, output: number, cacheRead: number): Rates {
  return { input, output, cacheRead, cacheWrite5m: input * 1.25, cacheWrite1h: input * 2 };
}

export const PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": rates(4, 20, 0.2),
  "claude-sonnet-5-5": rates(2, 10, 0.2),
  "claude-haiku-5-5": { ...rates(0.1, 0.5, 0.01), longAbove: 100_000, long: rates(0.5, 2.5, 0.05) },
  // Server-side refusal fallbacks may serve a turn on an earlier model (fallbacks: "default").
  "claude-opus-5": rates(5, 25, 0.5),
  "claude-opus-4-8": rates(5, 25, 0.5),
  "claude-sonnet-5": rates(2, 10, 0.2),
};

/** Unknown models (a fallback target we have no row for) are priced like the dearest known row. */
const UNKNOWN_PRICE: ModelPrice = rates(5, 25, 0.5);

/**
 * Where `fallbacks: "default"` may route a declined request (the model's allowed_fallback_models,
 * claude-api reference 2026-10-06): Sonnet 5.5 retries cyber and frontier_llm declines on Sonnet 5;
 * Opus 5.5 routes by category to Opus 5 or Opus 4.8. The budget prices a rescue on the dearest.
 */
export const FALLBACK_TARGETS: Record<string, readonly string[]> = {
  "claude-opus-5-5": ["claude-opus-5", "claude-opus-4-8"],
  "claude-sonnet-5-5": ["claude-sonnet-5"],
};

/** Fallback targets of a model; an unlisted model gets an unknown target (priced like the dearest row). */
export function fallbackTargets(model: string): readonly string[] {
  return FALLBACK_TARGETS[model] || ["unknown-fallback-model"];
}

/** Price row for a model id: exact match, else the longest known id it starts with (dated aliases). */
export function priceOf(model: string): { price: ModelPrice; known: boolean } {
  const exact = PRICES[model];
  if (exact) return { price: exact, known: true };
  let best = "";
  for (const id of Object.keys(PRICES)) if (model.startsWith(id + "-") && id.length > best.length) best = id;
  return best ? { price: PRICES[best], known: true } : { price: UNKNOWN_PRICE, known: false };
}

/** Rates for a request of `promptTokens` prompt tokens (Haiku 5.5 has a long-prompt rate card). */
export function ratesFor(model: string, promptTokens: number): Rates {
  const { price } = priceOf(model);
  return price.long && price.longAbove !== undefined && promptTokens > price.longAbove ? price.long : price;
}

export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export const ZERO_TOKENS: TokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };

export function addTokens(a: TokenCounts, b: TokenCounts): TokenCounts {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m, cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h };
}

interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
}

/** The four billed meters of a usage object; cache writes split by TTL when the breakdown is there. */
export function tokensOf(u: UsageLike): TokenCounts {
  const write = u.cache_creation_input_tokens || 0;
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const w5m = u.cache_creation ? u.cache_creation.ephemeral_5m_input_tokens || 0 : write;
  return { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite5m: w5m, cacheWrite1h: w1h };
}

export function promptTokens(t: TokenCounts): number {
  return t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
}

export function costOf(model: string, t: TokenCounts): number {
  const r = ratesFor(model, promptTokens(t));
  return (t.input * r.input + t.output * r.output + t.cacheRead * r.cacheRead + t.cacheWrite5m * r.cacheWrite5m + t.cacheWrite1h * r.cacheWrite1h) / 1e6;
}

export interface CostPart {
  model: string;
  /** usage.iterations entry type ("message", "fallback_message", "advisor_message", "compaction") or "message". */
  kind: string;
  tokens: TokenCounts;
  usd: number;
}

export interface MessageCost {
  usd: number;
  tokens: TokenCounts;
  parts: CostPart[];
  /** The model that produced the returned message. */
  servedBy: string;
  /** A fallback model served this turn (a `fallback_message` iteration). */
  fallback: boolean;
  /** Some part was priced with the fallback row because its model is not in PRICES. */
  unknownPrice: boolean;
  thinkingTokens: number;
}

/**
 * What one response cost. With server-side fallbacks or server tools (advisor) `usage.iterations`
 * is the per-attempt source of truth and the top-level usage covers only the attempt that produced
 * the message, so iterations are summed, each at its own model's rates.
 */
export function messageCost(requestedModel: string, msg: Pick<BetaMessage, "model" | "usage">): MessageCost {
  const usage = msg.usage as BetaUsage;
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : [];
  const parts: CostPart[] = [];
  let unknownPrice = false;
  if (iterations.length) {
    for (const it of iterations as Array<UsageLike & { type?: string; model?: string | null }>) {
      const kind = it.type || "message";
      const model = it.model || (kind === "fallback_message" ? msg.model : requestedModel);
      const tokens = tokensOf(it);
      unknownPrice ||= !priceOf(model).known;
      parts.push({ model, kind, tokens, usd: costOf(model, tokens) });
    }
  } else {
    const model = msg.model || requestedModel;
    const tokens = tokensOf(usage);
    unknownPrice ||= !priceOf(model).known;
    parts.push({ model, kind: "message", tokens, usd: costOf(model, tokens) });
  }
  return {
    usd: parts.reduce((s, p) => s + p.usd, 0),
    tokens: parts.reduce((s, p) => addTokens(s, p.tokens), ZERO_TOKENS),
    parts,
    servedBy: msg.model || requestedModel,
    fallback: iterations.some((it: any) => it?.type === "fallback_message"),
    unknownPrice,
    thinkingTokens: usage.output_tokens_details?.thinking_tokens || 0,
  };
}
