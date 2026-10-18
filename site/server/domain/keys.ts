/**
 * Access codes `GRG-XXXX-XXXX-XXXX`. Only an HMAC of the canonical code (keyed with a server secret, so a
 * leaked database cannot be brute-forced offline) and the last four symbols are stored; the code itself is
 * shown once.
 *
 * Every code belongs to a batch (К0a, Obsidian «24 Кабинет, оплата и ключи» §4): batches, caps and the
 * owner's passkey operations live in grants.ts, activation rules in redeem.ts. Keys issued before К0a were
 * moved into the «legacy» batch by migration 6 (sign-in required, 30 days to activate, at most 90 days).
 */
import type { PlanId } from "../../src/config/plans.ts";
import { CODE_ALPHABET, KEY_BODY_LENGTH, KEY_PREFIX, normalizeLicenceKey } from "../../src/shared/codes.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { hmacHex, randomCode } from "../lib/crypto.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { audit } from "./audit.ts";
import type { CodeRow } from "./grants.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "appSecret">;

export type LicenceKeyRow = CodeRow;

export function hashLicenceKey(deps: Pick<BaseDeps, "appSecret">, canonical: string): string {
  return hmacHex(deriveSecret(deps.appSecret, "licence-key"), canonical);
}

export function generateLicenceKey(): string {
  const body = randomCode(CODE_ALPHABET, KEY_BODY_LENGTH);
  return `${KEY_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export function findKey(deps: Pick<BaseDeps, "db" | "appSecret">, input: string): CodeRow | null {
  const canonical = normalizeLicenceKey(input);
  if (!canonical) return null;
  return (deps.db.prepare("SELECT * FROM license_keys WHERE code_hash = ?").get(hashLicenceKey(deps, canonical)) as CodeRow | undefined) ?? null;
}

/**
 * Seeds and tests only: working codes in a new active batch made by the system, without the owner's
 * passkey. Never reachable from an HTTP route; scripts/seed.ts refuses to run in production.
 * `anonymous` (default true, like the keys before К0a): no sign-in needed, one device slot.
 */
export function createLicenceKeys(
  deps: D,
  opts: { count: number; days: number; plan?: PlanId; note?: string | null; createdBy?: number | null; anonymous?: boolean; redeemWithinDays?: number; series?: string },
): string[] {
  const plan: PlanId = opts.plan && opts.plan !== "trial" ? opts.plan : "pro_month";
  const now = deps.now();
  const keys: string[] = [];
  deps.db.transaction(() => {
    const batch = Number(
      deps.db
        .prepare(
          `INSERT INTO grant_batches (kind, plan, access_days, code_count, reserved_activations, reserved_days, redeem_by, identity_required,
             series, purpose, note, override_reason, status, created_by, created_at, approved_at, codes_minted)
           VALUES ('licence', ?, ?, ?, ?, ?, ?, ?, ?, 'other', ?, 'seed or test: outside the owner caps', 'active', 'system', ?, ?, 1)`,
        )
        .run(plan, opts.days, opts.count, opts.count, opts.count * opts.days, now + (opts.redeemWithinDays ?? 365) * DAY_MS, opts.anonymous === false ? 1 : 0, opts.series ?? "seed", opts.note ?? null, now, now)
        .lastInsertRowid,
    );
    const insert = deps.db.prepare("INSERT INTO license_keys (code_hash, code_last4, plan, days, note, created_by, created_at, batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (let i = 0; i < opts.count; i++) {
      const key = generateLicenceKey();
      insert.run(hashLicenceKey(deps, key), key.slice(-4), plan, opts.days, opts.note ?? null, opts.createdBy ?? null, now, batch);
      keys.push(key);
    }
    audit(deps, "keys.created", { actor: opts.createdBy ?? "system", target: batch, meta: { count: opts.count, days: opts.days, plan, via: "seed" } });
  })();
  return keys;
}

/** True if the user has no sign-in identity (created by redeeming an anonymous code in the desktop app). */
export function isKeyOnlyUser(deps: Pick<BaseDeps, "db">, userId: number): boolean {
  return !deps.db.prepare("SELECT 1 FROM identities WHERE user_id = ? LIMIT 1").get(userId);
}
