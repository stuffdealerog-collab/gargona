// The interface's pure logic, without the app (no Electron, no window): the modules are imported as
// they are shipped, through Node's own TypeScript type stripping (a copy as .mts in a temp folder).
//   node test/logic-ui.mjs
//  K. keys by position (src/renderer/keys.ts, ВЗ.3a, note 27 §2.4): «х» → «[», «ъ» → «]», «№» → «3»,
//     «л» → «k», digits by e.code; Latin keys and named keys stay as they are
//  S. the Setup comet's steps (src/renderer-next/setup/stepped.ts, ВЗ.28, rule Х3): whole per-mille,
//     never more often than once a second, and no timer at all while the download does not move
//  B. «39 / 105 МБ» (src/renderer-next/setup/bytes.ts + the «stage.download» strings, ВЗ.1)
//  Y. YouTube links (src/renderer/ws/youtube-url.ts): what a paste or the palette's «Метка-ссылка из
//     буфера» takes, and the attribution link to the video's page
//  N. client names (src/renderer/ws/client-names.ts, U1): every real MCP client keeps its name in
//     «через …»; only Gargona's own service clients are hidden
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-logic-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

let passed = 0;
let failed = 0;
const ok = (cond, msg) => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "• ok" : "✗ FAIL"}: ${msg}`);
};

/** Imports one dependency-free TypeScript module (Node strips its types). */
async function load(rel) {
  const src = fs.readFileSync(path.join(root, rel), "utf8");
  assert.ok(!/^\s*import\s(?!type\b)/m.test(src), `${rel} must stay free of runtime imports (it is checked without a bundler)`);
  const copy = path.join(tmp, `${rel.replace(/[\\/]/g, "_").replace(/\.ts$/, "")}.mts`);
  fs.writeFileSync(copy, src);
  return import(pathToFileURL(copy).href);
}

// ── K. keys ──
{
  const { keyOf } = await load("src/renderer/keys.ts");
  const cases = [
    [{ key: "х", code: "BracketLeft" }, "["],
    [{ key: "ъ", code: "BracketRight" }, "]"],
    [{ key: "Х", code: "BracketLeft" }, "["],
    [{ key: "№", code: "Digit3" }, "3"],
    [{ key: "1", code: "Digit1" }, "1"],
    [{ key: "л", code: "KeyK" }, "k"],
    [{ key: "Ы", code: "KeyS" }, "s"],
    [{ key: "б", code: "Comma" }, ","],
    [{ key: "ю", code: "Period" }, "."],
    [{ key: "ж", code: "Semicolon" }, ";"],
    [{ key: "э", code: "Quote" }, "'"],
    [{ key: "ё", code: "Backquote" }, "`"],
    [{ key: "K", code: "KeyK" }, "k"],
    [{ key: "[", code: "BracketLeft" }, "["],
    [{ key: "Escape", code: "Escape" }, "escape"],
    [{ key: "ArrowLeft", code: "ArrowLeft" }, "arrowleft"],
    [{ key: " ", code: "Space" }, " "],
    // Uzbek Latin: ASCII letters stay; a modifier letter (ʻ U+02BB) takes its key's position
    [{ key: "o", code: "KeyO" }, "o"],
    [{ key: "ʻ", code: "Quote" }, "'"],
  ];
  const wrong = cases.filter(([e, want]) => keyOf(e) !== want).map(([e, want]) => `${e.key}/${e.code} → ${JSON.stringify(keyOf(e))} (want ${JSON.stringify(want)})`);
  ok(wrong.length === 0, `K. keyOf: ${cases.length} keys on EN, RU and UZ layouts take their position («х»→«[», «ъ»→«]», «№»→«3», «л»→«k»)${wrong.length ? `: ${wrong.join("; ")}` : ""}`);
  ok(keyOf({ key: "ß", code: "Unidentified" }) === "ß", "K. a non-Latin character on a key without a known position stays itself");
}

// ── S. the comet's steps ──
{
  const { stepOf, nextStep } = await load("src/renderer-next/setup/stepped.ts");
  ok(stepOf(0.42371) === 0.424 && stepOf(-0.5) === 0 && stepOf(1.7) === 1, "S. a step is a whole per-mille, clamped to 0…1");
  ok(nextStep(0.3, undefined, 0, 5000) === null && nextStep(0.5, 0.5004, 0, 5000) === null && nextStep(0.5, NaN, 0, 5000) === null, "S. no value, or the same step: nothing to do — no timer at all");
  const first = nextStep(0, 0.1, 0, 5000);
  const soon = nextStep(0.1, 0.2, 1000, 1300);
  ok(first?.value === 0.1 && first.wait === 0 && soon?.value === 0.2 && soon.wait === 700, `S. the first step shows at once; the next waits out the second (${JSON.stringify({ first, soon })})`);
  // The hook's life with a fake clock: the download reports every 50 ms for 8 s, then stops.
  const shownAt = [];
  let shown = 0;
  let lastAt = 0;
  let timer = null; // { at, value }
  let timersMade = 0;
  let p;
  const effect = (now) => {
    timer = null; // the effect's clean-up clears the pending timer whenever p or shown changes
    const step = nextStep(shown, p, lastAt, now);
    if (step) {
      timer = { at: now + step.wait, value: step.value };
      timersMade++;
    }
  };
  for (let now = 0; now <= 12000; now += 10) {
    if (timer && now >= timer.at) {
      shown = timer.value;
      lastAt = now;
      shownAt.push(now);
      effect(now);
    }
    if (now % 50 === 0 && now <= 8000) {
      p = Math.min(1, now / 9000);
      effect(now);
    }
  }
  const gaps = shownAt.slice(1).map((t, i) => t - shownAt[i]);
  ok(shownAt.length >= 7 && gaps.every((d) => d >= 1000), `S. 160 progress events in 8 s move the comet ${shownAt.length} times, never twice within a second (smallest gap ${Math.min(...gaps)} ms)`);
  ok(shown === stepOf(8000 / 9000) && timer === null, `S. after the last event the comet lands on it (${shown}) and no timer is left`);
  const before = timersMade;
  for (let now = 12010; now <= 15000; now += 10) effect(now);
  ok(timersMade === before && timer === null, "S. a download that does not move makes no timer (Х3: progress changes only on events)");
}

// ── B. «39 / 105 МБ» ──
{
  const { bytesScale, BYTE_UNITS } = await load("src/renderer-next/setup/bytes.ts");
  const MB = 1024 * 1024;
  const s = bytesScale(39 * MB, 105 * MB);
  const msgs = fs.readFileSync(path.join(root, "src", "renderer-next", "setup", "messages.ts"), "utf8");
  const templates = [...msgs.matchAll(/"stage\.download":\s*"([^"]+)"/g)].map((m) => m[1]);
  const ru = templates.find((t) => /Скачиваю/.test(t)) || "";
  const text = ru.replace("{done}", String(Math.round(s.done))).replace("{total}", String(Math.round(s.total))).replace("{unit}", BYTE_UNITS.ru[s.unit]);
  // a non-breaking space keeps the number with its unit (DESIGN §7.2)
  ok(s.unit === 2 && s.digits === 0 && text === "Скачиваю 39 / 105 МБ", `B. 39 of 105 MB reads «${text}»`);
  ok(templates.length === 3 && templates.every((t) => t.includes("{done} / {total} {unit}")), `B. RU, UZ and EN all say «{done} / {total} {unit}», the unit held to its number (${templates.join(" | ")})`);
  const small = bytesScale(5.2 * MB, 8.4 * MB);
  const over = bytesScale(120 * MB, 105 * MB);
  ok(small.unit === 2 && small.digits === 1 && over.done === over.total, "B. under 10 of a unit one decimal shows; done never exceeds the total");
}

// ── Y. YouTube links ──
{
  const { isYouTubeVideoUrl, youtubeWatchUrl } = await load("src/renderer/ws/youtube-url.ts");
  const yes = ["https://www.youtube.com/watch?v=jNQXAC9IVRw&t=5", "https://youtu.be/dQw4w9WgXcQ?t=42", "youtu.be/dQw4w9WgXcQ", "https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ", "https://music.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/shorts/abcdefghijk", "https://www.youtube.com/live/abcdefghijk?si=x", "https://www.youtube.com/embed/abcdefghijk", "  https://youtu.be/dQw4w9WgXcQ  "];
  const no = ["https://example.com/video", "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv", "https://www.youtube.com/watch?v=short", "look https://youtu.be/dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ and more", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/@channel", ""];
  const missed = yes.filter((u) => !isYouTubeVideoUrl(u));
  const taken = no.filter((u) => isYouTubeVideoUrl(u));
  ok(missed.length === 0, `Y. ${yes.length} links to a YouTube video are taken (watch, youtu.be, m., music., Shorts, live, embed)${missed.length ? `: missed ${missed.join(", ")}` : ""}`);
  ok(taken.length === 0, `Y. ${no.length} other texts are not (other sites, channels, short ids, text around a link, look-alike hosts)${taken.length ? `: taken ${taken.join(", ")}` : ""}`);
  ok(youtubeWatchUrl("jNQXAC9IVRw") === "https://www.youtube.com/watch?v=jNQXAC9IVRw" && youtubeWatchUrl("abcdefghijk", true) === "https://www.youtube.com/shorts/abcdefghijk" && youtubeWatchUrl("bad") === null && youtubeWatchUrl(null) === null, "Y. the attribution link is the video's page (Shorts for a Short), nothing for a bad id");
}

// ── N. client names ──
{
  const { isServiceClient } = await load("src/renderer/ws/client-names.ts");
  const service = ["UI drive", "Gargona Brain", "GAZE", "Packaging test", "Packaging Test", "Viewer frames test", "Chat UI test", "motion e2e", "motion sandbox", "motion robust", "research-test", "test"];
  const real = ["Claude Desktop", "Claude Code", "Cursor", "Codex", "Windsurf", "Contest Studio", "Testflight bridge", ""];
  const shown = service.filter((n) => !isServiceClient(n));
  const hidden = real.filter((n) => isServiceClient(n));
  ok(shown.length === 0, `N. Gargona's own service clients are never named (${service.length})${shown.length ? `: shown ${shown.join(", ")}` : ""}`);
  ok(hidden.length === 0, `N. every real client keeps its name in «через …» — Cursor, Codex and the like are never signed as plain Claude${hidden.length ? `: hidden ${hidden.join(", ")}` : ""}`);
}

console.log(`\n${failed ? `✗ ${failed} FAILED` : `✓ ${passed} interface logic checks passed`}`);
process.exit(failed ? 1 : 0);
