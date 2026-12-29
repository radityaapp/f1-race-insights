import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiStatusBadge } from "@/components/layout/ApiStatusBadge";
import fixture from "@/test/fixtures/abuDhabi2026.json";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderStatusBadge() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 0, gcTime: 0 },
    },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <ApiStatusBadge />
      </QueryClientProvider>,
    ),
  };
}

describe("ApiStatusBadge operational health states", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders CHECKING while probes are pending and API READY with version tooltip once healthy", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        return mockJsonResponse(fixture.readyOk);
      }
      return mockJsonResponse({}, 404);
    });

    renderStatusBadge();

    expect(screen.getByText("CHECKING")).toBeInTheDocument();
    expect(screen.getByLabelText("Checking API status")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("API READY")).toBeInTheDocument();
    });
    const indicator = screen.getByLabelText("API Ready");
    expect(indicator).toHaveAttribute("data-status", "ready");
    expect(indicator.getAttribute("title")).toContain(`v${fixture.health.version}`);
    expect(indicator.getAttribute("title")).toContain("DB: ok");
  });

  it("recovers from a transient /ready failure via automatic retry without showing OFFLINE", async () => {
    let readyAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        readyAttempts += 1;
        if (readyAttempts === 1) {
          throw new TypeError("Transient network hiccup");
        }
        return mockJsonResponse(fixture.readyOk);
      }
      return mockJsonResponse({}, 404);
    });

    renderStatusBadge();

    expect(screen.getByText("CHECKING")).toBeInTheDocument();
    expect(screen.queryByText("OFFLINE")).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText("API READY")).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(readyAttempts).toBe(2);
    expect(screen.queryByText("OFFLINE")).not.toBeInTheDocument();
  });

  it("shows DEGRADED when /ready returns 503", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        return mockJsonResponse(fixture.readyError, 503);
      }
      return mockJsonResponse({}, 404);
    });

    renderStatusBadge();

    await waitFor(() => {
      expect(screen.getByText("DEGRADED")).toBeInTheDocument();
    });
    const indicator = screen.getByLabelText("API Degraded");
    expect(indicator).toHaveAttribute("data-status", "degraded");
    expect(indicator.getAttribute("title")).toContain("DB: not ready");
  });

  it("shows DEGRADED (not OFFLINE) when /health is ok but /ready exhausts retries", async () => {
    let readyAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        readyAttempts += 1;
        return mockJsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "Probe timeout" } },
          500,
        );
      }
      return mockJsonResponse({}, 404);
    });

    renderStatusBadge();

    await waitFor(
      () => {
        expect(screen.getByText("DEGRADED")).toBeInTheDocument();
      },
      { timeout: 4_000 },
    );
    expect(readyAttempts).toBe(3);
    expect(screen.queryByText("OFFLINE")).not.toBeInTheDocument();
  });

  it("shows OFFLINE only when both /health and /ready exhaust retries", async () => {
    let healthAttempts = 0;
    let readyAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        healthAttempts += 1;
      }
      if (url.endsWith("/ready")) {
        readyAttempts += 1;
      }
      throw new TypeError("Failed to fetch");
    });

    renderStatusBadge();

    await waitFor(
      () => {
        expect(screen.getByText("OFFLINE")).toBeInTheDocument();
      },
      { timeout: 4_000 },
    );
    expect(screen.getByLabelText("API Offline")).toHaveAttribute("data-status", "offline");
    expect(healthAttempts).toBe(3);
    expect(readyAttempts).toBe(3);
  });

  it("keeps API READY steady during a transient background refetch failure", async () => {
    let readyCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        readyCalls += 1;
        if (readyCalls === 2) {
          throw new TypeError("Temporary timeout under heavy /pace load");
        }
        return mockJsonResponse(fixture.readyOk);
      }
      return mockJsonResponse({}, 404);
    });

    const { queryClient } = renderStatusBadge();

    await waitFor(() => {
      expect(screen.getByText("API READY")).toBeInTheDocument();
    });

    void queryClient.invalidateQueries({ queryKey: ["ops", "ready"] });

    expect(screen.queryByText("OFFLINE")).not.toBeInTheDocument();
    await waitFor(
      () => {
        expect(readyCalls).toBe(3);
      },
      { timeout: 3_000 },
    );
    expect(screen.getByText("API READY")).toBeInTheDocument();
    expect(screen.queryByText("OFFLINE")).not.toBeInTheDocument();
  });
});
