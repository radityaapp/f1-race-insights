import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Database,
  LineChart,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";

import { ApiError, getApiBaseUrl } from "@/api/client";
import { useSessionAnomalies, useSessionPace, useSessionRaceControl } from "@/api/queries";
import { EChartBox } from "@/components/charts/EChartBox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnomalyInspectorPanel } from "@/features/anomalies/AnomalyInspectorPanel";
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

function PacePageSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading pace and anomalies">
      <Card>
        <CardContent className="space-y-3 py-4">
          <Skeleton className="h-5 w-64" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-3 md:grid-cols-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
      <Card>
        <CardHeader>
          <Skeleton className="h-4 w-56" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-80 w-full" />
        </CardContent>
      </Card>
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
    });
  }, [
    gatingMode,
    metric,
    orderedDrivers,
    paceQuery.data,
    selectedDriverNumbers,
    showEwma,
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
        <AlertDescription className="space-y-3">
          <p>{info.message}</p>
          <p className="telemetry-num text-[11px] text-red-200/80">
            Target API: {getApiBaseUrl()}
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
            <Database className="h-4 w-4 text-sky-400" />
            <span>No Ingested Sessions Available</span>
          </CardTitle>
          <CardDescription>
            Ingest a race session first to explore fuel-corrected pace, stint degradation, and
            rolling EWMA anomalies.
          </CardDescription>
        </CardHeader>
        <CardContent>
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
        <AlertDescription className="space-y-3">
          <p>{info.message}</p>
          {info.requestId ? (
            <p className="telemetry-num text-[11px] text-red-200/80">
              Request ID: {info.requestId}
            </p>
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
      {/* Control Bar & Multi-Driver Selector */}
      <Card>
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
              <span>Pace, Strategy & Context-Gating Explorer</span>
            </CardTitle>
            <CardDescription>
              {selectedSession
                ? `${selectedSession.year} ${selectedSession.country_name ?? selectedSession.location ?? "Grand Prix"} - ${selectedSession.session_name} (#${selectedSessionKey})`
                : `Session #${selectedSessionKey}`}
            </CardDescription>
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

            <Button
              variant={showEwma ? "default" : "secondary"}
              size="sm"
              disabled={metric !== "fuel_corrected"}
              onClick={() => setShowEwma((prev) => !prev)}
            >
              {showEwma ? "EWMA On" : "EWMA Off"}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
              Tracked Drivers ({selectedDriverNumbers.length}/{orderedDrivers.length})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => applyPreset("all")}>
                All Tracked
              </Button>
              <Button variant="ghost" size="sm" onClick={() => applyPreset("top4")}>
                Top 4
              </Button>
              <Button variant="ghost" size="sm" onClick={() => applyPreset("focus1")}>
                Focus 1st
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Driver selection">
            {orderedDrivers.map((d) => {
              const isSelected = selectedDriverSet.has(d.driver.driver_number);
              const teamColor = normalizeTeamColor(d.driver.team_colour);
              return (
                <button
                  key={d.driver.driver_number}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggleDriver(d.driver.driver_number)}
                  className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    isSelected
                      ? "border-slate-400 bg-[#1B2434] text-white"
                      : "border-[#243042] bg-[#0D1118] text-slate-400 opacity-65 hover:opacity-100"
                  }`}
                >
                  <span className="h-3.5 w-1 rounded-full" style={{ backgroundColor: teamColor }} />
                  <span className="telemetry-num font-semibold">{d.driver.name_acronym}</span>
                  <span className="telemetry-num text-[10px] text-slate-400">
                    #{d.driver.driver_number}
                  </span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Data quality warning banner */}
      {paceData.warnings.length > 0 ? (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Session Data-Quality Notes</span>
            {paceData.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-1">
            {paceData.warnings.map((code) => {
              const info = describeDataQualityWarning(code);
              return (
                <p key={code} className="text-xs text-amber-100/90">
                  <span className="font-medium text-amber-200">{info.title}:</span>{" "}
                  {info.description}
                </p>
              );
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Context-Gating Efficiency Strip */}
      <ContextGatingStrip
        summary={paceData.gating_summary}
        config={paceData.config}
        activeNaiveCount={gatingMode === "naive" ? visibleNaiveAlarms.length : undefined}
      />

      {/* Race Pace & EWMA Explorer Chart */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <LineChart className="h-4 w-4 text-sky-400" />
              <span>
                Race Pace & EWMA Explorer ({metric === "fuel_corrected" ? "Fuel-Corrected" : "Raw"})
              </span>
            </CardTitle>
            <CardDescription>
              {gatingMode === "gated"
                ? "Clean racing laps with stint pit-stop breaks, EWMA trends, and VSC/SC/Flag overlays"
                : "Naive un-gated view including Lap 1, pit, and VSC spikes with amber markers for suppressed false alarms"}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={gatingMode === "gated" ? "success" : "warning"}>
              {gatingMode === "gated"
                ? "Context Gating Active"
                : `Naive Un-Gated (${visibleNaiveAlarms.length} false alarms highlighted)`}
            </Badge>
            {trackIntervals.length > 0 ? (
              <Badge variant="outline" className="telemetry-num">
                {trackIntervals.length} Track Status Bands
              </Badge>
            ) : null}
          </div>
        </CardHeader>

        <CardContent>
          {selectedDriverNumbers.length === 0 ? (
            <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-12 text-center text-xs text-slate-400">
              Select one or more drivers above to plot lap-by-lap pace and EWMA curves.
            </div>
          ) : (
            <EChartBox
              option={paceChartOption}
              height={400}
              ariaLabel="Race pace and EWMA explorer chart"
            />
          )}
        </CardContent>
      </Card>

      {/* Stint Strategy & Tyre Degradation */}
      <StintStrategyPanel rows={stintRows} totalRaceLaps={totalRaceLaps} />

      {/* Anomaly Inspector */}
      {anomaliesQuery.isError ? (
        <Alert variant="destructive">
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>Anomaly Inspector Unavailable</AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-2">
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
