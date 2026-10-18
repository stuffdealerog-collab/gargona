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
- Режим «Быстрый»: опишите идею или дайте файлы — Claude соберёт два черновика, разных по решениям (начало, порядок, музыка, темп); выберите один или нажмите «Открыть в Про».
- Вкладка «Брак»: найденный брак становится заметкой на кадре; на кнопке «Исправить» видна цена, «Это намеренно» запоминает ваш выбор.
- В паспорте медиа можно отметить «Моя съёмка» и указать лицензию; перед экспортом Gargona предупреждает о лицензиях и непроверенном браке.
- Если код активации не подходит, Gargona объясняет почему: срок, пауза партии, вход через Telegram, лимит или регион.

### uz
- Claudeʼda topilgan boshlarni Gargona Brainʼga faqat siz «Boshlar»da tekshirganingizdan keyin yuklaydi: ishga tushirish buyrugʻi koʻrinadi, oʻzgargan yozuv esa yana tasdiqlashni kutadi.
- «Pro» rejimida Claude boshlar pul sarflashidan, fayllaringizni tashqi xizmatga yuborishdan va 3D previzni finalga oʻtkazishdan oldin soʻraydi.
- YouTube videolari endi yuklab olinmaydi: havola-belgi rasmiy pleyerni taymlayn yonida ochadi.
- Interfeys harakati sozlanadi: «Oddiy», «Studiya» yoki «Oʻchiq».
- Claude soʻragan FFmpeg faqat fayllar va ochiq manzillar bilan ishlaydi, kalitlar va sozlamalarni hech qachon ochmaydi.
- «Tezkor» rejimi: gʻoyani yozing yoki fayllarni bering — Claude qarorlari bilan farq qiladigan ikkita qoralama yigʻadi (boshlanish, tartib, musiqa, temp); bittasini tanlang yoki «Proʼda ochish»ni bosing.
- «Nuqson» yorligʻi: topilgan nuqson kadrdagi izohga aylanadi; «Tuzatish» tugmasida narx koʻrinadi, «Bu ataylab» tanlovingizni eslab qoladi.
- Media pasportida «Oʻzim suratga olganman» deb belgilash va litsenziyani koʻrsatish mumkin; eksportdan oldin Gargona litsenziyalar va tekshirilmagan nuqsonlar haqida ogohlantiradi.
- Faollashtirish kodi mos kelmasa, Gargona sababini tushuntiradi: muddat, partiya pauzasi, Telegram orqali kirish, limit yoki hudud.

### en
- Heads found in Claude are loaded into the Brain only after you check them in Heads: you see the launch command, and a changed record waits for your confirmation again.
- In Pro mode Claude asks before a head spends money, before your files go to an outside service and before 3D previz moves to final.
- YouTube videos are no longer downloaded: a link marker opens the official player next to the timeline.
- Interface motion is a setting: Standard, Studio or Off.
- FFmpeg run for Claude works only with files and public addresses and never opens keys or settings.
- Fast mode: describe an idea or give files — Claude builds two drafts that differ by decisions (opening, order, music, pace); pick one or press Open in Pro.
- Defects tab: a defect found becomes a note on the frame; the Fix button shows its price, and «It is intentional» remembers your choice.
- The media passport can mark «My own footage» and set a licence; before an export Gargona warns about licences and defects it could not check.
- When an activation code does not fit, Gargona says why: expired, batch on hold, Telegram sign-in needed, a limit or the region.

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
