/**
 * Validator of gargona.craft-report/1. Checks the shape and the rules of note 17 that a report must
 * keep wherever it was made (desktop, cloud judge, Hub):
 *  - no single overall number at the top (§6.3, §19 #8);
 *  - codes from the registry, "<id>.<slug>";
 *  - "critical" only for objective defects and platform rules (§4.7); auto-fixes only for defects
 *    (§5.13), never on a question or an unsure finding;
 *  - external material (provenance unknown): style findings no higher than "minor" (§4.3, §6.5);
 *  - judgement "unsure" ⇒ severity "unsure"; judge answers need evidence (§6.8);
 *  - the defects gate fails exactly when a counted critical finding exists (§6.1);
 *  - a percentile names its reference set and n.
 * Pure TypeScript; returns problems instead of throwing.
 */
import { DIMENSIONS, parseCode, type Dimension } from "./codes.js";
import { CRAFT_REPORT_SCHEMA, counts, hasEvidence, type CraftReport, type Finding } from "./report.js";

export interface Problem {
  path: string;
  message: string;
}
export interface ValidateOptions {
  /** Accept codes whose id is not in the registry yet (format still checked). */
  allowUnknownCodes?: boolean;
}

const SEVERITIES = ["critical", "major", "minor", "question", "unsure"];
const JUDGEMENTS = ["signal-only", "judge-confirmed", "human-confirmed", "unsure"];
const REF_CLASSES = ["A", "B", "C", "D", "rough-norm"];
const BANDS = ["genre-level", "close", "below-genre"];
const NORMS = ["rough-norm", "corpus-norm", "rule"];
const TOP_KEYS = new Set(["schema", "id", "createdAt", "target", "depth", "mode", "intent", "provenance", "gates", "dimensions", "findings", "metrics", "skipped", "judge", "engine", "usage", "automatic"]);
/** Fields that would turn the report into one number (17, §6.3). */
const FORBIDDEN_TOP = ["score", "overall", "overallScore", "total", "craftScore", "rating", "grade", "percentile", "rank"];

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

export function validateReport(input: unknown, o: ValidateOptions = {}): { ok: boolean; problems: Problem[]; warnings: Problem[] } {
  const problems: Problem[] = [];
  const warnings: Problem[] = [];
  const bad = (path: string, message: string) => problems.push({ path, message });
  const warn = (path: string, message: string) => warnings.push({ path, message });
  if (!isObj(input)) {
    bad("", "report must be an object");
    return { ok: false, problems, warnings };
  }
  const r = input as Partial<CraftReport> & Record<string, any>;
  if (r.schema !== CRAFT_REPORT_SCHEMA) bad("schema", `must be "${CRAFT_REPORT_SCHEMA}"`);
  for (const k of FORBIDDEN_TOP) if (k in r) bad(k, "no single overall number in a craft report (17, §6.3): bands and percentiles live per dimension");
  for (const k of Object.keys(r)) if (!TOP_KEYS.has(k) && !FORBIDDEN_TOP.includes(k)) warn(k, "unknown field");
  if (!isStr(r.id)) bad("id", "required string");
  if (!isStr(r.createdAt) || Number.isNaN(Date.parse(r.createdAt))) bad("createdAt", "ISO date required");
  if (!isObj(r.target) || !["project", "timeline", "file", "motion", "generation", "text"].includes(r.target.kind)) bad("target.kind", "project | timeline | file | motion | generation | text");
  else for (const k of ["duration", "width", "height", "fps"] as const) if (r.target[k] != null && !(isNum(r.target[k]) && r.target[k]! >= 0)) bad(`target.${k}`, "non-negative number or null");
  if (!["quick", "standard", "deep"].includes(r.depth as string)) bad("depth", "quick | standard | deep");
  if (!["defects-only", "full"].includes(r.mode as string)) bad("mode", "defects-only | full");
  if (r.automatic !== true) bad("automatic", "reports are marked as automatic reviews (17, §19 #13): must be true");
  if (!isObj(r.provenance) || typeof r.provenance.known !== "boolean") bad("provenance.known", "boolean required");
  if (!isObj(r.engine) || !isStr(r.engine.craftCore) || !Array.isArray(r.engine.detectors)) bad("engine", "{ craftCore, detectors[] } required");

  // ---- findings
  const ids = new Set<string>();
  const findings: Finding[] = Array.isArray(r.findings) ? (r.findings as Finding[]) : [];
  if (!Array.isArray(r.findings)) bad("findings", "array required");
  const known = r.provenance && r.provenance.known === true;
  const duration = isObj(r.target) && isNum(r.target.duration) ? r.target.duration : null;
  findings.forEach((f, i) => {
    const p = `findings[${i}]`;
    if (!isObj(f)) return bad(p, "object required");
    if (!isStr(f.id)) bad(`${p}.id`, "required string");
    else if (ids.has(f.id)) bad(`${p}.id`, `duplicate id ${f.id}`);
    else ids.add(f.id);
    if (!DIMENSIONS.includes(f.dim)) bad(`${p}.dim`, `one of ${DIMENSIONS.join(", ")}`);
    const pc = parseCode(f.code);
    if (!pc) bad(`${p}.code`, `"<id>.<slug>" like "Z6.clipping" (got ${JSON.stringify(f.code)})`);
    else if (!pc.info && !o.allowUnknownCodes) bad(`${p}.code`, `unknown code id ${pc.id}`);
    else if (pc.info && pc.info.dim !== f.dim) warn(`${p}.dim`, `${pc.id} belongs to ${pc.info.dim}`);
    if (!SEVERITIES.includes(f.severity)) bad(`${p}.severity`, SEVERITIES.join(" | "));
    if (!JUDGEMENTS.includes(f.judgement)) bad(`${p}.judgement`, JUDGEMENTS.join(" | "));
    if (f.judgement === "unsure" && f.severity !== "unsure") bad(`${p}.severity`, 'judgement "unsure" means severity "unsure" (17, §4.7)');
    const info = pc?.info;
    if (info && f.severity === "critical" && !(info.defect || info.norm === "rule")) bad(`${p}.severity`, `"critical" is for objective defects and platform rules (17, §4.7); ${info.id} is style`);
    if (info && !known && !info.defect && (f.severity === "critical" || f.severity === "major")) bad(`${p}.severity`, "material of unknown origin: style findings no higher than minor (17, §4.3, §6.5)");
    if (f.time !== null) {
      if (!Array.isArray(f.time) || f.time.length !== 2 || !isNum(f.time[0]) || !isNum(f.time[1]) || f.time[0] < 0 || f.time[1] < f.time[0]) bad(`${p}.time`, "[start, end] seconds with 0 ≤ start ≤ end, or null");
      else if (duration != null && f.time[0] > duration + 0.5) bad(`${p}.time`, `starts after the target ends (${duration} s)`);
    }
    if (f.region !== null) {
      const g = f.region as any;
      if (!isObj(g) || ![g.x, g.y, g.w, g.h].every(isNum) || g.x < 0 || g.y < 0 || g.w < 0 || g.h < 0 || g.x + g.w > 1.0001 || g.y + g.h > 1.0001) bad(`${p}.region`, "{x, y, w, h} as fractions of the frame (0..1), or null");
    }
    if (f.layers !== null && !(Array.isArray(f.layers) && f.layers.every(isStr))) bad(`${p}.layers`, "array of layer ids or null");
    if (!isNum(f.measurement_confidence) || f.measurement_confidence < 0 || f.measurement_confidence > 1) bad(`${p}.measurement_confidence`, "number 0..1");
    if (!isStr(f.why)) bad(`${p}.why`, "say why it is bad, in words");
    if (f.provenance !== null && typeof f.provenance !== "string") bad(`${p}.provenance`, "string or null");
    const e = f.evidence as any;
    if (!isObj(e) || !isStr(e.measured)) bad(`${p}.evidence.measured`, "the measurement in words is required");
    else {
      if (e.threshold != null && (!isObj(e.threshold) || !NORMS.includes(e.threshold.status))) bad(`${p}.evidence.threshold.status`, NORMS.join(" | "));
      if (e.reference != null && (!isObj(e.reference) || !REF_CLASSES.includes(e.reference.class) || !isStr(e.reference.text))) bad(`${p}.evidence.reference`, `{ class: ${REF_CLASSES.join("|")}, text }`);
      if (e.frames != null && !(Array.isArray(e.frames) && e.frames.every((x: any) => isStr(x) || (isObj(x) && isNum(x.t) && x.t >= 0)))) bad(`${p}.evidence.frames`, 'refs like "sheet-3#4" or { t, file? }');
      if (e.timecodes != null && !(Array.isArray(e.timecodes) && e.timecodes.every((x: any) => isNum(x) && x >= 0))) bad(`${p}.evidence.timecodes`, "seconds");
    }
    if (!Array.isArray(f.fixes)) bad(`${p}.fixes`, "array required (may be empty)");
    else
      f.fixes.forEach((x, j) => {
        if (!isObj(x) || !isStr(x.label) || !["claude", "user", "engine"].includes(x.by)) bad(`${p}.fixes[${j}]`, "{ label, by: claude | user | engine }");
        else if (x.auto && info && !info.defect) bad(`${p}.fixes[${j}].auto`, `auto-fix only for objective defects (17, §5.13); ${info.id} is not one`);
        else if (x.auto && (f.severity === "question" || f.severity === "unsure")) bad(`${p}.fixes[${j}].auto`, `no auto-fix on a "${f.severity}" finding: a question may be intended, an unsure one is not established (17, §4.7)`);
        if (isObj(x) && x.remember != null && !(Array.isArray(x.remember) && x.remember.every((s: any) => s === "project" || s === "style"))) bad(`${p}.fixes[${j}].remember`, '["project"] | ["style"] | both');
      });
    if (f.intentional != null && (!isObj(f.intentional) || !["project", "style"].includes(f.intentional.scope))) bad(`${p}.intentional`, "{ scope: project | style, reason? }");
  });

  // ---- gates
  const gates = Array.isArray(r.gates) ? r.gates : [];
  if (!Array.isArray(r.gates)) bad("gates", "array required");
  const defects = gates.find((g) => isObj(g) && g.id === "defects");
  if (!defects) bad("gates", 'the "defects" gate is required');
  gates.forEach((g, i) => {
    if (!isObj(g) || !isStr(g.id) || !["pass", "fail", "unknown"].includes(g.status) || !Array.isArray(g.blocking)) return bad(`gates[${i}]`, "{ id, status: pass | fail | unknown, blocking[] }");
    for (const b of g.blocking) if (!ids.has(b)) bad(`gates[${i}].blocking`, `unknown finding ${b}`);
    if (g.status === "fail" && !g.blocking.length) bad(`gates[${i}]`, "a failed gate names the findings that fail it");
  });
  if (defects && isObj(defects)) {
    const critical = findings.filter((f) => isObj(f) && f.severity === "critical" && counts(f)).map((f) => f.id);
    if (critical.length && defects.status !== "fail") bad("gates.defects", `critical findings ${critical.join(", ")} mean "fail" (17, §6.1)`);
    if (!critical.length && defects.status === "fail") bad("gates.defects", "fails without a counted critical finding");
    for (const c of critical) if (Array.isArray(defects.blocking) && !defects.blocking.includes(c)) bad("gates.defects.blocking", `missing ${c}`);
  }

  // ---- dimensions and metrics
  const seen = new Set<Dimension>();
  const dims = Array.isArray(r.dimensions) ? r.dimensions : [];
  if (!Array.isArray(r.dimensions)) bad("dimensions", "array required");
  dims.forEach((d, i) => {
    const p = `dimensions[${i}]`;
    if (!isObj(d) || !DIMENSIONS.includes(d.dim)) return bad(`${p}.dim`, `one of ${DIMENSIONS.join(", ")}`);
    if (seen.has(d.dim)) bad(`${p}.dim`, `duplicate ${d.dim}`);
    seen.add(d.dim);
    if (!["measured", "partial", "not-measured", "not-applicable"].includes(d.status)) bad(`${p}.status`, "measured | partial | not-measured | not-applicable");
    if (d.band !== null && !BANDS.includes(d.band as string)) bad(`${p}.band`, `${BANDS.join(" | ")} or null`);
    if (d.score != null && !(isNum(d.score) && d.score >= 0 && d.score <= 100)) bad(`${p}.score`, "0..100 or null");
    if (d.interval != null && !(Array.isArray(d.interval) && d.interval.length === 2 && d.interval.every(isNum) && d.interval[0] <= d.interval[1])) bad(`${p}.interval`, "[low, high]");
    checkPercentile(`${p}.percentile`, d.percentile, d.reference, bad);
    if (d.reference != null && (!isObj(d.reference) || !REF_CLASSES.includes(d.reference.class) || !isStr(d.reference.compared))) bad(`${p}.reference`, "{ class, compared } («с чем сравнивали»)");
    if (d.band && d.band !== "genre-level" && !d.reference) warn(`${p}.band`, "a band below genre level should say what it was compared with");
    if (!isObj(d.checks) || !["passed", "failed", "unsure", "skipped"].every((k) => isNum((d.checks as any)[k]) && (d.checks as any)[k] >= 0)) bad(`${p}.checks`, "{ passed, failed, unsure, skipped } counts");
    if (!Array.isArray(d.findings)) bad(`${p}.findings`, "array of finding ids");
    else for (const id of d.findings) if (!ids.has(id)) bad(`${p}.findings`, `unknown finding ${id}`);
  });
  (Array.isArray(r.metrics) ? r.metrics : []).forEach((m, i) => {
    const p = `metrics[${i}]`;
    if (!isObj(m) || !isStr(m.id) || !DIMENSIONS.includes(m.dim)) return bad(p, "{ id, dim, value }");
    if (m.value !== null && !isNum(m.value)) bad(`${p}.value`, "number or null");
    checkPercentile(`${p}.percentile`, m.percentile, m.reference, bad);
  });
  (Array.isArray(r.skipped) ? r.skipped : []).forEach((s, i) => {
    if (!isObj(s) || !isStr(s.code) || !["provenance", "intent", "not-implemented", "no-input", "short-form", "error"].includes(s.reason)) bad(`skipped[${i}]`, "{ code, reason }");
  });
  if (!Array.isArray(r.skipped)) bad("skipped", "array required");

  // ---- judge
  if (r.judge != null) {
    const j = r.judge as any;
    if (!isObj(j) || !isStr(j.rubric) || !isStr(j.model) || !isStr(j.promptHash) || !["separate", "same-session"].includes(j.context) || typeof j.calibrated !== "boolean") bad("judge", "{ rubric, model, promptHash, context: separate | same-session, calibrated, answers[] }");
    else {
      if (j.context === "same-session" && j.calibrated) bad("judge.calibrated", "a same-session check is not calibrated (17, §8.2)");
      const qs = new Set<number>();
      (Array.isArray(j.answers) ? j.answers : []).forEach((a: any, i: number) => {
        const p = `judge.answers[${i}]`;
        if (!isObj(a) || !Number.isInteger(a.q) || a.q < 1 || !["yes", "no", "unsure"].includes(a.answer)) return bad(p, "{ q, codes[], answer: yes | no | unsure, evidence }");
        if (qs.has(a.q)) bad(`${p}.q`, `question ${a.q} answered twice`);
        qs.add(a.q);
        if (a.answer !== "unsure" && !hasEvidence(a.evidence)) bad(`${p}.evidence`, "an answer without evidence is \"unsure\" (17, §6.8)");
        if (!Array.isArray(a.codes) || !a.codes.every(isStr)) bad(`${p}.codes`, "code ids");
      });
      if (!Array.isArray(j.answers)) bad("judge.answers", "array required");
    }
  }
  return { ok: problems.length === 0, problems, warnings };
}

function checkPercentile(path: string, p: any, ref: any, bad: (path: string, m: string) => void) {
  if (p == null) return;
  if (!isObj(p) || !isNum(p.value) || p.value < 0 || p.value > 100 || !["leave-one-out", "empirical"].includes(p.method) || !Number.isInteger(p.n) || p.n < 1 || !isStr(p.of)) {
    bad(path, "{ value 0..100, method: leave-one-out | empirical, n ≥ 1, of }");
    return;
  }
  if (p.interval != null && !(Array.isArray(p.interval) && p.interval.length === 2 && p.interval.every(isNum))) bad(`${path}.interval`, "[low, high]");
  if (!isObj(ref) || !isStr(ref.compared)) bad(path, "a percentile needs the reference it was ranked against («с чем сравнивали»)");
}

/** Throws with every problem listed (for tools that must not pass a bad report on). */
export function assertReport(input: unknown, o: ValidateOptions = {}): CraftReport {
  const v = validateReport(input, o);
  if (!v.ok) throw new Error(`invalid ${CRAFT_REPORT_SCHEMA}:\n${v.problems.map((p) => `  ${p.path || "(root)"}: ${p.message}`).join("\n")}`);
  return input as CraftReport;
}
