// Blinding of the pairs (README §4) and the raters' sheets (rubric.md).
//
//   1. Both results of a brief are re-encoded the same way: H.264 CRF 18, the brief's frame size (fit and
//      pad, never stretched) and fps, AAC 192 kbit/s, no metadata or chapters. Loudness, duration and
//      framing are NOT changed. B05: the three clips are joined in order with 1 s of silent black between.
//   2. Files get the names p<NN>-x.mp4 / p<NN>-y.mp4; which environment is X is drawn from a secret
//      random source (not from the logged seed, so the log cannot be used to unblind).
//   3. The key (pair → environment) and the blinding log are written to a separate folder, held by
//      someone who does not rate; the key's SHA-256 goes into the log before rating starts.
//   4. Each rater gets an own sheet: own order of pairs, own "shown first" per pair, own order of Q1–Q7
//      columns (Q0 always first). Seeds and orders are in the log.
// A result that is missing (no file by the time limit) loses the brief without rating; its pair is not
// shown (rubric §4 p. 7).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { rng, shuffle } from "./stats.mjs";
import { sha256, sha256File, toCsv, writeJson } from "./files.mjs";
import { binaries, probe } from "./measure.mjs";
import { assertSafePath, inside } from "./safety.mjs";

export const BLIND_SCHEMA = "gargona.bench-blind/1";
export const KEY_SCHEMA = "gargona.bench-key/1";
export const SHEET_FIXED_HEAD = ["rater", "pair", "brief", "lang_ok", "q0_main"];
export const SHEET_DIMENSIONS = ["q1_idea", "q2_brief", "q3_edit", "q4_motion", "q5_type", "q6_sound", "q7_less_template"];
export const SHEET_FIXED_TAIL = ["q8_defects_x", "q8_defects_y", "q9_confidence", "q10_notes", "shown_first"];
export const DEFAULT_FPS = 30;
const SERIES_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The series name goes into file names (key-<series>.json): letters, digits, . _ - only. */
export function seriesName(series) {
  const s = series ?? "series";
  if (!SERIES_RE.test(String(s)) || String(s).includes("..")) throw new Error(`series "${s}": use letters, digits, . _ - only (it names the key file)`);
  return String(s);
}

const input = (f) => "file:" + path.resolve(f);
const vchain = (w, h, fps) => `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},setsar=1,format=yuv420p`;
const ENCODE = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact", "-movflags", "+faststart"];

/**
 * FFmpeg arguments for one blinded file. `sources`: one path, or several (joined with 1 s black).
 * `info(path)` returns { durationS, audio } for joined sources (probe).
 */
export function transcodeArgs(sources, out, { width, height, fps = DEFAULT_FPS }, info = null) {
  const list = Array.isArray(sources) ? sources : [sources];
  if (list.length === 1) {
    return ["-hide_banner", "-y", "-v", "error", "-i", input(list[0]), "-map", "0:v:0", "-map", "0:a:0?", "-vf", vchain(width, height, fps), ...ENCODE, input(out)];
  }
  const args = ["-hide_banner", "-y", "-v", "error"];
  const parts = [];
  let n = 0;
  const filters = [];
  const addInput = (...a) => {
    args.push(...a);
    return n++;
  };
  list.forEach((src, i) => {
    const meta = info ? info(src) : { durationS: null, audio: true };
    const vi = addInput("-i", input(src));
    filters.push(`[${vi}:v:0]${vchain(width, height, fps)}[v${i}]`);
    if (meta.audio) filters.push(`[${vi}:a:0]aresample=48000,aformat=channel_layouts=stereo[a${i}]`);
    else {
      const si = addInput("-f", "lavfi", "-t", String(meta.durationS ?? 0), "-i", "anullsrc=r=48000:cl=stereo");
      filters.push(`[${si}:a]acopy[a${i}]`);
    }
    parts.push(`[v${i}][a${i}]`);
    if (i < list.length - 1) {
      const bi = addInput("-f", "lavfi", "-t", "1", "-i", `color=c=black:s=${width}x${height}:r=${fps}`);
      const ai = addInput("-f", "lavfi", "-t", "1", "-i", "anullsrc=r=48000:cl=stereo");
      filters.push(`[${bi}:v]setsar=1,format=yuv420p[bv${i}]`, `[${ai}:a]acopy[ba${i}]`);
      parts.push(`[bv${i}][ba${i}]`);
    }
  });
  filters.push(`${parts.join("")}concat=n=${parts.length}:v=1:a=1[v][a]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]", ...ENCODE, input(out));
  return args;
}

/**
 * Plan the blinding. pairsDoc: { series, envs: [primary, baseline], pairs: [{ brief, format?: {width,
 * height, fps}, runs: { <env>: path | [paths] | null } }] }. briefs: parsed briefs.md (for the format).
 */
export function planBlinding({ pairsDoc, raters, seed, briefs = [], sideSeed = null }) {
  if (!Array.isArray(raters) || !raters.length) throw new Error("at least one rater code (R1…R6) is needed");
  for (const r of raters) if (!/^R\d+$/.test(r)) throw new Error(`rater code ${r}: use R1…R6 (no names, logging.md §5)`);
  seriesName(pairsDoc.series);
  const envs = pairsDoc.envs ?? ["gargona-v2", "claude-code"];
  if (envs.length !== 2) throw new Error("pairs.json: envs must name exactly two environments");
  // sides: secret by default; a fixed sideSeed only in tests
  const random = sideSeed != null ? rng(`${sideSeed}/sides`) : () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
  const pairs = [];
  const auto = {};
  let k = 0;
  for (const p of pairsDoc.pairs) {
    const brief = briefs.find((b) => b.id === p.brief);
    const format = { fps: DEFAULT_FPS, ...(brief?.format ?? {}), ...(p.format ?? {}) };
    if (!format.width || !format.height) throw new Error(`${p.brief}: no frame size (briefs.md or pairs.json format)`);
    const id = `p${String(++k).padStart(2, "0")}`;
    const missing = envs.filter((e) => p.runs?.[e] == null || (Array.isArray(p.runs[e]) && !p.runs[e].length));
    if (missing.length) {
      auto[id] = { brief: p.brief, missing, winner: missing.length === 1 ? envs.find((e) => e !== missing[0]) : null };
      continue;
    }
    const xFirst = random() < 0.5;
    const [xEnv, yEnv] = xFirst ? envs : [envs[1], envs[0]];
    pairs.push({ pair: id, brief: p.brief, format, x: { env: xEnv, sources: p.runs[xEnv] }, y: { env: yEnv, sources: p.runs[yEnv] }, videos: { x: `videos/${id}-x.mp4`, y: `videos/${id}-y.mp4` } });
  }
  const sheets = {};
  for (const r of raters) {
    const rr = rng(`${seed}/${r}`);
    const dims = shuffle(SHEET_DIMENSIONS, rr);
    const order = shuffle(pairs.map((p) => p.pair), rr);
    sheets[r] = {
      columns: [...SHEET_FIXED_HEAD, ...dims, ...SHEET_FIXED_TAIL],
      rows: order.map((id) => ({ rater: r, pair: id, brief: pairs.find((p) => p.pair === id).brief, shown_first: rr() < 0.5 ? "X" : "Y" })),
    };
  }
  return { schema: BLIND_SCHEMA, series: pairsDoc.series ?? null, seed: String(seed), envs, pairs, auto, sheets };
}

/** The raters' instruction: the quoted block of rubric.md §1, as is. */
export function raterInstruction(rubricText) {
  const s = rubricText.split(/\r?\n/);
  const start = s.findIndex((l) => /^##\s+1\./.test(l));
  const out = [];
  for (let i = start + 1; i < s.length && !/^##\s/.test(s[i]); i++) if (/^>/.test(s[i])) out.push(s[i].replace(/^>\s?/, ""));
  return out.join("\n").trim();
}

/**
 * Execute a plan: re-encode, write videos, sheets, the instruction and brief texts to outDir (what the
 * raters get), the key and the log to keyDir (what they never see). With dryRun: nothing is run or written; the FFmpeg commands are
 * returned.
 */
export async function runBlinding(plan, { outDir, keyDir, briefs = [], rubricText = "", dryRun = false, safety = {}, ...o }) {
  assertSafePath(outDir, "blinding output", safety);
  assertSafePath(keyDir, "key folder", safety);
  // case-insensitive on Windows, and through links: D:\Blind and d:\blind\key are the same folder
  const real = (p) => {
    let cur = path.resolve(p);
    while (!fs.existsSync(cur) && path.dirname(cur) !== cur) cur = path.dirname(cur);
    return path.join(fs.existsSync(cur) ? fs.realpathSync.native(cur) : cur, path.relative(cur, path.resolve(p)));
  };
  if (inside(keyDir, outDir) || inside(real(keyDir), real(outDir))) throw new Error("the key must not be stored inside the raters' folder");
  const series = seriesName(plan.series);
  const keyFile = path.join(keyDir, `key-${series}.json`);
  const logFile = path.join(keyDir, `blind-log-${series}.json`);
  // a second run would draw new sides and silently break the unblinding of a series already handed out
  for (const f of [keyFile, logFile, path.join(outDir, "videos"), path.join(outDir, "sheets")]) {
    if (fs.existsSync(f)) throw new Error(`${f} already exists: series "${series}" was blinded before; use a new series name and new folders (an existing key is never overwritten)`);
  }
  const { ffmpeg } = binaries(o);
  const infoCache = new Map();
  const info = (f) => {
    if (!infoCache.has(f)) {
      const pr = probe(f, o);
      infoCache.set(f, { durationS: pr.durationS, audio: Boolean(pr.audio) });
    }
    return infoCache.get(f);
  };
  const commands = [];
  const key = { schema: KEY_SCHEMA, series: plan.series, seed: plan.seed, envs: plan.envs, raters: Object.keys(plan.sheets), createdAt: new Date().toISOString(), pairs: {}, auto: plan.auto };
  for (const p of plan.pairs) {
    key.pairs[p.pair] = { brief: p.brief, x: p.x.env, y: p.y.env, sources: { x: p.x.sources, y: p.y.sources }, sourceSha256: {}, blindedSha256: {} };
    for (const side of ["x", "y"]) {
      const src = p[side].sources;
      const out = path.join(outDir, p.videos[side]);
      const args = transcodeArgs(src, out, p.format, Array.isArray(src) && src.length > 1 && !dryRun ? info : null);
      commands.push([ffmpeg, ...args]);
      if (dryRun) continue;
      for (const f of Array.isArray(src) ? src : [src]) if (!fs.existsSync(f)) throw new Error(`${p.brief} ${p[side].env}: missing ${f}`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const r = spawnSync(ffmpeg, args, { encoding: "utf8", maxBuffer: 64 << 20, windowsHide: true });
      if (r.status !== 0) throw new Error(`ffmpeg failed for ${p.videos[side]}: ${(r.stderr || r.error?.message || "").trim()}`);
      key.pairs[p.pair].sourceSha256[side] = await Promise.all((Array.isArray(src) ? src : [src]).map((f) => sha256File(f)));
      key.pairs[p.pair].blindedSha256[side] = await sha256File(out);
    }
  }
  if (dryRun) return { commands, key: null, keySha256: null };
  const keyText = JSON.stringify(key, null, 2) + "\n";
  fs.mkdirSync(keyDir, { recursive: true });
  fs.writeFileSync(keyFile, keyText, { flag: "wx" });
  const keySha256 = sha256(keyText);
  for (const [r, sheet] of Object.entries(plan.sheets)) {
    const f = path.join(outDir, "sheets", `${r}.csv`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, toCsv(sheet.rows, sheet.columns));
  }
  const instruction = raterInstruction(rubricText);
  if (instruction) fs.writeFileSync(path.join(outDir, "sheets", "INSTRUCTION.md"), instruction + "\n");
  const briefLines = plan.pairs.map((p) => {
    const b = briefs.find((x) => x.id === p.brief);
    return `## ${p.pair} · ${p.brief}\n\n${b ? b.formatLine + "\n\n" + b.prompt.split("\n").map((l) => "> " + l).join("\n") : "(brief text missing)"}\n`;
  });
  fs.writeFileSync(path.join(outDir, "sheets", "BRIEFS.md"), `# Брифы пар\n\n${briefLines.join("\n")}`);
  const ffv = spawnSync(ffmpeg, ["-version"], { encoding: "utf8", windowsHide: true }).stdout?.split("\n")[0] ?? null;
  writeJson(logFile, {
    schema: BLIND_SCHEMA,
    series: plan.series,
    seed: plan.seed,
    createdAt: key.createdAt,
    keySha256,
    keyFile: path.basename(keyFile),
    ffmpeg: ffv,
    encode: { video: "H.264 CRF 18, preset medium, fit+pad to the brief's size, brief fps", audio: "AAC 192 kbit/s 48 kHz", metadata: "stripped (-map_metadata -1, -map_chapters -1, bitexact)" },
    pairs: plan.pairs.map((p) => ({ pair: p.pair, brief: p.brief, format: p.format, videos: p.videos })),
    notShown: Object.keys(plan.auto),
    sheets: Object.fromEntries(Object.entries(plan.sheets).map(([r, s]) => [r, { columns: s.columns, order: s.rows.map((x) => x.pair), shownFirst: Object.fromEntries(s.rows.map((x) => [x.pair, x.shown_first])) }])),
  });
  return { commands, key, keyFile, keySha256 };
}
