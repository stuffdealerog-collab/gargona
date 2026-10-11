/**
 * /mock-pay/:checkoutId — the MockProvider's "hosted payment page" (development only, MOCK_PAYMENTS=1).
 * «Оплатить» asks the server to sign and deliver a webhook to /api/webhooks/mock, exactly like a real
 * provider would; access is granted by that webhook, not by this page.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconCode } from "../components/member/icons.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import type { CheckoutView } from "../shared/api-types.ts";
import "./focus.css";
import { okina } from "../components/Okina.tsx";

export default function MockPay() {
  const { checkoutId = "" } = useParams();
  const { t, fmt } = useI18n();
  const navigate = useNavigate();
  const [checkout, setCheckout] = useState<CheckoutView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<"paid" | "failed" | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<CheckoutView>(`/api/checkout/${encodeURIComponent(checkoutId)}`).then(setCheckout, setError);
  }, [checkoutId]);

  const complete = async (outcome: "paid" | "failed") => {
    setBusy(outcome);
    setError(null);
    try {
      const r = await api<{ ok: true; redirect: string }>(`/api/mock/checkout/${encodeURIComponent(checkoutId)}/complete`, {
        json: { outcome },
      });
      if (outcome === "paid") navigate(r.redirect, { replace: true });
      else setFailed(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const amount = checkout ? fmt.money(checkout.amountMinor, checkout.currency) : "";
  return (
    <div className="f-page">
      <section className="f-card f-mock" aria-labelledby="mock-title">
        <div className="f-mock__bar">
          <span className="f-dev__tag">
            <IconCode size={14} />
            {t("common.testMode")}
          </span>
        </div>
        <h1 id="mock-title" className="f-title f-title--s">
          {okina(t("mockpay.title"))}
        </h1>
        <p className="f-meta">{t("mockpay.notice")}</p>
        {!checkout && !error && <Slit label={t("common.loading")} />}
        {checkout && (
          <>
            <dl className="f-kv">
              <dt>{t("pay.mock.merchant")}</dt>
              <dd>Gargona · {t("brand.channel")}</dd>
              <dt>{t("pay.mock.order")}</dt>
              <dd>{t(`plan.${checkout.plan}`)}</dd>
              <dt>{t("checkout.total")}</dt>
              <dd className="num f-mock__total">{amount}</dd>
            </dl>
            {failed ? (
              <Notice>{t("mockpay.failed")}</Notice>
            ) : (
              <div className="f-actions f-actions--stack">
                <button
                  type="button"
                  className="btn btn--primary btn--xl btn--block"
                  onClick={() => complete("paid")}
                  disabled={busy !== null || checkout.status !== "pending"}
                  aria-busy={busy === "paid"}
                >
                  {t("mockpay.pay", { amount })}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--xl btn--block"
                  onClick={() => complete("failed")}
                  disabled={busy !== null || checkout.status !== "pending"}
                  aria-busy={busy === "failed"}
                >
                  {t("mockpay.fail")}
                </button>
              </div>
            )}
            {busy && (
              <p className="f-meta" aria-live="polite">
                {t("mockpay.processing")}
              </p>
            )}
            {checkout.status !== "pending" && !failed && <Notice tone="warn">{t("err.checkout_done")}</Notice>}
            <Link className="btn btn--ghost btn--block" to="/pricing?cancelled=1">
              {t("mockpay.cancel")}
            </Link>
          </>
        )}
        <ErrorNote error={error} />
      </section>
    </div>
  );
}
