// «Взгляд мастера» v0 on the minimal pairs (plan 18 E1.2, E1.5; note 17 §13): every pair is the same
// clip with and without one defect (test/fixtures/craft/pairs.json, media built locally by
// scripts/craft/make-pairs.mjs). For each implemented code: the defect side must be flagged with that
// code at the right time, the clean side must stay silent; controls (a legitimate variant) too.
// Every report must be a valid gargona.craft-report/1. Stage-0 acceptance: accuracy ≥ 85 % per code.
//   node test/craft-pairs.mjs [--only D1,Z6] [--json out.json]
//   node test/craft-pairs.mjs --extended [60]   the seeded extended set: ≥ 60 pairs per code (acceptance count)
//   node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4   a held-out extended set (seed 0 is the one
//                                                      thresholds were tuned on; 1 was spent in sprint 1, 2 and 3 in
//                                                      sprints 2–3: М11, Н3 — src/craft/docs/minimal-pairs.md). A seed
//                                                      that is not in NOT_HELD_OUT (src/craft/core/accuracy.ts) is
//                                                      single-use (G4's measurement, only after the owner's «да»): it
//                                                      runs only when named again with --held-out-ok <seed> (or
//                                                      GARGONA_HELD_OUT_OK=<seed>); otherwise exit 2, nothing built
//   --families D1,Z6c     extended: only these generator families;   --keep   keep the extended media afterwards
// The extended set is generated on demand, one family at a time, into <os temp>/gargona-craft-pairs-ext[-s<S>]/:
// each family is built, reviewed and its media deleted before the next one (≈ 100–200 MB on disk at a
// time instead of ≈ 1.7 GB); the generator is deterministic, so the same seed rebuilds the same files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { loadCraft, root } from "./fixtures/craft/build.mjs";
import { electronEnv } from "./lib/electron-env.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1].split(",")) : null;
const jsonOut = args.includes("--json") ? path.resolve(args[args.indexOf("--json") + 1]) : null;
const extended = args.includes("--extended") ? Number(args[args.indexOf("--extended") + 1]) || 60 : 0;
const seed = args.includes("--seed") ? Math.max(0, Math.floor(Number(args[args.indexOf("--seed") + 1]) || 0)) : 0;
const families = args.includes("--families") ? new Set(args[args.indexOf("--families") + 1].split(",")) : null;
const keep = args.includes("--keep");
const core = loadCraft("core/index.js");
// a held-out seed is spent by looking at it: refused unless named twice, with a banner when it runs
const heldOut = extended > 0 && !core.NOT_HELD_OUT.includes(seed);
const heldOutOk = args.includes("--held-out-ok") ? args[args.indexOf("--held-out-ok") + 1] : process.env.GARGONA_HELD_OUT_OK;
if (heldOut && String(heldOutOk ?? "").trim() !== String(seed)) {
  console.log(`✗ seed ${seed} is held out (spent seeds, NOT_HELD_OUT: ${core.NOT_HELD_OUT.join(", ")}) and single-use: it is G4's measurement, run only after the owner's «да». Run it with --held-out-ok ${seed} (or GARGONA_HELD_OUT_OK=${seed}), then add ${seed} to NOT_HELD_OUT (src/craft/core/accuracy.ts). Nothing was built or run.`);
  process.exit(2);
}
if (heldOut) console.log(`!!! SINGLE-USE — ОДНОРАЗОВО: seed ${seed} is held out and this run spends it. Afterwards add ${seed} to NOT_HELD_OUT (src/craft/core/accuracy.ts) before any threshold change; the next held-out seed is ${seed + 1}.`);
const { reviewMedia } = loadCraft("signals/review.js");
const fixtures = path.join(root, "test", "fixtures", "craft");
const pairsDir = extended ? path.join(os.tmpdir(), `gargona-craft-pairs-ext${seed ? `-s${seed}` : ""}`) : path.join(fixtures, "pairs");
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

// ---------------------------------------------------------------- media (built here when missing)
// generators side by side (the extended set is about a thousand pairs); each builds only what is missing
const shards = extended ? Math.max(2, Math.min(8, os.cpus().length >> 2)) : 1;
async function build(codes) {
  const extra = extended ? ["--extended", String(extended), "--seed", String(seed), ...(heldOut ? ["--held-out-ok", String(seed)] : [])] : [];
  if (codes) extra.push("--codes", codes);
  const n = codes === "-" ? 1 : shards;
  const errs = await Promise.all(Array.from({ length: n }, (_, k) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, "scripts", "craft", "make-pairs.mjs"), ...extra, "--shard", `${k}/${n}`], { cwd: root, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (x) => (err += x));
    child.on("close", (code) => resolve(code === 0 ? null : err.slice(-1500)));
  })));
  if (errs.some(Boolean)) {
    console.log(`✗ could not build the pairs:\n${errs.filter(Boolean).join("\n")}`);
    process.exit(1);
  }
}
// the extended manifest first (no media: "--codes -" matches no family), then one family at a time
await build(extended ? "-" : null);
const manifest = JSON.parse(fs.readFileSync(extended ? path.join(pairsDir, "manifest.json") : path.join(fixtures, "pairs.json"), "utf8"));
const famOf = (p) => (extended ? p.id.split("-")[1] : "all");
const pairs = manifest.pairs.filter((p) => (!only || only.has(p.code.split(".")[0]) || only.has(p.id)) && (!families || families.has(famOf(p))));
const groups = new Map();
for (const p of pairs) groups.set(famOf(p), [...(groups.get(famOf(p)) || []), p]);

// ---------------------------------------------------------------- reviews
const reports = new Map(); // "<id>/<side>" → report
const onDisk = (p) => fs.existsSync(path.join(pairsDir, p.files.clean)) && fs.existsSync(path.join(pairsDir, p.files.defect));
let present = 0;
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}
const t0 = Date.now();
const fixed = { createdAt: "2026-10-18T00:00:00.000Z" };
for (const [fam, group] of groups) {
  if (extended) await build(fam);
  present += group.filter(onDisk).length;
  const videoJobs = group.filter((p) => p.kind === "video").flatMap((p) => ["clean", "defect"].map((side) => ({ p, side })));
  await pool(videoJobs, Math.max(2, Math.min(6, os.cpus().length >> 2)), async ({ p, side }) => {
    try {
      const r = await reviewMedia(path.join(pairsDir, p.files[side]), { origin: p.origin, cuts: p.context.cuts ?? null, beats: p.context.beats ?? null, platform: p.context.platform ?? null, id: `${p.id}-${side}`, ...fixed });
      reports.set(`${p.id}/${side}`, r);
    } catch (e) {
      ok(false, `${p.id} ${side}: review failed: ${e.message}`);
    }
  });
  // motion: one Electron process maps every composition with per-frame glyph boxes
  const motion = group.filter((p) => p.kind === "motion");
  if (motion.length) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-pairs-"));
    const jobs = motion.flatMap((p) => ["clean", "defect"].map((side) => ({ file: path.join(pairsDir, p.files[side]), out: path.join(tmp, `${p.id}-${side}.json`), width: p.params.width, height: p.params.height, duration: p.params.duration, params: p.params.comp?.[side] ?? {}, fps: 30, frames: 10, glyphs: true })));
    // offscreen windows only (GARGONA_OFFSCREEN=1): nothing ever shows on the desktop
    const env = electronEnv();
    // a few Electron processes side by side, each mapping its share of the compositions
    const chunks = Math.min(4, Math.ceil(jobs.length / 20));
    await Promise.all(Array.from({ length: chunks }, (_, c) => new Promise((resolve) => {
      const list = path.join(tmp, `jobs-${c}.json`);
      fs.writeFileSync(list, JSON.stringify(jobs.filter((_, i) => i % chunks === c)));
      const child = spawn(require("electron"), [path.join(root, "scripts", "craft", "anim-map.mjs"), "--batch", list], { env, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (b) => (err += b));
      child.on("close", (code) => {
        if (code !== 0) ok(false, `anim-map batch ${c} failed: ${err.slice(-600)}`);
        resolve();
      });
    })));
    for (const p of motion)
      for (const side of ["clean", "defect"]) {
        const f = path.join(tmp, `${p.id}-${side}.json`);
        if (!fs.existsSync(f)) continue;
        const map = JSON.parse(fs.readFileSync(f, "utf8"));
        reports.set(`${p.id}/${side}`, core.reviewAnimMap(map, { platform: p.context.platform ?? null, mode: p.context.mode ?? undefined, path: p.files[side], id: `${p.id}-${side}`, ...fixed }));
      }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  for (const p of group.filter((x) => x.kind === "text"))
    for (const side of ["clean", "defect"]) reports.set(`${p.id}/${side}`, core.reviewCues(fs.readFileSync(path.join(pairsDir, p.files[side]), "utf8"), { language: p.context.language, origin: p.origin, path: p.files[side], id: `${p.id}-${side}`, ...fixed }));
  // generated on demand: this family's media go before the next family is built
  if (extended && !keep) for (const p of group) fs.rmSync(path.join(pairsDir, p.id), { recursive: true, force: true });
  if (extended) console.log(`  ${fam}: ${group.length} pairs reviewed`);
}
if (extended && !keep) fs.rmSync(pairsDir, { recursive: true, force: true });
ok(manifest.pairs.length >= 60 && present === pairs.length, `${pairs.length} of ${manifest.pairs.length} ${extended ? `extended (seed ${manifest.seed ?? 0}) ` : ""}minimal pairs built and reviewed (${pairs.filter((p) => p.control).length} controls)${extended && !keep ? "; extended media deleted after counting" : ""}`);
console.log(`  ${reports.size} reviews in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const missing = pairs.flatMap((p) => ["clean", "defect"].filter((s) => !reports.has(`${p.id}/${s}`)).map((s) => `${p.id}/${s}`));
ok(!missing.length, `every side of every pair was reviewed${missing.length ? ` — missing ${missing.length}: ${missing.slice(0, 6).join(", ")}` : ""}`);

// ---------------------------------------------------------------- every report is valid
const invalid = [...reports].filter(([, r]) => !core.validateReport(r).ok);
ok(!invalid.length, `every report is a valid ${core.CRAFT_REPORT_SCHEMA}${invalid.length ? `: ${invalid.slice(0, 3).map(([k, r]) => `${k}: ${core.validateReport(r).problems.slice(0, 2).map((x) => `${x.path} ${x.message}`).join("; ")}`).join(" | ")}` : ""}`);
ok([...reports.values()].every((r) => !("score" in r) && r.automatic === true), "no overall score in any report; all marked automatic");

// ---------------------------------------------------------------- accuracy per code
const counted = (r) => r.findings.filter((f) => core.counts(f) && f.severity !== "question");
const overlaps = (a, b) => !a || !b || (a[0] <= b[1] + 0.25 && b[0] <= a[1] + 0.25);
const per = new Map();
const cleanNoise = [];
const extras = [];
for (const p of pairs) {
  const clean = reports.get(`${p.id}/clean`);
  const defect = reports.get(`${p.id}/defect`);
  if (!clean || !defect) continue;
  const stat = per.get(p.code) || { n: 0, tp: 0, fn: 0, tn: 0, fp: 0, controls: 0, misses: [], skipped: false };
  per.set(p.code, stat);
  // a code is implemented once a pair ran it (a control may skip it for want of input: Ис8 on music)
  stat.ran = stat.ran || [clean, defect].some((r) => r.engine.detectors.some((d) => d.id === p.code));
  stat.skipped = !stat.ran && [clean, defect].some((r) => r.skipped.some((s) => s.code === p.code && s.reason === "not-implemented") || !r.engine.detectors.some((d) => d.id === p.code));
  for (const f of counted(clean)) cleanNoise.push(`${p.id}/clean: ${f.code} ${JSON.stringify(f.time)} — ${f.evidence.measured}`);
  const exp = p.expected.defect[0];
  const found = counted(defect).filter((f) => f.code === p.code);
  if (p.control) {
    stat.controls++;
    stat.n++;
    if (found.length) {
      stat.fp++;
      stat.misses.push(`${p.id} (control) flagged: ${found[0].evidence.measured}`);
    } else stat.tn++;
    for (const f of counted(defect).filter((f) => f.code !== p.code)) cleanNoise.push(`${p.id}/control: ${f.code} — ${f.evidence.measured}`);
    if (!clean.findings.some((f) => f.code === p.code)) stat.tn++;
    else stat.fp++;
    continue;
  }
  stat.n++;
  if (found.some((f) => overlaps(f.time, exp.time))) stat.tp++;
  else {
    stat.fn++;
    stat.misses.push(`${p.id} missed${found.length ? ` (found at ${JSON.stringify(found[0].time)}, expected ${JSON.stringify(exp.time)})` : ""}: ${p.title}`);
  }
  if (clean.findings.some((f) => f.code === p.code && core.counts(f))) stat.fp++;
  else stat.tn++;
  for (const f of counted(defect).filter((f) => f.code !== p.code)) extras.push(`${p.id}/defect also: ${f.code} — ${f.evidence.measured}`);
}
console.log("\n  code                     pairs  defect found  clean silent  accuracy");
const table = [];
for (const [code, s] of [...per].sort()) {
  const acc = (s.tp + s.tn) / Math.max(1, s.tp + s.tn + s.fp + s.fn);
  table.push({ code, ...s, accuracy: acc });
  console.log(`  ${code.padEnd(24)} ${String(s.n).padStart(5)}  ${`${s.tp}/${s.n - s.controls}`.padStart(12)}  ${`${s.tn}/${s.n + s.controls}`.padStart(12)}  ${s.skipped ? "not implemented" : `${(acc * 100).toFixed(0)} %`}`);
}
console.log("");
for (const row of table) {
  if (row.skipped) {
    console.log(`  - ${row.code}: not implemented yet (pairs kept for labelling)`);
    continue;
  }
  ok(row.accuracy >= 0.85, `${row.code}: accuracy ${(row.accuracy * 100).toFixed(0)} % ≥ 85 % on ${row.n} pair(s)${row.misses.length ? ` — ${row.misses.join("; ")}` : ""}`);
}
// one defect, one finding: a click both cut windows see is reported once (params.reportOnce)
const once = pairs.filter((p) => p.params?.reportOnce && reports.get(`${p.id}/defect`));
if (once.length) ok(once.every((p) => counted(reports.get(`${p.id}/defect`)).filter((f) => f.code === p.code).length === 1), `one defect seen from two cuts is one finding (${once.map((p) => `${p.id}: ${counted(reports.get(`${p.id}/defect`)).filter((f) => f.code === p.code).length}`).join(", ")})`);
ok(!cleanNoise.length, `clean sides and controls carry no findings at all${cleanNoise.length ? `:\n    ${cleanNoise.join("\n    ")}` : ""}`);
if (extras.length) console.log(`  related codes on defect sides (not errors):\n    ${extras.join("\n    ")}`);
const gateOk = pairs.filter((p) => !p.control && reports.get(`${p.id}/defect`)?.findings.some((f) => f.code === p.code && f.severity === "critical")).every((p) => reports.get(`${p.id}/defect`).gates[0].status === "fail");
ok(gateOk, "a critical defect fails the defects gate");
ok(pairs.filter((p) => reports.get(`${p.id}/clean`)).every((p) => reports.get(`${p.id}/clean`).gates[0].status !== "fail"), "clean sides pass the defects gate");
// a still that may be intended is still seen, and asked about (17 §4.7): a question without an auto-fix
const stills = pairs.filter((p) => p.control && p.code === "D2.frozen-frames" && reports.get(`${p.id}/defect`));
if (stills.length) ok(stills.every((p) => reports.get(`${p.id}/defect`).findings.some((f) => f.code === p.code && f.severity === "question" && !f.fixes.some((x) => x.auto))), `a still at the end of motion or of a live edit is asked as a question, never fixed by itself (${stills.map((p) => p.id).join(", ")})`);
// seed and size travel with the table: the codes report (scripts/craft/accuracy-report.mjs) only counts a held-out set
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ generator: manifest.generator, seed: extended ? (manifest.seed ?? seed) : null, extended: extended || null, families: families ? [...families] : null, only: only ? [...only] : null, table, cleanNoise, extras, reports: Object.fromEntries(reports) }, null, 1));
console.log(failures ? `\n${failures} failure(s)` : "\nall minimal-pair checks passed");
process.exit(failures ? 1 : 0);
