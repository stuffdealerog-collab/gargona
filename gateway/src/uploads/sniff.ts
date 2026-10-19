/**
 * What POST /v1/uploads takes (contract A4): the media types, their size caps, and the magic bytes that
 * decide the type. The Content-Type header must name the type the bytes have; a header alone is never
 * trusted (an HTML page sent as image/png is refused before anything is stored).
 */

export type UploadKind = "image" | "audio" | "video";

/** The types an upload may have: their kind (which job params may name it) and the file extension. */
export const UPLOAD_TYPES: Readonly<Record<string, { kind: UploadKind; ext: string }>> = {
  "image/png": { kind: "image", ext: "png" },
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/webp": { kind: "image", ext: "webp" },
  "audio/mpeg": { kind: "audio", ext: "mp3" },
  "audio/wav": { kind: "audio", ext: "wav" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/webm": { kind: "video", ext: "webm" },
};

const MB = 1024 * 1024;
/** Size caps per kind (contract A4: 20 / 50 / 200 MB). */
export const UPLOAD_CAPS: Readonly<Record<UploadKind, number>> = { image: 20 * MB, audio: 50 * MB, video: 200 * MB };
/** The largest cap: the most any upload request may carry. */
export const UPLOAD_MAX_BYTES = Math.max(...Object.values(UPLOAD_CAPS));
/** Bytes the sniffer needs (the longest signature: RIFF….WEBP / WAVE, ….ftyp). */
export const SNIFF_BYTES = 12;

/** Common spellings of the same types. */
const ALIASES: Readonly<Record<string, string>> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
};

/** The upload type a Content-Type header names (parameters dropped, aliases folded), or null. */
export function normalizeMime(header: string | null | undefined): string | null {
  const base = (header ?? "").split(";")[0].trim().toLowerCase();
  const mime = ALIASES[base] ?? base;
  return UPLOAD_TYPES[mime] ? mime : null;
}

/** The major brands (bytes 8–11 of the `ftyp` box) of an MP4 video. */
export const MP4_BRANDS: ReadonlySet<string> = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "dash"]);

const ascii = (b: Uint8Array, at: number, s: string) => s.split("").every((ch, i) => b[at + i] === ch.charCodeAt(0));

/** The type the first bytes of a file have (one of UPLOAD_TYPES), or null. */
export function sniffMime(head: Uint8Array): string | null {
  const b = head;
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG") && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "audio/wav";
  // MP3: an ID3v2 tag, or an MPEG audio frame header (11 sync bits, a valid layer).
  if (b.length >= 3 && ascii(b, 0, "ID3")) return "audio/mpeg";
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return "audio/mpeg";
  // ISO-BMFF: only MP4 major brands (HEIC, AVIF, QuickTime, 3GP share the `ftyp` box and are refused).
  if (b.length >= 12 && ascii(b, 4, "ftyp") && MP4_BRANDS.has(String.fromCharCode(b[8], b[9], b[10], b[11]))) return "video/mp4";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  return null;
}
