// Gargona's cloud brain in the desktop (wave 2, stream 5: src/main/cloud-brain.ts on the vendored
// CloudBrainClient) against a fake gateway: the brain's task stream (contract v1, SSE with relay calls)
// and the Cloud head's API on a loopback port, the editor's real control server and its real MCP bridge
// (dist/main/mcp/server.js as a child) in a private folder. No real Claude, gateway, provider or payment.
//   - a task's tool calls run on THIS editor through the bridge and the engine (activity says
//     "Gargona Cloud"); tools/list offers only the task's toolset;
//   - out of scope: a tool outside the toolset, a file outside the project's folders: refused here, the
//     engine never runs them;
//   - money: the allowance holds (a generation within it runs without a question); above it the
//     creator's yes (cloud.confirm) is needed for that one generation: no → nothing, yes → one job; an
//     allowance of 0 generates nothing; POST /v1/jobs sees only allowed generations;
//   - one conversation per project and kind, kept in a file; a conversation the gateway lost starts anew
//     with the «restarted» text; spend limits with their texts and the offer of the local brain; a 401
//     gets one licence refresh; signed out: the licence text.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud } = require(path.join(root, "dist/main/main/cloud.js"));
const { ControlServer } = require(path.join(root, "dist/main/main/control-server.js"));
const { cloudBrainEditor, createCloudBrain, outcomeNotice, FileConversations } = require(path.join(root, "dist/main/main/cloud-brain.js"));
const { appScope, conversationKey } = require(path.join(root, "dist/main/main/cloud-vendor/app-client.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-brain-"));
// The project's folders must be ones the client sends: where the system's temp folder is inside Windows
// (C:\Windows\TEMP) it never is, so the project then lives in a temp folder of the checkout.
let projBase = path.join(tmp, "projects");
if (appScope({ writeRoots: [path.join(projBase, "x.assets")] }).dropped.length) projBase = fs.mkdtempSync(path.join(root, ".tmp-cloud-brain-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const UI = { source: "ui" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (r) => (r?.result?.content || []).map((c) => c.text || "").join("\n");

// ------------------------------------------------------------------ the fake gateway
const MODELS = [{ model: "flux-schnell", title: "FLUX.1 schnell", kind: "image", tier: "api", credits: 6, ourUsd: 0.06, wholesaleUsd: 0.04, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [] }];
const S = {
  token: "tok",
  valid: new Set(["tok"]),
  refreshes: 0,
  posts: 0,
  tasks: [], // bodies of POST /v1/brain/tasks
  conversations: new Set(),
  mode: "ok", // ok | user_month | spend_limit
  script: async () => [],
};
const pending = new Map(); // taskId/callId → resolve(reply)
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const gateway = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  let raw = "";
  for await (const c of req) raw += c;
  if (req.headers.authorization !== `Bearer ${S.token}` || !S.valid.has(S.token)) return json(res, 401, { error: "unauthorized" });
  // the Cloud head
  const mm = /^\/v1\/models\/([^/]+)$/.exec(u.pathname);
  if (req.method === "GET" && u.pathname === "/v1/models") return json(res, 200, { closed: false, creditUsd: 0.01, models: MODELS });
  if (req.method === "GET" && mm) {
    const m = MODELS.find((x) => x.model === decodeURIComponent(mm[1]));
    return m ? json(res, 200, m) : json(res, 404, { error: "unknown_model" });
  }
  if (req.method === "POST" && u.pathname === "/v1/jobs") {
    S.posts++;
    return json(res, 201, { id: `job_${S.posts}`, model: "flux-schnell", servedModel: "flux-schnell", status: "submitted", priceCredits: MODELS[0].credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, check: null, createdAt: 1, updatedAt: 1 });
  }
  // the brain
  const rm = /^\/v1\/brain\/tasks\/([^/]+)\/relay$/.exec(u.pathname);
  if (req.method === "POST" && rm) {
    const b = JSON.parse(raw);
    const k = `${rm[1]}/${b.callId}`;
    const done = pending.get(k);
    if (!done) return json(res, 404, { error: "unknown_call" });
    pending.delete(k);
    done(b);
    res.writeHead(204);
    return res.end();
  }
  if (req.method === "POST" && u.pathname === "/v1/brain/tasks") {
    const body = JSON.parse(raw);
    S.tasks.push(body);
    if (S.mode === "user_month") return json(res, 429, { error: "brain_spend_limit", period: "user_month", retryAfterMs: 1000 });
    if (S.mode === "spend_limit") return json(res, 429, { error: "brain_spend_limit", period: "day" });
    if (body.conversationId && !S.conversations.has(body.conversationId)) return json(res, 404, { error: "conversation_not_found" });
    const n = S.tasks.length;
    const taskId = `task_${n}`;
    const conversationId = body.conversationId || `conv_${n}`;
    S.conversations.add(conversationId);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    send("task", { v: 1, taskId, conversationId });
    let calls = 0;
    const relay = (method, params) =>
      new Promise((resolve) => {
        const callId = `call_${++calls}`;
        pending.set(`${taskId}/${callId}`, resolve);
        send("relay", { callId, method, params });
      });
    const replies = await S.script(relay, body);
    S.lastReplies = replies;
    send("text", { delta: "Готово." });
    send("result", { v: 1, taskId, conversationId, status: "done", text: "Готово.", provider: "anthropic", route: null, units: 1, budgetUsed: 0.1, requests: 1, toolCalls: calls });
    return res.end();
  }
  json(res, 404, { error: "not_found" });
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${gateway.address().port}`;

let ctl = null;
let brain = null;
try {
  const home = path.join(tmp, "home");
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  await d("project.new", { name: "Cloud brain", width: 640, height: 360, fps: 30 });
  const projectFile = path.join(projBase, "Cloud brain.gargona");
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  await d("project.save", { path: projectFile });
  registerCloud(e, { endpoint: async () => ({ url: origin, token: S.token, local: false }), refreshToken: async () => {}, lang: "ru", requestTimeoutMs: 3000 });
  ctl = new ControlServer(e, path.join(home, "bridge.json"), { cmd: process.execPath, args: [], appRoot: root });
  await ctl.start(0);

  const asked = [];
  // The window: the creator answers the cloud brain's question above the allowance (no, then yes).
  const answers = [];
  e.on("cloud.confirm", (c) => {
    asked.push(c);
    const yes = answers.shift() === true;
    setTimeout(() => void d("cloud.confirmAnswer", { id: c.id, yes }), 20);
  });
  let signedIn = true;
  brain = createCloudBrain({
    engine: e,
    endpoint: async () => (signedIn ? { url: origin, token: S.token, local: false } : null),
    refreshToken: async () => {
      S.refreshes++;
      S.token = "tok";
    },
    lang: "ru",
    appRoot: root,
    home,
    conversationsFile: path.join(tmp, "conversations.json"),
    client: { sleep: (ms) => sleep(Math.min(ms, 20)), idleTimeoutMs: 20_000, recoverPolls: 1 },
  });

  // ---------------------------------------------------------------- a task with tools and money
  const outside = process.platform === "win32" ? "C:\\Windows\\win.ini" : "/etc/hosts";
  const gen = (prompt) => ({ name: "cloud_generate_image", arguments: { model: "flux-schnell", prompt } });
  S.script = async (relay) => {
    const r = {};
    r.list = await relay("tools/list", {});
    r.status = await relay("tools/call", { name: "editor_status", arguments: {} });
    r.marker = await relay("tools/call", { name: "markers_add", arguments: { time: 1.5, label: "from the cloud" } });
    r.ffmpeg = await relay("tools/call", { name: "tools_ffmpeg", arguments: { args: ["-version"] } });
    r.outside = await relay("tools/call", { name: "media_import", arguments: { paths: [outside] } });
    r.gen1 = await relay("tools/call", gen("a fox within the allowance"));
    r.gen2 = await relay("tools/call", gen("a fox above it: the creator says no"));
    r.gen3 = await relay("tools/call", gen("a fox above it: the creator says yes"));
    r.models = await relay("tools/call", { name: "cloud_models", arguments: { kind: "image" } });
    return r;
  };
  answers.push(false, true);
  const events = [];
  const out = await brain.run({ prompt: "Сделай ролик про лису", cloudCredits: 10, onEvent: (ev) => events.push(ev) });
  const R = S.lastReplies || {};
  const body = S.tasks[0];
  ok(out.ok && out.result.status === "done" && out.taskId === "task_1", `the task ran to its result (${out.ok ? out.result.status : out.error?.code})`);
  ok(body.kind === "creative" && body.lang === "ru" && body.cloudCredits === 10 && body.scope.writeRoots.length === 1 && body.scope.writeRoots[0].endsWith("Cloud brain.assets") && body.scope.roots.includes(path.dirname(projectFile)), "the task carries the open project's folders, the language and the allowance");
  const names = (R.list?.result?.tools || []).map((t) => t.name);
  ok(names.includes("editor_status") && names.includes("markers_add") && names.includes("cloud_generate_image") && !names.includes("tools_ffmpeg") && !names.includes("editor_screenshot"), `tools/list: the bridge's tools of the task's toolset only (${names.length})`);
  ok(/Cloud brain/.test(textOf(R.status)) && !R.status?.result?.isError, "editor_status ran on this editor (the project's name in the answer)");
  ok(e.project.markers.some((m) => m.label === "from the cloud" && Math.abs(m.time - 1.5) < 1e-6) && e.activity.some((a) => a.method === "markers.add" && a.source === "claude" && a.client === "Gargona Cloud"), "markers_add ran through the bridge and the engine (activity: Gargona Cloud)");
  ok(R.ffmpeg?.result?.isError && /не выполнила этот вызов/.test(textOf(R.ffmpeg)) && !e.activity.some((a) => a.method === "tools.ffmpeg"), "a tool outside the toolset is refused here; the engine never runs it");
  ok(R.outside?.result?.isError && /outside the project's folders/.test(textOf(R.outside)) && !e.project.media.length && !e.activity.some((a) => a.method === "media.import"), "a file outside the project's folders is refused here; nothing imported");
  const denied = events.filter((ev) => ev.type === "local_denied").map((ev) => ev.tool);
  ok(denied.includes("tools_ffmpeg") && denied.includes("media_import"), "both refusals are local_denied events for the chat");

  ok(!R.gen1?.result?.isError && /"jobId": "job_1"/.test(textOf(R.gen1)) && asked.length === 2, "within the allowance (6 of 10 cr.) the generation runs without a question");
  const spends = events.filter((ev) => ev.type === "spend");
  ok(spends[0]?.credits === 6 && spends[0]?.left === 4 && spends[0]?.approved === false && /у нас 6 кр\./.test(spends[0]?.price || ""), "the spend event shows the price and what is left");
  ok(asked[0]?.client === "Gargona Cloud" && asked[0]?.credits === 6 && asked[0]?.left === 4 && /разрешено ещё 4 кр\./.test(asked[0]?.text || "") && typeof asked[0]?.expiresAt === "number", "above the allowance the creator is asked (cloud.confirm: Gargona Cloud, price, what is left)");
  ok(R.gen2?.result?.isError && /разрешено ещё 4 кр\./.test(textOf(R.gen2)), "no → the generation is refused");
  ok(!R.gen3?.result?.isError && /"jobId": "job_2"/.test(textOf(R.gen3)) && spends[1]?.approved === true, "yes → that one generation runs");
  ok(S.posts === 2, `POST /v1/jobs saw only the two allowed generations (${S.posts})`);
  ok(e.activity.filter((a) => a.method === "cloud.generate" && a.client === "Gargona Cloud").length === 2 && /flux-schnell/.test(textOf(R.models)), "the Cloud head's tools run in process on the engine (not through the bridge)");
  const saved = new FileConversations(path.join(tmp, "conversations.json")).get(conversationKey(path.resolve(projectFile), "creative"));
  ok(saved?.id === "conv_1", "the conversation is kept per project and kind, in a file");

  // ---------------------------------------------------------------- allowance 0: nothing is generated
  S.script = async (relay) => ({ gen: await relay("tools/call", gen("no allowance")) });
  const a0 = asked.length;
  const zero = await brain.run({ prompt: "ещё лису", onEvent: () => {} });
  ok(zero.ok && S.tasks.at(-1).cloudCredits === undefined && S.lastReplies.gen.result.isError && /has not allowed generations/.test(textOf(S.lastReplies.gen)) && asked.length === a0 && S.posts === 2, "no allowance (the default 0): no generation, no question, no job");
  ok(S.tasks.at(-1).conversationId === "conv_1", "the next creative task of the project continues its conversation");

  // ---------------------------------------------------------------- kinds and restart
  S.script = async () => ({});
  const routine = await brain.run({ prompt: "почисти транскрипт", kind: "routine" });
  ok(routine.ok && S.tasks.at(-1).kind === "routine" && !S.tasks.at(-1).conversationId, "a routine task never continues the creative conversation");
  S.conversations.clear();
  const evs = [];
  const again = await brain.run({ prompt: "продолжим", onEvent: (ev) => evs.push(ev) });
  const restartedEv = evs.find((ev) => ev.type === "restarted");
  ok(again.ok && again.restarted && restartedEv?.text === "Прежний разговор с облачным мозгом закончился — начат новый." && !S.tasks.at(-1).conversationId, "a conversation the gateway lost: a new one, with the restart text");
  ok(outcomeNotice(again, "ru")?.text === restartedEv?.text, "outcomeNotice gives the window the restart text");

  // ---------------------------------------------------------------- spend limits
  S.mode = "user_month";
  const month = await brain.run({ prompt: "ещё" });
  ok(!month.ok && month.error.code === "user_month_limit" && month.error.offerLocal && /месячный лимит облачного мозга/.test(month.error.text), "the creator's monthly allowance: its text and the brain on the creator's computer offered");
  S.mode = "spend_limit";
  const ours = await brain.run({ prompt: "ещё", lang: "en" });
  ok(!ours.ok && ours.error.code === "spend_limit" && ours.error.offerLocal && /overall spend limit/.test(ours.error.text) && outcomeNotice(ours).offerLocal, "our account's limit: told apart, in the task's language");
  S.mode = "ok";

  // ---------------------------------------------------------------- licence
  S.valid = new Set(["tok"]);
  S.token = "stale";
  const n401 = S.tasks.length;
  const refreshed = await brain.run({ prompt: "после обновления лицензии" });
  ok(refreshed.ok && S.refreshes === 1 && S.tasks.length === n401 + 1, "a 401: one licence refresh, the task once more");
  signedIn = false;
  const out2 = await brain.run({ prompt: "без входа" });
  ok(!out2.ok && out2.error.gatewayCode === "cloud_unavailable" && /Лицензия не подтвердилась/.test(out2.error.text), "signed out: the licence text, nothing sent");
  signedIn = true;

  // ---------------------------------------------------------------- the ceiling is the call's own
  {
    // The client passes the price it committed for THIS call (opts.maxCredits); no per-model value
    // another task's quote could raise, and none at all is a ceiling of 0.
    const ed = cloudBrainEditor(e, { listTools: async () => ({ tools: [] }), callTool: async () => ({ content: [] }) });
    const signal = new AbortController().signal;
    const args = { model: "flux-schnell", prompt: "a ceiling" };
    const p0 = S.posts;
    const low = await ed.callTool("cloud_generate_image", args, { signal, maxCredits: MODELS[0].credits - 1 });
    const none = await ed.callTool("cloud_generate_image", args, { signal });
    const fits = await ed.callTool("cloud_generate_image", args, { signal, maxCredits: MODELS[0].credits });
    const said = (r) => (r?.content || []).map((c) => c.text || "").join(" ");
    ok(low.isError && /price_changed/.test(said(low)) && none.isError && /price_changed/.test(said(none)) && !fits.isError && S.posts === p0 + 1, `a generation runs only within its own call's committed price (${said(low).slice(0, 50)})`);
  }
} catch (err) {
  console.error(err);
  fails++;
} finally {
  await brain?.dispose().catch(() => {});
  ctl?.stop();
  gateway.close();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(projBase, { recursive: true, force: true });
  } catch {
    /* a file still open */
  }
}
console.log(fails ? `\ncloud brain: ${fails} failed` : "\ncloud brain: all ok");
process.exit(fails ? 1 : 0);
