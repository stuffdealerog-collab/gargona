/**
 * /admin — the owner console inside the member shell (Obsidian «24 Кабинет, оплата и ключи» §4): summary,
 * issuing (batches with caps that reserve the full value, signed with the owner's passkey — К0a), codes,
 * caps, the owner's passkeys, the hash-chained journal, users, payments, the waitlist with the price survey,
 * provider notifications, the app's server switches (note 22 §4.9) and the cookie-less visit counter (E19.8).
 * К0b: its own frame and session — a passkey sign-in (or a recovery code: quarantine), 12 hours, 30 idle minutes;
 * the API enforces it (403 admin_only, 404 outside the admin network) and every change is a passkey operation.
 * The «support» role sees the reading tabs only. On the site host the page also runs the one-time setup links;
 * with ADMIN_URL the rest of the admin lives on admin.<domain>, and the site host shows the way there.
 */
import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconRefresh } from "../components/member/icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import type {
  AdminKeyRow,
  AdminOpCreated,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWaitlistSummary,
  AdminWebhookRow,
  AdminOpResult,
  AppFlags,
  EntitlementView,
} from "../shared/api-types.ts";
import { ConfirmSheet } from "../components/member/ConfirmSheet.tsx";
import { countryName } from "../shared/countries.ts";
import { Card } from "./app/parts.tsx";
import { entKind } from "./app/model.ts";
import { CodesTable, Grants } from "./admin/Grants.tsx";
import { Journal } from "./admin/Journal.tsx";
import { Limits } from "./admin/Limits.tsx";
import { OwnerKeys } from "./admin/Owner.tsx";
import { DecisionsAdmin } from "./admin/Decisions.tsx";
import { FoundersAdmin } from "./admin/Founders.tsx";
import { AdminElsewhere, AdminLogin, fragmentToken, SessionBar, SetupFlow, useAdminSession } from "./admin/Session.tsx";
import { Visits } from "./admin/Visits.tsx";
import { PasskeySheet } from "./admin/PasskeySheet.tsx";
import "../components/member/segmented.css";
import "./app/member.css";

type Tab = "grants" | "codes" | "limits" | "owner" | "journal" | "users" | "payments" | "founders" | "decisions" | "waitlist" | "visits" | "webhooks" | "app";
/** What a «support» helper sees (24 §4.1): reading only. */
const SUPPORT_TABS = new Set<Tab>(["codes", "limits", "journal", "users", "payments", "founders", "decisions", "waitlist", "visits", "webhooks"]);

export default function Admin() {
  const [bootstrap] = useState(() => fragmentToken("bootstrap"));
  const [invite] = useState(() => fragmentToken("invite"));
  const [state, , setSession] = useAdminSession();
  if (bootstrap) return <SetupFlow kind="bootstrap" token={bootstrap} />;
  if (invite) return <SetupFlow kind="invite" token={invite} />;
  if (state.status === "loading") return <Slit label="…" />;
  if (state.status === "elsewhere") return <AdminElsewhere />;
  if (state.status === "out") return <AdminLogin onIn={(s) => setSession(s)} />;
  return (
    <div className="m-stack">
      <SessionBar session={state.session} onChange={setSession} />
      <Console role={state.session.role} />
    </div>
  );
}

export function Console({ role }: { role: "owner" | "support" }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(role === "owner" ? "grants" : "codes");
  const [stats, setStats] = useState<AdminStats | null>(null);

  useEffect(() => {
    api<AdminStats>("/api/admin/stats").then(setStats, () => undefined);
  }, [tab]);

  const all: Array<[Tab, string]> = [
    ["grants", t("grant.tab")],
    ["codes", t("admin.keys")],
    ["limits", t("limits.tab")],
    ["owner", t("owner.tab")],
    ["journal", t("journal.tab")],
    ["users", t("admin.users")],
    ["payments", t("admin.payments")],
    ["founders", t("adminx.founders.tab")],
    ["decisions", t("adminx.decisions.tab")],
    ["waitlist", t("console.waitlist")],
    ["visits", t("adminx.visits.tab")],
    ["webhooks", t("admin.webhooks")],
    ["app", t("console.app")],
  ];
  const tabs = role === "owner" ? all : all.filter(([id]) => SUPPORT_TABS.has(id));
  const onTabKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const n = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setTab(tabs[n][0]);
    document.getElementById(`admin-tab-${tabs[n][0]}`)?.focus();
  };

  return (
    <div className="m-stack">
      <p className="m-lead">{t("console.lead")}</p>
      {stats && <StatsRow stats={stats} />}
      <div className="m-segmented a-tabs" role="tablist" aria-label={t("admin.title")}>
        {tabs.map(([id, label], i) => (
          <button
            key={id}
            id={`admin-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="admin-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-tab-${tab}`}>
        {tab === "grants" && <Grants />}
        {tab === "codes" && <Codes />}
        {tab === "limits" && <Limits />}
        {tab === "owner" && <OwnerKeys />}
        {tab === "journal" && <Journal />}
        {tab === "users" && <Users />}
        {tab === "payments" && <Payments />}
        {tab === "founders" && <FoundersAdmin role={role} />}
        {tab === "decisions" && <DecisionsAdmin role={role} />}
        {tab === "waitlist" && <WaitlistAdmin />}
        {tab === "visits" && <Visits />}
        {tab === "webhooks" && <Webhooks />}
        {tab === "app" && <AppFlagsAdmin />}
      </div>
    </div>
  );
}

function StatsRow({ stats }: { stats: AdminStats }) {
  const { t, fmt } = useI18n();
  const items: Array<[string, string]> = [
    [t("admin.stat.users"), fmt.number(stats.users)],
    [t("admin.stat.active"), fmt.number(stats.activeEntitlements)],
    [t("admin.stat.payments"), fmt.number(stats.paymentsPaid)],
    [t("admin.stat.devices"), fmt.number(stats.devices)],
    [t("admin.stat.keys"), fmt.number(stats.keysUnused)],
    [t("console.stat.batches"), fmt.number(stats.batchesPending)],
    [t("console.stat.waitlist"), fmt.number(stats.waitlist)],
    ...stats.revenue.map((r): [string, string] => [`${t("admin.col.amount")} · ${r.currency}`, fmt.money(r.amountMinor, r.currency)]),
  ];
  return (
    <dl className="a-stats">
      {items.map(([label, value]) => (
        <div key={label} className="a-stat">
          <dt>{label}</dt>
          <dd className="num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** `initial`: rows to show before (or instead of) the first load — the server-side smoke test renders with them. */
function useList<T>(url: string, initial?: T[]) {
  const [rows, setRows] = useState<T[] | null>(initial ?? null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(() => api<T[]>(url).then(setRows, setError), [url]);
  useEffect(() => {
    if (!initial) void reload();
  }, [reload, initial]);
  return { rows, error, reload };
}

function EntCell({ ent }: { ent: EntitlementView }) {
  const { t, fmt } = useI18n();
  const kind = entKind(ent);
  if (kind === "none") return <span className="m-meta">{t("member.state.none")}</span>;
  const state = t(`member.state.${kind}`);
  return (
    <span>
      {ent.plan ? t(`plan.${ent.plan}`) : ""} · {state}
      {ent.periodEnd ? <span className="m-meta"> · {fmt.dateShort(ent.periodEnd)}</span> : null}
    </span>
  );
}

export function Users({ initial }: { initial?: AdminUserRow[] } = {}) {
  const { t, fmt } = useI18n();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  // «Показать почту» (24 §4.1): the full address of one account, on request — each reveal goes to the journal
  const [shown, setShown] = useState<Record<number, string>>({});
  const [revealError, setRevealError] = useState<unknown>(null);
  const reveal = async (id: number) => {
    setRevealError(null);
    try {
      const r = await api<{ email: string }>(`/api/admin/users/${id}/email`);
      setShown((m) => ({ ...m, [id]: r.email }));
    } catch (err) {
      setRevealError(err);
    }
  };
  const { rows, error } = useList<AdminUserRow>(`/api/admin/users?limit=100${query ? `&q=${encodeURIComponent(query)}` : ""}`, query ? undefined : initial);
  return (
    <Card title={t("admin.users")}>
      <form
        className="m-inline-form__row a-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <label className="sr-only" htmlFor="admin-q">
          {t("admin.search")}
        </label>
        <input id="admin-q" className="input" placeholder={t("admin.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn btn--secondary btn--xl">
          {t("console.find")}
        </button>
      </form>
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
      {rows && rows.length > 0 && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">№</th>
                <th scope="col">{t("admin.col.user")}</th>
                <th scope="col">{t("member.identity.telegram")}</th>
                <th scope="col">{t("member.identity.email")}</th>
                <th scope="col">{t("admin.col.plan")}</th>
                <th scope="col" className="num">
                  {t("admin.col.devices")}
                </th>
                <th scope="col">{t("admin.col.created")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td className="num">{u.id}</td>
                  <td>{u.displayName}</td>
                  <td>{u.telegram ?? "—"}</td>
                  <td>
                    {shown[u.id] ?? u.email ?? "—"}
                    {u.email && !shown[u.id] && (
                      <>
                        {" "}
                        <button type="button" className="btn btn--ghost btn--s" onClick={() => void reveal(u.id)}>
                          {t("adminx.users.showEmail")}
                        </button>
                      </>
                    )}
                  </td>
                  <td>
                    <EntCell ent={u.entitlement} />
                  </td>
                  <td className="num">{u.devices}</td>
                  <td className="num">{fmt.dateShort(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={error ?? revealError} />
    </Card>
  );
}

function Payments() {
  const { t, fmt } = useI18n();
  const { rows, error, reload } = useList<AdminPaymentRow>("/api/admin/payments?limit=200");
  return (
    <Card
      title={t("admin.payments")}
      aside={
        <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
          <IconRefresh size={14} />
          {t("console.refresh")}
        </button>
      }
    >
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
      {rows && rows.length > 0 && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">{t("admin.col.date")}</th>
                <th scope="col">{t("admin.col.user")}</th>
                <th scope="col">{t("admin.col.provider")}</th>
                <th scope="col">{t("admin.col.plan")}</th>
                <th scope="col" className="num">
                  {t("admin.col.amount")}
                </th>
                <th scope="col">{t("admin.col.status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="num">{fmt.dateTime(p.paidAt ?? p.createdAt)}</td>
                  <td>{p.userName ?? p.userId ?? "—"}</td>
                  <td>{t(`provider.${p.provider}`)}</td>
                  <td>{p.plan ? t(`plan.${p.plan}`) : "—"}</td>
                  <td className="num">{p.amountMinor != null && p.currency ? fmt.money(p.amountMinor, p.currency) : "—"}</td>
                  <td>
                    <span className={`pill ${p.status === "paid" ? "pill--ok" : p.status === "failed" ? "pill--danger" : p.status === "refunded" ? "pill--warn" : ""}`}>
                      {t(`payment.status.${p.status}`)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

/** All codes, masked (the codes of one batch are under «Выдача»). Unused ones can be revoked; access a code gave ends only with a passkey. */
function Codes() {
  const { t, fmt } = useI18n();
  const { rows, error, reload } = useList<AdminKeyRow>("/api/admin/keys?limit=200");
  const [acting, setActing] = useState<{ code: AdminKeyRow; action: "revoke" | "rebind" } | null>(null);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [opError, setOpError] = useState<unknown>(null);
  return (
    <Card
      title={t("console.keys.list")}
      aside={
        <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
          <IconRefresh size={14} />
          {t("console.refresh")}
        </button>
      }
    >
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
      {rows && rows.length > 0 && (
        <CodesTable
          codes={rows}
          fmtDate={fmt.dateShort}
          onRevoke={(code) => setActing({ code, action: "revoke" })}
          onRebind={(code) => setActing({ code, action: "rebind" })}
          onEnd={(code) => void api<AdminOpCreated>(`/api/admin/codes/${code.id}/revoke`, { json: { mode: "end_access", reason: null } }).then(setOp, setOpError)}
        />
      )}
      <ErrorNote error={error ?? opError} />
      <ConfirmSheet
        open={acting != null}
        title={acting ? t(acting.action === "revoke" ? "console.keys.revokeTitle" : "grant.rebindTitle", { key: acting.code.masked }) : ""}
        body={acting ? t(acting.action === "revoke" ? "console.keys.revokeBody" : "grant.rebindBody") : ""}
        confirmLabel={acting?.action === "rebind" ? t("grant.rebind") : t("admin.keys.revoke")}
        danger={acting?.action === "revoke"}
        onClose={() => setActing(null)}
        onConfirm={async () => {
          if (!acting) return;
          setOp(await api<AdminOpCreated>(`/api/admin/codes/${acting.code.id}/${acting.action}`, { json: acting.action === "revoke" ? { mode: "unredeemed" } : {} }));
        }}
      />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={() => {
          setOp(null);
          void reload();
        }}
      />
    </Card>
  );
}

/** Waitlist and Van Westendorp summary (E8.7, R0.2) with CSV export. */
function WaitlistAdmin() {
  const { t, fmt, locale, tDynamic } = useI18n();
  const [data, setData] = useState<AdminWaitlistSummary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(() => api<AdminWaitlistSummary>("/api/admin/waitlist").then(setData, setError), []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const segment = (s: string) => tDynamic(`console.segment.${s}`, "console.segment.all");
  const cell = (v: number | null) => (v == null ? "—" : fmt.number(v));
  return (
    <div className="m-stack">
      <Card
        title={t("console.waitlist")}
        aside={
          <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
            <IconRefresh size={14} />
            {t("console.refresh")}
          </button>
        }
      >
        {!data && !error && <Slit label={t("common.loading")} />}
        {data && (
          <dl className="a-stats">
            {(
              [
                [t("console.waitlist.total"), data.total],
                [t("console.waitlist.withEmail"), data.withEmail],
                [t("console.waitlist.noContact"), data.noContact],
                [t("console.waitlist.responses"), data.survey.responses],
              ] as Array<[string, number]>
            ).map(([label, value]) => (
              <div key={label} className="a-stat">
                <dt>{label}</dt>
                <dd className="num">{fmt.number(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="m-actions">
          <a className="btn btn--secondary btn--m" href="/api/admin/waitlist/export?kind=entries" download>
            {t("console.waitlist.exportEntries")}
          </a>
          <a className="btn btn--secondary btn--m" href="/api/admin/waitlist/export?kind=survey" download>
            {t("console.waitlist.exportSurvey")}
          </a>
        </div>
        <p className="m-meta">{t("console.waitlist.exportNote")}</p>
        <ErrorNote error={error} />
      </Card>

      {data && (
        <Card title={t("console.waitlist.survey")}>
          <p className="m-meta">{t("console.waitlist.surveyLead")}</p>
          {data.survey.points.length === 0 ? (
            <p className="m-muted">{t("console.empty")}</p>
          ) : (
            <div className="m-table-wrap">
              <table className="m-table">
                <thead>
                  <tr>
                    <th scope="col">{t("console.waitlist.segment")}</th>
                    <th scope="col">{t("console.waitlist.currency")}</th>
                    <th scope="col" className="num">
                      {t("console.waitlist.responses")}
                    </th>
                    <th scope="col" className="num">PMC</th>
                    <th scope="col" className="num">OPP</th>
                    <th scope="col" className="num">IPP</th>
                    <th scope="col" className="num">PME</th>
                  </tr>
                </thead>
                <tbody>
                  {data.survey.points.map((p) => (
                    <tr key={`${p.segment}-${p.currency}`}>
                      <td>{segment(p.segment)}</td>
                      <td>{p.currency}</td>
                      <td className="num">{p.responses}</td>
                      <td className="num">{cell(p.pmc)}</td>
                      <td className="num">{cell(p.opp)}</td>
                      <td className="num">{cell(p.ipp)}</td>
                      <td className="num">{cell(p.pme)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {data && (
        <div className="m-grid m-grid--top">
          <Card title={t("console.waitlist.byCountry")} className="m-span-6">
            {data.byCountry.length === 0 ? (
              <p className="m-muted">{t("console.empty")}</p>
            ) : (
              <table className="m-table">
                <tbody>
                  {data.byCountry.map((r) => (
                    <tr key={r.country}>
                      <td>{countryName(r.country, locale)}</td>
                      <td className="num">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title={t("console.waitlist.quick")} className="m-span-6">
            {data.quickPrice.length === 0 ? (
              <p className="m-muted">{t("console.empty")}</p>
            ) : (
              <table className="m-table">
                <thead>
                  <tr>
                    <th scope="col">{t("console.waitlist.country")}</th>
                    <th scope="col">{t("console.waitlist.answer")}</th>
                    <th scope="col" className="num">
                      {t("console.waitlist.count")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.quickPrice.map((r) => (
                    <tr key={`${r.country}-${r.answer}`}>
                      <td>{countryName(r.country, locale)}</td>
                      <td>{t(`waitlist.quick.${r.answer}`)}</td>
                      <td className="num">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title={t("console.waitlist.roles")} className="m-span-12">
            {data.roles.length === 0 ? (
              <p className="m-muted">{t("console.empty")}</p>
            ) : (
              <table className="m-table">
                <tbody>
                  {data.roles.map((r) => (
                    <tr key={`${r.role}-${r.hasClaude}`}>
                      <td>{r.role === "—" ? "—" : t(`waitlist.role.${r.role as "other"}`)}</td>
                      <td>Claude: {r.hasClaude === "—" ? "—" : t(`waitlist.claude.${r.hasClaude as "yes"}`)}</td>
                      <td className="num">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/** The app's server switches: YouTube functions (with the reason shown), minimum version, Telegram data for Claude. */
function AppFlagsAdmin() {
  const { t } = useI18n();
  const [flags, setFlags] = useState<AppFlags | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  useEffect(() => {
    api<AppFlags>("/api/admin/app-flags").then(setFlags, setError);
  }, []);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!flags) return;
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      setOp(await api<AdminOpCreated>("/api/admin/app-flags", { method: "PATCH", json: { ...flags, reason: flags.reason || null, minVersion: flags.minVersion || null } }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("console.app")}>
      <p className="m-muted">{t("console.app.lead")}</p>
      {!flags && !error && <Slit label={t("common.loading")} />}
      {flags && (
        <form className="m-stack" onSubmit={(e) => void save(e)}>
          <label className="a-check">
            <input type="checkbox" checked={flags.youtube} onChange={(e) => setFlags({ ...flags, youtube: e.target.checked })} />
            <span>{t("console.app.youtube")}</span>
          </label>
          <label className="field">
            <span className="field__label">{t("console.app.reason")}</span>
            <input className="input" maxLength={300} value={flags.reason ?? ""} onChange={(e) => setFlags({ ...flags, reason: e.target.value })} />
          </label>
          <label className="field">
            <span className="field__label">{t("console.app.minVersion")}</span>
            <input className="input m-mono" inputMode="decimal" pattern="\d+(\.\d+){0,3}" value={flags.minVersion ?? ""} onChange={(e) => setFlags({ ...flags, minVersion: e.target.value })} />
          </label>
          <label className="a-check">
            <input type="checkbox" checked={flags.telegramAi} onChange={(e) => setFlags({ ...flags, telegramAi: e.target.checked })} />
            <span>{t("console.app.telegramAi")}</span>
          </label>
          <div className="m-actions">
            <button type="submit" className="btn btn--primary btn--m" disabled={busy}>
              {t("console.app.save")}
            </button>
            {saved && <span className="m-muted" role="status">{t("console.app.saved")}</span>}
          </div>
        </form>
      )}
      <ErrorNote error={error} />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={(r: AdminOpResult) => {
          setOp(null);
          if (r.flags) setFlags(r.flags);
          setSaved(true);
        }}
      />
    </Card>
  );
}

function Webhooks() {
  const { t, fmt } = useI18n();
  const { rows, error, reload } = useList<AdminWebhookRow>("/api/admin/webhooks?limit=200");
  return (
    <Card
      title={t("admin.webhooks")}
      aside={
        <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
          <IconRefresh size={14} />
          {t("console.refresh")}
        </button>
      }
    >
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
      {rows && rows.length > 0 && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">{t("admin.col.date")}</th>
                <th scope="col">{t("admin.col.provider")}</th>
                <th scope="col">{t("admin.col.event")}</th>
                <th scope="col">{t("admin.col.status")}</th>
                <th scope="col">{t("admin.col.error")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td className="num">{fmt.dateTime(w.receivedAt)}</td>
                  <td>{w.provider}</td>
                  <td className="m-mono a-event">{w.eventId}</td>
                  <td>
                    {w.processedAt ? (
                      <span className="pill pill--ok">{t("console.hook.done")}</span>
                    ) : (
                      <span className="pill pill--warn">{t("console.hook.waiting")}</span>
                    )}
                  </td>
                  <td>{w.error ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}
