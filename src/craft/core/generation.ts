/**
 * Generation checks (plan 18 E1.3; note 17 §8.1, §12.4): what a delivered clip owes the request, which
 * defects the gateway may refund, and what happens next. Pure TypeScript and plain JSON on both
 * sides, so the gateway's worker (E6.1 auto-refund), a cloud worker and the desktop app use the same
 * rules without a network call between them:
 *
 *   checkGeneration(file, spec)            signals/generation.ts: FFmpeg on the file → gargona.gen-check/1
 *   decideGeneration(check, state)         → accept | blind-check | regenerate | refund | keep-out,
 *                                            with the gateway's own defect code and evidence
 *   blindVerdicts(blindCheck, flagged)     the blind judge's answer (frame labels) → per-finding verdicts
 *   partialCharge(...)                     a clip trimmed away from its failure pays for what it keeps
 *   lintPrompt(prompt)                     risks to tell the creator before launch (rules only in v0)
 *
 * The auto-refund list is narrow on purpose (§8.1, §12.4): black or frozen frames, flashes, wrong
 * duration, a grossly wrong size or format, an empty frame from a provider filter; face swap, a lost
 * limb and unreadable requested text are on the list but not measured in stage 0 (`notChecked`).
 * Dislike, «boiling» backgrounds and morphing of secondary objects are not defects.
 *
 * Defaults are the safe ones (review of stream 4, sprint 2): an unknown refund policy refunds no metric
 * defect, an unknown count of free regenerations starts none, a regeneration is checked as attempt 2.
 */
import { codeInfo } from "./codes.js";
import type { Hit } from "./findings.js";
import { counts, type CraftReport, type Finding } from "./report.js";

export const GEN_CHECK_SCHEMA = "gargona.gen-check/1" as const;

/** The gateway's defect codes (gateway/src/jobs/service.ts TECHNICAL_DEFECTS and METRIC_DEFECTS). */
export type GatewayDefect = "black_frames" | "frozen_frames" | "flicker" | "morphing" | "face_drift" | "garbled_text" | "wrong_format" | "wrong_duration" | "empty_output" | "broken_file";
/** Refunded whenever detected (technical failures), or only while the metric is precise enough. */
export const TECHNICAL: readonly GatewayDefect[] = ["wrong_format", "wrong_duration", "empty_output", "broken_file"];

/**
 * Craft code (or code id) → the gateway's defect code. D4 slugs: wrong-duration, wrong-size (resolution
 * or aspect, grossly), wrong-fps, wrong-format (no video stream, or no audio stream for voice and music),
 * broken-file (cannot be read or decoded). The last three rows are the measured-later classes of §8.1
 * (stage 1: faces, anatomy, text).
 */
export const GATEWAY_CODE: Readonly<Record<string, GatewayDefect>> = {
  D1: "black_frames",
  D2: "frozen_frames",
  D3: "flicker",
  "D4.wrong-duration": "wrong_duration",
  "D4.wrong-size": "wrong_format",
  "D4.wrong-fps": "wrong_format",
  "D4.wrong-format": "wrong_format",
  "D4.broken-file": "broken_file",
  D5: "empty_output",
  "V3.face-swap": "face_drift",
  "K7.limb-loss": "morphing",
  "K6.garbled-text": "garbled_text",
};

export function gatewayCode(code: string): GatewayDefect | null {
  return GATEWAY_CODE[code] ?? GATEWAY_CODE[code.split(".")[0]] ?? null;
}

/** What was generated (the gateway's ModelKind for media with a file to check). */
export type GenKind = "video" | "image" | "voice" | "music";
export const GEN_KINDS: readonly GenKind[] = ["video", "image", "voice", "music"];
/** Kinds with a picture (D4 size, D5, D1–D3). */
export const isVisualKind = (k: unknown): boolean => k === "video" || k === "image";
/** Kinds with sound only: the delivery must carry an audio stream (the gateway's TIMED_KINDS less video). */
export const isAudioKind = (k: unknown): boolean => k === "voice" || k === "music";

/**
 * What the request asked for: the gateway's job params as the serving model got them —
 * `servedParams(job.params, servedModel)` of gateway/src/jobs/service.ts, not the creator's request: a
 * substitute model makes its own length (Veo: 4, 6 or 8 s), and only that length is owed.
 */
export interface GenSpec {
  /** Required: a voice or music track checked as a video would be «no video stream» → a false refund. */
  kind: GenKind;
  /** Checked for video only, as the gateway's checkOutput does. */
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  /** "16:9", "9:16", "1:1" or width / height as a number. */
  aspect?: string | number | null;
  /** Checked only when the order names it. */
  fps?: number | null;
  /** The prompt asked for text in the frame (gateway JobParams.textInPrompt). */
  textInPrompt?: boolean;
}

/** Problems of a spec, empty when it can be checked against. */
export function specProblems(spec: unknown): string[] {
  const s = spec as Partial<GenSpec> | null;
  if (!s || typeof s !== "object") return ["spec must be an object"];
  const out: string[] = [];
  if (!GEN_KINDS.includes(s.kind as GenKind)) out.push(`spec.kind is required: ${GEN_KINDS.join(" | ")}`);
  for (const k of ["durationSec", "width", "height", "fps"] as const) if (s[k] != null && !(typeof s[k] === "number" && (s[k] as number) > 0)) out.push(`spec.${k}: a positive number`);
  return out;
}

/** What a probe found in the delivered file. */
export interface MediaFacts {
  duration: number;
  video: { width: number; height: number; fps: number } | null;
  audio?: { rate: number; channels: number } | null;
}

const ratio = (a: string | number | null | undefined): number | null => {
  if (typeof a === "number") return a > 0 ? a : null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/.exec(String(a || ""));
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
};
const f1 = (x: number) => (Math.round(x * 10) / 10).toString();
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * D4 size tolerance. Providers render at sizes divisible by 16 or 32 (Wan 480p 832×480, 1280×704,
 * 1920×1088), a few per cent off the nominal aspect: that is not a defect. A size defect is gross —
 * the orientation changed, or the aspect is off by more than `aspect` and by more than `px` pixels of
 * width, or (with an ordered size) the short side is below `shortSide` of the ordered one (a lower tier
 * than paid for). A larger frame than ordered is not a defect.
 */
export const SIZE_TOLERANCE = { aspect: 0.08, px: 32, shortSide: 0.85, square: 1.05 } as const;
const orientation = (r: number) => (r > SIZE_TOLERANCE.square ? "горизонтальный" : r < 1 / SIZE_TOLERANCE.square ? "вертикальный" : "квадратный");

function sizeProblem(v: { width: number; height: number }, spec: GenSpec): string | null {
  if (!v.width || !v.height) return null;
  const explicit = !!(spec.width && spec.height);
  const want = explicit ? spec.width! / spec.height! : ratio(spec.aspect);
  if (!want) return null;
  const wantText = explicit ? `${spec.width}×${spec.height}` : typeof spec.aspect === "number" ? spec.aspect.toFixed(3) : String(spec.aspect);
  const got = v.width / v.height;
  if (orientation(got) !== orientation(want)) return `кадр ${v.width}×${v.height} ${orientation(got)}, а заказан ${orientation(want)} ${wantText}`;
  const dev = Math.abs(got - want) / want;
  if (dev > SIZE_TOLERANCE.aspect && Math.abs(v.width - v.height * want) > SIZE_TOLERANCE.px) return `пропорции кадра ${v.width}×${v.height} (${got.toFixed(3)}) вместо заказанных ${wantText} (${want.toFixed(3)}): отклонение ${Math.round(dev * 100)} %`;
  if (explicit) {
    const short = Math.min(v.width, v.height);
    const wantShort = Math.min(spec.width!, spec.height!);
    if (short < SIZE_TOLERANCE.shortSide * wantShort) return `кадр ${v.width}×${v.height} вместо заказанного ${wantText}: разрешение ниже заказанного (${short} px по короткой стороне вместо ${wantShort})`;
  }
  return null;
}

/**
 * D4. The file against the request: the stream the kind needs (video for video and image, audio for
 * voice and music), the duration of a video (the gateway's own tolerance: max(0.5 s, 20 %)), the frame
 * size or aspect (grossly: SIZE_TOLERANCE), the frame rate when ordered. Each slug at most once.
 */
export function formatHits(m: MediaFacts, spec: GenSpec): Array<{ slug: string; hit: Hit }> {
  const out: Array<{ slug: string; hit: Hit }> = [];
  const whole: [number, number] = [0, Math.max(0, m.duration)];
  const kind = spec.kind;
  if (isVisualKind(kind) && !m.video) {
    out.push({ slug: "wrong-format", hit: { time: null, measured: "в файле нет видеопотока: поставщик вернул не видео и не картинку", confidence: 0.99 } });
    return out;
  }
  if (isAudioKind(kind) && !m.audio) {
    out.push({ slug: "wrong-format", hit: { time: null, measured: "в файле нет звуковой дорожки: поставщик вернул не звук", confidence: 0.99 } });
    return out;
  }
  const want = spec.durationSec;
  if (kind === "video" && want && want > 0) {
    const tol = Math.max(0.5, want * 0.2);
    if (Math.abs(m.duration - want) > tol) out.push({ slug: "wrong-duration", hit: { time: whole, value: m.duration, unit: "s", measured: `длительность ${f1(m.duration)} с вместо заказанных ${f1(want)} с (допуск ±${f1(tol)} с)`, confidence: 0.99, threshold: { low: want - tol, high: want + tol } } });
  }
  const v = m.video;
  if (v && isVisualKind(kind)) {
    const size = sizeProblem(v, spec);
    if (size) out.push({ slug: "wrong-size", hit: { time: whole, value: v.height ? v.width / v.height : undefined, measured: size, confidence: 0.99 } });
    if (kind === "video" && spec.fps && spec.fps > 0 && Math.abs(v.fps - spec.fps) > 1) out.push({ slug: "wrong-fps", hit: { time: whole, value: v.fps, unit: "fps", measured: `${f1(v.fps)} к/с вместо заказанных ${f1(spec.fps)} к/с`, confidence: 0.95 } });
  }
  return out;
}

// ---------------------------------------------------------------- the check

export interface GenDefect {
  /** Craft finding code, e.g. "D1.black-frames". */
  code: string;
  /** The gateway's code for POST /v1/jobs/:id/defect. */
  gateway: GatewayDefect;
  kind: "technical" | "metric";
  /** Finding id in `report`. */
  finding: string;
  time: [number, number] | null;
  measured: string;
  confidence: number;
}

export interface GenCheck {
  schema: typeof GEN_CHECK_SCHEMA;
  jobId: string | null;
  /** 1 for the first generation, 2 for the automatic regeneration (§8.1 p. 1–2). */
  attempt: number;
  file: string | null;
  spec: GenSpec;
  /** clean: no critical defect among what ran; defect: at least one; unchecked: the defect passes did not run. */
  verdict: "clean" | "defect" | "unchecked";
  defects: GenDefect[];
  /** Classes of the §8.1 list stage 0 does not measure: never refunded automatically from this check. */
  notChecked: Array<{ gateway: GatewayDefect; reason: string }>;
  /** Defect codes whose pass failed (skipped: error): the clip is not declared clean on them. */
  errors: string[];
  report: CraftReport;
}

const NOT_CHECKED: GenCheck["notChecked"] = [
  { gateway: "face_drift", reason: "подмена лица главного героя: детектор лиц — этап 1 (17, §5.4 В3)" },
  { gateway: "morphing", reason: "пропажа конечности или головы главного героя: анатомия — этап 1 (17, §5.3 К7)" },
];
const DEFECT_PASSES = ["D1.black-frames", "D2.frozen-frames", "D3.flashing", "D4.wrong-format", "D5.empty-frame"];

/** gargona.gen-check/1 from a review of the delivered file (origin "generated"). */
export function genCheckFromReport(report: CraftReport, spec: GenSpec, o: { jobId?: string | null; attempt?: number; file?: string | null } = {}): GenCheck {
  const defects: GenDefect[] = [];
  for (const f of report.findings) {
    if (!counts(f) || f.severity !== "critical") continue;
    const gw = gatewayCode(f.code);
    if (!gw) continue;
    defects.push({ code: f.code, gateway: gw, kind: TECHNICAL.includes(gw) ? "technical" : "metric", finding: f.id, time: f.time, measured: f.evidence.measured, confidence: f.measurement_confidence });
  }
  const errors = report.skipped.filter((s) => s.reason === "error" && DEFECT_PASSES.some((c) => c.split(".")[0] === s.code.split(".")[0])).map((s) => s.code);
  const notChecked = isVisualKind(spec.kind) ? [...NOT_CHECKED] : [];
  if (spec.textInPrompt && isVisualKind(spec.kind)) notChecked.push({ gateway: "garbled_text", reason: "нечитаемый текст из промпта: распознавание текста в кадре — этап 1 (17, §5.3 К6)" });
  const ran = report.engine.detectors.some((d) => DEFECT_PASSES.some((c) => c.split(".")[0] === d.id.split(".")[0]));
  return {
    schema: GEN_CHECK_SCHEMA,
    jobId: o.jobId ?? null,
    attempt: Math.max(1, Math.floor(o.attempt ?? 1)),
    file: o.file ?? report.target.path ?? null,
    spec,
    verdict: defects.length ? "defect" : ran && !errors.length ? "clean" : "unchecked",
    defects,
    notChecked,
    errors,
    report,
  };
}

/** Shape check of a gen-check document (it crosses process and service boundaries). */
export function validateGenCheck(x: unknown): string[] {
  const out: string[] = [];
  const c = x as Partial<GenCheck>;
  if (!c || typeof c !== "object") return ["gen-check must be an object"];
  if (c.schema !== GEN_CHECK_SCHEMA) out.push(`schema must be "${GEN_CHECK_SCHEMA}"`);
  if (!["clean", "defect", "unchecked"].includes(c.verdict as string)) out.push("verdict: clean | defect | unchecked");
  if (!Number.isInteger(c.attempt) || (c.attempt as number) < 1) out.push("attempt: integer ≥ 1");
  out.push(...specProblems(c.spec));
  if (!Array.isArray(c.defects)) out.push("defects: array");
  else
    c.defects.forEach((d, i) => {
      if (!d || !gatewayCode(String(d.code)) || gatewayCode(String(d.code)) !== d.gateway) out.push(`defects[${i}]: code and gateway code must agree`);
      if (d && !["technical", "metric"].includes(d.kind)) out.push(`defects[${i}].kind: technical | metric`);
    });
  if (c.verdict === "defect" && Array.isArray(c.defects) && !c.defects.length) out.push("a defect verdict names its defects");
  if (c.verdict === "clean" && Array.isArray(c.defects) && c.defects.length) out.push("a clean verdict has no defects");
  if (!c.report || typeof c.report !== "object") out.push("report: the craft report the check comes from");
  return out;
}

// ---------------------------------------------------------------- the blind check (§8.1 p. 1)

/**
 * What the blind judge gets: a strip of frames over the whole clip — the moments the signals found,
 * half a second of context around them, the rest spread evenly — in a shuffled order under neutral
 * labels. Neither the selection nor the order tells where the signals looked, and there is no code and
 * no measurement in it. `findings` stays with the host: it maps the judge's answer back.
 */
export interface BlindCheck {
  /** Show the judge the frame at `t` (seconds) under `label`, in this order. */
  frames: Array<{ label: string; t: number }>;
  /** For the host only, never shown to the judge: the labels inside each finding's stretch. */
  findings: Array<{ id: string; labels: string[] }>;
  /** The one question for the judge, in Russian: the classes of the §8.1 list, not what was found. */
  question: string;
}

export const BLIND = { frames: 12, context: 0.5 } as const;
export const BLIND_QUESTION = "Это кадры одного сгенерированного клипа в случайном порядке. На каких из них брак изображения: чёрный или пустой кадр вместо картинки, вспышка, застывшая или разрушенная картинка? Плавное затемнение, ночная сцена и намеренный стоп-кадр — не брак. В defect_frames перечисли подписи кадров с браком; если брака нет — оставь список пустым.";

function seeded(text: string): () => number {
  let a = 2166136261;
  for (const ch of text) a = Math.imul(a ^ ch.codePointAt(0)!, 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function blindStrip(defects: GenDefect[], report: CraftReport, o: { seed?: string } = {}): BlindCheck {
  const duration = Math.max(0, report.target.duration ?? 0);
  const fps = report.target.fps && report.target.fps > 0 ? report.target.fps : 30;
  const step = 1 / fps;
  const last = Math.max(0, duration - step);
  const snap = (t: number) => r3(Math.round(Math.min(last, Math.max(0, t)) * fps) / fps);
  const times: number[] = [];
  const add = (t: number, gap: number) => {
    const s = snap(t);
    if (!times.some((x) => Math.abs(x - s) < gap)) times.push(s);
  };
  const span = (d: GenDefect): [number, number] => d.time ?? [0, duration];
  // the moments themselves (start, middle, last frame), then their context, then the whole clip
  for (const d of defects) {
    const [a, b] = span(d);
    for (const t of [a, (a + b) / 2, b - step]) add(t, step / 2);
  }
  for (const d of defects) {
    const [a, b] = span(d);
    add(a - BLIND.context, step / 2);
    add(b + BLIND.context, step / 2);
  }
  const gap = Math.max(step / 2, Math.min(0.25, duration / (2 * BLIND.frames)));
  for (const n of [BLIND.frames, BLIND.frames * 2, BLIND.frames * 4]) for (let k = 0; k < n && times.length < BLIND.frames; k++) add(((k + 0.5) * duration) / n, gap);
  const rnd = seeded(o.seed ?? report.id);
  const order = times.map((t) => ({ t, r: rnd() })).sort((p, q) => p.r - q.r);
  const label = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `K${i + 1}`);
  const frames = order.map((x, i) => ({ label: label(i), t: x.t }));
  // inside a finding by frame number, not by the millisecond-rounded time: the defect's last frame n sits in
  // the strip as round(n / fps, 3), which may lie a hair past (b − step) — it is still frame n
  const frameNo = (t: number) => Math.round(t * fps);
  const findings = defects.map((d) => {
    const [a, b] = span(d);
    const first = frameNo(a);
    const lastNo = Math.max(first, frameNo(b) - 1);
    return { id: d.finding, labels: frames.filter((f) => frameNo(f.t) >= first && frameNo(f.t) <= lastNo).map((f) => f.label) };
  });
  return { frames, findings, question: BLIND_QUESTION };
}

/**
 * The judge's answer → GenState.blind: a finding is confirmed when the judge named at least one frame
 * inside its stretch, a false positive otherwise (the judge only cancels, never adds a defect).
 */
export function blindVerdicts(b: BlindCheck, flagged: string[]): Record<string, "confirmed" | "false-positive"> {
  const named = new Set(flagged.map((x) => String(x).trim().toUpperCase()));
  return Object.fromEntries(b.findings.map((f) => [f.id, f.labels.some((l) => named.has(l.toUpperCase())) ? "confirmed" : "false-positive"]));
}

// ---------------------------------------------------------------- what happens next (§8.1 rules)

export interface GenState {
  /** Overrides check.attempt. */
  attempt?: number;
  /** Gateway codes the prompt linter warned about before launch: no auto-refund for them (p. 5). */
  warned?: GatewayDefect[];
  /** Blind judge per finding id (blindVerdicts): it may cancel a false positive, never assign a refund (p. 1). */
  blind?: Record<string, "confirmed" | "false-positive">;
  /**
   * The blind judge could not give a verdict (no answer, an unreadable answer, a refusal, the call failed
   * after its retries). The metric defects waiting for it then stay without an auto-refund (keep-out):
   * an unconfirmed signal never moves money, and the creator may still press «брак» for a person's review.
   */
  blindUnavailable?: boolean;
  /** Free automatic regenerations left this month (p. 7). Unknown → none is started: the clip is refunded and the creator decides. */
  freeRegenerationsLeft?: number | null;
  /**
   * The gateway's RefundPolicy. A metric code is refunded only when its measured precision reaches the
   * threshold; without the policy no metric defect is (the gateway itself refuses it: 422).
   */
  refund?: { threshold: number; metricPrecision: Record<string, number> } | null;
}

export type GenAction = "accept" | "blind-check" | "regenerate" | "refund" | "keep-out";

export interface GenDecision {
  action: GenAction;
  /** One call to the gateway: reportDefect(jobId, code, evidence). Null: nothing to refund. */
  refund: { jobId: string | null; code: GatewayDefect; evidence: Record<string, unknown> } | null;
  /**
   * keep-out only because the RefundPolicy does not enable a metric code yet (missing, or its precision is
   * not measured or below the threshold): the refund that would have been sent. Never sent — the worker logs
   * it as a case for a person's review (refund case `action: "shadow"`, docs/accuracy.md), so black and frozen
   * frames get their measured precision while their refunds are still off. Null otherwise.
   */
  shadowRefund: { jobId: string | null; code: GatewayDefect; evidence: Record<string, unknown> } | null;
  /** Start the one automatic regeneration (p. 1). */
  regenerate: boolean;
  /** With `regenerate`: check the new clip with this attempt (2), so a second defect refunds instead of looping. */
  nextAttempt: number | null;
  /** With `regenerate`: the job the new one replaces. */
  regenerationOf: string | null;
  /** May the clip enter the project? A defective one does not (p. 3); its preview carries a watermark. */
  intoProject: boolean;
  watermarkPreview: boolean;
  /** For "blind-check": the strip to show the judge (no codes, no measurements). */
  blindCheck: BlindCheck | null;
  /** Defects that stand after the blind check. */
  defects: GenDefect[];
  /** For the creator, in Russian. */
  reason: string;
}

/**
 * Codes that go to the blind judge first although their gateway code is technical: a nearly even fill
 * may be a picture of almost nothing (fog, a pale wall). Once confirmed they are refunded as technical.
 */
export const BLIND_FIRST: ReadonlySet<string> = new Set(["D5.near-empty"]);
const blindFirst = (d: GenDefect) => d.kind === "metric" || BLIND_FIRST.has(d.code);

export function decideGeneration(check: GenCheck, state: GenState = {}): GenDecision {
  const attempt = Math.max(1, Math.floor(state.attempt ?? check.attempt));
  const base = { refund: null, shadowRefund: null, regenerate: false, blindCheck: null, nextAttempt: null, regenerationOf: null } as const;
  if (check.verdict !== "defect") {
    const note = check.verdict === "unchecked" ? `Проверка брака не выполнена (${check.errors.join(", ") || "нет видео"}): клип принят без неё, возврат — только по техническим проверкам шлюза.` : "Брака из списка не найдено.";
    return { ...base, action: "accept", intoProject: true, watermarkPreview: false, defects: [], reason: note };
  }
  const blind = state.blind || {};
  const decisive = check.defects.filter((d) => !blindFirst(d));
  const pending = check.defects.filter((d) => blindFirst(d) && !blind[d.finding]);
  // a measured technical defect decides the outcome on its own: a judge call would not change it
  if (!decisive.length && pending.length && !state.blindUnavailable) {
    return {
      ...base,
      action: "blind-check",
      blindCheck: blindStrip(pending, check.report),
      intoProject: false,
      watermarkPreview: true,
      defects: check.defects,
      reason: "Сигналы нашли возможный брак; кадры смотрит судья вслепую, он может только отменить ложное срабатывание.",
    };
  }
  // no verdict from the judge: what waited for it is neither cancelled nor confirmed — no money moves on it
  if (!decisive.length && pending.length && !check.defects.some((d) => blindFirst(d) && blind[d.finding] === "confirmed")) {
    return {
      ...base,
      action: "keep-out",
      intoProject: false,
      watermarkPreview: true,
      defects: pending,
      reason: `Возможный брак: ${pending.map((d) => d.measured).join("; ")}. Судья вслепую не дал ответа, поэтому без авто-возврата; клип не добавлен в проект. Можно оставить клип сознательно, перегенерировать за кредиты или нажать «брак» — кадры посмотрит человек.`,
    };
  }
  const stand = [...decisive, ...check.defects.filter((d) => blindFirst(d) && blind[d.finding] === "confirmed")];
  if (!stand.length) return { ...base, action: "accept", intoProject: true, watermarkPreview: false, defects: [], reason: "Судья вслепую отменил срабатывание сигналов: брака нет." };
  const warned = new Set(state.warned || []);
  const policy = state.refund ?? null;
  const precise = (d: GenDefect) => d.kind === "technical" || (!!policy && (policy.metricPrecision[d.gateway] ?? -1) >= policy.threshold);
  const eligible = stand.filter((d) => !warned.has(d.gateway) && precise(d));
  const what = stand.map((d) => d.measured).join("; ");
  const evidenceOf = (first: GenDefect, all: GenDefect[]) => ({ craftCode: first.code, finding: first.finding, time: first.time, measured: first.measured, confidence: first.confidence, attempt, report: check.report.id, all: all.map((d) => d.code) });
  if (!eligible.length) {
    const why = stand.every((d) => warned.has(d.gateway)) ? "о таком риске предупреждали до запуска, поэтому без авто-возврата" : !policy ? "политика возврата шлюза не передана: брак по метрике без авто-возврата" : "точность этой метрики ещё не измерена или ниже порога для авто-возврата";
    // what the policy alone held back (not what the linter warned about): logged for a person, never sent
    const held = stand.filter((d) => !warned.has(d.gateway) && !precise(d));
    const shadowRefund = held.length ? { jobId: check.jobId, code: held[0].gateway, evidence: { ...evidenceOf(held[0], held), shadow: true } } : null;
    return { ...base, action: "keep-out", shadowRefund, intoProject: false, watermarkPreview: true, defects: stand, reason: `Брак: ${what}. Клип не добавлен в проект; ${why}. Можно перегенерировать за кредиты или оставить клип сознательно.` };
  }
  const first = eligible.find((d) => d.kind === "technical") ?? eligible[0];
  const evidence = evidenceOf(first, eligible);
  const refund = { jobId: check.jobId, code: first.gateway, evidence };
  const free = typeof state.freeRegenerationsLeft === "number" ? state.freeRegenerationsLeft : null;
  if (attempt === 1 && free != null && free > 0) {
    return { ...base, action: "regenerate", refund, regenerate: true, nextAttempt: 2, regenerationOf: check.jobId, intoProject: false, watermarkPreview: true, defects: stand, reason: `Брак: ${what}. Кредиты за клип вернутся, запущена одна бесплатная перегенерация.` };
  }
  const tail = attempt > 1 ? "Повторная генерация тоже с браком: кредиты возвращены." : free == null ? "Кредиты за клип возвращены; остаток бесплатных перегенераций неизвестен, перегенерировать — по решению автора." : "Лимит бесплатных перегенераций на этот месяц исчерпан: кредиты за клип возвращены.";
  return { ...base, action: "refund", refund, intoProject: false, watermarkPreview: true, defects: stand, reason: `Брак: ${what}. ${tail}` };
}

/**
 * §8.1 p. 4: a clip trimmed away from its failure pays for the share it keeps (whole credits, at least
 * 1 for any kept length). Not applicable when the kept part overlaps the defect. `defect` is the failing
 * stretch; `defectStart` alone means the failure runs to the end of the clip.
 */
export function partialCharge(o: { priceCredits: number; durationSec: number; kept: [number, number]; defect?: [number, number] | null; defectStart?: number | null }): { ok: boolean; charge: number; refund: number; reason: string } {
  const price = Math.max(0, Math.round(o.priceCredits));
  const dur = Math.max(0, o.durationSec);
  const a = Math.max(0, Math.min(dur, o.kept[0]));
  const b = Math.max(a, Math.min(dur, o.kept[1]));
  if (!dur || !price) return { ok: false, charge: price, refund: 0, reason: "нет длительности или цены" };
  const bad: [number, number] | null = o.defect ? [Math.min(o.defect[0], o.defect[1]), Math.max(o.defect[0], o.defect[1])] : o.defectStart != null ? [o.defectStart, dur] : null;
  if (bad && Math.min(b, bad[1]) - Math.max(a, bad[0]) > 1e-3) return { ok: false, charge: price, refund: 0, reason: "в оставленной части есть брак: частичное списание только за часть без сбоя" };
  const kept = b - a;
  const charge = kept > 0 ? Math.min(price, Math.max(1, Math.round((price * kept) / dur))) : 0;
  return { ok: true, charge, refund: price - charge, reason: `оставлено ${f1(kept)} из ${f1(dur)} с` };
}

// ---------------------------------------------------------------- prompt linter (rules, v0)

export interface LintWarning {
  id: "multi-action" | "long-text" | "hands-object" | "group";
  /** The gateway codes this warning takes off auto-refund (§8.1 p. 5). */
  waives: GatewayDefect[];
  /** The model's measured defect rate for this risk, when known (§8.1: «брак примерно в N % клипов»). */
  rate: number | null;
  message: string;
}

export interface LintResult {
  warnings: LintWarning[];
  /** The prompt asks for text in the frame: the gateway's JobParams.textInPrompt. */
  textInPrompt: boolean;
  /** Union of `waives` (GenState.warned). */
  warned: GatewayDefect[];
}

/**
 * Word boundaries that know Cyrillic and ʻ: `\b` is ASCII-only in JavaScript, so «\bчеловек\b» never
 * matches. `word` needs a boundary on both sides, `stem` only on the left (word forms follow).
 */
const L = "(?<![\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";
const word = (alts: string, flags = "iu") => new RegExp(`${L}(?:${alts})${R}`, flags);
const stem = (alts: string, flags = "iu") => new RegExp(`${L}(?:${alts})`, flags);

const QUOTED = /[«"“„]([^«»"“”„]{1,120})[»"”“]/g;
/** Text in the frame, word by word (EN words, RU and UZ stems); «текстура» is not text, «matnsiz» is «without text». */
const TEXT_WORD = stem("text(?:s)?" + R + "|captions?" + R + "|titles?" + R + "|sign(?:s|board|boards)?" + R + "|logos?" + R + "|lettering" + R + "|labels?" + R + "|written" + R + "|words?" + R + "|надпис\\p{L}*|текст(?!ур)\\p{L}*|вывеск\\p{L}*|логотип\\p{L}*|заголов\\p{L}*|титр\\p{L}*|yozuv\\p{L}*|matn\\p{L}*|lavha\\p{L}*", "giu");
/** Words that cancel a text word before it in the same clause («no text, no logos», «без текста и надписей»). */
const NEGATOR = /^(?:no|without|not|never|без|нет|никаких|никакого|ни|не)$/iu;
/** Words allowed between a negator and the text word it cancels. */
const FILLER = /^(?:and|or|any|on-screen|onscreen|visible|written|other|и|или|а|также|какого-либо|каких-либо|любого|любых|видимого|видимых|лишнего|лишних|других)$/iu;

/**
 * Matches of `re` that the prompt asks for: a match is dropped when a negator stands before it in its
 * clause with only fillers (or more words of the same kind, `same`) in between — «no text, no logos»,
 * «без текста и надписей», «no people», «без людей».
 */
function asked(re: RegExp, p: string, same: (w: string) => boolean = () => false): string[] {
  const out: string[] = [];
  const g = re.global ? re : new RegExp(re.source, re.flags + "g");
  for (const m of p.matchAll(g)) {
    // the words before it in its clause, nearest first
    const clause = p.slice(0, m.index).split(/[.,;:!?\n()]/u).pop() || "";
    const before = clause.trim().split(/\s+/u).filter(Boolean).reverse();
    let negated = false;
    for (const b of before) {
      if (NEGATOR.test(b)) {
        negated = true;
        break;
      }
      if (FILLER.test(b) || same(b)) continue;
      break;
    }
    if (!negated) out.push(m[0]);
  }
  return out;
}

/** Text words of a prompt that are asked for (not negated; Uzbek «-siz» is «without»). */
function textMentions(p: string): string[] {
  return asked(TEXT_WORD, p, (w) => TEXT_WORD_SINGLE.test(w)).filter((w) => !/^(?:yozuv|matn)\p{L}*siz$/iu.test(w));
}
const TEXT_WORD_SINGLE = new RegExp(`^(?:${TEXT_WORD.source})`, "iu");

const HANDS = new RegExp(
  [
    word("hold|holds|holding|held|grips?|gripping|gripped|clutch(?:es|ing)?"),
    word("in\\s+(?:his|her|their|the|its|one's|both)\\s+hands?"),
    word("в\\s+рук(?:е|ах|и|у)"),
    word("держ(?:ит|ат|ать|а|ал|ала|али|ащ\\p{L}*|ит\\p{L}*)|удержива(?:ет|ют|я|ть|ющ\\p{L}*)|сжима(?:ет|ют|я|ть|ющ\\p{L}*)"),
    word("qo[ʻ'‘`]l(?:i|ida|ida\\p{L}*)|ushla\\p{L}*"),
  ]
    .map((r) => r.source)
    .join("|"),
  "iu",
);
const GROUP = new RegExp(
  [
    word("crowds?|group\\s+of|people|team|family|families|friends|audience|dancers|couples"),
    stem("толп\\p{L}*|групп(?:а|ы|у|ой|е)" + R + "|зрител\\p{L}*"),
    word("люди|людей|семья|семьи|семью|семьёй|команда|команды|друзья|друзей|подруги|подруг|ребята|несколько\\s+человек"),
    word("olomon|guruh\\p{L}*|odamlar\\p{L}*|oila\\p{L}*|do[ʻ'‘`]stlar\\p{L}*"),
  ]
    .map((r) => r.source)
    .join("|"),
  "iu",
);
const NUM_WORDS = "three|four|five|six|seven|eight|nine|ten|три|четыре|пять|шесть|семь|восемь|девять|десять|uch|to[ʻ'‘`]rt|besh|olti|yetti|sakkiz|to[ʻ'‘`]qqiz|o[ʻ'‘`]n";
const PEOPLE_NOUNS = "people|persons|men|women|kids|children|friends|girls|boys|dancers|человек|людей|мужчин|женщин|детей|друзей|девушек|девочек|парней|мальчиков|подруг|ребят|kishi\\p{L}*|odam\\p{L}*|bola\\p{L}*|do[ʻ'‘`]st\\p{L}*|qiz\\p{L}*";
/** Three or more people by number: «5 человек», «Пять человек», «трое друзей», «three friends». */
const PEOPLE_N = new RegExp(`${L}(?:(?:[3-9]|\\d{2,})|${NUM_WORDS})\\s+(?:${PEOPLE_NOUNS})${R}|${word("трое|четверо|пятеро|шестеро|семеро|восьмеро").source}`, "iu");
const THEN = new RegExp(`${word("then|after that|afterwards|next|finally|затем|потом|после этого|в конце|keyin|so[ʻ'‘`]ng(?:ra)?", "giu").source}`, "giu");

/**
 * Risks of a prompt (§8.1 «до запуска»), told with their price instead of as rules: telling the
 * creator to avoid hands, text and groups would push every prompt towards stock shots (К5). Short
 * text in Latin script (up to three words) is not warned about: a garbled one is then refundable.
 * Text that the prompt rules out («no text», «без надписей», «matnsiz») is not text in the prompt.
 */
export function lintPrompt(prompt: string, o: { rates?: Partial<Record<GatewayDefect, number>> } = {}): LintResult {
  const p = String(prompt || "");
  const warnings: LintWarning[] = [];
  const rate = (code: GatewayDefect) => (o.rates && typeof o.rates[code] === "number" ? o.rates[code]! : null);
  const price = (code: GatewayDefect) => {
    const r = rate(code);
    return r == null ? "доля брака у этой модели ещё не измерена" : `брак примерно в ${Math.round(r * 100)} % клипов этой модели`;
  };
  const quoted = [...p.matchAll(QUOTED)].map((m) => m[1].trim()).filter(Boolean);
  const mentions = textMentions(p);
  const textInPrompt = quoted.length > 0 || mentions.length > 0;
  const hard = quoted.filter((q) => q.split(/\s+/).length > 3 || q.length > 24 || /[Ѐ-ӿʻʼ]/.test(q));
  if (hard.length || (!quoted.length && mentions.length && /[Ѐ-ӿ]/.test(p))) {
    warnings.push({ id: "long-text", waives: ["garbled_text"], rate: rate("garbled_text"), message: `Текст в кадре${hard.length ? ` («${hard[0].slice(0, 40)}»)` : ""}: длинный текст, кириллицу и ʻ модели пишут с ошибками — ${price("garbled_text")}. Такой брак не возвращается автоматически; короткую латинскую надпись или титр поверх клипа модель не испортит.` });
  }
  if (HANDS.test(p)) warnings.push({ id: "hands-object", waives: ["morphing"], rate: rate("morphing"), message: `Предмет в руках: пальцы и хват — частый брак генерации — ${price("morphing")}. Без авто-возврата за руки.` });
  if (asked(GROUP, p).length || asked(PEOPLE_N, p).length) warnings.push({ id: "group", waives: ["face_drift"], rate: rate("face_drift"), message: `Несколько людей в кадре: лица чаще «плывут» и меняются — ${price("face_drift")}. Без авто-возврата за подмену лица.` });
  const steps = (p.match(THEN) || []).length;
  const actions = p.split(/[.;!?\n]+/).filter((s) => s.trim().split(/\s+/).length >= 3).length;
  if (steps >= 2 || (steps >= 1 && actions >= 3)) warnings.push({ id: "multi-action", waives: [], rate: null, message: "Больше двух действий в одном клипе: порядок действий модели держат в 15–29 % случаев (VBench-2.0). Надёжнее разбить на два клипа." });
  const warned = [...new Set(warnings.flatMap((w) => w.waives))];
  return { warnings, textInPrompt, warned };
}

/** The critical findings of a review that a generation check acts on (for UIs and logs). */
export function genDefectsOf(report: CraftReport): Finding[] {
  return report.findings.filter((f) => counts(f) && f.severity === "critical" && !!gatewayCode(f.code) && !!codeInfo(f.code)?.defect);
}
