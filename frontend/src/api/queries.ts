import { QueryClient, useQuery } from "@tanstack/react-query";

import {
  ApiError,
  fetchHealth,
  fetchReady,
  fetchSessionDetail,
  fetchSessionPace,
  fetchSessions,
} from "@/api/client";

export const queryKeys = {
  health: ["ops", "health"] as const,
  ready: ["ops", "ready"] as const,
  sessions: (year?: number) => ["sessions", "list", { year: year ?? null }] as const,
  sessionDetail: (sessionKey: number) => ["sessions", "detail", sessionKey] as const,
  sessionPace: (sessionKey: number) => ["sessions", "pace", sessionKey] as const,
};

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

export function useApiHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: 0,
  });
}

export function useApiReady() {
  return useQuery({
    queryKey: queryKeys.ready,
    queryFn: ({ signal }) => fetchReady(signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: 0,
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

export function useSessionPace(sessionKey: number | null) {
  return useQuery({
    queryKey:
      sessionKey !== null ? queryKeys.sessionPace(sessionKey) : ["sessions", "pace", "none"],
    queryFn: ({ signal }) => {
      if (sessionKey === null) {
        throw new Error("Session key is required.");
      }
      return fetchSessionPace(sessionKey, signal);
    },
    enabled: sessionKey !== null,
    staleTime: 60_000,
  });
}
