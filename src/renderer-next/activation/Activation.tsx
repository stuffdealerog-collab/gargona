// Activation (DESIGN §5.13): a full-window card on --bg-0, like onboarding. Shown when there is no
// valid licence (trial over, new machine, too many devices) and when the Home plan chip is clicked.
//   ⟲G  Подписка «Нейрозумер»  ·  Telegram (bot deep link, 6-char code, QR, polling)  ·  key entry
//   success: the member card flips in, «Активировано · Pro до 12 ноября», then «В студию».
// Expired never locks people out: «Продолжить в режиме просмотра» opens projects read-only.
// Card data is never taken here: «Купить на сайте» opens the website in the browser.
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { blinkMark, Mark, MemberCard } from "../brand";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { isReducedMotion } from "../theme";
import { Button } from "../ui";
import { ActivationAside, KeyPanel } from "./KeyPanel";
import { useFallbackHolderName, useLicenseLabels } from "./labels";
import { LicenseNotice } from "./LicenseNotice";
import { am } from "./messages";
import { deriveLicenseView, emptyStatus, isLicensed } from "./model";
import { SubscriptionSummary } from "./SubscriptionSummary";
import { TelegramPanel } from "./TelegramPanel";
import { useLicenseStatus } from "./useLicense";
import type { ActivationLinks, LicenseClient, LicenseErrorShape, LicenseStatus } from "./types";
import "./activation.css";

export interface ActivationProps {
  client: LicenseClient;
  links: ActivationLinks;
  /** status already known to the host (skips the first status() call) */
  initialStatus?: LicenseStatus | null;
  /** «В студию» after activation, or closing the summary */
  onDone?(status: LicenseStatus): void;
  /** «Продолжить в режиме просмотра»: open Home with editing locked (shown when not licensed) */
  onReadOnly?(): void;
  /** «Поделиться в Telegram»: host saves the card PNG and opens t.me/share (the user posts) */
  onShare?(status: LicenseStatus): void;
  /** open a URL in the system browser (default: window.open, which main routes to shell.openExternal) */
  openExternal?(url: string): void;
  /** trial length new accounts get on first link («7 дней бесплатно»); 0 hides the pill */
  trialDays?: number;
  /** licensed already: show the summary (default) or go straight to the panels */
  mode?: "auto" | "activate";
}

export function defaultOpenExternal(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Shared by the screen and Settings: status, the just-activated result and the device-limit override. */
export function useActivationFlow(client: LicenseClient, initialStatus?: LicenseStatus | null) {
  const lic = useLicenseStatus(client, initialStatus);
  const [welcome, setWelcome] = useState<LicenseStatus | null>(null);
  const [linkKey, setLinkKey] = useState(0);
  const [checking, setChecking] = useState(false);

  const { set, refresh } = lic;
  const current = useRef(lic.status);
  current.current = lic.status;

  // success: the panels cross-fade into the member card in place (a view transition on .act-body), so
  // nothing above them moves; without View Transitions (or under reduced motion) it is a plain swap
  const onActivated = useCallback(
    (s: LicenseStatus) => {
      const apply = () => {
        set(s);
        setWelcome(s);
      };
      const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
      const body = document.querySelector<HTMLElement>(".act-body");
      if (!doc.startViewTransition || isReducedMotion() || !body) {
        apply();
        return;
      }
      // the name exists only for this transition (a theme reveal must keep animating the whole root)
      body.dataset.vt = "";
      doc
        .startViewTransition(() => flushSync(apply))
        .finished.catch(() => undefined)
        .finally(() => delete body.dataset.vt);
    },
    [set],
  );
  const onDeviceLimit = useCallback(
    (e: LicenseErrorShape | LicenseStatus) => {
      const base = current.current ?? emptyStatus();
      if ("kind" in e) set(e);
      else set({ ...base, kind: "device_limit", devices: e.devices ?? base.devices });
    },
    [set],
  );
  const checkAgain = useCallback(async () => {
    setChecking(true);
    const s = await refresh();
    setChecking(false);
    if (!isLicensed(s)) setLinkKey((k) => k + 1); // fresh code after freeing a device
  }, [refresh]);
  return { lic, welcome, setWelcome, onActivated, onDeviceLimit, checkAgain, checking, linkKey };
}

/** Success: the member card flips in, «Активировано · Pro до 12 ноября», then «В студию». */
export function Welcome({ status, onDone, onShare, compact, doneLabel }: { status: LicenseStatus; onDone?(s: LicenseStatus): void; onShare?(s: LicenseStatus): void; compact?: boolean; doneLabel?: string }) {
  const { t } = useI18n();
  const labels = useLicenseLabels();
  const v = deriveLicenseView(status);
  const card = labels.card(v, useFallbackHolderName());
  return (
    <section className="act-stage act-welcome" data-compact={compact || undefined} aria-live="polite">
      {card && <MemberCard {...card} flipIn />}
      <p className="act-ok">
        <Icon name="checkCircle" size={18} />
        {labels.activated(v)}
      </p>
      <div className="act-welcome-actions">
        {onDone && (
          <Button variant="primary" size={compact ? "l" : "xl"} kbd="Enter" onClick={() => onDone(status)} autoFocus>
            {doneLabel ?? t("act.toStudio")}
          </Button>
        )}
        {onShare && (
          <Button variant="ghost" size={compact ? "l" : "xl"} icon="telegram" onClick={() => onShare(status)}>
            {t("share.tg")}
          </Button>
        )}
      </div>
    </section>
  );
}

export function Activation({ client, links, initialStatus, onDone, onReadOnly, onShare, openExternal = defaultOpenExternal, trialDays = 7, mode = "auto" }: ActivationProps) {
  const { t } = useI18n();
  const tm = am.useT();
  const flow = useActivationFlow(client, initialStatus);
  const { lic, welcome } = flow;
  const mark = useRef<SVGSVGElement>(null);
  const [extendOpen, setExtendOpen] = useState(false);

  const view = lic.view ?? deriveLicenseView(emptyStatus());
  const licensed = view.state === "trial" || view.state === "active" || view.state === "expiring" || view.state === "offline";
  // nothing below the header until main answers, so a licensed user never sees the panels flash
  const screen: "welcome" | "summary" | "activate" | "loading" = welcome ? "welcome" : !lic.status ? (lic.error ? "activate" : "loading") : licensed && mode === "auto" ? "summary" : "activate";

  useEffect(() => {
    if (welcome) void blinkMark(mark.current);
  }, [welcome]);

  // Enter = «В студию» on the success and summary screens
  useEffect(() => {
    if (screen === "activate" || screen === "loading" || !onDone || !lic.status) return;
    const status = lic.status;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) onDone(status);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, onDone, lic.status]);

  const buy = () => openExternal(links.buy);
  const account = () => openExternal(links.account);

  return (
    <div className="act-screen" data-screen={screen}>
      <div className="act-drag" aria-hidden="true" />
      <div className="act-glow" aria-hidden="true" />
      <main className="act-col">
        <header className="act-head">
          <span className="act-lens" aria-hidden="true">
            <Mark ref={mark} size={52} tone="primary" eye eyeColor="var(--agent)" breathing={screen !== "welcome"} />
          </span>
          <h1 className="act-title">{t("act.title")}</h1>
          <p className="act-sub">{t("act.sub")}</p>
        </header>

        {/* the body keeps one height for every state (loading skeleton, panels, summary, card): the
            header above never moves, and the success swap is a cross-fade in place */}
        <div className="act-body" data-screen={screen}>
        {screen === "loading" && (
          <section className="act-stage act-loading" aria-busy="true" aria-label={t("common.loading")}>
            <div className="act-grid">
              <div className="act-panel act-skel g-skel" />
              <div className="act-panel act-skel g-skel" />
            </div>
          </section>
        )}

        {screen === "welcome" && welcome && <Welcome status={welcome} onDone={onDone} onShare={onShare} />}

        {screen === "summary" && (
          <section className="act-stage" key="summary">
            <LicenseNotice view={view} onRenew={view.state === "expiring" ? undefined : buy} onOpenAccount={account} onCheckAgain={flow.checkAgain} checking={flow.checking} />
            <div className="act-island">
              <SubscriptionSummary
                view={view}
                actions={
                  <>
                    <Button variant="primary" size="l" onClick={() => lic.status && onDone?.(lic.status)}>
                      {t("act.toStudio")}
                    </Button>
                    <Button variant="secondary" size="l" iconEnd="external" onClick={buy}>
                      {t("plan.renew")}
                    </Button>
                    <Button variant="ghost" size="l" icon="key" aria-expanded={extendOpen} onClick={() => setExtendOpen((o) => !o)}>
                      {tm("key.row")}
                    </Button>
                  </>
                }
              />
              {extendOpen && (
                <div className="act-extend">
                  <KeyPanel client={client} bare extendHint autoFocus onRedeemed={flow.onActivated} onDeviceLimit={flow.onDeviceLimit} />
                </div>
              )}
            </div>
          </section>
        )}

        {screen === "activate" && (
          <section className="act-stage" key="activate">
            <LicenseNotice view={view} onRenew={buy} onOpenAccount={account} onCheckAgain={flow.checkAgain} checking={flow.checking} />
            <div className="act-grid">
              <TelegramPanel
                key={flow.linkKey}
                client={client}
                trialDays={view.state === "none" ? trialDays : 0}
                emphasis={view.state === "expired" && view.readOnlyReason === "expired" ? "secondary" : "primary"}
                onLinked={flow.onActivated}
                onDeviceLimit={flow.onDeviceLimit}
                openExternal={openExternal}
              />
              <KeyPanel
                client={client}
                onRedeemed={flow.onActivated}
                onDeviceLimit={flow.onDeviceLimit}
                aside={
                  view.state === "expired" && view.readOnlyReason === "expired" ? (
                    <ActivationAside
                      title={tm("paid.title")}
                      text={tm("paid.sub")}
                      action={
                        <Button variant="secondary" icon="refresh" loading={flow.checking} onClick={flow.checkAgain}>
                          {tm("checkAgain")}
                        </Button>
                      }
                    />
                  ) : (
                    <ActivationAside
                      title={t("act.none")}
                      text={tm("buy.sub")}
                      action={
                        <Button variant="secondary" iconEnd="external" onClick={buy}>
                          {t("act.buy")}
                        </Button>
                      }
                    />
                  )
                }
              />
            </div>
          </section>
        )}
        </div>

        <footer className="act-foot">
          <div className="act-foot-row">
            <a
              className="act-foot-link"
              href={links.support.url}
              onClick={(e) => {
                e.preventDefault();
                openExternal(links.support.url);
              }}
            >
              {tm("support", { handle: links.support.label })}
            </a>
            {links.channel && (
              <>
                <span className="act-foot-sep" aria-hidden="true" />
                <a
                  className="act-foot-link"
                  href={links.channel}
                  onClick={(e) => {
                    e.preventDefault();
                    if (links.channel) openExternal(links.channel);
                  }}
                >
                  {t("brand.channel.tg")}
                </a>
              </>
            )}
          </div>
          {screen === "activate" && onReadOnly && (
            <button type="button" className="act-readonly" onClick={onReadOnly} title={tm("readOnly.hint")}>
              {tm("readOnly")}
              <Icon name="arrowRight" size={14} />
            </button>
          )}
        </footer>
      </main>
    </div>
  );
}
