import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CloudDownload,
  Copy,
  Database,
  Download,
  FileJson,
  RefreshCw,
  ShieldAlert,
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
import { HERO_CIRCUIT_ALT, HERO_CIRCUIT_IMAGE_URL } from "@/lib/assets";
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
import { useTheme } from "@/theme/ThemeContext";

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

function getIncidentAccentColor(
  category: string | null,
  flag: string | null,
  message: string,
): string {
  const upperFlag = (flag ?? "").toUpperCase();
  const upperMsg = message.toUpperCase();
  const upperCat = (category ?? "").toUpperCase();

  if (upperFlag === "RED" || /\bRED FLAG\b/.test(upperMsg)) {
    return "#E10600";
  }
  if (
    upperCat === "SAFETYCAR" ||
    upperFlag === "YELLOW" ||
    upperFlag === "DOUBLE YELLOW" ||
    upperMsg.includes("VSC") ||
    upperMsg.includes("SAFETY CAR")
  ) {
    return "#D97706";
  }
  if (upperFlag === "CLEAR" || upperFlag === "GREEN") {
    return "#059669";
  }
  return "#71717A";
}

function DebriefSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading race debrief">
      <div className="rounded-sm border border-[var(--border-hairline)] border-l-[3px] border-l-[#E10600] bg-[var(--bg-surface)] p-6">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="mt-3 h-8 w-96 max-w-full" />
        <Skeleton className="mt-2 h-4 w-72 max-w-full" />
        <div className="mt-5 flex flex-wrap gap-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <Skeleton className="h-4 w-48" />
        <div className="mt-4 space-y-2.5">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      </div>
    </div>
  );
}

export function DebriefViewerPage() {
  const { theme } = useTheme();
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
  const [copiedTarget, setCopiedTarget] = useState<"bar" | "code" | null>(null);
  const [exportingMd, setExportingMd] = useState(false);

  const debriefJsonQuery = useSessionDebriefJson(selectedSessionKey);
  const debriefMarkdownQuery = useSessionDebriefMarkdown(
    selectedSessionKey,
    viewMode === "markdown",
  );

  useEffect(() => {
    if (!copiedTarget) return;
    const timer = setTimeout(() => setCopiedTarget(null), 2_000);
    return () => clearTimeout(timer);
  }, [copiedTarget]);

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

  const handleCopyMarkdown = async (target: "bar" | "code") => {
    const markdown = await resolveMarkdownText();
    if (!markdown) return;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown);
    }
    setCopiedTarget(target);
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
            <span>No Ingested Sessions for Race Debrief</span>
          </CardTitle>
          <CardDescription>
            Ingest a Formula 1 race session first to generate deterministic engineering debriefs and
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
        <AlertDescription
          className={`space-y-3 ${
            isNotFound ? "text-[var(--status-warning-body)]" : "text-[var(--status-danger-body)]"
          }`}
        >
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

  const rankedDrivers = [...debrief.drivers].sort((a, b) => {
    const aTime = a.best_fuel_corrected_s ?? Number.POSITIVE_INFINITY;
    const bTime = b.best_fuel_corrected_s ?? Number.POSITIVE_INFINITY;
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    return a.driver.driver_number - b.driver.driver_number;
  });

  const paceLeader = rankedDrivers[0] ?? null;
  const topAnomaly = debrief.top_anomalies[0] ?? null;
  const suppressionPct =
    gating.naive_anomaly_count > 0
      ? ((gating.suppressed_count / gating.naive_anomaly_count) * 100).toFixed(1)
      : "0.0";
  const trackCoolingDelta =
    weather.track_temp_max_c !== null && weather.track_temp_min_c !== null
      ? weather.track_temp_max_c - weather.track_temp_min_c
      : null;
  const trackConditionLabel = weather.rainfall_detected ? "Wet" : "Dry";
  const markdownFilename = `debrief-session-${session.session_key}.md`;

  return (
    <article className="space-y-6">
      {/* Compact Editorial Hero Header (Dark Editorial Anchor + Theme-Aware Action Strip) */}
      <section
        aria-label="Post-Race Engineering Debrief"
        className="overflow-hidden rounded-sm border border-[var(--border-hairline)] border-l-[3px] border-l-[#E10600] bg-[var(--bg-surface)]"
      >
        {/* Dark Photo Anchor */}
        <div className="relative overflow-hidden bg-[#09090B]">
          <img
            src={HERO_CIRCUIT_IMAGE_URL}
            alt={HERO_CIRCUIT_ALT}
            className="pitwall-hero-image pointer-events-none absolute inset-0 h-full w-full object-[center_58%]"
          />
          <div
            className="pitwall-hero-mask pointer-events-none absolute inset-0"
            aria-hidden="true"
          />

          <div className="relative z-10 px-6 py-6 sm:px-7">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold tracking-[0.1em] text-[#A1A1AA] uppercase">
              <span className="text-[#E10600]">POST-RACE ENGINEERING DEBRIEF</span>
              <span className="text-[#3F3F46]" aria-hidden="true">
                |
              </span>
              <span className="telemetry-num font-medium">SESSION #{session.session_key}</span>
            </div>

            <h1 className="font-display mt-2 text-2xl font-extrabold tracking-tight text-[#F4F4F5] sm:text-3xl">
              {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
              {session.session_name}
            </h1>

            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#D4D4D8]">
              <span>{session.circuit_short_name ?? session.location ?? "Circuit"}</span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span className="telemetry-num">{formatUtcTimestamp(session.date_start)}</span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span>
                <span className="telemetry-num font-medium">{debrief.total_race_laps}</span> Laps
              </span>
              <span className="text-[#52525B]" aria-hidden="true">
                ·
              </span>
              <span>{trackConditionLabel}</span>
            </p>
          </div>
        </div>

        {/* Calm Segmented Toggle & Export Bar */}
        <div className="flex flex-col gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <Tabs
            value={viewMode}
            onValueChange={(val) => {
              if (val === "structured" || val === "markdown") {
                setViewMode(val);
              }
            }}
          >
            <TabsList aria-label="Debrief display mode">
              <TabsTrigger value="structured">Structured Report</TabsTrigger>
              <TabsTrigger value="markdown">Raw Markdown</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={exportingMd}
              onClick={() => void handleCopyMarkdown("bar")}
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              {copiedTarget === "bar" ? (
                <Check className="h-3.5 w-3.5 text-[var(--status-positive)]" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              )}
              <span>{copiedTarget === "bar" ? "Copied" : "Copy Markdown"}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={exportingMd}
              onClick={() => void handleDownloadMarkdown()}
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              <Download className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Download .md</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadJson}
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              <FileJson className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Download .json</span>
            </Button>
          </div>
        </div>
      </section>

      {/* Data Quality Safeguards */}
      {debrief.warnings.length > 0 ? (
        <Alert variant="warning" data-testid="debrief-warnings-banner">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Data Quality Safeguards</span>
            {debrief.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num text-[10px]">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="space-y-1 text-[var(--status-warning-body)]">
            {debrief.warnings.map((code) => {
              const info = describeDataQualityWarning(code);
              return (
                <p key={code} className="text-xs leading-relaxed">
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

      {viewMode === "markdown" ? (
        /* Raw Markdown Editorial Code Viewer */
        <section
          aria-label="Raw Markdown Debrief"
          className="overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-5 py-2.5">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Markdown Export
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span className="telemetry-num text-xs text-[var(--text-primary)]">
                {markdownFilename}
              </span>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={exportingMd}
              onClick={() => void handleCopyMarkdown("code")}
              className="h-7 border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              {copiedTarget === "code" ? (
                <Check className="h-3 w-3 text-[var(--status-positive)]" />
              ) : (
                <Copy className="h-3 w-3 text-[var(--text-muted)]" />
              )}
              <span>{copiedTarget === "code" ? "Copied" : "Copy"}</span>
            </Button>
          </div>

          <div className="p-4">
            {debriefMarkdownQuery.isLoading ? (
              <div className="space-y-2" aria-label="Loading markdown debrief">
                <Skeleton className="h-5 w-80" />
                <Skeleton className="h-64 w-full" />
              </div>
            ) : debriefMarkdownQuery.isError ? (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>Unable to load Markdown report</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-[var(--status-danger-body)]">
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
                className="telemetry-num max-h-[680px] overflow-auto rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] p-5 text-xs leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
              >
                {debriefMarkdownQuery.data ?? ""}
              </pre>
            )}
          </div>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Executive Brief & Key Takeaways */}
          <section
            aria-label="Executive Brief"
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-3">
              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Executive Brief &amp; Key Takeaways
              </h2>
              <span className="text-[11px] text-[var(--text-faint)]">
                {debrief.dnf_or_incomplete_drivers.length > 0 ? (
                  `Likely DNF: ${debrief.dnf_or_incomplete_drivers.join(", ")}`
                ) : (
                  <>
                    <span className="telemetry-num">0</span> Likely DNF across{" "}
                    <span className="telemetry-num">{rankedDrivers.length}</span> tracked drivers
                  </>
                )}
              </span>
            </div>

            <div className="max-w-4xl space-y-3 px-6 py-4 text-sm leading-relaxed text-[var(--text-secondary)]">
              <p>
                Across{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {debrief.total_race_laps}
                </span>{" "}
                race laps at{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  {session.circuit_short_name ?? session.location ?? "the circuit"}
                </span>{" "}
                under{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  {trackConditionLabel}
                </span>{" "}
                conditions
                {weather.track_temp_max_c !== null && weather.track_temp_min_c !== null ? (
                  <>
                    {" "}
                    (track temperature shifting from{" "}
                    <span className="telemetry-num font-medium text-[var(--text-primary)]">
                      {formatTempC(weather.track_temp_max_c)}
                    </span>{" "}
                    to{" "}
                    <span className="telemetry-num font-medium text-[var(--text-primary)]">
                      {formatTempC(weather.track_temp_min_c)}
                    </span>
                    {trackCoolingDelta !== null ? (
                      <>
                        , a{" "}
                        <span className="telemetry-num font-medium text-[var(--text-primary)]">
                          {formatNumber(trackCoolingDelta, 1)}°C
                        </span>{" "}
                        swing
                      </>
                    ) : (
                      ""
                    )}
                    )
                  </>
                ) : null}
                ,{" "}
                {paceLeader ? (
                  <>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {paceLeader.driver.name_acronym}
                    </span>{" "}
                    posted the fastest fuel-corrected benchmark at{" "}
                    <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                      {formatLapTime(paceLeader.best_fuel_corrected_s)}
                    </span>{" "}
                    (mean{" "}
                    <span className="telemetry-num text-[var(--text-primary)]">
                      {formatLapTime(paceLeader.mean_fuel_corrected_s)}
                    </span>
                    ).
                  </>
                ) : (
                  <>deterministic pace metrics were compiled from ingested race laps.</>
                )}
              </p>

              <p>
                Context gating suppressed{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {formatInteger(gating.suppressed_count)}
                </span>{" "}
                of{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {formatInteger(gating.naive_anomaly_count)}
                </span>{" "}
                naive anomaly triggers (
                <span className="telemetry-num font-medium text-[#E10600]">{suppressionPct}%</span>)
                caused by Lap <span className="telemetry-num">1</span>, pit cycles, and track-status
                neutralizations, isolating{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {formatInteger(gating.gated_anomaly_count)}
                </span>{" "}
                clean-lap pace shifts
                {topAnomaly ? (
                  <>
                    {" "}
                    led by{" "}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {topAnomaly.name_acronym}
                    </span>{" "}
                    <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                      L{topAnomaly.lap_number}
                    </span>{" "}
                    (
                    <span className="telemetry-num font-medium text-[var(--text-primary)]">
                      {formatZScore(topAnomaly.z_score)}
                    </span>{" "}
                    sigma, {topAnomaly.direction}).
                  </>
                ) : (
                  "."
                )}
              </p>
            </div>

            <div className="telemetry-num flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-6 py-2.5 text-[11px] text-[var(--text-faint)]">
              <span>Fuel {formatNumber(config.fuel_effect_s_per_kg, 3)} s/kg</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>Burn {formatNumber(config.fuel_burn_kg_per_lap, 2)} kg/lap</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>EWMA alpha={formatNumber(config.ewma_alpha, 2)}</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>
                Window W={config.zscore_window} (min {config.min_window_samples})
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                |
              </span>
              <span>|z| &gt;= {formatNumber(config.z_threshold, 1)}</span>
            </div>
          </section>

          {/* Session Environment Strip */}
          <section
            aria-label="Session Environment"
            className="overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-3">
              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Session Environment &amp; Weather Envelope
              </h2>
              <span className="text-[11px] text-[var(--text-faint)]">
                <span className="telemetry-num">{formatInteger(weather.sample_count)}</span> samples
                · {trackConditionLabel}
              </span>
            </div>

            <div className="-mr-px -mb-px grid grid-cols-2 lg:grid-cols-4">
              <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Track Temp (Mean)
                </div>
                <div className="telemetry-num mt-1 text-lg font-semibold text-[var(--text-primary)]">
                  {formatTempC(weather.track_temp_mean_c)}
                </div>
                <div className="telemetry-num mt-0.5 text-[11px] text-[var(--text-faint)]">
                  {formatTempC(weather.track_temp_min_c)} to {formatTempC(weather.track_temp_max_c)}
                </div>
              </div>

              <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Air Temp (Mean)
                </div>
                <div className="telemetry-num mt-1 text-lg font-semibold text-[var(--text-primary)]">
                  {formatTempC(weather.air_temp_mean_c)}
                </div>
                <div className="telemetry-num mt-0.5 text-[11px] text-[var(--text-faint)]">
                  {formatTempC(weather.air_temp_min_c)} to {formatTempC(weather.air_temp_max_c)}
                </div>
              </div>

              <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Humidity (Mean)
                </div>
                <div className="telemetry-num mt-1 text-lg font-semibold text-[var(--text-primary)]">
                  {weather.humidity_mean_pct !== null
                    ? `${formatNumber(weather.humidity_mean_pct, 1)}%`
                    : "-"}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                  Ambient relative humidity
                </div>
              </div>

              <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Wind &amp; Surface
                </div>
                <div className="telemetry-num mt-1 text-lg font-semibold text-[var(--text-primary)]">
                  {weather.wind_speed_mean_ms !== null
                    ? `${formatNumber(weather.wind_speed_mean_ms, 2)} m/s`
                    : "-"}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                  Condition: {trackConditionLabel}
                </div>
              </div>
            </div>
          </section>

          {/* 01. Executive Pace Summary */}
          <section
            aria-label="Executive Pace Summary"
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-3">
              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Executive Pace Summary
              </h2>
              <span className="text-[11px] text-[var(--text-faint)]">
                Ranked by best fuel-corrected lap
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                    <th className="py-2.5 pr-2 pl-6 text-right">Pos</th>
                    <th className="px-3 py-2.5">Driver</th>
                    <th className="px-3 py-2.5">Team</th>
                    <th className="px-3 py-2.5 text-right">Laps (Cln/Gtd)</th>
                    <th className="px-3 py-2.5 text-right">Best Raw</th>
                    <th className="px-3 py-2.5 text-right">Best FC</th>
                    <th className="px-3 py-2.5 text-right">Mean FC</th>
                    <th className="px-3 py-2.5 text-right">Stints</th>
                    <th className="px-3 py-2.5 text-right">Anom</th>
                    <th className="py-2.5 pr-6 pl-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {rankedDrivers.map((row, idx) => {
                    const teamColor = normalizeTeamColor(row.driver.team_colour, theme);
                    return (
                      <tr
                        key={row.driver.driver_number}
                        className="transition-colors hover:bg-[var(--bg-row-hover)]"
                      >
                        <td className="telemetry-num py-2.5 pr-2 pl-6 text-right text-[var(--text-faint)]">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-4 w-[3px] shrink-0"
                              style={{ backgroundColor: teamColor }}
                              aria-hidden="true"
                            />
                            <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)]">
                              {row.driver.name_acronym}
                            </span>
                            <span className="telemetry-num text-[10px] text-[var(--text-faint)]">
                              #{row.driver.driver_number}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-muted)]">
                          {row.driver.team_name ?? "-"}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-secondary)]">
                          {row.completed_laps} ({row.clean_laps}/{row.gated_laps})
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-muted)]">
                          {formatLapTime(row.best_raw_lap_s)}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right font-semibold text-[var(--text-primary)]">
                          {formatLapTime(row.best_fuel_corrected_s)}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-secondary)]">
                          {formatLapTime(row.mean_fuel_corrected_s)}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-muted)]">
                          {row.stints.length}
                        </td>
                        <td className="telemetry-num px-3 py-2.5 text-right font-medium text-[var(--status-warning)]">
                          {row.gating_summary.gated_anomaly_count}
                        </td>
                        <td className="py-2.5 pr-6 pl-3 text-right">
                          {row.is_likely_dnf ? (
                            <span className="inline-flex items-center rounded-sm border border-[var(--status-warning-border)] bg-[var(--status-warning-tint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning)] uppercase">
                              Likely DNF
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium tracking-wider text-[var(--text-faint)] uppercase">
                              Active
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 02. Stint Strategy & Tyre Degradation */}
          <section
            aria-label="Stint Strategy and Tyre Degradation"
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-3">
              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Stint Strategy &amp; Tyre Degradation
              </h2>
              <span className="text-[11px] text-[var(--text-faint)]">
                OLS linear fuel-corrected slope (<span className="telemetry-num">s/lap</span>)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                    <th className="py-2.5 pr-3 pl-6">Driver</th>
                    <th className="px-3 py-2.5 text-right">Stint</th>
                    <th className="px-3 py-2.5">Compound</th>
                    <th className="px-3 py-2.5">Lap Range</th>
                    <th className="px-3 py-2.5 text-right">Clean / Total</th>
                    <th className="px-3 py-2.5 text-right">Mean FC</th>
                    <th className="px-3 py-2.5 text-right">Best FC</th>
                    <th className="py-2.5 pr-6 pl-3 text-right">Degradation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {rankedDrivers.flatMap((row) => {
                    const teamColor = normalizeTeamColor(row.driver.team_colour, theme);
                    return row.stints.map((stint) => {
                      const style = getTyreCompoundStyle(stint.compound);
                      const slope = stint.degradation_slope_s_per_lap;
                      const slopeTone =
                        slope === null
                          ? "text-[var(--text-faint)]"
                          : slope > 0.12
                            ? "text-[var(--status-warning)]"
                            : slope < 0
                              ? "text-[var(--status-positive)]"
                              : "text-[var(--text-secondary)]";
                      return (
                        <tr
                          key={`${row.driver.driver_number}-${stint.stint_number}`}
                          className="transition-colors hover:bg-[var(--bg-row-hover)]"
                        >
                          <td className="py-2 pr-3 pl-6">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3.5 w-[3px] shrink-0"
                                style={{ backgroundColor: teamColor }}
                                aria-hidden="true"
                              />
                              <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)]">
                                {row.driver.name_acronym}
                              </span>
                            </div>
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-[var(--text-muted)]">
                            S{stint.stint_number}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${style.badgeClass}`}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: style.dotCssVar }}
                              />
                              <span className="telemetry-num">{style.shortCode}</span>
                              <span className="opacity-85">{style.label}</span>
                            </span>
                          </td>
                          <td className="telemetry-num px-3 py-2 text-[var(--text-secondary)]">
                            L{stint.lap_start}-L{stint.lap_end}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-[var(--text-muted)]">
                            {stint.clean_laps}/{stint.total_laps}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-[var(--text-secondary)]">
                            {formatLapTime(stint.mean_fuel_corrected_s)}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right font-medium text-[var(--text-primary)]">
                            {formatLapTime(stint.best_fuel_corrected_s)}
                          </td>
                          <td className={`telemetry-num py-2 pr-6 pl-3 text-right ${slopeTone}`}>
                            {formatDegradationSlope(slope)}
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 03. Context-Gating & Notable Anomalies */}
          <section
            aria-label="Context-Gating and Notable Anomalies"
            className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-3">
              <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                  /
                </span>
                Context-Gating &amp; Notable Anomalies
              </h2>
              <span className="text-[11px] text-[var(--text-faint)]">
                Top <span className="telemetry-num">{debrief.top_anomalies.length}</span> clean-lap
                pace breaks by <span className="telemetry-num">|z-score|</span>
              </span>
            </div>

            {/* Neutral Hairline Gating Strip */}
            <div className="grid divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] md:grid-cols-3 md:divide-x md:divide-y-0">
              <div className="border-t-2 border-t-[var(--accent-neutral-bar)] px-6 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Naive Anomalies
                </div>
                <div
                  className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]"
                  data-testid="debrief-gating-naive"
                >
                  {formatInteger(gating.naive_anomaly_count)}
                </div>
              </div>

              <div className="border-t-2 border-t-[#E10600] px-6 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Suppressed False Alarms
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span
                    className="telemetry-num text-xl font-semibold text-[var(--text-primary)]"
                    data-testid="debrief-gating-suppressed"
                  >
                    {formatInteger(gating.suppressed_count)}
                  </span>
                  <span className="telemetry-num text-xs font-medium text-[#E10600]">
                    {suppressionPct}% of naive
                  </span>
                </div>
              </div>

              <div className="border-t-2 border-t-[var(--accent-contrast-bar)] px-6 py-3.5">
                <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                  Gated Clean Anomalies
                </div>
                <div
                  className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]"
                  data-testid="debrief-gating-clean"
                >
                  {formatInteger(gating.gated_anomaly_count)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                    <th className="py-2.5 pr-2 pl-6 text-right">#</th>
                    <th className="px-3 py-2.5">Driver</th>
                    <th className="px-3 py-2.5 text-right">Lap</th>
                    <th className="px-3 py-2.5">Stint / Tyre</th>
                    <th className="px-3 py-2.5">Dir</th>
                    <th className="px-3 py-2.5 text-right">Fuel-Corr</th>
                    <th className="px-3 py-2.5 text-right">Residual</th>
                    <th className="px-3 py-2.5 text-right">Z-Score</th>
                    <th className="px-3 py-2.5 text-right">Track</th>
                    <th className="py-2.5 pr-6 pl-3 text-right">Telemetry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {debrief.top_anomalies.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-6 py-6 text-center text-xs text-[var(--text-faint)]"
                      >
                        No clean-lap anomalies exceeded the rolling Z-score threshold in this
                        session.
                      </td>
                    </tr>
                  ) : (
                    debrief.top_anomalies.map((record, idx) => {
                      const style = getTyreCompoundStyle(record.compound);
                      const isFast = record.direction === "FAST";
                      const matchedDriver = debrief.drivers.find(
                        (d) => d.driver.driver_number === record.driver_number,
                      );
                      const teamColor = normalizeTeamColor(
                        matchedDriver?.driver.team_colour,
                        theme,
                      );
                      return (
                        <tr
                          key={`${record.driver_number}-${record.lap_number}`}
                          className="transition-colors hover:bg-[var(--bg-row-hover)]"
                        >
                          <td className="telemetry-num py-2.5 pr-2 pl-6 text-right text-[var(--text-faint)]">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3.5 w-[3px] shrink-0"
                                style={{ backgroundColor: teamColor }}
                                aria-hidden="true"
                              />
                              <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)]">
                                {record.name_acronym}
                              </span>
                            </div>
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-primary)]">
                            L{record.lap_number}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`telemetry-num inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold ${style.badgeClass}`}
                            >
                              S{record.stint_number ?? "-"} {style.shortCode}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                isFast
                                  ? "border-[var(--status-positive-border)] bg-[var(--status-positive-bg)] text-[var(--status-positive)]"
                                  : "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] text-[var(--status-danger)]"
                              }`}
                            >
                              {record.direction}
                            </span>
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-secondary)]">
                            {formatLapTime(record.fuel_corrected_s)}
                          </td>
                          <td
                            className={`telemetry-num px-3 py-2.5 text-right font-medium ${
                              isFast
                                ? "text-[var(--status-positive)]"
                                : "text-[var(--status-danger)]"
                            }`}
                          >
                            {formatSignedDelta(record.ewma_residual_s)}
                          </td>
                          <td
                            className={`telemetry-num px-3 py-2.5 text-right font-semibold ${
                              isFast
                                ? "text-[var(--status-positive)]"
                                : "text-[var(--status-danger)]"
                            }`}
                          >
                            {formatZScore(record.z_score)}
                          </td>
                          <td className="telemetry-num px-3 py-2.5 text-right text-[var(--text-muted)]">
                            {formatTempC(record.nearest_weather?.track_temperature_c)}
                          </td>
                          <td className="py-2.5 pr-6 pl-3 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                navigate(
                                  `/telemetry?session=${session.session_key}&driverA=${record.driver_number}&lapA=${record.lap_number}`,
                                )
                              }
                              className="h-7 border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
                            >
                              <span>Inspect Telemetry</span>
                              <ArrowUpRight className="h-3 w-3 text-[var(--text-muted)]" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* 04. Telemetry Highlight & Key Race Control Incidents */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Key Race Control Timeline */}
            <section
              aria-label="Key Race Control Incidents"
              className="flex flex-col rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:col-span-6"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
                <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                  <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                    /
                  </span>
                  Key Race Control Incidents
                </h2>
                <span className="text-[11px] text-[var(--text-faint)]">
                  <span className="telemetry-num">{debrief.key_incidents.length}</span> events
                </span>
              </div>

              <div className="max-h-72 flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                {debrief.key_incidents.length === 0 ? (
                  <p className="px-5 py-6 text-xs text-[var(--text-faint)]">
                    No race-control incidents recorded for this session.
                  </p>
                ) : (
                  debrief.key_incidents.map((inc, idx) => {
                    const accent = getIncidentAccentColor(inc.category, inc.flag, inc.message);
                    return (
                      <div
                        key={`${inc.recorded_at}-${idx}`}
                        className="flex items-start gap-3 px-5 py-2.5 text-xs transition-colors hover:bg-[var(--bg-row-hover)]"
                      >
                        <span
                          className="mt-1 h-3 w-[3px] shrink-0"
                          style={{ backgroundColor: accent }}
                          aria-hidden="true"
                        />
                        <div className="telemetry-num w-24 shrink-0 text-[11px] text-[var(--text-faint)]">
                          <span>{formatUtcTimeOnly(inc.recorded_at)}</span>
                          <span className="ml-1.5 text-[var(--text-muted)]">
                            L{inc.lap_number ?? "-"}
                          </span>
                        </div>
                        <p className="leading-snug text-[var(--text-secondary)]">{inc.message}</p>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Distance-Aligned Telemetry Highlight */}
            <section
              aria-label="Sample Telemetry Highlight"
              className="flex flex-col rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:col-span-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
                <div>
                  <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                    <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                      /
                    </span>
                    Distance-Aligned Telemetry Highlight
                  </h2>
                  {highlight ? (
                    <p className="mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
                      {highlight.driver_a.name_acronym} Lap {highlight.lap_a} vs{" "}
                      {highlight.driver_b.name_acronym} Lap {highlight.lap_b}
                    </p>
                  ) : null}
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
                    className="h-7 border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
                  >
                    <span>Open Workbench</span>
                    <ArrowUpRight className="h-3 w-3 text-[var(--text-muted)]" />
                  </Button>
                ) : null}
              </div>

              {highlight ? (
                <div className="-mr-px -mb-px grid flex-1 grid-cols-2">
                  <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                      Normalization / Ref
                    </div>
                    <div className="telemetry-num mt-1 text-xs font-semibold text-[var(--status-positive)]">
                      {highlight.normalization_mode}
                    </div>
                    <div className="telemetry-num mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {formatDistanceM(highlight.reference_distance_m, 1)}
                    </div>
                  </div>

                  <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                      Delta (Start / Mid / End)
                    </div>
                    <div className="telemetry-num mt-1 text-xs font-semibold text-[var(--text-primary)]">
                      {formatSignedDelta(highlight.delta_start_s, 3)} /{" "}
                      {formatSignedDelta(highlight.delta_mid_s, 3)} /{" "}
                      {formatSignedDelta(highlight.delta_end_s, 3)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                      Range{" "}
                      <span className="telemetry-num">
                        {formatSignedDelta(highlight.delta_min_s, 3)}
                      </span>{" "}
                      to{" "}
                      <span className="telemetry-num">
                        {formatSignedDelta(highlight.delta_max_s, 3)}
                      </span>
                    </div>
                  </div>

                  <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                      Peak Speed (A / B)
                    </div>
                    <div className="telemetry-num mt-1 text-xs font-semibold">
                      <span
                        style={{ color: normalizeTeamColor(highlight.driver_a.team_colour, theme) }}
                      >
                        {formatSpeedKph(highlight.max_speed_a_kmh)}
                      </span>
                      <span className="mx-1.5 text-[var(--text-disabled)]">/</span>
                      <span
                        style={{ color: normalizeTeamColor(highlight.driver_b.team_colour, theme) }}
                      >
                        {formatSpeedKph(highlight.max_speed_b_kmh)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                      {highlight.driver_a.name_acronym} vs {highlight.driver_b.name_acronym}
                    </div>
                  </div>

                  <div className="border-r border-b border-[var(--border-hairline)] px-5 py-3.5">
                    <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                      Samples / Grid
                    </div>
                    <div className="telemetry-num mt-1 text-xs font-semibold text-[var(--text-primary)]">
                      {formatInteger(highlight.sample_count_a)} /{" "}
                      {formatInteger(highlight.sample_count_b)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                      <span className="telemetry-num">{formatInteger(highlight.point_count)}</span>{" "}
                      aligned points
                    </div>
                  </div>
                </div>
              ) : (
                <div className="px-5 py-6 text-xs text-[var(--text-faint)]">
                  No distance-aligned telemetry highlight is available for this session.
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </article>
  );
}
