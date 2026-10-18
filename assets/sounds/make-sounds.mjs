// Gargona's sounds (ВЗ.33; note 27 §3.5): three snake sounds — удар (strike), взгляд (look), свивание
// (coil) — and the 1 s sound logo, the coil into G. Synthesised here, offline, from sines and seeded noise:
// no samples, no paid or generative service, nothing to license. The same run always writes the same files.
//
//   node assets/sounds/make-sounds.mjs           (needs ffmpeg on PATH, or FFMPEG=<path>)
//
// Two sets from the same synthesis:
//   ui/     strike, look, coil — the studio's sounds (Settings › Внешний вид › «Звуки студии», off by
//           default; silent under «Движение: Выкл» / reduced motion and during playback): ≤ 300 ms each,
//           −27 LUFS (inside the −30…−24 LUFS of §3.5). They reach the app through the renderer bundle.
//   video/  strike, look, coil and logo — for the moments' videos and the film (E20.2): −14 LUFS (the
//           social-media reference of §3.5), true peak ≤ −1 dBTP. Not packaged (electron-builder.yml).
// Loudness is measured with FFmpeg's ebur128 (EBU R 128 / ITU-R BS.1770). A sound shorter than one
// 400 ms gating block has no integrated loudness of its own, so a short sound is measured LOOPED to 3 s:
// the integrated loudness of the sound repeated back to back, i.e. of its own energy over its length. The
// logo (1 s) is measured as it is. The measured values go to loudness.json; test/motion-sounds.mjs
// measures the files again.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const RATE = 48000;
export const TARGETS = { ui: -27, video: -14 };
const FFMPEG = process.env.FFMPEG || "ffmpeg";

// ───────────────────────────── synthesis ─────────────────────────────

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Chamberlin state-variable band-pass over a buffer, centre frequency per sample. */
function bandpass(input, centreAt, q = 1.6) {
  const out = new Float64Array(input.length);
  let low = 0;
  let band = 0;
  for (let i = 0; i < input.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(centreAt(i / RATE), RATE / 6)) / RATE);
    const high = input[i] - low - band / q;
    band += f * high;
    low += f * band;
    out[i] = band;
  }
  return out;
}

/** Two one-pole low-passes: the swooshes keep their air without a hiss on top. */
function soften(input, hz = 5000) {
  const a = Math.exp((-2 * Math.PI * hz) / RATE);
  const out = new Float64Array(input.length);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    y1 = (1 - a) * input[i] + a * y1;
    y2 = (1 - a) * y1 + a * y2;
    out[i] = y2;
  }
  return out;
}

const env = (t, attack, tau) => (t < 0 ? 0 : t < attack ? t / attack : Math.exp(-(t - attack) / tau));
const raisedFade = (buf, ms) => {
  const n = Math.round((ms / 1000) * RATE);
  for (let i = 0; i < n && i < buf.length; i++) buf[buf.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
  return buf;
};

/** Удар: a soft wooden knock — a falling low body, a short upper partial and a tiny filtered click. */
function strike() {
  const len = Math.round(0.16 * RATE);
  const b = new Float64Array(len);
  const noise = rng(11);
  const click = bandpass(Float64Array.from({ length: len }, () => noise() * 2 - 1), () => 3200, 2.2);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / RATE;
    const f = 150 + 110 * Math.exp(-t / 0.018);
    ph += (2 * Math.PI * f) / RATE;
    b[i] = 0.9 * Math.sin(ph) * env(t, 0.002, 0.042) + 0.22 * Math.sin(2 * Math.PI * 720 * t) * env(t, 0.001, 0.022) + 0.35 * click[i] * env(t, 0.0005, 0.005);
  }
  return raisedFade(b, 12);
}

/** Взгляд: a glint — two bright partials gliding up a little, over a quiet lower bed. */
function look() {
  const len = Math.round(0.26 * RATE);
  const b = new Float64Array(len);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / RATE;
    const glide = 1 + 0.03 * (1 - Math.exp(-t / 0.05));
    p1 += (2 * Math.PI * 1318.5 * glide) / RATE;
    p2 += (2 * Math.PI * 1975.5 * glide) / RATE;
    b[i] = (0.6 * Math.sin(p1) + 0.28 * Math.sin(p2)) * env(t, 0.008, 0.07) + 0.25 * Math.sin(2 * Math.PI * 659.25 * t) * env(t, 0.012, 0.09);
  }
  return raisedFade(b, 20);
}

/** Свивание: a short rising swoosh that lands on one soft tone (the ring closes). */
function coil() {
  const len = Math.round(0.3 * RATE);
  const noise = rng(23);
  const swoosh = soften(bandpass(Float64Array.from({ length: len }, () => noise() * 2 - 1), (t) => 600 * Math.pow(4, Math.min(1, t / 0.22)), 2.5));
  const b = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / RATE;
    const rise = t < 0.2 ? Math.pow(t / 0.2, 1.6) : Math.exp(-(t - 0.2) / 0.025);
    b[i] = 0.55 * swoosh[i] * rise + 0.5 * Math.sin(2 * Math.PI * 523.25 * t) * env(t - 0.19, 0.006, 0.05);
  }
  return raisedFade(b, 15);
}

/** The sound logo, exactly 1 s: the coil (a longer swoosh) lands in G — a knock and an open chord on D. */
function logo() {
  const len = RATE;
  const noise = rng(37);
  const swoosh = soften(bandpass(Float64Array.from({ length: len }, () => noise() * 2 - 1), (t) => 380 * Math.pow(8, Math.min(1, t / 0.42)), 2.8), 4500);
  const b = new Float64Array(len);
  const chord = [
    [293.66, 0.42, 0.26],
    [440.0, 0.3, 0.24],
    [587.33, 0.26, 0.22],
    [1174.66, 0.08, 0.16],
  ];
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / RATE;
    const rise = t < 0.42 ? Math.pow(t / 0.42, 1.8) : Math.exp(-(t - 0.42) / 0.03);
    let v = 0.5 * swoosh[i] * rise;
    const tl = t - 0.42;
    if (tl >= 0) {
      const f = 110 + 60 * Math.exp(-tl / 0.02);
      ph += (2 * Math.PI * f) / RATE;
      v += 0.55 * Math.sin(ph) * env(tl, 0.002, 0.06);
      for (const [hz, amp, tau] of chord) v += amp * Math.sin(2 * Math.PI * hz * tl) * env(tl, 0.012, tau);
    }
    b[i] = v;
  }
  return raisedFade(b, 120);
}

export const SOUNDS = { strike, look, coil, logo };
const SETS = { ui: ["strike", "look", "coil"], video: ["strike", "look", "coil", "logo"] };

// ───────────────────────────── files and loudness ─────────────────────────────

function softClip(buf, drive) {
  let peakAbs = 0;
  for (const v of buf) peakAbs = Math.max(peakAbs, Math.abs(v));
  const k = Math.tanh(drive);
  return Float64Array.from(buf, (v) => Math.tanh((drive * v) / peakAbs) / k);
}

function wav16(samples, gain) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * gain * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** EBU R 128 of a WAV file: integrated loudness (LUFS, a short file looped to 3 s) and true peak (dBTP). */
export function measure(file, ffmpeg = FFMPEG) {
  const dur = (fs.statSync(file).size - 44) / 2 / RATE;
  const loop = dur < 0.4;
  const args = ["-hide_banner", "-nostats", ...(loop ? ["-stream_loop", "-1"] : []), "-i", file, ...(loop ? ["-t", "3"] : []), "-af", "ebur128=peak=true", "-f", "null", "-"];
  const r = spawnSync(ffmpeg, args, { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg ebur128 failed: ${(r.stderr || r.error?.message || "").slice(-400)}`);
  const summary = r.stderr.slice(r.stderr.lastIndexOf("Summary:"));
  const lufs = Number((summary.match(/I:\s+(-?[\d.]+) LUFS/) || [])[1]);
  const peak = Number((summary.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/) || [])[1]);
  return { lufs, truePeak: peak, seconds: Math.round(dur * 1000) / 1000, looped: loop };
}

function build() {
  const report = { generatedBy: "assets/sounds/make-sounds.mjs", rate: RATE, method: "ffmpeg ebur128 (EBU R 128); sounds < 0.4 s measured looped to 3 s", targets: TARGETS, files: {} };
  for (const [set, names] of Object.entries(SETS)) {
    fs.mkdirSync(path.join(here, set), { recursive: true });
    for (const name of names) {
      const dry = SOUNDS[name]();
      const file = path.join(here, set, `${name}.wav`);
      // a knock is all attack: at −14 LUFS its peaks would pass −1 dBTP, so it is softly saturated
      // (tanh, drive raised step by step) until the normalised file keeps −1 dBTP
      let m = null;
      for (let drive = 0; drive < 12; drive++) {
        const s = drive ? softClip(dry, Math.pow(1.4, drive)) : dry;
        let peakAbs = 0;
        for (const v of s) peakAbs = Math.max(peakAbs, Math.abs(v));
        let gain = 0.5 / peakAbs;
        for (let pass = 0; pass < 3; pass++) {
          fs.writeFileSync(file, wav16(s, gain));
          const now = measure(file);
          const diff = TARGETS[set] - now.lufs;
          if (Math.abs(diff) < 0.1) break;
          gain *= Math.pow(10, diff / 20);
        }
        m = measure(file);
        if (m.truePeak <= -1) break;
      }
      if (m.truePeak > -1) throw new Error(`${set}/${name}: true peak ${m.truePeak} dBTP is above −1 dBTP at ${TARGETS[set]} LUFS`);
      report.files[`${set}/${name}.wav`] = m;
      console.log(`${set}/${name}.wav  ${m.seconds} s  ${m.lufs} LUFS${m.looped ? " (looped)" : ""}  peak ${m.truePeak} dBTP`);
    }
  }
  fs.writeFileSync(path.join(here, "loudness.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
