// gaze-core: the idea check v0 (E12.7, note 16 §4.5, §6.9, §7.4; note 17 §5.10, §5.11, §6.8).
// Before anything is filmed or generated, an idea gets: the slop-bait risk (low / medium / high) with
// its reasons and what the author should add; the platform's rules it touches; the pre-production part
// of the critic's rubric (yes / no / unsure, never without evidence); and the five scores of the card
// (demand, gap, fit, novelty, cost) from the author's OWN data, each with its source and reason.
// Market data does not exist before the gates: the gap stays empty and the card says so.
// Rules kept here: the topic alone never raises the risk (a sensitive niche only makes the check
// stricter); no named video of someone else is ever called slop; shock and manipulation formats are
// never recommended; Claude may change a score only with a reason, and the reason is kept.
// Pure and browser-safe (E2.5): no clock (the engine passes `at`), no files, no network.
import { clamp, num, str, median, rnd, compactNum, plural } from "./util";
import { STOP, tokens } from "./dna";
import { ideaScore, type IdeaCheckStamp, type SlopLevel } from "./ideas";

export type IdeaPlatform = "youtube" | "shorts" | "tiktok" | "instagram" | "telegram";
export const IDEA_PLATFORMS: IdeaPlatform[] = ["youtube", "shorts", "tiktok", "instagram", "telegram"];
export type ScoreKey = "demand" | "gap" | "fit" | "novelty" | "cost";
const SCORE_KEYS: ScoreKey[] = ["demand", "gap", "fit", "novelty", "cost"];

/** What the author will bring and use (true / false; absent = read from the idea's text). */
export interface AuthorPlan {
  face?: boolean;
  ownVoice?: boolean;
  ownFootage?: boolean;
  opinion?: boolean;
  aiVoice?: boolean;
  generatedVisuals?: boolean;
  slideshow?: boolean;
  stock?: boolean;
  reusedClips?: boolean;
  aiPersona?: boolean;
  /** Cost: a shoot is needed, how many generations, hours of work. */
  shoot?: boolean;
  generations?: number;
  hours?: number;
}

/** The author's own data: their channel's videos (Style DNA of own files, a YouTube Studio CSV), their comments and searches. */
export interface AuthorData {
  videos?: { title: string; views?: number | null; published?: string | null; duration?: number | null }[];
  comments?: string[];
  searches?: string[];
  capabilities?: { face?: boolean; voice?: boolean; films?: boolean };
}

export interface IdeaCheckInput {
  idea: any;
  platform?: string;
  plan?: AuthorPlan;
  author?: AuthorData;
  /** Claude's corrections: a score is taken only together with its reason. */
  claude?: { scores?: Partial<Record<ScoreKey, number>>; reasons?: Partial<Record<ScoreKey, string>> };
  lang?: "ru" | "en";
  /** ISO time for the stamp on the card (the engine passes the clock). */
  at?: string;
}

export interface ScoreOut {
  value: number | null;
  source: "author_data" | "plan" | "claude" | "none";
  reason: string;
}
export interface SlopSignal {
  id: string;
  weight: number;
  /** One severe signal makes the risk high whatever the points. */
  severe: boolean;
  why: string;
  evidence: string | null;
}
export interface RuleCheck {
  id: string;
  platform: IdeaPlatform | "all";
  status: "ok" | "risk" | "violation";
  rule: string;
  source: string;
  /** A rule of another platform written from public policy, still to check against its current text. */
  verify: boolean;
}
export interface RubricAnswer {
  code: string;
  question: string;
  answer: "yes" | "no" | "unsure";
  evidence: string | null;
}
export interface IdeaCheckResult {
  schema: "gargona.idea-check/1";
  version: "v0";
  idea: { id: string | null; title: string; platform: IdeaPlatform };
  verdict: "go" | "rework" | "stop";
  slopRisk: { level: SlopLevel; points: number; sensitive: boolean; authorLayer: "present" | "absent" | "unknown"; signals: SlopSignal[]; add: string[] };
  platformRules: RuleCheck[];
  rubric: RubricAnswer[];
  scores: Record<ScoreKey, ScoreOut>;
  /** ideaScore of the known scores: demand + gap + fit + novelty − cost. */
  rank: number;
  coverage: string;
  reasons: string[];
  warnings: string[];
  stamp: IdeaCheckStamp;
  /** For ideas_save: the scores that are known, the risk and the stamp (with the idea's id, or the whole idea). */
  patch: any;
  text: string;
}

// ---------------------------------------------------------------------------------------------
// Signals in the idea's own words (RU, EN, UZ). \b does not work next to Cyrillic: (?<!\p{L}) does.

const RX = {
  aiVoice: /озвуч\S*\s+(?:ии|нейросет\S*|ai)(?!\p{L})|(?<!\p{L})(?:ии|ai|нейро)[- ]?(?:озвуч\S*|голос\S*|диктор\S*)|\bai[- ]?voice|\btts\b|text[- ]to[- ]speech|синтез\S* (?:речи|голоса)|elevenlabs|sun'?iy intellekt ovoz/iu,
  generated: /сгенерир\S*|генерац\S* (?:кадр|видео|картин|изображ)|(?:кадры|видео|картинки) (?:нейросет|ии(?!\p{L}))|ai[- ]generated|generated (?:visuals|footage|images|video|clips)|midjourney|\bsora\b|\bveo\b|\bkling\b|\brunway\b|generatsiya/iu,
  slideshow: /слайд[- ]?шоу|slide ?show|бегущ\S* (?:текст|строк)|scrolling text|текст поверх фото/iu,
  stock: /сток\S* (?:кадр|видео|футаж)|stock (?:footage|clips|video)|футаж\S* из стока/iu,
  faceless: /без лица|faceless|no face|yuzsiz|без ведущего/iu,
  face: /сниму себя|снять себя|себя в кадре|я в кадре|на камеру|on camera|my face|film myself|o'zimni suratga|ведущ\S* в кадре/iu,
  ownVoice: /своим голосом|свой голос|мой голос|озвучу сам|own voice|my voice|i narrate|o'z ovozim/iu,
  ownFootage: /(?<!\p{L})сниму|(?<!\p{L})снимаю|съёмк\S* на месте|(?<!\p{L})на месте(?!\p{L})|своя съёмка|свои кадры|own footage|film (?:it|on location)|shoot (?:it|on location)|on location|suratga olaman/iu,
  opinion: /мо[её] мнение|сво[её] мнение|я считаю|по-моему|личный опыт|мой опыт|my take|my opinion|my experience|i think|fikrim|tajribam/iu,
  reused: /нарезк\S* (?:из|чужих)|чуж\S* (?:ролик\S*|видео|клип\S*|фрагмент\S*|контент)|перезалив\S*|re-?upload|compilation of (?:clips|videos)/iu,
  rescue: /(?:животн\S*|щен\S*|кот(?:ён|енок|ик|а|у)?\S*|собак\S*|animal|puppy|kitten|dog|cat)[^.!?\n]{0,60}(?:в беде|спаса\S*|спасени\S*|rescue\S*|in danger|trapped|застрял\S*|тонет|тонущ\S*)|(?:спаса\S*|спасени\S*|rescue\S*)[^.!?\n]{0,40}(?:животн\S*|щен\S*|котён\S*|собак\S*|animal|puppy|kitten|dog)/iu,
  shock: /(?<!\p{L})шок\S*|shocking|вы не поверите|you won'?t believe|(?<!\p{L})жесть|до слёз|манипуляц\S*|prank gone|шокир\S*|hayratlanarli/iu,
  aiPersona: /(?<!\p{L})ии[- ]персон\S*|ai[- ](?:persona|avatar|influencer|host)|виртуальн\S* (?:ведущ\S*|блогер\S*|персонаж\S*)|аватар\S* (?:ии|нейросет\S*)|digital human|heygen|synthesia|(?<!\p{L})ии[- ]ведущ\S*/iu,
  sensitive: /здоров\S*|лечени\S*|болезн\S*|(?<!\p{L})диет\S*|(?<!\p{L})врач\S*|медицин\S*|лекарств\S*|(?<!\p{L})деньг\S*|(?<!\p{L})денег|заработ\S*|инвест\S*|крипт\S*|кредит\S*|ипотек\S*|налог\S*|(?<!\p{L})закон\S*|юрид\S*|юрист\S*|(?<!\p{L})дет(?:и|ей|ям|ск\S*)(?!\p{L})|\bhealth|\bmedic\S*|\bdiet\b|\bdoctor|\bmoney\b|\binvest\S*|\bcrypto|\bloans?\b|\btax(?:es)?\b|\blegal\b|\blaw\b|\blawyer|\bkids\b|\bchildren\b|salomatlik|davolash|\bpul\b|\bkredit|\bsoliq|\bhuquq|\bbolalar/iu,
  list: /(?:^|[^\d])\d{1,3}\s*(?:фактов|факта|причин\S*|способ\S*|ошиб\S*|лайфхак\S*|вещ\S*|мест(?:а|о)?(?!\p{L})|секрет\S*|facts?\b|reasons?\b|ways?\b|things\b|tips\b|mistakes\b|places\b|secrets\b|hacks\b|ta (?:fakt|sabab|usul))|(?<!\p{L})топ[- ]?\d+|\btop[- ]?\d+|подборк\S*|\bcompilation\b/iu,
  cliche: /в этом видео|давайте разбер\S*|без лишних слов|не забудьте подписаться|это изменит (?:всё|вашу)|секрет,? о котором|досмотрите до конца|in this video|let'?s dive|you won'?t believe|game[- ]changer|without further ado|unlock the secret|ushbu videoda/iu,
  payoff: /результат|итог|развязк|ответ|вывод|финал|петл|payoff|reveal|result|answer|ending|loop|natija/iu,
  turn: /поворот|но потом|оказалось|кульминац|неожидан|twist|turn|but then|turns out|climax|burilish/iu,
  request: /сдела|расскаж|сними|покаж|разбер|please make|make a video|do a video|can you|could you|qilib ber|ko'rsat|aytib ber/iu,
};

const STOP_RU_UZ = new Set("и в во на не что как это с со по за из к ко у о об от до для или а но же ли бы то все всё так его её их мы вы ты он она они я мой твой наш ваш свой этот эта эти тот та те там тут где когда почему зачем про при над под без через ещё уже только очень va bu u men sen biz siz ular bilan uchun ham emas qanday nima".split(" "));
/** Content words, cut to 5 letters (a crude stem: «Самарканде» and «Самарканд» meet). */
const words = (s: string) => new Set(tokens(String(s || "")).filter((w) => w.length > 2 && !STOP.has(w) && !STOP_RU_UZ.has(w)).map((w) => (w.length > 5 ? w.slice(0, 5) : w)));
/** Jaccard similarity of two texts' content words. */
export function textSimilarity(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

const firstMatch = (re: RegExp, text: string) => {
  const m = re.exec(text);
  return m ? m[0].trim().slice(0, 80) : null;
};

/** The idea's words in one text: title, angle, format, promise, audience, notes, package, hooks, beats, script. */
function ideaText(i: any): string {
  const hooks = Array.isArray(i?.hooks) ? i.hooks.flatMap((h: any) => [h?.line, h?.visual, h?.onScreen]) : [];
  const beats = Array.isArray(i?.beats) ? i.beats.map((b: any) => b?.beat) : [];
  return [i?.title, i?.angle, i?.format, i?.promise, i?.audience, i?.notes, i?.package?.title, i?.package?.thumbnail?.text, ...hooks, ...beats, i?.script]
    .filter((x) => typeof x === "string" && x.trim())
    .map((x: string) => str(x, 20000))
    .join("\n");
}

// ---------------------------------------------------------------------------------------------
// Platform rules (YouTube from notes 16 §7.4 and 17 §5.11; the others from their public policies, to verify)

type Facts = { ids: Set<string>; synthetic: boolean };
interface RuleDef {
  id: string;
  platforms: (IdeaPlatform | "all")[];
  rule: [string, string];
  source: string;
  verify: boolean;
  status: (f: Facts) => RuleCheck["status"];
}
const RULES: RuleDef[] = [
  { id: "gargona.no_shock", platforms: ["all"], rule: ["Форматы на шоке и манипуляции Gargona не рекомендует никогда", "Gargona never recommends formats built on shock and manipulation"], source: "note 16 §7.4", verify: false, status: (f) => (f.ids.has("rescue_bait") ? "violation" : f.ids.has("shock") ? "risk" : "ok") },
  { id: "yt.inauthentic", platforms: ["youtube", "shorts"], rule: ["YPP: неаутентичный (массовый, шаблонный, повторяющийся) контент не монетизируется", "YPP: inauthentic (mass-produced, templated, repetitive) content is not monetised"], source: "YouTube Partner Program policies, inauthentic content; note 16 §4.5, §7.4", verify: false, status: (f) => (f.ids.has("no_author_layer") || f.ids.has("ai_voice_over_generated") ? "violation" : f.ids.has("list_format") || f.ids.has("slideshow") || f.ids.has("author_layer_unknown") || f.ids.has("near_repeat") ? "risk" : "ok") },
  { id: "yt.reused", platforms: ["youtube", "shorts"], rule: ["YPP: повторно используемый контент без голоса автора или нового смысла", "YPP: reused content without the author's voice or new meaning"], source: "YouTube Partner Program policies, reused content; note 17 Кн6", verify: false, status: (f) => (f.ids.has("reused") ? "violation" : "ok") },
  { id: "yt.shock", platforms: ["youtube", "shorts"], rule: ["Шок и манипуляция (животное в беде, которое потом «спасают») — без монетизации с 16.07.2026, даже без ИИ", "Shock and manipulation (an animal in danger that is then «rescued»): not monetised since 16.07.2026, even without AI"], source: "note 16 §7.4", verify: false, status: (f) => (f.ids.has("rescue_bait") ? "violation" : f.ids.has("shock") ? "risk" : "ok") },
  { id: "yt.ai_persona", platforms: ["youtube", "shorts"], rule: ["ИИ-персона на темах здоровья, денег, права — категория без монетизации", "An AI persona on health, money or law: a category without monetisation"], source: "note 16 §7.4", verify: false, status: (f) => (f.ids.has("ai_persona_sensitive") ? "violation" : f.ids.has("ai_persona") ? "risk" : "ok") },
  { id: "yt.synthetic_label", platforms: ["youtube", "shorts"], rule: ["Реалистичный изменённый или синтетический контент отмечается при загрузке", "Realistic altered or synthetic content is disclosed at upload"], source: "YouTube altered or synthetic content disclosure; note 17 Кн4", verify: false, status: (f) => (f.synthetic ? "risk" : "ok") },
  { id: "tt.ai_label", platforms: ["tiktok"], rule: ["Реалистичный ИИ-контент получает метку AI-generated", "Realistic AI content carries the AI-generated label"], source: "TikTok Community Guidelines, AI-generated content", verify: true, status: (f) => (f.synthetic ? "risk" : "ok") },
  { id: "tt.unoriginal", platforms: ["tiktok"], rule: ["Неоригинальный контент (перезаливы, нарезки без доработки) не попадает в ленту «Для вас»", "Unoriginal content (re-uploads, clips without changes) is not eligible for the For You feed"], source: "TikTok For You feed eligibility standards", verify: true, status: (f) => (f.ids.has("reused") ? "violation" : f.ids.has("no_author_layer") ? "risk" : "ok") },
  { id: "ig.ai_label", platforms: ["instagram"], rule: ["Реалистичный ИИ-контент получает метку «AI info»", "Realistic AI content gets the «AI info» label"], source: "Meta AI labelling", verify: true, status: (f) => (f.synthetic ? "risk" : "ok") },
  { id: "ig.unoriginal", platforms: ["instagram"], rule: ["Перепосты чужого без доработки теряют охват: приоритет у оригинальных авторов", "Reposts of others' content without changes lose reach: original creators come first"], source: "Instagram originality ranking", verify: true, status: (f) => (f.ids.has("reused") ? "violation" : "ok") },
  { id: "tg.trust", platforms: ["telegram"], rule: ["Telegram не наказывает за ИИ-контент; подписчики остаются за авторский слой", "Telegram does not penalise AI content; subscribers stay for the author's own layer"], source: "note 16 §12 (Gargona's rule)", verify: false, status: (f) => (f.ids.has("no_author_layer") ? "risk" : "ok") },
];

// ---------------------------------------------------------------------------------------------

const level = (points: number, severe: boolean, sensitive: boolean): SlopLevel => (severe || points >= (sensitive ? 4 : 5) ? "high" : points >= (sensitive ? 1 : 2) ? "medium" : "low");

/**
 * The idea check v0: a structured card with reasons. `idea` is an idea card (or anything with a title);
 * `plan` says what the author will bring (otherwise it is read from the idea's words); `author` is the
 * author's own data. Throws nothing on thin input: unknowns become «unsure» and empty scores.
 */
export function ideaCheck(q: IdeaCheckInput): IdeaCheckResult {
  const ru = q.lang !== "en";
  const W = (r: string, e: string) => (ru ? r : e);
  const idea = q.idea && typeof q.idea === "object" ? q.idea : { title: String(q.idea || "") };
  const title = str(idea.title, 160).trim() || W("(без названия)", "(untitled)");
  const platform: IdeaPlatform = (IDEA_PLATFORMS as string[]).includes(String(q.platform)) ? (q.platform as IdeaPlatform) : "youtube";
  const text = ideaText(idea);
  const P = q.plan || {};
  const has = (k: keyof typeof RX) => RX[k].test(text);
  const bool = (v: boolean | undefined, k: keyof typeof RX) => (typeof v === "boolean" ? v : has(k));
  const tri = (v: boolean | undefined, yes: keyof typeof RX, no?: keyof typeof RX): boolean | null => (typeof v === "boolean" ? v : has(yes) ? true : no && has(no) ? false : null);

  const aiVoice = bool(P.aiVoice, "aiVoice");
  const generated = bool(P.generatedVisuals, "generated");
  const slideshow = bool(P.slideshow, "slideshow");
  const stock = bool(P.stock, "stock");
  const reused = bool(P.reusedClips, "reused");
  const aiPersona = bool(P.aiPersona, "aiPersona");
  const faceless = typeof P.face === "boolean" ? !P.face : has("faceless");
  const face = typeof P.face === "boolean" ? P.face : has("face") ? true : faceless ? false : null;
  let ownVoice = tri(P.ownVoice, "ownVoice");
  if (ownVoice === null && aiVoice) ownVoice = false;
  const ownFootage = tri(P.ownFootage, "ownFootage");
  const opinion = tri(P.opinion, "opinion");
  const sensitive = has("sensitive");
  const layer = { face, ownVoice, ownFootage, opinion };
  const present = Object.values(layer).some((v) => v === true);
  const machineMade = aiVoice || generated || slideshow || stock || faceless || reused || aiPersona;
  const authorLayer: "present" | "absent" | "unknown" = present ? "present" : machineMade ? "absent" : "unknown";

  // ------------------------------------------------------------------ the author's own data
  const vids = (q.author?.videos || []).filter((v) => v && typeof v.title === "string" && v.title.trim()).slice(0, 500);
  const recent = vids.slice().sort((a, b) => String(b.published || "").localeCompare(String(a.published || ""))).slice(0, 30);
  const nearest = recent.map((v) => ({ v, sim: textSimilarity(`${title} ${idea.angle || ""}`, v.title) })).sort((a, b) => b.sim - a.sim)[0] || null;

  // ------------------------------------------------------------------ slop-bait signals
  const S: SlopSignal[] = [];
  const add = (id: string, weight: number, severe: boolean, why: string, evidence: string | null = null) => S.push({ id, weight, severe, why, evidence });
  const what = [aiVoice && W("ИИ-голос", "AI voice"), generated && W("сгенерированные кадры", "generated visuals"), slideshow && W("слайд-шоу", "slideshow"), stock && W("сток", "stock footage"), faceless && W("без лица", "faceless"), reused && W("чужие фрагменты", "others' clips"), aiPersona && W("ИИ-персона", "AI persona")].filter(Boolean).join(", ");
  if (authorLayer === "absent") add("no_author_layer", 4, true, W("Формат делается без лица, голоса и своей съёмки автора — пример из правил YouTube о шаблонном массовом контенте", "Made without the author's face, voice or footage: the YouTube rule on templated mass-produced content"), what || null);
  else if (authorLayer === "unknown") add("author_layer_unknown", 1, false, W("Не видно, что добавит автор: лицо, голос, своя съёмка или мнение", "It does not show what the author adds: face, voice, own footage or opinion"));
  if (aiVoice && (generated || slideshow || stock)) add("ai_voice_over_generated", 4, true, W("ИИ-голос поверх сгенерированных кадров, слайд-шоу или стока — прямой пример из правил YPP", "AI voice over generated visuals, a slideshow or stock: a direct example from the YPP rules"), what);
  else if (slideshow) add("slideshow", 2, false, W("Слайд-шоу или бегущий текст — пример из правил YPP", "A slideshow or scrolling text: an example from the YPP rules"), firstMatch(RX.slideshow, text));
  if (has("rescue")) add("rescue_bait", 6, true, W("Животное в беде, которое потом «спасают»: шок и манипуляция — без монетизации с 16.07.2026, даже без ИИ; такие форматы Gargona не рекомендует", "An animal in danger that is then «rescued»: shock and manipulation, not monetised since 16.07.2026 even without AI; Gargona never recommends it"), firstMatch(RX.rescue, text));
  else if (has("shock")) add("shock", 2, false, W("Шоковая подача: проверьте, что это не манипуляция (категория без монетизации с 16.07.2026)", "Shock wording: make sure it is not manipulation (a category without monetisation since 16.07.2026)"), firstMatch(RX.shock, text));
  if (aiPersona && sensitive) add("ai_persona_sensitive", 4, true, W("ИИ-персона на теме здоровья, денег, права или детей — категория без монетизации; в чувствительных нишах Gargona ИИ-персон не предлагает", "An AI persona on health, money, law or children: a category without monetisation; Gargona offers no AI personas in sensitive niches"), firstMatch(RX.aiPersona, text));
  else if (aiPersona) add("ai_persona", 1, false, W("ИИ-персона: нужна метка синтетического контента", "AI persona: needs the synthetic-content label"), firstMatch(RX.aiPersona, text));
  if (reused && ownVoice !== true) add("reused", 3, false, W("Чужие фрагменты без голоса автора или нового смысла — правило о повторно используемом контенте", "Others' clips without the author's voice or new meaning: the reused-content rule"), firstMatch(RX.reused, text));
  if (has("list")) add("list_format", 2, false, W("Формат «список фактов / топ» в нишах постоянный, доля шаблонных копий высокая (по рубрике критика: данных ниши нет)", "A «list of facts / top N» format is evergreen with a high share of template copies (by the critic's rubric: no niche data)"), firstMatch(RX.list, text));
  if (has("cliche")) add("cliche", 1, false, W("Штамп в тексте (Сц1)", "A stock phrase in the text (Сц1)"), firstMatch(RX.cliche, text));
  const letters = (title.match(/\p{L}/gu) || []).length;
  const caps = (title.match(/\p{Lu}/gu) || []).length;
  if ((letters >= 8 && caps / letters >= 0.6) || /[!?]{2,}/.test(title)) add("title_formula", 1, false, W("Заголовок по формуле кликбейта: капс или «!!!» (Сц5)", "A clickbait title formula: caps or «!!!» (Сц5)"), title);
  if (nearest && nearest.sim >= 0.6) add("near_repeat", 2, false, W(`Почти повтор вашего ролика «${str(nearest.v.title, 80)}»: минимальные различия в содержании (Кн1)`, `Almost a repeat of your video «${str(nearest.v.title, 80)}»: minimal differences in content (Кн1)`), `${rnd(nearest.sim, 2)}`);
  const relief = Object.values(layer).filter((v) => v === true).length;
  const raw = S.reduce((s, x) => s + x.weight, 0);
  const points = Math.max(0, raw - relief);
  const severe = S.some((x) => x.severe);
  const lvl = level(points, severe, sensitive);
  const verdict: IdeaCheckResult["verdict"] = S.some((x) => x.id === "rescue_bait") ? "stop" : lvl === "high" ? "rework" : "go";

  // What to add from the author (note 16 §4.5: film yourself, check one fact on the spot, add your opinion).
  const addList: string[] = [];
  if (S.some((x) => x.id === "rescue_bait")) addList.push(W("Не делать постановочное «спасение»: выбрать другой формат", "No staged «rescue»: choose another format"));
  if (lvl !== "low" || authorLayer !== "present") {
    if (face !== true) addList.push(W("Снять себя в кадре", "Film yourself on camera"));
    if (ownVoice !== true) addList.push(aiVoice ? W("Записать свой голос вместо ИИ-озвучки", "Record your own voice instead of the AI voice") : W("Озвучить своим голосом", "Narrate in your own voice"));
    if (ownFootage !== true) addList.push(has("list") ? W("Своя съёмка: взять один факт и проверить его на месте", "Your own footage: take one fact and check it on the spot") : W("Своя съёмка вместо сгенерированных или стоковых кадров", "Your own footage instead of generated or stock shots"));
    if (opinion !== true) addList.push(W("Добавить своё мнение или опыт — то, что может дать только автор", "Add your opinion or experience: what only you can give"));
  }
  if (has("list") && !addList.some((a) => /один факт|one fact/.test(a))) addList.push(W("Раскрыть один факт глубоко вместо списка", "Go deep on one fact instead of a list"));
  if (reused) addList.push(W("Голос автора поверх или рядом с чужим фрагментом, фрагмент короче", "Your voice over or next to the borrowed clip, and a shorter clip"));
  const synthetic = aiVoice || generated || aiPersona;
  if (synthetic) addList.push(W("Отметить изменённый или синтетический контент при загрузке", "Mark the altered or synthetic content at upload"));

  // ------------------------------------------------------------------ platform rules
  const facts: Facts = { ids: new Set(S.map((x) => x.id)), synthetic };
  const platformRules: RuleCheck[] = RULES.filter((r) => r.platforms.includes("all") || r.platforms.includes(platform)).map((r) => ({ id: r.id, platform: r.platforms.includes("all") ? "all" : platform, status: r.status(facts), rule: ru ? r.rule[0] : r.rule[1], source: r.source, verify: r.verify }));

  // ------------------------------------------------------------------ the critic's rubric, before filming (note 17 §6.8)
  const hooks = Array.isArray(idea.hooks) ? idea.hooks : [];
  const beats = (Array.isArray(idea.beats) ? idea.beats : []).filter((b: any) => b && typeof b.beat === "string");
  const hook0 = hooks.map((h: any) => h?.line || h?.visual || h?.onScreen).find((x: any) => typeof x === "string" && x.trim()) || null;
  const payoffBeat = beats.find((b: any) => RX.payoff.test(b.beat)) || (beats.length >= 2 ? beats[beats.length - 1] : null);
  const turnBeat = beats.find((b: any) => RX.turn.test(b.beat)) || null;
  const lastBeat = beats.length ? beats[beats.length - 1] : null;
  const pieces = [title, idea.promise, ...hooks.map((h: any) => h?.line)].filter((x): x is string => typeof x === "string");
  const concrete = pieces.join(" ");
  // Numbers, and capitalised words inside a sentence (names, places): never the first word of a sentence.
  const specifics = [...new Set(pieces.flatMap((p) => [...(p.match(/\d[\d.,%]*/g) || []), ...(p.match(/(?<=[\p{L}\p{N},;:]\s|[«"(])\p{Lu}[\p{Ll}'ʻ’-]{2,}/gu) || [])]))].slice(0, 5);
  const ans = (code: string, question: string, answer: RubricAnswer["answer"], evidence: string | null): RubricAnswer => ({ code, question, answer: evidence ? answer : "unsure", evidence });
  const layerWords = [face && W("лицо", "face"), ownVoice && W("свой голос", "own voice"), ownFootage && W("своя съёмка", "own footage"), opinion && W("мнение", "opinion")].filter(Boolean).join(", ");
  const rubric: RubricAnswer[] = [
    ans("Ид1", W("Главная мысль одной фразой — есть?", "Is the main point one sentence?"), "yes", idea.promise || idea.angle ? str(idea.promise || idea.angle, 200) : null),
    ans("Ид5", W("Где выполняется обещание первых 3 с?", "Where is the promise of the first 3 s kept?"), "yes", hook0 && payoffBeat ? `«${str(hook0, 100)}» → ${payoffBeat.t} s: «${str(payoffBeat.beat, 100)}»` : null),
    ans("Ид6", W("Есть ли материал, опыт или мнение, которые мог дать только этот автор?", "Is there material, experience or opinion only this author could give?"), authorLayer === "present" ? "yes" : "no", authorLayer === "present" ? layerWords : authorLayer === "absent" ? W(`по плану: ${what}`, `planned: ${what}`) : null),
    ans("Ид2", W("Есть ли нарастание или поворот?", "Is there a build or a turn?"), "yes", turnBeat ? `${turnBeat.t} s: «${str(turnBeat.beat, 100)}»` : null),
    ans("Ид4", W("Срабатывает ли концовка: точка, расплата за обещание или петля?", "Does the ending land: a point, the payoff or a loop?"), "yes", lastBeat && RX.payoff.test(lastBeat.beat) ? `${lastBeat.t} s: «${str(lastBeat.beat, 100)}»` : null),
    ans("Сц3", W("Есть ли конкретика: числа, имена, места?", "Are there specifics: numbers, names, places?"), specifics.length ? "yes" : "no", specifics.length ? specifics.join(", ") : concrete.trim() ? W("в названии, обещании и хуках нет чисел, имён и мест", "no numbers, names or places in the title, promise and hooks") : null),
    ans("Сц1", W("Есть ли штампы в хуках и тексте? (в минус)", "Are there stock phrases in the hooks and text? (negative)"), has("cliche") ? "yes" : "no", has("cliche") ? firstMatch(RX.cliche, text) : text.trim() ? W("словарь штампов RU/EN/UZ: совпадений нет", "stock-phrase lists RU/EN/UZ: no match") : null),
  ];

  // ------------------------------------------------------------------ scores from the author's own data (note 16 §6.9)
  const none = (reason: string): ScoreOut => ({ value: null, source: "none", reason });
  const scores = {} as Record<ScoreKey, ScoreOut>;
  const viewsOf = (v: any) => num(v?.views, NaN);
  const withViews = vids.filter((v) => isFinite(viewsOf(v)) && viewsOf(v) >= 0);
  const chMedian = median(withViews.map(viewsOf));
  const ideaWords = `${title} ${idea.angle || ""} ${idea.promise || ""}`;
  const similar = withViews.filter((v) => textSimilarity(ideaWords, v.title) >= 0.15);
  const requests = (q.author?.comments || []).filter((c) => typeof c === "string" && RX.request.test(c) && textSimilarity(ideaWords, c) > 0);
  const searched = (q.author?.searches || []).filter((s) => typeof s === "string" && textSimilarity(ideaWords, s) > 0);
  if (similar.length && chMedian) {
    const ratio = (median(similar.map(viewsOf)) || 0) / chMedian;
    let v = ratio >= 2 ? 5 : ratio >= 1.3 ? 4 : ratio >= 0.8 ? 3 : ratio >= 0.5 ? 2 : 1;
    const extra = requests.length || searched.length ? 1 : 0;
    v = clamp(v + extra, 1, 5);
    scores.demand = { value: v, source: "author_data", reason: W(`${similar.length} ${plural(similar.length, ["ваш ролик", "ваших ролика", "ваших роликов"])} на похожую тему: медиана ${compactNum(median(similar.map(viewsOf)))} просмотров, ×${rnd(ratio, 2)} к медиане канала${extra ? `; просьбы зрителей или поиск по каналу: ${requests.length + searched.length}` : ""}`, `${similar.length} of your videos on a similar topic: median ${compactNum(median(similar.map(viewsOf)))} views, ×${rnd(ratio, 2)} the channel median${extra ? `; viewer requests or channel searches: ${requests.length + searched.length}` : ""}`) };
  } else if (requests.length || searched.length) {
    scores.demand = { value: clamp(3 + Math.floor((requests.length + searched.length) / 3), 3, 5), source: "author_data", reason: W(`просьбы зрителей в ваших комментариях: ${requests.length}; поиск по вашему каналу: ${searched.length}`, `viewer requests in your comments: ${requests.length}; searches on your channel: ${searched.length}`) };
  } else scores.demand = none(vids.length ? W("похожих тем в ваших роликах нет: спрос по вашим данным не оценить", "no similar topics among your videos: demand cannot be told from your data") : W("нет ваших данных (CSV из YouTube Studio или Style DNA своих роликов)", "no data of yours (a YouTube Studio CSV or a Style DNA of your videos)"));
  scores.gap = none(W("ниша не покрыта: без данных рынка (после ворот — спрос минус предложение свежих хороших роликов)", "niche not covered: no market data (after the gates: demand minus the supply of fresh good videos)"));
  // «Подходит вам» (§6.8): can the author make it, is the audience close (their best videos), the format.
  const caps0 = q.author?.capabilities || {};
  const needs = [[face === true || P.shoot === true, caps0.face === false || caps0.films === false, W("нужна съёмка себя", "needs filming yourself")], [ownVoice === true, caps0.voice === false, W("нужен свой голос", "needs your own voice")]] as [boolean, boolean, string][];
  const cannot = needs.filter(([need, no]) => need && no).map(([, , w]) => w);
  const top = withViews.slice().sort((a, b) => viewsOf(b) - viewsOf(a)).slice(0, Math.max(1, Math.ceil(withViews.length / 4)));
  const topSim = top.length ? Math.max(...top.map((v) => textSimilarity(ideaWords, v.title))) : 0;
  const shortIdea = platform === "shorts" || platform === "tiktok" || platform === "instagram";
  const durs = vids.map((v) => num(v.duration, NaN)).filter(isFinite);
  const authorShorts = durs.length ? (median(durs) || 0) <= 90 : null;
  if (vids.length || q.author?.capabilities) {
    let v = 3;
    const why: string[] = [];
    if (topSim >= 0.3) ((v += 2), why.push(W("тема близка к вашим лучшим роликам", "the topic is close to your best videos")));
    else if (topSim >= 0.15) ((v += 1), why.push(W("тема рядом с вашими лучшими роликами", "the topic is near your best videos")));
    else if (top.length) why.push(W("с вашими лучшими роликами по теме не пересекается", "no overlap with your best videos"));
    if (cannot.length) ((v -= 2), why.push(W(`по возможностям: ${cannot.join(", ")}`, `capabilities: ${cannot.join(", ")}`)));
    if (authorShorts !== null && authorShorts !== shortIdea) ((v -= 1), why.push(W(authorShorts ? "вы снимаете короткие, идея — длинная" : "вы снимаете длинные, идея — короткая", authorShorts ? "you make short videos, the idea is long-form" : "you make long videos, the idea is short-form")));
    scores.fit = { value: clamp(v, 1, 5), source: "author_data", reason: why.join("; ") || W("по вашим данным без особенностей", "nothing special in your data") };
  } else scores.fit = none(W("нет ваших данных: «подходит вам» не посчитать", "no data of yours: «fits you» cannot be computed"));
  if (nearest) {
    const s = nearest.sim;
    const v = s >= 0.6 ? 1 : s >= 0.4 ? 2 : s >= 0.25 ? 3 : s >= 0.1 ? 4 : 5;
    scores.novelty = { value: v, source: "author_data", reason: s === 0 ? W(`с вашими последними ${recent.length} роликами не пересекается`, `no overlap with your last ${recent.length} videos`) : W(`ближе всего к вашему «${str(nearest.v.title, 80)}» (сходство ${rnd(s, 2)} по последним ${recent.length})`, `closest to your «${str(nearest.v.title, 80)}» (similarity ${rnd(s, 2)} over the last ${recent.length})`) };
  } else scores.novelty = none(W("нет списка ваших роликов: новизну не с чем сравнить", "no list of your videos to compare novelty with"));
  if (typeof P.shoot === "boolean" || typeof P.generations === "number" || typeof P.hours === "number") {
    const g = num(P.generations, 0);
    const h = num(P.hours, 0);
    const pts = (P.shoot ? 1 : 0) + (g >= 10 ? 2 : g >= 3 ? 1 : 0) + (h >= 8 ? 2 : h >= 3 ? 1 : 0);
    scores.cost = { value: clamp(1 + pts, 1, 5), source: "plan", reason: W(`съёмка: ${P.shoot ? "да" : "нет"}; генераций: ${g}; часов: ${h}`, `shoot: ${P.shoot ? "yes" : "no"}; generations: ${g}; hours: ${h}`) };
  } else scores.cost = none(W("нет плана работ (съёмка, генерации, часы)", "no work plan (shoot, generations, hours)"));
  const warnings: string[] = [];
  for (const k of SCORE_KEYS) {
    const cv = q.claude?.scores?.[k];
    if (cv === undefined || cv === null) continue;
    const why = str(q.claude?.reasons?.[k], 300).trim();
    if (!why) {
      warnings.push(W(`оценка «${k}» от Claude без причины не принята`, `Claude's «${k}» score has no reason and was not taken`));
      continue;
    }
    const was = scores[k];
    scores[k] = { value: clamp(Math.round(num(cv, 3)), 1, 5), source: "claude", reason: `Claude: ${why}${was.value !== null ? W(` (по данным было ${was.value}: ${was.reason})`, ` (the data said ${was.value}: ${was.reason})`) : ""}` };
  }
  const known = Object.fromEntries(SCORE_KEYS.filter((k) => scores[k].value !== null).map((k) => [k, scores[k].value]));
  const rank = ideaScore({ scores: known });

  const coverage = W("ниша не покрыта: вердикт по правилам и вашим данным, без данных рынка", "niche not covered: the verdict comes from the rules and your data, without market data");
  const reasons = [...S.slice().sort((a, b) => b.weight - a.weight).map((x) => x.why), ...platformRules.filter((r) => r.status === "violation").map((r) => `${W("нарушает", "breaks")} ${r.id}: ${r.rule}`)].slice(0, 8);
  if (!reasons.length) reasons.push(W("сигналов слоп-приманки нет: авторский слой виден", "no slop-bait signals: the author's layer shows"));
  if (sensitive) warnings.push(W("чувствительная ниша (здоровье, деньги, право, дети): проверка строже; сама тема риск не повышает", "sensitive niche (health, money, law, children): a stricter check; the topic alone does not raise the risk"));
  const stamp: IdeaCheckStamp = {
    version: "v0",
    at: str(q.at, 40),
    verdict,
    slopRisk: lvl,
    reasons: reasons.slice(0, 8).map((r) => str(r, 300)),
    scores: Object.fromEntries(SCORE_KEYS.map((k) => [k, { source: scores[k].source, reason: str(scores[k].reason, 300) }])),
  };
  const id = typeof idea.id === "string" && idea.id ? idea.id : null;
  const base = id ? { id } : Object.fromEntries(["title", "angle", "format", "audience", "promise", "package", "hooks", "beats", "styleDna", "script", "notes"].filter((k) => idea[k] !== undefined).map((k) => [k, idea[k]]));
  const patch = { ...base, ...(Object.keys(known).length ? { scores: known } : {}), slopRisk: lvl, check: stamp };
  const out: IdeaCheckResult = {
    schema: "gargona.idea-check/1",
    version: "v0",
    idea: { id, title, platform },
    verdict,
    slopRisk: { level: lvl, points, sensitive, authorLayer, signals: S, add: [...new Set(addList)] },
    platformRules,
    rubric,
    scores,
    rank,
    coverage,
    reasons,
    warnings,
    stamp,
    patch,
    text: "",
  };
  out.text = ideaCheckText(out, ru ? "ru" : "en");
  return out;
}

const LEVEL_WORD: Record<"ru" | "en", Record<SlopLevel, string>> = { ru: { low: "низкий", medium: "средний", high: "высокий" }, en: { low: "low", medium: "medium", high: "high" } };
const VERDICT_WORD: Record<"ru" | "en", Record<IdeaCheckResult["verdict"], string>> = { ru: { go: "можно делать", rework: "переделать", stop: "не делать" }, en: { go: "go", rework: "rework", stop: "stop" } };
const STATUS_WORD: Record<"ru" | "en", Record<RuleCheck["status"], string>> = { ru: { ok: "ок", risk: "риск", violation: "нарушение" }, en: { ok: "ok", risk: "risk", violation: "violation" } };
const ANSWER_WORD: Record<"ru" | "en", Record<RubricAnswer["answer"], string>> = { ru: { yes: "да", no: "нет", unsure: "не уверен" }, en: { yes: "yes", no: "no", unsure: "unsure" } };
const SCORE_WORD: Record<"ru" | "en", Record<ScoreKey, string>> = { ru: { demand: "спрос", gap: "разрыв", fit: "подходит вам", novelty: "новизна", cost: "стоимость" }, en: { demand: "demand", gap: "gap", fit: "fit", novelty: "novelty", cost: "cost" } };

export function ideaCheckText(r: IdeaCheckResult, lang: "ru" | "en" = "ru"): string {
  const ru = lang === "ru";
  const W = (a: string, b: string) => (ru ? a : b);
  const L = [`${W("Проверка идеи v0", "Idea check v0")} · «${r.idea.title}» · ${r.idea.platform}`, `${W("Вердикт", "Verdict")}: ${VERDICT_WORD[lang][r.verdict]} — ${W("риск слоп-приманки", "slop-bait risk")} ${LEVEL_WORD[lang][r.slopRisk.level]} (${r.slopRisk.points})`];
  L.push(`${W("Почему", "Why")}:`, ...r.reasons.map((x) => `  - ${x}`));
  if (r.slopRisk.add.length) L.push(`${W("Что добавить от автора", "What to add from the author")}:`, ...r.slopRisk.add.map((x) => `  - ${x}`));
  L.push(`${W("Правила площадки", "Platform rules")}:`, ...r.platformRules.map((p) => `  [${STATUS_WORD[lang][p.status]}] ${p.rule}${p.verify ? ` ${W("(проверить)", "(to verify)")}` : ""} — ${p.source}`));
  L.push(`${W("Рубрика критика (до съёмки)", "Critic's rubric (before filming)")}:`, ...r.rubric.map((a) => `  ${a.code} ${ANSWER_WORD[lang][a.answer]} — ${a.question}${a.evidence ? ` · ${a.evidence}` : ""}`));
  L.push(`${W("Оценки (1–5, из ваших данных)", "Scores (1–5, from your data)")}:`, ...SCORE_KEYS.map((k) => `  ${SCORE_WORD[lang][k]} ${r.scores[k].value ?? "—"} [${r.scores[k].source}] ${r.scores[k].reason}`));
  L.push(`${W("Ранг", "Rank")}: ${r.rank} (${W("спрос + разрыв + подходит + новизна − стоимость, по известным", "demand + gap + fit + novelty − cost, of the known ones")})`);
  L.push(r.coverage.charAt(0).toUpperCase() + r.coverage.slice(1) + ".");
  if (r.warnings.length) L.push(`${W("Заметки", "Notes")}: ${r.warnings.join("; ")}`);
  return L.join("\n");
}
