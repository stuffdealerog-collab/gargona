// One record per Messages API request: tokens (with cache and thinking), the model that served it,
// what it cost and the task's running total (note 05 §3: "write the usage of every request to the
// journal from day one; without it tariffs are guesswork"). No prompt text, no IP, no personal data:
// the task id links a record to the gateway's own task journal.
import fs from "node:fs";
import path from "node:path";
import type { TokenCounts } from "./models.ts";
import type { Route } from "./config.ts";

export interface UsageRecord {
  v: 1;
  at: string;
  taskId: string;
  /** Request number inside the task; helper calls are "<step>.r<n>". */
  step: string;
  route: Route;
  config: string;
  /** Requested model. */
  model: string;
  /** Model that produced the returned message (differs after a server-side fallback). */
  servedBy: string;
  fallback: boolean;
  effort: string;
  stopReason: string | null;
  refusalCategory?: string | null;
  tokens: TokenCounts;
  /** Thinking tokens (included in tokens.output, billed as output). */
  thinkingTokens: number;
  /** Per-attempt usage entries (fallback hops, advisor calls) when the API reported them. */
  iterations?: Array<{ kind: string; model: string; usd: number }>;
  costUsd: number;
  taskCostUsd: number;
  budgetUsd: number;
  maxTokens: number;
  durationMs: number;
  firstTokenMs?: number;
  requestId?: string;
  /** Thinking blocks the API dropped (input_transformations): a prefix mismatch means a harness bug. */
  droppedThinking?: Array<{ reason: string; path: string }>;
  /** A model in this response had no price row (priced high). */
  unknownPrice?: boolean;
  /** Retries before this response (transient errors, unparseable tool JSON). */
  retries?: number;
  /** The config has server-side fallbacks but this request went without them (a rescue no longer fit the budget). */
  fallbacksOff?: boolean;
  /** The budget priced this request with a cold prompt cache (first request, TTL nearly over, a fallback route, a re-send, a long turn, an earlier miss). */
  pricedCold?: boolean;
  /** An attempt that failed after it had started (it may have been billed), and why. */
  failed?: FailedAttempt;
  /** costUsd is the budgeted estimate, not usage the API reported (a failed attempt without final usage). */
  estimated?: boolean;
  /** E7.3: the task type (routing.ts), for per-type cost measurement. */
  taskType?: string;
  /** E7.3: a Batch API item (costUsd already at batch prices). */
  batch?: boolean;
}

/** Why a started attempt failed: unparseable tool JSON, an error event in the stream, a dropped connection, a stop, anything else. */
export type FailedAttempt = "json" | "stream" | "connection" | "stopped" | "error";

export interface UsageSink {
  record(rec: UsageRecord): void;
}

export class MemoryUsageSink implements UsageSink {
  readonly records: UsageRecord[] = [];
  record(rec: UsageRecord): void {
    this.records.push(rec);
  }
}

/** Appends JSON lines; the directory is created on first write. */
export class JsonlUsageSink implements UsageSink {
  private readonly file: string;
  private ready = false;

  constructor(file: string) {
    this.file = file;
  }

  record(rec: UsageRecord): void {
    if (!this.ready) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      this.ready = true;
    }
    fs.appendFileSync(this.file, JSON.stringify(rec) + "\n");
  }
}

/** Fan out to several sinks (e.g. the gateway journal and a measurement file). */
export class TeeUsageSink implements UsageSink {
  private readonly sinks: UsageSink[];
  constructor(...sinks: UsageSink[]) {
    this.sinks = sinks;
  }
  record(rec: UsageRecord): void {
    for (const s of this.sinks) s.record(rec);
  }
}
