// «Войти через Telegram» (DESIGN §5.13, primary path): open the bot through the deep link, or send
// it the 6-character code, or scan the QR with a phone. The app polls the licence API; when the bot
// confirms, onLinked receives the status.
import { useEffect, useId, useRef, useState } from "react";
import { useI18n, fmt } from "../i18n";
import { Icon } from "../icons";
import { Button, IconButton, Pill, Skeleton, WaitElapsed } from "../ui";
import { am } from "./messages";
import { formatUserCode } from "./model";
import { QrCode } from "./QrCode";
import { useDeviceLink } from "./useLicense";
import type { LicenseClient, LicenseErrorShape, LicenseStatus } from "./types";
import "./activation.css";

export interface TelegramPanelProps {
  client: LicenseClient;
  onLinked(status: LicenseStatus): void;
  openExternal(url: string): void;
  /** show the «7 дней бесплатно» pill (new accounts get a trial on first link) */
  trialDays?: number;
  /** start a code on mount (default true) */
  auto?: boolean;
  /** stacked layout for narrow hosts (Settings) */
  compact?: boolean;
  /** device limit from the poll: the host shows the notice */
  onDeviceLimit?(e: LicenseErrorShape | LicenseStatus): void;
  /** «Открыть бота» is the surface's primary button unless the host has another one (renewal) */
  emphasis?: "primary" | "secondary";
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function TelegramPanel({ client, onLinked, openExternal, trialDays = 7, auto = true, compact, onDeviceLimit, emphasis = "primary" }: TelegramPanelProps) {
  const { t, lang } = useI18n();
  const tm = am.useT();
  const hid = useId();
  const dl = useDeviceLink(client, {
    auto,
    onLinked: (s) => {
      if (s.kind === "device_limit") onDeviceLimit?.(s);
      else onLinked(s);
    },
  });
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  useEffect(() => {
    if (dl.phase === "done" && dl.error?.code === "device_limit") onDeviceLimit?.(dl.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dl.phase, dl.error]);

  const link = dl.link;
  const code = link ? formatUserCode(link.userCode) : "";
  const waiting = dl.phase === "waiting";
  const busy = dl.phase === "starting" || (dl.phase === "idle" && auto);
  const failed = dl.phase === "error";
  const expired = dl.phase === "expired";
  const linked = dl.phase === "done" && !!dl.result && dl.result.kind !== "device_limit";
  const limited = dl.phase === "done" && !linked;
  const stale = expired || failed || limited;

  const copy = async () => {
    if (!link) return;
    if (await copyText(link.userCode)) {
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const errText = (e: LicenseErrorShape | null) =>
    !e ? "" : e.code === "network" ? tm("tg.offline") : e.code === "denied" ? tm("err.denied") : e.code === "code_expired" ? tm("tg.expired") : e.code === "rate_limited" ? tm("err.rate") : tm("err.server");

  return (
    <section className="act-panel" data-kind="tg" data-compact={compact || undefined} data-state={dl.phase} aria-labelledby={hid}>
      <header className="act-panel-head">
        <span className="act-panel-glyph" aria-hidden="true">
          <Icon name="telegram" size={18} />
        </span>
        <div className="act-panel-headtext">
          <div className="act-panel-titlerow">
            <h2 id={hid} className="act-panel-title">
              {t("act.tg")}
            </h2>
            {trialDays > 0 && <Pill className="act-trial-pill">{tm("tg.trial", { n: trialDays })}</Pill>}
          </div>
          <p className="act-panel-sub">{tm("tg.sub")}</p>
        </div>
      </header>

      <div className="act-tg-body">
        <ol className="act-steps">
          <li className="act-step" data-done={opened || linked || undefined}>
            <span className="act-step-n" aria-hidden="true">
              {opened || linked ? <Icon name="check" size={14} strokeWidth={2} /> : "1"}
            </span>
            <div className="act-step-main">
              <div className="act-step-title">{tm("tg.step1")}</div>
              <div className="act-step-hint">{tm("tg.step1.hint")}</div>
              <Button
                variant={emphasis}
                size="l"
                icon="telegram"
                iconEnd="external"
                disabled={!link || stale || linked}
                onClick={() => {
                  if (!link) return;
                  setOpened(true);
                  openExternal(link.botDeepLink);
                }}
              >
                {t("act.openBot")}
              </Button>
            </div>
          </li>
          <li className="act-step" data-done={linked || undefined}>
            <span className="act-step-n" aria-hidden="true">
              {linked ? <Icon name="check" size={14} strokeWidth={2} /> : "2"}
            </span>
            <div className="act-step-main">
              <div className="act-step-title">{t("act.code")}</div>
              <div className="act-code-row">
                {link && !failed ? (
                  <button type="button" className="act-code" data-stale={stale || undefined} onClick={copy} aria-label={`${tm("tg.copy")}: ${code}`}>
                    {code.split("").map((ch, i) =>
                      ch === "-" ? (
                        <span key={i} className="act-code-dash" aria-hidden="true" />
                      ) : (
                        <span key={`${link.userCode}-${i}`} className="act-code-cell">
                          {ch}
                        </span>
                      ),
                    )}
                  </button>
                ) : (
                  <span className="act-code" data-skeleton={failed ? undefined : ""} data-empty={failed || undefined} aria-hidden="true">
                    {Array.from({ length: 6 }, (_, i) => {
                      const cell = failed ? <span key={i} className="act-code-cell" data-empty="" /> : <Skeleton key={i} className="act-code-cell" width={36} height={46} radius="var(--r-m)" />;
                      return i === 3 ? [<span key="d" className="act-code-dash" />, cell] : cell;
                    })}
                  </span>
                )}
                <IconButton icon={copied ? "check" : "copy"} label={copied ? tm("tg.copied") : tm("tg.copy")} disabled={!link || stale} onClick={copy} />
              </div>
              <span className="g-sr" aria-live="polite">
                {copied ? tm("tg.copied") : ""}
              </span>
            </div>
          </li>
          {!compact && (
            <li className="act-step" data-done={linked || undefined} data-current={waiting || undefined}>
              <span className="act-step-n" aria-hidden="true">
                {linked ? <Icon name="check" size={14} strokeWidth={2} /> : "3"}
              </span>
              <div className="act-step-main">
                <div className="act-step-title">{tm("tg.step3")}</div>
                <div className="act-step-hint">{tm("tg.step3.hint")}</div>
              </div>
            </li>
          )}
        </ol>

        <figure className="act-qr-wrap" data-stale={stale || undefined}>
          {link && !failed ? (
            <QrCode key={link.botDeepLink} value={link.botDeepLink} size={compact ? 117 : 156} label={`QR: ${t("act.openBot")}`} />
          ) : failed ? (
            <span className="act-qr-off" data-compact={compact || undefined} aria-hidden="true">
              <Icon name="qr" size={28} />
            </span>
          ) : (
            <Skeleton className="act-qr-skel" width={compact ? 117 : 156} height={compact ? 117 : 156} radius="var(--r-l)" />
          )}
          <figcaption>{tm("tg.qr")}</figcaption>
        </figure>
      </div>

      <footer className="act-panel-foot">
        {busy && (
          <span className="act-status" role="status">
            <i className="act-dot" data-anim="" />
            {tm("tg.starting")}
          </span>
        )}
        {waiting && (
          <>
            <span className="act-status" role="status">
              <i className="act-dot" data-anim="" />
              {dl.retrying ? tm("tg.retrying") : t("act.waiting")}
            </span>
            <span className="act-countdown g-num" aria-live="off">{tm("tg.expiresIn", { time: fmt.formatTimeHuman(lang, Math.ceil(dl.remaining / 1000), false) })}</span>
          </>
        )}
        {linked && (
          <span className="act-status" data-tone="ok" role="status">
            <Icon name="checkCircle" size={16} />
            {tm("tg.done")}
          </span>
        )}
        {stale && (
          <>
            <span className="act-status" data-tone={failed ? "danger" : "warn"} role={failed ? "alert" : "status"}>
              <Icon name={failed ? "error" : limited ? "warning" : "clock"} size={16} />
              {limited ? tm("chip.devices") : errText(dl.error)}
            </span>
            <Button size="s" variant="secondary" icon="refresh" onClick={dl.start}>
              {failed ? t("common.retry") : tm("tg.newCode")}
            </Button>
          </>
        )}
        {(waiting || busy) && <span className="g-slit-bar act-panel-slit" aria-hidden="true" />}
        <WaitElapsed active={!!(waiting || busy)} corner />
      </footer>
    </section>
  );
}
