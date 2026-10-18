// Public types of the Snake presence engine (DESIGN §6). The engine illustrates edits that are
// ALREADY applied: dispatch() never blocks, it only queues a choreography.
import type { Lang } from "../prefs";
import type { IconName } from "../icons";

/** Settings › Claude › «Присутствие Claude» (§6.1). */
export type PresenceMode = "snake" | "cursor" | "highlights" | "off";

/** «Спокойно» ×1.4, «Обычно» ×1, «Быстро» ×0.6 (§6.3). */
export type PresenceTempo = "calm" | "normal" | "fast";

/** Verb → choreography (§6.3). `travel` and `point` only move; `done` sends the snake home. */
export type PresenceVerb =
  | "travel"
  | "look"
  | "strike"
  | "move"
  | "trim"
  | "ink"
  | "remove"
  | "tune"
  | "fork"
  | "listen"
  | "read"
  | "wait"
  | "import"
  | "export"
  | "flinch"
  | "undo"
  | "done";

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PointLike {
  x: number;
  y: number;
}

/** `data-region` values components render (§6.5.1). */
export type PresenceRegion = "viewer" | "timeline" | "inspector" | "media" | "board" | "brain" | "export" | "heads" | "ruler" | "transcript" | "gaze" | (string & {});

/**
 * Where something is. Resolved against the DOM through data attributes (§6.5.1); the first field
 * that is set wins, in this order: el, rect, point, clipId, mediaId, jobId, gazeId, field, shotId,
 * noteId, approvalId, trackId, region, selector.
 */
export interface PresenceTarget {
  /** [data-clip-id] */
  clipId?: string;
  /** [data-track-id] — the lane */
  trackId?: string;
  /** [data-media-id] — a Media bin tile */
  mediaId?: string;
  /** [data-region] (viewer = the frame box: [data-region="viewer"] [data-frame] or .preview-box) */
  region?: PresenceRegion;
  /** [data-inspector-field] */
  field?: string;
  /** [data-shot-id] */
  shotId?: string;
  /** [data-note-id] */
  noteId?: string;
  /** [data-approval-id] */
  approvalId?: string;
  /** [data-job-id] — a generating placeholder (fork) */
  jobId?: string;
  /** [data-gaze-frame] — a thumbnail in the Brain's gaze filmstrip */
  gazeId?: string;
  /** any CSS selector, resolved inside the root */
  selector?: string;
  /** an element you already hold */
  el?: Element;
  /** a client rect (no element: rings and ghosts still work, holds do not) */
  rect?: RectLike;
  /** a client point */
  point?: PointLike;
}

/** Fork / listen / read lifecycle. */
export type PresencePhase = "start" | "progress" | "end" | "fail";

export interface PresenceEvent {
  verb: PresenceVerb;
  /** unique id (dedupe, cancel); default generated */
  id?: string;
  /** clock ms when the edit was applied (queue latency is measured from here); default now */
  at?: number;
  /** primary target: the clip moved / cut / created, the tile imported, the button, the card */
  target?: PresenceTarget;
  /** further targets: strike chains (one per cut clip), look (several frames), ripple neighbours */
  targets?: PresenceTarget[];
  /** every clip touched (strike: the pieces; remove: ripple neighbours that slid) */
  clipIds?: string[];
  /** pre-change client rect of the primary target (FLIP); default: the rect cache (snapshot()) */
  before?: RectLike;
  /** post-change client rect; default: measured from the DOM */
  after?: RectLike;
  /** per-id overrides for multi-clip events */
  rects?: Record<string, { before?: RectLike; after?: RectLike }>;
  /** ink: the Media tile the new clip came from (the head bites it and carries a 48px ghost) */
  source?: PresenceTarget;
  /** strike: client x of each cut (default: the boundary between the split pieces, or `times`) */
  cuts?: number[];
  /** seconds: cut points, looked-at frames, the playhead target (ruler ticks, «→ 0:42») */
  time?: number;
  times?: number[];
  /** look: the gaze-filmstrip thumbnails the petrified frames fly to (one per looked-at frame) */
  frames?: PresenceTarget[];
  /** trim: which edge moved */
  edge?: "start" | "end";
  /** fork: head id (glyph at the strand tip, crown tick); wait: the approval's head */
  headId?: string;
  /** fork: job id, lifecycle and progress 0…1 */
  jobId?: string;
  phase?: PresencePhase;
  progress?: number;
  /** speech-bubble text, already localized («Режу паузы»). Default: derived from the verb + name */
  label?: string;
  /** human object name for default labels and announcements («talk.mp4») — never an id */
  name?: string;
  /** aria-live text override («Claude: разрезал talk.mp4 на 0:12,3») */
  announce?: string;
  /** plan position: the label shows on the first action of each step */
  planStep?: { index: number; total: number };
  /** false → flinch after the gesture */
  ok?: boolean;
  /** undo: the event being reversed (its choreography plays backwards at ×0.6) */
  undoes?: PresenceEvent;
  /** how many edits this event stands for (batched cuts: «×7») */
  count?: number;
  /** listen / read / wait: how long to stay when no `end` follows (ms, default 1600) */
  duration?: number;
  /** false: an edit that does not count toward «Готово · N правок» (look, read, listen…) */
  edit?: boolean;
}

/** Engine state for the status pill, the crown and the agent bar. */
export interface PresenceState {
  mode: PresenceMode;
  /** where the presence is */
  phase: "nest" | "out" | "coiling";
  /** an action is running or queued */
  busy: boolean;
  /** a run of Claude's work is open (from the first event until 1.5 s of quiet): show the status pill */
  active: boolean;
  verb?: PresenceVerb;
  /** the speech label currently shown */
  label?: string;
  planStep?: { index: number; total: number };
  /** edits illustrated since the snake left the nest («Готово · 7 правок») */
  edits: number;
  /** true for ~4 s after the snake coiled home with edits > 0 */
  done: boolean;
  queue: number;
  forks: { jobId: string; headId?: string; progress?: number; label?: string }[];
  /** forks beyond the two drawn: «+N» on the crown */
  hiddenForks: number;
  /** head ids whose crown tick should pulse */
  workingHeads: string[];
  /**
   * The island Claude is driving (its data-region) and the badge text («Claude монтирует»). The
   * engine also sets data-driving="<text>" on that island; render the badge from either.
   */
  driving: { region: string | null; label: string } | null;
}

export interface PresenceStats {
  /** canvas draw time, ms (EMA) — budget ≤ 0.6 ms */
  drawMs: number;
  /** whole frame (physics + draw + DOM writes), ms (EMA) */
  frameMs: number;
  /** worst draw in the last second */
  drawMaxMs: number;
  /** frames whose draw went over the 0.6 ms budget, since the engine started */
  drawOverBudget: number;
  frames: number;
  /** the frame loop is running */
  running: boolean;
  /** head position and facing (debugging, captures) */
  head: { x: number; y: number; heading: number; scale: number; alpha: number };
  /** live animation objects (debugging) */
  live: { tweens: number; ghosts: number; holds: number; rings: number; forks: number; scans: number; idleMs: number; current: string | null; waiting: boolean; pumping: boolean };
  /** the snake moves the reduced way (appears at its target) — the chosen preset wins over the system */
  reduced: boolean;
  /** no caption at the head now («Студийный»; a clickable hint still shows) */
  captionsOff: boolean;
}

/** A time source. The playground passes a virtual clock for frame-exact captures. */
export interface PresenceClock {
  now(): number;
}

export interface PresenceOptions {
  /** default "snake"; under reduced motion "highlights" (§6.7) unless set explicitly */
  mode?: PresenceMode;
  tempo?: PresenceTempo;
  /** «Следить»: scroll offscreen targets into view before acting (default true) */
  follow?: boolean;
  /** label language; default: the UI language (and it follows changes) */
  lang?: Lang | (() => Lang);
  /** the nest: the titlebar <Mark coilable>; default root.querySelector("[data-presence-nest]") */
  nest?: Element | (() => Element | null);
  /** where the overlay is mounted (default document.body) */
  container?: HTMLElement;
  clock?: PresenceClock;
  /** time → client x on the ruler (look ticks, strikes by time, offscreen «→ 0:42») */
  timeToClientX?: (time: number, trackId?: string) => number | null;
  /** human time for labels; default «0:12,3» in the label language */
  formatTime?: (seconds: number, lang: Lang) => string;
  /** head id → icon for strand tips (defaults cover image, video, voice, music, sounds, 3d, research, motion, ears, eyes, edit) */
  headGlyphs?: Record<string, IconName>;
  /** visual size factor of the snake / cursor (default 1; accessibility, very large displays) */
  size?: number;
  /** human head names for labels («Higgsfield») */
  headNames?: Record<string, string>;
  /** elements the speech label must not cover (default: playhead + selection) */
  avoidSelector?: string;
  /** milliseconds without events before the snake coils home (default 1500) */
  idleMs?: number;
  /** state changes (status pill, crown, agent bar) */
  onState?: (state: PresenceState) => void;
  /** the «→ 0:42» label of an offscreen target was clicked (default: scroll it into view) */
  onOffscreenClick?: (target: PresenceTarget) => void;
  /** aria-live announcer (default true) */
  announce?: boolean;
  /** watch for [aria-modal="true"] and park while a modal is open (default true) */
  watchModals?: boolean;
}

export interface Presence {
  /** Queue one or more events. Never blocks; holds the "before" picture until the snake gets there. */
  dispatch(event: PresenceEvent | readonly PresenceEvent[]): void;
  setMode(mode: PresenceMode): void;
  getMode(): PresenceMode;
  setTempo(tempo: PresenceTempo): void;
  /** «Следить» */
  setFollow(on: boolean): void;
  /** Cache the rects of every clip / tile / gaze frame (call in useLayoutEffect after each timeline commit). */
  snapshot(): void;
  /** Make the snake point at something (a Brain step row was clicked). */
  point(target: PresenceTarget, label?: string): void;
  /** Return to the nest now; the queue keeps advancing silently while parked. */
  park(on?: boolean): void;
  /** Drop everything queued and reveal held elements. */
  clear(): void;
  getState(): PresenceState;
  stats(): PresenceStats;
  /** Run one frame synchronously (virtual-clock captures). */
  tick(): void;
  destroy(): void;
}
