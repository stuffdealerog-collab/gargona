// Motion templates (rpc motion.templates) for the Create gallery, the Create menu and MotionParams:
// one cached list, the gallery categories (§5.10) and the preview files the motion head renders
// once per template (gargona://lib/thumbs/<id>.jpg poster, .mp4 hover loop).
import { useEffect, useState } from "react";
import { getState, rpc, toast } from "../store";
import { m } from "./side.messages";

export interface ParamDef {
  type: string;
  default: unknown;
  description?: string;
  options?: string[];
}

export interface Tpl {
  id: string;
  name: string;
  description: string;
  duration: number;
  transparent: boolean;
  tags: string[];
  params: Record<string, ParamDef>;
}

export type TplCategory = "titles" | "plates" | "data" | "transitions" | "captions";
export const TPL_CATEGORIES: TplCategory[] = ["titles", "plates", "data", "transitions", "captions"];

let cache: Tpl[] | null = null;
let loading: Promise<Tpl[]> | null = null;

export function loadTemplates(): Promise<Tpl[]> {
  if (cache) return Promise.resolve(cache);
  if (!loading)
    loading = rpc<Tpl[]>("motion.templates", {}, { silent: true }).then((t) => {
      loading = null;
      if (t) cache = t;
      return t || [];
    });
  return loading;
}

/** The template list if it is loaded already (menus built outside React), else null. */
export function templatesNow(): Tpl[] | null {
  if (!cache) void loadTemplates();
  return cache;
}

/** The template list (null while loading). */
export function useTemplates(): Tpl[] | null {
  const [list, setList] = useState<Tpl[] | null>(cache);
  useEffect(() => {
    let live = true;
    if (!cache) loadTemplates().then((t) => live && setList(t));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

const has = (t: Tpl, re: RegExp) => t.tags.some((x) => re.test(x)) || re.test(t.id);

/** Gallery order inside a category: the most used first; templates added later go last. */
const ORDER = ["kinetic-title", "lower-third", "captions", "stat-counter", "chart-bars", "transition-wipe", "logo-reveal", "callout", "quote-card", "end-card", "three-orbit"];
export function byOrder(a: Tpl, b: Tpl): number {
  const ia = ORDER.indexOf(a.id),
    ib = ORDER.indexOf(b.id);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name);
}

export function categoryOf(t: Tpl): TplCategory {
  if (has(t, /caption|subtitle|karaoke/i)) return "captions";
  if (has(t, /transition|wipe/i)) return "transitions";
  if (has(t, /chart|data|stat|infographic|counter|number/i)) return "data";
  if (has(t, /lower.?third|callout|annotation|label|name|highlight/i)) return "plates";
  return "titles";
}

export const thumbUrl = (id: string, kind: "jpg" | "mp4") => `gargona://lib/thumbs/${encodeURIComponent(id)}.${kind}`;

const KNOWN = new Set(["kinetic-title", "logo-reveal", "end-card", "quote-card", "lower-third", "callout", "chart-bars", "stat-counter", "transition-wipe", "captions", "three-orbit"]);

/** Human, localized template name; templates the creator or Claude added keep their own name. */
export function templateName(t: { id: string; name: string }): string {
  return KNOWN.has(t.id) ? m.t(`tpl.${t.id}` as "tpl.kinetic-title") : t.name;
}

/**
 * A media item's name as the creator should read it: motion made from a known template that kept the
 * engine's (English) template name shows the localized one («Kinetic title» → «Кинетический титр»).
 * A name the creator or Claude gave stays as it is.
 */
export function mediaName(x: { name: string; kind?: string; motion?: { template?: string } }, tpls: readonly Tpl[] | null): string {
  const id = x.kind === "motion" ? x.motion?.template : undefined;
  if (!id || !KNOWN.has(id)) return x.name;
  const t = tpls?.find((y) => y.id === id);
  return t && x.name === t.name ? templateName(t) : x.name;
}

/**
 * A clip's name as the creator should read it: a clip that still carries its media's name shows the
 * media's localized name (a template clip Claude made over MCP is «Kinetic title» in the engine and
 * «Кинетический титр» here). A clip the creator renamed keeps its own name. The engine is never renamed.
 */
export function clipDisplayName(clip: { name: string }, media: { name: string; kind?: string; motion?: { template?: string } } | null | undefined, tpls: readonly Tpl[] | null): string {
  return media && clip.name === media.name ? mediaName(media, tpls) : clip.name;
}

/** What a template is for, in the creator's language (the engine's own description is English). */
export function templateHint(t: { id: string; description?: string }): string | undefined {
  if (KNOWN.has(t.id)) return m.t(`tpl.${t.id}.desc` as "tpl.kinetic-title.desc");
  return t.description || undefined;
}

/** «Вставить»: the template at the playhead (or at `start` on `trackId` when dropped on a lane). */
export async function insertTemplate(t: Tpl, at?: { start: number; trackId?: string }): Promise<boolean> {
  if (t.id === "captions") return generateCaptions();
  const r = await rpc<{ media?: { name: string } }>("motion.fromTemplate", {
    template: t.id,
    // the media, the clip and the Inspector carry the name the creator saw on the card, in their language
    name: templateName(t),
    start: at ? at.start : getState().playhead,
    ...(at?.trackId ? { trackId: at.trackId } : {}),
    preview: false,
  });
  if (r) toast(m.t("cg.inserted", { name: templateName(t) }), "claude");
  return !!r;
}

export async function generateCaptions(): Promise<boolean> {
  const r = await rpc<{ phrases: number }>("captions.generate", { style: "motion" });
  if (r) toast(m.t("cg.captionsDone", { n: r.phrases || 0 }), "claude");
  return !!r;
}

// ───────────── drag a template card onto the timeline ─────────────
// The card carries TEMPLATE_MIME plus "template:<id>" as media (so the lanes show their drop ghost).
// A drop on a lane is the timeline's own (Timeline.onLaneDrop: snapped, on that track); this capture
// listener only catches drops elsewhere on the timeline island or on the viewer (at the playhead).

export const TEMPLATE_MIME = "application/x-gargona-template";
let dragging: Tpl | null = null;

function onDropCapture(e: DragEvent) {
  const t = dragging;
  dragging = null;
  document.removeEventListener("drop", onDropCapture, true);
  if (!t || !(e.target instanceof Element)) return;
  const lane = e.target.closest<HTMLElement>(".tl-lane[data-track-id], [data-region='timeline'] [data-lane][data-track-id]");
  const inTimeline = e.target.closest(".timeline, [data-region='timeline']");
  const inViewer = e.target.closest("[data-region='viewer'], .preview");
  if (lane || (!inTimeline && !inViewer)) return;
  e.preventDefault();
  e.stopPropagation();
  void insertTemplate(t);
}

export function startTemplateDrag(e: React.DragEvent, t: Tpl) {
  dragging = t;
  e.dataTransfer.setData(TEMPLATE_MIME, t.id);
  e.dataTransfer.setData("application/x-gargona-media", `template:${t.id}`);
  e.dataTransfer.setData("text/plain", templateName(t));
  e.dataTransfer.effectAllowed = "copy";
  document.addEventListener("drop", onDropCapture, true);
}

export function endTemplateDrag() {
  // dragend fires after drop: the listener has already run (or the drag was cancelled)
  window.setTimeout(() => {
    dragging = null;
    document.removeEventListener("drop", onDropCapture, true);
  }, 0);
}
