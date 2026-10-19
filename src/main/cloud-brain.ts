// Gargona's cloud brain in the desktop (wave 2; contract v1 of cloud/brain): the creator's task goes to
// the gateway's brain, and the brain's tool calls come back over the stream to run in THIS editor. The
// protocol, the checks and the money rule are the cloud brain's own app client (CloudBrainClient,
// cloud/brain/src/app-client.ts), taken along as src/main/cloud-vendor/ (scripts/sync-cloud-client.mjs);
// this module plugs the desktop into it:
//
//   - the LocalEditor: tools/list and tools/call go to this app's own MCP bridge (dist/main/mcp/server.js,
//     the same tools the creator's Claude gets), started as a child under the name "Gargona Cloud", which
//     dispatches them on the engine through the control server. The client checks every call again
//     before (decideCloudTool against the scope this app sent, the task's toolset), so a tool outside the
//     toolset, a path outside the project's folders or an address the creator did not give never runs.
//     The Cloud head's own tools (cloud_*) never go through the bridge: they are dispatched here, in
//     process, and a generation carries a context only this process can make (cloud-confirm.ts
//     trustedContext) with the price the client counted, so no bridge client can borrow the cloud
//     brain's allowance and a price that grew since is refused (price_changed, no job);
//   - one conversation per project and kind (creative, routine), kept in a file of the app's home
//     (FileConversations): a remembered conversation the gateway no longer has starts a new one once,
//     with the «restarted» text; a routine task never continues a creative conversation;
//   - texts in the creator's language: the restart, the spend limits (the creator's monthly allowance
//     of the cloud brain or our account's limit: both offer the brain on the creator's computer), the
//     rest of CLIENT_TEXTS; a 401 gets one licence refresh and the task once more (nothing ran);
//   - money (13 №286–№293, №340): ClientTask.cloudCredits is the task's allowance and defaults to 0 (no
//     generation at all); set it ONLY from the creator's explicit action for this task. Above what is
//     left, the creator's yes for that one generation: the same question as for outside clients
//     (cloud.confirm, 120 s, no answer is a no). Credits come back to the allowance only when
//     cloud.generate says nothing started (a CLOUD_NOT_STARTED code).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CommandContext, Engine } from "../engine/engine";
import { assetFolder } from "../engine/assets";
import { gargonaHome } from "../shared/paths";
import { CloudBrainClient, CLIENT_TEXTS, type ClientOutcome, type ClientTask, type CloudClientOptions, type ConversationMemory, type LocalEditor, type RememberedConversation, type SpendQuestion } from "./cloud-vendor/app-client.js";
import { generateKind, type CloudQuote } from "./cloud-vendor/cloud-head.js";
import { CLOUD_HEAD_TOOLSET } from "./cloud-vendor/policy.js";
import { pickLang } from "./cloud-vendor/region.js";
import { cloudHandleOf, type CloudEndpoint } from "./cloud";
import { CLOUD_BRAIN_CLIENT, cloudConfirmFor, trustedContext } from "./cloud-confirm";
import { bridgeEntry } from "./install";

type ToolResult = { content: unknown[]; isError?: boolean };

// ------------------------------------------------------------------------------------------------
// Conversations per project and kind

/** How long the gateway keeps a conversation (contract.ts): older ids are not worth sending. */
const CONVERSATION_DAYS = 7;
const MAX_CONVERSATIONS = 300;

/**
 * Conversation ids per project and kind in one JSON file of the app's home (ids are no secret: the
 * gateway answers them only with the creator's licence). Written whole (temp file, then rename).
 */
export class FileConversations implements ConversationMemory {
  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  private read(): Record<string, RememberedConversation & { at: number }> {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const rows = j && typeof j === "object" && j.rows && typeof j.rows === "object" ? j.rows : {};
      const out: Record<string, RememberedConversation & { at: number }> = {};
      const oldest = this.now() - CONVERSATION_DAYS * 86_400_000;
      for (const [k, v] of Object.entries(rows as Record<string, any>)) {
        if (v && typeof v.id === "string" && v.id && typeof v.at === "number" && v.at >= oldest) out[k] = { id: v.id, urls: Array.isArray(v.urls) ? v.urls.filter((u: unknown) => typeof u === "string").slice(0, 100) : [], at: v.at };
      }
      return out;
    } catch {
      return {};
    }
  }

  private write(rows: Record<string, RememberedConversation & { at: number }>) {
    const keep = Object.entries(rows)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_CONVERSATIONS);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, rows: Object.fromEntries(keep) }));
    fs.renameSync(tmp, this.file);
  }

  get(key: string): RememberedConversation | null {
    const c = this.read()[key];
    return c ? { id: c.id, urls: [...c.urls] } : null;
  }

  set(key: string, c: RememberedConversation): void {
    const rows = this.read();
    rows[key] = { id: c.id, urls: [...c.urls], at: this.now() };
    this.write(rows);
  }

  delete(key: string): void {
    const rows = this.read();
    if (!(key in rows)) return;
    delete rows[key];
    this.write(rows);
  }
}

// ------------------------------------------------------------------------------------------------
// The local editor

export interface BridgeEditorOptions {
  /** The app's root (its dist/main/mcp/server.js is the bridge). */
  appRoot: string;
  /** GARGONA_HOME of THIS editor: the bridge finds the control server through its bridge.json. */
  home: string;
  /** Tool groups the bridge registers at once (the cloud brain lists tools before any call). */
  groups?: { cloud?: boolean; fast?: boolean };
  clientName?: string;
  /** A call's longest wait (the bridge answers long work with a job id for job_result after ~45 s). */
  callTimeoutMs?: number;
  log?: (m: string) => void;
}

/**
 * This app's MCP bridge as a LocalEditor: a child process speaking MCP over stdio, started on first use
 * and again after it ends. Its environment is the MCP SDK's short safe list plus the bridge's own
 * variables: no key of the app's environment (FAL_KEY and the like) reaches it.
 */
export function bridgeEditor(o: BridgeEditorOptions): LocalEditor & { close(): Promise<void> } {
  let conn: Promise<Client> | null = null;
  const clientName = o.clientName || CLOUD_BRAIN_CLIENT;
  const connect = (): Promise<Client> => {
    if (conn) return conn;
    const entry = bridgeEntry(o.appRoot, clientName, { home: o.home });
    const env: Record<string, string> = {
      ...getDefaultEnvironment(),
      ...entry.env,
      GARGONA_HOME: o.home,
      GARGONA_CLIENT_NAME: clientName,
      GARGONA_CLOUD_TOOLS: o.groups?.cloud ? "1" : "0",
      GARGONA_FAST_TOOLS: o.groups?.fast ? "1" : "0",
      ...(process.env.GARGONA_OFFSCREEN ? { GARGONA_OFFSCREEN: process.env.GARGONA_OFFSCREEN } : {}),
    };
    const transport = new StdioClientTransport({ command: entry.command, args: entry.args, env, stderr: "pipe" });
    transport.stderr?.on("data", (d: Buffer) => o.log?.(`bridge: ${String(d).trim().slice(0, 300)}`));
    const client = new Client({ name: "gargona-cloud-brain", version: "1.0.0" });
    const p = client.connect(transport).then(() => client);
    client.onclose = () => {
      if (conn === p) conn = null;
    };
    conn = p;
    p.catch(() => {
      if (conn === p) conn = null;
    });
    return p;
  };
  return {
    async listTools(cursor) {
      const c = await connect();
      const r = await c.listTools(cursor ? { cursor } : undefined);
      return { tools: (r.tools || []) as Array<{ name: string; description?: string; inputSchema?: unknown }>, ...(r.nextCursor ? { nextCursor: r.nextCursor } : {}) };
    },
    async callTool(name, args, opts) {
      const c = await connect();
      const r = await c.callTool({ name, arguments: args }, undefined, { signal: opts.signal, timeout: o.callTimeoutMs ?? 11 * 60_000, resetTimeoutOnProgress: true, onprogress: () => undefined });
      return { content: Array.isArray(r.content) ? (r.content as unknown[]) : [], ...(r.isError ? { isError: true } : {}) };
    },
    async close() {
      const p = conn;
      conn = null;
      if (p) await p.then((c) => c.close()).catch(() => undefined);
    },
  };
}

const CLOUD_METHODS: Readonly<Record<string, string>> = { cloud_models: "cloud.models", cloud_balance: "cloud.balance", cloud_job: "cloud.job", cloud_cancel: "cloud.cancel" };

const asText = (r: unknown): ToolResult => ({ content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r ?? null, null, 2) }] });
// As the bridge writes a handler's error (src/mcp/server.ts fail): generationNotStarted reads the code after "Error: ".
const asError = (e: unknown): ToolResult => ({ content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

/**
 * The cloud brain's editor: the Cloud head's tools on the engine in process (as src/mcp/cloud-tools.ts
 * maps them; a generation's kind is the tool's, never an argument's), everything else through `base`.
 * A generation's ceiling is `opts.maxCredits`: the price the client committed for THIS call against its
 * task's allowance (app-client.ts), never a per-model value another task's quote could raise; none: 0.
 */
export function cloudBrainEditor(engine: Engine, base: LocalEditor): LocalEditor {
  return {
    listTools: (cursor) => base.listTools(cursor),
    async callTool(name, args, opts) {
      if (!CLOUD_HEAD_TOOLSET.includes(name)) return base.callTool(name, args, opts);
      const kind = generateKind(name);
      const method = kind ? "cloud.generate" : CLOUD_METHODS[name];
      if (!method) return asError(new Error(`unknown Cloud head tool ${name}`));
      const ceiling = typeof opts?.maxCredits === "number" && Number.isFinite(opts.maxCredits) && opts.maxCredits >= 0 ? opts.maxCredits : 0;
      const ctx: CommandContext = kind ? trustedContext(ceiling) : { source: "claude", client: CLOUD_BRAIN_CLIENT };
      try {
        return asText(await engine.dispatch(method, kind ? { ...args, kind } : args, ctx));
      } catch (e) {
        return asError(e);
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------
// The cloud brain

export interface CloudBrainDeps {
  engine: Engine;
  /**
   * The gateway that runs the brain and the licence token for it. Pass Gargona's gateway (product.ts
   * gatewayUrl with the licence JWT): the owner's local generator has no brain. null: signed out.
   */
  endpoint: () => Promise<CloudEndpoint | null>;
  /** After a 401: a fresh licence token (endpoint() returns it afterwards). */
  refreshToken?: () => Promise<unknown>;
  /** The creator's interface language (ru, uz, en). */
  lang?: string | (() => string | undefined);
  /** The tools' editor (default: this app's MCP bridge, bridgeEditor with appRoot and home). */
  editor?: LocalEditor;
  appRoot?: string;
  /** This editor's GARGONA_HOME (default gargonaHome()): the bridge's bridge.json and the conversations file. */
  home?: string;
  /** Where conversation ids are kept (default <home>/cloud-brain/conversations.json; null: in memory). */
  conversationsFile?: string | null;
  /** The creator's yes above a task's allowance (default: the cloud.confirm question, 120 s). */
  approveSpend?: (q: SpendQuestion) => Promise<boolean>;
  /** Tests: the client's fetch, pauses and stream timeouts. */
  client?: Partial<Pick<CloudClientOptions, "fetch" | "sleep" | "idleTimeoutMs" | "recoverPolls" | "recoverDelayMs" | "newKey">>;
  log?: (m: string) => void;
}

/** A task as the desktop gives it: the project and its folders default to the open project's. */
export interface CloudBrainTask extends Omit<ClientTask, "project"> {
  project?: string;
}

/** A one-shot task (a Спира's Claude step, brain.ts spiraTask): no tools, no remembered conversation. */
export interface CloudOneShotTask {
  prompt: string;
  /** Credits the person approved for this step: Cloud head generations up to this (0: none). */
  cloudCredits: number;
  lang?: string;
  signal?: AbortSignal;
}

/** The editor of a one-shot task: no tools at all (the brain sees an empty list; a call is refused). */
export const NO_TOOLS_EDITOR: LocalEditor = {
  async listTools() {
    return { tools: [] };
  },
  async callTool(name) {
    return { content: [{ type: "text", text: `Error: ${String(name).slice(0, 80)} is not available: this step of a Спира has no tools.` }], isError: true };
  },
};

/** Remembers nothing: a one-shot task never continues, and never pushes out, the creator's conversations. */
const NO_MEMORY: ConversationMemory = { get: () => null, set: () => undefined, delete: () => undefined };

export interface CloudBrain {
  run(task: CloudBrainTask): Promise<ClientOutcome>;
  /**
   * A Спира's Claude step: one routine task without tools, folders or a remembered conversation, whose
   * generation allowance is what the person approved for the step (a Claude step's 0: no generation; above
   * it the answer is a no, never a question).
   */
  oneShot(task: CloudOneShotTask): Promise<ClientOutcome>;
  /** Forget a project's conversation of one kind (default: the open project, creative). */
  forget(project?: string, kind?: "creative" | "routine"): Promise<void>;
  /** Stop the bridge child (app quit). */
  dispose(): Promise<void>;
}

/** The open project's key for its conversations: its file, or its id while it is unsaved. */
export function projectKey(engine: Engine): string {
  const p = engine.project;
  return p.path ? path.resolve(p.path) : `project:${p.id}`;
}

/** The open project's folders: its file's folder to read, its assets folder to read and write. */
export function projectScope(engine: Engine): { roots: string[]; writeRoots: string[] } {
  const p = engine.project;
  const assets = assetFolder(p, engine.cacheDir);
  return { roots: p.path ? [path.dirname(path.resolve(p.path)), assets] : [assets], writeRoots: [assets] };
}

/** What the window shows after a task: the error's text, or the restart notice; offerLocal: offer the brain on the creator's computer. */
export function outcomeNotice(out: ClientOutcome, lang?: string): { text: string; offerLocal: boolean } | null {
  if (!out.ok) return { text: out.error.text, offerLocal: out.error.offerLocal };
  return out.restarted ? { text: CLIENT_TEXTS.restarted[pickLang(lang)], offerLocal: false } : null;
}

export function createCloudBrain(deps: CloudBrainDeps): CloudBrain {
  const { engine } = deps;
  const lang = () => (typeof deps.lang === "function" ? deps.lang() : deps.lang);
  const home = deps.home || gargonaHome();
  const conversations: ConversationMemory | undefined = deps.conversationsFile === null ? undefined : new FileConversations(deps.conversationsFile || path.join(home, "cloud-brain", "conversations.json"));
  const confirm = cloudConfirmFor(engine, { lang });
  let ownBridge: (LocalEditor & { close(): Promise<void> }) | null = null;
  const base = (): LocalEditor => {
    if (deps.editor) return deps.editor;
    if (!ownBridge) {
      if (!deps.appRoot) throw new Error("createCloudBrain: appRoot is needed for the bridge (or pass an editor)");
      const has = engine.listCommands();
      ownBridge = bridgeEditor({ appRoot: deps.appRoot, home, groups: { cloud: has.includes("cloud.generate"), fast: has.includes("fast.start") }, log: deps.log });
    }
    return ownBridge;
  };
  // The client's quote (its money rule counts it); the generation that follows gets the committed price
  // per call (opts.maxCredits), so concurrent tasks never share a ceiling.
  const quote = async (model: string): Promise<CloudQuote | null> => {
    const h = cloudHandleOf(engine);
    if (!h || !model) return null;
    const r = await h.api("GET", `/v1/models/${encodeURIComponent(model)}`);
    const q = r.status === 200 ? r.body : null;
    if (!q || typeof q !== "object" || typeof q.credits !== "number" || !Number.isFinite(q.credits)) return null;
    return q as CloudQuote;
  };
  const editor: LocalEditor = {
    listTools: (cursor) => base().listTools(cursor),
    callTool: (name, args, opts) => cloudBrainEditor(engine, base()).callTool(name, args, opts),
  };
  const approveSpend =
    deps.approveSpend ??
    (async (q: SpendQuestion) => (await confirm.ask({ client: CLOUD_BRAIN_CLIENT, kind: generateKind(q.tool) || "", model: q.model, credits: q.credits, priceLine: q.price, text: q.text, left: q.left })) === "yes");

  let token = "";
  let client: { url: string; c: CloudBrainClient } | null = null;
  const clientFor = (url: string) => {
    if (client?.url !== url)
      client = {
        url,
        c: new CloudBrainClient({ baseUrl: url, token: () => token, editor, conversations, quote, approveSpend, lang: lang(), ...(deps.client || {}) }),
      };
    return client.c;
  };
  let single: { url: string; c: CloudBrainClient } | null = null;
  const oneShotClientFor = (url: string) => {
    if (single?.url !== url)
      single = {
        url,
        c: new CloudBrainClient({ baseUrl: url, token: () => token, editor: NO_TOOLS_EDITOR, conversations: NO_MEMORY, quote, approveSpend: async () => false, lang: lang(), ...(deps.client || {}) }),
      };
    return single.c;
  };
  const signedOut = (l: string | undefined): ClientOutcome => ({
    ok: false,
    restarted: false,
    error: { code: "auth", status: 0, gatewayCode: "cloud_unavailable", text: CLIENT_TEXTS.auth[pickLang(l)], offerLocal: true },
  });

  return {
    async run(task) {
      const l = task.lang ?? lang();
      let ep = await deps.endpoint();
      if (!ep) return signedOut(l);
      token = ep.token;
      const scope = projectScope(engine);
      const full: ClientTask = { ...task, project: task.project || projectKey(engine), roots: task.roots ?? scope.roots, writeRoots: task.writeRoots ?? scope.writeRoots, lang: l };
      let out = await clientFor(ep.url).run(full);
      // A revoked or expired licence token: one refresh, the task once more (a 401 comes before it starts).
      if (!out.ok && out.error.code === "auth" && out.error.status === 401 && deps.refreshToken && !task.signal?.aborted) {
        await deps.refreshToken().catch(() => undefined);
        ep = await deps.endpoint();
        if (!ep) return signedOut(l);
        token = ep.token;
        out = await clientFor(ep.url).run(full);
      }
      return out;
    },
    async oneShot(t) {
      const l = t.lang ?? lang();
      let ep = await deps.endpoint();
      if (!ep) return signedOut(l);
      token = ep.token;
      const credits = Math.max(0, Math.min(10_000, Math.floor(Number(t.cloudCredits) || 0)));
      const task: ClientTask = { project: `spira:${crypto.randomUUID()}`, prompt: t.prompt, kind: "routine", interactive: false, maxTasks: 1, lang: l, roots: [], writeRoots: [], cloudCredits: credits, newConversation: true, ...(t.signal ? { signal: t.signal } : {}) };
      let out = await oneShotClientFor(ep.url).run(task);
      if (!out.ok && out.error.code === "auth" && out.error.status === 401 && deps.refreshToken && !t.signal?.aborted) {
        await deps.refreshToken().catch(() => undefined);
        ep = await deps.endpoint();
        if (!ep) return signedOut(l);
        token = ep.token;
        out = await oneShotClientFor(ep.url).run(task);
      }
      return out;
    },
    async forget(project, kind = "creative") {
      const ep = await deps.endpoint();
      if (!ep) return;
      token = ep.token;
      await clientFor(ep.url).forget(project || projectKey(engine), kind);
    },
    async dispose() {
      const b = ownBridge;
      ownBridge = null;
      if (b) await b.close();
    },
  };
}
