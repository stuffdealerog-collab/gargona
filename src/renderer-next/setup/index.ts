// «Подготовка студии» and the app's own tools: components (FFmpeg, speech, the Uzbek
// model, Claude Code), updates and the installer hand-off.
//   import { Setup, SetupStatus, FfmpegNotice, FfmpegNeeded, useComponents } from "../renderer-next/setup";
export { Setup, componentsFolder, type SetupProps } from "./Setup";
export { ComponentCard, Comet, Glyph, useSteppedProgress, type ComponentCardProps } from "./ComponentCard";
export { Emblem, type EmblemState, type TickState } from "./Emblem";
export { SetupStatus, FfmpegNotice, MiniRing, type SetupStatusProps } from "./SetupStatus";
export { FfmpegNeeded } from "./FfmpegNeeded";
export {
  startSetup,
  loadComponents,
  refreshComponents,
  installComponent,
  installMany,
  installRecommended,
  cancelComponent,
  removeComponent,
  getComponents,
  useComponents,
  useComponent,
  checkUpdates,
  restartToUpdate,
  getUpdate,
  useUpdate,
  requestFfmpeg,
  closeFfmpegRequest,
  useFfmpegRequest,
  isFfmpegMissingError,
  type ComponentsSnapshot,
  type UpdateSnapshot,
  type FfmpegNeed,
} from "./store";
export { setupBridge, setSetupBridge, appInfo } from "./api";
export { CATALOG, COMPONENT_IDS, RECOMMENDED, metaOf, isUsable, type ComponentMeta } from "./catalog";
export { componentName, componentBenefit, componentSource, stageText, errorText, sizeText, progressOf, bytesPair } from "./text";
export { sm as setupMessages } from "./messages";
export type * from "./types";
