import { useContext, useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CloudDownload,
  CloudRain,
  Database,
  Flag,
  Gauge,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Thermometer,
  Users,
  Wind,
} from "lucide-react";

import { ApiError, getApiBaseUrl, type DriverInfo } from "@/api/client";
import { useSessionDetail, useSessionPace } from "@/api/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IngestionDrawerContext } from "@/features/ingestion/ingestionDrawerStore";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { TYRE_COMPOUND_PALETTE, normalizeTeamColor } from "@/lib/f1Theme";
import {
  describeDataQualityWarning,
  formatInteger,
  formatNumber,
  formatTempC,
  formatUtcTimestamp,
} from "@/lib/utils";

function SessionHubSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading session overview">
      <Card>
        <CardContent className="space-y-3 py-5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-7 w-96 max-w-full" />
          <div className="flex flex-wrap gap-3 pt-1">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-5 w-28" />
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <Skeleton className="h-4 w-44" />
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-4 w-44" />
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <Skeleton className="h-4 w-52" />
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </CardContent>
      </Card>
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

function sortDrivers(drivers: readonly DriverInfo[]): DriverInfo[] {
  return [...drivers].sort((a, b) => {
    if (a.is_tracked !== b.is_tracked) {
      return a.is_tracked ? -1 : 1;
    }
    return a.driver_number - b.driver_number;
  });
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
  const [driverScope, setDriverScope] = useState<"tracked" | "all">("tracked");

  const sortedDrivers = useMemo(
    () => sortDrivers(detailQuery.data?.drivers ?? []),
    [detailQuery.data?.drivers],
  );

  const visibleDrivers = useMemo(() => {
    if (driverScope === "tracked") {
      return sortedDrivers.filter((d) => d.is_tracked);
    }
    return sortedDrivers;
  }, [driverScope, sortedDrivers]);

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
            <span>No Ingested Race Sessions Found</span>
          </CardTitle>
          <CardDescription>
            PostgreSQL/TimescaleDB is connected, but no OpenF1 race sessions have been ingested yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-slate-300">
            Ingest the 2026 Abu Dhabi Grand Prix baseline from the backend CLI to populate this
            workbench:
          </p>
          <pre className="telemetry-num overflow-x-auto rounded-md border border-[#243042] bg-[#090B0F] p-3 text-xs text-sky-300">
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
  const gating = paceData?.gating_summary ?? null;
  const warnings = paceData?.warnings ?? [];

  const trackCoolingDelta =
    weather && weather.track_temp_max_c !== null && weather.track_temp_min_c !== null
      ? weather.track_temp_max_c - weather.track_temp_min_c
      : null;

  const coverageItems = [
    { key: "laps", label: "Laps", count: coverage.laps, scope: "Tracked drivers" },
    { key: "stints", label: "Stints", count: coverage.stints, scope: "Tracked drivers" },
    { key: "pit_stops", label: "Pit Stops", count: coverage.pit_stops, scope: "Tracked drivers" },
    {
      key: "car_data",
      label: "Telemetry Points",
      count: coverage.car_data,
      scope: "~3.7 Hz hypertable",
    },
    {
      key: "race_control",
      label: "Race Control",
      count: coverage.race_control,
      scope: "Full session",
    },
    { key: "weather", label: "Weather Samples", count: coverage.weather, scope: "Full session" },
  ] as const;

  return (
    <div className="space-y-6">
      {/* Session Header */}
      <Card>
        <CardContent className="flex flex-col gap-4 py-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="uppercase">
                {session.session_type}
              </Badge>
              <Badge variant="secondary" className="telemetry-num">
                Session #{session.session_key}
              </Badge>
              <Badge variant="outline" className="telemetry-num">
                Meeting #{session.meeting_key}
              </Badge>
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
              {session.session_name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  {session.circuit_short_name ?? "Circuit"}
                  {session.location ? ` (${session.location})` : ""}
                </span>
              </span>
              <span className="telemetry-num inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-sky-400" />
                <span>{formatUtcTimestamp(session.date_start)}</span>
              </span>
              <span className="telemetry-num inline-flex items-center gap-1.5">
                <Flag className="h-3.5 w-3.5 text-sky-400" />
                <span>{session.total_laps !== null ? `${session.total_laps} Laps` : "-"}</span>
              </span>
              <span className="telemetry-num inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  {coverage.drivers_tracked} / {coverage.drivers_total} Tracked Drivers
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const).map((compoundKey) => {
              const style = TYRE_COMPOUND_PALETTE[compoundKey];
              return (
                <span
                  key={compoundKey}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold tracking-wider ${style.badgeClass}`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: style.hex }}
                  />
                  {style.label}
                </span>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Data Quality Warnings Banner */}
      {warnings.length > 0 ? (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Data Quality Safeguards Triggered</span>
            {warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="mt-1.5 space-y-1">
            {warnings.map((code) => {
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

      {/* Weather & Data Coverage Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-amber-400" />
                <span>Weather & Thermal Envelope</span>
              </CardTitle>
              <CardDescription>
                Session-wide atmospheric conditions from OpenF1 weather feed
              </CardDescription>
            </div>
            {weather ? (
              <Badge variant={weather.rainfall_detected ? "default" : "secondary"}>
                <CloudRain className="h-3 w-3" />
                {weather.rainfall_detected ? "Rain Detected" : "Dry Track"}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-4">
            {paceQuery.isLoading ? (
              <div className="grid grid-cols-2 gap-3">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : paceQuery.isError ? (
              <Alert variant="info">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Weather summary unavailable</AlertTitle>
                <AlertDescription>
                  Unable to load session pace/weather analytics right now. Table coverage remains
                  available on the right.
                </AlertDescription>
              </Alert>
            ) : weather ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                    <div className="text-[11px] font-medium text-slate-400">
                      Track Temp (Min / Mean / Max)
                    </div>
                    <div className="telemetry-num mt-1.5 text-base font-semibold text-amber-300">
                      {formatTempC(weather.track_temp_mean_c)}
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-slate-400">
                      {formatTempC(weather.track_temp_min_c)} /{" "}
                      {formatTempC(weather.track_temp_max_c)}
                      {trackCoolingDelta !== null
                        ? ` (range ${formatNumber(trackCoolingDelta, 1)}°C)`
                        : ""}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                    <div className="text-[11px] font-medium text-slate-400">
                      Air Temp (Min / Mean / Max)
                    </div>
                    <div className="telemetry-num mt-1.5 text-base font-semibold text-sky-300">
                      {formatTempC(weather.air_temp_mean_c)}
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-slate-400">
                      {formatTempC(weather.air_temp_min_c)} / {formatTempC(weather.air_temp_max_c)}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                    <div className="text-[11px] font-medium text-slate-400">Mean Humidity</div>
                    <div className="telemetry-num mt-1 text-sm font-semibold text-slate-100">
                      {weather.humidity_mean_pct !== null
                        ? `${formatNumber(weather.humidity_mean_pct, 1)}%`
                        : "-"}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#243042] bg-[#0D1118] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                      <Wind className="h-3 w-3 text-slate-400" />
                      <span>Mean Wind & Samples</span>
                    </div>
                    <div className="telemetry-num mt-1 text-sm font-semibold text-slate-100">
                      {weather.wind_speed_mean_ms !== null
                        ? `${formatNumber(weather.wind_speed_mean_ms, 2)} m/s`
                        : "-"}{" "}
                      <span className="text-xs font-normal text-slate-400">
                        ({formatInteger(weather.sample_count)} samples)
                      </span>
                    </div>
                  </div>
                </div>

                {gating ? (
                  <div className="rounded-md border border-[#243042] bg-[#0D1118] px-3.5 py-2.5">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-slate-400">
                      <span>Context-Gating Efficiency Snapshot</span>
                      <span className="text-[10px] tracking-wider text-slate-500 uppercase">
                        Rolling EWMA Z-Score
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded border border-[#1E293B] bg-[#11161F] py-1.5">
                        <div className="text-[10px] text-slate-400">Naive</div>
                        <div className="telemetry-num text-sm font-semibold text-slate-200">
                          {formatInteger(gating.naive_anomaly_count)}
                        </div>
                      </div>
                      <div className="rounded border border-emerald-500/30 bg-emerald-500/10 py-1.5">
                        <div className="text-[10px] text-emerald-300">Suppressed</div>
                        <div className="telemetry-num text-sm font-semibold text-emerald-300">
                          {formatInteger(gating.suppressed_count)}
                        </div>
                      </div>
                      <div className="rounded border border-sky-500/30 bg-sky-500/10 py-1.5">
                        <div className="text-[10px] text-sky-300">Clean Anomalies</div>
                        <div className="telemetry-num text-sm font-semibold text-sky-300">
                          {formatInteger(gating.gated_anomaly_count)}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-4 w-4 text-sky-400" />
                <span>TimescaleDB Data Coverage</span>
              </CardTitle>
              <CardDescription>
                Verified row counts stored across relational tables and car_data hypertable
              </CardDescription>
            </div>
            <Badge variant={coverage.car_data > 0 ? "success" : "warning"}>
              <Gauge className="h-3 w-3" />
              {coverage.car_data > 0 ? "Telemetry Ready" : "No Car Data"}
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {coverageItems.map((item) => (
              <div
                key={item.key}
                className="flex flex-col justify-between rounded-md border border-[#243042] bg-[#0D1118] p-3"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-slate-400">{item.label}</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      item.count > 0 ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                </div>
                <div className="telemetry-num mt-2 text-lg font-semibold text-white">
                  {formatInteger(item.count)}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">{item.scope}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Tracked & Full-Session Drivers Table */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4 text-sky-400" />
              <span>Session Driver Roster</span>
            </CardTitle>
            <CardDescription>
              Driver numbers resolved dynamically from OpenF1 /v1/drivers (zero hardcoded grid
              numbers)
            </CardDescription>
          </div>

          <Tabs
            value={driverScope}
            onValueChange={(val) => {
              if (val === "tracked" || val === "all") {
                setDriverScope(val);
              }
            }}
          >
            <TabsList>
              <TabsTrigger value="tracked">Tracked ({coverage.drivers_tracked})</TabsTrigger>
              <TabsTrigger value="all">All Drivers ({coverage.drivers_total})</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="px-5 py-2.5">No.</th>
                  <th className="px-4 py-2.5">Driver</th>
                  <th className="px-4 py-2.5">Team</th>
                  <th className="px-4 py-2.5">Country</th>
                  <th className="px-5 py-2.5 text-right">Ingestion Scope</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D2738]">
                {visibleDrivers.map((driver) => {
                  const teamColor = normalizeTeamColor(driver.team_colour);
                  return (
                    <tr
                      key={driver.driver_number}
                      className="transition-colors hover:bg-[#161D29]/60"
                    >
                      <td className="telemetry-num px-5 py-2.5 font-semibold text-slate-300">
                        #{driver.driver_number}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-4 w-1 shrink-0 rounded-full"
                            style={{ backgroundColor: teamColor }}
                            aria-hidden="true"
                          />
                          <span className="telemetry-num font-semibold text-white">
                            {driver.name_acronym}
                          </span>
                          <span className="text-slate-300">{driver.full_name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-300">{driver.team_name ?? "-"}</td>
                      <td className="telemetry-num px-4 py-2.5 text-slate-400">
                        {driver.country_code ?? "-"}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        {driver.is_tracked ? (
                          <Badge variant="success">Tracked Telemetry</Badge>
                        ) : (
                          <Badge variant="secondary">Context Only</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
