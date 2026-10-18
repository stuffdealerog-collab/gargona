/**
 * Double-entry credits ledger (E6.1; 03 «Кредиты — двойная запись»; 04 §6.1, §13).
 *
 * Accounts (balances in credits; 1 credit = $0.01 in a subscription):
 *   grant:<id>           available credits of one credit grant (a "bucket" row: bonus, subscription, pack)
 *   hold:<reservationId> credits held for a running job
 *   sys:issued:<bucket>  where credits come from (negative = credits we owe users)
 *   sys:revenue          captured (spent) credits
 *   sys:expired          credits that expired
 *   sys:revoked          credits of a grant the site revoked (a code's «end of access», E8.3)
 *
 * Every change is one transaction of entries that sum to zero; user-side accounts never go below
 * zero (checked in code and by a CHECK constraint), so Σ balances over all accounts is always 0.
 *
 *   grant    sys:issued → grant
 *   reserve  grants (spend order) → hold          not enough → insufficient_credits, nothing moves
 *   capture  hold → revenue (amount) + the rest of the hold back to its grants
 *   release  hold → grants                        (refund of a held reservation: job failed)
 *   refund   revenue → grants                     (auto-refund after capture: critical defect, E1.3)
 *   expire   grant → sys:expired                  (bonus and subscription; packs never expire)
 *   renew    subscription grants → new subscription grant, capped at 2 monthly norms; excess expires
 *   revoke   grant → sys:revoked                  (what is left of a revoked grant; credits of a job held
 *                                                  from it go to sys:revoked when the job is released or
 *                                                  refunded later; kept as an 'expire' transaction with
 *                                                  meta.reason "revoked": the kinds are a CHECK of v1)
 *
 * Spend order (04 §6.1, like Stripe credit grants): earliest expiry first; at an equal date bonus,
 * then subscription, then pack; packs have no expiry and always go last.
 * Idempotency: grant/reserve take a key, renew requires one (the checkout invoice id: a repeated
 * webhook must not issue the norm twice); capture/refund are idempotent by state and also accept a
 * key. Keys are scoped per user; the same key with a different request → idempotency_conflict.
 * Lock order: user accounts are locked in account-id order everywhere (see postgres.ts).
 */
import { createHash, randomUUID } from "node:crypto";
import { int, type SqlDb, type TxOptions } from "../storage/db.ts";

export type Bucket = "bonus" | "subscription" | "pack";
export const BUCKETS: readonly Bucket[] = ["bonus", "subscription", "pack"];
export type ReservationStatus = "held" | "captured" | "released" | "refunded";

export const DAY_MS = 86_400_000;
/** Ceiling of the subscription bucket after a renewal, in monthly norms (04 §13 «потолок 2× месячной нормы»). */
export const SUBSCRIPTION_CAP_NORMS = 2;
/** Expired subscription credits stay unswept this long, so a late renewal webhook can still carry them over. */
export const RENEWAL_WINDOW_MS = 2 * DAY_MS;
/** Credits refunded into a grant that expired meanwhile come back in a new grant valid this long. */
export const DEFAULT_REFUND_GRACE_MS = 7 * DAY_MS;
export const MAX_AMOUNT = 100_000_000;

export const SYS = {
  issued: (b: Bucket) => `sys:issued:${b}`,
  revenue: "sys:revenue",
  expired: "sys:expired",
  revoked: "sys:revoked",
} as const;

const SPEND_ORDER =
  "CASE WHEN g.expires_at IS NULL THEN 1 ELSE 0 END, g.expires_at, CASE g.bucket WHEN 'bonus' THEN 0 WHEN 'subscription' THEN 1 ELSE 2 END, g.created_at, g.id";
/** Reads that must see one snapshot of several tables, without taking write locks. */
const READ_SNAPSHOT: TxOptions = { isolation: "repeatable read", readOnly: true };
const BUCKET_RANK: Record<Bucket, number> = { bonus: 0, subscription: 1, pack: 2 };

/** SPEND_ORDER in code: rows are locked in account-id order and sorted into spend order afterwards. */
function bySpendOrder(
  a: { id: string; bucket: Bucket; expires_at: unknown; created_at: unknown },
  b: { id: string; bucket: Bucket; expires_at: unknown; created_at: unknown },
): number {
  const ea = a.expires_at === null ? Number.POSITIVE_INFINITY : int(a.expires_at);
  const eb = b.expires_at === null ? Number.POSITIVE_INFINITY : int(b.expires_at);
  if (ea !== eb) return ea < eb ? -1 : 1;
  if (a.bucket !== b.bucket) return BUCKET_RANK[a.bucket] - BUCKET_RANK[b.bucket];
  if (int(a.created_at) !== int(b.created_at)) return int(a.created_at) - int(b.created_at);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** ORDER BY an id column in byte order (the order post() uses), whatever the Postgres locale. */
const byId = (q: SqlDb, col: string) => `${col}${q.dialect === "postgres" ? ' COLLATE "C"' : ""}`;

export type LedgerErrorCode = "insufficient_credits" | "idempotency_conflict" | "invalid_state" | "not_found" | "invalid_amount" | "invalid_grant" | "invalid_request";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: LedgerErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export interface GrantInput {
  userId: string;
  bucket: Bucket;
  amount: number;
  /** Required for bonus and subscription; must be absent for packs (purchased credits never expire). */
  expiresAt?: number | null;
  source: string;
  idempotencyKey?: string;
}

export interface GrantResult {
  grantId: string;
  txnId: string;
  userId: string;
  bucket: Bucket;
  amount: number;
  expiresAt: number | null;
}

export interface ReserveInput {
  userId: string;
  amount: number;
  idempotencyKey?: string;
  jobId?: string | null;
  meta?: Record<string, unknown>;
}

export interface ReservationPart {
  grantId: string;
  bucket: Bucket;
  held: number;
  captured: number;
}

export interface Reservation {
  id: string;
  userId: string;
  amount: number;
  captured: number;
  status: ReservationStatus;
  jobId: string | null;
  parts: ReservationPart[];
  createdAt: number;
  updatedAt: number;
}

export interface RenewInput {
  userId: string;
  monthlyNorm: number;
  periodEnd: number;
  source: string;
  /** Required: the checkout's invoice id, so a repeated renewal webhook issues the norm once. */
  idempotencyKey: string;
}

export interface RenewResult {
  grantId: string;
  issued: number;
  carried: number;
  expired: number;
}

export interface BalanceView {
  available: number;
  held: number;
  buckets: Record<Bucket, number>;
  /** In spend order: the cabinet shows which bucket a charge comes from (24 §2). */
  grants: Array<{ id: string; bucket: Bucket; available: number; expiresAt: number | null; source: string }>;
}

export interface AuditReport {
  ok: boolean;
  problems: string[];
  totals: { issued: number; available: number; held: number; captured: number; expired: number; revoked: number; sum: number };
}

interface Entry {
  account: string;
  amount: number;
}

interface ReservationRow {
  id: string;
  user_id: string;
  account_id: string;
  amount: unknown;
  captured: unknown;
  status: ReservationStatus;
  job_id: string | null;
  created_at: unknown;
  updated_at: unknown;
}

export interface LedgerOptions {
  now?: () => number;
  ids?: () => string;
  refundGraceMs?: number;
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

function checkAmount(n: unknown, what = "amount"): number {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0 || n > MAX_AMOUNT) {
    throw new LedgerError("invalid_amount", `${what} must be a whole number of credits between 1 and ${MAX_AMOUNT}`, { [what]: n });
  }
  return n;
}

export class Ledger {
  readonly db: SqlDb;
  private readonly now: () => number;
  private readonly ids: () => string;
  private readonly refundGraceMs: number;

  constructor(db: SqlDb, opts: LedgerOptions = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.ids = opts.ids ?? randomUUID;
    this.refundGraceMs = opts.refundGraceMs ?? DEFAULT_REFUND_GRACE_MS;
  }

  // ----- primitives -------------------------------------------------------------------------

  private async ensureAccount(q: SqlDb, id: string, kind: "grant" | "hold" | "system", userId: string | null): Promise<void> {
    await q.run("INSERT INTO accounts (id, kind, user_id, balance, created_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT (id) DO NOTHING", [
      id,
      kind,
      userId,
      this.now(),
    ]);
  }

  /** Write one balanced transaction; entries on the same account are merged, accounts locked in id order. */
  private async post(
    q: SqlDb,
    kind: "grant" | "reserve" | "capture" | "release" | "refund" | "expire" | "renew",
    entries: Entry[],
    ref: { userId?: string | null; reservationId?: string | null; meta?: Record<string, unknown> } = {},
  ): Promise<string> {
    const merged = new Map<string, number>();
    for (const e of entries) {
      if (!Number.isSafeInteger(e.amount)) throw new Error(`ledger: non-integer amount on ${e.account}`);
      merged.set(e.account, (merged.get(e.account) ?? 0) + e.amount);
    }
    const lines = [...merged].filter(([, a]) => a !== 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sum = lines.reduce((s, [, a]) => s + a, 0);
    if (sum !== 0) throw new Error(`ledger: unbalanced ${kind} transaction (sum ${sum})`);
    const id = this.ids();
    await q.run("INSERT INTO ledger_txns (id, kind, user_id, reservation_id, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
      id,
      kind,
      ref.userId ?? null,
      ref.reservationId ?? null,
      ref.meta ? JSON.stringify(ref.meta) : null,
      this.now(),
    ]);
    for (const [seq, [account, amount]] of lines.entries()) {
      const r = await q.run("UPDATE accounts SET balance = balance + ? WHERE id = ? AND (kind = 'system' OR balance + ? >= 0)", [amount, account, amount]);
      if (r.changes !== 1) throw new Error(`ledger: ${kind} would overdraw or miss account ${account}`);
      await q.run("INSERT INTO ledger_entries (txn_id, seq, account_id, amount) VALUES (?, ?, ?, ?)", [id, seq, account, amount]);
    }
    return id;
  }

  /** Run `fn` once per (scope, key); a replay returns the stored result, a different request conflicts. */
  private async idem<T>(q: SqlDb, scope: string, key: string | undefined, request: unknown, fn: () => Promise<T>): Promise<T> {
    if (key === undefined) return fn();
    if (typeof key !== "string" || !key || key.length > 200) throw new LedgerError("invalid_request", "idempotency key must be 1-200 characters");
    const hash = createHash("sha256").update(stable(request)).digest("hex");
    const row = await q.get<{ request_hash: string; result: string }>(
      `SELECT request_hash, result FROM idempotency_keys WHERE scope = ? AND key = ?${q.forUpdate}`,
      [scope, key],
    );
    if (row) {
      if (row.request_hash !== hash) throw new LedgerError("idempotency_conflict", "this idempotency key was used for a different request", { scope, key });
      return JSON.parse(row.result) as T;
    }
    const result = await fn();
    await q.run("INSERT INTO idempotency_keys (scope, key, request_hash, result, created_at) VALUES (?, ?, ?, ?, ?)", [
      scope,
      key,
      hash,
      JSON.stringify(result),
      this.now(),
    ]);
    return result;
  }

  private async loadReservation(q: SqlDb, id: string, lock = false): Promise<Reservation> {
    const r = await q.get<ReservationRow>(`SELECT * FROM reservations WHERE id = ?${lock ? q.forUpdate : ""}`, [id]);
    if (!r) throw new LedgerError("not_found", `reservation ${id} not found`, { reservationId: id });
    const parts = await q.all<{ grant_id: string; bucket: Bucket; held: unknown; captured: unknown }>(
      `SELECT p.grant_id, g.bucket, p.held, p.captured FROM reservation_parts p JOIN credit_grants g ON g.id = p.grant_id
       WHERE p.reservation_id = ? ORDER BY p.seq`,
      [id],
    );
    return {
      id: r.id,
      userId: r.user_id,
      amount: int(r.amount),
      captured: int(r.captured),
      status: r.status,
      jobId: r.job_id,
      parts: parts.map((p) => ({ grantId: p.grant_id, bucket: p.bucket, held: int(p.held), captured: int(p.captured) })),
      createdAt: int(r.created_at),
      updatedAt: int(r.updated_at),
    };
  }

  /**
   * The account credits go back to when a hold is released or a capture refunded: the source grant;
   * if that grant has expired or was closed by a renewal meanwhile — for a subscription grant the
   * user's current subscription grant, otherwise a new grant of the same bucket valid for the grace
   * period. (Credits returned after a renewal can lift the subscription bucket above its 2-norm cap:
   * they were the user's before the renewal.)
   */
  private async returnTarget(q: SqlDb, grantId: string, userId: string, amount: number, reservationId: string): Promise<string> {
    const g = await q.get<{ account_id: string; bucket: Bucket; expires_at: unknown; revoked_at: unknown }>(
      "SELECT account_id, bucket, expires_at, revoked_at FROM credit_grants WHERE id = ?",
      [grantId],
    );
    if (!g) throw new Error(`ledger: grant ${grantId} vanished`);
    // A revoked grant never comes back, not even through a grace grant.
    if (g.revoked_at !== null && g.revoked_at !== undefined) {
      await this.ensureAccount(q, SYS.revoked, "system", null);
      return SYS.revoked;
    }
    const now = this.now();
    if (g.expires_at === null || int(g.expires_at) > now) return g.account_id;
    if (g.bucket === "subscription") {
      const current = await q.get<{ account_id: string }>(
        "SELECT account_id FROM credit_grants WHERE user_id = ? AND bucket = 'subscription' AND expires_at > ? ORDER BY expires_at DESC, created_at DESC LIMIT 1",
        [userId, now],
      );
      if (current) return current.account_id;
    }
    const id = this.ids();
    const account = `grant:${id}`;
    await this.ensureAccount(q, account, "grant", userId);
    await q.run(
      "INSERT INTO credit_grants (id, user_id, bucket, account_id, amount, expires_at, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, userId, g.bucket, account, amount, now + this.refundGraceMs, `refund_grace:${reservationId}:${grantId}`, now],
    );
    return account;
  }

  // ----- operations -------------------------------------------------------------------------

  async grant(input: GrantInput): Promise<GrantResult> {
    const amount = checkAmount(input.amount);
    if (!BUCKETS.includes(input.bucket)) throw new LedgerError("invalid_grant", `unknown bucket ${String(input.bucket)}`);
    if (!input.userId || !input.source) throw new LedgerError("invalid_grant", "userId and source are required");
    const expiresAt = input.expiresAt ?? null;
    if (input.bucket === "pack" && expiresAt !== null) throw new LedgerError("invalid_grant", "purchased credits (pack) never expire");
    if (input.bucket !== "pack") {
      if (expiresAt === null) throw new LedgerError("invalid_grant", `${input.bucket} credits need an expiry date`);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.now()) throw new LedgerError("invalid_grant", "expiresAt must be in the future");
    }
    return this.db.tx((q) =>
      this.idem(q, `grant:${input.userId}`, input.idempotencyKey, { ...input, amount, expiresAt, idempotencyKey: undefined }, async () => {
        const grantId = this.ids();
        const account = `grant:${grantId}`;
        const issued = SYS.issued(input.bucket);
        await this.ensureAccount(q, issued, "system", null);
        await this.ensureAccount(q, account, "grant", input.userId);
        await q.run(
          "INSERT INTO credit_grants (id, user_id, bucket, account_id, amount, expires_at, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [grantId, input.userId, input.bucket, account, amount, expiresAt, input.source, this.now()],
        );
        const txnId = await this.post(
          q,
          "grant",
          [
            { account: issued, amount: -amount },
            { account, amount },
          ],
          { userId: input.userId, meta: { grantId, bucket: input.bucket, source: input.source } },
        );
        return { grantId, txnId, userId: input.userId, bucket: input.bucket, amount, expiresAt };
      }),
    );
  }

  async reserve(input: ReserveInput): Promise<Reservation> {
    const amount = checkAmount(input.amount);
    if (!input.userId) throw new LedgerError("invalid_request", "userId is required");
    return this.db.tx(async (q) => {
      const id = await this.idem(q, `reserve:${input.userId}`, input.idempotencyKey, { userId: input.userId, amount, jobId: input.jobId ?? null }, async () => {
        const now = this.now();
        // Locked in account-id order like every other ledger write (no deadlock with a parallel
        // release of the same user on Postgres), then sorted into spend order.
        const grants = (
          await q.all<{ id: string; account_id: string; balance: unknown; bucket: Bucket; expires_at: unknown; created_at: unknown }>(
            `SELECT g.id, g.account_id, a.balance, g.bucket, g.expires_at, g.created_at FROM credit_grants g JOIN accounts a ON a.id = g.account_id
             WHERE g.user_id = ? AND a.balance > 0 AND (g.expires_at IS NULL OR g.expires_at > ?)
             ORDER BY ${byId(q, "g.account_id")}${q.forUpdate}`,
            [input.userId, now],
          )
        ).sort(bySpendOrder);
        const available = grants.reduce((s, g) => s + int(g.balance), 0);
        if (available < amount) {
          throw new LedgerError("insufficient_credits", `${amount} credits requested, ${available} available`, { requested: amount, available });
        }
        const resId = this.ids();
        const hold = `hold:${resId}`;
        await this.ensureAccount(q, hold, "hold", input.userId);
        await q.run(
          "INSERT INTO reservations (id, user_id, account_id, amount, captured, status, job_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'held', ?, ?, ?)",
          [resId, input.userId, hold, amount, input.jobId ?? null, now, now],
        );
        const entries: Entry[] = [{ account: hold, amount }];
        let left = amount;
        let seq = 0;
        for (const g of grants) {
          if (left === 0) break;
          const take = Math.min(int(g.balance), left);
          left -= take;
          entries.push({ account: g.account_id, amount: -take });
          await q.run("INSERT INTO reservation_parts (reservation_id, seq, grant_id, held, captured) VALUES (?, ?, ?, ?, 0)", [resId, seq++, g.id, take]);
        }
        await this.post(q, "reserve", entries, { userId: input.userId, reservationId: resId, meta: { jobId: input.jobId ?? null, ...input.meta } });
        return resId;
      });
      return this.loadReservation(q, id);
    });
  }

  /** Capture `amount` (default: all) of a held reservation; the rest goes back to its grants. */
  async capture(input: { reservationId: string; amount?: number; idempotencyKey?: string; meta?: Record<string, unknown> }): Promise<Reservation> {
    return this.db.tx(async (q) => {
      const res = await this.loadReservation(q, input.reservationId, true);
      const amount = checkAmount(input.amount ?? res.amount);
      if (amount > res.amount) throw new LedgerError("invalid_amount", `cannot capture ${amount} of a ${res.amount} reservation`);
      await this.idem(q, `capture:${res.userId}`, input.idempotencyKey, { reservationId: res.id, amount }, async () => {
        if (res.status === "captured") {
          if (res.captured !== amount) throw new LedgerError("invalid_state", `reservation already captured with ${res.captured}`, { status: res.status });
          return res.id;
        }
        if (res.status !== "held") throw new LedgerError("invalid_state", `reservation is ${res.status}`, { status: res.status });
        const entries: Entry[] = [
          { account: `hold:${res.id}`, amount: -res.amount },
          { account: SYS.revenue, amount },
        ];
        await this.ensureAccount(q, SYS.revenue, "system", null);
        let left = amount;
        for (const [seq, p] of res.parts.entries()) {
          const take = Math.min(p.held, left);
          left -= take;
          if (take) await q.run("UPDATE reservation_parts SET captured = ? WHERE reservation_id = ? AND seq = ?", [take, res.id, seq]);
          const back = p.held - take;
          if (back) entries.push({ account: await this.returnTarget(q, p.grantId, res.userId, back, res.id), amount: back });
        }
        await q.run("UPDATE reservations SET status = 'captured', captured = ?, updated_at = ? WHERE id = ?", [amount, this.now(), res.id]);
        await this.post(q, "capture", entries, { userId: res.userId, reservationId: res.id, meta: { amount, ...input.meta } });
        return res.id;
      });
      return this.loadReservation(q, res.id);
    });
  }

  /**
   * Give the credits back: a held reservation is released (job failed or cancelled), a captured one
   * refunded (critical defect found after delivery). Already released or refunded → unchanged.
   */
  async refund(input: { reservationId: string; reason: string; idempotencyKey?: string; meta?: Record<string, unknown> }): Promise<Reservation> {
    return this.db.tx(async (q) => {
      const res = await this.loadReservation(q, input.reservationId, true);
      await this.idem(q, `refund:${res.userId}`, input.idempotencyKey, { reservationId: res.id }, async () => {
        if (res.status === "released" || res.status === "refunded") return res.id;
        const held = res.status === "held";
        const from = held ? `hold:${res.id}` : SYS.revenue;
        const total = held ? res.amount : res.captured;
        const entries: Entry[] = [{ account: from, amount: -total }];
        for (const p of res.parts) {
          const back = held ? p.held : p.captured;
          if (back) entries.push({ account: await this.returnTarget(q, p.grantId, res.userId, back, res.id), amount: back });
        }
        await q.run("UPDATE reservations SET status = ?, updated_at = ? WHERE id = ?", [held ? "released" : "refunded", this.now(), res.id]);
        await this.post(q, held ? "release" : "refund", entries, {
          userId: res.userId,
          reservationId: res.id,
          meta: { reason: input.reason, ...input.meta },
        });
        return res.id;
      });
      return this.loadReservation(q, res.id);
    });
  }

  /**
   * Annul what is left of a grant (the site revoked the code that gave it, E8.3): its balance moves to
   * sys:revoked and the grant closes (no reservation takes from it; credits of a job held from it go to
   * sys:revoked when released). Idempotent: a revoked grant answers with what was annulled then (0).
   */
  async revokeGrant(input: { grantId: string; reason: string; meta?: Record<string, unknown> }): Promise<{ grantId: string; annulled: number; alreadyRevoked: boolean }> {
    return this.db.tx(async (q) => {
      const g = await q.get<{ id: string; user_id: string; account_id: string; bucket: Bucket; revoked_at: unknown }>(
        `SELECT id, user_id, account_id, bucket, revoked_at FROM credit_grants WHERE id = ?${q.forUpdate}`,
        [input.grantId],
      );
      if (!g) throw new LedgerError("not_found", `grant ${input.grantId} not found`, { grantId: input.grantId });
      if (g.revoked_at !== null && g.revoked_at !== undefined) return { grantId: g.id, annulled: 0, alreadyRevoked: true };
      const acc = await q.get<{ balance: unknown }>(`SELECT balance FROM accounts WHERE id = ?${q.forUpdate}`, [g.account_id]);
      const bal = int(acc?.balance);
      const now = this.now();
      // Packs keep their NULL expiry (a CHECK of v1); revoked_at alone closes them.
      await q.run("UPDATE credit_grants SET revoked_at = ?, expires_at = CASE WHEN bucket = 'pack' THEN expires_at WHEN expires_at > ? THEN ? ELSE expires_at END WHERE id = ?", [now, now, now, g.id]);
      if (bal > 0) {
        await this.ensureAccount(q, SYS.revoked, "system", null);
        await this.post(
          q,
          "expire",
          [
            { account: g.account_id, amount: -bal },
            { account: SYS.revoked, amount: bal },
          ],
          { userId: g.user_id, meta: { grantId: g.id, bucket: g.bucket, reason: "revoked", why: input.reason, ...input.meta } },
        );
      }
      return { grantId: g.id, annulled: bal, alreadyRevoked: false };
    });
  }

  /** Sweep expired bonus and subscription grants into sys:expired. Packs have no expiry. */
  async expireDue(): Promise<{ grants: number; credits: number }> {
    return this.db.tx(async (q) => {
      const now = this.now();
      const rows = await q.all<{ id: string; user_id: string; account_id: string; bucket: Bucket; balance: unknown }>(
        `SELECT g.id, g.user_id, g.account_id, g.bucket, a.balance FROM credit_grants g JOIN accounts a ON a.id = g.account_id
         WHERE a.balance > 0 AND g.expires_at IS NOT NULL
           AND ((g.bucket <> 'subscription' AND g.expires_at <= ?) OR (g.bucket = 'subscription' AND g.expires_at <= ?))
         ORDER BY ${byId(q, "g.account_id")}${q.forUpdate}`,
        [now, now - RENEWAL_WINDOW_MS],
      );
      if (rows.length) await this.ensureAccount(q, SYS.expired, "system", null);
      let credits = 0;
      for (const r of rows) {
        const bal = int(r.balance);
        credits += bal;
        await this.post(
          q,
          "expire",
          [
            { account: r.account_id, amount: -bal },
            { account: SYS.expired, amount: bal },
          ],
          { userId: r.user_id, meta: { grantId: r.id, bucket: r.bucket } },
        );
      }
      return { grants: rows.length, credits };
    });
  }

  /**
   * New subscription period: issue the monthly norm and carry the unspent subscription credits over,
   * keeping the bucket at most SUBSCRIPTION_CAP_NORMS × norm (04 §6.1); the excess expires. A downgrade
   * passes the new tariff's norm (04 §6.6: carried credits kept within two norms of the new tariff).
   * The previous subscription grants are closed at once (an early renewal or an upgrade mid-period),
   * so credits of a job held before the renewal come back into the new grant, not into a grant that
   * would be swept later (returnTarget).
   */
  async renewSubscription(input: RenewInput): Promise<RenewResult> {
    const norm = checkAmount(input.monthlyNorm, "monthlyNorm");
    if (!Number.isSafeInteger(input.periodEnd) || input.periodEnd <= this.now()) throw new LedgerError("invalid_grant", "periodEnd must be in the future");
    if (!input.userId || !input.source) throw new LedgerError("invalid_grant", "userId and source are required");
    if (typeof input.idempotencyKey !== "string" || !input.idempotencyKey) {
      throw new LedgerError("invalid_request", "a renewal needs an idempotency key (the checkout invoice id): a repeated webhook must not issue the norm twice");
    }
    return this.db.tx((q) =>
      this.idem(q, `renew:${input.userId}`, input.idempotencyKey, { ...input, idempotencyKey: undefined }, async () => {
        const now = this.now();
        const old = await q.all<{ id: string; account_id: string; balance: unknown }>(
          `SELECT g.id, g.account_id, a.balance FROM credit_grants g JOIN accounts a ON a.id = g.account_id
           WHERE g.user_id = ? AND g.bucket = 'subscription' AND a.balance > 0 ORDER BY ${byId(q, "g.account_id")}${q.forUpdate}`,
          [input.userId],
        );
        await q.run("UPDATE credit_grants SET expires_at = ? WHERE user_id = ? AND bucket = 'subscription' AND expires_at > ?", [now, input.userId, now]);
        const total = old.reduce((s, g) => s + int(g.balance), 0);
        const carried = Math.min(total, Math.max(0, SUBSCRIPTION_CAP_NORMS * norm - norm));
        const expired = total - carried;
        const grantId = this.ids();
        const account = `grant:${grantId}`;
        const issued = SYS.issued("subscription");
        await this.ensureAccount(q, issued, "system", null);
        await this.ensureAccount(q, SYS.expired, "system", null);
        await this.ensureAccount(q, account, "grant", input.userId);
        await q.run(
          "INSERT INTO credit_grants (id, user_id, bucket, account_id, amount, expires_at, source, created_at) VALUES (?, ?, 'subscription', ?, ?, ?, ?, ?)",
          [grantId, input.userId, account, norm + carried, input.periodEnd, input.source, now],
        );
        const entries: Entry[] = [
          ...old.map((g) => ({ account: g.account_id, amount: -int(g.balance) })),
          { account, amount: norm + carried },
          { account: issued, amount: -norm },
          { account: SYS.expired, amount: expired },
        ];
        await this.post(q, "renew", entries, { userId: input.userId, meta: { grantId, norm, carried, expired, source: input.source } });
        return { grantId, issued: norm, carried, expired };
      }),
    );
  }

  // ----- reads ------------------------------------------------------------------------------

  async getReservation(id: string): Promise<Reservation> {
    return this.loadReservation(this.db, id);
  }

  async balance(userId: string): Promise<BalanceView> {
    const now = this.now();
    const [rows, heldRow] = await this.db.tx(
      async (q) =>
        [
          await q.all<{ id: string; bucket: Bucket; expires_at: unknown; balance: unknown; source: string }>(
            `SELECT g.id, g.bucket, g.expires_at, a.balance, g.source FROM credit_grants g JOIN accounts a ON a.id = g.account_id
             WHERE g.user_id = ? AND a.balance > 0 AND (g.expires_at IS NULL OR g.expires_at > ?) ORDER BY ${SPEND_ORDER}`,
            [userId, now],
          ),
          await q.get<{ s: unknown }>("SELECT COALESCE(SUM(balance), 0) AS s FROM accounts WHERE user_id = ? AND kind = 'hold'", [userId]),
        ] as const,
      READ_SNAPSHOT,
    );
    const buckets: Record<Bucket, number> = { bonus: 0, subscription: 0, pack: 0 };
    const grants = rows.map((r) => {
      const available = int(r.balance);
      buckets[r.bucket] += available;
      return { id: r.id, bucket: r.bucket, available, expiresAt: r.expires_at === null ? null : int(r.expires_at), source: r.source };
    });
    return { available: grants.reduce((s, g) => s + g.available, 0), held: int(heldRow?.s), buckets, grants };
  }

  /**
   * Check every ledger invariant on one consistent snapshot (REPEATABLE READ on Postgres: under READ
   * COMMITTED each query would see its own snapshot and a concurrent job would make the audit fail
   * falsely); used by tests after each step and by GET /admin/audit.
   */
  async audit(): Promise<AuditReport> {
    return this.db.tx((q) => this.auditIn(q), READ_SNAPSHOT);
  }

  private async auditIn(q: SqlDb): Promise<AuditReport> {
    const problems: string[] = [];
    const unbalanced = await q.all<{ txn_id: string; s: unknown }>(
      "SELECT txn_id, SUM(amount) AS s FROM ledger_entries GROUP BY txn_id HAVING SUM(amount) <> 0",
    );
    for (const u of unbalanced) problems.push(`transaction ${u.txn_id} sums to ${int(u.s)}`);
    const drift = await q.all<{ id: string; balance: unknown; s: unknown }>(
      `SELECT a.id, a.balance, COALESCE(SUM(e.amount), 0) AS s FROM accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id
       GROUP BY a.id, a.balance HAVING a.balance <> COALESCE(SUM(e.amount), 0)`,
    );
    for (const d of drift) problems.push(`account ${d.id} balance ${int(d.balance)} != entries ${int(d.s)}`);
    const negative = await q.all<{ id: string; balance: unknown }>("SELECT id, balance FROM accounts WHERE kind <> 'system' AND balance < 0");
    for (const n of negative) problems.push(`account ${n.id} is negative (${int(n.balance)})`);
    const holds = await q.all<{ id: string; status: ReservationStatus; amount: unknown; balance: unknown }>(
      "SELECT r.id, r.status, r.amount, a.balance FROM reservations r JOIN accounts a ON a.id = r.account_id",
    );
    for (const h of holds) {
      const want = h.status === "held" ? int(h.amount) : 0;
      if (int(h.balance) !== want) problems.push(`reservation ${h.id} (${h.status}) holds ${int(h.balance)}, expected ${want}`);
    }
    const partSums = await q.all<{ id: string; amount: unknown; captured: unknown; held_sum: unknown; captured_sum: unknown }>(
      `SELECT r.id, r.amount, r.captured, SUM(p.held) AS held_sum, SUM(p.captured) AS captured_sum
       FROM reservations r JOIN reservation_parts p ON p.reservation_id = r.id GROUP BY r.id, r.amount, r.captured`,
    );
    for (const p of partSums) {
      if (int(p.held_sum) !== int(p.amount)) problems.push(`reservation ${p.id} parts hold ${int(p.held_sum)} of ${int(p.amount)}`);
      if (int(p.captured_sum) !== int(p.captured)) problems.push(`reservation ${p.id} parts captured ${int(p.captured_sum)} of ${int(p.captured)}`);
    }
    const sumOf = async (where: string) => int((await q.get<{ s: unknown }>(`SELECT COALESCE(SUM(balance), 0) AS s FROM accounts WHERE ${where}`))?.s);
    const totals = {
      issued: -(await sumOf("id LIKE 'sys:issued:%'")),
      available: await sumOf("kind = 'grant'"),
      held: await sumOf("kind = 'hold'"),
      captured: await sumOf(`id = '${SYS.revenue}'`),
      expired: await sumOf(`id = '${SYS.expired}'`),
      revoked: await sumOf(`id = '${SYS.revoked}'`),
      sum: await sumOf("1 = 1"),
    };
    if (totals.sum !== 0) problems.push(`sum of all balances is ${totals.sum}, expected 0`);
    if (totals.issued !== totals.available + totals.held + totals.captured + totals.expired + totals.revoked) {
      problems.push(`issued ${totals.issued} != available + held + captured + expired + revoked`);
    }
    return { ok: problems.length === 0, problems, totals };
  }
}
