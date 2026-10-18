// End-to-end check of the motion head: starts a private Gargona instance (temp GARGONA_HOME),
// creates an HTML/GSAP/canvas/three.js composition, looks at frames, checks determinism and alpha,
// composites it over footage and exports. Then: every template (no errors, the same frame in any
// window, kinetic-title hidden at t=0), anime.js on virtual time, the composition sandbox (no local
// file reads, no network), 9:16 capture, the Create menu previews and the colour picker commit.
//   node test/motion-e2e.mjs          (failure paths and cache pruning: node test/motion-robust.mjs)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-motion-"));
// GARGONA_LEGACY_MOTION_PATHS: these tests write compositions that name files by absolute path on purpose
// (the file policy of gargona://motion); the asset layer refuses such paths otherwise.
const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en", GARGONA_LEGACY_MOTION_PATHS: "1" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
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
const evalJs = (code) => rpc("editor.eval", { code });
const ffmpeg = (await rpc("editor.capabilities")).ffmpeg.ffmpeg;
/** RGB of one pixel of an image or video frame. */
const pixel = (file, x, y, t) => {
  const args = ["-v", "error", ...(t !== undefined ? ["-ss", String(t)] : []), "-i", file, "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-frames:v", "1", "-f", "rawvideo", "-"];
  const r = spawnSync(ffmpeg, args);
  return [...r.stdout.subarray(0, 3)];
};
const near = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
/** PSNR of two images in dB (Infinity when identical). */
const psnr = (a, b) => {
  const r = spawnSync(ffmpeg, ["-hide_banner", "-i", a, "-i", b, "-lavfi", "psnr", "-f", "null", "-"]);
  const m = String(r.stderr).match(/average:([\d.]+|inf)/);
  return m ? (m[1] === "inf" ? Infinity : Number(m[1])) : 0;
};
/** Brightest channel value in a frame (0 = all black). */
const maxChannel = (file) => {
  const r = spawnSync(ffmpeg, ["-v", "error", "-i", file, "-vf", "scale=320:-2,format=rgb24", "-frames:v", "1", "-f", "rawvideo", "-"]);
  let m = 0;
  for (const v of r.stdout) if (v > m) m = v;
  return m;
};
const fwd = (p) => p.replace(/\\/g, "/");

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
    st = await rpc("export.status", { jobId: job.id });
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

  // ---------- every template renders the same frame whichever window renders it (no stale captures)
  let worst = Infinity;
  let worstAt = "-";
  for (const t of tpl) {
    const r = await rpc("motion.fromTemplate", { template: t.id, preview: false });
    const D = r.media.duration;
    const times = [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => Number((k * D).toFixed(3)));
    const seq = await rpc("motion.look", { mediaId: r.media.id, times, over: "black", maxWidth: 640 });
    const copies = seq.map((f, i) => {
      const p = path.join(home, `det_${t.id}_${i}.jpg`);
      fs.copyFileSync(f.path, p);
      return p;
    });
    for (const i of [1, 3]) {
      const solo = await rpc("motion.look", { mediaId: r.media.id, times: [times[i]], over: "black", maxWidth: 640 });
      const v = psnr(copies[i], solo[0].path);
      if (v < worst) [worst, worstAt] = [v, `${t.id} t=${times[i]}`];
    }
  }
  ok(worst >= 45, `templates: a frame rendered alone matches the same frame rendered in sequence (worst ${worst === Infinity ? "identical" : worst.toFixed(1) + " dB"} at ${worstAt})`);

  // ---------- GL-8: kinetic-title letters are hidden behind their line masks at t = 0
  for (const style of ["rise", "stretch"]) {
    const kt = await rpc("motion.fromTemplate", { template: "kinetic-title", params: { style }, preview: false });
    const f = await rpc("motion.look", { mediaId: kt.media.id, times: [0, 2], over: "black", maxWidth: 640 });
    const atZero = maxChannel(f[0].path);
    ok(atZero < 24, `kinetic-title (${style}) shows nothing at t = 0 (brightest channel ${atZero})`);
    ok(maxChannel(f[1].path) > 200, `kinetic-title (${style}) headline is on screen at t = 2`);
  }

  // ---------- anime.js (optional second library) follows composition time
  const animeHtml = `<meta name="gargona-libs" content="anime">
<style>.b{position:absolute;top:100px;left:0;width:100px;height:100px;background:#ff2d55}.d{position:absolute;top:400px;left:600px;width:80px;height:80px;background:#0a84ff;opacity:0}</style>
<div class="b"></div><div class="d"></div>
<script>
  const { animate, createTimeline } = anime;
  animate(".b", { x: 1000, duration: 2000, ease: "linear" });
  createTimeline().add(".d", { opacity: [0, 1], duration: 500, ease: "linear" }, 1500);
</script>`;
  const an = await rpc("motion.create", { name: "Anime probe", html: animeHtml, duration: 3, preview: false });
  const af = await rpc("motion.look", { mediaId: an.media.id, times: [0.5, 1, 1.75, 2.5], over: "black", maxWidth: 1280 });
  ok(!af[0].error, `anime.js composition renders without errors${af[0].error ? ": " + af[0].error.split("\n")[0] : ""}`);
  ok(near(pixel(af[1].path, 550, 150), [255, 45, 85]) && near(pixel(af[0].path, 300, 150), [255, 45, 85]) && near(pixel(af[0].path, 550, 150), [0, 0, 0]), "anime.js animate() is where composition time says at t = 0.5 and t = 1");
  ok(near(pixel(af[2].path, 640, 440), [5, 66, 128], 25) && near(pixel(af[3].path, 640, 440), [10, 132, 255]), `anime.js timeline child fades in on schedule (t=1.75: ${pixel(af[2].path, 640, 440)})`);
  const back = await rpc("motion.look", { mediaId: an.media.id, times: [2.5, 1, 0.5], over: "black", maxWidth: 1280 });
  ok(psnr(back[2].path, af[0].path) >= 45 && psnr(back[1].path, af[1].path) >= 45, "anime.js scrubbing backwards in one window renders the same frames");
  const esm = await rpc("motion.create", {
    name: "Anime module",
    duration: 3,
    preview: false,
    html: `<style>.b{position:absolute;top:100px;left:0;width:100px;height:100px;background:#ff2d55}</style><div class="b"></div><script type="module">import { animate } from "animejs"; animate(".b", { x: 1000, duration: 2000, ease: "linear" });</script>`,
  });
  const ef = await rpc("motion.look", { mediaId: esm.media.id, times: [1], over: "black", maxWidth: 1280 });
  ok(near(pixel(ef[0].path, 550, 150), [255, 45, 85]), 'anime.js as an ES module (import from "animejs") follows composition time too');
  // engine.timeUnit = "s": durations, delays and timeline positions in seconds land on the same frames.
  const animeSec = await rpc("motion.create", {
    name: "Anime seconds",
    duration: 3,
    preview: false,
    html: `<meta name="gargona-libs" content="anime">
<style>.b{position:absolute;top:100px;left:0;width:100px;height:100px;background:#ff2d55}.d{position:absolute;top:400px;left:600px;width:80px;height:80px;background:#0a84ff;opacity:0}.e{position:absolute;top:250px;left:0;width:60px;height:60px;background:#34c759}.m{position:absolute;top:520px;left:0;width:60px;height:60px;background:#ffcc00}</style>
<div class="b"></div><div class="d"></div><div class="e"></div><div class="m"></div>
<script>
  const { animate, createTimeline, engine } = anime;
  engine.timeUnit = "s";
  animate(".b", { x: 1000, duration: 2, ease: "linear" });
  createTimeline().add(".d", { opacity: [0, 1], duration: 0.5, ease: "linear" }, 1.5);
  animate(".e", { x: 1000, duration: 1, delay: 1, ease: "linear" });
  const manual = createTimeline({ autoplay: false }).add(".m", { x: 1000, duration: 2, ease: "linear" });
  gargona.onFrame((t) => { manual.seek(t); });
</script>`,
  });
  const ss = await rpc("motion.look", { mediaId: animeSec.media.id, times: [0.5, 1, 1.5, 1.75, 2.5], over: "black", maxWidth: 1280 });
  ok(!ss[0].error, `anime.js in seconds renders without errors${ss[0].error ? ": " + ss[0].error.split("\n")[0] : ""}`);
  ok(near(pixel(ss[0].path, 300, 150), [255, 45, 85]) && near(pixel(ss[0].path, 550, 150), [0, 0, 0]) && near(pixel(ss[1].path, 550, 150), [255, 45, 85]), `anime.js timeUnit "s": animate() is at x = 500 t (t=0.5: ${pixel(ss[0].path, 300, 150)}, t=1: ${pixel(ss[1].path, 550, 150)})`);
  ok(near(pixel(ss[1].path, 30, 280), [52, 199, 89]) && near(pixel(ss[2].path, 530, 280), [52, 199, 89]) && near(pixel(ss[2].path, 30, 280), [0, 0, 0]), `anime.js timeUnit "s": a 1 s delay holds, then the move runs (t=1.5: ${pixel(ss[2].path, 530, 280)})`);
  ok(near(pixel(ss[1].path, 530, 550), [255, 204, 0]) && near(pixel(ss[1].path, 30, 550), [0, 0, 0]), `anime.js timeUnit "s": a timeline driven with tl.seek(t) in onFrame is at x = 500 t (t=1: ${pixel(ss[1].path, 530, 550)})`);
  ok(near(pixel(ss[3].path, 640, 440), [5, 66, 128], 25) && near(pixel(ss[4].path, 640, 440), [10, 132, 255]), `anime.js timeUnit "s": the timeline child at 1.5 s fades on schedule (t=1.75: ${pixel(ss[3].path, 640, 440)})`);
  const sBack = await rpc("motion.look", { mediaId: animeSec.media.id, times: [2.5, 1.5, 0.5], over: "black", maxWidth: 1280 });
  ok(psnr(sBack[2].path, ss[0].path) >= 45 && psnr(sBack[1].path, ss[2].path) >= 45, "anime.js timeUnit \"s\": scrubbing backwards renders the same frames");
  const esmSec = await rpc("motion.create", {
    name: "Anime module seconds",
    duration: 3,
    preview: false,
    html: `<style>.b{position:absolute;top:100px;left:0;width:100px;height:100px;background:#ff2d55}</style><div class="b"></div><script type="module">import { animate, engine } from "animejs"; engine.timeUnit = "s"; animate(".b", { x: 1000, duration: 2, ease: "linear" });</script>`,
  });
  const esf = await rpc("motion.look", { mediaId: esmSec.media.id, times: [1], over: "black", maxWidth: 1280 });
  ok(near(pixel(esf[0].path, 550, 150), [255, 45, 85]), 'anime.js module in seconds (import { engine } from "animejs") follows composition time');

  // ---------- CB-2: compositions cannot read local files or reach the network
  const secret = path.join(home, "secret.txt");
  fs.writeFileSync(secret, "TOPSECRET-123");
  const targets = ["C:/Windows/win.ini", fwd(secret), fwd(path.join(home, "bridge.json"))];
  const probeHtml = `<div id="r" style="position:absolute;inset:0;background:#888"></div><script>
  const targets = ${JSON.stringify(targets)};
  gargona.ready((async () => {
    let leaked = 0;
    for (const p of targets) {
      for (const u of ["gargona://file/" + encodeURIComponent(p), "gargona://motion/" + p]) {
        try { const r = await fetch(u); if (r.ok && (await r.text()).length) leaked++; } catch (e) {}
      }
    }
    let net = 0;
    try { await fetch("https://example.com/"); net = 1; } catch (e) {}
    document.getElementById("r").style.background = leaked ? "#f00" : net ? "#ff0" : "#0f0";
  })());
</script>`;
  const sec = await rpc("motion.create", { name: "Sandbox probe", html: probeHtml, duration: 1, preview: false });
  const sf = await rpc("motion.look", { mediaId: sec.media.id, times: [0.5], over: "black", maxWidth: 640 });
  const verdict = pixel(sf[0].path, 20, 20);
  ok(near(verdict, [0, 255, 0]), `composition cannot read C:/Windows/win.ini, other local files or bridge.json, nor reach the network (${near(verdict, [255, 0, 0]) ? "LEAKED" : near(verdict, [255, 255, 0]) ? "network reachable" : String(verdict)})`);
  ok(/Content Security Policy|blocked https:\/\/example\.com/.test(sf[0].error || ""), "blocked network requests are reported back to the composition author");
  // ...while what compositions legitimately use still loads: a file passed in params (gargona.asset)
  // and a file next to the composition (relative URL).
  const clip = path.join(here, "media", "bars_noaudio.mp4");
  const side = path.join(path.dirname(sec.media.path), "side.png");
  spawnSync(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x00ff00:s=64x64", "-frames:v", "1", side]);
  const okAssets = await rpc("motion.create", {
    name: "Assets probe",
    duration: 2,
    preview: false,
    params: { clip },
    html: `<video id="v" muted playsinline style="position:absolute;left:0;top:0;width:320px;height:180px;object-fit:cover"></video><img src="./side.png" style="position:absolute;right:0;top:0;width:64px;height:64px"><script>document.getElementById("v").src = gargona.asset(gargona.params.clip);</script>`,
  });
  const of = await rpc("motion.look", { mediaId: okAssets.media.id, times: [1], over: "black", maxWidth: 640 });
  ok(maxChannel(of[0].path) > 100 && !near(pixel(of[0].path, 80, 45), [0, 0, 0], 10), `a video passed in params plays through gargona.asset (${pixel(of[0].path, 80, 45)})${of[0].error ? " error: " + of[0].error.split("\n")[0] : ""}`);
  ok(near(pixel(of[0].path, 624, 16), [0, 255, 0]), `an image next to the composition loads by relative URL (${pixel(of[0].path, 624, 16)})`);
  // The live viewer (the editor's own session) serves gargona://motion through the same policy.
  const viewerMotion = await evalJs(`fetch("gargona://motion/C:/Windows/win.ini").then((r) => r.status, (e) => "error " + e.message)`);
  ok(viewerMotion === 403, `live viewer: gargona://motion refuses files outside the allowed folders (${viewerMotion})`);
  const ownFolder = await evalJs(`fetch(${JSON.stringify("gargona://motion/" + fwd(sec.media.path))}).then((r) => r.status, (e) => "error " + e.message)`);
  ok(ownFolder === 200, `live viewer: a composition's own folder is still served (${ownFolder})`);
  const viewerFile = await evalJs(`fetch("gargona://file/" + encodeURIComponent("C:/Windows/win.ini")).then((r) => r.status, (e) => "error " + e.message)`);
  console.log(`  note: editor-session gargona://file (served by src/main/index.ts) answers ${viewerFile} for win.ini${viewerFile === 200 ? " (MotionHost.fileAllowed is not wired there yet; node test/motion-sandbox.mjs tracks it)" : ""}`);

  // ---------- 9:16 (taller than the screen) is captured whole, not as a stretched crop
  await rpc("project.new", { name: "Motion e2e vertical", width: 1080, height: 1920, fps: 30 });
  const tall = await rpc("motion.create", {
    name: "Tall",
    duration: 1,
    preview: false,
    transparent: false,
    background: "#000000",
    html: `<div style="position:absolute;inset:0;border:24px solid #f00;box-sizing:border-box"></div><div style="position:absolute;left:490px;top:910px;width:100px;height:100px;background:#0f0"></div>`,
  });
  const tf = await rpc("motion.look", { mediaId: tall.media.id, times: [0.5], over: "black", maxWidth: 1080 });
  ok(near(pixel(tf[0].path, 540, 1908), [255, 0, 0]) && near(pixel(tf[0].path, 540, 960), [0, 255, 0]) && near(pixel(tf[0].path, 540, 1300), [0, 0, 0]), `1080x1920 composition is captured whole (bottom border ${pixel(tf[0].path, 540, 1908)}, centre ${pixel(tf[0].path, 540, 960)})`);

  // ---------- UI-14: the Create menu shows real template previews (rendered once, cached)
  await rpc("editor.focus");
  await evalJs(`document.querySelector('.create-btn')?.click(); true`);
  let posters = { n: 0, ok: 0 };
  const tp = Date.now();
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    posters = await evalJs(`(() => { const imgs = [...document.querySelectorAll('.create-pop img')]; return { n: imgs.length, ok: imgs.filter((i) => i.complete && i.naturalWidth >= 400).length }; })()`);
    if (posters.n && posters.ok === posters.n) break;
  }
  ok(posters.n >= 10 && posters.ok === posters.n, `Create menu: ${posters.ok}/${posters.n} template previews in ${((Date.now() - tp) / 1000).toFixed(1)} s`);
  // the S4 gallery (CreateGallery.tsx): a template card plays its loop on pointer enter
  // (a loop plays only when motion is allowed: pin it, whatever this machine's reduced-motion setting is)
  await evalJs(`(() => { document.documentElement.dataset.motion = "full"; const c = document.querySelector('.create-pop .sd-cg-card'); c?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); c?.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); return true; })()`);
  let loop = null;
  for (let i = 0; i < 60 && !(loop && loop.rs >= 2); i++) {
    await sleep(1000);
    loop = await evalJs(`(() => { const v = document.querySelector('.create-pop video'); return v ? { rs: v.readyState, w: v.videoWidth, d: v.duration } : null; })()`);
  }
  ok(!!loop && loop.rs >= 2 && loop.w > 0, `hovering a template plays its preview loop (${JSON.stringify(loop)})`);
  const thumbs = fs.readdirSync(path.join(home, "cache", "motion-thumbs"));
  ok(thumbs.filter((n) => n.endsWith(".jpg")).length >= 10, `previews are cached on disk (${thumbs.length} files)`);
  await evalJs(`document.querySelector('.create-btn')?.click(); true`);

  // ---------- CB-12: dragging the colour picker is one motion.update (one version) per gesture
  await rpc("project.new", { name: "Motion e2e params", width: 1280, height: 720, fps: 30 });
  const lt = await rpc("motion.fromTemplate", { template: "lower-third", start: 0, preview: false });
  await rpc("selection.set", { clipIds: [lt.clip.id] });
  await sleep(1500);
  const v0 = lt.media.motion.version;
  const drag = await evalJs(`(async () => {
    const el = document.querySelector('.sd-motion input[type=color]');
    if (!el) return "no colour input";
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (let i = 0; i < 20; i++) { set.call(el, "#" + (0x102030 + i * 0x050403).toString(16).padStart(6, "0")); el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 15)); }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return el.value;
  })()`);
  await sleep(1500);
  const after = (await rpc("project.get")).media.find((x) => x.id === lt.media.id);
  ok(/^#/.test(drag) && after.motion.version === v0 + 1, `colour picker: 20 input events + 1 change make one new version (v${v0} → v${after.motion.version}, ${drag})`);
  ok(String(after.motion.params.color).toLowerCase() === String(drag).toLowerCase(), `the colour at the end of the gesture is stored (${after.motion.params.color})`);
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
