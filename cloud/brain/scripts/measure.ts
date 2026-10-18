// E7.2: run the measurement tasks on each brain config and record usage and cost.
//
// DO NOT RUN without the owner's yes: it spends real money on the Anthropic API ($20-40 by the plan).
// It refuses to start unless GARGONA_E72_MEASURE=1 and ANTHROPIC_API_KEY are both set, and it stops
// before any task that could cross --max-usd (each task is hard-capped by its own budget).
//
//   GARGONA_E72_MEASURE=1 ANTHROPIC_API_KEY=... node scripts/measure.ts --tasks tasks/e72-tasks.json
//   node scripts/measure.ts --summarize runs/e72-<stamp>      (rebuild the summary, no API calls)
//   node scripts/measure.ts --dry-run [--limit 2]              (rehearsal: no key, no network, no money)
//
// --tools mcp (default) drives a PRIVATE Gargona (its own GARGONA_HOME in the temp folder, never
// ~/.gargona) through Gargona's MCP server; needs `npm run build` in the repository. The editor that
// server launches renders offscreen (GARGONA_OFFSCREEN=1) unless --visible is given. --tools sim is a
// dry run of the pipeline against a stand-in editor: its numbers are not E7.2 results.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { CloudBrain, type TaskResult } from "../src/harness.ts";
import { budgetUsd, configById } from "../src/config.ts";
import { createGatewayClient } from "../src/client.ts";
import { McpToolAdapter, type ToolAdapter } from "../src/tools.ts";
import { JsonlUsageSink, MemoryUsageSink, TeeUsageSink } from "../src/usage-log.ts";
import { DEFAULT_MAX_USD, DRY_RUN_BASE_URL, DRY_RUN_NOTICE, dryRunFetch, E72_CONFIGS, editorEnv, measurementBlocker, readTaskFile, SimulatedEditor, summarize, summaryMarkdown, turnRecord, type MeasureTask, type TurnRecord } from "../src/measure.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");
const repo = path.resolve(pkg, "..", "..");

const HELP = `E7.2 brain cost measurement (spends real money; owner's yes required)

  GARGONA_E72_MEASURE=1 ANTHROPIC_API_KEY=... node scripts/measure.ts [options]
  node scripts/measure.ts --summarize <run dir>
  node scripts/measure.ts --dry-run [options]    rehearsal of the whole run: a stand-in API and editor,
                                                 no key, no network, no money; numbers are made up

  --tasks <file>      task list (default tasks/e72-tasks.json)
  --configs <a,b>     brain configs (default ${E72_CONFIGS.join(",")})
  --out <dir>         output folder (default runs/e72-<time>)
  --tools mcp|sim     real private Gargona over MCP (default) or the stand-in editor
  --max-usd <n>       stop before a task that could cross this total (default ${DEFAULT_MAX_USD})
  --limit <n>         only the first n tasks
  --region <CC>       country code for the region route (default UZ; while the active Anthropic
                      snapshot is reconstructed only its verified countries route, decision 13 №132)
  --order task|config run every config per task (default; fair under the cap) or every task per config (warmer cache)
  --export            render each finished video to <out>/videos for the blind comparison
  --keep-home         keep the private GARGONA_HOME of the run (default: removed at the end)
  --visible           show the private editor's window (default: it renders offscreen, GARGONA_OFFSCREEN=1)`;

function writeSummary(dir: string, turns: TurnRecord[], markedHard: string[], dryRun = fs.existsSync(path.join(dir, "DRY-RUN"))): void {
  const s = summarize(turns, markedHard);
  fs.writeFileSync(path.join(dir, "summary.json"), JSON.stringify(dryRun ? { dryRun: true, ...s } : s, null, 2));
  const md = (dryRun ? DRY_RUN_NOTICE + "\n\n" : "") + summaryMarkdown(s);
  fs.writeFileSync(path.join(dir, "summary.md"), md + "\n");
  console.log("\n" + md);
}

function readTurns(dir: string): TurnRecord[] {
  const file = path.join(dir, "results.jsonl");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

/** Gargona's MCP server in a private home; the editor it launches is closed afterwards. */
async function connectGargona(home: string, visible: boolean): Promise<{ tools: ToolAdapter; close: () => Promise<void> }> {
  const server = path.join(repo, "dist", "main", "mcp", "server.js");
  if (!fs.existsSync(server)) throw new Error(`Build Gargona first (npm run build): ${server} is missing.`);
  if (path.resolve(home).toLowerCase() === path.resolve(os.homedir(), ".gargona").toLowerCase()) throw new Error("Refusing to use the creator's own ~/.gargona.");
  // Specifiers in variables: the MCP SDK comes from the repository's node_modules, not this package.
  const clientSpec = "@modelcontextprotocol/sdk/client/index.js";
  const stdioSpec = "@modelcontextprotocol/sdk/client/stdio.js";
  const { Client } = await import(clientSpec);
  const { StdioClientTransport } = await import(stdioSpec);
  // The editor the server launches renders offscreen unless the owner asked to see it (--visible).
  const env = editorEnv(process.env, home, { visible });
  const transport = new StdioClientTransport({ command: process.execPath, args: [server], env, stderr: "ignore" });
  const client = new Client({ name: "gargona-cloud-brain-e72", version: "0.1.0" });
  await client.connect(transport);
  return {
    tools: new McpToolAdapter(client),
    close: async () => {
      await client.close().catch(() => {});
      // The private editor the MCP server started for this run.
      try {
        const b = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
        if (b?.pid) process.kill(b.pid);
      } catch {
        /* never started */
      }
    },
  };
}

/**
 * A fresh project with the task's media. The media folders (the repository's test media) may only be
 * read; the project's workspace (project_workspace answers {"dir": ...}) is where the brain may write.
 */
async function prepareProject(tools: ToolAdapter, task: MeasureTask, taskId: string): Promise<{ roots: string[]; writeRoots: string[] }> {
  await tools.callTool("project_new", { name: task.id }, { taskId });
  const media = (task.media || []).map((m) => path.resolve(repo, m));
  if (media.length) await tools.callTool("media_import", { paths: media }, { taskId });
  const roots = [...new Set(media.map((m) => path.dirname(m)))];
  const writeRoots: string[] = [];
  const ws = await tools.callTool("project_workspace", {}, { taskId });
  const text = ws.content.find((c) => c.type === "text");
  if (text && text.type === "text") {
    try {
      const v = JSON.parse(text.text);
      const dir = typeof v === "string" ? v : v && typeof v === "object" ? (v.dir ?? v.path) : null;
      if (typeof dir === "string" && dir) writeRoots.push(dir);
    } catch {
      /* not JSON: the brain finds it itself */
    }
  }
  return { roots, writeRoots };
}

/** Options checked before anything runs (and before the money guard): a typo never starts a paid run. */
function checkOptions(v: Record<string, string | boolean | undefined>): string | null {
  const positiveInt = (x: unknown) => typeof x === "string" && /^[1-9]\d*$/.test(x.trim());
  if (v.limit !== undefined && !positiveInt(v.limit)) return `--limit must be a positive whole number, got "${v.limit}"`;
  if (v.tools !== undefined && v.tools !== "mcp" && v.tools !== "sim") return `--tools must be mcp or sim, got "${v.tools}"`;
  if (v.order !== undefined && v.order !== "task" && v.order !== "config") return `--order must be task or config, got "${v.order}"`;
  if (v.region !== undefined && !/^[A-Za-z]{2}$/.test(String(v.region).trim())) return `--region must be a two-letter country code, got "${v.region}"`;
  if (v["max-usd"] !== undefined) {
    const n = Number(v["max-usd"]);
    if (!Number.isFinite(n) || n <= 0) return "--max-usd must be a positive number";
  }
  if (typeof v.configs === "string") {
    for (const c of v.configs.split(",")) {
      try {
        configById(c.trim());
      } catch (e) {
        return `--configs: ${(e as Error).message}`;
      }
    }
  }
  return null;
}

async function exportVideo(tools: ToolAdapter, file: string, taskId: string): Promise<void> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await tools.callTool("export_start", { outputPath: file }, { taskId });
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = await tools.callTool("export_status", {}, { taskId });
    const t = s.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
    if (/"(phase|status)"\s*:\s*"(done|finished|complete|completed|error|failed|cancelled)"/i.test(t)) return;
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      tasks: { type: "string" },
      configs: { type: "string" },
      out: { type: "string" },
      tools: { type: "string" },
      "max-usd": { type: "string" },
      limit: { type: "string" },
      region: { type: "string" },
      order: { type: "string" },
      export: { type: "boolean" },
      "keep-home": { type: "boolean" },
      visible: { type: "boolean" },
      "dry-run": { type: "boolean" },
      summarize: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values.summarize) {
    // No API calls: rebuild the summary from a run's results.jsonl.
    const dir = path.resolve(values.summarize);
    const hardFile = path.join(dir, "hard.json");
    writeSummary(dir, readTurns(dir), fs.existsSync(hardFile) ? JSON.parse(fs.readFileSync(hardFile, "utf8")) : []);
    return;
  }

  const bad = checkOptions(values);
  if (bad) {
    console.error(bad);
    process.exit(2);
  }

  const dryRun = values["dry-run"] === true;
  if (dryRun && values.tools === "mcp") {
    console.error("--dry-run uses the stand-in editor: leave out --tools mcp (a real private Gargona needs a real run).");
    process.exit(2);
  }
  // A dry run spends nothing and never leaves the process: the money guard is for real runs only.
  const blocker = dryRun ? null : measurementBlocker(process.env);
  if (blocker) {
    console.error(blocker);
    process.exit(2);
  }
  if (dryRun) values.tools = "sim";

  const taskFile = readTaskFile(path.resolve(pkg, values.tasks || "tasks/e72-tasks.json"));
  const tasks = taskFile.tasks.slice(0, values.limit ? Number(values.limit) : undefined);
  const configs = (values.configs ? values.configs.split(",") : E72_CONFIGS).map((c) => configById(c.trim()));
  const maxUsd = values["max-usd"] ? Number(values["max-usd"]) : DEFAULT_MAX_USD;
  const out = path.resolve(pkg, values.out || path.join("runs", `e72-${dryRun ? "dry-" : ""}${new Date().toISOString().replace(/[:.]/g, "-")}`));
  fs.mkdirSync(out, { recursive: true });
  if (dryRun) fs.writeFileSync(path.join(out, "DRY-RUN"), DRY_RUN_NOTICE + "\n");
  const markedHard = tasks.filter((t) => t.hard).map((t) => t.id);
  fs.writeFileSync(path.join(out, "hard.json"), JSON.stringify(markedHard));
  const region = (values.region || "UZ").trim().toUpperCase();

  const worst = tasks.reduce((s, t) => s + configs.reduce((c, cfg) => c + budgetUsd(cfg) * (1 + (t.followUps?.length || 0)), 0), 0);
  console.log(`E7.2${dryRun ? " DRY RUN (nothing is spent)" : ""}: ${tasks.length} tasks x ${configs.length} configs; worst case $${worst.toFixed(2)}, cap $${maxUsd.toFixed(2)}; output ${out}`);

  const memory = new MemoryUsageSink();
  const usage = new TeeUsageSink(memory, new JsonlUsageSink(path.join(out, "usage.jsonl")));
  let tools: ToolAdapter;
  let close = async () => {};
  if (values.tools === "sim") tools = new SimulatedEditor();
  else {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-e72-"));
    const g = await connectGargona(home, values.visible === true);
    tools = g.tools;
    close = async () => {
      await g.close();
      if (values["keep-home"]) return console.log(`Private GARGONA_HOME kept: ${home}`);
      // The editor may still hold files for a moment after it is told to quit.
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    };
  }
  const client = dryRun ? new Anthropic({ apiKey: "dry-run-not-a-key", baseURL: DRY_RUN_BASE_URL, fetch: dryRunFetch(), maxRetries: 0 }) : createGatewayClient();
  const brain = new CloudBrain({ client, tools, usage, ...(dryRun ? { sleep: async () => {} } : {}) });

  const pairs: Array<[MeasureTask, (typeof configs)[number]]> = [];
  if (values.order === "config") for (const c of configs) for (const t of tasks) pairs.push([t, c]);
  else for (const t of tasks) for (const c of configs) pairs.push([t, c]);

  const turns: TurnRecord[] = [];
  let spent = 0;
  let capped = false;
  try {
    for (const [task, cfg] of pairs) {
      const prompts = [task.prompt, ...(task.followUps || [])];
      const scope = values.tools === "sim" ? { roots: [], writeRoots: [] } : await prepareProject(tools, task, `${task.id}__${cfg.id}__setup`);
      let prev: TaskResult | null = null;
      let videoDone = true;
      for (const [i, prompt] of prompts.entries()) {
        if (spent + budgetUsd(cfg) > maxUsd) {
          capped = true;
          break;
        }
        const id = `${task.id}__${cfg.id}__t${i}`;
        const t0 = Date.now();
        const r: TaskResult = await brain.run({ id, prompt, kind: task.kind, config: cfg.id, region: { declaredCountry: region, ipCountry: region }, lang: task.lang, scope, history: prev?.messages });
        const recs = memory.records.filter((x) => x.taskId === id);
        const rec = turnRecord(task.id, cfg.id, i, r, Date.now() - t0, { thinkingTokens: recs.reduce((s, x) => s + x.thinkingTokens, 0), fallbacks: recs.filter((x) => x.fallback).length });
        turns.push(rec);
        fs.appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(rec) + "\n");
        spent += r.costUsd;
        console.log(`${id}: ${r.status}, $${r.costUsd.toFixed(3)} (total $${spent.toFixed(2)})`);
        prev = r;
        if (r.status !== "done") {
          videoDone = false;
          break;
        }
      }
      if (capped) break;
      if (videoDone && values.export && values.tools !== "sim") await exportVideo(tools, path.join(out, "videos", `${task.id}__${cfg.id}.mp4`), `${task.id}__${cfg.id}__export`);
    }
  } finally {
    await close();
  }
  if (capped) console.log(`Stopped at the cap ($${maxUsd}); the summary covers what ran.`);
  writeSummary(out, turns, markedHard, dryRun);
}

main().catch((e) => {
  console.error(e?.stack || String(e));
  process.exit(1);
});
