// Headless smoke test of the Gargona engine (no Electron). Run after `npm run build:main`:
//   node test/smoke.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-smoke-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), sttPython: path.join(root, "tools/stt/.venv/Scripts/python.exe"), sttScript: path.join(root, "tools/stt/transcribe.py") });
const log = (...a) => console.log("•", ...a);
const assert = (cond, msg) => {
  if (!cond) {
    console.error("✗ FAIL:", msg);
    process.exit(1);
  }
  log("ok:", msg);
};
const probeDuration = (p) => Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p], { encoding: "utf8" }).stdout.trim());

const d = (m, q) => engine.dispatch(m, q, { source: "system" });

await d("project.new", { name: "Smoke", width: 1280, height: 720, fps: 30 });
const [talk, music, bars] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3"), path.join(here, "media/bars_noaudio.mp4")] });
assert(talk.hasVideo && talk.hasAudio && Math.abs(talk.duration - 20) < 0.2, `probe talk.mp4 (${talk.duration}s)`);
assert(!music.hasVideo && music.hasAudio, "probe music.mp3 is audio-only");
assert(bars.hasVideo && !bars.hasAudio, "probe bars has no audio");

const c1 = await d("timeline.addClip", { mediaId: talk.id });
assert(c1.start === 0 && Math.abs(c1.duration - 20) < 0.2, "clip appended at 0");
const c2 = await d("timeline.addClip", { mediaId: bars.id });
assert(Math.abs(c2.start - c1.duration) < 0.01, "second clip appended after first");
const a1 = await d("timeline.addClip", { mediaId: music.id });
assert(a1.kind === "audio", "audio-only media goes to audio track");

const sil = await d("media.silence", { mediaId: talk.id, noiseDb: -40, minDuration: 0.5 });
assert(sil.length === 2, `silence detection found 2 ranges (${JSON.stringify(sil)})`);
assert(Math.abs(sil[0].start - 4) < 0.3 && Math.abs(sil[0].end - 7) < 0.3, "first silence ≈ 4–7s");

const split = await d("timeline.splitClip", { clipId: c1.id, time: 10 });
assert(Math.abs(split.left.duration - 10) < 0.01 && Math.abs(split.right.inPoint - 10) < 0.01, "split keeps source alignment");
await d("history.undo");
assert(engine.project.tracks[0].clips.length === 2, "undo restored clip count");

const r = await d("timeline.autoCutSilence", { mediaId: talk.id, noiseDb: -40, minDuration: 0.5, padding: 0.1 });
assert(r.cuts === 2 && r.removedSeconds > 5 && r.removedSeconds < 6.2, `auto cut removed ${r.removedSeconds.toFixed(2)}s in ${r.cuts} cuts`);
const v1 = engine.project.tracks.find((t) => t.kind === "video");
assert(v1.clips.length === 4, `V1 now has ${v1.clips.length} clips (3 speech + bars)`);
const total = v1.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
assert(Math.abs(total - (28 - r.removedSeconds)) < 0.05, `timeline gapless after ripple (${total.toFixed(2)}s)`);

const txt = await d("timeline.addText", { content: "Hello Gargona", start: 1, duration: 3, style: { fontSize: 64, color: "#ffcc00" } });
assert(txt.kind === "text", "text clip added");
const fx = await d("timeline.addEffect", { clipId: v1.clips[0].id, type: "eq", params: { saturation: 0 } });
assert(fx.params.saturation === 0, "effect added with param");
await d("timeline.setClip", { clipId: v1.clips[1].id, patch: { speed: 2, fadeIn: 0.5, fadeOut: 0.5 } });
assert(Math.abs(v1.clips[1].speed - 2) < 1e-9, "speed set");

const look = await d("timeline.look", { time: 2, maxWidth: 640 });
assert(fs.existsSync(look.path) && fs.statSync(look.path).size > 1000, `timeline.look rendered frame ${look.path}`);
const frames = await d("media.frames", { mediaId: talk.id, count: 3 });
assert(frames.length === 3 && frames.every((f) => fs.existsSync(f.path)), "media.frames sampled 3 frames");
const scenes = await d("media.scenes", { mediaId: talk.id, threshold: 0.3 });
log(`scenes: ${scenes.length}`);

const projPath = path.join(tmp, "smoke.gargona");
await d("project.save", { path: projPath });
assert(fs.existsSync(projPath), "project saved");
await d("project.new", {});
await d("project.open", { path: projPath });
assert(engine.project.name === "Smoke" && engine.project.tracks.find((t) => t.kind === "video").clips.length === 4, "project reopened");

const out = path.join(tmp, "out.mp4");
const job = await d("export.start", { outputPath: out, preset: "fast" });
let st = job;
while (st.status === "running") {
  await new Promise((r) => setTimeout(r, 400));
  st = await d("export.status", { jobId: job.id });
}
assert(st.status === "done", `export finished (${st.status}) ${st.error || ""}`);
const outDur = probeDuration(out);
const expected = engine.project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
assert(Math.abs(outDur - expected) < 0.25, `export duration ${outDur.toFixed(2)}s ≈ timeline ${expected.toFixed(2)}s`);

const social = path.join(tmp, "social.mp4");
const job2 = await d("export.start", { outputPath: social, preset: "social", range: { start: 1, end: 4 } });
let st2 = job2;
while (st2.status === "running") {
  await new Promise((r) => setTimeout(r, 400));
  st2 = await d("export.status", { jobId: job2.id });
}
assert(st2.status === "done", `range export finished (${st2.status}) ${st2.error || ""}`);
const dims = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", social], { encoding: "utf8" }).stdout.trim();
assert(dims === "1080,1920", `social export is vertical (${dims})`);
assert(Math.abs(probeDuration(social) - 3) < 0.25, "range export is 3s");

// ---- speech to text ----
await d("project.new", { name: "STT", width: 1280, height: 720, fps: 30 });
const [speech] = await d("media.import", { paths: [path.join(here, "media/speech.mp4")] });
const sc = await d("timeline.addClip", { mediaId: speech.id });
const tr = await d("media.transcribe", { mediaId: speech.id, model: "small", language: "en" });
assert(tr.segments >= 3 && /welcome/i.test(tr.text), `transcribed on ${tr.device}: "${tr.text.slice(0, 60)}..."`);
const hits = await d("media.findText", { mediaId: speech.id, query: "test recording" });
assert(hits.length === 1 && hits[0].start > 3 && hits[0].start < 6, `findText located "test recording" at ${hits[0]?.start}s`);
const tl = await d("timeline.transcript", { words: true });
assert(tl.includes(sc.id) && /welcome/i.test(tl), "timeline.transcript maps segments to clip ids");
const before = sc.duration;
const rw = await d("timeline.removeWords", { words: ["um", "uh"] });
const after = engine.project.tracks.find((t) => t.kind === "video").clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
assert(rw.occurrences >= 1 && after < before - 0.3, `removeWords cut ${rw.occurrences} fillers (${before.toFixed(2)}s -> ${after.toFixed(2)}s)`);
const badImport = await d("media.import", { paths: [path.join(here, "media/speech.mp4"), path.join(here, "nope.txt")] });
assert(badImport.length === 1 && engine.project.media.length === 1, "import skips bad files without duplicating existing media");

console.log("\nALL SMOKE TESTS PASSED");
console.log("artifacts:", tmp);
process.exit(0);
