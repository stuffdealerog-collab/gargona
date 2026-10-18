/**
 * Van Westendorp price sensitivity meter (E8.7, Obsidian «04 Экономика» §15): four questions per
 * respondent — too cheap, a bargain, expensive, too expensive — and four intersections of the
 * cumulative curves. Variant used: PMC = «too cheap» × «not cheap», PME = «too expensive» × «not
 * expensive», OPP = «too cheap» × «too expensive», IPP = «cheap» × «expensive». The acceptable price
 * range is PMC…PME. Isomorphic module.
 */
import type { VanWestendorpPoints } from "./api-types.ts";

export interface PriceAnswers {
  tooCheap: number;
  cheap: number;
  expensive: number;
  tooExpensive: number;
}

/** The answers make sense only in ascending order (the form and the API refuse anything else). */
export function pricesInOrder(a: PriceAnswers): boolean {
  return a.tooCheap >= 0 && a.tooCheap <= a.cheap && a.cheap <= a.expensive && a.expensive <= a.tooExpensive;
}

type Curve = (p: number) => number;

/** First price where the falling curve `down` meets the rising curve `up`, interpolated on the grid. */
function crossing(grid: number[], down: Curve, up: Curve): number | null {
  let prevP: number | null = null;
  let prevF = 0;
  for (const p of grid) {
    const f = down(p) - up(p);
    if (f <= 0) {
      if (prevP == null || f === 0) return p;
      const x = prevP + ((p - prevP) * prevF) / (prevF - f);
      return Math.round(x * 100) / 100;
    }
    prevP = p;
    prevF = f;
  }
  return null;
}

export function vanWestendorp(rows: readonly PriceAnswers[]): Omit<VanWestendorpPoints, "segment" | "currency"> {
  const n = rows.length;
  if (!n) return { responses: 0, pmc: null, opp: null, ipp: null, pme: null };
  const grid = [...new Set(rows.flatMap((r) => [r.tooCheap, r.cheap, r.expensive, r.tooExpensive]))].sort((a, b) => a - b);
  const share = (pred: (r: PriceAnswers) => boolean) => rows.filter(pred).length / n;
  const tooCheap: Curve = (p) => share((r) => r.tooCheap >= p);
  const cheap: Curve = (p) => share((r) => r.cheap >= p);
  const expensive: Curve = (p) => share((r) => r.expensive <= p);
  const tooExpensive: Curve = (p) => share((r) => r.tooExpensive <= p);
  const notCheap: Curve = (p) => 1 - cheap(p);
  const notExpensive: Curve = (p) => 1 - expensive(p);
  return {
    responses: n,
    pmc: crossing(grid, tooCheap, notCheap),
    opp: crossing(grid, tooCheap, tooExpensive),
    ipp: crossing(grid, cheap, expensive),
    pme: crossing(grid, notExpensive, tooExpensive),
  };
}

/**
 * Pricing segment of a respondent (04 §3.1): SMM and agencies → «producer»; own Claude → «studio»;
 * Uzbekistan without Claude → «start»; everyone else without Claude → «creator».
 */
export function surveySegment(r: { country: string; role: string | null; hasClaude: string | null }): string {
  if (r.role === "smm") return "producer";
  if (r.hasClaude === "yes") return "studio";
  if (r.country === "UZ") return "start";
  return "creator";
}

/** Points per (segment, currency) plus «all» per currency; segments with no answers are left out. */
export function vanWestendorpBySegment(
  rows: ReadonlyArray<PriceAnswers & { currency: string; country: string; role: string | null; hasClaude: string | null }>,
): VanWestendorpPoints[] {
  const groups = new Map<string, { segment: string; currency: string; rows: PriceAnswers[] }>();
  const add = (segment: string, currency: string, r: PriceAnswers) => {
    const key = `${segment}|${currency}`;
    const g = groups.get(key) ?? { segment, currency, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  };
  for (const r of rows) {
    add("all", r.currency, r);
    add(surveySegment(r), r.currency, r);
  }
  return [...groups.values()]
    .map((g) => ({ segment: g.segment, currency: g.currency, ...vanWestendorp(g.rows) }))
    .sort((a, b) => a.currency.localeCompare(b.currency) || (a.segment === "all" ? -1 : b.segment === "all" ? 1 : a.segment.localeCompare(b.segment)));
}
