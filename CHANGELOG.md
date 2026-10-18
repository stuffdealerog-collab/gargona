# Changelog

What's new in each Gargona release, in Russian, Uzbek (Latin) and English. `scripts/release.mjs` copies
the list items of the version being built into `release.json` (the site's «Что нового» on /download).
Format: `## <version> — <YYYY-MM-DD>`, then `### ru`, `### uz`, `### en` with one `- ` item per line.
Uzbek uses ʻ (U+02BB) in oʻ / gʻ and ʼ (U+02BC) for the tutuq belgisi, never a plain apostrophe.

## 0.3.0 — 2026-10-18

### ru
- Головы, найденные в Claude, Gargona загружает в Brain только после вашей проверки в «Головах»: видна команда запуска, а изменённая запись снова ждёт подтверждения.
- В режиме «Про» Claude спрашивает перед тратами голов, перед отправкой ваших файлов в сторонний сервис и перед переводом 3D-превиза в финал.
- Ролики YouTube больше не скачиваются: метка-ссылка открывает официальный плеер рядом с таймлайном.
- Движение интерфейса настраивается: «Обычный», «Студийный» или «Выкл».
- FFmpeg по просьбе Claude работает только с файлами и открытыми адресами и никогда не открывает ключи и настройки.

### uz
- Claudeʼda topilgan boshlarni Gargona Brainʼga faqat siz «Boshlar»da tekshirganingizdan keyin yuklaydi: ishga tushirish buyrugʻi koʻrinadi, oʻzgargan yozuv esa yana tasdiqlashni kutadi.
- «Pro» rejimida Claude boshlar pul sarflashidan, fayllaringizni tashqi xizmatga yuborishdan va 3D previzni finalga oʻtkazishdan oldin soʻraydi.
- YouTube videolari endi yuklab olinmaydi: havola-belgi rasmiy pleyerni taymlayn yonida ochadi.
- Interfeys harakati sozlanadi: «Oddiy», «Studiya» yoki «Oʻchiq».
- Claude soʻragan FFmpeg faqat fayllar va ochiq manzillar bilan ishlaydi, kalitlar va sozlamalarni hech qachon ochmaydi.

### en
- Heads found in Claude are loaded into the Brain only after you check them in Heads: you see the launch command, and a changed record waits for your confirmation again.
- In Pro mode Claude asks before a head spends money, before your files go to an outside service and before 3D previz moves to final.
- YouTube videos are no longer downloaded: a link marker opens the official player next to the timeline.
- Interface motion is a setting: Standard, Studio or Off.
- FFmpeg run for Claude works only with files and public addresses and never opens keys or settings.

## 0.2.0 — 2026-10-11

### ru
- Новый установщик: один файл с сайта — Gargona устанавливается без прав администратора и сама открывается.
- Сразу после установки студия сама докачивает нужные инструменты (FFmpeg, распознавание речи, видео по ссылке).
- Не нужен Node.js: Claude Desktop и Claude Code подключаются к Gargona напрямую.
- Компоненты в настройках: FFmpeg, распознавание речи (включая узбекскую модель) и Claude Code ставятся прямо из приложения. yt-dlp убран: Gargona не скачивает ролики YouTube.
- Автообновление: новая версия скачивается в фоне (только изменившиеся части) и ставится, когда вы нажмёте «Обновить».
- При удалении Gargona отключается от Claude; ваши проекты и настройки остаются.

### uz
- Yangi oʻrnatuvchi: saytdagi bitta fayl — Gargona administrator huquqlarisiz oʻrnatiladi va oʻzi ochiladi.
- Oʻrnatilgandan soʻng studiya kerakli vositalarni (FFmpeg, nutqni aniqlash, havola orqali video) oʻzi yuklab oladi.
- Node.js kerak emas: Claude Desktop va Claude Code Gargona bilan toʻgʻridan-toʻgʻri ulanadi.
- Sozlamalardagi komponentlar: FFmpeg, nutqni aniqlash (oʻzbek modeli ham) va Claude Code ilovaning oʻzidan oʻrnatiladi. yt-dlp olib tashlandi: Gargona YouTube videolarini yuklab olmaydi.
- Avtomatik yangilanish: yangi versiya fonda yuklanadi (faqat oʻzgargan qismlari) va siz «Yangilash» tugmasini bosganingizda oʻrnatiladi.
- Oʻchirilganda Gargona Claude bilan aloqani uzadi; loyihalaringiz va sozlamalaringiz saqlanib qoladi.

### en
- New installer: one file from the website installs Gargona without administrator rights and opens it.
- Right after the install the studio fetches the tools it needs by itself (FFmpeg, speech recognition, video by link).
- No Node.js needed: Claude Desktop and Claude Code connect to Gargona directly.
- Components in Settings: FFmpeg, speech recognition (including the Uzbek model) and Claude Code install right from the app. yt-dlp is gone: Gargona does not download YouTube videos.
- Auto-update: a new version downloads in the background (only the parts that changed) and installs when you click «Update».
- Uninstalling disconnects Gargona from Claude; your projects and settings stay.
