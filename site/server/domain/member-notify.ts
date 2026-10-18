/**
 * Messages to a member about his own account (К1, 24 §2.8, §3.2): a Telegram message when the account has Telegram,
 * and a letter when it has a confirmed e-mail — both, as the notes ask («сообщение и письмо»). Best effort: a failed
 * delivery is logged and never fails the action that caused it. Dates and times are Tashkent time, written out.
 */
import type { Locale } from "../../src/i18n/locales.ts";
import type { BaseDeps } from "../deps.ts";
import { escapeHtml } from "../telegram/client.ts";

type D = Pick<BaseDeps, "db" | "log" | "mailer" | "telegram" | "config">;

/** 12.11.2026, 23:59 in Tashkent (UTC+5, no daylight saving). */
export function tashkentTime(ms: number): string {
  const d = new Date(ms + 5 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export type MemberNotice =
  | { kind: "handoff_first"; device: string }
  | { kind: "renewal_canceled"; at: number; until: number | null }
  | { kind: "renewal_resumed"; until: number | null }
  | { kind: "refund_requested"; amount: string }
  | { kind: "refund_refused"; amount: string };

type Texts = { [K in MemberNotice["kind"]]: (n: Extract<MemberNotice, { kind: K }>) => { subject: string; text: string } };

const TEXTS: Record<Locale, Texts> = {
  ru: {
    handoff_first: (n) => ({
      subject: "Кабинет открыт с компьютера",
      text: `С компьютера «${n.device}» открыт кабинет Gargona. Если это не вы — отключите этот компьютер в кабинете, раздел «Устройства».`,
    }),
    renewal_canceled: (n) => ({
      subject: "Продление отменено",
      text: `Продление подписки отменено ${tashkentTime(n.at)} по Ташкенту. ${n.until ? `Доступ действует до ${tashkentTime(n.until)} по Ташкенту. ` : ""}Пакетные кредиты и всё, что на вашем компьютере, остаются. До конца периода продление можно возобновить в кабинете.`,
    }),
    renewal_resumed: (n) => ({
      subject: "Продление возобновлено",
      text: `Продление подписки возобновлено.${n.until ? ` Следующее списание — ${tashkentTime(n.until)} по Ташкенту.` : ""}`,
    }),
    refund_requested: (n) => ({
      subject: "Запрос на возврат принят",
      text: `Запрос на возврат ${n.amount} принят. Деньги вернёт касса на ту же карту; доступ этой покупки закончится, когда возврат пройдёт.`,
    }),
    refund_refused: (n) => ({
      subject: "В возврате отказано",
      text: `Запрос на возврат ${n.amount} рассмотрен, в возврате отказано: условия возврата не выполнены. Покупка и доступ остаются. Если вы не согласны, напишите в поддержку.`,
    }),
  },
  uz: {
    handoff_first: (n) => ({
      subject: "Kabinet kompyuterdan ochildi",
      text: `Gargona kabineti «${n.device}» kompyuteridan ochildi. Agar bu siz boʻlmasangiz, ushbu kompyuterni kabinetning «Qurilmalar» boʻlimida uzing.`,
    }),
    renewal_canceled: (n) => ({
      subject: "Uzaytirish bekor qilindi",
      text: `Obunani uzaytirish Toshkent vaqti bilan ${tashkentTime(n.at)} holatida bekor qilindi. ${n.until ? `Kirish Toshkent vaqti bilan ${tashkentTime(n.until)} sanasigacha amal qiladi. ` : ""}Paket kreditlari va kompyuteringizdagi hamma narsa saqlanadi. Davr oxirigacha uzaytirishni kabinetda qayta yoqish mumkin.`,
    }),
    renewal_resumed: (n) => ({
      subject: "Uzaytirish qayta yoqildi",
      text: `Obunani uzaytirish qayta yoqildi.${n.until ? ` Keyingi toʻlov — Toshkent vaqti bilan ${tashkentTime(n.until)}.` : ""}`,
    }),
    refund_requested: (n) => ({
      subject: "Qaytarish soʻrovi qabul qilindi",
      text: `${n.amount} qaytarish soʻrovi qabul qilindi. Pulni kassa oʻsha kartaga qaytaradi; qaytarish oʻtganda bu xaridning kirish huquqi tugaydi.`,
    }),
    refund_refused: (n) => ({
      subject: "Qaytarish rad etildi",
      text: `${n.amount} qaytarish soʻrovi koʻrib chiqildi: qaytarish shartlari bajarilmagani uchun rad etildi. Xarid va kirish huquqi saqlanadi. Rozi boʻlmasangiz, qoʻllab-quvvatlash xizmatiga yozing.`,
    }),
  },
  en: {
    handoff_first: (n) => ({
      subject: "Your account was opened from a computer",
      text: `Your Gargona account was opened from the computer «${n.device}». If this was not you, unlink that computer in your account, section «Devices».`,
    }),
    renewal_canceled: (n) => ({
      subject: "Renewal cancelled",
      text: `The renewal of your subscription was cancelled on ${tashkentTime(n.at)}, Tashkent time. ${n.until ? `Access lasts until ${tashkentTime(n.until)}, Tashkent time. ` : ""}Pack credits and everything on your computer stay. Until the period ends you can resume the renewal in your account.`,
    }),
    renewal_resumed: (n) => ({
      subject: "Renewal resumed",
      text: `The renewal of your subscription is back on.${n.until ? ` The next charge is on ${tashkentTime(n.until)}, Tashkent time.` : ""}`,
    }),
    refund_requested: (n) => ({
      subject: "Refund request received",
      text: `Your request to refund ${n.amount} was received. The checkout returns the money to the same card; the access of this purchase ends when the refund goes through.`,
    }),
    refund_refused: (n) => ({
      subject: "Refund declined",
      text: `Your request to refund ${n.amount} was reviewed and declined: the refund conditions are not met. Your purchase and its access stay. If you disagree, write to support.`,
    }),
  },
};

export function memberNoticeText(locale: Locale, n: MemberNotice): { subject: string; text: string } {
  const t = TEXTS[locale] ?? TEXTS.ru;
  return (t[n.kind] as (x: MemberNotice) => { subject: string; text: string })(n);
}

export async function notifyMember(deps: D, userId: number, n: MemberNotice): Promise<void> {
  const user = deps.db.prepare("SELECT locale FROM users WHERE id = ?").get(userId) as { locale: Locale } | undefined;
  if (!user) return;
  const { subject, text } = memberNoticeText(user.locale, n);
  const ids = deps.db
    .prepare("SELECT provider, provider_uid FROM identities WHERE user_id = ? AND (provider = 'telegram' OR (provider = 'email' AND verified_at IS NOT NULL)) ORDER BY id")
    .all(userId) as Array<{ provider: string; provider_uid: string }>;
  const tg = ids.find((i) => i.provider === "telegram")?.provider_uid;
  const mail = ids.find((i) => i.provider === "email")?.provider_uid;
  if (tg && deps.telegram) {
    await deps.telegram.call("sendMessage", { chat_id: Number(tg), text: escapeHtml(text), parse_mode: "HTML" }).catch((err: unknown) => deps.log.warn("member message failed", { kind: n.kind, error: String(err).slice(0, 200) }));
  }
  if (mail) {
    await deps.mailer.send({ to: mail, subject: `Gargona: ${subject}`, text }).catch((err: unknown) => deps.log.warn("member letter failed", { kind: n.kind, error: String(err).slice(0, 200) }));
  }
}

/** Fire and forget: the action that caused the notice does not wait for Telegram or the mail server. */
export function notifyMemberLater(deps: D, userId: number, n: MemberNotice): void {
  void notifyMember(deps, userId, n).catch(() => undefined);
}
