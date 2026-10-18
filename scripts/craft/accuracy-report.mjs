// Accuracy of the defect signals and the codes report for G4 (plan 18 E1.4, E1.5; note 17 §13). No network,
// no model call: it reads JSON files and writes JSON and Markdown. Uses the built dist/main/craft
// (scripts/craft/lib/load.mjs): build it first (npm run build:main).
//
//   node scripts/craft/accuracy-report.mjs --out <dir>
//     [--pairs <run.json>]        a minimal-pair run for the ≥ 60-pair count: the held-out extended set,
//                                 node test/craft-pairs.mjs --extended 60 --seed 4 --held-out-ok 4 --json run.json (seed 4 is
//                                 single-use: only with the owner's «да»)
//     [--bundle <folder>]         the labelling bundle folder (make-bundle.mjs --out): its key.json and every
//                                 labels*.json in it (the files the labellers sent back, put there)
//     [--key <key.json>]          the key of the labelling bundle (scripts/craft/labelling/make-bundle.mjs)
//     [--labels <a.json> <b.json> …]   the labellers' answers (gargona.craft-labels/1); a folder or a pattern
//                                 (labels-*.json) is expanded here — PowerShell and cmd do not expand it;
//                                 none yet → «разметка не получена»
//     [--detector <run.json>]     the run with the labelled pairs reviewed (node test/craft-pairs.mjs --json run.json);
//                                 default: --pairs when it has them
//     [--refunds <cases.jsonl>]   auto-refund decisions checked by people: the gateway's GET /admin/checks/cases,
//                                 one JSON object a line: { "jobId", "gateway", "craftCode"?, "action"?: "refund" |
//                                 "regenerate" | "shadow", "human": "defect" | "not-defect" | "unsure", … } —
//                                 "shadow": a keep-out where only the RefundPolicy held the refund back
//                                 (GenDecision.shadowRefund), checked all the same
//     [--created <ISO date>]      the report's date (default now)
//     [--dry-run]                 the synthetic fixtures of test/fixtures/craft/accuracy/ for every input not
//                                 given (key, three labellers, the judge's run, an invented extended run, refund
//                                 cases): checks the whole chain before the real files arrive
//
// Any synthetic input (--dry-run, a file marked `synthetic: true`, a bundle id «synthetic…») marks every
// output «СИНТЕТИКА» (JSON `synthetic`, a Markdown banner, the first line printed): never G4 evidence.
//
// Writes into <dir> (created when missing; only these names): accuracy.json and accuracy.md (with a key),
// codes-report.json and codes-report.md. Exit 0 with the reports, whatever they say; 2 bad arguments;
// 4 dist/main/craft is not built.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readText } from "./lib/text.mjs";

const args = process.argv.slice(2);
const usage = "usage: node scripts/craft/accuracy-report.mjs --out <dir> [--pairs run.json] [--bundle <folder> | --key key.json [--labels a.json …]] [--detector run.json] [--refunds cases.jsonl] [--created ISO] [--dry-run]";
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
const known = new Set(["--out", "--pairs", "--bundle", "--key", "--labels", "--detector", "--refunds", "--created", "--dry-run"]);
for (const a of args) if (a.startsWith("--") && !known.has(a)) fail(`unknown option ${a}`);
for (const n of known) if (args.filter((a) => a === n).length > 1) fail(`${n} given twice`);
const one = (n) => {
  const i = args.indexOf(n);
  if (i < 0) return null;
  const v = args[i + 1];
  if (!v || v.startsWith("--")) fail(`${n} needs a value`);
  return v;
};
const many = (n) => {
  const i = args.indexOf(n);
  if (i < 0) return [];
  const out = [];
  for (let k = i + 1; k < args.length && !args[k].startsWith("--"); k++) out.push(args[k]);
  return out;
};
const dryRun = args.includes("--dry-run");
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "test", "fixtures", "craft", "accuracy");
const outDir = one("--out");
if (!outDir) fail("--out <dir> is required");
const readJson = (p, what) => {
  try {
    return JSON.parse(readText(path.resolve(p)));
  } catch (e) {
    return fail(`${what}: cannot read ${p} as JSON (${e.code || e.message})`);
  }
};
/** A labels argument: a file, a folder (its labels*.json) or a pattern with * in the file name. */
const expand = (arg) => {
  const p = path.resolve(arg);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return fs.readdirSync(p).filter((n) => /^labels.*\.json$/i.test(n)).sort().map((n) => path.join(p, n));
  const base = path.basename(arg);
  if (!base.includes("*")) return [p];
  const dir = path.dirname(p);
  const re = new RegExp(`^${base.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
  const hits = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).sort().map((n) => path.join(dir, n)) : [];
  if (!hits.length) console.error(`! ${arg}: no file matches`);
  return hits;
};

const { loadBuilt, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let core;
try {
  core = loadBuilt("core/index.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  console.log(JSON.stringify({ error: { kind: "not-built", message: e.message } }));
  process.exit(4);
}

const created = one("--created") ?? new Date().toISOString();
if (Number.isNaN(Date.parse(created))) fail("--created: an ISO date");
const bundleDir = one("--bundle");
if (bundleDir && (one("--key") || many("--labels").length)) fail("--bundle takes the key and the labels from the folder: not with --key or --labels");
if (bundleDir && !(fs.existsSync(path.resolve(bundleDir)) && fs.statSync(path.resolve(bundleDir)).isDirectory())) fail(`--bundle: ${bundleDir} is not a folder`);
const fx = (name) => path.join(fixtures, name);
const pairsFile = one("--pairs") ?? (dryRun ? fx("run-ext.json") : null);
const keyFile = bundleDir ? path.join(bundleDir, "key.json") : (one("--key") ?? (dryRun ? fx("key.json") : null));
const labelFiles = bundleDir ? expand(bundleDir) : many("--labels").length ? many("--labels").flatMap(expand) : dryRun && !one("--key") ? expand(fixtures) : [];
const detFile = one("--detector") ?? (dryRun && !one("--key") && !bundleDir ? fx("run.json") : null);
const refundsFile = one("--refunds") ?? (dryRun ? fx("refund-cases.jsonl") : null);
if (!keyFile && (many("--labels").length || one("--detector"))) fail("--labels and --detector need --key (or --bundle)");

const synthetic = [];
if (dryRun) synthetic.push("--dry-run: фикстуры test/fixtures/craft/accuracy/");
const mark = (x, what) => {
  const r = core.syntheticReason(x, what);
  if (r && !synthetic.includes(r)) synthetic.push(r);
};

const pairs = pairsFile ? readJson(pairsFile, "--pairs") : null;
if (pairs && !Array.isArray(pairs.table)) fail("--pairs: not a minimal-pair run (no table): node test/craft-pairs.mjs --json run.json");
if (pairs) mark(pairs, "пары");

let accuracy = null;
if (keyFile) {
  const key = readJson(keyFile, "--key");
  const kp = core.labelProblems(key, "key");
  if (kp.length) fail(`--key: ${kp.slice(0, 3).join("; ")}`);
  mark(key, "ключ");
  const labels = [];
  for (const f of labelFiles) {
    const l = readJson(f, "--labels");
    const lp = core.labelProblems(l, "labels");
    if (lp.length) console.error(`! ${f} left out: ${lp.slice(0, 2).join("; ")}`);
    else {
      labels.push(l);
      mark(l, `разметка ${l.labeller}`);
    }
  }
  const run = detFile ? readJson(detFile, "--detector") : pairs;
  if (detFile) mark(run, "прогон судьи");
  const detector = run ? core.detectorAnswers(key, run) : {};
  accuracy = core.scoreLabelled(key, labels, detector, { createdAt: created, synthetic });
  const n = Object.keys(key.items).length;
  if (n !== core.LABEL_SET_SIZE) console.error(`! the key has ${n} pairs, the labelled set is ${core.LABEL_SET_SIZE}`);
}

let refunds = null;
if (refundsFile) {
  let text;
  try {
    text = readText(path.resolve(refundsFile));
  } catch (e) {
    fail(`--refunds: cannot read ${refundsFile} (${e.code || e.message})`);
  }
  refunds = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let c;
    try {
      c = JSON.parse(line);
    } catch {
      return console.error(`! ${refundsFile}:${i + 1} left out: not JSON`);
    }
    const p = core.refundCaseProblems(c);
    if (p.length) console.error(`! ${refundsFile}:${i + 1} left out: ${p.join("; ")}`);
    else {
      refunds.push(c);
      mark(c, "случаи возврата");
    }
  });
}

// the accuracy report is built before the cases are read: mark it with what the cases added too
if (accuracy && synthetic.length) accuracy.synthetic = { reasons: [...synthetic] };
const report = core.codesReport({ pairs, accuracy, refunds, createdAt: created, synthetic });
const dir = path.resolve(outDir);
if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) fail(`--out: ${outDir} is not a folder`);
fs.mkdirSync(dir, { recursive: true });
const written = [];
const write = (name, text) => {
  fs.writeFileSync(path.join(dir, name), text);
  written.push(name);
};
if (accuracy) {
  write("accuracy.json", JSON.stringify(accuracy, null, 1) + "\n");
  write("accuracy.md", core.accuracyMarkdown(accuracy));
}
write("codes-report.json", JSON.stringify(report, null, 1) + "\n");
write("codes-report.md", core.codesReportMarkdown(report));
if (report.synthetic) console.log(`SYNTHETIC — СИНТЕТИКА, пробный прогон, не для G4 (${report.synthetic.reasons.join("; ")})`);
console.log(report.verdict.summary);
for (const c of report.codes) console.log(`  ${c.group.padEnd(6)} ${c.verdict.padEnd(15)} ${c.why}`);
console.log(`  refund policy: ${JSON.stringify({ threshold: report.policy.threshold, metricPrecision: report.policy.metricPrecision })}${Object.entries(report.policy.codes).map(([k, v]) => `
    ${k.padEnd(14)} ${v.enabled ? "on " : "off"} ${v.why}`).join("")}`);
console.log(`  ${report.synthetic ? "# synthetic, do not load: " : ""}${report.env}`);
if (accuracy) console.log(`  labels: ${accuracy.status}, ${accuracy.labellers.length} labeller(s), judge vs key ${accuracy.overall.vsKey.rate == null ? "—" : `${Math.round(accuracy.overall.vsKey.rate * 100)} %`} on ${accuracy.overall.vsKey.n}`);
console.log(`  ready for G4: ${report.readiness.map((r) => `${r.what} ${r.ok ? "yes" : "no"}`).join(", ")}${report.readiness.filter((r) => !r.ok).map((r) => `\n    ${r.what}: ${r.detail}`).join("")}`);
console.log(`written to ${dir}: ${written.join(", ")}`);
