/**
 * /app/billing — Платежи: the subscription (renew, change, one-click cancel of renewal), plans with
 * the price in the chosen currency, access keys (gift / crypto) and the full payment history.
 */
import { useEffect } from "react";
import { useLocation } from "react-router";
import { useConfig } from "../../lib/config.tsx";
import { useSession } from "../../lib/session.tsx";
import { FoundersCard, PaymentsTable, PlansCard, RedeemCard, StatusBanners, SubscriptionCard } from "./parts.tsx";

export default function Billing() {
  const { me, refresh } = useSession();
  const config = useConfig();
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) return;
    const id = window.setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(), 80);
    return () => window.clearTimeout(id);
  }, [hash]);

  if (!me) return null;
  return (
    <div className="m-stack">
      <StatusBanners me={me} />
      <div className="m-grid">
        <SubscriptionCard me={me} config={config} large className="m-span-6" onChanged={() => void refresh()} />
        <PlansCard me={me} className="m-span-6" />
        <FoundersCard me={me} className="m-span-12" onChanged={() => void refresh()} />
        <RedeemCard me={me} className="m-span-12" onChanged={() => void refresh()} />
      </div>
      <PaymentsTable />
    </div>
  );
}
