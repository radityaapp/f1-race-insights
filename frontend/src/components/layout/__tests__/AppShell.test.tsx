import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import fixture from "@/test/fixtures/abuDhabi2026.json";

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
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AppShell navigation and operational status", () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(fixture.sessionPace);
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
      expect(screen.getByText("API Ready")).toBeInTheDocument();
    });
    expect(screen.getByText("f1-race-insights")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Select race session" })).toBeInTheDocument();

    // Navigate to Pace & Anomalies placeholder
    await user.click(screen.getByRole("link", { name: "Pace & Anomalies" }));
    expect(
      screen.getByText("Pace & Context-Gating Explorer + Anomaly Inspector"),
    ).toBeInTheDocument();
    expect(screen.getByText("Milestone 6")).toBeInTheDocument();

    // Navigate to Telemetry placeholder
    await user.click(screen.getByRole("link", { name: "Telemetry" }));
    expect(
      screen.getByText("5-Panel Synchronized Distance-Aligned Telemetry Workbench"),
    ).toBeInTheDocument();
    expect(screen.getByText("Milestone 7")).toBeInTheDocument();

    // Navigate to Debrief placeholder
    await user.click(screen.getByRole("link", { name: "Debrief" }));
    expect(screen.getByText("Race Debrief Viewer & Async Ingestion Drawer")).toBeInTheDocument();
    expect(screen.getByText("Milestone 8")).toBeInTheDocument();
  });

  it("shows DB Not Ready badge when /ready returns 503", async () => {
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
      expect(screen.getByText("DB Not Ready")).toBeInTheDocument();
    });
  });
});
