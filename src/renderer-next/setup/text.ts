// Human text for components: names, what each one gives, the stage line («Скачиваю 42 МБ из 95»)
// and the reason of a failure (what happened + what to do, §7.1).
import { fmt, type Lang } from "../i18n";
import { metaOf } from "./catalog";
import { sm } from "./messages";
import type { ComponentId, ComponentInfo } from "./types";

type Tm = ReturnType<typeof sm.useT>;

export function componentName(tm: Tm, id: ComponentId): string {
  return tm(`c.${id}`);
}

export function componentBenefit(tm: Tm, id: ComponentId): string {
  return tm(`c.${id}.d`);
}

export function componentSource(tm: Tm, id: ComponentId): string {
  return tm(`c.${id}.src`);
}

/** «95 МБ», «2,9 ГБ». */
export function sizeText(lang: Lang, bytes: number): string {
  return fmt.formatBytes(lang, Math.max(0, bytes));
}

const UNITS = { ru: ["Б", "КБ", "МБ", "ГБ"], other: ["B", "KB", "MB", "GB"] };

/** Done and total in the unit of the total: { done: "42", total: "95", unit: "МБ" }. */
export function bytesPair(lang: Lang, done: number, total: number): { done: string; total: string; unit: string } {
  const units = lang === "ru" ? UNITS.ru : UNITS.other;
  let i = 0;
  let t = total;
  while (t >= 1024 && i < units.length - 1) {
    t /= 1024;
    i++;
  }
  const k = Math.pow(1024, i);
  const digits = t < 10 && i > 0 ? 1 : 0;
  const n = (v: number) => fmt.formatNumber(lang, v, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  return { done: n(Math.min(done, total) / k), total: n(total / k), unit: units[i] };
}

/** 0…1 for the progress bar, or undefined when the stage has no measurable progress. */
export function progressOf(c: ComponentInfo): number | undefined {
  if (c.state !== "installing") return undefined;
  if (typeof c.progress === "number" && isFinite(c.progress)) return Math.max(0, Math.min(1, c.progress));
  if (c.total && c.bytes !== undefined) return Math.max(0, Math.min(1, c.bytes / c.total));
  return undefined;
}

/** The live line of an installing component. */
export function stageText(tm: Tm, lang: Lang, c: ComponentInfo): string {
  const hasBytes = !!c.total && c.total > 0 && typeof c.bytes === "number";
  switch (c.stage) {
    case "download":
      return hasBytes ? tm("stage.download", bytesPair(lang, c.bytes!, c.total!)) : tm("stage.downloadNoSize");
    case "verify":
      return tm("stage.verify");
    case "extract":
      return tm("stage.extract");
    case "setup":
      return c.id === "speech" || c.id === "speech-uz" ? tm("stage.setup") : c.id === "claude" ? tm("stage.claude") : tm("stage.setupGeneric");
    case "model":
      return hasBytes ? tm("stage.modelBytes", bytesPair(lang, c.bytes!, c.total!)) : tm("stage.model");
    default:
      return tm("stage.start");
  }
}

/** Why it failed and what to do. */
export function errorText(tm: Tm, lang: Lang, c: ComponentInfo): string {
  switch (c.errorCode) {
    case "network":
      return tm("err.network");
    case "checksum":
      return tm("err.checksum");
    case "disk":
      return tm("err.disk", { size: sizeText(lang, Math.max(c.total ?? 0, c.sizeHint || metaOf(c.id).size) * 1.2) });
    case "cancelled":
      return tm("err.cancelled");
    case "unsupported":
      return tm("err.unsupported");
    default: {
      const reason = (c.error ?? "").replace(/\s+/g, " ").trim();
      return reason ? tm("err.failed", { reason: reason.length > 140 ? `${reason.slice(0, 137)}…` : reason }) : tm("err.failedPlain");
    }
  }
}

/** Bytes still to download for these components (their size hints). */
export function remainingBytes(items: readonly ComponentInfo[]): number {
  let sum = 0;
  for (const c of items) {
    if (c.state === "ready" || c.state === "external") continue;
    const size = c.sizeHint || metaOf(c.id).size;
    if (c.state === "installing") {
      const p = progressOf(c);
      // later stages (verify, extract, setup) have nothing left to download for this item's archive
      sum += c.stage && c.stage !== "download" && c.stage !== "model" ? 0 : size * (1 - (p ?? 0));
    } else sum += size;
  }
  return sum;
}
