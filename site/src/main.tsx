// Fonts first (self-hosted subsets, see fonts.css), then tokens, then base styles.
import "./fonts.css";
import "./tokens.css";
import "./base.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { isChunkLoadError, reloadOnce } from "./components/RouteError.tsx";
import { loadDict, setActiveLocale } from "./i18n/dicts.ts";
import { detectLocale, persistLocale } from "./i18n/index.tsx";
import { readInlineConfig } from "./lib/config.tsx";
import { applyTheme } from "./lib/theme.ts";
import { preloadPath } from "./routes.tsx";

applyTheme();

// After a deploy, an open tab may ask for chunks that no longer exist: reload once to get the new
// version (RouteError shows a calm page if it happens again).
window.addEventListener("vite:preloadError", (e) => {
  // reloading: swallow the error. Already reloaded a moment ago: let it reach the page's error screen.
  if (reloadOnce()) e.preventDefault();
});

async function boot() {
  const { locale, fromUrl } = detectLocale();
  if (fromUrl) persistLocale(locale);
  setActiveLocale(locale);
  // The dictionary of this language and the code of this page arrive before the first render, so
  // React replaces the server's prerendered HTML with the same page at once (no placeholder, no jump).
  try {
    await Promise.all([loadDict(locale, "core"), preloadPath(window.location.pathname)]);
  } catch (err) {
    if (isChunkLoadError(err) && reloadOnce()) return;
    // the router's error page takes over; the core dictionary is required for it
    await loadDict(locale, "core").catch(() => undefined);
  }
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <App locale={locale} config={readInlineConfig()} />
    </StrictMode>,
  );
}

void boot();
