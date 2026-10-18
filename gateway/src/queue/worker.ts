/**
 * Queue worker: claims due jobs of the names it has handlers for and runs them, `concurrency` at a
 * time. A handler returns nothing (done), `{ againInMs }` (run the same job later: polling and
 * periodic jobs) or throws (retried with backoff, then failed). Long handlers keep their lease alive
 * with a heartbeat. `drain()` runs everything due now, for tests and a manual tick.
 */
import { randomUUID } from "node:crypto";
import type { Queue, QueueJob } from "./queue.ts";

export type HandlerResult = void | { againInMs: number };
export type Handler = (payload: unknown, job: QueueJob) => Promise<HandlerResult>;

export interface WorkerOptions {
  id?: string;
  concurrency?: number;
  /** Idle polling interval (default 1 s). */
  pollMs?: number;
  /** Lease per claim (default 60 s), renewed every third of it while a handler runs. */
  leaseMs?: number;
  onError?: (e: unknown, job: QueueJob) => void;
}

export class Worker {
  readonly id: string;
  private readonly queue: Queue;
  private readonly handlers: ReadonlyMap<string, Handler>;
  private readonly o: Required<Omit<WorkerOptions, "id" | "onError">> & Pick<WorkerOptions, "onError">;
  private timer: NodeJS.Timeout | null = null;
  private running = 0;
  private stopping = false;
  private ticking: Promise<number> | null = null;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(queue: Queue, handlers: Record<string, Handler>, opts: WorkerOptions = {}) {
    this.queue = queue;
    this.handlers = new Map(Object.entries(handlers));
    this.id = opts.id ?? `worker-${randomUUID().slice(0, 8)}`;
    this.o = { concurrency: opts.concurrency ?? 4, pollMs: opts.pollMs ?? 1000, leaseMs: opts.leaseMs ?? 60_000, onError: opts.onError };
  }

  /** Claim and start up to the free concurrency; resolves with the number of jobs started. */
  tick(): Promise<number> {
    if (this.ticking) return this.ticking;
    this.ticking = (async () => {
      const free = this.o.concurrency - this.running;
      if (free <= 0 || this.stopping) return 0;
      const jobs = await this.queue.claim([...this.handlers.keys()], this.id, { limit: free, leaseMs: this.o.leaseMs });
      for (const job of jobs) {
        const p = this.execute(job).finally(() => this.inFlight.delete(p));
        this.inFlight.add(p);
      }
      return jobs.length;
    })().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async execute(job: QueueJob): Promise<void> {
    this.running++;
    const handler = this.handlers.get(job.name)!;
    const beat = setInterval(() => void this.queue.heartbeat(job.id, this.id, this.o.leaseMs).catch(() => undefined), Math.max(1000, this.o.leaseMs / 3));
    beat.unref();
    try {
      const res = await handler(job.payload, job);
      if (res && typeof res.againInMs === "number") await this.queue.again(job.id, this.id, res.againInMs);
      else await this.queue.complete(job.id, this.id);
    } catch (e) {
      this.o.onError?.(e, job);
      await this.queue.fail(job.id, this.id, e instanceof Error ? e.message : String(e)).catch(() => undefined);
    } finally {
      clearInterval(beat);
      this.running--;
    }
  }

  /** Run every job that is due now (and jobs they make due now) until none is left; for tests. */
  async drain(maxRounds = 100): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxRounds; i++) {
      const n = await this.tick();
      await Promise.all([...this.inFlight]);
      total += n;
      if (n === 0) break;
    }
    return total;
  }

  start(): void {
    if (this.timer) return;
    this.stopping = false;
    const loop = () => {
      this.tick()
        .catch((e: unknown) => console.error("[gateway] queue tick failed", e))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(loop, this.o.pollMs).unref();
        });
    };
    this.timer = setTimeout(loop, 0).unref();
  }

  /** Stop claiming; wait for the handlers that are running. */
  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.ticking?.catch(() => undefined);
    await Promise.all([...this.inFlight]);
  }
}
