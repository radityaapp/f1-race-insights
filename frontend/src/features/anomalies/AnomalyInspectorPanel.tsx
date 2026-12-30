import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useNavigate } from "react-router-dom";

import type { AnomalyDirection, AnomalyRecord, DriverPace } from "@/api/client";
import { EChartBox } from "@/components/charts/EChartBox";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  buildAnomalyChartOption,
  filterAndSortAnomalies,
  type AnomalyChartMetric,
} from "@/features/pace/paceTransforms";
import { getTyreCompoundStyle, normalizeTeamColor } from "@/lib/f1Theme";
import { formatLapTime, formatSignedDelta, formatTempC, formatZScore } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

export interface AnomalyInspectorPanelProps {
  readonly sessionKey: number;
  readonly anomalies: readonly AnomalyRecord[];
  readonly drivers: readonly DriverPace[];
  readonly zThreshold: number;
  readonly totalRaceLaps: number;
}

export function AnomalyInspectorPanel({
  sessionKey,
  anomalies,
  drivers,
  zThreshold,
  totalRaceLaps,
}: AnomalyInspectorPanelProps) {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const [driverFilter, setDriverFilter] = useState<string>("ALL");
  const [directionFilter, setDirectionFilter] = useState<"ALL" | AnomalyDirection>("ALL");
  const [chartMetric, setChartMetric] = useState<AnomalyChartMetric>("z_score");

  const driverColorMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of drivers) {
      map.set(d.driver.driver_number, normalizeTeamColor(d.driver.team_colour, theme));
    }
    return map;
  }, [drivers, theme]);

  const driverOptions = useMemo(() => {
    const seen = new Map<number, string>();
    for (const d of drivers) {
      seen.set(d.driver.driver_number, d.driver.name_acronym);
    }
    for (const a of anomalies) {
      if (!seen.has(a.driver_number)) {
        seen.set(a.driver_number, a.name_acronym);
      }
    }
    return [...seen.entries()].sort((a, b) => a[0] - b[0]);
  }, [anomalies, drivers]);

  const filteredAnomalies = useMemo(() => {
    const parsedDriver = driverFilter === "ALL" ? null : Number.parseInt(driverFilter, 10);
    return filterAndSortAnomalies(anomalies, {
      driverNumber: parsedDriver !== null && Number.isInteger(parsedDriver) ? parsedDriver : null,
      direction: directionFilter,
    });
  }, [anomalies, driverFilter, directionFilter]);

  const chartOption = useMemo(
    () =>
      buildAnomalyChartOption({
        anomalies: filteredAnomalies,
        metric: chartMetric,
        zThreshold,
        totalRaceLaps,
        theme,
      }),
    [filteredAnomalies, chartMetric, zThreshold, totalRaceLaps, theme],
  );

  return (
    <section
      aria-label="Anomaly Inspector"
      className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-5 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
            <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
              /
            </span>
            Anomaly Inspector (EWMA Residual & Rolling Z-Score)
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
            Clean-lap pace spikes sorted by |Z-Score| descending with direct jump to
            distance-aligned telemetry
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label htmlFor="anomaly-driver-filter" className="sr-only">
              Filter anomalies by driver
            </label>
            <select
              id="anomaly-driver-filter"
              aria-label="Filter anomalies by driver"
              value={driverFilter}
              onChange={(e) => setDriverFilter(e.target.value)}
              className="h-8 rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
            >
              <option value="ALL">All Drivers ({anomalies.length})</option>
              {driverOptions.map(([num, code]) => (
                <option key={num} value={String(num)}>
                  {code} (#{num})
                </option>
              ))}
            </select>
          </div>

          <Tabs
            value={directionFilter}
            onValueChange={(val) => {
              if (val === "ALL" || val === "SLOW" || val === "FAST") {
                setDirectionFilter(val);
              }
            }}
          >
            <TabsList>
              <TabsTrigger value="ALL">All</TabsTrigger>
              <TabsTrigger value="SLOW">SLOW</TabsTrigger>
              <TabsTrigger value="FAST">FAST</TabsTrigger>
            </TabsList>
          </Tabs>

          <Tabs
            value={chartMetric}
            onValueChange={(val) => {
              if (val === "z_score" || val === "ewma_residual_s") {
                setChartMetric(val);
              }
            }}
          >
            <TabsList>
              <TabsTrigger value="z_score">Z-Score</TabsTrigger>
              <TabsTrigger value="ewma_residual_s">Residual (s)</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>

      <div className="px-4 py-4">
        <EChartBox
          option={chartOption}
          height={250}
          ariaLabel="Anomaly rolling Z-score and EWMA residual distribution chart"
        />
      </div>

      {filteredAnomalies.length === 0 ? (
        <div className="border-t border-[var(--border-hairline)] px-5 py-8 text-center text-xs text-[var(--text-faint)]">
          No clean anomalies match the current driver and direction filters.
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-[var(--border-hairline)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                <th className="px-4 py-2.5 text-right">#</th>
                <th className="px-3 py-2.5">Driver</th>
                <th className="px-3 py-2.5 text-right">Lap</th>
                <th className="px-3 py-2.5">Stint / Tyre</th>
                <th className="px-3 py-2.5">Direction</th>
                <th className="px-3 py-2.5 text-right">Raw</th>
                <th className="px-3 py-2.5 text-right">Fuel-Corr</th>
                <th className="px-3 py-2.5 text-right">EWMA</th>
                <th className="px-3 py-2.5 text-right">Residual</th>
                <th className="px-3 py-2.5 text-right">Z-Score</th>
                <th className="px-3 py-2.5 text-right">Track Temp</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredAnomalies.map((record, idx) => {
                const compoundStyle = getTyreCompoundStyle(record.compound);
                const teamColor = driverColorMap.get(record.driver_number) ?? "#71717A";
                const isFast = record.direction === "FAST";
                return (
                  <tr
                    key={`${record.driver_number}-${record.lap_number}`}
                    className="transition-colors hover:bg-[var(--bg-row-hover)]"
                  >
                    <td className="telemetry-num px-4 py-2 text-right text-[var(--text-faint)]">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-4 w-[3px] shrink-0"
                          style={{ backgroundColor: teamColor }}
                          aria-hidden="true"
                        />
                        <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                          {record.name_acronym}
                        </span>
                        <span className="telemetry-num text-[10px] text-[var(--text-faint)]">
                          #{record.driver_number}
                        </span>
                      </div>
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right font-semibold text-[var(--text-primary)]">
                      L{record.lap_number}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${compoundStyle.badgeClass}`}
                      >
                        <span className="telemetry-num">S{record.stint_number ?? "-"}</span>
                        <span>{compoundStyle.label}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          isFast
                            ? "border-[var(--status-info-border)] bg-[var(--status-info-bg)] text-[var(--status-info)]"
                            : "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] text-[var(--status-danger)]"
                        }`}
                      >
                        {record.direction}
                      </span>
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[var(--text-muted)]">
                      {formatLapTime(record.raw_lap_duration_s)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[var(--text-primary)]">
                      {formatLapTime(record.fuel_corrected_s)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[var(--text-faint)]">
                      {formatLapTime(record.ewma_s)}
                    </td>
                    <td
                      className={`telemetry-num px-3 py-2 text-right font-medium ${
                        isFast ? "text-[var(--status-info)]" : "text-[var(--status-danger)]"
                      }`}
                    >
                      {formatSignedDelta(record.ewma_residual_s)}
                    </td>
                    <td
                      className={`telemetry-num px-3 py-2 text-right font-semibold ${
                        isFast ? "text-[var(--status-info)]" : "text-[var(--status-danger)]"
                      }`}
                    >
                      {formatZScore(record.z_score)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[var(--text-secondary)]">
                      {formatTempC(record.nearest_weather?.track_temperature_c)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-[var(--border-strong)] bg-[var(--bg-control)] px-2 text-[10px] tracking-wide text-[var(--text-primary)] hover:border-[#E10600]/70 hover:bg-[var(--bg-surface-elevated)]"
                        onClick={() => {
                          navigate(
                            `/telemetry?session=${sessionKey}&driverA=${record.driver_number}&lapA=${record.lap_number}`,
                          );
                        }}
                      >
                        <span>Inspect Lap</span>
                        <ArrowUpRight className="h-3 w-3 text-[#E10600]" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
