/**
 * Backup encryption (Obsidian «24 Кабинет» §4.12: copies of the database are encrypted before they
 * leave the server, with a key that is not on the server). Hybrid public-key box:
 * ephemeral X25519 → HKDF-SHA256 → AES-256-GCM, the header authenticated as associated data.
 *
 *   GRGBAK1\n{"v":1,"alg":"x25519-hkdf-sha256-aes-256-gcm","epk":"…","salt":"…","iv":"…"}\n<ciphertext><16-byte tag>
 *
 * The server holds only the public key (BACKUP_PUBLIC_KEY); the private key stays offline with the
 * owner (scripts/backup-keygen.ts makes the pair, scripts/backup-decrypt.ts opens a copy).
 */
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import fs from "node:fs";

const MAGIC = Buffer.from("GRGBAK1\n", "ascii");
const ALG = "x25519-hkdf-sha256-aes-256-gcm";
const INFO = Buffer.from("gargona-backup-v1");

interface Header {
  v: 1;
  alg: typeof ALG;
  epk: string;
  salt: string;
  iv: string;
}

/** A PEM in the value (".env" style, "\n" escapes allowed) or a path to a PEM file. */
export function readKeyMaterial(value: string): string {
  const v = value.trim();
  if (v.includes("-----BEGIN")) return v.replace(/\\n/g, "\n");
  return fs.readFileSync(v, "utf8");
}

export function loadBackupPublicKey(value: string): KeyObject {
  const key = createPublicKey(readKeyMaterial(value));
  if (key.asymmetricKeyType !== "x25519") throw new Error("BACKUP_PUBLIC_KEY must be an X25519 public key (npm run backup:keygen)");
  return key;
}

export function loadBackupPrivateKey(pem: string, passphrase?: string): KeyObject {
  const key = createPrivateKey({ key: pem, format: "pem", ...(passphrase ? { passphrase } : {}) });
  if (key.asymmetricKeyType !== "x25519") throw new Error("not an X25519 private key");
  return key;
}

export function generateBackupKeyPair(passphrase?: string): { publicPem: string; privatePem: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privatePem: privateKey
      .export(passphrase ? { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } : { type: "pkcs8", format: "pem" })
      .toString(),
  };
}

function deriveKey(shared: Buffer, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", shared, salt, INFO, 32));
}

export function sealBackup(plain: Buffer, recipient: KeyObject): Buffer {
  const eph = generateKeyPairSync("x25519");
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(diffieHellman({ privateKey: eph.privateKey, publicKey: recipient }), salt);
  const header: Header = {
    v: 1,
    alg: ALG,
    epk: eph.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
  };
  const headerLine = Buffer.from(`${JSON.stringify(header)}\n`, "utf8");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.concat([MAGIC, headerLine]));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, headerLine, body, cipher.getAuthTag()]);
}

export function isSealedBackup(data: Buffer): boolean {
  return data.subarray(0, MAGIC.length).equals(MAGIC);
}

/** Throws on a wrong key, a damaged or truncated file. */
export function openBackup(sealed: Buffer, privateKey: KeyObject): Buffer {
  if (!isSealedBackup(sealed)) throw new Error("not a Gargona encrypted backup");
  const nl = sealed.indexOf(0x0a, MAGIC.length);
  if (nl < 0) throw new Error("damaged backup header");
  const headerLine = sealed.subarray(MAGIC.length, nl + 1);
  const header = JSON.parse(headerLine.toString("utf8")) as Header;
  if (header.v !== 1 || header.alg !== ALG) throw new Error(`unsupported backup format ${header.alg}`);
  const epk = createPublicKey({ key: Buffer.from(header.epk, "base64"), format: "der", type: "spki" });
  const key = deriveKey(diffieHellman({ privateKey, publicKey: epk }), Buffer.from(header.salt, "base64"));
  const rest = sealed.subarray(nl + 1);
  if (rest.length < 16) throw new Error("truncated backup");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(header.iv, "base64"));
  decipher.setAAD(Buffer.concat([MAGIC, headerLine]));
  decipher.setAuthTag(rest.subarray(rest.length - 16));
  return Buffer.concat([decipher.update(rest.subarray(0, rest.length - 16)), decipher.final()]);
}
