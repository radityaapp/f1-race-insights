import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  fetchHealth,
  fetchIngestionRun,
  fetchReady,
  fetchSessionAnomalies,
  fetchSessionDebriefJson,
  fetchSessionDebriefMarkdown,
  fetchSessionDetail,
  fetchSessionLaps,
  fetchSessionRaceControl,
  fetchSessions,
  fetchTelemetryCompare,
  triggerSessionIngestion,
} from "@/api/client";
import {
  isTerminalIngestionStatus,
  shouldRetryApiQuery,
  shouldRetryHealthQuery,
} from "@/api/queries";
import fixture from "@/test/fixtures/abuDhabi2026.json";
import debriefFixture from "@/test/fixtures/debriefAbuDhabi2026.json";
import ingestionFixture from "@/test/fixtures/ingestionRunFixtures.json";
import telemetryFixture from "@/test/fixtures/telemetryCompareAbuDhabi2026.json";

function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

describe("Typed API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches /health and /api/v1/sessions cleanly", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(mockJsonResponse(fixture.health))
      .mockResolvedValueOnce(mockJsonResponse(fixture.sessionsList));

    const health = await fetchHealth();
    expect(health.status).toBe("ok");
    expect(health.service).toBe("f1-race-insights");

    const list = await fetchSessions({ year: 2026, limit: 20 });
    expect(list.count).toBe(1);
    expect(list.sessions[0]?.session_key).toBe(11436);

    const secondCallUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(secondCallUrl).toContain("/api/v1/sessions?year=2026&limit=20&offset=0");
  });

  it("fetches /laps, /anomalies, and /race-control with typed query params", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          session_key: 11436,
          total_race_laps: 58,
          count: 0,
          gating_summary: fixture.sessionPace.gating_summary,
          laps: [],
          warnings: [],
        }),
      )
      .mockResolvedValueOnce(mockJsonResponse(fixture.sessionAnomalies))
      .mockResolvedValueOnce(mockJsonResponse(fixture.raceControl));

    await fetchSessionLaps(11436, { driver: "VER", include_gated: false });
    const anomalies = await fetchSessionAnomalies(11436, { direction: "SLOW", z_threshold: 2.5 });
    const rc = await fetchSessionRaceControl(11436, { category: "SafetyCar", lap_start: 1 });

    expect(anomalies.count).toBe(4);
    expect(rc.count).toBe(8);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/v1/sessions/11436/laps?driver=VER&include_gated=false",
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/api/v1/sessions/11436/anomalies?z_threshold=2.5&direction=SLOW",
    );
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain(
      "/api/v1/sessions/11436/race-control?category=SafetyCar&lap_start=1",
    );
  });

  it("fetches /telemetry/compare with typed query params", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(mockJsonResponse(telemetryFixture));

    const comp = await fetchTelemetryCompare(11436, {
      driver_a: 3,
      lap_a: 10,
      driver_b: 1,
      lap_b: 10,
      num_points: 500,
    });

    expect(comp.normalization_mode).toBe("sector_anchored");
    expect(comp.driver_a.name_acronym).toBe("VER");
    expect(comp.driver_b.name_acronym).toBe("NOR");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/v1/sessions/11436/telemetry/compare?driver_a=3&lap_a=10&driver_b=1&lap_b=10&num_points=500",
    );
  });

  it("fetches debrief JSON/Markdown and triggers/polls async ingestion runs", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(mockJsonResponse(debriefFixture.debriefJson))
      .mockResolvedValueOnce(
        new Response(debriefFixture.debriefMarkdown, {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
        }),
      )
      .mockResolvedValueOnce(mockJsonResponse(ingestionFixture.accepted202, 202))
      .mockResolvedValueOnce(mockJsonResponse(ingestionFixture.runSucceeded, 200));

    const debriefJson = await fetchSessionDebriefJson(11436);
    expect(debriefJson.session.session_key).toBe(11436);

    const debriefMd = await fetchSessionDebriefMarkdown(11436);
    expect(debriefMd).toContain("# Race Debrief Draft");

    const accepted = await triggerSessionIngestion({
      session_key: 11436,
      include_car_data: true,
    });
    expect(accepted.status).toBe("queued");

    const run = await fetchIngestionRun(accepted.run_id);
    expect(run.status).toBe("succeeded");
    expect(run.row_counts.car_data).toBe(181240);

    expect(isTerminalIngestionStatus("queued")).toBe(false);
    expect(isTerminalIngestionStatus("running")).toBe(false);
    expect(isTerminalIngestionStatus("succeeded")).toBe(true);
    expect(isTerminalIngestionStatus("failed")).toBe(true);
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("/api/v1/ingest/sessions");
  });

  it("accepts 503 not_ready response from /ready without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(mockJsonResponse(fixture.readyError, 503));

    const ready = await fetchReady();
    expect(ready.status).toBe("not_ready");
    expect(ready.checks.database).toBe("error");
  });

  it("parses structured FastAPI ErrorEnvelope into ApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      mockJsonResponse(
        {
          error: {
            code: "SESSION_NOT_FOUND",
            message: "Session 99999 was not found.",
            request_id: "req-abc-123",
            details: { session_key: 99999 },
          },
        },
        404,
      ),
    );

    let caught: unknown = null;
    try {
      await fetchSessionDetail(99999);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(404);
    expect(apiErr.code).toBe("SESSION_NOT_FOUND");
    expect(apiErr.message).toBe("Session 99999 was not found.");
    expect(apiErr.requestId).toBe("req-abc-123");
    expect(apiErr.isNetworkError).toBe(false);
  });

  it("maps network fetch rejections to ApiError with NETWORK_ERROR", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(fetchSessions()).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
      code: "NETWORK_ERROR",
      isNetworkError: true,
    });
  });

  it("distinguishes internal timeout (REQUEST_TIMEOUT) from caller abort (REQUEST_ABORTED)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        sig?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const externalController = new AbortController();
    externalController.abort();
    await expect(fetchHealth(externalController.signal)).rejects.toMatchObject({
      code: "REQUEST_ABORTED",
      isNetworkError: true,
    });

    const { requestApi } = await import("@/api/client");
    await expect(requestApi("/health", { timeoutMs: 25 })).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
      isNetworkError: true,
    });
  });

  it("enforces retry rules: skips 4xx/aborted errors and retries transient 5xx/network/timeout up to 2 times", () => {
    const err404 = new ApiError({ status: 404, code: "SESSION_NOT_FOUND", message: "Not found" });
    const err503 = new ApiError({ status: 503, code: "DATABASE_ERROR", message: "Unavailable" });
    const errNet = new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Offline",
      isNetworkError: true,
    });
    const errTimeout = new ApiError({
      status: 0,
      code: "REQUEST_TIMEOUT",
      message: "Timed out",
      isNetworkError: true,
    });
    const errAborted = new ApiError({
      status: 0,
      code: "REQUEST_ABORTED",
      message: "Cancelled",
      isNetworkError: true,
    });

    expect(shouldRetryApiQuery(0, err404)).toBe(false);
    expect(shouldRetryApiQuery(0, errAborted)).toBe(false);
    expect(shouldRetryApiQuery(0, err503)).toBe(true);
    expect(shouldRetryApiQuery(0, errTimeout)).toBe(true);
    expect(shouldRetryApiQuery(1, errNet)).toBe(true);
    expect(shouldRetryApiQuery(2, errNet)).toBe(false);
    expect(shouldRetryHealthQuery(0, errTimeout)).toBe(true);
    expect(shouldRetryHealthQuery(2, errTimeout)).toBe(false);
  });
});
