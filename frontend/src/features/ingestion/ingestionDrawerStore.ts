import { createContext, useContext } from "react";

export interface IngestionDrawerContextValue {
  readonly isOpen: boolean;
  readonly openDrawer: () => void;
  readonly closeDrawer: () => void;
}

export const IngestionDrawerContext = createContext<IngestionDrawerContextValue | null>(null);

export function useIngestionDrawer(): IngestionDrawerContextValue {
  const ctx = useContext(IngestionDrawerContext);
  if (!ctx) {
    throw new Error("useIngestionDrawer must be used within an IngestionDrawerProvider.");
  }
  return ctx;
}
