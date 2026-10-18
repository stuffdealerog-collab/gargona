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
//
// The gateway's cloud task endpoint (sprint 2) uses CloudTaskService instead of calling run() itself:
// contract.ts is the wire contract (request, events, result, errors), service.ts runs a task over it
// with the conversation store, the tool relay to the creator's editor (relay.ts), the registry's
// route_ok (registry-region.ts) and the spend monitor (alerts.ts, E22.3).
export { CloudBrain, fenceEditorContext, isContextOverflow, isRetryable, isSpendLimit, retryDelayMs, SPEND_LIMIT_CODE, SPEND_LIMIT_TEXT } from "./harness.ts";
export type { BrainEvent, BrainTask, CloudBrainOptions, TaskResult, TaskStatus } from "./harness.ts";
export { budgetUsd, CONFIGS, configById, DEFAULT_CREATIVE, DEFAULT_ROUTINE, MAX_TASKS_CAP, routeTask, TASK_BUDGET_USD, taskBudgetTokens, taskCount } from "./config.ts";
export type { BrainConfig, Route } from "./config.ts";
export { costOf, FALLBACK_TARGETS, messageCost, MODELS, PRICES, PRICES_AS_OF, priceOf, tokensOf } from "./models.ts";
export type { MessageCost, TokenCounts } from "./models.ts";
export { CostLedger, MIN_OUTPUT_TOKENS, worstCaseTerms } from "./budget.ts";
export type { RequestShape } from "./budget.ts";
export { CHECKED_FIELDS, decideCloudTool, FAST_TOOLSET, isAbsolutePath, NEVER_TOOL, pathAllowed, protectedReason, rootProblem, ROUTINE_TOOLSET, writeRootProblem } from "./policy.ts";
export { ANTHROPIC_SNAPSHOT, countryCode, defaultRegionPolicy, NOT_A_COUNTRY, REGION_TEXTS, regionUnavailableText, routeAnthropic, UnavailableAltBrain } from "./region.ts";
export type { AltBrainProvider, RegionInput, RegionPolicy, RouteDecision, RouteOptions, RouteReason } from "./region.ts";
export { mapRegistryReason, regionInputFromLocations, registryRegionPolicy, registryRequest } from "./registry-region.ts";
export type { RegistryLocation, RegistryRouteDecision, RegistryRouteOk, RegistryRouteRequest } from "./registry-region.ts";
export { CLOUD_TASK_CONTRACT, CLOUD_TASK_LIMITS, CLOUD_TASK_ROUTES, CloudTaskError, ERROR_STATUS, NOT_FROM_CLIENT, NOTICE_TEXTS, parseCloudTaskRequest, sseFrame, toWireEvent, wireResult } from "./contract.ts";
export type { CloudTaskErrorCode, CloudTaskRequest, ParsedCloudTask, RelayMethod, WireEvent, WireResult, WireRoute } from "./contract.ts";
export { CloudTaskService } from "./service.ts";
export type { CloudTaskContext, CloudTaskOutcome, CloudTaskServiceOptions } from "./service.ts";
export { RelayError, ToolRelay } from "./relay.ts";
export type { RelayCall, RelayReply, ToolRelayOptions } from "./relay.ts";
export { conversationKind, historyAfter, historyForStorage, MemoryConversationStore, nextConversation } from "./conversations.ts";
export { MAX_SCHEMA_DEPTH, MAX_STEPS, SCHEMA_LIMITS, schemaProblem, validate } from "./schema.ts";
export type { JsonSchema } from "./schema.ts";
export type { ConversationStore, StoredConversation } from "./conversations.ts";
export { DEFAULT_THRESHOLDS, EmailTransport, JsonFileAlertState, MemoryAlertState, MemoryTransport, OWN_LIMIT_SHARE, scheduleDaily, SpendMonitor, TelegramTransport } from "./alerts.ts";
export type { AlertLevel, AlertState, AlertTransport, DaySummary, DeliveryReport, Mail, Mailer, RenderedAlert, SourceTotals, SpendEvent, SpendMonitorOptions, SpendSource } from "./alerts.ts";
export { McpToolAdapter, toApiTools, toToolResult } from "./tools.ts";
export type { McpClientLike, ToolAdapter, ToolOutput, ToolSpec } from "./tools.ts";
export { JsonlUsageSink, MemoryUsageSink, TeeUsageSink } from "./usage-log.ts";
export type { UsageRecord, UsageSink } from "./usage-log.ts";
export { createGatewayClient } from "./client.ts";
