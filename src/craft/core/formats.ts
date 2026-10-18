/**
 * К10 «не тот формат кадра» (note 17 §5.3: «Единая частота и формат», auto-fix «брак» for bars and format;
 * plan 18 E1.8, the rest of E1.2): the frame of a video against the formats its target platform shows full
 * screen. A frame the platform does not show full screen gets the platform's own bars or a crop it did not
 * choose. Pure TypeScript.
 *
 *   aspectMismatch({ width: 1920, height: 1080 }, "shorts", 12)   // → a hit: 16:9 for a 9:16 feed
 *
 * The platform comes from the project or the caller (craft_review { platform }); without one there is
 * nothing to compare against and the check is skipped as «nothing to check» (it never makes a review
 * incomplete). Formats are a rough norm (17 §4.6): the platforms' upload guides as of 2026-10.
 */
import type { Hit } from "./findings.js";

export type TargetPlatform = "shorts" | "reels" | "tiktok" | "youtube";

export interface PlatformFormat {
  /** As the creator knows it. */
  name: string;
  /** Width over height the platform shows full screen: [lowest, highest] (one aspect: both the same). */
  aspect: readonly [number, number];
  /** The format in words: «9:16». */
  label: string;
}

export const PLATFORM_FORMATS: Readonly<Record<TargetPlatform, PlatformFormat>> = {
  shorts: { name: "YouTube Shorts", aspect: [9 / 16, 9 / 16], label: "9:16" },
  reels: { name: "Reels", aspect: [9 / 16, 9 / 16], label: "9:16" },
  tiktok: { name: "TikTok", aspect: [9 / 16, 9 / 16], label: "9:16" },
  // the player is 16:9; wider frames up to scope (2.39:1) are a cinematic choice the player letterboxes itself
  youtube: { name: "YouTube", aspect: [16 / 9, 2.4], label: "16:9 (шире — до 2,39:1)" },
};

/**
 * Off by no more than this share of the aspect is the format: provider and codec sizes divisible by 16 or 32
 * (1920×1088, 368×640 or 832×480: under 2.5 %) stay inside; 4:5, 1:1 and 3:4 for a 9:16 feed do not.
 */
export const ASPECT_TOLERANCE = 0.03;

const ALIASES: Record<string, TargetPlatform> = {
  shorts: "shorts",
  "youtube-shorts": "shorts",
  "yt-shorts": "shorts",
  reels: "reels",
  "instagram-reels": "reels",
  instagram: "reels",
  "facebook-reels": "reels",
  tiktok: "tiktok",
  youtube: "youtube",
  "youtube-long": "youtube",
};

/** A platform name as a caller may give it ("YouTube Shorts", "instagram-reels", "TikTok") → our id, or null. */
export function targetPlatform(x: unknown): TargetPlatform | null {
  if (typeof x !== "string") return null;
  const k = x.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return ALIASES[k] ?? null;
}

const NAMED: Array<[number, string]> = [
  [9 / 16, "9:16"],
  [3 / 4, "3:4"],
  [4 / 5, "4:5"],
  [1, "1:1"],
  [4 / 3, "4:3"],
  [3 / 2, "3:2"],
  [16 / 9, "16:9"],
  [1.85, "1,85:1"],
  [2.39, "2,39:1"],
];

/** An aspect in the words an editor uses («16:9», «4:5»); otherwise «1,62:1». */
export function aspectName(width: number, height: number): string {
  const a = width / height;
  const hit = NAMED.find(([r]) => Math.abs(a / r - 1) <= 0.015);
  return hit ? hit[1] : a >= 1 ? `${a.toFixed(2).replace(".", ",")}:1` : `1:${(1 / a).toFixed(2).replace(".", ",")}`;
}

/** How far the aspect is outside the platform's range (0 inside), as a share of the nearest bound. */
export function aspectOff(width: number, height: number, platform: TargetPlatform): number {
  const a = width / height;
  const [lo, hi] = PLATFORM_FORMATS[platform].aspect;
  return a < lo ? lo / a - 1 : a > hi ? a / hi - 1 : 0;
}

/**
 * The displayed frame (rotation and sample aspect applied) against the platform: a hit over the whole clip,
 * or null when it is the platform's format (within ASPECT_TOLERANCE).
 */
export function aspectMismatch(frame: { width: number; height: number }, platform: TargetPlatform, duration: number): Hit | null {
  const { width, height } = frame;
  if (!(width > 0 && height > 0)) return null;
  const off = aspectOff(width, height, platform);
  if (off <= ASPECT_TOLERANCE) return null;
  const fmt = PLATFORM_FORMATS[platform];
  const a = width / height;
  const verticalFeed = fmt.aspect[1] < 1;
  const consequence = verticalFeed
    ? a > 1
      ? "в вертикальной ленте он будет узкой полосой посередине с полями сверху и снизу"
      : "лента обрежет край кадра или добавит поля"
    : a < 1
      ? "в плеере по бокам будут широкие чёрные поля"
      : "плеер добавит поля по бокам";
  return {
    time: [0, Math.max(0, duration)],
    value: a,
    measured: `кадр ${aspectName(width, height)} (${width}×${height}), а ${fmt.name} показывает на весь экран ${fmt.label}: ${consequence}`,
    confidence: 0.99,
    threshold: { low: fmt.aspect[0] * (1 - ASPECT_TOLERANCE), high: fmt.aspect[1] * (1 + ASPECT_TOLERANCE) },
  };
}
