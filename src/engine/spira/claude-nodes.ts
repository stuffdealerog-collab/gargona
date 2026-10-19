// The Claude Узлы (sprint 5a «Спира», part 3; note 15 §4.2, §8; 13 №386): one Claude task each, with a hard
// answer cap (maxTokens ≤ 8000) and a bounded context (kit.ts CLAUDE_CONTEXT_BYTES, 64 KB: what does not fit
// is cut, and the cut is journaled on the instance).
//
//   claude.hook    context → text Claude writes for a hook of the Спира («Решает Claude»)
//   claude.prompt  brief + context → one generation prompt (for a kind, a model, a style)
//   claude.script  brief + context → a text or a script of numbered scenes
//   claude.judge   frames or thumbnails (+ context) → a verdict item {pass, notes[], at}
//
// Money. On the creator's own Claude (wiring.claudeMode "claude") a task is free for the Спира: its cost at
// API prices comes back as claudeUsd and the run journal shows «≈ $X по цене API, из подписки». When the cloud
// brain takes Claude's steps (claudeMode "cloud", the catalogue snapshot says so) the same Узел is PAID
// (claudePaidDef): its price is the cloud brain's estimate (SpiraHost.quote kind "claude": credits is the top
// of the range), the executor reserves that top, asks the person like any paid instance, and the task gets
// the reserve as maxCredits with the instance's idempotency key. The submit is journaled first; anything but
// an answer after it keeps the instance sent (paid_unknown: the person resends or skips, never a blind
// resend), and what the brain charged (or, when it does not say, the reserve) is captured.
import type { GraphNode, Item, NodeDef, NodeResult, NodeRunCtx, ParamSpec, PortSpec, SpiraClaudeTask, SpiraHost, SpiraQuote } from "./types";
import { SpiraHalt } from "./types";
import { CLAUDE_CONTEXT_BYTES, boundContext, hasInput, p, safeText } from "./kit";

/** The hard cap of one Claude answer (note 15 §8 rule 1). */
export const CLAUDE_MAX_TOKENS = 8000;
/** Frames one judge reads at most (pictures are the dearest part of a context): evenly picked from what came. */
export const JUDGE_MAX_FRAMES = 8;
/** Notes one verdict keeps, and each note's length. */
const MAX_NOTES = 10;
const NOTE_MAX = 300;
/** A generation prompt at most (models.ts PROMPT_MAX: what a model Узел takes). */
const PROMPT_MAX = 4000;
const TEXT_MAX = 8000;
const GEN_KINDS = ["image", "video", "voice", "music", "sfx", "3d"] as const;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
const LANGUAGE: ParamSpec = { t: "string", max: 12, pattern: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/ };
const BRIEF: ParamSpec = { t: "string", max: 2000 };
const maxTokens = (dflt: number): ParamSpec => ({ t: "number", min: 64, max: CLAUDE_MAX_TOKENS, integer: true, default: dflt });
const CONTEXT: PortSpec = { name: "context", type: "any", list: true, multi: true, optional: true };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const LANG_NAME: Record<string, string> = { ru: "Russian", uz: "Uzbek (Latin script, with ʻ)", en: "English" };

/**
 * Refusals of a paid Claude task that say nothing started (the cloud brain was not reached, nothing charged):
 * the instance is journaled unsent and the run waits. Anything else after the submit stays paid_unknown.
 */
const NOT_STARTED = ["cloud_unavailable", "claude_unavailable", "unauthorized", "account_on_hold", "not_confirmed", "insufficient_credits"];

/** What a Claude Узел asks for one instance; finish turns the answer into its outputs. */
interface ClaudeSpec {
  def: Omit<NodeDef, "run" | "paid" | "cacheable" | "rerunSafe" | "claudeTask" | "repeat" | "cost">;
  task(ctx: NodeRunCtx): { hook: string; instruction: string; expect?: SpiraClaudeTask["expect"]; inputs: Item[] };
  finish(text: string, ctx: NodeRunCtx): Record<string, Item[]>;
}

/** The brief of an instance: its text input, or the param. */
const briefOf = (ctx: NodeRunCtx): string => String(ctx.inputs.brief?.[0]?.text ?? ctx.params.brief ?? "").trim();
const needsBrief = (node: GraphNode, add: (path: string, code: string, vars?: Record<string, unknown>) => void) => {
  const b = p(node).brief;
  if (!(typeof b === "string" && b.trim()) && !hasInput(node, "brief")) add("params", "needs_one", { fields: "params.brief / inputs.brief" });
};

/** An answer without a wrapping code fence or quotes, cleaned of invisible characters, cut to `max`. */
function plainAnswer(text: string, max: number): string {
  let t = String(text ?? "").trim();
  const fence = /^```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?```$/.exec(t);
  if (fence) t = fence[1].trim();
  if (t.length > 1 && /^["«“'].*["»”']$/s.test(t)) t = t.slice(1, -1).trim();
  return safeText(t, max, false);
}

/** A judge's answer as a verdict: JSON {pass, notes}; anything else does not pass (the answer is kept as its note). */
export function verdictOf(text: string): { pass: boolean; notes: string[]; unparsed?: true } {
  const t = String(text ?? "");
  const parse = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  let v = parse(t.trim());
  if (!isObj(v)) {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) v = parse(t.slice(a, b + 1));
  }
  if (isObj(v) && typeof v.pass === "boolean") {
    const raw = Array.isArray(v.notes) ? v.notes : typeof v.notes === "string" ? [v.notes] : [];
    const notes = raw
      .filter((x): x is string => typeof x === "string")
      .map((x) => safeText(x, NOTE_MAX))
      .filter(Boolean)
      .slice(0, MAX_NOTES);
    return { pass: v.pass, notes };
  }
  return { pass: false, notes: [safeText(t, NOTE_MAX) || "—"], unparsed: true };
}

/** Up to `most` items evenly picked, in order. */
function evenly<T>(list: T[], most: number): T[] {
  if (list.length <= most) return list;
  const out: T[] = [];
  for (let i = 0; i < most; i++) out.push(list[Math.round((i * (list.length - 1)) / (most - 1))]);
  return out;
}

/** The cloud brain's price of one step (SpiraHost.quote kind "claude"); null: no price (nothing paid runs). */
async function claudeCost(params: Record<string, any>, host: SpiraHost, hook: string): Promise<{ low: number; high: number; quote: SpiraQuote } | null> {
  let q: SpiraQuote | null = null;
  try {
    q = await host.quote({ kind: "claude", model: "claude", maxTokens: Number(params.maxTokens) || 1000, contextKB: CLAUDE_CONTEXT_BYTES / 1024, hook });
  } catch {
    return null;
  }
  if (!q || typeof q.credits !== "number" || !Number.isFinite(q.credits) || q.credits < 0) return null;
  const low = typeof q.low === "number" && Number.isFinite(q.low) && q.low >= 0 ? Math.min(q.low, q.credits) : q.credits;
  return { low, high: q.credits, quote: { ...q, model: "claude" } };
}

/** One Claude task of an instance: free on the creator's own Claude, paid (the money rule above) on the cloud brain. */
async function askClaude(ctx: NodeRunCtx, t: ReturnType<ClaudeSpec["task"]>, paid: boolean): Promise<{ text: string; usd?: number; credits?: number; cut: boolean; answerCut: boolean }> {
  const context = boundContext(t.inputs);
  const q: SpiraClaudeTask = { runId: ctx.runId, node: ctx.node.id, hook: t.hook, instruction: t.instruction, maxTokens: ctx.params.maxTokens, inputs: context.items, ...(context.cut ? { contextCut: true } : {}), ...(t.expect ? { expect: t.expect } : {}), by: { ...ctx.by } };
  if (!paid) {
    const r = await ctx.host.claude(q);
    if (!r || typeof r.text !== "string") throw new SpiraHalt("claude_unavailable", "waiting");
    return { text: r.text, ...(typeof r.usd === "number" && Number.isFinite(r.usd) ? { usd: r.usd } : {}), cut: context.cut, answerCut: r.cut === true };
  }
  // sent before and the outcome unknown (a crash, no answer): the person decides, never a blind resend
  if (ctx.prior?.submitted) throw new SpiraHalt("paid_unknown", "waiting");
  await ctx.mark("submit", { key: ctx.key });
  let r: Awaited<ReturnType<SpiraHost["claude"]>>;
  try {
    r = await ctx.host.claude({ ...q, maxCredits: ctx.reserved, idempotencyKey: ctx.key });
  } catch (e: any) {
    const code = /^([a-z_]+):/.exec(String(e?.message ?? ""))?.[1] ?? "";
    if (!NOT_STARTED.includes(code)) throw new SpiraHalt("paid_unknown", "waiting");
    await ctx.mark("unsent", { code });
    if (code === "insufficient_credits") throw new SpiraHalt("reserve", "stopped", { credits: ctx.reserved });
    throw new SpiraHalt("claude_unavailable", "waiting");
  }
  if (!r || typeof r.text !== "string") throw new SpiraHalt("paid_unknown", "waiting");
  // what the brain charged; when it does not say, the reserve (the meter never shows less than was spent)
  const credits = typeof r.credits === "number" && Number.isFinite(r.credits) && r.credits >= 0 ? r.credits : ctx.reserved;
  return { text: r.text, credits, cut: context.cut, answerCut: r.cut === true };
}

function build(spec: ClaudeSpec, paid: boolean): NodeDef {
  return {
    ...spec.def,
    repeat: "claude",
    paid,
    cacheable: false,
    claudeTask: true,
    // the own Claude: running again only spends the subscription; the cloud brain: decided by the journal
    rerunSafe: !paid,
    ...(paid ? { cost: (params: Record<string, any>, host: SpiraHost) => claudeCost(params, host, spec.def.type.replace(/^claude\./, "")) } : {}),
    async run(ctx): Promise<NodeResult> {
      const t = spec.task(ctx);
      const r = await askClaude(ctx, t, paid);
      return { outputs: spec.finish(r.text, ctx), ...(paid ? { credits: r.credits ?? 0 } : {}), ...(r.usd !== undefined ? { claudeUsd: r.usd } : {}), ...(r.cut ? { contextCut: true } : {}), ...(r.answerCut ? { claudeCut: true } : {}) };
    },
  };
}

const HOOK: ClaudeSpec = {
  def: {
    type: "claude.hook",
    version: "1",
    family: "claude",
    label: { ru: "Решает Claude", uz: "Claude hal qiladi", en: "Claude decides" },
    inputs: [CONTEXT],
    outputs: [{ name: "text", type: "text" }],
    params: {
      hook: { t: "string", max: 40, pattern: /^[a-z][a-z0-9-]{0,39}$/, default: "decide" },
      instruction: { t: "string", max: 2000, min: 1, required: true },
      /** The hard cap of the task (note 15 §8, rule 1): nothing in a Спира grows without one. */
      maxTokens: maxTokens(1000),
    },
  },
  // the input is capped like the output: up to 20 sources × 20 items of transcripts would be megabytes
  task: (ctx) => ({ hook: ctx.params.hook, instruction: ctx.params.instruction, inputs: ctx.inputs.context || [] }),
  finish: (text) => ({ text: [{ kind: "text", text: String(text).slice(0, TEXT_MAX) }] }),
};

const PROMPT: ClaudeSpec = {
  def: {
    type: "claude.prompt",
    version: "1",
    family: "claude",
    label: { ru: "Промпт от Claude", uz: "Claude prompti", en: "Prompt by Claude" },
    inputs: [{ name: "brief", type: "text", optional: true }, CONTEXT],
    outputs: [{ name: "prompt", type: "text", sub: "prompt" }],
    params: {
      brief: BRIEF,
      /** What the prompt is for (a generation kind). */
      kind: { t: "enum", values: GEN_KINDS },
      /** The model the prompt is written for (a hint only: this Узел generates nothing). */
      forModel: { t: "string", max: 120, pattern: MODEL_ID },
      style: { t: "string", max: 300 },
      /** The prompt's language (default English: what generation models read best). */
      language: LANGUAGE,
      maxTokens: maxTokens(600),
    },
    main: ["brief", "kind", "maxTokens"],
    check: needsBrief,
  },
  task(ctx) {
    const q = ctx.params;
    const what = `${q.kind ? `a ${q.kind} generation model` : "a generation model"}${q.forModel ? ` (${q.forModel})` : ""}`;
    const instruction = [
      `Write one prompt for ${what}.`,
      `Brief: ${briefOf(ctx)}`,
      ...(q.style ? [`Style: ${q.style}`] : []),
      `Use the inputs as material. Answer with the prompt text only (no title, no quotes, no explanation), at most ${PROMPT_MAX} characters, in ${q.language ? LANG_NAME[q.language] ?? q.language : "English"}.`,
    ].join("\n");
    return { hook: "prompt", instruction, expect: "prompt", inputs: ctx.inputs.context || [] };
  },
  finish: (text) => ({ prompt: [{ kind: "text", sub: "prompt", text: plainAnswer(text, PROMPT_MAX) }] }),
};

const SCRIPT: ClaudeSpec = {
  def: {
    type: "claude.script",
    version: "1",
    family: "claude",
    label: { ru: "Текст от Claude", uz: "Claude matni", en: "Script by Claude" },
    inputs: [{ name: "brief", type: "text", optional: true }, CONTEXT],
    outputs: [{ name: "text", type: "text" }],
    params: {
      brief: BRIEF,
      /** text: a plain text (a voice-over, a caption, a post); script: numbered scenes, each with what is seen and said. */
      form: { t: "enum", values: ["text", "script"], default: "text" },
      language: LANGUAGE,
      maxTokens: maxTokens(2000),
    },
    main: ["brief", "form", "maxTokens"],
    check: needsBrief,
  },
  task(ctx) {
    const q = ctx.params;
    const instruction = [
      q.form === "script" ? "Write a video script: numbered scenes, each with what is seen and what is said." : "Write the text.",
      `Brief: ${briefOf(ctx)}`,
      `Use the inputs as material. Answer with the ${q.form === "script" ? "script" : "text"} only${q.language ? `, in ${LANG_NAME[q.language] ?? q.language}` : ""}.`,
    ].join("\n");
    return { hook: "script", instruction, expect: "text", inputs: ctx.inputs.context || [] };
  },
  finish: (text, ctx) => ({ text: [{ kind: "text", ...(ctx.params.form === "script" ? { sub: "script" } : {}), text: plainAnswer(text, TEXT_MAX) }] }),
};

const JUDGE: ClaudeSpec = {
  def: {
    type: "claude.judge",
    version: "1",
    family: "claude",
    label: { ru: "Проверка Claude", uz: "Claude tekshiruvi", en: "Claude checks" },
    inputs: [{ name: "frames", type: "image", list: true, multi: true }, CONTEXT],
    outputs: [{ name: "verdict", type: "verdict" }],
    params: {
      criteria: { t: "string", max: 2000, min: 1, required: true },
      maxTokens: maxTokens(800),
    },
    main: ["criteria", "maxTokens"],
  },
  task(ctx) {
    const frames = ctx.inputs.frames || [];
    if (!frames.length) throw new Error("no frames came to judge");
    const bad = frames.find((f) => !f.mediaId && !f.path);
    if (bad) throw new Error("a frame to judge is neither a project medium nor a rendered file");
    // the frames first: the context bound keeps them, a long context is what gets cut
    const picked = evenly(frames, JUDGE_MAX_FRAMES).map((f) => ({ kind: f.kind === "video" || f.kind === "motion" ? f.kind : "image", ...(f.mediaId ? { mediaId: f.mediaId } : {}), ...(f.path ? { path: f.path } : {}), ...(f.name ? { name: f.name } : {}), ...(f.contentId ? { contentId: f.contentId } : {}) }) as Item);
    const instruction = [
      `Judge the ${picked.length} frame(s) in the inputs against these criteria: ${ctx.params.criteria}`,
      `Answer with JSON only: {"pass": true or false, "notes": ["one short note per problem"]}, at most ${MAX_NOTES} notes, written in ${LANG_NAME[ctx.lang] ?? "Russian"}.`,
    ].join("\n");
    return { hook: "judge", instruction, expect: "verdict", inputs: [...picked, ...(ctx.inputs.context || [])] };
  },
  finish(text) {
    const v = verdictOf(text);
    const item: Item = { kind: "data", sub: "verdict", text: v.notes.join("\n").slice(0, TEXT_MAX), data: { pass: v.pass, notes: v.notes, at: Date.now(), ...(v.unparsed ? { unparsed: true } : {}) } };
    return { verdict: [item] };
  },
};

const SPECS: readonly ClaudeSpec[] = [HOOK, PROMPT, SCRIPT, JUDGE];

/** claude.hook (kept as it was, now with the cloud brain's money rule too). */
export const CLAUDE_HOOK: NodeDef = build(HOOK, false);
/** The Claude Узлы of part 3 (claude.hook is NODE_DEFS' own). */
export const CLAUDE_DEFS: readonly NodeDef[] = [build(PROMPT, false), build(SCRIPT, false), build(JUDGE, false)];

const PAID = new Map<string, NodeDef>(SPECS.map((s) => [`${s.def.type}@${s.def.version}`, build(s, true)]));

/** The paid twin of a Claude Узел while the cloud brain takes Claude's steps (models.ts lookupDef); undefined: not a Claude Узел. */
export const claudePaidDef = (type: string, version: string): NodeDef | undefined => PAID.get(`${type}@${version}`);
