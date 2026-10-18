/**
 * /admin — the owner console inside the member shell (Obsidian «24 Кабинет, оплата и ключи» §4): summary,
 * issuing (batches with caps that reserve the full value, signed with the owner's passkey — К0a), codes,
 * caps, the owner's passkeys, the hash-chained journal, users, payments, the waitlist with the price survey,
 * provider notifications and the app's server switches (note 22 §4.9). Visible only to ADMIN_TELEGRAM_IDS
 * from the admin network; the API enforces both (403 admin_only, 404 outside) and every issuing operation
 * needs the passkey.
 */
import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconRefresh } from "../components/member/icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import type {
  AdminKeyRow,
  AdminOpCreated,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWaitlistSummary,
  AdminWebhookRow,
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
import { bootstrapToken, OwnerKeys } from "./admin/Owner.tsx";
import { PasskeySheet } from "./admin/PasskeySheet.tsx";
import "../components/member/segmented.css";
import "./app/member.css";

type Tab = "grants" | "codes" | "limits" | "owner" | "journal" | "users" | "payments" | "waitlist" | "webhooks" | "app";

export default function Admin() {
  const { t } = useI18n();
  const { me } = useSession();
  const [tab, setTab] = useState<Tab>(() => (bootstrapToken() ? "owner" : "grants"));
  const [stats, setStats] = useState<AdminStats | null>(null);
  const isAdmin = Boolean(me?.user.isAdmin);

  useEffect(() => {
    if (isAdmin) api<AdminStats>("/api/admin/stats").then(setStats, () => undefined);
  }, [isAdmin, tab]);

  if (!isAdmin)
    return (
      <Notice tone="warn">
        <span>{t("err.admin_only")}</span>
      </Notice>
    );

  const tabs: Array<[Tab, string]> = [
    ["grants", t("grant.tab")],
    ["codes", t("admin.keys")],
    ["limits", t("limits.tab")],
    ["owner", t("owner.tab")],
    ["journal", t("journal.tab")],
    ["users", t("admin.users")],
    ["payments", t("admin.payments")],
    ["waitlist", t("console.waitlist")],
    ["webhooks", t("admin.webhooks")],
    ["app", t("console.app")],
  ];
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
        {tab === "waitlist" && <WaitlistAdmin />}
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

function useList<T>(url: string) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(() => api<T[]>(url).then(setRows, setError), [url]);
  useEffect(() => {
    void reload();
  }, [reload]);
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

function Users() {
  const { t, fmt } = useI18n();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { rows, error } = useList<AdminUserRow>(`/api/admin/users?limit=100${query ? `&q=${encodeURIComponent(query)}` : ""}`);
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
                  <td>{u.email ?? "—"}</td>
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
      <ErrorNote error={error} />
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
          if (acting.action === "revoke") await api(`/api/admin/codes/${acting.code.id}/revoke`, { json: { mode: "unredeemed" } });
          else await api(`/api/admin/codes/${acting.code.id}/rebind`, { method: "POST" });
          await reload();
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
      setFlags(await api<AppFlags>("/api/admin/app-flags", { method: "PATCH", json: { ...flags, reason: flags.reason || null, minVersion: flags.minVersion || null } }));
      setSaved(true);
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
