// The benchmark's dry run (E3.3): the series, protocol and Vendi scripts end to end on made-up data, up to the
// G4 report, which is labelled «SYNTHETIC — NOT G4» (report.mjs SYNTHETIC_LABEL). It proves the chain works
// before the owner spends a single run of his subscription (docs/bench/RUN.md, step 0).
//
// Nothing starts Claude, Gargona, FFmpeg or a browser; nothing touches the network. Everything lives in a fresh
// OS temp folder with a fake home for the path guards: the owner's data folder (GARGONA_BENCH_DATA), his
// profiles and ~/.claude are never read or written. The series, its approval, the key, the score and Vendi
// all carry `synthetic: true`; a synthetic approval never opens a real series (series.mjs readApproval) and a
// synthetic score or Vendi never goes into a real report (bench.mjs series report).
//
// The order is the real series' (README §3–§8): profiles prepare → series init (main: 30 briefs × A, B) →
// source pack + sources.json → approval.json → series check → series plan → the operator's run.json for each
// run (times in Tashkent, /mcp, versions, replies, usage, fonts, signatures, outcome; one infrastructure
// failure and its repeat; one brief lost by one environment) → series status (must be clean) → series pairs →
// blinding plan, key and blinding log (the transcoding commands are only listed) → the raters' sheets (CSV,
// made up) → score → series vendi → series report.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadBriefs } from "./briefs.mjs";
import { parseCsv, readJson, sha256, toCsv, writeJson } from "./files.mjs";
import { loadAllowlist, prepareProfiles, repoRoot } from "./profiles.mjs";
import { briefSourceIds, parseSourceTable, SOURCES_SCHEMA } from "./sources.mjs";
import { APPROVAL_SCHEMA, approvalTemplate, checkReadiness, initSeries, loadSeries, planSeries, saveSeries, seriesDir, seriesPairs, seriesRuns, seriesStatus, seriesVendi } from "./series.mjs";
import { BLIND_SCHEMA, KEY_SCHEMA, planBlinding, runBlinding, SHEET_DIMENSIONS } from "./blind.mjs";
import { scoreSeries } from "./score.mjs";
import { g4Report, SYNTHETIC_LABEL } from "./report.mjs";
import { VENDI_SPEC } from "./signatures.mjs";
import { rng } from "./stats.mjs";

const BRIEFS_FILE = path.join(repoRoot, "docs", "bench", "briefs.md");
/** The build environment A is "frozen" on in the dry run: an obviously fake commit. */
export const DRY_BUILD = "5e7e7e7";
export const DRY_SERIES = "dry-main";
const RATERS = ["R1", "R2", "R3"];
const FONTS = ["Manrope", "Inter", "Golos Text", "Unbounded", "Onest"];

const write = (f, s) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};

/** Tashkent wall time (UTC+5, no daylight saving) of day `day` of the series, `minutes` after 09:00. */
function tashkent(base, day, minutes) {
  const t = Date.parse(`${base}T09:00:00+05:00`) + ((day - 1) * 24 * 60 + minutes) * 60000;
  return new Date(t + 5 * 3600000).toISOString().replace("Z", "+05:00");
}

/** Made-up signatures of one result: every item has the same features (Vendi's full-coverage rule). */
function signatures(r) {
  const between = (lo, hi) => lo + (hi - lo) * r();
  return {
    spec: VENDI_SPEC,
    edit: { shotMedian: between(0.8, 6), shotSpread: between(0.2, 1.6), cutsPerMin: between(6, 60), transitionsPerMin: between(0, 6) },
    motion: { durationMedian: between(0.15, 1.2), durationSpread: between(0.1, 1.2), overshootShare: between(0, 0.6) },
    sound: { integratedLufs: between(-24, -11), loudnessRange: between(2, 12), silentTail: between(0, 1.5) },
  };
}

/** What the operator writes into run.json after a run (logging.md §1), made up. */
function finishRun(dir, { startedAt, minutes, outcome, r, commit }) {
  const f = path.join(dir, "run.json");
  const run = readJson(f);
  run.synthetic = true;
  run.startedAt = startedAt;
  run.endedAt = new Date(Date.parse(startedAt) + minutes * 60000).toISOString();
  run.wallMinutes = minutes;
  run.config.mcpServers = run.config.mcpServersExpected;
  if (run.versions.gargona) run.versions.gargona.commit = commit;
  run.versions.claudeCode = "0.0.0-synthetic";
  run.versions.model = "synthetic-model";
  run.versions.effort = "high";
  run.replies = r() < 0.25 ? [{ code: "reply-continue" }] : [];
  run.deviations = [];
  run.outcome = outcome;
  run.usage = { inputTokens: Math.round(20000 + 80000 * r()), outputTokens: Math.round(3000 + 9000 * r()), cacheRead: Math.round(100000 + 400000 * r()), cacheWrite: 0, thinkingTokens: 0, costUsdEquivalent: Math.round((0.5 + 3 * r()) * 100) / 100, turns: Math.round(10 + 50 * r()) };
  run.files.fonts = [{ family: FONTS[Math.floor(r() * FONTS.length)], source: "bundled" }];
  if (outcome === "delivered") {
    run.signatures = signatures(r);
    for (const p of [].concat(run.deliverable.path)) write(path.join(dir, ...p.split("/")), "synthetic video\n");
  }
  writeJson(f, run);
}

/**
 * Run the dry run. `out`: where to write the report; `keep`: keep the temp folder (run folders, series, key,
 * sheets, and the report when there is no `out`) for a look. Returns { md, reportFile, dir, summary }.
 */
export async function dryRun({ out = null, keep = false, seed = "dry-run", now = new Date().toISOString(), base = "2026-11-23", tmpRoot = os.tmpdir() } = {}) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, "gargona-dry-"));
  try {
    // the path guards protect a fake home inside the temp folder; the real home is never a target
    const fakeHome = path.join(dir, "home");
    fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
    const safety = { home: fakeHome, env: { APPDATA: path.join(fakeHome, "AppData", "Roaming"), LOCALAPPDATA: path.join(fakeHome, "AppData", "Local") }, contextStop: dir };
    const pathEnv = { PATH: path.join(dir, "empty-path") };
    fs.mkdirSync(pathEnv.PATH, { recursive: true });
    const base0 = loadAllowlist();
    // the owner freezes the real allowlist (frozen: true, the model, the Claude Code version); here a stand-in
    const allowlist = { ...base0, frozen: true, run: { ...base0.run, model: "synthetic-model", effort: "high", claudeCodeVersion: "0.0.0-synthetic" } };
    const briefs = loadBriefs(BRIEFS_FILE);
    const catalog = parseSourceTable(fs.readFileSync(BRIEFS_FILE, "utf8"));
    const r = rng(`${seed}/data`);
    const data = path.join(dir, "runs");
    fs.mkdirSync(data, { recursive: true });

    // 1. profiles and the series
    prepareProfiles({ root: path.join(data, "claude"), allowlist, safety });
    let series = initSeries({ kind: "main", name: DRY_SERIES, data, allowlist, build: DRY_BUILD, now, synthetic: true });
    saveSeries(data, series, { safety });

    // 2. the source pack (placeholder files) and its manifest
    const pack = path.join(dir, "pack");
    const ids = [...new Set(series.briefs.flatMap((id) => briefSourceIds(briefs.find((b) => b.id === id))))].sort();
    const sources = {};
    for (const id of ids) {
      write(path.join(pack, id, `${id.toLowerCase()}-source.bin`), `placeholder for source ${id}\n`);
      sources[id] = { basis: "own", consent: catalog.find((c) => c.id === id)?.consentRequired ? true : null, note: "synthetic placeholder" };
    }
    writeJson(path.join(pack, "sources.json"), { schema: SOURCES_SCHEMA, sources });

    // 3. the approval: in a real series only the owner writes it; this one says it is a dry run's
    const tpl = approvalTemplate(series);
    writeJson(path.join(seriesDir(data, series.name), "approval.json"), { schema: APPROVAL_SCHEMA, series: series.name, runs: tpl.runs + 2, approvedBy: `bench dry-run (${SYNTHETIC_LABEL}; not the owner)`, approvedAt: now.slice(0, 10), decisions: {}, synthetic: true, note: "Made up by bench dry-run: no run of the owner's subscription is approved here." });

    // 4. readiness and every run folder
    const ready = checkReadiness({ series, data, sourcesRoot: pack, allowlist, pathEnv, safety });
    if (!ready.ok) throw new Error(`series check failed: ${ready.checks.filter((c) => !c.ok && c.blocking).map((c) => `${c.id}: ${c.detail}`).join("; ")}`);
    let planned = await planSeries({ series, data, sourcesRoot: pack, allowlist, pathEnv, safety });
    if (!planned.ready.ok || planned.planned.length !== series.slots.length) throw new Error(`series plan: ${planned.planned.length} of ${series.slots.length} slots planned`);
    series = loadSeries(data, series.name);

    // 5. the operator's logs: an order inside each day, one infrastructure failure (repeated), one brief lost
    const order = {};
    const startOf = (s) => {
      order[s.day] = (order[s.day] ?? 0) + 1;
      return tashkent(base, s.day, (order[s.day] - 1) * 70);
    };
    const infraSlot = series.slots.find((s) => s.brief === "B11" && s.env === "A") ?? series.slots[0];
    const lostSlot = series.slots.find((s) => s.brief === "B05" && s.env === "B") ?? series.slots[1];
    const infraStart = {};
    for (const s of series.slots) {
      const startedAt = startOf(s);
      const outcome = s === infraSlot ? "infra-failure" : s === lostSlot ? "no-deliverable" : "delivered";
      if (s === infraSlot) infraStart.at = startedAt;
      finishRun(path.join(data, s.runs[0].runId), { startedAt, minutes: outcome === "infra-failure" ? 7 : Math.round(18 + 38 * r()), outcome, r, commit: DRY_BUILD });
    }
    // the repeat of the failed slot, from scratch, the same day and before the other environment's run
    planned = await planSeries({ series: loadSeries(data, series.name), data, sourcesRoot: pack, repeat: [infraSlot.slot], allowlist, pathEnv, safety });
    series = loadSeries(data, series.name);
    const again = series.slots.find((s) => s.slot === infraSlot.slot).runs.at(-1);
    finishRun(path.join(data, again.runId), { startedAt: new Date(Date.parse(infraStart.at) + 10 * 60000).toISOString(), minutes: 31, outcome: "delivered", r, commit: DRY_BUILD });

    // 6. status: the made-up logs must pass every protocol check
    const status = seriesStatus({ series, data, allowlist });
    const flags = [...status.rows.flatMap((x) => x.flags.map((f) => `${x.slot} ${x.brief} ${x.side}: ${f}`)), ...status.seriesFlags];
    if (flags.length) throw new Error(`series status has protocol flags: ${flags.join("; ")}`);

    // 7. pairs and the blinding (the key and its log as runBlinding writes them; videos are not transcoded)
    const pairsDoc = seriesPairs({ series, data, allowlist });
    writeJson(path.join(seriesDir(data, series.name), "pairs.json"), pairsDoc);
    const plan = planBlinding({ pairsDoc, raters: RATERS, seed: `${seed}/blind`, briefs, sideSeed: seed });
    const ratersDir = path.join(dir, "raters");
    const keyDir = path.join(dir, "key");
    const listed = await runBlinding(plan, { outDir: ratersDir, keyDir, briefs, dryRun: true, safety });
    const key = { schema: KEY_SCHEMA, series: plan.series, synthetic: true, seed: plan.seed, envs: plan.envs, raters: Object.keys(plan.sheets), createdAt: now, pairs: {}, auto: plan.auto };
    for (const p of plan.pairs) key.pairs[p.pair] = { brief: p.brief, x: p.x.env, y: p.y.env, sources: { x: p.x.sources, y: p.y.sources }, sourceSha256: {}, blindedSha256: {} };
    const keyText = JSON.stringify(key, null, 2) + "\n";
    const keyFile = path.join(keyDir, `key-${plan.series}.json`);
    write(keyFile, keyText);
    const keySha256 = sha256(keyText);
    writeJson(path.join(keyDir, `blind-log-${plan.series}.json`), { schema: BLIND_SCHEMA, series: plan.series, synthetic: true, seed: plan.seed, createdAt: now, keySha256, keyFile: path.basename(keyFile), ffmpeg: null, encode: "not transcoded (dry run)", pairs: plan.pairs.map((p) => ({ pair: p.pair, brief: p.brief, format: p.format, videos: p.videos })), notShown: Object.keys(plan.auto), sheets: Object.fromEntries(Object.entries(plan.sheets).map(([rr, s]) => [rr, { columns: s.columns, order: s.rows.map((x) => x.pair) }])) });

    // 8. the raters' sheets, made up: Q0 and Q1–Q7 by chance, the same columns and order the raters get
    const ans = rng(`${seed}/ratings`);
    const pick = () => {
      const x = ans();
      return x < 0.42 ? "X" : x < 0.84 ? "Y" : "=";
    };
    for (const [rater, sheet] of Object.entries(plan.sheets)) {
      const rows = sheet.rows.map((row) => ({ ...row, lang_ok: "yes", q0_main: pick(), ...Object.fromEntries(SHEET_DIMENSIONS.map((d) => [d, pick()])), q8_defects_x: ans() < 0.1 ? "audio_clip" : "", q8_defects_y: ans() < 0.1 ? "text_outside" : "", q9_confidence: String(1 + Math.floor(ans() * 3)), q10_notes: "" }));
      write(path.join(ratersDir, "sheets", `${rater}.csv`), toCsv(rows, sheet.columns));
    }
    // read back as `bench.mjs score --sheets` does, with the key checked against its log (series report --key)
    const sheetRows = fs.readdirSync(path.join(ratersDir, "sheets")).filter((f) => f.endsWith(".csv")).sort().flatMap((f) => parseCsv(fs.readFileSync(path.join(ratersDir, "sheets", f), "utf8")));
    const keyBack = fs.readFileSync(keyFile);
    if (sha256(keyBack) !== readJson(path.join(keyDir, `blind-log-${plan.series}.json`)).keySha256) throw new Error("the key changed after blinding");

    // 9. Vendi, the score and the report
    const vendi = seriesVendi({ series, data, briefs, allowlist });
    const groups = Object.fromEntries(briefs.map((b) => [b.id, b.group]));
    const score = scoreSeries({ key: JSON.parse(keyBack.toString("utf8")), rows: sheetRows, owner: "R1", vendi, groups });
    if (score.errors.length) throw new Error(`score: ${score.errors.join("; ")}`);
    writeJson(path.join(seriesDir(data, series.name), "vendi.json"), vendi);
    writeJson(path.join(seriesDir(data, series.name), "score.json"), score);
    const md = g4Report({ series, status, score, vendi, runs: seriesRuns({ series, data }), keySha256, now });
    // without --out the report stays in the temp folder only when it is kept; otherwise it is only returned
    const reportFile = out ? path.resolve(out) : keep ? path.join(dir, "g4-report.synthetic.md") : null;
    if (reportFile) write(reportFile, md);
    const summary = {
      label: SYNTHETIC_LABEL,
      series: series.name,
      briefs: series.briefs.length,
      runs: series.slots.reduce((n, s) => n + s.runs.length, 0),
      repeats: series.slots.filter((s) => s.runs.length > 1).map((s) => s.slot),
      pairsShown: plan.pairs.length,
      pairsAuto: Object.keys(plan.auto).length,
      transcodeCommands: listed.commands.length,
      raters: RATERS,
      score: score.score,
      vendi: Object.fromEntries(Object.entries(vendi.groups ?? {}).map(([k, v]) => [k, { n: v.n, all: v.scores?.all ?? null }])),
    };
    return { md, reportFile, dir: keep ? dir : null, summary };
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}
