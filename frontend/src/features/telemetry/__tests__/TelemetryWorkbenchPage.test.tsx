import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as echarts from "echarts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionProvider } from "@/features/sessions/SessionContext";
import { TELEMETRY_SYNC_GROUP } from "@/features/telemetry/telemetryTransforms";
import { TelemetryWorkbenchPage } from "@/features/telemetry/TelemetryWorkbenchPage";
import sessionFixture from "@/test/fixtures/abuDhabi2026.json";
import telemetryFixture from "@/test/fixtures/telemetryCompareAbuDhabi2026.json";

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

function renderWorkbench(initialEntry = "/telemetry?session=11436") {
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
            <Route path="/telemetry" element={<TelemetryWorkbenchPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("TelemetryWorkbenchPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("renders loading skeleton while session and pace metadata load", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    renderWorkbench();
    expect(screen.getByLabelText("Loading telemetry workbench")).toBeInTheDocument();
  });

  it("renders 5 synchronized EChartBox panels, alignment metadata, KPIs, and supports Swap A/B", async () => {
    const compareUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/telemetry/compare")) {
        compareUrls.push(url);
        return mockJsonResponse(telemetryFixture);
      }
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(sessionFixture.sessionPace);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderWorkbench("/telemetry?session=11436");

    await waitFor(() => {
      expect(screen.getByTestId("normalization-mode-badge")).toHaveTextContent(
        "mode: sector_anchored",
      );
    });

    // All 5 synchronized panels render and attach to TELEMETRY_SYNC_GROUP
    expect(screen.getByRole("img", { name: "Telemetry delta time chart" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Telemetry speed trace chart" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Telemetry throttle chart" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Telemetry brake step chart" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Telemetry gear step chart" })).toBeInTheDocument();

    expect(echarts.connect).toHaveBeenCalledWith(TELEMETRY_SYNC_GROUP);
    expect(vi.mocked(echarts.connect).mock.calls.length).toBeGreaterThanOrEqual(5);

    // Integrated alignment metadata, DRS note & 4-column KPI numbers
    expect(screen.getByTestId("drs-null-note")).toBeInTheDocument();
    expect(screen.getByTestId("kpi-net-delta")).toHaveTextContent("+0.2980s");
    expect(screen.getByTestId("kpi-peak-speed-a")).toHaveTextContent("315.8 km/h");
    expect(screen.getByTestId("kpi-peak-speed-b")).toHaveTextContent("327.0 km/h");
    expect(screen.getByTestId("kpi-throttle-a")).toHaveTextContent("60.0%");
    expect(screen.getByTestId("kpi-throttle-b")).toHaveTextContent("50.0%");
    expect(screen.getByTestId("kpi-braking-a")).toHaveTextContent("15.0%");
    expect(screen.getByTestId("kpi-braking-b")).toHaveTextContent("20.0%");

    // Default initial request was VER (#3) L10 vs NOR (#1) L10 on 500 pts grid
    expect(compareUrls[0]).toContain("driver_a=3&lap_a=10&driver_b=1&lap_b=10&num_points=500");

    // Click Swap A/B -> triggers swapped request driver_a=1 vs driver_b=3
    await user.click(screen.getByRole("button", { name: /Swap A\/B/i }));
    await waitFor(() => {
      expect(compareUrls.some((u) => u.includes("driver_a=1&lap_a=10&driver_b=3&lap_b=10"))).toBe(
        true,
      );
    });
  });

  it("supports grid resolution switching and Self Prev Clean Lap preset", async () => {
    const compareUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/telemetry/compare")) {
        compareUrls.push(url);
        return mockJsonResponse(telemetryFixture);
      }
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(sessionFixture.sessionPace);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderWorkbench("/telemetry?session=11436");

    await waitFor(() => {
      expect(screen.getByTestId("normalization-mode-badge")).toBeInTheDocument();
    });

    // Switch grid resolution to 250 pts
    await user.click(screen.getByRole("tab", { name: "250 pts" }));
    await waitFor(() => {
      expect(
        compareUrls.some((u) =>
          u.includes("driver_a=3&lap_a=10&driver_b=1&lap_b=10&num_points=250"),
        ),
      ).toBe(true);
    });

    // Click Self Prev Clean Lap -> compares VER (#3 L10) against VER (#3 L9)
    await user.click(screen.getByRole("button", { name: /Self Prev Clean Lap/i }));
    await waitFor(() => {
      expect(
        compareUrls.some((u) =>
          u.includes("driver_a=3&lap_a=10&driver_b=3&lap_b=9&num_points=250"),
        ),
      ).toBe(true);
    });
  });

  it("handles Inspect Lap deep-link (?driverA=44&lapA=51) by auto-comparing against previous clean lap", async () => {
    const compareUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/telemetry/compare")) {
        compareUrls.push(url);
        return mockJsonResponse({
          ...telemetryFixture,
          warnings: ["SECTOR_ANCHOR_FALLBACK"],
        });
      }
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(sessionFixture.sessionPace);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    renderWorkbench("/telemetry?session=11436&driverA=44&lapA=51");

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-warnings-banner")).toBeInTheDocument();
    });

    expect(screen.getByText("SECTOR_ANCHOR_FALLBACK")).toBeInTheDocument();
    expect(compareUrls[0]).toContain("driver_a=44&lap_a=51&driver_b=44&lap_b=50");
  });

  it("degrades gracefully when backend returns 404 or 422 for missing car_data telemetry", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/telemetry/compare")) {
        return mockJsonResponse(
          {
            error: {
              code: "INSUFFICIENT_DATA",
              message: "Insufficient car_data samples for lap A (need at least 2 valid samples).",
              request_id: "req-no-car-data",
              details: {},
            },
          },
          422,
        );
      }
      if (url.includes("/api/v1/sessions/11436/pace")) {
        return mockJsonResponse(sessionFixture.sessionPace);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    renderWorkbench("/telemetry?session=11436&driverA=3&lapA=10&driverB=1&lapB=10");

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-missing-alert")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Telemetry Trace Unavailable \(INSUFFICIENT_DATA\)/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry Telemetry Fetch/i })).toBeInTheDocument();
  });
});
