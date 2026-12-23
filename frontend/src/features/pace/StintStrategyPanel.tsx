import { Layers } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatStintSummaryTooltip,
  type DriverStintTimelineRow,
} from "@/features/pace/paceTransforms";
import { TYRE_COMPOUND_PALETTE } from "@/lib/f1Theme";
import { formatDegradationSlope, formatLapTime } from "@/lib/utils";

export interface StintStrategyPanelProps {
  readonly rows: readonly DriverStintTimelineRow[];
  readonly totalRaceLaps: number;
}

export function StintStrategyPanel({ rows, totalRaceLaps }: StintStrategyPanelProps) {
  const safeMaxLap = Math.max(1, totalRaceLaps);
  const lapTicks = [
    1,
    Math.round(safeMaxLap * 0.25),
    Math.round(safeMaxLap * 0.5),
    Math.round(safeMaxLap * 0.75),
    safeMaxLap,
  ];
  const uniqueTicks = [...new Set(lapTicks)];

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-sky-400" />
            <span>Stint Strategy & Tyre Degradation</span>
          </CardTitle>
          <CardDescription>
            Compound strategy bars across {safeMaxLap} race laps with linear OLS degradation slopes
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const).map((key) => {
            const style = TYRE_COMPOUND_PALETTE[key];
            return (
              <span
                key={key}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold tracking-wider ${style.badgeClass}`}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: style.hex }} />
                {style.label}
              </span>
            );
          })}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {rows.length === 0 ? (
          <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-6 text-center text-xs text-slate-400">
            Select at least one driver to inspect stint timelines and tyre degradation.
          </div>
        ) : (
          <>
            {/* Horizontal Timeline Bars */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                <div className="w-24 shrink-0 font-medium tracking-wider uppercase">Driver</div>
                <div className="relative flex-1">
                  <div className="telemetry-num flex justify-between">
                    {uniqueTicks.map((tick) => (
                      <span key={tick}>L{tick}</span>
                    ))}
                  </div>
                </div>
                <div className="hidden w-24 shrink-0 text-right font-medium tracking-wider uppercase sm:block">
                  Mean FC
                </div>
              </div>

              {rows.map((row) => (
                <div key={row.driverNumber} className="flex items-center gap-3">
                  <div className="flex w-24 shrink-0 items-center gap-2">
                    <span
                      className="h-5 w-1 shrink-0 rounded-full"
                      style={{ backgroundColor: row.teamColor }}
                    />
                    <span className="telemetry-num text-xs font-semibold text-white">
                      {row.nameAcronym}
                    </span>
                    <span className="telemetry-num text-[10px] text-slate-500">
                      #{row.driverNumber}
                    </span>
                  </div>

                  <div
                    className="relative h-7 flex-1 overflow-hidden rounded border border-[#243042] bg-[#0B0F16]"
                    aria-label={`${row.nameAcronym} stint strategy timeline`}
                  >
                    {row.stints.map((stint) => {
                      const isLightBar = stint.style.key === "HARD" || stint.style.key === "MEDIUM";
                      return (
                        <div
                          key={stint.stintNumber}
                          title={formatStintSummaryTooltip(stint)}
                          style={{
                            left: `${stint.leftPct}%`,
                            width: `${stint.widthPct}%`,
                            backgroundColor: stint.style.hex,
                          }}
                          className={`absolute top-0.5 bottom-0.5 flex items-center justify-between overflow-hidden rounded-[3px] border border-[#090B0F]/70 px-1.5 text-[10px] font-bold ${
                            isLightBar ? "text-slate-950" : "text-white"
                          }`}
                        >
                          <span className="truncate">
                            {stint.style.shortCode} L{stint.lapStart}-{stint.lapEnd}
                          </span>
                          {stint.widthPct >= 22 && stint.degradationSlope !== null ? (
                            <span className="telemetry-num ml-1 hidden text-[9px] font-semibold opacity-90 md:inline">
                              {stint.degradationSlope >= 0 ? "+" : ""}
                              {stint.degradationSlope.toFixed(3)}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  <div className="telemetry-num hidden w-24 shrink-0 text-right text-xs text-slate-300 sm:block">
                    {formatLapTime(row.meanFuelCorrectedS)}
                  </div>
                </div>
              ))}
            </div>

            {/* Detailed Stint Degradation Table */}
            <div className="overflow-x-auto rounded-md border border-[#243042]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#243042] bg-[#0D1118] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                    <th className="px-3.5 py-2">Driver</th>
                    <th className="px-3 py-2 text-right">Stint</th>
                    <th className="px-3 py-2">Compound</th>
                    <th className="px-3 py-2">Laps</th>
                    <th className="px-3 py-2 text-right">Age</th>
                    <th className="px-3 py-2 text-right">Clean / Total</th>
                    <th className="px-3 py-2 text-right">Mean FC</th>
                    <th className="px-3 py-2 text-right">Best FC</th>
                    <th className="px-3 py-2 text-right">Degradation</th>
                    <th className="px-3.5 py-2 text-right">Anomalies</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2738]">
                  {rows.flatMap((row) =>
                    row.stints.map((stint) => {
                      const slope = stint.degradationSlope;
                      const slopeClass =
                        slope === null
                          ? "text-slate-400"
                          : slope >= 0.13
                            ? "text-red-300"
                            : slope <= 0.08
                              ? "text-emerald-300"
                              : "text-amber-200";
                      return (
                        <tr
                          key={`${row.driverNumber}-${stint.stintNumber}`}
                          className="transition-colors hover:bg-[#161D29]/60"
                        >
                          <td className="px-3.5 py-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3.5 w-1 rounded-full"
                                style={{ backgroundColor: row.teamColor }}
                              />
                              <span className="telemetry-num font-semibold text-white">
                                {row.nameAcronym}
                              </span>
                            </div>
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-300">
                            S{stint.stintNumber}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${stint.style.badgeClass}`}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: stint.style.hex }}
                              />
                              {stint.style.label}
                            </span>
                          </td>
                          <td className="telemetry-num px-3 py-2 text-slate-300">
                            L{stint.lapStart}-L{stint.lapEnd}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-400">
                            {stint.tyreAgeAtStart !== null ? stint.tyreAgeAtStart : "-"}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-300">
                            {stint.cleanLaps}/{stint.totalLaps}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-slate-200">
                            {formatLapTime(stint.meanFuelCorrectedS)}
                          </td>
                          <td className="telemetry-num px-3 py-2 text-right text-sky-300">
                            {formatLapTime(stint.bestFuelCorrectedS)}
                          </td>
                          <td
                            className={`telemetry-num px-3 py-2 text-right font-medium ${slopeClass}`}
                          >
                            {formatDegradationSlope(slope)}
                          </td>
                          <td className="telemetry-num px-3.5 py-2 text-right">
                            {stint.anomalyCount > 0 ? (
                              <Badge variant="warning" className="telemetry-num">
                                {stint.anomalyCount}
                              </Badge>
                            ) : (
                              <span className="text-slate-500">0</span>
                            )}
                          </td>
                        </tr>
                      );
                    }),
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
