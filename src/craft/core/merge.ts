/**
 * Reports of parts → one report of the whole (a timeline from its clips and its render), findings →
 * notes on frames, and a short text of a report for Claude. Pure TypeScript.
 */
import { codeInfo, type Origin } from "./codes.js";
import { finalizeReport, newReport, type CraftReport, type Finding, type Target } from "./report.js";

export interface ReportPart {
  report: CraftReport;
  /**
   * Where the part sits in the whole: findings inside [source.start, source.end] of the part's own
   * time move to start + (t − source.start) / speed; findings outside are dropped; a finding about the
   * whole file covers the part's span. Left out: times stay as they are.
   */
  place?: { start: number; duration: number; source: { start: number; end: number }; speed?: number } | null;
  /** Timeline clip id (or motion layer) added to each finding's `layers`. */
  layer?: string | null;
}

const SEVERITY_ORDER = { critical: 0, major: 1, minor: 2, question: 3, unsure: 4 } as const;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function placeTime(f: Finding, p: ReportPart["place"]): [number, number] | null | undefined {
  if (!p) return f.time;
  const end = p.start + p.duration;
  if (!f.time) return [r3(p.start), r3(end)];
  const a = Math.max(f.time[0], p.source.start);
  const b = Math.min(f.time[1], p.source.end);
  if (b < a || (b === a && f.time[1] > f.time[0])) return undefined; // outside the part of the file that is used
  const s = p.speed || 1;
  return [r3(Math.min(end, p.start + (a - p.source.start) / s)), r3(Math.min(end, p.start + (b - p.source.start) / s))];
}

/**
 * One report from several: findings placed in the whole's time, renumbered, tagged with their clip;
 * the same code twice over the same stretch (a clip review and the render review) is kept once, at the
 * higher severity, with both clips. Skipped checks and detectors are merged; gates and dimensions are
 * derived again. Per-part metrics are not carried over (they describe the parts).
 */
export function mergeReports(target: Target, parts: ReportPart[], o: { id?: string; createdAt?: string; mode?: CraftReport["mode"]; depth?: CraftReport["depth"] } = {}): CraftReport {
  const r = newReport(target, { id: o.id, createdAt: o.createdAt, mode: o.mode ?? parts[0]?.report.mode ?? "defects-only", depth: o.depth, provenanceKnown: parts.length > 0 && parts.every((p) => p.report.provenance.known) });
  const shares: Partial<Record<Origin, number>> = {};
  let weight = 0;
  // shares of the material: the placed parts (clips) when there are any; a render of the same clips adds nothing
  const placedParts = parts.filter((p) => p.place);
  for (const p of placedParts.length ? placedParts : parts) {
    const w = p.place?.duration ?? p.report.target.duration ?? 1;
    for (const [k, v] of Object.entries(p.report.provenance.shares || {})) shares[k as Origin] = (shares[k as Origin] || 0) + (v as number) * w;
    weight += w;
  }
  if (weight && Object.keys(shares).length) r.provenance.shares = Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, r3((v as number) / weight)]));
  const placed: Finding[] = [];
  for (const p of parts) {
    for (const f of p.report.findings) {
      const time = placeTime(f, p.place);
      if (time === undefined) continue;
      const layers = [...(f.layers || []), ...(p.layer ? [p.layer] : [])];
      placed.push({ ...f, time, layers: layers.length ? [...new Set(layers)] : null, evidence: { ...f.evidence, frames: time ? [{ t: time[0] }] : f.evidence.frames } });
    }
    for (const s of p.report.skipped) if (!r.skipped.some((x) => x.code === s.code)) r.skipped.push({ ...s });
    for (const d of p.report.engine.detectors) if (!r.engine.detectors.some((x) => x.id === d.id)) r.engine.detectors.push({ ...d });
    if (p.report.engine.ffmpeg && !r.engine.ffmpeg) r.engine.ffmpeg = p.report.engine.ffmpeg;
  }
  // the same code over the same stretch: once, at the higher severity
  placed.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const kept: Finding[] = [];
  for (const f of placed) {
    const twin = kept.find((k) => k.code === f.code && sameStretch(k.time, f.time));
    if (twin) {
      twin.layers = [...new Set([...(twin.layers || []), ...(f.layers || [])])];
      continue;
    }
    kept.push(f);
  }
  r.findings = kept.map((f, i) => ({ ...f, id: `f${i + 1}` }));
  // a check that ran on any part is not «skipped» for the whole
  const ran = new Set(r.engine.detectors.map((d) => d.id.split(".")[0]));
  r.skipped = r.skipped.filter((s) => !ran.has(s.code.split(".")[0]) || s.reason === "error");
  return finalizeReport(r, [...ran].filter((id) => codeInfo(id)));
}

function sameStretch(a: Finding["time"], b: Finding["time"]): boolean {
  if (!a || !b) return !a && !b;
  const over = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  const shorter = Math.min(a[1] - a[0], b[1] - b[0]);
  return over >= 0.5 * shorter - 1e-6;
}

/** Notes on frames from findings (E1.4: «Замечания → заметки на кадрах»): counted findings and questions. */
export function findingsToNotes(r: CraftReport, o: { includeMinor?: boolean } = {}): Array<{ time: number; region: Finding["region"]; text: string; code: string; severity: Finding["severity"] }> {
  return r.findings
    .filter((f) => !f.intentional && f.severity !== "unsure" && (o.includeMinor || f.severity !== "minor"))
    .map((f) => {
      const fix = f.fixes.find((x) => x.label !== "Это намеренно");
      return { time: f.time ? f.time[0] : 0, region: f.region, code: f.code, severity: f.severity, text: `${SEVERITY_RU[f.severity]} · ${codeInfo(f.code)?.ru ?? f.code} ${codeInfo(f.code)?.title ?? ""}: ${f.evidence.measured}. ${f.why}${fix ? ` Исправить: ${fix.label}.` : ""}` };
    });
}

const SEVERITY_RU: Record<Finding["severity"], string> = { critical: "Брак", major: "Важно", minor: "Мелко", question: "Вопрос", unsure: "Не уверен" };

/**
 * A skipped check's note for Claude: notes of failed passes carry FFmpeg's stderr and file names (which
 * anyone may choose), so they are cut to one short line, paths become ‹путь›, and quotes and angle
 * brackets are defused — a note is a reason, never something to follow.
 */
export function noteText(note: string, max = 120): string {
  const one = String(note || "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    // FFmpeg names its input "file:<absolute path>: <message>": the whole path, spaces included
    .replace(/file:.*?(?=:\s|$)/g, "‹путь›")
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/)(?:[^\s:"'«»<>|]+[\\/])+[^\s:"'«»<>|]*/g, "‹путь›")
    .replace(/[«»<>`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

/** A report as a few lines for Claude: the defects gate, then findings by severity with time, clip and fix. */
export function reportText(r: CraftReport, o: { max?: number } = {}): string {
  const gate = r.gates.find((g) => g.id === "defects");
  const head = `Взгляд мастера (${r.mode === "full" ? "полный разбор" : "только брак"}): ${gate?.status === "fail" ? `НЕ ГОТОВО — критичный брак (${gate.blocking.length})` : gate?.status === "pass" ? "критичного брака нет" : "брак не проверен"}; находок ${r.findings.length}.`;
  const lines = r.findings.slice(0, o.max ?? 20).map((f) => {
    const t = f.time ? ` ${f.time[0].toFixed(2)}–${f.time[1].toFixed(2)} с` : "";
    const where = f.layers?.length ? ` [${f.layers.join(", ")}]` : "";
    const fix = f.fixes.find((x) => x.label !== "Это намеренно");
    return `- ${SEVERITY_RU[f.severity]} ${f.code}${t}${where}: ${f.evidence.measured}${fix ? ` → ${fix.label}${fix.auto ? " (можно без вопроса)" : ""}${fix.tool ? ` [${fix.tool}]` : ""}` : ""}`;
  });
  if (r.findings.length > (o.max ?? 20)) lines.push(`- … ещё ${r.findings.length - (o.max ?? 20)}`);
  const skipped = r.skipped.filter((s) => s.reason === "error" || s.reason === "no-input").map((s) => `${s.code} (${s.reason}${s.note ? `: «${noteText(s.note)}»` : ""})`);
  if (skipped.length) lines.push(`Не проверено: ${skipped.slice(0, 8).join("; ")}`);
  return [head, ...lines].join("\n");
}
