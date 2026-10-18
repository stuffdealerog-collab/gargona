// The creator's yes before Gargona Cloud spends credits for an outside client (E6.2, stream 5:
// src/main/cloud-confirm.ts, the gate in cloud.ts cloud.generate), against a stub of the gateway's HTTP
// API on a loopback port and the editor's real control server (the bridge's door) in a private folder:
//   - Claude Desktop's generation waits: the cloud.confirm event carries {id, client, kind, model,
//     credits, priceLine, expiresAt}; nothing reaches POST /v1/jobs until the window's yes;
//   - no → not_confirmed; no answer in time → not_confirmed; in both no job reaches the gateway, and the
//     code is a CLOUD_NOT_STARTED one (the cloud brain gives such credits back);
//   - cloud.confirmAnswer and cloud.confirms belong to the window: refused over the bridge;
//   - the creator's own click and Gargona's Brain (which asks itself) are not asked; a bridge client
//     calling itself "Gargona Cloud" is; the cloud brain's in-process context is not, but its price may
//     not grow (price_changed); a price that grew while the creator decided is refused too;
//   - too many questions at once: the next one is refused at once.
// No real gateway, provider, payment or Claude.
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
const { cloudConfirmFor, trustedContext, MAX_WAITING, CONFIRM_TIMEOUT_MS } = require(path.join(root, "dist/main/main/cloud-confirm.js"));
const { generationNotStarted, CLOUD_NOT_STARTED } = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-confirm-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const UI = { source: "ui" };
const notStarted = (msg) => generationNotStarted({ isError: true, content: [{ type: "text", text: `Error: ${msg}` }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ the stub gateway
const MODELS = [{ model: "flux-schnell", title: "FLUX.1 schnell", kind: "image", tier: "api", credits: 6, ourUsd: 0.06, wholesaleUsd: 0.04, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [] }];
const S = { posts: 0, quotes: 0, jobs: 0 };
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const gateway = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  for await (const _ of req);
  if (req.headers.authorization !== "Bearer tok") return json(res, 401, { error: "unauthorized" });
  if (req.method === "GET" && u.pathname === "/v1/models") return json(res, 200, { closed: false, creditUsd: 0.01, models: MODELS });
  const mm = /^\/v1\/models\/([^/]+)$/.exec(u.pathname);
  if (req.method === "GET" && mm) {
    S.quotes++;
    const m = MODELS.find((x) => x.model === decodeURIComponent(mm[1]));
    return m ? json(res, 200, m) : json(res, 404, { error: "unknown_model" });
  }
  if (req.method === "POST" && u.pathname === "/v1/jobs") {
    S.posts++;
    const id = `job_${++S.jobs}`;
    return json(res, 201, { id, model: "flux-schnell", servedModel: "flux-schnell", status: "submitted", priceCredits: MODELS[0].credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, check: null, createdAt: 1, updatedAt: 1 });
  }
  json(res, 404, { error: "not_found" });
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${gateway.address().port}`;

let ctl = null;
try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  await d("project.new", { name: "Cloud confirm", width: 640, height: 360, fps: 30 });
  const TIMEOUT = 500;
  registerCloud(e, { endpoint: async () => ({ url: origin, token: "tok", local: false }), refreshToken: async () => {}, lang: "ru", requestTimeoutMs: 3000, confirmTimeoutMs: TIMEOUT });
  ok(e.listCommands().includes("cloud.confirmAnswer") && e.listCommands().includes("cloud.confirms") && CONFIRM_TIMEOUT_MS === 120_000, "registerCloud adds cloud.confirmAnswer and cloud.confirms; the default wait is 120 s");

  // The editor's real door for Claude Desktop / Claude Code (loopback, bearer token), in a private folder.
  ctl = new ControlServer(e, path.join(tmp, "home", "bridge.json"), { cmd: process.execPath, args: [], appRoot: root });
  const port = await ctl.start(0);
  const bridge = (method, params, client = "Claude Desktop") =>
    fetch(`http://127.0.0.1:${port}/rpc`, { method: "POST", headers: { authorization: `Bearer ${ctl.token}`, "content-type": "application/json" }, body: JSON.stringify({ method, params, clientId: `id-${client}`, client }) }).then((r) => r.json());
  const asked = [];
  const closed = [];
  e.on("cloud.confirm", (c) => asked.push(c));
  e.on("cloud.confirmDone", (c) => closed.push(c));
  const GEN = { kind: "image", model: "flux-schnell", prompt: "a red fox in the snow" };
  const next = async (n) => {
    for (let i = 0; i < 200 && asked.length < n; i++) await sleep(10);
    return asked[n - 1];
  };

  // ---------------------------------------------------------------- yes
  const t0 = Date.now();
  const p1 = bridge("cloud.generate", GEN);
  const q1 = await next(1);
  ok(!!q1 && q1.client === "Claude Desktop" && q1.kind === "image" && q1.model === "flux-schnell" && q1.credits === 6 && q1.priceLine === "оптом $0,04 · у нас 6 кр. (≈ $0,06)" && typeof q1.id === "string", `Claude Desktop's generation asks the creator: ${JSON.stringify(q1 && { client: q1.client, kind: q1.kind, model: q1.model, credits: q1.credits, priceLine: q1.priceLine })}`);
  ok(q1 && q1.expiresAt >= t0 + TIMEOUT && q1.expiresAt <= Date.now() + TIMEOUT && /Claude Desktop хочет сгенерировать/.test(q1.text), "expiresAt is the deadline; the question's text is in the creator's language");
  await sleep(60);
  ok(S.posts === 0, "while the creator decides, nothing reaches POST /v1/jobs");
  const waiting = await d("cloud.confirms", {});
  ok(waiting.waiting.length === 1 && waiting.waiting[0].id === q1.id, "cloud.confirms lists the question for a reloaded window");
  const viaBridge = await bridge("cloud.confirmAnswer", { id: q1.id, yes: true });
  const listViaBridge = await bridge("cloud.confirms", {});
  ok(/creator's answer in Gargona's window/.test(viaBridge.error || "") && /creator's answer/.test(listViaBridge.error || "") && S.posts === 0, "cloud.confirmAnswer and cloud.confirms over the bridge are refused (window only)");
  const ans = await d("cloud.confirmAnswer", { id: q1.id, yes: true });
  const r1 = await p1;
  ok(ans.ok && ans.outcome === "yes" && r1.result?.jobId === "job_1" && S.posts === 1 && r1.result.credits === 6, `the window's yes: one job (${r1.result?.jobId || r1.error})`);
  ok(closed.some((c) => c.id === q1.id && c.outcome === "yes"), "cloud.confirmDone closes the dialog");
  const late = await d("cloud.confirmAnswer", { id: q1.id, yes: true });
  ok(late.ok === false && late.expired === true && S.posts === 1, "an answer to a closed question changes nothing");

  // ---------------------------------------------------------------- no
  const p2 = bridge("cloud.generate", GEN, "Claude Code");
  const q2 = await next(2);
  await d("cloud.confirmAnswer", { id: q2.id, yes: false });
  const r2 = await p2;
  ok(q2.client === "Claude Code" && /^not_confirmed: Создатель не разрешил/.test(r2.error || "") && S.posts === 1, `no → refused, no job (${(r2.error || "").slice(0, 60)})`);
  ok(notStarted(r2.error) === "not_confirmed" && CLOUD_NOT_STARTED.includes("not_confirmed"), "the refusal is a CLOUD_NOT_STARTED code");
  // anything but a literal true is a no
  const p2b = bridge("cloud.generate", GEN);
  const q2b = await next(3);
  await d("cloud.confirmAnswer", { id: q2b.id, yes: "yes" });
  ok(/^not_confirmed/.test((await p2b).error || "") && S.posts === 1, "yes: \"yes\" (not true) is a no");

  // ---------------------------------------------------------------- no answer
  const t3 = Date.now();
  const r3 = await bridge("cloud.generate", GEN);
  const q3 = asked[3];
  ok(/^not_confirmed: Создатель не ответил за 1 с/.test(r3.error || "") && Date.now() - t3 >= TIMEOUT - 20 && S.posts === 1, `no answer in time → refused, no job (${(r3.error || "").slice(0, 70)})`);
  ok(closed.some((c) => c.id === q3?.id && c.outcome === "timeout") && (await d("cloud.confirms", {})).waiting.length === 0, "the timed-out question is closed for the window");

  // ---------------------------------------------------------------- who is not asked
  const before = asked.length;
  const own = await d("cloud.generate", GEN, UI);
  ok(own.jobId && S.posts === 2 && asked.length === before, "the creator's own click (the Cloud panel) is not asked again");
  // Gargona's Brain: the creator's yes on its card (brain.ts) becomes a one-use ticket made in process.
  const confirm = cloudConfirmFor(e);
  confirm.approveOnce({ client: "Gargona Brain", model: "flux-schnell", credits: 6 });
  const brain = await bridge("cloud.generate", GEN, "Gargona Brain");
  ok(brain.result?.jobId && S.posts === 3 && asked.length === before, "Gargona's Brain after the creator's yes on its card (approveOnce): not asked twice");
  const nameOnly = bridge("cloud.generate", GEN, "Gargona Brain");
  const qb = await next(before + 1);
  await d("cloud.confirmAnswer", { id: qb.id, yes: false });
  ok(qb.client === "Gargona Brain" && /^not_confirmed/.test((await nameOnly).error || "") && S.posts === 3, "the ticket is used up: the name «Gargona Brain» alone grants nothing (asked, no job)");
  confirm.approveOnce({ client: "Gargona Brain", model: "flux-schnell", credits: 5, ttlMs: 2000 });
  confirm.approveOnce({ client: "Gargona Brain", model: "other-model", credits: 60, ttlMs: 2000 });
  confirm.approveOnce({ client: "Claude Code", model: "flux-schnell", credits: 60, ttlMs: 2000 });
  const notCovered = bridge("cloud.generate", GEN, "Gargona Brain");
  const qc = await next(before + 2);
  await d("cloud.confirmAnswer", { id: qc.id, yes: false });
  ok(qc.client === "Gargona Brain" && /^not_confirmed/.test((await notCovered).error || "") && S.posts === 3, "a ticket for a lower price, another model or another client does not cover the call");
  confirm.approveOnce({ client: "Gargona Brain", model: "flux-schnell", credits: 6, ttlMs: 30 });
  await sleep(80);
  const expired = bridge("cloud.generate", GEN, "Gargona Brain");
  const ql = await next(before + 3);
  await d("cloud.confirmAnswer", { id: ql.id, yes: false });
  ok(/^not_confirmed/.test((await expired).error || "") && S.posts === 3, "an expired ticket does not cover the call");
  await sleep(2000); // the leftover tickets above expire
  const spoofP = bridge("cloud.generate", GEN, "Gargona Cloud");
  const spoofQ = await next(before + 4);
  await d("cloud.confirmAnswer", { id: spoofQ.id, yes: false });
  ok(spoofQ.client === "Gargona Cloud" && /^not_confirmed/.test((await spoofP).error || "") && S.posts === 3, "a bridge client calling itself Gargona Cloud is asked like any other (a name grants nothing)");
  const nameless = bridge("cloud.generate", GEN, "");
  const qn = await next(before + 5);
  await d("cloud.confirmAnswer", { id: qn.id, yes: false });
  ok(qn.client === "External" && /^not_confirmed/.test((await nameless).error || ""), "a client without a name is asked too");

  // ---------------------------------------------------------------- the cloud brain's own context
  const n0 = asked.length;
  const trusted = await d("cloud.generate", GEN, trustedContext(6));
  ok(trusted.jobId && S.posts === 4 && asked.length === n0, "the cloud brain's in-process call (its allowance already counted) is not asked");
  const dearer = await d("cloud.generate", GEN, trustedContext(5)).catch((err) => err);
  ok(dearer instanceof Error && /^price_changed: Цена flux-schnell выросла до 6 кр\./.test(dearer.message) && notStarted(dearer.message) === "price_changed" && S.posts === 4, "...but a price above what it counted is refused, no job (price_changed)");
  const forged = d("cloud.generate", GEN, { source: "claude", client: "Gargona Cloud" }).catch((err) => err);
  const qf = await next(n0 + 1);
  await d("cloud.confirmAnswer", { id: qf.id, yes: false });
  ok(qf.client === "Gargona Cloud" && /^not_confirmed/.test((await forged).message) && S.posts === 4, "a look-alike context (not the object trustedContext made) is asked");

  // ---------------------------------------------------------------- the price grew while the creator decided
  const p5 = bridge("cloud.generate", GEN);
  const q5 = await next(n0 + 2);
  MODELS[0].credits = 9;
  await d("cloud.confirmAnswer", { id: q5.id, yes: true });
  const r5 = await p5;
  MODELS[0].credits = 6;
  ok(/^price_changed: Цена flux-schnell выросла до 9 кр\. — больше, чем согласовано \(6 кр\.\)/.test(r5.error || "") && S.posts === 4, `a yes for 6 cr. does not pay 9 cr. (${(r5.error || "").slice(0, 60)})`);

  // ---------------------------------------------------------------- too many at once
  const n1 = asked.length;
  const many = Array.from({ length: MAX_WAITING }, () => bridge("cloud.generate", GEN));
  await next(n1 + MAX_WAITING);
  const tBusy = Date.now();
  const extra = await bridge("cloud.generate", GEN);
  ok(/^not_confirmed: Ответа создателя уже ждут/.test(extra.error || "") && Date.now() - tBusy < TIMEOUT && asked.length === n1 + MAX_WAITING, `question ${MAX_WAITING + 1} while ${MAX_WAITING} wait: refused at once`);
  const all = await Promise.all(many);
  ok(all.every((r) => /^not_confirmed/.test(r.error || "")) && S.posts === 4, "the waiting ones time out: still no job");

  ok(S.posts === 4 && S.jobs === 4, `no money moved without a yes: ${S.posts} jobs, each one allowed`);
} catch (err) {
  console.error(err);
  fails++;
} finally {
  ctl?.stop();
  gateway.close();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a file still open */
  }
}
console.log(fails ? `\ncloud confirm: ${fails} failed` : "\ncloud confirm: all ok");
process.exit(fails ? 1 : 0);
