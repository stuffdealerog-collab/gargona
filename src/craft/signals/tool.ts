/**
 * «Взгляд мастера» for Claude (MCP) and the timeline: one entry point the app wires up (plan 18 E1.2,
 * sprint 2 of stream 4). Registration is stream 1's: an RPC handler `craft.review` in the engine and the
 * MCP tool `craft_review` built from CRAFT_REVIEW_TOOL / craftReviewShape(z); this module does the work.
 *
 *   target "media"     one media item of the project (its origin from the decision log, its transcript)
 *   target "timeline"  every video and audio clip's media, placed in timeline time, plus — when the host
 *                      passes a render of the timeline — the cuts between clips (clicks, voice levels,
 *                      cuts against the beat); findings name their clip ids
 *   target "file"      a file the host's path policy allows (never any path an MCP caller names): an
 *                      absolute path, resolved through links (realpath) before the policy sees it, and the
 *                      same resolved path is what gets read
 *
 * Origin: the decision log decides (originOf); a caller's `origin` only fills in for a media item or a
 * file the log does not know, and never for target "timeline" (one value cannot describe every clip).
 *
 * The project types here are the parts of src/shared/types.ts the review reads (kept structural, so the
 * craft module builds on its own).
 */
import fs from "node:fs";
import path from "node:path";
import type { Origin } from "../core/codes.js";
import { findingsToNotes, mergeReports, reportText, type ReportPart } from "../core/merge.js";
import { noteDrafts, type CraftNoteDraft } from "../core/panel.js";
import { finalizeReport, newReport, type CraftReport } from "../core/report.js";
import { ReportBuilder } from "../core/review.js";
import { aspectMismatch, targetPlatform } from "../core/formats.js";
import { reviewMedia } from "./review.js";
import type { Tools } from "./media.js";

export interface MediaLike {
  id: string;
  path: string;
  name?: string;
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  hasVideo?: boolean;
  hasAudio?: boolean;
  kind?: "av" | "image" | "motion";
}
export interface ClipLike {
  id: string;
  kind: "video" | "audio" | "text";
  mediaId?: string;
  start: number;
  duration: number;
  inPoint: number;
  speed: number;
}
export interface TrackLike {
  id: string;
  kind: "video" | "audio" | "text";
  muted?: boolean;
  clips: ClipLike[];
}
export interface ProjectLike {
  width: number;
  height: number;
  fps: number;
  media: MediaLike[];
  tracks: TrackLike[];
}
/** The analysis the engine keeps per media (MediaAnalysis): the transcript and the beats, source seconds. */
export interface AnalysisLike {
  transcript?: { segments: Array<{ start: number; end: number }> } | null;
  beats?: { beats: number[] } | null;
}

export interface CraftReviewDeps extends Tools {
  project?: ProjectLike | null;
  analysis?: (mediaId: string) => AnalysisLike | null | undefined;
  /** Origin of a media item from the decision log (E2.2). Default: motion compositions are "motion", the rest unknown. */
  originOf?: (media: MediaLike) => Origin | null;
  /**
   * The host's path policy for target "file" (project folder, workspace). It gets the real absolute path
   * (links resolved), the one that is then read; containment is best checked with `within(dir, file)`.
   * Without it, file reviews are refused.
   */
  allowPath?: (file: string) => boolean;
  /** A rendered file of the whole timeline (export preview), for the checks that need the cuts. */
  renderTimeline?: () => Promise<string | null>;
  createdAt?: string;
}

export interface CraftReviewArgs {
  target?: "media" | "timeline" | "file";
  mediaId?: string;
  path?: string;
  origin?: Origin | null;
  mode?: "defects-only" | "full";
  /**
   * Where the video goes (shorts, reels, tiktok, youtube): the frame of a file or of the project (its render
   * when the host renders one) is checked against the platform's format (К10 aspect-mismatch). Not for a
   * single media item: a source clip is reframed in the edit.
   */
  platform?: string | null;
}

export interface CraftReviewResult {
  report: CraftReport;
  /** A few lines for Claude (gate, findings with time, clip and fix). */
  text: string;
  /** Notes to pin on frames (timeline seconds), most severe first. */
  notes: ReturnType<typeof findingsToNotes>;
  /**
   * The same notes with the link to their finding (E1.4, core/panel.ts): what notes.add stores so that a
   * re-check can resolve a fixed note (syncNotes) and the «Брак» panel can find a finding's note.
   */
  drafts: CraftNoteDraft[];
}

const ORIGINS = ["generated", "tts", "live", "imported", "motion"] as const;

/** The MCP tool, as plain JSON Schema (for any MCP SDK). */
export const CRAFT_REVIEW_TOOL = {
  name: "craft_review",
  description:
    "Check footage for objective defects with Gargona's craft judge «Взгляд мастера» (deterministic signals, no model call, free): black or frozen frames, flashes, clipping and true peak, loudness jumps, voice level between clips, clicks at cuts, digital silence, black bars (whole clip or one shot), soft upscale, frame-rate judder, cuts against the beat, banding, strobing of fast motion; with a platform, the frame against its full-screen format. target=media (one media item), timeline (every clip, findings in timeline seconds with clip ids) or file (inside the project). Findings carry a measurement, why it matters and a fix; «critical» means the video is not ready. Fix what is a defect; ask the creator about questions (they may be intended).",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", enum: ["media", "timeline", "file"], description: "What to check (default: timeline when no mediaId or path is given)" },
      mediaId: { type: "string", description: "Media item for target=media" },
      path: { type: "string", description: "Absolute path of a file inside the project for target=file" },
      origin: { type: "string", enum: [...ORIGINS], description: "Where the material comes from, used only when the project's decision log does not know it (generated, tts, live, imported, motion); ignored for target=timeline" },
      mode: { type: "string", enum: ["defects-only", "full"], description: "defects-only (default) or full" },
      platform: { type: "string", enum: ["shorts", "reels", "tiktok", "youtube"], description: "Where the video goes: checks the frame of the timeline or file against the platform's full-screen format (9:16 for shorts, reels, tiktok; 16:9 for youtube). Not used for target=media" },
    },
    additionalProperties: false,
  },
} as const;

/** The same input as a zod shape for McpServer.registerTool (zod comes from the caller). */
export function craftReviewShape(z: any): Record<string, unknown> {
  return {
    target: z.enum(["media", "timeline", "file"]).optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.target.description),
    mediaId: z.string().optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.mediaId.description),
    path: z.string().optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.path.description),
    origin: z.enum([...ORIGINS]).optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.origin.description),
    mode: z.enum(["defects-only", "full"]).optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.mode.description),
    platform: z.enum(["shorts", "reels", "tiktok", "youtube"]).optional().describe(CRAFT_REVIEW_TOOL.inputSchema.properties.platform.description),
  };
}

const defaultOrigin = (m: MediaLike): Origin | null => (m.kind === "motion" ? "motion" : null);

/**
 * Is `file` inside `dir`? Both resolved through links (realpath) and compared by path segments, so
 * "C:\proj-evil\x.mp4" is not inside "C:\proj" and a junction out of the folder does not count. A path
 * that does not exist is not inside anything.
 */
export function within(dir: string, file: string): boolean {
  let d: string;
  let f: string;
  try {
    d = fs.realpathSync.native(path.resolve(dir));
    f = fs.realpathSync.native(path.resolve(file));
  } catch {
    return false;
  }
  const rel = path.relative(d, f);
  return !!rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

/** The path a file review reads: absolute, existing, links resolved (MCP callers name paths; policy and read must agree). */
function realFile(p: string): string {
  if (!path.isAbsolute(p)) throw new Error("craft_review: target=file needs an absolute path");
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    throw new Error("craft_review: no such file");
  }
}
const voiceOf = (a: AnalysisLike | null | undefined): Array<[number, number]> | null => (a?.transcript?.segments?.length ? a.transcript.segments.map((s) => [s.start, s.end] as [number, number]) : null);

export async function runCraftReview(args: CraftReviewArgs, deps: CraftReviewDeps): Promise<CraftReviewResult> {
  const target = args.target ?? (args.mediaId ? "media" : args.path ? "file" : "timeline");
  const tools: Tools = { ffmpeg: deps.ffmpeg, ffprobe: deps.ffprobe, signal: deps.signal };
  let report: CraftReport;
  if (target === "file") {
    if (!args.path) throw new Error("craft_review: target=file needs a path");
    if (!deps.allowPath) throw new Error("craft_review: this file is outside the project (only project files are reviewed)");
    const abs = realFile(args.path);
    if (!deps.allowPath(abs)) throw new Error("craft_review: this file is outside the project (only project files are reviewed)");
    report = await reviewMedia(abs, { ...tools, origin: args.origin ?? null, platform: args.platform ?? null, createdAt: deps.createdAt });
  } else if (target === "media") {
    const m = deps.project?.media.find((x) => x.id === args.mediaId);
    if (!m) throw new Error(`craft_review: no media ${args.mediaId} in the project`);
    report = await reviewMediaItem(m, args, deps, tools);
  } else {
    report = await reviewTimeline(args, deps, tools);
  }
  return { report, text: reportText(report), notes: findingsToNotes(report), drafts: noteDrafts(report) };
}

async function reviewMediaItem(m: MediaLike, args: CraftReviewArgs, deps: CraftReviewDeps, tools: Tools): Promise<CraftReport> {
  if (m.kind === "motion") {
    // a composition is reviewed through its animation map (motion head), not as a file
    const r = newReport({ kind: "motion", id: m.id, path: m.path, duration: m.duration }, { createdAt: deps.createdAt, mode: args.mode ?? "defects-only", provenanceKnown: true });
    r.skipped.push({ code: "M8.text-outside-frame", reason: "no-input", note: "композиция проверяется по карте анимаций (gargona.animMap → reviewAnimMap)" });
    return finalizeReport(r);
  }
  const a = deps.analysis?.(m.id);
  // the decision log first; the caller's word only where the log is silent (it may not turn a generation into «live»)
  const origin = (deps.originOf ?? defaultOrigin)(m) ?? args.origin ?? null;
  return reviewMedia(m.path, { ...tools, origin, voice: voiceOf(a), beats: a?.beats?.beats ?? null, createdAt: deps.createdAt, id: `cr-${m.id}` });
}

/**
 * The timeline: each media once (in its own origin), placed under every clip that uses it; the render
 * (when the host has one) for what lives between clips. Cuts are the clip boundaries inside a track.
 */
export async function reviewTimeline(args: CraftReviewArgs, deps: CraftReviewDeps, tools: Tools = {}): Promise<CraftReport> {
  const p = deps.project;
  if (!p) throw new Error("craft_review: no project open");
  const clips = p.tracks.filter((t) => (t.kind === "video" || t.kind === "audio") && !t.muted).flatMap((t) => t.clips.filter((c) => c.mediaId && c.kind !== "text"));
  const end = Math.max(0, ...p.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  const byMedia = new Map<string, CraftReport>();
  const parts: ReportPart[] = [];
  for (const c of clips) {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (!m) continue;
    let r = byMedia.get(m.id);
    if (!r) {
      try {
        // one origin for the whole timeline cannot be right for every clip: each clip's own (or unknown)
        r = await reviewMediaItem(m, { ...args, origin: null }, deps, tools);
      } catch (e) {
        if (tools.signal?.aborted) throw e;
        r = newReport({ kind: "file", id: m.id, path: m.path }, { createdAt: deps.createdAt });
        r.skipped.push({ code: "D1.black-frames", reason: "error", note: String((e as Error)?.message || e).slice(0, 200) });
        r = finalizeReport(r);
      }
      byMedia.set(m.id, r);
    }
    const speed = c.speed || 1;
    parts.push({ report: r, layer: c.id, place: { start: c.start, duration: c.duration, speed, source: { start: c.inPoint, end: c.inPoint + c.duration * speed } } });
  }
  let rendered = false;
  if (deps.renderTimeline) {
    const file = await deps.renderTimeline();
    if (file) {
      const cuts = cutTimes(p);
      const voice: Array<[number, number]> = [];
      const beats: number[] = [];
      for (const c of clips) {
        const a = deps.analysis?.(c.mediaId!);
        const toTl = (t: number) => c.start + (t - c.inPoint) / (c.speed || 1);
        for (const [s, e] of voiceOf(a) || []) {
          const a0 = Math.max(s, c.inPoint);
          const b0 = Math.min(e, c.inPoint + c.duration * (c.speed || 1));
          if (b0 > a0) voice.push([toTl(a0), toTl(b0)]);
        }
        for (const b of a?.beats?.beats || []) if (b >= c.inPoint && b <= c.inPoint + c.duration * (c.speed || 1)) beats.push(toTl(b));
      }
      // our own edit: cuts are decisions of the project, its sound checks apply in full (origin of an edit: live)
      const r = await reviewMedia(file, { ...tools, origin: "live", cuts, voice: voice.length ? voice : null, beats: beats.length ? beats.sort((x, y) => x - y) : null, platform: args.platform ?? null, createdAt: deps.createdAt, id: "cr-render" });
      parts.push({ report: r, layer: null, place: null });
      rendered = true;
    }
  }
  // К10: without a render, the project's own frame against the platform
  const platform = targetPlatform(args.platform);
  if (platform && !rendered && p.width > 0 && p.height > 0) {
    const b = new ReportBuilder({ kind: "timeline", duration: end, width: p.width, height: p.height, fps: p.fps }, "live", { createdAt: deps.createdAt, id: "cr-format" });
    b.ran("K10.aspect-mismatch");
    const hit = aspectMismatch({ width: p.width, height: p.height }, platform, end);
    if (hit) b.add("K10.aspect-mismatch", [hit]);
    parts.push({ report: b.finish(), layer: null, place: null });
  }
  return mergeReports({ kind: "timeline", duration: end, width: p.width, height: p.height, fps: p.fps }, parts, { createdAt: deps.createdAt, mode: args.mode ?? "defects-only" });
}

/** Cut times of the timeline: where one clip ends and another starts on the same video or audio track. */
export function cutTimes(p: ProjectLike): number[] {
  const out = new Set<number>();
  for (const t of p.tracks) {
    if (t.kind === "text" || t.muted) continue;
    const cs = [...t.clips].filter((c) => c.kind !== "text").sort((a, b) => a.start - b.start);
    for (let i = 1; i < cs.length; i++) {
      const prevEnd = cs[i - 1].start + cs[i - 1].duration;
      if (Math.abs(cs[i].start - prevEnd) <= 1 / Math.max(1, p.fps)) out.add(Math.round(cs[i].start * 1000) / 1000);
    }
  }
  return [...out].sort((a, b) => a - b);
}
