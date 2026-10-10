// End-to-end check of the motion head: starts a private Gargona instance (temp GARGONA_HOME),
// creates an HTML/GSAP/canvas/three.js composition, looks at frames, checks determinism and alpha,
// composites it over footage and exports.
//   node test/motion-e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-motion-"));
const env = { ...process.env, GARGONA_HOME: home };
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(electron, [root], { env, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("app did not start");
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "motion e2e", clientId: "motion-e2e" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const ffmpeg = (await rpc("editor.capabilities")).ffmpeg.ffmpeg;
/** RGB of one pixel of an image or video frame. */
const pixel = (file, x, y, t) => {
  const args = ["-v", "error", ...(t !== undefined ? ["-ss", String(t)] : []), "-i", file, "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-frames:v", "1", "-f", "rawvideo", "-"];
  const r = spawnSync(ffmpeg, args);
  return [...r.stdout.subarray(0, 3)];
};
const near = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

try {
  await rpc("project.new", { name: "Motion e2e", width: 1280, height: 720, fps: 30 });
  const html = `
<style>
  .box{position:absolute;left:100px;top:100px;width:200px;height:200px;background:#ff2d55;border-radius:24px}
  .title{position:absolute;left:0;right:0;top:420px;text-align:center;font:800 84px "Unbounded Variable";color:#fff}
  .spin{position:absolute;right:120px;top:120px;width:120px;height:120px;background:#34c759;animation:spin 2s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  #c{position:absolute;left:0;bottom:0}
  #g{position:absolute;right:0;bottom:0;width:300px;height:300px}
</style>
<div class="box"></div><div class="title">Привет, Gargona</div><div class="spin"></div>
<canvas id="c" width="1280" height="120"></canvas><canvas id="g" width="300" height="300"></canvas>
<script>
  gsap.from(".title", { y: 80, opacity: 0, duration: 0.8, ease: "power3.out" });
  gsap.to(".box", { x: 800, duration: 2, ease: "none" });
  const ctx = document.getElementById("c").getContext("2d");
  function loop(ts) { ctx.clearRect(0, 0, 1280, 120); ctx.fillStyle = "#0a84ff"; ctx.fillRect(((ts / 1000) * 300) % 1280, 20, 80, 80); requestAnimationFrame(loop); }
  requestAnimationFrame(loop);
</script>
<script type="module">
  import * as THREE from "three";
  const canvas = document.getElementById("g");
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(300, 300, false);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  cam.position.z = 4;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshNormalMaterial());
  scene.add(mesh);
  gargona.onFrame((t) => { mesh.rotation.set(t * 0.7, t, 0); renderer.render(scene, cam); });
</script>`;
  let t0 = Date.now();
  const created = await rpc("motion.create", { name: "Probe", html, duration: 3, start: 0 });
  console.log(`motion.create + preview: ${Date.now() - t0} ms`);
  ok(created.media.kind === "motion" && created.clip, "composition created and placed on the timeline");
  ok(created.preview && created.preview.frames.length === 4, `preview frames rendered (${created.preview?.frames.length})${created.preview?.error ? " runtime error: " + created.preview.error : ""}`);
  ok(!created.preview?.error, "no runtime errors in the composition");

  const m = created.media;
  const hash = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
  const look1 = await rpc("motion.look", { mediaId: m.id, times: [0, 1, 2], over: "black", maxWidth: 1280 });
  const firstHash = hash(look1[1].path);
  const look2 = await rpc("motion.look", { mediaId: m.id, times: [1], over: "black", maxWidth: 1280 });
  ok(firstHash === hash(look2[0].path), "same time renders identical frames (deterministic, separate window)");
  if (look1[0].error) console.log("composition problems:", look1[0].error);
  ok(hash(look1[0].path) !== hash(look1[1].path), "different times render different frames");
  // box: x = 100 + 400*t ; center y = 200
  ok(near(pixel(look1[1].path, 600, 200), [255, 45, 85]), `GSAP box at t=1 is at x≈500..700 (got ${pixel(look1[1].path, 600, 200)})`);
  ok(near(pixel(look1[0].path, 600, 200), [0, 0, 0]), `GSAP box at t=0 is not at x=600 (got ${pixel(look1[0].path, 600, 200)})`);
  // rAF canvas: x = 300*t ; at t=1 → 300..380, y = 600+20..+100 → 660
  ok(near(pixel(look1[1].path, 340, 660), [10, 132, 255]), `requestAnimationFrame canvas follows virtual time (got ${pixel(look1[1].path, 340, 660)})`);
  const cube = pixel(look1[1].path, 1130, 570);
  ok(cube.some((v) => v > 40), `three.js cube rendered (got ${cube})`);
  console.log(`look frames: ${look1.map((f) => f.path).join(" | ")}`);

  // Composite over footage and export.
  const [bars] = await rpc("media.import", { paths: [path.join(here, "media", "bars_noaudio.mp4")] });
  const tracks = (await rpc("project.get")).tracks;
  const v1 = tracks.find((t) => t.kind === "video");
  await rpc("timeline.addClip", { mediaId: bars.id, trackId: v1.id, start: 0, duration: 3 });
  const proj = await rpc("project.get");
  const motionTrack = proj.tracks.find((t) => t.clips.some((c) => c.mediaId === m.id));
  ok(motionTrack && motionTrack.id !== v1.id, "motion graphics went to the upper video track");
  const look = await rpc("timeline.look", { time: 1, maxWidth: 1280 });
  ok(near(pixel(look.path, 600, 200), [255, 45, 85]), `timeline look composites motion over footage (box ${pixel(look.path, 600, 200)})`);
  const under = pixel(look.path, 40, 400);
  ok(!near(under, [0, 0, 0], 20), `footage visible through transparent areas (got ${under})`);
  const out = path.join(home, "motion-e2e.mp4");
  t0 = Date.now();
  const job = await rpc("export.start", { outputPath: out, preset: "fast" });
  let st;
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    st = (await rpc("export.status", { jobId: job.id }));
    st = Array.isArray(st) ? st.find((j) => j.id === job.id) : st;
    if (st.status !== "running") break;
  }
  console.log(`export (incl. motion render): ${Date.now() - t0} ms`);
  ok(st.status === "done" && fs.existsSync(out), `export finished (${st.status}${st.error ? ": " + st.error : ""})`);
  if (fs.existsSync(out)) {
    ok(near(pixel(out, 600, 200, 1), [255, 45, 85], 50), `exported frame has the motion graphics (got ${pixel(out, 600, 200, 1)})`);
    ok(!near(pixel(out, 40, 400, 1), [0, 0, 0], 20), `exported frame shows footage under alpha (got ${pixel(out, 40, 400, 1)})`);
  }
  const ex = await rpc("motion.export", { mediaId: m.id, outputPath: path.join(home, "probe.webm") });
  ok(fs.existsSync(ex.path), `motion.export webm with alpha: ${ex.path}`);
  const tpl = await rpc("motion.templates");
  console.log(`templates: ${tpl.map((t) => t.id).join(", ") || "(none)"}`);
  ok(tpl.length >= 10, `template library (${tpl.length})`);
  // Render every template at three moments and tile them into one contact sheet per template.
  const sheets = [];
  for (const t of tpl) {
    const r = await rpc("motion.fromTemplate", { template: t.id, preview: false });
    const D = r.media.duration;
    const frames = await rpc("motion.look", { mediaId: r.media.id, times: [D * 0.12, D * 0.45, D * 0.85], over: "checker", maxWidth: 640 });
    const err = frames[0]?.error;
    ok(!err, `template ${t.id} renders without errors${err ? ": " + err.split("\n")[0] : ""}`);
    const sheet = path.join(home, `sheet_${t.id}.jpg`);
    const ins = frames.flatMap((f) => ["-i", f.path]);
    spawnSync(ffmpeg, ["-y", "-v", "error", ...ins, "-filter_complex", `${frames.map((_, i) => `[${i}]`).join("")}hstack=inputs=${frames.length}`, "-frames:v", "1", "-update", "1", sheet]);
    sheets.push(sheet);
  }
  const all = path.join(home, "templates_contact.jpg");
  spawnSync(ffmpeg, ["-y", "-v", "error", ...sheets.flatMap((p) => ["-i", p]), "-filter_complex", `${sheets.map((_, i) => `[${i}]`).join("")}vstack=inputs=${sheets.length},scale=1500:-2`, "-frames:v", "1", "-update", "1", all]);
  console.log(`contact sheet: ${all}`);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  app.kill();
  await sleep(500);
  console.log(failures ? `\n${failures} check(s) failed` : "\nall motion checks passed");
  console.log(`home: ${home}`);
  process.exit(failures ? 1 : 0);
}
