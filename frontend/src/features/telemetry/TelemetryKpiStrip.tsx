import { AlertTriangle, CheckCircle2, Gauge, Info, OctagonAlert, Zap } from "lucide-react";

import type { TelemetryCompareResponse } from "@/api/client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  resolveTelemetryTraceStyles,
  type TelemetryKpiSummary,
} from "@/features/telemetry/telemetryTransforms";
import {
  describeDataQualityWarning,
  formatDistanceM,
  formatInteger,
  formatNumber,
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

  const isSectorAnchored = comparison.normalization_mode === "sector_anchored";
  const speedDiff =
    summary.peakSpeedAKph !== null && summary.peakSpeedBKph !== null
      ? summary.peakSpeedBKph - summary.peakSpeedAKph
      : null;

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
      {/* Alignment Metadata Strip */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={isSectorAnchored ? "success" : "warning"}
              className="telemetry-num"
              data-testid="normalization-mode-badge"
            >
              {isSectorAnchored ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : (
                <AlertTriangle className="h-3 w-3" />
              )}
              <span>mode: {comparison.normalization_mode}</span>
            </Badge>
            <Badge variant="secondary" className="telemetry-num">
              Ref: {formatDistanceM(comparison.reference_distance_m, 1)}
            </Badge>
            <Badge variant="outline" className="telemetry-num">
              Raw A: {formatDistanceM(comparison.raw_integrated_distance_a_m, 1)}
              {summary.distanceDiscrepancyAPct !== null
                ? ` (${formatNumber(summary.distanceDiscrepancyAPct, 2)}%)`
                : ""}
            </Badge>
            <Badge variant="outline" className="telemetry-num">
              Raw B: {formatDistanceM(comparison.raw_integrated_distance_b_m, 1)}
              {summary.distanceDiscrepancyBPct !== null
                ? ` (${formatNumber(summary.distanceDiscrepancyBPct, 2)}%)`
                : ""}
            </Badge>
            <Badge variant="outline" className="telemetry-num">
              Samples: {formatInteger(comparison.sample_count_a)} /{" "}
              {formatInteger(comparison.sample_count_b)}
            </Badge>
            <Badge variant="outline" className="telemetry-num">
              Grid: {formatInteger(comparison.point_count)} pts
            </Badge>
          </div>

          {summary.allDrsNull ? (
            <Badge
              variant="secondary"
              className="gap-1.5 text-slate-300"
              data-testid="drs-null-note"
              title="OpenF1 2026 car_data emits null legacy DRS values under active-aero regulations."
            >
              <Info className="h-3 w-3 text-sky-400" />
              <span>DRS: null (2026 Active-Aero Schema)</span>
            </Badge>
          ) : null}
        </CardContent>
      </Card>

      {/* Alignment Warnings Banner */}
      {comparison.warnings.length > 0 ? (
        <Alert variant="warning" data-testid="telemetry-warnings-banner">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="flex flex-wrap items-center gap-2">
            <span>Telemetry Alignment Warnings</span>
            {comparison.warnings.map((code) => (
              <Badge key={code} variant="warning" className="telemetry-num">
                {code}
              </Badge>
            ))}
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-1">
            {comparison.warnings.map((code) => {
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

      {/* 4 Pit-Wall Telemetry KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#243042] bg-[#11161F] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>
              Net Delta ({styles.labelB} - {styles.labelA})
            </span>
            <Badge
              variant={summary.deltaEndS !== null && summary.deltaEndS >= 0 ? "success" : "warning"}
            >
              {netLeaderLabel}
            </Badge>
          </div>
          <div
            className={`telemetry-num mt-1.5 text-xl font-semibold ${
              summary.deltaEndS !== null && summary.deltaEndS >= 0
                ? "text-emerald-300"
                : "text-amber-300"
            }`}
            data-testid="kpi-net-delta"
          >
            {formatSignedDelta(summary.deltaEndS, 4)}
          </div>
          <div className="telemetry-num mt-1.5 space-y-0.5 text-[11px] text-slate-400">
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

        <div className="rounded-lg border border-[#243042] bg-[#11161F] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>Peak Speed (km/h)</span>
            <Gauge className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-base font-semibold">
            <span style={{ color: styles.colorA }} data-testid="kpi-peak-speed-a">
              {formatSpeedKph(summary.peakSpeedAKph)}
            </span>
            <span className="text-xs text-slate-500">vs</span>
            <span style={{ color: styles.colorB }} data-testid="kpi-peak-speed-b">
              {formatSpeedKph(summary.peakSpeedBKph)}
            </span>
          </div>
          <div className="telemetry-num mt-1.5 space-y-0.5 text-[11px] text-slate-400">
            <div>
              {styles.labelA} @ {formatDistanceM(summary.peakSpeedADistanceM)} | {styles.labelB} @{" "}
              {formatDistanceM(summary.peakSpeedBDistanceM)}
            </div>
            <div>
              Trap delta (B - A):{" "}
              <span className="text-slate-200">
                {speedDiff !== null
                  ? `${speedDiff >= 0 ? "+" : ""}${speedDiff.toFixed(1)} km/h`
                  : "-"}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[#243042] bg-[#11161F] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>Full Throttle (&gt;= 98%)</span>
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-base font-semibold">
            <span style={{ color: styles.colorA }} data-testid="kpi-throttle-a">
              {formatPercent(summary.fullThrottlePctA, 1)}
            </span>
            <span className="text-xs text-slate-500">vs</span>
            <span style={{ color: styles.colorB }} data-testid="kpi-throttle-b">
              {formatPercent(summary.fullThrottlePctB, 1)}
            </span>
          </div>
          <div className="telemetry-num mt-1.5 text-[11px] text-slate-400">
            <div>
              {styles.labelA} vs {styles.labelB} full-power distance share
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[#243042] bg-[#11161F] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
            <span>Braking Duty Cycle (&gt; 0)</span>
            <OctagonAlert className="h-3.5 w-3.5 text-red-400" />
          </div>
          <div className="telemetry-num mt-1.5 flex items-baseline justify-between gap-2 text-base font-semibold">
            <span style={{ color: styles.colorA }} data-testid="kpi-braking-a">
              {formatPercent(summary.brakingPctA, 1)}
            </span>
            <span className="text-xs text-slate-500">vs</span>
            <span style={{ color: styles.colorB }} data-testid="kpi-braking-b">
              {formatPercent(summary.brakingPctB, 1)}
            </span>
          </div>
          <div className="telemetry-num mt-1.5 text-[11px] text-slate-400">
            <div>
              {styles.labelA} vs {styles.labelB} active-braking distance share
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
