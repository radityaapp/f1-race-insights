import { useEffect, useRef } from "react";
import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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
  fetchSessionPace,
  fetchSessionRaceControl,
  fetchSessions,
  fetchTelemetryCompare,
  triggerSessionIngestion,
  type IngestSessionRequest,
  type IngestionStatus,
  type RaceControlQueryParams,
  type SessionAnomaliesQueryParams,
  type SessionLapsQueryParams,
  type SessionPaceQueryParams,
  type TelemetryCompareQueryParams,
} from "@/api/client";

export const queryKeys = {
  health: ["ops", "health"] as const,
  ready: ["ops", "ready"] as const,
  sessionsRoot: ["sessions"] as const,
  sessions: (year?: number) => ["sessions", "list", { year: year ?? null }] as const,
  sessionDetail: (sessionKey: number) => ["sessions", "detail", sessionKey] as const,
  sessionPace: (sessionKey: number, params?: SessionPaceQueryParams) =>
    [
      "sessions",
      "pace",
      sessionKey,
      {
        drivers: params?.drivers ?? null,
        fuel_effect_s_per_kg: params?.fuel_effect_s_per_kg ?? null,
        fuel_burn_kg_per_lap: params?.fuel_burn_kg_per_lap ?? null,
        ewma_alpha: params?.ewma_alpha ?? null,
        zscore_window: params?.zscore_window ?? null,
        min_window_samples: params?.min_window_samples ?? null,
        z_threshold: params?.z_threshold ?? null,
      },
    ] as const,
  sessionLaps: (sessionKey: number, params?: SessionLapsQueryParams) =>
    [
      "sessions",
      "laps",
      sessionKey,
      {
        driver: params?.driver ?? null,
        stint_number: params?.stint_number ?? null,
        include_gated: params?.include_gated ?? true,
      },
    ] as const,
  sessionAnomalies: (sessionKey: number, params?: SessionAnomaliesQueryParams) =>
    [
      "sessions",
      "anomalies",
      sessionKey,
      {
        drivers: params?.drivers ?? null,
        z_threshold: params?.z_threshold ?? null,
        zscore_window: params?.zscore_window ?? null,
        min_window_samples: params?.min_window_samples ?? null,
        direction: params?.direction ?? null,
      },
    ] as const,
  sessionRaceControl: (sessionKey: number, params?: RaceControlQueryParams) =>
    [
      "sessions",
      "race-control",
      sessionKey,
      {
        category: params?.category ?? null,
        flag: params?.flag ?? null,
        lap_start: params?.lap_start ?? null,
        lap_end: params?.lap_end ?? null,
      },
    ] as const,
  telemetryCompare: (sessionKey: number, params: TelemetryCompareQueryParams) =>
    [
      "sessions",
      "telemetry-compare",
      sessionKey,
      {
        driver_a: String(params.driver_a),
        lap_a: params.lap_a,
        driver_b: String(params.driver_b),
        lap_b: params.lap_b,
        num_points: params.num_points ?? 500,
        reference_distance_m: params.reference_distance_m ?? null,
      },
    ] as const,
  sessionDebriefJson: (sessionKey: number) => ["sessions", "debrief", sessionKey, "json"] as const,
  sessionDebriefMarkdown: (sessionKey: number) =>
    ["sessions", "debrief", sessionKey, "markdown"] as const,
  ingestionRun: (runId: string) => ["ingestion", "run", runId] as const,
};

export function isTerminalIngestionStatus(status: IngestionStatus | undefined): boolean {
  return status === "succeeded" || status === "failed";
}

export function shouldRetryApiQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) {
    return false;
  }
  if (error instanceof ApiError) {
    if (error.status >= 400 && error.status < 500) {
      return false;
    }
    if (error.code === "REQUEST_ABORTED") {
      return false;
    }
  }
  return true;
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 10 * 60_000,
        retry: shouldRetryApiQuery,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export function shouldRetryHealthQuery(failureCount: number, error: unknown): boolean {
  return shouldRetryApiQuery(failureCount, error);
}

export function getHealthRetryDelayMs(attemptIndex: number): number {
  return Math.min(300 * 2 ** attemptIndex, 1_500);
}

export function useApiHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: shouldRetryHealthQuery,
    retryDelay: getHealthRetryDelayMs,
  });
}

export function useApiReady() {
  return useQuery({
    queryKey: queryKeys.ready,
    queryFn: ({ signal }) => fetchReady(signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: shouldRetryHealthQuery,
    retryDelay: getHealthRetryDelayMs,
  });
}

export function useSessions(year?: number) {
  return useQuery({
    queryKey: queryKeys.sessions(year),
    queryFn: ({ signal }) => fetchSessions({ year, limit: 50 }, signal),
    staleTime: 60_000,
  });
}

export function useSessionDetail(sessionKey: number | null) {
  return useQuery({
    queryKey:
      sessionKey !== null ? queryKeys.sessionDetail(sessionKey) : ["sessions", "detail", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionDetail(sessionKey, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useSessionPace(sessionKey: number | null, params?: SessionPaceQueryParams) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionPace(sessionKey, params)
        : ["sessions", "pace", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionPace(sessionKey, params, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useSessionLaps(sessionKey: number | null, params?: SessionLapsQueryParams) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionLaps(sessionKey, params)
        : ["sessions", "laps", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionLaps(sessionKey, params, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useSessionAnomalies(
  sessionKey: number | null,
  params?: SessionAnomaliesQueryParams,
) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionAnomalies(sessionKey, params)
        : ["sessions", "anomalies", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionAnomalies(sessionKey, params, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useSessionRaceControl(sessionKey: number | null, params?: RaceControlQueryParams) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionRaceControl(sessionKey, params)
        : ["sessions", "race-control", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionRaceControl(sessionKey, params, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useTelemetryCompare(
  sessionKey: number | null,
  params: TelemetryCompareQueryParams | null,
) {
  return useQuery({
    queryKey:
      sessionKey !== null && params !== null
        ? queryKeys.telemetryCompare(sessionKey, params)
        : ["sessions", "telemetry-compare", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null || params === null) {
        throw new Error("Session key and lap comparison parameters are required.");
      }
      return fetchTelemetryCompare(sessionKey, params, signal);
    },
    enabled: sessionKey !== null && params !== null,
    staleTime: 60_000,
  });
}

export function useSessionDebriefJson(sessionKey: number | null) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionDebriefJson(sessionKey)
        : ["sessions", "debrief", "none", "json"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionDebriefJson(sessionKey, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}

export function useSessionDebriefMarkdown(sessionKey: number | null, enabled = true) {
  return useQuery({
    queryKey:
      sessionKey !== null
        ? queryKeys.sessionDebriefMarkdown(sessionKey)
        : ["sessions", "debrief", "none", "markdown"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionDebriefMarkdown(sessionKey, signal);
    },
    enabled: sessionKey !== null && enabled,
    staleTime: 60_000,
  });
}

export function useTriggerIngestion() {
  return useMutation({
    mutationFn: (payload: IngestSessionRequest) => triggerSessionIngestion(payload),
  });
}

export function useIngestionRun(runId: string | null, pollIntervalMs = 2_000) {
  const queryClient = useQueryClient();
  const invalidatedRunIdRef = useRef<string | null>(null);

  const query = useQuery({
    queryKey: runId !== null ? queryKeys.ingestionRun(runId) : ["ingestion", "run", "none"],
    queryFn: ({ signal }) => {
      if (runId === null) {
        throw new Error("Ingestion run ID is required.");
      }
      return fetchIngestionRun(runId, signal);
    },
    enabled: runId !== null,
    staleTime: 0,
    refetchInterval: (currentQuery) => {
      const status = currentQuery.state.data?.status;
      return isTerminalIngestionStatus(status) ? false : pollIntervalMs;
    },
  });

  useEffect(() => {
    if (
      runId !== null &&
      query.data?.status === "succeeded" &&
      invalidatedRunIdRef.current !== runId
    ) {
      invalidatedRunIdRef.current = runId;
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionsRoot });
    }
  }, [query.data?.status, queryClient, runId]);

  return query;
}
