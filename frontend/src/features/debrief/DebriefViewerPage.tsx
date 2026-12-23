import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CloudDownload,
  CloudRain,
  Copy,
  Database,
  Download,
  FileCode2,
  FileJson,
  FileText,
  Flag,
  Gauge,
  RefreshCw,
  ShieldAlert,
  Thermometer,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import { ApiError, fetchSessionDebriefMarkdown, getDisplayApiTarget } from "@/api/client";
import { useSessionDebriefJson, useSessionDebriefMarkdown } from "@/api/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIngestionDrawer } from "@/features/ingestion/ingestionDrawerStore";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { getTyreCompoundStyle, normalizeTeamColor } from "@/lib/f1Theme";
import {
  describeDataQualityWarning,
  formatDegradationSlope,
  formatDistanceM,
  formatInteger,
  formatLapTime,
  formatNumber,
  formatSignedDelta,
  formatSpeedKph,
  formatTempC,
  formatUtcTimeOnly,
  formatUtcTimestamp,
  formatZScore,
} from "@/lib/utils";

type DebriefViewMode = "structured" | "markdown";

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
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
    message: "An unexpected error occurred while loading the race debrief.",
    requestId: null,
  };
}

function DebriefSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading race debrief">
      <Card>
        <CardContent className="space-y-3 py-5">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-7 w-96 max-w-full" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-8 w-28" />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <Skeleton className="h-4 w-48" />
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}

export function DebriefViewerPage() {
  const navigate = useNavigate();
  const { openDrawer } = useIngestionDrawer();
  const {
    sessions,
    selectedSessionKey,
    isLoading: sessionsLoading,
    isError: sessionsError,
    error: sessionsErrorObj,
    refetch: refetchSessions,
  } = useSessionSelection();

  const [viewMode, setViewMode] = useState<DebriefViewMode>("structured");
  const [copied, setCopied] = useState(false);
  const [exportingMd, setExportingMd] = useState(false);

  const debriefJsonQuery = useSessionDebriefJson(selectedSessionKey);
  const debriefMarkdownQuery = useSessionDebriefMarkdown(
    selectedSessionKey,
    viewMode === "markdown",
  );

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);

  const resolveMarkdownText = async (): Promise<string | null> => {
    if (debriefMarkdownQuery.data) {
      return debriefMarkdownQuery.data;
    }
    if (selectedSessionKey === null) {
      return null;
    }
    setExportingMd(true);
    try {
      return await fetchSessionDebriefMarkdown(selectedSessionKey);
    } finally {
      setExportingMd(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const markdown = await resolveMarkdownText();
    if (!markdown) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown);
    }
    setCopied(true);
  };

  const handleDownloadMarkdown = async () => {
    if (selectedSessionKey === null) return;
    const markdown = await resolveMarkdownText();
    if (!markdown) return;
    triggerFileDownload(
      `debrief-session-${selectedSessionKey}.md`,
      markdown,
      "text/markdown;charset=utf-8",
    );
  };

  const handleDownloadJson = () => {
    if (selectedSessionKey === null || !debriefJsonQuery.data) return;
    const formatted = `${JSON.stringify(debriefJsonQuery.data, null, 2)}\n`;
    triggerFileDownload(
      `debrief-session-${selectedSessionKey}.json`,
      formatted,
      "application/json;charset=utf-8",
    );
  };

  if (sessionsLoading || (selectedSessionKey !== null && debriefJsonQuery.isLoading)) {
    return <DebriefSkeleton />;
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
            <Database className="h-4 w-4 text-sky-400" />
            <span>No Ingested Sessions for Race Debrief</span>
          </CardTitle>
          <CardDescription>
            Ingest a Formula 1 race session first to generate deterministic statistical debriefs and
            Markdown exports.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button size="sm" onClick={openDrawer}>
            <CloudDownload className="h-3.5 w-3.5" />
            Ingest Session
          </Button>
          <Button variant="secondary" size="sm" onClick={refetchSessions}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Sessions
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (debriefJsonQuery.isError || !debriefJsonQuery.data) {
    const info = getErrorCopy(debriefJsonQuery.error);
    const isNotFound = info.status === 404;
    return (
      <Alert variant={isNotFound ? "warning" : "destructive"} data-testid="debrief-error-alert">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>
          {isNotFound
            ? `Race debrief not found for session #${selectedSessionKey} (${info.code})`
            : `Failed to load race debrief (${info.code})`}
        </AlertTitle>
        <AlertDescription className="space-y-3">
          <p>{info.message}</p>
          {info.requestId ? (
            <p className="telemetry-num text-[11px] opacity-80">Request ID: {info.requestId}</p>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void debriefJsonQuery.refetch();
              if (viewMode === "markdown") {
                void debriefMarkdownQuery.refetch();
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Debrief Fetch
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const debrief = debriefJsonQuery.data;
  const { session, config, gating_summary: gating, weather_summary: weather } = debrief;
  const highlight = debrief.telemetry_highlight;

  return (
    <div className="space-y-6">
      {/* Header & Export Action Bar */}
      <Card>
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="uppercase">
                Race Debrief
              </Badge>
              <Badge variant="secondary" className="telemetry-num">
                Session #{session.session_key}
              </Badge>
              <Badge variant="outline" className="telemetry-num">
                {debrief.total_race_laps} Laps
              </Badge>
              <Badge variant="outline" className="telemetry-num">
                {formatUtcTimestamp(session.date_start)}
              </Badge>
            </div>
            <CardTitle className="text-lg text-white">
              {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
              {session.session_name}
            </CardTitle>
            <CardDescription>
              {session.circuit_short_name ?? "Circuit"} | Fuel{" "}
              {formatNumber(config.fuel_effect_s_per_kg, 3)} s/kg, EWMA alpha=
              {formatNumber(config.ewma_alpha, 2)}, W={config.zscore_window}, |z| &gt;={" "}
              {formatNumber(config.z_threshold, 1)}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              value={viewMode}
              onValueChange={(val) => {
                if (val === "structured" || val === "markdown") {
                  setViewMode(val);
                }
              }}
            >
              <TabsList aria-label="Debrief display mode">
                <TabsTrigger value="structured">Structured View</TabsTrigger>
                <TabsTrigger value="markdown">Raw Markdown</TabsTrigger>
              </TabsList>
            </Tabs>

            <Button
              variant="secondary"
              size="sm"
              disabled={exportingMd}
              onClick={() => void handleCopyMarkdown()}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy Markdown"}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={exportingMd}
              onClick={() => void handleDownloadMarkdown()}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download .md</span>
            </Button>

            <Button variant="outline" size="sm" onClick={handleDownloadJson}>
              <FileJson className="h-3.5 w-3.5" />
              <span>Download .json</span>
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Data Quality Warnings Banner */}
      {debrief.warnings.length > 0 ? (
        <Alert variant="warning" data-testid="debrief-warnings-banner">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Data Quality Safeguards</span>
            {debrief.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-1">
            {debrief.warnings.map((code) => {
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

      {viewMode === "markdown" ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-sky-400" />
                <span>Deterministic Markdown Draft (format=markdown)</span>
              </CardTitle>
              <CardDescription>
                Direct output from GET /api/v1/sessions/{session.session_key}
                /debrief?format=markdown
              </CardDescription>
            </div>
            <Badge variant="secondary" className="telemetry-num">
              debrief-session-{session.session_key}.md
            </Badge>
          </CardHeader>
          <CardContent>
            {debriefMarkdownQuery.isLoading ? (
              <div className="space-y-2" aria-label="Loading markdown debrief">
                <Skeleton className="h-5 w-80" />
                <Skeleton className="h-64 w-full" />
              </div>
            ) : debriefMarkdownQuery.isError ? (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>Unable to load Markdown draft</AlertTitle>
                <AlertDescription className="flex items-center justify-between gap-2">
                  <span>{getErrorCopy(debriefMarkdownQuery.error).message}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void debriefMarkdownQuery.refetch()}
                  >
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            ) : (
              <pre
                data-testid="debrief-raw-markdown"
                className="telemetry-num max-h-[680px] overflow-auto rounded-md border border-[#243042] bg-[#090B0F] p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-200"
              >
                {debriefMarkdownQuery.data ?? ""}
              </pre>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* 1. Executive Pace Summary */}
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-sky-400" />
                  <span>1. Executive Pace Summary (Tracked Drivers)</span>
                </CardTitle>
                <CardDescription>
                  Ranked by best fuel-corrected lap time with clean/gated lap counts and DNF status
                </CardDescription>
              </div>
              <Badge variant={debrief.dnf_or_incomplete_drivers.length > 0 ? "warning" : "success"}>
                {debrief.dnf_or_incomplete_drivers.length > 0
                  ? `Likely DNF: ${debrief.dnf_or_incomplete_drivers.join(", ")}`
                  : "0 Likely DNF"}
              </Badge>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                      <th className="px-4 py-2.5">Driver</th>
                      <th className="px-3 py-2.5">Team</th>
                      <th className="px-3 py-2.5 text-right">Laps (Clean/Gated)</th>
                      <th className="px-3 py-2.5 text-right">Best Raw</th>
                      <th className="px-3 py-2.5 text-right">Best FC</th>
                      <th className="px-3 py-2.5 text-right">Mean FC</th>
                      <th className="px-3 py-2.5 text-right">Stints</th>
                      <th className="px-3 py-2.5 text-right">Anomalies</th>
                      <th className="px-4 py-2.5 text-right">DNF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1D2738]">
                    {debrief.drivers.map((row) => {
                      const teamColor = normalizeTeamColor(row.driver.team_colour);
                      return (
                        <tr key={row.driver.driver_number} className="hover:bg-[#161D29]/60">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3.5 w-1 rounded-full"
                                style={{ backgroundColor: teamColor }}
                              />
                              <span className="telemetry-num font-semibold text-white">
                                {row.driver.name_acronym}
                              </span>
                              <span className="telemetry-num text-[10px] text-slate-500">
                                #{row.driver.driver_number}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-300">
                            {row.driver.team_name ?? "-"}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-slate-300">
                            {row.completed_laps} ({row.clean_laps}/{row.gated_laps})
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-slate-300">
                            {formatLapTime(row.best_raw_lap_s)}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right font-semibold text-sky-300">
                            {formatLapTime(row.best_fuel_corrected_s)}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-slate-200">
                            {formatLapTime(row.mean_fuel_corrected_s)}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-slate-300">
                            {row.stints.length}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-amber-300">
                            {row.gating_summary.gated_anomaly_count}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {row.is_likely_dnf ? (
                              <Badge variant="warning">Yes</Badge>
                            ) : (
                              <span className="text-slate-500">No</span>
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

          {/* 2. Stint Strategy & Tyre Degradation */}
          <Card>
            <CardHeader>
              <CardTitle>2. Stint Strategy & Tyre Degradation</CardTitle>
              <CardDescription>
                Per-stint compound selection and OLS linear fuel-corrected degradation slopes
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                      <th className="px-4 py-2">Driver</th>
                      <th className="px-3 py-2 text-right">Stint</th>
                      <th className="px-3 py-2">Compound</th>
                      <th className="px-3 py-2">Lap Range</th>
                      <th className="px-3 py-2 text-right">Clean / Total</th>
                      <th className="px-3 py-2 text-right">Mean FC</th>
                      <th className="px-3 py-2 text-right">Best FC</th>
                      <th className="px-4 py-2 text-right">Degradation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1D2738]">
                    {debrief.drivers.flatMap((row) =>
                      row.stints.map((stint) => {
                        const style = getTyreCompoundStyle(stint.compound);
                        return (
                          <tr
                            key={`${row.driver.driver_number}-${stint.stint_number}`}
                            className="hover:bg-[#161D29]/60"
                          >
                            <td className="telemetry-num px-4 py-2 font-semibold text-white">
                              {row.driver.name_acronym}
                            </td>
                            <td className="telemetry-num px-3 py-2 text-right text-slate-300">
                              S{stint.stint_number}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${style.badgeClass}`}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: style.hex }}
                                />
                                {style.label}
                              </span>
                            </td>
                            <td className="telemetry-num px-3 py-2 text-slate-300">
                              L{stint.lap_start}-L{stint.lap_end}
                            </td>
                            <td className="telemetry-num px-3 py-2 text-right text-slate-300">
                              {stint.clean_laps}/{stint.total_laps}
                            </td>
                            <td className="telemetry-num px-3 py-2 text-right text-slate-200">
                              {formatLapTime(stint.mean_fuel_corrected_s)}
                            </td>
                            <td className="telemetry-num px-3 py-2 text-right text-sky-300">
                              {formatLapTime(stint.best_fuel_corrected_s)}
                            </td>
                            <td className="telemetry-num px-4 py-2 text-right text-amber-200">
                              {formatDegradationSlope(stint.degradation_slope_s_per_lap)}
                            </td>
                          </tr>
                        );
                      }),
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* 3. Context-Gating Summary & Top Anomalies */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>3. Context-Gating Efficiency & Top Pace Anomalies</CardTitle>
                <CardDescription>
                  Highest |Z-Score| clean-lap pace breaks with one-click telemetry drill-down
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="telemetry-num">
                  Naive: {formatInteger(gating.naive_anomaly_count)}
                </Badge>
                <Badge variant="success" className="telemetry-num">
                  Suppressed: {formatInteger(gating.suppressed_count)}
                </Badge>
                <Badge variant="default" className="telemetry-num">
                  Gated Clean: {formatInteger(gating.gated_anomaly_count)}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                      <th className="px-3 py-2 text-right">#</th>
                      <th className="px-3 py-2">Driver</th>
                      <th className="px-3 py-2 text-right">Lap</th>
                      <th className="px-3 py-2">Stint / Tyre</th>
                      <th className="px-3 py-2">Direction</th>
                      <th className="px-3 py-2 text-right">Fuel-Corr</th>
                      <th className="px-3 py-2 text-right">Residual</th>
                      <th className="px-3 py-2 text-right">Z-Score</th>
                      <th className="px-3 py-2 text-right">Track Temp</th>
                      <th className="px-4 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1D2738]">
                    {debrief.top_anomalies.map((record, idx) => {
                      const style = getTyreCompoundStyle(record.compound);
                      const isFast = record.direction === "FAST";
                      return (
                        <tr
                          key={`${record.driver_number}-${record.lap_number}`}
                          className="hover:bg-[#161D29]/60"
                        >
                          <td className="telemetry-num px-3 py-2 text-right text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="telemetry-num px-3 py-2 font-semibold text-white">
                            {record.name_acronym}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-200">
                            L{record.lap_number}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${style.badgeClass}`}
                            >
                              S{record.stint_number ?? "-"} {style.label}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={isFast ? "default" : "destructive"}>
                              {record.direction}
                            </Badge>
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-200">
                            {formatLapTime(record.fuel_corrected_s)}
                          </td>
                          <td
                            className={`telemetry-num px-3 py-2 text-right font-medium ${
                              isFast ? "text-sky-300" : "text-red-300"
                            }`}
                          >
                            {formatSignedDelta(record.ewma_residual_s)}
                          </td>
                          <td
                            className={`telemetry-num px-3 py-2 text-right font-semibold ${
                              isFast ? "text-sky-300" : "text-red-300"
                            }`}
                          >
                            {formatZScore(record.z_score)}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-amber-200">
                            {formatTempC(record.nearest_weather?.track_temperature_c)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                navigate(
                                  `/telemetry?session=${session.session_key}&driverA=${record.driver_number}&lapA=${record.lap_number}`,
                                )
                              }
                            >
                              <span>Inspect Lap</span>
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* 4. Weather & Key Incidents + 5. Telemetry Highlight */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Thermometer className="h-4 w-4 text-amber-400" />
                    <span>4. Weather & Key Race Control Incidents</span>
                  </CardTitle>
                  <CardDescription>
                    {formatInteger(weather.sample_count)} weather samples |{" "}
                    {debrief.key_incidents.length} key incidents
                  </CardDescription>
                </div>
                <Badge variant={weather.rainfall_detected ? "default" : "secondary"}>
                  <CloudRain className="h-3 w-3" />
                  {weather.rainfall_detected ? "Rain Detected" : "Dry"}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="telemetry-num grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                    <div className="text-[10px] text-slate-400">Track Temp (min / mean / max)</div>
                    <div className="mt-1 font-semibold text-amber-300">
                      {formatTempC(weather.track_temp_min_c)} /{" "}
                      {formatTempC(weather.track_temp_mean_c)} /{" "}
                      {formatTempC(weather.track_temp_max_c)}
                    </div>
                  </div>
                  <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                    <div className="text-[10px] text-slate-400">Air Temp / Humidity / Wind</div>
                    <div className="mt-1 font-semibold text-sky-300">
                      {formatTempC(weather.air_temp_mean_c)} |{" "}
                      {formatNumber(weather.humidity_mean_pct, 1)}% |{" "}
                      {formatNumber(weather.wind_speed_mean_ms, 2)} m/s
                    </div>
                  </div>
                </div>

                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-[#243042] bg-[#0D1118] p-3">
                  {debrief.key_incidents.length === 0 ? (
                    <p className="text-xs text-slate-400">No key incidents recorded.</p>
                  ) : (
                    debrief.key_incidents.map((inc, idx) => (
                      <div
                        key={`${inc.recorded_at}-${idx}`}
                        className="flex items-start gap-2 border-b border-[#1D2738] pb-1.5 text-[11px] last:border-b-0 last:pb-0"
                      >
                        <Flag className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                        <span className="telemetry-num shrink-0 text-slate-400">
                          {formatUtcTimeOnly(inc.recorded_at)} L{inc.lap_number ?? "-"}
                        </span>
                        <span className="text-slate-200">{inc.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Gauge className="h-4 w-4 text-sky-400" />
                    <span>5. Sample Distance-Aligned Telemetry Highlight</span>
                  </CardTitle>
                  <CardDescription>
                    {highlight
                      ? `${highlight.driver_a.name_acronym} Lap ${highlight.lap_a} vs ${highlight.driver_b.name_acronym} Lap ${highlight.lap_b}`
                      : "No sample telemetry highlight available"}
                  </CardDescription>
                </div>
                {highlight ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      navigate(
                        `/telemetry?session=${session.session_key}&driverA=${highlight.driver_a.driver_number}&lapA=${highlight.lap_a}&driverB=${highlight.driver_b.driver_number}&lapB=${highlight.lap_b}`,
                      )
                    }
                  >
                    <span>Open in Workbench</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-3">
                {highlight ? (
                  <div className="telemetry-num grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                      <div className="text-[10px] text-slate-400">Normalization / Reference</div>
                      <div className="mt-1 font-semibold text-emerald-300">
                        {highlight.normalization_mode} (
                        {formatDistanceM(highlight.reference_distance_m, 1)})
                      </div>
                    </div>
                    <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                      <div className="text-[10px] text-slate-400">Delta (Start / Mid / End)</div>
                      <div className="mt-1 font-semibold text-slate-100">
                        {formatSignedDelta(highlight.delta_start_s, 3)} /{" "}
                        {formatSignedDelta(highlight.delta_mid_s, 3)} /{" "}
                        {formatSignedDelta(highlight.delta_end_s, 3)}
                      </div>
                    </div>
                    <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                      <div className="text-[10px] text-slate-400">Peak Speed (A / B)</div>
                      <div className="mt-1 font-semibold text-sky-300">
                        {formatSpeedKph(highlight.max_speed_a_kmh)} /{" "}
                        {formatSpeedKph(highlight.max_speed_b_kmh)}
                      </div>
                    </div>
                    <div className="rounded border border-[#243042] bg-[#0D1118] p-2.5">
                      <div className="text-[10px] text-slate-400">Samples / Grid Points</div>
                      <div className="mt-1 font-semibold text-slate-200">
                        {formatInteger(highlight.sample_count_a)} /{" "}
                        {formatInteger(highlight.sample_count_b)} (
                        {formatInteger(highlight.point_count)} pts)
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-[#243042] bg-[#0D1118] p-4 text-xs text-slate-400">
                    Telemetry comparison highlight was skipped (session may not include car_data).
                  </div>
                )}

                <div className="rounded-md border border-[#1E293B] bg-[#0B0F16] p-3 text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-200">Personal Analytical Notes:</span>{" "}
                  {debrief.manual_notes_workflow}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
