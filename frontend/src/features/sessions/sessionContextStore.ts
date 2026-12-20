import { createContext, useContext } from "react";

import type { SessionSummary } from "@/api/client";

export interface SessionContextValue {
  sessions: SessionSummary[];
  selectedSessionKey: number | null;
  selectedSession: SessionSummary | null;
  setSelectedSessionKey: (sessionKey: number) => void;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSessionSelection(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSessionSelection must be used within a SessionProvider.");
  }
  return ctx;
}
