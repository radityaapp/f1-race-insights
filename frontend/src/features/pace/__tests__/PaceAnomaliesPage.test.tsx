import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PaceAnomaliesPage } from "@/features/pace/PaceAnomaliesPage";
import { SessionProvider } from "@/features/sessions/SessionContext";
import fixture from "@/test/fixtures/abuDhabi2026.json";

vi.mock("echarts", () => {
  const mockChart = {
    group: "",
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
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

function TelemetryLocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="telemetry-location">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderPacePage(initialEntry = "/pace?session=11436") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SessionProvider>
          <Routes>
            <Route path="/pace" element={<PaceAnomaliesPage />} />
            <Route path="/telemetry" element={<TelemetryLocationProbe />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function stubFullPaceFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/v1/sessions/11436/pace")) {
      return mockJsonResponse(fixture.sessionPace);
    }
    if (url.includes("/api/v1/sessions/11436/anomalies")) {
      return mockJsonResponse(fixture.sessionAnomalies);
    }
    if (url.includes("/api/v1/sessions/11436/race-control")) {
      return mockJsonResponse(fixture.raceControl);
    }
    if (url.includes("/api/v1/sessions")) {
      return mockJsonResponse(fixture.sessionsList);
    }
    return mockJsonResponse({}, 404);
  });
}

describe("PaceAnomaliesPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders loading skeleton while analytics queries are pending", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    renderPacePage();
    expect(screen.getByLabelText("Loading pace and anomalies")).toBeInTheDocument();
  });

  it("renders context-gating KPIs, stint strategy, anomaly filters, gating toggle, and Inspect Lap navigation", async () => {
    stubFullPaceFetch();
    const user = userEvent.setup();
    renderPacePage();

    await waitFor(() => {
      expect(screen.getByTestId("kpi-naive-anomalies")).toHaveTextContent("41");
    });

    expect(screen.getByTestId("kpi-suppressed-anomalies")).toHaveTextContent("20");
    expect(screen.getByTestId("kpi-gated-anomalies")).toHaveTextContent("50");
    expect(screen.getByText("48.8% of naive")).toBeInTheDocument();
    expect(screen.getByText("WEATHER_SENSOR_DROPOUT_FILTERED")).toBeInTheDocument();

    // Unified control bar EWMA toggle uses calm carbon styling (no bright blue fill)
    const ewmaButton = screen.getByRole("button", { name: "EWMA On" });
    expect(ewmaButton).toHaveAttribute("aria-pressed", "true");
    expect(ewmaButton.className).not.toContain("bg-sky-500");

    // Driver presets narrow and restore active driver chips cleanly
    await user.click(screen.getByRole("button", { name: "Focus 1st" }));
    expect(screen.getByText("Tracked Drivers (1/4)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All Tracked" }));
    expect(screen.getByText("Tracked Drivers (4/4)")).toBeInTheDocument();

    // Stint strategy & degradation slopes present
    expect(screen.getByText("+0.0997 s/lap")).toBeInTheDocument();
    expect(screen.getByText("+0.1326 s/lap")).toBeInTheDocument();

    // Race control feed displays VSC event
    expect(screen.getAllByText("VSC DEPLOYED").length).toBeGreaterThanOrEqual(1);

    // Toggle Gated -> Naive mode
    expect(screen.getByText("Context Gating Active")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Naive Mode" }));
    expect(screen.getByText(/Naive Un-Gated/)).toBeInTheDocument();

    // Filter Anomaly Inspector by FAST direction -> only RUS L16 remains
    await user.click(screen.getByRole("tab", { name: "FAST" }));
    expect(screen.getByText("-5.51")).toBeInTheDocument();
    expect(screen.queryByText("+19.30")).not.toBeInTheDocument();

    // Switch back to All and filter by driver HAM (#44)
    await user.click(screen.getByRole("tab", { name: "All" }));
    await user.selectOptions(screen.getByLabelText("Filter anomalies by driver"), "44");
    expect(screen.getByText("+19.30")).toBeInTheDocument();
    expect(screen.queryByText("+18.87")).not.toBeInTheDocument();

    // Click Inspect Lap -> navigates to /telemetry with session, driverA, lapA params
    await user.click(screen.getByRole("button", { name: /Inspect Lap/i }));
    await waitFor(() => {
      expect(screen.getByTestId("telemetry-location")).toHaveTextContent(
        "/telemetry?session=11436&driverA=44&lapA=51",
      );
    });
  });

  it("renders error alert with retry when pace analytics endpoint fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(
          {
            error: {
              code: "DATABASE_ERROR",
              message: "TimescaleDB connection unavailable.",
              request_id: "req-pace-err",
              details: {},
            },
          },
          503,
        );
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(fixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    renderPacePage();

    await waitFor(() => {
      expect(
        screen.getByText(/Failed to load pace analytics for session #11436 \(DATABASE_ERROR\)/),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Retry Analytics Fetch/i })).toBeInTheDocument();
  });
});
