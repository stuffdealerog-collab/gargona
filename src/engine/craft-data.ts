// The «Брак» panel's data in the project (schema revision 2.2, plan 18 E1.4; stream 3 «Данные»).
//
//   ReviewNote.craft / resolvedBy    a note's finding and who closed it            notes.add / notes.resolve (studio.ts)
//   Project.craftMarks               «Это намеренно» for this project             craft.marks.set {scope: "project"}
//   Brand.craftMarks                 «Это намеренно» for the style (brand kit)    craft.marks.set {scope: "brand" | "style"}
//   Project.craftFeedback            what became of the notes (usefulness)        craft.feedback.add (no undo step)
//   Clip.splitOf                     a split's right part keeps its lineage       followSplit (timeline.splitClip / removeRange)
//
// Marks and feedback are the creator's word: only the interface and the editor itself ("ui", "system")
// write them, never a call from Claude (17 §6.7). A note's craft link is written by the editor's own
// review; Claude's notes.add carries one only when the host vouches for it (Engine.vouchCraftLink: the
// link of a finding of a review this editor made, src/main/craft-commands.ts craftLinkProblem).
// The panel logic itself (validateMarks, sameFinding, usefulness) is src/craft/core/panel.ts (stream 4).
import { MARKS_SCHEMA, validateMarks, type CraftNoteLink as PanelLink, type FeedbackEvent, type IntentionalMark, type MarkStore } from "../craft/core/panel";
import type { Severity } from "../craft/core/codes";
import { CRAFT_FEEDBACK_MAX, type CraftFeedback, type CraftMark, type CraftMarkStore, type CraftNoteLink, type CraftSeverity, type Project, type ReviewNote } from "../shared/types";
import type { CommandContext, Engine } from "./engine";

// The stored shapes (src/shared/types.ts, usable by the interface) are the panel's own: a drift on
// either side fails the typecheck here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const SHAPES_AGREE: [Same<CraftMark, IntentionalMark>, Same<CraftMarkStore, MarkStore>, Same<CraftNoteLink, PanelLink>, Same<CraftSeverity, Severity>, Same<Omit<CraftFeedback, "findingId" | "reportId" | "at">, Omit<FeedbackEvent, "at">>] = [true, true, true, true, true];
void SHAPES_AGREE;

const SEVERITIES: readonly CraftSeverity[] = ["critical", "major", "minor", "question", "unsure"];
const OUTCOMES: readonly CraftFeedback["outcome"][] = ["accepted", "intentional", "useless", "ignored"];
const RESOLVERS: readonly NonNullable<ReviewNote["resolvedBy"]>[] = ["person", "claude", "recheck"];
/** Clips or layers one link or mark may name. */
const LAYERS_MAX = 64;
const EPS = 1e-6;

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isRange = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && fin(v[0]) && fin(v[1]) && v[0] <= v[1];
const isIso = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- shapes read from a file or a call

/** A note's craft link as stored (known fields, bounded sizes), or null when it is not one. */
export function cleanCraftLink(x: unknown): CraftNoteLink | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const l = x as Record<string, unknown>;
  const code = str(l.code, 120);
  const reportId = str(l.reportId, 200);
  const findingId = str(l.findingId, 200);
  const key = str(l.key, 400);
  const severity = SEVERITIES.find((s) => s === l.severity);
  if (!code || !reportId || !findingId || !key || !severity) return null;
  let range: [number, number] | null = null;
  if (l.range !== null && l.range !== undefined) {
    if (!isRange(l.range)) return null;
    range = [l.range[0], l.range[1]];
  }
  let layers: string[] | null = null;
  if (l.layers !== null && l.layers !== undefined) {
    if (!Array.isArray(l.layers) || l.layers.length > LAYERS_MAX || !l.layers.every((v) => typeof v === "string" && v && v.length <= 200)) return null;
    layers = l.layers.length ? [...(l.layers as string[])] : null;
  }
  return { code, severity, reportId, findingId, key, range, layers };
}

/** Who resolved a note, when it is one of the known resolvers. */
export function cleanResolvedBy(x: unknown): ReviewNote["resolvedBy"] | undefined {
  return RESOLVERS.find((r) => r === x);
}

/**
 * A mark store read from a file or a call: the store (cloned) when validateMarks finds nothing and every
 * mark belongs to `scope` ("project": project marks, "brand": style marks); otherwise the problems.
 */
export function checkMarkStore(x: unknown, scope: "project" | "brand"): { store: CraftMarkStore } | { problems: string[] } {
  const problems = validateMarks(x);
  if (!problems.length) {
    const want = scope === "project" ? "project" : "style";
    (x as CraftMarkStore).marks.forEach((m, i) => {
      if (m.scope !== want) problems.push(`marks[${i}].scope: a ${scope === "project" ? "project" : "brand kit"} store holds ${want} marks only`);
    });
  }
  return problems.length ? { problems } : { store: clone(x as CraftMarkStore) };
}

/** One feedback event (known fields), or null. `at` defaults to now. */
export function cleanFeedbackEvent(x: unknown, now = new Date().toISOString()): CraftFeedback | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const e = x as Record<string, unknown>;
  const code = str(e.code, 120);
  const outcome = OUTCOMES.find((o) => o === e.outcome);
  if (!code || !outcome) return null;
  if (e.at !== undefined && e.at !== null && !isIso(e.at)) return null;
  const out: CraftFeedback = { code, outcome, at: isIso(e.at) ? e.at : now };
  const severity = SEVERITIES.find((s) => s === e.severity);
  if (severity) out.severity = severity;
  const findingId = str(e.findingId, 200);
  if (findingId) out.findingId = findingId;
  const reportId = str(e.reportId, 200);
  if (reportId) out.reportId = reportId;
  return out;
}

/**
 * The craft fields of a file (normalizeProject; revision 2.2): links and resolvers of notes cleaned (a
 * damaged link is dropped, the note stays), mark stores checked with validateMarks — an invalid store is
 * dropped whole with a warning, the project still opens — and the feedback log bounded.
 */
export function readCraftFields(raw: any, p: Project, warnings: string[]) {
  for (const n of p.notes || []) {
    const link = n.craft !== undefined ? cleanCraftLink(n.craft) : null;
    if (link) n.craft = link;
    else delete n.craft;
    const by = n.status === "resolved" ? cleanResolvedBy(n.resolvedBy) : undefined;
    if (by) n.resolvedBy = by;
    else delete n.resolvedBy;
  }
  const marks = (x: unknown, scope: "project" | "brand"): CraftMarkStore | undefined => {
    if (x === undefined || x === null) return undefined;
    const r = checkMarkStore(x, scope);
    if ("store" in r) return r.store.marks.length ? r.store : undefined;
    warnings.push(`«Это намеренно» marks of the ${scope === "project" ? "project" : "brand kit"} could not be read and were left out (${r.problems.slice(0, 3).join("; ")}${r.problems.length > 3 ? "; …" : ""}): the findings they covered are shown again.`);
    return undefined;
  };
  const own = marks(raw.craftMarks, "project");
  if (own) p.craftMarks = own;
  if (p.brand && typeof p.brand === "object") {
    const style = marks((p.brand as { craftMarks?: unknown }).craftMarks, "brand");
    p.brand = { ...p.brand };
    if (style) p.brand.craftMarks = style;
    else delete p.brand.craftMarks;
  }
  if (Array.isArray(raw.craftFeedback)) {
    const log = raw.craftFeedback.map((e: unknown) => cleanFeedbackEvent(e, "")).filter((e: CraftFeedback | null): e is CraftFeedback => !!e && !!e.at);
    if (log.length) p.craftFeedback = log.slice(-CRAFT_FEEDBACK_MAX);
  }
}

// ---------------------------------------------------------------- what follows an edit

/**
 * A split gave the part of clip `from` right of the cut the new id `to` (timeline.splitClip at t: the
 * cut is [t, t]; timeline.removeRange: the removed [start, end], in program time before the edit).
 * Craft links of notes and project marks naming `from` follow the part they lie on: only right of the
 * cut → `to`; across it → both ids (one stretch over two clips, as sameFinding pairs them).
 */
export function followSplit(p: Project, from: string, to: string, cut: { start: number; end: number }) {
  const side = (a: number, b: number) => {
    const left = a < cut.start - EPS;
    const right = a === b ? a >= cut.end - EPS : b > cut.end + EPS;
    return right ? (left ? "both" : "right") : "left";
  };
  const repin = (layers: string[], where: "left" | "right" | "both") => (where === "right" ? layers.map((l) => (l === from ? to : l)) : where === "both" ? [...layers, to] : layers);
  for (const n of p.notes || []) {
    const l = n.craft;
    if (!l?.layers?.includes(from) || l.layers.includes(to)) continue;
    const [a, b] = l.range ?? [n.time, n.time];
    l.layers = repin(l.layers, side(a, b));
  }
  const store = p.craftMarks;
  for (const m of store?.marks || []) {
    if (!m.layers?.includes(from) || m.layers.includes(to)) continue;
    // A mark on the whole clip (no stretch) covers both parts.
    m.layers = repin(m.layers, isRange(m.time) ? side(m.time[0], m.time[1]) : "both");
  }
}

/**
 * A ripple cut of [cs, ce] in program time: the stretches of craft links and project marks follow it as
 * the notes and markers do (after the cut: left by its length; inside it: onto the cut point).
 */
export function shiftCraftTimes(p: Project, cs: number, ce: number) {
  const len = ce - cs;
  const move = (t: number) => (t >= ce ? Math.max(0, t - len) : t > cs ? cs : t);
  const range = (r: [number, number]): [number, number] => {
    const a = move(r[0]);
    return [a, Math.max(a, move(r[1]))];
  };
  for (const n of p.notes || []) if (n.craft?.range) n.craft.range = range(n.craft.range);
  for (const m of p.craftMarks?.marks || []) if (isRange(m.time)) m.time = range(m.time);
}

// ---------------------------------------------------------------- notes.add / notes.resolve parameters

/**
 * The craft link a notes.add call may store, or undefined. From the interface and the editor: checked
 * for shape. From Claude: refused, unless the host vouches that the link is its own review's
 * (Engine.vouchCraftLink) — a forged link would tie Claude's note to a finding it does not describe.
 */
export function noteCraftParam(engine: Engine, x: unknown, ctx: CommandContext): CraftNoteLink | undefined {
  if (x === undefined || x === null) return undefined;
  const link = cleanCraftLink(x);
  if (!link) throw new Error("notes.add: craft must be a craft link { code, severity, reportId, findingId, key, range, layers } as the craft review gave it");
  if (ctx.source === "claude") {
    const why = engine.vouchCraftLink ? engine.vouchCraftLink(link) : "the editor has no craft review to check it against";
    if (why) throw new Error(`notes.add refused: a craft link is written by the editor's own review, not by a call (${why}). Pin your own note without craft.`);
  }
  return link;
}

/**
 * Who resolves a note: Claude's call is always "claude", whatever it passes; the interface defaults to
 * "person"; the editor's own calls pass it (craft.recheck: "recheck") or leave it unknown.
 */
export function noteResolver(x: unknown, ctx: CommandContext): ReviewNote["resolvedBy"] | undefined {
  if (ctx.source === "claude") return "claude";
  if (x === undefined || x === null) return ctx.source === "ui" ? "person" : undefined;
  const by = cleanResolvedBy(x);
  if (!by) throw new Error(`notes.resolve: resolvedBy is one of ${RESOLVERS.join(", ")}`);
  return by;
}

// ---------------------------------------------------------------- commands

const personOrEditor = (method: string, ctx: CommandContext, what: string) => {
  if (ctx.source !== "ui" && ctx.source !== "system") throw new Error(`${method}: ${what} is the creator's own word in the «Брак» panel (17 §6.7) — Claude never writes it. Ask the creator.`);
};

export function registerCraftData(engine: Engine) {
  const R = engine.registerCommand.bind(engine);

  // «Это намеренно» stores, set whole (craft.mark / craft.unmark compute them: src/main/craft-commands.ts).
  // An undo step of its own; scope "style" is the brand kit's store (the mark's own scope word).
  R("craft.marks.set", {
    mutates: true,
    handler: (q, ctx) => {
      personOrEditor("craft.marks.set", ctx, "«Это намеренно»");
      const scope = q.scope === "project" ? "project" : q.scope === "brand" || q.scope === "style" ? "brand" : null;
      if (!scope) throw new Error('craft.marks.set: scope is "project" or "brand" ("style")');
      let store: CraftMarkStore | undefined;
      if (q.store !== null && q.store !== undefined) {
        const r = checkMarkStore(q.store, scope);
        if ("problems" in r) throw new Error(`craft.marks.set: the store is not valid (${r.problems.slice(0, 5).join("; ")})`);
        if (r.store.marks.length) store = r.store;
      }
      const p = engine.project;
      if (scope === "project") {
        if (store) p.craftMarks = store;
        else delete p.craftMarks;
      } else {
        const brand = { ...(p.brand || {}) };
        if (store) brand.craftMarks = store;
        else delete brand.craftMarks;
        p.brand = brand;
      }
      return { scope, store: store ?? { schema: MARKS_SCHEMA, marks: [] as CraftMark[] } };
    },
    summary: (_q, r) => `«Это намеренно» (${r?.scope}): ${r?.store?.marks?.length ?? 0} mark(s)`,
  });

  // What became of a note (17 §13): a log line, never an undo step, kept across undo (history.undo).
  R("craft.feedback.add", {
    mutates: true,
    noUndo: true,
    handler: (q, ctx) => {
      personOrEditor("craft.feedback.add", ctx, "a rating of a finding");
      const ev = cleanFeedbackEvent(q);
      if (!ev) throw new Error(`craft.feedback.add: { code, outcome: ${OUTCOMES.join(" | ")}, severity?, at? (ISO), findingId?, reportId? }`);
      const p = engine.project;
      const log = [...(p.craftFeedback || []), ev];
      p.craftFeedback = log.slice(-CRAFT_FEEDBACK_MAX);
      return { ok: true, event: ev, count: p.craftFeedback.length };
    },
    summary: (q) => `«Брак» feedback: ${q?.outcome} (${q?.code})`,
  });
}
