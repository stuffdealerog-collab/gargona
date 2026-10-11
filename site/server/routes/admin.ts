/** Minimal admin API. Admins = users whose Telegram id is in ADMIN_TELEGRAM_IDS (or users.is_admin). */
import type { Hono } from "hono";
import { z } from "zod";
import { isPaidPlanId } from "../../src/config/plans.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type {
  AdminCreateKeysResponse,
  AdminKeyRow,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWebhookRow,
  PaymentView,
} from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import { entitlementView } from "../domain/entitlements.ts";
import { createLicenceKeys, revokeKey } from "../domain/keys.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, queryParams, rateLimit, requireAdmin, type AppEnv } from "../http.ts";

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
      keysUnused: one("SELECT COUNT(*) AS n FROM license_keys WHERE redeemed_at IS NULL AND revoked_at IS NULL"),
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
    const rows = deps.db.prepare("SELECT * FROM license_keys ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset) as Array<{
      id: number;
      code_last4: string;
      plan: AdminKeyRow["plan"];
      days: number;
      note: string | null;
      created_at: number;
      redeemed_at: number | null;
      redeemed_by: number | null;
      revoked_at: number | null;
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
        }),
      ),
    );
  });

  app.post("/api/admin/keys", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(
      c,
      z.object({
        count: z.number().int().min(1).max(200),
        days: z.number().int().min(1).max(3660),
        plan: z.string().optional(),
        note: z.string().trim().max(200).optional(),
      }),
    );
    const keys = createLicenceKeys(deps, {
      count: body.count,
      days: body.days,
      plan: body.plan && isPaidPlanId(body.plan) ? body.plan : "pro_month",
      note: body.note ?? null,
      createdBy: adminId,
    });
    return c.json({ keys } satisfies AdminCreateKeysResponse);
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
