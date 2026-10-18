import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fakeApi, turn, UZ } from "./helpers.ts";
import { CloudBrain } from "../src/harness.ts";
import { DRY_RUN_NOTICE, E72_CONFIGS, editorEnv, measurementBlocker, MEASURE_FLAG, parseTaskFile, percentile, readTaskFile, SimulatedEditor, summarize, summaryMarkdown, type TurnRecord } from "../src/measure.ts";
import { configById } from "../src/config.ts";
import { ZERO_TOKENS } from "../src/models.ts";

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(pkg, "..", "..");

/**
 * The child's environment without the flag or any key (the parent's own env is never changed). The
 * fetch stub covers only this test process, so the child also gets a base URL that cannot answer: if
 * the guard ever broke, a spawned measure.ts still could not reach api.anthropic.com.
 */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env[MEASURE_FLAG];
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.ANTHROPIC_PROFILE;
  return { ...env, ANTHROPIC_BASE_URL: "http://127.0.0.1:9", ...extra };
}

describe("E7.2 guard", () => {
  it("refuses without the explicit flag, without a key, and inside Electron", () => {
    assert.match(measurementBlocker({}, {} as NodeJS.ProcessVersions)!, /GARGONA_E72_MEASURE=1/);
    assert.match(measurementBlocker({ [MEASURE_FLAG]: "yes", ANTHROPIC_API_KEY: "k" }, {} as NodeJS.ProcessVersions)!, /GARGONA_E72_MEASURE=1/);
    assert.match(measurementBlocker({ [MEASURE_FLAG]: "1" }, {} as NodeJS.ProcessVersions)!, /ANTHROPIC_API_KEY/);
    assert.match(measurementBlocker({ [MEASURE_FLAG]: "1", ANTHROPIC_API_KEY: "  " }, {} as NodeJS.ProcessVersions)!, /ANTHROPIC_API_KEY/);
    assert.match(measurementBlocker({ [MEASURE_FLAG]: "1", ANTHROPIC_API_KEY: "k" }, { electron: "44" } as unknown as NodeJS.ProcessVersions)!, /desktop app/);
    assert.equal(measurementBlocker({ [MEASURE_FLAG]: "1", ANTHROPIC_API_KEY: "k" }, {} as NodeJS.ProcessVersions), null);
  });

  it("the script exits before doing anything when the flag or the key is missing", () => {
    const noFlag = spawnSync(process.execPath, ["scripts/measure.ts", "--tools", "sim", "--limit", "1"], { cwd: pkg, env: cleanEnv({ ANTHROPIC_API_KEY: "sk-not-real" }), encoding: "utf8", timeout: 60_000 });
    assert.equal(noFlag.status, 2, noFlag.stderr);
    assert.match(noFlag.stderr, /Refusing to run/);
    const noKey = spawnSync(process.execPath, ["scripts/measure.ts", "--tools", "sim", "--limit", "1"], { cwd: pkg, env: cleanEnv({ [MEASURE_FLAG]: "1" }), encoding: "utf8", timeout: 60_000 });
    assert.equal(noKey.status, 2, noKey.stderr);
    assert.match(noKey.stderr, /ANTHROPIC_API_KEY is not set/);
    assert.equal(fs.existsSync(path.join(pkg, "runs")) && fs.readdirSync(path.join(pkg, "runs")).length > 0, false, "no run folder was created");
  });

  it("refuses malformed options before the money guard, so a typo never starts a run", () => {
    for (const [args, msg] of [
      [["--limit", "abc"], /--limit must be a positive whole number/],
      [["--limit", "0"], /--limit must be a positive whole number/],
      [["--tools", "real"], /--tools must be mcp or sim/],
      [["--order", "random"], /--order must be task or config/],
      [["--region", "Uzbekistan"], /--region must be a two-letter country code/],
      [["--max-usd", "0"], /--max-usd must be a positive number/],
      [["--max-usd", "lots"], /--max-usd must be a positive number/],
      [["--configs", "sonnet-low,gpt"], /Unknown brain config "gpt"/],
    ] as const) {
      const r = spawnSync(process.execPath, ["scripts/measure.ts", ...args], { cwd: pkg, env: cleanEnv({ [MEASURE_FLAG]: "1", ANTHROPIC_API_KEY: "sk-not-real" }), encoding: "utf8", timeout: 60_000 });
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.stderr}`);
      assert.match(r.stderr, msg);
    }
  });

  it("the private editor the MCP server launches renders offscreen unless --visible; no key or money flag reaches it", () => {
    const parent = { PATH: "/bin", ANTHROPIC_API_KEY: "sk-not-real", [MEASURE_FLAG]: "1", ELECTRON_RUN_AS_NODE: "1", GARGONA_OFFSCREEN: "0", GARGONA_HOME: "/home/creator/.gargona" };
    const env = editorEnv(parent, "/tmp/gargona-e72-x");
    assert.deepEqual(env, { PATH: "/bin", GARGONA_HOME: "/tmp/gargona-e72-x", GARGONA_CLIENT_NAME: "Gargona Cloud Brain (E7.2)", GARGONA_OFFSCREEN: "1" });
    assert.equal(editorEnv(parent, "/tmp/h", { visible: true }).GARGONA_OFFSCREEN, undefined, "only when the owner asks");
    assert.match(fs.readFileSync(path.join(pkg, "scripts", "measure.ts"), "utf8"), /editorEnv\(process\.env, home, \{ visible \}\)/, "the script builds the server's environment with it");
  });

  it("--summarize rebuilds a summary from results without any API call", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-e72-test-"));
    try {
      const rec = (task: string, config: string, usd: number): TurnRecord => ({ task, config, turn: 0, status: "done", costUsd: usd, budgetUsd: 0.5, requests: 3, toolCalls: 4, durationMs: 1000, tokens: ZERO_TOKENS, thinkingTokens: 0, fallbacks: 0, text: "" });
      fs.writeFileSync(path.join(dir, "results.jsonl"), [rec("a", "sonnet-low", 0.2), rec("b", "sonnet-low", 0.3)].map((r) => JSON.stringify(r)).join("\n") + "\n");
      const r = spawnSync(process.execPath, ["scripts/measure.ts", "--summarize", dir], { cwd: pkg, env: cleanEnv(), encoding: "utf8", timeout: 60_000 });
      assert.equal(r.status, 0, r.stderr);
      const s = JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
      assert.equal(s.configs["sonnet-low"].completedVideos, 2);
      assert.ok(fs.readFileSync(path.join(dir, "summary.md"), "utf8").includes("| sonnet-low |"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("E7.2 dry run (rehearsal: no key, no network, no money)", () => {
  it("runs the whole pipeline with a stand-in API and editor, without the flag or a key, and marks every output as made up", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-e72-dry-"));
    try {
      const r = spawnSync(process.execPath, ["scripts/measure.ts", "--dry-run", "--limit", "2", "--configs", "sonnet-low,haiku-low", "--out", dir], { cwd: pkg, env: cleanEnv(), encoding: "utf8", timeout: 120_000 });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /DRY RUN \(nothing is spent\)/);
      assert.ok(fs.existsSync(path.join(dir, "DRY-RUN")));
      const turns = fs.readFileSync(path.join(dir, "results.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      assert.ok(turns.length >= 4, `${turns.length} turns`);
      assert.ok(turns.every((t) => t.status === "done" && t.toolCalls === 1), "each turn ran editor_status on the stand-in editor and finished");
      assert.ok(fs.readFileSync(path.join(dir, "summary.md"), "utf8").startsWith(DRY_RUN_NOTICE));
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8")).dryRun, true);
      // --summarize of a dry run keeps the mark.
      const again = spawnSync(process.execPath, ["scripts/measure.ts", "--summarize", dir], { cwd: pkg, env: cleanEnv(), encoding: "utf8", timeout: 60_000 });
      assert.equal(again.status, 0, again.stderr);
      assert.ok(fs.readFileSync(path.join(dir, "summary.md"), "utf8").startsWith(DRY_RUN_NOTICE));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a dry run with the real editor (--tools mcp)", () => {
    const r = spawnSync(process.execPath, ["scripts/measure.ts", "--dry-run", "--tools", "mcp", "--limit", "1"], { cwd: pkg, env: cleanEnv(), encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /stand-in editor/);
  });
});

describe("E7.2 task list", () => {
  it("has 20-30 valid tasks whose media exist in the repository", () => {
    const f = readTaskFile(path.join(pkg, "tasks", "e72-tasks.json"));
    assert.ok(f.tasks.length >= 20 && f.tasks.length <= 30, `${f.tasks.length} tasks`);
    for (const t of f.tasks) for (const m of t.media || []) assert.ok(fs.existsSync(path.join(repo, m)), `${t.id}: ${m}`);
    assert.ok(f.tasks.some((t) => t.hard));
    assert.ok(f.tasks.some((t) => t.followUps?.length), "some tasks have rework rounds");
    for (const c of E72_CONFIGS) assert.ok(configById(c));
  });

  it("rejects malformed task files", () => {
    assert.throws(() => parseTaskFile('{"version":2,"tasks":[]}'), /version: 1/);
    assert.throws(() => parseTaskFile('{"version":1,"tasks":[{"id":"A B","prompt":"x"}]}'), /slug/);
    assert.throws(() => parseTaskFile('{"version":1,"tasks":[{"id":"a","prompt":"x"},{"id":"a","prompt":"y"}]}'), /duplicate/);
    assert.throws(() => parseTaskFile('{"version":1,"tasks":[{"id":"a","prompt":""}]}'), /no prompt/);
  });
});

describe("E7.2 statistics", () => {
  const rec = (task: string, config: string, turnNo: number, usd: number, status: TurnRecord["status"] = "done"): TurnRecord => ({
    task,
    config,
    turn: turnNo,
    status,
    costUsd: usd,
    budgetUsd: 0.5,
    requests: 10,
    toolCalls: 12,
    durationMs: 60_000,
    tokens: { ...ZERO_TOKENS, input: 1000, cacheRead: 9000, output: 500 },
    thinkingTokens: 100,
    fallbacks: 0,
    text: "",
  });

  it("percentiles interpolate", () => {
    assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
    assert.ok(Math.abs(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90) - 9.1) < 1e-9);
    assert.ok(Number.isNaN(percentile([], 50)));
  });

  it("cost per completed task counts rework and failed attempts; video percentiles use finished videos", () => {
    const turns = [
      rec("a", "s", 0, 0.3),
      rec("a", "s", 1, 0.2), // a = $0.50 with rework
      rec("b", "s", 0, 0.4),
      rec("c", "s", 0, 0.5, "budget"), // unfinished: counted in money, not in videos
      rec("a", "o", 0, 0.9),
      rec("b", "o", 0, 0.7),
      rec("c", "o", 0, 1.0),
    ];
    const s = summarize(turns);
    const sx = s.configs.s;
    assert.equal(sx.videos, 3);
    assert.equal(sx.completedVideos, 2);
    assert.ok(Math.abs(sx.costPerCompletedTask - 1.4 / 3) < 1e-9);
    assert.ok(Math.abs(sx.videoP50 - 0.45) < 1e-9);
    assert.equal(sx.budgetStops, 1);
    assert.ok(Math.abs(sx.cacheReadShare - 0.9) < 1e-9);
    // Hardest by median video cost across configs: c (0.5, 1.0) -> median 0.75 is the costliest.
    assert.deepEqual(s.hardest.tasks, ["c"]);
    assert.deepEqual(summarize(turns, ["b"]).hardest.tasks, ["b"]);
    assert.ok(Math.abs(s.totalUsd - 4.0) < 1e-9);
    const md = summaryMarkdown(s);
    assert.ok(md.includes("| s | 2/3 (67%)"));
    assert.ok(md.includes("Hardest 10%: c"));
  });
});

describe("dry run", () => {
  it("the stand-in editor offers every Fast tool and the brain runs against it", async () => {
    const api = fakeApi([
      turn([{ type: "tool_use", id: "a", name: "storyboard_set", input: { brief: "x", shots: [] } }], "tool_use"),
      turn([{ type: "text", text: "Раскадровка готова." }], "end_turn"),
    ]);
    const brain = new CloudBrain({ client: api.client, tools: new SimulatedEditor() });
    const r = await brain.run({ id: "sim-1", prompt: "Раскадровка", region: UZ });
    assert.equal(r.status, "done");
    assert.ok(api.requests[0].body.tools.length > 60);
    assert.match(JSON.stringify(api.requests[1].body.messages[2].content[0].content), /storyboard_set/);
  });

  it("the stand-in editor answers project_workspace like Gargona ({\"dir\": ...}), and the brain may write there", async () => {
    const api = fakeApi([
      turn([{ type: "tool_use", id: "w", name: "project_workspace", input: {} }], "tool_use"),
      turn([{ type: "tool_use", id: "e", name: "export_start", input: { outputPath: "C:\\gargona-sim\\workspace\\out.mp4" } }], "tool_use"),
      turn([{ type: "text", text: "ok" }], "end_turn"),
    ]);
    const brain = new CloudBrain({ client: api.client, tools: new SimulatedEditor() });
    const r = await brain.run({ id: "sim-2", prompt: "Экспорт", region: UZ });
    assert.equal(r.status, "done");
    assert.equal(api.requests[2].body.messages[4].content[0].is_error, undefined);
  });
});
