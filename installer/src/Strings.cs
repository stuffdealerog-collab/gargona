using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;

namespace Gargona.Setup
{
    /// <summary>
    /// UI copy in RU (primary), UZ (Latin; ʻ U+02BB and ʼ U+02BC, never ASCII apostrophes) and EN.
    /// "\n" marks the designed line breaks of display titles. «Gargona» is replaced by the product name
    /// for the QA flavour; the wordmark itself is always the Latin «gargona».
    /// </summary>
    static class Strings
    {
        public static string Lang = "ru";
        public static string Product = "Gargona";

        public static string Detect()
        {
            string n = CultureInfo.CurrentUICulture.Name.ToLowerInvariant();
            if (n.StartsWith("ru")) return "ru";
            if (n.StartsWith("uz")) return "uz";
            return "en";
        }

        public static string WindowTitle(BuildInfo info)
        {
            string p = Product;
            Product = info.Product;
            try
            {
                return T("window.title");
            }
            finally
            {
                Product = p;
            }
        }

        static readonly Dictionary<string, string[]> D = new Dictionary<string, string[]>
        {
            // key                       RU                                   UZ                                         EN
            ["window.title"] = new[] { "Установка Gargona", "Gargona oʻrnatuvchisi", "Gargona Setup" },
            ["brand.line"] = new[] { "Много голов. Один взгляд.", "Koʻp bosh. Bitta nigoh.", "Many heads. One gaze." },

            ["welcome.title"] = new[] { "Студия, где\nмонтирует Claude", "Claude montaj\nqiladigan studiya", "The studio where\nClaude edits" },
            ["welcome.sub"] = new[] {
                "Монтаж, моушн-дизайн и генерация в одном окне.\nClaude работает на вашей подписке — без ключей.",
                "Montaj, motion-dizayn va generatsiya bitta oynada.\nClaude sizning obunangizda ishlaydi — kalitsiz.",
                "Editing, motion design and generation in one window.\nClaude runs on your own subscription — no keys." },
            // what the subtitle does not say already
            ["chip.claude"] = new[] { "Claude Desktop и Claude Code", "Claude Desktop va Claude Code", "Claude Desktop & Claude Code" },
            ["chip.4k"] = new[] { "Экспорт в 4K", "4K eksport", "4K export" },

            ["btn.install"] = new[] { "Установить", "Oʻrnatish", "Install" },
            ["btn.options"] = new[] { "Параметры", "Sozlamalar", "Options" },
            ["btn.update"] = new[] { "Обновить", "Yangilash", "Update" },
            ["btn.reinstall"] = new[] { "Переустановить", "Qayta oʻrnatish", "Reinstall" },
            ["btn.open"] = new[] { "Открыть Gargona", "Gargonani ochish", "Open Gargona" },
            ["btn.openShort"] = new[] { "Открыть", "Ochish", "Open" },
            ["btn.installV"] = new[] { "Всё равно установить {v}", "Baribir {v} versiyasini oʻrnatish", "Install {v} anyway" },
            ["btn.redownload"] = new[] { "Скачать заново", "Qayta yuklab olish", "Download again" },
            ["btn.pickFolder"] = new[] { "Выбрать другую папку", "Boshqa papkani tanlash", "Pick another folder" },
            ["btn.closeApp"] = new[] { "Закрыть Gargona", "Gargonani yopish", "Close Gargona" },
            ["btn.launch"] = new[] { "Запустить Gargona", "Gargonani ishga tushirish", "Launch Gargona" },
            ["btn.close"] = new[] { "Закрыть", "Yopish", "Close" },
            ["btn.retry"] = new[] { "Повторить", "Qayta urinish", "Retry" },
            ["btn.log"] = new[] { "Открыть журнал", "Jurnalni ochish", "Open log" },
            ["btn.support"] = new[] { "Поддержка", "Yordam", "Support" },
            ["btn.change"] = new[] { "Изменить", "Oʻzgartirish", "Change" },

            ["opt.folder"] = new[] { "Папка установки", "Oʻrnatish papkasi", "Install folder" },
            ["opt.desktop"] = new[] { "Ярлык на рабочем столе", "Ish stolida yorliq", "Desktop shortcut" },
            ["opt.launch"] = new[] { "Запустить после установки", "Oʻrnatilgach ishga tushirish", "Launch when finished" },
            ["opt.folderBad"] = new[] { "Сюда нельзя записывать — выберите другую папку", "Bu papkaga yozib boʻlmaydi — boshqasini tanlang", "Can’t write here — pick another folder" },
            ["opt.folderUser"] = new[] { "Здесь ваши файлы — выберите другую папку", "Bu yerda fayllaringiz bor — boshqa papkani tanlang", "Your own files live here — pick another folder" },
            ["opt.folderFixed"] = new[] { "Обновление ставится в ту же папку", "Yangilanish oʻsha papkaga oʻrnatiladi", "The update goes into the same folder" },
            ["picker.title"] = new[] { "Куда установить Gargona", "Gargona qayerga oʻrnatilsin", "Where to install Gargona" },
            ["picker.ok"] = new[] { "Выбрать папку", "Papkani tanlash", "Select folder" },

            // + the tools the studio fetches on first launch (FFmpeg, speech, yt-dlp): ≈0.9 GB, ≈2.2 GB with an NVIDIA GPU
            ["footer.version"] = new[] { "Версия {v} · {size} + 1–2 ГБ при первом запуске", "Versiya {v} · {size} + birinchi ishga tushirishda 1–2 GB", "Version {v} · {size} + 1–2 GB on first launch" },
            ["footer.brand"] = new[] { "Нейрозумер", "Neyrozumer", "Neyrozumer" },
            ["footer.terms"] = new[] { "Условия", "Shartlar", "Terms" },

            ["update.title"] = new[] { "Обновить до {v}", "{v} versiyasiga\nyangilash", "Update to {v}" },
            ["update.sub"] = new[] {
                "Сейчас установлена {old}. Проекты\nи настройки останутся на месте.",
                "Hozir {old} oʻrnatilgan. Loyihalar\nva sozlamalar joyida qoladi.",
                "Version {old} is installed. Your projects\nand settings stay where they are." },
            ["reinstall.title"] = new[] { "Gargona уже\nустановлена", "Gargona allaqachon\noʻrnatilgan", "Gargona is\nalready installed" },
            ["reinstall.sub"] = new[] {
                "Версия {v} уже на этом компьютере.\nПереустановка не тронет проекты.",
                "{v} versiyasi bu kompyuterda bor.\nQayta oʻrnatish loyihalarga tegmaydi.",
                "Version {v} is already on this computer.\nReinstalling won’t touch your projects." },
            ["newer.title"] = new[] { "Установлена более\nновая версия", "Yangiroq versiya\noʻrnatilgan", "A newer version\nis installed" },
            ["newer.sub"] = new[] {
                "На компьютере уже Gargona {old} — она новее.\nСтавьте {v}, только если попросила поддержка.",
                "Kompyuterda yangiroq Gargona ({old}) bor.\n{v} versiyasini faqat yordam xizmati soʻrasa oʻrnating.",
                "This computer already has the newer Gargona {old}.\nInstall {v} only if support asked you to." },
            ["running.title"] = new[] { "Закройте Gargona,\nчтобы продолжить", "Davom etish uchun\nGargonani yoping", "Close Gargona\nto continue" },
            ["running.sub"] = new[] {
                "Студия сейчас открыта. Сохраните работу —\nмы вежливо попросим её закрыться.",
                "Studiya hozir ochiq. Ishingizni saqlang —\nkeyin uni yopishni soʻraymiz.",
                "The studio is open. Save your work —\nwe’ll politely ask it to close." },
            ["running.wait"] = new[] { "Ждём, пока Gargona закроется…", "Gargona yopilishini kutyapmiz…", "Waiting for Gargona to close…" },
            ["running.stuck"] = new[] { "Не закрывается? Закройте окно Gargona вручную.", "Yopilmayaptimi? Gargona oynasini qoʻlda yoping.", "Still open? Close the Gargona window yourself." },
            ["running.bridges"] = new[] {
                "Claude сейчас подключён к Gargona — на время установки связь прервётся.",
                "Claude hozir Gargonaga ulangan — oʻrnatish paytida aloqa uziladi.",
                "Claude is connected to Gargona — the link drops while it installs." },
            ["running.badge"] = new[] { "Gargona открыта", "Gargona ochiq", "Gargona is open" },

            // the real phases of Installer.InstallJob: verify the embedded Core, the Core copies, check, shortcuts
            ["stage.0"] = new[] { "Проверяю установщик", "Oʻrnatuvchi tekshirilmoqda", "Checking the installer" },
            ["stage.1"] = new[] { "Копирую файлы студии", "Studiya fayllari koʻchirilmoqda", "Copying the studio’s files" },
            ["stage.2"] = new[] { "Проверяю установку", "Oʻrnatish tekshirilmoqda", "Checking the install" },
            ["stage.3"] = new[] { "Создаю ярлыки", "Yorliqlar yaratilmoqda", "Creating shortcuts" },
            ["install.hint"] = new[] { "Можно свернуть окно — установка продолжится", "Oynani yigʻib qoʻyishingiz mumkin — oʻrnatish davom etadi", "You can minimise this window — the install keeps going" },
            ["install.busy"] = new[] { "Подождите — установка ещё идёт", "Kuting — oʻrnatish hali davom etmoqda", "Hold on — the install is still running" },

            ["done.title"] = new[] { "Gargona установлена", "Gargona oʻrnatildi", "Gargona is installed" },
            ["done.titleUpdated"] = new[] { "Gargona обновлена", "Gargona yangilandi", "Gargona is updated" },
            ["done.sub"] = new[] { "Осталось докачать инструменты (1–2 ГБ) — студия сделает это сама.", "Qolgan vositalarni (1–2 GB) studiyaning oʻzi yuklab oladi.", "The studio fetches its remaining tools (1–2 GB) by itself." },
            ["done.subUpdated"] = new[] { "Проекты и настройки на месте — можно продолжать.", "Loyihalar va sozlamalar joyida — davom etishingiz mumkin.", "Your projects and settings are right where you left them." },
            ["done.launching"] = new[] { "Открываю студию…", "Studiyani ochyapman…", "Opening the studio…" },

            ["error.title"] = new[] { "Не получилось\nустановить", "Oʻrnatib\nboʻlmadi", "Installation\nfailed" },
            ["error.disk"] = new[] {
                "Не хватает места на диске {drive} — нужно {need}, свободно {free}. Освободите место или выберите другую папку.",
                "{drive} diskida joy yetmaydi — {need} kerak, {free} boʻsh. Joy boʻshating yoki boshqa papkani tanlang.",
                "Not enough space on drive {drive} — {need} needed, {free} free. Free up some space or pick another folder." },
            ["error.folder"] = new[] {
                "Нет доступа к этой папке:\n{dir}",
                "Bu papkaga yozib boʻlmaydi:\n{dir}",
                "Can’t write to this folder:\n{dir}" },
            ["error.folderUser"] = new[] {
                "Здесь ваши файлы — программы сюда не ставятся:\n{dir}",
                "Bu yerda sizning fayllaringiz bor — dasturlar bu yerga oʻrnatilmaydi:\n{dir}",
                "Your own files live here — apps don’t go into this folder:\n{dir}" },
            ["error.busy"] = new[] {
                "Уже идёт другая установка Gargona. Дождитесь, пока она закончится.",
                "Gargonaning boshqa oʻrnatilishi davom etmoqda. U tugashini kuting.",
                "Another Gargona install is running. Wait until it finishes." },
            ["error.core"] = new[] {
                "Установщик завершился с кодом {code}. Подробности — в журнале.",
                "Oʻrnatuvchi {code} kodi bilan yakunlandi. Tafsilotlar jurnalda.",
                "The installer exited with code {code}. Details are in the log." },
            // The Core exits with 2 when the running Gargona could not be closed or the old version not removed.
            ["error.core2"] = new[] {
                "Не удалось закрыть Gargona или убрать прошлую версию. Закройте Gargona и нажмите «Повторить».",
                "Gargona yopilmadi yoki oldingi versiyasi olib tashlanmadi. Gargonani yoping va «Qayta urinish»ni bosing.",
                "Couldn’t close Gargona or remove the previous version. Close Gargona and press Retry." },
            ["error.running"] = new[] {
                "Gargona всё ещё открыта. Закройте её и нажмите «Повторить».",
                "Gargona hali ochiq. Uni yoping va «Qayta urinish»ni bosing.",
                "Gargona is still open. Close it and press Retry." },
            ["error.payload"] = new[] {
                "Файл установщика повреждён. Скачайте его заново с сайта «Нейрозумер».",
                "Oʻrnatuvchi fayli shikastlangan. Uni «Neyrozumer» saytidan qayta yuklab oling.",
                "This installer file is damaged. Download it again from the Neyrozumer site." },
            ["error.missing"] = new[] {
                "Установка закончилась, но Gargona не появилась в папке:\n{dir}",
                "Oʻrnatish tugadi, lekin Gargona bu papkada paydo boʻlmadi:\n{dir}",
                "The install finished, but Gargona didn’t appear in:\n{dir}" },
            ["error.unexpected"] = new[] {
                "Что-то пошло не так. Подробности — в журнале.",
                "Nimadir notoʻgʻri ketdi. Tafsilotlar jurnalda.",
                "Something went wrong. Details are in the log." },
            ["error.launch"] = new[] {
                "Gargona установлена, но не запустилась. Откройте её из меню «Пуск».",
                "Gargona oʻrnatildi, lekin ishga tushmadi. Uni «Start» menyusidan oching.",
                "Gargona is installed but didn’t start. Open it from the Start menu." },

            ["win.min"] = new[] { "Свернуть", "Yigʻish", "Minimise" },
            ["win.close"] = new[] { "Закрыть", "Yopish", "Close" },
        };

        static int Idx => Lang == "uz" ? 1 : Lang == "en" ? 2 : 0;

        static readonly Regex ProductWord = new Regex("Gargona([a-zʻʼ]?)", RegexOptions.CultureInvariant);

        public static string T(string key)
        {
            if (!D.TryGetValue(key, out var v)) return key;
            string s = v[Idx];
            // the QA flavour: «Gargona QA»; a UZ suffix after the acronym takes the apostrophe («Gargona QAʼni»)
            if (Product != "Gargona") s = ProductWord.Replace(s, m => m.Groups[1].Value.Length > 0 ? Product + "ʼ" + m.Groups[1].Value : Product);
            return s;
        }

        /// <summary>A path shortened in the middle to fit one line: «C:\Users\…\Programs\Gargona».</summary>
        public static string ShortPath(string path, int max = 52)
        {
            if (string.IsNullOrEmpty(path) || path.Length <= max) return path ?? "";
            var parts = path.Split('\\');
            if (parts.Length < 4) return path.Substring(0, max / 2 - 1) + "…" + path.Substring(path.Length - max / 2);
            string head = parts[0] + "\\" + parts[1];
            string tail = parts[parts.Length - 1];
            for (int i = parts.Length - 2; i > 1; i--)
            {
                string t = parts[i] + "\\" + tail;
                if (head.Length + 3 + t.Length > max) break;
                tail = t;
            }
            string r = head + "\\…\\" + tail;
            return r.Length <= max + 8 ? r : "…" + path.Substring(path.Length - max);
        }

        public static string T(string key, params (string k, string v)[] args)
        {
            string s = T(key);
            foreach (var (k, val) in args) s = s.Replace("{" + k + "}", val ?? "");
            return s;
        }

        /// <summary>Bytes in the UI language: «182 МБ», «1,2 ГБ» (RU/UZ decimal comma, non-breaking space).</summary>
        public static string Size(long bytes)
        {
            string[] u = Lang == "ru" ? new[] { "Б", "КБ", "МБ", "ГБ" } : new[] { "B", "KB", "MB", "GB" };
            double v = Math.Max(0, bytes);
            int i = 0;
            while (v >= 1024 && i < u.Length - 1) { v /= 1024; i++; }
            var ci = Lang == "en" ? CultureInfo.InvariantCulture : CultureInfo.GetCultureInfo("ru-RU");
            string n = v >= 100 || i == 0 ? Math.Round(v).ToString("0", ci) : v.ToString("0.#", ci);
            return n + " " + u[i];
        }

        /// <summary>«42 %» in RU (non-breaking space, DESIGN §3.5), «42%» in UZ/EN.</summary>
        public static string PercentSign => Lang == "ru" ? " %" : "%";
    }
}
