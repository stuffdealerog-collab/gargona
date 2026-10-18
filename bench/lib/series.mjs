// Series of benchmark runs (README §3, §6, §7; E3.4): the pilot, the main 30, «как было», variant C and
// the house-style monitor — planned, checked and tracked as a whole, so the operator never assembles a
// series by hand. Nothing here starts Claude, Gargona or any other program: a series only creates run
// folders (planRun) and reads their run.json; every run is started by the operator from its launch.cmd
// after the owner's "yes". Run folders are created only when the owner's approval file covers them.
//
//   <data>/series/<name>/series.json    slots (brief × environment × repeat), freeze fingerprints and the
//                                       environment A build (the brain), sources
//   <data>/series/<name>/approval.json  the owner's "yes" with a number of runs and decisions on slots
//                                       (written by the owner only)
//
// A slot's attempts are run ids; the effective attempt is the last one. Outcomes (run.json → outcome, set
// by the operator after the run): delivered, no-deliverable (no file by the limit: the brief is lost by
// that environment), annulled (download from a platform: one repeat; a second one loses the brief,
// README §2.3), infra-failure (one repeat, README §3 p. 4; after a second one the owner decides in
// approval.json → decisions). Pairs and Vendi take a final attempt only when the operator has set its outcome
// and it has no protocol flag (slotBlockers); Vendi for G4 is taken on the briefs every environment delivered.
import fs from "node:fs";
import path from "node:path";
import { loadBriefs } from "./briefs.mjs";
import { readJson, sha256FileSync } from "./files.mjs";
import { loadAllowlist, repoRoot, verifyProfile } from "./profiles.mjs";
import { guidesHashes, planRun } from "./runplan.mjs";
import { assertSafePath, contextHazards, findOnPath, guardedFs, inside } from "./safety.mjs";
import { briefSourceIds, checkSources, hashSources, parseSourceTable } from "./sources.mjs";
import { seriesName } from "./blind.mjs";
import { BANDWIDTH, COVERAGE_RULE, featureCoverage, signatureKernel, SIGNATURES, vendiReport, VENDI_SPEC } from "./signatures.mjs";
import { kernelMatrix, vendiScore } from "./vendi.mjs";

export const SERIES_SCHEMA = "gargona.bench-series/1";
export const APPROVAL_SCHEMA = "gargona.bench-approval/1";
export const OUTCOMES = ["delivered", "no-deliverable", "annulled", "infra-failure"];
export const REPLY_CODES = ["reply-continue", "reply-decide", "reply-yes", "reply-no"];
/** «Как было» (README §6): environment C on these briefs, paired with A of the main series. */
export const ASIS_BRIEFS = ["B01", "B09", "B16", "B19", "B21"];
/**
 * The house-style monitor (E3.4, docs/bench/monitor.md): 20 briefs, five per group, the five «как было»
 * briefs among them (they are its base, README §6); B05 (three clips) and the longest sources left out.
 */
export const MONITOR_BRIEFS = ["B01", "B02", "B04", "B06", "B08", "B09", "B10", "B11", "B13", "B14", "B16", "B17", "B19", "B20", "B21", "B24", "B25", "B26", "B28", "B30"];
export const MONITOR_REPEATS = 3;
/** Variant C, "notes" kind (briefs.md §4): the line added to the brief. */
export const NOTES_LINE = "Референс — ролик по ссылке, мои заметки в reference.md";
/**
 * What decides whether pilot runs count towards the 30 (README §6: «ни гайды, ни мозг, ни протокол, ни
 * allowlist»): the freeze fingerprints, and the brain — the Gargona build of environment A (freeze.build,
 * compared with versions.gargona.commit of every pilot run in A).
 */
export const CARRY_FIELDS = ["allowlist", "rubric", "briefs", "protocol", "guides", "build"];
const FINGERPRINT_FIELDS = CARRY_FIELDS.filter((f) => f !== "build");
/** Owner decisions on a slot after a second infrastructure failure (approval.json → decisions). */
const DECISION_RE = /^(lost|repeat(?::([1-9]))?)$/;

const BRIEFS_FILE = path.join(repoRoot, "docs", "bench", "briefs.md");
const ENV_NAMES = { A: "gargona-v2", B: "claude-code", C: "gargona-v1" };

export const KINDS = {
  pilot: { what: "pilot: 10 briefs, A and B (README §6)", sides: ["gargona-v2", "claude-code"] },
  main: { what: "main series: 30 briefs, A and B (README §3)", sides: ["gargona-v2", "claude-code"] },
  asis: { what: "«как было»: 5 briefs in C, paired with A of the main series (README §6)", sides: ["gargona-v2", "gargona-v1"] },
  "variant-c": { what: "variant C: C1–C5 in A, reference file vs notes (README §7)", sides: ["ref-file", "ref-notes"] },
  monitor: { what: "house-style monitor: 20 briefs × 3 repeats in A (E3.4)", sides: ["gargona-v2"] },
};

const num = (id) => Number(String(id).slice(1));

/** The briefs and slots of a kind (order: README §3 p. 5 — odd briefs A first, even briefs B first). */
export function planSlots(kind, briefs, { perDay = 6, repeats = MONITOR_REPEATS } = {}) {
  const byId = (ids) => ids.map((id) => {
    const b = briefs.find((x) => x.id === id);
    if (!b) throw new Error(`brief ${id} is not in briefs.md`);
    return b;
  });
  let chosen;
  const groups = [];
  if (kind === "pilot" || kind === "main") {
    chosen = briefs.filter((b) => /^B\d+$/.test(b.id) && (kind === "main" || b.pilot)).sort((a, b) => num(a.id) - num(b.id));
    for (const b of chosen) {
      const order = num(b.id) % 2 === 1 ? ["A", "B"] : ["B", "A"];
      groups.push(order.map((env) => ({ brief: b.id, env, side: ENV_NAMES[env], variant: null, repeat: 1 })));
    }
  } else if (kind === "asis") {
    chosen = byId(ASIS_BRIEFS);
    for (const b of chosen) groups.push([{ brief: b.id, env: "C", side: "gargona-v1", variant: null, repeat: 1 }]);
  } else if (kind === "variant-c") {
    chosen = briefs.filter((b) => b.group === "C").sort((a, b) => num(a.id) - num(b.id));
    for (const b of chosen) {
      const order = num(b.id) % 2 === 1 ? ["file", "notes"] : ["notes", "file"];
      groups.push(order.map((v) => ({ brief: b.id, env: "A", side: `ref-${v}`, variant: v, repeat: 1 })));
    }
  } else if (kind === "monitor") {
    chosen = byId(MONITOR_BRIEFS);
    // repeat-major: every brief once, then every brief again — repeats of one brief on different days
    for (let r = 1; r <= repeats; r++) for (const b of chosen) groups.push([{ brief: b.id, env: "A", side: "gargona-v2", variant: null, repeat: r }]);
  } else throw new Error(`unknown series kind ${kind} (${Object.keys(KINDS).join(", ")})`);
  if (!chosen.length) throw new Error(`no briefs for ${kind} in briefs.md`);
  const slots = [];
  let day = 1;
  let used = 0;
  for (const g of groups) {
    // both environments of a brief on one day (README §3 p. 5): a group never splits across days
    if (used && used + g.length > perDay) {
      day++;
      used = 0;
    }
    for (const s of g) slots.push({ slot: null, ...s, day, runs: [] });
    used += g.length;
  }
  const width = slots.length >= 100 ? 3 : 2;
  slots.forEach((s, i) => (s.slot = `s${String(i + 1).padStart(width, "0")}`));
  return { briefs: chosen.map((b) => b.id), slots };
}

/**
 * Fingerprints of everything a series must not change under it (README §6, logging.md §1). `build`: the git
 * commit of the Gargona build environment A runs on (the brain: brain.ts, the MCP server's instructions).
 */
export function freezeFingerprint(allowlist = loadAllowlist(), root = repoRoot, { build = null } = {}) {
  return {
    allowlist: allowlist.sha256,
    rubric: sha256FileSync(path.join(root, "docs", "bench", "rubric.md")),
    briefs: sha256FileSync(path.join(root, "docs", "bench", "briefs.md")),
    protocol: sha256FileSync(path.join(root, "docs", "bench", "README.md")),
    guides: guidesHashes(path.join(root, "skills")),
    guidesV1: guidesHashes(path.join(root, "docs", "bench", "guides-v1")),
    build: build ? String(build).trim().toLowerCase() : null,
  };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Two commits are the same when both are logged and one is a prefix of the other (at least 7 hex digits). */
export function sameCommit(a, b) {
  const x = String(a ?? "").trim().toLowerCase();
  const y = String(b ?? "").trim().toLowerCase();
  const n = Math.min(x.length, y.length);
  return n >= 7 && x.slice(0, n) === y.slice(0, n);
}

/** Tashkent calendar day of a timestamp (README §3 p. 5 counts days locally; toISOString() writes UTC). */
export function tashkentDay(t) {
  const ms = Date.parse(t ?? "");
  return Number.isFinite(ms) ? new Date(ms + 5 * 3600000).toISOString().slice(0, 10) : null;
}

export function seriesDir(data, name) {
  return path.join(data, "series", seriesName(name));
}

export function loadSeries(data, name) {
  const f = path.join(seriesDir(data, name), "series.json");
  if (!fs.existsSync(f)) throw new Error(`no series "${name}" in ${data} (node bench/bench.mjs series init --kind … --name ${name})`);
  const s = readJson(f);
  if (s.schema !== SERIES_SCHEMA) throw new Error(`${f}: not a ${SERIES_SCHEMA} file`);
  return s;
}

/** series.json is written only under the data folder, never through a link (guardedFs). */
export function saveSeries(data, series, { safety = {} } = {}) {
  const g = guardedFs(data, { safety, what: "series folder" });
  const f = path.join(seriesDir(data, series.name), "series.json");
  g.writeJson(f, series);
  return f;
}

// ---------------------------------------------------------------- run states

/** State of one run folder: { runId, dir, run, state, confirmed, deliverables, measured, wall, flags }. */
export function runState(data, runId) {
  const dir = path.join(data, runId);
  const f = path.join(dir, "run.json");
  if (!fs.existsSync(f)) return { runId, dir, run: null, state: "missing", confirmed: false, deliverables: [], measured: false, wall: null, flags: [`${f} is missing`] };
  const run = readJson(f);
  const want = [].concat(run.deliverable?.path ?? "work/out/final.mp4");
  const present = want.filter((p) => fs.existsSync(path.join(dir, ...p.split("/")))).map((p) => path.join(dir, ...p.split("/")));
  const flags = [];
  let state;
  let confirmed = false;
  if (run.outcome != null) {
    if (OUTCOMES.includes(run.outcome)) {
      state = run.outcome;
      confirmed = true;
    } else {
      state = "invalid";
      flags.push(`outcome "${run.outcome}": one of ${OUTCOMES.join(", ")}`);
    }
  } else if (present.length) state = "delivered";
  else if (run.endedAt) state = "no-deliverable";
  else if (run.startedAt) state = "running";
  else state = "pending";
  if (state === "delivered" && !present.length) flags.push("outcome delivered, but no deliverable file is in work/out");
  const t0 = Date.parse(run.startedAt ?? "");
  const t1 = Date.parse(run.endedAt ?? "");
  const wall = Number.isFinite(run.wallMinutes) ? run.wallMinutes : Number.isFinite(t0) && Number.isFinite(t1) ? Math.round(((t1 - t0) / 60000) * 10) / 10 : null;
  return { runId, dir, run, state, confirmed, deliverables: present, measured: Boolean(run.signatures), wall, flags };
}

/** Protocol checks of one run against the series and the allowlist (README §2–§3, logging.md §1). */
export function runFlags(rs, slot, series, allowlist) {
  const flags = [...rs.flags];
  const info = [];
  const run = rs.run;
  if (!run) return { flags, info };
  const started = Boolean(run.startedAt) || ["delivered", "no-deliverable", "annulled", "infra-failure"].includes(rs.state);
  const limit = allowlist?.run?.wallMinutes ?? 60;
  if (rs.state === "delivered" && rs.wall != null && rs.wall > limit) flags.push(`${rs.wall} min: over the ${limit}-minute limit — a file after the limit loses the brief (README §3 p. 4); set outcome "no-deliverable"`);
  const replies = Array.isArray(run.replies) ? run.replies : [];
  const creative = replies.filter((r) => r?.code === "reply-continue" || r?.code === "reply-decide").length;
  const max = allowlist?.run?.maxCreativeReplies ?? 3;
  if (creative > max) flags.push(`${creative} replies reply-continue/reply-decide (at most ${max}, README §3 p. 3)`);
  for (const r of replies) if (!REPLY_CODES.includes(r?.code)) flags.push(`reply code "${r?.code ?? ""}" is not allowed (README §3 p. 3: ${REPLY_CODES.join(", ")})`);
  if (started) {
    const expected = [...(run.config?.mcpServersExpected ?? [])].sort();
    const seen = [...(run.config?.mcpServers ?? [])].sort();
    if (expected.length && !seen.length) flags.push("the /mcp output at the start is not logged (config.mcpServers, README §2.2)");
    else if (seen.length && !same(seen, expected)) flags.push(`/mcp showed ${seen.join(", ") || "nothing"}, expected ${expected.join(", ") || "nothing"}: the run must not have started (README §2.2)`);
    const dl = Object.entries(run.config?.downloaderOnPath ?? {}).filter(([, v]) => v && v !== "not found");
    if (dl.length) flags.push(`downloader on PATH: ${dl.map(([k, v]) => `${k} → ${v}`).join("; ")} (README §2.3)`);
    const commit = String(run.versions?.gargona?.commit ?? "").trim();
    if (slot.env !== "B" && !commit) flags.push("the Gargona build commit is not logged (versions.gargona.commit)");
    if (slot.env === "A" && commit && series.freeze?.build && !sameCommit(commit, series.freeze.build)) flags.push(`Gargona build ${commit} is not the build the series is frozen on (${series.freeze.build}): the brain changed under the series (README §6) — run the brief again on the frozen build`);
    if (rs.state !== "running" && Object.values(run.usage ?? {}).every((v) => v == null)) info.push("usage not logged (tokens, $-equivalent, turns)");
  }
  const fz = series.freeze ?? {};
  if (run.versions?.allowlist && fz.allowlist && run.versions.allowlist !== fz.allowlist) flags.push("bench/allowlist.json changed since the series was frozen (README §2.2: affected briefs are run again)");
  const wantGuides = slot.env === "A" ? fz.guides : slot.env === "C" ? fz.guidesV1 : null;
  if (wantGuides && run.versions?.guides && !same(run.versions.guides, wantGuides)) flags.push("the guides differ from the series freeze (gargona_guide hashes)");
  if (fz.rubric && run.versions?.rubric && !String(run.versions.rubric).endsWith(fz.rubric.slice(0, 19))) flags.push("rubric.md changed since the series was frozen");
  if (Array.isArray(run.deviations) && run.deviations.length) info.push(`deviations: ${run.deviations.join("; ")}`);
  if (rs.state === "delivered" && !rs.confirmed) info.push("outcome not set by the operator yet (run.json → outcome)");
  return { flags, info };
}

/**
 * The effective verdict of a slot from its attempts (README §2.3, §3 p. 4). `decision`: the owner's decision
 * on this slot (approval.json → decisions) after a second infrastructure failure — "lost" (the brief is lost
 * by this environment) or "repeat" / "repeat:N" (one or N more attempts).
 */
export function slotVerdict(states, decision = null) {
  if (!states.length) return { verdict: "unplanned", last: null };
  const last = states.at(-1);
  const annulled = states.filter((s) => s.state === "annulled").length;
  const infra = states.filter((s) => s.state === "infra-failure").length;
  if (last.state === "annulled") return { verdict: annulled >= 2 ? "lost" : "needs-repeat", last, why: annulled >= 2 ? "second download from a platform on this brief: lost by this environment (README §2.3)" : "annulled: one repeat from scratch (README §2.3)" };
  if (last.state === "infra-failure") {
    if (infra < 2) return { verdict: "needs-repeat", last, why: "infrastructure failure: one repeat from scratch (README §3 p. 4)" };
    const m = DECISION_RE.exec(String(decision ?? ""));
    if (m?.[1] === "lost") return { verdict: "lost", last, decision, why: `${infra} infrastructure failures: the owner decided the brief is lost by this environment (approval.json → decisions)` };
    const extra = m ? Number(m[2] ?? 1) : 0;
    if (infra < 2 + extra) return { verdict: "needs-repeat", last, decision, why: `${infra} infrastructure failures: the owner allowed ${extra} more attempt(s) (approval.json → decisions: "${decision}")` };
    return { verdict: "decide", last, decision, why: `${infra} infrastructure failures: the protocol allows one repeat — the owner decides in approval.json → decisions ("lost" or "repeat")${extra ? `; the ${extra} attempt(s) allowed are used` : ""}` };
  }
  return { verdict: last.state, last };
}

const FINAL = new Set(["delivered", "no-deliverable", "lost"]);

/**
 * The owner's decisions of a series (approval.json → decisions: { "<slot>": "lost" | "repeat" | "repeat:N" }).
 * Read only from a valid approval of that series: the owner writes it, agents never do. Unknown slots and
 * values are reported, not used.
 */
export function ownerDecisions(data, series, approvalFile = null) {
  const f = approvalFile ?? path.join(seriesDir(data, series.name), "approval.json");
  const a = readApproval(f, series);
  if (!a.ok) return { decisions: {}, problems: [] };
  const decisions = {};
  const problems = [];
  for (const [slot, d] of Object.entries(a.approval.decisions ?? {})) {
    if (!series.slots.some((s) => s.slot === slot)) problems.push(`approval.json → decisions: no slot ${slot} in series ${series.name}`);
    else if (!DECISION_RE.test(String(d))) problems.push(`approval.json → decisions.${slot}: "${d}" — "lost", "repeat" or "repeat:N"`);
    else decisions[slot] = String(d);
  }
  return { decisions, problems };
}

/**
 * Evaluate the slots of a series with the owner's decisions: carried slots with the decisions of the series
 * they came from. Returns (slot) => { states, verdict, last, why, decision }.
 */
function slotEvaluator(data, series, approvalFile = null) {
  const own = ownerDecisions(data, series, approvalFile).decisions;
  const others = new Map();
  const decisionOf = (s) => {
    if (!s.carried) return own[s.slot] ?? null;
    if (!others.has(s.carried.series)) {
      let d = {};
      try {
        d = ownerDecisions(data, loadSeries(data, s.carried.series)).decisions;
      } catch {
        /* the pilot's folder is gone: no decisions */
      }
      others.set(s.carried.series, d);
    }
    return others.get(s.carried.series)[s.carried.slot] ?? null;
  };
  return (s) => {
    const states = s.runs.map((r) => runState(data, r.runId));
    const d = decisionOf(s);
    // the decision stays on record once it was needed (two infrastructure failures), whatever came after it
    const used = d && states.filter((x) => x.state === "infra-failure").length >= 2;
    return { states, ...slotVerdict(states, d), decision: used ? d : null };
  };
}

/**
 * Why a final slot cannot enter pairs or Vendi (README §3 p. 4, §2): the operator has not confirmed its
 * outcome in run.json, or its run has protocol flags (over the limit, too many replies, an unknown reply code,
 * /mcp, a downloader, the build, the guides…). A lost slot (two annulments) is final as it is.
 */
export function slotBlockers(v, slot, series, allowlist) {
  if (!v.last || !["delivered", "no-deliverable"].includes(v.verdict)) return [];
  const out = [];
  if (!v.last.confirmed) out.push("outcome not set by the operator (run.json → outcome)");
  out.push(...runFlags(v.last, slot, series, allowlist).flags);
  return out;
}

// ---------------------------------------------------------------- init, check, plan

/**
 * Pilot runs count towards the 30 only if nothing changed between the pilot and the main series (README
 * §6): guides, brain, protocol, rubric, briefs, allowlist — and every pilot slot is final. The brain is the
 * Gargona build of environment A: every pilot run in A must have logged the commit the main series is frozen
 * on (freeze.build). `despite`: fields the operator accepts as changed (logged in the series).
 */
export function carryOverCheck(pilot, data, freeze, { despite = [], allowlist = loadAllowlist() } = {}) {
  for (const d of despite) if (!CARRY_FIELDS.includes(d)) throw new Error(`--carry-despite ${d}: one of ${CARRY_FIELDS.join(", ")}`);
  const reasons = [];
  const accepted = [];
  if (pilot.kind !== "pilot") reasons.push(`series "${pilot.name}" is a ${pilot.kind} series, not the pilot`);
  for (const f of FINGERPRINT_FIELDS) {
    if (same(pilot.freeze?.[f], freeze[f])) continue;
    if (despite.includes(f)) accepted.push(f);
    else reasons.push(`${f} changed since the pilot`);
  }
  const slots = {};
  const brain = { unlogged: [], other: [] };
  const evalSlot = slotEvaluator(data, pilot);
  for (const s of pilot.slots ?? []) {
    const v = evalSlot(s);
    if (!FINAL.has(v.verdict)) reasons.push(`pilot ${s.slot} (${s.brief} ${s.side}) is ${v.verdict}`);
    else {
      const blockers = slotBlockers(v, s, pilot, allowlist);
      if (blockers.length) reasons.push(`pilot ${s.slot} (${s.brief} ${s.side}): ${blockers.join("; ")}`);
    }
    const g = v.last?.run?.versions?.guides;
    if (s.env === "A" && g && !same(g, freeze.guides) && !despite.includes("guides")) reasons.push(`pilot ${s.slot} ran with other guides`);
    if (s.env === "A" && v.last?.run) {
      const c = String(v.last.run.versions?.gargona?.commit ?? "").trim();
      if (!c) brain.unlogged.push(s.slot);
      else if (!freeze.build || !sameCommit(c, freeze.build)) brain.other.push(`${s.slot} ${c}`);
    }
    (slots[s.brief] ??= {})[s.env] = s;
  }
  const why = [];
  if (!freeze.build) why.push("the main series has no Gargona build (series init --build <commit>), so the pilot's brain cannot be compared");
  else if (pilot.freeze?.build && !sameCommit(pilot.freeze.build, freeze.build)) why.push(`the pilot was frozen on ${pilot.freeze.build}, the main series on ${freeze.build}`);
  if (brain.unlogged.length) why.push(`pilot runs in A without a logged build commit: ${brain.unlogged.join(", ")}`);
  if (brain.other.length && freeze.build) why.push(`pilot runs in A on another build than ${freeze.build}: ${brain.other.join(", ")}`);
  if (why.length) {
    if (despite.includes("build")) accepted.push("build");
    else reasons.push(`the brain (Gargona build) changed since the pilot or cannot be checked (README §6): ${why.join("; ")}`);
  }
  return { ok: reasons.length === 0, reasons, accepted, slots };
}

/** A new series (not written). `pilot`: the loaded pilot series (main only); `withSeries`: the main series (asis). */
export function initSeries({ kind, name, data, briefsFile = BRIEFS_FILE, allowlist = loadAllowlist(), perDay = 6, repeats = MONITOR_REPEATS, pilot = null, withSeries = null, release = null, despite = [], build = null, now = new Date().toISOString(), root = repoRoot, synthetic = false }) {
  if (!KINDS[kind]) throw new Error(`unknown series kind ${kind} (${Object.keys(KINDS).join(", ")})`);
  seriesName(name);
  if (!Number.isInteger(perDay) || perDay < 1) throw new Error("--per-day: a positive whole number");
  if (kind === "monitor" && !release) throw new Error("a monitor series needs --release <tag> (the guides/critic release it measures, E3.4)");
  if (kind === "asis" && !withSeries) throw new Error("«как было» pairs C with A of the main series: --with <main series>");
  if (withSeries && withSeries.kind !== "main") throw new Error(`--with ${withSeries.name}: not a main series`);
  if (build != null && !/^[0-9a-f]{7,40}$/i.test(String(build).trim())) throw new Error(`--build ${build}: the git commit of the environment A build (7–40 hex digits)`);
  const briefs = loadBriefs(briefsFile);
  const { briefs: ids, slots } = planSlots(kind, briefs, { perDay, repeats });
  // the brain is environment A's: a series without A (as-is runs only C at its fixed commit) has no build to freeze
  const freeze = freezeFingerprint(allowlist, root, { build: slots.some((s) => s.env === "A") ? build : null });
  let carryOver = null;
  if (pilot) {
    if (kind !== "main") throw new Error("--pilot applies to the main series only");
    const c = carryOverCheck(pilot, data, freeze, { despite, allowlist });
    carryOver = { from: pilot.name, ok: c.ok, reasons: c.reasons, accepted: c.accepted, briefs: [] };
    if (c.ok) {
      for (const s of slots) {
        const p = c.slots[s.brief]?.[s.env];
        if (!p) continue;
        s.carried = { series: pilot.name, slot: p.slot };
        s.runs = p.runs.map((r) => ({ ...r }));
        if (!carryOver.briefs.includes(s.brief)) carryOver.briefs.push(s.brief);
      }
    }
  }
  return {
    schema: SERIES_SCHEMA,
    name,
    kind,
    // a dry run on made-up data (bench dry-run): its report is labelled «synthetic — not G4» and it takes only a
    // synthetic approval; a real series never carries this field
    ...(synthetic ? { synthetic: true } : {}),
    what: KINDS[kind].what,
    createdAt: now,
    release: release ?? null,
    sides: KINDS[kind].sides,
    pairWith: withSeries ? { series: withSeries.name } : null,
    briefs: ids,
    perDay,
    freeze,
    carryOver,
    sources: null,
    approval: null,
    slots,
  };
}

/**
 * The owner's approval: { schema, series, runs, approvedBy, approvedAt, note, decisions }. `decisions`: the
 * owner's word on slots after a second infrastructure failure ({ "s07": "lost" | "repeat" | "repeat:N" }).
 * Agents never write it.
 */
export function readApproval(file, series) {
  const problems = [];
  if (!file || !fs.existsSync(file)) return { ok: false, problems: [`no approval file (${file ?? "approval.json"}): the owner writes it — template: node bench/bench.mjs series approval-template --name ${series.name}`], approval: null, sha256: null };
  let a;
  try {
    a = readJson(file);
  } catch (e) {
    return { ok: false, problems: [`${file}: ${e.message}`], approval: null, sha256: null };
  }
  if (a.schema !== APPROVAL_SCHEMA) problems.push(`${file}: not a ${APPROVAL_SCHEMA} file`);
  if (a.series !== series.name) problems.push(`the approval is for series "${a.series}", not "${series.name}"`);
  if (!Number.isInteger(a.runs) || a.runs < 1) problems.push("runs: the number of runs the owner approved (a positive whole number)");
  if (!String(a.approvedBy ?? "").trim()) problems.push("approvedBy is empty: only the owner fills it");
  if (!Number.isFinite(Date.parse(a.approvedAt ?? ""))) problems.push("approvedAt: the date of the owner's yes (ISO date)");
  if (a.decisions != null && (typeof a.decisions !== "object" || Array.isArray(a.decisions))) problems.push('decisions: { "<slot>": "lost" | "repeat" | "repeat:N" }');
  // a dry run's approval never opens a real series, and a dry run never runs on the owner's approval
  if (Boolean(a.synthetic) !== Boolean(series.synthetic)) problems.push(series.synthetic ? "a synthetic (dry-run) series takes only a synthetic approval" : "this approval is synthetic (written by bench dry-run, not the owner): a real series needs the owner's approval.json");
  return { ok: problems.length === 0, problems, approval: a, sha256: sha256FileSync(file) };
}

export function approvalTemplate(series) {
  const fresh = series.slots.filter((s) => !s.carried).length;
  return {
    schema: APPROVAL_SCHEMA,
    series: series.name,
    runs: fresh,
    approvedBy: "",
    approvedAt: "",
    decisions: {},
    note: `Filled by the owner only: ${series.what}. Each run spends the owner's Claude subscription (README, first paragraph). ${fresh} runs planned; repeats (README §2.3, §3 p. 4) need headroom or a new approval. decisions: after a second infrastructure failure on a slot, "lost" or "repeat" ("repeat:2" — two more attempts), e.g. { "s07": "repeat" }.`,
  };
}

/** Attempts the series has created (carried pilot runs are not counted: the pilot's approval covered them). */
export function attemptsPlanned(series) {
  return series.slots.filter((s) => !s.carried).reduce((n, s) => n + s.runs.length, 0);
}

/** The environments a series runs in (for the profile checks). */
export function seriesEnvs(series) {
  return [...new Set(series.slots.map((s) => s.env))].sort();
}

/** Brief objects with their variants, for the source check. */
function briefVariants(series, briefs) {
  const seen = new Set();
  const out = [];
  for (const s of series.slots) {
    const key = `${s.brief}/${s.variant ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ brief: briefs.find((b) => b.id === s.brief), variant: s.variant });
  }
  return out;
}

/**
 * Readiness of a series before run folders are created: [{ id, ok, detail, blocking }]. The runs need a
 * data folder outside the repository and the home folder, a frozen allowlist with model, effort and
 * Claude Code version, verified profiles, no downloader on PATH, a complete source pack, the owner's
 * approval for the planned count and unchanged guides, rubric, briefs and protocol.
 */
export function checkReadiness({ series, data, sourcesRoot = null, approvalFile = null, toPlan = null, allowlist = loadAllowlist(), briefsFile = BRIEFS_FILE, pathEnv = process.env, safety = {}, root = repoRoot }) {
  const checks = [];
  const add = (id, ok, detail, blocking = true) => checks.push({ id, ok: Boolean(ok), detail, blocking });
  try {
    assertSafePath(data, "data folder", safety);
    const inRepo = inside(data, root);
    const home = safety.home ?? null;
    const hazards = contextHazards(data, { home: home ?? undefined, stopAt: safety.contextStop });
    add("data-folder", !inRepo && !hazards.length, inRepo ? `${data} is inside the repository` : hazards.length ? `context above the data folder: ${hazards.map((h) => `${h.kind} ${h.path}`).join("; ")}` : data);
  } catch (e) {
    add("data-folder", false, e.message);
  }
  if (/bench|gargona|claude|anthropic|rubric|blind/i.test(data)) add("data-folder-name", false, `${data}: the model sees this path; use a neutral name (e.g. C:\\runs)`, false);
  const run = allowlist.run ?? {};
  add("allowlist-frozen", allowlist.frozen === true, allowlist.frozen ? "frozen" : "bench/allowlist.json: fill template.skills/plugins with the owner and set frozen: true");
  const missing = ["model", "effort", "claudeCodeVersion"].filter((k) => !String(run[k] ?? "").trim());
  add("allowlist-run", !missing.length, missing.length ? `run.${missing.join(", run.")} empty in bench/allowlist.json (one model and effort for every environment, README §2)` : `${run.model}, effort ${run.effort}, Claude Code ${run.claudeCodeVersion}`);
  for (const env of seriesEnvs(series)) {
    try {
      const v = verifyProfile({ root: path.join(data, "claude"), env, allowlist, safety });
      add(`profile-${env}`, v.ok, v.ok ? "verified" : v.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`).join("; "));
    } catch (e) {
      add(`profile-${env}`, false, e.message);
    }
  }
  const dl = (allowlist.downloaders ?? []).map((d) => [d, findOnPath(d, pathEnv)]).filter(([, p]) => p);
  add("no-downloader", !dl.length, dl.length ? dl.map(([d, p]) => `${d} → ${p}`).join("; ") + " (README §2.3)" : "none on PATH");
  const briefs = loadBriefs(briefsFile);
  const src = checkSources({ packRoot: sourcesRoot, briefs: briefVariants(series, briefs), catalog: parseSourceTable(fs.readFileSync(briefsFile, "utf8")), safety });
  add("sources", src.ok, src.ok ? `${src.ids.length} sources for ${series.briefs.length} briefs${src.warnings.length ? `; warnings: ${src.warnings.join("; ")}` : ""}` : src.problems.join("; "));
  const appr = readApproval(approvalFile ?? path.join(seriesDir(data, series.name), "approval.json"), series);
  const planned = attemptsPlanned(series);
  const want = planned + (toPlan ?? series.slots.filter((s) => !s.carried && !s.runs.length).length);
  if (!appr.ok) add("approval", false, appr.problems.join("; "));
  else add("approval", appr.approval.runs >= want, appr.approval.runs >= want ? `${appr.approval.runs} runs approved by ${appr.approval.approvedBy} on ${appr.approval.approvedAt}; ${planned} planned, ${want - planned} to plan` : `${appr.approval.runs} runs approved, ${want} needed (${planned} planned + ${want - planned}): the owner raises the number`);
  const fz = freezeFingerprint(allowlist, root);
  const changed = ["allowlist", "rubric", "briefs", "protocol", "guides", "guidesV1"].filter((f) => !same(fz[f], series.freeze?.[f]));
  add("freeze", !changed.length, changed.length ? `changed since the series was created: ${changed.join(", ")} — start a new series (README §2.2, §6)` : "guides, rubric, briefs, protocol and allowlist as frozen");
  return { ok: checks.every((c) => c.ok || !c.blocking), checks, sources: src, approval: appr };
}

/**
 * Create run folders for slots of a series. `select`: { slots: [ids] } | { day: n } | {} (every slot
 * without a run); `repeat`: slot ids whose last attempt was annulled or failed (one repeat). Refuses
 * unless checkReadiness passes (dryRun: shows what would be created and the failed checks). Writes the
 * run ids into series.json after each run.
 */
export async function planSeries({ series, data, sourcesRoot, approvalFile = null, select = {}, repeat = [], dryRun = false, allowlist = loadAllowlist(), briefsFile = BRIEFS_FILE, pathEnv = process.env, safety = {}, root = repoRoot, now = () => new Date().toISOString() }) {
  const targets = [];
  const evalSlot = slotEvaluator(data, series, approvalFile);
  for (const id of repeat) {
    const s = series.slots.find((x) => x.slot === id);
    if (!s) throw new Error(`no slot ${id} in series ${series.name}`);
    if (s.carried) throw new Error(`${id} is carried over from ${s.carried.series}: repeat it there`);
    const v = evalSlot(s);
    if (v.verdict === "decide") throw new Error(`${id}: ${v.why}`);
    if (v.verdict !== "needs-repeat") throw new Error(`${id} is ${v.verdict}: only an annulled or failed last attempt is repeated (one repeat; more only by the owner's decision in approval.json)`);
    targets.push(s);
  }
  if (!repeat.length) {
    let pool = series.slots.filter((s) => !s.carried && !s.runs.length);
    if (select.slots?.length) {
      for (const id of select.slots) if (!series.slots.some((s) => s.slot === id)) throw new Error(`no slot ${id} in series ${series.name}`);
      pool = pool.filter((s) => select.slots.includes(s.slot));
    } else if (select.day != null) pool = pool.filter((s) => s.day === Number(select.day));
    targets.push(...pool);
  }
  const ready = checkReadiness({ series, data, sourcesRoot, approvalFile, toPlan: targets.length, allowlist, briefsFile, pathEnv, safety, root });
  const result = { ready, planned: [], dryRun, targets: targets.map((s) => s.slot) };
  if (!targets.length) return result;
  if (!ready.ok && !dryRun) return result;
  const briefs = loadBriefs(briefsFile);
  if (!dryRun) {
    // identical copies in every run (briefs.md §1): the pack is hashed once for the whole series, and
    // the sources of every later plan must still hash the same
    if (!series.sources) {
      const ids = [...new Set(Object.values(ready.sources.perBrief).flat())].sort();
      series.sources = { root: sourcesRoot, manifestSha256: sha256FileSync(path.join(sourcesRoot, "sources.json")), files: await hashSources(sourcesRoot, ids), hashedAt: now() };
    } else {
      const ids = [...new Set(targets.flatMap((s) => briefSourceIds(briefs.find((b) => b.id === s.brief), s.variant)))].sort();
      const nowHashes = await hashSources(sourcesRoot, ids);
      const changed = ids.filter((id) => series.sources.files[id] && !same(series.sources.files[id], nowHashes[id]));
      if (changed.length) throw new Error(`the source pack changed since the series was first planned (${changed.join(", ")}): every run of a series gets identical copies (briefs.md §1) — restore the files or start a new series`);
      for (const id of ids) series.sources.files[id] ??= nowHashes[id];
    }
    series.approval = { sha256: ready.approval.sha256, runs: ready.approval.approval.runs, approvedBy: ready.approval.approval.approvedBy, approvedAt: ready.approval.approval.approvedAt };
  }
  for (const s of targets) {
    const brief = briefs.find((b) => b.id === s.brief);
    const ids = briefSourceIds(brief, s.variant);
    const dirs = sourcesRoot ? ids.map((id) => path.join(sourcesRoot, ...id.split("/"))) : [];
    const attempt = s.runs.length + 1;
    const meta = {
      name: series.name,
      kind: series.kind,
      slot: s.slot,
      side: s.side,
      attempt,
      repeat: s.repeat,
      variant: s.variant,
      ...(s.env === "A" && series.freeze?.build ? { build: series.freeze.build } : {}),
      sources: { ids, sha256: Object.fromEntries(ids.flatMap((id) => Object.entries(series.sources?.files?.[id] ?? {}).map(([f, h]) => [`${id}/${f}`, h]))) },
    };
    if (dryRun) {
      result.planned.push({ slot: s.slot, brief: s.brief, env: s.env, side: s.side, attempt, runId: null, sources: ids });
      continue;
    }
    const r = planRun({ briefId: s.brief, env: s.env, root: data, sources: dirs, promptExtra: s.variant === "notes" ? NOTES_LINE : null, series: meta, profilesRoot: path.join(data, "claude"), allowlist, briefsFile, pathEnv, safety, now: now() });
    s.runs.push({ runId: r.runId, attempt, plannedAt: now() });
    saveSeries(data, series, { safety });
    result.planned.push({ slot: s.slot, brief: s.brief, env: s.env, side: s.side, attempt, runId: r.runId, runDir: r.runDir, warnings: r.warnings });
  }
  return result;
}

// ---------------------------------------------------------------- status, pairs, Vendi

/** Status of every slot, protocol flags, series-level consistency and the next steps. */
export function seriesStatus({ series, data, allowlist = loadAllowlist() }) {
  const rows = [];
  const counts = {};
  const startedOf = {};
  const versions = { commit: new Set(), claudeCode: new Set(), model: new Set(), effort: new Set() };
  const evalSlot = slotEvaluator(data, series);
  for (const s of series.slots) {
    const v = evalSlot(s);
    const last = v.last;
    const { flags, info } = last ? runFlags(last, s, series, allowlist) : { flags: [], info: [] };
    if (v.why) info.unshift(v.why);
    counts[v.verdict] = (counts[v.verdict] ?? 0) + 1;
    if (last?.run?.startedAt) (startedOf[s.brief] ??= {})[s.env] = last.run.startedAt;
    const r = last?.run;
    if (r && (r.startedAt || FINAL.has(v.verdict))) {
      if (s.env !== "B" && r.versions?.gargona?.commit) versions.commit.add(r.versions.gargona.commit);
      for (const k of ["claudeCode", "model", "effort"]) if (r.versions?.[k]) versions[k].add(r.versions[k]);
    }
    rows.push({ slot: s.slot, brief: s.brief, env: s.env, side: s.side, variant: s.variant, repeat: s.repeat, day: s.day, carried: s.carried ?? null, attempts: s.runs.length, runId: last?.runId ?? null, runDir: last?.dir ?? null, verdict: v.verdict, decision: v.decision ?? null, confirmed: last?.confirmed ?? false, measured: last?.measured ?? false, wall: last?.wall ?? null, flags, info });
  }
  const seriesFlags = [...ownerDecisions(data, series).problems];
  if (series.kind === "pilot" || series.kind === "main") {
    for (const [brief, by] of Object.entries(startedOf)) {
      if (!by.A || !by.B) continue;
      // one day in Tashkent: a run at 02:00 local is 21:00 UTC of the day before
      if (tashkentDay(by.A) !== tashkentDay(by.B)) seriesFlags.push(`${brief}: A and B ran on different days (README §3 p. 5)`);
      const aFirst = Date.parse(by.A) < Date.parse(by.B);
      if (aFirst !== (num(brief) % 2 === 1)) seriesFlags.push(`${brief}: ${num(brief) % 2 === 1 ? "odd brief — A first" : "even brief — B first"} (README §3 p. 5)`);
    }
  }
  for (const [k, set] of Object.entries(versions)) if (set.size > 1) seriesFlags.push(`${k === "commit" ? "Gargona build commit" : k} differs between runs: ${[...set].join(", ")} (one build, one Claude Code, one model and effort per series)`);
  if (series.carryOver && !series.carryOver.ok) seriesFlags.push(`pilot not carried over: ${series.carryOver.reasons.join("; ")}`);
  const next = nextSteps(series, rows);
  return { series: series.name, kind: series.kind, counts, total: rows.length, rows, seriesFlags, next };
}

function nextSteps(series, rows) {
  const out = [];
  const n = series.name;
  const unplanned = rows.filter((r) => r.verdict === "unplanned");
  if (unplanned.length) out.push(`plan day ${unplanned[0].day} (${unplanned.filter((r) => r.day === unplanned[0].day).map((r) => r.slot).join(", ")}): node bench/bench.mjs series plan --name ${n} --sources <pack> --day ${unplanned[0].day}`);
  for (const r of rows.filter((x) => x.verdict === "needs-repeat")) out.push(`repeat ${r.slot} (${r.brief} ${r.side}): node bench/bench.mjs series plan --name ${n} --sources <pack> --repeat ${r.slot}`);
  for (const r of rows.filter((x) => x.verdict === "decide")) out.push(`${r.slot} (${r.brief} ${r.side}): second infrastructure failure — the owner writes "decisions": { "${r.slot}": "lost" | "repeat" } into ${path.join("series", n, "approval.json")} (and raises "runs" for a repeat)`);
  const pending = rows.filter((x) => x.verdict === "pending");
  if (pending.length) out.push(`run (operator, after the owner's yes): ${pending.slice(0, 4).map((r) => `${r.slot} ${path.join(r.runDir ?? "", "launch.cmd")}`).join("; ")}${pending.length > 4 ? ` … ${pending.length - 4} more` : ""}`);
  for (const r of rows.filter((x) => x.verdict === "delivered" && !x.confirmed)) out.push(`${r.slot}: set "outcome" in ${path.join(r.runDir, "run.json")} (delivered, no-deliverable, annulled, infra-failure)`);
  for (const r of rows.filter((x) => x.verdict === "no-deliverable" && !x.confirmed)) out.push(`${r.slot}: set "outcome": "no-deliverable" in ${path.join(r.runDir, "run.json")} (or another outcome)`);
  for (const r of rows.filter((x) => x.verdict === "delivered" && !x.measured)) out.push(`measure ${r.slot}: node bench/bench.mjs measure --run ${r.runDir} [--annotations …] [--anim-map …|--no-motion]`);
  const flagged = rows.filter((r) => ["delivered", "no-deliverable"].includes(r.verdict) && r.flags.length);
  if (flagged.length) out.push(`fix or settle the flagged runs (they stay out of pairs and Vendi until then): ${flagged.map((r) => r.slot).join(", ")}`);
  const done = rows.every((r) => FINAL.has(r.verdict) && (r.verdict === "lost" || (r.confirmed && !r.flags.length && (r.verdict !== "delivered" || r.measured))));
  if (done && rows.length) {
    if (series.kind === "monitor") out.push(`all runs in: node bench/bench.mjs series vendi --name ${n} --baseline-series <main> --out <data>/series/${n}/vendi.json, then vendi-compare against the previous release (docs/bench/monitor.md)`);
    else out.push(`all runs in: series pairs --name ${n} → blind → rater-app → (ratings) → series vendi --name ${n} → score → series report --name ${n}`);
  }
  return out;
}

/**
 * Every slot of a series with its verdict and blockers, the paired series' slots included («как было» pairs
 * C with A of the main series): calls `fn(slot, evaluation, ownerSeries)`.
 */
function eachFinal(series, data, { withSeries = null, allowlist = loadAllowlist(), needPair = false } = {}, fn) {
  if (series.kind === "asis" && needPair && !withSeries) throw new Error(`«как было» needs the main series it is paired with (${series.pairWith?.series ?? "--with"})`);
  const visit = (owner, slots) => {
    const evalSlot = slotEvaluator(data, owner);
    for (const s of slots) {
      const v = evalSlot(s);
      fn(s, { ...v, blockers: FINAL.has(v.verdict) ? slotBlockers(v, s, owner, allowlist) : [] }, owner);
    }
  };
  visit(series, series.slots);
  if (series.kind === "asis" && withSeries) visit(withSeries, withSeries.slots.filter((s) => s.env === "A" && series.briefs.includes(s.brief)));
}

/**
 * pairs.json for the blinding (README §4) from the final attempts: a delivered result → its file(s); no
 * deliverable or lost → null (the brief is lost without rating). A slot that is not final, or a final one the
 * protocol excludes or the operator has not confirmed (slotBlockers), is an error, unless `partial` (then the
 * brief is left out and named in `notes`).
 */
export function seriesPairs({ series, data, withSeries = null, partial = false, allowlist = loadAllowlist() }) {
  if (series.kind === "monitor") throw new Error("the monitor is not rated in pairs: series vendi + vendi-compare (docs/bench/monitor.md)");
  const sides = series.sides;
  const fin = {};
  eachFinal(series, data, { withSeries, allowlist, needPair: true }, (s, v) => ((fin[s.brief] ??= {})[s.side] = { slot: s.slot, verdict: v.verdict, state: v.last, blockers: v.blockers }));
  const pairs = [];
  const notes = [];
  const incomplete = [];
  const blocked = [];
  for (const brief of series.briefs) {
    const by = fin[brief] ?? {};
    const runs = {};
    let skip = false;
    for (const side of sides) {
      const f = by[side];
      let msg = null;
      if (!f || !FINAL.has(f.verdict)) {
        msg = `${brief} ${side}: ${f ? f.verdict : "no slot"}`;
        if (!partial) incomplete.push(msg);
      } else if (f.blockers.length) {
        msg = `${brief} ${side} (${f.slot}): ${f.blockers.join("; ")}`;
        if (!partial) blocked.push(msg);
      }
      if (msg) {
        if (partial) notes.push(`left out — ${msg}`);
        skip = true;
        continue;
      }
      if (f.verdict === "delivered") runs[side] = f.state.deliverables.length === 1 ? f.state.deliverables[0].replaceAll("\\", "/") : f.state.deliverables.map((d) => d.replaceAll("\\", "/"));
      else {
        runs[side] = null;
        notes.push(`${brief} ${side}: ${f.verdict} — lost without rating`);
      }
    }
    if (!skip) pairs.push({ brief, runs });
  }
  const errors = [];
  if (incomplete.length) errors.push(`the series is not complete (pass --partial to blind what is in): ${incomplete.join("; ")}`);
  if (blocked.length) errors.push(`final runs the protocol excludes or the operator has not confirmed — fix run.json (outcome, a file after the limit is "no-deliverable", README §3 p. 4) or pass --partial to leave the brief out: ${blocked.join("; ")}`);
  if (errors.length) throw new Error(errors.join(". "));
  return { series: series.name, ...(series.synthetic ? { synthetic: true } : {}), envs: sides, pairs, notes };
}

/** The last attempt of every slot (for the report): [{ slot, brief, side, verdict, runId, run, wall, attempts, decision, blockers }]. */
export function seriesRuns({ series, data, withSeries = null, allowlist = loadAllowlist() }) {
  const out = [];
  eachFinal(series, data, { withSeries, allowlist }, (s, v) => {
    if (!v.last) return;
    out.push({ slot: s.slot, brief: s.brief, side: s.side, verdict: v.verdict, runId: v.last.runId, run: v.last.run, wall: v.last.wall, attempts: v.states.length, decision: v.decision ?? null, blockers: v.blockers });
  });
  return out;
}

/**
 * Vendi items of the final delivered attempts that the protocol admits: [{ id, env, brief, group, repeat,
 * signatures }]. `unmeasured`: delivered without signatures; `blocked`: delivered but unconfirmed or flagged.
 */
export function seriesItems({ series, data, withSeries = null, briefs = loadBriefs(BRIEFS_FILE), allowlist = loadAllowlist() }) {
  const group = (id) => briefs.find((b) => b.id === id)?.group ?? null;
  const items = [];
  const unmeasured = [];
  const blocked = [];
  eachFinal(series, data, { withSeries, allowlist }, (s, v) => {
    if (v.verdict !== "delivered") return;
    if (v.blockers.length) {
      blocked.push(`${s.slot} ${s.brief} ${s.side} (${v.last.runId}): ${v.blockers.join("; ")}`);
      return;
    }
    if (!v.last.run?.signatures) {
      unmeasured.push(`${s.slot} ${s.brief} ${s.side} (${v.last.runId})`);
      return;
    }
    items.push({ id: v.last.runId, env: s.side, brief: s.brief, group: group(s.brief), repeat: s.repeat, signatures: v.last.run.signatures });
  });
  return { items, unmeasured, blocked };
}

/** Vendi Scores of a subset with a fixed set of active features (the pool's). */
function scoresOf(list, active, q) {
  return Object.fromEntries([...SIGNATURES, "all"].map((s) => [s, list.length ? vendiScore(kernelMatrix(list, (a, b) => signatureKernel(s, a, b, active)), { q }) : null]));
}
const meanOf = (objs) => {
  const out = {};
  for (const s of [...SIGNATURES, "all"]) {
    const xs = objs.map((o) => o[s]).filter((x) => Number.isFinite(x));
    out[s] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  }
  return out;
};

/**
 * Vendi of the house-style monitor (E3.4, monitor.md): between briefs — one pool of 20 per repeat, then
 * the mean; within a brief — its repeats, then the mean over briefs. `baselineItems`: clean Claude Code
 * on the same briefs (from the main series), scored in the same pool so the feature set is shared.
 */
export function monitorVendi(items, { baselineItems = [], baselineEnv = "claude-code", env = "gargona-v2", q = 1 } = {}) {
  if (!items.length) throw new Error("no measured monitor runs");
  for (const it of [...items, ...baselineItems]) if (it.signatures?.spec && it.signatures.spec !== VENDI_SPEC) throw new Error(`item ${it.id}: signatures of spec ${it.signatures.spec}, expected ${VENDI_SPEC}`);
  const repeats = [...new Set(items.map((i) => i.repeat))].sort((a, b) => a - b);
  const allBriefs = [...new Set(items.map((i) => i.brief))].sort();
  // Vendi grows with n (the effective number of different videos), so every score here is taken over equal
  // samples (vendi.md §4): within — briefs measured in every repeat; between and the baseline — those of them
  // the baseline has too, so each repeat's pool and the baseline have the same briefs
  const complete = allBriefs.filter((b) => repeats.every((r) => items.some((i) => i.brief === b && i.repeat === r)));
  const common = baselineItems.length ? complete.filter((b) => baselineItems.some((i) => i.brief === b)) : complete;
  if (!common.length) throw new Error(`no brief measured in every repeat${baselineItems.length ? " and in the baseline" : ""}: the monitor needs equal samples (vendi.md §4)`);
  const scored = items.filter((i) => common.includes(i.brief));
  const base = baselineItems.filter((i) => common.includes(i.brief));
  const { active, excluded } = featureCoverage([...items.filter((i) => complete.includes(i.brief)), ...base]);
  const byRepeat = {};
  for (const r of repeats) byRepeat[r] = { n: common.length, scores: scoresOf(scored.filter((i) => i.repeat === r), active, q) };
  const between = meanOf(Object.values(byRepeat).map((x) => x.scores));
  const byBrief = {};
  for (const b of complete) {
    const list = items.filter((i) => i.brief === b);
    if (list.length >= 2) byBrief[b] = { n: list.length, scores: scoresOf(list, active, q) };
  }
  const within = meanOf(Object.values(byBrief).map((x) => x.scores));
  const groups = { [env]: { n: common.length, repeats: repeats.length, scores: between, note: "between briefs: mean over repeats of one pool per repeat (the same briefs in every pool)" } };
  if (base.length) groups[baselineEnv] = { n: base.length, scores: scoresOf(base, active, q), ids: base.map((i) => i.id) };
  const leftOut = allBriefs.filter((b) => !common.includes(b));
  const extraBase = baselineItems.filter((i) => !common.includes(i.brief)).map((i) => i.brief);
  return { spec: VENDI_SPEC, kind: "monitor", sample: "paired", bandwidth: BANDWIDTH, q, rule: COVERAGE_RULE, active, excluded, coverageParity: true, groups, briefs: common, leftOut: { briefs: leftOut, baseline: extraBase }, between: { byRepeat, mean: between }, within: { byBrief, mean: within, briefs: Object.keys(byBrief).length } };
}

/**
 * Vendi of a series: by environment (G4) and by environment × brief group; the monitor its own way. The score
 * for G4 is taken over the briefs every environment delivered (a paired sample, equal n: Vendi grows with n,
 * vendi.md §4); the score over everything delivered is kept as `reference`.
 */
export function seriesVendi({ series, data, withSeries = null, baselineSeries = null, partial = false, briefs = loadBriefs(BRIEFS_FILE), allowlist = loadAllowlist() }) {
  const { items, unmeasured, blocked } = seriesItems({ series, data, withSeries, briefs, allowlist });
  if (blocked.length && !partial) throw new Error(`delivered runs the protocol excludes or the operator has not confirmed (fix run.json, or --partial leaves them out): ${blocked.join("; ")}`);
  if (unmeasured.length && !partial) throw new Error(`not measured yet (node bench/bench.mjs measure --run …): ${unmeasured.join("; ")}`);
  if (series.kind === "monitor") {
    let baselineItems = [];
    if (baselineSeries) {
      const b = seriesItems({ series: baselineSeries, data, briefs, allowlist }).items.filter((i) => i.env === "claude-code" && series.briefs.includes(i.brief));
      baselineItems = b;
    }
    return { series: series.name, release: series.release, ...monitorVendi(items, { baselineItems }), unmeasured, blocked };
  }
  if (!items.length) throw new Error("no measured delivered runs in the series");
  const sides = series.sides;
  const paired = [...new Set(items.map((i) => i.brief))].filter((b) => sides.every((sd) => items.some((i) => i.brief === b && i.env === sd))).sort((a, b) => num(a) - num(b));
  if (!paired.length) throw new Error(`no brief was delivered and measured by every environment (${sides.join(", ")}): no paired sample for Vendi`);
  const pairedItems = items.filter((i) => paired.includes(i.brief));
  const byEnv = vendiReport(pairedItems, { by: "env" });
  const byGroup = vendiReport(pairedItems, { by: (it) => `${it.env} · ${it.group}` });
  const all = vendiReport(items, { by: "env" });
  const onlyOne = [...new Set(items.map((i) => i.brief))].filter((b) => !paired.includes(b)).sort((a, b) => num(a) - num(b));
  return {
    series: series.name,
    kind: series.kind,
    ...(series.synthetic ? { synthetic: true } : {}),
    sample: "paired",
    pairedBriefs: paired,
    ...byEnv,
    byGroup: byGroup.groups,
    reference: { sample: "all-delivered", note: "every delivered run, including briefs only one environment delivered: different n per environment — for reference, not for G4", briefsOnlyOneSide: onlyOne, active: all.active, excluded: all.excluded, coverageParity: all.coverageParity, groups: all.groups },
    unmeasured,
    blocked,
  };
}
