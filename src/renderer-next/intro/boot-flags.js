// Optional boot flags for the launch intro (DESIGN §5.1). A classic, synchronous, NON-module script:
// copy it to the renderer's public/ folder and load it in <head> BEFORE any stylesheet:
//   <script src="./boot-flags.js"></script>
// The CSP allows scripts from 'self', just not inline ones. Before the first paint it sets on <html>:
//   data-theme       the saved theme (so a light-theme user never sees a dark boot frame)
//   data-motion      the motion preset the user chose: studio | full | reduce (the OS setting works without it)
//   lang             the saved UI language (the intro's tagline follows it)
//   data-intro       "short" on later launches (the 500 ms mark instead of the 2.6 s first-run intro)
// It reads the same localStorage keys as src/renderer-next/prefs.ts ("gargona.ui") plus
// "gargona.welcomed" (set it to "1" when onboarding finishes). A query string ?intro=full|short
// overrides the launch kind (the main process may pass it with loadFile(..., { query })).
// Installer hand-off: when Gargona-Setup opened this window (--from-installer → the preload's
// window.gargona.app.fromInstaller), the FULL intro plays once per window even on a later launch,
// so the Setup's last frame (the G-coil on the void) flows into it; <html data-intro-from="installer">
// tells the React side (Root) to run the full choreography too.
(function () {
  var html = document.documentElement;
  var ui = {};
  try {
    ui = JSON.parse(localStorage.getItem("gargona.ui") || "{}") || {};
  } catch (e) {
    ui = {};
  }
  var mm = function (q) {
    try {
      return window.matchMedia(q).matches;
    } catch (e) {
      return false;
    }
  };
  var theme = ui.theme === "light" || ui.theme === "dark" ? ui.theme : ui.theme === "system" ? (mm("(prefers-color-scheme: dark)") ? "dark" : "light") : "dark";
  html.setAttribute("data-theme", theme);
  // a preset the person chose (note 27 §1.3); «as the system says» leaves it to prefers-reduced-motion
  if (ui.motion === "reduce" || ui.motion === "full" || ui.motion === "studio") html.setAttribute("data-motion", ui.motion);
  if (ui.lang === "ru" || ui.lang === "en") html.setAttribute("lang", ui.lang);
  else if (ui.lang === "uz") html.setAttribute("lang", "uz-Latn");
  var kind = null;
  try {
    kind = new URLSearchParams(location.search).get("intro");
  } catch (e) {
    kind = null;
  }
  var welcomed = false;
  try {
    welcomed = localStorage.getItem("gargona.welcomed") === "1";
  } catch (e) {
    welcomed = false;
  }
  var fromInstaller = false;
  try {
    fromInstaller = !!(window.gargona && window.gargona.app && window.gargona.app.fromInstaller) && sessionStorage.getItem("gargona.installerIntro") !== "1";
    if (fromInstaller) sessionStorage.setItem("gargona.installerIntro", "1");
  } catch (e) {
    fromInstaller = false;
  }
  if (fromInstaller && kind !== "short") {
    kind = "full";
    html.setAttribute("data-intro-from", "installer");
  }
  if (kind === "short" || (kind !== "full" && welcomed)) html.setAttribute("data-intro", "short");
})();
