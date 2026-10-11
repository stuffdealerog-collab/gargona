// Human labels for a licence view in the current language: plan names, the Home chip text, the
// member-card lines. One place, so the chip, the card, Settings and the banner never disagree.
import { useEffect, useMemo, useState } from "react";
import type { OuroborosTone } from "../brand";
import { useI18n, type Lang, type TFunction } from "../i18n";
import { am, longDate } from "./messages";
import type { MemberCardData } from "../brand";
import type { LicenseView } from "./model";
import type { LicenseStatus } from "./types";

type AmT = ReturnType<typeof am.useT>;

export interface LicenseLabels {
  /** «Pro · годовая» · «Пробный» · «Нет подписки» */
  planName(status: LicenseStatus): string;
  /** chip line 1: «Pro · ещё 23 дня», «Истекает через 2 дня», «Нет сети · ещё 6 дней» … */
  chip(view: LicenseView): string;
  /** chip line 2 (a link): «Управлять» · «Продлить» · «Активировать» */
  chipAction(view: LicenseView): string;
  /** «до 12 ноября · ещё 23 дня» (offline: «до 12 ноября» only; the grace days are a separate line) */
  detail(view: LicenseView): string;
  /** «12 ноября» for the period end, or "" */
  until(view: LicenseView): string;
  /** «Активировано · Pro до 12 ноября» / «Активировано · пробный до 18 октября» */
  activated(view: LicenseView): string;
  /** ouroboros tone for the view */
  tone(view: LicenseView): OuroborosTone;
  /**
   * data for <MemberCard>. Without a holder (the device API does not send one yet) a licensed view
   * still gets a card: `fallbackName` (the OS user) and no member number (the card hides «№»).
   * null when there is nothing to show (no licence, device limit, or no name at all).
   */
  card(view: LicenseView, fallbackName?: string): MemberCardData | null;
}

export function licenseLabels(t: TFunction, tm: AmT, lang: Lang): LicenseLabels {
  const until = (v: LicenseView) => (v.until ? longDate(lang, v.until) : "");
  const planName = (s: LicenseStatus) =>
    s.plan === "trial" ? tm("plan.trial.name") : s.plan === "pro" ? (s.period === "month" ? tm("plan.pro.month") : s.period === "year" ? tm("plan.pro.year") : "Pro") : tm("plan.none");
  const tone = (v: LicenseView): OuroborosTone => (v.state === "none" ? "muted" : v.tone);
  const detail = (v: LicenseView) => {
    // offline: daysLeft counts down the grace period (see model.ts), not the subscription. The plan line
    // carries only the date; the grace lives in its own warn line («Нет сети — работаем ещё 6 дней»).
    if (v.state === "expired" || v.state === "none" || v.state === "devices" || v.state === "offline") return v.until ? tm("until", { date: until(v) }) : "";
    const left = t("plan.left", { n: v.daysLeft });
    return v.until ? `${tm("until", { date: until(v) })} · ${left}` : left;
  };
  return {
    planName,
    until,
    tone,
    detail,
    chip: (v) => {
      switch (v.state) {
        case "trial":
          return t("plan.trial", { n: v.daysLeft });
        case "active":
          return `${v.plan === "trial" ? tm("plan.trial.name") : "Pro"} · ${t("plan.left", { n: v.daysLeft })}`;
        case "expiring":
          return v.plan === "trial" ? t("plan.trial", { n: v.daysLeft }) : t("plan.expiring", { n: v.daysLeft });
        case "offline":
          return tm("chip.offline", { n: v.daysLeft });
        case "expired":
          return v.readOnlyReason === "offline" ? tm("chip.offlineEnded") : tm("chip.expiredShort");
        case "devices":
          return tm("chip.devices");
        default:
          return tm("plan.none");
      }
    },
    chipAction: (v) =>
      v.state === "expired" ? (v.readOnlyReason === "offline" ? tm("checkAgain") : t("plan.renew")) : v.state === "none" ? tm("chip.activate") : v.state === "devices" ? tm("openAccount") : t("plan.manage"),
    activated: (v) => (v.plan === "trial" ? tm("ok.trial", { date: until(v) }) : t("act.ok", { date: until(v) })),
    card: (v, fallbackName) => {
      const h = v.status.holder;
      const cardTone: OuroborosTone = v.state === "expired" ? "danger" : v.state === "expiring" ? "warn" : "primary";
      // the ring already shows the days left; the card line carries only the date
      const planDetail = v.until ? tm("until", { date: until(v) }) : "";
      if (h) return { name: h.name, memberNo: h.memberNo, memberSince: h.memberSince, planLabel: planName(v.status), planDetail, share: v.share, tone: cardTone };
      const name = (fallbackName || "").trim();
      if (!name || v.state === "none" || v.state === "devices") return null;
      return { name, memberNo: "", memberSince: v.status.periodStart ?? Date.now(), planLabel: planName(v.status), planDetail, share: v.share, tone: cardTone };
    },
  };
}

let sysName: string | null = null;
let sysAsk: Promise<string> | null = null;

/** The OS user's name (window.gargona.systemUser) for a card without a holder; "" outside the app. */
export function useFallbackHolderName(): string {
  const [name, setName] = useState(sysName ?? "");
  useEffect(() => {
    if (sysName !== null) return;
    const api = (globalThis as { gargona?: { systemUser?: () => Promise<{ name?: string } | null> } }).gargona;
    if (!api?.systemUser) return;
    sysAsk ??= api
      .systemUser()
      .then((u) => (sysName = u?.name || ""))
      .catch(() => (sysName = ""));
    let live = true;
    void sysAsk.then((n) => live && setName(n));
    return () => {
      live = false;
    };
  }, []);
  return name;
}

/** Labels bound to the current language. */
export function useLicenseLabels(): LicenseLabels {
  const { t, lang } = useI18n();
  const tm = am.useT();
  return useMemo(() => licenseLabels(t, tm, lang), [t, tm, lang]);
}
