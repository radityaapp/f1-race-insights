import { describe, expect, it } from "vitest";

import type { DriverPace, EvaluatedLap, TelemetryCompareResponse } from "@/api/client";
import {
  buildTelemetryPanelOptions,
  computeSectorBoundaries,
  computeTelemetrySummary,
  findPreviousCleanLap,
  resolveTelemetrySelection,
  resolveTelemetryTraceStyles,
} from "@/features/telemetry/telemetryTransforms";
import sessionFixture from "@/test/fixtures/abuDhabi2026.json";
import telemetryFixture from "@/test/fixtures/telemetryCompareAbuDhabi2026.json";

const COMPARISON = telemetryFixture as TelemetryCompareResponse;
const DRIVERS = sessionFixture.sessionPace.drivers as DriverPace[];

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
});
