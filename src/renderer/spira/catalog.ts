// The palette's order and words (sprint 5a; note 15 §4.2 «Семейства узлов», §16.5 «палитра по словам»;
// note 19 §1 «Поиск и Claude понимают старые слова»). Pure functions: the palette, the inspector and the
// ask card read cards through them, so a model shows the same name, variant, price and flags everywhere.
import { fmt, getLang } from "../../renderer-next";
import type { FalField, FalSchema, GraphNode, NodeCard, ParamSpec, PortSpec } from "./api";
import { sm, type SpiraKey } from "./spira.messages";

type T = typeof sm.t;

/** A model of the gateway's catalogue is a Узел type of its own (the engine's MODEL_TYPE_PREFIX). */
export const GEN_PREFIX = "gen:";
export const isGenType = (type: string): boolean => type.startsWith(GEN_PREFIX);
/** «Любая модель fal» (the engine's FAL_TYPE): its ports come from the chosen endpoint's schema. */
export const FAL_TYPE = "fal.any";

export type GroupId = "input" | "generate" | "edit" | "motion" | "claude" | "heads" | "control" | "output" | "other";
/** Входы; Генерация (Картинка, Видео, Голос, Музыка, Звук, 3D); Правка; Моушн; Claude; Головы; Управление; Выход. */
export const GROUP_ORDER: readonly GroupId[] = ["input", "generate", "edit", "motion", "claude", "heads", "control", "output", "other"];
export type GenKind = "image" | "video" | "voice" | "music" | "sfx" | "3d";
export const KIND_ORDER: readonly GenKind[] = ["image", "video", "voice", "music", "sfx", "3d"];

export function groupOf(card: Pick<NodeCard, "family">): GroupId {
  switch (card.family) {
    case "input":
      return "input";
    case "generate":
      return "generate";
    // speech to text prepares the edit (cut by words, captions): it sits with Правка
    case "edit":
    case "ears":
      return "edit";
    case "motion":
      return "motion";
    case "claude":
      return "claude";
    case "head":
    case "heads":
    case "mcp":
      return "heads";
    case "control":
      return "control";
    case "output":
      return "output";
    default:
      return "other";
  }
}

export function kindOf(card: Pick<NodeCard, "kind">): GenKind | null {
  const k = (card.kind || "").toLowerCase();
  if (k === "sound" || k === "sfx") return "sfx";
  return (KIND_ORDER as readonly string[]).includes(k) ? (k as GenKind) : null;
}

export interface PaletteGroup {
  id: GroupId;
  cards: NodeCard[];
  /** Генерация only: the cards by kind, in KIND_ORDER (a card without a known kind stays in `cards`). */
  kinds?: { kind: GenKind; cards: NodeCard[] }[];
}

/** The catalogue in the palette's order; empty groups are left out. Every card lands in exactly one place. */
export function groupCards(cards: readonly NodeCard[]): PaletteGroup[] {
  const out: PaletteGroup[] = [];
  for (const id of GROUP_ORDER) {
    const mine = cards.filter((c) => groupOf(c) === id);
    if (!mine.length) continue;
    if (id !== "generate") {
      out.push({ id, cards: mine });
      continue;
    }
    const kinds = KIND_ORDER.map((kind) => ({ kind, cards: mine.filter((c) => kindOf(c) === kind) })).filter((k) => k.cards.length);
    out.push({ id, cards: mine.filter((c) => !kindOf(c)), kinds });
  }
  return out;
}

// ------------------------------------------------------------------ words on a card

/** «уходит 31.12»: DD.MM of a date (ISO string or ms); null when it is not a date. */
export function ddmm(v: string | number | undefined): string | null {
  if (v === undefined) return null;
  const ms = typeof v === "number" ? v : Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const UNIT: Record<string, SpiraKey> = { s: "unit.second", sec: "unit.second", second: "unit.second", seconds: "unit.second", min: "unit.minute", minute: "unit.minute", image: "unit.image", img: "unit.image", job: "unit.run", run: "unit.run", call: "unit.run", generation: "unit.run" };

export function unitWord(t: T, unit: string | undefined): string {
  const k = unit ? UNIT[unit.toLowerCase()] : undefined;
  return k ? t(k as "unit.run") : "";
}

// ------------------------------------------------------------------ a model's title in words
//
// The gateway names a model in English with notes in brackets («Kling 3.0 Pro · text to video (price
// unverified)», «Wan 2.2 · 720p · 5 s · right away (our GPUs)»). The card shows the name before the first
// « · » and the rest in the UI's words; bracketed notes go (the flags say «не проверено»), a part the table
// does not know stays as the gateway wrote it. Handoff: localized titles from the gateway would replace this.

const PHRASE: Record<string, SpiraKey> = {
  image: "v.image",
  edit: "v.edit",
  "voice-over": "v.voiceover",
  "music track": "v.track",
  "with sound": "v.withSound",
  "right away": "v.now",
  "background queue": "v.queue",
  "per started minute": "v.perMinute",
  "image to video, first and last frame": "v.i2vFrames",
  "first and last frame to video": "v.framesToVideo",
};
/** The words of «X to Y» (text to video, image to 3D…). */
const TO_WORD: Record<string, SpiraKey> = { text: "t.text", image: "t.image", video: "t.video", audio: "t.audio", sound: "t.audio", speech: "v.speech", voice: "v.speech", reference: "v.reference", "3d": "t.3d", music: "v.music" };

function phraseWords(t: T, part: string): string {
  const p = part.trim();
  const low = p.toLowerCase();
  const k = PHRASE[low];
  if (k) return t(k as "v.image");
  const to = /^([a-z0-9]+) to ([a-z0-9]+)(?: \(\.\w+\))?$/.exec(low);
  if (to && TO_WORD[to[1]] && TO_WORD[to[2]]) return `${t(TO_WORD[to[1]] as "t.text")} → ${t(TO_WORD[to[2]] as "t.text")}`;
  const sec = /^(up to )?(\d+(?:\.\d+)?) s$/.exec(low);
  if (sec) {
    const n = fmt.formatNumber(getLang(), Number(sec[2]), { maximumFractionDigits: 1 });
    return sec[1] ? t("v.upTo", { n }) : t("v.sec", { n });
  }
  return p;
}

/** «Kling 3.0 Pro · text to video (price unverified)» → name «Kling 3.0 Pro», variant «текст → видео». */
export function modelWords(t: T, label: string): { name: string; variant: string } {
  const plain = label.replace(/\s*\([^()]*\)/g, "").replace(/\s{2,}/g, " ").trim();
  const [name, ...rest] = plain.split(" · ");
  return { name: (name || label).trim(), variant: rest.map((p) => phraseWords(t, p)).filter(Boolean).join(" · ") };
}

/** The name on a card: the catalogue's label (a model's: its name part; a fallback word, never the type id). */
export function cardName(t: T, card: NodeCard | null | undefined): string {
  if (!card?.label) return t("knot");
  return card.model && !card.variant ? modelWords(t, card.label).name : card.label;
}

/** A model in one line («Kling 2.1 · Pro · 1080p», «GPT Image 2 · картинка»): the model switch, the ask card. */
export function modelLine(t: T, card: NodeCard): string {
  return [cardName(t, card), card.variant || (card.label ? modelWords(t, card.label).variant : "")].filter(Boolean).join(" · ");
}

/**
 * The second line: the model's variant words (given, else from its title), else how it is billed
 * («посекундно»); `context` (the canvas, the inspector — away from the palette's group headers) falls back to
 * the kind or the group.
 */
export function cardVariant(t: T, card: NodeCard, context = false): string {
  if (card.variant) return card.variant;
  const own = card.model && card.label ? modelWords(t, card.label).variant : "";
  if (own) return own;
  const unit = card.paid ? unitWord(t, card.price?.unit) : "";
  if (unit) return unit;
  if (!context) return "";
  const k = kindOf(card);
  return k ? t(`k.${k}` as "k.image") : t(`g.${groupOf(card)}` as "g.input");
}

/** Credits as the UI language writes numbers (up to two decimals). */
export const credits = (n: number): string => fmt.formatNumber(getLang(), n, { maximumFractionDigits: 2 });

/** «оптом $X · у нас N кр.» as the server wrote it; without it «у нас N кр.»; free cards say so. */
export function priceText(t: T, card: NodeCard): string {
  if (!card.paid) return t("price.free");
  const p = card.price;
  if (p?.priceLine) return p.priceLine;
  if (p && Number.isFinite(p.low)) return t("price.ours", { credits: p.high > p.low ? `${credits(p.low)}–${credits(p.high)}` : credits(p.low) });
  // «Любая модель fal»: fal prices each endpoint and input (the estimate asks cloud.fal.estimate)
  if (card.type === FAL_TYPE) return t("price.byModel");
  return t("price.unknown");
}

export function rangeText(r: [number, number]): string {
  return r[1] > r[0] ? `${credits(r[0])}–${credits(r[1])}` : credits(r[0]);
}

export interface Flag {
  id: "unverified" | "local" | "retire" | "off";
  text: string;
}

/** не проверено · только локально · уходит DD.MM (and «недоступна» for a model not served here now) */
export function cardFlags(t: T, card: NodeCard): Flag[] {
  const out: Flag[] = [];
  if (card.unavailable) out.push({ id: "off", text: t("flag.off") });
  if (card.unverified) out.push({ id: "unverified", text: t("flag.unverified") });
  if (card.localOnly) out.push({ id: "local", text: t("flag.local") });
  const d = ddmm(card.retireAt);
  if (d) out.push({ id: "retire", text: t("flag.retire", { date: d }) });
  return out;
}

// ------------------------------------------------------------------ search by words

/** Old words lead to Узлы (note 19 §1): «workflow», «нода», «рецепт»… match every card. */
const SYNONYMS = new Set(["workflow", "workflows", "воркфлоу", "ворклоу", "нода", "ноды", "нод", "node", "nodes", "рецепт", "рецепты", "recipe", "recipes", "приложение", "приложения", "app", "apps", "сценарий", "сценарии", "узел", "узлы", "узла", "knot", "knots", "tugun", "tugunlar", "спира", "спиры", "spira", "spiras", "spiralar", "граф", "graph"]);

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[ʻʼ’‘`']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words of a query a card must contain (the synonyms of «узел» are dropped: they match everything). */
export function queryWords(q: string): string[] {
  return normalize(q)
    .split(" ")
    .filter((w) => w && !SYNONYMS.has(w));
}

export function cardHaystack(t: T, card: NodeCard): string {
  const k = kindOf(card);
  return normalize([card.label, cardVariant(t, card), card.model, t(`g.${groupOf(card)}` as "g.input"), k ? t(`k.${k}` as "k.image") : "", unitWord(t, card.price?.unit), ...cardFlags(t, card).map((f) => f.text)].filter(Boolean).join(" "));
}

export function searchCards(t: T, cards: readonly NodeCard[], q: string): NodeCard[] {
  const words = queryWords(q);
  if (!words.length) return [...cards];
  return cards.filter((c) => {
    const hay = cardHaystack(t, c);
    return words.every((w) => hay.includes(w));
  });
}

// ------------------------------------------------------------------ params

/** Params that are ids or the engine's own (a list of media ids, the hook's name): never an editor. */
export const HIDDEN_PARAMS = new Set(["mediaIds", "mediaId", "paths", "hook"]);
/** What «Основные» shows besides the required ones. */
export const MAIN_PARAMS = new Set(["prompt", "instruction", "question", "durationSec", "aspect", "name", "pauses", "language", "format"]);

export function paramLabel(t: T, key: string, spec: ParamSpec | undefined, lang: string): string {
  const l = spec?.label;
  if (typeof l === "string" && l.trim()) return l.trim();
  if (l && typeof l === "object" && typeof (l as Record<string, string>)[lang] === "string") return (l as Record<string, string>)[lang];
  const own = `p.${key}`;
  if (own in PARAM_KEYS) return t(own as "p.prompt");
  // an unknown param: its words, split («maxSteps» → «Max steps»), never a bare id with dots or digits only
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PARAM_KEYS: Record<string, true> = Object.fromEntries(
  ["paths", "mediaIds", "mediaId", "language", "noiseDb", "minDuration", "padding", "pauses", "dryRun", "kind", "model", "prompt", "negative", "durationSec", "aspect", "seed", "maxCredits", "name", "format", "preset", "draft", "instruction", "maxTokens", "question", "endpointId", "input", "quality", "resolution", "generateAudio", "numImages", "voice", "instrumental"].map((k) => [`p.${k}`, true]),
);

const UNITS: Record<string, SpiraKey> = { durationSec: "u.s", minDuration: "u.s", padding: "u.s", noiseDb: "u.db", maxCredits: "u.cr", maxTokens: "u.tokens" };
export function paramUnit(t: T, key: string): string | undefined {
  const k = UNITS[key];
  return k ? t(k as "u.s") : undefined;
}

/** An enum value in words: kinds and known values are translated, formats are capitals, ratios stay. */
export function valueWord(t: T, key: string, v: string): string {
  if (key === "kind") {
    const k = kindOf({ kind: v });
    if (k) return t(`k.${k}` as "k.image");
  }
  if (v === "trim" || v === "natural") return t(`v.${v}` as "v.trim");
  if (key === "quality" && (v === "low" || v === "medium" || v === "high")) return t(`q.${v}` as "q.low");
  if (key === "format") return v.toUpperCase();
  return v;
}

export function portLabel(t: T, name: string, type: string): string {
  const own = `port.${name}`;
  if (["port.files", "port.media", "port.after", "port.prompt", "port.motion", "port.context", "port.options", "port.transcript", "port.timeline", "port.file", "port.text", "port.chosen"].includes(own)) return t(own as "port.files");
  return typeWord(t, type);
}

export function typeWord(t: T, type: string): string {
  return ["text", "image", "video", "audio", "3d", "timeline", "data", "verdict", "media", "any"].includes(type) ? t(`t.${type}` as "t.text") : t("t.any");
}

/** The card a node is drawn with: the same type and model, else the type's own card, else any card of the type. */
export function cardFor(cards: readonly NodeCard[] | null, type: string, model?: unknown): NodeCard | null {
  if (!cards) return null;
  const same = cards.filter((c) => c.type === type);
  if (typeof model === "string" && model) {
    const m = same.find((c) => c.model === model);
    if (m) return m;
  }
  return same.find((c) => !c.model) ?? same[0] ?? null;
}

/**
 * Models a node may switch to: the same family and kind (a video model never becomes a voice), of the same
 * type (cloud.generate's models) or each a type of its own (gen:<model>, the gateway's catalogue).
 */
export function siblings(cards: readonly NodeCard[] | null, card: NodeCard | null): NodeCard[] {
  if (!cards || !card?.model) return [];
  return cards.filter((c) => c.model && !c.unavailable && (c.type === card.type || (isGenType(c.type) && isGenType(card.type))) && c.family === card.family && (c.kind || "") === (card.kind || ""));
}

// ------------------------------------------------------------------ «Любая модель fal»

/** fal's category in words («text-to-image» → «текст → картинка»); a category it cannot say: nothing (never the raw word). */
export function categoryWords(t: T, category: string | undefined): string {
  const m = /^([a-z0-9]+)-to-([a-z0-9]+)$/.exec((category || "").toLowerCase());
  return m && TO_WORD[m[1]] && TO_WORD[m[2]] ? `${t(TO_WORD[m[1]] as "t.text")} → ${t(TO_WORD[m[2]] as "t.text")}` : "";
}

const portTypeOfKind = (kind: string | undefined): string => (kind === "image" ? "image" : kind === "video" ? "video" : kind === "3d" ? "3d" : kind === "voice" || kind === "music" || kind === "sfx" ? "audio" : "media");
const takesPromptPort = (s: FalSchema) => !!s.fields.prompt && !s.fields.prompt.file && (s.fields.prompt.type === undefined || s.fields.prompt.type === "string");
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * The card a fal.any Узел is drawn with (the engine's falNodeDef): its ports from the endpoint's schema — the
 * prompt when the endpoint takes one, a port per media field — and its output by what it makes; without a
 * schema (none chosen, or not loaded yet) the base card's ports plus the media inputs the Узел already names.
 * The variant is the endpoint's title (never its id).
 */
export function falNodeCard(base: NodeCard, node: GraphNode, schema: FalSchema | null, title?: string): NodeCard {
  const p = node.params || {};
  const kindParam = typeof p.kind === "string" ? p.kind : undefined;
  const inputs: PortSpec[] = [];
  if (schema) {
    if (takesPromptPort(schema)) inputs.push({ name: "prompt", type: "text", optional: true });
    for (const [k, f] of Object.entries(schema.fields)) if (f.file) inputs.push({ name: k, type: f.file, ...(f.type === "array" ? { list: true, multi: true } : {}), ...(schema.required.includes(k) ? {} : { optional: true }) });
  } else {
    inputs.push(...base.inputs);
    for (const k of Object.keys(node.inputs || {}).slice(0, 64)) {
      if (inputs.some((x) => x.name === k) || !FIELD_NAME.test(k)) continue;
      const file = /(^|_)(image|mask)_urls?$/.test(k) ? "image" : /(^|_)video_urls?$/.test(k) ? "video" : /(^|_)audio_urls?$/.test(k) ? "audio" : null;
      if (file) inputs.push({ name: k, type: file, ...(k.endsWith("_urls") ? { list: true, multi: true } : {}), optional: true });
    }
  }
  const kind = schema?.kind ?? kindParam;
  const words = schema?.title || title;
  return { ...base, inputs, outputs: [{ name: "media", type: portTypeOfKind(kind) }], ...(kind ? { kind } : {}), ...(words ? { variant: words } : {}) };
}

/** The input fields a person fills in the inspector: not media (those are ports), not addresses (never filled). */
export function falEditable(schema: FalSchema): [string, FalField][] {
  return Object.entries(schema.fields).filter(([, f]) => !f.file && !f.address && f.type !== "object");
}

const FAL_WORDS: Record<string, SpiraKey> = {
  prompt: "p.prompt",
  negative_prompt: "p.negative",
  seed: "p.seed",
  aspect_ratio: "p.aspect",
  duration: "p.durationSec",
  output_format: "p.format",
  language: "p.language",
  image_size: "ff.image_size",
  num_images: "ff.num_images",
  num_inference_steps: "ff.steps",
  guidance_scale: "ff.guidance",
  resolution: "ff.resolution",
  enable_safety_checker: "ff.safety",
  strength: "ff.strength",
  style: "ff.style",
  quality: "ff.quality",
  voice: "ff.voice",
  text: "ff.text",
  generate_audio: "ff.audio",
};

/** A fal field's label: our words for the common ones, else the schema's title, else its name in words. */
export function falFieldLabel(t: T, name: string, f: FalField): string {
  const k = FAL_WORDS[name];
  if (k) return t(k as "p.prompt");
  if (f.title) return f.title;
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A notice of the store (a message key and its values) in words. */
export function noticeText(t: T, n: { key: SpiraKey; vars?: Record<string, string | number> }): string {
  return (t as unknown as (k: string, v?: Record<string, string | number>) => string)(n.key, n.vars ?? {});
}
