/**
 * gargona.craft-report/1 — the one verdict format of «Взгляд мастера» (17, §6.6; plan 18, §4).
 * Generation checks, «Про», «Быстрый», «Авто», trends, Spiras, Hub and the marketplace all read it.
 *
 * Three layers (17, §6.1): defects (signals and rules; a critical one means "not ready" whatever
 * else), below-genre and template-ness (two axes of norm, §4.1), intent and craft (judge rubric).
 * There is deliberately no single overall number: dimensions get bands, an internal 0–100 score
 * and percentiles against a named reference; an overall score waits for the preference model
 * (§6.3, §19 #8). The validator rejects top-level score fields.
 *
 * Schema doc: src/craft/docs/craft-report.md. Pure TypeScript.
 */
import { CODES, DIMENSIONS, codeInfo, type Dimension, type NormStatus, type Origin, type Severity } from "./codes.js";

export const CRAFT_REPORT_SCHEMA = "gargona.craft-report/1" as const;
export const CRAFT_CORE_VERSION = "0.1.0";

export type { Dimension, NormStatus, Origin, Severity };
/** Where the confidence that it is bad comes from (17, §6.6). Not the same as measurement accuracy. */
export type Judgement = "signal-only" | "judge-confirmed" | "human-confirmed" | "unsure";
/** Reference data class (17, §6.4): A licensed corpus, B public videos (signals on device only),
 *  C the author's best works, D project references; "rough-norm" — our hypothesis threshold. */
export type ReferenceClass = "A" | "B" | "C" | "D" | "rough-norm";
export type Band = "genre-level" | "close" | "below-genre";

/** A frame area as fractions of the frame (0..1, origin top-left). */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A frame that shows the finding: a contact-sheet ref ("sheet-3#4") or a moment with an optional file. */
export type FrameRef = string | { t: number; ref?: string | null; file?: string | null };

export interface ReferenceNote {
  class: ReferenceClass;
  /** What it was compared with, in words («с чем сравнивали»). */
  text: string;
  corpus?: string | null;
  n?: number | null;
}

export interface Evidence {
  /** The measurement, in words an editor understands. */
  measured: string;
  value?: number | null;
  unit?: string | null;
  /** Two-sided band (17, §4.2): too little and too much are both findings. */
  threshold?: { low?: number | null; high?: number | null; status: NormStatus } | null;
  reference?: ReferenceNote | null;
  frames?: FrameRef[];
  /** More moments (seconds) that show it. */
  timecodes?: number[];
  detector?: { id: string; version: string } | null;
}

export interface Fix {
  label: string;
  by: "claude" | "user" | "engine";
  tool?: string | null;
  /** Applied without asking: only for objective defects (17, §5.13). */
  auto?: boolean;
  cost?: string | null;
  needs_reason?: boolean;
  /** «Это намеренно» may be remembered for the project or for the style (17, §6.7). */
  remember?: Array<"project" | "style">;
}

export interface Finding {
  id: string;
  dim: Dimension;
  /** "<code id>.<slug>", e.g. "M1.roles-same-speed" (codes.ts). */
  code: string;
  severity: Severity;
  /** [start, end] seconds in the target; null when the finding is about the whole thing. */
  time: [number, number] | null;
  region: Region | null;
  /** Motion layer ids (gargona.anim-map/1) or timeline clip ids. */
  layers: string[] | null;
  evidence: Evidence;
  /** Where the value came from, from the decision log («кривая из гайда по умолчанию»). */
  provenance: string | null;
  /** Why it is bad, in the language of an editor. */
  why: string;
  /** Accuracy of the measurement itself, 0..1. */
  measurement_confidence: number;
  judgement: Judgement;
  fixes: Fix[];
  /** Marked «Это намеренно» by the creator: kept for the record, ignored by gates and scores. */
  intentional?: { reason?: string | null; scope: "project" | "style" } | null;
}

export interface Percentile {
  /** 0..100 among the reference set. */
  value: number;
  /** Leave-one-out over the corpus (17, §6.3); a mean of percentiles is not a percentile. */
  method: "leave-one-out" | "empirical";
  n: number;
  interval?: [number, number] | null;
  /** What was ranked: a metric id, or "dimension-score". */
  of: string;
}

export interface ReferenceInfo {
  class: ReferenceClass;
  genre?: string | null;
  corpus?: string | null;
  n?: number | null;
  /** «С чем сравнивали», shown to the creator. */
  compared: string;
}

export interface DimensionResult {
  dim: Dimension;
  status: "measured" | "partial" | "not-measured" | "not-applicable";
  band: Band | null;
  /** 0..100: passed checks weighted by severity (minor 1, major 3), unsure left out (17, §6.3). Internal. */
  score?: number | null;
  /** Bootstrap interval of the score. */
  interval?: [number, number] | null;
  percentile?: Percentile | null;
  reference?: ReferenceInfo | null;
  checks: { passed: number; failed: number; unsure: number; skipped: number };
  findings: string[];
}

export interface Metric {
  id: string;
  dim: Dimension;
  value: number | null;
  unit?: string | null;
  band?: Band | null;
  percentile?: Percentile | null;
  reference?: ReferenceInfo | null;
}

export interface Gate {
  /** "defects" is always there; "auto-publish" (E1.12) and "gen-refund" (E1.3) come later. */
  id: string;
  status: "pass" | "fail" | "unknown";
  /** Findings that fail the gate. */
  blocking: string[];
  note?: string | null;
}

export interface Skipped {
  code: string;
  reason: "provenance" | "intent" | "not-implemented" | "no-input" | "short-form" | "error";
  note?: string | null;
}

/**
 * Notes of `no-input` skips whose material has nothing for the check: no sound to clip, no picture, no cut.
 * Not a gap of the check (unlike text the animation map cannot see): the panel may still say «Можно
 * публиковать» over them. signals/review.ts writes exactly these notes.
 */
export const NOTHING_TO_CHECK = { audio: "в файле нет звука", video: "в файле нет видео", cuts: "в файле нет склеек", platform: "площадка не указана: формат сверять не с чем" } as const;
export const nothingToCheck = (s: Skipped): boolean => s.reason === "no-input" && (Object.values(NOTHING_TO_CHECK) as string[]).includes(String(s.note ?? ""));

export type RubricAnswer = "yes" | "no" | "unsure";
export interface RubricItem {
  q: number;
  codes: string[];
  answer: RubricAnswer;
  /** Evidence for any answer; an answer without evidence counts as "unsure" (17, §6.8). */
  evidence: { text?: string | null; quote?: string | null; time?: [number, number] | null; frames?: FrameRef[] } | null;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  thinkingTokens?: number;
  usd?: number;
}

export interface JudgeRun {
  rubric: string;
  model: string;
  effort?: string | null;
  promptHash: string;
  /** A separate call without the session that made the video, or the same session (Claude Desktop
   *  over MCP: «упрощённая проверка», not calibrated for that configuration; 17, §8.2). */
  context: "separate" | "same-session";
  calibrated: boolean;
  answers: RubricItem[];
  raw?: string | null;
  usage?: Usage | null;
}

export interface Target {
  kind: "project" | "timeline" | "file" | "motion" | "generation" | "text";
  id?: string | null;
  path?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  hash?: string | null;
}

export interface CraftReport {
  schema: typeof CRAFT_REPORT_SCHEMA;
  id: string;
  createdAt: string;
  target: Target;
  depth: "quick" | "standard" | "deep";
  /** «только брак» is the default critic mode in «Про» (17, §7 p. 3). */
  mode: "defects-only" | "full";
  intent?: { genre?: string | null; platform?: string | null; style?: string | null; intentional?: string[] } | null;
  /** Origin of the material from the decision log; unknown for external videos (§4.3). */
  provenance: { known: boolean; shares?: Partial<Record<Origin, number>> | null };
  gates: Gate[];
  dimensions: DimensionResult[];
  findings: Finding[];
  metrics?: Metric[];
  skipped: Skipped[];
  judge?: JudgeRun | null;
  engine: { craftCore: string; detectors: Array<{ id: string; version: string }>; ffmpeg?: string | null };
  usage?: Usage | null;
  /** Reports are marked as automatic reviews (17, §19 #13). */
  automatic: true;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2, question: 3, unsure: 4 };
const SEVERITY_WEIGHT: Partial<Record<Severity, number>> = { critical: 3, major: 3, minor: 1 };

/** An empty report for a target; fill findings, then finalizeReport(). */
export function newReport(target: Target, o: { id?: string; depth?: CraftReport["depth"]; mode?: CraftReport["mode"]; provenanceKnown?: boolean; createdAt?: string } = {}): CraftReport {
  return {
    schema: CRAFT_REPORT_SCHEMA,
    id: o.id || `cr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: o.createdAt || new Date().toISOString(),
    target,
    depth: o.depth || "quick",
    mode: o.mode || "defects-only",
    intent: null,
    provenance: { known: !!o.provenanceKnown, shares: null },
    gates: [],
    dimensions: [],
    findings: [],
    metrics: [],
    skipped: [],
    judge: null,
    engine: { craftCore: CRAFT_CORE_VERSION, detectors: [] },
    usage: null,
    automatic: true,
  };
}

/** Does a finding count against gates and scores? Unsure and «намеренно» findings do not. */
export function counts(f: Finding): boolean {
  return f.severity !== "unsure" && f.judgement !== "unsure" && !f.intentional;
}

/**
 * Derived parts of a report from its findings and checks: the defects gate (a counted critical
 * finding fails it), per-dimension check counts and scores, findings sorted by severity then time,
 * judge answers without evidence turned into "unsure". `checked` lists codes that ran per dimension
 * (passed = ran without a counted finding).
 */
export function finalizeReport(r: CraftReport, checked: string[] = []): CraftReport {
  r.findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.time?.[0] ?? -1) - (b.time?.[0] ?? -1));
  if (r.judge) for (const a of r.judge.answers) if (a.answer !== "unsure" && !hasEvidence(a.evidence)) a.answer = "unsure";
  const blocking = r.findings.filter((f) => counts(f) && f.severity === "critical").map((f) => f.id);
  const defects: Gate = { id: "defects", status: blocking.length ? "fail" : checked.length || r.findings.length ? "pass" : "unknown", blocking, note: null };
  r.gates = [defects, ...r.gates.filter((g) => g.id !== "defects")];
  const byDim = new Map<Dimension, DimensionResult>();
  for (const d of r.dimensions) byDim.set(d.dim, d);
  const ran = new Map<Dimension, Set<string>>();
  for (const c of checked) {
    const info = codeInfo(c);
    if (!info) continue;
    if (!ran.has(info.dim)) ran.set(info.dim, new Set());
    ran.get(info.dim)!.add(info.id);
  }
  for (const dim of DIMENSIONS) {
    const fs = r.findings.filter((f) => f.dim === dim);
    const ids = ran.get(dim) || new Set<string>();
    if (!fs.length && !ids.size && !byDim.has(dim)) continue;
    const d = byDim.get(dim) || { dim, status: "measured", band: null, checks: { passed: 0, failed: 0, unsure: 0, skipped: 0 }, findings: [] };
    // Questions are decisions that may be intended: listed, but neither passed nor failed.
    const scored = fs.filter((f) => counts(f) && SEVERITY_WEIGHT[f.severity]);
    const failedIds = new Set(scored.map((f) => f.code.split(".")[0]));
    const passedIds = [...ids].filter((id) => !failedIds.has(id));
    d.findings = fs.map((f) => f.id);
    d.checks = {
      passed: passedIds.length,
      failed: failedIds.size,
      unsure: fs.filter((f) => !counts(f) && !f.intentional).length,
      skipped: r.skipped.filter((s) => codeInfo(s.code)?.dim === dim).length,
    };
    // Score inside the dimension (17, §6.3): severity-weighted share of passed checks (minor 1,
    // major 3), unsure left out. Internal and per dimension only; never summed across dimensions.
    const pass = passedIds.reduce((s, id) => s + (SEVERITY_WEIGHT[CODES[id].severity] || 1), 0);
    const fail = scored.reduce((s, f) => s + (SEVERITY_WEIGHT[f.severity] || 0), 0);
    d.score = pass + fail > 0 ? Math.round((100 * pass) / (pass + fail)) : (d.score ?? null);
    byDim.set(dim, d);
  }
  r.dimensions = DIMENSIONS.filter((x) => byDim.has(x)).map((x) => byDim.get(x)!);
  return r;
}

export function hasEvidence(e: RubricItem["evidence"]): boolean {
  return !!e && !!((e.text && e.text.trim()) || (e.quote && e.quote.trim()) || e.time || (e.frames && e.frames.length));
}

/** The code ids known to the registry (for tooling and docs). */
export function knownCodes(): string[] {
  return Object.keys(CODES);
}
