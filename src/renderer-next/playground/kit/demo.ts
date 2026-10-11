// Sample content for the UI kit (not product strings, so it stays out of the dictionaries).
import type { Lang } from "../../prefs";

export interface Demo {
  homeChips: string[];
  question: string;
  finalCta: string;
  finalQ: string;
  own: string;
  scopeSel: string;
  scopeFrame: string;
  clip: string;
  approveBody: string;
  project: string;
  folder: string;
  user: string;
  errReason: string;
  errFix: string;
  headBlurbEdit: string;
  headBlurbVideo: string;
  headJob: string;
  sample: string;
  composer: string;
}

export const DEMO: Record<Lang, Demo> = {
  ru: {
    homeChips: ["Шортс из интервью", "Интро канала", "Разбор чужого ролика", "Подкаст-клип"],
    question: "Какой финал?",
    finalCta: "Призыв подписаться",
    finalQ: "Вопрос",
    own: "Свой…",
    scopeSel: "Выделено: 2 клипа",
    scopeFrame: "Кадр 0:12",
    clip: "talk.mp4",
    approveBody: "4 кадра-обложки 9:16",
    project: "Интро канала",
    folder: "~/Gargona Projects/Без названия 3",
    user: "Ислам Султанов",
    errReason: "на диске нет места",
    errFix: "Освободите 2 ГБ или выберите другую папку",
    headBlurbEdit: "таймлайн, разрезы, субтитры",
    headBlurbVideo: "видео · ~15–90 кр.",
    headJob: "1 задача · 40 %",
    sample: "Съёмка в Ташкенте: «Ёлка», щи, объём 12 400 — всё по-русски.",
    composer: "Убери паузы и сделай субтитры как у @канала",
  },
  uz: {
    homeChips: ["Intervyudan shorts", "Kanal introsi", "Begona videoni tahlil", "Podkast-klip"],
    question: "Yakun qanday boʻlsin?",
    finalCta: "Obunaga chaqiriq",
    finalQ: "Savol",
    own: "Oʻzingizniki…",
    scopeSel: "Tanlangan: 2 ta klip",
    scopeFrame: "Kadr 0:12",
    clip: "talk.mp4",
    approveBody: "4 ta muqova kadri 9:16",
    project: "Kanal introsi",
    folder: "~/Gargona Projects/Nomsiz 3",
    user: "Islom Sultonov",
    errReason: "diskda joy yoʻq",
    errFix: "2 GB joy boʻshating yoki boshqa papkani tanlang",
    headBlurbEdit: "taymlayn, kesishlar, subtitrlar",
    headBlurbVideo: "video · ~15–90 kr.",
    headJob: "1 ta vazifa · 40 %",
    sample: "Oʻzbekcha: oʻ, gʻ, maʼlumot, sanʼat — «Koʻp bosh. Bitta nigoh.»",
    composer: "Pauzalarni olib tashla va @kanaldagidek subtitr qil",
  },
  en: {
    homeChips: ["Short from an interview", "Channel intro", "Break down a video", "Podcast clip"],
    question: "Which ending?",
    finalCta: "Ask to subscribe",
    finalQ: "A question",
    own: "Your own…",
    scopeSel: "Selected: 2 clips",
    scopeFrame: "Frame 0:12",
    clip: "talk.mp4",
    approveBody: "4 cover frames 9:16",
    project: "Channel intro",
    folder: "~/Gargona Projects/Untitled 3",
    user: "Islam Sultanov",
    errReason: "the disk is full",
    errFix: "Free up 2 GB or choose another folder",
    headBlurbEdit: "timeline, cuts, captions",
    headBlurbVideo: "video · ~15–90 cr.",
    headJob: "1 job · 40%",
    sample: "Shot in Tashkent: 12,400 views, −3 dB, 0:12.3 — tabular figures 0123456789.",
    composer: "Cut the pauses and make captions like @channel",
  },
};
