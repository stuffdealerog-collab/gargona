/**
 * Registry of craft codes: the taxonomy of «Взгляд мастера» (Obsidian, Стратегия 2026-10 / 17, §5),
 * transliterated to Latin ids so reports, logs and tools stay ASCII:
 *   Ид→ID, Ис→IS, К→K, В→V, М→M, Т→T, З→Z, Г→G, Н→N, Сц→SC, Кн→KN.
 * D1–D5 are our extension for defects 17 names (§4.7, §8.1) without a taxonomy number: black and
 * frozen frames, flashing, wrong format of a generation, an empty frame from a provider filter.
 *
 * A finding's code is "<id>.<slug>", e.g. "M1.roles-same-speed", "Z6.clipping", "D1.black-frames".
 * Every threshold in 17 is a hypothesis until calibrated (§4.6); `norm` is the status of the code's
 * norm today. Pure data and functions: no Node or DOM imports (desktop, server and browser use it).
 */

export type Dimension = "idea" | "frame" | "motion" | "edit" | "sound" | "voice" | "text" | "script" | "channel";
/** The eight dimensions of a video (17, §6.2); "channel" is scored separately, for «Авто» and audits. */
export const VIDEO_DIMENSIONS: readonly Dimension[] = ["idea", "frame", "motion", "edit", "sound", "voice", "text", "script"];
export const DIMENSIONS: readonly Dimension[] = [...VIDEO_DIMENSIONS, "channel"];

/** How a code is caught (17, §5): С signal, Р reference, Су judge with evidence, П platform or law rule. */
export type DetectMethod = "signal" | "reference" | "judge" | "rule";
/** Status of a norm (17, §4.6). Only "rule" codes may gate (stage 0 gates use defects only). */
export type NormStatus = "rough-norm" | "corpus-norm" | "rule";
/** Origin of material, from the decision log (17, §4.3, §9.3). */
export type Origin = "generated" | "tts" | "live" | "imported" | "motion";
/** May a code be raised for material of this origin (17, §4.3)? */
export type Applies = "yes" | "no" | "question-only" | "minor-max" | "on-request";
export type Severity = "critical" | "major" | "minor" | "question" | "unsure";

export interface CodeInfo {
  /** Latin id: "M8", "Z6", "D1". */
  id: string;
  /** The id as written in note 17: "М8", "З6"; our extension keeps "D1". */
  ru: string;
  dim: Dimension;
  /** Short name in Russian, as in 17. */
  title: string;
  detect: DetectMethod[];
  /** An objective defect: auto-fix allowed where safe, may be "critical" (17, §5.13, §4.7). */
  defect: boolean;
  norm: NormStatus;
  /** Severity when raised without other evidence. Style codes never start above "minor". */
  severity: Severity;
  applies: Record<Origin, Applies>;
  /** Known slugs (signals we have or plan); a finding may use another slug of the same code. */
  slugs: string[];
}

const ALL: Record<Origin, Applies> = { generated: "yes", tts: "yes", live: "yes", imported: "minor-max", motion: "yes" };
const GEN: Record<Origin, Applies> = { generated: "yes", tts: "no", live: "on-request", imported: "question-only", motion: "no" };
const GEN_TIME: Record<Origin, Applies> = { generated: "yes", tts: "no", live: "no", imported: "question-only", motion: "no" };
const SCENE: Record<Origin, Applies> = { generated: "yes", tts: "no", live: "no", imported: "no", motion: "no" };
const TTS: Record<Origin, Applies> = { generated: "no", tts: "yes", live: "no", imported: "no", motion: "no" };
const LIVE: Record<Origin, Applies> = { generated: "no", tts: "no", live: "yes", imported: "minor-max", motion: "no" };
const MOTION_CODE: Record<Origin, Applies> = { generated: "no", tts: "no", live: "no", imported: "no", motion: "yes" };
const MOTION_PIXELS: Record<Origin, Applies> = { generated: "no", tts: "no", live: "no", imported: "question-only", motion: "yes" };
/** Defects apply to everything; for imported material they stay defects (only style is capped). */
const DEFECT: Record<Origin, Applies> = { generated: "yes", tts: "yes", live: "yes", imported: "yes", motion: "yes" };
/**
 * Black and frozen frames are defects of a generation (17 §8.1); elsewhere they are critical only
 * «вне намерения» (§4.7): a title hold, a freeze frame at the end of an edit, a dip to black or a
 * screen recording are decisions, so for other material they are asked as a question.
 */
const GEN_DEFECT: Record<Origin, Applies> = { generated: "yes", tts: "no", live: "question-only", imported: "question-only", motion: "question-only" };

type Row = [id: string, ru: string, dim: Dimension, title: string, detect: string, flags: string, applies: Record<Origin, Applies>, slugs?: string];
const D = (s: string): DetectMethod[] => s.split("").map((c) => ({ S: "signal", R: "reference", J: "judge", P: "rule" })[c] as DetectMethod);

// flags: "d" objective defect, "r" rule, "c" critical by default, "j" major by default, "q" question by default
const ROWS: Row[] = [
  // 5.1 Замысел и история
  ["ID1", "Ид1", "idea", "Нет мысли, которую можно сказать одной фразой", "J", "", ALL],
  ["ID2", "Ид2", "idea", "Нет нарастания или поворота", "JS", "", ALL],
  ["ID3", "Ид3", "idea", "Нет эмоционального пика", "JS", "", ALL],
  ["ID4", "Ид4", "idea", "Концовка не срабатывает", "JS", "", ALL],
  ["ID5", "Ид5", "idea", "Хук без выполнения обещания", "JS", "", ALL],
  ["ID6", "Ид6", "idea", "Нет того, что мог сделать только этот автор", "JS", "", ALL],
  ["ID7", "Ид7", "idea", "Призыв к действию не на месте", "JS", "", ALL],
  ["ID8", "Ид8", "idea", "Выбран не лучший дубль, вялая подача", "SJ", "", ALL],
  // 5.2 Исходник автора (только живая съёмка)
  ["IS1", "Ис1", "frame", "Пересвет или недосвет лица", "S", "", LIVE],
  ["IS2", "Ис2", "frame", "Баланс белого и тон кожи вне нормы", "S", "", LIVE],
  ["IS3", "Ис3", "frame", "Кадрирование: запас над головой, линия глаз, обрез по суставам", "S", "", LIVE],
  ["IS4", "Ис4", "frame", "Фон отвлекает", "J", "", LIVE],
  ["IS5", "Ис5", "sound", "Эхо комнаты", "S", "", LIVE],
  ["IS6", "Ис6", "sound", "Шумовой пол слишком высок", "S", "", LIVE],
  ["IS7", "Ис7", "sound", "Взрывные и свистящие, щелчки рта", "S", "", LIVE],
  ["IS8", "Ис8", "sound", "Голос разной громкости в разных клипах", "S", "dj", { ...LIVE, imported: "yes" }, "level-jump"],
  ["IS9", "Ис9", "sound", "Скачок фона на склейках", "S", "", LIVE],
  // 5.3 Кадр
  ["K1", "К1", "frame", "Пластиковая, восковая кожа генерации", "SJ", "", GEN],
  ["K2", "К2", "frame", "«Кинематизация» без причины", "JR", "", { ...ALL, imported: "question-only" }],
  ["K3", "К3", "frame", "Пересыщение, «тон сервиса»", "S", "", ALL, "oversaturated"],
  ["K4", "К4", "frame", "Главный объект в центре во всех планах без причины", "S", "", ALL],
  ["K5", "К5", "frame", "Стоковые сюжеты генерации", "S", "", GEN],
  ["K6", "К6", "frame", "Функциональные ошибки генерации: мусорный текст, неверный хват", "SJ", "", GEN, "garbled-text"],
  ["K7", "К7", "frame", "Анатомия генерации: пальцы, зубы, слитые тела", "SJ", "", GEN, "limb-loss"],
  ["K8", "К8", "frame", "Тени в разные стороны, ломаная перспектива", "J", "", GEN],
  ["K9", "К9", "frame", "Кадрирование ниже уровня", "S", "", ALL],
  ["K10", "К10", "frame", "Технический брак: частоты, мягкий апскейл, разрешения, полосы, формат", "S", "dj", DEFECT, "black-bars soft-upscale fps-judder aspect-mismatch"],
  ["K11", "К11", "frame", "Планы одной сцены не подогнаны по экспозиции и цвету", "S", "", ALL],
  ["K12", "К12", "frame", "Пересвет и задавленные тени без намерения", "S", "", ALL, "clipped-highlights crushed-shadows"],
  ["K13", "К13", "frame", "Первый кадр не работает как обложка, последний случаен", "SJ", "", ALL],
  // 5.4 Генеративное видео во времени (только клипы, которые журнал знает как генерацию)
  ["V1", "В1", "frame", "Кипение текстур", "S", "", GEN_TIME],
  ["V2", "В2", "frame", "Морфинг, пропадание объектов", "S", "", GEN_TIME],
  ["V3", "В3", "frame", "Дрейф лица и одежды", "S", "", GEN_TIME, "face-swap"],
  ["V4", "В4", "frame", "«Невесомая» физика", "J", "", GEN_TIME],
  ["V5", "В5", "frame", "Камера без мотивации", "SJ", "", GEN_TIME],
  ["V6", "В6", "edit", "«Кирпичи»: планы ровно 5 / 8 / 10 с", "S", "", GEN_TIME],
  ["V7", "В7", "edit", "Склейка несвязанных ИИ-клипов", "SJ", "", GEN_TIME],
  ["V8", "В8", "frame", "Камера не по плану (кадры по сцене)", "S", "", SCENE],
  ["V9", "В9", "frame", "Фон пролетает кадр быстрее нормы съёмки", "S", "", SCENE],
  // 5.5 Моушн-графика кодом
  ["M1", "М1", "motion", "Движение не различает роли", "S", "", MOTION_CODE, "roles-same-speed"],
  ["M2", "М2", "motion", "Вход и выход зеркальны", "S", "", MOTION_CODE, "mirrored-exit"],
  ["M3", "М3", "motion", "Несколько главных движений одновременно", "S", "", MOTION_CODE, "competing-moves"],
  ["M4", "М4", "motion", "Тёмный фон, свечение, «капля», стекло по центру", "S", "q", MOTION_PIXELS, "glass-glow"],
  ["M5", "М5", "motion", "Шрифт по умолчанию без выбора", "S", "", MOTION_PIXELS, "default-font"],
  ["M6", "М6", "motion", "Палитра-клише", "S", "", MOTION_PIXELS],
  ["M7", "М7", "motion", "Текст вместо кадра", "S", "", MOTION_PIXELS],
  ["M8", "М8", "motion", "Перенос посреди словосочетания, текст за краем, наложения", "S", "dc", { ...MOTION_PIXELS, imported: "yes" }, "text-outside-frame text-overlap bad-break"],
  ["M9", "М9", "motion", "Один приём на все надписи, автозум на каждый клик", "S", "", MOTION_PIXELS],
  ["M10", "М10", "motion", "Движение «по рельсам» или пружина на всём", "S", "", MOTION_CODE, "overshoot-everywhere no-overshoot"],
  // М11 by pixels is calibrated on synthetic objects over flat grounds only: on footage of unknown origin
  // (a fast subject shot with a short shutter) it asks, until live footage is labelled (review s4, sprint 2)
  ["M11", "М11", "motion", "Стробинг быстрых движений, нет моушн-блюра", "S", "dj", MOTION_PIXELS, "strobing"],
  ["M12", "М12", "motion", "Бандинг на тёмных градиентах и свечении", "S", "dj", { ...MOTION_PIXELS, imported: "yes" }, "banding"],
  ["M13", "М13", "motion", "Нет связности между сценами", "SJ", "", MOTION_CODE],
  ["M14", "М14", "motion", "Заголовок уходит раньше, чем его прочитали", "S", "", MOTION_CODE, "text-too-short"],
  ["M15", "М15", "motion", "Субпиксельное дрожание текста при медленном дрейфе", "S", "", MOTION_CODE, "subpixel-jitter"],
  ["M16", "М16", "motion", "Раскладка вне сетки, случайные отступы", "S", "", MOTION_CODE],
  // 5.6 Монтаж и темп
  ["T1", "Т1", "edit", "«Метроном»: склейки не связаны с содержанием", "SR", "", ALL],
  ["T2", "Т2", "edit", "Склейки механически на каждую долю или без связи с музыкой", "S", "", { ...ALL, imported: "no" }, "cut-off-beat cut-every-beat"],
  ["T3", "Т3", "edit", "Один и тот же переход на каждом стыке", "S", "", ALL],
  ["T4", "Т4", "edit", "Вступление без содержания", "SJ", "", ALL],
  ["T5", "Т5", "edit", "Нет J/L-склеек там, где они нужны", "S", "", ALL],
  ["T6", "Т6", "edit", "B-roll по ключевому слову", "J", "", ALL],
  ["T7", "Т7", "edit", "Плоская кривая темпа", "S", "", ALL],
  ["T8", "Т8", "edit", "Слайд-шоу и бегущий текст без рассказа (YPP)", "SP", "", ALL],
  ["T9", "Т9", "edit", "«Пулемётная» нарезка пауз", "S", "", ALL, "uniform-pauses"],
  ["T10", "Т10", "edit", "Механические наезды", "S", "", ALL, "periodic-punch-ins"],
  ["T11", "Т11", "edit", "Джамп-кат между почти одинаковыми крупностями", "S", "", ALL],
  // 5.7 Звук и музыка
  ["Z1", "З1", "sound", "«Ковёр»: уровень музыки не отвечает на структуру", "S", "", ALL],
  ["Z2", "З2", "sound", "Музыка спорит с речью", "S", "", ALL],
  ["Z3", "З3", "sound", "Звуковой дизайн мимо", "S", "", ALL],
  ["Z4", "З4", "sound", "Громкость вне нормы площадки, резкие пики", "S", "", ALL, "loudness-jump off-target"],
  ["Z5", "З5", "sound", "Цифровая тишина внутри речевых пауз", "S", "", ALL, "digital-silence"],
  ["Z6", "З6", "sound", "Клиппинг, true peak выше −1 dBTP", "S", "dj", DEFECT, "clipping true-peak"],
  ["Z7", "З7", "sound", "Щелчки на склейках непрерывного звука", "S", "dj", DEFECT, "click-at-cut"],
  ["Z8", "З8", "sound", "«Качание» музыки от дакинга", "S", "dj", DEFECT, "ducking-pump"],
  ["Z9", "З9", "sound", "Музыка начинается или обрывается на слабой доле", "S", "", ALL],
  // 5.8 Голос (синтез)
  ["G1", "Г1", "voice", "Синтез: один интонационный контур на все фразы", "SJ", "", TTS],
  ["G2", "Г2", "voice", "Синтез: ровный темп весь ролик", "S", "", TTS],
  ["G3", "Г3", "voice", "Синтез: речевые паузы одной длины", "S", "", TTS],
  ["G4", "Г4", "voice", "Ошибки ударений и чисел (RU), произношение (UZ)", "S", "dj", TTS],
  ["G5", "Г5", "voice", "ИИ-персона реального человека на темах денег, права, здоровья", "P", "rc", { ...TTS, generated: "yes" }],
  // 5.9 Текст в кадре и типографика
  ["N1", "Н1", "text", "Субтитры на лице или под интерфейсом площадки", "S", "dc", DEFECT, "caption-under-ui text-under-ui caption-on-face"],
  ["N2", "Н2", "text", "Субтитры не в стиле бренда и жанра", "R", "", ALL],
  ["N3", "Н3", "text", "Узбекский с «o'» вместо «oʻ» (U+02BB), смесь алфавитов", "S", "dj", DEFECT, "uz-okina mixed-script"],
  ["N4", "Н4", "text", "Текст висит меньше, чем нужно на чтение", "S", "", ALL, "text-too-short"],
  ["N5", "Н5", "text", "Полные субтитры всей речи — не признак шаблона", "S", "", { generated: "no", tts: "no", live: "no", imported: "no", motion: "no" }],
  ["N6", "Н6", "text", "Трекинг и кернинг крупного кегля по умолчанию", "S", "", MOTION_CODE, "default-tracking kerning-outlier"],
  ["N7", "Н7", "text", "Поддельный жирный или курсив", "S", "dj", DEFECT, "synthetic-style"],
  ["N8", "Н8", "text", "Запасной глиф: ʻ и кириллица без поддержки в шрифте", "S", "dj", DEFECT, "fallback-glyph font-missing"],
  ["N9", "Н9", "text", "Висячие строки, рваный край, тесный интерлиньяж", "S", "", ALL, "hanging-preposition"],
  ["N10", "Н10", "text", "Кегли без шкалы, выравнивание вне сетки", "S", "", ALL, "type-scale"],
  // 5.10 Сценарий и слова
  ["SC1", "Сц1", "script", "Штампы", "S", "", ALL],
  ["SC2", "Сц2", "script", "Фразы можно вычеркнуть без потерь", "J", "", ALL],
  ["SC3", "Сц3", "script", "Нет конкретики там, где жанр её требует", "S", "", ALL],
  ["SC4", "Сц4", "script", "«Тон читки»", "SJ", "", ALL],
  ["SC5", "Сц5", "script", "Заголовки по одной формуле", "S", "", ALL],
  // 5.11 Канал (для «Авто» и аудита)
  ["KN1", "Кн1", "channel", "Минимальные различия в содержании (YPP)", "SP", "", ALL],
  ["KN2", "Кн2", "channel", "Нет авторского слоя", "SJ", "", ALL],
  ["KN3", "Кн3", "channel", "Частота выше нормы жанра", "S", "", ALL],
  ["KN4", "Кн4", "channel", "Синтетика без метки", "P", "drc", DEFECT],
  ["KN5", "Кн5", "channel", "Обложки одинаковы по содержанию", "S", "", ALL],
  ["KN6", "Кн6", "channel", "Чужой фрагмент без голоса автора или нового смысла", "SJP", "r", ALL],
  // Брак без номера в 17 (§4.7, §8.1): наше расширение
  ["D1", "D1", "frame", "Чёрные кадры вне намерения", "S", "dc", GEN_DEFECT, "black-frames"],
  ["D2", "D2", "frame", "Застывшие кадры вне намерения", "S", "dc", GEN_DEFECT, "frozen-frames"],
  ["D3", "D3", "frame", "Вспышки: больше трёх перепадов яркости в секунду", "SP", "drc", DEFECT, "flashing"],
  ["D4", "D4", "frame", "Неверная длительность, разрешение или формат генерации", "S", "dc", { ...DEFECT, live: "no", tts: "no", motion: "no" }, "wrong-format wrong-duration wrong-size wrong-fps broken-file"],
  ["D5", "D5", "frame", "Пустой кадр от фильтра поставщика", "S", "dc", { ...DEFECT, live: "no", tts: "no", motion: "no" }, "empty-frame near-empty"],
];

export const CODES: Readonly<Record<string, CodeInfo>> = Object.freeze(
  Object.fromEntries(
    ROWS.map(([id, ru, dim, title, detect, flags, applies, slugs]) => [
      id,
      Object.freeze({
        id,
        ru,
        dim,
        title,
        detect: D(detect),
        defect: flags.includes("d"),
        norm: (flags.includes("d") || flags.includes("r") ? "rule" : "rough-norm") as NormStatus,
        severity: (flags.includes("c") ? "critical" : flags.includes("j") ? "major" : flags.includes("q") ? "question" : "minor") as Severity,
        applies,
        slugs: slugs ? slugs.split(" ") : [],
      }),
    ]),
  ),
);

const CODE_RE = /^([A-Z]{1,2}\d{1,2})\.([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** "M1.roles-same-speed" → { id: "M1", slug: "roles-same-speed", info } (info null for an unknown id). */
export function parseCode(code: string): { id: string; slug: string; info: CodeInfo | null } | null {
  const m = CODE_RE.exec(String(code || ""));
  if (!m) return null;
  return { id: m[1], slug: m[2], info: CODES[m[1]] || null };
}

export function codeInfo(code: string): CodeInfo | null {
  return parseCode(code)?.info ?? CODES[code] ?? null;
}

/** Cyrillic id from note 17 ("М8", "Ид5") → Latin id ("M8", "ID5"). */
export function latinId(ru: string): string | null {
  const hit = ROWS.find((r) => r[1] === String(ru).trim());
  return hit ? hit[0] : null;
}

/**
 * May this code be raised for material of this origin, and how strongly (17, §4.3)? An unknown
 * origin (null: a file without a decision log) is external material: the "imported" column.
 */
export function appliesTo(code: string, origin: Origin | null): Applies {
  const info = codeInfo(code);
  return info ? info.applies[origin ?? "imported"] : "no";
}

/** Codes that may be fixed without asking (17, §5.13): objective defects. */
export function autoFixable(code: string): boolean {
  return !!codeInfo(code)?.defect;
}

/** Judge rubric v1 (17, §6.8): 12 questions, each tied to codes; asked in shuffled order. */
export interface RubricQuestion {
  q: number;
  text: string;
  codes: string[];
  /** Phrased so that "yes" is the bad answer (keeps a cheap "yes" from inflating the result). */
  negative: boolean;
  evidence: string;
}
export const RUBRIC_VERSION = "craft-rubric/1";
export const RUBRIC_V1: readonly RubricQuestion[] = [
  { q: 1, text: "Сформулируй главную мысль ролика одной фразой. Совпадает ли она с брифом?", codes: ["ID1"], negative: false, evidence: "Фраза + цитата брифа" },
  { q: 2, text: "Есть ли нарастание или поворот?", codes: ["ID2"], negative: false, evidence: "Таймкод" },
  { q: 3, text: "Есть ли эмоциональный пик?", codes: ["ID3"], negative: false, evidence: "Таймкод" },
  { q: 4, text: "Срабатывает ли концовка: финальная точка, расплата за обещание или петля?", codes: ["ID4"], negative: false, evidence: "Таймкод" },
  { q: 5, text: "Где выполняется обещание первых 3 с? Если нигде — что было обещано?", codes: ["ID5", "T4"], negative: false, evidence: "Таймкоды" },
  { q: 6, text: "Есть ли материал, опыт или мнение, которые мог дать только этот автор?", codes: ["ID6", "K5", "KN2"], negative: false, evidence: "Таймкод или цитата" },
  { q: 7, text: "Есть ли ключевые склейки без мотива (смысл, действие, взгляд, доля)?", codes: ["T1"], negative: true, evidence: "Пакет склейки" },
  { q: 8, text: "Есть ли места, где b-roll иллюстрирует слово буквально, а не смысл фразы?", codes: ["T6"], negative: true, evidence: "Фраза + кадр" },
  { q: 9, text: "Есть ли внутри одной сцены планы с несогласованным светом или цветом без мотива?", codes: ["K2", "K11"], negative: true, evidence: "Пара кадров" },
  { q: 10, text: "Есть ли у композиции планов понятная причина: объект, место под текст, направление взгляда?", codes: ["K4", "K9"], negative: false, evidence: "Кадр с областью" },
  { q: 11, text: "Есть ли фразы, которые можно вычеркнуть без потери смысла?", codes: ["SC2"], negative: true, evidence: "Цитаты" },
  { q: 12, text: "Звучит ли текст как речь, подходит ли тон жанру?", codes: ["SC4"], negative: false, evidence: "Цитаты" },
];

/** Dimension weights by genre (17, §6.2): a hypothesis until calibrated, never used by gates. */
export const GENRE_WEIGHTS_HYPOTHESIS: Readonly<Record<string, Partial<Record<Dimension, number>>>> = {
  "talking-head-short": { idea: 20, frame: 20, motion: 0, edit: 20, sound: 10, voice: 10, text: 10, script: 10 },
  "product-promo-motion": { idea: 25, frame: 10, motion: 20, edit: 10, sound: 10, voice: 5, text: 10, script: 10 },
  "brand-film-ad": { idea: 25, frame: 20, motion: 5, edit: 20, sound: 15, voice: 5, text: 0, script: 10 },
  "podcast-clip": { idea: 20, frame: 10, motion: 0, edit: 25, sound: 15, voice: 15, text: 10, script: 5 },
  "meme-humor": { idea: 25, frame: 5, motion: 5, edit: 30, sound: 15, voice: 5, text: 10, script: 5 },
  "review-lesson-long": { idea: 20, frame: 15, motion: 5, edit: 15, sound: 15, voice: 10, text: 5, script: 15 },
};
