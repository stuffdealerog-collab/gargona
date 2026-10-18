// gaze-core: the Uzbekistan calendar of the content plan (E12.4, note 16 §4.10) and the plan itself.
// The calendar needs no data: public holidays and days off, memorable dates, Ramazon and the two
// hayits, school terms and holidays, and seasons. What is set anew every year (the moon, a decree, an
// order of the Ministry of Preschool and School Education) carries `verify` and is shown with
// «(проверить)». In the plan the calendar is a lane of its own: a reminder comes 10–14 days before an
// occasion, and publication slots before an occasion are tied to it.
// Pure and browser-safe (E2.5): dates are "YYYY-MM-DD" strings computed in UTC; nothing reads the clock.
import { str, GazeError } from "./util";
import { ideaScore, compareIdeas } from "./ideas";

export type CalendarLang = "ru" | "uz" | "en";
export type CalendarKind = "holiday" | "religious" | "memorial" | "school" | "season" | "commerce";

export interface CalendarEntry {
  /** Stable id: "uz:<slug>:<year>". */
  id: string;
  /** First day (YYYY-MM-DD). */
  date: string;
  /** Last day of a span (inclusive); absent for one day. */
  end?: string;
  kind: CalendarKind;
  /** A public day off: true, false, or null when a decree of the year decides. */
  dayOff: boolean | null;
  /** The date is set anew each year (moon, decree, ministry order): shown with «(проверить)». */
  verify: boolean;
  /** A rough season, not a date: shown with «(оценка)». */
  estimate?: boolean;
  title: Record<CalendarLang, string>;
  /** How the date is set, or why the occasion matters for content. */
  note?: Partial<Record<CalendarLang, string>>;
}

/** The marks the plan prints after a title. */
export const VERIFY_MARK: Record<CalendarLang, string> = { ru: "(проверить)", uz: "(tekshirish kerak)", en: "(to verify)" };
export const ESTIMATE_MARK: Record<CalendarLang, string> = { ru: "(оценка)", uz: "(taxminiy)", en: "(estimate)" };

type T3 = Record<CalendarLang, string>;
const t = (ru: string, uz: string, en: string): T3 => ({ ru, uz, en });

/** Fixed dates, every year (Labour Code of Uzbekistan, art. 132; memorable dates by decree). */
const FIXED: { md: string; slug: string; kind: CalendarKind; dayOff: boolean | null; verify?: boolean; title: T3; note?: Partial<T3> }[] = [
  { md: "01-01", slug: "new-year", kind: "holiday", dayOff: true, title: t("Новый год", "Yangi yil", "New Year"), note: t("31 декабря и 2 января — выходные по постановлению на год (проверить)", "31-dekabr va 2-yanvar — yillik qaror boʻyicha dam olish kunlari (tekshirish kerak)", "31 December and 2 January are days off by the year's decree (to verify)") },
  { md: "01-14", slug: "defenders-day", kind: "memorial", dayOff: false, title: t("День защитников Родины", "Vatan himoyachilari kuni", "Defenders of the Motherland Day") },
  { md: "02-09", slug: "navoi-birthday", kind: "memorial", dayOff: false, title: t("День рождения Алишера Навои", "Alisher Navoiy tavallud kuni", "Alisher Navoi's birthday") },
  { md: "02-14", slug: "babur-birthday", kind: "memorial", dayOff: false, title: t("День рождения Захириддина Мухаммада Бабура", "Zahiriddin Muhammad Bobur tavallud kuni", "Babur's birthday") },
  { md: "03-08", slug: "womens-day", kind: "holiday", dayOff: true, title: t("Международный женский день", "Xalqaro xotin-qizlar kuni", "International Women's Day") },
  { md: "03-21", slug: "navruz", kind: "holiday", dayOff: true, title: t("Навруз", "Navroʻz bayrami", "Navruz"), note: t("Дополнительные выходные вокруг Навруза — по постановлению на год (проверить)", "Navroʻz atrofidagi qoʻshimcha dam olish kunlari — yillik qaror boʻyicha (tekshirish kerak)", "Extra days off around Navruz are set by the year's decree (to verify)") },
  { md: "05-09", slug: "memory-day", kind: "holiday", dayOff: true, title: t("День памяти и почестей", "Xotira va qadrlash kuni", "Day of Remembrance and Honour") },
  { md: "06-01", slug: "children-day", kind: "memorial", dayOff: false, title: t("День защиты детей", "Bolalarni himoya qilish kuni", "Children's Day") },
  { md: "09-01", slug: "independence-day", kind: "holiday", dayOff: true, title: t("День независимости", "Mustaqillik kuni", "Independence Day") },
  { md: "10-01", slug: "teachers-day", kind: "holiday", dayOff: true, title: t("День учителя и наставника", "Oʻqituvchi va murabbiylar kuni", "Teachers' and Mentors' Day") },
  { md: "11-11", slug: "sales-1111", kind: "commerce", dayOff: false, verify: true, title: t("11.11: распродажи маркетплейсов (Uzum и другие)", "11.11: marketpleys chegirmalari (Uzum va boshqalar)", "11.11 marketplace sales (Uzum and others)"), note: t("Даты акций каждой площадки проверить", "Har bir maydonchaning aksiya sanalarini tekshirish", "Check each marketplace's sale dates") },
  { md: "12-08", slug: "constitution-day", kind: "holiday", dayOff: true, title: t("День Конституции", "Konstitutsiya kuni", "Constitution Day") },
];

/**
 * The moon (Hijri calendar): approximate dates, always «(проверить)». The Muslim Board of Uzbekistan
 * announces the dates; the days off of the two hayits come by decree.
 */
export const UZ_LUNAR: Record<number, { ramazon: [string, string]; ramazonHayiti: string; qurbonHayiti: string }> = {
  2026: { ramazon: ["2026-02-18", "2026-03-19"], ramazonHayiti: "2026-03-20", qurbonHayiti: "2026-05-27" },
  2027: { ramazon: ["2027-02-08", "2027-03-09"], ramazonHayiti: "2027-03-10", qurbonHayiti: "2027-05-16" },
  2028: { ramazon: ["2028-01-28", "2028-02-25"], ramazonHayiti: "2028-02-26", qurbonHayiti: "2028-05-05" },
};

/**
 * School year starting in September of `y`: approximate terms and holidays. The ministry sets them
 * every year, so every school date is «(проверить)».
 */
function schoolYear(y: number): CalendarEntry[] {
  const e = (slug: string, date: string, end: string | undefined, title: T3, note?: Partial<T3>): CalendarEntry => ({ id: `uz:${slug}:${y}`, date, ...(end ? { end } : {}), kind: "school", dayOff: false, verify: true, title, ...(note ? { note } : {}) });
  const order = t("Даты каникул утверждает Министерство дошкольного и школьного образования на каждый учебный год", "Taʼtil sanalarini har oʻquv yili uchun Maktabgacha va maktab taʼlimi vazirligi belgilaydi", "The Ministry of Preschool and School Education sets the holidays for each school year");
  return [
    e("school-start", `${y}-09-02`, undefined, t("Начало учебного года в школах", "Maktablarda oʻquv yili boshlanishi", "School year starts")),
    e("school-autumn-break", `${y}-11-01`, `${y}-11-08`, t("Осенние каникулы в школах", "Maktablarda kuzgi taʼtil", "School autumn holidays"), order),
    e("school-winter-break", `${y}-12-29`, `${y + 1}-01-10`, t("Зимние каникулы в школах", "Maktablarda qishki taʼtil", "School winter holidays"), order),
    e("school-term-3", `${y + 1}-01-11`, `${y + 1}-03-19`, t("Третья четверть в школах", "Maktablarda uchinchi chorak", "School third term"), order),
    e("uni-winter-session", `${y + 1}-01-05`, `${y + 1}-01-31`, t("Зимняя сессия и каникулы в вузах", "OTMlarda qishki sessiya va taʼtil", "University winter exams and break"), t("У каждого вуза свой график", "Har bir OTMning oʻz jadvali bor", "Each university has its own schedule")),
    e("school-spring-break", `${y + 1}-03-20`, `${y + 1}-03-28`, t("Весенние каникулы в школах (вокруг Навруза)", "Maktablarda bahorgi taʼtil (Navroʻz atrofida)", "School spring holidays (around Navruz)"), order),
    e("school-last-bell", `${y + 1}-05-25`, undefined, t("Последний звонок", "Soʻnggi qoʻngʻiroq", "Last bell")),
  ];
}

function lunar(y: number): CalendarEntry[] {
  const L = UZ_LUNAR[y];
  const how = t("Даты объявляет Управление мусульман Узбекистана; выходной — указом", "Sanalarni Oʻzbekiston musulmonlari idorasi eʼlon qiladi; dam olish kuni — farmon bilan", "The Muslim Board of Uzbekistan announces the dates; the day off comes by decree");
  if (!L) {
    return [{ id: `uz:lunar-missing:${y}`, date: `${y}-01-01`, end: `${y}-12-31`, kind: "religious", dayOff: null, verify: true, title: t(`Рамазон и хайиты ${y}: даты не внесены`, `Ramazon va hayitlar ${y}: sanalar kiritilmagan`, `Ramazon and the hayits ${y}: dates not entered`), note: how }];
  }
  return [
    { id: `uz:ramazon:${y}`, date: L.ramazon[0], end: L.ramazon[1], kind: "religious", dayOff: false, verify: true, title: t("Рамазон", "Ramazon oyi", "Ramadan (Ramazon)"), note: t("Месяц поста: вечерние ифтары, благотворительность; подача сдержанная", "Roʻza oyi: iftorlar, xayriya; ohang vazmin", "The fasting month: evening iftars, charity; keep the tone restrained") },
    { id: `uz:ramazon-hayiti:${y}`, date: L.ramazonHayiti, kind: "religious", dayOff: true, verify: true, title: t("Рамазон хайит", "Ramazon hayiti", "Eid al-Fitr (Ramazon hayiti)"), note: how },
    { id: `uz:qurbon-hayiti:${y}`, date: L.qurbonHayiti, kind: "religious", dayOff: true, verify: true, title: t("Курбан хайит", "Qurbon hayiti", "Eid al-Adha (Qurbon hayiti)"), note: how },
  ];
}

function seasons(y: number): CalendarEntry[] {
  const s = (slug: string, date: string, end: string, kind: CalendarKind, title: T3, note?: Partial<T3>): CalendarEntry => ({ id: `uz:${slug}:${y}`, date, end, kind, dayOff: false, verify: false, estimate: true, title, ...(note ? { note } : {}) });
  return [
    s("new-year-shopping", `${y}-12-15`, `${y}-12-31`, "commerce", t("Новогодние подарки, распродажи и корпоративы", "Yangi yil sovgʻalari, chegirmalar va korporativlar", "New Year gifts, sales and office parties")),
    s("graduation-admission", `${y}-06-01`, `${y}-08-31`, "season", t("Выпускные и поступление в вузы", "Bitiruv kechalari va OTMlarga qabul", "Graduations and university admission")),
    s("wedding-season", `${y}-08-15`, `${y}-10-31`, "season", t("Сезон свадеб", "Toʻylar mavsumi", "Wedding season")),
  ];
}

const DAY_MS = 86400_000;
const parseDay = (s: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || "").trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? ms : null;
};
const fmtDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** "2026-12-08" + n days. */
export const addDays = (day: string, n: number): string => fmtDay((parseDay(day) ?? NaN) + n * DAY_MS);
const WEEKDAY: Record<CalendarLang, string[]> = { ru: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"], uz: ["yak", "dush", "sesh", "chor", "pay", "jum", "shan"], en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
/** "2026-12-08" -> "08.12.2026 вт". */
export const dayLabel = (day: string, lang: CalendarLang = "ru") => {
  const ms = parseDay(day);
  return ms === null ? day : `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)} ${WEEKDAY[lang][new Date(ms).getUTCDay()]}`;
};

/**
 * Calendar entries of Uzbekistan that touch [from, to] (YYYY-MM-DD, inclusive), by date. A span
 * (Ramazon, holidays, seasons) is in when any of its days is.
 */
export function uzCalendar(from: string, to: string): CalendarEntry[] {
  const a = parseDay(from);
  const b = parseDay(to);
  if (a === null || b === null || b < a) return [];
  const y0 = new Date(a).getUTCFullYear();
  const y1 = new Date(b).getUTCFullYear();
  const all: CalendarEntry[] = [];
  for (let y = y0 - 1; y <= y1; y++) {
    if (y >= y0) {
      for (const f of FIXED) all.push({ id: `uz:${f.slug}:${y}`, date: `${y}-${f.md}`, kind: f.kind, dayOff: f.dayOff, verify: !!f.verify, title: f.title, ...(f.note ? { note: f.note } : {}) });
      all.push(...lunar(y), ...seasons(y));
    }
    all.push(...schoolYear(y));
  }
  const seen = new Set<string>();
  return all
    .filter((e) => {
      const s = parseDay(e.date)!;
      const en = parseDay(e.end || e.date)!;
      if (en < a || s > b || seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    })
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id < y.id ? -1 : 1));
}

/** "Навруз", "Рамазон (проверить)", "Сезон свадеб (оценка)". */
export function calendarLabel(e: CalendarEntry, lang: CalendarLang = "ru"): string {
  return `${e.title[lang] || e.title.ru}${e.verify ? ` ${VERIFY_MARK[lang]}` : ""}${e.estimate ? ` ${ESTIMATE_MARK[lang]}` : ""}`;
}

// ---------------------------------------------------------------------------------------------
// The content plan

export interface ContentPlanInput {
  from: string;
  to: string;
  /** Publications a week (1–14, default 2). */
  perWeek?: number;
  /** The author's rubrics, rotated through the slots without an idea. */
  rubrics?: string[];
  /** Saved idea cards (ideas_list); the best go first. A high slop risk stays out unless includeHighRisk. */
  ideas?: any[];
  includeHighRisk?: boolean;
  lang?: CalendarLang;
  /** Calendar kinds to leave out (e.g. ["school"] for a channel without a school audience). */
  skipKinds?: CalendarKind[];
}

export interface CalendarLaneItem extends CalendarEntry {
  label: string;
  /** The reminder window: 14 to 10 days before the occasion. */
  remind: { from: string; to: string };
}

export interface PlanSlot {
  date: string;
  rubric: string | null;
  idea: { id: string | null; title: string; score: number; slopRisk: string | null } | null;
  /** An occasion this slot comes up to (within 14 days before it, or during a span). */
  occasion: { id: string; label: string; date: string } | null;
}

export interface ContentPlan {
  schema: "gargona.content-plan/1";
  region: "UZ";
  from: string;
  to: string;
  perWeek: number;
  lang: CalendarLang;
  calendar: CalendarLaneItem[];
  slots: PlanSlot[];
  reminders: { date: string; until: string; id: string; label: string }[];
  notes: string[];
  text: string;
}

const PLAN_MAX_DAYS = 400;
/** Publication weekdays for n posts a week (Mon = 1 … Sun = 0), spread over the week. */
const SPREAD: Record<number, number[]> = { 1: [3], 2: [2, 5], 3: [1, 3, 5], 4: [1, 2, 4, 6], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };

/**
 * The content plan of the «Авто» mode for [from, to]: the Uzbekistan calendar as a lane of its own
 * (with the reminder 10–14 days ahead), and publication slots filled with the saved ideas (best
 * first, high slop risk last) or the author's rubrics in turn; a slot that comes up to an occasion
 * says so. Pure: the engine passes the saved ideas.
 */
export function contentPlan(q: ContentPlanInput): ContentPlan {
  const lang: CalendarLang = q.lang === "en" || q.lang === "uz" ? q.lang : "ru";
  const a = parseDay(q.from);
  let b = parseDay(q.to);
  if (a === null || b === null || b < a) throw new GazeError("BAD_PERIOD", `bad period: ${q.from} – ${q.to}`, "Pass from and to as YYYY-MM-DD, from not later than to");
  const notes: string[] = [];
  if ((b - a) / DAY_MS > PLAN_MAX_DAYS) {
    b = a + PLAN_MAX_DAYS * DAY_MS;
    notes.push(lang === "ru" ? `план обрезан до ${PLAN_MAX_DAYS} дней` : lang === "uz" ? `reja ${PLAN_MAX_DAYS} kunga qisqartirildi` : `plan cut to ${PLAN_MAX_DAYS} days`);
  }
  const from = fmtDay(a);
  const to = fmtDay(b);
  const perWeek = Math.min(7, Math.max(1, Math.round(Number(q.perWeek) || 2)));
  const skip = new Set(q.skipKinds || []);
  const calendar: CalendarLaneItem[] = uzCalendar(from, to)
    .filter((e) => !skip.has(e.kind))
    .map((e) => ({ ...e, label: calendarLabel(e, lang), remind: { from: addDays(e.date, -14), to: addDays(e.date, -10) } }));
  const reminders = calendar.filter((e) => !e.estimate && e.kind !== "school").map((e) => ({ date: e.remind.from, until: e.remind.to, id: e.id, label: e.label }));
  // Occasions a slot can lead up to: one-day dates and the start of spans (not school terms or seasons).
  const occasions = calendar.filter((e) => e.kind !== "school" && !e.estimate);
  const usable = (Array.isArray(q.ideas) ? q.ideas : []).filter((i) => i && typeof i.title === "string" && i.status !== "dropped");
  const ideas = usable.filter((i) => q.includeHighRisk || i.slopRisk !== "high").sort(compareIdeas);
  const held = usable.length - ideas.length;
  if (held) notes.push(lang === "ru" ? `идей с высоким риском слопа не поставлено: ${held} (сначала idea_check и переделка)` : lang === "uz" ? `yuqori slop xavfli gʻoyalar qoʻyilmadi: ${held}` : `ideas with a high slop risk left out: ${held} (idea_check and rework first)`);
  const rubrics = (q.rubrics || []).map((r) => str(r, 80).trim()).filter(Boolean);
  const days = SPREAD[perWeek];
  const slots: PlanSlot[] = [];
  let ii = 0;
  let ri = 0;
  for (let ms = a; ms <= b; ms += DAY_MS) {
    if (!days.includes(new Date(ms).getUTCDay())) continue;
    const date = fmtDay(ms);
    const occ = occasions.find((e) => (date >= addDays(e.date, -14) && date <= e.date) || (e.end && date >= e.date && date <= e.end));
    const idea = ideas[ii] || null;
    if (idea) ii++;
    const rubric = rubrics.length ? rubrics[ri++ % rubrics.length] : null;
    slots.push({ date, rubric, idea: idea ? { id: typeof idea.id === "string" ? idea.id : null, title: str(idea.title, 160), score: ideaScore(idea), slopRisk: typeof idea.slopRisk === "string" ? idea.slopRisk : null } : null, occasion: occ ? { id: occ.id, label: occ.label, date: occ.date } : null });
  }
  if (!ideas.length && !rubrics.length) notes.push(lang === "ru" ? "нет сохранённых идей и рубрик: слоты пустые (ideas_save, rubrics)" : lang === "uz" ? "saqlangan gʻoyalar va rubrikalar yoʻq: slotlar boʻsh" : "no saved ideas or rubrics: the slots are empty (ideas_save, rubrics)");
  if (calendar.some((e) => e.verify)) notes.push(lang === "ru" ? "даты с пометкой «(проверить)» меняются каждый год (луна, постановления, приказ министерства): сверить до публикации" : lang === "uz" ? "«(tekshirish kerak)» belgili sanalar har yili oʻzgaradi: eʼlondan oldin tekshiring" : "dates marked (to verify) change every year (moon, decrees, the ministry's order): check before publishing");
  const plan: ContentPlan = { schema: "gargona.content-plan/1", region: "UZ", from, to, perWeek, lang, calendar, slots, reminders, notes, text: "" };
  plan.text = contentPlanText(plan);
  return plan;
}

const PLAN_WORDS: Record<CalendarLang, Record<string, string>> = {
  ru: { head: "Контент-план", region: "Узбекистан", lane: "Календарь (отдельная полоса; напоминание за 10–14 дней)", remind: "напомнить", off: "выходной", offDecree: "выходной по постановлению", slots: "Публикации", perWeek: "в неделю", rubric: "рубрика", idea: "идея", empty: "свободный слот", toward: "к поводу", risk: "риск слопа", notes: "Заметки" },
  uz: { head: "Kontent-reja", region: "Oʻzbekiston", lane: "Kalendar (alohida yoʻlak; 10–14 kun oldin eslatma)", remind: "eslatish", off: "dam olish kuni", offDecree: "qaror boʻyicha dam olish", slots: "Eʼlonlar", perWeek: "haftada", rubric: "rubrika", idea: "gʻoya", empty: "boʻsh slot", toward: "sababga", risk: "slop xavfi", notes: "Eslatmalar" },
  en: { head: "Content plan", region: "Uzbekistan", lane: "Calendar (a lane of its own; reminder 10–14 days ahead)", remind: "remind", off: "day off", offDecree: "day off by decree", slots: "Publications", perWeek: "a week", rubric: "rubric", idea: "idea", empty: "free slot", toward: "toward", risk: "slop risk", notes: "Notes" },
};

export function contentPlanText(p: ContentPlan): string {
  const W = PLAN_WORDS[p.lang];
  const L = [`${W.head} ${dayLabel(p.from, p.lang).slice(0, 10)} – ${dayLabel(p.to, p.lang).slice(0, 10)} (${W.region})`, `${W.lane}:`];
  for (const e of p.calendar) {
    const when = e.end ? `${dayLabel(e.date, p.lang)} – ${dayLabel(e.end, p.lang)}` : dayLabel(e.date, p.lang);
    const off = e.dayOff === true ? ` · ${W.off}` : e.dayOff === null ? ` · ${W.offDecree} ${VERIFY_MARK[p.lang]}` : "";
    const remind = e.kind === "school" || e.estimate ? "" : ` · ${W.remind} ${dayLabel(e.remind.from, p.lang).slice(0, 5)}–${dayLabel(e.remind.to, p.lang).slice(0, 5)}`;
    const note = e.note?.[p.lang] || "";
    L.push(`  ${when} · ${e.label}${off}${remind}${note ? ` — ${note}` : ""}`);
  }
  L.push(`${W.slots} (${p.perWeek} ${W.perWeek}):`);
  for (const s of p.slots) {
    const what = [s.rubric ? `${W.rubric} «${s.rubric}»` : "", s.idea ? `${W.idea} «${s.idea.title}»${s.idea.slopRisk === "high" ? ` (${W.risk}: high)` : ""}` : ""].filter(Boolean).join(" · ") || W.empty;
    L.push(`  ${dayLabel(s.date, p.lang)} · ${what}${s.occasion ? ` · ${W.toward}: ${s.occasion.label}` : ""}`);
  }
  if (p.notes.length) L.push(`${W.notes}: ${p.notes.join("; ")}`);
  return L.join("\n");
}
