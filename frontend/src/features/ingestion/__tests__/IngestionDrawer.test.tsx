import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IngestionDrawer } from "@/features/ingestion/IngestionDrawer";
import { SessionProvider } from "@/features/sessions/SessionContext";
import sessionFixture from "@/test/fixtures/abuDhabi2026.json";
import ingestionFixture from "@/test/fixtures/ingestionRunFixtures.json";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderDrawer(onClose = vi.fn(), pollIntervalMs = 20) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/"]}>
        <SessionProvider>
          <IngestionDrawer isOpen onClose={onClose} pollIntervalMs={pollIntervalMs} />
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return { ...view, queryClient, invalidateSpy, onClose };
}

describe("IngestionDrawer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates session_key and driver acronyms client-side before POSTing", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(mockJsonResponse(sessionFixture.sessionsList));

    const user = userEvent.setup();
    renderDrawer();

    // Empty session_key
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));
    expect(screen.getByTestId("ingestion-validation-error")).toHaveTextContent(
      /positive numeric OpenF1 session_key/i,
    );

    // Invalid driver acronym
    await user.type(screen.getByLabelText("OpenF1 Session Key"), "11436");
    await user.type(screen.getByLabelText("Target Driver Acronyms (optional)"), "VER, BAD$CODE");
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));
    expect(screen.getByTestId("ingestion-validation-error")).toHaveTextContent(
      /Invalid driver code/,
    );

    // Ensure POST /api/v1/ingest/sessions was never called
    const postCalls = fetchSpy.mock.calls.filter(
      ([url, init]) => String(url).includes("/api/v1/ingest/sessions") && init?.method === "POST",
    );
    expect(postCalls).toHaveLength(0);
  });

  it("submits 202 Accepted, polls running -> succeeded, shows row counts, and invalidates sessions cache", async () => {
    let runPollCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/ingest/sessions") && init?.method === "POST") {
        return mockJsonResponse(ingestionFixture.accepted202, 202);
      }
      if (url.includes(`/api/v1/ingest/runs/${ingestionFixture.accepted202.run_id}`)) {
        runPollCount += 1;
        if (runPollCount === 1) {
          return mockJsonResponse(ingestionFixture.runRunning, 200);
        }
        return mockJsonResponse(ingestionFixture.runSucceeded, 200);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList, 200);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    const { invalidateSpy } = renderDrawer();

    await user.type(screen.getByLabelText("OpenF1 Session Key"), "11436");
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));

    await waitFor(() => {
      expect(screen.getByTestId("ingestion-status-badge")).toHaveTextContent(/succeeded/i);
    });

    expect(screen.getByText("181,240")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open Session #11436/i })).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["sessions"] });
  });

  it("handles 409 conflict on submit and terminal failed polling states cleanly", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/ingest/sessions") && init?.method === "POST") {
        return mockJsonResponse(
          {
            error: {
              code: "INGESTION_ALREADY_RUNNING",
              message: "An ingestion run is already active for session 11436.",
              request_id: "req-409",
              details: {},
            },
          },
          409,
        );
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList, 200);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderDrawer();

    await user.type(screen.getByLabelText("OpenF1 Session Key"), "11436");
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));

    await waitFor(() => {
      expect(screen.getByTestId("ingestion-submit-error")).toHaveTextContent(
        /INGESTION_ALREADY_RUNNING/,
      );
    });
  });

  it("displays backend error details when polled ingestion run transitions to failed", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/ingest/sessions") && init?.method === "POST") {
        return mockJsonResponse(ingestionFixture.accepted202, 202);
      }
      if (url.includes("/api/v1/ingest/runs/")) {
        return mockJsonResponse(ingestionFixture.runFailed, 200);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList, 200);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    renderDrawer();

    await user.type(screen.getByLabelText("OpenF1 Session Key"), "11436");
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));

    await waitFor(() => {
      expect(screen.getByTestId("ingestion-run-failed")).toHaveTextContent(
        /PROVIDER_AUTH_OR_LIVE_RESTRICTED/,
      );
    });
  });

  it("supports Event Lookup mode submission and Escape key close", async () => {
    const submittedPayloads: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/ingest/sessions") && init?.method === "POST") {
        submittedPayloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return mockJsonResponse(ingestionFixture.accepted202, 202);
      }
      if (url.includes("/api/v1/ingest/runs/")) {
        return mockJsonResponse(ingestionFixture.runSucceeded, 200);
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList, 200);
      }
      return mockJsonResponse({}, 404);
    });

    const user = userEvent.setup();
    const { onClose } = renderDrawer();

    await user.click(screen.getByRole("tab", { name: "By Event Lookup" }));
    await user.click(screen.getByRole("button", { name: /Start Async Ingestion/i }));

    await waitFor(() => {
      expect(submittedPayloads).toHaveLength(1);
    });
    expect(submittedPayloads[0]).toEqual({
      session_key: null,
      year: 2026,
      country_name: "United Arab Emirates",
      session_name: "Race",
      drivers: null,
      include_car_data: true,
    });

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
