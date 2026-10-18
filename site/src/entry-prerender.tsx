/**
 * Server-side prerender of the public marketing pages (/, /pricing, /download, /hub, /founders, /where), per locale.
 * Built with `vite build --ssr src/entry-prerender.tsx --outDir dist-ssr` (self-contained bundle) and
 * imported by the production server (server/static.ts), which puts the HTML into <div id="root">.
 * The visitor sees the headline, lead, buttons and prices before any JavaScript runs; then main.tsx
 * renders the same page over it (createRoot, no hydration), with the page code preloaded so nothing
 * flashes or moves. The animated mock-ups prerender as their static posters.
 */
import "./i18n/all.ts";
import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { I18nProvider } from "./i18n/index.tsx";
import type { Locale } from "./i18n/locales.ts";
import { ConfigProvider } from "./lib/config.tsx";
import { SessionProvider } from "./lib/session.tsx";
import { Download, Founders, Hub, PRERENDERED_PATHS, Pricing, routes, Where } from "./routes.tsx";
import type { PublicConfig } from "./shared/api-types.ts";

export { PRERENDERED_PATHS };

let ready: Promise<unknown> | null = null;
const handler = createStaticHandler(routes);

/** HTML for <div id="root">, or null when the path is not prerendered. */
export async function render(opts: { path: string; locale: Locale; config: PublicConfig; origin: string }): Promise<string | null> {
  if (!(PRERENDERED_PATHS as readonly string[]).includes(opts.path)) return null;
  // lazy pages render directly once their code is loaded (routes.tsx `page()`)
  ready ??= Promise.all([Pricing.preload(), Download.preload(), Hub.preload(), Founders.preload(), Where.preload()]);
  await ready;
  const ctx = await handler.query(new Request(new URL(opts.path, opts.origin)));
  if (ctx instanceof Response) return null;
  const router = createStaticRouter(handler.dataRoutes, ctx);
  return renderToString(
    <I18nProvider initial={opts.locale}>
      <ConfigProvider initial={opts.config}>
        <SessionProvider>
          <StaticRouterProvider router={router} context={ctx} hydrate={false} />
        </SessionProvider>
      </ConfigProvider>
    </I18nProvider>,
  );
}
