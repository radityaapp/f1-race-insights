import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IngestionDrawerContext } from "@/features/ingestion/ingestionDrawerStore";
import { SessionProvider } from "@/features/sessions/SessionContext";
import { SessionHubPage } from "@/features/sessions/SessionHubPage";
import { HERO_CIRCUIT_ALT } from "@/lib/assets";
import fixture from "@/test/fixtures/abuDhabi2026.json";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function TelemetryProbe() {
  const loc = useLocation();
  return (
    <div data-testid="telemetry-target">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderSessionHub(options?: {
  readonly initialEntry?: string;
  readonly openDrawer?: () => void;
}) {
  const initialEntry = options?.initialEntry ?? "/";
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });

  const tree = (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SessionProvider>
          <Routes>
            <Route path="/" element={<SessionHubPage />} />
            <Route path="/telemetry" element={<TelemetryProbe />} />
            <Route path="/pace" element={<div data-testid="pace-target">Pace Route</div>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );

  if (options?.openDrawer) {
    return render(
      <IngestionDrawerContext.Provider
        value={{ isOpen: false, openDrawer: options.openDrawer, closeDrawer: vi.fn() }}
      >
        {tree}
      </IngestionDrawerContext.Provider>,
    );
  }

  return render(tree);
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

  it("renders Swiss Pit-Wall Hero Banner, Timing Tower, Context-Gating, Weather, Anomaly Spotter deep-link, DB Health, and Driver Roster", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/anomalies")) {
        return mockJsonResponse(fixture.sessionAnomalies);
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
    renderSessionHub();

    await waitFor(() => {
      expect(screen.getByText("2026 United Arab Emirates - Race")).toBeInTheDocument();
    });

    // Hero Banner with self-hosted circuit photo & metadata (zero decorative tyre legend pills)
    const hero = screen.getByRole("region", { name: "Session Hero Banner" });
    expect(within(hero).getByAltText(HERO_CIRCUIT_ALT)).toBeInTheDocument();
    expect(within(hero).getByText("SESSION #11436")).toBeInTheDocument();
    expect(within(hero).getByText("2026-12-06 13:00 UTC")).toBeInTheDocument();
    expect(within(hero).getByText("Yas Marina Circuit")).toBeInTheDocument();
    expect(within(hero).getByText("58 Laps")).toBeInTheDocument();
    expect(within(hero).getByText("8/22 Tracked Drivers")).toBeInTheDocument();
    expect(within(hero).getByText("Dry")).toBeInTheDocument();
    expect(within(hero).queryByText("INTER")).not.toBeInTheDocument();

    // Race Pace Timing Tower
    const tower = screen.getByRole("region", { name: "Race Pace Timing Tower" });
    expect(within(tower).getByText("P1")).toBeInTheDocument();
    expect(within(tower).getByText("VER")).toBeInTheDocument();
    expect(within(tower).getByText("NOR")).toBeInTheDocument();
    expect(within(tower).getByText("1:26.246")).toBeInTheDocument();
    expect(within(tower).getAllByText("ACTIVE").length).toBeGreaterThan(0);

    // Context-Gating Efficiency strip (Naive / Suppressed + % / Gated Clean)
    const gatingSection = screen.getByRole("region", { name: "Context-Gating Efficiency" });
    expect(within(gatingSection).getByText("41")).toBeInTheDocument();
    expect(within(gatingSection).getByText("20")).toBeInTheDocument();
    expect(within(gatingSection).getByText("48.8% of naive")).toBeInTheDocument();
    expect(within(gatingSection).getByText("50")).toBeInTheDocument();

    // Session Environment & Data Quality Safeguards warning
    const envSection = screen.getByRole("region", { name: "Session Environment" });
    expect(within(envSection).getByText("30.3°C")).toBeInTheDocument();
    expect(within(envSection).getByText("DRY TRACK")).toBeInTheDocument();
    expect(within(envSection).getByText("WEATHER_SENSOR_DROPOUT_FILTERED")).toBeInTheDocument();

    // Compact TimescaleDB Data Health strip
    const healthSection = screen.getByRole("region", { name: "TimescaleDB Data Health" });
    expect(within(healthSection).getByText("181,240")).toBeInTheDocument();
    expect(within(healthSection).getByText("464")).toBeInTheDocument();
    expect(within(healthSection).getByText("163")).toBeInTheDocument();
    expect(within(healthSection).getByText("151")).toBeInTheDocument();

    // Session Driver Roster Tracked -> All Drivers toggle
    const roster = screen.getByRole("region", { name: "Session Driver Roster" });
    expect(within(roster).getByText("VER")).toBeInTheDocument();
    expect(within(roster).queryByText("GAS")).not.toBeInTheDocument();

    await user.click(within(roster).getByRole("tab", { name: /All Drivers/i }));
    expect(within(roster).getByText("GAS")).toBeInTheDocument();
    expect(within(roster).getByText("Context Only")).toBeInTheDocument();

    // Critical Anomaly Spotter -> top anomaly HAM L51 Inspect Telemetry deep-link
    const spotter = screen.getByRole("region", { name: "Critical Anomaly Spotter" });
    expect(within(spotter).getByText("HAM")).toBeInTheDocument();
    expect(within(spotter).getByText("L51")).toBeInTheDocument();
    expect(within(spotter).getByText("z=+19.30")).toBeInTheDocument();

    const inspectLinks = within(spotter).getAllByRole("link", { name: /Inspect Telemetry/i });
    await user.click(inspectLinks[0]!);

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-target")).toHaveTextContent(
        "/telemetry?session=11436&driverA=44&lapA=51",
      );
    });
  });

  it("renders empty state guidance and triggers IngestionDrawer when Ingest Session is clicked", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse({ sessions: [], count: 0 }),
    );
    const openDrawer = vi.fn();
    const user = userEvent.setup();

    renderSessionHub({ openDrawer });

    await waitFor(() => {
      expect(screen.getByText("No Ingested Race Sessions Found")).toBeInTheDocument();
    });
    expect(screen.getByText(/python -m app\.cli ingest/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Ingest Session/i }));
    expect(openDrawer).toHaveBeenCalledTimes(1);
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
