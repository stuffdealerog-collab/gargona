// Check of a delivered generation as a process (plan 18 E1.3): for the gateway's server-side worker, which
// cannot load the craft module in-process (the gateway runs TypeScript directly; a cloud worker may be
// another runtime). FFmpeg on a local file (the worker's own re-hosted copy); no network, no model call.
// Uses the built dist/main/craft (scripts/craft/lib/load.mjs): build it first, nothing is compiled here.
// Protocol and the worker's loop: src/craft/docs/generation-check.md («The worker's protocol»).
//
// Step 1 — check the file:
//   node scripts/craft/check-generation.mjs <file> --attempt 1|2
//     --spec '{"kind":"video","durationSec":5,"width":1280,"height":720}'   (servedParams of the job: what the
//                                                                            serving model was asked for)
//     [--job <gateway job id>]
//     [--state '{"warned":["morphing"],"blind":{"f1":"confirmed"},"freeRegenerationsLeft":2,"refund":{"threshold":0.85,"metricPrecision":{"black_frames":0.9}}}']
//     [--prompt "<the prompt>" | --prompt-file <utf-8 file>]   (lints it: its warnings join state.warned,
//                                  textInPrompt joins the spec; the file form keeps any text away from the argv)
//     [--blind-frames <dir>]      (when the decision is "blind-check": the strip's frames as <dir>/<label>.jpg and
//                                  the judge's Messages API body as <dir>/request.json; <dir> new or empty)
//
// Step 2 — only after "blind-check", once the blind judge answered (the call is the cloud brain's, stream 5):
//   node scripts/craft/check-generation.mjs --decide <step-1 output .json> [--state '<json>']
//     --blind-answer <answer .json>    (the Messages API response or its JSON text, as it came back)
//   | --blind-unavailable              (no answer after the caller's retries: no auto-refund on that defect)
//   Refused with exit 2: a step-1 line whose decision is not "blind-check" (it was acted on in step 1: a second
//   run would refund or regenerate twice), and a strip that no longer matches the saved one (another craft
//   build or another state between the steps: the judge's labels would land on other frames).
//
// Arguments are read in order: an option that takes a value takes the next argument whatever it looks like
// (a prompt "--decide" is a prompt), an unknown option is refused, and only one file may be named.
//
// --attempt is required in step 1: 1 for the first generation, 2 for the automatic regeneration
// (decision.nextAttempt). Without it a regenerated clip with the same defect would be regenerated again and again.
//
// Prints one JSON line. Exit codes:
//   0  step 1: { check, decision, lint, blind? }   step 2: { decision, blind, parse }   — a verdict, whatever it is
//      (decision.shadowRefund on a keep-out: log it as a refund case `action: "shadow"` for a person — never send it)
//   2  bad arguments (usage on stderr)
//   3  { error: { kind, message } }: no verdict — the environment failed (no such file, an empty or locked
//      file, FFmpeg missing, killed or too slow). The worker settles the job unmeasured: never a refund.
//   4  { error: { kind: "not-built", message } }: dist/main/craft is missing
import fs from "node:fs";
import path from "node:path";

const usage = [
  "usage: node scripts/craft/check-generation.mjs <file> --attempt 1|2 --spec '<json with kind>' [--job id] [--state '<json>'] [--prompt text | --prompt-file file] [--blind-frames <dir>]",
  "       node scripts/craft/check-generation.mjs --decide <step-1.json> [--state '<json>'] (--blind-answer <answer.json> | --blind-unavailable)",
].join("\n");
const fail = (msg) => {
  console.error(`${msg}\n${usage}`);
  process.exit(2);
};
const WITH_VALUE = new Set(["--attempt", "--spec", "--job", "--state", "--prompt", "--prompt-file", "--blind-frames", "--decide", "--blind-answer"]);
const FLAGS = new Set(["--blind-unavailable"]);
const opts = new Map();
let file = null;
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (WITH_VALUE.has(a)) {
      if (opts.has(a)) fail(`${a} given twice`);
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      opts.set(a, argv[++i]);
    } else if (FLAGS.has(a)) opts.set(a, true);
    else if (a.startsWith("--")) fail(`unknown option ${a}`);
    else if (file !== null) fail(`one file only (got ${JSON.stringify(file)} and ${JSON.stringify(a)})`);
    else file = a;
  }
}
const has = (n) => opts.has(n);
const value = (n, d) => (opts.has(n) ? opts.get(n) : d);
const parse = (s, what) => {
  try {
    return JSON.parse(s);
  } catch {
    return fail(`--${what}: not JSON`);
  }
};
const readJson = (p, what) => {
  let text;
  try {
    text = fs.readFileSync(path.resolve(p), "utf8");
  } catch (e) {
    return fail(`--${what}: cannot read ${p}: ${e.code || e.message}`);
  }
  return parse(text, what);
};
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const state = parse(value("--state", "{}"), "state");
if (!state || typeof state !== "object" || Array.isArray(state)) fail("--state: a JSON object");

const { loadBuilt, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let core;
let gen;
let media;
let blindSignals;
try {
  core = loadBuilt("core/index.js");
  gen = loadBuilt("signals/generation.js");
  media = loadBuilt("signals/media.js");
  blindSignals = loadBuilt("signals/blind.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  out({ error: { kind: "not-built", message: e.message } });
  process.exit(4);
}

// ---------------------------------------------------------------- step 2: the decision after the blind judge
if (has("--decide")) {
  if (file) fail("--decide reads a saved check: no file");
  const saved = readJson(value("--decide"), "decide");
  const check = saved && typeof saved === "object" && saved.check ? saved.check : saved;
  const bad = core.validateGenCheck(check);
  if (bad.length) fail(`--decide: not a gen-check: ${bad.slice(0, 3).join("; ")}`);
  // the linter's warnings of step 1 still waive their codes
  if (Array.isArray(saved?.lint?.warned)) state.warned = [...new Set([...(state.warned || []), ...saved.lint.warned])];
  if (has("--blind-unavailable") === has("--blind-answer")) fail("step 2 needs exactly one of --blind-answer <file> and --blind-unavailable");
  // only a step-1 line that waits for the judge: any other decision was acted on in step 1 already
  const savedStrip = saved?.decision?.action === "blind-check" ? saved.decision.blindCheck : null;
  if (!savedStrip) fail(`--decide: the saved decision is ${JSON.stringify(saved?.decision?.action ?? null)}, not "blind-check": step 2 only follows a blind check`);
  // the strip the answer is mapped onto must be the one the judge saw
  const again = core.decideGeneration(check, state);
  const shape = (b) => JSON.stringify({ frames: (b?.frames || []).map((f) => [f.label, f.t]), findings: (b?.findings || []).map((f) => [f.id, f.labels]) });
  if (again.action !== "blind-check" || shape(again.blindCheck) !== shape(savedStrip)) fail("--decide: the strip rebuilt from the saved check differs from the one the judge saw (another craft build or another --state): no decision on it");
  if (has("--blind-unavailable")) {
    out({ decision: core.decideGeneration(check, { ...state, blindUnavailable: true }), blind: state.blind ?? null, parse: null });
    process.exit(0);
  }
  let answer;
  const p = value("--blind-answer");
  try {
    const text = fs.readFileSync(path.resolve(p), "utf8");
    try {
      answer = JSON.parse(text);
    } catch {
      answer = text; // a bare text answer: parseBlindAnswer says whether it is one
    }
  } catch (e) {
    fail(`--blind-answer: cannot read ${p}: ${e.code || e.message}`);
  }
  out(core.decideAfterBlind(check, state, answer));
  process.exit(0);
}

// ---------------------------------------------------------------- step 1: the check of the file
if (!file) fail("no file");
const attempt = Number(value("--attempt", NaN));
if (!Number.isInteger(attempt) || attempt < 1) fail("--attempt is required: 1 for the first generation, 2 for the automatic regeneration");
if (!has("--spec")) fail("--spec is required");
const spec = parse(value("--spec", "{}"), "spec");
const bad = core.specProblems(spec);
if (bad.length) fail(`--spec: ${bad.join("; ")}`);
const framesDir = value("--blind-frames", null);
if (framesDir) {
  const d = path.resolve(framesDir);
  // never into a folder with other things in it: the frames and the request are written by name
  // entries are looked at themselves (lstat): an earlier try's frame is a regular file, a link is not
  const earlier = (n) => /^(?:[A-Z][A-Z0-9]{0,3}\.jpg|request\.json)$/.test(n) && fs.lstatSync(path.join(d, n)).isFile();
  if (fs.existsSync(d) && (!fs.statSync(d).isDirectory() || fs.readdirSync(d).some((n) => !earlier(n)))) fail(`--blind-frames: ${framesDir} must be a new or empty folder (or one with only earlier frames)`);
}
if (has("--prompt") && has("--prompt-file")) fail("--prompt and --prompt-file: one of them");
let prompt = value("--prompt", null);
if (has("--prompt-file")) {
  try {
    prompt = fs.readFileSync(path.resolve(value("--prompt-file")), "utf8");
  } catch (e) {
    fail(`--prompt-file: cannot read ${value("--prompt-file")}: ${e.code || e.message}`);
  }
}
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
let blind;
if (framesDir && decision.action === "blind-check" && decision.blindCheck) {
  try {
    const d = path.resolve(framesDir);
    const frames = await blindSignals.renderBlindFrames(path.resolve(file), decision.blindCheck, { outDir: d });
    const requestFile = path.join(d, "request.json");
    blindSignals.writeNewFile(requestFile, JSON.stringify(core.buildBlindRequest(decision.blindCheck, frames)));
    const estimate = core.estimateBlindCost(decision.blindCheck, { width: frames[0]?.width ?? 512, height: frames[0]?.height ?? 288 });
    blind = { requestFile, frames: frames.map(({ data, ...f }) => f), estimate };
  } catch (e) {
    // no strip to show: the worker goes to step 2 with --blind-unavailable
    blind = { error: { kind: e?.kind ?? "error", message: String(e?.message || e).split("\n")[0].slice(0, 300) } };
  }
}
out({ check, decision, lint, ...(blind ? { blind } : {}) });
