// The owner's local generator (src/main/cloud-local.ts): the desktop starts the owner gateway as a child
// (GARGONA_LOCAL_GEN=1, never in a packaged stable build), parses its ready line, health-checks it,
// prefers it while it runs, masks FAL_KEY and the token in everything it logs, and stops it by closing
// its stdin. A fake child script stands in for the gateway; stream 6's real entry
// (gateway/src/owner-local.ts) runs too, with GATEWAY_OWNER_MOCK=1 (mock providers: no network, no key
// used). Private homes under the temp folder only; a canary key, never a real one.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const local = require(path.join(root, "dist/main/main/cloud-local.js"));
const { resetProductCache } = require(path.join(root, "dist/main/main/product.js"));
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud } = require(path.join(root, "dist/main/main/cloud.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-local-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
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
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(100);
  }
  return !!(await fn());
};
const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
/** Every file under `dir` that contains `needle` (bytes, so binary database files count too). */
const filesWith = (dir, needle) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && fs.readFileSync(p).includes(Buffer.from(needle))) out.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
};

// A clean environment: the machine's own FAL_KEY or GATEWAY_* settings never reach these children.
const baseEnv = {};
for (const k of Object.keys(process.env)) if (/^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata|comspec|pathext)$/i.test(k)) baseEnv[k] = process.env[k];
const CANARY = "canary-id-7f3a9c:canary-secret-0d41e8b2c6a5";
const CANARY_SECRET = CANARY.split(":")[1];
const envOf = (extra = {}) => ({ ...baseEnv, GARGONA_LOCAL_GEN: "1", GARGONA_NODE: process.execPath, FAL_KEY: CANARY, ...extra });

// ---- the fake gateway: leaks the key and the token on purpose (the parent must mask them) ----
const fakeDir = path.join(tmp, "fake-gateway", "src");
fs.mkdirSync(fakeDir, { recursive: true });
const fakeEntry = path.join(fakeDir, "owner-local.mjs");
fs.writeFileSync(
  fakeEntry,
  `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const token = process.env.GATEWAY_OWNER_TOKEN || "";
const data = process.env.GATEWAY_OWNER_DATA || "";
const fal = process.env.FAL_KEY || "";
const marks = process.env.FAKE_MARKS;
if (marks) fs.writeFileSync(path.join(marks, "pid"), String(process.pid));
const mode = process.env.FAKE_MODE || "ok";
if (mode === "crash" || (mode === "flag" && fs.existsSync(path.join(marks, "crash")))) { process.stderr.write("boom " + fal + "\\n"); process.exit(3); }
if (mode === "locked" || mode === "exit2") {
  const tries = path.join(marks, "tries");
  const n = (fs.existsSync(tries) ? Number(fs.readFileSync(tries, "utf8")) : 0) + 1;
  fs.writeFileSync(tries, String(n));
  if (mode === "exit2") { process.stderr.write("[owner-local] GATEWAY_OWNER_DATA is not a folder\\n"); process.exit(2); }
  if (n <= 2) { process.stderr.write("[owner-local] another owner gateway (pid 4242) uses this folder (lock): one gateway per GATEWAY_OWNER_DATA\\n"); process.exit(2); }
}
if (token.length < 32 || process.env.GATEWAY_PORT !== "0" || process.env.GATEWAY_HOST !== "127.0.0.1" || !path.isAbsolute(data)) { process.stderr.write("bad settings\\n"); process.exit(2); }
fs.writeFileSync(path.join(data, "state.json"), JSON.stringify({ started: true, fal: fal ? "present" : "absent" }));
process.stderr.write("leak fal=" + fal + " token=" + token + "\\n");
process.stderr.write("secret part " + fal.split(":")[1] + " and Authorization: Bearer " + token + "\\n");
process.stderr.write("split " + fal.slice(0, 9));
setTimeout(() => process.stderr.write(fal.slice(9) + " end\\n"), 30);
process.stdout.write("noise FAL_KEY=" + fal + "\\n");
const word = Buffer.from("привет мир\\n");
process.stdout.write(word.subarray(0, 3));
setTimeout(() => process.stdout.write(word.subarray(3)), 10);
const server = http.createServer((req, res) => {
  if (req.url === "/health") return res.end(JSON.stringify({ ok: true }));
  if (req.headers.authorization === "Bearer " + token) return res.end(JSON.stringify({ owner: true }));
  res.statusCode = 401;
  res.end("{}");
});
const stop = () => {
  if (marks) fs.writeFileSync(path.join(marks, "stdin-closed"), "1");
  server.close();
  process.exit(0);
};
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.on("error", stop);
process.stdin.resume();
if (mode !== "silent") {
  server.listen(0, "127.0.0.1", () => {
    setTimeout(() => process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"), 60);
  });
}
`,
);

const logs = [];
const log = (m) => logs.push(m);
const marksDir = (name) => {
  const d = path.join(tmp, "marks-" + name);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// ---- pure parts ----
ok(local.nodeVersionOk("22.18.0") && local.nodeVersionOk("v24.1.0") && local.nodeVersionOk("23.0.0"), "Node 22.18+ is accepted");
ok(!local.nodeVersionOk("22.17.9") && !local.nodeVersionOk("20.11.1") && !local.nodeVersionOk("garbage"), "older Node and garbage are refused");
ok(local.readyPort('{"gargonaGateway":"ready","port":41234}') === 41234, "the ready line gives the port");
ok(local.readyPort('{"gargonaGateway":"ready","port":0}') === null && local.readyPort('{"gargonaGateway":"nope","port":5}') === null && local.readyPort("ready 5") === null, "anything else is not a ready line");
{
  const m = local.secretMasker([CANARY, "t".repeat(43)]);
  const s = m.mask(`a ${CANARY} b ${CANARY_SECRET} c ${"t".repeat(43)} d Bearer abcdefgh FAL_KEY=zzzzzzzzzz`);
  ok(!s.includes(CANARY_SECRET) && !s.includes("t".repeat(43)) && !s.includes("abcdefgh") && !s.includes("zzzzzzzzzz"), `the masker cuts the key, its secret part, the token, bearer values and FAL_KEY=… (${s})`);
}
ok(local.localGatewayEndpoint() === null, "no endpoint before a start");
ok(local.localGatewayState().state === "idle" && typeof local.localGatewayState().since === "number", "the state before any start is idle");
ok(local.retryLocalGateway() === false, "nothing to retry before any start");

// ---- refusals: opt-in, never in a packaged stable build ----
{
  const fakeApp = (channel) => {
    const r = path.join(tmp, `pkg-${channel}`, "resources", "app.asar");
    fs.mkdirSync(r, { recursive: true });
    fs.writeFileSync(path.join(r, "product.json"), JSON.stringify({ channel, licenseRequired: true }));
    return r;
  };
  resetProductCache();
  const stableRoot = fakeApp("stable");
  const qaRoot = fakeApp("qa");
  ok(/packaged stable/.test(local.localGenRefusal(envOf(), stableRoot) || ""), "a packaged stable build refuses the local generator");
  ok(local.localGenRefusal(envOf(), qaRoot) === null, "the QA flavour may run it");
  ok(local.localGenRefusal(envOf(), root) === null, "a developer checkout may run it");
  ok(/opt-in/.test(local.localGenRefusal({ ...envOf(), GARGONA_LOCAL_GEN: "" }, root) || ""), "without GARGONA_LOCAL_GEN=1 it is refused");
  const home = path.join(tmp, "home-stable");
  const marks = marksDir("stable");
  const e = await rejects(local.startLocalGateway({ home, log, root: stableRoot, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) }));
  ok(e && /packaged stable/.test(e.message), `start is refused in a packaged stable build (${e?.message})`);
  ok(!fs.existsSync(path.join(marks, "pid")) && !fs.existsSync(path.join(home, "local-gateway")), "…and nothing was spawned or created");
  const e2 = await rejects(local.startLocalGateway({ home, log, root, entry: fakeEntry, env: { ...envOf(), GARGONA_LOCAL_GEN: "0" } }));
  ok(e2 && /opt-in/.test(e2.message), "start is refused without the opt-in");
  ok(local.localGatewayState().state === "idle", "a refused start leaves the state idle (Gargona's gateway serves, as before)");
}

// ---- finding Node ----
{
  const viaPath = await local.findNode({ ...baseEnv, PATH: path.dirname(process.execPath) });
  ok(viaPath.path.toLowerCase() === process.execPath.toLowerCase() && local.nodeVersionOk(viaPath.version), `node is found on PATH (${viaPath.version})`);
  const viaEnv = await local.findNode({ ...baseEnv, GARGONA_NODE: process.execPath });
  ok(viaEnv.path === process.execPath, "GARGONA_NODE wins");
  const bad = await rejects(local.findNode({ ...baseEnv, GARGONA_NODE: fakeEntry }));
  ok(bad && /GARGONA_NODE/.test(bad.message), "a GARGONA_NODE that is not Node is an error, not a silent fallback");
  const none = await rejects(local.findNode({ PATH: path.join(tmp, "no-such-dir") }));
  ok(none && /not found/.test(none.message), "no Node on PATH is reported");
}

// ---- the fake gateway: ready line, health, masking, prefer-local, stop by stdin ----
{
  logs.length = 0;
  const home = path.join(tmp, "home-fake");
  const marks = marksDir("fake");
  const remote = { url: "https://gateway.example", token: "remote-token", local: false };
  ok((await local.preferLocal(async () => remote)) === remote, "before the start the resolver gives the remote gateway");
  const p1 = local.startLocalGateway({ home, log, root, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) });
  const p2 = local.startLocalGateway({ home, log, root, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) });
  const during = await rejects(local.preferLocal(async () => remote));
  ok(during && /^cloud_starting: .*still starting.*not used instead/.test(during.message), `while it starts the resolver refuses with cloud_starting instead of using the remote gateway (${during?.message})`);
  ok(local.localGatewayState().state === "starting", "the state says starting");
  const ep = await p1;
  ok(local.localGatewayState().state === "ready", "the state says ready once it answered");
  ok((await p2) === ep, "a second start while it starts gets the same endpoint");
  ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(ep.url) && ep.local === true && ep.token.length >= 32, `the endpoint is the loopback origin from the ready line, local, with a ≥ 32-char token (${ep.url})`);
  ok(local.localGatewayEndpoint() === ep, "localGatewayEndpoint() is that endpoint while it runs");
  ok((await local.preferLocal(async () => remote)) === ep, "the resolver prefers the local gateway while it runs");
  const authed = await get(`${ep.url}/v1/balance`, { authorization: `Bearer ${ep.token}` });
  ok(authed.status === 200, "the child got the token the endpoint carries");
  ok((await local.startLocalGateway({ home, log, root, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) })) === ep, "a start while it runs returns the running endpoint");
  ok(fs.existsSync(path.join(home, "local-gateway", "state.json")), "the gateway's data lives in the private folder under the home");
  await sleep(150); // the split line's second half
  const all = logs.join("\n");
  ok(!all.includes(CANARY) && !all.includes(CANARY_SECRET) && !all.includes(CANARY.slice(0, 18)), "the canary FAL_KEY (whole, its secret part, a line split across writes) never reaches the log");
  ok(!all.includes(ep.token), "the token never reaches the log");
  ok(/fal key present/.test(all) && /\[masked\]/.test(all) && /split \[masked\] end/.test(all), "the log says the key is present and shows the masked lines");
  ok(!logs.some((l) => l.includes("gargonaGateway")), "the ready line is consumed, not logged");
  ok(logs.some((l) => l.includes("привет мир")) && !all.includes("\ufffd"), "a letter split across two writes is decoded whole (UTF-8 across chunks)");
  const exit = await local.stopLocalGateway();
  ok(exit && exit.code === 0 && !exit.killed, `closing stdin stops the child by itself (${JSON.stringify(exit)})`);
  ok(fs.existsSync(path.join(marks, "stdin-closed")), "the child saw its stdin close");
  ok(local.localGatewayEndpoint() === null && (await local.preferLocal(async () => remote)) === remote, "after the stop the resolver falls back to the remote gateway");
  ok(local.localGatewayState().state === "stopped" && local.retryLocalGateway() === false, "the state says stopped, and a stopped gateway is not restarted by a retry");
  ok(filesWith(home, CANARY_SECRET).length === 0 && filesWith(home, ep.token).length === 0, "no file under the private home holds the key or the token");
  ok((await local.stopLocalGateway()) === null, "a second stop is a no-op");
}

// ---- failures: exits before ready, never ready, ignores stdin ----
{
  logs.length = 0;
  const home = path.join(tmp, "home-fail");
  const crash = await rejects(local.startLocalGateway({ home, log, root, entry: fakeEntry, env: envOf({ FAKE_MODE: "crash" }) }));
  ok(crash && /exit code 3/.test(crash.message), `a child that exits before ready is reported (${crash?.message})`);
  ok(!logs.join("\n").includes(CANARY_SECRET), "its last words are masked too");
  const failedRes = await rejects(local.preferLocal(async () => ({ url: "https://gateway.example", token: "t", local: false })));
  ok(failedRes && /^cloud_unavailable: the local gateway did not start/.test(failedRes.message) && /reason=crashed$/.test(failedRes.message), `after a failed start the resolver says why (reason key crashed) and does not switch to the remote gateway (${failedRes?.message.slice(0, 90)} … ${failedRes?.message.slice(-16)})`);
  const crashed = local.localGatewayState();
  ok(crashed.state === "failed" && crashed.reason === "crashed" && /exit code 3/.test(crashed.detail || "") && !(crashed.detail || "").includes(CANARY_SECRET), `the state: failed, reason crashed, a masked detail (${JSON.stringify(crashed).slice(0, 160)})`);
  const marks = marksDir("silent");
  const silent = await rejects(local.startLocalGateway({ home, log, root, entry: fakeEntry, readyTimeoutMs: 1500, env: envOf({ FAKE_MODE: "silent", FAKE_MARKS: marks }) }));
  ok(silent && /did not report ready/.test(silent.message), "no ready line in time is a failure");
  ok(local.localGatewayState().reason === "timeout", "…with the reason key timeout");
  const noNode = await rejects(local.startLocalGateway({ home, log, root, entry: fakeEntry, env: envOf({ GARGONA_NODE: path.join(tmp, "no-node.exe") }) }));
  ok(noNode && local.localGatewayState().state === "failed" && local.localGatewayState().reason === "no_node", `no Node: failed with the reason key no_node (${local.localGatewayState().reason})`);
  const pid = Number(fs.readFileSync(path.join(marks, "pid"), "utf8"));
  ok(await until(() => !alive(pid), 5000), "…and that child is stopped");
  ok(local.localGatewayEndpoint() === null, "no endpoint after a failed start");
}
{
  // Exit 2 «another owner gateway (pid N) uses this folder» (another app process's gateway still in its exit
  // grace): the start tries again and gets its own gateway; any other exit 2 (a settings error) is not retried.
  logs.length = 0;
  const marks = marksDir("locked");
  const ep = await local.startLocalGateway({ home: path.join(tmp, "home-locked"), log, root, entry: fakeEntry, lockRetryMs: 100, env: envOf({ FAKE_MODE: "locked", FAKE_MARKS: marks }) });
  const tries = fs.readFileSync(path.join(marks, "tries"), "utf8");
  ok(ep && ep.local === true && tries === "3", `a folder another gateway still holds: two refusals, then the third try runs (${tries} tries)`);
  await local.stopLocalGateway();
  const marks2 = marksDir("exit2");
  const bad = await rejects(local.startLocalGateway({ home: path.join(tmp, "home-exit2"), log, root, entry: fakeEntry, lockRetryMs: 100, env: envOf({ FAKE_MODE: "exit2", FAKE_MARKS: marks2 }) }));
  ok(bad && /exit code 2/.test(bad.message) && fs.readFileSync(path.join(marks2, "tries"), "utf8") === "1", `another exit 2 (settings) fails at once, one try (${bad?.message})`);
}
{
  // A child that ignores stdin is killed after the grace period.
  const marks = marksDir("deaf");
  const deafEntry = path.join(fakeDir, "owner-local-deaf.mjs");
  fs.writeFileSync(
    deafEntry,
    `import http from "node:http";
const server = http.createServer((req, res) => res.end("{}"));
server.listen(0, "127.0.0.1", () => process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"));
setInterval(() => {}, 1000);
`,
  );
  await local.startLocalGateway({ home: path.join(tmp, "home-deaf"), log, root, entry: deafEntry, stopGraceMs: 800, env: envOf({ FAKE_MARKS: marks }) });
  const exit = await local.stopLocalGateway();
  ok(exit && exit.killed === true, "a child that does not exit after stdin closes is killed");
}

{
  // The child exits on its own: the resolver reports it instead of switching to the remote gateway.
  const marks = marksDir("exits");
  const remote = { url: "https://gateway.example", token: "remote-token", local: false };
  await local.startLocalGateway({ home: path.join(tmp, "home-exits"), log, root, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) });
  const pid = Number(fs.readFileSync(path.join(marks, "pid"), "utf8"));
  process.kill(pid);
  ok(await until(() => local.localGatewayEndpoint() === null, 5000), "a child that exits has no endpoint");
  const gone = await rejects(local.preferLocal(async () => remote));
  ok(gone && /^cloud_unavailable: the local gateway (exited|is not running)/.test(gone.message) && /reason=exited$/.test(gone.message), `…and the resolver says it exited (reason key exited), never the remote gateway (${gone?.message.slice(0, 80)})`);
  ok(local.localGatewayState().state === "failed" && local.localGatewayState().reason === "exited", "the state: failed, reason exited");
  await local.stopLocalGateway();
  ok((await local.preferLocal(async () => remote)) === remote, "after the app's stop the resolver gives the remote gateway again");
}

{
  // «Ещё раз»: a failed start is started again with the app's own options; cloud.status (cloud.ts) reports
  // starting → ready → stopped, and the paid gateway is never asked while the local one starts or failed (№405).
  const marks = marksDir("retry");
  fs.writeFileSync(path.join(marks, "crash"), "1");
  let paidCalls = 0;
  const remote = async () => {
    paidCalls++;
    return { url: "https://gateway.example", token: "remote-token", local: false };
  };
  const e = new Engine({ cacheDir: path.join(tmp, "cache-status") });
  await e.dispatch("project.new", { name: "Status", width: 640, height: 360, fps: 30 }, { source: "ui" });
  registerCloud(e, { endpoint: () => local.preferLocal(remote), refreshToken: async () => {}, lang: "ru" });
  const status = () => e.dispatch("cloud.status", {}, { source: "ui" });
  const first = local.startLocalGateway({ home: path.join(tmp, "home-retry"), log, root, entry: fakeEntry, env: envOf({ FAKE_MODE: "flag", FAKE_MARKS: marks }) });
  const s1 = await status();
  ok(s1.state === "starting" && s1.local === true, `cloud.status while it starts: starting (${JSON.stringify(s1)})`);
  const models1 = await rejects(e.dispatch("cloud.models", {}, { source: "ui" }));
  ok(models1 && /^cloud_starting: /.test(models1.message), `cloud.models while it starts: cloud_starting (${models1?.message.slice(0, 60)})`);
  ok(!!(await rejects(first)), "the flagged start crashes");
  const s2 = await status();
  ok(s2.state === "failed" && s2.reason === "crashed", `cloud.status after the crash: failed, reason crashed (${JSON.stringify(s2).slice(0, 120)})`);
  const gen = await rejects(e.dispatch("cloud.generate", { kind: "image", model: "flux", prompt: "кот" }, { source: "ui" }));
  ok(gen && /^cloud_unavailable: /.test(gen.message), `cloud.generate after the crash: cloud_unavailable before any request (${gen?.message.slice(0, 60)})`);
  fs.rmSync(path.join(marks, "crash"));
  const s3 = await e.dispatch("cloud.status", { retry: true }, { source: "ui" });
  ok(s3.state === "starting", `cloud.status {retry: true} starts it again (${JSON.stringify(s3).slice(0, 120)})`);
  ok(await until(() => local.localGatewayState().state === "ready", 10000), "…and it gets ready");
  const s4 = await status();
  ok(s4.state === "ready" && !s4.reason, `cloud.status: ready (${JSON.stringify(s4)})`);
  ok(paidCalls === 0, `the paid gateway was never asked while the local one started, failed or restarted (${paidCalls} calls)`);
  await local.stopLocalGateway();
  const s5 = await status();
  ok(s5.state === "stopped", `cloud.status after the app's stop: stopped (${JSON.stringify(s5)})`);
}

{
  // A start while the previous child is still stopping waits for its exit: one gateway per data folder.
  const marks = marksDir("restart");
  const slowEntry = path.join(fakeDir, "owner-local-slow.mjs");
  fs.writeFileSync(
    slowEntry,
    `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
fs.writeFileSync(path.join(process.env.FAKE_MARKS, "start-" + process.pid), String(Date.now()));
const server = http.createServer((req, res) => res.end("{}"));
server.listen(0, "127.0.0.1", () => process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"));
setInterval(() => {}, 1000);
`,
  );
  const home = path.join(tmp, "home-restart");
  const opts = { home, log, root, entry: slowEntry, stopGraceMs: 1000, env: envOf({ FAKE_MARKS: marks }) };
  await local.startLocalGateway(opts);
  const stopping = local.stopLocalGateway().then((x) => ({ ...x, at: Date.now() }));
  const second = local.startLocalGateway(opts);
  const [stopped, ep2] = await Promise.all([stopping, second]);
  const starts = fs
    .readdirSync(marks)
    .filter((f) => f.startsWith("start-"))
    .map((f) => Number(fs.readFileSync(path.join(marks, f), "utf8")))
    .sort((a, b) => a - b);
  ok(stopped.killed === true && starts.length === 2 && starts[1] >= stopped.at - 5 && /^http:\/\/127\.0\.0\.1:\d+$/.test(ep2.url), `the second child starts only after the first one exited (exit ${stopped.at}, second start ${starts[1]})`);
  await local.stopLocalGateway();
}

{
  // A stop while the start still looks for Node: nothing is spawned afterwards.
  const marks = marksDir("early");
  const p = local.startLocalGateway({ home: path.join(tmp, "home-early"), log, root, entry: fakeEntry, env: envOf({ FAKE_MARKS: marks }) });
  ok((await local.stopLocalGateway()) === null, "a stop before the child exists has nothing to wait for");
  const e = await rejects(p);
  ok(e && /stopped while it started/.test(e.message), `…and the start gives up (${e?.message})`);
  await sleep(300);
  ok(!fs.existsSync(path.join(marks, "pid")) && local.localGatewayEndpoint() === null, "…without spawning the gateway");
}

// ---- the parent dies: the pipe closes and the child stops by itself ----
{
  const marks = marksDir("orphan");
  const parent = path.join(tmp, "parent.cjs");
  fs.writeFileSync(
    parent,
    `const local = require(${JSON.stringify(path.join(root, "dist/main/main/cloud-local.js"))});
local.startLocalGateway({ home: ${JSON.stringify(path.join(tmp, "home-orphan"))}, log: () => {}, root: ${JSON.stringify(root)}, entry: ${JSON.stringify(fakeEntry)}, env: JSON.parse(process.env.CHILD_ENV) })
  .then((ep) => process.stdout.write("started " + ep.url + "\\n"), (e) => { process.stdout.write("failed " + e.message + "\\n"); process.exit(1); });
setInterval(() => {}, 1000);
`,
  );
  const p = spawn(process.execPath, [parent], { env: { ...baseEnv, CHILD_ENV: JSON.stringify(envOf({ FAKE_MARKS: marks })) }, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const started = await new Promise((resolve) => {
    let out = "";
    p.stdout.on("data", (c) => {
      out += c;
      if (/\n/.test(out)) resolve(out.trim());
    });
    setTimeout(() => resolve(out || "timeout"), 20000);
  });
  ok(started.startsWith("started http://127.0.0.1:"), `a parent process started the gateway (${started})`);
  const pid = Number(fs.readFileSync(path.join(marks, "pid"), "utf8"));
  ok(alive(pid), "the child runs");
  p.kill("SIGKILL");
  ok(await until(() => !alive(pid), 10000), "when the parent dies, its stdin closes and the child exits");
  ok(fs.existsSync(path.join(marks, "stdin-closed")), "…through its own stdin handler (not killed)");
}

// ---- stream 6's real entry with mock providers ----
const realEntry = path.join(root, "gateway", "src", "owner-local.ts");
if (fs.existsSync(realEntry) && fs.existsSync(path.join(root, "gateway", "node_modules"))) {
  logs.length = 0;
  const home = path.join(tmp, "home-real");
  let ep = null;
  try {
    // the gateway's test hooks in the owner's shell never reach it (it would refuse to start on a fal URL of its own)
    ep = await local.startLocalGateway({ home, log, root, env: envOf({ GATEWAY_OWNER_MOCK: "1", GATEWAY_OWNER_FAL_URL: "http://127.0.0.1:9", GATEWAY_OWNER_FAL_API_URL: "http://127.0.0.1:9" }) });
  } catch (e) {
    ok(false, `the real owner gateway started (${e.message}; log: ${logs.slice(-5).join(" | ")})`);
  }
  if (ep) {
    ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(ep.url), `the real owner gateway reported ready (${ep.url}), the fal test hooks of the shell dropped`);
    ok((await get(`${ep.url}/health`)).status === 200, "its health check answers");
    const models = await get(`${ep.url}/v1/models`, { authorization: `Bearer ${ep.token}` });
    ok(models.status === 200 && /"models"|"id"/.test(models.body), "the owner token works on /v1/models");
    ok((await get(`${ep.url}/v1/models`, { authorization: "Bearer wrong-token-wrong-token-wrong-token" })).status === 401, "another token is refused");
    const exit = await local.stopLocalGateway();
    ok(exit && !exit.killed, `the real gateway exits when its stdin closes (${JSON.stringify(exit)})`);
    const all = logs.join("\n");
    ok(!all.includes(CANARY_SECRET) && !all.includes(ep.token), "the canary key and the token never reach the log");
    const leaks = [...filesWith(home, CANARY_SECRET), ...filesWith(home, CANARY.split(":")[0]), ...filesWith(home, ep.token)];
    ok(leaks.length === 0, `no file under the private home holds the key or the token (${leaks.join(", ") || "none"})`);
    ok(fs.existsSync(path.join(home, "local-gateway", "pglite")), "its database is in the private folder");
  }
} else console.log("• skip: stream 6's gateway entry or gateway/node_modules is missing");

fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
console.log(fails ? `\n${fails} FAILED` : "\ncloud-local: all ok");
process.exit(fails ? 1 : 0);
