/** Page frame: header, <main id="main">, footer, head tags, scroll restore and route announcements. */
import { Suspense, useEffect, useRef } from "react";
import { Outlet, ScrollRestoration, useLocation } from "react-router";
import { useI18n } from "../i18n/index.tsx";
import { usePageCounter } from "../lib/visits.ts";
import { Slit } from "./Feedback.tsx";
import { Footer } from "./Footer.tsx";
import { Header } from "./Header.tsx";
import { RouteMeta } from "./RouteMeta.tsx";
import "./Layout.css";

export function Layout() {
  const { t } = useI18n();
  const { pathname, hash } = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const first = useRef(true);
  usePageCounter();

  // Move focus to the new page for keyboard and screen-reader users (not on first load, not for #anchors).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!hash) mainRef.current?.focus({ preventScroll: true });
  }, [pathname, hash]);

  // Scroll to #anchors after client-side navigation (e.g. "/#how" from another page).
  useEffect(() => {
    if (!hash) return;
    const id = decodeURIComponent(hash.slice(1));
    const t0 = window.setTimeout(() => document.getElementById(id)?.scrollIntoView(), 50);
    return () => window.clearTimeout(t0);
  }, [pathname, hash]);

  return (
    <>
      <RouteMeta />
      <Header />
      <main id="main" ref={mainRef} tabIndex={-1} className="site-main">
        <Suspense
          fallback={
            // keeps the footer below the fold while a page's code loads (no jump when it arrives)
            <div className="container page site-main__pending">
              <Slit label={t("common.loading")} />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>
      <Footer />
      {/* the prerender has no history to restore (and must not emit its inline script) */}
      {!import.meta.env.SSR && <ScrollRestoration />}
    </>
  );
}
