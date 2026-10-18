/**
 * К2 v0: the cabinet's credit journal (Obsidian «24 Кабинет, оплата и ключи» §2.5, К2 criterion 1; contract §4 of
 * gateway/src/site/contract.ts, proposed by stream 6). The gateway derives the lines from its double-entry ledger
 * and pushes them; the site only keeps them and shows them. It never computes a balance of its own: every total in
 * the cabinet is a sum of these rows, so the cabinet equals the gateway's journal up to the last line received.
 *
 *   POST /api/license/ledger-lines   { v: 1, lines: LedgerLine[] } → 204   (Bearer GATEWAY_REVOCATIONS_TOKEN)
 *        idempotent by `id`: the first copy is kept. The same id with other content keeps the first and alarms the
 *        owner (the gateway's journal is append-only, so it should never happen). Lines of a user id the site does
 *        not know (the gateway's static-token testers) are dropped. A malformed line is dropped and alarms the owner
 *        — still 204, so one bad line never blocks everybody's history; a malformed envelope is 400 (resent).
 *   GET  /api/me/credits     the member's lines, newest first, by cursor; totals over all of them
 *   GET  /api/me/credits.csv every line, oldest first, CREDIT_CSV_COLUMNS (stable: new columns go at the end)
 *
 * The four ways credits come in (24 §2.5: «путей ровно четыре»), the `accrual` of a positive line:
 *   payment — a paid checkout: a subscription period's norm (renew), a bought pack, a Founders bonus (founders:<seat>)
 *   owner   — the owner's grant: a code of a «credits» batch from the admin (grant:<code>), a grant by hand on the
 *             gateway (admin:<who>); any other bonus grant is the owner's too
 *   refund  — credits the server returned (a defective result, a provider failure): kind refund
 *   invite  — an invitation (invite:<…>, 24 §2.13; none are issued yet)
 * Charge, expire and revoke lines are spending, burning and cancelling — no accrual.
 *
 * A grant line names its source when the gateway sends `source` (the ledger grant's source, e.g. "site:founders:12";
 * not in contract v1 yet — requested from stream 6). Without it a bonus grant line is matched to the oldest of the
 * site's own credit_grants rows of that user with the same credits not matched yet (the gateway takes them in id
 * order); no match means a grant made on the gateway, i.e. the owner's.
 */
import type {
  CreditAccrual,
  CreditBucket,
  CreditJournalResponse,
  CreditLineKind,
  CreditLineView,
  CreditTotals,
} from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater } from "../lib/notify.ts";

export const CREDIT_LINES_VERSION = 1;
/** The most lines in one push (the gateway's LEDGER_LINES_MAX). */
export const CREDIT_LINES_MAX = 1000;
/** 1 000 lines of ≤ 200-character ids and texts stay well under this. */
export const CREDIT_LINES_MAX_BYTES = 1024 * 1024;

export const CREDIT_LINE_KINDS: readonly CreditLineKind[] = ["grant", "renew", "charge", "refund", "expire", "revoke"];
export const CREDIT_BUCKETS: readonly CreditBucket[] = ["bonus", "subscription", "pack"];
export const CREDIT_ACCRUALS: readonly CreditAccrual[] = ["payment", "owner", "refund", "invite"];
/** The sign each kind carries (contract §4): credits in are positive, credits out negative. */
const SIGN: Record<CreditLineKind, 1 | -1> = { grant: 1, renew: 1, refund: 1, charge: -1, expire: -1, revoke: -1 };

/**
 * The CSV columns, in order. Stable: tools that read the file rely on them — a new column goes at the end, none is
 * renamed or dropped (test/k2-credits.test.ts pins the header).
 */
export const CREDIT_CSV_COLUMNS = ["id", "date_utc", "kind", "accrual", "bucket", "credits", "model", "job_id", "wholesale_usd", "our_usd", "refund_of"] as const;

const LINE_ID = /^[\x21-\x7e]{1,200}$/;
/** The gateway's user ref (contract §4 USER_REF): the site's account ids, or a static-token user such as 'dev'. */
const USER_REF = /^[A-Za-z0-9_.:@-]{1,64}$/;
/** A user ref that can be a site account (users.id). */
const SITE_USER_ID = /^[1-9]\d{0,15}$/;
const TEXT = /^[\x20-\x7e]{1,200}$/;
const MAX_USD = 1_000_000;
const PAGE = 50;
const PAGE_MAX = 200;

interface ParsedLine {
  id: string;
  /** null: a valid ref that is no site account (a static-token user of the gateway) — dropped quietly. */
  userId: number | null;
  at: number;
  kind: CreditLineKind;
  credits: number;
  bucket: CreditBucket;
  jobId: string | null;
  model: string | null;
  wholesaleMicros: number | null;
  ourCents: number | null;
  source: string | null;
}

interface LineRow {
  id: string;
  user_id: number;
  at: number;
  kind: CreditLineKind;
  credits: number;
  bucket: CreditBucket;
  job_id: string | null;
  model: string | null;
  wholesale_micros: number | null;
  our_cents: number | null;
  accrual: CreditAccrual | null;
  refund_of?: string | null;
}

const optText = (v: unknown, max = 200): string | null | undefined => {
  if (v === undefined || v === null) return null;
  return typeof v === "string" && v.length <= max && TEXT.test(v) ? v : undefined;
};
const optUsd = (v: unknown, unit: number): number | null | undefined => {
  if (v === undefined || v === null) return null;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_USD ? Math.round(v * unit) : undefined;
};

/** One line of the contract, or null when anything in it is malformed. Unknown keys are ignored (forward compatible). */
function parseLine(raw: unknown): ParsedLine | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const { id, userId, at, kind, credits, bucket } = o;
  if (typeof id !== "string" || !LINE_ID.test(id)) return null;
  if (typeof userId !== "string" || !USER_REF.test(userId)) return null;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0) return null;
  if (typeof kind !== "string" || !CREDIT_LINE_KINDS.includes(kind as CreditLineKind)) return null;
  if (typeof bucket !== "string" || !CREDIT_BUCKETS.includes(bucket as CreditBucket)) return null;
  if (typeof credits !== "number" || !Number.isSafeInteger(credits) || credits === 0 || Math.sign(credits) !== SIGN[kind as CreditLineKind]) return null;
  const jobId = optText(o.jobId);
  const model = optText(o.model, 100);
  const source = optText(o.source);
  const wholesaleMicros = optUsd(o.wholesaleUsd, 1e6);
  const ourCents = optUsd(o.ourUsd, 100);
  if (jobId === undefined || model === undefined || source === undefined || wholesaleMicros === undefined || ourCents === undefined) return null;
  return { id, userId: SITE_USER_ID.test(userId) ? Number(userId) : null, at, kind: kind as CreditLineKind, credits, bucket: bucket as CreditBucket, jobId, model, wholesaleMicros, ourCents, source };
}

/** Sources of what the owner gives (not a purchase): a gifted key, an owner's grant or batch, an admin action. */
const OWNER_SOURCE = /^(key|admin|grant):/;

/** Which of the four ways a line brought credits in (null: not an accrual). `source` without the gateway's "site:". */
export function accrualOf(kind: CreditLineKind, bucket: CreditBucket, source: string | null): CreditAccrual | null {
  if (kind === "refund") return "refund";
  if (kind !== "renew" && kind !== "grant") return null;
  const s = (source ?? "").replace(/^site:/, "");
  // a subscription norm or a pack is bought, unless the line says the owner gave it: a gifted key, his own grant, an
  // admin action (contract v1 §4: the gateway sends `source` on grant and renew lines; a line without it — an older
  // gateway, a renewal called without a source — reads «Оплата»; deploy/README §18)
  if (kind === "renew" || bucket !== "bonus") return OWNER_SOURCE.test(s) ? "owner" : "payment";
  if (s.startsWith("founders:") || s.startsWith("payment:")) return "payment";
  if (s.startsWith("invite:")) return "invite";
  return "owner";
}

/** The site's credit_grants row a bonus grant line stands for (by its source, else by user and credits), not yet matched. */
function matchSiteGrant(deps: Pick<BaseDeps, "db">, l: ParsedLine): { id: number; source: string } | null {
  const free = "NOT EXISTS (SELECT 1 FROM credit_lines l WHERE l.site_grant_id = g.id)";
  if (l.source) {
    if (!l.source.startsWith("site:")) return null;
    return (
      (deps.db.prepare(`SELECT g.id, g.source FROM credit_grants g WHERE g.user_id = ? AND g.source = ? AND ${free} ORDER BY g.id LIMIT 1`).get(l.userId, l.source.slice(5)) as
        | { id: number; source: string }
        | undefined) ?? null
    );
  }
  return (
    (deps.db.prepare(`SELECT g.id, g.source FROM credit_grants g WHERE g.user_id = ? AND g.credits = ? AND ${free} ORDER BY g.id LIMIT 1`).get(l.userId, l.credits) as
      | { id: number; source: string }
      | undefined) ?? null
  );
}

const sameContent = (r: LineRow, l: ParsedLine) =>
  r.user_id === l.userId &&
  r.at === l.at &&
  r.kind === l.kind &&
  r.credits === l.credits &&
  r.bucket === l.bucket &&
  r.job_id === l.jobId &&
  r.model === l.model &&
  r.wholesale_micros === l.wholesaleMicros &&
  r.our_cents === l.ourCents;

export interface LedgerIntake {
  stored: number;
  duplicates: number;
  conflicts: number;
  unknownUsers: number;
  malformed: number;
}

/** Take one push of the gateway's lines (see the header). A malformed envelope is 400; everything else answers 204. */
export function intakeLedgerLines(deps: Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log" | "telegram">, body: unknown): LedgerIntake {
  const b = body as { v?: unknown; lines?: unknown } | null;
  if (!b || typeof b !== "object" || b.v !== CREDIT_LINES_VERSION || !Array.isArray(b.lines) || b.lines.length > CREDIT_LINES_MAX) throw new HttpError(400, "bad_request");
  const out: LedgerIntake = { stored: 0, duplicates: 0, conflicts: 0, unknownUsers: 0, malformed: 0 };
  const badIds: string[] = [];
  const conflictIds: string[] = [];
  const now = deps.now();
  const known = new Map<number, boolean>();
  const userKnown = (id: number) => {
    let k = known.get(id);
    if (k === undefined) known.set(id, (k = Boolean(deps.db.prepare("SELECT 1 FROM users WHERE id = ?").get(id))));
    return k;
  };
  const existing = deps.db.prepare("SELECT * FROM credit_lines WHERE id = ?");
  const insert = deps.db.prepare(
    `INSERT INTO credit_lines (id, user_id, at, kind, credits, bucket, job_id, model, wholesale_micros, our_cents, source, accrual, site_grant_id, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  deps.db.transaction(() => {
    for (const raw of b.lines as unknown[]) {
      const l = parseLine(raw);
      if (!l) {
        out.malformed++;
        const id = (raw as { id?: unknown } | null)?.id;
        badIds.push(typeof id === "string" ? id.slice(0, 80) : "?");
        continue;
      }
      // no site account (a static-token user such as 'dev', or an id the site does not have): contract §4 drops the
      // line quietly — 204, no alarm
      if (l.userId == null || !userKnown(l.userId)) {
        out.unknownUsers++;
        continue;
      }
      const had = existing.get(l.id) as LineRow | undefined;
      if (had) {
        if (sameContent(had, l)) out.duplicates++;
        else {
          out.conflicts++;
          conflictIds.push(l.id.slice(0, 80));
        }
        continue;
      }
      const grant = l.kind === "grant" && l.bucket === "bonus" ? matchSiteGrant(deps, l) : null;
      const accrual = accrualOf(l.kind, l.bucket, l.source ?? (grant ? `site:${grant.source}` : null));
      insert.run(l.id, l.userId, l.at, l.kind, l.credits, l.bucket, l.jobId, l.model, l.wholesaleMicros, l.ourCents, l.source, accrual, grant?.id ?? null, now);
      out.stored++;
    }
  }).immediate();
  if (out.malformed || out.conflicts) {
    deps.log.warn("ledger lines refused", { malformed: out.malformed, conflicts: out.conflicts });
    const parts = [
      out.malformed ? `${out.malformed} строк(и) с неверным форматом не приняты: ${badIds.slice(0, 10).join(", ")}` : "",
      out.conflicts ? `${out.conflicts} строк(и) пришли повторно с другим содержимым — оставлены первые: ${conflictIds.slice(0, 10).join(", ")}` : "",
    ].filter(Boolean);
    notifyLater(deps, { kind: "alarm", alarm: true, anchor: null, text: `Журнал кредитов: шлюз прислал ошибочные строки\n${parts.join("\n")}\nЖурнал в кабинете может расходиться со шлюзом — сверьте GET /admin/audit на шлюзе.` });
  }
  return out;
}

// ── the member's view ───────────────────────────────────────────────────────────

const view = (r: LineRow): CreditLineView => ({
  id: r.id,
  at: r.at,
  kind: r.kind,
  credits: r.credits,
  bucket: r.bucket,
  accrual: r.accrual,
  jobId: r.job_id,
  model: r.model,
  wholesaleUsd: r.wholesale_micros == null ? null : r.wholesale_micros / 1e6,
  ourUsd: r.our_cents == null ? null : r.our_cents / 100,
  refundOf: r.refund_of ?? null,
});

const REFUND_OF = `CASE WHEN l.kind = 'refund' AND l.job_id IS NOT NULL THEN
  (SELECT c.id FROM credit_lines c WHERE c.user_id = l.user_id AND c.job_id = l.job_id AND c.kind = 'charge' AND c.bucket = l.bucket ORDER BY c.at, c.id LIMIT 1)
  END AS refund_of`;

function encodeCursor(r: LineRow): string {
  return Buffer.from(JSON.stringify([r.at, r.id])).toString("base64url");
}

function decodeCursor(raw: string): { at: number; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(v) && v.length === 2 && Number.isSafeInteger(v[0]) && typeof v[1] === "string" && v[1].length <= 200) return { at: v[0] as number, id: v[1] };
  } catch {
    /* below */
  }
  throw new HttpError(400, "bad_request");
}

/** Totals over all of a member's lines (the cabinet's sums; they equal what the gateway pushed). */
export function creditTotals(deps: Pick<BaseDeps, "db">, userId: number): CreditTotals {
  const rows = deps.db
    .prepare(
      `SELECT kind, bucket, accrual, COUNT(*) AS n, SUM(credits) AS credits, SUM(COALESCE(wholesale_micros, 0)) AS wholesale, SUM(COALESCE(our_cents, 0)) AS ours
       FROM credit_lines WHERE user_id = ? GROUP BY kind, bucket, accrual`,
    )
    .all(userId) as Array<{ kind: CreditLineKind; bucket: CreditBucket; accrual: CreditAccrual | null; n: number; credits: number; wholesale: number; ours: number }>;
  const t: CreditTotals = {
    lines: 0,
    credits: 0,
    byBucket: { bonus: 0, subscription: 0, pack: 0 },
    byKind: { grant: 0, renew: 0, charge: 0, refund: 0, expire: 0, revoke: 0 },
    byAccrual: { payment: 0, owner: 0, refund: 0, invite: 0 },
    usd: { wholesale: 0, charged: 0, refunded: 0 },
  };
  let wholesaleMicros = 0;
  let chargedCents = 0;
  let refundedCents = 0;
  for (const r of rows) {
    t.lines += r.n;
    t.credits += r.credits;
    t.byBucket[r.bucket] += r.credits;
    t.byKind[r.kind] += r.credits;
    if (r.accrual) t.byAccrual[r.accrual] += r.credits;
    if (r.kind === "charge") {
      wholesaleMicros += r.wholesale;
      chargedCents += r.ours;
    }
    if (r.kind === "refund") refundedCents += r.ours;
  }
  t.usd = { wholesale: wholesaleMicros / 1e6, charged: chargedCents / 100, refunded: refundedCents / 100 };
  return t;
}

/** GET /api/me/credits: one page of lines (newest first) with the filters, and the totals. */
export function creditJournal(deps: Pick<BaseDeps, "db">, userId: number, q: Record<string, string | undefined>): CreditJournalResponse {
  const where = ["l.user_id = ?"];
  const args: Array<string | number> = [userId];
  if (q.kind) {
    if (!CREDIT_LINE_KINDS.includes(q.kind as CreditLineKind)) throw new HttpError(400, "bad_request");
    where.push("l.kind = ?");
    args.push(q.kind);
  }
  if (q.bucket) {
    if (!CREDIT_BUCKETS.includes(q.bucket as CreditBucket)) throw new HttpError(400, "bad_request");
    where.push("l.bucket = ?");
    args.push(q.bucket);
  }
  if (q.model) {
    if (q.model.length > 100) throw new HttpError(400, "bad_request");
    where.push("l.model = ?");
    args.push(q.model);
  }
  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    where.push("(l.at < ? OR (l.at = ? AND l.id < ?))");
    args.push(c.at, c.at, c.id);
  }
  const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(Number(q.limit)) || PAGE));
  const rows = deps.db
    .prepare(`SELECT l.*, ${REFUND_OF} FROM credit_lines l WHERE ${where.join(" AND ")} ORDER BY l.at DESC, l.id DESC LIMIT ?`)
    .all(...args, limit + 1) as LineRow[];
  const page = rows.slice(0, limit);
  return { lines: page.map(view), next: rows.length > limit ? encodeCursor(page[page.length - 1]) : null, totals: creditTotals(deps, userId) };
}

/** A CSV cell (RFC 4180); text that a spreadsheet would run as a formula gets a leading apostrophe. */
function cell(v: string | number | null): string {
  if (v == null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** GET /api/me/credits.csv: every line of the member, oldest first; UTF-8 with a BOM (spreadsheets), CRLF rows. */
export function creditCsv(deps: Pick<BaseDeps, "db">, userId: number): string {
  const rows = deps.db.prepare(`SELECT l.*, ${REFUND_OF} FROM credit_lines l WHERE l.user_id = ? ORDER BY l.at, l.id`).all(userId) as LineRow[];
  const out = [CREDIT_CSV_COLUMNS.join(",")];
  for (const r of rows) {
    const line: Record<(typeof CREDIT_CSV_COLUMNS)[number], string | number | null> = {
      id: r.id,
      date_utc: new Date(r.at).toISOString(),
      kind: r.kind,
      accrual: r.accrual,
      bucket: r.bucket,
      credits: r.credits,
      model: r.model,
      job_id: r.job_id,
      wholesale_usd: r.wholesale_micros == null ? null : (r.wholesale_micros / 1e6).toFixed(6),
      our_usd: r.our_cents == null ? null : (r.our_cents / 100).toFixed(2),
      refund_of: r.refund_of ?? null,
    };
    out.push(CREDIT_CSV_COLUMNS.map((k) => cell(line[k])).join(","));
  }
  return `﻿${out.join("\r\n")}\r\n`;
}
