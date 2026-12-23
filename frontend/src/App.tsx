import { Navigate, Route, Routes } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { MilestonePlaceholder } from "@/components/layout/MilestonePlaceholder";
import { PaceAnomaliesPage } from "@/features/pace/PaceAnomaliesPage";
import { SessionProvider } from "@/features/sessions/SessionContext";
import { SessionHubPage } from "@/features/sessions/SessionHubPage";
import { TelemetryWorkbenchPage } from "@/features/telemetry/TelemetryWorkbenchPage";

export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<SessionHubPage />} />
          <Route path="pace" element={<PaceAnomaliesPage />} />
          <Route path="telemetry" element={<TelemetryWorkbenchPage />} />
          <Route
            path="debrief"
            element={
              <MilestonePlaceholder
                title="Race Debrief Viewer & Async Ingestion Drawer"
                milestone="Milestone 8"
                description="Structured race engineering debrief presentation, Markdown export, and asynchronous 202 Accepted OpenF1 ingestion monitor."
                endpoints={[
                  "GET /api/v1/sessions/{session_key}/debrief",
                  "POST /api/v1/ingest/sessions",
                  "GET /api/v1/ingest/runs/{run_id}",
                ]}
                deliverables={[
                  "Structured pit-wall race debrief viewer with Markdown preview and copy/download",
                  "Global Ingestion Drawer supporting 202 Accepted async run triggers",
                  "Live run polling showing per-table row_counts, retry_count, and rate_limit_wait_ms",
                  "Automatic TanStack Query session cache invalidation on ingestion completion",
                ]}
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </SessionProvider>
  );
}
