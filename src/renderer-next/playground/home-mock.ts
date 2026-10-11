// Mock engine for #home and #new-project: projects.list with generated posters and scrub sprites,
// recovered copies, projects.create / recover / forget / discardRecovered, media.import. Names are
// the creator's content, so they follow the playground language (RU / UZ / EN creators).
// Hash params: projects=N (0 = empty Home), recovered=0, licence=…, claude=missing, slow=1.
import { getLang, type Lang } from "../i18n";
import type { CreatedProject, LearnItem, ProjectCard, ProjectsList, RecoveredCard, TemplateItem } from "../home";
import { defaultLearn, defaultTemplates } from "../home";
import { gargona, registerMock } from "./mock";
import { fontsReady, footage, posterSize, scrubSprite, type Caption, type Scene } from "./home-media";

const DAY = 86400000;
const H = 3600000;

function q(name: string): string | null {
  const h = location.hash;
  const i = h.indexOf("?");
  return i >= 0 ? new URLSearchParams(h.slice(i + 1)).get(name) : null;
}

type L3 = Record<Lang, string>;
interface Seed {
  name: L3;
  brief?: L3;
  scene: Scene;
  w: number;
  h: number;
  fps: number;
  duration: number;
  clips: number;
  media: number;
  ago: number;
  caption?: Record<Lang, Caption>;
  pinned?: boolean;
  claudeUnread?: number;
  openNotes?: number;
  claude?: L3;
  progress?: number;
  current?: boolean;
}

const shorts = (words: string[], highlight?: number): Caption => ({ words, highlight, style: "shorts" });
const title = (words: string[], sub?: string): Caption => ({ words, sub, style: "title" });

const SEEDS: Seed[] = [
  {
    name: { ru: "Интро канала", uz: "Kanal introsi", en: "Channel intro" },
    brief: { ru: "Интро для «Нейрозумера»: 3 факта о новом Kling, дерзко, 45 секунд", uz: "Neyrozumer uchun intro: yangi Kling haqida 3 fakt, dadil, 45 soniya", en: "An intro for Neyrozumer: 3 facts about the new Kling, bold, 45 seconds" },
    scene: "neon", w: 1080, h: 1920, fps: 30, duration: 48, clips: 14, media: 9, ago: 2 * H,
    caption: { ru: shorts(["3", "ФАКТА", "О", "KLING"], 1), uz: shorts(["KLING", "HAQIDA", "3", "FAKT"], 3), en: shorts(["3", "FACTS", "ABOUT", "KLING"], 1) },
    pinned: true, claudeUnread: 2,
  },
  {
    name: { ru: "Шортс №12", uz: "Shorts №12", en: "Short #12" },
    brief: { ru: "Нарезка из интервью: про нейросети в монтаже, хук в первую секунду", uz: "Intervyudan kesma: montajdagi neyrotarmoqlar haqida, birinchi soniyada xuk", en: "Cut from the interview: AI in editing, a hook in the first second" },
    scene: "talk", w: 1080, h: 1920, fps: 30, duration: 31, clips: 9, media: 4, ago: 26 * H,
    caption: { ru: shorts(["ЭТО", "ИЗМЕНИТ", "ВСЁ"], 1), uz: shorts(["BU", "HAMMASINI", "OʻZGARTIRADI"], 2), en: shorts(["THIS", "CHANGES", "EVERYTHING"], 1) },
    pinned: true, openNotes: 1,
  },
  {
    name: { ru: "Reels: кофе", uz: "Reels: qahva", en: "Reels: coffee" },
    brief: { ru: "Кофейня на Чиланзаре: рецепт раф-кофе за 15 секунд", uz: "Chilonzordagi qahvaxona: 15 soniyada raf-qahva retsepti", en: "A Chilanzar coffee shop: a raf coffee recipe in 15 seconds" },
    scene: "coffee", w: 1080, h: 1350, fps: 25, duration: 15, clips: 6, media: 6, ago: 3 * DAY,
    caption: { ru: shorts(["РАФ", "ЗА", "15", "СЕКУНД"], 0), uz: shorts(["RAF", "15", "SONIYADA"], 0), en: shorts(["RAF", "IN", "15", "SECONDS"], 0) },
  },
  {
    name: { ru: "Подкаст 7", uz: "Podkast 7", en: "Podcast 7" },
    brief: { ru: "Седьмой выпуск: гость рассказывает про запуск продукта", uz: "Yettinchi son: mehmon mahsulot ishga tushirilishi haqida", en: "Episode seven: the guest on launching a product" },
    scene: "podcast", w: 1920, h: 1080, fps: 25, duration: 370, clips: 41, media: 3, ago: 9 * DAY,
    caption: { ru: { words: ["Подкаст", "«Сделано", "в", "Ташкенте»"], sub: "Выпуск 7", style: "lower" }, uz: { words: ["«Toshkentda", "yaratilgan»"], sub: "7-son", style: "lower" }, en: { words: ["Made", "in", "Tashkent"], sub: "Episode 7", style: "lower" } },
  },
  {
    name: { ru: "Разбор Kling 3.0", uz: "Kling 3.0 tahlili", en: "Kling 3.0 breakdown" },
    brief: { ru: "Разбор новой модели: что умеет, сравнение с Veo, примеры", uz: "Yangi model tahlili: nimalarni qila oladi, Veo bilan taqqoslash", en: "A look at the new model: what it does, a comparison with Veo" },
    scene: "tech", w: 1920, h: 1080, fps: 30, duration: 612, clips: 58, media: 22, ago: 12 * DAY,
    caption: { ru: title(["KLING", "3.0"], "ЧЕСТНЫЙ РАЗБОР"), uz: title(["KLING", "3.0"], "HALOL TAHLIL"), en: title(["KLING", "3.0"], "AN HONEST REVIEW") },
    claude: { ru: "Изучает канал", uz: "Kanalni oʻrganmoqda", en: "Studying the channel" }, progress: 0.62,
  },
  {
    name: { ru: "Обзор камеры", uz: "Kamera sharhi", en: "Camera review" },
    scene: "camera", w: 1080, h: 1080, fps: 30, duration: 59, clips: 12, media: 8, ago: 16 * DAY,
  },
  {
    name: { ru: "Анонс эфира", uz: "Efir eʼloni", en: "Live stream promo" },
    brief: { ru: "Анонс прямого эфира в пятницу в 20:00", uz: "Juma kuni soat 20:00 dagi jonli efir eʼloni", en: "Promo for Friday's live stream at 8 pm" },
    scene: "stage", w: 1920, h: 1080, fps: 30, duration: 24, clips: 5, media: 2, ago: 21 * DAY,
    caption: { ru: title(["ЭФИР", "20:00"], "ПЯТНИЦА"), uz: title(["EFIR", "20:00"], "JUMA"), en: title(["LIVE", "8 PM"], "FRIDAY") },
  },
  {
    name: { ru: "Ташкент ночью", uz: "Toshkent: tun", en: "Tashkent at night" },
    scene: "tashkent", w: 1080, h: 1920, fps: 60, duration: 19, clips: 7, media: 7, ago: 33 * DAY,
    caption: { ru: shorts(["НОЧНОЙ", "ТАШКЕНТ"], 1), uz: shorts(["TUNGI", "TOSHKENT"], 1), en: shorts(["TASHKENT", "AT", "NIGHT"], 0) },
  },
  {
    name: { ru: "Горы: таймлапс", uz: "Togʻlar: taymlaps", en: "Mountains: timelapse" },
    scene: "mountain", w: 1920, h: 1080, fps: 24, duration: 42, clips: 3, media: 3, ago: 45 * DAY,
  },
];

const RECOVERED: { name: L3; scene: Scene; ago: number; duration: number }[] = [
  { name: { ru: "Без названия 4", uz: "Nomsiz 4", en: "Untitled 4" }, scene: "city", ago: 50 * 60000, duration: 22 },
  { name: { ru: "Нарезка для Reels", uz: "Reels uchun kesma", en: "Reels cut" }, scene: "talk", ago: 2 * DAY, duration: 37 },
];

const ROOT = "C:/Users/islam/Documents/Gargona";
let state: { lang: Lang; projects: ProjectCard[]; recovered: RecoveredCard[] } | null = null;
let ready: Promise<void> | null = null;

function build(lang: Lang): Promise<void> {
  return (ready = (async () => {
    await fontsReady();
    const now = Date.now();
    const n = q("projects");
    const seeds = n === null ? SEEDS : SEEDS.slice(0, Number(n));
    const projects: ProjectCard[] = seeds.map((s, i) => {
      const ps = posterSize(s.w, s.h, 640);
      const ss = posterSize(s.w, s.h, 320);
      const cap = s.caption?.[lang];
      const name = s.name[lang];
      return {
        path: `${ROOT}/${name}/${name}.gargona`,
        name,
        modifiedAt: now - s.ago,
        openedAt: now - s.ago - 600000,
        width: s.w,
        height: s.h,
        fps: s.fps,
        duration: s.duration,
        clips: s.clips,
        media: s.media,
        thumb: footage({ scene: s.scene, w: ps.w, h: ps.h, seed: i * 7 + 3, t: 0.3, caption: cap }),
        scrub: scrubSprite({ scene: s.scene, w: ss.w, h: ss.h, seed: i * 7 + 3, caption: cap }),
        brief: s.brief?.[lang],
        pinned: s.pinned,
        claudeUnread: s.claudeUnread,
        openNotes: s.openNotes,
        claude: s.claude ? { label: s.claude[lang], progress: s.progress } : undefined,
      };
    });
    const recovered: RecoveredCard[] =
      q("recovered") === "0"
        ? []
        : RECOVERED.map((r, i) => ({
            id: `rec-${i}`,
            name: r.name[lang],
            modifiedAt: now - r.ago,
            file: `C:/Users/islam/.gargona/autosave/rec-${i}.gargona`,
            thumb: footage({ scene: r.scene, w: 320, h: 180, seed: 90 + i, t: 0.4 }),
            duration: r.duration,
          }));
    state = { lang, projects, recovered };
  })());
}

async function current(): Promise<NonNullable<typeof state>> {
  const lang = getLang();
  if (!state || state.lang !== lang) await build(lang);
  else if (ready) await ready;
  return state!;
}

export function installHomeMock(): void {
  // the real preload has no folder picker yet; the sheet shows «Изменить» only when it exists
  const dialog = gargona().dialog as unknown as { openFolder?: () => Promise<string | null> };
  dialog.openFolder = async () => "D:/Видео/Gargona";
  registerMock("projects.list", async (): Promise<ProjectsList> => {
    const s = await current();
    if (q("slow")) await new Promise((r) => setTimeout(r, 1500));
    return { root: ROOT, projects: s.projects, recovered: s.recovered, formats: {} };
  });
  registerMock("projects.root", () => ({ root: ROOT }));
  registerMock("projects.create", async (p: { name: string; width: number; height: number; fps: number; brief?: string; folder?: string }): Promise<CreatedProject> => {
    const s = await current();
    await new Promise((r) => setTimeout(r, 350));
    const parent = p.folder || ROOT;
    let name = p.name;
    for (let i = 2; s.projects.some((x) => x.name === name); i++) name = `${p.name} ${i}`;
    const path = `${parent}/${name}/${name}.gargona`;
    s.projects.unshift({ path, name, modifiedAt: Date.now(), openedAt: Date.now(), width: p.width, height: p.height, fps: p.fps, duration: 0, clips: 0, media: 0, brief: p.brief, current: true });
    return { id: `p-${Date.now()}`, name, path, width: p.width, height: p.height, fps: p.fps };
  });
  registerMock("project.open", async (p: { path: string }) => {
    const s = await current();
    for (const x of s.projects) x.current = x.path === p.path;
    return { ok: true };
  });
  registerMock("projects.forget", async (p: { path: string }) => {
    const s = await current();
    s.projects = s.projects.filter((x) => x.path !== p.path);
    return { ok: true };
  });
  registerMock("projects.recover", async (p: { id: string }): Promise<CreatedProject> => {
    const s = await current();
    const r = s.recovered.find((x) => x.id === p.id);
    s.recovered = s.recovered.filter((x) => x.id !== p.id);
    return { id: p.id, name: r?.name ?? "?", width: 1080, height: 1920, fps: 30 };
  });
  registerMock("projects.discardRecovered", async (p: { id: string }) => {
    const s = await current();
    s.recovered = s.recovered.filter((x) => x.id !== p.id);
    return { ok: true };
  });
  registerMock("media.import", (p: { paths: string[] }) => p.paths.map((x, i) => ({ id: `m${i}`, path: x })));
}

// ── templates and lessons with generated posters ──

const TPL_ART: Record<string, { scene: Scene; caption?: Record<Lang, Caption> }> = {
  "channel-intro": { scene: "neon", caption: { ru: title(["ВАШ", "КАНАЛ"]), uz: title(["SIZNING", "KANAL"]), en: title(["YOUR", "CHANNEL"]) } },
  "interview-short": { scene: "talk", caption: { ru: shorts(["ГЛАВНОЕ", "ЗА", "30", "СЕКУНД"], 0), uz: shorts(["ENG", "MUHIMI", "30", "SONIYADA"], 1), en: shorts(["THE", "POINT", "IN", "30S"], 1) } },
  "word-captions": { scene: "city", caption: { ru: shorts(["КАЖДОЕ", "СЛОВО", "ВИДНО"], 1), uz: shorts(["HAR", "BIR", "SOʻZ"], 2), en: shorts(["EVERY", "WORD", "COUNTS"], 1) } },
  "podcast-clip": { scene: "podcast", caption: { ru: { words: ["Лучший", "момент"], sub: "Подкаст", style: "lower" }, uz: { words: ["Eng", "yaxshi", "lahza"], sub: "Podkast", style: "lower" }, en: { words: ["Best", "moment"], sub: "Podcast", style: "lower" } } },
  "product-review": { scene: "camera" },
  "stream-promo": { scene: "stage", caption: { ru: title(["СКОРО", "ЭФИР"]), uz: title(["TEZ", "ORADA", "EFIR"]), en: title(["LIVE", "SOON"]) } },
};

export async function mockTemplates(lang: Lang): Promise<TemplateItem[]> {
  await fontsReady();
  return defaultTemplates(lang).map((t, i) => {
    const art = TPL_ART[t.id];
    const ratio = t.format === "16:9" ? [1920, 1080] : t.format === "9:16" ? [1080, 1920] : t.format === "1:1" ? [1080, 1080] : [1080, 1350];
    const ps = posterSize(ratio[0], ratio[1], 480);
    return { ...t, poster: art ? footage({ scene: art.scene, w: ps.w, h: ps.h, seed: 40 + i, t: 0.45, caption: art.caption?.[lang] }) : undefined };
  });
}

const LEARN_ART: Scene[] = ["talk", "tech", "podcast", "mountain"];
const LEARN_TITLE: Record<Lang, [string, string][]> = {
  ru: [["ПЕРВЫЙ ШОРТС", "ЗА 5 МИНУТ"], ["КАК ПРОСИТЬ", "CLAUDE"], ["ЗАМЕТКИ", "НА КАДРЕ"], ["ДОСЬЕ", "СТИЛЯ"]],
  uz: [["BIRINCHI", "SHORTS"], ["CLAUDEʼDAN", "SOʻRASH"], ["KADRDAGI", "ESLATMA"], ["USLUB", "DOSYESI"]],
  en: [["YOUR FIRST", "SHORT"], ["ASKING", "CLAUDE"], ["FRAME", "NOTES"], ["STYLE", "DOSSIER"]],
};

export async function mockLearn(lang: Lang): Promise<LearnItem[]> {
  await fontsReady();
  const progress = [1, 0.4, 0, 0];
  return defaultLearn(lang).map((l, i) => ({
    ...l,
    progress: progress[i],
    poster: footage({ scene: LEARN_ART[i], w: 480, h: 270, seed: 60 + i, t: 0.2, caption: { words: [LEARN_TITLE[lang][i][0]], sub: LEARN_TITLE[lang][i][1], style: "title" } }),
  }));
}

export const MOCK_USER: Record<Lang, { name: string; first: string }> = {
  ru: { name: "Ислам Султанов", first: "Ислам" },
  uz: { name: "Islom Sultonov", first: "Islom" },
  en: { name: "Islam Sultanov", first: "Islam" },
};
