/**
 * Accuracy of the defect signals (plan 18 E1.4 «точность по разметке», E1.5; note 17 §10.3, §13) and the
 * codes report for G4 (week 6). Pure TypeScript, no network:
 *
 *   scoreLabelled(key, labels, detector)   the 40 labelled pairs (gargona.craft-label-key/1 + the labellers'
 *                                          gargona.craft-labels/1): the judge against the pair's truth and
 *                                          against the people's majority, whether people see the injected
 *                                          defect at all, per stage-0 code, with Wilson intervals
 *   detectorAnswers(key, run)              the judge's answer per labelled item from a minimal-pair run
 *                                          (node test/craft-pairs.mjs --json run.json)
 *   scoreRefunds(cases)                    auto-refund decisions checked by people (≥ 100 cases, ≥ 85 %,
 *                                          lower bound ≥ 78 %), shadow cases included (the refunds the policy
 *                                          held back), and the metric codes the cases enable
 *   refundPolicy(...)                      the RefundPolicy the gateway may load: per metric code its precision
 *                                          from people-checked cases, or (black and frozen frames) from the
 *                                          held-out D1/D2 pairs once people agree
 *   codesReport({ pairs, accuracy, refunds })   gargona.craft-codes-report/1 for the G4 meeting, with the
 *                                          readiness of its inputs (the 40-pair key, three labellers, the
 *                                          held-out extended run, ≥ 100 cases)
 *   refundPolicyFromCases(cases)           gargona.craft-refund-policy/1: the gateway's GET /admin/checks/cases
 *                                          per code (sent and shadow apart), the ≥ 30-case rule and the
 *                                          recommended GATEWAY_REFUND_METRICS line (scripts/craft/refund-policy.mjs)
 *   accuracyMarkdown / codesReportMarkdown / refundPolicyMarkdown   the same as text for the owner (Russian)
 *
 * Synthetic inputs (the fixtures of test/fixtures/craft/accuracy/, a dry run) mark every report built on
 * them `synthetic`, with a banner in the Markdown: such a report is never G4 evidence.
 *
 * Until the editors' labels arrive (owner action, plan 18 E1.5), the reports say «разметка не получена»
 * and judge the codes on the minimal pairs alone — synthetic truth, never presented as the people's.
 */
import { codeInfo } from "./codes.js";
import { TECHNICAL } from "./generation.js";
import type { CraftReport } from "./report.js";

export const ACCURACY_SCHEMA = "gargona.craft-accuracy/1" as const;
export const CODES_REPORT_SCHEMA = "gargona.craft-codes-report/1" as const;

/**
 * Stage-0 acceptance (17 §13; plan 18 §8.2 row 4): every one of the five defect codes ≥ 85 % on ≥ 60 pairs;
 * auto-refund precision ≥ 85 % (Wilson lower bound ≥ 78 %) on ≥ 100 cases checked by people.
 */
export const ACCURACY_GATE = { perCode: 0.85, minPairs: 60, refund: 0.85, refundLower: 0.78, refundCases: 100, refundPerCode: 30 } as const;

/** The five defect codes of brak v0 (plan 18 E1.2): D1 and D2 are one code there (black and frozen frames). */
export const STAGE0_CODES: ReadonlyArray<{ group: string; codes: string[]; title: string }> = [
  { group: "M8", codes: ["M8"], title: "Текст за краем кадра" },
  { group: "N1", codes: ["N1"], title: "Субтитры на лице или под интерфейсом площадки" },
  { group: "Z6", codes: ["Z6"], title: "Клиппинг и true peak" },
  { group: "N3", codes: ["N3"], title: "Апостроф ʻ (U+02BB) и смесь алфавитов" },
  { group: "D1+D2", codes: ["D1", "D2"], title: "Чёрные и застывшие кадры генерации" },
];

/** The gateway's metric defect codes (gateway/src/jobs/service.ts METRIC_DEFECTS): only these need a measured precision. */
export const METRIC_GATEWAY_CODES = ["black_frames", "frozen_frames", "flicker", "morphing", "face_drift", "garbled_text"] as const;

/** The group of a code ("D1.black-frames" → "D1+D2", "Z6.true-peak" → "Z6"); other codes stand for themselves. */
export function groupOf(code: string): string {
  const id = String(code).split(".")[0];
  return STAGE0_CODES.find((g) => g.codes.includes(id))?.group ?? id;
}

export interface Rate {
  n: number;
  right: number;
  rate: number | null;
  /** Wilson 95 % interval. */
  interval: [number, number] | null;
}

/** Wilson score interval of k successes in n (95 % by default); null for n = 0. */
export function wilson(k: number, n: number, z = 1.96): [number, number] | null {
  if (!n) return null;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [r4(Math.max(0, c - h)), r4(Math.min(1, c + h))];
}
export const rate = (right: number, n: number): Rate => ({ n, right, rate: n ? r4(right / n) : null, interval: wilson(right, n) });
const r4 = (x: number) => Math.round(x * 10000) / 10000;

// ---------------------------------------------------------------- the labelled pairs (E1.5 format)

export type PairAnswer = "A" | "B" | "same";
const ANSWERS: readonly PairAnswer[] = ["A", "B", "same"];

export interface LabelKey {
  schema: "gargona.craft-label-key/1";
  bundle: string;
  /** A fixture key (test/fixtures/craft/accuracy/): every report on it is marked synthetic. */
  synthetic?: boolean;
  items: Record<string, { pair: string; code: string; control: boolean; expect: PairAnswer; defectFile?: "A" | "B"; defectSide?: "A" | "B" | null; title?: string }>;
}
export interface LabelFile {
  schema: "gargona.craft-labels/1";
  bundle: string;
  labeller: string;
  role: "owner" | "editor" | "other";
  answers: Record<string, { answer: PairAnswer | "unsure"; codes?: string[]; confidence?: number; comment?: string; seconds?: number }>;
}
/** A minimal-pair run as test/craft-pairs.mjs --json writes it. */
export interface PairsRun {
  generator?: string | null;
  seed?: number | null;
  extended?: number | null;
  table?: Array<{ code: string; n: number; tp: number; fn: number; tn: number; fp: number; controls: number; accuracy?: number; skipped?: boolean }>;
  reports?: Record<string, CraftReport>;
  /** --families / --only of the run: a partial run (not the full set the gate counts). */
  families?: string[] | null;
  only?: string[] | null;
  /** A fixture run (not made by test/craft-pairs.mjs): every report on it is marked synthetic. */
  synthetic?: boolean | null;
}

/** The size of the labelled set (plan 18 E1.5: the owner and two editors label 40 pairs). */
export const LABEL_SET_SIZE = 40;

/**
 * Why an input is synthetic, or null for a real one: a file marked `synthetic: true` (runs, keys, refund
 * case lines), a labelling bundle whose id starts with «synthetic» (the labels' schema has no room for a
 * flag: the bundle id carries it to key and labels alike), a run whose generator says so.
 */
export function syntheticReason(x: unknown, what: string): string | null {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (o.synthetic === true) return `${what}: помечен как синтетика`;
  if (typeof o.bundle === "string" && /^synthetic/i.test(o.bundle)) return `${what}: набор ${o.bundle} — синтетический`;
  if (typeof o.generator === "string" && /synthetic|fixture/i.test(o.generator)) return `${what}: генератор ${o.generator}`;
  return null;
}

/** Problems of a key or a labels file (they come from people's computers), empty when it is fine. */
export function labelProblems(x: unknown, kind: "key" | "labels"): string[] {
  const o = x as Record<string, any> | null;
  if (!o || typeof o !== "object") return [`${kind} must be an object`];
  const out: string[] = [];
  if (kind === "key") {
    if (o.schema !== "gargona.craft-label-key/1") out.push('schema must be "gargona.craft-label-key/1"');
    if (typeof o.bundle !== "string") out.push("bundle: string");
    if (!o.items || typeof o.items !== "object") return [...out, "items: object"];
    for (const [k, v] of Object.entries<any>(o.items)) {
      if (!v || typeof v.pair !== "string" || typeof v.code !== "string" || !ANSWERS.includes(v.expect)) out.push(`items.${k}: { pair, code, control, expect: A | B | same }`);
    }
  } else {
    if (o.schema !== "gargona.craft-labels/1") out.push('schema must be "gargona.craft-labels/1"');
    if (typeof o.bundle !== "string" || typeof o.labeller !== "string" || !o.labeller) out.push("bundle and labeller: strings");
    if (!["owner", "editor", "other"].includes(o.role)) out.push("role: owner | editor | other");
    if (!o.answers || typeof o.answers !== "object") return [...out, "answers: object"];
    for (const [k, v] of Object.entries<any>(o.answers)) if (!v || ![...ANSWERS, "unsure"].includes(v.answer)) out.push(`answers.${k}.answer: A | B | same | unsure`);
  }
  return out;
}

/**
 * The judge's answer per labelled item from a minimal-pair run: the side whose report carries the pair's
 * code as a counted finding (not a question, not unsure, not marked intended); both or neither → «same».
 * Items whose pair the run did not review are left out. Same rule as scripts/craft/labelling/agreement.mjs.
 */
export function detectorAnswers(key: LabelKey, run: PairsRun): Record<string, PairAnswer> {
  const out: Record<string, PairAnswer> = {};
  const counted = (r: CraftReport | undefined, code: string) => !!r && r.findings.some((f) => f.code === code && f.severity !== "question" && f.severity !== "unsure" && f.judgement !== "unsure" && !f.intentional);
  for (const [item, k] of Object.entries(key.items)) {
    const clean = run.reports?.[`${k.pair}/clean`];
    const defect = run.reports?.[`${k.pair}/defect`];
    if (!clean || !defect) continue;
    const onDefect = counted(defect, k.code);
    const onClean = counted(clean, k.code);
    const defectLetter = k.defectFile ?? k.defectSide ?? "A";
    const cleanLetter = defectLetter === "A" ? "B" : "A";
    out[item] = onDefect && !onClean ? defectLetter : onClean && !onDefect ? cleanLetter : "same";
  }
  return out;
}

/** The people's answer on an item: a strict majority of their sure answers (at least `minVotes`), else null. */
export function majority(labels: LabelFile[], item: string, minVotes = 2): { answer: PairAnswer | null; votes: Record<PairAnswer, number>; sure: number } {
  const votes: Record<PairAnswer, number> = { A: 0, B: 0, same: 0 };
  for (const l of labels) {
    const a = l.answers[item]?.answer;
    if (a && a !== "unsure") votes[a]++;
  }
  const sure = votes.A + votes.B + votes.same;
  const top = ANSWERS.reduce((best, a) => (votes[a] > votes[best] ? a : best), "A" as PairAnswer);
  const answer = sure >= minVotes && votes[top] * 2 > sure ? top : null;
  return { answer, votes, sure };
}

export interface AccuracyGroup {
  group: string;
  title: string;
  codes: string[];
  stage0: boolean;
  items: number;
  controls: number;
  /** The judge against the pair's truth (the injected defect, or «same» for a control). */
  vsKey: Rate;
  /** The judge against the people's majority, on every item with a majority (null without labels). */
  vsHumans: Rate | null;
  /**
   * The judge on the items where the people's majority agrees with the pair's truth (null without labels):
   * the gate. Items people do not see (`disputed`) are left out of it — the judge is not blamed for an
   * objective defect people cannot perceive (a true peak, ʻ against ') — and listed for the owner.
   */
  vsAgreed: Rate | null;
  /** The people's majority against the pair's truth: does a person see the injected defect at all? */
  humansVsKey: Rate | null;
  /** On the people's majority when there is one, else on the truth. A defect named on the wrong side counts as a miss and a false alarm. */
  confusion: { tp: number; fn: number; fp: number; tn: number; wrongSide: number; basis: "humans" | "key" };
  /**
   * The people's check (null without labels or agreed items): fails only when the Wilson upper bound of
   * `vsAgreed` is under 85 % — on the 4–15 pairs a code has, one labeller's split must not fail it. This is
   * the people's check of the signals, not the ≥ 60-pair count.
   */
  pass: boolean | null;
}

export interface AccuracyReport {
  schema: typeof ACCURACY_SCHEMA;
  bundle: string;
  createdAt: string;
  /** labels-pending: no labels of this bundle yet; complete: three people (owner and two editors) answered every item. */
  status: "labels-pending" | "partial" | "complete";
  labellers: Array<{ name: string; role: string; answered: number; unsure: number }>;
  /** Label files of another bundle, left out. */
  ignored: string[];
  items: number;
  /** Items the judge has an answer for. */
  judged: number;
  groups: AccuracyGroup[];
  overall: { vsKey: Rate; vsHumans: Rate | null; humansVsKey: Rate | null };
  /** The judge and the people's majority disagree: material for the review of the signals. */
  disagreements: Array<{ item: string; pair: string; code: string; truth: PairAnswer; judge: PairAnswer | null; majority: PairAnswer | null; answers: Record<string, string>; comments: string[] }>;
  /** The people's majority contradicts the pair's truth: the defect is not visible (or the control is), so the pair needs a look. */
  disputed: Array<{ item: string; pair: string; code: string; truth: PairAnswer; majority: PairAnswer }>;
  notes: string[];
  /** Built on fixture inputs (a dry run): never the people's labels. Absent or null for a real report. */
  synthetic?: { reasons: string[] } | null;
}

function confusionOf(truth: PairAnswer, said: PairAnswer, c: AccuracyGroup["confusion"]) {
  if (truth === "same") {
    if (said === "same") c.tn++;
    else c.fp++;
  } else if (said === truth) c.tp++;
  else if (said === "same") c.fn++;
  else {
    c.fn++;
    c.fp++;
    c.wrongSide++;
  }
}

/**
 * The labelled set scored: per group of codes (the five stage-0 codes first) the judge against the truth
 * and against the people, whether people see the defects, the confusion, disagreements and disputed pairs.
 * `detector` is the judge's answer per item (detectorAnswers); labels of another bundle are left out.
 */
export function scoreLabelled(key: LabelKey, labelFiles: LabelFile[], detector: Record<string, PairAnswer>, o: { createdAt?: string; minVotes?: number; synthetic?: string[] | null } = {}): AccuracyReport {
  const labels = labelFiles.filter((l) => l.bundle === key.bundle);
  const ignored = labelFiles.filter((l) => l.bundle !== key.bundle).map((l) => l.labeller);
  const items = Object.keys(key.items);
  const byGroup = new Map<string, { codes: Set<string>; list: string[] }>();
  for (const it of items) {
    const g = groupOf(key.items[it].code);
    if (!byGroup.has(g)) byGroup.set(g, { codes: new Set(), list: [] });
    byGroup.get(g)!.codes.add(key.items[it].code.split(".")[0]);
    byGroup.get(g)!.list.push(it);
  }
  const maj = Object.fromEntries(items.map((it) => [it, majority(labels, it, o.minVotes ?? 2).answer]));
  const groups: AccuracyGroup[] = [];
  const order = [...STAGE0_CODES.map((g) => g.group).filter((g) => byGroup.has(g)), ...[...byGroup.keys()].filter((g) => !STAGE0_CODES.some((s) => s.group === g)).sort()];
  const all = { key: [0, 0], humans: [0, 0], seen: [0, 0] };
  for (const g of order) {
    const { codes, list } = byGroup.get(g)!;
    const stage = STAGE0_CODES.find((s) => s.group === g);
    const judged = list.filter((it) => detector[it]);
    const vsKeyRight = judged.filter((it) => detector[it] === key.items[it].expect).length;
    const withMaj = judged.filter((it) => maj[it]);
    const vsHumansRight = withMaj.filter((it) => detector[it] === maj[it]).length;
    const agreed = withMaj.filter((it) => maj[it] === key.items[it].expect);
    const vsAgreedRight = agreed.filter((it) => detector[it] === maj[it]).length;
    const seenItems = list.filter((it) => maj[it]);
    const seenRight = seenItems.filter((it) => maj[it] === key.items[it].expect).length;
    const confusion: AccuracyGroup["confusion"] = { tp: 0, fn: 0, fp: 0, tn: 0, wrongSide: 0, basis: labels.length ? "humans" : "key" };
    for (const it of judged) {
      const truth = labels.length ? maj[it] : key.items[it].expect;
      if (truth) confusionOf(truth, detector[it], confusion);
    }
    all.key[0] += vsKeyRight;
    all.key[1] += judged.length;
    all.humans[0] += vsHumansRight;
    all.humans[1] += withMaj.length;
    all.seen[0] += seenRight;
    all.seen[1] += seenItems.length;
    const vsHumans = labels.length ? rate(vsHumansRight, withMaj.length) : null;
    const vsAgreed = labels.length ? rate(vsAgreedRight, agreed.length) : null;
    groups.push({
      group: g,
      title: stage?.title ?? codeInfo(g)?.title ?? g,
      codes: [...codes].sort(),
      stage0: !!stage,
      items: list.length,
      controls: list.filter((it) => key.items[it].control).length,
      vsKey: rate(vsKeyRight, judged.length),
      vsHumans,
      vsAgreed,
      humansVsKey: labels.length ? rate(seenRight, seenItems.length) : null,
      confusion,
      pass: vsAgreed && vsAgreed.interval ? vsAgreed.interval[1] >= ACCURACY_GATE.perCode : null,
    });
  }
  const answersOf = (it: string) => Object.fromEntries(labels.map((l) => [l.labeller, l.answers[it]?.answer ?? "—"]));
  const disagreements = items
    .filter((it) => detector[it] && maj[it] && detector[it] !== maj[it])
    .map((it) => ({ item: it, pair: key.items[it].pair, code: key.items[it].code, truth: key.items[it].expect, judge: detector[it] ?? null, majority: maj[it], answers: answersOf(it), comments: labels.map((l) => l.answers[it]?.comment).filter((c): c is string => !!c && !!c.trim()).map((c) => c.trim().slice(0, 300)) }));
  const disputed = items.filter((it) => maj[it] && maj[it] !== key.items[it].expect).map((it) => ({ item: it, pair: key.items[it].pair, code: key.items[it].code, truth: key.items[it].expect, majority: maj[it] as PairAnswer }));
  const labellers = labels.map((l) => {
    const answered = items.filter((it) => l.answers[it]).length;
    return { name: l.labeller, role: l.role, answered, unsure: items.filter((it) => l.answers[it]?.answer === "unsure").length };
  });
  const complete = labels.length >= 3 && labels.some((l) => l.role === "owner") && labels.filter((l) => l.role === "editor").length >= 2 && labellers.every((l) => l.answered === items.length);
  const notes: string[] = [];
  if (!labels.length) notes.push("Разметка людей не получена: точность судьи посчитана только против ключа минимальных пар (синтетическая истина).");
  if (ignored.length) notes.push(`Файлы другого набора не учтены: ${ignored.join(", ")}.`);
  const missing = items.filter((it) => !detector[it]).length;
  if (missing) notes.push(`У судьи нет ответа на ${missing} из ${items.length} пар (их нет в прогоне минимальных пар).`);
  notes.push(`На 40 размеченных парах кодов по 4–15 пар: это проверка сигналов глазами людей, а не счёт «≥ ${ACCURACY_GATE.minPairs} пар на код» — он идёт по расширенному набору пар.`);
  const synthetic = o.synthetic?.length ? { reasons: [...o.synthetic] } : null;
  if (synthetic) notes.unshift(`СИНТЕТИКА: пробный прогон на фикстурах (${synthetic.reasons.join("; ")}). Это не разметка людей и не довод для G4.`);
  return {
    schema: ACCURACY_SCHEMA,
    bundle: key.bundle,
    createdAt: o.createdAt ?? new Date().toISOString(),
    status: !labels.length ? "labels-pending" : complete ? "complete" : "partial",
    labellers,
    ignored,
    items: items.length,
    judged: items.length - missing,
    groups,
    overall: { vsKey: rate(all.key[0], all.key[1]), vsHumans: labels.length ? rate(all.humans[0], all.humans[1]) : null, humansVsKey: labels.length ? rate(all.seen[0], all.seen[1]) : null },
    disagreements,
    disputed,
    notes,
    synthetic,
  };
}

// ---------------------------------------------------------------- auto-refund decisions checked by people

export interface RefundCase {
  jobId: string;
  /** The gateway's defect code the decision refunded or regenerated for. */
  gateway: string;
  craftCode?: string | null;
  /**
   * What the worker did: refunded, regenerated, or `shadow` — a keep-out where only the RefundPolicy held the
   * refund back (GenDecision.shadowRefund): logged for a person's review, never sent. Shadow cases measure a
   * metric code while its refunds are off.
   */
  action?: "refund" | "regenerate" | "shadow" | null;
  /** A person's verdict on the strip of frames (support, E22.8): was it a defect of the list? */
  human: "defect" | "not-defect" | "unsure";
  model?: string | null;
  at?: string | null;
  reviewer?: string | null;
}

export interface RefundScore {
  n: number;
  confirmed: number;
  notDefect: number;
  unsure: number;
  /** Decided shadow cases among them (refunds the policy held back, checked all the same). */
  shadow: number;
  /** Confirmed over decided (unsure left out), refunds made and shadow ones. */
  precision: Rate;
  byGateway: Record<string, Rate>;
  /** ≥ 100 decided cases, precision ≥ 85 %, Wilson lower bound ≥ 78 %; null below 100 cases. */
  pass: boolean | null;
  enough: boolean;
  /**
   * Per metric code of the gateway with decided cases: enabled when the whole set passes and the code itself
   * has ≥ 30 decided cases, precision at the threshold and a Wilson lower bound ≥ 78 %; `decided` when it has
   * ≥ 30 (then the cases, not the pairs, settle it).
   */
  metric: Record<string, { rate: Rate; decided: boolean; enabled: boolean }>;
  /**
   * The gateway's RefundPolicy (gateway/src/jobs/service.ts) from these cases alone: the enabled metric codes
   * with their measured precision; the rest stay out (not automatic — the gateway's safe default). Technical
   * codes need no precision. `refundPolicy` adds the pairs' seed for black and frozen frames.
   */
  policy: { threshold: number; metricPrecision: Record<string, number> };
}

/** Problems of one refund case line, empty when it is fine. */
export function refundCaseProblems(x: unknown): string[] {
  const c = x as Partial<RefundCase> | null;
  if (!c || typeof c !== "object") return ["case must be an object"];
  const out: string[] = [];
  if (typeof c.jobId !== "string" || !c.jobId) out.push("jobId: string");
  if (typeof c.gateway !== "string" || !c.gateway) out.push("gateway: the gateway's defect code");
  if (!["defect", "not-defect", "unsure"].includes(c.human as string)) out.push("human: defect | not-defect | unsure");
  if (c.action != null && !["refund", "regenerate", "shadow"].includes(c.action as string)) out.push("action: refund | regenerate | shadow");
  return out;
}

export function scoreRefunds(cases: RefundCase[], o: { threshold?: number } = {}): RefundScore {
  // one verdict per job (the last line wins: a re-check by a second person replaces the first)
  const byJob = new Map<string, RefundCase>();
  for (const c of cases) byJob.set(c.jobId, c);
  const list = [...byJob.values()];
  const decided = list.filter((c) => c.human !== "unsure");
  const confirmed = decided.filter((c) => c.human === "defect").length;
  const precision = rate(confirmed, decided.length);
  const byGateway: Record<string, Rate> = {};
  for (const code of [...new Set(decided.map((c) => c.gateway))].sort()) {
    const d = decided.filter((c) => c.gateway === code);
    byGateway[code] = rate(d.filter((c) => c.human === "defect").length, d.length);
  }
  const enough = decided.length >= ACCURACY_GATE.refundCases;
  const pass = enough ? (precision.rate as number) >= ACCURACY_GATE.refund && (precision.interval as [number, number])[0] >= ACCURACY_GATE.refundLower : null;
  const threshold = o.threshold ?? ACCURACY_GATE.refund;
  const metric: RefundScore["metric"] = {};
  const metricPrecision: Record<string, number> = {};
  for (const [code, r] of Object.entries(byGateway)) {
    if (!(METRIC_GATEWAY_CODES as readonly string[]).includes(code)) continue;
    const decidedCode = r.n >= ACCURACY_GATE.refundPerCode;
    const enabled = !!pass && decidedCode && (r.rate as number) >= threshold && !!r.interval && r.interval[0] >= ACCURACY_GATE.refundLower;
    metric[code] = { rate: r, decided: decidedCode, enabled };
    if (enabled) metricPrecision[code] = r.rate as number;
  }
  return { n: list.length, confirmed, notDefect: decided.length - confirmed, unsure: list.length - decided.length, shadow: decided.filter((c) => c.action === "shadow").length, precision, byGateway, pass, enough, metric, policy: { threshold, metricPrecision } };
}

/** The metric codes the held-out pairs measure too: D1 → black_frames, D2 → frozen_frames (the stage-0 code D1+D2). */
export const PAIR_SEEDED: Readonly<Record<string, string>> = { black_frames: "D1", frozen_frames: "D2" };

export interface RefundPolicyReport {
  threshold: number;
  /** What the gateway loads (GATEWAY_REFUND_METRICS): code → measured precision. */
  metricPrecision: Record<string, number>;
  /**
   * Per metric code that has any evidence: where its number comes from and why it is on or off. `cases`: the
   * people-checked cases (≥ 30 decided: they settle it; fewer: «not enough cases»); `pairs`: the held-out
   * D1/D2 pairs, for information only — never enabled by them.
   */
  codes: Record<string, { source: "cases" | "pairs" | null; precision: number | null; n: number; lower: number | null; enabled: boolean; why: string }>;
}

/**
 * The RefundPolicy for the gateway (gateway/src/jobs/service.ts: «measured precision per metric code on the
 * labelled set»). Binding rule of G4 (sprint 4): a metric code enters the policy only with ≥ 30 resolved
 * cases — people-checked cases, shadow ones included (`scoreRefunds`: the code's precision at the threshold,
 * Wilson lower bound ≥ 78 %, and the whole set passing). The held-out minimal pairs of black and frozen
 * frames are shown beside it (tp / (tp + fp) of the code, once the D1+D2 code passes G4) but enable nothing:
 * synthetic clips are not the live generations the refunds are paid on. Every refund of a metric code still
 * needs the blind judge's confirmation (generation.ts).
 */
export function refundPolicy(input: { refunds?: RefundScore | null; pairs?: PairsRun | null; d1d2?: CodeVerdict["verdict"] | null; threshold?: number }): RefundPolicyReport {
  const threshold = input.threshold ?? input.refunds?.policy.threshold ?? ACCURACY_GATE.refund;
  const codes: RefundPolicyReport["codes"] = {};
  const metricPrecision: Record<string, number> = {};
  for (const [code, m] of Object.entries(input.refunds?.metric ?? {})) {
    const why = !m.decided
      ? `not enough cases: ${m.rate.n} из ${ACCURACY_GATE.refundPerCode} решённых — код остаётся тенью`
      : m.enabled
        ? `проверенные людьми случаи: ${pct(m.rate.rate, 1)} на ${m.rate.n}`
        : !input.refunds?.pass
          ? "весь набор случаев не прошёл (или меньше 100)"
          : `случаи не дотягивают: ${pct(m.rate.rate, 1)}, нижняя граница ${pct(m.rate.interval?.[0])}`;
    codes[code] = { source: "cases", precision: m.rate.rate, n: m.rate.n, lower: m.rate.interval?.[0] ?? null, enabled: m.enabled, why };
    if (m.enabled) metricPrecision[code] = m.rate.rate as number;
  }
  const table = input.pairs?.table ?? [];
  for (const [code, craft] of Object.entries(PAIR_SEEDED)) {
    if (codes[code]) continue;
    const rows = table.filter((r) => String(r.code).split(".")[0] === craft && !r.skipped);
    if (!rows.length) continue;
    const tp = rows.reduce((s, r) => s + r.tp, 0);
    const flagged = tp + rows.reduce((s, r) => s + r.fp, 0);
    const pr = rate(tp, flagged);
    codes[code] = {
      source: input.d1d2 === "pass" ? "pairs" : null,
      precision: pr.rate,
      n: flagged,
      lower: pr.interval?.[0] ?? null,
      enabled: false,
      why: `${input.d1d2 === "pass" ? `отложенные пары ${craft}: ${pct(pr.rate, 1)} на ${flagged} найденных сторонах — справочно` : `код D1+D2 ещё не прошёл G4 (${input.d1d2 ?? "нет вердикта"})`}; not enough cases: случаев нет, в политику код входит только с ≥ ${ACCURACY_GATE.refundPerCode} решёнными случаями`,
    };
  }
  return { threshold, metricPrecision, codes };
}

// ---------------------------------------------------------------- the refund-policy calculator (GATEWAY_REFUND_METRICS)

export const REFUND_POLICY_SCHEMA = "gargona.craft-refund-policy/1" as const;

/**
 * The gateway's GATEWAY_REFUND_METRICS line for a RefundPolicy (gateway/src/config.ts: "code=precision,…",
 * each in [0, 1]); codes sorted. An empty value means no metric refund at all — every metric defect stays a
 * shadow case (the gateway's safe default).
 */
export function refundMetricsEnv(metricPrecision: Record<string, number>): string {
  return `GATEWAY_REFUND_METRICS=${Object.keys(metricPrecision)
    .sort()
    .map((k) => `${k}=${metricPrecision[k]}`)
    .join(",")}`;
}

/** A GATEWAY_REFUND_METRICS value (with or without the name) → code → precision; throws as the gateway does. */
export function parseRefundMetrics(v: string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  const text = String(v ?? "").trim().replace(/^GATEWAY_REFUND_METRICS=/, "");
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf("=");
    if (i <= 0) throw new Error(`GATEWAY_REFUND_METRICS: "${part}" is not code=precision`);
    const k = part.slice(0, i).trim();
    const n = Number(part.slice(i + 1).trim());
    if (!(n >= 0 && n <= 1)) throw new Error(`GATEWAY_REFUND_METRICS: precision of ${k} must be in [0, 1]`);
    out[k] = n;
  }
  return out;
}

export interface RefundCodeStats {
  /** The gateway's defect code (the case's `gateway`). */
  code: string;
  /** metric: needs a measured precision; technical: refunded as it is; other: not a code the policy knows. */
  kind: "metric" | "technical" | "other";
  /** Decided cases (unsure left out), sent and shadow together: the code's measured precision. */
  all: Rate;
  /** Decided cases acted on (refund or regenerate). */
  sent: Rate;
  /** Decided shadow cases (refunds the policy held back; never sent). */
  shadow: Rate;
  unsure: number;
  /**
   * enabled: in the recommended line; not-enough-cases: under 30 decided cases; below-threshold: precision
   * under the threshold or the Wilson lower bound under 78 %; set-not-ready: the code is ready but the whole
   * set is under 100 decided cases or fails; technical / not-metric: never in the line.
   */
  status: "enabled" | "not-enough-cases" | "below-threshold" | "set-not-ready" | "technical" | "not-metric";
  why: string;
}

/** gargona.craft-refund-policy/1: what to put into GATEWAY_REFUND_METRICS, from people-checked cases. */
export interface RefundPolicyCalc {
  schema: typeof REFUND_POLICY_SCHEMA;
  createdAt: string;
  threshold: number;
  rules: { perCode: number; total: number; lower: number };
  cases: { jobs: number; decided: number; unsure: number; shadow: number };
  overall: { all: Rate; sent: Rate; shadow: Rate; pass: boolean | null; why: string };
  codes: RefundCodeStats[];
  /** The recommended RefundPolicy.metricPrecision (only enabled metric codes). */
  metricPrecision: Record<string, number>;
  /** The recommended line, e.g. "GATEWAY_REFUND_METRICS=black_frames=0.9667". */
  env: string;
  /** Against the line the gateway runs now (--current): what to add, remove or update. Null without it. */
  changes: { add: string[]; remove: string[]; update: string[] } | null;
  summary: string;
  synthetic: { reasons: string[] } | null;
  automatic: true;
}

/**
 * The refund-policy calculator over the gateway's GET /admin/checks/cases (one case a job, the last line
 * wins, «unsure» left out): precision per gateway code with the cases acted on and the shadow ones apart,
 * and the metric codes that may enter GATEWAY_REFUND_METRICS — ≥ 30 decided cases of the code, precision at
 * the threshold, Wilson lower bound ≥ 78 %, and the whole set passing (≥ 100 decided cases, ≥ 85 %, lower
 * bound ≥ 78 %): the same rule as scoreRefunds, so this line and the codes report never disagree.
 * Technical codes are refunded as they are and never enter the line.
 */
export function refundPolicyFromCases(cases: RefundCase[], o: { threshold?: number; current?: Record<string, number> | null; createdAt?: string; synthetic?: string[] | null } = {}): RefundPolicyCalc {
  const threshold = o.threshold ?? ACCURACY_GATE.refund;
  const score = scoreRefunds(cases, { threshold });
  const byJob = new Map<string, RefundCase>();
  for (const c of cases) byJob.set(c.jobId, c);
  const list = [...byJob.values()];
  const decided = list.filter((c) => c.human !== "unsure");
  const conf = (xs: RefundCase[]) => rate(xs.filter((c) => c.human === "defect").length, xs.length);
  const isShadow = (c: RefundCase) => c.action === "shadow";
  const kindOf = (code: string): RefundCodeStats["kind"] => ((METRIC_GATEWAY_CODES as readonly string[]).includes(code) ? "metric" : (TECHNICAL as readonly string[]).includes(code) ? "technical" : "other");
  const rank = { metric: 0, technical: 1, other: 2 } as const;
  const codeList = [...new Set(list.map((c) => c.gateway))].sort((a, b) => rank[kindOf(a)] - rank[kindOf(b)] || a.localeCompare(b));
  const setWhy =
    score.pass == null
      ? `весь набор: ${decided.length} из ${ACCURACY_GATE.refundCases} решённых случаев`
      : score.pass
        ? `весь набор проходит: ${pct(score.precision.rate, 1)} [${iv(score.precision)}] на ${decided.length}`
        : `весь набор не проходит: ${pct(score.precision.rate, 1)}, нижняя граница ${pct(score.precision.interval?.[0], 1)} на ${decided.length}`;
  const codes: RefundCodeStats[] = codeList.map((code) => {
    const kind = kindOf(code);
    const mine = decided.filter((c) => c.gateway === code);
    const all = conf(mine);
    const st = { code, kind, all, sent: conf(mine.filter((c) => !isShadow(c))), shadow: conf(mine.filter(isShadow)), unsure: list.filter((c) => c.gateway === code && c.human === "unsure").length };
    if (kind === "technical") return { ...st, status: "technical" as const, why: "технический брак: возврат идёт как есть, точность — справочно" };
    if (kind === "other") return { ...st, status: "not-metric" as const, why: "не код по метрике шлюза: в GATEWAY_REFUND_METRICS не входит" };
    const m = score.metric[code];
    if (all.n < ACCURACY_GATE.refundPerCode) return { ...st, status: "not-enough-cases" as const, why: `not enough cases: ${all.n} of ${ACCURACY_GATE.refundPerCode} resolved — мало случаев, код остаётся тенью` };
    if ((all.rate as number) < threshold || !all.interval || all.interval[0] < ACCURACY_GATE.refundLower) return { ...st, status: "below-threshold" as const, why: `${pct(all.rate, 1)} [${iv(all)}] на ${all.n}: нужно ≥ ${pct(threshold)} и нижняя граница ≥ ${pct(ACCURACY_GATE.refundLower)}` };
    if (!m?.enabled) return { ...st, status: "set-not-ready" as const, why: `код готов (${pct(all.rate, 1)} на ${all.n}), но ${setWhy}` };
    return { ...st, status: "enabled" as const, why: `${pct(all.rate, 1)} [${iv(all)}] на ${all.n} (отправлено ${st.sent.n}, теневых ${st.shadow.n})` };
  });
  const metricPrecision = { ...score.policy.metricPrecision };
  const env = refundMetricsEnv(metricPrecision);
  let changes: RefundPolicyCalc["changes"] = null;
  if (o.current) {
    const cur = o.current;
    changes = {
      add: Object.keys(metricPrecision).filter((k) => !(k in cur)).sort(),
      remove: Object.keys(cur).filter((k) => !(k in metricPrecision)).sort(),
      update: Object.keys(metricPrecision).filter((k) => k in cur && cur[k] !== metricPrecision[k]).sort(),
    };
  }
  const synthetic = o.synthetic?.length ? { reasons: [...o.synthetic] } : null;
  const enabled = codes.filter((c) => c.status === "enabled");
  const waiting = codes.filter((c) => c.kind === "metric" && c.status !== "enabled");
  const summary = [
    synthetic ? "СИНТЕТИКА (пробный прогон, не загружать в шлюз)." : "",
    enabled.length ? `Включить возврат по метрике: ${enabled.map((c) => `${c.code} ${pct(c.all.rate, 1)} на ${c.all.n}`).join(", ")}. Строка: ${env}.` : `Ни один код по метрике не готов: GATEWAY_REFUND_METRICS оставить пустым — возвраты по метрике остаются тенью.`,
    waiting.length ? `Ждут: ${waiting.map((c) => `${c.code} — ${c.status === "not-enough-cases" ? `not enough cases (${c.all.n} из ${ACCURACY_GATE.refundPerCode})` : c.status === "set-not-ready" ? "ждёт весь набор" : "ниже порога"}`).join("; ")}.` : "",
    setWhy[0].toUpperCase() + setWhy.slice(1) + ".",
    changes && (changes.add.length || changes.remove.length || changes.update.length) ? `Против текущей строки: добавить ${changes.add.join(", ") || "—"}, убрать ${changes.remove.join(", ") || "—"}, обновить ${changes.update.join(", ") || "—"}.` : changes ? "Текущая строка уже такая." : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    schema: REFUND_POLICY_SCHEMA,
    createdAt: o.createdAt ?? new Date().toISOString(),
    threshold,
    rules: { perCode: ACCURACY_GATE.refundPerCode, total: ACCURACY_GATE.refundCases, lower: ACCURACY_GATE.refundLower },
    cases: { jobs: list.length, decided: decided.length, unsure: list.length - decided.length, shadow: decided.filter(isShadow).length },
    overall: { all: score.precision, sent: conf(decided.filter((c) => !isShadow(c))), shadow: conf(decided.filter(isShadow)), pass: score.pass, why: setWhy },
    codes,
    metricPrecision,
    env,
    changes,
    summary,
    synthetic,
    automatic: true,
  };
}

const STATUS_RU: Record<RefundCodeStats["status"], string> = { enabled: "включить", "not-enough-cases": "not enough cases", "below-threshold": "ниже порога", "set-not-ready": "ждёт весь набор", technical: "технический", "not-metric": "не по метрике" };

/** The calculator's result as Markdown for the owner (Russian). */
export function refundPolicyMarkdown(r: RefundPolicyCalc): string {
  const L: string[] = [];
  L.push(`# Политика возврата по метрике — расчёт по проверенным случаям${r.synthetic ? " — СИНТЕТИКА" : ""}`, "");
  if (r.synthetic) L.push(`> **СИНТЕТИКА — пробный прогон, строку в шлюз не загружать.** ${cell(r.synthetic.reasons.join("; "))}`, "");
  L.push(`Создан ${r.createdAt}. Автоматический расчёт «Взгляда мастера», решение — за владельцем.`, "", `**Итог.** ${r.summary}`, "");
  L.push(`Правила: код входит в строку при ≥ ${r.rules.perCode} решённых случаях, точности ≥ ${pct(r.threshold)} и нижней границе Уилсона ≥ ${pct(r.rules.lower)}, и когда весь набор проходит (≥ ${r.rules.total} решённых случаев). «Не уверен» не считается. Теневые случаи (возврат удержан политикой) считаются в точность кода, но показаны отдельно.`, "");
  L.push(`Случаев ${r.cases.jobs}: решённых ${r.cases.decided} (теневых ${r.cases.shadow}), «не уверен» ${r.cases.unsure}. Весь набор: ${pct(r.overall.all.rate, 1)} [${iv(r.overall.all)}]; отправленные ${pct(r.overall.sent.rate, 1)} на ${r.overall.sent.n}; теневые ${pct(r.overall.shadow.rate, 1)} на ${r.overall.shadow.n}.`, "");
  L.push("| Код шлюза | Вид | Решено | Точность [95 %] | Отправленные | Теневые | «Не уверен» | Статус | Почему |", "|---|---|---|---|---|---|---|---|---|");
  for (const c of r.codes) L.push(`| ${cell(c.code)} | ${c.kind === "metric" ? "метрика" : c.kind === "technical" ? "технический" : "—"} | ${c.all.n} | ${pct(c.all.rate, 1)} [${iv(c.all)}] | ${c.sent.n ? `${pct(c.sent.rate, 1)} на ${c.sent.n}` : "—"} | ${c.shadow.n ? `${pct(c.shadow.rate, 1)} на ${c.shadow.n}` : "—"} | ${c.unsure} | **${STATUS_RU[c.status]}** | ${cell(c.why)} |`);
  if (!r.codes.length) L.push("| — | — | 0 | — | — | — | 0 | — | случаев нет |");
  L.push("", "Строка для `.env` шлюза (ставит только владелец):", "", "```", ...(r.synthetic ? ["# СИНТЕТИКА — не загружать"] : []), r.env, "```", "");
  if (r.changes) L.push(`Против текущей строки: добавить ${r.changes.add.join(", ") || "—"}; убрать ${r.changes.remove.join(", ") || "—"}; обновить ${r.changes.update.join(", ") || "—"}.`, "");
  return L.join("\n");
}

// ---------------------------------------------------------------- the codes report for G4

export interface CodeVerdict {
  group: string;
  title: string;
  stage0: boolean;
  /** Minimal pairs: n pairs, decisions per side (a defect side found or a clean side silent), accuracy. */
  pairs: { n: number; controls: number; tp: number; fn: number; tn: number; fp: number; decisions: Rate; enough: boolean; pass: boolean; notImplemented: boolean } | null;
  /** The labelled pairs, when there are labels. */
  labels: { vsHumans: Rate | null; vsAgreed: Rate | null; vsKey: Rate; humansVsKey: Rate | null; pass: boolean | null } | null;
  /**
   * pass: the pairs pass on a held-out set and the people agree; pending-labels: the pairs pass, the labels
   * are not in yet; fail: under 85 % on either; insufficient: under 60 pairs or a set thresholds were tuned
   * on; no-data: nothing measured.
   */
  verdict: "pass" | "pending-labels" | "fail" | "insufficient" | "no-data";
  why: string;
}

export interface CodesReport {
  schema: typeof CODES_REPORT_SCHEMA;
  createdAt: string;
  thresholds: typeof ACCURACY_GATE;
  sources: {
    pairs: { generator: string | null; seed: number | null; extended: number | null; heldOut: boolean } | null;
    labels: { bundle: string; status: AccuracyReport["status"]; labellers: number } | null;
    refunds: { n: number } | null;
  };
  codes: CodeVerdict[];
  others: CodeVerdict[];
  refunds: RefundScore | null;
  /** The RefundPolicy to load into the gateway, with where each metric code's number comes from. */
  policy: RefundPolicyReport;
  /**
   * codes: all five pass / any fails / pending. refunds: pass — ≥ 100 decided cases pass AND at least one
   * metric code is enabled by people-checked cases (technical cases alone never pass: black and frozen frames
   * are what the auto-refund is for); fail — the cases fail, or every metric code with ≥ 30 cases fails;
   * pending — otherwise.
   */
  verdict: { codes: "pass" | "fail" | "pending"; refunds: "pass" | "fail" | "pending"; summary: string };
  notes: string[];
  /** Whether the inputs are what the G4 meeting needs: the held-out extended run, the 40-pair key with three labellers, ≥ 100 cases. */
  readiness: ReadinessCheck[];
  /** The GATEWAY_REFUND_METRICS line of `policy` (refundMetricsEnv). */
  env: string;
  /** Built on fixture inputs (a dry run): never G4 evidence. */
  synthetic: { reasons: string[] } | null;
  automatic: true;
}

export interface ReadinessCheck {
  what: "pairs" | "labels" | "refunds";
  ok: boolean;
  detail: string;
}

/** Are the inputs those of the G4 meeting? Missing parts are not errors: the report says what it waits for. */
function readinessOf(run: PairsRun | null, heldOut: boolean, acc: AccuracyReport | null, refunds: RefundScore | null): ReadinessCheck[] {
  const out: ReadinessCheck[] = [];
  const min = ACCURACY_GATE.minPairs;
  if (!run) out.push({ what: "pairs", ok: false, detail: "нет прогона расширенного набора (node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4 --json run-ext.json — только с «да» владельца)" });
  else {
    const gaps: string[] = [];
    if (!heldOut) gaps.push(`зерно ${run.seed ?? "—"} не отложенное`);
    if (!run.extended || run.extended < min) gaps.push(run.extended ? `по ${run.extended} на семейство (нужно ≥ ${min})` : "не расширенный набор (без --extended)");
    if (run.families?.length || run.only?.length) gaps.push(`неполный прогон (${run.families?.length ? `--families ${run.families.join(",")}` : `--only ${(run.only ?? []).join(",")}`})`);
    const table = run.table ?? [];
    const short = STAGE0_CODES.filter((g) => table.filter((r) => groupOf(r.code) === g.group && !r.skipped).reduce((s, r) => s + r.n, 0) < min).map((g) => g.group);
    if (short.length) gaps.push(`меньше ${min} пар: ${short.join(", ")}`);
    out.push({ what: "pairs", ok: !gaps.length, detail: gaps.length ? gaps.join("; ") : `расширенный набор, зерно ${run.seed}, по ${run.extended} на семейство; у всех пяти кодов ≥ ${min} пар` });
  }
  if (!acc) out.push({ what: "labels", ok: false, detail: "разметка 40 пар не посчитана (--bundle или --key с --labels)" });
  else {
    const gaps: string[] = [];
    if (acc.items !== LABEL_SET_SIZE) gaps.push(`в ключе ${acc.items} пар, а не ${LABEL_SET_SIZE}`);
    const absent = STAGE0_CODES.filter((g) => !acc.groups.some((x) => x.group === g.group && x.items > 0)).map((g) => g.group);
    if (absent.length) gaps.push(`в ключе нет пар кодов ${absent.join(", ")}`);
    if (acc.status === "labels-pending") gaps.push("ответов людей нет");
    else if (acc.status === "partial") gaps.push(`ответили ${acc.labellers.map((l) => `${l.name} (${l.role}, ${l.answered}/${acc.items})`).join(", ")}: нужны владелец и два монтажёра, все пары`);
    if (acc.judged < acc.items) gaps.push(`у судьи нет ответа на ${acc.items - acc.judged} пар (--detector: прогон основного набора)`);
    out.push({ what: "labels", ok: !gaps.length, detail: gaps.length ? gaps.join("; ") : `${acc.items} пар, ответили ${acc.labellers.length} (владелец и монтажёры), у судьи ответ на все` });
  }
  if (!refunds) out.push({ what: "refunds", ok: false, detail: "случаев нет (GET /admin/checks/cases → --refunds)" });
  else out.push({ what: "refunds", ok: refunds.enough, detail: `${refunds.precision.n} решённых случаев из ${ACCURACY_GATE.refundCases} (теневых ${refunds.shadow}, «не уверен» ${refunds.unsure})` });
  return out;
}

/**
 * Seeds of the extended set that are not held out: 0 is the one thresholds were tuned on, 1 was spent in
 * sprint 1, 2 in sprint 2 (М11) and sprint 3 (Н3 capitals fix), 3 verified the М11 fix (sprint 2) and the Н3
 * fix (sprint 3). The gate count takes a fresh seed (4 and up).
 */
export const NOT_HELD_OUT = [0, 1, 2, 3] as const;

function pairsVerdict(rows: NonNullable<PairsRun["table"]>, heldOut: boolean): CodeVerdict["pairs"] {
  if (!rows.length) return null;
  const s = rows.reduce((a, r) => ({ n: a.n + r.n, controls: a.controls + r.controls, tp: a.tp + r.tp, fn: a.fn + r.fn, tn: a.tn + r.tn, fp: a.fp + r.fp }), { n: 0, controls: 0, tp: 0, fn: 0, tn: 0, fp: 0 });
  const notImplemented = rows.every((r) => r.skipped);
  const decisions = rate(s.tp + s.tn, s.tp + s.tn + s.fp + s.fn);
  const enough = s.n >= ACCURACY_GATE.minPairs && heldOut;
  return { ...s, decisions, enough, pass: !notImplemented && decisions.rate != null && decisions.rate >= ACCURACY_GATE.perCode, notImplemented };
}

const pct = (x: number | null | undefined, d = 0) => (x == null ? "—" : `${(x * 100).toFixed(d).replace(".", ",")} %`);
const iv = (r: Rate | null | undefined) => (r?.interval ? `${pct(r.interval[0])}–${pct(r.interval[1])}` : "—");

/**
 * gargona.craft-codes-report/1: per stage-0 code, the minimal pairs (the ≥ 60-pair count, a held-out seed)
 * and the people's check on the labelled pairs; the auto-refund decisions checked by people; one verdict
 * line for the G4 meeting. Any part may be missing — the report says what it is waiting for.
 */
export function codesReport(input: { pairs?: PairsRun | null; accuracy?: AccuracyReport | null; refunds?: RefundCase[] | null; createdAt?: string; synthetic?: string[] | null }): CodesReport {
  const run = input.pairs ?? null;
  const seed = run?.seed ?? null;
  const heldOut = !!run && seed != null && !(NOT_HELD_OUT as readonly number[]).includes(seed);
  const table = run?.table ?? [];
  const acc = input.accuracy ?? null;
  const verdictOf = (group: string, title: string, stage0: boolean): CodeVerdict => {
    const rows = table.filter((r) => groupOf(r.code) === group);
    const pairs = pairsVerdict(rows, heldOut);
    const g = acc?.groups.find((x) => x.group === group) ?? null;
    const labels = g ? { vsHumans: g.vsHumans, vsAgreed: g.vsAgreed ?? null, vsKey: g.vsKey, humansVsKey: g.humansVsKey, pass: g.pass } : null;
    let verdict: CodeVerdict["verdict"];
    let why: string;
    if (!pairs || pairs.notImplemented) {
      verdict = "no-data";
      why = !pairs ? "нет прогона минимальных пар по этому коду" : "сигнал не реализован";
    } else if (!pairs.pass) {
      verdict = "fail";
      why = `на парах ${pct(pairs.decisions.rate)} < ${pct(ACCURACY_GATE.perCode)}`;
    } else if (labels?.pass === false) {
      verdict = "fail";
      why = `люди не согласны с судьёй: ${pct(labels.vsAgreed?.rate)} на ${labels.vsAgreed?.n ?? 0} парах, верхняя граница ${pct(labels.vsAgreed?.interval?.[1])} < ${pct(ACCURACY_GATE.perCode)}`;
    } else if (!pairs.enough) {
      verdict = "insufficient";
      why = pairs.n < ACCURACY_GATE.minPairs ? `пар ${pairs.n} < ${ACCURACY_GATE.minPairs}` : `набор с зерном ${seed ?? "—"} не отложенный (на нём подбирались пороги или он уже потрачен)`;
    } else if (labels?.pass !== true) {
      verdict = "pending-labels";
      why = "на отложенном наборе пар проходит; разметка людей ещё не получена";
    } else {
      verdict = "pass";
      why = `пары ${pct(pairs.decisions.rate)} на ${pairs.n}, люди ${pct(labels.vsAgreed?.rate)} на ${labels.vsAgreed?.n}`;
    }
    return { group, title, stage0, pairs, labels, verdict, why };
  };
  const codes = STAGE0_CODES.map((s) => verdictOf(s.group, s.title, true));
  const otherGroups = [...new Set([...table.map((r) => groupOf(r.code)), ...(acc?.groups.map((g) => g.group) ?? [])])].filter((g) => !STAGE0_CODES.some((s) => s.group === g)).sort();
  const others = otherGroups.map((g) => verdictOf(g, codeInfo(g)?.title ?? g, false));
  const refunds = input.refunds ? scoreRefunds(input.refunds) : null;
  const policy = refundPolicy({ refunds, pairs: run && heldOut ? run : null, d1d2: codes.find((c) => c.group === "D1+D2")?.verdict ?? null });
  const codesVerdict: CodesReport["verdict"]["codes"] = codes.some((c) => c.verdict === "fail") ? "fail" : codes.every((c) => c.verdict === "pass") ? "pass" : "pending";
  const metricCases = Object.values(refunds?.metric ?? {});
  const byCases = Object.entries(refunds?.metric ?? {}).filter(([, m]) => m.enabled).map(([k]) => k);
  const refundVerdict: CodesReport["verdict"]["refunds"] =
    !refunds || refunds.pass == null ? "pending" : !refunds.pass ? "fail" : byCases.length ? "pass" : metricCases.some((m) => m.decided) && metricCases.filter((m) => m.decided).every((m) => !m.enabled) ? "fail" : "pending";
  const enabledText = Object.keys(policy.metricPrecision).length ? `включены по метрике: ${Object.keys(policy.metricPrecision).map((k) => `${k} (по случаям)`).join(", ")}` : "ни один код по метрике (чёрные и застывшие кадры) не включён";
  const passed = codes.filter((c) => c.verdict === "pass").length;
  const waiting = codes.filter((c) => c.verdict === "pending-labels").length;
  const synthetic = input.synthetic?.length ? { reasons: [...input.synthetic] } : null;
  const summary = [
    synthetic ? "СИНТЕТИКА (пробный прогон на фикстурах, не для G4)." : "",
    codesVerdict === "pass" ? `Все 5 кодов брака проходят (≥ ${pct(ACCURACY_GATE.perCode)} на ≥ ${ACCURACY_GATE.minPairs} парах и у людей).` : codesVerdict === "fail" ? `Не проходят: ${codes.filter((c) => c.verdict === "fail").map((c) => c.group).join(", ")}.` : `Проходят ${passed} из 5; ждут разметки людей — ${waiting}; остальные — ${codes.filter((c) => c.verdict === "insufficient" || c.verdict === "no-data").map((c) => `${c.group} (${c.why})`).join("; ") || "нет"}.`,
    refundVerdict === "pass"
      ? `Авто-возврат: ${pct(refunds!.precision.rate)} (нижняя граница ${pct(refunds!.precision.interval![0])}) на ${refunds!.precision.n} случаях — проходит; ${enabledText}.`
      : refundVerdict === "fail"
        ? `Авто-возврат не проходит: ${pct(refunds!.precision.rate)} (нижняя граница ${pct(refunds!.precision.interval?.[0])}) на ${refunds!.precision.n} случаях; ${enabledText}.`
        : refunds?.pass
          ? `Авто-возврат: ${refunds.precision.n} случаев проходят, но ни один код по метрике не подтверждён случаями (нужно ≥ ${ACCURACY_GATE.refundPerCode} на код) — ждём; ${enabledText}.`
          : `Авто-возврат: ${refunds ? `${refunds.precision.n} из ${ACCURACY_GATE.refundCases} проверенных случаев` : "случаев нет"} — ждём; ${enabledText}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const notes: string[] = [];
  if (synthetic) notes.push(`СИНТЕТИКА: ${synthetic.reasons.join("; ")}. Отчёт проверяет только сборку отчёта; ни вердикты, ни строка политики возврата не довод для G4.`);
  if (heldOut && !synthetic) notes.push(`Зерно ${seed} потрачено этим прогоном (оно одноразовое): перед любой правкой порогов добавьте ${seed} в NOT_HELD_OUT (src/craft/core/accuracy.ts); следующий отложенный прогон — зерно ${(seed as number) + 1}, тоже только с «да» владельца.`);
  if (!run) notes.push("Нет прогона минимальных пар (node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4 --json run.json).");
  else if (!heldOut) notes.push(`Прогон пар с зерном ${seed ?? "—"}: для ворот нужен отложенный набор (зерно ≥ 4: на зерне 0 подбирались пороги, зёрна 1–3 потрачены в спринтах 1–3).`);
  if (!acc) notes.push("Разметка 40 пар не посчитана (scripts/craft/accuracy-report.mjs --key … --labels …).");
  else if (acc.status !== "complete") notes.push(`Разметка 40 пар: ${acc.status === "labels-pending" ? "ответов людей нет" : `ответили ${acc.labellers.length} (нужны владелец и два монтажёра, все пары)`}.`);
  notes.push("Минимальные пары — синтетика: точность на них не равна точности на живой съёмке (отрицательный набор — этап 1, 17 §13).");
  return {
    schema: CODES_REPORT_SCHEMA,
    createdAt: input.createdAt ?? new Date().toISOString(),
    thresholds: ACCURACY_GATE,
    sources: { pairs: run ? { generator: run.generator ?? null, seed, extended: run.extended ?? null, heldOut } : null, labels: acc ? { bundle: acc.bundle, status: acc.status, labellers: acc.labellers.length } : null, refunds: input.refunds ? { n: input.refunds.length } : null },
    codes,
    others,
    refunds,
    policy,
    verdict: { codes: codesVerdict, refunds: refundVerdict, summary },
    notes,
    readiness: readinessOf(run, heldOut, acc, refunds),
    env: refundMetricsEnv(policy.metricPrecision),
    synthetic,
    automatic: true,
  };
}

const VERDICT_RU: Record<CodeVerdict["verdict"], string> = { pass: "проходит", "pending-labels": "ждёт разметки", fail: "не проходит", insufficient: "мало данных", "no-data": "нет данных" };
const cell = (s: string) => String(s).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** The labelled-pairs report as Markdown for the owner (Russian). */
export function accuracyMarkdown(a: AccuracyReport): string {
  const L: string[] = [];
  L.push(`# Точность сигналов брака по разметке (набор ${cell(a.bundle)})${a.synthetic ? " — СИНТЕТИКА" : ""}`, "");
  if (a.synthetic) L.push(`> **СИНТЕТИКА — пробный прогон на фикстурах, не разметка людей и не для G4.** ${cell(a.synthetic.reasons.join("; "))}`, "");
  L.push(`Создан ${a.createdAt}. Статус разметки: **${a.status === "labels-pending" ? "ответов людей нет" : a.status === "partial" ? "частично" : "полностью"}**; разметчиков ${a.labellers.length}; пар ${a.items}, у судьи есть ответ на ${a.judged}.`, "");
  if (a.labellers.length) {
    L.push("| Разметчик | Роль | Ответил | «Не могу сказать» |", "|---|---|---|---|");
    for (const l of a.labellers) L.push(`| ${cell(l.name)} | ${cell(l.role)} | ${l.answered} | ${l.unsure} |`);
    L.push("");
  }
  L.push("| Код | Пар | Судья против ключа | Судья против людей (все) | Судья, где люди видят брак | Люди видят брак | Вердикт |", "|---|---|---|---|---|---|---|");
  for (const g of a.groups) L.push(`| ${cell(g.group)}${g.stage0 ? "" : " (справочно)"} — ${cell(g.title)} | ${g.items} (контр. ${g.controls}) | ${pct(g.vsKey.rate)} [${iv(g.vsKey)}] | ${g.vsHumans?.n ? `${pct(g.vsHumans.rate)} [${iv(g.vsHumans)}], n ${g.vsHumans.n}` : "—"} | ${g.vsAgreed?.n ? `${pct(g.vsAgreed.rate)} [${iv(g.vsAgreed)}], n ${g.vsAgreed.n}` : "—"} | ${g.humansVsKey?.n ? `${pct(g.humansVsKey.rate)}, n ${g.humansVsKey.n}` : "—"} | ${g.pass == null ? "—" : g.pass ? "не ниже 85 % (по верхней границе)" : "< 85 % (верхняя граница)"} |`);
  L.push("", `Всего: судья против ключа ${pct(a.overall.vsKey.rate)} [${iv(a.overall.vsKey)}]${a.overall.vsHumans ? `; против людей ${pct(a.overall.vsHumans.rate)} [${iv(a.overall.vsHumans)}]` : ""}${a.overall.humansVsKey ? `; люди против ключа ${pct(a.overall.humansVsKey.rate)}` : ""}.`, "");
  if (a.groups.some((g) => g.vsAgreed)) L.push("Ворота людей — по парам, где большинство видит внесённый брак (или его отсутствие в контрольной паре); код не проходит, только если верхняя граница интервала Уилсона ниже 85 %. Пары, где люди брака не видят, — ниже отдельным списком.", "");
  if (a.disagreements.length) {
    L.push("## Судья и люди расходятся", "", "| Пара | Код | Истина | Судья | Большинство | Ответы | Комментарии |", "|---|---|---|---|---|---|---|");
    for (const d of a.disagreements.slice(0, 40)) L.push(`| ${cell(d.pair)} | ${cell(d.code)} | ${cell(d.truth)} | ${cell(d.judge ?? "—")} | ${cell(d.majority ?? "—")} | ${cell(Object.entries(d.answers).map(([k, v]) => `${k}: ${v}`).join(", "))} | ${cell(d.comments.join(" / ")) || "—"} |`);
    L.push("");
  }
  if (a.disputed.length) {
    L.push("## Люди не видят внесённый брак (или видят его в контрольной паре)", "", "| Пара | Код | Истина | Большинство |", "|---|---|---|---|");
    for (const d of a.disputed) L.push(`| ${cell(d.pair)} | ${cell(d.code)} | ${cell(d.truth)} | ${cell(d.majority)} |`);
    L.push("");
  }
  if (a.notes.length) L.push("## Оговорки", "", ...a.notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}

/** The codes report as Markdown for the owner and the G4 meeting (Russian). */
export function codesReportMarkdown(r: CodesReport): string {
  const L: string[] = [];
  const p = r.sources.pairs;
  L.push(`# Отчёт по кодам брака этапа 0 — к G4${r.synthetic ? " — СИНТЕТИКА, пробный прогон" : ""}`, "");
  if (r.synthetic) L.push(`> **СИНТЕТИКА — пробный прогон на фикстурах, не для G4.** ${cell(r.synthetic.reasons.join("; "))}`, "");
  L.push(`Создан ${r.createdAt}. Автоматический отчёт «Взгляда мастера», не экспертное заключение.`, "");
  L.push(`**Итог.** ${r.verdict.summary}`, "");
  L.push(`Пороги (17 §13, план 18): каждый код ≥ ${pct(r.thresholds.perCode)} на ≥ ${r.thresholds.minPairs} парах; авто-возврат ≥ ${pct(r.thresholds.refund)} (нижняя граница ≥ ${pct(r.thresholds.refundLower)}) на ≥ ${r.thresholds.refundCases} случаях.`, "");
  L.push(`Источники: пары — ${p ? `${cell(p.generator ?? "?")}, ${p.seed == null ? "основной набор (без зерна)" : `зерно ${p.seed}`}${p.extended ? `, по ${p.extended} на семейство` : ""}, ${p.heldOut ? "отложенный набор" : "**не отложенный набор**"}` : "нет"}; разметка — ${r.sources.labels ? `${cell(r.sources.labels.bundle)}, ${r.sources.labels.status}, разметчиков ${r.sources.labels.labellers}` : "нет"}; случаи возврата — ${r.sources.refunds ? r.sources.refunds.n : "нет"}.`, "");
  if (r.readiness?.length) {
    L.push("## Готовность данных к G4", "", "| Что | Готово | Подробно |", "|---|---|---|");
    const what = { pairs: "Расширенный набор пар", labels: "Разметка 40 пар", refunds: "Случаи возврата" } as const;
    for (const x of r.readiness) L.push(`| ${what[x.what]} | ${x.ok ? "да" : "нет"} | ${cell(x.detail)} |`);
    L.push("");
  }
  L.push("## Пять кодов брака", "", "| Код | Пары: n | Пары: точность [95 %] | Люди: точность судьи | Люди видят брак | Вердикт |", "|---|---|---|---|---|---|");
  const row = (c: CodeVerdict) => `| ${cell(c.group)} — ${cell(c.title)} | ${c.pairs ? `${c.pairs.n} (контр. ${c.pairs.controls})` : "—"} | ${c.pairs ? `${pct(c.pairs.decisions.rate, 1)} [${iv(c.pairs.decisions)}]` : "—"} | ${c.labels?.vsAgreed?.n ? `${pct(c.labels.vsAgreed.rate)} [${iv(c.labels.vsAgreed)}], n ${c.labels.vsAgreed.n}` : "—"} | ${c.labels?.humansVsKey?.n ? `${pct(c.labels.humansVsKey.rate)}, n ${c.labels.humansVsKey.n}` : "—"} | **${VERDICT_RU[c.verdict]}** — ${cell(c.why)} |`;
  for (const c of r.codes) L.push(row(c));
  L.push("", "Точность на парах — по решениям сторон: сторона с браком найдена, чистая сторона и контрольная пара молчат.", "");
  if (r.refunds) {
    const f = r.refunds;
    L.push("## Авто-возврат", "", `Случаев ${f.n} (из них теневых, решённых — ${f.shadow}): подтверждено людьми ${f.confirmed}, не брак ${f.notDefect}, «не уверен» ${f.unsure}. Точность ${pct(f.precision.rate, 1)} [${iv(f.precision)}] на ${f.precision.n} решённых — ${f.pass == null ? `мало случаев (нужно ≥ ${r.thresholds.refundCases})` : f.pass ? "проходит" : "не проходит"}. Вердикт по авто-возврату: **${r.verdict.refunds === "pass" ? "проходит" : r.verdict.refunds === "fail" ? "не проходит" : "ждём"}** (технические коды сами по себе ворота не проходят).`, "");
    if (Object.keys(f.byGateway).length) {
      L.push("| Код шлюза | n | Точность [95 %] |", "|---|---|---|");
      for (const [k, v] of Object.entries(f.byGateway)) L.push(`| ${cell(k)} | ${v.n} | ${pct(v.rate, 1)} [${iv(v)}] |`);
      L.push("");
    }
  }
  L.push("## Политика возврата для шлюза", "", "| Код по метрике | Источник | Точность | n | Нижняя граница | Включён | Почему |", "|---|---|---|---|---|---|---|");
  const pc = Object.entries(r.policy.codes);
  if (pc.length) for (const [k, v] of pc) L.push(`| ${cell(k)} | ${v.source === "cases" ? "случаи" : v.source === "pairs" ? "пары (справочно)" : "—"} | ${pct(v.precision, 1)} | ${v.n} | ${pct(v.lower, 1)} | ${v.enabled ? "да" : "нет"} | ${cell(v.why)} |`);
  else L.push("| — | — | — | — | — | нет | данных нет |");
  L.push("", "`RefundPolicy` (коды без числа — без авто-возврата; каждый возврат по метрике всё равно подтверждает слепой судья):", "", "```json", JSON.stringify({ threshold: r.policy.threshold, metricPrecision: r.policy.metricPrecision }, null, 1), "```", "");
  if (r.env) L.push("Строка для `.env` шлюза (ставит только владелец; пустая — возвраты по метрике остаются тенью):", "", "```", ...(r.synthetic ? ["# СИНТЕТИКА — не загружать"] : []), r.env, "```", "");
  if (r.others.length) {
    L.push("## Остальные коды (справочно, в ворота не входят)", "", "| Код | Пары: n | Пары: точность [95 %] | Люди | Вердикт |", "|---|---|---|---|---|");
    for (const c of r.others) L.push(`| ${cell(c.group)} — ${cell(c.title)} | ${c.pairs ? c.pairs.n : "—"} | ${c.pairs ? `${pct(c.pairs.decisions.rate, 1)} [${iv(c.pairs.decisions)}]` : "—"} | ${c.labels?.vsHumans?.n ? `${pct(c.labels.vsHumans.rate)}, n ${c.labels.vsHumans.n}` : "—"} | ${VERDICT_RU[c.verdict]} |`);
    L.push("");
  }
  if (r.notes.length) L.push("## Оговорки", "", ...r.notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}
