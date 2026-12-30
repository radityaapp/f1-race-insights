import { createContext, useContext } from "react";

export type ThemeMode = "dark" | "light";

export const THEME_STORAGE_KEY = "f1_race_insights_theme";

export interface ThemeContextValue {
  readonly theme: ThemeMode;
  readonly setTheme: (next: ThemeMode) => void;
  readonly toggleTheme: () => void;
}

const FALLBACK_THEME_CONTEXT: ThemeContextValue = {
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
};

export const ThemeContext = createContext<ThemeContextValue>(FALLBACK_THEME_CONTEXT);

export function parseStoredTheme(raw: string | null | undefined): ThemeMode {
  return raw === "light" ? "light" : "dark";
}

export function readStoredTheme(): ThemeMode {
  if (typeof window === "undefined") {
    return "dark";
  }
  try {
    return parseStoredTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "dark";
  }
}

export function applyDocumentTheme(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }
}

export function persistTheme(theme: ThemeMode): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or privacy-mode errors cleanly.
  }
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
