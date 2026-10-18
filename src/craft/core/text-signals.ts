/**
 * Text signals of captions and on-screen text (17 §5.9): Н3 Uzbek Latin oʻ / gʻ written with an
 * apostrophe, a backtick or a quote instead of ʻ (U+02BB), and words that mix Latin and Cyrillic.
 * URLs, e-mail, @handles and #tags are left alone, so are names like O'Brien (capital after the
 * mark). Pure TypeScript.
 */
import type { Hit } from "./findings.js";

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** SRT or WebVTT → cues; plain text becomes one cue without time. */
export function parseCues(src: string): Cue[] {
  const text = String(src || "").replace(/\r/g, "").replace(/^﻿/, "");
  const ts = (s: string) => {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/.exec(s);
    return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000 : NaN;
  };
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim() && l.trim() !== "WEBVTT");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, b] = lines[i].split("-->");
    const start = ts(a);
    const end = ts(b);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    cues.push({ start, end, text: lines.slice(i + 1).join("\n") });
  }
  if (!cues.length && text.trim()) cues.push({ start: NaN, end: NaN, text: text.trim() });
  return cues;
}

const SKIP = /https?:\/\/\S+|www\.\S+|\b[\w.-]+@[\w.-]+\.\w+|[@#][\w.]+|\b[\w-]+(?:\.[\w-]+)*\.(?:uz|com|ru|org|net|io|me|app)\b\S*/gi;
/** Marks that stand in for ʻ: apostrophe, backtick, ‘ ’, ʼ (U+02BC, the tutuq belgisi after vowels), acute.
 *  oʻ / gʻ before a lower-case letter (an English possessive 's is left alone), gʻ at the end of a
 *  word (togʻ, bogʻ, sogʻ), and both in words written all in capitals (titles, captions in caps:
 *  OʻZBEKISTON, BOʻYLAB, TOGʻ; DOG'S stays). Mixed case after the mark (O'Brien) is a name and stays;
 *  in capitals a name cannot be told apart (O'BRIEN in Uzbek text is flagged). A correct ʻ later in a word in
 *  capitals does not hide a wrong mark before it (TOʼGʻRI: ʻ U+02BB and ʼ U+02BC are letters, category Lm). */
const WRONG_OKINA =
  /([OoGg])(['`‘’ʼ´])(?=[a-zʻ])(?!s\b)|(?<=\p{L})(g)(['`‘’ʼ´])(?![\p{L}ʻ])|(?<!\p{Ll}\p{L}*)([OG])(['`‘’ʼ´])(?=[\p{Lu}ʻʼ'`‘’´]*\p{Lu}[\p{Lu}ʻʼ'`‘’´]*(?!\p{L}))(?!S\b)|(?<!\p{Ll}\p{L}*)(?<=\p{Lu})(G)(['`‘’ʼ´])(?![\p{L}ʻ])/gu;
const NAMES: Record<string, string> = { "'": "апостроф U+0027", "`": "обратный апостроф U+0060", "‘": "кавычка ‘ U+2018", "’": "кавычка ’ U+2019", "ʼ": "ʼ U+02BC", "´": "акут ´ U+00B4" };
const UZ_HINT = /[oOgG]ʻ|\b(?:va|bilan|uchun|emas|bu|biz|siz|ham|lekin|yoki|kerak|yaxshi|salom)\b/i;

/** Is this Uzbek Latin text (language given, or the hints say so)? */
export function looksUzbek(cues: Cue[]): boolean {
  return cues.some((c) => UZ_HINT.test(c.text));
}

export function uzbekText(cues: Cue[], o: { language?: string | null } = {}): { okina: Hit[]; mixed: Hit[] } {
  const okina: Hit[] = [];
  const mixed: Hit[] = [];
  const uz = o.language ? /^uz/i.test(o.language) : looksUzbek(cues);
  for (const c of cues) {
    const time: [number, number] | null = Number.isFinite(c.start) ? [c.start, c.end] : null;
    const clean = c.text.replace(SKIP, (m) => " ".repeat(m.length));
    if (uz) {
      const bad: string[] = [];
      let m: RegExpExecArray | null;
      WRONG_OKINA.lastIndex = 0;
      while ((m = WRONG_OKINA.exec(clean))) {
        const mark = m[2] || m[4] || m[6] || m[8];
        const start = clean.slice(0, m.index).search(/[\p{L}'`‘’ʼ´ʻ]*$/u);
        const word = (clean.slice(start).match(/^[\p{L}'`‘’ʼ´ʻ]+/u) || [m[0]])[0];
        bad.push(`«${word}» (${NAMES[mark] || mark})`);
      }
      if (bad.length) okina.push({ time, value: bad.length, measured: `${bad.join(", ")} вместо ʻ U+02BB`, confidence: 0.97 });
    }
    for (const w of clean.match(/[\p{L}ʻʼ]+/gu) || []) {
      if (/\p{Script=Latin}/u.test(w) && /\p{Script=Cyrillic}/u.test(w)) mixed.push({ time, value: 1, measured: `«${w}»: латиница и кириллица в одном слове`, confidence: 0.97 });
    }
  }
  return { okina, mixed };
}
