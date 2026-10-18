/**
 * Issuing caps in the database (Obsidian «24 Кабинет, оплата и ключи» §4.4, К0a). Hard caps refuse;
 * soft caps need a written reason (journaled). Raising a HARD cap never happens at once: the change is
 * signed with a passkey, waits 48 hours, and the owner gets a letter with a cancel link (a session
 * captured together with a fresh passkey confirmation still cannot lift a cap in one go). Lowering applies
 * at once and cancels a raise of the same cap that is still waiting (an owner who reacts to a raise he did not
 * mean by lowering the cap, instead of pressing «Отменить», must not get the raise back 48 hours later).
 * A raise applies only over the value it was signed against; one raise per cap waits at a time.
 * Pending changes are applied lazily whenever the caps are read.
 */
import type { LimitName } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { audit } from "./audit.ts";

export const LIMIT_NAMES = [
  "codes_day",
  "codes_month",
  "activations_month",
  "credits_month",
  "days_month",
  "ru_tester_active",
  "person_days_year",
  "person_credits_month",
  "code_days",
] as const satisfies readonly LimitName[];

/** Upper bounds a change may ask for (a typo must not become a 10-year cap). */
export const LIMIT_CEILING: Record<LimitName, number> = {
  codes_day: 500,
  codes_month: 5_000,
  activations_month: 20_000,
  credits_month: 200_000,
  days_month: 100_000,
  ru_tester_active: 200,
  person_days_year: 365,
  person_credits_month: 20_000,
  code_days: 365,
};

export const RAISE_DELAY_MS = 48 * 3_600_000;

export interface LimitRow {
  name: LimitName;
  value: number;
  hard: number;
  updated_by: string;
  updated_at: number;
}

export interface LimitChangeRow {
  id: number;
  name: LimitName;
  old_value: number;
  new_value: number;
  op_id: number;
  cancel_hash: string;
  created_at: number;
  effective_at: number;
  cancelled_at: number | null;
  applied_at: number | null;
}

type D = Pick<BaseDeps, "db" | "now">;

/**
 * Apply raises whose 48 hours are over — only over the value they were signed against. A cap that changed
 * meanwhile (lowered at once) keeps its value and the stale raise is cancelled (journaled).
 */
export function applyDueLimitChanges(deps: D): number {
  const now = deps.now();
  const due = deps.db
    .prepare("SELECT * FROM limit_changes WHERE applied_at IS NULL AND cancelled_at IS NULL AND effective_at <= ? ORDER BY id")
    .all(now) as LimitChangeRow[];
  if (!due.length) return 0;
  let applied = 0;
  deps.db.transaction(() => {
    for (const ch of due) {
      const res = deps.db
        .prepare("UPDATE grant_limits SET value = ?, updated_by = ?, updated_at = ? WHERE name = ? AND value = ?")
        .run(ch.new_value, `change:${ch.id}`, now, ch.name, ch.old_value);
      if (res.changes === 1) {
        deps.db.prepare("UPDATE limit_changes SET applied_at = ? WHERE id = ?").run(now, ch.id);
        audit(deps, "limits.applied", { actor: "system", target: ch.name, meta: { change: ch.id, from: ch.old_value, to: ch.new_value } });
        applied++;
      } else {
        deps.db.prepare("UPDATE limit_changes SET cancelled_at = ? WHERE id = ?").run(now, ch.id);
        audit(deps, "limits.raise_cancelled", { actor: "system", target: ch.name, meta: { change: ch.id, via: "stale", from: ch.old_value, to: ch.new_value } });
      }
    }
  })();
  return applied;
}

export function readLimits(deps: D): Record<LimitName, LimitRow> {
  applyDueLimitChanges(deps);
  const rows = deps.db.prepare("SELECT * FROM grant_limits").all() as LimitRow[];
  return Object.fromEntries(rows.map((r) => [r.name, r])) as Record<LimitName, LimitRow>;
}

export function limitValue(deps: D, name: LimitName): number {
  return readLimits(deps)[name].value;
}

export function pendingLimitChanges(deps: D): LimitChangeRow[] {
  return deps.db
    .prepare("SELECT * FROM limit_changes WHERE applied_at IS NULL AND cancelled_at IS NULL ORDER BY id")
    .all() as LimitChangeRow[];
}

/** Validate a requested change (before the passkey operation is created). */
export function checkLimitChange(deps: D, name: string, value: unknown): { name: LimitName; from: number; to: number; hard: boolean } {
  if (!(LIMIT_NAMES as readonly string[]).includes(name)) throw new HttpError(400, "validation", { fields: { name: LIMIT_NAMES.join("|") } });
  const n = name as LimitName;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > LIMIT_CEILING[n]) {
    throw new HttpError(400, "validation", { fields: { value: `0..${LIMIT_CEILING[n]}` } });
  }
  const row = readLimits(deps)[n];
  if (row.value === value) throw new HttpError(400, "validation", { fields: { value: "unchanged" } });
  assertNoPendingRaise(deps, n, row, value);
  return { name: n, from: row.value, to: value, hard: Boolean(row.hard) };
}

/** One raise per cap waits at a time: a second one is refused until the first is cancelled or applied. */
function assertNoPendingRaise(deps: D, name: LimitName, row: LimitRow, to: number): void {
  if (!(row.hard && to > row.value)) return;
  const pending = deps.db.prepare("SELECT id FROM limit_changes WHERE name = ? AND applied_at IS NULL AND cancelled_at IS NULL").get(name) as { id: number } | undefined;
  if (pending) throw new HttpError(409, "op_invalid", { fields: { value: `a raise of this cap is already waiting (change #${pending.id}): cancel it first` } });
}

/**
 * Execute a signed change: lowering (or any change of a soft cap) applies now; raising a hard cap waits
 * 48 hours. Returns the change row and, for a delayed raise, the one-time cancel token for the letter.
 */
export function executeLimitChange(
  deps: D,
  input: { name: LimitName; from: number; to: number; opId: number; actor: number },
): { change: LimitChangeRow; cancelToken: string | null; delayed: boolean; superseded: LimitChangeRow[] } {
  return deps.db.transaction(() => {
    const row = readLimits(deps)[input.name];
    if (row.value !== input.from) throw new HttpError(409, "op_invalid", { fields: { value: "changed since the operation was signed" } });
    assertNoPendingRaise(deps, input.name, row, input.to);
    const now = deps.now();
    const delayed = Boolean(row.hard) && input.to > input.from;
    // a change that applies now ends every raise of this cap still waiting
    const superseded = delayed
      ? []
      : (deps.db.prepare("SELECT * FROM limit_changes WHERE name = ? AND applied_at IS NULL AND cancelled_at IS NULL ORDER BY id").all(input.name) as LimitChangeRow[]);
    for (const p of superseded) {
      deps.db.prepare("UPDATE limit_changes SET cancelled_at = ? WHERE id = ?").run(now, p.id);
      audit(deps, "limits.raise_cancelled", { actor: input.actor, target: p.name, meta: { change: p.id, via: "superseded", to: p.new_value, op: input.opId } });
    }
    const token = randomToken(24);
    const id = Number(
      deps.db
        .prepare(
          `INSERT INTO limit_changes (name, old_value, new_value, op_id, cancel_hash, created_at, effective_at, applied_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(input.name, input.from, input.to, input.opId, sha256Hex(token), now, delayed ? now + RAISE_DELAY_MS : now, delayed ? null : now).lastInsertRowid,
    );
    if (!delayed) deps.db.prepare("UPDATE grant_limits SET value = ?, updated_by = ?, updated_at = ? WHERE name = ?").run(input.to, `user:${input.actor}`, now, input.name);
    audit(deps, delayed ? "limits.raise_requested" : "limits.changed", {
      actor: input.actor,
      target: input.name,
      meta: { change: id, from: input.from, to: input.to, effectiveAt: new Date(delayed ? now + RAISE_DELAY_MS : now).toISOString(), op: input.opId },
    });
    const change = deps.db.prepare("SELECT * FROM limit_changes WHERE id = ?").get(id) as LimitChangeRow;
    return { change, cancelToken: delayed ? token : null, delayed, superseded: superseded.map((p) => ({ ...p, cancelled_at: now })) };
  })();
}

/** Cancel a pending raise: from the admin (by id) or from the letter (by token). */
export function cancelLimitChange(deps: D, by: { id: number; actor: number } | { token: string }): LimitChangeRow {
  return deps.db.transaction(() => {
    const row =
      "token" in by
        ? (deps.db.prepare("SELECT * FROM limit_changes WHERE cancel_hash = ?").get(sha256Hex(by.token)) as LimitChangeRow | undefined)
        : (deps.db.prepare("SELECT * FROM limit_changes WHERE id = ?").get(by.id) as LimitChangeRow | undefined);
    if (!row) throw new HttpError(404, "not_found");
    if (row.applied_at || row.cancelled_at) throw new HttpError(409, "op_invalid");
    deps.db.prepare("UPDATE limit_changes SET cancelled_at = ? WHERE id = ?").run(deps.now(), row.id);
    audit(deps, "limits.raise_cancelled", { actor: "token" in by ? "system" : by.actor, target: row.name, meta: { change: row.id, via: "token" in by ? "letter" : "admin" } });
    return { ...row, cancelled_at: deps.now() };
  })();
}
