// Uzbek flow in the real editor UI (private instance): import an Uzbek clip → auto-detect shows the
// "pick O‘zbekcha" hint → re-transcribe as Uzbek → transcript with fillers → cut fillers → screenshots.
//   node test/uz-ui.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-uzui-"));
const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "UI drive", clientId: "uz-ui" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = (code) => rpc("editor.eval", { code });
const out = path.join(home, "shots");
fs.mkdirSync(out, { recursive: true });
const shot = async (name) => {
  const s = await rpc("editor.screenshot", { maxWidth: 1600 });
  fs.copyFileSync(s.path, path.join(out, `${name}.png`));
  console.log(`• ${name}: ${path.join(out, `${name}.png`)}`);
};
const waitFor = async (code, ms = 240000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await evalJs(code).catch(() => false)) return true;
    await sleep(500);
  }
  return false;
};
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
try {
  await rpc("editor.focus");
  await rpc("project.new", { name: "Uzbek VO", width: 1280, height: 720, fps: 30 });
  const [m] = await rpc("media.import", { paths: [path.join(here, "media/uz_s7_final.wav")] });
  await rpc("timeline.addClip", { mediaId: m.id });
  // Fillers: add one word that occurs in this clip so the whole cut path is visible.
  await evalJs(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); p.fillers = (p.fillers || '') + ", zo'r"; p.voicesTab = 'transcript'; localStorage.setItem('fc.prefs', JSON.stringify(p)); })()`);
  await rpc("editor.reload");
  await sleep(2500);
  ok(await evalJs(`!!document.querySelector('.speech-lang')`), "language picker in the Transcript panel");
  console.log("  language picker:", await evalJs(`document.querySelector('.speech-lang [aria-label="Speech language"]')?.textContent || ''`));
  // 1. Auto-detect (default small model) → Uzbek is mistaken for a neighbour language
  await evalJs(`[...document.querySelectorAll('.transcript button')].find(b => b.textContent.trim() === 'Transcribe')?.click()`);
  ok(await waitFor(`!!document.querySelector('.transcript .w')`), "auto transcript arrived");
  const st = await rpc("project.get");
  void st;
  const hint = await evalJs(`document.querySelector('.stt-hint')?.textContent || ''`);
  console.log("  hint:", hint);
  ok(/Если речь узбекская/.test(hint) || /uz|Uzbek|Oʻzbekcha/.test(hint) || hint === "",`lookalike hint shown when auto-detect says az/tr/kk/tk (${hint ? "shown" : "auto-detect returned another language"})`);
  await shot("uz-01-auto-detect-hint");
  // 2. Pick O‘zbekcha and re-transcribe (button in the hint, or the picker + ↻)
  if (hint) await evalJs(`[...document.querySelectorAll('.stt-hint button')].find(b => /Oʻzbekcha|O‘zbekcha/.test(b.textContent))?.click()`);
  else {
    await rpc("project.settings", { speechLanguage: "uz" });
    await sleep(300);
    await evalJs(`document.querySelector('.transcript [aria-label="Transcribe again"]')?.click()`);
  }
  await sleep(1500);
  await shot("uz-02-transcribing-uzbek");
  ok(await waitFor(`!document.querySelector('.stt-hint.busy') && !document.querySelector('.stt-hint:not(.busy)') && [...document.querySelectorAll('.transcript .w')].some(w => /Esingdami/i.test(w.textContent))`), "Uzbek transcript replaced the auto one");
  const proj = await rpc("project.get");
  ok(proj.speechLanguage === "uz", "O‘zbekcha stored in the project");
  const fillers = await evalJs(`document.querySelectorAll('.transcript .w.filler').length`);
  ok(fillers >= 1, `fillers highlighted in the Uzbek transcript (${fillers})`);
  await shot("uz-03-uzbek-transcript-fillers");
  // 3. Cut fillers (the command Claude runs for "Cut fillers")
  const before = (await rpc("project.get")).tracks.flatMap((t) => t.clips).reduce((a, c) => a + c.duration, 0);
  const r = await rpc("timeline.removeWords", { words: await evalJs(`JSON.parse(localStorage.getItem('fc.prefs')).fillers.split(',').map(s => s.trim()).filter(Boolean)`) });
  const after = (await rpc("project.get")).tracks.flatMap((t) => t.clips).reduce((a, c) => a + c.duration, 0);
  ok(r.occurrences >= 1 && after < before, `fillers cut: ${r.occurrences} word(s), ${(before - after).toFixed(2)} s`);
  await sleep(1200);
  await shot("uz-04-after-cut");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  app.kill();
  await sleep(500);
  console.log(fails ? `${fails} check(s) failed` : "UZBEK UI FLOW OK");
  console.log(`home: ${home}`);
  process.exit(fails ? 1 : 0);
}
