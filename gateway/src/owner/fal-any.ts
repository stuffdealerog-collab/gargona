/**
 * fal.any — any fal endpoint on the owner's own key, in the owner-local gateway only (contract A5, sprint 5a
 * part 3). fal ToS 4(b)(2) forbids exposing fal's API to end users: the normal gateway has neither these
 * routes (404) nor the model (unknown_model).
 *
 *   GET  /v1/owner/fal/models?q&category&status&cursor&limit≤50   fal's catalogue, cached 10 min per query
 *   GET  /v1/owner/fal/schema?endpointId=                          the endpoint's inputs and output kind, cached 1 h
 *   POST /v1/owner/fal/estimate { endpointId, input }              fal's own estimate → credits at creditUsd ×1
 *   POST /v1/jobs { model: "fal.any", params: { falEndpoint, falInput }, maxCredits }
 *
 * A job (jobs/service.ts createFalAny): the idempotency replay (before anything else that could change
 * between two tries) → without FAL_KEY 503 fal_not_configured → the endpoint id pattern and falInput (≤ 56 KB,
 * no control or invisible characters) → the prompt screen over every text of the input → region, cooldown → the
 * schema (an endpoint fal does not list: 404 fal_not_found): only the endpoint's own fields, values by their
 * types, enums and ranges, file fields = upload ids (resolved and screened as in part 2), no link or upload id
 * anywhere else, one file per run (num_images and its kin ≤ 1: a job delivers one file) → fal's price per
 * unit, the units counted from the input (not countable: 422 fal_unpriced), fal's estimate of them → credits
 * = ceil(total / creditUsd), no markup (the owner's own key) → the usual path: route (with the partner's
 * terms: Veo → google…), maxCredits → 409 before the hold, the pooled daily cap (№412), one idempotency key
 * = one job.
 *
 * Nothing here holds the key: the platform calls go through the fal adapter's closure (providers/fal.ts).
 */
import { FAL_ANY_MODEL, JobError, UPLOAD_ID, type FalAnyJobs, type FalAnyPlan, type FalAnyShaped } from "../jobs/service.ts";
import { cleanText, FalPlatformError, type FalModelPage, type FalPlatform, type FalUnitPrice } from "../providers/fal-platform.ts";
import { asObj } from "../providers/types.ts";
import type { ModelKind } from "../registry/types.ts";

export { FAL_ANY_MODEL };

/** A fal endpoint id: 2–6 path segments of letters, digits, ".", "_" and "-", each starting with a letter or digit. */
export const FAL_ENDPOINT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,5}$/;
/** The largest falInput (its JSON): under the 64 KB body of POST /v1/jobs, so the refusal names the field (not a bare 413). */
export const FAL_INPUT_MAX_BYTES = 56 * 1024;
export const FAL_LIST_TTL_MS = 10 * 60_000;
export const FAL_SCHEMA_TTL_MS = 60 * 60_000;
/** Entries each cache keeps (the oldest goes first). */
const CACHE_MAX = 200;

export type FalFieldType = "string" | "number" | "integer" | "boolean" | "enum" | "file" | "files" | "object" | "array";
export type FalFileKind = "image" | "video" | "audio";
export type FalOutputKind = "image" | "video" | "audio" | "3d";

/**
 * One input field of an endpoint (GET /v1/owner/fal/schema). min / max: the value's range for numbers, the
 * length for strings, the count for files and arrays; null when the schema sets none. exclusiveMin /
 * exclusiveMax (numbers only, present only when true): the value must be strictly above min / below max.
 * fileKind: what a file field takes (null: any of image, video, audio).
 */
export interface FalField {
  name: string;
  type: FalFieldType;
  required: boolean;
  default: unknown;
  enum: Array<string | number> | null;
  min: number | null;
  max: number | null;
  exclusiveMin?: true;
  exclusiveMax?: true;
  description: string | null;
  fileKind: FalFileKind | null;
}

export interface FalSchema {
  endpointId: string;
  inputs: FalField[];
  /** What the endpoint delivers, from its response schema; null: not a file the gateway delivers. */
  outputKind: FalOutputKind | null;
}

export interface FalEstimate {
  unitPriceUsd: number;
  unit: string;
  units: number;
  totalUsd: number;
  credits: number;
}

/** A field with the other shapes it accepts (anyOf / oneOf: one passing is enough); `any`: no type in the schema. */
export interface FalFieldRule extends FalField {
  alt: FalFieldRule[];
  any?: boolean;
}

export interface FalSchemaFull {
  schema: FalSchema;
  rules: ReadonlyMap<string, FalFieldRule>;
  category: string | null;
}

// ---- pure: the schema ------------------------------------------------------------------------------

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Fields fal fetches a file from. */
const FILE_FIELD = /(^|_)urls?$|^files?$/i;
const KIND_WORDS: ReadonlyArray<[FalFileKind, RegExp]> = [
  ["video", /video|clip|footage|movie/],
  ["audio", /audio|voice|speech|music|sound|song|vocal|wav|mp3/],
  ["image", /image|img|photo|picture|frame|mask|face|portrait|reference|style|logo|sketch|thumbnail|subject|character|garment|person/],
];

/** What a file field takes: by its name, else by its description; null when neither says. */
export function fileKindOf(name: string, description: string | null): FalFileKind | null {
  for (const source of [name.toLowerCase(), (description ?? "").toLowerCase()]) {
    for (const [kind, re] of KIND_WORDS) if (re.test(source)) return kind;
  }
  return null;
}

type Doc = Record<string, unknown>;

/** Follow local $refs ("#/components/schemas/X"); the outer description and default win over the target's. */
function deref(doc: Doc, node: unknown): Doc {
  let n = asObj(node);
  for (let i = 0; i < 16 && typeof n.$ref === "string"; i++) {
    const ref = n.$ref;
    if (!ref.startsWith("#/")) return {};
    let cur: unknown = doc;
    for (const part of ref.slice(2).split("/")) cur = asObj(cur)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
    const { $ref: _ref, ...outer } = n;
    n = { ...asObj(cur), ...outer };
  }
  return n;
}

/** deref, then allOf merged (properties and required joined, other keys first-wins). */
function flatten(doc: Doc, node: unknown, depth = 0): Doc {
  const n = deref(doc, node);
  if (!Array.isArray(n.allOf) || depth > 8) return n;
  const { allOf, ...rest } = n;
  const out: Doc = { ...rest };
  const props: Doc = { ...asObj(rest.properties) };
  const required = new Set<string>(Array.isArray(rest.required) ? rest.required.filter((x): x is string => typeof x === "string") : []);
  for (const part of allOf as unknown[]) {
    const p = flatten(doc, part, depth + 1);
    Object.assign(props, asObj(p.properties));
    if (Array.isArray(p.required)) for (const r of p.required) if (typeof r === "string") required.add(r);
    for (const [k, v] of Object.entries(p)) if (!(k in out) && k !== "properties" && k !== "required") out[k] = v;
  }
  if (Object.keys(props).length) out.properties = props;
  if (required.size) out.required = [...required];
  return out;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textOf = (v: unknown, max: number): string | null => (typeof v === "string" ? cleanText(v).trim().slice(0, max) || null : null);
/** A default the app can show: small JSON only. */
const smallDefault = (v: unknown): unknown => {
  if (v === undefined) return null;
  try {
    return JSON.stringify(v).length <= 2000 ? v : null;
  } catch {
    return null;
  }
};

/**
 * One end of a number's range. OpenAPI 3.0 flags the bound (`minimum` + `exclusiveMinimum: true`); 3.1 and
 * JSON Schema give the exclusive bound itself (`exclusiveMinimum: 0`). Both given: the stricter one.
 */
function boundOf(inclusive: unknown, exclusive: unknown, lower: boolean): { value: number | null; exclusive: boolean } {
  const inc = finite(inclusive);
  const exc = exclusive === true ? inc : finite(exclusive);
  if (exc === null) return { value: inc, exclusive: false };
  if (inc === null || exc === inc) return { value: exc, exclusive: true };
  return (lower ? exc > inc : exc < inc) ? { value: exc, exclusive: true } : { value: inc, exclusive: false };
}

function shapeRule(doc: Doc, name: string, s: Doc, outer: Doc): FalFieldRule {
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  const description = textOf(outer.description ?? s.description ?? outer.title ?? s.title, 300);
  const base: FalFieldRule = { name, type: "object", required: false, default: smallDefault(s.default), enum: null, min: null, max: null, description, fileKind: null, alt: [] };
  if (Array.isArray(s.enum) && s.enum.length && s.enum.every((v) => typeof v === "string" || typeof v === "number")) {
    return { ...base, type: "enum", enum: (s.enum as Array<string | number>).slice(0, 200) };
  }
  if (typeof s.const === "string" || typeof s.const === "number") return { ...base, type: "enum", enum: [s.const] };
  const fileNamed = FILE_FIELD.test(name);
  if (t === "string") {
    if (fileNamed || s.format === "uri" || s.format === "binary" || typeof s.contentMediaType === "string") return { ...base, type: "file", fileKind: fileKindOf(name, description) };
    return { ...base, type: "string", min: finite(s.minLength), max: finite(s.maxLength) };
  }
  if (t === "integer" || t === "number") {
    const lo = boundOf(s.minimum, s.exclusiveMinimum, true);
    const hi = boundOf(s.maximum, s.exclusiveMaximum, false);
    return { ...base, type: t, min: lo.value, max: hi.value, ...(lo.exclusive ? { exclusiveMin: true as const } : {}), ...(hi.exclusive ? { exclusiveMax: true as const } : {}) };
  }
  if (t === "boolean") return { ...base, type: "boolean" };
  if (t === "array") {
    const items = flatten(doc, s.items);
    const fileItems = items.type === "string" && (fileNamed || items.format === "uri" || items.format === "binary");
    return { ...base, type: fileItems ? "files" : "array", fileKind: fileItems ? fileKindOf(name, description) : null, min: finite(s.minItems), max: finite(s.maxItems) };
  }
  if (t === "object" || s.properties !== undefined) return { ...base, type: "object" };
  return { ...base, type: "object", any: true };
}

function fieldRule(doc: Doc, name: string, node: unknown, required: boolean): FalFieldRule {
  const n = flatten(doc, node);
  const variants = [...(Array.isArray(n.anyOf) ? n.anyOf : []), ...(Array.isArray(n.oneOf) ? n.oneOf : [])].map((v) => flatten(doc, v)).filter((v) => v.type !== "null");
  const own = n.type !== undefined || n.enum !== undefined || n.const !== undefined || n.properties !== undefined || n.items !== undefined;
  const shapes = own ? [n, ...variants] : variants.length ? variants : [n];
  const rules = shapes.map((s) => shapeRule(doc, name, s, n));
  // The presets an app shows first (image_size: an enum or a {width, height} object).
  const primary = rules.find((r) => r.type === "enum") ?? rules[0];
  return { ...primary, required, default: n.default !== undefined ? smallDefault(n.default) : primary.default, alt: rules.filter((r) => r !== primary) };
}

/** The input and output schemas of fal's per-endpoint OpenAPI document (the queue's submit and result paths). */
function ioSchemas(doc: Doc): { input: Doc | null; output: Doc | null } {
  let input: Doc | null = null;
  let output: Doc | null = null;
  const body = (op: unknown, where: "request" | "response"): unknown => {
    const o = asObj(op);
    const holder = where === "request" ? asObj(o.requestBody) : asObj(asObj(o.responses)["200"]);
    return asObj(asObj(holder.content)["application/json"]).schema;
  };
  for (const [p, item] of Object.entries(asObj(doc.paths))) {
    const it = asObj(item);
    if (!input && !p.includes("/requests/") && body(it.post, "request")) input = flatten(doc, body(it.post, "request"));
    if (!output && /\/requests\/\{[^}/]+\}$/.test(p) && body(it.get, "response")) output = flatten(doc, body(it.get, "response"));
  }
  const comps = asObj(asObj(doc.components).schemas);
  const named = (suffix: RegExp) => {
    const k = Object.keys(comps).find((x) => suffix.test(x));
    return k ? flatten(doc, comps[k]) : null;
  };
  return { input: input ?? named(/Input$/), output: output ?? named(/Output$/) };
}

/** The kind of file a response schema delivers. */
export function outputKindOf(output: Doc | null): FalOutputKind | null {
  const props = new Set(Object.keys(asObj(output?.properties)).map((k) => k.toLowerCase()));
  const has = (...keys: string[]) => keys.some((k) => props.has(k));
  if (has("video", "videos")) return "video";
  if (has("model_glb", "model_mesh", "model_file", "model_urls", "glb", "mesh")) return "3d";
  if (has("audio", "audio_file", "audio_url", "audios")) return "audio";
  if (has("images", "image")) return "image";
  return null;
}

/** fal's OpenAPI document of one endpoint → its input fields (in fal's order) and output kind. */
export function simplifySchema(openapi: unknown, endpointId: string): { schema: FalSchema; rules: Map<string, FalFieldRule> } {
  const doc = asObj(openapi);
  const { input, output } = ioSchemas(doc);
  const props = asObj(input?.properties);
  const required = new Set(Array.isArray(input?.required) ? input.required.filter((x): x is string => typeof x === "string") : []);
  const order = Array.isArray(input?.["x-fal-order-properties"]) ? (input["x-fal-order-properties"] as unknown[]).filter((x): x is string => typeof x === "string" && x in props) : [];
  const names = [...new Set([...order, ...Object.keys(props)])].filter((n) => FIELD_NAME.test(n)).slice(0, 200);
  const rules = new Map<string, FalFieldRule>();
  for (const name of names) rules.set(name, fieldRule(doc, name, props[name], required.has(name)));
  const inputs = [...rules.values()].map(({ alt: _alt, any: _any, ...f }) => f);
  return { schema: { endpointId, inputs, outputKind: outputKindOf(output) }, rules };
}

// ---- pure: the input --------------------------------------------------------------------------------

/**
 * Never in an input (the app's FAL_UNSAFE, src/main/cloud-inputs.ts): controls (but tab and line breaks), every
 * format character (\p{Cf}: the bidi controls, the zero-width characters U+200B–U+200D and U+2060–U+2064, the BOM,
 * the tag characters U+E0000–U+E007F that can carry hidden instructions to a prompt-expanding model) and the line
 * and paragraph separators U+2028 / U+2029.
 */
const UNSAFE_INPUT = /(?![\t\n\r])[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** A value fal could fetch: a link of any scheme or a data URI. */
const LINK = /^\s*(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/\S*|data:\S*)\s*$/;

const invalid = (field: string, message: string, extra: Record<string, unknown> = {}): never => {
  throw new JobError("invalid_params", message, { field, ...extra });
};

/**
 * The params of a fal.any job: exactly { falEndpoint, falInput }, the endpoint id's pattern, falInput a JSON
 * object of ≤ 56 KB without control or invisible characters (keys and values, at any depth). `text`: every
 * string of the input that is not an upload id, for the prompt screen.
 */
export function shapeFalParams(raw: unknown): FalAnyShaped {
  const p = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : invalid("params", "params must be an object");
  for (const k of Object.keys(p)) if (k !== "falEndpoint" && k !== "falInput") invalid(k, `${FAL_ANY_MODEL} takes falEndpoint and falInput only (${k} is not one of them)`);
  const endpoint = p.falEndpoint;
  if (typeof endpoint !== "string" || !FAL_ENDPOINT.test(endpoint)) invalid("falEndpoint", 'falEndpoint is a fal endpoint id ("fal-ai/flux/dev": 2–6 segments of letters, digits, ".", "_", "-")');
  const input = p.falInput;
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("falInput", "falInput must be a JSON object (the endpoint's input)");
  let json: string;
  try {
    json = JSON.stringify(input);
  } catch {
    return invalid("falInput", "falInput must be plain JSON");
  }
  if (Buffer.byteLength(json, "utf8") > FAL_INPUT_MAX_BYTES) invalid("falInput", `falInput is larger than ${FAL_INPUT_MAX_BYTES / 1024} KB`, { maxBytes: FAL_INPUT_MAX_BYTES });
  const texts: string[] = [];
  let nodes = 0;
  const walk = (v: unknown, path: string, depth: number): void => {
    if (++nodes > 20_000 || depth > 16) invalid("falInput", "falInput is nested too deeply or has too many values");
    if (typeof v === "string") {
      if (UNSAFE_INPUT.test(v)) invalid(path, `${path} holds control or invisible characters (bidi, zero-width, tag, line separators)`);
      if (!UPLOAD_ID.test(v)) texts.push(v);
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (UNSAFE_INPUT.test(k)) invalid(path, `${path} has a key with control or invisible characters`);
        walk(x, `${path}.${k}`, depth + 1);
      }
    }
  };
  walk(input, "falInput", 0);
  return { falEndpoint: endpoint as string, falInput: input as Record<string, unknown>, text: texts.join("\n") };
}

type Accept = { ok: true; ids: string[] } | { ok: false; why: string };

/** A nested value holds no link and no upload id (only top-level file fields resolve uploads). */
function nestedClean(v: unknown, depth = 0): boolean {
  if (typeof v === "string") return !UPLOAD_ID.test(v) && !LINK.test(v);
  if (depth > 16) return false;
  if (Array.isArray(v)) return v.every((x) => nestedClean(x, depth + 1));
  if (v && typeof v === "object") return Object.values(v).every((x) => nestedClean(x, depth + 1));
  return true;
}

function acceptOne(r: FalFieldRule, v: unknown): Accept {
  const no = (why: string): Accept => ({ ok: false, why });
  const yes: Accept = { ok: true, ids: [] };
  const range = (n: number, what: string): Accept | null => {
    if (r.min !== null && (n < r.min || (r.exclusiveMin === true && n === r.min))) return no(r.exclusiveMin ? `${what} must be above ${r.min}` : `${what} is below ${r.min}`);
    if (r.max !== null && (n > r.max || (r.exclusiveMax === true && n === r.max))) return no(r.exclusiveMax ? `${what} must be below ${r.max}` : `${what} is above ${r.max}`);
    return null;
  };
  if (r.any) return nestedClean(v) ? yes : no("links and upload ids go into top-level file fields only");
  switch (r.type) {
    case "string":
      if (typeof v !== "string") return no("must be a string");
      if (UPLOAD_ID.test(v.trim())) return no("is a text field: an upload id goes into a file field");
      if (LINK.test(v)) return no("is a text field: links are not taken (upload the file and use a file field)");
      return range(v.length, "its length") ?? yes;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) return no("must be a number");
      return range(v, "the value") ?? yes;
    case "integer":
      if (typeof v !== "number" || !Number.isSafeInteger(v)) return no("must be an integer");
      return range(v, "the value") ?? yes;
    case "boolean":
      return typeof v === "boolean" ? yes : no("must be true or false");
    case "enum":
      return (typeof v === "string" || typeof v === "number") && r.enum!.includes(v) ? yes : no(`must be one of ${r.enum!.slice(0, 20).join(", ")}`);
    case "file":
      return typeof v === "string" && UPLOAD_ID.test(v) ? { ok: true, ids: [v] } : no("is a file field: it takes an upload id (upl_…) from POST /v1/uploads");
    case "files": {
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && UPLOAD_ID.test(x))) return no("is a list of files: upload ids (upl_…) from POST /v1/uploads");
      const max = Math.min(r.max ?? 16, 16);
      if (v.length > max) return no(`takes up to ${max} files`);
      if (r.min !== null && v.length < r.min) return no(`takes at least ${r.min} files`);
      if (new Set(v).size !== v.length) return no("lists an upload twice");
      return { ok: true, ids: [...(v as string[])] };
    }
    case "array":
      if (!Array.isArray(v)) return no("must be a list");
      return range(v.length, "its length") ?? (nestedClean(v) ? yes : no("links and upload ids go into top-level file fields only"));
    case "object":
      if (!v || typeof v !== "object" || Array.isArray(v)) return no("must be an object");
      return nestedClean(v) ? yes : no("links and upload ids go into top-level file fields only");
  }
}

export interface FalFileRef {
  field: string;
  ids: string[];
  fileKind: FalFileKind | null;
}

/** Fields that set how many files one run makes: a job delivers one, so checkFalInput refuses more. */
export const OUTPUT_COUNT = /^(?:num_(?:images|outputs|videos|samples|generations|variations|results|audios|songs|tracks|clips)|n|batch_size|number_of_images)$/;
/** Names of integers that may multiply what fal bills: falUnits prices them only when it counts them. */
const COUNT_LIKE = /^(?:num_\w+|n|batch_size|num_samples)$/;
/** Count-like names that never multiply the units: a sampler's steps. */
const NOT_A_COUNT = /^num_\w*steps$/;

/** A count as a number: an integer, or digits in a string (fal's enums of "1".."4"); null otherwise. */
const countValue = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d{1,4}$/.test(v.trim())) return Number(v.trim());
  return null;
};

/**
 * falInput against the endpoint's schema: only its fields (an unknown one → 400 naming it), the required
 * ones present, each value of its type (any one of the field's shapes), file fields = upload ids; no
 * sync_mode (results are fetched once from fal's storage, never carried in the job row); one file per run
 * (a job delivers one file: num_images and its kin — asked, or by the schema's default — at most 1, else
 * fal would bill files never delivered).
 */
export function checkFalInput(rules: ReadonlyMap<string, FalFieldRule>, input: Record<string, unknown>, endpointId: string): { files: FalFileRef[] } {
  const files: FalFileRef[] = [];
  for (const [k, v] of Object.entries(input)) {
    const rule = rules.get(k);
    const field = `falInput.${k}`;
    if (!rule) return invalid(field, `${endpointId} has no input ${k}`, { endpointId });
    if (k === "sync_mode" && v === true) invalid(field, "sync_mode is not taken: the result is fetched once from fal's storage");
    let why = "";
    let ids: string[] | null = null;
    for (const r of [rule, ...rule.alt]) {
      const a = acceptOne(r, v);
      if (a.ok) {
        ids = a.ids;
        break;
      }
      why ||= a.why;
    }
    if (!ids) return invalid(field, `${k} ${why}`, { endpointId });
    if (ids.length) files.push({ field: k, ids, fileKind: rule.fileKind });
  }
  for (const r of rules.values()) if (r.required && !Object.hasOwn(input, r.name)) invalid(`falInput.${r.name}`, `${endpointId} needs ${r.name}`, { endpointId });
  for (const r of rules.values()) {
    if (!OUTPUT_COUNT.test(r.name)) continue;
    const n = countValue(Object.hasOwn(input, r.name) ? input[r.name] : r.default);
    if (n !== null && n > 1) {
      invalid(`falInput.${r.name}`, `${r.name}: a job delivers one file, so set ${r.name} to 1${Object.hasOwn(input, r.name) ? "" : ` (the endpoint makes ${n} by default)`}`, { endpointId, max: 1 });
    }
  }
  return { files };
}

// ---- pure: units, kind, partner ---------------------------------------------------------------------

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
/** fal's image_size presets (their pixel sizes). */
const SIZE_PRESETS: Readonly<Record<string, readonly [number, number]>> = {
  square_hd: [1024, 1024],
  square: [512, 512],
  portrait_4_3: [768, 1024],
  portrait_16_9: [576, 1024],
  landscape_4_3: [1024, 768],
  landscape_16_9: [1024, 576],
};

const asSeconds = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "string" && /^\d{1,4}(\.\d{1,3})?s?$/.test(v.trim())) return Number.parseFloat(v);
  return null;
};

/**
 * How many of fal's units a job of this input is, or null when the input does not say (compute seconds,
 * tokens: fal bills what the run takes — such endpoints are refused, a price must be known before the run).
 * Megapixels as in registry/price.ts: 2^20 pixels, each image rounded up; seconds rounded up; minutes begun.
 * Never a guess below fal's bill (README decision 92): megapixels need a size (image_size, or width and
 * height, from the input or the schema's default) — an edit or upscale endpoint whose output follows its
 * input image is unpriced; every unit is × the files of the run (OUTPUT_COUNT, the product of all of them);
 * any other count-like integer (num_variants, num_speakers…) above 1 makes the input unpriced; num_frames is
 * a length: the time units count it, other units are priced only at or below the endpoint's default.
 */
export function falUnits(unitRaw: string, input: Record<string, unknown>, rules: ReadonlyMap<string, Pick<FalField, "default">>): number | null {
  const unit = unitRaw.toLowerCase().trim();
  if (/compute|gpu|inference|processing|token/.test(unit)) return null;
  const val = (name: string): unknown => (Object.hasOwn(input, name) ? input[name] : (rules.get(name)?.default ?? undefined));
  const timed = /second|minute/.test(unit);
  let count = 1;
  for (const name of new Set([...rules.keys(), ...Object.keys(input)])) {
    if ((!COUNT_LIKE.test(name) && !OUTPUT_COUNT.test(name)) || NOT_A_COUNT.test(name)) continue;
    if (name === "num_frames") {
      if (timed || !Object.hasOwn(input, name)) continue;
      const asked = countValue(input[name]);
      const usual = countValue(rules.get(name)?.default);
      if (asked === null || usual === null || asked > usual) return null;
      continue;
    }
    const n = countValue(val(name));
    if (n === null) continue;
    if (OUTPUT_COUNT.test(name)) {
      if (!Number.isSafeInteger(n) || n < 1) return null;
      count *= n;
    } else if (n > 1) return null;
  }
  const seconds = (): number | null => {
    for (const k of ["duration", "duration_seconds", "seconds", "video_length"]) {
      const s = asSeconds(val(k));
      if (s !== null) return s;
    }
    for (const k of ["music_length_ms", "duration_ms"]) {
      const ms = val(k);
      if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) return ms / 1000;
    }
    const frames = val("num_frames");
    const fps = val("frames_per_second") ?? val("fps");
    if (typeof frames === "number" && frames > 0) return frames / (typeof fps === "number" && fps > 0 ? fps : 24);
    return null;
  };
  if (/megapixel/.test(unit)) {
    const size = val("image_size");
    const so = asObj(size);
    const wh: readonly [number, number] | null =
      typeof so.width === "number" && typeof so.height === "number"
        ? [so.width, so.height]
        : typeof size === "string" && SIZE_PRESETS[size]
          ? SIZE_PRESETS[size]
          : typeof size === "string" && /^\d{2,5}[x×*]\d{2,5}$/i.test(size.trim())
            ? (size.trim().split(/[x×*]/i).map(Number) as unknown as readonly [number, number])
            : size === undefined && typeof val("width") === "number" && typeof val("height") === "number"
            ? [val("width") as number, val("height") as number]
            : null;
    // No size (an edit or upscale follows its input image; a preset fal names but we do not know): unpriced.
    if (!wh || !(wh[0] > 0) || !(wh[1] > 0)) return null;
    return Math.ceil(round6((wh[0] * wh[1]) / 1048576)) * count;
  }
  if (/char/.test(unit)) {
    const t = ["text", "prompt", "input", "script", "lyrics"].map((k) => input[k]).find((x): x is string => typeof x === "string");
    if (t === undefined) return null;
    return round6((t.length * count) / (/1000|1k|thousand/.test(unit) ? 1000 : 1));
  }
  if (/minute/.test(unit)) {
    const s = seconds();
    return s === null ? null : Math.ceil(round6(s / 60)) * count;
  }
  if (/second/.test(unit)) {
    const s = seconds();
    return s === null ? null : Math.ceil(round6(s)) * count;
  }
  if (/image/.test(unit)) return count;
  if (/^(?:units?|requests?|calls?|runs?|generations?|videos?|clips?|audios?|songs?|tracks?|models?|meshes?|3d models?|outputs?|jobs?)$/.test(unit)) return count;
  return null;
}

/** The job's kind (contract A1) from the endpoint's output and category; null: not a file we deliver. */
export function falJobKind(outputKind: FalOutputKind | null, category: string | null, endpointId: string): ModelKind | null {
  if (outputKind !== "audio") return outputKind;
  const about = `${category ?? ""} ${endpointId}`.toLowerCase();
  if (/speech|tts|voice/.test(about)) return "voice";
  if (/music|song/.test(about)) return "music";
  return "sfx";
}

/** Partner models on fal (their owner's terms and snapshot apply too, as for the registry's models). */
const PARTNERS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:fal-ai\/)?(?:veo|nano-banana|imagen|gemini|lyria)|^google\//, "google"],
  [/^(?:fal-ai\/)?kling/, "kling"],
  [/^(?:fal-ai\/)?(?:minimax|hailuo)/, "minimax"],
  [/^(?:fal-ai\/)?(?:openai|gpt-image|sora)|^openai\//, "openai"],
  [/^(?:fal-ai\/)?elevenlabs/, "elevenlabs"],
];

export function falOwnerTerms(endpointId: string): string | null {
  const id = endpointId.toLowerCase();
  return PARTNERS.find(([re]) => re.test(id))?.[1] ?? null;
}

/** Credits of fal's price at creditUsd ×1 (the owner's own key: no markup), at least 1. */
export function falCredits(totalUsd: number, creditUsd: number): number {
  return Math.max(1, Math.ceil(round6(totalUsd / creditUsd)));
}

// ---- the service ------------------------------------------------------------------------------------

export interface FalAnyServiceDeps {
  platform: FalPlatform;
  creditUsd: number;
  now?: () => number;
}

/** A cache of answers with a lifetime, the oldest entry dropped past CACHE_MAX; one fetch per key at a time. */
class TtlCache<T> {
  private readonly items = new Map<string, { at: number; value: T }>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  constructor(ttlMs: number, now: () => number) {
    this.ttlMs = ttlMs;
    this.now = now;
  }
  async get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.items.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    let p = this.inflight.get(key);
    if (!p) {
      p = load()
        .then((value) => {
          this.items.delete(key);
          this.items.set(key, { at: this.now(), value });
          while (this.items.size > CACHE_MAX) this.items.delete(this.items.keys().next().value!);
          return value;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }
}

const CATEGORY = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CURSOR = /^[\x21-\x7e]{1,1000}$/;

export class FalAnyService implements FalAnyJobs {
  private readonly d: FalAnyServiceDeps;
  private readonly lists: TtlCache<FalModelPage>;
  private readonly schemas: TtlCache<FalSchemaFull | null>;
  private readonly prices: TtlCache<FalUnitPrice | null>;

  constructor(deps: FalAnyServiceDeps) {
    this.d = deps;
    const now = deps.now ?? Date.now;
    this.lists = new TtlCache(FAL_LIST_TTL_MS, now);
    this.schemas = new TtlCache(FAL_SCHEMA_TTL_MS, now);
    this.prices = new TtlCache(FAL_SCHEMA_TTL_MS, now);
  }

  /** GET /v1/owner/fal/models: fal's catalogue page for this query (cached 10 min). */
  async models(q: { q?: string; category?: string; status?: string; cursor?: string; limit?: string | number }): Promise<FalModelPage> {
    const query = q.q?.trim() || undefined;
    if (query !== undefined && (query.length > 200 || UNSAFE_INPUT.test(query))) invalid("q", "q is a search text of up to 200 characters");
    if (q.category !== undefined && q.category !== "" && !CATEGORY.test(q.category)) invalid("category", 'category is a fal category ("text-to-image", "image-to-video"…)');
    if (q.status !== undefined && q.status !== "" && q.status !== "active" && q.status !== "deprecated") invalid("status", "status is active or deprecated");
    if (q.cursor !== undefined && q.cursor !== "" && !CURSOR.test(q.cursor)) invalid("cursor", "cursor is the nextCursor of the previous page");
    const limit = q.limit === undefined || q.limit === "" ? 20 : Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) invalid("limit", "limit is an integer 1..50");
    const norm = {
      q: query,
      category: q.category || undefined,
      status: (q.status || undefined) as "active" | "deprecated" | undefined,
      cursor: q.cursor || undefined,
      limit,
    };
    return this.lists.get(JSON.stringify(norm), () => this.d.platform.listModels(norm));
  }

  /** The endpoint's schema with its rules (cached 1 h); null when fal does not list it. */
  private async full(endpointId: string): Promise<FalSchemaFull | null> {
    return this.schemas.get(endpointId, async () => {
      const found = await this.d.platform.findModel(endpointId);
      if (!found) return null;
      const { schema, rules } = simplifySchema(found.openapi, endpointId);
      return { schema, rules, category: found.entry.category };
    });
  }

  /** GET /v1/owner/fal/schema. */
  async schema(endpointId: string): Promise<FalSchema> {
    if (!FAL_ENDPOINT.test(endpointId)) invalid("endpointId", 'endpointId is a fal endpoint id ("fal-ai/flux/dev")');
    const s = await this.full(endpointId);
    if (!s) throw new FalPlatformError("not_found", `fal does not list ${endpointId}`);
    return s.schema;
  }

  /** fal's price of this input: its price per unit, the units of the input, fal's estimate of them. */
  private async priceOf(endpointId: string, input: Record<string, unknown>, s: FalSchemaFull): Promise<FalEstimate> {
    const price = await this.prices.get(endpointId, () => this.d.platform.unitPrice(endpointId));
    if (!price) throw new JobError("fal_unpriced", `fal lists no price for ${endpointId}: nothing is started without a price`, { endpointId });
    if (price.currency.toUpperCase() !== "USD") throw new JobError("fal_unpriced", `fal prices ${endpointId} in ${price.currency}, not USD`, { endpointId, currency: price.currency });
    const units = falUnits(price.unit, input, s.rules);
    if (units === null || !(units > 0)) {
      throw new JobError("fal_unpriced", `fal bills ${endpointId} per ${price.unit}: how many the run takes is not known before it, so it is not started`, { endpointId, unit: price.unit });
    }
    const est = await this.d.platform.estimate(endpointId, units);
    if (est.currency.toUpperCase() !== "USD") throw new JobError("fal_unpriced", `fal's estimate is in ${est.currency}, not USD`, { endpointId });
    return { unitPriceUsd: price.unitPriceUsd, unit: price.unit, units, totalUsd: est.totalUsd, credits: falCredits(est.totalUsd, this.d.creditUsd) };
  }

  /**
   * POST /v1/owner/fal/estimate: the input is checked as a job's would be, but its uploads are never opened —
   * contract A5 (cloud-head.ts FAL_ANY.estimateStandIn): a file field may hold any id of the upload pattern (the
   * app's stand-ins before its media go up), and input files are never units of fal's price (falUnits), so the
   * estimate is the job's price.
   */
  async estimate(endpointId: unknown, input: unknown): Promise<FalEstimate> {
    // Refusals name the estimate's own fields: endpointId and input.
    const renamed = (e: unknown): unknown => {
      if (!(e instanceof JobError) || typeof e.details.field !== "string") return e;
      const field = e.details.field.replace(/^falEndpoint$/, "endpointId").replace(/^falInput/, "input");
      return new JobError(e.code, e.message.replace(/\bfalEndpoint\b/g, "endpointId").replace(/\bfalInput\b/g, "input"), { ...e.details, field });
    };
    let shaped: FalAnyShaped;
    try {
      shaped = this.shape({ falEndpoint: endpointId, falInput: input ?? {} });
    } catch (e) {
      throw renamed(e);
    }
    const s = await this.full(shaped.falEndpoint);
    if (!s) throw new FalPlatformError("not_found", `fal does not list ${shaped.falEndpoint}`);
    try {
      checkFalInput(s.rules, shaped.falInput, shaped.falEndpoint);
    } catch (e) {
      throw renamed(e);
    }
    return this.priceOf(shaped.falEndpoint, shaped.falInput, s);
  }

  // ----- FalAnyJobs (jobs/service.ts) ----------------------------------------------------------

  shape(raw: unknown): FalAnyShaped {
    return shapeFalParams(raw);
  }

  async prepare(p: FalAnyShaped): Promise<FalAnyPlan> {
    const notListed = () => new JobError("fal_not_found", `fal does not list ${p.falEndpoint}`, { field: "falEndpoint", endpointId: p.falEndpoint });
    try {
      const s = await this.full(p.falEndpoint);
      if (!s) throw notListed();
      const { files } = checkFalInput(s.rules, p.falInput, p.falEndpoint);
      const kind = falJobKind(s.schema.outputKind, s.category, p.falEndpoint);
      if (!kind) invalid("falEndpoint", `${p.falEndpoint} delivers no file the gateway takes (image, video, audio or a 3D model)`, { endpointId: p.falEndpoint });
      const price = await this.priceOf(p.falEndpoint, p.falInput, s);
      return { endpointId: p.falEndpoint, kind: kind!, credits: price.credits, totalUsd: price.totalUsd, ownerTerms: falOwnerTerms(p.falEndpoint), files, units: price.units, unit: price.unit };
    } catch (e) {
      if (!(e instanceof FalPlatformError)) throw e;
      if (e.code === "not_found") throw notListed();
      // fal refused the owner's key (401 / 403): the same code as no key at all.
      if (e.code === "not_configured") throw new JobError("fal_not_configured", e.message, { endpointId: p.falEndpoint });
      throw new JobError("fal_unavailable", e.message, { reason: e.code, endpointId: p.falEndpoint });
    }
  }
}
