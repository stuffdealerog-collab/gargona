// The app side of the cloud task endpoint, contract v1 (contract.ts): what Gargona's desktop app runs to
// give a task to the cloud brain and to serve the brain's tool calls from the creator's own editor.
//
// Reference implementation for the desktop (src/main/cloud-brain.ts, stream 1 / stream 5): it imports
// nothing from Node or Electron (fetch, web streams, AbortController and crypto.randomUUID only), and
// at run time it loads exactly the modules of APP_CLIENT_MODULES below (policy.ts, cloud-head.ts,
// contract.ts, region.ts for pickLang, and through contract.ts config.ts and models.ts, plain data):
// none imports Node, Electron or the Anthropic SDK (test/app-client.test.ts walks the imports), so the
// desktop can take these files as they are. Everything that comes over the stream is the gateway
// talking: data, checked again here, never a command the app runs unchecked.
//
// Hardening (sprint 3; carry-overs of the sprint 2 review):
//   - conversation_not_found (expired after 7 days, forgotten, or a new conversation the gateway did
//     not keep because the brain answered nothing): the task goes again once, as a new conversation,
//     with a new Idempotency-Key; the outcome and a `restarted` event say so;
//   - a routine task runs in a conversation of its own: the app keeps one conversation per project
//     and kind and never sends a creative conversation's id with a routine task (or the other way);
//   - folders: never a root on an administrative share ("\\host\C$\...") or OneDrive's own folder
//     (appRootProblem), on top of the gateway's rootProblem / writeRootProblem;
//   - every relayed tools/call is checked again here with the same policy (decideCloudTool) against
//     the scope this app sent, before the local editor runs it; tools/list offers only the task's
//     toolset; a Cloud head generation is also held to the credits the creator allowed, at its real
//     price and kind (GET /v1/models/:id), and a call above the allowance needs the creator's yes
//     (the money rule: CloudTaskRequest.cloudCredits in contract.ts);
//   - 429 brain_spend_limit: `period: "user_month"` is the creator's own monthly allowance of the
//     cloud brain (beta: $5), told apart from our account's limit; both offer the brain on the
//     creator's computer, neither is retried automatically.
// A stream that breaks before its `result` is recovered from the gateway's journal (GET
// /v1/brain/tasks/:id); the gateway stops a task whose stream is gone, so the journal answers soon.
import { type CloudQuote, cloudText, generateKind, generationNotStarted, priceLine } from "./cloud-head.js";
import { CLOUD_TASK_CONTRACT, CLOUD_TASK_LIMITS, CLOUD_TASK_ROUTES, type WireEvent, type WireResult } from "./contract.js";
import { appRootProblem, CREATIVE_TOOLSET, decideCloudTool, firstAbsolutePath, NEVER_TOOL, normUrl, ROUTINE_TOOLSET, urlsIn, type ToolScope } from "./policy.js";
import { pickLang, type Lang } from "./region.js";

/** Every module of this package the client loads at run time (with itself): what the desktop takes along. */
export const APP_CLIENT_MODULES: readonly string[] = ["app-client.ts", "cloud-head.ts", "config.ts", "contract.ts", "models.ts", "policy.ts", "region.ts"];

/** The pause before asking again when another request with the same key is starting the task right now. */
const TASK_RUNNING_RETRY_MS = 2000;

// -----------------------------------------------------------------------------------------------
// What the app plugs in

/** The creator's local Gargona MCP server (the same tools the creator's own Claude uses). */
export interface LocalEditor {
  listTools(cursor?: string): Promise<{ tools: Array<{ name: string; description?: string; inputSchema?: unknown }>; nextCursor?: string }>;
  /**
   * `maxCredits` (a Cloud head generation only): the price this one call committed against the task's
   * allowance, the most it may cost. Per call, never per model: another task's quote cannot raise it.
   */
  callTool(name: string, args: Record<string, unknown>, opts: { signal: AbortSignal; maxCredits?: number }): Promise<{ content: unknown[]; isError?: boolean }>;
}

/** A conversation the app continues: its id on the gateway and the web addresses the creator gave in it. */
export interface RememberedConversation {
  id: string;
  urls: string[];
}

/** Where the app keeps conversation ids, per project and kind (the desktop: the project's settings). */
export interface ConversationMemory {
  get(key: string): RememberedConversation | null | Promise<RememberedConversation | null>;
  set(key: string, c: RememberedConversation): void | Promise<void>;
  delete(key: string): void | Promise<void>;
}

export class MemoryConversations implements ConversationMemory {
  readonly rows = new Map<string, RememberedConversation>();
  get(key: string): RememberedConversation | null {
    const c = this.rows.get(key);
    return c ? { id: c.id, urls: [...c.urls] } : null;
  }
  set(key: string, c: RememberedConversation): void {
    this.rows.set(key, { id: c.id, urls: [...c.urls] });
  }
  delete(key: string): void {
    this.rows.delete(key);
  }
}

/** The key of a project's conversation of one kind: creative and routine never share one. */
export const conversationKey = (project: string, kind: "creative" | "routine") => `${kind}\u0000${project}`;

/** A Cloud head generation above what the creator allowed for the task: shown with its price for a yes or no. */
export interface SpendQuestion {
  tool: string;
  model: string;
  credits: number;
  /** Credits left of the task's allowance before this generation. */
  left: number;
  /** «оптом $X · у нас N кр. (≈ $Y)» in the creator's language. */
  price: string;
  text: string;
}

export interface CloudClientOptions {
  /** Gargona Cloud's origin, e.g. "https://cloud.gargona.uz". */
  baseUrl: string;
  /** The licence JWT (the gateway's user principal). */
  token: () => string | Promise<string>;
  editor: LocalEditor;
  fetch?: typeof fetch;
  conversations?: ConversationMemory;
  /** Idempotency-Key per task attempt (default crypto.randomUUID). */
  newKey?: () => string;
  /** The price of a Cloud head model for the local spend check (default GET /v1/models/:id). */
  quote?: (model: string) => Promise<CloudQuote | null>;
  /** The creator's yes for a generation above the task's allowance (absent: such a call is refused). */
  approveSpend?: (q: SpendQuestion) => Promise<boolean>;
  /** Default interface language of texts this client writes. */
  lang?: string;
  /** Silence on the stream (no event, no keepalive) after which it counts as broken (default 60 s; the gateway writes every 15 s). */
  idleTimeoutMs?: number;
  /** Journal polls after a broken stream (default 10, every recoverDelayMs = 3 s). */
  recoverPolls?: number;
  recoverDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ClientTask {
  /** The project's id or path: conversations are kept per project and kind. */
  project: string;
  /** The creator's own words. */
  prompt: string;
  kind?: "creative" | "routine";
  editorContext?: Record<string, unknown> | string | null;
  maxTasks?: number;
  interactive?: boolean;
  lang?: string;
  /** Folders of the open project (desktop rootsFor): readable, and writable. */
  roots?: string[];
  writeRoots?: string[];
  /** Addresses the creator gave outside this prompt. */
  urls?: string[];
  /**
   * Credits the creator allowed for Cloud head generations in this task: a whole number 0..10000
   * (CLOUD_TASK_LIMITS.maxCloudCredits; anything else is refused here as invalid_task). Within it a
   * generation runs without asking each time; above it approveSpend asks for that one generation;
   * absent or 0, the brain does not generate. Set it ONLY from the creator's explicit action for
   * this task (a field or a button in the task's composer), never from a saved setting, a default or
   * an earlier task, and show every `spend` event with its price. The full rule:
   * CloudTaskRequest.cloudCredits in contract.ts.
   */
  cloudCredits?: number;
  /**
   * This task's own question for a generation above its allowance. When given it is asked instead of
   * CloudClientOptions.approveSpend, so the app can bind the question to the task (the turn) that asks
   * it: a yes given to a newer task never funds an older, stopped one.
   */
  approveSpend?: (q: SpendQuestion) => Promise<boolean>;
  /** Start a new conversation even if one is remembered. */
  newConversation?: boolean;
  signal?: AbortSignal;
  onEvent?: (e: ClientEvent) => void;
}

/** What the app's chat sees: the gateway's events as they are, plus a few of this client's own. */
export type ClientEvent =
  | WireEvent
  | { type: "restarted"; reason: "conversation_not_found" | "kind_mismatch"; text: string }
  | { type: "local_denied"; callId: string; tool: string; message: string }
  /** A generation committed against the task's allowance: show it to the creator with `price` («оптом $X · у нас N кр.»). */
  | { type: "spend"; tool: string; model: string; credits: number; left: number; price: string; approved: boolean }
  /** A generation that never started (cloud.generate answered a CLOUD_NOT_STARTED code): its credits are back in the allowance. */
  | { type: "spend_returned"; tool: string; model: string; credits: number; left: number; code: string }
  | { type: "scope_dropped"; folder: string; list: "roots" | "writeRoots"; why: string };

export type ClientErrorCode =
  | "user_month_limit"
  | "spend_limit"
  | "task_limit"
  | "brain_busy"
  | "conversation_busy"
  | "insufficient_credits"
  | "unavailable"
  | "auth"
  | "too_large"
  | "rejected"
  | "task_running"
  | "network"
  | "stream_lost"
  | "invalid_task";

export interface ClientError {
  code: ClientErrorCode;
  /** HTTP status (0 for the network). */
  status: number;
  /** The gateway's error code as it came (or "network"). */
  gatewayCode: string;
  /** For the chat, in the creator's language. */
  text: string;
  /** Offer the brain on the creator's computer. */
  offerLocal: boolean;
  retryAfterMs?: number;
  taskId?: string;
  details?: Record<string, unknown>;
}

export type ClientOutcome =
  | {
      ok: true;
      result: WireResult;
      taskId: string;
      conversationId: string;
      /** The remembered conversation was gone: this task started a new one. */
      restarted: boolean;
      /** Recovered from the journal after the stream broke. */
      recovered: boolean;
      /** The streamed text after the discards that `retry` events asked for. */
      streamedText: string;
      /** Folders this client did not send, and why. */
      dropped: Array<{ folder: string; list: "roots" | "writeRoots"; why: string }>;
    }
  | { ok: false; error: ClientError; restarted: boolean };

// -----------------------------------------------------------------------------------------------
// Texts (Uzbek: drafts for the native speaker's read-through, like the other beta strings)

export const CLIENT_TEXTS: Readonly<Record<Exclude<ClientErrorCode, "rejected"> | "rejected" | "restarted" | "localDenied" | "tooBig", Record<Lang, string>>> = {
  user_month_limit: {
    ru: "Ваш месячный лимит облачного мозга исчерпан (или этой задаче нужно больше, чем осталось). Попросите меньше задач за раз или выполните задачу мозгом на вашем компьютере.",
    uz: "Bulutli miyaning oylik limitingiz tugadi (yoki bu vazifaga qolganidan koʻproq kerak). Bir martada kamroq vazifa soʻrang yoki vazifani kompyuteringizdagi miya bilan bajaring.",
    en: "Your monthly cloud brain allowance is used up (or this task needs more than is left). Ask for fewer tasks at once, or run the task with the brain on your computer.",
  },
  spend_limit: {
    ru: "Облачный мозг Gargona сейчас упёрся в общий лимит расходов. Повторите позже или выполните задачу мозгом на вашем компьютере.",
    uz: "Gargona bulutli miyasi hozir umumiy xarajat chegarasiga yetdi. Keyinroq takrorlang yoki vazifani kompyuteringizdagi miya bilan bajaring.",
    en: "Gargona's cloud brain has reached its overall spend limit for now. Try again later, or run the task with the brain on your computer.",
  },
  task_limit: {
    ru: "За сутки вы уже дали облачному мозгу много задач. Продолжить можно позже или мозгом на вашем компьютере.",
    uz: "Bir kunda bulutli miyaga allaqachon koʻp vazifa berdingiz. Keyinroq yoki kompyuteringizdagi miya bilan davom ettirish mumkin.",
    en: "You have given the cloud brain many tasks in the last 24 hours. Continue later, or with the brain on your computer.",
  },
  brain_busy: {
    ru: "Облачный мозг уже выполняет ваши задачи. Дождитесь, пока одна из них закончится.",
    uz: "Bulutli miya allaqachon vazifalaringizni bajaryapti. Ulardan biri tugashini kuting.",
    en: "The cloud brain is already working on your tasks. Wait until one of them finishes.",
  },
  conversation_busy: {
    ru: "В этом разговоре уже идёт задача. Дождитесь её окончания.",
    uz: "Bu suhbatda allaqachon vazifa bajarilyapti. Uning tugashini kuting.",
    en: "A task is already running in this conversation. Wait until it finishes.",
  },
  insufficient_credits: {
    ru: "Не хватает кредитов на задачу облачного мозга. Пополнить можно в кабинете на сайте.",
    uz: "Bulutli miya vazifasi uchun kreditlar yetarli emas. Saytdagi kabinetda toʻldirish mumkin.",
    en: "Not enough credits for a cloud brain task. You can top up in your account on the website.",
  },
  unavailable: {
    ru: "Облачный мозг Gargona сейчас выключен на сервере. Выполните задачу мозгом на вашем компьютере.",
    uz: "Gargona bulutli miyasi hozir serverda oʻchirilgan. Vazifani kompyuteringizdagi miya bilan bajaring.",
    en: "Gargona's cloud brain is switched off on the server right now. Run the task with the brain on your computer.",
  },
  auth: {
    ru: "Лицензия не подтвердилась. Проверьте вход в Gargona и повторите.",
    uz: "Litsenziya tasdiqlanmadi. Gargonaga kirishni tekshiring va qayta urinib koʻring.",
    en: "Your licence could not be confirmed. Check that you are signed in to Gargona and try again.",
  },
  too_large: {
    ru: "Сообщение вместе с контекстом редактора слишком большое для облачного мозга. Сократите его.",
    uz: "Muharrir konteksti bilan birga xabar bulutli miya uchun juda katta. Uni qisqartiring.",
    en: "The message with the editor's context is too large for the cloud brain. Make it shorter.",
  },
  rejected: {
    ru: "Сервер не принял задачу ({code}). Обновите Gargona; если не поможет — напишите в поддержку.",
    uz: "Server vazifani qabul qilmadi ({code}). Gargonani yangilang; yordam bermasa, qoʻllab-quvvatlashga yozing.",
    en: "The server did not accept the task ({code}). Update Gargona; if that does not help, contact support.",
  },
  task_running: {
    ru: "Эта задача ещё выполняется в облаке, и Gargona не дождалась её результата. Изменения, которые она вносит, сохраняются в проекте; проверьте проект чуть позже.",
    uz: "Bu vazifa hali bulutda bajarilyapti va Gargona uning natijasini kutib ololmadi. U kiritayotgan oʻzgarishlar loyihada saqlanadi; loyihani birozdan keyin tekshiring.",
    en: "This task is still running in the cloud, and Gargona did not get its result in time. The changes it makes are kept in your project; check the project a bit later.",
  },
  invalid_task: {
    ru: "Задачу не удалось отправить: разрешение на кредиты «Облака» должно быть целым числом от 0 до {max}. Укажите его заново.",
    uz: "Vazifani yuborib boʻlmadi: «Bulut» kreditlari uchun ruxsat 0 dan {max} gacha butun son boʻlishi kerak. Uni qaytadan kiriting.",
    en: "The task could not be sent: the Cloud head credit allowance must be a whole number from 0 to {max}. Enter it again.",
  },
  network: {
    ru: "Нет связи с Gargona Cloud. Проверьте интернет и повторите.",
    uz: "Gargona Cloud bilan aloqa yoʻq. Internetni tekshiring va qayta urinib koʻring.",
    en: "No connection to Gargona Cloud. Check your internet connection and try again.",
  },
  stream_lost: {
    ru: "Связь с облачным мозгом прервалась, и результат задачи не пришёл. Изменения в проекте сохранены.",
    uz: "Bulutli miya bilan aloqa uzildi va vazifa natijasi kelmadi. Loyihadagi oʻzgarishlar saqlangan.",
    en: "The connection to the cloud brain broke and the task's result did not arrive. The changes in your project are kept.",
  },
  restarted: {
    ru: "Прежний разговор с облачным мозгом закончился — начат новый.",
    uz: "Bulutli miya bilan avvalgi suhbat tugadi — yangisi boshlandi.",
    en: "The earlier conversation with the cloud brain has ended; a new one has started.",
  },
  localDenied: {
    ru: "Gargona на компьютере создателя не выполнила этот вызов: {message}",
    uz: "Yaratuvchining kompyuteridagi Gargona bu chaqiruvni bajarmadi: {message}",
    en: "Gargona on the creator's computer did not run this call: {message}",
  },
  tooBig: {
    ru: "ответ редактора больше 16 МБ",
    uz: "muharrir javobi 16 MB dan katta",
    en: "the editor's answer is larger than 16 MB",
  },
};

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
const clientText = (key: keyof typeof CLIENT_TEXTS, lang: string | undefined, vars: Record<string, string | number> = {}) => fill(CLIENT_TEXTS[key][pickLang(lang)], vars);

/** The app's error for a gateway answer before the stream (status and JSON body). */
export function clientErrorOf(status: number, body: Record<string, unknown> | null, lang?: string): ClientError {
  const code = typeof body?.error === "string" ? body.error : `http_${status}`;
  const details = body ? Object.fromEntries(Object.entries(body).filter(([k]) => k !== "error" && k !== "message")) : undefined;
  const retryAfterMs = typeof body?.retryAfterMs === "number" ? body.retryAfterMs : undefined;
  const make = (c: ClientErrorCode, offerLocal: boolean, text = clientText(c === "rejected" ? "rejected" : c, lang, { code })): ClientError => ({
    code: c,
    status,
    gatewayCode: code,
    text,
    offerLocal,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(typeof body?.taskId === "string" ? { taskId: body.taskId } : {}),
    ...(details && Object.keys(details).length ? { details } : {}),
  });
  switch (code) {
    case "brain_spend_limit":
      return body?.period === "user_month" ? make("user_month_limit", true) : make("spend_limit", true);
    case "brain_task_limit":
      return make("task_limit", true);
    case "brain_busy":
      return make("brain_busy", false);
    case "conversation_busy":
      return make("conversation_busy", false);
    case "insufficient_credits":
      return make("insufficient_credits", true);
    case "brain_unavailable":
      return make("unavailable", true);
    case "task_running":
      return make("task_running", false);
    // A retried request whose first attempt ended without a result (the gateway's 409 task_ended, with
    // the task id): to the creator it is a lost result, as when the stream breaks.
    case "task_ended":
      return make("stream_lost", false);
    case "payload_too_large":
      return make("too_large", false);
    default:
      if (status === 401 || status === 403) return make("auth", false);
      if (status === 413) return make("too_large", false);
      // A proxy's 502 / 504 or the gateway's 500: the service is down for now, not the request wrong.
      if (status >= 500) return make("unavailable", true);
      return make("rejected", false);
  }
}

// -----------------------------------------------------------------------------------------------
// Folders the app sends

/** The task's folders as this app sends them: dropped by appRootProblem (stricter than the gateway), deduplicated, within the contract's limits. */
export function appScope(task: Pick<ClientTask, "roots" | "writeRoots" | "urls">): { roots: string[]; writeRoots: string[]; urls: string[]; dropped: Array<{ folder: string; list: "roots" | "writeRoots"; why: string }> } {
  const dropped: Array<{ folder: string; list: "roots" | "writeRoots"; why: string }> = [];
  const pick = (list: "roots" | "writeRoots", folders: readonly string[] | undefined) => {
    const out: string[] = [];
    for (const f of folders || []) {
      if (typeof f !== "string") continue;
      const why = f.length > CLOUD_TASK_LIMITS.maxRootChars ? "too long" : appRootProblem(f, { write: list === "writeRoots" });
      if (why) dropped.push({ folder: f, list, why });
      else if (!out.includes(f) && out.length < CLOUD_TASK_LIMITS.maxRoots) out.push(f);
    }
    return out;
  };
  const urls: string[] = [];
  for (const u of task.urls || []) {
    if (typeof u !== "string" || u.length > CLOUD_TASK_LIMITS.maxUrlChars) continue;
    let ok = false;
    try {
      ok = ["http:", "https:"].includes(new URL(u.trim()).protocol);
    } catch {
      ok = false;
    }
    if (ok && !urls.includes(normUrl(u)) && urls.length < CLOUD_TASK_LIMITS.maxUrls) urls.push(normUrl(u));
  }
  return { roots: pick("roots", task.roots), writeRoots: pick("writeRoots", task.writeRoots), urls, dropped };
}

// -----------------------------------------------------------------------------------------------
// Server-Sent Events

interface SseFrame {
  type: string;
  data: Record<string, unknown>;
}

/**
 * Frames of an SSE body: `event:` and the JSON of its `data:` lines. Any bytes (keepalive comments
 * too) call onActivity; `stop` ends the reading (after the result, or when the stream went quiet).
 */
async function readSse(body: ReadableStream<Uint8Array>, onFrame: (f: SseFrame) => void | Promise<void>, onActivity: () => void, stop: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const onStop = () => void reader.cancel().catch(() => undefined);
  if (stop.aborted) onStop();
  else stop.addEventListener("abort", onStop, { once: true });
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    if (stop.aborted) break;
    const { value, done } = await reader.read();
    if (done) break;
    onActivity();
    buf += dec.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let type = "message";
      const data: string[] = [];
      for (const line of raw.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const c = line.indexOf(":");
        const field = c < 0 ? line : line.slice(0, c);
        const val = c < 0 ? "" : line.slice(c + 1).replace(/^ /, "");
        if (field === "event") type = val;
        else if (field === "data") data.push(val);
      }
      if (!data.length) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.join("\n"));
      } catch {
        continue; // a frame that is not JSON is not the contract's: skipped
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) await onFrame({ type, data: parsed as Record<string, unknown> });
    }
  }
}

// -----------------------------------------------------------------------------------------------
// The client

/** One task's state while its stream runs. */
interface Live {
  task: ClientTask;
  lang: Lang;
  toolset: readonly string[];
  scope: ToolScope;
  /** Credits allowed and already committed to Cloud head generations in this task. */
  allowance: number;
  spent: number;
  taskId: string | null;
  conversationId: string | null;
  calls: Map<string, AbortController>;
  handlers: Set<Promise<void>>;
  text: string;
  checkpoint: number;
  result: WireResult | null;
}

/** Credits a generation committed: its price, and how much of it the creator's yes added to the allowance. */
interface Commit {
  credits: number;
  raised: number;
  model: string;
}

type Attempt = { kind: "stream"; res: Response } | { kind: "error"; status: number; body: Record<string, unknown> | null } | { kind: "network"; message: string };

export class CloudBrainClient {
  private readonly o: CloudClientOptions;
  private readonly fetch: typeof fetch;
  private readonly memory: ConversationMemory;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: CloudClientOptions) {
    this.o = options;
    this.fetch = options.fetch || ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
    this.memory = options.conversations || new MemoryConversations();
    this.sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private url(route: string): string {
    return new URL(route.replace(/^(GET|POST|DELETE) /, ""), this.o.baseUrl.endsWith("/") ? this.o.baseUrl : this.o.baseUrl + "/").href;
  }

  private async headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    return { authorization: `Bearer ${await this.o.token()}`, ...extra };
  }

  private newKey(): string {
    return this.o.newKey ? this.o.newKey() : globalThis.crypto.randomUUID();
  }

  /** Run one task to its result (or the gateway's refusal before it started). */
  async run(task: ClientTask): Promise<ClientOutcome> {
    const kind = task.kind === "routine" ? "routine" : "creative";
    const lang = pickLang(task.lang ?? this.o.lang);
    const max = CLOUD_TASK_LIMITS.maxCloudCredits;
    const credits = task.cloudCredits ?? 0;
    // The gateway would refuse it as a contract error ("update Gargona"); say what is wrong instead, and never round an allowance.
    if (typeof credits !== "number" || !Number.isInteger(credits) || credits < 0 || credits > max) {
      return { ok: false, restarted: false, error: { code: "invalid_task", status: 0, gatewayCode: "invalid_cloud_credits", text: clientText("invalid_task", lang, { max }), offerLocal: false, details: { cloudCredits: credits } } };
    }
    const key = conversationKey(task.project, kind);
    const scope = appScope(task);
    for (const d of scope.dropped) this.emit(task, { type: "scope_dropped", ...d });
    let remembered = task.newConversation ? null : await this.memory.get(key);
    let restarted = false;
    for (let round = 0; ; round++) {
      const urls = [...new Set([...(remembered?.urls || []), ...urlsIn(task.prompt), ...scope.urls])];
      const body: Record<string, unknown> = {
        v: CLOUD_TASK_CONTRACT,
        prompt: task.prompt,
        kind,
        lang,
        scope: { roots: scope.roots, writeRoots: scope.writeRoots, urls: scope.urls },
        ...(remembered ? { conversationId: remembered.id } : {}),
        ...(task.editorContext !== undefined && task.editorContext !== null ? { editorContext: task.editorContext } : {}),
        ...(task.maxTasks !== undefined ? { maxTasks: task.maxTasks } : {}),
        ...(task.interactive ? { interactive: true } : {}),
        ...(credits ? { cloudCredits: credits } : {}),
      };
      const live: Live = {
        task,
        lang,
        toolset: kind === "routine" ? ROUTINE_TOOLSET : CREATIVE_TOOLSET,
        scope: { roots: [...scope.roots], writeRoots: [...scope.writeRoots], urls: new Set(urls.map(normUrl)), ...(credits ? { cloudCredits: credits } : {}) },
        allowance: credits,
        spent: 0,
        taskId: null,
        conversationId: null,
        calls: new Map(),
        handlers: new Set(),
        text: "",
        checkpoint: 0,
        result: null,
      };
      const streamAbort = new AbortController();
      const idem = this.newKey();
      let attempt = await this.start(body, streamAbort.signal, idem);
      // Another request with this key is starting the task at this very moment (the gateway's answer to
      // the race carries no task id): ask once more, with the same key, after a pause; the gateway then
      // replays the task or names it as running.
      if (attempt.kind === "error" && attempt.body?.error === "task_running" && typeof attempt.body?.taskId !== "string") {
        await this.sleep(TASK_RUNNING_RETRY_MS);
        attempt = await this.start(body, streamAbort.signal, idem);
      }
      if (attempt.kind === "network") return { ok: false, restarted, error: { code: "network", status: 0, gatewayCode: "network", text: clientText("network", lang), offerLocal: false, details: { message: attempt.message } } };
      if (attempt.kind === "error") {
        const code = attempt.body?.error;
        // The remembered conversation is gone (or, from an older app version, of the other kind): once, as a new one.
        const gone = code === "conversation_not_found" || (code === "invalid_request" && attempt.body?.field === "kind");
        if (gone && remembered && round === 0) {
          await this.memory.delete(key);
          remembered = null;
          restarted = true;
          this.emit(task, { type: "restarted", reason: code === "conversation_not_found" ? "conversation_not_found" : "kind_mismatch", text: clientText("restarted", lang) });
          continue;
        }
        // The retried POST found the first attempt still running (its answer was lost): the gateway stops
        // a task whose stream is gone, so its journal has the result soon.
        if (code === "task_running" && typeof attempt.body?.taskId === "string") {
          const r = await this.recover(attempt.body.taskId);
          if (r) return { ok: true, result: r, taskId: attempt.body.taskId, conversationId: r.conversationId, restarted, recovered: true, streamedText: "", dropped: scope.dropped };
        }
        return { ok: false, restarted, error: clientErrorOf(attempt.status, attempt.body, lang) };
      }
      return this.follow(attempt.res, live, streamAbort, { key, urls, continuing: !!remembered, restarted, dropped: scope.dropped });
    }
  }

  /**
   * POST the task; one retry with the same Idempotency-Key when the request never got an answer (the
   * gateway replays a finished task or answers task_running; it never runs one twice). A request
   * without an answer for idleTimeoutMs counts as unanswered.
   */
  private async start(body: Record<string, unknown>, signal: AbortSignal, idem: string): Promise<Attempt> {
    const json = JSON.stringify(body);
    for (let tryNo = 0; ; tryNo++) {
      let res: Response;
      const waited = new AbortController();
      const timer = setTimeout(() => waited.abort(), this.o.idleTimeoutMs ?? 60_000);
      (timer as { unref?: () => void }).unref?.();
      try {
        res = await this.fetch(this.url(CLOUD_TASK_ROUTES.create), {
          method: "POST",
          headers: await this.headers({ "content-type": "application/json", accept: "text/event-stream", "idempotency-key": idem }),
          body: json,
          signal: AbortSignal.any([signal, waited.signal]),
        });
      } catch (e) {
        if (signal.aborted || tryNo >= 1) return { kind: "network", message: e instanceof Error ? e.message : String(e) };
        await this.sleep(1000);
        continue;
      } finally {
        clearTimeout(timer);
      }
      if (res.ok && (res.headers.get("content-type") || "").startsWith("text/event-stream") && res.body) return { kind: "stream", res };
      let parsed: Record<string, unknown> | null = null;
      try {
        const v = (await res.json()) as unknown;
        parsed = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }
      return { kind: "error", status: res.status, body: parsed };
    }
  }

  /** Read the stream to its result, serving relay calls; recover from the journal if it breaks. */
  private async follow(res: Response, live: Live, streamAbort: AbortController, o: { key: string; urls: string[]; continuing: boolean; restarted: boolean; dropped: Array<{ folder: string; list: "roots" | "writeRoots"; why: string }> }): Promise<ClientOutcome> {
    const task = live.task;
    const idleMs = this.o.idleTimeoutMs ?? 60_000;
    let idle: ReturnType<typeof setTimeout> | null = null;
    const touch = () => {
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => streamAbort.abort(), idleMs);
      (idle as { unref?: () => void }).unref?.();
    };
    const onCancel = () => void this.cancelLive(live);
    if (task.signal?.aborted) onCancel();
    else task.signal?.addEventListener("abort", onCancel, { once: true });
    touch();
    try {
      await readSse(
        res.body!,
        (f) => {
          const e = f.data as Record<string, unknown>;
          switch (f.type) {
            case "task":
              live.taskId = String(e.taskId ?? "");
              live.conversationId = String(e.conversationId ?? "");
              if (task.signal?.aborted) void this.cancelLive(live);
              break;
            case "text":
              live.text += String(e.delta ?? "");
              break;
            case "usage":
              live.checkpoint = live.text.length;
              break;
            case "retry":
              if (e.discardText === true) live.text = live.text.slice(0, live.checkpoint);
              break;
            case "relay":
              this.serve(live, e);
              break;
            case "result":
              live.result = { ...(e as unknown as WireResult) };
              break;
          }
          this.emit(task, { type: f.type, ...e } as ClientEvent);
          if (f.type === "result") streamAbort.abort(); // nothing comes after the result
        },
        touch,
        streamAbort.signal,
      );
    } catch {
      /* the stream broke (or was closed after the result) */
    } finally {
      if (idle) clearTimeout(idle);
      task.signal?.removeEventListener("abort", onCancel);
      for (const c of live.calls.values()) c.abort();
      await Promise.allSettled([...live.handlers]);
    }
    let recovered = false;
    if (!live.result && live.taskId) {
      live.result = await this.recover(live.taskId);
      recovered = !!live.result;
    }
    if (!live.result) {
      return { ok: false, restarted: o.restarted, error: { code: "stream_lost", status: 0, gatewayCode: "stream_lost", text: clientText("stream_lost", live.lang), offerLocal: false, ...(live.taskId ? { taskId: live.taskId } : {}) } };
    }
    const r = live.result;
    const conversationId = r.conversationId || live.conversationId || "";
    // Keep the conversation the gateway keeps: one it continued, or a new one in which the brain answered.
    if (r.hint === "new_conversation") await this.memory.delete(o.key);
    else if (conversationId && (o.continuing || (r.requests > 0 && !["refused", "region_unavailable", "spend_limit"].includes(r.status)))) await this.memory.set(o.key, { id: conversationId, urls: o.urls });
    return { ok: true, result: r, taskId: live.taskId || r.taskId, conversationId, restarted: o.restarted, recovered, streamedText: live.text, dropped: o.dropped };
  }

  /** The finished task's result from the gateway's journal, polled while it still runs. */
  private async recover(taskId: string): Promise<WireResult | null> {
    const polls = this.o.recoverPolls ?? 10;
    for (let i = 0; i < polls; i++) {
      if (i) await this.sleep(this.o.recoverDelayMs ?? 3000);
      try {
        const res = await this.fetch(this.url(`GET /v1/brain/tasks/${encodeURIComponent(taskId)}`), { method: "GET", headers: await this.headers() });
        if (res.status === 404) return null;
        if (!res.ok) continue;
        const j = (await res.json()) as { status?: string; result?: WireResult | null };
        if (j.result && typeof j.result === "object") return j.result;
        if (j.status && j.status !== "running") return null;
      } catch {
        /* try again */
      }
    }
    return null;
  }

  private async cancelLive(live: Live): Promise<void> {
    if (!live.taskId) return;
    try {
      await this.fetch(this.url(CLOUD_TASK_ROUTES.cancel.replace(":taskId", encodeURIComponent(live.taskId))), { method: "POST", headers: await this.headers() });
    } catch {
      /* the stream's end tells the rest */
    }
  }

  /** Forget the project's conversation of this kind, here and on the gateway. */
  async forget(project: string, kind: "creative" | "routine" = "creative"): Promise<void> {
    const key = conversationKey(project, kind);
    const c = await this.memory.get(key);
    await this.memory.delete(key);
    if (!c) return;
    try {
      await this.fetch(this.url(CLOUD_TASK_ROUTES.forget.replace(":conversationId", encodeURIComponent(c.id))), { method: "DELETE", headers: await this.headers() });
    } catch {
      /* it expires after 7 days anyway */
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Relay calls

  private serve(live: Live, e: Record<string, unknown>): void {
    const callId = typeof e.callId === "string" ? e.callId : "";
    const method = e.method;
    const params = e.params && typeof e.params === "object" && !Array.isArray(e.params) ? (e.params as Record<string, unknown>) : {};
    if (method === "notifications/cancelled") {
      const id = typeof params.requestId === "string" ? params.requestId : "";
      live.calls.get(id)?.abort();
      return;
    }
    if (!callId || (method !== "tools/list" && method !== "tools/call")) return;
    const ac = new AbortController();
    live.calls.set(callId, ac);
    const h: Promise<void> = (async () => {
      let reply: { result?: unknown; error?: { message: string } };
      try {
        reply = method === "tools/list" ? { result: await this.list(live, params) } : { result: await this.call(live, callId, params, ac.signal) };
      } catch (err) {
        reply = { error: { message: (err instanceof Error ? err.message : String(err)).slice(0, 500) } };
      }
      live.calls.delete(callId);
      if (live.result) return; // the task ended meanwhile: the gateway would answer unknown_call
      await this.reply(live, callId, reply);
    })().finally(() => live.handlers.delete(h));
    live.handlers.add(h);
  }

  /** tools/list: the editor's tools of this task's toolset only. */
  private async list(live: Live, params: Record<string, unknown>): Promise<{ tools: unknown[]; nextCursor?: string }> {
    const r = await this.o.editor.listTools(typeof params.cursor === "string" ? params.cursor : undefined);
    const tools = (r.tools || []).filter((t) => t && typeof t.name === "string" && live.toolset.includes(t.name) && !NEVER_TOOL.test(t.name));
    return { tools, ...(r.nextCursor ? { nextCursor: r.nextCursor } : {}) };
  }

  /** tools/call: the same policy again, here, with this app's scope; then the creator's editor. */
  private async call(live: Live, callId: string, params: Record<string, unknown>, signal: AbortSignal): Promise<{ content: unknown[]; isError?: boolean }> {
    const name = typeof params.name === "string" ? params.name : "";
    const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
    const refuse = (message: string) => {
      this.emit(live.task, { type: "local_denied", callId, tool: name, message });
      return { content: [{ type: "text", text: clientText("localDenied", live.lang, { message }) }], isError: true };
    };
    const d = decideCloudTool(name, args, live.scope, live.toolset);
    if (!d.allow) return refuse(d.message);
    let committed: Commit | null = null;
    if (generateKind(name)) {
      const spend = await this.spendCheck(live, name, args);
      if (typeof spend === "string") return refuse(spend);
      committed = spend;
    }
    // A call that throws may have reached the gateway (a job may exist): its credits stay counted.
    const out = await this.o.editor.callTool(name, args, committed ? { signal, maxCredits: committed.credits } : { signal });
    const notStarted = committed ? generationNotStarted(out) : null;
    if (committed && notStarted) {
      // No job was created (CLOUD_NOT_STARTED): the credits, and a yes the creator gave for this one, are back.
      live.spent -= committed.credits;
      live.allowance -= committed.raised;
      this.emit(live.task, { type: "spend_returned", tool: name, model: committed.model, credits: committed.credits, left: live.allowance - live.spent, code: notStarted });
    }
    if (name === "project_workspace" && !out?.isError) {
      // Files the brain creates go there: the gateway's harness widens its scope the same way.
      const texts = (out.content || []).filter((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string");
      const dir = firstAbsolutePath({ content: texts });
      if (dir) {
        live.scope.roots = [...(live.scope.roots || []), dir];
        live.scope.writeRoots = [...(live.scope.writeRoots || []), dir];
      }
    }
    return out;
  }

  /**
   * A generation committed against the task's allowance at its real price, or why it is refused: the
   * model must have a price and make what the tool makes (cloud_generate_image with a video model
   * would start a video job with a picture's params). Above what is left, the creator's yes for this
   * one generation raises the allowance by exactly what it lacks, counted after the question (a
   * generation that ran while the creator was deciding counts too).
   */
  private async spendCheck(live: Live, name: string, args: Record<string, unknown>): Promise<Commit | string> {
    const model = typeof args.model === "string" ? args.model : "";
    const kind = generateKind(name);
    let q: CloudQuote | null = null;
    try {
      q = this.o.quote ? await this.o.quote(model) : await this.quoteFromGateway(model);
    } catch {
      q = null;
    }
    if (!q || !(typeof q.credits === "number" && Number.isFinite(q.credits) && q.credits > 0)) return `${model || "this model"} has no price in the Cloud head (cloud_models lists the models).`;
    if (q.kind !== kind) return `${model} makes ${q.kind || "something else"}, not ${kind}: ${name} takes ${kind} models (cloud_models lists them by kind).`;
    const credits = q.credits;
    const price = priceLine(q, live.lang);
    let raised = 0;
    const leftNow = () => Math.max(0, live.allowance - live.spent);
    if (credits > leftNow()) {
      const left = leftNow();
      const question: SpendQuestion = { tool: name, model, credits, left, price, text: `${cloudText("overAllowance", live.lang, { credits, left })} ${cloudText("approve", live.lang, { price })}` };
      const ask = live.task.approveSpend ?? this.o.approveSpend;
      const yes = ask ? await ask(question).catch(() => false) : false;
      if (yes !== true) return cloudText("overAllowance", live.lang, { credits, left });
      // The yes covers this generation: whatever is missing now, after the question.
      raised = Math.max(0, credits - leftNow());
      live.allowance += raised;
    }
    live.spent += credits;
    this.emit(live.task, { type: "spend", tool: name, model, credits, left: live.allowance - live.spent, price, approved: raised > 0 });
    return { credits, raised, model };
  }

  private async quoteFromGateway(model: string): Promise<CloudQuote | null> {
    if (!model) return null;
    const res = await this.fetch(this.url(`GET /v1/models/${encodeURIComponent(model)}`), { method: "GET", headers: await this.headers() });
    if (!res.ok) return null;
    const q = (await res.json()) as CloudQuote;
    return q && typeof q.credits === "number" ? q : null;
  }

  private async reply(live: Live, callId: string, reply: { result?: unknown; error?: { message: string } }): Promise<void> {
    if (!live.taskId) return;
    let body = JSON.stringify({ callId, ...reply });
    // The gateway refuses a bigger body (413) and the call would only time out: say why instead.
    if (body.length > CLOUD_TASK_LIMITS.maxRelayReplyBytes / 3 && new TextEncoder().encode(body).length > CLOUD_TASK_LIMITS.maxRelayReplyBytes) body = JSON.stringify({ callId, error: { message: clientText("tooBig", live.lang) } });
    const url = this.url(CLOUD_TASK_ROUTES.relay.replace(":taskId", encodeURIComponent(live.taskId)));
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      try {
        const res = await this.fetch(url, { method: "POST", headers: await this.headers({ "content-type": "application/json" }), body });
        // 204: taken; 404: the call timed out or the task ended (nothing to do); other answers are not retried.
        return void (await res.body?.cancel().catch(() => undefined));
      } catch {
        if (tryNo === 0) await this.sleep(500);
      }
    }
  }

  private emit(task: ClientTask, e: ClientEvent): void {
    try {
      task.onEvent?.(e);
    } catch {
      /* the chat's bug must not break the task */
    }
  }
}
