import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionProvider } from "@/features/sessions/SessionContext";
import { SessionHubPage } from "@/features/sessions/SessionHubPage";
import fixture from "@/test/fixtures/abuDhabi2026.json";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderSessionHub(initialEntry = "/") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SessionProvider>
          <SessionHubPage />
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SessionHubPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders loading skeleton before session queries settle", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    renderSessionHub();
    expect(screen.getByLabelText("Loading session overview")).toBeInTheDocument();
  });

  it("renders Abu Dhabi 2026 metadata, weather, warning badge, coverage counts, and driver scope tabs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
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
    renderSessionHub();

    await waitFor(() => {
      expect(screen.getByText("2026 United Arab Emirates - Race")).toBeInTheDocument();
    });

    expect(screen.getByText(/Yas Marina Circuit/)).toBeInTheDocument();
    expect(screen.getByText("2026-12-06 13:00 UTC")).toBeInTheDocument();
    expect(screen.getByText("58 Laps")).toBeInTheDocument();

    // Data quality warning badge & weather envelope
    expect(screen.getByText("WEATHER_SENSOR_DROPOUT_FILTERED")).toBeInTheDocument();
    expect(screen.getByText("30.3°C")).toBeInTheDocument();
    expect(screen.getByText("Dry Track")).toBeInTheDocument();

    // TimescaleDB row counts
    expect(screen.getByText("181,240")).toBeInTheDocument();
    expect(screen.getByText("464")).toBeInTheDocument();
    expect(screen.getByText("163")).toBeInTheDocument();
    expect(screen.getByText("151")).toBeInTheDocument();

    // Default tracked drivers view excludes context-only GAS until switched
    expect(screen.getByText("VER")).toBeInTheDocument();
    expect(screen.getByText("NOR")).toBeInTheDocument();
    expect(screen.queryByText("GAS")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /All Drivers/i }));
    expect(screen.getByText("GAS")).toBeInTheDocument();
    expect(screen.getByText("Context Only")).toBeInTheDocument();
  });

  it("renders empty state guidance when database has no ingested sessions", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse({ sessions: [], count: 0 }),
    );

    renderSessionHub();

    await waitFor(() => {
      expect(screen.getByText("No Ingested Race Sessions Found")).toBeInTheDocument();
    });
    expect(screen.getByText(/python -m app\.cli ingest/)).toBeInTheDocument();
  });

  it("renders explicit error alert with retry when backend API is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    renderSessionHub();

    await waitFor(() => {
      expect(screen.getByText(/Unable to load sessions \(NETWORK_ERROR\)/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Retry Connection/i })).toBeInTheDocument();
  });
});
