/**
 * Production static files from dist/ (Vite build) with an SPA fallback.
 * - /assets/* are content-hashed → cached for a year (immutable). Dot paths (.vite/) are not served.
 * - index.html is rendered per request and never cached: localized head tags (html.ts), the public
 *   config as a JSON data block (the SPA's first render needs no /api/config round trip), preloads
 *   for the visitor's dictionary chunk, the page's chunk and CSS (from dist/.vite/manifest.json) and
 *   the font subsets of the page language.
 * - /, /pricing and /download are prerendered per locale by dist-ssr/entry-prerender.js (built by
 *   `npm run build:ssr`); without that file the page is the usual empty shell.
 * - Range requests are supported (Safari needs them for <video>).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { isKnownPath } from "../src/config/seo.ts";
import { isLocale, LOCALE_PARAM, type Locale } from "../src/i18n/locales.ts";
import type { PublicConfig } from "../src/shared/api-types.ts";
import { inlineScriptHashes, jsonDataBlock, renderIndexHtml } from "./html.ts";
import { requestLocale, type Ctx } from "./http.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export interface StaticSite {
  available: boolean;
  scriptHashes: () => string[];
  serve: (c: Ctx, ctx: { origin: string; config: PublicConfig | null }) => Promise<Response | null>;
}

interface ManifestChunk {
  file: string;
  imports?: string[];
  css?: string[];
  isEntry?: boolean;
}
type Manifest = Record<string, ManifestChunk>;

type Prerender = {
  render: (opts: { path: string; locale: Locale; config: PublicConfig; origin: string }) => Promise<string | null>;
};

/** Source modules behind a path: the page chunk(s) and whether the member dictionary is needed. */
function pageSources(pathname: string): { pages: string[]; member: boolean } {
  const p = pathname.replace(/\/+$/, "") || "/";
  // the hero animation is fetched in parallel with the main bundle (its CSS is already in the main CSS)
  if (p === "/") return { pages: ["src/components/marketing/hero/HeroStudio.tsx"], member: false };
  if (p === "/pricing") return { pages: ["src/pages/Pricing.tsx"], member: false };
  if (p === "/download") return { pages: ["src/pages/Download.tsx"], member: false };
  if (p === "/founders") return { pages: ["src/pages/Founders.tsx"], member: false };
  if (p === "/where") return { pages: ["src/pages/Where.tsx"], member: false };
  if (p.startsWith("/h/")) return { pages: ["src/pages/Handoff.tsx"], member: false };
  if (p === "/login") return { pages: ["src/pages/Login.tsx"], member: true };
  if (p === "/login/email") return { pages: ["src/pages/LoginEmail.tsx"], member: false };
  if (p === "/activate") return { pages: ["src/pages/Activate.tsx"], member: true };
  if (p.startsWith("/checkout/")) return { pages: ["src/pages/Checkout.tsx"], member: true };
  if (p.startsWith("/legal/")) return { pages: ["src/pages/Legal.tsx"], member: false };
  if (p === "/waitlist") return { pages: ["src/pages/Waitlist.tsx"], member: false };
  const app: Record<string, string> = {
    "/app": "src/pages/app/Overview.tsx",
    "/app/download": "src/pages/app/AppDownload.tsx",
    "/app/devices": "src/pages/app/Devices.tsx",
    "/app/billing": "src/pages/app/Billing.tsx",
    "/app/credits": "src/pages/app/Credits.tsx",
    "/admin": "src/pages/Admin.tsx",
  };
  if (app[p]) return { pages: ["src/pages/app/MemberLayout.tsx", app[p]], member: true };
  return { pages: [], member: false };
}

/** Header that carries the hash of a page's prerender <style> to the CSP (security.ts removes it). */
export const STYLE_HASH_HEADER = "x-grg-style-hash";

const unescapeAttr = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * The CSP allows styles from 'self' only, and a browser ignores style="" attributes parsed from HTML
 * under it (React's own style={{}} uses the CSSOM, which the CSP does not restrict). So the
 * prerendered markup gets data-ssr-s="n" instead, and one <style> block (allowed by its sha256 in the
 * CSP of that response) applies the same declarations with a specificity above any class rule.
 * The client render replaces this markup anyway; until then it looks exactly the same.
 */
export function hoistInlineStyles(html: string): { html: string; css: string } {
  const ids = new Map<string, string>();
  const out = html.replace(/ style="([^"]*)"/g, (_m, raw: string) => {
    let id = ids.get(raw);
    if (!id) {
      id = String(ids.size);
      ids.set(raw, id);
    }
    return ` data-ssr-s="${id}"`;
  });
  const css = [...ids]
    .map(([raw, id]) => `#root [data-ssr-s="${id}"][data-ssr-s="${id}"]{${unescapeAttr(raw).replace(/</g, "\\3c ")}}`)
    .join("");
  return { html: out, css };
}

/** Font subsets the first screen needs per language (fonts.css has the full set). */
const FONT_SUBSETS: Record<Locale, RegExp[]> = {
  ru: [/^inter-latin-opsz-normal-/, /^inter-cyrillic-opsz-normal-/, /^unbounded-latin-wght-normal-/, /^unbounded-cyrillic-wght-normal-/],
  uz: [/^inter-latin-opsz-normal-/, /^unbounded-latin-wght-normal-/],
  en: [/^inter-latin-opsz-normal-/, /^unbounded-latin-wght-normal-/],
};

export function createStaticSite(distDir: string, opts: { prerenderFile?: string | null } = {}): StaticSite {
  const root = path.resolve(distDir);
  const indexFile = path.join(root, "index.html");
  const manifestFile = path.join(root, ".vite", "manifest.json");
  let template: string | null = null;
  let mtime = 0;
  let hashes: string[] = [];
  let manifest: Manifest | null = null;
  let fonts: string[] = [];
  const prerenderCache = new Map<string, { html: string; css: string; hash: string } | null>();
  let prerender: Promise<Prerender | null> | null = null;

  /** Re-reads index.html (and the manifest) when a new build replaces it (no restart needed). */
  const load = () => {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(indexFile);
    } catch {
      template = null;
      return null;
    }
    if (template !== null && stat.mtimeMs === mtime) return template;
    template = fs.readFileSync(indexFile, "utf8");
    mtime = stat.mtimeMs;
    hashes = inlineScriptHashes(template);
    prerenderCache.clear();
    try {
      manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as Manifest;
    } catch {
      manifest = null;
    }
    try {
      fonts = fs.readdirSync(path.join(root, "assets")).filter((f) => f.endsWith(".woff2"));
    } catch {
      fonts = [];
    }
    return template;
  };
  load();

  const loadPrerender = (): Promise<Prerender | null> => {
    const file = opts.prerenderFile;
    if (!file) return Promise.resolve(null);
    prerender ??= fs.existsSync(file)
      ? import(pathToFileURL(file).href).then(
          (m) => m as Prerender,
          (err) => {
            console.error("prerender bundle failed to load", err);
            return null;
          },
        )
      : Promise.resolve(null);
    return prerender;
  };

  /** modulepreload / stylesheet / font preload tags for this page and language. */
  function preloadTags(pathname: string, locale: Locale): string {
    const out: string[] = [];
    if (manifest) {
      const seen = new Set<string>();
      const inTemplate = (file: string) => template?.includes(`"/${file}"`) ?? false;
      const entryCss = new Set(Object.values(manifest).filter((c) => c.isEntry).flatMap((c) => c.css ?? []));
      const add = (src: string) => {
        const chunk = manifest?.[src];
        if (!chunk || seen.has(src)) return;
        seen.add(src);
        if (!inTemplate(chunk.file)) out.push(`<link rel="modulepreload" crossorigin href="/${chunk.file}">`);
        // page CSS is needed by the prerendered markup (the hero's is part of the main CSS already)
        if (!src.startsWith("src/components/")) for (const css of chunk.css ?? []) if (!entryCss.has(css)) out.push(`<link rel="stylesheet" crossorigin href="/${css}">`);
        for (const imp of chunk.imports ?? []) if (!manifest?.[imp]?.isEntry) add(imp);
      };
      add(`src/i18n/${locale}.ts`);
      const { pages, member } = pageSources(pathname);
      if (member) add(`src/i18n/member/${locale}.ts`);
      for (const p of pages) add(p);
    }
    for (const re of FONT_SUBSETS[locale]) {
      const f = fonts.find((name) => re.test(name));
      if (f) out.push(`<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${f}">`);
    }
    return out.join("\n    ");
  }

  function fileResponse(c: Ctx, file: string, stat: fs.Stats): Response {
    const ext = path.extname(file).toLowerCase();
    const headers = new Headers({
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Last-Modified": stat.mtime.toUTCString(),
    });
    const rel = path.relative(root, file).replace(/\\/g, "/");
    headers.set("Cache-Control", rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
    const range = c.req.header("range");
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        let start = m[1] ? Number(m[1]) : stat.size - Number(m[2]);
        let end = m[1] && m[2] ? Number(m[2]) : stat.size - 1;
        if (!m[1] && !m[2]) start = 0;
        start = Math.max(0, start);
        end = Math.min(stat.size - 1, end);
        if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stat.size}` } });
        headers.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
        headers.set("Content-Length", String(end - start + 1));
        if (c.req.method === "HEAD") return new Response(null, { status: 206, headers });
        const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream;
        return new Response(stream, { status: 206, headers });
      }
    }
    headers.set("Content-Length", String(stat.size));
    if (c.req.method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { status: 200, headers });
  }

  return {
    get available() {
      return load() !== null;
    },
    scriptHashes: () => {
      load();
      return hashes;
    },
    async serve(c, { origin, config }) {
      const tpl = load();
      if (!tpl) return null;
      let rel: string;
      try {
        rel = decodeURIComponent(c.req.path);
      } catch {
        return new Response("Bad request", { status: 400 });
      }
      if (rel.includes("\0")) return new Response("Bad request", { status: 400 });
      const file = path.resolve(root, `.${rel}`);
      if (file !== root && !file.startsWith(root + path.sep)) return new Response("Not found", { status: 404 });
      if (rel !== "/" && rel !== "/index.html") {
        // build metadata (.vite/manifest.json) and other dot paths are not public files
        if (rel.split("/").some((seg) => seg.startsWith("."))) return new Response("Not found", { status: 404 });
        try {
          const stat = fs.statSync(file);
          if (stat.isFile()) return fileResponse(c, file, stat);
        } catch {
          /* fall through to the SPA */
        }
        // Missing asset files must 404, not return the SPA shell.
        if (/\.[a-z0-9]{1,8}$/i.test(rel)) return new Response("Not found", { status: 404 });
      }
      const pathname = rel === "/index.html" ? "/" : rel;
      const q = c.req.query(LOCALE_PARAM);
      const locale = requestLocale(c);
      let page: { html: string; css: string; hash: string } | null = null;
      if (config && c.req.method === "GET") {
        const key = `${locale}|${pathname}|${JSON.stringify(config)}`;
        if (prerenderCache.has(key)) page = prerenderCache.get(key) ?? null;
        else {
          const pre = await loadPrerender();
          if (pre) {
            try {
              const raw = await pre.render({ path: pathname, locale, config, origin });
              if (raw) {
                const { html, css } = hoistInlineStyles(raw);
                page = { html, css, hash: `sha256-${createHash("sha256").update(css).digest("base64")}` };
              }
            } catch (err) {
              console.error("prerender failed", pathname, err);
              page = null;
            }
            prerenderCache.set(key, page);
          }
        }
      }
      const extraHead = [
        preloadTags(pathname, locale),
        config ? jsonDataBlock("grg-config", config) : "",
        page?.css ? `<style id="grg-ssr-css">${page.css}</style>` : "",
      ]
        .filter(Boolean)
        .join("\n    ");
      const html = renderIndexHtml(tpl, {
        origin,
        path: pathname,
        locale,
        explicitLocale: isLocale(q),
        extraHead,
        rootHtml: page?.html ?? null,
      });
      const headers: Record<string, string> = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", Vary: "Accept-Language, Cookie" };
      if (page?.css) headers[STYLE_HASH_HEADER] = page.hash;
      return new Response(html, { status: isKnownPath(pathname) ? 200 : 404, headers });
    },
  };
}
