"""Pure end-to-end pace analytics pipeline orchestrating all domain/analytics modules."""

import math
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Sequence
from datetime import UTC, datetime
from statistics import median

from app.core.exceptions import InvalidAnalyticsInputError
from app.domain.analytics.context_gating import (
    GatingEvaluation,
    TrackStatusInterval,
    build_track_status_intervals,
    evaluate_lap_gating,
)
from app.domain.analytics.ewma import EwmaPoint, compute_degradation_slope, compute_stint_ewma
from app.domain.analytics.fuel_correction import compute_fuel_corrected_lap_time, sanitize_finite
from app.domain.analytics.stint_mapping import EffectiveStint, map_laps_to_stints
from app.domain.analytics.zscore import ZScorePoint, compute_rolling_residual_zscores
from app.domain.models import (
    AnalyticsConfig,
    AnomalyDirection,
    AnomalyRecord,
    AnomalyStatus,
    Driver,
    DriverPaceSummary,
    EvaluatedLap,
    GateReason,
    GatingSummary,
    Lap,
    PitStop,
    RaceControlEvent,
    SessionInfo,
    SessionPaceAnalysis,
    Stint,
    StintAssignment,
    StintSummary,
    WeatherSample,
    WeatherSummary,
)

_MAX_NEAREST_WEATHER_DELTA_S = 600.0


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def validate_analytics_config(config: AnalyticsConfig) -> None:
    """Validate AnalyticsConfig parameters eagerly before running the pipeline."""
    if not math.isfinite(config.fuel_effect_s_per_kg) or config.fuel_effect_s_per_kg < 0.0:
        msg = "fuel_effect_s_per_kg must be finite and >= 0."
        raise InvalidAnalyticsInputError(
            msg,
            details={"fuel_effect_s_per_kg": config.fuel_effect_s_per_kg},
        )
    if not math.isfinite(config.fuel_burn_kg_per_lap) or config.fuel_burn_kg_per_lap <= 0.0:
        msg = "fuel_burn_kg_per_lap must be finite and > 0."
        raise InvalidAnalyticsInputError(
            msg,
            details={"fuel_burn_kg_per_lap": config.fuel_burn_kg_per_lap},
        )
    if not math.isfinite(config.ewma_alpha) or not (0.0 < config.ewma_alpha <= 1.0):
        msg = "ewma_alpha must be finite and in (0, 1]."
        raise InvalidAnalyticsInputError(msg, details={"ewma_alpha": config.ewma_alpha})
    if config.zscore_window < 2:
        msg = "zscore_window must be >= 2."
        raise InvalidAnalyticsInputError(msg, details={"zscore_window": config.zscore_window})
    if config.min_window_samples < 2 or config.min_window_samples > config.zscore_window:
        msg = "min_window_samples must be in [2, zscore_window]."
        raise InvalidAnalyticsInputError(
            msg,
            details={
                "min_window_samples": config.min_window_samples,
                "zscore_window": config.zscore_window,
            },
        )
    if not math.isfinite(config.z_threshold) or config.z_threshold <= 0.0:
        msg = "z_threshold must be finite and > 0."
        raise InvalidAnalyticsInputError(msg, details={"z_threshold": config.z_threshold})


def summarize_weather(samples: Sequence[WeatherSample]) -> tuple[WeatherSummary, tuple[str, ...]]:
    """Compute defensive min/max/mean ambient and track weather statistics."""
    if not samples:
        return WeatherSummary(sample_count=0), ()

    warnings: list[str] = []

    def _collect(vals: Sequence[float | None]) -> list[float]:
        out: list[float] = []
        for v in vals:
            clean = sanitize_finite(v)
            if clean is not None:
                out.append(clean)
        return out

    air = _collect([s.air_temperature_c for s in samples])
    raw_track = _collect([s.track_temperature_c for s in samples])
    track = [v for v in raw_track if v > 0.0]
    if len(track) < len(raw_track):
        warnings.append("WEATHER_SENSOR_DROPOUT_FILTERED")

    humidity = _collect([s.humidity_pct for s in samples])
    wind = _collect([s.wind_speed_ms for s in samples])
    rain = any((s.rainfall or 0) > 0 for s in samples)

    return (
        WeatherSummary(
            sample_count=len(samples),
            air_temp_min_c=round(min(air), 2) if air else None,
            air_temp_max_c=round(max(air), 2) if air else None,
            air_temp_mean_c=round(sum(air) / len(air), 2) if air else None,
            track_temp_min_c=round(min(track), 2) if track else None,
            track_temp_max_c=round(max(track), 2) if track else None,
            track_temp_mean_c=round(sum(track) / len(track), 2) if track else None,
            humidity_mean_pct=round(sum(humidity) / len(humidity), 2) if humidity else None,
            wind_speed_mean_ms=round(sum(wind) / len(wind), 2) if wind else None,
            rainfall_detected=rain,
        ),
        tuple(warnings),
    )


def _evaluate_stint_series(
    lap_numbers: Sequence[int],
    fuel_corrected_by_lap: dict[int, float | None],
    eligible_by_lap: dict[int, bool],
    config: AnalyticsConfig,
) -> tuple[dict[int, EwmaPoint], dict[int, ZScorePoint]]:
    values: list[float | None] = [
        fuel_corrected_by_lap[ln] if eligible_by_lap[ln] else None for ln in lap_numbers
    ]
    eligibility: list[bool] = [eligible_by_lap[ln] for ln in lap_numbers]

    ewma_points = compute_stint_ewma(values, alpha=config.ewma_alpha)
    residuals = [pt.residual_s for pt in ewma_points]
    z_points = compute_rolling_residual_zscores(
        residuals,
        is_eligible=eligibility,
        window=config.zscore_window,
        min_window_samples=config.min_window_samples,
        threshold=config.z_threshold,
    )

    ewma_map = dict(zip(lap_numbers, ewma_points, strict=True))
    z_map = dict(zip(lap_numbers, z_points, strict=True))
    return ewma_map, z_map


def _analyze_single_driver(
    driver: Driver,
    *,
    driver_laps: Sequence[Lap],
    driver_stints: Sequence[Stint],
    driver_pits: Sequence[PitStop],
    track_intervals: Sequence[TrackStatusInterval],
    session_start: datetime,
    total_race_laps: int,
    config: AnalyticsConfig,
) -> DriverPaceSummary:
    ordered_laps = sorted(driver_laps, key=lambda lap: lap.lap_number)
    pit_lap_numbers = frozenset(pit.lap_number for pit in driver_pits)

    stint_assignments, effective_stints, stint_warnings = map_laps_to_stints(
        ordered_laps,
        driver_stints,
    )
    warnings: list[str] = list(stint_warnings)

    gating_by_lap: dict[int, GatingEvaluation] = {}
    fuel_by_lap: dict[int, float | None] = {}

    for lap in ordered_laps:
        gating = evaluate_lap_gating(
            lap,
            pit_lap_numbers=pit_lap_numbers,
            track_intervals=track_intervals,
            session_start=session_start,
        )
        gating_by_lap[lap.lap_number] = gating
        warnings.extend(gating.warnings)

        fuel_by_lap[lap.lap_number] = compute_fuel_corrected_lap_time(
            lap.lap_duration_s,
            lap_number=lap.lap_number,
            total_race_laps=total_race_laps,
            fuel_effect_s_per_kg=config.fuel_effect_s_per_kg,
            fuel_burn_kg_per_lap=config.fuel_burn_kg_per_lap,
        )

    # Group lap numbers by mapped stint_number (reset EWMA & Z-score strictly per stint)
    laps_by_stint: dict[int, list[int]] = defaultdict(list)
    for lap in ordered_laps:
        assignment: StintAssignment = stint_assignments[lap.lap_number]
        if assignment.stint_number is not None:
            laps_by_stint[assignment.stint_number].append(lap.lap_number)

    gated_ewma_by_lap: dict[int, EwmaPoint] = {}
    gated_z_by_lap: dict[int, ZScorePoint] = {}
    naive_anomaly_laps: set[int] = set()

    for stint_lap_nums in laps_by_stint.values():
        gated_eligible = {
            ln: gating_by_lap[ln].is_clean and fuel_by_lap[ln] is not None for ln in stint_lap_nums
        }
        ewma_map, z_map = _evaluate_stint_series(
            stint_lap_nums,
            fuel_by_lap,
            gated_eligible,
            config,
        )
        gated_ewma_by_lap.update(ewma_map)
        gated_z_by_lap.update(z_map)

        # Naive comparison mode: ignores context gating (only requires valid finite fuel-corrected)
        naive_eligible = {ln: fuel_by_lap[ln] is not None for ln in stint_lap_nums}
        _, naive_z_map = _evaluate_stint_series(
            stint_lap_nums,
            fuel_by_lap,
            naive_eligible,
            config,
        )
        for ln, z_pt in naive_z_map.items():
            if z_pt.is_anomaly:
                naive_anomaly_laps.add(ln)

    evaluated_laps: list[EvaluatedLap] = []
    for lap in ordered_laps:
        ln = lap.lap_number
        assignment = stint_assignments[ln]
        gating = gating_by_lap[ln]
        fuel_s = fuel_by_lap[ln]

        if assignment.stint_number is None:
            ewma_pt = EwmaPoint(ewma_s=None, residual_s=None)
            z_pt = ZScorePoint(
                z_score=None,
                is_anomaly=False,
                direction=None,
                status=AnomalyStatus.UNMAPPED_STINT,
            )
        else:
            ewma_pt = gated_ewma_by_lap[ln]
            z_pt = gated_z_by_lap[ln]

        evaluated_laps.append(
            EvaluatedLap(
                lap=lap,
                stint_number=assignment.stint_number,
                compound=assignment.compound,
                is_clean=gating.is_clean,
                gate_reasons=gating.gate_reasons,
                fuel_corrected_s=round(fuel_s, 4) if fuel_s is not None else None,
                ewma_s=round(ewma_pt.ewma_s, 4) if ewma_pt.ewma_s is not None else None,
                ewma_residual_s=(
                    round(ewma_pt.residual_s, 4) if ewma_pt.residual_s is not None else None
                ),
                z_score=round(z_pt.z_score, 4) if z_pt.z_score is not None else None,
                is_anomaly=z_pt.is_anomaly,
                anomaly_direction=z_pt.direction,
                anomaly_status=z_pt.status,
            )
        )

    # Build per-stint summaries
    eval_by_stint: dict[int, list[EvaluatedLap]] = defaultdict(list)
    for ev in evaluated_laps:
        if ev.stint_number is not None:
            eval_by_stint[ev.stint_number].append(ev)

    stint_summaries: list[StintSummary] = []
    eff_by_num: dict[int, EffectiveStint] = {s.stint_number: s for s in effective_stints}
    for stint_num in sorted(eff_by_num):
        eff = eff_by_num[stint_num]
        stint_evals = eval_by_stint.get(stint_num, [])
        clean_pairs: list[tuple[int, float]] = [
            (ev.lap.lap_number, ev.fuel_corrected_s)
            for ev in stint_evals
            if ev.is_clean and ev.fuel_corrected_s is not None
        ]
        clean_vals = [val for _, val in clean_pairs]
        slope = compute_degradation_slope(clean_pairs)

        stint_summaries.append(
            StintSummary(
                driver_number=driver.driver_number,
                stint_number=stint_num,
                compound=eff.compound,
                lap_start=eff.lap_start,
                lap_end=eff.lap_end,
                tyre_age_at_start=eff.tyre_age_at_start,
                total_laps=len(stint_evals),
                clean_laps=len(clean_vals),
                mean_fuel_corrected_s=(
                    round(sum(clean_vals) / len(clean_vals), 4) if clean_vals else None
                ),
                median_fuel_corrected_s=round(median(clean_vals), 4) if clean_vals else None,
                best_fuel_corrected_s=round(min(clean_vals), 4) if clean_vals else None,
                degradation_slope_s_per_lap=round(slope, 5) if slope is not None else None,
                anomaly_count=sum(1 for ev in stint_evals if ev.is_anomaly),
            )
        )

    # Driver-level aggregates and DNF heuristic
    completed_laps = len(ordered_laps)
    clean_laps = sum(1 for ev in evaluated_laps if ev.is_clean)
    gated_laps = completed_laps - clean_laps

    raw_valid = [
        clean
        for lap in ordered_laps
        if (clean := sanitize_finite(lap.lap_duration_s)) is not None and clean > 0.0
    ]
    clean_fuel_vals = [
        ev.fuel_corrected_s
        for ev in evaluated_laps
        if ev.is_clean and ev.fuel_corrected_s is not None
    ]

    last_lap_incomplete = bool(
        evaluated_laps
        and (
            GateReason.MISSING_DURATION in evaluated_laps[-1].gate_reasons
            or GateReason.INVALID_DURATION in evaluated_laps[-1].gate_reasons
        )
    )
    is_likely_dnf = (
        completed_laps == 0
        or (total_race_laps > 3 and completed_laps < total_race_laps - 3)
        or last_lap_incomplete
    )
    if completed_laps == 0:
        warnings.append("DRIVER_NO_LAPS")

    gated_anomaly_count = sum(1 for ev in evaluated_laps if ev.is_anomaly)
    suppressed_count = sum(1 for ln in naive_anomaly_laps if not gating_by_lap[ln].is_clean)
    driver_gating_summary = GatingSummary(
        naive_anomaly_count=len(naive_anomaly_laps),
        gated_anomaly_count=gated_anomaly_count,
        suppressed_count=suppressed_count,
    )

    return DriverPaceSummary(
        driver=driver,
        completed_laps=completed_laps,
        clean_laps=clean_laps,
        gated_laps=gated_laps,
        is_likely_dnf=is_likely_dnf,
        best_raw_lap_s=round(min(raw_valid), 4) if raw_valid else None,
        best_fuel_corrected_s=round(min(clean_fuel_vals), 4) if clean_fuel_vals else None,
        mean_fuel_corrected_s=(
            round(sum(clean_fuel_vals) / len(clean_fuel_vals), 4) if clean_fuel_vals else None
        ),
        stints=tuple(stint_summaries),
        laps=tuple(evaluated_laps),
        gating_summary=driver_gating_summary,
        warnings=tuple(dict.fromkeys(warnings)),
    )


def analyze_session_pace(
    *,
    session: SessionInfo,
    drivers: Sequence[Driver],
    laps: Sequence[Lap],
    stints: Sequence[Stint],
    pit_stops: Sequence[PitStop],
    race_control: Sequence[RaceControlEvent],
    weather: Sequence[WeatherSample],
    config: AnalyticsConfig,
) -> SessionPaceAnalysis:
    """Run the full pure-Python pace & anomaly analytics pipeline for a session."""
    validate_analytics_config(config)

    session_warnings: list[str] = []
    if not race_control:
        session_warnings.append("EMPTY_RACE_CONTROL")
    if not weather:
        session_warnings.append("EMPTY_WEATHER")

    max_lap_seen = max((lap.lap_number for lap in laps), default=0)
    total_race_laps = session.total_laps if session.total_laps is not None else max_lap_seen

    track_intervals = build_track_status_intervals(race_control)
    weather_summary, weather_warnings = summarize_weather(weather)
    session_warnings.extend(weather_warnings)

    laps_by_driver: dict[int, list[Lap]] = defaultdict(list)
    for lap in laps:
        laps_by_driver[lap.driver_number].append(lap)

    stints_by_driver: dict[int, list[Stint]] = defaultdict(list)
    for stint in stints:
        stints_by_driver[stint.driver_number].append(stint)

    pits_by_driver: dict[int, list[PitStop]] = defaultdict(list)
    for pit in pit_stops:
        pits_by_driver[pit.driver_number].append(pit)

    driver_summaries: list[DriverPaceSummary] = []
    total_naive = 0
    total_gated = 0
    total_suppressed = 0

    for driver in sorted(drivers, key=lambda d: d.driver_number):
        summary = _analyze_single_driver(
            driver,
            driver_laps=laps_by_driver.get(driver.driver_number, []),
            driver_stints=stints_by_driver.get(driver.driver_number, []),
            driver_pits=pits_by_driver.get(driver.driver_number, []),
            track_intervals=track_intervals,
            session_start=session.date_start,
            total_race_laps=total_race_laps,
            config=config,
        )
        driver_summaries.append(summary)
        total_naive += summary.gating_summary.naive_anomaly_count
        total_gated += summary.gating_summary.gated_anomaly_count
        total_suppressed += summary.gating_summary.suppressed_count

    return SessionPaceAnalysis(
        session=session,
        total_race_laps=total_race_laps,
        config=config,
        gating_summary=GatingSummary(
            naive_anomaly_count=total_naive,
            gated_anomaly_count=total_gated,
            suppressed_count=total_suppressed,
        ),
        drivers=tuple(driver_summaries),
        weather_summary=weather_summary,
        warnings=tuple(dict.fromkeys(session_warnings)),
    )


def find_nearest_weather(
    target_time: datetime | None,
    weather_samples: Sequence[WeatherSample],
) -> WeatherSample | None:
    """Find the closest weather sample to `target_time` within 10 minutes."""
    if target_time is None or not weather_samples:
        return None
    ordered = sorted(weather_samples, key=lambda w: _to_utc(w.recorded_at))
    timestamps = [_to_utc(w.recorded_at) for w in ordered]
    target_utc = _to_utc(target_time)

    idx = bisect_left(timestamps, target_utc)
    candidates: list[WeatherSample] = []
    if idx < len(ordered):
        candidates.append(ordered[idx])
    if idx > 0:
        candidates.append(ordered[idx - 1])

    best = min(
        candidates,
        key=lambda sample: abs((_to_utc(sample.recorded_at) - target_utc).total_seconds()),
    )
    delta_s = abs((_to_utc(best.recorded_at) - target_utc).total_seconds())
    return best if delta_s <= _MAX_NEAREST_WEATHER_DELTA_S else None


def extract_anomalies(
    analysis: SessionPaceAnalysis,
    *,
    weather: Sequence[WeatherSample],
    direction: AnomalyDirection | None = None,
) -> list[AnomalyRecord]:
    """Extract detected anomalies sorted by `|z_score|` descending, enriched with weather."""
    ordered_weather = sorted(weather, key=lambda w: _to_utc(w.recorded_at))
    anomalies: list[AnomalyRecord] = []

    for driver_summary in analysis.drivers:
        for ev in driver_summary.laps:
            if not ev.is_anomaly or ev.z_score is None or ev.anomaly_direction is None:
                continue
            if direction is not None and ev.anomaly_direction != direction:
                continue
            anomalies.append(
                AnomalyRecord(
                    driver=driver_summary.driver,
                    lap_number=ev.lap.lap_number,
                    stint_number=ev.stint_number,
                    compound=ev.compound,
                    raw_lap_duration_s=sanitize_finite(ev.lap.lap_duration_s),
                    fuel_corrected_s=ev.fuel_corrected_s,
                    ewma_s=ev.ewma_s,
                    ewma_residual_s=ev.ewma_residual_s,
                    z_score=ev.z_score,
                    direction=ev.anomaly_direction,
                    date_start=ev.lap.date_start,
                    nearest_weather=find_nearest_weather(ev.lap.date_start, ordered_weather),
                )
            )

    anomalies.sort(key=lambda rec: (-abs(rec.z_score), rec.driver.driver_number, rec.lap_number))
    return anomalies
