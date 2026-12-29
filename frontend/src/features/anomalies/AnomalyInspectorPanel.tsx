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
  const navigate = useNavigate();
  const [driverFilter, setDriverFilter] = useState<string>("ALL");
  const [directionFilter, setDirectionFilter] = useState<"ALL" | AnomalyDirection>("ALL");
  const [chartMetric, setChartMetric] = useState<AnomalyChartMetric>("z_score");

  const driverColorMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of drivers) {
      map.set(d.driver.driver_number, normalizeTeamColor(d.driver.team_colour));
    }
    return map;
  }, [drivers]);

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
      }),
    [filteredAnomalies, chartMetric, zThreshold, totalRaceLaps],
  );

  return (
    <section
      aria-label="Anomaly Inspector"
      className="rounded-sm border border-[#222227] bg-[#111114]"
    >
      <div className="flex flex-col gap-3 border-b border-[#222227] px-5 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="telemetry-num text-[11px] font-semibold tracking-[0.14em] text-[#A1A1AA] uppercase">
            <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
              /
            </span>
            Anomaly Inspector (EWMA Residual & Rolling Z-Score)
          </h2>
          <p className="mt-0.5 text-[11px] text-[#71717A]">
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
              className="telemetry-num h-8 rounded-sm border border-[#2E2E35] bg-[#09090B] px-2.5 text-xs text-[#F4F4F5] transition-colors hover:border-[#3F3F46] focus:outline-none focus-visible:border-[#71717A]"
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
        <div className="border-t border-[#222227] px-5 py-8 text-center text-xs text-[#71717A]">
          No clean anomalies match the current driver and direction filters.
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-[#222227]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="telemetry-num border-b border-[#222227] bg-[#0D0D10] text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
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
            <tbody className="divide-y divide-[#222227]">
              {filteredAnomalies.map((record, idx) => {
                const compoundStyle = getTyreCompoundStyle(record.compound);
                const teamColor = driverColorMap.get(record.driver_number) ?? "#71717A";
                const isFast = record.direction === "FAST";
                return (
                  <tr
                    key={`${record.driver_number}-${record.lap_number}`}
                    className="transition-colors hover:bg-[#18181C]/80"
                  >
                    <td className="telemetry-num px-4 py-2 text-right text-[#71717A]">{idx + 1}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-4 w-[3px] shrink-0"
                          style={{ backgroundColor: teamColor }}
                          aria-hidden="true"
                        />
                        <span className="font-display text-sm font-bold tracking-wider text-[#F4F4F5] uppercase">
                          {record.name_acronym}
                        </span>
                        <span className="telemetry-num text-[10px] text-[#71717A]">
                          #{record.driver_number}
                        </span>
                      </div>
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right font-semibold text-[#F4F4F5]">
                      L{record.lap_number}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`telemetry-num inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${compoundStyle.badgeClass}`}
                      >
                        <span>S{record.stint_number ?? "-"}</span>
                        <span>{compoundStyle.label}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`telemetry-num inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          isFast
                            ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                            : "border-[#E10600]/45 bg-[#E10600]/12 text-[#FF6B66]"
                        }`}
                      >
                        {record.direction}
                      </span>
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[#A1A1AA]">
                      {formatLapTime(record.raw_lap_duration_s)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[#F4F4F5]">
                      {formatLapTime(record.fuel_corrected_s)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[#71717A]">
                      {formatLapTime(record.ewma_s)}
                    </td>
                    <td
                      className={`telemetry-num px-3 py-2 text-right font-medium ${
                        isFast ? "text-sky-300" : "text-[#FF6B66]"
                      }`}
                    >
                      {formatSignedDelta(record.ewma_residual_s)}
                    </td>
                    <td
                      className={`telemetry-num px-3 py-2 text-right font-semibold ${
                        isFast ? "text-sky-300" : "text-[#FF6B66]"
                      }`}
                    >
                      {formatZScore(record.z_score)}
                    </td>
                    <td className="telemetry-num px-3 py-2 text-right text-[#D4D4D8]">
                      {formatTempC(record.nearest_weather?.track_temperature_c)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-[#2E2E35] bg-[#09090B] px-2 text-[10px] tracking-wide text-[#F4F4F5] hover:border-[#E10600]/70 hover:bg-[#18181C]"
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
