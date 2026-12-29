import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DebriefViewerPage } from "@/features/debrief/DebriefViewerPage";
import { IngestionDrawerProvider } from "@/features/ingestion/IngestionDrawer";
import { SessionProvider } from "@/features/sessions/SessionContext";
import sessionFixture from "@/test/fixtures/abuDhabi2026.json";
import debriefFixture from "@/test/fixtures/debriefAbuDhabi2026.json";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockMarkdownResponse(markdown: string, status = 200): Response {
  return new Response(markdown, {
    status,
    headers: { "content-type": "text/markdown; charset=utf-8" },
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

function renderDebriefPage(initialEntry = "/debrief?session=11436") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SessionProvider>
          <IngestionDrawerProvider>
            <Routes>
              <Route path="/debrief" element={<DebriefViewerPage />} />
              <Route path="/telemetry" element={<TelemetryProbe />} />
            </Routes>
          </IngestionDrawerProvider>
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("DebriefViewerPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders loading skeleton while debrief data is pending", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    renderDebriefPage();
    expect(screen.getByLabelText("Loading race debrief")).toBeInTheDocument();
  });

  it("renders Structured Report, omits developer-speak, supports Raw Markdown copy/download, and Inspect Telemetry deep-link", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/debrief") && url.includes("format=markdown")) {
        return mockMarkdownResponse(debriefFixture.debriefMarkdown);
      }
      if (url.includes("/api/v1/sessions/11436/debrief")) {
        return mockJsonResponse({
          ...debriefFixture.debriefJson,
          manual_notes_workflow:
            "V1 workflow: debrief_notes persistence is deferred to V2 placeholder.",
        });
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const createObjectURLMock = vi.fn().mockReturnValue("blob:debrief-url");
    const revokeObjectURLMock = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURLMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectURLMock,
      configurable: true,
      writable: true,
    });

    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    try {
      const user = userEvent.setup();
      const writeTextSpy = vi.spyOn(navigator.clipboard, "writeText");
      renderDebriefPage();

      await waitFor(() => {
        expect(screen.getByText("2026 United Arab Emirates - Race")).toBeInTheDocument();
      });

      // Editorial hero, warnings, gating hairline strip, and key takeaways
      expect(screen.getByText("POST-RACE ENGINEERING DEBRIEF")).toBeInTheDocument();
      expect(screen.getByTestId("debrief-warnings-banner")).toBeInTheDocument();
      expect(screen.getByText("WEATHER_SENSOR_DROPOUT_FILTERED")).toBeInTheDocument();
      expect(screen.getByTestId("debrief-gating-naive")).toHaveTextContent("41");
      expect(screen.getByTestId("debrief-gating-suppressed")).toHaveTextContent("20");
      expect(screen.getByTestId("debrief-gating-clean")).toHaveTextContent("50");
      expect(screen.getByText("VER Lap 10 vs NOR Lap 10")).toBeInTheDocument();
      expect(screen.getByText("+0.0997 s/lap")).toBeInTheDocument();

      // Zero developer-speak / temporary workflow copy leaks into rendered report
      expect(document.body.textContent).not.toMatch(/deferred to V2/i);
      expect(document.body.textContent).not.toMatch(/V1 workflow/i);
      expect(document.body.textContent).not.toMatch(/placeholder/i);

      // Switch to Raw Markdown tab
      await user.click(screen.getByRole("tab", { name: "Raw Markdown" }));
      await waitFor(() => {
        expect(screen.getByTestId("debrief-raw-markdown")).toHaveTextContent(
          "# Race Debrief Draft: 2026 United Arab Emirates (Race)",
        );
      });
      expect(screen.getByText("debrief-session-11436.md")).toBeInTheDocument();

      // Copy Markdown from hero bar
      await user.click(screen.getByRole("button", { name: /Copy Markdown/i }));
      await waitFor(() => {
        expect(screen.getByRole("button", { name: /^Copied$/i })).toBeInTheDocument();
      });
      expect(writeTextSpy).toHaveBeenCalledWith(debriefFixture.debriefMarkdown);

      // Download .md and .json
      await user.click(screen.getByRole("button", { name: /Download \.md/i }));
      await user.click(screen.getByRole("button", { name: /Download \.json/i }));
      expect(createObjectURLMock).toHaveBeenCalledTimes(2);
      expect(anchorClickSpy).toHaveBeenCalledTimes(2);
      expect(revokeObjectURLMock).toHaveBeenCalledTimes(2);

      // Switch back to Structured Report and jump via Inspect Telemetry on HAM L51 (#44)
      await user.click(screen.getByRole("tab", { name: "Structured Report" }));
      const inspectButtons = screen.getAllByRole("button", { name: /Inspect Telemetry/i });
      await user.click(inspectButtons[0]!);

      await waitFor(() => {
        expect(screen.getByTestId("telemetry-target")).toHaveTextContent(
          "/telemetry?session=11436&driverA=44&lapA=51",
        );
      });
    } finally {
      if (originalCreateObjectURL) {
        Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
      } else {
        Reflect.deleteProperty(URL, "createObjectURL");
      }
      if (originalRevokeObjectURL) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
      } else {
        Reflect.deleteProperty(URL, "revokeObjectURL");
      }
    }
  });

  it("renders 404 warning alert with retry when session debrief does not exist", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v1/sessions/11436/debrief")) {
        return mockJsonResponse(
          {
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Session 11436 was not found.",
              request_id: "req-debrief-404",
              details: {},
            },
          },
          404,
        );
      }
      if (url.includes("/api/v1/sessions")) {
        return mockJsonResponse(sessionFixture.sessionsList);
      }
      return mockJsonResponse({}, 404);
    });

    renderDebriefPage();

    await waitFor(() => {
      expect(screen.getByTestId("debrief-error-alert")).toBeInTheDocument();
    });
    expect(screen.getByText(/SESSION_NOT_FOUND/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry Debrief Fetch/i })).toBeInTheDocument();
  });
});
