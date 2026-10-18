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

export type ModelKind = "video" | "image" | "voice" | "music" | "3d";
export type ModelTier = "own" | "mid" | "premium";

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
  credits: number;
  durationSec: number | null;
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
