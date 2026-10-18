/**
 * Owner console API (Obsidian «24 Кабинет, оплата и ключи» §4, §5.3; К0a passkeys per operation; К0b sign-in).
 *
 * Access (К0b): every /api/admin/* request comes from the admin network only (security.ts, 404 elsewhere), on
 * the admin host when ADMIN_URL is set, and with an admin session that a passkey assertion started
 * (domain/admin-auth.ts; its own SameSite=Strict cookie, 12 hours, 30 minutes idle). A cabinet session of an
 * account in ADMIN_TELEGRAM_IDS opens nothing (403 admin_only): that list only marks who may run the first
 * setup. The «support» role reads (e-mail masked, sensitive reads journaled) and never operates.
 *
 * **Every mutating admin route is an operation** (the parity rule, test/admin-parity.test.ts): the request only
 * creates an `admin_ops` record (shown in full) and a passkey challenge bound to it; POST /api/admin/ops/:id/confirm
 * with a fresh assertion executes exactly that record (executeOp below). That holds for issuing and for resuming a
 * batch the system paused, rebinding a computer, revoking, cap changes and their cancellation, the app switches,
 * keys, recovery codes, helper roles and admin sessions alike. The only POSTs that are not operations are the
 * ones that ARE the factor or only read: the sign-in (passkey / recovery code), sign-out, the bootstrap and the
 * helper invitation (one-time tokens from the server or an owner operation), registering the key a confirmed
 * passkey.add operation or a recovery session allows, the confirmation itself, and the issuing preview.
 *
 * After every admin action that wrote the journal — refused or failed ones and reads that journal themselves
 * (an export, a search, «show e-mail») included — the owner gets a message with the journal head (anchor) in
 * Telegram and by letter (lib/notify.ts).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import type {
  AdminAuditRow,
  AdminBatchDetail,
  AdminBootstrapResult,
  AdminBotContact,
  AdminKeyRow,
  AdminLimitsView,
  AdminOpCreated,
  AdminOpKind,
  AdminOpResult,
  AdminOwnerDecisionsView,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWaitlistSummary,
  AdminWebhookRow,
  AppFlags,
  IssuedCode,
  OwnerDecisionKind,
  PaymentView,
  RevokeMode,
} from "../../src/shared/api-types.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import { DAY_MS, type Deps } from "../deps.ts";
import {
  adminSessionView,
  closeAdminByToken,
  closeTokenState,
  createInvite,
  endAdminSession,
  inviteOptions,
  inviteRegister,
  listStaff,
  loginOptions,
  loginRecovery,
  loginVerify,
  recoveryPasskeyOptions,
  recoveryPasskeyRegister,
  revokeAdminSessions,
  revokeStaff,
  staffRole,
  type AdminCtx,
} from "../domain/admin-auth.ts";
import { readAppFlags, setAppFlags, VERSION_RE } from "../domain/app-flags.ts";
import { audit, auditHead, auditSegments, type AuditRow } from "../domain/audit.ts";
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
import { cancelLimitChange, checkLimitChange, executeLimitChange, LIMIT_NAMES, pendingLimitChanges, readLimits, type LimitChangeRow } from "../domain/limits.ts";
import {
  adminState,
  bootstrapOptions,
  bootstrapRegister,
  canonicalJson,
  confirmOp,
  createOp,
  finishOp,
  isTelegramAdmin,
  issueRecoveryCodes,
  opView,
  ownerId,
  ownerView,
  passkeyAddOptions,
  passkeyAddRegister,
  relyingParty,
  removePasskey,
  requireOwnerPasskeys,
  type AdminOpRow,
} from "../domain/owner.ts";
import { refundFoundersSeat } from "../domain/founders.ts";
import { notifyMemberLater } from "../domain/member-notify.ts";
import { markPaymentRefunded, refundRequestOf, refundResolveRecord, refuseRefundRequest, type RefundOutcome } from "../domain/refunds.ts";
import { regionResolveRecord, resolveRegionReview, type RegionOutcome } from "../domain/regions.ts";
import { DECISION_KINDS, DECISION_RU, decisionRecord, decisionView, executeDecision, ownerDecisionsView } from "../domain/owner-decisions.ts";
import { maskEmail } from "../domain/users.ts";
import { visitsSummary } from "../domain/visits.ts";
import { surveyCsv, waitlistCsv, waitlistSummary } from "../domain/waitlist.ts";
import { sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater, notifyOwner } from "../lib/notify.ts";
import { RULES } from "../lib/ratelimit.ts";
import { refundSubscriptionPayment } from "../payments/process.ts";
import { escapeHtml } from "../telegram/client.ts";
import { jsonBody, queryParams, rateLimit, requireOwner, requireFullSession, requireStaff, type AppEnv } from "../http.ts";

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
const flagsSchema = z.object({
  youtube: z.boolean().optional(),
  reason: z.string().max(300).nullable().optional(),
  minVersion: z.string().regex(VERSION_RE).nullable().optional(),
  telegramAi: z.boolean().optional(),
});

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

/** Admin paths that answer without an admin session (each checks its own factor or one-time token). */
const OPEN_ADMIN_PATHS = /^\/api\/admin\/(?:login\/(?:options|verify|recovery)$|logout$|setup$|owner\/bootstrap\/|staff\/invite\/)/;

const baseUrl = (deps: Deps) => deps.config.PUBLIC_URL.replace(/\/+$/, "");
const adminBase = (deps: Deps) => (deps.config.adminOrigin ?? deps.config.publicOrigin).replace(/\/+$/, "");

// ── the records an operation signs (shown to the owner before the passkey; checked again at execution) ──

function pauseRecord(b: GrantBatchRow): Record<string, unknown> {
  return { batchId: b.id, series: b.series, kind: b.kind, status: b.status, count: b.code_count, redeemBy: new Date(b.redeem_by).toISOString() };
}

/** Resuming shows what the batch gives and why it was paused (a system pause after failures or velocity). */
function resumeRecord(b: GrantBatchRow): Record<string, unknown> {
  return { ...approvalRecord(b), status: b.status, pausedAt: iso(b.paused_at), pauseReason: b.pause_reason };
}

function activeDevices(deps: Deps, userId: number | null): number {
  if (!userId) return 0;
  return (deps.db.prepare("SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL").get(userId) as { n: number }).n;
}

function rebindRecord(deps: Deps, code: CodeRow): Record<string, unknown> {
  return { codeId: code.id, code: maskLicenceKey(code.code_last4), batchId: code.batch_id, redeemedBy: code.redeemed_by, devices: activeDevices(deps, code.redeemed_by) };
}

function limitCancelRecord(ch: LimitChangeRow): Record<string, unknown> {
  return { changeId: ch.id, name: ch.name, from: ch.old_value, to: ch.new_value, effectiveAt: new Date(ch.effective_at).toISOString() };
}

/** The stored record must still describe the target: anything changed since the passkey prompt → 409. */
function assertSameRecord(signed: Record<string, unknown>, current: Record<string, unknown>): void {
  const strip = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "kind"));
  if (canonicalJson(strip(signed)) !== canonicalJson(strip(current))) throw new HttpError(409, "op_invalid");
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

  // ── the guard before every handler (defence in depth: a new route that forgets its own check still gets it) ──
  // Only the sign-in, sign-out, the setup status and the one-time-token registrations answer without an admin
  // session; anything that changes something needs the owner (a «support» helper only reads). Checked before
  // the body is parsed, so a refusal never depends on what was sent.
  app.use("/api/admin/*", async (c, next) => {
    if (!OPEN_ADMIN_PATHS.test(c.req.path)) {
      if (c.req.method === "GET" || c.req.method === "HEAD") requireStaff(c);
      else requireOwner(c);
    }
    await next();
  });

  /** Create an operation for the signed-in owner (403 owner_only for a helper). */
  const op = (c: Context<AppEnv>, kind: AdminOpKind, payload: Record<string, unknown>): AdminOpCreated => {
    const admin = requireOwner(c);
    rateLimit(deps, RULES.adminWrite, `admin:${admin.userId}`);
    return createOp(deps, { userId: admin.userId, sessionId: admin.sessionId, kind, payload });
  };
  const lockAlarm = (c: Context<AppEnv>) => () => {
    // the alarm carries the journal head itself: no second anchor for this request
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "alarm", alarm: true, text: "Админка закрыта на 15 минут: 5 неудачных проверок passkey или кода восстановления подряд" });
  };

  // ── sign-in (К0b): the passkey or a recovery code IS the factor ─────────────
  app.post("/api/admin/login/options", (c) => {
    rateLimit(deps, RULES.adminLogin, `admin-login:${c.get("ip")}`);
    return c.json(loginOptions(deps));
  });

  app.post("/api/admin/login/verify", async (c) => {
    rateLimit(deps, RULES.adminLogin, `admin-login:${c.get("ip")}`);
    const body = await jsonBody(c, credentialSchema);
    const { ctx, passkey } = loginVerify(deps, c, { credential: body.credential as never, ip: c.get("ip") }, lockAlarm(c));
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "login", text: `Вход в админку: ${ctx.role === "owner" ? "владелец" : "поддержка"} #${ctx.userId}, passkey «${passkey.label ?? `#${passkey.id}`}»` });
    return c.json(adminSessionView(deps, ctx));
  });

  app.post("/api/admin/login/recovery", async (c) => {
    rateLimit(deps, RULES.adminLogin, `admin-login:${c.get("ip")}`);
    const body = await jsonBody(c, z.object({ code: z.string().max(40) }));
    const r = loginRecovery(deps, c, { code: body.code, ip: c.get("ip") }, lockAlarm(c));
    c.set("ownerNotified", true);
    // the token travels in the fragment: no access log, proxy or link preview ever sees it (24 §4.13)
    const close = `${baseUrl(deps)}/security/close-admin#${r.closeToken}`;
    notifyLater(deps, {
      kind: "alarm",
      alarm: true,
      text: [
        "Вход в админку по коду восстановления",
        `Карантин до ${new Date(r.quarantineUntil).toISOString().slice(0, 16)} UTC: выдача, потолки и смена passkey закрыты. Осталось кодов: ${r.codesLeft}.`,
        `Если это были не вы — закройте админку: ${close}`,
      ].join("\n"),
    });
    return c.json(adminSessionView(deps, r.ctx));
  });

  app.post("/api/admin/logout", (c) => {
    endAdminSession(deps, c, c.get("admin"));
    return c.json({ ok: true });
  });

  app.get("/api/admin/session", (c) => c.json(adminSessionView(deps, requireStaff(c))));

  // one new passkey in a recovery session (the owner lost his keys): allowed during the quarantine, once
  app.post("/api/admin/recovery/passkey/options", (c) => c.json(recoveryPasskeyOptions(deps, requireStaff(c))));

  app.post("/api/admin/recovery/passkey/register", async (c) => {
    const admin = requireStaff(c);
    const body = await jsonBody(c, z.object({ credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const pk = recoveryPasskeyRegister(deps, admin, { credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "passkey", alarm: true, text: `Добавлен passkey владельца в сессии по коду восстановления: «${pk.label ?? `#${pk.id}`}»` });
    return c.json(ownerView(deps, admin.userId));
  });

  // ── first setup and helper invitations: on the site host, with the cabinet (Telegram) session ──
  app.get("/api/admin/setup", (c) => {
    const userId = requireFullSession(c);
    const s = adminState(deps);
    const now = deps.now();
    return c.json({
      telegramAdmin: isTelegramAdmin(deps, userId),
      ownerExists: ownerId(deps) != null,
      isOwner: ownerId(deps) === userId,
      role: staffRole(deps, userId),
      adminUrl: `${adminBase(deps)}/admin`,
      quarantineUntil: s.quarantine_until && s.quarantine_until > now ? new Date(s.quarantine_until).toISOString() : null,
      closed: Boolean(s.closed_at),
      rp: { id: relyingParty(deps.config).id },
    });
  });

  app.post("/api/admin/owner/bootstrap/options", async (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.adminWrite, `admin:${userId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100) }));
    return c.json(bootstrapOptions(deps, { token: body.token, userId, sessionId: c.get("sessionId") }));
  });

  app.post("/api/admin/owner/bootstrap/register", async (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.adminWrite, `admin:${userId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100), credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const { pk, recoveryCodes } = bootstrapRegister(deps, { token: body.token, userId, sessionId: c.get("sessionId"), credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, {
      kind: "passkey",
      text: `Добавлен passkey владельца (первая настройка): «${pk.label ?? `#${pk.id}`}»${pk.backed_up ? ", синхронизируемый" : ", привязан к устройству"}${recoveryCodes ? `\nВыданы ${recoveryCodes.length} кодов восстановления (показаны один раз)` : ""}`,
    });
    return c.json({ ...ownerView(deps, userId), recoveryCodes } satisfies AdminBootstrapResult);
  });

  app.post("/api/admin/staff/invite/options", async (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.adminWrite, `admin:${userId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100) }));
    return c.json(inviteOptions(deps, { token: body.token, userId, sessionId: c.get("sessionId") }));
  });

  app.post("/api/admin/staff/invite/register", async (c) => {
    const userId = requireFullSession(c);
    rateLimit(deps, RULES.adminWrite, `admin:${userId}`);
    const body = await jsonBody(c, z.object({ token: z.string().min(20).max(100), credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const pk = inviteRegister(deps, { token: body.token, userId, sessionId: c.get("sessionId"), credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "passkey", text: `Помощник #${userId} получил роль «поддержка» и passkey «${pk.label ?? `#${pk.id}`}»` });
    return c.json({ ok: true, role: "support", adminUrl: `${adminBase(deps)}/admin` });
  });

  // ── overview ───────────────────────────────────────────────────────────────
  app.get("/api/admin/stats", (c) => {
    requireStaff(c);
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

  // users: e-mail masked for every role (24 §4.1); a search is a sensitive read and is journaled
  app.get("/api/admin/users", (c) => {
    const admin = requireStaff(c);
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
    if (q) audit(deps, "admin.users_searched", { actor: admin.userId, ip: c.get("ip"), meta: { role: admin.role, results: rows.length } });
    return c.json(
      rows.map(
        (r): AdminUserRow => ({
          id: r.id,
          displayName: r.display_name,
          createdAt: new Date(r.created_at).toISOString(),
          telegram: r.telegram,
          email: r.email ? maskEmail(r.email) : null,
          entitlement: entitlementView(deps, r.id),
          devices: r.devices,
        }),
      ),
    );
  });

  // «Показать почту»: the full address, journaled (24 §4.1, §4.9)
  app.get("/api/admin/users/:id/email", (c) => {
    const admin = requireStaff(c);
    const id = idParam(c);
    const row = deps.db.prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'email' ORDER BY id LIMIT 1").get(id) as { provider_uid: string } | undefined;
    if (!row) throw new HttpError(404, "not_found");
    audit(deps, "admin.email_revealed", { actor: admin.userId, target: id, ip: c.get("ip"), meta: { role: admin.role } });
    return c.json({ email: row.provider_uid });
  });

  app.get("/api/admin/payments", (c) => {
    requireStaff(c);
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
      refunded_at: number | null;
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
          refundedAt: iso(p.refunded_at),
        }),
      ),
    );
  });

  // ── codes (masked) ─────────────────────────────────────────────────────────
  app.get("/api/admin/keys", (c) => {
    requireStaff(c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db
      .prepare(`SELECT k.*, b.status AS batch_status FROM license_keys k LEFT JOIN grant_batches b ON b.id = k.batch_id ORDER BY k.id DESC LIMIT ? OFFSET ?`)
      .all(limit, offset) as Array<CodeRow & { batch_status: AdminKeyRow["batchStatus"] }>;
    return c.json(rows.map(codeView));
  });

  // ── the owner, his passkeys, recovery codes, helpers, admin sessions ────────
  app.get("/api/admin/owner", (c) => c.json(ownerView(deps, requireStaff(c).userId)));

  app.post("/api/admin/passkeys", async (c) => {
    const body = await jsonBody(c, z.object({ label: z.string().trim().max(40).nullish() }));
    return c.json(op(c, "passkey.add", { label: body.label || null }));
  });

  // registers the key a confirmed passkey.add operation allows (bound to that op and this admin session)
  app.post("/api/admin/passkeys/register", async (c) => {
    const admin = requireOwner(c);
    rateLimit(deps, RULES.adminWrite, `admin:${admin.userId}`);
    const body = await jsonBody(c, z.object({ opId: z.number().int().positive(), credential: z.record(z.string(), z.unknown()), label: z.string().max(60).nullish() }));
    const pk = passkeyAddRegister(deps, { opId: body.opId, userId: admin.userId, sessionId: admin.sessionId, credential: body.credential as never, label: body.label, ip: c.get("ip") });
    c.set("ownerNotified", true);
    notifyLater(deps, { kind: "passkey", text: `Добавлен passkey владельца: «${pk.label ?? `#${pk.id}`}»` });
    return c.json(ownerView(deps, admin.userId));
  });

  app.delete("/api/admin/passkeys/:id", (c) => c.json(op(c, "passkey.remove", { passkeyId: idParam(c) })));

  app.post("/api/admin/recovery-codes", (c) => c.json(op(c, "recovery.regenerate", { count: 10, revokesUnused: true })));

  app.get("/api/admin/staff", (c) => {
    requireOwner(c);
    return c.json(listStaff(deps));
  });

  app.post("/api/admin/staff/support", async (c) => {
    const body = await jsonBody(c, z.object({ userId: z.number().int().positive() }));
    const user = deps.db.prepare("SELECT id, display_name FROM users WHERE id = ?").get(body.userId) as { id: number; display_name: string } | undefined;
    if (!user) throw new HttpError(404, "not_found");
    if (staffRole(deps, user.id) === "owner") throw new HttpError(409, "op_invalid");
    return c.json(op(c, "staff.invite", { userId: user.id, displayName: user.display_name, role: "support" }));
  });

  app.delete("/api/admin/staff/:userId", (c) => {
    const userId = idParam(c, "userId");
    if (staffRole(deps, userId) !== "support") throw new HttpError(404, "not_found");
    return c.json(op(c, "staff.revoke", { userId, role: "support" }));
  });

  app.post("/api/admin/sessions/revoke", (c) => {
    const admin = requireOwner(c);
    const others = (deps.db.prepare("SELECT COUNT(*) AS n FROM admin_sessions WHERE revoked_at IS NULL AND id <> ?").get(admin.sessionId) as { n: number }).n;
    return c.json(op(c, "sessions.revoke", { keep: "this session", others }));
  });

  // ── issuing (24 §4.5) ──────────────────────────────────────────────────────
  // a dry run: computes the cost and the caps, writes nothing (not an operation)
  app.post("/api/admin/grants/preview", async (c) => {
    requireOwner(c);
    return c.json(previewGrant(deps, await jsonBody(c, z.unknown())));
  });

  app.post("/api/admin/grants", async (c) => {
    const admin = requireOwner(c);
    requireOwnerPasskeys(deps, admin.userId);
    const params = normalizeGrantParams(await jsonBody(c, z.unknown()));
    const report = assertCaps(deps, params);
    const redeemBy = new Date(deps.now() + params.redeemWithinDays * DAY_MS).toISOString();
    return c.json(op(c, "grant.create", { params, redeemBy, reserve: report.reserve, costCents: report.costCents }));
  });

  app.get("/api/admin/grants", (c) => {
    requireStaff(c);
    return c.json(listBatches(deps));
  });

  app.get("/api/admin/grants/:id", (c) => {
    requireStaff(c);
    const b = getBatch(deps, idParam(c));
    if (!b) throw new HttpError(404, "not_found");
    return c.json({ batch: batchView(deps, b), codes: batchCodes(deps, b.id) } satisfies AdminBatchDetail);
  });

  app.post("/api/admin/grants/:id/approve", (c) => {
    requireOwner(c);
    const batch = assertApprovable(deps, idParam(c));
    return c.json(op(c, "grant.approve", approvalRecord(batch)));
  });

  app.post("/api/admin/grants/:id/pause", (c) => {
    requireOwner(c);
    const b = getBatch(deps, idParam(c));
    if (!b) throw new HttpError(404, "not_found");
    if (b.status !== "active") throw new HttpError(409, "batch_not_pending");
    return c.json(op(c, "grant.pause", pauseRecord(b)));
  });

  // resuming re-opens activations — after a system pause (failures, velocity) too: never without a passkey
  app.post("/api/admin/grants/:id/resume", (c) => {
    requireOwner(c);
    const b = getBatch(deps, idParam(c));
    if (!b) throw new HttpError(404, "not_found");
    if (b.status !== "paused" || b.redeem_by <= deps.now()) throw new HttpError(409, "batch_not_pending");
    return c.json(op(c, "grant.resume", resumeRecord(b)));
  });

  app.post("/api/admin/grants/:id/revoke", async (c) => {
    requireOwner(c);
    const id = idParam(c);
    const body = await jsonBody(c, revokeSchema);
    const b = getBatch(deps, id);
    if (!b) throw new HttpError(404, "not_found");
    if (b.status === "revoked" && body.mode === "unredeemed") throw new HttpError(409, "batch_not_pending");
    return c.json(op(c, "grant.revoke", { batchId: id, series: b.series, mode: body.mode, reason: body.reason ?? null }));
  });

  app.post("/api/admin/codes/:id/revoke", async (c) => {
    requireOwner(c);
    const id = idParam(c);
    const body = await jsonBody(c, revokeSchema);
    const code = getCode(deps, id);
    if (!code) throw new HttpError(404, "not_found");
    return c.json(op(c, "code.revoke", { codeId: id, code: maskLicenceKey(code.code_last4), batchId: code.batch_id, mode: body.mode, reason: body.reason ?? null }));
  });

  // «перепривязать компьютер» frees the device slot of an anonymous code: a new machine can activate it
  app.post("/api/admin/codes/:id/rebind", (c) => {
    requireOwner(c);
    const code = getCode(deps, idParam(c));
    if (!code || !code.redeemed_by) throw new HttpError(404, "not_found");
    if (deps.db.prepare("SELECT 1 FROM identities WHERE user_id = ? LIMIT 1").get(code.redeemed_by)) throw new HttpError(409, "op_invalid");
    return c.json(op(c, "code.rebind", rebindRecord(deps, code)));
  });

  // «Я не в России — проверить» (23 §2.5 (з)): the owner confirms the country (the checkout opens) or refuses
  app.post("/api/admin/region-reviews/:id/resolve", async (c) => {
    requireOwner(c);
    const id = idParam(c);
    const body = await jsonBody(c, z.object({ outcome: z.enum(["cleared", "refused"]), country: z.string().max(4).nullable().optional() }));
    return c.json(op(c, "region.resolve", regionResolveRecord(deps, id, body.outcome, body.country ?? null)));
  });

  // a member's refund request (24 §2.8, domain/refunds.ts): refused, or refunded at a checkout whose refund event never
  // closes it — the operation then ends the purchase's access as that event would have
  app.post("/api/admin/refund-requests/:id/resolve", async (c) => {
    requireOwner(c);
    const id = idParam(c);
    const body = await jsonBody(c, z.object({ outcome: z.enum(["refunded", "refused"]) }));
    return c.json(op(c, "refund.resolve", refundResolveRecord(deps, id, body.outcome)));
  });

  // ── the owner's decisions for the gateway (contract v1 §3, domain/owner-decisions.ts) ──
  // the gateway's snapshot of what waits, each item's last decision and the decisions made; a helper reads it
  // too, and since it names accounts on a moderation hold, a helper's read is journaled
  app.get("/api/admin/owner-decisions", (c) => {
    const admin = requireStaff(c);
    const view = ownerDecisionsView(deps);
    if (admin.role !== "owner") audit(deps, "admin.decisions_read", { actor: admin.userId, ip: c.get("ip"), meta: { items: view.items.length } });
    return c.json(view satisfies AdminOwnerDecisionsView);
  });

  // one decision = one operation with its own fresh passkey assertion; the record names the item as the snapshot shows it
  app.post("/api/admin/owner-decisions", async (c) => {
    requireOwner(c);
    const body = await jsonBody(c, z.object({ kind: z.enum(DECISION_KINDS as [OwnerDecisionKind, ...OwnerDecisionKind[]]), ref: z.string().max(160), note: z.string().max(2000).nullish() }));
    return c.json(op(c, `decision.${body.kind}`, decisionRecord(deps, { decision: body.kind, ref: body.ref, note: body.note })));
  });

  app.get("/api/admin/bot-contacts", (c) => {
    requireOwner(c);
    const rows = deps.db.prepare("SELECT tg_id, username, last_seen_at FROM bot_contacts ORDER BY last_seen_at DESC LIMIT 200").all() as Array<{
      tg_id: string;
      username: string | null;
      last_seen_at: number;
    }>;
    return c.json(rows.map((r): AdminBotContact => ({ tgId: r.tg_id, username: r.username, lastSeenAt: new Date(r.last_seen_at).toISOString() })));
  });

  // ── caps (24 §4.4) ─────────────────────────────────────────────────────────
  app.get("/api/admin/limits", (c) => {
    requireStaff(c);
    return c.json(limitsView(deps));
  });

  app.post("/api/admin/limits/changes", async (c) => {
    requireOwner(c);
    const body = await jsonBody(c, z.object({ name: z.string().max(40), value: z.number() }));
    const ch = checkLimitChange(deps, body.name, body.value);
    return c.json(op(c, "limits.change", { name: ch.name, from: ch.from, to: ch.to }));
  });

  app.post("/api/admin/limits/changes/:id/cancel", (c) => {
    requireOwner(c);
    const ch = deps.db.prepare("SELECT * FROM limit_changes WHERE id = ?").get(idParam(c)) as LimitChangeRow | undefined;
    if (!ch) throw new HttpError(404, "not_found");
    if (ch.applied_at || ch.cancelled_at) throw new HttpError(409, "op_invalid");
    return c.json(op(c, "limits.cancel", limitCancelRecord(ch)));
  });

  // ── the passkey confirmation: execute exactly the signed record ────────────
  app.post("/api/admin/ops/:id/confirm", async (c) => {
    const admin = requireOwner(c);
    rateLimit(deps, RULES.adminWrite, `admin:${admin.userId}`);
    const body = await jsonBody(c, credentialSchema);
    const row = confirmOp(deps, { opId: idParam(c), userId: admin.userId, sessionId: admin.sessionId, credential: body.credential as never, ip: c.get("ip") }, lockAlarm(c));
    try {
      const result = await executeOp(deps, row, admin, c.get("ip"));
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
    requireStaff(c);
    const { limit, offset } = queryParams(c, page);
    const rows = deps.db.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset) as AuditRow[];
    return c.json(rows.map((r): AdminAuditRow => ({ id: r.id, at: new Date(r.at).toISOString(), actor: r.actor ?? "system", action: r.action, target: r.target, meta: r.meta_json, hash: r.hash ?? "" })));
  });

  // monthly segments (24 §4.9): which months exist, which are closed with their own anchor
  app.get("/api/admin/audit/segments", (c) => {
    requireStaff(c);
    return c.json(auditSegments(deps).map((s) => ({ segment: s.segment, rows: s.rows, firstId: s.firstId, lastId: s.lastId, lastHash: s.lastHash, closedAt: iso(s.closedAt) })));
  });

  // the chain for scripts/audit-verify.ts on the owner's computer (JSON lines): everything kept, or one monthly
  // segment (?segment=2026-11) whose first row links to the close anchor of the month before
  app.get("/api/admin/audit/export", (c) => {
    const admin = requireOwner(c);
    const segment = c.req.query("segment");
    if (segment !== undefined && !/^\d{4}-\d{2}$/.test(segment)) throw new HttpError(400, "validation");
    // journaled first, so the export ends with its own row and matches the anchor this request sends
    const count = () => (segment ? (deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE segment = ?").get(segment) as { n: number }).n : (deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n);
    const before = count();
    audit(deps, "audit.exported", { actor: admin.userId, ip: c.get("ip"), meta: { rows: before + 1, segment: segment ?? null } });
    const rows = (segment ? deps.db.prepare("SELECT * FROM audit_log WHERE segment = ? ORDER BY id").all(segment) : deps.db.prepare("SELECT * FROM audit_log ORDER BY id").all()) as AuditRow[];
    const stamp = segment ?? new Date(deps.now()).toISOString().slice(0, 10);
    return c.body(rows.map((r) => JSON.stringify(r)).join("\n") + "\n", 200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="gargona-audit-${stamp}.jsonl"`,
    });
  });

  // ── the app's server switches (note 22 §4.9): YouTube functions, minimum version, Telegram data for Claude ──
  app.get("/api/admin/app-flags", (c) => {
    requireStaff(c);
    return c.json(readAppFlags(deps) satisfies AppFlags);
  });

  app.patch("/api/admin/app-flags", async (c) => {
    requireOwner(c);
    const body = await jsonBody(c, flagsSchema);
    return c.json(op(c, "flags.set", { ...body, current: readAppFlags(deps) }));
  });

  // ── waitlist and price survey (E8.7, R0.2) ───────────────────────────────────
  app.get("/api/admin/waitlist", (c) => {
    requireStaff(c);
    return c.json(waitlistSummary(deps) satisfies AdminWaitlistSummary);
  });

  // an export of personal data: owner only, journaled (24 §4.9)
  app.get("/api/admin/waitlist/export", (c) => {
    const admin = requireOwner(c);
    const kind = c.req.query("kind") === "survey" ? "survey" : "entries";
    const body = kind === "survey" ? surveyCsv(deps) : waitlistCsv(deps);
    audit(deps, "waitlist.exported", { actor: admin.userId, ip: c.get("ip"), meta: { kind } });
    const stamp = new Date(deps.now()).toISOString().slice(0, 10);
    return c.body(body, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gargona-${kind === "survey" ? "price-survey" : "waitlist"}-${stamp}.csv"`,
    });
  });

  // the cookie-less visit counter (E19.8): days × pages × sources, nothing about visitors
  app.get("/api/admin/visits", (c) => {
    requireStaff(c);
    const days = Math.min(365, Math.max(1, Number(c.req.query("days") ?? 30) || 30));
    return c.json(visitsSummary(deps, days));
  });

  app.get("/api/admin/webhooks", (c) => {
    requireStaff(c);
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

  // a provider notification body carries e-mails and Telegram ids: owner only, journaled; never for «support»
  app.get("/api/admin/webhooks/:id/raw", (c) => {
    const admin = requireOwner(c);
    const id = idParam(c);
    const row = deps.db.prepare("SELECT raw_body FROM webhook_events WHERE id = ?").get(id) as { raw_body: string | null } | undefined;
    if (!row) throw new HttpError(404, "not_found");
    audit(deps, "webhook.raw_viewed", { actor: admin.userId, target: id, ip: c.get("ip") });
    return c.json({ rawBody: row.raw_body });
  });

  // ── cancel a pending cap raise from the owner's letter (public: cancelling only lowers risk) ──
  // The letter links to /limits/cancel#<token>: the token sits in the fragment, so no access log, proxy or
  // link preview ever sees it (24 §4.13 «секретов в адресах нет»). A same-origin script moves it into the
  // form and strips it from the address bar; the token reaches the server only in the POST body.
  app.get("/limits/cancel", (c) =>
    c.html(
      tokenPage(
        "потолок",
        `<p id="state">Отменить ожидающее повышение потолка? Отмена только снижает риск.</p>
<form id="tokenform" method="post" action="/limits/cancel" hidden><input type="hidden" name="token" id="token"><button type="submit">Отменить повышение</button></form>
<noscript><p>Для отмены нужен JavaScript: ключ ссылки не передаётся в адресе.</p></noscript>`,
        "/limits/cancel.js",
      ),
    ),
  );

  app.get("/limits/cancel.js", (c) => c.body(TOKEN_FORM_JS, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }));

  app.post("/limits/cancel", async (c) => {
    sameOriginForm(deps, c);
    const token = await formToken(c);
    const row = token ? (deps.db.prepare("SELECT cancelled_at, applied_at FROM limit_changes WHERE cancel_hash = ?").get(sha256Hex(token)) as { cancelled_at: number | null; applied_at: number | null } | undefined) : undefined;
    if (!token || !row) return c.html(tokenPage("потолок", "<p>Ссылка недействительна.</p>"), 404);
    if (row.cancelled_at) return c.html(tokenPage("потолок", "<p>Это повышение уже отменено.</p>"));
    if (row.applied_at) return c.html(tokenPage("потолок", "<p>Это повышение уже вступило в силу. Понизить потолок можно в админке, это действует сразу.</p>"));
    const ch = cancelLimitChange(deps, { token });
    notifyLater(deps, { kind: "limits", text: `Повышение потолка ${ch.name} до ${ch.new_value} отменено по ссылке из письма` });
    return c.html(tokenPage("потолок", `<p>Повышение потолка <b>${escapeHtml(ch.name)}</b> до ${ch.new_value} отменено.</p>`));
  });

  // ── «Это не я — закрыть админку» from the recovery alarm (public: closing only lowers risk, К0b criterion 3) ──
  app.get("/security/close-admin", (c) =>
    c.html(
      tokenPage(
        "админка",
        `<p id="state">Закрыть админку? Все сессии админки завершатся, оставшиеся коды восстановления и ключ, добавленный по коду, будут отозваны. Открыть админку снова можно только новой первой настройкой с сервера (npm run owner:bootstrap).</p>
<form id="tokenform" method="post" action="/security/close-admin" hidden><input type="hidden" name="token" id="token"><button type="submit">Это не я — закрыть админку</button></form>
<noscript><p>Нужен JavaScript: ключ ссылки не передаётся в адресе.</p></noscript>`,
        "/security/close-admin.js",
      ),
    ),
  );

  app.get("/security/close-admin.js", (c) => c.body(TOKEN_FORM_JS, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }));

  app.post("/security/close-admin", async (c) => {
    sameOriginForm(deps, c);
    const token = await formToken(c);
    const state = token ? closeTokenState(deps, token) : "invalid";
    if (!token || state === "invalid") return c.html(tokenPage("админка", "<p>Ссылка недействительна.</p>"), 404);
    if (state === "used") return c.html(tokenPage("админка", "<p>Админка уже закрыта по этой ссылке.</p>"));
    const r = closeAdminByToken(deps, token);
    notifyLater(deps, {
      kind: "alarm",
      alarm: true,
      text: `Админка закрыта по ссылке «Это не я»: завершено сессий ${r.sessions}, отозвано кодов восстановления ${r.codes}, ключей ${r.passkeys}. Открыть снова — npm run owner:bootstrap на сервере.`,
    });
    return c.html(tokenPage("админка", "<p>Админка закрыта. Сессии завершены, коды восстановления отозваны. Чтобы открыть её снова, выполните на сервере <code>npm run owner:bootstrap</code>.</p>"));
  });
}

function sameOriginForm(deps: Deps, c: Context<AppEnv>): void {
  const site = c.req.header("sec-fetch-site");
  const origin = c.req.header("origin");
  if ((site && site !== "same-origin") || (origin && origin !== deps.config.publicOrigin)) throw new HttpError(403, "csrf");
}

async function formToken(c: Context<AppEnv>): Promise<string | null> {
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  return typeof form.token === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(form.token) ? form.token : null;
}

/** Moves a one-time token from the fragment into the form and out of the address bar (served from 'self': CSP). */
const TOKEN_FORM_JS = `(function () {
  var token = location.hash.slice(1);
  try { history.replaceState(null, "", location.pathname); } catch (e) {}
  var state = document.getElementById("state");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) { state.textContent = "Ссылка недействительна: откройте её из письма ещё раз."; return; }
  document.getElementById("token").value = token;
  document.getElementById("tokenform").hidden = false;
})();
`;

function tokenPage(title: string, body: string, script: string | null = null): string {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gargona · ${escapeHtml(title)}</title>${script ? `<script src="${script}" defer></script>` : ""}</head><body>${body}</body></html>`;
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
async function executeOp(deps: Deps, row: AdminOpRow, admin: AdminCtx, ip: string): Promise<{ ref: string | null; body: AdminOpResult }> {
  const p = JSON.parse(row.payload) as Record<string, unknown>;
  const op = opView(row);
  const actor = admin.userId;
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
    case "grant.pause": {
      const b = getBatch(deps, Number(p.batchId));
      if (!b) throw new HttpError(404, "not_found");
      assertSameRecord(p, pauseRecord(b));
      const paused = pauseBatch(deps, b.id, actor, "owner", ip);
      await notifyOwner(deps, { kind: "batch", text: `Партия #${paused.id} «${paused.series}» поставлена на паузу владельцем` });
      return { ref: `batch:${paused.id}`, body: { op, batch: batchView(deps, paused) } };
    }
    case "grant.resume": {
      const b = getBatch(deps, Number(p.batchId));
      if (!b) throw new HttpError(404, "not_found");
      if (b.redeem_by <= deps.now()) throw new HttpError(409, "batch_not_pending");
      assertSameRecord(p, resumeRecord(b));
      const resumed = resumeBatch(deps, b.id, actor, ip);
      await notifyOwner(deps, { kind: "batch", text: `Партия #${resumed.id} «${resumed.series}» снята с паузы (была: ${b.pause_reason ?? "—"})` });
      return { ref: `batch:${resumed.id}`, body: { op, batch: batchView(deps, resumed) } };
    }
    case "grant.revoke": {
      const res = revokeBatch(deps, { batchId: Number(p.batchId), mode: p.mode as RevokeMode, reason: (p.reason as string | null) ?? null, actor, opId: row.id, ip });
      await notifyOwner(deps, {
        kind: "revoke",
        text:
          p.mode === "end_access"
            ? `Партия #${res.batch.id} «${res.batch.series}» отозвана с окончанием доступа: закрыто ${res.ended.length} периодов`
            : `Партия #${res.batch.id} «${res.batch.series}» ${res.batch.approved_at ? "отозвана" : "отклонена"}: ${res.codes} неактивированных кодов больше не работают`,
      });
      await tellEnded(deps, res.ended);
      return { ref: `batch:${res.batch.id}`, body: { op, batch: batchView(deps, res.batch) } };
    }
    case "code.revoke": {
      const res = revokeCode(deps, { codeId: Number(p.codeId), mode: p.mode as RevokeMode, reason: (p.reason as string | null) ?? null, actor, opId: row.id, ip });
      await notifyOwner(deps, {
        kind: "revoke",
        text:
          p.mode === "end_access"
            ? `Код ${maskLicenceKey(res.code.code_last4)} (партия #${res.code.batch_id}) отозван с окончанием доступа: закрыто ${res.ended.length} периодов`
            : `Код ${maskLicenceKey(res.code.code_last4)} (партия #${res.code.batch_id}) отозван: больше не активируется`,
      });
      await tellEnded(deps, res.ended);
      return { ref: `code:${res.code.id}`, body: { op } };
    }
    case "code.rebind": {
      const code = getCode(deps, Number(p.codeId));
      if (!code) throw new HttpError(404, "not_found");
      assertSameRecord(p, rebindRecord(deps, code));
      const res = rebindCode(deps, { codeId: code.id, actor, ip });
      await notifyOwner(deps, { kind: "revoke", text: `Код ${maskLicenceKey(code.code_last4)}: компьютер перепривязан (отключено устройств: ${res.devices})` });
      return { ref: `code:${code.id}`, body: { op, count: res.devices } };
    }
    case "limits.change": {
      const res = executeLimitChange(deps, { name: p.name as never, from: Number(p.from), to: Number(p.to), opId: row.id, actor });
      // the token travels in the fragment: no access log, proxy or link preview ever sees it (24 §4.13)
      const cancel = res.cancelToken ? `${baseUrl(deps)}/limits/cancel#${res.cancelToken}` : null;
      const superseded = res.superseded.map((x) => `\nОтменено ожидавшее повышение до ${x.new_value} (изменение #${x.id}).`).join("");
      await notifyOwner(deps, {
        kind: "limits",
        alarm: res.delayed,
        text: res.delayed
          ? `Запрошено повышение потолка ${res.change.name}: ${res.change.old_value} → ${res.change.new_value}. Вступит в силу через 48 часов (${new Date(res.change.effective_at).toISOString().slice(0, 16)} UTC).\nОтменить: ${cancel}`
          : `Потолок ${res.change.name}: ${res.change.old_value} → ${res.change.new_value} (сразу)${superseded}`,
      });
      return { ref: `limit_change:${res.change.id}`, body: { op, effectiveAt: new Date(res.change.effective_at).toISOString() } };
    }
    case "limits.cancel": {
      const ch = deps.db.prepare("SELECT * FROM limit_changes WHERE id = ?").get(Number(p.changeId)) as LimitChangeRow | undefined;
      if (!ch) throw new HttpError(404, "not_found");
      assertSameRecord(p, limitCancelRecord(ch));
      const done = cancelLimitChange(deps, { id: ch.id, actor });
      await notifyOwner(deps, { kind: "limits", text: `Повышение потолка ${done.name} до ${done.new_value} отменено в админке` });
      return { ref: `limit_change:${ch.id}`, body: { op } };
    }
    case "flags.set": {
      const { current: _current, ...patch } = p;
      const flags = setAppFlags(deps, flagsSchema.parse(patch), actor);
      await notifyOwner(deps, { kind: "flags", text: `Переключатели приложения: YouTube ${flags.youtube ? "вкл" : "выкл"}, минимальная версия ${flags.minVersion ?? "—"}, данные Telegram для Claude ${flags.telegramAi ? "вкл" : "выкл"}` });
      return { ref: "app_flags", body: { op, flags } };
    }
    case "passkey.add":
      return { ref: null, body: { op, creation: passkeyAddOptions(deps, row) } };
    case "passkey.remove": {
      removePasskey(deps, { userId: actor, passkeyId: Number(p.passkeyId), opId: row.id });
      await notifyOwner(deps, { kind: "passkey", text: `Удалён passkey владельца #${Number(p.passkeyId)}` });
      return { ref: `passkey:${Number(p.passkeyId)}`, body: { op } };
    }
    case "recovery.regenerate": {
      const codes = deps.db.transaction(() => issueRecoveryCodes(deps, actor, actor, "op")).immediate();
      await notifyOwner(deps, { kind: "passkey", alarm: true, text: `Выданы новые коды восстановления (${codes.length}); прежние неиспользованные отозваны` });
      return { ref: `recovery:${actor}`, body: { op, recoveryCodes: codes } };
    }
    case "staff.invite": {
      const inv = createInvite(deps, { userId: Number(p.userId), opId: row.id, actor });
      await notifyOwner(deps, { kind: "passkey", text: `Приглашение в роль «поддержка» для #${Number(p.userId)}: ссылка живёт 10 минут` });
      return { ref: `user:${Number(p.userId)}`, body: { op, inviteUrl: `${baseUrl(deps)}/admin#invite=${inv.token}` } };
    }
    case "staff.revoke": {
      const res = revokeStaff(deps, { userId: Number(p.userId), actor, opId: row.id });
      await notifyOwner(deps, { kind: "passkey", text: `Роль «поддержка» у #${Number(p.userId)} снята: ключей ${res.passkeys}, сессий ${res.sessions}` });
      return { ref: `user:${Number(p.userId)}`, body: { op, count: res.sessions } };
    }
    case "region.resolve": {
      const outcome = p.outcome as RegionOutcome;
      const country = (p.country as string | null) ?? null;
      assertSameRecord(p, regionResolveRecord(deps, Number(p.reviewId), outcome, country));
      const res = resolveRegionReview(deps, { reviewId: Number(p.reviewId), outcome, country, actor, opId: row.id, ip });
      await notifyOwner(deps, {
        kind: "region",
        text: `Заявка «Я не в России» №${Number(p.reviewId)} (аккаунт #${res.userId}): ${outcome === "cleared" ? `страна ${country}, касса для него открыта` : "отклонена"}`,
      });
      return { ref: `region_review:${Number(p.reviewId)}`, body: { op } };
    }
    case "refund.resolve": {
      const outcome = p.outcome as RefundOutcome;
      assertSameRecord(p, refundResolveRecord(deps, Number(p.requestId), outcome));
      const r = refundRequestOf(deps, Number(p.requestId));
      const amount = `${(r.amountMinor / 100).toFixed(2)} ${r.currency}`;
      if (outcome === "refused") {
        refuseRefundRequest(deps, r.id);
        if (r.userId) notifyMemberLater(deps, r.userId, { kind: "refund_refused", amount: r.currency === "USD" ? `$${(r.amountMinor / 100).toFixed(2)}` : amount });
      } else if (r.kind === "founders") {
        refundFoundersSeat(deps, { provider: r.provider, paymentRef: r.paymentRef, actor: `owner:${actor}` });
        // a seat that already ended still gets its journal line and its request closed
        markPaymentRefunded(deps, r.paymentId);
      } else {
        refundSubscriptionPayment(deps, { paymentId: r.paymentId, actor: `owner:${actor}` });
      }
      audit(deps, "refund.resolved", { actor, target: r.id, ip, meta: { op: row.id, outcome, payment: r.paymentId, user: r.userId, kind: r.kind } });
      await notifyOwner(deps, {
        kind: "refund",
        text: `Возврат №${r.id} (аккаунт #${r.userId ?? "—"}, ${amount}): ${outcome === "refused" ? "отклонён, человеку сообщено" : "отмечен как сделанный в кассе — доступ покупки закрыт"}`,
      });
      return { ref: `refund_request:${r.id}`, body: { op } };
    }
    case "decision.hold_release":
    case "decision.grant_approve":
    case "decision.grant_reject":
    case "decision.false_positive": {
      if (p.decision !== row.kind.slice("decision.".length)) throw new HttpError(409, "op_invalid");
      const d = await executeDecision(deps, { record: p, actor, opId: row.id, ip });
      await notifyOwner(deps, {
        kind: "decision",
        text: `Решение для шлюза №${d.id}: ${DECISION_RU[d.kind]} — ${d.ref} (аккаунт ${d.user_ref}).\nПодписано passkey; шлюз заберёт его в течение минуты, подпись действует 24 часа.`,
      });
      return { ref: `owner_decision:${d.id}`, body: { op, decision: decisionView(deps, d) } };
    }
    case "sessions.revoke": {
      const n = revokeAdminSessions(deps, "op", admin.sessionId);
      audit(deps, "admin.sessions_revoked", { actor, meta: { count: n, op: row.id } });
      await notifyOwner(deps, { kind: "passkey", text: `Завершены все остальные сессии админки: ${n}` });
      return { ref: null, body: { op, count: n } };
    }
    default:
      throw new HttpError(409, "op_invalid");
  }
}
