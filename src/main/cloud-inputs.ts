// The media a Cloud head generation takes (image / first frame, end image / last frame, refs, audio, video;
// keyframes, control passes and masks, the shot it continues, a guide video: src/mcp/cloud-tools.ts) must
// be the project's own (note 03; the Brain's rule in brain.ts cloudMediaRefs, cloud/brain policy.ts
// CHECKED_FIELDS): a media or asset id of the open project, or a file whose real path (links resolved) is
// inside the project's asset folder or is one of its media or references. A web address is refused (import
// it first), and so is a relative path or a file outside the project; a network or device path (UNC,
// "\\?\", "\\.\", a file URL with a host) is refused before anything touches the filesystem (13 №390: no
// SMB connection to a host a client names). What passes goes up through POST /v1/uploads (cloud.ts) before
// the job — image, endImage, refs, audio and video (sprint 5a); keyframes, control passes, masks, a chained
// shot and a guide video have no model input yet (unsupported_inputs). A model view without `inputs` is an
// older gateway without uploads: its media are refused with the «not yet» text.
// «Любая модель fal» (fal.any, the owner's local mode) has its own checks at the end of this file: the input
// against the endpoint's schema (falInputShapeProblem, falInputProblem) and its file fields as uploads (falUploads).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Engine } from "../engine/engine";
import { assetFolder } from "../engine/assets";
import { CLOUD_UPLOADS, FAL_ANY } from "./cloud-vendor/cloud-head.js";

export interface CloudMediaField {
  field: string;
  value: string;
}

/** Every media reference of a generate call, with the field it came from. */
export function cloudMediaFields(q: any): CloudMediaField[] {
  const out: CloudMediaField[] = [];
  const add = (field: string, v: unknown) => {
    if (out.length >= 64) return;
    if (typeof v === "string" && v.trim()) out.push({ field, value: v.trim() });
    else if (v !== undefined && v !== null && typeof v !== "string") out.push({ field, value: String(typeof v === "object" ? JSON.stringify(v) : v).slice(0, 200) });
  };
  const list = (v: unknown): any[] => (Array.isArray(v) ? v.slice(0, 32) : v === undefined || v === null ? [] : [v]);
  for (const r of list(q?.refs)) add("refs", r);
  add("first_frame", q?.first_frame);
  add("last_frame", q?.last_frame);
  add("image", q?.image);
  add("end_image", q?.end_image);
  add("endImage", q?.endImage);
  add("audio", q?.audio);
  add("video", q?.video);
  for (const k of list(q?.keyframes)) add(`keyframes[${Number.isFinite(Number(k?.frame)) ? Number(k.frame) : "?"}]`, k && typeof k === "object" ? k.image : k);
  add("control_video", q?.control_video);
  for (const m of list(q?.control_masks)) add("control_masks", m && typeof m === "object" ? m.mask : m);
  if (q?.chain !== undefined && q?.chain !== null) add("chain.from", typeof q.chain === "object" ? q.chain.from : q.chain);
  add("guide_video", q?.guide_video);
  return out;
}

const real = (p: string): string | null => {
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return null;
  }
};

/** `file` (already real) is inside `dir` (resolved here), not the folder itself. */
function inside(dir: string, file: string): boolean {
  const d = real(dir);
  if (!d) return false;
  const rel = path.relative(d, file);
  return !!rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * A network or device path: UNC ("\\host\share", "//host/share"), the Win32 device and NT namespaces
 * ("\\?\", "\\.\", "\??\"). Looking one up (realpath, stat) would open an SMB connection to whatever host
 * an outside client names (on Windows that can hand out the creator's NTLM credentials), so such a value
 * is refused before the filesystem is touched. A project's own files are on its disks.
 */
const networkOrDevice = (p: string) => /^[\\/]{2}/.test(p) || /^\\\?\?\\/.test(p);

export type CloudMediaCheck = { ok: true; inputs: { field: string; mediaId?: string; path: string }[] } | { ok: false; refusal: string };

/**
 * Checks the media fields of a generate call against the open project. The refusal starts with
 * invalid_params (cloud-head.ts CLOUD_NOT_STARTED: nothing was started, the credits are not spent).
 */
export function checkCloudMedia(engine: Engine, q: any): CloudMediaCheck {
  const fields = cloudMediaFields(q);
  const p = engine.project;
  const inputs: { field: string; mediaId?: string; path: string }[] = [];
  const own = [...p.media.map((m) => m.path), ...(p.references || []).map((r: any) => r?.path)].filter((x): x is string => typeof x === "string" && x.length > 0);
  for (const { field, value } of fields) {
    const shown = value.slice(0, 160);
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
    const drive = /^[a-z]:[\\/]/i.test(value);
    let file: string | null = null;
    const remote = `invalid_params: ${field} is a network or device path (${shown}). Gargona Cloud takes the project's own media there: import the file into the project first (media_import) and pass its media id.`;
    if (scheme && !drive) {
      if (scheme[1].toLowerCase() !== "file")
        return { ok: false, refusal: `invalid_params: ${field} is a web address (${shown}). Gargona Cloud takes the project's own media there: import it first (media_import_url) and pass its media id.` };
      // file://host/share/x is a UNC path on Windows: refused like one, before anything resolves it.
      let host = "";
      try {
        host = new URL(value).hostname;
      } catch {
        return { ok: false, refusal: `invalid_params: ${field} is not a valid file address (${shown}).` };
      }
      if (host && host.toLowerCase() !== "localhost") return { ok: false, refusal: remote };
      try {
        file = fileURLToPath(value);
      } catch {
        return { ok: false, refusal: `invalid_params: ${field} is not a valid file address (${shown}).` };
      }
    } else if (drive || path.isAbsolute(value) || /[\\/]/.test(value)) file = value;
    if (file !== null && (networkOrDevice(file) || networkOrDevice(value))) return { ok: false, refusal: remote };
    if (file === null) {
      const m = p.media.find((x) => x.id === value || x.assetId === value);
      if (!m) return { ok: false, refusal: `invalid_params: ${field} names ${shown}, which is no media or asset id of this project (editor_status lists them).` };
      inputs.push({ field, mediaId: m.id, path: m.path });
      continue;
    }
    if (!path.isAbsolute(file)) return { ok: false, refusal: `invalid_params: ${field} is a relative path (${shown}). Pass the project's media id, or a full path to a file inside the project.` };
    const target = real(file);
    let isFile = false;
    try {
      // the file may be gone between realpath and stat: then it is no file (a refusal, not a crash)
      isFile = !!target && fs.statSync(target).isFile();
    } catch {
      isFile = false;
    }
    if (!target || !isFile) return { ok: false, refusal: `invalid_params: ${field}: ${shown} is not a file.` };
    const ok = inside(assetFolder(p, engine.cacheDir), target) || own.some((f) => {
      const r = real(f);
      return !!r && same(r, target);
    });
    if (!ok) return { ok: false, refusal: `invalid_params: ${field}: ${shown} is outside the project. Gargona Cloud takes only the project's own files (its media, or files in its asset folder): import it first (media_import) and pass its media id.` };
    const m = p.media.find((x) => {
      const r = real(x.path);
      return !!r && same(r, target);
    });
    inputs.push({ field, ...(m ? { mediaId: m.id } : {}), path: target });
  }
  return { ok: true, inputs };
}

// ------------------------------------------------------------------ a model's inputs and its price for them
// The gateway's model view (contract A, gateway/src/registry/types.ts ModelInputs and Pricing) says what each
// model takes (`inputs`: {durationSec: {min, max, values?, default}, resolution: {values, default}, …}) and how
// its price grows (`pricing`: {unit, creditsPerUnit, by?, table?, minCredits, maxUnits, usdPerUnit?, usdTable?}).
// cloud.quote prices a call with them before anything runs. The vendored priceFor (cloud/brain's cloud-head.ts,
// once stream «gateway» syncs it into cloud-vendor/) wins; localPriceFor below is the same arithmetic as the
// gateway's registry/price.ts priceFor, kept until then (test/cloud-models.mjs runs both on the same cases).

/** The settings a model view may list in `inputs`, in the gateway's names. */
export const MODEL_INPUTS: readonly string[] = ["prompt", "negative", "durationSec", "aspect", "resolution", "quality", "seed", "generateAudio", "numImages", "image", "endImage", "refs", "audio", "video", "voice", "language", "instrumental"];
/**
 * Every name a call may give each model input: the gateway's own first, then the generate tools' names
 * (src/mcp/cloud-tools.ts: snake_case, the older prompt / duration / count) and the job params' names.
 */
export const SETTING_NAMES: Readonly<Record<string, readonly string[]>> = {
  prompt: ["prompt", "text"],
  negative: ["negative", "negativePrompt"],
  durationSec: ["durationSec", "duration"],
  aspect: ["aspect", "aspectRatio"],
  resolution: ["resolution"],
  quality: ["quality"],
  seed: ["seed"],
  generateAudio: ["generateAudio", "generate_audio"],
  numImages: ["numImages", "num_images", "count"],
  image: ["image", "first_frame"],
  endImage: ["endImage", "end_image", "last_frame"],
  refs: ["refs"],
  audio: ["audio"],
  video: ["video"],
  voice: ["voice"],
  language: ["language"],
  instrumental: ["instrumental"],
};
/** Each other name of a setting → the gateway's input name (text → prompt, first_frame → image, …). */
export const INPUT_ALIASES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(SETTING_NAMES).flatMap(([input, names]) => names.filter((n) => n !== input).map((n) => [n, input])));
/** Every name cloud.generate reads as a setting. */
export const SETTING_FIELDS: ReadonlySet<string> = new Set(Object.values(SETTING_NAMES).flat());
/** The media settings: a project media id or a project file, uploaded before the job (contract B). */
export const MEDIA_INPUTS: readonly string[] = ["image", "endImage", "refs", "audio", "video"];
/** Settings an older gateway's job (a model view without `inputs`) cannot carry: v0 took prompt, negative, length, aspect and seed only. */
export const MODERN_SETTINGS: readonly string[] = ["resolution", "quality", "generateAudio", "numImages", "voice", "language", "instrumental", ...MEDIA_INPUTS];

/**
 * The settings of a generate call in the gateway's input names (prompt trimmed), and the name the call
 * used for each (messages name what the caller wrote). Two names of one setting with different values are
 * refused (invalid_params): which one would win is not the caller's guess to make.
 */
export function callSettings(q: Record<string, unknown>): { settings: Record<string, unknown>; shown: Record<string, string> } {
  const settings: Record<string, unknown> = {};
  const shown: Record<string, string> = {};
  for (const [input, names] of Object.entries(SETTING_NAMES)) {
    for (const n of names) {
      let v = q?.[n];
      if (input === "prompt" && typeof v === "string") v = v.trim();
      if (!present(v)) continue;
      if (input in settings) {
        if (JSON.stringify(settings[input]) !== JSON.stringify(v)) throw new Error(`invalid_params: ${shown[input]} and ${n} are the same setting (${input}): pass one`);
        continue;
      }
      settings[input] = v;
      shown[input] = n;
    }
  }
  return { settings, shown };
}

/**
 * The settings a substitute runs with — the gateway's adaptParams (jobs/service.ts): the content (prompt,
 * media, image count, voice, language, instrumental) must be taken as it is, else null (it cannot make
 * this); settings it does not take (negative, seed, aspect, resolution, quality, sound) give way to its
 * defaults; the length moves into its range (never longer than it makes). A view without inputs: as given.
 */
export function adaptSettings(view: any, s: Record<string, unknown>): Record<string, unknown> | null {
  const inputs = modelInputs(view);
  if (!inputs) return { ...s };
  const out: Record<string, unknown> = {};
  const has = (k: string) => inputs.has(k);
  const spec = (k: string) => inputs.get(k) || {};
  const prompt = typeof s.prompt === "string" ? s.prompt : "";
  if (prompt) {
    if (!has("prompt") || (spec("prompt").max !== undefined && prompt.length > spec("prompt").max!)) return null;
    out.prompt = prompt;
  }
  if (typeof s.negative === "string" && has("negative") && !(spec("negative").max !== undefined && s.negative.length > spec("negative").max!)) out.negative = s.negative;
  if (typeof s.durationSec === "number" && has("durationSec")) {
    const d = spec("durationSec");
    let want = Math.min(Math.max(s.durationSec, d.min ?? 0), d.max ?? s.durationSec);
    const values = (d.values || []).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
    if (values.length) want = values.find((x) => x >= want - 1e-9) ?? values[values.length - 1];
    out.durationSec = want;
  }
  for (const k of ["aspect", "resolution", "quality"]) if (s[k] !== undefined && has(k) && (!spec(k).values || spec(k).values!.includes(s[k]))) out[k] = s[k];
  if (s.seed !== undefined && has("seed")) out.seed = s.seed;
  if (s.generateAudio !== undefined && has("generateAudio")) out.generateAudio = s.generateAudio;
  if (typeof s.numImages === "number") {
    if (s.numImages > 1 && !(has("numImages") && (spec("numImages").max ?? 1) >= s.numImages)) return null;
    if (has("numImages")) out.numImages = s.numImages;
  }
  if (s.voice !== undefined) {
    const v = spec("voice");
    if (!has("voice") || (v.values && !v.values.includes(s.voice) && !v.free)) return null;
    out.voice = s.voice;
  }
  if (s.language !== undefined) {
    if (!has("language") || !(spec("language").values || []).includes(s.language)) return null;
    out.language = s.language;
  }
  if (s.instrumental === true && !has("instrumental")) return null;
  if (s.instrumental !== undefined && has("instrumental")) out.instrumental = s.instrumental;
  for (const k of ["image", "endImage", "audio", "video"]) {
    if (!present(s[k])) continue;
    if (!has(k)) return null;
    out[k] = s[k];
  }
  if (Array.isArray(s.refs) && s.refs.length) {
    if (!has("refs") || (spec("refs").max !== undefined && spec("refs").max! < s.refs.length)) return null;
    out.refs = [...s.refs];
  }
  for (const k of ["image", "endImage", "audio", "video"]) if (spec(k).required && !present(out[k])) return null;
  if (spec("prompt").required && !out.prompt) return null;
  return out;
}

/** One input of a model view (ModelInputs): its range, values, default, the most characters or items. */
export interface ModelInputSpec {
  min?: number;
  max?: number;
  values?: unknown[];
  default?: unknown;
  required?: boolean;
  /** voice: any voice id of the provider. */
  free?: boolean;
}

/** The inputs a model view lists, by name; null when it lists none (an older gateway: nothing is checked by name). */
export function modelInputs(view: any): Map<string, ModelInputSpec> | null {
  const raw = view?.inputs;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = new Map<string, ModelInputSpec>();
  for (const [name, v] of Object.entries(raw).slice(0, 64)) {
    if (v === false || v === null || v === undefined) continue;
    const s: ModelInputSpec = {};
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
    if (num(o.min) !== undefined) s.min = num(o.min);
    if (num(o.max) !== undefined) s.max = num(o.max);
    if (Array.isArray(o.values)) s.values = o.values.slice(0, 200);
    if (o.default !== undefined) s.default = o.default;
    if (o.required === true) s.required = true;
    if (o.free === true) s.free = true;
    out.set(name, s);
  }
  return out;
}

const present = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);

/**
 * The call's settings in the gateway's names, checked against what the model takes (ModelInputs): a setting
 * the model does not list is refused naming it (invalid_params: nothing started), and so is a value outside
 * its range or values. Media settings are only shaped here; checkCloudMedia checks them as project media.
 */
export function modelParams(view: any, params: Record<string, unknown>, shownAs?: Readonly<Record<string, string>>): Record<string, unknown> {
  const inputs = modelInputs(view);
  const out: Record<string, unknown> = {};
  const name = typeof view?.model === "string" ? view.model : "this model";
  for (const [k, v] of Object.entries(params || {})) {
    if (!present(v)) continue;
    const key = INPUT_ALIASES[k] ?? k;
    if (!MODEL_INPUTS.includes(key)) throw new Error(`invalid_params: ${k} is not a setting of Gargona Cloud models (they take ${MODEL_INPUTS.join(", ")})`);
    if (key in out) throw new Error(`invalid_params: ${k} names the ${key} setting a second time: pass one`);
    if (inputs && !inputs.has(key)) throw new Error(`invalid_params: ${name} has no ${shownAs?.[key] ?? k} setting (it takes ${[...inputs.keys()].join(", ") || "none"})`);
    const s = inputs?.get(key) || {};
    const range = () => (s.min !== undefined && (v as number) < s.min) || (s.max !== undefined && (v as number) > s.max);
    if (key === "durationSec") {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error("invalid_params: durationSec is a length in seconds, more than 0");
      if (range()) throw new Error(`invalid_params: durationSec of ${name} is ${s.min ?? 0}–${s.max} s`);
      if (typeof view?.maxDurationSec === "number" && v > view.maxDurationSec) throw new Error(`invalid_params: durationSec: ${name} makes at most ${view.maxDurationSec} s`);
    } else if (key === "numImages" || key === "seed") {
      if (typeof v !== "number" || !Number.isInteger(v) || v < (key === "numImages" ? 1 : 0)) throw new Error(`invalid_params: ${key} is a whole number${key === "numImages" ? " from 1" : ""}`);
      if (key === "numImages" && s.max !== undefined && v > s.max) throw new Error(`invalid_params: numImages of ${name} is at most ${s.max}`);
    } else if (key === "generateAudio" || key === "instrumental") {
      if (typeof v !== "boolean") throw new Error(`invalid_params: ${key} is true or false`);
    } else if (key === "refs") {
      const list = Array.isArray(v) ? v : [v];
      if (!list.every((x) => typeof x === "string" && x.trim())) throw new Error("invalid_params: refs is a list of the project's media ids or files");
      if (s.max !== undefined && list.length > s.max) throw new Error(`invalid_params: refs: ${name} takes at most ${s.max}`);
      out[key] = list;
      continue;
    } else if (typeof v !== "string") throw new Error(`invalid_params: ${key} is text`);
    else if ((key === "prompt" || key === "negative") && s.max !== undefined && v.length > s.max) throw new Error(`invalid_params: ${key} of ${name} is at most ${s.max} characters`);
    else if (key === "voice" && !s.values && s.free && !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new Error("invalid_params: voice is a voice id (letters, digits, _ and -)");
    if (s.values && !(key === "voice" && s.free) && !s.values.some((x) => x === v)) throw new Error(`invalid_params: ${key} of ${name} is one of ${s.values.map(String).join(", ")}`);
    out[key] = v;
  }
  return out;
}

/** The units a price is counted in (gateway PriceUnit). */
export type PriceUnit = "job" | "second" | "minute" | "1k_chars" | "megapixel";
const PRICE_UNITS: readonly string[] = ["job", "second", "minute", "1k_chars", "megapixel"];

/** The job params a price depends on (gateway PriceParams), from the settings in the gateway's input names. */
export function priceParams(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const copy = (from: string, to = from) => {
    if (p[from] !== undefined) out[to] = p[from];
  };
  copy("prompt");
  copy("durationSec");
  copy("aspect", "aspectRatio");
  copy("resolution");
  copy("quality");
  copy("generateAudio");
  copy("numImages");
  copy("instrumental");
  // media count by presence only (the table key «image: true»): the id stands in for the upload before it exists
  for (const [from, to] of [["image", "imageUpload"], ["endImage", "endImageUpload"], ["audio", "audioUpload"], ["video", "videoUpload"]] as const) if (typeof p[from] === "string") out[to] = p[from];
  if (Array.isArray(p.refs)) out.refUploads = p.refs;
  return out;
}

/** Long edge in pixels of an image resolution label, and the aspect sides (the gateway's imageSize). */
const IMAGE_EDGE: Readonly<Record<string, number>> = { "0.5K": 512, "1K": 1024, "1.5K": 1536, "2K": 2048, "4K": 4096 };
const ASPECT_SIDES: Readonly<Record<string, readonly [number, number]>> = { "1:1": [1, 1], "16:9": [16, 9], "9:16": [9, 16], "4:3": [4, 3], "3:4": [3, 4], "21:9": [21, 9] };
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * The price of a call on a model view — the gateway's priceFor arithmetic (registry/price.ts): units by
 * pricing.unit (second / minute rounded up to whole ones, 1k_chars exact, megapixel per image, job ×
 * numImages), the `table` rate of the `by` inputs ("720p|true") when there is one, credits = max(minCredits,
 * ceil(units × rate)), wholesaleUsd = units × usdPerUnit (or the usdTable rate). A view without pricing has
 * one flat price (credits per job). `params` are gateway PriceParams (priceParams()).
 */
export function localPriceFor(view: any, params: Record<string, any>): { credits: number; units: number; unit: PriceUnit; wholesaleUsd: number | null; rate?: number; minCredits?: number } {
  const name = typeof view?.model === "string" ? view.model : "this model";
  const pr = view?.pricing;
  if (!pr || typeof pr !== "object") {
    const flat = typeof view?.credits === "number" && Number.isFinite(view.credits) && view.credits >= 0 ? view.credits : null;
    if (flat === null) throw new Error(`no_quote: the gateway gave no price for ${name}`);
    return { credits: flat, units: 1, unit: "job", wholesaleUsd: typeof view.wholesaleUsd === "number" ? view.wholesaleUsd : null };
  }
  if (!PRICE_UNITS.includes(pr.unit)) throw new Error(`no_quote: ${name} is priced per «${String(pr.unit).slice(0, 20)}», which this Gargona does not know yet`);
  const fin = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (!fin(pr.creditsPerUnit) || !fin(pr.minCredits) || !fin(pr.maxUnits)) throw new Error(`no_quote: the gateway's price of ${name} is incomplete`);
  const inp = view?.inputs && typeof view.inputs === "object" ? view.inputs : {};
  const unit = pr.unit as PriceUnit;
  const images = inp.numImages ? (params.numImages ?? 1) : 1;
  const seconds = params.durationSec ?? inp.durationSec?.default ?? 0;
  let units: number;
  if (unit === "second") units = Math.ceil(round6(seconds));
  else if (unit === "minute") units = Math.ceil(round6(seconds / 60));
  else if (unit === "1k_chars") units = params.prompt === undefined ? 1 : round6(String(params.prompt).length / 1000);
  else if (unit === "megapixel") {
    const edge = IMAGE_EDGE[params.resolution ?? inp.resolution?.default ?? "1K"] ?? 1024;
    const [a, b] = ASPECT_SIDES[params.aspectRatio ?? inp.aspect?.default ?? "1:1"] ?? [1, 1];
    const size = a >= b ? { width: edge, height: Math.round((edge * b) / a) } : { width: Math.round((edge * a) / b), height: edge };
    units = Math.ceil(round6((size.width * size.height) / 1048576)) * images;
  } else units = images;
  const field = unit === "job" ? "numImages" : unit === "1k_chars" ? "prompt" : unit === "megapixel" ? "resolution" : "durationSec";
  if (units > pr.maxUnits + 1e-9) throw new Error(`invalid_params: ${field}: ${units} units (${unit}) is more than ${name}'s ${pr.maxUnits}`);
  let rate: number = pr.creditsPerUnit;
  let usd: number | null = fin(pr.usdPerUnit) ? pr.usdPerUnit : null;
  if (Array.isArray(pr.by) && pr.by.length && pr.table && typeof pr.table === "object") {
    const part = (n: string): string => {
      switch (n) {
        case "resolution":
          return params.resolution ?? inp.resolution?.default ?? "";
        case "quality":
          return params.quality ?? inp.quality?.default ?? "";
        case "aspect":
          return params.aspectRatio ?? inp.aspect?.default ?? "";
        case "generateAudio":
          return String(params.generateAudio ?? inp.generateAudio?.default ?? false);
        case "instrumental":
          return String(params.instrumental === true);
        case "image":
          return String(!!params.imageUpload);
        case "endImage":
          return String(!!params.endImageUpload);
        case "refs":
          return String((params.refUploads?.length ?? 0) > 0);
        case "audio":
          return String(!!params.audioUpload);
        case "video":
          return String(!!params.videoUpload);
        default:
          return "";
      }
    };
    const key = pr.by.map((n: unknown) => part(String(n))).join("|");
    const found = pr.table[key];
    if (!fin(found)) throw new Error(`invalid_params: ${pr.by[0]}: the combination ${pr.by.join(" + ")} = ${key} is not offered by ${name}`);
    rate = found;
    usd = pr.usdTable && typeof pr.usdTable === "object" ? (fin(pr.usdTable[key]) ? pr.usdTable[key] : null) : usd;
  }
  return { credits: Math.max(pr.minCredits, Math.ceil(round6(units * rate))), units, unit, wholesaleUsd: usd === null ? null : round6(units * usd), rate, minCredits: pr.minCredits };
}

// ------------------------------------------------------------------ media that go up before the job
// cloud.generate uploads each media input (POST /v1/uploads, raw bytes, idempotent by content) after the
// creator's yes and the last price check, and sends the upload ids in the job's params. What may go up is
// decided here, before the network: the file's type fits the setting, and its size is within the limit.

/** What a file may go up as: its type by extension (the gateway checks the bytes again). */
export const UPLOAD_TYPES: Readonly<Record<string, { mime: string; media: "image" | "video" | "audio" }>> = {
  ".png": { mime: "image/png", media: "image" },
  ".jpg": { mime: "image/jpeg", media: "image" },
  ".jpeg": { mime: "image/jpeg", media: "image" },
  ".webp": { mime: "image/webp", media: "image" },
  ".mp4": { mime: "video/mp4", media: "video" },
  ".m4v": { mime: "video/mp4", media: "video" },
  ".mov": { mime: "video/quicktime", media: "video" },
  ".webm": { mime: "video/webm", media: "video" },
  ".mp3": { mime: "audio/mpeg", media: "audio" },
  ".wav": { mime: "audio/wav", media: "audio" },
  ".m4a": { mime: "audio/mp4", media: "audio" },
  ".ogg": { mime: "audio/ogg", media: "audio" },
  ".flac": { mime: "audio/flac", media: "audio" },
};
/** The largest file of each type that goes up (a bigger one: input_too_large, nothing started). */
export const MAX_UPLOAD_BYTES: Readonly<Record<"image" | "video" | "audio", number>> = { image: 25 * 1024 * 1024, audio: 100 * 1024 * 1024, video: 512 * 1024 * 1024 };
/** What each media setting takes. */
const SETTING_MEDIA: Readonly<Record<string, readonly ("image" | "video" | "audio")[]>> = { image: ["image"], endImage: ["image"], refs: ["image", "video", "audio"], audio: ["audio"], video: ["video"] };
/** The media field of a call (cloudMediaFields) → the model input it fills. */
export const MEDIA_FIELD_SETTING: Readonly<Record<string, string>> = { refs: "refs", first_frame: "image", image: "image", last_frame: "endImage", end_image: "endImage", endImage: "endImage", audio: "audio", video: "video" };
/** An upload id of POST /v1/uploads (gateway jobs/service.ts UPLOAD_ID). */
export const UPLOAD_ID = /^upl_[A-Za-z0-9_-]{8,64}$/;

/** What a media kind is, in a refusal. */
const mediaWords = (w: "image" | "video" | "audio") => (w === "image" ? "a picture (PNG, JPEG, WebP)" : w === "video" ? "a video (MP4, MOV, WebM)" : "a sound (MP3, WAV, M4A, OGG, FLAC)");

/** One media input on its way up. */
export interface MediaUpload {
  /** The model input it fills: image, endImage, refs, audio, video (fal.any: the endpoint's file field). */
  setting: string;
  /** The call's field (messages). */
  field: string;
  path: string;
  mediaId?: string;
  mime: string;
  media: "image" | "video" | "audio";
  bytes: number;
}

/**
 * The uploads of checked media inputs (checkCloudMedia's), in the call's order: each file's type must fit
 * its setting (invalid_params) and its size the limit (input_too_large) — both refusals mean nothing
 * started. Fields without a model input (keyframes, control passes…) are not here: the call refuses them.
 */
export function mediaUploads(inputs: { field: string; mediaId?: string; path: string }[]): { ok: true; uploads: MediaUpload[] } | { ok: false; refusal: string } {
  const uploads: MediaUpload[] = [];
  for (const i of inputs) {
    const setting = MEDIA_FIELD_SETTING[i.field];
    if (!setting) continue;
    const name = path.basename(i.path).slice(0, 120);
    const type = UPLOAD_TYPES[path.extname(i.path).toLowerCase()];
    const wanted = SETTING_MEDIA[setting];
    if (!type || !wanted.includes(type.media)) return { ok: false, refusal: `invalid_params: ${i.field} takes ${wanted.map(mediaWords).join(" or ")}; ${name} is not one` };
    let bytes = 0;
    try {
      const st = fs.statSync(i.path);
      if (!st.isFile()) throw new Error("not a file");
      bytes = st.size;
    } catch {
      return { ok: false, refusal: `invalid_params: ${i.field}: the file of ${i.mediaId || name} is missing` };
    }
    if (!bytes) return { ok: false, refusal: `invalid_params: ${i.field}: ${name} is empty` };
    if (bytes > MAX_UPLOAD_BYTES[type.media])
      return { ok: false, refusal: `input_too_large: ${i.field}: ${name} is ${Math.ceil(bytes / 1048576)} MB; Gargona Cloud takes ${type.media === "image" ? "pictures" : type.media === "video" ? "videos" : "sounds"} up to ${MAX_UPLOAD_BYTES[type.media] / 1048576} MB` };
    uploads.push({ setting, field: i.field, path: i.path, ...(i.mediaId ? { mediaId: i.mediaId } : {}), mime: type.mime, media: type.media, bytes });
  }
  return { ok: true, uploads };
}

// ------------------------------------------------------------------ «Любая модель fal» (fal.any: the owner's local gateway only)
// fal's terms: an endpoint of fal's own catalogue runs only through the owner's local gateway, on the owner's
// own key (FAL_KEY stays in that child process; cloud.ts answers local_only anywhere else). The endpoint's input
// schema (GET /v1/owner/fal/schema, contract A5: {endpointId, inputs: [{name, type, required, default, enum, min,
// max, description, fileKind}], outputKind} — gateway/src/owner/fal-any.ts) is the check, here, before anything
// is sent: every field must be one of the endpoint's, of its type and values; no text holds a control, format
// (bidi, zero-width, tag) or line-separator character; the whole input is at most 64 KB as JSON. A file field
// takes the project's media only (a media or asset id; they go up through POST /v1/uploads like any media input
// and the job carries their upload ids inside falInput, in the file fields); any other address — a web, data or
// file address, a network path, an address field of no media kind, an upload id outside a file field — is
// refused (13 №406: the owner's fal account would fetch whatever a caller names). The Спира checks the same rules
// on its side (src/engine/spira/models.ts falInputIssues); this check is the one that guards the spend.

/** A fal endpoint id: 2–6 path segments of letters, digits, ".", "_" and "-" (gateway/src/owner/fal-any.ts FAL_ENDPOINT). */
export const FAL_ENDPOINT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,5}$/;
/** A fal.any input at most (JSON, UTF-8): the gateway's own limit (FAL_ANY.maxInputBytes, 56 KB), so the app refuses first. */
export const MAX_FAL_INPUT_BYTES: number = FAL_ANY.maxInputBytes;
/**
 * The input fields that set how many files one run makes (num_images, num_outputs, n, batch_size…): a job delivers
 * one file, so they are 1 — asked, or by the endpoint's default (the gateway refuses either above 1).
 */
export const FAL_OUTPUT_COUNT: RegExp = FAL_ANY.outputCountPattern;
/**
 * Never in a fal input: control characters (tab, newline and CR are text), every format character (\p{Cf}: the
 * bidi controls, the zero-width characters U+200B–U+200D and U+2060–U+2064, the BOM, the invisible tag characters
 * U+E0000–U+E007F that can carry hidden instructions to a prompt-expanding model) and the line and paragraph
 * separators U+2028 / U+2029.
 */
export const FAL_UNSAFE = /(?![\t\n\r])[\p{Cc}\p{Cf}\u2028\u2029]/u;
const FAL_UNSAFE_ALL = new RegExp(FAL_UNSAFE.source, "gu");
/** A text without the characters FAL_UNSAFE names (for words shown from the gateway: titles, descriptions). */
export const falStrip = (s: string): string => s.replace(FAL_UNSAFE_ALL, "");
const FORMAT_ALL = /\p{Cf}/gu;
const FAL_FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_FAL_FIELDS = 128;
const MAX_FAL_DEPTH = 8;
/** Media one file field takes at most. */
const MAX_FAL_FILES = 16;
/** A value fal would fetch: a link of any scheme, a web, file, data or storage address, a network path (the Спира's ADDRESS, the gateway's LINK). */
const FAL_ADDRESS = /^\s*([a-z][a-z0-9+.-]*:\/\/|(https?|ftps?|file|data|blob|s3|gs|smb|wss?|javascript):|\/\/|\\\\)/i;
const FAL_TYPES: readonly string[] = ["string", "number", "integer", "boolean", "array", "object"];
/**
 * What an estimate gets in a file field (the gateway's estimate checks the input as a job's would, an upload id
 * in each file field, and never opens an upload): the media go up only after the yes, so the estimate has no
 * upload id yet. fal's units never count files (the gateway's falUnits), so the price is the same.
 */
export const FAL_ESTIMATE_STAND_IN: string = FAL_ANY.estimateStandIn;

export type FalMedia = "image" | "video" | "audio";
/** What a file field takes: one media kind, or "any" (the gateway names none: a picture, a video or a sound). */
export type FalFileMedia = FalMedia | "any";

/** One field of a fal endpoint's input (from the gateway's FalField, or a JSON Schema property), cleaned and bounded. */
export interface FalFieldSpec {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: { type?: string; enum?: unknown[] };
  default?: unknown;
  title?: string;
  description?: string;
  /** A file field: project media only, sent as uploads. */
  file?: FalFileMedia;
  /** Any other address field (a LoRA, a file of no media kind): never filled. */
  url?: true;
}

/** A fal endpoint's input schema as the app checks it. */
export interface FalSchemaSpec {
  endpointId: string;
  /** What it makes as cloud.generate's kind, when that is plain (a sound may be a voice, music or an effect: the call says). */
  kind?: string;
  /** What the gateway says it outputs (image, video, audio, 3d…), as it said it. */
  outputKind?: string;
  /** false: the gateway says it delivers no file it takes (outputKind null): a fal.any job on it is refused. */
  delivers?: false;
  title?: string;
  category?: string;
  /** By name, without a prototype (a field named «constructor» or «toString» is only a field when the endpoint has it). */
  fields: Record<string, FalFieldSpec>;
  required: string[];
}

/** The endpoint's own field of that name, or undefined (never an inherited property: «constructor», «__proto__»…). */
const fieldOf = (s: FalSchemaSpec, k: string): FalFieldSpec | undefined => (Object.hasOwn(s.fields, k) ? s.fields[k] : undefined);

const plain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const finiteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const primitiveValue = (v: unknown) => typeof v === "string" || typeof v === "boolean" || finiteNumber(v);
const cleanText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(FAL_UNSAFE_ALL, "").trim().slice(0, max);
  return t || undefined;
};

/** The media kind of a file field: the gateway's hint (x-gargona-file / x-fal-file), else fal's names (image_url, mask_url, video_urls, audio_url…). */
function falFileOf(name: string, v: Record<string, unknown>): FalMedia | undefined {
  const hint = v["x-gargona-file"] ?? v["x-fal-file"];
  if (hint === "image" || hint === "video" || hint === "audio") return hint;
  if (/(^|_)(image|mask)_urls?$/.test(name)) return "image";
  if (/(^|_)video_urls?$/.test(name)) return "video";
  if (/(^|_)audio_urls?$/.test(name)) return "audio";
  return undefined;
}

/**
 * What a fal endpoint makes as cloud.generate's kind, from the first of the gateway's words that says it
 * plainly (its kind, outputKind, then the category: text-to-image, image-to-video, text-to-speech, image-to-3d…).
 * A plain sound («audio», text-to-audio) says nothing: a voice, music or an effect is the call's kind.
 */
export function falKindOf(...words: unknown[]): string | undefined {
  for (const raw of words) {
    const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!v) continue;
    if (["image", "video", "voice", "music", "sfx", "3d"].includes(v)) return v;
    if (/(^|-)to-image$/.test(v)) return "image";
    if (/(^|-)to-video$/.test(v)) return "video";
    if (/(^|-)to-3d$/.test(v) || v === "model" || v === "mesh") return "3d";
    if (/(^|-)to-speech$/.test(v) || v === "speech" || v === "tts") return "voice";
    if (/(^|-)to-music$/.test(v)) return "music";
  }
  return undefined;
}

/** A field name the app keeps: fal's shape, never «__proto__». */
const keptName = (name: string) => FAL_FIELD_NAME.test(name) && name !== "__proto__";
const finiteOrNull = (v: unknown): number | undefined => (finiteNumber(v) ? v : undefined);

/**
 * One field of the gateway's schema (contract A5 FalField: type string | number | integer | boolean | enum | file |
 * files | object | array; min / max: a number's range, a text's length, the count of files or of a list; fileKind
 * image | video | audio, null for any of them) as the app checks it; null for a type the app does not know (the
 * field is then not taken at all).
 */
function falFieldOfGateway(v: Record<string, unknown>): FalFieldSpec | null {
  const min = finiteOrNull(v.min);
  const max = finiteOrNull(v.max);
  const f: FalFieldSpec = {};
  const kindOfFile = (): FalFileMedia => (v.fileKind === "image" || v.fileKind === "video" || v.fileKind === "audio" ? v.fileKind : "any");
  switch (v.type) {
    case "string":
      f.type = "string";
      if (min !== undefined) f.minLength = min;
      if (max !== undefined) f.maxLength = max;
      break;
    case "number":
    case "integer":
      f.type = v.type;
      if (min !== undefined) f.minimum = min;
      if (max !== undefined) f.maximum = max;
      break;
    case "boolean":
      f.type = "boolean";
      break;
    case "enum": {
      const values = Array.isArray(v.enum) ? v.enum.filter((x) => typeof x === "string" || finiteNumber(x)).slice(0, 256) : [];
      if (!values.length) return null;
      f.enum = values;
      if (values.every((x) => typeof x === "string")) f.type = "string";
      else if (values.every((x) => typeof x === "number")) f.type = "number";
      break;
    }
    case "file":
      f.type = "string";
      f.file = kindOfFile();
      break;
    case "files":
      f.type = "array";
      f.items = { type: "string" };
      f.file = kindOfFile();
      if (min !== undefined) f.minItems = min;
      if (max !== undefined) f.maxItems = max;
      break;
    case "object":
      f.type = "object";
      break;
    case "array":
      f.type = "array";
      if (min !== undefined) f.minItems = min;
      if (max !== undefined) f.maxItems = max;
      break;
    default:
      return null;
  }
  if (primitiveValue(v.default)) f.default = v.default;
  const description = cleanText(v.description, 400);
  if (description) f.description = description;
  return f;
}

/**
 * An endpoint's input schema from GET /v1/owner/fal/schema, cleaned and bounded: the gateway's contract A5 answer
 * {endpointId, inputs: FalField[], outputKind} (outputKind null: it delivers no file Gargona takes); else, as a
 * fallback, a JSON Schema object (its `input`, `inputSchema` or `schema`, or the answer itself). null when the
 * answer holds neither.
 */
export function falSchemaFrom(endpointId: string, body: unknown): FalSchemaSpec | null {
  if (!plain(body)) return null;
  const fields: Record<string, FalFieldSpec> = Object.create(null);
  const outputKind = cleanText(body.outputKind ?? body.output_kind, 32);
  const category = cleanText(body.category, 64);
  const kind = falKindOf(body.kind, outputKind, category);
  const title = cleanText(body.title, 120);
  const head = { endpointId, ...(kind ? { kind } : {}), ...(outputKind ? { outputKind } : {}), ...(title ? { title } : {}), ...(category ? { category } : {}) };
  if (Array.isArray(body.inputs)) {
    const required: string[] = [];
    for (const v of body.inputs.slice(0, MAX_FAL_FIELDS * 2)) {
      if (Object.keys(fields).length >= MAX_FAL_FIELDS) break;
      if (!plain(v) || typeof v.name !== "string" || !keptName(v.name) || Object.hasOwn(fields, v.name)) continue;
      const f = falFieldOfGateway(v);
      if (!f) continue;
      fields[v.name] = f;
      if (v.required === true) required.push(v.name);
    }
    const delivers = Object.hasOwn(body, "outputKind") && body.outputKind === null ? { delivers: false as const } : {};
    return { ...head, ...delivers, fields, required };
  }
  const input = plain(body.input) ? body.input : plain(body.inputSchema) ? body.inputSchema : plain(body.schema) ? body.schema : body;
  if (!plain(input.properties)) return null;
  for (const [name, v] of Object.entries(input.properties).slice(0, MAX_FAL_FIELDS)) {
    if (!keptName(name) || !plain(v)) continue;
    const f: FalFieldSpec = {};
    if (typeof v.type === "string" && FAL_TYPES.includes(v.type)) f.type = v.type as FalFieldSpec["type"];
    if (Array.isArray(v.enum)) f.enum = v.enum.filter(primitiveValue).slice(0, 256);
    for (const k of ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"] as const) if (finiteNumber(v[k])) f[k] = v[k] as number;
    if (plain(v.items)) {
      const it: { type?: string; enum?: unknown[] } = {};
      if (typeof v.items.type === "string" && FAL_TYPES.includes(v.items.type)) it.type = v.items.type;
      if (Array.isArray(v.items.enum)) it.enum = v.items.enum.filter(primitiveValue).slice(0, 256);
      f.items = it;
    }
    if (primitiveValue(v.default)) f.default = v.default;
    const title = cleanText(v.title, 120);
    if (title) f.title = title;
    const description = cleanText(v.description, 400);
    if (description) f.description = description;
    const stringy = f.type === undefined || f.type === "string" || f.type === "array";
    const file = stringy ? falFileOf(name, v) : undefined;
    if (file) f.file = file;
    // an address of no media kind (a LoRA, «file_url», format uri): never filled
    else if (stringy && (/(^|_)(urls?|uris?|links?|paths?|files?)$/i.test(name) || ["uri", "url", "uri-reference", "data-url", "binary"].includes(String(v.format)) || v["x-gargona-address"] === true)) f.url = true;
    fields[name] = f;
  }
  const required = Array.isArray(input.required) ? [...new Set(input.required.filter((x): x is string => typeof x === "string" && Object.hasOwn(fields, x)))] : [];
  return { ...head, fields, required };
}

/**
 * The schema as cloud.fal.schema answers it: a JSON Schema `input` (src/engine/spira/models.ts falSchemaOf reads
 * it: file fields carry x-gargona-file — image, video, audio, or "any" —, address fields format uri and
 * x-gargona-address), with the file and address fields named; runs: false when the endpoint delivers no file
 * Gargona takes.
 */
export function falSchemaOut(s: FalSchemaSpec) {
  const properties: Record<string, Record<string, unknown>> = {};
  for (const [k, f] of Object.entries(s.fields)) {
    const { file, url, ...rest } = f;
    properties[k] = { ...rest, ...(file ? { "x-gargona-file": file } : {}), ...(url ? { format: "uri", "x-gargona-address": true } : {}) };
  }
  const fileFields = Object.entries(s.fields)
    .filter(([, f]) => !!f.file)
    .map(([k, f]) => ({ field: k, media: f.file as FalFileMedia, list: f.type === "array" }));
  const addressFields = Object.entries(s.fields)
    .filter(([, f]) => !!f.url)
    .map(([k]) => k);
  return {
    endpointId: s.endpointId,
    ...(s.kind ? { kind: s.kind } : {}),
    ...(s.outputKind ? { outputKind: s.outputKind } : {}),
    ...(s.delivers === false ? { outputKind: null, runs: false } : {}),
    ...(s.title ? { title: s.title } : {}),
    ...(s.category ? { category: s.category } : {}),
    input: { type: "object", properties, required: s.required },
    fileFields,
    addressFields,
  };
}

/**
 * Why a fal input cannot be sent at all, whatever its endpoint (an invalid_params message), or null: not an
 * object, a field name that is not one, nested deeper than 8, text or a key with control or bidi characters,
 * a number that is not finite, more than 64 KB as JSON.
 */
export function falInputShapeProblem(input: unknown): string | null {
  if (!plain(input)) return "falInput is an object of the endpoint's fields (cloud_fal_schema lists them)";
  const keys = Object.keys(input);
  if (keys.length > MAX_FAL_FIELDS) return `falInput has ${keys.length} fields; an endpoint takes at most ${MAX_FAL_FIELDS}`;
  for (const k of keys) if (!FAL_FIELD_NAME.test(k)) return `falInput has a field named ${JSON.stringify(k.replace(FAL_UNSAFE_ALL, "?").slice(0, 64))}, which is no field name`;
  const walk = (v: unknown, at: string, depth: number): string | null => {
    if (depth > MAX_FAL_DEPTH) return `${at} is nested deeper than ${MAX_FAL_DEPTH} levels`;
    if (typeof v === "string") return FAL_UNSAFE.test(v) ? `${at} holds control or invisible characters (bidi, zero-width, tag, line separators)` : null;
    if (typeof v === "number") return Number.isFinite(v) ? null : `${at} is not a finite number`;
    if (typeof v === "boolean" || v === null) return null;
    if (Array.isArray(v)) {
      if (v.length > 256) return `${at} lists more than 256 values`;
      for (let i = 0; i < v.length; i++) {
        const p = walk(v[i], `${at}[${i}]`, depth + 1);
        if (p) return p;
      }
      return null;
    }
    if (plain(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (k.length > 128 || FAL_UNSAFE.test(k)) return `${at} has a key with control or invisible characters`;
        const p = walk(x, `${at}.${k}`, depth + 1);
        if (p) return p;
      }
      return null;
    }
    return `${at} is not JSON`;
  };
  const p = walk(input, "falInput", 0);
  if (p) return p;
  const bytes = Buffer.byteLength(JSON.stringify(input));
  if (bytes > MAX_FAL_INPUT_BYTES) return `falInput is ${Math.ceil(bytes / 1024)} KB as JSON; at most ${MAX_FAL_INPUT_BYTES / 1024} KB`;
  return null;
}

/** Whether some text of a value is an address (format characters removed first: an address behind a zero-width character is one too). */
const hasAddress = (v: unknown, depth = 0): boolean =>
  typeof v === "string"
    ? FAL_ADDRESS.test(v.replace(FORMAT_ALL, ""))
    : depth > MAX_FAL_DEPTH
      ? true
      : Array.isArray(v)
        ? v.some((x) => hasAddress(x, depth + 1))
        : plain(v)
          ? Object.values(v).some((x) => hasAddress(x, depth + 1))
          : false;
/** Whether some text of a value is an upload id (only a file field names an upload: the gateway would refuse it after the question). */
const hasUploadId = (v: unknown, depth = 0): boolean =>
  typeof v === "string" ? UPLOAD_ID.test(v.trim()) : depth > MAX_FAL_DEPTH ? true : Array.isArray(v) ? v.some((x) => hasUploadId(x, depth + 1)) : plain(v) ? Object.values(v).some((x) => hasUploadId(x, depth + 1)) : false;

/** Why one value does not fit its field (a message naming it, falInput.<field>), or null. */
function falValueProblem(name: string, f: FalFieldSpec, v: unknown): string | null {
  if (hasAddress(v)) return `${name} holds an address (a web, file or data address, a network path): Gargona never hands fal an address to fetch. Project media go in the endpoint's file fields`;
  if (hasUploadId(v)) return `${name} holds an upload id: only the endpoint's file fields take media (project media ids)`;
  const values = (e: unknown[]) =>
    e
      .map((x) => JSON.stringify(x))
      .join(", ")
      .slice(0, 300);
  const notIn = (x: unknown) => !!f.enum?.length && !f.enum.some((e) => e === x);
  const range = () => (f.minimum !== undefined && f.maximum !== undefined ? ` from ${f.minimum} to ${f.maximum}` : f.minimum !== undefined ? ` of at least ${f.minimum}` : f.maximum !== undefined ? ` of at most ${f.maximum}` : "");
  switch (f.type) {
    case "string":
      if (typeof v !== "string") return `${name} is text`;
      if (f.maxLength !== undefined && v.length > f.maxLength) return `${name} is at most ${f.maxLength} characters`;
      if (f.minLength !== undefined && v.length < f.minLength) return `${name} is at least ${f.minLength} characters`;
      return notIn(v) ? `${name} is one of ${values(f.enum!)}` : null;
    case "number":
    case "integer":
      if (!finiteNumber(v) || (f.type === "integer" && !Number.isInteger(v))) return `${name} is ${f.type === "integer" ? "a whole number" : "a number"}${range()}`;
      if ((f.minimum !== undefined && v < f.minimum) || (f.maximum !== undefined && v > f.maximum)) return `${name} is a number${range()}`;
      return notIn(v) ? `${name} is one of ${values(f.enum!)}` : null;
    case "boolean":
      return typeof v === "boolean" ? null : `${name} is true or false`;
    case "array": {
      if (!Array.isArray(v)) return `${name} is a list`;
      if (f.maxItems !== undefined && v.length > f.maxItems) return `${name} lists at most ${f.maxItems} values`;
      if (f.minItems !== undefined && v.length < f.minItems) return `${name} lists at least ${f.minItems} values`;
      const it = f.items?.type;
      for (const x of v) {
        if (!primitiveValue(x) && !plain(x)) return `${name} is a list of values`;
        if (it === "string" && typeof x !== "string") return `${name} is a list of texts`;
        if ((it === "number" || it === "integer") && (!finiteNumber(x) || (it === "integer" && !Number.isInteger(x)))) return `${name} is a list of numbers`;
        if (it === "boolean" && typeof x !== "boolean") return `${name} is a list of true or false`;
        if (it === "object" && !plain(x)) return `${name} is a list of objects`;
        if (f.items?.enum?.length && !f.items.enum.some((e) => e === x)) return `${name} lists values of ${values(f.items.enum)}`;
      }
      return null;
    }
    case "object":
      return plain(v) ? null : `${name} is an object`;
    default:
      return notIn(v) ? `${name} is one of ${values(f.enum!)}` : null;
  }
}

/**
 * The first problem of a fal input against its endpoint's schema, as an invalid_params message (null: it fits).
 * `required`: the endpoint's required fields must be there (cloud.generate); an estimate takes a partial input.
 * File fields hold project media ids here (falUploads checks their media); an address field is never filled.
 */
export function falInputProblem(s: FalSchemaSpec, input: Record<string, unknown>, o: { required: boolean }): string | null {
  for (const [k, v] of Object.entries(input)) {
    const f = fieldOf(s, k);
    const at = `falInput.${k}`;
    if (!f) return `${at} is not an input of ${s.endpointId} (cloud_fal_schema lists its fields)`;
    if (f.url) return `${at} is an address field of ${s.endpointId}: Gargona never hands fal an address to fetch, so it is not filled`;
    if (f.file) {
      const list = Array.isArray(v) ? v : [v];
      const most = f.type === "array" ? Math.min(MAX_FAL_FILES, f.maxItems ?? MAX_FAL_FILES) : 1;
      const least = f.type === "array" ? Math.max(1, f.minItems ?? 1) : 1;
      if (list.length < least || list.length > most || list.some((x) => typeof x !== "string" || !x.trim())) return `${at} takes ${most > 1 ? `${least > 1 ? `${least} to ${most}` : `up to ${most}`} project media ids` : "one project media id"} (editor_status lists them)`;
      if (new Set(list.map((x) => String(x).trim())).size !== list.length) return `${at} names the same medium twice`;
      continue;
    }
    const p = falValueProblem(at, f, v);
    if (p) return p;
    if (FAL_OUTPUT_COUNT.test(k) && typeof v === "number" && v > 1) return `${at} is 1: a Gargona job delivers one file (the gateway refuses more)`;
  }
  // an output count missing whose default is above 1 (falWithDefaults sets it to 1 when 1 is allowed)
  for (const [k, f] of Object.entries(s.fields))
    if (FAL_OUTPUT_COUNT.test(k) && input[k] === undefined && typeof f.default === "number" && f.default > 1) return `falInput.${k} is 1: ${s.endpointId} makes ${f.default} files by default, and a Gargona job delivers one`;
  if (o.required)
    for (const k of s.required) {
      const f = fieldOf(s, k);
      if (!f || input[k] !== undefined || f.default !== undefined) continue;
      if (f.url) return `${s.endpointId} needs an address in falInput.${k}, which Gargona never hands fal: it does not run from Gargona`;
      return `${s.endpointId} needs falInput.${k}${f.file ? ` (a project ${f.file === "any" ? "picture, video or sound" : `${f.file} medium`})` : ""}`;
    }
  return null;
}

/**
 * The input with the endpoint's defaults in its required fields that are missing (the gateway wants every
 * required field present, and fal itself would use that default): what is priced and what runs.
 */
export function falWithDefaults(s: FalSchemaSpec, input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  for (const k of s.required) {
    const f = fieldOf(s, k);
    if (f && !f.file && !f.url && f.default !== undefined && out[k] === undefined) out[k] = f.default;
  }
  // an output count the endpoint would set above 1 by its default is sent as 1 (a job delivers one file), when 1 is allowed
  for (const [k, f] of Object.entries(s.fields))
    if (FAL_OUTPUT_COUNT.test(k) && out[k] === undefined && typeof f.default === "number" && f.default > 1 && !falValueProblem(`falInput.${k}`, f, 1)) out[k] = 1;
  return out;
}

/**
 * Why the files of one job cannot travel from the owner's local gateway (input_too_large_local, before the price
 * and the question), or null: that gateway sends them inside the request — each up to CLOUD_UPLOADS.inlineMaxBytes
 * (5 MB) and all of one job's, the same file counted once, up to inlineMaxTotalBytes (20 MB). The gateway refuses
 * the same before anything is held; this only says it first.
 */
export function inlineUploadsProblem(uploads: readonly MediaUpload[]): string | null {
  const mb = (n: number) => `${(n / 1048576).toFixed(n % 1048576 ? 1 : 0)} MB`;
  const seen = new Map<string, number>();
  for (const u of uploads) {
    const name = path.basename(u.path).slice(0, 120);
    if (u.bytes > CLOUD_UPLOADS.inlineMaxBytes) return `input_too_large_local: ${u.field}: ${name} is ${mb(u.bytes)}; your local gateway sends files of up to ${mb(CLOUD_UPLOADS.inlineMaxBytes)} with a job. Nothing was started.`;
    seen.set(path.resolve(u.path).toLowerCase(), u.bytes);
  }
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  if (total > CLOUD_UPLOADS.inlineMaxTotalBytes) return `input_too_large_local: this job's files come to ${mb(total)}; your local gateway sends up to ${mb(CLOUD_UPLOADS.inlineMaxTotalBytes)} of files with one job. Nothing was started.`;
  return null;
}

/**
 * The input as the gateway takes it (contract A5: falInput with an upload id in each file field, a list for a
 * field of files), in the input's order — the same input gives the same JSON, so a resend under the same
 * Idempotency-Key is the same job. `ids`: the upload ids of each file field, in order. Fields the endpoint
 * lacks are left out (falInputProblem refused them before).
 */
export function falJobInput(s: FalSchemaSpec, input: Record<string, unknown>, ids: Readonly<Record<string, readonly string[]>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const f = fieldOf(s, k);
    if (!f) continue;
    if (!f.file) out[k] = v;
    else {
      const got = Object.hasOwn(ids, k) ? [...ids[k]] : [];
      out[k] = f.type === "array" ? got : got[0];
    }
  }
  return out;
}

/**
 * The input an estimate prices (POST /v1/owner/fal/estimate): each file field given — and each required one not
 * given yet — holds a stand-in upload id (FAL_ESTIMATE_STAND_IN-<n>: the media go up only after the yes, and fal's
 * price does not count files); everything else as it is.
 */
export function falEstimateInput(s: FalSchemaSpec, input: Record<string, unknown>): Record<string, unknown> {
  const standIns = (n: number) => Array.from({ length: Math.max(1, Math.min(n, MAX_FAL_FILES)) }, (_, i) => `${FAL_ESTIMATE_STAND_IN}-${i + 1}`);
  const ids: Record<string, string[]> = {};
  for (const [k, f] of Object.entries(s.fields)) {
    if (!f.file) continue;
    if (Object.hasOwn(input, k)) ids[k] = standIns(Array.isArray(input[k]) ? (input[k] as unknown[]).length : 1);
    else if (s.required.includes(k)) ids[k] = standIns(f.minItems ?? 1);
  }
  const out = falJobInput(s, input, ids);
  for (const k of s.required) {
    const f = fieldOf(s, k);
    if (f?.file && !Object.hasOwn(out, k)) out[k] = f.type === "array" ? ids[k] : ids[k][0];
  }
  return out;
}

/**
 * The uploads of a fal input's file fields, in the input's order: each value a media or asset id of the open
 * project — a path or an address is refused before the filesystem is touched (13 №390, №406) — of the field's
 * media kind (invalid_params) and within the size limit (input_too_large). `lists`: the fields that take a list
 * (the job carries their upload ids as a list, by the field's type, whatever shape the call gave).
 */
export function falUploads(engine: Engine, s: FalSchemaSpec, input: Record<string, unknown>): { ok: true; uploads: MediaUpload[]; lists: Set<string> } | { ok: false; refusal: string } {
  const uploads: MediaUpload[] = [];
  const lists = new Set<string>();
  for (const [k, v] of Object.entries(input)) {
    const f = fieldOf(s, k);
    if (!f?.file) continue;
    if (f.type === "array") lists.add(k);
    for (const raw of Array.isArray(v) ? v : [v]) {
      const value = String(raw).trim();
      const shown = value.replace(FAL_UNSAFE_ALL, "?").slice(0, 160);
      if (/[\\/]/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value))
        return { ok: false, refusal: `invalid_params: falInput.${k} takes a project media id, not a path or an address (${shown}): import the file into the project first (media_import) and pass its media id.` };
      const m = engine.project.media.find((x) => x.id === value || x.assetId === value);
      if (!m) return { ok: false, refusal: `invalid_params: falInput.${k} names ${shown}, which is no media or asset id of this project (editor_status lists them).` };
      const name = path.basename(m.path).slice(0, 120);
      const type = UPLOAD_TYPES[path.extname(m.path).toLowerCase()];
      if (!type || (f.file !== "any" && type.media !== f.file))
        return { ok: false, refusal: `invalid_params: falInput.${k} takes ${f.file === "any" ? `${mediaWords("image")}, ${mediaWords("video")} or ${mediaWords("audio")}` : mediaWords(f.file)}; ${name} is not one` };
      let bytes = 0;
      try {
        const st = fs.statSync(m.path);
        if (!st.isFile()) throw new Error("not a file");
        bytes = st.size;
      } catch {
        return { ok: false, refusal: `invalid_params: falInput.${k}: the file of ${m.id} is missing` };
      }
      if (!bytes) return { ok: false, refusal: `invalid_params: falInput.${k}: ${name} is empty` };
      if (bytes > MAX_UPLOAD_BYTES[type.media])
        return { ok: false, refusal: `input_too_large: falInput.${k}: ${name} is ${Math.ceil(bytes / 1048576)} MB; uploads take ${type.media === "image" ? "pictures" : type.media === "video" ? "videos" : "sounds"} up to ${MAX_UPLOAD_BYTES[type.media] / 1048576} MB` };
      uploads.push({ setting: k, field: `falInput.${k}`, path: m.path, mediaId: m.id, mime: type.mime, media: type.media, bytes });
    }
  }
  return { ok: true, uploads, lists };
}
