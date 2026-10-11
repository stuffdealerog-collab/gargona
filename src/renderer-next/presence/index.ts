// Snake presence engine (DESIGN §6) — public API.
//
//   import { createPresence } from "../renderer-next/presence";
//   const presence = createPresence(workspaceEl, { mode: "snake", onState });
//   presence.snapshot();                                         // after each timeline commit
//   presence.dispatch({ verb: "move", target: { clipId }, name: "talk.mp4" });
//   presence.setMode("cursor");  presence.destroy();
import "./presence.css";

export { createPresence } from "./controller";
export { usePresenceEngine } from "./react";
export { activityToPresence, METHOD_VERB, type ActivityLike, type ActivityAdapterOptions } from "./activity";
export { createVirtualClock, createRealClock, realClock, type VirtualClock, type SchedulingClock } from "./clock";
export { HEAD_GLYPHS } from "./glyph";
export { pm as presenceMessages } from "./messages";
export type {
  Presence,
  PresenceEvent,
  PresenceVerb,
  PresenceTarget,
  PresenceRegion,
  PresencePhase,
  PresenceMode,
  PresenceTempo,
  PresenceOptions,
  PresenceState,
  PresenceStats,
  PresenceClock,
  RectLike,
  PointLike,
} from "./types";
