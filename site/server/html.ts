/**
 * Server-side head for the SPA's index.html: localized <title>, description, Open Graph,
 * robots, canonical and hreflang alternates (ru, uz, en, x-default), plus <html lang>.
 * Telegram link previews and most crawlers read these without running JavaScript.
 * The SPA keeps the same tags up to date on navigation (src/components/RouteMeta.tsx).
 */
import { createHash } from "node:crypto";
import { seoForPath, SITEMAP_PATHS } from "../src/config/seo.ts";
import "../src/i18n/all.ts"; // registers every dictionary for createTranslator
import { createTranslator } from "../src/i18n/dicts.ts";
import { LOCALE_INFO, LOCALE_PARAM, LOCALES, type Locale } from "../src/i18n/locales.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const HEAD_MARKER = "<!--app-head-->";

export function localeUrl(origin: string, path: string, locale: Locale | null): string {
  const u = new URL(path, origin);
  if (locale) u.searchParams.set(LOCALE_PARAM, locale);
  return u.toString();
}

export function headTags(opts: { origin: string; path: string; locale: Locale; explicitLocale: boolean }): { title: string; tags: string } {
  const { origin, path, locale } = opts;
  const seo = seoForPath(path);
  const tr = createTranslator(locale);
  const title = tr.t(seo.title);
  const description = tr.t(seo.description);
  const canonical = localeUrl(origin, path, opts.explicitLocale ? locale : null);
  const lines = [
    `<meta name="description" content="${esc(description)}">`,
    `<meta name="author" content="ARTIFICIUM">`,
    `<meta name="robots" content="${seo.index ? "index, follow" : "noindex, nofollow"}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    ...LOCALES.map((l) => `<link rel="alternate" hreflang="${LOCALE_INFO[l].htmlLang}" href="${esc(localeUrl(origin, path, l))}">`),
    `<link rel="alternate" hreflang="x-default" href="${esc(localeUrl(origin, path, null))}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Gargona">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:locale" content="${LOCALE_INFO[locale].ogLocale}">`,
    ...LOCALES.filter((l) => l !== locale).map((l) => `<meta property="og:locale:alternate" content="${LOCALE_INFO[l].ogLocale}">`),
    `<meta property="og:image" content="${esc(new URL(`/og-${locale}.png`, origin).toString())}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${esc(new URL(`/og-${locale}.png`, origin).toString())}">`,
  ];
  return { title, tags: lines.join("\n    ") };
}

export function renderIndexHtml(
  template: string,
  opts: { origin: string; path: string; locale: Locale; explicitLocale: boolean; extraHead?: string; rootHtml?: string | null },
): string {
  const { title, tags } = headTags(opts);
  const head = opts.extraHead ? `${tags}
    ${opts.extraHead}` : tags;
  let html = template
    .replace(/<html([^>]*?)\slang="[^"]*"/, `<html$1 lang="${LOCALE_INFO[opts.locale].htmlLang}"`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(HEAD_MARKER, head);
  if (opts.rootHtml) html = html.replace('<div id="root"></div>', () => `<div id="root">${opts.rootHtml}</div>`);
  return html;
}

/** JSON for a <script type="application/json"> data block (never executed, so the CSP allows it). */
export function jsonDataBlock(id: string, value: unknown): string {
  const json = JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<script id="${id}" type="application/json">${json}</script>`;
}

/** sha256 hashes of inline <script> blocks, for the CSP. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    if (m[1].trim()) out.push(`sha256-${createHash("sha256").update(m[1]).digest("base64")}`);
  }
  return out;
}

export function sitemapXml(origin: string): string {
  const urls = SITEMAP_PATHS.map((p) => {
    const alts = [
      ...LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(localeUrl(origin, p, l))}"/>`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(localeUrl(origin, p, null))}"/>`,
    ].join("\n");
    return `  <url>\n    <loc>${esc(localeUrl(origin, p, null))}</loc>\n${alts}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`;
}

export function robotsTxt(origin: string): string {
  return ["User-agent: *", "Allow: /", "Disallow: /api/", "Disallow: /app", "Disallow: /admin", "Disallow: /activate", "Disallow: /checkout/", "Disallow: /mock-pay/", `Sitemap: ${origin}/sitemap.xml`, ""].join("\n");
}
