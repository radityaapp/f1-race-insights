import type { EChartsCoreOption } from "echarts";

import type {
  DriverInfo,
  DriverPace,
  EvaluatedLap,
  TelemetryAlignedPoint,
  TelemetryCompareResponse,
} from "@/api/client";
import { escapeHtml, toFiniteNumber } from "@/features/pace/paceTransforms";
import {
  CHART_FONT_MONO,
  CHART_FONT_SANS,
  getChartTheme,
  normalizeTeamColor,
  type ChartThemePalette,
} from "@/lib/f1Theme";
import {
  formatDistanceM,
  formatPercent,
  formatSignedDelta,
  formatSpeedKph,
  isFiniteNumber,
} from "@/lib/utils";
import type { ThemeMode } from "@/theme/themeStore";

export const TELEMETRY_SYNC_GROUP = "telemetry-workbench-sync";

export interface TelemetryKpiSummary {
  readonly deltaStartS: number | null;
  readonly deltaMidS: number | null;
  readonly deltaEndS: number | null;
  readonly minDeltaS: number | null;
  readonly minDeltaDistanceM: number | null;
  readonly maxDeltaS: number | null;
  readonly maxDeltaDistanceM: number | null;
  readonly peakSpeedAKph: number | null;
  readonly peakSpeedADistanceM: number | null;
  readonly peakSpeedBKph: number | null;
  readonly peakSpeedBDistanceM: number | null;
  readonly fullThrottlePctA: number | null;
  readonly fullThrottlePctB: number | null;
  readonly brakingPctA: number | null;
  readonly brakingPctB: number | null;
  readonly allDrsNull: boolean;
  readonly distanceDiscrepancyAPct: number | null;
  readonly distanceDiscrepancyBPct: number | null;
}

export interface SectorBoundaryMarker {
  readonly label: string;
  readonly distanceM: number;
}

export interface TelemetryTraceStyles {
  readonly labelA: string;
  readonly labelB: string;
  readonly colorA: string;
  readonly colorB: string;
  readonly lineTypeA: "solid";
  readonly lineTypeB: "solid" | "dashed";
  readonly isSelfComparison: boolean;
  readonly isTeammateComparison: boolean;
}

export interface TelemetryPanelOptions {
  readonly deltaOption: EChartsCoreOption;
  readonly speedOption: EChartsCoreOption;
  readonly throttleOption: EChartsCoreOption;
  readonly brakeOption: EChartsCoreOption;
  readonly gearOption: EChartsCoreOption;
}

export interface ResolvedTelemetrySelection {
  readonly driverA: number;
  readonly lapA: number;
  readonly driverB: number;
  readonly lapB: number;
}

const SHARED_GRID = {
  left: 60,
  right: 20,
  top: 30,
  bottom: 18,
} as const;

const GEAR_GRID_WITH_SLIDER = {
  left: 60,
  right: 20,
  top: 30,
  bottom: 56,
} as const;

const Y_AXIS_NAME_GAP = 10;

function createYAxisNameTextStyle(ct: ChartThemePalette) {
  return {
    color: ct.axisNameColor,
    fontSize: 10,
    fontFamily: CHART_FONT_MONO,
  } as const;
}

/**
 * Determine clean visual trace colors and dash patterns for Driver A vs Driver B.
 * Differentiates self-comparisons (e.g. HAM L51 vs HAM L50) and teammates sharing a team hex.
 */
export function resolveTelemetryTraceStyles(
  driverA: DriverInfo,
  lapA: number,
  driverB: DriverInfo,
  lapB: number,
  theme: ThemeMode = "dark",
): TelemetryTraceStyles {
  const colorA = normalizeTeamColor(driverA.team_colour, theme);
  const rawColorB = normalizeTeamColor(driverB.team_colour, theme);
  const isSelfComparison = driverA.driver_number === driverB.driver_number;
  const isTeammateComparison = !isSelfComparison && colorA === rawColorB;

  let colorB = rawColorB;
  if (isSelfComparison) {
    // Use high-contrast sky cyan or warm amber for self-comparison baseline trace.
    const isBlueOrTeal =
      colorA === "#38BDF8" ||
      colorA === "#0284C7" ||
      colorA === "#00D7B6" ||
      colorA === "#00977F" ||
      colorA === "#4781D7";
    if (theme === "light") {
      colorB = isBlueOrTeal ? "#D97706" : "#0284C7";
    } else {
      colorB = isBlueOrTeal ? "#F59E0B" : "#38BDF8";
    }
  }

  return {
    labelA: `${driverA.name_acronym} L${lapA}`,
    labelB: `${driverB.name_acronym} L${lapB}`,
    colorA,
    colorB,
    lineTypeA: "solid",
    lineTypeB: isSelfComparison || isTeammateComparison ? "dashed" : "solid",
    isSelfComparison,
    isTeammateComparison,
  };
}

/**
 * Compute deterministic pit-wall telemetry summary KPIs from aligned comparison points.
 */
export function computeTelemetrySummary(comparison: TelemetryCompareResponse): TelemetryKpiSummary {
  const points = comparison.points;
  const refDist = comparison.reference_distance_m;

  const distanceDiscrepancyAPct =
    isFiniteNumber(refDist) && refDist > 0 && isFiniteNumber(comparison.raw_integrated_distance_a_m)
      ? (Math.abs(comparison.raw_integrated_distance_a_m - refDist) / refDist) * 100
      : null;
  const distanceDiscrepancyBPct =
    isFiniteNumber(refDist) && refDist > 0 && isFiniteNumber(comparison.raw_integrated_distance_b_m)
      ? (Math.abs(comparison.raw_integrated_distance_b_m - refDist) / refDist) * 100
      : null;

  if (points.length === 0) {
    return {
      deltaStartS: null,
      deltaMidS: null,
      deltaEndS: null,
      minDeltaS: null,
      minDeltaDistanceM: null,
      maxDeltaS: null,
      maxDeltaDistanceM: null,
      peakSpeedAKph: null,
      peakSpeedADistanceM: null,
      peakSpeedBKph: null,
      peakSpeedBDistanceM: null,
      fullThrottlePctA: null,
      fullThrottlePctB: null,
      brakingPctA: null,
      brakingPctB: null,
      allDrsNull: true,
      distanceDiscrepancyAPct,
      distanceDiscrepancyBPct,
    };
  }

  const first = points[0];
  const mid = points[Math.floor(points.length / 2)];
  const last = points[points.length - 1];

  let minDeltaS: number | null = null;
  let minDeltaDistanceM: number | null = null;
  let maxDeltaS: number | null = null;
  let maxDeltaDistanceM: number | null = null;

  let peakSpeedAKph: number | null = null;
  let peakSpeedADistanceM: number | null = null;
  let peakSpeedBKph: number | null = null;
  let peakSpeedBDistanceM: number | null = null;

  let throttleValidA = 0;
  let fullThrottleA = 0;
  let throttleValidB = 0;
  let fullThrottleB = 0;

  let brakeValidA = 0;
  let brakingA = 0;
  let brakeValidB = 0;
  let brakingB = 0;

  let allDrsNull = true;

  for (const pt of points) {
    const dist = toFiniteNumber(pt.distance_m);
    const delta = toFiniteNumber(pt.delta_s);
    if (delta !== null && dist !== null) {
      if (minDeltaS === null || delta < minDeltaS) {
        minDeltaS = delta;
        minDeltaDistanceM = dist;
      }
      if (maxDeltaS === null || delta > maxDeltaS) {
        maxDeltaS = delta;
        maxDeltaDistanceM = dist;
      }
    }

    const spdA = toFiniteNumber(pt.speed_a);
    if (spdA !== null && dist !== null && (peakSpeedAKph === null || spdA > peakSpeedAKph)) {
      peakSpeedAKph = spdA;
      peakSpeedADistanceM = dist;
    }

    const spdB = toFiniteNumber(pt.speed_b);
    if (spdB !== null && dist !== null && (peakSpeedBKph === null || spdB > peakSpeedBKph)) {
      peakSpeedBKph = spdB;
      peakSpeedBDistanceM = dist;
    }

    const thrA = toFiniteNumber(pt.throttle_a);
    if (thrA !== null) {
      throttleValidA += 1;
      if (thrA >= 98) {
        fullThrottleA += 1;
      }
    }
    const thrB = toFiniteNumber(pt.throttle_b);
    if (thrB !== null) {
      throttleValidB += 1;
      if (thrB >= 98) {
        fullThrottleB += 1;
      }
    }

    const brkA = toFiniteNumber(pt.brake_a);
    if (brkA !== null) {
      brakeValidA += 1;
      if (brkA > 0) {
        brakingA += 1;
      }
    }
    const brkB = toFiniteNumber(pt.brake_b);
    if (brkB !== null) {
      brakeValidB += 1;
      if (brkB > 0) {
        brakingB += 1;
      }
    }

    if (pt.drs_a !== null || pt.drs_b !== null) {
      allDrsNull = false;
    }
  }

  return {
    deltaStartS: toFiniteNumber(first?.delta_s),
    deltaMidS: toFiniteNumber(mid?.delta_s),
    deltaEndS: toFiniteNumber(last?.delta_s),
    minDeltaS,
    minDeltaDistanceM,
    maxDeltaS,
    maxDeltaDistanceM,
    peakSpeedAKph,
    peakSpeedADistanceM,
    peakSpeedBKph,
    peakSpeedBDistanceM,
    fullThrottlePctA: throttleValidA > 0 ? (fullThrottleA / throttleValidA) * 100 : null,
    fullThrottlePctB: throttleValidB > 0 ? (fullThrottleB / throttleValidB) * 100 : null,
    brakingPctA: brakeValidA > 0 ? (brakingA / brakeValidA) * 100 : null,
    brakingPctB: brakeValidB > 0 ? (brakingB / brakeValidB) * 100 : null,
    allDrsNull,
    distanceDiscrepancyAPct,
    distanceDiscrepancyBPct,
  };
}

function interpolateDistanceAtElapsedA(
  points: readonly TelemetryAlignedPoint[],
  targetElapsedS: number,
): number | null {
  if (points.length < 2 || !Number.isFinite(targetElapsedS) || targetElapsedS <= 0) {
    return null;
  }
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (!prev || !curr) {
      continue;
    }
    const t0 = toFiniteNumber(prev.elapsed_time_a_s);
    const t1 = toFiniteNumber(curr.elapsed_time_a_s);
    const d0 = toFiniteNumber(prev.distance_m);
    const d1 = toFiniteNumber(curr.distance_m);
    if (t0 === null || t1 === null || d0 === null || d1 === null) {
      continue;
    }
    if (t0 <= targetElapsedS && targetElapsedS <= t1) {
      const span = t1 - t0;
      const frac = span > 1e-9 ? (targetElapsedS - t0) / span : 0;
      return d0 + frac * (d1 - d0);
    }
  }
  return null;
}

/**
 * Derive S1/S2 and S2/S3 distance boundaries from Driver A's sector split times when available.
 * Returns an empty array cleanly when sector metadata is unavailable.
 */
export function computeSectorBoundaries(
  points: readonly TelemetryAlignedPoint[],
  referenceDistanceM: number,
  lapAMetadata?: EvaluatedLap | null,
): SectorBoundaryMarker[] {
  if (!lapAMetadata || points.length < 2 || !isFiniteNumber(referenceDistanceM)) {
    return [];
  }
  const s1 = toFiniteNumber(lapAMetadata.sector_1_s);
  const s2 = toFiniteNumber(lapAMetadata.sector_2_s);
  if (s1 === null || s2 === null || s1 <= 0 || s2 <= 0) {
    return [];
  }

  const markers: SectorBoundaryMarker[] = [];
  const d1 = interpolateDistanceAtElapsedA(points, s1);
  if (d1 !== null && d1 > 0 && d1 < referenceDistanceM) {
    markers.push({ label: "S1 / S2", distanceM: Math.round(d1) });
  }
  const d2 = interpolateDistanceAtElapsedA(points, s1 + s2);
  if (d2 !== null && d2 > (d1 ?? 0) && d2 < referenceDistanceM) {
    markers.push({ label: "S2 / S3", distanceM: Math.round(d2) });
  }
  return markers;
}

function buildSectorMarkLine(
  boundaries: readonly SectorBoundaryMarker[],
  ct: ChartThemePalette,
  extraData: Record<string, unknown>[] = [],
): Record<string, unknown> | undefined {
  const sectorLines: Record<string, unknown>[] = boundaries.map((b) => ({
    xAxis: b.distanceM,
    name: b.label,
    lineStyle: { color: ct.sectorLineColor, type: "dashed", width: 1 },
    label: {
      formatter: b.label,
      color: ct.sectorLabelColor,
      fontFamily: CHART_FONT_MONO,
      fontSize: 10,
      position: "insideEndTop",
    },
  }));

  const combined = [...extraData, ...sectorLines];
  if (combined.length === 0) {
    return undefined;
  }
  return {
    silent: true,
    symbol: "none",
    data: combined,
  };
}

function renderDualChannelTooltip(
  params: unknown,
  config: {
    readonly channelName: string;
    readonly formatValue: (val: number | null) => string;
    readonly showDiff?: boolean;
    readonly formatDiff?: (diff: number) => string;
    readonly chartTheme: ChartThemePalette;
  },
): string {
  const ct = config.chartTheme;
  const items = Array.isArray(params) ? params : [params];
  let distanceM: number | null = null;
  const rows: Array<{ name: string; color: string; val: number | null }> = [];

  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const entry = raw as {
      seriesName?: string;
      color?: string;
      value?: [number, number | null];
    };
    const tuple = entry.value;
    if (!Array.isArray(tuple) || tuple.length < 2) {
      continue;
    }
    const dist = toFiniteNumber(tuple[0]);
    const yVal = toFiniteNumber(tuple[1]);
    if (distanceM === null && dist !== null) {
      distanceM = dist;
    }
    rows.push({
      name: String(entry.seriesName ?? ""),
      color: String(entry.color ?? ct.fastAnomalyColor),
      val: yVal,
    });
  }

  if (rows.length === 0) {
    return "";
  }

  const monoSpan = `font-family:JetBrains Mono,ui-monospace,monospace;font-variant-numeric:tabular-nums;`;
  const lines = rows.map(
    (r) =>
      `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:3px;">` +
      `<span style="color:${ct.textSecondary};"><span style="display:inline-block;width:8px;height:8px;border-radius:1px;background:${escapeHtml(r.color)};margin-right:6px;"></span>${escapeHtml(r.name)}</span>` +
      `<b style="${monoSpan}color:${ct.textPrimary};">${escapeHtml(config.formatValue(r.val))}</b>` +
      `</div>`,
  );

  let diffHtml = "";
  if (
    config.showDiff &&
    config.formatDiff &&
    rows.length >= 2 &&
    rows[0] !== undefined &&
    rows[1] !== undefined &&
    rows[0].val !== null &&
    rows[1].val !== null
  ) {
    const diff = rows[1].val - rows[0].val;
    diffHtml =
      `<div style="margin-top:5px;padding-top:4px;border-top:1px solid ${ct.tooltipDivider};display:flex;justify-content:space-between;gap:12px;color:${ct.textMuted};">` +
      `<span>B - A</span>` +
      `<b style="${monoSpan}color:${ct.textPrimary};">${escapeHtml(config.formatDiff(diff))}</b>` +
      `</div>`;
  }

  return (
    `<div style="min-width:185px;font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:11px;">` +
    `<div style="font-weight:700;color:${ct.textPrimary};">${escapeHtml(config.channelName)} @ <span style="${monoSpan}">${escapeHtml(formatDistanceM(distanceM))}</span></div>` +
    `${lines.join("")}` +
    `${diffHtml}` +
    `</div>`
  );
}

/**
 * Split delta_s samples into non-negative (>= 0) and negative (<= 0) line/area traces with
 * linear zero-crossing interpolation so positive/negative shading never depends on ECharts
 * piecewise visualMap gradients (which crash in ECharts 5.6 on open-ended intervals).
 */
export function splitDeltaPositiveNegative(deltaData: ReadonlyArray<[number, number | null]>): {
  readonly positiveData: Array<[number, number | null]>;
  readonly negativeData: Array<[number, number | null]>;
} {
  const positiveData: Array<[number, number | null]> = [];
  const negativeData: Array<[number, number | null]> = [];

  let prevD: number | null = null;
  let prevY: number | null = null;

  for (const [d, y] of deltaData) {
    if (y === null || !Number.isFinite(y)) {
      positiveData.push([d, null]);
      negativeData.push([d, null]);
      prevD = null;
      prevY = null;
      continue;
    }

    if (prevD !== null && prevY !== null && ((prevY > 0 && y < 0) || (prevY < 0 && y > 0))) {
      const denom = Math.abs(prevY) + Math.abs(y);
      const frac = denom > 1e-12 ? Math.abs(prevY) / denom : 0.5;
      const dZero = prevD + frac * (d - prevD);
      positiveData.push([dZero, 0]);
      negativeData.push([dZero, 0]);
    }

    if (y > 0) {
      positiveData.push([d, y]);
      negativeData.push([d, null]);
    } else if (y < 0) {
      positiveData.push([d, null]);
      negativeData.push([d, y]);
    } else {
      positiveData.push([d, 0]);
      negativeData.push([d, 0]);
    }

    prevD = d;
    prevY = y;
  }

  return { positiveData, negativeData };
}

function renderDeltaTooltip(
  params: unknown,
  labelA: string,
  labelB: string,
  ct: ChartThemePalette,
): string {
  const items = Array.isArray(params) ? params : [params];
  let chosenTuple: [number, number | null] | null = null;

  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const entry = raw as { seriesName?: string; value?: [number, number | null] };
    const tuple = entry.value;
    if (!Array.isArray(tuple) || tuple.length < 2) {
      continue;
    }
    if (toFiniteNumber(tuple[1]) === null) {
      continue;
    }
    if (typeof entry.seriesName === "string" && entry.seriesName.startsWith("Delta (")) {
      chosenTuple = tuple;
      break;
    }
    if (chosenTuple === null) {
      chosenTuple = tuple;
    }
  }

  if (!chosenTuple) {
    return "";
  }
  const dist = toFiniteNumber(chosenTuple[0]);
  const delta = toFiniteNumber(chosenTuple[1]);
  if (delta === null) {
    return "";
  }

  const aheadText =
    Math.abs(delta) < 0.0005
      ? "Dead even"
      : delta > 0
        ? `${labelA} ahead by ${delta.toFixed(3)}s`
        : `${labelB} ahead by ${Math.abs(delta).toFixed(3)}s`;
  const deltaColor = delta >= 0 ? ct.deltaPositiveLine : ct.deltaNegativeLine;

  const monoSpan = `font-family:JetBrains Mono,ui-monospace,monospace;font-variant-numeric:tabular-nums;`;
  return (
    `<div style="min-width:210px;font-family:Plus Jakarta Sans,system-ui,sans-serif;font-size:11px;">` +
    `<div style="font-weight:700;color:${ct.textPrimary};">Delta (B - A) @ <span style="${monoSpan}">${escapeHtml(formatDistanceM(dist))}</span></div>` +
    `<div style="${monoSpan}margin-top:4px;font-size:13px;font-weight:700;color:${deltaColor};">${escapeHtml(formatSignedDelta(delta, 4))}</div>` +
    `<div style="margin-top:2px;color:${ct.textSecondary};">${escapeHtml(aheadText)}</div>` +
    `</div>`
  );
}

function createDistanceXAxis(
  maxDistanceM: number,
  showAxisLabels: boolean,
  ct: ChartThemePalette,
): Record<string, unknown> {
  return {
    type: "value",
    min: 0,
    max: Math.ceil(maxDistanceM),
    name: showAxisLabels ? "Distance (m)" : undefined,
    nameLocation: "middle",
    nameGap: 22,
    nameTextStyle: { color: ct.axisNameColor, fontSize: 10, fontFamily: CHART_FONT_MONO },
    axisLine: { lineStyle: { color: ct.axisLineColor } },
    axisTick: { show: showAxisLabels },
    axisLabel: {
      show: showAxisLabels,
      color: ct.axisLabelColor,
      fontFamily: CHART_FONT_MONO,
      formatter: (value: number) => `${Math.round(value)}m`,
    },
    splitLine: { lineStyle: { color: ct.gridLineColor, type: "dashed" } },
  };
}

/**
 * Build all 5 synchronized ECharts options (Delta, Speed, Throttle, Brake, Gear) aligned on
 * normalized distance_m for use with EChartBox group synchronization.
 */
export function buildTelemetryPanelOptions(params: {
  readonly comparison: TelemetryCompareResponse;
  readonly sectorBoundaries: readonly SectorBoundaryMarker[];
  readonly theme?: ThemeMode;
}): TelemetryPanelOptions {
  const { comparison, sectorBoundaries, theme = "dark" } = params;
  const ct = getChartTheme(theme);
  const yAxisNameTextStyle = createYAxisNameTextStyle(ct);
  const styles = resolveTelemetryTraceStyles(
    comparison.driver_a,
    comparison.lap_a,
    comparison.driver_b,
    comparison.lap_b,
    theme,
  );
  const maxDist = Math.max(
    100,
    toFiniteNumber(comparison.reference_distance_m) ?? 5281,
    ...comparison.points.map((p) => toFiniteNumber(p.distance_m) ?? 0),
  );

  const deltaData: Array<[number, number | null]> = [];
  const speedAData: Array<[number, number | null]> = [];
  const speedBData: Array<[number, number | null]> = [];
  const throttleAData: Array<[number, number | null]> = [];
  const throttleBData: Array<[number, number | null]> = [];
  const brakeAData: Array<[number, number | null]> = [];
  const brakeBData: Array<[number, number | null]> = [];
  const gearAData: Array<[number, number | null]> = [];
  const gearBData: Array<[number, number | null]> = [];

  let maxBrakeRaw = 0;

  for (const pt of comparison.points) {
    const d = toFiniteNumber(pt.distance_m);
    if (d === null) {
      continue;
    }
    deltaData.push([d, toFiniteNumber(pt.delta_s)]);
    speedAData.push([d, toFiniteNumber(pt.speed_a)]);
    speedBData.push([d, toFiniteNumber(pt.speed_b)]);
    throttleAData.push([d, toFiniteNumber(pt.throttle_a)]);
    throttleBData.push([d, toFiniteNumber(pt.throttle_b)]);

    const brkA = toFiniteNumber(pt.brake_a);
    const brkB = toFiniteNumber(pt.brake_b);
    if (brkA !== null && brkA > maxBrakeRaw) maxBrakeRaw = brkA;
    if (brkB !== null && brkB > maxBrakeRaw) maxBrakeRaw = brkB;
    brakeAData.push([d, brkA]);
    brakeBData.push([d, brkB]);

    gearAData.push([d, toFiniteNumber(pt.n_gear_a)]);
    gearBData.push([d, toFiniteNumber(pt.n_gear_b)]);
  }

  const brakeScaleMax = maxBrakeRaw <= 1 ? 1.1 : 105;
  const brakeIsPercent = maxBrakeRaw > 1;

  const sharedTooltipBase = {
    trigger: "axis" as const,
    axisPointer: {
      type: "line" as const,
      lineStyle: { color: ct.axisPointerColor, type: "dashed" as const, width: 1 },
    },
    backgroundColor: ct.tooltipBg,
    borderColor: ct.tooltipBorder,
    borderWidth: 1,
    textStyle: { color: ct.textPrimary },
  };

  const sharedInsideZoom = [
    {
      type: "inside" as const,
      xAxisIndex: 0,
      filterMode: "none" as const,
    },
  ];

  const deltaMarkLine = buildSectorMarkLine(sectorBoundaries, ct, [
    {
      yAxis: 0,
      name: "Zero",
      lineStyle: { color: ct.zeroLineColor, type: "solid", width: 1.2 },
      label: { show: false },
    },
  ]);

  const sectorMarkLine = buildSectorMarkLine(sectorBoundaries, ct);
  const { positiveData: deltaPositiveData, negativeData: deltaNegativeData } =
    splitDeltaPositiveNegative(deltaData);

  // 1. Delta Time Panel (delta_s = B - A)
  const deltaOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      ...sharedTooltipBase,
      formatter: (p: unknown) => renderDeltaTooltip(p, styles.labelA, styles.labelB, ct),
    },
    grid: SHARED_GRID,
    xAxis: createDistanceXAxis(maxDist, false, ct),
    yAxis: {
      type: "value",
      name: "Delta (s)",
      nameGap: Y_AXIS_NAME_GAP,
      nameTextStyle: yAxisNameTextStyle,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: {
        color: ct.axisLabelColor,
        fontFamily: CHART_FONT_MONO,
        formatter: (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}s`,
      },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    dataZoom: sharedInsideZoom,
    series: [
      {
        name: `Delta (${styles.labelB} - ${styles.labelA})`,
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 0, opacity: 0 },
        itemStyle: { color: ct.fastAnomalyColor },
        ...(deltaMarkLine ? { markLine: deltaMarkLine } : {}),
        data: deltaData,
      },
      {
        name: "Delta (+)",
        type: "line",
        showSymbol: false,
        connectNulls: false,
        silent: true,
        tooltip: { show: false },
        lineStyle: { width: 2, color: ct.deltaPositiveLine },
        itemStyle: { color: ct.deltaPositiveLine },
        areaStyle: { color: ct.deltaPositiveFill },
        data: deltaPositiveData,
      },
      {
        name: "Delta (-)",
        type: "line",
        showSymbol: false,
        connectNulls: false,
        silent: true,
        tooltip: { show: false },
        lineStyle: { width: 2, color: ct.deltaNegativeLine },
        itemStyle: { color: ct.deltaNegativeLine },
        areaStyle: { color: ct.deltaNegativeFill },
        data: deltaNegativeData,
      },
    ],
  };

  // 2. Speed Panel (km/h)
  const speedOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      ...sharedTooltipBase,
      formatter: (p: unknown) =>
        renderDualChannelTooltip(p, {
          channelName: "Speed",
          formatValue: formatSpeedKph,
          showDiff: true,
          formatDiff: (diff) => `${diff >= 0 ? "+" : ""}${diff.toFixed(1)} km/h`,
          chartTheme: ct,
        }),
    },
    legend: {
      top: 4,
      right: 20,
      itemHeight: 8,
      itemWidth: 16,
      textStyle: { color: ct.legendTextColor, fontSize: 10, fontFamily: CHART_FONT_SANS },
      data: [styles.labelA, styles.labelB],
    },
    grid: SHARED_GRID,
    xAxis: createDistanceXAxis(maxDist, false, ct),
    yAxis: {
      type: "value",
      name: "Speed (km/h)",
      nameGap: Y_AXIS_NAME_GAP,
      nameTextStyle: yAxisNameTextStyle,
      min: (val: { min: number }) =>
        Number.isFinite(val.min) ? Math.max(0, Math.floor((val.min - 15) / 10) * 10) : 0,
      max: (val: { max: number }) =>
        Number.isFinite(val.max) ? Math.ceil((val.max + 15) / 10) * 10 : 340,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: { color: ct.axisLabelColor, fontFamily: CHART_FONT_MONO },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    dataZoom: sharedInsideZoom,
    series: [
      {
        name: styles.labelA,
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 2, color: styles.colorA, type: styles.lineTypeA },
        itemStyle: { color: styles.colorA },
        ...(sectorMarkLine ? { markLine: sectorMarkLine } : {}),
        data: speedAData,
      },
      {
        name: styles.labelB,
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 2, color: styles.colorB, type: styles.lineTypeB },
        itemStyle: { color: styles.colorB },
        data: speedBData,
      },
    ],
  };

  // 3. Throttle Panel (%)
  const throttleOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      ...sharedTooltipBase,
      formatter: (p: unknown) =>
        renderDualChannelTooltip(p, {
          channelName: "Throttle",
          formatValue: (v) => formatPercent(v, 1),
          chartTheme: ct,
        }),
    },
    grid: SHARED_GRID,
    xAxis: createDistanceXAxis(maxDist, false, ct),
    yAxis: {
      type: "value",
      name: "Throttle (%)",
      nameGap: Y_AXIS_NAME_GAP,
      nameTextStyle: yAxisNameTextStyle,
      min: 0,
      max: 105,
      interval: 50,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: {
        color: ct.axisLabelColor,
        fontFamily: CHART_FONT_MONO,
        formatter: (value: number) => (value <= 100 ? `${value}%` : ""),
      },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    dataZoom: sharedInsideZoom,
    series: [
      {
        name: styles.labelA,
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorA, type: styles.lineTypeA },
        itemStyle: { color: styles.colorA },
        ...(sectorMarkLine ? { markLine: sectorMarkLine } : {}),
        data: throttleAData,
      },
      {
        name: styles.labelB,
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorB, type: styles.lineTypeB },
        itemStyle: { color: styles.colorB },
        data: throttleBData,
      },
    ],
  };

  // 4. Brake Panel (step: 'end' matching discrete backend resampling)
  const brakeOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      ...sharedTooltipBase,
      formatter: (p: unknown) =>
        renderDualChannelTooltip(p, {
          channelName: "Brake",
          formatValue: (v) =>
            v === null ? "-" : brakeIsPercent ? `${Math.round(v)}%` : v > 0 ? "ON" : "OFF",
          chartTheme: ct,
        }),
    },
    grid: SHARED_GRID,
    xAxis: createDistanceXAxis(maxDist, false, ct),
    yAxis: {
      type: "value",
      name: "Brake",
      nameGap: Y_AXIS_NAME_GAP,
      nameTextStyle: yAxisNameTextStyle,
      min: 0,
      max: brakeScaleMax,
      interval: brakeIsPercent ? 50 : 1,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: {
        color: ct.axisLabelColor,
        fontFamily: CHART_FONT_MONO,
        formatter: (value: number) => {
          if (brakeIsPercent) {
            return value <= 100 ? `${value}%` : "";
          }
          return value === 0 ? "OFF" : value === 1 ? "ON" : "";
        },
      },
      splitLine: { lineStyle: { color: ct.gridLineColor } },
    },
    dataZoom: sharedInsideZoom,
    series: [
      {
        name: styles.labelA,
        type: "line",
        step: "end",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorA, type: styles.lineTypeA },
        itemStyle: { color: styles.colorA },
        areaStyle: { color: styles.colorA, opacity: 0.1 },
        ...(sectorMarkLine ? { markLine: sectorMarkLine } : {}),
        data: brakeAData,
      },
      {
        name: styles.labelB,
        type: "line",
        step: "end",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorB, type: styles.lineTypeB },
        itemStyle: { color: styles.colorB },
        data: brakeBData,
      },
    ],
  };

  // 5. Gear Panel (step: 'end', 1-8 + master horizontal distance slider)
  const gearOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      ...sharedTooltipBase,
      formatter: (p: unknown) =>
        renderDualChannelTooltip(p, {
          channelName: "Gear",
          formatValue: (v) => (v === null ? "-" : `G${Math.round(v)}`),
          chartTheme: ct,
        }),
    },
    grid: GEAR_GRID_WITH_SLIDER,
    xAxis: createDistanceXAxis(maxDist, true, ct),
    yAxis: {
      type: "value",
      name: "Gear",
      nameGap: Y_AXIS_NAME_GAP,
      nameTextStyle: yAxisNameTextStyle,
      min: 1,
      max: 8,
      interval: 1,
      axisLine: { lineStyle: { color: ct.axisLineColor } },
      axisLabel: { color: ct.axisLabelColor, fontFamily: CHART_FONT_MONO },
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
        height: 18,
        bottom: 6,
        borderColor: ct.sliderBorder,
        backgroundColor: ct.sliderBg,
        fillerColor: ct.sliderFiller,
        handleStyle: { color: "#E10600", borderColor: "#E10600" },
        textStyle: { color: ct.sliderText, fontSize: 10, fontFamily: CHART_FONT_MONO },
      },
    ],
    series: [
      {
        name: styles.labelA,
        type: "line",
        step: "end",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorA, type: styles.lineTypeA },
        itemStyle: { color: styles.colorA },
        ...(sectorMarkLine ? { markLine: sectorMarkLine } : {}),
        data: gearAData,
      },
      {
        name: styles.labelB,
        type: "line",
        step: "end",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.8, color: styles.colorB, type: styles.lineTypeB },
        itemStyle: { color: styles.colorB },
        data: gearBData,
      },
    ],
  };

  return {
    deltaOption,
    speedOption,
    throttleOption,
    brakeOption,
    gearOption,
  };
}

/**
 * Find the nearest preceding clean lap for a driver (ideal self-comparison baseline for an
 * anomalous lap such as HAM L51 -> HAM L50), with safe fallbacks.
 */
export function findPreviousCleanLap(driverPace: DriverPace, targetLap: number): number {
  const sortedLaps = [...driverPace.laps].sort((a, b) => a.lap_number - b.lap_number);
  const precedingClean = sortedLaps.filter((l) => l.lap_number < targetLap && l.is_clean);
  const nearestPrevClean = precedingClean[precedingClean.length - 1];
  if (nearestPrevClean) {
    return nearestPrevClean.lap_number;
  }

  const precedingAny = sortedLaps.filter((l) => l.lap_number < targetLap);
  const nearestPrevAny = precedingAny[precedingAny.length - 1];
  if (nearestPrevAny) {
    return nearestPrevAny.lap_number;
  }

  const nextClean = sortedLaps.find((l) => l.lap_number > targetLap && l.is_clean);
  if (nextClean) {
    return nextClean.lap_number;
  }

  return targetLap > 1 ? targetLap - 1 : targetLap;
}

/**
 * Resolve initial or deep-linked driver/lap selection cleanly from URL params and loaded session
 * pace drivers.
 */
export function resolveTelemetrySelection(
  drivers: readonly DriverPace[],
  urlParams: {
    readonly driverA: number | null;
    readonly lapA: number | null;
    readonly driverB: number | null;
    readonly lapB: number | null;
  },
): ResolvedTelemetrySelection | null {
  if (drivers.length === 0) {
    return null;
  }

  const byNumber = new Map<number, DriverPace>();
  for (const d of drivers) {
    byNumber.set(d.driver.driver_number, d);
  }

  // Case 1: Full explicit URL parameters
  if (
    urlParams.driverA !== null &&
    urlParams.lapA !== null &&
    urlParams.driverB !== null &&
    urlParams.lapB !== null
  ) {
    return {
      driverA: urlParams.driverA,
      lapA: urlParams.lapA,
      driverB: urlParams.driverB,
      lapB: urlParams.lapB,
    };
  }

  // Case 2: Deep-link from Anomaly Inspector ("Inspect Lap" sets driverA + lapA only)
  if (urlParams.driverA !== null && urlParams.lapA !== null) {
    const matchedA = byNumber.get(urlParams.driverA);
    const baselineLapB = matchedA
      ? findPreviousCleanLap(matchedA, urlParams.lapA)
      : Math.max(1, urlParams.lapA - 1);
    return {
      driverA: urlParams.driverA,
      lapA: urlParams.lapA,
      driverB: urlParams.driverB ?? urlParams.driverA,
      lapB: urlParams.lapB ?? baselineLapB,
    };
  }

  // Case 3: Direct visit with no URL params -> prefer VER L10 vs NOR L10 if present
  const ver = drivers.find((d) => d.driver.name_acronym === "VER");
  const nor = drivers.find((d) => d.driver.name_acronym === "NOR");
  if (
    ver &&
    nor &&
    ver.laps.some((l) => l.lap_number === 10) &&
    nor.laps.some((l) => l.lap_number === 10)
  ) {
    return {
      driverA: ver.driver.driver_number,
      lapA: 10,
      driverB: nor.driver.driver_number,
      lapB: 10,
    };
  }

  // Otherwise pick first two drivers on their first shared clean lap (or first available lap)
  const firstDriver = drivers[0];
  if (!firstDriver) {
    return null;
  }
  const secondDriver = drivers[1] ?? firstDriver;

  const firstCleanSet = new Set(
    firstDriver.laps.filter((l) => l.is_clean).map((l) => l.lap_number),
  );
  const sharedCleanLap = secondDriver.laps.find(
    (l) => l.is_clean && firstCleanSet.has(l.lap_number),
  )?.lap_number;

  const fallbackLapA =
    sharedCleanLap ??
    firstDriver.laps.find((l) => l.is_clean)?.lap_number ??
    firstDriver.laps[0]?.lap_number ??
    1;
  const fallbackLapB =
    sharedCleanLap ??
    (secondDriver.driver.driver_number === firstDriver.driver.driver_number
      ? findPreviousCleanLap(firstDriver, fallbackLapA)
      : (secondDriver.laps.find((l) => l.is_clean)?.lap_number ??
        secondDriver.laps[0]?.lap_number ??
        fallbackLapA));

  return {
    driverA: firstDriver.driver.driver_number,
    lapA: fallbackLapA,
    driverB: secondDriver.driver.driver_number,
    lapB: fallbackLapB,
  };
}
