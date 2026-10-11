// Locale formatting (DESIGN §3.5, §7.2): decimal comma in RU and UZ, point in EN; a non-breaking
// space before units («12,3 с», «130 %», «84 МБ»); a real minus U+2212; relative times and dates
// through Intl. Time has two modes, never mixed in one panel: Human («0:12,3») and Pro
// («00:00:12:08»). When src/shared/time.ts lands, these can delegate to it.
import type { Lang } from "../prefs";

export const LOCALE: Record<Lang, string> = { ru: "ru-RU", uz: "uz-Latn-UZ", en: "en-GB" };
/** Value for <html lang>. */
export const HTML_LANG: Record<Lang, string> = { ru: "ru", uz: "uz-Latn", en: "en" };

const NBSP = String.fromCharCode(0x00a0); // no-break space before units
const MINUS = String.fromCharCode(0x2212); // real minus

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.PluralRules>();
function memo<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.PluralRules>(key: string, make: () => T): T {
  let v = cache.get(key) as T | undefined;
  if (!v) {
    v = make();
    cache.set(key, v);
  }
  return v;
}

export function pluralRules(lang: Lang): Intl.PluralRules {
  return memo(`pr:${lang}`, () => new Intl.PluralRules(LOCALE[lang]));
}

const HYPHENS = new RegExp(`^-|[${String.fromCharCode(0x2010, 0x2011)}]`, "g");
const realMinus = (s: string) => s.replace(HYPHENS, MINUS);
// RU and UZ group thousands with a narrow no-break space (12 400).
const NNBSP = String.fromCharCode(0x202f);
const GROUP_GAP = new RegExp(`[${String.fromCharCode(0x00a0)} ](?=[0-9]{3}(?:[^0-9]|$))`, "g");
const groupFix = (lang: Lang, s: string) => (lang !== "en" ? s.replace(GROUP_GAP, NNBSP) : s);

// Uzbek: Chromium's ICU has no full Uzbek data (dates come out as "M10 12"), so numbers use the
// same conventions as Russian (space groups, decimal comma) and dates/relative times are local.
const NUM_LOCALE: Record<Lang, string> = { ru: "ru-RU", uz: "ru-RU", en: "en-GB" };

export function formatNumber(lang: Lang, n: number, opts: Intl.NumberFormatOptions = {}): string {
  const nf = memo(`nf:${lang}:${JSON.stringify(opts)}`, () => new Intl.NumberFormat(NUM_LOCALE[lang], opts));
  return groupFix(lang, realMinus(nf.format(n)));
}

/** «130 %» (RU, UZ) / «130%» (EN); value is a percentage number, not a fraction. */
export function formatPercent(lang: Lang, value: number, digits = 0): string {
  const num = formatNumber(lang, value, { maximumFractionDigits: digits });
  return lang === "en" ? `${num}%` : `${num}${NBSP}%`;
}

/** Number with a unit after a non-breaking space: «12,3 с», «−3 дБ». */
export function withUnit(lang: Lang, value: number, unit: string, digits = 1): string {
  return `${formatNumber(lang, value, { maximumFractionDigits: digits })}${NBSP}${unit}`;
}

/** Human time: 0:12,3 · 1:02:05 (tenths shown when `tenths` and under an hour). */
export function formatTimeHuman(lang: Lang, seconds: number, tenths = true): string {
  const neg = seconds < 0;
  let s = Math.abs(seconds);
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const sep = lang === "en" ? "." : ",";
  let out: string;
  if (h > 0) out = `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(s)).padStart(2, "0")}`;
  else if (tenths) {
    const whole = Math.floor(s);
    const tenth = Math.floor((s - whole) * 10 + 1e-6);
    out = `${m}:${String(whole).padStart(2, "0")}${sep}${tenth}`;
  } else out = `${m}:${String(Math.floor(s)).padStart(2, "0")}`;
  return (neg ? MINUS : "") + out;
}

/** Pro timecode HH:MM:SS:FF. */
export function formatTimecode(seconds: number, fps: number): string {
  const total = Math.max(0, Math.round(seconds * fps));
  const ff = total % fps;
  const secs = Math.floor(total / fps);
  const hh = Math.floor(secs / 3600), mm = Math.floor((secs % 3600) / 60), ss = secs % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

/** Relative time: «2 ч назад», «вчера», «3 дня назад» / «2 h ago», «yesterday». */
export function formatRelative(lang: Lang, at: number, now: number = Date.now()): string {
  const diff = (at - now) / 1000;
  const abs = Math.abs(diff);
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86400000);
  const sameDay = days === 0;
  if (lang === "uz") {
    const past = diff < 0;
    if (abs < 45) return "hozirgina";
    if (abs < 3600) return `${Math.round(abs / 60)} daqiqa ${past ? "oldin" : "dan keyin"}`.replace(" dan", "dan");
    if (abs < 86400 && sameDay) return `${Math.round(abs / 3600)} soat ${past ? "oldin" : "dan keyin"}`.replace(" dan", "dan");
    if (days === -1) return "kecha";
    if (days === 1) return "ertaga";
    if (Math.abs(days) < 7) return past ? `${-days} kun oldin` : `${days} kundan keyin`;
    return formatDate(lang, at, "short");
  }
  const short = memo(`rts:${lang}`, () => new Intl.RelativeTimeFormat(LOCALE[lang], { numeric: "auto", style: "short" }));
  const long = memo(`rtl:${lang}`, () => new Intl.RelativeTimeFormat(LOCALE[lang], { numeric: "auto", style: "long" }));
  const tidy = (s: string) => (lang === "ru" ? s.replace("мин.", "мин") : s);
  if (abs < 45) return long.format(0, "second");
  if (abs < 3600) return tidy(short.format(Math.round(diff / 60), "minute"));
  if (abs < 86400 && sameDay) return tidy(short.format(Math.round(diff / 3600), "hour"));
  if (Math.abs(days) < 7) return long.format(days, "day");
  return formatDate(lang, at, "short");
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export type DateStyle = "short" | "long" | "monthYear";

/** «12 окт» · «12 ноября» · «октябрь 2026» (RU drops the abbreviation dot, §7.2). */
const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const UZ_MONTHS_SHORT = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];

export function formatDate(lang: Lang, at: number | Date, style: DateStyle = "short"): string {
  if (lang === "uz") {
    const d = new Date(at);
    if (style === "monthYear") return `${d.getFullYear()}-yil ${UZ_MONTHS[d.getMonth()]}`;
    return `${d.getDate()}-${(style === "short" ? UZ_MONTHS_SHORT : UZ_MONTHS)[d.getMonth()]}`;
  }
  const opts: Intl.DateTimeFormatOptions =
    style === "short" ? { day: "numeric", month: "short" } : style === "long" ? { day: "numeric", month: "long" } : { month: "long", year: "numeric" };
  const df = memo(`df:${lang}:${style}`, () => new Intl.DateTimeFormat(LOCALE[lang], opts));
  let s = df.format(at);
  if (lang === "ru") s = s.replace(/\.$/, "").replace(/\s?г\.$/, "");
  if (lang === "ru" && style === "monthYear") s = s.charAt(0).toLowerCase() + s.slice(1);
  return s;
}

/** Bytes as «84 МБ» / «84 MB». */
export function formatBytes(lang: Lang, bytes: number): string {
  const units = lang === "ru" ? ["Б", "КБ", "МБ", "ГБ"] : ["B", "KB", "MB", "GB"];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return withUnit(lang, v, units[i], v < 10 && i > 0 ? 1 : 0);
}
