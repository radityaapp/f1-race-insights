import { Navigate, Route, Routes } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { DebriefViewerPage } from "@/features/debrief/DebriefViewerPage";
import { IngestionDrawerProvider } from "@/features/ingestion/IngestionDrawer";
import { PaceAnomaliesPage } from "@/features/pace/PaceAnomaliesPage";
import { SessionProvider } from "@/features/sessions/SessionContext";
import { SessionHubPage } from "@/features/sessions/SessionHubPage";
import { TelemetryWorkbenchPage } from "@/features/telemetry/TelemetryWorkbenchPage";

export function App() {
  return (
    <SessionProvider>
      <IngestionDrawerProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<SessionHubPage />} />
            <Route path="pace" element={<PaceAnomaliesPage />} />
            <Route path="telemetry" element={<TelemetryWorkbenchPage />} />
            <Route path="debrief" element={<DebriefViewerPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </IngestionDrawerProvider>
    </SessionProvider>
  );
}
