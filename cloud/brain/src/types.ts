// SDK type aliases used across the harness (the beta Messages surface: task budgets, fallbacks and
// progress updates are beta features, so every request goes through client.beta.messages).
import type Anthropic from "@anthropic-ai/sdk";

export type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
export type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type BetaContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
export type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
export type BetaToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
export type BetaToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;
export type BetaToolUnion = Anthropic.Beta.Messages.BetaToolUnion;
export type BetaTool = Anthropic.Beta.Messages.BetaTool;
export type BetaUsage = Anthropic.Beta.Messages.BetaUsage;
export type BetaTextBlockParam = Anthropic.Beta.Messages.BetaTextBlockParam;
export type BetaImageBlockParam = Anthropic.Beta.Messages.BetaImageBlockParam;
/** Body of client.beta.messages.stream() (it sets `stream` itself). */
export type MessageStreamParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type AnthropicBeta = Anthropic.Beta.AnthropicBeta;
