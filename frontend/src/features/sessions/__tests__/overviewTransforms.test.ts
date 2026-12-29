import { describe, expect, it } from "vitest";

import type { AnomalyRecord, DriverInfo, DriverPace } from "@/api/client";
import {
  buildTimingTowerRows,
  computeWeightedDegradationSlope,
  selectTopCriticalAnomalies,
} from "@/features/sessions/overviewTransforms";
import fixture from "@/test/fixtures/abuDhabi2026.json";

const DRIVERS_PACE = fixture.sessionPace.drivers as DriverPace[];
const SESSION_DRIVERS = fixture.sessionDetail.drivers as DriverInfo[];
const ANOMALIES = fixture.sessionAnomalies.anomalies as AnomalyRecord[];

describe("overviewTransforms pure helpers", () => {
  it("ranks timing tower rows by active status then mean fuel-corrected pace and computes weighted degradation", () => {
    const dnfDriver: DriverPace = {
      ...DRIVERS_PACE[0]!,
      driver: { ...DRIVERS_PACE[0]!.driver, driver_number: 99, name_acronym: "DNF" },
      mean_fuel_corrected_s: 84.0,
      is_likely_dnf: true,
    };

    const rows = buildTimingTowerRows([dnfDriver, ...DRIVERS_PACE]);
    expect(rows[rows.length - 1]?.nameAcronym).toBe("DNF");
    expect(rows[rows.length - 1]?.isLikelyDnf).toBe(true);
    expect(rows[0]?.position).toBe(1);

    // Weighted degradation slope is finite and ignores NaN/null slopes safely
    const verDriver = DRIVERS_PACE.find((d) => d.driver.name_acronym === "VER")!;
    const weighted = computeWeightedDegradationSlope(verDriver);
    expect(weighted).not.toBeNull();
    expect(weighted!).toBeGreaterThan(0.05);
    expect(weighted!).toBeLessThan(0.2);

    const nullSlopeDriver: DriverPace = {
      ...verDriver,
      stints: verDriver.stints.map((s) => ({ ...s, degradation_slope_s_per_lap: null })),
    };
    expect(computeWeightedDegradationSlope(nullSlopeDriver)).toBeNull();
  });

  it("selects top N critical anomalies by |z_score| descending with resolved team colors", () => {
    const top2 = selectTopCriticalAnomalies(ANOMALIES, SESSION_DRIVERS, 2);
    expect(top2).toHaveLength(2);
    expect(top2[0]?.record.name_acronym).toBe("HAM");
    expect(top2[0]?.teamColor).toBe("#ED1131");
    expect(top2[1]?.record.name_acronym).toBe("NOR");
    expect(top2[1]?.teamColor).toBe("#F47600");
  });
});
