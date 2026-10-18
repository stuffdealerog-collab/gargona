// The «Брак» panel's engine commands (plan 18 E1.4; src/craft/docs/defects-panel.md «Handoffs», stream 1).
//
//   craft.review   {target?, mediaId?, path?, origin?, mode?, platform?}  read  the craft judge (every client)
//   craft.panel    {fresh?}                                    read     gargona.craft-panel/1 of the last timeline review
//   craft.fix      {ids, recheck?}                             edit     engine cuts in ONE undo step; Claude's fixes as one prompt
//   craft.mark     {findingId, scope, reason?}                 edit     «Это намеренно» — the creator only (ui)
//   craft.unmark   {markId}                                    edit     «Снять отметку» — the creator only (ui)
//   craft.feedback {findingId, outcome}                        no undo  «Бесполезно» and the other outcomes (not Claude)
//   craft.recheck  {reportId?, ids?, scopes?}                  no undo  after a fix: afterRecheck + syncNotes → notes
//
// Every review is remembered here (per engine): the panel reads the project's last timeline report, and a
// note Claude pins with a craft link must name a finding of a report this editor made (craftRefusal).
// Marks live in the project (project scope) and the brand kit (style scope) through stream 3's
// craft.marks.set; feedback through craft.feedback.add; notes through notes.add {craft} and
// notes.resolve {resolvedBy}.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CommandContext, Engine } from "../engine/engine";
import { assetFolder } from "../engine/assets";
import { findBinaries } from "../engine/ffmpeg";
import { judgeOrigin } from "../engine/provenance";
import { runCraftReview, within, type CraftReviewArgs, type MediaLike, type ProjectLike } from "../craft/signals/tool";
import { afterRecheck, applyMarks, buildPanel, findingKey, fixRequests, linkNotes, markIntentional, MarkError, MARKS_SCHEMA, syncNotes, unmark, type FixRequest, type IntentionalMark, type ItemState, type MarkContext, type MarkStore, type NoteLike, type WorkMode } from "../craft/core/panel";
import type { CraftReport, Finding } from "../craft/core/report";

/** Reports kept for craft links (any target), newest last. */
const REPORTS_KEPT = 24;
/** Findings one craft.fix / craft.feedback call may name. */
const IDS_MAX = 200;
/** The reply a mark leaves on its note (panel.ts INTENTIONAL_REPLY: syncNotes reads it). */
const MARK_REPLY = "Отмечено «намеренно»";
const OUTCOMES = ["accepted", "intentional", "useless", "ignored"] as const;
type Outcome = (typeof OUTCOMES)[number];

/** Methods only the creator calls (the interface): never Claude over the bridge (§6.7, §8.4). */
export const PERSON_ONLY = /^craft\.(mark|unmark|feedback|marks\.set|feedback\.add)$/;
/** craft.recheck is the editor's own step after a fix (never Claude's: a full fresh review of every clip). */
const RECHECK_REFUSAL = "craft.recheck is run by the editor after a fix: call craft_review to look again.";

/** Timeline reports kept per project: an undo of a fix finds the review of the timeline it brings back. */
const TIMELINE_KEPT = 8;

interface Book {
  byId: Map<string, CraftReport>;
  /** Timeline reviews per project id, newest last, with the timeline each one looked at (timelineSig). */
  timeline: Map<string, Array<{ report: CraftReport; sig: string }>>;
  /**
   * Host states of a report's findings (a fix running or refused), by report id, with the timeline they hold
   * for: after an undo of the fix the timeline is another one and the states no longer show.
   */
  states: Map<string, { sig: string; states: Record<string, ItemState> }>;
  /** The review the panel showed last per project (a new review, or one an undo brought back). */
  current: Map<string, string>;
  /** Fresh reviews running per project (one at a time). */
  fresh: Map<string, Promise<CraftReport>>;
  /** Background work (re-checks after a fix). */
  busy: Set<Promise<unknown>>;
}
const books = new WeakMap<Engine, Book>();
function book(engine: Engine): Book {
  let b = books.get(engine);
  if (!b) books.set(engine, (b = { byId: new Map(), timeline: new Map(), states: new Map(), current: new Map(), fresh: new Map(), busy: new Set() }));
  return b;
}

/** What a timeline review depends on: the tracks and the media files (not notes, marks or the brand kit). */
export function timelineSig(engine: Engine): string {
  const p = engine.project;
  return crypto
    .createHash("sha1")
    .update(JSON.stringify([p.tracks, p.media.map((m) => [m.id, m.path])]))
    .digest("hex");
}

/**
 * Remember a review: by id (craft links), and as the panel's report when it is a timeline review of a
 * project. `sig`: the timeline it looked at (timelineSig when the review started; default: now).
 */
export function rememberReport(engine: Engine, report: CraftReport, projectId: string | null, sig = timelineSig(engine)): void {
  const b = book(engine);
  b.byId.delete(report.id);
  b.byId.set(report.id, report);
  if (projectId && (report.target.kind === "timeline" || report.target.kind === "project")) {
    const list = (b.timeline.get(projectId) || []).filter((x) => x.report.id !== report.id);
    list.push({ report, sig });
    b.timeline.set(projectId, list.slice(-TIMELINE_KEPT));
    b.current.set(projectId, report.id);
  }
  if (b.byId.size <= REPORTS_KEPT) return;
  // The oldest report no panel shows goes first: a session of clip reviews (target=media) never pushes out
  // the timeline review «Брак» shows, its craft links (craftLinkProblem) or its «fixing» states.
  const held = new Set<string>([report.id]);
  for (const list of b.timeline.values()) for (const x of list) held.add(x.report.id);
  while (b.byId.size > REPORTS_KEPT) {
    let old: string | undefined;
    for (const id of b.byId.keys())
      if (!held.has(id)) {
        old = id;
        break;
      }
    // only timeline reviews are left (more projects than the cap): the oldest of them, never this one
    old ??= [...b.byId.keys()].find((id) => id !== report.id);
    if (old === undefined) break;
    b.byId.delete(old);
    b.states.delete(old);
  }
}

/**
 * The panel's report of the open project: the newest review of the timeline as it is now (after an undo:
 * the review from before the fix); else the review whose fix made this timeline (its re-check is not in
 * yet); else the one shown last (the panel shows the last review, 17 §8.8, until the next one).
 */
function lastReport(engine: Engine): CraftReport | null {
  const b = book(engine);
  const pid = fields(engine).id;
  const list = b.timeline.get(pid);
  if (!list?.length) return null;
  const sig = timelineSig(engine);
  const pick = (r: CraftReport) => (b.current.set(pid, r.id), r);
  for (let i = list.length - 1; i >= 0; i--) if (list[i].sig === sig) return pick(list[i].report);
  for (let i = list.length - 1; i >= 0; i--) if (b.states.get(list[i].report.id)?.sig === sig) return pick(list[i].report);
  const shown = list.find((x) => x.report.id === b.current.get(pid));
  return (shown ?? list[list.length - 1]).report;
}

/** Resolves when the background re-checks have finished (tests, shutdown). */
export async function craftIdle(engine: Engine): Promise<void> {
  const b = book(engine);
  while (b.busy.size) await Promise.allSettled([...b.busy]);
}

// ---------------------------------------------------------------- project fields (stream 3's schema)

/** The craft fields of a project (Project.craftMarks / Brand.craftMarks / craftFeedback, stream 3). */
interface CraftFields {
  id: string;
  mode?: string;
  craftMarks?: unknown;
  brand?: { craftMarks?: unknown } | null;
  notes?: unknown[];
}
const fields = (engine: Engine) => engine.project as unknown as CraftFields;

/** A stored mark list as a store: MarkStore, or a bare IntentionalMark[] (the doc's first shape). */
export function marksOf(x: unknown): MarkStore {
  const list = Array.isArray(x) ? x : x && typeof x === "object" && Array.isArray((x as MarkStore).marks) ? (x as MarkStore).marks : [];
  return { schema: MARKS_SCHEMA, marks: list.filter((m): m is IntentionalMark => !!m && typeof m === "object") };
}
function stores(engine: Engine): { project: MarkStore; style: MarkStore; all: MarkStore } {
  const p = fields(engine);
  const project = marksOf(p.craftMarks);
  const style = marksOf(p.brand?.craftMarks);
  return { project, style, all: { schema: MARKS_SCHEMA, marks: [...project.marks, ...style.marks] } };
}
/** «Авто» belongs to a channel, not to a project (types.ts ProjectMode): a project is «Про» or «Быстрый». */
const workMode = (engine: Engine): WorkMode => (fields(engine).mode === "fast" ? "fast" : "pro");
const markCtx = (engine: Engine): MarkContext => ({ projectId: fields(engine).id, styleId: null, mode: workMode(engine) });
const notesOf = (engine: Engine): NoteLike[] => ((fields(engine).notes || []) as NoteLike[]).filter((n) => !!n && typeof n === "object");

const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const idList = (q: any): string[] => [...new Set<string>((Array.isArray(q?.ids) ? q.ids : typeof q?.id === "string" ? [q.id] : []).filter((x: unknown): x is string => typeof x === "string" && !!x && x.length <= 200))].slice(0, IDS_MAX);

// ---------------------------------------------------------------- craft.review

/**
 * The craft judge for every client (plan 18 E1.2, stream 4's src/craft/signals/tool.ts): engine command
 * `craft.review`, read-only. Origin comes from the decision log (judgeOrigin), never from the caller for a
 * known medium. target=file only reads a file of this project: its asset folder (<name>.assets or the
 * unsaved project's workspace) or a file a media item or a reference of the project is — compared after
 * resolving links (realpath, `within`), and the resolved path is the one that is read. Every report is
 * remembered (rememberReport); the result carries the note drafts with their craft links.
 */
export function registerCraftReview(engine: Engine): boolean {
  // An engine without a command registry (a stand-in in tests) or one that has the command already.
  if (typeof engine.registerCommand !== "function" || engine.listCommands().includes("craft.review")) return false;
  engine.registerCommand("craft.review", {
    mutates: false,
    handler: async (q) => {
      const p = engine.project;
      const sig = timelineSig(engine);
      const real = (f: string) => {
        try {
          return fs.realpathSync.native(path.resolve(f));
        } catch {
          return null;
        }
      };
      const allowPath = (file: string): boolean => {
        if (within(assetFolder(p, engine.cacheDir), file)) return true;
        const target = real(file);
        if (!target) return false;
        const own = [...p.media.map((m) => m.path), ...(p.references || []).map((r) => r.path)].filter((x): x is string => typeof x === "string" && x.length > 0);
        return own.some((f) => real(f) === target);
      };
      let bins: { ffmpeg?: string; ffprobe?: string } = {};
      try {
        bins = findBinaries();
      } catch {
        /* the review says what it could not measure */
      }
      const args: CraftReviewArgs = {
        target: q.target === "media" || q.target === "timeline" || q.target === "file" ? q.target : undefined,
        mediaId: typeof q.mediaId === "string" ? q.mediaId : undefined,
        path: typeof q.path === "string" ? q.path : undefined,
        origin: typeof q.origin === "string" ? (q.origin as CraftReviewArgs["origin"]) : undefined,
        mode: q.mode === "full" ? "full" : q.mode === "defects-only" ? "defects-only" : undefined,
        // К10 aspect-mismatch: the frame against the platform's full-screen format (tool.ts targetPlatform)
        platform: typeof q.platform === "string" ? q.platform : undefined,
      };
      const r = await runCraftReview(args, {
        ffmpeg: bins.ffmpeg,
        ffprobe: bins.ffprobe,
        project: p as unknown as ProjectLike,
        analysis: (id) => (p.media.some((m) => m.id === id) ? (engine.getAnalysis(id) as any) : null),
        originOf: (m: MediaLike) => judgeOrigin(p, m.id) as any,
        allowPath,
      });
      rememberReport(engine, r.report, p.id, sig);
      const gate = r.report.gates.find((g) => g.id === "defects");
      return { text: r.text, notes: r.notes, drafts: r.drafts, gate: gate?.status ?? null, findings: r.report.findings.length, reportId: r.report.id };
    },
    summary: (q, r) => `Craft review (${q?.target || (q?.mediaId ? "media" : q?.path ? "file" : "timeline")}): ${r?.gate === "fail" ? "critical defects" : r?.gate === "pass" ? "no critical defects" : "not checked"}, ${r?.findings ?? 0} finding(s)`,
  });
  return true;
}

/**
 * The project's last timeline report, or a fresh review. One review at a time per project: a read joins the
 * running one; `fresh` (a re-check after an edit) waits for it and starts its own, so it sees the edit.
 */
async function panelReport(engine: Engine, fresh = false): Promise<CraftReport> {
  const b = book(engine);
  const pid = fields(engine).id;
  const have = lastReport(engine);
  if (have && !fresh) return have;
  const running = b.fresh.get(pid);
  if (running && !fresh) return running;
  if (running) await running.catch(() => null);
  const run: Promise<CraftReport> = (async () => {
    const res = await engine.invoke("craft.review", { target: "timeline" });
    const r = typeof res?.reportId === "string" ? b.byId.get(res.reportId) : undefined;
    if (!r) throw new Error("craft.review gave no timeline report");
    return r;
  })().finally(() => {
    if (b.fresh.get(pid) === run) b.fresh.delete(pid);
  });
  b.fresh.set(pid, run);
  return run;
}

/** The panel's report with the marks applied (what the creator sees), or an error when there is none yet. */
function shownReport(engine: Engine): CraftReport {
  const base = lastReport(engine);
  if (!base) throw new Error("No craft review of this project yet: open «Брак» (craft.panel) or run craft.review first.");
  return applyMarks(base, stores(engine).all, markCtx(engine)).report;
}

function findingOf(report: CraftReport, id: unknown): Finding {
  const f = typeof id === "string" ? report.findings.find((x) => x.id === id) : undefined;
  if (!f) throw new Error(`No finding ${JSON.stringify(id)} in the last craft review (${report.id}): open «Брак» again.`);
  return f;
}

// ---------------------------------------------------------------- craft links (notes.add from Claude)

const sameRange = (a: unknown, b: [number, number] | null) =>
  b === null ? a === null || a === undefined : Array.isArray(a) && a.length === 2 && Math.abs(Number(a[0]) - b[0]) < 1e-6 && Math.abs(Number(a[1]) - b[1]) < 1e-6;
const sameLayers = (a: unknown, b: string[] | null | undefined) => {
  const want = b?.length ? [...b].sort() : null;
  if (!want) return a === null || a === undefined || (Array.isArray(a) && !a.length);
  return Array.isArray(a) && a.length === want.length && [...a].map(String).sort().every((x, i) => x === want[i]);
};

/**
 * Why a craft link is not one this editor made (null: it is the link of a finding of a remembered review,
 * as craft.review's drafts carry it). A forged link would tie Claude's note to a finding it does not
 * describe: a re-check would then close it, or the panel would show the wrong note.
 */
export function craftLinkProblem(engine: Engine, link: unknown): string | null {
  if (!link || typeof link !== "object" || Array.isArray(link)) return "craft must be the craft link of a craft_review note";
  const l = link as Record<string, unknown>;
  const report = typeof l.reportId === "string" ? book(engine).byId.get(l.reportId) : undefined;
  if (!report) return "its report is not a craft review this editor made (run craft_review and pin its notes as given)";
  const f = report.findings.find((x) => x.id === l.findingId);
  if (!f) return "its finding is not in that craft review";
  const time = f.time ? ([f.time[0], f.time[1]] as [number, number]) : null;
  if (l.code !== f.code || l.severity !== f.severity || l.key !== findingKey(f) || !sameRange(l.range, time) || !sameLayers(l.layers, f.layers)) return "it does not match its finding (code, severity, key, range and layers are copied as craft_review gave them)";
  return null;
}

/**
 * The bridge's refusal of a call from Claude (control-server.ts), or null: the creator's own actions
 * (marks, feedback and their stores), the editor's re-check after a fix, a note pinned with a forged craft
 * link, and a note resolved in someone else's name (resolvedBy is the editor's record of who closed it).
 */
export function craftRefusal(engine: Engine, method: string, params: any): string | null {
  if (PERSON_ONLY.test(method)) return `${method} is the creator's own word in Gargona's «Брак» panel: Claude never sets or lifts «Это намеренно» or rates a finding. Ask the creator.`;
  if (method === "craft.recheck") return RECHECK_REFUSAL;
  if (method === "notes.add" && params && params.craft !== undefined && params.craft !== null) {
    const why = craftLinkProblem(engine, params.craft);
    if (why) return `notes.add refused: the craft link is not genuine — ${why}. Pin your own note without craft.`;
  }
  if (method === "notes.resolve" && params && params.resolvedBy !== undefined && params.resolvedBy !== null && params.resolvedBy !== "claude") return "notes.resolve refused: a note you resolve is resolved by Claude (resolvedBy is set by the editor, not by the caller).";
  return null;
}

// ---------------------------------------------------------------- commands

const personOnly = (method: string, ctx: CommandContext) => {
  if (ctx.source !== "ui") throw new Error(`${method}: only the creator does this, in the «Брак» panel (17 §6.7).`);
};

/** A FixRequest as craft.fix reports it (no prompt text: the batch prompt is one). */
const requestView = (r: FixRequest) => ({ findingIds: r.findingIds, code: r.code, by: r.by, label: r.label, tool: r.tool, auto: r.auto, cost: r.cost, noteIds: r.noteIds, ...(r.command ? { command: r.command } : {}) });

async function addFeedback(engine: Engine, f: Finding, reportId: string, outcome: Outcome, ctx: CommandContext, required: boolean) {
  if (!required && !engine.listCommands().includes("craft.feedback.add")) return null;
  const ev = { code: f.code, outcome, severity: f.severity, at: new Date().toISOString(), findingId: f.id, reportId };
  return engine.invoke("craft.feedback.add", ev, ctx);
}

/** Run background work (a re-check after a fix); the interface hears about it through a project change. */
function background(engine: Engine, what: string, work: () => Promise<unknown>) {
  const b = book(engine);
  const p: Promise<unknown> = work()
    .catch((e) => engine.emit("warn", `${what}: ${e?.message || e}`))
    .finally(() => {
      b.busy.delete(p);
      // the panel re-reads on a project change: it shows the re-check's report
      engine.emitChange();
    });
  b.busy.add(p);
}

/** A re-check scope as craft.fix gives it ({codes, range}); anything else looks at everything. */
function scopeOf(x: any): { codes: string[] | null; range: [number, number] | null } | null {
  if (!x || typeof x !== "object") return null;
  const codes = Array.isArray(x.codes) ? x.codes.filter((c: unknown): c is string => typeof c === "string").slice(0, 50) : null;
  const range = Array.isArray(x.range) && x.range.length === 2 && x.range.every((v: unknown) => typeof v === "number" && Number.isFinite(v)) && x.range[0] <= x.range[1] ? ([x.range[0], x.range[1]] as [number, number]) : null;
  return { codes: codes?.length ? codes : null, range };
}

interface Recheck {
  before: CraftReport | null;
  after: CraftReport;
  pid: string;
  modifiedAt: number;
}

/**
 * Register the panel's commands (idempotent; craft.review too, when the engine lacks it). Returns false on
 * an engine without a command registry.
 */
export function registerCraftCommands(engine: Engine): boolean {
  if (typeof engine.registerCommand !== "function") return false;
  registerCraftReview(engine);
  // notes.add from Claude keeps a craft link only when it is one of this editor's reviews (stream 3's
  // craft-data.ts noteCraftParam asks the host through Engine.vouchCraftLink: null = genuine, else why not).
  (engine as unknown as { vouchCraftLink?: (link: unknown) => string | null }).vouchCraftLink = (link) => craftLinkProblem(engine, link);
  if (engine.listCommands().includes("craft.panel")) return true;

  engine.registerCommand("craft.panel", {
    mutates: false,
    handler: async (q) => {
      const pid = fields(engine).id;
      const base = await panelReport(engine, q?.fresh === true);
      if (fields(engine).id !== pid) throw new Error("Another project was opened while «Брак» was read: open it again.");
      const ctx = markCtx(engine);
      const held = book(engine).states.get(base.id);
      const states = held && held.sig === timelineSig(engine) ? held.states : null;
      return buildPanel(base, { marks: stores(engine).all, ctx, notes: notesOf(engine), states, workMode: ctx.mode });
    },
  });

  // «Исправить» / «Исправить выбранные»: what the engine can cut it cuts here, in the given order (merged,
  // descending: ripple-safe), as ONE undo step; Claude's fixes come back as one prompt for one message (the
  // price is the panel's: «входит в задачу» for a defect, a style fix «как задача», 13 №339) — the engine
  // never spends anything itself. A request the engine refuses is reported, never handed to Claude.
  engine.registerCommand("craft.fix", {
    mutates: true,
    handler: async (q, ctx) => {
      const ids = idList(q);
      if (!ids.length) throw new Error("craft.fix needs ids: the findings to fix (from craft.panel)");
      const report = shownReport(engine);
      const plan = fixRequests(report, ids, { notes: notesOf(engine) });
      const done: FixRequest[] = [];
      const failed: Array<{ findingIds: string[]; label: string; error: string }> = [];
      // a cut names seconds of the timeline the review saw: never cut a timeline that changed since
      const current = book(engine).timeline.get(fields(engine).id)?.some((x) => x.report.id === report.id && x.sig === timelineSig(engine));
      for (const r of plan.requests) {
        if (r.by !== "engine" || !r.command) continue;
        if (!current) {
          failed.push({ findingIds: r.findingIds, label: r.label, error: "the timeline changed after this review: check the frames again (craft.panel fresh) before the editor cuts" });
          continue;
        }
        try {
          await engine.invoke(r.command.rpc, r.command.args, ctx);
          done.push(r);
        } catch (e: any) {
          failed.push({ findingIds: r.findingIds, label: r.label, error: String(e?.message || e) });
        }
      }
      const b = book(engine);
      const sig = timelineSig(engine);
      const held = b.states.get(report.id);
      const states = { ...(held && held.sig === sig ? held.states : {}) };
      for (const r of done) for (const id of r.findingIds) states[id] = "fixing";
      for (const f of failed) for (const id of f.findingIds) states[id] = "failed";
      if (done.length || failed.length) b.states.set(report.id, { sig, states });
      return {
        reportId: report.id,
        engine: done.map(requestView),
        failed,
        claude: plan.requests.filter((r) => r.by === "claude").map(requestView),
        manual: plan.requests.filter((r) => r.by === "user").map(requestView),
        skipped: plan.skipped,
        // one message for Claude covering every fix only Claude can make (null: none)
        prompt: plan.prompt,
        recheck: done.map((r) => r.recheck),
      };
    },
    // After the cuts are committed (outside the edit queue): look at the changed stretches again.
    after: (q, result) => {
      if (result?.engine?.length && q?.recheck !== false) {
        const scopes = (result.recheck as FixRequest["recheck"][]).map((s) => ({ codes: s.codes, range: s.range }));
        const ids = (result.engine as Array<{ findingIds: string[] }>).flatMap((r) => r.findingIds);
        background(engine, "craft.recheck", () => engine.dispatch("craft.recheck", { reportId: result.reportId, ids, scopes }, { source: "system" }));
      }
      return result;
    },
    summary: (_q, r) => `«Брак»: fixed ${r?.engine?.length ?? 0} by the editor${r?.failed?.length ? `, ${r.failed.length} refused` : ""}${r?.claude?.length ? `, ${r.claude.length} for Claude` : ""}`,
  });

  // The re-check of a fix (17 §9.1 p. 5): a fresh timeline review, the fixed findings' verdicts, and the
  // notes in step — Claude's notes whose finding is gone close as fixed (resolvedBy: recheck), new findings
  // in the changed stretch get a note. No undo step of its own: undoing the fix brings the notes back with it.
  const pending = new WeakMap<object, Recheck>();
  const review = async (q: any): Promise<Recheck> => {
    const pid = fields(engine).id;
    const b = book(engine);
    const before = (typeof q?.reportId === "string" && b.byId.get(q.reportId)) || lastReport(engine);
    const modifiedAt = engine.project.modifiedAt;
    const after = await panelReport(engine, true);
    return { before, after, pid, modifiedAt };
  };
  engine.registerCommand("craft.recheck", {
    mutates: true,
    noUndo: true,
    // refused before the fresh review (ffmpeg over every clip): Claude never sets that work off
    prepare: async (q, ctx) => {
      if (ctx.source === "claude") throw new Error(RECHECK_REFUSAL);
      pending.set(q, await review(q));
    },
    handler: async (q, ctx) => {
      if (ctx.source === "claude") throw new Error(RECHECK_REFUSAL);
      const rc = pending.get(q) ?? (await review(q));
      pending.delete(q);
      const ids = idList(q);
      const verdicts = rc.before && ids.length ? afterRecheck(rc.before, rc.after, ids) : {};
      // the fix's «fixing» is settled: the re-check's report shows what is left (an undo shows the old one, open)
      if (rc.before) book(engine).states.delete(rc.before.id);
      // an edit or another project since the review: its notes plan would be about another timeline
      if (fields(engine).id !== rc.pid || engine.project.modifiedAt !== rc.modifiedAt) return { reportId: rc.after.id, verdicts, resolved: [], added: [], stale: true };
      const shown = applyMarks(rc.after, stores(engine).all, markCtx(engine)).report;
      const scopes: Array<ReturnType<typeof scopeOf>> = Array.isArray(q?.scopes) && q.scopes.length ? (q.scopes as unknown[]).slice(0, IDS_MAX).map(scopeOf) : [null];
      const notes = notesOf(engine);
      const resolve = new Map<string, string>();
      const add = new Map<string, ReturnType<typeof syncNotes>["add"][number]>();
      const inScope = (d: { craft: { code: string; range: [number, number] | null } }, s: (typeof scopes)[number]) =>
        !s || ((!s.codes?.length || s.codes.some((c) => c === d.craft.code || c === d.craft.code.split(".")[0])) && (!s.range || !d.craft.range || (d.craft.range[1] >= s.range[0] && d.craft.range[0] <= s.range[1])));
      for (const s of scopes) {
        const plan = syncNotes(notes, shown, { scope: s });
        for (const r of plan.resolve) resolve.set(r.noteId, r.reply);
        for (const d of plan.add) if (inScope(d, s)) add.set(d.craft.findingId, d);
      }
      for (const [noteId, reply] of resolve) await engine.invoke("notes.resolve", { noteId, reply, resolvedBy: "recheck" }, ctx);
      const added: string[] = [];
      for (const d of add.values()) {
        const n = await engine.invoke("notes.add", { time: d.time, region: d.region ?? undefined, text: d.text, craft: d.craft }, ctx);
        if (n?.id) added.push(n.id);
      }
      return { reportId: rc.after.id, verdicts, resolved: [...resolve.keys()], added };
    },
    summary: (_q, r) => `«Брак» re-checked: ${Object.values(r?.verdicts || {}).filter((v) => v === "fixed").length} fixed, ${r?.resolved?.length ?? 0} note(s) closed`,
  });

  // «Это намеренно»: the creator's word only (17 §6.7): for the project, or for the style — never a style
  // mark on a defect (markIntentional refuses it). The finding's note folds with the creator's word in the
  // same undo step, and the outcome is counted (usefulness, §13).
  engine.registerCommand("craft.mark", {
    mutates: true,
    handler: async (q, ctx) => {
      personOnly("craft.mark", ctx);
      const scope = q.scope === undefined || q.scope === null ? "project" : q.scope;
      if (scope !== "project" && scope !== "style") throw new Error("craft.mark: scope is project or style");
      const p = fields(engine);
      const report = shownReport(engine);
      const f = findingOf(report, q.findingId);
      if (f.intentional) throw new Error("This finding is already marked «намеренно».");
      const s = stores(engine);
      const reason = str(q.reason, 500);
      let marked: { store: MarkStore; mark: IntentionalMark };
      try {
        marked = markIntentional(scope === "project" ? s.project : s.style, f, { scope, by: "user", reason, projectId: p.id, styleId: null, mode: workMode(engine) });
      } catch (e) {
        if (e instanceof MarkError) throw new Error(`${e.message} (${e.code})`);
        throw e;
      }
      await engine.invoke("craft.marks.set", { scope, store: marked.store }, ctx);
      const noteId = linkNotes(notesOf(engine), report).get(f.id) ?? null;
      const note = noteId ? notesOf(engine).find((n) => n.id === noteId && n.status === "open") : undefined;
      if (note) await engine.invoke("notes.resolve", { noteId: note.id, reply: `${MARK_REPLY}${reason ? `: ${reason}` : ""}.`, resolvedBy: "person" }, ctx);
      await addFeedback(engine, f, report.id, "intentional", ctx, false);
      return { mark: marked.mark, scope, noteId: note ? note.id : null };
    },
    summary: (q) => `«Это намеренно» (${q?.scope === "style" ? "style" : "project"})`,
  });

  engine.registerCommand("craft.unmark", {
    mutates: true,
    handler: async (q, ctx) => {
      personOnly("craft.unmark", ctx);
      const id = str(q.markId);
      const s = stores(engine);
      const scope = id && s.project.marks.some((m) => m.id === id) ? "project" : id && s.style.marks.some((m) => m.id === id) ? "style" : null;
      if (!id || !scope) throw new Error(`No mark ${JSON.stringify(q.markId)} in this project or its brand kit.`);
      // the finding the mark covers now, and the note its mark closed: it opens again
      let reopened: string | null = null;
      const base = lastReport(engine);
      if (base) {
        const applied = applyMarks(base, s.all, markCtx(engine));
        const fid = applied.applied.find((a) => a.mark === id)?.finding;
        const noteId = fid ? linkNotes(notesOf(engine), applied.report).get(fid) : undefined;
        const note = noteId ? notesOf(engine).find((n) => n.id === noteId) : undefined;
        if (note && note.status === "resolved" && (note.reply || "").startsWith(MARK_REPLY)) reopened = note.id;
      }
      await engine.invoke("craft.marks.set", { scope, store: unmark(scope === "project" ? s.project : s.style, id) }, ctx);
      if (reopened) await engine.invoke("notes.resolve", { noteId: reopened, reopen: true }, ctx);
      return { ok: true, markId: id, scope, noteId: reopened };
    },
    summary: () => "«Снять отметку «намеренно»»",
  });

  // «Бесполезно» and the other outcomes (17 §8.10, §13): a counted event, never an undo step of the edit.
  engine.registerCommand("craft.feedback", {
    mutates: true,
    noUndo: true,
    handler: async (q, ctx) => {
      if (ctx.source === "claude") throw new Error("craft.feedback is the creator's rating in the «Брак» panel, not Claude's.");
      const outcome = OUTCOMES.find((o) => o === q.outcome);
      if (!outcome) throw new Error(`craft.feedback: outcome is one of ${OUTCOMES.join(", ")}`);
      const report = shownReport(engine);
      const f = findingOf(report, q.findingId);
      await addFeedback(engine, f, report.id, outcome, ctx, true);
      return { ok: true, findingId: f.id, code: f.code, outcome };
    },
    summary: (q) => `«Брак» feedback: ${q?.outcome}`,
  });
  return true;
}
