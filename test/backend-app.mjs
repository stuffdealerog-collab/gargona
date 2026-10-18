// Main-process regressions in a private Gargona instance (Electron, temp GARGONA_HOME, fake user profile):
//  - CB-1  a malformed Claude Desktop config: the window still opens, heads_list and the Brain answer
//  - CB-19 the private instance leaves the (fake) Claude Desktop config alone
//  - CB-5  a slow motion composition does not block edits (previews render outside the edit queue)
//  - CB-21 the renderer receives client snapshots while a call runs
// The user's real profile, editor and ~/.gargona are never touched.   node test/backend-app.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-app-"));
const home = path.join(tmp, "home");
const prof = path.join(tmp, "profile");
const classicDir = path.join(prof, "AppData", "Roaming", "Claude");
const msixDir = path.join(prof, "AppData", "Local", "Packages", "Claude_test123", "LocalCache", "Roaming", "Claude");
fs.mkdirSync(classicDir, { recursive: true });
fs.mkdirSync(msixDir, { recursive: true });
fs.mkdirSync(home, { recursive: true });
const badCfg = '{ "mcpServers": { "x": ';
const goodCfg = JSON.stringify({ mcpServers: { blender: { command: "uvx", args: ["blender-mcp"] } } }, null, 2);
fs.writeFileSync(path.join(classicDir, "claude_desktop_config.json"), badCfg);
fs.writeFileSync(path.join(msixDir, "claude_desktop_config.json"), goodCfg);
// As on the owner's machine: "keep Gargona registered" is on in the profile's ~/.gargona.
fs.mkdirSync(path.join(prof, ".gargona"), { recursive: true });
fs.writeFileSync(path.join(prof, ".gargona", "claude-desktop.json"), JSON.stringify({ wanted: true }));

const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en", USERPROFILE: prof, HOME: prof, APPDATA: path.join(prof, "AppData", "Roaming"), LOCALAPPDATA: path.join(prof, "AppData", "Local") });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
app.stderr.on("data", (d) => (stderr += d));
const kill = () => spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { windowsHide: true });
process.on("exit", kill);

let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Backend app test", clientId: "backend-app" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = (code) => rpc("editor.eval", { code });

try {
  ok(!!bridge, "app started with a malformed Claude Desktop config");
  let windowOk = false;
  for (let i = 0; i < 60 && !windowOk; i++) {
    try {
      windowOk = await evalJs("typeof window.gargona === 'object' && document.readyState === 'complete' && document.body.children.length > 0");
    } catch {}
    if (!windowOk) await sleep(500);
  }
  ok(windowOk, "CB-1: the editor window is open (no headless zombie)");
  const heads = await rpc("heads.list");
  ok(typeof heads === "string" && /Blender/.test(heads), "CB-1: heads_list answers and still lists the valid config's servers");
  const bstatus = await evalJs("window.gargona.brain.status()");
  ok(bstatus && typeof bstatus.running === "boolean", "CB-1: brain.status answers");
  const bsend = await evalJs("window.gargona.brain.send('   ')");
  ok(bsend && bsend.ok === false && typeof bsend.message === "string", `CB-1: brain.send answers instead of throwing (${bsend?.message})`);
  ok(!/UnhandledPromiseRejection|Unexpected end of JSON/.test(stderr), "CB-1: no unhandled rejection in the main process");

  // CB-21: client snapshots reach the renderer while a call runs
  await evalJs("window.__clientsLog = []; window.gargona.on('clients', (c) => window.__clientsLog.push(c)); true");

  // CB-5: a composition that takes ~4 s to preview does not block edits
  await rpc("project.new", { name: "Backend app", width: 640, height: 360, fps: 30 });
  // Every frame takes ~0.9 s to draw (an async onFrame): the 4 preview frames take ~4 s.
  const html = "<div id=t style='color:white;font:64px sans-serif'>slow</div><script>gargona.onFrame(() => new Promise((r) => setTimeout(r, 900)));</script>";
  const t0 = Date.now();
  const creating = rpc("motion.create", { html, name: "Slow", duration: 2, start: 0 });
  await sleep(600);
  const during = await evalJs("(window.__clientsLog[window.__clientsLog.length - 1] || []).find((c) => c.id === 'backend-app') || null");
  ok(during && during.busy >= 1 && during.lastMethod === "motion.create", `CB-21: the renderer sees the running call (busy ${during?.busy}, ${during?.lastMethod})`);
  const t1 = Date.now();
  await rpc("timeline.addTrack", { kind: "video", name: "Edited meanwhile" });
  const editMs = Date.now() - t1;
  const created = await creating;
  const totalMs = Date.now() - t0;
  ok(editMs < 1500, `CB-5: an edit made while the composition renders is not blocked (${editMs} ms)`);
  ok(totalMs >= 3500 && created.preview && created.preview.frames.length >= 1, `CB-5: motion.create returns its preview frames (${created.preview?.frames.length} after ${totalMs} ms${created.preview?.error ? `, error: ${created.preview.error}` : ""})`);
  await sleep(800);
  const after = await evalJs("(window.__clientsLog[window.__clientsLog.length - 1] || []).find((c) => c.id === 'backend-app') || null");
  ok(after && after.busy === 0 && after.calls >= 4, `CB-21: the end of the call reaches the renderer (busy ${after?.busy}, calls ${after?.calls})`);

  // CB-19: the private instance never touched the profile's Claude Desktop configs
  ok(fs.readFileSync(path.join(msixDir, "claude_desktop_config.json"), "utf8") === goodCfg && fs.readFileSync(path.join(classicDir, "claude_desktop_config.json"), "utf8") === badCfg, "CB-19: Claude Desktop configs are unchanged");

  const shot = await rpc("editor.screenshot", { maxWidth: 1280 });
  const keep = path.join(tmp, "backend-app.png");
  fs.copyFileSync(shot.path, keep);
  ok(fs.statSync(keep).size > 10000, `window screenshot ${keep}`);
} catch (e) {
  console.error(e);
  fails++;
}
kill();
console.log(fails ? `\n${fails} APP CHECK(S) FAILED` : "\nALL BACKEND APP TESTS PASSED");
process.exit(fails ? 1 : 0);
