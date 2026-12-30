import { useContext, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CloudDownload,
  Database,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { Link } from "react-router-dom";

import { ApiError, getDisplayApiTarget } from "@/api/client";
import { useSessionAnomalies, useSessionDetail, useSessionPace } from "@/api/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IngestionDrawerContext } from "@/features/ingestion/ingestionDrawerStore";
import {
  buildTimingTowerRows,
  selectTopCriticalAnomalies,
  sortSessionRosterDrivers,
} from "@/features/sessions/overviewTransforms";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { HERO_CIRCUIT_ALT, HERO_CIRCUIT_IMAGE_URL } from "@/lib/assets";
import { normalizeTeamColor } from "@/lib/f1Theme";
import {
  describeDataQualityWarning,
  formatDegradationSlope,
  formatInteger,
  formatLapTime,
  formatNumber,
  formatSignedDelta,
  formatTempC,
  formatUtcTimestamp,
  formatZScore,
} from "@/lib/utils";

function SessionHubSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading session overview">
      <div className="rounded-sm border border-[#222227] bg-[#111114] p-7">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="mt-3 h-9 w-96 max-w-full" />
        <Skeleton className="mt-3 h-4 w-72 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <div className="rounded-sm border border-[#222227] bg-[#111114] p-5">
            <Skeleton className="h-4 w-52" />
            <div className="mt-4 space-y-2.5">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          </div>
          <div className="rounded-sm border border-[#222227] bg-[#111114] p-5">
            <Skeleton className="h-4 w-60" />
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          </div>
        </div>
        <div className="space-y-6 lg:col-span-4">
          <div className="rounded-sm border border-[#222227] bg-[#111114] p-5">
            <Skeleton className="h-4 w-44" />
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          </div>
          <div className="rounded-sm border border-[#222227] bg-[#111114] p-5">
            <Skeleton className="h-4 w-48" />
            <div className="mt-4 space-y-2.5">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function getErrorCopy(error: unknown): { code: string; message: string; requestId: string | null } {
  if (error instanceof ApiError) {
    return {
      code: error.code,
      message: error.message,
      requestId: error.requestId,
    };
  }
  if (error instanceof Error) {
    return {
      code: "CLIENT_ERROR",
      message: error.message,
      requestId: null,
    };
  }
  return {
    code: "UNKNOWN_ERROR",
    message: "An unexpected error occurred while loading session data.",
    requestId: null,
  };
}

function SectionHeading({
  title,
  meta,
}: {
  readonly title: string;
  readonly meta?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222227] px-5 py-3">
      <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[#A1A1AA] uppercase">
        <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
          /
        </span>
        {title}
      </h2>
      {meta ? <div className="flex items-center gap-2">{meta}</div> : null}
    </div>
  );
}

export function SessionHubPage() {
  const ingestionDrawer = useContext(IngestionDrawerContext);
  const {
    sessions,
    selectedSessionKey,
    isLoading: sessionsLoading,
    isError: sessionsError,
    error: sessionsErrorObj,
    refetch: refetchSessions,
  } = useSessionSelection();

  const detailQuery = useSessionDetail(selectedSessionKey);
  const paceQuery = useSessionPace(selectedSessionKey);
  const anomaliesQuery = useSessionAnomalies(selectedSessionKey);
  const [driverScope, setDriverScope] = useState<"tracked" | "all">("tracked");

  const sortedRoster = useMemo(
    () => sortSessionRosterDrivers(detailQuery.data?.drivers ?? []),
    [detailQuery.data?.drivers],
  );

  const visibleRoster = useMemo(() => {
    if (driverScope === "tracked") {
      return sortedRoster.filter((d) => d.is_tracked);
    }
    return sortedRoster;
  }, [driverScope, sortedRoster]);

  const timingTowerRows = useMemo(
    () => buildTimingTowerRows(paceQuery.data?.drivers ?? []),
    [paceQuery.data?.drivers],
  );

  const criticalAnomalies = useMemo(
    () =>
      selectTopCriticalAnomalies(
        anomaliesQuery.data?.anomalies ?? [],
        detailQuery.data?.drivers ?? [],
        4,
      ),
    [anomaliesQuery.data?.anomalies, detailQuery.data?.drivers],
  );

  if (sessionsLoading || (selectedSessionKey !== null && detailQuery.isLoading)) {
    return <SessionHubSkeleton />;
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
            <span>No Ingested Race Sessions Found</span>
          </CardTitle>
          <CardDescription>
            Database is ready, but no OpenF1 race sessions are available yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-[#A1A1AA]">
            Launch an async ingestion job directly from the workbench or load the 2026 Abu Dhabi GP
            baseline via CLI:
          </p>
          <pre className="telemetry-num overflow-x-auto rounded-sm border border-[#222227] bg-[#09090B] p-3 text-xs text-[#F4F4F5]">
            python -m app.cli ingest --year 2026 --country &quot;United Arab Emirates&quot;
            --session Race
          </pre>
          <div className="flex flex-wrap gap-2">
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
          </div>
        </CardContent>
      </Card>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    const info = getErrorCopy(detailQuery.error);
    return (
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>
          Failed to load session #{selectedSessionKey} ({info.code})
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
              void detailQuery.refetch();
              void paceQuery.refetch();
              void anomaliesQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Session Fetch
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const { session, coverage } = detailQuery.data;
  const paceData = paceQuery.data;
  const weather = paceData?.weather_summary ?? null;
  const gating = paceData?.gating_summary ?? anomaliesQuery.data?.gating_summary ?? null;
  const warnings = Array.from(
    new Set([...(paceData?.warnings ?? []), ...(anomaliesQuery.data?.warnings ?? [])]),
  );

  const trackCoolingDelta =
    weather && weather.track_temp_max_c !== null && weather.track_temp_min_c !== null
      ? weather.track_temp_max_c - weather.track_temp_min_c
      : null;

  const suppressedPct =
    gating && gating.naive_anomaly_count > 0
      ? (gating.suppressed_count / gating.naive_anomaly_count) * 100
      : null;

  const trackConditionLabel = weather ? (weather.rainfall_detected ? "Wet" : "Dry") : "Pending";

  const healthMetrics = [
    { key: "laps", label: "Laps", count: coverage.laps },
    { key: "car_data", label: "Telemetry Points", count: coverage.car_data },
    { key: "race_control", label: "Race Control", count: coverage.race_control },
    { key: "weather", label: "Weather Samples", count: coverage.weather },
    { key: "stints", label: "Stints", count: coverage.stints },
    { key: "pit_stops", label: "Pit Stops", count: coverage.pit_stops },
  ] as const;

  return (
    <div className="space-y-6">
      {/* 1. Full-Width Session Hero Circuit Banner */}
      <section
        aria-label="Session Hero Banner"
        className="relative overflow-hidden rounded-sm border border-[#222227] border-l-[3px] border-l-[#E10600] bg-[#09090B]"
      >
        <img
          src={HERO_CIRCUIT_IMAGE_URL}
          alt={HERO_CIRCUIT_ALT}
          className="pitwall-hero-image pointer-events-none absolute inset-0 h-full w-full object-[center_62%]"
        />
        <div
          className="pitwall-hero-mask pointer-events-none absolute inset-0"
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col gap-5 px-6 py-7 sm:px-8 sm:py-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold tracking-[0.1em] text-[#A1A1AA] uppercase">
              <span className="text-[#E10600]">{session.session_type}</span>
              <span className="text-[#3F3F46]" aria-hidden="true">
                |
              </span>
              <span className="telemetry-num font-medium">SESSION #{session.session_key}</span>
              <span className="text-[#3F3F46]" aria-hidden="true">
                |
              </span>
              <span className="telemetry-num font-medium">
                {formatUtcTimestamp(session.date_start)}
              </span>
            </div>

            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#F4F4F5] sm:text-3xl">
              {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
              {session.session_name}
            </h1>

            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#D4D4D8]">
              <span>{session.circuit_short_name ?? session.location ?? "Circuit"}</span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span>{session.total_laps !== null ? `${session.total_laps} Laps` : "-"}</span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span>
                {coverage.drivers_tracked}/{coverage.drivers_total} Tracked Drivers
              </span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span>{trackConditionLabel}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-[#2E2E35] bg-[#09090B]/80 text-[#F4F4F5] hover:border-[#52525B] hover:bg-[#18181C]"
            >
              <Link to={`/pace?session=${session.session_key}`}>
                <span>Pace Explorer</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-[#A1A1AA]" />
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-[#2E2E35] bg-[#09090B]/80 text-[#F4F4F5] hover:border-[#52525B] hover:bg-[#18181C]"
            >
              <Link to={`/telemetry?session=${session.session_key}`}>
                <span>Telemetry Workbench</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-[#E10600]" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* 2. Asymmetric 12-Column Pit-Wall Workspace Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column (8 cols): Race Pace Timing Tower + Context-Gating Efficiency */}
        <div className="space-y-6 lg:col-span-8">
          {/* Race Pace Timing Tower */}
          <section
            aria-label="Race Pace Timing Tower"
            className="rounded-sm border border-[#222227] bg-[#111114]"
          >
            <SectionHeading
              title="RACE PACE TIMING TOWER"
              meta={
                <>
                  <span className="text-[10px] font-medium tracking-wider text-[#71717A] uppercase">
                    FUEL-CORRECTED · <span className="telemetry-num">{timingTowerRows.length}</span>{" "}
                    DRIVERS
                  </span>
                  <Link
                    to={`/pace?session=${session.session_key}`}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-wider text-[#A1A1AA] uppercase transition-colors hover:text-[#F4F4F5]"
                  >
                    <span>Full Analysis</span>
                    <ArrowUpRight className="h-3 w-3 text-[#E10600]" />
                  </Link>
                </>
              }
            />

            {paceQuery.isLoading ? (
              <div className="space-y-2 p-5" aria-label="Loading race pace timing tower">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : paceQuery.isError ? (
              <div className="p-5">
                <Alert variant="info">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Race Pace Timing Tower Unavailable</AlertTitle>
                  <AlertDescription className="space-y-2">
                    <p>Pace analytics could not be computed for this session right now.</p>
                    <Button variant="secondary" size="sm" onClick={() => void paceQuery.refetch()}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry Pace
                    </Button>
                  </AlertDescription>
                </Alert>
              </div>
            ) : timingTowerRows.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#71717A]">
                No evaluated race pace laps stored for this session yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#222227] bg-[#0D0D10] text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                      <th className="px-4 py-2.5">Pos</th>
                      <th className="px-3 py-2.5">Driver</th>
                      <th className="hidden px-3 py-2.5 sm:table-cell">Team</th>
                      <th className="px-3 py-2.5 text-right">Best Lap (FC)</th>
                      <th className="px-3 py-2.5 text-right">Degradation</th>
                      <th className="px-3 py-2.5">Stints</th>
                      <th className="px-3 py-2.5 text-right">Anom</th>
                      <th className="px-4 py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222227]">
                    {timingTowerRows.map((row) => (
                      <tr
                        key={row.driverNumber}
                        className="transition-colors hover:bg-[#18181C]/80"
                      >
                        <td className="telemetry-num px-4 py-2.5 font-semibold text-[#A1A1AA]">
                          <span className={row.position === 1 ? "text-[#F4F4F5]" : undefined}>
                            P{row.position}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="h-5 w-[3px] shrink-0"
                              style={{ backgroundColor: row.teamColor }}
                              aria-hidden="true"
                            />
                            <span className="font-display text-xs font-bold tracking-wide text-[#F4F4F5] uppercase">
                              {row.nameAcronym}
                            </span>
                            <span className="telemetry-num text-[11px] text-[#71717A]">
                              #{row.driverNumber}
                            </span>
                          </div>
                        </td>
                        <td className="hidden px-3 py-2.5 text-[#A1A1AA] sm:table-cell">
                          {row.teamName}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right">
                          <div className="font-semibold text-[#F4F4F5]">
                            {formatLapTime(row.bestFuelCorrectedS)}
                          </div>
                          {row.meanFuelCorrectedS !== null ? (
                            <div className="text-[10px] text-[#71717A]">
                              Mean {formatLapTime(row.meanFuelCorrectedS)}
                            </div>
                          ) : null}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right">
                          <span
                            className={
                              row.degradationSlopeSPerLap === null
                                ? "text-[#71717A]"
                                : row.degradationSlopeSPerLap > 0.14
                                  ? "text-amber-300"
                                  : "text-[#D4D4D8]"
                            }
                          >
                            {formatDegradationSlope(row.degradationSlopeSPerLap)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1">
                            {row.stints.length > 0 ? (
                              row.stints.map((stint) => (
                                <span
                                  key={stint.stintNumber}
                                  title={`Stint ${stint.stintNumber}: ${stint.style.label} (L${stint.lapStart}-L${stint.lapEnd})`}
                                  className="telemetry-num inline-flex h-5 w-5 items-center justify-center rounded-sm border border-[#2E2E35] bg-[#09090B] text-[10px] font-semibold"
                                  style={{ color: stint.style.hex }}
                                >
                                  {stint.style.shortCode}
                                </span>
                              ))
                            ) : (
                              <span className="telemetry-num text-[#71717A]">-</span>
                            )}
                          </div>
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right font-medium text-[#F4F4F5]">
                          {formatInteger(row.anomalyCount)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {row.isLikelyDnf ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                              LIKELY DNF
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-[#A1A1AA] uppercase">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              ACTIVE
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Context-Gating Efficiency Strip */}
          <section
            aria-label="Context-Gating Efficiency"
            className="rounded-sm border border-[#222227] bg-[#111114]"
          >
            <SectionHeading
              title="CONTEXT-GATING EFFICIENCY (VARIANCE UNMASKING)"
              meta={
                <span className="text-[10px] font-medium tracking-wider text-[#71717A] uppercase">
                  ROLLING EWMA Z-SCORE
                </span>
              }
            />

            {paceQuery.isLoading && !gating ? (
              <div className="grid gap-3 p-5 sm:grid-cols-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : gating ? (
              <>
                <div className="grid divide-y divide-[#222227] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="border-t-2 border-t-[#3F3F46] px-5 py-4">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                      Naive Anomalies
                    </div>
                    <div className="telemetry-num mt-1.5 text-2xl font-semibold text-[#F4F4F5]">
                      {formatInteger(gating.naive_anomaly_count)}
                    </div>
                    <div className="mt-1 text-[11px] text-[#71717A]">Unfiltered lap stream</div>
                  </div>

                  <div className="border-t-2 border-t-[#E10600] px-5 py-4">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                      Suppressed False Alarms
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2">
                      <span className="telemetry-num text-2xl font-semibold text-[#F4F4F5]">
                        {formatInteger(gating.suppressed_count)}
                      </span>
                      {suppressedPct !== null ? (
                        <span className="telemetry-num text-xs font-medium text-[#E10600]">
                          {formatNumber(suppressedPct, 1)}% of naive
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-[11px] text-[#71717A]">VSC, pit, and Lap 1 gated</div>
                  </div>

                  <div className="border-t-2 border-t-[#F4F4F5] px-5 py-4">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                      Gated Clean Anomalies
                    </div>
                    <div className="telemetry-num mt-1.5 text-2xl font-semibold text-[#F4F4F5]">
                      {formatInteger(gating.gated_anomaly_count)}
                    </div>
                    <div className="mt-1 text-[11px] text-[#71717A]">
                      Clean-air excursions unmasked
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#222227] bg-[#0D0D10] px-5 py-2.5 text-[11px] text-[#A1A1AA]">
                  Variance unmasking: excluding pit, VSC, and Lap 1 spikes tightens rolling baseline
                  variance so genuine clean-air pace excursions stand out cleanly.
                </div>
              </>
            ) : (
              <div className="px-5 py-6 text-xs text-[#71717A]">
                Context-gating summary is unavailable for this session.
              </div>
            )}
          </section>
        </div>

        {/* Right Column (4 cols): Weather Envelope, Critical Anomaly Spotter, DB Health Strip */}
        <div className="space-y-6 lg:col-span-4">
          {/* Session Environment & Weather Envelope */}
          <section
            aria-label="Session Environment"
            className="rounded-sm border border-[#222227] bg-[#111114]"
          >
            <SectionHeading
              title="SESSION ENVIRONMENT"
              meta={
                weather ? (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.08em] text-[#A1A1AA] uppercase">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        weather.rainfall_detected ? "bg-sky-400" : "bg-emerald-400"
                      }`}
                    />
                    {weather.rainfall_detected ? "WET TRACK" : "DRY TRACK"}
                  </span>
                ) : null
              }
            />

            {paceQuery.isLoading ? (
              <div className="grid grid-cols-2 gap-3 p-4">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : weather ? (
              <div className="grid grid-cols-2 divide-x divide-y divide-[#222227]">
                <div className="p-4">
                  <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                    Track Temp
                  </div>
                  <div className="telemetry-num mt-1 text-lg font-semibold text-[#F4F4F5]">
                    {formatTempC(weather.track_temp_mean_c)}
                  </div>
                  <div className="telemetry-num mt-0.5 text-[11px] text-[#71717A]">
                    {formatTempC(weather.track_temp_min_c)} /{" "}
                    {formatTempC(weather.track_temp_max_c)}
                    {trackCoolingDelta !== null ? ` (${formatNumber(trackCoolingDelta, 1)}°C)` : ""}
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                    Air Temp
                  </div>
                  <div className="telemetry-num mt-1 text-lg font-semibold text-[#F4F4F5]">
                    {formatTempC(weather.air_temp_mean_c)}
                  </div>
                  <div className="telemetry-num mt-0.5 text-[11px] text-[#71717A]">
                    {formatTempC(weather.air_temp_min_c)} / {formatTempC(weather.air_temp_max_c)}
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                    Humidity
                  </div>
                  <div className="telemetry-num mt-1 text-sm font-semibold text-[#F4F4F5]">
                    {weather.humidity_mean_pct !== null
                      ? `${formatNumber(weather.humidity_mean_pct, 1)}%`
                      : "-"}
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                    Wind Speed
                  </div>
                  <div className="telemetry-num mt-1 text-sm font-semibold text-[#F4F4F5]">
                    {weather.wind_speed_mean_ms !== null
                      ? `${formatNumber(weather.wind_speed_mean_ms, 2)} m/s`
                      : "-"}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#71717A]">
                    <span className="telemetry-num">{formatInteger(weather.sample_count)}</span>{" "}
                    samples
                  </div>
                </div>
              </div>
            ) : (
              <div className="px-5 py-6 text-xs text-[#71717A]">
                Weather envelope unavailable for this session.
              </div>
            )}

            {warnings.length > 0 ? (
              <div className="border-t border-[#222227] p-4">
                <Alert variant="warning">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle className="flex flex-wrap items-center gap-1.5">
                    <span>Data Quality Safeguards</span>
                    {warnings.map((code) => (
                      <Badge key={code} variant="warning" className="telemetry-num text-[10px]">
                        {code}
                      </Badge>
                    ))}
                  </AlertTitle>
                  <AlertDescription className="space-y-1 text-[11px] text-amber-100/85">
                    {warnings.map((code) => {
                      const info = describeDataQualityWarning(code);
                      return (
                        <p key={code}>
                          <span className="font-medium text-amber-200">{info.title}:</span>{" "}
                          {info.description}
                        </p>
                      );
                    })}
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
          </section>

          {/* Critical Anomaly Spotter */}
          <section
            aria-label="Critical Anomaly Spotter"
            className="rounded-sm border border-[#222227] bg-[#111114]"
          >
            <SectionHeading
              title="CRITICAL ANOMALY SPOTTER"
              meta={
                <span className="text-[10px] font-medium tracking-wider text-[#71717A] uppercase">
                  TOP |Z-SCORE|
                </span>
              }
            />

            {anomaliesQuery.isLoading ? (
              <div className="space-y-2.5 p-4" aria-label="Loading critical anomalies">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : anomaliesQuery.isError ? (
              <div className="p-4">
                <Alert variant="info">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Anomaly Spotter Unavailable</AlertTitle>
                  <AlertDescription>
                    Unable to load rolling Z-score anomalies for this session.
                  </AlertDescription>
                </Alert>
              </div>
            ) : criticalAnomalies.length === 0 ? (
              <div className="px-5 py-6 text-xs text-[#71717A]">
                No clean-air pace anomalies exceeded the rolling Z-score threshold.
              </div>
            ) : (
              <div className="divide-y divide-[#222227]">
                {criticalAnomalies.map(({ record, teamColor, compoundStyle }) => {
                  const isSlow = record.direction === "SLOW";
                  return (
                    <div
                      key={`${record.driver_number}-${record.lap_number}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181C]/70"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="h-9 w-[3px] shrink-0"
                          style={{ backgroundColor: teamColor }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display text-xs font-bold tracking-wide text-[#F4F4F5] uppercase">
                              {record.name_acronym}
                            </span>
                            <span className="telemetry-num text-xs font-semibold text-[#D4D4D8]">
                              L{record.lap_number}
                            </span>
                            <span
                              className={`rounded-sm border px-1.5 py-0.2 text-[10px] font-semibold uppercase ${
                                isSlow
                                  ? "border-[#E10600]/45 bg-[#E10600]/12 text-[#FF6B66]"
                                  : "border-sky-500/40 bg-sky-500/10 text-sky-300"
                              }`}
                            >
                              {record.direction}
                            </span>
                            <span
                              className="text-[10px] font-semibold uppercase"
                              style={{ color: compoundStyle.hex }}
                            >
                              {compoundStyle.label}
                            </span>
                          </div>
                          <div className="telemetry-num flex flex-wrap items-center gap-x-2.5 text-[11px] text-[#A1A1AA]">
                            <span
                              className={
                                isSlow
                                  ? "font-semibold text-[#FF6B66]"
                                  : "font-semibold text-sky-300"
                              }
                            >
                              z={formatZScore(record.z_score)}
                            </span>
                            <span>{formatLapTime(record.raw_lap_duration_s)}</span>
                            <span className="text-[#71717A]">
                              {formatSignedDelta(record.ewma_residual_s)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 border-[#2E2E35] bg-[#09090B] px-2 text-[10px] tracking-wide text-[#F4F4F5] hover:border-[#E10600]/70 hover:bg-[#18181C]"
                      >
                        <Link
                          to={`/telemetry?session=${session.session_key}&driverA=${record.driver_number}&lapA=${record.lap_number}`}
                        >
                          <span>Inspect Telemetry</span>
                          <ArrowUpRight className="h-3 w-3 text-[#E10600]" />
                        </Link>
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Compact TimescaleDB Data Health Strip */}
          <section
            aria-label="TimescaleDB Data Health"
            className="rounded-sm border border-[#222227] bg-[#111114]"
          >
            <SectionHeading
              title="TIMESCALEDB DATA HEALTH"
              meta={
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.06em] text-[#A1A1AA] uppercase">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      coverage.car_data > 0 ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  {coverage.car_data > 0 ? "TELEMETRY READY" : "NO CAR DATA"}
                </span>
              }
            />
            <div className="grid grid-cols-2 divide-x divide-y divide-[#222227]">
              {healthMetrics.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-[#A1A1AA]">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        item.count > 0 ? "bg-emerald-400" : "bg-amber-400"
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  <span className="telemetry-num text-xs font-semibold text-[#F4F4F5]">
                    {formatInteger(item.count)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* 3. Compact Session Driver Roster */}
      <section
        aria-label="Session Driver Roster"
        className="rounded-sm border border-[#222227] bg-[#111114]"
      >
        <SectionHeading
          title="SESSION DRIVER ROSTER"
          meta={
            <Tabs
              value={driverScope}
              onValueChange={(val) => {
                if (val === "tracked" || val === "all") {
                  setDriverScope(val);
                }
              }}
            >
              <TabsList>
                <TabsTrigger value="tracked" className="text-[11px]">
                  Tracked (<span className="telemetry-num">{coverage.drivers_tracked}</span>)
                </TabsTrigger>
                <TabsTrigger value="all" className="text-[11px]">
                  All Drivers (<span className="telemetry-num">{coverage.drivers_total}</span>)
                </TabsTrigger>
              </TabsList>
            </Tabs>
          }
        />

        <div className="overflow-hidden">
          <div className="-mr-px -mb-px grid bg-[#111114] sm:grid-cols-2 lg:grid-cols-4">
            {visibleRoster.map((driver) => {
              const teamColor = normalizeTeamColor(driver.team_colour);
              return (
                <div
                  key={driver.driver_number}
                  className="flex items-center justify-between gap-2.5 border-r border-b border-[#222227] bg-[#111114] px-4 py-3 transition-colors hover:bg-[#18181C]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-8 w-[3px] shrink-0"
                      style={{ backgroundColor: teamColor }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-xs font-bold tracking-wide text-[#F4F4F5] uppercase">
                          {driver.name_acronym}
                        </span>
                        <span className="telemetry-num text-[11px] text-[#71717A]">
                          #{driver.driver_number}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-[#A1A1AA]">{driver.full_name}</div>
                      <div className="truncate text-[10px] text-[#71717A]">
                        {driver.team_name ?? "-"}
                      </div>
                    </div>
                  </div>

                  {driver.is_tracked ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium tracking-wider text-[#A1A1AA] uppercase">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Tracked
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10px] tracking-wider text-[#71717A] uppercase">
                      Context Only
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
