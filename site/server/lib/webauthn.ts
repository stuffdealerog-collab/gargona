/**
 * WebAuthn (passkeys) for the owner (Obsidian «24 Кабинет, оплата и ключи» §4.10): registration and
 * assertion checks, with no dependency beyond node:crypto.
 *
 * Why not @simplewebauthn/server (named in 24 §4.10): the site adds no new package for К0a (no network
 * installs from the agents, a smaller supply chain on the server that signs licences). What the owner
 * console needs is narrow, and every step below follows the WebAuthn Level 3 «verify» algorithms:
 * - registration: clientData type/challenge/origin, the authenticator data (rpIdHash, UP and UV flags,
 *   attested credential data), the COSE public key (ES256, EdDSA, RS256). Attestation is requested as
 *   "none" and the statement is not used for trust: trust in a new key comes from the owner bootstrap
 *   link (one-time, 10 minutes, Telegram id from ADMIN_TELEGRAM_IDS) or from a confirmation by an
 *   existing passkey, never from the authenticator model;
 * - assertion: the same checks plus the signature over authenticatorData ‖ SHA-256(clientDataJSON) and
 *   the signature counter (synced passkeys report 0 — not an error; a counter that is in use must grow);
 * - both: the backup flags are consistent (BS only with BE).
 * Checked against known answers, not only against our own SoftAuthenticator: the W3C WebAuthn L3 §16 test
 * vectors (ES256 none/packed/TPM, RS256, Ed25519, a synced credential with BE+BS, crossOrigin) in
 * test/webauthn-kat.test.ts. Switching to @simplewebauthn/server later changes only this file.
 */
import { createHash, createPublicKey, constants as cryptoConstants, verify as cryptoVerify, type KeyObject } from "node:crypto";

// ── base64url ─────────────────────────────────────────────────────────────────

const B64URL = /^[A-Za-z0-9_-]*$/;

export function b64urlDecode(s: unknown, field = "value"): Buffer {
  if (typeof s !== "string" || !B64URL.test(s) || s.length > 100_000) throw new WebAuthnError(`${field}: not base64url`);
  return Buffer.from(s, "base64url");
}

export const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");

export class WebAuthnError extends Error {}

// ── CBOR (RFC 8949): the subset authenticators use ─────────────────────────────

export type CborValue = number | bigint | string | Buffer | boolean | null | undefined | CborValue[] | Map<CborValue, CborValue>;

const MAX_DEPTH = 16;

/** Decode one CBOR item starting at `offset`; returns the value and the offset after it. */
export function cborDecode(buf: Buffer, offset = 0, depth = 0): { value: CborValue; end: number } {
  if (depth > MAX_DEPTH) throw new WebAuthnError("cbor: too deep");
  if (offset >= buf.length) throw new WebAuthnError("cbor: truncated");
  const first = buf[offset];
  const major = first >> 5;
  const info = first & 0x1f;
  let pos = offset + 1;
  const need = (n: number) => {
    if (pos + n > buf.length) throw new WebAuthnError("cbor: truncated");
  };
  let arg: number | bigint;
  if (info < 24) arg = info;
  else if (info === 24) {
    need(1);
    arg = buf[pos];
    pos += 1;
  } else if (info === 25) {
    need(2);
    arg = buf.readUInt16BE(pos);
    pos += 2;
  } else if (info === 26) {
    need(4);
    arg = buf.readUInt32BE(pos);
    pos += 4;
  } else if (info === 27) {
    need(8);
    const big = buf.readBigUInt64BE(pos);
    arg = big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big;
    pos += 8;
  } else throw new WebAuthnError("cbor: indefinite or reserved length");

  if (major === 7) {
    if (info === 20) return { value: false, end: pos };
    if (info === 21) return { value: true, end: pos };
    if (info === 22) return { value: null, end: pos };
    if (info === 23) return { value: undefined, end: pos };
    if (info === 25) return { value: halfToNumber(Number(arg)), end: pos };
    if (info === 26) return { value: buf.readFloatBE(pos - 4), end: pos };
    if (info === 27) return { value: buf.readDoubleBE(pos - 8), end: pos };
    throw new WebAuthnError("cbor: unsupported simple value");
  }
  if (major === 0) return { value: arg, end: pos };
  if (major === 1) return { value: typeof arg === "bigint" ? -1n - arg : -1 - arg, end: pos };
  if (typeof arg === "bigint" || arg > buf.length) throw new WebAuthnError("cbor: length out of range");
  const len = arg;
  if (major === 2 || major === 3) {
    need(len);
    const bytes = buf.subarray(pos, pos + len);
    return { value: major === 2 ? Buffer.from(bytes) : bytes.toString("utf8"), end: pos + len };
  }
  if (major === 4) {
    const arr: CborValue[] = [];
    for (let i = 0; i < len; i++) {
      const item = cborDecode(buf, pos, depth + 1);
      arr.push(item.value);
      pos = item.end;
    }
    return { value: arr, end: pos };
  }
  if (major === 5) {
    const map = new Map<CborValue, CborValue>();
    for (let i = 0; i < len; i++) {
      const k = cborDecode(buf, pos, depth + 1);
      const v = cborDecode(buf, k.end, depth + 1);
      if (typeof k.value !== "number" && typeof k.value !== "string") throw new WebAuthnError("cbor: unsupported map key");
      if (map.has(k.value)) throw new WebAuthnError("cbor: duplicate map key");
      map.set(k.value, v.value);
      pos = v.end;
    }
    return { value: map, end: pos };
  }
  throw new WebAuthnError("cbor: tags are not supported");
}

function halfToNumber(h: number): number {
  const exp = (h >> 10) & 0x1f;
  const mant = h & 0x3ff;
  const sign = h & 0x8000 ? -1 : 1;
  if (exp === 0) return sign * 2 ** -14 * (mant / 1024);
  if (exp === 31) return mant ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exp - 15) * (1 + mant / 1024);
}

// ── COSE keys ─────────────────────────────────────────────────────────────────

/** COSE algorithms we accept (pubKeyCredParams, in order of preference). */
export const COSE_ALGS = { ES256: -7, EdDSA: -8, RS256: -257 } as const;
export const SUPPORTED_ALGS: readonly number[] = [COSE_ALGS.ES256, COSE_ALGS.EdDSA, COSE_ALGS.RS256];

function mapBytes(m: Map<CborValue, CborValue>, k: number, len?: number): Buffer {
  const v = m.get(k);
  if (!Buffer.isBuffer(v) || (len !== undefined && v.length !== len)) throw new WebAuthnError(`cose: bad parameter ${k}`);
  return v;
}

/** A COSE_Key (CBOR map) → Node public key and its algorithm. */
export function coseToPublicKey(cose: CborValue): { key: KeyObject; alg: number } {
  if (!(cose instanceof Map)) throw new WebAuthnError("cose: not a map");
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (typeof alg !== "number" || !SUPPORTED_ALGS.includes(alg)) throw new WebAuthnError(`cose: unsupported algorithm ${String(alg)}`);
  try {
    if (alg === COSE_ALGS.ES256) {
      if (kty !== 2 || cose.get(-1) !== 1) throw new WebAuthnError("cose: ES256 needs an EC2 P-256 key");
      const jwk = { kty: "EC", crv: "P-256", x: b64url(mapBytes(cose, -2, 32)), y: b64url(mapBytes(cose, -3, 32)) };
      return { key: createPublicKey({ key: jwk, format: "jwk" }), alg };
    }
    if (alg === COSE_ALGS.EdDSA) {
      if (kty !== 1 || cose.get(-1) !== 6) throw new WebAuthnError("cose: EdDSA needs an OKP Ed25519 key");
      return { key: createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64url(mapBytes(cose, -2, 32)) }, format: "jwk" }), alg };
    }
    if (kty !== 3) throw new WebAuthnError("cose: RS256 needs an RSA key");
    const n = mapBytes(cose, -1);
    if (n.length < 256) throw new WebAuthnError("cose: RSA key shorter than 2048 bits");
    return { key: createPublicKey({ key: { kty: "RSA", n: b64url(n), e: b64url(mapBytes(cose, -2)) }, format: "jwk" }), alg };
  } catch (err) {
    if (err instanceof WebAuthnError) throw err;
    throw new WebAuthnError(`cose: invalid key (${(err as Error).message})`);
  }
}

export function spkiOf(key: KeyObject): Buffer {
  return key.export({ type: "spki", format: "der" }) as Buffer;
}

export function keyFromSpki(spki: Buffer): KeyObject {
  return createPublicKey({ key: spki, format: "der", type: "spki" });
}

function verifySignature(alg: number, key: KeyObject, data: Buffer, sig: Buffer): boolean {
  try {
    if (alg === COSE_ALGS.ES256) return cryptoVerify("sha256", data, { key, dsaEncoding: "der" }, sig);
    if (alg === COSE_ALGS.EdDSA) return cryptoVerify(null, data, key, sig);
    if (alg === COSE_ALGS.RS256) return cryptoVerify("sha256", data, { key, padding: cryptoConstants.RSA_PKCS1_PADDING }, sig);
  } catch {
    return false;
  }
  return false;
}

// ── authenticator data ────────────────────────────────────────────────────────

export const FLAG_UP = 0x01;
export const FLAG_UV = 0x04;
export const FLAG_BE = 0x08;
export const FLAG_BS = 0x10;
export const FLAG_AT = 0x40;
export const FLAG_ED = 0x80;

export interface AuthenticatorData {
  rpIdHash: Buffer;
  flags: number;
  signCount: number;
  credentialId: Buffer | null;
  cosePublicKey: CborValue | null;
}

export function parseAuthenticatorData(data: Buffer): AuthenticatorData {
  if (data.length < 37) throw new WebAuthnError("authenticatorData: too short");
  const rpIdHash = data.subarray(0, 32);
  const flags = data[32];
  const signCount = data.readUInt32BE(33);
  let credentialId: Buffer | null = null;
  let cosePublicKey: CborValue | null = null;
  let pos = 37;
  if (flags & FLAG_AT) {
    if (data.length < pos + 18) throw new WebAuthnError("authenticatorData: attested data truncated");
    pos += 16; // AAGUID
    const idLen = data.readUInt16BE(pos);
    pos += 2;
    if (idLen < 16 || idLen > 1023 || data.length < pos + idLen) throw new WebAuthnError("authenticatorData: bad credential id");
    credentialId = Buffer.from(data.subarray(pos, pos + idLen));
    pos += idLen;
    const cose = cborDecode(data, pos);
    cosePublicKey = cose.value;
    pos = cose.end;
  }
  if (flags & FLAG_ED) {
    pos = cborDecode(data, pos).end; // extensions: parsed for well-formedness, not used
  }
  if (pos !== data.length) throw new WebAuthnError("authenticatorData: trailing bytes");
  return { rpIdHash: Buffer.from(rpIdHash), flags, signCount, credentialId, cosePublicKey };
}

// ── client data ───────────────────────────────────────────────────────────────

interface ClientData {
  type: string;
  challenge: string;
  origin: string;
  crossOrigin?: boolean;
}

function checkClientData(raw: Buffer, type: "webauthn.create" | "webauthn.get", expected: { challenge: string; origin: string | readonly string[] }): void {
  let cd: ClientData;
  try {
    cd = JSON.parse(raw.toString("utf8")) as ClientData;
  } catch {
    throw new WebAuthnError("clientData: not JSON");
  }
  if (cd.type !== type) throw new WebAuthnError(`clientData: type is not ${type}`);
  if (typeof cd.challenge !== "string" || cd.challenge !== expected.challenge) throw new WebAuthnError("clientData: challenge mismatch");
  // exact origins only (24 §4.10): the site and, with К0b, the admin host — never a pattern
  const origins: readonly string[] = typeof expected.origin === "string" ? [expected.origin] : expected.origin;
  if (typeof cd.origin !== "string" || !origins.includes(cd.origin)) throw new WebAuthnError("clientData: origin mismatch");
  if (cd.crossOrigin === true) throw new WebAuthnError("clientData: cross-origin call");
}

function checkAuthData(ad: AuthenticatorData, rpId: string): void {
  const expected = createHash("sha256").update(rpId).digest();
  if (!ad.rpIdHash.equals(expected)) throw new WebAuthnError("authenticatorData: rpId mismatch");
  if (!(ad.flags & FLAG_UP)) throw new WebAuthnError("authenticatorData: user not present");
  if (!(ad.flags & FLAG_UV)) throw new WebAuthnError("authenticatorData: user not verified");
  // L3 §7.1/§7.2: «If the BE bit of the flags in authData is not set, verify that the BS bit is not set»
  if (ad.flags & FLAG_BS && !(ad.flags & FLAG_BE)) throw new WebAuthnError("authenticatorData: backup state without backup eligibility");
}

// ── public API ────────────────────────────────────────────────────────────────

export interface RelyingParty {
  /** Exact rpID (the site's host name), no wildcards (24 §4.10). */
  id: string;
  name: string;
  /** Exact expected origin(s), e.g. https://gargona.uz and https://admin.gargona.uz (no wildcards). */
  origin: string | readonly string[];
}

/** What the browser returns from navigator.credentials.create(), JSON-encoded (base64url fields). */
export interface RegistrationResponseJSON {
  id: string;
  rawId: string;
  type: string;
  response: { clientDataJSON: string; attestationObject: string; transports?: string[] };
}

/** What the browser returns from navigator.credentials.get(), JSON-encoded. */
export interface AssertionResponseJSON {
  id: string;
  rawId: string;
  type: string;
  response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string | null };
}

export interface VerifiedRegistration {
  credentialId: string;
  publicKey: Buffer;
  alg: number;
  counter: number;
  backedUp: boolean;
  transports: string[];
}

const TRANSPORTS = new Set(["usb", "nfc", "ble", "internal", "hybrid", "smart-card", "cable"]);

export function verifyRegistration(rp: RelyingParty, expectedChallenge: string, cred: RegistrationResponseJSON): VerifiedRegistration {
  if (!cred || typeof cred !== "object" || cred.type !== "public-key") throw new WebAuthnError("credential: not a public-key credential");
  const rawId = b64urlDecode(cred.rawId, "rawId");
  if (cred.id !== b64url(rawId)) throw new WebAuthnError("credential: id and rawId differ");
  const clientDataJSON = b64urlDecode(cred.response?.clientDataJSON, "clientDataJSON");
  checkClientData(clientDataJSON, "webauthn.create", { challenge: expectedChallenge, origin: rp.origin });
  const att = cborDecode(b64urlDecode(cred.response?.attestationObject, "attestationObject"));
  if (!(att.value instanceof Map)) throw new WebAuthnError("attestationObject: not a map");
  const fmt = att.value.get("fmt");
  const authDataRaw = att.value.get("authData");
  if (typeof fmt !== "string" || !Buffer.isBuffer(authDataRaw)) throw new WebAuthnError("attestationObject: missing fmt or authData");
  // attestation "none" was requested; the statement is not a source of trust (header comment)
  const ad = parseAuthenticatorData(authDataRaw);
  checkAuthData(ad, rp.id);
  if (!(ad.flags & FLAG_AT) || !ad.credentialId || ad.cosePublicKey == null) throw new WebAuthnError("authenticatorData: no attested credential");
  if (!ad.credentialId.equals(rawId)) throw new WebAuthnError("credential: id differs from the attested one");
  const { key, alg } = coseToPublicKey(ad.cosePublicKey);
  const transports = Array.isArray(cred.response.transports) ? cred.response.transports.filter((t): t is string => typeof t === "string" && TRANSPORTS.has(t)) : [];
  return { credentialId: b64url(rawId), publicKey: spkiOf(key), alg, counter: ad.signCount, backedUp: Boolean(ad.flags & FLAG_BS), transports };
}

export interface StoredCredential {
  credentialId: string;
  publicKey: Buffer;
  alg: number;
  counter: number;
}

export function verifyAssertion(rp: RelyingParty, expectedChallenge: string, cred: AssertionResponseJSON, stored: StoredCredential): { counter: number } {
  if (!cred || typeof cred !== "object" || cred.type !== "public-key") throw new WebAuthnError("credential: not a public-key credential");
  const rawId = b64urlDecode(cred.rawId, "rawId");
  if (cred.id !== b64url(rawId) || cred.id !== stored.credentialId) throw new WebAuthnError("credential: unknown id");
  const clientDataJSON = b64urlDecode(cred.response?.clientDataJSON, "clientDataJSON");
  checkClientData(clientDataJSON, "webauthn.get", { challenge: expectedChallenge, origin: rp.origin });
  const authData = b64urlDecode(cred.response?.authenticatorData, "authenticatorData");
  const ad = parseAuthenticatorData(authData);
  checkAuthData(ad, rp.id);
  const signature = b64urlDecode(cred.response?.signature, "signature");
  const signed = Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]);
  if (!verifySignature(stored.alg, keyFromSpki(stored.publicKey), signed, signature)) throw new WebAuthnError("signature: invalid");
  // synced passkeys keep 0; a counter in use must grow (a clone of a hardware key shows up here)
  if ((ad.signCount > 0 || stored.counter > 0) && ad.signCount <= stored.counter) throw new WebAuthnError("counter: did not increase");
  return { counter: ad.signCount };
}

/** Options for navigator.credentials.create() (JSON form: binary fields are base64url). */
export function creationOptions(rp: RelyingParty, opts: { challenge: string; userId: string; userName: string; displayName: string; exclude: Array<{ id: string; transports?: string[] }> }) {
  return {
    challenge: opts.challenge,
    rp: { id: rp.id, name: rp.name },
    user: { id: opts.userId, name: opts.userName, displayName: opts.displayName },
    pubKeyCredParams: SUPPORTED_ALGS.map((alg) => ({ type: "public-key" as const, alg })),
    timeout: 120_000,
    attestation: "none" as const,
    authenticatorSelection: { residentKey: "preferred" as const, userVerification: "required" as const },
    excludeCredentials: opts.exclude.map((c) => ({ type: "public-key" as const, id: c.id, transports: c.transports })),
  };
}

/** Options for navigator.credentials.get(). */
export function requestOptions(rp: RelyingParty, opts: { challenge: string; allow: Array<{ id: string; transports?: string[] }> }) {
  return {
    challenge: opts.challenge,
    rpId: rp.id,
    timeout: 120_000,
    userVerification: "required" as const,
    allowCredentials: opts.allow.map((c) => ({ type: "public-key" as const, id: c.id, transports: c.transports })),
  };
}
