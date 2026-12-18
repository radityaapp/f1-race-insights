"""Offline unit tests for pure-Python distance-based telemetry alignment and delta_s."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from app.core.exceptions import InsufficientDataError, InvalidAnalyticsInputError
from app.domain.analytics.telemetry_alignment import align_lap_telemetry
from app.domain.models import CarDataPoint, Lap, NormalizationMode


def _build_synthetic_lap(
    *,
    driver_number: int,
    lap_number: int,
    speed_s1_kmh: int,
    speed_s2_kmh: int,
    speed_s3_kmh: int,
    include_sectors: bool = True,
    include_date_start: bool = True,
    step_s: float = 0.5,
) -> tuple[Lap, list[CarDataPoint]]:
    """Build a deterministic 3-sector telemetry lap with known constant sector speeds."""
    start = datetime(2026, 12, 6, 13, 20, 0, tzinfo=UTC)
    # 3 equal 1,760.33 m segments (total 5,281 m)
    seg_m = 5281.0 / 3.0
    t_s1 = seg_m / (speed_s1_kmh / 3.6)
    t_s2 = seg_m / (speed_s2_kmh / 3.6)
    t_s3 = seg_m / (speed_s3_kmh / 3.6)
    total_t = t_s1 + t_s2 + t_s3

    samples: list[CarDataPoint] = []
    t = 0.0
    while t <= total_t + 1e-6:
        if t < t_s1:
            speed, gear, throttle, brake = speed_s1_kmh, 6, 100, 0
        elif t < t_s1 + t_s2:
            speed, gear, throttle, brake = speed_s2_kmh, 5, 85, 0
        else:
            speed, gear, throttle, brake = speed_s3_kmh, 7, 100, 0
        samples.append(
            CarDataPoint(
                session_key=11436,
                driver_number=driver_number,
                recorded_at=start + timedelta(seconds=t),
                speed=speed,
                rpm=11000,
                n_gear=gear,
                throttle=throttle,
                brake=brake,
                drs=None,
            )
        )
        t += step_s

    lap = Lap(
        session_key=11436,
        driver_number=driver_number,
        lap_number=lap_number,
        date_start=start if include_date_start else None,
        lap_duration_s=total_t,
        sector_1_s=t_s1 if include_sectors else None,
        sector_2_s=t_s2 if include_sectors else None,
        sector_3_s=t_s3 if include_sectors else None,
    )
    return lap, samples


@pytest.mark.unit
def test_telemetry_alignment_sector_anchored_delta_sign_and_discrete_gear() -> None:
    """Verifies `sector_anchored` mode, `delta_s` sign convention, and discrete `n_gear`."""
    lap_fast, samples_fast = _build_synthetic_lap(
        driver_number=3,
        lap_number=10,
        speed_s1_kmh=216,
        speed_s2_kmh=216,
        speed_s3_kmh=216,
    )
    # Driver B is slower in Sector 2 (198 km/h vs 216 km/h) -> slower overall
    lap_slow, samples_slow = _build_synthetic_lap(
        driver_number=1,
        lap_number=10,
        speed_s1_kmh=216,
        speed_s2_kmh=198,
        speed_s3_kmh=216,
    )

    comp = align_lap_telemetry(
        session_key=11436,
        lap_a=lap_fast,
        samples_a=samples_fast,
        lap_b=lap_slow,
        samples_b=samples_slow,
        num_points=100,
        reference_distance_m=5281.0,
    )

    assert comp.normalization_mode == NormalizationMode.SECTOR_ANCHORED
    assert len(comp.points) == 100
    assert comp.points[0].distance_m == 0.0
    assert comp.points[-1].distance_m == 5281.0
    # Positive delta_s means driver B is slower than driver A
    assert comp.points[-1].delta_s > 2.0

    # Swapping A and B flips the delta_s sign (negative = B faster than A)
    swapped = align_lap_telemetry(
        session_key=11436,
        lap_a=lap_slow,
        samples_a=samples_slow,
        lap_b=lap_fast,
        samples_b=samples_fast,
        num_points=100,
        reference_distance_m=5281.0,
    )
    assert swapped.points[-1].delta_s == pytest.approx(-comp.points[-1].delta_s, abs=1e-3)

    # Discrete step interpolation keeps n_gear strictly integer in {5, 6, 7}
    for pt in comp.points:
        assert isinstance(pt.n_gear_a, int)
        assert isinstance(pt.n_gear_b, int)
        assert pt.n_gear_a in {5, 6, 7}
        assert pt.n_gear_b in {5, 6, 7}

    # Strict JSON serialization check
    raw_json = json.dumps(
        [{"d": p.distance_m, "delta": p.delta_s, "g": p.n_gear_a} for p in comp.points],
        allow_nan=False,
    )
    assert raw_json


@pytest.mark.unit
def test_telemetry_alignment_falls_back_to_lap_length_and_emits_warnings() -> None:
    """Missing sector durations fall back to `lap_length`; gaps and missing starts emit warnings."""
    lap_a, samples_a = _build_synthetic_lap(
        driver_number=3,
        lap_number=10,
        speed_s1_kmh=216,
        speed_s2_kmh=216,
        speed_s3_kmh=216,
        include_sectors=False,
        include_date_start=False,
        step_s=2.0,  # > 1.5s triggers TELEMETRY_TIME_GAP_A
    )
    lap_b, samples_b = _build_synthetic_lap(
        driver_number=1,
        lap_number=10,
        speed_s1_kmh=216,
        speed_s2_kmh=216,
        speed_s3_kmh=216,
        include_sectors=True,
    )

    comp = align_lap_telemetry(
        session_key=11436,
        lap_a=lap_a,
        samples_a=samples_a,
        lap_b=lap_b,
        samples_b=samples_b,
        num_points=60,
        reference_distance_m=5281.0,
    )

    assert comp.normalization_mode == NormalizationMode.LAP_LENGTH
    assert "MISSING_LAP_START_A" in comp.warnings
    assert "TELEMETRY_TIME_GAP_A" in comp.warnings


@pytest.mark.unit
def test_telemetry_alignment_rejects_insufficient_samples_and_invalid_bounds() -> None:
    """Guards insufficient samples, zero speed, and invalid num_points cleanly."""
    ts = datetime(2026, 12, 6, 13, 20, 0, tzinfo=UTC)
    lap_a = Lap(11436, 3, 10, date_start=ts, lap_duration_s=90.0)
    lap_b = Lap(11436, 1, 10, date_start=ts, lap_duration_s=90.0)
    one_point = [CarDataPoint(11436, 3, ts, speed=200)]

    with pytest.raises(InsufficientDataError):
        align_lap_telemetry(
            session_key=11436,
            lap_a=lap_a,
            samples_a=one_point,
            lap_b=lap_b,
            samples_b=one_point,
        )

    stationary = [
        CarDataPoint(11436, 3, ts, speed=0),
        CarDataPoint(11436, 3, ts + timedelta(seconds=1), speed=0),
    ]
    with pytest.raises(InsufficientDataError):
        align_lap_telemetry(
            session_key=11436,
            lap_a=lap_a,
            samples_a=stationary,
            lap_b=lap_b,
            samples_b=stationary,
        )

    with pytest.raises(InvalidAnalyticsInputError):
        align_lap_telemetry(
            session_key=11436,
            lap_a=lap_a,
            samples_a=one_point,
            lap_b=lap_b,
            samples_b=one_point,
            num_points=10,
        )
