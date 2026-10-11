/**
 * Display model of the member area: which of the six subscription states a member is in
 * (DESIGN.md §5.13 mirrors the app: trial, active, expiring ≤3 days, grace, expired, none),
 * the ouroboros fraction, date wording and small text helpers.
 */
import { PLANS } from "../../config/plans.ts";
import type { Formatters, Translator } from "../../i18n/dicts.ts";
import type { EntitlementView, PublicConfig } from "../../shared/api-types.ts";

export type EntKind = "none" | "trial" | "active" | "expiring" | "grace" | "expired";
export type Tone = "default" | "warn" | "danger" | "muted";

/** Days left at or below which a non-renewing period gets the warn banner and chip. */
export const EXPIRING_DAYS = 3;

export function entKind(ent: EntitlementView): EntKind {
  if (ent.state === "none") return "none";
  if (ent.state === "expired") return "expired";
  if (ent.state === "grace") return "grace";
  if (ent.daysLeft <= EXPIRING_DAYS && !ent.renews) return "expiring";
  return ent.tier === "trial" ? "trial" : "active";
}

export function kindTone(kind: EntKind): Tone {
  if (kind === "expiring" || kind === "grace") return "warn";
  if (kind === "expired") return "danger";
  if (kind === "none") return "muted";
  return "default";
}

/** Share of the current period that is left, for the ouroboros ring (0…1). */
export function ringFraction(ent: EntitlementView, config: PublicConfig | null): number {
  const kind = entKind(ent);
  if (kind === "none" || kind === "expired") return 0;
  let total: number;
  if (kind === "grace") total = config?.graceDays || 3;
  else if (ent.tier === "trial") total = config?.trialDays || PLANS.trial.days;
  else total = ent.plan ? PLANS[ent.plan].days : 30;
  return Math.min(1, Math.max(0.03, ent.daysLeft / Math.max(1, total)));
}

/** «12 ноября» within this year, «12 ноября 2027» otherwise (no «г.»: dates often end a sentence). */
export function shortDate(fmt: Formatters, iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).getFullYear() === new Date().getFullYear() ? fmt.dayMonth(iso) : fmt.date(iso).replace(/\s?г\.$/, "");
}

/** Short plan name for chips: «Pro» or «Пробный». */
export function tierName(t: Translator["t"], ent: EntitlementView): string {
  return ent.tier === "trial" ? t("plan.trial") : t("plan.pro");
}

/** Full plan name: «Pro · год», «Пробный». */
export function planName(t: Translator["t"], ent: EntitlementView): string {
  if (!ent.plan) return t("ent.none");
  return t(`plan.${ent.plan}`);
}

/** Up to two initials, Unicode-aware: «Ислам С.» → «ИС». */
export function initials(name: string): string {
  const parts = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => Array.from(p)[0] ?? "");
  return (letters.join("") || "•").toUpperCase();
}

const PLATFORMS: Record<string, string> = { windows: "Windows", win32: "Windows", macos: "macOS", darwin: "macOS", linux: "Linux" };
export function platformLabel(p: string): string {
  return PLATFORMS[p.toLowerCase()] ?? p;
}

/** Greeting key for the local hour. */
export function greetingKey(h: number) {
  if (h < 5) return "app.greeting.night" as const;
  if (h < 12) return "app.greeting.morning" as const;
  if (h < 18) return "app.greeting.day" as const;
  return "app.greeting.evening" as const;
}

/** True when the visitor asked for less motion (OS setting or <html data-motion="reduce">). */
export function prefersReducedMotion(): boolean {
  const attr = document.documentElement.dataset.motion;
  if (attr === "reduce") return true;
  if (attr === "full") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
