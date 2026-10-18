// The licence key set a release pins in assets/license-public.json (К0a №12; src/main/license.ts
// normalizeKeyset reads it): {issuer, audience, keys: [...]} with the site's current kid and, when the site
// publishes one, the next kid of a planned rotation — so the rotation does not wait for an app update.
//
// Accepted inputs (scripts/release.mjs --license-key <file>, or what the site serves — fetchSiteKeys();
// scripts/qa-rebuild.mjs pins what it fetches):
//   - GET /api/license/public-key: {kid, pem, jwk, issuer, audience, next?: {kid, pem, jwk}}
//   - GET /api/license/jwks.json plus the issuer: {issuer, audience?, keys: [JWK, …]} (a JWKS carries no issuer)
//   - a key set already in the pinned shape: {issuer, audience, keys: [{kid, pem} | JWK, …]}
//   - a bare PEM public key (string): one key, no kid — the issuer must then come from `opts.issuer`
// Every key must be an Ed25519 public key; two or more need distinct kids; the set needs an issuer (a pinned
// key without one is not used by the app: the build would show keys_missing and trust nothing).
import crypto from "node:crypto";

export const LICENCE_AUDIENCE = "gargona-desktop";

export class KeysetError extends Error {}

function ed25519(k) {
  let key;
  try {
    if (typeof k?.pem === "string") key = crypto.createPublicKey(k.pem);
    else if (k?.kty === "OKP" && k?.crv === "Ed25519" && typeof k?.x === "string") key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" });
  } catch (e) {
    throw new KeysetError(`a licence key does not parse${k?.kid ? ` (kid ${k.kid})` : ""}: ${e?.message || e}`);
  }
  if (!key) throw new KeysetError(`a licence key is neither a PEM nor an Ed25519 JWK${k?.kid ? ` (kid ${k.kid})` : ""}`);
  if (key.asymmetricKeyType !== "ed25519") throw new KeysetError(`a licence key is ${key.asymmetricKeyType}, not Ed25519${k?.kid ? ` (kid ${k.kid})` : ""}`);
  return String(key.export({ type: "spki", format: "pem" }));
}

/**
 * What the site publishes right now: the JSON of GET <site>/api/license/public-key (the current kid, the
 * issuer and, during a planned rotation, `next`). Feed it to pinnedKeyset(). Throws on a network error or a
 * non-2xx answer (Error, not KeysetError: the site, not the keys, is the problem).
 */
export async function fetchSiteKeys(site, { fetch: get = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const u = `${String(site || "").replace(/\/+$/, "")}/api/license/public-key`;
  const r = await get(u, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
  return r.json();
}

/** Build the pinned key set from any accepted input. Throws KeysetError with a reason a person can act on. */
export function pinnedKeyset(input, opts = {}) {
  const raw = typeof input === "string" ? (input.trim().startsWith("{") ? JSON.parse(input) : { pem: input.trim() }) : input;
  if (!raw || typeof raw !== "object") throw new KeysetError("the licence key input is empty");
  const issuer = String(raw.issuer || opts.issuer || "").trim();
  const audience = String(raw.audience || opts.audience || LICENCE_AUDIENCE).trim();
  const entries = Array.isArray(raw.keys) ? raw.keys : [raw, ...(raw.next && typeof raw.next === "object" ? [raw.next] : [])];
  if (!entries.length) throw new KeysetError("the licence key set has no keys");
  const keys = [];
  for (const k of entries) {
    if (k?.use && k.use !== "sig") continue; // an encryption key of a JWKS is not a licence key
    const pem = ed25519(k);
    const kid = typeof k.kid === "string" ? k.kid.trim() : "";
    if (keys.some((x) => x.pem === pem)) continue;
    if (kid && keys.some((x) => x.kid === kid)) throw new KeysetError(`two different keys share the kid ${kid}`);
    keys.push({ ...(kid ? { kid } : {}), pem, ...(typeof k.issuer === "string" && k.issuer.trim() ? { issuer: k.issuer.trim() } : {}) });
  }
  if (!keys.length) throw new KeysetError("the licence key set has no signing key");
  if (keys.length > 1 && keys.some((k) => !k.kid)) throw new KeysetError("in a set of two or more keys every key needs its kid (a token names the key it was signed with)");
  if (!issuer && keys.some((k) => !k.issuer)) throw new KeysetError("the licence key set has no issuer: the app ignores a pinned key without one (keys_missing). Pass the site's /api/license/public-key JSON, or a set with a top-level issuer");
  return { ...(issuer ? { issuer } : {}), audience, keys };
}
