/**
 * A fake ComfyUI on 127.0.0.1:<random> for the adapter and owner-local tests: POST /prompt, GET
 * /history/:id, GET|POST /queue, POST /interrupt, GET /view. Prompts wait as "pending" until the test
 * moves them on (run / finish / fail / interrupt). Nothing is real: no model, no GPU, no download.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type FakeState = "pending" | "running" | "done" | "error" | "oom" | "interrupted";

export interface FakeFile {
  filename: string;
  subfolder?: string;
  bytes: Buffer;
  /** "output" (default) or "temp" (a preview, not an output). */
  type?: string;
}

export interface FakeComfy {
  url: string;
  /** Every request, "METHOD /path?query". */
  requests: string[];
  prompts: Array<{ id: string; body: Record<string, unknown> }>;
  state: Map<string, FakeState>;
  /** The next POST /prompt answers 400 with these node errors. */
  rejectNext: Record<string, unknown> | null;
  run(id: string): void;
  finish(id: string, files: FakeFile[]): void;
  fail(id: string, kind: "error" | "oom"): void;
  close(): Promise<void>;
}

export async function startFakeComfy(): Promise<FakeComfy> {
  const outputs = new Map<string, FakeFile[]>();
  const fake: FakeComfy = {
    url: "",
    requests: [],
    prompts: [],
    state: new Map(),
    rejectNext: null,
    run: (id) => void fake.state.set(id, "running"),
    finish: (id, files) => {
      outputs.set(id, files);
      fake.state.set(id, "done");
    },
    fail: (id, kind) => void fake.state.set(id, kind),
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  };
  const send = (res: http.ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  const historyOf = (id: string): Record<string, unknown> | null => {
    const st = fake.state.get(id);
    if (st === "done") {
      const files = outputs.get(id) ?? [];
      const out: Record<string, unknown> = {};
      files.forEach((f, i) => {
        out[String(11 + i)] = { images: [{ filename: f.filename, subfolder: f.subfolder ?? "", type: f.type ?? "output" }], animated: [true] };
      });
      return { prompt: [], outputs: out, status: { status_str: "success", completed: true, messages: [["execution_start", {}], ["execution_success", {}]] } };
    }
    if (st === "error" || st === "oom") {
      const e = st === "oom"
        ? { node_id: "8", node_type: "KSampler", exception_type: "torch.OutOfMemoryError", exception_message: "CUDA out of memory. Tried to allocate 2.00 GiB" }
        : { node_id: "1", node_type: "UNETLoader", exception_type: "FileNotFoundError", exception_message: "model file is broken" };
      return { prompt: [], outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_start", {}], ["execution_error", e]] } };
    }
    if (st === "interrupted") {
      return { prompt: [], outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_interrupted", { node_id: "8" }]] } };
    }
    return null;
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const u = new URL(req.url ?? "/", "http://x");
      fake.requests.push(`${req.method} ${u.pathname}${u.search}`);
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      if (req.method === "POST" && u.pathname === "/prompt") {
        if (fake.rejectNext) {
          const errors = fake.rejectNext;
          fake.rejectNext = null;
          return send(res, 400, { error: { type: "prompt_outputs_failed_validation", message: "Prompt outputs failed validation", details: "" }, node_errors: errors });
        }
        const id = `p-${fake.prompts.length + 1}`;
        fake.prompts.push({ id, body });
        fake.state.set(id, "pending");
        return send(res, 200, { prompt_id: id, number: fake.prompts.length, node_errors: {} });
      }
      const hist = /^\/history\/([^/]+)$/.exec(u.pathname);
      if (req.method === "GET" && hist) {
        const id = decodeURIComponent(hist[1]);
        const h = historyOf(id);
        return send(res, 200, h ? { [id]: h } : {});
      }
      if (u.pathname === "/queue") {
        if (req.method === "POST") {
          for (const id of (body.delete as string[] | undefined) ?? []) if (fake.state.get(id) === "pending") fake.state.delete(id);
          return send(res, 200);
        }
        const entries = (st: FakeState) => [...fake.state].filter(([, s]) => s === st).map(([id], i) => [i, id, {}, {}, []]);
        return send(res, 200, { queue_running: entries("running"), queue_pending: entries("pending") });
      }
      if (req.method === "POST" && u.pathname === "/interrupt") {
        const id = body.prompt_id as string | undefined;
        if (id && fake.state.get(id) === "running") fake.state.set(id, "interrupted");
        return send(res, 200);
      }
      if (req.method === "GET" && u.pathname === "/view") {
        const name = u.searchParams.get("filename");
        const sub = u.searchParams.get("subfolder") ?? "";
        for (const files of outputs.values()) {
          const f = files.find((x) => x.filename === name && (x.subfolder ?? "") === sub && (x.type ?? "output") === u.searchParams.get("type"));
          if (f) {
            res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(f.bytes.length) });
            return res.end(f.bytes);
          }
        }
        return send(res, 404, { error: "not found" });
      }
      send(res, 404, { error: "unknown route" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
