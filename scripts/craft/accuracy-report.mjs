// Accuracy of the defect signals and the codes report for G4 (plan 18 E1.4, E1.5; note 17 §13). No network,
// no model call: it reads JSON files and writes JSON and Markdown. Uses the built dist/main/craft
// (scripts/craft/lib/load.mjs): build it first (npm run build:main).
//
//   node scripts/craft/accuracy-report.mjs --out <dir>
//     [--pairs <run.json>]        a minimal-pair run for the ≥ 60-pair count: the held-out extended set,
//                                 node test/craft-pairs.mjs --extended 60 --seed 4 --json run.json
//     [--key <key.json>]          the key of the labelling bundle (scripts/craft/labelling/make-bundle.mjs)
//     [--labels <a.json> <b.json> …]   the labellers' answers (gargona.craft-labels/1); none yet → «разметка не получена»
//     [--detector <run.json>]     the run with the labelled pairs reviewed (node test/craft-pairs.mjs --json run.json);
//                                 default: --pairs when it has them
//     [--refunds <cases.jsonl>]   auto-refund decisions checked by people, one JSON object a line:
//                                 { "jobId", "gateway", "craftCode"?, "action"?: "refund" | "regenerate" | "shadow",
//                                   "human": "defect" | "not-defect" | "unsure", … } — "shadow": a keep-out where only
//                                 the RefundPolicy held the refund back (GenDecision.shadowRefund), checked all the same
//     [--created <ISO date>]      the report's date (default now)
//
// Writes into <dir> (created when missing; only these names): accuracy.json and accuracy.md (with --key),
// codes-report.json and codes-report.md. Exit 0 with the reports, whatever they say; 2 bad arguments;
// 4 dist/main/craft is not built.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const usage = "usage: node scripts/craft/accuracy-report.mjs --out <dir> [--pairs run.json] [--key key.json [--labels a.json …] [--detector run.json]] [--refunds cases.jsonl] [--created ISO]";
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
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
const known = new Set(["--out", "--pairs", "--key", "--labels", "--detector", "--refunds", "--created"]);
for (const a of args) if (a.startsWith("--") && !known.has(a)) fail(`unknown option ${a}`);
const outDir = one("--out");
if (!outDir) fail("--out <dir> is required");
const readJson = (p, what) => {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(p), "utf8"));
  } catch (e) {
    return fail(`${what}: cannot read ${p} as JSON (${e.code || e.message})`);
  }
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
const pairsFile = one("--pairs");
const pairs = pairsFile ? readJson(pairsFile, "--pairs") : null;
if (pairs && !Array.isArray(pairs.table)) fail("--pairs: not a minimal-pair run (no table): node test/craft-pairs.mjs --json run.json");

let accuracy = null;
const keyFile = one("--key");
if (keyFile) {
  const key = readJson(keyFile, "--key");
  const kp = core.labelProblems(key, "key");
  if (kp.length) fail(`--key: ${kp.slice(0, 3).join("; ")}`);
  const labels = [];
  for (const f of many("--labels")) {
    const l = readJson(f, "--labels");
    const lp = core.labelProblems(l, "labels");
    if (lp.length) console.error(`! ${f} left out: ${lp.slice(0, 2).join("; ")}`);
    else labels.push(l);
  }
  const detFile = one("--detector");
  const run = detFile ? readJson(detFile, "--detector") : pairs;
  const detector = run ? core.detectorAnswers(key, run) : {};
  accuracy = core.scoreLabelled(key, labels, detector, { createdAt: created });
}
if (!keyFile && (many("--labels").length || one("--detector"))) fail("--labels and --detector need --key");

let refunds = null;
const refundsFile = one("--refunds");
if (refundsFile) {
  let text;
  try {
    text = fs.readFileSync(path.resolve(refundsFile), "utf8");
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
    else refunds.push(c);
  });
}

const report = core.codesReport({ pairs, accuracy, refunds, createdAt: created });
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
console.log(report.verdict.summary);
for (const c of report.codes) console.log(`  ${c.group.padEnd(6)} ${c.verdict.padEnd(15)} ${c.why}`);
console.log(`  refund policy: ${JSON.stringify({ threshold: report.policy.threshold, metricPrecision: report.policy.metricPrecision })}${Object.entries(report.policy.codes).map(([k, v]) => `
    ${k.padEnd(14)} ${v.enabled ? "on " : "off"} ${v.why}`).join("")}`);
if (accuracy) console.log(`  labels: ${accuracy.status}, ${accuracy.labellers.length} labeller(s), judge vs key ${accuracy.overall.vsKey.rate == null ? "—" : `${Math.round(accuracy.overall.vsKey.rate * 100)} %`} on ${accuracy.overall.vsKey.n}`);
console.log(`written to ${dir}: ${written.join(", ")}`);
