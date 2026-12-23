import { useMemo, useState } from "react";
import { Activity, ArrowUpRight, Filter } from "lucide-react";
import { useNavigate } from "react-router-dom";

import type { AnomalyDirection, AnomalyRecord, DriverPace } from "@/api/client";
import { EChartBox } from "@/components/charts/EChartBox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-red-400" />
            <span>Anomaly Inspector (EWMA Residual & Rolling Z-Score)</span>
          </CardTitle>
          <CardDescription>
            Clean-lap pace spikes sorted by |Z-Score| descending with direct jump to
            distance-aligned telemetry
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <label htmlFor="anomaly-driver-filter" className="sr-only">
              Filter anomalies by driver
            </label>
            <select
              id="anomaly-driver-filter"
              aria-label="Filter anomalies by driver"
              value={driverFilter}
              onChange={(e) => setDriverFilter(e.target.value)}
              className="h-8 rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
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
      </CardHeader>

      <CardContent className="space-y-5">
        <EChartBox
          option={chartOption}
          height={250}
          ariaLabel="Anomaly rolling Z-score and EWMA residual distribution chart"
        />

        {filteredAnomalies.length === 0 ? (
          <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-6 text-center text-xs text-slate-400">
            No clean anomalies match the current driver and direction filters.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[#243042]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  <th className="px-3 py-2 text-right">#</th>
                  <th className="px-3 py-2">Driver</th>
                  <th className="px-3 py-2 text-right">Lap</th>
                  <th className="px-3 py-2">Stint / Tyre</th>
                  <th className="px-3 py-2">Direction</th>
                  <th className="px-3 py-2 text-right">Raw</th>
                  <th className="px-3 py-2 text-right">Fuel-Corr</th>
                  <th className="px-3 py-2 text-right">EWMA</th>
                  <th className="px-3 py-2 text-right">Residual</th>
                  <th className="px-3 py-2 text-right">Z-Score</th>
                  <th className="px-3 py-2 text-right">Track Temp</th>
                  <th className="px-3.5 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D2738]">
                {filteredAnomalies.map((record, idx) => {
                  const compoundStyle = getTyreCompoundStyle(record.compound);
                  const teamColor = driverColorMap.get(record.driver_number) ?? "#64748B";
                  const isFast = record.direction === "FAST";
                  return (
                    <tr
                      key={`${record.driver_number}-${record.lap_number}`}
                      className="transition-colors hover:bg-[#161D29]/60"
                    >
                      <td className="telemetry-num px-3 py-2 text-right text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-3.5 w-1 rounded-full"
                            style={{ backgroundColor: teamColor }}
                          />
                          <span className="telemetry-num font-semibold text-white">
                            {record.name_acronym}
                          </span>
                          <span className="telemetry-num text-[10px] text-slate-500">
                            #{record.driver_number}
                          </span>
                        </div>
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right font-semibold text-slate-200">
                        L{record.lap_number}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${compoundStyle.badgeClass}`}
                        >
                          <span>S{record.stint_number ?? "-"}</span>
                          <span>{compoundStyle.label}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={isFast ? "default" : "destructive"}>
                          {record.direction}
                        </Badge>
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right text-slate-300">
                        {formatLapTime(record.raw_lap_duration_s)}
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right text-slate-200">
                        {formatLapTime(record.fuel_corrected_s)}
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right text-slate-400">
                        {formatLapTime(record.ewma_s)}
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
                      <td className="px-3.5 py-2 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            navigate(
                              `/telemetry?session=${sessionKey}&driverA=${record.driver_number}&lapA=${record.lap_number}`,
                            );
                          }}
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
        )}
      </CardContent>
    </Card>
  );
}
