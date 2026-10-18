#!/usr/bin/env node
// Benchmark tools (E3.3, E1.6): profiles, run folders, measurements, Vendi Score, blinding, scoring.
// Nothing here starts Claude, Gargona or a browser. Nothing reads the owner's Claude or Gargona
// configuration, with one exception: `snapshot` hashes the files the operator names on its command line
// (README §3 p. 1 — the owner's files by design); it only reads them, never copies or changes them, and
// agents never run it on the owner's files. See bench/README.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBriefs } from "./lib/briefs.mjs";
import { parseCsv, readJson, sha256, writeJson } from "./lib/files.mjs";
import { measure } from "./lib/measure.mjs";
import { benchDir, loadAllowlist, prepareProfiles, repoRoot, verifyProfile } from "./lib/profiles.mjs";
import { planRun } from "./lib/runplan.mjs";
import { elementsFromAnimMap, signaturesOf, vendiReport, VENDI_SPEC } from "./lib/signatures.mjs";
import { compareReleases } from "./lib/vendi.mjs";
import { planBlinding, runBlinding } from "./lib/blind.mjs";
import { scoreMarkdown, scoreSeries } from "./lib/score.mjs";
import { compareSnapshots, snapshot } from "./lib/snapshot.mjs";
import { buildRaterApps } from "./lib/rater-app.mjs";
import { g4Report } from "./lib/report.mjs";
import { manifestTemplate, parseSourceTable, briefSourceIds } from "./lib/sources.mjs";
import { guardedFs } from "./lib/safety.mjs";
import { dryRun } from "./lib/dryrun.mjs";
import { approvalTemplate, checkReadiness, initSeries, KINDS, loadSeries, planSeries, saveSeries, seriesDir, seriesPairs, seriesRuns, seriesStatus, seriesVendi } from "./lib/series.mjs";
import { spawnSync } from "node:child_process";

const HELP = `node bench/bench.mjs <command> [options]

  The data folder (run folders, profiles) is GARGONA_BENCH_DATA or --data DIR: outside the repository and
  outside the home folder, with a neutral name (e.g. C:\\runs). Profiles: <data>/claude/A|B|C.

  profiles prepare [--data DIR | --root PROFILES] [--overlay DIR] [--dry-run]
      Build or update the CLAUDE_CONFIG_DIR of environments A, B, C from bench/profiles/base and the
      owner's overlay (default <profiles>/template/skills). Never reads ~/.claude, never goes through links.
  profiles verify --env A|B|C [--data DIR | --root PROFILES] [--json]
      Check a profile against bench/allowlist.json before a run (exit 1 when it fails).
  run plan --brief B01 --env A|B|C [--data DIR | --root DIR] [--profiles DIR] [--run-id ID] [--sources DIR] [--accept-context] [--dry-run]
      Create <data>/<run-id>/ (work/in, work/out, prompt, run.json, launch.cmd). Never starts anything.
  measure FILE [--out FILE] [--craft]
  measure --run <data>/<run-id> [--annotations FILE] [--anim-map FILE[@offset]]... [--motion FILE | --no-motion] [--craft]
      Measurements of final.mp4 (logging.md §2); with --run they go into run.json with the signatures.
  signatures --measures FILE [--annotations FILE] [--anim-map FILE[@offset]]... [--motion FILE | --no-motion]
  vendi (--items FILE | --runs DIR...) [--env NAME]... [--by env|brief|group] [--q 1] [--out FILE]
  vendi-compare --previous FILE --current FILE [--env gargona-v2] [--baseline-env claude-code|none] [--signature all] [--scope between|within] [--max-drop 0.15]
  blind --pairs FILE --raters R1,R2 --seed S --out DIR --key-dir DIR [--dry-run]
      Also writes rate-R*.html (the raters' offline app) next to videos/.
  rater-app --raters DIR [--dry-run]
      (Re)build rate-R*.html from a blinded raters' folder (videos/, sheets/); never touches the key or the sheets.
      The pages carry no series name: answers are kept under a neutral id (a hash of the sheets).
  score --key FILE --sheets DIR [--vendi FILE] [--owner R1] [--primary gargona-v2] [--baseline claude-code] [--out FILE] [--md FILE]
  snapshot --out FILE FILE...   |   snapshot --compare BEFORE AFTER
      Hashes only the files named here (the operator's series check; never run by agents on the owner's files).

  Series (README §3, §6, §7; E3.4) — <data>/series/<name>/series.json; run folders only with the owner's approval:
  series init --kind pilot|main|asis|variant-c|monitor --name NAME [--build COMMIT] [--pilot NAME] [--with NAME] [--release TAG] [--per-day 6] [--carry-despite FIELD,…] [--dry-run]
      --build: the commit of the environment A build (the brain; default git HEAD of this checkout)
  series sources-template --name NAME            the sources.json the owner fills (basis, consent) for this series
  series approval-template --name NAME           the approval.json the OWNER fills ("yes" with a number of runs)
  series check --name NAME --sources PACK [--approval FILE] [--json]     readiness (exit 1 when a blocking check fails)
  series plan --name NAME --sources PACK [--approval FILE] [--day N | --slots s01,s02 | --repeat s05] [--dry-run]
  series status --name NAME [--json]
  series pairs --name NAME [--out FILE] [--partial]          pairs.json for blind, from the final attempts
  series vendi --name NAME [--out FILE] [--partial] [--baseline-series NAME]
  series report --name NAME --score FILE [--vendi FILE] [--key FILE] [--md FILE]     the G4 report (README §8)
      --key: checked against keySha256 in blind-log-<series>.json next to it; key, score and Vendi must be of --name

  dry-run [--out FILE] [--keep] [--seed S]
      The whole chain on made-up data in a fresh temp folder (series init → check → plan → run logs → status →
      pairs → blinding → sheets → score → vendi → report): no Claude, no FFmpeg, no network, never the data folder.
      The report is labelled «SYNTHETIC — NOT G4»; --keep keeps the temp folder to look at (docs/bench/RUN.md, step 0).
`;

/** Flags that never take a value: "measure --craft out/final.mp4" keeps the file as a positional. */
const BOOLEAN_FLAGS = new Set(["dry-run", "craft", "json", "help", "accept-context", "no-motion", "partial", "keep"]);

export function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (BOOLEAN_FLAGS.has(k) || next == null || next.startsWith("--")) opt[k] = true;
      else {
        opt[k] = opt[k] === undefined ? next : [].concat(opt[k], next);
        i++;
      }
    } else pos.push(a);
  }
  return { pos, opt };
}

const out = (v) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
const str = (v, what) => {
  if (v == null || v === true) throw new Error(`${what} needs a value`);
  return String([].concat(v).at(-1));
};

/** The benchmark data folder: --data or GARGONA_BENCH_DATA (no default: it must be outside the repo). */
function dataDir(opt, env = process.env) {
  const d = opt.data != null ? str(opt.data, "--data") : env.GARGONA_BENCH_DATA;
  return d && d.trim() ? path.resolve(d.trim()) : null;
}
const NO_DATA = "set GARGONA_BENCH_DATA or pass --data DIR: the benchmark data folder, outside the repository and outside the home folder, with a neutral name (e.g. C:\\runs; bench/README.md)";
function profilesDir(opt, flag) {
  if (opt[flag] != null) return path.resolve(str(opt[flag], `--${flag}`));
  const d = dataDir(opt);
  if (!d) throw new Error(NO_DATA);
  return path.join(d, "claude");
}

/**
 * Motion elements from --anim-map (repeatable; "map.json@12.5" places a composition at 12.5 s of the
 * result), --motion (a list of elements written by the operator) and/or --no-motion (the result has no
 * motion code: measured, nothing to list). null when none is given (not measured).
 */
function motionInput(opt) {
  const maps = [].concat(opt["anim-map"] ?? []);
  const own = opt.motion ? readJson(str(opt.motion, "--motion")) : null;
  if (!maps.length && !own && !opt["no-motion"]) return null;
  if (opt["no-motion"] && (maps.length || own?.length)) throw new Error("--no-motion together with --anim-map or --motion");
  const elements = [];
  for (const m of maps) {
    const at = m.match(/^(.*)@(\d+(?:\.\d+)?)$/);
    const file = at ? at[1] : m;
    const offset = at ? Number(at[2]) : 0;
    for (const e of elementsFromAnimMap(readJson(file))) elements.push({ ...e, start: e.start + offset });
  }
  if (own) elements.push(...own);
  return elements;
}
const list = (v) => (v == null ? [] : [].concat(v));
const optJson = (f) => (f ? readJson(f) : null);

/**
 * Every run.json under the given folders (one level deep: <data>/<run-id>/run.json) whose outcome is
 * "delivered" (set by the operator): annulled, failed and unconfirmed runs never count. Replaced attempts of a
 * series are not visible here — a series is measured with `series vendi`. `skipped`: what was left out.
 */
export function collectRuns(dirs) {
  const runs = [];
  const skipped = [];
  const take = (f) => {
    const r = readJson(f);
    if (r.outcome === "delivered") runs.push(r);
    else skipped.push(`${r.runId ?? path.basename(path.dirname(f))}: outcome ${r.outcome ?? "not set"}`);
  };
  for (const d of dirs) {
    const direct = path.join(d, "run.json");
    if (fs.existsSync(direct)) take(direct);
    else for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && fs.existsSync(path.join(d, e.name, "run.json"))) take(path.join(d, e.name, "run.json"));
  }
  return { runs, skipped };
}

/** The commit of this checkout (the default build of environment A) and whether its work tree has changes. */
function gitHead(cwd = repoRoot) {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", windowsHide: true });
  if (r.status !== 0) return null;
  const st = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd, encoding: "utf8", windowsHide: true });
  return { commit: r.stdout.trim(), dirty: st.status === 0 && st.stdout.trim() !== "" };
}

/**
 * The key of a blinding, checked before it goes into a report: its SHA-256 must be the one the blinding log
 * next to it recorded before rating (blind-log-<series>.json, README §4), and it must be the key of that series.
 */
export function verifyKey(file, series) {
  const text = fs.readFileSync(file);
  const keySha256 = sha256(text);
  const key = JSON.parse(text.toString("utf8"));
  if (key.series !== series) throw new Error(`--key ${file} is the key of series "${key.series}", not "${series}"`);
  const log = path.join(path.dirname(path.resolve(file)), `blind-log-${key.series}.json`);
  if (!fs.existsSync(log)) throw new Error(`${log} is missing: the key is checked against the hash its blinding log recorded before rating (keep the key and its log together)`);
  const recorded = readJson(log).keySha256;
  if (recorded !== keySha256) throw new Error(`--key ${file} has SHA-256 ${keySha256}, the blinding log recorded ${recorded ?? "nothing"}: the key changed after blinding — the report is not built`);
  return keySha256;
}

const csvList = (v) => (v == null || v === true ? [] : [].concat(v).flatMap((x) => String(x).split(",")).map((s) => s.trim()).filter(Boolean));

/** Write a series output: under the data folder through guardedFs (never through a link), elsewhere plainly. */
function writeSeriesFile(data, file, value) {
  const f = path.resolve(file);
  if (f.toLowerCase().startsWith(path.resolve(data).toLowerCase() + path.sep)) guardedFs(data, { what: "series output" }).writeJson(f, value);
  else writeJson(f, value);
  return f;
}

function printStatus(st) {
  const counts = Object.entries(st.counts).map(([k, v]) => `${k} ${v}`).join(", ");
  out(`series ${st.series} (${st.kind}): ${st.total} slots — ${counts}`);
  for (const r of st.rows) {
    const what = [r.brief, r.side, r.repeat > 1 ? `r${r.repeat}` : null].filter(Boolean).join(" ");
    const extra = [r.runId, r.carried ? `carried from ${r.carried.series}` : null, r.decision ? `owner: ${r.decision}` : null, r.wall != null ? `${r.wall} min` : null, r.verdict === "delivered" ? (r.measured ? "measured" : "not measured") : null].filter(Boolean).join(", ");
    out(`${r.flags.length ? "!" : " "} ${r.slot} day ${r.day}  ${what.padEnd(22)} ${r.verdict.padEnd(14)} ${extra}`);
    for (const f of r.flags) out(`      FLAG ${f}`);
    for (const i of r.info) out(`      note ${i}`);
  }
  for (const f of st.seriesFlags) out(`! series: ${f}`);
  if (st.next.length) out("\nNext:\n" + st.next.map((n) => `  - ${n}`).join("\n"));
}

async function seriesCommand(sub, opt) {
  const data = dataDir(opt);
  if (!data) throw new Error(NO_DATA);
  const name = str(opt.name, "--name");
  const withOf = (s) => (s.pairWith?.series ? loadSeries(data, s.pairWith.series) : null);
  if (sub === "init") {
    if (fs.existsSync(path.join(seriesDir(data, name), "series.json"))) throw new Error(`series "${name}" already exists in ${data}: a series is never re-initialised (its runs would lose their slots); use a new name`);
    const kind = str(opt.kind, "--kind");
    let build = opt.build != null ? str(opt.build, "--build") : null;
    if (build == null && kind !== "asis") {
      const head = gitHead();
      if (!head) throw new Error("--build <commit>: the commit of the environment A build (git rev-parse HEAD failed here)");
      build = head.commit;
      out(`build: ${build} (git HEAD of ${repoRoot}; pass --build when environment A runs a build from another checkout)${head.dirty ? " — WARNING: this work tree has uncommitted changes, the commit does not describe them" : ""}`);
    }
    const s = initSeries({
      kind,
      name,
      data,
      perDay: opt["per-day"] != null ? Number(str(opt["per-day"], "--per-day")) : 6,
      pilot: opt.pilot != null ? loadSeries(data, str(opt.pilot, "--pilot")) : null,
      withSeries: opt.with != null ? loadSeries(data, str(opt.with, "--with")) : null,
      release: opt.release != null ? str(opt.release, "--release") : null,
      despite: csvList(opt["carry-despite"]),
      build,
    });
    if (!opt["dry-run"]) saveSeries(data, s);
    out(`${opt["dry-run"] ? "[dry run] " : ""}series ${name}: ${KINDS[kind].what}; ${s.slots.length} slots over ${Math.max(...s.slots.map((x) => x.day))} days (${s.perDay} runs a day at most)`);
    if (s.carryOver) out(s.carryOver.ok ? `pilot ${s.carryOver.from} carried over: ${s.carryOver.briefs.join(", ")}${s.carryOver.accepted.length ? ` (accepted despite changes: ${s.carryOver.accepted.join(", ")})` : ""}` : `pilot ${s.carryOver.from} NOT carried over (all briefs are run): ${s.carryOver.reasons.join("; ")}`);
    out(`Next: the owner fills ${path.join(seriesDir(data, name), "approval.json")} (series approval-template --name ${name}); the source pack needs sources.json (series sources-template --name ${name}); then series check.`);
    return 0;
  }
  const series = loadSeries(data, name);
  if (sub === "sources-template") {
    const briefs = loadBriefs(path.join(repoRoot, "docs", "bench", "briefs.md"));
    const ids = [...new Set(series.slots.flatMap((s) => briefSourceIds(briefs.find((b) => b.id === s.brief), s.variant)))].sort();
    const t = manifestTemplate(ids, parseSourceTable(fs.readFileSync(path.join(repoRoot, "docs", "bench", "briefs.md"), "utf8")));
    if (opt.out) {
      const f = path.resolve(str(opt.out, "--out"));
      if (fs.existsSync(f)) throw new Error(`${f} exists: the template never overwrites the owner's manifest`);
      writeJson(f, t);
      out(`wrote ${f}`);
    } else out(t);
    const notes = ids.filter((i) => i.startsWith("notes/"));
    if (notes.length) out(`also: ${notes.map((n) => `${n}/reference.md`).join(", ")} (briefs.md §4)`);
    return 0;
  }
  if (sub === "approval-template") {
    out(approvalTemplate(series));
    out(`The owner saves this as ${path.join(seriesDir(data, name), "approval.json")} with approvedBy and approvedAt filled. Agents never write it.`);
    return 0;
  }
  const sourcesRoot = opt.sources != null ? path.resolve(str(opt.sources, "--sources")) : null;
  const approvalFile = opt.approval != null ? path.resolve(str(opt.approval, "--approval")) : null;
  if (sub === "check") {
    const r = checkReadiness({ series, data, sourcesRoot, approvalFile });
    if (opt.json) out(r.checks);
    else for (const c of r.checks) out(`${c.ok ? "ok  " : c.blocking ? "FAIL" : "warn"} ${c.id}: ${c.detail}`);
    out(r.ok ? "ready: run folders can be created (series plan)" : "not ready: fix the FAIL lines (nothing is created until then)");
    return r.ok ? 0 : 1;
  }
  if (sub === "plan") {
    const r = await planSeries({ series, data, sourcesRoot, approvalFile, select: { slots: csvList(opt.slots), day: opt.day != null ? Number(str(opt.day, "--day")) : null }, repeat: csvList(opt.repeat), dryRun: Boolean(opt["dry-run"]) });
    for (const c of r.ready.checks.filter((x) => !x.ok)) out(`${c.blocking ? "FAIL" : "warn"} ${c.id}: ${c.detail}`);
    if (!r.targets.length) {
      out("nothing to plan: every selected slot has a run (series status)");
      return 0;
    }
    if (!r.ready.ok && !opt["dry-run"]) {
      out(`not planned: ${r.targets.length} slot(s) wait for the checks above`);
      return 1;
    }
    for (const p of r.planned) out(`${opt["dry-run"] ? "[dry run] would plan" : "planned"} ${p.slot} ${p.brief} ${p.side}${p.attempt > 1 ? ` (attempt ${p.attempt})` : ""}${p.runDir ? ` → ${p.runDir}` : ""} · sources ${p.sources?.join(", ") ?? ""}`);
    for (const p of r.planned) for (const w of p.warnings ?? []) out(`warning ${p.slot}: ${w}`);
    if (!opt["dry-run"]) out("Nothing was started. The operator starts each run from its launch.cmd, then fills run.json (README §3, logging.md §1) and sets outcome.");
    return 0;
  }
  if (sub === "status") {
    const st = seriesStatus({ series, data });
    if (opt.json) out(st);
    else printStatus(st);
    return 0;
  }
  if (sub === "pairs") {
    const doc = seriesPairs({ series, data, withSeries: withOf(series), partial: Boolean(opt.partial) });
    const f = writeSeriesFile(data, opt.out ? str(opt.out, "--out") : path.join(seriesDir(data, name), "pairs.json"), doc);
    out(`${doc.pairs.length} pairs → ${f}`);
    for (const n of doc.notes) out(`note: ${n}`);
    out(`Next: node bench/bench.mjs blind --pairs ${f} --raters R1,R2,… --seed <seed> --out <raters folder> --key-dir <key folder>`);
    return 0;
  }
  if (sub === "vendi") {
    const r = seriesVendi({ series, data, withSeries: withOf(series), baselineSeries: opt["baseline-series"] != null ? loadSeries(data, str(opt["baseline-series"], "--baseline-series")) : null, partial: Boolean(opt.partial) });
    const f = writeSeriesFile(data, opt.out ? str(opt.out, "--out") : path.join(seriesDir(data, name), "vendi.json"), r);
    const g = Object.entries(r.groups).map(([k, v]) => `${k} ${Number.isFinite(v.scores?.all) ? v.scores.all.toFixed(3) : "—"} (n ${v.n})`).join("; ");
    out(`Vendi Score (all): ${g}${r.within ? `; within a brief (mean over ${r.within.briefs}): ${Number.isFinite(r.within.mean.all) ? r.within.mean.all.toFixed(3) : "—"}` : ""} → ${f}`);
    for (const u of r.unmeasured ?? []) out(`left out (not measured): ${u}`);
    return 0;
  }
  if (sub === "report") {
    const score = readJson(str(opt.score, "--score"));
    const vendi = opt.vendi != null ? readJson(str(opt.vendi, "--vendi")) : null;
    // files of different series must not mix: the score, Vendi and key all name the series of the report
    if (score.series != null && score.series !== name) throw new Error(`--score is of series "${score.series}", not "${name}"`);
    if (vendi?.series != null && vendi.series !== name) throw new Error(`--vendi is of series "${vendi.series}", not "${name}"`);
    // a dry run's numbers never go into a real series' report (bench dry-run marks them synthetic)
    if ((score.synthetic || vendi?.synthetic) && !series.synthetic) throw new Error("--score or --vendi come from a dry run (synthetic: true): they never go into the report of a real series");
    let keySha256 = null;
    if (opt.key != null) keySha256 = verifyKey(str(opt.key, "--key"), name);
    const withSeries = withOf(series);
    const md = g4Report({ series, status: seriesStatus({ series, data }), score, vendi, runs: seriesRuns({ series, data, withSeries }), keySha256 });
    if (opt.md) {
      fs.writeFileSync(str(opt.md, "--md"), md);
      out(`wrote ${opt.md}`);
    } else out(md);
    return 0;
  }
  throw new Error(`unknown series command: ${sub ?? ""}\n\n${HELP}`);
}

async function main(argv) {
  const { pos, opt } = parseArgs(argv);
  const [cmd, sub] = pos;
  if (!cmd || cmd === "help" || opt.help) return out(HELP);

  if (cmd === "profiles" && sub === "prepare") {
    const r = prepareProfiles({ root: profilesDir(opt, "root"), overlay: opt.overlay ? path.resolve(str(opt.overlay, "--overlay")) : null, dryRun: Boolean(opt["dry-run"]) });
    out((opt["dry-run"] ? "[dry run] " : "") + r.actions.join("\n"));
    out("Next: in each profile run `claude` with that CLAUDE_CONFIG_DIR and /login (the owner); install the allowlisted plugins with /plugin in A and B; then `profiles verify`.");
    return 0;
  }
  if (cmd === "profiles" && sub === "verify") {
    if (!opt.env) throw new Error("--env A|B|C is required");
    const r = verifyProfile({ root: profilesDir(opt, "root"), env: str(opt.env, "--env") });
    if (opt.json) out(r);
    else for (const c of r.checks) out(`${c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.detail}`);
    return r.ok ? 0 : 1;
  }
  if (cmd === "run" && sub === "plan") {
    const root = opt.root != null ? path.resolve(str(opt.root, "--root")) : dataDir(opt);
    if (!root) throw new Error(NO_DATA);
    const profilesRoot = opt.profiles != null ? path.resolve(str(opt.profiles, "--profiles")) : path.join(dataDir(opt) ?? root, "claude");
    const r = planRun({ briefId: str(opt.brief, "--brief"), env: str(opt.env, "--env"), runId: opt["run-id"] != null ? str(opt["run-id"], "--run-id") : null, sources: opt.sources ? path.resolve(str(opt.sources, "--sources")) : null, root, profilesRoot, acceptContext: Boolean(opt["accept-context"]), dryRun: Boolean(opt["dry-run"]) });
    out(`${opt["dry-run"] ? "[dry run] would create" : "created"} ${r.runDir}: ${r.files.join(", ")}; the model works in ${r.workDir}`);
    out(`prompt (${r.record.prompt.sha256}):\n${r.record.prompt.text}`);
    for (const w of r.warnings) out(`warning: ${w}`);
    return 0;
  }
  if (cmd === "measure") {
    if (opt.run) {
      const runDir = path.resolve(str(opt.run, "--run"));
      const runFile = path.join(runDir, "run.json");
      const run = readJson(runFile);
      const deliverables = list(run.deliverable?.path ?? "work/out/final.mp4");
      const measures = [];
      for (const d of deliverables) measures.push(await measure(path.join(runDir, d), { craft: Boolean(opt.craft) }));
      run.measures = measures.length === 1 ? measures[0] : measures;
      // B05 (three clips): the signatures are taken from the FIRST clip only (vendi.md §4); every clip's
      // measures are kept in run.json, and the blinded join is measured separately when needed
      const first = measures[0];
      run.signatures = signaturesOf({ measures: first, motionElements: motionInput(opt), annotations: optJson(opt.annotations) ?? {} });
      run.deliverable = { ...run.deliverable, sha256: measures.length === 1 ? first.sha256 : measures.map((m) => m.sha256) };
      writeJson(runFile, run);
      out(`measured ${deliverables.join(", ")} → ${runFile}`);
      return 0;
    }
    if (!pos[1]) throw new Error("measure FILE or measure --run DIR");
    const m = await measure(pos[1], { craft: Boolean(opt.craft) });
    if (opt.out) writeJson(str(opt.out, "--out"), m);
    else out(m);
    return 0;
  }
  if (cmd === "signatures") {
    out(signaturesOf({ measures: optJson(opt.measures) ?? {}, motionElements: motionInput(opt), annotations: optJson(opt.annotations) ?? {} }));
    return 0;
  }
  if (cmd === "vendi") {
    let items;
    if (opt.items) items = readJson(str(opt.items, "--items"));
    else {
      const briefs = loadBriefs(path.join(repoRoot, "docs", "bench", "briefs.md"));
      const { runs, skipped } = collectRuns(list(opt.runs));
      if (skipped.length) console.error(`note: left out (outcome not "delivered"): ${skipped.join("; ")}`);
      console.error("note: --runs sees run folders, not series: a replaced attempt of a slot is counted like any other run — for a series use node bench/bench.mjs series vendi --name <series>");
      items = runs.filter((r) => r.signatures).map((r) => ({ id: r.runId, env: r.env, brief: r.briefId, group: briefs.find((b) => b.id === r.briefId)?.group ?? null, signatures: r.signatures }));
    }
    const envs = list(opt.env);
    if (envs.length) items = items.filter((it) => envs.includes(it.env));
    if (!items.length) throw new Error("no items with signatures (measure the runs first, or check --env)");
    const q = opt.q === "inf" ? Infinity : opt.q != null ? Number(opt.q) : 1;
    const r = vendiReport(items, { by: opt.by ?? "env", q });
    if (opt.out) writeJson(str(opt.out, "--out"), r);
    else out(r);
    for (const [s, fs_] of Object.entries(r.excluded)) console.error(`note: ${s} features left out (measured for only part of the pool): ${Object.entries(fs_).map(([f, c]) => `${f} ${c.measured}/${c.of}`).join(", ")}`);
    return 0;
  }
  if (cmd === "vendi-compare") {
    const prev = readJson(str(opt.previous, "--previous"));
    const cur = readJson(str(opt.current, "--current"));
    if (prev.spec !== VENDI_SPEC || cur.spec !== VENDI_SPEC) throw new Error(`both reports must be ${VENDI_SPEC}`);
    if (JSON.stringify(prev.active) !== JSON.stringify(cur.active)) throw new Error(`the reports use different feature sets (previous ${JSON.stringify(prev.active)}, current ${JSON.stringify(cur.active)}): scores are not comparable; recompute both on equally measured runs`);
    const env = opt.env != null ? str(opt.env, "--env") : "gargona-v2";
    const sig = opt.signature != null ? str(opt.signature, "--signature") : "all";
    const scope = opt.scope != null ? str(opt.scope, "--scope") : "between";
    if (!["between", "within"].includes(scope)) throw new Error("--scope between|within");
    // within a brief (repeats of one brief, E3.4): only monitor reports have it; no Claude Code baseline there
    const baseEnv = scope === "within" ? "none" : opt["baseline-env"] != null ? str(opt["baseline-env"], "--baseline-env") : "claude-code";
    const score = (rep, g, which) => {
      const v = scope === "within" ? rep.within?.mean?.[sig] : rep.groups?.[g]?.scores?.[sig];
      if (!Number.isFinite(v)) throw new Error(scope === "within" ? `the ${which} report has no within-brief "${sig}" score (monitor reports only: node bench/bench.mjs series vendi --name <monitor series>)` : `the ${which} report has no "${sig}" score for ${g} (groups: ${Object.keys(rep.groups ?? {}).join(", ") || "none"})`);
      return v;
    };
    const nOf = (rep) => rep.groups?.[env]?.n;
    if (scope === "between" && Number.isFinite(nOf(prev)) && Number.isFinite(nOf(cur)) && nOf(prev) !== nOf(cur)) console.error(`warning: ${env} pools of different size (previous n ${nOf(prev)}, current n ${nOf(cur)}): Vendi grows with n — compare releases on the same briefs (vendi.md §4)`);
    const r = compareReleases({
      previous: score(prev, env, "previous"),
      current: score(cur, env, "current"),
      baseline: baseEnv === "none" ? null : score(cur, baseEnv, "current"),
      maxDrop: opt["max-drop"] != null ? Number(str(opt["max-drop"], "--max-drop")) : 0.15,
    });
    out({ scope, ...r });
    return r.pass ? 0 : 1;
  }
  if (cmd === "blind") {
    const briefs = loadBriefs(path.join(repoRoot, "docs", "bench", "briefs.md"));
    const plan = planBlinding({ pairsDoc: readJson(str(opt.pairs, "--pairs")), raters: String(opt.raters ?? "").split(",").map((s) => s.trim()).filter(Boolean), seed: String(opt.seed ?? Date.now()), briefs });
    const r = await runBlinding(plan, { outDir: path.resolve(str(opt.out, "--out")), keyDir: path.resolve(str(opt["key-dir"], "--key-dir")), briefs, rubricText: fs.readFileSync(path.join(repoRoot, "docs", "bench", "rubric.md"), "utf8"), dryRun: Boolean(opt["dry-run"]) });
    if (opt["dry-run"]) out(r.commands.map((c) => c.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")).join("\n"));
    else {
      out(`blinded ${plan.pairs.length} pairs (${Object.keys(plan.auto).length} not shown: missing result); key ${r.keyFile}, ${r.keySha256} — write this hash into the series log before rating`);
      if (plan.pairs.length) {
        const apps = buildRaterApps({ outDir: path.resolve(str(opt.out, "--out")), rubricText: fs.readFileSync(path.join(repoRoot, "docs", "bench", "rubric.md"), "utf8") });
        out(`raters' pages: ${apps.map((a) => path.basename(a.file)).join(", ")} — give each rater videos/ and their own page`);
      }
    }
    return 0;
  }
  if (cmd === "rater-app") {
    if (opt.series != null) console.error("note: --series is no longer used — the pages carry a neutral id (a hash of the sheets), never the series name");
    const apps = buildRaterApps({ outDir: path.resolve(str(opt.raters, "--raters")), rubricText: fs.readFileSync(path.join(repoRoot, "docs", "bench", "rubric.md"), "utf8"), dryRun: Boolean(opt["dry-run"]) });
    for (const a of apps) out(`${opt["dry-run"] ? "[dry run] " : ""}${a.file}: ${a.rater}, ${a.pairs} pairs (page id ${a.id})`);
    return 0;
  }
  if (cmd === "series") return seriesCommand(sub, opt);
  if (cmd === "dry-run") {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const outFile = opt.out != null ? str(opt.out, "--out") : path.join(os.tmpdir(), `gargona-g4-synthetic-${stamp}.md`);
    const r = await dryRun({ out: outFile, keep: Boolean(opt.keep), seed: opt.seed != null ? str(opt.seed, "--seed") : "dry-run" });
    const s = r.summary;
    out(`${s.label}: dry run of series ${s.series} on made-up data — ${s.briefs} briefs, ${s.runs} runs (repeat: ${s.repeats.join(", ") || "none"}), ${s.pairsShown} pairs shown + ${s.pairsAuto} automatic, ${s.transcodeCommands} transcoding commands listed, raters ${s.raters.join(", ")}`);
    out(`score W/L/T ${s.score.W}/${s.score.L}/${s.score.T} of ${s.score.n}; Vendi ${Object.entries(s.vendi).map(([k, v]) => `${k} ${Number.isFinite(v.all) ? v.all.toFixed(3) : "—"} (n ${v.n})`).join(", ")} — made-up numbers, not G4`);
    out(`report → ${r.reportFile}${r.dir ? `
temp folder kept → ${r.dir}` : ""}`);
    return 0;
  }
  if (cmd === "score") {
    const key = readJson(str(opt.key, "--key"));
    const sheetsDir = path.resolve(str(opt.sheets, "--sheets"));
    const rows = fs.readdirSync(sheetsDir).filter((f) => f.toLowerCase().endsWith(".csv")).sort().flatMap((f) => parseCsv(fs.readFileSync(path.join(sheetsDir, f), "utf8")));
    const groups = Object.fromEntries(loadBriefs(path.join(repoRoot, "docs", "bench", "briefs.md")).map((b) => [b.id, b.group]));
    const s = scoreSeries({ key, rows, primary: opt.primary ?? "gargona-v2", baseline: opt.baseline ?? "claude-code", owner: opt.owner ?? null, vendi: optJson(opt.vendi), groups });
    if (opt.out) writeJson(str(opt.out, "--out"), s);
    if (opt.md) fs.writeFileSync(str(opt.md, "--md"), scoreMarkdown(s));
    if (!opt.out && !opt.md) out(scoreMarkdown(s));
    return s.errors.length ? 1 : 0;
  }
  if (cmd === "snapshot") {
    if (opt.compare) {
      const [a, b] = [str(opt.compare, "--compare"), pos[1]];
      const r = compareSnapshots(readJson(a), readJson(b));
      out(r);
      return r.same ? 0 : 1;
    }
    if (!opt.out || pos.length < 2) throw new Error("snapshot --out FILE FILE... (name every file explicitly)");
    writeJson(str(opt.out, "--out"), snapshot(pos.slice(1)));
    out(`hashed ${pos.length - 1} files → ${opt.out}`);
    return 0;
  }
  throw new Error(`unknown command: ${[cmd, sub].filter(Boolean).join(" ")}\n\n${HELP}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code ?? 0),
    (e) => {
      console.error(`bench: ${e.message}`);
      process.exit(2);
    },
  );
}

export { main, loadAllowlist, benchDir };
