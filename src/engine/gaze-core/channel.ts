// gaze-core: the creator's OWN YouTube channel from a YouTube Studio CSV export (E12.6, note 16 §4.4,
// path 1). Import with Russian or English headers and validation whose messages say what to export
// instead; per-video multiples against the channel's own norm (the median of the creator's other videos
// of the same type, Shorts and long apart, never across YouTube's view-count changes, note 16 §6.2);
// CTR and average percentage viewed against the channel median; and the usefulness score: videos made
// from Gargona idea cards against the rest over 8 weeks (note 16 §4.4, §11.3).
//
// A Studio export is not YouTube API data: the developer policies do not apply to it, and it is kept
// while the account lives (note 16 §3.3). It is the creator's own data: it never feeds a shared corpus
// or someone else's cards. Path 2, OAuth to the YouTube Analytics API for a beta of up to 100 people,
// is described by YT_OAUTH_BETA and is a stub behind a flag in research.ts: no calls this sprint.
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { DAY, median, rnd, str, plural, GazeError } from "./util";

export type StudioFileKind = "table" | "chart";
export type VideoType = "short" | "long";
export type Basis = "d7" | "d1" | "life";

export interface OwnVideo {
  /** The YouTube video id (the «Content / Контент» column), or "title:<title>" when the export has none. */
  id: string;
  title: string;
  /** YYYY-MM-DD, or null when the export has no publish date for it. */
  published: string | null;
  /** Seconds. */
  duration: number | null;
  type: VideoType;
  /** "column": the export said so; "duration": ≤ 180 s counts as Shorts (an estimate). */
  typeBy: "column" | "duration";
  /** Views in the export's period (choose «За всё время / Lifetime» in Studio). */
  views: number | null;
  watchHours: number | null;
  subscribers: number | null;
  impressions: number | null;
  /** Impressions click-through rate, percent. */
  ctr: number | null;
  avgViewSec: number | null;
  /** Average percentage viewed, percent. */
  avgPct: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  /** Views in the first 1, 7 and 28 days after publishing, from the daily export («Chart data»). */
  at: { d1?: number; d7?: number; d28?: number };
}

export interface OwnChannel {
  schema: "gargona.own-channel/1";
  source: "youtube-studio-csv";
  importedAt: string;
  /** The earliest modification time of the files read from disk (≈ when Studio exported them), if known. */
  exportedAt?: string;
  files: { name: string; kind: StudioFileKind; rows: number; lang: "ru" | "en" | "mixed"; ignored: string[] }[];
  /** The days covered by the daily export, if any. */
  period: { from: string | null; to: string | null };
  videos: OwnVideo[];
  warnings: string[];
}

// ------------------------------------------------------------------ CSV

const HINT = "В YouTube Studio: Аналитика › Расширенный режим › период «За всё время» › Экспорт › CSV. Нужен файл «Table data.csv» («Данные таблицы»); «Chart data.csv» («Данные диаграммы») с просмотрами по дням даёт норму к 7-му дню";

/**
 * RFC 4180 CSV as YouTube Studio and spreadsheet programs write it: quoted fields with "" escapes and
 * line breaks, a BOM, CRLF; the delimiter (comma, semicolon or tab) is taken from the header line.
 * `lines` holds the line each row starts on, for messages.
 */
export function parseCsv(text: string): { rows: string[][]; lines: number[]; delimiter: string } {
  let s = String(text ?? "");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  if (s.startsWith("PK\u0003\u0004")) throw new GazeError("CSV_ZIP", "это ZIP-архив, а не CSV", "Распакуйте архив из YouTube Studio и передайте «Table data.csv» (и «Chart data.csv»)");
  if (s.slice(0, 4096).includes("\u0000")) throw new GazeError("CSV_BINARY", "это не текстовый CSV (двоичный файл или кодировка UTF-16 без метки)", "Сохраните таблицу как CSV в UTF-8 или передайте файл из YouTube Studio как есть");
  if (/^\s*<(!doctype|html|\?xml)/i.test(s)) throw new GazeError("CSV_HTML", "это страница HTML, а не CSV", HINT);
  if (!s.trim()) throw new GazeError("CSV_EMPTY", "файл пустой", HINT);
  s = s.replace(/\r\n?/g, "\n");
  const head = s.slice(0, s.indexOf("\n") < 0 ? s.length : s.indexOf("\n"));
  const outside = (d: string) => head.replace(/"[^"]*"/g, "").split(d).length - 1;
  const delimiter = [",", ";", "\t"].sort((a, b) => outside(b) - outside(a))[0];
  const rows: string[][] = [];
  const lines: number[] = [];
  let row: string[] = [];
  let field = "";
  let inQ = false;
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let quoteLine = 1;
  const endRow = () => {
    row.push(field);
    if (row.some((f) => f.trim() !== "")) {
      rows.push(row);
      lines.push(rowLine);
    }
    row = [];
    field = "";
    quoted = false;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else {
        if (c === "\n") line++;
        field += c;
      }
    } else if (c === '"' && field.trim() === "" && !quoted) {
      inQ = true;
      quoted = true;
      field = "";
      quoteLine = line;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
      quoted = false;
    } else if (c === "\n") {
      endRow();
      line++;
      rowLine = line;
    } else field += c;
  }
  if (inQ) throw new GazeError("CSV_MALFORMED", `незакрытая кавычка: поле начинается в строке ${quoteLine}`, "Файл обрезан или испорчен: выгрузите его из YouTube Studio заново");
  if (field !== "" || row.length) endRow();
  return { rows, lines, delimiter };
}

// ------------------------------------------------------------------ headers (ru / en)

type Col = "content" | "title" | "published" | "duration" | "views" | "watchHours" | "subscribers" | "impressions" | "ctr" | "avgView" | "avgPct" | "likes" | "comments" | "shares" | "contentType" | "date";

const norm = (h: string) =>
  String(h ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[  ]/g, " ")
    .replace(/["«»“”„]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*\(\s*/g, " (")
    .replace(/\s*\)/g, ")")
    .trim();

/** Studio's column names in English and Russian (and the spellings spreadsheet re-saves produce). */
const ALIASES: Record<Col, string[]> = {
  content: ["content", "контент", "video id", "идентификатор видео", "id видео"],
  title: ["video title", "название видео", "title", "название"],
  published: ["video publish time", "время публикации видео", "дата публикации видео", "publish time", "publish date", "время публикации", "дата публикации", "published"],
  duration: ["duration", "продолжительность", "длительность", "продолжительность видео", "длительность видео"],
  views: ["views", "просмотры"],
  watchHours: ["watch time (hours)", "время просмотра (часы)", "время просмотра (ч)", "время просмотра (ч.)"],
  subscribers: ["subscribers", "подписчики", "subscribers gained", "новые подписчики"],
  impressions: ["impressions", "показы", "показы значков"],
  ctr: ["impressions click-through rate (%)", "ctr для значков видео (%)", "ctr показов (%)", "ctr значков (%)", "ctr (%)", "click-through rate (%)"],
  avgView: ["average view duration", "средняя продолжительность просмотра", "средняя длительность просмотра", "ср. продолжительность просмотра"],
  avgPct: ["average percentage viewed (%)", "средний процент просмотра (%)", "средний процент просмотренного (%)", "процент просмотра (%)"],
  likes: ["likes", "отметки нравится", "лайки", "нравится"],
  comments: ["comments added", "добавленные комментарии", "комментарии", "comments"],
  shares: ["shares", "поделились", "репосты"],
  contentType: ["content type", "тип контента"],
  date: ["date", "дата", "day", "день"],
};
const LOOKUP = new Map<string, Col>();
for (const [k, list] of Object.entries(ALIASES) as [Col, string[]][]) for (const a of list) LOOKUP.set(norm(a), k);
const COL_NAME: Partial<Record<Col, string>> = { content: "Контент (Content)", title: "Название видео (Video title)", views: "Просмотры (Views)", date: "Дата (Date)" };

// ------------------------------------------------------------------ values

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12, янв: 1, фев: 2, мар: 3, апр: 4, мая: 5, май: 5, июн: 6, июл: 7, авг: 8, сен: 9, сент: 9, окт: 10, ноя: 11, дек: 12 };
const ymd = (y: number, m: number, d: number) => {
  const t = Date.UTC(y, m - 1, d);
  const x = new Date(t);
  return y > 1990 && y < 2200 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : null;
};
const monthOf = (w: string) => MONTHS[w.slice(0, 4)] ?? MONTHS[w.slice(0, 3)] ?? null;

/** A Studio date in any of its spellings: 2026-09-01, 2026-09-01T10:00:00Z, Sep 1, 2026, 1 сент. 2026 г., 01.09.2026. */
export function parseStudioDate(raw: string): string | null {
  const t = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[  ]/g, " ")
    .replace(/\s*г\.?$/, "")
    .replace(/[,.](?=\s)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return +m[1] > 12 ? ymd(+m[3], +m[2], +m[1]) : ymd(+m[3], +m[1], +m[2]);
  m = t.match(/^([a-zа-я]+)\.? (\d{1,2}) (\d{4})$/);
  if (m && monthOf(m[1])) return ymd(+m[3], monthOf(m[1])!, +m[2]);
  m = t.match(/^(\d{1,2}) ([a-zа-я]+)\.? (\d{4})$/);
  if (m && monthOf(m[2])) return ymd(+m[3], monthOf(m[2])!, +m[1]);
  return null;
}

/** A number cell: null when empty, NaN when it is not a number. With a semicolon delimiter the comma is the decimal mark; otherwise "1,234" is 1234 and "12,5" is 12.5. */
export function parseStudioNumber(raw: string, decimalComma = false): number | null {
  let t = String(raw ?? "").replace(/[\s  ]/g, "").replace(/%$/, "");
  if (t === "" || t === "-" || t === "—" || t === "–") return null;
  if (!decimalComma && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
  else if (/^-?\d+,\d+$/.test(t)) t = t.replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/** Seconds from "62", "1:02", "0:01:02" or "62,5". */
export function parseStudioDuration(raw: string): number | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (/^\d+(:\d{1,2}){1,2}([.,]\d+)?$/.test(t)) return t.split(":").reduce((a, p) => a * 60 + Number(p.replace(",", ".")), 0);
  const n = parseStudioNumber(t, true);
  return n === null || !isFinite(n) ? null : n;
}

const TOTAL_ROW = new Set(["total", "totals", "итого", "всего", "итог"]);
const SHORTS_WORDS = /^(shorts?|короткие видео|короткие ролики|шортс)$/i;
const LONG_WORDS = /^(videos?|видео|длинные видео|ролики)$/i;
const VIDEO_ID = /^[\w-]{11}$/;
const dayPlus = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * DAY).toISOString().slice(0, 10);

// Error messages go back to the model, and a wrong file may be anything (a key file, a token): a cell is
// shown only when it looks like a column name or a plain value, never like a key, token or password.
const CELL_LIKE = /^[\p{L}\p{N} ()%.,/-]{1,40}$/u;
function showableCell(s: string | undefined): boolean {
  const t = String(s ?? "").trim();
  if (!CELL_LIKE.test(t)) return false;
  if (!/\s/.test(t) && t.length >= 20) return false;
  // More digits than a date or a number (card numbers), a long word, or letters mixed with digits (keys, tokens, passwords).
  if (t.replace(/\D/g, "").length > 12) return false;
  return !t.split(/[\s()%,]+/).some((w) => w.length >= 20 || (w.length >= 6 && /\d/.test(w) && /\p{L}/u.test(w)));
}
const cellText = (s: string | undefined) => (showableCell(s) ? `«${String(s).trim()}»` : "(значение не показано)");

// ------------------------------------------------------------------ import

interface ParsedFile {
  name: string;
  kind: StudioFileKind;
  lang: "ru" | "en" | "mixed";
  ignored: string[];
  records: { line: number; v: Partial<Record<Col, string>> }[];
  decimalComma: boolean;
}

function readFile(name: string, text: string): ParsedFile {
  const { rows, lines, delimiter } = parseCsv(text);
  if (rows.length < 2) throw new GazeError("CSV_NO_ROWS", `«${name}»: в файле только заголовок или одна строка`, HINT);
  const header = rows[0].map((h) => h.trim());
  const cols = header.map((h) => LOOKUP.get(norm(h)) ?? null);
  const has = (c: Col) => cols.includes(c);
  const seen = new Set<Col>();
  for (const c of cols) {
    if (!c) continue;
    if (seen.has(c)) throw new GazeError("CSV_COLUMNS", `«${name}»: колонка «${header[cols.indexOf(c)]}» встречается дважды`, HINT);
    seen.add(c);
  }
  const ru = header.some((h, i) => cols[i] && /[а-яё]/i.test(h));
  const en = header.some((h, i) => cols[i] && /^[\x20-\x7e]+$/.test(h));
  const ident = has("content") || has("title");
  if (has("date") && has("views") && !ident)
    throw new GazeError("CSV_TOTALS", `«${name}»: это итоги канала по дням без роликов («Totals.csv» / «Итоговые значения»)`, HINT);
  const kind: StudioFileKind | null = has("views") && ident ? (has("date") ? "chart" : "table") : null;
  if (!kind) {
    const need: Col[] = has("date") ? ["date", "views"] : ["views"];
    const missing = [...need.filter((c) => !has(c)), ...(ident ? [] : (["content"] as Col[]))].map((c) => COL_NAME[c] || c);
    // Known columns and cells that look like column names only: the first line of a wrong file may be a secret.
    const shown = header.slice(0, 12).filter((h, i) => cols[i] || showableCell(h));
    const hidden = header.length - shown.length;
    const found = shown.length
      ? `${shown.map((h) => `«${h}»`).join(", ")}${hidden ? ` и ещё ${hidden} ${plural(hidden, ["поле", "поля", "полей"])} (не показаны)` : ""}`
      : `${header.length} ${plural(header.length, ["поле, не похожее на название колонки", "поля, не похожих на названия колонок", "полей, не похожих на названия колонок"])} (содержимое не показано)`;
    throw new GazeError("CSV_COLUMNS", `«${name}»: не похоже на выгрузку YouTube Studio — нет колонок ${missing.join(", ")}. Найдены: ${found}`, HINT);
  }
  const records: ParsedFile["records"] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length > header.length && row.slice(header.length).some((f) => f.trim() !== ""))
      throw new GazeError("CSV_MALFORMED", `«${name}», строка ${lines[r]}: ${row.length} ${plural(row.length, ["поле", "поля", "полей"])} при ${header.length} колонках — внутри значения есть разделитель «${delimiter === "\t" ? "Tab" : delimiter}» без кавычек`, "Выгрузите файл из YouTube Studio заново, не правя его в таблице");
    if (row.length < header.length && !(row.length === 1 && header.length === 1))
      throw new GazeError("CSV_MALFORMED", `«${name}», строка ${lines[r]}: ${row.length} ${plural(row.length, ["поле", "поля", "полей"])} при ${header.length} колонках — строка обрезана`, "Выгрузите файл из YouTube Studio заново");
    const v: Partial<Record<Col, string>> = {};
    cols.forEach((c, i) => {
      if (c) v[c] = (row[i] ?? "").trim();
    });
    records.push({ line: lines[r], v });
  }
  return { name, kind, lang: ru && en ? "mixed" : ru ? "ru" : "en", ignored: header.filter((_, i) => !cols[i]).slice(0, 20), records, decimalComma: delimiter === ";" };
}

const blankVideo = (id: string, title: string): OwnVideo => ({ id, title, published: null, duration: null, type: "long", typeBy: "duration", views: null, watchHours: null, subscribers: null, impressions: null, ctr: null, avgViewSec: null, avgPct: null, likes: null, comments: null, shares: null, at: {} });

/**
 * Import one or more YouTube Studio CSV files of the creator's own channel: «Table data» (one row per
 * video) and, optionally, «Chart data» (views by day per video). Refuses anything else with a message
 * that says what to export instead (GazeError CSV_*). `at` is the import time (the engine passes it).
 */
export function studioCsvImport(files: { name: string; text: string; mtime?: string }[], opts: { at?: string } = {}): OwnChannel {
  if (!Array.isArray(files) || !files.length) throw new GazeError("CSV_NONE", "нет файлов", HINT);
  const parsed = files.slice(0, 8).map((f) => readFile(str(f.name || "export.csv", 120), f.text));
  if (!parsed.some((p) => p.kind === "table") && !parsed.some((p) => p.kind === "chart")) throw new GazeError("CSV_NONE", "нет таблицы роликов", HINT);
  const warnings: string[] = [];
  const videos = new Map<string, OwnVideo>();
  const byTitle = new Map<string, string>();
  const badCells = new Map<string, number>();
  const numOf = (p: ParsedFile, rec: { line: number; v: Partial<Record<Col, string>> }, c: Col, strict = false): number | null => {
    const raw = rec.v[c];
    if (raw === undefined) return null;
    const n = c === "avgView" ? parseStudioDuration(raw) : parseStudioNumber(raw, p.decimalComma);
    if (n !== null && (!isFinite(n) || n < 0)) {
      if (strict) throw new GazeError("CSV_VALUE", `«${p.name}», строка ${rec.line}: «${c === "views" ? "Просмотры" : c}» = ${cellText(raw)} — не число`, "Выгрузите файл из YouTube Studio заново, не правя его в таблице");
      badCells.set(c, (badCells.get(c) || 0) + 1);
      return null;
    }
    return n;
  };
  const idOf = (v: Partial<Record<Col, string>>) => {
    const content = (v.content || "").trim();
    const title = (v.title || "").trim();
    if (content && !TOTAL_ROW.has(content.toLowerCase())) return content;
    return title && !TOTAL_ROW.has(title.toLowerCase()) ? `title:${title.toLowerCase()}` : "";
  };
  const isTotal = (v: Partial<Record<Col, string>>) => TOTAL_ROW.has((v.content || "").trim().toLowerCase()) || (!v.content && TOTAL_ROW.has((v.title || "").trim().toLowerCase()));
  const fill = (p: ParsedFile, rec: ParsedFile["records"][number], o: OwnVideo) => {
    const v = rec.v;
    if (v.title && !o.title) o.title = str(v.title, 300);
    if (v.published && !o.published) {
      o.published = parseStudioDate(v.published);
      if (!o.published) badCells.set("published", (badCells.get("published") || 0) + 1);
    }
    if (v.duration && o.duration === null) o.duration = parseStudioDuration(v.duration);
    if (v.contentType) {
      const t: VideoType | null = SHORTS_WORDS.test(v.contentType) ? "short" : LONG_WORDS.test(v.contentType) ? "long" : null;
      if (t) {
        o.type = t;
        o.typeBy = "column";
      }
    }
  };

  // 1. Table data: one row per video.
  for (const p of parsed.filter((x) => x.kind === "table")) {
    let n = 0;
    for (const rec of p.records) {
      if (isTotal(rec.v)) continue;
      const id = idOf(rec.v);
      if (!id) throw new GazeError("CSV_VALUE", `«${p.name}», строка ${rec.line}: у ролика нет ни идентификатора, ни названия`, HINT);
      const views = numOf(p, rec, "views", true);
      const prev = videos.get(id);
      if (prev && (prev.views ?? -1) >= (views ?? -1)) {
        warnings.push(`ролик «${str(prev.title || id, 60)}» есть в двух таблицах: оставлена строка с большим числом просмотров`);
        continue;
      }
      const o = blankVideo(id, "");
      fill(p, rec, o);
      Object.assign(o, {
        views,
        watchHours: numOf(p, rec, "watchHours"),
        subscribers: numOf(p, rec, "subscribers"),
        impressions: numOf(p, rec, "impressions"),
        ctr: numOf(p, rec, "ctr"),
        avgViewSec: numOf(p, rec, "avgView"),
        avgPct: numOf(p, rec, "avgPct"),
        likes: numOf(p, rec, "likes"),
        comments: numOf(p, rec, "comments"),
        shares: numOf(p, rec, "shares"),
      });
      videos.set(id, o);
      if (o.title) byTitle.set(o.title.toLowerCase(), id);
      n++;
    }
    if (!n) throw new GazeError("CSV_NO_ROWS", `«${p.name}»: в таблице нет роликов, только итог`, HINT);
  }

  // 2. Chart data: views by day per video.
  const daily = new Map<string, Map<string, number>>();
  let from: string | null = null;
  let to: string | null = null;
  for (const p of parsed.filter((x) => x.kind === "chart")) {
    for (const rec of p.records) {
      if (isTotal(rec.v)) continue;
      const date = parseStudioDate(rec.v.date || "");
      if (!date) throw new GazeError("CSV_VALUE", `«${p.name}», строка ${rec.line}: дата ${cellText(rec.v.date)} не распознана`, "Ожидается дата вида 2026-09-01; выгрузите файл из YouTube Studio заново");
      let id = idOf(rec.v);
      if (!id) continue;
      const t = (rec.v.title || "").trim().toLowerCase();
      if (!videos.has(id) && t && byTitle.has(t)) id = byTitle.get(t)!;
      const views = numOf(p, rec, "views", true) ?? 0;
      if (!videos.has(id)) {
        const o = blankVideo(id, "");
        fill(p, rec, o);
        videos.set(id, o);
        if (o.title) byTitle.set(o.title.toLowerCase(), id);
      } else fill(p, rec, videos.get(id)!);
      const m = daily.get(id) || new Map<string, number>();
      m.set(date, (m.get(date) || 0) + views);
      daily.set(id, m);
      if (!from || date < from) from = date;
      if (!to || date > to) to = date;
    }
  }

  // 3. Type, views by age.
  let byDuration = 0;
  for (const o of videos.values()) {
    if (o.typeBy !== "column") {
      o.type = o.duration !== null && o.duration <= 180 ? "short" : "long";
      byDuration++;
    }
    const m = daily.get(o.id);
    if (m && o.published && from && to && from <= o.published) {
      for (const [k, key] of [[1, "d1"], [7, "d7"], [28, "d28"]] as const) {
        const last = dayPlus(o.published, k - 1);
        if (last > to) continue;
        let sum = 0;
        for (const [d, v] of m) if (d >= o.published && d <= last) sum += v;
        o.at[key] = sum;
      }
    }
    // Only the daily export knows the video: its views are the period's sum.
    if (o.views === null && m) o.views = [...m.values()].reduce((a, b) => a + b, 0);
  }
  if (byDuration && videos.size) warnings.push(`тип ролика определён по длительности (до 3 мин — Shorts, оценка) у ${byDuration} из ${videos.size}: в выгрузке нет колонки «Тип контента»`);
  for (const [c, n] of badCells) warnings.push(`${n} ${plural(n, ["значение", "значения", "значений"])} в колонке «${c}» не распознаны и пропущены`);
  if (!parsed.some((p) => p.kind === "chart")) warnings.push("нет просмотров по дням («Chart data.csv»): норма считается по итоговым просмотрам роликов старше 28 дней (оценка), а не к 7-му дню");
  const noDate = [...videos.values()].filter((o) => !o.published).length;
  if (noDate) warnings.push(`у ${noDate} ${plural(noDate, ["ролика", "роликов", "роликов"])} нет даты публикации: они не сравниваются с нормой`);
  // Cards name a video by its YouTube id (ideas_save videoId, tags): an id that is not one never matches.
  const ids = [...videos.keys()];
  const noId = ids.filter((id) => id.startsWith("title:")).length;
  const oddId = ids.filter((id) => !id.startsWith("title:") && !VIDEO_ID.test(id)).length;
  if (noId) warnings.push(`у ${noId} ${plural(noId, ["ролика", "роликов", "роликов"])} нет идентификатора видео (колонки «Контент»): отметки videoId и tags с ними не совпадут`);
  if (oddId) warnings.push(`${oddId} ${plural(oddId, ["значение колонки «Контент» не похоже", "значения колонки «Контент» не похожи", "значений колонки «Контент» не похожи"])} на идентификатор видео YouTube (11 символов): отметки videoId и tags с ними не совпадут`);
  const atMs = Date.parse(opts.at || "");
  const mtimes = files.map((f) => Date.parse(f.mtime || "")).filter((t) => isFinite(t) && !(isFinite(atMs) && t > atMs));
  return {
    schema: "gargona.own-channel/1",
    source: "youtube-studio-csv",
    importedAt: opts.at || "",
    ...(mtimes.length ? { exportedAt: new Date(Math.min(...mtimes)).toISOString() } : {}),
    files: parsed.map((p) => ({ name: p.name, kind: p.kind, rows: p.records.length, lang: p.lang, ignored: p.ignored })),
    period: { from, to },
    videos: [...videos.values()].sort((a, b) => String(b.published || "").localeCompare(String(a.published || ""))),
    warnings,
  };
}

// ------------------------------------------------------------------ report

/** Note 16 §6.2: YouTube changed how views are counted; videos on different sides are never compared. */
export const VIEW_COUNT_ERAS: { date: string; types: VideoType[]; why: string }[] = [
  { date: "2025-03-31", types: ["short"], why: "Shorts" },
  { date: "2026-08-27", types: ["short", "long"], why: "все форматы" },
];

export interface OwnVideoRow {
  id: string;
  title: string;
  published: string | null;
  type: VideoType;
  ageDays: number | null;
  basis: Basis | null;
  value: number | null;
  norm: number | null;
  normN: number;
  multiple: number | null;
  /**
   * ok; early (under 7 days old and no day-1 value); no_daily (7–27 days old, but no daily views for its
   * first week: export «Chart data» for a period that covers it); few (fewer than minNorm videos to compare
   * with); no_data.
   */
  status: "ok" | "early" | "no_daily" | "few" | "no_data";
  preliminary: boolean;
  ctr: number | null;
  avgPct: number | null;
  tag: "trend" | "idea" | null;
}

export interface OwnChannelReport {
  schema: "gargona.own-channel-report/1";
  at: string;
  /** The time the data is as of (ages and the usefulness window are counted to it): see ownChannelReport. */
  asOf: string;
  channel: { videos: number; shorts: number; long: number; period: OwnChannel["period"]; files: string[] };
  rows: OwnVideoRow[];
  latest: OwnVideoRow | null;
  best: OwnVideoRow[];
  weakest: OwnVideoRow[];
  medians: Record<VideoType, { ctr: number | null; avgPct: number | null; avgViewSec: number | null }>;
  lowCtr: OwnVideoRow[];
  lowRetention: OwnVideoRow[];
  usefulness: { windowWeeks: number; from: string; status: "ok" | "few" | "none"; gargona: { n: number; median: number | null }; trend: { n: number; median: number | null }; other: { n: number; median: number | null }; ratio: number | null; text: string };
  warnings: string[];
  text: string;
}

export interface OwnChannelReportInput {
  /** ISO time of the report. Ages are counted to it, or to an earlier time the data is as of. */
  at: string;
  lang?: "ru" | "en";
  /** Videos made from Gargona cards: video id → "trend" (a trend card) or "idea" (an idea card). */
  tags?: Record<string, "trend" | "idea">;
  windowWeeks?: number;
  /** Fewer videos than this to compare with gives «мало данных» (note 16 §6.2: 10). */
  minNorm?: number;
  eras?: typeof VIEW_COUNT_ERAS;
}

/** Per-video multiples against the channel's own norm, the latest video, the best and weakest, and the usefulness score. */
export function ownChannelReport(data: OwnChannel, q: OwnChannelReportInput): OwnChannelReport {
  if (!data || data.schema !== "gargona.own-channel/1" || !Array.isArray(data.videos)) throw new GazeError("NO_CHANNEL", "нет данных своего канала", "Сначала импортируйте CSV из YouTube Studio (channel_report с paths)");
  const ru = q.lang !== "en";
  const W = (r: string, e: string) => (ru ? r : e);
  const at = Date.parse(q.at);
  if (!isFinite(at)) throw new GazeError("BAD_INPUT", "at must be an ISO time");
  const minNorm = Math.max(1, Math.round(q.minNorm ?? 10));
  const eras = q.eras || VIEW_COUNT_ERAS;
  const tags = q.tags || {};
  // Ages are counted to the time the data is as of, never past it: the report time, the export (the files'
  // time, else the import time) and, with a daily export, the day after its last day. An old import is read
  // as it was then: a video 5 days old at export never turns into a «lifetime» one.
  const asOf = Math.min(at, ...[data.exportedAt, data.importedAt].map((x) => Date.parse(x || "")).filter((x) => isFinite(x)), ...(data.period?.to ? [Date.parse(`${data.period.to}T00:00:00Z`) + DAY] : []).filter((x) => isFinite(x)));
  const ageOf = (v: OwnVideo) => (v.published ? Math.floor((asOf - Date.parse(`${v.published}T00:00:00Z`)) / DAY) : null);
  const eraOf = (v: OwnVideo) => eras.filter((e) => e.types.includes(v.type) && v.published! >= e.date).length;
  const valueOf = (v: OwnVideo, b: Basis): number | null => {
    if (b === "life") return v.views !== null && (ageOf(v) ?? -1) >= 28 ? v.views : null;
    return v.at[b] ?? null;
  };
  const dated = data.videos.filter((v) => v.published);
  const rows: OwnVideoRow[] = data.videos.map((v) => {
    const age = ageOf(v);
    const tag = tags[v.id] === "trend" || tags[v.id] === "idea" ? tags[v.id] : null;
    const base: OwnVideoRow = { id: v.id, title: v.title, published: v.published, type: v.type, ageDays: age, basis: null, value: null, norm: null, normN: 0, multiple: null, status: "no_data", preliminary: false, ctr: v.ctr, avgPct: v.avgPct, tag };
    if (!v.published || age === null || age < 0) return base;
    const basis: Basis | null = v.at.d7 !== undefined ? "d7" : v.at.d1 !== undefined && age < 7 ? "d1" : age >= 28 && v.views !== null ? "life" : null;
    if (!basis) return { ...base, status: age < 7 ? "early" : age < 28 ? "no_daily" : "no_data" };
    const peers = dated.filter((o) => o !== v && o.type === v.type && eraOf(o) === eraOf(v)).map((o) => valueOf(o, basis)).filter((x): x is number => x !== null);
    const value = valueOf(v, basis);
    const nm = median(peers);
    const row = { ...base, basis, value, norm: nm === null ? null : Math.round(nm), normN: peers.length, preliminary: basis === "d1" };
    if (peers.length < minNorm || !nm || nm <= 0 || value === null) return { ...row, status: "few" as const };
    return { ...row, multiple: rnd(value / nm, 2), status: "ok" as const };
  });
  const ok = rows.filter((r) => r.status === "ok" && !r.preliminary);
  const latest = rows.filter((r) => r.published).sort((a, b) => String(b.published).localeCompare(String(a.published)))[0] || null;
  const byMult = ok.slice().sort((a, b) => b.multiple! - a.multiple!);
  const best = byMult.slice(0, 3);
  const weakest = byMult.length > 3 ? byMult.slice(-3).reverse() : [];
  const medOf = (t: VideoType, f: "ctr" | "avgPct" | "avgViewSec") => rnd(median(data.videos.filter((v) => v.type === t && v[f] !== null).map((v) => v[f] as number)), f === "avgViewSec" ? 0 : 1);
  const medians = { short: { ctr: medOf("short", "ctr"), avgPct: medOf("short", "avgPct"), avgViewSec: medOf("short", "avgViewSec") }, long: { ctr: medOf("long", "ctr"), avgPct: medOf("long", "avgPct"), avgViewSec: medOf("long", "avgViewSec") } };
  // Thresholds are estimates: CTR below 70% of the type's median, average percentage viewed below 80%.
  const lowCtr = rows.filter((r) => r.ctr !== null && medians[r.type].ctr && r.ctr < 0.7 * medians[r.type].ctr!).sort((a, b) => a.ctr! / medians[a.type].ctr! - b.ctr! / medians[b.type].ctr!).slice(0, 3);
  const lowRetention = rows.filter((r) => r.avgPct !== null && medians[r.type].avgPct && r.avgPct < 0.8 * medians[r.type].avgPct!).sort((a, b) => a.avgPct! / medians[a.type].avgPct! - b.avgPct! / medians[b.type].avgPct!).slice(0, 3);

  // The usefulness score (note 16 §4.4): Gargona-card videos against the rest, inside one author, over N weeks.
  const windowWeeks = Math.max(1, Math.round(q.windowWeeks ?? 8));
  const fromDate = new Date(asOf - windowWeeks * 7 * DAY).toISOString().slice(0, 10);
  const inWin = ok.filter((r) => r.published! >= fromDate);
  const grp = (xs: OwnVideoRow[]) => ({ n: xs.length, median: rnd(median(xs.map((r) => r.multiple!)), 2) });
  const gargona = grp(inWin.filter((r) => r.tag));
  const trend = grp(inWin.filter((r) => r.tag === "trend"));
  const other = grp(inWin.filter((r) => !r.tag));
  const anyTag = Object.keys(tags).length > 0 || rows.some((r) => r.tag);
  const status: "ok" | "few" | "none" = !anyTag ? "none" : gargona.n >= 3 && other.n >= 3 ? "ok" : "few";
  const ratio = status === "ok" && gargona.median && other.median ? rnd(gargona.median / other.median, 2) : null;
  const f = (x: number | null) => (x === null ? "?" : ru ? String(x).replace(".", ",") : String(x));
  const weeks = ru ? `${windowWeeks} ${plural(windowWeeks, ["неделю", "недели", "недель"])}` : `${windowWeeks} week${windowWeeks === 1 ? "" : "s"}`;
  const usefulText =
    status === "none"
      ? W("Счёт пользы: нет роликов, отмеченных как сделанные по карточкам Gargona (ideas_save с videoId или tags).", "Usefulness score: no videos are marked as made from Gargona cards (ideas_save with videoId, or tags).")
      : status === "few"
        ? W(`Счёт пользы: мало данных — за ${weeks} ${gargona.n} ${plural(gargona.n, ["ролик", "ролика", "роликов"])} по карточкам Gargona и ${other.n} остальных с нормой; нужно хотя бы по 3.`, `Usefulness score: too little data — ${gargona.n} Gargona-card videos and ${other.n} others with a norm over ${weeks}; at least 3 each are needed.`)
        : W(
            `Счёт пользы: ваши ролики по карточкам Gargona — медиана ${f(gargona.median)} от вашей нормы за ${weeks} (${gargona.n} ${plural(gargona.n, ["ролик", "ролика", "роликов"])}${trend.n ? `, из них по трендам ${trend.n}: ${f(trend.median)}` : ""}), остальные ваши ролики — ${f(other.median)} (${other.n}).`,
            `Usefulness score: your videos made from Gargona cards — median ${f(gargona.median)} of your norm over ${weeks} (${gargona.n} videos${trend.n ? `, ${trend.n} from trend cards: ${f(trend.median)}` : ""}); your other videos — ${f(other.median)} (${other.n}).`,
          );
  const usefulness = { windowWeeks, from: fromDate, status, gargona, trend, other, ratio, text: usefulText };

  const shorts = data.videos.filter((v) => v.type === "short").length;
  const report: OwnChannelReport = {
    schema: "gargona.own-channel-report/1",
    at: q.at,
    asOf: new Date(asOf).toISOString(),
    channel: { videos: data.videos.length, shorts, long: data.videos.length - shorts, period: data.period, files: data.files.map((x) => x.name) },
    rows,
    latest,
    best,
    weakest,
    medians,
    lowCtr,
    lowRetention,
    usefulness,
    warnings: data.warnings.slice(),
    text: "",
  };
  report.text = ownChannelText(report, q.lang === "en" ? "en" : "ru", minNorm);
  return report;
}

const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "?");

/** The report for the creator and for Claude, in Russian or English. */
export function ownChannelText(r: OwnChannelReport, lang: "ru" | "en" = "ru", minNorm = 10): string {
  const ru = lang === "ru";
  const W = (a: string, b: string) => (ru ? a : b);
  const f = (x: number | null) => (x === null ? "?" : ru ? String(x).replace(".", ",") : String(x));
  const typeName = (t: VideoType) => (t === "short" ? "Shorts" : W("длинный", "long"));
  const basisName = (b: Basis | null) => (b === "d7" ? W("к 7-му дню", "by day 7") : b === "d1" ? W("за первый день (предварительно)", "on day 1 (preliminary)") : W("по итогу, ролики старше 28 дней (оценка)", "lifetime, videos older than 28 days (estimate)"));
  const name = (x: OwnVideoRow) => `«${str(x.title || x.id, 70)}»`;
  const L: string[] = [];
  const c = r.channel;
  L.push(
    W(
      `Ваш канал по выгрузке YouTube Studio: ${c.videos} ${plural(c.videos, ["ролик", "ролика", "роликов"])} (Shorts ${c.shorts}, длинные ${c.long})${c.period.from ? `, просмотры по дням с ${dmy(c.period.from)} по ${dmy(c.period.to)}` : ""}.`,
      `Your channel from the YouTube Studio export: ${c.videos} videos (Shorts ${c.shorts}, long ${c.long})${c.period.from ? `, daily views ${c.period.from} – ${c.period.to}` : ""}.`,
    ),
  );
  const asOfDay = String(r.asOf || "").slice(0, 10);
  if (asOfDay && Date.parse(r.at) - Date.parse(r.asOf) > 2 * DAY) L.push(W(`Данные — на ${dmy(asOfDay)}: возраст роликов и окно счёта пользы считаются на эту дату. Для свежей картины выгрузите CSV из Studio заново.`, `The data is as of ${asOfDay}: video ages and the usefulness window are counted to that date. Export the CSV from Studio again for a fresh picture.`));
  L.push(W(`Норма — медиана других ваших роликов того же типа; Shorts и длинные отдельно; ролики по разные стороны от 31.03.2025 (Shorts) и 27.08.2026 (все форматы) не сравниваются: YouTube менял подсчёт просмотров. Меньше ${minNorm} роликов для сравнения — «мало данных».`, `The norm is the median of your other videos of the same type; Shorts and long apart; videos on different sides of 31.03.2025 (Shorts) and 27.08.2026 (all formats) are not compared: YouTube changed how views are counted. Fewer than ${minNorm} videos to compare with gives «too little data».`));
  const lt = r.latest;
  if (lt) {
    const head = W(`Последний ролик ${name(lt)} (${dmy(lt.published)}, ${typeName(lt.type)})`, `Latest video ${name(lt)} (${lt.published}, ${typeName(lt.type)})`);
    if (lt.status === "ok") L.push(`${head}: ${f(lt.multiple)} ${W("от вашей нормы", "of your norm")} ${basisName(lt.basis)} (${W("норма", "norm")} ${lt.norm} ${W("просмотров", "views")}, ${lt.normN} ${W(plural(lt.normN, ["ролик", "ролика", "роликов"]), "videos")}).`);
    else if (lt.status === "few") L.push(`${head}: ${W(`мало данных — для сравнения ${lt.normN} ${plural(lt.normN, ["ролик", "ролика", "роликов"])} того же типа после последней смены подсчёта, нужно ${minNorm}`, `too little data — ${lt.normN} videos of the same type to compare with since the last view-count change, ${minNorm} needed`)}.`);
    else if (lt.status === "early") L.push(`${head}: ${W(`рано — ролику ${lt.ageDays} дн.; норма считается к 7-му дню по выгрузке по дням`, `too early — ${lt.ageDays} days old; the norm needs day 7 from the daily export`)}.`);
    else if (lt.status === "no_daily") L.push(`${head}: ${W(`ролику ${lt.ageDays} дн., но нет его просмотров по дням за первую неделю (${dmy(lt.published)} – ${dmy(dayPlus(lt.published!, 6))}): выгрузите в Studio «Chart data» за период, который её покрывает`, `${lt.ageDays} days old, but there are no daily views for its first week (${lt.published} – ${dayPlus(lt.published!, 6)}): export «Chart data» in Studio for a period that covers it`)}.`);
    else L.push(`${head}: ${W("нет данных для нормы", "no data for a norm")}.`);
  }
  const noDaily = r.rows.filter((x) => x.status === "no_daily" && x !== r.latest).length;
  const more = r.latest?.status === "no_daily";
  if (noDaily) L.push(W(`${more ? "Ещё у" : "У"} ${noDaily} ${plural(noDaily, ["ролика", "роликов", "роликов"])} младше 28 дней нет просмотров по дням за первую неделю: нужна выгрузка «Chart data» за период, который покрывает их первые 7 дней.`, `${noDaily}${more ? " more" : ""} ${noDaily === 1 ? "video" : "videos"} under 28 days old ${noDaily === 1 ? "has" : "have"} no daily views for the first week: export «Chart data» for a period that covers their first 7 days.`));
  if (r.best.length) L.push(`${W("Лучшие", "Best")}: ${r.best.map((x) => `${name(x)} ×${f(x.multiple)}`).join(" · ")}`);
  if (r.weakest.length) L.push(`${W("Слабее нормы", "Weakest")}: ${r.weakest.map((x) => `${name(x)} ×${f(x.multiple)}`).join(" · ")}`);
  for (const t of ["short", "long"] as VideoType[]) {
    const m = r.medians[t];
    if (m.ctr === null && m.avgPct === null) continue;
    L.push(`${typeName(t)}: ${W("медиана CTR показов", "median impressions CTR")} ${m.ctr === null ? "?" : `${f(m.ctr)} %`}, ${W("средний % просмотра", "average percentage viewed")} ${m.avgPct === null ? "?" : `${f(m.avgPct)} %`}.`);
  }
  if (r.lowCtr.length) L.push(`${W("CTR ниже 70 % вашей медианы (обложка и название)", "CTR below 70% of your median (thumbnail and title)")}: ${r.lowCtr.map((x) => `${name(x)} ${f(x.ctr)} %`).join(" · ")}`);
  if (r.lowRetention.length) L.push(`${W("Досматривают хуже 80 % вашей медианы (начало ролика)", "Watched below 80% of your median (the opening)")}: ${r.lowRetention.map((x) => `${name(x)} ${f(x.avgPct)} %`).join(" · ")}`);
  L.push(r.usefulness.text);
  if (r.warnings.length) L.push(`${W("Замечания", "Notes")}: ${r.warnings.join("; ")}.`);
  L.push(W("Причины ищите в первых секундах лучших роликов: что в кадре и в первой фразе, где цена или результат. Точку ухода зрителей CSV не даёт: она есть в Studio на графике удержания ролика.", "Look for the reasons in the first seconds of the best videos: what is on screen and in the first line, where the price or result is. The CSV has no drop-off point: Studio shows it on the video's retention graph."));
  L.push(W("Данные вашего канала остаются в этом проекте: в общий корпус и в карточки других пользователей они не попадают.", "Your channel's data stays in this project: it never goes into a shared corpus or other users' cards."));
  return L.join("\n");
}

/** The idea check's own-data input (idea-check AuthorData.videos) from the Studio export. */
export function ownChannelAuthorVideos(data: OwnChannel | null | undefined): { title: string; views: number | null; published: string | null; duration: number | null }[] {
  return (data?.videos || []).filter((v) => v.title).slice(0, 500).map((v) => ({ title: v.title, views: v.views, published: v.published, duration: v.duration }));
}

/**
 * Path 2 of E12.6 (note 16 §4.4): OAuth to the YouTube Analytics API for a beta of up to 100 people
 * (Google's lifetime cap for an unverified app with sensitive scopes), behind GARGONA_YT_OAUTH_BETA.
 * Not connected in this build: research.ts answers with this description and makes no calls.
 */
export const YT_OAUTH_BETA = {
  flag: "GARGONA_YT_OAUTH_BETA",
  maxUsers: 100,
  scopes: ["https://www.googleapis.com/auth/yt-analytics.readonly", "https://www.googleapis.com/auth/youtube.readonly"],
  metrics: ["views", "estimatedMinutesWatched", "averageViewPercentage", "audienceWatchRatio", "relativeRetentionPerformance"],
  ctr: "CTR показов в Analytics API нет: берём его из CSV (отчёты охвата Reporting API — проверить)",
  revoke: "после отзыва доступа в приложении данные удаляются за 7 дней, после отзыва в настройках Google — за 30 (III.D.2.c)",
  status: "stub",
} as const;
