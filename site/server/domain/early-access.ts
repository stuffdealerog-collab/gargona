/**
 * Early access to Founders for the waitlist (E19.4, 07.12.2026; Obsidian «04 Экономика» §3.6): the letter in ru, uz
 * and en, and the one-time send (scripts/early-access-mail.ts, the owner's step on 07.12). The switch itself is
 * FOUNDERS_ACCESS=waitlist (only a confirmed e-mail on the waitlist takes a seat, domain/founders.ts), then `public`
 * on 13.01.2027.
 *
 * - Each waitlist address gets the letter once (waitlist.early_mail_at); Russia and Belarus left no address (23 §3.9).
 * - The send refuses while the prices are placeholders (PRICES_ARE_PLACEHOLDERS: the owner sets them after G1–G3) or
 *   while the sale is closed — a letter must never promise a price or a checkout that is not there.
 * - The texts are honest and short (DESIGN.md §7): dates, what Founders is, the prices with «+ налог», how to buy
 *   (only in the cabinet, signed in with this address), the refund rule, the R0.3 page. No urgency tricks.
 */
import { FOUNDERS, PRICES_ARE_PLACEHOLDERS } from "../../src/config/plans.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import type { BaseDeps } from "../deps.ts";
import { audit } from "./audit.ts";
import { foundersStatus } from "./founders.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log">;

const usd = (minor: number) => `$${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`;

export interface EarlyAccessMail {
  subject: string;
  text: string;
}

/** The 07.12 letter for one address. `origin` is the site (PUBLIC_URL). */
export function earlyAccessMail(locale: Locale, opts: { origin: string; email: string }): EarlyAccessMail {
  const p = { first: usd(FOUNDERS.lifetime.firstTierUsd), second: usd(FOUNDERS.lifetime.priceUsd), year: usd(FOUNDERS.year.priceUsd) };
  const link = `${opts.origin}/founders?lang=${locale}`;
  const where = `${opts.origin}/where?lang=${locale}`;
  if (locale === "uz") {
    return {
      subject: "Founders: kutish roʻyxati uchun erta kirish ochildi",
      text: [
        "Assalomu alaykum!",
        "",
        "Siz Gargona kutish roʻyxatidasiz, shuning uchun Founders sizga hammadan oldin ochildi: erta kirish 07.12.2026 sanasidan, ochiq savdo esa 13.01.2027 sanasidan boshlanadi.",
        "",
        `Founders — dastlabki 300 ishtirokchi uchun Gargona umrbod litsenziyasi (№1–100 — ${p.first}, №101–300 — ${p.second}) yoki Founders «Yil» (birinchi yil uchun ${p.year}). Toʻlovni ochganingizda raqam va narx siz uchun band qilinadi. Narxga mamlakatingiz soligʻi qoʻshilishi mumkin.`,
        "",
        `Sotib olish faqat saytdagi kabinetda: ${link}`,
        `Shu pochta (${opts.email}) bilan kiring — roʻyxatda ekaningizni shu orqali bilamiz.`,
        "",
        "Qaytarish: 14 kun ichida toʻliq, agar bonus kreditlarning 20 foizidan kami sarflangan boʻlsa.",
        `Qayerda nima ishlaydi: ${where}`,
        "",
        "Bu xatni Gargona saytidagi kutish roʻyxatiga yozilganingiz uchun oldingiz. Ochiq savdogacha oldindan sotuv haqida boshqa xat boʻlmaydi.",
        "",
        "Javohir, Gargona asoschisi (ARTIFICIUM)",
      ].join("\n"),
    };
  }
  if (locale === "en") {
    return {
      subject: "Founders: early access for the waitlist is open",
      text: [
        "Hello,",
        "",
        "You are on the Gargona waitlist, so Founders opens for you before everyone else: early access from 07.12.2026, open sales from 13.01.2027.",
        "",
        `Founders is a lifetime Gargona licence for the first 300 members (№1–100 — ${p.first}, №101–300 — ${p.second}) or Founders «Year» (${p.year} for the first year). Your number and price are held for you when you open the payment. Your country's tax may be added to the price.`,
        "",
        `You can buy it only in your account on the site: ${link}`,
        `Sign in with this address (${opts.email}) — that is how we know you are on the waitlist.`,
        "",
        "Refund: in full within 14 days if less than 20% of the bonus credits are spent.",
        `Where it works: ${where}`,
        "",
        "You got this letter because you joined the waitlist on the Gargona site. There will be no other letter about the pre-sale before open sales.",
        "",
        "Javohir, founder of Gargona (ARTIFICIUM)",
      ].join("\n"),
    };
  }
  return {
    subject: "Founders: ранний доступ для листа ожидания открыт",
    text: [
      "Здравствуйте!",
      "",
      "Вы в листе ожидания Gargona, поэтому Founders открыт для вас раньше всех: ранний доступ — с 07.12.2026, открытая продажа — с 13.01.2027.",
      "",
      `Founders — пожизненная лицензия Gargona для первых 300 участников (№1–100 — ${p.first}, №101–300 — ${p.second}) или Founders «Год» (${p.year} за первый год). Номер и цена закрепляются за вами, когда вы открываете оплату. К цене может добавиться налог вашей страны.`,
      "",
      `Купить можно только в кабинете на сайте: ${link}`,
      `Войдите с этой почтой (${opts.email}) — по ней мы узнаем, что вы в листе.`,
      "",
      "Возврат — полностью в течение 14 дней, если потрачено меньше 20 % бонус-кредитов.",
      `Где что работает: ${where}`,
      "",
      "Вы получили это письмо, потому что записались в лист ожидания на сайте Gargona. Других писем о предпродаже до открытой продажи не будет.",
      "",
      "Джавохир, основатель Gargona (ARTIFICIUM)",
    ].join("\n"),
  };
}

export interface EarlyAccessRun {
  /** Addresses that would get (dry run) or got the letter, by locale. */
  byLocale: Record<Locale, number>;
  sent: number;
  failed: number;
  dryRun: boolean;
}

/** Why the letter may not go out now, or null. */
export function earlyAccessBlocked(deps: Pick<BaseDeps, "db" | "now" | "config">): string | null {
  if (PRICES_ARE_PLACEHOLDERS) return "prices are placeholders (PRICES_ARE_PLACEHOLDERS): set them after G1–G3 first";
  const s = foundersStatus(deps);
  if (!s.open || (s.mode !== "freemius" && s.mode !== "reserve")) return `the Founders sale is not open (FOUNDERS_SALE=${s.mode}${s.closedReason ? `, ${s.closedReason}` : ""})`;
  if (s.access !== "waitlist") return "FOUNDERS_ACCESS is not waitlist: the early-access letter is for 07.12 → 13.01";
  return null;
}

/** Send the letter to every waitlist address that has not had it (or only count them, `dryRun`). */
export async function sendEarlyAccess(deps: D, opts: { dryRun: boolean; limit?: number }): Promise<EarlyAccessRun> {
  const rows = deps.db
    .prepare("SELECT id, email, locale FROM waitlist WHERE email IS NOT NULL AND early_mail_at IS NULL ORDER BY id LIMIT ?")
    .all(opts.limit ?? 100_000) as Array<{ id: number; email: string; locale: Locale }>;
  const run: EarlyAccessRun = { byLocale: { ru: 0, uz: 0, en: 0 }, sent: 0, failed: 0, dryRun: opts.dryRun };
  for (const r of rows) run.byLocale[r.locale] = (run.byLocale[r.locale] ?? 0) + 1;
  if (opts.dryRun) return run;
  const blocked = earlyAccessBlocked(deps);
  if (blocked) throw new Error(`early-access letter refused: ${blocked}`);
  const origin = deps.config.publicOrigin;
  const mark = deps.db.prepare("UPDATE waitlist SET early_mail_at = ? WHERE id = ? AND early_mail_at IS NULL");
  for (const r of rows) {
    const mail = earlyAccessMail(r.locale, { origin, email: r.email });
    try {
      await deps.mailer.send({ to: r.email, subject: mail.subject, text: mail.text });
      mark.run(deps.now(), r.id);
      run.sent++;
    } catch (err) {
      run.failed++;
      deps.log.warn("early-access letter failed", { waitlist: r.id, error: String(err).slice(0, 200) });
    }
  }
  audit(deps, "waitlist.early_access_sent", { actor: "cli", meta: { sent: run.sent, failed: run.failed, byLocale: run.byLocale } });
  return run;
}
