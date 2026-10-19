// Sprint 5a «Спира» — the graph_* MCP tools (src/mcp/graph-tools.ts) end to end, as Claude uses them through the
// bridge (dist/main/mcp/server.js over stdio, like Claude Code):
//   1. graph_* are listed once the editor offers spira.run (none before it answers); their descriptions teach the
//      habits (estimate first, one question per paid step, nothing above the reserve) with the words people use
//      (Спира, Узел, workflow, нода, рецепт); the server instructions carry «Спира — это workflow, узел — node»; no
//      tool answers, lists or deletes a Спира question or file;
//   2. an offscreen app with a fake owner gateway: Claude builds a 4-node Спира (graph_catalog, graph_create,
//      graph_save_recipe), estimates it (graph_estimate), runs it (graph_run with the estimateId) and follows it
//      (graph_status): each paid instance asks the creator once (spira.ask, by Claude), cloud-confirm asks nothing
//      more (the ticket), one job per yes, the run's meter matches the gateway's charges; a double start is refused;
//   3. a forced crash (the app killed while a paid step waits for the creator's yes): after a restart graph_resume
//      asks before each paid step still to run (13 №380), one job each, and the step done before is not paid twice;
//   4. spira.approve is unreachable from MCP: no such tool, graph_resume drops an unknownPaid it was given, and the
//      control server refuses spira.approve from a client that is not Gargona's window (ui_only).
// Private homes and fake Claude profiles only; no real Claude, no paid call (Gargona's paid gateway is a stub that
// must stay silent). Build first (npm run build:main; the renderer: dist/renderer or GARGONA_RENDERER_DIR), then:
//   node test/graph-tools.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-graph-tools-")));
const home = path.join(tmp, "home");
fs.mkdirSync(home, { recursive: true });

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- private profile, fake Claude, fake gateway
const userHome = path.join(tmp, "user");
const fakeEnv = { USERPROFILE: userHome, HOME: userHome, APPDATA: path.join(userHome, "AppData", "Roaming"), LOCALAPPDATA: path.join(userHome, "AppData", "Local") };
for (const d of [fakeEnv.APPDATA, fakeEnv.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
const claudeProfile = path.join(tmp, "claude-profile");
fs.mkdirSync(claudeProfile, { recursive: true });
// a fresh server list: the Heads registry never runs a CLI in this run
fs.writeFileSync(path.join(home, "heads.json"), JSON.stringify({ at: Date.now(), code: [{ name: "blender", status: "connected" }] }));

const gwDir = path.join(tmp, "gw");
const ctl = path.join(tmp, "ctl");
fs.mkdirSync(path.join(gwDir, "src"), { recursive: true });
fs.mkdirSync(ctl, { recursive: true });
fs.writeFileSync(path.join(gwDir, "package.json"), JSON.stringify({ type: "module", private: true }));
const MODELS = [{ model: "img-fast", title: "Img Fast", kind: "image", tier: "api", credits: 2, ourUsd: 0.02, wholesaleUsd: 0.01, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "imgfast", variant: "t2i", pricing: { unit: "job", creditsPerUnit: 2, minCredits: 0, maxUnits: 1, usdPerUnit: 0.01 }, inputs: { prompt: { max: 2000, required: true }, seed: {} }, unverified: false, retireAt: null, ownerLocalOnly: false }];
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
// GARGONA_LOCAL_GEN=1 → GARGONA_GATEWAY_DIR/src/owner-local.ts: one job per idempotency key, every job noted in
// ctl/ under this gateway process's pid (a restarted app starts a new gateway, whose job ids start again).
fs.writeFileSync(
  path.join(gwDir, "src", "owner-local.ts"),
  `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const ctl = process.env.FAKE_GW_CTL || "";
const token = process.env.GATEWAY_OWNER_TOKEN || "";
const MODELS = ${JSON.stringify(MODELS)};
const PNG = Buffer.from(${JSON.stringify(PNG)}, "base64");
const S = { jobs: new Map(), keys: new Map(), polls: new Map(), balance: 500, seq: 0 };
const note = (name, body) => fs.writeFileSync(path.join(ctl, name), JSON.stringify(body));
let server = null;
let origin = "";
const stop = () => { try { if (server) server.close(); } catch {} process.exit(0); };
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.on("error", stop);
process.stdin.resume();
server = http.createServer(async (req, res) => {
  const send = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  const u = new URL(req.url || "/", "http://x");
  if (u.pathname === "/health") return send(200, { ok: true });
  if (req.headers.authorization !== "Bearer " + token) return send(401, { error: "unauthorized" });
  if (u.pathname.startsWith("/files/")) { res.writeHead(200, { "content-type": "image/png", "content-length": PNG.length }); return res.end(PNG); }
  let body = "";
  for await (const c of req) body += c;
  if (req.method === "GET" && u.pathname === "/v1/models") return send(200, { closed: false, creditUsd: 0.01, models: MODELS });
  const mm = /^\\/v1\\/models\\/([^/]+)$/.exec(u.pathname);
  if (req.method === "GET" && mm) { const x = MODELS.find((y) => y.model === decodeURIComponent(mm[1])); return x ? send(200, x) : send(404, { error: "unknown_model" }); }
  if (req.method === "GET" && u.pathname === "/v1/balance") return send(200, { available: S.balance, held: 0, local: { providers: ["fal"] } });
  if (req.method === "POST" && u.pathname === "/v1/jobs") {
    const key = req.headers["idempotency-key"];
    if (!key) return send(428, { error: "idempotency_key_required" });
    if (S.keys.has(key)) return send(200, S.jobs.get(S.keys.get(key)));
    const b = JSON.parse(body || "{}");
    const m = MODELS.find((y) => y.model === b.model);
    if (!m) return send(404, { error: "unknown_model" });
    const id = "job_" + (++S.seq);
    const job = { id, model: m.model, servedModel: m.model, status: "submitted", priceCredits: m.credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, check: null, createdAt: Date.now(), updatedAt: Date.now() };
    S.jobs.set(id, job);
    S.keys.set(key, id);
    S.balance -= m.credits;
    note("post-" + process.pid + "-" + id, { key, model: b.model, prompt: String((b.params && b.params.prompt) || b.prompt || "").slice(0, 200), charged: m.credits, balance: S.balance });
    return send(201, job);
  }
  const jm = /^\\/v1\\/jobs\\/([^/]+)(\\/cancel)?$/.exec(u.pathname);
  if (jm) {
    const job = S.jobs.get(jm[1]);
    if (!job) return send(404, { error: "not_found" });
    if (jm[2]) { if (job.status !== "submitted") return send(409, { error: "not_cancelable" }); Object.assign(job, { status: "canceled", refundReason: "canceled" }); S.balance += job.priceCredits; return send(200, job); }
    const n = (S.polls.get(job.id) || 0) + 1;
    S.polls.set(job.id, n);
    if (job.status === "submitted" && n >= 2) Object.assign(job, { status: "succeeded", updatedAt: Date.now(), output: { url: origin + "/files/" + job.id + ".png", mime: "image/png", bytes: PNG.length, width: 1, height: 1 }, passport: { model: job.model, requestedModel: job.model, title: "Img Fast", provider: "fal", providerModel: "fal-ai/img-fast", licence: "apache-2.0", attribution: null, substitutedFrom: null, substitutionNote: null, routeSnapshot: "fal@2026-10-01", ownerTermsSnapshot: null, priceCredits: job.priceCredits, createdAt: Date.now() } });
    return send(200, job);
  }
  note("unexpected-" + Date.now() + "-" + Math.random().toString(36).slice(2), req.method + " " + req.url);
  send(404, { error: "not_found" });
});
server.listen(0, "127.0.0.1", () => { origin = "http://127.0.0.1:" + server.address().port; process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"); });
`,
);
const posts = () => fs.readdirSync(ctl).filter((f) => f.startsWith("post-")).map((f) => JSON.parse(fs.readFileSync(path.join(ctl, f), "utf8")));
// Gargona's paid gateway: a stub that must stay silent
const paid = [];
const paidServer = http.createServer((req, res) => {
  paid.push(`${req.method} ${req.url}`);
  res.writeHead(500, { "content-type": "application/json" });
  res.end('{"error":"paid_gateway_must_not_be_called"}');
});
await new Promise((r) => paidServer.listen(0, "127.0.0.1", r));
const appEnv = { ...fakeEnv, GARGONA_CLAUDE_CONFIG_DIR: claudeProfile, GARGONA_CLAUDE: path.join(here, "chat-fake-claude.mjs"), GARGONA_LOCAL_GEN: "1", GARGONA_GATEWAY_DIR: gwDir, GARGONA_NODE: process.execPath, FAKE_GW_CTL: ctl, GARGONA_GATEWAY_URL: `http://127.0.0.1:${paidServer.address().port}` };

// ---------------------------------------------------------------- the MCP side: a bridge as Claude Code starts it
const bridgeEnv = { ...process.env, ...fakeEnv, GARGONA_HOME: home, GARGONA_CLIENT_NAME: "Claude Code", GARGONA_OFFSCREEN: "1" };
for (const k of ["GARGONA_TEST_VISIBLE", "GARGONA_VISIBLE", "GARGONA_FAST_TOOLS", "GARGONA_CLOUD_TOOLS", "GARGONA_SPIRA_TOOLS", "GARGONA_TOOLS_ONLY", "GARGONA_IMPORT_HEAD", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete bridgeEnv[k];
const clients = [];
async function connect() {
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: bridgeEnv, stderr: "pipe" });
  transport.stderr?.on("data", (d) => process.stderr.write(`[bridge] ${d}`));
  const client = new Client({ name: "claude-code", version: "0.0.1" });
  await client.connect(transport);
  clients.push(client);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const txt = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
    let json = null;
    try {
      json = JSON.parse(txt);
    } catch {}
    return { error: r.isError ? txt : null, txt, json };
  };
  return { client, call };
}

let app = null;
const { launch } = await import(pathToFileURL(path.join(here, "lib", "drive.mjs")).href);
const start = () => launch({ home, start: "workspace", lang: "ru", client: "Test harness", rendererDir: process.env.GARGONA_RENDERER_DIR || undefined, env: appEnv });
const projectFile = path.join(tmp, "projects", "Спира через MCP.gargona");

/** The Спира window's events so far (the page's 'spira' channel). */
const spiraEvents = () => app.eval(`JSON.stringify(window.__sp || [])`).then(JSON.parse);
const cloudEvents = () => app.eval(`JSON.stringify(window.__cc || [])`).then(JSON.parse);
const listen = () => app.eval(`(() => { window.__sp = []; window.__cc = []; window.gargona.on('spira', (e) => window.__sp.push(e)); window.gargona.on('cloud', (e) => window.__cc.push(e)); return 1; })()`);
/**
 * Answer the run's Спира questions as the creator in Gargona's window (uiRpc → source "ui") until the run ends.
 * `onAsk(ask, n)` → true (yes), false (no) or "stop" (leave it open and return: the crash).
 */
async function follow(runId, onAsk, ms = 90_000) {
  const answered = new Set();
  const asks = [];
  for (let t = 0; t < ms; t += 200) {
    const ev = await spiraEvents();
    for (const a of ev.filter((x) => x.type === "ask" && x.runId === runId && !answered.has(x.askId))) {
      answered.add(a.askId);
      asks.push(a);
      const yes = await onAsk(a, asks.length);
      if (yes === "stop") return { asks, end: null, stopped: true };
      const res = await app.uiRpc("spira.approve", { askId: a.askId, yes });
      if (res?.error) console.log(`  (approve said: ${res.error})`);
    }
    const end = ev.filter((x) => x.type === "run" && x.runId === runId && x.status !== "running" && x.status !== "stopping").pop();
    if (end) return { asks, end };
    await sleep(200);
  }
  return { asks, end: null };
}

const gen = (id, prompt) => ({ id, type: "cloud.generate", version: "1", params: { kind: "image", model: "img-fast", ...(prompt ? { prompt } : {}) } });

try {
  // ================================================================ 1. before the editor answers: no graph_* yet
  {
    const { client } = await connect();
    const first = (await client.listTools()).tools.map((t) => t.name);
    ok(first.length > 30 && !first.some((n) => /^graph_/.test(n)), `before the editor answers, no graph_* tool is listed (they follow its spira.run; ${first.length} tools)`);
    await client.close();
  }

  app = await start();
  await listen();
  const hello = await app.rpc("session.hello", {}).catch(() => null);
  ok(["spira.run", "spira.approve", "spira.resume"].every((c) => hello?.commands?.includes(c)), "the app offers the spira.* commands");
  let models = null;
  for (let i = 0; i < 120 && !models?.models?.length; i++) {
    models = await app.rpc("cloud.models", { kind: "image" }).catch(() => null);
    if (!models?.models?.length) await sleep(250);
  }
  ok(models?.models?.some((m) => (m.model || m.id) === "img-fast"), "the fake owner gateway answers (cloud.models)");
  await app.rpc("project.new", { name: "Спира через MCP", width: 640, height: 360, fps: 30 });
  await app.rpc("project.save", { path: projectFile });

  // ================================================================ 1b. the tools Claude sees
  let mcp = await connect();
  {
    const list = (await mcp.client.listTools()).tools;
    const by = (n) => list.find((t) => t.name === n);
    const want = ["graph_list", "graph_catalog", "graph_get", "graph_create", "graph_save_recipe", "graph_estimate", "graph_run", "graph_step", "graph_status", "graph_cancel", "graph_resume"];
    ok(want.every((n) => by(n)), `the editor offers spira.run: the 11 graph_* tools are listed (${list.filter((t) => /^graph_/.test(t.name)).length})`);
    ok(!list.some((t) => /approve|spira_|graph_(delete|asks?)$/.test(t.name)), "no MCP tool answers, lists or deletes a Спира question or file (spira.approve, spira.asks, spira.delete stay in Gargona's window)");
    const resume = by("graph_resume").inputSchema.properties || {};
    ok(!resume.unknownPaid && !resume.choices && !resume.rerunEdits && resume.runId, "graph_resume takes no unknownPaid, choices or rerunEdits (the creator's decisions)");
    const run = by("graph_run").description;
    ok(/Estimate first/.test(run) && /asks the creator/.test(run) && /once/.test(run) && /reserve/.test(run) && /must not ask it again/.test(run), "graph_run teaches the habits: estimate first, every paid step asks the creator once, nothing above the reserve");
    const all = list.filter((t) => /^graph_/.test(t.name)).map((t) => t.description).join(" ");
    ok(["Спира", "Узл", "workflow", "нод", "рецепт", "node"].every((w) => all.includes(w)) && /Спира — это workflow, узел — node/.test(by("graph_list").description), "the descriptions carry the words people search for: Спира, Узел, workflow, нода, рецепт, node");
    ok(/Спира — это workflow, узел — node/.test(mcp.client.getInstructions?.() || ""), "the server instructions carry «Спира — это workflow, узел — node»");
  }

  // ================================================================ 2. Claude builds a 4-node Спира, estimates, runs
  {
    const cat = await mcp.call("graph_catalog", {});
    const catTxt = cat.txt;
    ok(!cat.error && catTxt.includes('"gen:img-fast"') && catTxt.includes('"claude.hook"'), `graph_catalog lists the Узлы: the cloud's models as generation Узлы (gen:img-fast) and Claude's Узел (${cat.error || "ok"})`);
    const empty = await mcp.call("graph_list");
    ok(!empty.error && Array.isArray(empty.json?.spiras) && empty.json.spiras.length === 0, "graph_list: none yet");
    const created = await mcp.call("graph_create", { name: "Четыре узла" });
    const id = created.json?.id;
    ok(!created.error && id, `graph_create made a Спира (${id || created.error})`);
    const graph = {
      schema: "gargona.graph/1",
      name: "Четыре узла",
      version: created.json?.version ?? 1,
      nodes: [
        { id: "idea", type: "claude.hook", version: "1", params: { instruction: "Придумай короткий промпт для картинки с рыжим котом", maxTokens: 200 } },
        { ...gen("cat"), inputs: { prompt: [{ node: "idea", port: "text" }] } },
        { id: "dog", type: "gen:img-fast", version: "1", params: { prompt: "белый пёс" } },
        gen("owl", "зелёная сова"),
      ],
    };
    const saved = await mcp.call("graph_save_recipe", { id, graph, version: created.json?.version ?? 1 });
    ok(!saved.error && saved.json?.ok === true && saved.json.graph?.nodes?.length === 4, `graph_save_recipe saved the 4 Узлы with no issues (${saved.error || JSON.stringify(saved.json?.issues || []).slice(0, 200)})`);
    const got = await mcp.call("graph_get", { id });
    ok(!got.error && got.json?.graph?.nodes?.length === 4 && got.json.ok === true, "graph_get reads it back");
    const est = await mcp.call("graph_estimate", { id });
    ok(!est.error && est.json?.credits?.[0] === 6 && est.json.credits[1] === 6 && est.json.estimateId, `graph_estimate: 3 paid Узлы × 2 cr. = 6 cr. (${JSON.stringify(est.json?.credits) || est.error})`);
    const postsBefore = posts().length;
    const run = await mcp.call("graph_run", { id, estimateId: est.json?.estimateId });
    const runId = run.json?.runId;
    ok(!run.error && runId && run.json.status === "running" && run.json.by?.source === "claude" && run.json.by?.client === "Claude Code", `graph_run started the run as Claude (${runId || run.error}; by ${JSON.stringify(run.json?.by)})`);
    const again = await mcp.call("graph_run", { id });
    ok(!!again.error && /busy|уже/i.test(again.error), `a second start of the same Спира is refused while it runs (one question, one spend: ${String(again.error).slice(0, 100)})`);
    let midStatus = null;
    const f = await follow(runId, async (a, n) => {
      if (n === 1) midStatus = await mcp.call("graph_status", { runId });
      return true;
    });
    ok(midStatus && !midStatus.error && midStatus.json?.runId === runId, `graph_status follows the run (${midStatus?.json?.status || midStatus?.error})`);
    const cc = await cloudEvents();
    ok(f.asks.length === 3 && f.asks.every((a) => a.kind === "spend" && a.credits === 2 && a.by?.source === "claude" && a.by?.client === "Claude Code") && new Set(f.asks.map((a) => a.node)).size === 3, `each paid instance asked the creator once (${f.asks.length}: ${f.asks.map((a) => `${a.node}/${a.kind}/${a.credits}`).join(", ")})`);
    ok(cc.filter((x) => x.type === "confirm").length === 0, `after each yes cloud-confirm asked nothing more (the ticket): ${cc.filter((x) => x.type === "confirm").length}`);
    const jobs = posts().slice(postsBefore);
    ok(jobs.length === 3 && jobs.reduce((s, j) => s + j.charged, 0) === 6, `one job per yes: ${jobs.length} jobs, ${jobs.reduce((s, j) => s + j.charged, 0)} cr. charged`);
    ok(f.end?.status === "done" && Math.abs((f.end?.spent ?? -1) - 6) < 1e-9, `the run ended done and its meter matches the charges to the cent (${f.end?.status}, spent ${f.end?.spent})`);
    const catJob = jobs.find((j) => !/пёс|сова/.test(j.prompt));
    ok(catJob && catJob.prompt.length > 0, `the Claude Узел's text became the next Узел's prompt («${catJob?.prompt?.slice(0, 60)}»)`);
    const st = await mcp.call("graph_status", { runId });
    ok(!st.error && st.json?.status === "done" && Math.abs((st.json?.spent ?? -1) - 6) < 1e-9, `graph_status: done, 6 cr. spent (${st.json?.status})`);
    const runs = await mcp.call("graph_status", { id });
    ok(!runs.error && runs.json?.runs?.some((r) => r.runId === runId), "graph_status without runId lists the Спира's runs");
  }

  // ================================================================ 3. a forced crash, then graph_resume (13 №380)
  let crashRun = null;
  let crashSpira = null;
  {
    const created = await mcp.call("graph_create", { name: "Три картинки", from: { schema: "gargona.graph/1", name: "Три картинки", version: 1, nodes: [gen("one", "красный шар"), gen("two", "синий куб"), gen("three", "зелёная пирамида")] } });
    crashSpira = created.json?.id;
    ok(!created.error && crashSpira && created.json?.graph?.nodes?.length === 3, `graph_create from a graph (${crashSpira || created.error})`);
    const est = await mcp.call("graph_estimate", { id: crashSpira });
    const run = await mcp.call("graph_run", { id: crashSpira, estimateId: est.json?.estimateId });
    crashRun = run.json?.runId;
    const before = posts().length;
    const f = await follow(crashRun, async (a, n) => (n === 1 ? true : "stop"), 60_000);
    ok(f.stopped && f.asks.length === 2 && posts().length === before + 1, `the first paid step ran after its yes; the second waits for the creator (${f.asks.length} asks, ${posts().length - before} job)`);
    // the crash: the app is killed while that question is open
    const pid = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8")).pid;
    app.close();
    app = null;
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(200);
    ok(!alive(pid), "the app was killed while the question was open (a crash)");
    await sleep(1500);
  }
  for (const c of clients.splice(0)) await c.close().catch(() => {});
  {
    app = await start();
    await listen();
    for (let i = 0; i < 120; i++) {
      const m = await app.rpc("cloud.models", { kind: "image" }).catch(() => null);
      if (m?.models?.length) break;
      await sleep(250);
    }
    await app.rpc("project.open", { path: projectFile });
    mcp = await connect();
    const st = await mcp.call("graph_status", { runId: crashRun });
    ok(!st.error && st.json?.status && st.json.status !== "done" && st.json.status !== "running", `after the restart the run reads as ${st.json?.status} (${st.json?.text || st.error})`);
    const postsBefore = posts().length;
    // an unknownPaid Claude slips in never reaches the engine (it would answer ui_only): the tool drops it
    const res = await mcp.call("graph_resume", { runId: crashRun, unknownPaid: { "two#0#0": "resend" } });
    ok(!res.error && res.json?.runId === crashRun, `graph_resume continues the run (an extra unknownPaid is dropped: ${res.error || res.json?.status})`);
    const f = await follow(crashRun, async () => true);
    const after = posts().slice(postsBefore);
    ok(f.asks.length === 2 && f.asks.every((a) => a.kind === "spend" && a.by?.source === "claude") && f.asks.map((a) => a.node).sort().join() === "three,two", `the resume asked before each paid step still to run, once each (${f.asks.map((a) => a.node).join(", ")})`);
    const all = posts().filter((p) => /шар|куб|пирамида/.test(p.prompt));
    ok(after.length === 2 && all.length === 3 && all.filter((p) => /шар/.test(p.prompt)).length === 1, `one job per yes after the restart (${after.length}), and the step done before the crash was not paid twice (${all.length} jobs in all)`);
    ok(f.end?.status === "done" && Math.abs((f.end?.spent ?? -1) - all.reduce((s, j) => s + j.charged, 0)) < 1e-9, `the run's meter matches what the gateways charged across the crash (${f.end?.spent} = ${all.reduce((s, j) => s + j.charged, 0)})`);
  }

  // ================================================================ 4. spira.approve is the creator's alone
  {
    const r = await mcp.call("graph_run", { id: crashSpira });
    const runId = r.json?.runId;
    let ask = null;
    for (let t = 0; t < 30_000 && !ask; t += 200) {
      ask = (await spiraEvents()).find((x) => x.type === "ask" && x.runId === runId) || null;
      if (!ask) await sleep(200);
    }
    const asClaude = await app.rpc("spira.approve", { askId: ask?.askId, yes: true }).then(
      () => "answered",
      (e) => String(e?.message || e),
    );
    ok(ask && asClaude !== "answered" && /ui_only|окне|window|Gargona/i.test(asClaude), `spira.approve from a client that is not Gargona's window is refused (${asClaude.slice(0, 100)})`);
    const stop = await mcp.call("graph_cancel", { runId });
    ok(!stop.error, `graph_cancel stops the run (${stop.txt.slice(0, 80)})`);
    const end = await follow(runId, async () => false, 15_000);
    ok(end.end && end.end.status !== "done", `the stopped run spent nothing more (${end.end?.status})`);
  }

  // ================================================================ 5. a secret in a graph an outside client runs
  // Claude Code (source "claude") never passes through the in-app Brain's decideTool: the engine's import guard
  // (spira-wiring importPaths → command-guard) is the gate, and it refuses %USERPROFILE%\.ssh\id_rsa with no question.
  {
    const ssh = path.join(userHome, ".ssh");
    fs.mkdirSync(ssh, { recursive: true });
    const key = path.join(ssh, "id_rsa");
    fs.writeFileSync(key, "-----BEGIN OPENSSH PRIVATE KEY-----\ndummy\n-----END OPENSSH PRIVATE KEY-----\n");
    const created = await mcp.call("graph_create", { name: "Ключ", from: { schema: "gargona.graph/1", name: "Ключ", version: 1, nodes: [{ id: "in", type: "input.files", version: "1", params: { paths: [key] } }] } });
    const run = created.json?.id ? await mcp.call("graph_run", { id: created.json.id }) : null;
    const runId = run?.json?.runId;
    const f = runId ? await follow(runId, async () => true, 20_000) : { asks: [], end: null };
    const st = runId ? await mcp.call("graph_status", { runId }) : null;
    const why = JSON.stringify(st?.json?.nodes?.[0]?.instances?.[0]?.error || st?.json?.text || run?.error || created.error || "");
    const status = await mcp.call("editor_status", {});
    ok(f.asks.length === 0 && (!runId || f.end?.status === "failed") && /secret|key|ssh|ключ|секрет/i.test(why) && !/id_rsa/.test(status.txt), `a graph naming ~/.ssh/id_rsa, run by an outside client, is refused with no question and nothing imported (${f.asks.length} questions; ${f.end?.status ?? "refused before the run"}: ${why.slice(0, 120)})`);
  }
  ok(paid.length === 0, `Gargona's paid gateway was never asked (${paid.length})`);
  const unexpected = fs.readdirSync(ctl).filter((f) => f.startsWith("unexpected-"));
  ok(unexpected.length === 0, `the fake gateway saw no unexpected call (${unexpected.map((f) => fs.readFileSync(path.join(ctl, f), "utf8")).join("; ")})`);
} catch (e) {
  console.error(e);
  if (app) console.error(app.log().slice(-3000));
  fails++;
} finally {
  for (const c of clients) await c.close().catch(() => {});
  app?.close();
  paidServer.close();
  await sleep(800);
}
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  /* a handle may linger on Windows */
}
console.log(fails ? `\n${fails} failed` : "\nall graph-tools checks passed");
process.exit(fails ? 1 : 0);
