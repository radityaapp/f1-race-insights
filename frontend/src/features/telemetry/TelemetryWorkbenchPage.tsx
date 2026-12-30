import { useCallback, useContext, useMemo, useRef } from "react";
import type { ECharts } from "echarts";
import {
  ArrowLeftRight,
  CloudDownload,
  Database,
  History,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { ApiError, getDisplayApiTarget, type DriverPace, type EvaluatedLap } from "@/api/client";
import { useSessionPace, useTelemetryCompare } from "@/api/queries";
import { EChartBox } from "@/components/charts/EChartBox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IngestionDrawerContext } from "@/features/ingestion/ingestionDrawerStore";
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
import { normalizeTeamColor } from "@/lib/f1Theme";
import { formatDistanceM, formatInteger, formatLapTime, formatNumber } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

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
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <Skeleton className="h-5 w-72" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      </div>
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
      <div className="space-y-3 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </div>
  );
}

export function TelemetryWorkbenchPage() {
  const { theme } = useTheme();
  const ingestionDrawer = useContext(IngestionDrawerContext);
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
      theme,
    });
  }, [compareQuery.data, sectorBoundaries, theme]);

  const activeStyles = useMemo(() => {
    if (!compareQuery.data) {
      return null;
    }
    return resolveTelemetryTraceStyles(
      compareQuery.data.driver_a,
      compareQuery.data.lap_a,
      compareQuery.data.driver_b,
      compareQuery.data.lap_b,
      theme,
    );
  }, [compareQuery.data, theme]);

  const previewStyles = useMemo(() => {
    if (activeStyles) {
      return activeStyles;
    }
    if (driverAPace && driverBPace && resolvedSelection) {
      return resolveTelemetryTraceStyles(
        driverAPace.driver,
        resolvedSelection.lapA,
        driverBPace.driver,
        resolvedSelection.lapB,
        theme,
      );
    }
    return null;
  }, [activeStyles, driverAPace, driverBPace, resolvedSelection, theme]);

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
            Ingest a race session with car_data telemetry to launch the 5-panel synchronized
            comparison workbench.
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

  if (paceQuery.isError) {
    const info = getErrorCopy(paceQuery.error);
    return (
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>
          Unable to load driver laps for session #{selectedSessionKey} ({info.code})
        </AlertTitle>
        <AlertDescription className="space-y-3 text-[var(--status-danger-body)]">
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

  const colorA =
    previewStyles?.colorA ?? normalizeTeamColor(driverAPace?.driver.team_colour, theme);
  const colorB =
    previewStyles?.colorB ?? normalizeTeamColor(driverBPace?.driver.team_colour, theme);
  const isSectorAnchored = compareQuery.data?.normalization_mode === "sector_anchored";

  return (
    <div className="space-y-4">
      {/* Compact 3-Row Unified Pit-Wall Control Panel */}
      <section
        aria-label="Telemetry Workbench Controls"
        className="rounded-sm border border-[var(--border-hairline)] border-l-[3px] border-l-[#E10600] bg-[var(--bg-surface)]"
      >
        {/* Row 1: Header & Inline Actions */}
        <div className="flex flex-col gap-3 px-5 py-3.5 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              5-Panel Telemetry Workbench
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              {selectedSession
                ? `${selectedSession.year} ${selectedSession.country_name ?? selectedSession.location ?? "Grand Prix"} - ${selectedSession.session_name}`
                : "Race Session"}{" "}
              · Session <span className="telemetry-num">#{selectedSessionKey}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
            <Button
              variant="outline"
              size="sm"
              onClick={handleSwapAB}
              disabled={!resolvedSelection}
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Swap A/B</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSelfPrevCleanLap}
              disabled={!resolvedSelection || !driverAPace}
              title="Compare Driver A's selected lap against their nearest preceding clean lap"
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              <History className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Self Prev Clean Lap</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetZoom}
              disabled={!compareQuery.data}
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[var(--text-muted)]" />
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
                  <TabsTrigger key={pts} value={String(pts)} className="telemetry-num px-2.5 py-1">
                    {pts} pts
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </div>

        {/* Row 2: Hairline-Split Reference Lap A vs Comparison Lap B */}
        {orderedDrivers.length === 0 || !resolvedSelection ? (
          <div className="border-t border-[var(--border-hairline)] px-5 py-4 text-center text-xs text-[var(--text-faint)]">
            No tracked driver laps were found for this session.
          </div>
        ) : (
          <div className="grid divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            {/* Reference Lap A */}
            <div className="flex flex-col gap-2 px-5 py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-4 w-[3px] shrink-0"
                    style={{ backgroundColor: colorA }}
                    aria-hidden="true"
                  />
                  <span className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                    Reference Lap A
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-[var(--text-faint)] uppercase">
                  <span
                    className="inline-block h-[2px] w-4"
                    style={{ backgroundColor: colorA }}
                    aria-hidden="true"
                  />
                  <span>SOLID</span>
                </span>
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
                    className="h-8 w-full rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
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
                    className="telemetry-num h-8 w-full rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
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

            {/* Comparison Lap B */}
            <div className="flex flex-col gap-2 px-5 py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-4 w-[3px] shrink-0"
                    style={{ backgroundColor: colorB }}
                    aria-hidden="true"
                  />
                  <span className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                    Comparison Lap B
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-[var(--text-faint)] uppercase">
                  <span
                    className="inline-block w-4 border-t-2"
                    style={{
                      borderColor: colorB,
                      borderStyle: previewStyles?.lineTypeB === "dashed" ? "dashed" : "solid",
                    }}
                    aria-hidden="true"
                  />
                  <span>
                    {resolvedSelection.driverA === resolvedSelection.driverB
                      ? "SELF DASHED"
                      : previewStyles?.lineTypeB === "dashed"
                        ? "DASHED"
                        : "OVERLAY"}
                  </span>
                </span>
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
                    className="h-8 w-full rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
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
                    className="telemetry-num h-8 w-full rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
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

        {/* Row 3: Integrated Normalization & Active-Aero Metadata Strip */}
        {compareQuery.data && telemetrySummary ? (
          <div className="telemetry-num flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-5 py-2 text-[11px] text-[var(--text-muted)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span
                className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]"
                data-testid="normalization-mode-badge"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isSectorAnchored
                      ? "bg-[var(--status-positive-dot)]"
                      : "bg-[var(--status-warning-dot)]"
                  }`}
                />
                <span>mode: {compareQuery.data.normalization_mode}</span>
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>Ref: {formatDistanceM(compareQuery.data.reference_distance_m, 1)}</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>
                Raw A: {formatDistanceM(compareQuery.data.raw_integrated_distance_a_m, 1)}
                {telemetrySummary.distanceDiscrepancyAPct !== null
                  ? ` (${formatNumber(telemetrySummary.distanceDiscrepancyAPct, 2)}%)`
                  : ""}
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>
                Raw B: {formatDistanceM(compareQuery.data.raw_integrated_distance_b_m, 1)}
                {telemetrySummary.distanceDiscrepancyBPct !== null
                  ? ` (${formatNumber(telemetrySummary.distanceDiscrepancyBPct, 2)}%)`
                  : ""}
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>
                Samples: {formatInteger(compareQuery.data.sample_count_a)} /{" "}
                {formatInteger(compareQuery.data.sample_count_b)}
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>Grid: {formatInteger(compareQuery.data.point_count)} pts</span>
            </div>

            {telemetrySummary.allDrsNull ? (
              <span
                className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]"
                data-testid="drs-null-note"
                title="OpenF1 2026 car_data emits null legacy DRS values under active-aero regulations."
              >
                DRS: null (2026 Active-Aero Schema)
              </span>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Telemetry Comparison Content */}
      {compareQuery.isLoading ? (
        <div
          className="space-y-3 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
          aria-label="Loading aligned telemetry traces"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-52 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : isMissingTelemetryError ? (
        (() => {
          const info = getErrorCopy(compareQuery.error);
          return (
            <Alert variant="warning" data-testid="telemetry-missing-alert">
              <Database className="h-4 w-4" />
              <AlertTitle>Telemetry Trace Unavailable ({info.code})</AlertTitle>
              <AlertDescription className="space-y-2.5 text-[var(--status-warning-body)]">
                <p>{info.message}</p>
                <p className="text-[11px] opacity-85">
                  This lap pair may lack stored car_data samples (for example, if the session was
                  ingested without car_data or a driver retired early). Select another lap or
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
              <AlertDescription className="space-y-3 text-[var(--status-danger-body)]">
                <p>{info.message}</p>
                {info.requestId ? (
                  <p className="telemetry-num text-[11px] opacity-85">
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

          {/* 5-Panel Synchronized Distance Traces Stack */}
          <section
            aria-label="Synchronized Distance Traces"
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                  <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                    /
                  </span>
                  Synchronized Distance Traces
                </h2>
                <span className="text-[var(--border-strong)]" aria-hidden="true">
                  |
                </span>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-[2px] w-3.5"
                      style={{ backgroundColor: activeStyles.colorA }}
                    />
                    <span style={{ color: activeStyles.colorA }}>{activeStyles.labelA}</span>
                  </span>
                  <span className="text-[10px] font-normal text-[var(--text-disabled)]">vs</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block w-3.5 border-t-2"
                      style={{
                        borderColor: activeStyles.colorB,
                        borderStyle: activeStyles.lineTypeB === "dashed" ? "dashed" : "solid",
                      }}
                    />
                    <span style={{ color: activeStyles.colorB }}>{activeStyles.labelB}</span>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--status-positive)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-positive-dot)]" />
                  <span className="telemetry-num">+Delta:</span> {activeStyles.labelA} faster
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--status-warning)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning-dot)]" />
                  <span className="telemetry-num">-Delta:</span> {activeStyles.labelB} faster
                </span>
                <span className="telemetry-num hidden text-[var(--text-faint)] xl:inline">
                  SYNC: {TELEMETRY_SYNC_GROUP}
                </span>
              </div>
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              <div className="px-3 pt-2 pb-1">
                <div className="mb-0.5 flex items-center justify-between px-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <span>
                    <span className="telemetry-num">01 /</span> Cumulative Time Delta (
                    <span className="telemetry-num lowercase">delta_s = B - A</span>)
                  </span>
                  <span className="font-medium">Zero-Crossed Shading</span>
                </div>
                <EChartBox
                  option={panelOptions.deltaOption}
                  height={165}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry delta time chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-3 pt-2 pb-1">
                <div className="mb-0.5 px-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <span className="telemetry-num">02 /</span> Speed Trace (km/h)
                </div>
                <EChartBox
                  option={panelOptions.speedOption}
                  height={225}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry speed trace chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-3 pt-2 pb-1">
                <div className="mb-0.5 px-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <span className="telemetry-num">03 /</span> Throttle Application (%)
                </div>
                <EChartBox
                  option={panelOptions.throttleOption}
                  height={135}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry throttle chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-3 pt-2 pb-1">
                <div className="mb-0.5 px-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <span className="telemetry-num">04 /</span> Brake Activation (Discrete Step)
                </div>
                <EChartBox
                  option={panelOptions.brakeOption}
                  height={120}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry brake step chart"
                  onChartReady={handleChartReady}
                />
              </div>

              <div className="px-3 pt-2 pb-2.5">
                <div className="mb-0.5 px-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <span className="telemetry-num">05 /</span> Gear Selection (
                  <span className="telemetry-num lowercase">n_gear 1-8</span>, Discrete Step &amp;
                  Distance Zoom)
                </div>
                <EChartBox
                  option={panelOptions.gearOption}
                  height={180}
                  group={TELEMETRY_SYNC_GROUP}
                  ariaLabel="Telemetry gear step chart"
                  onChartReady={handleChartReady}
                />
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
