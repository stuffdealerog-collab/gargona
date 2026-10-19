/**
 * The price of a job before launch (contract A2, 04 §4.2–4.4 open markup): priceFor(model, params) →
 * { credits, units, unit, wholesaleUsd }, credits = max(minCredits, ceil(units × rate)).
 *
 * One copy lives here and one in cloud/brain/src/cloud-head.ts (the app and the Spira price a node
 * before they ask the gateway). The two bodies are the same code; test/fixtures/price-cases.json is the
 * one table both suites run (gateway/test/price.test.ts, cloud/brain/test/cloud-head.test.ts), so a
 * change in one copy without the other fails both. Pure: no registry, no I/O.
 */
import type { LogicalModel, ModelInputs, Offering, Pricing, PriceUnit } from "./types.ts";

/** What priceFor reads of a model: the registry's LogicalModel or the catalogue's model view. */
export interface PricedModel {
  pricing: Pick<Pricing, "unit" | "creditsPerUnit" | "by" | "table" | "minCredits" | "maxUnits"> & { usdPerUnit?: number | null; usdTable?: Readonly<Record<string, number>> };
  inputs: ModelInputs;
}

/** The job params a price depends on (JobParams of providers/types.ts is a superset). */
export interface PriceParams {
  prompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  resolution?: string;
  quality?: string;
  generateAudio?: boolean;
  numImages?: number;
  instrumental?: boolean;
  imageUpload?: string;
  endImageUpload?: string;
  refUploads?: readonly string[];
  audioUpload?: string;
  videoUpload?: string;
}

export interface Price {
  credits: number;
  units: number;
  unit: PriceUnit;
  /** The wholesale price of these units at the reference API offering; null on own models. */
  wholesaleUsd: number | null;
}

/** A request the price table cannot price: `field` names the param (→ 400 invalid_params). */
export class PriceError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(`${field}: ${message}`);
    this.field = field;
  }
}

// ---- shared with cloud/brain/src/cloud-head.ts: keep the two copies equal -------------------------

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
export function priceKeyPart(name: string, inputs: ModelInputs, p: PriceParams): string {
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
const UNIT_FIELD: Readonly<Record<PriceUnit, string>> = { job: "numImages", second: "durationSec", minute: "durationSec", "1k_chars": "prompt", megapixel: "resolution" };

/**
 * The price of a job on a model. Missing params take the model's defaults (the catalogue price is
 * priceFor(model, {})); a 1k_chars model without a text is priced for 1000 characters.
 */
export function priceFor(model: PricedModel, params: PriceParams = {}): Price {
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

// ---- gateway only -----------------------------------------------------------------------------------

/** The aspect ratios imageSize knows (the same list as the job params' ASPECTS in jobs/service.ts). */
export const IMAGE_ASPECTS: readonly string[] = Object.keys(ASPECT_SIDES);

/**
 * Our estimated cost of a job on one offering: the offering's estimate at the default inputs, scaled
 * like the model's wholesale price (own models without one: like the units). The spend caps, the
 * reservation ceiling of the router and the cost journal use it.
 */
export function offeringCostUsd(model: PricedModel, offering: Pick<Offering, "estCostUsd">, params: PriceParams): number {
  const base = priceFor(model, {});
  const now = priceFor(model, params);
  const scale = base.wholesaleUsd && now.wholesaleUsd !== null ? now.wholesaleUsd / base.wholesaleUsd : base.units > 0 ? now.units / base.units : 1;
  return round6(offering.estCostUsd * scale);
}

/** The lowest markup each tier may sell at, after any discount (04 §4.2: premium ×1.5, never below ×1.4; mid ×1.8–2). */
export const TIER_FLOOR: Readonly<Record<string, number>> = { premium: 1.4, mid: 1.8 };
/** 04 §4.2: the open markup's top — an API rate never above ×1.5 (premium) / ×2 (mid) of the wholesale price, but for rounding up to a whole credit. */
export const TIER_CEILING: Readonly<Record<string, number>> = { premium: 1.5, mid: 2 };

/**
 * Contract A1 fields of a model in the catalogue (GET /v1/models): family, variant, pricing (with the
 * wholesale price per unit, so the app can show «оптом $X» for any inputs), creditsPerSecond and
 * maxDurationSec on per-second models, the inputs, and the flags (only when set).
 */
export function modelSpec(m: LogicalModel) {
  const pr = m.pricing;
  return {
    family: m.family,
    variant: m.variant,
    pricing: {
      unit: pr.unit,
      creditsPerUnit: pr.creditsPerUnit,
      ...(pr.by ? { by: pr.by } : {}),
      ...(pr.table ? { table: pr.table } : {}),
      minCredits: pr.minCredits,
      maxUnits: pr.maxUnits,
      usdPerUnit: pr.usdPerUnit,
      ...(pr.usdTable ? { usdTable: pr.usdTable } : {}),
    },
    ...(pr.unit === "second" && m.inputs.durationSec ? { creditsPerSecond: pr.creditsPerUnit, maxDurationSec: m.inputs.durationSec.max } : {}),
    inputs: m.inputs,
    ...(m.unverified ? { unverified: true as const } : {}),
    ...(m.retireAt ? { retireAt: m.retireAt } : {}),
    ...(m.ownerLocalOnly ? { ownerLocalOnly: true as const } : {}),
  };
}
