// The Brain's usage journal (E2.4): one JSON line per finished turn in <dataDir>/usage/<projectId>.jsonl
// with the model, input/output/cache/thinking tokens, cost, duration and head calls; readUsage /
// summarizeUsage read it back for the admin summary. Pure functions first, then the Brain against the
// fake Claude Code CLI (test/chat-fake-claude.mjs) behind a wrapper that adds what the real CLI reports
// as running totals for the whole process (modelUsage, duration_api_ms): the journal must keep each
// turn's own share. Private GARGONA_HOME; no real Claude.
// Build first (npx tsc -p tsconfig.main.json), then: node test/usage-log.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-usage-"));
process.env.GARGONA_HOME = path.join(tmp, "home");
process.env.FAKE_LOG = path.join(tmp, "argv.jsonl");
const { Brain, appendUsage, readUsage, summarizeUsage, turnMeta, usageDelta } = require(path.join(root, "dist/main/main/brain.js"));

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b) => Math.abs(a - b) < 1e-9;

// ---------------------------------------------------------------- pure: write, read, summarize
{
  const dir = path.join(tmp, "pure");
  const day1 = new Date(2026, 9, 18, 10, 0, 0).getTime();
  const day2 = new Date(2026, 9, 19, 23, 30, 0).getTime();
  const base = { v: 1, kind: "brain", sessionId: "s", autonomy: "studio", ok: true, tools: 0, denied: 0, asked: 0 };
  ok(appendUsage(dir, { ...base, at: day1, endedAt: day1 + 5000, projectId: "pA", turnId: "t1", model: "claude-sonnet-5-5", input: 100, output: 50, cacheRead: 9000, cacheWrite: 1000, costUsd: 0.02, durationMs: 5000, heads: { mcp__tripo: 2 } }), "an entry is appended");
  appendUsage(dir, { ...base, at: day1 + 60000, endedAt: day1 + 70000, projectId: "pA", turnId: "t2", model: "claude-sonnet-5-5", input: 10, output: 5, cacheRead: 100, cacheWrite: 0, costUsd: 0.005, durationMs: 10000, ok: false, errorKind: "rate_limit" });
  appendUsage(dir, { ...base, at: day2, endedAt: day2 + 1000, projectId: "pB", turnId: "t3", model: "claude-opus-5", input: 1, output: 2, cacheRead: 3, cacheWrite: 4, costUsd: 0.1, durationMs: 1000, stopped: true, models: { "claude-opus-5": { input: 1, output: 1, cacheRead: 3, cacheWrite: 4, costUsd: 0.09 }, "claude-haiku-4-5": { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 } }, heads: { mcp__tripo: 1, "mcp__chatgpt-image-bridge": 3 } });
  fs.appendFileSync(path.join(dir, "pA.jsonl"), '{"v":1,"kind":"brain","at":12'); // a half-written last line
  fs.writeFileSync(path.join(dir, "notes.txt"), "not a journal");
  const all = readUsage(dir);
  ok(all.length === 3 && all[0].turnId === "t1" && all[2].turnId === "t3", `all projects, oldest first, damaged lines skipped (${all.length})`);
  ok(readUsage(dir, { projectId: "pA" }).length === 2 && readUsage(dir, { projectId: "pB" }).length === 1 && readUsage(dir, { projectId: "../../pZ" }).length === 0 && readUsage(dir, { projectId: "p/A" }).length === 2, "one project's journal (ids are sanitized)");
  ok(readUsage(dir, { since: day2 }).length === 1 && readUsage(dir, { until: day2 }).length === 2 && readUsage(dir, { limit: 1 })[0].turnId === "t3", "since / until / limit (newest kept)");
  const s = summarizeUsage(all);
  ok(s.turns === 3 && s.ok === 1 && s.failed === 1 && s.stopped === 1, `turn counts: ${s.ok} ok, ${s.failed} failed, ${s.stopped} stopped`);
  ok(near(s.costUsd, 0.125) && s.input === 111 && s.output === 57 && s.cacheRead === 9103 && s.cacheWrite === 1004 && s.durationMs === 16000, `totals (cost ${s.costUsd})`);
  ok(s.byModel["claude-sonnet-5-5"].turns === 2 && near(s.byModel["claude-opus-5"].costUsd, 0.09) && near(s.byModel["claude-haiku-4-5"].costUsd, 0.01), "per model, split by the CLI's per-model usage when present");
  ok(s.byDay["2026-10-18"].turns === 2 && s.byDay["2026-10-19"].turns === 1 && s.byProject.pA.turns === 2 && near(s.byProject.pB.costUsd, 0.1), "per local day and per project");
  ok(s.heads.mcp__tripo === 3 && s.heads["mcp__chatgpt-image-bridge"] === 3 && s.from === day1 && s.to === day2 + 1000, "calls per head, and the period");
  ok(summarizeUsage([]).turns === 0 && readUsage(path.join(tmp, "none")).length === 0, "an empty or missing journal");
  // A big journal starts a new file; both are read.
  fs.writeFileSync(path.join(dir, "pC.jsonl"), `${JSON.stringify({ ...base, at: day1, endedAt: day1, projectId: "pC", turnId: "old", input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })}\n${"x".repeat(8 * 1024 * 1024 + 10)}\n`);
  appendUsage(dir, { ...base, at: day2, endedAt: day2, projectId: "pC", turnId: "new", input: 1, output: 1, cacheRead: 0, cacheWrite: 0 });
  const rotated = fs.readdirSync(dir).filter((f) => /^pC\.\d+\.jsonl$/.test(f));
  ok(rotated.length === 1 && fs.statSync(path.join(dir, "pC.jsonl")).size < 1000 && readUsage(dir, { projectId: "pC" }).map((e) => e.turnId).join() === "old,new", "a journal over 8 MB starts a new file; the reader reads both");
  // Writing is cheap (plan: the journal adds ≤ 5 ms to a command).
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) appendUsage(dir, { ...base, at: day2 + i, endedAt: day2 + i, projectId: "perf", turnId: `p${i}`, input: i, output: i, cacheRead: 0, cacheWrite: 0 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 200;
  ok(ms < 5, `one journal line takes ${ms.toFixed(2)} ms (≤ 5 ms)`);
  const m = turnMeta({ duration_api_ms: 900, num_turns: 3, usage: { server_tool_use: { web_search_requests: 2 }, output_tokens_details: { thinking_tokens: 7 } }, modelUsage: { "claude-sonnet-5-5": { inputTokens: 10, outputTokens: 20, thinkingTokens: 7, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, costUSD: 0.5, webSearchRequests: 2 } } });
  ok(m.apiMs === 900 && m.numTurns === 3 && m.webSearches === 2 && m.thinking === 7 && m.models["claude-sonnet-5-5"].cacheWrite === 40 && m.models["claude-sonnet-5-5"].thinking === 7 && m.models["claude-sonnet-5-5"].costUsd === 0.5, "API details are read from the CLI's result (duration, round trips, web searches, thinking, per-model usage)");
  ok(turnMeta({}) === undefined && turnMeta(null) === undefined, "a result without details adds nothing");
  // modelUsage is a running total of the process: a turn's share is the difference.
  const t1 = { "claude-sonnet-5-5": { input: 10, output: 20, cacheRead: 100, cacheWrite: 50, thinking: 5, costUsd: 0.01 } };
  const t2 = { "claude-sonnet-5-5": { input: 25, output: 50, cacheRead: 300, cacheWrite: 50, thinking: 9, costUsd: 0.03 }, "claude-haiku-4-5": { input: 3, output: 1, cacheRead: 0, cacheWrite: 0, costUsd: 0.001 } };
  const d2 = usageDelta(t2, t1);
  ok(d2["claude-sonnet-5-5"].input === 15 && d2["claude-sonnet-5-5"].output === 30 && d2["claude-sonnet-5-5"].cacheRead === 200 && d2["claude-sonnet-5-5"].cacheWrite === 0 && d2["claude-sonnet-5-5"].thinking === 4 && near(d2["claude-sonnet-5-5"].costUsd, 0.02) && near(d2["claude-haiku-4-5"].costUsd, 0.001), `usageDelta: the turn's own share per model (${JSON.stringify(d2)})`);
  ok(usageDelta(t1, t2)["claude-sonnet-5-5"].input === 10, "usageDelta: totals that went down (a new process) count from zero");
  ok(usageDelta(t1, t1) === undefined && usageDelta(undefined, t1) === undefined, "usageDelta: a turn without new usage adds no per-model line");
}

// ---------------------------------------------------------------- the Brain writes one line per turn
{
  const heads = {
    live: new Map(),
    setLive() {},
    brainAccess() {
      return { servers: {}, strict: true, creative: ["mcp__chatgpt-image-bridge"], blocked: [], labels: {} };
    },
  };
  const dataDir = path.join(tmp, "home", "brain");
  // The fake CLI behind a wrapper that adds the running totals the real CLI reports (modelUsage and
  // duration_api_ms grow over the process's life, like total_cost_usd).
  const wrapper = path.join(tmp, "wrap-claude.mjs");
  fs.writeFileSync(
    wrapper,
    `import { spawn } from "node:child_process";
import readline from "node:readline";
const c = spawn(process.execPath, [${JSON.stringify(path.join(here, "chat-fake-claude.mjs"))}, ...process.argv.slice(2)], { stdio: ["inherit", "pipe", "inherit"] });
let n = 0;
readline.createInterface({ input: c.stdout }).on("line", (l) => {
  try {
    const j = JSON.parse(l);
    if (j.type === "result" && j.subtype === "success" && !j.is_error) {
      n++;
      j.duration_api_ms = 30 * n;
      j.modelUsage = { "claude-sonnet-5-5": { inputTokens: 10 * n, outputTokens: 20 * n, thinkingTokens: 5 * n, cacheReadInputTokens: 5000 * n, cacheCreationInputTokens: 1000 * n, webSearchRequests: 0, costUSD: j.total_cost_usd } };
      j.usage = { ...j.usage, output_tokens_details: { thinking_tokens: 5 } };
      l = JSON.stringify(j);
    }
  } catch {}
  process.stdout.write(l + "\\n");
});
c.on("close", (code) => { process.exitCode = code ?? 0; });
`,
  );
  const cli = { node: process.execPath, script: wrapper };
  const brain = new Brain(root, dataDir, heads, { cli, warmOnStart: false, probeOnStart: false });
  const events = [];
  brain.on("event", (e) => events.push(e));
  const ctx = (id) => `\n\n<editor_context>${JSON.stringify({ project: { id, name: id } })}</editor_context>`;
  const done = async (turnId) => {
    for (let i = 0; i < 400; i++) {
      const d = events.find((e) => e.kind === "done" && e.turnId === turnId);
      if (d) return d;
      await sleep(20);
    }
    return null;
  };
  let r = brain.send(`hello${ctx("U1")}`, { model: "sonnet", effort: "low", autonomy: "studio" });
  let d = await done(r.turnId);
  r = brain.send(`tool:mcp__chatgpt-image-bridge__generate_image,mcp__chatgpt-image-bridge__get_result,mcp__gargona__editor_status,mcp__claude_ai_Gmail__send_email${ctx("U1")}`, { model: "sonnet", effort: "low", autonomy: "studio" });
  d = await done(r.turnId);
  r = brain.send(`slowtool${ctx("U2")}`, { model: "haiku", autonomy: "full" });
  for (let i = 0; i < 200 && !events.some((e) => e.kind === "tool" && e.turnId === r.turnId && e.status === "running"); i++) await sleep(20);
  brain.stop();
  d = await done(r.turnId);
  const u1 = readUsage(brain.usageDir, { projectId: "U1" });
  const first = u1[0];
  ok(u1.length === 2 && fs.existsSync(path.join(dataDir, "usage", "U1.jsonl")), `one line per turn in <dataDir>/usage/<projectId>.jsonl (${u1.length})`);
  ok(first && first.model === "claude-sonnet-5-5" && first.modelLabel === "Sonnet 5.5" && first.autonomy === "studio" && first.effort === "low" && first.ok === true, `model id and name, access level, effort (${first?.model} / ${first?.modelLabel})`);
  ok(first && first.input === 10 && first.output === 20 && first.cacheRead === 5000 && first.cacheWrite === 1000 && near(first.costUsd, 0.01) && first.durationMs === 42, "tokens (input, output, cache read, cache write), cost and duration as Claude Code reported them");
  const second = u1[1];
  ok(second && second.tools === 4 && second.heads?.["mcp__chatgpt-image-bridge"] === 2 && !second.heads?.mcp__gargona && second.denied === 1, `tool calls, calls per external head and refusals (${JSON.stringify(second?.heads)}, denied ${second?.denied})`);
  // Running totals of the process become each turn's own share (review: byModel was inflated turn after turn).
  const sm = second?.models?.["claude-sonnet-5-5"];
  ok(first?.apiMs === 30 && second?.apiMs === 30, `API time is the turn's own, not the process's running total (${first?.apiMs}, ${second?.apiMs})`);
  ok(sm && sm.input === 10 && sm.output === 20 && sm.cacheRead === 5000 && sm.thinking === 5 && near(sm.costUsd, 0.01), `per-model usage is the turn's own share (${JSON.stringify(sm)})`);
  ok(first?.thinking === 5 && second?.thinking === 5, "thinking tokens («размышления») are journaled per turn");
  const byModelU1 = summarizeUsage(u1).byModel["claude-sonnet-5-5"];
  ok(byModelU1 && near(byModelU1.costUsd, summarizeUsage(u1).costUsd) && byModelU1.input === 20 && byModelU1.thinking === 10, `the per-model summary adds up to the total (${byModelU1?.costUsd} = ${summarizeUsage(u1).costUsd})`);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "history", "U1.json"), "utf8"));
  ok(saved.usageBase?.apiMs === 60 && saved.usageBase.models?.["claude-sonnet-5-5"]?.input === 20, "the thread keeps the CLI's last running totals (a resumed session continues from them)");
  const u2 = readUsage(brain.usageDir, { projectId: "U2" });
  ok(u2.length === 1 && u2[0].stopped === true && u2[0].autonomy === "full", "a stopped turn is journaled too");
  const sum = brain.usage();
  ok(sum.summary.turns === 3 && sum.entries.length === 3 && sum.summary.byProject.U1.turns === 2 && near(sum.summary.byProject.U1.costUsd, 0.02), `Brain.usage(): entries and totals for the admin summary (${sum.summary.turns} turns, $${sum.summary.costUsd})`);
  ok(brain.usage({ projectId: "U2" }).summary.turns === 1 && brain.usage({ limit: 1 }).entries.length === 1, "Brain.usage() per project and with a limit");
  brain.dispose();
  await sleep(300);
}

console.log(fails ? `\n${fails} FAILED` : "\nall usage-log checks passed");
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  /* Windows may still hold a file */
}
process.exit(fails ? 1 : 0);
