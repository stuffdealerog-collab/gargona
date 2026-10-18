// E7.2 measurement: what a finished task and a finished video (with rework) cost on each brain config.
//
// Plan (18 E7.2, note 05 §3): 20-30 real Fast-mode tasks, the same for every variant: Opus 5.5 and
// Sonnet 5.5 at low and medium, Haiku 5.5 with and without an Opus advisor. Report the cost per
// completed task and per video including rework, P50 and P90, and the hardest 10% separately; the
// blind comparison of the videos is done by people (owner + 2-3 creators). Budget $20-40, only with
// the owner's yes. This module is the pure part (task file, guard, statistics, simulated editor);
// scripts/measure.ts runs it.
import fs from "node:fs";
import { FAST_TOOLSET } from "./policy.ts";
import type { TaskResult, TaskStatus } from "./harness.ts";
import type { ToolAdapter, ToolOutput, ToolSpec } from "./tools.ts";
import { addTokens, ZERO_TOKENS, type TokenCounts } from "./models.ts";

/** The six variants of E7.2. */
export const E72_CONFIGS = ["sonnet-low", "sonnet-medium", "opus-low", "opus-medium", "haiku-low", "haiku-advisor"];

/** Spending real money needs this exact flag, plus ANTHROPIC_API_KEY. */
export const MEASURE_FLAG = "GARGONA_E72_MEASURE";

/** Plan: $20-40 for the whole measurement. The run stops before a task that could cross the cap. */
export const DEFAULT_MAX_USD = 40;

/**
 * The environment of Gargona's MCP server for a measurement run: a private GARGONA_HOME, no key, no
 * money flag, and the editor it launches offscreen (GARGONA_OFFSCREEN=1: no window on the owner's
 * screen) unless the owner passed --visible.
 */
export function editorEnv(env: NodeJS.ProcessEnv, home: string, opts: { visible?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && k !== "ANTHROPIC_API_KEY" && k !== "ELECTRON_RUN_AS_NODE" && k !== MEASURE_FLAG && k !== "GARGONA_OFFSCREEN") out[k] = v;
  out.GARGONA_HOME = home;
  out.GARGONA_CLIENT_NAME = "Gargona Cloud Brain (E7.2)";
  if (!opts.visible) out.GARGONA_OFFSCREEN = "1";
  return out;
}

export interface MeasureTask {
  id: string;
  title: string;
  kind?: "creative" | "routine";
  /** Marked hard by whoever wrote the task (the hardest 10% are also found by cost). */
  hard?: boolean;
  /** Media to import before the run, relative to the repository root. */
  media?: string[];
  prompt: string;
  /** Rework requests sent after the first result, each as a continuation (its own task budget). */
  followUps?: string[];
  lang?: "ru" | "uz" | "en";
}

export interface TaskFile {
  version: 1;
  tasks: MeasureTask[];
}

/** Refuse unless the flag and a key are explicitly there (and never inside the desktop app). */
export function measurementBlocker(env: NodeJS.ProcessEnv, versions: NodeJS.ProcessVersions = process.versions): string | null {
  if (versions.electron) return "The measurement never runs inside Gargona's desktop app.";
  if (env[MEASURE_FLAG] !== "1")
    return `Refusing to run: the E7.2 measurement spends real money on the Anthropic API ($20-40 by the plan, only with the owner's yes). Set ${MEASURE_FLAG}=1 to confirm.`;
  if (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_API_KEY.trim()) return "Refusing to run: ANTHROPIC_API_KEY is not set (the measurement uses our own API key, never a Claude subscription).";
  return null;
}

export function parseTaskFile(text: string): TaskFile {
  const j = JSON.parse(text);
  if (!j || j.version !== 1 || !Array.isArray(j.tasks)) throw new Error("task file: expected {version: 1, tasks: [...]}");
  const ids = new Set<string>();
  for (const [i, t] of j.tasks.entries()) {
    if (!t || typeof t.id !== "string" || !/^[a-z0-9-]+$/.test(t.id)) throw new Error(`task file: tasks[${i}].id must be a lowercase slug`);
    if (ids.has(t.id)) throw new Error(`task file: duplicate id ${t.id}`);
    ids.add(t.id);
    if (typeof t.prompt !== "string" || !t.prompt.trim()) throw new Error(`task file: ${t.id} has no prompt`);
    if (t.kind !== undefined && t.kind !== "creative" && t.kind !== "routine") throw new Error(`task file: ${t.id} kind must be creative or routine`);
    if (t.media !== undefined && (!Array.isArray(t.media) || t.media.some((m: unknown) => typeof m !== "string"))) throw new Error(`task file: ${t.id} media must be a list of paths`);
    if (t.followUps !== undefined && (!Array.isArray(t.followUps) || t.followUps.some((m: unknown) => typeof m !== "string"))) throw new Error(`task file: ${t.id} followUps must be a list of strings`);
  }
  return j as TaskFile;
}

export function readTaskFile(file: string): TaskFile {
  return parseTaskFile(fs.readFileSync(file, "utf8"));
}

/** One brain run of one turn (the first prompt or a rework) of one task on one config. */
export interface TurnRecord {
  task: string;
  config: string;
  turn: number;
  status: TaskStatus;
  costUsd: number;
  budgetUsd: number;
  requests: number;
  toolCalls: number;
  durationMs: number;
  tokens: TokenCounts;
  thinkingTokens: number;
  fallbacks: number;
  refusal?: string | null;
  error?: string;
  text: string;
}

export function turnRecord(task: string, config: string, turn: number, r: TaskResult, durationMs: number, extra: { thinkingTokens: number; fallbacks: number }): TurnRecord {
  return {
    task,
    config,
    turn,
    status: r.status,
    costUsd: r.costUsd,
    budgetUsd: r.budgetUsd,
    requests: r.requests,
    toolCalls: r.toolCalls,
    durationMs,
    tokens: r.tokens || ZERO_TOKENS,
    thinkingTokens: extra.thinkingTokens,
    fallbacks: extra.fallbacks,
    ...(r.refusal ? { refusal: r.refusal.category } : {}),
    ...(r.error ? { error: r.error } : {}),
    text: r.text.slice(0, 4000),
  };
}

/** Linear-interpolation percentile (p in 0..100) of a list; NaN for an empty list. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const x = ((s.length - 1) * p) / 100;
  const lo = Math.floor(x);
  const hi = Math.ceil(x);
  return s[lo] + (s[hi] - s[lo]) * (x - lo);
}

export interface Stats {
  videos: number;
  completedVideos: number;
  completionRate: number;
  turns: number;
  completedTurns: number;
  /** All money spent on this config / turns that finished ("cost per completed task", rework included). */
  costPerCompletedTask: number;
  videoP50: number;
  videoP90: number;
  videoMean: number;
  totalUsd: number;
  budgetStops: number;
  refusals: number;
  fallbacks: number;
  meanRequests: number;
  meanSeconds: number;
  tokens: TokenCounts;
  thinkingTokens: number;
  /** cache reads / all prompt tokens */
  cacheReadShare: number;
}

export interface Summary {
  configs: Record<string, Stats>;
  /** The hardest ~10% of tasks (marked hard, or the costliest by median across configs). */
  hardest: { tasks: string[]; configs: Record<string, Stats> };
  totalUsd: number;
}

function stats(turns: TurnRecord[]): Stats {
  const byVideo = new Map<string, TurnRecord[]>();
  for (const t of turns) byVideo.set(t.task, [...(byVideo.get(t.task) || []), t]);
  const videoCosts: number[] = [];
  let completedVideos = 0;
  for (const list of byVideo.values()) {
    const done = list.every((t) => t.status === "done");
    if (done) {
      completedVideos++;
      videoCosts.push(list.reduce((s, t) => s + t.costUsd, 0));
    }
  }
  const total = turns.reduce((s, t) => s + t.costUsd, 0);
  const completedTurns = turns.filter((t) => t.status === "done").length;
  const tokens = turns.reduce((s, t) => addTokens(s, t.tokens), ZERO_TOKENS);
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
  return {
    videos: byVideo.size,
    completedVideos,
    completionRate: byVideo.size ? completedVideos / byVideo.size : 0,
    turns: turns.length,
    completedTurns,
    costPerCompletedTask: completedTurns ? total / completedTurns : NaN,
    videoP50: percentile(videoCosts, 50),
    videoP90: percentile(videoCosts, 90),
    videoMean: videoCosts.length ? videoCosts.reduce((s, x) => s + x, 0) / videoCosts.length : NaN,
    totalUsd: total,
    budgetStops: turns.filter((t) => t.status === "budget").length,
    refusals: turns.filter((t) => t.status === "refused").length,
    fallbacks: turns.reduce((s, t) => s + t.fallbacks, 0),
    meanRequests: turns.length ? turns.reduce((s, t) => s + t.requests, 0) / turns.length : 0,
    meanSeconds: turns.length ? turns.reduce((s, t) => s + t.durationMs, 0) / turns.length / 1000 : 0,
    tokens,
    thinkingTokens: turns.reduce((s, t) => s + t.thinkingTokens, 0),
    cacheReadShare: prompt ? tokens.cacheRead / prompt : 0,
  };
}

/** Tasks marked hard, else the costliest 10% (at least one) by their median video cost across configs. */
export function hardestTasks(turns: TurnRecord[], marked: string[] = []): string[] {
  if (marked.length) return [...new Set(marked)];
  const perTask = new Map<string, number[]>();
  const perVideo = new Map<string, number>();
  for (const t of turns) perVideo.set(`${t.task}\u0000${t.config}`, (perVideo.get(`${t.task}\u0000${t.config}`) || 0) + t.costUsd);
  for (const [k, usd] of perVideo) {
    const task = k.split("\u0000")[0];
    perTask.set(task, [...(perTask.get(task) || []), usd]);
  }
  const ranked = [...perTask.entries()].map(([task, costs]) => ({ task, median: percentile(costs, 50) })).sort((a, b) => b.median - a.median);
  return ranked.slice(0, Math.max(1, Math.ceil(ranked.length * 0.1))).map((r) => r.task);
}

export function summarize(turns: TurnRecord[], markedHard: string[] = []): Summary {
  const configs: Record<string, Stats> = {};
  for (const id of [...new Set(turns.map((t) => t.config))]) configs[id] = stats(turns.filter((t) => t.config === id));
  const hard = hardestTasks(turns, markedHard);
  const hardConfigs: Record<string, Stats> = {};
  for (const id of Object.keys(configs)) hardConfigs[id] = stats(turns.filter((t) => t.config === id && hard.includes(t.task)));
  return { configs, hardest: { tasks: hard, configs: hardConfigs }, totalUsd: turns.reduce((s, t) => s + t.costUsd, 0) };
}

const usd = (n: number) => (Number.isFinite(n) ? `$${n.toFixed(3)}` : "—");
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function summaryMarkdown(s: Summary): string {
  const head = "| Config | Videos done | $ / completed task | Video P50 | Video P90 | Budget stops | Refusals | Fallbacks | Req / task | Cache reads | Thinking tok | Total |\n|---|---|---|---|---|---|---|---|---|---|---|---|";
  const row = (id: string, x: Stats) =>
    `| ${id} | ${x.completedVideos}/${x.videos} (${pct(x.completionRate)}) | ${usd(x.costPerCompletedTask)} | ${usd(x.videoP50)} | ${usd(x.videoP90)} | ${x.budgetStops} | ${x.refusals} | ${x.fallbacks} | ${x.meanRequests.toFixed(1)} | ${pct(x.cacheReadShare)} | ${x.thinkingTokens} | ${usd(x.totalUsd)} |`;
  return [
    "## All tasks",
    head,
    ...Object.entries(s.configs).map(([id, x]) => row(id, x)),
    "",
    `## Hardest 10%: ${s.hardest.tasks.join(", ")}`,
    head,
    ...Object.entries(s.hardest.configs).map(([id, x]) => row(id, x)),
    "",
    `Total spent: ${usd(s.totalUsd)}. Quality is judged separately (blind comparison of the videos); pick the cheapest config that is not worse than plain Claude Code.`,
  ].join("\n");
}

/**
 * A stand-in editor for a dry run of the pipeline: every Fast tool exists with an open schema and
 * answers with a short canned result. Its token profile is NOT the real one (real schemas and
 * results are larger): numbers from it are not E7.2 results.
 */
export class SimulatedEditor implements ToolAdapter {
  async listTools(): Promise<ToolSpec[]> {
    return FAST_TOOLSET.map((name) => ({ name, description: `Gargona ${name.replace(/_/g, " ")} (simulated).`, inputSchema: { type: "object", properties: {}, additionalProperties: true } }));
  }

  async callTool(name: string, input: Record<string, unknown>): Promise<ToolOutput> {
    // Same shape as Gargona's tools.workspace answer (src/engine/studio.ts): {"dir": ...}.
    if (name === "project_workspace") return { content: [{ type: "text", text: JSON.stringify({ dir: "C:\\gargona-sim\\workspace" }, null, 2) }] };
    if (name === "editor_status") return { content: [{ type: "text", text: JSON.stringify({ media: [{ id: "m1", name: "talk.mp4", duration: 42.5 }], tracks: [{ id: "v1", kind: "video", clips: [] }], playhead: 0 }) }] };
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, tool: name, received: Object.keys(input) }) }] };
  }
}

// -----------------------------------------------------------------------------------------------
// Dry run (no key, no network, no money)

/** Where the dry run's stand-in Messages API "lives": a name that cannot resolve (RFC 2606 .invalid). */
export const DRY_RUN_BASE_URL = "http://e72-dry-run.invalid";
/** The first line of a dry run's summary.md: nothing in it is an E7.2 number. */
export const DRY_RUN_NOTICE = "> DRY RUN: a stand-in Messages API and a stand-in editor answered. These numbers are made up; they are not E7.2 results.";

const sseEvent = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * A stand-in for the Messages API (handed to the real SDK as its `fetch`): the first request of a task
 * asks for editor_status, the next one answers in a sentence. Fixed, made-up usage within the
 * request's max_tokens. It never calls the real fetch: any address but DRY_RUN_BASE_URL is an error.
 */
export function dryRunFetch(): typeof fetch {
  let n = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(DRY_RUN_BASE_URL)) throw new Error(`dry run: refusing a request to ${url}`);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const messages: Array<{ role: string; content: unknown }> = Array.isArray(body.messages) ? body.messages : [];
    const last = messages.at(-1);
    const answered = Array.isArray(last?.content) && (last!.content as Array<{ type?: string }>).some((b) => b.type === "tool_result");
    const out = Math.max(1, Math.min(300, Number(body.max_tokens) || 300));
    const usage = { input_tokens: 2_500, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null, server_tool_use: null, service_tier: "standard" };
    const id = `msg_dry_${++n}`;
    let sse = sseEvent("message_start", { type: "message_start", message: { id, type: "message", role: "assistant", model: body.model || "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, stop_details: null, container: null, context_management: null, diagnostics: null, usage } });
    if (answered) {
      sse += sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "", citations: null } });
      sse += sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Dry run: done." } });
    } else {
      sse += sseEvent("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_dry_${n}`, name: "editor_status", input: {} } });
      sse += sseEvent("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } });
    }
    sse += sseEvent("content_block_stop", { type: "content_block_stop", index: 0 });
    sse += sseEvent("message_delta", { type: "message_delta", delta: { stop_reason: answered ? "end_turn" : "tool_use", stop_sequence: null, stop_details: null }, usage: { output_tokens: out, input_tokens: 2_500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
    sse += sseEvent("message_stop", { type: "message_stop" });
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream", "request-id": `req_dry_${n}` } });
  }) as typeof fetch;
}
