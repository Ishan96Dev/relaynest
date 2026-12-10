export type ThemeChoice = "dark" | "light" | "system";

export const THEME_CHANGED_EVENT = "rn:theme-changed";

export function isLightChoice(choice: ThemeChoice): boolean {
  if (choice === "light") return true;
  if (choice === "dark") return false;
  if (typeof window === "undefined") return false;
  return !window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Applies the theme class on <html>, persists across both storage keys, and notifies listeners. */
export function applyTheme(choice: ThemeChoice) {
  if (typeof document === "undefined") return;
  const light = isLightChoice(choice);
  document.documentElement.classList.toggle("light", light);
  try {
    localStorage.setItem("rn-theme", choice);
    const rawPrefs = localStorage.getItem("rn:preferences");
    if (rawPrefs) {
      const parsed = JSON.parse(rawPrefs) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        parsed.theme = choice;
        localStorage.setItem("rn:preferences", JSON.stringify(parsed));
      }
    }
  } catch {
    /* storage unavailable */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: { theme: choice, isLight: light } }));
  }
}

export function readTheme(): ThemeChoice {
  if (typeof window === "undefined") return "dark";
  try {
    const direct = localStorage.getItem("rn-theme");
    if (direct === "light" || direct === "dark" || direct === "system") return direct;
    const rawPrefs = localStorage.getItem("rn:preferences");
    if (rawPrefs) {
      const parsed = JSON.parse(rawPrefs) as { theme?: unknown };
      if (parsed?.theme === "light" || parsed?.theme === "dark" || parsed?.theme === "system") {
        return parsed.theme;
      }
    }
  } catch {
    /* storage unavailable */
  }
  return "dark";
}
