import * as echarts from "echarts";
import type { EChartsCoreOption } from "echarts";
import { describe, expect, it } from "vitest";

import type { DriverPace, EvaluatedLap, TelemetryCompareResponse } from "@/api/client";
import {
  buildTelemetryPanelOptions,
  computeSectorBoundaries,
  computeTelemetrySummary,
  findPreviousCleanLap,
  resolveTelemetrySelection,
  resolveTelemetryTraceStyles,
  splitDeltaPositiveNegative,
} from "@/features/telemetry/telemetryTransforms";
import sessionFixture from "@/test/fixtures/abuDhabi2026.json";
import telemetryFixture from "@/test/fixtures/telemetryCompareAbuDhabi2026.json";

const COMPARISON = telemetryFixture as TelemetryCompareResponse;
const DRIVERS = sessionFixture.sessionPace.drivers as DriverPace[];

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

describe("telemetryTransforms pure helpers", () => {
  it("computes deterministic KPI summary (delta range, peak speeds, throttle/brake duty cycles, DRS null flag)", () => {
    const summary = computeTelemetrySummary(COMPARISON);

    expect(summary.deltaStartS).toBeCloseTo(0.058, 3);
    expect(summary.deltaEndS).toBeCloseTo(0.298, 3);
    expect(summary.minDeltaS).toBeCloseTo(-0.4181, 4);
    expect(summary.minDeltaDistanceM).toBe(3545.0);
    expect(summary.maxDeltaS).toBeCloseTo(0.5392, 4);
    expect(summary.maxDeltaDistanceM).toBe(5154.0);

    expect(summary.peakSpeedAKph).toBe(315.8);
    expect(summary.peakSpeedADistanceM).toBe(2021.0);
    expect(summary.peakSpeedBKph).toBe(327.0);
    expect(summary.peakSpeedBDistanceM).toBe(2064.0);

    // 12 of 20 points >= 98% throttle for VER (60.0%), 10 of 20 for NOR (50.0%)
    expect(summary.fullThrottlePctA).toBeCloseTo(60.0, 1);
    expect(summary.fullThrottlePctB).toBeCloseTo(50.0, 1);

    // 3 of 20 points brake > 0 for VER (15.0%), 4 of 20 for NOR (20.0%)
    expect(summary.brakingPctA).toBeCloseTo(15.0, 1);
    expect(summary.brakingPctB).toBeCloseTo(20.0, 1);

    expect(summary.allDrsNull).toBe(true);
    expect(summary.distanceDiscrepancyAPct).toBeLessThan(2.0);
    expect(summary.distanceDiscrepancyBPct).toBeLessThan(2.0);
  });

  it("handles empty points and null/NaN channel values safely without producing NaN", () => {
    const emptyComp: TelemetryCompareResponse = {
      ...COMPARISON,
      points: [],
    };
    const emptySummary = computeTelemetrySummary(emptyComp);
    expect(emptySummary.deltaEndS).toBeNull();
    expect(emptySummary.peakSpeedAKph).toBeNull();
    expect(emptySummary.fullThrottlePctA).toBeNull();
    expect(emptySummary.brakingPctA).toBeNull();

    const dirtyComp: TelemetryCompareResponse = {
      ...COMPARISON,
      points: [
        {
          ...COMPARISON.points[0]!,
          speed_a: Number.NaN,
          throttle_a: null,
          brake_a: null,
          drs_a: 12,
        },
      ],
    };
    const dirtySummary = computeTelemetrySummary(dirtyComp);
    expect(dirtySummary.peakSpeedAKph).toBeNull();
    expect(dirtySummary.fullThrottlePctA).toBeNull();
    expect(dirtySummary.brakingPctA).toBeNull();
    expect(dirtySummary.allDrsNull).toBe(false);
  });

  it("interpolates S1/S2 and S2/S3 sector boundaries and degrades cleanly when missing", () => {
    const verDriver = DRIVERS.find((d) => d.driver.name_acronym === "VER");
    const verLap10 = verDriver?.laps.find((l) => l.lap_number === 10) ?? null;
    expect(verLap10).not.toBeNull();

    const markers = computeSectorBoundaries(
      COMPARISON.points,
      COMPARISON.reference_distance_m,
      verLap10,
    );
    expect(markers).toHaveLength(2);
    expect(markers[0]).toEqual({ label: "S1 / S2", distanceM: 1165 });
    expect(markers[1]).toEqual({ label: "S2 / S3", distanceM: 3545 });

    const missingSectors: EvaluatedLap = { ...verLap10!, sector_1_s: null, sector_2_s: null };
    expect(
      computeSectorBoundaries(COMPARISON.points, COMPARISON.reference_distance_m, missingSectors),
    ).toEqual([]);
    expect(
      computeSectorBoundaries(COMPARISON.points, COMPARISON.reference_distance_m, null),
    ).toEqual([]);
  });

  it("builds 5 synchronized panel options with step charts for brake/gear and escaped HTML tooltips", () => {
    const xssComp: TelemetryCompareResponse = {
      ...COMPARISON,
      driver_a: {
        ...COMPARISON.driver_a,
        name_acronym: `<script>alert("a&'b")</script>`,
      },
    };
    const panels = buildTelemetryPanelOptions({
      comparison: xssComp,
      sectorBoundaries: [{ label: "S1 / S2", distanceM: 1165 }],
    });

    const brakeSeries = panels.brakeOption.series as Array<{ step?: string }>;
    const gearSeries = panels.gearOption.series as Array<{ step?: string }>;
    expect(brakeSeries[0]?.step).toBe("end");
    expect(brakeSeries[1]?.step).toBe("end");
    expect(gearSeries[0]?.step).toBe("end");
    expect(gearSeries[1]?.step).toBe("end");

    // Gear panel carries interactive horizontal slider dataZoom
    const gearZoom = panels.gearOption.dataZoom as Array<{ type?: string }>;
    expect(gearZoom.some((z) => z.type === "slider")).toBe(true);

    // Every panel with a top yAxis.name leaves enough grid.top headroom to prevent canvas clipping
    const allPanelOptions = [
      panels.deltaOption,
      panels.speedOption,
      panels.throttleOption,
      panels.brakeOption,
      panels.gearOption,
    ];
    for (const opt of allPanelOptions) {
      const grid = opt.grid as { top?: number } | undefined;
      const yAxis = opt.yAxis as
        { name?: string; nameGap?: number; nameTextStyle?: { fontSize?: number } } | undefined;
      if (yAxis?.name) {
        const top = grid?.top ?? 0;
        const nameGap = yAxis.nameGap ?? 15;
        const fontSize = yAxis.nameTextStyle?.fontSize ?? 12;
        expect(top).toBeGreaterThanOrEqual(nameGap + fontSize + 8);
      }
    }

    // Delta & Speed HTML tooltips escape special HTML characters
    const deltaTooltip = panels.deltaOption.tooltip as { formatter?: (p: unknown) => string };
    const deltaHtml = deltaTooltip.formatter?.([{ value: [3545, 0.25] }]) ?? "";
    expect(deltaHtml).not.toContain("<script>");
    expect(deltaHtml).toContain("&lt;script&gt;alert(&quot;a&amp;&#39;b&quot;)&lt;/script&gt;");

    const speedTooltip = panels.speedOption.tooltip as { formatter?: (p: unknown) => string };
    const speedHtml =
      speedTooltip.formatter?.([
        { seriesName: `<img src=x>`, color: "#4781D7", value: [2021, 315.8] },
        { seriesName: "NOR L10", color: "#F47600", value: [2021, 327.0] },
      ]) ?? "";
    expect(speedHtml).not.toContain("<img");
    expect(speedHtml).toContain("&lt;img src=x&gt;");
  });

  it("resolves URL deep-links (Inspect Lap self-comparison), default VER vs NOR L10, and dashed self styles", () => {
    // Deep-link from Anomaly Inspector: HAM (#44) Lap 51 -> auto-pairs against HAM Lap 50
    const deepLinked = resolveTelemetrySelection(DRIVERS, {
      driverA: 44,
      lapA: 51,
      driverB: null,
      lapB: null,
    });
    expect(deepLinked).toEqual({
      driverA: 44,
      lapA: 51,
      driverB: 44,
      lapB: 50,
    });

    // Default visit without URL params -> VER L10 vs NOR L10
    const defaultSel = resolveTelemetrySelection(DRIVERS, {
      driverA: null,
      lapA: null,
      driverB: null,
      lapB: null,
    });
    expect(defaultSel).toEqual({
      driverA: 3,
      lapA: 10,
      driverB: 1,
      lapB: 10,
    });

    // Previous clean lap skips gated laps cleanly
    const verDriver = DRIVERS.find((d) => d.driver.driver_number === 3)!;
    expect(findPreviousCleanLap(verDriver, 15)).toBe(13);

    // Self-comparison uses distinct dashed comparison style
    const selfStyles = resolveTelemetryTraceStyles(
      COMPARISON.driver_a,
      51,
      COMPARISON.driver_a,
      50,
    );
    expect(selfStyles.isSelfComparison).toBe(true);
    expect(selfStyles.lineTypeA).toBe("solid");
    expect(selfStyles.lineTypeB).toBe("dashed");
    expect(selfStyles.colorB).not.toBe(selfStyles.colorA);
  });

  it("splits delta series with exact linear zero-crossing interpolation", () => {
    const { positiveData, negativeData } = splitDeltaPositiveNegative([
      [0, 0.2],
      [1000, -0.2],
      [2000, null],
      [3000, -0.1],
      [4000, 0.3],
    ]);

    expect(positiveData).toEqual([
      [0, 0.2],
      [500, 0],
      [1000, null],
      [2000, null],
      [3000, null],
      [3250, 0],
      [4000, 0.3],
    ]);
    expect(negativeData).toEqual([
      [0, null],
      [500, 0],
      [1000, -0.2],
      [2000, null],
      [3000, -0.1],
      [3250, 0],
      [4000, null],
    ]);
  });

  it("renders all 5 telemetry panels through real ECharts SVG engine without runtime coord errors", () => {
    const verDriver = DRIVERS.find((d) => d.driver.name_acronym === "VER");
    const verLap10 = verDriver?.laps.find((l) => l.lap_number === 10) ?? null;
    const sectorBoundaries = computeSectorBoundaries(
      COMPARISON.points,
      COMPARISON.reference_distance_m,
      verLap10,
    );

    const scenarios: Array<{
      readonly name: string;
      readonly comparison: TelemetryCompareResponse;
      readonly boundaries: typeof sectorBoundaries;
    }> = [
      {
        name: "sector_anchored with S1/S2 and S2/S3 boundaries",
        comparison: COMPARISON,
        boundaries: sectorBoundaries,
      },
      {
        name: "lap_length fallback without sector boundaries",
        comparison: { ...COMPARISON, normalization_mode: "lap_length" },
        boundaries: [],
      },
      {
        name: "all-positive delta trace",
        comparison: {
          ...COMPARISON,
          points: COMPARISON.points.map((pt) => ({ ...pt, delta_s: 0.42 })),
        },
        boundaries: sectorBoundaries,
      },
      {
        name: "all-negative delta trace",
        comparison: {
          ...COMPARISON,
          points: COMPARISON.points.map((pt) => ({ ...pt, delta_s: -0.35 })),
        },
        boundaries: sectorBoundaries,
      },
      {
        name: "all-zero self-identical delta trace",
        comparison: {
          ...COMPARISON,
          points: COMPARISON.points.map((pt) => ({ ...pt, delta_s: 0 })),
        },
        boundaries: [],
      },
      {
        name: "all-null and non-finite channel values",
        comparison: {
          ...COMPARISON,
          points: COMPARISON.points.slice(0, 4).map((pt) => ({
            ...pt,
            delta_s: Number.NaN,
            speed_a: null,
            speed_b: null,
            throttle_a: null,
            throttle_b: null,
            brake_a: null,
            brake_b: null,
            n_gear_a: null,
            n_gear_b: null,
          })),
        },
        boundaries: [],
      },
      {
        name: "empty telemetry points array",
        comparison: { ...COMPARISON, points: [] },
        boundaries: [],
      },
    ];

    for (const scenario of scenarios) {
      const panels = buildTelemetryPanelOptions({
        comparison: scenario.comparison,
        sectorBoundaries: scenario.boundaries,
      });
      assertEChartsSvgRender(panels.deltaOption);
      assertEChartsSvgRender(panels.speedOption);
      assertEChartsSvgRender(panels.throttleOption);
      assertEChartsSvgRender(panels.brakeOption);
      assertEChartsSvgRender(panels.gearOption);
    }
  });

  it("builds light-mode 5-panel telemetry options with crisp daylight contrast and passes real SVG render", () => {
    const verDriver = DRIVERS.find((d) => d.driver.name_acronym === "VER");
    const verLap10 = verDriver?.laps.find((l) => l.lap_number === 10) ?? null;
    const sectorBoundaries = computeSectorBoundaries(
      COMPARISON.points,
      COMPARISON.reference_distance_m,
      verLap10,
    );

    const selfLightStyles = resolveTelemetryTraceStyles(
      COMPARISON.driver_a,
      51,
      COMPARISON.driver_a,
      50,
      "light",
    );
    expect(selfLightStyles.colorB).toBe("#D97706");

    const panels = buildTelemetryPanelOptions({
      comparison: COMPARISON,
      sectorBoundaries,
      theme: "light",
    });

    const allPanels = [
      panels.deltaOption,
      panels.speedOption,
      panels.throttleOption,
      panels.brakeOption,
      panels.gearOption,
    ];

    for (const opt of allPanels) {
      const tooltip = opt.tooltip as { backgroundColor?: string; textStyle?: { color?: string } };
      expect(tooltip.backgroundColor).toBe("#FFFFFF");
      expect(tooltip.textStyle?.color).toBe("#111114");

      const grid = opt.grid as { top?: number } | undefined;
      const yAxis = opt.yAxis as
        { name?: string; nameGap?: number; nameTextStyle?: { fontSize?: number } } | undefined;
      if (yAxis?.name) {
        const top = grid?.top ?? 0;
        const nameGap = yAxis.nameGap ?? 15;
        const fontSize = yAxis.nameTextStyle?.fontSize ?? 12;
        expect(top).toBeGreaterThanOrEqual(nameGap + fontSize + 8);
      }

      assertEChartsSvgRender(opt);
    }
  });
});
