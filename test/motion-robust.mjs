// Motion head failure paths and cache hygiene, on a private Gargona instance (temp GARGONA_HOME):
//  - CB-6: a composition that fails to open never leaves an FFmpeg process (or a partial file) behind
//  - CB-7: the viewer's "rendering motion N%" badge goes away when a render fails mid-way
//  - CB-22: the render cache is pruned LRU to its budget at startup and after renders; crash leftovers go
//  - the head keeps working after failures
//   node test/motion-robust.mjs          (about 1.5 minutes: two compositions hang on purpose)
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
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

// Seed the cache before the app starts: three old renders (1.8 MB against a 1 MB budget) and a crash leftover.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-motion-robust-"));
const motionCache = path.join(home, "cache", "motion");
fs.mkdirSync(motionCache, { recursive: true });
const seed = (name, hoursAgo) => {
  const p = path.join(motionCache, name);
  fs.writeFileSync(p, Buffer.alloc(600 * 1024, 1));
  const t = new Date(Date.now() - hoursAgo * 3600e3);
  fs.utimesSync(p, t, t);
  return p;
};
const oldest = seed("aaaaaaaaaaaaaaaaaaa1.mov", 3);
const older = seed("aaaaaaaaaaaaaaaaaaa2.mov", 2);
const old = seed("aaaaaaaaaaaaaaaaaaa3.mov", 1);
const crashed = seed("aaaaaaaaaaaaaaaaaaa4.mov.part.mov", 5);

// GARGONA_LEGACY_MOTION_PATHS: these tests write compositions that name files by absolute path on purpose
// (the file policy of gargona://motion); the asset layer refuses such paths otherwise.
const env = electronEnv({ GARGONA_HOME: home, GARGONA_MOTION_CACHE_MB: "1", GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en", GARGONA_LEGACY_MOTION_PATHS: "1" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("app did not start");
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "motion robust", clientId: "motion-robust" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const rpcError = (method, params) => rpc(method, params).then(() => null, (e) => String(e.message || e));
const evalJs = (code) => rpc("editor.eval", { code });
/** FFmpeg processes started for this private instance (their arguments contain its home folder). */
const ffmpegsForHome = () => {
  const r =
    process.platform === "win32"
      ? spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\" | ForEach-Object { $_.CommandLine }"], { encoding: "utf8" })
      : spawnSync("ps", ["-eo", "args"], { encoding: "utf8" });
  return String(r.stdout || "")
    .split(/\r?\n/)
    .filter((l) => /ffmpeg/i.test(l) && l.toLowerCase().includes(home.toLowerCase()));
};
const partials = () => fs.readdirSync(motionCache).filter((n) => n.endsWith(".part.mov"));

try {
  // ---------- CB-22 at startup
  await sleep(4500); // startup prune runs 3 s after launch
  ok(!fs.existsSync(crashed), "startup removes .part.mov leftovers of crashed renders");
  ok(!fs.existsSync(oldest) && !fs.existsSync(older), "startup evicts the least recently used renders over the budget");
  ok(fs.existsSync(old), "the most recent old render stays (cache back under 90% of the budget)");

  await rpc("project.new", { name: "Motion robust", width: 640, height: 360, fps: 30 });

  // ---------- CB-6: composition that cannot be opened (its file is gone)
  const broken = await rpc("motion.create", { name: "Broken", duration: 1, preview: false, html: `<div style="position:absolute;inset:0;background:#c33"></div>` });
  await sleep(1500); // let its filmstrip finish
  fs.rmSync(broken.media.path, { force: true });
  const e1 = await rpcError("motion.export", { mediaId: broken.media.id, outputPath: path.join(home, "broken.mov") });
  ok(!!e1, `export of a composition that cannot open fails (${(e1 || "").split("\n")[0].slice(0, 90)})`);
  await sleep(500);
  ok(ffmpegsForHome().length === 0, "no FFmpeg process left behind when the composition fails to open");
  ok(partials().length === 0, "no partial render file left behind");

  // ---------- CB-6: composition whose page never finishes loading (30 s load timeout)
  const stuck = await rpc("motion.create", { name: "Stuck", duration: 1, preview: false, html: `<script>for (;;) {}</script>` });
  const t0 = Date.now();
  const e2 = await rpcError("motion.export", { mediaId: stuck.media.id, outputPath: path.join(home, "stuck.mov") });
  ok(!!e2 && /did not load|did not get ready/.test(e2), `a page that never loads fails within the timeout (${((Date.now() - t0) / 1000).toFixed(0)} s: ${(e2 || "").split("\n")[0].slice(0, 80)})`);
  await sleep(500);
  ok(ffmpegsForHome().length === 0, "no FFmpeg process left behind after the load timeout");

  // ---------- CB-7: render fails mid-way (a frame after 0.5 s hangs) → progress badge must not stick
  const hang = await rpc("motion.create", {
    name: "Hangs later",
    duration: 2,
    preview: false,
    html: `<div id="b" style="position:absolute;inset:0;background:#2a6"></div><script>gargona.onFrame((t) => { if (t > 0.5) for (;;) {} });</script>`,
  });
  const exporting = rpcError("motion.export", { mediaId: hang.media.id, outputPath: path.join(home, "hang.mov") });
  let sawBadge = false;
  // (its filmstrip render hangs first: up to 20 s before the export render starts)
  for (let i = 0; i < 150 && !sawBadge; i++) {
    await sleep(300);
    // the viewer head's motion pill (ws/viewer-head.tsx, .v-motion) since the S4 reskin
    sawBadge = !!(await evalJs(`!!document.querySelector('.v-motion')`));
  }
  ok(sawBadge, "the viewer shows the motion render progress badge while rendering");
  const e3 = await exporting;
  ok(!!e3 && /did not render/.test(e3), `render that hangs mid-way fails (${(e3 || "").split("\n")[0].slice(0, 80)})`);
  await sleep(2000);
  const badge = await evalJs(`document.querySelector('.motion-progress')?.textContent || null`);
  ok(!badge, `progress badge is gone after the failure (${badge || "none"})`);
  await sleep(500);
  ok(ffmpegsForHome().length === 0, "the encoder of the failed render was stopped");
  ok(partials().length === 0, "the partial file of the failed render was removed");

  // ---------- the head still works, and fresh renders are kept even over budget (an export may need them)
  // Noise makes a render of a few MB, well over the 1 MB budget.
  const good = await rpc("motion.create", {
    name: "Good",
    duration: 2,
    preview: false,
    html: `<canvas id="c" width="640" height="360"></canvas><script>const x = document.getElementById("c").getContext("2d"); const img = x.createImageData(640, 360);
      gargona.onFrame(() => { for (let i = 0; i < img.data.length; i += 4) { img.data[i] = Math.random() * 255; img.data[i + 1] = Math.random() * 255; img.data[i + 2] = Math.random() * 255; img.data[i + 3] = 255; } x.putImageData(img, 0, 0); });</script>`,
  });
  const out = await rpc("motion.export", { mediaId: good.media.id, outputPath: path.join(home, "good.mov") });
  ok(fs.existsSync(out.path) && fs.statSync(out.path).size > 0, "motion export works after the failures");
  const movs = fs.readdirSync(motionCache).filter((n) => n.endsWith(".mov") && !n.endsWith(".part.mov") && !n.startsWith("aaaaaaaa"));
  ok(movs.length >= 1, `the fresh render stays in the cache (${movs.length})`);
  ok(!fs.existsSync(old), "after a render the cache is pruned again: the old render goes, the fresh ones (in use) stay");
} catch (e) {
  console.error(e);
  failures++;
} finally {
  app.kill();
  await sleep(800);
  console.log(failures ? `\n${failures} check(s) failed` : "\nall motion robustness checks passed");
  console.log(`home: ${home}`);
  process.exit(failures ? 1 : 0);
}
