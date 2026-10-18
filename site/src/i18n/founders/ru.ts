/**
 * Founders (E8.2, E15.2, E19.4), «Где что работает» (R0.3), the desktop link (К1) and the cabinet's cancel, resume
 * and refund (24 §2.8): Russian, the SOURCE of keys. Merged into src/i18n/ru.ts (loaded on every page); uz.ts and
 * en.ts are typed by `FoundersDict`. The Founders text follows Obsidian «04 Экономика» §3.6 until the owner answers
 * п. 31 (13 №254); warning (б) and text (з) are «23 Пользователи из России» §2.5 word for word. Prices never appear
 * here as numbers of plans: they come from src/config/plans.ts (placeholders until G1–G3) — except the follow-on
 * figures of 04 §3.6 ($149 for the next years of «Год», $59 for «Облако Founders»), which plans.ts does not carry yet.
 */
import type { PluralMsg } from "../types.ts";

export const ruFounders = {
  "meta.founders.title": "Founders — Gargona навсегда",
  "meta.founders.description": "Пожизненная лицензия Gargona для первых 300 участников и Founders «Год». Ранний доступ для листа ожидания с 07.12.2026.",
  "meta.where.title": "Где что работает — Gargona",
  "meta.where.description": "Какие функции Gargona работают в любой стране, а какие зависят от поставщиков и региона.",
  "meta.handoff.title": "Вход из приложения — Gargona",
  "footer.founders": "Founders",
  "footer.where": "Где что работает",

  // ── API errors ──────────────────────────────────────────────────────────────
  "err.founders_early_access":
    "Сейчас идёт ранний доступ: Founders могут купить те, кто записан в лист ожидания. Войдите с той почтой, которую оставили в листе. Открытая продажа — с 13.01.2027.",
  "err.cloud_warning":
    "В вашем регионе облачный мозг Gargona не работает через Anthropic. Облачные задачи пойдут через облачный мозг на открытых моделях, когда он появится (оценка: этап 2). На это время срок облачной части можно поставить на паузу через поддержку.",
  "err.refund_unavailable": "Возврат по этой покупке сейчас недоступен: срок прошёл или возврат уже был.",
  "err.handoff_invalid": "Ссылка из приложения устарела или уже использована: она работает 60 секунд и один раз. Войдите в кабинет.",
  "err.handoff_other_session": "В этом браузере открыт другой аккаунт. Выберите, в каком остаться.",
  "err.fresh_login_required": "Для этого войдите через Telegram или почту: кабинет, открытый из приложения, этого не делает.",

  // ── names in the journal and the cabinet ──────────────────────────────────
  "provider.freemius": "Карта Visa или Mastercard (Freemius)",
  "provider.founders": "Founders",
  "plan.founders_lifetime": "Founders · навсегда",
  "plan.founders_year": "Founders · Год",

  // ── /pricing ────────────────────────────────────────────────────────────────
  "pricing.tax": "+ налог вашей страны, если он есть",
  "pricing.founders.eyebrow": "Предпродажа до 07.03.2027",
  "pricing.founders.title": "Founders — Gargona навсегда",
  "pricing.founders.text": "Пожизненная лицензия для первых 300 участников или Founders «Год». Покупка — только в кабинете на сайте.",
  "pricing.founders.cta": "О Founders",

  // ── /founders ───────────────────────────────────────────────────────────────
  "founders.eyebrow": "Предпродажа",
  "founders.title": "Founders — Gargona навсегда",
  "founders.lead":
    "Ранний доступ для листа ожидания — с 07.12.2026, открытая продажа — с 13.01.2027. Предпродажа заканчивается 07.03.2027 в 23:59 по Ташкенту или на 300-й пожизненной лицензии.",
  "founders.left": "Свободно {left} из 300 пожизненных мест, следующий — №{next}.",
  "founders.closed.off": "Продажа ещё не открыта. Запишитесь в лист ожидания — напишем, когда откроется ранний доступ.",
  "founders.closed.ended": "Предпродажа закончилась 07.03.2027.",
  "founders.closed.sold_out": "Все 300 пожизненных мест разобраны. Founders «Год» продаётся до 07.03.2027.",
  "founders.early": "Сейчас ранний доступ: купить могут те, кто записан в лист ожидания. Войдите с той же почтой.",
  "founders.lifetime.name": "Навсегда",
  "founders.lifetime.unit": "разово",
  "founders.lifetime.tiers": "№1–100 — {first}, №101–300 — {second}. Номер и цена закрепляются за вами, когда вы открываете оплату.",
  "founders.lifetime.f1": "Всё, что работает на компьютере, — навсегда, в последней версии, выпущенной за время работы Gargona",
  "founders.lifetime.f2": "Без сети — до 60 дней",
  "founders.lifetime.f3": "Облачная часть Studio (50 ГБ, 120 минут рендера, синхронизация) — 24 месяца, дальше уровень бесплатной версии или «Облако Founders» за $59 в год",
  "founders.lifetime.f4": "Скидка основателя 15 % на месячную цену Cloud навсегда",
  "founders.lifetime.f5": "1 000 бонус-кредитов на 12 месяцев",
  "founders.lifetime.f6": "Номер участника, закрытый чат с основателем, голос в выборе голов",
  "founders.lifetime.f7": "3 месяца надстройки «Тренды»",
  "founders.year.name": "Год (Studio)",
  "founders.year.unit": "за первый год",
  "founders.year.terms": "Дальше $149 в год, пока подписка не прерывается. Своя серия номеров, без тиража.",
  "founders.year.f1": "Studio со всей облачной частью на год",
  "founders.year.f2": "500 бонус-кредитов",
  "founders.year.f3": "Номер участника",
  "founders.buy": "Перейти к оплате",
  "founders.reserve": "Закрепить номер",
  "founders.login": "Войти, чтобы купить",
  "founders.waitlist": "Записаться в лист ожидания",
  "founders.email": "Founders оплачивается картой через Freemius, и касса узнаёт ваш аккаунт по почте. Подтвердите почту в кабинете.",
  "founders.email.add": "Подтвердить почту",
  "founders.seat.reserved": "№{number} закреплён за вами до {date}.",
  "founders.seat.paid": "Вы — участник №{number}.",
  "founders.warning.title": "Перед оплатой",
  "founders.warning.ack": "Я прочитал(а) и хочу продолжить",
  "founders.redirect": "Откроется касса Freemius. Номер и цена закреплены за вами на час.",
  "founders.refund": "Возврат — полностью в течение 14 дней, если потрачено меньше 20 % бонус-кредитов.",

  // ── /where ──────────────────────────────────────────────────────────────────
  "where.eyebrow": "Регионы и сторонние сервисы",
  "where.offer": "Раздел оферты «Регионы и сторонние сервисы»",

  // ── /h/<code>: from the desktop into the cabinet ───────────────────────────
  "handoff.title": "Вход из приложения",
  "handoff.ask": "Войти как {name} (компьютер «{device}») и открыть раздел «{section}»?",
  "handoff.go": "Войти и открыть",
  "handoff.other": "В этом браузере открыт аккаунт {current}, а ссылка из приложения ведёт в аккаунт {name}.",
  "handoff.stay": "Остаться в аккаунте {current}",
  "handoff.switch": "Войти как {name}",
  "handoff.gone": "Ссылка из приложения устарела или уже использована: она работает 60 секунд и один раз.",
  "handoff.login": "Войти в кабинет",
  "handoff.limited": "Кабинет открыт из приложения на час. Код привязки, ключи и новые способы входа — после входа через Telegram или почту.",
  "handoff.section.app": "Кабинет",
  "handoff.section.billing": "Платежи",
  "handoff.section.devices": "Устройства",
  "handoff.section.founders": "Founders",
  "handoff.section.pricing": "Тарифы",

  // ── the cabinet: cancel with a preview, resume, refunds, the Founders card ──
  "cancel.title": "Отменить продление?",
  "cancel.until": "Доступ и подписочные кредиты действуют до {date}.",
  "cancel.keeps": "Пакетные кредиты и всё, что на вашем компьютере, остаются.",
  "cancel.refund": "Можно вернуть {amount} до {date}: это первая оплата, и срок возврата ещё не прошёл.",
  "cancel.refund.do": "Вернуть {amount}",
  "cancel.confirm": "Отменить продление",
  "refund.sent": "Запрос на возврат отправлен. Деньги вернёт касса на ту же карту; доступ этой покупки закончится, когда возврат пройдёт.",
  "refund.requested": "Запрос на возврат ждёт обработки.",
  "sub.resume": "Возобновить",
  "sub.resumed": "Продление возобновлено.",
  "fcard.title": "Founders",
  "fcard.lifetime": "Участник №{number} из 300",
  "fcard.year": "Founders «Год», №{number}",
  "fcard.forever": "Всё, что работает на компьютере, — навсегда; без сети — до 60 дней.",
  "fcard.cloud": "Облачная часть — до {date}.",
  "fcard.refund": "Вернуть {amount} (до {date})",
  "fcard.portal": "Карта и счета (портал Freemius)",
} as const;

type Source = typeof ruFounders;
export type FoundersDict = { [K in keyof Source]: Source[K] extends string ? string : PluralMsg };
