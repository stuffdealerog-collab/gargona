/**
 * /app — Обзор (DESIGN.md §8.3): banners for the expiry states, the member card, the subscription
 * with the ouroboros, the app, devices, the licence key, recent payments and sign-in methods.
 * After a provider redirect (?paid=1&checkout=<id>) access appears only when the signed webhook
 * lands, so the page polls that checkout (GET /api/checkout/:id) for a short while: «paid» only when
 * it is completed, a failure notice when it failed. An already active Pro is not proof of payment.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Notice, Slit } from "../../components/Feedback.tsx";
import { IconSend } from "../../components/Icons.tsx";
import { MemberCard, memberNumber } from "../../components/member/MemberCard.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { api, ApiError } from "../../lib/api.ts";
import { useSession } from "../../lib/session.tsx";
import type { CheckoutView } from "../../shared/api-types.ts";
import { AppCard, CountryCard, DevicesCard, IdentitiesCard, KeyCard, PaymentsCard, StatusBanners, SubscriptionCard } from "./parts.tsx";
import { planName, shortDate } from "./model.ts";

const POLL_MS = 2000;
const POLL_TRIES = 15;

export default function Overview() {
  const { t, tp, fmt } = useI18n();
  const { me, refresh } = useSession();
  const config = useConfig();
  const [params, setParams] = useSearchParams();
  const paid = params.get("paid") === "1";
  const checkoutId = params.get("checkout");
  const trial = params.get("trial") === "1";
  const [paidState, setPaidState] = useState<"waiting" | "done" | "failed" | "slow" | null>(() => (paid ? "waiting" : null));

  useEffect(() => {
    if (paidState !== "waiting") return;
    let n = 0;
    let stopped = false;
    const finish = (state: "done" | "failed" | "slow") => {
      setPaidState(state);
      if (state !== "slow") setParams({}, { replace: true }); // a reload later must not repeat the banner
    };
    const tick = async () => {
      n++;
      let status: CheckoutView["status"] | "unknown" = "unknown";
      if (checkoutId) {
        try {
          status = (await api<CheckoutView>(`/api/checkout/${encodeURIComponent(checkoutId)}`)).status;
        } catch (e) {
          // a foreign or unknown checkout id: nothing to wait for
          if (e instanceof ApiError && e.code === "checkout_not_found") status = "cancelled";
        }
      }
      if (stopped) return;
      if (status === "completed") {
        await refresh();
        if (!stopped) finish("done");
      } else if (status === "failed" || status === "cancelled") finish("failed");
      else if (n >= POLL_TRIES || !checkoutId) finish("slow");
      else timer = window.setTimeout(tick, POLL_MS);
    };
    let timer = window.setTimeout(tick, 600);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [paidState, checkoutId, refresh, setParams]);

  if (!me) return null;
  const ent = me.entitlement;
  const share =
    config?.publicUrl &&
    `https://t.me/share/url?url=${encodeURIComponent(config.publicUrl)}&text=${encodeURIComponent(t("member.card.shareText", { n: memberNumber(me.user.memberNo) }))}`;

  return (
    <div className="m-stack">
      {paidState === "waiting" && (
        <div className="notice" role="status">
          <div className="m-wait">
            <span>{t("checkout.pending")}</span>
            <Slit label={t("checkout.pending")} />
          </div>
        </div>
      )}
      {paidState === "done" && (
        <Notice tone="ok">
          {t("member.banner.paid", { plan: planName(t, ent), date: shortDate(fmt, ent.periodEnd) })}
        </Notice>
      )}
      {paidState === "failed" && <Notice tone="danger">{t("member.banner.paidFailed")}</Notice>}
      {paidState === "slow" && <Notice tone="warn">{t("member.banner.paidSlow")}</Notice>}
      {trial && ent.tier === "trial" && (
        <Notice tone="ok">{t("checkout.trial.started", { days: tp("plural.days", config?.trialDays ?? 7) })}</Notice>
      )}
      <StatusBanners me={me} />

      <div className="m-grid">
        <div className="m-span-5 m-cardcell">
          <MemberCard me={me} config={config} flip={paidState === "done"} />
          {share && (
            <a className="btn btn--ghost btn--m m-share" href={share} target="_blank" rel="noopener noreferrer">
              <IconSend size={16} />
              {t("member.card.share")}
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
        </div>
        <SubscriptionCard
          me={me}
          config={config}
          className="m-span-7"
          onChanged={() => {
            if (paid || trial) setParams({}, { replace: true });
            void refresh();
          }}
        />
        <AppCard config={config} className="m-span-6" />
        <DevicesCard me={me} className="m-span-6" onChanged={() => void refresh()} />
        <KeyCard className="m-span-12" />
        <PaymentsCard className="m-span-7" limit={4} />
        <IdentitiesCard me={me} config={config} className="m-span-5" />
        <CountryCard me={me} className="m-span-12" onChanged={() => void refresh()} />
      </div>
    </div>
  );
}
