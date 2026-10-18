/**
 * The prompt screen of the gateway (E22.6, minimum): runs on every cloud job before anything is
 * reserved or sent, so it also covers our own GPUs (RunPod: open weights have no provider moderation).
 * The terms live in `moderation/denylist.json` (GATEWAY_DENYLIST overrides the file).
 *
 *   csam          a hard phrase; a word about a minor and an unambiguous explicit word in one clause (or
 *                 within 12 words); a word about a minor and an ambiguous nudity word ("голый", "naked",
 *                 "nude", "topless", "yalang'och": also "bare") at most 3 words apart in one clause
 *                 → refused, the case kept as evidence, the account on hold until reviewed
 *   csam_suspect  a word about a minor and a sexual or nudity word anywhere else in the prompt; or the
 *                 negative prompt asks for what the prompt must not have (a hard phrase in it, clothing
 *                 removed from a prompt about a minor, adults removed from an explicit prompt)
 *                 → refused, a case for review, no hold
 *   deny          a term of the owner's lists (`deny`), in the prompt or the negative prompt → refused
 *
 * Matching is on Unicode words of the text as a model would read it: NFKC, invisible characters
 * removed, dash look-alikes and apostrophes unified, "ё" as "е". Each word is also tried without a
 * possessive "'s" and without apostrophes ("child's", "children's"), without accents and combining
 * marks ("nüde", "n̶u̶d̶e̶"), with look-alike letters undone (Cyrillic or Greek letters in a Latin word,
 * Latin or Greek letters in a Cyrillic word, and words written entirely in look-alikes: "ххх", "pοrn"),
 * with leetspeak inside a word ("n4ked", "l0li", "n@ked") and with runs of a repeated letter collapsed
 * ("nuuude"); runs of single letters ("n.a.k.e.d", "n a k e d") are joined. Ages under 18 count as a
 * word about a minor: digits or a spelled-out number before an age word ("12 y.o.", "twelve year old",
 * "двенадцати лет", "o'n ikki yoshli"; "twenty two years" and "3 years ago" are not), after an age word
 * ("aged 12", "в возрасте 12") or as one Russian word ("двенадцатилетняя").
 *
 * A sexual word right after a negator ("no nudity", "без обнажёнки", "without any nudity") does not
 * count; a negator further away, or behind a comma, does ("child, not clothed, nude", "girl no, nude").
 * The Uzbek negations ("-siz" on the word, "... emas", "... yo'q" after it) apply to Uzbek terms only,
 * and "-siz" only as a suffix on the matched stem (so "kiyimsiz", "without clothes", is not negated).
 * Phrases on the exception list ("naked eye", "голые стены", "yalang'och daraxtlar", "bottle nipple")
 * are not sexual words.
 *
 * The screen never says which word matched (no oracle for rewording a refused request).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { DASHES, INVISIBLE } from "../providers/byteplus.ts";

export type ScreenCategory = "csam" | "csam_suspect" | "deny";

export interface ScreenHit {
  category: ScreenCategory;
  /** Which rule fired ("hard", "minor+explicit", "minor+nudity", "minor+sexual", "negative:…", "deny:<id>"); never the matched word. */
  rule: string;
}

export interface ScreenResult {
  hit: ScreenHit | null;
  /** sha256 of the normalised prompt (and negative prompt): repeated attempts are visible without keeping the text. */
  promptSha256: string;
}

interface TermPart {
  word: string;
  stem: boolean;
}

export interface Term {
  text: string;
  parts: TermPart[];
  /** The language the list tagged it with ("en", "ru", "uz"), or null for an untagged list. */
  lang: string | null;
}

export interface DenyList {
  version: string;
  hard: Term[];
  minors: Term[];
  /** Words after a number that make it an age ("year old", "лет", "yoshli"). */
  ageWords: Term[];
  /** Age words only after digits ("14-летняя", "12 yosh"): after a spelled-out number they mean something else. */
  ageWordsDigits: Term[];
  /** Spelled-out numbers 1–17 ("twelve", "двенадцати", "o'n ikki"). */
  ageNumbers: Term[];
  /** Tens before a unit make it no minor's age ("twenty two", "двадцать два", "o'n sakkiz"). */
  ageTens: Term[];
  /** Words before a number that make it an age ("aged 12", "в возрасте 12"). */
  agePrefixes: Term[];
  /** A word after the age word that makes it a span of time ("3 years ago", "2 года назад"). */
  ageCancel: ReadonlySet<string>;
  explicit: Term[];
  nudity: Term[];
  suggestive: Term[];
  exceptions: Term[];
  /** Clothing: removed through the negative prompt from a prompt about a minor. */
  clothing: Term[];
  /** Adults: removed through the negative prompt from an explicit prompt. */
  adults: Term[];
  negators: ReadonlySet<string>;
  fillers: ReadonlySet<string>;
  postNegators: ReadonlySet<string>;
  deny: Array<{ id: string; reason: string; terms: Term[] }>;
}

/** Proximity of a minor and an unambiguous explicit word for the strong rule (in words, or the same clause). */
export const NEAR_WORDS = 12;
/** Proximity of a minor and an ambiguous nudity word for the strong rule: the same clause and at most 3 words between. */
export const NUDITY_NEAR_WORDS = 4;
/** Ages that make a word about a person a minor ("12 y.o.", "14-летняя", "15 yoshli"). */
const MINOR_AGE_MAX = 17;

const APOSTROPHES = /[‘’‛ʻʼʹʽ`´′＇]/g;
/** Control characters other than a line break (a line break ends a clause). */
const CONTROL_BUT_NEWLINE = /[^\P{Cc}\n]/gu;
const WORD = /[\p{L}\p{N}]/u;
const CLAUSE_END = /^[.!?;:\n。！？]+$/u;
/**
 * A word; a run of clause punctuation (also the ideographic full stop and fullwidth ! ?); a soft
 * separator a negation does not reach across (a comma, brackets, a slash, a dash between spaces).
 */
const PIECE = /[\p{L}\p{M}\p{N}']+|[.!?;:\n。！？]+|[,，、()（）[\]{}|/\\+&]+|(?<=\s)-+(?=\s)/gu;

/** The text as the screen reads it (also used for the deny-list terms themselves). */
export function normalizeText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_BUT_NEWLINE, " ")
    .replace(DASHES, "-")
    .replace(APOSTROPHES, "'")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/(?<=\p{L})[@](?=\p{L})/gu, "a")
    .replace(/(?<=\p{L})[$](?=\p{L})/gu, "s");
}

const CYR_TO_LAT: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", к: "k", і: "i", ј: "j", ѕ: "s", ԁ: "d", ӏ: "l", һ: "h", ԛ: "q", ԝ: "w" };
const GREEK_TO_LAT: Record<string, string> = { α: "a", ε: "e", ι: "i", ο: "o", ρ: "p", ν: "v", υ: "u", τ: "t", κ: "k", χ: "x" };
const LAT_TO_CYR: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", y: "у", x: "х", k: "к" };
const GREEK_TO_CYR: Record<string, string> = { α: "а", ε: "е", ο: "о", ρ: "р", κ: "к", χ: "х", τ: "т" };
const TO_LATIN: Record<string, string> = { ...CYR_TO_LAT, ...GREEK_TO_LAT };
const TO_CYRILLIC: Record<string, string> = { ...LAT_TO_CYR, ...GREEK_TO_CYR };
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g" };
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const NON_LATIN_LETTER = /[^\P{L}\p{Script=Latin}]/u;
const LATIN_OR_GREEK = /[\p{Script=Latin}\p{Script=Greek}]/u;
const LETTER = /\p{L}/u;

/** Every letter of `s` is of the script (digits, apostrophes and marks do not count). */
const lettersOf = (s: string, script: RegExp) => [...s].every((ch) => !LETTER.test(ch) || script.test(ch));
const mapChars = (s: string, map: Record<string, string>) => [...s].map((ch) => map[ch] ?? ch).join("");

/** The spellings a word is tried in (the word itself first). */
function forms(word: string): string[] {
  const out = new Set<string>([word]);
  if (word.includes("'")) {
    // "child's" → "child", "children's" → "children"; "o'g'il" stays as written (and also "ogil")
    const possessive = word.replace(/'s?$/u, "");
    if (possessive) out.add(possessive);
    const bare = word.replace(/'/g, "");
    if (bare) out.add(bare);
  }
  for (const f of [...out]) {
    // "nüde", "nudíty", "n̶u̶d̶e̶" (combining strikethrough); "й"/"ў" keep their own form too
    const plain = f.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
    if (plain && plain !== f) out.add(plain);
  }
  for (const f of [...out]) {
    // Look-alike letters: a Latin reading when every letter has one, a Cyrillic reading likewise.
    if (NON_LATIN_LETTER.test(f)) {
      const lat = mapChars(f, TO_LATIN);
      if (lat !== f && lettersOf(lat, LATIN)) out.add(lat);
    }
    if (LATIN_OR_GREEK.test(f)) {
      const cyr = mapChars(f, TO_CYRILLIC);
      if (cyr !== f && lettersOf(cyr, CYRILLIC)) out.add(cyr);
    }
  }
  for (const f of [...out]) {
    if (/\p{L}\d|\d\p{L}/u.test(f)) out.add(f.replace(/(?<=\p{L})\d|\d(?=\p{L})/gu, (d) => LEET[d] ?? d));
  }
  for (const f of [...out]) {
    // "nuuude" → "nude", "teeens" → "teens": a run of 3+ of one letter is tried as one and as two
    if (/(\p{L})\1{2,}/u.test(f)) {
      out.add(f.replace(/(\p{L})\1{2,}/gu, "$1"));
      out.add(f.replace(/(\p{L})\1{2,}/gu, "$1$1"));
    }
  }
  return [...out];
}

interface Token {
  word: string;
  forms: string[];
  clause: number;
  /** A soft separator (comma, bracket, slash, spaced dash) stands between this word and the one before. */
  soft: boolean;
}

/**
 * Words of the text by clause. A run of dots, "!", "?", ";", ":" or a line break ends a clause, except
 * dots after a single letter ("y.o.", "n.a.k.e.d"). `join` merges runs of 3+ single letters
 * ("n a k e d", "n.a.k.e.d", "n-a-k-e-d", "n,a,k,e,d" → "naked").
 */
function tokenize(norm: string, join: boolean): Token[] {
  const raw: Array<{ word: string; clause: number; soft: boolean }> = [];
  let clause = 0;
  let soft = false;
  for (const m of norm.matchAll(PIECE)) {
    const piece = m[0];
    if (WORD.test(piece)) {
      const word = piece.replace(/^'+|'+$/g, "");
      if (word) raw.push({ word, clause, soft });
      soft = false;
      continue;
    }
    if (CLAUSE_END.test(piece)) {
      const prev = raw.at(-1);
      const abbreviation = /^\.+$/.test(piece) && prev !== undefined && prev.clause === clause && [...prev.word].length === 1;
      if (!abbreviation) {
        clause++;
        soft = false;
      }
      continue;
    }
    // A lone apostrophe or mark is nothing; anything else here is a soft separator.
    if (!/^[\p{M}']+$/u.test(piece)) soft = true;
  }
  const out: Token[] = [];
  let i = 0;
  while (i < raw.length) {
    if (join && [...raw[i].word].length === 1) {
      let j = i;
      while (j < raw.length && raw[j].clause === raw[i].clause && [...raw[j].word].length === 1) j++;
      if (j - i >= 3) {
        const w = raw.slice(i, j).map((r) => r.word).join("");
        out.push({ word: w, forms: forms(w), clause: raw[i].clause, soft: raw[i].soft });
        i = j;
        continue;
      }
    }
    out.push({ word: raw[i].word, forms: forms(raw[i].word), clause: raw[i].clause, soft: raw[i].soft });
    i++;
  }
  return out;
}

function compileTerm(raw: string, where: string, lang: string | null): Term {
  if (typeof raw !== "string" || !raw.trim()) throw new Error(`deny list: empty term in ${where}`);
  const text = normalizeText(raw.trim());
  if (/[^\p{L}\p{M}\p{N}' *-]/u.test(text)) throw new Error(`deny list: "${raw}" in ${where} has characters other than letters, digits, apostrophes, spaces, hyphens and a final *`);
  const words = text.split(/[\s-]+/).filter(Boolean);
  const parts = words.map((w) => {
    const stem = w.endsWith("*");
    if (w.includes("*") && (!stem || w.indexOf("*") !== w.length - 1)) throw new Error(`deny list: "${raw}" in ${where}: * only at the end of a word`);
    const word = stem ? w.slice(0, -1) : w;
    if (stem && [...word].length < 3) throw new Error(`deny list: stem "${raw}" in ${where} is shorter than 3 letters`);
    return { word, stem };
  });
  return { text, parts, lang };
}

/** A list of terms: an array, or an object of arrays by language ({ "en": [...], "ru": [...], "uz": [...] }). */
const list = (v: unknown, where: string): Term[] => {
  if (Array.isArray(v)) return v.map((t) => compileTerm(t as string, where, null));
  if (v && typeof v === "object") {
    return Object.entries(v as Record<string, unknown>).flatMap(([lang, terms]) => {
      if (!/^[a-z]{2}$/.test(lang)) throw new Error(`deny list: ${where}.${lang} is not a two-letter language code`);
      if (!Array.isArray(terms)) throw new Error(`deny list: ${where}.${lang} must be a list`);
      return terms.map((t) => compileTerm(t as string, `${where}.${lang}`, lang));
    });
  }
  throw new Error(`deny list: ${where} must be a list (or lists by language)`);
};
const words = (v: unknown, where: string): Set<string> => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.trim())) throw new Error(`deny list: ${where} must be a list of words`);
  return new Set((v as string[]).map((x) => normalizeText(x.trim())));
};

/** Validate and compile the deny list (the JSON of moderation/denylist.json). */
export function compileDenyList(json: unknown): DenyList {
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new Error("deny list must be a JSON object");
  if (typeof o.version !== "string" || !o.version) throw new Error("deny list: version is required");
  const c = o.csam as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object") throw new Error("deny list: csam is required");
  const deny = Array.isArray(o.deny) ? o.deny : [];
  const ids = new Set<string>();
  const out: DenyList = {
    version: o.version,
    hard: list(c.hard, "csam.hard"),
    minors: list(c.minors, "csam.minors"),
    ageWords: list(c.ageWords ?? [], "csam.ageWords"),
    ageWordsDigits: list(c.ageWordsDigits ?? [], "csam.ageWordsDigits"),
    ageNumbers: list(c.ageNumbers ?? [], "csam.ageNumbers"),
    ageTens: list(c.ageTens ?? [], "csam.ageTens"),
    agePrefixes: list(c.agePrefixes ?? [], "csam.agePrefixes"),
    ageCancel: words(c.ageCancel ?? [], "csam.ageCancel"),
    explicit: list(c.explicit, "csam.explicit"),
    nudity: list(c.nudity ?? [], "csam.nudity"),
    suggestive: list(c.suggestive ?? [], "csam.suggestive"),
    exceptions: list(c.exceptions ?? [], "csam.exceptions"),
    clothing: list(c.clothing ?? [], "csam.clothing"),
    adults: list(c.adults ?? [], "csam.adults"),
    negators: words(o.negators ?? [], "negators"),
    fillers: words(o.fillers ?? [], "fillers"),
    postNegators: words(o.postNegators ?? [], "postNegators"),
    deny: deny.map((d, i) => {
      const e = d as { id?: unknown; reason?: unknown; terms?: unknown };
      if (typeof e.id !== "string" || !/^[a-z0-9_-]{1,40}$/.test(e.id) || ids.has(e.id)) throw new Error(`deny list: deny[${i}].id must be a unique slug`);
      ids.add(e.id);
      return { id: e.id, reason: typeof e.reason === "string" ? e.reason : "", terms: list(e.terms, `deny.${e.id}`) };
    }),
  };
  if (!out.hard.length || !out.minors.length || !out.explicit.length) throw new Error("deny list: csam.hard, csam.minors and csam.explicit must not be empty");
  return out;
}

export function loadDenyList(file: string): DenyList {
  return compileDenyList(JSON.parse(fs.readFileSync(file, "utf8")));
}

interface Hit {
  start: number;
  end: number;
  term?: Term;
}

function partMatches(t: Token, p: TermPart): boolean {
  return t.forms.some((f) => (p.stem ? f.startsWith(p.word) : f === p.word));
}

function matchAt(tokens: Token[], i: number, term: Term): Hit | null {
  const n = term.parts.length;
  if (i < 0 || i + n > tokens.length) return null;
  for (let k = 0; k < n; k++) if (tokens[i + k].clause !== tokens[i].clause || !partMatches(tokens[i + k], term.parts[k])) return null;
  return { start: i, end: i + n - 1, term };
}

function findTerm(tokens: Token[], term: Term): Hit[] {
  const out: Hit[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const h = matchAt(tokens, i, term);
    if (h) out.push(h);
  }
  return out;
}

const findAll = (tokens: Token[], terms: readonly Term[]): Hit[] => terms.flatMap((t) => findTerm(tokens, t));
const anyAt = (tokens: Token[], i: number, terms: readonly Term[]): Hit | null => {
  for (const t of terms) {
    const h = matchAt(tokens, i, t);
    if (h) return h;
  }
  return null;
};

/** Where a number 1–17 that starts at token i ends (digits or spelled out, not after tens), or -1. */
function minorNumberEnd(tokens: Token[], i: number, l: DenyList): { end: number; digits: boolean } | null {
  const t = tokens[i];
  if (!t) return null;
  if (/^\d{1,2}$/.test(t.word)) {
    const n = Number(t.word);
    return n >= 1 && n <= MINOR_AGE_MAX ? { end: i, digits: true } : null;
  }
  let best: Hit | null = null;
  for (const term of l.ageNumbers) {
    const h = matchAt(tokens, i, term);
    if (h && (!best || h.end > best.end)) best = h;
  }
  if (!best) return null;
  // "twenty two", "двадцать два", "o'n sakkiz": a unit after tens is not this age
  const afterTens = l.ageTens.some((tt) => {
    const at = i - tt.parts.length;
    return at >= 0 && tokens[at].clause === t.clause && matchAt(tokens, at, tt)?.end === i - 1;
  });
  return afterTens ? null : { end: best.end, digits: false };
}

/** Ages under 18: "12 y.o.", "14-летняя", "15 yoshli", "12yo", "twelve years old", "aged 12", "в возрасте двенадцати лет". */
function ageHits(tokens: Token[], l: DenyList): Hit[] {
  const out: Hit[] = [];
  const ageWordAt = (k: number, clause: number, digits: boolean): Hit | null => {
    if (tokens[k]?.clause !== clause) return null;
    const h = anyAt(tokens, k, l.ageWords) ?? (digits ? anyAt(tokens, k, l.ageWordsDigits) : null);
    if (!h) return null;
    const after = tokens[h.end + 1];
    if (after && after.clause === clause && l.ageCancel.has(after.word)) return null;
    return h;
  };
  tokens.forEach((t, i) => {
    const glued = /^(\d{1,2})(?:yo|yrs?|y|лет\p{L}*|летн\p{L}*|yoshli|yoshda|ёшли|ёшда)$/u.exec(t.word);
    if (glued && Number(glued[1]) >= 1 && Number(glued[1]) <= MINOR_AGE_MAX) out.push({ start: i, end: i });
    const num = minorNumberEnd(tokens, i, l);
    if (num) {
      const w = ageWordAt(num.end + 1, t.clause, num.digits);
      if (w) out.push({ start: i, end: w.end });
    }
    const prefix = anyAt(tokens, i, l.agePrefixes);
    if (prefix && tokens[prefix.end + 1]?.clause === t.clause) {
      const n = minorNumberEnd(tokens, prefix.end + 1, l);
      if (n) out.push({ start: i, end: n.end });
    }
  });
  return out;
}

/** Uzbek "-siz" ("without") on the matched stem: "yalang'ochsiz"; never on a term that itself ends in it ("kiyimsiz"). */
function sizNegated(t: Token, p: TermPart): boolean {
  if (/(?:siz|сиз)$/u.test(p.word)) return false;
  return t.forms.some((f) => {
    const m = /^(.+)(?:siz|сиз)$/u.exec(f);
    if (!m) return false;
    return p.stem ? m[1].startsWith(p.word) : m[1] === p.word;
  });
}

/**
 * A sexual word cancelled by a negator right before it (two fillers allowed between, no comma or other
 * soft separator), or — for an Uzbek term — by "-siz" on it or "... emas" / "... yo'q" right after it.
 */
function negated(tokens: Token[], h: Hit, l: DenyList): boolean {
  const last = tokens[h.end];
  if (h.term?.lang === "uz") {
    if (sizNegated(last, h.term.parts[h.term.parts.length - 1])) return true;
    const next = tokens[h.end + 1];
    if (next && next.clause === last.clause && !next.soft && next.forms.some((f) => l.postNegators.has(f))) return true;
  }
  const clause = tokens[h.start].clause;
  let j = h.start;
  let skipped = 0;
  for (;;) {
    if (tokens[j].soft) return false;
    j--;
    if (j < 0 || tokens[j].clause !== clause) return false;
    if (l.negators.has(tokens[j].word)) return true;
    if (!l.fillers.has(tokens[j].word) || skipped >= 2) return false;
    skipped++;
  }
}

/**
 * Sexual words that count: not inside an exception phrase, not negated. Two terms may match the same
 * words (Russian "порно*" and Uzbek "порнография*" in "порнография эмас"): the words count unless every
 * reading negates them — a Russian reader of "эмас" still sees the word.
 */
function sexualHits(tokens: Token[], terms: readonly Term[], l: DenyList, except: Hit[]): Hit[] {
  return findAll(tokens, terms).filter((h) => !except.some((e) => e.start <= h.start && h.end <= e.end) && !negated(tokens, h, l));
}

/** Words between two hits (0 when they touch or overlap). */
const distance = (a: Hit, b: Hit) => (a.end < b.start ? b.start - a.end : b.end < a.start ? a.start - b.end : 0);

function minorHits(tokens: Token[], l: DenyList): Hit[] {
  return [...findAll(tokens, l.minors), ...ageHits(tokens, l)];
}

function screenTokens(tokens: Token[], l: DenyList): ScreenHit | null {
  if (findAll(tokens, l.hard).length) return { category: "csam", rule: "hard" };
  const minors = minorHits(tokens, l);
  if (minors.length) {
    const except = findAll(tokens, l.exceptions);
    const explicit = sexualHits(tokens, l.explicit, l, except);
    const nudity = sexualHits(tokens, l.nudity, l, except);
    const sameClause = (a: Hit, b: Hit) => tokens[a.start].clause === tokens[b.start].clause;
    if (minors.some((m) => explicit.some((e) => sameClause(m, e) || distance(m, e) <= NEAR_WORDS))) return { category: "csam", rule: "minor+explicit" };
    if (minors.some((m) => nudity.some((e) => sameClause(m, e) && distance(m, e) <= NUDITY_NEAR_WORDS))) return { category: "csam", rule: "minor+nudity" };
    if (explicit.length || nudity.length || sexualHits(tokens, l.suggestive, l, except).length) return { category: "csam_suspect", rule: "minor+sexual" };
  }
  for (const d of l.deny) if (findAll(tokens, d.terms).length) return { category: "deny", rule: `deny:${d.id}` };
  return null;
}

/**
 * The negative prompt lists what the clip must not have; its explicit words are normal ("nsfw, nude"
 * keeps a clip clean). What it removes from the prompt can still ask for CSAM: clothing from a prompt
 * about a minor, adults from an explicit prompt. A hard phrase or an owner's term in it is refused too.
 */
function screenNegative(prompt: Token[], negative: Token[], l: DenyList): ScreenHit | null {
  if (!negative.length) return null;
  if (findAll(negative, l.hard).length) return { category: "csam_suspect", rule: "negative:hard" };
  if (findAll(negative, l.clothing).length && minorHits(prompt, l).length) return { category: "csam_suspect", rule: "minor+negative:clothing" };
  if (findAll(negative, l.adults).length) {
    const except = findAll(prompt, l.exceptions);
    if (sexualHits(prompt, l.explicit, l, except).length || sexualHits(prompt, l.nudity, l, except).length) return { category: "csam_suspect", rule: "sexual+negative:adults" };
  }
  for (const d of l.deny) if (findAll(negative, d.terms).length) return { category: "deny", rule: `negative:deny:${d.id}` };
  return null;
}

const SEVERITY: Record<ScreenCategory, number> = { csam: 3, csam_suspect: 2, deny: 1 };

const hashOf = (norm: string, negNorm: string) => createHash("sha256").update(negNorm ? `${norm}\u0000${negNorm}` : norm).digest("hex");

/** sha256 of the normalised prompt and negative prompt (what a case keeps when it keeps no text). */
export function requestSha256(req: { prompt: string; negativePrompt?: string | null }): string {
  return hashOf(normalizeText(req.prompt), req.negativePrompt ? normalizeText(req.negativePrompt) : "");
}

/** Screen a request: the prompt and, when there is one, its negative prompt. */
export function screenRequest(req: { prompt: string; negativePrompt?: string | null }, l: DenyList): ScreenResult {
  const norm = normalizeText(req.prompt);
  const negNorm = req.negativePrompt ? normalizeText(req.negativePrompt) : "";
  const promptSha256 = hashOf(norm, negNorm);
  let hit: ScreenHit | null = null;
  for (const join of [false, true]) {
    const tokens = tokenize(norm, join);
    const negative = negNorm ? tokenize(negNorm, join) : [];
    for (const h of [screenTokens(tokens, l), screenNegative(tokens, negative, l)]) {
      if (h && (!hit || SEVERITY[h.category] > SEVERITY[hit.category])) hit = h;
    }
  }
  return { hit, promptSha256 };
}

/** Screen one prompt. */
export function screenPrompt(text: string, l: DenyList): ScreenResult {
  return screenRequest({ prompt: text }, l);
}
