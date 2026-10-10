// Uzbek speech recognition through the app's own path (Engine → media.transcribe → transcribe.py).
// Fixture: test/media/uz_s7_final.wav (38 s, our own ElevenLabs voice-over) + its script text.
// Skips with a message when the Uzbek model has not been downloaded yet.
//   node test/stt-uz.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cer, isMonotonic, wer } from "./lib/stt-metrics.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const stt = require(path.join(root, "dist/main/shared/stt.js"));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

// ---- routing (no model needed) ----
ok(stt.sttModelFor("uz") === stt.UZBEK_STT_MODEL, `language uz → ${stt.UZBEK_STT_MODEL}`);
ok(stt.sttModelFor("UZ", "") === stt.UZBEK_STT_MODEL, "language code is case-insensitive");
ok(stt.sttModelFor("uz", "small") === "small", "an explicit model wins over the Uzbek default");
ok(stt.sttModelFor("uz", "uzbek") === stt.UZBEK_STT_MODEL, "model alias 'uzbek'");
ok(stt.sttModelFor("ru") === "small" && stt.sttModelFor("en") === "small" && stt.sttModelFor(undefined) === "small", "other languages keep the default model");
ok(!stt.sttCacheKey(stt.UZBEK_STT_MODEL).includes("/"), `cache key has no path separators (${stt.sttCacheKey(stt.UZBEK_STT_MODEL)})`);

// ---- is the model on disk? ----
const repoDir = `models--${stt.UZBEK_STT_MODEL.replace("/", "--")}`;
const caches = [process.env.GARGONA_STT_MODELS, process.env.HF_HUB_CACHE, process.env.HF_HOME && path.join(process.env.HF_HOME, "hub"), path.join(os.homedir(), ".cache", "huggingface", "hub")].filter(Boolean);
const local = fs.existsSync(stt.UZBEK_STT_MODEL) || caches.some((c) => {
  const snaps = path.join(c, repoDir, "snapshots");
  try {
    return fs.readdirSync(snaps).some((s) => fs.existsSync(path.join(snaps, s, "model.bin")));
  } catch {
    return false;
  }
});
const py = path.join(root, "tools/stt/.venv/Scripts/python.exe");
if (!local || !fs.existsSync(py)) {
  console.log(`\nSKIPPED Uzbek transcription: ${!fs.existsSync(py) ? "speech-to-text is not installed (install.ps1)" : `model ${stt.UZBEK_STT_MODEL} is not downloaded (${stt.UZBEK_STT_MODEL_SIZE}; install.ps1 -WithUzbek, or transcribe Uzbek speech once in the app)`}`);
  process.exit(fails ? 1 : 0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-uz-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), sttPython: py, sttScript: path.join(root, "tools/stt/transcribe.py") });
const d = (m, q) => engine.dispatch(m, q, { source: "system" });
try {
  await d("project.new", { name: "UZ" });
  await d("project.settings", { speechLanguage: "uz" });
  ok(engine.project.speechLanguage === "uz", "speech language stored in the project");
  const [m] = await d("media.import", { paths: [path.join(here, "media/uz_s7_final.wav")] });
  const t0 = Date.now();
  const r = await d("media.transcribe", { mediaId: m.id }); // no language: the project's setting applies
  const secs = (Date.now() - t0) / 1000;
  ok(r.model === stt.UZBEK_STT_MODEL && r.language === "uz", `routed to the Uzbek model (${r.model}, ${r.language}, ${r.device}, ${secs.toFixed(1)} s)`);
  const tr = engine.getAnalysis(m.id).transcript;
  const hyp = tr.segments.map((s) => s.text).join(" ");
  const ref = fs.readFileSync(path.join(here, "media/uz_s7_final.txt"), "utf8");
  const w = wer(ref, hyp);
  ok(w.wer <= 0.15, `WER ${(w.wer * 100).toFixed(1)}% ≤ 15% (CER ${(cer(ref, hyp) * 100).toFixed(1)}%, ${w.words} words)`);
  const words = tr.segments.flatMap((s) => s.words);
  ok(words.length > 50 && isMonotonic(words), `word timestamps monotonic (${words.length} words)`);
  const split = words.filter((w) => /^['’ʻʼ‘`]/.test(w.word));
  ok(!split.length && words.some((w) => /^zo['’ʻʼ‘`]r/i.test(w.word)), `words are not split at apostrophes (zo'r, sun'iy)${split.length ? `: ${split.map((w) => w.word).join(" ")}` : ""}`);
  const cacheFiles = fs.readdirSync(engine.mediaCacheDir(m)).filter((f) => f.startsWith("transcript_"));
  ok(cacheFiles.some((f) => f.includes("uzbek_stt") && f.endsWith("_v2_uz.json")), `transcript cached as ${cacheFiles.join(", ")}`);
  const again = Date.now();
  await d("media.transcribe", { mediaId: m.id });
  ok(Date.now() - again < 1500, "second request is served from the cache");
  // Fillers are matched apostrophe- and case-insensitively (ya’ni = ya'ni = yani).
  await d("timeline.addClip", { mediaId: m.id });
  const before = engine.project.tracks.flatMap((t) => t.clips).reduce((a, c) => a + c.duration, 0);
  const cut = await d("timeline.removeWords", { words: ["ee", "haligi", "xullas", "ya’ni", "anuv", "zoʻr"] }); // ʻ vs ' in the transcript
  const after = engine.project.tracks.flatMap((t) => t.clips).reduce((a, c) => a + c.duration, 0);
  ok(cut.occurrences >= 1 && after < before, `removeWords works on Uzbek transcripts (${cut.occurrences} word(s), ${(before - after).toFixed(2)} s cut)`);
} catch (e) {
  console.error(e);
  fails++;
}
engine.shutdown();
console.log(fails ? `\n${fails} UZBEK CHECK(S) FAILED` : "\nALL UZBEK STT TESTS PASSED");
process.exit(fails ? 1 : 0);
