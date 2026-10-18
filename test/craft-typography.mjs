// Typography checks (plan 18 E18.2; note 17 §5.9 Н4, Н6, Н8, Н9), each with positive and negative cases:
//  - captions: reading time per language (Н4), hanging prepositions at a line end in ru / uz (Н9),
//    Uzbek Latin with ʻ (U+02BB) kept inside words;
//  - motion maps: fallback glyphs and a missing font (Н8), kerning outliers (Н6), hanging words in
//    rendered lines (Н9), on synthetic maps and on the runtime's own facts of a real composition
//    (test/fixtures/craft/compositions/typography.html, private offscreen Electron, no network).
//   node test/craft-typography.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { loadCraft, root } from "./fixtures/craft/build.mjs";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const require = createRequire(import.meta.url);
const core = loadCraft();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-typo-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const srt = (cues) => cues.map(([a, b, text], i) => `${i + 1}\n${ts(a)} --> ${ts(b)}\n${text}\n`).join("\n");
const ts = (s) => {
  const ms = Math.round(s * 1000);
  const p = (n, k = 2) => String(n).padStart(k, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const cues = (list) => core.parseCues(srt(list));
const codes = (r, code) => r.findings.filter((f) => f.code === code);

try {
  // ---------------------------------------------------------------- Н4 reading time
  const ruText = "Сегодня мы едем на рынок за хлебом"; // 34 characters: 2.27 s at 15/s
  ok(core.readingTime(cues([[0, 1.2, ruText]])).length === 1 && core.readingTime(cues([[0, 2.5, ruText]])).length === 0, "Н4 ru: 34 characters in 1.2 s is too short, in 2.5 s it is fine (15 characters a second)");
  const uzText = "Oʻzbekiston Respublikasi poytaxti"; // 33 characters with ʻ: 2.06 s at 16/s
  const uzShort = core.readingTime(cues([[0, 1.8, uzText]]));
  ok(uzShort.length === 1 && /33 знак/.test(uzShort[0].measured) && /16 знаков в секунду, uz/.test(uzShort[0].measured) && core.readingTime(cues([[0, 2.2, uzText]])).length === 0, `Н4 uz: ʻ counts as a character and Uzbek reads at 16/s (${uzShort[0]?.measured})`);
  const enText = "This is a fairly long caption"; // 29 characters
  ok(core.readingTime(cues([[0, 1.8, enText]])).length === 0 && core.readingTime(cues([[0, 1.8, enText]]), { language: "ru" }).length === 1 && core.readingTime(cues([[0, 1.5, enText]])).length === 1, "Н4 thresholds per language: 29 characters in 1.8 s pass at 17/s (en) and fail at 15/s (ru)");
  const fast = core.readingTime(cues([[0, 0.3, "Bugun"], [0.3, 0.5, "biz"], [0.5, 0.8, "montaj"], [0.8, 1.2, "qilamiz"]]), { language: "uz" });
  const slow = core.readingTime(cues([[0, 0.5, "Bugun"], [0.5, 1.0, "biz"], [1.0, 1.5, "montaj"], [1.5, 2.0, "qilamiz"]]), { language: "uz" });
  ok(fast.length === 1 && fast[0].time[0] === 0 && fast[0].time[1] === 1.2 && /фраза из 4/.test(fast[0].measured) && slow.length === 0, "Н4 word-by-word captions are read as the phrase they make (fast phrase flagged once, slow phrase passes)");
  const karaoke = core.readingTime(cues([[0, 0.25, "Мы"], [0.25, 0.5, "Мы едем"], [0.5, 0.75, "Мы едем домой"]]));
  ok(karaoke.length === 1 && /13 знаков/.test(karaoke[0].measured) && core.readingTime(cues([[0, 0.6, "Мы"], [0.6, 1.2, "Мы едем"], [1.2, 1.8, "Мы едем домой"]])).length === 0, "Н4 growing (karaoke) captions count only the new words");
  ok(core.readingTime(core.parseCues("Просто текст без времени, очень длинный текст")).length === 0, "Н4 text without times is not judged");

  // ---------------------------------------------------------------- Н9 hanging words in captions
  const hang = (text, o) => core.hangingInCues(cues([[0, 3, text]]), o);
  ok(hang("Мы едем в\nТашкент").length === 1 && /«в» в конце строки 1/.test(hang("Мы едем в\nТашкент")[0].measured), "Н9 ru: «в» at a line end is flagged");
  ok(hang("Мы едем\nв Ташкент").length === 0 && hang("Мы едем в Ташкент").length === 0 && hang("Купили хлеб и\n").length === 0, "Н9 ru: «в» at a line start, a one-line caption and a last line pass");
  ok(hang("Хлеб и\nмолоко").length === 1 && hang("Лето, а\nпотом").length === 1 && hang("Мы стоим у\nдома").length === 1, "Н9 ru: conjunctions и, а and the preposition у are flagged too");
  const uzHang = hang("Oʻzbekiston bilan\nTojikiston");
  ok(uzHang.length === 1 && /«bilan»/.test(uzHang[0].measured) && /узбекский/.test(uzHang[0].measured), "Н9 uz Latin: «bilan» at a line end is flagged (text with ʻ U+02BB)");
  ok(hang("Bugun togʻ\nyoʻli ochiq").length === 0 && hang("Bogʻ\nva dala").length === 0, "Н9 uz Latin: a word ending in ʻ (togʻ) is a whole word, not split at the mark; «va» at a line start passes");
  ok(hang("Toshkent va\nSamarqand").length === 1 && hang("O'zbekiston va\nQozog'iston").length === 1, "Н9 uz Latin: «va» at a line end is flagged, with ʻ or with an apostrophe");
  ok(hang("Ўзбекистон ва\nТожикистон").length === 1 && hang("Go to a\nshop").length === 0 && hang("Toshkent va\nSamarqand", { language: "en" }).length === 0, "Н9 uz Cyrillic «ва» is flagged; English text and Latin outside Uzbek pass");

  // ---------------------------------------------------------------- captions through reviewCues
  const file = srt([[0, 1.0, "Сегодня мы едем на рынок за хлебом"], [1.2, 4.0, "Мы стоим в\nочереди"], [4.2, 7, "Oʻzbekiston va\nQozogʻiston"]]);
  const full = core.reviewCues(file, { mode: "full", origin: "generated" });
  const quick = core.reviewCues(file, { origin: "generated" });
  ok(codes(full, "N4.text-too-short").length === 1 && codes(full, "N9.hanging-preposition").length === 2 && codes(full, "N9.hanging-preposition").every((f) => f.severity === "minor"), "reviewCues full: Н4 once, Н9 twice (ru «в», uz «va»), style findings stay minor");
  ok(!codes(quick, "N4.text-too-short").length && !codes(quick, "N9.hanging-preposition").length, "reviewCues defects-only: no style findings");
  ok(core.validateReport(full).ok && core.validateReport(quick).ok, "both reports are valid gargona.craft-report/1");

  // ---------------------------------------------------------------- synthetic maps
  const layer = (id, text) => ({ id, name: null, contract: true, role: null, edit: null, kind: "text", selector: null, tag: "div", text, font: null });
  const mapOf = (samples, o = {}) => ({
    schema: "gargona.anim-map/1",
    composition: { width: 1920, height: 1080, fps: 30, duration: 3 },
    time: 0,
    engines: { gsap: null, waapi: true },
    layers: [...new Set(samples.map((s) => s.layer))].map((id) => layer(id, samples.find((s) => s.layer === id).text)),
    targets: [], timelines: [], groups: [], animations: [], eases: {}, labels: [], events: [], warnings: [], truncated: false,
    ...(o.noTypo ? {} : { typography: { samples } }),
  });
  const rest = (o) => ({ at: 0.5, size: 150, lines: ["X"], pairs: [], ...o });
  const synth = mapOf([
    { layer: "a", text: "Oʻzbek", from: 0, to: 1, missing: [{ family: "Display", chars: "ʻ" }], rest: null },
    { layer: "a", text: "Gʻalaba", from: 1, to: 2, missing: [{ family: "Display", chars: "ʻ" }], rest: null },
    { layer: "b", text: "Жара", from: 0, to: 2, missing: [{ family: "Nope", chars: "Жара", all: true }], rest: null },
    { layer: "c", text: "Fine", from: 0, to: 2, missing: [], rest: rest({ pairs: [["AV", -0.074, 0]] }) },
    { layer: "d", text: "AVATAR", from: 0, to: 2, missing: [], rest: rest({ pairs: [["AV", -0.074, 0.074], ["VA", -0.074, 0.07]] }) },
    { layer: "e", text: "AVATAR", from: 0, to: 2, missing: [], rest: rest({ size: 20, pairs: [["AV", -0.074, 0.074]] }) },
    { layer: "f", text: "HOLE", from: 0, to: 2, missing: [], rest: rest({ pairs: [["OL", 0, 0.2], ["LE", 0, -0.2]] }) },
    { layer: "g", text: "HOME", from: 0, to: 2, missing: [], rest: rest({ pairs: [["OM", 0, 0.1], ["ME", 0.01, -0.1]] }) },
    { layer: "h", text: "Мы едем в Ташкент", from: 0, to: 2, missing: [], rest: rest({ size: 56, lines: ["Мы едем в", "Ташкент"] }) },
    { layer: "i", text: "Мы едем в Ташкент", from: 0, to: 2, missing: [], rest: rest({ size: 56, lines: ["Мы едем", "в Ташкент"] }) },
  ]);
  ok(core.validateAnimMap(synth).length === 0 && core.validateAnimMap({ ...synth, typography: { samples: [{ layer: "zz", text: 1 }] } }).length === 1, "anim map schema: typography samples validated (an unknown layer is a problem)");
  const fb = core.fallbackGlyphs(synth);
  ok(fb.glyphs.length === 1 && fb.glyphs[0].layers[0] === "a" && fb.glyphs[0].time[0] === 0 && fb.glyphs[0].time[1] === 2 && /«ʻ» U\+02BB/.test(fb.glyphs[0].measured) && fb.fonts.length === 1 && fb.fonts[0].layers[0] === "b", "Н8: one finding per layer and font over all its texts; a missing font apart");
  const kern = core.kerningOutliers(synth);
  const kl = (id) => kern.find((h) => h.layers[0] === id);
  ok(kl("d") && /без кернинга шрифта: AV/.test(kl("d").measured) && !kl("c") && !kl("e") && kl("f") && /дыра.*OL/.test(kl("f").measured) && /налезают.*LE/.test(kl("f").measured) && !kl("g"), "Н6: lost kerning and a hole/collision flagged; kerned pairs, small text and shifts under 0.15 em pass");
  const hl = core.hangingInLayers(synth);
  ok(hl.length === 1 && hl[0].layers[0] === "h", "Н9 in rendered lines: «в» at a line end flagged, at a line start not");
  const synFull = core.reviewAnimMap(synth, { mode: "full" });
  const synQuick = core.reviewAnimMap(synth, {});
  ok(codes(synFull, "N8.fallback-glyph").length === 1 && codes(synFull, "N8.fallback-glyph")[0].severity === "major" && codes(synFull, "N8.font-missing").length === 1 && codes(synFull, "N6.kerning-outlier").length === 2 && codes(synFull, "N9.hanging-preposition").length === 1, "reviewAnimMap full: Н8 (major), font missing, Н6 ×2, Н9");
  ok(codes(synQuick, "N8.fallback-glyph").length === 1 && !codes(synQuick, "N6.kerning-outlier").length && !codes(synQuick, "N9.hanging-preposition").length, "reviewAnimMap defects-only: Н8 (a defect) only");
  const old = core.reviewAnimMap(mapOf([{ layer: "a", text: "x", from: 0, to: 1, missing: [], rest: null }], { noTypo: true }), { mode: "full" });
  const noRest = core.reviewAnimMap(mapOf([{ layer: "a", text: "x", from: 0, to: 1, missing: [], rest: null }]), { mode: "full" });
  ok(old.skipped.some((s) => s.code === "N8.fallback-glyph" && s.reason === "no-input") && noRest.skipped.some((s) => s.code === "N6.kerning-outlier") && noRest.skipped.some((s) => s.code === "N9.hanging-preposition") && !noRest.skipped.some((s) => s.code === "N8.fallback-glyph"), "a map without typography skips Н8; without a layout at rest Н6 and Н9 are skipped, Н8 still runs");
  ok([synFull, synQuick, old, noRest].every((r) => core.validateReport(r).ok), "the motion reports are valid");
  // Н7: a faked bold or italic, one finding per layer and family over all its texts
  const fake = (o) => ({ family: "Display", weight: 700, italic: false, bold: true, slant: false, faces: "400", ...o });
  const syn7 = mapOf([
    { layer: "s", text: "Bold one", from: 0, to: 1, missing: [], rest: null, synthetic: [fake()] },
    { layer: "s", text: "Bold two", from: 1, to: 2.5, missing: [], rest: null, synthetic: [fake({ weight: 800 })] },
    { layer: "t", text: "Slanted", from: 0, to: 2, missing: [], rest: null, synthetic: [fake({ weight: 400, italic: true, bold: false, slant: true })] },
    { layer: "u", text: "Fine", from: 0, to: 2, missing: [], rest: null },
  ]);
  const h7 = core.syntheticStyles(syn7);
  const of7 = (id) => h7.find((h) => h.layers[0] === id);
  ok(core.validateAnimMap(syn7).length === 0 && core.validateAnimMap(mapOf([{ layer: "s", text: "x", from: 0, to: 1, missing: [], rest: null, synthetic: [{ family: 1 }] }])).length === 1, "anim map schema: synthetic styles validated");
  ok(h7.length === 2 && of7("s").time[0] === 0 && of7("s").time[1] === 2.5 && /жирный 700, 800/.test(of7("s").measured) && /курсив/.test(of7("t").measured) && !of7("u"), `Н7: faked bold and italic, one finding per layer over its texts (${h7.map((h) => h.measured).join(" | ")})`);
  const r7q = core.reviewAnimMap(syn7, {});
  const r7f = core.reviewAnimMap(syn7, { mode: "full" });
  ok(codes(r7q, "N7.synthetic-style").length === 2 && codes(r7q, "N7.synthetic-style").every((f) => f.severity === "major") && r7f.skipped.some((s) => s.code === "N10.type-scale" && s.reason === "not-implemented") && !r7q.skipped.some((s) => s.code === "N10.type-scale") && old.skipped.some((s) => s.code === "N7.synthetic-style" && s.reason === "no-input") && core.validateReport(r7q).ok && core.validateReport(r7f).ok, "reviewAnimMap: Н7 is a defect in both modes (major); Н10 is skipped as not implemented in the full review; no typography skips Н7");

  // ---------------------------------------------------------------- the runtime on a real composition
  const electron = require("electron");
  const runMap = (args) => {
    const out = path.join(tmp, `map-${Math.random().toString(36).slice(2, 8)}.json`);
    const r = spawnSync(electron, [path.join(root, "scripts", "craft", "anim-map.mjs"), path.join(root, "test", "fixtures", "craft", "compositions", "typography.html"), "--duration", "1.5", ...args, "--out", out], { env: assertOffscreen(electronEnv()), encoding: "utf8", timeout: 120000 });
    if (r.status !== 0 || !fs.existsSync(out)) throw new Error(`anim-map failed (${r.status}):\n${r.stderr}`);
    return JSON.parse(fs.readFileSync(out, "utf8"));
  };
  const m = runMap(["--frames", "10", "--glyphs"]);
  ok(core.validateAnimMap(m).length === 0 && m.typography?.samples.length >= 17, `runtime map is valid with typography samples (${m.typography?.samples.length})`);
  const rf = core.reviewAnimMap(m, { mode: "full" });
  const on = (code) => new Set(codes(rf, code).flatMap((f) => f.layers || []));
  const n8 = on("N8.fallback-glyph");
  ok(n8.has("uz-bad") && n8.has("ru-bad") && !n8.has("uz-good") && !n8.has("ru-good") && !n8.has("generic") && /«ʻ» U\+02BB/.test(codes(rf, "N8.fallback-glyph").find((f) => f.layers[0] === "uz-bad")?.evidence.measured || ""), `Н8 runtime: ʻ and Cyrillic in a Latin-only font are fallback glyphs; full fonts and generic families pass (${[...n8]})`);
  ok([...on("N8.font-missing")].join() === "nofont", "Н8 runtime: a font that is not there at all is font-missing");
  const n6 = on("N6.kerning-outlier");
  ok(n6.has("kern-none") && n6.has("kern-split") && n6.has("kern-hole") && !n6.has("kern-good") && !n6.has("kern-small") && !n6.has("kern-anim") && !n6.has("kern-upper") && m.typography.samples.find((s) => s.layer === "kern-upper")?.rest?.pairs.some((p) => p[0] === "AV" && p[1] < -0.05), `Н6 runtime: font-kerning none, split letters and a letter off its place flagged; kerned, small, flown-in-then-still and text-transform: uppercase text pass (${[...n6]})`);
  const n9 = on("N9.hanging-preposition");
  ok(n9.has("hang-ru") && n9.has("hang-uz") && !n9.has("hang-ru-ok") && !n9.has("hang-uz-ok") && n9.size === 2, `Н9 runtime: rendered lines ending with «в» and «bilan» flagged, the others pass (${[...n9]})`);
  const n7 = on("N7.synthetic-style");
  const f7 = (id) => codes(rf, "N7.synthetic-style").find((f) => f.layers[0] === id)?.evidence.measured || "";
  ok(n7.has("syn-bold") && n7.has("syn-italic") && n7.size === 2 && /жирный 700 у «WideArial»/.test(f7("syn-bold")) && /курсив/.test(f7("syn-italic")), `Н7 runtime: bold 700 and italic of a one-face web font are faked; 500, font-synthesis: none, a family with real faces and a system font pass (${[...n7]})`);
  const anim = m.typography.samples.find((s) => s.layer === "kern-anim");
  ok(anim?.rest && anim.rest.at >= 0.8, `the flying letters are measured only once they stand still (at ${anim?.rest?.at} s)`);
  ok(core.validateReport(rf).ok, "the runtime report is valid");
  const plain = runMap([]);
  const rp = core.reviewAnimMap(plain, { mode: "full" });
  ok(plain.typography?.samples.every((s) => s.rest === null) && on.call(null, "N8.fallback-glyph") && codes(rp, "N8.fallback-glyph").length === 2 && rp.skipped.some((s) => s.code === "N6.kerning-outlier"), "a map without frames: Н8 from the map time, Н6 and Н9 skipped (no layout at rest)");
} catch (e) {
  ok(false, e.stack || e.message);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nall typography checks passed");
process.exit(failures ? 1 : 0);
