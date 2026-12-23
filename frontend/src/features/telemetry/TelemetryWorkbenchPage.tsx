import { useCallback, useMemo, useRef } from "react";
import type { ECharts } from "echarts";
import {
  ArrowLeftRight,
  Database,
  Gauge,
  History,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { ApiError, getApiBaseUrl, type DriverPace, type EvaluatedLap } from "@/api/client";
import { useSessionPace, useTelemetryCompare } from "@/api/queries";
import { EChartBox } from "@/components/charts/EChartBox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { TelemetryKpiStrip } from "@/features/telemetry/TelemetryKpiStrip";
import {
  TELEMETRY_SYNC_GROUP,
  buildTelemetryPanelOptions,
  computeSectorBoundaries,
  computeTelemetrySummary,
  findPreviousCleanLap,
  resolveTelemetrySelection,
  resolveTelemetryTraceStyles,
} from "@/features/telemetry/telemetryTransforms";
import { formatLapTime } from "@/lib/utils";

const RESOLUTION_OPTIONS = [250, 500, 1000] as const;
type GridResolution = (typeof RESOLUTION_OPTIONS)[number];

function parsePositiveInt(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseResolution(raw: string | null): GridResolution {
  const parsed = parsePositiveInt(raw);
  if (parsed === 250 || parsed === 500 || parsed === 1000) {
    return parsed;
  }
  return 500;
}

function formatLapOptionLabel(lap: EvaluatedLap): string {
  const lapTime = formatLapTime(lap.raw_lap_duration_s);
  const tag = lap.is_anomaly
    ? ` [${lap.anomaly_direction ?? "ANOM"}]`
    : !lap.is_clean
      ? " [GATED]"
      : "";
  return `L${lap.lap_number} - ${lapTime} (${lap.compound})${tag}`;
}

function getErrorCopy(error: unknown): {
  status: number;
  code: string;
  message: string;
  requestId: string | null;
} {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      requestId: error.requestId,
    };
  }
  if (error instanceof Error) {
    return { status: 0, code: "CLIENT_ERROR", message: error.message, requestId: null };
  }
  return {
    status: 0,
    code: "UNKNOWN_ERROR",
    message: "An unexpected error occurred while loading telemetry comparison.",
    requestId: null,
  };
}

function TelemetryWorkbenchSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading telemetry workbench">
      <Card>
        <CardContent className="space-y-3 py-4">
          <Skeleton className="h-5 w-72" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
      <Card>
        <CardContent className="space-y-3 py-4">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-44 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}

export function TelemetryWorkbenchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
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
  const chartInstancesRef = useRef<Set<ECharts>>(new Set());

  const handleChartReady = useCallback((instance: ECharts) => {
    for (const existing of chartInstancesRef.current) {
      if (existing.isDisposed()) {
        chartInstancesRef.current.delete(existing);
      }
    }
    chartInstancesRef.current.add(instance);
  }, []);

  const handleResetZoom = useCallback(() => {
    for (const instance of chartInstancesRef.current) {
      if (!instance.isDisposed()) {
        instance.dispatchAction({
          type: "dataZoom",
          start: 0,
          end: 100,
        });
      }
    }
  }, []);

  const orderedDrivers = useMemo(() => {
    const raw = paceQuery.data?.drivers ?? [];
    return [...raw].sort((a, b) => a.driver.driver_number - b.driver.driver_number);
  }, [paceQuery.data?.drivers]);

  const driverMap = useMemo(() => {
    const map = new Map<number, DriverPace>();
    for (const d of orderedDrivers) {
      map.set(d.driver.driver_number, d);
    }
    return map;
  }, [orderedDrivers]);

  const urlDriverA = parsePositiveInt(searchParams.get("driverA"));
  const urlLapA = parsePositiveInt(searchParams.get("lapA"));
  const urlDriverB = parsePositiveInt(searchParams.get("driverB"));
  const urlLapB = parsePositiveInt(searchParams.get("lapB"));
  const numPoints = parseResolution(searchParams.get("points"));

  const resolvedSelection = useMemo(
    () =>
      resolveTelemetrySelection(orderedDrivers, {
        driverA: urlDriverA,
        lapA: urlLapA,
        driverB: urlDriverB,
        lapB: urlLapB,
      }),
    [orderedDrivers, urlDriverA, urlLapA, urlDriverB, urlLapB],
  );

  const updateTelemetryParams = useCallback(
    (patch: {
      driverA?: number;
      lapA?: number;
      driverB?: number;
      lapB?: number;
      points?: GridResolution;
    }) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (selectedSessionKey !== null) {
            next.set("session", String(selectedSessionKey));
          }
          const finalDriverA = patch.driverA ?? resolvedSelection?.driverA;
          const finalLapA = patch.lapA ?? resolvedSelection?.lapA;
          const finalDriverB = patch.driverB ?? resolvedSelection?.driverB;
          const finalLapB = patch.lapB ?? resolvedSelection?.lapB;
          const finalPoints = patch.points ?? numPoints;

          if (finalDriverA !== undefined) next.set("driverA", String(finalDriverA));
          if (finalLapA !== undefined) next.set("lapA", String(finalLapA));
          if (finalDriverB !== undefined) next.set("driverB", String(finalDriverB));
          if (finalLapB !== undefined) next.set("lapB", String(finalLapB));
          next.set("points", String(finalPoints));
          return next;
        },
        { replace: true },
      );
    },
    [numPoints, resolvedSelection, selectedSessionKey, setSearchParams],
  );

  const compareParams = useMemo(() => {
    if (!resolvedSelection) {
      return null;
    }
    return {
      driver_a: resolvedSelection.driverA,
      lap_a: resolvedSelection.lapA,
      driver_b: resolvedSelection.driverB,
      lap_b: resolvedSelection.lapB,
      num_points: numPoints,
    };
  }, [numPoints, resolvedSelection]);

  const compareQuery = useTelemetryCompare(selectedSessionKey, compareParams);

  const driverAPace = resolvedSelection ? (driverMap.get(resolvedSelection.driverA) ?? null) : null;
  const driverBPace = resolvedSelection ? (driverMap.get(resolvedSelection.driverB) ?? null) : null;

  const lapsA = useMemo(
    () => [...(driverAPace?.laps ?? [])].sort((a, b) => a.lap_number - b.lap_number),
    [driverAPace?.laps],
  );
  const lapsB = useMemo(
    () => [...(driverBPace?.laps ?? [])].sort((a, b) => a.lap_number - b.lap_number),
    [driverBPace?.laps],
  );

  const lapAMetadata = useMemo(() => {
    if (!resolvedSelection) return null;
    return lapsA.find((l) => l.lap_number === resolvedSelection.lapA) ?? null;
  }, [lapsA, resolvedSelection]);

  const telemetrySummary = useMemo(
    () => (compareQuery.data ? computeTelemetrySummary(compareQuery.data) : null),
    [compareQuery.data],
  );

  const sectorBoundaries = useMemo(() => {
    if (!compareQuery.data) {
      return [];
    }
    return computeSectorBoundaries(
      compareQuery.data.points,
      compareQuery.data.reference_distance_m,
      lapAMetadata,
    );
  }, [compareQuery.data, lapAMetadata]);

  const panelOptions = useMemo(() => {
    if (!compareQuery.data) {
      return null;
    }
    return buildTelemetryPanelOptions({
      comparison: compareQuery.data,
      sectorBoundaries,
    });
  }, [compareQuery.data, sectorBoundaries]);

  const activeStyles = useMemo(() => {
    if (!compareQuery.data) {
      return null;
    }
    return resolveTelemetryTraceStyles(
      compareQuery.data.driver_a,
      compareQuery.data.lap_a,
      compareQuery.data.driver_b,
      compareQuery.data.lap_b,
    );
  }, [compareQuery.data]);

  const handleSwapAB = () => {
    if (!resolvedSelection) return;
    updateTelemetryParams({
      driverA: resolvedSelection.driverB,
      lapA: resolvedSelection.lapB,
      driverB: resolvedSelection.driverA,
      lapB: resolvedSelection.lapA,
    });
  };

  const handleSelfPrevCleanLap = () => {
    if (!resolvedSelection || !driverAPace) return;
    const prevLap = findPreviousCleanLap(driverAPace, resolvedSelection.lapA);
    updateTelemetryParams({
      driverA: resolvedSelection.driverA,
      lapA: resolvedSelection.lapA,
      driverB: resolvedSelection.driverA,
      lapB: prevLap,
    });
  };

  if (sessionsLoading || (selectedSessionKey !== null && paceQuery.isLoading)) {
    return <TelemetryWorkbenchSkeleton />;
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
            Ingest a race session with car_data telemetry to launch the 5-panel synchronized
            comparison workbench.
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

  if (paceQuery.isError) {
    const info = getErrorCopy(paceQuery.error);
    return (
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>
          Unable to load driver laps for session #{selectedSessionKey} ({info.code})
        </AlertTitle>
        <AlertDescription className="space-y-3">
          <p>{info.message}</p>
          <Button variant="secondary" size="sm" onClick={() => void paceQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const isMissingTelemetryError =
    compareQuery.isError &&
    compareQuery.error instanceof ApiError &&
    (compareQuery.error.status === 404 || compareQuery.error.status === 422);

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <Card>
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Gauge className="h-4 w-4 text-sky-400" />
              <span>5-Panel Synchronized Telemetry Workbench</span>
            </CardTitle>
            <CardDescription>
              {selectedSession
                ? `${selectedSession.year} ${selectedSession.country_name ?? selectedSession.location ?? "Grand Prix"} - ${selectedSession.session_name} (#${selectedSessionKey})`
                : `Session #${selectedSessionKey}`}{" "}
              | Distance-aligned comparison with synchronized crosshairs & zoom
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleSwapAB}
              disabled={!resolvedSelection}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>Swap A/B</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleSelfPrevCleanLap}
              disabled={!resolvedSelection || !driverAPace}
              title="Compare Driver A's selected lap against their nearest preceding clean lap"
            >
              <History className="h-3.5 w-3.5" />
              <span>Self Prev Clean Lap</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetZoom}
              disabled={!compareQuery.data}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Zoom</span>
            </Button>

            <Tabs
              value={String(numPoints)}
              onValueChange={(val) => {
                const parsed = parseResolution(val);
                updateTelemetryParams({ points: parsed });
              }}
            >
              <TabsList aria-label="Grid resolution selector">
                {RESOLUTION_OPTIONS.map((pts) => (
                  <TabsTrigger key={pts} value={String(pts)} className="telemetry-num">
                    {pts} pts
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </CardHeader>

        <CardContent>
          {orderedDrivers.length === 0 || !resolvedSelection ? (
            <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-5 text-center text-xs text-slate-400">
              No tracked driver laps were found for this session.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {/* Driver A / Lap A Picker */}
              <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                    Reference Lap A (Solid)
                  </span>
                  <Badge variant="outline" className="telemetry-num">
                    Driver A
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="telemetry-driver-a" className="sr-only">
                      Driver A
                    </label>
                    <select
                      id="telemetry-driver-a"
                      aria-label="Driver A"
                      value={String(resolvedSelection.driverA)}
                      onChange={(e) => {
                        const nextDriver = Number.parseInt(e.target.value, 10);
                        const nextPace = driverMap.get(nextDriver);
                        const hasCurrentLap = nextPace?.laps.some(
                          (l) => l.lap_number === resolvedSelection.lapA,
                        );
                        const fallbackLap =
                          nextPace?.laps.find((l) => l.is_clean)?.lap_number ??
                          nextPace?.laps[0]?.lap_number ??
                          resolvedSelection.lapA;
                        updateTelemetryParams({
                          driverA: nextDriver,
                          lapA: hasCurrentLap ? resolvedSelection.lapA : fallbackLap,
                        });
                      }}
                      className="h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    >
                      {orderedDrivers.map((d) => (
                        <option key={d.driver.driver_number} value={String(d.driver.driver_number)}>
                          {d.driver.name_acronym} (#{d.driver.driver_number}) -{" "}
                          {d.driver.team_name ?? "Team"}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="telemetry-lap-a" className="sr-only">
                      Lap A
                    </label>
                    <select
                      id="telemetry-lap-a"
                      aria-label="Lap A"
                      value={String(resolvedSelection.lapA)}
                      onChange={(e) => {
                        const nextLap = Number.parseInt(e.target.value, 10);
                        if (Number.isInteger(nextLap)) {
                          updateTelemetryParams({ lapA: nextLap });
                        }
                      }}
                      className="telemetry-num h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    >
                      {lapsA.map((lap) => (
                        <option key={lap.lap_number} value={String(lap.lap_number)}>
                          {formatLapOptionLabel(lap)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Driver B / Lap B Picker */}
              <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                    Comparison Lap B (
                    {resolvedSelection.driverA === resolvedSelection.driverB
                      ? "Self Dashed"
                      : "Overlay"}
                    )
                  </span>
                  <Badge variant="outline" className="telemetry-num">
                    Driver B
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="telemetry-driver-b" className="sr-only">
                      Driver B
                    </label>
                    <select
                      id="telemetry-driver-b"
                      aria-label="Driver B"
                      value={String(resolvedSelection.driverB)}
                      onChange={(e) => {
                        const nextDriver = Number.parseInt(e.target.value, 10);
                        const nextPace = driverMap.get(nextDriver);
                        const hasCurrentLap = nextPace?.laps.some(
                          (l) => l.lap_number === resolvedSelection.lapB,
                        );
                        const fallbackLap =
                          nextPace?.laps.find((l) => l.is_clean)?.lap_number ??
                          nextPace?.laps[0]?.lap_number ??
                          resolvedSelection.lapB;
                        updateTelemetryParams({
                          driverB: nextDriver,
                          lapB: hasCurrentLap ? resolvedSelection.lapB : fallbackLap,
                        });
                      }}
                      className="h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    >
                      {orderedDrivers.map((d) => (
                        <option key={d.driver.driver_number} value={String(d.driver.driver_number)}>
                          {d.driver.name_acronym} (#{d.driver.driver_number}) -{" "}
                          {d.driver.team_name ?? "Team"}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="telemetry-lap-b" className="sr-only">
                      Lap B
                    </label>
                    <select
                      id="telemetry-lap-b"
                      aria-label="Lap B"
                      value={String(resolvedSelection.lapB)}
                      onChange={(e) => {
                        const nextLap = Number.parseInt(e.target.value, 10);
                        if (Number.isInteger(nextLap)) {
                          updateTelemetryParams({ lapB: nextLap });
                        }
                      }}
                      className="telemetry-num h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    >
                      {lapsB.map((lap) => (
                        <option key={lap.lap_number} value={String(lap.lap_number)}>
                          {formatLapOptionLabel(lap)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Telemetry Comparison Content */}
      {compareQuery.isLoading ? (
        <Card>
          <CardContent className="space-y-3 py-5" aria-label="Loading aligned telemetry traces">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-36 w-full" />
          </CardContent>
        </Card>
      ) : isMissingTelemetryError ? (
        (() => {
          const info = getErrorCopy(compareQuery.error);
          return (
            <Alert variant="warning" data-testid="telemetry-missing-alert">
              <Database className="h-4 w-4" />
              <AlertTitle>Telemetry Trace Unavailable ({info.code})</AlertTitle>
              <AlertDescription className="space-y-2.5">
                <p>{info.message}</p>
                <p className="text-[11px] text-amber-200/80">
                  This lap pair may lack stored car_data samples (for example, if the session was
                  ingested with --no-car-data or a driver retired early). Select another lap or
                  re-ingest with car_data enabled.
                </p>
                <Button variant="secondary" size="sm" onClick={() => void compareQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Telemetry Fetch
                </Button>
              </AlertDescription>
            </Alert>
          );
        })()
      ) : compareQuery.isError ? (
        (() => {
          const info = getErrorCopy(compareQuery.error);
          return (
            <Alert variant="destructive" data-testid="telemetry-error-alert">
              <ShieldAlert className="h-4 w-4" />
              <AlertTitle>Failed to load telemetry comparison ({info.code})</AlertTitle>
              <AlertDescription className="space-y-3">
                <p>{info.message}</p>
                {info.requestId ? (
                  <p className="telemetry-num text-[11px] text-red-200/80">
                    Request ID: {info.requestId}
                  </p>
                ) : null}
                <Button variant="secondary" size="sm" onClick={() => void compareQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Telemetry Fetch
                </Button>
              </AlertDescription>
            </Alert>
          );
        })()
      ) : compareQuery.data && telemetrySummary && panelOptions && activeStyles ? (
        <>
          <TelemetryKpiStrip comparison={compareQuery.data} summary={telemetrySummary} />

          {/* 5-Panel Synchronized Chart Stack */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-sm">
                  Synchronized Distance Traces:{" "}
                  <span style={{ color: activeStyles.colorA }}>{activeStyles.labelA}</span> vs{" "}
                  <span style={{ color: activeStyles.colorB }}>{activeStyles.labelB}</span>
                </CardTitle>
                <CardDescription>
                  Hover any panel for synchronized crosshair inspection; scroll or drag the bottom
                  slider to zoom corner phases
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  +Delta: {activeStyles.labelA} faster
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-300">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  -Delta: {activeStyles.labelB} faster
                </span>
              </div>
            </CardHeader>

            <CardContent className="divide-y divide-[#1D2738] p-0">
              <div className="px-4 pt-3 pb-2">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
                  <span>1. Cumulative Time Delta (delta_s = B - A)</span>
                  <span className="telemetry-num text-slate-500">
                    Sync Group: {TELEMETRY_SYNC_GROUP}
                  </span>
                </div>
                <EChartBox
                  option={panelOptions.deltaOption}
                  height={170}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry delta time chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-4 py-2">
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  2. Speed Trace (km/h)
                </div>
                <EChartBox
                  option={panelOptions.speedOption}
                  height={230}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry speed trace chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-4 py-2">
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  3. Throttle Application (%)
                </div>
                <EChartBox
                  option={panelOptions.throttleOption}
                  height={145}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry throttle chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-4 py-2">
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  4. Brake Activation (Discrete Step)
                </div>
                <EChartBox
                  option={panelOptions.brakeOption}
                  height={130}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry brake step chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-4 pt-2 pb-4">
                <div className="mb-1 text-[11px] font-medium text-slate-400">
                  5. Gear Selection (n_gear 1-8, Discrete Step & Distance Zoom)
                </div>
                <EChartBox
                  option={panelOptions.gearOption}
                  height={185}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry gear step chart"
                  onChartReady={handleChartReady}
                />
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
