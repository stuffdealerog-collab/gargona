// The refund-policy calculator (plan 18 E1.3, E1.7; G4): from the people-checked cases of the gateway's
// GET /admin/checks/cases it counts the precision per gateway code — the refunds and regenerations sent and
// the shadow cases (refunds the policy held back) apart — applies the ≥ 30-case rule per code and the
// ≥ 100-case rule for the set, and prints the GATEWAY_REFUND_METRICS line to recommend. No network, no
// model call, no money: it reads a file (or stdin) and writes JSON and Markdown. The owner alone puts the
// line into the gateway's .env; until then every metric refund stays shadow. Uses the built dist/main/craft
// (npm run build:main).
//
//   node scripts/craft/refund-policy.mjs --cases <cases.jsonl | ->
//     [--threshold <p>]           the gateway's GATEWAY_REFUND_THRESHOLD (0.85 in the beta, 0.90 for the paid launch);
//                                 default: that variable of this environment when set, else 0.85 (the gateway's own
//                                 default); empty ("$GATEWAY_REFUND_THRESHOLD" unset) is the same as not given
//     [--current "<value>"]       the GATEWAY_REFUND_METRICS the gateway runs now: what to add, remove, update
//     [--out <dir>]               also writes refund-policy.json and refund-policy.md there (only these names)
//     [--json]                    prints the result as JSON instead of the summary
//     [--created <ISO date>]      the result's date (default now)
//     [--dry-run]                 the synthetic cases of test/fixtures/craft/accuracy/refund-cases.jsonl
//
// The cases, on the server (an admin token from the environment, never on the command line of a shared host):
//   curl -s -H "Authorization: Bearer $GATEWAY_ADMIN_TOKEN" https://<gateway>/admin/checks/cases > cases.jsonl
//
// Exit 0 with a result, whatever it says; 2 bad arguments; 4 dist/main/craft is not built.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readText } from "./lib/text.mjs";

const args = process.argv.slice(2);
const usage = "usage: node scripts/craft/refund-policy.mjs --cases <cases.jsonl | -> [--threshold \"$GATEWAY_REFUND_THRESHOLD\"] [--current \"black_frames=0.9\"] [--out <dir>] [--json] [--created ISO] [--dry-run]";
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
const known = new Set(["--cases", "--threshold", "--current", "--out", "--json", "--created", "--dry-run"]);
const flags = new Set(["--json", "--dry-run"]);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!known.has(a)) fail(a.startsWith("--") ? `unknown option ${a}` : `unexpected argument ${a}`);
  if (args.indexOf(a) !== i) fail(`${a} given twice`);
  if (!flags.has(a)) {
    const v = args[i + 1];
    // "-" (stdin) is a value; "--current" may be empty (no metric refund on now), "--threshold" too (the variable unset)
    if (v === undefined || (v.startsWith("--") && v !== "-")) fail(`${a} needs a value`);
    i++;
  }
}
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const dryRun = args.includes("--dry-run");
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "test", "fixtures", "craft", "accuracy", "refund-cases.jsonl");
const casesArg = value("--cases") ?? (dryRun ? fixture : null);
if (!casesArg) fail("--cases <file | -> is required (or --dry-run)");
// The gateway refuses a metric refund under its GATEWAY_REFUND_THRESHOLD whatever the line says: the line is
// computed at the same threshold, so it never lists a code the gateway would silently refuse.
const given = (x) => (x != null && String(x).trim() !== "" ? String(x).trim() : null);
const thresholdFrom = given(value("--threshold")) ? "--threshold" : given(process.env.GATEWAY_REFUND_THRESHOLD) ? "GATEWAY_REFUND_THRESHOLD" : null;
const threshold = thresholdFrom === "--threshold" ? Number(given(value("--threshold"))) : thresholdFrom ? Number(given(process.env.GATEWAY_REFUND_THRESHOLD)) : undefined;
if (threshold !== undefined && !(threshold > 0 && threshold <= 1)) fail(`${thresholdFrom}: a precision in (0, 1], e.g. 0.9`);
const created = value("--created") ?? new Date().toISOString();
if (Number.isNaN(Date.parse(created))) fail("--created: an ISO date");

const { loadBuilt, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let core;
try {
  core = loadBuilt("core/index.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  console.log(JSON.stringify({ error: { kind: "not-built", message: e.message } }));
  process.exit(4);
}

let current = null;
if (args.includes("--current")) {
  try {
    current = core.parseRefundMetrics(value("--current"));
  } catch (e) {
    fail(`--current: ${e.message}`);
  }
}

let text;
try {
  text = readText(casesArg === "-" ? 0 : path.resolve(casesArg));
} catch (e) {
  fail(`--cases: cannot read ${casesArg} (${e.code || e.message})`);
}
const synthetic = dryRun ? ["--dry-run: test/fixtures/craft/accuracy/refund-cases.jsonl"] : [];
const cases = [];
let left = 0;
text.split(/\r?\n/).forEach((line, i) => {
  if (!line.trim()) return;
  let c;
  try {
    c = JSON.parse(line);
  } catch {
    left++;
    return console.error(`! ${casesArg}:${i + 1} left out: not JSON`);
  }
  const p = core.refundCaseProblems(c);
  if (p.length) {
    left++;
    return console.error(`! ${casesArg}:${i + 1} left out: ${p.join("; ")}`);
  }
  cases.push(c);
  const r = core.syntheticReason(c, "случаи возврата");
  if (r && !synthetic.includes(r)) synthetic.push(r);
});

const result = core.refundPolicyFromCases(cases, { threshold, current, createdAt: created, synthetic });
const written = [];
const outDir = value("--out");
if (outDir) {
  const dir = path.resolve(outDir);
  if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) fail(`--out: ${outDir} is not a folder`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "refund-policy.json"), JSON.stringify(result, null, 1) + "\n");
  fs.writeFileSync(path.join(dir, "refund-policy.md"), core.refundPolicyMarkdown(result));
  written.push(path.join(dir, "refund-policy.json"), path.join(dir, "refund-policy.md"));
}
if (args.includes("--json")) {
  console.log(JSON.stringify(result));
  process.exit(0);
}
if (result.synthetic) console.log(`SYNTHETIC — СИНТЕТИКА, пробный прогон: строку в шлюз не загружать (${result.synthetic.reasons.join("; ")})`);
console.log(`threshold ${result.threshold} (${thresholdFrom ?? "default: the gateway's own when GATEWAY_REFUND_THRESHOLD is not set"}) — the gateway must run the same: --threshold "$GATEWAY_REFUND_THRESHOLD"`);
console.log(result.summary);
console.log(`cases: ${result.cases.jobs} job(s), ${result.cases.decided} decided (${result.cases.shadow} shadow), ${result.cases.unsure} unsure${left ? `, ${left} line(s) left out` : ""}; threshold ${result.threshold}`);
const p = (r) => (r.rate == null ? "—" : `${(r.rate * 100).toFixed(1)} % of ${r.n}`);
for (const c of result.codes) console.log(`  ${c.code.padEnd(15)} ${c.kind.padEnd(9)} ${c.status.padEnd(16)} all ${p(c.all)}; sent ${p(c.sent)}; shadow ${p(c.shadow)} — ${c.why}`);
console.log(`${result.synthetic ? "# synthetic, do not load: " : ""}${result.env}`);
if (result.changes) console.log(`against the current line: add ${result.changes.add.join(", ") || "—"}; remove ${result.changes.remove.join(", ") || "—"}; update ${result.changes.update.join(", ") || "—"}`);
if (written.length) console.log(`written: ${written.join(", ")}`);
