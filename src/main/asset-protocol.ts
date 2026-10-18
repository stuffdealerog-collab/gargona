// gargona://asset/<assetId>[/<file name>]: files of the open project by asset id (E2.1). Compositions
// load project media, logos, fonts and models this way instead of by absolute path, so they keep
// working when the project folder moves, and the same URLs can be served by a Worker in the web
// version and by the cloud renderer.
//
// The host answers only for assets of the open project (the resolver says where the file is now) and
// never for a file the caller's `allow` refuses (the app passes the motion head's rule: nothing from
// Gargona's own data folder). Composition iframes have an opaque origin, so responses carry
// Access-Control-Allow-Origin: * (fonts and WebGL textures are read cross-origin); access is decided
// here, by the project's asset table, not by the origin.
//
// No Electron imports: the handler works on WHATWG Request/Response and is tested under plain Node.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { assetIdFromUrl } from "../engine/assets";

export const ASSET_HOST = "asset";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".hdr": "application/octet-stream",
  ".exr": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".ktx2": "application/octet-stream",
};

/** Content type by extension (application/octet-stream when unknown). */
export function mimeOf(p: string): string {
  return MIME[path.extname(p).toLowerCase()] || "application/octet-stream";
}

const NO_STORE = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
/** Asset responses are read cross-origin by sandboxed composition iframes (opaque origin). */
export const ASSET_HEADERS = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" };
/**
 * Assets that are documents (compositions are assets too, SVGs can carry script): opened by URL as a
 * page they would run without the composition wrapper and its CSP (the scheme bypasses CSP), so they
 * come sandboxed with nothing to load. <img src> of an SVG and fetch() of the text still work.
 */
export const DOCUMENT_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const isDocument = (file: string) => /^(?:text\/html|image\/svg\+xml)/.test(mimeOf(file));

/** Stream a file with HTTP Range support (video/audio seek inside compositions). */
export function serveFile(file: string, req: Request, extra: Record<string, string> = {}): Response {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
    if (!st.isFile()) return new Response("not found", { status: 404, headers: NO_STORE });
  } catch {
    return new Response("not found", { status: 404, headers: NO_STORE });
  }
  const size = st.size;
  const headers: Record<string, string> = { "Content-Type": mimeOf(file), "Accept-Ranges": "bytes", ...NO_STORE, ...extra };
  const head = req.method === "HEAD";
  const stream = (start?: number, end?: number) => {
    if (head) return null;
    const s = fs.createReadStream(file, start === undefined ? undefined : { start, end });
    s.on("error", () => {});
    return Readable.toWeb(s) as any;
  };
  const range = req.headers.get("range");
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, ...extra } });
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    headers["Content-Length"] = String(end - start + 1);
    return new Response(stream(start, end), { status: 206, headers });
  }
  headers["Content-Length"] = String(size);
  return new Response(stream(), { status: 200, headers });
}

/**
 * Answer a gargona://asset request, or return null when the URL is not one (the caller routes it on).
 * `resolve` maps an asset id of the open project to its file (null: not an asset of the project, or
 * its file is missing); `allow` may refuse a resolved file (403).
 */
export function handleAssetRequest(url: URL, req: Request, resolve: (id: string) => string | null, opts: { allow?: (file: string) => boolean } = {}): Response | null {
  if (url.protocol !== "gargona:" || url.hostname !== ASSET_HOST) return null;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...ASSET_HEADERS, "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Allow-Headers": "Range" } });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { ...NO_STORE, ...ASSET_HEADERS } });
  const id = assetIdFromUrl(url.href);
  if (!id) return new Response("bad asset url: gargona://asset/<assetId>", { status: 400, headers: { ...NO_STORE, ...ASSET_HEADERS } });
  let file: string | null = null;
  try {
    file = resolve(id);
  } catch {
    file = null;
  }
  if (!file) return new Response(`asset not found: ${id}`, { status: 404, headers: { ...NO_STORE, ...ASSET_HEADERS } });
  if (opts.allow && !opts.allow(file)) return new Response("forbidden", { status: 403, headers: { ...NO_STORE, ...ASSET_HEADERS } });
  return serveFile(file, req, isDocument(file) ? { ...ASSET_HEADERS, "Content-Security-Policy": DOCUMENT_CSP } : ASSET_HEADERS);
}
