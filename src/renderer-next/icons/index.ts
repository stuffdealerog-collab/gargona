export { Icon, iconStroke, ICON_NAMES, type IconName, type IconProps } from "./Icon";
export { GLYPHS } from "./glyphs";

import type { IconName } from "./glyphs";

/** Glyph per head id (heads_list ids and DESIGN §3.10 head names). Unknown heads fall back to "heads". */
export const HEAD_ICON: Record<string, IconName> = {
  edit: "headEdit",
  montage: "headEdit",
  motion: "headMotion",
  ears: "headEars",
  stt: "headEars",
  eyes: "headEyes",
  image: "headImage",
  "chatgpt-image-bridge": "headImage",
  video: "headVideo",
  higgsfield: "headVideo",
  voice: "headVoice",
  elevenlabs: "headVoice",
  music: "headMusic",
  sounds: "headSounds",
  "3d": "head3d",
  tripo: "head3d",
  blender: "head3d",
  research: "headResearch",
  telegram: "telegram",
  youtube: "youtube",
};

/** Glyph per track kind (§4.10). */
export const TRACK_ICON = {
  video: "trackVideo",
  image: "trackImage",
  audio: "trackAudio",
  text: "trackText",
  motion: "trackMotion",
} as const satisfies Record<string, IconName>;

/** Glyph per workspace layout (§5.5). */
export const LAYOUT_ICON = {
  edit: "layoutEdit",
  create: "layoutCreate",
  review: "layoutReview",
  motion: "layoutMotion",
} as const satisfies Record<string, IconName>;
