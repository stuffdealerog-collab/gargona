// ВЗ.4a — control capture of the snake at work (note 27 §4.3 p. 1), for the owner's decision on the
// DESIGN §3.9 p. 4–5 wording. Three scenes of the CURRENT snake, frame-exact, on the playground's
// virtual clock, inside a PRIVATE Gargona instance (own GARGONA_HOME; captures are the window's own
// frames through editor.screenshot — never the desktop):
//   1. strikes          — two cuts in talk.mp4 and the swallow of the cut piece (demo step 3)
//   2. gaze + petrify   — the look at the viewer; three frames turn to stone and fly to «Что я посмотрел» (step 6)
//   3. forks to heads   — two head jobs (cover → image head, music → music head) as strands (step 7)
// Each scene: the stepped frames → a contact sheet of 12 frames spread over the scene (cropped to where
// the snake works, time and verb on each), one full-window key frame and a short clip at the scene's
// own speed. Nothing new is animated; the anti-chaos notes are in README.md.
//
//   node docs/screens/vz-4a/capture.mjs            (RU; GARGONA_LANG=en|uz for another language)
// Builds the playground (vite.next.config.mts) into a temp folder first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch, root } from "../../../test/lib/drive.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const lang = process.env.GARGONA_LANG || "ru";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FPS = 30;
const STEP = 1000 / FPS;
const W = 1440;
const H = 900;

// 1 · the playground, built where nothing else builds
const build = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-vz4a-playground-"));
const vite = spawnSync(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build", "--config", "vite.next.config.mts", "--outDir", build, "--emptyOutDir", "--logLevel", "warn"], { cwd: root, encoding: "utf8" });
if (vite.status !== 0 || !fs.existsSync(path.join(build, "index.html"))) {
  console.error(vite.stdout, vite.stderr);
  process.exit(1);
}

// 2 · a private instance showing the playground's #presence on a virtual clock
const g = await launch({ rendererDir: build, start: null, width: W, height: H, lang, ui: { motion: "full", theme: "dark" } });
const frames = path.join(os.tmpdir(), `gargona-vz4a-frames-${Date.now()}`);
fs.mkdirSync(frames, { recursive: true });
const caps = await g.rpc("editor.capabilities");
const ff = caps.ffmpeg.ffmpeg;
try {
  await g.eval(`location.hash = "#presence?clock=virtual&chrome=0&mode=snake&tempo=normal&avoid=app"; 1`);
  if (!(await g.waitFor(`window.__presence && window.__presence.ready && window.__presence.clock && window.__presence.clock.virtual`, 15000))) throw new Error("the playground's presence did not start on a virtual clock");
  await sleep(600);
  const stateAt = (ms) => g.eval(`window.__presence.stepTo(${ms}).then((t) => { const s = window.__presence.presence.getState(); return { t, verb: s.verb || null, phase: s.phase, forks: s.forks.length, label: s.label || null, edits: s.edits }; })`);
  // every: capture every n-th stepped frame; crop: where the snake works (window CSS px, 1440 × 900)
  const scenes = {
    strike: { match: (s) => s.verb === "strike" || s.verb === "remove", every: 2, max: 60, crop: [0, 540, 980, 300], shots: [] },
    gaze: { match: (s) => s.verb === "look", every: 2, max: 60, crop: [350, 40, 1090, 520], shots: [] },
    forks: { match: (s) => s.forks > 0, every: 4, max: 60, crop: [0, 0, W, H], shots: [] },
  };
  const timeline = [];
  let t = 0;
  const after = { strike: 0, gaze: 0, forks: 0 };
  // One pass of the scripted demo (≈ 26 s): every frame stepped; captures inside a scene and for 0.5 s
  // after it (the trace a scene leaves).
  for (let f = 0; t < 27_000; f++) {
    t = (f + 1) * STEP;
    const s = await stateAt(t);
    timeline.push(s);
    for (const [k, sc] of Object.entries(scenes)) {
      const on = sc.match(s);
      if (on) after[k] = 15;
      else if (after[k] > 0) after[k]--;
      if ((on || after[k] > 0) && f % sc.every === 0 && sc.shots.length < sc.max) {
        const shot = await g.rpc("editor.screenshot", { maxWidth: W });
        const dst = path.join(frames, `${k}-${String(sc.shots.length).padStart(3, "0")}.png`);
        fs.copyFileSync(shot.path, dst);
        sc.shots.push({ file: dst, t: s.t, verb: s.verb, forks: s.forks, label: s.label });
      }
    }
  }
  // 3 · per scene: a contact sheet, a key frame and a clip
  const font = "C\\:/Windows/Fonts/arial.ttf";
  const summary = [];
  for (const [k, sc] of Object.entries(scenes)) {
    if (!sc.shots.length) {
      summary.push(`${k}: no frames (the scene did not run)`);
      continue;
    }
    const [cx, cy, cw, ch] = sc.crop;
    const tileW = 640;
    const tileH = Math.round((tileW * ch) / cw / 2) * 2;
    const n = Math.min(12, sc.shots.length);
    const pick = Array.from({ length: n }, (_, i) => sc.shots[Math.floor((i * sc.shots.length) / n)]);
    pick.forEach((s, i) => {
      const txt = `t=${(s.t / 1000).toFixed(2)} s  ${s.verb || "—"}${s.forks ? ` · forks ${s.forks}` : ""}`.replace(/:/g, "\\:");
      spawnSync(ff, ["-v", "error", "-y", "-i", s.file, "-vf", `crop=${cw}:${ch}:${cx}:${cy},scale=${tileW}:${tileH},drawtext=fontfile='${font}':text='${txt}':fontsize=16:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=4:x=6:y=6`, path.join(frames, `${k}-seq-${String(i).padStart(2, "0")}.png`)]);
    });
    const cols = 3;
    const rows = Math.ceil(n / cols);
    const sheet = path.join(here, `${k}-sheet.jpg`);
    const r = spawnSync(ff, ["-v", "error", "-y", "-framerate", "1", "-i", path.join(frames, `${k}-seq-%02d.png`), "-vf", `tile=${cols}x${rows}:padding=4:color=0x101014`, "-frames:v", "1", "-q:v", "3", sheet], { encoding: "utf8" });
    // the key frame: the middle of the scene, the whole window
    const key = sc.shots[Math.floor(sc.shots.length / 2)];
    spawnSync(ff, ["-v", "error", "-y", "-i", key.file, "-q:v", "2", path.join(here, `${k}-key.jpg`)]);
    // the clip: every captured frame at the scene's own speed (30 fps ÷ every), cropped like the sheet
    const clip = path.join(here, `${k}.mp4`);
    spawnSync(ff, ["-v", "error", "-y", "-framerate", String(FPS / sc.every), "-i", path.join(frames, `${k}-%03d.png`), "-vf", `crop=${cw}:${ch}:${cx}:${cy},scale=${Math.min(960, cw)}:-2,format=yuv420p`, "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", clip]);
    summary.push(`${k}: ${sc.shots.length} frames (every ${sc.every}. of 30 fps) from ${(sc.shots[0].t / 1000).toFixed(2)} s to ${(sc.shots[sc.shots.length - 1].t / 1000).toFixed(2)} s → ${path.basename(sheet)}${r.status ? ` (sheet failed: ${r.stderr})` : ""}, ${path.basename(clip)}, key frame at ${(key.t / 1000).toFixed(2)} s`);
  }
  const verbs = [...new Set(timeline.map((s) => s.verb).filter(Boolean))];
  fs.writeFileSync(path.join(here, "capture-log.json"), JSON.stringify({ capturedAt: new Date().toISOString(), lang, fps: FPS, verbs, summary, frames: timeline.length }, null, 1));
  console.log(summary.join("\n"));
  console.log(`verbs seen: ${verbs.join(", ")}`);
} finally {
  g.close();
}
