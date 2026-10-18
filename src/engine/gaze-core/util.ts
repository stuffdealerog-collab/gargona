// gaze-core: Small helpers shared by GAZE's pure functions: numbers, quantiles, time and count formats, HTML
// entities, Russian plurals, and GazeError (an error Claude can act on).
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.

export const DAY = 86400_000;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const num = (v: any, d: number): number => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && isFinite(Number(v)) ? Number(v) : d);
export const int = (v: any, d: number) => Math.round(num(v, d));
export const rnd = (v: number | null | undefined, k = 2): number | null => (v === null || v === undefined || !isFinite(v) ? null : Math.round(v * 10 ** k) / 10 ** k);
export const str = (v: any, max = 10_000) => (v === null || v === undefined ? "" : String(v)).slice(0, max);
/** A share as a percentage for people: 0.027 -> 2.7, 0.31 -> 31. */
export const pct = (x: number | null | undefined) => (typeof x === "number" && isFinite(x) ? (x > 0 && x < 0.1 ? rnd(x * 100, 1)! : Math.round(x * 100)) : 0);

export function sortNum(xs: number[]): number[] {
  return xs.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
}
export function quantile(xs: number[], q: number): number | null {
  const s = sortNum(xs);
  if (!s.length) return null;
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export const median = (xs: number[]) => quantile(xs, 0.5);
export const iqrOf = (xs: number[]): [number, number] | null => {
  const a = quantile(xs, 0.25);
  const b = quantile(xs, 0.75);
  return a === null || b === null ? null : [rnd(a, 2)!, rnd(b, 2)!];
};
export function mean(xs: number[]): number | null {
  const s = xs.filter((x) => isFinite(x));
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
}
export function std(xs: number[]): number | null {
  const m = mean(xs);
  if (m === null) return null;
  const s = xs.filter((x) => isFinite(x));
  return Math.sqrt(s.reduce((a, b) => a + (b - m) * (b - m), 0) / s.length);
}
export const stat = (xs: number[], k = 2) => ({ median: rnd(median(xs), k), iqr: iqrOf(xs), n: sortNum(xs).length });

/** 75 -> "1:15", 3723.4 -> "1:02:03", with dec=1 -> "1:15.0". */
export function hms(sec: number | null | undefined, dec = 0): string {
  if (sec === null || sec === undefined || !isFinite(sec)) return "?";
  const neg = sec < 0;
  let s = Math.abs(sec);
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  let ss = dec ? s.toFixed(dec) : String(Math.floor(s));
  if (Number(ss) < 10) ss = "0" + ss;
  return `${neg ? "-" : ""}${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${ss}`;
}

export function compactNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n)) return "?";
  const a = Math.abs(n);
  if (a >= 1e9) return `${rnd(n / 1e9, 1)}B`;
  if (a >= 1e6) return `${rnd(n / 1e6, 1)}M`;
  if (a >= 1e4) return `${rnd(n / 1e3, 0)}K`;
  if (a >= 1e3) return `${rnd(n / 1e3, 1)}K`;
  return String(Math.round(n));
}

/** "9.73M" / "10.4K" / "1,234" / "1 234" -> integer. */
export function parseCount(s: string | null | undefined): number | null {
  const t = String(s ?? "").replace(/[\s,\u00a0]/g, "").trim();
  const m = t.match(/^([\d.]+)([KMB]?)$/i);
  if (!m) return null;
  const k = { "": 1, K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase() as "" | "K" | "M" | "B"];
  const v = Number(m[1]) * k;
  return isFinite(v) ? Math.round(v) : null;
}

/** 12 hex characters (a new idea card's id): Web Crypto where there is one, else Math.random. */
export function randomId(): string {
  const c = (globalThis as any).crypto;
  const b = new Uint8Array(6);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function slug(s: string): string {
  return (
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9а-яё_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "ref"
  );
}

export const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™", times: "×", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bdquo: "„", bull: "•", middot: "·", euro: "€", pound: "£", deg: "°", shy: "", zwj: "\u200d", zwnj: "\u200c" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return isFinite(code) ? String.fromCodePoint(code) : m;
      } catch {
        return m;
      }
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}
export const stripTags = (s: string) => decodeEntities(s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t]+\n/g, "\n").trim();

/** Words matched as whole words in any script (\b does not work for Cyrillic). */
export const wordRe = (words: string[], flags = "giu") => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words.join("|")})(?![\\p{L}\\p{N}_])`, flags);
export const countRe = (s: string, re: RegExp) => (s.match(re) || []).length;
export const EMOJI_RE = /\p{Extended_Pictographic}/gu;

/** "282 знака", "45 знаков", "1 знак" (fractions take the genitive singular). */
export const znakov = (n: number | null | undefined) => (typeof n === "number" && isFinite(n) ? `${n} ${Number.isInteger(n) ? plural(n, ["знак", "знака", "знаков"]) : "знака"}` : "? знаков");
export const MEDIA_RU: Record<string, string> = { text_only: "только текст", photo: "фото", video: "видео", album: "альбомы", link_preview: "ссылки с превью", document: "файлы", voice: "голосовые", round_video: "кружки", poll: "опросы", sticker: "стикеры", location: "геометки" };

export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

// ---------------------------------------------------------------------------------------------
// errors

/** An error Claude can act on: a stable code, what happened, and what to do instead. */
export class GazeError extends Error {
  code: string;
  hint?: string;
  /** What happened, without the code and the advice. */
  detail: string;
  constructor(code: string, message: string, hint?: string) {
    super(`[${code}] ${message}${hint ? `. ${hint}` : ""}`);
    this.code = code;
    this.hint = hint;
    this.detail = message;
  }
}
