// Environment for every Electron process a test or script starts (drive.mjs and direct spawns).
//
//   import { electronEnv, assertOffscreen, OFFSCREEN_FLAGS } from "./lib/electron-env.mjs";
//   const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: "workspace" });
//   const app = spawn(electron, [...OFFSCREEN_FLAGS, root], { env: assertOffscreen(env), stdio: "ignore", windowsHide: true });
//
// Test instances never appear on the desktop: GARGONA_OFFSCREEN=1 makes a development build render its
// window offscreen (src/main/index.ts), so a run never covers the owner's screen or steals focus. Only
// GARGONA_VISIBLE=1, set by a person on purpose, shows the window. Anything else — an inherited
// GARGONA_OFFSCREEN=0, an empty one, one in `extra` — is overridden to "1": a stray variable can never
// make a window visible. ELECTRON_RUN_AS_NODE is always removed: the child must start as Electron.
//
// Packaged builds ignore GARGONA_OFFSCREEN (it is a development switch), so a test that starts a
// packaged Gargona must ask `mayShowPackagedWindow()` first.

/** True when this run may show windows (a person set GARGONA_VISIBLE=1). */
export const visible = () => process.env.GARGONA_VISIBLE === "1";

/** process.env + `extra`, with GARGONA_OFFSCREEN=1 unless GARGONA_VISIBLE=1, without ELECTRON_RUN_AS_NODE. */
export function electronEnv(extra = {}, base = process.env) {
  const env = { ...base, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  if (visible()) delete env.GARGONA_OFFSCREEN;
  else env.GARGONA_OFFSCREEN = "1";
  return env;
}

/**
 * Chromium switches that keep an offscreen (or covered) window rendering at full rate: without them a
 * window Windows thinks is hidden is throttled and its media clock stalls.
 */
export const OFFSCREEN_FLAGS = ["--disable-features=CalculateNativeWinOcclusion", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];

/**
 * A packaged Gargona cannot be kept off the screen. Such checks run only with GARGONA_VISIBLE=1 (the
 * owner, on purpose); otherwise they are skipped with this reason.
 */
export function mayShowPackagedWindow() {
  return visible();
}
export const PACKAGED_WINDOW_SKIP = "skipped: a packaged Gargona opens a visible window (packaged builds ignore GARGONA_OFFSCREEN); run with GARGONA_VISIBLE=1 on purpose to include it";

/**
 * Throws when `env` would start a visible development window although nobody asked for one; returns
 * `env` otherwise. Every spawn of the dev Electron passes its env through it (after the last change).
 */
export function assertOffscreen(env) {
  if (env.GARGONA_OFFSCREEN !== "1" && !visible()) throw new Error("refusing to start a visible Electron window: use electronEnv() (GARGONA_OFFSCREEN=1) or set GARGONA_VISIBLE=1 on purpose");
  if (env.ELECTRON_RUN_AS_NODE) throw new Error("ELECTRON_RUN_AS_NODE is set: the child would start as Node, not as the app (use electronEnv())");
  return env;
}
