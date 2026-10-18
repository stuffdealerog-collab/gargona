/**
 * Waitlist and price survey page (/waitlist; E8.7, R0.2): Russian, the SOURCE of keys.
 * Merged into src/i18n/ru.ts; uz.ts and en.ts are typed by `WaitlistDict`. Copy voice: DESIGN.md §7.
 * Country wording is honest (Obsidian «23 Пользователи из России» §3.9): why we ask, that features do
 * not depend on it, and why Russia and Belarus leave no contact. Isomorphic module.
 */
import type { PluralMsg } from "../types.ts";

export const ruWaitlist = {
  "meta.waitlist.title": "Лист ожидания — Gargona",
  "meta.waitlist.description": "Запишитесь, чтобы узнать о бете и старте продаж первыми. Четыре вопроса о цене — по желанию.",
  "footer.waitlist": "Лист ожидания",
  "waitlist.cta": "Записаться в лист ожидания",

  "waitlist.eyebrow": "Бета и ранний доступ",
  "waitlist.title": "Лист ожидания",
  "waitlist.lead": "Напишем, когда откроется бета и начнутся продажи. Одно-два письма, без рассылок.",
  "waitlist.optional": "по желанию",

  "waitlist.country.label": "Где вы живёте",
  "waitlist.country.placeholder": "Выберите страну",
  "waitlist.country.popular": "Чаще всего",
  "waitlist.country.all": "Все страны",
  "waitlist.country.hint": "Страна нужна, чтобы подобрать способ оплаты, валюту и налог. Функции Gargona от неё не зависят.",

  "waitlist.email.label": "Почта",
  "waitlist.email.placeholder": "you@example.com",
  "waitlist.consent": "Можно написать мне о бете и старте продаж. Адрес никому не передаём; удалить его можно через поддержку.",
  "waitlist.privacy": "Политика конфиденциальности",

  "waitlist.noContact.title": "Почту не спрашиваем",
  "waitlist.noContact.text":
    "Для России и Беларуси мы не храним почту и другие контакты: закон о персональных данных требует хранить их на сервере в России, а наш сервер за её пределами. Мы просто посчитаем вашу заявку. Новости — в приложении и в нашем Telegram-канале.",
  "waitlist.quick.label": "Сколько вы готовы платить за 30 дней Studio?",
  "waitlist.quick.1200": "1 200 ₽",
  "waitlist.quick.1600": "1 600 ₽",
  "waitlist.quick.1950": "1 950 ₽",
  "waitlist.quick.no": "Пока не планирую платить",
  "waitlist.quick.hint": "Цена без НДС. Оплата в вашем регионе появится позже.",

  "waitlist.role.label": "Чем вы занимаетесь",
  "waitlist.role.editor": "Монтаж и моушн-дизайн",
  "waitlist.role.creator": "Веду свой канал",
  "waitlist.role.smm": "SMM или агентство",
  "waitlist.role.other": "Другое",
  "waitlist.claude.label": "Есть подписка Claude (Pro или Max)?",
  "waitlist.claude.yes": "Да",
  "waitlist.claude.no": "Нет",
  "waitlist.claude.unsure": "Не знаю",

  "waitlist.submit": "Записаться",
  "waitlist.done.title": "Вы в списке",
  "waitlist.done.text": "Напишем, когда откроется бета.",
  "waitlist.done.noContact": "Заявка учтена. Новости — в приложении и в нашем Telegram-канале.",
  "waitlist.channel": "Открыть канал",

  "waitlist.survey.title": "Четыре вопроса о цене",
  "waitlist.survey.lead": "Они помогут назначить честную цену. Займёт минуту; ответы смотрим только в общей сводке.",
  "waitlist.survey.product.studio":
    "Речь о Gargona Studio на 30 дней: монтаж, моушн и генерация в одном окне, мозг — ваша подписка Claude.",
  "waitlist.survey.product.cloud":
    "Речь о Gargona на 30 дней с нашим ИИ-режиссёром: монтаж, моушн и генерация в одном окне, мозг уже в цене (примерно 10–20 роликов в месяц).",
  "waitlist.survey.currency": "Валюта",
  "waitlist.survey.q.tooCheap": "При какой цене это покажется настолько дешёвым, что вы усомнитесь в качестве?",
  "waitlist.survey.q.cheap": "При какой цене это будет выгодной покупкой?",
  "waitlist.survey.q.expensive": "При какой цене это начнёт казаться дорогим, но вы всё ещё подумаете о покупке?",
  "waitlist.survey.q.tooExpensive": "При какой цене это будет слишком дорого и вы точно не купите?",
  "waitlist.survey.perMonth": "за 30 дней",
  "waitlist.survey.submit": "Отправить ответы",
  "waitlist.survey.skip": "Пропустить",
  "waitlist.survey.thanks": "Спасибо! Ответы записаны.",
} as const;

type Source = typeof ruWaitlist;
export type WaitlistDict = { [K in keyof Source]: Source[K] extends string ? string : PluralMsg };
