/**
 * Minimal admin API. Admins = users whose Telegram id is in ADMIN_TELEGRAM_IDS (or users.is_admin),
 * and every /api/admin/* request must come from the admin network (security.ts, adminNetworkGate).
 * Issuing access (К0-0): direct keys ≤ 50 × ≤ 90 days within the site-wide caps; CLI batches wait for
 * approval here. Passkey per operation and the hash-chained journal come with К0b.
 */
import type { Hono } from "hono";
import { z } from "zod";
import { isPaidPlanId, type PlanId } from "../../src/config/plans.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type {
  AdminBatchRow,
  AdminCreateKeysResponse,
  AdminIssueLimits,
  AdminKeyRow,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWaitlistSummary,
  AdminWebhookRow,
  AppFlags,
  PaymentView,
} from "../../src/shared/api-types.ts";
import { DAY_MS, type Deps } from "../deps.ts";
import { readAppFlags, setAppFlags, VERSION_RE } from "../domain/app-flags.ts";
import { entitlementView } from "../domain/entitlements.ts";
import {
  approveBatch,
  getBatchSummary,
  ISSUE_CAP_30_DAYS,
  ISSUE_CAP_DAY,
  issuedSince,
  issueKeys,
  listBatches,
  MAX_KEY_DAYS,
  MAX_KEYS_PER_ISSUE,
  revokeBatch,
  revokeKey,
  type BatchSummary,
} from "../domain/keys.ts";
import { surveyCsv, waitlistCsv, waitlistSummary } from "../domain/waitlist.ts";
import { HttpError } from "../lib/errors.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, queryParams, rateLimit, requireAdmin, type AppEnv } from "../http.ts";

function batchView(b: BatchSummary): AdminBatchRow {
  return {
    id: b.id,
    series: b.series,
    purpose: b.purpose,
    plan: b.plan as PlanId,
    days: b.access_days,
    count: b.code_count,
    redeemed: b.redeemed,
    status: b.status,
    createdBy: b.created_by,
    createdAt: new Date(b.created_at).toISOString(),
    redeemBy: new Date(b.redeem_by).toISOString(),
    approvedAt: b.approved_at ? new Date(b.approved_at).toISOString() : null,
    note: b.note,
  };
}

const page = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().max(100).optional(),
});

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);

export function adminRoutes(app: Hono<AppEnv>, deps: Deps): void {
  app.get("/api/admin/stats", (c) => {
    requireAdmin(deps, c);
    const now = deps.now();
    const one = (sql: string, ...args: unknown[]) => (deps.db.prepare(sql).get(...args) as { n: number }).n;
    const revenue = deps.db
      .prepare("SELECT currency, SUM(amount_minor) AS amount FROM payments WHERE status = 'paid' AND currency IS NOT NULL GROUP BY currency")
      .all() as Array<{ currency: string; amount: number }>;
    return c.json({
      users: one("SELECT COUNT(*) AS n FROM users"),
      activeEntitlements: one("SELECT COUNT(*) AS n FROM entitlements WHERE valid_until > ?", now),
      paymentsPaid: one("SELECT COUNT(*) AS n FROM payments WHERE status = 'paid'"),
      revenue: revenue.map((r) => ({ currency: r.currency, amountMinor: r.amount })),
      devices: one("SELECT COUNT(*) AS n FROM devices WHERE revoked_at IS NULL"),
      keysUnused: one(
        `SELECT COUNT(*) AS n FROM license_keys k LEFT JOIN grant_batches b ON b.id = k.batch_id
         WHERE k.redeemed_at IS NULL AND k.revoked_at IS NULL AND (k.batch_id IS NULL OR (b.status = 'active' AND b.redeem_by >= ?))`,
        now,
      ),
      waitlist: one("SELECT COUNT(*) AS n FROM waitlist"),
      batchesPending: one("SELECT COUNT(*) AS n FROM grant_batches WHERE status = 'pending_approval' AND redeem_by > ?", now),
    } satisfies AdminStats);
  });

  app.get("/api/admin/users", (c) => {
    requireAdmin(deps, c);
    const { limit, offset, q } = queryParams(c, page);
    const like = q ? `%${q.replace(/^@/, "").toLowerCase()}%` : null;
    const rows = deps.db
      .prepare(
        `SELECT u.id, u.display_name, u.created_at,
           (SELECT COALESCE('@' || username, provider_uid) FROM identities WHERE user_id = u.id AND provider = 'telegram' LIMIT 1) AS telegram,
           (SELECT provider_uid FROM identities WHERE user_id = u.id AND provider = 'email' LIMIT 1) AS email,
           (SELECT COUNT(*) FROM devices WHERE user_id = u.id AND revoked_at IS NULL) AS devices
         FROM users u
         WHERE (? IS NULL OR lower(u.display_name) LIKE ? OR EXISTS (
           SELECT 1 FROM identities i WHERE i.user_id = u.id AND (lower(i.provider_uid) LIKE ? OR lower(COALESCE(i.username, '')) LIKE ?)))
         ORDER BY u.id DESC LIMIT ? OFFSET ?`,
      )
      .all(like, like, like, like, limit, offset) as Array<{ id: number; display_name: string; created_at: number; telegram: string | null; email: string | null; devices: number }>;
    return c.json(
      rows.map(
        (r): AdminUserRow => ({
          id: r.id,
          displayName: r.display_name,
          createdAt: new Date(r.created_at).toISOString(),
          telegram: r.telegram,
          email: r.email,
          entitlement: entitlementView(deps, r.id),
          devices: r.devices,
        }),
      ),
    );
  });

  app.get("/api/admin/payments", (c) => {
    requireAdmin(deps, c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db
      .prepare(
        `SELECT p.*, u.display_name AS user_name FROM payments p LEFT JOIN users u ON u.id = p.user_id
         ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<{
      id: number;
      user_id: number | null;
      user_name: string | null;
      provider: PaymentView["provider"];
      plan: string | null;
      amount_minor: number | null;
      currency: string | null;
      status: PaymentView["status"];
      paid_at: number | null;
      created_at: number;
    }>;
    return c.json(
      rows.map(
        (p): AdminPaymentRow => ({
          id: p.id,
          userId: p.user_id,
          userName: p.user_name,
          provider: p.provider,
          plan: (p.plan as AdminPaymentRow["plan"]) ?? null,
          amountMinor: p.amount_minor,
          currency: p.currency,
          status: p.status,
          paidAt: iso(p.paid_at),
          createdAt: new Date(p.created_at).toISOString(),
        }),
      ),
    );
  });

  app.get("/api/admin/keys", (c) => {
    requireAdmin(deps, c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db
      .prepare(
        `SELECT k.*, b.status AS batch_status FROM license_keys k LEFT JOIN grant_batches b ON b.id = k.batch_id
         ORDER BY k.id DESC LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<{
      id: number;
      code_last4: string;
      plan: AdminKeyRow["plan"];
      days: number;
      note: string | null;
      created_at: number;
      redeemed_at: number | null;
      redeemed_by: number | null;
      revoked_at: number | null;
      batch_id: number | null;
      batch_status: AdminKeyRow["batchStatus"];
    }>;
    return c.json(
      rows.map(
        (k): AdminKeyRow => ({
          id: k.id,
          masked: maskLicenceKey(k.code_last4),
          plan: k.plan,
          days: k.days,
          note: k.note,
          createdAt: new Date(k.created_at).toISOString(),
          redeemedAt: iso(k.redeemed_at),
          redeemedBy: k.redeemed_by,
          revokedAt: iso(k.revoked_at),
          batchId: k.batch_id,
          batchStatus: k.batch_status ?? null,
        }),
      ),
    );
  });

  app.get("/api/admin/keys/limits", (c) => {
    requireAdmin(deps, c);
    const now = deps.now();
    return c.json({
      maxCount: MAX_KEYS_PER_ISSUE,
      maxDays: MAX_KEY_DAYS,
      capDay: ISSUE_CAP_DAY,
      cap30Days: ISSUE_CAP_30_DAYS,
      issuedDay: issuedSince(deps, now - DAY_MS),
      issued30Days: issuedSince(deps, now - 30 * DAY_MS),
    } satisfies AdminIssueLimits);
  });

  // Old direct issue, capped by К0-0 (≤ 50 keys × ≤ 90 days, 50 a day, 200 in 30 days). К0a replaces
  // it with batches that carry a series, a purpose and an activation deadline.
  app.post("/api/admin/keys", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(
      c,
      z.object({
        count: z.number().int().min(1).max(MAX_KEYS_PER_ISSUE),
        days: z.number().int().min(1).max(MAX_KEY_DAYS),
        plan: z.string().optional(),
        note: z.string().trim().max(200).optional(),
      }),
    );
    const keys = issueKeys(deps, {
      count: body.count,
      days: body.days,
      plan: body.plan && isPaidPlanId(body.plan) ? body.plan : "pro_month",
      note: body.note ?? null,
      adminId,
    });
    c.header("Deprecation", "true");
    return c.json({ keys } satisfies AdminCreateKeysResponse);
  });

  // ── CLI batches: inactive until the owner approves them here ─────────────────
  app.get("/api/admin/batches", (c) => {
    requireAdmin(deps, c);
    return c.json(listBatches(deps).map(batchView));
  });

  app.post("/api/admin/batches/:id/approve", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) throw new HttpError(404, "not_found");
    approveBatch(deps, id, adminId);
    // built from this batch itself: listBatches holds only the newest ones
    return c.json(batchView(getBatchSummary(deps, id)!));
  });

  app.post("/api/admin/batches/:id/revoke", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id)) throw new HttpError(404, "not_found");
    revokeBatch(deps, id, adminId);
    return c.json(batchView(getBatchSummary(deps, id)!));
  });

  // ── the app's server switches (note 22 §4.9): YouTube functions, minimum version, Telegram data for Claude ──
  app.get("/api/admin/app-flags", (c) => {
    requireAdmin(deps, c);
    return c.json(readAppFlags(deps) satisfies AppFlags);
  });

  app.patch("/api/admin/app-flags", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(
      c,
      z.object({
        youtube: z.boolean().optional(),
        reason: z.string().max(300).nullable().optional(),
        minVersion: z.string().regex(VERSION_RE).nullable().optional(),
        telegramAi: z.boolean().optional(),
      }),
    );
    return c.json(setAppFlags(deps, body, adminId) satisfies AppFlags);
  });

  // ── waitlist and price survey (E8.7, R0.2) ───────────────────────────────────
  app.get("/api/admin/waitlist", (c) => {
    requireAdmin(deps, c);
    return c.json(waitlistSummary(deps) satisfies AdminWaitlistSummary);
  });

  app.get("/api/admin/waitlist/export", (c) => {
    requireAdmin(deps, c);
    const kind = c.req.query("kind") === "survey" ? "survey" : "entries";
    const body = kind === "survey" ? surveyCsv(deps) : waitlistCsv(deps);
    const stamp = new Date(deps.now()).toISOString().slice(0, 10);
    return c.body(body, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gargona-${kind === "survey" ? "price-survey" : "waitlist"}-${stamp}.csv"`,
    });
  });

  app.post("/api/admin/keys/:id/revoke", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    revokeKey(deps, Number(c.req.param("id")), adminId);
    return c.json({ ok: true });
  });

  app.get("/api/admin/webhooks", (c) => {
    requireAdmin(deps, c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db
      .prepare("SELECT id, provider, event_id, received_at, processed_at, error FROM webhook_events ORDER BY id DESC LIMIT ? OFFSET ?")
      .all(limit, offset) as Array<{ id: number; provider: string; event_id: string; received_at: number; processed_at: number | null; error: string | null }>;
    return c.json(
      rows.map(
        (w): AdminWebhookRow => ({
          id: w.id,
          provider: w.provider,
          eventId: w.event_id,
          receivedAt: new Date(w.received_at).toISOString(),
          processedAt: iso(w.processed_at),
          error: w.error,
        }),
      ),
    );
  });
}
