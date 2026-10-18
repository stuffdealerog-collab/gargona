// reviewMedia robustness and provenance (plan 18 E1.2, review of stream s4-judge): a long 1080p file
// is reviewed without decoding it into memory; a still at the end is critical only in a generation
// (17 §4.7, §8.1) and a question elsewhere, never auto-fixed then; a failing pass goes to `skipped`
// with the reason "error" instead of losing the report; odd file names are not read as options;
// per-clip loudness from one frame log agrees with FFmpeg; Т2 judges the phase of all cuts;
// a flash finding ends where the flashing ends. Synthetic media made here with FFmpeg (OS temp).
//   node test/craft-media.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadCraft } from "./fixtures/craft/build.mjs";

const core = loadCraft("core/index.js");
const { reviewMedia } = loadCraft("signals/review.js");
const media = loadCraft("signals/media.js");
const audio = loadCraft("signals/audio.js");
const video = loadCraft("signals/video.js");
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-media-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const ff = (args) => {
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
};
const fixed = { createdAt: "2026-10-18T00:00:00.000Z" };
const valid = (r) => core.validateReport(r);

try {
  // ---------------------------------------------------------------- a long 1080p file
  const long = path.join(tmp, "long-1080p.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30:duration=42", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=42", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "32", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", long]);
  const t0 = Date.now();
  const heap0 = process.memoryUsage().rss;
  const lr = await reviewMedia(long, { origin: null, ...fixed });
  const secs = (Date.now() - t0) / 1000;
  ok(valid(lr).ok && !lr.skipped.some((s) => s.reason === "error"), `a 42 s 1080p file is reviewed whole in ${secs.toFixed(0)} s (no pass failed: ${lr.skipped.map((s) => `${s.code}:${s.reason}`).join(", ") || "—"})`);
  ok(["K10.soft-upscale", "M12.banding", "D1.black-frames", "Z6.clipping"].every((c) => lr.engine.detectors.some((d) => d.id === c)), "the full-size checks ran on sampled frames, the per-frame checks on the stream");
  ok(process.memoryUsage().rss - heap0 < 600e6, `memory stays bounded (+${((process.memoryUsage().rss - heap0) / 1e6).toFixed(0)} MB; one 1080p decode of the whole file would be 2.6 GB)`);
  const d = await video.scanDetail(long, { width: 1920, height: 1080 }, { total: 42 * 30 });
  ok(d.sampled === 8, `scanDetail takes 8 frames spread over the file (${d.sampled})`);

  // ---------------------------------------------------------------- a still at the end: provenance decides
  const hold = path.join(tmp, "hold.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=4", "-filter_complex", "[0:v]tpad=stop_mode=clone:stop_duration=1[v]", "-map", "[v]", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "4", hold]);
  const d2 = (r) => r.findings.filter((f) => f.code === "D2.frozen-frames");
  const gen = await reviewMedia(hold, { origin: "generated", ...fixed });
  ok(d2(gen).length === 1 && d2(gen)[0].severity === "critical" && d2(gen)[0].fixes.some((f) => f.auto) && gen.gates[0].status === "fail", "generation: a frozen tail is a critical defect with an automatic fix (17 §8.1)");
  for (const origin of ["motion", "live", "imported", null]) {
    const r = await reviewMedia(hold, { origin, ...fixed });
    const f = d2(r)[0];
    ok(valid(r).ok && f && f.severity === "question" && !f.fixes.some((x) => x.auto) && r.gates[0].status === "pass", `${origin ?? "unknown origin"}: the same still is a question (may be intended), no auto-fix, the gate passes`);
  }
  ok(core.severityFor("D1.black-frames", "tts") === null && core.severityFor("D1.black-frames", null) === "question", "D1 does not apply to a synthesized voice; unknown origin asks");

  // ---------------------------------------------------------------- a pass that fails is skipped, not fatal
  const broken = await reviewMedia(hold, { origin: "live", ffmpeg: path.join(tmp, "no-such-ffmpeg.exe"), ffprobe: process.env.GARGONA_FFPROBE || "ffprobe", ...fixed });
  const errs = broken.skipped.filter((s) => s.reason === "error").map((s) => s.code);
  ok(valid(broken).ok && errs.includes("D1.black-frames") && errs.includes("Z6.clipping") && !broken.findings.length, `every pass that cannot run is listed as skipped: error (${errs.length} codes), the report stays valid`);

  // ---------------------------------------------------------------- odd file names
  const odd = path.join(tmp, "-i concat.mp4");
  fs.copyFileSync(hold, odd);
  const cwd = process.cwd();
  process.chdir(tmp);
  try {
    const r = await reviewMedia("-i concat.mp4", { origin: "live", ...fixed });
    ok(valid(r).ok && r.target.duration > 3.9 && !r.skipped.some((s) => s.reason === "error"), "a file named «-i concat.mp4» is read as a file (file: protocol, absolute path), not as options");
  } finally {
    process.chdir(cwd);
  }
  ok(media.input("x.mp4") === "file:" + path.resolve("x.mp4"), "inputs go to FFmpeg as file:<absolute path>");

  // ---------------------------------------------------------------- per-clip loudness from one frame log
  const two = path.join(tmp, "two-levels.wav");
  ff(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6", "-af", "volume=enable='gte(t,3)':volume=-9dB", two]);
  const whole = await media.loudness(two);
  const a1 = media.integratedOf(whole.frames, 0, 3);
  const a2 = media.integratedOf(whole.frames, 3, 6);
  const s1 = (await media.loudness(two, { start: 0, end: 3 })).integrated;
  const s2 = (await media.loudness(two, { start: 3, end: 6 })).integrated;
  ok(Math.abs(a1 - s1) < 0.5 && Math.abs(a2 - s2) < 0.5 && Math.abs(a1 - a2 - 9) < 0.6, `clip loudness from the file's frame log matches FFmpeg per clip (${a1.toFixed(1)} / ${s1.toFixed(1)}, ${a2.toFixed(1)} / ${s2.toFixed(1)} LUFS)`);

  // ---------------------------------------------------------------- З7: one click seen from two cuts is one finding
  {
    const rate = 48000;
    const s = new Float32Array(rate * 2);
    const at = Math.round(1.03 * rate);
    for (let i = 0; i < s.length; i++) s[i] = i < at ? 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate) : 0.25 * Math.cos((2 * Math.PI * 330 * (i - at)) / rate) * (Math.sin((2 * Math.PI * 220 * at) / rate) >= 0 ? -1 : 1);
    const two = audio.clicksAt(s, rate, [1.06, 1.0]);
    const one = audio.clicksAt(s, rate, [1.0]);
    ok(two.length === 1 && one.length === 1 && Math.abs(two[0].time[0] + 0.005 - 1.03) < 0.001, `З7: two cuts 60 ms apart around one splice report it once (${two.length} finding(s), at ${two[0]?.time[0]?.toFixed(3)} s)`);
  }

  // ---------------------------------------------------------------- Т2: the phase of all cuts
  const beatsAt = Array.from({ length: 11 }, (_, k) => k * 0.5);
  const onBeat = [1, 1.5, 2.5, 3, 3.5, 4.5];
  const late = audio.cutsAgainstBeat(onBeat.map((c) => c + 6 / 30), beatsAt, 30);
  ok(late && late.offBeat.length === 1 && /позже/.test(late.offBeat[0].measured) && !late.everyBeat.length, "Т2: every cut 6 frames late is a pattern (cut-off-beat)");
  const oneLate = audio.cutsAgainstBeat(onBeat.map((c, i) => (i === 3 ? c + 6 / 30 : c)), beatsAt, 30);
  ok(oneLate && !oneLate.offBeat.length && !oneLate.everyBeat.length, "Т2: one late cut among cuts on the beat is a decision, not a finding");
  const early = audio.cutsAgainstBeat(onBeat.map((c) => c - 2 / 30), beatsAt, 30);
  ok(early && !early.offBeat.length, "Т2: cuts 2 frames before the beat are craft (17 §5.6)");
  const every = audio.cutsAgainstBeat([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5], beatsAt, 30);
  ok(every && every.everyBeat.length === 1 && every.everyBeat[0].value === 9, "Т2: a cut on every beat for 9 beats is mechanical (cut-every-beat)");
  ok(audio.cutsAgainstBeat([1, 2], beatsAt, 30) === null, "Т2: under 5 cuts there is no phase to judge (no input)");
  ok(core.appliesTo("T2.cut-off-beat", "imported") === "no", "Т2 is off for external videos (no source separation, 17 §5.6)");

  // ---------------------------------------------------------------- D3: the flashing stretch, not up to the last bright cut
  const N = 30 * 45;
  const mean = new Float64Array(N).fill(100);
  for (let i = 30; i < 60; i++) mean[i] = Math.floor((i - 30) / 3) % 2 ? 220 : 40; // 5 Hz flashing 1–2 s
  for (let i = 1200; i < N; i++) mean[i] = 200; // one bright cut at 40 s
  const scan = { fps: 30, count: N, width: 2, height: 2, mean, std: new Float64Array(N).fill(20), dark: new Float64Array(N), diff: new Float64Array(N), red: new Float64Array(N), bars: { top: 0, bottom: 0, left: 0, right: 0 } };
  const fl = video.flashes(scan);
  ok(fl.length === 1 && fl[0].time[0] >= 0.9 && fl[0].time[1] <= 2.1, `D3: the finding covers the flashing second only (${fl[0] && fl[0].time.map((x) => x.toFixed(2)).join("–")} s, not up to 40 s)`);

  // ---------------------------------------------------------------- Ис8 needs a voice
  const music = path.join(tmp, "music-cut.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=6", "-f", "lavfi", "-i", "aevalsrc='0.1*sin(2*PI*220*t)+0.08*sin(2*PI*330*t)':s=48000:d=6", "-filter_complex", "[1:a]volume=enable='gte(t,3)':volume=8dB[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", music]);
  const mr = await reviewMedia(music, { origin: "live", cuts: [3], ...fixed });
  ok(!mr.findings.some((f) => f.code.startsWith("IS8")) && mr.skipped.some((s) => s.code === "IS8.level-jump" && s.reason === "no-input"), "Ис8: music louder after a cut is not a voice level jump (skipped: no speech heard)");
  const vr = await reviewMedia(music, { origin: "live", cuts: [3], voice: [[0, 6]], ...fixed });
  ok(vr.findings.some((f) => f.code === "IS8.level-jump"), "…while a transcript that says there is a voice makes it one");
} catch (e) {
  ok(false, e.stack || e.message);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nall media review checks passed");
process.exit(failures ? 1 : 0);
