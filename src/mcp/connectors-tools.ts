// МП0б: the connections advisor v0 (note 26 §5.1, §10; E24). Claude asks `connectors_advise` before it
// mentions a service the creator could connect: the capability the step needs, the stage of the shot and
// one line why. The answer is a verdict with a reason, given as one line of text (v0 draws no card).
//
//   - The map is static and in code (no catalogue yet, МП1): capability (task kind of the map in 26 §5.1)
//     × head (the static map's HeadType: tripo, blender, elevenlabs, higgsfield, gptimage, own) →
//     needed / not_needed / optional, each with its reason in ru, uz and en. Cells not written out take
//     the capability's default; «own» (servers Gargona has not checked) is never advised.
//   - `3d.blockout` (previz, storyboard, blockouts, camera, timing) is not_needed for every head, by
//     construction (26 §7.9 p.10): no verdict ever names a library or a generator for a blockout.
//   - The editor adds what Claude cannot know (adviseVerdict's AdviseContext): which heads are connected,
//     the project's mode (Про, Быстрый, Авто), which brain asks, whether Gargona Cloud exists in this build,
//     what the creator hid. The verdict and its reason go to the advice journal (main/mcp-manager-advice.ts)
//     without Claude's words.
//   - Mode A (13, 26 §5.1): the tool's description advertises nothing; `use_cloud` is one of the verdicts.
//
// Pure data and logic here (main imports them for the engine command heads.advise); the MCP tool is a
// thin call to that command, so the journal and the context live in the editor.
import { z } from "zod";

export type Lang = "ru" | "uz" | "en";
type Text3 = Readonly<Record<Lang, string>>;

/** The heads of the static map v0 (mcp-manager.ts HeadType). */
export const ADVICE_HEADS = ["tripo", "blender", "elevenlabs", "higgsfield", "gptimage", "own"] as const;
export type AdviceHead = (typeof ADVICE_HEADS)[number];

/** Task kinds of the capability map (26 §5.1 «Карта способностей v1», the v0 subset in code). */
export const CAPABILITIES = ["3d.blockout", "3d.object.final", "3d.title", "3d.light", "3d.material", "voice.tts", "voice.clone", "music.bed", "video.ai_shot", "image.still", "stock.footage", "brand.assets", "brief.import"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type Need = "needed" | "not_needed" | "optional";
/** The verdicts of 26 §5.1 (the director skill's section «Connections: when to advise and when not» gives each one). */
export const VERDICTS = ["not_needed", "use_connected", "use_cloud", "ask_line", "gap", "suggest", "blocked", "muted"] as const;
export type Verdict = (typeof VERDICTS)[number];
/** Why a verdict came out as it did (the journal's reason code; never Claude's words). */
export type ReasonCode = "previz" | "free_path" | "draft_stage" | "auto_mode" | "fast_mode" | "connected" | "gap" | "cloud_path" | "library" | "better" | "asked" | "brain_mode" | "muted" | "no_head";

export const HEAD_LABELS: Readonly<Record<AdviceHead, string>> = { tripo: "Tripo", blender: "Blender", elevenlabs: "ElevenLabs", higgsfield: "Higgsfield", gptimage: "ChatGPT", own: "—" };

interface Cell {
  need: Need;
  why: Text3;
}

interface CapabilitySpec {
  /** What the step is, for the tool's description. */
  what: string;
  /** The free path in the creator's plan (built-in heads, blockouts, the brand kit, their own recording); null: none. */
  free: Text3 | null;
  /** Gargona Cloud has a paid path for it (prices: note 04). */
  cloud: boolean;
  /** A free library without an account (Poly Haven, stock): one line asking, not a card. */
  askLine?: Text3;
  /** Advice only once the shot is final (3D: after the previz is approved). */
  finalOnly?: boolean;
  /** At the final stage a connector is clearly better than the free path (a full 3D turn instead of 2.5D). */
  better?: boolean;
  /** Why an unlisted head is not needed for it. */
  other: Text3;
  heads: Partial<Record<AdviceHead, Cell>>;
}

const OWN_WHY: Text3 = {
  ru: "Серверы, которые Gargona не проверила, не советуем: их берут, только если человек попросил сам.",
  uz: "Gargona tekshirmagan serverlarni maslahat bermaymiz: ularni faqat inson oʻzi soʻrasa ishlatamiz.",
  en: "Gargona does not advise servers it has not checked: use one only when the creator asks for it.",
};

const SPECS: Readonly<Record<Capability, CapabilitySpec>> = {
  "3d.blockout": {
    what: "previz, storyboard, blockouts, camera, timing",
    free: {
      ru: "превиз, болванки, камера и тайминг делаются кодом: three.js в моушн-композиции или примитивы Blender.",
      uz: "previz, boʻlvanka, kamera va tayming kod bilan qilinadi: motion kompozitsiyadagi three.js yoki Blender primitivlari.",
      en: "previz, blockouts, camera and timing are built in code: three.js in a motion composition or Blender primitives.",
    },
    cloud: false,
    other: {
      ru: "для превиза сервисы не нужны: болванки делаются кодом.",
      uz: "previz uchun xizmatlar kerak emas: boʻlvankalar kod bilan qilinadi.",
      en: "previz needs no service: blockouts are built in code.",
    },
    heads: {
      blender: {
        need: "not_needed",
        why: {
          ru: "мост Blender годится для болванок из примитивов; его библиотеки и генерация превизу не нужны.",
          uz: "Blender koʻprigi primitivlardan boʻlvanka uchun yetarli; uning kutubxonalari va generatsiyasi previzga kerak emas.",
          en: "the Blender bridge is fine for blockouts from primitives; its libraries and generation are not for previz.",
        },
      },
      tripo: {
        need: "not_needed",
        why: {
          ru: "Tripo — только для финального кадра, не для превиза.",
          uz: "Tripo — faqat final kadr uchun, previz uchun emas.",
          en: "Tripo is for a final shot only, never for previz.",
        },
      },
    },
  },
  "3d.object.final": {
    what: "an exact product, object or character as a 3D model in a final shot",
    free: {
      ru: "своя модель бренда или .glb; без модели — 2.5D из фото и маска товара.",
      uz: "brendning oʻz modeli yoki .glb; modelsiz — fotosuratlardan 2.5D va mahsulot niqobi.",
      en: "the brand's own model or a .glb; without one, 2.5D from photos and a product mask.",
    },
    cloud: false,
    finalOnly: true,
    better: true,
    other: { ru: "этот сервис не делает 3D-модели.", uz: "bu xizmat 3D modellar yasamaydi.", en: "this service does not make 3D models." },
    heads: {
      tripo: {
        need: "optional",
        why: {
          ru: "Tripo даёт полный оборот модели вместо 2.5D — для финального кадра после утверждённого превиза.",
          uz: "Tripo 2.5D oʻrniga modelni toʻliq aylantirish imkonini beradi — tasdiqlangan previzdan keyingi final kadr uchun.",
          en: "Tripo gives a full turn of the model instead of 2.5D — for a final shot after the previz is approved.",
        },
      },
      blender: {
        need: "optional",
        why: {
          ru: "библиотеки и генерация Blender — для финального кадра, с согласием на цену и лицензию.",
          uz: "Blender kutubxonalari va generatsiyasi — final kadr uchun, narx va litsenziyaga rozilik bilan.",
          en: "Blender's libraries and generation are for a final shot, with a yes to the price and the licence.",
        },
      },
    },
  },
  "3d.title": {
    what: "a 3D title or a logo from SVG",
    free: {
      ru: "3D-титр и логотип — экструзия SVG во встроенном моушне.",
      uz: "3D sarlavha va logotip — oʻrnatilgan motionda SVG ekstruziyasi.",
      en: "a 3D title or logo is an SVG extrusion in the built-in motion head.",
    },
    cloud: false,
    other: { ru: "для 3D-титра сервисы не нужны.", uz: "3D sarlavha uchun xizmatlar kerak emas.", en: "a 3D title needs no service." },
    heads: {},
  },
  "3d.light": {
    what: "realistic light (HDRI) in a final 3D shot",
    free: { ru: "встроенное небо и свет three.js.", uz: "oʻrnatilgan osmon va three.js yorugʻligi.", en: "the built-in sky and three.js lights." },
    cloud: false,
    finalOnly: true,
    better: true,
    askLine: {
      ru: "HDRI Poly Haven бесплатны и без аккаунта: спросите одной строкой, брать ли.",
      uz: "Poly Haven HDRI bepul va akkauntsiz: olish-olmaslikni bir qator bilan soʻrang.",
      en: "Poly Haven HDRIs are free and need no account: ask in one line whether to use one.",
    },
    other: { ru: "этот сервис не даёт свет для 3D.", uz: "bu xizmat 3D uchun yorugʻlik bermaydi.", en: "this service does not provide 3D lighting." },
    heads: {
      blender: {
        need: "optional",
        why: {
          ru: "Poly Haven открывается через библиотеки Blender без аккаунта — для финала.",
          uz: "Poly Haven Blender kutubxonalari orqali akkauntsiz ochiladi — final uchun.",
          en: "Poly Haven opens through Blender's libraries without an account — for a final shot.",
        },
      },
    },
  },
  "3d.material": {
    what: "realistic materials in a final 3D shot",
    free: { ru: "процедурные материалы three.js и Blender.", uz: "three.js va Blender protsedura materiallari.", en: "procedural materials in three.js and Blender." },
    cloud: false,
    finalOnly: true,
    better: true,
    askLine: {
      ru: "текстуры Poly Haven бесплатны и без аккаунта: спросите одной строкой, брать ли.",
      uz: "Poly Haven teksturalari bepul va akkauntsiz: olish-olmaslikni bir qator bilan soʻrang.",
      en: "Poly Haven textures are free and need no account: ask in one line whether to use them.",
    },
    other: { ru: "этот сервис не даёт материалы для 3D.", uz: "bu xizmat 3D uchun material bermaydi.", en: "this service does not provide 3D materials." },
    heads: {
      blender: {
        need: "optional",
        why: {
          ru: "Poly Haven открывается через библиотеки Blender без аккаунта — для финала.",
          uz: "Poly Haven Blender kutubxonalari orqali akkauntsiz ochiladi — final uchun.",
          en: "Poly Haven opens through Blender's libraries without an account — for a final shot.",
        },
      },
    },
  },
  "voice.tts": {
    what: "a voice-over from text",
    free: { ru: "запись голоса автора.", uz: "muallifning oʻz ovozi yozuvi.", en: "the creator's own voice recording." },
    cloud: true,
    other: { ru: "этот сервис не озвучивает текст.", uz: "bu xizmat matnni ovozlashtirmaydi.", en: "this service does not voice text." },
    heads: {
      elevenlabs: {
        need: "optional",
        why: {
          ru: "ElevenLabs — если платный тариф уже есть или проект некоммерческий (бесплатный тариф требует «elevenlabs.io» в названии ролика).",
          uz: "ElevenLabs — pullik tarif allaqachon boʻlsa yoki loyiha notijorat boʻlsa (bepul tarif rolik nomida «elevenlabs.io» ni talab qiladi).",
          en: "ElevenLabs if a paid plan is already there or the project is non-commercial (the free plan needs «elevenlabs.io» in the video's title).",
        },
      },
    },
  },
  "voice.clone": {
    what: "a clone of the creator's own voice",
    free: null,
    cloud: false,
    other: { ru: "этот сервис не клонирует голос.", uz: "bu xizmat ovozni klonlamaydi.", en: "this service does not clone voices." },
    heads: {
      elevenlabs: {
        need: "needed",
        why: {
          ru: "клон голоса делает только ElevenLabs, с согласия владельца голоса.",
          uz: "ovoz klonini faqat ElevenLabs qiladi, ovoz egasining roziligi bilan.",
          en: "only ElevenLabs clones a voice, with the voice owner's consent.",
        },
      },
    },
  },
  "music.bed": {
    what: "a music bed",
    free: { ru: "свой трек автора.", uz: "muallifning oʻz treki.", en: "the creator's own track." },
    cloud: true,
    other: { ru: "этот сервис не пишет музыку.", uz: "bu xizmat musiqa yozmaydi.", en: "this service does not make music." },
    heads: {
      elevenlabs: {
        need: "optional",
        why: {
          ru: "музыка ElevenLabs — только если тариф уже есть.",
          uz: "ElevenLabs musiqasi — faqat tarif allaqachon boʻlsa.",
          en: "ElevenLabs music only if a plan is already there.",
        },
      },
    },
  },
  "video.ai_shot": {
    what: "an AI-generated video shot",
    free: null,
    cloud: true,
    other: { ru: "этот сервис не делает видео.", uz: "bu xizmat video yasamaydi.", en: "this service does not make video." },
    heads: {
      higgsfield: {
        need: "optional",
        why: {
          ru: "Higgsfield — если подписка уже есть: её кредиты сгорают каждый месяц.",
          uz: "Higgsfield — obuna allaqachon boʻlsa: uning kreditlari har oy kuyib ketadi.",
          en: "Higgsfield if a subscription is already there: its credits expire every month.",
        },
      },
    },
  },
  "image.still": {
    what: "a generated picture or storyboard frame",
    free: null,
    cloud: true,
    other: { ru: "этот сервис не рисует картинки.", uz: "bu xizmat rasm chizmaydi.", en: "this service does not make pictures." },
    heads: {
      gptimage: {
        need: "optional",
        why: {
          ru: "картинки через ChatGPT автора — в рамках его подписки.",
          uz: "muallifning ChatGPT orqali rasmlar — uning obunasi doirasida.",
          en: "pictures through the creator's ChatGPT, within their subscription.",
        },
      },
      higgsfield: {
        need: "optional",
        why: { ru: "Higgsfield — если подписка уже есть.", uz: "Higgsfield — obuna allaqachon boʻlsa.", en: "Higgsfield if a subscription is already there." },
      },
    },
  },
  "stock.footage": {
    what: "stock b-roll",
    free: { ru: "съёмка автора.", uz: "muallifning oʻz suratga olgani.", en: "the creator's own footage." },
    cloud: false,
    askLine: {
      ru: "сток без аккаунта: спросите одной строкой, брать ли.",
      uz: "akkauntsiz stok: olish-olmaslikni bir qator bilan soʻrang.",
      en: "stock without an account: ask in one line whether to use it.",
    },
    other: { ru: "для б-ролла сервисы не нужны.", uz: "b-roll uchun xizmatlar kerak emas.", en: "b-roll needs no service." },
    heads: {},
  },
  "brand.assets": {
    what: "logo, colours, layouts",
    free: { ru: "бренд-кит Gargona (brand_set).", uz: "Gargona brend-kiti (brand_set).", en: "Gargona's brand kit (brand_set)." },
    cloud: false,
    other: { ru: "хватает бренд-кита.", uz: "brend-kit yetarli.", en: "the brand kit is enough." },
    heads: {},
  },
  "brief.import": {
    what: "the brief or script",
    free: { ru: "вставить текст брифа или файл в чат.", uz: "brif matnini yoki faylni chatga qoʻyish.", en: "paste the brief's text or a file into the chat." },
    cloud: false,
    other: { ru: "бриф вставляют текстом или файлом.", uz: "brif matn yoki fayl bilan qoʻyiladi.", en: "a brief comes as text or a file." },
    heads: {},
  },
};

/** One cell of the map: what a head means for a capability, with its reason. */
export function adviceCell(capability: Capability, head: AdviceHead): Cell {
  const spec = SPECS[capability];
  if (head === "own") return { need: "not_needed", why: OWN_WHY };
  return spec.heads[head] ?? { need: "not_needed", why: spec.other };
}

/** The whole static map: capability × head → need and reason (every cell filled; the tests read it). */
export function adviceMap(): Record<Capability, Record<AdviceHead, Cell>> {
  const out = {} as Record<Capability, Record<AdviceHead, Cell>>;
  for (const c of CAPABILITIES) {
    out[c] = {} as Record<AdviceHead, Cell>;
    for (const h of ADVICE_HEADS) out[c][h] = adviceCell(c, h);
  }
  return out;
}

export const isCapability = (v: unknown): v is Capability => typeof v === "string" && (CAPABILITIES as readonly string[]).includes(v);
export const isAdviceHead = (v: unknown): v is AdviceHead => typeof v === "string" && (ADVICE_HEADS as readonly string[]).includes(v);

/** Stages before the final: advice waits until the draft or the previz is approved (26 §5.3). */
const DRAFT_STAGES = new Set(["previz", "storyboard", "blockout", "draft", "plan"]);
/** Stages that are the final (3D only after «previz approved»). */
const FINAL_STAGES = new Set(["approved", "final"]);

/** A stage word as the journal keeps it: previz, storyboard, blockout, draft, plan, approved, final, or "". */
export function normStage(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!s) return "";
  if (/approv|утвержд|tasdiq/.test(s)) return "approved";
  if (/final|финал/.test(s)) return "final";
  if (/previ|превиз/.test(s)) return "previz";
  if (/storyboard|раскадров/.test(s)) return "storyboard";
  if (/blockout|болван/.test(s)) return "blockout";
  if (/draft|черновик|qoralama/.test(s)) return "draft";
  if (/plan|план/.test(s)) return "plan";
  return s.replace(/[^a-z0-9_-]/g, "").slice(0, 24);
}

export interface AdviseInput {
  capability: string;
  stage?: string;
  /** Claude's one line of why: never journaled, never shown as Gargona's text. */
  why?: string;
  /** The service Claude has in mind (optional). */
  connector?: string;
  /** The creator named the service or asked «что подключить?». */
  asked?: boolean;
}

export interface AdviseContext {
  /** Identified heads the asking brain can use right now. */
  connected: readonly AdviceHead[];
  /** The project's work mode: «Про», «Быстрый», «Авто». */
  mode?: string | null;
  /** Who asks: the creator's Claude (in the app, Desktop, Code) or Gargona's cloud brain, which loads no connected service. */
  brain?: "claude" | "cloud" | "desktop" | "code" | "other";
  /** Gargona Cloud generations exist in this build. */
  cloud?: boolean;
  /** Advice the creator hid: "capability" or "capability:head". */
  muted?: readonly string[];
  lang?: string;
}

export interface AdviseResult {
  verdict: Verdict;
  capability: Capability;
  stage: string;
  connector: AdviceHead | null;
  need: Need;
  reason: ReasonCode;
  /** One line for Claude to give as it is (the creator's language). */
  text: string;
}

/** Two sentences of reasons: the second starts with a capital letter. */
const both = (a: string, b: string) => `${a} ${b.charAt(0).toUpperCase()}${b.slice(1)}`;

const pick = (l?: string | null): Lang => {
  const s = String(l || "").slice(0, 2).toLowerCase();
  return s === "uz" || s === "en" ? s : "ru";
};

const REASON_TEXT: Readonly<Partial<Record<ReasonCode, Text3>>> = {
  draft_stage: {
    ru: "это черновик или превиз — совет только после их утверждения.",
    uz: "bu qoralama yoki previz — maslahat faqat ular tasdiqlangandan keyin.",
    en: "this is a draft or previz — advice only once it is approved.",
  },
  auto_mode: {
    ru: "в «Авто» советов нет; пробел попадёт строкой в отчёт.",
    uz: "«Avto»da maslahat yoʻq; boʻshliq hisobotga bir qator boʻlib tushadi.",
    en: "Auto gives no advice; a gap goes into the report as one line.",
  },
  fast_mode: {
    ru: "в «Быстром» — только уже подключённое и библиотеки без аккаунта.",
    uz: "«Tez»da — faqat ulangan xizmatlar va akkauntsiz kutubxonalar.",
    en: "in Fast only what is already connected and libraries without an account.",
  },
  brain_mode: {
    ru: "облачный мозг не работает с подключёнными сервисами.",
    uz: "bulutli miya ulangan xizmatlar bilan ishlamaydi.",
    en: "the cloud brain does not work with connected services.",
  },
  muted: { ru: "человек скрыл этот совет.", uz: "inson bu maslahatni yashirgan.", en: "the creator hid this advice." },
};

const LINES: Readonly<Record<Verdict, Text3>> = {
  not_needed: { ru: "Не нужно: {why}", uz: "Kerak emas: {why}", en: "Not needed: {why}" },
  use_connected: { ru: "{head} уже подключён — используйте его: {why}", uz: "{head} allaqachon ulangan — undan foydalaning: {why}", en: "{head} is already connected — use it: {why}" },
  use_cloud: {
    ru: "Платный путь «Облака» Gargona: назовите цену до старта (cloud_models), в пределах разрешённого. Бесплатно: {why}",
    uz: "Gargona «Bulut»ining pullik yoʻli: boshlashdan oldin narxni ayting (cloud_models), ruxsat doirasida. Bepul: {why}",
    en: "Gargona Cloud's paid path: name the price before the start (cloud_models), within the allowance. Free: {why}",
  },
  ask_line: { ru: "Одна строка-вопрос, не карточка: {why}", uz: "Karta emas, bitta savol qatori: {why}", en: "One line asking, not a card: {why}" },
  gap: { ru: "Без {head} этот шаг не сделать: {why}", uz: "{head}siz bu qadamni bajarib boʻlmaydi: {why}", en: "This step cannot be done without {head}: {why}" },
  suggest: {
    ru: "Можно предложить {head}: что он даёт здесь, цену, что уходит с компьютера и бесплатный путь без него. {why}",
    uz: "{head}ni taklif qilish mumkin: bu yerda nima beradi, narxi, kompyuterdan nima chiqadi va usiz bepul yoʻl. {why}",
    en: "You may suggest {head}: what it gives here, its price, what leaves the computer, and the free path without it. {why}",
  },
  blocked: { ru: "Недоступно: {why}", uz: "Mavjud emas: {why}", en: "Not available: {why}" },
  muted: { ru: "Ничего не говорите о сервисе: {why}", uz: "Xizmat haqida hech narsa demang: {why}", en: "Say nothing about the service: {why}" },
};

/**
 * The verdict for one step (26 §5.1–§5.3): pure, from the static map and the editor's context. Order:
 * blockouts never; hidden advice; a connected head is used; Авто gives no advice (a gap is a line);
 * a gap (no free and no cloud path) names the service; a free path in the creator's plan wins unless they
 * asked or a final 3D shot is clearly better with a model; drafts wait for approval; Быстрый only uses
 * what is connected or a library without an account; the cloud's paid path; a library; a suggestion.
 * The cloud brain loads no connected service: what would name one is blocked (or the cloud path).
 * Throws on an unknown capability (the message lists them).
 */
export function adviseVerdict(input: AdviseInput, ctx: AdviseContext): AdviseResult {
  const capability = typeof input.capability === "string" ? input.capability.trim().toLowerCase() : "";
  if (!isCapability(capability)) throw new Error(`Unknown capability ${JSON.stringify(input.capability)}. One of: ${CAPABILITIES.join(", ")}.`);
  const spec = SPECS[capability];
  const lang = pick(ctx.lang);
  const stage = normStage(input.stage);
  const mode = typeof ctx.mode === "string" ? ctx.mode.toLowerCase() : "";
  const wanted = isAdviceHead(input.connector) ? input.connector : null;
  // The map's own order first (the cheaper path for the creator: their ChatGPT before Higgsfield).
  const order = [...new Set([...(Object.keys(spec.heads) as AdviceHead[]), ...ADVICE_HEADS])];
  const candidates = order.filter((h) => h !== "own" && adviceCell(capability, h).need !== "not_needed" && (!wanted || wanted === h));
  const freeWhy = spec.free?.[lang] ?? spec.other[lang];
  const out = (verdict: Verdict, reason: ReasonCode, connector: AdviceHead | null, why?: string): AdviseResult => {
    const need = connector ? adviceCell(capability, connector).need : candidates.some((h) => adviceCell(capability, h).need === "needed") ? "needed" : candidates.length ? "optional" : "not_needed";
    const reasonText = why ?? REASON_TEXT[reason]?.[lang] ?? freeWhy;
    const text = LINES[verdict][lang].replace("{head}", connector ? HEAD_LABELS[connector] : "").replace("{why}", reasonText).trim();
    return { verdict, capability, stage, connector, need, reason, text };
  };

  // Blockouts never need a service: no verdict names a library or a generator (26 §7.9 p.10).
  if (capability === "3d.blockout") return out("not_needed", "previz", null, wanted ? both(adviceCell(capability, wanted).why[lang], freeWhy) : freeWhy);
  // A head Claude named that this step does not use.
  if (wanted && !candidates.length) return out("not_needed", wanted === "own" ? "no_head" : "free_path", wanted, adviceCell(capability, wanted).why[lang]);
  const muted = new Set((ctx.muted || []).map((m) => String(m).toLowerCase()));
  const hidden = muted.has(capability) || candidates.some((h) => muted.has(`${capability}:${h}`));
  if (hidden) return out("muted", "muted", null);
  const draft = DRAFT_STAGES.has(stage);
  if (spec.finalOnly && draft) return out("not_needed", stage === "previz" || stage === "blockout" ? "previz" : "draft_stage", null, both(REASON_TEXT.draft_stage![lang], freeWhy));
  const needed = candidates.filter((h) => adviceCell(capability, h).need === "needed");
  const cloudBrain = ctx.brain === "cloud";
  const connected = cloudBrain ? undefined : candidates.find((h) => ctx.connected.includes(h));
  if (connected) return out("use_connected", "connected", connected, adviceCell(capability, connected).why[lang]);
  if (mode === "auto") return needed.length ? out("gap", "auto_mode", needed[0], both(adviceCell(capability, needed[0]).why[lang], REASON_TEXT.auto_mode![lang])) : out("not_needed", "auto_mode", null);
  if (needed.length && !spec.free && !(spec.cloud && ctx.cloud)) {
    if (cloudBrain) return out("blocked", "brain_mode", needed[0], both(REASON_TEXT.brain_mode![lang], adviceCell(capability, needed[0]).why[lang]));
    return out("gap", "gap", needed[0], adviceCell(capability, needed[0]).why[lang]);
  }
  const final = FINAL_STAGES.has(stage);
  if (spec.free && !input.asked && !(spec.better && final)) return out("not_needed", "free_path", null);
  if (draft && !input.asked) return out("not_needed", "draft_stage", null, both(REASON_TEXT.draft_stage![lang], freeWhy));
  if (mode === "fast") return spec.askLine ? out("ask_line", "library", null, spec.askLine[lang]) : out("not_needed", "fast_mode", null);
  // The creator named the service: the honest answer is about that one.
  if (input.asked && wanted) return cloudBrain ? out("blocked", "brain_mode", wanted, REASON_TEXT.brain_mode![lang]) : out("suggest", "asked", wanted, adviceCell(capability, wanted).why[lang]);
  if (spec.cloud && ctx.cloud) return out("use_cloud", "cloud_path", null, spec.free?.[lang] ?? "—");
  if (spec.askLine) return out("ask_line", "library", null, spec.askLine[lang]);
  const optional = candidates.find((h) => adviceCell(capability, h).need === "optional");
  if (optional) {
    if (cloudBrain) return out("blocked", "brain_mode", optional, REASON_TEXT.brain_mode![lang]);
    return out("suggest", input.asked ? "asked" : "better", optional, adviceCell(capability, optional).why[lang]);
  }
  return out("not_needed", "no_head", null);
}

// ------------------------------------------------------------------------------------------------
// The MCP tool

type Rpc = (method: string, params?: any) => Promise<any>;
type Tool = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: (a: any) => Promise<any>) => void;

/** connectors_advise: the editor's heads.advise (the journal and the context live there). */
export function registerConnectorsTools(T: Tool, rpc: Rpc) {
  T(
    "connectors_advise",
    `Before you mention a service the creator could connect for a step, ask whether it is needed at all. Pass the capability the step needs (${CAPABILITIES.join(", ")}), the stage of the shot (previz, storyboard, draft, approved, final) and one line why; connector when you have one in mind (${ADVICE_HEADS.filter((h) => h !== "own").join(", ")}); asked: true when the creator named the service or asked what to connect. Answers a verdict (${VERDICTS.join(", ")}) with one line to give as it is, in the creator's language. not_needed and muted mean: say nothing about services. Your line of why is not stored.`,
    {
      capability: z.enum(CAPABILITIES),
      stage: z.string().max(40).optional(),
      why: z.string().max(300).optional(),
      connector: z.enum(ADVICE_HEADS.filter((h) => h !== "own") as [string, ...string[]]).optional(),
      asked: z.boolean().optional(),
    },
    async (a) => {
      const r = await rpc("heads.advise", a);
      return { content: [{ type: "text", text: `${r.verdict}${r.connector ? ` (${r.connector})` : ""}: ${r.text}` }] };
    },
  );
}
