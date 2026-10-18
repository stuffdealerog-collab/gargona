/**
 * Known-answer tests for the hand-written WebAuthn verifier (server/lib/webauthn.ts), from bytes we did not
 * produce: the W3C Web Authentication Level 3 §16 test vectors (test/fixtures/webauthn-l3-vectors.json, copied
 * verbatim; RP ID example.org, origin https://example.org). Our SoftAuthenticator could share the verifier's
 * misconceptions; these vectors cannot. Where a vector lacks the UV flag (the owner console requires it), the
 * verifier must refuse exactly for UV, and the signature is checked independently with the key it parsed.
 */
import assert from "node:assert/strict";
import { createECDH, createHash, constants as cryptoConstants, verify as cryptoVerify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  b64url,
  cborDecode,
  coseToPublicKey,
  keyFromSpki,
  parseAuthenticatorData,
  verifyAssertion,
  verifyRegistration,
  WebAuthnError,
  type AssertionResponseJSON,
  type RegistrationResponseJSON,
  type RelyingParty,
} from "../server/lib/webauthn.ts";

interface Vector {
  registration: { challenge: string; credential_private_key: string | null; credential_id: string; clientDataJSON: string; attestationObject: string };
  authentication: { challenge: string; authenticatorData: string; clientDataJSON: string; signature: string };
}

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "webauthn-l3-vectors.json");
const V = JSON.parse(fs.readFileSync(FIXTURE, "utf8")) as Record<string, Vector>;
const RP: RelyingParty = { id: "example.org", name: "Example", origin: "https://example.org" };
const hex = (h: string) => Buffer.from(h, "hex");
const ch = (h: string) => b64url(hex(h));

function regCred(v: Vector, attestationObject = hex(v.registration.attestationObject)): RegistrationResponseJSON {
  const id = ch(v.registration.credential_id);
  return { id, rawId: id, type: "public-key", response: { clientDataJSON: ch(v.registration.clientDataJSON), attestationObject: b64url(attestationObject) } };
}

function authCred(v: Vector, over: { authenticatorData?: Buffer; signature?: Buffer } = {}): AssertionResponseJSON {
  const id = ch(v.registration.credential_id);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: ch(v.authentication.clientDataJSON),
      authenticatorData: b64url(over.authenticatorData ?? hex(v.authentication.authenticatorData)),
      signature: b64url(over.signature ?? hex(v.authentication.signature)),
    },
  };
}

/** The credential key straight from the attestation object (no UV check involved). */
function attestedKey(v: Vector) {
  const att = cborDecode(hex(v.registration.attestationObject)).value as Map<unknown, unknown>;
  const ad = parseAuthenticatorData(att.get("authData") as Buffer);
  return { ...coseToPublicKey(ad.cosePublicKey), flags: ad.flags };
}

/** The signature of the authentication vector, verified with Node directly. */
function signatureHolds(v: Vector, key: ReturnType<typeof attestedKey>["key"], alg: number): boolean {
  const signed = Buffer.concat([hex(v.authentication.authenticatorData), createHash("sha256").update(hex(v.authentication.clientDataJSON)).digest()]);
  const sig = hex(v.authentication.signature);
  if (alg === -7) return cryptoVerify("sha256", signed, { key, dsaEncoding: "der" }, sig);
  if (alg === -8) return cryptoVerify(null, signed, key, sig);
  return cryptoVerify("sha256", signed, { key, padding: cryptoConstants.RSA_PKCS1_PADDING }, sig);
}

const refuses = (fn: () => unknown, message: RegExp) => assert.throws(fn, (e: unknown) => e instanceof WebAuthnError && message.test(e.message));

for (const name of ["packed-es256", "tpm-es256"] as const) {
  test(`L3 vector ${name}: registration and assertion verify; the parsed key is the vector's private key's public half`, () => {
    const v = V[name];
    const reg = verifyRegistration(RP, ch(v.registration.challenge), regCred(v));
    assert.equal(reg.alg, -7);
    assert.equal(reg.credentialId, ch(v.registration.credential_id));
    assert.equal(reg.backedUp, false, "BE without BS: eligible, not backed up");
    // independent of our COSE parsing: derive the public point from the private key the vector publishes
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(hex(v.registration.credential_private_key!));
    const point = ecdh.getPublicKey();
    const jwk = keyFromSpki(reg.publicKey).export({ format: "jwk" }) as { x: string; y: string };
    assert.equal(Buffer.from(jwk.x, "base64url").toString("hex"), point.subarray(1, 33).toString("hex"));
    assert.equal(Buffer.from(jwk.y, "base64url").toString("hex"), point.subarray(33, 65).toString("hex"));

    const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
    assert.deepEqual(verifyAssertion(RP, ch(v.authentication.challenge), authCred(v), stored), { counter: 0 });
    // and every part of it matters
    const sig = hex(v.authentication.signature);
    sig[sig.length - 1] ^= 0x01;
    refuses(() => verifyAssertion(RP, ch(v.authentication.challenge), authCred(v, { signature: sig }), stored), /signature: invalid/);
    refuses(() => verifyAssertion(RP, ch(v.registration.challenge), authCred(v), stored), /challenge mismatch/);
    refuses(() => verifyAssertion({ ...RP, origin: "https://example.com" }, ch(v.authentication.challenge), authCred(v), stored), /origin mismatch/);
    refuses(() => verifyAssertion({ ...RP, id: "example.com" }, ch(v.authentication.challenge), authCred(v), stored), /rpId mismatch/);
    refuses(() => verifyRegistration(RP, ch(v.authentication.challenge), regCred(v)), /challenge mismatch/);
  });
}

test("L3 vector packed-self-es256: a synced credential (BE+BS) registers as backed up; its assertion has no UV and is refused for exactly that", () => {
  const v = V["packed-self-es256"];
  const reg = verifyRegistration(RP, ch(v.registration.challenge), regCred(v));
  assert.equal(reg.backedUp, true);
  const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
  refuses(() => verifyAssertion(RP, ch(v.authentication.challenge), authCred(v), stored), /user not verified/);
  assert.equal(signatureHolds(v, keyFromSpki(reg.publicKey), -7), true, "the signature itself is valid for the parsed key");
});

test("L3 vector packed-rs256: an RS256 key (≥ 2048 bits) parses from COSE and its PKCS#1 v1.5 signature holds", () => {
  const v = V["packed-rs256"];
  const reg = verifyRegistration(RP, ch(v.registration.challenge), regCred(v));
  assert.equal(reg.alg, -257);
  const key = keyFromSpki(reg.publicKey);
  assert.ok((key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048);
  assert.equal(signatureHolds(v, key, -257), true);
  const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
  refuses(() => verifyAssertion(RP, ch(v.authentication.challenge), authCred(v), stored), /user not verified/);
});

test("L3 vectors without UV at registration (none-es256 with BE+BS, packed-eddsa): refused for UV; the parsed keys verify the signatures", () => {
  for (const [name, alg] of [["none-es256", -7], ["packed-eddsa", -8]] as const) {
    const v = V[name];
    refuses(() => verifyRegistration(RP, ch(v.registration.challenge), regCred(v)), /user not verified/);
    const k = attestedKey(v);
    assert.equal(k.alg, alg);
    assert.equal(signatureHolds(v, k.key, alg), true, `${name}: signature`);
  }
});

test("L3 vector none-es256-crossOrigin: a cross-origin ceremony is refused", () => {
  const v = V["none-es256-crossOrigin"];
  refuses(() => verifyRegistration(RP, ch(v.registration.challenge), regCred(v)), /cross-origin/);
  const k = attestedKey(v);
  const stored = { credentialId: ch(v.registration.credential_id), publicKey: k.key.export({ type: "spki", format: "der" }) as Buffer, alg: k.alg, counter: 0 };
  refuses(() => verifyAssertion(RP, ch(v.authentication.challenge), authCred(v), stored), /cross-origin/);
});

test("BS without BE is refused at registration and at assertion", () => {
  const v = V["packed-es256"];
  // registration: flip the flags byte inside the attestation object (same length: the CBOR stays valid)
  const att = hex(v.registration.attestationObject);
  const rpIdHash = createHash("sha256").update(RP.id).digest();
  const at = att.indexOf(rpIdHash) + 32;
  assert.ok(at > 32);
  att[at] = (att[at] & ~0x08) | 0x10;
  refuses(() => verifyRegistration(RP, ch(v.registration.challenge), regCred(v, att)), /backup state without backup eligibility/);
  // assertion: the flags are checked before the signature
  const reg = verifyRegistration(RP, ch(v.registration.challenge), regCred(v));
  const ad = hex(v.authentication.authenticatorData);
  ad[32] = (ad[32] & ~0x08) | 0x10;
  const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
  refuses(() => verifyAssertion(RP, ch(v.authentication.challenge), authCred(v, { authenticatorData: ad }), stored), /backup state without backup eligibility/);
});
