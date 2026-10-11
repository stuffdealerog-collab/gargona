// The default workspace tour (DESIGN §5.2): five stops led by the snake. Targets use the presence
// data attributes the workspace already renders for the snake (§6.5 data-region) plus data-tour
// hooks for the two tabs; the first selector found wins.
import type { CoachStep } from "./CoachTour";
import { coachMessages } from "./messages";

/** Selectors the workspace must render (any one per stop). */
export const WORKSPACE_TOUR_TARGETS = {
  brain: ['[data-tour="brain"]', '[data-region="brain"]'],
  create: ['[role="tab"]:has([data-tour="create"])', '[data-tour="create"]', '[data-tab="create"]', '[data-region="create"]'],
  board: ['[role="tab"]:has([data-tour="board"])', '[data-tour="board"]', '[data-tab="board"]', '[data-region="board"]'],
  viewer: ['[data-tour="viewer"]', '[data-region="viewer"]'],
  export: ['[data-tour="export"]', '[data-region="export"]'],
} as const;

/** Build the steps in the current UI language (call on open). */
export function workspaceTour(): CoachStep[] {
  const t = coachMessages.t;
  return [
    { id: "brain", target: WORKSPACE_TOUR_TARGETS.brain, title: t("brain.t"), text: t("brain.d"), placement: "left" },
    { id: "create", target: WORKSPACE_TOUR_TARGETS.create, title: t("create.t"), text: t("create.d"), padding: 4, radius: 10 },
    { id: "board", target: WORKSPACE_TOUR_TARGETS.board, title: t("board.t"), text: t("board.d"), padding: 4, radius: 10 },
    { id: "viewer", target: WORKSPACE_TOUR_TARGETS.viewer, title: t("viewer.t"), text: t("viewer.d"), kbd: "N" },
    { id: "export", target: WORKSPACE_TOUR_TARGETS.export, title: t("export.t"), text: t("export.d"), padding: 5, radius: 12 },
  ];
}
