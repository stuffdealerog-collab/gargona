// The studio Узлы (sprint 5a «Спира», part 3; note 15 §4.2): the editor's own commands as Узлы, each landing
// in the project exactly as the same command from the interface would (the edit queue, undo, the provenance
// journal), through SpiraHost.invoke and only the commands in SPIRA_METHODS.
//
//   captions.generate  transcript → captions on the timeline (clips, or an animated composition)   edits
//   motion.template    (text) → a composition from a motion template (motion.templates +
//                      motion.fromTemplate with params), optionally placed on the timeline        edits
//   edit.place         media → clips on the timeline (timeline.addClips, one undo step)            edits
//   edit.removeWords   transcript + words → the words cut out of the speech (timeline.removeWords) edits
//   edit.removeRange   a range (or ranges from another Узел) → cut out (timeline.removeRanges)     edits
//
// All free. Every one but captions.generate (which replaces the captions it made before) edits again when it
// runs again, so a crash in the middle waits for the person (edit_unknown) instead of cutting twice. A
// template's params never carry a file path or an address: a stranger's Спира would make the template copy
// any file of this computer into the project (motion.fromTemplate turns existing paths into assets).
import type { GraphNode, Item, NodeDef } from "./types";
import { ID_RE, hasInput, itemOfMedia, p, pathLike, safeText } from "./kit";

const HEX = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const TEMPLATE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Timeline seconds a Спира names at most (a day). */
const T_MAX = 86_400;
/** Clips one edit.place puts on the timeline at most (timeline.addClips takes 200). */
export const PLACE_MAX = 50;
/** Words one edit.removeWords cuts at most, and ranges one edit.removeRange. */
export const WORDS_MAX = 50;
export const RANGES_MAX = 100;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const TRANSCRIPT = { name: "transcript", type: "data", sub: "transcript", list: true, multi: true } as const;
const AFTER = { name: "after", type: "any", multi: true, optional: true } as const;

/** Paths under a template's params (key path) whose value names a file or an address. */
function pathParams(v: unknown, at: string, depth = 0, out: string[] = []): string[] {
  if (depth > 8 || out.length > 8) return out;
  if (typeof v === "string") {
    if (pathLike(v)) out.push(at);
  } else if (Array.isArray(v)) v.forEach((x, i) => pathParams(x, `${at}[${i}]`, depth + 1, out));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) pathParams(x, at ? `${at}.${k}` : k, depth + 1, out);
  return out;
}

const captionsGenerate: NodeDef = {
  type: "captions.generate",
  version: "1",
  family: "edit",
  label: { ru: "Субтитры", uz: "Subtitrlar", en: "Captions" },
  // captions come from the speech on the timeline: the transcript says it is there (and orders the Узел after EARS)
  inputs: [TRANSCRIPT, AFTER],
  outputs: [
    { name: "captions", type: "timeline", sub: "captions" },
    { name: "motion", type: "video", sub: "motion" },
  ],
  params: {
    /** clips: text clips on a captions track; motion: one animated composition (a motion template). */
    style: { t: "enum", values: ["clips", "motion"], default: "clips" },
    maxWords: { t: "number", min: 1, max: 12, integer: true, default: 3 },
    maxChars: { t: "number", min: 8, max: 80, integer: true, default: 28 },
    uppercase: { t: "boolean", default: false },
    position: { t: "enum", values: ["bottom", "center", "top"], default: "bottom" },
    fontSize: { t: "number", min: 8, max: 400, integer: true },
    color: { t: "string", max: 9, pattern: HEX },
    box: { t: "boolean", default: true },
    boxColor: { t: "string", max: 9, pattern: HEX },
  },
  repeat: "as-is",
  paid: false,
  cacheable: false,
  // a second run replaces the captions the first one made (never the creator's own clips)
  rerunSafe: true,
  main: ["style", "maxWords", "position"],
  async run(ctx) {
    if (!(ctx.inputs.transcript ?? []).length) throw new Error("no transcript came: captions are made from transcribed speech");
    const q = ctx.params;
    const r = await ctx.host.invoke("captions.generate", { style: q.style, maxWords: q.maxWords, maxChars: q.maxChars, uppercase: q.uppercase === true, position: q.position, box: q.box !== false, ...(q.fontSize !== undefined ? { fontSize: q.fontSize } : {}), ...(q.color ? { color: q.color } : {}), ...(q.boxColor ? { boxColor: q.boxColor } : {}) });
    const mediaId = typeof r?.mediaId === "string" ? r.mediaId : undefined;
    const data = { style: typeof r?.style === "string" ? r.style : q.style, phrases: Number(r?.phrases) || 0, trackId: typeof r?.trackId === "string" ? r.trackId : null, ...(mediaId ? { mediaId } : {}), ...(typeof r?.clipId === "string" ? { clipId: r.clipId } : {}) };
    const motion: Item[] = [];
    if (mediaId) {
      const m = await ctx.host.media(mediaId);
      motion.push(m ? itemOfMedia(m) : { kind: "motion", mediaId, name: "Captions" });
    }
    return { outputs: { captions: [{ kind: "timeline", sub: "captions", data }], motion } };
  },
};

const motionTemplate: NodeDef = {
  type: "motion.template",
  version: "1",
  family: "motion",
  label: { ru: "Титр по шаблону", uz: "Shablon boʻyicha titr", en: "Title from a template" },
  inputs: [{ name: "text", type: "text", optional: true }, AFTER],
  outputs: [{ name: "motion", type: "video", sub: "motion" }],
  params: {
    /** The template's id (motion.templates). */
    template: { t: "string", max: 64, min: 1, required: true, pattern: TEMPLATE_ID },
    /** The template's own params (text, colours, numbers): checked against the template before it runs. */
    params: { t: "object", maxBytes: 8 * 1024 },
    /** The template param the text input fills (default "text"). */
    textParam: { t: "string", max: 64, pattern: FIELD, default: "text" },
    name: { t: "string", max: 120, line: true },
    duration: { t: "number", min: 0.2, max: 600 },
    /** Put the composition on the timeline at this time (seconds); place without start: at the playhead. */
    start: { t: "number", min: 0, max: T_MAX },
    place: { t: "boolean", default: false },
  },
  repeat: "param",
  paid: false,
  cacheable: false,
  rerunSafe: false, // a second run makes a second composition (and clip)
  main: ["template", "params", "start"],
  check(node, add) {
    for (const at of pathParams(p(node).params, "")) add(`params.params.${at}`, "template_path", { field: at });
  },
  async run(ctx) {
    const q = ctx.params;
    const list = await ctx.host.invoke("motion.templates", {});
    const templates: any[] = Array.isArray(list) ? list : [];
    const t = templates.find((x) => x && x.id === q.template);
    if (!t) throw new Error(`there is no motion template ${q.template} (templates: ${templates.map((x) => x?.id).filter(Boolean).join(", ").slice(0, 300)})`);
    const given: Record<string, unknown> = isObj(q.params) ? { ...q.params } : {};
    const text = ctx.inputs.text?.[0]?.text;
    if (typeof text === "string" && text.trim()) given[q.textParam || "text"] = safeText(text, 2000, false);
    const known = isObj(t.params) ? Object.keys(t.params) : [];
    const unknown = Object.keys(given).filter((k) => !known.includes(k));
    if (unknown.length) throw new Error(`template ${q.template} has no param ${unknown.join(", ").slice(0, 120)} (params: ${known.join(", ").slice(0, 200)})`);
    const paths = pathParams(given, "");
    if (paths.length) throw new Error(`a Spira passes no file path or address to a template (${paths.join(", ").slice(0, 120)})`);
    const r = await ctx.host.invoke("motion.fromTemplate", { template: q.template, params: given, preview: false, ...(q.name ? { name: q.name } : {}), ...(q.duration !== undefined ? { duration: q.duration } : {}), ...(q.start !== undefined ? { start: q.start } : q.place ? { place: true } : {}) });
    const id = typeof r?.media?.id === "string" ? r.media.id : undefined;
    if (!id) throw new Error(`template ${q.template} made no composition`);
    const m = await ctx.host.media(id);
    const item: Item = m ? itemOfMedia(m) : { kind: "motion", mediaId: id, name: String(r?.media?.name ?? q.template) };
    if (typeof r?.clip?.id === "string") item.data = { clipId: r.clip.id, start: num(r.clip.start) ?? null };
    return { outputs: { motion: [item] } };
  },
};

const editPlace: NodeDef = {
  type: "edit.place",
  version: "1",
  family: "edit",
  label: { ru: "На таймлайн", uz: "Taymlaynga", en: "Onto the timeline" },
  inputs: [{ name: "media", type: "media", list: true, multi: true }, AFTER],
  outputs: [{ name: "timeline", type: "timeline", sub: "clips" }],
  params: {
    /** Where the first clip starts (seconds); the next ones follow it. None: each goes to the end of its track. */
    start: { t: "number", min: 0, max: T_MAX },
    trackId: { t: "string", max: 64, pattern: ID_RE },
    /** Each clip's length (a picture's default is 4 s). */
    duration: { t: "number", min: 0.1, max: 3600 },
    /** Seconds between clips placed from `start`. */
    gap: { t: "number", min: 0, max: 60, default: 0 },
    volume: { t: "number", min: 0, max: 4 },
  },
  repeat: "param",
  paid: false,
  cacheable: false,
  rerunSafe: false, // a second run places the clips twice
  main: ["start", "trackId"],
  async run(ctx) {
    const q = ctx.params;
    const media = ctx.inputs.media ?? [];
    if (!media.length) throw new Error("no media came to place");
    if (media.length > PLACE_MAX) throw new Error(`more than ${PLACE_MAX} clips in one placement (${media.length})`);
    let at: number | undefined = q.start;
    const items: Record<string, unknown>[] = [];
    for (const it of media) {
      if (!it.mediaId) throw new Error("an input to place is not a project medium");
      const m = await ctx.host.media(it.mediaId);
      if (!m) throw new Error(`medium ${it.mediaId} is not in the project`);
      items.push({ mediaId: m.id, ...(at !== undefined ? { start: Math.round(at * 1000) / 1000 } : {}), ...(q.trackId ? { trackId: q.trackId } : {}), ...(q.duration !== undefined ? { duration: q.duration } : {}), ...(q.volume !== undefined ? { volume: q.volume } : {}) });
      if (at !== undefined) at += (q.duration ?? (m.kind === "image" ? 4 : (m.duration ?? 0))) + (q.gap ?? 0);
    }
    const r = await ctx.host.invoke("timeline.addClips", { items });
    const clipIds: string[] = Array.isArray(r?.clipIds) ? r.clipIds.filter((x: unknown) => typeof x === "string") : [];
    return { outputs: { timeline: [{ kind: "timeline", sub: "clips", data: { clipIds, count: clipIds.length } }] } };
  },
};

const editRemoveWords: NodeDef = {
  type: "edit.removeWords",
  version: "1",
  family: "edit",
  label: { ru: "Вырезать слова", uz: "Soʻzlarni qirqish", en: "Cut words" },
  // the cut works on transcribed clips: the transcript says they are (and orders the Узел after EARS)
  inputs: [TRANSCRIPT, { name: "words", type: "text", list: true, multi: true, optional: true }],
  outputs: [{ name: "timeline", type: "timeline", sub: "range" }],
  params: {
    words: { t: "strings", max: WORDS_MAX, itemMax: 40 },
    padding: { t: "number", min: 0, max: 1, default: 0.04 },
    rippleTracks: { t: "enum", values: ["all", "speech"], default: "all" },
    mediaId: { t: "string", max: 64, pattern: ID_RE },
  },
  repeat: "param",
  paid: false,
  cacheable: false,
  rerunSafe: false, // a cut done twice cuts twice: after a crash the person looks first
  main: ["words", "padding"],
  check(node, add) {
    const w = p(node).words;
    if (!(Array.isArray(w) && w.length) && !hasInput(node, "words")) add("params", "needs_one", { fields: "params.words / inputs.words" });
  },
  async run(ctx) {
    const q = ctx.params;
    if (!(ctx.inputs.transcript ?? []).length) throw new Error("no transcript came: words are cut from transcribed speech");
    const raw: string[] = [...(Array.isArray(q.words) ? q.words : [])];
    for (const it of ctx.inputs.words ?? []) if (typeof it.text === "string") raw.push(...it.text.split(/[,\n]/));
    const words = [...new Set(raw.map((w) => safeText(w, 40)).filter(Boolean))];
    if (!words.length) throw new Error("no words to cut");
    if (words.length > WORDS_MAX) throw new Error(`more than ${WORDS_MAX} words in one cut (${words.length})`);
    const r = await ctx.host.invoke("timeline.removeWords", { words, padding: q.padding, rippleTracks: q.rippleTracks, ...(q.mediaId ? { mediaId: q.mediaId } : {}) });
    return { outputs: { timeline: [{ kind: "timeline", sub: "range", data: { words: words.length, occurrences: Number(r?.occurrences) || 0, removedSeconds: Number(r?.removedSeconds) || 0, cuts: Number(r?.cuts) || 0 } }] } };
  },
};

/** The ranges an item carries: {start, end}, {ranges: [...]}, or a list of them. */
function rangesOf(v: unknown, out: { start: number; end: number }[]) {
  if (Array.isArray(v)) for (const x of v.slice(0, RANGES_MAX + 1)) rangesOf(x, out);
  else if (isObj(v)) {
    if (Array.isArray(v.ranges)) rangesOf(v.ranges, out);
    const s = num(v.start);
    const e = num(v.end);
    if (s !== undefined && e !== undefined && e > s && s >= 0 && e <= T_MAX) out.push({ start: s, end: e });
  }
}

const editRemoveRange: NodeDef = {
  type: "edit.removeRange",
  version: "1",
  family: "edit",
  label: { ru: "Вырезать отрезок", uz: "Boʻlakni qirqish", en: "Cut a range" },
  inputs: [{ name: "ranges", type: "data", list: true, multi: true, optional: true }, AFTER],
  outputs: [{ name: "timeline", type: "timeline", sub: "range" }],
  params: {
    start: { t: "number", min: 0, max: T_MAX },
    end: { t: "number", min: 0, max: T_MAX },
    trackId: { t: "string", max: 64, pattern: ID_RE },
    rippleTracks: { t: "enum", values: ["all", "speech"], default: "all" },
  },
  repeat: "param",
  paid: false,
  cacheable: false,
  rerunSafe: false,
  main: ["start", "end"],
  check(node: GraphNode, add) {
    const q = p(node);
    const s = num(q.start);
    const e = num(q.end);
    if ((s === undefined) !== (e === undefined)) add("params", "needs_one", { fields: "params.start + params.end" });
    else if (s === undefined && !hasInput(node, "ranges")) add("params", "needs_one", { fields: "params.start + params.end / inputs.ranges" });
    else if (s !== undefined && e !== undefined && e <= s) add("params.end", "range_order", {});
  },
  async run(ctx) {
    const q = ctx.params;
    const ranges: { start: number; end: number }[] = [];
    if (q.start !== undefined && q.end !== undefined) rangesOf({ start: q.start, end: q.end }, ranges);
    for (const it of ctx.inputs.ranges ?? []) rangesOf(it.data, ranges);
    if (!ranges.length) throw new Error("no range to cut");
    if (ranges.length > RANGES_MAX) throw new Error(`more than ${RANGES_MAX} ranges in one cut (${ranges.length})`);
    const r = await ctx.host.invoke("timeline.removeRanges", { ranges, rippleTracks: q.rippleTracks, ...(q.trackId ? { trackIds: [q.trackId] } : {}) });
    return { outputs: { timeline: [{ kind: "timeline", sub: "range", data: { ranges: ranges.length, cuts: Number(r?.cuts) || 0, removedSeconds: Number(r?.removedSeconds) || 0 } }] } };
  },
};

export const STUDIO_DEFS: readonly NodeDef[] = [captionsGenerate, motionTemplate, editPlace, editRemoveWords, editRemoveRange];
