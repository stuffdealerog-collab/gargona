/**
 * The blind-judge contract (blind-contract/1) between the three parties of a generation check's blind step
 * (docs/generation-check.md «Blind judge»; gateway/src/http/app.ts, the worker protocol step 2):
 *
 *   step 1  scripts/craft/check-generation.mjs --blind-frames   writes request.json (buildBlindRequest)
 *   gateway GET  /v1/checks/blind?limit=N    → { jobs: [{ jobId, since }] }                 (the listing)
 *           GET  /v1/jobs/:id/check          → { status, request, frames, question }        (the view)
 *           POST /v1/jobs/:id/check/blind    ← { answer } | { flagged: [...] } | { unavailable: true }
 *   worker  scripts/craft/blind-worker.mjs   forwards `request` byte for byte, posts one of the three
 *
 * Validators only — pure, no network. Each returns the problems (empty: the contract holds). A post the
 * gateway takes but that reads as no verdict (a cut-off answer, not JSON) is not a contract problem: the
 * gateway's step 3 reads it as `blindUnavailable` itself; `readable` says so. The fixtures of
 * test/fixtures/craft/blind/ are checked against these in test/craft-blind.mjs.
 */
import { BLIND_ANSWER_SCHEMA, BLIND_JUDGE_VERSION, blindAnswerJson } from "./blind-judge.js";

export const BLIND_CONTRACT_VERSION = "blind-contract/1" as const;

/** What the gateway's POST takes (gateway/src/http/app.ts: flagged ≤ 64 labels of ≤ 8 characters). */
export const BLIND_POST_LIMITS = { flagged: 64, label: 8 } as const;

/** The only top-level members of request.json: no tools, no metadata, nothing about the job or the findings. */
export const BLIND_REQUEST_KEYS = ["model", "max_tokens", "thinking", "system", "output_config", "messages"] as const;

/** A frame label of generation.ts blindStrip: A…Z, then K27, K28… */
const LABEL = /^[A-Z][A-Z0-9]{0,7}$/;
/** Members that would tell the judge what the signals found or where they looked. */
const LEAK_KEYS = new Set(["findings", "finding", "craftCode", "code", "codes", "measured", "evidence", "jobId", "job", "t", "time", "gateway", "defects", "signals", "verdict", "refund"]);
/**
 * Code ids (D1.black-frames, Н8.fallback-glyph, К10.black-bars) and the gateway's defect names in a text the
 * judge reads. Bounded by letters and digits of any script: without the u flag `\b` is ASCII-only, and a
 * Cyrillic id (Н8., З7., К10.) would slip through.
 */
export const LEAK_TEXT = /(?<![\p{L}\p{N}_])[A-ZА-ЯЁ]{1,3}\d{1,2}\.[a-z]|(?<![\p{L}\p{N}_])(?:black_frames|frozen_frames|flicker|morphing|face_drift|garbled_text|wrong_format|wrong_duration|empty_output|broken_file)(?![\p{L}\p{N}_])/u;

export type BlindContractKind = "request" | "listing" | "view" | "post" | "answer" | "flagged" | "unavailable";

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

function leaks(x: unknown, at: string, out: string[], skip: (path: string) => boolean): void {
  if (Array.isArray(x)) x.forEach((v, i) => leaks(v, `${at}[${i}]`, out, skip));
  else if (isObj(x)) {
    for (const [k, v] of Object.entries(x)) {
      const p = `${at}.${k}`;
      if (skip(p)) continue;
      if (LEAK_KEYS.has(k)) out.push(`${p}: the request must not carry "${k}" (the judge is blind to the findings)`);
      leaks(v, p, out, skip);
    }
  }
}

/** A base64 JPEG (starts with FF D8 FF), or the dry-run placeholder `<frame WxH>` when `placeholders` is on. */
function jpegProblem(data: unknown, placeholders: boolean): string | null {
  if (typeof data !== "string" || !data) return "no image data";
  if (/^<frame \d+x\d+>$/.test(data)) return placeholders ? null : "a dry-run placeholder instead of the frame (the real request carries the JPEG)";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4) return "not base64";
  // FF D8 FF in base64 is "/9j/" (no Buffer: core runs in the browser too)
  return data.startsWith("/9j/") ? null : "not a JPEG";
}

/**
 * request.json (the blind judge's Messages API body, core/blind-judge.ts buildBlindRequest): only the six
 * members, thinking off, the cached standing instructions of this judge version, structured output of
 * BLIND_ANSWER_SCHEMA, one user message of «Кадр X» + JPEG pairs and the question that lists exactly those
 * labels in that order — and nothing that names a code, a measurement, a time or a finding.
 * `placeholders`: accept the dry run's `<frame WxH>` instead of the JPEG.
 */
export function blindRequestProblems(x: unknown, o: { placeholders?: boolean } = {}): { problems: string[]; labels: string[] } {
  const out: string[] = [];
  const labels: string[] = [];
  if (!isObj(x)) return { problems: ["request must be an object"], labels };
  for (const k of Object.keys(x)) if (!(BLIND_REQUEST_KEYS as readonly string[]).includes(k)) out.push(`${k}: not a member of the blind request (only ${BLIND_REQUEST_KEYS.join(", ")})`);
  for (const k of BLIND_REQUEST_KEYS) if (!(k in x)) out.push(`${k}: missing`);
  if (typeof x.model !== "string" || !/^claude-[a-z0-9-]+$/.test(x.model)) out.push("model: a Claude model id");
  if (!Number.isInteger(x.max_tokens) || x.max_tokens < 1 || x.max_tokens > 8192) out.push("max_tokens: an integer 1..8192");
  if (!isObj(x.thinking) || x.thinking.type !== "disabled") out.push('thinking: { type: "disabled" } (thinking would eat max_tokens and cut the answer off)');
  const sys = x.system;
  if (!Array.isArray(sys) || sys.length !== 1 || !isObj(sys[0]) || sys[0].type !== "text" || typeof sys[0].text !== "string") out.push("system: one text block (the judge's standing instructions)");
  else {
    if (!sys[0].text.includes(BLIND_JUDGE_VERSION)) out.push(`system: not the instructions of ${BLIND_JUDGE_VERSION}`);
    if (!isObj(sys[0].cache_control) || sys[0].cache_control.type !== "ephemeral") out.push("system: cache_control ephemeral (the cached prefix)");
  }
  const oc = x.output_config;
  if (!isObj(oc)) out.push("output_config: object");
  else {
    if (!["low", "medium"].includes(oc.effort)) out.push("output_config.effort: low | medium");
    if (!isObj(oc.format) || oc.format.type !== "json_schema" || JSON.stringify(oc.format.schema) !== JSON.stringify(BLIND_ANSWER_SCHEMA)) out.push("output_config.format: json_schema with BLIND_ANSWER_SCHEMA (defect_frames, note)");
  }
  const msgs = x.messages;
  if (!Array.isArray(msgs) || msgs.length !== 1 || !isObj(msgs[0]) || msgs[0].role !== "user" || !Array.isArray(msgs[0].content)) out.push("messages: exactly one user message with a content array");
  else {
    const content = msgs[0].content as unknown[];
    const last = content[content.length - 1];
    const body = content.slice(0, -1);
    if (!body.length || body.length % 2) out.push("messages[0].content: «Кадр X» + image pairs, then the question");
    for (let i = 0; i + 1 < body.length; i += 2) {
      const t = body[i] as Record<string, any>;
      const im = body[i + 1] as Record<string, any>;
      const m = isObj(t) && t.type === "text" && typeof t.text === "string" ? /^Кадр (\S+)$/.exec(t.text) : null;
      if (!m || !LABEL.test(m[1])) {
        out.push(`messages[0].content[${i}]: the text «Кадр <label>» (A…Z, K27…)`);
        continue;
      }
      if (labels.includes(m[1])) out.push(`messages[0].content[${i}]: label ${m[1]} twice`);
      labels.push(m[1]);
      if (!isObj(im) || im.type !== "image" || !isObj(im.source) || im.source.type !== "base64" || im.source.media_type !== "image/jpeg") out.push(`messages[0].content[${i + 1}]: a base64 image/jpeg block for frame ${m[1]}`);
      else {
        const p = jpegProblem(im.source.data, !!o.placeholders);
        if (p) out.push(`messages[0].content[${i + 1}]: frame ${m[1]}: ${p}`);
      }
    }
    if (labels.length > BLIND_POST_LIMITS.flagged) out.push(`messages[0].content: ${labels.length} frames, the gateway takes at most ${BLIND_POST_LIMITS.flagged} labels back`);
    const q = isObj(last) && last.type === "text" && typeof last.text === "string" ? last.text : null;
    if (q == null) out.push("messages[0].content: the question (a text block) comes last");
    else {
      const allowed = /Допустимые подписи: ([^\n]*)\.$/.exec(q.trim());
      if (!allowed) out.push("the question: ends with «Допустимые подписи: A, B, ….»");
      else if (allowed[1] !== labels.join(", ")) out.push(`the question lists ${allowed[1]}, the frames are ${labels.join(", ") || "none"}`);
    }
    for (const [i, b] of content.entries()) if (isObj(b) && b.type === "text" && typeof b.text === "string" && LEAK_TEXT.test(b.text)) out.push(`messages[0].content[${i}]: the text names a defect code (the judge is blind to the findings)`);
  }
  // the answer schema itself has member names of its own; everything else is searched
  leaks(x, "request", out, (p) => p.startsWith("request.output_config.format.schema"));
  return { problems: out, labels };
}

/** GET /v1/checks/blind: `{ jobs: [{ jobId, since }] }`, oldest first. */
export function blindListingProblems(x: unknown): string[] {
  if (!isObj(x) || !Array.isArray(x.jobs)) return ["listing: { jobs: [...] }"];
  const out: string[] = [];
  x.jobs.forEach((j: unknown, i: number) => {
    if (!isObj(j) || typeof j.jobId !== "string" || !j.jobId) out.push(`jobs[${i}].jobId: string`);
    else if (!Number.isFinite(j.since) || j.since < 0) out.push(`jobs[${i}].since: the time the check started waiting (ms)`);
  });
  for (let i = 1; i < x.jobs.length; i++) if (isObj(x.jobs[i]) && isObj(x.jobs[i - 1]) && x.jobs[i].since < x.jobs[i - 1].since) out.push(`jobs[${i}]: not oldest first`);
  return out;
}

/**
 * GET /v1/jobs/:id/check: `{ status }`, and while the check waits for the judge (`blind_pending`) also the
 * request, its frames `{ label, t }` (times for the host, never sent to the model) and the question; optional
 * `since` (ms, when the check began to wait: the worker's 20 h rule for a check named by hand). Never the
 * findings.
 */
export function blindViewProblems(x: unknown, o: { placeholders?: boolean } = {}): { problems: string[]; labels: string[] } {
  if (!isObj(x)) return { problems: ["view must be an object"], labels: [] };
  const out: string[] = [];
  if (x.status !== null && typeof x.status !== "string") out.push("status: the check's status or null");
  for (const k of Object.keys(x)) if (!["status", "request", "frames", "question", "since"].includes(k)) out.push(`${k}: not a member of the view (the findings never leave the gateway)`);
  if ("since" in x && x.since !== undefined && !(Number.isFinite(x.since) && x.since >= 0)) out.push("since: the time the check began to wait (ms)");
  if (x.status !== "blind_pending") return { problems: out, labels: [] };
  const req = blindRequestProblems(x.request, o);
  out.push(...req.problems.map((p) => `request: ${p}`));
  if (!Array.isArray(x.frames) || x.frames.some((f: any) => !isObj(f) || typeof f.label !== "string" || !Number.isFinite(f.t))) out.push("frames: [{ label, t }]");
  else if (x.frames.map((f: any) => f.label).join() !== req.labels.join()) out.push(`frames: ${x.frames.map((f: any) => f.label).join(", ")} — the request shows ${req.labels.join(", ")}`);
  if (typeof x.question !== "string" || !x.question) out.push("question: the strip's question");
  return { problems: out, labels: req.labels };
}

export interface BlindPostCheck {
  /** Which of the three bodies it is (null: none of them). */
  kind: "answer" | "flagged" | "unavailable" | null;
  problems: string[];
  /** The labels it names (answer or flagged), null for unavailable or an unreadable answer. */
  flagged: string[] | null;
  /** Named labels that are not in the request's strip (given `labels`): the gateway drops them. */
  unknown: string[];
  /** Whether the gateway's step 3 can read a verdict from it; false with `why` for an answer that is no verdict. */
  readable: boolean;
  why: string | null;
}

/**
 * POST /v1/jobs/:id/check/blind: exactly one of `{ answer }` (a Messages API response as it came back),
 * `{ flagged: [labels] }` (a proxy's parsed output; ≤ 64 labels of ≤ 8 characters, the strip's labels) or
 * `{ unavailable: true }`. The gateway reads unavailable first, then answer, then flagged
 * (gateway/src/http/app.ts); a body with two of them is ambiguous and never sent by the worker.
 * `labels`: the request's labels, to check the named ones against.
 */
export function blindPostProblems(x: unknown, o: { labels?: string[] | null } = {}): BlindPostCheck {
  const res: BlindPostCheck = { kind: null, problems: [], flagged: null, unknown: [], readable: false, why: null };
  if (!isObj(x)) return { ...res, problems: ["the post must be an object"] };
  const present = (["answer", "flagged", "unavailable"] as const).filter((k) => k in x && x[k] !== undefined);
  for (const k of Object.keys(x)) if (!["answer", "flagged", "unavailable"].includes(k)) res.problems.push(`${k}: not a member of the post`);
  if (present.length !== 1) {
    res.problems.push(present.length ? `send exactly one of answer, flagged, unavailable (got ${present.join(", ")})` : "send { answer }, { flagged: [labels] } or { unavailable: true }");
    if (!present.length) return res;
  }
  const kind = present[0];
  res.kind = kind;
  const allowed = o.labels ? new Set(o.labels) : null;
  if (kind === "unavailable") {
    if (x.unavailable !== true) res.problems.push("unavailable: true (nothing else)");
    res.why = "no verdict: the metric defect stays without an auto-refund (keep-out)";
    return res;
  }
  if (kind === "flagged") {
    const f = x.flagged;
    if (!Array.isArray(f) || f.length > BLIND_POST_LIMITS.flagged || !f.every((l: unknown) => typeof l === "string" && l.length > 0 && l.length <= BLIND_POST_LIMITS.label)) {
      res.problems.push(`flagged: at most ${BLIND_POST_LIMITS.flagged} labels of 1..${BLIND_POST_LIMITS.label} characters`);
      return res;
    }
    res.flagged = f as string[];
    res.unknown = allowed ? res.flagged.filter((l) => !allowed.has(l.toUpperCase())) : [];
    if (res.unknown.length) res.problems.push(`flagged: ${res.unknown.join(", ")} not in the strip (a proxy answers with the strip's labels)`);
    res.readable = true;
    return res;
  }
  const a = x.answer;
  if (a === null || !isObj(a) || a.type !== "message" || a.role !== "assistant" || !Array.isArray(a.content)) {
    res.problems.push('answer: the Messages API response as it came back ({ type: "message", role: "assistant", content: [...] })');
    return res;
  }
  const { value, error } = blindAnswerJson(a);
  const named = isObj(value) && Array.isArray(value.defect_frames) && value.defect_frames.every((l: unknown) => typeof l === "string") ? (value.defect_frames as string[]) : null;
  if (!named) {
    res.why = `no verdict: ${error ?? "no defect_frames in the answer"}`;
    return res;
  }
  res.flagged = named;
  res.unknown = allowed ? named.filter((l) => !allowed.has(l.trim().toUpperCase())) : [];
  res.readable = !(named.length && res.unknown.length === named.length);
  if (!res.readable) res.why = "no verdict: the answer names only frames that are not in the strip";
  return res;
}

/**
 * One entry point for the fixtures and the other streams: the problems of `x` as the given part of the
 * contract. `answer` / `flagged` / `unavailable` are posts of that kind; `labels` (the request's) checks the
 * named labels; `placeholders` accepts a dry-run request.
 */
export function blindContractProblems(kind: BlindContractKind, x: unknown, o: { labels?: string[] | null; placeholders?: boolean } = {}): string[] {
  switch (kind) {
    case "request":
      return blindRequestProblems(x, o).problems;
    case "listing":
      return blindListingProblems(x);
    case "view":
      return blindViewProblems(x, o).problems;
    case "post":
      return blindPostProblems(x, o).problems;
    default: {
      const p = blindPostProblems(x, o);
      return p.kind === kind || p.problems.length ? p.problems : [`expected { ${kind === "unavailable" ? "unavailable: true" : kind} }, got { ${p.kind} }`];
    }
  }
}
