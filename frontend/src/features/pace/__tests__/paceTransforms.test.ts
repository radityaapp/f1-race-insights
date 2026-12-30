import * as echarts from "echarts";
import type { EChartsCoreOption } from "echarts";
import { describe, expect, it } from "vitest";

import type { AnalyticsConfig, AnomalyRecord, DriverPace, RaceControlEvent } from "@/api/client";
import {
  buildAnomalyChartOption,
  buildPaceChartOption,
  buildStintTimelineRows,
  detectNaiveFalseAlarms,
  escapeHtml,
  extractTrackStatusIntervals,
  filterAndSortAnomalies,
  filterRaceControlEvents,
  layoutTrackStatusMarkArea,
} from "@/features/pace/paceTransforms";
import fixture from "@/test/fixtures/abuDhabi2026.json";

const DEFAULT_CONFIG: AnalyticsConfig = fixture.sessionPace.config;
const FIXTURE_DRIVERS = fixture.sessionPace.drivers as DriverPace[];
const FIXTURE_ANOMALIES = fixture.sessionAnomalies.anomalies as AnomalyRecord[];
const FIXTURE_RC = fixture.raceControl.events as RaceControlEvent[];

function assertEChartsSvgRender(option: EChartsCoreOption): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const chart = echarts.init(container, undefined, {
    renderer: "svg",
    width: 800,
    height: 240,
  });
  try {
    expect(() => chart.setOption(option, { notMerge: true })).not.toThrow();
    expect(container.querySelector("svg")).not.toBeNull();
  } finally {
    chart.dispose();
    container.remove();
  }
}

describe("paceTransforms pure helpers", () => {
  it("extracts VSC and non-overlapping Yellow intervals from race control events", () => {
    const intervals = extractTrackStatusIntervals(FIXTURE_RC, 58);

    expect(intervals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "YELLOW", startLap: 1, endLap: 1 }),
        expect.objectContaining({ kind: "VSC", startLap: 2, endLap: 2 }),
        expect.objectContaining({ kind: "VSC", startLap: 38, endLap: 39 }),
      ]),
    );
  });

  it("extracts SC and RED flag bands cleanly without crashing on null lap_number", () => {
    const synthetic: RaceControlEvent[] = [
      {
        event_hash: "e1",
        recorded_at: "2026-12-06T13:10:00Z",
        category: "SafetyCar",
        flag: null,
        scope: null,
        sector: null,
        driver_number: null,
        lap_number: null,
        qualifying_phase: null,
        message: "SAFETY CAR DEPLOYED",
      },
      {
        event_hash: "e2",
        recorded_at: "2026-12-06T13:12:00Z",
        category: "SafetyCar",
        flag: null,
        scope: null,
        sector: null,
        driver_number: null,
        lap_number: 10,
        qualifying_phase: null,
        message: "SAFETY CAR DEPLOYED",
      },
      {
        event_hash: "e3",
        recorded_at: "2026-12-06T13:18:00Z",
        category: "SafetyCar",
        flag: null,
        scope: null,
        sector: null,
        driver_number: null,
        lap_number: 13,
        qualifying_phase: null,
        message: "SAFETY CAR IN THIS LAP",
      },
      {
        event_hash: "e4",
        recorded_at: "2026-12-06T13:30:00Z",
        category: "Flag",
        flag: "RED",
        scope: "Track",
        sector: null,
        driver_number: null,
        lap_number: 22,
        qualifying_phase: null,
        message: "RED FLAG",
      },
      {
        event_hash: "e5",
        recorded_at: "2026-12-06T13:45:00Z",
        category: "Flag",
        flag: "GREEN",
        scope: "Track",
        sector: null,
        driver_number: null,
        lap_number: 23,
        qualifying_phase: null,
        message: "TRACK CLEAR",
      },
    ];

    const intervals = extractTrackStatusIntervals(synthetic, 58);
    expect(intervals).toHaveLength(2);
    expect(intervals[0]).toMatchObject({ kind: "SC", startLap: 10, endLap: 13 });
    expect(intervals[1]).toMatchObject({ kind: "RED", startLap: 22, endLap: 23 });
  });

  it("distinguishes Gated mode from Naive mode and highlights pit/VSC naive false alarms", () => {
    const intervals = extractTrackStatusIntervals(FIXTURE_RC, 58);
    const verOnly = FIXTURE_DRIVERS.filter((d) => d.driver.driver_number === 3);

    const naiveHits = detectNaiveFalseAlarms(verOnly, DEFAULT_CONFIG, "fuel_corrected");
    expect(naiveHits.length).toBeGreaterThan(0);
    expect(
      naiveHits.some((hit) => hit.lapNumber === 15 && hit.gateReasons.includes("PIT_OUT_LAP")),
    ).toBe(true);

    const gatedOption = buildPaceChartOption({
      drivers: verOnly,
      selectedDriverNumbers: [3],
      metric: "fuel_corrected",
      gatingMode: "gated",
      showEwma: true,
      intervals,
      config: DEFAULT_CONFIG,
      totalRaceLaps: 58,
    });

    const naiveOption = buildPaceChartOption({
      drivers: verOnly,
      selectedDriverNumbers: [3],
      metric: "fuel_corrected",
      gatingMode: "naive",
      showEwma: true,
      intervals,
      config: DEFAULT_CONFIG,
      totalRaceLaps: 58,
    });

    const gatedSeries =
      (gatedOption.series as Array<{
        name?: string;
        data?: Array<{ value: [number, number | null] }>;
      }>) ?? [];
    const naiveSeries =
      (naiveOption.series as Array<{
        name?: string;
        data?: Array<{ value: [number, number | null] }>;
      }>) ?? [];

    expect(gatedSeries.some((s) => s.name === "Suppressed False Alarm (Naive)")).toBe(false);
    expect(naiveSeries.some((s) => s.name === "Suppressed False Alarm (Naive)")).toBe(true);

    const gatedVer = gatedSeries.find((s) => s.name === "VER");
    const naiveVer = naiveSeries.find((s) => s.name === "VER");
    const gatedLap15 = gatedVer?.data?.find((pt) => pt.value[0] === 15);
    const naiveLap15 = naiveVer?.data?.find((pt) => pt.value[0] === 15);

    expect(gatedLap15?.value[1]).toBeNull();
    expect(naiveLap15?.value[1]).toBeCloseTo(106.78, 2);
  });

  it("maps official F1 tyre compound colors and handles null slopes safely in stint timeline", () => {
    const customDriver: DriverPace = {
      ...FIXTURE_DRIVERS[0]!,
      stints: [
        {
          stint_number: 1,
          compound: "SOFT",
          lap_start: 1,
          lap_end: 15,
          tyre_age_at_start: 0,
          total_laps: 15,
          clean_laps: 12,
          mean_fuel_corrected_s: 87.2,
          median_fuel_corrected_s: 87.1,
          best_fuel_corrected_s: 86.5,
          degradation_slope_s_per_lap: 0.12,
          anomaly_count: 1,
        },
        {
          stint_number: 2,
          compound: "MEDIUM",
          lap_start: 16,
          lap_end: 30,
          tyre_age_at_start: null,
          total_laps: 15,
          clean_laps: 14,
          mean_fuel_corrected_s: null,
          median_fuel_corrected_s: null,
          best_fuel_corrected_s: null,
          degradation_slope_s_per_lap: null,
          anomaly_count: 0,
        },
        {
          stint_number: 3,
          compound: "HARD",
          lap_start: 31,
          lap_end: 45,
          tyre_age_at_start: 0,
          total_laps: 15,
          clean_laps: 14,
          mean_fuel_corrected_s: 88.0,
          median_fuel_corrected_s: 88.0,
          best_fuel_corrected_s: 87.4,
          degradation_slope_s_per_lap: Number.NaN,
          anomaly_count: 0,
        },
        {
          stint_number: 4,
          compound: "INTERMEDIATE",
          lap_start: 46,
          lap_end: 52,
          tyre_age_at_start: 0,
          total_laps: 7,
          clean_laps: 6,
          mean_fuel_corrected_s: 95.0,
          median_fuel_corrected_s: 95.0,
          best_fuel_corrected_s: 94.5,
          degradation_slope_s_per_lap: 0.05,
          anomaly_count: 0,
        },
        {
          stint_number: 5,
          compound: "WET",
          lap_start: 53,
          lap_end: 58,
          tyre_age_at_start: 0,
          total_laps: 6,
          clean_laps: 5,
          mean_fuel_corrected_s: 101.0,
          median_fuel_corrected_s: 101.0,
          best_fuel_corrected_s: 100.2,
          degradation_slope_s_per_lap: 0.02,
          anomaly_count: 0,
        },
      ],
    };

    const rows = buildStintTimelineRows([customDriver], 58);
    expect(rows).toHaveLength(1);
    const stints = rows[0]!.stints;
    expect(stints.map((s) => s.style.hex)).toEqual([
      "#E10600",
      "#FACC15",
      "#F8FAFC",
      "#22C55E",
      "#3B82F6",
    ]);
    expect(stints[1]?.degradationSlope).toBeNull();
    expect(stints[2]?.degradationSlope).toBeNull();
  });

  it("filters and sorts anomalies by |z_score| descending and builds +/- threshold lines", () => {
    const allSorted = filterAndSortAnomalies(FIXTURE_ANOMALIES, {
      driverNumber: null,
      direction: "ALL",
    });
    expect(allSorted.map((a) => `${a.name_acronym}:${a.lap_number}`)).toEqual([
      "HAM:51",
      "NOR:52",
      "VER:29",
      "RUS:16",
    ]);

    const fastOnly = filterAndSortAnomalies(FIXTURE_ANOMALIES, {
      driverNumber: null,
      direction: "FAST",
    });
    expect(fastOnly).toHaveLength(1);
    expect(fastOnly[0]?.name_acronym).toBe("RUS");

    const zOption = buildAnomalyChartOption({
      anomalies: allSorted,
      metric: "z_score",
      zThreshold: 2.0,
      totalRaceLaps: 58,
    });
    const slowSeries = (
      zOption.series as Array<{ markLine?: { data?: Array<{ yAxis?: number }> } }>
    )[0];
    const thresholdValues = slowSeries?.markLine?.data?.map((d) => d.yAxis);
    expect(thresholdValues).toContain(2.0);
    expect(thresholdValues).toContain(-2.0);
  });

  it("filters race control events by category, flag, and keyOnly", () => {
    const safetyCarOnly = filterRaceControlEvents(FIXTURE_RC, {
      category: "SafetyCar",
      flag: "ALL",
      keyOnly: false,
    });
    expect(safetyCarOnly).toHaveLength(4);

    const yellowFlags = filterRaceControlEvents(FIXTURE_RC, {
      category: "ALL",
      flag: "YELLOW",
      keyOnly: true,
    });
    expect(yellowFlags).toHaveLength(1);
    expect(yellowFlags[0]?.lap_number).toBe(1);
  });

  it("escapes special HTML characters in dynamic tooltip fields", () => {
    expect(escapeHtml(`<script>alert("x&'y")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;",
    );

    const xssDriver: DriverPace = {
      ...FIXTURE_DRIVERS[0]!,
      driver: {
        ...FIXTURE_DRIVERS[0]!.driver,
        name_acronym: `<img src="x" onerror='1&2'>`,
      },
    };
    const option = buildPaceChartOption({
      drivers: [xssDriver],
      selectedDriverNumbers: [xssDriver.driver.driver_number],
      metric: "fuel_corrected",
      gatingMode: "naive",
      showEwma: false,
      intervals: [],
      config: DEFAULT_CONFIG,
      totalRaceLaps: 58,
    });

    const tooltip = option.tooltip as { formatter?: (params: unknown) => string };
    const driverSeries = (option.series as Array<{ name?: string; data?: unknown[] }>).find(
      (s) => s.name === xssDriver.driver.name_acronym,
    );
    const firstValid = driverSeries?.data?.[0];
    const html = tooltip.formatter?.([
      { seriesName: xssDriver.driver.name_acronym, color: "#4781D7", data: firstValid },
    ]);

    expect(html).toBeDefined();
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=&quot;x&quot; onerror=&#39;1&amp;2&#39;&gt;");
  });

  it("renders pace and anomaly chart options through real ECharts SVG engine without runtime errors", () => {
    const intervals = extractTrackStatusIntervals(FIXTURE_RC, 58);
    const allDriverNumbers = FIXTURE_DRIVERS.map((d) => d.driver.driver_number);

    assertEChartsSvgRender(
      buildPaceChartOption({
        drivers: FIXTURE_DRIVERS,
        selectedDriverNumbers: allDriverNumbers,
        metric: "fuel_corrected",
        gatingMode: "gated",
        showEwma: true,
        intervals,
        config: DEFAULT_CONFIG,
        totalRaceLaps: 58,
      }),
    );

    assertEChartsSvgRender(
      buildPaceChartOption({
        drivers: FIXTURE_DRIVERS,
        selectedDriverNumbers: allDriverNumbers,
        metric: "raw",
        gatingMode: "naive",
        showEwma: false,
        intervals,
        config: DEFAULT_CONFIG,
        totalRaceLaps: 58,
      }),
    );

    // Empty driver selection with track status markArea bands still renders cleanly
    assertEChartsSvgRender(
      buildPaceChartOption({
        drivers: FIXTURE_DRIVERS,
        selectedDriverNumbers: [],
        metric: "fuel_corrected",
        gatingMode: "gated",
        showEwma: true,
        intervals,
        config: DEFAULT_CONFIG,
        totalRaceLaps: 58,
      }),
    );

    assertEChartsSvgRender(
      buildAnomalyChartOption({
        anomalies: FIXTURE_ANOMALIES,
        metric: "z_score",
        zThreshold: 2.0,
        totalRaceLaps: 58,
      }),
    );

    assertEChartsSvgRender(
      buildAnomalyChartOption({
        anomalies: [],
        metric: "ewma_residual_s",
        zThreshold: 2.0,
        totalRaceLaps: 58,
      }),
    );
  });

  it("staggers adjacent track status markArea labels onto distinct vertical tiers to prevent YELLOW/VSC/SC overlap", () => {
    const intervals = extractTrackStatusIntervals(FIXTURE_RC, 58);
    const positioned = layoutTrackStatusMarkArea(intervals, 58);

    // Abu Dhabi 2026: Lap 1 YELLOW + Lap 2 VSC are adjacent; Lap 38-39 VSC is distant
    // CHEQUERED FLAG on Lap 58 must NOT trigger a phantom RED flag band.
    expect(intervals.some((b) => b.kind === "RED")).toBe(false);
    expect(positioned).toHaveLength(3);
    expect(positioned[0]?.displayLabel).toBe("YEL");
    expect(positioned[0]?.labelTier).toBe(0);
    expect(positioned[1]?.displayLabel).toBe("VSC");
    expect(positioned[1]?.labelTier).toBe(1);
    expect(positioned[1]!.labelDistancePx).toBeGreaterThan(positioned[0]!.labelDistancePx);

    // Distant VSC on Lap 38-39 resets cleanly back to tier 0
    expect(positioned[2]?.displayLabel).toBe("VSC");
    expect(positioned[2]?.labelTier).toBe(0);

    // 3 consecutive bands (YELLOW L1, VSC L2, SC L3) occupy 3 distinct vertical tiers
    const tripleCrowded = layoutTrackStatusMarkArea(
      [
        {
          kind: "YELLOW",
          label: "YELLOW",
          startLap: 1,
          endLap: 1,
          fillColor: "rgba(250, 204, 21, 0.11)",
          borderColor: "#FACC15",
        },
        {
          kind: "VSC",
          label: "VSC",
          startLap: 2,
          endLap: 2,
          fillColor: "rgba(245, 158, 11, 0.18)",
          borderColor: "#F59E0B",
        },
        {
          kind: "SC",
          label: "SC",
          startLap: 3,
          endLap: 4,
          fillColor: "rgba(249, 115, 22, 0.18)",
          borderColor: "#F97316",
        },
      ],
      58,
    );
    expect(tripleCrowded.map((b) => b.labelTier)).toEqual([0, 1, 2]);
    expect(new Set(tripleCrowded.map((b) => b.labelDistancePx)).size).toBe(3);

    // Verify built ECharts option propagates distinct label.distance values and renders cleanly via SVG
    const paceOption = buildPaceChartOption({
      drivers: FIXTURE_DRIVERS,
      selectedDriverNumbers: [3],
      metric: "fuel_corrected",
      gatingMode: "gated",
      showEwma: true,
      intervals,
      config: DEFAULT_CONFIG,
      totalRaceLaps: 58,
    });
    const trackSeries = (
      paceOption.series as Array<{
        name?: string;
        markArea?: { data?: Array<[{ name?: string; label?: { distance?: number } }, unknown]> };
      }>
    ).find((s) => s.name === "Track Status");
    const distances = trackSeries?.markArea?.data?.map((pair) => pair[0].label?.distance);
    expect(distances).toEqual([6, 26, 6]);
    assertEChartsSvgRender(paceOption);
  });

  it("builds light-mode daylight ECharts options and passes real SVG render for pace and anomaly charts", () => {
    const intervals = extractTrackStatusIntervals(FIXTURE_RC, 58);
    const allDriverNumbers = FIXTURE_DRIVERS.map((d) => d.driver.driver_number);

    const lightPaceOption = buildPaceChartOption({
      drivers: FIXTURE_DRIVERS,
      selectedDriverNumbers: allDriverNumbers,
      metric: "fuel_corrected",
      gatingMode: "gated",
      showEwma: true,
      intervals,
      config: DEFAULT_CONFIG,
      totalRaceLaps: 58,
      theme: "light",
    });

    const tooltip = lightPaceOption.tooltip as {
      backgroundColor?: string;
      textStyle?: { color?: string };
    };
    expect(tooltip.backgroundColor).toBe("#FFFFFF");
    expect(tooltip.textStyle?.color).toBe("#111114");

    const trackSeries = (
      lightPaceOption.series as Array<{
        name?: string;
        markArea?: {
          data?: Array<[{ label?: { backgroundColor?: string } }, unknown]>;
        };
      }>
    ).find((s) => s.name === "Track Status");
    expect(trackSeries?.markArea?.data?.[0]?.[0]?.label?.backgroundColor).toBe(
      "rgba(255, 255, 255, 0.94)",
    );

    const lightAnomalyOption = buildAnomalyChartOption({
      anomalies: FIXTURE_ANOMALIES,
      metric: "z_score",
      zThreshold: 2.0,
      totalRaceLaps: 58,
      theme: "light",
    });
    const anomalyTooltip = lightAnomalyOption.tooltip as { backgroundColor?: string };
    expect(anomalyTooltip.backgroundColor).toBe("#FFFFFF");

    assertEChartsSvgRender(lightPaceOption);
    assertEChartsSvgRender(lightAnomalyOption);
  });
});
