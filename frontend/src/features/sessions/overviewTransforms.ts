import type { AnomalyRecord, DriverInfo, DriverPace } from "@/api/client";
import { filterAndSortAnomalies, toFiniteNumber } from "@/features/pace/paceTransforms";
import { getTyreCompoundStyle, normalizeTeamColor, type TyreCompoundStyle } from "@/lib/f1Theme";

export interface TimingTowerStintChip {
  readonly stintNumber: number;
  readonly compound: string;
  readonly style: TyreCompoundStyle;
  readonly lapStart: number;
  readonly lapEnd: number;
}

export interface TimingTowerRow {
  readonly position: number;
  readonly driverNumber: number;
  readonly nameAcronym: string;
  readonly fullName: string;
  readonly teamName: string;
  readonly teamColor: string;
  readonly bestFuelCorrectedS: number | null;
  readonly meanFuelCorrectedS: number | null;
  readonly degradationSlopeSPerLap: number | null;
  readonly stints: readonly TimingTowerStintChip[];
  readonly anomalyCount: number;
  readonly cleanLaps: number;
  readonly completedLaps: number;
  readonly isLikelyDnf: boolean;
}

export interface CriticalAnomalySpotterItem {
  readonly record: AnomalyRecord;
  readonly teamColor: string;
  readonly compoundStyle: TyreCompoundStyle;
}

/**
 * Compute clean-lap-weighted mean tyre degradation slope (s/lap) across a driver's stints.
 * Falls back cleanly to arithmetic mean or null when finite slopes are unavailable.
 */
export function computeWeightedDegradationSlope(driverPace: DriverPace): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  let plainSum = 0;
  let plainCount = 0;

  for (const stint of driverPace.stints) {
    const slope = toFiniteNumber(stint.degradation_slope_s_per_lap);
    if (slope === null) {
      continue;
    }
    plainSum += slope;
    plainCount += 1;

    const weight = stint.clean_laps > 0 ? stint.clean_laps : stint.total_laps;
    if (weight > 0) {
      weightedSum += slope * weight;
      totalWeight += weight;
    }
  }

  if (totalWeight > 0) {
    return weightedSum / totalWeight;
  }
  if (plainCount > 0) {
    return plainSum / plainCount;
  }
  return null;
}

/**
 * Build deterministic Race Pace Timing Tower rows sorted by active status, then mean
 * fuel-corrected pace ascending (fastest sustained race pace at P1).
 */
export function buildTimingTowerRows(drivers: readonly DriverPace[]): TimingTowerRow[] {
  const sorted = [...drivers].sort((a, b) => {
    if (a.is_likely_dnf !== b.is_likely_dnf) {
      return a.is_likely_dnf ? 1 : -1;
    }
    const meanA = toFiniteNumber(a.mean_fuel_corrected_s);
    const meanB = toFiniteNumber(b.mean_fuel_corrected_s);
    if (meanA !== null && meanB !== null && meanA !== meanB) {
      return meanA - meanB;
    }
    if (meanA !== null && meanB === null) return -1;
    if (meanA === null && meanB !== null) return 1;

    const bestA = toFiniteNumber(a.best_fuel_corrected_s);
    const bestB = toFiniteNumber(b.best_fuel_corrected_s);
    if (bestA !== null && bestB !== null && bestA !== bestB) {
      return bestA - bestB;
    }
    return a.driver.driver_number - b.driver.driver_number;
  });

  return sorted.map((item, idx) => {
    const sortedStints = [...item.stints].sort((a, b) => a.stint_number - b.stint_number);
    return {
      position: idx + 1,
      driverNumber: item.driver.driver_number,
      nameAcronym: item.driver.name_acronym,
      fullName: item.driver.full_name,
      teamName: item.driver.team_name ?? "-",
      teamColor: normalizeTeamColor(item.driver.team_colour),
      bestFuelCorrectedS: toFiniteNumber(item.best_fuel_corrected_s),
      meanFuelCorrectedS: toFiniteNumber(item.mean_fuel_corrected_s),
      degradationSlopeSPerLap: computeWeightedDegradationSlope(item),
      stints: sortedStints.map((stint) => ({
        stintNumber: stint.stint_number,
        compound: stint.compound,
        style: getTyreCompoundStyle(stint.compound),
        lapStart: stint.lap_start,
        lapEnd: stint.lap_end,
      })),
      anomalyCount: item.gating_summary.gated_anomaly_count,
      cleanLaps: item.clean_laps,
      completedLaps: item.completed_laps,
      isLikelyDnf: item.is_likely_dnf,
    };
  });
}

/**
 * Select top N anomalies sorted by |z_score| descending and enrich with resolved team colors.
 */
export function selectTopCriticalAnomalies(
  anomalies: readonly AnomalyRecord[],
  drivers: readonly DriverInfo[],
  limit = 4,
): CriticalAnomalySpotterItem[] {
  const colorByDriver = new Map<number, string>();
  for (const d of drivers) {
    colorByDriver.set(d.driver_number, normalizeTeamColor(d.team_colour));
  }

  const ranked = filterAndSortAnomalies(anomalies, {
    driverNumber: null,
    direction: "ALL",
  }).slice(0, Math.max(0, limit));

  return ranked.map((record) => ({
    record,
    teamColor: colorByDriver.get(record.driver_number) ?? "#71717A",
    compoundStyle: getTyreCompoundStyle(record.compound),
  }));
}

export function sortSessionRosterDrivers(drivers: readonly DriverInfo[]): DriverInfo[] {
  return [...drivers].sort((a, b) => {
    if (a.is_tracked !== b.is_tracked) {
      return a.is_tracked ? -1 : 1;
    }
    return a.driver_number - b.driver_number;
  });
}
