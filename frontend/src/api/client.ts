import type { components } from "@/api/schema";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type ReadyResponse = components["schemas"]["ReadyResponse"];
export type ErrorEnvelope = components["schemas"]["ErrorEnvelope"];
export type SessionSummary = components["schemas"]["SessionSummaryDTO"];
export type SessionListResponse = components["schemas"]["SessionListResponse"];
export type SessionDetailResponse = components["schemas"]["SessionDetailResponse"];
export type SessionPaceResponse = components["schemas"]["SessionPaceResponse"];
export type DriverInfo = components["schemas"]["DriverDTO"];
export type SessionCoverage = components["schemas"]["SessionCoverageDTO"];
export type WeatherSummary = components["schemas"]["WeatherSummaryDTO"];
export type GatingSummary = components["schemas"]["GatingSummaryDTO"];

const DEFAULT_API_BASE_URL = "http://127.0.0.1:8000";
const DEFAULT_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: Record<string, unknown>;
  readonly isNetworkError: boolean;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    requestId?: string | null;
    details?: Record<string, unknown>;
    isNetworkError?: boolean;
  }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId ?? null;
    this.details = params.details ?? {};
    this.isNetworkError = params.isNetworkError ?? false;
  }
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, "");
  }
  return DEFAULT_API_BASE_URL;
}

function isErrorEnvelope(payload: unknown): payload is ErrorEnvelope {
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return false;
  }
  const inner = (payload as { error: unknown }).error;
  return (
    typeof inner === "object" &&
    inner !== null &&
    "code" in inner &&
    "message" in inner &&
    typeof (inner as { code: unknown }).code === "string" &&
    typeof (inner as { message: unknown }).message === "string"
  );
}

function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${normalizedPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  query?: Record<string, string | number | boolean | undefined>;
  acceptedErrorStatuses?: readonly number[];
}

export async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS, query, acceptedErrorStatuses = [] } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const url = buildUrl(path, query);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    const isJson = contentType.includes("application/json");
    const body: unknown = isJson ? await response.json() : await response.text();

    if (response.ok || acceptedErrorStatuses.includes(response.status)) {
      return body as T;
    }

    if (isErrorEnvelope(body)) {
      throw new ApiError({
        status: response.status,
        code: body.error.code,
        message: body.error.message,
        requestId: body.error.request_id ?? response.headers.get("x-request-id"),
        details: body.error.details ?? {},
      });
    }

    throw new ApiError({
      status: response.status,
      code: `HTTP_${response.status}`,
      message: `API request failed with status ${response.status}.`,
      requestId: response.headers.get("x-request-id"),
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError({
        status: 0,
        code: "REQUEST_ABORTED",
        message: "API request timed out or was cancelled.",
        isNetworkError: true,
      });
    }
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: `Unable to reach backend API at ${getApiBaseUrl()}.`,
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health", { signal, timeoutMs: 5_000 });
}

export async function fetchReady(signal?: AbortSignal): Promise<ReadyResponse> {
  return requestJson<ReadyResponse>("/ready", {
    signal,
    timeoutMs: 5_000,
    acceptedErrorStatuses: [503],
  });
}

export async function fetchSessions(
  params?: { year?: number; limit?: number; offset?: number },
  signal?: AbortSignal,
): Promise<SessionListResponse> {
  return requestJson<SessionListResponse>("/api/v1/sessions", {
    signal,
    query: {
      year: params?.year,
      limit: params?.limit ?? 50,
      offset: params?.offset ?? 0,
    },
  });
}

export async function fetchSessionDetail(
  sessionKey: number,
  signal?: AbortSignal,
): Promise<SessionDetailResponse> {
  return requestJson<SessionDetailResponse>(`/api/v1/sessions/${sessionKey}`, { signal });
}

export async function fetchSessionPace(
  sessionKey: number,
  signal?: AbortSignal,
): Promise<SessionPaceResponse> {
  return requestJson<SessionPaceResponse>(`/api/v1/sessions/${sessionKey}/pace`, { signal });
}
