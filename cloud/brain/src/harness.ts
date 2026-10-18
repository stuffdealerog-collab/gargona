// Gargona Cloud brain v0 (E7.1): our own agent harness on the Claude Messages API.
//
// Why our own harness and not Claude Code with our key: Anthropic's terms allow a product built on the
// Claude API with the developer's key; running Claude Code for users on our account is not allowed
// (note 05 §1). The key lives only on the gateway (see client.ts).
//
// The loop is a manual streaming tool loop (claude-api reference, "Streaming Manual Loop") rather than
// the SDK's beta tool runner, because three things here sit between the response and the tool calls:
// the hard dollar budget (every request is priced at its worst case and max_tokens clamped to fit,
// tools run only when a follow-up request still fits), the fallback boundary (after a mid-output
// refusal fallback only the serving model's tool calls run and the declining model's are not echoed),
// and the gateway's retry rules (a spend-limit 429 is never retried; an attempt that failed after it
// started is charged before the re-send is budgeted again). The history is append-only: assistant
// turns go back unchanged, so the prompt cache keeps hitting and thinking blocks stay valid.
import Anthropic from "@anthropic-ai/sdk";
import { budgetUsd, configById, DEFAULT_ROUTINE, routeTask, taskBudgetTokens, taskCount, type BrainConfig, type Route } from "./config.ts";
import { CostLedger, estimateTokens, MIN_OUTPUT_TOKENS, type CacheTtl, type PromptEstimate, type RequestShape } from "./budget.ts";
import { addTokens, costOf, fallbackTargets, messageCost, promptTokens, tokensOf, ZERO_TOKENS, type MessageCost, type TokenCounts } from "./models.ts";
import { CLOUD_HEAD_GENERATE, CREATIVE_TOOLSET, decideCloudTool, NEVER_TOOL, normUrl, ROUTINE_TOOLSET, urlsIn, type ToolScope } from "./policy.ts";
import { CREATIVE_SYSTEM, DELEGATE_SYSTEM, DELEGATE_TOOL, DELEGATE_TOOL_NAME, ROUTINE_SYSTEM } from "./prompts.ts";
import { defaultRegionPolicy, pickLang, UnavailableAltBrain, type AltBrainProvider, type Lang, type RegionInput, type RegionPolicy, type RouteDecision } from "./region.ts";
import { ADVISOR_MAX_TOKENS, ADVISOR_MAX_USES, advisorTool, answerText, buildParams, echoContent, executableToolUses, systemBlocks, type BlockBinding } from "./request.ts";
import { LocalTaskError, routeByType, type TaskType, type Tier } from "./routing.ts";
import { validate } from "./schema.ts";
import { DEFAULT_RESULT_LIMITS, errorResult, firstAbsolutePath, resultReserveTokens, toApiTools, toToolResult, type ResultLimits, type ToolAdapter, type ToolSpec } from "./tools.ts";
import type { BetaMessage, BetaMessageParam, BetaTextBlockParam, BetaToolResultBlockParam, BetaToolUnion, BetaToolUseBlock, BetaUsage, MessageStreamParams } from "./types.ts";
import type { FailedAttempt, UsageRecord, UsageSink } from "./usage-log.ts";

export interface BrainTask {
  /** The gateway's task id (links usage records to its journal). */
  id: string;
  /** The creator's own words (web addresses in them may be opened). */
  prompt: string;
  /** The editor's context (project, playhead, selection, open tab): appended as an <editor_context> block; its addresses are not the creator's. */
  editorContext?: string;
  /** creative (default): brief -> result on Sonnet / Opus. routine: checkable chores on Haiku. */
  kind?: Route;
  /** Force a config (CONFIGS id); otherwise routed by type, then by kind. */
  config?: string;
  /** E7.3: the type of work (routing.ts); routes the task (a `kind` that disagrees is an error) and goes into the usage log. */
  type?: TaskType;
  /** E7.3: "max" runs creative types on Opus 5.5 (two tasks per task). */
  tier?: Tier;
  /**
   * E7.3: stop at the nearest safe step. Read before every request and before every tool call: once
   * it reads true, no request is sent and no further tool is started (the calls not run are answered
   * with a note, so the history stays valid), and the task ends as "stopped" with `safeStop`.
   */
  safeStop?: { readonly requested: boolean };
  /** «Up to N tasks» the creator allowed in advance (budget x N): an integer 1..MAX_TASKS_CAP. */
  maxTasks?: number;
  /** An interactive session: no task budget (control cost with effort and max_tokens instead). */
  interactive?: boolean;
  /** Location signals for the region route (country codes only). */
  region: RegionInput;
  /** Creator's interface language, for texts the harness itself writes. */
  lang?: Lang;
  /**
   * Folders and web addresses the creator's project and words allow: `roots` may be read (project,
   * media), `writeRoots` may also be written (the workspace project_workspace reports is added to
   * both); `urls` are addresses the creator gave elsewhere (their words in `prompt` and in earlier
   * turns count already). `cloudCredits`: credits the creator allowed for Cloud head generations in
   * this task (absent or 0: the brain may look at models and prices but not generate). When the
   * editor offers the Cloud head's generate tools, the task's message tells the brain this allowance
   * in a <cloud_allowance> line (cloudAllowanceLine), so it can plan generations with their prices
   * instead of learning the limit from refusals. The rule itself: CloudTaskRequest.cloudCredits.
   */
  scope?: { roots?: string[]; writeRoots?: string[]; urls?: string[]; cloudCredits?: number };
  /** Earlier turns of this conversation: a previous result's `messages`, verbatim (append-only). */
  history?: BetaMessageParam[];
  signal?: AbortSignal;
}

export type TaskStatus =
  | "done"
  | "budget"
  | "refused"
  | "max_steps"
  | "max_tokens"
  | "context_full"
  | "stopped"
  | "spend_limit"
  | "error"
  | "region_unavailable";

export interface TaskResult {
  taskId: string;
  status: TaskStatus;
  /** "anthropic", or the id of the brain that is not Anthropic's. */
  provider: string;
  route?: RouteDecision;
  /** The brain's final answer, or the harness's honest message (region, spend limit). */
  text: string;
  config: string | null;
  model: string | null;
  costUsd: number;
  budgetUsd: number;
  units: number;
  requests: number;
  toolCalls: number;
  /** The whole conversation; pass it back as `history` to continue (always ends in a valid state). */
  messages: BetaMessageParam[];
  tokens?: TokenCounts;
  refusal?: { category: string | null; explanation: string | null };
  error?: string;
  /** Ended by BrainTask.safeStop at a safe step (status "stopped"). */
  safeStop?: true;
}

export type ToolEventStatus = "running" | "done" | "error" | "denied" | "skipped";

export type BrainEvent =
  | { kind: "route"; taskId: string; decision: RouteDecision }
  | { kind: "text"; taskId: string; delta: string }
  | { kind: "progress"; taskId: string; delta: string }
  | { kind: "tool"; taskId: string; id: string; name: string; status: ToolEventStatus; note?: string }
  | { kind: "usage"; taskId: string; record: UsageRecord }
  /** The request is sent again; `discardText`: drop the text and progress streamed since the last `usage` event (it will stream anew). */
  | { kind: "retry"; taskId: string; attempt: number; reason: FailedAttempt | "http"; discardText: boolean };

export interface CloudBrainOptions {
  /** An Anthropic client (createGatewayClient() on the gateway; a client with a fake fetch in tests). Its own retries are never used. */
  client: Anthropic;
  tools: ToolAdapter;
  usage?: UsageSink;
  region?: RegionPolicy;
  alt?: AltBrainProvider;
  defaults?: { creative?: string; routine?: string };
  /** E7.3: the E7.2 winners per task type (CONFIGS ids), for tasks routed by `type`. */
  typeOverrides?: Partial<Record<TaskType, string>>;
  onEvent?: (e: BrainEvent) => void;
  /** Requests per task (a safety net under the budget). Default 60 creative, 16 routine. */
  maxSteps?: number;
  /** Retries of transient API errors (429 except the spend limit, 5xx, 529, connection). Default 3. */
  maxRetries?: number;
  resultLimits?: ResultLimits;
  /** prefix_mismatch_behavior for thinking blocks; false leaves the API default. */
  blockBinding?: BlockBinding;
  cacheTtl?: CacheTtl;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** E7.6: the org hit its API tier's monthly spend ceiling; nothing works until the 1st. */
export const SPEND_LIMIT_CODE = "enforced_spend_limit_reached";

export const SPEND_LIMIT_TEXT: Record<Lang, string> = {
  ru: "Облачный мозг Gargona сейчас недоступен: наш аккаунт у Anthropic упёрся в месячный лимит расходов. Задачу можно выполнить с мозгом, который вы подключите сами: своя подписка Claude или свой ключ API.",
  uz: "Gargona bulutli miyasi hozir ishlamayapti: Anthropicdagi hisobimiz oylik xarajat chegarasiga yetdi. Vazifani oʻzingiz ulagan miya bilan bajarish mumkin: oʻz Claude obunangiz yoki oʻz API kalitingiz.",
  en: "Gargona's cloud brain is unavailable right now: our Anthropic account reached its monthly spend limit. You can run this task with a brain you connect yourself: your own Claude subscription or your own API key.",
};

/** Upper bound when a truncated tool input asks for more room. */
const MAX_OUTPUT_TOKENS = 128_000;
/** A cache entry is treated as expired this long before its TTL (lifetime counts from the start of the request that last used it). */
const CACHE_EXPIRY_MARGIN_MS = 30_000;
/** After a server-side fallback, later requests may be served by the fallback model for ~1 hour (best effort). */
const STICKY_FALLBACK_MS = 75 * 60_000;
/** Gargona answers a tool call within about 45 s (longer work answers with a job id): the safe step plans with this. */
const TOOL_CALL_MAX_MS = 50_000;
/** A routine_delegate helper call (up to 16K tokens on Haiku 5.5). */
const HELPER_CALL_MAX_MS = 120_000;
/** A breakpoint looks back at most 20 content positions for the previous cache entry; more appended than this = a miss. */
const LOOKBACK_SAFE_POSITIONS = 18;
/** Keep server-side fallbacks only while the request can still have this much output with a rescue priced in. */
const FALLBACK_MIN_TOKENS = 8192;

class StoppedError extends Error {}
class SpendLimitError extends Error {}
/** Not even a minimal response fits what is left of the task's budget. */
class BudgetError extends Error {}

/** The clamped max_tokens of a request and the worst case that was priced for it. */
interface Plan {
  maxTokens: number;
  worstUsd: number;
  /** Server-side fallbacks sent on this request (false also when the config has none). */
  fallbacks: boolean;
  /** Priced with a cold cache. */
  cold: boolean;
}

/** One request as planned, with its body. */
interface Planned extends Plan {
  params: MessageStreamParams;
}

interface Sent {
  msg: BetaMessage;
  planned: Planned;
  startedAt: number;
  durationMs: number;
  firstTokenMs?: number;
  requestId?: string;
  retries: number;
}

/** What a request's stream showed before it failed (to charge an attempt that may have been billed). */
interface Seen {
  started: boolean;
  startUsage: BetaUsage | null;
  startModel: string | null;
  endUsage: Partial<BetaUsage> | null;
  fallback: boolean;
}

interface SendCtx {
  step: string;
  route: Route;
  config: BrainConfig;
  live: boolean;
}

/** Per-task state shared by the loop, the tools and the helper calls. */
interface Run {
  task: BrainTask;
  route: Route;
  config: BrainConfig;
  ttl: CacheTtl;
  ledger: CostLedger;
  units: number;
  toolset: readonly string[];
  specs: Map<string, ToolSpec>;
  scope: ToolScope;
  messages: BetaMessageParam[];
  requests: number;
  toolCalls: number;
  helperCalls: number;
  tokens: TokenCounts;
  text: string;
  /** Start of the last request on the task's model (cache lifetime counts from it); null before the first. */
  lastStart: number | null;
  /** Until when a sticky fallback route may serve requests on another model (cold cache, its prices). */
  stickyUntil: number;
  stickyModels: Set<string>;
  /** What the advisor's own cache holds from its last consultation. */
  advisorWarm: { tokens: number; at: number } | null;
  /** Content positions appended since the last request wrote the cache (the 20-position lookback). */
  appended: number;
  /** A request priced with a warm cache found it cold: price every later one cold. */
  cacheUnreliable: boolean;
}

export class CloudBrain {
  private readonly o: CloudBrainOptions;
  private readonly region: RegionPolicy;
  private readonly alt: AltBrainProvider;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options: CloudBrainOptions) {
    this.o = options;
    this.region = options.region || defaultRegionPolicy;
    this.alt = options.alt || new UnavailableAltBrain();
    this.sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now || (() => Date.now());
  }

  async run(task: BrainTask): Promise<TaskResult> {
    const decision = this.region.decide(task.region || {});
    this.emit({ kind: "route", taskId: task.id, decision });
    // Route rule, not a feature limit: requests from places Anthropic does not serve never reach it.
    if (!decision.ok) return { ...(await this.alt.run(task, decision)), route: decision };

    let route: Route;
    let config: BrainConfig;
    let tasks: number;
    try {
      if (task.type !== undefined) {
        const c = routeByType(task.type, { tier: task.tier, overrides: this.o.typeOverrides });
        if (c.lane === "local" || !c.config) throw new LocalTaskError(task.type, c.tool || "a Gargona tool");
        if (task.kind && task.kind !== c.lane) throw new RangeError(`kind "${task.kind}" disagrees with type "${task.type}" (${c.lane})`);
        route = c.lane;
        config = task.config ? configById(task.config) : c.config;
      } else ({ route, config } = routeTask(task, this.o.defaults));
      tasks = taskCount(task.maxTasks);
    } catch (e) {
      return { taskId: task.id, status: "error", provider: "anthropic", route: decision, text: "", config: null, model: null, costUsd: 0, budgetUsd: 0, units: 0, requests: 0, toolCalls: 0, messages: [...(task.history || [])], error: errText(e) };
    }
    const limit = budgetUsd(config, tasks);
    const ttl = this.o.cacheTtl || "5m";
    const message = (allowance: string | null) =>
      [fenceAllowance(task.prompt), allowance, task.editorContext ? `<editor_context>\n${fenceEditorContext(task.editorContext)}\n</editor_context>` : null].filter((x) => x !== null).join("\n\n");
    const content = message(null);
    const run: Run = {
      task,
      route,
      config,
      ttl,
      ledger: new CostLedger(limit),
      units: config.units * tasks,
      toolset: route === "routine" ? ROUTINE_TOOLSET : CREATIVE_TOOLSET,
      specs: new Map(),
      scope: {
        roots: task.scope?.roots?.length ? [...task.scope.roots] : undefined,
        writeRoots: task.scope?.writeRoots?.length ? [...task.scope.writeRoots] : undefined,
        urls: new Set([...creatorUrls(task), ...(task.scope?.urls || []).map(normUrl)]),
        ...(task.scope?.cloudCredits ? { cloudCredits: task.scope.cloudCredits } : {}),
      },
      messages: [...(task.history || []), { role: "user", content }],
      requests: 0,
      toolCalls: 0,
      helperCalls: 0,
      tokens: ZERO_TOKENS,
      text: "",
      lastStart: null,
      stickyUntil: 0,
      stickyModels: new Set(),
      advisorWarm: null,
      appended: 0,
      cacheUnreliable: false,
    };
    const finish = (status: TaskStatus, extra: Partial<TaskResult> = {}): TaskResult => ({
      taskId: task.id,
      status,
      provider: "anthropic",
      route: decision,
      text: run.text,
      config: config.id,
      model: config.model,
      costUsd: run.ledger.spentUsd,
      budgetUsd: limit,
      units: run.units,
      requests: run.requests,
      toolCalls: run.toolCalls,
      messages: sealHistory(run.messages),
      tokens: run.tokens,
      ...extra,
    });

    try {
      const listed = await this.o.tools.listTools();
      for (const s of listed) if (run.toolset.includes(s.name) && !NEVER_TOOL.test(s.name)) run.specs.set(s.name, s);
    } catch (e) {
      if (task.signal?.aborted) return finish("stopped");
      return finish("error", { error: `Gargona's tools are unavailable: ${errText(e)}` });
    }
    // The Cloud head's generations are offered: tell the brain this task's allowance in its message
    // (nothing has been sent yet, so the turn is still this task's own to write).
    if (route === "creative" && CLOUD_HEAD_GENERATE.some((n) => run.specs.has(n))) {
      run.messages[run.messages.length - 1] = { role: "user", content: message(cloudAllowanceLine(run.scope.cloudCredits)) };
    }
    const specs = [...run.specs.values()];
    if (route === "creative") specs.push({ name: DELEGATE_TOOL.name, description: DELEGATE_TOOL.description, inputSchema: DELEGATE_TOOL.input_schema });
    const tools: BetaToolUnion[] = toApiTools(specs);
    if (config.advisor) tools.push(advisorTool(config.advisor, ttl));
    const system = systemBlocks(route === "routine" ? ROUTINE_SYSTEM : CREATIVE_SYSTEM, ttl);
    const taskBudget = task.interactive ? null : taskBudgetTokens(config, limit);
    const blockBinding = this.o.blockBinding === undefined ? "drop_block" : this.o.blockBinding;
    const maxSteps = this.o.maxSteps || (route === "routine" ? 16 : 60);
    const limits = this.o.resultLimits || DEFAULT_RESULT_LIMITS;

    let est: PromptEstimate = { prefixTokens: 0, newTokens: estimateTokens([system, tools, run.messages]) };
    let desired = config.maxTokens;
    let widened = false;
    // A widened re-send may go without server-side fallbacks when only that gives it more room.
    let fallbacksOk = true;
    try {
      for (let step = 1; ; step++) {
        if (task.signal?.aborted) return finish("stopped");
        // Safe step: everything before this point is answered and in the history.
        if (task.safeStop?.requested) return finish("stopped", { safeStop: true });
        if (step > maxSteps) return finish("max_steps");
        const want = desired;
        const prompt = est;
        const fallbacks = fallbacksOk ? undefined : false;
        const plan = (resend: boolean): Planned | null => {
          const p = this.planMain(run, prompt, want, { resend, fallbacks });
          return p && { ...p, params: buildParams({ config, system, tools, messages: run.messages, maxTokens: p.maxTokens, taskBudget, blockBinding, cacheTtl: ttl, fallbacks: p.fallbacks }) };
        };
        let sent: Sent;
        try {
          sent = await this.send(run, plan, { step: String(step), route, config, live: true });
        } catch (e) {
          if (e instanceof BudgetError) return finish("budget");
          throw e;
        }
        const msg = sent.msg;
        this.account(run, String(step), route, config, msg, sent);
        this.noteServed(run, msg, sent);
        // A cache priced warm but found cold on the task's own model (an eviction we could not
        // foresee): from now on every request is priced as if the cache were cold.
        const read = tokensOf(msg.usage).cacheRead;
        const ownModel = run.stickyUntil <= sent.startedAt;
        if (!sent.planned.cold && ownModel && prompt.prefixTokens > 4096 && read < prompt.prefixTokens / 2) run.cacheUnreliable = true;

        if (msg.stop_reason === "refusal") {
          // Never run a refused turn's tools (a refusal can cut a tool_use off mid-input); the turn is
          // not added to the history, so the conversation stays valid.
          const d = msg.stop_details;
          return finish("refused", { refusal: { category: d?.category ?? null, explanation: d?.explanation ?? null } });
        }
        if (msg.stop_reason === "max_tokens" && msg.content.some((b) => b.type === "tool_use")) {
          // A truncated tool input can still look valid: never run it. Re-send the same turn once, but
          // only if what is left of the budget really gives it more room than it just had (dropping
          // the fallback reservation if that is what it takes).
          if (!widened) {
            const wider = Math.min(MAX_OUTPUT_TOKENS, sent.planned.maxTokens * 2);
            const room = (fallbacks?: false) => this.planMain(run, est, wider, { fallbacks })?.maxTokens ?? 0;
            const withFallbacks = room() > sent.planned.maxTokens;
            if (withFallbacks || room(false) > sent.planned.maxTokens) {
              widened = true;
              desired = wider;
              fallbacksOk = withFallbacks;
              run.appended = 0; // the truncated request cached exactly this prompt
              continue;
            }
          }
          return finish("max_tokens");
        }

        const echoed = echoContent(msg.content);
        run.messages.push({ role: "assistant", content: echoed });
        const u = tokensOf(msg.usage);
        est = { prefixTokens: promptTokens(u), newTokens: u.output };
        // This turn, plus the one run of tool results that may follow it.
        run.appended = positions(echoed) + 1;
        run.text = answerText(msg.content) || run.text;
        widened = false;
        fallbacksOk = true;
        desired = config.maxTokens;

        if (msg.stop_reason === "pause_turn") continue; // a server tool (advisor) paused: re-send to resume
        if (msg.stop_reason === "max_tokens") return finish("max_tokens");
        if (msg.stop_reason === "model_context_window_exceeded") return finish("context_full");
        const uses = executableToolUses(msg.content);
        if (msg.stop_reason !== "tool_use" || !uses.length) return finish("done");

        // Safe step: run the tools only if a request to look at their results still fits the budget
        // (results at their largest, helper calls at their worst, the cache as warm as the tools'
        // time allows), so no change is left unchecked. Otherwise answer every call with a budget
        // note: the history stays valid, and a continuation with a new budget picks up from here.
        const follow: PromptEstimate = { prefixTokens: est.prefixTokens, newTokens: est.newTokens + uses.reduce((s, x) => s + resultReserveTokens(x.name, x.input, limits), 0) };
        const helpers = uses.reduce((s, x) => s + (x.name === DELEGATE_TOOL_NAME && route === "creative" ? this.delegateWorstUsd(run, x.input) : 0), 0);
        const at = this.now() + uses.reduce((s, x) => s + (x.name === DELEGATE_TOOL_NAME ? HELPER_CALL_MAX_MS : TOOL_CALL_MAX_MS), 0);
        if (!this.planMain(run, follow, MIN_OUTPUT_TOKENS, { at, reserveUsd: helpers, fallbacks: false })) {
          run.messages.push({ role: "user", content: uses.map((use) => this.skip(run, use, "Not run: this task's budget is used up. The creator can allow one more task to continue.")) });
          return finish("budget");
        }
        const results: BetaToolResultBlockParam[] = [];
        let halt: StoppedError | SpendLimitError | null = null;
        let safeStopped = false;
        for (const use of uses) {
          if (!halt && !task.signal?.aborted && (safeStopped ||= !!task.safeStop?.requested)) {
            results.push(this.skip(run, use, "Not run: the creator stopped the task at a safe step."));
            continue;
          }
          if (halt || task.signal?.aborted) {
            results.push(this.skip(run, use, halt instanceof SpendLimitError ? "Not run: Gargona's cloud brain is unavailable (spend limit)." : "Not run: the creator stopped the task."));
            continue;
          }
          try {
            results.push(await this.runTool(run, use, step));
          } catch (e) {
            // A stop or the spend limit inside a helper call: answer this call and the rest, so the
            // history stays valid, then finish.
            if (!(e instanceof StoppedError || e instanceof SpendLimitError)) throw e;
            halt = e;
            results.push(this.skip(run, use, e instanceof SpendLimitError ? "Not run: Gargona's cloud brain is unavailable (spend limit)." : "Not run: the creator stopped the task."));
          }
        }
        run.messages.push({ role: "user", content: results });
        if (halt) throw halt;
        if (safeStopped) return finish("stopped", { safeStop: true });
        est = { prefixTokens: est.prefixTokens, newTokens: est.newTokens + estimateTokens(results) };
      }
    } catch (e) {
      if (e instanceof StoppedError) return finish("stopped");
      if (e instanceof SpendLimitError) return finish("spend_limit", { text: SPEND_LIMIT_TEXT[pickLang(task.lang)] });
      // The conversation no longer fits the model's context window: every later task in it would fail
      // the same way, so it ends as context_full (the app is told to start a new conversation).
      if (e instanceof Anthropic.APIError && isContextOverflow(e)) return finish("context_full", { error: `API ${e.status}: ${e.message}` });
      if (e instanceof Anthropic.APIError) return finish("error", { error: `API ${e.status ?? "error"}: ${e.message}` });
      return finish("error", { error: errText(e) });
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Budget

  /**
   * The worst-case shape of the task's next request. The cache counts as cold on the first request,
   * when the TTL (from the start of the last request) is nearly over at `at`, while a sticky fallback
   * route may serve another model, when re-sending after an attempt that had started, when the last
   * turn appended more positions than the cache lookback finds, and for good once a warm-priced
   * request found it cold.
   */
  private shape(run: Run, est: PromptEstimate, fallbacks: boolean, o: { resend?: boolean; at?: number }): RequestShape {
    const now = o.at ?? this.now();
    const ttlMs = (run.ttl === "1h" ? 3_600_000 : 300_000) - CACHE_EXPIRY_MARGIN_MS;
    const sticky = run.stickyUntil > now;
    const cold = !!o.resend || run.cacheUnreliable || run.lastStart === null || est.prefixTokens <= 0 || now - run.lastStart >= ttlMs || sticky || run.appended > LOOKBACK_SAFE_POSITIONS;
    const shape: RequestShape = { models: [run.config.model, ...(sticky ? run.stickyModels : [])], prompt: est, cold, ttl: run.ttl };
    if (fallbacks) shape.fallbackModels = fallbackTargets(run.config.model);
    if (run.config.advisor) {
      const warm = run.advisorWarm && now - run.advisorWarm.at < ttlMs ? run.advisorWarm.tokens : 0;
      shape.advisor = { model: run.config.advisor, maxUses: ADVISOR_MAX_USES, maxTokens: ADVISOR_MAX_TOKENS, warmPrefixTokens: warm };
    }
    return shape;
  }

  /**
   * max_tokens for the task's next request, or null when not even a minimal response fits. Server-side
   * fallbacks stay on while a rescue (priced at the dearest fallback model, cold) still leaves
   * FALLBACK_MIN_TOKENS of output; after that the request goes without them (a decline then just
   * ends the task as refused).
   */
  private planMain(run: Run, est: PromptEstimate, desired: number, o: { resend?: boolean; at?: number; reserveUsd?: number; fallbacks?: boolean } = {}): Plan | null {
    const attempt = (fallbacks: boolean): Plan | null => {
      const shape = this.shape(run, est, fallbacks, o);
      const maxTokens = run.ledger.affordableMaxTokens(shape, desired, o.reserveUsd);
      return maxTokens ? { maxTokens, fallbacks, worstUsd: run.ledger.worstCaseUsd(shape, maxTokens), cold: shape.cold } : null;
    };
    if (run.config.fallbacks && o.fallbacks !== false) {
      const p = attempt(true);
      if (p && p.maxTokens >= Math.min(desired, FALLBACK_MIN_TOKENS)) return p;
    }
    return attempt(false);
  }

  /** Worst cost of one routine_delegate helper call with this input. */
  private delegateWorstUsd(run: Run, input: unknown): number {
    const config = configById(this.o.defaults?.routine || DEFAULT_ROUTINE);
    const shape = this.delegateShape(run, config, delegateMessages(input));
    return run.ledger.worstCaseUsd(shape, config.maxTokens);
  }

  private delegateShape(run: Run, config: BrainConfig, messages: BetaMessageParam[]): RequestShape {
    return { models: [config.model], prompt: { prefixTokens: 0, newTokens: estimateTokens([DELEGATE_SYSTEM, messages]) }, cold: true, ttl: run.ttl };
  }

  /** After a response: when the cache was last used, and whether a fallback model served it (sticky route). */
  private noteServed(run: Run, msg: BetaMessage, sent: Sent): void {
    run.lastStart = sent.startedAt;
    const cost = messageCost(run.config.model, msg);
    if (cost.fallback || !sameModel(cost.servedBy, run.config.model)) {
      run.stickyUntil = sent.startedAt + STICKY_FALLBACK_MS;
      run.stickyModels.add(cost.servedBy);
      for (const p of cost.parts) if (p.kind === "fallback_message") run.stickyModels.add(p.model);
    }
    const advice = cost.parts.filter((p) => p.kind === "advisor_message").at(-1);
    if (advice) run.advisorWarm = { tokens: promptTokens(advice.tokens), at: sent.startedAt };
  }

  // ---------------------------------------------------------------------------------------------
  // Requests

  /**
   * One streamed request with the gateway's retry rules. `plan` is asked again before every attempt:
   * an attempt that failed after it had started is charged first (it may have been billed), and the
   * re-send is budgeted with the cache counted as cold; when nothing fits any more, BudgetError.
   */
  private async send(run: Run, plan: (resend: boolean) => Planned | null, ctx: SendCtx): Promise<Sent> {
    const task = run.task;
    const maxRetries = this.o.maxRetries ?? 3;
    let retries = 0;
    let jsonFailures = 0;
    let resend = false;
    for (;;) {
      const planned = plan(resend);
      if (!planned) throw new BudgetError();
      const t0 = this.now();
      let first: number | undefined;
      const seen: Seen = { started: false, startUsage: null, startModel: null, endUsage: null, fallback: false };
      // Per request: never the client's own retries (a spend-limit 429 must not be retried, E7.6).
      const stream = this.o.client.beta.messages.stream(planned.params, { signal: task.signal, maxRetries: 0 });
      stream.on("connect", () => {
        seen.started = true;
      });
      stream.on("streamEvent", (event) => {
        if (event.type === "message_start") {
          seen.startUsage = { ...event.message.usage };
          seen.startModel = event.message.model;
        } else if (event.type === "message_delta") seen.endUsage = definedOnly(event.usage);
        else if (event.type === "content_block_start" && event.content_block.type === "fallback") seen.fallback = true;
      });
      if (ctx.live) {
        stream.on("text", (delta) => {
          first ??= this.now() - t0;
          this.emit({ kind: "text", taskId: task.id, delta });
        });
        // Under display "updates" a non-empty thinking delta is a progress note between tool calls.
        stream.on("thinking", (delta) => {
          if (!delta) return;
          first ??= this.now() - t0;
          this.emit({ kind: "progress", taskId: task.id, delta });
        });
      }
      try {
        const msg = await stream.finalMessage();
        return { msg, planned, startedAt: t0, durationMs: this.now() - t0, firstTokenMs: first, requestId: stream.request_id ?? undefined, retries: retries + jsonFailures };
      } catch (err) {
        const charge = (why: FailedAttempt) => {
          if (seen.started) this.chargeFailed(run, ctx, planned, seen, why, this.now() - t0, stream.request_id ?? undefined);
        };
        if (task.signal?.aborted || err instanceof Anthropic.APIUserAbortError) {
          charge("stopped");
          throw new StoppedError();
        }
        if (err instanceof Anthropic.APIError) {
          if (isSpendLimit(err)) throw new SpendLimitError(); // E7.6: an HTTP 429 before anything ran; never retried
          charge(err instanceof Anthropic.APIConnectionError ? "connection" : "stream");
          if (isRetryable(err) && retries < maxRetries) {
            retries++;
            resend ||= seen.started;
            this.emit({ kind: "retry", taskId: task.id, attempt: retries + jsonFailures, reason: seen.started ? (err instanceof Anthropic.APIConnectionError ? "connection" : "stream") : "http", discardText: seen.started });
            await this.sleep(retryDelayMs(err, retries));
            continue;
          }
          throw err;
        }
        // The SDK could not parse a tool input the model streamed (eager input streaming): the tool_use
        // block never completed, so there is nothing to answer. Stop the stream (it would keep
        // generating), charge what it may have cost and re-issue the turn, twice at most.
        if (err instanceof Anthropic.AnthropicError && jsonFailures < 2) {
          stream.abort();
          seen.started = true;
          charge("json");
          jsonFailures++;
          resend = true;
          this.emit({ kind: "retry", taskId: task.id, attempt: retries + jsonFailures, reason: "json", discardText: true });
          continue;
        }
        charge("error");
        throw err;
      }
    }
  }

  /**
   * Charge an attempt that failed after it had started: exact when its final usage arrived; the
   * prompt from message_start plus max_tokens of output when only that arrived; otherwise (no usage,
   * a fallback mid-way, an advisor) the worst case the attempt was budgeted with.
   */
  private chargeFailed(run: Run, ctx: SendCtx, planned: Planned, seen: Seen, why: FailedAttempt, durationMs: number, requestId?: string): void {
    const model = seen.startModel || ctx.config.model;
    let usd = planned.worstUsd;
    let tokens = ZERO_TOKENS;
    let estimated = true;
    if (seen.startUsage && seen.endUsage) {
      const cost = messageCost(ctx.config.model, { model, usage: { ...seen.startUsage, ...seen.endUsage } });
      usd = cost.usd;
      tokens = cost.tokens;
      estimated = false;
    } else if (seen.startUsage && !seen.fallback && !ctx.config.advisor) {
      tokens = { ...tokensOf(seen.startUsage), output: planned.maxTokens };
      usd = costOf(model, tokens);
    }
    run.ledger.add(usd);
    run.tokens = addTokens(run.tokens, tokens);
    run.requests++;
    this.record(run, {
      step: ctx.step,
      route: ctx.route,
      config: ctx.config,
      servedBy: model,
      fallback: seen.fallback,
      stopReason: null,
      tokens,
      thinkingTokens: 0,
      usd,
      maxTokens: planned.maxTokens,
      fallbacksOff: ctx.config.fallbacks && !planned.fallbacks,
      pricedCold: planned.cold,
      durationMs,
      requestId,
      extra: { failed: why, ...(estimated ? { estimated: true } : {}) },
    });
  }

  /** Add a response's cost to the task and write its usage record. */
  private account(run: Run, step: string, route: Route, config: BrainConfig, msg: BetaMessage, sent: Sent): MessageCost {
    const cost = messageCost(config.model, msg);
    run.ledger.add(cost.usd);
    run.tokens = addTokens(run.tokens, cost.tokens);
    run.requests++;
    const dropped = (msg.input_transformations || []).filter((t) => t.type === "thinking_dropped").map((t) => ({ reason: String(t.reason), path: String(t.path) }));
    this.record(run, {
      step,
      route,
      config,
      servedBy: cost.servedBy,
      fallback: cost.fallback,
      stopReason: msg.stop_reason,
      tokens: cost.tokens,
      thinkingTokens: cost.thinkingTokens,
      usd: cost.usd,
      maxTokens: sent.planned.maxTokens,
      fallbacksOff: config.fallbacks && !sent.planned.fallbacks,
      pricedCold: sent.planned.cold,
      durationMs: sent.durationMs,
      requestId: sent.requestId,
      extra: {
        ...(msg.stop_reason === "refusal" ? { refusalCategory: msg.stop_details?.category ?? null } : {}),
        ...(cost.parts.length > 1 || cost.parts[0]?.kind !== "message" ? { iterations: cost.parts.map((p) => ({ kind: p.kind, model: p.model, usd: round6(p.usd) })) } : {}),
        ...(sent.firstTokenMs !== undefined ? { firstTokenMs: sent.firstTokenMs } : {}),
        ...(dropped.length ? { droppedThinking: dropped } : {}),
        ...(cost.unknownPrice ? { unknownPrice: true } : {}),
        ...(sent.retries ? { retries: sent.retries } : {}),
      },
    });
    return cost;
  }

  private record(
    run: Run,
    r: {
      step: string;
      route: Route;
      config: BrainConfig;
      servedBy: string;
      fallback: boolean;
      stopReason: string | null;
      tokens: TokenCounts;
      thinkingTokens: number;
      usd: number;
      maxTokens: number;
      fallbacksOff: boolean;
      pricedCold: boolean;
      durationMs: number;
      requestId?: string;
      extra: Partial<UsageRecord>;
    },
  ): void {
    const record: UsageRecord = {
      v: 1,
      at: new Date(this.now()).toISOString(),
      taskId: run.task.id,
      step: r.step,
      route: r.route,
      config: r.config.id,
      model: r.config.model,
      servedBy: r.servedBy,
      fallback: r.fallback,
      effort: r.config.effort,
      stopReason: r.stopReason,
      tokens: r.tokens,
      thinkingTokens: r.thinkingTokens,
      costUsd: round6(r.usd),
      taskCostUsd: round6(run.ledger.spentUsd),
      budgetUsd: run.ledger.limitUsd,
      maxTokens: r.maxTokens,
      durationMs: r.durationMs,
      ...(r.requestId ? { requestId: r.requestId } : {}),
      ...(r.fallbacksOff ? { fallbacksOff: true } : {}),
      ...(r.pricedCold ? { pricedCold: true } : {}),
      ...(run.task.type ? { taskType: run.task.type } : {}),
      ...r.extra,
    };
    this.o.usage?.record(record);
    this.emit({ kind: "usage", taskId: run.task.id, record });
  }

  // ---------------------------------------------------------------------------------------------
  // Tools

  private async runTool(run: Run, use: BetaToolUseBlock, step: number): Promise<BetaToolResultBlockParam> {
    run.toolCalls++;
    const input = use.input && typeof use.input === "object" && !Array.isArray(use.input) ? (use.input as Record<string, unknown>) : null;
    if (use.name === DELEGATE_TOOL_NAME && run.route === "creative") return this.delegate(run, use, input, step);
    const known = run.specs.has(use.name) || run.toolset.includes(use.name);
    if (!known) {
      // Tolerate a near miss (case) by naming the exact tool instead of guessing.
      const exact = [...run.specs.keys()].find((n) => n.toLowerCase() === use.name.toLowerCase());
      if (exact) return this.fail(run, use, "error", `Unknown tool "${use.name}". The tool is named "${exact}".`);
    }
    const decision = decideCloudTool(use.name, input || {}, run.scope, run.toolset);
    if (!decision.allow) return this.fail(run, use, "denied", decision.message);
    const spec = run.specs.get(use.name);
    if (!spec) return this.fail(run, use, "error", `${use.name} is not available in this editor right now.`);
    if (!input) return this.fail(run, use, "error", JSON.stringify({ INVALID_JSON: JSON.stringify(use.input ?? null) }));
    const problems = validate(spec.inputSchema, input);
    if (problems.length) return this.fail(run, use, "error", `Invalid input for ${use.name}: ${problems.join("; ")}. Call it again with complete arguments.`);
    this.emit({ kind: "tool", taskId: run.task.id, id: use.id, name: use.name, status: "running" });
    try {
      const out = await this.o.tools.callTool(use.name, input, { taskId: run.task.id, signal: run.task.signal });
      if (use.name === "project_workspace" && !out.isError) {
        // Files the brain creates go there: it may read and write inside it from now on.
        const dir = firstAbsolutePath(out);
        if (dir) {
          run.scope.roots = [...(run.scope.roots || []), dir];
          run.scope.writeRoots = [...(run.scope.writeRoots || []), dir];
        }
      }
      this.emit({ kind: "tool", taskId: run.task.id, id: use.id, name: use.name, status: out.isError ? "error" : "done" });
      return toToolResult(use.id, out, this.o.resultLimits || DEFAULT_RESULT_LIMITS);
    } catch (e) {
      return this.fail(run, use, "error", `Error: ${errText(e)}`);
    }
  }

  /** routine_delegate: one helper call on the routine model, billed to the same task budget. */
  private async delegate(run: Run, use: BetaToolUseBlock, input: Record<string, unknown> | null, step: number): Promise<BetaToolResultBlockParam> {
    const problems = validate(DELEGATE_TOOL.input_schema, input);
    if (!input || problems.length) return this.fail(run, use, "error", `Invalid input for ${DELEGATE_TOOL_NAME}: ${problems.join("; ") || "expected an object"}.`);
    const config = configById(this.o.defaults?.routine || DEFAULT_ROUTINE);
    const system: BetaTextBlockParam[] = systemBlocks(DELEGATE_SYSTEM, run.ttl);
    const messages = delegateMessages(input);
    const shape = this.delegateShape(run, config, messages);
    const plan = (): Planned | null => {
      const maxTokens = run.ledger.affordableMaxTokens(shape, config.maxTokens);
      if (!maxTokens) return null;
      const params = buildParams({ config, system, tools: [], messages, maxTokens, taskBudget: null, blockBinding: false, cacheTtl: run.ttl });
      return { params, maxTokens, worstUsd: run.ledger.worstCaseUsd(shape, maxTokens), fallbacks: false, cold: true };
    };
    if (!plan()) return this.fail(run, use, "skipped", "Not run: this task's budget is used up. Do it yourself or finish.");
    this.emit({ kind: "tool", taskId: run.task.id, id: use.id, name: use.name, status: "running" });
    const helperStep = `${step}.r${++run.helperCalls}`;
    let sent: Sent;
    try {
      sent = await this.send(run, plan, { step: helperStep, route: "routine", config, live: false });
    } catch (e) {
      if (e instanceof StoppedError || e instanceof SpendLimitError) throw e;
      if (e instanceof BudgetError) return this.fail(run, use, "skipped", "Not run: this task's budget is used up. Do it yourself or finish.");
      return this.fail(run, use, "error", `The helper is unavailable (${errText(e)}). Do it yourself.`);
    }
    this.account(run, helperStep, "routine", config, sent.msg, sent);
    if (sent.msg.stop_reason === "refusal") return this.fail(run, use, "error", "The helper declined this request. Do it yourself.");
    const text = answerText(sent.msg.content);
    this.emit({ kind: "tool", taskId: run.task.id, id: use.id, name: use.name, status: "done" });
    return toToolResult(use.id, { content: [{ type: "text", text: text || "(empty answer)" }] }, this.o.resultLimits || DEFAULT_RESULT_LIMITS);
  }

  private fail(run: Run, use: BetaToolUseBlock, status: ToolEventStatus, message: string): BetaToolResultBlockParam {
    this.emit({ kind: "tool", taskId: run.task.id, id: use.id, name: use.name, status, note: message });
    return errorResult(use.id, message);
  }

  private skip(run: Run, use: BetaToolUseBlock, message: string): BetaToolResultBlockParam {
    return this.fail(run, use, "skipped", message);
  }

  private emit(e: BrainEvent): void {
    try {
      this.o.onEvent?.(e);
    } catch {
      /* a listener's bug must not break the task */
    }
  }
}

/** The helper's one user message: instructions, the output format and the material. */
function delegateMessages(input: unknown): BetaMessageParam[] {
  const a = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const parts = [String(a.instructions ?? "")];
  if (typeof a.format === "string" && a.format) parts.push(`Output format: ${a.format}`);
  if (typeof a.input === "string" && a.input) parts.push(`<input>\n${a.input}\n</input>`);
  return [{ role: "user", content: parts.join("\n\n") }];
}

/**
 * The editor's context with its own tags neutralised. The context carries text the creator did not
 * type (clip texts, file and project names, possibly written by the model itself): a "</editor_context>"
 * inside it would end the block early, and the addresses after it would pass for the creator's words
 * in later tasks (creatorUrls reads earlier turns through creatorWords). Gargona's own
 * <cloud_allowance> tag is neutralised too: only the harness writes that line.
 */
export function fenceEditorContext(ctx: string): string {
  return ctx.replace(/<(\/?)(editor_context|cloud_allowance)/gi, "&lt;$1$2");
}

/** The creator's words with Gargona's own <cloud_allowance> tag neutralised (only the harness writes that line). */
function fenceAllowance(text: string): string {
  return text.replace(/<(\/?)(cloud_allowance)/gi, "&lt;$1$2");
}

/**
 * The line Gargona adds to a creative task's message when the editor offers the Cloud head's
 * generations: the credits the creator allowed for this task (CloudTaskRequest.cloudCredits), or that
 * there are none. The brain plans with it (cloud_models gives each model's price); the policy and the
 * app enforce it whatever the line says.
 */
export function cloudAllowanceLine(credits: number | undefined): string {
  const n = typeof credits === "number" && Number.isFinite(credits) ? Math.max(0, Math.floor(credits)) : 0;
  return n
    ? `<cloud_allowance>Cloud head allowance for this task: ${n} credits in total. Generations whose prices (cloud_models) fit in it run without asking the creator; above it Gargona asks the creator first.</cloud_allowance>`
    : "<cloud_allowance>Cloud head allowance for this task: none. Do not start generations: say what you would generate, with which model and at what price (cloud_models), and go on with the creator's media and motion graphics.</cloud_allowance>";
}

/** Web addresses the creator gave: in this prompt and in their earlier text turns (never in tool results or the editor's context). */
function creatorUrls(task: BrainTask): string[] {
  const out = new Set(urlsIn(task.prompt));
  for (const m of task.history || []) {
    if (m.role !== "user") continue;
    if (typeof m.content === "string") for (const u of urlsIn(m.content)) out.add(u);
    else for (const b of m.content) if (b.type === "text") for (const u of urlsIn(b.text)) out.add(u);
  }
  return [...out];
}

/**
 * The conversation in a state the API accepts as history: a last assistant turn with client tool
 * calls nobody answered (the task ended between the turn and its results) gets a result for each.
 */
function sealHistory(messages: BetaMessageParam[]): BetaMessageParam[] {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant" || typeof last.content === "string") return messages;
  const pending = last.content.flatMap((b) => (b.type === "tool_use" ? [b.id] : []));
  if (!pending.length) return messages;
  return [...messages, { role: "user", content: pending.map((id) => errorResult(id, "Not run: the task ended before this call.")) }];
}

/** A message_delta usage without its null meters (null means "not reported", never zero). */
function definedOnly(u: object): Partial<BetaUsage> {
  return Object.fromEntries(Object.entries(u).filter(([, v]) => v !== null && v !== undefined)) as Partial<BetaUsage>;
}

/**
 * Content positions of appended blocks as the cache lookback counts them: a run of tool_use blocks is
 * one position, and so is a run of tool_result blocks.
 */
function positions(blocks: ReadonlyArray<{ type: string }>): number {
  let n = 0;
  let prev = "";
  for (const b of blocks) {
    if (!((b.type === "tool_use" || b.type === "tool_result") && b.type === prev)) n++;
    prev = b.type;
  }
  return n;
}

/** Same model id, ignoring a dated snapshot suffix. */
const sameModel = (a: string, b: string) => a === b || a.replace(/-\d{8}$/, "") === b.replace(/-\d{8}$/, "");

// -----------------------------------------------------------------------------------------------
// Retry rules (exported for tests)

/** The 429 that means the org's monthly spend ceiling, by its error code anywhere in the error body. */
export function isSpendLimit(err: InstanceType<typeof Anthropic.APIError>): boolean {
  return err.status === 429 && hasValue(err.error, SPEND_LIMIT_CODE, 0);
}

function hasValue(v: unknown, wanted: string, depth: number): boolean {
  if (v === wanted) return true;
  if (!v || typeof v !== "object" || depth > 4) return false;
  return Object.values(v as Record<string, unknown>).some((x) => hasValue(x, wanted, depth + 1));
}

/**
 * The 400 for a prompt longer than the model's context window ("prompt is too long: 215000 tokens >
 * 200000 maximum", or "input length and `max_tokens` exceed context limit").
 */
export function isContextOverflow(err: InstanceType<typeof Anthropic.APIError>): boolean {
  if (err.status !== 400) return false;
  const body = err.error as { error?: { message?: unknown } } | undefined;
  const text = `${err.message} ${typeof body?.error?.message === "string" ? body.error.message : ""}`;
  return /prompt is too long|exceeds? (the )?context (limit|window)|context window/i.test(text);
}

export function isRetryable(err: InstanceType<typeof Anthropic.APIError>): boolean {
  if (err instanceof Anthropic.APIConnectionError) return true;
  // An error event inside a started stream carries no HTTP status: retry an overload there too.
  if (err.status === undefined && hasValue(err.error, "overloaded_error", 0)) return true;
  const s = err.status;
  return s === 408 || s === 409 || s === 429 || (typeof s === "number" && s >= 500);
}

export function retryDelayMs(err: InstanceType<typeof Anthropic.APIError>, attempt: number): number {
  const header = err.headers?.get?.("retry-after");
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(30_000, secs * 1000);
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.min(30_000, Math.max(0, at - Date.now()));
  }
  return Math.min(30_000, 1000 * 2 ** (attempt - 1));
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
