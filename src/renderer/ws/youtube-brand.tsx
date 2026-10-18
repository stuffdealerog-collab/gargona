// YouTube's attribution (YouTube API Services terms III.F.2.a, note 22 §4.3): wherever Gargona shows
// a YouTube video — the Links lane, the marker's card, the player's slot, the references — the official
// YouTube icon, unchanged, next to a link to the video's page on YouTube.
//
// The icon is YouTube's full-colour icon from YouTube Brand Resources (the 2017 icon: a red #FF0000
// rounded rectangle with a white play triangle), drawn here at its published proportions (159 × 110).
// Rules kept in code: never recoloured, outlined, rotated, animated or tinted by the theme (no
// currentColor, the same in dark, light and high contrast), never smaller than MIN_W × MIN_H, with
// clear space around it, never part of a button that does something else than open YouTube.
// Before the audit submission the owner compares it with the file from YouTube Brand Resources
// (docs/audit/README.md, check 2); if the file differs, its paths replace YT_PATHS and nothing else.
import type { CSSProperties } from "react";
import { youtubeWatchUrl } from "./youtube-url";

/** The icon's published proportions (viewBox) and colours. */
export const YT_VIEWBOX = { w: 159, h: 110 } as const;
export const YT_RED = "#FF0000";
export const YT_WHITE = "#FFFFFF";
export const YT_PATHS = {
  frame: "m154 17.5c-1.82-6.73-7.07-12-13.8-13.8-9.04-3.49-96.6-5.2-122 0.1-6.73 1.82-12 7.07-13.8 13.8-4.08 17.9-4.39 56.6 0.1 74.9 1.82 6.73 7.07 12 13.8 13.8 17.9 4.12 103 4.7 122 0 6.73-1.82 12-7.07 13.8-13.8 4.35-19.5 4.66-55.8-0.1-75z",
  play: "m105 55-40.8-23.4v46.8z",
} as const;
/** Smallest size the icon is drawn at (px): legible, and at least what the branding guidelines ask. */
export const YT_MIN_W = 24;
export const YT_MIN_H = Math.round((YT_MIN_W * YT_VIEWBOX.h) / YT_VIEWBOX.w);

/**
 * YouTube's icon at `width` px (never below YT_MIN_W). Decorative by default (the text next to it
 * names the video); `label` makes it an image with a name.
 */
export function YouTubeIcon({ width = YT_MIN_W, label, className, style }: { width?: number; label?: string; className?: string; style?: CSSProperties }) {
  const w = Math.max(YT_MIN_W, width);
  const h = (w * YT_VIEWBOX.h) / YT_VIEWBOX.w;
  return (
    <svg
      className={className ? `yt-icon ${className}` : "yt-icon"}
      data-yt-icon=""
      viewBox={`0 0 ${YT_VIEWBOX.w} ${YT_VIEWBOX.h}`}
      width={w}
      height={h}
      style={{ flex: "none", display: "block", forcedColorAdjust: "none", ...style }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path d={YT_PATHS.frame} fill={YT_RED} />
      <path d={YT_PATHS.play} fill={YT_WHITE} />
    </svg>
  );
}

export { youtubeWatchUrl };

/**
 * The icon as a link to the video's page (opens the creator's browser: the window's open handler sends
 * https links to the system). `label` is the accessible name, e.g. «Watch on YouTube: <title>».
 */
export function YouTubeLink({ videoId, isShort, label, width = 28, className }: { videoId: string; isShort?: boolean; label: string; width?: number; className?: string }) {
  const href = youtubeWatchUrl(videoId, isShort);
  if (!href) return <YouTubeIcon width={width} className={className} />;
  return (
    <a className={className ? `yt-link ${className}` : "yt-link"} data-yt-link="" href={href} target="_blank" rel="noreferrer noopener" aria-label={label} title={label}>
      <YouTubeIcon width={width} />
    </a>
  );
}
