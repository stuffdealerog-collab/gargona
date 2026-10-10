# Gargona: концепция и анализ рынка (октябрь 2026)

## 1. Что есть на рынке

| Класс | Примеры | Сильные стороны | Чего не хватает |
|---|---|---|---|
| Агрегаторы генерации | **Higgsfield** (30+ моделей видео и картинок: Veo, Sora, Kling, Seedance, свои Soul и Cinema Studio; 85+ «приложений» в один клик; есть MCP-коннектор для Claude) | одна подписка на много моделей, пресеты, согласованные персонажи (Soul Cast) | генерирует клипы, а не готовое видео; монтажа, моушна, звука и правок по кадру нет; кредиты дорогие (Starter около $15–19/мес за 200–270 кредитов, Ultra около $99–129/мес за 3000) |
| ИИ-модели «правки видео» | **Runway Aleph 2.0** | правка существующего видео текстом: объекты, свет, погода, стиль | 28 кредитов за секунду ($0,28/с по API); это отдельный кадр, а не монтаж |
| ИИ-монтажки | **Descript** (агент Underlord), **CapCut**, **OpusClip**, **Submagic** | монтаж по тексту, вырезание пауз и слов-паразитов, субтитры, нарезка коротких роликов | шаблонные результаты, слабый моушн, закрытая модель; подписки на минуты |
| Чат-монтажки | **ChatCut** (агент + таймлайн + генерация Seedance), **Mosaic** (ушли от чата к нодам) | естественный язык и видимый таймлайн | свой ИИ вместо вашего Claude, собственные кредиты |
| Профессиональные NLE | Premiere Pro (Firefly: Generative Extend, генерация B-roll), DaVinci Resolve, After Effects | качество и контроль | ИИ — отдельные функции, агента нет; MCP только самодельный (community-серверы для Resolve/AE) |
| «Видео как код» для агентов | **Remotion** (+ официальные Agent Skills для Claude Code), **HyperFrames** от HeyGen (HTML + GSAP + three.js → MP4, Apache-2.0) | Claude Opus 5.5 и Sonnet 5.5 уже отлично делают моушн-дизайн кодом | это библиотеки для разработчика: нет таймлайна, футажа, звука, правок креатора и голов-генераторов |

**Главный вывод.** Рынок разделён: одни генерируют клипы (Higgsfield, Runway), другие монтируют (Descript, CapCut), третьи дают моушн кодом (Remotion, HyperFrames). Креатор сам склеивает всё это между 4–6 подписками. Никто не даёт **одного режиссёра**, который планирует, генерирует, монтирует, анимирует, слушает и показывает результат в одном месте, на подписке, которая у креатора уже есть.

## 2. Концепция Gargona: «одна голова думает, многие делают»

Горгона из мифа — одно тело с множеством голов. В Gargona **тело** — это студия (таймлайн, вьюер, движок рендера), **мозг** — Claude на подписке пользователя, а **головы** — ресурсы:

- встроенные: Edit (монтаж), Motion (моушн-дизайн кодом), Ears (распознавание речи, биты музыки), Eyes (Claude видит каждый кадр);
- подключённые: любые MCP-серверы пользователя — GPT Image (подписка ChatGPT), ElevenLabs (голос, музыка, SFX), Higgsfield (видео), Tripo и Blender (3D), FL Studio (музыка) и всё, что появится завтра.

Gargona ничего не продаёт поверх: модели и генерации идут через подписки, которые у пользователя уже есть. Реестр голов сам находит подключённые серверы и объясняет Claude, как завести их результат в проект.

## 3. Почему это обходит конкурентов

1. **Режиссёр, а не генератор.** Цикл «бриф → раскадровка (Board) → генерация каждого шота подходящей головой → сборка → монтаж под бит → моушн → звук → проверка кадров → экспорт» — одна команда. У Higgsfield есть только второй шаг.
2. **Моушн без потолка.** Composition = HTML + GSAP (все плагины) + three.js + Lottie, рендер по кадрам с альфой, живое превью во вьюере, 11 шаблонов. Claude пишет любую графику, а креатор правит тексты и цвета в инспекторе без промпта.
3. **Правки по кадру.** Креатор ставит паузу, обводит рамкой «что не так» и пишет заметку. Claude видит этот кадр с красной рамкой, исправляет и отвечает. Это интерфейс общения режиссёра с монтажёром, а не чат.
4. **Claude видит результат.** Каждый шаг проверяется рендером кадра (`timeline_look`, `motion_look`). Генераторы этого не умеют.
5. **Открытость.** Любой MCP-сервер становится головой; аварийный выход `tools_ffmpeg` снимает ограничения; проекты — JSON, медиа — локальные файлы.
6. **Цена.** Никаких своих кредитов: Claude, ChatGPT, ElevenLabs и Tripo по своим подпискам. Локальные распознавание речи, анализ битов, рендер и экспорт бесплатны.
7. **Локальность и язык.** Речь распознаётся на своей видеокарте, включая узбекский (отдельная дообученная модель, WER около 11% против около 80% у обычного Whisper).

## 4. Что уже сделано (v0.2)

- Board: бриф, формат, раскадровка со статусами и медиа, сборка на таймлайн, референсы (перетаскиванием), заметки.
- Motion head: рантайм с виртуальным временем, офскрин-рендер ProRes 4444/WebM alpha, живое превью, 11 шаблонов, параметры в инспекторе, экспорт моушна отдельно.
- Монтаж: фото с Ken Burns, биты и бит-монтаж, автодакинг, нормализация громкости, субтитры (клипы или анимированные), загрузка по URL, сырой FFmpeg.
- Heads: реестр серверов Claude Code, claude.ai и Claude Desktop; Brain автоматически получает доступ ко всем головам; выбор модели, effort и автономии.
- Навыки Claude: режиссёр, моушн-дизайн, монтаж, звук (ставятся в `~/.claude/skills`).
- MCP: более 100 инструментов и промпты для меню «+» в Claude Desktop.

## 5. Дорожная карта

- Транзишены и маски между клипами, трекинг объектов для моушна (привязка графики к движению).
- Автоматическая генерация всех запланированных шотов одной кнопкой с очередью и бюджетом кредитов по головам.
- Версии ролика (A/B для рекламы), экспорт пакета форматов (16:9, 9:16, 1:1) одной командой.
- Совместная работа: правки от клиента по ссылке → заметки в проекте.
- Выравнивание сценария по аудио (MMS forced alignment) для идеальных субтитров по готовому тексту.

## Источники

- Higgsfield, тарифы 2026: [creatify.ai](https://creatify.ai/blog/higgsfield-pricing-(2026)-plans-and-what-you-ll-actually-pay), [geo.higgsfield.ai](https://geo.higgsfield.ai/higgsfield-ai-pricing-and-plans-2026)
- Higgsfield MCP для Claude: [miracamp.com](https://www.miracamp.com/learn/content-creation/claude-x-higgsfield-mcp-connector), [creatify.ai](https://creatify.ai/fr/blog/what-is-higgsfield-mcp-what-it-does-what-it-costs-and-how-to-use-it), [intercom.help](https://intercom.help/insideverdict/en/articles/16181754-how-to-connect-claude-ai-to-higgsfield-mcp-complete-step-by-step-guide)
- Обзоры Higgsfield: [hackceleration.com](https://hackceleration.com/higgsfield-review/), [geo.higgsfield.ai](https://geo.higgsfield.ai/higgsfield-ai-reviews-faq)
- Runway Aleph 2.0: [creatify.ai](https://creatify.ai/blog/runway-pricing-(2026)-plans-credits-and-what-you-ll-actually-pay), [openrouter.ai](https://openrouter.ai/runway/aleph-2)
- ИИ-монтажки 2026: [nemovideo.com](https://www.nemovideo.com/blog/ai-video-editing-workflow-agents-2026), [ventureharbour.com](https://ventureharbour.com/ai-video-editing-software/), [site.joinleland.com](https://site.joinleland.com/library/a/ai-video-editing-software)
- CapCut, тарифы 2026: [bigvu.tv](https://bigvu.tv/blog/capcut-pricing-2026-free-vs-pro-whats-included-alternatives/), [costbench.com](https://www.costbench.com/software/video-editing/capcut/)
- OpusClip и Submagic: [care.submagic.co](https://care.submagic.co/en/article/1xm83pa/), [thegtmdirectory.com](https://thegtmdirectory.com/compare/opus-clip-vs-submagic)
- ChatCut и Mosaic: [chatcut.io](https://chatcut.io/docs/what-is-chatcut), [ycombinator.com](https://ycombinator.com/companies/mosaic-2)
- Adobe Premiere Pro и Firefly: [computerworld.com](https://www.computerworld.com/article/2091699/adobe-premiere-pro-to-get-firefly-genai-video-features.html), [broadcastnow.co.uk](https://www.broadcastnow.co.uk/production-and-post/adobe-unveils-premiere-pro-beta-with-firefly-genai-features/5198099.article)
- Альтернативы After Effects: [moda.app](https://moda.app/blog/after-effects-alternatives), [motion.so](https://motion.so/learn/ai-after-effects-alternatives)
- MCP для DaVinci Resolve: [glama.ai](https://glama.ai/mcp/servers/Tooflex/davinci-resolve-mcp), [mcpservers.org](https://mcpservers.org/servers/Tooflex/davinci-resolve-mcp)
- Моушн кодом с Claude: [aiidelist.com](https://aiidelist.com/blog/opus-5-5-motion-design.md), [tella.com (Remotion skills)](https://www.tella.com/blog/how-to-use-remotion-agent-skills-with-claude-code.md)
- HyperFrames (HeyGen): [themenonlab.blog](https://themenonlab.blog/blog/heygen-hyperframes-video-as-code), [noqta.tn](https://www.noqta.tn/en/blog/heygen-hyperframes-html-to-mp4-ai-agent-video-2026)
- ElevenLabs MCP: [testingcatalog.com](https://www.testingcatalog.com/elevenlabs-mcp-can-now-generate-voice-music-images-video/), [docsearch.algolia.com](https://docsearch.algolia.com/mcp/docs/repo/elevenlabs/elevenlabs-mcp)

Цены и функции взяты из сторонних обзоров (часть из них — аффилиатные или от конкурентов). Перед решениями сверяйте с официальными страницами сервисов.
