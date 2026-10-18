/**
 * Route → head metadata. Used by the SPA (<RouteMeta/>) and by the server, which writes the same
 * localized <title>, description, Open Graph tags and hreflang alternates into index.html so link
 * previews (Telegram does not run JavaScript) and crawlers get real text.
 * When you add a page, add its route here. Isomorphic module.
 */
import type { TextKey } from "../i18n/types.ts";

export interface RouteSeo {
  title: TextKey;
  description: TextKey;
  /** false → <meta name="robots" content="noindex"> and left out of the sitemap. */
  index: boolean;
}

const HOME: RouteSeo = { title: "meta.home.title", description: "meta.home.description", index: true };

const EXACT: Record<string, RouteSeo> = {
  "/": HOME,
  "/pricing": { title: "meta.pricing.title", description: "meta.pricing.description", index: true },
  "/download": { title: "meta.download.title", description: "meta.download.description", index: true },
  "/waitlist": { title: "meta.waitlist.title", description: "meta.waitlist.description", index: true },
  "/hub": { title: "meta.hub.title", description: "meta.hub.description", index: true },
  "/founders": { title: "meta.founders.title", description: "meta.founders.description", index: true },
  "/where": { title: "meta.where.title", description: "meta.where.description", index: true },
  "/login": { title: "meta.login.title", description: "meta.home.description", index: false },
  "/login/email": { title: "meta.login.title", description: "meta.home.description", index: false },
  "/activate": { title: "meta.activate.title", description: "meta.home.description", index: false },
  "/admin": { title: "meta.admin.title", description: "meta.home.description", index: false },
  "/legal/offer": { title: "meta.legal.offer.title", description: "meta.legal.description", index: true },
  "/legal/privacy": { title: "meta.legal.privacy.title", description: "meta.legal.description", index: true },
  "/legal/refunds": { title: "meta.legal.refunds.title", description: "meta.legal.description", index: true },
  "/legal/content": { title: "meta.legal.content.title", description: "meta.legal.description", index: true },
  "/legal/ai": { title: "meta.legal.ai.title", description: "meta.legal.description", index: true },
};

const PREFIX: Array<[string, RouteSeo]> = [
  ["/app/", { title: "meta.app.title", description: "meta.home.description", index: false }],
  ["/checkout/", { title: "meta.checkout.title", description: "meta.pricing.description", index: false }],
  ["/mock-pay/", { title: "meta.mockpay.title", description: "meta.home.description", index: false }],
  ["/h/", { title: "meta.handoff.title", description: "meta.home.description", index: false }],
];

const NOT_FOUND: RouteSeo = { title: "meta.notFound.title", description: "meta.home.description", index: false };

/** Paths listed in /sitemap.xml (each with ru/uz/en alternates). */
export const SITEMAP_PATHS = Object.entries(EXACT)
  .filter(([, v]) => v.index)
  .map(([k]) => k);

export function seoForPath(pathname: string): RouteSeo {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (EXACT[p]) return EXACT[p];
  for (const [prefix, seo] of PREFIX) if (p === prefix.replace(/\/$/, "") || p.startsWith(prefix)) return seo;
  return NOT_FOUND;
}

/** True if the SPA has a route for this path (the server answers 404 for others). */
export function isKnownPath(pathname: string): boolean {
  return seoForPath(pathname) !== NOT_FOUND;
}
