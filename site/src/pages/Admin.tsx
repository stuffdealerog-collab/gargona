/**
 * /admin — minimal owner console inside the member shell: summary, users (search), payments,
 * licence keys (create: plain keys are shown once; revoke with confirmation) and provider
 * notifications. Visible only to ADMIN_TELEGRAM_IDS; the API enforces it (403 admin_only).
 */
import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { PAID_PLAN_IDS, type PaidPlanId } from "../config/plans.ts";
import { CopyButton, ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { ConfirmSheet } from "../components/member/ConfirmSheet.tsx";
import { IconRefresh } from "../components/member/icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import type {
  AdminCreateKeysResponse,
  AdminKeyRow,
  AdminPaymentRow,
  AdminStats,
  AdminUserRow,
  AdminWebhookRow,
  EntitlementView,
} from "../shared/api-types.ts";
import { Card } from "./app/parts.tsx";
import { entKind } from "./app/model.ts";
import "../components/member/segmented.css";
import "./app/member.css";

type Tab = "users" | "payments" | "keys" | "webhooks";

export default function Admin() {
  const { t } = useI18n();
  const { me } = useSession();
  const [tab, setTab] = useState<Tab>("keys");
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
    ["keys", t("admin.keys")],
    ["users", t("admin.users")],
    ["payments", t("admin.payments")],
    ["webhooks", t("admin.webhooks")],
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
        {tab === "users" && <Users />}
        {tab === "payments" && <Payments />}
        {tab === "keys" && <Keys />}
        {tab === "webhooks" && <Webhooks />}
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

function Keys() {
  const { t, fmt } = useI18n();
  const { rows, error, reload } = useList<AdminKeyRow>("/api/admin/keys?limit=200");
  const [count, setCount] = useState(5);
  const [days, setDays] = useState(30);
  const [plan, setPlan] = useState<PaidPlanId>("pro_month");
  const [note, setNote] = useState("");
  const [created, setCreated] = useState<string[] | null>(null);
  const [formError, setFormError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<AdminKeyRow | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const r = await api<AdminCreateKeysResponse>("/api/admin/keys", { json: { count, days, plan, note: note || undefined } });
      setCreated(r.keys);
      void reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="m-stack">
      <Card title={t("admin.keys.create")}>
        <form className="a-keyform" onSubmit={create}>
          <div className="field">
            <label className="field__label" htmlFor="k-count">
              {t("admin.keys.count")}
            </label>
            <input id="k-count" className="input" type="number" min={1} max={200} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="k-days">
              {t("admin.keys.days")}
            </label>
            <input id="k-days" className="input" type="number" min={1} max={3660} value={days} onChange={(e) => setDays(Number(e.target.value))} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="k-plan">
              {t("admin.keys.plan")}
            </label>
            <select id="k-plan" className="input" value={plan} onChange={(e) => setPlan(e.target.value as PaidPlanId)}>
              {PAID_PLAN_IDS.map((p) => (
                <option key={p} value={p}>
                  {t(`plan.${p}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="field a-keyform__note">
            <label className="field__label" htmlFor="k-note">
              {t("admin.keys.note")}
            </label>
            <input id="k-note" className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button type="submit" className="btn btn--primary btn--xl a-keyform__go" disabled={busy || count < 1 || days < 1} aria-busy={busy}>
            {t("admin.keys.create")}
          </button>
        </form>
        <ErrorNote error={formError} />
        {created && (
          <div className="m-stack-s">
            <Notice tone="warn">{t("admin.keys.created")}</Notice>
            <pre className="a-keys">{created.join("\n")}</pre>
            <div>
              <CopyButton text={created.join("\n")} className="btn btn--secondary" />
            </div>
          </div>
        )}
      </Card>
      <Card title={t("console.keys.list")}>
        {!rows && !error && <Slit label={t("common.loading")} />}
        {rows && rows.length === 0 && <p className="m-muted">{t("console.empty")}</p>}
        {rows && rows.length > 0 && (
          <div className="m-table-wrap">
            <table className="m-table">
              <thead>
                <tr>
                  <th scope="col">{t("admin.col.key")}</th>
                  <th scope="col">{t("admin.col.plan")}</th>
                  <th scope="col" className="num">
                    {t("admin.keys.days")}
                  </th>
                  <th scope="col">{t("admin.col.note")}</th>
                  <th scope="col">{t("admin.col.created")}</th>
                  <th scope="col">{t("admin.col.status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("admin.keys.revoke")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.id}>
                    <td className="m-mono">{k.masked}</td>
                    <td>{t(`plan.${k.plan}`)}</td>
                    <td className="num">{k.days}</td>
                    <td>{k.note ?? "—"}</td>
                    <td className="num">{fmt.dateShort(k.createdAt)}</td>
                    <td>
                      {k.revokedAt ? (
                        <span className="pill pill--danger">{t("console.status.revoked")}</span>
                      ) : k.redeemedAt ? (
                        <span className="pill pill--ok">
                          {t("console.status.used")} · № {k.redeemedBy} · {fmt.dateShort(k.redeemedAt)}
                        </span>
                      ) : (
                        <span className="pill">{t("console.status.free")}</span>
                      )}
                    </td>
                    <td>
                      {!k.revokedAt && !k.redeemedAt && (
                        <button type="button" className="btn btn--danger btn--s" onClick={() => setRevoking(k)}>
                          {t("admin.keys.revoke")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ErrorNote error={error} />
      </Card>
      <ConfirmSheet
        open={revoking != null}
        title={t("console.keys.revokeTitle", { key: revoking?.masked ?? "" })}
        body={t("console.keys.revokeBody")}
        confirmLabel={t("admin.keys.revoke")}
        danger
        onClose={() => setRevoking(null)}
        onConfirm={async () => {
          if (!revoking) return;
          await api(`/api/admin/keys/${revoking.id}/revoke`, { method: "POST" });
          await reload();
        }}
      />
    </div>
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
