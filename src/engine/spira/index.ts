// The Spira executor (E14.2): one import for the app, the utilityProcess entry and the tests.
//   types.ts        the Спира file (gargona.graph/1), items, the host boundary
//   graph.ts        the check with paths, canonical JSON, the Узел catalog
//   nodes.ts        the first Узлы
//   keys.ts         idempotency and cache keys
//   stores.ts       the journal and the cache on disk (and in memory)
//   executor.ts     estimate, caps, reserve parts, run, resume
//   port.ts         the same over a message port (utilityProcess, worker)
//   engine-host.ts  the host inside the app (Engine commands) — main process only
export * from "./types";
export { canonical, fits, graphDigest, nodeCatalog, paramsOf, validateGraph, MAX_GRAPH_BYTES, MAX_ITEMS, MAX_NODES, type GraphCheck, type GraphIssue } from "./graph";
export { CLAUDE_CONTEXT_BYTES, CLOUD_REFUSALS, NODE_DEFS, boundContext, localPathProblem, nodeDef, nodeTypes, nodeVersions } from "./nodes";
export { cacheKeyOf, idempotencyKey } from "./keys";
export { STALE_LOCK_MS, fileCache, fileJournal, memoryCache, memoryJournal, type JournalEntry, type SpiraCache, type SpiraCacheEntry, type SpiraJournal } from "./stores";
export { CACHE_TTL_MS, CHUNK_ITEMS, SpiraError, SpiraRunner, runBy, type SpiraEstimate, type SpiraEstimateNode, type SpiraResumeOptions, type SpiraRunOptions, type SpiraRunResult, type SpiraRunStatus } from "./executor";
export { portHost, portOf, portRunner, serveHost, serveRunner, type SpiraPort } from "./port";
export { allSpiraTexts, langOf, runText, SPIRA_LANGS, type SpiraLang } from "./texts";
