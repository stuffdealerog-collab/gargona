// Shared data model for Gargona. Used by the engine (main process), the UI and the MCP bridge.

export type ID = string;

/** Version of the project file format written by this build (absent in a file = 1). */
export const PROJECT_SCHEMA = 2;

/**
 * Project schema 2 is FROZEN on 01.11.2026 (plan 18, E2.1). The full field list, the validator and
 * the change log live in src/engine/schema.ts; test/provenance-schema.mjs fails when this file and
 * that description drift apart. After the freeze only stream 3 («Данные») changes the schema:
 *   - an optional field may be added as a revision of schema 2 (SCHEMA_CHANGES in schema.ts names
 *     it and how older files read without it);
 *   - anything else (a rename, a removal, a new required field, a changed type or meaning) bumps
 *     PROJECT_SCHEMA and ships a migration (MIGRATIONS in schema.ts) that normalizeProject runs.
 *
 * Schema 2 holds the asset layer (E2.1), the generation passport MediaItem.gen (E2.2), the value
 * sources Clip.src (E2.3); revision 2.1 adds the work mode Project.mode and the Fast run Project.fast
 * (E10.1); revision 2.2 adds the «Брак» panel's data (E1.4: ReviewNote.craft and resolvedBy, the
 * «Это намеренно» marks Project.craftMarks and Brand.craftMarks, the feedback log Project.craftFeedback),
 * Clip.splitOf (the clip a split or a cut took this part from) and FastRun.references (the links of a
 * Fast request). The provenance journal (E2.2) is not part of the document: it is an append-only file
 * next to it (<name>.assets/provenance.jsonl, see ProvenanceEntry).
 */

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
  /**
   * Generation passport (E2.2): how the file came to be. Written when the media enters the project
   * (every import and composition gets one), never inferred later; media older than E2.2 has none.
   */
  gen?: GenPassport;
}

/**
 * How a medium came to be (E2.2 passport, E2.3 clip origin). The vocabulary is the judge's (src/craft
 * Origin, note 17 §4.3) plus "derived":
 *   live       the creator's own shooting or recording. Only the creator marks it (a statement about
 *              rights, like E2.6's source): Claude cannot write it.
 *   generated  made by a generative model: picture, video, music, sound, a 3D render.
 *   tts        synthesized speech: TTS, a cloned or designed voice, dubbing.
 *   imported   a file from outside (disk, URL, Hub, bot) whose making is unknown. Unknown origin is
 *              judged as imported (decision 140).
 *   motion     a Gargona motion composition (code written by Claude, the creator or a template).
 *   derived    made by Gargona from other assets (an FFmpeg output, an export brought back in).
 */
export type MediaOrigin = "live" | "generated" | "tts" | "imported" | "motion" | "derived";

/**
 * Licence of a generated or connector asset as it was when the file was made (note 26 §8.5). It never
 * follows later changes: a file made on a free tariff stays non-commercial after an upgrade, and turning
 * a connector off does not change it. Only the creator can correct it afterwards (media.setPassport).
 */
export interface PassportLicense {
  /** Short id: an SPDX id ("CC0-1.0", "CC-BY-4.0") or a tariff licence ("elevenlabs-free"). */
  id?: string;
  /** Human name of the licence or plan. */
  name?: string;
  /** The person's tariff at the service when the file was made ("ElevenLabs Free", "Creator"). */
  tariff?: string;
  /** false: the file must not be used commercially (export warns before rendering). */
  commercial?: boolean;
  /** Credit line the publication must carry (author and licence, "elevenlabs.io" in the title...). */
  attribution?: string;
  /** Other duties (no use as generative input — NoAI, keep the service's User-Agent...). */
  obligations?: string[];
  /** Where the licence text is. */
  url?: string;
}

/** Price of a generation: dollars, Gargona credits, or the service's own units as text. */
export interface GenCost {
  usd?: number;
  credits?: number;
  native?: string;
}

/**
 * Generation passport of a medium (E2.2 v0; note 15 §6 «паспорт медиа», note 26 §8.5). Who and what made
 * the file, with which model, prompt, seed, price and licence. Kept in the project with the medium; the
 * public part (no prompt, no price) goes into exported PNG and MP4 files as a FilePassport.
 */
export interface GenPassport {
  v: 1;
  origin: MediaOrigin;
  /** Who brought the file in: the creator in the UI, Claude, or Gargona itself (the cloud head, a migration). */
  by: "user" | "claude" | "system";
  /** When the passport was written (ms); 0 when unknown (a file that did not say). */
  at: number;
  /** Gargona head that made it: "cloud", "motion", "edit", or a connected MCP server ("elevenlabs"). */
  head?: string;
  /** Connector of the catalog the call went through (note 26), when there is one. */
  connector?: string;
  /** Tool or command that produced the file ("text_to_speech", "motion.create", "tools.ffmpeg"). */
  tool?: string;
  /** Provider that ran the model ("fal", "google", "runpod", "openai"). */
  provider?: string;
  model?: string;
  modelVersion?: string;
  /** The model asked for when Gargona ran another one (region routing, note 23 §2.5 (д)). */
  substitutedFor?: string;
  prompt?: string;
  negativePrompt?: string;
  seed?: number | string;
  /** Other generation settings that matter for a repeat (duration, aspect, voice id, steps...). */
  params?: Record<string, string | number | boolean>;
  cost?: GenCost;
  license?: PassportLicense;
  /** Assets the generation took as input (reference images, a source video, the clips of a render). */
  inputs?: ID[];
  /** Cloud job or connector call id. */
  job?: string;
  /** http(s) address the file was downloaded from. */
  sourceUrl?: string;
  /** File name the medium was imported from. */
  file?: string;
  /** Content id of the file when the passport was written (Asset.contentId): a later swap is visible. */
  contentId?: string;
  /** Head-specific facts (scene id, camera hash, motion template...): strings, numbers, booleans. */
  details?: Record<string, string | number | boolean>;
  /** Last change of the passport after it was written (media.setPassport). */
  updatedAt?: number;
  /**
   * The passport the file itself carried when it was imported (revision 2.3): one Gargona wrote into an
   * exported PNG or MP4, verified (digest and content) when it was read. Set by the engine only, never
   * taken from a call; it never makes the medium the creator's own shooting.
   */
  embedded?: FilePassport;
}

/**
 * The passport Gargona writes into the PNG and MP4 files it exports (E2.2, «паспорт в файлах»): PNG
 * iTXt chunk "gargona:passport", MP4/MOV metadata key "gargona:passport" (moov/udta/meta, written by
 * FFmpeg with use_metadata_tags); a draft also carries "gargona:draft" = "1" (E2.6, note 22 §3.6). JSON,
 * UTF-8, every field exactly as below (src/engine/passport-file.ts cleanFilePassport): anything else, a
 * digest that does not match, or a content hash of another picture is ignored on import with a warning.
 * No prompts, prices, file names or project names: the file may be published.
 */
export interface FilePassport {
  v: 1;
  kind: "gargona.passport";
  format: "png" | "mp4";
  /** When the file was exported (ms). */
  at: number;
  app: "Gargona";
  /** A draft: asked for, or an outside medium in it had no rights basis (E2.6). */
  draft: boolean;
  /** What plays in the file in the judge's words, "mixed" when the sources differ, null when nothing is known. */
  origin: Exclude<MediaOrigin, "derived"> | "mixed" | null;
  /** One line per medium that plays in the file (at most 200), in order of first appearance. */
  sources: FilePassportSource[];
  license: FilePassportLicense;
  /** Outside media in the file and how many had no rights basis. */
  rights: { external: number; unknown: number };
  /** "png:" + SHA-256 of the picture data (IDAT) / "mp4:" + SHA-256 of the sample-size tables (stsz). */
  content: string;
  /** SHA-256 (hex) of the canonical JSON of every other field. */
  digest: string;
}

export interface FilePassportSource {
  /** The medium's origin as the project recorded it ("live": the creator marked it as their own shooting). */
  origin: MediaOrigin;
  /** The judge's origin ("derived" followed through its inputs). */
  judged: Exclude<MediaOrigin, "derived"> | null;
  head?: string;
  connector?: string;
  tool?: string;
  provider?: string;
  model?: string;
  modelVersion?: string;
  substitutedFor?: string;
  job?: string;
  seed?: number | string;
  license?: PassportLicense;
  contentId?: string;
  /** The rights journal's line for it (E2.6): where the file came from and on what basis. */
  rights?: { fileOrigin?: RightsFileOrigin; basis?: RightsBasis; foreign?: boolean };
  /** Seconds it plays in the file (overlapping clips of it each count). */
  seconds: number;
}

export interface FilePassportLicense {
  /** false: something in it must not be used commercially; true: every source says commercial; null: unknown. */
  commercial: boolean | null;
  nonCommercial: string[];
  attributions: string[];
  obligations: string[];
}

/** Where an outside file came from (E2.6, note 22 §3.2 `fileOrigin`): the person's statement. */
export type RightsFileOrigin = "own_youtube_studio" | "author_upload" | "author_sent" | "licensed" | "platform_download_allowed" | "own_footage" | "other";
/** On what basis it is used (note 22 §3.2 `basis`). */
export type RightsBasis = "own" | "author_permission" | "licence" | "quote_review" | "public_domain" | "other";
export const RIGHTS_FILE_ORIGINS: readonly RightsFileOrigin[] = ["own_youtube_studio", "author_upload", "author_sent", "licensed", "platform_download_allowed", "own_footage", "other"];
export const RIGHTS_BASES: readonly RightsBasis[] = ["own", "author_permission", "licence", "quote_review", "public_domain", "other"];

/**
 * A line of the rights journal (E2.6, note 22 §4.2; revision 2.3): where an outside medium came from and
 * on what basis it is used, one per medium (its clips share it). Only the person writes it, in the
 * interface (rights.set, rights.markForeign); Claude may propose, never write. Media the creator marked
 * as their own shooting («Моя съёмка») and media Gargona's heads made need none.
 */
export interface RightsRecord {
  /** "rr_" + 12 hex. */
  id: ID;
  mediaId: ID;
  assetId?: ID;
  /** «Отметить как чужой материал»: the person said it is someone else's material, whatever its passport says. */
  foreign?: boolean;
  fileOrigin?: RightsFileOrigin;
  /** What shows where it came from: the author's form, a licence number or address, a link, the text for "other". */
  originEvidence?: string;
  basis?: RightsBasis;
  /** Documents: a letter, a contract, a licence (addresses or the person's words). */
  evidence?: string[];
  /** Platforms, monetisation, term, territory, in the person's words. */
  scope?: string;
  /** The YouTube video a fragment stands for (a link marker's), when there is one. */
  videoId?: string;
  /** The credit line the person confirmed or wrote. */
  attribution?: string;
  declaredBy: "user";
  declaredAt: number;
  updatedAt?: number;
  /** Copied by project.duplicate: «унаследовано — проверьте» until the person sets it again. */
  inherited?: boolean;
}

/**
 * The key values of a clip whose source the decision journal keeps (E2.3 minimum): the cut (start,
 * length, in-point, speed, track), the volume, the fades, the effects and the text (content and style).
 */
export type ClipValueKey = "cut" | "volume" | "fade" | "effects" | "text";

/**
 * Who set a key value (E2.3; note 17 §9.3): "user" (the creator), "claude", "default" (the value a command,
 * template or guide put there without anyone choosing it), "brand" (the brand kit), "ref:<referenceId>".
 * The reason Claude gave is in the provenance journal entry of the command.
 */
export type ValueSource = "user" | "claude" | "default" | "brand" | `ref:${string}`;

/** Who set each key value of a clip (Clip.src, E2.3): one source per ClipValueKey. */
export interface ClipSources {
  cut?: ValueSource;
  volume?: ValueSource;
  fade?: ValueSource;
  effects?: ValueSource;
  text?: ValueSource;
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

/** The text of a title clip. */
export interface TextData {
  content: string;
  style: TextStyle;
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
  text?: TextData;
  /**
   * Who generated the clip: "storyboard" (storyboard.assemble) or "captions" (captions.generate).
   * Pieces of a split clip keep it, so re-assembling or regenerating replaces every piece and never
   * touches clips the creator placed by hand.
   */
  origin?: "storyboard" | "captions";
  /**
   * The clip this one was cut from (revision 2.2): a split (timeline.splitClip) or a cut through the
   * middle of a clip (timeline.removeRange) keeps the id on the left part and gives the right part a
   * new id with splitOf = the original id. What was pinned to the original clip (a note's craft link, a
   * mark «Это намеренно») and lies on the right part is re-pinned to it by the same edit; splitOf keeps
   * the lineage for whatever reads it later. Absent: the clip was placed as it is.
   */
  splitOf?: ID;
  /**
   * Who set each key value (E2.3). Written by the engine after every edit; a clip from before E2.3 has
   * none (unknown). In a clip that has `src`, an absent key holds the default value, or (in a clip made
   * before E2.3 and edited since) a value set before the journal existed.
   */
  src?: ClipSources;
}

export type TrackKind = "video" | "audio" | "text";

export interface Track {
  id: ID;
  kind: TrackKind;
  name: string;
  muted: boolean;
  locked: boolean;
  clips: Clip[];
  /**
   * Music/ambience track: on export it dips under speech on the other tracks by a drawn level line
   * (E4.1, render-graph duckEnvelope: down before a phrase, held through short pauses, no compressor).
   */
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
  /** «Быстрый» | «Про» (E10.1, note 02 §0): which view the project opens in. Absent = "pro". */
  mode?: ProjectMode;
  /** The Fast run (E10.1): what was asked, the plan steps and the drafts. Kept after «Открыть в Про». */
  fast?: FastRun;
  /**
   * «Это намеренно» marks of this project (revision 2.2, E1.4; scope "project"). Only the creator sets
   * them (craft.marks.set from the interface); a store that fails validateMarks is dropped on load with a
   * warning, never half-read.
   */
  craftMarks?: CraftMarkStore;
  /**
   * What became of the «Брак» panel's notes (revision 2.2): accepted, intentional, useless, ignored — the
   * usefulness gate (17 §13). A log, never an undo step; at most CRAFT_FEEDBACK_MAX, the oldest dropped.
   */
  craftFeedback?: CraftFeedback[];
  /** The rights journal (revision 2.3, E2.6): one line per outside medium, written only by the person. */
  rights?: RightsRecord[];
}

/** Feedback events a project keeps (Project.craftFeedback): the oldest go first. */
export const CRAFT_FEEDBACK_MAX = 500;

/** Severity of a craft finding (src/craft/core/codes.ts Severity). */
export type CraftSeverity = "critical" | "major" | "minor" | "question" | "unsure";

/**
 * What ties a note on a frame to its finding (revision 2.2; src/craft/core/panel.ts CraftNoteLink):
 * written by the editor's own craft review, never by Claude's word (notes.add takes it from the
 * interface or the editor only).
 */
export interface CraftNoteLink {
  code: string;
  severity: CraftSeverity;
  reportId: string;
  findingId: string;
  key: string;
  /** The finding's stretch (timeline seconds; it follows ripple cuts like the note), null: the whole file. */
  range: [number, number] | null;
  /** Clips or motion layers of the finding (a split re-pins them to the part they lie on), null: none. */
  layers: string[] | null;
}

/** One «Это намеренно» mark (src/craft/core/panel.ts IntentionalMark). */
export interface CraftMark {
  id: string;
  code: string;
  scope: "project" | "style";
  layers?: string[] | null;
  time?: [number, number] | null;
  projectId?: string | null;
  styleId?: string | null;
  reason?: string | null;
  /** Only a person marks a finding as intended. */
  by: "user";
  createdAt: string;
  expiresAt?: string | null;
  resurfacedAt?: string | null;
  source?: "panel" | "taste";
}

/** A store of marks (src/craft/core/panel.ts MarkStore), checked by validateMarks. */
export interface CraftMarkStore {
  schema: "gargona.craft-marks/1";
  marks: CraftMark[];
}

/** One outcome of a «Брак» note (src/craft/core/panel.ts FeedbackEvent, plus the finding it was about). */
export interface CraftFeedback {
  code: string;
  outcome: "accepted" | "intentional" | "useless" | "ignored";
  severity?: CraftSeverity;
  /** ISO time. */
  at: string;
  findingId?: string;
  reportId?: string;
}

/** Work mode of a project (note 02 §0). «Авто» belongs to a channel, not to a project. */
export type ProjectMode = "pro" | "fast";

/**
 * What a Fast run makes the video from (note 02 §2, step 1): talking head → reel, photos → promo,
 * nothing → generation, a long video → cut-down, anything else → custom.
 */
export type FastScenario = "talking-head" | "promo" | "generate" | "cutdown" | "custom";

/** Stage of a plan step: the groups of the step stack (note 15 §13). */
export type FastStage = "input" | "prepare" | "generate" | "edit" | "check" | "output";

/** How a step repeats when the run becomes a Spira (note 15 §3.2). */
export type StepRepeat = "param" | "claude" | "paid" | "as-is";

export type FastStepStatus = "planned" | "running" | "waiting" | "done" | "failed" | "skipped";

/**
 * One step of a Fast plan: a card of the step stack the creator sees, and later a node of the Spira the
 * run is wrapped into (E10.2, note 15 §16.1). The commands run while a step is the current one carry
 * its id in the provenance journal (ProvenanceEntry.step), so the step's body is recorded.
 */
export interface FastStep {
  id: ID;
  /** Step type: the future Spira node type and the UI's key for the card label ("ears.transcribe", "fast.draft"). */
  type: string;
  stage: FastStage;
  repeat: StepRepeat;
  /** Card text in the creator's language (Claude writes it; without it the UI words the type). */
  title?: string;
  status: FastStepStatus;
  /** Who does it: Claude, the creator (a choice), Gargona itself. */
  by: "claude" | "user" | "system";
  /** Label of the draft it builds ("A", "B"); absent: shared by every draft. */
  draft?: string;
  startedAt?: number;
  finishedAt?: number;
  /** Price shown before launch, and what it took. */
  estimate?: GenCost;
  cost?: GenCost;
  /** Short result or reason ("3 pauses cut"). */
  note?: string;
  error?: string;
}

/** The judge's verdict on a draft (note 17 §8.3: absolute rubric, pairs only on a tie). */
export interface FastReview {
  ok: boolean;
  /** Defect codes found (craft report codes). */
  codes?: string[];
  /** Rubric score 0..100, when the judge gives one. */
  score?: number;
  note?: string;
  at: number;
}

/** A timeline kept aside: a draft that is not on screen, or the base every draft starts from. */
export interface FastTimeline {
  tracks: Track[];
  markers: Marker[];
}

export type FastDraftStatus = "building" | "ready" | "failed";

/**
 * A draft of a Fast run (note 02 §2): its own timeline, built with ordinary engine commands while it is
 * on screen. Drafts differ by decisions (hook, order, music, pace...), never only by chance.
 */
export interface FastDraft {
  id: ID;
  /** "A", "B", "C". */
  label: string;
  /** The decisions it took, by axis (hook, order, music, pace, look, captions...): short texts. */
  decisions: Record<string, string>;
  /** «почему этот» (note 27 М15): one line by Claude. */
  why?: string;
  status: FastDraftStatus;
  /** Its timeline while another draft is on screen (the one on screen is Project.tracks / markers). */
  tracks?: Track[];
  markers?: Marker[];
  /** Length when it was last marked ready (s). */
  duration?: number;
  review?: FastReview;
  createdAt: number;
  readyAt?: number;
}

export type FastRunStatus = "planning" | "running" | "drafts" | "chosen" | "stopped" | "failed" | "done";

/**
 * The Fast run of a project (E10.1 v0). The plan steps and the run's history are a log: history.undo
 * brings back timelines (the one on screen, the stored drafts, the choice, the mode), never the plan.
 */
export interface FastRun {
  v: 1;
  /** What the creator asked for. */
  prompt: string;
  /** "reels", "shorts", "youtube", "ad", "post", or an aspect ("9:16"). */
  format?: string;
  /** Target length (s). */
  length?: number;
  /** Language of the video (captions, voice). */
  language?: string;
  scenario: FastScenario;
  /** Media the creator gave. */
  inputs: ID[];
  /**
   * References the request brought (revision 2.2): links in the prompt and the `references` of
   * fast.start, stored in Project.references exactly as «Про» stores them (refs.add). Ids, in order.
   */
  references?: ID[];
  /** "own": the creator's Claude; "cloud": Gargona's cloud brain v0. */
  brain?: "own" | "cloud";
  status: FastRunStatus;
  steps: FastStep[];
  drafts: FastDraft[];
  /** The draft on screen. */
  active?: ID;
  /** The draft the creator chose. */
  chosen?: ID;
  /** The timeline every new draft starts from (taken when the first draft starts). */
  base?: FastTimeline;
  startedAt: number;
  firstDraftAt?: number;
  /** Every planned draft ready (at least two). */
  draftsAt?: number;
  chosenAt?: number;
  /** First finished export of the run. */
  exportedAt?: number;
  /** When it was opened in «Про» (the project's mode became "pro"). */
  proAt?: number;
  stoppedAt?: number;
  /** Why it stopped (the creator's «Стоп», a failure). */
  stopReason?: string;
  /**
   * Who stopped it: "user" (the creator's «Стоп» — only the creator resumes or restarts the run),
   * "claude" (Claude stopped or failed it itself), "system". A stopped run without it counts as the creator's.
   */
  stoppedBy?: "user" | "claude" | "system";
  updatedAt: number;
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

/** A rectangle on the frame, normalized 0..1. */
export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ReviewNote {
  id: ID;
  time: number; // timeline seconds
  region?: Region; // normalized 0..1 on the frame
  text: string;
  author: "user" | "claude";
  status: "open" | "resolved";
  reply?: string;
  createdAt: number;
  /** The finding of a craft review this note is about (revision 2.2, E1.4): the panel's purple note. */
  craft?: CraftNoteLink;
  /**
   * Who resolved it (revision 2.2): "person" (the interface), "claude" (Claude's notes_resolve: always
   * this, whatever it asks) or "recheck" (a re-check no longer finds the finding). Absent: unknown, or open.
   */
  resolvedBy?: "person" | "claude" | "recheck";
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
  /** «Это намеренно» marks of the style (revision 2.2, scope "style"): the taste profile of this brand kit. */
  craftMarks?: CraftMarkStore;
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
  /** Said before rendering: e.g. non-commercial assets in the export (note 26 §8.5). */
  warnings?: string[];
  /** The same checks with codes, for the interface (export.check). */
  checks?: ExportCheck[];
  /** A still (a .png output path): the timeline time of the frame. */
  at?: number;
  /**
   * A draft (E2.6, note 22 §3.6): asked for (export.start { draft: true }) or an outside medium in it has
   * no rights basis. The file carries "gargona:draft" = "1" and its passport says draft.
   */
  draft?: boolean;
  /** What the draft's plate is (shown by the interface; drawn into the video only for a draft asked for). */
  plate?: ExportPlate;
  /** The passport written into the file (PNG, MP4, MOV), once the export is done. */
  passport?: FilePassport;
}

/** The plate of a draft export (note 22 §3.6). Texts in the interface language; nothing from YouTube but the person's caption. */
export interface ExportPlate {
  /** Drawn into the picture: the watermark over the whole video and a plate on every link marker's place. */
  drawn: boolean;
  /** Why it is a draft. */
  reasons: ("requested" | "rights_unknown")[];
  watermark: string;
  /** Link markers in the export: where the plate stands (export time, seconds) and what it says. */
  markers: { refId: string; start: number; end: number; text: string }[];
  /** Outside media without a rights basis. */
  unknown: { id: ID; name: string }[];
}

export type ExportCheckCode = "empty" | "missing_file" | "motion_needs_app" | "non_commercial" | "attribution" | "obligation" | "unknown_origin" | "link_markers" | "fast_unchosen" | "rights_unknown";

/**
 * A finding of export.check (and of export.start, on the job): what the creator should know before a
 * render. The interface words it from `code` and the values; `text` is the English sentence for Claude.
 */
export interface ExportCheck {
  code: ExportCheckCode;
  /** block: the render would fail; warn: matters for publishing; info: a note. */
  level: "block" | "warn" | "info";
  text: string;
  /** Media concerned (with the clip they reach the export through, for a licence followed through a chain). */
  media?: { id: ID; name: string; license?: string; via?: string }[];
  /** Credit lines, duties, draft labels. */
  values?: string[];
  count?: number;
}

/**
 * One line of the provenance journal (E2.2): a command that changed the project or produced a file.
 * Append-only, next to the project (<name>.assets/provenance.jsonl; workspace/<id>/ while unsaved),
 * with no size limit; undo is a line of its own and never removes lines. Parameters are kept without
 * long texts (composition code and prompts are replaced by their length and hash).
 */
export interface ProvenanceEntry {
  v: 1;
  /** Project id when the line was written (a duplicated project keeps its original's lines). */
  p: ID;
  /** Order of lines within this app session; `at` orders sessions. */
  seq: number;
  at: number;
  /** How long the command took (ms). */
  ms?: number;
  method: string;
  source: "ui" | "claude" | "system";
  client?: string;
  ok: boolean;
  error?: string;
  undoable?: boolean;
  /** Why the caller ran it (the `reason` parameter Claude may pass). */
  reason?: string;
  planStep?: { index: number; total: number };
  /** Fast plan step that was running (FastStep.id), and the label of the draft on screen (E10.1). */
  step?: string;
  draft?: string;
  params?: Record<string, unknown>;
  /** Assets the command read: media of the clips it named, files a composition loads, passport inputs. */
  inputs?: ID[];
  /** What it made or changed (ids; long lists are cut at 200 with a count). */
  out?: { assets?: ID[]; media?: ID[]; clips?: ID[]; removed?: ID[]; changed?: ID[]; files?: string[]; more?: number };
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
  /** Step of a plan the caller is running (passed in the command params as planStep, or the running Fast step). */
  planStep?: { index: number; total: number };
  /** The running Fast plan step (FastStep.id), when the command ran inside one (E10.1). */
  step?: string;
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
