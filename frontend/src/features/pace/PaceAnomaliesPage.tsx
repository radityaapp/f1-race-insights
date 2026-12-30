import { useContext, useMemo, useState } from "react";
import { AlertTriangle, CloudDownload, Database, RefreshCw, ShieldAlert } from "lucide-react";

import { ApiError, getDisplayApiTarget } from "@/api/client";
import { useSessionAnomalies, useSessionPace, useSessionRaceControl } from "@/api/queries";
import { EChartBox } from "@/components/charts/EChartBox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnomalyInspectorPanel } from "@/features/anomalies/AnomalyInspectorPanel";
import { IngestionDrawerContext } from "@/features/ingestion/ingestionDrawerStore";
import { ContextGatingStrip } from "@/features/pace/ContextGatingStrip";
import {
  buildPaceChartOption,
  buildStintTimelineRows,
  detectNaiveFalseAlarms,
  extractTrackStatusIntervals,
  type ContextGatingMode,
  type PaceMetricMode,
} from "@/features/pace/paceTransforms";
import { RaceControlFeed } from "@/features/pace/RaceControlFeed";
import { StintStrategyPanel } from "@/features/pace/StintStrategyPanel";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { normalizeTeamColor } from "@/lib/f1Theme";
import { describeDataQualityWarning } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

function PacePageSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading pace and anomalies">
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <Skeleton className="h-5 w-72" />
        <div className="mt-4 flex flex-wrap gap-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="grid gap-3 md:grid-cols-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="mt-4 h-80 w-full" />
      </div>
    </div>
  );
}

function getErrorCopy(error: unknown): { code: string; message: string; requestId: string | null } {
  if (error instanceof ApiError) {
    return { code: error.code, message: error.message, requestId: error.requestId };
  }
  if (error instanceof Error) {
    return { code: "CLIENT_ERROR", message: error.message, requestId: null };
  }
  return {
    code: "UNKNOWN_ERROR",
    message: "An unexpected error occurred while loading pace analytics.",
    requestId: null,
  };
}

export function PaceAnomaliesPage() {
  const { theme } = useTheme();
  const ingestionDrawer = useContext(IngestionDrawerContext);
  const {
    sessions,
    selectedSessionKey,
    selectedSession,
    isLoading: sessionsLoading,
    isError: sessionsError,
    error: sessionsErrorObj,
    refetch: refetchSessions,
  } = useSessionSelection();

  const paceQuery = useSessionPace(selectedSessionKey);
  const anomaliesQuery = useSessionAnomalies(selectedSessionKey);
  const raceControlQuery = useSessionRaceControl(selectedSessionKey);

  // Explicit user overrides; null means "default to all tracked drivers in the loaded session".
  const [customSelection, setCustomSelection] = useState<{
    sessionKey: number;
    driverNumbers: number[];
  } | null>(null);
  const [metric, setMetric] = useState<PaceMetricMode>("fuel_corrected");
  const [gatingMode, setGatingMode] = useState<ContextGatingMode>("gated");
  const [showEwma, setShowEwma] = useState(true);

  const orderedDrivers = useMemo(() => {
    const raw = paceQuery.data?.drivers ?? [];
    return [...raw].sort((a, b) => {
      const aMean = a.mean_fuel_corrected_s ?? Number.POSITIVE_INFINITY;
      const bMean = b.mean_fuel_corrected_s ?? Number.POSITIVE_INFINITY;
      if (aMean !== bMean) {
        return aMean - bMean;
      }
      return a.driver.driver_number - b.driver.driver_number;
    });
  }, [paceQuery.data?.drivers]);

  const selectedDriverNumbers = useMemo(() => {
    const allNums = orderedDrivers.map((d) => d.driver.driver_number);
    if (
      customSelection !== null &&
      selectedSessionKey !== null &&
      customSelection.sessionKey === selectedSessionKey
    ) {
      const validSet = new Set(allNums);
      return customSelection.driverNumbers.filter((num) => validSet.has(num));
    }
    return allNums;
  }, [customSelection, orderedDrivers, selectedSessionKey]);

  const selectedDriverSet = useMemo(() => new Set(selectedDriverNumbers), [selectedDriverNumbers]);

  const activeDrivers = useMemo(
    () => orderedDrivers.filter((d) => selectedDriverSet.has(d.driver.driver_number)),
    [orderedDrivers, selectedDriverSet],
  );

  const totalRaceLaps = paceQuery.data?.total_race_laps ?? selectedSession?.total_laps ?? 58;

  const trackIntervals = useMemo(
    () => extractTrackStatusIntervals(raceControlQuery.data?.events ?? [], totalRaceLaps),
    [raceControlQuery.data?.events, totalRaceLaps],
  );

  const visibleNaiveAlarms = useMemo(() => {
    if (!paceQuery.data) {
      return [];
    }
    return detectNaiveFalseAlarms(activeDrivers, paceQuery.data.config, metric);
  }, [activeDrivers, metric, paceQuery.data]);

  const paceChartOption = useMemo(() => {
    if (!paceQuery.data) {
      return {};
    }
    return buildPaceChartOption({
      drivers: orderedDrivers,
      selectedDriverNumbers,
      metric,
      gatingMode,
      showEwma,
      intervals: trackIntervals,
      config: paceQuery.data.config,
      totalRaceLaps,
      theme,
    });
  }, [
    gatingMode,
    metric,
    orderedDrivers,
    paceQuery.data,
    selectedDriverNumbers,
    showEwma,
    theme,
    totalRaceLaps,
    trackIntervals,
  ]);

  const stintRows = useMemo(
    () => buildStintTimelineRows(activeDrivers, totalRaceLaps),
    [activeDrivers, totalRaceLaps],
  );

  const toggleDriver = (driverNumber: number) => {
    if (selectedSessionKey === null) return;
    const next = selectedDriverSet.has(driverNumber)
      ? selectedDriverNumbers.filter((n) => n !== driverNumber)
      : [...selectedDriverNumbers, driverNumber];
    setCustomSelection({ sessionKey: selectedSessionKey, driverNumbers: next });
  };

  const applyPreset = (preset: "all" | "top4" | "focus1") => {
    if (selectedSessionKey === null) return;
    const allNums = orderedDrivers.map((d) => d.driver.driver_number);
    const next =
      preset === "all" ? allNums : preset === "top4" ? allNums.slice(0, 4) : allNums.slice(0, 1);
    setCustomSelection({ sessionKey: selectedSessionKey, driverNumbers: next });
  };

  if (sessionsLoading || (selectedSessionKey !== null && paceQuery.isLoading)) {
    return <PacePageSkeleton />;
  }

  if (sessionsError) {
    const info = getErrorCopy(sessionsErrorObj);
    return (
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>Unable to load sessions ({info.code})</AlertTitle>
        <AlertDescription className="space-y-3 text-[var(--status-danger-body)]">
          <p>{info.message}</p>
          <p className="telemetry-num text-[11px] opacity-85">
            Target API: {getDisplayApiTarget()}
            {info.requestId ? ` | Request ID: ${info.requestId}` : ""}
          </p>
          <Button variant="secondary" size="sm" onClick={refetchSessions}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Connection
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (sessions.length === 0 || selectedSessionKey === null) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Database className="h-4 w-4 text-[#E10600]" />
            <span>No Ingested Sessions Available</span>
          </CardTitle>
          <CardDescription>
            Ingest a race session first to explore fuel-corrected pace, stint degradation, and
            rolling EWMA anomalies.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {ingestionDrawer ? (
            <Button size="sm" onClick={ingestionDrawer.openDrawer}>
              <CloudDownload className="h-3.5 w-3.5" />
              Ingest Session
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={refetchSessions}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Sessions
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (paceQuery.isError || !paceQuery.data) {
    const info = getErrorCopy(paceQuery.error);
    return (
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>
          Failed to load pace analytics for session #{selectedSessionKey} ({info.code})
        </AlertTitle>
        <AlertDescription className="space-y-3 text-[var(--status-danger-body)]">
          <p>{info.message}</p>
          {info.requestId ? (
            <p className="telemetry-num text-[11px] opacity-85">Request ID: {info.requestId}</p>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void paceQuery.refetch();
              void anomaliesQuery.refetch();
              void raceControlQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Analytics Fetch
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const paceData = paceQuery.data;
  const anomalies = anomaliesQuery.data?.anomalies ?? [];
  const raceControlEvents = raceControlQuery.data?.events ?? [];

  return (
    <div className="space-y-6">
      {/* Unified Pit-Wall Control Bar & Driver Timing Chips */}
      <section
        aria-label="Pace Explorer Controls"
        className="rounded-sm border border-[var(--border-hairline)] border-l-[3px] border-l-[#E10600] bg-[var(--bg-surface)]"
      >
        <div className="flex flex-col gap-4 px-5 py-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Pace, Strategy & Context-Gating Explorer
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              {selectedSession
                ? `${selectedSession.year} ${selectedSession.country_name ?? selectedSession.location ?? "Grand Prix"} - ${selectedSession.session_name}`
                : "Race Session"}{" "}
              · Session <span className="telemetry-num">#{selectedSessionKey}</span> ·{" "}
              <span className="telemetry-num">{totalRaceLaps}</span> Laps
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={metric}
              onValueChange={(val) => {
                if (val === "fuel_corrected" || val === "raw") {
                  setMetric(val);
                }
              }}
            >
              <TabsList aria-label="Pace metric selector">
                <TabsTrigger value="fuel_corrected">Fuel-Corrected</TabsTrigger>
                <TabsTrigger value="raw">Raw Lap Time</TabsTrigger>
              </TabsList>
            </Tabs>

            <Tabs
              value={gatingMode}
              onValueChange={(val) => {
                if (val === "gated" || val === "naive") {
                  setGatingMode(val);
                }
              }}
            >
              <TabsList aria-label="Context gating mode selector">
                <TabsTrigger value="gated">Gated Mode</TabsTrigger>
                <TabsTrigger value="naive">Naive Mode</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="inline-flex items-center rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] p-1">
              <button
                type="button"
                disabled={metric !== "fuel_corrected"}
                aria-pressed={showEwma}
                onClick={() => setShowEwma((prev) => !prev)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E10600] disabled:pointer-events-none disabled:opacity-45 ${
                  showEwma && metric === "fuel_corrected"
                    ? "border-[var(--border-strong)] bg-[var(--bg-control-active)] text-[var(--text-primary)]"
                    : "border-transparent bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    showEwma && metric === "fuel_corrected"
                      ? "bg-[#E10600]"
                      : "bg-[var(--text-disabled)]"
                  }`}
                />
                <span>{showEwma ? "EWMA On" : "EWMA Off"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Driver Timing-Tower Selector Bar */}
        <div className="space-y-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-faint)] uppercase tabular-nums">
              Tracked Drivers ({selectedDriverNumbers.length}/{orderedDrivers.length})
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={() => applyPreset("all")}
              >
                All Tracked
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={() => applyPreset("top4")}
              >
                Top 4
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={() => applyPreset("focus1")}
              >
                Focus 1st
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Driver selection">
            {orderedDrivers.map((d) => {
              const isSelected = selectedDriverSet.has(d.driver.driver_number);
              const teamColor = normalizeTeamColor(d.driver.team_colour, theme);
              return (
                <button
                  key={d.driver.driver_number}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggleDriver(d.driver.driver_number)}
                  className={`inline-flex items-center gap-2 rounded-sm border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E10600] ${
                    isSelected
                      ? "border-[var(--border-hover)] bg-[var(--bg-control-active)] text-[var(--text-primary)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-control)] text-[var(--text-faint)] opacity-65 hover:border-[var(--border-strong)] hover:opacity-100"
                  }`}
                >
                  <span
                    className="h-4 w-[3px] shrink-0"
                    style={{ backgroundColor: teamColor }}
                    aria-hidden="true"
                  />
                  <span className="font-display text-xs font-bold tracking-wide uppercase">
                    {d.driver.name_acronym}
                  </span>
                  <span className="telemetry-num text-[10px] text-[var(--text-faint)]">
                    #{d.driver.driver_number}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Data Quality Warning Banner */}
      {paceData.warnings.length > 0 ? (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Session Data-Quality Notes</span>
            {paceData.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num text-[10px]">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="space-y-1 text-[var(--status-warning-body)]">
            {paceData.warnings.map((code) => {
              const info = describeDataQualityWarning(code);
              return (
                <p key={code} className="text-xs">
                  <span className="font-semibold text-[var(--status-warning-strong)]">
                    {info.title}:
                  </span>{" "}
                  {info.description}
                </p>
              );
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Neutral Context-Gating Efficiency Strip */}
      <ContextGatingStrip
        summary={paceData.gating_summary}
        config={paceData.config}
        activeNaiveCount={gatingMode === "naive" ? visibleNaiveAlarms.length : undefined}
      />

      {/* Race Pace & EWMA Explorer Chart */}
      <section
        aria-label="Race Pace and EWMA Explorer"
        className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      >
        <div className="flex flex-col gap-2 border-b border-[var(--border-hairline)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
              <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                /
              </span>
              Race Pace & EWMA Explorer ({metric === "fuel_corrected" ? "Fuel-Corrected" : "Raw"})
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
              {gatingMode === "gated"
                ? "Clean racing laps with stint pit-stop breaks, EWMA trends, and VSC/SC/Flag overlays"
                : "Naive un-gated view including Lap 1, pit, and VSC spikes with amber markers for suppressed false alarms"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-secondary)] uppercase">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  gatingMode === "gated"
                    ? "bg-[var(--status-positive-dot)]"
                    : "bg-[var(--status-warning-dot)]"
                }`}
              />
              {gatingMode === "gated" ? (
                "Context Gating Active"
              ) : (
                <>
                  Naive Un-Gated (<span className="telemetry-num">{visibleNaiveAlarms.length}</span>{" "}
                  false alarms highlighted)
                </>
              )}
            </span>
            {trackIntervals.length > 0 ? (
              <span className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] px-2.5 py-1 text-[10px] font-medium text-[var(--text-muted)]">
                <span className="telemetry-num">{trackIntervals.length}</span> Track Status Bands
              </span>
            ) : null}
          </div>
        </div>

        <div className="px-4 py-4">
          {selectedDriverNumbers.length === 0 ? (
            <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] px-4 py-12 text-center text-xs text-[var(--text-faint)]">
              Select one or more drivers above to plot lap-by-lap pace and EWMA curves.
            </div>
          ) : (
            <EChartBox
              option={paceChartOption}
              height={400}
              ariaLabel="Race pace and EWMA explorer chart"
            />
          )}
        </div>
      </section>

      {/* Stint Strategy & Tyre Degradation */}
      <StintStrategyPanel rows={stintRows} totalRaceLaps={totalRaceLaps} />

      {/* Anomaly Inspector */}
      {anomaliesQuery.isError ? (
        <Alert variant="destructive">
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>Anomaly Inspector Unavailable</AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-2 text-[var(--status-danger-body)]">
            <span>
              Unable to load anomalies from /api/v1/sessions/{selectedSessionKey}/anomalies.
            </span>
            <Button variant="secondary" size="sm" onClick={() => void anomaliesQuery.refetch()}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <AnomalyInspectorPanel
          sessionKey={selectedSessionKey}
          anomalies={anomalies}
          drivers={orderedDrivers}
          zThreshold={anomaliesQuery.data?.config.z_threshold ?? paceData.config.z_threshold}
          totalRaceLaps={totalRaceLaps}
        />
      )}

      {/* Race Control Feed */}
      <RaceControlFeed events={raceControlEvents} isLoading={raceControlQuery.isLoading} />
    </div>
  );
}
