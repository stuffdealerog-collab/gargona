/**
 * Licence JWT verification (E6.1 «авторизация по лицензионному JWT»): the app calls the gateway with
 * the licence token the site issued (site/server/domain/licence.ts) — an Ed25519 (EdDSA) JWT with
 * `kid` = the RFC 7638 thumbprint of the public key, `iss` = the site's public origin, `aud` =
 * "gargona-desktop", `sub` = the site's user id, `exp` ≤ 7 days ahead.
 *
 * Keys in the site's own formats: SPKI PEM (licence-ed25519.pub.pem), a JWK or JWKS, or the JSON of
 * GET /api/license/public-key ({ kid, jwk, pem, issuer, audience }). Several keys may be configured
 * at once for a rotation; a token is checked only against the key its `kid` names.
 *
 * Refused: any alg but EdDSA (no "none", no HS256 with the public key as a secret), a `crit` header,
 * an unknown kid, a bad signature, a wrong issuer or audience, expiry (60 s skew), a token issued in
 * the future or living longer than `maxTtlSec`, a state other than active / grace, a malformed `sub`.
 * The machine binding `fph` is the app's check (the gateway never sees the fingerprint).
 *
 * Revocation is checked by the HTTP auth after this (site/revocations.ts: the site's list of revoked
 * tokens, devices and users, synced every minute). Not checked: the machine binding on the server side
 * (the gateway never sees the fingerprint; a copied token works anywhere until it expires or is revoked).
 */
import { createHash, createPublicKey, verify as verifySig, type KeyObject } from "node:crypto";
import fs from "node:fs";

export type LicenceErrorCode =
  | "malformed"
  | "bad_alg"
  | "unknown_key"
  | "bad_signature"
  | "expired"
  | "not_yet_valid"
  | "wrong_issuer"
  | "wrong_audience"
  | "bad_claims";

export class LicenceError extends Error {
  readonly code: LicenceErrorCode;
  constructor(code: LicenceErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface LicenceKey {
  kid: string;
  key: KeyObject;
}

/** What the gateway uses of the site's LicenceClaims (site/src/shared/api-types.ts). */
export interface LicenceClaims {
  iss: string;
  aud: string | string[];
  sub: string;
  device_id: string | null;
  tier: string | null;
  plan: string | null;
  features: string[];
  state: "active" | "grace";
  iat: number;
  /** `iat_ms` when the site adds it (handoff to stream 7): the issue instant in ms, within the second of `iat`. */
  iatMs: number | null;
  exp: number;
  jti: string | null;
  /** Declared country / region (ISO 3166-2), once the site puts them in the token (handoff to stream 7). */
  country: string | null;
  region: string | null;
  /**
   * The site's region profile: the site writes `region: "std" | "ru_by"` (site/server/domain/licence.ts),
   * which is not an ISO subdivision; it is kept here and never read as a declared region.
   */
  regionProfile: "std" | "ru_by" | null;
}

export interface LicenceVerifier {
  keys: readonly LicenceKey[];
  issuer: string;
  audiences: readonly string[];
  clockSkewSec?: number;
  /** Longest accepted lifetime (exp - iat); the site issues ≤ 7 days. Default 8 days. */
  maxTtlSec?: number;
}

const b64url = (s: string): Buffer => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new LicenceError("malformed", "not base64url");
  return Buffer.from(s, "base64url");
};
const json = (s: string): Record<string, unknown> => {
  let v: unknown;
  try {
    v = JSON.parse(b64url(s).toString("utf8"));
  } catch (e) {
    if (e instanceof LicenceError) throw e;
    throw new LicenceError("malformed", "segment is not JSON");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new LicenceError("malformed", "segment is not a JSON object");
  return v as Record<string, unknown>;
};

/** RFC 7638 thumbprint of an Ed25519 public key (what jose's calculateJwkThumbprint gives the site's `kid`). */
export function kidOf(key: KeyObject): string {
  const jwk = key.export({ format: "jwk" }) as { kty?: string; crv?: string; x?: string };
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.x) throw new Error("licence key must be an Ed25519 public key");
  return createHash("sha256").update(`{"crv":"Ed25519","kty":"OKP","x":"${jwk.x}"}`).digest("base64url");
}

function fromKeyObject(key: KeyObject, kid?: string): LicenceKey {
  const pub = key.type === "private" ? createPublicKey(key) : key;
  if (pub.asymmetricKeyType !== "ed25519") throw new Error("licence key must be Ed25519");
  const own = kidOf(pub);
  if (kid && kid !== own) throw new Error(`licence key kid ${kid} does not match its thumbprint ${own}`);
  return { kid: own, key: pub };
}

const fromJwk = (jwk: Record<string, unknown>): LicenceKey => {
  if (jwk.d !== undefined) throw new Error("a private JWK was given as a licence public key: only the public part belongs here");
  return fromKeyObject(createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x } as never, format: "jwk" }), typeof jwk.kid === "string" ? jwk.kid : undefined);
};

/**
 * Parse public keys from GATEWAY_LICENCE_PUBLIC_KEYS / the key file: PEM blocks (the env may carry
 * "\n" for newlines, like the site's .env), a JWK, a JWKS, or the site's public-key JSON.
 */
export function parseLicenceKeys(spec: string): LicenceKey[] {
  const trimmed = spec.trim();
  if (!trimmed) return [];
  const isJson = trimmed.startsWith("{") || trimmed.startsWith("[");
  // An env value may carry a PEM with literal "\n" (like the site's .env); JSON keeps its own escapes.
  const text = isJson ? trimmed : trimmed.replace(/\\n/g, "\n");
  if (isJson) {
    const v = JSON.parse(text) as unknown;
    const list: Record<string, unknown>[] = Array.isArray(v)
      ? (v as Record<string, unknown>[])
      : Array.isArray((v as { keys?: unknown }).keys)
        ? ((v as { keys: Record<string, unknown>[] }).keys)
        : (v as { jwk?: unknown }).jwk
          ? // the site's public-key JSON: the current key and, during a planned rotation, the next one
            [(v as { jwk: Record<string, unknown> }).jwk, ...((v as { next?: { jwk?: Record<string, unknown> } }).next?.jwk ? [(v as { next: { jwk: Record<string, unknown> } }).next.jwk] : [])]
          : [v as Record<string, unknown>];
    return list.map(fromJwk);
  }
  const blocks = text.match(/-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/g) ?? [];
  if (!blocks.length) throw new Error("no PEM block or JSON key found");
  return blocks.map((pem) => {
    if (/PRIVATE KEY/.test(pem)) throw new Error("a private key was given as a licence public key: only the public part belongs here");
    return fromKeyObject(createPublicKey(pem));
  });
}

export function loadLicenceKeys(opts: { inline?: string | null; file?: string | null }): LicenceKey[] {
  const keys = [...(opts.inline ? parseLicenceKeys(opts.inline) : []), ...(opts.file ? parseLicenceKeys(fs.readFileSync(opts.file, "utf8")) : [])];
  const seen = new Set<string>();
  return keys.filter((k) => (seen.has(k.kid) ? false : (seen.add(k.kid), true)));
}

const SUB = /^[A-Za-z0-9_.:@-]{1,64}$/;
const COUNTRY = /^[A-Z]{2}$/;

/** Verify a licence JWT; returns its claims or throws LicenceError. `nowMs` for tests. */
export function verifyLicence(token: string, v: LicenceVerifier, nowMs: number = Date.now()): LicenceClaims {
  if (typeof token !== "string" || token.length > 8192) throw new LicenceError("malformed", "token too long");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) throw new LicenceError("malformed", "not a compact JWS");
  const header = json(parts[0]);
  if (header.alg !== "EdDSA") throw new LicenceError("bad_alg", `alg ${String(header.alg)} is not accepted`);
  if (header.crit !== undefined) throw new LicenceError("bad_alg", "crit headers are not supported");
  if (header.typ !== undefined && header.typ !== "JWT") throw new LicenceError("malformed", "typ must be JWT");
  const kid = typeof header.kid === "string" ? header.kid : null;
  const key = kid ? v.keys.find((k) => k.kid === kid) : v.keys.length === 1 ? v.keys[0] : undefined;
  if (!key) throw new LicenceError("unknown_key", kid ? `unknown signing key ${kid}` : "token without kid and several keys configured");
  const sig = b64url(parts[2]);
  if (sig.length !== 64 || !verifySig(null, Buffer.from(`${parts[0]}.${parts[1]}`), key.key, sig)) throw new LicenceError("bad_signature", "signature does not verify");

  const c = json(parts[1]);
  const now = Math.floor(nowMs / 1000);
  const skew = v.clockSkewSec ?? 60;
  const num = (k: string): number => {
    const x = c[k];
    if (typeof x !== "number" || !Number.isFinite(x)) throw new LicenceError("bad_claims", `${k} must be a number`);
    return x;
  };
  const exp = num("exp");
  const iat = num("iat");
  // The issue instant in ms when the site adds it (`iat_ms`, within the second of `iat`): revocations
  // published in ms (`beforeMs`) then tell a token issued just after a revocation from one just before.
  const iatMs = typeof c.iat_ms === "number" && Number.isSafeInteger(c.iat_ms) && Math.floor(c.iat_ms / 1000) === iat ? c.iat_ms : null;
  if (exp <= now - skew) throw new LicenceError("expired", "licence token expired");
  if (iat > now + skew) throw new LicenceError("not_yet_valid", "issued in the future");
  if (c.nbf !== undefined && num("nbf") > now + skew) throw new LicenceError("not_yet_valid", "not valid yet");
  if (exp - iat > (v.maxTtlSec ?? 8 * 86_400)) throw new LicenceError("bad_claims", "lifetime longer than the site ever issues");
  if (c.iss !== v.issuer) throw new LicenceError("wrong_issuer", "issuer does not match");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.some((a) => typeof a === "string" && v.audiences.includes(a))) throw new LicenceError("wrong_audience", "audience does not match");
  if (typeof c.sub !== "string" || !SUB.test(c.sub)) throw new LicenceError("bad_claims", "sub must be the site's user id");
  if (c.state !== "active" && c.state !== "grace") throw new LicenceError("bad_claims", "licence is not active");
  const str = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : null);
  const country = str("country")?.toUpperCase() ?? null;
  const rawRegion = str("region");
  const regionProfile = rawRegion === "std" || rawRegion === "ru_by" ? rawRegion : null;
  const region = rawRegion && !regionProfile && /^[A-Za-z]{2}-[A-Za-z0-9]{1,3}$/.test(rawRegion) ? rawRegion.toUpperCase() : null;
  return {
    iss: c.iss as string,
    aud: c.aud as string | string[],
    sub: c.sub,
    device_id: str("device_id"),
    tier: str("tier"),
    plan: str("plan"),
    features: Array.isArray(c.features) ? c.features.filter((f): f is string => typeof f === "string") : [],
    state: c.state,
    iat,
    iatMs,
    exp,
    jti: str("jti"),
    country: country && COUNTRY.test(country) ? country : null,
    region,
    regionProfile,
  };
}

/**
 * Another EdDSA JWT the site signs with its licence key (the revocation list: `typ` "revocations+jwt",
 * `aud` "gargona-gateway"): same key set, same refusals as a licence token (alg, crit, kid, signature,
 * issuer, audience, expiry with 60 s skew, issued in the future), plus the exact `typ`. Returns the payload.
 */
export function verifySiteJwt(
  token: string,
  v: { keys: readonly LicenceKey[]; issuer: string; audience: string; typ: string; maxLifetimeSec?: number; requireKid?: boolean },
  nowMs: number = Date.now(),
): Record<string, unknown> {
  if (typeof token !== "string" || token.length > 1_000_000) throw new LicenceError("malformed", "token too long");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) throw new LicenceError("malformed", "not a compact JWS");
  const header = json(parts[0]);
  if (header.alg !== "EdDSA") throw new LicenceError("bad_alg", `alg ${String(header.alg)} is not accepted`);
  if (header.crit !== undefined) throw new LicenceError("bad_alg", "crit headers are not supported");
  if (header.typ !== v.typ) throw new LicenceError("malformed", `typ must be ${v.typ}`);
  if (v.requireKid && typeof header.kid !== "string") throw new LicenceError("unknown_key", "token without kid");
  const kid = typeof header.kid === "string" ? header.kid : null;
  const key = kid ? v.keys.find((k) => k.kid === kid) : v.keys.length === 1 ? v.keys[0] : undefined;
  if (!key) throw new LicenceError("unknown_key", kid ? `unknown signing key ${kid}` : "token without kid and several keys configured");
  const sig = b64url(parts[2]);
  if (sig.length !== 64 || !verifySig(null, Buffer.from(`${parts[0]}.${parts[1]}`), key.key, sig)) throw new LicenceError("bad_signature", "signature does not verify");
  const c = json(parts[1]);
  const now = Math.floor(nowMs / 1000);
  if (typeof c.exp !== "number" || c.exp <= now - 60) throw new LicenceError("expired", "token expired");
  if (typeof c.iat !== "number" || c.iat > now + 60) throw new LicenceError("not_yet_valid", "issued in the future");
  // A list signed to live longer than the site's TTL (plus the skew) could be replayed for that long.
  if (v.maxLifetimeSec !== undefined && c.exp - c.iat > v.maxLifetimeSec + 60) throw new LicenceError("bad_claims", "lifetime longer than the site ever issues");
  if (c.iss !== v.issuer) throw new LicenceError("wrong_issuer", "issuer does not match");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(v.audience)) throw new LicenceError("wrong_audience", "audience does not match");
  return c;
}

/** A bearer value shaped like a JWS (three base64url parts, the first decoding to a JSON header). */
export const looksLikeJwt = (s: string): boolean => /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(s);
