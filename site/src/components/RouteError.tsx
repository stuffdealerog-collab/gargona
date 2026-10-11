/**
 * Error page for both top-level routes (router.tsx `errorElement`): a calm, translated «something went
 * wrong» with a reload button — never React Router's developer screen or a stack trace.
 *
 * After a deploy the hashed chunks change, so an open tab that navigates to a lazy page fails to load
 * the old chunk. That case reloads the page once by itself (guarded in sessionStorage, so a real outage
 * cannot loop); if it happens again, the page says the site was updated and offers a reload.
 */
import { useEffect } from "react";
import { useRouteError } from "react-router";
import { useI18n } from "../i18n/index.tsx";
import { Mark } from "./Mark.tsx";
import "../pages/pages.css";
import { okina } from "./Okina.tsx";

const RELOAD_KEY = "grg.chunkReloadAt";
const RELOAD_GUARD_MS = 60_000;

/** True for "the code of this page could not be loaded" (stale chunk after a deploy, flaky network). */
export function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to load module script|ChunkLoadError|Unable to preload CSS/i.test(
    msg,
  );
}

/** Reload once per minute at most. Returns false when a reload already happened recently. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: do not risk a reload loop
  }
  window.location.reload();
  return true;
}

export function RouteError() {
  const { t } = useI18n();
  const error = useRouteError();
  const chunk = isChunkLoadError(error);

  useEffect(() => {
    if (chunk) reloadOnce();
    else console.error(error);
  }, [chunk, error]);

  return (
    <main id="main" className="error-page">
      <div className="container container--narrow page stack">
        <span className="error-page__mark" aria-hidden="true">
          <Mark size={40} />
        </span>
        <h1 className="display-s">{okina(chunk ? t("error.updated.title") : t("error.title"))}</h1>
        <p className="muted">{chunk ? t("error.updated.text") : t("error.text")}</p>
        <div className="error-page__actions">
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            {t("error.reload")}
          </button>
          <a className="btn btn--ghost" href="/">
            {t("notFound.home")}
          </a>
        </div>
      </div>
    </main>
  );
}
