// Check of a delivered generation as a process (plan 18 E1.3): for the gateway's server-side worker, which
// cannot load the craft module in-process (the gateway runs TypeScript directly; a cloud worker may be
// another runtime). FFmpeg on a local file (the worker's own re-hosted copy); no network. Uses the built
// dist/main/craft (scripts/craft/lib/load.mjs): build it first, nothing is compiled here.
//
//   node scripts/craft/check-generation.mjs <file> --attempt 1|2
//     --spec '{"kind":"video","durationSec":5,"width":1280,"height":720}'   (servedParams of the job: what the
//                                                                            serving model was asked for)
//     [--job <gateway job id>]
//     [--state '{"warned":["morphing"],"blind":{"f1":"confirmed"},"freeRegenerationsLeft":2,"refund":{"threshold":0.85,"metricPrecision":{"black_frames":0.9}}}']
//     [--prompt "<the prompt>"]   (lints it: its warnings join state.warned, textInPrompt joins the spec)
//
// --attempt is required: 1 for the first generation, 2 for the automatic regeneration (decision.nextAttempt).
// Without it a regenerated clip with the same defect would be regenerated again and again.
//
// Prints one JSON line. Exit codes:
//   0  { check, decision, lint }: a verdict, whatever it is
//   2  bad arguments (usage on stderr)
//   3  { error: { kind, message } }: no verdict — the environment failed (no such file, an empty or locked
//      file, FFmpeg missing, killed or too slow). The worker settles the job unmeasured: never a refund.
//   4  { error: { kind: "not-built", message } }: dist/main/craft is missing
import path from "node:path";

const args = process.argv.slice(2);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const file = args.find((a, i) => !a.startsWith("--") && (i === 0 || !args[i - 1].startsWith("--")));
const usage = "usage: node scripts/craft/check-generation.mjs <file> --attempt 1|2 --spec '<json with kind>' [--job id] [--state '<json>'] [--prompt text]";
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
const parse = (s, what) => {
  try {
    return JSON.parse(s);
  } catch {
    return fail(`--${what}: not JSON`);
  }
};
if (!file) fail("no file");
const attempt = Number(value("--attempt", NaN));
if (!Number.isInteger(attempt) || attempt < 1) fail("--attempt is required: 1 for the first generation, 2 for the automatic regeneration");
if (!args.includes("--spec")) fail("--spec is required");
const spec = parse(value("--spec", "{}"), "spec");
const state = parse(value("--state", "{}"), "state");

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const { loadBuilt, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let core;
let gen;
let media;
try {
  core = loadBuilt("core/index.js");
  gen = loadBuilt("signals/generation.js");
  media = loadBuilt("signals/media.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  out({ error: { kind: "not-built", message: e.message } });
  process.exit(4);
}
const bad = core.specProblems(spec);
if (bad.length) fail(`--spec: ${bad.join("; ")}`);
const prompt = value("--prompt", null);
let lint = null;
if (prompt) {
  lint = core.lintPrompt(prompt);
  spec.textInPrompt = spec.textInPrompt ?? lint.textInPrompt;
  state.warned = [...new Set([...(state.warned || []), ...lint.warned])];
}
let check;
try {
  check = await gen.checkGeneration(path.resolve(file), spec, { jobId: value("--job", null), attempt });
} catch (e) {
  if (!media.isEnvironmentFault(e)) throw e;
  out({ error: { kind: e.kind, message: String(e.message).split("\n")[0].slice(0, 300) } });
  process.exit(3);
}
const decision = core.decideGeneration(check, state);
out({ check, decision, lint });
