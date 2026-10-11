// #presence playground: the fake workspace model, its strings (ru / uz / en) and helpers.
import { defineMessages } from "../../i18n";
import { poster } from "../mock-media";

export const wm = defineMessages(
  "presence-demo",
  {
    project: "Интро канала",
    "user.ask": "Собери черновик: интро в начало, переставь кадры, убери паузу, сделай титр и проверь кадры. Обложку и музыку сгенерируй.",
    "claude.ok": "Понял. Иду по плану, таймлайн меняю по ходу — всё можно вернуть.",
    "claude.done": "Готово. Черновик собран, кадры проверены, обложка и музыка в медиа.",
    "plan.eta": "~2 мин",
    "plan.title": { one: "План · {n} шаг", few: "План · {n} шага", many: "План · {n} шагов", other: "План · {n} шага" },
    "step.import": "Импортировать intro.mp4",
    "step.swap": "Переставить кадры",
    "step.cut": "Убрать паузу в talk.mp4",
    "step.read": "Прочитать расшифровку",
    "step.title": "Сделать титр по словам",
    "step.look": "Проверить кадры",
    "step.gen": "Обложка и музыка",
    "lab.swap": "Переставляю кадры",
    "lab.remove": "Убираю паузу",
    "lab.read": "Читаю расшифровку",
    "lab.title": "Делаю титр",
    "lab.cover": "Генерирую обложку",
    "lab.music": "Пишу музыку",
    "lab.export": "Запускаю экспорт",
    "transcript.title": "Расшифровка · talk.mp4",
    "line.1": "Привет! Это Gargona — студия, где монтирует Claude.",
    "line.2": "Сегодня покажу, как собрать ролик за минуту.",
    "line.3": "Подписывайтесь — дальше будет интереснее.",
    caption: "Привет! Это Gargona",
    "gen.progress": "Генерирую · {p}",
    "gen.cover": "Обложка",
    "gen.music": "Музыка",
    "track.motion": "Моушн",
    "track.video": "Видео",
    "track.text": "Титры",
    "track.music": "Музыка",
    "tab.media": "Медиа",
    "tab.create": "Создать",
    search: "Найти…",
    "filter.all": "Все",
    "viewer.meta": "16:9 · 1080p · 30 к/с",
    "viewer.fit": "Вписать",
    "tl.snap": "Привязка",
    "tl.fit": "Подогнать",
    "tl.zoom": "Масштаб",
    "brain.ready": "Готов",
    "brain.editing": "Монтирует",
    "brain.looking": "Смотрит",
    "brain.reading": "Читает",
    "brain.thinking": "Ищу лучший порядок кадров…",
    "heads.working": { one: "Работает {n} голова", few: "Работают {n} головы", many: "Работают {n} голов", other: "Работают {n} головы" },
    "presence.label": "Присутствие Claude",
    replay: "Сначала",
    "unit.s": "с",
    more: "Ещё",
    play: "Воспроизвести",
    "motion.name": "Кинетический титр",
  },
  {
    project: "Kanal introsi",
    "user.ask": "Qoralama yigʻing: introni boshiga qoʻying, kadrlarni almashtiring, pauzani olib tashlang, titr qiling va kadrlarni tekshiring. Muqova va musiqani yarating.",
    "claude.ok": "Tushundim. Reja boʻyicha boraman, taymlaynni ish davomida oʻzgartiraman — hammasini qaytarish mumkin.",
    "claude.done": "Tayyor. Qoralama yigʻildi, kadrlar tekshirildi, muqova va musiqa mediada.",
    "plan.eta": "~2 daq",
    "plan.title": { one: "Reja · {n} qadam", other: "Reja · {n} qadam" },
    "step.import": "Import qilish: intro.mp4",
    "step.swap": "Kadrlarni almashtirish",
    "step.cut": "Pauzani olib tashlash · talk.mp4",
    "step.read": "Transkriptni oʻqish",
    "step.title": "Soʻzlar boʻyicha titr",
    "step.look": "Kadrlarni tekshirish",
    "step.gen": "Muqova va musiqa",
    "lab.swap": "Kadrlarni almashtiryapman",
    "lab.remove": "Pauzani olib tashlayapman",
    "lab.read": "Transkriptni oʻqiyapman",
    "lab.title": "Titr yasayapman",
    "lab.cover": "Muqova yaratyapman",
    "lab.music": "Musiqa yozyapman",
    "lab.export": "Eksportni boshlayapman",
    "transcript.title": "Transkript · talk.mp4",
    "line.1": "Salom! Bu Gargona — Claude montaj qiladigan studiya.",
    "line.2": "Bugun bir daqiqada rolik yigʻishni koʻrsataman.",
    "line.3": "Obuna boʻling — keyingisi yanada qiziqroq.",
    caption: "Salom! Bu Gargona",
    "gen.progress": "Yaratilmoqda · {p}",
    "gen.cover": "Muqova",
    "gen.music": "Musiqa",
    "track.motion": "Motion",
    "track.video": "Video",
    "track.text": "Titrlar",
    "track.music": "Musiqa",
    "tab.media": "Media",
    "tab.create": "Yaratish",
    search: "Qidirish…",
    "filter.all": "Hammasi",
    "viewer.meta": "16:9 · 1080p · 30 k/s",
    "viewer.fit": "Moslash",
    "tl.snap": "Yopishish",
    "tl.fit": "Sigdirish",
    "tl.zoom": "Masshtab",
    "brain.ready": "Tayyor",
    "brain.editing": "Montaj qilmoqda",
    "brain.looking": "Koʻrmoqda",
    "brain.reading": "Oʻqimoqda",
    "brain.thinking": "Kadrlarning eng yaxshi tartibini qidiryapman…",
    "heads.working": { one: "{n} ta bosh ishlamoqda", other: "{n} ta bosh ishlamoqda" },
    "presence.label": "Claude koʻrinishi",
    replay: "Boshidan",
    "unit.s": "s",
    more: "Yana",
    play: "Ijro etish",
    "motion.name": "Kinetik titr",
  },
  {
    project: "Channel intro",
    "user.ask": "Put a draft together: intro first, swap the shots, cut the pause, add a title and check the frames. Generate a cover and music.",
    "claude.ok": "Got it. Following the plan and editing the timeline as I go; everything can be undone.",
    "claude.done": "Done. The draft is assembled, frames checked, cover and music are in Media.",
    "plan.eta": "~2 min",
    "plan.title": { one: "Plan · {n} step", other: "Plan · {n} steps" },
    "step.import": "Import intro.mp4",
    "step.swap": "Swap the shots",
    "step.cut": "Cut the pause in talk.mp4",
    "step.read": "Read the transcript",
    "step.title": "Add a title from the words",
    "step.look": "Check the frames",
    "step.gen": "Cover and music",
    "lab.swap": "Swapping shots",
    "lab.remove": "Removing the pause",
    "lab.read": "Reading the transcript",
    "lab.title": "Making a title",
    "lab.cover": "Generating a cover",
    "lab.music": "Writing music",
    "lab.export": "Starting the export",
    "transcript.title": "Transcript · talk.mp4",
    "line.1": "Hi! This is Gargona, the studio where Claude edits.",
    "line.2": "Today I'll show you how to cut a video in a minute.",
    "line.3": "Subscribe, there's more coming.",
    caption: "Hi! This is Gargona",
    "gen.progress": "Generating · {p}",
    "gen.cover": "Cover",
    "gen.music": "Music",
    "track.motion": "Motion",
    "track.video": "Video",
    "track.text": "Titles",
    "track.music": "Music",
    "tab.media": "Media",
    "tab.create": "Create",
    search: "Search…",
    "filter.all": "All",
    "viewer.meta": "16:9 · 1080p · 30 fps",
    "viewer.fit": "Fit",
    "tl.snap": "Snap",
    "tl.fit": "Fit",
    "tl.zoom": "Zoom",
    "brain.ready": "Ready",
    "brain.editing": "Editing",
    "brain.looking": "Looking",
    "brain.reading": "Reading",
    "brain.thinking": "Looking for the best shot order…",
    "heads.working": { one: "{n} head working", other: "{n} heads working" },
    "presence.label": "Claude presence",
    replay: "Replay",
    "unit.s": "s",
    more: "More",
    play: "Play",
    "motion.name": "Kinetic title",
  },
);

export type WsKey = Parameters<typeof wm.t>[0];

export type ClipKind = "video" | "image" | "audio" | "text" | "motion";

export interface WsClip {
  id: string;
  track: string;
  start: number;
  dur: number;
  kind: ClipKind;
  name: string;
  seed: number;
  /** text clips: a message key */
  textKey?: "caption";
  /** generating placeholder */
  job?: { id: string; head: string; progress: number };
  /** Claude made or changed it: signature underline (§4.10) */
  claude?: boolean;
}

export interface WsMedia {
  id: string;
  name: string;
  kind: "video" | "image" | "audio";
  seed: number;
  dur?: number;
  job?: { id: string; head: string; progress: number };
  claude?: boolean;
}

export interface WsGaze {
  id: string;
  time: number;
  seed: number;
}

export type StepState = "pending" | "running" | "done";

export interface WsState {
  clips: WsClip[];
  media: WsMedia[];
  gaze: WsGaze[];
  steps: StepState[];
  captionShown: boolean;
  claudeDone: boolean;
}

export const TRACKS: { id: string; kind: ClipKind; nameKey: "track.motion" | "track.video" | "track.text" | "track.music"; row: string; icon: "trackMotion" | "trackVideo" | "trackText" | "trackAudio" }[] = [
  { id: "v2", kind: "motion", nameKey: "track.motion", row: "var(--row-motion)", icon: "trackMotion" },
  { id: "v1", kind: "video", nameKey: "track.video", row: "var(--row-video)", icon: "trackVideo" },
  { id: "t1", kind: "text", nameKey: "track.text", row: "var(--row-text)", icon: "trackText" },
  { id: "a1", kind: "audio", nameKey: "track.music", row: "var(--row-audio)", icon: "trackAudio" },
];

export const STEP_KEYS = ["step.import", "step.swap", "step.cut", "step.read", "step.title", "step.look", "step.gen"] as const satisfies readonly WsKey[];

export const TIMELINE_SECONDS = 20;
export const PLAYHEAD = 1.2;

export function initialState(): WsState {
  return {
    clips: [
      { id: "c1", track: "v1", start: 0, dur: 6.4, kind: "video", name: "talk.mp4", seed: 0 },
      { id: "c2", track: "v1", start: 6.4, dur: 4, kind: "video", name: "city.mp4", seed: 6 },
      { id: "c3", track: "v1", start: 10.4, dur: 3, kind: "image", name: "hero.png", seed: 2 },
      { id: "c4", track: "v1", start: 13.4, dur: 5.6, kind: "video", name: "talk.mp4", seed: 0 },
      { id: "m1", track: "v2", start: 14, dur: 3.2, kind: "motion", name: "motion", seed: 3 },
    ],
    media: [
      { id: "m-talk", name: "talk.mp4", kind: "video", seed: 0, dur: 64 },
      { id: "m-city", name: "city.mp4", kind: "video", seed: 6, dur: 12 },
      { id: "m-hero", name: "hero.png", kind: "image", seed: 2 },
      { id: "m-night", name: "night.mp4", kind: "video", seed: 1, dur: 9 },
    ],
    gaze: [],
    steps: STEP_KEYS.map(() => "pending"),
    captionShown: false,
    claudeDone: false,
  };
}

const posters = new Map<string, string>();
/** Cached procedural poster (data: URI SVG). */
export function art(seed: number, w = 320, h = 180, subject?: "portrait" | "landscape" | "product" | "none"): string {
  const k = `${seed}:${w}:${h}:${subject ?? ""}`;
  let v = posters.get(k);
  if (!v) {
    v = poster(seed, { w, h, subject: subject ?? (seed === 0 ? "portrait" : undefined) });
    posters.set(k, v);
  }
  return v;
}

const waves = new Map<string, string>();
/** RMS bars as an SVG mask (data URI): 2 px bars, 1 px gaps, mirrored (§4.10); colour comes from the CSS background. */
export function wave(seed: number, mirrored = true, h = 40): string {
  const k = `${seed}:${mirrored}:${h}`;
  let v = waves.get(k);
  if (v) return v;
  let s = (seed * 7919 + 13) % 233280;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const n = 160;
  let bars = "";
  let env = 0.5;
  for (let i = 0; i < n; i++) {
    env = Math.max(0.08, Math.min(1, env + (rnd() - 0.5) * 0.35));
    const a = Math.max(0.06, env * (0.55 + rnd() * 0.45));
    const bh = a * (mirrored ? h * 0.8 : h * 0.9);
    const y = mirrored ? (h - bh) / 2 : h - bh;
    bars += `<rect x="${i * 3}" y="${y.toFixed(1)}" width="2" height="${bh.toFixed(1)}" rx=".6"/>`;
  }
  v = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n * 3}" height="${h}" viewBox="0 0 ${n * 3} ${h}"><g fill="#000">${bars}</g></svg>`)}")`;
  waves.set(k, v);
  return v;
}
