import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, fetchHealth, fetchReady, fetchSessionDetail, fetchSessions } from "@/api/client";
import { shouldRetryApiQuery } from "@/api/queries";
import fixture from "@/test/fixtures/abuDhabi2026.json";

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

  it("enforces retry rules: skips 4xx errors and retries transient 5xx/network up to 2 times", () => {
    const err404 = new ApiError({ status: 404, code: "SESSION_NOT_FOUND", message: "Not found" });
    const err503 = new ApiError({ status: 503, code: "DATABASE_ERROR", message: "Unavailable" });
    const errNet = new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Offline",
      isNetworkError: true,
    });

    expect(shouldRetryApiQuery(0, err404)).toBe(false);
    expect(shouldRetryApiQuery(0, err503)).toBe(true);
    expect(shouldRetryApiQuery(1, errNet)).toBe(true);
    expect(shouldRetryApiQuery(2, errNet)).toBe(false);
  });
});
