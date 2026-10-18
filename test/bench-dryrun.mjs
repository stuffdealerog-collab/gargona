// The benchmark's dry run (bench/lib/dryrun.mjs, `node bench/bench.mjs dry-run`; docs/bench/RUN.md step 0): the
// series, protocol and Vendi scripts end to end on made-up data up to the G4 report, labelled «SYNTHETIC — NOT
// G4». No Claude, no FFmpeg, no network, no Gargona window; every file lives in a fresh OS temp folder.
//   - the chain: 30 briefs × A/B planned with a (synthetic) approval, made-up run logs that pass every protocol
//     check, one infrastructure failure and its repeat, one brief lost by one environment, pairs, the blinding
//     key and its log, three raters' sheets read back as CSV, the score, Vendi on the paired sample, the report;
//   - the label: in the title, under it, in the G4 note and at the end; no G4 verdict, whatever the numbers;
//   - containment: the synthetic approval never opens a real series and a real one never opens a dry run; a
//     synthetic score never goes into a real series' report (the CLI refuses it); the data folder of the owner
//     (GARGONA_BENCH_DATA) is never touched; the module has no network or process calls.
//   node test/bench-dryrun.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dryRun, DRY_BUILD, DRY_SERIES } from "../bench/lib/dryrun.mjs";
import { readJson, writeJson } from "../bench/lib/files.mjs";
import { readApproval, seriesDir } from "../bench/lib/series.mjs";
import { g4Report, SYNTHETIC_LABEL } from "../bench/lib/report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gd-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

// the owner's data folder must stay untouched: point the variable at a folder that must not appear
const ownerData = path.join(tmp, "owner-data-never-created");
const env = { ...process.env, GARGONA_BENCH_DATA: ownerData };
process.env.GARGONA_BENCH_DATA = ownerData;

try {
  const out = path.join(tmp, "report", "g4.synthetic.md");
  const r = await dryRun({ out, keep: true, tmpRoot: tmp, seed: "test" });
  const s = r.summary;
  const md = fs.readFileSync(out, "utf8");
  ok(md === r.md && r.reportFile === path.resolve(out), "the report is written where --out says");

  // ---------------------------------------------------------------- the chain
  ok(s.series === DRY_SERIES && s.briefs === 30 && s.runs === 61 && s.repeats.length === 1, `30 briefs × A/B planned and logged, one repeat after an infrastructure failure (${s.runs} runs)`);
  ok(s.pairsShown === 29 && s.pairsAuto === 1, "29 pairs shown to the raters, 1 decided automatically (a brief lost by one environment)");
  ok(s.transcodeCommands === 58, "the blinding lists a transcoding command for both sides of every shown pair (nothing is transcoded)");
  ok(s.score.n === 30 && s.score.W + s.score.L + s.score.T === 30, `the score covers the 30 briefs (W/L/T ${s.score.W}/${s.score.L}/${s.score.T})`);
  ok(Object.keys(s.vendi).join() === "gargona-v2,claude-code" && Object.values(s.vendi).every((v) => v.n === 29 && Number.isFinite(v.all)), "Vendi on the paired sample: both environments with equal n (29)");
  const data = path.join(r.dir, "runs");
  const sd = seriesDir(data, DRY_SERIES);
  const series = readJson(path.join(sd, "series.json"));
  ok(series.synthetic === true && series.kind === "main" && series.freeze.build === DRY_BUILD, "series.json is a main series marked synthetic, frozen on the fake build");
  const approval = readJson(path.join(sd, "approval.json"));
  ok(approval.synthetic === true && /dry-run/.test(approval.approvedBy) && /not the owner/.test(approval.approvedBy), "its approval says it is a dry run's, not the owner's");
  const runDirs = fs.readdirSync(data).filter((d) => /^r[0-9a-f]{8}$/.test(d));
  ok(runDirs.length === 61 && runDirs.every((d) => fs.existsSync(path.join(data, d, "launch.cmd")) && readJson(path.join(data, d, "run.json")).synthetic === true), "61 run folders with launch.cmd (never started) and run.json marked synthetic");
  const score = readJson(path.join(sd, "score.json"));
  const vendi = readJson(path.join(sd, "vendi.json"));
  ok(score.synthetic === true && vendi.synthetic === true && score.errors.length === 0, "score.json and vendi.json carry synthetic: true; the sheets had no errors");
  const keyDir = path.join(r.dir, "key");
  const key = readJson(path.join(keyDir, `key-${DRY_SERIES}.json`));
  const log = readJson(path.join(keyDir, `blind-log-${DRY_SERIES}.json`));
  ok(key.synthetic === true && log.synthetic === true && /^sha256:/.test(log.keySha256) && md.includes(log.keySha256), "the key and its blinding log are synthetic; the report names the key's hash");
  const sheets = fs.readdirSync(path.join(r.dir, "raters", "sheets"));
  ok(sheets.join() === "R1.csv,R2.csv,R3.csv", "three raters' sheets as CSV (read back the way `bench.mjs score` reads them)");
  ok(fs.readdirSync(path.join(r.dir, "home", ".claude")).length === 0, "the fake home's .claude is untouched");

  // ---------------------------------------------------------------- the label
  const lines = md.split("\n");
  ok(lines[0].includes(`(${SYNTHETIC_LABEL})`) && /^# Отчёт бенчмарка \(SYNTHETIC — NOT G4\)/.test(lines[0]), "the title says SYNTHETIC — NOT G4");
  ok(lines.slice(1, 4).some((l) => l.startsWith(`> **${SYNTHETIC_LABEL}**`)) && lines.filter((l) => l.trim()).at(-1).startsWith(`> **${SYNTHETIC_LABEL}**`), "the label stands under the title and closes the report");
  ok(/synthetic — not g4/i.test(md) && /\*\*SYNTHETIC — NOT G4\.\*\* Сухой прогон/.test(md) && /13 №362/.test(md), "the G4 note explains the dry run and that G4 without real numbers reads as «хуже»");
  ok(!/\{\{\w+\}\}/.test(md) && /\| не применимо \| не применимо \| не применимо \| не применимо \|/.test(md) && !/Отчёт бенчмарка к G4/.test(md), "every field filled; no G4 verdict, stage 1 or losses verdict — «не применимо» in all four");
  ok(/Разрешение \(bench dry-run, не владелец\)/.test(md) && !/«Да» владельца/.test(md), "the versions table names the dry run's approval, never «Да» владельца");
  ok(/B05 claude-code: нет итогового файла/.test(md) && /2 попытки/.test(md), "the report lists the lost brief and the repeat");

  // ---------------------------------------------------------------- containment
  const realSeries = { ...series, synthetic: undefined };
  const a1 = readApproval(path.join(sd, "approval.json"), realSeries);
  ok(!a1.ok && a1.problems.some((p) => /synthetic \(written by bench dry-run, not the owner\)/.test(p)), "a synthetic approval never opens a real series");
  const ownerLike = path.join(tmp, "owner-approval.json");
  writeJson(ownerLike, { ...approval, synthetic: undefined, approvedBy: "owner" });
  const a2 = readApproval(ownerLike, series);
  ok(!a2.ok && a2.problems.some((p) => /takes only a synthetic approval/.test(p)), "and a dry run never runs on an owner's approval");
  const forced = g4Report({ series: realSeries, status: null, score: { ...score, g4: { ...score.g4, applicable: true, pass: true, lossesOk: true, vendi: { ok: true } } }, vendi, runs: [] });
  ok(forced.startsWith(`# Отчёт бенчмарка (${SYNTHETIC_LABEL})`) && !/\| да \| да \| да \|/.test(forced), "a synthetic score in a real series' report is still labelled and gets no G4 verdict");
  // the CLI refuses that mix outright
  const realName = "real-copy";
  fs.mkdirSync(seriesDir(data, realName), { recursive: true });
  writeJson(path.join(seriesDir(data, realName), "series.json"), { ...realSeries, name: realName });
  const scoreCopy = path.join(tmp, "score-copy.json");
  writeJson(scoreCopy, { ...score, series: realName });
  const cli = spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), "series", "report", "--data", data, "--name", realName, "--score", scoreCopy], { encoding: "utf8", windowsHide: true, env });
  ok(cli.status === 2 && /come from a dry run/.test(cli.stderr), "`series report` refuses a synthetic score for a real series");
  ok(!fs.existsSync(ownerData), "GARGONA_BENCH_DATA (the owner's data folder) is never created or touched");
  const src = fs.readFileSync(path.join(root, "bench", "lib", "dryrun.mjs"), "utf8");
  ok(!/node:(?:https?|net|tls|dgram|child_process)|\bfetch\(|spawn|exec\(/.test(src), "the dry run module has no network or process calls");

  // ---------------------------------------------------------------- the CLI
  const cliOut = path.join(tmp, "cli.synthetic.md");
  // the CLI's temp folder goes under this test's folder (TEMP/TMP), so what it leaves behind can be listed
  const cliTmp = path.join(tmp, "cli-temp");
  fs.mkdirSync(cliTmp);
  const run = spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), "dry-run", "--out", cliOut], { encoding: "utf8", windowsHide: true, env: { ...env, TEMP: cliTmp, TMP: cliTmp, TMPDIR: cliTmp } });
  ok(run.status === 0 && /^SYNTHETIC — NOT G4: dry run of series dry-main/.test(run.stdout) && /made-up numbers, not G4/.test(run.stdout) && fs.readFileSync(cliOut, "utf8").startsWith("# Отчёт бенчмарка (SYNTHETIC — NOT G4)"), "`node bench/bench.mjs dry-run --out FILE` writes the labelled report");
  ok(fs.readdirSync(cliTmp).length === 0 && !/temp folder kept/.test(run.stdout), "without --keep the temp folder is removed");
  ok(!fs.existsSync(ownerData), "still no owner data folder after the CLI run");
} catch (e) {
  ok(false, `dry run threw: ${e.stack || e.message}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall dry-run checks passed");
process.exit(failures ? 1 : 0);
