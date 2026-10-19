// The Cloud head's client in the desktop (E6.2; note 03 «Голова «Облако» в приложении»): the editor's
// cloud.* methods that the head's panel (CloudHead.tsx) and the MCP tools (src/mcp/cloud-tools.ts) call,
// against Gargona's gateway (gateway/src/http/app.ts: GET /v1/models[/:id], GET /v1/balance, POST
// /v1/jobs, GET /v1/jobs/:id, POST /v1/jobs/:id/cancel). The service-side rules are cloud/brain's
// cloud-head.ts, taken along as src/main/cloud-vendor/ (scripts/sync-cloud-client.mjs).
//
//   cloud.models   {kind?}            the gateway's model views with the price line «оптом $X · у нас N кр.»
//   cloud.balance  {}                 credits by bucket, `total` = what can be spent now
//   cloud.generate {kind, model, …,   kinds image | video | voice | music | sfx | 3d. Checks, then the quote
//     allowSubstitute?, maxCredits?}  (GET /v1/models/:id) priced for these settings, the creator's yes, the
//                                     media inputs uploaded (POST /v1/uploads, free), then POST /v1/jobs.
//                                     Settings follow the model's inputs (gateway names, or the tools' names:
//                                     cloud-inputs.ts SETTING_NAMES; a nested `params` object is the same);
//                                     a setting the model lacks is invalid_params naming it. Media inputs
//                                     (image / first_frame, endImage / last_frame, refs[], audio, video) are a
//                                     project media id or a project file. allowSubstitute: the substitute the
//                                     gateway offers for an unavailable model (its own price), maxCredits: the
//                                     price the caller showed (a ceiling), idempotencyKey: a Spira instance's
//                                     own key (gargona-spira-<40 hex> only)
//   cloud.job      {jobId, waitSec?}  polls; a succeeded job is downloaded and imported with its passport (a
//                                     voice is origin tts; a 3D model is a .glb in the project's assets with a
//                                     passport file beside it, a model reference, and its thumbnail as media
//                                     when the job gives one: the answer lists it under files[])
//   cloud.cancel   {jobId}            the gateway's cancel (the reserve comes back)
//   cloud.quote    {model, params}    the price of these settings before anything runs (GET /v1/models/:id only,
//                                     never a POST): {model, credits, priceLine, unit, units, perSecond?, …}
//   cloud.status   {retry?}           where the gateway is: remote | starting | ready | failed | stopped | off,
//                                     with a reason key (the owner's local gateway, cloud-local.ts); retry: true
//                                     starts a failed local gateway again (never the paid one instead);
//                                     ownerLocal: true when the owner's local mode is on (GARGONA_LOCAL_GEN=1)
//
// «Любая модель fal» (fal's terms: the owner's local mode only — GARGONA_LOCAL_GEN=1 and the endpoint in use is
// the local gateway; anywhere else these answer local_only before any request; FAL_KEY stays in the gateway's
// child process):
//   cloud.fal.models   {q?, category?, cursor?}  fal's catalogue through GET /v1/owner/fal/models
//   cloud.fal.schema   {endpointId}               an endpoint's input schema (GET /v1/owner/fal/schema, contract A5
//                                                 {endpointId, inputs: FalField[], outputKind}), cleaned: input
//                                                 (JSON Schema), fileFields, addressFields, kind, outputKind
//                                                 (runs: false when it delivers no file Gargona takes)
//   cloud.fal.estimate {endpointId, input}        the price of that input (POST /v1/owner/fal/estimate, spends
//                                                 nothing; its answer {unitPriceUsd, unit, units, totalUsd,
//                                                 credits}): credits and «оптом $<totalUsd> · ваш ключ fal»
//   cloud.generate {model: "fal.any", kind, falEndpoint, falInput, maxCredits?, idempotencyKey?, gateway?, name?}:
//     the input is checked against the endpoint's schema before anything is sent (cloud-inputs.ts falInputProblem:
//     its own fields only, types, enums, required, ≤ 64 KB, no control or invisible characters, no address, no
//     upload id outside a file field); file fields take project media ids, uploaded after the yes; the price is the
//     estimate (the one question's line «оптом $X · ваш ключ fal», the job's maxCredits); POST /v1/jobs {model:
//     "fal.any", params: {falEndpoint, falInput: {…, <file field>: upl_… | [upl_…]}}, maxCredits} — exactly the
//     contract's two params. The result imports by the schema's outputKind (a 3D model as a .glb, like kind 3d).
//     A call without `model` but with falEndpoint is the same (the Спира's fal.any Узел sends it so).
//   An «unknown» answer of cloud.generate carries `gateway` {local, url} (where the job may exist): a Spira
//   instance's resend with its own key may give it back, and then goes to that gateway only (13 №400 across app
//   restarts; otherwise unknown again, nothing sent elsewhere).
//
// Secrets: every answer, error (and its stack) and question of these methods goes through cloud-local.ts
// secretMasker (FAL_KEY, the owner token, every gateway token this session used).
//
// A refusal's message starts with its code ("cloud_starting: …"); the creator never sees it as it is: the
// Cloud card turns every code into words (CloudHead.tsx). NOT_STARTED below = the vendored CLOUD_NOT_STARTED
// plus the codes of sprint 5a that the vendored list does not carry yet.
//
// Money rules (decisions 13 №239, №286–№293, №340):
//   - nothing starts without the price: cloud.generate asks the gateway for the model's quote first and
//     refuses (no_quote) when it gets none — no job, nothing reserved;
//   - a generation an outside client asks for (Claude Desktop, Claude Code over the bridge) waits for the
//     creator's yes (cloud-confirm.ts: the cloud.confirm event, cloud.confirmAnswer from the window, 120 s);
//     no, or no answer: not_confirmed, no job. The cloud brain's calls carry its own money rule instead;
//   - cloud.generate fails ONLY when no job was created, and then its message starts with a
//     CLOUD_NOT_STARTED code (the cloud brain's app client gives a task's allowance back only for those);
//     once POST /v1/jobs may have created a job it answers with the job (or status "unknown"), never an error
//     (also when the retry then finds no endpoint, a 401, another gateway, or a not-started refusal);
//   - the price that runs is never above what the caller showed (maxCredits) or the creator's yes agreed to
//     (price_changed, no job); POST /v1/jobs carries it as maxCredits for the gateway's own check;
//   - a job lives on the gateway that made it: its retry, polls, cancel and file go there only, and only a
//     local gateway's job has its loopback origin trusted (never the current endpoint's flag);
//   - media fields must be the project's own (cloud-inputs.ts, 13 №390: network, device and scheme paths are
//     refused before the filesystem); they go up only after the yes and the last price check, through POST
//     /v1/uploads (raw bytes, Idempotency-Key gargona-upload-<sha256>: the same content is one upload), and
//     every upload goes to the gateway the job then goes to. A failed upload is upload_failed (or
//     input_too_large): no job, nothing reserved. The job's Idempotency-Key is chosen before the uploads and
//     stays the same through their retries. An older gateway (a model view without `inputs`) takes no media:
//     the «not yet» text (unsupported_inputs).
// A finished file is fetched by cloud-download.ts (public https only, every redirect checked, the size
// capped while it streams; the owner's local gateway's exact origin is the one exception) and imported
// through media.import {paths, cloudJob} as the app (source "system"): only the app brings a cloudJob
// (provenance.ts cloudJobRefusal refuses it from Claude).
// The gateway's 401 (a revoked or expired licence token): one refreshToken() and one retry, then an error.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Engine } from "../engine/engine";
import { assetDir } from "../engine/studio";
import { CLOUD_KINDS } from "./cloud-vendor/policy.js";
import { pickLang } from "./cloud-vendor/region.js";
import * as cloudHead from "./cloud-vendor/cloud-head.js";
import { CLOUD_MEDIA_TYPES, CLOUD_NOT_STARTED, CLOUD_PARAM_LIMITS, CLOUD_UPLOAD_NOT_STARTED, CREDIT_USD, MAX_CLOUD_FILE_BYTES, PLACEMENT_INPUTS, ROUTING_INPUTS, cloudText, genPassport, importPlan, priceLine, safeDownloadUrl, trustedLocalUrl, unsupportedInputs, type CloudJob, type CloudJobParams } from "./cloud-vendor/cloud-head.js";
import { CLOUD_MODEL_TYPES, CloudDownloadError, GENERIC_TYPES, downloadCloudFile, shownUrl, type CloudDownloadOptions } from "./cloud-download";
import {
  FAL_ENDPOINT,
  FAL_UNSAFE,
  MAX_UPLOAD_BYTES,
  MEDIA_INPUTS,
  MODERN_SETTINGS,
  SETTING_FIELDS,
  SETTING_NAMES,
  UPLOAD_ID,
  adaptSettings,
  callSettings,
  checkCloudMedia,
  cloudMediaFields,
  falInputProblem,
  falInputShapeProblem,
  falKindOf,
  falEstimateInput,
  falJobInput,
  falSchemaFrom,
  falSchemaOut,
  falStrip,
  falUploads,
  falWithDefaults,
  inlineUploadsProblem,
  localPriceFor,
  mediaUploads,
  modelInputs,
  modelParams,
  priceParams,
  type FalSchemaSpec,
  type MediaUpload,
} from "./cloud-inputs";
import { cloudConfirmFor } from "./cloud-confirm";
// The local gateway's state and the one secret masker. Loading cloud-local.ts starts nothing: its gateway runs
// only when index.ts starts it (GARGONA_LOCAL_GEN=1); until then its state is idle.
import { localGatewayState, localGenRefusal, retryLocalGateway, secretMasker } from "./cloud-local";

/** The kinds cloud.generate makes (contract B): the vendored CLOUD_KINDS and the ones it does not list yet (3d). */
export const GENERATE_KINDS: readonly string[] = [...new Set<string>([...CLOUD_KINDS, "image", "video", "voice", "music", "sfx", "3d"])];
/** The longest sound the gateway takes at all (gateway MAX_DURATION_SEC; the vendored maxAudioDurationSec once synced). */
const MAX_AUDIO_SEC = (CLOUD_PARAM_LIMITS as { maxAudioDurationSec?: number }).maxAudioDurationSec ?? 300;
/** The inputs cloud.generate reads itself: never «unsupported», whatever the vendored UNSUPPORTED_INPUTS still lists. */
const HANDLED: ReadonlySet<string> = new Set([...SETTING_FIELDS, ...PLACEMENT_INPUTS, ...ROUTING_INPUTS, "model", "kind", "idempotencyKey", "gateway", "maxCredits", "textInPrompt", "params"]);
/** An upload is used again (same gateway, same bytes) while it has at least this long to live. */
const UPLOAD_REUSE_MS = 10 * 60_000;

/** The per-unit line of a price (the confirm question, the generate answer): «8 с × 12 кр.» (note 04 §4.4). */
const UNIT_WORDS = {
  ru: { units: { second: "{n} с", minute: "{n} мин", megapixel: "{n} Мп", job: "{n} шт." }, chars: "{n} симв.", rate: " × {rate} кр.", rate1k: " × {rate} кр. за 1000", min: " (минимум {min} кр.)" },
  uz: { units: { second: "{n} s", minute: "{n} daq.", megapixel: "{n} Mp", job: "{n} ta" }, chars: "{n} belgi", rate: " × {rate} kr.", rate1k: " × har 1000 tasiga {rate} kr.", min: " (kamida {min} kr.)" },
  en: { units: { second: "{n} s", minute: "{n} min", megapixel: "{n} MP", job: "{n} items" }, chars: "{n} chars", rate: " × {rate} cr.", rate1k: " × {rate} cr. per 1,000", min: " (minimum {min} cr.)" },
} as const;

/**
 * Refusals that mean no job exists and nothing was reserved: the vendored CLOUD_NOT_STARTED and the codes
 * of sprint 5a it does not list — cloud_starting (the owner's local gateway is still starting),
 * local_only (an owner-local method elsewhere), upload_failed and input_too_large (a media input did not
 * go up), and the gateway's refusals of a job's uploads (CLOUD_UPLOAD_NOT_STARTED: upload_not_found,
 * upload_expired, input_too_large_local). The Spira executor's CLOUD_REFUSALS is the same list
 * (test/spira-core.mjs); the cloud brain still counts the sprint 5a codes as «may have started» (the safe side).
 */
export const NOT_STARTED: ReadonlySet<string> = new Set([...CLOUD_NOT_STARTED, "cloud_starting", "local_only", "upload_failed", "input_too_large", ...CLOUD_UPLOAD_NOT_STARTED]);
/**
 * The owner gateway's fal refusals before any job exists (cloud-head.ts FAL_ANY.notStarted: fal names no price
 * before the run, fal's platform is down or not configured, fal does not list the endpoint; and fal's own
 * refusals of a platform call): cloud.ts answers them as no_quote (not started; NOT_STARTED stays the Spira
 * executor's CLOUD_REFUSALS).
 */
const FAL_NOT_STARTED: ReadonlySet<string> = new Set([...((cloudHead as { FAL_ANY?: { notStarted?: readonly string[] } }).FAL_ANY?.notStarted ?? []), "fal_unpriced", "fal_unavailable", "fal_not_configured", "fal_not_found", "fal_rate_limited", "fal_refused"]);

/** cloud.status states (contract B). */
export type CloudStatusState = "remote" | "starting" | "ready" | "failed" | "stopped" | "off";

/** The model id of «Любая модель fal» (contract B; src/engine/spira/models.ts FAL_TYPE). */
export const FAL_ANY = "fal.any";
/** What a fal.any call takes beside falInput (the endpoint's own fields go inside falInput; prompt / text fold into it). */
const FAL_CALL_FIELDS: ReadonlySet<string> = new Set(["kind", "model", "falEndpoint", "falInput", "idempotencyKey", "gateway", "maxCredits", "name", "start", "trackId", "prompt", "text"]);
/** «оптом $X · ваш ключ fal» (note 04 §4.4): the owner pays fal with his own key, so the line names it. */
const FAL_LINE = { ru: { wholesale: "оптом", key: "ваш ключ fal" }, uz: { wholesale: "ulgurji", key: "sizning fal kalitingiz" }, en: { wholesale: "wholesale", key: "your fal key" } } as const;
/** A catalogue page's cursor: printable ASCII without spaces, up to 1000 (gateway/src/owner/fal-any.ts CURSOR). */
const CURSOR = /^[!-~]{1,1000}$/;
const LOCAL_ONLY_TEXT ="«Any fal model» works only in the owner's local mode (GARGONA_LOCAL_GEN=1, through the local gateway): fal's own catalogue never runs through Gargona's gateway. Nothing was sent.";

/**
 * Whether the owner's local mode is on: GARGONA_LOCAL_GEN=1 where the local generator may run (a developer
 * checkout or the QA flavour, cloud-local.ts localGenRefusal). The fal.* methods' first check, before any network.
 */
export const ownerLocalMode = (): boolean => localGenRefusal() === null;

/** A secret of this process's environment (case-insensitive, like cloud-local.ts envGet). */
const envSecret = (name: string): string | undefined => {
  const k = Object.keys(process.env).find((x) => x.toUpperCase() === name);
  return k ? process.env[k] : undefined;
};

/** A copy of an answer with every string (and key) masked; non-plain objects are kept as they are. */
function maskDeep(v: unknown, mask: (t: string) => string, depth = 0): unknown {
  if (typeof v === "string") return mask(v);
  if (v === null || typeof v !== "object" || depth > 40) return v;
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, mask, depth + 1));
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[mask(k)] = maskDeep(x, mask, depth + 1);
  return out;
}

/**
 * The error with its message and stack masked (the same object: its class and code stay), and a gateway error's
 * raw answer (`body`) masked too: nothing reads it now, but a later reader must not find an echoed key in it.
 */
function maskError(e: unknown, mask: (t: string) => string): unknown {
  if (e instanceof Error) {
    try {
      e.message = mask(e.message);
      if (typeof e.stack === "string") e.stack = mask(e.stack);
      if (e instanceof CloudGatewayError && e.body !== null && e.body !== undefined) Object.defineProperty(e, "body", { value: maskDeep(e.body, mask), enumerable: true, configurable: true, writable: false });
    } catch {
      return new Error(mask(String(e.message)));
    }
    return e;
  }
  return new Error(mask(String(e)));
}

/** "$0,04", "$0,003" (ru, uz) or "$1.25" (en): two decimals, more below ten cents so a cheap fal call is not «$0,00». */
const usdShort = (n: number, lang: "ru" | "uz" | "en"): string => {
  const s = n >= 0.1 || n === 0 ? n.toFixed(2) : n.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".00");
  return `$${lang === "en" ? s : s.replace(".", ",")}`;
};

/** The reason key a refusal ends with (cloud-local.ts preferLocal: "… reason=timeout"), or undefined. */
const reasonIn = (msg: string): string | undefined => /\breason=([a-z_]+)\s*$/.exec(msg)?.[1];

/** The vendored priceFor once stream «gateway» ships it (contract A); until then null and localPriceFor prices. */
type VendoredPriceFor = (view: unknown, params: Record<string, unknown>) => unknown;
const vendoredPriceFor = (): VendoredPriceFor | null => {
  const f = (cloudHead as unknown as { priceFor?: unknown }).priceFor;
  return typeof f === "function" ? (f as VendoredPriceFor) : null;
};

/** Where the gateway is and the licence token for it; null: no cloud now (no gateway in this build, not signed in). */
export interface CloudEndpoint {
  url: string;
  token: string;
  /** The owner's local gateway the app started (its outputs come from its own loopback origin). */
  local: boolean;
}

/** One gateway (no token): a job lives on the gateway that made it (its ledger, its files, its Idempotency-Keys). */
export interface CloudGatewayRef {
  url: string;
  local: boolean;
}

export interface CloudOptions {
  endpoint: () => Promise<CloudEndpoint | null>;
  /**
   * The endpoint (with a fresh token) of the gateway a job was made on, or null when it is not there now.
   * Default: endpoint(), used only while it is that same gateway (otherwise the job's calls are refused
   * with gateway_changed and nothing is sent elsewhere: no poll on the wrong gateway, no token to it).
   */
  endpointFor?: (gateway: CloudGatewayRef) => Promise<CloudEndpoint | null>;
  /** Called once after a 401: get a fresh licence token (endpoint() returns it afterwards). */
  refreshToken: () => Promise<unknown>;
  /** The creator's interface language (ru, uz, en) for the texts the creator sees. */
  lang?: string | (() => string | undefined);
  /** Tests: the fetch for gateway calls, the clock, the pause between polls, download limits. */
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: number;
  download?: Pick<CloudDownloadOptions, "timeoutMs" | "idleMs" | "maxRedirects">;
  /** Tests: how long an outside client's generation waits for the creator's yes (default 120 s, cloud-confirm.ts). */
  confirmTimeoutMs?: number;
}

/** A refusal or failure of a gateway call: `code` is the gateway's (or the app's) error code. */
export class CloudGatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: any;
  /** A call without an answer: whether the request may have reached the gateway (false: the connection was refused). */
  sent?: boolean;
  /** The gateway the call went to (a POST's retry goes to the same one). */
  at?: CloudGatewayRef;
  constructor(status: number, code: string, message: string, body: any = null) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/** What the app asked for a job: kept for its passport and placement (the job view does not echo it). */
/** The job params as POST /v1/jobs carries them (contract A3: the vendored CloudJobParams and sprint 5a's settings). */
type JobParamsOut = CloudJobParams & Record<string, unknown>;

interface JobFacts {
  kind: string;
  tool: string;
  params: JobParamsOut;
  inputs: string[];
  name?: string;
  start?: number;
  trackId?: string;
  /** The gateway that made the job: its polls, cancel and file go there (and its origin is trusted only if local). */
  gateway?: CloudGatewayRef;
  /** fal.any: the endpoint it ran (the passport keeps it) and what its schema says it outputs. */
  fal?: { endpointId: string; outputKind?: string };
}

const gatewayRef = (ep: CloudGatewayRef): CloudGatewayRef => ({ url: ep.url.replace(/\/+$/, ""), local: ep.local === true });
const sameGateway = (a: CloudGatewayRef, b: CloudGatewayRef) => a.local === b.local && a.url.replace(/\/+$/, "") === b.url.replace(/\/+$/, "");
/**
 * A gateway reference a caller gives back (an «unknown» answer's `gateway`): {local, url} with an http(s) URL and
 * no credentials, or undefined; anything else is invalid_params. It only narrows where a call may go: a job's
 * endpoint is still resolved by endpointFor / endpoint() (an unknown gateway gets nothing sent).
 */
function gatewayIn(v: unknown): CloudGatewayRef | undefined {
  if (v === undefined || v === null) return undefined;
  const bad = () => new Error('invalid_params: gateway is the {local, url} an «unknown» answer of cloud.generate gave; leave it out otherwise');
  if (typeof v !== "object" || Array.isArray(v)) throw bad();
  const g = v as Record<string, unknown>;
  if (typeof g.local !== "boolean" || typeof g.url !== "string" || g.url.length > 300) throw bad();
  try {
    const u = new URL(g.url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) throw bad();
  } catch {
    throw bad();
  }
  return gatewayRef({ url: g.url, local: g.local });
}
/** "falInput.<name>: " when a gateway refusal names an input field of fal.any (its `field`), else "" (the card shows the name, never the code). */
const fieldNote = (b: any): string => {
  const m = typeof b?.field === "string" ? /^(?:falInput|input)\.([A-Za-z_][A-Za-z0-9_]{0,63})$/.exec(b.field) : null;
  return m ? `falInput.${m[1]}: ` : "";
};

const FINAL = new Set(["succeeded", "failed", "refunded", "canceled"]);
/** The Idempotency-Key a caller may bring to cloud.generate: a Spira instance's (src/engine/spira/keys.ts). */
const SPIRA_KEY = /^gargona-spira-[a-f0-9]{40}$/;
/** The handle of each engine's cloud.* methods (cloud-brain.ts asks prices through it). */
const handles = new WeakMap<Engine, CloudHandle>();
const MAX_FACTS = 500;

const str = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const jobIdOf = (v: unknown): string => {
  const id = typeof v === "string" ? v.trim() : "";
  if (!id || id.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(id)) throw new Error("invalid_params: jobId must be the id cloud_generate returned");
  return id;
};
/** A file name part the project can hold (the vendored importPlan's slug). */
const fileSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 48) || "cloud";
const samePath = (a: string, b: string) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
/** Whether a file starts like a binary glTF («glTF», version 2). */
function isGlb(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const head = Buffer.alloc(8);
    if (fs.readSync(fd, head, 0, 8, 0) < 8) return false;
    return head.toString("latin1", 0, 4) === "glTF" && head.readUInt32LE(4) === 2;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
const nameSlug = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 40);

/** The call with a nested `params` object (contract B: the model's inputs, as cloud.quote takes them) read as its own fields. */
function flatCall(q: any): Record<string, any> {
  const base: Record<string, any> = q && typeof q === "object" && !Array.isArray(q) ? { ...q } : {};
  const nested = base.params;
  delete base.params;
  if (nested === undefined || nested === null) return base;
  if (typeof nested !== "object" || Array.isArray(nested)) throw new Error("invalid_params: params is an object of the model's settings (cloud_models lists its inputs)");
  for (const [k, v] of Object.entries(nested)) {
    if (!SETTING_FIELDS.has(k)) throw new Error(`invalid_params: params.${k} is not a setting of Gargona Cloud models (they take ${Object.keys(SETTING_NAMES).join(", ")})`);
    if (base[k] !== undefined && JSON.stringify(base[k]) !== JSON.stringify(v)) throw new Error(`invalid_params: ${k} is given twice (in params and beside it) with different values: pass one`);
    base[k] = v;
  }
  return base;
}

/** POST /v1/jobs params (gateway names, contract A3) of checked settings and the uploads' ids. */
function jobParamsOf(s: Record<string, unknown>, ids: Record<string, unknown>, textInPrompt: boolean): JobParamsOut {
  const out: JobParamsOut = { prompt: typeof s.prompt === "string" ? s.prompt : "" };
  if (typeof s.negative === "string") out.negativePrompt = s.negative;
  if (typeof s.durationSec === "number") out.durationSec = s.durationSec;
  if (typeof s.aspect === "string") out.aspectRatio = s.aspect;
  if (typeof s.seed === "number") out.seed = s.seed;
  for (const k of ["resolution", "quality", "generateAudio", "numImages", "voice", "language", "instrumental"]) if (s[k] !== undefined) out[k] = s[k];
  Object.assign(out, ids);
  // Text in the frame makes garbled text a refundable defect: only when the call says so, never guessed.
  if (textInPrompt) out.textInPrompt = true;
  return out;
}

/**
 * Registers the cloud.* methods on the editor. Returns null when they exist already (or the engine has
 * no command registry); otherwise a handle for the other cloud modules (the gateway call with the 401
 * rule, the jobs it started).
 */
export function registerCloud(engine: Engine, o: CloudOptions) {
  if (typeof engine.registerCommand !== "function" || engine.listCommands().includes("cloud.generate")) return null;
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = o.requestTimeoutMs ?? 30_000;
  const lang = () => (typeof o.lang === "function" ? o.lang() : o.lang);
  const facts = new Map<string, JobFacts>();
  const imports = new Map<string, Promise<ImportOutcome>>();
  // The creator's yes for generations an outside client asks for (Claude Desktop, Claude Code).
  const confirm = cloudConfirmFor(engine, { lang, timeoutMs: o.confirmTimeoutMs, now });

  // ---------------------------------------------------------------- secrets out of every answer
  // No answer, error, question or summary of the cloud.* methods carries a secret (fal's terms, 13 №449): the
  // owner's FAL_KEY (it belongs to the local gateway's child process, yet a gateway or provider message might
  // echo it), the owner token, and every gateway token this session used. cloud-local.ts secretMasker cuts each
  // value, the parts of an "id:secret" key and anything after "Bearer" or "FAL_KEY=".
  const tokensUsed: string[] = [];
  const noteToken = (t: unknown) => {
    if (typeof t !== "string" || !t || tokensUsed.includes(t)) return;
    tokensUsed.push(t);
    if (tokensUsed.length > 8) tokensUsed.shift();
  };
  let maskCache: { key: string; mask: (t: string) => string } | null = null;
  const masker = (): ((t: string) => string) => {
    const list = [envSecret("FAL_KEY"), envSecret("GATEWAY_OWNER_TOKEN"), ...tokensUsed];
    const key = list.map((x) => x ?? "").join("\u0000");
    if (maskCache?.key !== key) maskCache = { key, mask: secretMasker(list).mask };
    return maskCache.mask;
  };
  const masked = <T>(v: T): T => maskDeep(v, masker()) as T;
  type CommandDef = Parameters<Engine["registerCommand"]>[1];
  /** engine.registerCommand with the answer, the error and its stack masked. */
  const command = (name: string, def: CommandDef) =>
    engine.registerCommand(name, {
      ...def,
      handler: async (q: any, ctx: any) => {
        try {
          return masked(await def.handler(q, ctx));
        } catch (e) {
          throw maskError(e, masker());
        }
      },
    });

  const remember = (id: string, f: JobFacts) => {
    facts.set(id, f);
    while (facts.size > MAX_FACTS) facts.delete(facts.keys().next().value as string);
  };

  /**
   * The endpoint for a call: the current one, or (`at`) the gateway a job was made on and only that one.
   * No endpoint (or a resolver that fails): `cloud_unavailable`; another gateway in use now: `gateway_changed`.
   */
  async function endpointOf(at?: CloudGatewayRef): Promise<CloudEndpoint> {
    let ep: CloudEndpoint | null;
    try {
      ep = at && o.endpointFor ? await o.endpointFor(at) : await o.endpoint();
    } catch (e: any) {
      // the owner's local gateway still starting keeps its own code (the card waits for it, cloud.status)
      const msg = String(e?.message || e);
      const code = /^cloud_starting:/.test(msg) ? "cloud_starting" : "cloud_unavailable";
      throw new CloudGatewayError(0, code, msg.replace(/^cloud_(?:unavailable|starting):\s*/, "").slice(0, 400));
    }
    if (!ep) throw new CloudGatewayError(0, "cloud_unavailable", "Gargona Cloud is not available: this build has no cloud gateway, or you are not signed in.");
    if (at && !sameGateway(ep, at))
      throw new CloudGatewayError(0, "gateway_changed", `this job was made on ${at.local ? "your local gateway" : "Gargona's gateway"}, which is not the one in use now. Ask again when it is back (nothing was sent elsewhere).`);
    return ep;
  }

  /**
   * One gateway call. 401: refreshToken() once and the same call again (a POST keeps its
   * Idempotency-Key), then `unauthorized`. No endpoint: `cloud_unavailable`. A call that never got an
   * answer throws code "network" or "timeout" with `sent` saying whether the request may have arrived.
   * `at`: only that gateway (a job's own, a POST's retry), else gateway_changed. The answer says which
   * endpoint served it.
   */
  async function api(
    method: "GET" | "POST",
    pathname: string,
    opts: { body?: unknown; raw?: { bytes: Uint8Array; type: string; headers?: Record<string, string> }; idempotencyKey?: string; timeoutMs?: number; at?: CloudGatewayRef } = {},
  ): Promise<{ status: number; body: any; ep: CloudEndpoint }> {
    for (let attempt = 0; ; attempt++) {
      const ep = await endpointOf(opts.at);
      noteToken(ep.token);
      const headers: Record<string, string> = { authorization: `Bearer ${ep.token}`, accept: "application/json" };
      if (opts.raw) Object.assign(headers, opts.raw.headers || {}, { "content-type": opts.raw.type });
      else if (opts.body !== undefined) headers["content-type"] = "application/json";
      if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
      let res: Response;
      try {
        const body = opts.raw ? (opts.raw.bytes as unknown as BodyInit) : opts.body === undefined ? undefined : JSON.stringify(opts.body);
        res = await doFetch(`${ep.url.replace(/\/+$/, "")}${pathname}`, { method, headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? timeoutMs) });
      } catch (e: any) {
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        const refused = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/.test(`${e?.cause?.code || ""} ${e?.code || ""} ${e?.message || ""}`);
        const err = new CloudGatewayError(0, timeout ? "timeout" : "network", `the gateway did not answer ${method} ${pathname.split("?")[0]} (${timeout ? "timeout" : e?.cause?.code || e?.message || e})`);
        err.sent = !refused;
        err.at = gatewayRef(ep);
        throw err;
      }
      const text = await res.text().catch(() => "");
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (res.status === 401) {
        if (attempt === 0) {
          try {
            await o.refreshToken();
          } catch {
            /* the second answer says it */
          }
          continue;
        }
        const reason = typeof body?.reason === "string" ? ` (${body.reason})` : "";
        const err = new CloudGatewayError(401, "unauthorized", `the gateway refused the licence token${reason}. Sign in again in Gargona.`, body);
        err.at = gatewayRef(ep);
        throw err;
      }
      return { status: res.status, body, ep };
    }
  }

  /** The answer of a call that must succeed, or its error. */
  const need = (r: { status: number; body: any }) => {
    if (r.status >= 200 && r.status < 300) return r.body;
    const code = typeof r.body?.error === "string" && /^[a-z_]+$/.test(r.body.error) ? r.body.error : `http_${r.status}`;
    const msg = typeof r.body?.message === "string" && r.body.message !== code ? r.body.message.slice(0, 400) : `the gateway answered ${r.status}`;
    throw new CloudGatewayError(r.status, code, msg, r.body);
  };

  const isJob = (b: any): b is CloudJob => !!b && typeof b === "object" && typeof b.id === "string" && typeof b.status === "string";

  /** A model view as the panel and Claude get it: the gateway's fields, the id, and the price line. */
  function modelOut(m: any) {
    const credits = typeof m.credits === "number" && Number.isFinite(m.credits) ? m.credits : null;
    const line = credits === null ? null : priceLine({ credits, wholesaleUsd: m.wholesaleUsd ?? null, analogueApiUsd: m.analogueApiUsd ?? null, ourUsd: m.ourUsd }, lang());
    const reason = m.available === false ? str(m.reasons?.[0]?.reason, 300) || (m.substitute?.model ? `served as ${m.substitute.model} for your region` : "not available for you now") : undefined;
    return {
      ...m,
      id: m.model,
      label: m.title || m.model,
      price: credits === null ? null : { credits, usd: m.ourUsd, ...(typeof m.wholesaleUsd === "number" ? { wholesaleUsd: m.wholesaleUsd } : {}), text: line },
      priceLine: line,
      ...(reason ? { reason } : {}),
    };
  }

  /** The job as callers get it: the gateway's view (no signed address), the id under jobId, the money facts. */
  function jobOut(job: CloudJob) {
    const refunded = job.status === "refunded" || (!!job.refundReason && job.status !== "succeeded");
    return {
      ...job,
      jobId: job.id,
      ...(job.output ? { output: { ...job.output, url: shownUrl(job.output.url) } } : {}),
      ...(refunded ? { refunded: true, refundedCredits: job.priceCredits, text: cloudText("refunded", lang()) } : {}),
      ...(job.cancelRequested ? { mayBeBilled: true } : {}),
    };
  }

  /**
   * The quote of one model (GET /v1/models/:id); anything but a priced answer refuses the generation.
   * `unavailableOk`: an unavailable model's quote too (its substitute is priced next), else no_route.
   */
  async function quoteOf(model: string | undefined, kind: string, unavailableOk = false) {
    let m: any;
    try {
      if (model) m = need(await api("GET", `/v1/models/${encodeURIComponent(model)}`));
      else {
        const all = need(await api("GET", "/v1/models"));
        const list = (Array.isArray(all?.models) ? all.models : []).filter((x: any) => x?.kind === kind && x?.available !== false);
        if (list.length !== 1) throw new Error(`invalid_params: name the model (cloud_models lists ${list.length || "no"} ${kind} models for you) so the price is known before it runs`);
        m = list[0];
      }
    } catch (e: any) {
      if (e instanceof CloudGatewayError && NOT_STARTED.has(e.code)) throw new Error(e.message);
      if (!(e instanceof CloudGatewayError)) throw e;
      throw new Error(`no_quote: the price of ${model || `a ${kind} model`} could not be fetched (${e.message}), so nothing was started. Try again.`);
    }
    if (!m || typeof m !== "object" || typeof m.model !== "string" || typeof m.credits !== "number" || !Number.isFinite(m.credits) || m.credits < 0)
      throw new Error(`no_quote: the gateway gave no price for ${model || kind}, so nothing was started.`);
    if (m.kind !== kind) throw new Error(`kind_mismatch: ${m.model} makes ${m.kind || "something else"}, not ${kind}. Pick a ${kind} model from cloud_models.`);
    if (m.available === false && !unavailableOk) {
      const sub = m.substitute && typeof m.substitute.model === "string" ? `; ${m.substitute.model} can be served instead (${m.substitute.credits} cr.: pass allowSubstitute "${m.substitute.model}")` : "";
      throw new Error(`no_route: ${m.title || m.model} is not available for you now${sub}. Pick an available model from cloud_models.`);
    }
    return m;
  }

  /** What a generation runs and what it costs — for these settings, per unit when the model is priced so. */
  interface Priced {
    /** The quote the price line comes from (the substitute's when it serves). */
    view: any;
    /** The model POST /v1/jobs names. */
    model: string;
    /** The substitute the creator accepted (POST /v1/jobs allowSubstitute), when it serves. */
    allowSubstitute?: string;
    credits: number;
    unit: string;
    units: number;
    /** Credits per unit (the table's rate for these settings), when the price was computed here. */
    rate?: number;
    minCredits?: number;
    wholesaleUsd: number | null;
    /** «оптом $X · у нас N кр.» of this price. */
    line: string;
    /** The settings checked against the named model's inputs (what POST /v1/jobs carries). */
    checked: Record<string, unknown>;
  }

  /**
   * The settings on one model view, checked and priced. A view without `inputs` is an older gateway: it
   * takes no media and none of sprint 5a's settings (unsupported_inputs, the «not yet» text for media).
   */
  function priceOn(view: any, settings: Record<string, unknown>, shown: Record<string, string> = {}): Omit<Priced, "view" | "model" | "allowSubstitute"> {
    if (!modelInputs(view)) {
      const media = MEDIA_INPUTS.filter((k) => settings[k] !== undefined).map((k) => shown[k] || k);
      if (media.length) throw new Error(`unsupported_inputs: ${cloudText("mediaInputs", lang())} (${media.join(", ")})`);
      const modern = MODERN_SETTINGS.filter((k) => settings[k] !== undefined).map((k) => shown[k] || k);
      if (modern.length) throw new Error(`unsupported_inputs: Gargona Cloud cannot take these settings yet: leave them out and the model's defaults apply. (${modern.join(", ")})`);
    }
    const inputs = modelInputs(view);
    // a prompt: whatever an older gateway's model needs; what a model's own inputs say otherwise
    if (!settings.prompt && (!inputs || inputs.get("prompt")?.required)) throw new Error(`invalid_params: ${view.model} needs ${shown.prompt ? `a ${shown.prompt}` : "a prompt"}`);
    const checked = modelParams(view, settings, shown);
    // the files a model cannot run without (the gateway's own rule, said before anything goes up)
    const NEEDS: Record<string, string> = { image: "an image", endImage: "a last frame", audio: "a sound", video: "a video" };
    for (const k of Object.keys(NEEDS)) if (inputs?.get(k)?.required && checked[k] === undefined) throw new Error(`invalid_params: ${view.model} needs ${NEEDS[k]} (${SETTING_NAMES[k].join(" / ")})`);
    const p = priceOfSettings(view, checked);
    return { credits: p.credits, unit: p.unit, units: p.units, ...(p.rate !== undefined ? { rate: p.rate } : {}), ...(p.minCredits !== undefined ? { minCredits: p.minCredits } : {}), wholesaleUsd: p.wholesaleUsd, line: quoteLine(view, p), checked };
  }

  /**
   * The price of what will run: the model's quote for these settings, or — with allowSubstitute, which must
   * be the very substitute the gateway offers for the unavailable model (note 23 §2.5) — the substitute's own
   * price for the settings it runs with (adaptSettings: the gateway's adaptParams; it must make the same kind
   * and carry the content, else no_route). The settings are always checked against the named model (POST
   * /v1/jobs validates them there). A model that is available again serves itself (the gateway prefers it),
   * only when it costs no more than the substitute the creator agreed to; otherwise price_changed.
   */
  async function priceOf(model: string | undefined, kind: string, sub: string | undefined, settings: Record<string, unknown> = {}, shown: Record<string, string> = {}): Promise<Priced> {
    if (!sub) {
      const m = await quoteOf(model, kind);
      return { view: m, model: m.model, ...priceOn(m, settings, shown) };
    }
    if (!model) throw new Error("invalid_params: allowSubstitute needs the model it stands in for (model)");
    const m = await quoteOf(model, kind, true);
    const own = priceOn(m, settings, shown);
    const subPrice = (s: any) => {
      const adapted = adaptSettings(s, own.checked);
      if (!adapted) throw new Error(`no_route: ${s.title || s.model} cannot make this with these settings (it lacks one of them or takes fewer files). Pick an available model from cloud_models.`);
      return priceOn(s, adapted);
    };
    if (m.available === false) {
      const offered = m.substitute && typeof m.substitute.model === "string" ? m.substitute.model : null;
      if (offered !== sub)
        throw new Error(`no_route: ${m.title || m.model} is not available for you now, and ${sub} is not the substitute offered for it${offered ? ` (that is ${offered})` : ""}. Pick an available model from cloud_models.`);
      const s = await quoteOf(sub, kind);
      return { view: s, model: m.model, allowSubstitute: s.model, ...subPrice(s), checked: own.checked };
    }
    const s = await quoteOf(sub, kind, true);
    const agreed = subPrice(s);
    if (own.credits > agreed.credits) throw priceChanged(m.model, own.credits, agreed.credits);
    return { view: m, model: m.model, ...own };
  }

  /** The per-unit facts of a price in the creator's language: «8 с × 12 кр.», «2 501 симв. × 30 кр. за 1000»; undefined for one job. */
  function unitLineOf(p: Pick<Priced, "unit" | "units" | "rate" | "minCredits" | "credits">): string | undefined {
    const l = pickLang(lang());
    const W = UNIT_WORDS[l];
    const n = (x: number) => {
      const t = String(Math.round(x * 1000) / 1000);
      return l === "en" ? t : t.replace(".", ",");
    };
    const what = p.unit === "1k_chars" ? W.chars.replace("{n}", n(Math.round(p.units * 1000))) : p.unit in W.units ? W.units[p.unit as keyof typeof W.units].replace("{n}", n(p.units)) : null;
    if (!what || (p.unit === "job" && p.units <= 1)) return undefined;
    const rate = typeof p.rate === "number" && Number.isFinite(p.rate) ? (p.unit === "1k_chars" ? W.rate1k : W.rate).replace("{rate}", n(p.rate)) : "";
    const floor = typeof p.minCredits === "number" && typeof p.rate === "number" && p.credits === p.minCredits && Math.ceil(p.units * p.rate - 1e-9) < p.minCredits ? W.min.replace("{min}", n(p.minCredits)) : "";
    return `${what}${rate}${floor}`;
  }

  /** The optional ceiling a caller sends (the price it showed): a number of credits ≥ 0, or nothing. */
  const ceilingOf = (v: unknown): number | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error("invalid_params: maxCredits is the most the generation may cost, in credits (a number ≥ 0)");
    return v;
  };
  const priceChanged = (model: string, credits: number, agreed: number) => new Error(`price_changed: ${cloudText("priceChanged", lang(), { model, credits, agreed })}`);

  /**
   * The price of checked settings (modelParams) on a model view: the vendored priceFor when it is there
   * (contract A: (model, PriceParams) → {credits, units, unit, wholesaleUsd}; its PriceError names the
   * field → invalid_params), else localPriceFor — the same arithmetic.
   */
  function priceOfSettings(view: any, settings: Record<string, unknown>): { credits: number; units: number; unit: string; wholesaleUsd: number | null; rate?: number; minCredits?: number } {
    const pp = priceParams(settings);
    const vendored = vendoredPriceFor();
    if (vendored && view?.pricing && view?.inputs) {
      let v: any;
      try {
        v = vendored(view, pp);
      } catch (e: any) {
        // the gateway's PriceError ("field: …", with .field): the settings are what is wrong
        if (typeof e?.field === "string") throw new Error(`invalid_params: ${String(e.message).slice(0, 300)}`);
        throw new Error(`no_quote: the price of ${view.model} could not be computed (${String(e?.message || e).slice(0, 200)})`);
      }
      if (v && typeof v === "object" && typeof v.credits === "number" && Number.isFinite(v.credits) && v.credits >= 0) {
        // the rate is for the unit line only (the same arithmetic): the price is the vendored one
        let local: { rate?: number; minCredits?: number } | null = null;
        try {
          local = localPriceFor(view, pp);
        } catch {
          local = null;
        }
        const rate = typeof v.rate === "number" ? v.rate : local?.rate;
        return {
          credits: v.credits,
          units: typeof v.units === "number" ? v.units : 1,
          unit: typeof v.unit === "string" ? v.unit : "job",
          wholesaleUsd: typeof v.wholesaleUsd === "number" ? v.wholesaleUsd : null,
          ...(typeof rate === "number" ? { rate } : {}),
          ...(typeof view.pricing.minCredits === "number" ? { minCredits: view.pricing.minCredits } : {}),
        };
      }
    }
    return localPriceFor(view, pp);
  }

  /** «оптом $X · у нас N кр. (≈ $Y)» of a computed price: the wholesale of these units, or the own model's API analogue at its listed price. */
  function quoteLine(view: any, p: { credits: number; wholesaleUsd: number | null }): string {
    const rate = typeof view?.ourUsd === "number" && typeof view?.credits === "number" && view.credits > 0 ? view.ourUsd / view.credits : CREDIT_USD;
    const listed = typeof view?.credits === "number" && p.credits === view.credits;
    const wholesaleUsd = p.wholesaleUsd ?? (listed && typeof view?.wholesaleUsd === "number" ? view.wholesaleUsd : null);
    const analogueApiUsd = wholesaleUsd === null && listed ? (view?.analogueApiUsd ?? null) : null;
    return priceLine({ credits: p.credits, wholesaleUsd, analogueApiUsd, ourUsd: Math.round(p.credits * rate * 100) / 100 }, lang());
  }

  // ------------------------------------------------------------------ import of a finished job

  /** A 3D result as cloud.job lists it (the media bin cannot hold a model: files[]). */
  interface CloudFileOut {
    path: string;
    name: string;
    kind: "model";
    format: "glb";
    mime: string;
    bytes?: number;
    refId?: string;
    assetId?: string;
    /** The passport beside the file (<file>.passport.json). */
    passportFile: string;
  }
  type ImportOutcome = { media: any; warnings?: string[] } | { files: CloudFileOut[]; passport: any; thumbnail?: any; warnings?: string[] } | { problem: string; text: string };

  const mimeOf = (m: unknown) => String(m || "").toLowerCase().split(";")[0].trim();
  /** What a job says it delivered (fal.any: its outputKind; the schema's when the view says nothing), lower-case, or "". */
  const outputKindOf = (job: CloudJob): string => {
    const j = job as CloudJob & { outputKind?: unknown; output?: { kind?: unknown } | null };
    const v = j.outputKind ?? j.output?.kind ?? facts.get(job.id)?.fal?.outputKind;
    return typeof v === "string" ? v.trim().toLowerCase().slice(0, 32) : "";
  };
  /**
   * A 3D job: a model type delivered; else the job's own outputKind (fal.any imports by it); else the kind the
   * app asked for (or, facts lost after a restart, nothing more to go by).
   */
  const is3d = (job: CloudJob) => {
    if (CLOUD_MODEL_TYPES[mimeOf(job.output?.mime)]) return true;
    const said = outputKindOf(job);
    if (said) return falKindOf(said) === "3d";
    return facts.get(job.id)?.kind === "3d";
  };

  /** `ep`: the endpoint the job's view came from (its own gateway): only a local one's origin is trusted. */
  async function importJob(job: CloudJob, ep: CloudEndpoint): Promise<ImportOutcome> {
    const three = is3d(job);
    if (!three) {
      const have = engine.project.media.find((m) => m.gen?.head === "cloud" && m.gen?.job === job.id);
      if (have) return { media: have };
    }
    const running = imports.get(job.id);
    if (running) return running;
    const p = (three ? doImport3d(job, ep) : doImport(job, ep)).finally(() => imports.delete(job.id));
    imports.set(job.id, p);
    return p;
  }

  /** The download's own failure as cloud.job tells it. */
  const downloadProblem = (e: any): ImportOutcome => {
    const code = e instanceof CloudDownloadError ? e.code : "network";
    return { problem: code, text: code === "unsafe_url" ? `${cloudText("unsafe", lang())} (${e.message})` : `the job's file could not be downloaded (${e.message}). Ask cloud_job again to retry.` };
  };

  /**
   * A 3D job's result (kind 3d): the .glb goes into the project's asset folder (cloud/), its generation
   * passport beside it (<file>.passport.json: the media bin holds no models, so no medium carries it), and a
   * project reference of kind model registers it as an asset; a thumbnail the job gives (output.thumbnail
   * {url, mime} or output.thumbnailUrl) becomes an image medium whose passport names the model. Downloaded
   * once: a file already referenced is answered as it is.
   */
  async function doImport3d(job: CloudJob, ep: CloudEndpoint): Promise<ImportOutcome> {
    const out = job.output as (CloudJob["output"] & { thumbnailUrl?: unknown; thumbnail?: { url?: unknown; mime?: unknown } }) | null;
    if (job.status !== "succeeded") return { problem: "not_finished", text: "the job has not finished" };
    if (!out) return { problem: "no_output", text: "the job's file cannot be imported (no_output)" };
    const trustedOrigin = ep.local ? new URL(ep.url).origin : null;
    const trustedHeaders = trustedOrigin ? { trustedHeaders: { authorization: `Bearer ${ep.token}` } } : {};
    const url = safeDownloadUrl(out.url) ?? trustedLocalUrl(out.url, trustedOrigin);
    if (!url) return { problem: "unsafe_url", text: cloudText("unsafe", lang()) };
    const mime = mimeOf(out.mime);
    if (!CLOUD_MODEL_TYPES[mime] && !GENERIC_TYPES.has(mime)) return { problem: "unsupported_type", text: `the job's file cannot be imported (unsupported_type: ${mime.slice(0, 60) || "no type"})` };
    if (typeof out.bytes === "number" && out.bytes > MAX_CLOUD_FILE_BYTES) return { problem: "too_large", text: "the job's file cannot be imported (too_large)" };
    const f = facts.get(job.id);
    const served = job.passport?.model || job.servedModel || job.model;
    const fileName = `${fileSlug(served)}-${fileSlug(job.id).slice(0, 12)}.glb`;
    const file = path.join(assetDir(engine, "cloud"), f?.name ? `${nameSlug(f.name) || "cloud"}-${fileName}` : fileName);
    const passportFile = `${file}.passport.json`;
    const fileOut = (ref: any, bytes?: number): CloudFileOut => ({
      path: file,
      name: path.basename(file),
      kind: "model",
      format: "glb",
      mime: "model/gltf-binary",
      ...(typeof bytes === "number" ? { bytes } : {}),
      ...(ref?.id ? { refId: ref.id } : {}),
      ...(ref?.assetId ? { assetId: ref.assetId } : {}),
      passportFile,
    });
    const thumbOf = () => engine.project.media.find((m) => m.gen?.details?.model3d === path.basename(file) && m.gen?.details?.cloudJob === job.id);
    const known = (engine.project.references || []).find((r) => !!r.path && samePath(r.path, file));
    if (known && fs.existsSync(file)) {
      let passport: any = null;
      try {
        passport = JSON.parse(fs.readFileSync(passportFile, "utf8"));
      } catch {
        passport = null;
      }
      const thumb = thumbOf();
      return { files: [fileOut(known, fs.statSync(file).size)], passport, ...(thumb ? { thumbnail: thumb } : {}) };
    }
    let got;
    try {
      got = await downloadCloudFile(url.href, file, { maxBytes: MAX_CLOUD_FILE_BYTES, trustedOrigin, ...trustedHeaders, expectedMime: "model/gltf-binary", ...(o.download || {}) });
    } catch (e: any) {
      return downloadProblem(e);
    }
    const drop = () => {
      for (const x of [file, passportFile])
        try {
          fs.rmSync(x, { force: true });
        } catch {
          /* kept */
        }
    };
    // a binary glTF starts with «glTF»: anything else is not what the job said it delivered
    if (!isGlb(file)) {
      drop();
      return { problem: "unsupported_type", text: "the job's file is not a binary glTF model (.glb)" };
    }
    const request = { tool: f?.tool || "cloud_generate_3d", params: f?.params || { prompt: "" }, inputs: f?.inputs || [] };
    const made = genPassport({ ...job, output: { ...out, url: shownUrl(got.url) } }, { by: "system", request, now: now(), fileName: path.basename(file), url: new URL(got.url), kind: "3d" });
    const passport = { ...made, ...(f?.fal ? { params: { ...(made.params || {}), falEndpoint: f.fal.endpointId } } : {}), format: "glb" };
    try {
      const tmpFile = `${passportFile}.part`;
      fs.writeFileSync(tmpFile, JSON.stringify(passport, null, 2));
      fs.renameSync(tmpFile, passportFile);
    } catch (e: any) {
      drop();
      return { problem: "import_failed", text: `the job's model could not be saved with its passport (${String(e?.message || e).slice(0, 200)})` };
    }
    const warnings: string[] = [];
    let ref: any = null;
    try {
      const r = await engine.dispatch("refs.add", { items: [{ path: file, kind: "model", role: "3d", note: `Gargona Cloud · ${served} · ${job.id}` }] }, { source: "system", client: "cloud" });
      ref = Array.isArray(r) ? r[0] : null;
    } catch (e: any) {
      warnings.push(`saved, but not added to the project's references: ${String(e?.message || e).slice(0, 200)}`);
    }
    // the thumbnail (when the job gives one): a picture of the model in the media bin, never its price again
    const thumbAddr = typeof out.thumbnailUrl === "string" ? out.thumbnailUrl : typeof out.thumbnail?.url === "string" ? out.thumbnail.url : null;
    let thumbnail: any;
    if (thumbAddr) {
      const tu = safeDownloadUrl(thumbAddr) ?? trustedLocalUrl(thumbAddr, trustedOrigin);
      const tmime = mimeOf(out.thumbnail?.mime) || "image/png";
      const ttype = CLOUD_MEDIA_TYPES[tmime];
      if (!tu || ttype?.media !== "image") warnings.push("the model is saved; its picture is not at an address or of a type Gargona downloads");
      else {
        const tfile = file.replace(/\.glb$/i, `.${ttype.ext}`);
        try {
          const tg = await downloadCloudFile(tu.href, tfile, { maxBytes: 25 * 1024 * 1024, trustedOrigin, ...trustedHeaders, expectedMime: tmime, ...(o.download || {}) });
          const rp = request.params;
          const gen = { tool: request.tool, origin: "generated", head: "cloud", model: served, ...(rp.prompt ? { prompt: rp.prompt } : {}), details: { model3d: path.basename(file), cloudJob: job.id, thumbnail: true } };
          const r = await engine.dispatch("media.import", { paths: [tg.file], gen, report: true }, { source: "system", client: "cloud" });
          thumbnail = r?.added?.[0];
          if (!thumbnail) warnings.push("the model is saved; its picture did not import");
        } catch (e: any) {
          warnings.push(`the model is saved; its picture did not import (${String(e?.message || e).slice(0, 200)})`);
        }
      }
    }
    return { files: [fileOut(ref, got.bytes)], passport, ...(thumbnail ? { thumbnail } : {}), ...(warnings.length ? { warnings } : {}) };
  }

  async function doImport(job: CloudJob, ep: CloudEndpoint): Promise<ImportOutcome> {
    const trustedOrigin = ep.local ? new URL(ep.url).origin : null;
    const f = facts.get(job.id);
    // the job's own outputKind when it says one plainly (fal.any), else the kind the app asked for
    const kind = falKindOf(outputKindOf(job)) || f?.kind || "";
    const request = { tool: f?.tool || "cloud.generate", params: f?.params || { prompt: "" }, inputs: f?.inputs || [] };
    const plan = importPlan(job, { by: "system", request, now: now(), ...(kind ? { kind } : {}), trustedOrigin });
    if ("problem" in plan) return { problem: plan.problem, text: plan.problem === "unsafe_url" ? cloudText("unsafe", lang()) : `the job's file cannot be imported (${plan.problem})` };
    const dir = assetDir(engine, plan.folder);
    const file = path.join(dir, f?.name ? `${nameSlug(f.name) || "cloud"}-${plan.fileName}` : plan.fileName);
    let got;
    try {
      got = await downloadCloudFile(plan.url, file, {
        maxBytes: plan.maxBytes,
        trustedOrigin,
        ...(trustedOrigin ? { trustedHeaders: { authorization: `Bearer ${ep.token}` } } : {}),
        expectedMime: job.output?.mime,
        ...(o.download || {}),
      });
    } catch (e: any) {
      return downloadProblem(e);
    }
    // The passport keeps where the file came from without the signed query (a credential).
    const cloudJob = { ...job, output: job.output ? { ...job.output, url: shownUrl(got.url) } : job.output };
    const rp = request.params;
    const gen: Record<string, unknown> = {
      tool: request.tool,
      origin: kind === "voice" ? "tts" : "generated",
      ...(rp.prompt ? { prompt: rp.prompt } : {}),
      ...(rp.negativePrompt ? { negativePrompt: rp.negativePrompt } : {}),
      ...(rp.seed !== undefined ? { seed: rp.seed } : {}),
      params: {
        ...(rp.durationSec !== undefined ? { durationSec: rp.durationSec } : {}),
        ...(rp.aspectRatio ? { aspectRatio: rp.aspectRatio } : {}),
        ...(rp.textInPrompt ? { textInPrompt: true } : {}),
        // sprint 5a's settings, as the job ran them (the upload ids stay out: the inputs name the media)
        ...Object.fromEntries((["resolution", "quality", "generateAudio", "numImages", "voice", "language", "instrumental"] as const).filter((k) => rp[k] !== undefined).map((k) => [k, rp[k]])),
        // fal.any: the endpoint it ran (its input stays out: the passport keeps the prompt and seed above)
        ...(f?.fal ? { falEndpoint: f.fal.endpointId } : {}),
      },
      ...(request.inputs.length ? { inputs: request.inputs } : {}),
    };
    let media: any;
    try {
      const r = await engine.dispatch("media.import", { paths: [got.file], cloudJob, gen, report: true }, { source: "system", client: "cloud" });
      media = r?.added?.[0];
      if (!media) throw new Error((r?.skipped || []).join("; ") || "nothing was imported");
    } catch (e: any) {
      try {
        if (!engine.project.media.some((m) => m.path === got.file)) fs.rmSync(got.file, { force: true });
      } catch {
        /* kept */
      }
      return { problem: "import_failed", text: `the job's file did not import (${String(e?.message || e).slice(0, 300)})` };
    }
    const warnings: string[] = [];
    if (f && typeof f.start === "number" && Number.isFinite(f.start)) {
      try {
        await engine.dispatch("timeline.addClip", { mediaId: media.id, start: Math.max(0, f.start), ...(f.trackId ? { trackId: f.trackId } : {}) }, { source: "system", client: "cloud" });
      } catch (e: any) {
        warnings.push(`imported, but not placed on the timeline: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    return { media, ...(warnings.length ? { warnings } : {}) };
  }

  /** What cloud.job answers for a job the gateway (`ep`, the job's own) reported. */
  async function settle(job: CloudJob, ep: CloudEndpoint) {
    const out = jobOut(job);
    if (job.status !== "succeeded") return out;
    const check = (job as any).check;
    if (check && check.intoProject === false) {
      if (check.status === "pending" || check.status === "running")
        return { ...out, status: "running", gatewayStatus: "succeeded", checking: true, note: "The file is being checked; it goes into the project when the check accepts it." };
      if (typeof check.regeneratedAs === "string" && facts.has(job.id) && !facts.has(check.regeneratedAs)) remember(check.regeneratedAs, facts.get(job.id)!);
      return {
        ...out,
        status: "failed",
        gatewayStatus: "succeeded",
        keptOut: true,
        note: `The check keeps this file out of the project${check.reason ? ` (${String(check.reason).slice(0, 200)})` : ""}.${check.regeneratedAs ? ` It is being made again as job ${check.regeneratedAs}.` : ""}`,
        ...(check.regeneratedAs ? { regeneratedAs: check.regeneratedAs } : {}),
      };
    }
    const r = await importJob(job, ep);
    if ("problem" in r) return { ...out, imported: false, importProblem: r.problem, error: r.text };
    if ("files" in r) return { ...out, imported: true, files: r.files, passport: r.passport, ...(r.thumbnail ? { thumbnailMediaId: r.thumbnail.id } : {}), ...(r.warnings ? { warnings: r.warnings } : {}) };
    const m = r.media;
    return { ...out, imported: true, mediaId: m.id, media: { id: m.id, name: m.name }, passport: m.gen, ...(r.warnings ? { warnings: r.warnings } : {}) };
  }

  const pendingCheck = (j: CloudJob) => j.status === "succeeded" && (j as any).check?.intoProject === false && ((j as any).check?.status === "pending" || (j as any).check?.status === "running");

  /** A job the app started is asked on its own gateway; another job id on the current one. */
  const atOf = (id: string): { at?: CloudGatewayRef } => {
    const at = facts.get(id)?.gateway;
    return at ? { at } : {};
  };

  async function getJob(id: string): Promise<{ job: CloudJob; ep: CloudEndpoint }> {
    const r = await api("GET", `/v1/jobs/${encodeURIComponent(id)}`, atOf(id));
    const b = need(r);
    if (!isJob(b)) throw new Error(`bad_answer: the gateway's answer for job ${id} is not a job`);
    return { job: b, ep: r.ep };
  }

  // ------------------------------------------------------------------ the methods

  command("cloud.models", {
    mutates: false,
    handler: async (q) => {
      const kind = str(q?.kind, 16);
      if (kind && !/^[a-z0-9]+$/.test(kind)) throw new Error("invalid_params: kind is image, video, voice, music, sfx or 3d");
      const all = need(await api("GET", "/v1/models"));
      const models = (Array.isArray(all?.models) ? all.models : []).filter((m: any) => m && typeof m.model === "string" && (!kind || m.kind === kind)).map(modelOut);
      return { closed: all?.closed === true, creditUsd: all?.creditUsd ?? null, ...(kind ? { kind } : {}), models, ...(models.length ? {} : { note: cloudText("noModels", lang()) }) };
    },
    summary: (q, r) => `Cloud models${q?.kind ? ` (${q.kind})` : ""}: ${r?.models?.length ?? 0}`,
  });

  command("cloud.balance", {
    mutates: false,
    handler: async () => {
      const b = need(await api("GET", "/v1/balance"));
      return { ...b, total: typeof b?.available === "number" ? b.available : null };
    },
    summary: (_q, r) => `Cloud balance: ${r?.total ?? "?"} cr.`,
  });

  /**
   * The price of one model with these settings (contract B): the model's view from the gateway (GET only:
   * a quote never creates or reserves anything), its settings checked against its inputs, then the price —
   * the vendored priceFor once stream «gateway» ships it, else localPriceFor (pricing × units).
   */
  command("cloud.quote", {
    mutates: false,
    handler: async (q) => {
      const model = str(q?.model, 120);
      if (!model) throw new Error("invalid_params: model is a model id from cloud_models");
      const given = q?.params ?? {};
      if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("invalid_params: params is an object of the model's settings (cloud_models lists its inputs)");
      let view: any;
      try {
        view = need(await api("GET", `/v1/models/${encodeURIComponent(model)}`));
      } catch (e: any) {
        if (e instanceof CloudGatewayError && NOT_STARTED.has(e.code)) throw new Error(e.message);
        if (!(e instanceof CloudGatewayError)) throw e;
        throw new Error(`no_quote: the price of ${model} could not be fetched (${e.message}). Try again.`);
      }
      if (!view || typeof view !== "object" || typeof view.model !== "string") throw new Error(`no_quote: the gateway gave no price for ${model}`);
      const settings = modelParams(view, given as Record<string, unknown>);
      const price = priceOfSettings(view, settings);
      const line = quoteLine(view, price);
      // per second: the view's own figure, else a per-second model's flat rate (a table's rate depends on the settings)
      const perSecond = typeof view.creditsPerSecond === "number" ? view.creditsPerSecond : price.unit === "second" && typeof view.pricing?.creditsPerUnit === "number" && !view.pricing?.table ? view.pricing.creditsPerUnit : undefined;
      return {
        model: view.model,
        ...(typeof view.kind === "string" ? { kind: view.kind } : {}),
        credits: price.credits,
        priceLine: line,
        unit: price.unit,
        units: price.units,
        ...(perSecond !== undefined ? { perSecond } : {}),
        ...(typeof view.maxDurationSec === "number" ? { maxDurationSec: view.maxDurationSec } : {}),
        ...(price.wholesaleUsd !== null ? { wholesaleUsd: price.wholesaleUsd } : {}),
        ...((): { unitLine?: string } => {
          const u = unitLineOf(price);
          return u ? { unitLine: u } : {};
        })(),
        ...(view.available === false ? { available: false, ...(view.substitute ? { substitute: view.substitute } : {}) } : {}),
      };
    },
    summary: (q, r) => `Cloud quote ${q?.model || "?"}: ${r?.credits ?? "?"} cr.`,
  });

  /**
   * Where the gateway is (contract B): the owner's local gateway's own state when the app runs one
   * (cloud-local.ts localGatewayState: starting, ready, failed with a reason key, stopped), else what the
   * endpoint resolver gives — remote (Gargona's gateway), ready (a local endpoint), off (none: no licence).
   * retry: true starts a failed local gateway again (cloud-local.ts retryLocalGateway; never the paid one).
   */
  command("cloud.status", {
    mutates: false,
    handler: async (q) => {
      const owner = ownerLocalMode() ? { ownerLocal: true } : {};
      let ls = localGatewayState();
      if (q?.retry === true && ls.state === "failed" && retryLocalGateway()) ls = localGatewayState();
      if (ls.state !== "idle") {
        return { state: ls.state as CloudStatusState, ...(ls.reason ? { reason: ls.reason } : {}), ...(ls.detail ? { detail: ls.detail } : {}), since: ls.since, local: true, ...owner };
      }
      let ep: CloudEndpoint | null;
      try {
        ep = await o.endpoint();
      } catch (e: any) {
        const msg = String(e?.message || e);
        if (/^cloud_starting:/.test(msg)) return { state: "starting" as CloudStatusState, ...owner };
        const reason = reasonIn(msg);
        // local: false — Gargona's gateway could not be reached (the licence token, the network): the card says
        // «the cloud is not available» with «Ещё раз», never the local generator's words
        const local = !!reason || /GARGONA_LOCAL_GEN|local (gateway|generator)/i.test(msg);
        return { state: "failed" as CloudStatusState, ...(reason ? { reason } : {}), detail: msg.replace(/^[a-z_]+:\s*/, "").slice(0, 300), local, ...owner };
      }
      if (!ep) return { state: "off" as CloudStatusState, ...owner };
      return { state: (ep.local ? "ready" : "remote") as CloudStatusState, ...(ep.local ? { local: true } : {}), ...owner };
    },
    summary: (_q, r) => `Cloud status: ${r?.state || "?"}${r?.reason ? ` (${r.reason})` : ""}`,
  });

  /** Uploads made this session, by gateway and content: a resend sends the same ids (the job's replay compares its params). */
  const uploaded = new Map<string, { uploadId: string; expiresAt: number }>();
  /** The gateway each Idempotency-Key may have reached: a later call with the same key goes there only. */
  const sentWith = new Map<string, CloudGatewayRef>();

  /**
   * One media input up to the gateway: POST /v1/uploads with the raw bytes and Idempotency-Key
   * gargona-upload-<sha256> (the same content is one upload), once more on a lost answer or a 5xx. `at`:
   * the gateway this call's uploads go to (the first one's), and then its job. Every failure is a
   * not-started refusal — upload_failed, input_too_large, or the endpoint's own code — so no job exists.
   */
  async function upload(u: MediaUpload, at: CloudGatewayRef | undefined): Promise<{ uploadId: string; at: CloudGatewayRef }> {
    const name = path.basename(u.path).slice(0, 120);
    let bytes: Buffer;
    try {
      bytes = await fs.promises.readFile(u.path);
    } catch (e: any) {
      throw new Error(`upload_failed: ${u.field}: ${name} could not be read (${String(e?.code || e?.message || e).slice(0, 80)}); nothing was started.`);
    }
    if (bytes.length > MAX_UPLOAD_BYTES[u.media]) throw new Error(`input_too_large: ${u.field}: ${name} is ${Math.ceil(bytes.length / 1048576)} MB, more than Gargona Cloud takes (${MAX_UPLOAD_BYTES[u.media] / 1048576} MB)`);
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    const cacheKey = (g: CloudGatewayRef) => `${g.local ? "local" : "remote"}|${g.url.replace(/\/+$/, "")}|${sha}`;
    if (at) {
      const c = uploaded.get(cacheKey(at));
      if (c && c.expiresAt - now() > UPLOAD_REUSE_MS) return { uploadId: c.uploadId, at };
    }
    let last = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      let r: { status: number; body: any; ep: CloudEndpoint };
      try {
        r = await api("POST", "/v1/uploads", { raw: { bytes, type: u.mime, headers: { "x-gargona-input": u.setting, "x-content-sha256": sha } }, idempotencyKey: `gargona-upload-${sha}`, timeoutMs: Math.max(timeoutMs, 600_000), ...(at ? { at } : {}) });
      } catch (e: any) {
        if (!(e instanceof CloudGatewayError)) throw new Error(`upload_failed: ${u.field}: ${String(e?.message || e).slice(0, 200)}; nothing was started.`);
        if (e.code === "gateway_changed") throw new Error(`cloud_unavailable: ${e.message.replace(/^gateway_changed:\s*/, "")}`);
        // no endpoint, still starting, the licence refused: the endpoint's own not-started code
        if (NOT_STARTED.has(e.code)) throw new Error(e.message);
        if (e.at) at ??= e.at;
        last = e.message;
        if (attempt === 0) {
          await sleep(500);
          continue;
        }
        break;
      }
      const ref = gatewayRef(r.ep);
      at ??= ref;
      const b = r.body;
      if (r.status >= 200 && r.status < 300 && b && typeof b.uploadId === "string" && UPLOAD_ID.test(b.uploadId)) {
        // expiresAt: ms since the epoch (seconds are read as such); none: the id is not used again
        const exp = typeof b.expiresAt === "number" && Number.isFinite(b.expiresAt) ? (b.expiresAt < 1e12 ? b.expiresAt * 1000 : b.expiresAt) : 0;
        uploaded.set(cacheKey(ref), { uploadId: b.uploadId, expiresAt: exp });
        while (uploaded.size > 200) uploaded.delete(uploaded.keys().next().value as string);
        return { uploadId: b.uploadId, at: ref };
      }
      const code = typeof b?.error === "string" && /^[a-z_]+$/.test(b.error) ? b.error : "";
      const said = typeof b?.message === "string" && b.message !== code ? `: ${b.message.slice(0, 200)}` : "";
      if (r.status === 413 || /too_large/.test(code)) throw new Error(`input_too_large: ${u.field}: ${name} is too large for Gargona Cloud${said}; nothing was started.`);
      last = `${code || `HTTP ${r.status}`}${said}`;
      if (r.status >= 500 && attempt === 0) {
        await sleep(500);
        continue;
      }
      break;
    }
    throw new Error(`upload_failed: ${u.field}: ${name} did not go up (${last}); nothing was started.`);
  }

  /** Where a result lands (the call's name, timeline start and track): kept in the job's facts. */
  const placementOf = (q: any): Pick<JobFacts, "name" | "start" | "trackId"> => ({
    ...(str(q?.name, 120) ? { name: str(q.name, 120) } : {}),
    ...(typeof q?.start === "number" && Number.isFinite(q.start) ? { start: q.start } : {}),
    ...(str(q?.trackId, 64) ? { trackId: str(q.trackId, 64) } : {}),
  });

  /** One priced, agreed generation on its way to the gateway (cloud.generate's models and fal.any). */
  interface Submission {
    kind: string;
    /** The Spira instance's own Idempotency-Key (already checked: gargona-spira-<40 hex>), or none. */
    callerKey?: string;
    ups: MediaUpload[];
    /** Where an upload's id goes in the job's params. */
    place: (ids: Record<string, unknown>, u: MediaUpload, uploadId: string) => void;
    /** POST /v1/jobs's body with these upload ids (maxCredits: the agreed price). */
    body: (ids: Record<string, unknown>) => { model: string; params: JobParamsOut; allowSubstitute?: string; maxCredits: number };
    /** What every answer says of the price (credits, priceLine, unit…). */
    priceFacts: Record<string, unknown> & { credits: number };
    /** The model the answers name (what runs). */
    runs: string;
    /** The job's facts once it exists (passport, placement, its gateway): `params` is the body's. */
    facts: (params: JobParamsOut, inputs: string[], gateway: CloudGatewayRef) => JobFacts;
    /** Added to the answer of a made job. */
    extra?: Record<string, unknown>;
    /** The only gateway it may go to (fal.any: the owner's local one); an earlier send of the same key that reached another makes it «unknown», sent nowhere. */
    pinned?: CloudGatewayRef;
    /** Where an earlier send of the caller's key may have gone, as an «unknown» answer said (a Spira resend after an app restart). */
    priorGateway?: CloudGatewayRef;
  }

  /**
   * Steps 4–6 of a generation, after its price and the yes:
   * 4. the job's Idempotency-Key, chosen once: the uploads' retries and the job's retry keep it. A Spira
   *    instance brings its own (spira/keys.ts), so its resend after a crash finds the same job; a key an earlier
   *    call may already have delivered goes to that gateway and nowhere else, and whatever fails then is
   *    «unknown» — the earlier job may exist (13 №400).
   * 5. the media go up (free), all to one gateway, and the job goes to that gateway too: a failure here is
   *    upload_failed / input_too_large, before any POST /v1/jobs (no job, nothing reserved).
   * 6. the job: the same Idempotency-Key on every try, so a retry never makes a second one; maxCredits is the
   *    agreed price, so a gateway that knows it refuses a dearer job before its reserve.
   */
  async function submit(s: Submission) {
    const key = s.callerKey ?? `gargona-${crypto.randomUUID()}`;
    // this session's record first; else what the caller's earlier «unknown» answer said (13 №400 across restarts)
    const priorAt = sentWith.get(key) ?? s.priorGateway;
    let at: CloudGatewayRef | undefined = priorAt ?? s.pinned;
    // `gateway`: where the job may exist, so a resend after a restart can name it (and goes nowhere else)
    const unknown = (why: string) => ({
      jobId: null,
      status: "unknown",
      ...s.priceFacts,
      model: s.runs,
      idempotencyKey: key,
      ...(at ? { gateway: gatewayRef(at) } : {}),
      error: `The gateway did not confirm the job (${why}). It may still run: check the balance before trying again.`,
    });
    // fal.any goes to the owner's local gateway only: a key that may already have reached another gateway is
    // sent nowhere (the earlier job may exist there; fal's terms keep fal.any off any other gateway, 13 №405)
    if (s.pinned && priorAt && !sameGateway(priorAt, s.pinned)) return unknown(`an earlier send with this key went to ${priorAt.local ? "another local gateway" : "Gargona's gateway"}, not the owner's local gateway in use now; nothing was sent`);
    const ids: Record<string, unknown> = {};
    try {
      // the gateway in use now holds this call's uploads (and earlier ones of the same bytes are used again)
      if (!at && s.ups.length) at = gatewayRef(await endpointOf());
      for (const u of s.ups) {
        const r = await upload(u, at);
        at = r.at;
        s.place(ids, u, r.uploadId);
      }
    } catch (e: any) {
      if (!priorAt) throw e;
      return unknown(String(e?.message || e).slice(0, 300));
    }
    const markSent = () => {
      if (!at) return;
      sentWith.set(key, at);
      while (sentWith.size > MAX_FACTS) sentWith.delete(sentWith.keys().next().value as string);
    };
    const body = s.body(ids);
    const inputs = [...new Set(s.ups.map((u) => u.mediaId).filter((x): x is string => !!x))];
    let last = "";
    // whether a request may have reached a gateway (then a job may exist, and nothing after it is a refusal)
    let reached = !!priorAt;
    for (let attempt = 0; attempt < 2; attempt++) {
      let r: { status: number; body: any; ep: CloudEndpoint };
      try {
        r = await api("POST", "/v1/jobs", { body, idempotencyKey: key, timeoutMs: Math.max(timeoutMs, 60_000), ...(at ? { at } : {}) });
      } catch (e: any) {
        if (e instanceof CloudGatewayError && e.at) at ??= e.at;
        if (!(e instanceof CloudGatewayError)) {
          if (!reached) throw e;
          last = String(e?.message || e).slice(0, 300);
          break;
        }
        if (e.code === "unauthorized" || e.code === "cloud_unavailable" || e.code === "cloud_starting" || e.code === "gateway_changed") {
          // Before any request may have arrived: no job anywhere, a not-started refusal. After one may
          // have (a timeout once it was sent), a job may exist: the «unknown» answer below, never an error,
          // so the cloud brain's allowance keeps these credits counted (cloud-head.ts CLOUD_NOT_STARTED).
          if (!reached) throw new Error(e.code === "gateway_changed" ? `cloud_unavailable: ${e.message.replace(/^gateway_changed:\s*/, "")}` : e.message);
          last = e.message;
          break;
        }
        if (e.sent !== false) {
          reached = true;
          markSent();
        }
        last = e.message;
        if (attempt === 0) await sleep(1000);
        continue;
      }
      at ??= gatewayRef(r.ep);
      const earlier = reached;
      reached = true;
      markSent();
      if (isJob(r.body)) {
        const job = r.body;
        remember(job.id, s.facts(body.params, inputs, gatewayRef(r.ep)));
        return { ...jobOut(job), ...s.priceFacts, ...(s.extra || {}) };
      }
      const code = typeof r.body?.error === "string" ? r.body.error : "";
      if (NOT_STARTED.has(code) && code !== "cloud_starting" && !earlier) {
        if (code === "insufficient_credits") throw new Error(`insufficient_credits: ${cloudText("insufficient", lang(), { credits: s.priceFacts.credits })}`);
        const msg = typeof r.body?.message === "string" && r.body.message !== code ? r.body.message.slice(0, 400) : `the gateway refused the job (${r.status})`;
        throw new Error(`${code}: ${fieldNote(r.body)}${msg}`);
      }
      // fal.any's refusals before a job exists (fal names no price before the run, its platform is down): not
      // started — no_quote, never «unknown» (cloud-head.ts FAL_ANY.notStarted)
      if (FAL_NOT_STARTED.has(code) && !earlier) {
        const msg = typeof r.body?.message === "string" && r.body.message !== code ? r.body.message.slice(0, 300) : `HTTP ${r.status}`;
        throw new Error(`no_quote: the local gateway could not price this fal run (${code}: ${msg}), so nothing was started.`);
      }
      // A refusal after an earlier try may have made the job (its answer was lost) proves nothing: unknown.
      last = `${code || `HTTP ${r.status}`}${typeof r.body?.message === "string" ? `: ${r.body.message.slice(0, 200)}` : ""}`;
      if (code === "idempotency_conflict" || earlier) break;
      if (attempt === 0) await sleep(1000);
    }
    if (!reached) throw new Error(`cloud_unavailable: the gateway cannot be reached (${last})`);
    // The job may exist: never an error here (its credits stay counted), and nothing to poll by id. A retry
    // with this idempotencyKey goes to the same gateway (13 №400, №448) and finds that job, if it exists.
    return unknown(last);
  }

  // ---------------------------------------------------------------- «Любая модель fal» (owner-local only)

  /**
   * The owner's local gateway for a fal.* call. local_only when the owner's local mode is off, the app stopped
   * its local gateway, or the endpoint in use is not the local gateway — before any request (fal's terms; never
   * the paid gateway, 13 №405). While it starts: cloud_starting; after it failed: cloud_unavailable.
   */
  async function ownerEndpoint(): Promise<CloudEndpoint> {
    if (!ownerLocalMode() || localGatewayState().state === "stopped") throw new Error(`local_only: ${LOCAL_ONLY_TEXT}`);
    let ep: CloudEndpoint;
    try {
      ep = await endpointOf();
    } catch (e: any) {
      if (e instanceof CloudGatewayError) throw new Error(e.message);
      throw e;
    }
    if (!ep.local) throw new Error(`local_only: ${LOCAL_ONLY_TEXT}`);
    return ep;
  }

  /** A fal endpoint id (owner/name[/sub…]), or invalid_params. */
  const falEndpointOf = (v: unknown): string => {
    const id = typeof v === "string" ? v.trim() : "";
    if (!FAL_ENDPOINT.test(id)) throw new Error("invalid_params: falEndpoint is a fal endpoint id such as fal-ai/flux/dev (cloud_fal_models lists them)");
    return id;
  };
  /** An endpoint whose schema says it delivers no file (outputKind null): the gateway would refuse its job after the question. */
  const noFile = (endpointId: string) => new Error(`invalid_params: ${endpointId} delivers no picture, video, sound or 3D model Gargona can take, so it does not run from Gargona; nothing was sent.`);

  /**
   * A gateway refusal on the way to a fal generation as a not-started one (nothing was sent to fal and nothing
   * reserved): its own not-started code, unknown_model for an endpoint the gateway does not know, else no_quote.
   */
  const falRefusal = (e: unknown, endpointId: string, what: string): Error => {
    if (!(e instanceof CloudGatewayError)) return e instanceof Error ? e : new Error(String(e));
    if (e.code === "gateway_changed") return new Error(`cloud_unavailable: ${e.message.replace(/^gateway_changed:\s*/, "")}`);
    if (NOT_STARTED.has(e.code)) return new Error(`${e.code}: ${fieldNote(e.body)}${e.message.slice(e.code.length + 1).trim()}`);
    if (e.status === 404) return new Error(`unknown_model: ${endpointId} is not an endpoint of fal's catalogue (cloud_fal_models lists them); nothing was sent.`);
    return new Error(`no_quote: ${what} (${e.message}), so nothing was sent. Try again.`);
  };

  /** The endpoint's input schema from the local gateway (a GET), cleaned. */
  async function falSchemaAt(endpointId: string, ep: CloudEndpoint): Promise<FalSchemaSpec> {
    let b: any;
    try {
      b = need(await api("GET", `/v1/owner/fal/schema?endpointId=${encodeURIComponent(endpointId)}`, { at: gatewayRef(ep) }));
    } catch (e) {
      throw falRefusal(e, endpointId, `the input schema of ${endpointId} could not be read`);
    }
    const s = falSchemaFrom(endpointId, b);
    if (!s) throw new Error(`no_quote: the local gateway gave no input schema for ${endpointId}, so nothing was sent.`);
    return s;
  }

  interface FalPrice {
    credits: number;
    wholesaleUsd: number;
    /** «оптом $X · ваш ключ fal». */
    line: string;
    unit?: string;
    units?: number;
    /** The most it may cost when fal bills by what it makes (the estimate's upper end). */
    high?: number;
  }

  /** The estimate of an input (POST /v1/owner/fal/estimate on the local gateway: spends nothing): credits, wholesale, the line. */
  async function falEstimateAt(endpointId: string, input: Record<string, unknown>, ep: CloudEndpoint): Promise<FalPrice> {
    let b: any;
    try {
      b = need(await api("POST", "/v1/owner/fal/estimate", { body: { endpointId, input }, at: gatewayRef(ep) }));
    } catch (e) {
      throw falRefusal(e, endpointId, `the price of ${endpointId} could not be estimated`);
    }
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    // contract A5: totalUsd is fal's own total for this input (the line shows it as it is); credits = ceil(total / creditUsd)
    const usdGiven = [b?.totalUsd, b?.wholesaleUsd, b?.usd, b?.estimatedUsd, b?.costUsd].map(num).find((x) => x !== undefined);
    const credits = num(b?.credits) ?? (usdGiven !== undefined ? Math.ceil(usdGiven / CREDIT_USD - 1e-9) : undefined);
    if (credits === undefined) throw new Error(`no_quote: the local gateway gave no price for ${endpointId}, so nothing was sent.`);
    const wholesaleUsd = usdGiven ?? Math.round(credits * CREDIT_USD * 10000) / 10000;
    const l = pickLang(lang());
    const W = FAL_LINE[l];
    const unit = typeof b?.unit === "string" && /^[A-Za-z0-9_ -]{1,32}$/.test(b.unit.trim()) ? b.unit.trim() : undefined;
    const units = num(b?.units);
    const high = num(b?.high) ?? num(b?.creditsHigh);
    return { credits, wholesaleUsd, line: `${W.wholesale} ${usdShort(wholesaleUsd, l)} · ${W.key}`, ...(unit ? { unit } : {}), ...(units !== undefined ? { units } : {}), ...(high !== undefined && high > credits ? { high } : {}) };
  }

  /**
   * A fal catalogue entry as the fal.* answers give it: the endpoint id, its words (title, category,
   * description, tags) cleaned, and what it makes (kind) when that is plain; null when it has no endpoint id.
   */
  const falModelOut = (m: any) => {
    // an entry fal only echoed (no metadata: it may not exist or not be public) is never offered to run
    if (!m || typeof m !== "object" || m.unverified === true) return null;
    const id = [m.endpointId, m.endpoint_id, m.id].find((x) => typeof x === "string" && FAL_ENDPOINT.test(x.trim()));
    if (!id) return null;
    const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? falStrip(v).trim().slice(0, max) || undefined : undefined);
    // contract A5's catalogue entry names it displayName (fal's display_name)
    const title = clean(m.displayName ?? m.display_name ?? m.title ?? m.name, 120);
    const category = clean(m.category, 64);
    const outputKind = clean(m.outputKind ?? m.output_kind, 32);
    const description = clean(m.description, 400);
    const kind = falKindOf(m.kind, outputKind, category);
    const tags = Array.isArray(m.tags) ? m.tags.map((t: unknown) => clean(t, 32)).filter(Boolean).slice(0, 10) : [];
    return { endpointId: id.trim(), ...(title ? { title } : {}), ...(category ? { category } : {}), ...(kind ? { kind } : {}), ...(outputKind ? { outputKind } : {}), ...(description ? { description } : {}), ...(tags.length ? { tags } : {}) };
  };

  /**
   * cloud.generate with model fal.any («Любая модель fal»): the owner's local mode only. Nothing reaches the
   * network before the local check; nothing is uploaded or POSTed before the input fits the endpoint's schema;
   * the price is the estimate, asked once (one question, its line «оптом $X · ваш ключ fal»), and the job's
   * maxCredits is that price; then submit() — the media up as uploads, one job on the local gateway.
   */
  async function generateFal(q0: any, kind: string, ctx: any) {
    // 0. the owner's local gateway, or local_only (before any request)
    const ep = await ownerEndpoint();
    // 1. the call's own shape: what it may carry beside falInput, the endpoint id, the input as JSON
    for (const k of Object.keys(q0 ?? {})) {
      if (!FAL_CALL_FIELDS.has(k) && q0[k] !== undefined && q0[k] !== null)
        throw new Error(`invalid_params: ${k.slice(0, 64)} is not taken with model ${FAL_ANY}: the endpoint's own fields go inside falInput (cloud_fal_schema lists them)`);
    }
    const endpointId = falEndpointOf(q0.falEndpoint);
    const given = q0.falInput === undefined || q0.falInput === null ? {} : q0.falInput;
    const shape = falInputShapeProblem(given);
    if (shape) throw new Error(`invalid_params: ${shape}`);
    // 2. the endpoint's schema (a GET on the local gateway), and the input checked against it
    const schema = await falSchemaAt(endpointId, ep);
    if (schema.delivers === false) throw noFile(endpointId);
    if (schema.kind && schema.kind !== kind) throw new Error(`kind_mismatch: ${endpointId} makes ${schema.kind}, not ${kind}. Use cloud_generate_${schema.kind}.`);
    const input: Record<string, unknown> = { ...(given as Record<string, unknown>) };
    // prompt / text beside falInput (the generate tools' own prompt): into the endpoint's prompt field, else its text field
    const textField = (name: string) => {
      const f = Object.hasOwn(schema.fields, name) ? schema.fields[name] : undefined;
      return !!f && !f.file && !f.url;
    };
    for (const k of ["prompt", "text"]) {
      const v = q0[k];
      if (v === undefined || v === null || (typeof v === "string" && !v.trim())) continue;
      if (typeof v !== "string") throw new Error(`invalid_params: ${k} is text`);
      const target = textField("prompt") ? "prompt" : textField("text") ? "text" : null;
      if (!target) throw new Error(`invalid_params: ${endpointId} takes no prompt: leave ${k} out (cloud_fal_schema lists its fields)`);
      if (input[target] !== undefined && input[target] !== v.trim()) throw new Error(`invalid_params: ${k} and falInput.${target} differ: pass one`);
      input[target] = v.trim();
    }
    const again = falInputShapeProblem(input);
    if (again) throw new Error(`invalid_params: ${again}`);
    // the endpoint's defaults in its missing required fields (the gateway wants them present)
    const full = falWithDefaults(schema, input);
    const problem = falInputProblem(schema, full, { required: true });
    if (problem) throw new Error(`invalid_params: ${problem}`);
    const ups = falUploads(engine, schema, full);
    if (!ups.ok) throw new Error(ups.refusal);
    // the local gateway sends the files inside the request: its caps, before the price and the question
    const inline = inlineUploadsProblem(ups.uploads);
    if (inline) throw new Error(inline);
    // 3. the price: the estimate of this input (file fields as stand-in upload ids: the media go up after the yes);
    //    never above what the caller showed (maxCredits)
    const priced = falEstimateInput(schema, full);
    const ceiling = ceilingOf(q0.maxCredits);
    let est = await falEstimateAt(endpointId, priced, ep);
    if (ceiling !== undefined && est.credits > ceiling) throw priceChanged(endpointId, est.credits, ceiling);
    // 4. who pays says yes — one question for this one spend; after a yes that took a while, the price once more
    const said = await confirm.gate(ctx, masked({ kind, model: endpointId, named: endpointId, credits: est.credits, priceLine: est.line }));
    if (said.asked) {
      const now2 = await falEstimateAt(endpointId, priced, ep);
      if (now2.credits > est.credits) throw priceChanged(endpointId, now2.credits, est.credits);
      est = now2;
    }
    const prompt = typeof full.prompt === "string" ? full.prompt : typeof full.text === "string" ? full.text : "";
    const seed = typeof full.seed === "number" && Number.isFinite(full.seed) ? full.seed : undefined;
    const priceFacts = { kind, credits: est.credits, priceLine: est.line, ...(est.unit ? { unit: est.unit } : {}), ...(est.units !== undefined ? { units: est.units } : {}), falEndpoint: endpointId };
    return submit({
      kind,
      callerKey: typeof q0.idempotencyKey === "string" ? q0.idempotencyKey : undefined,
      priorGateway: gatewayIn(q0.gateway),
      ups: ups.uploads,
      // each file field's upload ids, in the input's order (falJobInput puts them into falInput)
      place: (ids, u, uploadId) => void ((ids[u.setting] ??= []) as string[]).push(uploadId),
      // contract A5: exactly {falEndpoint, falInput}; the prompt stays in the job's facts (the passport)
      body: (ids) => ({ model: FAL_ANY, params: { falEndpoint: endpointId, falInput: falJobInput(schema, full, ids as Record<string, string[]>) } as unknown as JobParamsOut, maxCredits: est.credits }),
      priceFacts,
      runs: FAL_ANY,
      facts: (_params, inputs, gateway) => ({
        kind,
        tool: `cloud_generate_${kind}`,
        params: { prompt, ...(seed !== undefined ? { seed } : {}) },
        inputs,
        ...placementOf(q0),
        gateway,
        fal: { endpointId, ...(schema.outputKind ? { outputKind: schema.outputKind } : {}) },
      }),
      pinned: gatewayRef(ep),
    });
  }

  command("cloud.fal.models", {
    mutates: false,
    handler: async (q) => {
      const ep = await ownerEndpoint();
      const qs = new URLSearchParams();
      const text = typeof q?.q === "string" ? q.q.trim() : "";
      if (text.length > 200 || FAL_UNSAFE.test(text)) throw new Error("invalid_params: q is up to 200 characters of plain text");
      if (text) qs.set("q", text);
      // the gateway's own patterns (gateway/src/owner/fal-any.ts CATEGORY, CURSOR): refused here before any request
      const category = typeof q?.category === "string" ? q.category.trim() : "";
      if (category && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(category)) throw new Error("invalid_params: category is a fal category such as text-to-image");
      if (category) qs.set("category", category);
      const cursor = typeof q?.cursor === "string" ? q.cursor.trim() : "";
      if (cursor && !CURSOR.test(cursor)) throw new Error("invalid_params: cursor is the nextCursor of the previous answer");
      if (cursor) qs.set("cursor", cursor);
      const query = qs.toString();
      const b = need(await api("GET", `/v1/owner/fal/models${query ? `?${query}` : ""}`, { at: gatewayRef(ep) }));
      const list: unknown[] = Array.isArray(b?.models) ? b.models : Array.isArray(b?.items) ? b.items : [];
      const models = list.slice(0, 200).map(falModelOut).filter((m): m is NonNullable<ReturnType<typeof falModelOut>> => !!m);
      const next = typeof b?.nextCursor === "string" && CURSOR.test(b.nextCursor) ? b.nextCursor : undefined;
      return { models, ...(next ? { nextCursor: next } : {}), ...(b?.hasMore === true || next ? { hasMore: true } : {}) };
    },
    summary: (q, r) => `fal models${typeof q?.q === "string" && q.q ? ` «${q.q.slice(0, 40)}»` : ""}: ${r?.models?.length ?? 0}`,
  });

  command("cloud.fal.schema", {
    mutates: false,
    handler: async (q) => {
      const ep = await ownerEndpoint();
      const endpointId = falEndpointOf(q?.endpointId);
      const b = need(await api("GET", `/v1/owner/fal/schema?endpointId=${encodeURIComponent(endpointId)}`, { at: gatewayRef(ep) }));
      const s = falSchemaFrom(endpointId, b);
      if (!s) throw new Error(`bad_answer: the local gateway gave no input schema for ${endpointId}`);
      return falSchemaOut(s);
    },
    summary: (q, r) => `fal schema ${typeof q?.endpointId === "string" ? q.endpointId.slice(0, 80) : "?"}: ${r?.input?.properties ? Object.keys(r.input.properties).length : "?"} fields`,
  });

  command("cloud.fal.estimate", {
    mutates: false,
    handler: async (q) => {
      const ep = await ownerEndpoint();
      const endpointId = falEndpointOf(q?.endpointId);
      const input = q?.input === undefined || q?.input === null ? {} : q.input;
      const shape = falInputShapeProblem(input);
      if (shape) throw new Error(`invalid_params: ${shape}`);
      const schema = await falSchemaAt(endpointId, ep);
      if (schema.delivers === false) throw noFile(endpointId);
      const full = falWithDefaults(schema, input);
      const problem = falInputProblem(schema, full, { required: false });
      if (problem) throw new Error(`invalid_params: ${problem}`);
      // file fields as stand-in upload ids (the gateway checks the input as a job's, and fal's price counts no files)
      const est = await falEstimateAt(endpointId, falEstimateInput(schema, full), ep);
      return {
        endpointId,
        credits: est.credits,
        priceLine: est.line,
        wholesaleUsd: est.wholesaleUsd,
        ...(est.unit ? { unit: est.unit } : {}),
        ...(est.units !== undefined ? { units: est.units } : {}),
        ...(est.high !== undefined ? { high: est.high } : {}),
        ...(schema.kind ? { kind: schema.kind } : {}),
      };
    },
    summary: (q, r) => `fal estimate ${typeof q?.endpointId === "string" ? q.endpointId.slice(0, 80) : "?"}: ${r?.credits ?? "?"} cr.`,
  });

  command("cloud.generate", {
    mutates: false,
    handler: async (q0, ctx) => {
      const kind = str(q0?.kind, 16) || "";
      if (!GENERATE_KINDS.includes(kind)) throw new Error(`invalid_params: kind must be one of ${GENERATE_KINDS.join(", ")}`);
      // A caller's own Idempotency-Key: only a Spira instance's shape (13 №448). Anything else is refused rather
      // than replaced — a caller counting on its key would otherwise make a second job on its resend.
      if (q0?.idempotencyKey !== undefined && q0?.idempotencyKey !== null && !(typeof q0.idempotencyKey === "string" && SPIRA_KEY.test(q0.idempotencyKey)))
        throw new Error("invalid_params: idempotencyKey is a Spira instance's key (gargona-spira-<40 hex>); leave it out and Gargona makes one");
      // gateway: what an «unknown» answer said, given back with that same key only (a resend after a restart)
      const priorGateway = gatewayIn(q0?.gateway);
      if (priorGateway && typeof q0?.idempotencyKey !== "string") throw new Error("invalid_params: gateway goes only with the idempotencyKey of the «unknown» answer that gave it");
      // «Любая модель fal»: model fal.any, or no model with falEndpoint (the Спира's fal.any Узел)
      const noModel = q0?.model === undefined || q0?.model === null || q0?.model === "";
      const falFields = q0?.falEndpoint !== undefined || q0?.falInput !== undefined;
      if (q0?.model === FAL_ANY || (noModel && falFields)) return generateFal(q0, kind, ctx);
      if (falFields) throw new Error(`invalid_params: falEndpoint and falInput go with model ${FAL_ANY} («Любая модель fal»), not with ${String(q0.model).slice(0, 80)}`);
      // 1. what the call sends, before anything reaches the network. A nested `params` object (the model's
      //    inputs, as cloud.quote takes them) reads as the call's own fields.
      const q = flatCall(q0);
      const media = checkCloudMedia(engine, q);
      if (!media.ok) throw new Error(media.refusal);
      const unsupported = unsupportedInputs(q).filter((k) => !HANDLED.has(k));
      if (unsupported.length) {
        const mediaFields = new Set(cloudMediaFields(q).map((f) => f.field.replace(/[[.].*$/, "")));
        const isMedia = unsupported.some((k) => mediaFields.has(k) || k === "chain" || k === "keyframes" || k === "control_masks");
        throw new Error(`unsupported_inputs: ${isMedia ? cloudText("mediaInputs", lang()) : `Gargona Cloud cannot take these settings yet: leave them out and the model's defaults apply.`} (${unsupported.join(", ")})`);
      }
      const { settings, shown } = callSettings(q);
      const promptName = shown.prompt || (kind === "voice" ? "text" : "prompt");
      if (settings.prompt !== undefined && typeof settings.prompt !== "string") throw new Error(`invalid_params: ${promptName} is text`);
      const prompt = typeof settings.prompt === "string" ? settings.prompt : "";
      const hasMedia = MEDIA_INPUTS.some((k) => settings[k] !== undefined);
      if (!prompt && !hasMedia) throw new Error(`invalid_params: ${promptName} is empty`);
      if (prompt.length > CLOUD_PARAM_LIMITS.promptChars) throw new Error(`invalid_params: the prompt is longer than ${CLOUD_PARAM_LIMITS.promptChars} characters`);
      if (typeof settings.negative === "string" && settings.negative.length > CLOUD_PARAM_LIMITS.negativePromptChars) throw new Error(`invalid_params: negative is longer than ${CLOUD_PARAM_LIMITS.negativePromptChars} characters`);
      const maxSec = kind === "music" || kind === "voice" || kind === "sfx" ? MAX_AUDIO_SEC : CLOUD_PARAM_LIMITS.maxDurationSec;
      const sec = settings.durationSec;
      if (sec !== undefined && !(typeof sec === "number" && sec > 0 && sec <= maxSec)) throw new Error(`invalid_params: ${shown.durationSec || "duration"} is 0–${maxSec} s`);
      if (settings.aspect !== undefined && !(CLOUD_PARAM_LIMITS.aspectRatios as readonly string[]).includes(settings.aspect as string)) throw new Error(`invalid_params: aspect is one of ${CLOUD_PARAM_LIMITS.aspectRatios.join(", ")}`);
      // the files that will go up: their types and sizes (nothing is read or sent yet)
      const ups = mediaUploads(media.inputs);
      if (!ups.ok) throw new Error(ups.refusal);
      // the owner's local gateway sends the files inside the request: its caps, before the price and the question
      if (ownerLocalMode()) {
        const inline = inlineUploadsProblem(ups.uploads);
        if (inline) throw new Error(inline);
      }
      // 2. the price of these settings before launch: no quote, no job. allowSubstitute: the substitute the
      //    gateway offered for an unavailable model, at its own price; maxCredits: the price the caller showed.
      const sub = str(q?.allowSubstitute, 120);
      const ceiling = ceilingOf(q?.maxCredits);
      let price = await priceOf(str(q?.model, 120), kind, sub, settings, shown);
      const runs = (p: Priced) => p.allowSubstitute || p.model;
      if (ceiling !== undefined && price.credits > ceiling) throw priceChanged(runs(price), price.credits, ceiling);
      // 3. who pays says yes: an outside client's generation waits for the creator (cloud-confirm.ts) — one
      //    question for this one spend, with its per-unit line; no or no answer refuses it here, before any
      //    upload or job. After a yes that took a while, the price once more: grown → price_changed.
      let unitLine = unitLineOf(price);
      const said = await confirm.gate(ctx, masked({ kind, model: runs(price), named: price.model, credits: price.credits, priceLine: price.line, unit: price.unit, units: price.units, ...(unitLine ? { unitLine } : {}) }));
      if (said.asked) {
        const again = await priceOf(price.model, kind, sub, settings, shown);
        if (again.credits > price.credits) throw priceChanged(runs(again), again.credits, price.credits);
        price = again;
        unitLine = unitLineOf(price);
      }
      // 4.–6. the media up, then the job (submit: one Idempotency-Key, one gateway, «unknown» once it may exist)
      const priceFacts = { kind, credits: price.credits, priceLine: price.line, unit: price.unit, units: price.units, ...(unitLine ? { unitLine } : {}) };
      return submit({
        kind,
        callerKey: typeof q0?.idempotencyKey === "string" ? q0.idempotencyKey : undefined,
        ...(priorGateway ? { priorGateway } : {}),
        ups: ups.uploads,
        place: (ids, u, uploadId) => {
          if (u.setting === "refs") ((ids.refUploads ??= []) as string[]).push(uploadId);
          else ids[`${u.setting}Upload`] = uploadId;
        },
        body: (ids) => ({ model: price.model, params: jobParamsOf(price.checked, ids, q.textInPrompt === true), ...(price.allowSubstitute ? { allowSubstitute: price.allowSubstitute } : {}), maxCredits: price.credits }),
        priceFacts,
        runs: runs(price),
        facts: (params, inputs, gateway) => ({ kind, tool: `cloud_generate_${kind}`, params, inputs, ...placementOf(q), gateway }),
        ...(price.allowSubstitute ? { extra: { substituteFor: price.model } } : {}),
      });
    },
    summary: (q, r) => `Cloud ${q?.kind || "generation"}${q?.model ? ` with ${q.model}` : ""}: ${r?.jobId ? `job ${r.jobId} (${r.credits} cr.)` : r?.status || "?"}`,
  });

  command("cloud.job", {
    mutates: false,
    handler: async (q) => {
      const id = jobIdOf(q?.jobId);
      const waitMs = Math.max(0, Math.min(CLOUD_PARAM_LIMITS.maxWaitSec, Number(q?.waitSec) || 0)) * 1000;
      const until = now() + waitMs;
      let got = await getJob(id);
      while ((!FINAL.has(got.job.status) || pendingCheck(got.job)) && now() < until) {
        await sleep(Math.min(2000, Math.max(50, until - now())));
        got = await getJob(id);
      }
      return settle(got.job, got.ep);
    },
    summary: (q, r) => `Cloud job ${q?.jobId}: ${r?.status || "?"}${r?.mediaId ? ` → ${r.mediaId}` : ""}`,
  });

  command("cloud.cancel", {
    mutates: false,
    handler: async (q) => {
      const id = jobIdOf(q?.jobId);
      const b = need(await api("POST", `/v1/jobs/${encodeURIComponent(id)}/cancel`, atOf(id)));
      if (!isJob(b)) throw new Error(`bad_answer: the gateway's answer for job ${id} is not a job`);
      return jobOut(b);
    },
    summary: (q, r) => `Cloud job ${q?.jobId} cancel: ${r?.status || "?"}`,
  });

  const handle = {
    /** The gateway call with the 401 rule (other cloud modules reuse it); its answer's body is masked like every answer here. */
    api: async (...a: Parameters<typeof api>) => {
      const r = await api(...a).catch((e) => {
        throw maskError(e, masker());
      });
      return { ...r, body: masked(r.body) };
    },
    /** What the app asked for each job it started (passport and placement facts). */
    facts: facts as ReadonlyMap<string, JobFacts>,
    /** The creator's yes for outside clients and the cloud brain (cloud-confirm.ts). */
    confirm,
  };
  handles.set(engine, handle);
  return handle;
}

/** The cloud.* methods' handle of this engine (null: registerCloud did not run, no cloud in this build). */
export function cloudHandleOf(engine: Engine): CloudHandle | null {
  return handles.get(engine) ?? null;
}

export type CloudHandle = NonNullable<ReturnType<typeof registerCloud>>;
