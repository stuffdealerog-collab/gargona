// The licensed state: the member card next to the plan facts (period end, renewal, devices, how
// this device is linked, last check) and the actions (renew on the site, manage on the site).
import type { ReactNode } from "react";
import { Ouroboros } from "../brand";
import { useI18n, fmt } from "../i18n";
import { Icon, type IconName } from "../icons";
import { useFallbackHolderName, useLicenseLabels } from "./labels";
import { MemberCard } from "../brand";
import { MemberCardExport } from "../brand/MemberCard";
import { am, longDate } from "./messages";
import type { LicenseView } from "./model";
import "./activation.css";

export interface SubscriptionSummaryProps {
  view: LicenseView;
  /** flip the card in (right after activation) */
  flip?: boolean;
  actions?: ReactNode;
  /** stacked under the card in narrow hosts */
  layout?: "row" | "stack";
  className?: string;
}

function Fact({ icon, children, tone }: { icon: IconName; children: ReactNode; tone?: "ok" | "warn" | "danger" }) {
  return (
    <li className="act-fact" data-tone={tone}>
      <Icon name={icon} size={16} />
      <span>{children}</span>
    </li>
  );
}

export function SubscriptionSummary({ view, flip, actions, layout = "row", className }: SubscriptionSummaryProps) {
  const { t, lang } = useI18n();
  const tm = am.useT();
  const labels = useLicenseLabels();
  const s = view.status;
  const card = labels.card(view, useFallbackHolderName());
  const until = view.until ? longDate(lang, view.until) : "";
  const checked = s.connectivity.checkedAt ? fmt.formatRelative(lang, Date.parse(s.connectivity.checkedAt)) : null;

  return (
    <div className={["act-summary", className].filter(Boolean).join(" ")} data-layout={layout}>
      {card && (
        <div className="act-summary-card">
          <MemberCard {...card} flipIn={flip} />
          {/* ВЗ.12: the card as a picture for stories and posts */}
          <MemberCardExport card={card} />
        </div>
      )}
      <div className="act-summary-info">
        <div className="act-summary-plan">
          <Ouroboros value={view.share} size={40} tone={labels.tone(view)} thickness={2.5} />
          <div>
            <div className="act-summary-name">{labels.planName(s)}</div>
            <div className="act-summary-detail g-num" data-tone={view.tone}>
              {labels.detail(view)}
            </div>
          </div>
        </div>
        <ul className="act-facts">
          {until && view.state !== "expired" && (
            <Fact icon={s.renews ? "refresh" : "calendar"}>{s.renews ? tm("renews.on", { date: until }) : tm("renews.off", { date: until })}</Fact>
          )}
          {s.devices && <Fact icon="monitor">{tm("devices.count", { used: s.devices.used, limit: s.devices.limit })}</Fact>}
          {s.source === "telegram" && s.holder?.telegram && <Fact icon="telegram">@{s.holder.telegram}</Fact>}
          {s.source === "key" && <Fact icon="key">{tm("key.label")}</Fact>}
          {s.connectivity.online ? (
            checked && (
              <Fact icon="checkCircle" tone="ok">
                {tm("checked", { when: checked })}
              </Fact>
            )
          ) : (
            <Fact icon="globe" tone="warn">
              {t("act.offline", { n: view.offlineDaysLeft || view.daysLeft })}
            </Fact>
          )}
        </ul>
        {actions && <div className="act-summary-actions">{actions}</div>}
      </div>
    </div>
  );
}
