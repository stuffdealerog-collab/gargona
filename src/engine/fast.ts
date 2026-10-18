// «Быстрый» v0 (E10.1, plan 18): the engine side of Fast mode — the run, its plan steps and its drafts.
//
// A Fast project (Project.mode "fast") holds one run (Project.fast): what the creator asked for, the
// scenario Gargona reads from the files (note 02 §2: talking head → reel, photos → promo, nothing →
// generation, a long video → cut-down), the plan as a stack of steps (note 15 §13: the cards the creator
// sees) and 2 drafts (3 later, E10.2) that differ by decisions — hook, order, music, pace — never only by
// chance (note 11 risk 5). The brain (the creator's Claude or the cloud brain v0) builds every draft with
// ordinary engine commands. The engine tags each command with the step that is running (planStep in the
// activity feed; step and draft in the provenance journal) and moves the obvious steps on by itself
// (a transcription finishes «ears.transcribe», an export «output.export»). So the run can later be
// wrapped into a Spira (E10.2, gargona.graph/1) without a rewrite: a step's journal lines are its node.
//
// Timelines. The draft on screen is Project.tracks / markers: every command, the viewer and the export
// work on it exactly as in «Про». The other drafts keep theirs in FastDraft.tracks / markers. Switching
// swaps them; a swap is never an undo step and never stamps value sources (viewing is not editing).
//
// Undo. The plan is a log, the timelines are edits: history.undo / redo bring back timelines (the one
// on screen, which draft that is, the stored ones, the choice and the mode) and keep the plan as it is
// now (carryFast). An undone cut never un-finishes a step, a verdict or a timestamp the metrics need.
import crypto from "node:crypto";
import type { CommandContext, Engine } from "./engine";
import { projectDuration } from "./render-graph";
import type { ActivityEntry, FastDraft, FastReview, FastRun, FastScenario, FastStage, FastStep, FastStepStatus, FastTimeline, GenCost, Marker, Project, StepRepeat, Track } from "../shared/types";

export const FAST_SCENARIOS: readonly FastScenario[] = ["talking-head", "promo", "generate", "cutdown", "custom"];
export const FAST_STAGES: readonly FastStage[] = ["input", "prepare", "generate", "edit", "check", "output"];
const REPEATS: readonly StepRepeat[] = ["param", "claude", "paid", "as-is"];
const STEP_STATUSES: readonly FastStepStatus[] = ["planned", "running", "waiting", "done", "failed", "skipped"];
export const RUN_STATUSES: readonly FastRun["status"][] = ["planning", "running", "drafts", "chosen", "stopped", "failed", "done"];
/** Drafts of one run: 2 in v0 (plan 18 (г)), a third with E10.2. */
export const MAX_DRAFTS = 3;
export const DEFAULT_DRAFTS = 2;
export const DRAFT_LABELS = ["A", "B", "C"] as const;
/**
 * A 30 s reel compresses to ≤ 25 steps (note 15 §3.3): a plan never has more open steps (planned,
 * running, waiting, failed) than this.
 */
export const MAX_STEPS = 30;
/**
 * Every step of a run, closed ones included (the log of the creator's quick edits grows with each
 * «быстрее»). At the limit the oldest finished quick edit folds away to make room.
 */
export const MAX_TOTAL_STEPS = 120;
const closedStep = (s: FastStep) => s.status === "done" || s.status === "skipped";
/** Decision axes the creator recognises (note 02 §2); others are allowed. */
export const DECISION_AXES = ["hook", "order", "music", "pace", "look", "captions", "voice", "length"] as const;
/** A video at least this long is a cut-down, not a reel from a talking head (s). */
export const CUTDOWN_SECONDS = 600;
/** The creator's quick edits of a draft (note 02 §2, step 3); "custom" carries the creator's words. */
export const REVISIONS = ["faster", "slower", "shorter", "longer", "music", "funnier", "calmer", "captions", "custom"] as const;

/** The frame a format chip sets on an empty timeline. */
const FORMAT_SIZE: Record<string, { width: number; height: number }> = {
  reels: { width: 1080, height: 1920 },
  reel: { width: 1080, height: 1920 },
  shorts: { width: 1080, height: 1920 },
  tiktok: { width: 1080, height: 1920 },
  "9:16": { width: 1080, height: 1920 },
  youtube: { width: 1920, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
  post: { width: 1080, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

/**
 * Commands that finish a planned step of their type when they succeed while the run goes on (the brain
 * need not mark the obvious ones). export.start only starts «output.export»: the finished export ends it.
 */
const AUTO_DONE: Record<string, string> = {
  "media.import": "input.files",
  "media.importUrl": "input.files",
  "media.transcribe": "ears.transcribe",
  "timeline.autoCutSilence": "edit.cutSilence",
  "timeline.removeWords": "edit.removeFillers",
  "captions.generate": "edit.captions",
  "montage.beatSync": "edit.music",
};
const AUTO_START: Record<string, string> = { "export.start": "output.export" };

/** Whether a command can move a Fast step on (observeFast): the engine looks only after these. */
export function fastWatches(method: string): boolean {
  return Object.hasOwn(AUTO_DONE, method) || Object.hasOwn(AUTO_START, method);
}

const STEP_TYPE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9-]+){1,3}$/;
const DECISION_KEY = /^[a-z][a-zA-Z0-9_-]{0,23}$/;
const CODE = /^[A-Za-z0-9_.:-]{1,40}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const uid = (prefix: string) => prefix + crypto.randomBytes(5).toString("hex");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const fin = (v: unknown): number | undefined => (typeof v === "number" && isFinite(v) ? v : undefined);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** C0 and C1 controls and the line / paragraph separators: they become a space. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const CONTROLS_BUT_NL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]+/g;
/**
 * Invisible characters that change how a text reads without showing (the set of the site's
 * site/server/domain/users.ts): soft hyphen, Arabic letter mark, Mongolian vowel separator, zero-width
 * and bidi marks, embeddings and overrides (U+202A–202E), word joiner and isolates (U+2060–206F), BOM,
 * interlinear annotations. They go: a bidi override in a draft's «why» would turn the summary around.
 */
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]+/g;

/**
 * One line of text from Claude, the creator or a project file: no control or invisible characters, no
 * newlines, bounded. These lines go into Claude's project summary, and a project file is untrusted (17 §9.5).
 */
export function line(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v
    .replace(INVISIBLE, "")
    .replace(CONTROLS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return s || undefined;
}

/** A text that may keep its line breaks (the creator's prompt): other control and invisible characters go, bounded. */
function para(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(CONTROLS_BUT_NL, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max)
    .trim();
  return s || undefined;
}

/** References one Fast request may bring. */
export const FAST_REFERENCES_MAX = 20;
const LINK = /\bhttps?:\/\/[^\s<>"'«»“”]+/gi;

/**
 * The references of a Fast request, as refs.add items (note 02 §2: «как у этого блогера» со ссылкой):
 * the http(s) links in the prompt, then the request's own `references` (a link, or an item with url,
 * path or text and an optional role and note). Each link once; never downloaded here (a YouTube link is
 * a link reference — variant C, note 22).
 */
export function requestReferences(prompt: string, given: unknown): Array<{ url?: string; path?: string; text?: string; role?: string; note?: string }> {
  const out: Array<{ url?: string; path?: string; text?: string; role?: string; note?: string }> = [];
  const seen = new Set<string>();
  const addUrl = (raw: string, extra: { role?: string; note?: string } = {}) => {
    const url = raw.replace(/[.,;:!?)\]}]+$/, "");
    if (url.length > 2000 || seen.has(url)) return;
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" && u.protocol !== "https:") return;
    } catch {
      return;
    }
    seen.add(url);
    out.push({ url, ...extra });
  };
  for (const m of prompt.match(LINK) || []) addUrl(m);
  for (const x of Array.isArray(given) ? given : []) {
    if (typeof x === "string") addUrl(x.trim());
    else if (x && typeof x === "object" && !Array.isArray(x)) {
      const r = x as Record<string, unknown>;
      const extra = { ...(line(r.role, 40) ? { role: line(r.role, 40) } : {}), ...(line(r.note, 300) ? { note: line(r.note, 300) } : {}) };
      if (typeof r.url === "string") addUrl(r.url.trim(), extra);
      else if (typeof r.path === "string" && r.path.trim()) out.push({ path: r.path.trim(), ...extra });
      else if (typeof r.text === "string" && para(r.text, 4000)) out.push({ text: para(r.text, 4000), ...extra });
    }
  }
  return out.slice(0, FAST_REFERENCES_MAX);
}

function cleanCost(v: unknown): GenCost | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const c = v as Record<string, unknown>;
  const out: GenCost = {};
  const usd = fin(c.usd);
  if (usd !== undefined && usd >= 0) out.usd = Math.round(usd * 1e6) / 1e6;
  const credits = fin(c.credits);
  if (credits !== undefined && credits >= 0) out.credits = Math.round(credits * 1000) / 1000;
  const native = line(c.native, 120);
  if (native) out.native = native;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Decisions of a draft: up to 8 axes, short single-line values. A key that names something every object
 * has (toString, constructor, valueOf...) is no axis: read back through the prototype it would be a function.
 */
export function cleanDecisions(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (n >= 8) break;
    const key = k.trim();
    const val = line(typeof x === "number" || typeof x === "boolean" ? String(x) : x, 120);
    if (!DECISION_KEY.test(key) || key in Object.prototype || !val) continue;
    out[key] = val;
    n++;
  }
  return out;
}

const norm = (s: unknown) => (typeof s === "string" ? s : "").toLowerCase().replace(/\s+/g, " ").trim();
/** A decision's own value (never one inherited from Object.prototype). */
const own = (d: Record<string, string>, k: string): string | undefined => (Object.hasOwn(d, k) && typeof d[k] === "string" ? d[k] : undefined);

/** Two drafts took the same decisions: every axis either of them names has the same value in both. */
export function sameDecisions(a: Record<string, string>, b: Record<string, string>): boolean {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (norm(own(a, k)) !== norm(own(b, k))) return false;
  return true;
}

const fmtDecisions = (d: Record<string, string>) =>
  Object.entries(d)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");

// ------------------------------------------------------------------------------------------ cleaning

function cleanReview(v: unknown): FastReview | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.ok !== "boolean") return undefined;
  const out: FastReview = { ok: r.ok, at: fin(r.at) ?? 0 };
  if (Array.isArray(r.codes)) {
    const codes = [...new Set(r.codes.filter((x): x is string => typeof x === "string" && CODE.test(x)))].slice(0, 20);
    if (codes.length) out.codes = codes;
  }
  const score = fin(r.score);
  if (score !== undefined) out.score = Math.max(0, Math.min(100, Math.round(score * 10) / 10));
  const note = line(r.note, 300);
  if (note) out.note = note;
  return out;
}

/** A plan step from a tool call or a file: known fields, safe text, defaults from the type's family. */
function cleanStep(raw: unknown, fixed: { id?: string } = {}): FastStep | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const type = typeof r.type === "string" && STEP_TYPE.test(r.type) && r.type.length <= 48 ? r.type : null;
  if (!type) return null;
  const fam = familyDefaults(type);
  const s: FastStep = {
    id: fixed.id ?? (typeof r.id === "string" && ID.test(r.id) ? r.id : uid("fs_")),
    type,
    stage: FAST_STAGES.includes(r.stage as FastStage) ? (r.stage as FastStage) : fam.stage,
    repeat: REPEATS.includes(r.repeat as StepRepeat) ? (r.repeat as StepRepeat) : fam.repeat,
    status: STEP_STATUSES.includes(r.status as FastStepStatus) ? (r.status as FastStepStatus) : "planned",
    by: r.by === "claude" || r.by === "user" || r.by === "system" ? r.by : fam.by,
  };
  const title = line(r.title, 80);
  if (title) s.title = title;
  if (typeof r.draft === "string" && (DRAFT_LABELS as readonly string[]).includes(r.draft.toUpperCase())) s.draft = r.draft.toUpperCase();
  for (const k of ["startedAt", "finishedAt"] as const) {
    const t = fin(r[k]);
    if (t !== undefined && t >= 0) s[k] = t;
  }
  const estimate = cleanCost(r.estimate);
  if (estimate) s.estimate = estimate;
  const cost = cleanCost(r.cost);
  if (cost) s.cost = cost;
  const note = line(r.note, 200);
  if (note) s.note = note;
  const error = line(r.error, 300);
  if (error) s.error = error;
  return s;
}

/** Where a step of this type stands by default, how it repeats and who does it (note 15 §4.2 families). */
function familyDefaults(type: string): { stage: FastStage; repeat: StepRepeat; by: FastStep["by"] } {
  switch (type.split(".")[0]) {
    case "input":
      return { stage: "input", repeat: "as-is", by: "user" };
    case "ears":
    case "gaze":
      return { stage: "prepare", repeat: "param", by: "system" };
    case "cloud":
    case "generate":
      return { stage: "generate", repeat: "paid", by: "claude" };
    case "edit":
      return { stage: "edit", repeat: "param", by: "claude" };
    case "check":
      return { stage: "check", repeat: "param", by: "system" };
    case "user":
      return { stage: "check", repeat: "as-is", by: "user" };
    case "output":
      return { stage: "output", repeat: "param", by: "user" };
    default:
      // claude.*, motion.*, fast.draft and anything new: Claude decides on the material.
      return { stage: "edit", repeat: "claude", by: "claude" };
  }
}

/**
 * The run as written in a project file (untrusted): known fields, safe texts, timelines through the
 * engine's own normalizers. Null when it is not a run (dropped, never invented).
 */
export function cleanFast(raw: unknown, norm: { tracks: (v: unknown) => Track[]; markers: (v: unknown) => Marker[] }): FastRun | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const now = 0;
  const steps = (Array.isArray(r.steps) ? r.steps : [])
    .slice(0, MAX_TOTAL_STEPS)
    .map((s) => cleanStep(s))
    .filter((s): s is FastStep => !!s);
  // A step id names one step (fast.step, the journal's step): a repeated one gets an id of its own.
  const ids = new Set<string>();
  for (const s of steps) {
    while (ids.has(s.id)) s.id = uid("fs_");
    ids.add(s.id);
  }
  // Nothing runs across a restart (the brain that ran it is gone): a step read from a file waits for the
  // brain to pick it up again («Продолжаем с шага N», note 15 §9.2).
  for (const s of steps) if (s.status === "running") s.status = "waiting";
  const drafts: FastDraft[] = [];
  for (const x of Array.isArray(r.drafts) ? r.drafts.slice(0, MAX_DRAFTS) : []) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const d = x as Record<string, unknown>;
    const label = typeof d.label === "string" ? d.label.toUpperCase() : "";
    if (typeof d.id !== "string" || !ID.test(d.id) || !(DRAFT_LABELS as readonly string[]).includes(label) || drafts.some((o) => o.label === label || o.id === d.id)) continue;
    const draft: FastDraft = { id: d.id, label, decisions: cleanDecisions(d.decisions), status: d.status === "ready" || d.status === "failed" ? d.status : "building", createdAt: fin(d.createdAt) ?? now };
    const why = line(d.why, 200);
    if (why) draft.why = why;
    if (Array.isArray(d.tracks)) draft.tracks = norm.tracks(d.tracks);
    if (Array.isArray(d.markers)) draft.markers = norm.markers(d.markers);
    const duration = fin(d.duration);
    if (duration !== undefined && duration >= 0) draft.duration = duration;
    const review = cleanReview(d.review);
    if (review) draft.review = review;
    const readyAt = fin(d.readyAt);
    if (readyAt !== undefined) draft.readyAt = readyAt;
    drafts.push(draft);
  }
  const run: FastRun = {
    v: 1,
    prompt: para(r.prompt, 4000) || "",
    scenario: FAST_SCENARIOS.includes(r.scenario as FastScenario) ? (r.scenario as FastScenario) : "custom",
    inputs: [...new Set((Array.isArray(r.inputs) ? r.inputs : []).filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, 50),
    status: RUN_STATUSES.includes(r.status as FastRun["status"]) ? (r.status as FastRun["status"]) : "planning",
    steps,
    drafts,
    startedAt: fin(r.startedAt) ?? now,
    updatedAt: fin(r.updatedAt) ?? now,
  };
  const format = line(r.format, 24);
  if (format) run.format = format;
  const length = fin(r.length);
  if (length !== undefined && length > 0) run.length = Math.min(3600, length);
  if (typeof r.language === "string" && /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(r.language)) run.language = r.language;
  if (r.brain === "own" || r.brain === "cloud") run.brain = r.brain;
  // Revision 2.2: the references the request brought (ids into Project.references).
  if (Array.isArray(r.references)) {
    const refs = [...new Set(r.references.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, FAST_REFERENCES_MAX);
    if (refs.length) run.references = refs;
  }
  if (typeof r.active === "string" && drafts.some((d) => d.id === r.active)) run.active = r.active;
  if (typeof r.chosen === "string" && drafts.some((d) => d.id === r.chosen && d.status === "ready")) run.chosen = r.chosen;
  if (r.base && typeof r.base === "object" && !Array.isArray(r.base)) {
    const b = r.base as Record<string, unknown>;
    run.base = { tracks: norm.tracks(Array.isArray(b.tracks) ? b.tracks : []), markers: norm.markers(Array.isArray(b.markers) ? b.markers : []) };
  }
  for (const k of ["firstDraftAt", "draftsAt", "chosenAt", "exportedAt", "proAt", "stoppedAt"] as const) {
    const t = fin(r[k]);
    if (t !== undefined && t >= 0) run[k] = t;
  }
  const stopReason = line(r.stopReason, 200);
  if (stopReason) run.stopReason = stopReason;
  if ((run.status === "stopped" || run.status === "failed") && (r.stoppedBy === "user" || r.stoppedBy === "claude" || r.stoppedBy === "system")) run.stoppedBy = r.stoppedBy;
  // The on-screen draft has no stored copy (Project.tracks is its timeline): a stale one would win a later swap.
  if (run.active) {
    const d = run.drafts.find((x) => x.id === run.active)!;
    delete d.tracks;
    delete d.markers;
  }
  return run;
}

// ------------------------------------------------------------------------------------------ scenario and plan

/** What the files say the video is (note 02 §2, step 1), when the caller does not say. */
export function detectScenario(p: Project, inputs: string[]): FastScenario {
  const media = inputs.map((id) => p.media.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
  if (!media.length) return "generate";
  if (media.every((m) => m.kind === "image")) return "promo";
  const av = media.filter((m) => m.kind !== "image" && m.kind !== "motion" && m.hasVideo);
  if (av.some((m) => m.duration >= CUTDOWN_SECONDS)) return "cutdown";
  if (av.some((m) => m.hasAudio)) return "talking-head";
  return "custom";
}

interface StepSpec {
  type: string;
  stage?: FastStage;
  draft?: string;
}

/** The plan a run starts with; the brain may replace what has not started (fast.plan). */
export function defaultPlan(scenario: FastScenario, labels: readonly string[], files: boolean): StepSpec[] {
  const input: StepSpec[] = files ? [{ type: "input.files" }] : [];
  const tail: StepSpec[] = [...labels.map((l) => ({ type: "fast.draft", draft: l })), { type: "check.drafts" }, { type: "user.choose" }, { type: "output.export" }];
  switch (scenario) {
    case "talking-head":
      return [...input, { type: "ears.transcribe" }, { type: "edit.cutSilence", stage: "prepare" }, ...tail];
    case "cutdown":
      return [...input, { type: "ears.transcribe" }, { type: "claude.select", stage: "prepare" }, ...tail];
    case "promo":
      return [...input, { type: "claude.script", stage: "prepare" }, ...tail];
    case "generate":
      return [{ type: "claude.script", stage: "prepare" }, { type: "cloud.generate" }, ...tail];
    default:
      return [...input, ...tail];
  }
}

function makeStep(spec: StepSpec | Record<string, unknown>): FastStep {
  const s = cleanStep({ ...spec, status: "planned" });
  if (!s) throw new Error(`Not a step type: ${JSON.stringify((spec as any)?.type)}. A type is family.name, e.g. "ears.transcribe", "edit.cutSilence", "claude.hook", "cloud.generate", "fast.draft" (with draft "A").`);
  delete s.startedAt;
  delete s.finishedAt;
  return s;
}

// ------------------------------------------------------------------------------------------ timelines

const activeDraft = (r: FastRun) => (r.active ? r.drafts.find((d) => d.id === r.active) : undefined);

/** The label of the draft on screen (journal lines and activity carry it). */
export function activeLabel(p: Project): string | undefined {
  return p.fast && p.mode === "fast" ? activeDraft(p.fast)?.label : undefined;
}

/** A draft's timeline wherever it is: on screen (the project's) or stored (or the base it has not left yet). */
function timelineOf(p: Project, r: FastRun, d: FastDraft): FastTimeline {
  if (d.id === r.active) return { tracks: p.tracks, markers: p.markers };
  return { tracks: d.tracks || r.base?.tracks || [], markers: d.markers || r.base?.markers || [] };
}

/** Put a draft on screen: the one there now keeps its timeline aside. False when it already is. */
function swapTo(p: Project, r: FastRun, target: FastDraft): boolean {
  if (r.active === target.id) return false;
  const cur = activeDraft(r);
  if (cur) {
    cur.tracks = clone(p.tracks);
    cur.markers = clone(p.markers);
  }
  const t: FastTimeline = target.tracks ? { tracks: target.tracks, markers: target.markers || [] } : r.base ? clone(r.base) : { tracks: clone(p.tracks), markers: clone(p.markers) };
  p.tracks = t.tracks;
  p.markers = t.markers;
  delete target.tracks;
  delete target.markers;
  r.active = target.id;
  return true;
}

const rq = (v: number) => Math.round(v * 20) / 20; // 0.05 s: closer than that is the same cut

/** A value of an effect or a text style as it plays: numbers rounded (closer than that looks the same), keys sorted. */
function sigValue(v: unknown): string {
  if (typeof v === "number") return isFinite(v) ? String(r3(v)) : "";
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "";
  if (Array.isArray(v)) return `[${v.map(sigValue).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${k}:${sigValue(o[k])}`)
    .join(",")}}`;
}

/**
 * What a timeline plays, independent of ids and track order: equal for two drafts that are the same
 * video. The look counts (effect parameters in their order, text style, fades, ducking): two drafts that
 * differ only by grade or by caption style are different videos.
 */
export function timelineSignature(t: FastTimeline): string {
  const parts: string[] = [];
  for (const tr of t.tracks) {
    if (tr.muted) continue;
    for (const c of tr.clips) {
      const look = (c.effects || []).map((e) => `${e.type}${sigValue(e.params || {})}`).join("+");
      const text = c.text ? `t:${c.text.content ?? ""}${sigValue(c.text.style || {})}` : "";
      parts.push(`${tr.kind}${tr.duck ? "~duck" : ""}|${c.mediaId || text}|${rq(c.start)}|${rq(c.duration)}|${rq(c.inPoint)}|${sigValue(c.speed)}|${sigValue(c.volume)}|${rq(c.fadeIn || 0)}/${rq(c.fadeOut || 0)}|${look}${c.mediaId && text ? `|${text}` : ""}`);
    }
  }
  return parts.sort().join("\n");
}

/** Media of the first video track that has clips, in playing order (repeats in a row folded). */
function orderOf(t: FastTimeline): string[] {
  const tr = t.tracks.find((x) => x.kind === "video" && !x.muted && x.clips.length);
  const out: string[] = [];
  for (const c of [...(tr?.clips || [])].sort((a, b) => a.start - b.start)) if (c.mediaId && out[out.length - 1] !== c.mediaId) out.push(c.mediaId);
  return out;
}
const musicOf = (t: FastTimeline) => [...new Set(t.tracks.filter((x) => x.kind === "audio" && !x.muted).flatMap((x) => x.clips.map((c) => c.mediaId || "")).filter(Boolean))].sort();
/** What plays in the first 3 seconds: the hook. */
const hookOf = (t: FastTimeline) =>
  t.tracks
    .filter((x) => x.kind !== "audio" && !x.muted)
    .flatMap((x) => x.clips.filter((c) => c.start < 3).map((c) => (c.mediaId ? `${c.mediaId}@${rq(c.inPoint)}` : `t:${c.text?.content ?? ""}`)))
    .sort()
    .join(";");
const textOf = (t: FastTimeline) =>
  t.tracks
    .flatMap((x) => x.clips.filter((c) => c.text).map((c) => c.text!.content))
    .join("\u0000");

export interface DraftDifference {
  a: string;
  b: string;
  /** Axes whose values differ: [a's, b's] (null: not named by that draft). */
  decisions: Record<string, [string | null, string | null]>;
  /** The two timelines play the same video (a refusal at fast.draft.ready). */
  sameVideo: boolean;
  order: boolean;
  music: boolean;
  hook: boolean;
  text: boolean;
  /** The lengths differ by more than a second. */
  length: boolean;
  durations: [number, number];
}

export function compareDrafts(p: Project, r: FastRun, a: FastDraft, b: FastDraft): DraftDifference {
  const ta = timelineOf(p, r, a);
  const tb = timelineOf(p, r, b);
  const decisions: DraftDifference["decisions"] = {};
  for (const k of new Set([...Object.keys(a.decisions), ...Object.keys(b.decisions)])) {
    const va = own(a.decisions, k);
    const vb = own(b.decisions, k);
    if (norm(va) !== norm(vb)) decisions[k] = [va ?? null, vb ?? null];
  }
  const da = r3(projectDuration({ ...p, tracks: ta.tracks }));
  const db = r3(projectDuration({ ...p, tracks: tb.tracks }));
  return {
    a: a.label,
    b: b.label,
    decisions,
    sameVideo: timelineSignature(ta) === timelineSignature(tb),
    order: orderOf(ta).join(",") !== orderOf(tb).join(","),
    music: musicOf(ta).join(",") !== musicOf(tb).join(","),
    hook: hookOf(ta) !== hookOf(tb),
    text: textOf(ta) !== textOf(tb),
    length: Math.abs(da - db) > 1,
    durations: [da, db],
  };
}

// ------------------------------------------------------------------------------------------ the running step

/** The step the commands run inside now: the latest one started and still running (null outside a run). */
export function currentStep(p: Project): { step: FastStep; index: number; total: number } | null {
  const r = p.fast;
  if (!r || p.mode !== "fast" || r.status === "stopped" || r.status === "failed" || r.status === "done") return null;
  let best: { step: FastStep; index: number } | null = null;
  r.steps.forEach((s, i) => {
    if (s.status === "running" && (!best || (s.startedAt || 0) >= (best.step.startedAt || 0))) best = { step: s, index: i + 1 };
  });
  const b = best as { step: FastStep; index: number } | null;
  return b ? { step: b.step, index: b.index, total: r.steps.length } : null;
}

/** export.start's range, as the engine reads it (a part of the program, not the whole video). */
const isRange = (v: any) => !!v && typeof v === "object" && fin(v.start) !== undefined && fin(v.end) !== undefined && v.end > v.start;

/** Status of a run from what happened (after undo, resume): stopped and failed runs stay as they are. */
function settle(r: FastRun): FastRun["status"] {
  if (r.status === "stopped" || r.status === "failed") return r.status;
  // A change the creator asked for and the brain has not done yet keeps the run going.
  if (r.steps.some((s) => s.type === "user.revise" && (s.status === "waiting" || s.status === "running" || s.status === "planned"))) return "running";
  if (r.exportedAt && r.chosen) return "done";
  if (r.chosen) return "chosen";
  if (r.draftsAt) return "drafts";
  if (r.steps.some((s) => s.startedAt) || r.drafts.length) return "running";
  return "planning";
}

/**
 * After a top-level command: the planned step its success finishes (or starts). Returns true when the
 * run changed (the caller emits the change). Never inside the command's undo step.
 */
export function observeFast(p: Project, method: string, ok: boolean, params?: any): boolean {
  const r = p.fast;
  if (!ok || !r || p.mode !== "fast" || method.startsWith("fast.") || r.status === "stopped" || r.status === "failed") return false;
  // A dry run only plans (timeline.autoCutSilence {dryRun}): no step is done by it.
  if (params?.dryRun === true) return false;
  // An export of a range is a piece to check, not the run's video: «output.export» waits for the whole one.
  if (method === "export.start" && isRange(params?.range)) return false;
  // A still (a .png output) is a frame, not the run's video either.
  if (method === "export.start" && typeof params?.outputPath === "string" && /\.png$/i.test(params.outputPath.trim())) return false;
  const doneType = AUTO_DONE[method];
  const startType = AUTO_START[method];
  const type = doneType || startType;
  if (!type) return false;
  const label = activeLabel(p);
  const s = r.steps.find((x) => x.type === type && (x.status === "planned" || x.status === "running" || x.status === "waiting") && (!x.draft || x.draft === label));
  if (!s) return false;
  const now = Date.now();
  s.startedAt = s.startedAt ?? now;
  if (doneType) {
    s.status = "done";
    s.finishedAt = now;
  } else s.status = "running";
  if (r.status === "planning") r.status = "running";
  r.updatedAt = now;
  return true;
}

/**
 * An export of this run finished: the output step is done, the run with it (once a draft is chosen).
 * `startedAt`: the run the export was started in (its identity): an export that finishes after the run
 * was replaced, or after another project opened, belongs to nothing open and changes nothing.
 */
export function exportedFast(p: Project, ok: boolean, startedAt?: number): { changed: boolean; first: boolean } {
  const r = p.fast;
  if (!r || !ok || startedAt === undefined || r.startedAt !== startedAt) return { changed: false, first: false };
  const now = Date.now();
  const first = !r.exportedAt;
  if (first) r.exportedAt = now;
  const s = r.steps.find((x) => x.type === "output.export" && x.status !== "done" && x.status !== "skipped");
  if (s) {
    s.startedAt = s.startedAt ?? now;
    s.status = "done";
    s.finishedAt = now;
  }
  r.status = settle(r);
  r.updatedAt = now;
  return { changed: true, first };
}

/**
 * history.undo / redo: `restored` is the snapshot coming back, `now` the project leaving the screen.
 * Timelines follow the snapshot (the one on screen, which draft that is, the stored ones, the choice,
 * the mode); the plan, the drafts' decisions, verdicts and the run's timestamps stay as they are now.
 */
export function carryFast(now: Project, restored: Project) {
  const cur = now.fast;
  if (!cur) return; // no run now: the snapshot is the truth
  // The same run (a restart begins another): its start time is its identity.
  const old = restored.fast && restored.fast.startedAt === cur.startedAt ? restored.fast : undefined;
  const f: FastRun = clone(cur);
  const known = (id: string | undefined) => !!id && f.drafts.some((d) => d.id === id);
  if (old) {
    const nextActive = known(old.active) ? old.active : undefined;
    for (const d of f.drafts) {
      if (d.id === nextActive) {
        delete d.tracks;
        delete d.markers;
        continue;
      }
      const od = old.drafts.find((x) => x.id === d.id);
      if (od?.tracks) {
        d.tracks = od.tracks;
        d.markers = od.markers || [];
      } else if (d.id === cur.active) {
        // Leaving the screen and unknown to the snapshot (made after it): it keeps its latest timeline.
        d.tracks = clone(now.tracks);
        d.markers = clone(now.markers);
      }
    }
    f.active = nextActive;
    f.chosen = known(old.chosen) ? old.chosen : undefined;
    // The base changes only when a medium is removed from the project: that follows undo too.
    if (old.base) f.base = old.base;
  } else {
    // A snapshot from before the run (or of an earlier run): its timeline comes back unattached; the
    // draft on screen keeps its own.
    const d = activeDraft(f);
    if (d) {
      d.tracks = clone(now.tracks);
      d.markers = clone(now.markers);
    }
    f.active = undefined;
    restored.mode = now.mode;
    // The frame the run's format chip set (fast.start, not an undo step) stays with the run: undoing an
    // edit made before it must not bring a 16:9 frame back under a reel.
    const size = cur.format ? FORMAT_SIZE[cur.format] : undefined;
    if (size && now.width === size.width && now.height === size.height) {
      restored.width = now.width;
      restored.height = now.height;
    }
  }
  // The request's references came with the run (fast.start, not an undo step): undoing an edit made
  // before it keeps them; one the creator removed since stays removed.
  for (const id of cur.references || []) {
    const ref = now.references?.find((x) => x.id === id);
    if (ref && !restored.references?.some((x) => x.id === id)) (restored.references ||= []).push(clone(ref));
  }
  // The choice follows undo, and its step with it (unchosen → planned again; redone → done again).
  const choose = f.steps.find((s) => s.type === "user.choose");
  if (choose && !f.chosen && choose.status === "done") {
    choose.status = "planned";
    delete choose.startedAt;
    delete choose.finishedAt;
  } else if (choose && f.chosen && choose.status !== "done") {
    const at = Date.now();
    choose.status = "done";
    choose.startedAt = choose.startedAt ?? at;
    choose.finishedAt = at;
  }
  f.status = settle(f);
  restored.fast = f;
}

/**
 * Every timeline of the run kept aside (the base, the drafts not on screen): an edit of a medium that
 * reaches all its clips (media.remove, motion.update with a new duration) reaches these too, so a draft
 * brought back on screen never names a medium that is gone or plays a composition past its end.
 */
export function eachStoredTimeline(p: Project, fn: (tracks: Track[]) => void) {
  const r = p.fast;
  if (!r) return;
  if (r.base) fn(r.base.tracks);
  for (const d of r.drafts) if (d.tracks) fn(d.tracks);
}

/** media.remove: the medium's clips leave every stored timeline too (the run's inputs stay: they are its history). */
export function forgetMedia(p: Project, mediaId: string) {
  eachStoredTimeline(p, (tracks) => {
    for (const tr of tracks) tr.clips = tr.clips.filter((c) => c.mediaId !== mediaId);
  });
}

/**
 * The draft Claude is building now: on screen, not ready, its fast.draft step running (and the run not
 * stopped). While there is one every command lands on it, so nothing but Claude may change the screen.
 */
export function buildingDraft(r: FastRun | undefined): FastDraft | undefined {
  if (!r || r.status === "stopped" || r.status === "failed") return undefined;
  return r.drafts.find((x) => x.status === "building" && x.id === r.active && r.steps.some((s) => s.type === "fast.draft" && s.draft === x.label && s.status === "running"));
}

/**
 * history.undo / redo after carryFast (`restored` is what would come on screen): which draft is on
 * screen when that changes. While Claude builds a draft the creator's undo may not put another one on
 * screen (Claude's next command would land on it, note 15 §8): refused with the same words as ←/→.
 * Claude's own undo goes through and says which draft is on screen now.
 */
export function undoScreen(now: Project, restored: Project, human: boolean, uiLanguage?: string): { onScreen: string | null } | null {
  const before = now.fast && now.mode === "fast" ? now.fast.active : undefined;
  const after = restored.fast && restored.mode === "fast" ? restored.fast.active : undefined;
  if (before === after) return null;
  const building = now.mode === "fast" ? buildingDraft(now.fast) : undefined;
  if (building && human) throw buildingRefusal(building.label, "undo", refusalLang(now, uiLanguage));
  return { onScreen: (after && restored.fast?.drafts.find((d) => d.id === after)?.label) || null };
}

/** Languages the creator's refusals are worded in (the interface's: ru, uz, en). */
export type RefusalLang = "ru" | "uz" | "en";

/**
 * The language of a refusal the creator reads: the interface's when the app tells the engine
 * (Engine.uiLanguage), else the run's, else the project's speech, else Russian. A language the
 * interface does not have reads in English.
 */
export function refusalLang(p: Project, uiLanguage?: string): RefusalLang {
  const pick = (x: unknown): RefusalLang | null => {
    const l = typeof x === "string" ? x.trim().slice(0, 2).toLowerCase() : "";
    if (!/^[a-z]{2}$/.test(l)) return null;
    return l === "ru" || l === "uz" ? l : "en";
  };
  return pick(uiLanguage) ?? pick(p.fast?.language) ?? pick(p.speechLanguage) ?? "ru";
}

const BUILDING_TEXT: Record<RefusalLang, { undo: (l: string) => string; switch: (l: string) => string }> = {
  ru: {
    undo: (l) => `Claude собирает черновик ${l}: отмена сейчас убрала бы его с экрана. Черновики откроются, когда он будет готов (или после «Стоп»).`,
    switch: (l) => `Claude собирает черновик ${l}: черновики откроются, когда он будет готов (или после «Стоп»).`,
  },
  uz: {
    undo: (l) => `Claude ${l} qoralamasini yigʻmoqda: bekor qilish uni hozir ekrandan olib tashlaydi. Qoralamalar u tayyor boʻlganda (yoki «Toʻxtatish»dan keyin) ochiladi.`,
    switch: (l) => `Claude ${l} qoralamasini yigʻmoqda: qoralamalar u tayyor boʻlganda (yoki «Toʻxtatish»dan keyin) ochiladi.`,
  },
  en: {
    undo: (l) => `Claude is building draft ${l} right now: undo would take it off the screen. The drafts open when it is ready (or after Stop).`,
    switch: (l) => `Claude is building draft ${l} right now: the drafts open when it is ready (or after Stop).`,
  },
};

/**
 * The refusal while Claude builds a draft (undo, ←/→, «Выбрать»): worded for the creator, with a code
 * and the draft for the interface (`code` "fast-building", `draft`, `lang`).
 */
export function buildingRefusal(label: string, what: "undo" | "switch", lang: RefusalLang): Error {
  const e = new Error(BUILDING_TEXT[lang][what](label)) as Error & { code: string; draft: string; lang: RefusalLang };
  e.code = "fast-building";
  e.draft = label;
  e.lang = lang;
  return e;
}

// ------------------------------------------------------------------------------------------ views

function draftView(p: Project, r: FastRun, d: FastDraft) {
  const t = timelineOf(p, r, d);
  return {
    id: d.id,
    label: d.label,
    status: d.status,
    decisions: d.decisions,
    why: d.why ?? null,
    onScreen: d.id === r.active,
    chosen: d.id === r.chosen,
    duration: d.status === "ready" && d.duration !== undefined ? d.duration : r3(projectDuration({ ...p, tracks: t.tracks })),
    clips: t.tracks.reduce((n, x) => n + x.clips.length, 0),
    review: d.review ?? null,
    createdAt: d.createdAt,
    readyAt: d.readyAt ?? null,
  };
}

function stepView(r: FastRun, s: FastStep, i: number, commands?: Map<string, number>) {
  return { ...s, index: i + 1, total: r.steps.length, ...(commands ? { commands: commands.get(s.id) || 0 } : {}) };
}

/** What the interface and the brain read (fast.get): the run without stored timelines, plus derived facts. */
export function fastView(engine: Engine, o: { commands?: boolean } = {}) {
  const p = engine.project;
  const r = p.fast;
  if (!r) return { mode: p.mode || "pro", run: null };
  let commands: Map<string, number> | undefined;
  if (o.commands) {
    commands = new Map();
    for (const e of engine.provenance.list({ limit: 5000, since: r.startedAt })) if (e.step) commands.set(e.step, (commands.get(e.step) || 0) + 1);
  }
  const cur = currentStep(p);
  const next = r.steps.findIndex((s) => s.status === "planned" || s.status === "waiting");
  const sum = (k: "estimate" | "cost") => {
    const out: GenCost = {};
    for (const s of r.steps) {
      const c = s[k];
      if (!c) continue;
      if (c.credits !== undefined) out.credits = r3((out.credits || 0) + c.credits);
      if (c.usd !== undefined) out.usd = Math.round(((out.usd || 0) + c.usd) * 1e6) / 1e6;
    }
    return Object.keys(out).length ? out : null;
  };
  const ready = r.drafts.filter((d) => d.status === "ready");
  const differences: DraftDifference[] = [];
  for (let i = 0; i < ready.length; i++) for (let j = i + 1; j < ready.length; j++) differences.push(compareDrafts(p, r, ready[i], ready[j]));
  const { steps: _s, drafts: _d, base: _b, ...rest } = r;
  void _s;
  void _d;
  void _b;
  return {
    mode: p.mode || "pro",
    run: rest,
    steps: r.steps.map((s, i) => stepView(r, s, i, commands)),
    drafts: r.drafts.map((d) => draftView(p, r, d)),
    current: cur ? { id: cur.step.id, type: cur.step.type, index: cur.index, total: cur.total, draft: cur.step.draft ?? null } : null,
    next: next >= 0 ? { id: r.steps[next].id, type: r.steps[next].type, index: next + 1, draft: r.steps[next].draft ?? null } : null,
    progress: { done: r.steps.filter((s) => s.status === "done" || s.status === "skipped").length, total: r.steps.length },
    onScreen: activeDraft(r)?.label ?? null,
    chosen: r.chosen ? (r.drafts.find((d) => d.id === r.chosen)?.label ?? null) : null,
    estimate: sum("estimate"),
    spent: sum("cost"),
    differences,
    minutes: Math.round(((Date.now() - r.startedAt) / 60000) * 10) / 10,
  };
}

/** Lines about the run for Claude's project summary (single-line texts only). */
export function fastSummary(p: Project): string[] {
  const r = p.fast;
  if (!r) return p.mode === "fast" ? ["Mode: Fast («Быстрый»), no run yet — fast_start begins one with the creator's prompt and files."] : [];
  if (p.mode !== "fast") return [`Fast run: opened in «Про» (${r.drafts.length} draft${r.drafts.length === 1 ? "" : "s"} kept; the timeline is draft ${activeDraft(r)?.label ?? "?"}).`];
  const L: string[] = [];
  const meta = [r.format, r.length ? `${r.length} s` : "", r.language, r.brain === "cloud" ? "cloud brain" : ""].filter(Boolean).join(", ");
  L.push(`Mode: Fast («Быстрый») — run ${r.status.toUpperCase()}, scenario ${r.scenario}${meta ? ` (${meta})` : ""}: "${line(r.prompt, 200) ?? ""}"`);
  const refs = (r.references || []).map((id) => p.references?.find((x) => x.id === id)).filter((x) => !!x);
  if (refs.length) L.push(`  References of the request (refs_list; links are watched in place, never downloaded): ${refs.map((x) => `${x!.url || x!.title || x!.kind} [${x!.id}]`).join(", ").slice(0, 600)}`);
  if (stoppedByCreator(r)) L.push(`  Stopped by the creator («Стоп»)${r.stopReason ? `: ${r.stopReason}` : ""} — do nothing more for the plan. Only the creator resumes it («Продолжить»): never call fast_resume or fast_start yourself.`);
  else if (r.status === "stopped" || r.status === "failed") L.push(`  ${r.status === "failed" ? "Failed" : "Stopped"}${r.stoppedBy === "claude" ? " by you" : ""}${r.stopReason ? `: ${r.stopReason}` : ""} — fast_resume goes on when the creator asks for it.`);
  const cur = currentStep(p);
  L.push(`  Plan (${r.steps.filter((s) => s.status === "done" || s.status === "skipped").length}/${r.steps.length} done${cur ? `, step ${cur.index} running` : ""}):`);
  const mark: Record<FastStepStatus, string> = { planned: " ", running: ">", waiting: "~", done: "x", failed: "!", skipped: "-" };
  r.steps.forEach((s, i) => L.push(`   [${mark[s.status]}] ${i + 1}. ${s.type}${s.draft ? ` (draft ${s.draft})` : ""} [${s.id}]${s.title ? ` "${s.title}"` : ""}${s.status === "failed" && s.error ? ` — ${s.error}` : s.note ? ` — ${s.note}` : ""}`));
  for (const d of r.drafts) {
    const flags = [d.id === r.active ? "ON SCREEN" : "", d.id === r.chosen ? "CHOSEN" : "", d.review ? (d.review.ok ? "judge ok" : `judge: ${(d.review.codes || []).join(",") || "not ok"}`) : ""].filter(Boolean).join(", ");
    L.push(`  Draft ${d.label} [${d.id}] ${d.status}${flags ? ` (${flags})` : ""}: ${fmtDecisions(d.decisions) || "no decisions"}${d.why ? ` — why: ${d.why}` : ""}`);
  }
  if (r.drafts.length && !r.chosen) L.push("  Every timeline command acts on the draft ON SCREEN. The creator picks a draft (fast_choose); «Открыть в Про» is fast_open_pro.");
  return L;
}

// ------------------------------------------------------------------------------------------ commands

const human = (ctx: CommandContext) => ctx.source === "ui";

/**
 * While Claude builds a draft every command lands on the screen: the creator's ←/→ or «Выбрать» on
 * another draft would move Claude's work onto it. Refused until the draft is ready (or after «Стоп»).
 */
function notWhileBuilding(r: FastRun, target: FastDraft, p: Project, uiLanguage?: string) {
  const building = buildingDraft(r);
  // Only the creator's ←/→ and «Выбрать» are refused: worded for them.
  if (building && building.id !== target.id) throw buildingRefusal(building.label, "switch", refusalLang(p, uiLanguage));
}

/** Who stopped a run: the creator's «Стоп» is theirs to lift (a file from before stoppedBy counts as the creator's). */
const stoppedByCreator = (r: FastRun) => (r.status === "stopped" || r.status === "failed") && (r.stoppedBy === "user" || (r.stoppedBy === undefined && r.status === "stopped"));
const actor = (ctx: CommandContext): "user" | "claude" | "system" => (ctx.source === "ui" ? "user" : ctx.source === "claude" ? "claude" : "system");

export function registerFast(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  const proj = () => engine.project;
  const runOf = (): FastRun => {
    const r = proj().fast;
    if (!r) throw new Error("This project has no Fast run: fast.start begins one (prompt, the creator's files, format).");
    return r;
  };
  const going = (r: FastRun) => {
    if (r.status === "stopped" && stoppedByCreator(r)) throw new Error(`The creator stopped this Fast run («Стоп»)${r.stopReason ? ` (${r.stopReason})` : ""}: nothing more runs until the creator resumes it («Продолжить»).`);
    if (r.status === "stopped") throw new Error(`This Fast run is stopped${r.stopReason ? ` (${r.stopReason})` : ""}: nothing more runs until fast.resume.`);
    if (r.status === "failed") throw new Error(`This Fast run failed${r.stopReason ? ` (${r.stopReason})` : ""}: fast.start with restart: true begins a new one.`);
  };
  /** Claude never lifts the creator's «Стоп» (note 15 §8 p.7): not by resuming, not by starting over. */
  const creatorsStop = (r: FastRun | undefined, ctx: CommandContext, what: string) => {
    if (r && ctx.source !== "ui" && stoppedByCreator(r)) throw new Error(`The creator stopped this Fast run («Стоп»)${r.stopReason ? ` (${r.stopReason})` : ""}: only the creator ${what} («Продолжить» in the Fast view). Tell them what is left to do and wait.`);
  };
  const runView = () => fastView(engine);
  const findDraft = (r: FastRun, ref: unknown, fallback = true): FastDraft => {
    const key = typeof ref === "string" ? ref.trim() : "";
    const d = key ? r.drafts.find((x) => x.id === key || x.label === key.toUpperCase()) : fallback ? activeDraft(r) : undefined;
    if (!d) throw new Error(key ? `No draft ${key} in this run (drafts: ${r.drafts.map((x) => `${x.label} [${x.id}]`).join(", ") || "none yet"}).` : "draftId (or label) required");
    return d;
  };
  const stepFor = (r: FastRun, type: string, label?: string, statuses: FastStepStatus[] = ["planned", "waiting", "running"]) => r.steps.find((s) => s.type === type && statuses.includes(s.status) && (!s.draft || !label || s.draft === label));
  const minutes = (r: FastRun) => (Date.now() - r.startedAt) / 60000;

  // commands: true counts the journal lines of each step (reads the journal file: not for every repaint).
  R("fast.get", { mutates: false, handler: (q) => fastView(engine, { commands: q?.commands === true }) });

  R("fast.start", {
    mutates: true,
    noUndo: true,
    handler: async (q, ctx) => {
      const p = proj();
      // «Быстрый | Про» is the creator's choice (note 02 §0): Claude starts runs only in a Fast project.
      if (ctx.source === "claude" && p.mode !== "fast") throw new Error("This project is open in «Про»: Fast mode is the creator's choice («Быстрый | Про» on the home prompt), so Claude cannot switch to it.");
      const prev = p.fast;
      creatorsStop(prev, ctx, "starts it over");
      // A new run replaces the old one with its drafts, and no undo brings them back (carryFast keeps the
      // run that is there now): replacing a run that is going, or one that has drafts, takes restart: true.
      if (prev && (!["done", "stopped", "failed"].includes(prev.status) || prev.drafts.length) && q.restart !== true)
        throw new Error(
          prev.drafts.length
            ? `This project has a Fast run with ${prev.drafts.length} draft${prev.drafts.length === 1 ? "" : "s"} (${prev.status}): fast.get shows it; restart: true starts over and drops them for good (no undo brings them back; the timeline on screen stays).`
            : `A Fast run is already going (${prev.status}, started ${new Date(prev.startedAt).toISOString()}): fast.get shows it; restart: true starts over (the timeline on screen stays).`,
        );
      const ids: unknown[] = Array.isArray(q.mediaIds) ? q.mediaIds : typeof q.mediaId === "string" ? [q.mediaId] : [];
      const unknown = ids.filter((x) => typeof x !== "string" || !p.media.some((m) => m.id === x));
      if (unknown.length) throw new Error(`Not media of this project: ${unknown.slice(0, 5).map((x) => JSON.stringify(x)).join(", ")} (media_import first)`);
      const inputs = [...new Set(ids as string[])].slice(0, 50);
      const prompt = para(q.prompt, 4000);
      if (!prompt && !inputs.length) throw new Error("prompt or mediaIds required: what to make, and from which of the creator's files");
      const scenario: FastScenario = FAST_SCENARIOS.includes(q.scenario) ? q.scenario : detectScenario(p, inputs);
      const n = Math.max(2, Math.min(MAX_DRAFTS, Math.round(fin(q.drafts) ?? DEFAULT_DRAFTS)));
      // The start time is the run's identity (carryFast): a restart never shares it with the run it replaces.
      const now = Math.max(Date.now(), (prev?.startedAt ?? 0) + 1);
      const run: FastRun = { v: 1, prompt: prompt || "", scenario, inputs, status: "planning", steps: defaultPlan(scenario, DRAFT_LABELS.slice(0, n), inputs.length > 0).map(makeStep), drafts: [], startedAt: now, updatedAt: now };
      const format = line(q.format, 24)?.toLowerCase();
      if (format) run.format = format;
      const length = fin(q.length);
      if (length !== undefined && length > 0) run.length = Math.min(3600, Math.round(length * 10) / 10);
      if (typeof q.language === "string" && /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(q.language.trim())) run.language = q.language.trim();
      if (q.brain === "own" || q.brain === "cloud") run.brain = q.brain;
      // References of the request (links in the prompt, `references`): stored as «Про» stores them (refs.add).
      // A file reference only from the creator: Claude's paths go through the bridge's path rules with refs.add.
      const refs = requestReferences(prompt || "", q.references).filter((x) => !x.path || ctx.source !== "claude");
      if (refs.length) {
        const known = new Map((p.references || []).filter((x) => x.url).map((x) => [x.url!, x.id]));
        const fresh = refs.filter((x) => !(x.url && known.has(x.url)));
        const added: { id: string; url?: string }[] = fresh.length ? await engine.invoke("refs.add", { items: fresh }, ctx) : [];
        const ids = refs.map((x) => (x.url && known.has(x.url) ? known.get(x.url) : added[fresh.indexOf(x)]?.id)).filter((x): x is string => typeof x === "string" && ID.test(x));
        if (ids.length) run.references = [...new Set(ids)];
      }
      const files = run.steps.find((s) => s.type === "input.files");
      if (files) {
        files.status = "done";
        files.startedAt = files.finishedAt = now;
        files.by = human(ctx) ? "user" : ctx.source === "claude" ? "claude" : "system";
      }
      // The format chip sets the frame while nothing is on the timeline yet (a reel is 9:16).
      const size = format ? FORMAT_SIZE[format] : undefined;
      if (size && !p.tracks.some((t) => t.clips.length)) {
        p.width = size.width;
        p.height = size.height;
      }
      p.fast = run;
      p.mode = "fast";
      engine.events.record("fast.started", { scenario, files: inputs.length, drafts: n, brain: run.brain || "own" });
      return runView();
    },
    summary: (_q, r) => `Fast run started (${r?.run?.scenario})`,
  });

  R("fast.plan", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const r = runOf();
      going(r);
      if (!Array.isArray(q.steps) || !q.steps.length) throw new Error('steps required: [{ type: "ears.transcribe" }, { type: "fast.draft", draft: "A", title: "..." }, ...]');
      // What has started or finished stays where it is; the planned rest is replaced.
      const kept = r.steps.filter((s) => s.status !== "planned");
      const open = kept.filter((s) => !closedStep(s)).length;
      if (open + q.steps.length > MAX_STEPS) throw new Error(`A plan has at most ${MAX_STEPS} open steps (${open} kept + ${q.steps.length} new): fold small edits into one step`);
      if (kept.length + q.steps.length > MAX_TOTAL_STEPS) throw new Error(`A run keeps at most ${MAX_TOTAL_STEPS} steps (${kept.length} kept + ${q.steps.length} new): fold small edits into one step`);
      const fresh = q.steps.map((raw: unknown) => makeStep(raw && typeof raw === "object" ? { ...(raw as object), id: undefined, status: undefined, startedAt: undefined, finishedAt: undefined, cost: undefined } : {}));
      r.steps = [...kept, ...fresh];
      r.updatedAt = Date.now();
      return runView();
    },
    summary: (q) => `Fast plan: ${Array.isArray(q.steps) ? q.steps.length : 0} steps`,
  });

  R("fast.step", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const r = runOf();
      const s =
        typeof q.stepId === "string"
          ? r.steps.find((x) => x.id === q.stepId)
          : typeof q.type === "string"
            ? stepFor(r, q.type, typeof q.draft === "string" ? q.draft.toUpperCase() : undefined, ["running", "waiting", "planned", "failed"])
            : undefined;
      if (!s) throw new Error(`No such step (${q.stepId ?? q.type ?? "stepId or type required"}). Steps: ${r.steps.map((x) => `${x.type}${x.draft ? `/${x.draft}` : ""} [${x.id}] ${x.status}`).join("; ")}`);
      const status = q.status === undefined ? undefined : STEP_STATUSES.includes(q.status) ? (q.status as FastStepStatus) : null;
      if (status === null) throw new Error(`status must be one of ${STEP_STATUSES.join(", ")}`);
      // Steps with their own command move only with it: the creator's choice is fast.choose (their
      // «Выбрать»), the creator's files are the run's start. Notes and titles stay free.
      if (status && status !== s.status && s.type === "user.choose") throw new Error("The choice of a draft is the creator's: it moves only with fast.choose (the creator's «Выбрать»), never by fast.step.");
      if (status && status !== s.status && s.type === "input.files") throw new Error("The creator's files are the start of the run (fast.start): this step does not move by fast.step.");
      if (status === "running") going(r);
      const now = Date.now();
      if (status) {
        s.status = status;
        if (status === "running") {
          s.startedAt = now;
          delete s.finishedAt;
          delete s.error;
        } else if (status === "planned" || status === "waiting") {
          if (status === "planned") delete s.startedAt;
          delete s.finishedAt;
        } else {
          s.startedAt = s.startedAt ?? now;
          s.finishedAt = now;
        }
      }
      const title = line(q.title, 80);
      if (title) s.title = title;
      if (q.note !== undefined) {
        const note = line(q.note, 200);
        if (note) s.note = note;
        else delete s.note;
      }
      const error = line(q.error, 300);
      if (error && s.status === "failed") s.error = error;
      const estimate = cleanCost(q.estimate);
      if (estimate) s.estimate = estimate;
      const cost = cleanCost(q.cost);
      if (cost) s.cost = cost;
      r.status = settle(r);
      r.updatedAt = now;
      const i = r.steps.indexOf(s);
      return { step: stepView(r, s, i), current: currentStep(proj())?.step.id ?? null };
    },
    summary: (q) => `Fast step ${q.stepId || q.type}${q.status ? ` → ${q.status}` : ""}`,
  });

  R("fast.draft.new", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const p = proj();
      const r = runOf();
      going(r);
      if (p.mode !== "fast") throw new Error("The project is open in «Про»: drafts belong to Fast mode.");
      if (r.drafts.length >= MAX_DRAFTS) throw new Error(`A run has at most ${MAX_DRAFTS} drafts (${r.drafts.map((d) => d.label).join(", ")})`);
      const label = typeof q.label === "string" && q.label.trim() ? q.label.trim().toUpperCase() : DRAFT_LABELS.find((l) => !r.drafts.some((d) => d.label === l))!;
      if (!(DRAFT_LABELS as readonly string[]).includes(label) || r.drafts.some((d) => d.label === label)) throw new Error(`label must be a free one of ${DRAFT_LABELS.join(", ")} (taken: ${r.drafts.map((d) => d.label).join(", ") || "none"})`);
      const decisions = cleanDecisions(q.decisions);
      if (!Object.keys(decisions).length) throw new Error(`decisions required: what this draft decides (${DECISION_AXES.slice(0, 4).join(", ")}...), e.g. { "hook": "question to the viewer", "music": "calm" }`);
      const twin = r.drafts.find((d) => d.status !== "failed" && sameDecisions(d.decisions, decisions));
      if (twin) throw new Error(`Draft ${label} would take the same decisions as draft ${twin.label} (${fmtDecisions(twin.decisions)}): drafts must differ by decisions — another hook, order, music or pace.`);
      const now = Date.now();
      // The shared preparation (transcript, cut pauses...) is what every draft starts from.
      if (!r.base) r.base = { tracks: clone(p.tracks), markers: clone(p.markers) };
      const d: FastDraft = { id: uid("fd_"), label, decisions, status: "building", createdAt: now };
      const why = line(q.why, 200);
      if (why) d.why = why;
      const from = q.from === undefined || q.from === null ? "base" : String(q.from);
      let source = "base";
      if (from === "current" || (from === "base" && !r.drafts.length)) {
        // The first draft starts from what is on screen (the base itself); "current" copies the screen.
        const cur = activeDraft(r);
        if (cur) {
          cur.tracks = clone(p.tracks);
          cur.markers = clone(p.markers);
        }
        source = cur ? `current (${cur.label})` : "base";
        r.drafts.push(d);
        r.active = d.id;
      } else {
        let start: FastTimeline;
        if (from === "base") start = clone(r.base);
        else {
          const of = findDraft(r, from, false);
          start = clone(timelineOf(p, r, of));
          source = of.label;
        }
        r.drafts.push(d);
        d.tracks = start.tracks;
        d.markers = start.markers;
        swapTo(p, r, d);
      }
      const step = stepFor(r, "fast.draft", label, ["planned", "waiting"]);
      if (step && step.draft === label) {
        step.status = "running";
        step.startedAt = now;
        delete step.finishedAt;
      }
      if (r.status === "planning" || r.status === "drafts") r.status = "running";
      r.updatedAt = now;
      return { draft: draftView(p, r, d), onScreen: label, from: source };
    },
    summary: (_q, r) => `Draft ${r?.draft?.label} started`,
  });

  R("fast.draft.update", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const p = proj();
      const r = runOf();
      const d = findDraft(r, q.draftId ?? q.label);
      if (q.decisions !== undefined) {
        const decisions = cleanDecisions(q.decisions);
        if (!Object.keys(decisions).length) throw new Error("decisions cannot be empty");
        const twin = r.drafts.find((o) => o.id !== d.id && o.status !== "failed" && sameDecisions(o.decisions, decisions));
        if (twin) throw new Error(`Draft ${d.label} would take the same decisions as draft ${twin.label}: drafts must differ by decisions.`);
        d.decisions = decisions;
      }
      if (q.why !== undefined) {
        const why = line(q.why, 200);
        if (why) d.why = why;
        else delete d.why;
      }
      if (q.status === "failed" || q.status === "building") {
        d.status = q.status;
        if (q.status === "failed") {
          const s = stepFor(r, "fast.draft", d.label, ["running", "planned", "waiting"]);
          if (s && s.draft === d.label) {
            s.status = "failed";
            s.startedAt = s.startedAt ?? Date.now();
            s.finishedAt = Date.now();
            const error = line(q.error, 300);
            if (error) s.error = error;
          }
        }
      } else if (q.status !== undefined) throw new Error('status: "building" or "failed" (fast.draft.ready marks a draft ready)');
      r.updatedAt = Date.now();
      return { draft: draftView(p, r, d) };
    },
    summary: (q) => `Draft ${q.draftId || q.label || ""} updated`,
  });

  R("fast.draft.ready", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const p = proj();
      const r = runOf();
      const d = findDraft(r, q.draftId ?? q.label);
      const t = timelineOf(p, r, d);
      if (!t.tracks.some((x) => x.clips.length)) throw new Error(`Draft ${d.label} is empty: put the video together on the timeline first.`);
      const sig = timelineSignature(t);
      const twin = r.drafts.find((o) => o.id !== d.id && o.status === "ready" && timelineSignature(timelineOf(p, r, o)) === sig);
      if (twin) throw new Error(`Draft ${d.label} plays the same video as draft ${twin.label}: drafts must differ by decisions (${fmtDecisions(d.decisions)} vs ${fmtDecisions(twin.decisions)}) — make the difference on the timeline (hook, order, music, pace).`);
      const now = Date.now();
      d.status = "ready";
      d.readyAt = now;
      d.duration = r3(projectDuration({ ...p, tracks: t.tracks }));
      const why = line(q.why, 200);
      if (why) d.why = why;
      const step = stepFor(r, "fast.draft", d.label, ["running", "planned", "waiting", "failed"]);
      if (step && step.draft === d.label) {
        step.status = "done";
        step.startedAt = step.startedAt ?? now;
        step.finishedAt = now;
        delete step.error;
      }
      if (!r.firstDraftAt) r.firstDraftAt = now;
      // The fan is complete when every planned draft is ready (at least two).
      const planned = new Set(r.steps.filter((s) => s.type === "fast.draft" && s.draft).map((s) => s.draft!));
      const ready = r.drafts.filter((x) => x.status === "ready").map((x) => x.label);
      const complete = ready.length >= 2 && [...planned].every((l) => ready.includes(l));
      if (complete && !r.draftsAt) {
        r.draftsAt = now;
        engine.events.record("fast.drafts", { count: ready.length, minutes: minutes(r), firstMinutes: (r.firstDraftAt - r.startedAt) / 60000 });
      }
      if (complete && (r.status === "running" || r.status === "planning")) r.status = "drafts";
      r.updatedAt = now;
      return { draft: draftView(p, r, d), ready, complete };
    },
    summary: (_q, r) => `Draft ${r?.draft?.label} ready`,
  });

  R("fast.draft.review", {
    mutates: true,
    noUndo: true,
    handler: (q) => {
      const p = proj();
      const r = runOf();
      const d = findDraft(r, q.draftId ?? q.label, false);
      const review = cleanReview({ ok: q.ok, codes: q.codes, score: q.score, note: q.note, at: Date.now() });
      if (!review) throw new Error("ok (true or false) required: the judge's verdict on the draft");
      d.review = review;
      const ready = r.drafts.filter((x) => x.status === "ready");
      const check = stepFor(r, "check.drafts", undefined, ["planned", "waiting", "running"]);
      if (check) {
        const now = Date.now();
        check.startedAt = check.startedAt ?? now;
        if (ready.length && ready.every((x) => x.review)) {
          check.status = "done";
          check.finishedAt = now;
        } else check.status = "running";
      }
      if (r.status === "planning") r.status = "running";
      r.updatedAt = Date.now();
      return { draft: draftView(p, r, d) };
    },
    summary: (q) => `Draft ${q.draftId || q.label} reviewed`,
  });

  R("fast.draft.show", {
    mutates: true,
    noUndo: true,
    handler: (q, ctx) => {
      const p = proj();
      const r = runOf();
      if (p.mode !== "fast") throw new Error("The project is open in «Про»: drafts belong to Fast mode.");
      const d = findDraft(r, q.draftId ?? q.label, false);
      if (human(ctx)) notWhileBuilding(r, d, proj(), engine.uiLanguage?.());
      const changed = swapTo(p, r, d);
      if (changed) r.updatedAt = Date.now();
      return { onScreen: d.label, changed, draft: draftView(p, r, d) };
    },
    summary: (_q, r) => `Draft ${r?.onScreen} on screen`,
  });

  R("fast.draft.look", {
    mutates: false,
    handler: async (q) => {
      const p = proj();
      const r = runOf();
      const d = findDraft(r, q.draftId ?? q.label);
      const t = timelineOf(p, r, d);
      const view: Project = { ...p, tracks: t.tracks, markers: t.markers };
      const dur = projectDuration(view);
      if (!(dur > 0)) throw new Error(`Draft ${d.label} is empty`);
      const times: number[] = Array.isArray(q.times) ? q.times.filter((x: unknown): x is number => typeof x === "number" && isFinite(x)).slice(0, 6) : [];
      if (!times.length) times.push(typeof q.time === "number" && isFinite(q.time) ? q.time : Math.min(dur * 0.33, 3));
      const frames: { time: number; path: string }[] = [];
      for (const time of times) frames.push(await engine.lookAt(view, time, q.maxWidth));
      return { draftId: d.id, label: d.label, duration: r3(dur), frames };
    },
    summary: (_q, r) => `Looked at draft ${r?.label ?? ""}`,
  });

  R("fast.compare", {
    mutates: false,
    handler: (q) => {
      const p = proj();
      const r = runOf();
      if (r.drafts.length < 2) throw new Error("Two drafts are needed to compare");
      const a = q.a ? findDraft(r, q.a, false) : r.drafts[0];
      const b = q.b ? findDraft(r, q.b, false) : r.drafts.find((x) => x.id !== a.id)!;
      if (a.id === b.id) throw new Error("Compare two different drafts");
      return compareDrafts(p, r, a, b);
    },
  });

  R("fast.choose", {
    mutates: true,
    handler: (q, ctx) => {
      const p = proj();
      const r = runOf();
      const d = findDraft(r, q.draftId ?? q.label, false);
      if (d.status !== "ready") throw new Error(`Draft ${d.label} is not ready yet (${d.status})`);
      if (p.mode !== "fast") throw new Error("The project is open in «Про»: the choice of drafts belongs to Fast mode.");
      if (human(ctx)) notWhileBuilding(r, d, proj(), engine.uiLanguage?.());
      swapTo(p, r, d);
      const first = !r.chosenAt;
      r.chosen = d.id;
      const now = Date.now();
      if (first) r.chosenAt = now;
      const step = stepFor(r, "user.choose", undefined, ["planned", "waiting", "running"]);
      if (step) {
        step.status = "done";
        step.startedAt = step.startedAt ?? now;
        step.finishedAt = now;
        step.by = human(ctx) ? "user" : ctx.source === "claude" ? "claude" : "system";
      }
      r.status = settle(r);
      r.updatedAt = now;
      if (first) engine.events.record("fast.chosen", { draft: String(r.drafts.indexOf(d) + 1), minutes: minutes(r), by: human(ctx) ? "user" : "claude" });
      return { chosen: d.label, draft: draftView(p, r, d) };
    },
    summary: (_q, r) => `Draft ${r?.chosen} chosen`,
  });

  R("fast.openPro", {
    mutates: true,
    handler: () => {
      const p = proj();
      if (p.mode !== "fast") return { mode: "pro", changed: false };
      p.mode = "pro";
      const r = p.fast;
      if (r) {
        const first = !r.proAt;
        if (first) r.proAt = Date.now();
        if (first) engine.events.record("fast.pro", { stage: r.status, minutes: minutes(r) });
      }
      return { mode: "pro", changed: true, draft: r ? (activeDraft(r)?.label ?? null) : null, keptDrafts: r?.drafts.length ?? 0 };
    },
    summary: () => "Opened in «Про»",
  });

  R("fast.revise", {
    mutates: true,
    noUndo: true,
    // The creator's quick edits (note 02 §2, step 3: «быстрее», «другая музыка», «короче», «смешнее» or a
    // phrase): a waiting step on the draft on screen for the brain to do. The step stack shows it at once.
    handler: (q, ctx) => {
      const p = proj();
      const r = runOf();
      going(r);
      const request = typeof q.request === "string" ? q.request.trim().toLowerCase() : "custom";
      if (!REVISIONS.includes(request as (typeof REVISIONS)[number])) throw new Error(`request must be one of ${REVISIONS.join(", ")}`);
      const text = line(q.text, 200);
      if (request === "custom" && !text) throw new Error("text required: what to change, in the creator's words");
      const open = r.steps.filter((x) => !closedStep(x)).length;
      if (open >= MAX_STEPS) throw new Error(`The plan has ${open} open steps (at most ${MAX_STEPS}): finish or skip waiting steps first`);
      // The log of quick edits folds: the oldest finished one goes to make room (its journal lines stay).
      while (r.steps.length >= MAX_TOTAL_STEPS) {
        const i = r.steps.findIndex((x) => x.type === "user.revise" && closedStep(x));
        if (i < 0) throw new Error(`The run keeps at most ${MAX_TOTAL_STEPS} steps and none is a finished quick edit to fold: start over (fast.start with restart: true)`);
        r.steps.splice(i, 1);
      }
      const d = q.draftId || q.label ? findDraft(r, q.draftId ?? q.label, false) : activeDraft(r);
      const s = makeStep({ type: "user.revise", stage: "edit", repeat: "claude", ...(d ? { draft: d.label } : {}) });
      s.status = "waiting";
      s.by = human(ctx) ? "user" : "claude";
      s.note = request;
      s.title = text || request;
      r.steps.push(s);
      r.status = settle(r);
      r.updatedAt = Date.now();
      return { step: stepView(r, s, r.steps.length - 1), onScreen: activeDraft(r)?.label ?? null, mode: p.mode || "pro" };
    },
    summary: (q) => `Asked for a change: ${q.request || "custom"}`,
  });

  R("fast.stop", {
    mutates: true,
    noUndo: true,
    handler: (q, ctx) => {
      const r = runOf();
      if (r.status === "stopped" || r.status === "failed" || r.status === "done") {
        // The creator's «Стоп» on a run Claude had stopped makes the stop theirs.
        if (human(ctx) && r.status !== "done" && r.stoppedBy !== "user") {
          r.stoppedBy = "user";
          r.updatedAt = Date.now();
        }
        return runView();
      }
      const stage = r.status;
      const now = Date.now();
      r.status = q.failed === true ? "failed" : "stopped";
      r.stoppedAt = now;
      const reason = line(q.reason, 200);
      if (reason) r.stopReason = reason;
      else delete r.stopReason;
      // Who stopped it: the creator's «Стоп» is lifted only by the creator (fast.resume, fast.start).
      r.stoppedBy = actor(ctx);
      // Running steps pause: fast.resume and the brain pick them up again.
      for (const s of r.steps) if (s.status === "running") s.status = "waiting";
      r.updatedAt = now;
      engine.events.record("fast.stopped", { stage, minutes: minutes(r), by: human(ctx) ? "user" : "claude", failed: r.status === "failed" });
      return runView();
    },
    summary: (q) => (q.failed ? "Fast run failed" : "Fast run stopped"),
  });

  R("fast.resume", {
    mutates: true,
    noUndo: true,
    // «Продолжить»: the creator's word. Claude resumes only a run it stopped itself.
    handler: (_q, ctx) => {
      const r = runOf();
      if (r.status !== "stopped" && r.status !== "failed") return runView();
      creatorsStop(r, ctx, "resumes it");
      r.status = "running";
      r.status = settle(r);
      delete r.stoppedAt;
      delete r.stopReason;
      delete r.stoppedBy;
      r.updatedAt = Date.now();
      return runView();
    },
    summary: () => "Fast run resumed",
  });
}

/** Tag an activity entry with the running Fast step (when the caller gave no planStep of its own). */
export function tagActivity(p: Project, entry: ActivityEntry, method: string) {
  if (entry.planStep || method.startsWith("fast.")) return;
  const cur = currentStep(p);
  if (!cur) return;
  entry.planStep = { index: cur.index, total: cur.total };
  entry.step = cur.step.id;
}
