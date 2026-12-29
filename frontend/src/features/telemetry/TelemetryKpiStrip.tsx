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

export interface TelemetryKpiStripProps {
  readonly comparison: TelemetryCompareResponse;
  readonly summary: TelemetryKpiSummary;
}

export function TelemetryKpiStrip({ comparison, summary }: TelemetryKpiStripProps) {
  const styles = resolveTelemetryTraceStyles(
    comparison.driver_a,
    comparison.lap_a,
    comparison.driver_b,
    comparison.lap_b,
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
          <AlertDescription className="space-y-1 text-amber-100/85">
            {comparison.warnings.map((code) => {
              const info = describeDataQualityWarning(code);
              return (
                <p key={code} className="text-xs">
                  <span className="font-medium text-amber-200">{info.title}:</span>{" "}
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
        className="overflow-hidden rounded-sm border border-[#222227] bg-[#111114]"
      >
        <div className="-mr-px -mb-px grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {/* 1. Net Delta */}
          <div className="border-r border-b border-[#222227] border-t-2 border-t-[#E10600] px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="telemetry-num text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
                Net Delta ({styles.labelB} - {styles.labelA})
              </span>
              <span
                className={`telemetry-num text-[10px] font-medium ${
                  isDriverAFaster ? "text-emerald-300" : "text-amber-300"
                }`}
              >
                {netLeaderLabel}
              </span>
            </div>
            <div
              className={`telemetry-num mt-1.5 text-xl font-semibold ${
                isDriverAFaster ? "text-emerald-300" : "text-amber-300"
              }`}
              data-testid="kpi-net-delta"
            >
              {formatSignedDelta(summary.deltaEndS, 4)}
            </div>
            <div className="telemetry-num mt-1.5 space-y-0.5 text-[11px] text-[#71717A]">
              <div>
                Start {formatSignedDelta(summary.deltaStartS, 3)} | Mid{" "}
                {formatSignedDelta(summary.deltaMidS, 3)}
              </div>
              <div>
                Range {formatSignedDelta(summary.minDeltaS, 3)} (
                {formatDistanceM(summary.minDeltaDistanceM)}) to{" "}
                {formatSignedDelta(summary.maxDeltaS, 3)} (
                {formatDistanceM(summary.maxDeltaDistanceM)})
              </div>
            </div>
          </div>

          {/* 2. Peak Speed */}
          <div className="border-r border-b border-[#222227] border-t-2 border-t-[#3F3F46] px-4 py-3.5">
            <div className="telemetry-num text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
              Peak Speed (km/h)
            </div>
            <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span style={{ color: styles.colorA }} data-testid="kpi-peak-speed-a">
                {formatSpeedKph(summary.peakSpeedAKph)}
              </span>
              <span className="text-[11px] font-normal text-[#52525B]">vs</span>
              <span style={{ color: styles.colorB }} data-testid="kpi-peak-speed-b">
                {formatSpeedKph(summary.peakSpeedBKph)}
              </span>
            </div>
            <div className="telemetry-num mt-1.5 space-y-0.5 text-[11px] text-[#71717A]">
              <div>
                {styles.labelA} @ {formatDistanceM(summary.peakSpeedADistanceM)} | {styles.labelB} @{" "}
                {formatDistanceM(summary.peakSpeedBDistanceM)}
              </div>
              <div>
                Trap delta (B - A):{" "}
                <span className="text-[#D4D4D8]">
                  {speedDiff !== null
                    ? `${speedDiff >= 0 ? "+" : ""}${speedDiff.toFixed(1)} km/h`
                    : "-"}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Full Throttle */}
          <div className="border-r border-b border-[#222227] border-t-2 border-t-[#3F3F46] px-4 py-3.5">
            <div className="telemetry-num text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
              Full Throttle (&gt;= 98%)
            </div>
            <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span style={{ color: styles.colorA }} data-testid="kpi-throttle-a">
                {formatPercent(summary.fullThrottlePctA, 1)}
              </span>
              <span className="text-[11px] font-normal text-[#52525B]">vs</span>
              <span style={{ color: styles.colorB }} data-testid="kpi-throttle-b">
                {formatPercent(summary.fullThrottlePctB, 1)}
              </span>
            </div>
            <div className="telemetry-num mt-1.5 text-[11px] text-[#71717A]">
              {styles.labelA} vs {styles.labelB} full-power distance share
            </div>
          </div>

          {/* 4. Braking Duty Cycle */}
          <div className="border-r border-b border-[#222227] border-t-2 border-t-[#3F3F46] px-4 py-3.5">
            <div className="telemetry-num text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
              Braking Duty Cycle (&gt; 0)
            </div>
            <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-lg font-semibold">
              <span style={{ color: styles.colorA }} data-testid="kpi-braking-a">
                {formatPercent(summary.brakingPctA, 1)}
              </span>
              <span className="text-[11px] font-normal text-[#52525B]">vs</span>
              <span style={{ color: styles.colorB }} data-testid="kpi-braking-b">
                {formatPercent(summary.brakingPctB, 1)}
              </span>
            </div>
            <div className="telemetry-num mt-1.5 text-[11px] text-[#71717A]">
              {styles.labelA} vs {styles.labelB} active-braking distance share
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
