/**
 * Public runtime config from GET /api/config: enabled providers and sign-in methods, the channel URL
 * and bot username (null when unset: hide those links), device limit, trial length.
 *
 * The production server writes the same config into the page (<script id="grg-config"
 * type="application/json">), so the first render already has it (no request, no layout jump against
 * the prerendered HTML). The Vite dev server has no such tag: then it is fetched.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { PublicConfig } from "../shared/api-types.ts";
import { api } from "./api.ts";

const ConfigContext = createContext<PublicConfig | null>(null);

/** Config inlined by the server, or null. */
export function readInlineConfig(): PublicConfig | null {
  if (typeof document === "undefined") return null;
  const el = document.getElementById("grg-config");
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as PublicConfig;
  } catch {
    return null;
  }
}

export function ConfigProvider({ children, initial = null }: { children: ReactNode; initial?: PublicConfig | null }) {
  const [config, setConfig] = useState<PublicConfig | null>(initial);
  useEffect(() => {
    if (initial) return;
    let alive = true;
    api<PublicConfig>("/api/config")
      .then((c) => alive && setConfig(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [initial]);
  return <ConfigContext.Provider value={config}>{children}</ConfigContext.Provider>;
}

/** null until loaded (or when the API is unreachable). */
export function useConfig(): PublicConfig | null {
  return useContext(ConfigContext);
}
