// Default Templates and Learn rows when the app does not pass its own (names are translated here;
// posters and loops come from the app: MotionHost pre-renders the template loops, §5.3).
import type { Lang } from "../i18n";
import { hm } from "./messages";
import type { LearnItem, TemplateItem } from "./types";

type TplKey = "tpl.intro" | "tpl.talk" | "tpl.podcast" | "tpl.product" | "tpl.event" | "tpl.captions";

/** `motion`: the motion template the project template opens with; its preview is the card's poster and hover loop. */
export const TEMPLATE_DEFS: readonly { id: string; key: TplKey; format: TemplateItem["format"]; duration: number; badge?: TemplateItem["badge"]; motion: string }[] = [
  { id: "channel-intro", key: "tpl.intro", format: "16:9", duration: 8, badge: "popular", motion: "logo-reveal" },
  { id: "interview-short", key: "tpl.talk", format: "9:16", duration: 30, badge: "popular", motion: "lower-third" },
  { id: "word-captions", key: "tpl.captions", format: "9:16", duration: 15, badge: "new", motion: "captions" },
  { id: "podcast-clip", key: "tpl.podcast", format: "1:1", duration: 60, motion: "quote-card" },
  { id: "product-review", key: "tpl.product", format: "4:5", duration: 20, motion: "chart-bars" },
  { id: "stream-promo", key: "tpl.event", format: "16:9", duration: 24, badge: "new", motion: "end-card" },
];

/** The preview the motion head renders once per template (the same files the «Создать» gallery shows). */
const motionThumb = (id: string, kind: "jpg" | "mp4") => `gargona://lib/thumbs/${encodeURIComponent(id)}.${kind}`;
/** Only the app serves gargona://; the playground keeps the quiet placeholder. */
const inApp = () => typeof window !== "undefined" && !!(window as { gargona?: unknown }).gargona;

export function defaultTemplates(lang: Lang): TemplateItem[] {
  const app = inApp();
  return TEMPLATE_DEFS.map((d) => ({
    id: d.id,
    name: hm.translate(lang, d.key),
    format: d.format,
    duration: d.duration,
    badge: d.badge,
    // the previews are 16:9 renders: shown whole (a 9:16 crop would cut the lower third or the captions)
    ...(app ? { poster: motionThumb(d.motion, "jpg"), loop: motionThumb(d.motion, "mp4"), posterAspect: 16 / 9 } : {}),
  }));
}

type LearnKey = "learn.l1" | "learn.l2" | "learn.l3" | "learn.l4";
export const LEARN_DEFS: readonly { id: string; key: LearnKey; minutes: number }[] = [
  { id: "first-short", key: "learn.l1", minutes: 5 },
  { id: "asking-claude", key: "learn.l2", minutes: 4 },
  { id: "frame-notes", key: "learn.l3", minutes: 3 },
  { id: "style-dossier", key: "learn.l4", minutes: 6 },
];

export function defaultLearn(lang: Lang): LearnItem[] {
  return LEARN_DEFS.map((d) => ({ id: d.id, title: hm.translate(lang, d.key), minutes: d.minutes }));
}
