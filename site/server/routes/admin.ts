/**
 * Owner console API (Obsidian «24 Кабинет, оплата и ключи» §4, §5.3; К0a with passkeys per operation).
 *
 * Access: every /api/admin/* request comes from the admin network only (security.ts, 404 elsewhere) and from
 * a signed-in admin (ADMIN_TELEGRAM_IDS). Reading needs nothing more until К0b. Every operation that issues
 * or ends access, changes caps or passkeys is two calls: the request creates an operation record (shown in
 * full) and a passkey challenge bound to it; POST /api/admin/ops/:id/confirm with the assertion executes
 * exactly that record (domain/owner.ts). Codes leave the server once, in that response.
 * After every admin action that wrote the journal — refused or failed ones and reads that journal themselves
 * (an export) included — the owner gets a message with the journal head (anchor) in Telegram and by letter
 * (lib/notify.ts).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import type {
  AdminAuditRow,
  AdminBatchDetail,
  AdminBotContact,
  AdminKeyRow,
  AdminLimitsView,
  AdminOpCreated,
  AdminOpResult,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWaitlistSummary,
  AdminWebhookRow,
  AppFlags,
  IssuedCode,
  PaymentView,
  RevokeMode,
} from "../../src/shared/api-types.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import { DAY_MS, type Deps } from "../deps.ts";
import { readAppFlags, setAppFlags, VERSION_RE } from "../domain/app-flags.ts";
import { audit, auditHead, type AuditRow } from "../domain/audit.ts";
import { entitlementView } from "../domain/entitlements.ts";
import {
  approvalRecord,
  assertApprovable,
  assertCaps,
  batchCodes,
  batchSummaryLine,
  batchView,
  codeView,
  currentUsage,
  executeGrantApprove,
  executeGrantCreate,
  getBatch,
  getCode,
  listBatches,
  normalizeGrantParams,
  pauseBatch,
  previewGrant,
  rebindCode,
  resumeBatch,
  revokeBatch,
  revokeCode,
  type CodeRow,
  type EndedAccess,
  type GrantBatchRow,
} from "../domain/grants.ts";
import { cancelLimitChange, checkLimitChange, executeLimitChange, LIMIT_NAMES, pendingLimitChanges, readLimits } from "../domain/limits.ts";
import {
  bootstrapOptions,
  bootstrapRegister,
  confirmOp,
  createOp,
  finishOp,
  opView,
  ownerView,
  passkeyAddOptions,
  passkeyAddRegister,
  removePasskey,
  requireOwnerPasskeys,
  type AdminOpRow,
} from "../domain/owner.ts";
import { surveyCsv, waitlistCsv, waitlistSummary } from "../domain/waitlist.ts";
import { sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater, notifyOwner } from "../lib/notify.ts";
import { RULES } from "../lib/ratelimit.ts";
import { escapeHtml } from "../telegram/client.ts";
import { jsonBody, queryParams, rateLimit, requireAdmin, type AppEnv } from "../http.ts";

const page = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().max(100).optional(),
});

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
const idParam = (c: Context<AppEnv>, name = "id") => {
  const id = Number(c.req.param(name));
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, "not_found");
  return id;
};
const credentialSchema = z.object({ credential: z.record(z.string(), z.unknown()) });
const revokeSchema = z.object({ mode: z.enum(["unredeemed", "end_access"]), reason: z.string().trim().max(200).nullish() });

/** Telegram text for a person whose access a code gave was ended (24 §4.7: the reason in general words). */
const ENDED_TEXT: Record<Locale, (mask: string) => string> = {
  ru: (m) => `Доступ к Gargona по коду ${m} закрыт: код отозван. Если это ошибка, напишите в поддержку.`,
  uz: (m) => `${m} kodi boʻyicha Gargonaʼga kirish yopildi: kod bekor qilindi. Agar bu xato boʻlsa, qoʻllab-quvvatlash xizmatiga yozing.`,
  en: (m) => `Your Gargona access from code ${m} has ended: the code was revoked. If this is a mistake, contact support.`,
};

const DELIVERY_TEXT: Record<Locale, (code: string, date: string) => string> = {
  ru: (code, date) => `Ваш код доступа к Gargona: ${code}\nАктивируйте его в приложении или на сайте до ${date}. Код личный, не пересылайте его.`,
  uz: (code, date) => `Gargonaʼga kirish kodingiz: ${code}\nUni ilovada yoki saytda faollashtiring, muddat: ${date}. Kod shaxsiy, uni boshqalarga yubormang.`,
  en: (code, date) => `Your Gargona access code: ${code}\nActivate it in the app or on the website by ${date}. The code is personal, do not forward it.`,
};

function localeOf(code: string | null | undefined): Locale {
  const c = (code ?? "").toLowerCase();
  return c.startsWith("uz") ? "uz" : c.startsWith("ru") ? "ru" : c ? "en" : "ru";
}

export function adminRoutes(app: Hono<AppEnv>, deps: Deps): void {
  // ── the anchor after every admin action that wrote the journal (24 §4.9) ─────────────────
  // whatever the method and the status: a refused passkey confirmation (admin.op_refused), a confirmed
  // operation that failed while executing, an export (audit.exported, a GET) all moved the journal head
  app.use("/api/admin/*", async (c, next) => {
    const before = auditHead(deps)?.id ?? 0;
    await next();
    if (c.get("ownerNotified")) return;
    const after = auditHead(deps);
    if (after && after.id !== before) {
      const status = c.res.status >= 400 ? ` → ${c.res.status}` : "";
      notifyLater(deps, { kind: "anchor", text: `Админка: ${c.req.method} ${c.req.path}${status}` });
    }
  });

  // ── overview ───────────────────────────────────────────────────────────────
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
        `SELECT COUNT(*) AS n FROM license_keys k JOIN grant_batches b ON b.id = k.batch_id
         WHERE k.revoked_at IS NULL AND k.redemptions < b.max_redemptions AND b.status = 'active' AND b.redeem_by >= ?`,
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

  // ── codes (masked) ─────────────────────────────────────────────────────────
  app.get("/api/admin/keys", (c) => {
    requireAdmin(deps, c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db
      .prepare(`SELECT k.*, b.status AS batch_status FROM license_keys k LEFT JOIN grant_batches b ON b.id = k.batch_id ORDER BY k.id DESC LIMIT ? OFFSET ?`)
      .all(limit, offset) as Array<CodeRow & { batch_status: AdminKeyRow["batchStatus"] }>;
    return c.json(rows.map(codeView));
  });

  // ── the owner and his passkeys ─────────────────────────────────────────────
  app.get("/api/admin/owner", (c) => c.json(ownerView(deps, requireAdmin(deps, c))));

  app.post("/api/admin/owner/bootstrap/options", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100) }));
    return c.json(bootstrapOptions(deps, { token: body.token, userId: adminId, sessionId: c.get("sessionId") }));
  });

  app.post("/api/admin/owner/bootstrap/register", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100), credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const pk = bootstrapRegister(deps, { token: body.token, userId: adminId, sessionId: c.get("sessionId"), credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "passkey", text: `Добавлен passkey владельца (первая настройка): «${pk.label ?? `#${pk.id}`}»${pk.backed_up ? ", синхронизируемый" : ", привязан к устройству"}` });
    return c.json(ownerView(deps, adminId));
  });

  app.post("/api/admin/passkeys", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, z.object({ label: z.string().trim().max(40).nullish() }));
    return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "passkey.add", payload: { label: body.label || null } }) satisfies AdminOpCreated);
  });

  app.post("/api/admin/passkeys/register", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, z.object({ opId: z.number().int().positive(), credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const pk = passkeyAddRegister(deps, { opId: body.opId, userId: adminId, sessionId: c.get("sessionId"), credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "passkey", text: `Добавлен passkey владельца: «${pk.label ?? `#${pk.id}`}»` });
    return c.json(ownerView(deps, adminId));
  });

  app.delete("/api/admin/passkeys/:id", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "passkey.remove", payload: { passkeyId: idParam(c) } }) satisfies AdminOpCreated);
  });

  // ── issuing (24 §4.5) ──────────────────────────────────────────────────────
  app.post("/api/admin/grants/preview", async (c) => {
    requireAdmin(deps, c);
    return c.json(previewGrant(deps, await jsonBody(c, z.unknown())));
  });

  app.post("/api/admin/grants", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    requireOwnerPasskeys(deps, adminId);
    const params = normalizeGrantParams(await jsonBody(c, z.unknown()));
    const report = assertCaps(deps, params);
    const redeemBy = new Date(deps.now() + params.redeemWithinDays * DAY_MS).toISOString();
    return c.json(
      createOp(deps, {
        userId: adminId,
        sessionId: c.get("sessionId"),
        kind: "grant.create",
        payload: { params, redeemBy, reserve: report.reserve, costCents: report.costCents },
      }) satisfies AdminOpCreated,
    );
  });

  app.get("/api/admin/grants", (c) => {
    requireAdmin(deps, c);
    return c.json(listBatches(deps));
  });

  app.get("/api/admin/grants/:id", (c) => {
    requireAdmin(deps, c);
    const b = getBatch(deps, idParam(c));
    if (!b) throw new HttpError(404, "not_found");
    return c.json({ batch: batchView(deps, b), codes: batchCodes(deps, b.id) } satisfies AdminBatchDetail);
  });

  app.post("/api/admin/grants/:id/approve", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const batch = assertApprovable(deps, idParam(c));
    return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "grant.approve", payload: approvalRecord(batch) }) satisfies AdminOpCreated);
  });

  app.post("/api/admin/grants/:id/pause", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    return c.json(batchView(deps, pauseBatch(deps, idParam(c), adminId, "owner", c.get("ip"))));
  });

  app.post("/api/admin/grants/:id/resume", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    return c.json(batchView(deps, resumeBatch(deps, idParam(c), adminId, c.get("ip"))));
  });

  app.post("/api/admin/grants/:id/revoke", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const id = idParam(c);
    const body = await jsonBody(c, revokeSchema);
    if (body.mode === "end_access") {
      if (!getBatch(deps, id)) throw new HttpError(404, "not_found");
      return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "grant.revoke", payload: { batchId: id, mode: "end_access", reason: body.reason ?? null } }) satisfies AdminOpCreated);
    }
    const r = revokeBatch(deps, { batchId: id, mode: "unredeemed", reason: body.reason, actor: adminId, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "revoke", text: `Партия #${r.batch.id} «${r.batch.series}» ${r.batch.approved_at ? "отозвана" : "отклонена"}: ${r.codes} неактивированных кодов больше не работают` });
    return c.json(batchView(deps, r.batch));
  });

  app.post("/api/admin/codes/:id/revoke", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const id = idParam(c);
    const body = await jsonBody(c, revokeSchema);
    if (!getCode(deps, id)) throw new HttpError(404, "not_found");
    if (body.mode === "end_access") {
      return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "code.revoke", payload: { codeId: id, mode: "end_access", reason: body.reason ?? null } }) satisfies AdminOpCreated);
    }
    const r = revokeCode(deps, { codeId: id, mode: "unredeemed", reason: body.reason, actor: adminId, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "revoke", text: `Код ${maskLicenceKey(r.code.code_last4)} (партия #${r.code.batch_id}) отозван: больше не активируется` });
    return c.json(codeView(r.code));
  });

  app.post("/api/admin/codes/:id/rebind", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const r = rebindCode(deps, { codeId: idParam(c), actor: adminId, ip: c.get("ip") });
    return c.json({ ok: true, devices: r.devices });
  });

  app.get("/api/admin/bot-contacts", (c) => {
    requireAdmin(deps, c);
    const rows = deps.db.prepare("SELECT tg_id, username, last_seen_at FROM bot_contacts ORDER BY last_seen_at DESC LIMIT 200").all() as Array<{
      tg_id: string;
      username: string | null;
      last_seen_at: number;
    }>;
    return c.json(rows.map((r): AdminBotContact => ({ tgId: r.tg_id, username: r.username, lastSeenAt: new Date(r.last_seen_at).toISOString() })));
  });

  // ── caps (24 §4.4) ─────────────────────────────────────────────────────────
  app.get("/api/admin/limits", (c) => {
    requireAdmin(deps, c);
    return c.json(limitsView(deps));
  });

  app.post("/api/admin/limits/changes", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, z.object({ name: z.string().max(40), value: z.number() }));
    const ch = checkLimitChange(deps, body.name, body.value);
    return c.json(createOp(deps, { userId: adminId, sessionId: c.get("sessionId"), kind: "limits.change", payload: { name: ch.name, from: ch.from, to: ch.to } }) satisfies AdminOpCreated);
  });

  app.post("/api/admin/limits/changes/:id/cancel", (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const ch = cancelLimitChange(deps, { id: idParam(c), actor: adminId });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "limits", text: `Повышение потолка ${ch.name} до ${ch.new_value} отменено в админке` });
    return c.json(limitsView(deps));
  });

  // ── the passkey confirmation: execute exactly the signed record ────────────
  app.post("/api/admin/ops/:id/confirm", async (c) => {
    const adminId = requireAdmin(deps, c);
    rateLimit(deps, RULES.adminWrite, `admin:${adminId}`);
    const body = await jsonBody(c, credentialSchema);
    const row = confirmOp(deps, { opId: idParam(c), userId: adminId, sessionId: c.get("sessionId"), credential: body.credential as never, ip: c.get("ip") }, () => {
      // the alarm carries the journal head itself: no second anchor for this request
      c.set("ownerNotified", true);
      notifyLater(deps, { kind: "alarm", alarm: true, text: "Админка закрыта на 15 минут: 5 неудачных подтверждений passkey подряд" });
    });
    try {
      const result = await executeOp(deps, row, adminId, c.get("ip"));
      finishOp(deps, row.id, { ref: result.ref });
      c.set("ownerNotified", true);
      return c.json(result.body satisfies AdminOpResult);
    } catch (err) {
      finishOp(deps, row.id, { failed: err instanceof HttpError ? err.code : "internal" });
      throw err;
    }
  });

  // ── the journal ────────────────────────────────────────────────────────────
  app.get("/api/admin/audit", (c) => {
    requireAdmin(deps, c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset) as AuditRow[];
    return c.json(rows.map((r): AdminAuditRow => ({ id: r.id, at: new Date(r.at).toISOString(), actor: r.actor ?? "system", action: r.action, target: r.target, meta: r.meta_json, hash: r.hash ?? "" })));
  });

  // the full chain for scripts/audit-verify.ts on the owner's computer (JSON lines)
  app.get("/api/admin/audit/export", (c) => {
    const adminId = requireAdmin(deps, c);
    // journaled first, so the export ends with its own row and matches the anchor this request sends
    const before = (deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
    audit(deps, "audit.exported", { actor: adminId, ip: c.get("ip"), meta: { rows: before + 1 } });
    const rows = deps.db.prepare("SELECT * FROM audit_log ORDER BY id").all() as AuditRow[];
    const stamp = new Date(deps.now()).toISOString().slice(0, 10);
    return c.body(rows.map((r) => JSON.stringify(r)).join("\n") + "\n", 200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="gargona-audit-${stamp}.jsonl"`,
    });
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

  // ── cancel a pending cap raise from the owner's letter (public: cancelling only lowers risk) ──
  // The letter links to /limits/cancel#<token>: the token sits in the fragment, so no access log, proxy or
  // link preview ever sees it (24 §4.13 «секретов в адресах нет»). A same-origin script moves it into the
  // form and strips it from the address bar; the token reaches the server only in the POST body.
  app.get("/limits/cancel", (c) =>
    c.html(
      cancelPage(
        `<p id="state">Отменить ожидающее повышение потолка? Отмена только снижает риск.</p>
<form id="cancel" method="post" action="/limits/cancel" hidden><input type="hidden" name="token" id="token"><button type="submit">Отменить повышение</button></form>
<noscript><p>Для отмены нужен JavaScript: ключ ссылки не передаётся в адресе.</p></noscript>`,
        true,
      ),
    ),
  );

  app.get("/limits/cancel.js", (c) => c.body(CANCEL_JS, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }));

  app.post("/limits/cancel", async (c) => {
    const site = c.req.header("sec-fetch-site");
    const origin = c.req.header("origin");
    if ((site && site !== "same-origin") || (origin && origin !== deps.config.publicOrigin)) throw new HttpError(403, "csrf");
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const token = typeof form.token === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(form.token) ? form.token : null;
    const row = token ? (deps.db.prepare("SELECT cancelled_at, applied_at FROM limit_changes WHERE cancel_hash = ?").get(sha256Hex(token)) as { cancelled_at: number | null; applied_at: number | null } | undefined) : undefined;
    if (!token || !row) return c.html(cancelPage("<p>Ссылка недействительна.</p>"), 404);
    if (row.cancelled_at) return c.html(cancelPage("<p>Это повышение уже отменено.</p>"));
    if (row.applied_at) return c.html(cancelPage("<p>Это повышение уже вступило в силу. Понизить потолок можно в админке, это действует сразу.</p>"));
    const ch = cancelLimitChange(deps, { token });
    notifyLater(deps, { kind: "limits", text: `Повышение потолка ${ch.name} до ${ch.new_value} отменено по ссылке из письма` });
    return c.html(cancelPage(`<p>Повышение потолка <b>${escapeHtml(ch.name)}</b> до ${ch.new_value} отменено.</p>`));
  });
}

/** Moves the cancel token from the fragment into the form and out of the address bar (served from 'self': CSP). */
const CANCEL_JS = `(function () {
  var token = location.hash.slice(1);
  try { history.replaceState(null, "", location.pathname); } catch (e) {}
  var state = document.getElementById("state");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) { state.textContent = "Ссылка недействительна: откройте её из письма ещё раз."; return; }
  document.getElementById("token").value = token;
  document.getElementById("cancel").hidden = false;
})();
`;

function cancelPage(body: string, script = false): string {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gargona · потолок</title>${script ? '<script src="/limits/cancel.js" defer></script>' : ""}</head><body>${body}</body></html>`;
}

function limitsView(deps: Deps): AdminLimitsView {
  const limits = readLimits(deps);
  const usage = currentUsage(deps);
  const used: Record<string, number> = {
    codes_day: usage.codesDay,
    codes_month: usage.codesMonth,
    activations_month: usage.activationsMonth,
    credits_month: usage.creditsMonth,
    days_month: usage.daysMonth,
    ru_tester_active: usage.ruTesterActive,
  };
  const monthBatches = deps.db
    .prepare("SELECT COALESCE(SUM(cost_estimate_cents), 0) AS n FROM grant_batches WHERE created_by NOT IN ('migration','system') AND approved_at >= ?")
    .get(deps.now() - 30 * DAY_MS) as { n: number };
  return {
    caps: LIMIT_NAMES.map((name) => ({ name, limit: limits[name].value, hard: Boolean(limits[name].hard), used: used[name] ?? 0, adding: 0, ok: (used[name] ?? 0) <= limits[name].value })),
    pending: pendingLimitChanges(deps).map((ch) => ({ id: ch.id, name: ch.name, from: ch.old_value, to: ch.new_value, effectiveAt: new Date(ch.effective_at).toISOString(), createdAt: new Date(ch.created_at).toISOString() })),
    costMonthCents: monthBatches.n,
  };
}

/** Half of a monthly cap reached by this batch: one alarm (24 §4.4). */
function halfCapAlarm(deps: Deps, before: ReturnType<typeof currentUsage>): void {
  const after = currentUsage(deps);
  const limits = readLimits(deps);
  const pairs: Array<[string, number, number, number]> = [
    ["codes_month", before.codesMonth, after.codesMonth, limits.codes_month.value],
    ["activations_month", before.activationsMonth, after.activationsMonth, limits.activations_month.value],
    ["credits_month", before.creditsMonth, after.creditsMonth, limits.credits_month.value],
    ["days_month", before.daysMonth, after.daysMonth, limits.days_month.value],
  ];
  for (const [name, b, a, cap] of pairs) {
    if (cap > 0 && b < cap / 2 && a >= cap / 2) notifyLater(deps, { kind: "alarm", alarm: true, anchor: null, text: `Выдана половина месячного потолка ${name}: ${a} из ${cap}` });
  }
}

async function deliver(deps: Deps, batch: GrantBatchRow, codes: IssuedCode[]): Promise<IssuedCode[]> {
  const date = new Date(batch.redeem_by).toISOString().slice(0, 10);
  return Promise.all(
    codes.map(async (code) => {
      if (!code.tgId) return { ...code, delivered: null };
      if (!deps.telegram) return { ...code, delivered: false };
      const contact = deps.db.prepare("SELECT language_code FROM bot_contacts WHERE tg_id = ?").get(code.tgId) as { language_code: string | null } | undefined;
      if (!contact) return { ...code, delivered: false }; // the bot cannot write first (24 §4.5)
      try {
        await deps.telegram.call("sendMessage", { chat_id: Number(code.tgId), text: escapeHtml(DELIVERY_TEXT[localeOf(contact.language_code)](code.code, date)), parse_mode: "HTML" });
        return { ...code, delivered: true };
      } catch {
        return { ...code, delivered: false };
      }
    }),
  );
}

/** Tell each person whose access ended (Telegram if they have it, else a letter to a confirmed e-mail). */
async function tellEnded(deps: Deps, ended: EndedAccess[]): Promise<void> {
  for (const e of ended) {
    const code = getCode(deps, e.codeId);
    const user = deps.db.prepare("SELECT locale FROM users WHERE id = ?").get(e.userId) as { locale: Locale } | undefined;
    const text = ENDED_TEXT[user?.locale ?? "ru"](code ? maskLicenceKey(code.code_last4) : "GRG");
    const tg = deps.db.prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'telegram' ORDER BY id LIMIT 1").get(e.userId) as { provider_uid: string } | undefined;
    const mail = deps.db.prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'email' AND verified_at IS NOT NULL ORDER BY id LIMIT 1").get(e.userId) as
      | { provider_uid: string }
      | undefined;
    try {
      if (tg && deps.telegram) await deps.telegram.call("sendMessage", { chat_id: Number(tg.provider_uid), text: escapeHtml(text), parse_mode: "HTML" });
      else if (mail) await deps.mailer.send({ to: mail.provider_uid, subject: "Gargona", text });
    } catch (err) {
      deps.log.warn("access-ended message failed", { error: String((err as Error)?.message ?? err) });
    }
  }
}

/** Execute a confirmed operation: exactly its stored record. */
async function executeOp(deps: Deps, row: AdminOpRow, actor: number, ip: string): Promise<{ ref: string | null; body: AdminOpResult }> {
  const p = JSON.parse(row.payload) as Record<string, unknown>;
  const op = opView(row);
  switch (row.kind) {
    case "grant.create": {
      const before = currentUsage(deps);
      const res = executeGrantCreate(deps, { params: normalizeGrantParams(p.params), redeemBy: Date.parse(String(p.redeemBy)), actor, opId: row.id, ip });
      const codes = normalizeGrantParams(p.params).deliverTelegram ? await deliver(deps, res.batch, res.codes) : res.codes;
      const sent = codes.filter((x) => x.delivered === true).length;
      await notifyOwner(deps, { kind: "batch", text: `${batchSummaryLine(res.batch)}${sent ? `\nОтправлено в Telegram: ${sent} из ${codes.filter((x) => x.tgId).length}` : ""}` });
      halfCapAlarm(deps, before);
      return { ref: `batch:${res.batch.id}`, body: { op, codes, batch: batchView(deps, res.batch) } };
    }
    case "grant.approve": {
      const before = currentUsage(deps);
      const res = executeGrantApprove(deps, { record: p, actor, opId: row.id, ip });
      await notifyOwner(deps, { kind: "batch", text: `Подтверждена партия из командной строки\n${batchSummaryLine(res.batch)}` });
      halfCapAlarm(deps, before);
      return { ref: `batch:${res.batch.id}`, body: { op, codes: res.codes, batch: batchView(deps, res.batch) } };
    }
    case "grant.revoke": {
      const res = revokeBatch(deps, { batchId: Number(p.batchId), mode: p.mode as RevokeMode, reason: (p.reason as string | null) ?? null, actor, opId: row.id, ip });
      await notifyOwner(deps, { kind: "revoke", text: `Партия #${res.batch.id} «${res.batch.series}» отозвана с окончанием доступа: закрыто ${res.ended.length} периодов` });
      await tellEnded(deps, res.ended);
      return { ref: `batch:${res.batch.id}`, body: { op, batch: batchView(deps, res.batch) } };
    }
    case "code.revoke": {
      const res = revokeCode(deps, { codeId: Number(p.codeId), mode: p.mode as RevokeMode, reason: (p.reason as string | null) ?? null, actor, opId: row.id, ip });
      await notifyOwner(deps, { kind: "revoke", text: `Код ${maskLicenceKey(res.code.code_last4)} (партия #${res.code.batch_id}) отозван с окончанием доступа: закрыто ${res.ended.length} периодов` });
      await tellEnded(deps, res.ended);
      return { ref: `code:${res.code.id}`, body: { op } };
    }
    case "limits.change": {
      const res = executeLimitChange(deps, { name: p.name as never, from: Number(p.from), to: Number(p.to), opId: row.id, actor });
      // the token travels in the fragment: no access log, proxy or link preview ever sees it (24 §4.13)
      const cancel = res.cancelToken ? `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/limits/cancel#${res.cancelToken}` : null;
      const superseded = res.superseded.map((p) => `\nОтменено ожидавшее повышение до ${p.new_value} (изменение #${p.id}).`).join("");
      await notifyOwner(deps, {
        kind: "limits",
        alarm: res.delayed,
        text: res.delayed
          ? `Запрошено повышение потолка ${res.change.name}: ${res.change.old_value} → ${res.change.new_value}. Вступит в силу через 48 часов (${new Date(res.change.effective_at).toISOString().slice(0, 16)} UTC).\nОтменить: ${cancel}`
          : `Потолок ${res.change.name}: ${res.change.old_value} → ${res.change.new_value} (сразу)${superseded}`,
      });
      return { ref: `limit_change:${res.change.id}`, body: { op, effectiveAt: new Date(res.change.effective_at).toISOString() } };
    }
    case "passkey.add":
      return { ref: null, body: { op, creation: passkeyAddOptions(deps, row) } };
    case "passkey.remove": {
      removePasskey(deps, { userId: actor, passkeyId: Number(p.passkeyId), opId: row.id });
      await notifyOwner(deps, { kind: "passkey", text: `Удалён passkey владельца #${Number(p.passkeyId)}` });
      return { ref: `passkey:${Number(p.passkeyId)}`, body: { op } };
    }
    default:
      throw new HttpError(409, "op_invalid");
  }
}
