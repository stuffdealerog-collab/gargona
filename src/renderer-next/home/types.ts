// Data shapes for Home and the New Project sheet. The engine fields mirror src/engine/projects.ts
// (ProjectCard, RecoveredCard, projects.list); fields marked "UI extra" are optional additions the
// engine does not send yet — Home works without them.

export type FormatId = "9:16" | "16:9" | "1:1" | "4:5";

/** One row of projects.list → projects (engine ProjectCard). */
export interface ProjectCard {
  /** absolute path of the .gargona file */
  path: string;
  name: string;
  /** epoch ms */
  modifiedAt: number;
  openedAt?: number;
  width: number;
  height: number;
  fps: number;
  /** seconds */
  duration: number;
  clips: number;
  media: number;
  /** local file path of the poster (shown through window.gargona.mediaUrl) */
  thumb?: string;
  brief?: string;
  /** this project is open in the engine right now */
  current?: boolean;
  /** UI extra: local path (or URL) of a 10-frame horizontal sprite for hover scrub */
  scrub?: string;
  /** UI extra: pinned by the engine (Home also keeps local pins) */
  pinned?: boolean;
  /** UI extra: Claude results not seen yet / pending approvals */
  claudeUnread?: number;
  /** UI extra: open review notes */
  openNotes?: number;
  /** UI extra: Claude is working in this project right now (live chip + hatch bar) */
  claude?: { label: string; progress?: number };
}

/** projects.list → recovered (engine RecoveredCard): never-saved projects with an autosave copy. */
export interface RecoveredCard {
  id: string;
  name: string;
  modifiedAt: number;
  file: string;
  thumb?: string;
  duration: number;
}

export interface ProjectsList {
  root: string;
  projects: ProjectCard[];
  recovered: RecoveredCard[];
  formats?: Record<string, { width: number; height: number; label: string }>;
}

/** What projects.create / projects.recover return (the engine Project; only the fields Home reads). */
export interface CreatedProject {
  id: string;
  name: string;
  path?: string;
  width: number;
  height: number;
  fps: number;
  [k: string]: unknown;
}

/** How a new project starts (§5.4). "files" = blank + import right away. */
export type StartMode = "blank" | "idea" | "ref" | "template" | "files";

/** A pasted YouTube / Telegram reference (§5.3 reference chip, §5.4 study). */
export interface ReferenceLink {
  url: string;
  kind: "youtube-channel" | "youtube-video" | "telegram";
  /** @name, channel handle or a short video label */
  handle: string;
}

/** Brain mode for the first prompt: Plan is the default for a new project (§5.3). */
export type AgentMode = "plan" | "do";

/** «Быстрый | Про» in the Home prompt (note 27 §2.3, ВЗ.5): a property of the project. */
export type WorkKind = "fast" | "pro";

/**
 * What the app should do after a project is created or opened from Home: send `prompt` to the
 * Brain in `agentMode`, start the reference study, apply a template, show the imported files.
 */
export interface CreateIntent {
  mode: StartMode;
  format: FormatId;
  prompt?: string;
  agentMode?: AgentMode;
  /** «Быстрый»: the project opens in the Fast view and a Fast run starts with `prompt` (E10.1). */
  work?: WorkKind;
  references?: ReferenceLink[];
  /** run the reference study (§5.4 «Изучить»); false = «Начать без изучения» */
  study?: boolean;
  templateId?: string;
  /** files already imported into the new project (media.import) */
  files?: string[];
  /** workspace layout to open: «Создание» for idea/ref/template, «Монтаж» for blank/files */
  layout: "create" | "edit";
}

export type OpenedSource = "open" | "create" | "recover";

/** Home → app: a project is now the engine's current project; switch to the workspace. */
export interface OpenedProject {
  source: OpenedSource;
  /** the card that was opened (source "open") */
  card?: ProjectCard;
  /** the project returned by projects.create / projects.recover */
  project?: CreatedProject;
  intent?: CreateIntent;
  /** poster rect for the shared-element zoom into the viewer (§5.3 «Opening a project») */
  posterRect?: DOMRect;
}

export type LicenceKind = "trial" | "pro" | "expiring" | "expired" | "offline" | "devices" | "none";

/** Subscription state for the plan chip (§5.3, §5.13). */
export interface LicenceInfo {
  kind: LicenceKind;
  daysLeft: number;
  /** share of the period left, 0…1 (the ouroboros arc) */
  share: number;
  until?: number | null;
  offlineDaysLeft?: number;
}

/** A head as heads.get returns it (only what Home reads: the crown and the rail count). */
export interface HeadLite {
  id: string;
  label?: string;
  status: "ready" | "connected" | "needs-auth" | "failed" | "configured" | "missing";
  /** heads.get: where the head comes from ("suggested" = not connected, only proposed) */
  source?: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested" | string;
  /** heads.get: false for connected tools that are not creative (mail, deploy, files…) */
  creative?: boolean;
  /** UI extra: a job is running on this head */
  working?: { jobs: number; progress: number };
}

export interface TemplateItem {
  id: string;
  /** shown name (already translated) */
  name: string;
  format: FormatId;
  /** seconds */
  duration: number;
  /** poster image (path or URL) shown at rest */
  poster?: string;
  /** looping preview (WebM path or URL), played on hover only */
  loop?: string;
  /** UI extra: the poster's own aspect when it differs from the format (a 16:9 preview of a 9:16 template) */
  posterAspect?: number;
  badge?: "new" | "popular";
  /** prompt Claude gets with the template */
  prompt?: string;
}

export interface LearnItem {
  id: string;
  title: string;
  /** minutes */
  minutes: number;
  poster?: string;
  /** 0…1 watched */
  progress?: number;
  url?: string;
}

/** Where Home sends the user outside itself. */
export type HomeLink =
  | "references"
  | "heads"
  | "settings"
  | "help"
  | "activation"
  | "palette"
  | "account"
  | "channel"
  | "connect-claude"
  | "example"
  | "whats-new"
  | "dictate";
