// Formats, sizes, reference-link parsing and small text helpers for Home and the New Project sheet.
import type { FormatId, ReferenceLink } from "./types";

export interface FormatSpec {
  id: FormatId;
  /** aspect ratio w / h */
  ratio: number;
  /** size at 1080p quality */
  width: number;
  height: number;
  /** core dictionary key with the platform names («Shorts, Reels, TikTok») */
  platforms: "format.9x16" | "format.16x9" | "format.1x1" | "format.4x5";
}

/** The four formats in the order the tiles show them (§5.3: vertical first, the Reels audience). */
export const FORMATS: readonly FormatSpec[] = [
  { id: "9:16", ratio: 9 / 16, width: 1080, height: 1920, platforms: "format.9x16" },
  { id: "16:9", ratio: 16 / 9, width: 1920, height: 1080, platforms: "format.16x9" },
  { id: "1:1", ratio: 1, width: 1080, height: 1080, platforms: "format.1x1" },
  { id: "4:5", ratio: 4 / 5, width: 1080, height: 1350, platforms: "format.4x5" },
];

export const formatSpec = (id: FormatId): FormatSpec => FORMATS.find((f) => f.id === id) ?? FORMATS[0];

/** Closest of the four formats for a project size (4K 16:9 → "16:9"). */
export function formatOf(width: number, height: number): FormatId {
  const r = width / Math.max(1, height);
  let best = FORMATS[0];
  for (const f of FORMATS) if (Math.abs(Math.log(f.ratio / r)) < Math.abs(Math.log(best.ratio / r))) best = f;
  return best.id;
}

/** Label shown on cards: the exact ratio when it is one of ours, otherwise W×H. */
export function formatLabel(width: number, height: number): string {
  const id = formatOf(width, height);
  const f = formatSpec(id);
  return Math.abs(f.ratio - width / Math.max(1, height)) < 0.01 ? id : `${width}×${height}`;
}

export type Quality = "720" | "1080" | "1440" | "2160";
export const QUALITIES: readonly Quality[] = ["720", "1080", "1440", "2160"];
export const qualityLabel = (q: Quality): string => (q === "2160" ? "4K" : `${q}p`);

/** Output size for a format at a quality: the short side is the quality, sizes are even. */
export function sizeFor(id: FormatId, q: Quality): { width: number; height: number } {
  const f = formatSpec(id);
  const short = Number(q);
  const even = (n: number) => Math.round(n / 2) * 2;
  if (f.ratio >= 1) return { width: even(short * f.ratio), height: short };
  // 4:5 and 9:16: the short side is the width
  return { width: short, height: even(short / f.ratio) };
}

export const FPS_OPTIONS = ["24", "25", "30", "60"] as const;
export type FpsOption = (typeof FPS_OPTIONS)[number];

/** «1080 × 1920» with thin no-break spaces (numbers in labels never break). */
export function sizeText(w: number, h: number): string {
  return `${w}\u202F×\u202F${h}`;
}

// ── reference links (§5.3: a pasted YouTube or t.me URL becomes a reference chip) ──

const YT_HOSTS = /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be)$/i;
const TG_HOSTS = /^(?:www\.)?(?:t\.me|telegram\.me)$/i;

/** Parse one YouTube or Telegram link; null for anything else. */
export function parseReference(raw: string): ReferenceLink | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) {
    if (/^(?:www\.|m\.)?(?:youtube\.com|youtu\.be|t\.me|telegram\.me)\//i.test(s)) s = "https://" + s;
    else if (/^@[\w.-]{3,}$/.test(s)) return null; // a bare @handle is ambiguous
    else return null;
  }
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname;
  const parts = u.pathname.split("/").filter(Boolean);
  if (YT_HOSTS.test(host)) {
    if (/youtu\.be$/i.test(host) && parts[0]) return { url: u.href, kind: "youtube-video", handle: parts[0].slice(0, 11) };
    if (parts[0]?.startsWith("@")) return { url: u.href, kind: "youtube-channel", handle: decodeURIComponent(parts[0]) };
    if ((parts[0] === "c" || parts[0] === "channel" || parts[0] === "user") && parts[1]) return { url: u.href, kind: "youtube-channel", handle: decodeURIComponent(parts[1]) };
    if (parts[0] === "watch" && u.searchParams.get("v")) return { url: u.href, kind: "youtube-video", handle: u.searchParams.get("v")!.slice(0, 11) };
    if ((parts[0] === "shorts" || parts[0] === "live") && parts[1]) return { url: u.href, kind: "youtube-video", handle: parts[1].slice(0, 11) };
    return null;
  }
  if (TG_HOSTS.test(host) && parts[0] && !["joinchat", "addstickers", "share"].includes(parts[0]) && !parts[0].startsWith("+")) {
    const name = parts[0] === "s" && parts[1] ? parts[1] : parts[0];
    if (!/^[A-Za-z][\w]{3,}$/.test(name)) return null;
    return { url: u.href, kind: "telegram", handle: "@" + name };
  }
  return null;
}

/** All references in a block of text (pasted prompt), deduplicated. */
export function findReferences(text: string): ReferenceLink[] {
  const out: ReferenceLink[] = [];
  for (const m of text.matchAll(/(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be|t\.me|telegram\.me)\/[^\s,;«»"'<>]+/gi)) {
    const r = parseReference(m[0]);
    if (r && !out.some((x) => x.url === r.url)) out.push(r);
  }
  return out;
}

/** Remove reference URLs from a prompt (they live on as chips). */
export function stripReferences(text: string): string {
  return text
    .replace(/(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be|t\.me|telegram\.me)\/[^\s,;«»"'<>]+/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

// ── names ──

/** A project name from an idea: the first clause (at least two words), at most 6 words / 42 characters. */
export function nameFromPrompt(prompt: string): string {
  const flat = prompt
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(сделай(те)?|смонтируй(те)?|собери(те)?|нарежь(те)?|разбери(те)?|придумай(те)?|make|create|cut|edit|build|qil(ing)?|yarat(ing)?|tayyorla)\s+/i, "");
  const clauses = flat.split(/[.!?…:;—–,(]\s*/).map((c) => c.trim()).filter(Boolean);
  let name = clauses[0] ?? flat;
  for (let i = 1; name.split(" ").length < 2 && i < clauses.length; i++) name += " " + clauses[i];
  const words = name.split(" ");
  let out = "";
  for (const w of words) {
    const next = (out + " " + w).trim();
    if (next.length > 42 || out.split(" ").filter(Boolean).length >= 6) break;
    out = next;
  }
  // a cut name never ends on a preposition or a possessive («…клипы по», «…shorts from my»)
  if (out.split(" ").length < words.length) {
    const tail = /\s+(по|в|во|на|с|со|и|для|из|от|к|у|о|об|за|про|под|над|the|a|an|of|to|in|on|for|with|from|and|my|your|our|va|bilan|uchun|haqida)$/i;
    for (let k = 0; k < 3 && tail.test(out); k++) out = out.replace(tail, "");
  }
  out = (out || name.slice(0, 40)).replace(/[\s,.;:!?…«»"“”-]+$/, "");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** The engine's name for a project nobody named (src/engine/engine.ts project.new). */
export const ENGINE_UNTITLED = "Untitled";

/**
 * A project name as the creator reads it: the engine's English default shows as «Без названия» /
 * «Nomsiz» / «Untitled» (`untitled`, already translated). Any other name stays as it is.
 */
export function projectTitle(name: string | null | undefined, untitled: string): string {
  const n = (name || "").trim();
  if (!n) return untitled;
  // «Untitled», and its copies «Untitled 2» (project.duplicate) → «Без названия», «Без названия 2»
  const m = /^Untitled(?: (\d+))?$/.exec(n);
  return m ? (m[1] ? `${untitled} ${m[1]}` : untitled) : n;
}

/** Next free «Без названия N» number among existing names. */
export function nextUntitledNumber(names: readonly string[], base: string): number {
  let max = 0;
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(\\d+)?$`, "i");
  for (const n of names) {
    const m = re.exec(n.trim());
    if (m) max = Math.max(max, m[1] ? Number(m[1]) : 1);
  }
  return max + 1;
}

/** Short display of a folder: C:\Users\islam\… → ~\…, forward slashes kept as they are. */
export function shortPath(p: string): string {
  return p.replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/, "~").replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

export function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
}

/** Text normalised for search: lower case, ё → е, Uzbek apostrophes dropped. */
export function fold(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[ʻʼ'’‘`]/g, "");
}
