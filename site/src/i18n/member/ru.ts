/**
 * Member area strings (кабинет, вход, привязка устройства, оплата, админка), Russian = the source of
 * keys for this part. Spread into src/i18n/ru.ts; member/uz.ts and member/en.ts are typed as
 * `MemberDict`, so a missing key in any language fails `npm run typecheck`.
 * Voice: DESIGN.md §7 (calm, «вы» lowercase, infinitive buttons, «ёлочки», no emoji, no hype).
 * Isomorphic module.
 */
import type { PluralMsg } from "../types.ts";
import { ruConsole } from "../console/ru.ts";

export const memberRu = {
  // owner console: issuing, caps, passkeys, journal (К0a) — src/i18n/console/*.ts
  ...ruConsole,
  // ── shell ───────────────────────────────────────────────────────────────────
  "member.nav.label": "Разделы кабинета",
  "member.nav.billing": "Платежи",
  "member.toSite": "На сайт",
  "member.account": "Аккаунт: {name}",
  "member.chip.active": "{plan} · ещё {days}",
  "member.chip.expiring": "Истекает через {days}",
  "member.chip.grace": "Льготный период · {days}",
  "member.chip.expired": "Подписка закончилась",
  "member.chip.none": "Нет подписки",
  "member.chip.manage": "Управлять",
  "member.offline.title": "Нет связи с сервером",
  "member.offline.text":
    "Кабинет не загрузился. Проверьте интернет и повторите. Gargona на компьютере продолжает работать без сети {days} после последней проверки подписки.",
  "member.daysUnit": { one: "день", few: "дня", many: "дней", other: "дня" },

  // ── overview: banners ───────────────────────────────────────────────────────
  "member.banner.paid": "Оплата прошла · {plan} до {date}",
  "member.banner.paidSlow":
    "Платёжная система ещё не прислала подтверждение. Обычно это занимает меньше минуты — обновите страницу чуть позже, деньги не потеряются.",
  "member.banner.paidFailed": "Платёж не прошёл, доступ не изменился. Попробуйте ещё раз или выберите другой способ оплаты.",
  "member.banner.grace": "Продление не прошло. Доступ сохранится ещё {days} — продлите вручную, чтобы не прерывать работу.",
  "member.banner.expired": "Подписка закончилась {date} — продлите её, чтобы продолжить работу в Gargona.",
  "member.banner.renew": "Продлить",

  // ── member card ─────────────────────────────────────────────────────────────
  "member.card.label": "Карта участника",
  "member.card.number": "№ {n}",
  "member.card.no": "Участник",
  "member.card.since": "С нами с",
  "member.card.plan": "Тариф",
  "member.card.share": "Поделиться в Telegram",
  "member.card.shareText": "Я участник № {n} в Gargona — студии, где монтирует Claude.",

  // ── subscription card ───────────────────────────────────────────────────────
  "member.state.active": "Активна",
  "member.state.trial": "Пробный период",
  "member.state.expiring": "Истекает",
  "member.state.grace": "Льготный период",
  "member.state.expired": "Закончилась",
  "member.state.none": "Нет подписки",
  "member.sub.until": "до {date}",
  "member.sub.renewsVia": "Продлится {date} · {provider}",
  "member.sub.chargeFailed": "Списание {date} не прошло · {provider}",
  "member.sub.oneOff": "Без автопродления · {source}",
  "member.sub.expiredOn": "Закончилась {date}",
  "member.sub.none": "Пробный период — {days} бесплатно, без карты.",
  "member.sub.noneNoTrial": "Выберите тариф — оплата проходит на странице платёжной системы.",
  "member.sub.upgrade": "Оформить Pro",
  "member.sub.choose": "Выбрать тариф",
  "member.ring.label": "Осталось {days}",
  "member.cancel.body": "Новых списаний не будет. Подписку можно оформить снова в любой момент.",
  "member.cancel.keep": "Оставить продление",
  "member.cancel.manage": "У этого способа оплаты продление отключается на странице {provider}.",

  // ── app card ────────────────────────────────────────────────────────────────
  "member.app.title": "Приложение",
  "member.app.line": "Gargona {version} для Windows",
  "member.app.download": "Скачать",

  // ── devices ─────────────────────────────────────────────────────────────────
  "member.devices.revokeLabel": "Отвязать «{name}»",
  "member.devices.revokeTitle": "Отвязать «{name}»?",
  "member.devices.revokeBody": "Приложение на этом компьютере попросит войти снова, а место освободится для другого устройства.",
  "member.devices.full": "Все места заняты. Чтобы привязать новый компьютер, отвяжите старый.",
  "member.devices.meta": "{platform} · Gargona {version}",
  "member.devices.linked": "привязано {date}",
  "member.devices.relinked": "Переподключено {time}: прежний вход на этом компьютере закрыт",
  "member.devices.online": "в сети сейчас",
  "member.devicesPage.lead": "Лимит — {count}. Отвяжите старое, чтобы освободить место для нового.",
  "member.devicesPage.offline": "Без интернета приложение работает {days} после последней проверки подписки.",
  "member.link.title": "Привязать новое устройство",
  "member.link.step1": "Установите и откройте Gargona на компьютере.",
  "member.link.step2": "На экране «Подписка» выберите «Войти через Telegram» — приложение покажет код.",
  "member.link.step3": "Введите код здесь или откройте ссылку из приложения.",
  "member.link.continue": "Продолжить",
  "member.link.orKey": "Можно и без кода: введите в приложении ваш ключ лицензии из раздела «Обзор».",

  // ── licence key ─────────────────────────────────────────────────────────────
  "member.key.hint":
    "Введите ключ в Gargona на экране «Подписка» — компьютер привяжется к вашему аккаунту без входа через Telegram. Не передавайте ключ другим.",
  "member.key.rotate": "Сменить ключ",
  "member.key.rotateTitle": "Сменить ключ?",
  "member.key.rotateBody": "Старый ключ сразу перестанет работать. Уже привязанные устройства останутся.",
  "member.key.rotated": "Ключ заменён. Старый больше не работает.",
  "member.key.label": "Ваш ключ лицензии",
  "member.key.redeemLink": "Есть ключ доступа из канала? Активировать",

  // ── payments ────────────────────────────────────────────────────────────────
  "member.payments.all": "Все платежи",
  "member.billing.title": "Подписка и платежи",
  "member.billing.plans": "Тарифы",
  "member.billing.current": "Ваш тариф",
  "member.billing.choose": "Выбрать",
  "member.billing.extend": "Продлить",
  "member.billing.allPlans": "Все тарифы и сравнение",
  "member.redeem.title": "Ключ доступа",
  "member.redeem.hint": "Ключи на дни доступа выдаются в канале и за оплату криптовалютой. Дни добавятся после текущего периода.",

  // ── sign-in methods ─────────────────────────────────────────────────────────
  "member.identity.telegram": "Telegram",
  "member.identity.email": "Email",
  "member.identity.verified": "Подтверждён",
  "member.email.why": "Email нужен для чеков и для оплаты картой через lava.top.",
  "member.email.send": "Прислать ссылку",

  // ── download page ───────────────────────────────────────────────────────────
  "member.dl.steps": "Как начать",
  "member.dl.step1": "Скачайте и запустите установщик.",
  "member.dl.step2": "Откройте Gargona и выберите «Войти через Telegram» или введите ключ лицензии.",
  "member.dl.step3": "Подтвердите привязку здесь, на сайте, — приложение активируется само.",
  "member.dl.released": "Выпущена {date}",
  "member.dl.checksum": "Контрольная сумма",

  // ── help ────────────────────────────────────────────────────────────────────
  "member.help.title": "Помощь",
  "member.help.lead": "Короткие ответы о подписке, устройствах и оплате.",
  "member.help.contact": "Связаться с нами",
  "member.help.support": "Поддержка в Telegram",
  "member.help.mail": "Почта поддержки",
  "member.faq.activate.q": "Как активировать приложение?",
  "member.faq.activate.a":
    "Откройте Gargona → «Подписка» → «Войти через Telegram». Приложение покажет код — подтвердите его на странице привязки или в боте. Другой способ — ввести ключ лицензии из раздела «Обзор».",
  "member.faq.devices.q": "Сколько компьютеров можно подключить?",
  "member.faq.devices.a":
    "Лимит — {count}. Старое устройство отвязывается в разделе «Устройства»: приложение на нём попросит войти снова.",
  "member.faq.offline.q": "Работает ли Gargona без интернета?",
  "member.faq.offline.a":
    "Да. Подписка проверяется при подключении к сети, а без неё приложение продолжает работать {days} после последней проверки.",
  "member.faq.cancel.q": "Как отменить продление?",
  "member.faq.cancel.a":
    "В разделе «Платежи» нажмите «Отменить продление» — доступ сохранится до конца оплаченного периода. У Tribute и Telegram Stars отмена открывается на их стороне.",
  "member.faq.grace.q": "Что будет, если продление не пройдёт?",
  "member.faq.grace.a":
    "Останется {days} льготного доступа, чтобы продлить вручную. Проекты хранятся на вашем компьютере и никуда не пропадают.",
  "member.faq.credits.q": "Нужно ли покупать кредиты на генерации?",
  "member.faq.credits.a": "Нет. Генерации идут через ваши подписки: Claude и сервисы, которые вы подключили. Мы не продаём кредиты.",
  "member.faq.pay.q": "Где вводятся данные карты?",
  "member.faq.pay.a":
    "Только на странице платёжной системы. Мы не видим и не храним данные карты. Доступные способы показаны на странице оплаты.",
  "member.faq.refund.q": "Как вернуть деньги?",
  "member.faq.refund.a": "Условия описаны в документе <refunds>«Возвраты»</refunds>. Напишите в поддержку и укажите дату платежа.",

  // ── sign-in page ────────────────────────────────────────────────────────────
  "signin.legal": "Входя, вы принимаете <offer>оферту</offer> и <privacy>политику конфиденциальности</privacy>.",
  "signin.dev": "Режим разработки",
  "signin.devTelegramOff":
    "Вход через Telegram выключен: задайте TELEGRAM_OIDC_CLIENT_ID и TELEGRAM_OIDC_CLIENT_SECRET или бота в .env.",
  "signin.back.checkout": "После входа вернём вас к оплате.",
  "signin.back.activate": "После входа вернём вас к привязке устройства.",
  "signin.back.app": "После входа откроется кабинет.",

  // ── device activation ───────────────────────────────────────────────────────
  "device.k.computer": "Компьютер",
  "device.k.system": "Система",
  "device.k.version": "Версия",
  "device.k.code": "Код",
  "device.codeShown": "Код из приложения",
  "device.done.title": "Устройство привязано",
  "device.done.ok": "Активировано · {plan} до {date}",
  "device.done.trial": "Активировано · пробный период, ещё {days}",
  "device.done.devices": "Мои устройства",
  "device.done.noAccess": "Подписки пока нет: оформите её, чтобы начать работу в приложении.",
  "device.denied.hint": "Если вы не начинали привязку, ничего делать не нужно.",
  "device.limit.action": "Открыть устройства",
  "device.toDashboard": "Перейти в кабинет",
  "device.again": "Ввести другой код",

  // ── checkout ────────────────────────────────────────────────────────────────
  "pay.redirecting": "Открываю страницу оплаты…",
  "pay.active.oneOff": "Сейчас у вас {plan} до {date}. Новый период начнётся после него.",
  "pay.active.recurring":
    "Сейчас у вас {plan} до {date}. Если меняете тариф, отключите старое продление в кабинете, чтобы не платить дважды.",
  "pay.trial.what": "Все возможности Pro на {days}. Потом выберите тариф или просто перестаньте пользоваться — ничего не спишется.",
  "pay.trial.used": "Пробный период уже использован. Выберите тариф, чтобы продолжить.",
  "pay.allPlans": "Все тарифы",
  "pay.period": "Период",
  "pay.method": "Способ оплаты",
  "pay.secure": "Оплата на странице платёжной системы",
  "pay.mock.merchant": "Получатель",
  "pay.mock.order": "Заказ",

  // ── admin ───────────────────────────────────────────────────────────────────
  "console.lead": "Ключи, пользователи и платежи. Видно только администраторам.",
  "console.refresh": "Обновить",
  "console.empty": "Пока пусто.",
  "console.find": "Найти",
  "console.keys.list": "Выпущенные ключи",
  "console.keys.copyAll": "Скопировать все",
  "console.keys.revokeTitle": "Отозвать ключ {key}?",
  "console.keys.revokeBody": "Ключ перестанет активироваться. Уже начисленные дни останутся у владельца.",
  "console.status.free": "Свободен",
  "console.status.used": "Активирован",
  "console.status.revoked": "Отозван",
  "console.hook.done": "Обработано",
  "console.hook.waiting": "Не обработано",

  // ── admin: issuing caps and CLI batches (К0-0) ───────────────────────────────
  "console.keys.limits": "За сутки выдано {day} из {capDay}, за 30 дней — {month} из {capMonth}. За раз — до {max} ключей по {days} дней.",
  "console.batches": "Партии",
  "console.app": "Приложение",
  "console.app.lead": "Переключатели для приложения: оно получает их при каждой проверке лицензии, а без лицензии — при запуске (/api/app/flags).",
  "console.app.youtube": "Функции YouTube в приложении (метаданные, встроенный плеер, поиск)",
  "console.app.reason": "Причина, которую увидит пользователь, если YouTube выключен",
  "console.app.minVersion": "Минимальная версия приложения для функций YouTube",
  "console.app.telegramAi": "Данные Telegram-каналов для Claude (только после письменного согласия Telegram)",
  "console.app.save": "Сохранить",
  "console.app.saved": "Сохранено. Приложения получат изменения при следующей проверке.",
  "console.batches.lead": "Коды из командной строки (npm run grants:create) не работают, пока вы не подтвердите партию. Подтверждение проверяет потолки выдачи.",
  "console.batches.series": "Серия",
  "console.batches.purpose": "Цель",
  "console.batches.codes": "Коды",
  "console.batches.deadline": "Активировать до",
  "console.batches.approve": "Подтвердить",
  "console.batches.reject": "Отклонить",
  "console.batches.stop": "Остановить",
  "console.batches.approveTitle": "Подтвердить партию «{series}»?",
  "console.batches.approveBody": "Кодов: {count}, дней доступа у каждого: {days}, тариф {plan}. Коды начнут работать; активировать их можно до {date}.",
  "console.batches.rejectTitle": "Отклонить партию «{series}»?",
  "console.batches.rejectBody": "Неактивированные коды партии перестанут работать. Уже активированные останутся у владельцев.",
  "console.batch.status.pending_approval": "Ждёт подтверждения",
  "console.batch.status.active": "Активна",
  "console.batch.status.paused": "На паузе",
  "console.batch.status.revoked": "Отозвана",
  "console.batch.status.expired": "Истекла",
  "console.purpose.tester": "Тестеры",
  "console.purpose.friend": "Друзья",
  "console.purpose.partner": "Партнёры",
  "console.purpose.blogger": "Блогеры",
  "console.purpose.compensation": "Компенсация",
  "console.purpose.giveaway": "Розыгрыш",
  "console.purpose.other": "Другое",
  "console.stat.waitlist": "Лист ожидания",
  "console.stat.batches": "Партий ждут",

  // ── admin: waitlist and price survey (E8.7, R0.2) ───────────────────────────
  "console.waitlist": "Лист ожидания",
  "console.waitlist.total": "Заявок",
  "console.waitlist.withEmail": "С почтой",
  "console.waitlist.noContact": "Без контактов (Россия, Беларусь)",
  "console.waitlist.byCountry": "По странам",
  "console.waitlist.quick": "Ответы о цене Studio (Россия, Беларусь)",
  "console.waitlist.roles": "Кто записался",
  "console.waitlist.country": "Страна",
  "console.waitlist.answer": "Ответ",
  "console.waitlist.count": "Заявок",
  "console.waitlist.survey": "Опрос Ван Вестендорпа",
  "console.waitlist.surveyLead": "Пересечения кривых по сегментам, в целых единицах валюты. Приемлемый диапазон — от PMC до PME. Выводы — от 150 ответов на сегмент.",
  "console.waitlist.segment": "Сегмент",
  "console.waitlist.currency": "Валюта",
  "console.waitlist.responses": "Ответов",
  "console.waitlist.exportEntries": "Скачать заявки (CSV)",
  "console.waitlist.exportSurvey": "Скачать ответы опроса (CSV)",
  "console.waitlist.exportNote": "В файле заявок есть почта: храните его как персональные данные и удаляйте после работы.",
  "console.segment.all": "Все",
  "console.segment.studio": "Studio (свой Claude)",
  "console.segment.start": "Старт (Узбекистан)",
  "console.segment.creator": "Креатор",
  "console.segment.producer": "Продюсер (SMM)",

  // ── /app: declared country (R0.2) ───────────────────────────────────────────
  "member.country.title": "Страна проживания",
  "member.country.text": "Нужна, чтобы предложить подходящий способ оплаты, валюту и посчитать налог. Функции Gargona от страны не зависят.",
  "member.country.none": "Не указана",
  "member.country.save": "Сохранить",
  "member.country.saved": "Сохранено",

  // ── /app/credits: the credit journal (К2 v0, 24 §2.5) ─────────────────────────
  "member.nav.credits": "Кредиты",
  "member.credits.title": "Кредиты",
  "member.credits.lead": "Каждое начисление и списание кредитов. У генераций по API видно, сколько модель стоит оптом и сколько это у нас. Журнал обновляется примерно раз в минуту.",
  "member.credits.balance": "Баланс",
  "member.credits.balanceNote": "По журналу на момент последней записи, включая кредиты в резерве под идущие задачи.",
  "member.credits.bucket.bonus": "Бонус",
  "member.credits.bucket.subscription": "Подписка",
  "member.credits.bucket.pack": "Пакеты",
  "member.credits.sources": "Откуда кредиты",
  "member.credits.accrual.payment": "Оплата",
  "member.credits.accrual.owner": "Код или подарок от нас",
  "member.credits.accrual.refund": "Возврат за задачу",
  "member.credits.accrual.invite": "Приглашение",
  "member.credits.kind.grant": "Начисление",
  "member.credits.kind.renew": "Норма подписки",
  "member.credits.kind.charge": "Списано",
  "member.credits.kind.refund": "Возврат",
  "member.credits.kind.expire": "Сгорело",
  "member.credits.kind.revoke": "Аннулировано",
  "member.credits.filter": "Показать",
  "member.credits.filter.all": "Все записи",
  "member.credits.col.date": "Дата",
  "member.credits.col.what": "Что",
  "member.credits.col.model": "Модель",
  "member.credits.col.price": "Цена",
  "member.credits.col.credits": "Кредиты",
  "member.credits.col.bucket": "Корзина",
  "member.credits.price.both": "оптом {wholesale} · у нас {credits} кр. (≈ {ours})",
  "member.credits.price.ours": "у нас {credits} кр. (≈ {ours})",
  "member.credits.job": "задача {job}",
  "member.credits.refundOf": "возврат списания за задачу {job}",
  "member.credits.brain": "облачный мозг",
  "member.credits.empty": "Записей пока нет. Здесь появятся начисления и списания, когда вы получите кредиты или запустите генерацию в облаке.",
  "member.credits.more": "Показать ещё",
  "member.credits.csv": "Скачать CSV",
} as const;

export type MemberDict = { [K in keyof typeof memberRu]: (typeof memberRu)[K] extends string ? string : PluralMsg };
