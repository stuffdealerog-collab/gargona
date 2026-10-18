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

// ── M. the motion register (ВЗ.3b, note 27 Х1–Х5, §5.6 «Реестр анимаций», «Циклы») ──
{
  const { CSS_MOTION, JS_MOTION, REJECTED_MOTION, REJECTED_CODE } = await load("src/renderer-next/motion-registry.ts");
  /** Everything the renderer ships: src/renderer and src/renderer-next, without the design playground. */
  const walk = (dir, out = []) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (d.name !== "playground" && d.name !== "node_modules") walk(p, out);
      } else if (/\.(css|tsx?|html)$/.test(d.name)) out.push(p);
    }
    return out;
  };
  const files = [...walk(path.join(root, "src", "renderer")), ...walk(path.join(root, "src", "renderer-next"))];
  const rel = (p) => path.relative(root, p).replace(/\\/g, "/");
  const keyframes = new Map();
  const loops = [];
  const longRuns = [];
  const untagged = [];
  const unknownTags = [];
  const rejectedCode = [];
  const sec = (v) => (/ms$/.test(v) ? parseFloat(v) / 1000 : parseFloat(v));
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    if (!/motion-registry\.ts$/.test(f)) for (const m of src.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)) keyframes.set(m[1], rel(f));
    // endless loops: CSS `infinite` in an animation, JS iterations: Infinity
    for (const m of src.matchAll(/animation(?:-iteration-count)?\s*:[^;}{]*\binfinite\b/g)) loops.push(`${rel(f)}: ${m[0].slice(0, 90)}`);
    for (const m of src.matchAll(/iterations\s*:\s*Infinity/g)) loops.push(`${rel(f)}: ${m[0]}`);
    // a repeated animation (an indicator without a percent) runs ≤ 5 s in all (Х3, «щель ≤ 5 с»)
    if (f.endsWith(".css")) for (const m of src.matchAll(/animation\s*:\s*([A-Za-z0-9_-]+)\s+([\d.]+m?s)\b[^;}]*?\s(\d+)\s*(?:;|\}|\/\*|$)/gm)) {
      const n = Number(m[3]);
      if (n >= 2 && sec(m[2]) * n > 5.0001) longRuns.push(`${rel(f)}: ${m[1]} ${m[2]} × ${n}`);
    }
    if (/\.(tsx?)$/.test(f) && !/motion\.ts$|motion-registry\.ts$/.test(f)) {
      const fileTag = /motion-id \(file\):\s*([a-z0-9-]+)/.exec(src)?.[1];
      if (fileTag && !JS_MOTION[fileTag]) unknownTags.push(`${rel(f)}: ${fileTag}`);
      const lines = src.split(/\r?\n/);
      lines.forEach((line, i) => {
        if (!/\.animate\(/.test(line)) return;
        if (fileTag) return;
        const near = lines.slice(Math.max(0, i - 16), i + 1).join("\n");
        const tags = [...near.matchAll(/motion-id:\s*([a-z0-9-]+)/g)].map((x) => x[1]);
        const tag = tags[tags.length - 1];
        if (!tag) untagged.push(`${rel(f)}:${i + 1}`);
        else if (!JS_MOTION[tag]) unknownTags.push(`${rel(f)}:${i + 1}: ${tag}`);
      });
      for (const r of REJECTED_CODE) if (new RegExp(r.pattern).test(src)) rejectedCode.push(`${rel(f)}: ${r.why}`);
    }
  }
  const unregistered = [...keyframes].filter(([k]) => !CSS_MOTION[k]).map(([k, f]) => `${k} (${f})`);
  const rejected = [...keyframes].filter(([k]) => REJECTED_MOTION[k]).map(([k, f]) => `${k} (${f}): ${REJECTED_MOTION[k]}`);
  ok(keyframes.size > 40, `M. the register sees the shipped keyframes (${keyframes.size} in ${files.length} files)`);
  ok(unregistered.length === 0, `M. every @keyframes has an id and a job in the register (Х1)${unregistered.length ? `: ${unregistered.join(", ")}` : ""}`);
  ok(rejected.length === 0, `M. nothing from «Отклонено и почему» ships (pulse of the crown, moving hatch, breathing nest, hairline, skeleton flicker, scan line, …)${rejected.length ? `: ${rejected.join("; ")}` : ""}`);
  ok(loops.length === 0, `M. no endless loop in CSS or JS: at rest nothing moves (Х3)${loops.length ? `: ${loops.join("; ")}` : ""}`);
  ok(longRuns.length === 0, `M. a repeated indicator runs ≤ 5 s in all, then stands still${longRuns.length ? `: ${longRuns.join("; ")}` : ""}`);
  ok(untagged.length === 0 && unknownTags.length === 0, `M. every element.animate() names its register id (motion-id)${untagged.length ? ` — untagged: ${untagged.join(", ")}` : ""}${unknownTags.length ? ` — unknown: ${unknownTags.join(", ")}` : ""}`);
  ok(rejectedCode.length === 0, `M. no rejected motion in code (circular theme reveal, frame glow, shaking field, rotating placeholder)${rejectedCode.length ? `: ${rejectedCode.join("; ")}` : ""}`);
  const ids = new Set([...Object.values(CSS_MOTION), ...Object.values(JS_MOTION)].map((e) => e.job));
  ok([...ids].every((j) => ["cause", "state", "progress", "claude", "boot"].includes(j)), `M. each job is one of the four of Х1 (or the kept intro): ${[...ids].join(", ")}`);
}

// ── H. repeat and habituation (Х4, src/renderer-next/motion-habit.ts) ──
{
  const { peakVariant, peakShows, REPEAT_MS, FULL_SHOWS } = await load("src/renderer-next/motion-habit.ts");
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const t0 = 1_000_000;
  const a = peakVariant("seen", "p1", t0, store);
  const b = peakVariant("seen", "p1", t0 + 60_000, store);
  const c = peakVariant("seen", "p2", t0 + 61_000, store);
  const d = peakVariant("seen", "p1", t0 + 60_000 + REPEAT_MS + 1, store);
  ok(a === "full" && b === "fast" && c === "full" && d === "full", `H. the same action again within 10 min plays the fast variant; another action or a later one the full (${[a, b, c, d].join(", ")})`);
  for (let i = 0; i < 10; i++) peakVariant("seen", `k${i}`, t0 + 10 * REPEAT_MS * (i + 2), store);
  const later = peakVariant("seen", "fresh", t0 + 100 * REPEAT_MS, store);
  ok(peakShows("seen", store) > FULL_SHOWS && later === "fast", `H. after the fifth show the peak is fast for good (${peakShows("seen", store)} shows → ${later})`);
  // one Claude turn touching many clips is one show of the afterglow (not one per clip): the whole batch
  // plays one variant, and only a clip touched again within 10 min is fast by its own repeat
  {
    const mem2 = new Map();
    const st2 = { getItem: (k) => (mem2.has(k) ? mem2.get(k) : null), setItem: (k, v) => mem2.set(k, String(v)) };
    const batch = Array.from({ length: 8 }, (_, i) => peakVariant("afterglow", `c${i}`, t0 + i, st2, "turn-1"));
    const again = peakVariant("afterglow", "c0", t0 + 100, st2, "turn-2");
    const fresh = peakVariant("afterglow", "c9", t0 + 200, st2, "turn-3");
    ok(batch.every((v) => v === "full") && peakShows("afterglow", st2) === 3 && again === "fast" && fresh === "full", `H. one turn touching 8 clips counts one show and plays one variant (${batch.join(",")}; shows ${peakShows("afterglow", st2)}; a clip again ${again}, a new turn ${fresh})`);
  }
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  ok(peakVariant("afterglow", "x", t0, broken) === "full", "H. a blocked storage never breaks a peak");
}

// ── A. activation refusals (src/renderer-next/activation/model.ts; К0a: the site's reasons in the creator's words) ──
{
  const { toLicenseError } = await load("src/renderer-next/activation/model.ts");
  const ru = "Этот код — для группы беты с нашим облачным мозгом, а она не подключается из России и Беларуси.";
  const a = toLicenseError(`cohort_region: ${ru}`);
  const b = toLicenseError(new Error("key_paused: Активация кодов этой партии временно приостановлена."));
  const c = toLicenseError("Error: grant_cap: Вы уже получили максимум бесплатных дней за год (180).");
  ok(a.code === "refused" && a.reason === "cohort_region" && a.text === ru, `A. «cohort_region: <text>» from the main process → refused with the text to show (${a.code}/${a.reason})`);
  ok(b.code === "refused" && b.reason === "key_paused" && c.code === "refused" && c.reason === "grant_cap" && /180/.test(c.text), "A. key_paused and grant_cap (an Error, an «Error: » prefix) keep their texts");
  ok(toLicenseError("rate_limited: 30").code === "rate_limited" && toLicenseError("bad_key").code === "bad_key" && toLicenseError("boom").code === "server", "A. the other codes are read as before");
}

console.log(`\n${failed ? `✗ ${failed} FAILED` : `✓ ${passed} interface logic checks passed`}`);
process.exit(failed ? 1 : 0);
