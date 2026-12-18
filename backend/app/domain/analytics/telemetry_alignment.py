"""Distance-based telemetry alignment and delta-time curve (100% pure Python stdlib)."""

import math
from bisect import bisect_right
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.exceptions import InsufficientDataError, InvalidAnalyticsInputError
from app.domain.analytics.fuel_correction import sanitize_finite
from app.domain.models import (
    CarDataPoint,
    Lap,
    NormalizationMode,
    TelemetryAlignedPoint,
    TelemetryComparison,
)

DEFAULT_YAS_MARINA_DISTANCE_M = 5281.0
_MIN_GRID_POINTS = 50
_MAX_GRID_POINTS = 2000
_TIME_GAP_WARNING_S = 1.5
_DISTANCE_DISCREPANCY_RATIO = 0.03


@dataclass(frozen=True, slots=True)
class _IntegratedSample:
    elapsed_s: float
    raw_distance_m: float
    speed: float
    rpm: float | None
    throttle: float | None
    brake: int | None
    n_gear: int | None
    drs: int | None


@dataclass(frozen=True, slots=True)
class _PreparedLapTrace:
    samples: list[_IntegratedSample]
    raw_total_distance_m: float
    warnings: list[str]


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _prepare_lap_trace(
    lap: Lap,
    raw_samples: Sequence[CarDataPoint],
    *,
    label: str,
) -> _PreparedLapTrace:
    warnings: list[str] = []

    # Sort ascending by timestamp and deduplicate identical timestamps (last-write-wins)
    by_ts: dict[datetime, CarDataPoint] = {}
    for point in sorted(raw_samples, key=lambda p: _to_utc(p.recorded_at)):
        by_ts[_to_utc(point.recorded_at)] = point

    ordered = list(by_ts.items())
    if len(ordered) < 2:
        msg = f"Insufficient car_data samples for lap {label} (need at least 2 valid samples)."
        raise InsufficientDataError(
            msg,
            details={"lap_label": label, "sample_count": len(ordered)},
        )

    if lap.date_start is not None:
        t_start = _to_utc(lap.date_start)
    else:
        t_start = ordered[0][0]
        warnings.append(f"MISSING_LAP_START_{label}")

    integrated: list[_IntegratedSample] = []
    cumulative_d = 0.0
    prev_t: float | None = None
    prev_v_ms: float | None = None

    for ts, point in ordered:
        if point.speed is None or not math.isfinite(float(point.speed)) or point.speed < 0:
            continue

        t_rel = (ts - t_start).total_seconds()
        v_ms = float(point.speed) / 3.6

        if prev_t is not None and prev_v_ms is not None:
            dt = t_rel - prev_t
            if dt <= 0.0:
                continue
            if dt > _TIME_GAP_WARNING_S:
                warnings.append(f"TELEMETRY_TIME_GAP_{label}")
            cumulative_d += 0.5 * (prev_v_ms + v_ms) * dt

        integrated.append(
            _IntegratedSample(
                elapsed_s=t_rel,
                raw_distance_m=cumulative_d,
                speed=float(point.speed),
                rpm=float(point.rpm) if point.rpm is not None else None,
                throttle=float(point.throttle) if point.throttle is not None else None,
                brake=point.brake,
                n_gear=point.n_gear,
                drs=point.drs,
            )
        )
        prev_t = t_rel
        prev_v_ms = v_ms

    if len(integrated) < 2 or cumulative_d <= 0.0:
        msg = f"Insufficient valid speed samples to integrate distance for lap {label}."
        raise InsufficientDataError(
            msg,
            details={
                "lap_label": label,
                "valid_sample_count": len(integrated),
                "raw_integrated_distance_m": round(cumulative_d, 2),
            },
        )

    return _PreparedLapTrace(
        samples=integrated,
        raw_total_distance_m=cumulative_d,
        warnings=warnings,
    )


def _interpolate_distance_at_time(
    samples: Sequence[_IntegratedSample],
    target_t: float,
) -> float | None:
    times = [s.elapsed_s for s in samples]
    if target_t <= times[0] or target_t >= times[-1]:
        return None
    idx = bisect_right(times, target_t)
    lo = max(0, idx - 1)
    hi = min(len(samples) - 1, idx)
    if lo == hi:
        return samples[lo].raw_distance_m
    dt = times[hi] - times[lo]
    if dt <= 1e-12:
        return samples[lo].raw_distance_m
    frac = (target_t - times[lo]) / dt
    return samples[lo].raw_distance_m + frac * (
        samples[hi].raw_distance_m - samples[lo].raw_distance_m
    )


def _valid_sector_boundaries(lap: Lap) -> tuple[float, float] | None:
    s1 = sanitize_finite(lap.sector_1_s)
    s2 = sanitize_finite(lap.sector_2_s)
    s3 = sanitize_finite(lap.sector_3_s)
    if s1 is None or s2 is None or s3 is None:
        return None
    if s1 <= 0.0 or s2 <= 0.0 or s3 <= 0.0:
        return None
    return s1, s1 + s2


def _normalize_piecewise_sector(
    samples: Sequence[_IntegratedSample],
    *,
    d_s1: float,
    d_s2: float,
    d_total: float,
    anchor_s1: float,
    anchor_s2: float,
    target_distance_m: float,
) -> list[float]:
    normalized: list[float] = []
    for sample in samples:
        d = sample.raw_distance_m
        if d <= d_s1:
            mapped = (d / d_s1) * anchor_s1
        elif d <= d_s2:
            mapped = anchor_s1 + ((d - d_s1) / (d_s2 - d_s1)) * (anchor_s2 - anchor_s1)
        else:
            mapped = anchor_s2 + ((d - d_s2) / (d_total - d_s2)) * (target_distance_m - anchor_s2)
        normalized.append(min(target_distance_m, max(0.0, mapped)))
    return normalized


def _normalize_linear(
    samples: Sequence[_IntegratedSample],
    *,
    d_total: float,
    target_distance_m: float,
) -> list[float]:
    return [
        min(target_distance_m, max(0.0, (s.raw_distance_m / d_total) * target_distance_m))
        for s in samples
    ]


def _lerp_optional(a: float | None, b: float | None, frac: float) -> float | None:
    if a is None and b is None:
        return None
    if a is None:
        return sanitize_finite(b)
    if b is None:
        return sanitize_finite(a)
    return sanitize_finite(a + frac * (b - a))


def _resample_trace(
    samples: Sequence[_IntegratedSample],
    norm_distances: Sequence[float],
    grid: Sequence[float],
) -> list[
    tuple[float, float | None, float | None, float | None, int | None, int | None, int | None]
]:
    """Resample continuous channels linearly and discrete channels via step/previous sample."""
    n_samples = len(samples)
    out: list[
        tuple[float, float | None, float | None, float | None, int | None, int | None, int | None]
    ] = []

    for d_target in grid:
        idx = bisect_right(norm_distances, d_target)
        if idx <= 0:
            s = samples[0]
            out.append((s.elapsed_s, s.speed, s.rpm, s.throttle, s.brake, s.n_gear, s.drs))
            continue
        if idx >= n_samples:
            s = samples[-1]
            out.append((s.elapsed_s, s.speed, s.rpm, s.throttle, s.brake, s.n_gear, s.drs))
            continue

        lo = idx - 1
        hi = idx
        d_lo = norm_distances[lo]
        d_hi = norm_distances[hi]
        span = d_hi - d_lo
        s_lo = samples[lo]
        s_hi = samples[hi]

        if span <= 1e-12:
            out.append(
                (
                    s_lo.elapsed_s,
                    s_lo.speed,
                    s_lo.rpm,
                    s_lo.throttle,
                    s_lo.brake,
                    s_lo.n_gear,
                    s_lo.drs,
                )
            )
            continue

        frac = (d_target - d_lo) / span
        elapsed = s_lo.elapsed_s + frac * (s_hi.elapsed_s - s_lo.elapsed_s)
        speed = _lerp_optional(s_lo.speed, s_hi.speed, frac)
        rpm = _lerp_optional(s_lo.rpm, s_hi.rpm, frac)
        throttle = _lerp_optional(s_lo.throttle, s_hi.throttle, frac)
        # Step / previous-sample interpolation preserves exact discrete gear/brake/drs states
        out.append((elapsed, speed, rpm, throttle, s_lo.brake, s_lo.n_gear, s_lo.drs))

    return out


def align_lap_telemetry(
    *,
    session_key: int,
    lap_a: Lap,
    samples_a: Sequence[CarDataPoint],
    lap_b: Lap,
    samples_b: Sequence[CarDataPoint],
    num_points: int = 500,
    reference_distance_m: float = DEFAULT_YAS_MARINA_DISTANCE_M,
) -> TelemetryComparison:
    """Align two laps' `car_data` onto a uniform distance grid and compute `delta_s`."""
    if num_points < _MIN_GRID_POINTS or num_points > _MAX_GRID_POINTS:
        msg = f"num_points must be between {_MIN_GRID_POINTS} and {_MAX_GRID_POINTS}."
        raise InvalidAnalyticsInputError(msg, details={"num_points": num_points})
    if not math.isfinite(reference_distance_m) or reference_distance_m <= 0.0:
        msg = "reference_distance_m must be finite and > 0."
        raise InvalidAnalyticsInputError(
            msg,
            details={"reference_distance_m": reference_distance_m},
        )

    trace_a = _prepare_lap_trace(lap_a, samples_a, label="A")
    trace_b = _prepare_lap_trace(lap_b, samples_b, label="B")
    warnings: list[str] = [*trace_a.warnings, *trace_b.warnings]

    if (
        abs(trace_a.raw_total_distance_m - reference_distance_m) / reference_distance_m
        > _DISTANCE_DISCREPANCY_RATIO
    ):
        warnings.append("DISTANCE_DISCREPANCY_A")
    if (
        abs(trace_b.raw_total_distance_m - reference_distance_m) / reference_distance_m
        > _DISTANCE_DISCREPANCY_RATIO
    ):
        warnings.append("DISTANCE_DISCREPANCY_B")

    # Prefer piecewise sector-anchored normalization when all 3 sectors are valid on both laps
    sectors_a = _valid_sector_boundaries(lap_a)
    sectors_b = _valid_sector_boundaries(lap_b)
    norm_a: list[float] | None = None
    norm_b: list[float] | None = None
    mode = NormalizationMode.LAP_LENGTH

    if sectors_a is not None and sectors_b is not None:
        d_s1_a = _interpolate_distance_at_time(trace_a.samples, sectors_a[0])
        d_s2_a = _interpolate_distance_at_time(trace_a.samples, sectors_a[1])
        d_s1_b = _interpolate_distance_at_time(trace_b.samples, sectors_b[0])
        d_s2_b = _interpolate_distance_at_time(trace_b.samples, sectors_b[1])

        if (
            d_s1_a is not None
            and d_s2_a is not None
            and d_s1_b is not None
            and d_s2_b is not None
            and 0.0 < d_s1_a < d_s2_a < trace_a.raw_total_distance_m
            and 0.0 < d_s1_b < d_s2_b < trace_b.raw_total_distance_m
        ):
            frac_s1 = 0.5 * (
                d_s1_a / trace_a.raw_total_distance_m + d_s1_b / trace_b.raw_total_distance_m
            )
            frac_s2 = 0.5 * (
                d_s2_a / trace_a.raw_total_distance_m + d_s2_b / trace_b.raw_total_distance_m
            )
            if 0.0 < frac_s1 < frac_s2 < 1.0:
                anchor_s1 = frac_s1 * reference_distance_m
                anchor_s2 = frac_s2 * reference_distance_m
                norm_a = _normalize_piecewise_sector(
                    trace_a.samples,
                    d_s1=d_s1_a,
                    d_s2=d_s2_a,
                    d_total=trace_a.raw_total_distance_m,
                    anchor_s1=anchor_s1,
                    anchor_s2=anchor_s2,
                    target_distance_m=reference_distance_m,
                )
                norm_b = _normalize_piecewise_sector(
                    trace_b.samples,
                    d_s1=d_s1_b,
                    d_s2=d_s2_b,
                    d_total=trace_b.raw_total_distance_m,
                    anchor_s1=anchor_s1,
                    anchor_s2=anchor_s2,
                    target_distance_m=reference_distance_m,
                )
                mode = NormalizationMode.SECTOR_ANCHORED

    if norm_a is None or norm_b is None:
        norm_a = _normalize_linear(
            trace_a.samples,
            d_total=trace_a.raw_total_distance_m,
            target_distance_m=reference_distance_m,
        )
        norm_b = _normalize_linear(
            trace_b.samples,
            d_total=trace_b.raw_total_distance_m,
            target_distance_m=reference_distance_m,
        )

    grid = [(k / (num_points - 1)) * reference_distance_m for k in range(num_points)]
    resampled_a = _resample_trace(trace_a.samples, norm_a, grid)
    resampled_b = _resample_trace(trace_b.samples, norm_b, grid)

    aligned_points: list[TelemetryAlignedPoint] = []
    for dist_m, pt_a, pt_b in zip(grid, resampled_a, resampled_b, strict=True):
        t_a = pt_a[0]
        t_b = pt_b[0]
        aligned_points.append(
            TelemetryAlignedPoint(
                distance_m=round(dist_m, 2),
                elapsed_time_a_s=round(t_a, 4),
                elapsed_time_b_s=round(t_b, 4),
                delta_s=round(t_b - t_a, 4),
                speed_a=round(pt_a[1], 2) if pt_a[1] is not None else None,
                speed_b=round(pt_b[1], 2) if pt_b[1] is not None else None,
                rpm_a=round(pt_a[2], 1) if pt_a[2] is not None else None,
                rpm_b=round(pt_b[2], 1) if pt_b[2] is not None else None,
                throttle_a=round(pt_a[3], 2) if pt_a[3] is not None else None,
                throttle_b=round(pt_b[3], 2) if pt_b[3] is not None else None,
                brake_a=pt_a[4],
                brake_b=pt_b[4],
                n_gear_a=pt_a[5],
                n_gear_b=pt_b[5],
                drs_a=pt_a[6],
                drs_b=pt_b[6],
            )
        )

    return TelemetryComparison(
        session_key=session_key,
        driver_a=lap_a.driver_number,
        lap_a=lap_a.lap_number,
        driver_b=lap_b.driver_number,
        lap_b=lap_b.lap_number,
        normalization_mode=mode,
        reference_distance_m=reference_distance_m,
        raw_integrated_distance_a_m=round(trace_a.raw_total_distance_m, 2),
        raw_integrated_distance_b_m=round(trace_b.raw_total_distance_m, 2),
        sample_count_a=len(trace_a.samples),
        sample_count_b=len(trace_b.samples),
        points=tuple(aligned_points),
        warnings=tuple(dict.fromkeys(warnings)),
    )
