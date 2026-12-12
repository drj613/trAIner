"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { readPreference, writePreference } from "@/lib/workspace/preferences";

const THEME_KEY = "trainer-theme";
const IRIS_MODE_KEY = "trainer-iris-mode";
const DENSITY_KEY = "trainer-density";
const MONO_KEY = "trainer-mono";

export const THEMES = ["iris", "editor", "terminal", "logbook", "linen", "paper", "midnight"] as const;
export const IRIS_MODES = ["device", "light", "dark"] as const;
type Theme = typeof THEMES[number];
type IrisMode = typeof IRIS_MODES[number];

type Appearance = {
  theme: Theme;
  irisMode: IrisMode;
  isIrisMobile: boolean;
  phone: boolean;
  setTheme: (theme: Theme) => void;
  setIrisMode: (mode: IrisMode) => void;
};

const AppearanceContext = createContext<Appearance | null>(null);

export function useAppearance() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) throw new Error("Appearance controls require ThemeProvider");
  return appearance;
}

export function useIsIrisMobile() {
  return useContext(AppearanceContext)?.isIrisMobile ?? false;
}

export function useIsPhone() {
  return useContext(AppearanceContext)?.phone ?? false;
}

function useMedia(query: string) {
  const media = useMemo(() => window.matchMedia?.(query), [query]);
  return useSyncExternalStore(
    (notify) => {
      media?.addEventListener("change", notify);
      return () => media?.removeEventListener("change", notify);
    },
    () => media?.matches ?? false,
  );
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, selectTheme] = useState<Theme>(() => {
    const saved = readPreference(THEME_KEY);
    return THEMES.find(t => t === saved) ?? "linen";
  });
  const [irisMode, selectMode] = useState<IrisMode>(() => {
    const saved = readPreference(IRIS_MODE_KEY);
    return IRIS_MODES.find(m => m === saved) ?? "device";
  });
  const phone = useMedia("(max-width: 767px)");
  const prefersDark = useMedia("(prefers-color-scheme: dark)");
  const dark = irisMode === "device" ? prefersDark : irisMode === "dark";

  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.theme = theme;
    if (theme === "iris") html.dataset.irisMode = dark ? "dark" : "light";
    else delete html.dataset.irisMode;

    const chrome = document.querySelector('meta[name="theme-color"]');
    chrome?.setAttribute("content", theme === "iris" ? (dark ? "#393354" : "#d5d9f4") : "#2f6fdf");
  }, [theme, dark]);

  useLayoutEffect(() => {
    const html = document.documentElement;
    html.setAttribute("data-density", readPreference(DENSITY_KEY) ?? "default");
    html.setAttribute("data-mono", readPreference(MONO_KEY) ?? "jetbrains");
    html.setAttribute("data-units", "lb");
    html.setAttribute("data-compact-cells", "off");
    html.setAttribute("data-rails", "on");
    html.setAttribute("data-spark", "off");
    html.setAttribute("data-save-mode", "discrete");
  }, []);

  function setTheme(next: Theme) {
    writePreference(THEME_KEY, next);
    selectTheme(next);
  }

  function setIrisMode(next: IrisMode) {
    writePreference(IRIS_MODE_KEY, next);
    selectMode(next);
  }

  return (
    <AppearanceContext.Provider value={{ theme, irisMode, phone, isIrisMobile: theme === "iris" && phone, setTheme, setIrisMode }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function setDensity(density: "comfy" | "default" | "dense") {
  if (typeof window === "undefined") return;
  document.documentElement.setAttribute("data-density", density);
  writePreference(DENSITY_KEY, density);
}

export function setMono(mono: "jetbrains" | "system") {
  if (typeof window === "undefined") return;
  document.documentElement.setAttribute("data-mono", mono);
  writePreference(MONO_KEY, mono);
}
