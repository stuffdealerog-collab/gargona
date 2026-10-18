// gaze-core: Public Telegram channels (t.me/s pages): the page parser and the posting statistics.
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { DAY, rnd, str, quantile, median, compactNum, parseCount, decodeEntities, stripTags, countRe, EMOJI_RE } from "./util";

export interface TgPost {
  id: number;
  url: string;
  date: string | null;
  views: number | null;
  text: string;
  firstLine: string;
  format: Record<string, number>;
  photos: string[];
  videos: { src: string | null; duration: string | null; thumb: string | null }[];
  media: string[];
  linkPreview: { url: string | null; site: string | null; title: string | null } | null;
  forwardedFrom: string | null;
  reactions: { count: number; paid: boolean }[];
  unsupportedMedia: boolean;
  edited: boolean;
  ageDays?: number | null;
}

/** The <div ...> element starting at `from` with its balanced content (inner HTML). */
export function balancedDiv(html: string, from: number): string {
  const open = html.indexOf(">", from);
  if (open < 0) return "";
  let depth = 1;
  const re = /<div\b|<\/div>/gi;
  re.lastIndex = open + 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0][1] === "/") depth--;
    else depth++;
    if (depth === 0) return html.slice(open + 1, m.index);
  }
  return html.slice(open + 1);
}
export const attrUrl = (s: string | undefined) => (s ? decodeEntities(s).replace(/^\/\//, "https://") : null);
export const TG_COUNTERS: Record<string, string> = { subscriber: "subscribers", member: "members", photo: "photos", video: "videos", link: "links", file: "files" };

export function parseTelegramPage(html: string): { channel: any; posts: TgPost[]; nextBefore: number | null } {
  const channel: any = {};
  const t = html.match(/tgme_channel_info_header_title"[^>]*>(?:<span[^>]*>)?([\s\S]*?)<\/(?:span|div)>/);
  if (t) channel.title = stripTags(t[1]);
  const u = html.match(/tgme_channel_info_header_username"[^>]*><a[^>]*>@?([^<]+)<\/a>/);
  if (u) channel.handle = u[1].trim().replace(/^@/, "");
  channel.verified = /tgme_channel_info_header_labels[\s\S]{0,200}verified-icon/.test(html);
  // "1 subscriber", "102 photos": one key per counter, always the plural.
  for (const m of html.matchAll(/counter_value">([^<]+)<\/span>\s*<span class="counter_type">([^<]+)</g)) {
    const type = m[2].trim().toLowerCase();
    channel[TG_COUNTERS[type] || (/^[a-z]+$/.test(type) && !type.endsWith("s") ? `${type}s` : type)] = parseCount(m[1]);
  }
  const di = html.indexOf('class="tgme_channel_info_description"');
  if (di >= 0) channel.description = stripTags(balancedDiv(html, di));
  const nb = html.match(/class="tme_messages_more[^"]*"[^>]*data-before="(\d+)"/) || html.match(/data-before="(\d+)"/);
  const posts: TgPost[] = [];
  const blocks = html.split(/<div class="tgme_widget_message_wrap[\s"]/).slice(1);
  for (const blockRaw of blocks) {
    const block = blockRaw;
    const pid = block.match(/data-post="([^"/]+)\/(\d+)"/);
    if (!pid) continue;
    const id = Number(pid[2]);
    const ti = block.search(/class="tgme_widget_message_text js-message_text"/);
    let raw = ti >= 0 ? balancedDiv(block, ti) : "";
    raw = raw.replace(/<i class="emoji"[^>]*>(?:<b>)?([\s\S]*?)(?:<\/b>)?<\/i>/g, "$1");
    const text = stripTags(raw.replace(/<blockquote[^>]*>/g, "\n").replace(/<\/blockquote>/g, "\n")).replace(/\n{3,}/g, "\n\n");
    const date = block.match(/<time datetime="([^"]+)"/)?.[1] || null;
    // Service messages ("Channel created", a new photo or title) are not posts: no views, no author's
    // text. "Channel created" still tells the channel's age.
    if (/class="tgme_widget_message\b[^"]*\bservice_message\b/.test(block.slice(0, 600))) {
      if (/channel created/i.test(text) && date) channel.createdAt = date;
      channel.serviceMessages = (channel.serviceMessages || 0) + 1;
      if (!channel.handle) channel.handle = pid[1];
      continue;
    }
    const views = parseCount(block.match(/tgme_widget_message_views">([^<]+)</)?.[1]);
    const fmt: Record<string, number> = {
      bold: countRe(raw, /<(b|strong)>/g),
      italic: countRe(raw, /<(i|em)>/g),
      underline: countRe(raw, /<u>/g),
      strike: countRe(raw, /<(s|del)>/g),
      link: countRe(raw, /<a\s/g),
      code: countRe(raw, /<(code|pre)[\s>]/g),
      quote: countRe(raw, /<blockquote/g),
      custom_emoji: countRe(raw, /<tg-emoji/g),
      spoiler: countRe(raw, /tg-spoiler/g),
      hashtag: countRe(text, /(^|\s)#[\p{L}_][\p{L}\p{N}_]*/gu),
      mention: countRe(text, /(^|\s)@[A-Za-z0-9_]{4,}/g),
    };
    const photos = [...block.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/g)].map((m) => attrUrl(m[1])!);
    const players = [...block.matchAll(/<a class="tgme_widget_message_video_player[\s\S]*?<\/a>/g)].map((m) => m[0]);
    const videos = players.map((p) => ({ src: attrUrl(p.match(/<video[^>]*src="([^"]+)"/)?.[1]), duration: p.match(/js-message_video_duration">([^<]+)</)?.[1]?.trim() || null, thumb: attrUrl(p.match(/tgme_widget_message_video_thumb"[^>]*background-image:url\('([^']+)'\)/)?.[1]) }));
    const media: string[] = [];
    if (photos.length) media.push("photo");
    if (videos.length) media.push("video");
    if (/tgme_widget_message_grouped_wrap/.test(block)) media.push("album");
    if (/tgme_widget_message_roundvideo/.test(block)) media.push("round_video");
    if (/tgme_widget_message_voice/.test(block)) media.push("voice");
    if (/tgme_widget_message_document/.test(block)) media.push("document");
    if (/tgme_widget_message_poll/.test(block)) media.push("poll");
    if (/tgme_widget_message_sticker/.test(block)) media.push("sticker");
    if (/tgme_widget_message_location/.test(block)) media.push("location");
    let linkPreview: TgPost["linkPreview"] = null;
    const lp = block.match(/<a class="tgme_widget_message_link_preview"[^>]*href="([^"]+)"[\s\S]*?<\/a>/);
    if (lp) linkPreview = { url: attrUrl(lp[1]), site: stripTags(lp[0].match(/link_preview_site_name[^>]*>([\s\S]*?)<\/div>/)?.[1] || "") || null, title: stripTags(lp[0].match(/link_preview_title[^>]*>([\s\S]*?)<\/div>/)?.[1] || "") || null };
    const fwd = block.match(/tgme_widget_message_forwarded_from[\s\S]*?<(?:a|span)[^>]*>([\s\S]*?)<\/(?:a|span)>/);
    const reactions = [...block.matchAll(/<span class="tgme_reaction( tgme_reaction_paid)?">([\s\S]*?)<\/span>/g)].map((m) => ({ count: parseCount(stripTags(m[2])) ?? 0, paid: !!m[1] }));
    // The web preview always carries a hidden "not supported" fallback; it only counts outside the
    // video player and the generic fallback container.
    const supported = block.replace(/<a class="tgme_widget_message_video_player[\s\S]*?<\/a>/g, "").replace(/<div class="media_not_supported_cont">[\s\S]*$/, "");
    const unsupportedMedia = /message_media_not_supported/.test(supported);
    const meta = block.slice(block.indexOf("tgme_widget_message_meta"));
    posts.push({
      id,
      url: `https://t.me/${pid[1]}/${id}`,
      date,
      views,
      text,
      firstLine: str(text.split("\n").find((l) => l.trim()) || "", 200),
      format: fmt,
      photos,
      videos,
      media,
      linkPreview,
      forwardedFrom: fwd ? stripTags(fwd[1]) : null,
      reactions,
      unsupportedMedia,
      edited: /\bedited\b/.test(meta.slice(0, 400)),
    });
    if (!channel.handle) channel.handle = pid[1];
  }
  return { channel, posts, nextBefore: nb ? Number(nb[1]) : null };
}

/** Below this many days of posts a posting rate means nothing (19 minutes once read as 4236 a week). */
export const TG_MIN_SPAN_DAYS = 2;
/** A channel whose whole history is younger than this has no posting rhythm yet. */
export const TG_YOUNG_DAYS = 7;

/**
 * Posting stats. `opts.complete` says the posts are the channel's whole history (no older page);
 * with channel.createdAt (the "Channel created" service message) that tells a young channel.
 */
export function telegramStats(posts: TgPost[], channel: any, now = Date.now(), opts: { complete?: boolean } = {}) {
  const P = posts.slice().sort((a, b) => a.id - b.id);
  const dated = P.filter((p) => p.date).map((p) => ({ p, d: Date.parse(p.date!) }));
  const gaps: number[] = [];
  for (let i = 1; i < dated.length; i++) gaps.push((dated[i].d - dated[i - 1].d) / DAY);
  const span = dated.length > 1 ? (dated[dated.length - 1].d - dated[0].d) / DAY : 0;
  const born = channel.createdAt ? Date.parse(channel.createdAt) : opts.complete && dated.length ? dated[0].d : NaN;
  const ageDays = isFinite(born) ? (now - born) / DAY : null;
  const young = ageDays !== null && ageDays < TG_YOUNG_DAYS;
  const rateNote = young ? `the channel is only ${rnd(ageDays, 1)} days old: no posting rhythm yet` : span < TG_MIN_SPAN_DAYS ? `the posts span only ${span < 1 ? `${Math.max(1, Math.round(span * 24 * 60))} min` : `${rnd(span, 1)} days`}: too short to tell a posting rate (read more posts)` : null;
  const lens = P.map((p) => p.text.length);
  const totalChars = lens.reduce((a, b) => a + b, 0);
  const emoji = P.reduce((s, p) => s + countRe(p.text, EMOJI_RE) + (p.format.custom_emoji || 0), 0);
  const mature = P.filter((p) => p.views !== null && p.date && now - Date.parse(p.date) >= 3 * DAY);
  const viewsMed = median(mature.map((p) => p.views as number));
  const subs = channel.subscribers || channel.subscriber || null;
  const formatShare: Record<string, number> = {};
  for (const k of ["bold", "italic", "link", "code", "quote", "custom_emoji", "spoiler", "hashtag", "mention"]) formatShare[k] = rnd(P.filter((p) => (p.format[k] || 0) > 0).length / Math.max(1, P.length), 2)!;
  const mediaMix: Record<string, number> = { text_only: 0, photo: 0, video: 0, album: 0, link_preview: 0, document: 0, voice: 0, round_video: 0, poll: 0 };
  for (const p of P) {
    if (!p.media.length && !p.linkPreview) mediaMix.text_only++;
    for (const m of p.media) if (m in mediaMix) mediaMix[m]++;
    if (p.linkPreview) mediaMix.link_preview++;
  }
  // Outliers: views / median of neighbours (±30 posts) that are at least 3 days old.
  const outliers = mature
    .map((p) => {
      const i = P.indexOf(p);
      const nb = P.slice(Math.max(0, i - 30), i + 31).filter((x) => x !== p && mature.includes(x)).map((x) => x.views as number);
      const m = median(nb);
      return { url: p.url, views: p.views, score: m ? rnd((p.views as number) / m, 1) : null, firstLine: p.firstLine.slice(0, 100) };
    })
    .filter((x) => x.score !== null)
    .sort((a, b) => (b.score as number) - (a.score as number))
    .slice(0, 5);
  const byHour = new Map<number, number[]>();
  for (const { p, d } of dated) {
    const h = new Date(d).getUTCHours();
    if (!byHour.has(h)) byHour.set(h, []);
    if (p.views !== null && now - d >= 3 * DAY) byHour.get(h)!.push(p.views);
  }
  const postingHoursUtc = [...byHour.entries()].sort((a, b) => b[1].length - a[1].length || a[0] - b[0]).slice(0, 3).map(([h]) => h);
  const bestHoursUtc = [...byHour.entries()].filter(([, v]) => v.length >= 2).sort((a, b) => (median(b[1]) || 0) - (median(a[1]) || 0)).slice(0, 3).map(([h]) => h);
  const tz = -new Date().getTimezoneOffset() / 60;
  const reactionsPerView = mature.filter((p) => p.reactions.length).map((p) => p.reactions.reduce((s, r) => s + r.count, 0) / (p.views as number));
  const headlineEmojiShare = P.length ? rnd(P.filter((p) => /^\s*\p{Extended_Pictographic}/u.test(p.firstLine) || /^<tg-emoji/.test(p.firstLine)).length / P.length, 2) : null;
  const tags = new Map<string, number>();
  for (const p of P) for (const m of p.text.matchAll(/(?:^|\s)(#[\p{L}_][\p{L}\p{N}_]*)/gu)) tags.set(m[1].toLowerCase(), (tags.get(m[1].toLowerCase()) || 0) + 1);
  const domains = new Map<string, number>();
  for (const p of P) {
    const u = p.linkPreview?.url;
    if (!u) continue;
    try {
      const h = new URL(u).hostname.replace(/^www\./, "");
      domains.set(h, (domains.get(h) || 0) + 1);
    } catch {
      /* ignore */
    }
  }
  const CTA = /подпис|ссылк|жми|переход|читай|смотри|регистр|пиши|join|subscribe|link|click|sign up|register|read more|obuna|havola|bosing|qo'shiling/iu;
  const lastLines = new Map<string, number>();
  for (const p of P) {
    const lines = p.text.split("\n").map((l) => l.trim()).filter(Boolean);
    const last = lines[lines.length - 1];
    if (last && lines.length > 1) lastLines.set(last.slice(0, 80), (lastLines.get(last.slice(0, 80)) || 0) + 1);
  }
  const ctaPatterns = [...lastLines.entries()].filter(([l, n]) => n >= 2 || CTA.test(l)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l, n]) => `${l} (×${n})`);
  return {
    posts: P.length,
    spanDays: rnd(span, 1),
    postsPerWeek: !rateNote && span > 0 ? rnd((P.length - 1) / (span / 7), 1) : null,
    rateNote,
    channelAgeDays: ageDays !== null ? rnd(ageDays, 1) : null,
    youngChannel: young,
    medianGapDays: rateNote ? null : rnd(median(gaps), 2),
    textLen: { median: rnd(median(lens), 0), p90: rnd(quantile(lens, 0.9), 0) },
    firstLineLen: rnd(median(P.map((p) => p.firstLine.length)), 0),
    paragraphs: rnd(median(P.map((p) => p.text.split(/\n\s*\n/).filter((x) => x.trim()).length)), 0),
    emojiPer100: rnd((100 * emoji) / Math.max(1, totalChars), 2),
    headlineEmojiShare,
    formatShare,
    mediaMix,
    views: { median: viewsMed, basis: `${mature.length} posts 3+ days old` },
    errMedian: viewsMed && subs ? rnd(viewsMed / subs, 3) : null,
    reactionsPerView: rnd(median(reactionsPerView), 4),
    outliers,
    top: P.filter((p) => p.views !== null).sort((a, b) => (b.views as number) - (a.views as number)).slice(0, 5).map((p) => ({ url: p.url, views: p.views, firstLine: p.firstLine.slice(0, 100) })),
    postingHoursUtc,
    bestHoursUtc,
    bestHoursLocal: bestHoursUtc.map((h) => (((h + tz) % 24) + 24) % 24),
    localUtcOffset: tz,
    hashtags: [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${t} ×${n}`),
    linkDomains: [...domains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([d, n]) => `${d} ×${n}`),
    ctaPatterns,
    forwardedShare: rnd(P.filter((p) => p.forwardedFrom).length / Math.max(1, P.length), 2),
    unsupportedMedia: P.filter((p) => p.unsupportedMedia).length,
  };
}

export function telegramSummary(t: any, maxPosts = 25): string {
  const c = t.channel;
  const s = t.stats;
  const L = [`Telegram ${c.title ? `"${c.title}" ` : ""}@${c.handle}${c.verified ? " ✓" : ""} · ${compactNum(c.subscribers)} subscribers${c.description ? ` · ${c.description.slice(0, 160)}` : ""}`];
  const rate = s.postsPerWeek !== null ? `${s.postsPerWeek} posts/week (median gap ${s.medianGapDays ?? "?"} d)` : `posting rate not estimated (${s.youngChannel ? `channel ${s.channelAgeDays} days old` : "too short a span"})`;
  const views = s.views.median !== null ? `views median ${compactNum(s.views.median)} (${s.views.basis})` : "views still growing (no post 3+ days old)";
  L.push(`${s.posts} posts over ${s.spanDays} days${t.query ? ` matching "${t.query}"` : ""} · ${rate} · ${views}${s.errMedian !== null ? ` · ERR ${Math.round(s.errMedian * 100)}%` : ""}${s.reactionsPerView !== null ? ` · reactions/view ${s.reactionsPerView}` : ""}`);
  L.push(`Text: median ${s.textLen.median} chars (p90 ${s.textLen.p90}) · first line ~${s.firstLineLen} chars · ${s.paragraphs} paragraph(s) · ${s.emojiPer100} emoji per 100 chars · emoji-led headline in ${Math.round((s.headlineEmojiShare || 0) * 100)}%`);
  L.push(`Formatting share: ${Object.entries(s.formatShare).filter(([, v]) => (v as number) > 0).map(([k, v]) => `${k} ${Math.round((v as number) * 100)}%`).join(" · ") || "plain"}`);
  L.push(`Media mix: ${Object.entries(s.mediaMix).filter(([, v]) => (v as number) > 0).map(([k, v]) => `${k} ${v}`).join(" · ")}${s.forwardedShare ? ` · forwarded ${Math.round(s.forwardedShare * 100)}%` : ""}`);
  L.push(`Posting hours UTC: ${s.postingHoursUtc.join(", ") || "?"} · best by views UTC ${s.bestHoursUtc.join(", ") || "?"} (local ${s.bestHoursLocal.join(", ") || "?"}, UTC${s.localUtcOffset >= 0 ? "+" : ""}${s.localUtcOffset})`);
  if (s.outliers.length) L.push(`Outliers (views ÷ neighbours): ${s.outliers.map((o: any) => `×${o.score} ${o.url} "${o.firstLine.slice(0, 60)}"`).join(" · ")}`);
  if (s.hashtags.length) L.push(`Hashtags: ${s.hashtags.join(", ")}`);
  if (s.linkDomains.length) L.push(`Links to: ${s.linkDomains.join(", ")}`);
  if (s.ctaPatterns.length) L.push(`Recurring endings / CTAs: ${s.ctaPatterns.join(" · ")}`);
  L.push("Posts (newest first):");
  for (const p of t.posts.slice(0, maxPosts)) {
    const media = [...p.media, p.linkPreview ? "link" : ""].filter(Boolean).join("+");
    L.push(`  ${p.id} ${p.date ? p.date.slice(0, 16).replace("T", " ") : "?"} · ${compactNum(p.views)} views${media ? ` · ${media}` : ""}${p.videos.some((v: any) => v.duration) ? ` (${p.videos.map((v: any) => v.duration).filter(Boolean).join(", ")})` : ""} · ${p.text.replace(/\s+/g, " ").slice(0, 160) || "(no text)"}`);
  }
  if (t.posts.length > maxPosts) L.push(`  … ${t.posts.length - maxPosts} more in the result`);
  if (t.next_before) L.push(`Older posts: before=${t.next_before}`);
  if (t.warnings?.length) L.push(`Notes: ${t.warnings.join(" | ")}`);
  return L.join("\n");
}
