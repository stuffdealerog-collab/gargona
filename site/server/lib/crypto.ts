import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

export const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const sha256Buf = (data: string | Buffer) => createHash("sha256").update(data).digest();
export const hmacHex = (key: string | Buffer, data: string | Buffer) => createHmac("sha256", key).update(data).digest("hex");
export const hmacBase64 = (key: string | Buffer, data: string | Buffer) =>
  createHmac("sha256", key).update(data).digest("base64");

/** URL-safe random secret (default 32 bytes = 256 bits). */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const uuid = () => randomUUID();

/** Uniformly random string over `alphabet` (no modulo bias). */
export function randomCode(alphabet: string, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}
