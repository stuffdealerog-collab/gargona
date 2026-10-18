/**
 * The gateway's view of the cloud brain (stream 5, cloud/brain/src/contract.ts and service.ts,
 * contract version 1). Structural mirrors only: the gateway package does not import the brain package
 * at compile time (it has its own dependencies, the Anthropic SDK among them); brain/load.ts imports
 * it at run time and tests pass fakes of the same shape.
 */

/** cloud/brain RegionInput: country codes only, never the IP. */
export interface BrainRegionInput {
  declaredCountry?: string | null;
  declaredSubdivision?: string | null;
  ipCountry?: string | null;
  ipSubdivision?: string | null;
  ipOccupied?: boolean;
  kybRestricted?: boolean;
}

/** cloud/brain ParsedCloudTask (the fields the gateway reads). */
export interface BrainRequest {
  conversationId: string | null;
  kind: "creative" | "routine";
  maxTasks?: number;
  lang: string;
  warnings: string[];
}

/** cloud/brain WireEvent: `type` plus its fields. */
export interface BrainWireEvent {
  type: string;
  [k: string]: unknown;
}

/** cloud/brain TaskResult (the fields the gateway reads). */
export interface BrainResult {
  status: string;
  provider: string;
  costUsd: number;
  budgetUsd: number;
  units: number;
  requests: number;
  toolCalls: number;
  config?: string | null;
  route?: { ok: boolean; provider: string; reason: string; snapshot: string; basis?: string | null; detail?: string };
  error?: string;
}

export interface BrainOutcome {
  conversationId: string;
  result: BrainResult;
  /** cloud/brain WireResult: what the `result` event carried (stored for an idempotent replay). */
  wire: Record<string, unknown>;
}

/** cloud/brain CloudTaskService. */
export interface BrainService {
  run(req: BrainRequest, ctx: { userId: string; region: BrainRegionInput; emit: (e: BrainWireEvent) => void; signal?: AbortSignal; taskId?: string }): Promise<BrainOutcome>;
  relayReply(taskId: string, userId: string, reply: unknown): void;
  cancel(taskId: string, userId: string): void;
  forget(userId: string, conversationId: string): Promise<boolean>;
}

/** A CloudTaskError of the contract: thrown with an HTTP status and a JSON body. */
export interface BrainContractError {
  status: number;
  code: string;
  toJSON(): Record<string, unknown>;
}

/** Everything the HTTP side needs from the brain package. */
export interface BrainModule {
  service: BrainService;
  /** parseCloudTaskRequest: throws a BrainContractError. */
  parse(body: unknown): BrainRequest;
  /** sseFrame. */
  frame(e: BrainWireEvent): string;
  /** Task units the run debits at most: config units × «up to N tasks» (routeTask + taskCount). */
  units(req: BrainRequest): number;
  /** The dollar budget of one unit (TASK_BUDGET_USD). */
  unitBudgetUsd: number;
  /** CLOUD_TASK_LIMITS. */
  limits: { maxRequestBytes: number; maxRelayReplyBytes: number; heartbeatMs: number };
  /** CLOUD_TASK_CONTRACT. */
  contract: number;
}

export function isContractError(e: unknown): e is BrainContractError {
  const x = e as Partial<BrainContractError> | null;
  return !!x && typeof x === "object" && typeof x.status === "number" && typeof x.code === "string" && typeof x.toJSON === "function";
}
