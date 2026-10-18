// Cloud task endpoint contract, version 1 (sprint 2, streams 5 and 6; E6.2 cloud head, E7.4 route).
//
// Stream 6 implements the HTTP side in gateway/; this module is the brain side and the source of truth
// for the wire format: request validation, the event stream, the result and the error codes. The
// gateway keeps auth, the ledger, geo headers and the transport; CloudTaskService (service.ts) does
// the rest. One task = one HTTP request that streams until the result.
//
//   POST /v1/brain/tasks                         body CloudTaskRequest (≤ 256 KB), Idempotency-Key required
//        → 200 text/event-stream: `task`, `route`, then text / progress / tool / usage / retry / relay
//          events, and exactly one `result` as the last event. A refused route (region) and the
//          spend limit are results, not HTTP errors: the app shows their text in the chat.
//        → 4xx JSON { error: CloudTaskErrorCode, message, field? } before the stream starts.
//   POST /v1/brain/tasks/:taskId/relay           body RelayReply (≤ 16 MB: tool results carry frames)
//        → 204; 404 unknown_task / unknown_call (finished, timed out or not this user's).
//   POST /v1/brain/tasks/:taskId/cancel          → 204 (the task ends with status "stopped"); 404 unknown_task
//   DELETE /v1/brain/conversations/:id           → 204 (forget a conversation now; it expires after 7 days anyway)
//
// Tool calls go to the creator's editor over the same stream: a `relay` event asks the app to run an
// MCP method on its local Gargona MCP server ("tools/list", "tools/call") and the app answers with
// POST .../relay { callId, result | error }. The gateway never reaches into the creator's PC.
//
// Taken from the request, never from the client: the task id, the user (licence principal), the
// region (declared country of the account, IP country and region from the geo headers, the KYB mark),
// the brain config and the conversation history. The history lives on the gateway
// (ConversationStore) so a client cannot write assistant turns into a conversation on our account.
// A conversation keeps the `kind` of its first task (a task of the other kind answers invalid_request,
// field "kind": start a new conversation). A new conversation in which the brain answered nothing
// (region, the spend-limit pause, an error before the first response) is not stored: continuing its
// id answers conversation_not_found, handled like an expired one (start a new conversation).
//
// No dollar amounts go to the client (they are our costs): progress is `budgetUsed`, a share of the
// task's budget, and `units`. Dollars stay in the usage log and the spend monitor.
import { MAX_TASKS_CAP, type Route } from "./config.js";
import type { BrainEvent, TaskResult, TaskStatus, ToolEventStatus } from "./harness.js";
import { normUrl, rootProblem, writeRootProblem } from "./policy.js";
import { pickLang, type Lang, type RouteReason } from "./region.js";
import type { FailedAttempt } from "./usage-log.js";

export const CLOUD_TASK_CONTRACT = 1;

export const CLOUD_TASK_ROUTES = {
  create: "POST /v1/brain/tasks",
  relay: "POST /v1/brain/tasks/:taskId/relay",
  cancel: "POST /v1/brain/tasks/:taskId/cancel",
  forget: "DELETE /v1/brain/conversations/:conversationId",
} as const;

export const CLOUD_TASK_LIMITS = {
  /** Body of POST /v1/brain/tasks (the gateway's default 64 KB is too small for 20K Cyrillic characters plus the context). */
  maxRequestBytes: 256 * 1024,
  /** Body of POST .../relay: up to 12 frames as base64. */
  maxRelayReplyBytes: 16 * 1024 * 1024,
  maxPromptChars: 20_000,
  /** The editor's context, serialized; a longer one is dropped with a warning (the task still runs). */
  maxEditorContextChars: 32_768,
  maxRoots: 64,
  maxRootChars: 1024,
  maxUrls: 64,
  maxUrlChars: 2048,
  /** Credits one task may allow for Cloud head generations ($100 at a subscription's credit price). */
  maxCloudCredits: 10_000,
  /** The gateway writes an SSE comment at least this often, so proxies keep a quiet stream open. */
  heartbeatMs: 15_000,
  /** A conversation is forgotten this long after its last task. */
  conversationTtlMs: 7 * 24 * 3600 * 1000,
} as const;

/** What the app sends. Every other field is ignored; the ones in NOT_FROM_CLIENT are refused. */
export interface CloudTaskRequest {
  v?: 1;
  /** Continue a conversation this user started (from an earlier `task` event); absent = a new conversation. */
  conversationId?: string;
  /** The creator's own words: their web addresses may be opened. */
  prompt: string;
  /** The editor's context (project, playhead, selection, open tab), as the desktop sends it; keys starting with "_" are dropped. */
  editorContext?: Record<string, unknown> | string | null;
  /** creative (default) or routine; fixed for a conversation by its first task. */
  kind?: Route;
  /** «Up to N tasks» the creator allowed in advance: an integer 1..MAX_TASKS_CAP. */
  maxTasks?: number;
  interactive?: boolean;
  lang?: Lang;
  /**
   * Folders of the open project: `roots` readable (project folder, .assets, media, references),
   * `writeRoots` writable (project folder unless it is a shared profile folder, .assets); the
   * workspace is added by project_workspace. `urls`: addresses the creator gave outside the prompt.
   */
  scope?: { roots?: string[]; writeRoots?: string[]; urls?: string[] };
  /**
   * Credits the creator allowed the brain to spend on Cloud head generations in this task (E6.2): an
   * integer 0..maxCloudCredits, absent = 0 (the brain may read models and prices, not generate).
   *
   * The money rule (decision proposed by stream 5 in sprint 3 for note 13; it changes the desktop's
   * «ask before every generation», src/main/brain.ts, for the cloud brain only):
   *   - within this explicit allowance for this one task, a generation runs without a question each
   *     time (the allowance is the creator's yes in advance);
   *   - above it, only after the creator's yes for that generation (app-client.ts approveSpend, with
   *     the price «оптом $X · у нас N кр.»); no yes, no generation;
   *   - the default is 0: no allowance, no generation;
   *   - the desktop sets cloudCredits only from the creator's explicit action for this task (a field
   *     or a button in the task's own composer), never from a saved setting, a default or an earlier task;
   *   - every generation that runs is shown to the creator with its price (the client's `spend` event
   *     with priceLine), so no credits are spent silently.
   * The gateway's brain tells the model the allowance (harness.ts cloudAllowanceLine) and refuses a
   * generation without one; the app keeps the running total at real prices and asks above it.
   */
  cloudCredits?: number;
}

/** Fields a client may not set: they come from the gateway (identity, region, history) or its plan. */
export const NOT_FROM_CLIENT: readonly string[] = ["history", "messages", "config", "model", "region", "id", "taskId", "userId", "system", "tools", "budgetUsd"];

export interface ParsedCloudTask {
  conversationId: string | null;
  prompt: string;
  /** Serialized for the <editor_context> block. */
  editorContext?: string;
  kind: Route;
  maxTasks?: number;
  interactive: boolean;
  lang: Lang;
  scope: { roots: string[]; writeRoots: string[]; urls: string[] };
  /** Credits allowed for Cloud head generations in this task (0: none). */
  cloudCredits: number;
  /** Things dropped on the way (a root that is a whole profile, an oversized context): shown to the developer, not fatal. */
  warnings: string[];
}

export type CloudTaskErrorCode =
  | "invalid_request"
  | "field_not_allowed"
  | "unsupported_version"
  | "conversation_not_found"
  | "conversation_busy"
  | "unknown_task"
  | "unknown_call";

/** HTTP status of each error code (the gateway's own 401, 413, 428 and 429 stay as they are). */
export const ERROR_STATUS: Readonly<Record<CloudTaskErrorCode, 400 | 404 | 409>> = {
  invalid_request: 400,
  field_not_allowed: 400,
  unsupported_version: 400,
  conversation_not_found: 404,
  conversation_busy: 409,
  unknown_task: 404,
  unknown_call: 404,
};

export class CloudTaskError extends Error {
  readonly code: CloudTaskErrorCode;
  readonly field?: string;
  constructor(code: CloudTaskErrorCode, message: string, field?: string) {
    super(message);
    this.code = code;
    this.field = field;
  }
  get status(): 400 | 404 | 409 {
    return ERROR_STATUS[this.code];
  }
  toJSON(): { error: CloudTaskErrorCode; message: string; field?: string } {
    return { error: this.code, message: this.message, ...(this.field ? { field: this.field } : {}) };
  }
}

const CONVERSATION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Validate a request body. Throws CloudTaskError; never trusts a field it does not know. */
export function parseCloudTaskRequest(body: unknown): ParsedCloudTask {
  const bad = (message: string, field?: string): never => {
    throw new CloudTaskError("invalid_request", message, field);
  };
  if (!isObj(body)) bad("a JSON object body is expected");
  const b = body as Record<string, unknown>;
  if (b.v !== undefined && b.v !== CLOUD_TASK_CONTRACT) throw new CloudTaskError("unsupported_version", `contract version ${String(b.v)} is not supported (this gateway speaks ${CLOUD_TASK_CONTRACT})`, "v");
  for (const f of NOT_FROM_CLIENT) if (f in b) throw new CloudTaskError("field_not_allowed", `${f} is set by the gateway, not by the client`, f);
  const warnings: string[] = [];

  if (typeof b.prompt !== "string") bad("prompt must be a string", "prompt");
  const prompt = (b.prompt as string).trim();
  if (!prompt) bad("prompt is empty", "prompt");
  if (prompt.length > CLOUD_TASK_LIMITS.maxPromptChars) bad(`prompt is longer than ${CLOUD_TASK_LIMITS.maxPromptChars} characters`, "prompt");

  let conversationId: string | null = null;
  if (b.conversationId !== undefined && b.conversationId !== null) {
    if (typeof b.conversationId !== "string" || !CONVERSATION_ID.test(b.conversationId)) bad("conversationId must be the id from an earlier task event", "conversationId");
    conversationId = b.conversationId as string;
  }

  let editorContext: string | undefined;
  if (b.editorContext !== undefined && b.editorContext !== null) {
    let ctx: string;
    if (typeof b.editorContext === "string") ctx = b.editorContext;
    else if (isObj(b.editorContext)) {
      // Same rule as the desktop (src/main/brain.ts parseEnvelope): private "_" keys are for the editor, never for the model.
      const visible = Object.fromEntries(Object.entries(b.editorContext).filter(([k]) => !k.startsWith("_")));
      ctx = Object.keys(visible).length ? JSON.stringify(visible) : "";
    } else ctx = bad("editorContext must be an object or a string", "editorContext");
    if (ctx.length > CLOUD_TASK_LIMITS.maxEditorContextChars) warnings.push(`editorContext: longer than ${CLOUD_TASK_LIMITS.maxEditorContextChars} characters, dropped`);
    else if (ctx.trim()) editorContext = ctx;
  }

  let kind: Route = "creative";
  if (b.kind !== undefined) {
    if (b.kind !== "creative" && b.kind !== "routine") bad('kind must be "creative" or "routine"', "kind");
    kind = b.kind as Route;
  }

  let maxTasks: number | undefined;
  if (b.maxTasks !== undefined) {
    if (typeof b.maxTasks !== "number" || !Number.isInteger(b.maxTasks) || b.maxTasks < 1 || b.maxTasks > MAX_TASKS_CAP) bad(`maxTasks must be an integer from 1 to ${MAX_TASKS_CAP}`, "maxTasks");
    maxTasks = b.maxTasks as number;
  }

  if (b.interactive !== undefined && typeof b.interactive !== "boolean") bad("interactive must be a boolean", "interactive");

  let cloudCredits = 0;
  if (b.cloudCredits !== undefined && b.cloudCredits !== null) {
    if (typeof b.cloudCredits !== "number" || !Number.isInteger(b.cloudCredits) || b.cloudCredits < 0 || b.cloudCredits > CLOUD_TASK_LIMITS.maxCloudCredits) {
      bad(`cloudCredits must be an integer from 0 to ${CLOUD_TASK_LIMITS.maxCloudCredits}`, "cloudCredits");
    }
    cloudCredits = b.cloudCredits as number;
  }

  const scope = { roots: [] as string[], writeRoots: [] as string[], urls: [] as string[] };
  if (b.scope !== undefined && b.scope !== null) {
    if (!isObj(b.scope)) bad("scope must be an object", "scope");
    const s = b.scope as Record<string, unknown>;
    const list = (key: "roots" | "writeRoots" | "urls", max: number): string[] => {
      const v = s[key];
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v)) return bad(`scope.${key} must be an array of strings`, `scope.${key}`);
      if (v.length > max) return bad(`scope.${key} has more than ${max} entries`, `scope.${key}`);
      return v.map((x, i) => (typeof x === "string" ? x : bad(`scope.${key}[${i}] must be a string`, `scope.${key}`)));
    };
    const folders = (key: "roots" | "writeRoots") => {
      const out: string[] = [];
      list(key, CLOUD_TASK_LIMITS.maxRoots).forEach((r, i) => {
        const problem = r.length > CLOUD_TASK_LIMITS.maxRootChars ? "too long" : key === "writeRoots" ? writeRootProblem(r) : rootProblem(r);
        if (problem) warnings.push(`scope.${key}[${i}]: ${problem}, dropped`);
        else if (!out.includes(r)) out.push(r);
      });
      return out;
    };
    scope.roots = folders("roots");
    scope.writeRoots = folders("writeRoots");
    list("urls", CLOUD_TASK_LIMITS.maxUrls).forEach((u, i) => {
      let ok = u.length <= CLOUD_TASK_LIMITS.maxUrlChars;
      try {
        ok &&= ["http:", "https:"].includes(new URL(u.trim()).protocol);
      } catch {
        ok = false;
      }
      if (!ok) warnings.push(`scope.urls[${i}]: not an http(s) address, dropped`);
      else if (!scope.urls.includes(normUrl(u))) scope.urls.push(normUrl(u));
    });
  }

  return {
    conversationId,
    prompt,
    ...(editorContext ? { editorContext } : {}),
    kind,
    ...(maxTasks !== undefined ? { maxTasks } : {}),
    interactive: b.interactive === true,
    lang: pickLang(typeof b.lang === "string" ? b.lang : undefined),
    scope,
    cloudCredits,
    warnings,
  };
}

// -----------------------------------------------------------------------------------------------
// The event stream

export type RelayMethod = "tools/list" | "tools/call" | "notifications/cancelled";

export interface WireRoute {
  ok: boolean;
  provider: "anthropic" | "alt";
  reason: RouteReason;
  basis: "declared" | "ip" | "kyb" | null;
}

export interface WireResult {
  v: typeof CLOUD_TASK_CONTRACT;
  taskId: string;
  conversationId: string;
  status: TaskStatus;
  /** The brain's answer, or the honest message (region, spend limit); for errors the localized error text. */
  text: string;
  /** For statuses other than done (and the region and spend-limit ones, whose text says it): a short localized note. */
  notice?: string;
  /** "anthropic", or the id of the brain that is not Anthropic's. */
  provider: string;
  route: WireRoute | null;
  /** Task units this run debits at most (Opus = 2 per task; «up to N tasks» multiplies). */
  units: number;
  /** Share of the task's budget spent, 0..1 (two decimals). */
  budgetUsed: number;
  requests: number;
  toolCalls: number;
  refusal?: { category: string | null };
  /** "new_conversation": this conversation cannot go on (too long); start a new one. */
  hint?: "new_conversation";
  /** api | tools | internal, when status is "error" (details stay in the gateway log). */
  errorCode?: "api" | "tools" | "internal";
  warnings?: string[];
}

export type WireEvent =
  | { type: "task"; v: typeof CLOUD_TASK_CONTRACT; taskId: string; conversationId: string; warnings?: string[] }
  | ({ type: "route" } & WireRoute)
  | { type: "text"; delta: string }
  | { type: "progress"; delta: string }
  | { type: "tool"; id: string; name: string; status: ToolEventStatus; note?: string }
  | { type: "usage"; budgetUsed: number }
  /** Drop what streamed since the last `usage` event when discardText is true: the request is sent again and will stream anew. */
  | { type: "retry"; attempt: number; reason: FailedAttempt | "http"; discardText: boolean }
  | { type: "relay"; callId: string; method: RelayMethod; params: Record<string, unknown> }
  | ({ type: "result" } & WireResult);

/** Share of the budget in hundredths; any spend shows as at least 0.01 (a task that cost something never reads as free). */
const share = (spent: number, budget: number) => (budget > 0 && spent > 0 ? Math.min(1, Math.max(0.01, Math.round((spent / budget) * 100) / 100)) : 0);

export function wireRoute(d: { ok: boolean; provider: "anthropic" | "alt"; reason: RouteReason; basis?: "declared" | "ip" | "kyb" | null }): WireRoute {
  return { ok: d.ok, provider: d.provider, reason: d.reason, basis: d.basis ?? null };
}

/** A harness event as the app sees it, or null for events that stay on the gateway. */
export function toWireEvent(e: BrainEvent): WireEvent | null {
  switch (e.kind) {
    case "route":
      return { type: "route", ...wireRoute(e.decision) };
    case "text":
      return { type: "text", delta: e.delta };
    case "progress":
      return { type: "progress", delta: e.delta };
    case "tool":
      return { type: "tool", id: e.id, name: e.name, status: e.status, ...(e.note ? { note: e.note } : {}) };
    case "usage":
      return { type: "usage", budgetUsed: share(e.record.taskCostUsd, e.record.budgetUsd) };
    case "retry":
      return { type: "retry", attempt: e.attempt, reason: e.reason, discardText: e.discardText };
    default:
      return null;
  }
}

/** One Server-Sent Events frame: `event:` is the type, `data:` the rest as one JSON line. */
export function sseFrame(e: WireEvent): string {
  const { type, ...data } = e;
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Notes for statuses the creator should understand (the region and spend-limit texts come from the harness). */
export const NOTICE_TEXTS: Readonly<Record<"budget" | "max_steps" | "max_tokens" | "context_full" | "refused" | "stopped" | "error", Record<Lang, string>>> = {
  budget: {
    ru: "Бюджет задачи исчерпан. Чтобы продолжить, разрешите ещё одну задачу.",
    uz: "Vazifa byudjeti tugadi. Davom ettirish uchun yana bitta vazifaga ruxsat bering.",
    en: "This task's budget is used up. Allow one more task to continue.",
  },
  max_steps: {
    ru: "Задача сделала слишком много шагов и остановлена. Продолжите её новым сообщением.",
    uz: "Vazifa juda koʻp qadam qildi va toʻxtatildi. Uni yangi xabar bilan davom ettiring.",
    en: "The task took too many steps and was stopped. Continue it with a new message.",
  },
  max_tokens: {
    ru: "Ответ получился слишком длинным и оборвался. Попросите продолжить или сузьте задачу.",
    uz: "Javob juda uzun boʻlib, uzilib qoldi. Davom ettirishni soʻrang yoki vazifani toraytiring.",
    en: "The answer grew too long and was cut off. Ask to continue or narrow the task.",
  },
  context_full: {
    ru: "Разговор стал слишком длинным. Начните новый разговор: изменения в проекте останутся.",
    uz: "Suhbat juda uzun boʻlib ketdi. Yangi suhbat boshlang: loyihadagi oʻzgarishlar saqlanib qoladi.",
    en: "The conversation has grown too long. Start a new one: the changes in your project stay.",
  },
  refused: {
    ru: "Облачный мозг отказался выполнять эту просьбу.",
    uz: "Bulutli miya bu soʻrovni bajarishdan bosh tortdi.",
    en: "The cloud brain declined this request.",
  },
  stopped: {
    ru: "Задача остановлена.",
    uz: "Vazifa toʻxtatildi.",
    en: "The task was stopped.",
  },
  error: {
    ru: "Облачный мозг Gargona не смог закончить задачу из-за технической ошибки. Повторите её чуть позже.",
    uz: "Gargona bulutli miyasi texnik xato tufayli vazifani yakunlay olmadi. Birozdan keyin qayta urinib koʻring.",
    en: "Gargona's cloud brain could not finish the task because of a technical error. Please try again a bit later.",
  },
};

function errorCodeOf(error: string | undefined): WireResult["errorCode"] {
  if (!error) return "internal";
  if (error.startsWith("API ")) return "api";
  if (error.startsWith("Gargona's tools are unavailable")) return "tools";
  return "internal";
}

/** The `result` event for a finished task. `historyBefore`: the conversation had turns before this task. */
export function wireResult(r: TaskResult, o: { conversationId: string; lang?: string; historyBefore?: boolean; warnings?: string[] }): WireResult {
  const lang = pickLang(o.lang);
  // A conversation whose history alone no longer fits a task's budget (or the context window) cannot go on.
  const full = r.status === "context_full" || (r.status === "budget" && r.requests === 0 && !!o.historyBefore);
  const noticeKey = full ? "context_full" : r.status in NOTICE_TEXTS ? (r.status as keyof typeof NOTICE_TEXTS) : null;
  return {
    v: CLOUD_TASK_CONTRACT,
    taskId: r.taskId,
    conversationId: o.conversationId,
    status: r.status,
    text: r.status === "error" ? NOTICE_TEXTS.error[lang] : r.text,
    ...(noticeKey && r.status !== "error" ? { notice: NOTICE_TEXTS[noticeKey][lang] } : {}),
    provider: r.provider,
    route: r.route ? wireRoute(r.route) : null,
    units: r.units,
    budgetUsed: share(r.costUsd, r.budgetUsd),
    requests: r.requests,
    toolCalls: r.toolCalls,
    ...(r.refusal ? { refusal: { category: r.refusal.category } } : {}),
    ...(full ? { hint: "new_conversation" as const } : {}),
    ...(r.status === "error" ? { errorCode: errorCodeOf(r.error) } : {}),
    ...(o.warnings?.length ? { warnings: o.warnings } : {}),
  };
}
