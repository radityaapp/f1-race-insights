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

  it("renders API Checking while probes are pending and API Ready once healthy", async () => {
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

    expect(screen.getByText("API Checking")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("API Ready")).toBeInTheDocument();
    });
    expect(screen.getByText(`v${fixture.health.version}`)).toBeInTheDocument();
  });

  it("recovers from a transient /ready failure via automatic retry without showing API Offline", async () => {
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

    expect(screen.getByText("API Checking")).toBeInTheDocument();
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText("API Ready")).toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(readyAttempts).toBe(2);
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();
  });

  it("shows DB Not Ready (degraded) when /ready returns 503", async () => {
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
      expect(screen.getByText("DB Not Ready")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("API Degraded")).toBeInTheDocument();
  });

  it("shows API Degraded (not Offline) when /health is ok but /ready exhausts retries", async () => {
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
        expect(screen.getByText("API Degraded")).toBeInTheDocument();
      },
      { timeout: 4_000 },
    );
    expect(readyAttempts).toBe(3);
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();
  });

  it("shows API Offline only when both /health and /ready exhaust retries", async () => {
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
        expect(screen.getByText("API Offline")).toBeInTheDocument();
      },
      { timeout: 4_000 },
    );
    expect(healthAttempts).toBe(3);
    expect(readyAttempts).toBe(3);
  });

  it("keeps API Ready steady during a transient background refetch failure", async () => {
    let readyCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return mockJsonResponse(fixture.health);
      }
      if (url.endsWith("/ready")) {
        readyCalls += 1;
        // Call 1 succeeds (initial); Call 2 fails transiently; Call 3 recovers on retry.
        if (readyCalls === 2) {
          throw new TypeError("Temporary timeout under heavy /pace load");
        }
        return mockJsonResponse(fixture.readyOk);
      }
      return mockJsonResponse({}, 404);
    });

    const { queryClient } = renderStatusBadge();

    await waitFor(() => {
      expect(screen.getByText("API Ready")).toBeInTheDocument();
    });

    // Trigger background refetch while badge is already healthy
    void queryClient.invalidateQueries({ queryKey: ["ops", "ready"] });

    // Badge remains API Ready during transient retry and recovers cleanly
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();
    await waitFor(
      () => {
        expect(readyCalls).toBe(3);
      },
      { timeout: 3_000 },
    );
    expect(screen.getByText("API Ready")).toBeInTheDocument();
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();
  });
});
