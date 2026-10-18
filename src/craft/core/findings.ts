/**
 * From a measured hit to a finding of gargona.craft-report/1: the code's dimension and severity,
 * capped by the origin of the material (17 §4.3), why it is bad in an editor's words, and the
 * fixes (auto only for objective defects, §5.13; «Это намеренно» on every finding, §6.7).
 * Texts are Russian for now (the language of note 17); the UI layer translates them.
 */
import { appliesTo, codeInfo, parseCode, type Origin, type Severity } from "./codes.js";
import type { Finding, Fix, Region } from "./report.js";

export interface Hit {
  time: [number, number] | null;
  value?: number;
  unit?: string | null;
  measured: string;
  confidence: number;
  region?: Region | null;
  layers?: string[] | null;
  threshold?: { low?: number | null; high?: number | null } | null;
}

const WHY: Record<string, string> = {
  "D1.black-frames": "Чёрный кадр посреди плана зритель видит как мигание и сбой монтажа.",
  "D2.frozen-frames": "Картинка замирает, а время идёт: выглядит как зависание или брак генерации.",
  "D3.flashing": "Частые вспышки утомляют и опасны для людей со светочувствительной эпилепсией; площадки требуют предупреждения или не пропускают такое.",
  "Z6.clipping": "Срезанные пики слышны как хрип и искажения, особенно в телефоне.",
  "Z6.true-peak": "Межсемпловые пики выше −1 dBTP клиппуют после перекодирования площадкой.",
  "Z4.loudness-jump": "Резкий скачок громкости бьёт по ушам и заставляет зрителя тянуться к громкости.",
  "IS8.level-jump": "Голос меняет громкость на склейке: слышно, что куски записаны отдельно.",
  "Z7.click-at-cut": "Обрыв волны на склейке слышен как щелчок.",
  "Z5.digital-silence": "Полная цифровая тишина внутри речи звучит как провал: комнатный тон пропадает.",
  "K10.black-bars": "Картинка не заполняет кадр: площадка добавит свои поля, ролик выглядит чужим форматом.",
  "K10.aspect-mismatch": "Площадка показывает на весь экран другой формат: она сама добавит поля или обрежет кадр, и ролик выглядит чужим в ленте.",
  "K10.soft-upscale": "Картинка увеличена из меньшего размера: мыло рядом с резкими планами бросается в глаза.",
  "K10.fps-judder": "Движение снято с другой частотой кадров и показано повтором кадров: оно дёргается рывками.",
  "T2.cut-off-beat": "Склейки стабильно опаздывают или спешат относительно доли: монтаж и музыка расходятся, ритм ощущается небрежным.",
  "T2.cut-every-beat": "Склейка на каждую долю подряд — механика: монтаж перестаёт рассказывать и превращается в метроном.",
  "M8.text-outside-frame": "Текст обрезан краем кадра: его невозможно прочитать целиком.",
  "N1.caption-under-ui": "Субтитры попадают под кнопки и подписи площадки: зритель их не прочтёт.",
  "N1.text-under-ui": "Текст попадает под кнопки и подписи площадки: в вертикальном ролике его закроет интерфейс.",
  "N3.uz-okina": "В узбекской латинице «oʻ» и «gʻ» пишутся с ʻ (U+02BB); апостроф или кавычка — орфографическая ошибка и ломают поиск.",
  "N3.mixed-script": "В одном слове смешаны латиница и кириллица: это ошибка, она ломает поиск и шрифты.",
  "N8.fallback-glyph": "Знака нет в шрифте, и браузер рисует его другим шрифтом: буква выбивается формой и толщиной. Так ломаются oʻ и gʻ и кириллица в дисплейных шрифтах.",
  "N8.font-missing": "Шрифт композиции не загрузился: весь текст показан запасным шрифтом, не тем, что задумано.",
  "N7.synthetic-style": "У шрифта нет нужного начертания, и браузер подделывает его: жирный — обводкой контура, курсив — наклоном прямых букв. Буквы расплываются, слипаются и выглядят дёшево.",
  "N6.kerning-outlier": "В крупном кегле видна каждая пара букв: потерянный кернинг (текст разбит на буквы, font-kerning: none) или буква не на своём месте дают дыры и слипания.",
  "N9.hanging-preposition": "Короткий предлог или союз в конце строки отрывается от слова, к которому относится: строка читается с запинкой.",
  "N4.text-too-short": "Субтитр исчезает раньше, чем его успевают прочесть: зритель выбирает между текстом и картинкой.",
  "M12.banding": "Ступеньки на тёмном градиенте после сжатия площадкой видны как полосы.",
  "M11.strobing": "Быстрое движение без размытия распадается на отдельные положения — глаз видит стробинг.",
  "M4.glass-glow": "Тёмный фон со свечением, «каплями» и стеклом — самая частая подача ИИ-моушна: ролик выглядит как шаблон, а не как бренд. Если это выбор бренда — отметьте «Это намеренно».",
  "D4.wrong-duration": "Клип другой длины, чем заказан: в монтаж он не встанет, а оплачена заказанная длина.",
  "D4.wrong-size": "Кадр не того размера или пропорций, что заказаны: его придётся кадрировать с потерей картинки.",
  "D4.wrong-fps": "Частота кадров не та, что заказана: при монтаже движение будет дёргаться.",
  "D4.wrong-format": "Поставщик вернул не то, что заказано (нет видео или звука): клип нельзя использовать.",
  "D4.broken-file": "Файл не читается или не декодируется: генерация сорвалась.",
  "D5.empty-frame": "Вместо картинки ровная заливка: так фильтр поставщика заменяет то, что не пропустил.",
  "D5.near-empty": "Почти ровная заливка: возможно, фильтр поставщика, а возможно, сцена почти без деталей (туман, светлая стена) — кадры сначала смотрит судья вслепую.",
};

const REGENERATE: Fix = { label: "Перегенерировать клип (с согласия автора: тратит кредиты)", by: "claude", auto: false, cost: "кредиты генерации" };
const INTENTIONAL: Fix = { label: "Это намеренно", by: "user", needs_reason: false, remember: ["project", "style"] };
const FIXES: Record<string, Fix[]> = {
  "D1.black-frames": [{ label: "Вырезать чёрные кадры", by: "engine", tool: "timeline_remove_range", auto: true }],
  "D2.frozen-frames": [
    { label: "Вырезать застывший кусок", by: "engine", tool: "timeline_remove_range", auto: true },
    { label: "Перегенерировать клип", by: "claude", auto: false },
  ],
  "D3.flashing": [{ label: "Смягчить вспышки: убрать резкие перепады яркости", by: "claude", auto: false }],
  "Z6.clipping": [
    { label: "Снизить громкость клипа до пиков ниже −1 dBTP", by: "claude", tool: "timeline_set_clip", auto: false },
    { label: "Лимитер на экспорте: потолок −1 dBTP", by: "engine", auto: true },
  ],
  "Z6.true-peak": [{ label: "Лимитер на экспорте: потолок −1 dBTP", by: "engine", auto: true }],
  "Z4.loudness-jump": [{ label: "Выровнять громкость участка проводкой громкости", by: "claude", tool: "timeline_set_clip", auto: false }],
  "IS8.level-jump": [{ label: "Выровнять громкость голоса между клипами (±1 LU)", by: "engine", tool: "timeline_set_clip", auto: true }],
  "Z7.click-at-cut": [{ label: "Перекрёстная склейка 10–20 мс на стыке", by: "engine", tool: "timeline_set_clip", auto: true }],
  "Z5.digital-silence": [{ label: "Подложить комнатный тон из этой же записи", by: "claude", auto: false }],
  "K10.black-bars": [{ label: "Кадрировать под формат проекта", by: "engine", tool: "timeline_set_clip", auto: true }],
  // a reframe from 16:9 to 9:16 keeps a third of the picture: which third is a decision, so Claude asks
  "K10.aspect-mismatch": [{ label: "Перевести проект в формат площадки и переразметить планы (кадрирование с выбором главного в кадре)", by: "claude", tool: "project_settings", auto: false }],
  "K10.soft-upscale": [{ label: "Заменить исходником в полном разрешении", by: "user" }],
  "K10.fps-judder": [{ label: "Конвертировать частоту кадров с интерполяцией или ускорением", by: "claude", auto: false }],
  "T2.cut-off-beat": [{ label: "Сдвинуть склейки на долю или на 1–2 кадра раньше неё", by: "claude", tool: "montage_beat_sync", auto: false }],
  "T2.cut-every-beat": [{ label: "Оставить склейки на смене смысла и секции, остальные доли пропустить", by: "claude", tool: "montage_beat_sync", auto: false }],
  "M8.text-outside-frame": [{ label: "Вписать текст в кадр с полями безопасной зоны", by: "claude", tool: "motion_update", auto: true }],
  "N1.caption-under-ui": [{ label: "Поднять субтитры в безопасную зону площадки", by: "claude", tool: "motion_update", auto: true }],
  "N1.text-under-ui": [{ label: "Перенести текст в безопасную зону площадки", by: "claude", tool: "motion_update", auto: true }],
  "N3.uz-okina": [{ label: "Заменить на ʻ (U+02BB)", by: "engine", auto: true }],
  "N3.mixed-script": [{ label: "Исправить буквы на один алфавит", by: "claude", auto: false }],
  "N8.fallback-glyph": [{ label: "Взять шрифт, где есть эти знаки (латиница с ʻ, кириллица), или подключить начертание с ними", by: "claude", tool: "motion_update", auto: false }],
  "N8.font-missing": [{ label: "Подключить шрифт (файл проекта или веб-шрифт) или заменить на доступный", by: "claude", tool: "motion_update", auto: false }],
  "N7.synthetic-style": [{ label: "Подключить настоящее начертание (@font-face с font-weight 700 или font-style italic) или убрать жирный и курсив", by: "claude", tool: "motion_update", auto: false }],
  "N6.kerning-outlier": [{ label: "Вернуть кернинг шрифта (font-kerning: normal; анимировать слова или разбивать с сохранением кернинга) и поставить буквы на место", by: "claude", tool: "motion_update", auto: false }],
  "N9.hanging-preposition": [{ label: "Перенести короткое слово на следующую строку (неразрывный пробел после него)", by: "claude", auto: false }],
  "N4.text-too-short": [{ label: "Удлинить показ субтитра или сократить его текст", by: "claude", auto: false }],
  "M12.banding": [{ label: "Добавить лёгкое зерно или дизеринг на тёмный градиент", by: "claude", tool: "motion_update", auto: false }],
  // The runtime has no shutter-angle blur yet (17 §5.5 М11 fix): until it does, Claude fixes it by hand.
  "M11.strobing": [
    { label: "Добавить размытие в движении по направлению шага (угол затвора около 180°)", by: "claude", tool: "motion_update", auto: false },
    { label: "Растянуть движение, чтобы шаг за кадр стал меньше", by: "claude", tool: "motion_update", auto: false },
  ],
  "M4.glass-glow": [{ label: "Оформить по бренд-киту: цвета, фон и фактура бренда вместо свечения и стекла", by: "claude", tool: "motion_update", auto: false }],
  // A regeneration spends credits: Claude asks the creator. The one free regeneration of §8.1 is not a fix
  // anyone applies from a report: decideGeneration starts it on the gateway's worker.
  "D4.wrong-duration": [REGENERATE],
  "D4.wrong-size": [REGENERATE],
  "D4.wrong-fps": [REGENERATE],
  "D4.wrong-format": [REGENERATE],
  "D4.broken-file": [REGENERATE],
  "D5.empty-frame": [{ label: "Перегенерировать клип с другим промптом", by: "claude", auto: false }],
  "D5.near-empty": [{ label: "Перегенерировать клип с другим промптом", by: "claude", auto: false }],
};

const ORIGIN_RU: Record<Origin, string> = {
  generated: "генерация (из журнала)",
  tts: "синтез голоса (из журнала)",
  live: "живая съёмка автора (из журнала)",
  imported: "внешний ролик: происхождение неизвестно",
  motion: "моушн по коду",
};

const RANK: Severity[] = ["critical", "major", "minor", "question", "unsure"];
const lower = (a: Severity, b: Severity): Severity => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);

/**
 * Severity of a code for material of an origin, or null when the check does not apply (17 §4.3).
 * Unknown origin (null) is external material. Whatever the registry says, style findings on
 * external material stay at "minor" or below (§4.3, §6.5): the validator holds reports to that.
 */
export function severityFor(code: string, origin: Origin | null): Severity | null {
  const info = codeInfo(code);
  if (!info) return null;
  const a = appliesTo(code, origin);
  if (a === "no" || a === "on-request") return null;
  if (a === "question-only") return "question";
  const external = !origin || origin === "imported";
  if ((a === "minor-max" || external) && !info.defect) return lower(info.severity, "minor");
  return info.severity;
}

/** A fix runs without asking only for an objective defect raised as critical or major (17 §5.13):
 *  a question may be intended, an unsure finding is not established. */
export function autoAllowed(code: string, severity: Severity): boolean {
  return !!codeInfo(code)?.defect && (severity === "critical" || severity === "major");
}

export function makeFinding(id: string, code: string, hit: Hit, o: { origin?: Origin | null; detector?: { id: string; version: string }; frames?: Finding["evidence"]["frames"] } = {}): Finding | null {
  const pc = parseCode(code);
  if (!pc || !pc.info) throw new Error(`unknown craft code ${code}`);
  const sev = severityFor(code, o.origin ?? null);
  if (!sev) return null;
  const info = pc.info;
  const severity: Severity = hit.confidence < 0.5 ? "unsure" : sev;
  return {
    id,
    dim: info.dim,
    code,
    severity,
    time: hit.time ? [round(hit.time[0]), round(hit.time[1])] : null,
    region: hit.region ?? null,
    layers: hit.layers ?? null,
    evidence: {
      measured: hit.measured,
      value: hit.value ?? null,
      unit: hit.unit ?? null,
      threshold: hit.threshold ? { ...hit.threshold, status: info.norm } : { status: info.norm },
      reference: { class: "rough-norm", text: info.norm === "rule" ? "объективный брак или правило площадки" : "гипотеза до калибровки на корпусе жанра (17, §4.6)" },
      frames: o.frames ?? (hit.time ? [{ t: round(hit.time[0]) }] : []),
      detector: o.detector ?? null,
    },
    provenance: o.origin ? ORIGIN_RU[o.origin] : null,
    why: WHY[code] || info.title,
    measurement_confidence: Math.max(0, Math.min(1, hit.confidence)),
    judgement: hit.confidence < 0.5 ? "unsure" : "signal-only",
    fixes: [...(FIXES[code] || []).map((f) => ({ ...f, auto: !!f.auto && autoAllowed(code, severity) })), INTENTIONAL],
  };
}

const round = (x: number) => Math.round(x * 1000) / 1000;
