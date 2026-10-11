// Licence notices (DESIGN §5.13): what to say when the licence needs attention.
//   expired  → read-only mode: projects open, play and export; editing and Claude after renewal
//   devices  → «Устройств слишком много»: disconnect an old one in the account, check again
//   offline  → «Нет сети — работаем ещё N дней» (7-day grace)
//   expiring → ≤ 3 days: renew early
// variant "card" sits on the activation screen and in Settings; "bar" is the slim strip the
// workspace shows above the timeline while read-only. State colours always come with an icon.
// Renders nothing for trial / active.
import type { ReactNode } from "react";
import { useI18n, fmt } from "../i18n";
import { Icon, type IconName } from "../icons";
import { Button } from "../ui";
import { useLicenseLabels } from "./labels";
import { am, longDate } from "./messages";
import type { LicenseView } from "./model";
import "./activation.css";

export interface LicenseNoticeProps {
  view: LicenseView;
  variant?: "card" | "bar";
  onRenew?(): void;
  onOpenAccount?(): void;
  onCheckAgain?(): void;
  checking?: boolean;
  className?: string;
}

export function LicenseNotice({ view, variant = "card", onRenew, onOpenAccount, onCheckAgain, checking, className }: LicenseNoticeProps) {
  const { t, lang } = useI18n();
  const tm = am.useT();
  const labels = useLicenseLabels();
  const s = view.status;
  let tone: "danger" | "warn" = "warn";
  let icon: IconName = "warning";
  let title = "";
  let body = "";
  let actions: ReactNode = null;

  switch (view.state) {
    case "expired":
      tone = "danger";
      icon = "lock";
      if (view.readOnlyReason === "offline") {
        title = tm("expired.offline");
        body = s.connectivity.checkedAt ? tm("offline.body", { when: fmt.formatRelative(lang, Date.parse(s.connectivity.checkedAt)) }) : tm("expired.body");
        actions = onCheckAgain && (
          <Button size={variant === "bar" ? "s" : "m"} variant="secondary" icon="refresh" loading={checking} onClick={onCheckAgain}>
            {tm("checkAgain")}
          </Button>
        );
      } else {
        title = view.until ? tm("expired.title", { date: longDate(lang, view.until) }) : t("plan.expired");
        body = tm("expired.body");
        actions = onRenew && (
          <Button size={variant === "bar" ? "s" : "m"} variant="primary" iconEnd="external" onClick={onRenew}>
            {t("plan.renew")}
          </Button>
        );
      }
      break;
    case "devices": {
      const d = s.devices;
      title = d ? tm("devices.title", { used: d.used, limit: d.limit }) : t("act.devices");
      body = tm("devices.body");
      actions = (
        <>
          {onOpenAccount && (
            <Button size={variant === "bar" ? "s" : "m"} variant="secondary" iconEnd="external" onClick={onOpenAccount}>
              {tm("openAccount")}
            </Button>
          )}
          {onCheckAgain && (
            <Button size={variant === "bar" ? "s" : "m"} variant="ghost" icon="refresh" loading={checking} onClick={onCheckAgain}>
              {tm("checkAgain")}
            </Button>
          )}
        </>
      );
      break;
    }
    case "offline":
      icon = "globe";
      title = t("act.offline", { n: view.offlineDaysLeft || view.daysLeft });
      body = s.connectivity.checkedAt ? tm("offline.body", { when: fmt.formatRelative(lang, Date.parse(s.connectivity.checkedAt)) }) : "";
      actions = onCheckAgain && (
        <Button size={variant === "bar" ? "s" : "m"} variant="ghost" icon="refresh" loading={checking} onClick={onCheckAgain}>
          {tm("checkAgain")}
        </Button>
      );
      break;
    case "expiring":
      icon = "clock";
      title = labels.chip(view);
      body = tm("notice.expiring");
      actions = onRenew && (
        <Button size={variant === "bar" ? "s" : "m"} variant="secondary" iconEnd="external" onClick={onRenew}>
          {t("plan.renew")}
        </Button>
      );
      break;
    default:
      return null;
  }

  return (
    <div className={["act-notice", className].filter(Boolean).join(" ")} data-variant={variant} data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <span className="act-notice-icon" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <div className="act-notice-text">
        <strong>{title}</strong>
        {body && <span>{body}</span>}
      </div>
      {actions && <div className="act-notice-actions">{actions}</div>}
    </div>
  );
}
