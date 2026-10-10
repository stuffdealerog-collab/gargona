// Evaluate Uzbek speech recognition the way the app runs it (Engine → media.transcribe → transcribe.py)
// against reference scripts and forced-alignment word timings.
//   node test/stt-uz-eval.mjs <dir with <id>.wav + <id>.json> <vo_sections_uz.json> [--model X] [--compute int8_float16]
// The reference folder is only read.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cer, isMonotonic, quantile, startErrors, wer } from "./lib/stt-metrics.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = args[0] || "E:/CLAUDE CUSTOM/zoomer-video/assets/vo_uz";
const script = args[1] || "E:/CLAUDE CUSTOM/zoomer-video/script/vo_sections_uz.json";
if (opt("--compute")) process.env.GARGONA_STT_COMPUTE = opt("--compute");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-uzeval-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), sttPython: path.join(root, "tools/stt/.venv/Scripts/python.exe"), sttScript: path.join(root, "tools/stt/transcribe.py") });
const sections = JSON.parse(fs.readFileSync(script, "utf8")).sections;
const ids = sections.map((s) => s.id).filter((id) => fs.existsSync(path.join(dir, `${id}.wav`)));
let load = 0;
let infer = 0;
engine.on("stt-progress", ({ line }) => {
  const l = /loaded on .* in ([\d.]+)s/.exec(line);
  if (l) load = Number(l[1]);
  const t = /transcribed .* in ([\d.]+)s/.exec(line);
  if (t) infer = Number(t[1]);
});
await engine.dispatch("project.new", { name: "uz-eval" });
const rows = [];
const allErr = [];
let wSum = 0;
let wordsSum = 0;
let cSum = 0;
let charsSum = 0;
for (const id of ids) {
  const wav = path.join(dir, `${id}.wav`);
  const refText = sections.find((s) => s.id === id).text;
  const refJson = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf8"));
  const refWords = refJson.segments.flatMap((s) => s.words);
  const [m] = await engine.dispatch("media.import", { paths: [wav] });
  load = 0;
  infer = 0;
  const t0 = Date.now();
  const r = await engine.dispatch("media.transcribe", { mediaId: m.id, language: "uz", force: true, ...(opt("--model") ? { model: opt("--model") } : {}) });
  const wall = (Date.now() - t0) / 1000;
  const tr = engine.getAnalysis(m.id).transcript;
  const hypText = tr.segments.map((s) => s.text).join(" ");
  const hypWords = tr.segments.flatMap((s) => s.words);
  const w = wer(refText, hypText);
  const c = cer(refText, hypText);
  const errs = startErrors(refWords, hypWords);
  allErr.push(...errs);
  wSum += w.wer * w.words;
  wordsSum += w.words;
  const refChars = [...refText.replace(/\[[^\]]*\]/g, " ")].length;
  cSum += c * refChars;
  charsSum += refChars;
  rows.push({ id, dur: tr.duration, words: w.words, wer: w.wer, cer: c, wall, load, infer, matched: errs.length, med: quantile(errs, 0.5), p90: quantile(errs, 0.9), mono: isMonotonic(hypWords), model: r.model, device: r.device });
  const x = rows[rows.length - 1];
  console.log(`${id.padEnd(15)} ${x.dur.toFixed(1).padStart(5)}s  WER ${(x.wer * 100).toFixed(1).padStart(5)}%  CER ${(x.cer * 100).toFixed(1).padStart(5)}%  wall ${x.wall.toFixed(1)}s (load ${x.load.toFixed(1)} + asr ${x.infer.toFixed(1)})  start err med ${x.med.toFixed(3)} p90 ${x.p90.toFixed(3)} (${x.matched} words)  monotonic ${x.mono}`);
}
const totalDur = rows.reduce((a, r) => a + r.dur, 0);
const totalInfer = rows.reduce((a, r) => a + r.infer, 0);
console.log("");
console.log(`model ${rows[0]?.model} on ${rows[0]?.device}${process.env.GARGONA_STT_COMPUTE ? ` (${process.env.GARGONA_STT_COMPUTE})` : ""}`);
console.log(`TOTAL ${ids.length} files, ${wordsSum} words, ${totalDur.toFixed(1)}s audio: WER ${((wSum / wordsSum) * 100).toFixed(1)}%  CER ${((cSum / charsSum) * 100).toFixed(1)}%  ASR ${totalInfer.toFixed(1)}s (${(totalDur / Math.max(0.01, totalInfer)).toFixed(1)}x realtime)`);
console.log(`word start error over ${allErr.length} matched words: median ${quantile(allErr, 0.5).toFixed(3)}s  p90 ${quantile(allErr, 0.9).toFixed(3)}s  mean ${(allErr.reduce((a, b) => a + b, 0) / Math.max(1, allErr.length)).toFixed(3)}s`);
fs.writeFileSync(path.join(tmp, "uz-eval.json"), JSON.stringify({ rows, allErrMedian: quantile(allErr, 0.5), allErrP90: quantile(allErr, 0.9) }, null, 2));
console.log(`details: ${path.join(tmp, "uz-eval.json")}`);
engine.shutdown();
process.exit(0);
