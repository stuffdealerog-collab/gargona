// «Покажите ваш канал»: recognise a YouTube or Telegram link (or a bare @handle) without a network call.
import type { ChannelRef } from "./types";

const TG_NAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const YT_HANDLE = /^[A-Za-z0-9._-]{3,30}$/;

/** null = empty input; "invalid" = text that is not a channel link; otherwise the parsed reference. */
export function parseChannel(raw: string): ChannelRef | "invalid" | null {
  const s = raw.trim();
  if (!s) return null;
  // bare @name: Telegram is the creators' home channel here; YouTube links carry their host
  const bare = /^@([A-Za-z0-9_.-]+)$/.exec(s);
  if (bare) {
    const name = bare[1];
    return TG_NAME.test(name) ? { kind: "telegram", handle: `@${name}`, url: `https://t.me/${name}` } : "invalid";
  }
  const tgScheme = /^tg:\/\/resolve\?domain=([A-Za-z0-9_]+)/i.exec(s);
  if (tgScheme && TG_NAME.test(tgScheme[1])) return { kind: "telegram", handle: `@${tgScheme[1]}`, url: `https://t.me/${tgScheme[1]}` };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return "invalid";
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "t.me" || host === "telegram.me" || host === "telegram.dog") {
    const name = parts[0] === "s" ? parts[1] : parts[0];
    if (name && TG_NAME.test(name) && name.toLowerCase() !== "joinchat") return { kind: "telegram", handle: `@${name}`, url: `https://t.me/${name}` };
    return "invalid";
  }
  if (host === "youtube.com" || host === "music.youtube.com") {
    const first = parts[0] ?? "";
    if (first.startsWith("@") && YT_HANDLE.test(first.slice(1))) return { kind: "youtube", handle: first, url: `https://www.youtube.com/${first}` };
    if ((first === "channel" || first === "c" || first === "user") && parts[1]) {
      const id = parts[1];
      const handle = first === "channel" && id.length > 12 ? `${id.slice(0, 10)}…` : id;
      return { kind: "youtube", handle, url: `https://www.youtube.com/${first}/${id}` };
    }
    const v = u.searchParams.get("v");
    if ((first === "watch" && v) || first === "shorts" || first === "live") {
      const id = v ?? parts[1] ?? "";
      return id ? { kind: "youtube", handle: id.length > 12 ? `${id.slice(0, 11)}…` : id, url: u.href, video: true } : "invalid";
    }
    return "invalid";
  }
  if (host === "youtu.be" && parts[0]) return { kind: "youtube", handle: parts[0], url: `https://youtu.be/${parts[0]}`, video: true };
  return "invalid";
}
