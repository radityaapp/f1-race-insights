import { AlertTriangle } from "lucide-react";

import type { TelemetryCompareResponse } from "@/api/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  resolveTelemetryTraceStyles,
  type TelemetryKpiSummary,
} from "@/features/telemetry/telemetryTransforms";
import {
  describeDataQualityWarning,
  formatDistanceM,
  formatPercent,
  formatSignedDelta,
  formatSpeedKph,
} from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

export interface TelemetryKpiStripProps {
  readonly comparison: TelemetryCompareResponse;
  readonly summary: TelemetryKpiSummary;
}

export function TelemetryKpiStrip({ comparison, summary }: TelemetryKpiStripProps) {
  const { theme } = useTheme();
  const styles = resolveTelemetryTraceStyles(
    comparison.driver_a,
    comparison.lap_a,
    comparison.driver_b,
    comparison.lap_b,
    theme,
  );

  const speedDiff =
    summary.peakSpeedAKph !== null && summary.peakSpeedBKph !== null
      ? summary.peakSpeedBKph - summary.peakSpeedAKph
      : null;

  const isDriverAFaster = summary.deltaEndS !== null && summary.deltaEndS >= 0;
  const netLeaderLabel =
    summary.deltaEndS === null
      ? "N/A"
      : Math.abs(summary.deltaEndS) < 0.0005
        ? "Dead even"
        : summary.deltaEndS > 0
          ? `${styles.labelA} faster`
          : `${styles.labelB} faster`;

  return (
    <div className="space-y-4">
      {/* Alignment Warnings Banner */}
      {comparison.warnings.length > 0 ? (
        <Alert variant="warning" data-testid="telemetry-warnings-banner">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Telemetry Alignment Warnings</span>
            {comparison.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num text-[10px]">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="space-y-1 text-[var(--status-warning-body)]">
            {comparison.warnings.map((code) => {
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

      {/* Unified 4-Column Hairline KPI Strip (Zero Card-Ception, Zero Decorative Icons) */}
      <section
        aria-label="Telemetry Summary Metrics"
        className="overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      >
        <div className="-mr-px -mb-px grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {/* 1. Net Delta */}
          <div className="border-r border-b border-[var(--border-hairline)] border-t-2 border-t-[#E10600] px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                Net Delta ({styles.labelB} - {styles.labelA})
              </span>
              <span
                className={`text-[10px] font-semibold ${
                  isDriverAFaster ? "text-[var(--status-positive)]" : "text-[var(--status-warning)]"
                }`}
              >
                {netLeaderLabel}
              </span>
            </div>
            <div
              className={`telemetry-num mt-1.5 text-xl font-semibold ${
                isDriverAFaster ? "text-[var(--status-positive)]" : "text-[var(--status-warning)]"
              }`}
              data-testid="kpi-net-delta"
            >
              {formatSignedDelta(summary.deltaEndS, 4)}
            </div>
            <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--text-faint)]">
              <div>
                Start{" "}
                <span className="telemetry-num">{formatSignedDelta(summary.deltaStartS, 3)}</span> |
                Mid <span className="telemetry-num">{formatSignedDelta(summary.deltaMidS, 3)}</span>
              </div>
              <div>
                Range{" "}
                <span className="telemetry-num">{formatSignedDelta(summary.minDeltaS, 3)}</span> (
                <span className="telemetry-num">{formatDistanceM(summary.minDeltaDistanceM)}</span>)
                to <span className="telemetry-num">{formatSignedDelta(summary.maxDeltaS, 3)}</span>{" "}
                (<span className="telemetry-num">{formatDistanceM(summary.maxDeltaDistanceM)}</span>
                )
              </div>
            </div>
          </div>

          {/* 2. Peak Speed */}
          <div className="border-r border-b border-[var(--border-hairline)] border-t-2 border-t-[var(--accent-neutral-bar)] px-4 py-3.5">
            <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
              Peak Speed (km/h)
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span
                className="telemetry-num"
                style={{ color: styles.colorA }}
                data-testid="kpi-peak-speed-a"
              >
                {formatSpeedKph(summary.peakSpeedAKph)}
              </span>
              <span className="text-[11px] font-normal text-[var(--text-disabled)]">vs</span>
              <span
                className="telemetry-num"
                style={{ color: styles.colorB }}
                data-testid="kpi-peak-speed-b"
              >
                {formatSpeedKph(summary.peakSpeedBKph)}
              </span>
            </div>
            <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--text-faint)]">
              <div>
                {styles.labelA} @{" "}
                <span className="telemetry-num">
                  {formatDistanceM(summary.peakSpeedADistanceM)}
                </span>{" "}
                | {styles.labelB} @{" "}
                <span className="telemetry-num">
                  {formatDistanceM(summary.peakSpeedBDistanceM)}
                </span>
              </div>
              <div>
                Trap delta (B - A):{" "}
                <span className="telemetry-num text-[var(--text-secondary)]">
                  {speedDiff !== null
                    ? `${speedDiff >= 0 ? "+" : ""}${speedDiff.toFixed(1)} km/h`
                    : "-"}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Full Throttle */}
          <div className="border-r border-b border-[var(--border-hairline)] border-t-2 border-t-[var(--accent-neutral-bar)] px-4 py-3.5">
            <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
              Full Throttle (&gt;= <span className="telemetry-num">98%</span>)
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span
                className="telemetry-num"
                style={{ color: styles.colorA }}
                data-testid="kpi-throttle-a"
              >
                {formatPercent(summary.fullThrottlePctA, 1)}
              </span>
              <span className="text-[11px] font-normal text-[var(--text-disabled)]">vs</span>
              <span
                className="telemetry-num"
                style={{ color: styles.colorB }}
                data-testid="kpi-throttle-b"
              >
                {formatPercent(summary.fullThrottlePctB, 1)}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] text-[var(--text-faint)]">
              {styles.labelA} vs {styles.labelB} full-power distance share
            </div>
          </div>

          {/* 4. Braking Duty Cycle */}
          <div className="border-r border-b border-[var(--border-hairline)] border-t-2 border-t-[var(--accent-neutral-bar)] px-4 py-3.5">
            <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
              Braking Duty Cycle (&gt; <span className="telemetry-num">0</span>)
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span
                className="telemetry-num"
                style={{ color: styles.colorA }}
                data-testid="kpi-braking-a"
              >
                {formatPercent(summary.brakingPctA, 1)}
              </span>
              <span className="text-[11px] font-normal text-[var(--text-disabled)]">vs</span>
              <span
                className="telemetry-num"
                style={{ color: styles.colorB }}
                data-testid="kpi-braking-b"
              >
                {formatPercent(summary.brakingPctB, 1)}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] text-[var(--text-faint)]">
              {styles.labelA} vs {styles.labelB} active-braking distance share
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
