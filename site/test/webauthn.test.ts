/**
 * The WebAuthn verifier (server/lib/webauthn.ts) against a software authenticator: registration and
 * assertion for ES256, EdDSA and RS256, and every refusal the owner console relies on (24 §4.10).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cborDecode,
  creationOptions,
  requestOptions,
  verifyAssertion,
  verifyRegistration,
  WebAuthnError,
  type RelyingParty,
} from "../server/lib/webauthn.ts";
import { cborEncode, SoftAuthenticator, type SoftAlg } from "./soft-authenticator.ts";

const RP = { id: "gargona.example", name: "Gargona", origin: "https://gargona.example" } satisfies RelyingParty;
const CHALLENGE = Buffer.alloc(64, 7).toString("base64url");

function register(auth: SoftAuthenticator, challenge = CHALLENGE) {
  const opts = creationOptions(RP, { challenge, userId: "dXNlcg", userName: "owner", displayName: "Owner", exclude: [] });
  return verifyRegistration(RP, challenge, auth.create(opts, RP.origin));
}

for (const alg of ["ES256", "EdDSA", "RS256"] as SoftAlg[]) {
  test(`${alg}: a registered passkey verifies an assertion for its challenge only`, () => {
    const auth = new SoftAuthenticator({ alg });
    const reg = register(auth);
    assert.equal(reg.credentialId, auth.id);
    assert.equal(reg.alg, { ES256: -7, EdDSA: -8, RS256: -257 }[alg]);
    assert.deepEqual(reg.transports, ["internal", "hybrid"]);
    const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
    const opChallenge = Buffer.alloc(64, 9).toString("base64url");
    const req = requestOptions(RP, { challenge: opChallenge, allow: [{ id: reg.credentialId }] });
    assert.equal(req.userVerification, "required");
    const ok = verifyAssertion(RP, opChallenge, auth.get(req, RP.origin), stored);
    assert.equal(ok.counter, 0, "a synced passkey keeps counter 0 — not an error");
    // the same assertion for another operation's challenge is refused
    assert.throws(() => verifyAssertion(RP, CHALLENGE, auth.get(req, RP.origin), stored), /challenge mismatch/);
  });
}

test("refusals: wrong origin, rpId, type, missing user verification, foreign key, tampered data", () => {
  const auth = new SoftAuthenticator();
  const reg = register(auth);
  const stored = { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: reg.counter };
  const req = requestOptions(RP, { challenge: CHALLENGE, allow: [] });
  assert.throws(() => verifyAssertion(RP, CHALLENGE, auth.get(req, "https://evil.example"), stored), /origin mismatch/);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, auth.get(req, RP.origin, { rpId: "evil.example" }), stored), /rpId mismatch/);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, auth.get(req, RP.origin, { type: "webauthn.create" }), stored), /type is not webauthn.get/);
  auth.noUv = true;
  assert.throws(() => verifyAssertion(RP, CHALLENGE, auth.get(req, RP.origin), stored), /user not verified/);
  auth.noUv = false;

  const other = new SoftAuthenticator();
  const forged = other.get(req, RP.origin);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, { ...forged, id: auth.id, rawId: auth.id }, stored), /signature: invalid/);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, forged, stored), /unknown id/);

  const good = auth.get(req, RP.origin);
  const ad = Buffer.from(good.response.authenticatorData, "base64url");
  ad[32] ^= 0x08; // flip a flag bit (BE: consistent on its own): the signature covers the authenticator data
  assert.throws(() => verifyAssertion(RP, CHALLENGE, { ...good, response: { ...good.response, authenticatorData: ad.toString("base64url") } }, stored), /signature: invalid/);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, { ...good, response: { ...good.response, signature: "!!" } }, stored), WebAuthnError);

  // registration needs user verification too, and the origin of this site
  const noUv = new SoftAuthenticator({ noUv: true });
  assert.throws(() => register(noUv), /user not verified/);
  const opts = creationOptions(RP, { challenge: CHALLENGE, userId: "dQ", userName: "o", displayName: "O", exclude: [] });
  assert.throws(() => verifyRegistration(RP, CHALLENGE, new SoftAuthenticator().create(opts, "http://gargona.example")), /origin mismatch/);
  assert.throws(() => verifyRegistration(RP, "other", new SoftAuthenticator().create(opts, RP.origin)), /challenge mismatch/);
});

test("a hardware key's counter must grow: a replayed or cloned assertion is refused", () => {
  const auth = new SoftAuthenticator({ counter: 5 });
  const reg = register(auth);
  assert.equal(reg.counter, 5);
  const req = requestOptions(RP, { challenge: CHALLENGE, allow: [] });
  const first = auth.get(req, RP.origin);
  const r1 = verifyAssertion(RP, CHALLENGE, first, { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: 5 });
  assert.equal(r1.counter, 6);
  assert.throws(() => verifyAssertion(RP, CHALLENGE, first, { credentialId: reg.credentialId, publicKey: reg.publicKey, alg: reg.alg, counter: 6 }), /counter/);
});

test("CBOR: maps with negative keys, nesting, truncation and duplicate keys", () => {
  const enc = cborEncode(new Map<any, any>([[1, 2], [-1, Buffer.from("ab")], ["s", [true, null, 300, -500]]]));
  const { value, end } = cborDecode(enc);
  assert.equal(end, enc.length);
  assert.ok(value instanceof Map);
  assert.equal((value as Map<unknown, unknown>).get(1), 2);
  assert.deepEqual((value as Map<unknown, unknown>).get(-1), Buffer.from("ab"));
  assert.deepEqual((value as Map<unknown, unknown>).get("s"), [true, null, 300, -500]);
  assert.throws(() => cborDecode(enc.subarray(0, enc.length - 2)), /truncated/);
  assert.throws(() => cborDecode(Buffer.from([0xa2, 0x01, 0x01, 0x01, 0x02])), /duplicate/);
  assert.throws(() => cborDecode(Buffer.from([0x9f])), /indefinite/);
  let deep = Buffer.from([0x01]);
  for (let i = 0; i < 40; i++) deep = Buffer.concat([Buffer.from([0x81]), deep]);
  assert.throws(() => cborDecode(deep), /too deep/);
});
