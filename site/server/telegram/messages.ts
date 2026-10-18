/**
 * Bot messages in ru / uz / en. The bot answers in the user's Telegram language_code
 * (uz* → uz, ru* → ru, anything else → en). parse_mode=HTML: callers escape user data.
 * Uzbek: oʻ/gʻ with ʻ U+02BB; tutuq belgisi ʼ U+02BC.
 */
import type { PaidPlanId, PlanId } from "../../src/config/plans.ts";
import { matchLocale, type Locale } from "../../src/i18n/locales.ts";

export interface BotText {
  welcome: string;
  help: string;
  openSite: string;
  buyStars: string;
  linkAsk: (device: string) => string;
  linkConfirm: string;
  linkDeny: string;
  linkDone: (device: string) => string;
  linkDenied: string;
  linkExpired: string;
  linkNotFound: string;
  linkUsed: string;
  deviceLimit: (limit: number, url: string) => string;
  loginAsk: (site: string, browser: string) => string;
  loginConfirm: string;
  loginDone: string;
  loginDenied: string;
  loginExpired: string;
  identityTaken: string;
  statusActive: (plan: string, date: string) => string;
  statusTrial: (date: string) => string;
  statusGrace: (date: string) => string;
  statusNone: string;
  statusExpired: string;
  paid: (date: string) => string;
  renewed: (date: string) => string;
  refunded: string;
  planName: (plan: PlanId) => string;
  invoiceTitle: (plan: PaidPlanId) => string;
  invoiceDescription: (plan: PaidPlanId) => string;
  precheckoutError: string;
  starsUnavailable: string;
  /** R0.4 text (з): no checkout for a declared country or profile in Russia, Belarus or a closed territory. */
  checkoutRegion: string;
  error: string;
  commands: { start: string; status: string; buy: string; help: string };
}

const ru: BotText = {
  welcome:
    "Здравствуйте! Это бот Gargona — студии, где монтирует Claude.\n\nЗдесь можно привязать приложение к аккаунту и оплатить подписку звёздами.",
  help: "Команды:\n/status — состояние подписки\n/buy — оплатить звёздами\n/help — помощь",
  openSite: "Открыть сайт",
  buyStars: "Оплатить звёздами",
  linkAsk: (d) =>
    `Привязать устройство к вашему аккаунту?\n\n<b>${d}</b>\n\nПодтверждайте, только если этот код показан на вашем компьютере.`,
  linkConfirm: "Привязать",
  linkDeny: "Это не я",
  linkDone: (d) => `Готово: «${d}» привязано. Вернитесь в приложение — оно активируется само.`,
  linkDenied: "Привязка отменена.",
  linkExpired: "Код устарел. Получите новый в приложении.",
  linkNotFound: "Код не найден. Откройте в приложении экран «Подписка» и нажмите «Открыть бота» ещё раз.",
  linkUsed: "Этот код уже использован.",
  deviceLimit: (n, url) => `Достигнут лимит устройств (${n}). Отвяжите старое устройство в кабинете: ${url}`,
  loginAsk: (site, browser) =>
    `Войти на сайт ${site}?\n\nБраузер: ${browser}\nПодтверждайте, только если вход начали вы.`,
  loginConfirm: "Войти",
  loginDone: "Готово. Вернитесь в браузер — вход выполнен.",
  loginDenied: "Вход отменён.",
  loginExpired: "Ссылка для входа устарела. Начните вход на сайте заново.",
  identityTaken: "Этот Telegram уже привязан к другому аккаунту.",
  statusActive: (plan, date) => `Подписка: ${plan}, до ${date}.`,
  statusTrial: (date) => `Пробный период: до ${date}.`,
  statusGrace: (date) => `Оплата не прошла. Доступ сохранится до ${date} — продлите подписку.`,
  statusNone: "У вас пока нет подписки.",
  statusExpired: "Подписка закончилась.",
  paid: (date) => `Оплата прошла. Pro активен до ${date}.`,
  renewed: (date) => `Подписка продлена до ${date}.`,
  refunded: "Возврат оформлен. Подписка отключена.",
  planName: (p) => ({ trial: "Пробный", pro_month: "Pro · месяц", pro_quarter: "Pro · 3 месяца", pro_year: "Pro · год" })[p],
  invoiceTitle: (p) => ({ pro_month: "Gargona Pro · месяц", pro_quarter: "Gargona Pro · 3 месяца", pro_year: "Gargona Pro · год" })[p],
  invoiceDescription: (p) =>
    `Подписка на студию Gargona: монтаж, моушн и генерация с Claude. ${({ pro_month: "30 дней", pro_quarter: "90 дней", pro_year: "365 дней" })[p]}.`,
  precheckoutError: "Счёт устарел. Создайте новый на сайте.",
  starsUnavailable: "Оплата звёздами сейчас недоступна.",
  checkoutRegion: "Оплата из России и Беларуси пока недоступна. Бесплатная версия и все функции на вашем компьютере работают. Если вы не в России и не в Беларуси, нажмите на сайте «Я не в России — проверить».",
  error: "Что-то пошло не так. Попробуйте ещё раз чуть позже.",
  commands: { start: "Начать", status: "Состояние подписки", buy: "Оплатить звёздами", help: "Помощь" },
};

const uz: BotText = {
  welcome:
    "Assalomu alaykum! Bu Gargona boti — Claude montaj qiladigan studiya.\n\nBu yerda ilovani hisobingizga ulashingiz va obunani Stars bilan toʻlashingiz mumkin.",
  help: "Buyruqlar:\n/status — obuna holati\n/buy — Stars bilan toʻlash\n/help — yordam",
  openSite: "Saytni ochish",
  buyStars: "Stars bilan toʻlash",
  linkAsk: (d) =>
    `Qurilma hisobingizga ulansinmi?\n\n<b>${d}</b>\n\nFaqat bu kod oʻz kompyuteringizda koʻrsatilgan boʻlsa tasdiqlang.`,
  linkConfirm: "Ulash",
  linkDeny: "Bu men emasman",
  linkDone: (d) => `Tayyor: «${d}» ulandi. Ilovaga qayting — u oʻzi faollashadi.`,
  linkDenied: "Ulash bekor qilindi.",
  linkExpired: "Kod eskirgan. Ilovada yangisini oling.",
  linkNotFound: "Kod topilmadi. Ilovada «Obuna» ekranini oching va «Botni ochish» tugmasini yana bosing.",
  linkUsed: "Bu kod allaqachon ishlatilgan.",
  deviceLimit: (n, url) => `Qurilmalar chegarasiga yetildi (${n}). Eski qurilmani kabinetda uzing: ${url}`,
  loginAsk: (site, browser) =>
    `${site} saytiga kirasizmi?\n\nBrauzer: ${browser}\nFaqat kirishni oʻzingiz boshlagan boʻlsangiz tasdiqlang.`,
  loginConfirm: "Kirish",
  loginDone: "Tayyor. Brauzerga qayting — siz hisobingizga kirdingiz.",
  loginDenied: "Kirish bekor qilindi.",
  loginExpired: "Kirish havolasi eskirgan. Saytda kirishni qaytadan boshlang.",
  identityTaken: "Bu Telegram boshqa hisobga ulangan.",
  statusActive: (plan, date) => `Obuna: ${plan}. Amal qilish muddati: ${date}.`,
  statusTrial: (date) => `Sinov muddati. Tugash sanasi: ${date}.`,
  statusGrace: (date) => `Toʻlov oʻtmadi. Kirish huquqi ${date} sanasigacha saqlanadi — obunani uzaytiring.`,
  statusNone: "Sizda hali obuna yoʻq.",
  statusExpired: "Obuna muddati tugagan.",
  paid: (date) => `Toʻlov oʻtdi. Pro ${date} sanasigacha faol.`,
  renewed: (date) => `Obuna ${date} sanasigacha uzaytirildi.`,
  refunded: "Pul qaytarildi. Obuna oʻchirildi.",
  planName: (p) => ({ trial: "Sinov", pro_month: "Pro · oylik", pro_quarter: "Pro · 3 oylik", pro_year: "Pro · yillik" })[p],
  invoiceTitle: (p) => ({ pro_month: "Gargona Pro · oylik", pro_quarter: "Gargona Pro · 3 oylik", pro_year: "Gargona Pro · yillik" })[p],
  invoiceDescription: (p) =>
    `Gargona studiyasiga obuna: Claude bilan montaj, motion-dizayn va generatsiya. ${({ pro_month: "30 kun", pro_quarter: "90 kun", pro_year: "365 kun" })[p]}.`,
  precheckoutError: "Hisob eskirgan. Saytda yangisini yarating.",
  starsUnavailable: "Stars bilan toʻlov hozir mavjud emas.",
  checkoutRegion: "Rossiya va Belarusdan toʻlov hozircha mavjud emas. Bepul versiya va kompyuteringizdagi barcha funksiyalar ishlaydi. Agar siz Rossiya yoki Belarusda boʻlmasangiz, saytda «Men Rossiyada emasman — tekshirish» tugmasini bosing.",
  error: "Nimadir xato ketdi. Birozdan keyin qayta urinib koʻring.",
  commands: { start: "Boshlash", status: "Obuna holati", buy: "Stars bilan toʻlash", help: "Yordam" },
};

const en: BotText = {
  welcome:
    "Hello! This is the Gargona bot, the studio where Claude edits.\n\nHere you can link the app to your account and pay for the subscription with Stars.",
  help: "Commands:\n/status — subscription status\n/buy — pay with Stars\n/help — help",
  openSite: "Open the website",
  buyStars: "Pay with Stars",
  linkAsk: (d) => `Link this device to your account?\n\n<b>${d}</b>\n\nConfirm only if this code is shown on your own computer.`,
  linkConfirm: "Link",
  linkDeny: "This isn't me",
  linkDone: (d) => `Done: “${d}” is linked. Go back to the app; it activates by itself.`,
  linkDenied: "Linking cancelled.",
  linkExpired: "The code has expired. Get a new one in the app.",
  linkNotFound: "Code not found. Open the Subscription screen in the app and press “Open the bot” again.",
  linkUsed: "This code has already been used.",
  deviceLimit: (n, url) => `Device limit reached (${n}). Unlink an old device in your account: ${url}`,
  loginAsk: (site, browser) => `Sign in to ${site}?\n\nBrowser: ${browser}\nConfirm only if you started this sign-in yourself.`,
  loginConfirm: "Sign in",
  loginDone: "Done. Go back to your browser; you're signed in.",
  loginDenied: "Sign-in cancelled.",
  loginExpired: "The sign-in link has expired. Start again on the website.",
  identityTaken: "This Telegram account is already linked to another account.",
  statusActive: (plan, date) => `Subscription: ${plan}, until ${date}.`,
  statusTrial: (date) => `Trial: until ${date}.`,
  statusGrace: (date) => `The payment didn't go through. You keep access until ${date}; please renew.`,
  statusNone: "You don't have a subscription yet.",
  statusExpired: "Your subscription has ended.",
  paid: (date) => `Payment received. Pro is active until ${date}.`,
  renewed: (date) => `Subscription renewed until ${date}.`,
  refunded: "Refund issued. The subscription is off.",
  planName: (p) => ({ trial: "Trial", pro_month: "Pro · monthly", pro_quarter: "Pro · 3 months", pro_year: "Pro · yearly" })[p],
  invoiceTitle: (p) => ({ pro_month: "Gargona Pro · monthly", pro_quarter: "Gargona Pro · 3 months", pro_year: "Gargona Pro · yearly" })[p],
  invoiceDescription: (p) =>
    `Gargona studio subscription: editing, motion and generation with Claude. ${({ pro_month: "30 days", pro_quarter: "90 days", pro_year: "365 days" })[p]}.`,
  precheckoutError: "This invoice is out of date. Create a new one on the website.",
  starsUnavailable: "Paying with Stars isn't available right now.",
  checkoutRegion: "Payment from Russia and Belarus is not available yet. The free version and every feature on your computer work. If you are not in Russia or Belarus, press «I am not in Russia — check» on the website.",
  error: "Something went wrong. Try again a little later.",
  commands: { start: "Start", status: "Subscription status", buy: "Pay with Stars", help: "Help" },
};

export const BOT_TEXT: Record<Locale, BotText> = { ru, uz, en };

export function botText(locale: Locale): BotText {
  return BOT_TEXT[locale];
}

/** Telegram language_code → bot locale. */
export function botLocale(languageCode: string | null | undefined): Locale {
  return matchLocale(languageCode);
}
