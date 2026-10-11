/**
 * Keeps <head> in sync on client-side navigation and language changes: title, description, robots,
 * canonical, hreflang alternates (ru, uz, en, x-default) and Open Graph. The server writes the same
 * tags into the first HTML response (server/html.ts), so they work without JavaScript too.
 * A page can override the title with <RouteMeta title="…" />.
 */
import { useEffect } from "react";
import { useLocation } from "react-router";
import { seoForPath } from "../config/seo.ts";
import { LOCALE_INFO, LOCALES, useI18n } from "../i18n/index.tsx";
import { LOCALE_PARAM } from "../i18n/locales.ts";

function upsert(selector: string, create: () => HTMLElement, attrs: Record<string, string>) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
}
const meta = (key: "name" | "property", name: string, content: string) =>
  upsert(`meta[${key}="${name}"]`, () => document.createElement("meta"), { [key]: name, content });
const link = (selector: string, attrs: Record<string, string>) => upsert(selector, () => document.createElement("link"), attrs);

export function RouteMeta({ title, description }: { title?: string; description?: string }) {
  const { pathname, search } = useLocation();
  const { t, locale } = useI18n();

  useEffect(() => {
    const seo = seoForPath(pathname);
    const pageTitle = title ?? t(seo.title);
    const desc = description ?? t(seo.description);
    const origin = window.location.origin;
    const url = (l: string | null) => {
      const u = new URL(pathname, origin);
      if (l) u.searchParams.set(LOCALE_PARAM, l);
      return u.toString();
    };
    const explicit = new URLSearchParams(search).has(LOCALE_PARAM);
    document.title = pageTitle;
    meta("name", "description", desc);
    meta("name", "robots", seo.index ? "index, follow" : "noindex, nofollow");
    link('link[rel="canonical"]', { rel: "canonical", href: url(explicit ? locale : null) });
    for (const l of LOCALES) {
      const lang = LOCALE_INFO[l].htmlLang;
      link(`link[rel="alternate"][hreflang="${lang}"]`, { rel: "alternate", hreflang: lang, href: url(l) });
    }
    link('link[rel="alternate"][hreflang="x-default"]', { rel: "alternate", hreflang: "x-default", href: url(null) });
    meta("property", "og:title", pageTitle);
    meta("property", "og:description", desc);
    meta("property", "og:url", url(explicit ? locale : null));
    meta("property", "og:locale", LOCALE_INFO[locale].ogLocale);
    meta("property", "og:image", new URL(`/og-${locale}.png`, origin).toString());
    meta("name", "twitter:image", new URL(`/og-${locale}.png`, origin).toString());
  }, [pathname, search, locale, t, title, description]);

  return null;
}
