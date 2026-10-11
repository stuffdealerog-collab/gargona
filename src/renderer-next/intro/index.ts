// Launch intro (DESIGN §5.1): the boot snippet (paste intro/boot-snippet.html into index.html) and the
// React side that adopts it.
export { Intro, dismissBootIntro, isBootIntroActive, type IntroProps, type IntroTarget } from "./Intro";
export { bootIntroMarkup, bootIntroSnippet, bootGeometry, BOOT_T, BOOT_ROOT_ID, BOOT_MARK_PX } from "./boot";

/**
 * The window was opened by Gargona-Setup (boot-flags.js saw window.gargona.app.fromInstaller, once per
 * window): play the FULL intro even on a later launch, so the installer's last frame flows into it.
 */
export function introFromInstaller(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-intro-from") === "installer";
}
