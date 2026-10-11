import { createRoot } from "react-dom/client";
import "../renderer-next/styles/index.css";
// The engine's layers inside the viewer frame (the rest of the workspace styles itself per island).
import "./ws/legacy.css";
// Cross-island pieces wired in S4b (removal hatch on the timeline, note focus, transcript corrections…).
import "./ws/integ.css";
import Root from "./shell/Root";
import { setUiPrefs } from "../renderer-next";

// ?lang=ru|uz|en (GARGONA_LANG in main): this launch only, the saved choice stays.
const forcedLang = new URLSearchParams(location.search).get("lang");
if (forcedLang === "ru" || forcedLang === "uz" || forcedLang === "en") setUiPrefs({ lang: forcedLang }, { persist: false });
// Test harness hook (test/lib/drive.mjs): change UI prefs for this window without a reload.
(window as unknown as { __gargonaUi: { setUiPrefs: typeof setUiPrefs } }).__gargonaUi = { setUiPrefs };
import { connect } from "./store";

// Frameless window: the toolbar becomes the drag region (shell.css). Main tells us via window.chrome.
void window.gargona.windowChrome?.({ theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" }).then((r) => {
  if (r?.chromeless) document.documentElement.dataset.chromeless = "";
});

connect().then(() => {
  createRoot(document.getElementById("root")!).render(<Root />);
});
