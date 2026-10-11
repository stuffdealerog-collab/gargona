// Default Templates and Learn rows when the app does not pass its own (names are translated here;
// posters and loops come from the app: MotionHost pre-renders the template loops, §5.3).
import type { Lang } from "../i18n";
import { hm } from "./messages";
import type { LearnItem, TemplateItem } from "./types";

type TplKey = "tpl.intro" | "tpl.talk" | "tpl.podcast" | "tpl.product" | "tpl.event" | "tpl.captions";

export const TEMPLATE_DEFS: readonly { id: string; key: TplKey; format: TemplateItem["format"]; duration: number; badge?: TemplateItem["badge"] }[] = [
  { id: "channel-intro", key: "tpl.intro", format: "16:9", duration: 8, badge: "popular" },
  { id: "interview-short", key: "tpl.talk", format: "9:16", duration: 30, badge: "popular" },
  { id: "word-captions", key: "tpl.captions", format: "9:16", duration: 15, badge: "new" },
  { id: "podcast-clip", key: "tpl.podcast", format: "1:1", duration: 60 },
  { id: "product-review", key: "tpl.product", format: "4:5", duration: 20 },
  { id: "stream-promo", key: "tpl.event", format: "16:9", duration: 24, badge: "new" },
];

export function defaultTemplates(lang: Lang): TemplateItem[] {
  return TEMPLATE_DEFS.map((d) => ({ id: d.id, name: hm.translate(lang, d.key), format: d.format, duration: d.duration, badge: d.badge }));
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
