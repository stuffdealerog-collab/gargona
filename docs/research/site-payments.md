# Сайт подписки «Нейразумер» для Gargona: исследование (подготовка к S7)

Дата: 2026-10-11. Проект не менялся, приложение не запускалось. Две копии `electron.exe`, которые сейчас работают, запущены не мной, и я их не трогал. Черновые данные лежат в `C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\site-research\`:
- `site-measurements.json` — шрифты, цвета и кегли сайтов-референсов, снятые через `getComputedStyle`;
- `fonts-cyrillic-check.txt` — какие модные шрифты Google Fonts поддерживают кириллицу;
- `lava-top-openapi.yaml` — официальная спецификация API lava.top версии 1.22.0.

## 0. Главные решения

1. **Дизайн.** Светлый редакционный стиль «бумага», с чёрными блоками-«сценами» для видео. Это прямое продолжение стиля приложения «Folio». Все прямые конкуренты (Linear, Raycast, Vercel, Higgsfield, Krea, Cursor) тёмные, поэтому светлый сайт сразу выделится.
   - Лиловый `#b3a9ff` означает только Claude: змея-курсор, которая сама монтирует таймлайн. Красный `#ff4f3f` — только заметки креатора. Цвета несут смысл так же, как в приложении.
   - Шрифты обязательно с кириллицей. Fraunces, Instrument Serif, Newsreader, Bricolage, Space Grotesk и Syne кириллицы не имеют.
2. **Оплата (если у владельца пока нет юрстатуса).**
   - Основной канал — **Tribute**: подписка на закрытый канал «Gargona Pro». Вебхук приходит с `telegram_user_id` и `expires_at`, подпись HMAC. Комиссия автору 10%.
   - Запасной канал и оплата картой на сайте — **lava.top**: 8%, RUB через карты и СБП, USD/EUR, PayPal, периоды MONTHLY/90/180/YEAR.
   - Внутри Telegram — **Telegram Stars** через своего бота. Цифровые товары в ботах Telegram разрешено продавать только за Stars.
   - Криптовалюта — **Crypto Pay** разовыми счетами за 1, 3 или 12 месяцев. Автопродления там нет.
   - Когда владелец оформит самозанятость в РФ, стоит добавить Robokassa или Prodamus (3–3,8%, чеки в «Мой налог» уходят автоматически). Если оформит ИП (ЯТТ) или юрлицо в Узбекистане — Payme Subscribe API.
3. **Лицензия.** Аккаунт привязан к Telegram ID; email — запасной вариант для покупателей lava.top. Приложение привязывается через глубокую ссылку на бота или через код устройства. Сервер выдаёт короткоживущий лицензионный токен с подписью Ed25519. Приложение проверяет его офлайн и раз в сутки обновляет через `/api/license`. Ключи `GRG-…` остаются для крипты и ручных продаж.
4. **Стек.**
   - Next.js 16.4 + Drizzle 0.45 + SQLite локально, Postgres или SQLite + Litestream в продакшне.
   - Вход: Telegram Login (новый OIDC, `oauth.telegram.org`) и email magic link в запас.
   - Для российской аудитории нельзя ставить Cloudflare-прокси (РФ режет трафик до 16 КБ на запрос). Vercel с собственным доменом тоже рискован: на часть его IP есть жалобы на блокировку. Лучше VPS с Docker и Caddy. Если оператор данных находится в РФ, база должна стоять в РФ по 152-ФЗ.
5. **Риск для самого приложения.** Стандартная лицензия GSAP запрещает использовать GSAP в инструментах, которые позволяют пользователям создавать визуальные анимации без кода. Голова MOTION в Gargona под это определение может подпасть. Для сайта GSAP использовать можно. Подробности в разделе D.

---

## A. Визуальные референсы и приёмы

### A1. Замеры с живых сайтов (окно 1440×900, `getComputedStyle`)

| Сайт | Фон / акцент | Заголовок | Что взять |
|---|---|---|---|
| [linear.app](https://linear.app) | `#08090A`, текст `#F7F8F8` | Inter Variable 510, 38px, трекинг −0,84px | Настоящий интерфейс продукта прямо в первом экране. Редакционные подписи «Fig 0.x» у трёх опор. Блок changelog как доказательство живого продукта. Одна крупная цифра «40 000 команд» и цитаты клиентов. |
| [raycast.com](https://www.raycast.com) | `#07080A` | Inter 600, 64px; акценты GeistMono и JetBrains Mono | Короткий центрированный первый экран. Кнопка скачивания с иконкой ОС и подписью о версии. Остроумные h2 («Take shortcuts, not detours»). |
| [vercel.com](https://vercel.com) | `#000` | Geist 400, 64px, трекинг −3,84px (−6%) | Один светящийся объект-символ по центру. Полоса логотипов клиентов сразу под первым экраном. |
| [framer.com](https://www.framer.com) | `#000` | GT Walsheim Medium, 54px, −2,16px | Первый экран — живой интерфейс агента: поле промпта с выбором модели и свечением. Витрина «Shipped with Framer». Это прямая аналогия для «Claude монтирует». |
| [runway.com](https://runway.com) | медиа во всю ширину | abcNormal 400, 40px (одно семейство на весь сайт) | Дисциплина одного шрифта и видео на весь экран. |
| [higgsfield.ai](https://higgsfield.ai) | `#0F1113`, лайм `#D1FE17` | Space Grotesk 700, 56px, ЗАГЛАВНЫЕ | Сетка из автовоспроизводимых видео, у каждого эффекта своё имя («Melting», «Wild Ride»). |
| [higgsfield.ai/pricing](https://higgsfield.ai/pricing) | — | — | Квиз «Find the best plan» (что делаете → объём → функции → рекомендация тарифа). Кредиты пересчитаны в результат («= 300 генераций»). Переключатель месяц/год со скидкой 30%. Бейдж «BEST VALUE». Подпись «Save $240». |
| [krea.ai](https://www.krea.ai) | `#101010` | Suisse Intl 450, 60px, −1,5px | Главная страница — сама оболочка приложения: боковая панель и около 80 видео-плиток. |
| [cursor.com/pricing](https://cursor.com/pricing) | тёплый чёрный `rgb(20,18,11)` | CursorGothic 400, 52px | Четыре колонки, а подуровни Pro/Pro+/Ultra переключаются внутри одной карточки, так что колонок не прибавляется. Разметка JSON-LD `SoftwareApplication` и `FAQPage` для SEO. |
| [raycast.com/pricing](https://www.raycast.com/pricing) | — | — | Месяц/год с выгодой около 20%. Таблица функций со словами «Included / Not included» вместо галочек. Студентам скидка 50%. AI-кредиты по уровням. |
| [granola.ai](https://www.granola.ai) | **белый** | Quadrant (антиква) 400, 86px | Первый экран разделён: слева заголовок с засечками, справа живое окно приложения, где пишутся заметки, плюс картинка-в-картинке видеозвонка. Лучший светлый редакционный образец. |
| [cosmos.so](https://www.cosmos.so) | белый | cosmosOracle 700, 72px | Поле поиска как главный призыв к действию, QR-код на приложение. |

Тренды 2026 года по [SaaSFrame](https://www.saasframe.io/blog/10-saas-landing-page-trends-for-2026-with-real-examples):
- первый экран рассказывает историю и сразу показывает ценность;
- интерактивное превью продукта вместо абстрактной 3D-графики;
- приём «до / после» на разделённом экране;
- закреплённая главная кнопка;
- выразительные антиквенные заголовки.

Свежие Sites of the Day на [Awwwards](https://www.awwwards.com/websites/sites_of_the_day/) — в основном 3D-витрины агентств, для SaaS мало полезного. Godly переехал на [recent.design](https://recent.design).

### A2. Как сделать сайт с Claude без «AI slop»

Официальный навык [frontend-design (SKILL.md)](https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md) и [статья Anthropic](https://claude.com/blog/improving-frontend-design-through-skills) (12.11.2025) объясняют, откуда берётся шаблонный вид: модель тянется к самым частым решениям из обучающих данных (Inter, фиолетовые градиенты на белом). Конкретные правила:
- **Порядок работы.** Сначала короткий план (палитра из 4–6 hex, шрифты, сетка в ASCII). Потом проверить план на шаблонность. Потом строить и сверяться со скриншотами. Первый экран открыть самым характерным для предмета элементом.
- **Типографика.** Одно семейство или два явно разных. Веса брать крайние (100–200 против 800–900), прыжки кегля в 3 раза и больше. Строка короче 80 знаков. Заголовок — активный элемент дизайна, а не нейтральный контейнер.
- **Цвет.** Не использовать «кремовый + терракота», «почти чёрный + кислотный акцент», тонированные почти-чёрные вроде `#111`. Доминирующий цвет плюс резкий акцент.
- **Движение.** Один срежиссированный момент, например загрузка со ступенчатым появлением через `animation-delay`. Не анимировать вход каждой секции и не вешать hover на каждую карточку. Движение в ответ на действие человека — уместно. Учитывать `prefers-reduced-motion`.
- **Запрещённые штампы:**
  - одинаковые скруглённые карточки с одной тенью;
  - разреженные заглавные надписи над заголовками;
  - строки через «·»;
  - моноширинный шрифт для мелких подписей;
  - стрелки «→» в текстах ссылок и кнопок;
  - одно слово-акцент в заголовке;
  - «большая цифра с градиентом» в первом экране;
  - газетная вёрстка с волосяными линиями.
- [Impeccable](https://emelia.io/hub/impeccable-ai-design-skill) (Paul Bakaus) — расширение этого навыка: команды /audit, /polish, детектор из 24 анти-паттернов. Ставится через `npx skills add pbakaus/impeccable`.
- **Цикл со скриншотами.** Playwright MCP: скриншоты на 1440 и 390px, критика, правка, повтор. Скриншот окна стоит меньше 2 тыс. токенов против примерно 10 тыс. за дерево доступности ([heyuan110](https://www.heyuan110.com/posts/ai/2026-07-21-claude-code-screenshot-mcp-frontend-debugging/), [claude-codex.fr](https://claude-codex.fr/en/mcp/workflow-design-playwright/)). В Gargona для этого уже есть `editor.screenshot` и Browser pane.

### A3. Предлагаемое направление: «Folio для сайта»

**Токены** (взяты из `src/renderer/styles.css`):

| Токен | Значение | Роль на сайте |
|---|---|---|
| `--paper` | `#f2f2f0` | основной фон |
| `--paper-ink` | `#0b0b0c` | текст |
| `--stage` | `#000` | чёрные блоки только под видео и интерфейс продукта |
| `--claude` | `#b3a9ff` | только присутствие Claude (змея) |
| `--live` | `#ff4f3f` | только заметки креатора |
| `--hatch` | штриховка из приложения | фактура |

**Шрифты** (кириллица и узбекская латиница с `ʻ` U+02BB проверены по Google Fonts):

| Роль | Шрифт | Примечание |
|---|---|---|
| Заголовки | **Charis SIL** | Наследник Charter, а Charter уже стоит в приложении в `--font-serif` |
| Заголовки, вариант | **Literata** | Вариативный, есть оптический размер, веса 200–900 |
| Интерфейс | **Onest** или **Golos Text** | Сделаны для кириллицы |
| Таймкоды | JetBrains Mono | Только таймкоды в макете продукта, не подписи |

Без кириллицы и поэтому не подходят: Fraunces, Instrument Serif/Sans, Newsreader, Bricolage Grotesque, Space Grotesk, Syne, Hanken, Schibsted, Bodoni Moda, DM Serif Display, Bebas Neue, Gloock, Young Serif.

**Первый экран.**
- Слева антиквенный заголовок, например «Один режиссёр вместо шести подписок».
- Справа чёрная «сцена» с настоящим таймлайном Gargona. По нему ползёт лиловая змея-курсор: берёт клип, режет, кладёт моушн-титр. В кадре висит красная заметка креатора, змея её закрывает.
- Это заранее отрендеренное видео, **смонтированное в самой Gargona** (AV1 + H.264, постер), с лёгкими HTML-оверлеями сверху. Тяжёлого WebGL нет, потому что важны мобильные сети РФ и Узбекистана. Сама плашка «Сделано в Gargona» работает как доказательство.
- Кнопки: «Попробовать 7 дней» и «Скачать для Windows» (иконка ОС, версия). Под ними строка «Работает на вашей подписке Claude».

**Секции:**
1. Головы: edit / motion / ears / eyes и подключённые MCP (Higgsfield, ElevenLabs, GPT Image, Tripo, Blender).
2. Как это работает: бриф → раскадровка → сборка → заметки на кадрах. Это реальная последовательность, поэтому нумерация здесь оправдана.
3. Ролики канала «Нейразумер», сделанные в Gargona.
4. Честное сравнение с CapCut, Descript, Higgsfield и Runway (на основе `docs/CONCEPT.md`).
5. Цены.
6. FAQ.
7. Подвал: оферта, политика ПДн, канал.

**Движение.** GSAP 3.15: ScrollTrigger и SplitText теперь бесплатны ([Webflow](https://webflow.com/blog/gsap-becomes-free)). Один срежиссированный проход змеи при прокрутке и одно ступенчатое появление при загрузке. Всё остальное статично.

**Цены.**
- 2–3 карточки: Trial 7 дней / Pro месяц / Pro год с бейджем «−33%». Переключатель месяц/год, переключатель валют ₽ / UZS / $.
- Под кнопкой — значки способов оплаты: «Карта РФ · СБП · Stars · Крипто · PayPal».
- Таблица функций словами, разметка JSON-LD.
- В FAQ обязательно:
  - нужна ли своя подписка Claude (да);
  - только Windows;
  - как отменить подписку;
  - возвраты;
  - оплата из Узбекистана.
- Цены — гипотеза для проверки: около 990–1 490 ₽ в месяц. Средняя платная подписка в Tribute стоит 580 ₽ ([Sostav](https://www.sostav.ru/publication/mikroblogery-zarabotali-bolee-990-mln-rublej-na-platnykh-telegram-kanalakh-79517.html)).

**Кабинет.**
- Обзор: тариф, дата продления, кнопка «Управлять подпиской», ведущая к провайдеру.
- Устройства: список и отзыв, лимит 2–3.
- Платежи и чеки.
- Загрузки: установщик и заметки к релизам.
- Поле «Ввести ключ».
- Привязки: Telegram и email.
- Кнопка «Открыть в Gargona» по deep link `gargona://`.

---

## B. Платежи для СНГ (на октябрь 2026)

### B1. Сравнение

| Провайдер | Кто может открыть | Комиссия | Подписки (автосписание) | API / вебхуки / подпись | Песочница | Срок старта |
|---|---|---|---|---|---|---|
| **Telegram Stars** (Bot API) | Любой владелец бота | Автор получает **$0,013 за Star** ([ToS 6.2.4](https://telegram.org/tos/bot-developers)). Покупатель платит около $0,02, так что фактически теряется ~35%. Вывод через Fragment в TON; холд 21 день и минимум 1 000 Stars — по сторонним гайдам | Да: `createInvoiceLink` с `subscription_period=2592000` (только 30 дней), цена ≤10 000 Stars. `SuccessfulPayment` содержит `subscription_expiration_date`, `is_recurring`, `is_first_recurring`. Отмена — `editUserStarSubscription`, возврат — `refundStarPayment` ([Bot API](https://core.telegram.org/bots/api#createinvoicelink)) | Обновления бота; вебхук с `secret_token` | Тестовая среда Telegram ([payments-stars](https://core.telegram.org/bots/payments-stars)) | 1 день |
| **Tribute** | Любой автор канала. Оператор TRBT Limited (Кипр) | **10% с автора**, всё включено. Покупатель платит отдельный динамический сбор. Выплаты RUB/EUR дважды в месяц (10 и 25 числа), минимум 3 000 ₽ / 100 €, есть USDT ([условия](https://wiki.tribute.tg/for-content-creators/fees-limits-currencies.md), [tribute.tg](https://tribute.tg)) | Да: подписки на канал, периоды monthly/quarterly/yearly, триалы и подарки | REST `https://tribute.tg/api/v1`, заголовок `Api-Key`. События `newSubscription`, `renewedSubscription`, `cancelledSubscription`, `newDigitalProduct`, `digitalProductRefund`. Подпись `trbt-signature` = HMAC-SHA256 тела, ключ — API key. Повторы 5м→15м→…→8ч в течение ~24 ч ([webhooks](https://wiki.tribute.tg/for-content-creators/api-documentation/webhooks), [OpenAPI](https://tribute.tg/api/v1/openapi/en)) | Нет | 1–2 дня |
| **lava.top** | Частные лица и компании, 95+ стран, ИП не нужен. Lavalane LTD (Кипр) | **8%**. Проверка автора до 7 рабочих дней и 3 успешных платежа; минимальный вывод 20 €/$ или 1 000 ₽ (со слов поддержки; [T-Ж](https://t-j.ru/apps-lava-top/)). Есть жалобы на выводы | Да: `periodicity` MONTHLY / PERIOD_90_DAYS / PERIOD_180_DAYS / PERIOD_YEAR. Провайдеры: SMART_GLOCAL (карты RUB), PAY2ME (СБП), UNLIMINT (карты USD/EUR, Apple Pay), PAYPAL | `POST /api/v3/invoice` (email + offerId), заголовок `X-Api-Key`. События `payment.success/failed`, `subscription.recurring.payment.success/failed`, `subscription.cancelled`, `refund.success`, `chargeback.initiated`. **Подписи HMAC нет**, только Basic или X-Api-Key, поэтому статус надо перепроверять через `GET /api/v1/invoices/{id}` ([Swagger](https://gate.lava.top/docs), сохранён в `lava-top-openapi.yaml`) | Не описана | Около недели |
| **ЮKassa** | Самозанятые: лимит 2,4 млн ₽ в год, 500 тыс. ₽ в месяц с карт, платить могут только физлица ([страница](https://yookassa.ru/samozanyatym/)). ИП и ООО | Самозанятым 3,5% + НДС на комиссию. ИП/ООО 2,8% + 1% за чек ([тарифы](https://yookassa.ru/fees/)) | Да, но включает менеджер. В тестовом магазине работает по умолчанию ([автоплатежи](https://yookassa.ru/developers/payment-acceptance/scenario-extensions/recurring-payments/basics)) | API v3 и HTTP-уведомления. Подписи нет: белый список IP и перепроверка платежа через API | Тестовый магазин | 1–3 дня. Чеки самозанятый формирует сам через «Мой налог» |
| **Robokassa** | Самозанятые, ИП, ООО | Самозанятым: карты РФ 3,4%, СБП 3,0%, иностранные карты 9,9%. Подключение 0 ₽, НДС не берётся. Чеки «Робочеки СМЗ» включены ([тарифы](https://robokassa.com/payments/tarify/)) | Да, по заявке в поддержку со скриншотом страницы согласия ([плагин WP](https://wordpress.org/plugins/robokassa-subscriptions/)) | Result URL с подписью по Password2 | Да (IsTest) | 1–3 дня |
| **Prodamus** | Самозанятые, ИП, ООО | 3,8% (по акции 3%), международные платежи 10%. Подключение 10 000 ₽ (по акции 0 ₽ самозанятым) ([prodamus.ru](https://prodamus.ru/)) | Да, клубный функционал. Об автосписаниях лучше сказать сразу при регистрации | Вебхуки с подписью (детали в документации, не проверял) | — | 1–3 дня. Чеки уходят в «Мой налог» автоматически |
| **CloudPayments** | ИП и ООО; самозанятые — не подтверждено | Индивидуально, пример 2,6% | Да: Subscriptions API, интервалы Day/Week/Month | Basic Auth (Public ID : API Secret); уведомления Check/Pay/Fail/Recurrent/Cancel ([документация](https://developers.cloudpayments.ru/)) | Тестовый режим | Договор |
| **Payme / Click / Uzum** (Узбекистан) | Юрлицо или ИП (ЯТТ) ([sayt.uz](https://sayt.uz/en/blog/uzcard-humo-tolov-integratsiya)) | По договору | Payme Subscribe API: токены карт (`cards.create → verify`) + `receipts.create/pay`. Click: card-token API | JSON-RPC, `X-Auth: id:key`; обязательна плашка «Powered by Payme» ([Subscribe API](https://developer.help.paycom.uz/protokol-subscribe-api/)) | `checkout.test.paycom.uz`, SMS-код 666666 | Дни – 2 недели |
| **Stripe** | Для РФ и УЗ недоступен; только через иностранную компанию (Atlas US LLC) ([обзор](https://www.zenind.com/help/post/can-you-open-a-stripe-account-in-uzbekistan-a-guide-for-global-entrepreneurs)) | — | — | — | — | Не рекомендую |
| **Crypto Pay (@CryptoBot)** | Любой | Ставку не нашёл, уточнить | **Нет**, только разовые счета в фиатной оценке (`currency_type=fiat`) | Подпись `crypto-pay-api-signature` = HMAC-SHA256 сырого тела, ключ = SHA256(token) ([обёртка](https://cryptobot-python.readthedocs.io/en/stable/webhook_security.html)). Повторы 3 дня, 17 попыток (v1.5.2, 18.03.2026) | Testnet (@CryptoTestnetBot) | 1 день |
| Wallet Pay | Статус непонятен: в 2026 году @wallet убрали из меню, готовится Gram Wallet ([kod.ru](https://kod.ru/telegram-ubral-wallet/amp)) | — | — | — | — | Не закладываться |

### B2. Правила и законы, которые влияют на схему

- **Telegram ToS 6.2.** Цифровые товары внутри ботов и мини-приложений продаются **только за Stars**, сторонние провайдеры запрещены. Значит, свой бот продаёт только за Stars, а карты принимаются на сайте или через Tribute ([ToS](https://telegram.org/tos/bot-developers)).
- **376-ФЗ (с 1 марта 2026).** Нужен простой способ отозвать согласие на автосписания онлайн, и после отзыва списывать нельзя ([ppc.world](https://ppc.world/news/v-rossii-s-1-marta-zapretyat-avtoprodlenie-podpisok-bez-yavnogo-soglasiya-polzovatelya/)). В кабинете нужна кнопка «Отменить продление», ведущая к провайдеру, и понятное согласие при оформлении.
- **152-ФЗ, ч. 5 ст. 18.** Если оператор данных российский (например, самозанятый в РФ), первичная запись ПДн граждан РФ должна идти в базу на территории РФ, а штрафы выросли ([обзор](https://harant.ru/blog/grazhdanskoe-pravo/pro-personalnye-dannye-v-rabote-yuridicheskih-licz-i-ip-v-2025g-obzor-izmenenij/)).
- **Узбекистан.** С 26.03.2026 обязательная локализация осталась только для биометрии, генетических данных и абонентских данных операторов связи ([kun.uz](https://kun.uz/en/news/2026/03/27/uzbekistan-amends-personal-data-law-to-facilitate-global-payment-systems)).
- **Хранить минимум данных:** Telegram ID, username, email по желанию. Без телефонов, если они не нужны.

### B3. Рекомендация: основной и запасной каналы

**Сценарий 1: юрстатуса пока нет (оптимально для старта).**
1. **Tribute — основной.**
   - Подписка «Gargona Pro» = доступ к закрытому каналу «Нейразумер · Pro» (обновления, пресеты, разборы) **плюс** лицензия на приложение.
   - Вебхук `newSubscription` / `renewedSubscription` с `telegram_user_id` и `expires_at` → обновляем права пользователя. `cancelledSubscription` → флаг «отменено в конце периода».
   - Оплата и отмена происходят внутри Telegram, аудитория канала к этому привыкла, российские карты принимаются в рублях.
2. **lava.top — запасной вариант и оплата с сайта** (покупатели без Telegram, карты USD/EUR, PayPal).
   - Счёт создаётся с `email`; при `payment.success` создаём или находим пользователя по email и шлём magic link для входа и привязки Telegram.
   - Каждый вебхук перепроверяется через `GET /api/v1/invoices/{id}`, потому что HMAC-подписи нет.
3. **Telegram Stars** — для покупок в один клик прямо в боте. 1 000 Stars дают около $13 автору.
4. **Crypto Pay** — разовые оплаты за 1, 3 или 12 месяцев и ключи `GRG-…`.

**Сценарий 2: самозанятый в РФ.** Добавить Robokassa (3,4% / 3,0% по СБП, автоматические чеки) или Prodamus. ЮKassa дешевле только для ИП. Это снижает потери с 8–10% до 3–4%. Tribute оставить ради канала.

**Сценарий 3: ИП (ЯТТ) или ООО в Узбекистане.** Payme Subscribe API (Uzcard/Humo, рекуррентные платежи по токену) и Click.

**Архитектурно** все провайдеры приводятся к одной схеме через интерфейс `PaymentProvider`:

```
createCheckout(user, plan) -> url
verifyWebhook(req) -> NormalizedEvent{
  provider, eventId, kind, userRef{tgId|email}, plan, periodEnd, amount, currency, raw
}
```

Ещё два адаптера:
- `ManualKeyProvider` для ключей;
- **`MockProvider`** для локальной разработки: страница «оплатить» отправляет на тот же маршрут `/api/webhooks/mock` событие, подписанное HMAC с секретом из `.env`. Так весь сквозной путь работает без реальных ключей, как и задумано в S7.

### B4. Как устроена лицензия

- **Личность.**
  - `users` + `identities` (telegram | email). Вход на сайт: Telegram Login — новый OIDC с PKCE по [документации](https://core.telegram.org/widgets/login). Client ID и secret выдаёт BotFather в разделе «Login Widget» / «Web Login». Подпись ID-токена проверяется по JWKS `https://oauth.telegram.org/.well-known/jwks.json`; `iss`, `aud` = ID бота, `exp`.
  - Endpoint userinfo у Telegram нет: все данные лежат в `id_token`. Scope `telegram:bot_access` разрешает боту писать пользователю — пригодится для напоминаний о продлении.
  - Запасной вход — email magic link.
- **Привязка приложения, без паролей.**
  - Вариант А (Telegram-нативный): приложение создаёт `nonce` и открывает `https://t.me/<бот>?start=link_<nonce>`. Бот получает `/start` с `from.id` и привязывает устройство. Приложение опрашивает `/api/device/poll`.
  - Вариант Б (как в GitHub CLI): `POST /api/device/start` → `user_code` → страница `/activate` на сайте → вход → подтверждение.
  - Итог: refresh-токен (в базе хранится только SHA-256 от него, на клиенте — Electron `safeStorage`).
- **Проверка в приложении.**
  - Приложение раз в 24 часа вызывает `GET /api/license` с Bearer-токеном. Сервер возвращает JWT с подписью **Ed25519** (`jose` 6.2): `sub`, `device_id`, `plan`, `features`, `exp` = min(конец периода, сейчас + 7 дней).
  - Приложение проверяет подпись офлайн вшитым публичным ключом. Без сети можно работать 7 дней.
  - Если провайдер не смог продлить подписку — 3 дня льготного периода, потом режим «только просмотр и экспорт с водяным знаком».
- **Лимит устройств:** 2–3, отзыв в кабинете. Ключи `GRG-XXXX-XXXX-XXXX` хранятся хешем, активация добавляет N дней.

---

## C. Стек и модель данных

### C1. Стек (последние версии из npm на 2026-10-11)

| Слой | Выбор | Почему |
|---|---|---|
| Фреймворк | **Next.js 16.4 + React 19.3** | Один проект: статичный лендинг, кабинет и API (вебхуки, лицензия). React 19, как в приложении |
| Альтернатива | Astro 7.3 (лендинг) + Hono 4.13 (API) | Легче, если кабинет минимальный |
| ORM / БД | **Drizzle 0.45** + `better-sqlite3` 13 локально → Postgres (`postgres` 3.4) или SQLite + Litestream на VPS | Одна схема для обеих баз, миграции через drizzle-kit 0.31 |
| Авторизация | **Better Auth 1.7**: generic OIDC для Telegram (отключить запрос userinfo, данные брать из `id_token`) + magic link. Есть `better-auth-telegram` 2.0, но его режим надо проверить | Готовые сессии, CSRF, PKCE |
| Подписи | `jose` 6.2 (Ed25519 JWT), `zod` 4.6 | — |
| Бот | grammY 1.46 | Stars, `/start link_`, напоминания |
| Почта | SMTP (Яндекс/Mail.ru для деловой почты) или Resend 6.32 | Доставка в RU-ящики |
| UI и движение | Tailwind 4.3 (или CSS-переменные как в приложении), GSAP 3.15, Lenis 1.3; three.js 0.186 только если без него никак | — |

### C2. Хостинг для РФ и УЗ

- **Cloudflare.** С 09.06.2025 российские провайдеры режут Cloudflare до 16 КБ на запрос ([The Record](https://therecord.media/cloudflare-russia-restricting-access-crackdown)). Проксировать через Cloudflare нельзя.
- **Vercel.** Жалобы на блокировку IP при собственном домене в РФ шли с декабря 2025 по май 2026 ([форум Vercel](https://community.vercel.com/t/urgent-production-domain-bbqp-pro-is-blocked-in-russia-confirmed-vercel-ip-issue/29141)).
- **Рекомендация:** VPS + Docker Compose (Next.js standalone + Caddy с автоматическим TLS + SQLite/Litestream или Postgres).
  - Оператор в РФ → VPS в РФ (Timeweb Cloud, Selectel), это закрывает и 152-ФЗ.
  - Иначе → ЕС или Казахстан. Перед запуском проверить доступность из РФ и УЗ.
  - Статику и видео отдавать с того же сервера или из S3-совместимого хранилища в той же юрисдикции.

### C3. Минимальная модель данных

```
users(id, created_at, display_name, locale, country, is_admin)
identities(id, user_id→users, provider['telegram'|'email'], provider_uid UNIQUE(provider,provider_uid), username, verified_at)
sessions(id, user_id, token_hash UNIQUE, expires_at, ip, ua)                 -- без сырых токенов
subscriptions(id, user_id, provider, provider_sub_id UNIQUE(provider,provider_sub_id), plan, status['active'|'past_due'|'canceled'|'expired'], current_period_end, cancel_at_period_end, created_at, updated_at)
payments(id, user_id, subscription_id, provider, provider_payment_id UNIQUE(provider,provider_payment_id), amount_minor, currency, status, paid_at, raw_json)
webhook_events(id, provider, event_id UNIQUE(provider,event_id), received_at, signature_ok, processed_at, error, raw_body)   -- идемпотентность и аудит
entitlements(user_id PK, plan, valid_until, source, updated_at)             -- вычисляемый кэш: max(period_end)+grace по всем подпискам и ключам
devices(id, user_id, device_fingerprint_hash, name, platform, app_version, refresh_token_hash, last_seen_at, revoked_at)
device_links(nonce_or_user_code UNIQUE, device_fingerprint_hash, user_id NULL, status, expires_at)
license_keys(id, code_hash UNIQUE, days, plan, created_by, redeemed_by, redeemed_at, note)
audit_log(id, actor_user_id, action, target, at, meta_json)
```

### C4. API

| Маршрут | Назначение |
|---|---|
| `POST /api/checkout/:provider` | Создать оплату |
| `POST /api/webhooks/{tribute\|lava\|stars\|cryptobot\|yookassa\|robokassa\|mock}` | Приём вебхуков |
| `POST /api/device/start`, `GET /api/device/poll` | Привязка устройства |
| `GET /api/license` | Лицензионный JWT |
| `POST /api/keys/redeem` | Активация ключа |
| `GET /api/me` | Данные пользователя |
| `DELETE /api/devices/:id` | Отзыв устройства |
| Страницы | `/`, `/pricing`, `/login`, `/activate`, `/account`, `/account/devices`, `/account/billing`, `/download`, `/legal/{offer,privacy}` |

### C5. Безопасность (минимум)

- Подпись вебхука проверять по **сырому** телу и сравнивать за постоянное время. Где подписи нет (lava.top, ЮKassa), перепроверять статус через API провайдера.
- Идемпотентность через `webhook_events.event_id` и `payments.provider_payment_id`.
- Права выдавать только из перепроверенного события; страницу «успешной оплаты» не считать доказательством.
- В базе хранить только хеши токенов. Приватный ключ Ed25519 — только на сервере (env или файл с правами 600).
- Ограничение частоты для `/api/device/*` и `/api/keys/redeem`.
- Админы задаются списком Telegram ID в env.
- CSP, SameSite=Lax cookies, HSTS.
- Политика ПДн и оферта с явным согласием на автопродление (376-ФЗ). Хранить минимум ПДн.

### C6. Локальный запуск сейчас

`site/` в репозитории: `npm run dev`, `.env` с `MOCK_PAYMENTS=1`, SQLite-файл, сид-скрипт с тестовым пользователем.

Сквозной тест:
1. Вход по тестовому Telegram (мок OIDC) или magic link (ссылка печатается в консоль).
2. `/pricing` → MockProvider.
3. Подписанный вебхук.
4. Активное право доступа.
5. Приложение получает лицензию через `/api/license`.

Песочницы реальных провайдеров: тестовая среда Telegram для Stars, Crypto Pay testnet, тестовый магазин ЮKassa, IsTest у Robokassa, `checkout.test.paycom.uz`. Боевые ключи и публикация сайта остаются за владельцем.

---

## D. Побочные находки

- **Лицензия GSAP.** Стандартная лицензия запрещает «implementation and/or use of GSAP Products in tools that allow users to build visual animations without code» без письменного согласия ([GSAP license](https://gsap.com/community/standard-license/)). Голова MOTION в Gargona (GSAP-композиции, которые Claude собирает за пользователя) под это может подпасть. Варианты:
  - запросить у GSAP письменное разрешение;
  - перейти в моушн-рантайме на MIT-библиотеку (Motion 14, anime.js) или на WAAPI/CSS.

  На сайте GSAP использовать можно.
- **Канал не найден.** Поиск по «Нейразумер» ничего не дал. Нужны ссылка t.me и статистика аудитории (страны), чтобы выбрать сценарий из B3 и валюту по умолчанию.

## Источники (основные)

**Telegram:**
- Bot API: https://core.telegram.org/bots/api#createinvoicelink
- Stars: https://core.telegram.org/bots/payments-stars
- ToS: https://telegram.org/tos/bot-developers
- Login: https://core.telegram.org/widgets/login, https://core.telegram.org/bots/telegram-login

**Tribute:**
- https://tribute.tg
- https://wiki.tribute.tg/for-content-creators/api-documentation/webhooks
- https://tribute.tg/api/v1/openapi/en
- https://wiki.tribute.tg/for-content-creators/fees-limits-currencies.md
- https://wiki.tribute.tg/for-content-creators/info-products-and-content/api-integration.md

**lava.top:** https://lava.top, https://gate.lava.top/docs (`/docs/documentation.yaml`)

**ЮKassa:**
- https://yookassa.ru/fees/
- https://yookassa.ru/samozanyatym/
- https://yookassa.ru/developers/payment-acceptance/scenario-extensions/recurring-payments/basics

**Robokassa, Prodamus, CloudPayments:**
- https://robokassa.com/payments/tarify/
- https://prodamus.ru/
- https://developers.cloudpayments.ru/

**Узбекистан (платежи):** https://developer.help.paycom.uz/protokol-subscribe-api/, https://sayt.uz/en/blog/uzcard-humo-tolov-integratsiya

**Crypto Pay:** https://cryptobot-python.readthedocs.io/en/stable/webhook_security.html

**Законы:**
- 376-ФЗ: https://ppc.world/news/v-rossii-s-1-marta-zapretyat-avtoprodlenie-podpisok-bez-yavnogo-soglasiya-polzovatelya/
- Локализация в УЗ: https://kun.uz/en/news/2026/03/27/uzbekistan-amends-personal-data-law-to-facilitate-global-payment-systems

**Доступность хостинга из РФ:**
- https://therecord.media/cloudflare-russia-restricting-access-crackdown
- https://community.vercel.com/t/urgent-production-domain-bbqp-pro-is-blocked-in-russia-confirmed-vercel-ip-issue/29141

**Дизайн:**
- https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md
- https://claude.com/blog/improving-frontend-design-through-skills
- https://emelia.io/hub/impeccable-ai-design-skill
- https://www.saasframe.io/blog/10-saas-landing-page-trends-for-2026-with-real-examples
- https://webflow.com/blog/gsap-becomes-free
- https://gsap.com/community/standard-license/

**Сайты-референсы:** linear.app, raycast.com(/pricing), vercel.com, framer.com, runway.com, higgsfield.ai(/pricing), krea.ai, cursor.com/pricing, granola.ai, cosmos.so