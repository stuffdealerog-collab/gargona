/**
 * Licence JWT auth: the site's Ed25519 tokens verified in the site's own key formats; every way to
 * get a bad token through is refused; the HTTP API turns a valid token into the site's user.
 * Cross-checks: RFC 8037 test vectors (thumbprint = the site's kid, EdDSA signatures) and, when the
 * site's dependencies are installed, a token signed with jose exactly as site/server/domain/licence.ts does.
 */
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { kidOf, LicenceError, looksLikeJwt, parseLicenceKeys, verifyLicence, type LicenceVerifier } from "../src/auth/licence.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { createClock, openTestDb, seqIds, T0 } from "./helpers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ISS = "https://gargona.example";
const AUD = "gargona-desktop";
const NOW_S = Math.floor(T0 / 1000);

const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

function token(priv: KeyObject, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const pub = createPublicKey(priv);
  const h = b64({ alg: "EdDSA", kid: kidOf(pub), typ: "JWT", ...header });
  const p = b64(claims);
  return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), priv).toString("base64url")}`;
}

const siteClaims = (over: Record<string, unknown> = {}) => ({
  device_id: "dev-1",
  tier: "studio",
  plan: "pro_month",
  features: ["studio", "claude"],
  state: "active",
  period_end: NOW_S + 20 * 86_400,
  valid_until: NOW_S + 23 * 86_400,
  fph: null,
  iss: ISS,
  aud: AUD,
  sub: "42",
  iat: NOW_S,
  exp: NOW_S + 7 * 86_400,
  jti: "7f0c1d7e-0000-4000-8000-000000000001",
  ...over,
});

const keyPair = () => generateKeyPairSync("ed25519");
const verifier = (...pubs: KeyObject[]): LicenceVerifier => ({ keys: pubs.map((k) => ({ kid: kidOf(k), key: k })), issuer: ISS, audiences: [AUD] });
const refuses = (code: string) => (e: unknown) => e instanceof LicenceError && e.code === code;

test("RFC 8037 vectors: the kid is the JWK thumbprint the site computes; EdDSA signatures verify", () => {
  const x = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";
  const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
  assert.equal(kidOf(pub), "kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k", "RFC 8037 A.3");
  const input = "eyJhbGciOiJFZERTQSJ9.RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc";
  const sig = "hgyY0il_MGCjP0JzlnLWG1PPOt7-09PGcvMg3AIbQR6dWbhijcNR4ki4iylGjg5BhVsPt9g7sVvpAr_MuM0KAg";
  assert.ok(verify(null, Buffer.from(input), pub, Buffer.from(sig, "base64url")), "RFC 8037 A.4");
  const priv = createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", x, d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A" }, format: "jwk" });
  const claims = verifyLicence(token(priv, siteClaims()), verifier(pub), T0);
  assert.equal(claims.sub, "42");
});

test("a token as the site issues it verifies; its claims come through", () => {
  const { privateKey, publicKey } = keyPair();
  const c = verifyLicence(token(privateKey, siteClaims()), verifier(publicKey), T0);
  assert.deepEqual([c.sub, c.device_id, c.plan, c.tier, c.state, c.country], ["42", "dev-1", "pro_month", "studio", "active", null]);
  assert.deepEqual(c.features, ["studio", "claude"]);
  const withCountry = verifyLicence(token(privateKey, siteClaims({ country: "kz", aud: ["other", AUD] })), verifier(publicKey), T0);
  assert.equal(withCountry.country, "KZ");
  assert.ok(looksLikeJwt(token(privateKey, siteClaims())));
  assert.ok(!looksLikeJwt("dev-user-token"));
});

test("every bad token is refused with its reason", () => {
  const { privateKey, publicKey } = keyPair();
  const v = verifier(publicKey);
  const good = token(privateKey, siteClaims());
  const [h, p, s] = good.split(".");
  // alg confusion: "none", and HS256 with the public key as the HMAC secret
  assert.throws(() => verifyLicence(`${b64({ alg: "none", kid: kidOf(publicKey) })}.${p}.`, v, T0), refuses("malformed"));
  assert.throws(() => verifyLicence(`${b64({ alg: "none", kid: kidOf(publicKey) })}.${p}.${s}`, v, T0), refuses("bad_alg"));
  assert.throws(() => verifyLicence(`${b64({ alg: "HS256", kid: kidOf(publicKey) })}.${p}.${s}`, v, T0), refuses("bad_alg"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims(), { crit: ["exp"] }), v, T0), refuses("bad_alg"));
  // a payload changed after signing
  assert.throws(() => verifyLicence(`${h}.${b64(siteClaims({ sub: "1" }))}.${s}`, v, T0), refuses("bad_signature"));
  // signed by a key we do not know, with or without its kid
  const other = keyPair();
  assert.throws(() => verifyLicence(token(other.privateKey, siteClaims()), v, T0), refuses("unknown_key"));
  assert.throws(() => verifyLicence(token(other.privateKey, siteClaims(), { kid: kidOf(publicKey) }), v, T0), refuses("bad_signature"));
  // time
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ exp: NOW_S - 61 })), v, T0), refuses("expired"));
  assert.equal(verifyLicence(token(privateKey, siteClaims({ exp: NOW_S - 30 })), v, T0).sub, "42", "60 s clock skew");
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ iat: NOW_S + 3600, exp: NOW_S + 7200 })), v, T0), refuses("not_yet_valid"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ nbf: NOW_S + 3600 })), v, T0), refuses("not_yet_valid"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ exp: NOW_S + 30 * 86_400 })), v, T0), refuses("bad_claims"), "longer than the site ever issues");
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ exp: "soon" })), v, T0), refuses("bad_claims"));
  // who and for whom
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ iss: "https://evil.example" })), v, T0), refuses("wrong_issuer"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ aud: "gargona-web" })), v, T0), refuses("wrong_audience"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ state: "expired" })), v, T0), refuses("bad_claims"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ sub: "a b" })), v, T0), refuses("bad_claims"));
  assert.throws(() => verifyLicence(token(privateKey, siteClaims({ sub: 42 })), v, T0), refuses("bad_claims"));
  // shape
  assert.throws(() => verifyLicence("a.b", v, T0), refuses("malformed"));
  assert.throws(() => verifyLicence(`${h}.${p}.${s}x!`, v, T0), refuses("malformed"));
  assert.throws(() => verifyLicence(`${b64("not json")}.${p}.${s}`, v, T0), refuses("malformed"));
  assert.throws(() => verifyLicence("x".repeat(9000), v, T0), refuses("malformed"));
});

test("key rotation: tokens of both configured keys verify by kid; a token without kid needs a single key", () => {
  const a = keyPair();
  const b = keyPair();
  const v = verifier(a.publicKey, b.publicKey);
  assert.equal(verifyLicence(token(a.privateKey, siteClaims({ sub: "1" })), v, T0).sub, "1");
  assert.equal(verifyLicence(token(b.privateKey, siteClaims({ sub: "2" })), v, T0).sub, "2");
  const noKid = (priv: KeyObject) => {
    const hd = b64({ alg: "EdDSA", typ: "JWT" });
    const pl = b64(siteClaims());
    return `${hd}.${pl}.${sign(null, Buffer.from(`${hd}.${pl}`), priv).toString("base64url")}`;
  };
  assert.throws(() => verifyLicence(noKid(a.privateKey), v, T0), refuses("unknown_key"));
  assert.equal(verifyLicence(noKid(a.privateKey), verifier(a.publicKey), T0).sub, "42");
});

test("public keys in the site's formats: PEM (with \\n escapes), JWK, JWKS, the /api/license/public-key JSON; private keys and wrong kids refused", () => {
  const { privateKey, publicKey } = keyPair();
  const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
  const kid = kidOf(publicKey);
  const jwk = { ...(publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid, alg: "EdDSA", use: "sig" };
  for (const spec of [pem, pem.replace(/\n/g, "\\n"), JSON.stringify(jwk), JSON.stringify({ keys: [jwk] }), JSON.stringify({ kid, alg: "EdDSA", crv: "Ed25519", jwk, pem, issuer: ISS, audience: AUD })]) {
    const keys = parseLicenceKeys(spec);
    assert.equal(keys.length, 1);
    assert.equal(keys[0].kid, kid);
  }
  // a planned rotation: the site publishes the next key beside the current one (public-key `next`, jwks keys[1])
  const nx = keyPair().publicKey;
  const nextJwk = { ...(nx.export({ format: "jwk" }) as Record<string, unknown>), kid: kidOf(nx), alg: "EdDSA", use: "sig" };
  for (const spec of [JSON.stringify({ kid, alg: "EdDSA", crv: "Ed25519", jwk, pem, issuer: ISS, audience: AUD, next: { kid: kidOf(nx), pem: nx.export({ format: "pem", type: "spki" }).toString(), jwk: nextJwk } }), JSON.stringify({ keys: [jwk, nextJwk] })]) {
    assert.deepEqual(parseLicenceKeys(spec).map((k) => k.kid), [kid, kidOf(nx)], "the current and the next key");
  }
  assert.throws(() => parseLicenceKeys(privateKey.export({ format: "pem", type: "pkcs8" }).toString()), /private key/);
  assert.throws(() => parseLicenceKeys(JSON.stringify(privateKey.export({ format: "jwk" }))), /private JWK/);
  assert.throws(() => parseLicenceKeys(JSON.stringify({ ...jwk, kid: "not-the-thumbprint" })), /does not match/);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "pem", type: "spki" }).toString();
  assert.throws(() => parseLicenceKeys(rsa), /Ed25519/);
  assert.throws(() => loadConfig({ GATEWAY_LICENCE_PUBLIC_KEYS: pem }), /GATEWAY_LICENCE_ISSUER is required/);
  assert.throws(() => loadConfig({ GATEWAY_LICENCE_ISSUER: ISS }), /no licence public key/);
  const cfg = loadConfig({ GATEWAY_LICENCE_PUBLIC_KEYS: pem.replace(/\n/g, "\\n"), GATEWAY_LICENCE_ISSUER: ISS });
  assert.deepEqual([cfg.licence?.keys[0].kid, cfg.licence?.issuer, cfg.licence?.audiences], [kid, ISS, [AUD]]);
});

test("compatibility: a token signed with jose exactly like the site's issueLicence verifies", async (t) => {
  const josePath = path.resolve(HERE, "../../site/node_modules/jose/dist/webapi/index.js");
  if (!fs.existsSync(josePath)) return t.skip("site dependencies are not installed (npm install in site/)");
  // The part of jose the site uses (typed here, so the gateway's typecheck never needs site/node_modules).
  interface Signer {
    setProtectedHeader(h: Record<string, unknown>): Signer;
    setIssuer(v: string): Signer;
    setAudience(v: string): Signer;
    setSubject(v: string): Signer;
    setIssuedAt(v: number): Signer;
    setExpirationTime(v: number): Signer;
    setJti(v: string): Signer;
    sign(k: KeyObject): Promise<string>;
  }
  const jose = (await import(pathToFileURL(josePath).href)) as {
    calculateJwkThumbprint(jwk: Record<string, string>): Promise<string>;
    SignJWT: new (claims: Record<string, unknown>) => Signer;
  };
  const { privateKey, publicKey } = keyPair();
  const kid = await jose.calculateJwkThumbprint({ kty: "OKP", crv: "Ed25519", x: (publicKey.export({ format: "jwk" }) as { x: string }).x });
  assert.equal(kid, kidOf(publicKey), "the same kid as the site's");
  const { iss: _i, aud: _a, sub: _s, iat: _t, exp: _e, jti: _j, ...claims } = siteClaims();
  const signed = await new jose.SignJWT({ ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid, typ: "JWT" })
    .setIssuer(ISS)
    .setAudience(AUD)
    .setSubject("42")
    .setIssuedAt(NOW_S)
    .setExpirationTime(NOW_S + 7 * 86_400)
    .setJti("jti-1")
    .sign(privateKey);
  const c = verifyLicence(signed, verifier(publicKey), T0);
  assert.deepEqual([c.sub, c.plan, c.jti], ["42", "pro_month", "jti-1"]);
});

test("HTTP: a licence token is the site's user; a refused token is 401 with the reason; static tokens still work; the token's country routes", async () => {
  const { privateKey, publicKey } = keyPair();
  const clock = createClock();
  const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_LICENCE_PUBLIC_KEYS: pem, GATEWAY_LICENCE_ISSUER: ISS, GATEWAY_TOKENS: "tok-owner=admin:owner", GATEWAY_TRUST_GEO_HEADERS: "1" }),
    db: await openTestDb(),
    adapters: new Map([["runpod", createMockProvider("runpod")]]),
    now: clock.fn,
    ids: seqIds("l"),
  });
  const app = createApp(gw);
  const call = async (p: string, bearer: string, headers: Record<string, string> = {}) => {
    const res = await app.request(p, { headers: { authorization: `Bearer ${bearer}`, ...headers } });
    return { status: res.status, body: (await res.json()) as any };
  };
  assert.equal((await call("/health", "x")).body.licenceAuth, true);
  const tok = token(privateKey, siteClaims());
  const bal = await call("/v1/balance", tok);
  assert.equal(bal.status, 200);
  assert.equal(bal.body.available, 0);
  assert.ok(await gw.db.get("SELECT id FROM users WHERE id = '42'"), "the account row of the site's user");
  const expired = await call("/v1/balance", token(privateKey, siteClaims({ exp: NOW_S - 3600 })));
  assert.deepEqual([expired.status, expired.body.error, expired.body.reason], [401, "unauthorized", "expired"]);
  assert.equal((await call("/v1/balance", token(keyPair().privateKey, siteClaims()))).body.reason, "unknown_key");
  assert.equal((await call("/admin/audit", tok)).status, 403, "a licence makes a user, never an admin");
  assert.equal((await call("/admin/audit", "tok-owner")).status, 200);
  // The site's country claim (once added) is the declared country for routing.
  const kz = token(privateKey, siteClaims({ sub: "43", country: "KZ" }));
  const r = await call("/v1/route/anthropic", kz, { "x-gargona-geo-country": "KZ" });
  assert.deepEqual([r.body.ok, r.body.reason], [true, "ok"]);
  const noCountry = await call("/v1/route/anthropic", tok, { "x-gargona-geo-country": "KZ" });
  assert.equal(noCountry.body.reason, "declared_unknown", "without the claim and without an account country nothing routes");
  await gw.close();
});
