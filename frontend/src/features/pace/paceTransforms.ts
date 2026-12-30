import type { EChartsCoreOption } from "echarts";

import type {
  AnalyticsConfig,
  AnomalyDirection,
  AnomalyRecord,
  DriverPace,
  EvaluatedLap,
  RaceControlEvent,
  StintSummary,
} from "@/api/client";
import {
  CHART_FONT_MONO,
  CHART_FONT_SANS,
  getChartTheme,
  getTyreCompoundStyle,
  normalizeTeamColor,
  type ChartThemePalette,
  type TyreCompoundStyle,
} from "@/lib/f1Theme";
import {
  formatDegradationSlope,
  formatLapTime,
  formatSignedDelta,
  formatTempC,
  formatZScore,
  isFiniteNumber,
} from "@/lib/utils";
import type { ThemeMode } from "@/theme/themeStore";

export type PaceMetricMode = "fuel_corrected" | "raw";
export type ContextGatingMode = "gated" | "naive";
export type AnomalyChartMetric = "z_score" | "ewma_residual_s";
export type TrackStatusKind = "RED" | "SC" | "VSC" | "YELLOW";

export interface TrackStatusInterval {
  readonly kind: TrackStatusKind;
  readonly label: string;
  readonly startLap: number;
  readonly endLap: number;
  readonly fillColor: string;
  readonly borderColor: string;
}

export interface NaiveFalseAlarmPoint {
  readonly driverNumber: number;
  readonly nameAcronym: string;
  readonly lapNumber: number;
  readonly value: number;
  readonly naiveZScore: number;
  readonly gateReasons: readonly string[];
  readonly compound: string;
  readonly rawLapS: number | null;
  readonly fuelCorrectedS: number | null;
}

export interface StintBarSegment {
  readonly stintNumber: number;
  readonly compound: string;
  readonly style: TyreCompoundStyle;
  readonly lapStart: number;
  readonly lapEnd: number;
  readonly leftPct: number;
  readonly widthPct: number;
  readonly tyreAgeAtStart: number | null;
  readonly cleanLaps: number;
  readonly totalLaps: number;
  readonly meanFuelCorrectedS: number | null;
  readonly medianFuelCorrectedS: number | null;
  readonly bestFuelCorrectedS: number | null;
  readonly degradationSlope: number | null;
  readonly anomalyCount: number;
}

export interface DriverStintTimelineRow {
  readonly driverNumber: number;
  readonly nameAcronym: string;
  readonly fullName: string;
  readonly teamName: string | null;
  readonly teamColor: string;
  readonly completedLaps: number;
  readonly cleanLaps: number;
  readonly gatedLaps: number;
  readonly isLikelyDnf: boolean;
  readonly meanFuelCorrectedS: number | null;
  readonly bestFuelCorrectedS: number | null;
  readonly stints: StintBarSegment[];
}

interface PaceDatumMeta {
  readonly driverAcronym: string;
  readonly lapNumber: number;
  readonly stintNumber: number | null;
  readonly compound: string;
  readonly rawLapS: number | null;
  readonly fuelCorrectedS: number | null;
  readonly ewmaS: number | null;
  readonly residualS: number | null;
  readonly zScore: number | null;
  readonly isClean: boolean;
  readonly gateReasons: readonly string[];
  readonly isAnomaly: boolean;
  readonly anomalyDirection: AnomalyDirection | null;
  readonly isNaiveFalseAlarm?: boolean;
  readonly naiveZScore?: number | null;
}

interface PaceChartPoint {
  readonly value: [number, number | null];
  readonly meta?: PaceDatumMeta;
}

interface AnomalyScatterPoint {
  readonly value: [number, number];
  readonly symbolSize: number;
  readonly meta: {
    readonly driverAcronym: string;
    readonly driverNumber: number;
    readonly lapNumber: number;
    readonly stintNumber: number | null;
    readonly compound: string;
    readonly direction: AnomalyDirection;
    readonly rawLapS: number | null;
    readonly fuelCorrectedS: number | null;
    readonly ewmaS: number | null;
    readonly residualS: number | null;
    readonly zScore: number;
    readonly trackTempC: number | null;
  };
}

const TRACK_STATUS_COLORS: Record<TrackStatusKind, { fill: string; border: string }> = {
  RED: { fill: "rgba(239, 68, 68, 0.22)", border: "#EF4444" },
  SC: { fill: "rgba(249, 115, 22, 0.18)", border: "#F97316" },
  VSC: { fill: "rgba(245, 158, 11, 0.18)", border: "#F59E0B" },
  YELLOW: { fill: "rgba(250, 204, 21, 0.11)", border: "#FACC15" },
};

export function toFiniteNumber(value: number | null | undefined): number | null {
  return isFiniteNumber(value) ? value : null;
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getLapMetricValue(lap: EvaluatedLap, metric: PaceMetricMode): number | null {
  if (metric === "raw") {
    return toFiniteNumber(lap.raw_lap_duration_s);
  }
  return toFiniteNumber(lap.fuel_corrected_s) ?? toFiniteNumber(lap.raw_lap_duration_s);
}

/**
 * Extract lap-based VSC, SC, Red Flag, and Yellow Flag intervals from full-session race control
 * events for ECharts markArea overlays.
 */
export function extractTrackStatusIntervals(
  events: readonly RaceControlEvent[],
  totalRaceLaps: number,
): TrackStatusInterval[] {
  const maxLap = Math.max(1, totalRaceLaps);
  const sorted = [...events].sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));

  const intervals: TrackStatusInterval[] = [];
  let activeKind: "VSC" | "SC" | "RED" | null = null;
  let activeStartLap: number | null = null;

  const pushInterval = (kind: TrackStatusKind, startLap: number, endLap: number) => {
    const clampedStart = Math.max(1, Math.min(maxLap, startLap));
    const clampedEnd = Math.max(clampedStart, Math.min(maxLap, endLap));
    const palette = TRACK_STATUS_COLORS[kind];
    intervals.push({
      kind,
      label: kind,
      startLap: clampedStart,
      endLap: clampedEnd,
      fillColor: palette.fill,
      borderColor: palette.border,
    });
  };

  for (const event of sorted) {
    const lap = event.lap_number;
    if (lap === null || !Number.isFinite(lap) || lap < 1) {
      continue;
    }

    const msg = event.message.toUpperCase();
    const flag = (event.flag ?? "").toUpperCase();

    const isVscStart = msg.includes("VSC DEPLOYED") || msg.includes("VIRTUAL SAFETY CAR DEPLOYED");
    const isVscEnd = msg.includes("VSC ENDING") || msg.includes("VIRTUAL SAFETY CAR ENDING");
    const isScStart = msg.includes("SAFETY CAR DEPLOYED") && !msg.includes("VIRTUAL SAFETY CAR");
    const isScEnd = msg.includes("SAFETY CAR IN THIS LAP") || msg.includes("SAFETY CAR ENDING");
    const isRedStart = flag === "RED" || /\bRED FLAG\b/.test(msg);
    const isClear = flag === "CLEAR" || flag === "GREEN" || msg.includes("TRACK CLEAR");

    if (isRedStart) {
      if (activeKind !== null && activeStartLap !== null) {
        pushInterval(activeKind, activeStartLap, lap);
      }
      activeKind = "RED";
      activeStartLap = lap;
      continue;
    }
    if (isScStart) {
      if (activeKind !== null && activeStartLap !== null) {
        pushInterval(activeKind, activeStartLap, lap);
      }
      activeKind = "SC";
      activeStartLap = lap;
      continue;
    }
    if (isVscStart) {
      if (activeKind !== null && activeStartLap !== null) {
        pushInterval(activeKind, activeStartLap, lap);
      }
      activeKind = "VSC";
      activeStartLap = lap;
      continue;
    }

    if (
      activeKind !== null &&
      activeStartLap !== null &&
      ((activeKind === "VSC" && (isVscEnd || isClear)) ||
        (activeKind === "SC" && (isScEnd || isClear)) ||
        (activeKind === "RED" && isClear))
    ) {
      pushInterval(activeKind, activeStartLap, lap);
      activeKind = null;
      activeStartLap = null;
    }
  }

  if (activeKind !== null && activeStartLap !== null) {
    pushInterval(activeKind, activeStartLap, Math.min(maxLap, activeStartLap + 1));
  }

  // Collect Yellow / Double Yellow laps that are not already covered by VSC/SC/RED bands.
  const coveredMajorLaps = new Set<number>();
  for (const band of intervals) {
    for (let lap = band.startLap; lap <= band.endLap; lap += 1) {
      coveredMajorLaps.add(lap);
    }
  }

  const yellowLaps = new Set<number>();
  for (const event of sorted) {
    const lap = event.lap_number;
    if (lap === null || !Number.isFinite(lap) || lap < 1 || lap > maxLap) {
      continue;
    }
    const flag = (event.flag ?? "").toUpperCase();
    if ((flag === "YELLOW" || flag === "DOUBLE YELLOW") && !coveredMajorLaps.has(lap)) {
      yellowLaps.add(lap);
    }
  }

  const sortedYellows = [...yellowLaps].sort((a, b) => a - b);
  let yStart: number | null = null;
  let yPrev: number | null = null;
  for (const lap of sortedYellows) {
    if (yStart === null) {
      yStart = lap;
      yPrev = lap;
    } else if (yPrev !== null && lap === yPrev + 1) {
      yPrev = lap;
    } else if (yPrev !== null) {
      pushInterval("YELLOW", yStart, yPrev);
      yStart = lap;
      yPrev = lap;
    }
  }
  if (yStart !== null && yPrev !== null) {
    pushInterval("YELLOW", yStart, yPrev);
  }

  return intervals.sort((a, b) => a.startLap - b.startLap || a.endLap - b.endLap);
}

/**
 * Identify gated laps that would trigger naive rolling-window Z-score false alarms when context
 * gating is bypassed (used exclusively in Naive comparison mode).
 */
export function detectNaiveFalseAlarms(
  drivers: readonly DriverPace[],
  config: AnalyticsConfig,
  metric: PaceMetricMode,
): NaiveFalseAlarmPoint[] {
  const windowSize = Math.max(2, config.zscore_window);
  const minSamples = Math.max(2, Math.min(config.min_window_samples, windowSize));
  const threshold = config.z_threshold > 0 ? config.z_threshold : 2.0;

  const flagged: NaiveFalseAlarmPoint[] = [];

  for (const driverPace of drivers) {
    const sortedLaps = [...driverPace.laps].sort((a, b) => a.lap_number - b.lap_number);
    const history: number[] = [];

    for (const lap of sortedLaps) {
      const value = getLapMetricValue(lap, metric);
      if (value === null) {
        continue;
      }

      if (history.length >= minSamples) {
        const trailing = history.slice(-windowSize);
        const mean = trailing.reduce((acc, item) => acc + item, 0) / trailing.length;
        const variance =
          trailing.reduce((acc, item) => acc + (item - mean) * (item - mean), 0) / trailing.length;
        const std = Math.sqrt(variance);

        if (std > 1e-9) {
          const naiveZ = (value - mean) / std;
          if (Math.abs(naiveZ) >= threshold && !lap.is_clean) {
            flagged.push({
              driverNumber: driverPace.driver.driver_number,
              nameAcronym: driverPace.driver.name_acronym,
              lapNumber: lap.lap_number,
              value,
              naiveZScore: naiveZ,
              gateReasons: lap.gate_reasons,
              compound: lap.compound,
              rawLapS: toFiniteNumber(lap.raw_lap_duration_s),
              fuelCorrectedS: toFiniteNumber(lap.fuel_corrected_s),
            });
          }
        }
      }

      history.push(value);
    }
  }

  return flagged;
}

export interface PositionedTrackStatusBand {
  readonly band: TrackStatusInterval;
  readonly displayLabel: string;
  readonly xStart: number;
  readonly xEnd: number;
  readonly labelTier: number;
  readonly labelDistancePx: number;
  readonly labelAlign: "left" | "center" | "right";
}

const COMPACT_TRACK_STATUS_LABEL: Record<TrackStatusKind, string> = {
  RED: "RED",
  SC: "SC",
  VSC: "VSC",
  YELLOW: "YEL",
};

/**
 * Compute deterministic non-overlapping vertical label tiers and horizontal alignments for
 * track status markArea bands so adjacent early-lap events (e.g. YELLOW L1 + VSC L2) never
 * collide into unreadable text like "YELLOWSC".
 */
export function layoutTrackStatusMarkArea(
  intervals: readonly TrackStatusInterval[],
  maxLap: number,
): PositionedTrackStatusBand[] {
  const safeMaxLap = Math.max(1, maxLap);
  const sorted = [...intervals].sort((a, b) => a.startLap - b.startLap || a.endLap - b.endLap);

  // Track rightmost occupied horizontal lap coordinate per vertical tier.
  const tierRightmostLap: number[] = [];
  const minGapLaps = Math.max(1.2, safeMaxLap * 0.025);

  return sorted.map((band, idx) => {
    const xStart = Math.max(1, band.startLap - 0.35);
    const xEnd = Math.min(safeMaxLap + 0.35, band.endLap + 0.35);
    const centerLap = (xStart + xEnd) / 2;
    const prevBand = idx > 0 ? sorted[idx - 1] : undefined;
    const nextBand = idx + 1 < sorted.length ? sorted[idx + 1] : undefined;

    const isNarrow = band.endLap - band.startLap < 1;
    const isCrowded =
      (prevBand !== undefined && band.startLap - prevBand.endLap <= 3) ||
      (nextBand !== undefined && nextBand.startLap - band.endLap <= 3);

    const displayLabel = isNarrow || isCrowded ? COMPACT_TRACK_STATUS_LABEL[band.kind] : band.label;

    const estimatedWidthLaps = Math.max(
      3.4,
      (displayLabel.length * safeMaxLap) / 68 + safeMaxLap * 0.03,
    );

    const labelAlign: "left" | "center" | "right" =
      xStart <= 1.5 ? "left" : xEnd >= safeMaxLap - 1.0 ? "right" : "center";

    const occupiedStart =
      labelAlign === "left"
        ? xStart
        : labelAlign === "right"
          ? xEnd - estimatedWidthLaps
          : centerLap - estimatedWidthLaps / 2;
    const occupiedEnd = occupiedStart + estimatedWidthLaps;

    let assignedTier = 0;
    while (assignedTier < tierRightmostLap.length) {
      const tierEnd = tierRightmostLap[assignedTier];
      if (tierEnd === undefined || occupiedStart >= tierEnd + minGapLaps) {
        break;
      }
      assignedTier += 1;
    }
    tierRightmostLap[assignedTier] = occupiedEnd;

    return {
      band,
      displayLabel,
      xStart,
      xEnd,
      labelTier: assignedTier,
      labelDistancePx: 6 + assignedTier * 20,
      labelAlign,
    };
  });
}

export interface BuildPaceChartParams {
  readonly drivers: readonly DriverPace[];
  readonly selectedDriverNumbers: readonly number[];
  readonly metric: PaceMetricMode;
  readonly gatingMode: ContextGatingMode;
  readonly showEwma: boolean;
  readonly intervals: readonly TrackStatusInterval[];
  readonly config: AnalyticsConfig;
  readonly totalRaceLaps: number;
  readonly theme?: ThemeMode;
}

function getTooltipCompoundColor(style: TyreCompoundStyle, theme: ThemeMode): string {
  if (theme !== "light") {
    return style.hex;
  }
  switch (style.key) {
    case "SOFT":
      return "#B91C1C";
    case "MEDIUM":
      return "#B45309";
    case "HARD":
      return "#52525B";
    case "INTERMEDIATE":
      return "#15803D";
    case "WET":
      return "#1D4ED8";
    default:
      return "#52525B";
  }
}

function renderPaceTooltip(params: unknown, ct: ChartThemePalette): string {
  const items = Array.isArray(params) ? params : [params];
  const validRows: string[] = [];
  let headerLap: number | null = null;

  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const entry = raw as {
      seriesName?: string;
      color?: string;
      data?: { value?: [number, number | null]; meta?: PaceDatumMeta };
    };
    const meta = entry.data?.meta;
    const val = entry.data?.value;
    if (!meta || !val || val[1] === null || !Number.isFinite(val[1])) {
      continue;
    }
    if (headerLap === null) {
      headerLap = meta.lapNumber;
    }
    const compoundStyle = getTyreCompoundStyle(meta.compound);
    const badgeColor = getTooltipCompoundColor(compoundStyle, ct.theme);
    const monoSpan = `font-family:JetBrains Mono,ui-monospace,monospace;font-variant-numeric:tabular-nums;`;
    const gateHtml =
      meta.gateReasons.length > 0
        ? `<div style="color:${ct.naiveAlarmColor};margin-top:2px;">Gated: ${escapeHtml(meta.gateReasons.join(", "))}</div>`
        : "";
    const anomalyHtml = meta.isNaiveFalseAlarm
      ? `<div style="color:${ct.naiveAlarmColor};font-weight:600;">Suppressed Naive False Alarm (<span style="${monoSpan}">naive z=${escapeHtml(formatZScore(meta.naiveZScore))}</span>)</div>`
      : meta.isAnomaly && meta.anomalyDirection
        ? `<div style="color:${meta.anomalyDirection === "SLOW" ? ct.slowAnomalyColor : ct.fastAnomalyColor};font-weight:600;">Anomaly: ${escapeHtml(meta.anomalyDirection)} (<span style="${monoSpan}">z=${escapeHtml(formatZScore(meta.zScore))}</span>)</div>`
        : "";

    validRows.push(
      `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${ct.tooltipDivider};">` +
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">` +
        `<span style="font-weight:600;color:${ct.textPrimary};"><span style="display:inline-block;width:8px;height:8px;border-radius:1px;background:${escapeHtml(String(entry.color ?? ct.fastAnomalyColor))};margin-right:6px;"></span>${escapeHtml(meta.driverAcronym)}</span>` +
        `<span style="color:${badgeColor};font-size:10px;font-weight:600;"><span style="${monoSpan}">S${meta.stintNumber ?? "-"}</span> ${escapeHtml(compoundStyle.label)}</span>` +
        `</div>` +
        `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px;margin-top:3px;">` +
        `<span style="color:${ct.textMuted};">Raw: <b style="${monoSpan}color:${ct.textPrimary};">${escapeHtml(formatLapTime(meta.rawLapS))}</b></span>` +
        `<span style="color:${ct.textMuted};">FC: <b style="${monoSpan}color:${ct.textPrimary};">${escapeHtml(formatLapTime(meta.fuelCorrectedS))}</b></span>` +
        `<span style="color:${ct.textMuted};">EWMA: <b style="${monoSpan}color:${ct.textSecondary};">${escapeHtml(formatLapTime(meta.ewmaS))}</b></span>` +
        `<span style="color:${ct.textMuted};">Res: <b style="${monoSpan}color:${ct.textSecondary};">${escapeHtml(formatSignedDelta(meta.residualS))}</b></span>` +
        `<span style="color:${ct.textMuted};">Z: <b style="${monoSpan}color:${ct.textSecondary};">${escapeHtml(formatZScore(meta.zScore))}</b></span>` +
        `</div>` +
        `${anomalyHtml}${gateHtml}` +
        `</div>`,
    );
  }

  if (validRows.length === 0) {
    return "";
  }
  return (
    `<div style="min-width:220px;font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:11px;">` +
    `<div style="font-weight:700;color:${ct.textPrimary};">Lap <span style="font-family:JetBrains Mono,ui-monospace,monospace;font-variant-numeric:tabular-nums;">${headerLap ?? "-"}</span></div>` +
    `${validRows.join("")}` +
    `</div>`
  );
}

/**
 * Build an Apache ECharts option object for the Race Pace & EWMA Explorer.
 */
export function buildPaceChartOption(params: BuildPaceChartParams): EChartsCoreOption {
  const {
    drivers,
    selectedDriverNumbers,
    metric,
    gatingMode,
    showEwma,
    intervals,
    config,
    totalRaceLaps,
    theme = "dark",
  } = params;
  const ct = getChartTheme(theme);

  const selectedSet = new Set(selectedDriverNumbers);
  const activeDrivers = drivers.filter((d) => selectedSet.has(d.driver.driver_number));
  const maxLap = Math.max(
    1,
    totalRaceLaps,
    ...activeDrivers.flatMap((d) => d.laps.map((l) => l.lap_number)),
  );

  const naiveAlarms =
    gatingMode === "naive" ? detectNaiveFalseAlarms(activeDrivers, config, metric) : [];
  const naiveAlarmLookup = new Map<string, NaiveFalseAlarmPoint>();
  for (const alarm of naiveAlarms) {
    naiveAlarmLookup.set(`${alarm.driverNumber}:${alarm.lapNumber}`, alarm);
  }

  const series: Record<string, unknown>[] = [];
  const plottedValues: number[] = [];
  const usedTeamColorCounts = new Map<string, number>();

  // Dedicated invisible series holding VSC/SC/RED/YELLOW vertical markArea bands with
  // deterministic anti-overlap vertical label tiers.
  if (intervals.length > 0) {
    const positionedBands = layoutTrackStatusMarkArea(intervals, maxLap);
    series.push({
      name: "Track Status",
      type: "line",
      silent: true,
      showSymbol: false,
      lineStyle: { opacity: 0 },
      data: [],
      markArea: {
        silent: true,
        data: positionedBands.map((item) => {
          const bandColors = ct.trackStatus[item.band.kind];
          return [
            {
              name: item.displayLabel,
              xAxis: item.xStart,
              itemStyle: {
                color: bandColors.fill,
                borderColor: bandColors.border,
                borderWidth: 1,
                borderType: "dashed",
              },
              label: {
                show: true,
                position: "insideTop",
                distance: item.labelDistancePx,
                align: item.labelAlign,
                color: bandColors.text,
                backgroundColor: ct.trackBandLabelBg,
                borderColor: bandColors.border,
                borderWidth: 1,
                borderRadius: 2,
                padding: [2, 4],
                fontFamily: CHART_FONT_MONO,
                fontSize: 9,
                fontWeight: 600,
              },
            },
            {
              xAxis: item.xEnd,
            },
          ];
        }),
      },
    });
  }

  const slowAnomalyPoints: PaceChartPoint[] = [];
  const fastAnomalyPoints: PaceChartPoint[] = [];
  const naiveFalseAlarmPoints: PaceChartPoint[] = [];

  for (const driverPace of activeDrivers) {
    const baseColor = normalizeTeamColor(driverPace.driver.team_colour, theme);
    const colorUseCount = usedTeamColorCounts.get(baseColor) ?? 0;
    usedTeamColorCounts.set(baseColor, colorUseCount + 1);
    const isSecondTeammate = colorUseCount > 0;

    const sortedLaps = [...driverPace.laps].sort((a, b) => a.lap_number - b.lap_number);
    const pacePoints: PaceChartPoint[] = [];
    const ewmaPoints: PaceChartPoint[] = [];

    let prevStint: number | null = null;
    for (const lap of sortedLaps) {
      const yVal = getLapMetricValue(lap, metric);
      const ewmaVal = toFiniteNumber(lap.ewma_s);

      // Break lines across pit-stop stint transitions so ECharts does not bridge pit gaps.
      if (prevStint !== null && lap.stint_number !== null && lap.stint_number !== prevStint) {
        pacePoints.push({ value: [lap.lap_number - 0.5, null] });
        ewmaPoints.push({ value: [lap.lap_number - 0.5, null] });
      }
      if (lap.stint_number !== null) {
        prevStint = lap.stint_number;
      }

      const naiveKey = `${driverPace.driver.driver_number}:${lap.lap_number}`;
      const naiveHit = naiveAlarmLookup.get(naiveKey);

      const meta: PaceDatumMeta = {
        driverAcronym: driverPace.driver.name_acronym,
        lapNumber: lap.lap_number,
        stintNumber: lap.stint_number,
        compound: lap.compound,
        rawLapS: toFiniteNumber(lap.raw_lap_duration_s),
        fuelCorrectedS: toFiniteNumber(lap.fuel_corrected_s),
        ewmaS: ewmaVal,
        residualS: toFiniteNumber(lap.ewma_residual_s),
        zScore: toFiniteNumber(lap.z_score),
        isClean: lap.is_clean,
        gateReasons: lap.gate_reasons,
        isAnomaly: lap.is_anomaly,
        anomalyDirection: lap.anomaly_direction,
        isNaiveFalseAlarm: naiveHit !== undefined,
        naiveZScore: naiveHit?.naiveZScore ?? null,
      };

      const shouldPlotPace = gatingMode === "naive" ? yVal !== null : lap.is_clean && yVal !== null;
      if (shouldPlotPace && yVal !== null) {
        pacePoints.push({ value: [lap.lap_number, yVal], meta });
        plottedValues.push(yVal);
      } else {
        pacePoints.push({ value: [lap.lap_number, null] });
      }

      if (showEwma && lap.is_clean && ewmaVal !== null) {
        ewmaPoints.push({ value: [lap.lap_number, ewmaVal], meta });
        plottedValues.push(ewmaVal);
      } else if (showEwma && !lap.is_clean) {
        ewmaPoints.push({ value: [lap.lap_number, null] });
      }

      if (lap.is_clean && lap.is_anomaly && yVal !== null) {
        if (lap.anomaly_direction === "FAST") {
          fastAnomalyPoints.push({ value: [lap.lap_number, yVal], meta });
        } else {
          slowAnomalyPoints.push({ value: [lap.lap_number, yVal], meta });
        }
      }

      if (gatingMode === "naive" && naiveHit !== undefined) {
        naiveFalseAlarmPoints.push({ value: [lap.lap_number, naiveHit.value], meta });
      }
    }

    series.push({
      name: driverPace.driver.name_acronym,
      type: "line",
      connectNulls: false,
      showSymbol: true,
      symbol: isSecondTeammate ? "emptyCircle" : "circle",
      symbolSize: 5,
      lineStyle: {
        width: 2,
        color: baseColor,
        type: isSecondTeammate ? "dashed" : "solid",
      },
      itemStyle: {
        color: baseColor,
      },
      emphasis: {
        focus: "series",
      },
      data: pacePoints,
    });

    if (showEwma && metric === "fuel_corrected") {
      series.push({
        name: `${driverPace.driver.name_acronym} EWMA`,
        type: "line",
        connectNulls: false,
        showSymbol: false,
        silent: true,
        lineStyle: {
          width: 1.5,
          color: baseColor,
          opacity: 0.45,
          type: "dotted",
        },
        itemStyle: {
          color: baseColor,
          opacity: 0.45,
        },
        data: ewmaPoints,
      });
    }
  }

  if (slowAnomalyPoints.length > 0) {
    series.push({
      name: "SLOW Anomaly",
      type: "scatter",
      symbol: "circle",
      symbolSize: 10,
      z: 6,
      itemStyle: {
        color: ct.slowAnomalyColor,
        borderColor: ct.slowAnomalyBorder,
        borderWidth: 1.5,
      },
      data: slowAnomalyPoints,
    });
  }

  if (fastAnomalyPoints.length > 0) {
    series.push({
      name: "FAST Anomaly",
      type: "scatter",
      symbol: "triangle",
      symbolSize: 11,
      z: 6,
      itemStyle: {
        color: ct.fastAnomalyColor,
        borderColor: ct.fastAnomalyBorder,
        borderWidth: 1.5,
      },
      data: fastAnomalyPoints,
    });
  }

  if (gatingMode === "naive" && naiveFalseAlarmPoints.length > 0) {
    series.push({
      name: "Suppressed False Alarm (Naive)",
      type: "scatter",
      symbol: "diamond",
      symbolSize: 11,
      z: 7,
      itemStyle: {
        color: ct.naiveAlarmColor,
        borderColor: ct.naiveAlarmBorder,
        borderWidth: 1.5,
      },
      data: naiveFalseAlarmPoints,
    });
  }

  const yMin =
    plottedValues.length > 0 ? Math.floor((Math.min(...plottedValues) - 0.5) * 2) / 2 : undefined;
  const yMax =
    plottedValues.length > 0 ? Math.ceil((Math.max(...plottedValues) + 0.5) * 2) / 2 : undefined;

  return {
    animationDuration: 250,
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "cross",
        lineStyle: { color: ct.axisPointerColor, type: "dashed" },
        crossStyle: { color: ct.axisPointerColor },
      },
      backgroundColor: ct.tooltipBg,
      borderColor: ct.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: ct.textPrimary },
      formatter: (p: unknown) => renderPaceTooltip(p, ct),
    },
    legend: {
      top: 4,
      type: "scroll",
      textStyle: { color: ct.legendTextColor, fontSize: 11, fontFamily: CHART_FONT_SANS },
      pageTextStyle: { color: ct.textFaint, fontFamily: CHART_FONT_MONO },
      data: series
        .map((s) => String(s.name ?? ""))
        .filter((name) => name.length > 0 && name !== "Track Status" && !name.endsWith(" EWMA")),
    },
    grid: {
      left: 62,
      right: 24,
      top: 42,
      bottom: 64,
    },
    xAxis: {
      type: "value",
      name: "Lap",
      nameLocation: "middle",
      nameGap: 24,
      nameTextStyle: { color: ct.axisNameColor, fontSize: 11, fontFamily: CHART_FONT_MONO },
      min: 1,
      max: maxLap,
      minInterval: 1,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: { color: ct.axisLabelColor, fontFamily: CHART_FONT_MONO },
      splitLine: { lineStyle: { color: ct.gridLineColor, type: "dashed" } },
    },
    yAxis: {
      type: "value",
      name: metric === "fuel_corrected" ? "Fuel-Corrected (s)" : "Raw Lap (s)",
      nameTextStyle: { color: ct.axisNameColor, fontSize: 11, fontFamily: CHART_FONT_MONO },
      min: yMin,
      max: yMax,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: {
        color: ct.axisLabelColor,
        fontFamily: CHART_FONT_MONO,
        formatter: (value: number) => `${value.toFixed(1)}s`,
      },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: 0,
        filterMode: "none",
      },
      {
        type: "slider",
        xAxisIndex: 0,
        height: 20,
        bottom: 10,
        borderColor: ct.sliderBorder,
        backgroundColor: ct.sliderBg,
        fillerColor: ct.sliderFiller,
        handleStyle: { color: "#E10600", borderColor: "#E10600" },
        textStyle: { color: ct.sliderText, fontSize: 10, fontFamily: CHART_FONT_MONO },
      },
    ],
    series,
  };
}

/**
 * Build horizontal stint bar geometry and degradation summaries per driver using the official F1
 * compound palette.
 */
export function buildStintTimelineRows(
  drivers: readonly DriverPace[],
  totalRaceLaps: number,
): DriverStintTimelineRow[] {
  const safeTotalLaps = Math.max(
    1,
    totalRaceLaps,
    ...drivers.flatMap((d) => d.stints.map((s) => s.lap_end)),
  );

  return drivers.map((driverPace) => {
    const sortedStints: StintSummary[] = [...driverPace.stints].sort(
      (a, b) => a.stint_number - b.stint_number,
    );
    const segments: StintBarSegment[] = sortedStints.map((stint) => {
      const start = Math.max(1, stint.lap_start);
      const end = Math.max(start, stint.lap_end);
      const lapSpan = end - start + 1;
      const leftPct = ((start - 1) / safeTotalLaps) * 100;
      const widthPct = Math.min(100 - leftPct, (lapSpan / safeTotalLaps) * 100);

      return {
        stintNumber: stint.stint_number,
        compound: stint.compound,
        style: getTyreCompoundStyle(stint.compound),
        lapStart: start,
        lapEnd: end,
        leftPct: Number(leftPct.toFixed(2)),
        widthPct: Number(Math.max(2, widthPct).toFixed(2)),
        tyreAgeAtStart: stint.tyre_age_at_start,
        cleanLaps: stint.clean_laps,
        totalLaps: stint.total_laps,
        meanFuelCorrectedS: toFiniteNumber(stint.mean_fuel_corrected_s),
        medianFuelCorrectedS: toFiniteNumber(stint.median_fuel_corrected_s),
        bestFuelCorrectedS: toFiniteNumber(stint.best_fuel_corrected_s),
        degradationSlope: toFiniteNumber(stint.degradation_slope_s_per_lap),
        anomalyCount: stint.anomaly_count,
      };
    });

    return {
      driverNumber: driverPace.driver.driver_number,
      nameAcronym: driverPace.driver.name_acronym,
      fullName: driverPace.driver.full_name,
      teamName: driverPace.driver.team_name,
      teamColor: normalizeTeamColor(driverPace.driver.team_colour),
      completedLaps: driverPace.completed_laps,
      cleanLaps: driverPace.clean_laps,
      gatedLaps: driverPace.gated_laps,
      isLikelyDnf: driverPace.is_likely_dnf,
      meanFuelCorrectedS: toFiniteNumber(driverPace.mean_fuel_corrected_s),
      bestFuelCorrectedS: toFiniteNumber(driverPace.best_fuel_corrected_s),
      stints: segments,
    };
  });
}

export interface AnomalyFilterOptions {
  readonly driverNumber: number | null;
  readonly direction: "ALL" | AnomalyDirection;
}

/**
 * Filter anomalies by driver and direction, sorted deterministically by |z_score| descending.
 */
export function filterAndSortAnomalies(
  anomalies: readonly AnomalyRecord[],
  filters: AnomalyFilterOptions,
): AnomalyRecord[] {
  return anomalies
    .filter((record) => {
      if (filters.driverNumber !== null && record.driver_number !== filters.driverNumber) {
        return false;
      }
      if (filters.direction !== "ALL" && record.direction !== filters.direction) {
        return false;
      }
      return Number.isFinite(record.z_score);
    })
    .sort((a, b) => {
      const absDiff = Math.abs(b.z_score) - Math.abs(a.z_score);
      if (absDiff !== 0) {
        return absDiff;
      }
      if (a.lap_number !== b.lap_number) {
        return a.lap_number - b.lap_number;
      }
      return a.driver_number - b.driver_number;
    });
}

function renderAnomalyTooltip(params: unknown, ct: ChartThemePalette): string {
  if (typeof params !== "object" || params === null) {
    return "";
  }
  const entry = params as { data?: AnomalyScatterPoint };
  const meta = entry.data?.meta;
  if (!meta) {
    return "";
  }
  const compoundStyle = getTyreCompoundStyle(meta.compound);
  const badgeColor = getTooltipCompoundColor(compoundStyle, ct.theme);
  const dirColor = meta.direction === "SLOW" ? ct.slowAnomalyColor : ct.fastAnomalyColor;
  const tempColor = ct.theme === "light" ? "#B45309" : "#FBBF24";
  const monoSpan = `font-family:JetBrains Mono,ui-monospace,monospace;font-variant-numeric:tabular-nums;`;
  return (
    `<div style="min-width:210px;font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:11px;">` +
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">` +
    `<span style="font-weight:700;color:${ct.textPrimary};">${escapeHtml(meta.driverAcronym)} - Lap <span style="${monoSpan}">${meta.lapNumber}</span></span>` +
    `<span style="color:${dirColor};font-weight:700;">${escapeHtml(meta.direction)}</span>` +
    `</div>` +
    `<div style="margin-top:4px;color:${badgeColor};font-size:10px;font-weight:600;">Stint <span style="${monoSpan}">${meta.stintNumber ?? "-"}</span> (${escapeHtml(compoundStyle.label)})</div>` +
    `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 10px;margin-top:5px;">` +
    `<span style="color:${ct.textMuted};">Z-Score: <b style="${monoSpan}color:${dirColor};">${escapeHtml(formatZScore(meta.zScore))}</b></span>` +
    `<span style="color:${ct.textMuted};">Residual: <b style="${monoSpan}color:${ct.textPrimary};">${escapeHtml(formatSignedDelta(meta.residualS))}</b></span>` +
    `<span style="color:${ct.textMuted};">FC: <b style="${monoSpan}color:${ct.textSecondary};">${escapeHtml(formatLapTime(meta.fuelCorrectedS))}</b></span>` +
    `<span style="color:${ct.textMuted};">EWMA: <b style="${monoSpan}color:${ct.textSecondary};">${escapeHtml(formatLapTime(meta.ewmaS))}</b></span>` +
    `<span style="color:${ct.textMuted};">Track: <b style="${monoSpan}color:${tempColor};">${escapeHtml(formatTempC(meta.trackTempC))}</b></span>` +
    `</div>` +
    `</div>`
  );
}

/**
 * Build an Apache ECharts scatter plot of Rolling Z-Score or EWMA Residual with +/- threshold
 * reference lines.
 */
export function buildAnomalyChartOption(params: {
  readonly anomalies: readonly AnomalyRecord[];
  readonly metric: AnomalyChartMetric;
  readonly zThreshold: number;
  readonly totalRaceLaps: number;
  readonly theme?: ThemeMode;
}): EChartsCoreOption {
  const { anomalies, metric, zThreshold, totalRaceLaps, theme = "dark" } = params;
  const ct = getChartTheme(theme);
  const threshold = Number.isFinite(zThreshold) && zThreshold > 0 ? zThreshold : 2.0;
  const maxLap = Math.max(1, totalRaceLaps, ...anomalies.map((a) => a.lap_number));

  const slowData: AnomalyScatterPoint[] = [];
  const fastData: AnomalyScatterPoint[] = [];

  for (const record of anomalies) {
    const yVal =
      metric === "z_score"
        ? toFiniteNumber(record.z_score)
        : toFiniteNumber(record.ewma_residual_s);
    if (yVal === null) {
      continue;
    }

    const absZ = Math.abs(record.z_score);
    const point: AnomalyScatterPoint = {
      value: [record.lap_number, yVal],
      symbolSize: Math.min(20, Math.max(8, 7 + absZ * 0.7)),
      meta: {
        driverAcronym: record.name_acronym,
        driverNumber: record.driver_number,
        lapNumber: record.lap_number,
        stintNumber: record.stint_number,
        compound: record.compound,
        direction: record.direction,
        rawLapS: toFiniteNumber(record.raw_lap_duration_s),
        fuelCorrectedS: toFiniteNumber(record.fuel_corrected_s),
        ewmaS: toFiniteNumber(record.ewma_s),
        residualS: toFiniteNumber(record.ewma_residual_s),
        zScore: record.z_score,
        trackTempC: toFiniteNumber(record.nearest_weather?.track_temperature_c),
      },
    };

    if (record.direction === "FAST") {
      fastData.push(point);
    } else {
      slowData.push(point);
    }
  }

  const slowLabelColor = theme === "light" ? "#B91C1C" : "#FF6B66";
  const fastLabelColor = theme === "light" ? "#0369A1" : "#7DD3FC";
  const thresholdMarkLine =
    metric === "z_score"
      ? {
          silent: true,
          symbol: "none",
          lineStyle: { type: "dashed", width: 1.2 },
          data: [
            {
              yAxis: threshold,
              name: `+${threshold.toFixed(1)}`,
              lineStyle: { color: "#E10600" },
              label: {
                formatter: `+${threshold.toFixed(1)} sigma`,
                color: slowLabelColor,
                fontSize: 10,
                fontFamily: CHART_FONT_MONO,
              },
            },
            {
              yAxis: -threshold,
              name: `-${threshold.toFixed(1)}`,
              lineStyle: { color: ct.fastAnomalyColor },
              label: {
                formatter: `-${threshold.toFixed(1)} sigma`,
                color: fastLabelColor,
                fontSize: 10,
                fontFamily: CHART_FONT_MONO,
              },
            },
            {
              yAxis: 0,
              lineStyle: { color: ct.zeroLineColor, type: "solid" },
              label: { show: false },
            },
          ],
        }
      : {
          silent: true,
          symbol: "none",
          data: [
            {
              yAxis: 0,
              lineStyle: { color: ct.zeroLineColor, type: "solid" },
              label: { show: false },
            },
          ],
        };

  return {
    animationDuration: 220,
    tooltip: {
      trigger: "item",
      backgroundColor: ct.tooltipBg,
      borderColor: ct.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: ct.textPrimary },
      formatter: (p: unknown) => renderAnomalyTooltip(p, ct),
    },
    legend: {
      top: 4,
      textStyle: { color: ct.legendTextColor, fontSize: 11, fontFamily: CHART_FONT_SANS },
      data: ["SLOW Anomaly", "FAST Anomaly"],
    },
    grid: {
      left: 56,
      right: 54,
      top: 38,
      bottom: 40,
    },
    xAxis: {
      type: "value",
      name: "Lap",
      nameLocation: "middle",
      nameGap: 24,
      nameTextStyle: { color: ct.axisNameColor, fontSize: 11, fontFamily: CHART_FONT_MONO },
      min: 1,
      max: maxLap,
      minInterval: 1,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: { color: ct.axisLabelColor, fontFamily: CHART_FONT_MONO },
      splitLine: { lineStyle: { color: ct.gridLineColor, type: "dashed" } },
    },
    yAxis: {
      type: "value",
      name: metric === "z_score" ? "Rolling Z-Score" : "EWMA Residual (s)",
      nameTextStyle: { color: ct.axisNameColor, fontSize: 11, fontFamily: CHART_FONT_MONO },
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: {
        color: ct.axisLabelColor,
        fontFamily: CHART_FONT_MONO,
        formatter: (value: number) =>
          metric === "z_score" ? value.toFixed(1) : `${value >= 0 ? "+" : ""}${value.toFixed(1)}s`,
      },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    series: [
      {
        name: "SLOW Anomaly",
        type: "scatter",
        itemStyle: {
          color: theme === "light" ? "rgba(220, 38, 38, 0.88)" : "rgba(225, 6, 0, 0.85)",
          borderColor: ct.slowAnomalyBorder,
          borderWidth: 1,
        },
        markLine: thresholdMarkLine,
        data: slowData,
      },
      {
        name: "FAST Anomaly",
        type: "scatter",
        symbol: "triangle",
        itemStyle: {
          color: theme === "light" ? "rgba(2, 132, 199, 0.9)" : "rgba(56, 189, 248, 0.9)",
          borderColor: ct.fastAnomalyBorder,
          borderWidth: 1,
        },
        data: fastData,
      },
    ],
  };
}

export interface RaceControlFilterOptions {
  readonly category: string;
  readonly flag: string;
  readonly keyOnly: boolean;
}

const KEY_RACE_CONTROL_FLAGS = new Set([
  "RED",
  "YELLOW",
  "DOUBLE YELLOW",
  "CLEAR",
  "BLACK AND WHITE",
  "CHEQUERED",
]);

export function filterRaceControlEvents(
  events: readonly RaceControlEvent[],
  filters: RaceControlFilterOptions,
): RaceControlEvent[] {
  return events.filter((ev) => {
    const cat = (ev.category ?? "Other").trim();
    const flg = (ev.flag ?? "").trim().toUpperCase();
    const msg = ev.message.toUpperCase();

    if (filters.category !== "ALL" && cat.toLowerCase() !== filters.category.toLowerCase()) {
      return false;
    }
    if (filters.flag !== "ALL" && flg !== filters.flag.toUpperCase()) {
      return false;
    }
    if (filters.keyOnly) {
      const isSafetyCar =
        cat.toLowerCase() === "safetycar" || msg.includes("VSC") || msg.includes("SAFETY CAR");
      const isStewards = msg.includes("PENALTY") || msg.includes("INVESTIGATION");
      const isKeyFlag = KEY_RACE_CONTROL_FLAGS.has(flg);
      return isSafetyCar || isStewards || isKeyFlag;
    }
    return true;
  });
}

export function formatStintSummaryTooltip(stint: StintBarSegment): string {
  return `Stint ${stint.stintNumber} (${stint.style.label}): L${stint.lapStart}-L${stint.lapEnd} | Clean ${stint.cleanLaps}/${stint.totalLaps} | Mean ${formatLapTime(stint.meanFuelCorrectedS)} | Deg ${formatDegradationSlope(stint.degradationSlope)}`;
}
