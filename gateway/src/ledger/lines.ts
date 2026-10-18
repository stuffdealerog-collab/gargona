/**
 * Ledger lines (K2): a user's credit history for the site's cabinet (site/contract.ts §4, pushed by
 * site/ledger-lines.ts) and for the app (GET /v1/ledger). Derived from the double-entry ledger on every
 * read, never stored apart from it, so they cannot drift from the balances.
 *
 * A transaction's lines come from its entries on the system accounts — what reached or left the user's
 * side. The user-side entries of a transaction sum to minus its system entries, so the lines of a user
 * sum to that user's available + held credits, and over all users (GET /admin/audit):
 *   Σ grant + Σ renew        = issued
 *   −(Σ charge + Σ refund)   = captured
 *   −Σ expire                = expired
 *   −Σ revoke                = revoked
 * A reserve moves credits within the user's side (no line: the cabinet shows `held` from the balance); a
 * release is a line only when credits held from a revoked grant went to sys:revoked.
 *
 *   ledger txn   system entry                 line     credits  bucket
 *   grant        sys:issued:<b>   −x          grant    +x       <b>
 *   renew        sys:issued:subscription −n   renew    +n       subscription
 *                sys:expired      +e          expire   −e       subscription (carried over the 2-norm cap)
 *   capture      sys:revenue      +x          charge   −x       the buckets the reservation took (captured per part)
 *   refund       sys:revenue      −x          refund   +x       the same
 *   expire       sys:expired      +x          expire   −x       meta.bucket (the grant's)
 *   any          sys:revoked      +x          revoke   −x       the buckets of the revoked grants
 *
 * One line per (transaction, kind, bucket): id "<txnId>:<kind>:<bucket>" — stable, so a repeated push is
 * idempotent on the site. Job lines carry the job id and the served model; a cloud-brain task's lines its
 * task id and model "brain". USD amounts are magnitudes (≥ 0; the sign is in `credits`):
 *   ourUsd        charge and refund lines: the transaction's |credits| × the registry's creditUsd in whole
 *                 cents (half up), split over its bucket lines by credits, the last line taking the remainder
 *                 (a transaction's lines always add up to its price, whatever the credit price);
 *   wholesaleUsd  charge lines of API models only: the provider's settled cost of the job (jobs.cost_micros),
 *                 split over the job's bucket lines in proportion to their credits (the last takes the
 *                 remainder, so the lines sum to the cost exactly); our own models show none (04 §4.4:
 *                 the API analogue is shown instead of our GPU cost), nor does the brain (v1).
 * Grant and renew lines carry the grant's `source` as the ledger keeps it (site:<…> for a site grant, admin:<who>
 * for the owner's own, the renewal's source), when it is printable ASCII of at most 200 characters (the site's
 * rule for the field): the cabinet tells an owner's gift from a purchase by it.
 * A new system account in ledger.ts needs its line kind here, or the sums above stop matching.
 */
import type { Registry } from "../registry/types.ts";
import type { LedgerLine } from "../site/contract.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { BUCKETS, SYS, type Bucket } from "./ledger.ts";

/** A grant's source as a line may carry it (site/server/domain/credit-lines.ts accepts exactly this). */
const SOURCE_TEXT = /^[\x20-\x7e]{1,200}$/;

export type LedgerLineKind = "grant" | "renew" | "charge" | "refund" | "expire" | "revoke";
export const LEDGER_LINE_KINDS: readonly LedgerLineKind[] = ["grant", "renew", "charge", "refund", "expire", "revoke"];

/** The ledger_txns columns the lines need. */
export interface LedgerTxnRow {
  id: string;
  kind: string;
  user_id: string | null;
  reservation_id: string | null;
  meta: string | null;
  created_at: unknown;
}

export const TXN_COLUMNS = "id, kind, user_id, reservation_id, meta, created_at";

interface PartRow {
  reservation_id: string;
  held: unknown;
  captured: unknown;
  bucket: Bucket;
  revoked_at: unknown;
}

const ISSUED = "sys:issued:";
const isBucket = (v: unknown): v is Bucket => typeof v === "string" && (BUCKETS as readonly string[]).includes(v);
/**
 * `credits` × `creditUsd` in whole cents, half up. In integers: the registry's credit price has 0.0001
 * steps (registry/load.ts), so it is an exact number of micro-dollars and only the last division rounds.
 */
export const centsOf = (credits: number, creditUsd: number): number => Math.round((credits * Math.round(creditUsd * 1e6)) / 1e4);

function parseMeta(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `?, ?, …` for an IN list. */
const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");

async function inList<T>(q: SqlDb, sql: (marks: string) => string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    out.push(...(await q.all<T>(sql(marks(chunk.length)), chunk)));
  }
  return out;
}

/**
 * Split `total` over buckets by `weights` when they add up to it exactly (they do for every transaction
 * the ledger writes); otherwise the whole amount goes to the first bucket (the sums stay exact either way).
 */
function split(total: number, weights: Map<Bucket, number>, fallback: Bucket): Map<Bucket, number> {
  let sum = 0;
  for (const w of weights.values()) sum += w;
  if (sum === total && total > 0) return new Map([...weights].filter(([, w]) => w > 0));
  return new Map([[weights.keys().next().value ?? fallback, total]]);
}

const KIND_ORDER = new Map(LEDGER_LINE_KINDS.map((k, i) => [k, i]));
const BUCKET_ORDER = new Map(BUCKETS.map((b, i) => [b, i]));

/**
 * The lines of these transactions, in the order of `txns`; the lines of one transaction in a fixed order
 * (kind, then bucket). Transactions without a user (none today) have no lines.
 */
export async function ledgerLinesOf(q: SqlDb, txns: readonly LedgerTxnRow[], reg: Registry): Promise<LedgerLine[]> {
  const own = txns.filter((t) => t.user_id);
  if (!own.length) return [];
  const sys = new Map<string, Array<{ account: string; amount: number }>>();
  for (const e of await inList<{ txn_id: string; account_id: string; amount: unknown }>(
    q,
    (m) => `SELECT txn_id, account_id, amount FROM ledger_entries WHERE txn_id IN (${m}) AND account_id LIKE 'sys:%'`,
    own.map((t) => t.id),
  )) {
    const list = sys.get(e.txn_id) ?? [];
    list.push({ account: e.account_id, amount: int(e.amount) });
    sys.set(e.txn_id, list);
  }
  const resIds = [...new Set(own.flatMap((t) => (t.reservation_id ? [t.reservation_id] : [])))];
  const parts = new Map<string, PartRow[]>();
  for (const p of await inList<PartRow>(
    q,
    (m) =>
      `SELECT p.reservation_id, p.held, p.captured, g.bucket, g.revoked_at FROM reservation_parts p JOIN credit_grants g ON g.id = p.grant_id
       WHERE p.reservation_id IN (${m}) ORDER BY p.reservation_id, p.seq`,
    resIds,
  )) {
    const list = parts.get(p.reservation_id) ?? [];
    list.push(p);
    parts.set(p.reservation_id, list);
  }
  const resJob = new Map<string, string | null>();
  for (const r of await inList<{ id: string; job_id: string | null }>(q, (m) => `SELECT id, job_id FROM reservations WHERE id IN (${m})`, resIds)) resJob.set(r.id, r.job_id);
  const metas = new Map(own.map((t) => [t.id, parseMeta(t.meta)]));
  const jobIds = [...new Set(own.flatMap((t) => {
    const j = (t.reservation_id ? resJob.get(t.reservation_id) : null) ?? metas.get(t.id)!.jobId;
    return typeof j === "string" ? [j] : [];
  }))];
  const jobs = new Map<string, { model: string; served: string | null; cost: number | null }>();
  for (const j of await inList<{ id: string; model: string; served_model: string | null; cost_micros: unknown }>(
    q,
    (m) => `SELECT id, model, served_model, cost_micros FROM jobs WHERE id IN (${m})`,
    jobIds,
  )) {
    jobs.set(j.id, { model: j.model, served: j.served_model, cost: j.cost_micros === null || j.cost_micros === undefined ? null : int(j.cost_micros) });
  }
  // Expire transactions carry their grant's bucket in meta; older rows without it are looked up.
  const grantIds = [...new Set(own.flatMap((t) => {
    const m = metas.get(t.id)!;
    return !isBucket(m.bucket) && typeof m.grantId === "string" ? [m.grantId] : [];
  }))];
  const grantBucket = new Map<string, Bucket>();
  for (const g of await inList<{ id: string; bucket: Bucket }>(q, (m) => `SELECT id, bucket FROM credit_grants WHERE id IN (${m})`, grantIds)) grantBucket.set(g.id, g.bucket);

  const out: LedgerLine[] = [];
  for (const t of own) {
    const meta = metas.get(t.id)!;
    const at = int(t.created_at);
    const ps = t.reservation_id ? (parts.get(t.reservation_id) ?? []) : [];
    const firstBucket: Bucket = ps[0]?.bucket ?? "bonus";
    const jobId = (t.reservation_id ? resJob.get(t.reservation_id) : null) ?? (typeof meta.jobId === "string" ? meta.jobId : null);
    const brainTask = typeof meta.brainTask === "string" ? meta.brainTask : null;
    const job = jobId ? (jobs.get(jobId) ?? null) : null;
    const model = job ? (job.served ?? job.model) : brainTask ? "brain" : typeof meta.model === "string" ? meta.model : null;
    const ref = jobId ? { jobId, ...(model ? { model } : {}) } : brainTask ? { jobId: brainTask, model: "brain" } : {};
    const source = typeof meta.source === "string" && SOURCE_TEXT.test(meta.source) ? { source: meta.source } : {};
    const byBucket = (pick: (p: PartRow) => number, only: (p: PartRow) => boolean = () => true) => {
      const w = new Map<Bucket, number>();
      for (const p of ps) if (only(p)) w.set(p.bucket, (w.get(p.bucket) ?? 0) + pick(p));
      return w;
    };
    const lines: LedgerLine[] = [];
    const add = (kind: LedgerLineKind, bucket: Bucket, credits: number, extra: Partial<LedgerLine> = {}) => {
      if (credits !== 0) lines.push({ id: `${t.id}:${kind}:${bucket}`, userId: t.user_id!, at, kind, credits, bucket, ...extra });
    };
    for (const { account, amount } of sys.get(t.id) ?? []) {
      if (account.startsWith(ISSUED)) {
        const b = account.slice(ISSUED.length);
        if (isBucket(b)) add(t.kind === "renew" ? "renew" : "grant", b, -amount, source);
      } else if (account === SYS.revenue) {
        const kind: LedgerLineKind = amount > 0 ? "charge" : "refund";
        const total = Math.abs(amount);
        // The transaction's price in cents once, split over its bucket lines (the last takes the
        // remainder), so a transaction's lines add up to its price at any credit price.
        const parts = [...split(total, byBucket((p) => int(p.captured)), firstBucket)];
        const totalCents = centsOf(total, reg.creditUsd);
        let left = totalCents;
        parts.forEach(([b, n], i) => {
          const c = i === parts.length - 1 ? left : Math.floor((totalCents * n) / total);
          left -= c;
          add(kind, b, amount > 0 ? -n : n, { ...ref, ourUsd: c / 100 });
        });
      } else if (account === SYS.expired) {
        const b = t.kind === "renew" ? "subscription" : isBucket(meta.bucket) ? meta.bucket : (grantBucket.get(String(meta.grantId)) ?? firstBucket);
        add("expire", b, -amount);
      } else if (account === SYS.revoked) {
        if (t.kind === "expire") {
          // What was left of a revoked grant (ledger.revokeGrant).
          add("revoke", isBucket(meta.bucket) ? meta.bucket : (grantBucket.get(String(meta.grantId)) ?? firstBucket), -amount);
        } else {
          // Credits of a reservation whose grant was revoked meanwhile (ledger.returnTarget).
          const revoked = (p: PartRow) => p.revoked_at !== null && p.revoked_at !== undefined && int(p.revoked_at) <= at;
          const back = t.kind === "capture" ? (p: PartRow) => int(p.held) - int(p.captured) : t.kind === "refund" ? (p: PartRow) => int(p.captured) : (p: PartRow) => int(p.held);
          for (const [b, n] of split(amount, byBucket(back, revoked), firstBucket)) add("revoke", b, -n, ref);
        }
      }
    }
    // The provider's cost of a delivered job of an API model, over its charge lines.
    const charges = lines.filter((l) => l.kind === "charge");
    const servedModel = model ? reg.models.get(model) : undefined;
    if (charges.length && job?.cost !== null && job?.cost !== undefined && servedModel && servedModel.tier !== "own") {
      const total = charges.reduce((s, l) => s - l.credits, 0);
      let left = job.cost;
      charges.forEach((l, i) => {
        const micros = i === charges.length - 1 ? left : Math.floor((job.cost! * -l.credits) / total);
        left -= micros;
        l.wholesaleUsd = micros / 1e6;
      });
    }
    lines.sort((a, b) => KIND_ORDER.get(a.kind as LedgerLineKind)! - KIND_ORDER.get(b.kind as LedgerLineKind)! || BUCKET_ORDER.get(a.bucket as Bucket)! - BUCKET_ORDER.get(b.bucket as Bucket)!);
    out.push(...lines);
  }
  return out;
}

export class LedgerCursorError extends Error {}

/** `next` of a GET /v1/ledger page: the oldest transaction of the page. */
const cursorOf = (t: LedgerTxnRow) => `${int(t.created_at)}:${t.id}`;

function parseCursor(raw: string): { at: number; id: string } {
  const i = raw.indexOf(":");
  const at = Number(raw.slice(0, i));
  if (i <= 0 || !/^\d{1,16}$/.test(raw.slice(0, i)) || !Number.isSafeInteger(at) || raw.length > 300) throw new LedgerCursorError("before must be the `next` of a previous page");
  return { at, id: raw.slice(i + 1) };
}

/**
 * One user's lines, newest first, `limit` transactions per page (a hold has no line, so a page may hold
 * fewer lines); `next` continues after the page, null at the end.
 */
export async function userLedgerLines(
  db: SqlDb,
  reg: Registry,
  userId: string,
  opts: { limit?: number; before?: string | null } = {},
): Promise<{ lines: LedgerLine[]; next: string | null }> {
  const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 100)));
  const c = opts.before ? parseCursor(opts.before) : null;
  // One snapshot for the page and the rows its lines read (a job settling meanwhile cannot split a line).
  return db.tx(
    async (q) => {
      const txns = await q.all<LedgerTxnRow>(
        `SELECT ${TXN_COLUMNS} FROM ledger_txns WHERE user_id = ?${c ? " AND (created_at < ? OR (created_at = ? AND id < ?))" : ""}
         ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
        c ? [userId, c.at, c.at, c.id] : [userId],
      );
      const lines = await ledgerLinesOf(q, txns, reg);
      return { lines, next: txns.length === limit ? cursorOf(txns[txns.length - 1]) : null };
    },
    { isolation: "repeatable read", readOnly: true },
  );
}
