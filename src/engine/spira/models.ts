// The generation Узлы of every model (sprint 5a «Спира»; note 15 §4.2, §4.3, §8): access to all models.
//
//   gen:<model>  one Узел type per model of the gateway's catalogue (cloud.models), version 1, built from the
//                catalogue at check and at run time: its params are the model's own inputs (note 15 §4.3,
//                «основные» first, then «все»), its ports the media it takes (image, endImage, refs, audio,
//                video) and the medium it makes (image, video, audio, 3d). Its price is cloud.quote with the
//                Узел's params: per second or per minute with no length given, the upper bound is the
//                longest length; per 1K characters, the text's length (the longest text while it is not
//                known). The run is one cloud.generate with those params, the media as project media ids,
//                the instance's idempotency key and maxCredits = its reserve.
//   fal.any      «Любая модель fal», the owner's local mode only: an endpoint id and an input object checked
//                against the endpoint's schema (cloud.fal.schema) at the check and again right before the
//                call; its file fields are ports (project media only, never a path or an address); its price
//                is cloud.fal.estimate; the run is one cloud.generate with falEndpoint and falInput.
//
// lookupDef also builds head.task per Узел from the snapshot's heads (head-node.ts) and gives the Claude Узлы'
// paid twins while the snapshot says the cloud brain takes Claude's steps (claude-nodes.ts claudePaidDef).
//
// The catalogue is a snapshot (SpiraCatalog): validateGraph is synchronous, so the executor and the spira.*
// commands load it first (loadCatalog). A model that left the catalogue is the issue model_unknown: a Спира
// with it still saves, but never runs (refused at the check, before any reserve or job). Without a
// catalogue at all (no cloud, offline) model Узлы are not checked by name, and have no price: nothing runs.
import { canonical } from "./graph";
import { claudePaidDef } from "./claude-nodes";
import { HEAD_LABEL, HEAD_TYPE, headLabelOf, headNodeDef } from "./head-node";
import { GEN_KIND, GEN_MAX_SECONDS, LINE_UNSAFE, UNSAFE_CHARS, generateAndWait, hasInput, nodeDef, nodeVersions, p, refusalCode, sha } from "./nodes";
import type { SpiraLang } from "./texts";
import type { CostExtra, FalField, FalSchema, GraphNode, Item, NodeDef, NodeResult, NodeRunCtx, ParamSpec, PortSpec, PortType, SpiraCatalog, SpiraMethod, SpiraModelInput, SpiraModelView, SpiraQuote } from "./types";

export const MODEL_TYPE_PREFIX = "gen:";
export const FAL_TYPE = "fal.any";
/** A gateway model id (gateway registry/load.ts ID, with room for other gateways' ids). */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
/** A fal endpoint id: owner/name[/sub…] (fal-ai/flux/dev), 2–6 segments of up to 100 characters (the gateway's FAL_ANY.endpointPattern, the app's FAL_ENDPOINT). */
export const FAL_ENDPOINT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){1,5}$/;
/** What cloud.generate makes. */
export const GEN_KINDS = ["image", "video", "voice", "music", "sfx", "3d"] as const;
/** Models the catalogue keeps at most (the gateway lists about 60). */
export const MAX_MODELS = 500;
/** fal endpoints one catalogue snapshot holds (one per fal.any Узел of a Спира at most). */
export const MAX_FAL_SCHEMAS = 64;
const MAX_FAL_FIELDS = 64;
/**
 * The input fields that set how many files one run makes (the gateway's FAL_ANY.outputCountPattern, the app's
 * FAL_OUTPUT_COUNT; test/spira-nodes.mjs checks they are the same): a job delivers one file, so they are 1.
 */
export const FAL_OUTPUT_COUNT = /^(?:num_(?:images|outputs|videos|samples|generations|variations|results|audios|songs|tracks|clips)|n|batch_size|number_of_images)$/;
/** A fal.any input object at most (canonical JSON). */
export const MAX_FAL_INPUT_BYTES = 16 * 1024;
const PROMPT_MAX = 4000;
const NEGATIVE_MAX = 2000;
const TEXT_MAX = 8000;
const SEED_MAX = 2147483647;
const ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const SETTING_VALUE = /^[A-Za-z0-9:._ -]{1,32}$/;
const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A stand-in for a medium the estimate does not know yet (an input from another Узел): it only says «there is one». */
const PENDING_MEDIA = "spira-pending";
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** One safe line from an outside text (a model's title, the gateway's price line). */
const clean = (v: unknown, max: number): string =>
  typeof v === "string"
    ? v
        .replace(new RegExp(UNSAFE_CHARS.source, "gu"), "")
        .replace(new RegExp(LINE_UNSAFE.source, "g"), " ")
        .trim()
        .slice(0, max)
    : "";

/** The media a model may take, as ports (refs: a list of pictures, videos or sounds). */
const MEDIA_PORTS: Readonly<Record<string, { type: PortType; list?: boolean }>> = { image: { type: "image" }, endImage: { type: "image" }, refs: { type: "media", list: true }, audio: { type: "audio" }, video: { type: "video" } };
/** The settings that become params (in the gateway's input names), the media ones are ports. */
const SETTINGS = ["prompt", "negative", "durationSec", "aspect", "resolution", "quality", "seed", "generateAudio", "numImages", "voice", "language", "instrumental"] as const;
/** Note 15 §4.3 «Общие»: the main params of a generation Узел (a voice model's voice too); the rest are «все». */
const MAIN = ["prompt", "negative", "durationSec", "resolution", "aspect", "seed", "generateAudio"];
/** What an older gateway's model (a view without `inputs`) takes: prompt, negative, length, aspect and seed. */
const CLASSIC = ["prompt", "negative", "durationSec", "aspect", "seed"];

/** The output port's type for a generation kind. */
export const portTypeOfKind = (kind: string | undefined): PortType => (kind === "image" ? "image" : kind === "video" ? "video" : kind === "3d" ? "3d" : kind === "voice" || kind === "music" || kind === "sfx" ? "audio" : "media");

// ------------------------------------------------------------------ the catalogue

function inputOf(v: unknown): SpiraModelInput {
  const o = isObj(v) ? v : {};
  const s: SpiraModelInput = {};
  if (finite(o.min) !== undefined) s.min = o.min as number;
  if (finite(o.max) !== undefined) s.max = o.max as number;
  if (Array.isArray(o.values)) s.values = o.values.filter((x) => (typeof x === "string" && x.length <= 64 && !UNSAFE_CHARS.test(x)) || finite(x) !== undefined).slice(0, 200) as (string | number)[];
  if (typeof o.default === "string" || typeof o.default === "boolean" || finite(o.default) !== undefined) s.default = o.default;
  if (o.required === true) s.required = true;
  if (o.free === true) s.free = true;
  return s;
}

/** A model of cloud.models, cleaned: only what a Узел needs, every text one safe line. null: not a model a Спира can use. */
export function modelViewOf(m: unknown): SpiraModelView | null {
  if (!isObj(m) || typeof m.model !== "string" || !MODEL_ID.test(m.model) || !(GEN_KINDS as readonly string[]).includes(String(m.kind))) return null;
  const flags = isObj(m.flags) ? m.flags : {};
  const price = isObj(m.price) ? m.price : {};
  const credits = finite(price.credits) ?? finite(m.credits);
  const v: SpiraModelView = { model: m.model, kind: String(m.kind), title: clean(m.title, 120) || clean(m.label, 120) || m.model };
  if (credits !== undefined && credits >= 0) v.credits = credits;
  const line = clean(m.priceLine, 200);
  if (line) v.priceLine = line;
  if (isObj(m.pricing) && typeof m.pricing.unit === "string") v.pricing = { unit: m.pricing.unit.slice(0, 16) };
  if (isObj(m.inputs)) {
    const inputs: Record<string, SpiraModelInput> = {};
    for (const [k, x] of Object.entries(m.inputs).slice(0, 64)) if (x !== false && x !== null && x !== undefined && FIELD_NAME.test(k)) inputs[k] = inputOf(x);
    v.inputs = inputs;
  }
  const maxDur = finite(m.maxDurationSec);
  if (maxDur !== undefined && maxDur > 0) v.maxDurationSec = maxDur;
  const perSec = finite(m.creditsPerSecond) ?? (isObj(m.pricing) ? finite(m.pricing.perSecond) : undefined);
  if (perSec !== undefined && perSec > 0) v.creditsPerSecond = perSec;
  if (m.unverified === true || flags.unverified === true) v.unverified = true;
  const retire = m.retireAt ?? flags.retireAt;
  if (typeof retire === "string" && retire) v.retireAt = clean(retire, 32);
  if (m.ownerLocalOnly === true || m.localOnly === true || flags.ownerLocalOnly === true || flags.localOnly === true) v.ownerLocalOnly = true;
  if (m.available === false) {
    v.available = false;
    const why = clean(m.reason, 300);
    if (why) v.reason = why;
  }
  return v;
}

/** The models of a cloud.models answer by id (null: the answer is not a catalogue). */
export function modelsOf(r: unknown): Map<string, SpiraModelView> | null {
  if (!isObj(r) || !Array.isArray(r.models)) return null;
  const out = new Map<string, SpiraModelView>();
  for (const m of r.models.slice(0, MAX_MODELS * 2)) {
    if (out.size >= MAX_MODELS) break;
    const v = modelViewOf(m);
    if (v && !out.has(v.model)) out.set(v.model, v);
  }
  return out;
}

/** The media of a file field: the app's hint (x-gargona-file: image, video, audio or "any" — a picture, a video or a sound), else fal's names. */
function fileOf(name: string, v: Record<string, unknown>): FalField["file"] | undefined {
  const hint = v["x-gargona-file"] ?? v["x-fal-file"];
  if (hint === "image" || hint === "video" || hint === "audio" || hint === "any") return hint;
  if (/(^|_)(image|mask)_urls?$/.test(name)) return "image";
  if (/(^|_)video_urls?$/.test(name)) return "video";
  if (/(^|_)audio_urls?$/.test(name)) return "audio";
  return undefined;
}

const FIELD_TYPES = ["string", "number", "integer", "boolean", "array", "object"] as const;
const primitive = (x: unknown) => typeof x === "string" || typeof x === "boolean" || finite(x) !== undefined;

/** A fal endpoint's input schema from cloud.fal.schema (a JSON Schema object: `input`, or the answer itself), cleaned and bounded. */
export function falSchemaOf(endpointId: string, r: unknown): FalSchema | null {
  if (!isObj(r)) return null;
  const input = isObj(r.input) ? r.input : isObj(r.schema) ? r.schema : r;
  if (!isObj(input.properties)) return null;
  const fields: Record<string, FalField> = {};
  for (const [name, v] of Object.entries(input.properties).slice(0, MAX_FAL_FIELDS)) {
    if (!FIELD_NAME.test(name) || !isObj(v)) continue;
    const f: FalField = {};
    if ((FIELD_TYPES as readonly string[]).includes(String(v.type))) f.type = v.type as FalField["type"];
    if (Array.isArray(v.enum)) f.enum = v.enum.filter(primitive).slice(0, 256);
    for (const k of ["minimum", "maximum", "minLength", "maxLength", "maxItems"] as const) if (finite(v[k]) !== undefined) f[k] = v[k] as number;
    if (isObj(v.items)) f.items = { ...(typeof v.items.type === "string" ? { type: v.items.type.slice(0, 16) } : {}), ...(Array.isArray(v.items.enum) ? { enum: v.items.enum.filter(primitive).slice(0, 256) } : {}) };
    if (primitive(v.default)) f.default = v.default;
    const stringy = f.type === undefined || f.type === "string" || f.type === "array";
    const file = stringy && fileOf(name, v);
    if (file) f.file = file;
    // an address of no media kind (a LoRA, «file_url», format uri): never filled from a Спира
    else if (stringy && (/(^|_)(urls?|uris?|links?|paths?|files?)$/i.test(name) || ["uri", "url", "uri-reference", "data-url", "binary"].includes(String(v.format)))) f.url = true;
    fields[name] = f;
  }
  const required = Array.isArray(input.required) ? input.required.filter((x): x is string => typeof x === "string" && Object.hasOwn(fields, x)) : [];
  const kind = (GEN_KINDS as readonly string[]).includes(String(r.kind)) ? String(r.kind) : undefined;
  const title = clean(r.title, 120);
  // runs: false — the endpoint delivers no file Gargona takes (cloud.fal.schema: outputKind null): a Узел on it never runs
  return { endpointId, ...(kind ? { kind } : {}), ...(title ? { title } : {}), ...(r.runs === false ? { runs: false as const } : {}), fields, required };
}

/** What a Спира needs of the catalogue: model Узлы at all, and the fal endpoints its fal.any Узлы name. */
export function catalogNeeds(graph: unknown): { models: boolean; fal: string[] } {
  const nodes = isObj(graph) && Array.isArray(graph.nodes) ? graph.nodes.slice(0, 64) : [];
  let models = false;
  const fal = new Set<string>();
  for (const n of nodes) {
    if (!isObj(n) || typeof n.type !== "string") continue;
    if (n.type.startsWith(MODEL_TYPE_PREFIX)) models = true;
    if (n.type === FAL_TYPE && isObj(n.params) && typeof n.params.endpointId === "string" && FAL_ENDPOINT.test(n.params.endpointId)) fal.add(n.params.endpointId);
  }
  return { models, fal: [...fal].slice(0, MAX_FAL_SCHEMAS) };
}

/** One fal endpoint's schema through cloud.fal.schema: the schema, "local_only" (not the owner's local mode), or null (not known now). */
export async function falSchemaVia(call: (method: SpiraMethod, params: Record<string, unknown>) => Promise<any>, endpointId: string): Promise<FalSchema | "local_only" | null> {
  try {
    return falSchemaOf(endpointId, await call("cloud.fal.schema", { endpointId }));
  } catch (e) {
    return refusalCode(e) === "local_only" ? "local_only" : null;
  }
}

/**
 * The catalogue a Спира needs, read through the read-only commands (the executor's default; the spira.*
 * commands keep a session copy instead): cloud.models only when it has model Узлы, cloud.fal.schema per
 * fal endpoint it names. A command that fails gives «not known now», never an error.
 */
export async function loadCatalog(graph: unknown, call: (method: SpiraMethod, params: Record<string, unknown>) => Promise<any>): Promise<SpiraCatalog> {
  const need = catalogNeeds(graph);
  let models: Map<string, SpiraModelView> | null = null;
  if (need.models) {
    try {
      models = modelsOf(await call("cloud.models", {}));
    } catch {
      models = null;
    }
  }
  const fal = new Map<string, FalSchema | "local_only" | null>();
  for (const id of need.fal) fal.set(id, await falSchemaVia(call, id));
  return { models, fal };
}

export const emptyCatalog = (): SpiraCatalog => ({ models: null, fal: new Map() });

// ------------------------------------------------------------------ prices

/** The longest length a per-second (or per-minute) model makes: its fixed lengths' top, its range's top, its own cap. */
export function maxDurationOf(view: SpiraModelView | null, q?: SpiraQuote | null): number {
  const d = view?.inputs?.durationSec;
  const vals = (d?.values ?? []).filter((x): x is number => finite(x) !== undefined && (x as number) > 0);
  let top = vals.length ? Math.max(...vals) : (finite(d?.max) ?? view?.maxDurationSec ?? q?.maxDurationSec ?? GEN_MAX_SECONDS);
  if (view?.maxDurationSec) top = Math.min(top, view.maxDurationSec);
  return top > 0 ? top : GEN_MAX_SECONDS;
}

/** A quote from the catalogue's own figures (a gateway without cloud.quote): the default price, per second up to the length asked. */
function viewQuote(view: SpiraModelView, gp: Record<string, unknown>): SpiraQuote | null {
  if (view.credits === undefined) return null;
  const sec = finite(gp.durationSec);
  const credits = view.creditsPerSecond && sec ? Math.max(view.credits, view.creditsPerSecond * Math.ceil(sec)) : view.credits;
  return { model: view.model, credits, unit: view.pricing?.unit ?? (view.creditsPerSecond ? "second" : "job"), ...(view.creditsPerSecond ? { perSecond: view.creditsPerSecond } : {}), ...(view.maxDurationSec ? { maxDurationSec: view.maxDurationSec } : {}), ...(view.priceLine ? { priceLine: view.priceLine } : {}), ...(view.available === false ? { available: false } : {}) };
}

/** cloud.quote's answer as a SpiraQuote (null: no price). */
function quoteOfAnswer(model: string, r: any): SpiraQuote | null {
  const credits = finite(r?.credits);
  if (credits === undefined || credits < 0) return null;
  const line = clean(r?.priceLine, 200);
  return {
    model: typeof r?.model === "string" && MODEL_ID.test(r.model) ? r.model : model,
    credits,
    ...(typeof r?.unit === "string" ? { unit: r.unit.slice(0, 16) } : {}),
    ...(finite(r?.perSecond) && r.perSecond > 0 ? { perSecond: r.perSecond } : {}),
    ...(finite(r?.maxDurationSec) && r.maxDurationSec > 0 ? { maxDurationSec: r.maxDurationSec } : {}),
    ...(typeof r?.modelVersion === "string" ? { modelVersion: r.modelVersion.slice(0, 64) } : {}),
    ...(typeof r?.provider === "string" ? { provider: r.provider.slice(0, 64) } : {}),
    ...(line ? { priceLine: line } : {}),
    ...(r?.available === false ? { available: false } : {}),
  };
}

/** Which settings a model takes (a view without `inputs`: the classic five, length for timed kinds, aspect for pictures). */
function takesOf(view: SpiraModelView): (k: string) => boolean {
  if (view.inputs) {
    const inputs = view.inputs;
    return (k) => Object.hasOwn(inputs, k);
  }
  const timed = view.kind === "video" || view.kind === "music" || view.kind === "sfx" || !!view.creditsPerSecond;
  const visual = view.kind === "image" || view.kind === "video";
  return (k) => CLASSIC.includes(k) && (k !== "durationSec" || timed) && ((k !== "aspect" && k !== "negative") || visual);
}

/** The model's settings of a Узел's params, in the gateway's names (no prompt, no media: those are added by the caller). */
function settingsOf(params: Record<string, any>, takes: (k: string) => boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS) if (k !== "prompt" && k !== "seed" && params[k] !== undefined && takes(k)) out[k] = params[k];
  return out;
}

/**
 * The price of one instance of a model Узел (note 15 §8 rule 2: the reserve is the upper bound), through
 * cloud.quote with the Узел's params. Per second or per minute without a length: the low end is the model's
 * default length, the high end its longest. Per 1K characters: the text's own length when it is known (a
 * value, a field, the instance's input), else the longest text the model takes. card: the catalogue card's
 * price (an unavailable model is priced too); otherwise an unavailable model has no price (it never runs).
 */
export async function modelCost(view: SpiraModelView | null, params: Record<string, any>, extra: CostExtra, o: { card?: boolean } = {}): Promise<{ low: number; high: number; quote: SpiraQuote } | null> {
  // no catalogue: no price (a Узел of a model nobody can check never runs)
  if (!view) return null;
  const takes = takesOf(view);
  const node = extra.node;
  const known = extra.inputs;
  let prompt: string | undefined;
  if (hasInput(node, "prompt")) prompt = known ? String(known.prompt?.[0]?.text ?? "").trim() : undefined;
  // a card: the text is not written yet, so its price goes up to the longest one
  else if (o.card && typeof params.prompt !== "string") prompt = undefined;
  else prompt = typeof params.prompt === "string" ? params.prompt.trim() : "";
  const base: Record<string, unknown> = settingsOf(params, takes);
  if (prompt && takes("prompt")) base.prompt = prompt;
  // media count by presence for a price table («image: true»): the medium itself, or a stand-in while not known
  let pending = false;
  for (const [port, spec] of Object.entries(MEDIA_PORTS)) {
    if (!takes(port) || !hasInput(node, port)) continue;
    const ids = known ? (known[port] ?? []).map((i) => i.mediaId).filter((x): x is string => typeof x === "string") : null;
    if (ids && !ids.length) continue;
    if (!ids) pending = true;
    base[port] = spec.list ? (ids ?? [PENDING_MEDIA]) : (ids?.[0] ?? PENDING_MEDIA);
  }
  const memo = new Map<string, Promise<SpiraQuote | null>>();
  const ask = async (gp: Record<string, unknown>): Promise<SpiraQuote | null> => {
    try {
      return quoteOfAnswer(view.model, await extra.call("cloud.quote", { model: view.model, params: gp }));
    } catch (e: any) {
      // a gateway without cloud.quote: the catalogue's own figures
      if (/^Unknown command/i.test(String(e?.message ?? ""))) return viewQuote(view, gp);
      return null;
    }
  };
  const quote = (gp: Record<string, unknown>): Promise<SpiraQuote | null> => {
    const k = canonical(gp);
    if (!memo.has(k))
      memo.set(
        k,
        (async () => {
          const q = await ask(gp);
          if (q || !pending) return q;
          // the stand-in was refused: price without the media not known yet
          const bare = { ...gp };
          for (const port of Object.keys(MEDIA_PORTS)) if (bare[port] === PENDING_MEDIA || (Array.isArray(bare[port]) && (bare[port] as unknown[])[0] === PENDING_MEDIA)) delete bare[port];
          return ask(bare);
        })(),
      );
    return memo.get(k)!;
  };
  const q0 = await quote(base);
  if (!q0 || (!o.card && q0.available === false)) return null;
  const unit = view.pricing?.unit ?? q0.unit ?? (q0.perSecond ? "second" : "job");
  let high = q0.credits;
  let top: SpiraQuote = q0;
  if ((unit === "second" || unit === "minute") && params.durationSec === undefined && takes("durationSec")) {
    const longest = maxDurationOf(view, q0);
    const qt = await quote({ ...base, durationSec: longest });
    if (!qt) return null;
    const perSec = qt.perSecond ?? q0.perSecond;
    high = Math.max(q0.credits, qt.credits, unit === "second" && perSec ? perSec * Math.ceil(longest) : 0);
    top = qt;
  } else if (unit === "1k_chars" && prompt === undefined && takes("prompt")) {
    const longest = Math.min(PROMPT_MAX, finite(view.inputs?.prompt?.max) ?? PROMPT_MAX);
    const qm = await quote({ ...base, prompt: "x".repeat(longest) });
    if (!qm) return null;
    high = Math.max(q0.credits, qm.credits);
    top = qm;
  }
  return { low: r3(Math.min(q0.credits, high)), high: r3(high), quote: { ...top, credits: r3(high), ...(q0.priceLine ? { priceLine: q0.priceLine } : {}) } };
}

// ------------------------------------------------------------------ gen:<model>

const NAME: ParamSpec = { t: "string", max: 120, line: true };
const MAX_CREDITS: ParamSpec = { t: "number", min: 0.001, max: 100000 };

function settingSpec(k: string, s: SpiraModelInput | undefined, view: SpiraModelView): ParamSpec | null {
  const strs = (s?.values ?? []).filter((x): x is string => typeof x === "string");
  const nums = (s?.values ?? []).filter((x): x is number => typeof x === "number");
  switch (k) {
    case "prompt":
      return { t: "string", max: Math.max(1, Math.min(PROMPT_MAX, finite(s?.max) ?? PROMPT_MAX)) };
    case "negative":
      return { t: "string", max: Math.max(1, Math.min(NEGATIVE_MAX, finite(s?.max) ?? NEGATIVE_MAX)) };
    case "durationSec": {
      const top = maxDurationOf(view);
      const min = Math.min(top, Math.max(0.1, finite(s?.min) ?? 1));
      return { t: "number", min, max: top, ...(nums.length ? { values: nums.filter((x) => x <= top) } : {}) };
    }
    case "aspect":
      return { t: "enum", values: strs.length ? strs : ASPECTS };
    case "resolution":
    case "quality":
    case "language":
      return strs.length ? { t: "enum", values: strs } : { t: "string", max: 32, pattern: SETTING_VALUE, line: true };
    case "voice":
      return strs.length && !s?.free ? { t: "enum", values: strs } : { t: "string", max: 64, pattern: VOICE_ID };
    case "seed":
      return { t: "number", min: 0, max: SEED_MAX, integer: true };
    case "numImages":
      return { t: "number", min: 1, max: Math.max(1, Math.min(20, finite(s?.max) ?? 1)), integer: true };
    case "generateAudio":
    case "instrumental":
      return { t: "boolean" };
  }
  return null;
}

const DEFS = new WeakMap<SpiraModelView, NodeDef>();

/** The Узел of one model of the catalogue: type gen:<model>, version 1, its params and ports from the model's inputs. */
export function modelNodeDef(view: SpiraModelView): NodeDef {
  const have = DEFS.get(view);
  if (have) return have;
  const takes = takesOf(view);
  const params: Record<string, ParamSpec> = {};
  for (const k of SETTINGS) {
    if (!takes(k)) continue;
    const spec = settingSpec(k, view.inputs?.[k], view);
    if (spec) params[k] = spec;
  }
  params.maxCredits = MAX_CREDITS;
  params.name = NAME;
  const inputs: PortSpec[] = [];
  if (takes("prompt")) inputs.push({ name: "prompt", type: "text", optional: true });
  for (const [port, spec] of Object.entries(MEDIA_PORTS)) {
    if (!takes(port)) continue;
    inputs.push({ name: port, type: spec.type, ...(spec.list ? { list: true, multi: true } : {}), optional: view.inputs?.[port]?.required !== true });
  }
  // no listing (an older gateway): a prompt is needed; a listing says whether it is
  const promptRequired = takes("prompt") && (view.inputs ? view.inputs.prompt?.required === true : true);
  const outKind = GEN_KIND[view.kind] ?? "file";
  const main = [...MAIN, ...(view.kind === "voice" ? ["voice"] : [])].filter((k) => Object.hasOwn(params, k));
  const def: NodeDef = {
    type: `${MODEL_TYPE_PREFIX}${view.model}`,
    version: "1",
    family: "generate",
    label: { ru: view.title, uz: view.title, en: view.title },
    inputs,
    outputs: [{ name: "media", type: portTypeOfKind(view.kind) }],
    params,
    repeat: "paid",
    paid: true,
    cacheable: true,
    rerunSafe: false, // decided by the idempotency key and the journal, never by running again blindly
    // per 1K characters the price follows each instance's text; otherwise one price serves every instance
    costByInput: view.pricing?.unit === "1k_chars",
    model: view.model,
    kind: view.kind,
    main,
    check(node, add) {
      const q = p(node);
      if (promptRequired && !(typeof q.prompt === "string" && q.prompt.trim()) && !hasInput(node, "prompt")) add("params", "needs_one", { fields: "params.prompt / inputs.prompt" });
    },
    async cost(q, _host, extra) {
      return extra ? modelCost(view, q, extra) : null;
    },
    async cacheParts(ctx) {
      // a generation repeats only with a seed: a model without one is never served from the cache
      if (!takes("seed") || ctx.seed === undefined) return null;
      const q = ctx.params;
      const prompt = String(ctx.inputs.prompt?.[0]?.text ?? q.prompt ?? "");
      const settings = settingsOf(q, takes);
      if (typeof settings.negative === "string") settings.negative = sha(settings.negative);
      return { model: view.model, modelVersion: ctx.quote?.modelVersion ?? null, prompt: sha(prompt), settings, seed: ctx.seed };
    },
    async run(ctx): Promise<NodeResult> {
      const q = ctx.params;
      const prompt = String(ctx.inputs.prompt?.[0]?.text ?? q.prompt ?? "").trim();
      if (promptRequired && !prompt) throw new Error("the prompt is empty");
      const maxChars = (params.prompt as { max?: number } | undefined)?.max ?? PROMPT_MAX;
      if (prompt.length > maxChars) throw new Error(`the prompt is longer than ${maxChars} characters`);
      const body: Record<string, unknown> = { kind: view.kind, model: view.model, ...(prompt && takes("prompt") ? { prompt } : {}), ...settingsOf(q, takes) };
      if (ctx.seed !== undefined && takes("seed")) body.seed = ctx.seed;
      for (const [port, spec] of Object.entries(MEDIA_PORTS)) {
        if (!takes(port)) continue;
        const items = ctx.inputs[port] ?? [];
        if (items.some((i) => !i.mediaId)) throw new Error(`input ${port} is not a project medium`);
        const ids = items.map((i) => i.mediaId as string);
        const most = finite(view.inputs?.[port]?.max);
        if (spec.list && most !== undefined && ids.length > most) throw new Error(`input ${port} takes at most ${most} media (${ids.length} came)`);
        if (ids.length) body[port] = spec.list ? ids : ids[0];
        else if (view.inputs?.[port]?.required) throw new Error(`input ${port} is needed`);
      }
      if (q.name) body.name = q.name;
      return generateAndWait(ctx, body, { port: "media", kind: outKind, ...(q.name ? { name: q.name } : {}) });
    },
  };
  DEFS.set(view, def);
  return def;
}

/** A model Узел while the catalogue is not known: its params and ports are loose (nothing is refused by name), and it has no price (it never runs). */
export function looseModelDef(model: string): NodeDef {
  const view: SpiraModelView = { model, kind: "", title: model, inputs: {} };
  const params: Record<string, ParamSpec> = {
    prompt: { t: "string", max: PROMPT_MAX },
    negative: { t: "string", max: NEGATIVE_MAX },
    durationSec: { t: "number", min: 0.1, max: 3600 },
    aspect: { t: "string", max: 32, pattern: SETTING_VALUE, line: true },
    resolution: { t: "string", max: 32, pattern: SETTING_VALUE, line: true },
    quality: { t: "string", max: 32, pattern: SETTING_VALUE, line: true },
    seed: { t: "number", min: 0, max: SEED_MAX, integer: true },
    generateAudio: { t: "boolean" },
    numImages: { t: "number", min: 1, max: 20, integer: true },
    voice: { t: "string", max: 64, pattern: VOICE_ID },
    language: { t: "string", max: 32, pattern: SETTING_VALUE, line: true },
    instrumental: { t: "boolean" },
    maxCredits: MAX_CREDITS,
    name: NAME,
  };
  const inputs: PortSpec[] = [{ name: "prompt", type: "text", optional: true }, ...Object.entries(MEDIA_PORTS).map(([name, s]) => ({ name, type: s.type, ...(s.list ? { list: true, multi: true } : {}), optional: true }))];
  return {
    ...modelNodeDef(view),
    label: { ru: model, uz: model, en: model },
    params,
    inputs,
    outputs: [{ name: "media", type: "media" }],
    check: undefined,
    async cost() {
      return null;
    },
  };
}

// ------------------------------------------------------------------ fal.any

/** A value fal would fetch: a web, file, data or storage address, a network path. A Спира never passes one. */
const ADDRESS = /^\s*([a-z][a-z0-9+.-]*:\/\/|(https?|ftps?|file|data|blob|s3|gs|smb|wss?|javascript):|\/\/|\\\\)/i;
/** A fal text the app would refuse (its FAL_UNSAFE): UNSAFE_CHARS and the line and paragraph separators. */
const falTextBad = (s: string): boolean => UNSAFE_CHARS.test(s) || /[\u2028\u2029]/.test(s);
const hasAddress = (v: unknown, depth = 0): boolean => (typeof v === "string" ? ADDRESS.test(v) : depth > 16 ? true : Array.isArray(v) ? v.some((x) => hasAddress(x, depth + 1)) : isObj(v) ? Object.values(v).some((x) => hasAddress(x, depth + 1)) : false);

/** Why one value does not fit a fal field: a code of the check's texts with its vars, or null. */
function falValueProblem(f: FalField, v: unknown): { code: string; vars?: Record<string, unknown> } | null {
  if (hasAddress(v)) return { code: "fal_url" };
  const enumBad = (x: unknown) => !!f.enum?.length && !f.enum.some((e) => e === x);
  const enumVars = () => ({ expect: "enum", values: (f.enum ?? []).map(String).join(", ").slice(0, 300) });
  switch (f.type) {
    case "string": {
      const max = Math.min(TEXT_MAX, f.maxLength ?? TEXT_MAX);
      if (typeof v !== "string" || v.length > max || v.length < (f.minLength ?? 0)) return { code: "type", vars: { expect: "string", max } };
      if (falTextBad(v)) return { code: "chars" };
      return enumBad(v) ? { code: "type", vars: enumVars() } : null;
    }
    case "number":
    case "integer": {
      const lo = f.minimum ?? -1e12;
      const hi = f.maximum ?? 1e12;
      if (finite(v) === undefined || (v as number) < lo || (v as number) > hi || (f.type === "integer" && !Number.isInteger(v))) return { code: "type", vars: { expect: f.type === "integer" ? "integer" : "number", min: lo, max: hi } };
      return enumBad(v) ? { code: "type", vars: enumVars() } : null;
    }
    case "boolean":
      return typeof v === "boolean" ? null : { code: "type", vars: { expect: "boolean" } };
    case "array": {
      const most = Math.min(20, f.maxItems ?? 20);
      if (!Array.isArray(v) || v.length > most) return { code: "type", vars: { expect: "list" } };
      for (const x of v) {
        if (!primitive(x)) return { code: "type", vars: { expect: "list" } };
        if (typeof x === "string" && (x.length > TEXT_MAX || falTextBad(x))) return { code: "chars" };
        if (f.items?.enum?.length && !f.items.enum.some((e) => e === x)) return { code: "type", vars: { expect: "enum", values: f.items.enum.map(String).join(", ").slice(0, 300) } };
      }
      return null;
    }
    case "object": {
      if (!isObj(v)) return { code: "type", vars: { expect: "object" } };
      let text = "";
      try {
        text = canonical(v);
      } catch {
        return { code: "type", vars: { expect: "object" } };
      }
      if (Buffer.byteLength(text) > 4096) return { code: "type", vars: { expect: "object" } };
      return falTextBad(text) ? { code: "chars" } : null;
    }
    default:
      if (!primitive(v)) return { code: "type", vars: { expect: "string", max: TEXT_MAX } };
      if (typeof v === "string" && falTextBad(v)) return { code: "chars" };
      return enumBad(v) ? { code: "type", vars: enumVars() } : null;
  }
}

/**
 * Where a fal.any input does not fit its endpoint's schema (path under the Узел, a check code, vars): a field
 * the endpoint does not have, a file field written in the input (files come only through the ports, as
 * project media: never a path or an address a stranger's Спира names), a value of the wrong type, a required
 * field missing, an address field of no media kind (the owner's fal account would fetch whatever a stranger's
 * Спира names there). `promptFromPort`: the prompt comes from the Узел's text port.
 */
export function falInputIssues(schema: FalSchema, input: unknown, promptFromPort = false): { path: string; code: string; vars: Record<string, unknown> }[] {
  const out: { path: string; code: string; vars: Record<string, unknown> }[] = [];
  const given = isObj(input) ? input : {};
  for (const [k, v] of Object.entries(given)) {
    const at = `params.input.${k}`;
    const f = schema.fields[k];
    if (!f) out.push({ path: at, code: "unknown", vars: { field: k } });
    else if (f.file) out.push({ path: at, code: "fal_file", vars: { field: k } });
    else if (f.url) out.push({ path: at, code: "fal_url", vars: { field: k } });
    else {
      const bad = falValueProblem(f, v);
      if (bad) out.push({ path: at, code: bad.code, vars: { field: k, ...(bad.vars ?? {}) } });
      else if (FAL_OUTPUT_COUNT.test(k) && typeof v === "number" && v > 1) out.push({ path: at, code: "fal_one_file", vars: { field: k } });
    }
  }
  for (const [k, f] of Object.entries(schema.fields))
    if (FAL_OUTPUT_COUNT.test(k) && given[k] === undefined && typeof f.default === "number" && f.default > 1 && (f.minimum ?? 1) > 1) out.push({ path: `params.input.${k}`, code: "fal_one_file", vars: { field: k } });
  for (const k of schema.required) {
    const f = schema.fields[k];
    if (!f || f.file || given[k] !== undefined || f.default !== undefined || (k === "prompt" && promptFromPort)) continue;
    // a required address a Спира may not fill: this endpoint does not run from a Спира
    out.push({ path: `params.input.${k}`, code: f.url ? "fal_url" : "required", vars: { field: k } });
  }
  return out;
}

const fileFields = (schema: FalSchema) => Object.entries(schema.fields).filter(([, f]) => !!f.file);
const fileType = (file: FalField["file"]): PortType => (file === "video" ? "video" : file === "audio" ? "audio" : file === "any" ? "media" : "image");
const takesPromptPort = (schema: FalSchema | null) => !!schema?.fields.prompt && !schema.fields.prompt.file && (schema.fields.prompt.type === undefined || schema.fields.prompt.type === "string");

const FAL_LABEL: Record<SpiraLang, string> = { ru: "Любая модель fal", uz: "Istalgan fal modeli", en: "Any fal model" };

/** The fal.any Узел's params (the same for every endpoint: the endpoint's own fields live in `input`). */
export const FAL_PARAMS: Readonly<Record<string, ParamSpec>> = {
  endpointId: { t: "string", max: 200, min: 1, required: true, pattern: FAL_ENDPOINT },
  input: { t: "object", maxBytes: MAX_FAL_INPUT_BYTES },
  /** What it makes when the schema does not say (cloud.generate's kind). */
  kind: { t: "enum", values: GEN_KINDS },
  maxCredits: MAX_CREDITS,
  name: NAME,
};

/** The input sent for an instance: the Узел's input, the prompt from its port, the file fields from its ports (media ids). */
function falInputOf(schema: FalSchema | null, params: Record<string, any>, inputs: Record<string, Item[]> | undefined, withFiles: boolean): Record<string, unknown> {
  const input: Record<string, unknown> = isObj(params.input) ? { ...params.input } : {};
  const text = inputs?.prompt?.[0]?.text;
  if (typeof text === "string" && text.trim() && (!schema || takesPromptPort(schema))) input.prompt = text.trim();
  if (withFiles && schema)
    for (const [k, f] of fileFields(schema)) {
      const items = inputs?.[k] ?? [];
      if (items.some((i) => !i.mediaId)) throw new Error(`input ${k} is not a project medium`);
      const ids = items.map((i) => i.mediaId as string);
      if (ids.length) input[k] = f.type === "array" ? ids : ids[0];
    }
  return input;
}

/**
 * The «Любая модель fal» Узел of one endpoint. schema null: not known now — the ports are what the Узел's
 * inputs name (file-like names), nothing is checked by field, and the run reads the schema again first.
 */
export function falNodeDef(schema: FalSchema | null, node?: GraphNode): NodeDef {
  const q = node ? p(node) : {};
  const endpointId = typeof q.endpointId === "string" ? q.endpointId : "";
  const inputs: PortSpec[] = [];
  if (schema) {
    if (takesPromptPort(schema)) inputs.push({ name: "prompt", type: "text", optional: true });
    for (const [k, f] of fileFields(schema)) inputs.push({ name: k, type: fileType(f.file), ...(f.type === "array" ? { list: true, multi: true } : {}), optional: !schema.required.includes(k) });
  } else {
    inputs.push({ name: "prompt", type: "text", optional: true });
    for (const k of Object.keys(isObj(node?.inputs) ? node!.inputs! : {}).slice(0, MAX_FAL_FIELDS)) {
      const file = FIELD_NAME.test(k) ? fileOf(k, {}) : undefined;
      if (file) inputs.push({ name: k, type: fileType(file), ...(k.endsWith("_urls") ? { list: true, multi: true } : {}), optional: true });
    }
  }
  const kind = schema?.kind ?? (typeof q.kind === "string" && (GEN_KINDS as readonly string[]).includes(q.kind) ? q.kind : undefined);
  return {
    type: FAL_TYPE,
    version: "1",
    family: "generate",
    label: FAL_LABEL,
    inputs,
    outputs: [{ name: "media", type: portTypeOfKind(kind) }],
    params: FAL_PARAMS as Record<string, ParamSpec>,
    repeat: "paid",
    paid: true,
    cacheable: true,
    rerunSafe: false,
    costByInput: true,
    localOnly: true,
    ...(endpointId ? { model: endpointId } : {}),
    ...(kind ? { kind } : {}),
    main: ["endpointId", "input"],
    check(n, add) {
      if (!schema) return;
      // the endpoint delivers no file Gargona takes (cloud.fal.schema runs:false): it never runs
      if (schema.runs === false) add("params.endpointId", "fal_no_file", { endpoint: schema.endpointId });
      for (const i of falInputIssues(schema, p(n).input, hasInput(n, "prompt"))) add(i.path, i.code, i.vars);
      if (!schema.kind && p(n).kind === undefined) add("params.kind", "required", { field: "kind" });
    },
    async cost(params, _host, extra) {
      if (!extra || typeof params.endpointId !== "string") return null;
      let r: any;
      try {
        // the price of the input as written (files do not change a fal price here: they are not known before the run)
        r = await extra.call("cloud.fal.estimate", { endpointId: params.endpointId, input: falInputOf(schema, params, extra.inputs, false) });
      } catch {
        return null;
      }
      const credits = finite(r?.credits);
      if (credits === undefined || credits < 0) return null;
      const high = Math.max(credits, finite(r?.high) ?? finite(r?.creditsHigh) ?? credits);
      const line = clean(r?.priceLine, 200);
      return { low: r3(credits), high: r3(high), quote: { model: params.endpointId, credits: r3(high), ...(typeof r?.unit === "string" ? { unit: r.unit.slice(0, 16) } : {}), ...(line ? { priceLine: line } : {}) } };
    },
    async cacheParts(ctx) {
      // a fal result repeats only with the seed written in its input
      const input = isObj(ctx.params.input) ? ctx.params.input : {};
      if (finite(input.seed) === undefined) return null;
      return { endpointId: ctx.params.endpointId, input: sha(canonical(falInputOf(null, ctx.params, ctx.inputs, false))) };
    },
    async run(ctx: NodeRunCtx): Promise<NodeResult> {
      const params = ctx.params;
      const id = String(params.endpointId ?? "");
      // the schema once more right before the call: the endpoint may have changed since the check
      const now = await falSchemaVia((m, x) => ctx.host.invoke(m, x), id);
      if (now === "local_only") throw new Error("«Any fal model» works only in the owner's local mode");
      if (!now) throw new Error(`the input schema of ${id} could not be read, so nothing was sent`);
      if (now.runs === false) throw new Error(`${id} delivers no file Gargona takes, so nothing was sent`);
      const input = falInputOf(now, params, ctx.inputs, false);
      const issues = falInputIssues(now, input, false);
      if (issues.length) throw new Error(`the input does not fit ${id} (${issues.map((i) => `${i.path.replace(/^params\.input\./, "")}: ${i.code}`).join(", ").slice(0, 300)}), so nothing was sent`);
      const full = falInputOf(now, params, ctx.inputs, true);
      for (const [k] of fileFields(now)) if (now.required.includes(k) && full[k] === undefined) throw new Error(`input ${k} is needed`);
      const kind = now.kind ?? (typeof params.kind === "string" ? params.kind : "");
      if (!kind) throw new Error(`what ${id} makes is not known: set kind`);
      return generateAndWait(ctx, { kind, falEndpoint: id, falInput: full, ...(params.name ? { name: params.name } : {}) }, { port: "media", kind: GEN_KIND[kind] ?? "file", ...(params.name ? { name: params.name } : {}) });
    },
  };
}

// ------------------------------------------------------------------ one lookup for every Узел type

export type DefLookup = { def: NodeDef; issue?: undefined } | { def?: NodeDef; issue: "unknown_type" | "version" | "model_unknown" | "local_only"; vars: Record<string, unknown> };

/**
 * The definition of a Узел in a Спира: a built-in one, a model of the catalogue (gen:<model>) or fal.any of
 * its endpoint, or why there is none. local_only still gives a definition (its ports), so the rest of the
 * check goes on; the issue alone keeps the Спира from running.
 */
export function lookupDef(n: { type?: unknown; version?: unknown; params?: unknown; inputs?: unknown }, catalog?: SpiraCatalog | null): DefLookup {
  const type = typeof n.type === "string" ? n.type : "";
  const version = typeof n.version === "string" ? n.version : "";
  const node = n as unknown as GraphNode;
  if (type.startsWith(MODEL_TYPE_PREFIX)) {
    const id = type.slice(MODEL_TYPE_PREFIX.length);
    if (!MODEL_ID.test(id)) return { issue: "unknown_type", vars: {} };
    if (version !== "1") return { issue: "version", vars: { versions: "1" } };
    const models = catalog?.models;
    if (!models) return { def: looseModelDef(id) };
    const view = models.get(id);
    return view ? { def: modelNodeDef(view) } : { issue: "model_unknown", vars: { model: id } };
  }
  if (type === FAL_TYPE) {
    if (version !== "1") return { issue: "version", vars: { versions: "1" } };
    const endpoint = isObj(n.params) && typeof n.params.endpointId === "string" ? n.params.endpointId : "";
    const entry = endpoint ? catalog?.fal.get(endpoint) : undefined;
    if (entry === "local_only") return { def: falNodeDef(null, node), issue: "local_only", vars: {} };
    return { def: falNodeDef(entry ?? null, node) };
  }
  // one connected head: its ports follow params.expect, its check the app's list of heads (head-node.ts)
  if (type === HEAD_TYPE) {
    if (version !== "1") return { issue: "version", vars: { versions: "1" } };
    return { def: headNodeDef(node, catalog?.heads ?? null) };
  }
  const def = nodeDef(type, version);
  // the cloud brain takes Claude's steps: the Claude Узлы are paid (a question, a reserve, its price)
  // (on the plan's budget — claudePlan, no credit price — they stay free)
  if (def) return { def: catalog?.claudeMode === "cloud" && !catalog.claudePlan ? (claudePaidDef(type, version) ?? def) : def };
  return { issue: nodeVersions(type).length ? "version" : "unknown_type", vars: {} };
}

/** The definition alone (the executor, after the check passed). */
export const defFor = (n: { type?: unknown; version?: unknown; params?: unknown; inputs?: unknown }, catalog?: SpiraCatalog | null): NodeDef | undefined => lookupDef(n, catalog).def;

/** A Узел type that spends credits (the list's «платная» mark). */
export const paidType = (type: unknown, version: unknown): boolean => typeof type === "string" && (type.startsWith(MODEL_TYPE_PREFIX) || type === FAL_TYPE || (typeof version === "string" && !!nodeDef(type, version)?.paid));

/** What the person reads for a Узел: a model's title, «Любая модель fal · <endpoint>», a built-in Узел's label. */
export function labelFor(n: { type?: unknown; version?: unknown; params?: unknown }, lang: SpiraLang, catalog?: SpiraCatalog | null): string {
  const type = typeof n.type === "string" ? n.type : "";
  if (type.startsWith(MODEL_TYPE_PREFIX)) {
    const id = type.slice(MODEL_TYPE_PREFIX.length);
    return catalog?.models?.get(id)?.title ?? id;
  }
  if (type === FAL_TYPE) {
    const endpoint = isObj(n.params) && typeof n.params.endpointId === "string" ? clean(n.params.endpointId, 200) : "";
    return endpoint ? `${FAL_LABEL[lang]} · ${endpoint}` : FAL_LABEL[lang];
  }
  if (type === HEAD_TYPE) {
    const head = isObj(n.params) && typeof n.params.head === "string" ? headLabelOf(n.params.head, catalog?.heads) : "";
    return head ? `${HEAD_LABEL[lang]} · ${head}` : HEAD_LABEL[lang];
  }
  const def = typeof n.version === "string" ? nodeDef(type, n.version) : undefined;
  return def ? def.label[lang] : type;
}
