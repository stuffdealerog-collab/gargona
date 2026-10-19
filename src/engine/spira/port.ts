// The Spira executor across a message port (E14.2: «работает в utilityProcess»). Two channels share one
// port: the executor's calls to the host (the app: engine commands, prices, the reserve, the person's
// answers) and the app's calls to the runner (estimate, start, resume, stop, status). Everything that
// crosses is plain JSON (structured clone), errors included: a SpiraError keeps its code and details, and a
// SpiraHalt (a host step that ends the run waiting or stopped: spira-wiring's stopped, head_interrupted) its
// reason, status and vars — the executor on the other side reads it as the same halt, not as a failure.
//
//   main process                               utilityProcess / worker
//   serveHost(engineHost(engine), port)  <——  portHost(port)  → new SpiraRunner(host, stores)
//   portRunner(port).start(graph)        ——>  serveRunner(runner, port)
//
// Electron: main side `utilityProcess.fork(...)` (child.postMessage / child.on("message", data)), child side
// process.parentPort (on("message", e => e.data)): wrap the child side with portOf(p, { event: true }).
//
// Arguments cross as they are: invoke's third one, the run's context {runId, source, client}, reaches the
// app's host, so a run Claude started spends as Claude there (engine-host.ts) on either side of the port.
import { SpiraError, type SpiraEstimate, type SpiraResumeOptions, type SpiraRunOptions, type SpiraRunResult, type SpiraRunner } from "./executor";
import { SpiraHalt, type SpiraHost } from "./types";

export interface SpiraPort {
  post(msg: unknown): void;
  /** Returns the unsubscribe. */
  onMessage(fn: (msg: unknown) => void): () => void;
}

/** A Node MessagePort, Worker, parentPort or an Electron UtilityProcess (main side); event: messages come as {data} (Electron's parentPort, MessagePortMain). */
export function portOf(p: { postMessage(m: unknown): void; on(ev: "message", fn: (m: any) => void): unknown; off?(ev: "message", fn: (m: any) => void): unknown; removeListener?(ev: "message", fn: (m: any) => void): unknown; start?(): void }, o: { event?: boolean } = {}): SpiraPort {
  return {
    post: (m) => p.postMessage(m),
    onMessage(fn) {
      const h = (m: any) => fn(o.event && m && typeof m === "object" && "data" in m ? m.data : m);
      p.on("message", h);
      p.start?.();
      return () => {
        if (p.off) p.off("message", h);
        else p.removeListener?.("message", h);
      };
    },
  };
}

const HOST_METHODS = ["capabilities", "invoke", "quote", "media", "contentId", "alive", "tools", "outputPath", "hold", "capture", "release", "approve", "choose", "claude", "head"] as const;
const RUNNER_METHODS = ["estimate", "start", "resume", "stop", "status"] as const;
type Chan = "host" | "runner";

interface Call {
  spira: 1;
  chan: Chan;
  t: "call";
  id: number;
  method: string;
  args: unknown[];
}
interface Reply {
  spira: 1;
  chan: Chan;
  t: "reply";
  id: number;
  ok: boolean;
  value?: unknown;
  error?: { message: string; code?: string; details?: Record<string, unknown>; halt?: { reason: string; status: "waiting" | "stopped"; vars: Record<string, unknown> } };
}

/** A halt from the other side, by its fields (a reason word, waiting or stopped), or null. */
function haltOf(h: unknown): SpiraHalt | null {
  if (!h || typeof h !== "object") return null;
  const x = h as Record<string, unknown>;
  if (typeof x.reason !== "string" || !/^[a-z_]{1,64}$/.test(x.reason) || (x.status !== "waiting" && x.status !== "stopped")) return null;
  return new SpiraHalt(x.reason, x.status, x.vars && typeof x.vars === "object" && !Array.isArray(x.vars) ? (x.vars as Record<string, unknown>) : {});
}

const isMsg = (m: unknown, chan: Chan, t: "call" | "reply"): boolean => !!m && typeof m === "object" && (m as any).spira === 1 && (m as any).chan === chan && (m as any).t === t;

function client(port: SpiraPort, chan: Chan) {
  let seq = 0;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  const off = port.onMessage((m) => {
    if (!isMsg(m, chan, "reply")) return;
    const r = m as Reply;
    const w = waiting.get(r.id);
    if (!w) return;
    waiting.delete(r.id);
    if (r.ok) w.resolve(r.value);
    else w.reject(haltOf(r.error?.halt) ?? (r.error?.code ? new SpiraError(r.error.code, r.error.message, r.error.details ?? {}) : new Error(r.error?.message ?? "the other side failed")));
  });
  return {
    call(method: string, args: unknown[]): Promise<any> {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        try {
          port.post({ spira: 1, chan, t: "call", id, method, args } satisfies Call);
        } catch (e) {
          waiting.delete(id);
          reject(e);
        }
      });
    },
    close() {
      off();
      for (const w of waiting.values()) w.reject(new Error("the Spira port closed"));
      waiting.clear();
    },
  };
}

function server(port: SpiraPort, chan: Chan, allowed: readonly string[], impl: (method: string, args: unknown[]) => Promise<unknown>) {
  return port.onMessage((m) => {
    if (!isMsg(m, chan, "call")) return;
    const c = m as Call;
    const reply = (r: Omit<Reply, "spira" | "chan" | "t" | "id">) => port.post({ spira: 1, chan, t: "reply", id: c.id, ...r } satisfies Reply);
    if (!allowed.includes(c.method) || !Array.isArray(c.args)) return reply({ ok: false, error: { message: `not a Spira ${chan} method: ${String(c.method).slice(0, 40)}` } });
    Promise.resolve()
      .then(() => impl(c.method, c.args))
      .then(
        (value) => reply({ ok: true, value: value === undefined ? null : value }),
        (e: any) =>
          reply({
            ok: false,
            error: {
              message: String(e?.message || e),
              ...(e instanceof SpiraError || typeof e?.code === "string" ? { code: String(e.code) } : {}),
              ...(e?.details ? { details: JSON.parse(JSON.stringify(e.details)) } : {}),
              // a halt keeps what it is across the port (the class itself does not cross)
              ...(e instanceof SpiraHalt || (e?.name === "Error" && typeof e?.reason === "string" && (e?.status === "waiting" || e?.status === "stopped")) ? { halt: { reason: String(e.reason), status: e.status, vars: JSON.parse(JSON.stringify(e.vars ?? {})) } } : {}),
            },
          }),
      );
  });
}

/** The host on the other side of a port (the executor's side). */
export function portHost(port: SpiraPort): SpiraHost & { close(): void } {
  const c = client(port, "host");
  const host: any = { close: () => c.close() };
  for (const m of HOST_METHODS) host[m] = (...args: unknown[]) => c.call(m, args);
  return host;
}

/** Answer the executor's calls with a real host (the app's side). Returns the unsubscribe. */
export function serveHost(host: SpiraHost, port: SpiraPort): () => void {
  return server(port, "host", HOST_METHODS, (method, args) => (host as any)[method](...args));
}

/** The runner on the other side of a port (the app's side). */
export function portRunner(port: SpiraPort) {
  const c = client(port, "runner");
  return {
    estimate: (graph: unknown, o?: SpiraRunOptions): Promise<SpiraEstimate> => c.call("estimate", [graph, o ?? {}]),
    start: (graph: unknown, o?: SpiraRunOptions): Promise<SpiraRunResult> => c.call("start", [graph, o ?? {}]),
    resume: (runId: string, o?: SpiraResumeOptions): Promise<SpiraRunResult> => c.call("resume", [runId, o ?? {}]),
    stop: (runId: string): Promise<boolean> => c.call("stop", [runId]),
    status: (runId: string): Promise<SpiraRunResult | null> => c.call("status", [runId]),
    close: () => c.close(),
  };
}

/** Answer the app's calls with a runner (the executor's side). Returns the unsubscribe. */
export function serveRunner(runner: SpiraRunner, port: SpiraPort): () => void {
  return server(port, "runner", RUNNER_METHODS, async (method, args) => {
    switch (method) {
      case "estimate":
        return runner.estimate(args[0], (args[1] ?? {}) as SpiraRunOptions);
      case "start":
        return runner.start(args[0], (args[1] ?? {}) as SpiraRunOptions);
      case "resume":
        return runner.resume(String(args[0]), (args[1] ?? {}) as SpiraResumeOptions);
      case "stop":
        return runner.stop(String(args[0]));
      default:
        return runner.status(String(args[0]));
    }
  });
}
