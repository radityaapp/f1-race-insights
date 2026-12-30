import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { normalizeTeamColor } from "@/lib/f1Theme";
import { THEME_STORAGE_KEY, ThemeProvider, useTheme } from "@/theme/ThemeContext";

function ThemeProbe() {
  const { theme, setTheme, toggleTheme } = useTheme();
  return (
    <div>
      <span data-testid="current-theme">{theme}</span>
      <button type="button" onClick={toggleTheme}>
        Toggle Theme
      </button>
      <button type="button" onClick={() => setTheme("light")}>
        Set Light
      </button>
      <button type="button" onClick={() => setTheme("dark")}>
        Set Dark
      </button>
    </div>
  );
}

describe("ThemeContext and Swiss Daylight persistence", () => {
  afterEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.colorScheme = "dark";
  });

  it("defaults to dark mode when localStorage is empty and syncs DOM attributes", () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("current-theme")).toHaveTextContent("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("toggles between dark and light mode, persists to localStorage, and restores on remount", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Toggle Theme" }));
    expect(screen.getByTestId("current-theme")).toHaveTextContent("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    unmount();

    // Remounting reads persisted "light" mode immediately
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("current-theme")).toHaveTextContent("light");
    expect(document.documentElement.dataset.theme).toBe("light");

    await user.click(screen.getByRole("button", { name: "Set Dark" }));
    expect(screen.getByTestId("current-theme")).toHaveTextContent("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("falls back safely to dark mode when localStorage contains corrupted values", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "neon-ultraviolet");

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("current-theme")).toHaveTextContent("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("returns safe dark fallback when useTheme is called outside ThemeProvider", () => {
    render(<ThemeProbe />);
    expect(screen.getByTestId("current-theme")).toHaveTextContent("dark");
  });

  it("deepens bright F1 team hex colors in light mode while preserving dark mode colors", () => {
    // Mercedes bright teal deepens in light mode for crisp contrast on white canvas
    expect(normalizeTeamColor("00D7B6", "dark")).toBe("#00D7B6");
    expect(normalizeTeamColor("00D7B6", "light")).not.toBe("#00D7B6");

    // Near-white Haas livery deepens aggressively in light mode
    expect(normalizeTeamColor("FFFFFF", "dark")).toBe("#FFFFFF");
    expect(normalizeTeamColor("FFFFFF", "light")).toBe("#616161");

    // Ferrari red and Red Bull blue already have strong contrast on light canvas
    expect(normalizeTeamColor("E8002D", "light")).toBe("#E8002D");
    expect(normalizeTeamColor("3671C6", "light")).toBe("#3671C6");
  });
});
