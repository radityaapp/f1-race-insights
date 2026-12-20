import { Navigate, Route, Routes } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { MilestonePlaceholder } from "@/components/layout/MilestonePlaceholder";
import { SessionProvider } from "@/features/sessions/SessionContext";
import { SessionHubPage } from "@/features/sessions/SessionHubPage";

export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<SessionHubPage />} />
          <Route
            path="pace"
            element={
              <MilestonePlaceholder
                title="Pace & Context-Gating Explorer + Anomaly Inspector"
                milestone="Milestone 6"
                description="Interactive fuel-corrected lap pace, EWMA trend curves, stint tyre degradation, context-gating overlays, and filterable anomaly drill-down."
                endpoints={[
                  "GET /api/v1/sessions/{session_key}/pace",
                  "GET /api/v1/sessions/{session_key}/laps",
                  "GET /api/v1/sessions/{session_key}/anomalies",
                  "GET /api/v1/sessions/{session_key}/race-control",
                ]}
                deliverables={[
                  "Multi-driver fuel-corrected lap & EWMA comparison chart with VSC/SC/Flag overlays",
                  "Stint strategy matrix styled with official F1 tyre compound colors",
                  "Context-gating efficiency panel (naive vs suppressed vs clean anomalies)",
                  "Sortable Anomaly Inspector table with one-click deep link to Telemetry Compare",
                ]}
              />
            }
          />
          <Route
            path="telemetry"
            element={
              <MilestonePlaceholder
                title="5-Panel Synchronized Distance-Aligned Telemetry Workbench"
                milestone="Milestone 7"
                description="High-density lap-to-lap comparison across normalized circuit distance with synchronized crosshairs via Apache ECharts connect groups."
                endpoints={["GET /api/v1/sessions/{session_key}/telemetry/compare"]}
                deliverables={[
                  "5 stacked EChartBox panels: Speed, Delta-T (delta_s), Throttle, Brake, and Gear/RPM",
                  "Shared distance crosshair and zoom synchronized via echarts.connect()",
                  "Driver/lap pair selectors and sector_anchored vs lap_length alignment badges",
                  "Corner-phase delta inspection and alignment warning telemetry diagnostics",
                ]}
              />
            }
          />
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
