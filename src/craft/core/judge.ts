/**
 * Judge v1 (plan 18 E1.8; note 17 §6.8, §6.3, §6.5, §11): the semantic layer of «Взгляд мастера».
 *
 *   - the 12 questions of the rubric (RUBRIC_V1) answered as structured output (JUDGE_ANSWER_SCHEMA):
 *     yes / no / unsure with evidence for any answer;
 *   - one call through a `JudgeModel`: effort low, a separate call with a single user message (no
 *     session, no history, no tools); tests use a fake, the live caller wraps the Messages API;
 *   - a verdict cache keyed by content id + question + prompt version: an answered question is never
 *     asked again for the same material and the same prompt; a call asks only the rest, in shuffled order;
 *   - the images: contact sheets, packets of cuts (the last frame before and the first after, speech
 *     ±3 s; every cut the signals flagged and up to 10 random others) and crops of 768 px around
 *     findings with a region, trimmed until the estimate fits the review budget (REVIEW_COST_GATE);
 *   - the answers merged into the findings (17 §6.3: one code is one finding): a bad answer confirms
 *     the signal finding of that code or raises a new one (minor at most: the judge is not calibrated);
 *     a good answer refutes a style signal (it stops counting); unsure changes nothing. A malformed or
 *     missing answer is unsure, never a crash. Objective defects are never touched by the judge.
 *
 * Pure TypeScript: no network, no SDK.
 */
import { RUBRIC_V1, RUBRIC_VERSION, codeInfo, type Origin } from "./codes.js";
import { buildJudgeRequest, estimateRequest, judgeSystemPrompt, metricsText, usageCost, JUDGE_ANSWER_SCHEMA, OUTPUT_ASSUMPTION, REVIEW_COST_GATE, type ApiUsage, type JudgeImage, type JudgeModelId, type JudgePlan, type TokenEstimate } from "./cost.js";
import { makeFinding, severityFor } from "./findings.js";
import { finalizeReport, hasEvidence, type CraftReport, type Finding, type FrameRef, type Region, type RubricAnswer, type RubricItem, type Usage } from "./report.js";
import type { Cue } from "./text-signals.js";

export const JUDGE_V1 = "craft-judge/1";

// ---------------------------------------------------------------- the model

/** What one call returned: the text of the structured output (null when there was none) and usage. */
export interface JudgeReply {
  text: string | null;
  usage?: ApiUsage | null;
  stopReason?: string | null;
}

/**
 * The judge's model. `call` sends exactly the body it is given as one Messages API request and returns
 * the reply: no session, no history, no tools, no retries (a failed call is an unsure answer, not a
 * storm of calls). Fake in tests; the live one wraps fetch on the server with a key from the env.
 */
export interface JudgeModel {
  readonly model: JudgeModelId;
  call(body: Record<string, unknown>, o?: { signal?: AbortSignal }): Promise<JudgeReply>;
}

/** The reply of a Messages API response object: its text blocks joined, usage and stop reason. */
export function replyFromMessage(msg: unknown): JudgeReply {
  const m = msg && typeof msg === "object" ? (msg as Record<string, any>) : {};
  const text = Array.isArray(m.content) ? m.content.filter((c: any) => c && c.type === "text" && typeof c.text === "string").map((c: any) => c.text).join("") : null;
  return { text: text || null, usage: m.usage && typeof m.usage === "object" ? (m.usage as ApiUsage) : null, stopReason: typeof m.stop_reason === "string" ? m.stop_reason : null };
}

// ---------------------------------------------------------------- versions, hashing, order

/** 53-bit string hash (cyrb53), hex: stable across runtimes, not cryptographic. */
export function hash53(s: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** The prompt version: rubric, system prompt, answer schema, model and effort. Any change asks again. */
export function judgePromptVersion(model: JudgeModelId, effort: JudgePlan["effort"] = "low"): string {
  return `${JUDGE_V1}:${hash53([RUBRIC_VERSION, judgeSystemPrompt(), JSON.stringify(JUDGE_ANSWER_SCHEMA), model, effort].join("\u0000"))}`;
}

/** A content id for material without one of its own: a hash of what the judge is shown. */
export function judgeContentId(parts: Array<string | number | null | undefined>): string {
  return `c:${hash53(parts.map((p) => String(p ?? "")).join("\u0000"))}`;
}

function seeded(text: string): () => number {
  let h = parseInt(hash53(text).slice(-8), 16) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let x = h;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy, the same for the same seed (17 §6.8: the order of the questions is shuffled). */
export function seededShuffle<T>(xs: readonly T[], seed: string): T[] {
  const rnd = seeded(seed);
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- the verdict cache

export interface CachedVerdict {
  answer: RubricAnswer;
  evidence: RubricItem["evidence"];
}

/** Where answered questions are kept (memory here; a file or a table on the server). May be async. */
export interface VerdictCache {
  get(key: string): CachedVerdict | null | undefined | Promise<CachedVerdict | null | undefined>;
  set(key: string, v: CachedVerdict): void | Promise<void>;
}

export function verdictKey(contentId: string, q: number, promptVersion: string): string {
  return `${contentId}\u0000q${q}\u0000${promptVersion}`;
}

/** In-memory cache with a size cap (the oldest entry goes first). */
export class MemoryVerdictCache implements VerdictCache {
  private m = new Map<string, CachedVerdict>();
  constructor(readonly max = 10000) {}
  get(key: string): CachedVerdict | undefined {
    return this.m.get(key);
  }
  set(key: string, v: CachedVerdict): void {
    this.m.delete(key);
    this.m.set(key, v);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
  }
  get size(): number {
    return this.m.size;
  }
}

// ---------------------------------------------------------------- the images: sheets, cut packets, crops

/** Layout of judge v1 (17 §6.8): sheets of 3×2 frames in 512×288 tiles; a cut packet is the last frame
 *  before and the first after at 384×216 with speech ±3 s; crops from 768 px on the long side. */
export const JUDGE_V1_LAYOUT = { sheetGrid: [3, 2] as const, tile: [512, 288] as const, packet: [384, 216] as const, context: 3, randomCuts: 10, maxPackets: 20, crop: 768, keepCrops: 4, maxCrops: 6 } as const;

export interface JudgeFacts {
  duration: number;
  /** All cuts of the video, seconds. */
  cuts: number[];
  /** Cuts the signals flagged (a click, an off-beat or unmotivated cut): each gets a packet. */
  flaggedCuts?: number[];
  /** Places worth a closer look: findings with a region (text, hands, skin). */
  crops: Array<{ t: number; region: Region | null; why?: string | null }>;
  /** The frame's size, px (crops keep the region's proportions). */
  frame?: { width: number; height: number } | null;
  /** Speech as cues (packets quote ±3 s around their cut) or as plain text. */
  transcript: Cue[] | string;
  /** Signals as compact text (metricsText of the craft report). */
  metrics: string;
  brief?: string | null;
}

export interface JudgeV1Plan extends JudgePlan {
  /** Cuts that got a packet, in time order. */
  packets: Array<{ t: number; flagged: boolean }>;
  /** What was left out to stay in the budget. */
  trimmed: string[];
  cost: JudgeCost;
}

export interface JudgeCost {
  tokens: TokenEstimate;
  /** Estimated USD at effort low thinking: a cold cache (the first review in 5 min) and a warm one. */
  usd: { cold: number; warm: number };
  budget: number;
  /** The cold estimate fits the budget. */
  within: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (x: number) => x.toFixed(2).replace(".", ",");

function cueList(t: Cue[] | string): Cue[] {
  return typeof t === "string" ? [] : t.filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end));
}

/** The transcript the judge reads: cues with their times, or the plain text. */
export function transcriptText(t: Cue[] | string): string {
  if (typeof t === "string") return t;
  return t.map((c) => (Number.isFinite(c.start) ? `[${c.start.toFixed(1)}–${c.end.toFixed(1)}] ${c.text.replace(/\s+/g, " ").trim()}` : c.text)).join("\n");
}

/** Speech within ±3 s of a moment (cues that overlap the window). */
export function speechAround(t: Cue[] | string, at: number, k: number = JUDGE_V1_LAYOUT.context): string {
  return cueList(t)
    .filter((c) => c.end >= at - k && c.start <= at + k)
    .map((c) => c.text.replace(/\s+/g, " ").trim())
    .join(" ");
}

/** The cost of a plan at effort low: output scales with the number of questions asked. */
export function judgeCost(plan: JudgePlan, budget: number = REVIEW_COST_GATE.median): JudgeCost {
  const tokens = estimateRequest(plan);
  const asked = plan.questions?.length ?? RUBRIC_V1.length;
  const thinking = OUTPUT_ASSUMPTION.thinking[plan.effort === "high" ? "high" : plan.effort === "medium" ? "mid" : "low"];
  const output = Math.ceil((OUTPUT_ASSUMPTION.answers * asked) / RUBRIC_V1.length) + thinking;
  const usage = (cold: boolean): ApiUsage => ({
    input_tokens: tokens.fresh,
    output_tokens: output,
    cache_creation_input_tokens: cold ? tokens.cached : 0,
    cache_read_input_tokens: cold ? 0 : tokens.cached,
    cache_creation: cold ? { ephemeral_5m_input_tokens: plan.ttl === "5m" ? tokens.cached : 0, ephemeral_1h_input_tokens: plan.ttl === "1h" ? tokens.cached : 0 } : null,
  });
  const cold = usageCost(usage(true), plan.model).usd;
  const warm = usageCost(usage(false), plan.model).usd;
  return { tokens, usd: { cold, warm }, budget, within: cold <= budget };
}

function cropSize(region: Region | null, frame: JudgeFacts["frame"]): [number, number] {
  const L = JUDGE_V1_LAYOUT.crop;
  if (!region || !frame) return [L, L];
  const w = Math.max(1, region.w * frame.width);
  const h = Math.max(1, region.h * frame.height);
  return w >= h ? [L, Math.max(200, Math.round((L * h) / w))] : [Math.max(200, Math.round((L * w) / h)), L];
}

/**
 * The images and text of one judge v1 call. Sheets: 1 for ≤ 10 s, else 2, one more per minute past
 * two (≤ 4). Packets: every flagged cut, then up to 10 random others (seeded), ≤ 20 in all. Crops: the
 * regions of findings, ≤ 6, apart by ≥ 1 s. Trimmed in this order until the cold estimate fits the
 * budget: random packets, crops down to 4, flagged packets down to 10, crops, the extra sheets.
 */
export function planJudgeV1(f: JudgeFacts, o: { seed?: string; model?: JudgeModelId; effort?: JudgePlan["effort"]; ttl?: JudgePlan["ttl"]; maxTokens?: number; questions?: number[] | null; budget?: number } = {}): JudgeV1Plan {
  const L = JUDGE_V1_LAYOUT;
  const dur = Math.max(0, f.duration || 0);
  const per = L.sheetGrid[0] * L.sheetGrid[1];
  let sheets = Math.min(4, Math.max(dur <= 10 ? 1 : 2, Math.ceil(dur / 60)));
  const inside = (t: number) => Number.isFinite(t) && t > 0 && t < dur;
  const flaggedSet = [...new Set((f.flaggedCuts || []).filter(inside).map(r2))].sort((a, b) => a - b);
  const others = seededShuffle(
    [...new Set(f.cuts.filter(inside).map(r2))].filter((t) => !flaggedSet.includes(t)),
    `${o.seed ?? ""}:cuts`,
  );
  const flagged = flaggedSet.slice(0, L.maxPackets);
  const random = others.slice(0, Math.min(L.randomCuts, L.maxPackets - flagged.length));
  const cropsAll: Array<{ t: number; region: Region }> = [];
  for (const c of [...f.crops].sort((a, b) => a.t - b.t)) {
    if (!c.region || !Number.isFinite(c.t) || cropsAll.some((x) => Math.abs(x.t - c.t) < 1)) continue;
    cropsAll.push({ t: c.t, region: c.region });
  }
  const crops = cropsAll.slice(0, L.maxCrops);
  const trimmed: string[] = [];
  const build = (): JudgeV1Plan => {
    const images: JudgeImage[] = [];
    const n = sheets * per;
    for (let s = 0; s < sheets; s++) {
      const at = Array.from({ length: per }, (_, k) => r2(((s * per + k + 0.5) * dur) / n));
      images.push({ kind: "sheet", width: L.tile[0] * L.sheetGrid[0], height: L.tile[1] * L.sheetGrid[1], label: `Лист ${s + 1}: кадры ${s * per + 1}–${(s + 1) * per} по порядку, слева направо и сверху вниз: ${at.map((t) => `${fmt(t)} с`).join(", ")}`, at });
    }
    const packets = [...flagged.map((t) => ({ t, flagged: true })), ...random.map((t) => ({ t, flagged: false }))].sort((a, b) => a.t - b.t);
    const speech: string[] = [];
    packets.forEach((p, k) => {
      images.push({ kind: "cut", width: L.packet[0] * 2, height: L.packet[1], label: `Склейка ${k + 1} (${fmt(p.t)} с${p.flagged ? ", отмечена сигналами" : ""}): последний кадр до и первый после`, at: [r2(Math.max(0, p.t - 0.04)), r2(p.t + 0.02)] });
      const words = speechAround(f.transcript, p.t);
      speech.push(`Склейка ${k + 1} (${fmt(p.t)} с), речь ±${L.context} с: ${words ? `«${words}»` : "нет речи"}`);
    });
    crops.forEach((c, k) => {
      const [w, h] = cropSize(c.region, f.frame);
      images.push({ kind: "crop", width: w, height: h, label: `Фрагмент ${k + 1} кадра ${fmt(c.t)} с`, at: [r2(c.t)], region: c.region });
    });
    const transcript = [transcriptText(f.transcript), speech.length ? `\nРечь у склеек:\n${speech.join("\n")}` : ""].join("").trim();
    const plan: JudgePlan = { model: o.model ?? "claude-sonnet-5-5", effort: o.effort ?? "low", ttl: o.ttl ?? "5m", images, metrics: f.metrics, transcript, maxTokens: o.maxTokens ?? 8000, brief: f.brief ?? null, questions: o.questions ?? null };
    return { ...plan, packets, trimmed: [...trimmed], cost: judgeCost(plan, o.budget ?? REVIEW_COST_GATE.median) };
  };
  let p = build();
  const steps: Array<[() => boolean, () => void, string]> = [
    [() => random.length > 0, () => void random.pop(), "случайная склейка"],
    [() => crops.length > L.keepCrops, () => void crops.pop(), "фрагмент кадра"],
    [() => flagged.length > 10, () => void flagged.pop(), "отмеченная склейка"],
    [() => crops.length > 0, () => void crops.pop(), "фрагмент кадра"],
    [() => sheets > 1, () => void sheets--, "лист кадров"],
  ];
  for (const [can, drop, what] of steps) {
    while (!p.cost.within && can()) {
      drop();
      trimmed.push(what);
      p = build();
    }
  }
  return p;
}

/** Judge facts from a craft report: cuts flagged by findings at a cut (±0.1 s), crops from findings with a region. */
export function judgeFactsFromReport(r: CraftReport, o: { cuts: number[]; transcript: Cue[] | string; brief?: string | null; frame?: JudgeFacts["frame"] }): JudgeFacts {
  const duration = r.target.duration ?? Math.max(0, ...o.cuts, ...r.findings.map((f) => f.time?.[1] ?? 0));
  const flaggedCuts = o.cuts.filter((c) => r.findings.some((f) => (f.dim === "edit" || f.dim === "sound") && f.time && c >= f.time[0] - 0.1 && c <= f.time[1] + 0.1));
  const crops = r.findings.filter((f) => f.region && f.time).map((f) => ({ t: f.time![0], region: f.region, why: f.code }));
  const frame = o.frame ?? (r.target.width && r.target.height ? { width: r.target.width, height: r.target.height } : null);
  return { duration, cuts: o.cuts, flaggedCuts, crops, frame, transcript: o.transcript, metrics: metricsText(r), brief: o.brief ?? null };
}

// ---------------------------------------------------------------- reading the answer

export interface JudgeParse {
  items: RubricItem[];
  /** What was wrong with the answer (empty when it was clean). */
  problems: string[];
}

const clip = (s: unknown, n: number): string | null => (typeof s === "string" && s.trim() ? s.trim().slice(0, n) : null);
const rubricOf = (q: number) => RUBRIC_V1.find((r) => r.q === q)!;
const unsure = (q: number): RubricItem => ({ q, codes: [...rubricOf(q).codes], answer: "unsure", evidence: null });

/**
 * The judge's answer for the asked questions. Not JSON, another rubric, or not the schema's shape:
 * every asked question is unsure. A question answered twice differently, not answered, or answered
 * without evidence: unsure. Answers to questions not asked are ignored. Never throws.
 */
export function parseJudgeV1(raw: unknown, asked: number[], o: { duration?: number | null } = {}): JudgeParse {
  const problems: string[] = [];
  const all = (why: string): JudgeParse => ({ items: asked.map(unsure), problems: [why] });
  let v: any = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch (e) {
      return all(`ответ не JSON: ${String((e as Error).message).slice(0, 80)}`);
    }
  }
  if (raw == null) return all("ответа нет");
  if (!v || typeof v !== "object" || Array.isArray(v)) return all("ответ не объект");
  if (v.rubric !== RUBRIC_VERSION) return all(`рубрика ${JSON.stringify(v.rubric)} вместо ${RUBRIC_VERSION}`);
  if (!Array.isArray(v.answers)) return all("нет списка answers");
  const got = new Map<number, RubricItem | "conflict">();
  const dur = o.duration && o.duration > 0 ? o.duration : null;
  for (const a of v.answers) {
    if (!a || typeof a !== "object") {
      problems.push("ответ не объект");
      continue;
    }
    const q = a.q;
    if (!Number.isInteger(q) || !asked.includes(q)) {
      if (!Number.isInteger(q) || !RUBRIC_V1.some((r) => r.q === q)) problems.push(`неизвестный вопрос ${JSON.stringify(q)}`);
      continue;
    }
    if (!["yes", "no", "unsure"].includes(a.answer)) {
      problems.push(`вопрос ${q}: ответ ${JSON.stringify(a.answer)}`);
      got.set(q, "conflict");
      continue;
    }
    const e = a.evidence && typeof a.evidence === "object" ? a.evidence : {};
    let time: [number, number] | null = null;
    if (typeof e.start === "number" && Number.isFinite(e.start)) {
      const end = typeof e.end === "number" && Number.isFinite(e.end) ? e.end : e.start;
      if (e.start >= 0 && end >= e.start && (!dur || end <= dur + 0.5)) time = [e.start, end];
      else problems.push(`вопрос ${q}: время ${e.start}–${end} вне ролика`);
    }
    const frames: FrameRef[] = Array.isArray(e.frames) ? e.frames.filter((x: unknown) => typeof x === "string" && x.trim()).slice(0, 8).map((x: string) => x.trim().slice(0, 60)) : [];
    const evidence: RubricItem["evidence"] = { text: clip(e.text, 600), quote: clip(e.quote, 300), time, frames };
    const item: RubricItem = { q, codes: [...rubricOf(q).codes], answer: a.answer, evidence };
    if (item.answer !== "unsure" && !hasEvidence(evidence)) {
      problems.push(`вопрос ${q}: ответ без доказательства`);
      item.answer = "unsure";
    }
    const prev = got.get(q);
    if (prev === undefined) got.set(q, item);
    else if (prev !== "conflict" && prev.answer !== item.answer) {
      problems.push(`вопрос ${q}: два разных ответа`);
      got.set(q, "conflict");
    }
  }
  const items = asked.map((q) => {
    const x = got.get(q);
    if (x === undefined) problems.push(`вопрос ${q}: нет ответа`);
    return x && x !== "conflict" ? x : unsure(q);
  });
  return { items, problems };
}

// ---------------------------------------------------------------- merging into the findings

/** Slugs of findings the judge raises by itself, per question. */
export const JUDGE_SLUGS: Readonly<Record<number, string>> = {
  1: "no-main-idea",
  2: "no-turn",
  3: "no-peak",
  4: "weak-ending",
  5: "hook-unkept",
  6: "no-author-layer",
  7: "unmotivated-cut",
  8: "literal-broll",
  9: "light-mismatch",
  10: "composition-without-reason",
  11: "cuttable-phrases",
  12: "unnatural-speech",
};

/** Is this answer the bad one (17 §6.8: questions 7, 8, 9 and 11 are phrased so that «yes» is bad)? */
export function badAnswer(it: RubricItem): boolean {
  const r = rubricOf(it.q);
  return it.answer !== "unsure" && (r.negative ? it.answer === "yes" : it.answer === "no");
}

function judgeWords(it: RubricItem): string {
  const e = it.evidence || {};
  return [e.text, e.quote ? `«${e.quote}»` : null].filter(Boolean).join(" ") || "без пояснения";
}

const RANK = ["critical", "major", "minor", "question", "unsure"] as const;
const capMinor = (s: Finding["severity"]): Finding["severity"] => (RANK.indexOf(s) < RANK.indexOf("minor") ? "minor" : s);

export interface JudgeMergeResult {
  /** Finding ids the judge confirmed, refuted, or raised. */
  confirmed: string[];
  refuted: string[];
  raised: string[];
}

/**
 * The judge's answers into a report (17 §6.3: one code, one finding). Writes `report.judge`, adjusts
 * findings, records the answered codes as checks and finalizes the report again.
 */
export function mergeJudgeV1(r: CraftReport, items: RubricItem[], run: { model: JudgeModelId; effort: JudgePlan["effort"]; promptVersion: string; raw?: string | null; usage?: Usage | null; origin?: Origin | null }): JudgeMergeResult {
  const res: JudgeMergeResult = { confirmed: [], refuted: [], raised: [] };
  const origin = run.origin ?? null;
  const answered: string[] = [];
  const byQ = [...items].sort((a, b) => a.q - b.q);
  for (const it of byQ) {
    if (it.answer === "unsure") continue;
    const rq = rubricOf(it.q);
    for (const c of rq.codes) {
      const id = `${c}.judge-q${it.q}`;
      answered.push(id);
      if (!r.engine.detectors.some((d) => d.id === id)) r.engine.detectors.push({ id, version: run.promptVersion });
    }
    const words = judgeWords(it);
    // signal findings of the question's codes; objective defects are the signals' business
    const signal = r.findings.filter((f) => rq.codes.includes(f.code.split(".")[0]) && !codeInfo(f.code)?.defect && !f.intentional && !f.evidence.detector?.id.startsWith("judge."));
    if (badAnswer(it)) {
      if (signal.length) {
        for (const f of signal) {
          f.judgement = "judge-confirmed";
          // a low-confidence signal the judge confirms takes its code's severity, «minor» at most
          if (f.severity === "unsure") f.severity = capMinor(severityFor(f.code, origin) ?? "minor");
          if (!f.evidence.measured.includes(`судья (вопрос ${it.q})`)) f.evidence.measured = `${f.evidence.measured}; судья (вопрос ${it.q}): ${words}`;
          res.confirmed.push(f.id);
        }
        continue;
      }
      const code = `${rq.codes[0]}.${JUDGE_SLUGS[it.q]}`;
      const e = it.evidence || {};
      const f = makeFinding(`j${it.q}`, code, { time: e.time ?? null, measured: `Судья, вопрос ${it.q} («${rq.text}»): ${it.answer === "yes" ? "да" : "нет"}. ${words}`, confidence: 0.7 }, { origin, detector: { id: `judge.q${it.q}`, version: run.promptVersion }, frames: e.frames?.length ? e.frames : undefined });
      if (!f) continue;
      // an uncalibrated judge raises «minor» at most (17 §6.5)
      f.severity = capMinor(f.severity);
      f.judgement = "judge-confirmed";
      f.evidence.reference = { class: "rough-norm", text: `судья v1 (${RUBRIC_VERSION}), не откалиброван: мнение с доказательством, не измерение` };
      r.findings = r.findings.filter((x) => x.id !== f.id);
      r.findings.push(f);
      res.raised.push(f.id);
    } else {
      for (const f of signal) {
        f.judgement = "unsure";
        f.severity = "unsure";
        if (!f.evidence.measured.includes(`судья (вопрос ${it.q})`)) f.evidence.measured = `${f.evidence.measured}; судья (вопрос ${it.q}) не согласен: ${words}`;
        res.refuted.push(f.id);
      }
    }
  }
  r.judge = { rubric: RUBRIC_VERSION, model: run.model, effort: run.effort, promptHash: run.promptVersion, context: "separate", calibrated: false, answers: byQ, raw: run.raw ? run.raw.slice(0, 8000) : null, usage: run.usage ?? null };
  finalizeReport(r, [...new Set([...r.engine.detectors.map((d) => d.id), ...answered])]);
  return res;
}

// ---------------------------------------------------------------- one review

export interface JudgeV1Result {
  report: CraftReport;
  /** Whether the model was called (false when every answer came from the cache). */
  called: boolean;
  asked: number[];
  fromCache: number[];
  plan: JudgeV1Plan | null;
  problems: string[];
  merge: JudgeMergeResult;
  /** Estimated (plan) and measured (usage of the reply) USD of this review. */
  cost: { estimate: JudgeCost | null; measured: number | null };
}

/**
 * One judge v1 review of a report: answers from the cache where there are any, one call for the rest
 * (in shuffled order), the answers cached and merged. `render` fills the plan's images with JPEG data
 * (the live path); without it the request carries size placeholders (dry runs, tests).
 */
export async function runJudgeV1(o: {
  report: CraftReport;
  facts: JudgeFacts;
  model: JudgeModel;
  contentId: string;
  cache?: VerdictCache | null;
  origin?: Origin | null;
  effort?: JudgePlan["effort"];
  ttl?: JudgePlan["ttl"];
  budget?: number;
  render?: (plan: JudgeV1Plan) => Promise<JudgeImage[]>;
  signal?: AbortSignal;
}): Promise<JudgeV1Result> {
  const effort = o.effort ?? "low";
  const pv = judgePromptVersion(o.model.model, effort);
  const cached: RubricItem[] = [];
  for (const r of RUBRIC_V1) {
    let v: CachedVerdict | null | undefined = null;
    try {
      v = o.cache ? await o.cache.get(verdictKey(o.contentId, r.q, pv)) : null;
    } catch {
      v = null;
    }
    if (v && (v.answer === "yes" || v.answer === "no") && hasEvidence(v.evidence)) cached.push({ q: r.q, codes: [...r.codes], answer: v.answer, evidence: v.evidence });
  }
  const asked = seededShuffle(
    RUBRIC_V1.map((r) => r.q).filter((q) => !cached.some((c) => c.q === q)),
    `${o.contentId}:${pv}`,
  );
  const problems: string[] = [];
  let plan: JudgeV1Plan | null = null;
  let raw: string | null = null;
  let usage: Usage | null = null;
  let measured: number | null = null;
  let fresh: RubricItem[] = [];
  if (asked.length) {
    plan = planJudgeV1(o.facts, { seed: o.contentId, model: o.model.model, effort, ttl: o.ttl, questions: asked, budget: o.budget });
    if (o.render) plan.images = await o.render(plan);
    const body = buildJudgeRequest(plan);
    let reply: JudgeReply | null = null;
    try {
      reply = await o.model.call(body, { signal: o.signal });
    } catch (e) {
      problems.push(`вызов не удался: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    }
    raw = reply?.text ?? null;
    if (reply?.stopReason === "max_tokens") problems.push("ответ обрезан (max_tokens)");
    const parsed = parseJudgeV1(raw, asked, { duration: o.facts.duration });
    problems.push(...parsed.problems);
    fresh = parsed.items;
    if (reply?.usage) {
      measured = usageCost(reply.usage, o.model.model).usd;
      usage = { inputTokens: reply.usage.input_tokens, outputTokens: reply.usage.output_tokens, cacheReadTokens: reply.usage.cache_read_input_tokens ?? 0, usd: measured };
    }
    for (const it of fresh) {
      if ((it.answer === "yes" || it.answer === "no") && hasEvidence(it.evidence) && o.cache) {
        try {
          await o.cache.set(verdictKey(o.contentId, it.q, pv), { answer: it.answer, evidence: it.evidence });
        } catch {
          problems.push(`кэш: вердикт вопроса ${it.q} не сохранён`);
        }
      }
    }
  }
  const merge = mergeJudgeV1(o.report, [...cached, ...fresh], { model: o.model.model, effort, promptVersion: pv, raw, usage, origin: o.origin });
  return { report: o.report, called: asked.length > 0, asked, fromCache: cached.map((c) => c.q), plan, problems, merge, cost: { estimate: plan?.cost ?? null, measured } };
}

