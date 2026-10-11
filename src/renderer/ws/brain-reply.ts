// Structure inside Claude's replies (DESIGN §4.11): the plan of a «План» turn, the verification
// footer («✓ Проверено …», «~ Допущение …», «✕ Не вышло …») and a closing question with options
// (rendered as chips). Pure text functions; code fences are never touched.

export type VerifyKind = "ok" | "assume" | "fail";

export interface VerifyLine {
  kind: VerifyKind;
  text: string;
}

export interface QuestionOption {
  text: string;
  /** Claude's suggested default (lilac chip) */
  suggested: boolean;
}

export interface ReplyParts {
  /** Markdown that stays in the message (extracted parts removed) */
  body: string;
  /** Markdown after the plan list (shown under the plan card) */
  after: string;
  verify: VerifyLine[];
  /** a closing question: its line (plain text) and the options */
  question: { prompt: string; options: QuestionOption[] } | null;
  plan: string[] | null;
}

const OK_WORDS = "Проверено|Проверил|Checked|Verified|Tekshirildi";
const ASSUME_WORDS = "Допущение|Допускаю|Assumed|Assumption|Taxmin";
const FAIL_WORDS = "Не вышло|Не получилось|Couldn['’]t|Could not|Failed|Boʻlmadi";

const VERIFY: { kind: VerifyKind; re: RegExp }[] = [
  { kind: "ok", re: new RegExp(`^(?:[-*•]\\s+)?(?:[✓✔☑]\\uFE0F?\\s*(?:(?:${OK_WORDS})\\s*[:—–-]\\s*)?|(?:${OK_WORDS})\\s*:\\s*)(.+)$`, "i") },
  { kind: "assume", re: new RegExp(`^(?:[-*•]\\s+)?(?:~\\s+(?:(?:${ASSUME_WORDS})\\s*[:—–-]\\s*)?|(?:${ASSUME_WORDS})\\s*:\\s*)(.+)$`, "i") },
  { kind: "fail", re: new RegExp(`^(?:[-*•]\\s+)?(?:[✕✗✘❌]\\uFE0F?\\s*(?:(?:${FAIL_WORDS})\\s*[:—–-]\\s*)?|(?:${FAIL_WORDS})\\s*:\\s*)(.+)$`, "i") },
];

const LIST_RE = /^\s{0,3}(?:[-*•+]|\d{1,2}[.)])\s+(.+)$/;
const ORDERED_RE = /^\s{0,3}(\d{1,2})[.)]\s+(.+)$/;
const SUGGESTED_RE = /\s*[(（]\s*(?:рекомендую|рекомендуется|советую|по умолчанию|recommended|default|suggested|tavsiya(?: etaman)?)\s*[)）]\s*|\s*⭐️?\s*/gi;

/** Inline Markdown to plain text (bold, italics, code, links). */
export function plain(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lines with a flag for "inside a fenced code block". */
function lines(text: string): { s: string; code: boolean }[] {
  let fence = false;
  return text.split("\n").map((s) => {
    const isFence = /^\s{0,3}(```|~~~)/.test(s);
    const code = fence || isFence;
    if (isFence) fence = !fence;
    return { s, code };
  });
}

function trimBlank(arr: { s: string; code: boolean }[]) {
  while (arr.length && !arr[arr.length - 1].s.trim()) arr.pop();
  while (arr.length && !arr[0].s.trim()) arr.shift();
  return arr;
}

const join = (arr: { s: string }[]) => arr.map((l) => l.s).join("\n").replace(/\n{3,}/g, "\n\n").trim();

/** Extract the verification footer lines (anywhere outside code). */
function takeVerify(ls: { s: string; code: boolean }[]): { rest: { s: string; code: boolean }[]; verify: VerifyLine[] } {
  const verify: VerifyLine[] = [];
  const rest: { s: string; code: boolean }[] = [];
  for (const l of ls) {
    if (!l.code) {
      const norm = l.s.replace(/\*\*/g, "").replace(/__/g, "").trim();
      const hit = VERIFY.map((v) => ({ kind: v.kind, m: norm.match(v.re) })).find((x) => x.m);
      if (hit?.m && hit.m[1].trim().length > 1) {
        verify.push({ kind: hit.kind, text: plain(hit.m[1]).replace(/^[:—–-]\s*/, "") });
        continue;
      }
    }
    rest.push(l);
  }
  return { rest, verify: verify.slice(0, 6) };
}

/** Short option text for a chip («Призыв подписаться — классика» → «Призыв подписаться»). */
function optionText(raw: string): { text: string; suggested: boolean } | null {
  const suggested = SUGGESTED_RE.test(raw);
  SUGGESTED_RE.lastIndex = 0;
  let s = plain(raw.replace(SUGGESTED_RE, " "));
  SUGGESTED_RE.lastIndex = 0;
  const cut = s.search(/\s[—–]\s|:\s/);
  if (cut > 2) s = s.slice(0, cut);
  s = s.replace(/[.;,]+$/, "").trim();
  if (!s || s.length > 64) return null;
  return { text: s, suggested };
}

/** Links and their query strings («watch?v=…») never make a line a question. */
const URL_RE = /<?https?:\/\/[^\s>)]+>?|\]\([^)]*\)/g;
/** Quotes, headings and list items are not the question line. */
const NOT_PROSE = /^\s{0,3}(?:>|#{1,6}\s|[-*•+]\s|\d{1,2}[.)]\s)/;

/** A real question line: prose that ends with «?» (or «? … :» leading into the options). */
function isQuestionLine(l: { s: string; code: boolean } | undefined): boolean {
  if (!l || l.code || NOT_PROSE.test(l.s)) return false;
  const q = l.s.replace(URL_RE, "").replace(/[*_`]+/g, "").trim();
  return /\?\s*$/.test(q) || /\?[^?]{0,40}:\s*$/.test(q);
}

/** A closing question with 2–6 short options (list right before or after the question line). */
function takeQuestion(ls: { s: string; code: boolean }[]): { rest: { s: string; code: boolean }[]; options: QuestionOption[]; prompt: string } | null {
  const arr = trimBlank([...ls]);
  if (!arr.length || arr[arr.length - 1].code) return null;
  const isItem = (l?: { s: string; code: boolean }) => !!l && !l.code && LIST_RE.test(l.s);
  let end = arr.length;
  let qIdx = -1;
  // (a) list, then a question line at the very end
  if (!isItem(arr[end - 1]) && isQuestionLine(arr[end - 1])) {
    qIdx = end - 1;
    end = end - 1;
    while (end > 0 && !arr[end - 1].s.trim()) end--;
  }
  let start = end;
  while (start > 0 && isItem(arr[start - 1])) start--;
  const count = end - start;
  if (count < 2 || count > 6) return null;
  // A numbered list longer than four is steps or a plan, not options to pick from.
  if (count > 4 && arr.slice(start, end).every((l) => ORDERED_RE.test(l.s))) return null;
  let promptIdx = qIdx;
  if (qIdx < 0) {
    // (b) a question line right before the list
    let b = start - 1;
    while (b >= 0 && !arr[b].s.trim()) b--;
    if (b < 0 || !isQuestionLine(arr[b])) return null;
    promptIdx = b;
  }
  const options: QuestionOption[] = [];
  for (let k = start; k < end; k++) {
    const o = optionText(arr[k].s.match(LIST_RE)![1]);
    if (!o) return null;
    options.push(o);
  }
  if (new Set(options.map((o) => o.text.toLowerCase())).size !== options.length) return null;
  // The question line moves into the question card; a paragraph it ends keeps its other sentences.
  const line = arr[promptIdx].s;
  const sentences = line.split(/(?<=[.!…])\s+(?=\S)/);
  const prompt = plain(sentences.pop() || line);
  const keep = sentences.join(" ");
  const rest = [...arr.slice(0, qIdx >= 0 ? start : promptIdx), ...(keep ? [{ s: keep, code: false }] : [])];
  return { rest: trimBlank(rest), options, prompt };
}

/** The first ordered list (≥ 2 steps) of a plan reply, with continuation lines folded in. */
function takePlan(ls: { s: string; code: boolean }[]): { before: { s: string; code: boolean }[]; after: { s: string; code: boolean }[]; steps: string[] } | null {
  let ordered = true;
  let start = ls.findIndex((l) => !l.code && ORDERED_RE.test(l.s));
  if (start < 0) {
    ordered = false;
    start = ls.findIndex((l, k) => !l.code && LIST_RE.test(l.s) && LIST_RE.test(ls[k + 1]?.s || ""));
  }
  if (start < 0) return null;
  const re = ordered ? ORDERED_RE : LIST_RE;
  const steps: string[] = [];
  let k = start;
  for (; k < ls.length; k++) {
    const l = ls[k];
    if (l.code) break;
    const m = l.s.match(re);
    if (m) {
      steps.push(m[m.length - 1]);
      continue;
    }
    if (!l.s.trim()) {
      // a blank line ends the list unless the next line is another step
      if (re.test(ls[k + 1]?.s || "")) continue;
      break;
    }
    if (/^\s{2,}\S/.test(l.s) && steps.length) {
      // nested bullet or continuation: part of the previous step
      const sub = l.s.replace(/^\s+(?:[-*•+]|\d+[.)])?\s*/, "");
      steps[steps.length - 1] += ` — ${sub}`;
      continue;
    }
    break;
  }
  if (steps.length < 2) return null;
  return { before: trimBlank(ls.slice(0, start)), after: trimBlank(ls.slice(k)), steps: steps.map(plain).slice(0, 12) };
}

/**
 * Split a finished reply into its parts. `plan`: the turn answered a «План» request, so its first
 * list is the plan. A question is looked for only when `question` is set (the latest reply).
 */
export function parseReply(text: string, opts: { plan?: boolean; question?: boolean } = {}): ReplyParts {
  const { rest, verify } = takeVerify(lines(text || ""));
  let body = rest;
  let after: { s: string; code: boolean }[] = [];
  let plan: string[] | null = null;
  if (opts.plan) {
    const p = takePlan(rest);
    if (p) {
      plan = p.steps;
      body = p.before;
      after = p.after;
    }
  }
  let question: ReplyParts["question"] = null;
  if (opts.question && !plan) {
    const q = takeQuestion(body);
    if (q) {
      question = { prompt: q.prompt, options: q.options };
      body = q.rest;
    }
  } else if (opts.question && plan && after.length) {
    const q = takeQuestion(after);
    if (q) {
      question = { prompt: q.prompt, options: q.options };
      after = q.rest;
    }
  }
  return { body: join(body), after: join(after), verify, question, plan };
}
