// YouTube links as text (no React, no DOM: test/logic-ui.mjs checks these directly).

/** One link to a YouTube video (watch, youtu.be, Shorts, live, embed), nothing else around it. */
export function isYouTubeVideoUrl(text: string): boolean {
  return /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com\/(watch\?([^\s#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{11}([?&#][^\s]*)?$/i.test(text.trim());
}

/** The canonical page of a video on YouTube (the attribution link), or null for anything else. */
export function youtubeWatchUrl(videoId: string | null | undefined, isShort = false): string | null {
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  return isShort ? `https://www.youtube.com/shorts/${videoId}` : `https://www.youtube.com/watch?v=${videoId}`;
}
