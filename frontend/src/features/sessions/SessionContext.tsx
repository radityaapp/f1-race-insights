import { useCallback, useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

import { useSessions } from "@/api/queries";
import { SessionContext, type SessionContextValue } from "@/features/sessions/sessionContextStore";

function parseSessionKeyParam(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionsQuery = useSessions();

  const sessions = useMemo(
    () => sessionsQuery.data?.sessions ?? [],
    [sessionsQuery.data?.sessions],
  );

  const requestedKey = parseSessionKeyParam(searchParams.get("session"));

  const selectedSessionKey = useMemo(() => {
    if (requestedKey !== null && sessions.some((s) => s.session_key === requestedKey)) {
      return requestedKey;
    }
    const first = sessions[0];
    return first ? first.session_key : requestedKey;
  }, [requestedKey, sessions]);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.session_key === selectedSessionKey) ?? null,
    [sessions, selectedSessionKey],
  );

  const setSelectedSessionKey = useCallback(
    (nextKey: number) => {
      setSearchParams(
        (prev) => {
          const updated = new URLSearchParams(prev);
          updated.set("session", String(nextKey));
          return updated;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const refetch = useCallback(() => {
    void sessionsQuery.refetch();
  }, [sessionsQuery]);

  const value = useMemo<SessionContextValue>(
    () => ({
      sessions,
      selectedSessionKey,
      selectedSession,
      setSelectedSessionKey,
      isLoading: sessionsQuery.isLoading,
      isError: sessionsQuery.isError,
      error: sessionsQuery.error,
      refetch,
    }),
    [
      sessions,
      selectedSessionKey,
      selectedSession,
      setSelectedSessionKey,
      sessionsQuery.isLoading,
      sessionsQuery.isError,
      sessionsQuery.error,
      refetch,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
