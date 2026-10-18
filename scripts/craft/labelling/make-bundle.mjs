// A labelling bundle for the editors (plan 18 E1.5: the owner and two editors label 40 minimal pairs;
// note 17 §10.3): a folder with a static form (index.html, works offline from the disk), the pairs as
// side A and side B in a random order, and — kept apart, for the owner only — the answer key.
//
//   node scripts/craft/labelling/make-bundle.mjs [--out <folder>] [--count 40] [--seed 1] [--only D1-01,M8-02,...]
//
// Writes <out>/form/ (send this folder to the labellers: index.html, bundle.js, items/) and
// <out>/key.json (do not send: which side carries the defect). Media come from the curated minimal pairs
// (scripts/craft/make-pairs.mjs builds them when missing); motion compositions become stills rendered in
// a private offscreen window (scripts/craft/anim-map.mjs). Labels come back as labels-<name>.json files;
// scripts/craft/labelling/agreement.mjs counts accuracy and agreement (Cohen's κ, Gwet's AC1).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const value = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const OUT = path.resolve(value("--out", path.join(os.tmpdir(), "gargona-labelling")));
const COUNT = Math.max(4, Number(value("--count", 40)) || 40);
const SEED = Number(value("--seed", 1)) || 1;
const ONLY = value("--only", "") ? value("--only", "").split(",") : null;
const pairsDir = path.join(root, "test", "fixtures", "craft", "pairs");
// refuse a wrong --out before any work (nothing is removed yet)
const cleanup = checkOut(OUT);

// the curated pairs, built when missing
const built = spawnSync(process.execPath, [path.join(root, "scripts", "craft", "make-pairs.mjs")], { cwd: root, encoding: "utf8" });
if (built.status !== 0) {
  console.error(`could not build the pairs:\n${built.stderr}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, "test", "fixtures", "craft", "pairs.json"), "utf8"));

// Selection: every pair of the five stage-0 codes (М8, Н1, З6, Н3, D1/D2, controls included), then one
// pair of each other code, then the rest, until COUNT.
const V0 = ["M8", "N1", "Z6", "N3", "D1", "D2"];
const id = (p) => p.code.split(".")[0];
const chosen = [];
const take = (p) => {
  if (chosen.length < COUNT && !chosen.includes(p)) chosen.push(p);
};
if (ONLY) {
  for (const pid of ONLY) {
    const p = manifest.pairs.find((x) => x.id === pid);
    if (!p) throw new Error(`no pair ${pid}`);
    chosen.push(p);
  }
} else {
  manifest.pairs.filter((p) => V0.includes(id(p))).forEach(take);
  const seen = new Set(chosen.map(id));
  for (const p of manifest.pairs) if (!seen.has(id(p))) (seen.add(id(p)), take(p));
  manifest.pairs.forEach(take);
}

let a = SEED >>> 0;
const rnd = () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// order and sides are shuffled once per bundle: every labeller sees the same items, which makes κ and AC1 meaningful
const order = chosen.map((p) => ({ p, r: rnd() })).sort((x, y) => x.r - y.r).map((x) => x.p);

const form = path.join(OUT, "form");
for (const own of cleanup) fs.rmSync(path.join(OUT, own), { recursive: true, force: true });
fs.mkdirSync(path.join(form, "items"), { recursive: true });
const bundleId = `lb-${new Date().toISOString().slice(0, 10)}-s${SEED}`;
const items = [];
const key = {};
const shots = [];
const QUESTION = {
  video: "Посмотрите оба варианта целиком, со звуком. В каком из них брак?",
  motion: "Сравните кадры двух вариантов. В каком из них брак?",
  text: "Прочитайте субтитры двух вариантов. В каком из них ошибка?",
};
order.forEach((p, k) => {
  const n = k + 1;
  const itemId = `it${String(n).padStart(2, "0")}`;
  const dir = path.join(form, "items", itemId);
  fs.mkdirSync(dir, { recursive: true });
  const defectIsA = rnd() < 0.5;
  const sideFile = { A: defectIsA ? "defect" : "clean", B: defectIsA ? "clean" : "defect" };
  const sides = {};
  for (const s of ["A", "B"]) {
    const src = path.join(pairsDir, p.files[sideFile[s]]);
    if (p.kind === "video") {
      fs.copyFileSync(src, path.join(dir, `${s}.mp4`));
      sides[s] = { files: [`items/${itemId}/${s}.mp4`] };
    } else if (p.kind === "text") {
      const cues = fs.readFileSync(src, "utf8");
      fs.writeFileSync(path.join(dir, `${s}.srt`), cues);
      sides[s] = { files: [`items/${itemId}/${s}.srt`], text: cues };
    } else {
      const d = p.params.duration || 3;
      const t = p.expected.defect[0]?.time;
      const at = [t ? (t[0] + t[1]) / 2 : d / 2, d * 0.92].map((x) => Math.round(Math.min(d - 0.05, Math.max(0, x)) * 100) / 100);
      sides[s] = { files: at.map((x, i) => `items/${itemId}/${s}-${i + 1}.png`), times: at };
      shots.push({ file: src, width: p.params.width, height: p.params.height, duration: d, params: p.params.comp?.[sideFile[s]] ?? {}, fps: 30, shotsOnly: true, shots: at.map((x, i) => ({ at: x, out: path.join(dir, `${s}-${i + 1}.png`) })) });
    }
  }
  items.push({ n, id: itemId, kind: p.kind, question: QUESTION[p.kind], a: sides.A, b: sides.B, platform: p.context?.platform ?? null, frame: p.kind === "motion" ? [p.params.width, p.params.height] : p.params.size ?? null });
  key[itemId] = { pair: p.id, code: p.code, control: !!p.control, defectFile: defectIsA ? "A" : "B", defectSide: p.control ? null : defectIsA ? "A" : "B", expect: p.control ? "same" : defectIsA ? "A" : "B", title: p.title };
});

// stills of the motion pairs: one private offscreen Electron process (GARGONA_OFFSCREEN=1, nothing on screen)
if (shots.length) {
  const list = path.join(OUT, "shots.json");
  fs.writeFileSync(list, JSON.stringify(shots));
  const env = { ...process.env, GARGONA_OFFSCREEN: "1" };
  delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(require("electron"), [path.join(root, "scripts", "craft", "anim-map.mjs"), "--batch", list], { env, encoding: "utf8", timeout: 600000, windowsHide: true });
  fs.rmSync(list, { force: true });
  if (r.status !== 0) {
    console.error(`stills failed:\n${r.stderr}`);
    process.exit(1);
  }
}

const bundle = {
  schema: "gargona.craft-label-bundle/1",
  id: bundleId,
  created: new Date().toISOString(),
  generator: manifest.generator,
  seed: SEED,
  codes: CODE_CHOICES(),
  platformUi: PLATFORM_UI(),
  items,
};
fs.writeFileSync(path.join(form, "bundle.js"), `// generated by scripts/craft/labelling/make-bundle.mjs: the items of this bundle (no answers here)\nwindow.BUNDLE = ${JSON.stringify(bundle, null, 1)};\n`);
fs.copyFileSync(path.join(here, "index.html"), path.join(form, "index.html"));
fs.writeFileSync(path.join(OUT, "key.json"), JSON.stringify({ schema: "gargona.craft-label-key/1", bundle: bundleId, items: key }, null, 1) + "\n");
console.log(`${items.length} items (${Object.values(key).filter((x) => x.control).length} controls) → ${form}\nkey (keep it, do not send) → ${path.join(OUT, "key.json")}`);

/**
 * The output folder (checked before any work; the returned entries are removed just before writing): created when missing; reused when empty; when it holds an earlier bundle (key.json
 * of gargona.craft-label-key/1 and form/bundle.js), only that bundle's own files are replaced — form/,
 * key.json, shots.json — and everything else in it (labels the owner saved there) stays. Any other
 * non-empty folder is refused: `--out C:\Users\…\Desktop` or `--out .` must never wipe a folder.
 */
function checkOut(out) {
  if (!fs.existsSync(out)) return [];
  if (!fs.statSync(out).isDirectory()) fail(`--out ${out}: it is a file, not a folder`);
  const entries = fs.readdirSync(out);
  if (!entries.length) return [];
  let earlier = false;
  try {
    const key = JSON.parse(fs.readFileSync(path.join(out, "key.json"), "utf8"));
    earlier = key?.schema === "gargona.craft-label-key/1" && fs.statSync(path.join(out, "form", "bundle.js")).isFile();
  } catch {
    earlier = false;
  }
  if (!earlier) fail(`--out ${out}: the folder is not empty and holds no earlier labelling bundle (key.json + form/bundle.js); nothing was changed. Name a new or empty folder.`);
  return ["form", "key.json", "shots.json"];
}

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

/** What the labeller may name as the defect: the codes the pairs carry, in an editor's words. */
function CODE_CHOICES() {
  return [
    ["D1", "Чёрные кадры"],
    ["D2", "Застывшая картинка"],
    ["D3", "Вспышки, мигание"],
    ["Z6", "Перегруз звука, хрип"],
    ["Z4", "Резкий скачок громкости"],
    ["IS8", "Голос разной громкости в соседних кусках"],
    ["Z7", "Щелчок на склейке"],
    ["Z5", "Провал в полную тишину"],
    ["K10", "Поля, мыло или рывки картинки"],
    ["T2", "Склейки мимо ритма музыки"],
    ["M8", "Текст обрезан краем кадра"],
    ["N1", "Текст под кнопками площадки"],
    ["N3", "Ошибка в узбекском: ʻ или смесь алфавитов"],
    ["M11", "Быстрое движение рывками (стробинг)"],
    ["M12", "Полосы на тёмном градиенте"],
    ["other", "Другое (напишите в комментарии)"],
  ].map(([code, title]) => ({ code, title }));
}

/** Interface areas of vertical platforms (src/craft/core/motion-signals.ts PLATFORM_UI), for the overlay. */
function PLATFORM_UI() {
  try {
    const core = require(path.join(root, "dist", "main", "craft", "core", "motion-signals.js"));
    return core.PLATFORM_UI;
  } catch {
    return null;
  }
}
