// The raters' app (rubric.md): one self-contained HTML page per rater, next to the blinded videos, that
// shows the brief and the two videos of each pair in the rater's own order and writes the same CSV as the
// sheet (sheets/R*.csv: same columns, same rows). It works offline from the folder (file://), keeps the
// answers in the browser while rating, imports a CSV saved earlier, and never names the environments: the
// page knows only what the sheet knows (pair, brief, shown first). Built from the sheets after blinding. The
// series name never reaches the page (it may name an environment, e.g. "gargona-main"): the page is keyed by a
// neutral id — a hash of the raters' sheets, the same on every rebuild of the same blinding.
//
// The CSV functions below are embedded into the page as source (Function.prototype.toString), so the page
// and the tests run the same code; they must stay self-contained.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseCsv } from "./files.mjs";
import { SHEET_DIMENSIONS, SHEET_FIXED_HEAD, SHEET_FIXED_TAIL } from "./blind.mjs";

/** Neutral on purpose: the page must not name the environments (no "gargona" anywhere in it). */
export const APP_SCHEMA = "rater-app/1";
export const DEFECTS = ["text_outside", "subtitles_face_ui", "audio_clip", "apostrophe_or_fallback_glyph", "black_frozen", "other"];

/** One CSV cell (RFC 4180). */
export function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * The rater's sheet as CSV: `columns` as in sheets/R*.csv, `rows` [{ rater, pair, brief, shown_first }],
 * `answers` { pair: { lang_ok, q0_main, q1_idea…, q8_defects_x: [codes], q8_defects_y: [codes],
 * q9_confidence, q10_notes } }. Defect lists are joined with ";" (rubric §2). A byte-order mark lets
 * spreadsheet programs open it as UTF-8; the scorer ignores it.
 */
export function sheetCsv(columns, rows, answers) {
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [columns.map(cell).join(",")];
  for (const r of rows) {
    const a = (answers && answers[r.pair]) || {};
    const val = (c) => {
      if (c === "rater" || c === "pair" || c === "brief" || c === "shown_first") return r[c];
      if (c === "lang_ok") return a.lang_ok === "no" ? "no" : "yes";
      const v = a[c];
      if (Array.isArray(v)) return v.join(";");
      return v == null ? "" : v;
    };
    lines.push(columns.map((c) => cell(val(c))).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** Read a saved sheet back: { header, rows } (rows as objects, defect lists split). */
export function parseSheetCsv(text) {
  const src = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const body = rows.filter((r) => r.some((x) => x.trim() !== ""));
  if (!body.length) return { header: [], rows: [] };
  const header = body[0].map((h) => h.trim());
  const out = body.slice(1).map((r) => {
    const o = {};
    header.forEach((h, i) => {
      const v = (r[i] || "").trim();
      o[h] = h === "q8_defects_x" || h === "q8_defects_y" ? v.split(";").map((x) => x.trim()).filter(Boolean) : v;
    });
    return o;
  });
  return { header, rows: out };
}

/** Questions of rubric.md §2 (Q0–Q10 → text) and the defect codes with their labels. */
export function rubricQuestions(rubricText) {
  const q = {};
  const defects = {};
  for (const line of rubricText.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^\|\s*Q(\d+)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/))) q[`Q${m[1]}`] = m[2].replace(/\*\*/g, "");
    else if ((m = line.match(/^\|\s*`([a-z_]+)`\s*\|\s*(.+?)\s*\|\s*$/))) defects[m[1]] = m[2];
  }
  return { q, defects };
}

const COLUMN_Q = { q0_main: "Q0", ...Object.fromEntries(SHEET_DIMENSIONS.map((d, i) => [d, `Q${i + 1}`])), q8_defects_x: "Q8", q9_confidence: "Q9", q10_notes: "Q10" };

/**
 * The neutral id of a blinding (12 hex digits of the SHA-256 of its sheets/R*.csv): keys the answers kept in the
 * browser, so a rebuilt page finds them and two blindings never share them (file:// pages share one storage).
 */
export function blindingId(sheets) {
  const h = crypto.createHash("sha256");
  for (const [name, text] of [...sheets].sort(([a], [b]) => a.localeCompare(b))) h.update(`${name}\n${String(text).replace(/\r\n/g, "\n")}\n`);
  return h.digest("hex").slice(0, 12);
}

/** The data a rater's page carries: nothing beyond the sheet, the briefs, the videos and the rubric. */
export function appData({ id, rater, columns, rows, briefs, videos, rubricText, instruction }) {
  const { q, defects } = rubricQuestions(rubricText);
  for (const c of columns) if (![...SHEET_FIXED_HEAD, ...SHEET_DIMENSIONS, ...SHEET_FIXED_TAIL].includes(c)) throw new Error(`sheet column ${c} is not a rubric column`);
  return {
    schema: APP_SCHEMA,
    id,
    rater,
    columns,
    rows: rows.map((r) => ({ rater: r.rater, pair: r.pair, brief: r.brief, shown_first: r.shown_first })),
    briefs,
    videos,
    instruction: instruction ?? "",
    questions: Object.fromEntries(Object.entries(COLUMN_Q).map(([col, id]) => [col, { id, text: q[id] ?? id }])),
    defects: DEFECTS.map((code) => ({ code, label: defects[code] ?? code })),
  };
}

const STYLE = `
:root{--bg:#f6f5f2;--panel:#fff;--ink:#1b1b1b;--muted:#6b6b6b;--line:#dddad3;--accent:#2f5d50;--warn:#9a3b1e;--chip:#ecebe6}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--panel:#1d1d1d;--ink:#ecebe6;--muted:#a4a29c;--line:#34332f;--accent:#7fbfa9;--warn:#e08a6b;--chip:#2a2926}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
header{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:10px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
header h1{font-size:16px;margin:0}header .grow{flex:1}button,.btn{font:inherit;border:1px solid var(--line);background:var(--chip);color:var(--ink);border-radius:6px;padding:6px 12px;cursor:pointer}
button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.5;cursor:default}
nav{display:flex;flex-wrap:wrap;gap:6px;padding:10px 16px}nav button{padding:4px 9px;font-size:13px}nav button.done{border-color:var(--accent)}nav button.cur{outline:2px solid var(--accent)}
main{max-width:1280px;margin:0 auto;padding:0 16px 48px}.brief{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:8px 0 16px;white-space:pre-wrap}
.brief .fmt{color:var(--muted);font-size:13px;margin-bottom:6px}.videos{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
.video{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px}.video h2{font-size:15px;margin:0 0 8px}.video video{width:100%;max-height:70vh;background:#000;border-radius:4px}
.q{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:12px 0}.q .t{margin-bottom:8px}.q.main{border-color:var(--accent)}
.opts{display:flex;flex-wrap:wrap;gap:6px 18px}.opts label{display:inline-flex;gap:6px;align-items:center;cursor:pointer}.defects{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:4px 16px}
textarea{width:100%;min-height:64px;font:inherit;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:8px}
.muted{color:var(--muted)}.warn{color:var(--warn)}.row{display:flex;gap:8px;justify-content:space-between;margin-top:16px}
dialog{max-width:720px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink)}dialog pre{white-space:pre-wrap;font:inherit}
`;

/** The page's script (runs in the browser; the CSV functions are prepended as source). */
function pageScript() {
  /* global document, localStorage, URL, Blob, FileReader */
  const D = JSON.parse(document.getElementById("data").textContent);
  const KEY = "rate/" + D.id + "/" + D.rater;
  let answers = {};
  try {
    answers = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch (e) {
    answers = {};
  }
  let cur = 0;
  const $ = (id) => document.getElementById(id);
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(answers));
    } catch (e) {
      /* private window: the CSV is the record */
    }
    progress();
  };
  const isDone = (pair) => ["X", "Y", "="].includes((answers[pair] || {}).q0_main);
  const progress = () => {
    const done = D.rows.filter((r) => isDone(r.pair)).length;
    $("progress").textContent = "Оценено: " + done + " из " + D.rows.length;
    $("nav").querySelectorAll("button").forEach((b, i) => {
      b.classList.toggle("done", isDone(D.rows[i].pair));
      b.classList.toggle("cur", i === cur);
    });
  };
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  };
  const choice = (pair, col, values, labels) => {
    const a = (answers[pair] ||= {});
    const box = el("div", { class: "opts" });
    values.forEach((v, i) => {
      const id = col + "-" + i;
      const input = el("input", { type: "radio", name: col, id, value: v });
      if (a[col] === v) input.checked = true;
      input.addEventListener("change", () => {
        a[col] = v;
        save();
      });
      box.append(el("label", { for: id }, input, labels[i]));
    });
    return box;
  };
  const render = () => {
    const r = D.rows[cur];
    const a = (answers[r.pair] ||= {});
    const b = D.briefs[r.pair] || { formatLine: "", prompt: "" };
    const v = D.videos[r.pair];
    const order = r.shown_first === "Y" ? ["Y", "X"] : ["X", "Y"];
    const main = $("pair");
    main.replaceChildren();
    main.append(el("h2", { text: "Пара " + r.pair + " · " + (cur + 1) + " из " + D.rows.length }));
    main.append(el("div", { class: "brief" }, el("div", { class: "fmt", text: b.formatLine }), b.prompt));
    const vids = el("div", { class: "videos" });
    order.forEach((side, i) => {
      vids.append(el("div", { class: "video" }, el("h2", { text: "Ролик " + side + (i === 0 ? " — смотреть первым" : "") }), el("video", { src: v[side.toLowerCase()], controls: "", preload: "metadata", playsinline: "" })));
    });
    main.append(vids);
    const q = (col) => D.questions[col];
    main.append(el("div", { class: "q main" }, el("div", { class: "t" }, el("b", { text: q("q0_main").id + ". " }), q("q0_main").text), choice(r.pair, "q0_main", ["X", "Y", "="], ["X", "Y", "равны"])));
    main.append(el("div", { class: "q" }, el("div", { class: "t", text: "Понимаю язык ролика (если нет — отвечайте только на Q0, Q3, Q4, Q6, Q7)" }), choice(r.pair, "lang_ok", ["yes", "no"], ["да", "нет"])));
    for (const col of D.columns.filter((c) => /^q[1-7]_/.test(c))) main.append(el("div", { class: "q" }, el("div", { class: "t" }, el("b", { text: q(col).id + ". " }), q(col).text), choice(r.pair, col, ["X", "Y", "="], ["X", "Y", "="])));
    const defects = el("div", { class: "q" }, el("div", { class: "t" }, el("b", { text: "Q8. " }), q("q8_defects_x").text));
    for (const side of ["x", "y"]) {
      const col = "q8_defects_" + side;
      const list = (a[col] ||= []);
      const box = el("div", { class: "defects" });
      for (const d of D.defects) {
        const id = col + "-" + d.code;
        const input = el("input", { type: "checkbox", id });
        input.checked = list.includes(d.code);
        input.addEventListener("change", () => {
          const s = new Set(a[col] || []);
          if (input.checked) s.add(d.code);
          else s.delete(d.code);
          a[col] = D.defects.map((x) => x.code).filter((c) => s.has(c));
          save();
        });
        box.append(el("label", { for: id }, input, d.label));
      }
      defects.append(el("div", { class: "t", text: "Ролик " + side.toUpperCase() + ":" }), box);
    }
    main.append(defects);
    main.append(el("div", { class: "q" }, el("div", { class: "t" }, el("b", { text: "Q9. " }), q("q9_confidence").text), choice(r.pair, "q9_confidence", ["1", "2", "3"], ["1 — почти наугад", "2 — скорее", "3 — уверен"])));
    const notes = el("textarea", { id: "q10" });
    notes.value = a.q10_notes || "";
    notes.addEventListener("input", () => {
      a.q10_notes = notes.value;
      save();
    });
    main.append(el("div", { class: "q" }, el("div", { class: "t" }, el("b", { text: "Q10. " }), q("q10_notes").text), notes));
    main.append(el("div", { class: "row" }, el("button", { text: "← Назад", onclick: () => go(cur - 1), ...(cur === 0 ? { disabled: "" } : {}) }), isDone(r.pair) ? el("span", { class: "muted", text: "Главный вопрос отмечен" }) : el("span", { class: "warn", text: "Отметьте главный вопрос (Q0)" }), el("button", { class: "primary", text: cur === D.rows.length - 1 ? "Скачать CSV" : "Дальше →", onclick: () => (cur === D.rows.length - 1 ? download() : go(cur + 1)) })));
    progress();
    window.scrollTo(0, 0);
  };
  const go = (i) => {
    if (i < 0 || i >= D.rows.length) return;
    document.querySelectorAll("video").forEach((x) => x.pause());
    cur = i;
    render();
  };
  const csv = () => sheetCsv(D.columns, D.rows, answers);
  const download = () => {
    const missing = D.rows.filter((r) => !isDone(r.pair)).map((r) => r.pair);
    if (missing.length && !window.confirm("Главный вопрос не отмечен в парах: " + missing.join(", ") + ". Скачать всё равно?")) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv()], { type: "text/csv;charset=utf-8" }));
    a.download = D.rater + ".csv";
    document.body.append(a);
    a.click();
    a.remove();
  };
  const nav = $("nav");
  D.rows.forEach((r, i) => nav.append(el("button", { text: r.pair, title: r.brief, onclick: () => go(i) })));
  $("download").addEventListener("click", download);
  $("show").addEventListener("click", () => {
    $("csvtext").value = csv();
    $("csvbox").showModal();
  });
  $("help").addEventListener("click", () => $("helpbox").showModal());
  $("import").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      const parsed = parseSheetCsv(String(fr.result));
      let n = 0;
      for (const row of parsed.rows) {
        if (row.rater !== D.rater || !D.rows.some((r) => r.pair === row.pair)) continue;
        const a = (answers[row.pair] ||= {});
        for (const c of D.columns) if (!["rater", "pair", "brief", "shown_first"].includes(c)) a[c] = row[c];
        n++;
      }
      save();
      render();
      window.alert("Загружено пар: " + n);
    };
    fr.readAsText(file, "utf-8");
  });
  $("helptext").textContent = D.instruction;
  render();
  try {
    if (!localStorage.getItem(KEY + "/seen")) {
      $("helpbox").showModal();
      localStorage.setItem(KEY + "/seen", "1");
    }
  } catch (e) {
    $("helpbox").showModal();
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The page of one rater. */
export function raterPage(data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const script = [csvCell, sheetCsv, parseSheetCsv].map((f) => f.toString()).join("\n") + `\n(${pageScript.toString()})();`;
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src 'self' file: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Оценка пар — ${esc(data.rater)}</title>
<style>${STYLE}</style>
</head>
<body>
<header><h1>Оценка пар · ${esc(data.rater)}</h1><span id="progress" class="muted"></span><span class="grow"></span>
<button id="help" type="button">Инструкция</button><label class="btn">Загрузить CSV<input id="import" type="file" accept=".csv,text/csv" hidden></label>
<button id="show" type="button">Показать CSV</button><button id="download" type="button" class="primary">Скачать CSV</button></header>
<nav id="nav" aria-label="Пары"></nav>
<main id="pair"></main>
<dialog id="helpbox"><pre id="helptext"></pre><p class="muted">Ответы сохраняются в этом браузере. Когда закончите, нажмите «Скачать CSV» и отправьте файл ${esc(data.rater)}.csv тому, кто выдал ролики.</p><form method="dialog"><button class="primary">Понятно</button></form></dialog>
<dialog id="csvbox"><p class="muted">Если скачивание не работает, скопируйте текст и сохраните его как ${esc(data.rater)}.csv.</p><textarea id="csvtext" rows="12" readonly></textarea><form method="dialog"><button>Закрыть</button></form></dialog>
<script type="application/json" id="data">${json}</script>
<script>${script}</script>
</body>
</html>
`;
}

/**
 * Build the pages of a blinded series from its raters' folder (videos/, sheets/R*.csv, sheets/BRIEFS.md,
 * sheets/INSTRUCTION.md): writes rate-R*.html next to videos/. Never touches the key, the videos or the
 * sheets; an existing page is replaced (it holds no answers — they live in the browser and the CSV).
 */
export function buildRaterApps({ outDir, rubricText, dryRun = false }) {
  const sheetsDir = path.join(outDir, "sheets");
  if (!fs.existsSync(sheetsDir)) throw new Error(`${sheetsDir} is missing: run node bench/bench.mjs blind first`);
  const briefsMd = fs.existsSync(path.join(sheetsDir, "BRIEFS.md")) ? fs.readFileSync(path.join(sheetsDir, "BRIEFS.md"), "utf8") : "";
  const briefs = {};
  for (const block of briefsMd.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split(/\r?\n/);
    const pair = head.split("·")[0].trim();
    const body = rest.join("\n").trim().split(/\r?\n\r?\n/);
    briefs[pair] = { formatLine: (body[0] ?? "").trim(), prompt: body.slice(1).join("\n\n").split(/\r?\n/).map((l) => l.replace(/^>\s?/, "")).join("\n").trim() };
  }
  const instruction = fs.existsSync(path.join(sheetsDir, "INSTRUCTION.md")) ? fs.readFileSync(path.join(sheetsDir, "INSTRUCTION.md"), "utf8").trim() : "";
  const written = [];
  const sheets = fs.readdirSync(sheetsDir).filter((x) => /^R\d+\.csv$/.test(x)).sort().map((f) => [f, fs.readFileSync(path.join(sheetsDir, f), "utf8")]);
  const id = blindingId(sheets);
  for (const [f, text] of sheets) {
    const rater = f.replace(/\.csv$/, "");
    const header = text.replace(/^﻿/, "").split(/\r?\n/)[0].split(",").map((h) => h.trim());
    const rows = parseCsv(text);
    const videos = Object.fromEntries(rows.map((r) => [r.pair, { x: `videos/${r.pair}-x.mp4`, y: `videos/${r.pair}-y.mp4` }]));
    for (const r of rows) for (const side of ["x", "y"]) if (!fs.existsSync(path.join(outDir, videos[r.pair][side]))) throw new Error(`${videos[r.pair][side]} is missing in ${outDir}`);
    const data = appData({ id, rater, columns: header, rows, briefs, videos, rubricText, instruction });
    const page = raterPage(data);
    const file = path.join(outDir, `rate-${rater}.html`);
    if (!dryRun) fs.writeFileSync(file, page);
    written.push({ rater, file, pairs: rows.length, id });
  }
  if (!written.length) throw new Error(`no sheets/R*.csv in ${outDir}`);
  return written;
}
