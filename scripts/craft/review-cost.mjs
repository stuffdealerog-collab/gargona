// Cost of a detailed judge review (plan 18 E1.7; note 17 §11, §13), without spending anything.
// Nothing here calls Claude, the Messages API or any other network service.
//
//   node scripts/craft/review-cost.mjs                     dry run on 20 seeded 60-s video profiles (genres of 17 §6.2)
//   node scripts/craft/review-cost.mjs --dir <folder>      dry run on real files (up to --limit 20): the review plan is
//                                                          built from each file (cuts, findings, a transcript sidecar
//                                                          <name>.srt / .vtt / .txt / .json when present)
//     [--emit <folder>]                                    also write each request body with its real images (FFmpeg):
//                                                          ready for count_tokens or the paid run, which is not made here
//   node scripts/craft/review-cost.mjs --usage <file.jsonl> measured: one line per real answer, { id?, model, usage, batch?, fallback? }
//                                                          (usage = the Messages API usage object, thinking included).
//                                                          The G3 median counts only answers of the plan's model (--model);
//                                                          answers of another priced model (a fallback) are summed apart,
//                                                          lines with an unknown or missing model are left out with a warning
//                                                          each — never priced as some other model
//   common: [--model claude-sonnet-5-5] [--effort low] [--ttl 5m|1h] [--batch] [--json out.json] [--seed 1]
//
// The G3 gate (22.11) reads only measured numbers: the median of 20 reviews of 60 s ≤ $0.06 (≤ $0.03 for the
// quotas of note 04). A dry run says what the plan would cost if the token rules of thumb hold.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);

// the built craft module (dist/main/craft; nothing is compiled here: scripts/craft/lib/load.mjs)
const { loadBuilt: loadCraft, CraftNotBuilt } = await import(new URL("./lib/load.mjs", import.meta.url).href);
let core;
try {
  core = loadCraft("core/index.js");
} catch (e) {
  if (!(e instanceof CraftNotBuilt)) throw e;
  console.error(e.message);
  process.exit(4);
}

const model = value("--model", "claude-sonnet-5-5");
const effort = value("--effort", "low");
const ttl = value("--ttl", "5m");
const batch = flag("--batch");
const jsonOut = value("--json", null);
const FF = process.env.GARGONA_FFMPEG || "ffmpeg";
if (!core.PRICES[model]) {
  console.error(`unknown model ${model}: ${Object.keys(core.PRICES).join(", ")}`);
  process.exit(2);
}
const usd = (x) => `$${x.toFixed(4)}`;

// ---------------------------------------------------------------- measured (usage log)
if (flag("--usage")) {
  const file = path.resolve(value("--usage"));
  // a dated snapshot id ("claude-sonnet-5-5-20261001") is priced as its model; anything else unknown is not priced at all
  const priceKey = (m) => (typeof m !== "string" ? null : core.PRICES[m] ? m : core.PRICES[m.replace(/-\d{8}$/, "")] ? m.replace(/-\d{8}$/, "") : null);
  const rows = [];
  const unpriced = [];
  fs.readFileSync(file, "utf8")
    .split(/\r?\n/)
    .forEach((l, i) => {
      if (!l.trim()) return;
      const r = JSON.parse(l);
      const id = r.id ?? `#${i + 1}`;
      if (!r.usage || typeof r.usage.input_tokens !== "number") throw new Error(`${path.basename(file)}:${i + 1}: no usage object`);
      const m = priceKey(r.model);
      if (!m) {
        unpriced.push({ id, model: r.model ?? null });
        console.error(`WARN ${path.basename(file)}:${i + 1} (${id}): ${r.model ? `unknown model "${r.model}"` : "no model in the line"} — left out of every sum (not priced as ${model})`);
        return;
      }
      rows.push({ id, model: m, fallback: !!r.fallback || m !== model, usage: r.usage, ...core.usageCost(r.usage, m, { batch: !!r.batch || batch }) });
    });
  const primary = rows.filter((r) => !r.fallback);
  const others = rows.filter((r) => r.fallback);
  if (!primary.length) {
    console.error(`no priced answers of ${model} in ${path.basename(file)} (${others.length} of other models, ${unpriced.length} unpriced): nothing to measure G3 on`);
    process.exit(2);
  }
  const sum = core.summarizeCosts(primary.map((r) => r.usd));
  const byModel = {};
  for (const r of others) (byModel[r.model] ||= []).push(r.usd);
  const otherSummary = Object.fromEntries(Object.entries(byModel).map(([m, v]) => [m, { ...core.summarizeCosts(v), total: v.reduce((a, b) => a + b, 0) }]));
  console.log(`MEASURED from ${path.basename(file)}: ${primary.length} answers of ${model}${others.length ? `, ${others.length} of other models (fallbacks, summed apart)` : ""}${unpriced.length ? `, ${unpriced.length} unpriced (left out)` : ""} (prices of ${core.PRICE_DATE})`);
  for (const r of rows) console.log(`  ${String(r.id).padEnd(24)} ${r.model.padEnd(18)}${r.fallback ? " [apart]" : ""} in ${r.usage.input_tokens} · write ${r.usage.cache_creation_input_tokens ?? 0} · read ${r.usage.cache_read_input_tokens ?? 0} · out ${r.usage.output_tokens}  ${usd(r.usd)}`);
  for (const [m, x] of Object.entries(otherSummary)) console.log(`  apart: ${m} — ${x.n} answers, total ${usd(x.total)}, median ${usd(x.median)}`);
  report({ source: "measured", file, model, rows, summary: sum, others: otherSummary, unpriced });
  process.exit(0);
}

// ---------------------------------------------------------------- dry run
const rows = [];
if (flag("--dir")) {
  const { reviewMedia } = loadCraft("signals/review.js");
  const media = loadCraft("signals/media.js");
  const dir = path.resolve(value("--dir"));
  const emit = flag("--emit") ? path.resolve(value("--emit")) : null;
  if (emit) fs.mkdirSync(emit, { recursive: true });
  const files = fs.readdirSync(dir).filter((f) => /\.(mp4|mov|mkv|webm|m4v)$/i.test(f)).sort().slice(0, Number(value("--limit", 20)) || 20);
  if (!files.length) {
    console.error(`no video files in ${dir}`);
    process.exit(2);
  }
  for (const name of files) {
    const file = path.join(dir, name);
    const r = await reviewMedia(file, { origin: value("--origin", null), createdAt: new Date().toISOString() });
    const cuts = await detectedCuts(media, file);
    const facts = {
      duration: r.target.duration || 0,
      cuts,
      crops: r.findings.filter((f) => f.region && f.time).map((f) => ({ t: f.time[0], region: f.region })),
      metrics: core.metricsText(r),
      transcript: sidecarTranscript(file),
    };
    const plan = core.planReview(facts, { model, effort, ttl });
    if (emit) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-judge-img-"));
      try {
        for (const im of plan.images) im.data = await imageData(media, file, im, facts, tmp);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
      fs.writeFileSync(path.join(emit, `${name}.request.json`), JSON.stringify(core.buildJudgeRequest(plan), null, 1));
    }
    rows.push(row(name, plan, facts));
  }
} else {
  // seeded 60-s profiles over the genres of 17 §6.2 (a model of typical videos, not files)
  const seed = Number(value("--seed", 1)) || 1;
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (lo, hi) => lo + (hi - lo) * rnd();
  const GENRES = {
    "talking-head-short": { dur: [45, 60], cutsPerMin: [8, 20], speech: 0.9, findings: [2, 6] },
    "product-promo-motion": { dur: [30, 60], cutsPerMin: [15, 30], speech: 0.3, findings: [3, 8] },
    "brand-film-ad": { dur: [45, 75], cutsPerMin: [15, 35], speech: 0.4, findings: [2, 6] },
    "podcast-clip": { dur: [50, 75], cutsPerMin: [4, 10], speech: 0.95, findings: [1, 4] },
    "meme-humor": { dur: [20, 45], cutsPerMin: [10, 30], speech: 0.6, findings: [1, 5] },
    "review-lesson-long": { dur: [60, 60], cutsPerMin: [6, 14], speech: 0.9, findings: [2, 6] },
  };
  const WORDS = "сегодня покажу как снять кадр у окна свет падает сбоку и лицо получается живым главное не спешить с монтажом паузы дают зрителю подумать а музыка держит темп ролика".split(" ");
  const names = Object.keys(GENRES);
  for (let k = 0; k < 20; k++) {
    const genre = names[k % names.length];
    const g = GENRES[genre];
    const duration = Math.round(between(g.dur[0], g.dur[1]));
    const nCuts = Math.round((duration / 60) * between(g.cutsPerMin[0], g.cutsPerMin[1]));
    const cuts = Array.from({ length: nCuts }, (_, i) => Math.round(((i + 0.5 + between(-0.3, 0.3)) * duration * 100) / nCuts) / 100);
    const nFind = Math.round(between(g.findings[0], g.findings[1]));
    const words = Math.round(duration * g.speech * 2.4);
    const transcript = Array.from({ length: words }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(" ");
    const metrics = Array.from({ length: nFind }, (_, i) => `Z4.loudness-jump minor ${(i * 7.3).toFixed(2)}–${(i * 7.3 + 1.2).toFixed(2)} с: на 9.4 LU громче остального (кратковременная -11.2 LUFS против -20.6 LUFS)`).join("\n");
    const crops = Array.from({ length: Math.min(6, nFind) }, (_, i) => ({ t: i * 5, region: { x: 0.1, y: 0.6, w: 0.5, h: 0.2 } }));
    const facts = { duration, cuts, crops, metrics, transcript };
    rows.push(row(`${String(k + 1).padStart(2, "0")} ${genre}`, core.planReview(facts, { model, effort, ttl }), facts));
  }
}

function row(name, plan, facts) {
  const e = core.estimateRequest(plan);
  const sc = core.reviewScenarios(e, plan, { batch });
  const pick = (n) => sc.find((s) => s.name === n).usd;
  return { name, duration: facts.duration, cuts: facts.cuts.length, images: plan.images.length, tokens: e, usd: { warmMid: pick("warm/mid"), coldMid: pick("cold/mid"), low: Math.min(...sc.map((s) => s.usd)), high: Math.max(...sc.map((s) => s.usd)) } };
}

console.log(`DRY RUN — no request was sent. ${model}, effort ${effort}, cache TTL ${ttl}${batch ? ", Batch API" : ""}; prices of ${core.PRICE_DATE}; output assumed ${core.OUTPUT_ASSUMPTION.answers} answer + 1000–3000 thinking tokens.`);
console.log("  video                           dur  cuts  imgs   cached  images  text   warm/mid  cold/mid  range");
for (const r of rows) console.log(`  ${r.name.slice(0, 30).padEnd(30)} ${String(Math.round(r.duration)).padStart(4)} ${String(r.cuts).padStart(5)} ${String(r.images).padStart(5)} ${String(r.tokens.cached).padStart(8)} ${String(r.tokens.images).padStart(7)} ${String(r.tokens.text).padStart(5)}   ${usd(r.usd.warmMid)}   ${usd(r.usd.coldMid)}  ${usd(r.usd.low)}–${usd(r.usd.high)}`);
report({ source: "estimate", model, effort, ttl, batch, rows, summary: core.summarizeCosts(rows.map((r) => r.usd.warmMid)), summaryCold: core.summarizeCosts(rows.map((r) => r.usd.coldMid)) });

function report(out) {
  const s = out.summary;
  console.log(`\n  ${out.source === "measured" ? "measured" : "estimated (warm cache, middle thinking)"}: median ${usd(s.median)}, p90 ${usd(s.p90)}, mean ${usd(s.mean)} over ${s.n}`);
  if (out.summaryCold) console.log(`  estimated, cold cache: median ${usd(out.summaryCold.median)}`);
  console.log(`  G3: median ≤ $${core.REVIEW_COST_GATE.median} ${s.gate.median ? "holds" : "FAILS"}; quotas of note 04 (≤ $${core.REVIEW_COST_GATE.quotas04}) ${s.gate.quotas04 ? "hold" : "do not hold"}${out.source === "estimate" ? " — an estimate: the gate needs the measured run" : ""}`);
  if (jsonOut) fs.writeFileSync(path.resolve(jsonOut), JSON.stringify({ priceDate: core.PRICE_DATE, ...out }, null, 1));
}

/** Cut times from the picture (the report keeps findings, not the cuts it found). */
async function detectedCuts(media, file) {
  const video = loadCraft("signals/video.js");
  const pr = await media.probe(file);
  if (!pr.video) return [];
  return video.cuts(await video.scanVideo(file, pr.video.fps));
}

function sidecarTranscript(file) {
  const base = file.replace(/\.[^.]+$/, "");
  for (const ext of [".srt", ".vtt", ".txt"]) if (fs.existsSync(base + ext)) return fs.readFileSync(base + ext, "utf8").replace(/^\d+\s*$|^[\d:.,]+ --> [\d:.,]+.*$|^WEBVTT.*$/gm, "").replace(/\n{2,}/g, "\n").trim();
  if (fs.existsSync(base + ".json")) {
    try {
      const j = JSON.parse(fs.readFileSync(base + ".json", "utf8"));
      return (j.segments || []).map((s) => s.text).join(" ");
    } catch {
      return "";
    }
  }
  return "";
}

/** A real JPEG for an image of the plan (FFmpeg, local file only). */
async function imageData(media, file, im, facts, tmp) {
  const out = path.join(tmp, `${im.kind}-${Math.random().toString(36).slice(2, 8)}.jpg`);
  const [tw, th] = core.LAYOUT.tile;
  let argv;
  if (im.kind === "sheet") {
    const m = /Лист \d+: ([\d.]+)–([\d.]+) с, (\d+) кадр/.exec(im.label);
    const [a, b, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const cols = im.width / tw;
    const rowsN = im.height / th;
    // n frames evenly over the stretch (the last row of tiles may stay partly empty)
    const fps = n / Math.max(0.1, b - a);
    argv = ["-ss", String(a), "-t", String(Math.max(0.1, b - a)), "-i", media.input(file), "-vf", `fps=${fps},scale=${tw}:${th}:force_original_aspect_ratio=decrease,pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2,tile=${cols}x${rowsN}`, "-frames:v", "1", "-q:v", "4", "-pix_fmt", "yuvj420p", out];
  } else if (im.kind === "cut") {
    const t = Number(/Склейка ([\d.]+)/.exec(im.label)[1]);
    argv = ["-ss", String(Math.max(0, t - 0.2)), "-t", "0.4", "-i", media.input(file), "-vf", `fps=10,scale=${tw}:${th}:force_original_aspect_ratio=decrease,pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2,tile=${core.LAYOUT.cutFrames}x1`, "-frames:v", "1", "-q:v", "4", "-pix_fmt", "yuvj420p", out];
  } else {
    const t = Number(/Фрагмент кадра ([\d.]+)/.exec(im.label)[1]);
    const c = facts.crops.find((x) => Math.abs(x.t - t) < 1e-3)?.region || { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    argv = ["-ss", String(t), "-i", media.input(file), "-vf", `crop=iw*${c.w.toFixed(4)}:ih*${c.h.toFixed(4)}:iw*${c.x.toFixed(4)}:ih*${c.y.toFixed(4)},scale=${core.LAYOUT.crop}:${core.LAYOUT.crop}:force_original_aspect_ratio=decrease,pad=${core.LAYOUT.crop}:${core.LAYOUT.crop}:(ow-iw)/2:(oh-ih)/2`, "-frames:v", "1", "-q:v", "4", "-pix_fmt", "yuvj420p", out];
  }
  const r = spawnSync(FF, ["-hide_banner", "-y", "-v", "error", ...argv], { encoding: "utf8" });
  if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`ffmpeg (${im.kind}): ${r.stderr.slice(0, 300)}`);
  return fs.readFileSync(out).toString("base64");
}
