// The Spira executor (E14.2): one import for the app, the utilityProcess entry and the tests.
//   types.ts        the Спира file (gargona.graph/1), items, the host boundary
//   graph.ts        the check with paths, canonical JSON, the Узел catalog
//   kit.ts          what every Узел file shares (safe texts, local paths, the Claude context bound)
//   nodes.ts        the first Узлы (and the shared generation call); NODE_DEFS gathers every built-in Узел
//   claude-nodes.ts claude.hook, claude.prompt, claude.script, claude.judge (paid twins on the cloud brain)
//   studio-nodes.ts captions.generate, motion.template, edit.place, edit.removeWords, edit.removeRange
//   head-node.ts    head.task: one connected head (third-party money: the tick and a yes at every run)
//   models.ts       a Узел per model of the generation catalogue (gen:<model>), «Любая модель fal» (fal.any)
//   keys.ts         idempotency and cache keys
//   stores.ts       the journal and the cache on disk (and in memory)
//   executor.ts     estimate, caps, reserve parts, run, resume
//   port.ts         the same over a message port (utilityProcess, worker)
//   engine-host.ts  the host inside the app (Engine commands) — main process only
//   files.ts        the project's .spira files (atomic, checked on every read, versioned)
//   asks.ts         the person's questions (spira.ask / spira.approve), engine side
//   commands.ts     the spira.* engine commands (Contract C) — main process only (it pulls the Engine's modules)
// The utilityProcess entry (utility.ts) imports executor, port and stores directly, never this index.
export * from "./types";
export { canonical, fits, graphDigest, nodeCatalog, paramsOf, validateGraph, MAX_GRAPH_BYTES, MAX_ITEMS, MAX_NODES, type GraphCheck, type GraphIssue } from "./graph";
export { CLAUDE_CONTEXT_BYTES, CLOUD_REFUSALS, NODE_DEFS, boundContext, localPathProblem, nodeDef, nodeTypes, nodeVersions } from "./nodes";
export { pathLike, safeText } from "./kit";
export { CLAUDE_DEFS, CLAUDE_HOOK, CLAUDE_MAX_TOKENS, JUDGE_MAX_FRAMES, claudePaidDef, verdictOf } from "./claude-nodes";
export { PLACE_MAX, RANGES_MAX, STUDIO_DEFS, WORDS_MAX } from "./studio-nodes";
export { HEAD_EXPECTS, HEAD_NAME, HEAD_PARAMS, HEAD_TYPE, headLabelOf, headNodeDef, headPorts } from "./head-node";
export { FAL_ENDPOINT, FAL_PARAMS, FAL_TYPE, GEN_KINDS, MODEL_TYPE_PREFIX, catalogNeeds, defFor, emptyCatalog, falInputIssues, falNodeDef, falSchemaOf, labelFor, loadCatalog, lookupDef, maxDurationOf, modelCost, modelNodeDef, modelViewOf, modelsOf, paidType } from "./models";
export { cacheKeyOf, idempotencyKey } from "./keys";
export { STALE_LOCK_MS, fileCache, fileJournal, memoryCache, memoryJournal, type JournalEntry, type SpiraCache, type SpiraCacheEntry, type SpiraJournal } from "./stores";
export { CACHE_TTL_MS, CHUNK_ITEMS, ESTIMATE_MISS, SpiraError, SpiraRunner, foldRun, runBy, type RunState, type SpiraEstimate, type SpiraEstimateNode, type SpiraResumeOptions, type SpiraRunOptions, type SpiraRunResult, type SpiraRunStatus } from "./executor";
export { portHost, portOf, portRunner, serveHost, serveRunner, type SpiraPort } from "./port";
export { allSpiraTexts, cmdText, familyText, langOf, reasonText, runText, SPIRA_LANGS, type SpiraLang } from "./texts";
export { MAX_SPIRA_FILES, SPIRA_EXT, SpiraFileError, nameProblem, safeLine, slugOf, spiraFiles, writeAtomic, type SpiraFileIo, type SpiraFileView, type SpiraFiles, type SpiraListEntry } from "./files";
export { ASK_TIMEOUT_MS, MAX_ASKS, spiraAsks, type SpiraAskKind, type SpiraAskOutcome, type SpiraAskRequest, type SpiraAsks } from "./asks";
export { ESTIMATE_TTL_MS, MAX_ACTIVE_RUNS, byOf, registerSpiraCommands, type SpiraHandle, type SpiraWiring } from "./commands";
