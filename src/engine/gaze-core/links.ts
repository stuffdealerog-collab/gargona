// gaze-core: YouTube addresses and metadata (note 22, variant C): link parsing, channel sources, the hosts
// Gargona never fetches from, API metadata as Gargona may keep it, and link markers (someone's video
// as a note on the timeline: no frames, no sound).
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { DAY, clamp, num, rnd, str, hms, GazeError } from "./util";
import { aspectLabel } from "./measure";

/** Video id from any YouTube link form (watch, youtu.be, shorts, embed, live) or a bare 11-char id. */
export function parseYouTubeId(input: string): string | null {
  const v = String(input || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1, 12);
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return null;
  const q = u.searchParams.get("v");
  if (q && /^[A-Za-z0-9_-]{11}$/.test(q)) return q;
  const m = u.pathname.match(/^\/(?:shorts|embed|live|v|e)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
  return m ? m[1] : null;
}

export interface ChannelRef {
  platform: "youtube" | "telegram";
  handle: string;
  url: string;
}

/**
 * A channel from what the creator typed. A bare "@name" means Telegram (the common case in RU/UZ
 * niches) unless platform says youtube; YouTube channels come as links, @handles with
 * platform=youtube, or UC… ids.
 */
export function parseChannelSource(input: string, platform?: string): ChannelRef {
  const v = String(input || "").trim();
  if (!v) throw new GazeError("BAD_SOURCE", "source is empty", "Pass a youtube.com/@handle link, a UC… channel id or a t.me/<channel> link");
  const want = platform === "youtube" || platform === "telegram" ? platform : undefined;
  if (/^UC[A-Za-z0-9_-]{22}$/.test(v)) return { platform: "youtube", handle: v, url: `https://www.youtube.com/channel/${v}` };
  let u: URL | null = null;
  if (/[./]/.test(v) && !/^@/.test(v)) {
    try {
      u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
    } catch {
      u = null;
    }
  }
  if (u) {
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    if (host === "t.me" || host === "telegram.me" || host === "telegram.dog") {
      const parts = u.pathname.split("/").filter(Boolean);
      const name = parts[0] === "s" ? parts[1] : parts[0];
      if (!name || !/^[A-Za-z0-9_]{3,64}$/.test(name)) throw new GazeError("BAD_SOURCE", `not a public channel link: ${v}`, "Use t.me/<channel>; private invite links (t.me/+…) cannot be read");
      return { platform: "telegram", handle: name, url: `https://t.me/s/${name}` };
    }
    if (/(^|\.)youtube\.com$/.test(host)) {
      const p = u.pathname.split("/").filter(Boolean);
      if (p[0]?.startsWith("@")) return { platform: "youtube", handle: decodeURIComponent(p[0]), url: `https://www.youtube.com/${p[0]}` };
      if (p[0] === "channel" && p[1]) return { platform: "youtube", handle: p[1], url: `https://www.youtube.com/channel/${p[1]}` };
      if ((p[0] === "c" || p[0] === "user") && p[1]) return { platform: "youtube", handle: p[1], url: `https://www.youtube.com/${p[0]}/${p[1]}` };
      throw new GazeError("BAD_SOURCE", `not a channel link: ${v}`, "Use youtube.com/@handle or youtube.com/channel/UC…");
    }
    throw new GazeError("BAD_SOURCE", `unsupported source: ${v}`, "channel_style reads YouTube and public Telegram channels");
  }
  const name = v.replace(/^@/, "");
  if (want === "youtube") {
    if (!/^[\p{L}\p{N}._-]{2,100}$/u.test(name)) throw new GazeError("BAD_SOURCE", `not a YouTube handle: ${v}`);
    return { platform: "youtube", handle: `@${name}`, url: `https://www.youtube.com/@${encodeURIComponent(name)}` };
  }
  if (!/^[A-Za-z0-9_]{3,64}$/.test(name)) throw new GazeError("BAD_SOURCE", `not a Telegram channel name: ${v}`, "For YouTube pass platform \"youtube\" or a youtube.com/@handle link");
  return { platform: "telegram", handle: name, url: `https://t.me/s/${name}` };
}

/**
 * Hosts of YouTube's pages, player, media and images. Gargona never fetches from them (note 22 §4.1):
 * the only YouTube traffic is the official embedded player the creator starts, and the API gateway.
 */
export const YOUTUBE_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com|ytimg\.com|youtubei\.googleapis\.com|youtube\.googleapis\.com)$/i;

/** Whether an address (with or without a scheme) points at one of YOUTUBE_HOSTS. */
export function isYouTubeUrl(input: string): boolean {
  const v = String(input || "").trim();
  if (!v) return false;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    return YOUTUBE_HOSTS.test(u.hostname.replace(/\.$/, ""));
  } catch {
    return false;
  }
}

/** "90", "90s", "1m30s", "1h2m3s", "1:30", "1:02:03" -> seconds; anything else -> null. */
export function parseTimecode(v: string | number | null | undefined): number | null {
  if (typeof v === "number") return isFinite(v) && v >= 0 ? v : null;
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?s?$/.test(s)) return Number(s.replace(/s$/, ""));
  const hms = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] || 0) * 3600 + Number(hms[2] || 0) * 60 + Number(hms[3] || 0);
  const colon = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (colon) return Number(colon[1] || 0) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
  return null;
}

export interface YouTubeLink {
  id: string;
  /** The canonical page of the video (what the card links to). */
  url: string;
  /** t= / start= of the link: the creator's in point. */
  start: number | null;
  end: number | null;
  /** A /shorts/ link: vertical. */
  isShort: boolean;
}

/** A YouTube video link with the moment it points at. Nothing is fetched. */
export function parseYouTubeLink(input: string): YouTubeLink | null {
  const id = parseYouTubeId(input);
  if (!id) return null;
  const v = String(input || "").trim();
  let u: URL | null = null;
  try {
    u = /^[A-Za-z0-9_-]{11}$/.test(v) ? null : new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    u = null;
  }
  const hashT = u?.hash.match(/[#&]t=([^&]+)/)?.[1];
  const start = parseTimecode(u?.searchParams.get("t") ?? u?.searchParams.get("start") ?? hashT ?? null);
  const end = parseTimecode(u?.searchParams.get("end") ?? null);
  const isShort = !!u && /^\/shorts\//i.test(u.pathname);
  return { id, url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`, start, end: end !== null && start !== null && end <= start ? null : end, isShort };
}

/** "0.10.2" > "0.9.9": numeric parts compared in order (a pre-release tail is ignored). */
export function versionBelow(v: string, min: string): boolean {
  const p = (x: string) => String(x || "").split(/[.+-]/).slice(0, 3).map((n) => Number(n) || 0);
  const [a, b] = [p(v), p(min)];
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
  return false;
}

/** What Gargona may keep about a YouTube video: API metadata, at most 30 days. */
export interface YtMeta {
  id: string;
  title: string | null;
  channel: string | null;
  channelId: string | null;
  duration: number | null;
  published: string | null;
  views: number | null;
  /** status.license: "youtube" or "creativeCommon". */
  license: string | null;
  lang: string | null;
  embeddable: boolean | null;
  /** From player.embedWidth/embedHeight when YouTube knows the proportions; else null (the player's 4:3 default). */
  aspect: string | null;
  chapters: { t: number; title: string }[];
  fetchedAt: number;
}

export const isoDuration = (s: string) => {
  const m = String(s || "").match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  return m ? num(m[1], 0) * 86400 + num(m[2], 0) * 3600 + num(m[3], 0) * 60 + num(m[4], 0) : null;
};

export function normYtMeta(x: any): YtMeta | null {
  const id = typeof x?.id === "string" ? x.id : x?.id?.videoId;
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const sn = x.snippet || {};
  const durRaw = x.duration ?? x.contentDetails?.duration;
  const duration = typeof durRaw === "number" ? durRaw : typeof durRaw === "string" ? (/^P/.test(durRaw) ? isoDuration(durRaw) : num(durRaw, NaN)) : NaN;
  const w = num(x.embedWidth ?? x.player?.embedWidth, 0);
  const h = num(x.embedHeight ?? x.player?.embedHeight, 0);
  const published = String(x.publishedAt ?? sn.publishedAt ?? "").slice(0, 10) || null;
  return {
    id,
    title: x.title ?? sn.title ? str(x.title ?? sn.title, 300) : null,
    channel: x.channelTitle ?? x.channel ?? sn.channelTitle ? str(x.channelTitle ?? x.channel ?? sn.channelTitle, 200) : null,
    channelId: x.channelId ?? sn.channelId ?? null,
    duration: isFinite(duration as number) ? (duration as number) : null,
    published,
    views: num(x.viewCount ?? x.views ?? x.statistics?.viewCount, NaN) || null,
    license: x.license ?? x.status?.license ?? null,
    lang: x.defaultLanguage ?? x.defaultAudioLanguage ?? sn.defaultLanguage ?? null,
    embeddable: typeof (x.embeddable ?? x.status?.embeddable) === "boolean" ? (x.embeddable ?? x.status?.embeddable) : null,
    aspect: aspectLabel(w, h),
    chapters: Array.isArray(x.chapters) ? x.chapters.filter((c: any) => c && typeof c.title === "string").map((c: any) => ({ t: rnd(num(c.t ?? c.start, 0), 1)!, title: str(c.title, 120) })).slice(0, 60) : [],
    fetchedAt: Date.now(),
  };
}

/** A top-level comment as Gargona keeps it: the audience's words, no author, no derived metrics. */
export interface YtComment {
  text: string;
  likes: number | null;
  replies: number | null;
  published: string | null;
}

/** The creator asked for what used to need a download: said plainly, with the lawful ways to the file. */
export const NO_DOWNLOAD_NOTE =
  "Gargona does not download YouTube videos (YouTube's terms do not allow it): no frames, sound, transcript or measurements of someone else's video. Lawful ways: put a link marker on the timeline (link_marker_add) and watch the moment in the official player; get the file from the author (or an agency or stock licence); your own video: download it in YouTube Studio and analyse the file (media_analyze_style)";

export const LINK_MARKER_ROLE = "link-marker";
export type LinkLayout = "full" | "pip" | "crop916";

export interface LinkMarker {
  id: string;
  platform: "youtube";
  videoId: string;
  url: string;
  /** user_pasted (the creator's link), web (found by Claude's web search), api_search (picked from the gateway's search). */
  origin: "user_pasted" | "web" | "api_search";
  in: number;
  out: number;
  timelineStart: number;
  /** The creator's caption for the placeholder of a draft export (never YouTube's title). */
  caption: string;
  layout: LinkLayout;
  aspect: string | null;
  isShort: boolean;
  notes: { t: number; text: string }[];
  /** API metadata (≤ 30 days; refreshed when shown), or null without the gateway. */
  meta: { title: string | null; channel: string | null; channelId: string | null; duration: number | null; license: string | null; lang: string | null; fetchedAt: number } | null;
  /** Phase 1 (rights log, upload link): none until then. */
  request: "none";
  fileAssetId: string | null;
  createdBy: "user" | "claude";
  createdAt: number;
  updatedAt: number;
}

export const LAYOUTS: LinkLayout[] = ["full", "pip", "crop916"];

/** API metadata is never shown or kept past 30 days (III.E.4.b) and is refreshed when a week old. */
export const META_TTL = 30 * DAY;
export const META_REFRESH = 7 * DAY;
export const metaFresh = (m: { fetchedAt?: number } | null | undefined, now = Date.now()) => !!m && typeof m.fetchedAt === "number" && now - m.fetchedAt <= META_TTL;
export const markerMeta = (meta: YtMeta): LinkMarker["meta"] => ({ title: meta.title, channel: meta.channel, channelId: meta.channelId, duration: meta.duration, license: meta.license, lang: meta.lang, fetchedAt: meta.fetchedAt });

/** A link marker as the project shows it: the marker, its reference id and a title. */
export type LinkMarkerView = LinkMarker & { refId: string; title: string };

/** A marker's public shape (what link_marker_list and the timeline read); metadata past 30 days is left out. */
export function linkMarkerView(r: any, now = Date.now()): LinkMarkerView | null {
  const m = r?.linkMarker;
  if (r?.role !== LINK_MARKER_ROLE || !m || typeof m.videoId !== "string") return null;
  const meta = metaFresh(m.meta, now) ? m.meta : null;
  return { ...m, meta, refId: r.id, title: meta?.title || m.caption || `YouTube ${m.videoId}` };
}

export function linkMarkersText(list: LinkMarkerView[]): string {
  if (!list.length) return "No link markers in this project. link_marker_add puts someone's YouTube video on the timeline's Links lane (a note: no frames, no sound, not exported).";
  const L = [`Link markers (${list.length}) on the Links lane — notes for the edit, not clips: no frames or sound, not exported:`];
  for (const m of list) {
    const meta = m.meta ? ` "${m.meta.title || "?"}" by ${m.meta.channel || "?"}${m.meta.license === "creativeCommon" ? " (CC BY)" : ""}` : "";
    L.push(`  [${m.id}] at ${hms(m.timelineStart, 1)} · YouTube ${m.videoId}${meta} · ${hms(m.in, 1)}–${hms(m.out, 1)} (${rnd(m.out - m.in, 1)} s) · layout ${m.layout}${m.isShort ? " · Shorts" : ""}${m.caption ? ` · caption "${m.caption}"` : ""} · ${m.url}`);
    for (const n of m.notes.slice(0, 6)) L.push(`      note at ${hms(n.t, 1)}: ${n.text}`);
  }
  L.push("The file of a fragment comes from a lawful source: the author (ask them), an agency or stock licence, or the creator's own video downloaded in YouTube Studio. Gargona never downloads it.");
  return L.join("\n");
}

export const secOf = (v: any): number | null => (v === undefined || v === null || v === "" ? null : parseTimecode(v));

/** The marker after applying a patch (in/out kept inside the video, at least 0.5 s long). */
export function fitMarker(m: LinkMarker, q: any): LinkMarker {
  const out: LinkMarker = { ...m, notes: m.notes.slice() };
  const inP = secOf(q.in);
  const outP = secOf(q.out);
  if (inP !== null) out.in = inP;
  if (outP !== null) out.out = outP;
  if (inP !== null && outP === null && out.out <= out.in) out.out = out.in + Math.max(0.5, m.out - m.in);
  const D = out.meta?.duration;
  if (D && D > 0) {
    out.in = clamp(out.in, 0, Math.max(0, D - 0.5));
    out.out = clamp(out.out, out.in + 0.5, D);
  }
  if (out.out < out.in + 0.5) out.out = out.in + 0.5;
  out.in = rnd(out.in, 2)!;
  out.out = rnd(out.out, 2)!;
  const ts = secOf(q.timelineStart);
  if (ts !== null) out.timelineStart = rnd(Math.max(0, ts), 3)!;
  if (typeof q.caption === "string") out.caption = str(q.caption, 120).trim();
  if (LAYOUTS.includes(q.layout)) out.layout = q.layout;
  const note = typeof q.note === "string" ? q.note.trim() : "";
  // At most 40 notes either way: a new one pushes the oldest out.
  if (note) out.notes = [...out.notes, { t: rnd(secOf(q.noteAt) ?? out.in, 2)!, text: str(note, 500) }].slice(-40);
  if (Array.isArray(q.notes)) out.notes = q.notes.filter((n: any) => n && typeof n.text === "string" && n.text.trim()).map((n: any) => ({ t: rnd(secOf(n.t) ?? out.in, 2)!, text: str(n.text, 500) })).slice(0, 40);
  out.updatedAt = Date.now();
  return out;
}
