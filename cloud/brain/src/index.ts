// Gargona Cloud brain v0 (E7.1). See harness.ts for the loop, config.ts for routing and the budget,
// region.ts for the region route, policy.ts for what the brain may run, tools.ts for the adapter.
//
// On the gateway (the only place our key lives):
//
//   const brain = new CloudBrain({
//     client: createGatewayClient(),                     // ANTHROPIC_API_KEY from the gateway env
//     tools: new McpToolAdapter(relayClient),            // MCP client reaching the creator's editor
//     usage: new JsonlUsageSink("/var/gargona/brain-usage.jsonl"),
//     onEvent: (e) => streamToCreator(e),                // text, progress notes, tool steps, usage, retry
//     region: { decide: (r) => fromRegistryRouteOk(r) }, // route_ok of the E6.4 registry (default: built-in snapshot)
//   });
//   const result = await brain.run({
//     id: taskId, prompt: creatorWords, editorContext, kind: "creative",
//     region: { declaredCountry, ipCountry, ipSubdivision },   // country codes from DB-IP, never the IP
//     scope: { roots: projectAndMediaFolders, writeRoots: [workspace] }, history: previous?.messages,
//   });
//   // result.status: done | budget | refused | spend_limit | region_unavailable | ...; result.costUsd
export { CloudBrain, isRetryable, isSpendLimit, retryDelayMs, SPEND_LIMIT_CODE, SPEND_LIMIT_TEXT } from "./harness.ts";
export type { BrainEvent, BrainTask, CloudBrainOptions, TaskResult, TaskStatus } from "./harness.ts";
export { budgetUsd, CONFIGS, configById, DEFAULT_CREATIVE, DEFAULT_ROUTINE, MAX_TASKS_CAP, routeTask, TASK_BUDGET_USD, taskBudgetTokens, taskCount } from "./config.ts";
export type { BrainConfig, Route } from "./config.ts";
export { costOf, FALLBACK_TARGETS, messageCost, MODELS, PRICES, PRICES_AS_OF, priceOf, tokensOf } from "./models.ts";
export type { MessageCost, TokenCounts } from "./models.ts";
export { CostLedger, MIN_OUTPUT_TOKENS, worstCaseTerms } from "./budget.ts";
export type { RequestShape } from "./budget.ts";
export { CHECKED_FIELDS, decideCloudTool, FAST_TOOLSET, NEVER_TOOL, ROUTINE_TOOLSET } from "./policy.ts";
export { ANTHROPIC_SNAPSHOT, defaultRegionPolicy, REGION_TEXTS, regionUnavailableText, routeAnthropic, UnavailableAltBrain } from "./region.ts";
export type { AltBrainProvider, RegionInput, RegionPolicy, RouteDecision } from "./region.ts";
export { McpToolAdapter, toApiTools, toToolResult } from "./tools.ts";
export type { McpClientLike, ToolAdapter, ToolOutput, ToolSpec } from "./tools.ts";
export { JsonlUsageSink, MemoryUsageSink, TeeUsageSink } from "./usage-log.ts";
export type { UsageRecord, UsageSink } from "./usage-log.ts";
export { createGatewayClient } from "./client.ts";
