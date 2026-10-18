// Request shape of the cloud brain and the handling of the response content.
//
// Every request: adaptive thinking (Opus 5.5 / Sonnet 5.5 / Haiku 5.5 accept nothing else), an explicit
// effort, streaming, a frozen system prompt with a cache breakpoint (caches tools + system) plus
// automatic caching of the growing conversation, tool_choice left at auto (forced tool use is a 400 on
// Opus 5.5 and Sonnet 5.5), a task budget for unattended loops, and server-side refusal fallbacks
// (`fallbacks: "default"`) on Opus 5.5 and Sonnet 5.5 (Haiku 5.5 has none).
import type { CacheTtl } from "./budget.ts";
import type { BrainConfig } from "./config.ts";
import type { AnthropicBeta, BetaContentBlock, BetaContentBlockParam, BetaMessageParam, BetaTextBlockParam, BetaToolUnion, BetaToolUseBlock, MessageStreamParams } from "./types.ts";

export type { CacheTtl } from "./budget.ts";

export const BETA = {
  taskBudgets: "task-budgets-2026-03-13",
  fallbackDefault: "server-side-fallback-2026-07-01",
  displayUpdates: "thinking-display-updates-2026-08-18",
  thinkingBinding: "thinking-binding-controls-2026-08-01",
  advisor: "advisor-tool-2026-03-01",
} as const satisfies Record<string, AnthropicBeta>;

export type BlockBinding = "error" | "drop_block" | false;

export function cacheControl(ttl: CacheTtl): { type: "ephemeral"; ttl?: "1h" } {
  return ttl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
}

/** The system prompt as one cached text block (the breakpoint caches the tools before it too). */
export function systemBlocks(text: string, ttl: CacheTtl): BetaTextBlockParam[] {
  return [{ type: "text", text, cache_control: cacheControl(ttl) }];
}

/**
 * Advisor consultations per request and output per consultation. Each consultation re-reads the
 * whole transcript on the advisor model, so both are capped and priced into the task budget.
 */
export const ADVISOR_MAX_USES = 2;
export const ADVISOR_MAX_TOKENS = 2048;

/** Advisor (beta, server tool): the executor consults a stronger model mid-generation; its prompt is cached. */
export function advisorTool(model: string, ttl: CacheTtl = "5m"): BetaToolUnion {
  return { type: "advisor_20260301", name: "advisor", model, max_uses: ADVISOR_MAX_USES, max_tokens: ADVISOR_MAX_TOKENS, caching: { type: "ephemeral", ttl } };
}

export interface ParamsInput {
  config: BrainConfig;
  system: BetaTextBlockParam[];
  /** Built once per task and reused as-is: any change would invalidate the cache and the thinking. */
  tools: BetaToolUnion[];
  messages: BetaMessageParam[];
  maxTokens: number;
  /** Advisory token budget, or null (interactive sessions, single helper calls). */
  taskBudget: number | null;
  blockBinding: BlockBinding;
  cacheTtl: CacheTtl;
  /** Send server-side fallbacks on this request (default: the config's). The budget turns them off when a rescue no longer fits. */
  fallbacks?: boolean;
}

export function buildParams(p: ParamsInput): MessageStreamParams {
  const betas: AnthropicBeta[] = [];
  const thinking: NonNullable<MessageStreamParams["thinking"]> & { display?: "updates"; block_binding?: { prefix_mismatch_behavior: "error" | "drop_block" } } = { type: "adaptive" };
  if (p.config.progressUpdates) {
    thinking.display = "updates";
    betas.push(BETA.displayUpdates);
  }
  if (p.blockBinding) {
    // Explicit, as advised: the history is append-only, so a prefix mismatch means a harness bug; it is
    // logged from input_transformations either way.
    thinking.block_binding = { prefix_mismatch_behavior: p.blockBinding };
    betas.push(BETA.thinkingBinding);
  }
  const output_config: NonNullable<MessageStreamParams["output_config"]> = { effort: p.config.effort };
  if (p.taskBudget) {
    // Same value on every request of the task, and no `remaining`: the server tracks the countdown.
    output_config.task_budget = { type: "tokens", total: p.taskBudget };
    betas.push(BETA.taskBudgets);
  }
  const params: MessageStreamParams = {
    model: p.config.model,
    max_tokens: p.maxTokens,
    system: p.system,
    messages: p.messages,
    thinking,
    output_config,
    cache_control: cacheControl(p.cacheTtl),
  };
  if (p.tools.length) params.tools = p.tools;
  if (p.config.fallbacks && p.fallbacks !== false) {
    params.fallbacks = "default";
    betas.push(BETA.fallbackDefault);
  }
  if (p.config.advisor && p.tools.some((t) => (t as { type?: string }).type === "advisor_20260301")) betas.push(BETA.advisor);
  if (betas.length) params.betas = betas;
  return params;
}

/** Index of the last `fallback` block (the switch to the model that served the rest), or -1. */
export function fallbackBoundary(content: BetaContentBlock[]): number {
  for (let i = content.length - 1; i >= 0; i--) if (content[i].type === "fallback") return i;
  return -1;
}

/**
 * The assistant turn as it goes back into the history. Unchanged, except after a mid-output fallback:
 * before the last `fallback` block only text blocks, paired server-tool blocks and the fallback
 * markers stay; thinking, redacted thinking, client tool_use blocks, unpaired server_tool_use blocks
 * and unknown model-internal blocks from the model that declined are omitted (claude-api reference,
 * refusal fallbacks: "Echoing fallback turns back").
 */
export function echoContent(content: BetaContentBlock[]): BetaContentBlockParam[] {
  const b = fallbackBoundary(content);
  if (b < 0) return content as unknown as BetaContentBlockParam[];
  const before = content.slice(0, b);
  const serverUses = new Set(before.filter((x) => x.type === "server_tool_use").map((x) => (x as { id: string }).id));
  const answered = new Set(before.map((x) => (x as { tool_use_id?: string }).tool_use_id).filter((id): id is string => typeof id === "string"));
  const paired = new Set([...serverUses].filter((id) => answered.has(id)));
  const kept = before.filter((x) => {
    if (x.type === "text" || x.type === "fallback") return true;
    if (x.type === "server_tool_use") return paired.has((x as { id: string }).id);
    const answers = (x as { tool_use_id?: string }).tool_use_id;
    return typeof answers === "string" && paired.has(answers);
  });
  return [...kept, ...content.slice(b)] as unknown as BetaContentBlockParam[];
}

/** Client tool calls to execute: only those after the last fallback boundary (the others are not echoed). */
export function executableToolUses(content: BetaContentBlock[]): BetaToolUseBlock[] {
  const b = fallbackBoundary(content);
  return content.slice(b + 1).filter((x): x is BetaToolUseBlock => x.type === "tool_use");
}

/** The answer text of a response (after the last fallback boundary). */
export function answerText(content: BetaContentBlock[]): string {
  const b = fallbackBoundary(content);
  return content
    .slice(b + 1)
    .filter((x) => x.type === "text")
    .map((x) => (x as { text: string }).text)
    .join("\n\n")
    .trim();
}
