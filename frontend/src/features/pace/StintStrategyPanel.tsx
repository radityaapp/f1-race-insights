import { Badge } from "@/components/ui/badge";
import {
  formatStintSummaryTooltip,
  type DriverStintTimelineRow,
} from "@/features/pace/paceTransforms";
import { TYRE_COMPOUND_PALETTE, normalizeTeamColor } from "@/lib/f1Theme";
import { formatDegradationSlope, formatLapTime } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

export interface StintStrategyPanelProps {
  readonly rows: readonly DriverStintTimelineRow[];
  readonly totalRaceLaps: number;
}

export function StintStrategyPanel({ rows, totalRaceLaps }: StintStrategyPanelProps) {
  const { theme } = useTheme();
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
      className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
            <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
              /
            </span>
            Stint Strategy & Tyre Degradation
          </h2>
          <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
            Compound strategy across <span className="telemetry-num">{safeMaxLap}</span> race laps
            with linear OLS degradation slopes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const).map((key) => {
            const style = TYRE_COMPOUND_PALETTE[key];
            return (
              <span
                key={key}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: style.dotCssVar }}
                />
                {style.label}
              </span>
            );
          })}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-[var(--text-faint)]">
          Select at least one driver to inspect stint timelines and tyre degradation.
        </div>
      ) : (
        <>
          {/* Horizontal Timeline Bars */}
          <div className="space-y-2.5 px-5 py-4">
            <div className="flex items-center gap-3 text-[10px] text-[var(--text-faint)]">
              <div className="w-24 shrink-0 font-semibold tracking-wider uppercase">Driver</div>
              <div className="telemetry-num relative flex-1">
                <div className="flex justify-between">
                  {uniqueTicks.map((tick) => (
                    <span key={tick}>L{tick}</span>
                  ))}
                </div>
              </div>
              <div className="hidden w-24 shrink-0 text-right font-semibold tracking-wider uppercase sm:block">
                Mean FC
              </div>
            </div>

            {rows.map((row) => (
              <div key={row.driverNumber} className="flex items-center gap-3">
                <div className="flex w-24 shrink-0 items-center gap-2">
                  <span
                    className="h-5 w-[3px] shrink-0"
                    style={{ backgroundColor: normalizeTeamColor(row.teamColor, theme) }}
                    aria-hidden="true"
                  />
                  <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                    {row.nameAcronym}
                  </span>
                  <span className="telemetry-num text-[10px] text-[var(--text-faint)]">
                    #{row.driverNumber}
                  </span>
                </div>

                <div
                  className="relative h-7 flex-1 overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)]"
                  aria-label={`${row.nameAcronym} stint strategy timeline`}
                >
                  {row.stints.map((stint) => {
                    const isLightBar = stint.style.key === "HARD" || stint.style.key === "MEDIUM";
                    const barBorderClass =
                      stint.style.key === "HARD"
                        ? "border-[var(--border-hover)]"
                        : "border-[#09090B]/50";
                    return (
                      <div
                        key={stint.stintNumber}
                        title={formatStintSummaryTooltip(stint)}
                        style={{
                          left: `${stint.leftPct}%`,
                          width: `${stint.widthPct}%`,
                          backgroundColor: stint.style.hex,
                        }}
                        className={`telemetry-num absolute top-0.5 bottom-0.5 flex items-center justify-between overflow-hidden rounded-[2px] border px-1.5 text-[10px] font-bold ${barBorderClass} ${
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

                <div className="telemetry-num hidden w-24 shrink-0 text-right text-xs text-[var(--text-secondary)] sm:block">
                  {formatLapTime(row.meanFuelCorrectedS)}
                </div>
              </div>
            ))}
          </div>

          {/* Hairline-Separated Stint Degradation Table (Zero Card-Ception) */}
          <div className="overflow-x-auto border-t border-[var(--border-hairline)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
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
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {rows.flatMap((row) =>
                  row.stints.map((stint) => {
                    const slope = stint.degradationSlope;
                    const slopeClass =
                      slope === null
                        ? "text-[var(--text-faint)]"
                        : slope >= 0.13
                          ? "text-[var(--status-danger)]"
                          : slope <= 0.08
                            ? "text-[var(--status-positive)]"
                            : "text-[var(--status-warning)]";
                    return (
                      <tr
                        key={`${row.driverNumber}-${stint.stintNumber}`}
                        className="transition-colors hover:bg-[var(--bg-row-hover)]"
                      >
                        <td className="px-5 py-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-4 w-[3px] shrink-0"
                              style={{ backgroundColor: normalizeTeamColor(row.teamColor, theme) }}
                              aria-hidden="true"
                            />
                            <span className="font-display text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                              {row.nameAcronym}
                            </span>
                          </div>
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[var(--text-muted)]">
                          S{stint.stintNumber}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${stint.style.badgeClass}`}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: stint.style.dotCssVar }}
                            />
                            {stint.style.label}
                          </span>
                        </td>
                        <td className="telemetry-num px-3 py-2 text-[var(--text-secondary)]">
                          L{stint.lapStart}-L{stint.lapEnd}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[var(--text-faint)]">
                          {stint.tyreAgeAtStart !== null ? stint.tyreAgeAtStart : "-"}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[var(--text-muted)]">
                          {stint.cleanLaps}/{stint.totalLaps}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right text-[var(--text-secondary)]">
                          {formatLapTime(stint.meanFuelCorrectedS)}
                        </td>
                        <td className="telemetry-num px-3 py-2 text-right font-semibold text-[var(--text-primary)]">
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
                            <span className="text-[var(--text-disabled)]">0</span>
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
