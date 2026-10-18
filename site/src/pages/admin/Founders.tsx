/**
 * «Founders и регион» (E8.2, R0.4; Obsidian «24 Кабинет» §2.11, К1 criteria 6, 11): the Founders run — the sale
 * mode, the seats left, every seat with its own member number — and the «Я не в России — проверить» requests. The
 * owner answers a request with a passkey operation (region.resolve): the confirmed country opens the checkout, or
 * the request is refused. Members' refund requests (24 §2.8) are answered the same way (refund.resolve): refused, or
 * marked refunded when the checkout sends no refund event. A «support» helper reads every list.
 */
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { AdminOpCreated } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import "./admin.css";

export interface AdminFoundersView {
  status: {
    mode: "off" | "reserve" | "lava" | "freemius";
    open: boolean;
    closedReason: "off" | "ended" | "sold_out" | null;
    lifetimeLeft: number;
    nextLifetimeNumber: number;
    prices: { lifetime: number; year: number; currency: "USD"; placeholders: boolean };
  };
  seats: Array<{
    series: "lifetime" | "year";
    number: number;
    status: "reserved" | "paid" | "gift" | "refunded" | "released";
    priceMinor: number | null;
    currency: string | null;
    reservedAt: string;
    expiresAt: string | null;
    paidAt: string | null;
    cloudUntil: string | null;
    userId: number;
    provider: string | null;
  }>;
}

export interface AdminRegionReview {
  id: number;
  userId: number;
  declared: string | null;
  ipCountry: string | null;
  createdAt: string;
  resolvedAt: string | null;
  outcome: string | null;
}

/** GET /api/admin/refund-requests (domain/refunds.ts refundRequestsView). */
export interface AdminRefundRequest {
  id: number;
  userId: number | null;
  kind: "founders" | "subscription";
  amountMinor: number;
  currency: string;
  provider: string;
  payment: string;
  paymentStatus: string;
  createdAt: string;
  resolvedAt: string | null;
  outcome: string | null;
}

export function FoundersAdmin({
  role,
  initial,
}: {
  role: "owner" | "support";
  initial?: { founders?: AdminFoundersView; reviews?: AdminRegionReview[]; refunds?: AdminRefundRequest[] };
}) {
  const { t, fmt, tDynamic } = useI18n();
  const [founders, setFounders] = useState<AdminFoundersView | null>(initial?.founders ?? null);
  const [reviews, setReviews] = useState<AdminRegionReview[] | null>(initial?.reviews ?? null);
  const [refunds, setRefunds] = useState<AdminRefundRequest[] | null>(initial?.refunds ?? null);
  const [error, setError] = useState<unknown>(null);
  const [countries, setCountries] = useState<Record<number, string>>({});
  const [op, setOp] = useState<AdminOpCreated | null>(null);

  const reload = useCallback(() => {
    api<AdminFoundersView>("/api/admin/founders").then(setFounders, setError);
    api<AdminRegionReview[]>("/api/admin/region-reviews").then(setReviews, setError);
    api<AdminRefundRequest[]>("/api/admin/refund-requests").then(setRefunds, setError);
  }, []);
  useEffect(() => {
    if (!initial) reload();
  }, [initial, reload]);

  // the country field starts with the request's IP country when that one may open a checkout
  const countryOf = (r: AdminRegionReview) => countries[r.id] ?? (r.ipCountry && r.ipCountry !== "RU" && r.ipCountry !== "BY" ? r.ipCountry : "");
  const resolve = async (r: AdminRegionReview, outcome: "cleared" | "refused") => {
    setError(null);
    try {
      setOp(await api<AdminOpCreated>(`/api/admin/region-reviews/${r.id}/resolve`, { json: { outcome, country: outcome === "cleared" ? countryOf(r).trim() : null } }));
    } catch (err) {
      setError(err);
    }
  };

  const resolveRefund = async (r: AdminRefundRequest, outcome: "refunded" | "refused") => {
    setError(null);
    try {
      setOp(await api<AdminOpCreated>(`/api/admin/refund-requests/${r.id}/resolve`, { json: { outcome } }));
    } catch (err) {
      setError(err);
    }
  };

  // stored as «cleared:UZ» or «refused»
  const outcomeText = (o: string | null) =>
    o?.startsWith("cleared:") ? t("adminx.region.outcome.cleared", { country: o.slice(8) }) : o === "refused" ? t("adminx.region.outcome.refused") : (o ?? "—");
  const s = founders?.status;
  return (
    <div className="m-stack">
      <Card title={t("adminx.founders.title")}>
        <p className="m-muted">{t("adminx.founders.lead")}</p>
        {!founders && !error && <Slit label={t("common.loading")} />}
        {s && (
          <p>
            {t("adminx.founders.state", { mode: tDynamic(`adminx.founders.mode.${s.mode}`, "adminx.founders.mode.off"), left: fmt.number(s.lifetimeLeft), next: s.nextLifetimeNumber })}
          </p>
        )}
        {s?.closedReason === "ended" && <Notice tone="info">{t("adminx.founders.closed.ended")}</Notice>}
        {s?.closedReason === "sold_out" && <Notice tone="info">{t("adminx.founders.closed.sold_out")}</Notice>}
        {founders && founders.seats.length === 0 && <p className="m-muted">{t("adminx.founders.none")}</p>}
        {founders && founders.seats.length > 0 && (
          <div className="m-table-wrap">
            <table className="m-table">
              <thead>
                <tr>
                  <th scope="col">{t("adminx.founders.col.series")}</th>
                  <th scope="col" className="num">
                    {t("adminx.founders.col.number")}
                  </th>
                  <th scope="col">{t("admin.col.status")}</th>
                  <th scope="col" className="num">
                    {t("admin.col.amount")}
                  </th>
                  <th scope="col">{t("admin.col.user")}</th>
                  <th scope="col">{t("admin.col.provider")}</th>
                  <th scope="col">{t("adminx.founders.col.until")}</th>
                </tr>
              </thead>
              <tbody>
                {founders.seats.map((seat) => (
                  <tr key={`${seat.series}-${seat.number}`}>
                    <td>{tDynamic(`adminx.founders.series.${seat.series}`, "adminx.founders.series.lifetime")}</td>
                    <td className="num">{seat.number}</td>
                    <td>{tDynamic(`adminx.founders.status.${seat.status}`, "adminx.founders.status.reserved")}</td>
                    <td className="num">{seat.priceMinor != null ? fmt.money(seat.priceMinor, seat.currency ?? "USD") : "—"}</td>
                    <td className="num">#{seat.userId}</td>
                    <td>{seat.provider ?? "—"}</td>
                    <td className="num">{seat.expiresAt ? fmt.dateTime(seat.expiresAt) : seat.cloudUntil ? fmt.dateShort(seat.cloudUntil) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("adminx.region.title")}>
        <p className="m-muted">{t("adminx.region.lead")}</p>
        {!reviews && !error && <Slit label={t("common.loading")} />}
        {reviews && reviews.length === 0 && <p className="m-muted">{t("adminx.region.none")}</p>}
        {reviews && reviews.length > 0 && (
          <ul className="m-stack-s a-reviews">
            {reviews.map((r) => (
              <li key={r.id} className="a-review">
                <p>
                  <strong>№{r.id}</strong> · #{r.userId} · {t("adminx.region.col.declared")}: <span className="m-mono">{r.declared ?? "—"}</span> · {t("adminx.region.col.ip")}:{" "}
                  <span className="m-mono">{r.ipCountry ?? "—"}</span> · <span className="m-meta">{fmt.dateTime(r.createdAt)}</span>
                </p>
                {r.resolvedAt ? (
                  <p className="m-meta">{t("adminx.region.resolved", { date: fmt.dateTime(r.resolvedAt), outcome: outcomeText(r.outcome) })}</p>
                ) : (
                  role === "owner" && (
                    <div className="m-inline-form__row">
                      <label className="sr-only" htmlFor={`region-country-${r.id}`}>
                        {t("adminx.region.country")}
                      </label>
                      <input
                        id={`region-country-${r.id}`}
                        className="input m-mono"
                        maxLength={2}
                        autoComplete="off"
                        placeholder={t("adminx.region.country")}
                        value={countryOf(r)}
                        onChange={(e) => setCountries((m) => ({ ...m, [r.id]: e.target.value.toUpperCase() }))}
                      />
                      <button type="button" className="btn btn--secondary btn--m" onClick={() => void resolve(r, "cleared")}>
                        {t("adminx.region.clear")}
                      </button>
                      <button type="button" className="btn btn--ghost btn--m" onClick={() => void resolve(r, "refused")}>
                        {t("adminx.region.refuse")}
                      </button>
                    </div>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t("adminx.refunds.title")}>
        <p className="m-muted">{t("adminx.refunds.lead")}</p>
        {!refunds && !error && <Slit label={t("common.loading")} />}
        {refunds && refunds.length === 0 && <p className="m-muted">{t("adminx.refunds.none")}</p>}
        {refunds && refunds.length > 0 && (
          <ul className="m-stack-s a-reviews">
            {refunds.map((r) => (
              <li key={r.id} className="a-review">
                <p>
                  <strong>№{r.id}</strong> · #{r.userId ?? "—"} · {tDynamic(`adminx.refunds.kind.${r.kind}`, "adminx.refunds.kind.subscription")} ·{" "}
                  <strong>{fmt.money(r.amountMinor, r.currency)}</strong> · {r.provider} <span className="m-mono">{r.payment}</span> ·{" "}
                  <span className="m-meta">{fmt.dateTime(r.createdAt)}</span>
                </p>
                {r.resolvedAt ? (
                  <p className="m-meta">
                    {t("adminx.refunds.resolved", {
                      date: fmt.dateTime(r.resolvedAt),
                      outcome: r.outcome === "refunded" || r.outcome === "refused" ? t(`adminx.refunds.outcome.${r.outcome}`) : (r.outcome ?? "—"),
                    })}
                  </p>
                ) : (
                  role === "owner" && (
                    <div className="m-inline-form__row">
                      <button type="button" id={`refund-refunded-${r.id}`} className="btn btn--secondary btn--m" onClick={() => void resolveRefund(r, "refunded")}>
                        {t("adminx.refunds.refunded")}
                      </button>
                      <button type="button" id={`refund-refused-${r.id}`} className="btn btn--ghost btn--m" onClick={() => void resolveRefund(r, "refused")}>
                        {t("adminx.refunds.refuse")}
                      </button>
                    </div>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ErrorNote error={error} />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={() => {
          setOp(null);
          reload();
        }}
      />
    </div>
  );
}
