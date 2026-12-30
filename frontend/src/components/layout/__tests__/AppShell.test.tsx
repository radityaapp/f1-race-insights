import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import fixture from "@/test/fixtures/abuDhabi2026.json";
import debriefFixture from "@/test/fixtures/debriefAbuDhabi2026.json";
import telemetryFixture from "@/test/fixtures/telemetryCompareAbuDhabi2026.json";
import { THEME_STORAGE_KEY, ThemeProvider } from "@/theme/ThemeContext";

vi.mock("echarts", () => {
  const mockChart = {
    group: "",
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
    dispatchAction: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
    isDisposed: vi.fn(() => false),
  };
  return {
    init: vi.fn(() => mockChart),
    connect: vi.fn(),
  };
});

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderApp(initialEntry = "/") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe("AppShell navigation and operational status", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.colorScheme = "dark";
  });

  it("shows API Ready status, Session Selector, and navigates across workbench tabs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        return mockJsonResponse(fixture.readyOk);
      }
      if (url.includes("/api/v1/sessions/11436/debrief")) {
        return mockJsonResponse(debriefFixture.debriefJson);
      }
      if (url.includes("/api/v1/sessions/11436/telemetry/compare")) {
        return mockJsonResponse(telemetryFixture);
      }
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(fixture.sessionPace);
      }
      if (url.includes("/api/v1/sessions/11436/anomalies")) {
        return mockJsonResponse(fixture.sessionAnomalies);
      }
      if (url.includes("/api/v1/sessions/11436/race-control")) {
        return mockJsonResponse(fixture.raceControl);
      }
      if (url.includes("/api/v1/sessions/11436")) {
        return mockJsonResponse(fixture.sessionDetail);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(fixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderApp();

    await waitFor(() => {
      expect(screen.getByText("API READY")).toBeInTheDocument();
    });
    expect(screen.getByText("F1 RACE INSIGHTS")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Select race session" })).toBeInTheDocument();

    // Primary navigation renders pure typographic links without inline icons or scrollbars
    const nav = screen.getByRole("navigation", { name: "Primary workbench navigation" });
    expect(nav.querySelectorAll("svg")).toHaveLength(0);
    expect(nav.className).toContain("overflow-y-hidden");
    expect(nav.className).toContain("lg:overflow-visible");
    expect(nav.className).toContain("[scrollbar-width:none]");

    // Session selector uses calm neutral semantic border without red focus ring
    const selector = screen.getByRole("combobox", { name: "Select race session" });
    expect(selector.className).toContain("border-[var(--border-strong)]");
    expect(selector.className).not.toContain("ring-[#E10600]");

    // Theme toggle switches cleanly between Pit-Wall dark and Swiss Daylight light mode
    const themeToggle = screen.getByTestId("theme-toggle");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(themeToggle).toHaveAttribute("aria-label", "Switch to Swiss Daylight light mode");
    await user.click(themeToggle);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(themeToggle).toHaveAttribute("aria-label", "Switch to Pit-Wall dark mode");
    await user.click(themeToggle);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    // Navigate to live Pace & Anomalies workbench
    await user.click(screen.getByRole("link", { name: "Pace & Anomalies" }));
    await waitFor(() => {
      expect(screen.getByText("Pace, Strategy & Context-Gating Explorer")).toBeInTheDocument();
    });
    expect(screen.getByText("Context-Gating Efficiency")).toBeInTheDocument();

    // Navigate to live Telemetry Workbench
    await user.click(screen.getByRole("link", { name: "Telemetry" }));
    await waitFor(() => {
      expect(screen.getByText("5-Panel Telemetry Workbench")).toBeInTheDocument();
    });
    expect(screen.getByRole("img", { name: "Telemetry speed trace chart" })).toBeInTheDocument();

    // Navigate to live Race Debrief Viewer
    await user.click(screen.getByRole("link", { name: "Debrief" }));
    await waitFor(() => {
      expect(screen.getByText("POST-RACE ENGINEERING DEBRIEF")).toBeInTheDocument();
    });
    expect(screen.getByText("Executive Pace Summary")).toBeInTheDocument();

    // Open global Async Ingestion Drawer from AppShell top bar
    await user.click(screen.getByRole("button", { name: /Ingest Session/i }));
    expect(screen.getByRole("dialog", { name: "Ingest OpenF1 Session" })).toBeInTheDocument();
  });

  it("shows DEGRADED indicator when /ready returns 503", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        return mockJsonResponse(fixture.readyError, 503);
      }
      return mockJsonResponse({ sessions: [], count: 0 });
    });

    renderApp();

    await waitFor(() => {
      expect(screen.getByText("DEGRADED")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("API Degraded")).toBeInTheDocument();
  });
});
