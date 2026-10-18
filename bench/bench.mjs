#!/usr/bin/env node
// Benchmark tools (E3.3, E1.6): profiles, run folders, measurements, Vendi Score, blinding, scoring.
// Nothing here starts Claude, Gargona or a browser. Nothing reads the owner's Claude or Gargona
// configuration, with one exception: `snapshot` hashes the files the operator names on its command line
// (README §3 p. 1 — the owner's files by design); it only reads them, never copies or changes them, and
// agents never run it on the owner's files. See bench/README.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBriefs } from "./lib/briefs.mjs";
import { parseCsv, readJson, writeJson } from "./lib/files.mjs";
import { measure } from "./lib/measure.mjs";
import { benchDir, loadAllowlist, prepareProfiles, repoRoot, verifyProfile } from "./lib/profiles.mjs";
import { planRun } from "./lib/runplan.mjs";
import { elementsFromAnimMap, signaturesOf, vendiReport, VENDI_SPEC } from "./lib/signatures.mjs";
import { compareReleases } from "./lib/vendi.mjs";
import { planBlinding, runBlinding } from "./lib/blind.mjs";
import { scoreMarkdown, scoreSeries } from "./lib/score.mjs";
import { compareSnapshots, snapshot } from "./lib/snapshot.mjs";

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
  vendi-compare --previous FILE --current FILE [--env gargona-v2] [--baseline-env claude-code|none] [--signature all] [--max-drop 0.15]
  blind --pairs FILE --raters R1,R2 --seed S --out DIR --key-dir DIR [--dry-run]
  score --key FILE --sheets DIR [--vendi FILE] [--owner R1] [--primary gargona-v2] [--baseline claude-code] [--out FILE] [--md FILE]
  snapshot --out FILE FILE...   |   snapshot --compare BEFORE AFTER
      Hashes only the files named here (the operator's series check; never run by agents on the owner's files).
`;

/** Flags that never take a value: "measure --craft out/final.mp4" keeps the file as a positional. */
const BOOLEAN_FLAGS = new Set(["dry-run", "craft", "json", "help", "accept-context", "no-motion"]);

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

/** Every run.json under the given folders (one level deep: <data>/<run-id>/run.json). */
function collectRuns(dirs) {
  const runs = [];
  for (const d of dirs) {
    const direct = path.join(d, "run.json");
    if (fs.existsSync(direct)) runs.push(readJson(direct));
    else for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && fs.existsSync(path.join(d, e.name, "run.json"))) runs.push(readJson(path.join(d, e.name, "run.json")));
  }
  return runs;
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
      items = collectRuns(list(opt.runs)).filter((r) => r.signatures).map((r) => ({ id: r.runId, env: r.env, brief: r.briefId, group: briefs.find((b) => b.id === r.briefId)?.group ?? null, signatures: r.signatures }));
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
    const baseEnv = opt["baseline-env"] != null ? str(opt["baseline-env"], "--baseline-env") : "claude-code";
    const score = (rep, g, which) => {
      const v = rep.groups?.[g]?.scores?.[sig];
      if (!Number.isFinite(v)) throw new Error(`the ${which} report has no "${sig}" score for ${g} (groups: ${Object.keys(rep.groups ?? {}).join(", ") || "none"})`);
      return v;
    };
    const r = compareReleases({
      previous: score(prev, env, "previous"),
      current: score(cur, env, "current"),
      baseline: baseEnv === "none" ? null : score(cur, baseEnv, "current"),
      maxDrop: opt["max-drop"] != null ? Number(str(opt["max-drop"], "--max-drop")) : 0.15,
    });
    out(r);
    return r.pass ? 0 : 1;
  }
  if (cmd === "blind") {
    const briefs = loadBriefs(path.join(repoRoot, "docs", "bench", "briefs.md"));
    const plan = planBlinding({ pairsDoc: readJson(str(opt.pairs, "--pairs")), raters: String(opt.raters ?? "").split(",").map((s) => s.trim()).filter(Boolean), seed: String(opt.seed ?? Date.now()), briefs });
    const r = await runBlinding(plan, { outDir: path.resolve(str(opt.out, "--out")), keyDir: path.resolve(str(opt["key-dir"], "--key-dir")), briefs, rubricText: fs.readFileSync(path.join(repoRoot, "docs", "bench", "rubric.md"), "utf8"), dryRun: Boolean(opt["dry-run"]) });
    if (opt["dry-run"]) out(r.commands.map((c) => c.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")).join("\n"));
    else out(`blinded ${plan.pairs.length} pairs (${Object.keys(plan.auto).length} not shown: missing result); key ${r.keyFile}, ${r.keySha256} — write this hash into the series log before rating`);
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
