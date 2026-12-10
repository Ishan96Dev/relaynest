"use client";

import { Moon, Sun } from "lucide-react";
import * as React from "react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { THEME_CHANGED_EVENT, applyTheme, isLightChoice, readTheme } from "@/lib/theme";

export function ThemeToggle() {
  const { prefs, setThemeAndSync } = usePreferences();
  // Default false during SSR so initial markup matches dark default; syncs to actual DOM class on mount.
  const [isLight, setIsLight] = React.useState(false);

  const syncFromDom = React.useCallback(() => {
    if (typeof document === "undefined") return;
    setIsLight(document.documentElement.classList.contains("light"));
  }, []);

  React.useEffect(() => {
    // Sync immediately from the active <html> class (set pre-hydration by layout themeScript).
    syncFromDom();

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => {
      const activeChoice = readTheme();
      if (activeChoice === "system") {
        applyTheme("system");
      }
      syncFromDom();
    };
    const onThemeEvent = () => syncFromDom();
    const onStorage = (e: StorageEvent) => {
      if (e.key === "rn-theme" || e.key === "rn:preferences") {
        applyTheme(readTheme());
        syncFromDom();
      }
    };

    const observer = new MutationObserver(syncFromDom);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    mq.addEventListener("change", onMediaChange);
    window.addEventListener(THEME_CHANGED_EVENT, onThemeEvent);
    window.addEventListener("storage", onStorage);
    return () => {
      observer.disconnect();
      mq.removeEventListener("change", onMediaChange);
      window.removeEventListener(THEME_CHANGED_EVENT, onThemeEvent);
      window.removeEventListener("storage", onStorage);
    };
  }, [syncFromDom]);

  // Also sync whenever PreferencesProvider updates prefs.theme inside authenticated dashboard pages.
  React.useEffect(() => {
    if (typeof document === "undefined") return;
    setIsLight(document.documentElement.classList.contains("light"));
  }, [prefs.theme]);

  function handleToggle() {
    const currentlyLight =
      typeof document !== "undefined" ? document.documentElement.classList.contains("light") : isLight;
    const next = currentlyLight ? "dark" : "light";
    setIsLight(isLightChoice(next));
    void setThemeAndSync(next);
  }

  const label = isLight ? "Switch to dark theme" : "Switch to light theme";

  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      data-side="bottom"
      onClick={handleToggle}
      className="grid-cols-1 grid size-10 place-items-center rounded-lg text-foreground/90 transition hover:bg-foreground/5 active:scale-95"
    >
      <Moon className="hidden size-5 light:block" aria-hidden />
      <Sun className="block size-5 light:hidden" aria-hidden />
    </button>
  );
}
