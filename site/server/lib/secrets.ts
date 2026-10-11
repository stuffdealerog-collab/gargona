/**
 * Server secrets kept in DATA_DIR/keys (created on first start with owner-only permissions):
 *   app-secret                 32 random bytes: HMAC pepper for licence-key hashes, mock webhook secret
 *   licence-ed25519.key.pem    PKCS#8 private key that signs licence JWTs (never leaves the server)
 *   licence-ed25519.pub.pem    SPKI public key (also served at /api/license/public-key)
 * Env overrides: APP_SECRET, LICENCE_PRIVATE_KEY_PEM. On Windows the POSIX mode is advisory;
 * in Docker (Linux) the files really are 0600 inside a 0700 directory.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { calculateJwkThumbprint, exportJWK } from "jose";
import { hmacHex, sha256Buf } from "./crypto.ts";
import type { Logger } from "./log.ts";

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* not supported on this filesystem */
  }
}

function writeSecretFile(file: string, content: string, mode = 0o600): boolean {
  try {
    fs.writeFileSync(file, content, { mode, flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false; // another process won the race
    throw err;
  }
  try {
    fs.chmodSync(file, mode);
  } catch {
    /* advisory on Windows */
  }
  return true;
}

export function loadAppSecret(keysDir: string, fromEnv: string | null, log?: Logger): Buffer {
  if (fromEnv) return sha256Buf(fromEnv);
  ensureDir(keysDir);
  const file = path.join(keysDir, "app-secret");
  if (!fs.existsSync(file)) {
    if (writeSecretFile(file, randomBytes(32).toString("hex"))) log?.info("Created app secret", { file });
  }
  return sha256Buf(fs.readFileSync(file, "utf8").trim());
}

/** Purpose-bound sub-key, so one leaked use cannot be replayed against another. */
export function deriveSecret(appSecret: Buffer, label: string): string {
  return hmacHex(appSecret, `gargona-site:${label}`);
}

export interface LicenceKeys {
  privateKey: KeyObject;
  publicKey: KeyObject;
  kid: string;
  publicPem: string;
  publicJwk: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" };
}

async function fromPrivate(privateKey: KeyObject): Promise<LicenceKeys> {
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Licence key must be Ed25519");
  const publicKey = createPublicKey(privateKey);
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint({ kty: "OKP", crv: "Ed25519", x: jwk.x as string });
  return {
    privateKey,
    publicKey,
    kid,
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    publicJwk: { kty: "OKP", crv: "Ed25519", x: jwk.x as string, kid, alg: "EdDSA", use: "sig" },
  };
}

export async function loadOrCreateLicenceKeys(keysDir: string, pemFromEnv: string | null, log?: Logger): Promise<LicenceKeys> {
  if (pemFromEnv) return fromPrivate(createPrivateKey(pemFromEnv.replace(/\\n/g, "\n")));
  ensureDir(keysDir);
  const privFile = path.join(keysDir, "licence-ed25519.key.pem");
  const pubFile = path.join(keysDir, "licence-ed25519.pub.pem");
  if (!fs.existsSync(privFile)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    if (writeSecretFile(privFile, pem)) log?.info("Generated Ed25519 licence keypair", { file: privFile });
  }
  const keys = await fromPrivate(createPrivateKey(fs.readFileSync(privFile, "utf8")));
  if (!fs.existsSync(pubFile) || fs.readFileSync(pubFile, "utf8") !== keys.publicPem) {
    fs.writeFileSync(pubFile, keys.publicPem, { mode: 0o644 });
  }
  return keys;
}

/** Fresh in-memory keypair (tests). */
export async function createEphemeralLicenceKeys(): Promise<LicenceKeys> {
  return fromPrivate(generateKeyPairSync("ed25519").privateKey);
}
