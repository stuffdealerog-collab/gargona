// Onboarding API (DESIGN §5.2). Everything the app must supply comes in through props; the
// onboarding never touches window.gargona itself, so it runs the same in the playground and the app.
import type { Lang, ThemePref } from "../prefs";
import type { ComponentInfo } from "../setup/types";

/** «Много голов» is a strip inside "claude"; "ask" is the sample project where the snake edits (§5.2 step 5). */
export type StepId = "welcome" | "language" | "interests" | "channel" | "claude" | "ask" | "done";
export const STEPS: readonly StepId[] = ["welcome", "language", "interests", "channel", "claude", "ask", "done"];

/** «Что вы снимаете?» choices. They pre-set default formats, export presets and «Инструкции студии». */
export type Interest = "shorts" | "youtube" | "podcasts" | "telegram" | "ads" | "edu";
export const INTERESTS: readonly Interest[] = ["shorts", "youtube", "podcasts", "telegram", "ads", "edu"];

export interface ChannelRef {
  /** normalised https URL */
  url: string;
  kind: "youtube" | "telegram";
  /** «@gargona_app», «UCx…» */
  handle: string;
}

export type ClaudeCodeState = "found" | "signin" | "missing";
export type ClaudeDesktopState = "connected" | "available" | "missing";

export interface ClaudeStatus {
  code: { state: ClaudeCodeState; version?: string | null; path?: string | null };
  desktop: { state: ClaudeDesktopState };
}

export type HeadKind = "edit" | "motion" | "ears" | "eyes" | "image" | "video" | "voice" | "music" | "sounds" | "3d" | "research" | "other";
export type HeadStatus = "ready" | "connected" | "needs-auth" | "failed" | "configured" | "missing";

/** One head as heads.get returns it (src/main heads registry). Built-in labels are localised here. */
export interface OnboardingHead {
  id: string;
  label: string;
  kind: HeadKind;
  source: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested";
  status: HeadStatus;
  /** a job is running on this head right now */
  working?: { jobs: number; progress: number };
  /** what it makes, already localised by the app (used for heads we have no wording for) */
  blurb?: string;
  /** «~15–90 кр.» */
  cost?: string;
}

export interface MemberPlan {
  /** "none": no licence on this device (licence not required, or not activated yet) */
  kind: "trial" | "pro" | "none";
  daysLeft: number;
  /** share of the period left, 0…1 (the ouroboros ring) */
  share: number;
  /** epoch ms (pro) */
  until?: number;
}

export interface MemberCardData {
  /** from the OS user or Telegram; editable on the card */
  name: string;
  /** «0427» */
  no: string;
  /** epoch ms */
  since: number;
  plan: MemberPlan;
}

export interface OnboardingResult {
  lang: Lang;
  theme: ThemePref;
  interests: Interest[];
  /** the channel whose study was started, if any */
  channel: ChannelRef | null;
  /** last known Claude status (null if the step was skipped before a check finished) */
  claude: ClaudeStatus | null;
  /** «Пропустить» was used */
  skipped: boolean;
  memberName: string;
  /** steps the user actually saw */
  seen: StepId[];
}

export interface OnboardingProps {
  member: MemberCardData;
  /** Detect Claude Code (CLI) and Claude Desktop. Called on entering the step and on «Проверить снова». */
  checkClaude: () => Promise<ClaudeStatus>;
  /** Register Gargona in Claude Desktop's config (only after the user confirmed in the step). */
  connectDesktop?: () => Promise<{ ok: boolean; message?: string }>;
  /** Start `claude` login when the CLI is found but not signed in. */
  loginClaude?: () => Promise<{ ok: boolean; message?: string }>;
  /** Heads for the strip on the Claude step (heads.get), or a loader. */
  heads?: readonly OnboardingHead[] | (() => Promise<readonly OnboardingHead[]>);
  /** Start the background style study (DESIGN §5.4); the dossier lands in References. */
  onStudyChannel?: (channel: ChannelRef) => void | Promise<unknown>;
  /** Save the card as PNG and open https://t.me/share/url… in the browser. Gargona never posts. */
  onShareCard?: (card: MemberCardData, element: HTMLElement) => void | Promise<unknown>;
  onRename?: (name: string) => void;
  /** «Как подключить» on a head card */
  onHowToConnect?: (headId: string) => void;
  /** Copy text (default: navigator.clipboard) */
  copyText?: (text: string) => void | Promise<unknown>;
  /** Final «Начать» (or «Пропустить» on the last step). Persist prefs.welcomed = true here. */
  onFinish: (result: OnboardingResult) => void;
  /** Commands shown in the «Claude Code не найден» guide. */
  commands?: { install: string; login: string };
  /**
   * One-click Claude Code (components.install("claude")): the row of the "claude" component, start and
   * cancel. While it is missing the step's primary action becomes «Установить Claude Code», shows the
   * stage and a 2 px strand, and checks again when it finishes; the manual one-liner stays as a fallback.
   */
  claudeInstall?: ClaudeInstall;
  /** Background study estimate, minutes (default 4). */
  studyMinutes?: number;
  initialStep?: StepId;
  initialInterests?: readonly Interest[];
  /** Pre-fill the channel field (e.g. from a Telegram sign-in). */
  initialChannel?: string;
  /**
   * The region profile (note 23 R1.1): "ru_by" keeps every brain path, Claude included and without a
   * «рекомендуем» mark; Gargona's cloud brain is listed last with text (б) (it runs through Anthropic).
   */
  region?: "std" | "ru_by" | null;
  /**
   * Gargona's cloud brain (wave 2): the creator picks it on the brain step. Shown first when no Claude is
   * installed, listed after Claude otherwise; always selectable. Without this prop the option is not shown.
   */
  onChooseCloudBrain?: () => void | Promise<unknown>;
  /** The brain the creator already chose ("cloud": the cloud brain row shows «Выбран»). */
  brainChoice?: "cloud" | "own" | null;
}

export interface ClaudeInstall {
  /** the "claude" component as components.list reports it (null: unknown yet) */
  info: ComponentInfo | null;
  start: () => void;
  cancel: () => void;
}

/** Anthropic's native installer for Windows (PowerShell), then `claude` to sign in. */
export const DEFAULT_COMMANDS = {
  install: "irm https://claude.ai/install.ps1 | iex",
  login: "claude",
} as const;
