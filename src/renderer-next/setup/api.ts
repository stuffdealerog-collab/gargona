// The window.gargona surface this module needs (components, updates, app info), read through one
// accessor so the playground and UI tests can swap in a mock bridge.
//   setSetupBridge(mock)   — playground / tests; null restores window.gargona
import type { AppInfo, ComponentInfo, SetupBridge, UpdateInfo } from "./types";

let override: SetupBridge | null = null;
const swapListeners = new Set<() => void>();

export function setupBridge(): SetupBridge | null {
  if (override) return override;
  if (typeof window === "undefined") return null;
  return ((window as unknown as { gargona?: SetupBridge }).gargona ?? null) as SetupBridge | null;
}

/** Replace the bridge (playground mocks, UI tests). Stores restart on the new bridge. */
export function setSetupBridge(b: SetupBridge | null): void {
  override = b;
  swapListeners.forEach((l) => l());
}

export function onBridgeSwap(cb: () => void): () => void {
  swapListeners.add(cb);
  return () => swapListeners.delete(cb);
}

/** App identity from the preload (window.gargona.app); null in builds that predate it. */
export function appInfo(): AppInfo | null {
  const a = setupBridge()?.app;
  return a && typeof a === "object" ? a : null;
}

/** Subscribe to a main-process push channel; older preloads throw on unknown channels. */
export function listen(channel: string, cb: (payload: any) => void): () => void {
  try {
    return setupBridge()?.on?.(channel, cb) ?? (() => undefined);
  } catch {
    return () => undefined;
  }
}

export async function rpc<T = unknown>(method: string, params?: unknown): Promise<T | null> {
  try {
    const r = await setupBridge()?.rpc?.(method, params);
    return r && !r.error ? (r.result as T) : null;
  } catch {
    return null;
  }
}

const IDS = new Set(["ffmpeg", "speech", "speech-uz", "ytdlp", "claude"]);

/** Accepts one ComponentInfo; anything else is null. */
export function asComponent(v: unknown): ComponentInfo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<ComponentInfo>;
  return typeof o.id === "string" && IDS.has(o.id) && typeof o.state === "string" ? (o as ComponentInfo) : null;
}

/** components.list may return an array or { components: [] }. */
export function asComponentList(v: unknown): ComponentInfo[] | null {
  const arr = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { components?: unknown }).components) ? (v as { components: unknown[] }).components : null;
  if (!arr) return null;
  return arr.map(asComponent).filter((c): c is ComponentInfo => !!c);
}

export function asUpdate(v: unknown): UpdateInfo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<UpdateInfo>;
  return typeof o.state === "string" ? (o as UpdateInfo) : null;
}
