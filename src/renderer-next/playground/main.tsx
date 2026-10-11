// Playground for the «Взгляд» renderer. Every file in ./routes becomes a hash route:
//   routes/ui-kit.tsx → #ui-kit, routes/home.tsx → #home, …
// A route module default-exports a component and may export `meta = { title, order }`.
// No need to edit this file to add a screen. Hash query params configure the page:
//   #home?theme=light&lang=en&contrast=high&motion=reduce&transparency=reduce&density=s
//   + mock states from ./mock (licence=expiring, projects=0, claude=missing).
// Shortcuts: Alt+T theme, Alt+L language, Alt+M motion, Alt+0 route index.
import { StrictMode, Suspense, lazy, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";
import { createRoot } from "react-dom/client";
import "../styles/index.css";
import "./playground.css";
import { installMockApi } from "./mock";
import { getUiPrefs, setUiPrefs, LANGS, type UiPrefs } from "../prefs";
import { startThemeSync } from "../theme";
import { Toaster } from "../ui";
import { useT } from "../i18n";

installMockApi();

type RouteModule = { default: ComponentType; meta?: { title?: string; order?: number } };
const modules = import.meta.glob<RouteModule>("./routes/*.tsx");

/** Routes the design plan expects; missing ones render a placeholder until their agent lands them. */
const PLANNED: { id: string; title: string }[] = [
  { id: "ui-kit", title: "UI kit · бренд, токены, компоненты" },
  { id: "intro", title: "Интро (§5.1)" },
  { id: "onboarding", title: "Онбординг (§5.2)" },
  { id: "home", title: "Главная (§5.3)" },
  { id: "new-project", title: "Новый проект и досье стиля (§5.4)" },
  { id: "activation", title: "Активация «Нейрозумер» (§5.13)" },
  { id: "presence", title: "Змея — присутствие Claude (§6)" },
];

const lazyRoutes = new Map<string, LazyExoticComponent<ComponentType>>();
for (const [path, load] of Object.entries(modules)) {
  const id = path.replace(/^\.\/routes\//, "").replace(/\.tsx$/, "");
  if (id.startsWith("_")) continue;
  lazyRoutes.set(id, lazy(() => load().then((m) => ({ default: m.default }))));
}

function parseHash(): { route: string; q: URLSearchParams } {
  const h = location.hash.replace(/^#\/?/, "");
  const i = h.indexOf("?");
  return { route: (i >= 0 ? h.slice(0, i) : h) || "", q: new URLSearchParams(i >= 0 ? h.slice(i + 1) : "") };
}

/** Hash params override prefs for this page view without persisting them. */
function applyQuery(q: URLSearchParams) {
  const patch: Partial<UiPrefs> = {};
  const keys = ["theme", "lang", "contrast", "motion", "transparency", "density"] as const;
  for (const k of keys) {
    const v = q.get(k);
    if (v) (patch as Record<string, string>)[k] = v;
  }
  if (Object.keys(patch).length) setUiPrefs(patch, { persist: false });
}

function Placeholder({ id }: { id: string }) {
  const p = PLANNED.find((r) => r.id === id);
  return (
    <div className="pg-placeholder">
      <p className="g-label">#{id}</p>
      <h1 className="g-display-s">{p?.title ?? id}</h1>
      <p className="g-body g-text-2">Экран ещё не собран. Добавьте src/renderer-next/playground/routes/{id}.tsx — роутер подхватит его сам.</p>
      <a className="g-btn" href="#">Все экраны</a>
    </div>
  );
}

function Index() {
  const ids = [...new Set([...PLANNED.map((r) => r.id), ...lazyRoutes.keys()])];
  return (
    <div className="pg-index">
      <p className="g-label">Gargona · playground</p>
      <h1 className="g-display-m">Взгляд</h1>
      <ul>
        {ids.map((id) => {
          const p = PLANNED.find((r) => r.id === id);
          return (
            <li key={id}>
              <a href={`#${id}`} className="pg-index-link">
                <span className="g-title">#{id}</span>
                <span className="g-caption g-text-3">{p?.title ?? ""}</span>
                <span className="g-pill" data-tone={lazyRoutes.has(id) ? "ok" : undefined}>{lazyRoutes.has(id) ? "готов" : "нет"}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function App() {
  const [{ route }, setLoc] = useState(parseHash);
  const t = useT();
  useEffect(() => startThemeSync(), []);
  useEffect(() => {
    const onHash = () => {
      const next = parseHash();
      applyQuery(next.q);
      setLoc(next);
    };
    window.addEventListener("hashchange", onHash);
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const p = getUiPrefs();
      if (e.code === "KeyT") setUiPrefs({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }, { persist: false });
      else if (e.code === "KeyL") {
        const cur = p.lang === "auto" ? "ru" : p.lang;
        setUiPrefs({ lang: LANGS[(LANGS.indexOf(cur) + 1) % LANGS.length] }, { persist: false });
      } else if (e.code === "KeyM") setUiPrefs({ motion: document.documentElement.dataset.motion === "reduce" ? "full" : "reduce" }, { persist: false });
      else if (e.code === "Digit0") location.hash = "";
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  const Route = lazyRoutes.get(route);
  return (
    <>
      {route === "" ? (
        <Index />
      ) : Route ? (
        <Suspense fallback={null}>
          <Route />
        </Suspense>
      ) : (
        <Placeholder id={route} />
      )}
      <Toaster closeLabel={t("common.close")} />
    </>
  );
}

applyQuery(parseHash().q);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
