// E7.3: the Batch interface for background work (note 05 §3 item 6: the Batch API at -50 % for trend
// digests, describing the media library and the autopilot's night reports).
//
// BatchApi is the slice of the Message Batches API that background work needs, in the SDK's shape
// (client.beta.messages.batches: create / retrieve / results / cancel), so a real adapter is a thin
// wrapper later. Until then only FakeBatchApi exists: nothing here calls Anthropic.
//
// Money: background routine is paid from the routine allowance (routine.ts). Every item's worst case
// at batch prices (the whole prompt as a cold 1-hour cache write plus max_tokens of output, half
// price, 10 % margin) is held on the meter before the batch is created; items that no longer fit are
// deferred, not sent. When the batch ends each item's hold is replaced by its actual cost (usage at
// half price); errored, canceled and expired items are not billed and their holds are released.
import { ESTIMATE_MARGIN, estimateTokens, worstCaseTerms } from "./budget.ts";
import { BATCH_CACHE_TTL, seriesParams } from "./cache.ts";
import type { BrainConfig } from "./config.ts";
import { messageCost } from "./models.ts";
import { answerText } from "./request.ts";
import type { Reservation, RoutineMeter } from "./routine.ts";
import { routeByType, type TaskType } from "./routing.ts";
import type { BetaMessage, MessageStreamParams } from "./types.ts";
import type { UsageRecord, UsageSink } from "./usage-log.ts";

/** Batch prices are half the standard ones (input, output and cache alike). */
export const BATCH_DISCOUNT = 0.5;
/** Output per background item unless the caller asks for less. */
export const BATCH_MAX_TOKENS = 4096;
/** The API's limit per batch. */
export const MAX_BATCH_REQUESTS = 100_000;

export interface BatchRequest {
  custom_id: string;
  params: MessageStreamParams;
}

export interface BatchCounts {
  processing: number;
  succeeded: number;
  errored: number;
  canceled: number;
  expired: number;
}

export interface BatchInfo {
  id: string;
  processing_status: "in_progress" | "canceling" | "ended";
  request_counts: BatchCounts;
}

export type BatchItemResult =
  | { type: "succeeded"; message: BetaMessage }
  | { type: "errored"; error: { type: string; message: string } }
  | { type: "canceled" }
  | { type: "expired" };

export interface BatchResultLine {
  custom_id: string;
  result: BatchItemResult;
}

export interface BatchApi {
  create(body: { requests: BatchRequest[] }): Promise<BatchInfo>;
  retrieve(id: string): Promise<BatchInfo>;
  /** The results of an ended batch, one line per request (any order). */
  results(id: string): Promise<AsyncIterable<BatchResultLine>>;
  cancel(id: string): Promise<BatchInfo>;
}

const zeroCounts = (): BatchCounts => ({ processing: 0, succeeded: 0, errored: 0, canceled: 0, expired: 0 });

/** In-memory Message Batches for tests and dry runs: batches end when the test says so. */
export class FakeBatchApi implements BatchApi {
  readonly created: Array<{ id: string; requests: BatchRequest[] }> = [];
  private readonly batches = new Map<string, { info: BatchInfo; requests: BatchRequest[]; results: BatchResultLine[] | null }>();
  private seq = 0;
  private readonly answer: (req: BatchRequest) => BatchItemResult;

  constructor(answer: (req: BatchRequest) => BatchItemResult) {
    this.answer = answer;
  }

  async create(body: { requests: BatchRequest[] }): Promise<BatchInfo> {
    const reqs = body.requests;
    if (!reqs.length || reqs.length > MAX_BATCH_REQUESTS) throw new RangeError(`a batch takes 1..${MAX_BATCH_REQUESTS} requests`);
    const ids = new Set<string>();
    for (const r of reqs) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(r.custom_id)) throw new RangeError(`bad custom_id "${r.custom_id}"`);
      if (ids.has(r.custom_id)) throw new RangeError(`duplicate custom_id "${r.custom_id}"`);
      ids.add(r.custom_id);
    }
    const id = `msgbatch_fake_${++this.seq}`;
    const info: BatchInfo = { id, processing_status: "in_progress", request_counts: { ...zeroCounts(), processing: reqs.length } };
    this.batches.set(id, { info, requests: reqs, results: null });
    this.created.push({ id, requests: reqs });
    return structuredClone(info);
  }

  async retrieve(id: string): Promise<BatchInfo> {
    return structuredClone(this.get(id).info);
  }

  async results(id: string): Promise<AsyncIterable<BatchResultLine>> {
    const b = this.get(id);
    if (b.info.processing_status !== "ended" || !b.results) throw new Error(`batch ${id} has not ended`);
    const lines = [...b.results].reverse(); // results come in any order
    return (async function* () {
      for (const l of lines) yield l;
    })();
  }

  async cancel(id: string): Promise<BatchInfo> {
    const b = this.get(id);
    if (b.info.processing_status === "in_progress") this.end(b, () => ({ type: "canceled" }));
    return structuredClone(b.info);
  }

  /** Test control: every batch still in progress ends now (answers from the constructor's function). */
  finishAll(): void {
    for (const b of this.batches.values()) if (b.info.processing_status === "in_progress") this.end(b, this.answer);
  }

  private end(b: { info: BatchInfo; requests: BatchRequest[]; results: BatchResultLine[] | null }, answer: (r: BatchRequest) => BatchItemResult): void {
    b.results = b.requests.map((r) => ({ custom_id: r.custom_id, result: answer(r) }));
    const counts = zeroCounts();
    for (const l of b.results) counts[l.result.type]++;
    b.info = { ...b.info, processing_status: "ended", request_counts: counts };
  }

  private get(id: string) {
    const b = this.batches.get(id);
    if (!b) throw new Error(`no batch ${id}`);
    return b;
  }
}

export interface BackgroundJob {
  /** The caller's id for the item (any string; the batch uses its own custom ids). */
  id: string;
  /** A background task type (routing.ts: batch: true). */
  type: TaskType;
  input: string;
}

export interface BackgroundSeries {
  system: string;
  shared?: string;
}

export interface BackgroundResult {
  ended: boolean;
  done: Array<{ id: string; text: string; costUsd: number }>;
  /** Not billed: errored, canceled, expired, refused. */
  failed: Array<{ id: string; reason: string }>;
}

export interface BackgroundOptions {
  api: BatchApi;
  meter: RoutineMeter;
  taskId: string;
  usage?: UsageSink;
  /** Output per item (default BATCH_MAX_TOKENS, at most the config's). */
  maxTokens?: number;
  now?: () => number;
}

interface OpenItem {
  job: BackgroundJob;
  config: BrainConfig;
  hold: Reservation;
  maxTokens: number;
}

/** Background routine through a BatchApi, inside the routine allowance. */
export class BackgroundBatches {
  private readonly open = new Map<string, Map<string, OpenItem>>();
  private readonly o: BackgroundOptions;

  constructor(o: BackgroundOptions) {
    this.o = o;
  }

  /**
   * Holds each job's worst case at batch prices and creates one batch of the jobs that fit, in order:
   * from the first job that does not fit, the rest are deferred (not sent).
   */
  async submit(series: BackgroundSeries, jobs: BackgroundJob[]): Promise<{ batchId: string | null; accepted: string[]; deferred: string[] }> {
    const items = new Map<string, OpenItem>();
    const requests: BatchRequest[] = [];
    const deferred: string[] = [];
    // Every job's route first: a list with one live-only (or unknown) type is refused before anything
    // is held, so a refusal never leaves holds on the meter.
    const routes = jobs.map((job) => {
      const choice = routeByType(job.type);
      if (!choice.batch || !choice.config) throw new RangeError(`"${job.type}" is not background work (no batch route)`);
      return choice.config;
    });
    for (const [i, job] of jobs.entries()) {
      if (deferred.length) {
        deferred.push(job.id);
        continue;
      }
      const config = routes[i];
      const maxTokens = Math.min(config.maxTokens, this.o.maxTokens || BATCH_MAX_TOKENS);
      const params = seriesParams(config, { system: series.system, shared: series.shared, item: job.input }, maxTokens, BATCH_CACHE_TTL);
      const hold = this.o.meter.reserve(batchWorstUsd(config.model, estimateTokens([params.system, params.messages]), maxTokens));
      if (!hold) {
        deferred.push(job.id);
        continue;
      }
      const customId = `item_${i}`;
      items.set(customId, { job, config, hold, maxTokens });
      requests.push({ custom_id: customId, params });
    }
    if (!requests.length) return { batchId: null, accepted: [], deferred };
    let info: BatchInfo;
    try {
      info = await this.o.api.create({ requests });
    } catch (e) {
      for (const it of items.values()) this.o.meter.settle(it.hold, 0);
      throw e;
    }
    this.open.set(info.id, items);
    return { batchId: info.id, accepted: [...items.values()].map((x) => x.job.id), deferred };
  }

  /** Settles an ended batch (actual cost at half price; failures released). Not ended: nothing changes. */
  async collect(batchId: string): Promise<BackgroundResult> {
    const items = this.open.get(batchId);
    if (!items) throw new Error(`no open batch ${batchId}`);
    const info = await this.o.api.retrieve(batchId);
    if (info.processing_status !== "ended") return { ended: false, done: [], failed: [] };
    const done: BackgroundResult["done"] = [];
    const failed: BackgroundResult["failed"] = [];
    const now = this.o.now || (() => Date.now());
    for await (const line of await this.o.api.results(batchId)) {
      const it = items.get(line.custom_id);
      if (!it || it.hold.settled) continue;
      if (line.result.type !== "succeeded") {
        this.o.meter.settle(it.hold, 0);
        failed.push({ id: it.job.id, reason: line.result.type === "errored" ? `errored: ${line.result.error.type}` : line.result.type });
        continue;
      }
      const msg = line.result.message;
      const c = messageCost(it.config.model, msg);
      const usd = c.usd * BATCH_DISCOUNT;
      this.o.meter.settle(it.hold, usd);
      this.record(it, msg, c, usd, now());
      if (msg.stop_reason === "refusal") failed.push({ id: it.job.id, reason: "refused" });
      else done.push({ id: it.job.id, text: answerText(msg.content), costUsd: Math.round(usd * 1e6) / 1e6 });
    }
    // Lines the results never mentioned are not billed either.
    for (const it of items.values()) if (!it.hold.settled) {
      this.o.meter.settle(it.hold, 0);
      failed.push({ id: it.job.id, reason: "missing" });
    }
    this.open.delete(batchId);
    return { ended: true, done, failed };
  }

  async cancel(batchId: string): Promise<void> {
    await this.o.api.cancel(batchId);
  }

  private record(it: OpenItem, msg: BetaMessage, c: ReturnType<typeof messageCost>, usd: number, at: number): void {
    const record: UsageRecord = {
      v: 1,
      at: new Date(at).toISOString(),
      taskId: this.o.taskId,
      step: `batch.${it.job.id}`.slice(0, 80),
      route: "routine",
      config: it.config.id,
      model: it.config.model,
      servedBy: c.servedBy,
      fallback: c.fallback,
      effort: it.config.effort,
      stopReason: msg.stop_reason,
      tokens: c.tokens,
      thinkingTokens: c.thinkingTokens,
      costUsd: Math.round(usd * 1e6) / 1e6,
      taskCostUsd: Math.round(this.o.meter.spentUsd * 1e6) / 1e6,
      budgetUsd: Math.round(this.o.meter.limitUsd * 1e6) / 1e6,
      maxTokens: it.maxTokens,
      durationMs: 0,
      batch: true,
      taskType: it.job.type,
    };
    try {
      this.o.usage?.record(record);
    } catch {
      /* the log must not lose the results */
    }
  }
}

/** Worst case of one batch item: the whole prompt as a cold 1-hour cache write, max_tokens of output, half price, with the margin. */
export function batchWorstUsd(model: string, promptTokens: number, maxTokens: number): number {
  const t = worstCaseTerms({ models: [model], prompt: { prefixTokens: 0, newTokens: promptTokens }, cold: true, ttl: BATCH_CACHE_TTL });
  return (t.fixedUsd + t.perTokenUsd * maxTokens) * BATCH_DISCOUNT * ESTIMATE_MARGIN;
}
