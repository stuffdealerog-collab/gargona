/**
 * Theme on <html data-theme>. The site is the dark "screening room" by default (DESIGN.md §8.1);
 * the light tokens exist for a future toggle. Saved per visitor in localStorage (convenience only).
 */
export type ThemeChoice = "dark" | "light" | "system";
const KEY = "grg.theme";

export function getTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "dark" || v === "light" || v === "system") return v;
  } catch {
    /* storage blocked */
  }
  return "dark";
}

export function applyTheme(choice: ThemeChoice = getTheme()): void {
  const resolved =
    choice === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : choice;
  document.documentElement.dataset.theme = resolved;
}

export function setTheme(choice: ThemeChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    /* storage blocked */
  }
  applyTheme(choice);
}
