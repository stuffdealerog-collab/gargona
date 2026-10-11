/**
 * Licence keys `GRG-XXXX-XXXX-XXXX` for crypto and manual sales. Only an HMAC of the canonical key
 * (keyed with a server secret, so a leaked database cannot be brute-forced offline) and the last
 * four symbols are stored. Redeeming adds `days` of access, stacked after the current period.
 */
import { isPlanId, type PlanId } from "../../src/config/plans.ts";
import { CODE_ALPHABET, KEY_BODY_LENGTH, KEY_PREFIX, normalizeLicenceKey } from "../../src/shared/codes.ts";
import type { BaseDeps } from "../deps.ts";
import { hmacHex, randomCode } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { audit } from "./audit.ts";
import { grantPeriod, type SubscriptionRow } from "./entitlements.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "appSecret">;

export interface LicenceKeyRow {
  id: number;
  code_hash: string;
  code_last4: string;
  plan: PlanId;
  days: number;
  note: string | null;
  created_by: number | null;
  created_at: number;
  redeemed_by: number | null;
  redeemed_at: number | null;
  revoked_at: number | null;
}

export function hashLicenceKey(deps: Pick<BaseDeps, "appSecret">, canonical: string): string {
  return hmacHex(deriveSecret(deps.appSecret, "licence-key"), canonical);
}

export function generateLicenceKey(): string {
  const body = randomCode(CODE_ALPHABET, KEY_BODY_LENGTH);
  return `${KEY_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export function createLicenceKeys(
  deps: D,
  opts: { count: number; days: number; plan?: PlanId; note?: string | null; createdBy?: number | null },
): string[] {
  const plan: PlanId = opts.plan && isPlanId(opts.plan) && opts.plan !== "trial" ? opts.plan : "pro_month";
  const keys: string[] = [];
  const insert = deps.db.prepare(
    "INSERT INTO license_keys (code_hash, code_last4, plan, days, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  deps.db.transaction(() => {
    for (let i = 0; i < opts.count; i++) {
      const key = generateLicenceKey();
      insert.run(hashLicenceKey(deps, key), key.slice(-4), plan, opts.days, opts.note ?? null, opts.createdBy ?? null, deps.now());
      keys.push(key);
    }
    audit(deps, "keys.created", { actor: opts.createdBy ?? null, meta: { count: opts.count, days: opts.days, plan } });
  })();
  return keys;
}

export function findKey(deps: D, input: string): LicenceKeyRow | null {
  const canonical = normalizeLicenceKey(input);
  if (!canonical) return null;
  return (
    (deps.db.prepare("SELECT * FROM license_keys WHERE code_hash = ?").get(hashLicenceKey(deps, canonical)) as
      | LicenceKeyRow
      | undefined) ?? null
  );
}

/** Redeem a key for a user. Throws key_invalid / key_used. */
export function redeemKey(deps: D, userId: number, input: string): { key: LicenceKeyRow; sub: SubscriptionRow } {
  return deps.db.transaction(() => {
    const key = findKey(deps, input);
    if (!key || key.revoked_at) throw new HttpError(400, "key_invalid");
    if (key.redeemed_at) throw new HttpError(409, "key_used");
    const res = deps.db
      .prepare("UPDATE license_keys SET redeemed_by = ?, redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL")
      .run(userId, deps.now(), key.id);
    if (res.changes !== 1) throw new HttpError(409, "key_used");
    const sub = grantPeriod(deps, {
      userId,
      provider: "key",
      providerSubId: `key:${key.id}`,
      plan: key.plan,
      days: key.days,
      renews: false,
    });
    audit(deps, "key.redeemed", { actor: userId, target: key.id, meta: { days: key.days } });
    return { key: { ...key, redeemed_by: userId, redeemed_at: deps.now() }, sub };
  }).immediate();
}

export function revokeKey(deps: D, keyId: number, actor: number): void {
  const res = deps.db.prepare("UPDATE license_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(deps.now(), keyId);
  if (res.changes === 0) throw new HttpError(404, "not_found");
  audit(deps, "key.revoked", { actor, target: keyId });
}

/** True if the user has no sign-in identity (created by redeeming a key in the desktop app). */
export function isKeyOnlyUser(deps: Pick<BaseDeps, "db">, userId: number): boolean {
  return !deps.db.prepare("SELECT 1 FROM identities WHERE user_id = ? LIMIT 1").get(userId);
}
