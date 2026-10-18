import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDITOR_TOOLS, FakeEditor } from "./helpers.ts";
import { APP_CLIENT_MODULES, appScope, CLIENT_TEXTS, clientErrorOf, CloudBrainClient, conversationKey, MemoryConversations, type ClientEvent, type ClientTask, type LocalEditor, type SpendQuestion } from "../src/app-client.ts";
import type { CloudQuote } from "../src/cloud-head.ts";

const BASE = "https://cloud.gargona.test";
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

describe("cloud brain client: what the desktop takes along", () => {
  it("at run time it loads exactly APP_CLIENT_MODULES, and none of them imports Node, Electron or a package", () => {
    const seen = new Set<string>();
    const outside: string[] = [];
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = fs.readFileSync(path.join(SRC, file), "utf8");
      // Value imports and re-exports only: `import type` and `export type` are erased before running.
      for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"([^"]+)";/gms)) {
        const spec = m[1];
        if (spec.startsWith("./")) walk(spec.slice(2));
        else outside.push(`${file}: ${spec}`);
      }
      if (/\b(?:require\(|process\.|Buffer\b)/.test(src.replace(/\/\/.*$/gm, ""))) outside.push(`${file}: Node globals`);
    };
    walk("app-client.ts");
    assert.deepEqual(outside, []);
    assert.deepEqual([...seen].sort(), [...APP_CLIENT_MODULES].sort(), "update APP_CLIENT_MODULES (and the hand-off to the desktop)");
  });
});

/** One SSE stream the test writes frames into. */
class Sse {
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  readonly body = new ReadableStream<Uint8Array>({ start: (c) => void (this.ctrl = c) });
  private readonly enc = new TextEncoder();
  closed = false;
  send(type: string, data: Record<string, unknown>): void {
    if (!this.closed) this.ctrl.enqueue(this.enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
  }
  comment(): void {
    if (!this.closed) this.ctrl.enqueue(this.enc.encode(": keepalive\n\n"));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ctrl.close();
  }
  response(): Response {
    return new Response(this.body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
  }
}

interface Seen {
  method: string;
  path: string;
  headers: Headers;
  body: any;
}

type TaskHandler = (req: Seen, n: number) => Response | Promise<Response>;

/** A scripted gateway: task POSTs answered by handlers in order; relay replies, cancels and journal reads recorded. */
class FakeGateway {
  readonly seen: Seen[] = [];
  readonly relays: any[] = [];
  private readonly relayWaiters: Array<{ n: number; resolve: () => void }> = [];
  journal: Array<Record<string, unknown>> = [];
  failNextPost = 0;
  private answered = 0;
  private readonly tasks: TaskHandler[];
  constructor(tasks: TaskHandler[]) {
    this.tasks = tasks;
  }
  taskPosts(): Seen[] {
    return this.seen.filter((s) => s.method === "POST" && s.path === "/v1/brain/tasks");
  }
  /** Resolves once n relay replies have arrived. */
  relayCount(n: number): Promise<void> {
    if (this.relays.length >= n) return Promise.resolve();
    return new Promise((resolve) => this.relayWaiters.push({ n, resolve }));
  }
  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    assert.equal(url.origin, BASE, "the client talks to its gateway only");
    const s: Seen = { method: init?.method || "GET", path: url.pathname, headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: typeof init?.body === "string" ? JSON.parse(init.body) : null };
    this.seen.push(s);
    assert.equal(s.headers.get("authorization"), "Bearer licence-jwt");
    if (s.method === "POST" && s.path === "/v1/brain/tasks") {
      if (this.failNextPost > 0) {
        this.failNextPost--;
        throw new TypeError("fetch failed (connection reset)");
      }
      const n = this.answered++;
      const h = this.tasks[n];
      if (!h) throw new Error(`no scripted answer for task POST ${n + 1}`);
      return h(s, n);
    }
    if (s.method === "POST" && /\/relay$/.test(s.path)) {
      this.relays.push(s.body);
      for (const w of [...this.relayWaiters]) if (this.relays.length >= w.n) w.resolve();
      return new Response(null, { status: 204 });
    }
    if (s.method === "POST" && /\/cancel$/.test(s.path)) return new Response(null, { status: 204 });
    if (s.method === "GET" && /^\/v1\/brain\/tasks\//.test(s.path)) {
      const j = this.journal.shift();
      return j ? Response.json(j) : Response.json({ error: "unknown_task" }, { status: 404 });
    }
    if (s.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ error: "not_found" }, { status: 404 });
  };
}

const result = (o: Record<string, unknown> = {}) => ({ v: 1, taskId: "t1", conversationId: "conv-1", status: "done", text: "Готово", provider: "anthropic", route: null, units: 1, budgetUsed: 0.1, requests: 2, toolCalls: 0, ...o });

/** A stream that opens, then lets the test drive it. */
function streaming(drive: (sse: Sse, req: Seen) => void | Promise<void>): TaskHandler {
  return (req) => {
    const sse = new Sse();
    queueMicrotask(() => void drive(sse, req));
    return sse.response();
  };
}

/** A stream with a task and a result. */
const simple = (o: { taskId?: string; conversationId?: string; result?: Record<string, unknown> } = {}): TaskHandler =>
  streaming((sse) => {
    const taskId = o.taskId ?? "t1";
    const conversationId = o.conversationId ?? "conv-1";
    sse.send("task", { v: 1, taskId, conversationId });
    sse.send("route", { ok: true, provider: "anthropic", reason: "ok", basis: null });
    sse.send("result", result({ taskId, conversationId, ...o.result }));
    sse.close();
  });

const editorOf = (fake = new FakeEditor()): LocalEditor & { fake: FakeEditor } => ({
  fake,
  listTools: async () => ({ tools: EDITOR_TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) }),
  callTool: (name, args) => fake.callTool(name, args),
});

function client(gw: FakeGateway, extra: Partial<ConstructorParameters<typeof CloudBrainClient>[0]> = {}) {
  let k = 0;
  const memory = new MemoryConversations();
  const editor = editorOf();
  const c = new CloudBrainClient({ baseUrl: BASE, token: async () => "licence-jwt", editor, fetch: gw.fetch, conversations: memory, newKey: () => `key-${++k}`, sleep: async () => {}, ...extra });
  return { c, memory, editor: (extra.editor as ReturnType<typeof editorOf>) ?? editor };
}

const task = (o: Partial<ClientTask> = {}): ClientTask & { events: ClientEvent[] } => {
  const events: ClientEvent[] = [];
  return { project: "proj-1", prompt: "Сделай рилс", onEvent: (e) => events.push(e), events, ...o } as ClientTask & { events: ClientEvent[] };
};

describe("cloud brain client: conversations", () => {
  it("conversation_not_found: the task goes again once as a new conversation, with a new Idempotency-Key, and remembers the new id", async () => {
    const gw = new FakeGateway([() => Response.json({ error: "conversation_not_found", message: "expired", field: "conversationId" }, { status: 404 }), simple({ conversationId: "conv-new" })]);
    const { c, memory } = client(gw);
    memory.set(conversationKey("proj-1", "creative"), { id: "conv-old", urls: [] });
    const t = task();
    const out = await c.run(t);
    assert.ok(out.ok);
    assert.equal(out.restarted, true);
    assert.equal(out.conversationId, "conv-new");
    const [first, second] = gw.taskPosts();
    assert.equal(first.body.conversationId, "conv-old");
    assert.equal(second.body.conversationId, undefined, "the retry starts a new conversation");
    assert.notEqual(first.headers.get("idempotency-key"), second.headers.get("idempotency-key"));
    assert.equal(memory.get(conversationKey("proj-1", "creative"))?.id, "conv-new");
    assert.ok(t.events.some((e) => e.type === "restarted" && e.text === CLIENT_TEXTS.restarted.ru));
  });

  it("does not loop: a second conversation_not_found (or one for a task that named no conversation) is an error", async () => {
    const nf = () => Response.json({ error: "conversation_not_found", message: "x" }, { status: 404 });
    const gw = new FakeGateway([nf, nf]);
    const { c, memory } = client(gw);
    memory.set(conversationKey("proj-1", "creative"), { id: "conv-old", urls: [] });
    const out = await c.run(task());
    assert.equal(out.ok, false);
    assert.equal(gw.taskPosts().length, 2);
  });

  it("routine tasks run in a conversation of their own; a creative task keeps continuing its own", async () => {
    const gw = new FakeGateway([simple({ conversationId: "conv-c" }), simple({ conversationId: "conv-r" }), simple({ conversationId: "conv-c" }), simple({ conversationId: "conv-r" })]);
    const { c, memory } = client(gw);
    await c.run(task({ prompt: "Смонтируй" }));
    await c.run(task({ prompt: "Почисти транскрипт", kind: "routine" }));
    await c.run(task({ prompt: "Ещё короче" }));
    await c.run(task({ prompt: "Теги", kind: "routine" }));
    const posts = gw.taskPosts().map((p) => [p.body.kind, p.body.conversationId ?? null]);
    assert.deepEqual(posts, [
      ["creative", null],
      ["routine", null],
      ["creative", "conv-c"],
      ["routine", "conv-r"],
    ]);
    assert.equal(memory.get(conversationKey("proj-1", "creative"))?.id, "conv-c");
    assert.equal(memory.get(conversationKey("proj-1", "routine"))?.id, "conv-r");
  });

  it("an old app's mixed-up conversation (invalid_request on field kind) is replaced once as well", async () => {
    const gw = new FakeGateway([() => Response.json({ error: "invalid_request", message: "this conversation runs creative tasks", field: "kind" }, { status: 400 }), simple({ conversationId: "conv-r2" })]);
    const { c, memory } = client(gw);
    memory.set(conversationKey("proj-1", "routine"), { id: "conv-creative-by-mistake", urls: [] });
    const out = await c.run(task({ kind: "routine" }));
    assert.ok(out.ok && out.restarted);
    assert.equal(memory.get(conversationKey("proj-1", "routine"))?.id, "conv-r2");
  });

  it("keeps only conversations the gateway keeps: not a new one the brain never answered in; forgets one that is full", async () => {
    const gw = new FakeGateway([
      simple({ conversationId: "conv-region", result: { status: "region_unavailable", requests: 0 } }),
      simple({ conversationId: "conv-ok" }),
      simple({ conversationId: "conv-ok", result: { status: "context_full", hint: "new_conversation" } }),
    ]);
    const { c, memory } = client(gw);
    const key = conversationKey("proj-1", "creative");
    await c.run(task());
    assert.equal(memory.get(key), null);
    await c.run(task());
    assert.equal(memory.get(key)?.id, "conv-ok");
    await c.run(task());
    assert.equal(memory.get(key), null, "a full conversation is not continued");
  });

  it("forget(): deleted here and on the gateway", async () => {
    const gw = new FakeGateway([]);
    const { c, memory } = client(gw);
    memory.set(conversationKey("proj-1", "creative"), { id: "conv-x", urls: [] });
    await c.forget("proj-1");
    assert.equal(memory.get(conversationKey("proj-1", "creative")), null);
    assert.deepEqual(gw.seen.map((s) => [s.method, s.path]), [["DELETE", "/v1/brain/conversations/conv-x"]]);
  });
});

describe("cloud brain client: folders", () => {
  it("never sends a root on an administrative share or OneDrive's own folder; the gateway's rules apply on top", async () => {
    const out = appScope({
      roots: [String.raw`C:\Users\Bob\Videos\Shoot`, String.raw`\\localhost\C$\Users\Bob\Videos\Shoot`, String.raw`\\NAS\D$\Media`, String.raw`C:\Users\Bob\OneDrive`, String.raw`C:\Users\Bob\OneDrive - Contoso`, String.raw`C:\Users\Bob\OneDrive\Videos`, String.raw`C:\Users\Bob\.ſsh`, String.raw`C:\Users\Bob`, String.raw`\\NAS\Media\Shoot`, String.raw`C:\Users\Bob\Videos\Shoot`],
      writeRoots: [String.raw`C:\Users\Bob\OneDrive\Desktop`, String.raw`C:\Users\Bob\OneDrive\Desktop\promo`, String.raw`\\127.0.0.1\c$\Projects\promo`, String.raw`C:\Users\Bob\.gargona\workspace\p1`],
      urls: ["https://example.com/a.mp4", "ftp://example.com/x", "https://example.com/a.mp4"],
    });
    assert.deepEqual(out.roots, [String.raw`C:\Users\Bob\Videos\Shoot`, String.raw`C:\Users\Bob\OneDrive\Videos`, String.raw`\\NAS\Media\Shoot`]);
    assert.deepEqual(out.writeRoots, [String.raw`C:\Users\Bob\OneDrive\Desktop\promo`, String.raw`C:\Users\Bob\.gargona\workspace\p1`]);
    assert.deepEqual(out.urls, ["https://example.com/a.mp4"]);
    const why = Object.fromEntries(out.dropped.map((d) => [`${d.list}:${d.folder}`, d.why]));
    assert.equal(why[String.raw`roots:\\localhost\C$\Users\Bob\Videos\Shoot`], "an administrative share");
    assert.equal(why[String.raw`roots:\\NAS\D$\Media`], "an administrative share");
    assert.equal(why[String.raw`writeRoots:\\127.0.0.1\c$\Projects\promo`], "an administrative share");
    assert.equal(why[String.raw`roots:C:\Users\Bob\OneDrive`], "OneDrive's own folder");
    assert.equal(why[String.raw`roots:C:\Users\Bob\OneDrive - Contoso`], "OneDrive's own folder");
    assert.equal(why[String.raw`roots:C:\Users\Bob\.ſsh`], "a secrets folder", "a look-alike letter is matched on its key");
    assert.match(why[String.raw`writeRoots:C:\Users\Bob\OneDrive\Desktop`], /shared folder/);
    assert.match(why[String.raw`roots:C:\Users\Bob`], /profile/);
  });

  it("the request carries only the folders that passed, and the outcome and events say what was dropped", async () => {
    const gw = new FakeGateway([simple()]);
    const { c } = client(gw);
    const t = task({ roots: [String.raw`C:\Users\Bob\Videos\Shoot`, String.raw`\\localhost\C$\Users\Bob`], writeRoots: [String.raw`C:\Users\Bob\OneDrive`] });
    const out = await c.run(t);
    assert.ok(out.ok);
    assert.deepEqual(gw.taskPosts()[0].body.scope, { roots: [String.raw`C:\Users\Bob\Videos\Shoot`], writeRoots: [], urls: [] });
    assert.equal(out.dropped.length, 2);
    assert.equal(t.events.filter((e) => e.type === "scope_dropped").length, 2);
  });
});

describe("cloud brain client: relay calls are checked again on the creator's computer", () => {
  const R = String.raw`C:\Users\Bob\Videos\Shoot`;

  it("tools/list offers only the task's toolset; tools/call runs only what the policy allows with this app's scope", async () => {
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "t9", conversationId: "conv-9" });
        sse.send("relay", { callId: "c1", method: "tools/list", params: {} });
        sse.send("relay", { callId: "c2", method: "tools/call", params: { name: "media_import", arguments: { paths: [String.raw`C:\Users\Other\secret.mp4`] } } });
        sse.send("relay", { callId: "c3", method: "tools/call", params: { name: "media_import", arguments: { paths: [`${R}\\a.mp4`] } } });
        sse.send("relay", { callId: "c4", method: "tools/call", params: { name: "tools_ffmpeg", arguments: { args: ["-i", "x"] } } });
        sse.send("relay", { callId: "c5", method: "tools/call", params: { name: "media_import", arguments: { paths: [`${R}\\.ſsh\\id_rsa`] } } });
      }),
    ]);
    const { c, editor } = client(gw);
    const t = task({ roots: [R] });
    const run = c.run(t);
    await gw.relayCount(5);
    sseRef!.send("result", result({ taskId: "t9", conversationId: "conv-9" }));
    sseRef!.close();
    const out = await run;
    assert.ok(out.ok);
    const byId = Object.fromEntries(gw.relays.map((r) => [r.callId, r]));
    const listed = byId.c1.result.tools.map((x: { name: string }) => x.name);
    assert.ok(listed.includes("editor_status") && listed.includes("media_import"));
    assert.ok(!listed.includes("tools_ffmpeg") && !listed.includes("project_delete"), "only the task's toolset");
    assert.equal(byId.c2.result.isError, true);
    assert.match(byId.c2.result.content[0].text, /^Gargona на компьютере создателя не выполнила этот вызов: media import: .* is outside the project's folders/);
    assert.ok(!byId.c3.result.isError);
    assert.equal(byId.c4.result.isError, true);
    assert.equal(byId.c5.result.isError, true);
    assert.deepEqual(editor.fake.calls.map((x) => x.name), ["media_import"], "the editor ran only the allowed call");
    assert.deepEqual(t.events.filter((e) => e.type === "local_denied").map((e) => (e as { callId: string }).callId).sort(), ["c2", "c4", "c5"]);
  });

  it("a workspace the editor reports widens this app's scope the way the gateway's harness does", async () => {
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "t2", conversationId: "conv-2" });
        sse.send("relay", { callId: "a", method: "tools/call", params: { name: "export_start", arguments: { outputPath: String.raw`C:\Users\creator\.gargona\workspace\p1\out.mp4` } } });
      }),
    ]);
    const { c } = client(gw);
    const run = c.run(task({ roots: [R] }));
    await gw.relayCount(1);
    assert.equal(gw.relays[0].result.isError, true, "before project_workspace: not a write root");
    sseRef!.send("relay", { callId: "b", method: "tools/call", params: { name: "project_workspace", arguments: {} } });
    await gw.relayCount(2);
    sseRef!.send("relay", { callId: "c", method: "tools/call", params: { name: "export_start", arguments: { outputPath: String.raw`C:\Users\creator\.gargona\workspace\p1\out.mp4` } } });
    await gw.relayCount(3);
    assert.ok(!gw.relays[2].result.isError);
    sseRef!.send("result", result({ taskId: "t2" }));
    sseRef!.close();
    assert.ok((await run).ok);
  });

  it("notifications/cancelled stops the local call it names", async () => {
    let seenSignal = null as AbortSignal | null;
    const editor: LocalEditor = {
      listTools: async () => ({ tools: [] }),
      callTool: (_n, _a, { signal }) =>
        new Promise((resolve) => {
          seenSignal = signal;
          signal.addEventListener("abort", () => resolve({ content: [{ type: "text", text: "stopped" }], isError: true }), { once: true });
        }),
    };
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "t3", conversationId: "conv-3" });
        sse.send("relay", { callId: "long", method: "tools/call", params: { name: "editor_status", arguments: {} } });
      }),
    ]);
    const { c } = client(gw, { editor });
    const run = c.run(task());
    while (!seenSignal) await new Promise((r) => setTimeout(r, 1));
    sseRef!.send("relay", { callId: "n1", method: "notifications/cancelled", params: { requestId: "long", reason: "timed out" } });
    await gw.relayCount(1);
    assert.equal(seenSignal!.aborted, true);
    sseRef!.send("result", result({ taskId: "t3" }));
    sseRef!.close();
    assert.ok((await run).ok);
  });
});

describe("cloud brain client: Cloud head generations at their real price", () => {
  const quote = (credits: number): CloudQuote => ({ model: "video.kling30.720p", title: "Kling 3.0", kind: "video", tier: "premium", credits, ourUsd: credits / 100, wholesaleUsd: 0.42, analogueApiUsd: null, attribution: null });
  const gen = (callId: string, extra: Record<string, unknown> = {}) => ({ callId, method: "tools/call", params: { name: "cloud_generate_video", arguments: { model: "video.kling30.720p", prompt: "плов", ...extra } } });

  async function runGenerations(o: { cloudCredits?: number; approve?: boolean | (() => Promise<boolean>); taskApprove?: (q: SpendQuestion) => Promise<boolean>; calls: Array<Record<string, unknown>>; editorError?: string | Error; quoteOf?: (model: string) => CloudQuote | null }) {
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "tg", conversationId: "conv-g" });
      }),
    ]);
    const fake = new FakeEditor();
    let n = 0;
    fake.handlers.cloud_generate_video = () => {
      // Only the first call fails when editorError is set: the next shows what the allowance has left.
      if (o.editorError !== undefined && n++ === 0) {
        if (o.editorError instanceof Error) throw o.editorError;
        return { content: [{ type: "text", text: o.editorError }], isError: true };
      }
      return { content: [{ type: "text", text: JSON.stringify({ jobId: `job-${n}` }) }] };
    };
    const asked: unknown[] = [];
    const approve = o.approve;
    const opts: Array<{ maxCredits?: number }> = [];
    const base = editorOf(fake);
    const { c } = client(gw, {
      editor: { ...base, callTool: (name, args, op) => (opts.push(op), base.callTool(name, args, op)) },
      quote: async (model) => (o.quoteOf ? o.quoteOf(model) : quote(65)),
      ...(approve !== undefined ? { approveSpend: async (q) => (asked.push(q), typeof approve === "function" ? approve() : approve) } : {}),
    });
    const t = task({ ...(o.cloudCredits !== undefined ? { cloudCredits: o.cloudCredits } : {}), ...(o.taskApprove ? { approveSpend: o.taskApprove } : {}) });
    const run = c.run(t);
    for (const [i, call] of o.calls.entries()) {
      while (!sseRef) await new Promise((r) => setTimeout(r, 1));
      sseRef!.send("relay", call);
      await gw.relayCount(i + 1);
    }
    sseRef!.send("result", result({ taskId: "tg" }));
    sseRef!.close();
    await run;
    return { gw, fake, events: t.events, asked, body: gw.taskPosts()[0].body, opts };
  }

  it("within the allowance a generation runs; the next one above what is left is refused without the creator's yes", async () => {
    const r = await runGenerations({ cloudCredits: 100, calls: [gen("g1"), gen("g2")] });
    assert.equal(r.body.cloudCredits, 100, "the allowance goes to the gateway too");
    assert.equal(r.gw.relays[0].result.isError, undefined);
    assert.equal(r.gw.relays[1].result.isError, true);
    assert.match(r.gw.relays[1].result.content[0].text, /стоит 65 кр\., а на задачу разрешено ещё 35 кр\./);
    assert.deepEqual(r.fake.calls.map((x) => x.name), ["cloud_generate_video"]);
    assert.deepEqual(r.events.filter((e) => e.type === "spend").map((e) => (e as { left: number }).left), [35]);
    assert.deepEqual(r.opts.map((x) => x.maxCredits), [65], "the generation carries the price this call committed (per call, not per model)");
  });

  it("the creator's yes lets one more through; a no keeps it refused", async () => {
    const yes = await runGenerations({ cloudCredits: 100, approve: true, calls: [gen("g1"), gen("g2")] });
    assert.equal(yes.gw.relays[1].result.isError, undefined);
    assert.equal(yes.asked.length, 1);
    assert.match((yes.asked[0] as { price: string }).price, /^оптом \$0,42 · у нас 65 кр\. \(≈ \$0,65\)$/);
    const no = await runGenerations({ cloudCredits: 100, approve: false, calls: [gen("g1"), gen("g2")] });
    assert.equal(no.gw.relays[1].result.isError, true);
  });

  it("a task's own approveSpend answers its questions; the client-wide one is not asked", async () => {
    const own: SpendQuestion[] = [];
    const yes = await runGenerations({ cloudCredits: 100, approve: false, taskApprove: async (q) => (own.push(q), true), calls: [gen("g1"), gen("g2")] });
    assert.equal(yes.gw.relays[1].result.isError, undefined, "the task's yes lets it through");
    assert.equal(own.length, 1);
    assert.equal(own[0].left, 35);
    assert.equal(yes.asked.length, 0, "the client's approveSpend is not asked when the task has its own");
    const no = await runGenerations({ cloudCredits: 100, approve: true, taskApprove: async () => false, calls: [gen("g1"), gen("g2")] });
    assert.equal(no.gw.relays[1].result.isError, true, "the task's no wins over a client-wide yes");
    assert.equal(no.asked.length, 0);
  });

  it("no allowance: refused here as on the gateway; every spend shows its price", async () => {
    const none = await runGenerations({ calls: [gen("g1")] });
    assert.equal(none.gw.relays[0].result.isError, true);
    assert.equal(none.fake.calls.length, 0);
    const one = await runGenerations({ cloudCredits: 100, calls: [gen("g1")] });
    const spend = one.events.find((e) => e.type === "spend") as { price: string; approved: boolean; credits: number } | undefined;
    assert.deepEqual(spend && [spend.credits, spend.price, spend.approved], [65, "оптом $0,42 · у нас 65 кр. (≈ $0,65)", false]);
  });

  it("credits come back only when cloud.generate says no job was started (CLOUD_NOT_STARTED); any other failure keeps them counted", async () => {
    for (const text of ["insufficient_credits", "Error: no_route: no provider may serve video.kling30.720p", JSON.stringify({ error: "invalid_params", message: "durationSec must be in (0, 20]" })]) {
      const r = await runGenerations({ cloudCredits: 100, editorError: text, calls: [gen("g1"), gen("g2")] });
      assert.equal(r.fake.calls.length, 2, `${text}: the first never started, so the second still fits`);
      assert.equal(r.gw.relays[1].result.isError, undefined, text);
      assert.ok(r.events.some((e) => e.type === "spend_returned"), text);
    }
    // A timeout after the request went out, a failed import, an unknown error: a job may exist, so the allowance is not used twice.
    for (const failure of ["Error: cloud.generate timed out after 45 s", "import failed: disk full", "idempotency_conflict", new Error("MCP connection closed")]) {
      const r = await runGenerations({ cloudCredits: 100, editorError: failure, calls: [gen("g1"), gen("g2")] });
      assert.equal(r.fake.calls.length, 1, `${failure}: the second (65 more) does not fit what is left (35)`);
      assert.equal(r.gw.relays[1].result.isError, true, String(failure));
      assert.ok(!r.events.some((e) => e.type === "spend_returned"), String(failure));
    }
  });

  it("a model of another kind is refused: cloud_generate_image never starts a video job", async () => {
    const r = await runGenerations({ cloudCredits: 500, calls: [{ callId: "i1", method: "tools/call", params: { name: "cloud_generate_image", arguments: { model: "video.kling30.720p", prompt: "плов" } } }, gen("v1")] });
    assert.equal(r.gw.relays[0].result.isError, true);
    assert.match(r.gw.relays[0].result.content[0].text, /makes video, not image/);
    assert.deepEqual(r.fake.calls.map((x) => x.name), ["cloud_generate_video"], "only the matching call ran");
    const unpriced = await runGenerations({ cloudCredits: 500, quoteOf: () => null, calls: [gen("g1")] });
    assert.match(unpriced.gw.relays[0].result.content[0].text, /has no price/);
  });

  it("what is left is counted again after the creator's yes: a generation that ran meanwhile counts, and the yes covers only this one", async () => {
    let release!: (v: boolean) => void;
    const waiting = new Promise<boolean>((r) => (release = r));
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "tq", conversationId: "conv-q" });
      }),
    ]);
    const fake = new FakeEditor();
    fake.handlers.cloud_generate_video = () => ({ content: [{ type: "text", text: JSON.stringify({ jobId: "j" }) }] });
    const asked: Array<{ left: number }> = [];
    const { c } = client(gw, {
      editor: editorOf(fake),
      quote: async (m) => quote(m === "small" ? 20 : 65),
      approveSpend: async (q) => {
        asked.push(q);
        return asked.length === 1 ? waiting : false;
      },
    });
    const t = task({ cloudCredits: 100 });
    const run = c.run(t);
    while (!sseRef) await new Promise((r) => setTimeout(r, 1));
    sseRef!.send("relay", gen("g1")); // 65 of 100: runs, 35 left
    await gw.relayCount(1);
    sseRef!.send("relay", gen("g2")); // 65 > 35: asks the creator
    while (!asked.length) await new Promise((r) => setTimeout(r, 1));
    assert.equal(asked[0].left, 35);
    sseRef!.send("relay", gen("s1", { model: "small" })); // 20 of the 35 while the creator decides
    await gw.relayCount(2);
    release(true); // the yes covers g2: it lacks 50 now, not the 30 it lacked when asked
    await gw.relayCount(3);
    sseRef!.send("relay", gen("g3")); // nothing left, and this time the creator says no
    await gw.relayCount(4);
    sseRef!.send("result", result({ taskId: "tq" }));
    sseRef!.close();
    await run;
    const spends = t.events.filter((e) => e.type === "spend") as Array<{ credits: number; left: number; approved: boolean }>;
    assert.deepEqual(spends.map((s) => [s.credits, s.left, s.approved]), [[65, 35, false], [20, 15, false], [65, 0, true]]);
    assert.equal(asked.length, 2, "the next generation asks again: a yes is for one generation");
    assert.equal(fake.calls.length, 3);
    assert.equal(gw.relays.find((r) => r.callId === "g3").result.isError, true);
  });

  it("an allowance that is not a whole number from 0 to 10000 is refused here, with words for the creator, before anything is sent", async () => {
    for (const bad of [1.5, -1, 10_001, Number.NaN, Infinity, "50" as unknown as number]) {
      const gw = new FakeGateway([]);
      const { c } = client(gw);
      const out = await c.run(task({ cloudCredits: bad }));
      assert.equal(out.ok, false, String(bad));
      if (out.ok) continue;
      assert.equal(out.error.code, "invalid_task");
      assert.equal(out.error.text, CLIENT_TEXTS.invalid_task.ru.replace("{max}", "10000"));
      assert.equal(gw.seen.length, 0, "nothing reached the gateway");
    }
    const gw = new FakeGateway([simple(), simple()]);
    const { c } = client(gw);
    assert.ok((await c.run(task({ cloudCredits: 10_000 }))).ok);
    assert.ok((await c.run(task({ cloudCredits: 0 }))).ok);
    assert.deepEqual(gw.taskPosts().map((p) => p.body.cloudCredits), [10_000, undefined]);
  });
});

describe("cloud brain client: refusals before the stream", () => {
  it("brain_spend_limit with period user_month is the creator's own allowance, told apart from our account's limit", () => {
    const own = clientErrorOf(429, { error: "brain_spend_limit", message: "…", period: "user_month", limitUsd: 5, remainingUsd: 0.1, neededUsd: 0.5, retryAfterMs: 86_400_000 }, "ru");
    assert.equal(own.code, "user_month_limit");
    assert.equal(own.offerLocal, true);
    assert.equal(own.retryAfterMs, 86_400_000);
    assert.equal(own.text, CLIENT_TEXTS.user_month_limit.ru);
    assert.deepEqual(own.details, { period: "user_month", limitUsd: 5, remainingUsd: 0.1, neededUsd: 0.5, retryAfterMs: 86_400_000 });
    const ours = clientErrorOf(429, { error: "brain_spend_limit", message: "…", period: "day", remainingUsd: 0 }, "en");
    assert.equal(ours.code, "spend_limit");
    assert.equal(ours.text, CLIENT_TEXTS.spend_limit.en);
    assert.equal(clientErrorOf(429, { error: "brain_task_limit", retryAfterMs: 5 }).code, "task_limit");
    assert.equal(clientErrorOf(429, { error: "brain_busy" }).code, "brain_busy");
    assert.equal(clientErrorOf(402, { error: "insufficient_credits" }).code, "insufficient_credits");
    assert.equal(clientErrorOf(503, { error: "brain_unavailable" }).code, "unavailable");
    assert.equal(clientErrorOf(409, { error: "conversation_busy" }).code, "conversation_busy");
    assert.equal(clientErrorOf(401, { error: "unauthorized" }).code, "auth");
    assert.equal(clientErrorOf(413, { error: "payload_too_large" }).code, "too_large");
    assert.equal(clientErrorOf(502, null).code, "unavailable", "a proxy's 502 is the service being down");
    assert.equal(clientErrorOf(500, { error: "internal" }).offerLocal, true);
    const odd = clientErrorOf(400, { error: "field_not_allowed", field: "history" }, "ru");
    assert.equal(odd.code, "rejected");
    assert.match(odd.text, /\(field_not_allowed\)/);
    for (const t of Object.values(CLIENT_TEXTS)) assert.ok(!/[‘'`]/.test(t.uz), `no look-alike apostrophes: ${t.uz}`);
  });

  it("a refusal is returned, never retried; a request that got no answer is sent once more with the same key", async () => {
    const gw = new FakeGateway([() => Response.json({ error: "brain_spend_limit", period: "user_month", retryAfterMs: 1 }, { status: 429 })]);
    const { c } = client(gw);
    const out = await c.run(task());
    assert.equal(out.ok, false);
    assert.equal(!out.ok && out.error.code, "user_month_limit");
    assert.equal(gw.taskPosts().length, 1);

    const gw2 = new FakeGateway([simple()]);
    gw2.failNextPost = 1;
    const { c: c2 } = client(gw2);
    const ok = await c2.run(task());
    assert.ok(ok.ok);
    const keys = gw2.seen.filter((s) => s.path === "/v1/brain/tasks").map((s) => s.headers.get("idempotency-key"));
    assert.deepEqual(keys, ["key-1", "key-1"], "the gateway replays or reports the first attempt, never runs it twice");

    const gw3 = new FakeGateway([]);
    gw3.failNextPost = 2;
    const { c: c3 } = client(gw3);
    const down = await c3.run(task({ lang: "en" }));
    assert.equal(!down.ok && down.error.code, "network");
    assert.equal(!down.ok && down.error.text, CLIENT_TEXTS.network.en);
  });
});

describe("cloud brain client: the stream", () => {
  it("text the gateway asks to discard (retry) is dropped from what streamed", async () => {
    const gw = new FakeGateway([
      streaming((sse) => {
        sse.send("task", { v: 1, taskId: "t1", conversationId: "conv-1" });
        sse.send("text", { delta: "Делаю " });
        sse.send("usage", { budgetUsed: 0.1 });
        sse.send("text", { delta: "обрыв" });
        sse.comment();
        sse.send("retry", { attempt: 1, reason: "stream", discardText: true });
        sse.send("text", { delta: "заголовок." });
        sse.send("result", result());
        sse.close();
      }),
    ]);
    const { c } = client(gw);
    const out = await c.run(task());
    assert.ok(out.ok);
    assert.equal(out.streamedText, "Делаю заголовок.");
  });

  it("a stream that breaks before its result is recovered from the gateway's journal", async () => {
    const gw = new FakeGateway([
      streaming((sse) => {
        sse.send("task", { v: 1, taskId: "t-lost", conversationId: "conv-l" });
        sse.close();
      }),
    ]);
    gw.journal = [{ taskId: "t-lost", status: "running", result: null }, { taskId: "t-lost", status: "stopped", result: result({ taskId: "t-lost", conversationId: "conv-l", status: "stopped" }) }];
    const { c } = client(gw);
    const out = await c.run(task());
    assert.ok(out.ok);
    assert.equal(out.recovered, true);
    assert.equal(out.result.status, "stopped");
    assert.deepEqual(gw.seen.filter((s) => s.method === "GET").map((s) => s.path), ["/v1/brain/tasks/t-lost", "/v1/brain/tasks/t-lost"]);
  });

  it("a retried request that finds its first attempt still running (task_running) takes the result from the journal", async () => {
    const gw = new FakeGateway([() => Response.json({ error: "task_running", message: "this task is still running", taskId: "t-first" }, { status: 409 })]);
    gw.journal = [{ taskId: "t-first", status: "stopped", result: result({ taskId: "t-first", conversationId: "conv-f", status: "stopped" }) }];
    const { c } = client(gw);
    const out = await c.run(task());
    assert.ok(out.ok);
    assert.equal(out.recovered, true);
    assert.equal(out.taskId, "t-first");
    assert.equal(out.result.status, "stopped");
  });

  it("task_running without a task id (another request with the key is starting it right now): asked once more with the same key, after a pause", async () => {
    const racing = () => Response.json({ error: "task_running", message: "this task is being started by another request" }, { status: 409 });
    const gw = new FakeGateway([racing, () => Response.json({ error: "task_running", message: "this task is still running", taskId: "t-raced" }, { status: 409 })]);
    gw.journal = [{ taskId: "t-raced", status: "done", result: result({ taskId: "t-raced", conversationId: "conv-r" }) }];
    const slept: number[] = [];
    const { c } = client(gw, { sleep: async (ms) => void slept.push(ms) });
    const out = await c.run(task());
    assert.ok(out.ok, JSON.stringify(out));
    assert.equal(out.recovered, true);
    assert.equal(out.taskId, "t-raced");
    const keys = gw.taskPosts().map((p) => p.headers.get("idempotency-key"));
    assert.deepEqual(keys, ["key-1", "key-1"], "the same key: the gateway never runs the task twice");
    assert.ok(slept.includes(2000));
    // Racing twice: the outcome is task_running, with words that do not promise a wait the app does not do.
    const gw2 = new FakeGateway([racing, racing]);
    const { c: c2 } = client(gw2);
    const out2 = await c2.run(task());
    assert.equal(!out2.ok && out2.error.code, "task_running");
    assert.equal(!out2.ok && out2.error.text, CLIENT_TEXTS.task_running.ru);
    assert.equal(gw2.taskPosts().length, 2, "once more, not in a loop");
  });

  it("task_ended (a retried request whose first attempt ended without a result) reads like a lost result, with the task id", async () => {
    const gw = new FakeGateway([() => Response.json({ error: "task_ended", message: "this task ended without a result (error)", taskId: "t-ended", status: "error" }, { status: 409 })]);
    const { c } = client(gw);
    const out = await c.run(task({ lang: "uz" }));
    assert.equal(out.ok, false);
    if (out.ok) return;
    assert.equal(out.error.code, "stream_lost");
    assert.equal(out.error.gatewayCode, "task_ended");
    assert.equal(out.error.taskId, "t-ended");
    assert.equal(out.error.text, CLIENT_TEXTS.stream_lost.uz);
    assert.doesNotMatch(out.error.text, /yangilang/, "not «update Gargona»");
  });

  it("a stream that goes quiet past the idle limit counts as broken; with no result in the journal the outcome says so", async () => {
    const gw = new FakeGateway([
      streaming((sse) => {
        sse.send("task", { v: 1, taskId: "t-quiet", conversationId: "conv-q" });
      }),
    ]);
    const { c } = client(gw, { idleTimeoutMs: 30, recoverPolls: 1 });
    const out = await c.run(task());
    assert.equal(out.ok, false);
    assert.equal(!out.ok && out.error.code, "stream_lost");
    assert.equal(!out.ok && out.error.taskId, "t-quiet");
  });

  it("the creator's stop cancels the running task on the gateway; the result still arrives", async () => {
    const ac = new AbortController();
    let sseRef = null as Sse | null;
    const gw = new FakeGateway([
      streaming((sse) => {
        sseRef = sse;
        sse.send("task", { v: 1, taskId: "t-stop", conversationId: "conv-s" });
      }),
    ]);
    const { c } = client(gw);
    const run = c.run(task({ signal: ac.signal }));
    while (!gw.seen.length || !sseRef) await new Promise((r) => setTimeout(r, 1));
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    while (!gw.seen.some((s) => s.path.endsWith("/cancel"))) await new Promise((r) => setTimeout(r, 1));
    sseRef!.send("result", result({ taskId: "t-stop", status: "stopped" }));
    sseRef!.close();
    const out = await run;
    assert.ok(out.ok);
    assert.equal(out.result.status, "stopped");
    assert.ok(gw.seen.some((s) => s.method === "POST" && s.path === "/v1/brain/tasks/t-stop/cancel"));
  });
});
