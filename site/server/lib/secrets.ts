/**
 * Server secrets kept in DATA_DIR/keys (created on first start with owner-only permissions):
 *   app-secret                 32 random bytes: HMAC pepper for licence-key hashes, mock webhook secret
 *   licence-ed25519.key.pem    PKCS#8 private key that signs licence JWTs (never leaves the server)
 *   licence-ed25519.pub.pem    SPKI public key (also served at /api/license/public-key)
 *   licence-ed25519.next.pub.pem  optional: the PUBLIC key of the next licence key (a planned rotation). It is
 *                              published beside the current one (public-key `next`, jwks.json keys[1]) so
 *                              builds pin both and the rotation needs no app update; its private key stays
 *                              with the owner until the rotation (deploy/README.md §19)
 * Env overrides: APP_SECRET, LICENCE_PRIVATE_KEY_PEM, LICENCE_NEXT_PUBLIC_KEY_PEM. On Windows the POSIX mode is advisory;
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

export interface PublicLicenceKey {
  kid: string;
  publicPem: string;
  publicJwk: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" };
}

export interface LicenceKeys extends PublicLicenceKey {
  privateKey: KeyObject;
  publicKey: KeyObject;
  /** The next key of a planned rotation (public only), published beside the current one; null when none. */
  next: PublicLicenceKey | null;
}

async function publicOf(publicKey: KeyObject): Promise<PublicLicenceKey> {
  if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("Licence key must be Ed25519");
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint({ kty: "OKP", crv: "Ed25519", x: jwk.x as string });
  return {
    kid,
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    publicJwk: { kty: "OKP", crv: "Ed25519", x: jwk.x as string, kid, alg: "EdDSA", use: "sig" },
  };
}

async function fromPrivate(privateKey: KeyObject, next: PublicLicenceKey | null = null): Promise<LicenceKeys> {
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Licence key must be Ed25519");
  const publicKey = createPublicKey(privateKey);
  const own = await publicOf(publicKey);
  // the next key equal to the current one is no rotation (the owner already switched to it)
  return { ...own, privateKey, publicKey, next: next && next.kid !== own.kid ? next : null };
}

/**
 * The next licence key (public only): LICENCE_NEXT_PUBLIC_KEY_PEM, else DATA_DIR/keys/licence-ed25519.next.pub.pem.
 * A file that is not an Ed25519 public key is ignored with a warning: the site keeps signing with the current
 * key and simply publishes no next one.
 */
async function loadNextPublicKey(keysDir: string, pemFromEnv: string | null | undefined, log?: Logger): Promise<PublicLicenceKey | null> {
  const file = path.join(keysDir, "licence-ed25519.next.pub.pem");
  const pem = pemFromEnv ? pemFromEnv.replace(/\\n/g, "\n") : fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (!pem) return null;
  if (/PRIVATE KEY/.test(pem)) {
    // the next private key stays with the owner until the rotation: never read one from here
    log?.warn("The next licence key file holds a PRIVATE key: not published; keep only the public part there", { file: pemFromEnv ? "LICENCE_NEXT_PUBLIC_KEY_PEM" : file });
    return null;
  }
  try {
    return await publicOf(createPublicKey(pem));
  } catch (err) {
    log?.warn("The next licence key is not an Ed25519 public key: not published", { file: pemFromEnv ? "LICENCE_NEXT_PUBLIC_KEY_PEM" : file, error: String((err as Error).message || err) });
    return null;
  }
}

export async function loadOrCreateLicenceKeys(keysDir: string, pemFromEnv: string | null, log?: Logger, nextPemFromEnv?: string | null): Promise<LicenceKeys> {
  const next = await loadNextPublicKey(keysDir, nextPemFromEnv, log);
  if (pemFromEnv) return fromPrivate(createPrivateKey(pemFromEnv.replace(/\\n/g, "\n")), next);
  ensureDir(keysDir);
  const privFile = path.join(keysDir, "licence-ed25519.key.pem");
  const pubFile = path.join(keysDir, "licence-ed25519.pub.pem");
  if (!fs.existsSync(privFile)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    if (writeSecretFile(privFile, pem)) log?.info("Generated Ed25519 licence keypair", { file: privFile });
  }
  const keys = await fromPrivate(createPrivateKey(fs.readFileSync(privFile, "utf8")), next);
  if (!fs.existsSync(pubFile) || fs.readFileSync(pubFile, "utf8") !== keys.publicPem) {
    fs.writeFileSync(pubFile, keys.publicPem, { mode: 0o644 });
  }
  return keys;
}

/** Fresh in-memory keypair (tests); `withNext` adds the public key of a fresh next keypair (a planned rotation). */
export async function createEphemeralLicenceKeys(o: { withNext?: boolean } = {}): Promise<LicenceKeys> {
  const next = o.withNext ? await publicOf(generateKeyPairSync("ed25519").publicKey) : null;
  return fromPrivate(generateKeyPairSync("ed25519").privateKey, next);
}
