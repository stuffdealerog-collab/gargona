/**
 * Typography checks of motion text layers and captions (plan 18 E18.2; note 17 §5.9 Н4, Н6, Н7, Н8, Н9;
 * Н10, a type scale and a grid, is not implemented yet: skipped as such in the full review).
 *
 *   Н8 fallback-glyph   a character the layer's font does not have, drawn by a fallback font (ʻ U+02BB
 *                       and Cyrillic in Latin display fonts are the typical Uzbek defect); font-missing
 *                       when the font itself is not there and the whole text falls back. Objective defect.
 *   Н7 synthetic-style  a bold or an italic the browser fakes because the web font family has no such
 *                       face (an emboldened outline, a slanted roman). Objective defect; web fonts only.
 *   Н6 kerning-outlier  in display sizes, letter pairs off the font's own spacing: kerning the font has
 *                       but the layout lost (split text, font-kerning: none), a hole or a collision
 *                       (a letter left off its place by an animation). Style, minor.
 *   Н9 hanging-preposition  a line that ends with a short preposition or conjunction (ru: в, к, с, и, а…;
 *                       uz: va, bilan, yoki…), torn from the word it belongs to. Style, minor.
 *   Н4 text-too-short   a caption shown for less time than its characters need, at a per-language
 *                       reading speed (READING_CPS). Style, minor.
 *
 * The motion checks read `map.typography` (facts the runtime measures, assets/motion/runtime.js); this
 * module decides. Pure TypeScript. Every threshold is a hypothesis until calibrated (17 §4.6).
 */
import type { AnimMap, TypeSample } from "./anim-map.js";
import type { Hit } from "./findings.js";
import { looksUzbek, type Cue } from "./text-signals.js";

/** Reading speed, characters per second (spaces count, line breaks do not). 17 §5.9 Н4: «символы / 15».
 *  ru 15 (the norm of 17); uz 16 (digraphs sh, ch, ng and the ʻ of oʻ, gʻ add ≈ 6–8 % characters at the
 *  same reading load); en 17 (Netflix's adult English is 20; viewers of short videos read while watching). */
export const READING_CPS: Readonly<Record<string, number>> = { ru: 15, uz: 16, en: 17, default: 15 };
/** Captions shorter than this many characters are read together with their neighbours (word-by-word captions). */
const SHORT_CUE = 12;
/** Neighbouring short captions closer than this (s) form one phrase. */
const PHRASE_GAP = 0.25;

/** Short prepositions and conjunctions that must not end a line (17 §5.9 Н9). */
export const HANGING_WORDS: Readonly<Record<"ru" | "uz" | "uz-cyrl", readonly string[]>> = {
  ru: ["в", "во", "к", "ко", "с", "со", "у", "о", "об", "обо", "и", "а", "но", "да", "на", "по", "за", "из", "от", "до", "не", "ни", "без", "для", "под", "над", "при", "про"],
  // Uzbek Latin: conjunctions, and bilan between two names («Ali bilan Vali»)
  uz: ["va", "bilan", "yoki", "hamda", "ammo", "lekin", "biroq", "ya'ni", "yaʼni"],
  "uz-cyrl": ["ва", "билан", "ёки", "ҳамда", "аммо", "лекин", "бироқ"],
};

/** Display sizes for Н6: the rendered size at least this share of the short side of the frame (36 px at 1080). */
export const KERNING = { displayShare: 0.033, minPx: 28, minKern: 0.03, lostRatio: 1 / 3, minKernPx: 2, hole: 0.15, collision: -0.15 } as const;

export type TextLang = "ru" | "uz" | "en" | "other";

const CYR = /\p{Script=Cyrillic}/u;
const LAT = /\p{Script=Latin}/u;
const UZ_CYRL = /[ўқғҳЎҚҒҲ]/;

/** Language of a text for the reading speed: given, or by its letters (Cyrillic → ru, Uzbek hints → uz). */
export function textLanguage(text: string, language?: string | null): TextLang {
  if (language) {
    const l = language.toLowerCase();
    return l.startsWith("ru") ? "ru" : l.startsWith("uz") ? "uz" : l.startsWith("en") ? "en" : "other";
  }
  const s = String(text || "");
  const cyr = (s.match(/\p{Script=Cyrillic}/gu) || []).length;
  const lat = (s.match(/\p{Script=Latin}/gu) || []).length;
  if (!cyr && !lat) return "other";
  if (cyr >= lat) return UZ_CYRL.test(s) ? "uz" : "ru";
  return looksUzbek([{ start: NaN, end: NaN, text: s }]) ? "uz" : "en";
}

/** Characters a reader reads: markup and line breaks out, runs of spaces as one. */
export function readingChars(text: string): number {
  const s = String(text || "")
    .replace(/<[^>]*>|\{\\[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...s].length;
}

const fmt = (x: number, k = 1) => x.toFixed(k).replace(".", ",");
const signs = (n: number) => {
  const a = n % 10;
  const b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? "знак" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "знака" : "знаков"}`;
};

/**
 * Н4. Captions shown for less time than their characters need. Short captions (word by word) are read
 * as the phrase they make with neighbours closer than 0.25 s; a caption that repeats the previous one
 * and adds a word (karaoke style) counts only the new characters.
 */
export function readingTime(cues: Cue[], o: { language?: string | null } = {}): Hit[] {
  const timed = cues.filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start);
  const out: Hit[] = [];
  type Item = { c: Cue; part: string; short: boolean };
  const flush = (run: Item[]) => {
    if (!run.length) return;
    const text = run.map((r) => r.part).join(" ");
    const chars = readingChars(text);
    if (chars < 4) return;
    const lang = textLanguage(text, o.language);
    const cps = READING_CPS[lang] ?? READING_CPS.default;
    const shown = run[run.length - 1].c.end - run[0].c.start;
    const need = chars / cps;
    if (shown + 0.05 >= need) return;
    const quote = text.length > 48 ? `${text.slice(0, 47)}…` : text;
    const what = run.length > 1 ? `фраза из ${run.length} субтитров «${quote}»` : `«${quote}»`;
    out.push({
      time: [run[0].c.start, run[run.length - 1].c.end],
      value: Math.round(shown * 1000) / 1000,
      unit: "s",
      measured: `${what} видна ${fmt(shown)} с; на ${signs(chars)} нужно ${fmt(need)} с (${cps} знаков в секунду, ${lang === "other" ? "по умолчанию" : lang})`,
      confidence: 0.9,
      threshold: { low: Math.round(need * 1000) / 1000, high: null },
    });
  };
  let run: Item[] = [];
  let prev = "";
  for (const c of timed) {
    const text = c.text.replace(/\s+/g, " ").trim();
    const grows = !!prev && text.startsWith(prev) && text.length > prev.length;
    const part = grows ? text.slice(prev.length).trim() : text;
    const short = grows || readingChars(text) < SHORT_CUE;
    const last = run[run.length - 1];
    if (!(short && last && last.short && c.start - last.c.end <= PHRASE_GAP)) {
      flush(run);
      run = [];
    }
    run.push({ c, part, short });
    prev = text;
  }
  flush(run);
  return out;
}

/** The last word of a line: letters, marks and the Uzbek ʻ ʼ (and an apostrophe inside a word). */
function lastWord(line: string): string | null {
  const m = /([\p{L}\p{M}ʻʼ'’`-]+)[^\p{L}\p{M}ʻʼ]*$/u.exec(line.trim());
  return m ? m[1].replace(/^['’`-]+|['’`-]+$/g, "") : null;
}

/** Is this word a hanging preposition or conjunction for a text of this language? */
export function hangingWord(word: string, o: { uzbek?: boolean } = {}): "ru" | "uz" | "uz-cyrl" | null {
  const w = String(word || "").toLowerCase();
  if (!w) return null;
  if (CYR.test(w)) {
    if (o.uzbek && HANGING_WORDS["uz-cyrl"].includes(w)) return "uz-cyrl";
    return HANGING_WORDS.ru.includes(w) ? "ru" : null;
  }
  // Latin: only in Uzbek text (an English "a" or "in" at a line end is another style question)
  if (LAT.test(w) && o.uzbek && HANGING_WORDS.uz.includes(w.replace(/[’`]/g, "'"))) return "uz";
  return null;
}

/** Lines (all but the last) that end with a hanging word. */
export function hangingLines(lines: string[], o: { language?: string | null } = {}): Array<{ line: number; word: string; lang: string }> {
  const text = lines.join(" ");
  const lang = textLanguage(text, o.language);
  const uzbek = lang === "uz" || (!o.language && looksUzbek([{ start: NaN, end: NaN, text }]));
  const out: Array<{ line: number; word: string; lang: string }> = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i + 1].trim()) continue;
    const w = lastWord(lines[i]);
    const hit = w ? hangingWord(w, { uzbek }) : null;
    if (hit && w) out.push({ line: i + 1, word: w, lang: hit });
  }
  return out;
}

const LANG_RU: Record<string, string> = { ru: "русский", uz: "узбекский", "uz-cyrl": "узбекский (кириллица)" };

function hangingMeasured(text: string, hits: Array<{ line: number; word: string; lang: string }>): string {
  const quote = text.replace(/\s*\n\s*/g, " / ");
  const words = hits.map((h) => `«${h.word}» в конце строки ${h.line}`).join(", ");
  return `${words} (${LANG_RU[hits[0].lang] || hits[0].lang}): «${quote.length > 60 ? `${quote.slice(0, 59)}…` : quote}»`;
}

/** Н9. Captions whose line (not the last) ends with a short preposition or conjunction. */
export function hangingInCues(cues: Cue[], o: { language?: string | null } = {}): Hit[] {
  const out: Hit[] = [];
  for (const c of cues) {
    const lines = c.text.split("\n").map((l) => l.replace(/<[^>]*>/g, ""));
    if (lines.length < 2) continue;
    const hits = hangingLines(lines, o);
    if (hits.length) out.push({ time: Number.isFinite(c.start) ? [c.start, c.end] : null, value: hits.length, measured: hangingMeasured(c.text, hits), confidence: 0.9 });
  }
  return out;
}

// ---------------------------------------------------------------- motion text layers (map.typography)

const samplesOf = (map: AnimMap): TypeSample[] => map.typography?.samples ?? [];
const span = (s: TypeSample): [number, number] => [s.from, Math.max(s.from, s.to)];
const codepoint = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Н8. Characters the layer's font does not have. One hit per layer and font: the characters over every
 * text the layer showed, from the first to the last moment one of them was on screen. `fonts` are the
 * fonts missing altogether (every character of their text fell back): slug font-missing.
 */
export function fallbackGlyphs(map: AnimMap): { glyphs: Hit[]; fonts: Hit[] } {
  const by = new Map<string, { layer: string; family: string; chars: Set<string>; all: boolean; t0: number; t1: number; text: string }>();
  for (const s of samplesOf(map)) {
    for (const m of s.missing || []) {
      if (!m.chars) continue;
      const k = `${s.layer}\u0000${m.family}`;
      const [a, b] = span(s);
      const e = by.get(k) || { layer: s.layer, family: m.family, chars: new Set<string>(), all: true, t0: a, t1: b, text: s.text };
      for (const c of m.chars) e.chars.add(c);
      e.all = e.all && !!m.all;
      e.t0 = Math.min(e.t0, a);
      e.t1 = Math.max(e.t1, b);
      by.set(k, e);
    }
  }
  const out: { glyphs: Hit[]; fonts: Hit[] } = { glyphs: [], fonts: [] };
  for (const e of by.values()) {
    const chars = [...e.chars];
    const list = chars.slice(0, 8).map((c) => `«${c}» ${codepoint(c)}`).join(", ") + (chars.length > 8 ? ` и ещё ${chars.length - 8}` : "");
    const measured = e.all
      ? `шрифта «${e.family}» нет: весь текст слоя («${e.text.slice(0, 40)}») показан запасным шрифтом`
      : `в шрифте «${e.family}» нет ${list}: эти знаки показаны запасным шрифтом`;
    (e.all ? out.fonts : out.glyphs).push({ time: [e.t0, e.t1], value: chars.length, measured, confidence: 0.95, layers: [e.layer] });
  }
  return out;
}

/**
 * Н7. A bold or an italic the browser draws itself because the web font family has no such face (an
 * emboldened outline, a slanted roman): one hit per layer and family over every text it showed. Only web
 * fonts are judged (their faces are declared); a system family's faces cannot be listed.
 */
export function syntheticStyles(map: AnimMap): Hit[] {
  const by = new Map<string, { layer: string; family: string; weights: Set<number>; bold: boolean; slant: boolean; faces: string; t0: number; t1: number }>();
  for (const s of samplesOf(map)) {
    for (const x of s.synthetic || []) {
      if (!x.bold && !x.slant) continue;
      const k = `${s.layer}\u0000${x.family}`;
      const [a, b] = span(s);
      const e = by.get(k) || { layer: s.layer, family: x.family, weights: new Set<number>(), bold: false, slant: false, faces: x.faces, t0: a, t1: b };
      if (x.bold) e.weights.add(x.weight);
      e.bold = e.bold || x.bold;
      e.slant = e.slant || x.slant;
      e.t0 = Math.min(e.t0, a);
      e.t1 = Math.max(e.t1, b);
      by.set(k, e);
    }
  }
  return [...by.values()].map((e) => {
    const what = [e.bold ? `жирный ${[...e.weights].sort((p, q) => p - q).join(", ")}` : "", e.slant ? "курсив" : ""].filter(Boolean).join(" и ");
    return {
      time: [e.t0, e.t1] as [number, number],
      value: (e.bold ? 1 : 0) + (e.slant ? 1 : 0),
      measured: `${what} у «${e.family}» браузер рисует сам (поддельное начертание): у шрифта есть только ${e.faces || "обычное"}`,
      confidence: 0.9,
      layers: [e.layer],
    };
  });
}

/** Is the text of a sample in display sizes for Н6? */
function display(map: AnimMap, size: number): boolean {
  const short = Math.min(map.composition.width, map.composition.height);
  return size >= Math.max(KERNING.minPx, KERNING.displayShare * short);
}

/**
 * Н6. Letter pairs off the font's own spacing in display sizes, from layouts the runtime measured
 * while the text stood still: kerning the font has and the layout lost (|kern| ≥ 0.03 em, the pair
 * sits at the unkerned distance), a hole (≥ 0.15 em wider than the font sets it) or a collision.
 */
export function kerningOutliers(map: AnimMap): Hit[] {
  const out: Hit[] = [];
  for (const s of samplesOf(map)) {
    const r = s.rest;
    if (!r || !r.pairs?.length || !display(map, r.size)) continue;
    const lost: string[] = [];
    const holes: string[] = [];
    const tight: string[] = [];
    for (const [pair, kern, shift] of r.pairs) {
      const k = Math.abs(kern);
      if (k >= KERNING.minKern && k * r.size >= KERNING.minKernPx && Math.abs(shift + kern) <= k * KERNING.lostRatio) lost.push(`${pair} (${fmt(kern, 2)} em)`);
      else if (shift >= KERNING.hole) holes.push(`${pair} (+${fmt(shift, 2)} em)`);
      else if (shift <= KERNING.collision) tight.push(`${pair} (${fmt(shift, 2)} em)`);
    }
    if (!lost.length && !holes.length && !tight.length) continue;
    const parts: string[] = [];
    if (lost.length) parts.push(`без кернинга шрифта: ${lost.slice(0, 6).join(", ")}${lost.length > 6 ? ` и ещё ${lost.length - 6}` : ""}`);
    if (holes.length) parts.push(`дыра между буквами: ${holes.slice(0, 4).join(", ")}`);
    if (tight.length) parts.push(`буквы налезают: ${tight.slice(0, 4).join(", ")}`);
    out.push({ time: span(s), value: lost.length + holes.length + tight.length, measured: `«${s.text.slice(0, 40)}», ${Math.round(r.size)} px: ${parts.join("; ")}`, confidence: 0.85, layers: [s.layer] });
  }
  return out;
}

/** Н9 in motion: rendered lines (measured at rest) that end with a hanging word. */
export function hangingInLayers(map: AnimMap, o: { language?: string | null } = {}): Hit[] {
  const out: Hit[] = [];
  for (const s of samplesOf(map)) {
    const lines = s.rest?.lines;
    if (!lines || lines.length < 2) continue;
    const hits = hangingLines(lines, o);
    if (hits.length) out.push({ time: span(s), value: hits.length, measured: hangingMeasured(lines.join("\n"), hits), confidence: 0.9, layers: [s.layer] });
  }
  return out;
}

/** Does the map carry layouts measured at rest (Н6, Н9 need them: animMap({ frames: { glyphs: true } }))? */
export function typographyAtRest(map: AnimMap): boolean {
  return samplesOf(map).some((s) => !!s.rest);
}
