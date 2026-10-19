// The words a person sees from the Spira executor (E14.2), in Russian, Uzbek and English.
//
// Names (owner's decision, note 19): the whole thing is «Спира» (Spira in all three languages), one
// block is «Узел» (Tugun, Knot). Never 'graph', 'workflow', 'нода' or 'граф' in these texts: the schema
// id gargona.graph/1 and the field names stay in code only (note 19 §«В коде ничего не переименовываем»).
// test/spira-core.mjs checks every text here for that.

export type SpiraLang = "ru" | "uz" | "en";
export const SPIRA_LANGS: readonly SpiraLang[] = ["ru", "uz", "en"];

export const langOf = (v: unknown): SpiraLang => (v === "uz" || v === "en" ? v : "ru");

type Table = Record<string, Record<SpiraLang, string>>;

/** Where a problem is: one Узел or the Спира itself, with the path inside the file. */
const WHERE: Table = {
  node: { ru: "Узел «{id}» ({path})", uz: "Tugun «{id}» ({path})", en: "Knot «{id}» ({path})" },
  nodeAt: { ru: "Узел №{n} ({path})", uz: "{n}-tugun ({path})", en: "Knot #{n} ({path})" },
  spira: { ru: "Спира ({path})", uz: "Spira ({path})", en: "Spira ({path})" },
};

/** What a value must be (validation). */
const EXPECT: Table = {
  number: { ru: "число от {min} до {max}", uz: "{min}–{max} oraligʻidagi son", en: "a number from {min} to {max}" },
  integer: { ru: "целое число от {min} до {max}", uz: "{min}–{max} oraligʻidagi butun son", en: "a whole number from {min} to {max}" },
  string: { ru: "строка до {max} символов", uz: "{max} belgigacha matn", en: "text up to {max} characters" },
  enum: { ru: "одно из: {values}", uz: "quyidagilardan biri: {values}", en: "one of: {values}" },
  boolean: { ru: "да или нет (true / false)", uz: "ha yoki yoʻq (true / false)", en: "yes or no (true / false)" },
  strings: { ru: "список до {max} строк", uz: "{max} tagacha qatorlar roʻyxati", en: "a list of up to {max} lines" },
  id: { ru: "имя из латинских букв, цифр, _ и - (до 64)", uz: "lotin harflari, raqamlar, _ va - dan iborat nom (64 gacha)", en: "a name of Latin letters, digits, _ and - (up to 64)" },
  object: { ru: "объект {…}", uz: "obyekt {…}", en: "an object {…}" },
  object_size: { ru: "объект {…} до {kb} КБ", uz: "{kb} KB gacha obyekt {…}", en: "an object {…} of up to {kb} KB" },
  list: { ru: "список […]", uz: "roʻyxat […]", en: "a list […]" },
};

/** Validation issues: {where} is one of WHERE. */
const ISSUE: Table = {
  not_object: { ru: "Спира — не объект JSON.", uz: "Spira JSON obyekti emas.", en: "The Spira is not a JSON object." },
  too_big: { ru: "{where}: файл спиры больше {max} КБ.", uz: "{where}: spira fayli {max} KB dan katta.", en: "{where}: the Spira file is larger than {max} KB." },
  schema: { ru: "{where}: это не спира Gargona или её версия новее этой программы.", uz: "{where}: bu Gargona spirasi emas yoki uning versiyasi bu dasturdan yangiroq.", en: "{where}: this is not a Gargona Spira, or its version is newer than this app." },
  required: { ru: "{where}: нужно поле {field}.", uz: "{where}: {field} maydoni kerak.", en: "{where}: {field} is required." },
  type: { ru: "{where}: {field} — {expect}.", uz: "{where}: {field} — {expect}.", en: "{where}: {field} must be {expect}." },
  unknown: { ru: "{where}: неизвестное поле {field}.", uz: "{where}: nomaʼlum maydon {field}.", en: "{where}: unknown field {field}." },
  unsupported: { ru: "{where}: {field} появится позже, пока спира его не поддерживает.", uz: "{where}: {field} keyinroq paydo boʻladi, hozircha spira uni qoʻllamaydi.", en: "{where}: {field} comes later; a Spira does not support it yet." },
  too_many: { ru: "{where}: больше {max} — {field}.", uz: "{where}: {field} {max} tadan koʻp.", en: "{where}: more than {max} {field}." },
  unknown_type: { ru: "{where}: неизвестный вид узла {type}. Есть: {types}.", uz: "{where}: nomaʼlum tugun turi {type}. Bor: {types}.", en: "{where}: unknown knot type {type}. Known: {types}." },
  version: { ru: "{where}: версия {version} узла {type} не поддерживается (есть {versions}).", uz: "{where}: {type} tugunining {version} versiyasi qoʻllanmaydi (bor: {versions}).", en: "{where}: version {version} of knot type {type} is not supported (known: {versions})." },
  duplicate_id: { ru: "{where}: имя «{id}» уже занято другим узлом.", uz: "{where}: «{id}» nomi boshqa tugunda band.", en: "{where}: the name «{id}» is taken by another knot." },
  no_port: { ru: "{where}: у узла {type} нет входа {port}.", uz: "{where}: {type} tugunida {port} kirishi yoʻq.", en: "{where}: knot type {type} has no input {port}." },
  no_source_node: { ru: "{where}: узла «{id}» в спире нет.", uz: "{where}: spirada «{id}» tuguni yoʻq.", en: "{where}: there is no knot «{id}» in the Spira." },
  no_output: { ru: "{where}: у узла «{id}» нет выхода {port}.", uz: "{where}: «{id}» tugunida {port} chiqishi yoʻq.", en: "{where}: knot «{id}» has no output {port}." },
  self: { ru: "{where}: узел не может брать вход у самого себя.", uz: "{where}: tugun oʻzidan kirish ololmaydi.", en: "{where}: a knot cannot take an input from itself." },
  port_type: { ru: "{where}: выход {from} ({ft}) не подходит ко входу {port} ({tt}).", uz: "{where}: {from} chiqishi ({ft}) {port} kirishiga ({tt}) mos emas.", en: "{where}: output {from} ({ft}) does not fit input {port} ({tt})." },
  missing_input: { ru: "{where}: нужен вход {port}.", uz: "{where}: {port} kirishi kerak.", en: "{where}: input {port} is needed." },
  one_source: { ru: "{where}: вход {port} принимает один источник.", uz: "{where}: {port} kirishi bitta manba oladi.", en: "{where}: input {port} takes one source." },
  source: { ru: "{where}: источник — это {node, port}, {value} или {field}.", uz: "{where}: manba — {node, port}, {value} yoki {field}.", en: "{where}: a source is {node, port}, {value} or {field}." },
  value_type: { ru: "{where}: значение не подходит ко входу {port} ({tt}).", uz: "{where}: qiymat {port} kirishiga ({tt}) mos emas.", en: "{where}: the value does not fit input {port} ({tt})." },
  no_field: { ru: "{where}: в спире нет поля {field}.", uz: "{where}: spirada {field} maydoni yoʻq.", en: "{where}: the Spira has no field {field}." },
  cycle: { ru: "{where}: узлы замкнуты в круг: {chain}.", uz: "{where}: tugunlar aylanaga yopilgan: {chain}.", en: "{where}: knots form a circle: {chain}." },
  needs_one: { ru: "{where}: нужен {fields}.", uz: "{where}: {fields} kerak.", en: "{where}: {fields} is needed." },
  chars: { ru: "{where}: в {field} есть невидимые или управляющие символы (например, смена направления текста). Уберите их.", uz: "{where}: {field} ichida koʻrinmas yoki boshqaruv belgilari bor (masalan, matn yoʻnalishini almashtirish). Ularni olib tashlang.", en: "{where}: {field} contains invisible or control characters (such as a text direction switch). Remove them." },
  model_unknown: { ru: "{where}: модели {model} нет в каталоге генерации (её убрали или она вам сейчас недоступна). Выберите другую модель: сохранить спиру можно, запустить — нет.", uz: "{where}: {model} modeli generatsiya katalogida yoʻq (u olib tashlangan yoki hozir sizga mavjud emas). Boshqa model tanlang: spirani saqlash mumkin, ishga tushirib boʻlmaydi.", en: "{where}: model {model} is not in the generation catalogue (it was removed or is not available to you now). Pick another model: the Spira can be saved but not run." },
  local_only: { ru: "{where}: «Любая модель fal» работает только в локальном режиме владельца.", uz: "{where}: «Istalgan fal modeli» faqat egasining mahalliy rejimida ishlaydi.", en: "{where}: «Any fal model» works only in the owner's local mode." },
  fal_file: { ru: "{where}: {field} — это файл. Файлы приходят только через вход узла, из медиа проекта.", uz: "{where}: {field} — bu fayl. Fayllar faqat tugun kirishi orqali, loyiha mediasidan keladi.", en: "{where}: {field} is a file. Files come only through the knot's input, from the project's media." },
  fal_one_file: { ru: "{where}: {field} — только 1: задача Gargona отдаёт один файл.", uz: "{where}: {field} — faqat 1: Gargona vazifasi bitta fayl beradi.", en: "{where}: {field} must be 1: a Gargona job delivers one file." },
  fal_no_file: { ru: "{where}: {endpoint} не отдаёт файл, который Gargona принимает (картинку, видео, звук или 3D), — этот узел не запустится.", uz: "{where}: {endpoint} Gargona qabul qiladigan fayl (rasm, video, ovoz yoki 3D) bermaydi — bu tugun ishga tushmaydi.", en: "{where}: {endpoint} delivers no file Gargona takes (a picture, video, sound or 3D), so this knot never runs." },
  fal_url: { ru: "{where}: {field} — это адрес. Спира не передаёт в fal адреса из своего файла: только медиа проекта через вход узла.", uz: "{where}: {field} — bu manzil. Spira fal ga oʻz faylidagi manzillarni bermaydi: faqat tugun kirishi orqali loyiha mediasi.", en: "{where}: {field} is an address. A Spira never passes addresses from its file to fal: only the project's media, through the knot's input." },
  head_spend: { ru: "{where}: голова «{head}» может тратить ваши кредиты в своём сервисе. Отметьте это в правилах спиры (policy.thirdPartySpend → «{head}»: true), иначе узел не запустится.", uz: "{where}: «{head}» boshi oʻz xizmatida kreditlaringizni sarflashi mumkin. Buni spira qoidalarida belgilang (policy.thirdPartySpend → «{head}»: true), aks holda tugun ishga tushmaydi.", en: "{where}: the head «{head}» may spend your credits in its own service. Tick it in the Spira's rules (policy.thirdPartySpend → «{head}»: true), or the knot will not run." },
  head_unknown: { ru: "{where}: головы «{head}» нет среди подключённых. Подключите её в «Головах» или выберите другую: сохранить спиру можно, запустить — нет.", uz: "{where}: «{head}» boshi ulanganlar orasida yoʻq. Uni «Boshlar» boʻlimida ulang yoki boshqasini tanlang: spirani saqlash mumkin, ishga tushirib boʻlmaydi.", en: "{where}: the head «{head}» is not among the connected ones. Connect it in Heads or pick another: the Spira can be saved but not run." },
  head_offline: { ru: "{where}: голова «{head}» сейчас не на связи (нет входа или подтверждения в «Головах»). Сохранить спиру можно, запустить — когда голова вернётся.", uz: "{where}: «{head}» boshi hozir aloqada emas («Boshlar» boʻlimida kirish yoki tasdiq yoʻq). Spirani saqlash mumkin, ishga tushirish — bosh qaytganda.", en: "{where}: the head «{head}» is not connected now (signed out or not confirmed in Heads). The Spira can be saved; it runs once the head is back." },
  template_path: { ru: "{where}: {field} похож на путь к файлу или адрес. Спира не передаёт шаблону файлы по пути: только текст и числа.", uz: "{where}: {field} fayl yoʻli yoki manzilga oʻxshaydi. Spira shablonga fayllarni yoʻl orqali bermaydi: faqat matn va sonlar.", en: "{where}: {field} looks like a file path or an address. A Spira never passes files to a template by path: only text and numbers." },
  range_order: { ru: "{where}: конец отрезка должен быть позже его начала.", uz: "{where}: boʻlak oxiri uning boshidan keyin boʻlishi kerak.", en: "{where}: the end of the range must come after its start." },
  path_local: { ru: "{where}: «{file}» — не полный путь к файлу на этом компьютере. Спира берёт файлы только по полному локальному пути, без сетевых папок, устройств и адресов.", uz: "{where}: «{file}» — bu kompyuterdagi faylning toʻliq yoʻli emas. Spira fayllarni faqat toʻliq mahalliy yoʻl orqali oladi: tarmoq papkalari, qurilmalar va manzillarsiz.", en: "{where}: «{file}» is not a full path to a file on this computer. A Spira takes files only by their full local path, never from network folders, devices or addresses." },
};

/** What the executor says about a run (the person sees these in the Спира window and on cards). */
const RUN: Table = {
  invalid: { ru: "Спира не прошла проверку: {first}{more}", uz: "Spira tekshiruvdan oʻtmadi: {first}{more}", en: "The Spira did not pass the check: {first}{more}" },
  more: { ru: " И ещё замечаний: {n}.", uz: " Yana {n} ta izoh.", en: " And {n} more." },
  no_quote: { ru: "Узел «{node}»: нет цены модели {model}, поэтому спира не запускается.", uz: "«{node}» tuguni: {model} modelining narxi yoʻq, shuning uchun spira ishga tushmaydi.", en: "Knot «{node}»: there is no price for model {model}, so the Spira does not start." },
  over_cap_start: { ru: "Смета спиры — до {high} кр., а потолок — {cap} кр. Поднимите потолок или уберите дорогие узлы.", uz: "Spira smetasi {high} kr. gacha, chegara esa {cap} kr. Chegarani koʻtaring yoki qimmat tugunlarni olib tashlang.", en: "The Spira's estimate is up to {high} cr., the cap is {cap} cr. Raise the cap or remove costly knots." },
  node_over_cap: { ru: "Узел «{node}» может стоить до {high} кр., а его потолок — {cap} кр.", uz: "«{node}» tuguni {high} kr. gacha turishi mumkin, uning chegarasi esa {cap} kr.", en: "Knot «{node}» may cost up to {high} cr., its cap is {cap} cr." },
  cap: { ru: "Спира остановлена до перерасхода: узел «{node}» может стоить до {high} кр., а до потолка осталось {left} кр. Готово узлов: {done} из {total}.", uz: "Spira ortiqcha sarfdan oldin toʻxtatildi: «{node}» tuguni {high} kr. gacha turishi mumkin, chegaragacha {left} kr. qoldi. Tayyor tugunlar: {done} / {total}.", en: "The Spira stopped before overspending: knot «{node}» may cost up to {high} cr., {left} cr. are left under the cap. Knots done: {done} of {total}." },
  reserve: { ru: "Спира остановлена: на следующую часть ({credits} кр.) не хватает кредитов. Готово узлов: {done} из {total}, оплачено только сделанное.", uz: "Spira toʻxtatildi: keyingi qism uchun ({credits} kr.) kredit yetmaydi. Tayyor tugunlar: {done} / {total}, faqat bajarilgani toʻlangan.", en: "The Spira stopped: there are not enough credits for the next part ({credits} cr.). Knots done: {done} of {total}; only what was done is paid." },
  price_over_reserve: { ru: "Узел «{node}» ждёт вашего решения: цена выросла выше резерва ({reserved} кр.). Сверх резерва кредиты не списываются.", uz: "«{node}» tuguni qaroringizni kutmoqda: narx zaxiradan ({reserved} kr.) oshib ketdi. Zaxiradan ortiq kredit yechilmaydi.", en: "Knot «{node}» waits for your decision: the price grew above the reserve ({reserved} cr.). Nothing above the reserve is ever charged." },
  overspend: { ru: "Спира остановлена: узел «{node}» списал {credits} кр. при резерве {reserved} кр. Дальше платные узлы не идут.", uz: "Spira toʻxtatildi: «{node}» tuguni {reserved} kr. zaxirada {credits} kr. yechdi. Pullik tugunlar endi ishlamaydi.", en: "The Spira stopped: knot «{node}» charged {credits} cr. against a reserve of {reserved} cr. No more paid knots run." },
  approval: { ru: "Узел «{node}» не запущен: платный шаг ({credits} кр.) не подтверждён.", uz: "«{node}» tuguni ishga tushmadi: pullik qadam ({credits} kr.) tasdiqlanmadi.", en: "Knot «{node}» did not start: the paid step ({credits} cr.) was not confirmed." },
  approve_question: { ru: "Спира «{spira}»: запустить узел «{node}» за {credits} кр.?", uz: "«{spira}» spirasi: «{node}» tugunini {credits} kr. ga ishga tushiraymi?", en: "Spira «{spira}»: run knot «{node}» for {credits} cr.?" },
  choice: { ru: "Узел «{node}» ждёт вашего выбора: {question}", uz: "«{node}» tuguni tanlovingizni kutmoqda: {question}", en: "Knot «{node}» waits for your choice: {question}" },
  cloud_starting: { ru: "Узел «{node}» ждёт: локальный генератор ещё запускается. Продолжите спиру через минуту — ничего не отправлено и не списано.", uz: "«{node}» tuguni kutmoqda: mahalliy generator hali ishga tushmoqda. Spirani bir daqiqadan keyin davom ettiring — hech narsa yuborilmadi va yechilmadi.", en: "Knot «{node}» waits: the local generator is still starting. Continue the Spira in a minute; nothing was sent or charged." },
  claude_unavailable: { ru: "Узел «{node}» ждёт Claude: он сейчас недоступен или кончился лимит. Спира продолжит с этого узла.", uz: "«{node}» tuguni Claude ni kutmoqda: u hozir mavjud emas yoki limit tugadi. Spira shu tugundan davom etadi.", en: "Knot «{node}» waits for Claude: it is unavailable now or the limit ran out. The Spira will continue from this knot." },
  paid_unknown: { ru: "Узел «{node}» прервался во время платной генерации, и неизвестно, создана ли она. Проверьте баланс и решите: отправить её заново или пропустить.", uz: "«{node}» tuguni pullik generatsiya vaqtida uzildi va u yaratilganmi — nomaʼlum. Balansni tekshiring va hal qiling: qaytadan yuborish yoki oʻtkazib yuborish.", en: "Knot «{node}» was interrupted during a paid generation, and it is unknown whether it was created. Check the balance and decide: send it again or skip it." },
  edit_unknown: { ru: "Узел «{node}» прервался посреди правки. Проверьте таймлайн и продолжите спиру: узел выполнится заново.", uz: "«{node}» tuguni tahrir oʻrtasida uzildi. Taymlaynni tekshiring va spirani davom ettiring: tugun qaytadan bajariladi.", en: "Knot «{node}» was interrupted in the middle of an edit. Check the timeline and continue the Spira: the knot will run again." },
  changed: { ru: "Спира изменилась после остановки, продолжить прежний запуск нельзя. Запустите её заново: готовые генерации возьмутся из кэша бесплатно.", uz: "Spira toʻxtagandan keyin oʻzgardi, avvalgi ishga tushirishni davom ettirib boʻlmaydi. Uni qaytadan ishga tushiring: tayyor generatsiyalar keshdan bepul olinadi.", en: "The Spira changed after it stopped, so the old run cannot continue. Start it again: finished generations come from the cache for free." },
  resumed: { ru: "Продолжаем спиру с узла «{node}».", uz: "Spirani «{node}» tugunidan davom ettiramiz.", en: "Continuing the Spira from knot «{node}»." },
  stopped: { ru: "Спира остановлена. Готово узлов: {done} из {total}; потрачено {spent} кр.", uz: "Spira toʻxtatildi. Tayyor tugunlar: {done} / {total}; {spent} kr. sarflandi.", en: "The Spira was stopped. Knots done: {done} of {total}; {spent} cr. spent." },
  failed: { ru: "Узел «{node}» не получился: {error}", uz: "«{node}» tuguni chiqmadi: {error}", en: "Knot «{node}» failed: {error}" },
  done: { ru: "Спира готова: узлов {total}, потрачено {spent} кр.{cached}", uz: "Spira tayyor: {total} ta tugun, {spent} kr. sarflandi.{cached}", en: "The Spira is done: {total} knots, {spent} cr. spent.{cached}" },
  cached: { ru: " Из кэша бесплатно: {n}.", uz: " Keshdan bepul: {n}.", en: " Free from the cache: {n}." },
  estimate: { ru: "Спира из {nodes} узлов: ≈ {low}–{high} кр.{claude}{cachedLine}", uz: "{nodes} tugunli spira: ≈ {low}–{high} kr.{claude}{cachedLine}", en: "A Spira of {nodes} knots: ≈ {low}–{high} cr.{claude}{cachedLine}" },
  estimate_claude: { ru: " · задач Claude: {n} (ответы до {tokens} токенов, контекст до {kb} КБ на задачу)", uz: " · Claude vazifalari: {n} (javoblar {tokens} tokengacha, har vazifaga kontekst {kb} KB gacha)", en: " · Claude tasks: {n} (answers up to {tokens} tokens, context up to {kb} KB each)" },
  estimate_cached: { ru: " · уже готово бесплатно: {n}", uz: " · allaqachon tayyor, bepul: {n}", en: " · already done, free: {n}" },
  estimate_heads: { ru: " · головы: {heads} — спросят в запуске и могут потратить кредиты в своём сервисе (это не входит в смету)", uz: " · boshlar: {heads} — ishga tushirishda soʻraydi va oʻz xizmatida kredit sarflashi mumkin (bu smetaga kirmaydi)", en: " · heads: {heads} — they ask at the run and may spend credits in their own service (not in this estimate)" },
  price_grew: { ru: "Цена спиры выросла после сметы: было до {was} кр., теперь до {now} кр. Проверьте новую смету.", uz: "Smetadan keyin spira narxi oshdi: {was} kr. gacha edi, endi {now} kr. gacha. Yangi smetani tekshiring.", en: "The Spira's price grew after the estimate: it was up to {was} cr., now up to {now} cr. Check the new estimate." },
  cap_raise: { ru: "Поднять потолок прогона может только человек в окне спиры Gargona: сейчас он {cap} кр. Claude может его оставить или снизить.", uz: "Ishga tushirish chegarasini faqat inson Gargona spira oynasida koʻtara oladi: hozir u {cap} kr. Claude uni qoldirishi yoki pasaytirishi mumkin.", en: "Only the person raises a run's cap, in Gargona's Spira window: it is {cap} cr. now. Claude may keep it or lower it." },
  field_missing: { ru: "Для запуска спиры нужно поле «{field}».", uz: "Spirani ishga tushirish uchun «{field}» maydoni kerak.", en: "The Spira needs the field «{field}» to run." },
  field_bad: { ru: "Поле спиры «{field}» заполнено не так: {expect}.", uz: "Spiraning «{field}» maydoni notoʻgʻri toʻldirilgan: {expect}.", en: "The Spira's field «{field}» is filled in wrong: {expect}." },
  lists: { ru: "Узел «{node}» получил списки разной длины ({lengths}).", uz: "«{node}» tuguni turli uzunlikdagi roʻyxatlarni oldi ({lengths}).", en: "Knot «{node}» got lists of different lengths ({lengths})." },
  busy: { ru: "Эта спира уже выполняется.", uz: "Bu spira allaqachon bajarilmoqda.", en: "This Spira is already running." },
  no_run: { ru: "Запуска спиры {run} нет.", uz: "{run} spira ishga tushirilishi yoʻq.", en: "There is no Spira run {run}." },
  finished: { ru: "Этот запуск спиры уже закончен.", uz: "Spiraning bu ishga tushirilishi tugagan.", en: "This Spira run has already finished." },
  host_refused: { ru: "Узел «{node}» просит действие {method}, которого спира не делает.", uz: "«{node}» tuguni spira bajarmaydigan {method} amalini soʻramoqda.", en: "Knot «{node}» asks for {method}, which a Spira does not do." },
  head_question: { ru: "Спира «{spira}»: узел «{node}» запустит голову «{head}», и она может потратить ваши кредиты в своём сервисе. Файлы, которые получит этот шаг, уйдут в «{head}». Разрешить в этом запуске?", uz: "«{spira}» spirasi: «{node}» tuguni «{head}» boshini ishga tushiradi, u oʻz xizmatida kreditlaringizni sarflashi mumkin. Bu qadam oladigan fayllar «{head}» ga yuboriladi. Shu ishga tushirishda ruxsat berasizmi?", en: "Spira «{spira}»: knot «{node}» will run the head «{head}», which may spend your credits in its own service. The files this step gets go to «{head}». Allow it in this run?" },
  head_declined: { ru: "Узел «{node}» не запущен: голова «{head}» в этом запуске не разрешена. Продолжите спиру, чтобы ответить ещё раз.", uz: "«{node}» tuguni ishga tushmadi: «{head}» boshiga bu ishga tushirishda ruxsat berilmadi. Qayta javob berish uchun spirani davom ettiring.", en: "Knot «{node}» did not start: the head «{head}» was not allowed in this run. Continue the Spira to answer again." },
  head_unavailable: { ru: "Узел «{node}» ждёт голову «{head}»: она сейчас не на связи. Подключите её в «Головах» и продолжите спиру.", uz: "«{node}» tuguni «{head}» boshini kutmoqda: u hozir aloqada emas. Uni «Boshlar» boʻlimida ulang va spirani davom ettiring.", en: "Knot «{node}» waits for the head «{head}»: it is not connected now. Connect it in Heads and continue the Spira." },
  head_interrupted: { ru: "Узел «{node}» прервался, пока работала голова: неизвестно, успела ли она потратить кредиты в своём сервисе. Проверьте и продолжите спиру — узел выполнится заново.", uz: "«{node}» tuguni bosh ishlayotganda uzildi: u oʻz xizmatida kredit sarflaganmi — nomaʼlum. Tekshiring va spirani davom ettiring — tugun qaytadan bajariladi.", en: "Knot «{node}» was interrupted while the head worked: it is unknown whether it spent credits in its own service. Check, then continue the Spira: the knot will run again." },
};

/**
 * What the spira.* commands say (commands.ts, files.ts): refusals, the empty list, the run journal's words.
 * Russian never uses the genitive plural «спир» (note 19 §1): «Пока ни одной спиры».
 */
const CMD: Table = {
  ui_only: { ru: "Это решение человека в окне спиры Gargona, а не вызов для Claude или моста.", uz: "Bu Gargona spira oynasidagi inson qarori, Claude yoki koʻprik uchun chaqiruv emas.", en: "This is the person's decision in Gargona's Spira window, not a call for Claude or the bridge." },
  not_allowed: { ru: "Спиру создаёт, правит и запускает только человек или Claude.", uz: "Spirani faqat inson yoki Claude yaratadi, tahrirlaydi va ishga tushiradi.", en: "Only the person or Claude creates, edits and runs a Spira." },
  not_found: { ru: "Спиры «{id}» в этом проекте нет.", uz: "Bu loyihada «{id}» spirasi yoʻq.", en: "There is no Spira «{id}» in this project." },
  conflict: { ru: "Спира «{name}» уже изменилась (версия {current}, у вас {version}). Откройте её заново и повторите правку.", uz: "«{name}» spirasi allaqachon oʻzgargan (versiya {current}, sizda {version}). Uni qayta oching va tahrirni takrorlang.", en: "The Spira «{name}» has changed already (version {current}, yours {version}). Open it again and repeat the edit." },
  too_big: { ru: "Спира больше {max} КБ и не сохраняется.", uz: "Spira {max} KB dan katta va saqlanmaydi.", en: "The Spira is larger than {max} KB and is not saved." },
  not_spira: { ru: "Это не спира Gargona или её версия новее этой программы.", uz: "Bu Gargona spirasi emas yoki uning versiyasi bu dasturdan yangiroq.", en: "This is not a Gargona Spira, or its version is newer than this app." },
  bad_json: { ru: "Файл спиры не читается как JSON: {error}", uz: "Spira fayli JSON sifatida oʻqilmaydi: {error}", en: "The Spira file does not read as JSON: {error}" },
  bad_name: { ru: "Имя спиры — одна строка до 120 символов, без невидимых и управляющих символов.", uz: "Spira nomi — 120 belgigacha bitta qator, koʻrinmas va boshqaruv belgilarisiz.", en: "A Spira's name is one line of up to 120 characters, without invisible or control characters." },
  new_name: { ru: "Новая спира", uz: "Yangi spira", en: "New Spira" },
  empty: { ru: "Пока ни одной спиры. Поработайте с Claude над роликом — Gargona запишет его шаги в спиру, и её можно будет повторить на новом видео.", uz: "Hozircha spira yoʻq. Claude bilan rolik ustida ishlang — Gargona uning qadamlarini spiraga yozib oladi va uni yangi videoda takrorlash mumkin boʻladi.", en: "No spiras yet. Work on a video with Claude, and Gargona will record its steps as a spira you can run again on new footage." },
  too_many_files: { ru: "В проекте уже {max} файлов спиры: удалите ненужные.", uz: "Loyihada allaqachon {max} ta spira fayli bor: keraksizlarini oʻchiring.", en: "The project already has {max} Spira files: delete the ones you do not need." },
  needs_estimate: { ru: "Сначала посмотрите смету: спира с бюджетом тратит без вопроса только после неё.", uz: "Avval smetani koʻring: byudjetli spira faqat undan keyin soʻramasdan sarflaydi.", en: "See the estimate first: a Spira with a budget spends without asking only after it." },
  stale_estimate: { ru: "Смета устарела (цена держится 10 минут) или спира изменилась. Вот новая смета: проверьте её и запустите снова.", uz: "Smeta eskirdi (narx 10 daqiqa saqlanadi) yoki spira oʻzgardi. Mana yangi smeta: tekshiring va qayta ishga tushiring.", en: "The estimate is out of date (a price holds 10 minutes) or the Spira changed. Here is a new estimate: check it and run again." },
  price_up: { ru: "Цена спиры выросла после сметы: было до {was} кр., теперь до {now} кр. Проверьте новую смету.", uz: "Smetadan keyin spira narxi oshdi: {was} kr. gacha edi, endi {now} kr. gacha. Yangi smetani tekshiring.", en: "The Spira's price grew after the estimate: it was up to {was} cr., now up to {now} cr. Check the new estimate." },
  too_many_runs: { ru: "Сейчас идёт слишком много прогонов ({n}). Дождитесь конца одного или нажмите «Стоп всё».", uz: "Hozir juda koʻp ishga tushirish bor ({n}). Bittasi tugashini kuting yoki «Hammasini toʻxtatish» ni bosing.", en: "Too many runs are going ({n}). Wait for one to finish or press «Stop all»." },
  no_node: { ru: "В спире нет узла «{node}».", uz: "Spirada «{node}» tuguni yoʻq.", en: "The Spira has no knot «{node}»." },
  asks_full: { ru: "Ответа ждут уже {n} вопросов. Ответьте на них, и спира спросит снова.", uz: "Allaqachon {n} ta savol javob kutmoqda. Ularga javob bering, spira yana soʻraydi.", en: "{n} questions are waiting already. Answer them, and the Spira will ask again." },
  not_running: { ru: "Этот прогон спиры сейчас не идёт.", uz: "Spiraning bu ishga tushirilishi hozir bormayapti.", en: "This Spira run is not going now." },
  interrupted: { ru: "Прогон спиры прервался: приложение закрылось. Продолжите его — готовые узлы не повторятся.", uz: "Spira ishga tushirilishi uzildi: dastur yopildi. Uni davom ettiring — tayyor tugunlar takrorlanmaydi.", en: "The Spira run was interrupted: the app closed. Continue it; finished knots will not run again." },
  unknown_inst: { ru: "У прогона нет платного узла «{inst}» с неизвестным исходом.", uz: "Ishga tushirishda natijasi nomaʼlum «{inst}» pullik tuguni yoʻq.", en: "The run has no paid knot «{inst}» of unknown outcome." },
  project_changed: { ru: "Спира остановлена: открыт другой проект.", uz: "Spira toʻxtatildi: boshqa loyiha ochildi.", en: "The Spira stopped: another project was opened." },
  price_job: { ru: "{credits} кр. за генерацию", uz: "Har generatsiya {credits} kr.", en: "{credits} cr. per generation" },
  price_second: { ru: "{perSecond} кр. в секунду, до {high} кр.", uz: "Soniyasiga {perSecond} kr., {high} kr. gacha", en: "{perSecond} cr. per second, up to {high} cr." },
  price_range: { ru: "{low}–{high} кр. за генерацию", uz: "Har generatsiya {low}–{high} kr.", en: "{low}–{high} cr. per generation" },
  any_model: { ru: "Генерация (любая модель каталога)", uz: "Generatsiya (katalogdagi istalgan model)", en: "Generation (any catalogue model)" },
  claude_usd: { ru: "≈ ${usd} по цене API, из подписки", uz: "≈ ${usd} API narxida, obunadan", en: "≈ ${usd} at API prices, from the subscription" },
  claude_cut: { ru: "ответ обрезан на пределе токенов — его цена по API неизвестна", uz: "javob token chegarasida kesildi — uning API narxi nomaʼlum", en: "the answer was cut at its token cap — its API price is not known" },
  claude_subscription: { ru: "Из подписки Claude: цена по API видна после шага", uz: "Claude obunasidan: API narxi qadamdan keyin koʻrinadi", en: "From the Claude subscription: the API price shows after the step" },
  claude_plan: { ru: "Из бюджета плана Gargona: кредиты не списываются", uz: "Gargona rejasi byudjetidan: kreditlar yechilmaydi", en: "From the Gargona plan's budget: no credits are spent" },
  claude_cloud: { ru: "{low}–{high} кр. за шаг облачного мозга", uz: "Bulutli miya qadami uchun {low}–{high} kr.", en: "{low}–{high} cr. per cloud brain step" },
  head_card: { ru: "Может тратить кредиты в своём сервисе: нужна отметка в правилах спиры и ваш ответ в каждом запуске", uz: "Oʻz xizmatida kredit sarflashi mumkin: spira qoidalarida belgi va har ishga tushirishda javobingiz kerak", en: "May spend credits in its own service: needs the tick in the Spira's rules and your yes at every run" },
  context_cut: { ru: "Контекст не поместился в {kb} КБ и обрезан", uz: "Kontekst {kb} KB ga sigʻmadi va qisqartirildi", en: "The context did not fit {kb} KB and was cut" },
  third_party: { ru: "Голова «{head}» спросит в запуске и может потратить кредиты в своём сервисе", uz: "«{head}» boshi ishga tushirishda soʻraydi va oʻz xizmatida kredit sarflashi mumkin", en: "The head «{head}» asks at the run and may spend credits in its own service" },
  tick_person: { ru: "Отметку «может тратить кредиты в своём сервисе» для голов {heads} ставит только человек в окне спиры Gargona. Спира сохранена без неё.", uz: "{heads} boshlari uchun «oʻz xizmatida kredit sarflashi mumkin» belgisini faqat inson Gargona spira oynasida qoʻyadi. Spira usiz saqlandi.", en: "Only the person ticks «may spend credits in its own service» for the heads {heads}, in Gargona's Spira window. The Spira was saved without it." },
};

/** Groups of the Узел catalog (spira.catalog), and the generation kinds inside «Генерация». */
const FAMILY: Table = {
  input: { ru: "Входы", uz: "Kirishlar", en: "Inputs" },
  ears: { ru: "Речь", uz: "Nutq", en: "Speech" },
  generate: { ru: "Генерация", uz: "Generatsiya", en: "Generation" },
  edit: { ru: "Правка", uz: "Tahrir", en: "Edit" },
  motion: { ru: "Моушн", uz: "Moushn", en: "Motion" },
  claude: { ru: "Claude", uz: "Claude", en: "Claude" },
  head: { ru: "Головы", uz: "Boshlar", en: "Heads" },
  control: { ru: "Управление", uz: "Boshqaruv", en: "Control" },
  output: { ru: "Выход", uz: "Chiqish", en: "Output" },
  image: { ru: "Генерация · картинки", uz: "Generatsiya · rasmlar", en: "Generation · images" },
  video: { ru: "Генерация · видео", uz: "Generatsiya · video", en: "Generation · video" },
  voice: { ru: "Генерация · голос", uz: "Generatsiya · ovoz", en: "Generation · voice" },
  music: { ru: "Генерация · музыка", uz: "Generatsiya · musiqa", en: "Generation · music" },
  sfx: { ru: "Генерация · звуки", uz: "Generatsiya · tovushlar", en: "Generation · sound effects" },
  "3d": { ru: "Генерация · 3D", uz: "Generatsiya · 3D", en: "Generation · 3D" },
  fal: { ru: "Генерация · любая модель fal", uz: "Generatsiya · istalgan fal modeli", en: "Generation · any fal model" },
};

const fill = (s: string, vars: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) && vars[k] !== undefined ? String(vars[k]) : m));

function pick(table: Table, key: string, lang: SpiraLang, vars: Record<string, unknown>): string {
  const row = table[key];
  if (!row) return key;
  return fill(row[lang] ?? row.ru, vars);
}

export const whereText = (key: "node" | "nodeAt" | "spira", lang: SpiraLang, vars: Record<string, unknown>) => pick(WHERE, key, lang, vars);
export const expectText = (key: string, lang: SpiraLang, vars: Record<string, unknown> = {}) => pick(EXPECT, key, lang, vars);
export const issueText = (key: string, lang: SpiraLang, vars: Record<string, unknown>) => pick(ISSUE, key, lang, vars);
export const runText = (key: string, lang: SpiraLang, vars: Record<string, unknown> = {}) => pick(RUN, key, lang, vars);
export const cmdText = (key: string, lang: SpiraLang, vars: Record<string, unknown> = {}) => pick(CMD, key, lang, vars);
export const familyText = (key: string, lang: SpiraLang) => pick(FAMILY, key, lang, {});
/** A run text when the table has one for this reason, else a command text (the run journal's words). */
export const reasonText = (key: string, lang: SpiraLang, vars: Record<string, unknown> = {}) => (Object.hasOwn(RUN, key) ? runText(key, lang, vars) : cmdText(key, lang, vars));

/** Every text template (tests check the words in them). */
export function allSpiraTexts(): { table: string; key: string; lang: SpiraLang; text: string }[] {
  const out: { table: string; key: string; lang: SpiraLang; text: string }[] = [];
  for (const [table, t] of Object.entries({ WHERE, EXPECT, ISSUE, RUN, CMD, FAMILY })) for (const [key, row] of Object.entries(t)) for (const lang of SPIRA_LANGS) out.push({ table, key, lang, text: row[lang] });
  return out;
}
