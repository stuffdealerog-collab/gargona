// Shared data model for Gargona. Used by the engine (main process), the UI and the MCP bridge.

export type ID = string;

/** Version of the project file format written by this build (absent in a file = 1). */
export const PROJECT_SCHEMA = 2;

/**
 * Asset layer (project schema 2, E2.1). Frozen on 01.11.2026; after that only stream 3 changes it,
 * and only by adding optional fields.
 *
 *   Project.schema     2. Files without it (schema 1) are migrated when they are opened.
 *   Project.assets     one record per file the project uses: media, motion compositions, reference
 *                      files and contact sheets, the brand logo, files compositions load.
 *   *.assetId          the asset behind a path field: MediaItem.assetId (path), Reference.assetId
 *                      (path), Reference.sheetAssetIds (sheets, same order), Reference.analysisAssetId
 *                      (analysisPath), Brand.logoAssetId (logoPath), Brand.styleDna[].assetId (path).
 *                      The path fields stay: older versions and the UI read them, and the resolver
 *                      rewrites them from the asset whenever a file is found somewhere else.
 *   compositions       name files as gargona://asset/<assetId>[/<file name>], never by absolute path.
 *
 * An asset is referenced while any field above, a composition's HTML or params, or an undo step names
 * it (src/engine/assets.ts refScan). Unreferenced records are dropped when a project is opened (never
 * while a composition's HTML cannot be read); unreferenced managed files are deleted only by
 * assets.gc { files: true }. A file written by a newer schema keeps its number when saved.
 */
export interface Asset {
  /** "as_" + 16 hex. Never changes; duplicated projects keep it. */
  id: ID;
  /** File name when the asset was added (display, relink by name). */
  name: string;
  /** Last known absolute path on this machine: a cache the resolver keeps fresh. */
  path?: string;
  /** Path relative to the project file's folder ("/" separators) when the file is inside it. */
  rel?: string;
  /** Other places the same content was seen (de-duplicated imports), tried when `path` is gone. */
  alt?: string[];
  /**
   * Gargona itself wrote the file (a composition version, a URL download, an FFmpeg output, a migrated
   * composition). Set where Gargona writes, never inferred from the folder: a file the creator put into
   * <name>.assets is still theirs. assets.gc { files } deletes only managed files inside the asset folder.
   */
  managed?: boolean;
  /**
   * "c1:" + 32 hex: SHA-256 of the size and 16 samples of 64 KiB (the whole file up to 1 MiB). The
   * de-duplication key. `size` and `mtimeMs` are the file's when it was taken.
   */
  contentId?: string;
  size?: number;
  mtimeMs?: number;
  /** http(s) address a downloaded file came from. */
  sourceUrl?: string;
  addedAt: number;
}

export interface MediaItem {
  id: ID;
  /** The asset holding the file (always set once the engine has seen the item). */
  assetId?: ID;
  /** Local path of the file (the asset's resolved path). */
  path: string;
  name: string;
  duration: number; // seconds
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  codec?: string;
  sizeBytes?: number;
  /** av: audio/video file; image: still picture; motion: HTML motion composition (path = .html). */
  kind?: "av" | "image" | "motion";
  motion?: MotionInfo;
}

export interface MotionInfo {
  transparent: boolean;
  params: Record<string, any>;
  version: number;
  template?: string;
  background?: string;
}

/** Per-media analysis data kept outside the project document (large, regenerable). */
export interface MediaAnalysis {
  thumbnail?: string; // file path (jpg)
  filmstrip?: { dir: string; step: number; count: number; ext: string };
  waveform?: number[]; // peaks 0..1
  waveformRate?: number; // samples per second of `waveform`
  silences?: SilenceRange[];
  silenceKey?: string; // detection parameters the cached silences were computed with
  scenes?: number[];
  transcript?: Transcript;
  beats?: BeatAnalysis;
}

/** Musical structure of an audio file (source-time seconds). */
export interface BeatAnalysis {
  bpm: number;
  beats: number[];
  downbeats: number[];
  /** Big energy changes (drops, breakdowns), snapped to downbeats. */
  sections: { time: number; kind: "rise" | "fall"; strength: number }[];
  /** Loudness envelope, 2 values per second, 0..1. */
  energy: number[];
  duration: number;
}

export interface TranscriptWord {
  start: number;
  end: number;
  word: string;
  p?: number;
  /** The creator (or Claude) corrected this word with media.transcriptEdit; `heard` is what the model wrote. */
  edited?: boolean;
  heard?: string;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words: TranscriptWord[];
}

export interface Transcript {
  language: string;
  language_probability?: number;
  /** Language the user asked for ("" / undefined = auto-detected). */
  requestedLanguage?: string;
  model: string;
  device: string;
  duration: number;
  segments: TranscriptSegment[];
}

export interface SilenceRange {
  start: number;
  end: number;
}

export type EffectType =
  | "eq"
  | "blur"
  | "sharpen"
  | "vignette"
  | "hue"
  | "grayscale"
  | "sepia"
  | "zoom"
  | "flip"
  | "rotate"
  | "kenburns";

export interface Effect {
  id: ID;
  type: EffectType;
  params: Record<string, number>;
}

export interface TextStyle {
  fontSize: number; // px at project resolution
  color: string; // e.g. "#ffffff"
  x: number; // 0..1 (center of text box)
  y: number; // 0..1
  box: boolean;
  boxColor: string; // e.g. "#000000aa"
  bold: boolean;
}

export type ClipKind = "video" | "audio" | "text";

export interface Clip {
  id: ID;
  kind: ClipKind;
  name: string;
  mediaId?: ID;
  start: number; // timeline seconds
  duration: number; // timeline seconds (after speed)
  inPoint: number; // source seconds
  speed: number; // 1 = normal
  volume: number; // 0..2
  fadeIn: number; // seconds
  fadeOut: number;
  effects: Effect[];
  text?: { content: string; style: TextStyle };
  /**
   * Who generated the clip: "storyboard" (storyboard.assemble) or "captions" (captions.generate).
   * Pieces of a split clip keep it, so re-assembling or regenerating replaces every piece and never
   * touches clips the creator placed by hand.
   */
  origin?: "storyboard" | "captions";
}

export type TrackKind = "video" | "audio" | "text";

export interface Track {
  id: ID;
  kind: TrackKind;
  name: string;
  muted: boolean;
  locked: boolean;
  clips: Clip[];
  /** Music/ambience track: automatically ducked under every other audible track on export. */
  duck?: boolean;
  /**
   * "captions": the track captions.generate made for subtitles. Overlays placed without a track never
   * land on it, so regenerating captions cannot remove titles or lower thirds.
   */
  role?: "captions";
}

export interface Marker {
  id: ID;
  time: number;
  label: string;
  color: string;
}

export interface Project {
  id: ID;
  /** File format version (PROJECT_SCHEMA); absent in files written before the asset layer. */
  schema?: number;
  name: string;
  path?: string;
  width: number;
  height: number;
  fps: number;
  media: MediaItem[];
  tracks: Track[]; // video tracks ordered bottom -> top; audio tracks; text tracks
  markers: Marker[];
  modifiedAt: number;
  storyboard?: Storyboard;
  references?: Reference[];
  notes?: ReviewNote[];
  brand?: Brand;
  /** Spoken language of the footage for transcription ("" or absent = auto-detect). */
  speechLanguage?: string;
  /** Every file the project uses (see Asset). */
  assets?: Asset[];
}

export type ShotKind = "footage" | "image" | "video" | "motion" | "3d" | "voice" | "music" | "sfx" | "text";
export type ShotStatus = "planned" | "generating" | "ready" | "placed" | "approved" | "rejected";

export interface Shot {
  id: ID;
  title: string;
  description: string;
  duration: number;
  kind: ShotKind;
  status: ShotStatus;
  head?: string; // which head produces it (e.g. "image", "elevenlabs", "motion", "tripo")
  prompt?: string;
  mediaId?: ID;
  clipId?: ID;
  notes?: string;
}

export interface Storyboard {
  brief: string;
  format?: string; // e.g. "16:9 YouTube", "9:16 Reels"
  shots: Shot[];
  updatedAt: number;
  /**
   * Clips the last storyboard.assemble put on the timeline, plus clips of shots that were replaced
   * or removed since. The next assemble removes all of them, so no orphan placements stay behind.
   */
  placedClipIds?: ID[];
}

export interface Reference {
  id: ID;
  kind: "image" | "video" | "audio" | "model" | "link" | "text" | "file";
  path?: string;
  /** Asset of `path`. */
  assetId?: ID;
  url?: string;
  text?: string;
  role?: string; // style, character, brand, music, layout, motion, script, style-dna, research, idea...
  note?: string;
  addedBy: "user" | "claude";
  addedAt: number;
  // Written by the research head (S6 "eyes"); all optional.
  title?: string;
  key?: string;
  platform?: "youtube" | "telegram" | "web" | "research" | "idea";
  externalId?: string;
  analysisPath?: string;
  /** Asset of `analysisPath`. */
  analysisAssetId?: ID;
  styleDnaId?: string;
  sheets?: string[];
  /** Assets of `sheets`, same order. */
  sheetAssetIds?: ID[];
  research?: { kind?: string; topic?: string; findings?: { claim: string; evidence?: string; url?: string; confidence?: number | string }[]; facts?: Record<string, unknown>; summary?: string };
  idea?: Record<string, unknown>;
  updatedAt?: number;
}

export interface ReviewNote {
  id: ID;
  time: number; // timeline seconds
  region?: { x: number; y: number; w: number; h: number }; // normalized 0..1 on the frame
  text: string;
  author: "user" | "claude";
  status: "open" | "resolved";
  reply?: string;
  createdAt: number;
}

export interface Brand {
  name?: string;
  colors?: string[];
  fonts?: string[];
  logoPath?: string;
  /** Asset of `logoPath`. */
  logoAssetId?: ID;
  voice?: string;
  notes?: string;
  /** Style DNA profiles studied by the research head (channel / video style the project follows). */
  styleDna?: { id: string; source: string; path: string; assetId?: ID; summary?: string; updatedAt: number }[];
}

export interface ExportPreset {
  id: string;
  label: string;
  description: string;
}

export interface ExportJob {
  id: ID;
  outputPath: string;
  preset: string;
  status: "running" | "done" | "error" | "cancelled";
  /** While running: "preparing" (motion clips are being rendered) or "rendering" (FFmpeg encodes). */
  phase?: "preparing" | "rendering";
  progress: number; // 0..1
  fps?: number;
  speed?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  durationSeconds: number;
}

export interface ActivityEntry {
  id: ID;
  at: number;
  source: "ui" | "claude" | "system";
  client?: string;
  method: string;
  summary: string;
  ok: boolean;
  /**
   * What the command acted on. For commands that create a clip (timeline.addClip, addText, motion.*,
   * captions.generate...) clipId is the new clip; trackId is then the track it landed on.
   */
  target?: { clipId?: string; trackId?: string; mediaId?: string };
  /** True when the command put a step on the undo stack (history.undo reverts it). Absent otherwise. */
  undoable?: boolean;
  // DESIGN §6.4 (S5) presence fields. The engine fills clipIds, time, times and planStep when it knows
  // them; the others are derived by the renderer's presentation layer.
  verb?: "look" | "strike" | "move" | "trim" | "ink" | "remove" | "tune" | "fork" | "listen" | "read" | "wait" | "export" | "undo";
  /** Every clip the command named or created (a split lists both halves). */
  clipIds?: string[];
  /** Seconds: cut point, look time, playhead target, marker or note time. */
  time?: number;
  /** Batched times (looked-at frames). */
  times?: number[];
  from?: { trackId: string; start: number; end: number };
  to?: { trackId: string; start: number; end: number };
  /** Inspector field key for "tune". */
  field?: string;
  /** Head id for "fork" / approval. */
  head?: string;
  jobId?: string;
  progress?: number;
  stepLabel?: string;
  /** Step of a plan the caller is running (passed in the command params as planStep). */
  planStep?: { index: number; total: number };
}

export interface PlaybackState {
  time: number;
  playing: boolean;
}

export interface BridgeInfo {
  port: number;
  token: string;
  pid: number;
  appRoot: string;
  electron: string;
  startedAt: number;
}

export const EFFECT_CATALOG: Record<EffectType, { label: string; params: Record<string, { min: number; max: number; default: number; step?: number }> }> = {
  eq: {
    label: "Color (brightness/contrast/saturation)",
    params: {
      brightness: { min: -1, max: 1, default: 0, step: 0.01 },
      contrast: { min: 0, max: 3, default: 1, step: 0.01 },
      saturation: { min: 0, max: 3, default: 1, step: 0.01 },
      gamma: { min: 0.1, max: 3, default: 1, step: 0.01 },
    },
  },
  blur: { label: "Blur", params: { sigma: { min: 0, max: 50, default: 5, step: 0.5 } } },
  sharpen: { label: "Sharpen", params: { amount: { min: 0, max: 3, default: 1, step: 0.05 } } },
  vignette: { label: "Vignette", params: { strength: { min: 0, max: 1, default: 0.5, step: 0.01 } } },
  hue: { label: "Hue shift", params: { degrees: { min: -180, max: 180, default: 0, step: 1 } } },
  grayscale: { label: "Black & white", params: {} },
  sepia: { label: "Sepia", params: {} },
  zoom: { label: "Zoom (crop)", params: { factor: { min: 1, max: 4, default: 1.2, step: 0.01 }, x: { min: 0, max: 1, default: 0.5, step: 0.01 }, y: { min: 0, max: 1, default: 0.5, step: 0.01 } } },
  flip: { label: "Flip", params: { horizontal: { min: 0, max: 1, default: 1, step: 1 }, vertical: { min: 0, max: 1, default: 0, step: 1 } } },
  rotate: { label: "Rotate", params: { degrees: { min: -180, max: 180, default: 90, step: 1 } } },
  kenburns: { label: "Ken Burns (slow zoom & pan)", params: { zoomFrom: { min: 1, max: 3, default: 1, step: 0.01 }, zoomTo: { min: 1, max: 3, default: 1.25, step: 0.01 }, x: { min: 0, max: 1, default: 0.5, step: 0.01 }, y: { min: 0, max: 1, default: 0.5, step: 0.01 } } },
};

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: "youtube", label: "YouTube 1080p (H.264, high quality)", description: "libx264 crf 18, AAC 192k" },
  { id: "fast", label: "Fast draft 720p (H.264)", description: "libx264 ultrafast crf 24, scaled down to 720p (short side)" },
  { id: "hevc", label: "HEVC (small file)", description: "libx265 crf 24" },
  { id: "nvenc", label: "NVIDIA GPU (H.264 NVENC)", description: "h264_nvenc, fastest on NVIDIA" },
  { id: "social", label: "Social vertical 1080x1920", description: "libx264 crf 20, scaled to 9:16" },
  { id: "telegram", label: "Telegram (H.264, under 2 GB)", description: "libx264 crf 21 with a bitrate cap computed from the length, so the file stays under Telegram's 2 GB limit" },
];

/** Telegram's upload limit for regular accounts. */
export const TELEGRAM_MAX_BYTES = 2 * 1024 ** 3;

/**
 * Video bitrate cap (kbit/s) that keeps an export of `durationSec` under `maxBytes` with AAC at
 * `audioKbps` and a 5 % container margin. Never above 12 Mbit/s (plenty for 1080p at crf 21), never
 * below 300 kbit/s.
 */
export function cappedVideoKbps(durationSec: number, maxBytes = TELEGRAM_MAX_BYTES, audioKbps = 192): number {
  const d = typeof durationSec === "number" && isFinite(durationSec) && durationSec > 0 ? durationSec : 1;
  const budget = Math.floor((maxBytes * 8 * 0.95) / d / 1000) - audioKbps;
  return Math.max(300, Math.min(12000, budget));
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontSize: 72,
  color: "#ffffff",
  x: 0.5,
  y: 0.85,
  box: true,
  boxColor: "#00000088",
  bold: true,
};

/** Even pixel size for H.264/yuv420p output (odd sizes make libx264 fail), within sane bounds. */
export function evenSize(v: number, fallback: number): number {
  const n = typeof v === "number" && isFinite(v) && v > 0 ? v : fallback;
  return Math.min(8192, Math.max(16, Math.round(n / 2) * 2));
}
