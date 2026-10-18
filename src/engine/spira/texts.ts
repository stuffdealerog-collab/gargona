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
  unsupported: { ru: "{where}: {field} появится позже, в этой версии спир его нет.", uz: "{where}: {field} keyinroq paydo boʻladi, spiralarning bu versiyasida yoʻq.", en: "{where}: {field} comes later; this version of Spiras does not have it." },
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
  field_missing: { ru: "Для запуска спиры нужно поле «{field}».", uz: "Spirani ishga tushirish uchun «{field}» maydoni kerak.", en: "The Spira needs the field «{field}» to run." },
  field_bad: { ru: "Поле спиры «{field}» заполнено не так: {expect}.", uz: "Spiraning «{field}» maydoni notoʻgʻri toʻldirilgan: {expect}.", en: "The Spira's field «{field}» is filled in wrong: {expect}." },
  lists: { ru: "Узел «{node}» получил списки разной длины ({lengths}).", uz: "«{node}» tuguni turli uzunlikdagi roʻyxatlarni oldi ({lengths}).", en: "Knot «{node}» got lists of different lengths ({lengths})." },
  busy: { ru: "Эта спира уже выполняется.", uz: "Bu spira allaqachon bajarilmoqda.", en: "This Spira is already running." },
  no_run: { ru: "Запуска спиры {run} нет.", uz: "{run} spira ishga tushirilishi yoʻq.", en: "There is no Spira run {run}." },
  finished: { ru: "Этот запуск спиры уже закончен.", uz: "Spiraning bu ishga tushirilishi tugagan.", en: "This Spira run has already finished." },
  host_refused: { ru: "Узел «{node}» просит действие {method}, которого спира не делает.", uz: "«{node}» tuguni spira bajarmaydigan {method} amalini soʻramoqda.", en: "Knot «{node}» asks for {method}, which a Spira does not do." },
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

/** Every text template (tests check the words in them). */
export function allSpiraTexts(): { table: string; key: string; lang: SpiraLang; text: string }[] {
  const out: { table: string; key: string; lang: SpiraLang; text: string }[] = [];
  for (const [table, t] of Object.entries({ WHERE, EXPECT, ISSUE, RUN })) for (const [key, row] of Object.entries(t)) for (const lang of SPIRA_LANGS) out.push({ table, key, lang, text: row[lang] });
  return out;
}
