// What every Узел file shares (nodes.ts, claude-nodes.ts, head-node.ts, studio-nodes.ts): the safe-text and
// local-path rules for an untrusted Спира, the bound on a Claude task's context, params and inputs of a Узел,
// project media as items. It imports nothing but the types, so the Узел files never import each other in a
// circle (nodes.ts gathers them into NODE_DEFS and re-exports these for the other modules).
import crypto from "node:crypto";
import type { GraphNode, Item, ItemKind, NodeRunCtx, SpiraMediaFacts } from "./types";

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MEDIA_KINDS: readonly string[] = ["video", "audio", "image", "motion"];

export const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const itemKindOf = (kind: string): ItemKind => (MEDIA_KINDS.includes(kind) ? (kind as ItemKind) : "file");

/**
 * Characters no text of an untrusted Спира may carry: C0 controls but tab and line breaks, DEL and C1, and
 * every format character (\p{Cf}): the bidi marks, embeddings, overrides and isolates (U+200E/F, U+202A–202E,
 * U+2066–2069, U+061C) that could reorder what the person reads next to a price, the zero-width characters
 * (U+200B–U+200D, U+2060–U+2064), the BOM and the tag characters (U+E0000–U+E007F) that can hide instructions
 * from the person while a model reads them — the app's FAL_UNSAFE (src/main/cloud-inputs.ts) without the line
 * separators, which LINE_UNSAFE names. It has the u flag: rebuild it with "gu" (UNSAFE_ALL).
 */
export const UNSAFE_CHARS = /(?![\t\n\r])[\p{Cc}\p{Cf}]/u;
/** UNSAFE_CHARS for replace (global, unicode). */
export const UNSAFE_ALL = new RegExp(UNSAFE_CHARS.source, "gu");
/** One line the person reads (a name, a question): no line breaks or tabs either. */
export const LINE_UNSAFE = /[\t\n\r\u2028\u2029]/;
/** A Windows device name (con, nul, com1…), with or without an extension: never a file a Спира names or writes. */
export const RESERVED_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d)(\.[^\\/]*)?$/i;

/** An outside text as one safe line (a head's label, a model's answer quoted to the person). */
export const safeText = (v: unknown, max: number, line = true): string =>
  typeof v === "string"
    ? (line ? v.replace(new RegExp(LINE_UNSAFE.source, "g"), " ") : v)
        .replace(UNSAFE_ALL, "")
        .trim()
        .slice(0, max)
    : "";

/**
 * Why a path a Спира names is not a full local file path, or null when it is one. Refused: network and
 * device paths (\\host\share, //host, \\?\, \\.\), addresses (file://host, smb:, http:), relative paths,
 * Windows device names, invisible characters. A UNC path would make the file system and FFprobe contact a
 * server (on Windows that leaks the account's NTLM hash), so a stranger's Спира never names one.
 */
export function localPathProblem(p: string): "chars" | "network" | "address" | "relative" | "device" | null {
  if (typeof p !== "string" || UNSAFE_CHARS.test(p) || LINE_UNSAFE.test(p)) return "chars";
  if (/^[\\/]{2}/.test(p)) return "network";
  if (/^[A-Za-z][A-Za-z0-9+.-]+:/.test(p)) return "address";
  if (!/^[A-Za-z]:[\\/]/.test(p) && !/^\/(?!\/)/.test(p)) return "relative";
  const base = p.split(/[\\/]/).pop() ?? "";
  if (RESERVED_DEVICE.test(base.trim())) return "device";
  return null;
}

/**
 * The gateway an «unknown» cloud.generate answer named ({local, url}: where the job may exist), or undefined: an
 * http(s) URL without credentials of up to 300 characters. Journaled with the instance and given back with its
 * key on the resend (13 №400 across app restarts: cloud.ts sends it nowhere else).
 */
export function gatewayOf(g: unknown): { local: boolean; url: string } | undefined {
  if (!g || typeof g !== "object" || Array.isArray(g)) return undefined;
  const x = g as Record<string, unknown>;
  if (typeof x.local !== "boolean" || typeof x.url !== "string" || x.url.length > 300) return undefined;
  try {
    const u = new URL(x.url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return undefined;
  } catch {
    return undefined;
  }
  return { local: x.local, url: x.url };
}

/** A value that names a file or an address (a full or network path, file:, http:…): a Спира's params never pass one to a template. */
export const pathLike = (v: string): boolean => /^\s*([A-Za-z]:[\\/]|[\\/]{1,2}|~[\\/]|\.{1,2}[\\/]|[A-Za-z][A-Za-z0-9+.-]+:\/\/|(file|data|blob|smb):)/i.test(v);

/** What one Claude task may read (note 15 §8 rule 1: nothing grows without a cap; 13 №386): the whole context. */
export const CLAUDE_CONTEXT_BYTES = 64 * 1024;

const cutText = (s: string, bytes: number): string => {
  let t = s.slice(0, bytes);
  while (t && Buffer.byteLength(t) > bytes) t = t.slice(0, Math.floor(t.length * 0.9));
  return t;
};

/** A Claude task's context within `max` bytes: each item gets its share (text cut, a big data part left out), the rest beyond `max` is dropped. */
export function boundContext(items: Item[], max = CLAUDE_CONTEXT_BYTES): { items: Item[]; cut: boolean } {
  const share = Math.max(512, Math.floor(max / Math.max(1, items.length)));
  const out: Item[] = [];
  let total = 0;
  let cut = false;
  for (const it of items) {
    const x: Item = { ...it };
    if (typeof x.text === "string" && Buffer.byteLength(x.text) > share) {
      x.text = cutText(x.text, share);
      cut = true;
    }
    if (x.data !== undefined) {
      let size = Infinity;
      try {
        size = Buffer.byteLength(JSON.stringify(x.data) ?? "");
      } catch {}
      if (size + Buffer.byteLength(x.text ?? "") > share) {
        delete x.data;
        cut = true;
      }
    }
    const size = Buffer.byteLength(JSON.stringify(x));
    if (total + size > max) {
      cut = true;
      break;
    }
    total += size;
    out.push(x);
  }
  return { items: out, cut };
}

export function itemOfMedia(m: SpiraMediaFacts): Item {
  return { kind: itemKindOf(m.kind), mediaId: m.id, name: m.name, ...(m.contentId ? { contentId: m.contentId } : {}) };
}

/** The media of an instance's input: each item must be a project medium. */
export async function mediaOf(ctx: NodeRunCtx, port: string): Promise<SpiraMediaFacts | null> {
  const it = ctx.inputs[port]?.[0];
  if (!it) return null;
  if (!it.mediaId) throw new Error(`input ${port} is not a project medium`);
  const m = await ctx.host.media(it.mediaId);
  if (!m) throw new Error(`medium ${it.mediaId} is no longer in the project`);
  return m;
}

export const hasInput = (node: GraphNode, port: string) => Array.isArray(node.inputs?.[port]) && node.inputs![port].length > 0;
export const p = (node: GraphNode) => (node.params && typeof node.params === "object" ? node.params : {}) as Record<string, any>;
