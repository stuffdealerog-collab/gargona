// Headless tests of the main-process plumbing (no Electron window):
//  - CB-1  a malformed Claude Desktop config never breaks the heads registry / Brain config / status
//  - CB-19 private instances (GARGONA_HOME) never rewrite Claude Desktop's config
//  - CB-21 the control server pushes client snapshots while calls run (Working…, call counters)
//  - CB-13 the MCP bridge sends progress notifications and detaches long calls into job_result
//  - CB-3  motion_create / motion_from_template report the chosen track and anything they overwrote
// Fake user profiles live in a temp folder (USERPROFILE is overridden in child processes), so the
// real Claude Desktop / Claude Code configs are never read or written.   node test/backend.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const dist = (p) => path.join(root, "dist/main", p);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-backend-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

/** A fake Windows user profile with Claude Desktop config files. */
function fakeProfile(name, { classic, msix }) {
  const prof = path.join(tmp, name);
  if (classic !== undefined) {
    fs.mkdirSync(path.join(prof, "AppData", "Roaming", "Claude"), { recursive: true });
    fs.writeFileSync(path.join(prof, "AppData", "Roaming", "Claude", "claude_desktop_config.json"), classic);
  }
  if (msix !== undefined) {
    const dir = path.join(prof, "AppData", "Local", "Packages", "Claude_test123", "LocalCache", "Roaming", "Claude");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "claude_desktop_config.json"), msix);
  }
  fs.mkdirSync(path.join(prof, "AppData", "Roaming"), { recursive: true });
  fs.mkdirSync(path.join(prof, "AppData", "Local"), { recursive: true });
  return prof;
}

/** Run CommonJS code in a child node with a fake profile; the child prints one JSON line. */
function inChild(code, prof, env = {}) {
  const r = spawnSync(process.execPath, ["-e", code], {
    encoding: "utf8",
    timeout: 90000,
    env: { ...process.env, USERPROFILE: prof, HOME: prof, APPDATA: path.join(prof, "AppData", "Roaming"), LOCALAPPDATA: path.join(prof, "AppData", "Local"), GARGONA_CLAUDE: path.join(prof, "no-claude.exe"), ...env },
  });
  const line = (r.stdout || "").trim().split(/\r?\n/).pop() || "";
  try {
    return JSON.parse(line);
  } catch {
    return { childError: `${r.stderr || ""}${r.stdout || ""}`.slice(-800) };
  }
}

try {
  // ---------------- CB-1 ----------------
  const badProf = fakeProfile("profile-bad", { classic: '{ "mcpServers": { "x": ', msix: JSON.stringify({ mcpServers: { blender: { command: "uvx", args: ["blender-mcp"] } } }) });
  const badHome = fs.mkdtempSync(path.join(tmp, "home-cb1-"));
  const r1 = inChild(
    `
    const inst = require(${JSON.stringify(dist("main/install.js"))});
    const { HeadsRegistry } = require(${JSON.stringify(dist("main/heads.js"))});
    const os = require("os"), path = require("path");
    const cfg = path.join(os.homedir(), "AppData", "Roaming", "Claude", "claude_desktop_config.json");
    const out = { home: os.homedir() };
    out.lenient = inst.readJsonConfig(cfg);
    try { inst.readJsonConfigStrict(cfg); out.strict = "no-throw"; } catch { out.strict = "threw"; }
    out.broken = inst.configIsBroken(cfg);
    const h = new HeadsRegistry();
    try { out.describe = h.describe(); } catch (e) { out.describeError = String(e && e.message || e); }
    try { out.access = h.brainAccess(); } catch (e) { out.accessError = String(e && e.message || e); }
    try { out.status = inst.installStatus(${JSON.stringify(root)}); } catch (e) { out.statusError = String(e && e.message || e); }
    console.log(JSON.stringify(out));
    `,
    badProf,
    { GARGONA_HOME: badHome },
  );
  ok(r1.home && r1.home.toLowerCase() === badProf.toLowerCase(), `CB-1: child runs with the fake profile (${r1.home || r1.childError})`);
  ok(r1.strict === "threw" && r1.broken === true && r1.lenient && Object.keys(r1.lenient).length === 0, "CB-1: a truncated config reads as {} for readers, strict readers (writers) still refuse it");
  ok(typeof r1.describe === "string" && !r1.describeError, `CB-1: heads_list works with a malformed config (${r1.describeError || "ok"})`);
  ok(/Blender/.test(r1.describe || ""), "CB-1: servers from the other, valid Claude Desktop config are still listed");
  ok(r1.access && typeof r1.access.servers === "object" && !r1.accessError, `CB-1: the Brain's MCP config can still be built (${r1.accessError || `servers: ${Object.keys(r1.access?.servers || {}).join(",") || "none"}`})`);
  ok(r1.status && Array.isArray(r1.status.locations) && !r1.statusError, "CB-1: install status works with a malformed config");

  // ---------------- CB-19 ----------------
  const cleanCfg = JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, 2);
  const keepProf = fakeProfile("profile-keep", { classic: cleanCfg });
  // The user's real setup: ~/.gargona/claude-desktop.json says "keep Gargona registered".
  fs.mkdirSync(path.join(keepProf, ".gargona"), { recursive: true });
  fs.writeFileSync(path.join(keepProf, ".gargona", "claude-desktop.json"), JSON.stringify({ wanted: true, appRoot: "C:/elsewhere" }));
  const keeper = (home, env = {}) =>
    inChild(
      `
      const inst = require(${JSON.stringify(dist("main/install.js"))});
      const fs = require("fs"), os = require("os"), path = require("path");
      const cfg = path.join(os.homedir(), "AppData", "Roaming", "Claude", "claude_desktop_config.json");
      const stop = inst.keepClaudeDesktopRegistration(${JSON.stringify(root)});
      setTimeout(() => { stop(); console.log(JSON.stringify({ cfg: fs.readFileSync(cfg, "utf8") })); }, 1500);
      `,
      keepProf,
      { GARGONA_HOME: home, ...env },
    );
  const privHome = fs.mkdtempSync(path.join(tmp, "home-private-"));
  const k1 = keeper(privHome);
  ok(k1.cfg === cleanCfg, `CB-19: a private instance (GARGONA_HOME) leaves Claude Desktop's config alone (${k1.childError ? k1.childError.slice(0, 120) : "unchanged"})`);
  // Positive control: the keeper does write when explicitly allowed and wanted in its own home.
  const ctlHome = fs.mkdtempSync(path.join(tmp, "home-control-"));
  fs.writeFileSync(path.join(ctlHome, "claude-desktop.json"), JSON.stringify({ wanted: true }));
  const k2 = keeper(ctlHome, { GARGONA_KEEP_REGISTRATION: "1" });
  ok(k2.cfg && /"gargona"/.test(k2.cfg) && /"other"/.test(k2.cfg), "CB-19: control: with GARGONA_KEEP_REGISTRATION=1 and a wanted flag in its own home the keeper does register (other servers kept)");
  fs.writeFileSync(path.join(keepProf, "AppData", "Roaming", "Claude", "claude_desktop_config.json"), cleanCfg);
  const k3 = keeper(fs.mkdtempSync(path.join(tmp, "home-nowant-")), { GARGONA_KEEP_REGISTRATION: "1" });
  ok(k3.cfg === cleanCfg, "CB-19: the wanted flag is read from the instance's own home, not from ~/.gargona");

  // ---------------- CB-21 ----------------
  const { Engine } = require(dist("engine/engine.js"));
  const { ControlServer } = require(dist("main/control-server.js"));
  const eng = new Engine({ cacheDir: path.join(tmp, "cache") });
  const ctl = new ControlServer(eng, path.join(tmp, "bridge-ctl.json"), { cmd: process.execPath, args: [], appRoot: root });
  const pushes = [];
  ctl.onClientsChanged = (c) => pushes.push(JSON.parse(JSON.stringify(c)));
  ctl.extra["test.sleep"] = async (q) => {
    await sleep(Number(q.ms) || 0);
    return { ok: true };
  };
  const port = await ctl.start(0);
  const call = (method, params = {}) =>
    fetch(`http://127.0.0.1:${port}/rpc`, { method: "POST", headers: { authorization: `Bearer ${ctl.token}`, "content-type": "application/json" }, body: JSON.stringify({ method, params, clientId: "desk-1", client: "Claude Desktop" }) }).then((r) => r.json());
  const me = () => (pushes[pushes.length - 1] || []).find((c) => c.id === "desk-1");
  await call("session.hello");
  ok(me() && me().calls === 0 && me().busy === 0, "CB-21: hello registers the client without counting a call");
  const slow = call("test.sleep", { ms: 1500 });
  await sleep(800);
  ok(me() && me().busy === 1 && me().calls === 1 && me().lastMethod === "test.sleep", `CB-21: a running call is pushed while it runs (busy ${me()?.busy}, calls ${me()?.calls})`);
  await slow;
  await sleep(700);
  ok(me() && me().busy === 0 && me().calls === 1, "CB-21: the end of the call is pushed (busy 0)");
  const before = pushes.length;
  await Promise.all(Array.from({ length: 25 }, () => call("project.summary")));
  await sleep(700);
  const burst = pushes.length - before;
  ok(me() && me().calls === 26 && me().busy === 0, `CB-21: counters stay exact under a burst (calls ${me()?.calls})`);
  ok(burst >= 1 && burst <= 8, `CB-21: snapshots are throttled (${burst} pushes for 25 calls)`);
  await call("session.bye");
  ok(!me(), "CB-21: bye removes the client");
  ctl.stop();
  eng.shutdown();

  // ---------------- CB-13 ----------------
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const seen = [];
  const fake = http.createServer((req, res) => {
    const reply = (obj) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(obj));
    };
    if (req.method === "GET" && req.url === "/health") return reply({ ok: true, pid: process.pid });
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      const msg = JSON.parse(body || "{}");
      seen.push(msg.method);
      if (msg.method === "project.summary") return reply({ result: 'Project "Fake"' });
      if (msg.method === "motion.create" || msg.method === "motion.fromTemplate") {
        const q = msg.params || {};
        const media = { id: "m1", name: "Title", width: 1280, height: 720, duration: 2, path: path.join(tmp, "title.html"), motion: { transparent: true, version: 1 } };
        const placed = typeof q.start === "number" ? { clip: { id: "c1", start: q.start }, track: q.trackId ? { id: q.trackId, name: "V2" } : { id: "trk-v3", name: "V3" } } : {};
        const over = q.trackId ? { displaced: [{ clipId: "x1", name: "Logo", action: "removed" }], warning: 'Overwrote 1 clip(s) on V2: "Logo" removed' } : {};
        return reply({ result: { media, ...placed, ...over } });
      }
      if (msg.method === "tools.ffmpeg") {
        await sleep(3500);
        return reply({ result: { code: 0, cwd: tmp, outputs: [], imported: [], log: "slow render done" } });
      }
      reply({ result: { ok: true } });
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const mcpHome = fs.mkdtempSync(path.join(tmp, "home-mcp-"));
  fs.writeFileSync(path.join(mcpHome, "bridge.json"), JSON.stringify({ port: fake.address().port, token: "t", pid: process.pid, startedAt: Date.now(), appRoot: root }));
  const transport = new StdioClientTransport({ command: process.execPath, args: [dist("mcp/server.js")], env: { ...process.env, GARGONA_HOME: mcpHome, GARGONA_CLIENT_NAME: "Claude Desktop", GARGONA_MCP_DETACH_SEC: "2", GARGONA_MCP_PROGRESS_SEC: "0.4" }, stderr: "pipe" });
  const client = new Client({ name: "backend-test", version: "0.0.1" });
  await client.connect(transport);
  const textOf = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const names = (await client.listTools()).tools.map((t) => t.name);
  ok(names.includes("job_result"), "CB-13: job_result tool is exposed");
  const t0 = Date.now();
  const st = await client.callTool({ name: "editor_status", arguments: {} });
  ok(/Project "Fake"/.test(textOf(st)) && Date.now() - t0 < 2000, "CB-13: fast calls answer directly");
  const progress = [];
  const t1 = Date.now();
  const slowR = await client.callTool({ name: "tools_ffmpeg", arguments: { args: ["-version"] } }, undefined, { onprogress: (p) => progress.push(p) });
  const detachedAfter = Date.now() - t1;
  const jobId = (textOf(slowR).match(/job-[0-9a-f]+/) || [])[0];
  ok(jobId && detachedAfter < 3200 && !slowR.isError, `CB-13: a long call detaches into a job after ~2 s (${detachedAfter} ms, ${jobId})`);
  ok(progress.length >= 2 && progress.every((p, i) => i === 0 || p.progress > progress[i - 1].progress), `CB-13: progress notifications while it runs (${progress.length}, last: ${progress[progress.length - 1]?.message})`);
  const pending = await client.callTool({ name: "job_result", arguments: { jobId, waitSec: 0 } });
  ok(/still running/.test(textOf(pending)), "CB-13: job_result says when the job is still running");
  const done = await client.callTool({ name: "job_result", arguments: { jobId, waitSec: 10 } });
  ok(/slow render done/.test(textOf(done)) && !done.isError, "CB-13: job_result returns the original result");
  ok(seen.filter((m) => m === "tools.ffmpeg").length === 1, "CB-13: the editor ran the work once");
  const unknown = await client.callTool({ name: "job_result", arguments: { jobId: "job-nope" } });
  ok(unknown.isError === true, "CB-13: unknown job ids are errors");

  // ---------------- CB-3: motion tools tell Claude where the graphic went and what it overwrote ----------------
  const mAuto = textOf(await client.callTool({ name: "motion_create", arguments: { html: "<div>t</div>", start: 3 } }));
  ok(/on track V3/.test(mAuto) && !/Overwrote/.test(mAuto), `CB-3: motion_create names the overlay track it chose (${mAuto.split("\n").slice(-1)[0]})`);
  const mOver = textOf(await client.callTool({ name: "motion_from_template", arguments: { template: "kinetic-title", start: 3, trackId: "trk-v2" } }));
  ok(/⚠ Overwrote 1 clip\(s\) on V2: "Logo" removed/.test(mOver) && /on track V2/.test(mOver), "CB-3: motion_from_template reports what it overwrote on an explicit track");
  ok((mOver.match(/Overwrote/g) || []).length === 1, "CB-3: the overwrite warning is not duplicated");
  const mNone = textOf(await client.callTool({ name: "motion_create", arguments: { html: "<div>t</div>" } }));
  ok(!/on track/.test(mNone) && /not on the timeline yet/.test(mNone), "CB-3: an unplaced composition reports no track");
  await client.close();
  fake.close();
} catch (e) {
  console.error(e);
  fails++;
}
console.log(fails ? `\n${fails} BACKEND CHECK(S) FAILED` : "\nALL BACKEND TESTS PASSED");
process.exit(fails ? 1 : 0);
