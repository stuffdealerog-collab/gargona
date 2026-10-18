// The Cloud head (E6.2): Gargona's built-in generation head on our gateway, as the desktop app and both
// brains see it. Note 03 «Голова «Облако» в приложении», note 04 §4.3 / §17 (the open markup).
//
// The tools themselves are stream 1's (src/mcp/cloud-tools.ts: names, zod inputs, descriptions; they
// forward to the editor's cloud.* methods). This module is the source of truth for the service side
// other streams build on (like contract.ts is for the cloud task endpoint):
//   - what a cloud.generate call sends to the gateway: jobParams() maps the tool's inputs to the
//     gateway's job params, and says which inputs the gateway cannot take yet (unsupportedInputs);
//   - the price before launch «оптом $X · у нас N кр. (≈ $Y)» in ru / uz / en, from the gateway's
//     quote (stream 8 shows it on the model card and in the approval) — priceLine();
//   - what a finished job becomes in the project: a file in the project's workspace, imported as a
//     media item with its generation passport (stream 3: media import, MediaItem.gen) — importPlan(),
//     genPassport();
//   - which download addresses the app may fetch at all — safeDownloadUrl().
// The rule for brains (a generation only within the credits the creator allowed, naming its model)
// is decideCloudTool in policy.ts, with CHECKED_FIELDS for the media a generation takes; the app
// re-checks the real price before it calls the gateway (app-client.ts). The money rule itself (no
// question per generation inside the creator's explicit allowance for one task, a yes for each one
// above it, nothing by default) is written on CloudTaskRequest.cloudCredits in contract.ts; what
// cloud.generate answers when nothing was started is CLOUD_NOT_STARTED below.
//
// The gateway (stream 6) serves the head: GET /v1/models (?: the catalogue with quotes), GET
// /v1/models/:id, GET /v1/balance, POST /v1/jobs (Idempotency-Key), GET /v1/jobs/:id, POST
// /v1/jobs/:id/cancel. The shapes below mirror its modelView, jobView and Passport structurally
// (gateway/src/http/app.ts, gateway/src/jobs/service.ts); this package never imports the gateway.
//
// Prices are the gateway registry's (gateway/registry/models.json, 1 credit = $0.01 in a
// subscription), placeholders until the G1–G3 gates of 22.11 (note 04; plans.ts only after them).
import { CLOUD_KINDS, type CloudKind } from "./policy.ts";
import { pickLang, type Lang } from "./region.ts";

// -----------------------------------------------------------------------------------------------
// Gateway shapes (structural mirrors)

/** gateway Quote + modelView: one model of GET /v1/models. */
export interface CloudQuote {
  model: string;
  title: string;
  /** "video" | "image" | "voice" | "music" | "sfx" | "3d" (the registry's kinds). */
  kind: string;
  tier: string;
  credits: number;
  /** credits × creditUsd: what the creator pays, in dollars. */
  ourUsd: number;
  /** API models: the cheapest wholesale price per request; own models: null. */
  wholesaleUsd: number | null;
  /** Own models: the price range of a similar API model (note 04 §4.4). */
  analogueApiUsd: readonly [number, number] | null;
  /** The gateway's own Russian line (priceLine(q, "ru") gives the same text). */
  display?: string;
  attribution: string | null;
  /** Served for the creator's location as asked (false: a substitute or nothing). */
  available?: boolean;
  substitute?: { model: string; credits: number } | null;
}

/** gateway JobOutput. */
export interface CloudJobOutput {
  url: string;
  mime: string;
  bytes?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  measured?: "ffprobe";
}

/** gateway Passport (what the job's route decided). */
export interface CloudJobPassport {
  model: string;
  requestedModel: string;
  title: string;
  provider: string;
  providerModel: string;
  licence: string;
  attribution: string | null;
  substitutedFrom: string | null;
  substitutionNote: string | null;
  routeSnapshot: string | null;
  ownerTermsSnapshot: string | null;
  priceCredits: number;
  createdAt: number;
}

export type CloudJobStatus = "queued" | "submitted" | "succeeded" | "failed" | "refunded" | "canceled";

/** gateway jobView (as a user sees it). */
export interface CloudJob {
  id: string;
  model: string;
  servedModel: string | null;
  status: CloudJobStatus;
  priceCredits: number;
  output: CloudJobOutput | null;
  error: string | null;
  refundReason: string | null;
  passport: CloudJobPassport | null;
  cancelRequested?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** gateway JobParams: what POST /v1/jobs takes as `params` (validateParams). */
export interface CloudJobParams {
  prompt: string;
  negativePrompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  seed?: number;
  imageUrl?: string;
  textInPrompt?: boolean;
}

/** 1 credit = $0.01 in a subscription (gateway registry creditUsd). */
export const CREDIT_USD = 0.01;

/** gateway validateParams limits. */
export const CLOUD_PARAM_LIMITS = {
  promptChars: 4000,
  negativePromptChars: 2000,
  maxDurationSec: 20,
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  /** cloud_job waits at most this long per call (the app's MCP answers within ~45 s). */
  maxWaitSec: 40,
} as const;

// -----------------------------------------------------------------------------------------------
// From a tool call to the gateway's job (contract for the desktop's cloud.generate, src/main/cloud*.ts)

/** The kind a generate tool makes ("cloud_generate_video" → "video"), or null. */
export function generateKind(tool: string): CloudKind | null {
  const m = /^cloud_generate_([a-z]+)$/.exec(tool);
  return m && (CLOUD_KINDS as readonly string[]).includes(m[1]) ? (m[1] as CloudKind) : null;
}

/**
 * The gateway's `params` for a generate call, from the tool's inputs as stream 1 registers them
 * (prompt / text, negative, duration, aspect, seed). Media the call takes (refs, frames, masks,
 * control and guide videos, a chained shot) need an upload the gateway does not have yet: see
 * unsupportedInputs().
 */
/** Inputs of the generate tools that jobParams() turns into the gateway's params. */
export const JOB_PARAM_INPUTS: readonly string[] = ["prompt", "text", "negative", "duration", "aspect", "seed", "textInPrompt"];
/** Inputs that place the result in the project (stream 1's `placement`): the app's, never the gateway's. */
export const PLACEMENT_INPUTS: readonly string[] = ["name", "start", "trackId"];
/**
 * Inputs that choose the route, sent beside the params (POST /v1/jobs): allowSubstitute names the one
 * substitute the gateway offers for an unavailable model (note 23 §2.5), priced as itself before launch.
 */
export const ROUTING_INPUTS: readonly string[] = ["allowSubstitute"];

export function jobParams(input: Record<string, unknown>): CloudJobParams {
  const prompt = typeof input.prompt === "string" ? input.prompt : typeof input.text === "string" ? input.text : "";
  const out: CloudJobParams = { prompt: prompt.trim() };
  if (typeof input.negative === "string" && input.negative) out.negativePrompt = input.negative;
  if (typeof input.duration === "number") out.durationSec = input.duration;
  if (typeof input.aspect === "string" && input.aspect) out.aspectRatio = input.aspect;
  if (typeof input.seed === "number") out.seed = input.seed;
  // Text in the frame makes garbled text a refundable defect: only when the call says so, never guessed.
  if (input.textInPrompt === true) out.textInPrompt = true;
  return out;
}

/**
 * Inputs of the Cloud head's tools that the gateway's job (v0) cannot take: the app answers them with
 * an error, not a silent drop. With JOB_PARAM_INPUTS, PLACEMENT_INPUTS and "model" this covers every
 * input of stream 1's generate tools (test/cloud-head.test.ts fails on a new one nobody handles).
 */
export const UNSUPPORTED_INPUTS: readonly string[] = ["refs", "first_frame", "last_frame", "keyframes", "control", "control_video", "control_masks", "camera_text", "chain", "guide_video", "width", "height", "count", "resolution", "voice", "language", "speed", "instrumental"];

/**
 * The inputs of a generate call the gateway's job cannot carry yet (v0: prompt, negative, length,
 * aspect and seed only; media inputs wait for an upload endpoint on the gateway, voice and music
 * settings for their models). Empty when the call can go as it is.
 */
export function unsupportedInputs(input: Record<string, unknown>): string[] {
  return UNSUPPORTED_INPUTS.filter((k) => input[k] !== undefined && input[k] !== null && !(Array.isArray(input[k]) && !(input[k] as unknown[]).length));
}

/**
 * Contract for the desktop's cloud.generate (src/main/cloud*.ts): it answers with an error (an MCP
 * isError result) ONLY when no job was created and nothing was reserved, and then its message starts
 * with one of these codes ("insufficient_credits: …", or JSON {"error": "insufficient_credits", …}):
 * the gateway's refusals of POST /v1/jobs before the job (gateway/src/jobs/service.ts) and the app's own
 * refusals before it calls the gateway. Once POST /v1/jobs may have created a job (a timeout after
 * the request went out, idempotency_conflict, a failed import afterwards) cloud.generate returns the
 * job with its status instead, never an error: the app's running total keeps those credits, so an
 * allowance is never used twice (app-client.ts gives credits back only for these codes).
 *
 * The app's own codes: no_quote (the price before launch could not be fetched, so nothing runs:
 * decisions 13 №239, №340), cloud_unavailable (no gateway in this build, or the creator is not signed
 * in), unauthorized (the gateway refused the licence token, also after one refresh); account_on_hold is
 * the gateway's refusal of a new job for an account on moderation hold. not_confirmed: a generation an
 * outside client asked for (Claude Desktop, Claude Code) that the creator declined or did not answer in
 * time (the desktop's cloud-confirm.ts); price_changed: the model's price grew above what the creator
 * agreed to (the cloud brain's allowance, or a yes) between the question and the launch.
 */
export const CLOUD_NOT_STARTED: readonly string[] = [
  "invalid_params",
  "unknown_model",
  "region_closed",
  "no_route",
  "insufficient_credits",
  "moderation_cooldown",
  "unsupported_inputs",
  "kind_mismatch",
  "no_quote",
  "cloud_unavailable",
  "unauthorized",
  "account_on_hold",
  "not_confirmed",
  "price_changed",
];

/** The not-started code of a failed cloud.generate result (see CLOUD_NOT_STARTED), or null: then the credits stay counted. */
export function generationNotStarted(out: { content?: unknown; isError?: boolean } | null | undefined): string | null {
  if (!out?.isError || !Array.isArray(out.content)) return null;
  const first = out.content.find((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text" && typeof (c as { text?: unknown }).text === "string");
  if (!first) return null;
  // The editor's MCP server writes a handler's error as "Error: <message>" (src/mcp/server.ts fail).
  const text = first.text.trim().replace(/^Error:\s*/, "");
  let code: unknown = /^([a-z_]+)(?=$|[:\s])/.exec(text)?.[1];
  if (text.startsWith("{")) {
    try {
      code = (JSON.parse(text) as { error?: unknown }).error;
    } catch {
      code = null;
    }
  }
  return typeof code === "string" && CLOUD_NOT_STARTED.includes(code) ? code : null;
}

// -----------------------------------------------------------------------------------------------
// The price before launch (note 04 §4.3, §17 №14: «оптом / у нас»)

/** "$1,15" (ru, uz) or "$1.15" (en): two decimals, as the gateway writes it. */
export function usdText(n: number, lang: Lang = "ru"): string {
  const s = n.toFixed(2);
  return `$${lang === "en" ? s : s.replace(".", ",")}`;
}

const PRICE_WORDS: Record<Lang, { wholesale: string; ours: string; cr: string; analogue: string }> = {
  ru: { wholesale: "оптом", ours: "у нас", cr: "кр.", analogue: "похожая модель по API" },
  uz: { wholesale: "ulgurji", ours: "bizda", cr: "kr.", analogue: "API orqali oʻxshash model" },
  en: { wholesale: "wholesale", ours: "with us", cr: "cr.", analogue: "a similar API model" },
};

/**
 * The open-markup line of a model: «оптом $1,15 · у нас 175 кр. (≈ $1,75)» for API models, «у нас
 * 12 кр. (≈ $0,12) · похожая модель по API ≈ $0,25–0,50» for our own (the gateway's `display` is the
 * Russian one; a test keeps them equal).
 */
export function priceLine(q: Pick<CloudQuote, "credits" | "wholesaleUsd" | "analogueApiUsd"> & { ourUsd?: number }, langIn?: string): string {
  const lang = pickLang(langIn);
  const w = PRICE_WORDS[lang];
  const ourUsd = q.ourUsd ?? q.credits * CREDIT_USD;
  const ours = `${w.ours} ${q.credits} ${w.cr} (≈ ${usdText(ourUsd, lang)})`;
  if (q.wholesaleUsd !== null && q.wholesaleUsd !== undefined) return `${w.wholesale} ${usdText(q.wholesaleUsd, lang)} · ${ours}`;
  if (q.analogueApiUsd) return `${ours} · ${w.analogue} ≈ ${usdText(q.analogueApiUsd[0], lang)}–${usdText(q.analogueApiUsd[1], lang).slice(1)}`;
  return ours;
}

// -----------------------------------------------------------------------------------------------
// Results: the download address, the file, the passport (contract for stream 3)

/** Media types a Cloud job may deliver, and the extension and media kind each becomes. */
export const CLOUD_MEDIA_TYPES: Readonly<Record<string, { ext: string; media: "av" | "image" }>> = {
  "video/mp4": { ext: "mp4", media: "av" },
  "video/webm": { ext: "webm", media: "av" },
  "video/quicktime": { ext: "mov", media: "av" },
  "image/png": { ext: "png", media: "image" },
  "image/jpeg": { ext: "jpg", media: "image" },
  "image/webp": { ext: "webp", media: "image" },
  "audio/mpeg": { ext: "mp3", media: "av" },
  "audio/wav": { ext: "wav", media: "av" },
  "audio/x-wav": { ext: "wav", media: "av" },
  "audio/ogg": { ext: "ogg", media: "av" },
  "audio/flac": { ext: "flac", media: "av" },
  "audio/mp4": { ext: "m4a", media: "av" },
};

/** Largest file the app downloads for one job (a 20 s 1080p clip is far below; a bigger answer is a fault). */
export const MAX_CLOUD_FILE_BYTES = 1024 * 1024 * 1024;

/**
 * An address the app may download a job's file from: https, a host name (no IP literal, no local or
 * internal name), no credentials in the URL. The gateway is ours, but the app never lets an answer
 * from the network make it fetch from the creator's own network.
 *
 * This is the shape check only: a public name can still resolve to 127.0.0.1 or 10.x (DNS rebinding, a
 * CDN name under someone else's control). The desktop's downloader must also resolve the host and
 * refuse a private address before it connects, do the same on every redirect (decision 13 №233,
 * assertPublicUrl of src/engine/research.ts, as studio.ts's download does), and stop at
 * CloudImportPlan.maxBytes while the body streams, whatever Content-Length said.
 */
export function safeDownloadUrl(u: unknown): URL | null {
  if (typeof u !== "string" || u.length > 4096) return null;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) return null;
  if (/^\[.*\]$/.test(host) || /^\d+(\.\d+){0,3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return null;
  if (/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|test|invalid|example)$/.test(host)) return null;
  return url;
}

/**
 * The one exception to safeDownloadUrl: the owner's local gateway (GARGONA_LOCAL_GEN, a dev checkout or
 * the QA flavour) serves its outputs from its own origin, http on a loopback port. Only that exact
 * origin (scheme, host and port) passes, never another loopback address or port, and never with
 * credentials in the URL. `origin` is the gateway the app itself started; null: no exception.
 */
export function trustedLocalUrl(u: unknown, origin: string | null | undefined): URL | null {
  if (typeof u !== "string" || u.length > 4096 || !origin) return null;
  let url: URL;
  let base: URL;
  try {
    url = new URL(u);
    base = new URL(origin);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || base.username || base.password) return null;
  return url.origin === base.origin ? url : null;
}

/** A file name the project can hold: ASCII letters, digits, dots and dashes only (the model id names it). */
function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, "-")
      .replace(/\.{2,}/g, ".")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 48) || "cloud"
  );
}

/** What the app asked the gateway for: kept in the passport (the job view does not return it). */
export interface CloudRequestFacts {
  tool: string;
  params: CloudJobParams;
  /** Media ids the generation took as input (the uploaded reference). */
  inputs?: string[];
}

/**
 * GenPassport (src/shared/types.ts, E2.2) of a Cloud head file. Structural mirror: stream 3 owns the
 * type; the fields here are the ones the Cloud head fills.
 */
export interface CloudGenPassport {
  v: 1;
  origin: "generated" | "tts";
  by: "user" | "claude" | "system";
  at: number;
  head: "cloud";
  tool: string;
  provider?: string;
  model?: string;
  modelVersion?: string;
  substitutedFor?: string;
  prompt?: string;
  negativePrompt?: string;
  seed?: number;
  params?: Record<string, string | number | boolean>;
  cost: { credits: number; usd: number };
  license?: { id?: string; attribution?: string };
  inputs?: string[];
  job: string;
  sourceUrl?: string;
  file: string;
  details?: Record<string, string | number | boolean>;
}

/** The import of a finished job: where to download from, the file name in the workspace, and the passport. */
export interface CloudImportPlan {
  url: string;
  /** Under the project's workspace: "cloud/<fileName>". */
  folder: "cloud";
  fileName: string;
  media: "av" | "image";
  maxBytes: number;
  passport: CloudGenPassport;
}

/** Why a job cannot be imported (the app says it and keeps the job id; a failed job is refunded by the gateway). */
export type CloudImportProblem = "not_finished" | "no_output" | "unsafe_url" | "unsupported_type" | "too_large";

/**
 * The import of a succeeded job, or the problem. `by` is who started it (Claude through a tool, the
 * creator in the head's panel); `request` what the app sent (the job view does not echo the prompt).
 */
export function importPlan(job: CloudJob, o: { by: "user" | "claude" | "system"; request: CloudRequestFacts; now: number; kind?: string; trustedOrigin?: string | null }): CloudImportPlan | { problem: CloudImportProblem } {
  if (job.status !== "succeeded") return { problem: "not_finished" };
  const out = job.output;
  if (!out) return { problem: "no_output" };
  const url = safeDownloadUrl(out.url) ?? trustedLocalUrl(out.url, o.trustedOrigin);
  if (!url) return { problem: "unsafe_url" };
  const type = CLOUD_MEDIA_TYPES[String(out.mime || "").toLowerCase().split(";")[0].trim()];
  if (!type) return { problem: "unsupported_type" };
  if (typeof out.bytes === "number" && out.bytes > MAX_CLOUD_FILE_BYTES) return { problem: "too_large" };
  const served = job.passport?.model || job.servedModel || job.model;
  const fileName = `${slug(served)}-${slug(job.id).slice(0, 12)}.${type.ext}`;
  return { url: url.href, folder: "cloud", fileName, media: type.media, maxBytes: MAX_CLOUD_FILE_BYTES, passport: genPassport(job, { ...o, fileName, url }) };
}

/** The generation passport of a succeeded job's file. */
export function genPassport(job: CloudJob, o: { by: "user" | "claude" | "system"; request: CloudRequestFacts; now: number; fileName: string; url?: URL; kind?: string }): CloudGenPassport {
  const p = job.passport;
  const kind = o.kind ?? generateKind(o.request.tool) ?? "";
  const params: Record<string, string | number | boolean> = {};
  const rp = o.request.params;
  if (rp.durationSec !== undefined) params.durationSec = rp.durationSec;
  if (rp.aspectRatio) params.aspectRatio = rp.aspectRatio;
  if (rp.textInPrompt) params.textInPrompt = true;
  if (job.output?.durationSec !== undefined) params.measuredDurationSec = job.output.durationSec;
  if (job.output?.width) params.width = job.output.width;
  if (job.output?.height) params.height = job.output.height;
  const details: Record<string, string | number | boolean> = {};
  if (p?.title) details.title = p.title;
  if (p?.requestedModel && p.requestedModel !== p.model) details.requestedModel = p.requestedModel;
  if (p?.substitutionNote) details.substitutionNote = p.substitutionNote;
  if (p?.routeSnapshot) details.routeSnapshot = p.routeSnapshot;
  if (p?.ownerTermsSnapshot) details.ownerTermsSnapshot = p.ownerTermsSnapshot;
  const credits = job.priceCredits;
  return {
    v: 1,
    origin: kind === "voice" ? "tts" : "generated",
    by: o.by,
    at: o.now,
    head: "cloud",
    tool: o.request.tool,
    ...(p?.provider ? { provider: p.provider } : {}),
    model: p?.model || job.servedModel || job.model,
    ...(p?.providerModel ? { modelVersion: p.providerModel } : {}),
    ...(p?.substitutedFrom ? { substitutedFor: p.substitutedFrom } : {}),
    prompt: rp.prompt,
    ...(rp.negativePrompt ? { negativePrompt: rp.negativePrompt } : {}),
    ...(rp.seed !== undefined ? { seed: rp.seed } : {}),
    ...(Object.keys(params).length ? { params } : {}),
    cost: { credits, usd: Math.round(credits * CREDIT_USD * 100) / 100 },
    ...(p?.licence || p?.attribution ? { license: { ...(p.licence ? { id: p.licence } : {}), ...(p.attribution ? { attribution: p.attribution } : {}) } } : {}),
    ...(o.request.inputs?.length ? { inputs: [...o.request.inputs] } : {}),
    job: job.id,
    // Without the query: a signed download address is a credential and expires anyway.
    ...(o.url ? { sourceUrl: `${o.url.origin}${o.url.pathname}` } : {}),
    file: o.fileName,
    ...(Object.keys(details).length ? { details } : {}),
  };
}

// -----------------------------------------------------------------------------------------------
// Texts the app shows around a generation (stream 8)

export const CLOUD_TEXTS: Readonly<Record<"approve" | "overAllowance" | "insufficient" | "refunded" | "noModels" | "mediaInputs" | "unsafe" | "confirmAsk" | "confirmNo" | "confirmTimeout" | "confirmBusy" | "priceChanged", Record<Lang, string>>> = {
  approve: {
    ru: "Сгенерировать в «Облаке»? {price}",
    uz: "«Bulut»da yaratilsinmi? {price}",
    en: "Generate in the Cloud head? {price}",
  },
  overAllowance: {
    ru: "Эта генерация стоит {credits} кр., а на задачу разрешено ещё {left} кр.",
    uz: "Bu yaratish {credits} kr. turadi, vazifaga esa yana {left} kr. ruxsat berilgan.",
    en: "This generation costs {credits} cr., and {left} cr. are left of what you allowed for this task.",
  },
  insufficient: {
    ru: "Не хватает кредитов: нужно {credits} кр. Пополнить можно в кабинете на сайте.",
    uz: "Kreditlar yetarli emas: {credits} kr. kerak. Saytdagi kabinetda toʻldirish mumkin.",
    en: "Not enough credits: {credits} cr. needed. You can top up in your account on the website.",
  },
  refunded: {
    ru: "Генерация не удалась, кредиты вернулись.",
    uz: "Yaratish muvaffaqiyatsiz boʻldi, kreditlar qaytarildi.",
    en: "The generation failed; your credits are back.",
  },
  noModels: {
    ru: "Для этого вида генерации в «Облаке» пока нет моделей.",
    uz: "Bu turdagi yaratish uchun «Bulut»da hozircha modellar yoʻq.",
    en: "The Cloud head has no models of this kind yet.",
  },
  mediaInputs: {
    ru: "Генерация по вашим изображениям и видео (референсы, кадры, маски) появится позже: сейчас «Облако» генерирует по тексту.",
    uz: "Rasm va videolaringiz asosida yaratish (namunalar, kadrlar, niqoblar) keyinroq paydo boʻladi: hozir «Bulut» matn boʻyicha yaratadi.",
    en: "Generating from your own pictures and videos (references, frames, masks) comes later: for now the Cloud head generates from text.",
  },
  unsafe: {
    ru: "Файл генерации пришёл по адресу, который Gargona не скачивает. Задача сохранена, напишите в поддержку.",
    uz: "Yaratish fayli Gargona yuklab olmaydigan manzildan keldi. Vazifa saqlandi, qoʻllab-quvvatlashga yozing.",
    en: "The generated file came from an address Gargona does not download from. The job is kept; please contact support.",
  },
  // The creator's yes for a generation an outside client (Claude Desktop, Claude Code) or the cloud brain
  // asks for (the desktop's cloud-confirm.ts; stream 8 renders the dialog).
  confirmAsk: {
    ru: "{client} хочет сгенерировать в «Облаке» ({kind}, {model}). {price}",
    uz: "{client} «Bulut»da yaratmoqchi ({kind}, {model}). {price}",
    en: "{client} wants to generate in the Cloud head ({kind}, {model}). {price}",
  },
  confirmNo: {
    ru: "Создатель не разрешил эту генерацию в «Облаке»: ничего не запущено, кредиты не списаны.",
    uz: "Yaratuvchi «Bulut»dagi bu yaratishga ruxsat bermadi: hech narsa boshlanmadi, kreditlar yechilmadi.",
    en: "The creator did not allow this Cloud head generation: nothing was started and no credits were spent.",
  },
  confirmTimeout: {
    ru: "Создатель не ответил за {sec} с: генерация в «Облаке» не запущена, кредиты не списаны. Спросите снова, когда он будет у компьютера.",
    uz: "Yaratuvchi {sec} soniya ichida javob bermadi: «Bulut»da yaratish boshlanmadi, kreditlar yechilmadi. U kompyuter oldida boʻlganda yana soʻrang.",
    en: "The creator did not answer within {sec} s: the Cloud head generation was not started and no credits were spent. Ask again when the creator is at the computer.",
  },
  confirmBusy: {
    ru: "Ответа создателя уже ждут другие генерации в «Облаке»: эта не запущена. Повторите после его ответа.",
    uz: "Yaratuvchining javobini «Bulut»dagi boshqa yaratishlar allaqachon kutmoqda: bu boshlanmadi. U javob bergandan keyin takrorlang.",
    en: "Other Cloud head generations are already waiting for the creator's answer: this one was not started. Try again after the creator answers.",
  },
  priceChanged: {
    ru: "Цена {model} выросла до {credits} кр. — больше, чем согласовано ({agreed} кр.): генерация не запущена.",
    uz: "{model} narxi {credits} kr. gacha oshdi — kelishilganidan ({agreed} kr.) koʻproq: yaratish boshlanmadi.",
    en: "The price of {model} rose to {credits} cr., above what was agreed ({agreed} cr.): the generation was not started.",
  },
};

/** A Cloud text with its {placeholders} filled. */
export function cloudText(key: keyof typeof CLOUD_TEXTS, lang: string | undefined, vars: Record<string, string | number> = {}): string {
  return CLOUD_TEXTS[key][pickLang(lang)].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
