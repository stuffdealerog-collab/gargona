/**
 * React.lazy with a `preload()`: when the code is already loaded at the component's first render it
 * renders directly (no Suspense fallback at all); otherwise it goes through React.lazy. The choice is
 * made once per component, so the element type under a mounted tree never changes.
 * main.tsx preloads what the current URL shows before the first render (routes.tsx `preloadPath`).
 */
import { lazy, type ComponentType } from "react";

export type Preloadable<P extends object = object> = ComponentType<P> & { preload: () => Promise<unknown> };

export function lazyWithPreload<P extends object = object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  extra: () => Promise<unknown> = () => Promise.resolve(),
): Preloadable<P> {
  let loaded: ComponentType<P> | null = null;
  let mode: "direct" | "lazy" | null = null;
  const preload = (): Promise<{ default: ComponentType<P> }> =>
    Promise.all([load(), extra()]).then(([m]) => {
      // a stale chunk after a deploy: main.tsx is reloading the page (Vite resolves with nothing)
      if (!m) return new Promise<never>(() => undefined);
      loaded = m.default;
      return m;
    });
  const Lazy = lazy(preload) as unknown as ComponentType<P>;
  const Component = (props: P) => {
    if (mode === null) mode = loaded ? "direct" : "lazy";
    const Direct = loaded;
    return mode === "direct" && Direct ? <Direct {...props} /> : <Lazy {...props} />;
  };
  return Object.assign(Component, { preload });
}
