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
import { CLOUD_KINDS, type CloudKind } from "./policy.js";
import { pickLang, type Lang } from "./region.js";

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
  // Contract A1 (sprint 5a «Спира»: one node per model). `credits` above is the price at the default inputs.
  family?: string;
  variant?: string;
  /** The price per unit: priceFor(model, params) gives a job's price before launch. */
  pricing?: CloudPricing;
  /** Per-second models: the rate at the default inputs and the longest clip. */
  creditsPerSecond?: number;
  maxDurationSec?: number;
  /** Exactly what the model takes (a param outside these is refused by the gateway). */
  inputs?: CloudModelInputs;
  /** The price or the endpoint is not confirmed: listed only by the owner's local gateway. */
  unverified?: true;
  /** YYYY-MM-DD: the gateway hides the model from that day on. */
  retireAt?: string;
  /** Listed only by the owner's local gateway. */
  ownerLocalOnly?: true;
}

/** Units of a price (gateway registry PriceUnit). */
export type CloudPriceUnit = "job" | "second" | "1k_chars" | "minute" | "megapixel";

/**
 * gateway Pricing as GET /v1/models shows it: `table` (rates by the values of the `by` inputs joined
 * with "|", a missing key = not offered) replaces `creditsPerUnit`; usdPerUnit / usdTable are the
 * wholesale price per unit («оптом»), null on our own models.
 */
export interface CloudPricing {
  unit: CloudPriceUnit;
  creditsPerUnit: number;
  by?: readonly string[];
  table?: Readonly<Record<string, number>>;
  minCredits: number;
  maxUnits: number;
  usdPerUnit?: number | null;
  usdTable?: Readonly<Record<string, number>>;
}

/** gateway ModelInputs: the controls of a model's Spira node. */
export interface CloudModelInputs {
  prompt?: { max: number; required: boolean };
  negative?: { max: number };
  durationSec?: { min: number; max: number; values?: readonly number[]; default: number };
  aspect?: { values: readonly string[]; default?: string };
  resolution?: { values: readonly string[]; default: string };
  quality?: { values: readonly string[]; default: string };
  seed?: Record<string, never>;
  generateAudio?: { default: boolean };
  numImages?: { max: number };
  image?: { required: boolean };
  endImage?: { required?: boolean };
  refs?: { max: number };
  audio?: { required: boolean };
  video?: { required: boolean };
  voice?: { values?: readonly string[]; free?: boolean };
  language?: { values: readonly string[] };
  instrumental?: Record<string, never>;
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

/**
 * gateway JobParams: what POST /v1/jobs takes as `params` (validateParams, contract A3). Every param must
 * be an input of the model (CloudQuote.inputs): the gateway answers 400 invalid_params naming any other.
 * Upload ids come from POST /v1/uploads (upl_…); imageUrl is no longer taken.
 */
export interface CloudJobParams {
  prompt: string;
  negativePrompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  seed?: number;
  resolution?: string;
  quality?: string;
  generateAudio?: boolean;
  numImages?: number;
  voice?: string;
  language?: string;
  instrumental?: boolean;
  imageUpload?: string;
  endImageUpload?: string;
  refUploads?: string[];
  audioUpload?: string;
  videoUpload?: string;
  textInPrompt?: boolean;
}

/** 1 credit = $0.01 in a subscription (gateway registry creditUsd). */
export const CREDIT_USD = 0.01;

/** gateway validateParams limits (each model's inputs narrow them: CloudQuote.inputs). */
export const CLOUD_PARAM_LIMITS = {
  promptChars: 4000,
  negativePromptChars: 2000,
  /** The longest video any model makes (Seedance 2.5: 20 s). */
  maxDurationSec: 20,
  /** The longest length the gateway takes at all (music tracks; MAX_DURATION_SEC). */
  maxAudioDurationSec: 300,
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  /** numImages of one job. */
  maxImages: 8,
  /** refUploads of one job. */
  maxRefs: 16,
  /** cloud_job waits at most this long per call (the app's MCP answers within ~45 s). */
  maxWaitSec: 40,
} as const;

const MB = 1024 * 1024;

/**
 * POST /v1/uploads (contract A4): the raw file with its Content-Type and X-Content-Sha256 (hex). The bytes
 * decide the type (the header must agree); caps per kind; an upload lives 24 h and the same file again is
 * the same uploadId (its life renewed). Refusals: 400 invalid_upload { reason: type | magic | too_large |
 * empty | sha_required | sha_mismatch }, 422 content_refused (the input screen), 403 account_on_hold /
 * region_closed, 429 upload_quota (live uploads per user), 503 uploads_unavailable. Uploads are free.
 * Answer: CloudUpload.
 */
export const CLOUD_UPLOADS = {
  types: { "image/png": "image", "image/jpeg": "image", "image/webp": "image", "audio/mpeg": "audio", "audio/wav": "audio", "video/mp4": "video", "video/webm": "video" },
  maxBytes: { image: 20 * MB, audio: 50 * MB, video: 200 * MB },
  ttlMs: 24 * 60 * 60_000,
  /** The owner's local gateway sends files up to this inside the request; a larger one is input_too_large_local. */
  inlineMaxBytes: 5 * MB,
  /** ...and all of one job's files (each upload counted once) up to this; more is input_too_large_local too. */
  inlineMaxTotalBytes: 20 * MB,
  /** Live uploads one user may hold at once. */
  quota: { files: 200, bytes: 2048 * MB },
  shaHeader: "X-Content-Sha256",
  /** The kind each job param takes. */
  params: { imageUpload: "image", endImageUpload: "image", refUploads: "image", audioUpload: "audio", videoUpload: "video" },
} as const;

/** What POST /v1/uploads (and GET /v1/uploads/:id, for its owner) answers. */
export interface CloudUpload {
  uploadId: string;
  mime: string;
  bytes: number;
  expiresAt: number;
}

/**
 * The gateway's refusals of a job's uploads, all before anything is held (nothing started): a missing or
 * another user's upload (404 upload_not_found), an expired one (410 upload_expired), one too large to
 * travel from the owner's local gateway (413 input_too_large_local); each names the param in `field`. The
 * app's lists take them together (sprint 5a integration: cloud.ts NOT_STARTED, the Spira executor's
 * CLOUD_REFUSALS, the card's words). Not in CLOUD_NOT_STARTED: the cloud brain keeps such credits counted
 * (the safe side) until its allowance takes them too.
 */
export const CLOUD_UPLOAD_NOT_STARTED: readonly string[] = ["upload_not_found", "upload_expired", "input_too_large_local"];

// -----------------------------------------------------------------------------------------------
// Owner-local only: any fal endpoint (contract A5; gateway/src/owner/fal-any.ts)

/**
 * fal.any: any fal endpoint at fal's own price on the owner's own FAL_KEY, served only by the owner's local
 * gateway (fal ToS 4(b)(2): the normal gateway answers 404 on /v1/owner/* and unknown_model on the model).
 *   GET  /v1/owner/fal/models?q&category&status&cursor&limit≤50   → CloudFalModelPage (cached 10 min)
 *   GET  /v1/owner/fal/schema?endpointId=                          → CloudFalSchema (cached 1 h)
 *   POST /v1/owner/fal/estimate { endpointId, input }              → CloudFalEstimate (credits = ceil(totalUsd / creditUsd), no markup)
 *   POST /v1/jobs { model: "fal.any", params: CloudFalParams, maxCredits }   (Idempotency-Key; the job's kind
 *        comes from the endpoint's output: image | video | voice | music | sfx | 3d)
 * falInput: only the endpoint's own fields (400 invalid_params with field "falInput.<name>"), ≤ 56 KB, no control
 * or invisible characters (\p{Cc} but tab and line breaks, every \p{Cf} — bidi, zero-width, BOM, tag characters —
 * and U+2028 / U+2029: the app's FAL_UNSAFE); file and files fields take upload ids (upl_…, POST /v1/uploads, ≤ 5 MB each and ≤ 20 MB per
 * job on the owner's gateway) and nothing else takes a link or an upload id; sync_mode is refused; a job delivers
 * one file, so num_images and its kin (outputCountPattern) must be 1 — asked or by the endpoint's default (400
 * invalid_params naming the field). POST /v1/jobs with fal.any starts nothing on: 503 fal_not_configured (no
 * FAL_KEY on the owner's gateway, or fal refused it), 404 fal_not_found (fal does not list the endpoint; field
 * falEndpoint), 422 fal_unpriced (fal bills per compute second or token, or the input does not say how many units
 * — e.g. a megapixel price without an image size), 503 fal_unavailable, 409 price_changed (maxCredits), 503
 * daily_limit (the owner's pool), and the usual CLOUD_NOT_STARTED codes. The /v1/owner/fal/* reads answer 404
 * fal_not_found, 400 fal_refused, 429 fal_rate_limited, 503 fal_not_configured, 502 fal_unavailable (ownerReadErrors).
 * The estimate checks the input as a job's would but never opens an upload: a file field may hold any id of the
 * upload pattern (the app sends stand-ins, estimateStandIn-<n>, because its media go up only after the yes), and
 * input files are never units of fal's price, so the estimate is the job's price (gateway test: fal-any.test.ts).
 * On the normal gateway fal.any is 404 unknown_model and /v1/owner/* is 404.
 */
export const FAL_ANY = {
  model: "fal.any",
  endpointPattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,5}$/,
  maxInputBytes: 56 * 1024,
  /** Input fields that set how many files one run makes: at most 1 (a job delivers one file). */
  outputCountPattern: /^(?:num_(?:images|outputs|videos|samples|generations|variations|results|audios|songs|tracks|clips)|n|batch_size|number_of_images)$/,
  /** What an estimate may hold in a file field before the media go up (followed by -<n>): an id of the upload pattern no upload has. */
  estimateStandIn: "upl_gargona-estimate",
  listLimit: 50,
  listTtlMs: 10 * 60_000,
  schemaTtlMs: 60 * 60_000,
  paths: { models: "/v1/owner/fal/models", schema: "/v1/owner/fal/schema", estimate: "/v1/owner/fal/estimate" },
  /** Refusals of POST /v1/jobs with fal.any (beyond CLOUD_NOT_STARTED): nothing was started. */
  notStarted: ["fal_unpriced", "fal_unavailable", "fal_not_configured", "fal_not_found"],
  /** Refusals of the /v1/owner/fal/* reads (they never start anything). */
  ownerReadErrors: ["fal_not_found", "fal_refused", "fal_rate_limited", "fal_not_configured", "fal_unavailable"],
} as const;

/** The params of a fal.any job. */
export interface CloudFalParams {
  falEndpoint: string;
  falInput: Record<string, unknown>;
}

/** One endpoint of fal's catalogue (GET /v1/owner/fal/models). `unverified`: fal only echoed the id. */
export interface CloudFalModel {
  endpointId: string;
  displayName: string | null;
  category: string | null;
  description: string | null;
  status: string | null;
  tags: string[];
  thumbnailUrl: string | null;
  unverified?: true;
}

export interface CloudFalModelPage {
  models: CloudFalModel[];
  nextCursor: string | null;
  hasMore: boolean;
}

export type CloudFalFieldType = "string" | "number" | "integer" | "boolean" | "enum" | "file" | "files" | "object" | "array";

/**
 * One input of an endpoint (GET /v1/owner/fal/schema): every key is always present (null when the schema sets
 * none). min / max: the range of a number, the length of a string, the count of files or of an array.
 * fileKind of a file field: image | video | audio, null for any of them.
 */
export interface CloudFalField {
  name: string;
  type: CloudFalFieldType;
  required: boolean;
  default: unknown;
  enum: Array<string | number> | null;
  min: number | null;
  max: number | null;
  /** Numbers only, present only when true: the value must be strictly above min / below max. */
  exclusiveMin?: true;
  exclusiveMax?: true;
  description: string | null;
  fileKind: "image" | "video" | "audio" | null;
}

export interface CloudFalSchema {
  endpointId: string;
  inputs: CloudFalField[];
  /** null: the endpoint delivers no file the gateway takes (a fal.any job on it is refused). */
  outputKind: "image" | "video" | "audio" | "3d" | null;
}

export interface CloudFalEstimate {
  unitPriceUsd: number;
  unit: string;
  units: number;
  totalUsd: number;
  credits: number;
}

// -----------------------------------------------------------------------------------------------
// From a tool call to the gateway's job (contract for the desktop's cloud.generate, src/main/cloud*.ts)

/** The kind a generate tool makes ("cloud_generate_video" → "video"), or null. */
export function generateKind(tool: string): CloudKind | null {
  const m = /^cloud_generate_([a-z0-9]+)$/.exec(tool);
  return m && (CLOUD_KINDS as readonly string[]).includes(m[1]) ? (m[1] as CloudKind) : null;
}

/**
 * The gateway's `params` for a generate call, from the tool's inputs as stream 1 registers them
 * (prompt / text, negative, duration, aspect, seed, resolution, quality, generate_audio, count, voice,
 * language, instrumental). Media the call takes (MEDIA_UPLOAD_INPUTS) go up first (POST /v1/uploads,
 * CLOUD_UPLOADS) and travel as upload ids (MEDIA_UPLOAD_PARAMS); scene controls no model takes yet are
 * unsupportedInputs().
 */
/** Inputs of the generate tools that jobParams() turns into the gateway's params. */
export const JOB_PARAM_INPUTS: readonly string[] = ["prompt", "text", "negative", "duration", "aspect", "seed", "textInPrompt", "resolution", "quality", "generate_audio", "voice", "language", "instrumental", "count"];
/**
 * Media inputs of the generate tools and the job param each upload id goes to (contract A3/A4): the app
 * uploads the project's file after the creator's yes and sends the uploadId (first_frame is image,
 * last_frame is end_image).
 */
export const MEDIA_UPLOAD_PARAMS: Readonly<Record<string, "imageUpload" | "endImageUpload" | "refUploads" | "audioUpload" | "videoUpload">> = {
  image: "imageUpload",
  first_frame: "imageUpload",
  end_image: "endImageUpload",
  last_frame: "endImageUpload",
  refs: "refUploads",
  audio: "audioUpload",
  video: "videoUpload",
};
export const MEDIA_UPLOAD_INPUTS: readonly string[] = Object.keys(MEDIA_UPLOAD_PARAMS);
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
  if (typeof input.resolution === "string" && input.resolution) out.resolution = input.resolution;
  if (typeof input.quality === "string" && input.quality) out.quality = input.quality;
  if (typeof input.generate_audio === "boolean") out.generateAudio = input.generate_audio;
  if (typeof input.voice === "string" && input.voice) out.voice = input.voice;
  if (typeof input.language === "string" && input.language) out.language = input.language;
  if (typeof input.instrumental === "boolean") out.instrumental = input.instrumental;
  if (typeof input.count === "number") out.numImages = input.count;
  // Text in the frame makes garbled text a refundable defect: only when the call says so, never guessed.
  if (input.textInPrompt === true) out.textInPrompt = true;
  return out;
}

/**
 * Inputs of the Cloud head's tools that the gateway's job cannot take from a tool call yet: the app
 * answers them with an error, not a silent drop. With JOB_PARAM_INPUTS, MEDIA_UPLOAD_INPUTS,
 * PLACEMENT_INPUTS and "model" this covers every input of stream 1's generate tools
 * (test/cloud-head.test.ts fails on a new one nobody handles). Scene controls (keyframes, control passes
 * and masks, camera text, a chained shot, a guide video) have no model yet; width / height are the
 * model's resolution and aspect; speed has no model yet.
 */
export const UNSUPPORTED_INPUTS: readonly string[] = ["keyframes", "control", "control_video", "control_masks", "camera_text", "chain", "guide_video", "width", "height", "speed"];

/**
 * The inputs of a generate call the gateway's job cannot carry yet (scene controls, width / height,
 * speed; media go up as uploads: MEDIA_UPLOAD_INPUTS). Empty when the call can go as it is; whether the chosen model takes each
 * param is the gateway's check (400 invalid_params naming it) and CloudQuote.inputs says it before.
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

/** The price line of a model for the params a Spira node or a tool call chose (priceFor, then priceLine). */
export function priceLineFor(q: CloudPricedModel & Pick<CloudQuote, "analogueApiUsd">, params: CloudPriceParams = {}, langIn?: string): string {
  const p = priceFor(q, params);
  return priceLine({ credits: p.credits, wholesaleUsd: p.wholesaleUsd, analogueApiUsd: q.analogueApiUsd }, langIn);
}

// -----------------------------------------------------------------------------------------------
// The price of a job before launch (contract A2). The same code as gateway/src/registry/price.ts:
// gateway/test/fixtures/price-cases.json is the one table both suites run, so the copies cannot drift.

/** What priceFor reads of a model: its pricing and inputs as GET /v1/models shows them. */
export interface CloudPricedModel {
  pricing: CloudPricing;
  inputs: CloudModelInputs;
}

/** The job params a price depends on. */
export type CloudPriceParams = Partial<Omit<CloudJobParams, "refUploads">> & { refUploads?: readonly string[] };

export interface CloudPrice {
  credits: number;
  units: number;
  unit: CloudPriceUnit;
  /** The wholesale price of these units («оптом»); null on our own models. */
  wholesaleUsd: number | null;
}

/** A request the price table cannot price: `field` names the param (the gateway answers invalid_params). */
export class PriceError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(`${field}: ${message}`);
    this.field = field;
  }
}

/** Long edge in pixels of an image resolution label. */
export const IMAGE_EDGE: Readonly<Record<string, number>> = { "0.5K": 512, "1K": 1024, "1.5K": 1536, "2K": 2048, "4K": 4096 };
const ASPECT_SIDES: Readonly<Record<string, readonly [number, number]>> = { "1:1": [1, 1], "16:9": [16, 9], "9:16": [9, 16], "4:3": [4, 3], "3:4": [3, 4], "21:9": [21, 9] };

/** The pixel size of an image: the resolution's long edge (1K when none) in the aspect (1:1 when none). */
export function imageSize(resolution?: string, aspect?: string): { width: number; height: number } {
  const edge = IMAGE_EDGE[resolution ?? "1K"] ?? 1024;
  const [a, b] = ASPECT_SIDES[aspect ?? "1:1"] ?? [1, 1];
  return a >= b ? { width: edge, height: Math.round((edge * b) / a) } : { width: Math.round((edge * a) / b), height: edge };
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The value of one `by` input in a table key ("720p", "true"): the param, else the input's default. */
export function priceKeyPart(name: string, inputs: CloudModelInputs, p: CloudPriceParams): string {
  switch (name) {
    case "resolution":
      return p.resolution ?? inputs.resolution?.default ?? "";
    case "quality":
      return p.quality ?? inputs.quality?.default ?? "";
    case "aspect":
      return p.aspectRatio ?? inputs.aspect?.default ?? "";
    case "generateAudio":
      return String(p.generateAudio ?? inputs.generateAudio?.default ?? false);
    case "instrumental":
      return String(p.instrumental === true);
    case "image":
      return String(!!p.imageUpload);
    case "endImage":
      return String(!!p.endImageUpload);
    case "refs":
      return String((p.refUploads?.length ?? 0) > 0);
    case "audio":
      return String(!!p.audioUpload);
    case "video":
      return String(!!p.videoUpload);
    default:
      return "";
  }
}

/** The param that sets a unit's count (named in the error when there are too many units). */
const UNIT_FIELD: Readonly<Record<CloudPriceUnit, string>> = { job: "numImages", second: "durationSec", minute: "durationSec", "1k_chars": "prompt", megapixel: "resolution" };

/**
 * The price of a job on a model: { credits, units, unit, wholesaleUsd }, credits = max(minCredits,
 * ceil(units × rate)). Missing params take the model's defaults (priceFor(model, {}) is the catalogue
 * price); a 1k_chars model without a text is priced for 1000 characters. Throws PriceError for more
 * units than the model makes or a combination its table does not offer.
 */
export function priceFor(model: CloudPricedModel, params: CloudPriceParams = {}): CloudPrice {
  const pr = model.pricing;
  const inp = model.inputs;
  const images = inp.numImages ? (params.numImages ?? 1) : 1;
  const seconds = params.durationSec ?? inp.durationSec?.default ?? 0;
  let units: number;
  if (pr.unit === "second") units = Math.ceil(round6(seconds));
  else if (pr.unit === "minute") units = Math.ceil(round6(seconds / 60));
  else if (pr.unit === "1k_chars") units = params.prompt === undefined ? 1 : round6(params.prompt.length / 1000);
  else if (pr.unit === "megapixel") {
    const size = imageSize(params.resolution ?? inp.resolution?.default, params.aspectRatio ?? inp.aspect?.default);
    units = Math.ceil(round6((size.width * size.height) / 1048576)) * images;
  } else units = images;
  if (units > pr.maxUnits + 1e-9) throw new PriceError(UNIT_FIELD[pr.unit], `${units} units (${pr.unit}) is more than this model's ${pr.maxUnits}`);
  let rate = pr.creditsPerUnit;
  let usd = pr.usdPerUnit ?? null;
  if (pr.by && pr.by.length && pr.table) {
    const key = pr.by.map((name) => priceKeyPart(name, inp, params)).join("|");
    const found = pr.table[key];
    if (found === undefined) throw new PriceError(pr.by[0], `the combination ${pr.by.join(" + ")} = ${key} is not offered`);
    rate = found;
    usd = pr.usdTable ? (pr.usdTable[key] ?? null) : usd;
  }
  return {
    credits: Math.max(pr.minCredits, Math.ceil(round6(units * rate))),
    units,
    unit: pr.unit,
    wholesaleUsd: usd === null ? null : round6(units * usd),
  };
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
