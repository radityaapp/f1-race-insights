import { Badge } from "@/components/ui/badge";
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
    <section
      aria-label="Stint Strategy and Tyre Degradation"
      className="rounded-sm border border-[#222227] bg-[#111114]"
    >
      <div className="flex flex-col gap-3 border-b border-[#222227] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="telemetry-num text-[11px] font-semibold tracking-[0.14em] text-[#A1A1AA] uppercase">
            <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
              /
            </span>
            Stint Strategy & Tyre Degradation
          </h2>
          <p className="mt-0.5 text-[11px] text-[#71717A]">
            Compound strategy across {safeMaxLap} race laps with linear OLS degradation slopes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const).map((key) => {
            const style = TYRE_COMPOUND_PALETTE[key];
            return (
              <span
                key={key}
                className="telemetry-num inline-flex items-center gap-1.5 rounded-sm border border-[#222227] bg-[#09090B] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[#A1A1AA]"
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: style.hex }} />
                {style.label}
              </span>
            );
          })}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-[#71717A]">
          Select at least one driver to inspect stint timelines and tyre degradation.
        </div>
      ) : (
        <>
          {/* Horizontal Timeline Bars */}
          <div className="space-y-2.5 px-5 py-4">
            <div className="telemetry-num flex items-center gap-3 text-[10px] text-[#71717A]">
              <div className="w-24 shrink-0 font-medium tracking-wider uppercase">Driver</div>
              <div className="relative flex-1">
                <div className="flex justify-between">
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
                    className="h-5 w-[3px] shrink-0"
                    style={{ backgroundColor: row.teamColor }}
                    aria-hidden="true"
                  />
                  <span className="font-display text-sm font-bold tracking-wider text-[#F4F4F5] uppercase">
                    {row.nameAcronym}
                  </span>
                  <span className="telemetry-num text-[10px] text-[#71717A]">
                    #{row.driverNumber}
                  </span>
                </div>

                <div
                  className="relative h-7 flex-1 overflow-hidden rounded-sm border border-[#222227] bg-[#09090B]"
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
                        className={`telemetry-num absolute top-0.5 bottom-0.5 flex items-center justify-between overflow-hidden rounded-[2px] border border-[#09090B]/80 px-1.5 text-[10px] font-bold ${
                          isLightBar ? "text-[#09090B]" : "text-white"
                        }`}
                      >
                        <span className="truncate">
                          {stint.style.shortCode} L{stint.lapStart}-{stint.lapEnd}
                        </span>
                        {stint.widthPct >= 22 && stint.degradationSlope !== null ? (
                          <span className="ml-1 hidden text-[9px] font-semibold opacity-90 md:inline">
                            {stint.degradationSlope >= 0 ? "+" : ""}
                            {stint.degradationSlope.toFixed(3)}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <div className="telemetry-num hidden w-24 shrink-0 text-right text-xs text-[#D4D4D8] sm:block">
                  {formatLapTime(row.meanFuelCorrectedS)}
                </div>
              </div>
            ))}
          </div>

          {/* Hairline-Separated Stint Degradation Table (Zero Card-Ception) */}
          <div className="overflow-x-auto border-t border-[#222227]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="telemetry-num border-b border-[#222227] bg-[#0D0D10] text-[10px] font-medium tracking-[0.1em] text-[#71717A] uppercase">
                  <th className="px-5 py-2.5">Driver</th>
                  <th className="px-3 py-2.5 text-right">Stint</th>
                  <th className="px-3 py-2.5">Compound</th>
                  <th className="px-3 py-2.5">Laps</th>
                  <th className="px-3 py-2.5 text-right">Age</th>
                  <th className="px-3 py-2.5 text-right">Clean / Total</th>
                  <th className="px-3 py-2.5 text-right">Mean FC</th>
                  <th className="px-3 py-2.5 text-right">Best FC</th>
                  <th className="px-3 py-2.5 text-right">Degradation</th>
                  <th className="px-5 py-2.5 text-right">Anomalies</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222227]">
                {rows.flatMap((row) =>
                  row.stints.map((stint) => {
                    const slope = stint.degradationSlope;
                    const slopeClass =
                      slope === null
                        ? "text-[#71717A]"
                        : slope >= 0.13
                          ? "text-[#FF6B66]"
                          : slope <= 0.08
                            ? "text-emerald-300"
                            : "text-amber-300";
                    return (
                      <tr
                        key={`${row.driverNumber}-${stint.stintNumber}`}
                        className="transition-colors hover:bg-[#18181C]/80"
                      >
                        <td className="px-5 py-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-4 w-[3px] shrink-0"
                              style={{ backgroundColor: row.teamColor }}
                              aria-hidden="true"
                            />
                            <span className="font-display text-sm font-bold tracking-wider text-[#F4F4F5] uppercase">
                              {row.nameAcronym}
                            </span>
                          </div>
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[#A1A1AA]">
                          S{stint.stintNumber}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`telemetry-num inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${stint.style.badgeClass}`}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: stint.style.hex }}
                            />
                            {stint.style.label}
                          </span>
                        </td>
                        <td className="telemetry-num px-3 py-2 text-[#D4D4D8]">
                          L{stint.lapStart}-L{stint.lapEnd}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[#71717A]">
                          {stint.tyreAgeAtStart !== null ? stint.tyreAgeAtStart : "-"}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[#A1A1AA]">
                          {stint.cleanLaps}/{stint.totalLaps}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[#D4D4D8]">
                          {formatLapTime(stint.meanFuelCorrectedS)}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right font-semibold text-[#F4F4F5]">
                          {formatLapTime(stint.bestFuelCorrectedS)}
                        </td>
                        <td
                          className={`telemetry-num px-3 py-2 text-right font-medium ${slopeClass}`}
                        >
                          {formatDegradationSlope(slope)}
                        </td>
                        <td className="telemetry-num px-5 py-2 text-right">
                          {stint.anomalyCount > 0 ? (
                            <Badge variant="warning" className="telemetry-num">
                              {stint.anomalyCount}
                            </Badge>
                          ) : (
                            <span className="text-[#52525B]">0</span>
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
    </section>
  );
}
