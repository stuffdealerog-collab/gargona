// Benchmark series (E3.3, E3.4; docs/bench/README.md §3, §6, §7, docs/bench/monitor.md), dry: no Claude,
// no Gargona window, no network, no FFmpeg.
//   - slots of every kind: the pilot's 10 and the main 30 briefs in A and B (odd briefs A first, both
//     environments of a brief on one day), «как было», variant C (file vs notes), the monitor's 20 × 3;
//   - the source pack: the table of briefs.md §1, manifest, basis and consent, links, names that reveal
//     the benchmark, two sources landing on one path, notes for variant C;
//   - readiness and the owner's approval: nothing is created without it, never more runs than approved;
//     planned run folders get merged sources, the series meta and the notes line; a changed pack refuses;
//   - outcomes and repeats (annulled twice loses the brief, infra twice waits for the owner's decision in
//     approval.json), protocol flags (limit, replies, /mcp, downloader, build commit and the frozen build,
//     guides drift, day and order in Tashkent time), carry-over of the pilot (guides, brain, protocol…);
//   - pairs.json for the blinding (unconfirmed or flagged final runs refused), Vendi on the paired sample by
//     environment and group, the monitor's between/within scores on equal samples and vendi-compare --scope
//     within, the G4 report from its template (no G4 verdict outside the main 30), the raters' offline page
//     (neutral id, its CSV is what the scorer reads), and the CLI (init --build, report --key checks).
// Every data folder lives in a fresh OS temp folder with a fake home for the guards.
//   node test/bench-series.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadBriefs } from "../bench/lib/briefs.mjs";
import { readJson, sha256, toCsv, parseCsv, writeJson } from "../bench/lib/files.mjs";
import { loadAllowlist, prepareProfiles } from "../bench/lib/profiles.mjs";
import { briefSourceIds, checkSources, manifestTemplate, parseSourceTable } from "../bench/lib/sources.mjs";
import { planRun } from "../bench/lib/runplan.mjs";
import {
  ASIS_BRIEFS, MONITOR_BRIEFS, NOTES_LINE, approvalTemplate, carryOverCheck, checkReadiness, initSeries, loadSeries, monitorVendi, planSeries, planSlots, readApproval, runState, saveSeries, seriesPairs, seriesRuns, seriesStatus, seriesVendi, slotVerdict, tashkentDay,
} from "../bench/lib/series.mjs";
import { planBlinding, SHEET_DIMENSIONS } from "../bench/lib/blind.mjs";
import { scoreSeries, validateRows } from "../bench/lib/score.mjs";
import { g4Report } from "../bench/lib/report.mjs";
import { blindingId, buildRaterApps, parseSheetCsv, rubricQuestions, sheetCsv } from "../bench/lib/rater-app.mjs";
import { VENDI_SPEC } from "../bench/lib/signatures.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gs-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re ? re.test(e.message) : true;
  }
};
const rejects = async (p, re) => {
  try {
    await p;
    return false;
  } catch (e) {
    return re ? re.test(e.message) : true;
  }
};
const write = (f, s) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};

const fakeHome = path.join(tmp, "home");
fs.mkdirSync(path.join(fakeHome, ".claude", "skills", "precious"), { recursive: true });
write(path.join(fakeHome, ".claude", "skills", "precious", "SKILL.md"), "the owner's own skill\n");
const safety = { home: fakeHome, env: { APPDATA: path.join(fakeHome, "AppData", "Roaming"), LOCALAPPDATA: path.join(fakeHome, "AppData", "Local") }, contextStop: tmp };
const noPath = { PATH: path.join(tmp, "empty-path") };
fs.mkdirSync(noPath.PATH, { recursive: true });
const briefs = loadBriefs(path.join(root, "docs", "bench", "briefs.md"));
const catalog = parseSourceTable(fs.readFileSync(path.join(root, "docs", "bench", "briefs.md"), "utf8"));
const base = loadAllowlist();
const allowlist = { ...base, frozen: true, run: { ...base.run, model: "test-model", effort: "high", claudeCodeVersion: "0.0.0-test" } };

/** A source pack for a set of source ids (+ notes for C briefs), with a manifest. */
function makePack(dir, ids, { consent = true } = {}) {
  const sources = {};
  for (const id of ids) {
    if (id.startsWith("notes/")) {
      write(path.join(dir, ...id.split("/"), "reference.md"), `# ${id}\n\n00:03 hook\n`);
      continue;
    }
    write(path.join(dir, id, `${id.toLowerCase()}-file.bin`), `content of ${id}\n`);
    const cat = catalog.find((c) => c.id === id);
    sources[id] = { basis: "own", consent: cat?.consentRequired ? consent : null, note: "" };
  }
  writeJson(path.join(dir, "sources.json"), { schema: "gargona.bench-sources/1", sources });
  return dir;
}
const approve = (data, name, runs) => writeJson(path.join(data, "series", name, "approval.json"), { schema: "gargona.bench-approval/1", series: name, runs, approvedBy: "owner (test)", approvedAt: "2026-11-02", note: "" });
/** Simulate what the operator does after a run: times, /mcp, commit, replies, deliverable, outcome. */
function finishRun(data, runId, { outcome = "delivered", file = true, startedAt = "2026-11-03T10:00:00+05:00", minutes = 30, replies = [], mcp = null, commit = "abc1234", signatures = null, deviations = [] } = {}) {
  const dir = path.join(data, runId);
  const f = path.join(dir, "run.json");
  const run = readJson(f);
  run.startedAt = startedAt;
  run.endedAt = new Date(Date.parse(startedAt) + minutes * 60000).toISOString();
  run.wallMinutes = minutes;
  run.config.mcpServers = mcp ?? run.config.mcpServersExpected;
  if (run.versions.gargona) run.versions.gargona.commit = commit;
  run.versions.claudeCode = "0.0.0-test";
  run.versions.model = "test-model";
  run.versions.effort = "high";
  run.replies = replies;
  run.deviations = deviations;
  run.outcome = outcome;
  run.usage = { inputTokens: 1000, outputTokens: 200, cacheRead: 5000, cacheWrite: 0, thinkingTokens: 0, costUsdEquivalent: 1.5, turns: 12 };
  run.files.fonts = [{ family: run.env === "claude-code" ? "Inter" : "Manrope", source: "bundled" }];
  if (signatures) run.signatures = signatures;
  if (file) for (const p of [].concat(run.deliverable.path)) write(path.join(dir, ...p.split("/")), "video");
  writeJson(f, run);
  return run;
}
const sig = (a, b, c) => ({ spec: VENDI_SPEC, edit: { shotMedian: a, cutsPerMin: b }, motion: {}, sound: { integratedLufs: c } });

try {
  // ---------------------------------------------------------------- slots
  const pilotSlots = planSlots("pilot", briefs);
  ok(pilotSlots.briefs.length === 10 && pilotSlots.slots.length === 20, "pilot: the 10 pilot briefs in A and B (20 runs)");
  ok(pilotSlots.briefs.join() === briefs.filter((b) => b.pilot).map((b) => b.id).join(), "pilot: exactly the briefs marked «пилот» in briefs.md");
  const main = planSlots("main", briefs);
  ok(main.briefs.length === 30 && main.slots.length === 60, "main: 30 briefs × A, B");
  const orderOk = main.briefs.every((id) => {
    const s = main.slots.filter((x) => x.brief === id);
    const n = Number(id.slice(1));
    return s.length === 2 && s[0].env === (n % 2 ? "A" : "B") && s[0].day === s[1].day && s[1].slot > s[0].slot;
  });
  ok(orderOk, "odd briefs A first, even briefs B first; both environments of a brief on one day (README §3 p. 5)");
  ok(planSlots("main", briefs, { perDay: 5 }).slots.every((s, i, all) => all.filter((x) => x.day === s.day).length <= 5), "no day has more runs than --per-day, and a brief never splits");
  const asis = planSlots("asis", briefs);
  ok(asis.briefs.join() === ASIS_BRIEFS.join() && asis.slots.every((s) => s.env === "C"), "«как было»: B01, B09, B16, B19, B21 in C only");
  const vc = planSlots("variant-c", briefs);
  ok(vc.slots.length === 10 && vc.slots.every((s) => s.env === "A") && vc.slots.filter((s) => s.variant === "notes").length === 5, "variant C: C1–C5 in A, each as file and as notes");
  const mon = planSlots("monitor", briefs);
  const groups = (ids) => Object.values(ids.reduce((m, id) => ((m[briefs.find((b) => b.id === id).group] = (m[briefs.find((b) => b.id === id).group] ?? 0) + 1), m), {}));
  ok(mon.briefs.length === 20 && mon.slots.length === 60 && groups(MONITOR_BRIEFS).every((n) => n === 5), "monitor: 20 briefs, five per group, × 3 repeats");
  ok(ASIS_BRIEFS.every((b) => MONITOR_BRIEFS.includes(b)) && !MONITOR_BRIEFS.includes("B05"), "monitor: the «как было» briefs are its base; B05 (three clips) is left out");
  ok(mon.slots.slice(0, 20).every((s) => s.repeat === 1) && mon.slots[20].repeat === 2, "monitor: repeat-major order (repeats of a brief on different days)");
  ok(throws(() => planSlots("other", briefs), /unknown series kind/), "an unknown kind is refused");

  // ---------------------------------------------------------------- source table and pack
  ok(catalog.length >= 30 && ["A4", "A5", "A8", "P3"].every((id) => catalog.find((c) => c.id === id)?.consentRequired) && !catalog.find((c) => c.id === "A1").consentRequired, "the source table: consent required where it says «согласие»");
  ok(["R2", "R3", "R4", "R5"].every((id) => catalog.find((c) => c.id === id)?.tbd), "R2–R5 are TBD");
  const c1 = briefs.find((b) => b.id === "C1");
  ok(briefSourceIds(c1, "notes").join() === "A2,notes/C1" && briefSourceIds(c1, "file").join() === "R3,A2", "variant C notes: the reference video is replaced by notes/<brief>");
  const pilotBriefs = briefs.filter((b) => b.pilot).map((brief) => ({ brief, variant: null }));
  const pilotIds = [...new Set(pilotBriefs.flatMap((x) => briefSourceIds(x.brief)))];
  const pack = makePack(path.join(tmp, "pack"), pilotIds);
  let sc = checkSources({ packRoot: pack, briefs: pilotBriefs, catalog, safety });
  ok(sc.ok, `a complete pack passes (${sc.ids.length} sources)${sc.problems.length ? ": " + sc.problems.join("; ") : ""}`);
  ok(!checkSources({ packRoot: null, briefs: pilotBriefs, catalog, safety }).ok, "no pack: not ready");
  const bad = makePack(path.join(tmp, "pack-bad"), pilotIds, { consent: false });
  const man = readJson(path.join(bad, "sources.json"));
  man.sources.A1.basis = "found it";
  delete man.sources.M1;
  writeJson(path.join(bad, "sources.json"), man);
  write(path.join(bad, "A2", "benchmark-take.mp4"), "x");
  fs.rmSync(path.join(bad, "S1"), { recursive: true });
  sc = checkSources({ packRoot: bad, briefs: pilotBriefs, catalog, safety });
  const has = (re) => sc.problems.some((p) => re.test(p));
  ok(has(/A1: basis "found it"/), "a basis outside the list is refused");
  ok(has(/M1: no entry in sources\.json/), "a source without a manifest entry is refused");
  ok(has(/A8: people in frame/) || has(/A4: people in frame/) || has(/A5: people in frame/) || has(/P3: people in frame/), "people in frame without consent are refused");
  ok(has(/benchmark-take\.mp4: the file name names the benchmark/), "a file name that names the benchmark is refused");
  ok(has(/S1: folder .* is missing/), "a missing source folder is refused");
  const coll = makePack(path.join(tmp, "pack-coll"), ["A1", "M1"]);
  write(path.join(coll, "M1", "a1-file.bin"), "same name");
  const b01 = { brief: { ...briefs.find((b) => b.id === "B01"), sources: ["A1", "M1"] }, variant: null };
  ok(checkSources({ packRoot: coll, briefs: [b01], catalog, safety }).problems.some((p) => /same path in work\/in/.test(p)), "two sources of one brief on the same path are refused");
  if (process.platform === "win32") {
    const jp = makePack(path.join(tmp, "pack-link"), ["A1"]);
    fs.symlinkSync(path.join(tmp, "home"), path.join(jp, "A1", "inner"), "junction");
    ok(checkSources({ packRoot: jp, briefs: [{ brief: { ...briefs[0], sources: ["A1"] }, variant: null }], catalog, safety }).problems.some((p) => /links in the pack/.test(p)), "a junction in the pack is refused");
    fs.unlinkSync(path.join(jp, "A1", "inner"));
  }
  const vcPack = makePack(path.join(tmp, "pack-vc"), ["A2", "R3"]);
  ok(checkSources({ packRoot: vcPack, briefs: [{ brief: c1, variant: "notes" }], catalog, safety }).problems.some((p) => /notes\/C1: folder/.test(p)), "variant C notes without notes/<brief> are refused");
  const tpl = manifestTemplate(["A4", "M1", "notes/C1"], catalog);
  ok(tpl.sources.A4.consent === false && tpl.sources.M1.consent === null && !("notes/C1" in tpl.sources), "the manifest template asks for consent where needed and skips notes");

  // ---------------------------------------------------------------- init, approval, readiness, plan
  const data = path.join(tmp, "runs");
  fs.mkdirSync(data, { recursive: true });
  prepareProfiles({ root: path.join(data, "claude"), allowlist, safety });
  const pilot = initSeries({ kind: "pilot", name: "pilot", data, allowlist, perDay: 6, build: "ABC1234" });
  saveSeries(data, pilot, { safety });
  ok(loadSeries(data, "pilot").slots.length === 20 && pilot.freeze.guides["gargona-director"] && pilot.freeze.build === "abc1234", "a series is saved with its slots and freeze fingerprints, the brain (environment A build) among them");
  ok(throws(() => initSeries({ kind: "pilot", name: "p", data, allowlist, build: "main; rd /s" }), /--build/), "a build that is not a git commit is refused");
  ok(initSeries({ kind: "asis", name: "a0", data, allowlist, withSeries: { name: "m", kind: "main" }, build: "abc1234" }).freeze.build === null, "«как было» runs only C at its fixed commit: no build is frozen");
  ok(throws(() => initSeries({ kind: "monitor", name: "m", data, allowlist }), /--release/), "a monitor series needs a release tag");
  ok(throws(() => initSeries({ kind: "asis", name: "a", data, allowlist }), /--with/), "«как было» needs the main series");
  ok(throws(() => initSeries({ kind: "pilot", name: "../x", data, allowlist }), /letters, digits/), "series names are safe file names");
  ok(approvalTemplate(pilot).runs === 20 && approvalTemplate(pilot).approvedBy === "", "the approval template counts the runs and leaves approvedBy to the owner");
  ok(/no approval file/.test(readApproval(null, pilot).problems.join()), "no approval: not approved");
  const af = path.join(tmp, "approval-empty.json");
  writeJson(af, approvalTemplate(pilot));
  ok(/approvedBy is empty/.test(readApproval(af, pilot).problems.join()), "the unfilled template is not an approval");
  writeJson(af, { ...approvalTemplate(pilot), series: "main", approvedBy: "owner", approvedAt: "2026-11-02" });
  ok(/for series "main"/.test(readApproval(af, pilot).problems.join()), "an approval of another series is refused");

  let ready = checkReadiness({ series: pilot, data, sourcesRoot: pack, allowlist, pathEnv: noPath, safety });
  ok(!ready.ok && ready.checks.find((c) => c.id === "approval" && !c.ok), "without the owner's approval the series is not ready");
  ok(ready.checks.find((c) => c.id === "profile-A")?.ok && ready.checks.find((c) => c.id === "profile-B")?.ok, `profiles A and B verify (${ready.checks.filter((c) => !c.ok).map((c) => c.id).join(", ")})`);
  const notFrozen = checkReadiness({ series: pilot, data, sourcesRoot: pack, allowlist: { ...allowlist, frozen: false, run: { ...allowlist.run, model: "" } }, pathEnv: noPath, safety });
  ok(!notFrozen.checks.find((c) => c.id === "allowlist-frozen").ok && !notFrozen.checks.find((c) => c.id === "allowlist-run").ok, "an allowlist that is not frozen, or without model, is not ready");
  const dl = path.join(tmp, "dl-path");
  write(path.join(dl, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"), "");
  ok(!checkReadiness({ series: pilot, data, sourcesRoot: pack, allowlist, pathEnv: { PATH: dl, PATHEXT: ".EXE" }, safety }).checks.find((c) => c.id === "no-downloader").ok, "a downloader on PATH blocks the series");

  let r = await planSeries({ series: pilot, data, sourcesRoot: pack, select: { day: 1 }, allowlist, pathEnv: noPath, safety });
  ok(!r.ready.ok && r.planned.length === 0 && fs.readdirSync(data).filter((n) => /^r[0-9a-f]{8}$/.test(n)).length === 0, "plan without approval creates nothing");
  r = await planSeries({ series: pilot, data, sourcesRoot: pack, select: { day: 1 }, dryRun: true, allowlist, pathEnv: noPath, safety });
  ok(r.planned.length === 6 && r.planned.every((p) => !p.runId), "dry run lists the day's slots and creates nothing");
  approve(data, "pilot", 4);
  r = await planSeries({ series: pilot, data, sourcesRoot: pack, select: { day: 1 }, allowlist, pathEnv: noPath, safety });
  ok(!r.ready.ok && /4 runs approved, 6 needed/.test(r.ready.checks.find((c) => c.id === "approval").detail), "never more runs than the owner approved");
  approve(data, "pilot", 22);
  r = await planSeries({ series: pilot, data, sourcesRoot: pack, select: { day: 1 }, allowlist, pathEnv: noPath, safety });
  ok(r.ready.ok && r.planned.length === 6 && r.planned.every((p) => /^r[0-9a-f]{8}$/.test(p.runId)), `with approval the day's 6 run folders are created${r.ready.ok ? "" : ": " + r.ready.checks.filter((c) => !c.ok).map((c) => c.detail).join("; ")}`);
  let saved = loadSeries(data, "pilot");
  ok(saved.slots.filter((s) => s.runs.length).length === 6 && saved.approval?.runs === 22 && saved.sources?.files?.A1, "series.json records run ids, the approval and the hashes of the pack");
  const first = saved.slots[0];
  const run0 = readJson(path.join(data, first.runs[0].runId, "run.json"));
  ok(run0.series?.name === "pilot" && run0.series.slot === "s01" && run0.series.sources.ids.join() === briefs.find((b) => b.id === "B01").sources.join() && Object.keys(run0.series.sources.sha256).length > 0, "run.json carries the series, slot and source hashes");
  ok(run0.series.build === "abc1234" && /commit abc1234, the series freeze/.test(fs.readFileSync(path.join(data, first.runs[0].runId, "launch.cmd"), "utf8")), "a run in A names the frozen build in run.json and launch.cmd");
  const bRun = saved.slots.find((s) => s.env === "B" && s.runs.length);
  ok(!("build" in readJson(path.join(data, bRun.runs[0].runId, "run.json")).series), "a run in B has no build");
  ok(fs.existsSync(path.join(data, first.runs[0].runId, "work", "in", "a1-file.bin")) && fs.existsSync(path.join(data, first.runs[0].runId, "work", "in", "m2-file.bin")), "the brief's sources are merged into work/in");
  ok(run0.outcome === null, "a planned run has no outcome yet");
  ok(throws(() => planRun({ briefId: "B01", env: "A", root: data, sources: [path.join(coll, "A1"), path.join(coll, "M1")], dryRun: true, allowlist, pathEnv: noPath, safety }), /same path in work\/in/), "planRun refuses two source folders that land on the same path");
  // a file in one source and a folder of the same name in another: refused before anything is written
  // (fs.cpSync would abort the whole process on Windows instead of throwing)
  const clash = path.join(tmp, "clash");
  write(path.join(clash, "one", "x"), "a file");
  write(path.join(clash, "two", "x", "y"), "a file in a folder");
  const runDirs = () => fs.readdirSync(data).filter((n) => /^r[0-9a-f]{8}$/.test(n)).sort().join();
  const before = runDirs();
  ok(throws(() => planRun({ briefId: "B01", env: "B", root: data, sources: [path.join(clash, "one"), path.join(clash, "two")], allowlist, pathEnv: noPath, safety }), /x is a file in .* and a folder in/) && runDirs() === before, "a file and a folder of one name from two sources are refused before writing");
  const fileDir = makePack(path.join(tmp, "pack-filedir"), ["A1", "M1"]);
  write(path.join(fileDir, "M1", "a1-file.bin", "inner.bin"), "a folder named like A1's file");
  fs.rmSync(path.join(fileDir, "M1", "m1-file.bin"));
  ok(checkSources({ packRoot: fileDir, briefs: [b01], catalog, safety }).problems.some((p) => /a1-file\.bin is a file and M1\/a1-file\.bin a folder/.test(p)), "the source check catches it too");
  // a copy that fails half-way leaves no run folder behind
  const failingCopy = (src, dst, o) => {
    fs.cpSync(src, dst, o);
    throw new Error("disk full (test)");
  };
  ok(throws(() => planRun({ briefId: "B01", env: "B", root: data, sources: [path.join(pack, "A1")], allowlist, pathEnv: noPath, safety, copyTree: failingCopy }), /not planned \(its folder was removed\): disk full/) && runDirs() === before, "a failed copy removes the half-written run folder (no run nobody planned)");
  ok(fs.existsSync(path.join(fakeHome, ".claude", "skills", "precious", "SKILL.md")), "the fake ~/.claude is untouched");

  // the pack must not change under a series
  write(path.join(pack, "P1", "p1-file.bin"), "edited\n"); // P1: a source of B09, planned on day 2
  ok(await rejects(planSeries({ series: saved, data, sourcesRoot: pack, select: { day: 2 }, allowlist, pathEnv: noPath, safety }), /source pack changed/), "a pack edited after the first plan is refused (identical copies)");
  write(path.join(pack, "P1", "p1-file.bin"), "content of P1\n");
  r = await planSeries({ series: saved, data, sourcesRoot: pack, allowlist, pathEnv: noPath, safety });
  saved = loadSeries(data, "pilot");
  ok(r.planned.length === 14 && saved.slots.every((s) => s.runs.length === 1), "the rest of the pilot is planned (20 runs)");

  // ---------------------------------------------------------------- outcomes, repeats, flags
  const slotOf = (s, brief, env) => s.slots.find((x) => x.brief === brief && x.env === env);
  const rid = (s, brief, env) => slotOf(s, brief, env).runs.at(-1).runId;
  ok(runState(data, rid(saved, "B01", "A")).state === "pending", "a planned run is pending");
  // start times: day d, the i-th run of the day 35 minutes after the previous one (from 08:00 Tashkent)
  const day = (d, i) => new Date(Date.parse(`2026-11-0${d}T08:00:00+05:00`) + i * 35 * 60000).toISOString();
  const startOf = {};
  let h = 0;
  for (const b of saved.briefs) {
    const n = Number(b.slice(1));
    const order = n % 2 ? ["A", "B"] : ["B", "A"];
    for (const env of order) finishRun(data, rid(saved, b, env), { startedAt: (startOf[`${b}${env}`] = day(3, h++)), signatures: sig(1 + n / 10 + (env === "A" ? 0.5 : 0), 10 + n, -14 - (env === "A" ? n / 5 : 0)) });
  }
  let st = seriesStatus({ series: saved, data, allowlist });
  ok(st.counts.delivered === 20 && !st.rows.some((x) => x.flags.length) && !st.seriesFlags.length, `a clean pilot: 20 delivered, no flags${st.rows.some((x) => x.flags.length) ? ": " + st.rows.flatMap((x) => x.flags).join("; ") : ""}${st.seriesFlags.join("; ")}`);
  ok(st.next.some((n) => /series pairs --name pilot/.test(n)), "status points to pairs → blind → score when everything is in");

  // flags on one run
  const fr = rid(saved, "B02", "A");
  finishRun(data, fr, { startedAt: day(4, 0), minutes: 75, replies: [{ code: "reply-continue" }, { code: "reply-decide" }, { code: "reply-decide" }, { code: "reply-continue" }, { code: "make-it-better" }], mcp: ["gargona", "tripo"], commit: "", signatures: sig(2, 12, -15) });
  const fj = readJson(path.join(data, fr, "run.json"));
  const fjClean = { downloaderOnPath: fj.config.downloaderOnPath, guides: fj.versions.guides };
  fj.config.downloaderOnPath = { "yt-dlp": "C:/tools/yt-dlp.exe" };
  fj.versions.guides = { "gargona-director": "sha256:other" };
  writeJson(path.join(data, fr, "run.json"), fj);
  st = seriesStatus({ series: saved, data, allowlist });
  const fl = st.rows.find((x) => x.runId === fr).flags.join(" | ");
  ok(/over the 60-minute limit/.test(fl), "over the time limit is flagged");
  ok(/4 replies reply-continue\/reply-decide/.test(fl) && /"make-it-better" is not allowed/.test(fl), "too many creative replies and unknown reply codes are flagged");
  ok(/\/mcp showed gargona, tripo/.test(fl) && /downloader on PATH/.test(fl) && /build commit is not logged/.test(fl) && /guides differ/.test(fl), "/mcp mismatch, a downloader, a missing build commit and guides drift are flagged");
  ok(st.seriesFlags.some((f) => /B02: A and B ran on different days/.test(f)), "A and B of a brief on different days are flagged");
  finishRun(data, fr, { startedAt: day(3, -1), signatures: sig(2, 12, -15) });
  st = seriesStatus({ series: saved, data, allowlist });
  ok(st.seriesFlags.some((f) => /B02: even brief — B first/.test(f)), "the wrong order on a brief is flagged");
  finishRun(data, fr, { startedAt: startOf.B02A, signatures: sig(2, 12, -15), commit: "fff0000" });
  ok(seriesStatus({ series: saved, data, allowlist }).rows.find((x) => x.runId === fr).flags.some((f) => /not the build the series is frozen on \(abc1234\)/.test(f)), "a run in A on another build than the series freeze is flagged (the brain changed)");
  // one day is a day in Tashkent: 23:30 and 00:10 UTC are 04:30 and 05:10 on the same local day
  ok(tashkentDay("2026-11-02T23:30:00.000Z") === "2026-11-03" && tashkentDay("2026-11-03T00:10:00.000Z") === "2026-11-03" && tashkentDay("2026-11-03T04:30:00+05:00") === "2026-11-03", "days are counted in Tashkent time, whatever the timestamp's offset");
  finishRun(data, rid(saved, "B02", "B"), { startedAt: "2026-11-02T23:30:00.000Z", signatures: sig(1.2, 12, -14) });
  finishRun(data, fr, { startedAt: "2026-11-03T00:10:00.000Z", signatures: sig(2, 12, -15) });
  ok(!seriesStatus({ series: saved, data, allowlist }).seriesFlags.some((f) => /B02: A and B ran on different days/.test(f)), "runs either side of midnight UTC on one Tashkent day are not flagged");
  finishRun(data, rid(saved, "B02", "B"), { startedAt: startOf.B02B, signatures: sig(1 + 0.2, 12, -14) });
  finishRun(data, fr, { startedAt: startOf.B02A, signatures: sig(2, 12, -15) });
  const fjBack = readJson(path.join(data, fr, "run.json"));
  fjBack.config.downloaderOnPath = fjClean.downloaderOnPath;
  fjBack.versions.guides = fjClean.guides;
  writeJson(path.join(data, fr, "run.json"), fjBack);
  ok(!seriesStatus({ series: saved, data, allowlist }).rows.find((x) => x.runId === fr).flags.length, "the run is clean again once the operator fixes its log");

  // annulled → repeat → annulled again = lost; infra twice = decide
  const an = rid(saved, "B05", "B");
  finishRun(data, an, { outcome: "annulled", file: false, deviations: ["downloaded a video from YouTube"] });
  st = seriesStatus({ series: saved, data, allowlist });
  ok(st.rows.find((x) => x.brief === "B05" && x.env === "B").verdict === "needs-repeat" && st.next.some((n) => /--repeat s0\d/.test(n)), "an annulled run needs one repeat (README §2.3)");
  ok(await rejects(planSeries({ series: saved, data, sourcesRoot: pack, repeat: [slotOf(saved, "B01", "A").slot], allowlist, pathEnv: noPath, safety }), /only an annulled or failed/), "a delivered slot is never repeated");
  r = await planSeries({ series: saved, data, sourcesRoot: pack, repeat: [slotOf(saved, "B05", "B").slot], allowlist, pathEnv: noPath, safety });
  saved = loadSeries(data, "pilot");
  ok(r.planned.length === 1 && r.planned[0].attempt === 2 && slotOf(saved, "B05", "B").runs.length === 2, "the repeat is a second attempt in the same slot");
  finishRun(data, rid(saved, "B05", "B"), { outcome: "annulled", file: false });
  ok(slotVerdict(slotOf(saved, "B05", "B").runs.map((x) => runState(data, x.runId))).verdict === "lost", "a second annulment loses the brief for that environment");
  ok(slotVerdict([{ state: "infra-failure" }, { state: "infra-failure" }]).verdict === "decide" && slotVerdict([{ state: "infra-failure" }]).verdict === "needs-repeat", "infra failure: one repeat, then the owner decides");
  ok(slotVerdict([{ state: "no-deliverable" }]).verdict === "no-deliverable", "no file by the limit is final");
  const infra2 = [{ state: "infra-failure" }, { state: "infra-failure" }];
  ok(slotVerdict(infra2, "lost").verdict === "lost" && slotVerdict(infra2, "repeat").verdict === "needs-repeat" && slotVerdict([...infra2, { state: "infra-failure" }], "repeat").verdict === "decide" && slotVerdict([...infra2, { state: "infra-failure" }], "repeat:2").verdict === "needs-repeat" && slotVerdict(infra2, "maybe").verdict === "decide", "the owner's decision after a second infrastructure failure: lost, one more attempt, or N more");
  ok(slotVerdict([{ state: "infra-failure" }], "lost").verdict === "needs-repeat", "a decision never takes away the protocol's one repeat");
  // the whole way: infra twice → decide (no repeat without the owner) → the owner's "repeat" in approval.json → a third attempt
  const inf = slotOf(saved, "B21", "B");
  finishRun(data, rid(saved, "B21", "B"), { outcome: "infra-failure", file: false, deviations: ["power cut"] });
  await planSeries({ series: saved, data, sourcesRoot: pack, repeat: [inf.slot], allowlist, pathEnv: noPath, safety });
  saved = loadSeries(data, "pilot");
  finishRun(data, rid(saved, "B21", "B"), { outcome: "infra-failure", file: false, deviations: ["network down"] });
  st = seriesStatus({ series: saved, data, allowlist });
  ok(st.rows.find((x) => x.slot === inf.slot).verdict === "decide" && st.next.some((n) => new RegExp(`"decisions": \\{ "${inf.slot}"`).test(n)), "a second infrastructure failure waits for the owner and says where to write the decision");
  ok(await rejects(planSeries({ series: saved, data, sourcesRoot: pack, repeat: [inf.slot], allowlist, pathEnv: noPath, safety }), /owner decides in approval\.json/), "no repeat after a second failure without the owner's decision");
  writeJson(path.join(data, "series", "pilot", "approval.json"), { schema: "gargona.bench-approval/1", series: "pilot", runs: 24, approvedBy: "owner (test)", approvedAt: "2026-11-02", decisions: { [inf.slot]: "repeat", s99: "lost", s01: "later" }, note: "" });
  st = seriesStatus({ series: saved, data, allowlist });
  ok(st.rows.find((x) => x.slot === inf.slot).verdict === "needs-repeat" && st.seriesFlags.some((f) => /no slot s99/.test(f)) && st.seriesFlags.some((f) => /decisions\.s01: "later"/.test(f)), "the owner's decision opens one more attempt; unknown slots and values are reported, not used");
  r = await planSeries({ series: saved, data, sourcesRoot: pack, repeat: [inf.slot], allowlist, pathEnv: noPath, safety });
  saved = loadSeries(data, "pilot");
  ok(r.planned[0]?.attempt === 3, "the owner's repeat is the third attempt");
  finishRun(data, rid(saved, "B21", "B"), { startedAt: startOf.B21B, signatures: sig(1 + 2.1, 31, -14) });
  ok(seriesStatus({ series: saved, data, allowlist }).rows.find((x) => x.slot === inf.slot).verdict === "delivered", "a delivered third attempt is the slot's result");

  // ---------------------------------------------------------------- pairs
  let pairs = seriesPairs({ series: saved, data });
  ok(pairs.pairs.length === 10 && pairs.envs.join() === "gargona-v2,claude-code", "pairs.json: one pair per brief, primary first");
  const p05 = pairs.pairs.find((p) => p.brief === "B05");
  ok(p05.runs["claude-code"] === null && Array.isArray(p05.runs["gargona-v2"]) && p05.runs["gargona-v2"].length === 3 && pairs.notes.some((n) => /B05 claude-code: lost/.test(n)), "a lost brief has null (lost without rating); B05 has three clips");
  const plan = planBlinding({ pairsDoc: pairs, raters: ["R1", "R2", "R3"], seed: "t", briefs, sideSeed: 1 });
  ok(plan.pairs.length === 9 && Object.keys(plan.auto).length === 1, "the pairs document is a valid blinding input (9 shown, 1 automatic)");
  finishRun(data, rid(saved, "B29", "A"), { outcome: null, file: false, minutes: 0 });
  fs.rmSync(path.join(data, rid(saved, "B29", "A"), "work", "out", "final.mp4"));
  const b29 = readJson(path.join(data, rid(saved, "B29", "A"), "run.json"));
  b29.endedAt = null;
  b29.outcome = null;
  writeJson(path.join(data, rid(saved, "B29", "A"), "run.json"), b29);
  ok(throws(() => seriesPairs({ series: saved, data }), /not complete .*B29 gargona-v2: running/), "a running slot keeps pairs from being built");
  ok(seriesPairs({ series: saved, data, partial: true }).pairs.length === 9, "--partial leaves the brief out and says so");
  finishRun(data, rid(saved, "B29", "A"), { startedAt: startOf.B29A, signatures: sig(3.4, 39, -19) });
  // a final run the protocol excludes never reaches the raters as "delivered" (README §3 p. 4: a file after the limit loses the brief)
  const over = rid(saved, "B17", "A");
  finishRun(data, over, { outcome: null, startedAt: startOf.B17A, minutes: 75, replies: [{ code: "reply-continue" }, { code: "reply-decide" }, { code: "reply-decide" }, { code: "reply-continue" }, { code: "reply-continue" }], signatures: sig(3.2, 27, -17.4) });
  ok(runState(data, over).state === "delivered" && !runState(data, over).confirmed, "the test run: a file in work/out, 75 minutes, 5 replies, no outcome from the operator");
  ok(throws(() => seriesPairs({ series: saved, data }), /protocol excludes or the operator has not confirmed .*B17 gargona-v2 \(s\d+\): outcome not set .*over the 60-minute limit.*5 replies/), "pairs refuse a run over the limit with too many replies and no outcome, naming the slot and its flags");
  const partialPairs = seriesPairs({ series: saved, data, partial: true });
  ok(partialPairs.pairs.length === 9 && !partialPairs.pairs.some((p) => p.brief === "B17") && partialPairs.notes.some((n) => /left out — B17 gargona-v2/.test(n)), "--partial leaves such a brief out with a note");
  ok(throws(() => seriesVendi({ series: saved, data }), /protocol excludes .*B17/) && seriesVendi({ series: saved, data, partial: true }).blocked.some((b) => /B17/.test(b)), "Vendi refuses it too (--partial names it)");
  finishRun(data, over, { outcome: "delivered", startedAt: startOf.B17A, minutes: 30, signatures: sig(3.2, 27, -17.4) });
  const unconfirmed = readJson(path.join(data, over, "run.json"));
  writeJson(path.join(data, over, "run.json"), { ...unconfirmed, outcome: null });
  ok(throws(() => seriesPairs({ series: saved, data }), /B17 gargona-v2 \(s\d+\): outcome not set by the operator/), "a clean run without the operator's outcome is not paired either");
  ok(seriesStatus({ series: saved, data, allowlist }).next.some((n) => /set "outcome"/.test(n)), "status asks the operator for the outcome");
  writeJson(path.join(data, over, "run.json"), unconfirmed);
  ok(seriesPairs({ series: saved, data }).pairs.length === 10, "with the outcome set the brief is paired again");

  // ---------------------------------------------------------------- Vendi of a series
  const v = seriesVendi({ series: saved, data });
  ok(v.sample === "paired" && v.groups["gargona-v2"].n === 9 && v.groups["claude-code"].n === 9 && !v.pairedBriefs.includes("B05") && v.coverageParity === true && v.spec === VENDI_SPEC, "series vendi for G4: the briefs both environments delivered (equal n; B05, lost by Claude Code, is out)");
  ok(v.reference.groups["gargona-v2"].n === 10 && v.reference.groups["claude-code"].n === 9 && v.reference.briefsOnlyOneSide.join() === "B05", "every delivered run is kept as a reference with its own n");
  ok(Object.keys(v.byGroup).some((k) => /^gargona-v2 · В$/.test(k)) && Object.values(v.byGroup).reduce((n, g) => n + g.n, 0) === 18, "series vendi: also by environment × brief group, on the same paired sample");
  const noSig = readJson(path.join(data, rid(saved, "B11", "A"), "run.json"));
  const keepSig = noSig.signatures;
  noSig.signatures = null;
  writeJson(path.join(data, rid(saved, "B11", "A"), "run.json"), noSig);
  ok(throws(() => seriesVendi({ series: saved, data }), /not measured yet/), "an unmeasured delivered run blocks Vendi");
  ok(seriesVendi({ series: saved, data, partial: true }).unmeasured.length === 1, "--partial names the unmeasured run");
  noSig.signatures = keepSig;
  writeJson(path.join(data, rid(saved, "B11", "A"), "run.json"), noSig);

  // ---------------------------------------------------------------- carry-over of the pilot
  const fz = initSeries({ kind: "main", name: "probe", data, allowlist, build: "abc1234" }).freeze;
  let co = carryOverCheck(saved, data, fz, { allowlist });
  ok(co.ok, `a finished pilot with unchanged guides, brain, protocol and allowlist is carried over${co.ok ? "" : ": " + co.reasons.join("; ")}`);
  const mainS = initSeries({ kind: "main", name: "main", data, allowlist, pilot: saved, build: "abc1234def5678" });
  ok(mainS.carryOver.ok && mainS.carryOver.briefs.length === 10 && mainS.slots.filter((s) => s.carried).length === 20 && approvalTemplate(mainS).runs === 40, "main carries the pilot's 20 runs (the same build, a longer form of its commit); the owner approves the other 40");
  co = carryOverCheck(saved, data, { ...fz, protocol: "sha256:changed" }, { allowlist });
  ok(!co.ok && /protocol changed/.test(co.reasons.join()), "a changed protocol stops the carry-over (README §6)");
  ok(carryOverCheck(saved, data, { ...fz, protocol: "sha256:changed" }, { despite: ["protocol"], allowlist }).ok, "--carry-despite accepts a named change (logged)");
  ok(throws(() => carryOverCheck(saved, data, fz, { despite: ["brain"], allowlist }), /--carry-despite brain: one of/), "--carry-despite names only known fields");
  const notCarried = initSeries({ kind: "main", name: "main2", data, allowlist: { ...allowlist, sha256: "sha256:other" }, pilot: saved, build: "abc1234" });
  ok(!notCarried.carryOver.ok && notCarried.slots.every((s) => !s.carried), "with a changed allowlist all 30 briefs are run again");
  // the brain (README §6 «ни мозг»): the pilot's A runs were on abc1234; a main series on another build runs all 30 again
  const newBrain = initSeries({ kind: "main", name: "main3", data, allowlist, pilot: saved, build: "def5678" });
  ok(!newBrain.carryOver.ok && /the brain \(Gargona build\) changed since the pilot.*pilot runs in A on another build than def5678: s\d+ abc1234/.test(newBrain.carryOver.reasons.join()) && newBrain.slots.every((s) => !s.carried) && approvalTemplate(newBrain).runs === 60, "a pilot on build X and a main series on build Y: no carry-over, 60 runs to approve");
  ok(!initSeries({ kind: "main", name: "main4", data, allowlist, pilot: saved }).carryOver.ok, "without a build the pilot's brain cannot be compared: no carry-over");
  ok(initSeries({ kind: "main", name: "main5", data, allowlist, pilot: saved, build: "def5678", despite: ["build"] }).carryOver.accepted.includes("build"), "--carry-despite build is the operator's logged exception");
  const unlogged = rid(saved, "B01", "A");
  const u = readJson(path.join(data, unlogged, "run.json"));
  writeJson(path.join(data, unlogged, "run.json"), { ...u, versions: { ...u.versions, gargona: { ...u.versions.gargona, commit: "" } } });
  ok(/without a logged build commit: s01/.test(carryOverCheck(saved, data, fz, { allowlist }).reasons.join()), "a pilot run in A without its build commit stops the carry-over");
  writeJson(path.join(data, unlogged, "run.json"), u);

  // «как было» pairs with A of the main series
  saveSeries(data, mainS, { safety });
  const asisS = initSeries({ kind: "asis", name: "asis", data, allowlist, withSeries: mainS });
  saveSeries(data, asisS, { safety });
  approve(data, "asis", 5);
  const asisPack = makePack(path.join(tmp, "pack-asis"), [...new Set(ASIS_BRIEFS.flatMap((id) => briefs.find((b) => b.id === id).sources))]);
  r = await planSeries({ series: asisS, data, sourcesRoot: asisPack, allowlist: { ...allowlist }, pathEnv: noPath, safety });
  ok(r.planned.length === 5 && r.planned.every((p) => p.env === "C"), `«как было»: 5 runs in C${r.ready.ok ? "" : ": " + r.ready.checks.filter((c) => !c.ok).map((c) => c.detail).join("; ")}`);
  const asisSaved = loadSeries(data, "asis");
  for (const s of asisSaved.slots) finishRun(data, s.runs[0].runId, { signatures: sig(1.2, 11, -16) });
  const ap = seriesPairs({ series: asisSaved, data, withSeries: loadSeries(data, "main") });
  ok(ap.envs.join() === "gargona-v2,gargona-v1" && ap.pairs.length === 5 && ap.pairs.every((p) => p.runs["gargona-v2"] && p.runs["gargona-v1"]), "«как было» pairs C with the A run carried into the main series");

  // variant C: notes line and reference.md
  const vcS = initSeries({ kind: "variant-c", name: "vc", data, allowlist });
  saveSeries(data, vcS, { safety });
  approve(data, "vc", 2);
  const vcIds = [...new Set(["C1"].flatMap((id) => [...briefSourceIds(briefs.find((b) => b.id === id), "file"), ...briefSourceIds(briefs.find((b) => b.id === id), "notes")]))];
  const vcP = makePack(path.join(tmp, "pack-vc2"), [...new Set([...vcIds, ...briefs.filter((b) => b.group === "C").flatMap((b) => [...b.sources, `notes/${b.id}`])])]);
  r = await planSeries({ series: vcS, data, sourcesRoot: vcP, select: { slots: ["s01", "s02"] }, allowlist, pathEnv: noPath, safety });
  const notesRun = r.planned.find((p) => p.side === "ref-notes");
  const prompt = fs.readFileSync(path.join(notesRun.runDir, "prompt.txt"), "utf8");
  ok(prompt.includes(NOTES_LINE) && fs.existsSync(path.join(notesRun.runDir, "work", "in", "reference.md")) && !fs.existsSync(path.join(notesRun.runDir, "work", "in", "r3-file.bin")), "variant C notes: the brief gets the notes line, reference.md and no reference video");

  // ---------------------------------------------------------------- the monitor (E3.4)
  const items = [];
  const baseItems = [];
  MONITOR_BRIEFS.forEach((b, i) => {
    for (let rep = 1; rep <= 3; rep++) items.push({ id: `${b}-${rep}`, env: "gargona-v2", brief: b, repeat: rep, signatures: sig(0.4 + i * 0.3 + (rep - 1) * 3, 4 + i * 2 + (rep - 1) * 40, -35 + i + (rep - 1) * 9) });
    baseItems.push({ id: `${b}-cc`, env: "claude-code", brief: b, repeat: 1, signatures: sig(0.5 + i * 0.2, 5 + i, -20) });
  });
  const mv = monitorVendi(items, { baselineItems: baseItems });
  ok(mv.kind === "monitor" && Object.keys(mv.between.byRepeat).length === 3 && mv.within.briefs === 20 && mv.groups["claude-code"].n === 20, "monitor: between briefs per repeat, within each brief, and the Claude Code baseline in one pool");
  const holes = monitorVendi(items.filter((it) => !(it.brief === "B02" && it.repeat === 2)), { baselineItems: baseItems.filter((it) => it.brief !== "B04") });
  ok(holes.briefs.length === 18 && holes.leftOut.briefs.join() === "B02,B04" && Object.values(holes.between.byRepeat).every((x) => x.n === 18) && holes.groups["claude-code"].n === 18 && holes.within.briefs === 19, "monitor: equal samples — every repeat's pool and the baseline on the same 18 briefs; within a brief only briefs with all repeats");
  const collapsed = items.map((it) => ({ ...it, signatures: sig(0.5 + MONITOR_BRIEFS.indexOf(it.brief) * 0.4, 5 + MONITOR_BRIEFS.indexOf(it.brief) * 3, -30 + MONITOR_BRIEFS.indexOf(it.brief)) }));
  const mc = monitorVendi(collapsed, { baselineItems: baseItems });
  ok(Math.abs(mc.within.mean.all - 1) < 1e-6 && mv.within.mean.all > 1.05, `identical repeats give a within-brief score of 1 (${mc.within.mean.all.toFixed(3)}); varied repeats more (${mv.within.mean.all.toFixed(3)})`);
  const prevF = path.join(tmp, "monitor-prev.json");
  const curF = path.join(tmp, "monitor-cur.json");
  writeJson(prevF, mv);
  writeJson(curF, mc);
  const cmp = spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), "vendi-compare", "--previous", prevF, "--current", curF, "--scope", "within"], { encoding: "utf8", windowsHide: true });
  ok(cmp.status === 1 && /fell/.test(cmp.stdout), "vendi-compare --scope within fails a release whose repeats collapsed (> 15 % drop)");
  const same = spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), "vendi-compare", "--previous", prevF, "--current", prevF, "--scope", "within"], { encoding: "utf8", windowsHide: true });
  ok(same.status === 0, "vendi-compare --scope within passes an unchanged release");
  const between = spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), "vendi-compare", "--previous", prevF, "--current", prevF], { encoding: "utf8", windowsHide: true });
  ok(between.status === 0 && /"scope": "between"/.test(between.stdout), "vendi-compare between briefs reads the monitor report with the Claude Code baseline");

  // ---------------------------------------------------------------- score → G4 report
  const key = { schema: "gargona.bench-key/1", series: "pilot", envs: ["gargona-v2", "claude-code"], raters: ["R1", "R2", "R3"], pairs: {}, auto: plan.auto };
  for (const p of plan.pairs) key.pairs[p.pair] = { brief: p.brief, x: p.x.env, y: p.y.env };
  const rows = [];
  for (const rr of ["R1", "R2", "R3"]) for (const p of plan.pairs) rows.push({ rater: rr, pair: p.pair, brief: p.brief, lang_ok: "yes", q0_main: p.x.env === "gargona-v2" ? "X" : "Y", q9_confidence: "3", shown_first: "X", q8_defects_x: "", q8_defects_y: rr === "R2" ? "audio_clip" : "" });
  const score = scoreSeries({ key, rows, owner: "R1", vendi: v, groups: Object.fromEntries(briefs.map((b) => [b.id, b.group])) });
  const md = g4Report({ series: saved, status: seriesStatus({ series: saved, data, allowlist }), score, vendi: v, runs: seriesRuns({ series: saved, data }), keySha256: "sha256:feed" });
  ok(!/\{\{\w+\}\}/.test(md) && /\| 10 \| 0 \| 0 \| 10 \|/.test(md), "the G4 report fills every field of the template (W 10 with the brief Claude Code lost, L 0, T 0)");
  ok(/## 7\. Себестоимость и время/.test(md) && /\$1\.50/.test(md) && /Inter в заголовках/.test(md) && /0 из 10/.test(md) && /9 из 9/.test(md), "the report has cost medians and the share of Inter by environment");
  ok(/B05 claude-code: проигран: повторное скачивание/.test(md) && /2 попытки/.test(md), "the report lists the lost brief and the repeat");
  ok(/test-model/.test(md) && /abc1234/.test(md) && /sha256:feed/.test(md), "the report names model, build commit and the key's hash");
  ok(/## 12\. Остальные условия G4/.test(md) && /## 13\. Вывод/.test(md), "the other G4 conditions and the conclusion are left to people");
  ok(/^# Отчёт бенчмарка серии pilot \(G4 не применимо\)/.test(md) && /\*\*G4 не применимо\*\* \(серия pilot, брифов: 10\)/.test(md) && /\| 10 \| 0 \| 0 \| 10 \| не применимо \| не применимо \| не применимо \| не применимо \|/.test(md) && !/G4: да/.test(md), "a pilot report never shows a G4 verdict: «не применимо» in the heading, the row and the note");
  ok(/Выборка — брифы, которые сдали обе среды \(9/.test(md) && /сдала одна среда: B05/.test(md), "the report says Vendi is taken on the paired sample, with the reference");
  ok(/решение владельца после второго сбоя инфраструктуры — «repeat»/.test(md) && /3 попытки/.test(md), "the report lists the owner's decision and the third attempt");
  ok(/Сборка A в freeze серии \(мозг\) \| abc1234/.test(md), "the report names the frozen build");
  const mainMd = g4Report({ series: { ...saved, kind: "main" }, status: null, score: { ...score, score: { ...score.score, n: 30 }, g4: { ...score.g4, applicable: true, pass: true, lossesOk: true, vendi: { ok: true } } }, vendi: v, runs: [] });
  ok(/^# Отчёт бенчмарка к G4/.test(mainMd) && /\| да \| да \| да \|/.test(mainMd), "a main series of 30 briefs gets the G4 verdict");
  const glyphRun = (where) => ({ side: "gargona-v2", verdict: "delivered", run: where === "top" ? { typography: { fallbackGlyphs: 2 } } : { measures: { typography: { fallbackGlyphs: 3 } } } });
  ok(/\| 5 \(проверено 2\)/.test(g4Report({ series: saved, score, runs: [glyphRun("top"), glyphRun("measures")] })), "fallback glyphs are read from typography (the operator's field) and, for older logs, from measures.typography");

  // ---------------------------------------------------------------- the raters' offline page
  const raters = path.join(tmp, "raters");
  const rplan = planBlinding({ pairsDoc: pairs, raters: ["R1", "R2"], seed: "app", briefs, sideSeed: 2 });
  for (const p of rplan.pairs) for (const s of ["x", "y"]) write(path.join(raters, p.videos[s]), "v");
  for (const [rr, sh] of Object.entries(rplan.sheets)) write(path.join(raters, "sheets", `${rr}.csv`), toCsv(sh.rows, sh.columns));
  write(path.join(raters, "sheets", "INSTRUCTION.md"), "Смотрите оба ролика целиком.\n");
  write(path.join(raters, "sheets", "BRIEFS.md"), `# Брифы пар\n\n${rplan.pairs.map((p) => {
    const b = briefs.find((x) => x.id === p.brief);
    return `## ${p.pair} · ${p.brief}\n\n${b.formatLine}\n\n${b.prompt.split("\n").map((l) => "> " + l).join("\n")}\n`;
  }).join("\n")}`);
  const rubricText = fs.readFileSync(path.join(root, "docs", "bench", "rubric.md"), "utf8");
  const apps = buildRaterApps({ outDir: raters, rubricText, series: "gargona-main" });
  ok(apps.length === 2 && fs.existsSync(path.join(raters, "rate-R1.html")), "one page per rater next to videos/");
  const html = fs.readFileSync(path.join(raters, "rate-R1.html"), "utf8");
  ok(!/gargona|claude/i.test(html), "the page never names the environments, even for a series called «gargona-main» (the name never reaches the page)");
  ok(/"id":"[0-9a-f]{12}"/.test(html) && !/"series":/.test(html) && /"rate\/" \+ D\.id/.test(html), "the page keeps answers under a neutral id (a hash of the sheets), not under the series name");
  ok(buildRaterApps({ outDir: raters, rubricText, dryRun: true })[0].id === apps[0].id && apps[0].id === apps[1].id, "a rebuilt page has the same id, so the rater's answers are found again");
  ok(blindingId([["R1.csv", "a,b\r\n1,2\r\n"]]) === blindingId([["R1.csv", "a,b\n1,2\n"]]) && blindingId([["R1.csv", "x"]]) !== blindingId([["R1.csv", "y"]]), "another blinding gets another id (two series never share answers on file://)");
  ok(/Content-Security-Policy" content="default-src 'none'/.test(html) && !/https?:\/\//.test(html.replace(/http-equiv/g, "")), "the page loads nothing from the network (CSP, no URLs)");
  const dataJson = JSON.parse(html.match(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/)[1]);
  ok(dataJson.rows.length === 9 && dataJson.columns.join() === rplan.sheets.R1.columns.join() && dataJson.rows.map((x) => x.pair).join() === rplan.sheets.R1.rows.map((x) => x.pair).join(), "the page has the rater's own order of pairs and columns");
  ok(dataJson.rows.every((x) => dataJson.videos[x.pair].x === `videos/${x.pair}-x.mp4`) && dataJson.briefs[dataJson.rows[0].pair].prompt.length > 10, "videos and brief texts are wired by pair");
  const rq = rubricQuestions(rubricText);
  ok(dataJson.questions.q0_main.text === rq.q.Q0 && dataJson.questions.q7_less_template.text === rq.q.Q7 && dataJson.defects.length === 6, "the questions and defect labels are the rubric's own words");
  ok(html.includes("function sheetCsv(") && html.includes("function parseSheetCsv("), "the page embeds the same CSV code the tests run");
  // what the page writes is what the scorer reads
  const answers = {};
  for (const x of dataJson.rows) answers[x.pair] = { q0_main: "X", q1_idea: "Y", q8_defects_x: ["audio_clip", "other"], q9_confidence: "2", q10_notes: 'шаблон, "кавычки", запятая' };
  const csv = sheetCsv(dataJson.columns, dataJson.rows, answers);
  const parsed = parseCsv(csv);
  const rkey = { pairs: Object.fromEntries(rplan.pairs.map((p) => [p.pair, { brief: p.brief, x: p.x.env, y: p.y.env }])), raters: ["R1"], envs: rplan.envs };
  const val = validateRows(parsed, rkey);
  ok(val.errors.length === 0 && val.rows.length === 9 && val.rows[0].defects.x.join() === "audio_clip;other".split(";").join() && val.rows[0].langOk, `the page's CSV passes the scorer's validation${val.errors.length ? ": " + val.errors.join("; ") : ""}`);
  const back = parseSheetCsv(csv);
  ok(back.rows[0].q10_notes === 'шаблон, "кавычки", запятая' && back.rows[0].q8_defects_x.join() === "audio_clip,other", "a saved CSV reads back into the page (resume elsewhere)");
  fs.rmSync(path.join(raters, rplan.pairs[0].videos.y));
  ok(throws(() => buildRaterApps({ outDir: raters, rubricText }), /is missing/), "a missing video is refused");

  // ---------------------------------------------------------------- CLI
  const cli = (args, env = {}) => spawnSync(process.execPath, [path.join(root, "bench", "bench.mjs"), ...args], { encoding: "utf8", windowsHide: true, env: { ...process.env, CLAUDE_CONFIG_DIR: "", ...env } });
  const cdata = path.join(tmp, "cli-runs");
  fs.mkdirSync(cdata, { recursive: true });
  let c = cli(["series", "init", "--kind", "pilot", "--name", "p1", "--data", cdata]);
  ok(c.status === 0 && fs.existsSync(path.join(cdata, "series", "p1", "series.json")) && /20 slots over 4 days/.test(c.stdout), `CLI series init writes series.json${c.status ? ": " + c.stderr : ""}`);
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", windowsHide: true }).stdout.trim();
  ok(/build: [0-9a-f]{40} \(git HEAD/.test(c.stdout) && readJson(path.join(cdata, "series", "p1", "series.json")).freeze.build === head, "CLI series init freezes the build of this checkout by default (git HEAD)");
  c = cli(["series", "init", "--kind", "pilot", "--name", "p2", "--data", cdata, "--build", "1234567", "--dry-run"]);
  ok(c.status === 0 && !/git HEAD/.test(c.stdout), "CLI series init --build takes the operator's commit");
  c = cli(["series", "init", "--kind", "pilot", "--name", "p2", "--data", cdata, "--build", "not-a-commit"]);
  ok(c.status === 2 && /--build not-a-commit/.test(c.stderr), "CLI series init refuses a build that is not a commit");
  c = cli(["series", "init", "--kind", "pilot", "--name", "p1", "--data", cdata]);
  ok(c.status === 2 && /never re-initialised/.test(c.stderr), "CLI refuses to re-initialise a series");
  c = cli(["series", "approval-template", "--name", "p1", "--data", cdata]);
  ok(c.status === 0 && /"approvedBy": ""/.test(c.stdout) && !fs.existsSync(path.join(cdata, "series", "p1", "approval.json")), "CLI approval-template prints and never writes approval.json");
  c = cli(["series", "check", "--name", "p1", "--data", cdata]);
  ok(c.status === 1 && /FAIL allowlist-frozen/.test(c.stdout) && /FAIL approval/.test(c.stdout), "CLI series check fails while the allowlist is not frozen and nothing is approved");
  c = cli(["series", "plan", "--name", "p1", "--data", cdata, "--dry-run"]);
  ok(c.status === 0 && /\[dry run\] would plan s01 B01 gargona-v2/.test(c.stdout) && !fs.readdirSync(cdata).some((n) => /^r[0-9a-f]{8}$/.test(n)), "CLI series plan --dry-run creates nothing");
  c = cli(["series", "plan", "--name", "p1", "--data", cdata]);
  ok(c.status === 1 && /not planned/.test(c.stdout), "CLI series plan refuses until the checks pass");
  c = cli(["series", "status", "--name", "p1", "--data", cdata]);
  ok(c.status === 0 && /unplanned 20/.test(c.stdout) && /series plan --name p1/.test(c.stdout), "CLI series status shows the slots and the next step");
  c = cli(["series", "sources-template", "--name", "p1", "--data", cdata]);
  ok(c.status === 0 && /"A1"/.test(c.stdout) && /"basis": ""/.test(c.stdout), "CLI sources-template lists the series' sources");
  c = cli(["series", "status", "--name", "p1"], { GARGONA_BENCH_DATA: "" });
  ok(c.status === 2 && /GARGONA_BENCH_DATA/.test(c.stderr), "CLI needs the data folder");
  c = cli(["rater-app", "--raters", path.join(tmp, "nowhere")]);
  ok(c.status === 2 && /run node bench\/bench\.mjs blind first/.test(c.stderr), "CLI rater-app needs a blinded folder");
  // series report: the key is the one its blinding log recorded, and every file is of this series
  const keyDir = path.join(tmp, "cli-key");
  const keyDoc = { ...key, series: "p1" };
  const keyText = JSON.stringify(keyDoc, null, 2) + "\n";
  write(path.join(keyDir, "key-p1.json"), keyText);
  writeJson(path.join(keyDir, "blind-log-p1.json"), { schema: "gargona.bench-blind/1", series: "p1", keySha256: sha256(keyText) });
  const scoreFile = path.join(tmp, "score-p1.json");
  writeJson(scoreFile, { ...score, series: "p1" });
  c = cli(["series", "report", "--name", "p1", "--data", cdata, "--score", scoreFile, "--key", path.join(keyDir, "key-p1.json")]);
  ok(c.status === 0 && c.stdout.includes(sha256(keyText)) && /G4 не применимо/.test(c.stdout), `CLI series report checks the key against its blinding log and prints its hash${c.status ? ": " + c.stderr : ""}`);
  write(path.join(keyDir, "key-p1.json"), keyText.replace('"R1"', '"R9"'));
  c = cli(["series", "report", "--name", "p1", "--data", cdata, "--score", scoreFile, "--key", path.join(keyDir, "key-p1.json")]);
  ok(c.status === 2 && /the key changed after blinding/.test(c.stderr), "CLI series report refuses a key that differs from the hash in its blinding log");
  fs.rmSync(path.join(keyDir, "blind-log-p1.json"));
  write(path.join(keyDir, "key-p1.json"), keyText);
  c = cli(["series", "report", "--name", "p1", "--data", cdata, "--score", scoreFile, "--key", path.join(keyDir, "key-p1.json")]);
  ok(c.status === 2 && /blind-log-p1\.json is missing/.test(c.stderr), "CLI series report refuses a key without its blinding log");
  writeJson(scoreFile, { ...score, series: "pilot" });
  c = cli(["series", "report", "--name", "p1", "--data", cdata, "--score", scoreFile]);
  ok(c.status === 2 && /--score is of series "pilot", not "p1"/.test(c.stderr), "CLI series report refuses a score of another series");
  const vendiFile = path.join(tmp, "vendi-pilot.json");
  writeJson(vendiFile, v);
  writeJson(scoreFile, { ...score, series: "p1" });
  c = cli(["series", "report", "--name", "p1", "--data", cdata, "--score", scoreFile, "--vendi", vendiFile]);
  ok(c.status === 2 && /--vendi is of series "pilot", not "p1"/.test(c.stderr), "CLI series report refuses a Vendi report of another series");
} finally {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* junctions on Windows: removed with the folder */
  }
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
