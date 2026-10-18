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

/** Who did it: a user id, or one of 'system' | 'cli' | 'migration' | 'webhook:<provider>'. */
export type AuditActor = number | string | null | undefined;

function actorColumns(actor: AuditActor): { actorUserId: number | null; actor: string } {
  if (typeof actor === "number") return { actorUserId: actor, actor: `user:${actor}` };
  if (typeof actor === "string" && /^(system|cli|migration|webhook:[a-z0-9_-]{1,32})$/.test(actor)) return { actorUserId: null, actor };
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
