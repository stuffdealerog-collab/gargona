// Headless tests of the studio commands (no Electron): stills, storyboard, references, review notes,
// beats, beat-synced montage, URL import, raw ffmpeg, captions, ducking + loudness on export.
//   node test/studio.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-studio-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), sttPython: path.join(root, "tools/stt/.venv/Scripts/python.exe"), sttScript: path.join(root, "tools/stt/transcribe.py") });
engine.templatesDir = path.join(root, "assets/motion/templates");
engine.skillsDir = path.join(root, "skills");
const d = (m, q, ctx = { source: "system" }) => engine.dispatch(m, q, ctx);
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const ffmpeg = engine.dispatch("editor.capabilities").then((c) => c.ffmpeg);
const { ffmpeg: FF, ffprobe: FP } = await ffmpeg;
const probeDur = (f) => Number(spawnSync(FP, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim());
const waitJob = async (job) => {
  let st = job;
  while (st.status === "running") {
    await new Promise((r) => setTimeout(r, 300));
    st = await d("export.status", { jobId: job.id });
  }
  return st;
};

try {
  await d("project.new", { name: "Studio", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "studio.gargona") });

  // ---- stills ----
  const png = path.join(tmp, "photo.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1600x900", "-frames:v", "1", png]);
  const [photo] = await d("media.import", { paths: [png] });
  ok(photo.kind === "image" && photo.hasVideo && !photo.hasAudio, `PNG imported as a still (${photo.kind}, ${photo.width}x${photo.height})`);
  const pc = await d("timeline.addClip", { mediaId: photo.id });
  ok(Math.abs(pc.duration - 4) < 0.01, `still gets a 4 s default clip (${pc.duration})`);
  await d("timeline.addEffect", { clipId: pc.id, type: "kenburns", params: { zoomFrom: 1, zoomTo: 1.3 } });
  const l0 = await d("timeline.look", { time: 0.1, maxWidth: 640 });
  const l1 = await d("timeline.look", { time: 3.8, maxWidth: 640 });
  ok(fs.existsSync(l0.path) && fs.readFileSync(l0.path).length !== fs.readFileSync(l1.path).length, "Ken Burns frames differ over time");

  // ---- references / brand / notes ----
  const refs = await d("refs.add", { items: [{ path: png, role: "style", note: "palette" }, { url: "https://example.com/ref", role: "pacing" }, { text: "Bold, fast, neon" }] }, { source: "ui" });
  ok(refs.length === 3 && refs[0].kind === "image" && refs[1].kind === "link" && refs[2].kind === "text" && refs[0].addedBy === "user", "references typed and attributed");
  await d("brand.set", { name: "Acme", colors: ["#c6ff3d", "#0b0b0c"] });
  const note = await d("notes.add", { time: 1, text: "Make the logo bigger", region: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }, { source: "ui" });
  ok(note.author === "user" && note.status === "open", "creator note pinned");
  const nl = await d("notes.look", { noteId: note.id });
  ok(fs.existsSync(nl.path) && /_note\.jpg$/.test(nl.path), "note frame rendered with region box");
  const sum1 = await d("project.summary");
  ok(/Open review notes \(1\)/.test(sum1) && /Brand:/.test(sum1) && /References: 3/.test(sum1), "summary shows notes, brand, references");
  await d("notes.resolve", { noteId: note.id, reply: "Logo scaled 1.4x" });
  ok((await d("notes.list", { status: "open" })).length === 0, "note resolved");

  // ---- URL import (data:) and raw ffmpeg ----
  const b64 = fs.readFileSync(png).toString("base64");
  const imp = await d("media.importUrl", { url: `data:image/png;base64,${b64}`, name: "dataphoto" });
  ok(imp.added.length === 1 && imp.added[0].kind === "image" && imp.files[0].includes("studio.assets"), `data: URL downloaded next to the project (${path.basename(imp.files[0])})`);
  const ffr = await d("tools.ffmpeg", { args: ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "tone.wav"], import: true });
  ok(ffr.code === 0 && ffr.outputs.some((o) => o.endsWith("tone.wav")) && ffr.imported.length === 1, "tools.ffmpeg ran and imported its output");

  // ---- music: beats + beat-synced montage ----
  const [music] = await d("media.import", { paths: [path.join(here, "media/music.mp3")] });
  const beats = await d("media.beats", { mediaId: music.id });
  ok(beats.bpm > 50 && beats.bpm < 220 && beats.beats.length > 4 && beats.beats.every((b, i) => i === 0 || b > beats.beats[i - 1]), `beats analysed: ${beats.bpm} BPM, ${beats.beats.length} beats, ${beats.downbeats.length} downbeats`);
  const [bars] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  await d("project.new", { name: "Montage", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "montage.gargona") });
  const [m2, b2, p2] = await d("media.import", { paths: [path.join(here, "media/music.mp3"), path.join(here, "media/bars_noaudio.mp4"), png] });
  const mont = await d("montage.beatSync", { musicMediaId: m2.id, mediaIds: [b2.id, p2.id], beatsPerCut: 2, duration: 8 });
  ok(mont.cuts >= 2 && Math.abs(mont.duration - 8) < 0.01, `montage: ${mont.cuts} cuts at ${mont.bpm} BPM over ${mont.duration}s`);
  const pj = engine.project;
  const v1 = pj.tracks.find((t) => t.kind === "video");
  const cutTimes = v1.clips.map((c) => c.start);
  ok(v1.clips.length === mont.cuts && cutTimes.every((t, i) => i === 0 || t > cutTimes[i - 1]), "montage clips laid in order");
  ok(pj.tracks.some((t) => t.name === "Music" && t.clips.length === 1), "music placed on Music track");

  // ---- storyboard ----
  await d("project.new", { name: "Board", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "board.gargona") });
  const [sp, sm, ss] = await d("media.import", { paths: [png, path.join(here, "media/music.mp3"), path.join(here, "media/speech.wav")] });
  await d("storyboard.set", {
    brief: "Test story",
    format: "16:9",
    shots: [
      { title: "Music bed", kind: "music", mediaId: sm.id },
      { title: "Title card", kind: "text", prompt: "HELLO", duration: 2 },
      { title: "Hero photo", kind: "image", mediaId: sp.id, duration: 3 },
      { title: "Voice line", kind: "voice", mediaId: ss.id },
      { title: "Missing b-roll", kind: "video", duration: 2 },
    ],
  });
  const asm = await d("storyboard.assemble", {});
  ok(asm.warnings.some((w) => /Voice line/.test(w)), `assemble warns that the voice outlasts the visuals (${asm.warnings[0]})`);
  ok(asm.placed.length === 4 && asm.missing.length === 1 && Math.abs(asm.duration - 7) < 0.01, `assemble placed ${asm.placed.length}, missing ${asm.missing.join(",")}, duration ${asm.duration}`);
  const board = await d("storyboard.get");
  ok(board.shots.filter((s) => s.status === "placed").length === 4, "shots marked placed");
  const music2 = engine.project.tracks.find((t) => t.name === "Music");
  ok(music2 && music2.duck === true && Math.abs(music2.clips[0].duration - 7) < 0.01, "music spans the story on a ducked track");
  const asm2 = await d("storyboard.assemble", {});
  const clipCount = engine.project.tracks.reduce((n, t) => n + t.clips.length, 0);
  ok(asm2.placed.length === 4 && clipCount === 4, `re-assemble replaces previous placement (${clipCount} clips)`);
  await d("history.undo");
  ok(engine.project.storyboard.shots.length === 5, "undo keeps the storyboard document intact");

  // ---- export with ducking + loudness ----
  const out = path.join(tmp, "board.mp4");
  const st = await waitJob(await d("export.start", { outputPath: out, preset: "fast", loudness: -14 }));
  ok(st.status === "done", `export with ducking + loudness (${st.status} ${st.error || ""})`);
  if (st.status === "done") {
    const r = spawnSync(FF, ["-hide_banner", "-nostats", "-i", out, "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { encoding: "utf8" });
    const m = (r.stderr || "").match(/I:\s+(-?[\d.]+) LUFS/);
    const lufs = m ? Number(m[1]) : NaN;
    ok(Math.abs(lufs + 14) < 1.5, `integrated loudness ≈ -14 LUFS (${lufs})`);
    const tlEnd = engine.project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
    ok(Math.abs(probeDur(out) - tlEnd) < 0.3, `export length ≈ timeline ${tlEnd.toFixed(2)} s (${probeDur(out).toFixed(2)})`);
  }

  // ---- captions from transcript ----
  await d("project.new", { name: "Captions", width: 1280, height: 720, fps: 30 });
  const [speech] = await d("media.import", { paths: [path.join(here, "media/speech.wav")] });
  await d("timeline.addClip", { mediaId: speech.id });
  let haveStt = true;
  try {
    await d("media.transcribe", { mediaId: speech.id, model: "tiny", language: "en" });
  } catch (e) {
    haveStt = false;
    console.log(`  (skipping captions: ${e.message})`);
  }
  if (haveStt) {
    const cap = await d("captions.generate", { style: "clips", maxWords: 3 });
    const ct = engine.project.tracks.find((t) => t.name === "Captions");
    ok(cap.phrases > 2 && ct && ct.clips.length === cap.phrases && ct.clips.every((c) => c.text.content.split(" ").length <= 3), `captions as clips: ${cap.phrases} phrases`);
    const capm = await d("captions.generate", { style: "motion", params: { animation: "karaoke" } });
    const cm = engine.project.media.find((m) => m.id === capm.mediaId);
    ok(cm && cm.kind === "motion" && cm.motion.template === "captions" && cm.motion.params.phrases.length === capm.phrases, "captions as a motion composition with word timings");
  }

  // ---- motion in headless mode ----
  const tpl = await d("motion.templates");
  ok(tpl.length >= 10 && tpl.every((t) => t.id && t.params), `templates readable (${tpl.length})`);
  const mc = await d("motion.fromTemplate", { template: "kinetic-title", params: { text: "HELLO" }, start: 0 });
  ok(mc.media.kind === "motion" && mc.clip && mc.preview && /not running|unavailable/.test(mc.preview.note || ""), "motion created headless (preview explains it needs the app)");
  const mu = await d("motion.update", { mediaId: mc.media.id, edits: [{ find: "no such text in the template", replace: "x" }] }).catch((e) => e);
  ok(mu instanceof Error && /not found/.test(mu.message), "motion.update reports edits that do not match");
  const mu2 = await d("motion.update", { mediaId: mc.media.id, edits: [{ find: "Kinetic title", replace: "Kinetic headline" }], params: { subtitle: "v2" } });
  ok(mu2.media.motion.version === 2 && /\.v2\.html$/.test(mu2.media.path) && mu2.media.motion.params.text === "HELLO" && mu2.media.motion.params.subtitle === "v2", "motion.update writes a new version and merges params");
  await d("history.undo");
  ok(/\.v1\.html$/.test(engine.media(mc.media.id).path), "undo brings back the previous composition version");
  const lookErr = await d("timeline.look", { time: 0.5 }).catch((e) => e);
  ok(lookErr instanceof Error && /Gargona app/.test(lookErr.message), "rendering motion headless fails with a clear message");

  const guide = await d("guide.get", { topic: "motion-design" });
  ok(/Motion design in Gargona/.test(guide), "guides served from skills folder");
} catch (e) {
  console.error(e);
  fails++;
}
console.log(fails ? `\n${fails} STUDIO CHECK(S) FAILED` : "\nALL STUDIO TESTS PASSED");
console.log(`artifacts: ${tmp}`);
engine.shutdown();
process.exit(fails ? 1 : 0);
