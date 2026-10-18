/**
 * The admin pages rendered to HTML on the server (test/admin-ssr.test.ts bundles this file with Vite and imports it):
 * a smoke test that every admin screen renders in every locale without a browser and without the API — effects do
 * not run in renderToString, and `fetch` is replaced so a stray call fails loudly instead of reaching anything.
 */
import "../../src/i18n/all.ts";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { I18nProvider } from "../../src/i18n/index.tsx";
import type { Locale } from "../../src/i18n/locales.ts";
import Admin, { Console, Users } from "../../src/pages/Admin.tsx";
import { DecisionsAdmin } from "../../src/pages/admin/Decisions.tsx";
import { FoundersAdmin, type AdminFoundersView, type AdminRefundRequest, type AdminRegionReview } from "../../src/pages/admin/Founders.tsx";
import { Journal } from "../../src/pages/admin/Journal.tsx";
import { Limits } from "../../src/pages/admin/Limits.tsx";
import { OwnerKeys } from "../../src/pages/admin/Owner.tsx";
import { PasskeySheet } from "../../src/pages/admin/PasskeySheet.tsx";
import { AdminElsewhere, AdminLogin, RecoveryCodes, SessionBar, SetupFlow } from "../../src/pages/admin/Session.tsx";
import { Visits } from "../../src/pages/admin/Visits.tsx";
import type { AdminOpCreated, AdminOwnerDecisionRow, AdminOwnerDecisionsView, AdminSessionView, AdminUserRow } from "../../src/shared/api-types.ts";

export const fetchCalls: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  fetchCalls.push(String(input));
  throw new Error(`no network in the admin smoke test: ${String(input)}`);
}) as typeof fetch;

const SESSION: AdminSessionView = {
  userId: 7,
  role: "owner",
  displayName: "Owner",
  via: "recovery",
  createdAt: "2026-10-18T08:00:00.000Z",
  expiresAt: "2026-10-18T20:00:00.000Z",
  idleExpiresAt: "2026-10-18T08:30:00.000Z",
  quarantineUntil: "2026-10-21T08:00:00.000Z",
  canAddRecoveryPasskey: true,
};

const FOUNDERS: AdminFoundersView = {
  status: { mode: "reserve", open: true, closedReason: null, lifetimeLeft: 298, nextLifetimeNumber: 3, prices: { lifetime: 24_900, year: 12_900, currency: "USD", placeholders: true } },
  seats: [
    { series: "lifetime", number: 1, status: "paid", priceMinor: 24_900, currency: "USD", reservedAt: "2026-11-23T10:00:00.000Z", expiresAt: null, paidAt: "2026-11-24T10:00:00.000Z", cloudUntil: "2028-11-24T10:00:00.000Z", userId: 11, provider: "freemius" },
    { series: "lifetime", number: 2, status: "reserved", priceMinor: 24_900, currency: "USD", reservedAt: "2026-11-23T11:00:00.000Z", expiresAt: "2026-11-30T11:00:00.000Z", paidAt: null, cloudUntil: null, userId: 12, provider: null },
  ],
};

const REFUNDS: AdminRefundRequest[] = [
  { id: 7, userId: 21, kind: "founders", amountMinor: 24900, currency: "USD", provider: "freemius", payment: "pay_7", paymentStatus: "paid", createdAt: "2026-11-25T10:00:00.000Z", resolvedAt: null, outcome: null },
  { id: 6, userId: 20, kind: "subscription", amountMinor: 1500, currency: "USD", provider: "cryptopay", payment: "inv_6", paymentStatus: "paid", createdAt: "2026-11-24T10:00:00.000Z", resolvedAt: "2026-11-24T12:00:00.000Z", outcome: "refused" },
];

const REVIEWS: AdminRegionReview[] = [
  { id: 4, userId: 21, declared: "RU", ipCountry: "UZ", createdAt: "2026-11-25T09:00:00.000Z", resolvedAt: null, outcome: null },
  { id: 3, userId: 20, declared: "BY", ipCountry: "BY", createdAt: "2026-11-24T09:00:00.000Z", resolvedAt: "2026-11-24T12:00:00.000Z", outcome: "refused" },
];

const OP: AdminOpCreated = {
  op: {
    id: 9,
    kind: "region.resolve",
    payload: { reviewId: 4, userId: 21, outcome: "cleared", country: "UZ", declared: "RU", profile: "ru_by", ipCountry: "UZ" },
    opHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    expiresAt: "2026-11-25T09:02:00.000Z",
  },
  options: { challenge: "abc", rpId: "localhost", allowCredentials: [], userVerification: "required", timeout: 120_000 },
} as unknown as AdminOpCreated;

const SENT_DECISION: AdminOwnerDecisionRow = {
  id: 5,
  kind: "grant_approve",
  pendingKind: "grant_over_cap",
  ref: "41",
  userRef: "23",
  summary: "Выдача 5000 бонус-кредитов ждёт решения: over a cap",
  note: null,
  createdAt: "2026-11-25T10:00:00.000Z",
  expiresAt: "2026-11-26T10:00:00.000Z",
  state: "sent",
  ackedAt: null,
  reason: null,
};
const REJECTED_DECISION: AdminOwnerDecisionRow = {
  ...SENT_DECISION,
  id: 4,
  kind: "hold_release",
  pendingKind: "csam_hold",
  ref: "22#1764060000000",
  userRef: "22",
  summary: "Аккаунт на удержании: случай CSAM ev_1",
  note: "checked by hand",
  state: "rejected",
  ackedAt: "2026-11-25T09:30:00.000Z",
  reason: "not_pending: csam_hold (hold) no longer waits for the owner",
};
const DECISIONS: AdminOwnerDecisionsView = {
  pendingAt: "2026-11-25T10:01:00.000Z",
  stale: true,
  items: [
    { kind: "csam_hold", ref: "22#1764060000000", userRef: "22", createdAt: "2026-11-25T08:40:00.000Z", summary: "Аккаунт на удержании: случай CSAM ev_1", decisions: ["hold_release"], last: REJECTED_DECISION, open: true },
    { kind: "grant_over_cap", ref: "41", userRef: "23", createdAt: "2026-11-25T09:00:00.000Z", summary: "Выдача 5000 бонус-кредитов ждёт решения: over a cap", decisions: ["grant_approve", "grant_reject"], last: SENT_DECISION, open: false },
    { kind: "moderation_event", ref: "case_9", userRef: "24", createdAt: "2026-11-25T09:10:00.000Z", summary: "Случай csam_suspect (input, правило r1)", decisions: ["false_positive"], last: null, open: true },
  ],
  decisions: [SENT_DECISION, REJECTED_DECISION],
};

const DECISION_OP: AdminOpCreated = {
  op: {
    id: 10,
    kind: "decision.hold_release",
    payload: { decision: "hold_release", pendingKind: "csam_hold", ref: "22#1764060000000", userRef: "22", since: "2026-11-25T08:40:00.000Z", summary: "Аккаунт на удержании: случай CSAM ev_1", ownerNote: null },
    opHash: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
    expiresAt: "2026-11-25T10:02:00.000Z",
  },
  options: { challenge: "def", rpId: "localhost", allowCredentials: [], userVerification: "required", timeout: 120_000 },
} as unknown as AdminOpCreated;

const NO_ACCESS: AdminUserRow["entitlement"] = { state: "none", tier: null, plan: null, source: null, periodEnd: null, validUntil: null, renews: false, cancelAtPeriodEnd: false, daysLeft: 0 };
const USERS: AdminUserRow[] = [
  { id: 31, displayName: "Customer", createdAt: "2026-11-01T10:00:00.000Z", telegram: "@customer", email: "cu••••••@example.com", entitlement: NO_ACCESS, devices: 1 },
  { id: 32, displayName: "Telegram only", createdAt: "2026-11-02T10:00:00.000Z", telegram: "@tg_only", email: null, entitlement: NO_ACCESS, devices: 0 },
];

function wrap(locale: Locale, node: ReactNode): string {
  return renderToString(
    <I18nProvider initial={locale}>
      <MemoryRouter initialEntries={["/admin"]}>{node}</MemoryRouter>
    </I18nProvider>,
  );
}

/** Every admin screen as HTML, by name. */
export function renderAll(locale: Locale): Record<string, string> {
  const noop = () => undefined;
  return {
    admin: wrap(locale, <Admin />),
    console: wrap(locale, <Console role="owner" />),
    consoleSupport: wrap(locale, <Console role="support" />),
    users: wrap(locale, <Users initial={USERS} />),
    founders: wrap(locale, <FoundersAdmin role="owner" initial={{ founders: FOUNDERS, reviews: REVIEWS, refunds: REFUNDS }} />),
    foundersSupport: wrap(locale, <FoundersAdmin role="support" initial={{ founders: FOUNDERS, reviews: REVIEWS, refunds: REFUNDS }} />),
    journal: wrap(locale, <Journal />),
    limits: wrap(locale, <Limits />),
    owner: wrap(locale, <OwnerKeys />),
    visits: wrap(locale, <Visits />),
    login: wrap(locale, <AdminLogin onIn={noop} />),
    elsewhere: wrap(locale, <AdminElsewhere />),
    session: wrap(locale, <SessionBar session={SESSION} onChange={noop} />),
    codes: wrap(locale, <RecoveryCodes codes={["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"]} onDone={noop} />),
    setup: wrap(locale, <SetupFlow kind="bootstrap" token={"t".repeat(40)} />),
    sheet: wrap(locale, <PasskeySheet created={OP} onDone={noop} onClose={noop} />),
    decisions: wrap(locale, <DecisionsAdmin role="owner" initial={DECISIONS} />),
    decisionsSupport: wrap(locale, <DecisionsAdmin role="support" initial={DECISIONS} />),
    decisionsEmpty: wrap(locale, <DecisionsAdmin role="owner" initial={{ pendingAt: null, stale: true, items: [], decisions: [] }} />),
    decisionSheet: wrap(locale, <PasskeySheet created={DECISION_OP} onDone={noop} onClose={noop} />),
  };
}
