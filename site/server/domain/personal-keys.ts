/**
 * Personal activation keys: one `GRG-XXXX-XXXX-XXXX` per member, shown in /app («Ключ лицензии»).
 * Typed into the desktop app (POST /api/device/redeem) it links that computer to the member's
 * account, within the device limit, without the Telegram/website confirmation step.
 *
 * Storage: an HMAC of the canonical key (lookup, same pepper as sale keys) plus the key encrypted
 * with AES-256-GCM under a key derived from the server secret, so the signed-in owner can reveal it
 * again. A leaked database alone reveals neither. Rotating replaces the key; linked devices stay.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { normalizeLicenceKey, maskLicenceKey } from "../../src/shared/codes.ts";
import type { BaseDeps } from "../deps.ts";
import { sha256Buf } from "../lib/crypto.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { audit } from "./audit.ts";
import { generateLicenceKey, hashLicenceKey } from "./keys.ts";

type D = Pick<BaseDeps, "db" | "now" | "appSecret">;

interface PersonalKeyRow {
  user_id: number;
  code_hash: string;
  code_last4: string;
  code_enc: string;
  created_at: number;
}

export interface PersonalKeyMeta {
  masked: string;
  createdAt: number;
}

function encKey(deps: Pick<BaseDeps, "appSecret">): Buffer {
  return sha256Buf(deriveSecret(deps.appSecret, "personal-key-enc"));
}

function encrypt(deps: Pick<BaseDeps, "appSecret">, plain: string, userId: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(deps), iv);
  cipher.setAAD(Buffer.from(`personal-key:${userId}`));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

function decrypt(deps: Pick<BaseDeps, "appSecret">, stored: string, userId: number): string {
  const [v, iv, tag, ct] = stored.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("personal key: unknown format");
  const decipher = createDecipheriv("aes-256-gcm", encKey(deps), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(`personal-key:${userId}`));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

function row(deps: Pick<BaseDeps, "db">, userId: number): PersonalKeyRow | null {
  return (deps.db.prepare("SELECT * FROM personal_keys WHERE user_id = ?").get(userId) as PersonalKeyRow | undefined) ?? null;
}

/** Masked key and creation time, or null when the member has never opened it. */
export function personalKeyMeta(deps: Pick<BaseDeps, "db">, userId: number): PersonalKeyMeta | null {
  const r = row(deps, userId);
  return r ? { masked: maskLicenceKey(r.code_last4), createdAt: r.created_at } : null;
}

/** A fresh key that collides with neither personal nor sale keys. */
function freshKey(deps: D): { key: string; hash: string } {
  for (let i = 0; i < 8; i++) {
    const key = generateLicenceKey();
    const hash = hashLicenceKey(deps, key);
    const taken =
      deps.db.prepare("SELECT 1 FROM personal_keys WHERE code_hash = ?").get(hash) ||
      deps.db.prepare("SELECT 1 FROM license_keys WHERE code_hash = ?").get(hash);
    if (!taken) return { key, hash };
  }
  throw new Error("personal key: could not generate a unique key");
}

function write(deps: D, userId: number): { key: string; meta: PersonalKeyMeta } {
  const { key, hash } = freshKey(deps);
  const now = deps.now();
  deps.db
    .prepare(
      `INSERT INTO personal_keys (user_id, code_hash, code_last4, code_enc, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, code_last4 = excluded.code_last4,
         code_enc = excluded.code_enc, created_at = excluded.created_at`,
    )
    .run(userId, hash, key.slice(-4), encrypt(deps, key, userId), now);
  return { key, meta: { masked: maskLicenceKey(key.slice(-4)), createdAt: now } };
}

/** The member's key in plain text (created on first use). */
export function revealPersonalKey(deps: D, userId: number): { key: string; meta: PersonalKeyMeta } {
  return deps.db.transaction(() => {
    const r = row(deps, userId);
    if (!r) {
      const created = write(deps, userId);
      audit(deps, "personal_key.created", { actor: userId, target: userId });
      return created;
    }
    return { key: decrypt(deps, r.code_enc, userId), meta: { masked: maskLicenceKey(r.code_last4), createdAt: r.created_at } };
  }).immediate();
}

/** Replace the key: the old one stops working at once; devices linked with it stay linked. */
export function rotatePersonalKey(deps: D, userId: number): { key: string; meta: PersonalKeyMeta } {
  return deps.db.transaction(() => {
    const created = write(deps, userId);
    audit(deps, "personal_key.rotated", { actor: userId, target: userId });
    return created;
  }).immediate();
}

/** Owner of a personal key typed in the desktop app, or null. */
export function findPersonalKeyOwner(deps: Pick<BaseDeps, "db" | "appSecret">, input: string): number | null {
  const canonical = normalizeLicenceKey(input);
  if (!canonical) return null;
  const r = deps.db.prepare("SELECT user_id FROM personal_keys WHERE code_hash = ?").get(hashLicenceKey(deps, canonical)) as
    | { user_id: number }
    | undefined;
  return r?.user_id ?? null;
}
