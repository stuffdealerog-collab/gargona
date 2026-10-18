// gaze-core: Idea cards (the ideas pipeline): the card, its clean-up and its rank.
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { clamp, num, str, randomId, GazeError } from "./util";

export interface IdeaCard {
  id?: string;
  title: string;
  angle?: string;
  format?: string;
  audience?: string;
  promise?: string;
  package?: { title?: string; thumbnail?: { subject?: string; text?: string; composition?: string } };
  hooks?: { visual?: string; line?: string; onScreen?: string }[];
  beats?: { t: number; beat: string }[];
  evidence?: { kind: string; url?: string; score?: number; text?: string; id?: string }[];
  styleDna?: string;
  scores?: { demand?: number; gap?: number; fit?: number; novelty?: number; cost?: number };
  status?: "idea" | "chosen" | "scripted" | "storyboarded" | "dropped";
  script?: string;
  notes?: string;
  /** E12.7 / note 16 §6.9: the slop-bait risk of the idea check, the trend card it came from, where it came from. */
  slopRisk?: SlopLevel;
  trendId?: string;
  source?: string;
  /** E12.6: the YouTube id of the video published from this card; the usefulness score counts it. */
  videoId?: string;
  /** The last idea check (idea_check with save): verdict, risk and the reasons behind each score. */
  check?: IdeaCheckStamp;
}

export type SlopLevel = "low" | "medium" | "high";
export interface IdeaCheckStamp {
  version: string;
  at: string;
  verdict: "go" | "rework" | "stop";
  slopRisk: SlopLevel;
  reasons: string[];
  /** Per score: where it came from (author_data, claude, none) and why. */
  scores: Record<string, { source: string; reason: string }>;
}

const SLOP_LEVELS = ["low", "medium", "high"];
const VERDICTS = ["go", "rework", "stop"];
function cleanStamp(c: any): IdeaCheckStamp {
  const scores: IdeaCheckStamp["scores"] = {};
  for (const k of ["demand", "gap", "fit", "novelty", "cost"]) {
    const v = c.scores?.[k];
    if (v && typeof v === "object") scores[k] = { source: str(v.source, 40), reason: str(v.reason, 300) };
  }
  return {
    version: str(c.version || "v0", 20),
    at: str(c.at, 40),
    verdict: VERDICTS.includes(c.verdict) ? c.verdict : "rework",
    slopRisk: SLOP_LEVELS.includes(c.slopRisk) ? c.slopRisk : "medium",
    reasons: (Array.isArray(c.reasons) ? c.reasons : []).slice(0, 8).map((r: any) => str(r, 300)),
    scores,
  };
}

export const IDEA_STATUS = ["idea", "chosen", "scripted", "storyboarded", "dropped"];
export function cleanIdea(x: any, prev?: any, newId: () => string = randomId): any {
  const s = (v: any, n = 500) => (v === undefined || v === null ? undefined : str(v, n));
  const sc = x.scores && typeof x.scores === "object" ? Object.fromEntries(["demand", "gap", "fit", "novelty", "cost"].filter((k) => x.scores[k] !== undefined).map((k) => [k, clamp(num(x.scores[k], 3), 1, 5)])) : undefined;
  const idea = {
    ...(prev || {}),
    ...Object.fromEntries(Object.entries({ title: s(x.title, 160), angle: s(x.angle, 80), format: s(x.format, 80), audience: s(x.audience, 300), promise: s(x.promise, 400), styleDna: s(x.styleDna, 80), script: s(x.script, 20000), notes: s(x.notes, 2000) }).filter(([, v]) => v !== undefined)),
    ...(x.package ? { package: x.package } : {}),
    ...(Array.isArray(x.hooks) ? { hooks: x.hooks.slice(0, 6) } : {}),
    ...(Array.isArray(x.beats) ? { beats: x.beats.filter((b: any) => b && typeof b.beat === "string").map((b: any) => ({ t: num(b.t, 0), beat: str(b.beat, 200) })).slice(0, 40) } : {}),
    ...(Array.isArray(x.evidence) ? { evidence: x.evidence.slice(0, 20) } : {}),
    ...(SLOP_LEVELS.includes(x.slopRisk) ? { slopRisk: x.slopRisk } : {}),
    ...Object.fromEntries(Object.entries({ trendId: s(x.trendId, 80), source: s(x.source, 80), videoId: s(x.videoId, 40) }).filter(([, v]) => v !== undefined)),
    ...(x.check && typeof x.check === "object" ? { check: cleanStamp(x.check) } : {}),
    ...(sc ? { scores: { ...(prev?.scores || {}), ...sc } } : {}),
    status: IDEA_STATUS.includes(x.status) ? x.status : prev?.status || "idea",
  };
  if (!idea.title) throw new GazeError("BAD_IDEA", "every idea needs a title");
  idea.id = prev?.id || (typeof x.id === "string" && x.id ? x.id : newId());
  return idea;
}
export const ideaScore = (i: any) => (i.scores ? num(i.scores.demand, 0) + num(i.scores.gap, 0) + num(i.scores.fit, 0) + num(i.scores.novelty, 0) - num(i.scores.cost, 0) : 0);

/** ideas_list order: a high slop risk goes last (hidden from feeds by default, note 16 §7.4), then the best score first. */
export const compareIdeas = (a: any, b: any) => (a?.slopRisk === "high" ? 1 : 0) - (b?.slopRisk === "high" ? 1 : 0) || ideaScore(b) - ideaScore(a);
