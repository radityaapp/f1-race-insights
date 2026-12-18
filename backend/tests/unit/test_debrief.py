"""Offline unit tests for debrief rendering, weather dropout filtering, and CLI parsing."""

import json
from datetime import UTC, datetime

import pytest

from app.api.schemas import RaceDebriefResponse
from app.cli import build_parser
from app.domain.analytics.pipeline import summarize_weather
from app.domain.models import (
    AnalyticsConfig,
    AnomalyDirection,
    AnomalyRecord,
    DebriefIncident,
    DebriefTelemetryHighlight,
    Driver,
    DriverPaceSummary,
    GatingSummary,
    NormalizationMode,
    RaceDebrief,
    SessionInfo,
    StintSummary,
    WeatherSample,
    WeatherSummary,
)
from app.services.debrief_service import render_debrief_markdown


def _sample_debrief(*, include_telemetry: bool = True) -> RaceDebrief:
    start = datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC)
    session = SessionInfo(
        session_key=11436,
        meeting_key=1302,
        session_name="Race",
        session_type="Race",
        date_start=start,
        circuit_short_name="Yas Marina Circuit",
        country_name="United Arab Emirates",
        year=2026,
        total_laps=58,
    )
    ver = Driver(11436, 3, "VER", "Max Verstappen", team_name="Red Bull Racing", is_tracked=True)
    nor = Driver(11436, 1, "NOR", "Lando Norris", team_name="McLaren", is_tracked=True)

    ver_summary = DriverPaceSummary(
        driver=ver,
        completed_laps=58,
        clean_laps=49,
        gated_laps=9,
        is_likely_dnf=False,
        best_raw_lap_s=87.335,
        best_fuel_corrected_s=86.246,
        mean_fuel_corrected_s=87.718,
        stints=(
            StintSummary(
                driver_number=3,
                stint_number=1,
                compound="SOFT",
                lap_start=1,
                lap_end=14,
                tyre_age_at_start=3,
                total_laps=14,
                clean_laps=11,
                mean_fuel_corrected_s=87.224,
                median_fuel_corrected_s=87.178,
                best_fuel_corrected_s=86.498,
                degradation_slope_s_per_lap=0.1486,
                anomaly_count=1,
            ),
        ),
        laps=(),
        gating_summary=GatingSummary(
            naive_anomaly_count=5,
            gated_anomaly_count=1,
            suppressed_count=4,
        ),
    )
    nor_summary = DriverPaceSummary(
        driver=nor,
        completed_laps=12,
        clean_laps=9,
        gated_laps=3,
        is_likely_dnf=True,
        best_raw_lap_s=88.1,
        best_fuel_corrected_s=87.0,
        mean_fuel_corrected_s=87.9,
        stints=(),
        laps=(),
        gating_summary=GatingSummary(
            naive_anomaly_count=2,
            gated_anomaly_count=0,
            suppressed_count=2,
        ),
    )

    highlight = (
        DebriefTelemetryHighlight(
            driver_a=ver,
            lap_a=10,
            driver_b=nor,
            lap_b=10,
            normalization_mode=NormalizationMode.SECTOR_ANCHORED,
            reference_distance_m=5281.0,
            raw_integrated_distance_a_m=5195.49,
            raw_integrated_distance_b_m=5191.15,
            sample_count_a=329,
            sample_count_b=333,
            point_count=500,
            delta_start_s=0.058,
            delta_mid_s=-0.3537,
            delta_end_s=0.298,
            delta_min_s=-0.4181,
            delta_max_s=0.5392,
            max_speed_a_kmh=315.8,
            max_speed_b_kmh=327.0,
        )
        if include_telemetry
        else None
    )

    return RaceDebrief(
        session=session,
        total_race_laps=58,
        config=AnalyticsConfig(),
        gating_summary=GatingSummary(
            naive_anomaly_count=7,
            gated_anomaly_count=1,
            suppressed_count=6,
        ),
        weather_summary=WeatherSummary(
            sample_count=10,
            air_temp_min_c=25.4,
            air_temp_max_c=26.8,
            air_temp_mean_c=26.1,
            track_temp_min_c=28.3,
            track_temp_max_c=32.8,
            track_temp_mean_c=30.3,
            humidity_mean_pct=67.6,
            wind_speed_mean_ms=1.5,
            rainfall_detected=False,
        ),
        drivers=(ver_summary, nor_summary),
        top_anomalies=(
            AnomalyRecord(
                driver=ver,
                lap_number=29,
                stint_number=2,
                compound="MEDIUM",
                raw_lap_duration_s=91.425,
                fuel_corrected_s=89.99,
                ewma_s=88.714,
                ewma_residual_s=1.822,
                z_score=8.26,
                direction=AnomalyDirection.SLOW,
                date_start=start,
                nearest_weather=WeatherSample(
                    session_key=11436,
                    recorded_at=start,
                    track_temperature_c=29.4,
                ),
            ),
        ),
        key_incidents=(
            DebriefIncident(
                recorded_at=start,
                lap_number=2,
                category="SafetyCar",
                message="VSC DEPLOYED | TEST PIPE",
            ),
        ),
        telemetry_highlight=highlight,
        dnf_or_incomplete_drivers=("NOR",),
        warnings=("WEATHER_SENSOR_DROPOUT_FILTERED",),
    )


@pytest.mark.unit
def test_render_debrief_markdown_is_deterministic_clean_and_dash_free() -> None:
    """Markdown rendering is byte-identical, escapes pipes, and omits em/en dashes."""
    debrief = _sample_debrief(include_telemetry=True)
    md1 = render_debrief_markdown(debrief)
    md2 = render_debrief_markdown(debrief)

    assert md1 == md2
    assert "\u2014" not in md1
    assert "\u2013" not in md1
    assert "## 1. Executive Pace Summary" in md1
    assert "## 3. Context-Gating Efficiency" in md1
    assert "## 5. Sample Distance-Aligned Telemetry Comparison" in md1
    assert "## 7. Personal Analytical Notes & Justifications" in md1
    assert "VSC DEPLOYED / TEST PIPE" in md1
    assert "`NOR`" in md1

    # Strict JSON DTO serialization passes with zero NaN/Infinity
    dto = RaceDebriefResponse.from_domain(debrief)
    serialized = json.dumps(dto.model_dump(mode="json"), allow_nan=False)
    assert "NaN" not in serialized
    assert "Infinity" not in serialized


@pytest.mark.unit
def test_render_debrief_markdown_degrades_gracefully_without_telemetry() -> None:
    """Missing telemetry highlight renders a clean note instead of crashing."""
    debrief = _sample_debrief(include_telemetry=False)
    md = render_debrief_markdown(debrief)
    assert "Telemetry comparison unavailable" in md
    assert "\u2014" not in md
    assert "\u2013" not in md


@pytest.mark.unit
def test_summarize_weather_filters_zero_track_temperature_sensor_dropout() -> None:
    """A 0.0C track temperature sensor dropout is excluded and logged as a warning."""
    ts = datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC)
    samples = [
        WeatherSample(11436, ts, air_temperature_c=26.0, track_temperature_c=30.0),
        WeatherSample(11436, ts, air_temperature_c=25.5, track_temperature_c=0.0),
        WeatherSample(11436, ts, air_temperature_c=25.8, track_temperature_c=29.0),
    ]

    summary, warnings = summarize_weather(samples)

    assert summary.sample_count == 3
    assert summary.track_temp_min_c == 29.0
    assert summary.track_temp_max_c == 30.0
    assert summary.track_temp_mean_c == 29.5
    assert "WEATHER_SENSOR_DROPOUT_FILTERED" in warnings


@pytest.mark.unit
def test_cli_parser_supports_ingest_and_debrief_subcommands() -> None:
    """CLI parser accepts both `ingest` and `debrief` subcommands cleanly."""
    parser = build_parser()

    ingest_args = parser.parse_args(
        ["ingest", "--year", "2026", "--country", "United Arab Emirates", "--no-car-data"]
    )
    assert ingest_args.command == "ingest"
    assert ingest_args.year == 2026
    assert ingest_args.no_car_data is True

    debrief_args = parser.parse_args(
        [
            "debrief",
            "--session-key",
            "11436",
            "--format",
            "markdown",
            "--top-anomalies",
            "15",
            "--output",
            "out.md",
        ]
    )
    assert debrief_args.command == "debrief"
    assert debrief_args.session_key == 11436
    assert debrief_args.output_format == "markdown"
    assert debrief_args.top_anomalies == 15
    assert str(debrief_args.output) == "out.md"
