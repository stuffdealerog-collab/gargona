// The sounds of ВЗ.33 (note 27 §3.5), measured as they are on disk (no app needed):
//   node test/motion-sounds.mjs        (ffmpeg on PATH, or FFMPEG=<path>)
//  - ui/strike, ui/look, ui/coil: 48 kHz mono 16-bit, ≤ 300 ms, −27 LUFS ± 0.5 (inside −30…−24), true peak ≤ −1 dBTP;
//  - video/strike, look, coil: ≤ 300 ms, −14 LUFS ± 0.5; video/logo: 0.9…1.0 s, −14 LUFS ± 0.5; all ≤ −1 dBTP;
//  - loudness.json says what the files measure; the generator is ours (no sample, no service);
//  - the installer leaves the sources out (electron-builder.yml), and a built renderer carries the three
//    studio sounds (the in-app checks — off by default, quiet with reduced motion — are in test/vz-ui.mjs A).
// Loudness is FFmpeg's ebur128; a sound shorter than one 400 ms block is measured looped to 3 s.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measure, RATE, TARGETS } from "../assets/sounds/make-sounds.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "assets", "sounds");
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

const report = JSON.parse(fs.readFileSync(path.join(dir, "loudness.json"), "utf8"));
const files = {
  "ui/strike.wav": { target: TARGETS.ui, max: 0.3 },
  "ui/look.wav": { target: TARGETS.ui, max: 0.3 },
  "ui/coil.wav": { target: TARGETS.ui, max: 0.3 },
  "video/strike.wav": { target: TARGETS.video, max: 0.3 },
  "video/look.wav": { target: TARGETS.video, max: 0.3 },
  "video/coil.wav": { target: TARGETS.video, max: 0.3 },
  "video/logo.wav": { target: TARGETS.video, max: 1.0, min: 0.9 },
};
ok(TARGETS.ui >= -30 && TARGETS.ui <= -24, `the studio's target ${TARGETS.ui} LUFS is inside −30…−24 (§3.5)`);
for (const [rel, want] of Object.entries(files)) {
  const file = path.join(dir, rel);
  if (!fs.existsSync(file)) {
    ok(false, `${rel} exists`);
    continue;
  }
  const head = fs.readFileSync(file).subarray(0, 44);
  const fmt = head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WAVE" && head.readUInt16LE(20) === 1 && head.readUInt16LE(22) === 1 && head.readUInt32LE(24) === RATE && head.readUInt16LE(34) === 16;
  const m = measure(file);
  ok(fmt, `${rel}: PCM 48 kHz mono 16-bit`);
  ok(m.seconds <= want.max + 1e-6 && m.seconds >= (want.min ?? 0.05), `${rel}: ${m.seconds} s (≤ ${want.max} s${want.min ? `, ≥ ${want.min} s` : ""})`);
  ok(Math.abs(m.lufs - want.target) <= 0.5, `${rel}: ${m.lufs} LUFS${m.looped ? " (looped)" : ""} — loudness-normalised to ${want.target} LUFS (ebur128)`);
  ok(m.truePeak <= -1, `${rel}: true peak ${m.truePeak} dBTP ≤ −1`);
  const r = report.files[rel];
  ok(!!r && Math.abs(r.lufs - m.lufs) <= 0.2, `${rel}: loudness.json agrees (${r?.lufs} LUFS)`);
}
ok(/make-sounds\.mjs/.test(report.generatedBy), "made by assets/sounds/make-sounds.mjs (offline synthesis, no samples, no service)");
const builder = fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8");
ok(/"!assets\/sounds\/\*\*\/\*"/.test(builder), "the installer leaves assets/sounds out (the app plays them from its bundle)");
const built = path.join(root, "dist", "renderer", "assets");
if (fs.existsSync(built)) {
  const wavs = fs.readdirSync(built).filter((f) => /^(strike|look|coil)-.*\.wav$/.test(f));
  ok(wavs.length === 3, `the built renderer carries the three studio sounds (${wavs.join(", ") || "none"})`);
} else console.log("· skipped: no dist/renderer (npx vite build) for the bundle check");
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ sound checks passed"}`);
process.exit(fails ? 1 : 0);
