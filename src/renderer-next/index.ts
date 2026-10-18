// «Взгляд» renderer foundation: one import for screens.
//   import "../renderer-next/styles/index.css";            // once, at the entry
//   import { Button, Mark, Icon, useT, UiRoot } from "../renderer-next";
export * from "./ui";
export * from "./brand";
export * from "./icons";
export { t, translate, useT, useLang, useI18n, getLang, setLang, detectLang, checkDictionaries, defineMessages, fmt, LANG_LABEL, LANGS, type Key, type TFunction, type Lang, type Messages, type MessagesT, type DictFor } from "./i18n";
export { getUiPrefs, setUiPrefs, useUiPrefs, subscribeUiPrefs, DEFAULT_UI_PREFS, type UiPrefs, type ThemePref, type ContrastPref, type MotionPref, MOTION_PRESETS, type TransparencyPref, type Density } from "./prefs";
export { startThemeSync, useThemeSync, useResolvedTheme, getResolvedTheme, resolveTheme, applyTheme, isReducedMotion, withThemeReveal, defaultMotionFor, WINDOW_CHROME, type ResolvedTheme, type ThemeName, type WorkMode } from "./theme";
export { MOTION_CEILING, currentPreset, activePreset, motionCeiling, capAnimation, opacityOnly, animateCapped, startMotionGovernor, governorStats, onPeakSkip, skipPeaks, type MotionPreset } from "./motion";
