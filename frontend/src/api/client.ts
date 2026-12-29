import type { components } from "@/api/schema";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type ReadyResponse = components["schemas"]["ReadyResponse"];
export type ErrorEnvelope = components["schemas"]["ErrorEnvelope"];
export type SessionSummary = components["schemas"]["SessionSummaryDTO"];
export type SessionListResponse = components["schemas"]["SessionListResponse"];
export type SessionDetailResponse = components["schemas"]["SessionDetailResponse"];
export type SessionPaceResponse = components["schemas"]["SessionPaceResponse"];
export type SessionLapsResponse = components["schemas"]["SessionLapsResponse"];
export type SessionAnomaliesResponse = components["schemas"]["SessionAnomaliesResponse"];
export type RaceControlListResponse = components["schemas"]["RaceControlListResponse"];
export type DriverInfo = components["schemas"]["DriverDTO"];
export type DriverPace = components["schemas"]["DriverPaceDTO"];
export type EvaluatedLap = components["schemas"]["EvaluatedLapDTO"];
export type StintSummary = components["schemas"]["StintSummaryDTO"];
export type AnomalyRecord = components["schemas"]["AnomalyRecordDTO"];
export type AnomalyDirection = components["schemas"]["AnomalyDirection"];
export type AnomalyStatus = components["schemas"]["AnomalyStatus"];
export type AnalyticsConfig = components["schemas"]["AnalyticsConfigDTO"];
export type GateReason = components["schemas"]["GateReason"];
export type RaceControlEvent = components["schemas"]["RaceControlEventDTO"];
export type SessionCoverage = components["schemas"]["SessionCoverageDTO"];
export type WeatherSummary = components["schemas"]["WeatherSummaryDTO"];
export type WeatherSample = components["schemas"]["WeatherSampleDTO"];
export type GatingSummary = components["schemas"]["GatingSummaryDTO"];
export type NormalizationMode = components["schemas"]["NormalizationMode"];
export type TelemetryAlignedPoint = components["schemas"]["TelemetryAlignedPointDTO"];
export type TelemetryCompareResponse = components["schemas"]["TelemetryCompareResponse"];
export type RaceDebriefResponse = components["schemas"]["RaceDebriefResponse"];
export type DebriefDriverSummary = components["schemas"]["DebriefDriverSummaryDTO"];
export type DebriefIncident = components["schemas"]["DebriefIncidentDTO"];
export type DebriefTelemetryHighlight = components["schemas"]["DebriefTelemetryHighlightDTO"];
export type IngestSessionRequest = components["schemas"]["IngestSessionRequest"];
export type IngestAcceptedResponse = components["schemas"]["IngestAcceptedResponse"];
export type IngestionRunResponse = components["schemas"]["IngestionRunResponse"];
export type IngestionStatus = components["schemas"]["IngestionStatus"];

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
  if (typeof configured === "string") {
    const trimmed = configured.trim();
    if (trimmed === "/") {
      return "";
    }
    if (trimmed.length > 0) {
      return trimmed.replace(/\/+$/, "");
    }
  }
  return DEFAULT_API_BASE_URL;
}

export function getDisplayApiTarget(): string {
  const base = getApiBaseUrl();
  if (base === "") {
    return typeof window !== "undefined" ? `${window.location.origin} (proxy)` : "same-origin";
  }
  return base;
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
  const originFallback =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : DEFAULT_API_BASE_URL;
  const url =
    base === "" ? new URL(normalizedPath, originFallback) : new URL(`${base}${normalizedPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return base === "" ? `${url.pathname}${url.search}` : url.toString();
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  accept?: string;
  responseMode?: "json" | "text";
  signal?: AbortSignal;
  timeoutMs?: number;
  query?: Record<string, string | number | boolean | undefined>;
  acceptedErrorStatuses?: readonly number[];
}

export async function requestApi<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = "GET",
    body: requestBody,
    accept = "application/json",
    responseMode = "json",
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    query,
    acceptedErrorStatuses = [],
  } = options;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const headers: Record<string, string> = {
    Accept: accept,
  };
  let serializedBody: string | undefined;
  if (requestBody !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(requestBody);
  }

  const url = buildUrl(path, query);
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: serializedBody,
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    const isJson = contentType.includes("application/json");
    const parsedBody: unknown =
      responseMode === "text" && response.ok
        ? await response.text()
        : isJson
          ? await response.json()
          : await response.text();

    if (response.ok || acceptedErrorStatuses.includes(response.status)) {
      return parsedBody as T;
    }

    if (isErrorEnvelope(parsedBody)) {
      throw new ApiError({
        status: response.status,
        code: parsedBody.error.code,
        message: parsedBody.error.message,
        requestId: parsedBody.error.request_id ?? response.headers.get("x-request-id"),
        details: parsedBody.error.details ?? {},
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
      if (timedOut && !signal?.aborted) {
        throw new ApiError({
          status: 0,
          code: "REQUEST_TIMEOUT",
          message: "API request timed out.",
          isNetworkError: true,
        });
      }
      throw new ApiError({
        status: 0,
        code: "REQUEST_ABORTED",
        message: "API request was cancelled.",
        isNetworkError: true,
      });
    }
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: `Unable to reach backend API at ${getDisplayApiTarget()}.`,
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return requestApi<T>(path, { ...options, responseMode: "json" });
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health", { signal, timeoutMs: 8_000 });
}

export async function fetchReady(signal?: AbortSignal): Promise<ReadyResponse> {
  return requestJson<ReadyResponse>("/ready", {
    signal,
    timeoutMs: 8_000,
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

export interface SessionPaceQueryParams {
  drivers?: string;
  fuel_effect_s_per_kg?: number;
  fuel_burn_kg_per_lap?: number;
  ewma_alpha?: number;
  zscore_window?: number;
  min_window_samples?: number;
  z_threshold?: number;
}

export async function fetchSessionPace(
  sessionKey: number,
  params?: SessionPaceQueryParams,
  signal?: AbortSignal,
): Promise<SessionPaceResponse> {
  return requestJson<SessionPaceResponse>(`/api/v1/sessions/${sessionKey}/pace`, {
    signal,
    query: params
      ? {
          drivers: params.drivers,
          fuel_effect_s_per_kg: params.fuel_effect_s_per_kg,
          fuel_burn_kg_per_lap: params.fuel_burn_kg_per_lap,
          ewma_alpha: params.ewma_alpha,
          zscore_window: params.zscore_window,
          min_window_samples: params.min_window_samples,
          z_threshold: params.z_threshold,
        }
      : undefined,
  });
}

export interface SessionLapsQueryParams {
  driver?: string;
  stint_number?: number;
  include_gated?: boolean;
}

export async function fetchSessionLaps(
  sessionKey: number,
  params?: SessionLapsQueryParams,
  signal?: AbortSignal,
): Promise<SessionLapsResponse> {
  return requestJson<SessionLapsResponse>(`/api/v1/sessions/${sessionKey}/laps`, {
    signal,
    query: params
      ? {
          driver: params.driver,
          stint_number: params.stint_number,
          include_gated: params.include_gated,
        }
      : undefined,
  });
}

export interface SessionAnomaliesQueryParams {
  drivers?: string;
  z_threshold?: number;
  zscore_window?: number;
  min_window_samples?: number;
  direction?: AnomalyDirection;
}

export async function fetchSessionAnomalies(
  sessionKey: number,
  params?: SessionAnomaliesQueryParams,
  signal?: AbortSignal,
): Promise<SessionAnomaliesResponse> {
  return requestJson<SessionAnomaliesResponse>(`/api/v1/sessions/${sessionKey}/anomalies`, {
    signal,
    query: params
      ? {
          drivers: params.drivers,
          z_threshold: params.z_threshold,
          zscore_window: params.zscore_window,
          min_window_samples: params.min_window_samples,
          direction: params.direction,
        }
      : undefined,
  });
}

export interface RaceControlQueryParams {
  category?: string;
  flag?: string;
  lap_start?: number;
  lap_end?: number;
}

export async function fetchSessionRaceControl(
  sessionKey: number,
  params?: RaceControlQueryParams,
  signal?: AbortSignal,
): Promise<RaceControlListResponse> {
  return requestJson<RaceControlListResponse>(`/api/v1/sessions/${sessionKey}/race-control`, {
    signal,
    query: params
      ? {
          category: params.category,
          flag: params.flag,
          lap_start: params.lap_start,
          lap_end: params.lap_end,
        }
      : undefined,
  });
}

export interface TelemetryCompareQueryParams {
  driver_a: string | number;
  lap_a: number;
  driver_b: string | number;
  lap_b: number;
  num_points?: number;
  reference_distance_m?: number;
}

export async function fetchTelemetryCompare(
  sessionKey: number,
  params: TelemetryCompareQueryParams,
  signal?: AbortSignal,
): Promise<TelemetryCompareResponse> {
  return requestJson<TelemetryCompareResponse>(`/api/v1/sessions/${sessionKey}/telemetry/compare`, {
    signal,
    query: {
      driver_a: params.driver_a,
      lap_a: params.lap_a,
      driver_b: params.driver_b,
      lap_b: params.lap_b,
      num_points: params.num_points ?? 500,
      reference_distance_m: params.reference_distance_m,
    },
  });
}

export async function fetchSessionDebriefJson(
  sessionKey: number,
  signal?: AbortSignal,
): Promise<RaceDebriefResponse> {
  return requestJson<RaceDebriefResponse>(`/api/v1/sessions/${sessionKey}/debrief`, {
    signal,
    query: { format: "json" },
  });
}

export async function fetchSessionDebriefMarkdown(
  sessionKey: number,
  signal?: AbortSignal,
): Promise<string> {
  return requestApi<string>(`/api/v1/sessions/${sessionKey}/debrief`, {
    signal,
    accept: "text/markdown, application/json",
    responseMode: "text",
    query: { format: "markdown" },
  });
}

export async function triggerSessionIngestion(
  payload: IngestSessionRequest,
  signal?: AbortSignal,
): Promise<IngestAcceptedResponse> {
  return requestJson<IngestAcceptedResponse>("/api/v1/ingest/sessions", {
    method: "POST",
    body: payload,
    signal,
  });
}

export async function fetchIngestionRun(
  runId: string,
  signal?: AbortSignal,
): Promise<IngestionRunResponse> {
  return requestJson<IngestionRunResponse>(`/api/v1/ingest/runs/${runId}`, { signal });
}
