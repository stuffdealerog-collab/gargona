// First-run onboarding (DESIGN §5.2).
export { Onboarding } from "./Onboarding";
// one member card for onboarding, activation and Settings (brand/MemberCard)
export { MemberCard, memberSinceDate as memberSince, type MemberCardProps } from "../brand";
export { SampleStudio, type SamplePhase, type SampleStudioHandle } from "./SampleStudio";
export { parseChannel } from "./channel";
export { onbMessages } from "./messages";
export {
  STEPS,
  INTERESTS,
  DEFAULT_COMMANDS,
  type StepId,
  type Interest,
  type ChannelRef,
  type ClaudeStatus,
  type ClaudeCodeState,
  type ClaudeDesktopState,
  type OnboardingHead,
  type HeadKind,
  type HeadStatus,
  type MemberCardData,
  type MemberPlan,
  type OnboardingResult,
  type OnboardingProps,
  type ClaudeInstall,
} from "./types";
