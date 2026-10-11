// ActivityEntry (src/shared/types.ts, incl. the §6.4 S5 additions) → PresenceEvent. Only
// source: "claude" animates the snake (§6.4); UI-originated events never do.
//
//   window.gargona.on("activity", (e) => {
//     const ev = activityToPresence(e, { name: (t) => clipName(t) });
//     if (ev) presence.dispatch(ev);
//   });
import type { PresenceEvent, PresenceTarget, PresenceVerb } from "./types";

/** The fields the adapter reads: today's ActivityEntry plus the optional S5 additions. */
export interface ActivityLike {
  id?: string;
  source?: "ui" | "claude" | "system";
  method: string;
  ok?: boolean;
  target?: { clipId?: string; trackId?: string; mediaId?: string };
  verb?: string;
  clipIds?: string[];
  time?: number;
  times?: number[];
  field?: string;
  head?: string;
  jobId?: string;
  progress?: number;
  /** human label from src/shared/activity-labels.ts («Режу паузы») */
  stepLabel?: string;
  planStep?: { index: number; total: number };
}

/** Engine method → verb (§6.3 "Triggering methods"). */
export const METHOD_VERB: Readonly<Record<string, PresenceVerb>> = {
  "timeline.splitClip": "strike",
  "timeline.splitAll": "strike",
  "timeline.autoCutSilence": "strike",
  "timeline.removeWords": "strike",
  "timeline.moveClip": "move",
  "timeline.trimClip": "trim",
  "timeline.addClip": "ink",
  "timeline.addText": "ink",
  "motion.create": "ink",
  "motion.fromTemplate": "ink",
  "captions.generate": "ink",
  "storyboard.assemble": "ink",
  "timeline.removeClip": "remove",
  "timeline.removeRange": "remove",
  "media.remove": "remove",
  "timeline.setClip": "tune",
  "timeline.addEffect": "tune",
  "timeline.setEffect": "tune",
  "timeline.removeEffect": "tune",
  "timeline.setTrack": "tune",
  "motion.update": "tune",
  "brand.set": "tune",
  "timeline.look": "look",
  "motion.look": "look",
  "notes.look": "look",
  "media.frames": "look",
  "media.transcribe": "listen",
  "media.beats": "listen",
  "research.youtubeWatch": "read",
  "research.youtubeTranscript": "read",
  "research.telegramChannel": "read",
  "research.webRead": "read",
  "research.channelStyle": "read",
  "research.analyzeStyle": "read",
  "media.import": "import",
  "media.importUrl": "import",
  "export.start": "export",
  "history.undo": "undo",
};

const VERBS = new Set<string>(["travel", "look", "strike", "move", "trim", "ink", "remove", "tune", "fork", "listen", "read", "wait", "import", "export", "flinch", "undo", "done"]);

export interface ActivityAdapterOptions {
  /** human name of the target («talk.mp4», «Кинетический титр») — never an id */
  name?: (e: ActivityLike) => string | undefined;
  /** include non-Claude sources (tests, demos) */
  anySource?: boolean;
}

export function activityToPresence(e: ActivityLike, opts: ActivityAdapterOptions = {}): PresenceEvent | null {
  if (!opts.anySource && e.source !== "claude") return null;
  const verb: PresenceVerb | undefined = e.verb && VERBS.has(e.verb) ? (e.verb as PresenceVerb) : METHOD_VERB[e.method];
  if (!verb) return e.ok === false ? { verb: "flinch", id: e.id, label: e.stepLabel, ok: false } : null;
  const t = e.target;
  let target: PresenceTarget | undefined = t?.clipId ? { clipId: t.clipId } : t?.mediaId ? { mediaId: t.mediaId } : t?.trackId ? { trackId: t.trackId } : undefined;
  if (verb === "look") target = { region: "viewer" };
  if (verb === "tune" && e.field) target = { field: e.field };
  if (verb === "export") target = { region: "export" };
  if (verb === "fork" && e.jobId) target = target ?? { jobId: e.jobId };
  if (verb === "read" && !target) target = { region: "brain" };
  return {
    verb,
    id: e.id,
    target,
    clipIds: e.clipIds,
    time: e.time,
    times: e.times,
    headId: e.head,
    jobId: e.jobId,
    progress: e.progress,
    phase: verb === "fork" ? (e.progress === undefined ? "start" : e.progress >= 1 ? "end" : "progress") : undefined,
    label: e.stepLabel,
    planStep: e.planStep,
    ok: e.ok,
    name: opts.name?.(e),
  };
}
