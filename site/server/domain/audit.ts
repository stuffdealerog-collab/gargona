/**
 * Append-only audit trail of security- and money-relevant actions, as a hash chain (Obsidian «24 Кабинет,
 * оплата и ключи» §4.9):
 *   hash = SHA-256(prev_hash ‖ "\n" ‖ JSON [id, at, actor, action, target, ip_tag, segment, meta_json])
 * The first row of the chain follows AUDIT_GENESIS. Triggers refuse UPDATE and DELETE of the open
 * segments (migration 6) — that guards against code mistakes, not against someone who owns the Node
 * process: tampering shows only against anchors kept off the server (the owner's Telegram and mailbox,
 * server/lib/notify.ts), which is why an anchor goes out after every admin action, and why the chain is
 * verified on the owner's computer (scripts/audit-verify.ts), not here.
 *
 * Never write into the journal: plain codes, tokens, recovery codes, card data, e-mail or @username,
 * raw IP addresses. Only ids, masks and the IP tag (HMAC of the /24 or /64 network with its own key).
 */
import net from "node:net";
import type { BaseDeps } from "../deps.ts";
import { hmacHex, sha256Hex } from "../lib/crypto.ts";
import { normalizeIp } from "../lib/net.ts";
import { deriveSecret } from "../lib/secrets.ts";

export const AUDIT_GENESIS = sha256Hex("gargona-site:audit-genesis:v1");

export interface AuditRow {
  id: number;
  actor_user_id: number | null;
  action: string;
  target: string | null;
  at: number;
  meta_json: string | null;
  actor: string | null;
  ip_tag: string | null;
  segment: string | null;
  prev_hash: string | null;
  hash: string | null;
}

export interface AuditHead {
  id: number;
  hash: string;
}

/** Monthly segment of a journal row (UTC): «2026-11». */
export function auditSegment(at: number): string {
  return new Date(at).toISOString().slice(0, 7);
}

export function auditRowHash(
  prev: string,
  r: Pick<AuditRow, "id" | "at" | "actor" | "action" | "target" | "ip_tag" | "segment" | "meta_json">,
): string {
  return sha256Hex(`${prev}\n${JSON.stringify([r.id, r.at, r.actor, r.action, r.target, r.ip_tag, r.segment, r.meta_json])}`);
}

/** IP tag: HMAC of the network (/24 for IPv4, /64 for IPv6) with a purpose-bound key; never the address. */
export function ipTag(appSecret: Buffer, ip: string | null | undefined): string | null {
  if (!ip) return null;
  const network = ipNetwork(ip);
  return network ? hmacHex(deriveSecret(appSecret, "audit-ip"), network).slice(0, 16) : null;
}

/** The network an address belongs to for tags and failure limits: IPv4 /24, IPv6 /64. */
export function ipNetwork(ip: string): string | null {
  const a = normalizeIp(ip);
  const family = net.isIP(a);
  if (family === 4) return `${a.split(".").slice(0, 3).join(".")}.0/24`;
  if (family === 6) return `${expandIpv6(a).slice(0, 4).join(":")}::/64`;
  return null;
}

/** Eight 4-digit groups of an IPv6 address (handles «::» and an embedded IPv4 tail). */
export function expandIpv6(ip: string): string[] {
  let s = ip.toLowerCase();
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s = s.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = tail !== undefined ? Array(8 - h.length - t.length).fill("0") : [];
  return [...h, ...fill, ...t].map((g) => g.padStart(4, "0"));
}

type AuditDeps = Pick<BaseDeps, "db" | "now"> & Partial<Pick<BaseDeps, "appSecret">>;

/** Who did it: a user id, or one of 'system' | 'cli' | 'migration' | 'gateway' | 'webhook:<provider>'. */
export type AuditActor = number | string | null | undefined;

function actorColumns(actor: AuditActor): { actorUserId: number | null; actor: string } {
  if (typeof actor === "number") return { actorUserId: actor, actor: `user:${actor}` };
  if (typeof actor === "string" && /^(system|cli|migration|gateway|webhook:[a-z0-9_-]{1,32})$/.test(actor)) return { actorUserId: null, actor };
  return { actorUserId: null, actor: "system" };
}

export function auditHead(deps: Pick<BaseDeps, "db">): AuditHead | null {
  const row = deps.db.prepare("SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1").get() as { id: number; hash: string | null } | undefined;
  return row?.hash ? { id: row.id, hash: row.hash } : null;
}

/** Append one row to the chain and return the new head. Never put secrets or personal data in `meta`. */
export function audit(
  deps: AuditDeps,
  action: string,
  opts: { actor?: AuditActor; target?: string | number | null; meta?: Record<string, unknown>; ip?: string | null } = {},
): AuditHead {
  const { actorUserId, actor } = actorColumns(opts.actor);
  return deps.db.transaction(() => {
    const last = deps.db.prepare("SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1").get() as { id: number; hash: string | null } | undefined;
    const seq = (deps.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit_log'").get() as { seq: number } | undefined)?.seq ?? 0;
    const at = deps.now();
    const row = {
      id: Math.max(seq, last?.id ?? 0) + 1,
      at,
      actor,
      action,
      target: opts.target == null ? null : String(opts.target),
      ip_tag: deps.appSecret ? ipTag(deps.appSecret, opts.ip) : null,
      segment: auditSegment(at),
      meta_json: opts.meta ? JSON.stringify(opts.meta) : null,
    };
    const prev = last?.hash ?? AUDIT_GENESIS;
    const hash = auditRowHash(prev, row);
    deps.db
      .prepare(
        `INSERT INTO audit_log (id, actor_user_id, action, target, at, meta_json, actor, ip_tag, segment, prev_hash, hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, actorUserId, action, row.target, at, row.meta_json, actor, row.ip_tag, row.segment, prev, hash);
    return { id: row.id, hash };
  })();
}

export interface ChainCheck {
  ok: boolean;
  checked: number;
  head: AuditHead | null;
  /** First row that does not fit the chain, and why. */
  brokenAt?: number;
  reason?: string;
}

/**
 * Check a run of journal rows (ordered by id). `prev` is the hash before the first row (genesis for a
 * full export). Used by scripts/audit-verify.ts on the owner's computer and by the admin's diagnostic
 * button (which a compromised server would answer «ok» anyway, 24 §4.9).
 */
export function verifyAuditChain(rows: readonly AuditRow[], prev: string = AUDIT_GENESIS): ChainCheck {
  let expectedPrev = prev;
  let lastId = 0;
  for (const r of rows) {
    if (r.id <= lastId) return { ok: false, checked: 0, head: null, brokenAt: r.id, reason: "rows out of order" };
    if (r.prev_hash !== expectedPrev) return { ok: false, checked: 0, head: null, brokenAt: r.id, reason: "prev_hash does not match the row before" };
    const h = auditRowHash(expectedPrev, r);
    if (r.hash !== h) return { ok: false, checked: 0, head: null, brokenAt: r.id, reason: "row content changed (hash mismatch)" };
    expectedPrev = h;
    lastId = r.id;
  }
  const last = rows[rows.length - 1];
  return { ok: true, checked: rows.length, head: last ? { id: last.id, hash: last.hash as string } : null };
}

// ── monthly segments (24 §4.9 «Хранение — закрытыми месячными сегментами») ─────────────────

/** Five years of journal (24 §4.9; check the Uzbek accounting rules before shortening). */
export const AUDIT_RETENTION_MONTHS = 60;

export interface AuditSegmentInfo {
  segment: string;
  rows: number;
  firstId: number;
  lastId: number;
  lastHash: string;
  /** When the month was closed with its own anchor (null: the open month, or not closed yet). */
  closedAt: number | null;
}

export function auditSegments(deps: Pick<BaseDeps, "db">): AuditSegmentInfo[] {
  const rows = deps.db
    .prepare(
      `SELECT g.segment, g.rows, g.first_id, g.last_id, l.hash AS last_hash,
         (SELECT MIN(created_at) FROM audit_anchors a WHERE a.segment = g.segment AND a.reason = 'segment_close') AS closed_at
       FROM (SELECT segment, COUNT(*) AS rows, MIN(id) AS first_id, MAX(id) AS last_id FROM audit_log GROUP BY segment) g
       JOIN audit_log l ON l.id = g.last_id ORDER BY g.segment`,
    )
    .all() as Array<{ segment: string; rows: number; first_id: number; last_id: number; last_hash: string | null; closed_at: number | null }>;
  return rows.map((r) => ({ segment: r.segment, rows: r.rows, firstId: r.first_id, lastId: r.last_id, lastHash: r.last_hash ?? "", closedAt: r.closed_at }));
}

/** One month of the journal by the (segment, id) index: its size, first and last row and the last hash. */
function segmentInfo(deps: Pick<BaseDeps, "db">, segment: string): AuditSegmentInfo | null {
  const g = deps.db.prepare("SELECT COUNT(*) AS rows, MIN(id) AS first_id, MAX(id) AS last_id FROM audit_log WHERE segment = ?").get(segment) as {
    rows: number;
    first_id: number | null;
    last_id: number | null;
  };
  if (!g.rows || g.last_id == null || g.first_id == null) return null;
  const last = deps.db.prepare("SELECT hash FROM audit_log WHERE id = ?").get(g.last_id) as { hash: string | null };
  return { segment, rows: g.rows, firstId: g.first_id, lastId: g.last_id, lastHash: last.hash ?? "", closedAt: null };
}

/**
 * Close every past month that has no close anchor yet: one journal row «audit.segment_closed» (it opens the new
 * month and carries the old month's last id and hash) and one anchor row for the closed month. The caller sends
 * the owner the returned lines (both channels): that letter is what a later segment export is checked against.
 *
 * Runs every 5 minutes, so it never groups the whole journal: months close in order, so only the months after the
 * newest closed one can be open, and each is found by the (segment, id) index (migration 11). Once last month has
 * its anchor this is two index lookups.
 */
export function closeAuditSegments(deps: AuditDeps): AuditSegmentInfo[] {
  const current = auditSegment(deps.now());
  const closed: AuditSegmentInfo[] = [];
  let seg = (deps.db.prepare("SELECT MAX(segment) AS s FROM audit_anchors WHERE reason = 'segment_close'").get() as { s: string | null }).s ?? "";
  for (;;) {
    const next = (deps.db.prepare("SELECT MIN(segment) AS s FROM audit_log WHERE segment > ?").get(seg) as { s: string | null }).s;
    if (!next || next >= current) break;
    seg = next;
    if (deps.db.prepare("SELECT 1 FROM audit_anchors WHERE segment = ? AND reason = 'segment_close'").get(next)) continue;
    const s = segmentInfo(deps, next);
    if (!s) continue;
    deps.db.transaction(() => {
      audit(deps, "audit.segment_closed", { actor: "system", target: s.segment, meta: { rows: s.rows, firstId: s.firstId, lastId: s.lastId, lastHash: s.lastHash } });
      deps.db
        .prepare("INSERT INTO audit_anchors (segment, last_id, last_hash, reason, created_at) VALUES (?, ?, ?, 'segment_close', ?)")
        .run(s.segment, s.lastId, s.lastHash, deps.now());
    })();
    closed.push({ ...s, closedAt: deps.now() });
  }
  return closed;
}

/**
 * Drop whole closed months older than the retention period (never a single row): the open-segment trigger guards
 * everything from `min_open` on, so the boundary moves first, then the old months go. Returns the rows removed.
 */
export function purgeOldAuditSegments(deps: AuditDeps, months = AUDIT_RETENTION_MONTHS): { before: string; rows: number } {
  const d = new Date(deps.now());
  const keepFrom = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1)).toISOString().slice(0, 7);
  const old = deps.db
    .prepare(
      `SELECT COUNT(*) AS n FROM audit_log l WHERE segment < ?
         AND EXISTS (SELECT 1 FROM audit_anchors a WHERE a.segment = l.segment AND a.reason = 'segment_close')`,
    )
    .get(keepFrom) as { n: number };
  const open = deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log l WHERE segment < ? AND NOT EXISTS (SELECT 1 FROM audit_anchors a WHERE a.segment = l.segment AND a.reason = 'segment_close')").get(keepFrom) as { n: number };
  if (!old.n || open.n) return { before: keepFrom, rows: 0 };
  return deps.db.transaction(() => {
    const cur = (deps.db.prepare("SELECT min_open FROM audit_retention WHERE id = 1").get() as { min_open: string }).min_open;
    if (keepFrom > cur) deps.db.prepare("UPDATE audit_retention SET min_open = ? WHERE id = 1").run(keepFrom);
    const res = deps.db.prepare("DELETE FROM audit_log WHERE segment < ?").run(keepFrom);
    audit(deps, "audit.segments_purged", { actor: "system", meta: { before: keepFrom, rows: res.changes, retentionMonths: months } });
    return { before: keepFrom, rows: res.changes };
  })();
}
