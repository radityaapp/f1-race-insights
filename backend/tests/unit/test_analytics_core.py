"""Comprehensive offline unit tests for pure Python analytics modules and edge cases."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from app.api.schemas import SessionPaceResponse
from app.core.exceptions import InvalidAnalyticsInputError
from app.domain.analytics.context_gating import (
    build_track_status_intervals,
    evaluate_lap_gating,
)
from app.domain.analytics.ewma import compute_degradation_slope, compute_stint_ewma
from app.domain.analytics.fuel_correction import compute_fuel_corrected_lap_time
from app.domain.analytics.pipeline import analyze_session_pace
from app.domain.analytics.stint_mapping import map_laps_to_stints
from app.domain.analytics.zscore import compute_rolling_residual_zscores
from app.domain.models import (
    AnalyticsConfig,
    AnomalyDirection,
    AnomalyStatus,
    Driver,
    GateReason,
    Lap,
    PitStop,
    RaceControlEvent,
    SessionInfo,
    Stint,
    WeatherSample,
    compute_race_control_event_hash,
)


def _rc(
    ts: datetime,
    message: str,
    *,
    category: str | None = "Flag",
    flag: str | None = None,
    scope: str | None = "Track",
    sector: int | None = None,
    lap_number: int | None = None,
) -> RaceControlEvent:
    return RaceControlEvent(
        session_key=11436,
        event_hash=compute_race_control_event_hash(
            session_key=11436,
            recorded_at=ts,
            category=category,
            flag=flag,
            scope=scope,
            sector=sector,
            driver_number=None,
            lap_number=lap_number,
            qualifying_phase=None,
            message=message,
        ),
        recorded_at=ts,
        category=category,
        flag=flag,
        scope=scope,
        sector=sector,
        lap_number=lap_number,
        message=message,
    )


@pytest.mark.unit
def test_stint_mapping_handles_null_lap_end_dnf_overlap_and_gaps() -> None:
    """Explicit lap->stint rules cover DNF `lap_end=None`, overlap tie-breaker, and gaps."""
    laps = [Lap(session_key=1, driver_number=3, lap_number=n) for n in range(1, 21)]
    stints = [
        # Missing lap_end on non-final stint -> fallback next.lap_start - 1 = 9
        Stint(session_key=1, driver_number=3, stint_number=1, compound="MEDIUM", lap_start=1),
        # Explicit overlap on lap 10..12 with stint 3
        Stint(
            session_key=1,
            driver_number=3,
            stint_number=2,
            compound="HARD",
            lap_start=10,
            lap_end=12,
        ),
        # Overlap at lap 12, open DNF lap_end=None -> extends to max driver lap (20)
        Stint(
            session_key=1,
            driver_number=3,
            stint_number=3,
            compound="SOFT",
            lap_start=12,
            lap_end=None,
        ),
        # Malformed stint without lap_start
        Stint(session_key=1, driver_number=3, stint_number=4, compound="SOFT", lap_start=None),
    ]

    mapped, effective, warnings = map_laps_to_stints(laps, stints)

    assert mapped[1].stint_number == 1
    assert mapped[9].stint_number == 1
    assert mapped[10].stint_number == 2
    assert mapped[12].stint_number == 3  # highest stint_number tie-breaker
    assert "OVERLAPPING_STINT_RANGE" in mapped[12].warnings
    assert mapped[20].stint_number == 3  # DNF open lap_end fallback
    assert mapped[20].compound == "SOFT"
    assert "MALFORMED_STINT" in warnings
    assert "OVERLAPPING_STINT_RANGE" in warnings
    assert effective[-1].lap_end == 20

    # Gap / empty stint list -> UNMAPPED_STINT_LAP
    unmapped, _, gap_warnings = map_laps_to_stints(laps[:2], [])
    assert unmapped[1].stint_number is None
    assert unmapped[1].compound == "UNKNOWN"
    assert "UNMAPPED_STINT_LAP" in gap_warnings


@pytest.mark.unit
def test_context_gating_covers_all_flags_vsc_sc_red_pit_lap1_and_fallback() -> None:
    """Context gating excludes Lap 1, pit in/out, Red, SC, VSC, Double/Single Yellow & NaN."""
    race_start = datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC)
    events = [
        # Pre-race marshal check (should NOT gate race laps!)
        _rc(
            race_start - timedelta(minutes=30),
            "DOUBLE YELLOW IN TRACK SECTOR 5",
            flag="DOUBLE YELLOW",
            scope="Sector",
            sector=5,
            lap_number=1,
        ),
        _rc(
            race_start - timedelta(minutes=29, seconds=50),
            "CLEAR IN TRACK SECTOR 5",
            flag="CLEAR",
            scope="Sector",
            sector=5,
            lap_number=1,
        ),
        # Lap 3: VSC DEPLOYED -> VSC ENDING -> TRACK CLEAR (real OpenF1 format)
        _rc(
            race_start + timedelta(minutes=4),
            "VSC DEPLOYED",
            category="SafetyCar",
            scope=None,
            lap_number=3,
        ),
        _rc(
            race_start + timedelta(minutes=4, seconds=40),
            "VSC ENDING",
            category="SafetyCar",
            scope=None,
            lap_number=3,
        ),
        _rc(
            race_start + timedelta(minutes=4, seconds=55),
            "TRACK CLEAR",
            flag="CLEAR",
            scope="Track",
            lap_number=3,
        ),
        # Lap 5: Full Safety Car
        _rc(
            race_start + timedelta(minutes=7),
            "SAFETY CAR DEPLOYED",
            category="SafetyCar",
            scope=None,
            lap_number=5,
        ),
        _rc(
            race_start + timedelta(minutes=8, seconds=20),
            "TRACK CLEAR",
            flag="CLEAR",
            scope="Track",
            lap_number=5,
        ),
        # Lap 7: Red flag -> Green
        _rc(
            race_start + timedelta(minutes=10),
            "RED FLAG",
            flag="RED",
            scope="Track",
            lap_number=7,
        ),
        _rc(
            race_start + timedelta(minutes=11),
            "GREEN LIGHT - PIT EXIT OPEN",
            flag="GREEN",
            scope="Track",
            lap_number=7,
        ),
        # Lap 9: Sector Yellow & Double Yellow
        _rc(
            race_start + timedelta(minutes=13),
            "YELLOW IN TRACK SECTOR 14",
            flag="YELLOW",
            scope="Sector",
            sector=14,
            lap_number=9,
        ),
        _rc(
            race_start + timedelta(minutes=13, seconds=5),
            "DOUBLE YELLOW IN TRACK SECTOR 15",
            flag="DOUBLE YELLOW",
            scope="Sector",
            sector=15,
            lap_number=9,
        ),
        _rc(
            race_start + timedelta(minutes=13, seconds=40),
            "CLEAR IN TRACK SECTOR 14",
            flag="CLEAR",
            scope="Sector",
            sector=14,
            lap_number=9,
        ),
        _rc(
            race_start + timedelta(minutes=13, seconds=40),
            "CLEAR IN TRACK SECTOR 15",
            flag="CLEAR",
            scope="Sector",
            sector=15,
            lap_number=9,
        ),
        # Lap 11: Driver Blue Flag (MUST NOT gate clean pace!)
        _rc(
            race_start + timedelta(minutes=16),
            "WAVED BLUE FLAG FOR CAR 11",
            flag="BLUE",
            scope="Driver",
            lap_number=11,
        ),
    ]

    intervals = build_track_status_intervals(events)
    pit_laps = frozenset({12})

    # Lap 1 -> LAP_1
    lap1 = Lap(11436, 1, 1, date_start=race_start + timedelta(minutes=1), lap_duration_s=95.0)
    ev1 = evaluate_lap_gating(
        lap1, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert ev1.gate_reasons == (GateReason.LAP_1,)

    # Lap 3 overlaps VSC
    lap3 = Lap(
        11436, 1, 3, date_start=race_start + timedelta(minutes=3, seconds=30), lap_duration_s=112.0
    )
    ev3 = evaluate_lap_gating(
        lap3, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert GateReason.VSC in ev3.gate_reasons

    # Lap 5 overlaps SC
    lap5 = Lap(
        11436, 1, 5, date_start=race_start + timedelta(minutes=6, seconds=50), lap_duration_s=130.0
    )
    ev5 = evaluate_lap_gating(
        lap5, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert GateReason.SAFETY_CAR in ev5.gate_reasons

    # Lap 7 overlaps Red Flag
    lap7 = Lap(
        11436, 1, 7, date_start=race_start + timedelta(minutes=9, seconds=50), lap_duration_s=90.0
    )
    ev7 = evaluate_lap_gating(
        lap7, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert GateReason.RED_FLAG in ev7.gate_reasons

    # Lap 9 overlaps Double Yellow + Yellow in strict priority order
    lap9 = Lap(
        11436, 1, 9, date_start=race_start + timedelta(minutes=12, seconds=50), lap_duration_s=94.0
    )
    ev9 = evaluate_lap_gating(
        lap9, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert ev9.gate_reasons == (GateReason.DOUBLE_YELLOW, GateReason.YELLOW_FLAG)

    # Lap 11 under BLUE flag only -> CLEAN
    lap11 = Lap(
        11436, 1, 11, date_start=race_start + timedelta(minutes=15, seconds=30), lap_duration_s=89.0
    )
    ev11 = evaluate_lap_gating(
        lap11, pit_lap_numbers=pit_laps, track_intervals=intervals, session_start=race_start
    )
    assert ev11.is_clean is True

    # Lap 12 pit in-lap, Lap 13 pit out-lap (even if is_pit_out_lap=False)
    lap12 = Lap(11436, 1, 12, date_start=race_start + timedelta(minutes=18), lap_duration_s=94.0)
    lap13 = Lap(
        11436,
        1,
        13,
        date_start=race_start + timedelta(minutes=19, seconds=35),
        lap_duration_s=109.0,
        is_pit_out_lap=False,
    )
    assert (
        GateReason.PIT_IN_LAP
        in evaluate_lap_gating(
            lap12, pit_lap_numbers=pit_laps, track_intervals=intervals
        ).gate_reasons
    )
    assert (
        GateReason.PIT_OUT_LAP
        in evaluate_lap_gating(
            lap13, pit_lap_numbers=pit_laps, track_intervals=intervals
        ).gate_reasons
    )

    # Missing date_start falls back to lap_number matching and emits warning
    lap_no_ts = Lap(11436, 1, 3, date_start=None, lap_duration_s=112.0)
    ev_fallback = evaluate_lap_gating(
        lap_no_ts, pit_lap_numbers=frozenset(), track_intervals=intervals, session_start=race_start
    )
    assert GateReason.VSC in ev_fallback.gate_reasons
    assert "MISSING_LAP_START_FALLBACK_GATING" in ev_fallback.warnings

    # Missing / NaN / <=0 duration
    assert (
        GateReason.MISSING_DURATION
        in evaluate_lap_gating(
            Lap(11436, 1, 14, lap_duration_s=None),
            pit_lap_numbers=frozenset(),
            track_intervals=intervals,
        ).gate_reasons
    )
    assert (
        GateReason.INVALID_DURATION
        in evaluate_lap_gating(
            Lap(11436, 1, 15, lap_duration_s=float("nan")),
            pit_lap_numbers=frozenset(),
            track_intervals=intervals,
        ).gate_reasons
    )


@pytest.mark.unit
def test_fuel_correction_formula_and_non_finite_guards() -> None:
    """Fuel correction normalizes to finish-line zero fuel and safely guards invalid inputs."""
    # Lap 58 of 58 -> 0 remaining fuel -> unchanged
    assert compute_fuel_corrected_lap_time(
        88.5,
        lap_number=58,
        total_race_laps=58,
        fuel_effect_s_per_kg=0.03,
        fuel_burn_kg_per_lap=1.65,
    ) == pytest.approx(88.5)

    # Lap 8 of 58 -> 50 remaining laps * 1.65 kg * 0.03 s/kg = 2.475 s
    assert compute_fuel_corrected_lap_time(
        90.0, lap_number=8, total_race_laps=58, fuel_effect_s_per_kg=0.03, fuel_burn_kg_per_lap=1.65
    ) == pytest.approx(87.525)

    assert compute_fuel_corrected_lap_time(None, lap_number=10, total_race_laps=58) is None
    assert compute_fuel_corrected_lap_time(float("nan"), lap_number=10, total_race_laps=58) is None
    assert compute_fuel_corrected_lap_time(float("inf"), lap_number=10, total_race_laps=58) is None
    assert compute_fuel_corrected_lap_time(-1.0, lap_number=10, total_race_laps=58) is None

    with pytest.raises(InvalidAnalyticsInputError):
        compute_fuel_corrected_lap_time(
            90.0, lap_number=10, total_race_laps=58, fuel_effect_s_per_kg=-0.1
        )


@pytest.mark.unit
def test_linear_tyre_degradation_causes_zero_false_alarms_while_spike_is_detected() -> None:
    """Rolling residual Z-score distinguishes sudden spikes from steady linear gradual drift."""
    # 18-lap stint degrading linearly at +0.08 s/lap with realistic +/-0.07s F1 lap jitter
    jitter = (0.04, -0.07, 0.06, -0.05, 0.07, -0.05)
    linear_stint = [87.0 + 0.08 * i + jitter[i % len(jitter)] for i in range(18)]

    ewma_linear = compute_stint_ewma(linear_stint, alpha=0.3)
    z_linear = compute_rolling_residual_zscores(
        [p.residual_s for p in ewma_linear],
        is_eligible=[True] * len(linear_stint),
        window=6,
        min_window_samples=4,
        threshold=2.0,
    )
    slope = compute_degradation_slope([(i + 1, v) for i, v in enumerate(linear_stint)])

    # Gradual drift captured by positive OLS slope (~0.08 s/lap) with ZERO false spike alarms
    assert slope is not None
    assert slope == pytest.approx(0.08, abs=0.015)
    assert sum(1 for pt in z_linear if pt.is_anomaly) == 0

    # Inject sudden +1.5s lockup spike on lap index 12 and sudden -1.5s push lap on index 16
    with_spikes = list(linear_stint)
    with_spikes[12] += 1.5
    with_spikes[16] -= 1.5
    ewma_spikes = compute_stint_ewma(with_spikes, alpha=0.3)
    z_spikes = compute_rolling_residual_zscores(
        [p.residual_s for p in ewma_spikes],
        is_eligible=[True] * len(with_spikes),
        window=6,
        min_window_samples=4,
        threshold=2.0,
    )
    assert z_spikes[12].is_anomaly is True
    assert z_spikes[12].direction == AnomalyDirection.SLOW
    assert z_spikes[16].is_anomaly is True
    assert z_spikes[16].direction == AnomalyDirection.FAST


@pytest.mark.unit
def test_ewma_skips_gated_laps_without_reset_and_zscore_guards_zero_variance() -> None:
    """EWMA preserves state across gated laps; zero-variance window returns ZERO_VARIANCE."""
    ewma = compute_stint_ewma([90.0, 90.0, None, 90.0, 90.0, 90.0, 90.0], alpha=0.3)
    assert ewma[2].ewma_s is None
    assert ewma[2].residual_s is None
    assert ewma[3].ewma_s == pytest.approx(90.0)
    assert ewma[3].residual_s == pytest.approx(0.0)

    z = compute_rolling_residual_zscores(
        [p.residual_s for p in ewma],
        is_eligible=[p.ewma_s is not None for p in ewma],
        window=6,
        min_window_samples=4,
        threshold=2.0,
    )
    assert z[0].status == AnomalyStatus.INSUFFICIENT_DATA
    assert z[2].status == AnomalyStatus.GATED
    # After 4 identical 0.0 residuals (indices 1,3,4,5), index 6 hits ZERO_VARIANCE safely
    assert z[6].status == AnomalyStatus.ZERO_VARIANCE
    assert z[6].z_score is None
    assert z[6].is_anomaly is False

    # Division-by-zero guards in OLS slope
    assert compute_degradation_slope([(1, 90.0), (2, 91.0)]) is None
    assert compute_degradation_slope([(5, 90.0), (5, 91.0), (5, 92.0)]) is None


@pytest.mark.unit
def test_pipeline_graceful_degradation_dnf_dns_gating_summary_and_strict_json() -> None:
    """Pipeline handles DNS/DNF/NaN/inf gracefully, computes gating_summary, emits strict JSON."""
    start = datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC)
    session = SessionInfo(
        session_key=9001,
        meeting_key=1,
        session_name="Race",
        session_type="Race",
        date_start=start,
        year=2026,
        total_laps=20,
    )
    drv_ok = Driver(9001, 1, "NOR", "Lando Norris", team_name="McLaren", is_tracked=True)
    drv_dnf = Driver(9001, 3, "VER", "Max Verstappen", team_name="Red Bull", is_tracked=True)
    drv_dns = Driver(9001, 16, "LEC", "Charles Leclerc", team_name="Ferrari", is_tracked=True)

    # NOR runs 14 laps at steady fuel-corrected pace; Lap 10 has a +15s VSC slowdown
    jitter = (0.04, -0.06, 0.05, -0.04, 0.06, -0.05)
    nor_laps: list[Lap] = []
    cur = start
    for ln in range(1, 15):
        fuel_penalty = max(0, 20 - ln) * 1.65 * 0.03
        dur = 88.0 + fuel_penalty + jitter[ln % len(jitter)]
        if ln == 10:
            dur += 15.0  # VSC lap
        nor_laps.append(Lap(9001, 1, ln, date_start=cur, lap_duration_s=dur))
        cur = cur + timedelta(seconds=dur)

    # VER DNFs on Lap 4 with NaN duration and open stint (lap_end=None)
    ver_laps = [
        Lap(9001, 3, 1, date_start=start, lap_duration_s=95.0),
        Lap(9001, 3, 2, date_start=start + timedelta(seconds=95), lap_duration_s=89.5),
        Lap(9001, 3, 3, date_start=start + timedelta(seconds=184.5), lap_duration_s=float("inf")),
        Lap(9001, 3, 4, date_start=start + timedelta(seconds=274.0), lap_duration_s=float("nan")),
    ]

    vsc_start = nor_laps[9].date_start
    assert vsc_start is not None
    race_control = [
        _rc(
            vsc_start + timedelta(seconds=5),
            "VSC DEPLOYED",
            category="SafetyCar",
            scope=None,
            lap_number=10,
        ),
        _rc(
            vsc_start + timedelta(seconds=80),
            "TRACK CLEAR",
            flag="CLEAR",
            scope="Track",
            lap_number=10,
        ),
    ]
    stints = [
        Stint(9001, 1, 1, compound="MEDIUM", lap_start=1, lap_end=14),
        Stint(9001, 3, 1, compound="SOFT", lap_start=1, lap_end=None),
    ]
    weather = [
        WeatherSample(
            session_key=9001,
            recorded_at=start,
            air_temperature_c=float("nan"),
            track_temperature_c=31.5,
            humidity_pct=float("inf"),
        )
    ]

    analysis = analyze_session_pace(
        session=session,
        drivers=[drv_ok, drv_dnf, drv_dns],
        laps=[*nor_laps, *ver_laps],
        stints=stints,
        pit_stops=[PitStop(9001, 1, 14)],
        race_control=race_control,
        weather=weather,
        config=AnalyticsConfig(),
    )

    by_acronym = {d.driver.name_acronym: d for d in analysis.drivers}
    assert by_acronym["VER"].is_likely_dnf is True
    assert by_acronym["LEC"].is_likely_dnf is True
    assert by_acronym["LEC"].completed_laps == 0
    assert "DRIVER_NO_LAPS" in by_acronym["LEC"].warnings

    # Gating summary invariants: VSC lap 10 was caught by naive and suppressed by gating
    gs = analysis.gating_summary
    assert 0 <= gs.suppressed_count <= gs.naive_anomaly_count
    assert gs.suppressed_count >= 1
    assert gs.gated_anomaly_count == 0

    # Strict JSON serialization check: zero NaN/Infinity anywhere in DTO output
    dto = SessionPaceResponse.from_domain(analysis)
    serialized = json.dumps(dto.model_dump(mode="json"), allow_nan=False)
    assert "NaN" not in serialized
    assert "Infinity" not in serialized
