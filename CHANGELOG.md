# Changelog

What's new in each Gargona release, in Russian, Uzbek (Latin) and English. `scripts/release.mjs` copies
the list items of the version being built into `release.json` (the site's «Что нового» on /download).
Format: `## <version> — <YYYY-MM-DD>`, then `### ru`, `### uz`, `### en` with one `- ` item per line.
Uzbek uses ʻ (U+02BB) in oʻ / gʻ and ʼ (U+02BC) for the tutuq belgisi, never a plain apostrophe.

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
