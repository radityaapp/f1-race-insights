import type { AnalyticsConfig, GatingSummary } from "@/api/client";
import { formatInteger, formatNumber } from "@/lib/utils";

export interface ContextGatingStripProps {
  readonly summary: GatingSummary;
  readonly config: AnalyticsConfig;
  readonly activeNaiveCount?: number;
}

export function ContextGatingStrip({ summary, config, activeNaiveCount }: ContextGatingStripProps) {
  const suppressionPct =
    summary.naive_anomaly_count > 0
      ? ((summary.suppressed_count / summary.naive_anomaly_count) * 100).toFixed(1)
      : "0.0";

  return (
    <section
      aria-label="Context-Gating Efficiency"
      className="rounded-sm border border-[#222227] bg-[#111114]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222227] px-5 py-3">
        <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[#A1A1AA] uppercase">
          <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
            /
          </span>
          Context-Gating Efficiency
        </h2>

        <div className="telemetry-num flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#71717A]">
          <span>Fuel {formatNumber(config.fuel_effect_s_per_kg, 3)} s/kg</span>
          <span className="text-[#2E2E35]" aria-hidden="true">
            |
          </span>
          <span>EWMA alpha={formatNumber(config.ewma_alpha, 2)}</span>
          <span className="text-[#2E2E35]" aria-hidden="true">
            |
          </span>
          <span>
            Window W={config.zscore_window} (min {config.min_window_samples})
          </span>
          <span className="text-[#2E2E35]" aria-hidden="true">
            |
          </span>
          <span>|z| &gt;= {formatNumber(config.z_threshold, 1)}</span>
        </div>
      </div>

      <div className="grid divide-y divide-[#222227] md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="border-t-2 border-t-[#3F3F46] px-5 py-4">
          <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
            Naive Anomalies
          </div>
          <div
            className="telemetry-num mt-1.5 text-2xl font-semibold text-[#F4F4F5]"
            data-testid="kpi-naive-anomalies"
          >
            {formatInteger(summary.naive_anomaly_count)}
          </div>
          <div className="mt-1 text-[11px] text-[#71717A]">
            Flagged without excluding Lap 1, pit, or VSC/flag laps
            {activeNaiveCount !== undefined ? (
              <>
                {" "}
                (<span className="telemetry-num">{formatInteger(activeNaiveCount)}</span> visible in
                Naive view)
              </>
            ) : (
              ""
            )}
          </div>
        </div>

        <div className="border-t-2 border-t-[#E10600] px-5 py-4">
          <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
            Suppressed False Alarms
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5">
            <span
              className="telemetry-num text-2xl font-semibold text-[#F4F4F5]"
              data-testid="kpi-suppressed-anomalies"
            >
              {formatInteger(summary.suppressed_count)}
            </span>
            <span className="telemetry-num text-xs font-medium text-[#E10600]">
              {suppressionPct}% of naive
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#71717A]">
            Non-representative pit, Lap 1, and VSC/flag spikes filtered out
          </div>
        </div>

        <div className="border-t-2 border-t-[#F4F4F5] px-5 py-4">
          <div className="text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
            Gated Clean Anomalies
          </div>
          <div
            className="telemetry-num mt-1.5 text-2xl font-semibold text-[#F4F4F5]"
            data-testid="kpi-gated-anomalies"
          >
            {formatInteger(summary.gated_anomaly_count)}
          </div>
          <div className="mt-1 text-[11px] text-[#71717A]">
            Genuine racing-lap pace breaks on rolling EWMA residuals
          </div>
        </div>
      </div>

      <div className="border-t border-[#222227] bg-[#0D0D10] px-5 py-2.5 text-[11px] text-[#A1A1AA]">
        <span className="font-medium text-[#F4F4F5]">Variance unmasking:</span> Removing extreme
        VSC/SC/pit outliers tightens trailing rolling-window variance, simultaneously suppressing
        false alarms and unmasking genuine clean-lap pace shifts that naive detectors miss.
      </div>
    </section>
  );
}
