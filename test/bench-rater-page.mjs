// The raters' offline page (bench/lib/rater-app.mjs) driven end to end in a private offscreen Electron window:
// the page's script runs under its own CSP from file://, shows the rater's pairs in the rater's order with the
// "watch first" video first, takes answers through its radio buttons, check boxes and text field, and its
// «Скачать CSV» downloads a sheet that the scorer validates (rubric §4). Never shown on screen (show: false,
// offscreen rendering, GARGONA_OFFSCREEN=1 through test/lib/electron-env.mjs), a temporary profile, file: only.
//   node test/bench-rater-page.mjs
// The same file is the Electron driver (when it runs inside Electron): electron test/bench-rater-page.mjs <page> <out.csv>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);

if (process.versions.electron) {
  // ---------------------------------------------------------------- driver (inside Electron)
  const { app, BrowserWindow, session } = await import("electron");
  process.env.GARGONA_OFFSCREEN = "1";
  const argv = process.argv.slice(process.argv.findIndex((a) => /bench-rater-page\.mjs$/.test(a)) + 1);
  const [page, out] = argv.map((x) => path.resolve(x));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gs-rater-page-"));
  app.setPath("userData", profile);
  app.disableHardwareAcceleration();
  app.on("window-all-closed", () => {});
  const done = (code, msg) => {
    if (msg) process.stderr.write(`rater-page driver: ${msg}\n`);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      /* Chromium still holds it */
    }
    app.exit(code);
  };
  setTimeout(() => done(1, "timed out"), 90000).unref();
  app.whenReady().then(async () => {
    const ses = session.fromPartition(`rater-${process.pid}`);
    const blocked = [];
    ses.webRequest.onBeforeRequest((d, cb) => {
      const ok = /^(file|data|blob|devtools):/i.test(d.url);
      if (!ok) blocked.push(d.url);
      cb({ cancel: !ok });
    });
    const saved = new Promise((resolve) => {
      ses.on("will-download", (_e, item) => {
        item.setSavePath(out);
        item.once("done", (_x, state) => resolve(state));
      });
    });
    const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { offscreen: true, session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const errors = [];
    win.webContents.on("console-message", (e, level, message) => {
      const lv = e?.level ?? level;
      const msg = e?.message ?? message;
      if (lv === "error" || lv === 3) errors.push(msg);
    });
    // native message boxes (window.confirm / alert) are real OS windows in Electron, even under show: false —
    // never let the page open one: answered in-page before anything can call them
    win.webContents.on("will-prevent-unload", (e) => e.preventDefault());
    await win.loadFile(page);
    const js = (code) => win.webContents.executeJavaScript(code, true);
    await js("window.confirm = () => true; window.alert = () => {}; window.prompt = () => null; true");
    const state = await js(`(() => {
      const help = document.getElementById("helpbox");
      const helpOpen = help.open;
      if (helpOpen) help.close();
      const nav = document.querySelectorAll("#nav button");
      const seen = [];
      for (let i = 0; i < nav.length; i++) {
        document.querySelectorAll("#nav button")[i].click();
        const pick = (name, v) => [...document.querySelectorAll('input[name="' + name + '"]')].find((x) => x.value === v).click();
        const heads = [...document.querySelectorAll(".video h2")].map((h) => h.textContent);
        const srcs = [...document.querySelectorAll("video")].map((v) => v.getAttribute("src"));
        pick("q0_main", i % 2 ? "Y" : "X");
        pick("q1_idea", "=");
        pick("lang_ok", i === 0 ? "no" : "yes");
        pick("q9_confidence", "3");
        document.getElementById("q8_defects_x-audio_clip").click();
        document.getElementById("q8_defects_y-other").click();
        const ta = document.getElementById("q10");
        ta.value = 'заметка, "в кавычках"';
        ta.dispatchEvent(new Event("input"));
        seen.push({ title: document.querySelector("#pair h2").textContent, heads, srcs, brief: document.querySelector(".brief").textContent.length });
      }
      const D = JSON.parse(document.getElementById("data").textContent);
      return { helpOpen, pairs: nav.length, seen, progress: document.getElementById("progress").textContent, title: document.title, stored: Object.keys(localStorage), id: D.id, hasSeries: "series" in D };
    })()`);
    await js(`document.getElementById("download").click(); true`);
    const result = await Promise.race([saved, new Promise((r) => setTimeout(() => r("no download"), 15000))]);
    process.stdout.write(JSON.stringify({ state, download: result, errors, blocked }) + "\n");
    win.destroy();
    done(result === "completed" ? 0 : 1, result === "completed" ? null : `download ${result}`);
  }).catch((e) => done(1, e?.stack || String(e)));
} else {
  // ---------------------------------------------------------------- test (Node)
  const { spawnSync } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const { electronEnv, assertOffscreen, OFFSCREEN_FLAGS } = await import("./lib/electron-env.mjs");
  const { loadBriefs } = await import("../bench/lib/briefs.mjs");
  const { planBlinding } = await import("../bench/lib/blind.mjs");
  const { buildRaterApps } = await import("../bench/lib/rater-app.mjs");
  const { parseCsv, toCsv } = await import("../bench/lib/files.mjs");
  const { validateRows, scoreSeries } = await import("../bench/lib/score.mjs");
  const root = path.resolve(path.dirname(self), "..");
  let failures = 0;
  const ok = (cond, msg) => {
    console.log(`${cond ? "✓" : "✗"} ${msg}`);
    if (!cond) failures++;
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gs-rp-"));
  try {
    const write = (f, s) => {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, s);
    };
    const briefs = loadBriefs(path.join(root, "docs", "bench", "briefs.md"));
    const pairsDoc = { series: "gargona-page", envs: ["gargona-v2", "claude-code"], pairs: ["B01", "B02", "B09", "B16"].map((b) => ({ brief: b, runs: { "gargona-v2": `C:/x/${b}-a.mp4`, "claude-code": `C:/x/${b}-b.mp4` } })) };
    const plan = planBlinding({ pairsDoc, raters: ["R1", "R2"], seed: "page", briefs, sideSeed: 5 });
    const raters = path.join(tmp, "raters");
    for (const p of plan.pairs) for (const s of ["x", "y"]) write(path.join(raters, p.videos[s]), "not a real video");
    for (const [r, sh] of Object.entries(plan.sheets)) write(path.join(raters, "sheets", `${r}.csv`), toCsv(sh.rows, sh.columns));
    write(path.join(raters, "sheets", "INSTRUCTION.md"), "Посмотрите оба ролика целиком.\n");
    write(path.join(raters, "sheets", "BRIEFS.md"), `# Брифы пар\n\n${plan.pairs.map((p) => {
      const b = briefs.find((x) => x.id === p.brief);
      return `## ${p.pair} · ${p.brief}\n\n${b.formatLine}\n\n${b.prompt.split("\n").map((l) => "> " + l).join("\n")}\n`;
    }).join("\n")}`);
    buildRaterApps({ outDir: raters, rubricText: fs.readFileSync(path.join(root, "docs", "bench", "rubric.md"), "utf8") });
    ok(!/gargona|claude/i.test(fs.readFileSync(path.join(raters, "rate-R2.html"), "utf8")), "the page of series «gargona-page» never names an environment");
    const out = path.join(tmp, "downloaded", "R2.csv");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const electron = createRequire(import.meta.url)("electron");
    const env = assertOffscreen(electronEnv());
    const d = spawnSync(electron, [...OFFSCREEN_FLAGS, self, path.join(raters, "rate-R2.html"), out], { env, encoding: "utf8", timeout: 120000, windowsHide: true });
    const line = (d.stdout || "").trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
    const res = line ? JSON.parse(line) : null;
    ok(d.status === 0 && res, `the page runs offscreen and its «Скачать CSV» downloads a file${d.status ? `\n${d.stderr}` : ""}`);
    if (res) {
      ok(res.state.helpOpen === true, "the instruction opens on the first visit");
      ok(res.state.pairs === 4 && res.state.title === "Оценка пар — R2", "four pairs in the navigation");
      const order = plan.sheets.R2.rows;
      ok(res.state.seen.every((s, i) => s.title.startsWith(`Пара ${order[i].pair}`)), "pairs in the rater's own order");
      ok(res.state.seen.every((s, i) => s.heads[0] === `Ролик ${order[i].shown_first} — смотреть первым` && s.srcs[0] === `videos/${order[i].pair}-${order[i].shown_first.toLowerCase()}.mp4`), "the video marked «shown first» is first, with its own file");
      ok(res.state.seen.every((s) => s.brief > 20), "the brief text is shown with every pair");
      ok(/Оценено: 4 из 4/.test(res.state.progress), `the progress counts answered pairs (${res.state.progress})`);
      ok(/^[0-9a-f]{12}$/.test(res.state.id) && !res.state.hasSeries && res.state.stored.includes(`rate/${res.state.id}/R2`), `answers are kept under the neutral page id, never the series name (${res.state.stored.join(", ")})`);
      ok(res.blocked.length === 0, `nothing outside file: was requested${res.blocked.length ? ": " + res.blocked.join(", ") : ""}`);
      ok(!res.errors.some((e) => /Content Security Policy|SyntaxError|ReferenceError|TypeError/.test(e)), `no script or CSP errors${res.errors.length ? ": " + res.errors.join(" | ") : ""}`);
    }
    if (fs.existsSync(out)) {
      const rows = parseCsv(fs.readFileSync(out, "utf8"));
      const key = { pairs: Object.fromEntries(plan.pairs.map((p) => [p.pair, { brief: p.brief, x: p.x.env, y: p.y.env }])), raters: ["R2"], envs: plan.envs };
      const v = validateRows(rows, key);
      ok(v.errors.length === 0 && v.rows.length === 4, `the downloaded sheet passes the scorer's validation${v.errors.length ? ": " + v.errors.join("; ") : ""}`);
      ok(rows[0].q8_defects_x === "audio_clip" && rows[0].q8_defects_y === "other" && rows[0].q10_notes === 'заметка, "в кавычках"' && rows[0].q9_confidence === "3", "defects, notes with quotes and commas, confidence arrive as typed");
      ok(rows.find((r) => r.pair === plan.sheets.R2.rows[0].pair).lang_ok === "no" && rows.filter((r) => r.lang_ok === "yes").length === 3, "lang_ok as answered");
      ok(Object.keys(rows[0]).join() === plan.sheets.R2.columns.join(), "the same columns in the same order as sheets/R2.csv");
      const s = scoreSeries({ key: { ...key, envs: plan.envs }, rows });
      ok(s.score.n === 4 && s.errors.length === 0, `the scorer counts the downloaded sheet (W ${s.score.W} / L ${s.score.L} / T ${s.score.T})`);
    }
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      /* the OS temp cleanup takes it */
    }
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
}
