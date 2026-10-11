// Settings › Подписка (DESIGN §5.12, §5.13 inline): the same flows inside the 880×640 Settings
// sheet. Licensed: member card + plan facts, «Продлить ключом», «Выйти на этом устройстве».
// Not licensed: the notice, then Telegram and the key, stacked to fit the 632 px content column.
import { useState } from "react";
import { useI18n } from "../i18n";
import { Button, Dialog } from "../ui";
import { defaultOpenExternal, useActivationFlow, Welcome } from "./Activation";
import { KeyPanel } from "./KeyPanel";
import { LicenseNotice } from "./LicenseNotice";
import { am } from "./messages";
import { deriveLicenseView, emptyStatus } from "./model";
import { SubscriptionSummary } from "./SubscriptionSummary";
import { TelegramPanel } from "./TelegramPanel";
import type { ActivationLinks, LicenseClient, LicenseStatus } from "./types";
import "./activation.css";

export interface SubscriptionSettingsProps {
  client: LicenseClient;
  links: ActivationLinks;
  initialStatus?: LicenseStatus | null;
  openExternal?(url: string): void;
  onShare?(status: LicenseStatus): void;
  /** after sign-out (the host usually routes to the activation screen) */
  onSignedOut?(): void;
  trialDays?: number;
}

export function SubscriptionSettings({ client, links, initialStatus, openExternal = defaultOpenExternal, onShare, onSignedOut, trialDays = 7 }: SubscriptionSettingsProps) {
  const { t } = useI18n();
  const tm = am.useT();
  const flow = useActivationFlow(client, initialStatus);
  const { lic, welcome, setWelcome } = flow;
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const view = lic.view ?? deriveLicenseView(emptyStatus());
  const licensed = view.state === "trial" || view.state === "active" || view.state === "expiring" || view.state === "offline";
  const buy = () => openExternal(links.buy);
  const account = () => openExternal(links.account);

  const signOut = async () => {
    setLeaving(true);
    try {
      await client.signOut();
      lic.set(emptyStatus(lic.status?.connectivity.online ?? true));
      setConfirm(false);
      onSignedOut?.();
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="act-settings">
      <header className="act-settings-head">
        <h2 className="g-h2">{tm("settings.title")}</h2>
        <p>{t("act.sub")}</p>
      </header>

      {!lic.status && !lic.error ? null : welcome ? (
        <Welcome status={welcome} compact doneLabel={tm("done")} onDone={() => setWelcome(null)} onShare={onShare} />
      ) : licensed ? (
        <>
          <LicenseNotice view={view} onRenew={view.state === "expiring" ? undefined : buy} onOpenAccount={account} onCheckAgain={flow.checkAgain} checking={flow.checking} />
          <SubscriptionSummary
            view={view}
            actions={
              <>
                <Button variant="secondary" iconEnd="external" onClick={buy}>
                  {t("plan.renew")}
                </Button>
                <Button variant="ghost" iconEnd="external" onClick={account}>
                  {tm("manage.site")}
                </Button>
              </>
            }
          />
          <section className="act-settings-sec">
            <h3 className="act-settings-label">{tm("key.row")}</h3>
            <KeyPanel client={client} bare extendHint onRedeemed={flow.onActivated} onDeviceLimit={flow.onDeviceLimit} />
          </section>
          <section className="act-settings-sec" data-row="">
            <div>
              <h3 className="act-settings-label">{tm("signOut")}</h3>
              <p className="act-settings-note">{tm("signOut.body")}</p>
            </div>
            <Button variant="danger" onClick={() => setConfirm(true)}>
              {tm("signOut.short")}
            </Button>
          </section>
        </>
      ) : (
        <>
          <LicenseNotice view={view} onRenew={buy} onOpenAccount={account} onCheckAgain={flow.checkAgain} checking={flow.checking} />
          <TelegramPanel
            key={flow.linkKey}
            client={client}
            compact
            trialDays={view.state === "none" ? trialDays : 0}
            emphasis={view.state === "expired" && view.readOnlyReason === "expired" ? "secondary" : "primary"}
            onLinked={flow.onActivated} onDeviceLimit={flow.onDeviceLimit} openExternal={openExternal} />
          <KeyPanel client={client} compact onRedeemed={flow.onActivated} onDeviceLimit={flow.onDeviceLimit} />
          <p className="act-settings-foot">
            {t("act.none")}{" "}
            <button type="button" className="g-link act-inline-link" onClick={buy}>
              {t("act.buy")}
            </button>
            {" · "}
            <button type="button" className="g-link act-inline-link" onClick={() => openExternal(links.support.url)}>
              {tm("support", { handle: links.support.label })}
            </button>
          </p>
        </>
      )}

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={tm("signOut.q")}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" loading={leaving} onClick={signOut}>
              {tm("signOut.short")}
            </Button>
          </>
        }
      >
        {tm("signOut.body")}
      </Dialog>
    </div>
  );
}
