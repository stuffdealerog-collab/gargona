// Metadata inside media files, read and written without decoding a frame (E2.2 «паспорт в файлах», E2.6).
//
//   PNG   chunks: text chunks (tEXt, zTXt, iTXt) read; an iTXt chunk written before the first IDAT;
//         the content hash is SHA-256 of the IDAT data (the picture), which a text chunk never changes.
//   MP4   ISO/QuickTime boxes (MP4, MOV, M4V, M4A): the metadata FFmpeg writes with use_metadata_tags
//         (moov/udta/meta and moov/meta: keys + ilst) and iTunes items read; the content hash is SHA-256
//         of every track's sample-size table (stsz/stz2), which a stream-copy remux keeps byte for byte.
//         Writing goes through FFmpeg (passport-file.ts sealFile).
//
// Only the boxes and chunks named here are read: a file of hundreds of megabytes costs a few reads of its
// headers and its moov box (at most MOOV_MAX), never the media data.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { isYouTubeUrl } from "./gaze-core/links";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Largest moov box read (a 3-hour video's tables are a few MB). */
const MOOV_MAX = 64 * 1024 * 1024;
/** Largest PNG read whole to find its chunks. */
const PNG_MAX = 256 * 1024 * 1024;
/** Longest text value kept from a file (a passport is at most 256 KB). */
const TEXT_MAX = 1024 * 1024;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isPngFile = (file: string) => /\.png$/i.test(file);
export const isMp4File = (file: string) => /\.(mp4|m4v|mov|m4a|3gp)$/i.test(file);

// ------------------------------------------------------------------------------------------------ PNG

interface PngChunk {
  type: string;
  /** Offset of the chunk (its length field). */
  at: number;
  data: Buffer;
  crcOk: boolean;
}

function pngChunks(buf: Buffer): PngChunk[] {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) throw new Error("not a PNG file");
  const out: PngChunk[] = [];
  let p = 8;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    if (p + 12 + len > buf.length) throw new Error(`PNG chunk ${type} runs past the end of the file`);
    const data = buf.subarray(p + 8, p + 8 + len);
    const crc = buf.readUInt32BE(p + 8 + len);
    out.push({ type, at: p, data, crcOk: crc32(buf.subarray(p + 4, p + 8 + len)) === crc });
    p += 12 + len;
    if (type === "IEND") break;
  }
  return out;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG text chunk's keyword and text (tEXt Latin-1, zTXt and iTXt possibly compressed), or null. */
function pngText(c: PngChunk): { key: string; text: string } | null {
  const d = c.data;
  const z = d.indexOf(0);
  if (z < 1 || z > 79) return null;
  const key = d.toString("latin1", 0, z);
  try {
    if (c.type === "tEXt") return { key, text: d.toString("latin1", z + 1, Math.min(d.length, z + 1 + TEXT_MAX)) };
    if (c.type === "zTXt") return { key, text: zlib.inflateSync(d.subarray(z + 2), { maxOutputLength: TEXT_MAX }).toString("latin1") };
    if (c.type === "iTXt") {
      const compressed = d[z + 1] === 1;
      let p = z + 3;
      const lang = d.indexOf(0, p);
      if (lang < 0) return null;
      const trans = d.indexOf(0, lang + 1);
      if (trans < 0) return null;
      p = trans + 1;
      const body = d.subarray(p);
      const text = compressed ? zlib.inflateSync(body, { maxOutputLength: TEXT_MAX }) : body.subarray(0, TEXT_MAX);
      return { key, text: text.toString("utf8") };
    }
  } catch {
    return null;
  }
  return null;
}

export interface FileTexts {
  /** Text values by key (the last one wins when a key repeats). */
  texts: Record<string, string>;
  /** Keys whose chunk failed its CRC (PNG). */
  damaged: string[];
  /** Keys that appear more than once. */
  repeated: string[];
  /** "png:<sha256>" / "mp4:<sha256>" — see the header. */
  content: string;
}

/**
 * A PNG's text chunks, walked chunk by chunk from the file (headers read, other chunks skipped), and the
 * content hash when `withContent` (the picture data is read then; content is "" otherwise).
 */
export function readPngTexts(file: string, withContent = true): FileTexts {
  const texts: Record<string, string> = {};
  const damaged: string[] = [];
  const repeated: string[] = [];
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    if (size > PNG_MAX) throw new Error("PNG too large to read its text chunks");
    const head = Buffer.alloc(8);
    if (fs.readSync(fd, head, 0, 8, 0) !== 8 || !head.equals(PNG_SIG)) throw new Error("not a PNG file");
    let p = 8;
    while (p + 12 <= size) {
      fs.readSync(fd, head, 0, 8, p);
      const len = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      if (p + 12 + len > size) throw new Error(`PNG chunk ${type} runs past the end of the file`);
      const isText = type === "tEXt" || type === "zTXt" || type === "iTXt";
      if ((isText && len <= TEXT_MAX * 2) || (type === "IDAT" && withContent)) {
        const body = Buffer.alloc(len + 4);
        fs.readSync(fd, body, 0, len + 4, p + 8);
        const data = body.subarray(0, len);
        if (type === "IDAT") h.update(data);
        else {
          const c: PngChunk = { type, at: p, data, crcOk: crc32(Buffer.concat([head.subarray(4, 8), data])) === body.readUInt32BE(len) };
          const t = pngText(c);
          if (t) {
            if (!c.crcOk) damaged.push(t.key);
            if (t.key in texts) repeated.push(t.key);
            texts[t.key] = t.text;
          }
        }
      }
      p += 12 + len;
      if (type === "IEND") break;
    }
  } finally {
    fs.closeSync(fd);
  }
  return { texts, damaged, repeated, content: withContent ? `png:${h.digest("hex")}` : "" };
}

/**
 * Write UTF-8 iTXt chunks into a PNG (in place, through a side file and a rename): every chunk of the same
 * keywords goes first, the new ones stand right before the first IDAT. Returns the content hash.
 */
export function writePngTexts(file: string, entries: Record<string, string>): string {
  const buf = fs.readFileSync(file);
  const chunks = pngChunks(buf);
  if (!chunks.some((c) => c.type === "IDAT")) throw new Error("PNG has no picture data (IDAT)");
  const keys = new Set(Object.keys(entries));
  const parts: Buffer[] = [PNG_SIG];
  const h = crypto.createHash("sha256");
  let placed = false;
  for (const c of chunks) {
    if ((c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt") && keys.has(pngText(c)?.key ?? "")) continue;
    if (c.type === "IDAT") {
      h.update(c.data);
      if (!placed) {
        for (const [k, v] of Object.entries(entries)) parts.push(chunk("iTXt", Buffer.concat([Buffer.from(k, "latin1"), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(v, "utf8")])));
        placed = true;
      }
    }
    parts.push(buf.subarray(c.at, c.at + 12 + c.data.length));
  }
  const side = `${file}.gargona-text-${process.pid}-${Date.now()}`;
  fs.writeFileSync(side, Buffer.concat(parts));
  fs.renameSync(side, file);
  return `png:${h.digest("hex")}`;
}

// ------------------------------------------------------------------------------------------------ MP4

interface Box {
  type: string;
  /** Offset of the box and of its payload, and its end, in the buffer (or file) it was read from. */
  at: number;
  body: number;
  end: number;
}

function boxesIn(buf: Buffer, start: number, end: number): Box[] {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(buf.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    out.push({ type, at: p, body: p + hdr, end: p + size });
    p += size;
  }
  return out;
}

/** The moov box of an MP4/MOV file (top-level boxes walked by their headers), or null. */
function readMoov(file: string): Buffer | null {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(16);
    let p = 0;
    let first = true;
    while (p + 8 <= size) {
      if (fs.readSync(fd, head, 0, 16, p) < 8) return null;
      let len = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      if (first && !["ftyp", "moov", "mdat", "free", "skip", "wide", "pnot", "uuid"].includes(type)) return null;
      first = false;
      if (len === 1) len = Number(head.readBigUInt64BE(8));
      else if (len === 0) len = size - p;
      if (len < 8) return null;
      if (type === "moov") {
        if (len > MOOV_MAX) return null;
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, p);
        return buf;
      }
      p += len;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

const child = (buf: Buffer, b: Box, type: string) => boxesIn(buf, b.body, b.end).find((x) => x.type === type);

/** The children of a meta box: a full box in MP4 (4 bytes of version and flags), a plain one in QuickTime. */
function metaChildren(buf: Buffer, meta: Box): Box[] {
  const full = meta.body + 8 <= meta.end && buf.toString("latin1", meta.body + 4, meta.body + 8) !== "hdlr";
  return boxesIn(buf, meta.body + (full ? 4 : 0), meta.end);
}

/** String items of a meta box: mdta keys (FFmpeg's use_metadata_tags) and iTunes four-letter items. */
function metaTexts(buf: Buffer, meta: Box, into: FileTexts) {
  const kids = metaChildren(buf, meta);
  const keysBox = kids.find((k) => k.type === "keys");
  const ilst = kids.find((k) => k.type === "ilst");
  const names: string[] = [];
  if (keysBox && keysBox.body + 8 <= keysBox.end) {
    const n = buf.readUInt32BE(keysBox.body + 4);
    let p = keysBox.body + 8;
    for (let i = 0; i < n && p + 8 <= keysBox.end; i++) {
      const len = buf.readUInt32BE(p);
      if (len < 8 || p + len > keysBox.end) break;
      names.push(buf.toString("utf8", p + 8, p + len));
      p += len;
    }
  }
  if (!ilst) return;
  for (const item of boxesIn(buf, ilst.body, ilst.end)) {
    const index = buf.readUInt32BE(item.at + 4);
    const key = keysBox && index >= 1 && index <= names.length ? names[index - 1] : item.type;
    const data = boxesIn(buf, item.body, item.end).find((d) => d.type === "data");
    if (!data || data.body + 8 > data.end) continue;
    const kind = buf.readUInt32BE(data.body) & 0xffffff;
    if (kind !== 1) continue; // UTF-8 text only
    if (key in into.texts) into.repeated.push(key);
    into.texts[key] = buf.toString("utf8", data.body + 8, Math.min(data.end, data.body + 8 + TEXT_MAX));
  }
}

/** Text metadata of an MP4/MOV file and the hash of its sample-size tables (see the header). */
export function readMp4Texts(file: string): FileTexts {
  const moov = readMoov(file);
  if (!moov) throw new Error("no moov box (not an MP4/MOV file, or its index is too large)");
  const out: FileTexts = { texts: {}, damaged: [], repeated: [], content: "" };
  const root: Box = { type: "moov", at: 0, body: 8, end: moov.length };
  const h = crypto.createHash("sha256");
  let tables = 0;
  for (const b of boxesIn(moov, root.body, root.end)) {
    if (b.type === "trak") {
      const stbl = (() => {
        const mdia = child(moov, b, "mdia");
        const minf = mdia && child(moov, mdia, "minf");
        return minf && child(moov, minf, "stbl");
      })();
      const sz = stbl && boxesIn(moov, stbl.body, stbl.end).find((x) => x.type === "stsz" || x.type === "stz2");
      if (sz) {
        h.update(moov.subarray(sz.at, sz.end));
        tables++;
      }
    } else if (b.type === "meta") metaTexts(moov, b, out);
    else if (b.type === "udta") for (const m of boxesIn(moov, b.body, b.end)) if (m.type === "meta") metaTexts(moov, m, out);
  }
  out.content = tables ? `mp4:${h.digest("hex")}` : "";
  return out;
}

/**
 * Text metadata of a PNG or MP4-family file, or null for another kind of file or one that cannot be read.
 * `withContent` false: a PNG's picture data is not read (content ""); an MP4's hash costs nothing extra.
 */
export function readFileTexts(file: string, withContent = true): FileTexts | null {
  try {
    if (isPngFile(file)) return readPngTexts(file, withContent);
    if (isMp4File(file)) return readMp4Texts(file);
  } catch {
    return null;
  }
  return null;
}

/** FFmpeg's ffmetadata escaping of a key or value (= ; # \ and line breaks). */
export const ffmetaEscape = (s: string) => s.replace(/[=;#\\\n]/g, (c) => `\\${c}`);

// ------------------------------------------------------------------------------------- YouTube signs

/** yt-dlp's default file name ends with the video id in brackets: "Title [dQw4w9WgXcQ].mp4". */
const YT_ID_IN_NAME = /\[[A-Za-z0-9_-]{11}\]\.[A-Za-z0-9]{2,5}$/;
const URLS = /\b(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s"'<>]*/gi;

const signsCache = new Map<string, boolean>();

/**
 * Whether a file shows signs of a YouTube download (note 22 §3.2: a YouTube address or video id in its
 * name or metadata): the name, the address it was fetched from, and the text metadata of a PNG or
 * MP4-family file (yt-dlp writes the page address into comment/purl/description). Gargona reads only the
 * chosen file, never scans the disk. YouTube variant C: such material never counts as own footage.
 */
export function youtubeSigns(o: { names?: (string | undefined)[]; urls?: (string | undefined)[]; file?: string }): boolean {
  for (const n of o.names || []) if (n && (/youtube|youtu\.be/i.test(n) || YT_ID_IN_NAME.test(path.basename(n)))) return true;
  for (const u of o.urls || []) if (u && isYouTubeUrl(u)) return true;
  const f = o.file;
  if (!f || (!isMp4File(f) && !isPngFile(f))) return false;
  let key = "";
  try {
    const st = fs.statSync(f);
    key = `${path.resolve(f).toLowerCase()}|${st.size}|${st.mtimeMs}`;
  } catch {
    return false;
  }
  const known = signsCache.get(key);
  if (known !== undefined) return known;
  const t = readFileTexts(f, false);
  let found = false;
  for (const v of Object.values(t?.texts || {})) {
    for (const m of v.match(URLS) || []) if (isYouTubeUrl(m)) found = true;
    if (found) break;
  }
  if (signsCache.size > 500) signsCache.clear();
  signsCache.set(key, found);
  return found;
}
