/**
 * A software WebAuthn authenticator for tests: makes the JSON a browser would return from
 * navigator.credentials.create() / get(), signed with a real key (ES256, EdDSA or RS256).
 * Nothing here talks to a real device or service.
 */
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign, type KeyObject } from "node:crypto";
import type { AssertionResponseJSON, RegistrationResponseJSON } from "../server/lib/webauthn.ts";

// ── minimal CBOR encoder (enough for COSE keys and attestation objects) ──────
type Enc = number | string | Buffer | boolean | null | Enc[] | Map<Enc, Enc>;

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

export function cborEncode(v: Enc): Buffer {
  if (v === null) return Buffer.from([0xf6]);
  if (v === true) return Buffer.from([0xf5]);
  if (v === false) return Buffer.from([0xf4]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([head(3, b.length), b]);
  }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cborEncode)]);
  const parts: Buffer[] = [head(5, v.size)];
  for (const [k, val] of v) parts.push(cborEncode(k), cborEncode(val));
  return Buffer.concat(parts);
}

export type SoftAlg = "ES256" | "EdDSA" | "RS256";

export interface SoftAuthenticatorOptions {
  alg?: SoftAlg;
  /** Starting signature counter; 0 keeps it at 0 forever (like a synced passkey). */
  counter?: number;
  /** Clear the UV flag (user verification) in the authenticator data. */
  noUv?: boolean;
  backedUp?: boolean;
}

export class SoftAuthenticator {
  readonly alg: SoftAlg;
  readonly credentialId: Buffer;
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  counter: number;
  noUv: boolean;
  private readonly backedUp: boolean;

  constructor(opts: SoftAuthenticatorOptions = {}) {
    this.alg = opts.alg ?? "ES256";
    this.credentialId = randomBytes(32);
    this.counter = opts.counter ?? 0;
    this.noUv = Boolean(opts.noUv);
    this.backedUp = Boolean(opts.backedUp);
    const pair =
      this.alg === "ES256"
        ? generateKeyPairSync("ec", { namedCurve: "P-256" })
        : this.alg === "EdDSA"
          ? generateKeyPairSync("ed25519")
          : generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.privateKey = pair.privateKey;
    this.publicKey = pair.publicKey;
  }

  get id(): string {
    return this.credentialId.toString("base64url");
  }

  private cose(): Buffer {
    const jwk = this.publicKey.export({ format: "jwk" }) as Record<string, string>;
    const b = (s: string) => Buffer.from(s, "base64url");
    const m = new Map<Enc, Enc>();
    if (this.alg === "ES256") {
      m.set(1, 2).set(3, -7).set(-1, 1).set(-2, b(jwk.x)).set(-3, b(jwk.y));
    } else if (this.alg === "EdDSA") {
      m.set(1, 1).set(3, -8).set(-1, 6).set(-2, b(jwk.x));
    } else {
      m.set(1, 3).set(3, -257).set(-1, b(jwk.n)).set(-2, b(jwk.e));
    }
    return cborEncode(m);
  }

  private authData(rpId: string, attested: boolean): Buffer {
    let flags = 0x01 | (this.noUv ? 0 : 0x04);
    if (this.backedUp) flags |= 0x08 | 0x10;
    if (attested) flags |= 0x40;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter, 0);
    const parts: Buffer[] = [createHash("sha256").update(rpId).digest(), Buffer.from([flags]), count];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length, 0);
      parts.push(Buffer.alloc(16), len, this.credentialId, this.cose());
    }
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), "utf8");
  }

  /** navigator.credentials.create() for `options` (the JSON options our server returns). */
  create(options: { challenge: string; rp: { id: string } }, origin: string): RegistrationResponseJSON {
    const authData = this.authData(options.rp.id, true);
    const attestationObject = cborEncode(new Map<Enc, Enc>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: this.clientData("webauthn.create", options.challenge, origin).toString("base64url"),
        attestationObject: attestationObject.toString("base64url"),
        transports: ["internal", "hybrid"],
      },
    };
  }

  /** navigator.credentials.get() for `options`; bumps the counter when it is in use. */
  get(options: { challenge: string; rpId: string }, origin: string, tweak: { type?: string; rpId?: string } = {}): AssertionResponseJSON {
    if (this.counter > 0) this.counter++;
    const authData = this.authData(tweak.rpId ?? options.rpId, false);
    const clientDataJSON = this.clientData(tweak.type ?? "webauthn.get", options.challenge, origin);
    const signed = Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]);
    const signature =
      this.alg === "EdDSA" ? cryptoSign(null, signed, this.privateKey) : cryptoSign("sha256", signed, this.alg === "ES256" ? { key: this.privateKey, dsaEncoding: "der" } : this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: signature.toString("base64url"),
        userHandle: null,
      },
    };
  }
}
