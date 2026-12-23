import { Filter, Info, ShieldCheck, Zap } from "lucide-react";

import type { AnalyticsConfig, GatingSummary } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatInteger, formatNumber } from "@/lib/utils";

export interface ContextGatingStripProps {
  readonly summary: GatingSummary;
  readonly config: AnalyticsConfig;
  readonly activeNaiveCount?: number;
}

export function ContextGatingStrip({ summary, config, activeNaiveCount }: ContextGatingStripProps) {
  const suppressionPct =
    summary.naive_anomaly_count > 0
      ? Math.round((summary.suppressed_count / summary.naive_anomaly_count) * 100)
      : 0;

  return (
    <Card>
      <CardContent className="space-y-3 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
              Context-Gating Efficiency
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary" className="telemetry-num">
              Fuel {formatNumber(config.fuel_effect_s_per_kg, 3)} s/kg
            </Badge>
            <Badge variant="secondary" className="telemetry-num">
              EWMA alpha={formatNumber(config.ewma_alpha, 2)}
            </Badge>
            <Badge variant="secondary" className="telemetry-num">
              Window W={config.zscore_window} (min {config.min_window_samples})
            </Badge>
            <Badge variant="secondary" className="telemetry-num">
              |z| &gt;= {formatNumber(config.z_threshold, 1)}
            </Badge>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Naive Anomalies</span>
              <Filter className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div
              className="telemetry-num mt-1.5 text-2xl font-semibold text-slate-100"
              data-testid="kpi-naive-anomalies"
            >
              {formatInteger(summary.naive_anomaly_count)}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Flagged without excluding Lap 1, pit, or VSC/flag laps
              {activeNaiveCount !== undefined
                ? ` (${formatInteger(activeNaiveCount)} visible in Naive view)`
                : ""}
            </div>
          </div>

          <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300">
              <span>Suppressed False Alarms</span>
              <Badge variant="success" className="telemetry-num">
                {suppressionPct}% of naive
              </Badge>
            </div>
            <div
              className="telemetry-num mt-1.5 text-2xl font-semibold text-emerald-300"
              data-testid="kpi-suppressed-anomalies"
            >
              {formatInteger(summary.suppressed_count)}
            </div>
            <div className="mt-1 text-[11px] text-emerald-200/80">
              Non-representative pit, Lap 1, and VSC/flag spikes filtered out
            </div>
          </div>

          <div className="rounded-md border border-sky-500/35 bg-sky-500/10 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-sky-300">
              <span>Gated Clean Anomalies</span>
              <Zap className="h-3.5 w-3.5 text-sky-300" />
            </div>
            <div
              className="telemetry-num mt-1.5 text-2xl font-semibold text-sky-300"
              data-testid="kpi-gated-anomalies"
            >
              {formatInteger(summary.gated_anomaly_count)}
            </div>
            <div className="mt-1 text-[11px] text-sky-200/80">
              Genuine racing-lap pace breaks on rolling EWMA residuals
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-md border border-[#1E293B] bg-[#0B0F16] px-3 py-2 text-[11px] text-slate-400">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
          <p>
            <span className="font-medium text-slate-200">Variance unmasking:</span> Removing extreme
            VSC/SC/pit outliers tightens trailing rolling-window variance, simultaneously
            suppressing false alarms and unmasking genuine clean-lap pace shifts that naive
            detectors miss.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
