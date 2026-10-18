// The cloud brain's region route through the E6.4 registry (E7.4): route_ok("anthropic", request) of
// gateway/src/registry/route.ts decides, with its dated snapshots, verified-only rule (13 №132),
// pending confirmations, occupied territories and KYB. This adapter only translates both ways, so the
// cloud brain package does not depend on the gateway package:
//
//   import { routeOk } from "../registry/route.ts";
//   const region = registryRegionPolicy((provider, req) => routeOk(gw.registry, provider, req));
//   const input = regionInputFromLocations(account.declared, requestLocation(c, ...), account.kybRestricted);
//
// The types below are structural mirrors of the gateway's Location, RouteRequest and RouteDecision (a
// test runs the real routeOk through this adapter). The decision keeps the registry's own reason in
// `detail` for the route.decided log event; the creator sees only the text for the mapped reason.
import { countryCode, type RegionInput, type RegionPolicy, type RouteDecision, type RouteReason } from "./region.ts";

/** gateway/src/registry/types.ts Location. */
export interface RegistryLocation {
  country: string;
  region?: string | null;
  occupied?: boolean;
}

/** gateway/src/registry/route.ts RouteRequest. */
export interface RegistryRouteRequest {
  declared: RegistryLocation | null;
  ip: RegistryLocation | null;
  kybRestricted?: boolean;
  at?: number;
}

/** gateway/src/registry/route.ts RouteDecision (the fields this adapter reads). */
export interface RegistryRouteDecision {
  ok: boolean;
  provider: string;
  reason: string;
  basis: "declared" | "ip" | "kyb" | null;
  snapshotId: string | null;
}

export type RegistryRouteOk = (provider: string, req: RegistryRouteRequest) => RegistryRouteDecision;

function location(country: string | null | undefined, region: string | null | undefined, occupied?: boolean): RegistryLocation | null {
  // A malformed or pseudo code is "unknown", never a country that happens to be off the list.
  const c = countryCode(country);
  if (!c) return null;
  const r = typeof region === "string" && region.trim() ? region.trim().toUpperCase() : null;
  return { country: c, region: r, ...(occupied ? { occupied: true } : {}) };
}

/** The registry request for the brain's region input (country codes only; the IP never reaches either). */
export function registryRequest(input: RegionInput, at?: number): RegistryRouteRequest {
  return {
    declared: location(input.declaredCountry, input.declaredSubdivision),
    ip: location(input.ipCountry, input.ipSubdivision, input.ipOccupied),
    kybRestricted: !!input.kybRestricted,
    ...(at !== undefined ? { at } : {}),
  };
}

/** The brain's region input from the gateway's locations (account declaration and geo headers). */
export function regionInputFromLocations(declared: RegistryLocation | null | undefined, ip: RegistryLocation | null | undefined, kybRestricted = false): RegionInput {
  return {
    declaredCountry: declared?.country ?? null,
    declaredSubdivision: declared?.region ?? null,
    ipCountry: ip?.country ?? null,
    ipSubdivision: ip?.region ?? null,
    ...(ip?.occupied ? { ipOccupied: true } : {}),
    kybRestricted,
  };
}

/** The registry's reason in the brain's terms (the text the creator gets depends on it). */
export function mapRegistryReason(reason: string, basis: RegistryRouteDecision["basis"]): RouteReason {
  const byBasis = (declared: RouteReason, ip: RouteReason): RouteReason => (basis === "declared" ? declared : ip);
  switch (reason) {
    case "ok":
      return "ok";
    case "declared_unknown":
    case "ip_unknown":
    case "region_unknown":
      return "unknown_location";
    case "country_excluded":
      return byBasis("declared_country", "ip_country");
    case "region_excluded":
    case "occupied_territory":
      return byBasis("declared_subdivision", "ip_subdivision");
    // On the list as written down, but not checked against the live page, or not yet confirmed in writing.
    case "unverified_country":
    case "pending_written_confirmation":
      return "unverified";
    case "kyb_unsupported_control":
      return "kyb";
    default:
      // unknown_provider, no_snapshot, or a reason this version does not know: fail closed.
      return "unavailable";
  }
}

export interface RegistryRegionOptions {
  /** Registry provider id of our brain account (default "anthropic"). */
  provider?: string;
  /** Decision time for the snapshot choice (default: the registry's own now). */
  now?: () => number;
}

/**
 * A RegionPolicy backed by the registry. Anything the registry answers that is not a plain "ok" for
 * the asked provider sends the task away from Anthropic; so does a registry that throws.
 */
export function registryRegionPolicy(routeOk: RegistryRouteOk, opts: RegistryRegionOptions = {}): RegionPolicy {
  const provider = opts.provider || "anthropic";
  return {
    decide(input: RegionInput): RouteDecision {
      let d: RegistryRouteDecision;
      try {
        d = routeOk(provider, registryRequest(input, opts.now?.()));
      } catch {
        return { provider: "alt", ok: false, reason: "unavailable", snapshot: "none", basis: null, detail: "registry_error" };
      }
      const reason = d.ok && d.reason === "ok" && d.provider === provider ? "ok" : mapRegistryReason(d.reason === "ok" ? "mismatch" : d.reason, d.basis);
      const snapshot = d.snapshotId || "none";
      if (reason === "ok") return { provider: "anthropic", ok: true, reason, snapshot, basis: null, detail: d.reason };
      return { provider: "alt", ok: false, reason, snapshot, basis: d.basis, detail: d.reason };
    },
  };
}
