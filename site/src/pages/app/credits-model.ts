/**
 * The cells of the credit journal (/app/credits, К2 v0, 24 §2.5) as plain functions: the page renders them and
 * test/k2-credits.test.ts checks them in every language without a browser. Isomorphic module.
 */
import type { Formatters, Translator } from "../../i18n/dicts.ts";
import type { CreditLineView } from "../../shared/api-types.ts";

type T = Translator["t"];

/** «Что»: the way credits came in for a positive line (the four of §2.5), otherwise what happened to them. */
export function lineWhat(l: CreditLineView, t: T): string {
  return l.accrual ? t(`member.credits.accrual.${l.accrual}`) : t(`member.credits.kind.${l.kind}`);
}

/** The tail of a long job id, enough to tell jobs apart. */
export const shortJob = (id: string): string => (id.length > 10 ? `…${id.slice(-8)}` : id);

/** The job a line belongs to: «задача …1a2b3c4d», a refund «возврат списания за задачу …», the cloud brain by name. */
export function lineJob(l: CreditLineView, t: T): string | null {
  if (!l.jobId) return null;
  const job = shortJob(l.jobId);
  if (l.kind === "refund") return t("member.credits.refundOf", { job });
  return t("member.credits.job", { job });
}

/** «Модель»: the logical model; "brain" is the cloud brain. */
export function lineModel(l: CreditLineView, t: T): string | null {
  if (!l.model) return null;
  return l.model === "brain" ? t("member.credits.brain") : l.model;
}

/**
 * «Цена» with the open markup (24 §2.5): «оптом $0,42 · у нас 65 кр. (≈ $0,65)» on a charge of an API model; «у нас
 * 8 кр. (≈ $0,08)» for our own models and refunds (no GPU cost is shown, 04 §4.4); null when the line has no price.
 */
export function linePrice(l: CreditLineView, t: T, fmt: Formatters): string | null {
  if (l.ourUsd == null) return null;
  const ours = fmt.money(Math.round(l.ourUsd * 100), "USD");
  const credits = fmt.number(Math.abs(l.credits));
  if (l.kind === "charge" && l.wholesaleUsd != null) {
    const cents = Math.round(l.wholesaleUsd * 100);
    const wholesale = cents === 0 && l.wholesaleUsd > 0 ? `< ${fmt.money(1, "USD")}` : fmt.money(cents, "USD");
    return t("member.credits.price.both", { wholesale, credits, ours });
  }
  return t("member.credits.price.ours", { credits, ours });
}

/** «+65» / «−65» (a real minus sign); «0» unsigned. */
export function signedCredits(n: number, fmt: Formatters): string {
  if (n === 0) return fmt.number(0);
  return n > 0 ? `+${fmt.number(n)}` : `−${fmt.number(Math.abs(n))}`;
}
