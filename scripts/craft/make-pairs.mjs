// Minimal pairs for «Взгляд мастера» (17 §10.1, §13; plan 18 E1.5): the same clip with and without
// exactly one defect, built locally from synthetic sources (FFmpeg lavfi, flite speech, HTML motion
// compositions, subtitle text). Free labels without noise: each detector must flag the defect side
// and stay silent on the clean side. Controls are pairs whose second side is a legitimate variant
// (a cut 2 frames before the beat, an entrance from off-screen, a URL with an apostrophe).
//
//   node scripts/craft/make-pairs.mjs [--out test/fixtures/craft/pairs] [--only D1-01,Z6-02] [--force] [--list] [--clean]
//   node scripts/craft/make-pairs.mjs --extended 60 [--codes D1,D2,Z6,N3,M8,N1] [--seed 1] [--held-out-ok S]
//
// Writes <out>/<id>/{clean,defect}.{mp4,html,srt} and the manifest test/fixtures/craft/pairs.json
// (deterministic: the same content on every run). Media are not committed (.gitignore); the manifest is.
// --extended N: N seeded random variants per code family (bases, positions, lengths, levels, platforms,
// words) for the stage-0 acceptance count (≥ 60 pairs per code, 17 §13), into <os temp>/gargona-craft-pairs-ext/
// with its own manifest there (about 1.5 GB at N = 60: kept out of the repository folder). --seed S mixes
// S into every family's seed: seed 0 (the default) is the set the thresholds were tuned on, any other
// seed gives a held-out set nobody looked at (<os temp>/gargona-craft-pairs-ext-s<S>/). A seed not in
// NOT_HELD_OUT (src/craft/core/accuracy.ts) is single-use: built only with --held-out-ok <S> (or
// GARGONA_HELD_OUT_OK=<S>; test/craft-pairs.mjs passes it on once it was named there), otherwise exit 2.
// A pair is rebuilt when its definition changes (a stamp next to its files), so old media never pass
// for a new definition.
// FFmpeg: GARGONA_FFMPEG or ffmpeg on PATH. Nothing leaves the machine.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const EXTENDED = flag("--extended") ? Math.max(1, Number(value("--extended", 60)) || 60) : 0;
const SEED = Math.max(0, Math.floor(Number(value("--seed", 0)) || 0));
// spent seeds as the source lists them (no build needed here); 0–3 when the list cannot be read
const SPENT = (() => {
  try {
    const m = /export const NOT_HELD_OUT = \[([\d,\s]*)\]/.exec(fs.readFileSync(path.join(root, "src", "craft", "core", "accuracy.ts"), "utf8"));
    if (m) return m[1].split(",").map((x) => Number(x.trim())).filter(Number.isFinite);
  } catch {}
  return [0, 1, 2, 3];
})();
if (EXTENDED && !SPENT.includes(SEED) && String(value("--held-out-ok", process.env.GARGONA_HELD_OUT_OK ?? "")).trim() !== String(SEED)) {
  console.error(`seed ${SEED} is held out (spent: ${SPENT.join(", ")}) and single-use: build it only with --held-out-ok ${SEED} (G4, after the owner's «да»)`);
  process.exit(2);
}
const CODES = value("--codes", "") ? new Set(value("--codes", "").split(",")) : null;
const OUT = path.resolve(value("--out", EXTENDED ? path.join(os.tmpdir(), `gargona-craft-pairs-ext${SEED ? `-s${SEED}` : ""}`) : path.join(root, "test", "fixtures", "craft", "pairs")));
const MANIFEST = EXTENDED ? path.join(OUT, "manifest.json") : path.join(root, "test", "fixtures", "craft", "pairs.json");
const ONLY = value("--only", "") ? new Set(value("--only", "").split(",")) : null;
const FORCE = flag("--force");
const CLEAN = flag("--clean");
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
export const GENERATOR = "make-pairs/3";

const FPS = 30;
const LAND = [640, 360];
const VERT = [360, 640];

// ---------------------------------------------------------------- sources
// Every base moves on every frame (a still base would look frozen) and has no black border.
const VIDEO = {
  pattern: (w, h, d) => `testsrc2=size=${w}x${h}:rate=${FPS}:duration=${d}`,
  fractal: (w, h, d) => `mandelbrot=size=${w}x${h}:rate=${FPS}:start_scale=2.2:end_scale=0.9:end_pts=${d * FPS}:inner=mincol:outer=normalized_iteration_count,trim=duration=${d}`,
  life: (w, h, d) => `life=size=${w / 4}x${h / 4}:rate=${FPS}:ratio=0.35:seed=7:death_color=#26384a:life_color=#f0c050:mold=0,scale=${w}:${h}:flags=neighbor,trim=duration=${d}`,
  // gradients picks random colors unless they are given; drawbox places its box once, overlay moves it per frame
  scene: (w, h, d) =>
    `gradients=size=${w}x${h}:rate=${FPS}:c0=0x2a6f97:c1=0xe0b050:nb_colors=2:speed=0.03:seed=5:duration=${d}[g];` +
    `color=c=white:s=${Math.round(w / 8)}x${Math.round(w / 8)}:r=${FPS}:d=${d}[b];[g][b]overlay=x='mod(t*${Math.round(w / 3)},${w})':y=${Math.round(h / 3)}`,
};
const BASES = Object.keys(VIDEO);
const MUSIC = (d, gain = 1) =>
  `aevalsrc='${gain}*(0.12*sin(2*PI*220*t)+0.09*sin(2*PI*277.18*t)+0.07*sin(2*PI*329.63*t)+0.04*sin(2*PI*440*t)*(0.6+0.4*sin(2*PI*2*t)))':s=48000:d=${d}`;
const CLICKS = (d, bpm = 120) => `aevalsrc='0.45*sin(2*PI*1200*t)*exp(-60*mod(t,${60 / bpm}))+0.06*sin(2*PI*110*t)':s=48000:d=${d}`;
const SPEECH_TEXT = [
  "This is a short test of the craft review. It has pauses, and then it keeps speaking for a while.",
  "A second voice clip follows the cut. The level should match the first one closely.",
  "Every frame tells the viewer something. Sound carries the story when the picture rests.",
];

/** While a recipe is taken, FFmpeg calls are written down instead of run (see recipe()). */
let recording = null;
function ff(argv, what) {
  if (recording) {
    recording.push(argv.join(" "));
    return { status: 0, stderr: "" };
  }
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", ...argv], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${what}):\n${r.stderr}\n${argv.join(" ")}`);
  return r;
}
function maxVolume(file) {
  const r = spawnSync(FF, ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  const m = /max_volume:\s*(-?[\d.]+) dB/.exec(r.stderr || "");
  return m ? Number(m[1]) : 0;
}
/** Speech (flite) at a fixed sample peak over a quiet room tone, 48 kHz mono WAV, cached. */
function speech(k, peakDb, d) {
  const dir = path.join(OUT, "_src");
  fs.mkdirSync(dir, { recursive: true });
  const raw = path.join(dir, `speech-${k}-raw.wav`);
  const out = path.join(dir, `speech-${k}-${peakDb}-${d}.wav`);
  // a recipe needs the name only: the name says what the source is
  if (recording || (fs.existsSync(out) && !FORCE)) return out;
  if (!fs.existsSync(raw) || FORCE) atomically(raw, (tmp) => ff(["-f", "lavfi", "-i", `flite=text='${SPEECH_TEXT[k]}':voice=slt`, "-af", "aresample=48000", "-ac", "1", tmp], "flite"));
  const gain = peakDb - maxVolume(raw);
  atomically(out, (tmp) =>
    ff(
      [
        "-i", raw,
        "-f", "lavfi", "-i", `anoisesrc=color=pink:amplitude=0.0012:seed=${11 + k}:sample_rate=48000:duration=${d}`,
        "-filter_complex", `[0:a]volume=${gain.toFixed(2)}dB,apad=whole_dur=${d},atrim=0:${d}[s];[1:a]atrim=0:${d}[n];[s][n]amix=inputs=2:duration=first:normalize=0[a]`,
        "-map", "[a]", "-ac", "1", "-ar", "48000", tmp,
      ],
      "speech",
    ),
  );
  return out;
}
/**
 * A shared source written under a temporary name and renamed into place: generators running side by
 * side (--shard) never read a half-written file. When another one got there first, its file stays.
 */
function atomically(file, write, o = {}) {
  const tmp = `${file}.${process.pid}.tmp${path.extname(file)}`;
  write(tmp);
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // a reader holding the old file open (Windows): retry a few times when replacing, else keep theirs
      if (o.replace && attempt < 20 && (e.code === "EPERM" || e.code === "EBUSY" || e.code === "EACCES")) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        continue;
      }
      fs.rmSync(tmp, { force: true });
      if (!fs.existsSync(file)) throw e;
      return;
    }
  }
}

const ENC_V = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS)];
const ENC_A = ["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "1"];
/** One clip: inputs (lavfi strings or files), a filter graph producing [v] and [a]. */
function encode(out, { inputs, graph, d, video = ENC_V }) {
  const argv = [];
  for (const i of inputs) {
    if (i.file) argv.push("-i", i.file);
    else argv.push("-f", "lavfi", "-i", i);
  }
  argv.push("-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-t", String(d), ...video, ...ENC_A, "-movflags", "+faststart", out);
  ff(argv, path.relative(root, out));
}

// ---------------------------------------------------------------- pairs
const pairs = [];
const pad2 = (n) => String(n).padStart(2, "0");
const sec = (n) => Math.round((n / FPS) * 1000) / 1000;
function add(p) {
  pairs.push(p);
}
function videoPair(id, code, title, o) {
  const [w, h] = o.size || LAND;
  const d = o.d || 3;
  const v = (b) => VIDEO[b](w, h, d);
  add({
    id, code, kind: "video", origin: o.origin || "generated", title, control: !!o.control,
    params: { base: o.base, size: [w, h], duration: d, ...(o.params || {}) },
    context: o.context || {},
    expected: { clean: [], defect: o.control ? [] : [{ code, time: o.time }] },
    build: (side, file) => encode(file, { inputs: o.inputs ? o.inputs(side, v) : [v(o.base), o.audio || MUSIC(d)], graph: o.graph(side), d, video: o.video }),
  });
}

// D1 black frames: a run of black frames inside a moving clip (§8.1 critical list).
[[45, 1], [40, 3], [30, 10], [0, 6]].forEach(([s, n], i) => {
  const e = s + n - 1;
  videoPair(`D1-${pad2(i + 1)}`, "D1.black-frames", `${n} black frame(s) ${s ? `from frame ${s}` : "at the start"}`, {
    base: BASES[i % 4], params: { first: s, frames: n }, time: [sec(s), sec(e + 1)],
    graph: (side) => `[0:v]${side === "defect" ? `drawbox=enable='between(n,${s},${e})':x=0:y=0:w=iw:h=ih:color=black:t=fill` : "null"}[v];[1:a]anull[a]`,
  });
});
// D2 frozen frames: the picture stops while time goes on.
[[40, 8], [30, 15], [20, 30], [70, 20]].forEach(([s, n], i) => {
  const e = s + n - 1;
  videoPair(`D2-${pad2(i + 1)}`, "D2.frozen-frames", `${n} frozen frames from frame ${s}`, {
    base: BASES[(i + 1) % 4], params: { first: s, frames: n }, time: [sec(s), sec(e + 1)],
    graph: (side) => (side === "defect" ? `[0:v]split[x][y];[x][y]freezeframes=first=${s}:last=${e}:replace=${s}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
  });
});
// Controls for D1 and D2 (17 §4.7: critical only «вне намерения»): a dip to black in the middle of a
// generated clip is a transition the detector must recognise; a still at the end is a decision for
// material other than a generation, asked as a question (counted as nothing here).
videoPair("D1-C1", "D1.black-frames", "dip to black in the middle (fade out, 5 black frames, fade in): a transition", {
  base: "scene", control: true, params: { fade: 0.37 },
  graph: (side) => (side === "defect" ? `[0:v]split[a][b];[a]trim=0:1.5,setpts=PTS-STARTPTS,fade=t=out:st=1.0:d=0.37[x];[b]trim=1.5:3,setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.37[y];[x][y]concat=n=2:v=1:a=0[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
videoPair("D2-C1", "D2.frozen-frames", "motion: the title holds for the last second (a decision: question, not a defect)", {
  base: "scene", origin: "motion", control: true, params: { hold: 1 },
  graph: (side) => (side === "defect" ? `[0:v]trim=0:2,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
videoPair("D2-C2", "D2.frozen-frames", "live edit ending on a freeze frame for 1 s (a decision: question, not a defect)", {
  base: "fractal", origin: "live", control: true, params: { hold: 1 },
  graph: (side) => (side === "defect" ? `[0:v]trim=0:2,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
// D3 flashing: full-frame luminance flashes faster than 3 per second (photosensitivity rule).
[[5, "white"], [8, "white"], [10, "white"], [6, "red"]].forEach(([hz, color], i) => {
  videoPair(`D3-${pad2(i + 1)}`, "D3.flashing", `${hz} Hz ${color} flashes for 1 s`, {
    base: BASES[(i + 2) % 4], params: { hz, color }, time: [1, 2],
    graph: (side) => `[0:v]${side === "defect" ? `drawbox=enable='between(t,1,2)*lt(mod(t*${hz},1),0.5)':x=0:y=0:w=iw:h=ih:color=${color}:t=fill` : "null"}[v];[1:a]anull[a]`,
  });
});
// Z6 clipping and true peak.
[
  ["music", 12, [1, 2], "clipping", "music pushed 12 dB into hard clipping for 1 s", 1],
  ["music", 6, [0.5, 2.5], "clipping", "louder music pushed 6 dB into hard clipping for 2 s", 2],
  ["speech", 14, [0, 6], "clipping", "speech clipped all through", 1],
  ["music", 10.5, [0, 3], "true-peak", "music at about −0.3 dBFS sample peak (true peak over −1 dBTP), no clipping", 1],
].forEach(([src, gain, time, slug, title, level], i) => {
  const d = src === "speech" ? 6 : 3;
  const enable = slug === "true-peak" ? "" : `enable='between(t,${time[0]},${time[1]})':`;
  add({
    id: `Z6-${pad2(i + 1)}`, code: `Z6.${slug}`, kind: "video", origin: "live", title, control: false,
    params: { base: BASES[i % 4], source: src, level, gainDb: gain, size: LAND, duration: d },
    context: {},
    expected: { clean: [], defect: [{ code: `Z6.${slug}`, time }] },
    build: (side, file) =>
      encode(file, {
        d,
        inputs: [VIDEO[BASES[i % 4]](...LAND, d), src === "speech" ? { file: speech(0, -9, d) } : MUSIC(d, level)],
        graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=${enable}volume=${gain}dB,asoftclip=type=hard` : "anull"}[a]`,
      }),
  });
});
// Z4 loudness jumps: a stretch far louder than the rest (short form: max momentary vs integrated, §4.5).
[
  ["music", 11, [2.5, 4], "music 11 dB louder for 1.5 s"],
  ["speech", 11, [2, 3.5], "speech 11 dB louder for 1.5 s"],
  ["music", 14, [3, 3.5], "a 0.5 s burst 14 dB over the bed"],
  ["speech", 12, [4, 6], "the last 2 s of speech 12 dB louder"],
].forEach(([src, gain, time, title], i) => {
  const d = 6;
  add({
    id: `Z4-${pad2(i + 1)}`, code: "Z4.loudness-jump", kind: "video", origin: "live", title, control: false,
    params: { base: BASES[(i + 1) % 4], source: src, gainDb: gain, size: LAND, duration: d },
    context: {},
    expected: { clean: [], defect: [{ code: "Z4.loudness-jump", time }] },
    build: (side, file) =>
      encode(file, {
        d,
        inputs: [VIDEO[BASES[(i + 1) % 4]](...LAND, d), src === "speech" ? { file: speech(0, -20, d) } : MUSIC(d, 0.3)],
        graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=enable='between(t,${time[0]},${time[1]})':volume=${gain}dB` : "anull"}[a]`,
      }),
  });
});
// IS8 voice level jump between two clips (live footage): the second clip quieter or louder.
[[-9, "second clip 9 dB quieter"], [6, "second clip 6 dB louder"], [-12, "second clip 12 dB quieter"]].forEach(([diff, title], i) => {
  const d = 6;
  add({
    id: `IS8-${pad2(i + 1)}`, code: "IS8.level-jump", kind: "video", origin: "live", title, control: false,
    params: { bases: [BASES[i % 4], BASES[(i + 1) % 4]], diffDb: diff, size: LAND, duration: d },
    context: { cuts: [3] },
    expected: { clean: [], defect: [{ code: "IS8.level-jump", time: [3, 6] }] },
    build: (side, file) =>
      encode(file, {
        d,
        inputs: [VIDEO[BASES[i % 4]](...LAND, 3), VIDEO[BASES[(i + 1) % 4]](...LAND, 3), { file: speech(0, -12, 3) }, { file: speech(1, side === "defect" ? -12 + diff : -12, 3) }],
        // the sound is crossfaded over 15 ms at the cut: only the level differs, no click on either side
        graph: `[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a]acrossfade=d=0.015:c1=tri:c2=tri,apad=whole_dur=${d}[a]`,
      }),
  });
});
// IS8 control: music, a quiet verse cut to a chorus 5 dB louder. Not a voice level (no speech): Ис8
// stays out, and 5 dB is under the З4 peak rule.
add({
  id: "IS8-C1", code: "IS8.level-jump", kind: "video", origin: "live", title: "music: verse cut to a chorus 5 dB louder (no voice: not a level jump of a voice)", control: true,
  params: { bases: ["pattern", "life"], diffDb: 5, size: LAND, duration: 6 },
  context: { cuts: [3] },
  expected: { clean: [], defect: [] },
  build: (side, file) =>
    // two clips of music crossfaded over 15 ms at the cut (a gain step mid-wave would be a click)
    encode(file, { d: 6, inputs: [VIDEO.pattern(...LAND, 3), VIDEO.life(...LAND, 3), MUSIC(3, 0.3), MUSIC(3, side === "defect" ? r2(0.3 * 10 ** (5 / 20)) : 0.3)], graph: `[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a]acrossfade=d=0.015:c1=tri:c2=tri,apad=whole_dur=6[a]` }),
});
// Z7 clicks at cuts: continuous sound spliced without a crossfade (a jump in the waveform).
[
  ["0.3*sin(2*PI*220*t)", "0.3*sin(2*PI*330*t+PI/2)", "tone 220 → 330 Hz spliced at the peak"],
  ["0.25*(sin(2*PI*196*t)+0.5*sin(2*PI*293.66*t))", "0.25*(cos(2*PI*246.94*t)+0.5*cos(2*PI*369.99*t))", "chord change spliced mid-wave"],
  ["0.2*sin(2*PI*110*t)+0.1*sin(2*PI*880*t)", "-0.2*cos(2*PI*110*t)", "bass line flips at the cut"],
  ["0.3*cos(2*PI*150*t)", "0", "sound stops dead at the cut"],
].forEach(([a, b, title], i) => {
  const d = 6, cut = 3;
  const hard = `if(lt(t,${cut}),${a},${b})`;
  const soft = `(1-clip((t-${cut})/0.015,0,1))*(${a})+clip((t-${cut})/0.015,0,1)*(${b})`;
  add({
    id: `Z7-${pad2(i + 1)}`, code: "Z7.click-at-cut", kind: "video", origin: "live", title, control: false,
    params: { base: BASES[(i + 2) % 4], size: LAND, duration: d, crossfadeMs: 15 },
    context: { cuts: [cut] },
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [cut - 0.02, cut + 0.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO[BASES[(i + 2) % 4]](...LAND, d), `aevalsrc='${side === "defect" ? hard : soft}':s=48000:d=${d}`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
});
// Z7 (E1.8): the splice off the cut time the project knows — a frame-quantized cut, a one-frame L or J cut,
// a codec's offset (CLICK_WINDOW_MS) — and cuts the review finds in the picture. The tone after the splice
// starts at its crest against the wave before it (a jump of at least its amplitude); the clean side
// crossfades the same splice over 15 ms.
/** A 0.25-amplitude tone of `f` Hz from `s` on that starts at the crest opposite to the sound before it there (`aAt`). */
const splice = (aAt, f, s) => `0.25*sin(2*PI*${f}*(t-${s})${aAt >= 0 ? "-" : "+"}PI/2)`;
const spliced = (a, b, s, hard) => (hard ? `if(lt(t,${s}),${a},${b})` : `(1-clip((t-${s})/0.015,0,1))*(${a})+clip((t-${s})/0.015,0,1)*(${b})`);
[
  [220, 330, 0.012, "tone spliced 12 ms after the cut"],
  [196, 262, -0.02, "tone spliced 20 ms before the cut"],
  [247, 370, 0.033, "audio cut one frame after the picture (an L cut by a frame)"],
  [175, 233, -0.033, "audio cut one frame before the picture (a J cut by a frame)"],
  [208, 311, 0.038, "tone spliced 38 ms after the cut"],
].forEach(([fa, fb, off, title], i) => {
  const d = 6, cut = 3, s = Math.round((cut + off) * 1000) / 1000;
  const a = `0.3*sin(2*PI*${fa}*t)`;
  const b = splice(0.3 * Math.sin(2 * Math.PI * fa * s), fb, s);
  const base = BASES[(i + 1) % 4];
  add({
    id: `Z7-${pad2(i + 5)}`, code: "Z7.click-at-cut", kind: "video", origin: "live", title, control: false,
    params: { base, size: LAND, duration: d, crossfadeMs: 15, spliceOffsetMs: Math.round(off * 1000) },
    context: { cuts: [cut] },
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [s - 0.02, s + 0.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO[base](...LAND, d), `aevalsrc='${spliced(a, b, s, side === "defect")}':s=48000:d=${d}`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
});
{
  // no cut times from the project: the cut is found in the picture (two shots), the sound spliced on it
  const d = 6, s = 3;
  const a = "0.3*sin(2*PI*230*t)";
  const b = splice(0.3 * Math.sin(2 * Math.PI * 230 * s), 345, s);
  add({
    id: "Z7-10", code: "Z7.click-at-cut", kind: "video", origin: "live", title: "shot change found in the picture, the sound spliced on it", control: false,
    params: { bases: ["scene", "fractal"], size: LAND, duration: d, crossfadeMs: 15 },
    context: {},
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [s - 0.02, s + 0.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO.scene(...LAND, 3), VIDEO.fractal(...LAND, 3), `aevalsrc='${spliced(a, b, s, side === "defect")}':s=48000:d=${d}`], graph: `[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]anull[a]` }),
  });
}
{
  // two cuts: the first crossfaded on both sides, the click only at the second
  const d = 6;
  const a = "0.3*sin(2*PI*180*t)";
  const m = splice(0.3 * Math.sin(2 * Math.PI * 180 * 2), 240, 2);
  const mAt = 0.25 * Math.sin(2 * Math.PI * 240 * (4 - 2) + (0.3 * Math.sin(2 * Math.PI * 180 * 2) >= 0 ? -Math.PI / 2 : Math.PI / 2));
  const c = splice(mAt, 300, 4);
  add({
    id: "Z7-11", code: "Z7.click-at-cut", kind: "video", origin: "live", title: "two cuts: the first crossfaded, a click at the second", control: false,
    params: { base: "fractal", size: LAND, duration: d, crossfadeMs: 15 },
    context: { cuts: [2, 4] },
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [3.98, 4.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO.fractal(...LAND, d), `aevalsrc='${spliced(spliced(a, m, 2, false), c, 4, side === "defect")}':s=48000:d=${d}`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
}
{
  // a sustained tone that starts at its crest out of silence on the cut (the clean side fades it in over 15 ms)
  const d = 6, s = 3;
  const b = "0.3*cos(2*PI*200*(t-3))";
  add({
    id: "Z7-12", code: "Z7.click-at-cut", kind: "video", origin: "live", title: "a tone starts at its crest out of silence on the cut", control: false,
    params: { base: "scene", size: LAND, duration: d, crossfadeMs: 15 },
    context: { cuts: [s] },
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [s - 0.02, s + 0.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO.scene(...LAND, d), `aevalsrc='${spliced("0", b, s, side === "defect")}':s=48000:d=${d}`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
}
// Z7 control: a snare (a noise burst) that starts on the cut over a tone that runs through it — a new sound
// that keeps changing after the cut, not a click
add({
  id: "Z7-C1", code: "Z7.click-at-cut", kind: "video", origin: "live", title: "a noise burst (snare) starts on the cut over a continuous tone", control: true,
  params: { base: "pattern", size: LAND, duration: 6 },
  context: { cuts: [3] },
  expected: { clean: [], defect: [] },
  build: (side, file) => encode(file, { d: 6, inputs: [VIDEO.pattern(...LAND, 6), `aevalsrc='0.2*sin(2*PI*220*t)${side === "defect" ? "+if(gte(t,3),0.35*(2*random(0)-1)*exp(-(t-3)*25),0)" : ""}':s=48000:d=6`], graph: `[0:v]null[v];[1:a]anull[a]` }),
});
// Z7 controls for the ±40 ms window (sprint 4 review): a hi-hat 25 ms after the cut, and a plosive (a burst of
// noise, then the vowel fading in) 20 ms before it, over a tone that runs through — onsets inside the window
// that keep changing after them, not a splice
[
  ["Z7-C2", "life", 3.025, "a hi-hat 25 ms after the cut over a continuous tone", (s) => `if(gte(t,${s}),0.3*(2*random(0)-1)*exp(-(t-${s})*90),0)`],
  ["Z7-C3", "scene", 2.98, "a plosive («п», a noise burst, then the vowel) 20 ms before the cut", (s) => `if(gte(t,${s}),0.3*(2*random(0)-1)*exp(-(t-${s})*200)+gte(t,${s}+0.012)*0.25*(1-exp(-(t-${s}-0.012)*400))*(sin(2*PI*140*(t-${s}))+0.4*sin(2*PI*280*(t-${s}))),0)`],
].forEach(([id, base, s, title, onset]) => {
  add({
    id, code: "Z7.click-at-cut", kind: "video", origin: "live", title, control: true,
    params: { base, size: LAND, duration: 6, onsetMs: Math.round((s - 3) * 1000) },
    context: { cuts: [3] },
    expected: { clean: [], defect: [] },
    build: (side, file) => encode(file, { d: 6, inputs: [VIDEO[base](...LAND, 6), `aevalsrc='0.2*sin(2*PI*196*t)${side === "defect" ? `+${onset(s)}` : ""}':s=48000:d=6`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
});
{
  // two cuts 60 ms apart (a two-frame shot) with the splice between them: both windows see the one click,
  // reported once (params.reportOnce: test/craft-pairs.mjs counts the findings)
  const d = 6, s = 3.03;
  const a = "0.3*sin(2*PI*240*t)";
  const b = splice(0.3 * Math.sin(2 * Math.PI * 240 * s), 360, s);
  add({
    id: "Z7-13", code: "Z7.click-at-cut", kind: "video", origin: "live", title: "two cuts 60 ms apart, the sound spliced between them (one click, reported once)", control: false,
    params: { base: "life", size: LAND, duration: d, crossfadeMs: 15, reportOnce: true },
    context: { cuts: [3, 3.06] },
    expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [s - 0.02, s + 0.02] }] },
    build: (side, file) => encode(file, { d, inputs: [VIDEO.life(...LAND, d), `aevalsrc='${spliced(a, b, s, side === "defect")}':s=48000:d=${d}`], graph: `[0:v]null[v];[1:a]anull[a]` }),
  });
}
// Z5 digital silence inside speech: the room tone replaced by zeros.
[[2, 2.6], [3.4, 3.8], [1.2, 2.2]].forEach(([s, e], i) => {
  const d = 6;
  add({
    id: `Z5-${pad2(i + 1)}`, code: "Z5.digital-silence", kind: "video", origin: "live", title: `zeros from ${s} to ${e} s inside speech`, control: false,
    params: { base: BASES[(i + 3) % 4], size: LAND, duration: d },
    context: {},
    expected: { clean: [], defect: [{ code: "Z5.digital-silence", time: [s, e] }] },
    build: (side, file) =>
      encode(file, { d, inputs: [VIDEO[BASES[(i + 3) % 4]](...LAND, d), { file: speech(i % 3, -12, d) }], graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=enable='between(t,${s},${e})':volume=0` : "anull"}[a]` }),
  });
});
// K10 black bars: the picture does not fill the frame.
[
  [LAND, 640, 270, "letterbox: 16:9 frame with 2.37:1 picture"],
  [VERT, 360, 202, "horizontal picture in a vertical frame"],
  [LAND, 624, 352, "thin 8 px bars all round"],
  [LAND, 480, 360, "pillarbox: 4:3 picture in a 16:9 frame"],
].forEach(([size, pw, ph, title], i) => {
  const [w, h] = size;
  videoPair(`K10-${pad2(i + 1)}`, "K10.black-bars", title, {
    size, base: ["pattern", "scene", "life", "pattern"][i], params: { picture: [pw, ph] }, time: [0, 3],
    graph: (side) => (side === "defect" ? `[0:v]scale=${pw}:${ph},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
  });
});
// K10 black bars (E1.8): bars of one shot inside an edit (an archive 4:3 clip, a horizontal clip in a vertical
// edit) and more whole-clip shapes. Shots are cut from two bases; on the defect side the barred shot is
// scaled into the frame with black padding, on the clean side it fills the frame.
[
  [LAND, [["pattern", 0, 1], ["life", 1, 2, 480, 360], ["pattern", 2, 3]], 3, [1, 2], "a 4:3 shot pillarboxed in the middle of a 16:9 edit"],
  [LAND, [["scene", 0, 1.5, 640, 268], ["fractal", 1.5, 3]], 3, [0, 1.5], "a scope (2.39:1) shot letterboxed, then a full-frame shot"],
  [VERT, [["life", 0, 1.5], ["pattern", 1.5, 3, 360, 202]], 3, [1.5, 3], "vertical edit: the last shot is horizontal, letterboxed"],
  [LAND, [["fractal", 0, 1], ["scene", 1, 2, 480, 270], ["fractal", 2, 3]], 3, [1, 2], "a shot shrunk into the middle with bars on every side"],
  [LAND, [["pattern", 0, 1.3], ["scene", 1.3, 2.7, 480, 360], ["life", 2.7, 4]], 4, [1.3, 2.7], "three shots, the middle one 4:3 pillarboxed"],
].forEach(([size, shots, d, time, title], i) => {
  const [w, h] = size;
  const n = shots.length;
  videoPair(`K10-${pad2(i + 12)}`, "K10.black-bars", title, {
    size, d, params: { shots: shots.map(([b, s, e, pw, ph]) => ({ base: b, start: s, end: e, picture: pw ? [pw, ph] : null })) }, time,
    inputs: (side, v) => [...shots.map(([b]) => VIDEO[b](w, h, d)), MUSIC(d)],
    graph: (side) =>
      shots.map(([, s, e, pw, ph], k) => `[${k}:v]trim=${s}:${e},setpts=PTS-STARTPTS${pw && side === "defect" ? `,scale=${pw}:${ph},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black` : ""},setsar=1[s${k}]`).join(";") +
      `;${shots.map((_, k) => `[s${k}]`).join("")}concat=n=${n}:v=1:a=0[v];[${n}:a]anull[a]`,
  });
});
[
  [LAND, 202, 360, "a vertical (9:16) picture pillarboxed in a 16:9 frame"],
  [VERT, 360, 360, "a square picture letterboxed in a 9:16 frame"],
  [VERT, 360, 600, "a 3:5 render padded to 9:16 (20 px bars)"],
].forEach(([size, pw, ph, title], i) => {
  const [w, h] = size;
  videoPair(`K10-${pad2(i + 17)}`, "K10.black-bars", title, {
    size, base: ["scene", "pattern", "life"][i], params: { picture: [pw, ph] }, time: [0, 3],
    graph: (side) => (side === "defect" ? `[0:v]scale=${pw}:${ph},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
  });
});
// K10 bars controls: a frame that darkens smoothly to black at the top and bottom (a vignette: no hard
// edge), and a black band on one side only (a night sky above a horizon) are picture, not bars.
videoPair("K10-C1", "K10.black-bars", "the top and bottom fade smoothly to black (a vignette, no hard edge)", {
  base: "pattern", control: true, params: { fade: 0.18 },
  graph: (side) => (side === "defect" ? `[0:v]format=yuv420p,geq=lum='lum(X,Y)*min(1,min(Y,H-1-Y)/(0.18*H))':cb='cb(X,Y)':cr='cr(X,Y)'[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
videoPair("K10-C2", "K10.black-bars", "a black band across the top only (a night sky over a horizon)", {
  base: "life", control: true, params: { band: 60 },
  graph: (side) => (side === "defect" ? `[0:v]drawbox=x=0:y=0:w=iw:h=60:color=black:t=fill[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
// K10 bars controls for the per-shot rule (sprint 4 review): a dip to black (0.5 s out, 0.5 s in) over a
// vignette — the black rows grow and shrink with the fade, never a hard edge — and a low-key night shot whose
// near-black sky and ground are about as tall as each other, the light in between: picture, not bars.
const VIGNETTE = "format=yuv420p,geq=lum='lum(X,Y)*min(1,min(Y,H-1-Y)/(0.18*H))':cb='cb(X,Y)':cr='cr(X,Y)'";
videoPair("K10-C9", "K10.black-bars", "a bright picture with a vignette to black at the top and bottom (steep, but a ramp, not a flat bar)", {
  base: "pattern", control: true, params: { fade: 0.18, gain: 1.5 },
  graph: (side) => (side === "defect" ? `[0:v]lutyuv=y='min(235,val*1.5+40)',${VIGNETTE}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
});
videoPair("K10-C7", "K10.black-bars", "a dip to black (0.5 s out, 0.5 s in) over a vignette: a transition, not bars", {
  base: "scene", control: true, params: { fade: 0.18, dip: 0.5 },
  graph: (side) => `[0:v]${VIGNETTE}${side === "defect" ? ",split[a][b];[a]trim=0:1.5,setpts=PTS-STARTPTS,fade=t=out:st=1.0:d=0.5[x];[b]trim=1.5:3,setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.5[y];[x][y]concat=n=2:v=1:a=0" : ""}[v];[1:a]anull[a]`,
});
{
  const ground = "gt(Y,0.74*H+0.03*H*sin(2*PI*X/(0.45*W)))";
  videoPair("K10-C8", "K10.black-bars", "a low-key night shot: a near-black sky above and a dark field below, the light in between", {
    base: "scene", control: true, params: { sky: 0.3, ground: 0.26 },
    graph: (side) =>
      side === "defect"
        ? `[0:v]format=yuv420p,geq=lum='if(lt(Y,0.3*H),14+34*pow(Y/(0.3*H),3),if(${ground},15+3*sin(X*0.7+Y*1.3),0.75*lum(X,Y)))':cb='if(lt(Y,0.3*H),136,if(${ground},128,cb(X,Y)))':cr='if(lt(Y,0.3*H),122,if(${ground},128,cr(X,Y)))'[v];[1:a]anull[a]`
        : `[0:v]null[v];[1:a]anull[a]`,
  });
}
// K10 aspect-mismatch (E1.8): the frame against the format the target platform shows full screen
// (core/formats.ts). The clean side is the platform's format, the defect side the same base rendered in
// another; controls: scope for YouTube (a choice the player letterboxes), provider sizes within 3 %, and a
// phone clip coded horizontally with a 90° turn (shown 9:16).
const ASPECT = [
  ["shorts", VERT, [640, 360], "pattern", "a 16:9 render for Shorts"],
  ["reels", VERT, [640, 360], "life", "a 16:9 render for Reels"],
  ["tiktok", VERT, [480, 360], "scene", "a 4:3 render for TikTok"],
  ["shorts", VERT, [360, 360], "fractal", "a square render for Shorts"],
  ["reels", VERT, [360, 450], "pattern", "a 4:5 feed post delivered as a Reel"],
  ["tiktok", VERT, [360, 480], "life", "a 3:4 render for TikTok"],
  ["youtube", LAND, [360, 640], "scene", "a vertical render for a YouTube video"],
  ["youtube", LAND, [480, 360], "fractal", "a 4:3 render for YouTube"],
  ["shorts", VERT, [400, 640], "pattern", "a 5:8 render for Shorts"],
  ["reels", VERT, [640, 480], "scene", "a 4:3 render for Reels"],
  ["youtube", LAND, [360, 360], "life", "a square render for YouTube"],
  ["tiktok", VERT, [640, 360], "fractal", "a 16:9 render for TikTok"],
];
const aspectPair = (id, platform, right, wrong, base, title, o = {}) =>
  add({
    id, code: "K10.aspect-mismatch", kind: "video", origin: o.origin || "generated", title, control: !!o.control,
    params: { base, platform, size: right, wrong, duration: 3, ...(o.rotate ? { rotate: o.rotate } : {}) },
    context: { platform },
    expected: { clean: [], defect: o.control ? [] : [{ code: "K10.aspect-mismatch", time: [0, 3] }] },
    build: (side, file) => {
      const [w, h] = side === "defect" ? wrong : right;
      if (!o.rotate || side !== "defect") return encode(file, { d: 3, inputs: [VIDEO[base](w, h, 3), MUSIC(3)], graph: `[0:v]null[v];[1:a]anull[a]` });
      // coded as given, shown turned: the display matrix of a phone's clip (the decoder turns the frames)
      const coded = `${file}.coded.mp4`;
      encode(coded, { d: 3, inputs: [VIDEO[base](w, h, 3), MUSIC(3)], graph: `[0:v]null[v];[1:a]anull[a]` });
      ff(["-display_rotation", String(o.rotate), "-i", coded, "-c", "copy", "-movflags", "+faststart", file], "rotation");
      if (!recording) fs.rmSync(coded, { force: true });
    },
  });
ASPECT.forEach(([platform, right, wrong, base, title], i) => aspectPair(`K10-${pad2(i + 20)}`, platform, right, wrong, base, title));
aspectPair("K10-C3", "youtube", LAND, [640, 268], "scene", "scope (2.39:1) for YouTube: the player letterboxes it, a choice", { control: true });
aspectPair("K10-C4", "shorts", VERT, [368, 640], "pattern", "368×640 for Shorts: a provider's size within 3 % of 9:16", { control: true });
aspectPair("K10-C5", "youtube", LAND, [640, 352], "life", "640×352 for YouTube: a size divisible by 16, within 3 % of 16:9", { control: true });
aspectPair("K10-C6", "reels", VERT, [640, 360], "fractal", "a phone clip coded 640×360 with a 90° turn: shown 9:16", { control: true, rotate: 90, origin: "live" });
// K10 soft upscale: a small render blown up to the frame size.
[[4, "pattern"], [4, "life"], [3, "fractal"], [4, "scene"]].forEach(([k, base], i) => {
  videoPair(`K10-${pad2(i + 5)}`, "K10.soft-upscale", `${base} rendered at 1/${k} size and upscaled`, {
    base, params: { factor: k }, time: [0, 3],
    graph: (side) => (side === "defect" ? `[0:v]scale=iw/${k}:ih/${k}:flags=area,scale=${LAND[0]}:${LAND[1]}:flags=bicubic[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
  });
});
// K10 frame-rate judder: lower-rate motion repeated up to 30 fps.
[[24, "pattern"], [15, "scene"], [20, "fractal"]].forEach(([rate, base], i) => {
  videoPair(`K10-${pad2(i + 9)}`, "K10.fps-judder", `${rate} fps motion shown at 30 fps`, {
    base, params: { sourceFps: rate }, time: [0, 3],
    graph: (side) => (side === "defect" ? `[0:v]fps=${rate},fps=${FPS}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
  });
});
// T2 cuts against the beat (17 §5.6): the phase of all cuts against the beat, not each cut on its own.
// Music at 120 BPM (a beat every 0.5 s, 15 frames); a 5 s clip cut on beats 2, 3, 5, 6, 7 and 9.
// Defects: every cut the same N frames off; cuts on every beat for 9 beats. Controls: every cut 2
// frames early (craft), one cut late among cuts on the beat (a decision, not a pattern).
/** A clip cut at the given frames, the shots taken from the bases in turn, over a click track. */
function cutClip(file, cutFrames, d, bpm) {
  const [w, h] = LAND;
  // trimmed by frame numbers (trim in seconds rounds a half frame down: every cut came a frame early)
  const edges = [0, ...cutFrames, Math.round(d * FPS)];
  const shots = edges.slice(0, -1).map((_, k) => BASES[k % BASES.length]);
  const graph = shots.map((_, k) => `[${k}:v]trim=start_frame=${edges[k]}:end_frame=${edges[k + 1]},setpts=PTS-STARTPTS[s${k}]`).join(";") + `;${shots.map((_, k) => `[s${k}]`).join("")}concat=n=${shots.length}:v=1:a=0[v];[${shots.length}:a]anull[a]`;
  encode(file, { d, inputs: [...shots.map((b) => VIDEO[b](w, h, d)), CLICKS(d, bpm)], graph });
}
function t2Pair(id, code, title, o) {
  const p = 60 / o.bpm;
  add({
    id, code, kind: "video", origin: "generated", title, control: !!o.control,
    params: { bpm: o.bpm, size: LAND, duration: o.d, cuts: { clean: o.clean, defect: o.defect }, ...(o.params || {}) },
    context: { beats: Array.from({ length: Math.floor(o.d / p) + 1 }, (_, k) => Math.round(k * p * 10000) / 10000), bpm: o.bpm },
    expected: { clean: [], defect: o.control ? [] : [{ code, time: o.time }] },
    build: (side, file) => cutClip(file, side === "defect" ? o.defect : o.clean, o.d, o.bpm),
  });
}
{
  const onBeat = [2, 3, 5, 6, 7, 9].map((b) => b * 15);
  [[4, false], [6, false], [8, false], [-6, false], [-2, true]].forEach(([n, control], i) => {
    const defect = onBeat.map((f) => f + n);
    t2Pair(control ? "T2-C1" : `T2-${pad2(i + 1)}`, "T2.cut-off-beat", control ? "every cut 2 frames before the beat (craft, not a defect)" : `every cut ${Math.abs(n)} frames ${n > 0 ? "after" : "before"} the beat`, {
      bpm: 120, d: 5, clean: onBeat, defect, control, params: { offsetFrames: n }, time: [sec(defect[0]), sec(defect[defect.length - 1])],
    });
  });
  t2Pair("T2-05", "T2.cut-every-beat", "a cut on every beat for 9 beats", { bpm: 120, d: 5, clean: onBeat, defect: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((b) => b * 15), time: [0.5, 4.5] });
  t2Pair("T2-C2", "T2.cut-off-beat", "one cut 6 frames late among cuts on the beat (a decision, not a pattern)", { bpm: 120, d: 5, clean: onBeat, defect: onBeat.map((f, k) => (k === 3 ? f + 6 : f)), control: true });
}
// M11 strobing: fast motion without motion blur (the fix: blur over the shutter angle).
[[2400, "white box crossing the frame in 0.3 s"], [1800, "card sweeping at 60 px per frame"], [3000, "bar flying past"]].forEach(([speed, title], i) => {
  const [w, h] = LAND, d = 3;
  const size = 100 - i * 20;
  const src = `color=c=0x202830:s=${w}x${h}:r=120:d=${d}[bg];color=c=white:s=${size}x${size}:r=120:d=${d}[box];[bg][box]overlay=x='mod(t*${speed},${w + 120})-120':y=${120 + i * 40}`;
  add({
    id: `M11-${pad2(i + 1)}`, code: "M11.strobing", kind: "video", origin: "motion", title, control: false,
    params: { pxPerSecond: speed, size: LAND, duration: d },
    context: {},
    expected: { clean: [], defect: [{ code: "M11.strobing", time: [0, d] }] },
    build: (side, file) => encode(file, { d, inputs: [src, MUSIC(d)], graph: `[0:v]${side === "defect" ? `fps=${FPS}` : `tmix=frames=4,fps=${FPS}`}[v];[1:a]anull[a]` }),
  });
});
// M12 banding: a dark gradient quantized into steps vs the same gradient dithered.
[["0x0b0b16", "0x2c2c40"], ["0x101010", "0x343434"], ["0x0a1420", "0x203a58"]].forEach(([c0, c1], i) => {
  const [w, h] = LAND, d = 3;
  add({
    id: `M12-${pad2(i + 1)}`, code: "M12.banding", kind: "video", origin: "motion", title: `dark gradient ${c0} → ${c1} posterized`, control: false,
    params: { colors: [c0, c1], size: LAND, duration: d },
    context: {},
    expected: { clean: [], defect: [{ code: "M12.banding", time: [0, d] }] },
    build: (side, file) =>
      encode(file, {
        d,
        inputs: [`gradients=size=${w}x${h}:rate=${FPS}:c0=${c0}:c1=${c1}:nb_colors=2:speed=0.01:seed=${3 + i}:duration=${d}`, MUSIC(d)],
        graph: `[0:v]${side === "defect" ? "lutyuv=y='val-mod(val,4)'" : "noise=alls=5:allf=t+u"}[v];[1:a]anull[a]`,
        video: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "8", "-tune", "grain", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS)],
      }),
  });
});

// ---------------------------------------------------------------- motion compositions (HTML)
function htmlPair(id, code, title, o) {
  const comp = o.clean.params || o.defect.params ? { clean: o.clean.params || {}, defect: o.defect.params || {} } : null;
  add({
    id, code, kind: "motion", origin: "motion", title, control: !!o.control,
    params: { width: o.w, height: o.h, duration: o.d || 3, ...(comp ? { comp } : {}) },
    context: o.context || {},
    expected: { clean: [], defect: o.control ? [] : [{ code, time: o.time }] },
    build: (side, file) => fs.writeFileSync(file, composition(o, side)),
  });
}
/** A composition: the side's own HTML (a shipped template, a static page) or a title paragraph. */
function composition(o, side) {
  const s = o[side];
  if (s.html) return `<!-- minimal pair: ${side} side; ${o.note || ""} -->\n${s.html}`;
  return [
    `<!-- minimal pair: ${side} side; ${o.note || ""} -->`,
    `<style>body{font-family:"Inter Variable",sans-serif;color:#fff;background:#14161c}#t{position:absolute;margin:0;white-space:nowrap;font-weight:700}</style>`,
    `<p id="t" data-layer="${o.layer || "title"}" data-role="${o.role || "title"}" style="${s.style}">${o.text}</p>`,
    s.script ? `<script>${s.script}</script>` : "",
  ].join("\n");
}
// M8 text outside the frame (motion: glyph boxes from the runtime's animation map).
htmlPair("M8-01", "M8.text-outside-frame", "title placed past the right edge", {
  w: 1920, h: 1080, text: "Craft review 2026", time: [0, 3],
  clean: { style: "left:200px;top:400px;font-size:120px" }, defect: { style: "left:1500px;top:400px;font-size:120px" },
});
htmlPair("M8-02", "M8.text-outside-frame", "vertical: title below the bottom edge", {
  w: 1080, h: 1920, text: "Новый сезон", time: [0, 3],
  clean: { style: "left:120px;top:900px;font-size:140px" }, defect: { style: "left:120px;top:1850px;font-size:140px" },
});
htmlPair("M8-03", "M8.text-outside-frame", "a long line that does not fit and does not wrap", {
  w: 1920, h: 1080, text: "Ozbekistondagi eng yaxshi montaj ustalari bilan", time: [0, 3],
  clean: { style: "left:100px;top:500px;font-size:56px" }, defect: { style: "left:100px;top:500px;font-size:110px" },
});
htmlPair("M8-04", "M8.text-outside-frame", "slides in and stops half outside", {
  w: 1920, h: 1080, text: "Launch day", time: [0.6, 3],
  clean: { style: "left:0;top:500px;font-size:120px", script: `const tl=gsap.timeline({paused:true});gargona.onFrame((x)=>tl.totalTime(x));tl.fromTo("#t",{x:2000},{x:300,duration:0.6,ease:"power3.out"});` },
  defect: { style: "left:0;top:500px;font-size:120px", script: `const tl=gsap.timeline({paused:true});gargona.onFrame((x)=>tl.totalTime(x));tl.fromTo("#t",{x:2000},{x:1700,duration:0.6,ease:"power3.out"});` },
});
htmlPair("M8-C1", "M8.text-outside-frame", "entrance from off-screen (passes the edge, rests inside): not a defect", {
  w: 1920, h: 1080, text: "Launch day", control: true,
  clean: { style: "left:300px;top:500px;font-size:120px" },
  defect: { style: "left:0;top:500px;font-size:120px", script: `const tl=gsap.timeline({paused:true});gargona.onFrame((x)=>tl.totalTime(x));tl.fromTo("#t",{x:2000},{x:300,duration:0.4,ease:"power3.out"});` },
});
// M8 on a static title without the layer contract and without any animation: text the runtime
// finds in the DOM by itself (a map without it used to pass М8 for want of any text layer).
htmlPair("M8-05", "M8.text-outside-frame", "static <h1> without data-layer or id, past the right edge", {
  w: 1920, h: 1080, text: "", time: [0, 3],
  clean: { html: `<style>body{font-family:sans-serif;color:#fff;background:#202430}</style><h1 style="position:absolute;margin:0;left:240px;top:420px;font-size:110px;white-space:nowrap">Montaj darsi 2026</h1>` },
  defect: { html: `<style>body{font-family:sans-serif;color:#fff;background:#202430}</style><h1 style="position:absolute;margin:0;left:1380px;top:420px;font-size:110px;white-space:nowrap">Montaj darsi 2026</h1>` },
});
// M11 on the animation map (full review): a card that crosses the frame in a few frames. Clean: the same
// path over 2 s; control: the fast slide with a blur on the card while it moves (the guide's stand-in for
// a shutter blur), which mitigates the stroboscopic steps.
{
  const card = (script) => `<style>body{background:#1b1f27}#card{position:absolute;left:0;top:420px;width:320px;height:200px;background:#e8c04a;border-radius:12px}</style><div id="card" data-layer="card" data-role="card"></div><script>const tl=gsap.timeline({paused:true});gargona.onFrame((t)=>tl.totalTime(t));${script}</script>`;
  htmlPair("M11-04", "M11.strobing", "map: a card crosses 1500 px in 0.35 s (power2.inOut) without motion blur", {
    w: 1920, h: 1080, d: 3, time: [0.5, 0.85], context: { mode: "full" },
    clean: { html: card(`tl.fromTo("#card",{x:100},{x:1600,duration:2,ease:"none"},0.5);`) },
    defect: { html: card(`tl.fromTo("#card",{x:100},{x:1600,duration:0.35,ease:"power2.inOut"},0.5);`) },
  });
  htmlPair("M11-C1", "M11.strobing", "map: the same fast slide with a blur on the card while it moves (mitigated, not a defect)", {
    w: 1920, h: 1080, d: 3, control: true, context: { mode: "full" },
    clean: { html: card(`tl.fromTo("#card",{x:100},{x:1600,duration:2,ease:"none"},0.5);`) },
    defect: { html: card(`tl.fromTo("#card",{x:100},{x:1600,duration:0.35,ease:"power2.inOut"},0.5);tl.fromTo("#card",{filter:"blur(0px)"},{filter:"blur(14px)",duration:0.175,ease:"power1.in",yoyo:true,repeat:1},0.5);`) },
  });
}

// N1 captions under the platform interface (vertical, captions as layers with role "caption").
[
  ["shorts", "left:120px;top:1250px;font-size:56px", "left:120px;top:1690px;font-size:56px", "caption in the bottom band under the title and buttons"],
  ["shorts", "left:120px;top:1150px;font-size:56px", "left:330px;top:1150px;font-size:56px", "caption under the right-hand button rail"],
  ["reels", "left:120px;top:1250px;font-size:56px", "left:120px;top:60px;font-size:56px", "caption in the top bar"],
  ["tiktok", "left:120px;top:1100px;font-size:56px", "left:120px;top:1620px;font-size:56px", "caption under the description"],
].forEach(([platform, clean, defect, title], i) => {
  htmlPair(`N1-${pad2(i + 1)}`, "N1.caption-under-ui", title, {
    w: 1080, h: 1920, text: "Bugun biz montaj qilamiz", layer: "caption", role: "caption", time: [0, 3], context: { platform },
    clean: { style: clean }, defect: { style: defect },
  });
});

// N1 on the shipped captions template (assets/motion/templates/captions.html): no layer contract, the
// words are written by onFrame, the block is "#cap" (not marked as captions, so any text counts).
// Clean: the template's defaults with short phrases. Defect: full-width captions (maxWidth 1) with
// long phrases: the line ends run under the Shorts button rail.
{
  const template = fs.readFileSync(path.join(root, "assets", "motion", "templates", "captions.html"), "utf8");
  const words = (s, a, b) => s.split(" ").map((t, i, all) => ({ t, s: +(a + ((b - a) * i) / all.length).toFixed(2), e: +(a + ((b - a) * (i + 1)) / all.length).toFixed(2) }));
  const short = [{ s: 0.2, e: 1.4, w: words("Salom", 0.2, 1.4) }, { s: 1.5, e: 2.9, w: words("Bugun dars", 1.5, 2.9) }];
  const long = [{ s: 0.2, e: 1.4, w: words("Bugun biz yangi montaj darsini boshlaymiz", 0.2, 1.4) }, { s: 1.5, e: 2.9, w: words("Kanalimizga obuna boʻlishni unutmang doʻstlar", 1.5, 2.9) }];
  htmlPair("N1-05", "N1.text-under-ui", "captions template: full-width captions run under the Shorts button rail", {
    w: 1080, h: 1920, text: "", time: [0.2, 2.9], context: { platform: "shorts" },
    clean: { html: template, params: { phrases: short } },
    defect: { html: template, params: { phrases: long, maxWidth: 1, size: 96 } },
  });
}

// ---------------------------------------------------------------- subtitles (text)
function srt(cues) {
  const ts = (x) => {
    const ms = Math.round(x * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(ms % 1000).padStart(3, "0")}`;
  };
  return cues.map(([a, b, text], i) => `${i + 1}\n${ts(a)} --> ${ts(b)}\n${text}\n`).join("\n");
}
function textPair(id, code, title, o) {
  add({
    id, code, kind: "text", origin: "live", title, control: !!o.control,
    params: { language: "uz" },
    context: { language: "uz" },
    expected: { clean: [], defect: o.control ? [] : [{ code, time: o.time }] },
    build: (side, file) => fs.writeFileSync(file, srt(o[side])),
  });
}
const lead = [0, 2, "Salom, doʻstlar!"];
textPair("N3-01", "N3.uz-okina", "Oʻzbekiston written with a plain apostrophe (U+0027)", {
  time: [2, 4.5], clean: [lead, [2, 4.5, "Oʻzbekiston boʻylab sayohat"]], defect: [lead, [2, 4.5, "O'zbekiston boʻylab sayohat"]],
});
textPair("N3-02", "N3.uz-okina", "gʻoya written with a backtick (U+0060)", {
  time: [2, 4], clean: [lead, [2, 4, "Bu yangi gʻoya"]], defect: [lead, [2, 4, "Bu yangi g`oya"]],
});
textPair("N3-03", "N3.uz-okina", "oʻqish written with a left quote (U+2018)", {
  time: [2, 4], clean: [lead, [2, 4, "Kitob oʻqish foydali"]], defect: [lead, [2, 4, "Kitob o‘qish foydali"]],
});
textPair("N3-05", "N3.uz-okina", "a title in capitals: O'ZBEKISTON BO'YLAB with plain apostrophes", {
  time: [2, 4], clean: [lead, [2, 4, "OʻZBEKISTON BOʻYLAB SAYOHAT"]], defect: [lead, [2, 4, "O'ZBEKISTON BO'YLAB SAYOHAT"]],
});
textPair("N3-04", "N3.mixed-script", "Latin word with a Cyrillic suffix", {
  time: [2, 4], clean: [lead, [2, 4, "Biz Toshkentda yashaymiz"]], defect: [lead, [2, 4, "Biz Toshkentда yashaymiz"]],
});
textPair("N3-C1", "N3.uz-okina", "an apostrophe inside a URL and an English name stays (not a defect)", {
  control: true, clean: [lead, [2, 4, "Batafsil: gargona.uz"]], defect: [lead, [2, 4, "Batafsil: https://gargona.uz/o'quv va O'Brien"]],
});

// ---------------------------------------------------------------- extended set (--extended N)
// N variants per family from a seeded generator: the same N gives the same pairs on every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
const between = (r, a, b) => a + (b - a) * r();
const int = (r, a, b) => Math.floor(between(r, a, b + 1 - 1e-9));
const r2 = (x) => Math.round(x * 100) / 100;
const MUSIC_PEAK = 0.2907; // measured peak of MUSIC(d, 1)
const UZ_WORDS = ["oʻzbek", "oʻqituvchi", "gʻalaba", "toʻgʻri", "boʻlim", "koʻp", "yoʻq", "qoʻl", "oʻyin", "bogʻ", "togʻ", "soʻz", "oʻrtoq", "Oʻzbekiston", "goʻzal", "oʻqish", "gʻoya", "koʻcha", "boʻyicha", "toʻy"];
const UZ_PLAIN = ["bugun", "biz", "yangi", "montaj", "qilamiz", "va", "bilan", "uchun", "kino", "video", "kanal", "bu", "juda", "yaxshi", "dars", "shahar"];
const WRONG = ["'", "`", "‘", "’", "ʼ"];
const HOMO = { a: "а", e: "е", o: "о", c: "с", p: "р", x: "х", y: "у" };
const TITLES = ["Launch day", "Craft review", "Новый сезон", "Yangi mavsum", "Big sale 50%", "Behind the scenes", "Montaj darsi", "Season finale", "Итоги года"];
/** One М11 pair: an object moving at a seeded speed, direction, size and colour over a solid or grainy ground. */
function strobePair(r, id, o) {
  const vertical = r() < 0.25;
  const [w, h] = vertical ? VERT : LAND;
  const step1080 = r2(between(r, o.step[0], o.step[1]));
  const step = (step1080 * Math.min(w, h)) / 1080; // px per 30-fps frame at this size
  const speed = Math.round(step * FPS);
  const size = int(r, 16, 80);
  const dir = pick(r, ["h", "h", "v", "d"]);
  const light = r() < 0.7;
  const ground = light ? pick(r, ["0x14161c", "0x1f2a38", "0x2b1d2e"]) : pick(r, ["0xe8e4d8", "0xc8d8e8", "0xf0d8b0"]);
  const ink = light ? pick(r, ["white", "0xf0c050", "0x60d0f0"]) : pick(r, ["black", "0x203050", "0x502018"]);
  const grain = r() < 0.4;
  const k = pick(r, [4, 5, 6]);
  const d = 3;
  const y0 = int(r, size, h - 2 * size);
  const x0 = int(r, size, w - 2 * size);
  const pos = {
    h: [`mod(t*${speed},${w + size})-${size}`, String(y0)],
    v: [String(x0), `mod(t*${speed},${h + size})-${size}`],
    d: [`mod(t*${Math.round(speed * 0.8)},${w + size})-${size}`, `mod(t*${Math.round(speed * 0.6)},${h + size})-${size}`],
  }[dir];
  const src = `color=c=${ground}:s=${w}x${h}:r=240:d=${d}${grain ? ",noise=alls=10" : ""}[bg];color=c=${ink}:s=${size}x${size}:r=240:d=${d}[box];[bg][box]overlay=x='${pos[0]}':y='${pos[1]}'`;
  add({
    id, code: "M11.strobing", kind: "video", origin: "motion", title: `${size}px object ${{ h: "across", v: "down", d: "diagonally" }[dir]} at ${step1080} px/frame (1080p)${o.control ? ", sharp (slow: not a defect)" : `, clean side shutter ${k * 45}°`}`, control: o.control,
    params: { size: [w, h], duration: d, object: size, step1080, direction: dir, light, grain, shutterDeg: k * 45 }, context: {},
    expected: { clean: [], defect: o.control ? [] : [{ code: "M11.strobing", time: [0, d] }] },
    build: (side, file) => encode(file, { d, inputs: [src, MUSIC(d)], graph: `[0:v]${side === "defect" ? `fps=${FPS}` : `tmix=frames=${k},fps=${FPS}`}[v];[1:a]anull[a]` }),
  });
}
const FAMILIES = {
  D1: (r, id) => {
    const n = int(r, 1, 12);
    const s = r() < 0.15 ? 0 : int(r, 3, 86 - n);
    const e = s + n - 1;
    videoPair(id, "D1.black-frames", `${n} black frame(s) from frame ${s}`, {
      size: r() < 0.25 ? VERT : LAND, base: pick(r, BASES), params: { first: s, frames: n }, time: [sec(s), sec(e + 1)],
      graph: (side) => `[0:v]${side === "defect" ? `drawbox=enable='between(n,${s},${e})':x=0:y=0:w=iw:h=ih:color=black:t=fill` : "null"}[v];[1:a]anull[a]`,
    });
  },
  D2: (r, id) => {
    const n = int(r, 4, 30);
    const s = int(r, 5, 85 - n);
    const e = s + n - 1;
    videoPair(id, "D2.frozen-frames", `${n} frozen frames from frame ${s}`, {
      size: r() < 0.25 ? VERT : LAND, base: pick(r, BASES), params: { first: s, frames: n }, time: [sec(s), sec(e + 1)],
      graph: (side) => (side === "defect" ? `[0:v]split[x][y];[x][y]freezeframes=first=${s}:last=${e}:replace=${s}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
    });
  },
  D3: (r, id) => {
    const hz = int(r, 4, 12);
    const color = pick(r, ["white", "red", "black"]);
    const a = r2(between(r, 0.3, 1.4));
    const b = r2(a + between(r, 1.0, 1.4));
    videoPair(id, "D3.flashing", `${hz} Hz ${color} flashes ${a}–${b} s`, {
      base: pick(r, BASES), params: { hz, color }, time: [a, b],
      graph: (side) => `[0:v]${side === "defect" ? `drawbox=enable='between(t,${a},${b})*lt(mod((t-${a})*${hz},1),0.5)':x=0:y=0:w=iw:h=ih:color=${color}:t=fill` : "null"}[v];[1:a]anull[a]`,
    });
  },
  Z6c: (r, id) => {
    const speechSrc = r() < 0.3;
    const d = speechSrc ? 6 : 3;
    const level = speechSrc ? 1 : r2(between(r, 1, 2.5));
    const peak = speechSrc ? 0.355 : MUSIC_PEAK * level;
    const gain = r2(20 * Math.log10(between(r, 1.4, 4) / peak));
    const len = between(r, 0.5, Math.min(2, d - 0.4));
    const a = r2(between(r, 0.2, d - len - 0.2));
    const b = r2(a + len);
    const base = pick(r, BASES);
    add({
      id, code: "Z6.clipping", kind: "video", origin: "live", title: `${speechSrc ? "speech" : "music"} pushed ${gain} dB into clipping ${a}–${b} s`, control: false,
      params: { base, source: speechSrc ? "speech" : "music", level, gainDb: gain, size: LAND, duration: d }, context: {},
      expected: { clean: [], defect: [{ code: "Z6.clipping", time: [a, b] }] },
      build: (side, file) => encode(file, { d, inputs: [VIDEO[base](...LAND, d), speechSrc ? { file: speech(0, -9, d) } : MUSIC(d, level)], graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=enable='between(t,${a},${b})':volume=${gain}dB,asoftclip=type=hard` : "anull"}[a]` }),
    });
  },
  Z6t: (r, id) => {
    const level = r2(between(r, 1, 2));
    const gain = r2(20 * Math.log10(between(r, 0.94, 0.985) / (MUSIC_PEAK * level)));
    const base = pick(r, BASES);
    add({
      id, code: "Z6.true-peak", kind: "video", origin: "live", title: `music ${gain} dB up to just under full scale (true peak over −1 dBTP)`, control: false,
      params: { base, level, gainDb: gain, size: LAND, duration: 3 }, context: {},
      expected: { clean: [], defect: [{ code: "Z6.true-peak", time: [0, 3] }] },
      build: (side, file) => encode(file, { d: 3, inputs: [VIDEO[base](...LAND, 3), MUSIC(3, level)], graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=${gain}dB` : "anull"}[a]` }),
    });
  },
  Z4: (r, id) => {
    const speechSrc = r() < 0.5;
    const d = 6;
    const gain = r2(between(r, 9, 15));
    const len = speechSrc ? between(r, 1.2, 2.5) : between(r, 0.4, 2);
    const a = r2(between(r, 0.6, d - len - 0.4));
    const b = r2(a + len);
    const base = pick(r, BASES);
    const k = int(r, 0, 2);
    add({
      id, code: "Z4.loudness-jump", kind: "video", origin: "live", title: `${speechSrc ? "speech" : "music"} ${gain} dB louder ${a}–${b} s`, control: false,
      params: { base, source: speechSrc ? "speech" : "music", gainDb: gain, size: LAND, duration: d }, context: {},
      expected: { clean: [], defect: [{ code: "Z4.loudness-jump", time: [a, b] }] },
      build: (side, file) => encode(file, { d, inputs: [VIDEO[base](...LAND, d), speechSrc ? { file: speech(k, -20, d) } : MUSIC(d, 0.3)], graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=enable='between(t,${a},${b})':volume=${gain}dB` : "anull"}[a]` }),
    });
  },
  IS8: (r, id) => {
    const diff = r2((r() < 0.5 ? -1 : 1) * between(r, 5, 12));
    const b1 = pick(r, BASES);
    const b2 = pick(r, BASES.filter((x) => x !== b1));
    const k1 = int(r, 0, 2);
    const k2 = (k1 + 1 + int(r, 0, 1)) % 3;
    add({
      id, code: "IS8.level-jump", kind: "video", origin: "live", title: `second clip ${Math.abs(diff)} dB ${diff < 0 ? "quieter" : "louder"}`, control: false,
      params: { bases: [b1, b2], diffDb: diff, size: LAND, duration: 6 }, context: { cuts: [3] },
      expected: { clean: [], defect: [{ code: "IS8.level-jump", time: [3, 6] }] },
      build: (side, file) =>
        encode(file, { d: 6, inputs: [VIDEO[b1](...LAND, 3), VIDEO[b2](...LAND, 3), { file: speech(k1, -12, 3) }, { file: speech(k2, side === "defect" ? r2(-12 + diff) : -12, 3) }], graph: `[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a]acrossfade=d=0.015:c1=tri:c2=tri,apad=whole_dur=6[a]` }),
    });
  },
  Z7: (r, id) => {
    const cut = 3;
    let a, b, fa, fb, aa, ab, pa, pb;
    do {
      // the same level on both sides of the cut (else the pair also carries a level jump): only the wave jumps
      fa = r2(between(r, 150, 500));
      fb = r2(between(r, 150, 500));
      aa = r2(between(r, 0.15, 0.35));
      ab = r() < 0.15 ? 0 : aa;
      pa = r2(between(r, 0, 6.28));
      pb = r2(between(r, 0, 6.28));
      a = aa * Math.sin(2 * Math.PI * fa * cut + pa);
      b = ab * Math.sin(2 * Math.PI * fb * cut + pb);
    } while (Math.abs(a - b) < 0.12);
    const A = `${aa}*sin(2*PI*${fa}*t+${pa})`;
    const B = `${ab}*sin(2*PI*${fb}*t+${pb})`;
    const hard = `if(lt(t,${cut}),${A},${B})`;
    const soft = `(1-clip((t-${cut})/0.015,0,1))*(${A})+clip((t-${cut})/0.015,0,1)*(${B})`;
    const base = pick(r, BASES);
    add({
      id, code: "Z7.click-at-cut", kind: "video", origin: "live", title: `${fa} Hz → ${ab ? `${fb} Hz` : "silence"} spliced with a jump of ${Math.abs(a - b).toFixed(2)}`, control: false,
      params: { base, size: LAND, duration: 6 }, context: { cuts: [cut] },
      expected: { clean: [], defect: [{ code: "Z7.click-at-cut", time: [cut - 0.02, cut + 0.02] }] },
      build: (side, file) => encode(file, { d: 6, inputs: [VIDEO[base](...LAND, 6), `aevalsrc='${side === "defect" ? hard : soft}':s=48000:d=6`], graph: `[0:v]null[v];[1:a]anull[a]` }),
    });
  },
  Z5: (r, id) => {
    const len = between(r, 0.15, 0.9);
    const s = r2(between(r, 0.8, 5.2 - len));
    const e = r2(s + len);
    const k = int(r, 0, 2);
    const base = pick(r, BASES);
    add({
      id, code: "Z5.digital-silence", kind: "video", origin: "live", title: `zeros from ${s} to ${e} s`, control: false,
      params: { base, size: LAND, duration: 6 }, context: {},
      expected: { clean: [], defect: [{ code: "Z5.digital-silence", time: [s, e] }] },
      build: (side, file) => encode(file, { d: 6, inputs: [VIDEO[base](...LAND, 6), { file: speech(k, -12, 6) }], graph: `[0:v]null[v];[1:a]${side === "defect" ? `volume=enable='between(t,${s},${e})':volume=0` : "anull"}[a]` }),
    });
  },
  K10b: (r, id) => {
    const size = r() < 0.3 ? VERT : LAND;
    const [w, h] = size;
    const mode = pick(r, ["letter", "pillar", "all"]);
    const pw = mode === "letter" ? w : 2 * Math.round((w * between(r, 0.45, 0.96)) / 2);
    const ph = mode === "pillar" ? h : 2 * Math.round((h * between(r, 0.45, 0.96)) / 2);
    videoPair(id, "K10.black-bars", `${pw}×${ph} picture in a ${w}×${h} frame`, {
      size, base: pick(r, ["pattern", "scene", "life"]), params: { picture: [pw, ph] }, time: [0, 3],
      graph: (side) => (side === "defect" ? `[0:v]scale=${pw}:${ph},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
    });
  },
  K10s: (r, id) => {
    const k = r2(between(r, 2.5, 6));
    const flags = pick(r, ["bicubic", "bilinear", "lanczos"]);
    videoPair(id, "K10.soft-upscale", `rendered at 1/${k} size and upscaled`, {
      base: pick(r, BASES), params: { factor: k }, time: [0, 3],
      graph: (side) => (side === "defect" ? `[0:v]scale=trunc(iw/${k}/2)*2:trunc(ih/${k}/2)*2:flags=area,scale=${LAND[0]}:${LAND[1]}:flags=${flags}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
    });
  },
  K10j: (r, id) => {
    const rate = pick(r, [15, 18, 20, 24, 25]);
    videoPair(id, "K10.fps-judder", `${rate} fps motion shown at 30 fps`, {
      base: pick(r, BASES), params: { sourceFps: rate }, time: [0, 3],
      graph: (side) => (side === "defect" ? `[0:v]fps=${rate},fps=${FPS}[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
    });
  },
  T2: (r, id) => {
    const bpm = pick(r, [100, 120, 128]);
    const p = 60 / bpm;
    const d = 6;
    const last = Math.floor((d - 0.4) / p);
    const beatFrame = (k) => Math.round(k * p * FPS);
    if (r() < 0.25) {
      // cuts on every beat for 8–10 beats; the clean side keeps two of every three of them
      const from = int(r, 1, 2);
      const run = Array.from({ length: Math.min(last - from + 1, int(r, 8, 10)) }, (_, k) => from + k);
      t2Pair(id, "T2.cut-every-beat", `a cut on every beat for ${run.length} beats at ${bpm} BPM`, {
        bpm, d, clean: run.filter((_, k) => k % 3 !== 1).map(beatFrame), defect: run.map(beatFrame), time: [sec(beatFrame(run[0])), sec(beatFrame(run[run.length - 1]))],
      });
      return;
    }
    // 6–8 cuts on beats of the clip (a phase needs ≥ 5; at 100 BPM the clip has 9 beats to choose from),
    // never 8 beats in a row (that would be the other defect); every cut shifted by the same offset;
    // beats off the frame grid land up to half a frame away, so offsets keep a margin to the window
    const pool = Array.from({ length: last }, (_, k) => k + 1);
    const want = Math.min(int(r, 6, 8), pool.length - 2);
    while (pool.length > want) pool.splice(Math.floor(r() * pool.length), 1);
    for (;;) {
      // the longest run of consecutive beats; one out of its middle when it reaches 8
      let best = [0, 0];
      for (let i = 0, s = 0; i < pool.length; i++) {
        if (i && pool[i] !== pool[i - 1] + 1) s = i;
        if (i - s + 1 > best[1]) best = [s, i - s + 1];
      }
      if (best[1] < 8) break;
      pool.splice(best[0] + (best[1] >> 1), 1);
    }
    const beatsIdx = pool;
    const n = r() < 0.6 ? int(r, 3, 10) : -int(r, 4, 10);
    const clean = beatsIdx.map(beatFrame);
    const defect = clean.map((f) => f + n);
    t2Pair(id, "T2.cut-off-beat", `${clean.length} cuts ${Math.abs(n)} frames ${n > 0 ? "after" : "before"} the beat at ${bpm} BPM`, {
      bpm, d, clean, defect, params: { offsetFrames: n }, time: [sec(defect[0]), sec(defect[defect.length - 1])],
    });
  },
  M12: (r, id) => {
    const lo = [int(r, 8, 30), int(r, 8, 30), int(r, 8, 40)];
    const hi = lo.map((v) => v + int(r, 24, 50));
    const hex = (c) => "0x" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    const [w, h] = LAND;
    const type = int(r, 0, 1);
    add({
      id, code: "M12.banding", kind: "video", origin: "motion", title: `dark gradient ${hex(lo)} → ${hex(hi)} posterized`, control: false,
      params: { colors: [hex(lo), hex(hi)], size: LAND, duration: 3 }, context: {},
      expected: { clean: [], defect: [{ code: "M12.banding", time: [0, 3] }] },
      build: (side, file) =>
        encode(file, {
          d: 3,
          inputs: [`gradients=size=${w}x${h}:rate=${FPS}:c0=${hex(lo)}:c1=${hex(hi)}:nb_colors=2:speed=0.01:seed=3:type=${type}:duration=3`, MUSIC(3)],
          graph: `[0:v]${side === "defect" ? "lutyuv=y='val-mod(val,4)'" : "noise=alls=5:allf=t+u"}[v];[1:a]anull[a]`,
          video: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "8", "-tune", "grain", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS)],
        }),
    });
  },
  M8: (r, id) => {
    const vertical = r() < 0.4;
    const [w, h] = vertical ? [1080, 1920] : [1920, 1080];
    const text = pick(r, TITLES);
    // text widths are estimated (bold Inter ≈ 0.62 em per char at most): the clean side keeps a margin
    const size = Math.min(int(r, 60, 140), Math.floor((w - 160) / (0.62 * text.length)));
    const tw = 0.62 * size * text.length;
    const lh = 1.2 * size;
    const edge = pick(r, ["right", "left", "bottom", "top"]);
    const frac = between(r, 0.15, 0.55);
    const inX = Math.round(Math.max(40, Math.min(w - tw - 40, between(r, 40, w - tw - 40))));
    // vertical: above the platform's button rail and bottom band, so the clean side is clean of Н1 too
    const inY = Math.round(vertical ? between(r, 0.12 * h, 0.25 * h) : between(r, 0.2 * h, 0.75 * h));
    let x = inX;
    // The overflow is anchored to the edge itself (right:-N, bottom:-N...): the text crosses it by N px
    // whatever its real width; N is a share of the narrowest width the text can have (0.45 em per char).
    const narrow = 0.45 * size * text.length;
    const over = Math.round(edge === "top" || edge === "bottom" ? lh * frac : narrow * frac);
    if (edge === "right") x = Math.round(w - narrow * (1 - frac));
    if (edge === "left") x = -over;
    const animated = r() < 0.3 && (edge === "right" || edge === "left");
    const css = (left, top) => `left:${left}px;top:${top}px;font-size:${size}px`;
    const edgeCss = { right: `right:${-over}px;top:${inY}px`, left: `left:${-over}px;top:${inY}px`, bottom: `left:${inX}px;bottom:${-over}px`, top: `left:${inX}px;top:${-over}px` }[edge];
    const slide = (to) => `const tl=gsap.timeline({paused:true});gargona.onFrame((t)=>tl.totalTime(t));tl.fromTo("#t",{x:${edge === "left" ? -w : w}},{x:${to},duration:0.5,ease:"power3.out"});`;
    htmlPair(id, "M8.text-outside-frame", `«${text}» ${size}px cut by the ${edge} edge${animated ? " after sliding in" : ""}`, {
      w, h, text, time: [animated ? 0.5 : 0, 3],
      clean: animated ? { style: css(0, inY), script: slide(inX) } : { style: css(inX, inY) },
      defect: animated ? { style: css(0, inY), script: slide(x) } : { style: `${edgeCss};font-size:${size}px` },
    });
  },
  N1: (r, id) => {
    const platform = pick(r, ["shorts", "reels", "tiktok"]);
    const [W, H] = [1080, 1920];
    const words = Array.from({ length: int(r, 2, 4) }, () => pick(r, UZ_PLAIN));
    const text = words.join(" ");
    // the clean caption ends left of the button rail (0.85 W) whatever the real text width
    const size = Math.min(int(r, 44, 60), Math.floor(760 / (0.62 * text.length)));
    const zone = pick(r, ["top", "bottom", "rail"]);
    const masks = { shorts: { top: 0.08, bottom: 0.82, rail: [0.86, 0.42, 0.82] }, reels: { top: 0.09, bottom: 0.8, rail: [0.86, 0.45, 0.8] }, tiktok: { top: 0.09, bottom: 0.8, rail: [0.85, 0.35, 0.8] } }[platform];
    const safeTop = Math.round(between(r, 0.5, 0.65) * H);
    const at = `left:60px;top:${safeTop}px`;
    let defect = at;
    if (zone === "top") defect = `left:60px;top:${Math.round(between(r, 0.005, masks.top - 0.03) * H)}px`;
    if (zone === "bottom") defect = `left:60px;top:${Math.round(between(r, masks.bottom + 0.01, 0.92) * H)}px`;
    // right-aligned against the frame edge: under the rail whatever its width
    if (zone === "rail") defect = `right:16px;top:${Math.round(between(r, masks.rail[1] + 0.03, masks.rail[2] - 0.06) * H)}px`;
    htmlPair(id, "N1.caption-under-ui", `${platform}: caption in the ${zone} interface zone`, {
      w: W, h: H, text, layer: "caption", role: "caption", time: [0, 3], context: { platform },
      clean: { style: `${at};font-size:${size}px` }, defect: { style: `${defect};font-size:${size}px` },
    });
  },
  N3o: (r, id) => {
    const target = pick(r, UZ_WORDS);
    const mark = pick(r, WRONG);
    const words = [pick(r, UZ_PLAIN), target, pick(r, UZ_PLAIN)];
    if (r() < 0.5) words.reverse();
    // every fourth variant in capitals (titles, captions in caps); chosen by index, not by a draw, so the
    // other variants stay what they were
    const caps = Number(id.slice(-3)) % 4 === 0;
    const good = caps ? words.join(" ").toUpperCase() : words.join(" ");
    const bad = good.replace(caps ? target.toUpperCase() : target, (caps ? target.toUpperCase() : target).replace(/ʻ/, mark));
    const t0 = r2(between(r, 1, 6));
    textPair(id, "N3.uz-okina", `«${caps ? target.toUpperCase() : target}» with ${JSON.stringify(mark)}`, { time: [t0, t0 + 2], clean: [lead, [t0, t0 + 2, good]], defect: [lead, [t0, t0 + 2, bad]] });
  },
  // М11: an object crossing the frame 50–200 px per frame (on a 1080p frame), rendered at 240 fps; the defect
  // side keeps every 8th frame (no blur), the clean side averages 4–6 of the 8 (shutter 180–270°) first
  M11: (r, id) => strobePair(r, id, { step: [50, 200], control: false }),
  // control: the same kind of object, sharp, but slow (8–24 px per frame): no stroboscopic steps to see
  M11slow: (r, id) => strobePair(r, id, { step: [8, 24], control: true }),
  // controls: a dip to black in a generated clip (a transition), music that gets louder at a cut (no voice)
  D1dip: (r, id) => {
    const fade = r2(between(r, 0.25, 0.6));
    const black = int(r, 1, 8);
    const mid = r2(between(r, 1.2, 1.8));
    const out = r2(mid - black / FPS - fade);
    videoPair(id, "D1.black-frames", `dip to black at ${mid} s: ${fade} s fades, ${black} black frame(s)`, {
      size: r() < 0.25 ? VERT : LAND, base: pick(r, BASES), control: true, params: { fade, black, mid },
      graph: (side) => (side === "defect" ? `[0:v]split[a][b];[a]trim=0:${mid},setpts=PTS-STARTPTS,fade=t=out:st=${out}:d=${fade}[x];[b]trim=${mid}:3,setpts=PTS-STARTPTS,fade=t=in:st=0:d=${fade}[y];[x][y]concat=n=2:v=1:a=0[v];[1:a]anull[a]` : `[0:v]null[v];[1:a]anull[a]`),
    });
  },
  IS8m: (r, id) => {
    const diff = r2(between(r, 3, 6));
    const level = r2(between(r, 0.2, 0.5));
    const b1 = pick(r, BASES);
    const b2 = pick(r, BASES.filter((x) => x !== b1));
    add({
      id, code: "IS8.level-jump", kind: "video", origin: "live", title: `music ${diff} dB louder after the cut (no voice)`, control: true,
      params: { bases: [b1, b2], diffDb: diff, size: LAND, duration: 6 }, context: { cuts: [3] }, expected: { clean: [], defect: [] },
      build: (side, file) => encode(file, { d: 6, inputs: [VIDEO[b1](...LAND, 3), VIDEO[b2](...LAND, 3), MUSIC(3, level), MUSIC(3, side === "defect" ? r2(level * 10 ** (diff / 20)) : level)], graph: `[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a]acrossfade=d=0.015:c1=tri:c2=tri,apad=whole_dur=6[a]` }),
    });
  },
  N3m: (r, id) => {
    const word = pick(r, UZ_PLAIN.filter((w) => /[aeocpxy]/.test(w)));
    const idx = [...word].findIndex((c) => HOMO[c]);
    const bad = word.slice(0, idx) + HOMO[word[idx]] + word.slice(idx + 1);
    const words = [pick(r, UZ_PLAIN), word, pick(r, UZ_PLAIN)];
    const good = words.join(" ");
    const t0 = r2(between(r, 1, 6));
    textPair(id, "N3.mixed-script", `«${word}» with a Cyrillic «${HOMO[word[idx]]}»`, { time: [t0, t0 + 2], clean: [lead, [t0, t0 + 2, good]], defect: [lead, [t0, t0 + 2, words.join(" ").replace(word, bad)]] });
  },
};
if (EXTENDED) {
  pairs.length = 0;
  // every family is listed (the manifest stays whole); --codes only limits what is built
  for (const [fam, make] of Object.entries(FAMILIES)) {
    const r = rng(seedOf(fam) ^ Math.imul(SEED, 0x9e3779b1));
    for (let k = 1; k <= EXTENDED; k++) make(r, `X-${fam}-${String(k).padStart(3, "0")}`);
  }
}

// ---------------------------------------------------------------- run
const EXT = { video: "mp4", motion: "html", text: "srt" };
if (CLEAN) {
  // media are built on demand: --clean removes them (the manifest stays)
  for (const p of pairs) fs.rmSync(path.join(OUT, p.id), { recursive: true, force: true });
  fs.rmSync(path.join(OUT, "_src"), { recursive: true, force: true });
  console.log(`removed the media of ${pairs.length} pairs from ${path.relative(root, OUT) || OUT}`);
  process.exit(0);
}
if (flag("--list")) {
  for (const p of pairs) console.log(`${p.id.padEnd(7)} ${p.code.padEnd(22)} ${p.control ? "(control) " : ""}${p.title}`);
  process.exit(0);
}
/** The FFmpeg calls that build a pair, as text: the stamp that says its media are still current. */
function recipe(p) {
  recording = [];
  try {
    for (const side of ["clean", "defect"]) p.build(side, `<${side}>`);
    return recording.join("\n");
  } finally {
    recording = null;
  }
}
// --shard k/n: build every n-th pair from k (several generators in parallel); shard 0 writes the manifest
const [SHARD, SHARDS] = value("--shard", "0/1").split("/").map(Number);
fs.mkdirSync(OUT, { recursive: true });
let built = 0;
for (const [i, p] of pairs.entries()) {
  if (ONLY && !ONLY.has(p.id)) continue;
  if (CODES && !CODES.has(p.code.split(".")[0]) && !CODES.has(p.id.split("-")[1])) continue;
  if (i % SHARDS !== SHARD) continue;
  const dir = path.join(OUT, p.id);
  fs.mkdirSync(dir, { recursive: true });
  // video is rebuilt when the pair's definition changed; compositions and subtitles cost nothing: always
  const stamp = path.join(dir, "pair.stamp");
  const def = JSON.stringify({ generator: GENERATOR, code: p.code, origin: p.origin, control: p.control, params: p.params, context: p.context, expected: p.expected, recipe: p.kind === "video" ? recipe(p) : null });
  const fresh = p.kind === "video" && !FORCE && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === def;
  // Every file is written under a temporary name and renamed into place, the stamp last: two test runs
  // building the same set at once (npm test in two sessions) never leave a half-written or mixed file.
  if (!fresh) fs.rmSync(stamp, { force: true });
  for (const side of ["clean", "defect"]) {
    const file = path.join(dir, `${side}.${EXT[p.kind]}`);
    if (fresh && fs.existsSync(file)) continue;
    atomically(file, (tmp) => p.build(side, tmp), { replace: true });
    built++;
  }
  atomically(stamp, (tmp) => fs.writeFileSync(tmp, def), { replace: true });
  process.stdout.write(".");
}
const manifest = {
  schema: "gargona.craft-pairs/1",
  generator: GENERATOR,
  seed: EXTENDED ? SEED : null,
  fps: FPS,
  note: "Minimal pairs: the same clip with and without one defect. Media are built by scripts/craft/make-pairs.mjs into test/fixtures/craft/pairs/ (not committed).",
  pairs: pairs.map(({ build, ...p }) => ({ ...p, files: { clean: `${p.id}/clean.${EXT[p.kind]}`, defect: `${p.id}/defect.${EXT[p.kind]}` } })),
};
if (SHARD === 0) fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + "\n");
console.log(`\n${pairs.length} pairs (${pairs.filter((p) => p.control).length} controls), ${built} file(s) built → ${path.relative(root, OUT)}; manifest ${path.relative(root, MANIFEST)}`);
