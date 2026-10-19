/**
 * Registry of providers, dated country snapshots, model licences and logical models (E6.4).
 * The JSON files in gateway/registry/ are the source of truth; `loadRegistry` validates them and
 * expands territory groups into the sets below. Country codes are ISO 3166-1 alpha-2, regions
 * ISO 3166-2 (`UA-43`).
 */

export type SnapshotMode = "allow" | "deny";
/**
 * confirmed     — every entry was checked against the provider's page on `checkedAt`;
 * reconstructed — full list written down by us, key facts checked; only `verifiedCountries` are routed
 *                 until the list is compared with the live page (or GATEWAY_ALLOW_RECONSTRUCTED=1);
 * partial       — only checked entries. Allowlist: listed countries pass, `absentCountries` are
 *                 excluded, every other country is `unverified_country`. Denylist: listed countries are
 *                 excluded, `verifiedCountries` pass, every other country is `unverified_country`.
 */
export type Verification = "confirmed" | "reconstructed" | "partial";

export type ProviderRole = "brain" | "generation" | "infrastructure" | "payments" | "policy" | "data-api" | "connector";

export interface SnapshotSource {
  document: string;
  url: string;
  research?: string;
}

export interface Snapshot {
  id: string;
  provider: string;
  /** YYYY-MM-DD, the day the list was checked. */
  checkedAt: string;
  /** UTC midnight of `checkedAt`. */
  checkedAtMs: number;
  /** 1, or n of a "-n" id: another check on the same day (the higher is the newer). */
  seq: number;
  policyEffectiveFrom: string | null;
  source: SnapshotSource;
  mode: SnapshotMode;
  verification: Verification;
  /** allow: the supported countries; deny: the excluded countries. */
  countries: ReadonlySet<string>;
  /** Partial allowlists: countries confirmed to be absent (→ country_excluded, not unverified). */
  absentCountries: ReadonlySet<string>;
  /**
   * Reconstructed lists and partial denylists: the countries whose status was checked against the
   * source on `checkedAt` (either way); only these can pass.
   */
  verifiedCountries: ReadonlySet<string>;
  /** Regions excluded as a whole, whatever country the geo database reports them under. */
  excludedRegions: ReadonlySet<string>;
  /** Regions excluded only where they are occupied (the geo resolver sets `occupied`). */
  excludedOccupiedRegions: ReadonlySet<string>;
  /** Not routed until the provider confirms in writing. */
  pendingCountries: ReadonlySet<string>;
  /** Anthropic: companies controlled from an unsupported region are excluded (23 §3.12). */
  kybApplies: boolean;
  confirmedFacts: readonly string[];
  notes: string;
}

export interface Provider {
  id: string;
  title: string;
  role: ProviderRole;
  /** Snapshot ids, any order; the newest one checked on or before the request date applies. */
  snapshotIds: readonly string[];
  /** Its exclusions also make a territory "closed" (23 §2.1). */
  closesTerritory: boolean;
  sellerCountry: string;
  resale: string;
  dailyLimitUsd: number | null;
  adapter: string | null;
}

export type LicenceStatus = "ok" | "pending_answer" | "not_used" | "forbidden";

/** A set of countries plus a set of regions (territory lists may mix both). */
export interface Territory {
  countries: ReadonlySet<string>;
  regions: ReadonlySet<string>;
}

export interface Licence {
  id: string;
  title: string;
  version: string | null;
  url: string | null;
  checkedAt: string;
  status: LicenceStatus;
  openWeightsOnOurGpus: boolean;
  excludedUserTerritories: Territory;
  excludedServerTerritories: Territory;
  /** H3 V.4, Hunyuan3D 5(c): outputs may not be shown or used outside the territory. */
  outputsRestrictedOutsideTerritory: boolean;
  pendingUserCountries: ReadonlySet<string>;
  sanctionsScreening: boolean;
  revenueCapUsd: number | null;
  mauCap: number | null;
  attribution: string | null;
  hostedServiceAllowed: boolean;
  terminationNoticeDays: number | null;
  contentFiltersRequired: boolean;
  noDistillation: boolean;
  notes: string;
}

export type ModelKind = "video" | "image" | "voice" | "music" | "sfx" | "3d";
export type ModelTier = "own" | "mid" | "premium";

/** What one unit of a model's price is (04 §4.2: the open markup is per unit). */
export type PriceUnit = "job" | "second" | "1k_chars" | "minute" | "megapixel";

/**
 * A model's price per unit (contract A1; registry/price.ts computes a job's price from it).
 *   job        one request; × numImages when the model takes numImages
 *   second     the clip length, rounded up to whole seconds
 *   minute     the track length, rounded up to whole minutes
 *   1k_chars   the text length / 1000 (exact; no text given → one unit, the catalogue price)
 *   megapixel  each image's pixels / 2^20, rounded up, × numImages
 * `table` (rates by the values of the `by` inputs, joined with "|": "720p|true") replaces
 * `creditsPerUnit` when set; a key missing from it is a combination not offered. `usdPerUnit` /
 * `usdTable`: the wholesale price per unit of the reference API offering (null on own models, which
 * show the API analogue instead). credits = max(minCredits, ceil(units × rate)).
 */
export interface Pricing {
  unit: PriceUnit;
  /** The rate at the default inputs. */
  creditsPerUnit: number;
  by?: readonly string[];
  table?: Readonly<Record<string, number>>;
  minCredits: number;
  maxUnits: number;
  usdPerUnit: number | null;
  usdTable?: Readonly<Record<string, number>>;
}

/**
 * The inputs a model takes (contract A1): one Spira node per model shows exactly these. A job param
 * whose input is absent is refused (400 invalid_params naming it), never dropped.
 */
export interface ModelInputs {
  prompt?: { max: number; required: boolean };
  negative?: { max: number };
  durationSec?: { min: number; max: number; values?: readonly number[]; default: number };
  aspect?: { values: readonly string[]; default?: string };
  resolution?: { values: readonly string[]; default: string };
  quality?: { values: readonly string[]; default: string };
  seed?: Record<string, never>;
  generateAudio?: { default: boolean };
  /** max ≤ MAX_IMAGES_PER_JOB (1): a job delivers one file until multi-output exists (registry/load.ts). */
  numImages?: { max: number };
  image?: { required: boolean };
  endImage?: { required?: boolean };
  refs?: { max: number };
  audio?: { required: boolean };
  video?: { required: boolean };
  /** A list of voices, or `free`: any voice id of the provider (letters, digits, _ and -). */
  voice?: { values?: readonly string[]; free?: boolean };
  language?: { values: readonly string[] };
  instrumental?: Record<string, never>;
}

export interface Offering {
  provider: string;
  providerModel: string;
  /** open: weights on our GPUs (licence territory applies to the server too); api: provider's API. */
  weights: "open" | "api";
  /** Country of the data centre for open weights (H3: never US/EU/UK/KR). */
  serverRegion: string | null;
  estCostUsd: number;
  priority: number;
  /** Resolved licence id. */
  licence: string;
  /**
   * A partner model on an aggregator (Veo or Nano Banana on fal): the model owner's terms apply too,
   * so route_ok must also hold for this provider. Null for the aggregator's own and open models.
   */
  ownerTerms: string | null;
}

export interface LogicalModel {
  id: string;
  title: string;
  kind: ModelKind;
  tier: ModelTier;
  /** The model family and its variant (one Spira node per model: "seedance25" / "t2v"). */
  family: string;
  variant: string;
  /** The price at the default inputs (priceFor(model, {})). */
  credits: number;
  /** The default clip length (inputs.durationSec.default), null for models without a length. */
  durationSec: number | null;
  pricing: Pricing;
  inputs: ModelInputs;
  /** The price or the endpoint was not confirmed: allowed only together with ownerLocalOnly (or disabled). */
  unverified: boolean;
  /** YYYY-MM-DD: from this UTC day on the model is hidden and takes no new jobs. */
  retireAt: string | null;
  retireAtMs: number | null;
  /** Shown and served only by the owner-local gateway (fal ToS 4(b)(2); unverified models). */
  ownerLocalOnly: boolean;
  enabled: boolean;
  licence: string;
  attribution: string | null;
  /** Own models: the price of a similar API model, shown instead of our cost (04 §4.4). */
  analogueApiUsd: readonly [number, number] | null;
  substitutes: readonly string[];
  /** Sorted by priority. */
  offerings: readonly Offering[];
}

export interface Registry {
  dir: string | null;
  creditUsd: number;
  groups: ReadonlyMap<string, readonly string[]>;
  providers: ReadonlyMap<string, Provider>;
  snapshots: ReadonlyMap<string, Snapshot>;
  licences: ReadonlyMap<string, Licence>;
  models: ReadonlyMap<string, LogicalModel>;
  /** GATEWAY_ALLOW_RECONSTRUCTED=1: the owner accepts reconstructed lists as they are (shown in /health). */
  allowReconstructed: boolean;
}

/** Where a request comes from: a declared country or the IP country (with region for RU and UA). */
export interface Location {
  country: string;
  region?: string | null;
  /** The geo resolver reports the region as occupied (Crimea, DNR, LNR, parts of Kherson/Zaporizhzhia). */
  occupied?: boolean;
}
