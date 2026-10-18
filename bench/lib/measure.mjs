// Measurements of a delivered final.mp4 (docs/bench/logging.md §2): one script for every environment, so
// no environment is measured with its own tools. FFmpeg only; nothing leaves the machine.
//
//   - ffprobe: duration, resolution, fps, codecs, audio present, container tags (env "signatures");
//   - loudness: integrated LUFS, LRA, short-term maximum over integrated, true peak (ebur128, peak=true),
//     and how the sound ends (momentary loudness of the last seconds);
//   - shots: FFmpeg scene detection with ONE fixed threshold for everyone (frames scaled to 320 px wide,
//     scene > 0.30), shot lengths, median and IQR;
//   - text in frame (OCR): not measured in stage 0 — the field says so instead of guessing;
//   - defects v0: with { craft: true } the judge's reviewMedia (E1.2) from dist/main/craft, when built.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { median, quantile } from "./stats.mjs";
import { sha256File } from "./files.mjs";

export const MEASURE_SCHEMA = "gargona.bench-measures/1";
export const SCENE_THRESHOLD = 0.3;
export const SCENE_WIDTH = 320;
/** Momentary loudness above this counts as audible (LUFS). */
export const AUDIBLE_LUFS = -50;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function binaries(o = {}) {
  return { ffmpeg: o.ffmpeg || process.env.GARGONA_FFMPEG || "ffmpeg", ffprobe: o.ffprobe || process.env.GARGONA_FFPROBE || "ffprobe" };
}

/** File names go to FFmpeg as file:<absolute path>, so a name like "-i" is never read as an option. */
const input = (f) => "file:" + path.resolve(f);

function run(bin, args) {
  const r = spawnSync(bin, args, { encoding: "utf8", maxBuffer: 256 << 20, windowsHide: true });
  if (r.error) throw new Error(`${path.basename(bin)}: ${r.error.message}`);
  return r;
}

function fps(rate) {
  const m = String(rate ?? "").match(/^(\d+)(?:\/(\d+))?$/);
  if (!m) return null;
  const d = Number(m[2] ?? 1);
  return d ? Math.round((Number(m[1]) / d) * 1000) / 1000 : null;
}

/** Tags that could tell a rater which environment made a video (README §4 p. 2). */
const REVEALING = /gargona|claude|anthropic|artificium|remotion|hyperframes|motion ?canvas|puppeteer|playwright|electron|chrom(e|ium)/i;

export function probe(file, o = {}) {
  const { ffprobe } = binaries(o);
  const r = run(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", input(file)]);
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr.trim()}`);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = j.streams.find((s) => s.codec_type === "audio");
  const tags = [];
  const collect = (where, t) => {
    for (const [k, val] of Object.entries(t ?? {})) tags.push({ where, key: k, value: String(val) });
  };
  collect("format", j.format?.tags);
  j.streams.forEach((s, i) => collect(`stream${i}`, s.tags));
  return {
    durationS: Number(j.format?.duration) || Number(v?.duration) || null,
    container: j.format?.format_name ?? null,
    sizeBytes: Number(j.format?.size) || null,
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: fps(v.avg_frame_rate) ?? fps(v.r_frame_rate), pixFmt: v.pix_fmt ?? null } : null,
    audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate) || null, channels: a.channels ?? null } : null,
    tags,
    signatureRisks: tags.filter((t) => REVEALING.test(t.value) || REVEALING.test(t.key)),
  };
}

/** Parse the per-frame (verbose) and summary lines of FFmpeg's ebur128 filter. */
export function parseEbur128(stderr) {
  const frames = [];
  for (const m of stderr.matchAll(/\bt:\s*([\d.]+)\s+TARGET:\S+\s+LUFS\s+M:\s*(-?[\d.]+|-inf|nan)\s+S:\s*(-?[\d.]+|-inf|nan)/g)) {
    const num = (x) => (/^-?[\d.]+$/.test(x) ? Number(x) : -Infinity);
    frames.push({ t: Number(m[1]), m: num(m[2]), s: num(m[3]) });
  }
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const pick = (re) => {
    const m = summary.match(re);
    return m ? Number(m[1]) : null;
  };
  return {
    frames,
    integratedLufs: pick(/I:\s*(-?[\d.]+)\s*LUFS/),
    lraLu: pick(/LRA:\s*(-?[\d.]+)\s*LU/),
    truePeakDbtp: pick(/Peak:\s*(-?[\d.]+|-inf)\s*dBFS/),
  };
}

/**
 * How the sound ends, from momentary loudness (400 ms windows every 100 ms): the last audible moment,
 * the silence after it up to the last frame, and "fade" (≥ 6 LU lower in the last half second than
 * 1.5–2.5 s before) or "cut".
 */
export function soundEnding(frames, duration) {
  const audible = frames.filter((f) => f.m > AUDIBLE_LUFS);
  if (!audible.length) return { type: "none", lastAudibleS: null, silentTailS: duration ?? null };
  const tA = audible[audible.length - 1].t;
  const end = frames.filter((f) => f.t > tA - 0.5 && f.t <= tA && f.m > -Infinity).map((f) => f.m);
  const before = frames.filter((f) => f.t >= tA - 2.5 && f.t <= tA - 1.5 && f.m > -Infinity).map((f) => f.m);
  const levelEnd = end.length ? Math.max(...end) : null;
  const levelBefore = before.length ? median(before) : null;
  const type = levelEnd != null && levelBefore != null && levelBefore - levelEnd >= 6 ? "fade" : "cut";
  return { type, lastAudibleS: tA, silentTailS: duration != null ? Math.max(0, Math.round((duration - tA) * 1000) / 1000) : null };
}

export function loudness(file, durationS, o = {}) {
  const { ffmpeg } = binaries(o);
  const r = run(ffmpeg, ["-hide_banner", "-nostats", "-v", "verbose", "-i", input(file), "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"]);
  if (r.status !== 0) throw new Error(`ffmpeg ebur128 failed: ${r.stderr.split("\n").slice(-5).join(" ").trim()}`);
  const e = parseEbur128(r.stderr);
  const shortMax = Math.max(...e.frames.map((f) => f.s).filter((x) => x > -Infinity), -Infinity);
  return {
    integratedLufs: e.integratedLufs,
    lraLu: e.lraLu,
    truePeakDbtp: e.truePeakDbtp,
    shortTermMaxOverIntegratedLu: e.integratedLufs != null && shortMax > -Infinity ? Math.round((shortMax - e.integratedLufs) * 10) / 10 : null,
    ending: soundEnding(e.frames, durationS),
  };
}

/** Cut times from FFmpeg scene detection; cuts closer than 0.1 s to the previous one are merged. */
export function sceneCuts(file, o = {}) {
  const { ffmpeg } = binaries(o);
  const threshold = o.sceneThreshold ?? SCENE_THRESHOLD;
  const r = run(ffmpeg, ["-hide_banner", "-nostats", "-i", input(file), "-map", "0:v:0", "-vf", `scale=${SCENE_WIDTH}:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  if (r.status !== 0) throw new Error(`ffmpeg scene detection failed: ${r.stderr.split("\n").slice(-5).join(" ").trim()}`);
  const cuts = [];
  for (const m of r.stderr.matchAll(/Parsed_showinfo[^\n]*?pts_time:\s*([\d.]+)/g)) {
    const t = Number(m[1]);
    if (!cuts.length || t - cuts[cuts.length - 1] >= 0.1) cuts.push(Math.round(t * 1000) / 1000);
  }
  return { threshold, width: SCENE_WIDTH, cuts };
}

export function shotStats(cuts, duration) {
  const t = [0, ...cuts.filter((c) => c > 0 && c < duration), duration];
  const lengths = [];
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > 1e-6) lengths.push(Math.round((t[i] - t[i - 1]) * 1000) / 1000);
  const q1 = quantile(lengths, 0.25);
  const q3 = quantile(lengths, 0.75);
  return { count: lengths.length, medianS: median(lengths), iqrS: q1 == null ? null : [q1, q3], lengths };
}

/** The judge's defect signals (E1.2), when dist/main/craft is built. */
async function craftDefects(file, o) {
  const p = path.join(repoRoot, "dist", "main", "craft", "signals", "review.js");
  if (!fs.existsSync(p)) return { status: "not_built", why: "dist/main/craft is missing: npx tsc -p src/craft/tsconfig.json" };
  const { reviewMedia } = createRequire(import.meta.url)(p);
  const { ffmpeg, ffprobe } = binaries(o);
  const report = await reviewMedia(file, { origin: null, ffmpeg, ffprobe });
  return {
    status: "ok",
    engine: report.engine,
    findings: report.findings.map((f) => ({ code: f.code, severity: f.severity, time: f.time })),
    skipped: report.skipped,
  };
}

/** All measurements of one file. */
export async function measure(file, o = {}) {
  if (!fs.existsSync(file)) throw new Error(`no such file: ${file}`);
  const pr = probe(file, o);
  const out = {
    schema: MEASURE_SCHEMA,
    file: path.basename(file),
    sha256: await sha256File(file),
    durationS: pr.durationS,
    width: pr.video?.width ?? null,
    height: pr.video?.height ?? null,
    fps: pr.video?.fps ?? null,
    video: pr.video,
    audio: Boolean(pr.audio),
    audioStream: pr.audio,
    container: pr.container,
    sizeBytes: pr.sizeBytes,
    tags: pr.tags,
    signatureRisks: pr.signatureRisks,
    loudness: null,
    shots: null,
    ocr: { status: "not_measured", why: "no OCR engine in stage 0 (logging.md §2): check text by eye" },
    defectsV0: null,
  };
  if (pr.audio) out.loudness = loudness(file, pr.durationS, o);
  if (pr.video && pr.durationS) {
    const sc = sceneCuts(file, o);
    out.shots = { ...shotStats(sc.cuts, pr.durationS), cuts: sc.cuts, threshold: sc.threshold, scaledWidth: sc.width };
  }
  if (o.craft) {
    try {
      out.defectsV0 = await craftDefects(file, o);
    } catch (e) {
      out.defectsV0 = { status: "error", why: String(e?.message || e) };
    }
  }
  return out;
}
