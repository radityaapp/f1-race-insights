"""Pure domain entities and value objects (100% Python stdlib)."""

import hashlib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID


class IngestionStatus(StrEnum):
    """Lifecycle states for an asynchronous or CLI ingestion run."""

    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class GateReason(StrEnum):
    """Priority-ordered reasons a lap is excluded from clean pace baselines."""

    MISSING_DURATION = "MISSING_DURATION"
    INVALID_DURATION = "INVALID_DURATION"
    LAP_1 = "LAP_1"
    PIT_IN_LAP = "PIT_IN_LAP"
    PIT_OUT_LAP = "PIT_OUT_LAP"
    RED_FLAG = "RED_FLAG"
    SAFETY_CAR = "SAFETY_CAR"
    VSC = "VSC"
    DOUBLE_YELLOW = "DOUBLE_YELLOW"
    YELLOW_FLAG = "YELLOW_FLAG"


class AnomalyDirection(StrEnum):
    """Direction of a detected pace anomaly relative to rolling residual baseline."""

    SLOW = "SLOW"
    FAST = "FAST"


class AnomalyStatus(StrEnum):
    """Evaluation status of anomaly detection for an individual lap."""

    EVALUATED = "EVALUATED"
    GATED = "GATED"
    INSUFFICIENT_DATA = "INSUFFICIENT_DATA"
    ZERO_VARIANCE = "ZERO_VARIANCE"
    UNMAPPED_STINT = "UNMAPPED_STINT"


class NormalizationMode(StrEnum):
    """Distance normalization mode used when aligning two laps' telemetry."""

    SECTOR_ANCHORED = "sector_anchored"
    LAP_LENGTH = "lap_length"
    NORMALIZED_PROGRESS = "normalized_progress"


@dataclass(frozen=True, slots=True)
class SessionInfo:
    """F1 session metadata resolved from OpenF1 `/v1/sessions`."""

    session_key: int
    meeting_key: int
    session_name: str
    session_type: str
    date_start: datetime
    year: int
    date_end: datetime | None = None
    gmt_offset: str | None = None
    circuit_key: int | None = None
    circuit_short_name: str | None = None
    country_key: int | None = None
    country_code: str | None = None
    country_name: str | None = None
    location: str | None = None
    total_laps: int | None = None


@dataclass(frozen=True, slots=True)
class Driver:
    """Driver entry for a specific session (resolved dynamically from `/v1/drivers`)."""

    session_key: int
    driver_number: int
    name_acronym: str
    full_name: str
    broadcast_name: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    team_name: str | None = None
    team_colour: str | None = None
    country_code: str | None = None
    headshot_url: str | None = None
    is_tracked: bool = False


@dataclass(frozen=True, slots=True)
class Lap:
    """Single driver lap timing record."""

    session_key: int
    driver_number: int
    lap_number: int
    date_start: datetime | None = None
    lap_duration_s: float | None = None
    sector_1_s: float | None = None
    sector_2_s: float | None = None
    sector_3_s: float | None = None
    i1_speed: int | None = None
    i2_speed: int | None = None
    st_speed: int | None = None
    is_pit_out_lap: bool = False
    segments_sector_1: tuple[int | None, ...] | None = None
    segments_sector_2: tuple[int | None, ...] | None = None
    segments_sector_3: tuple[int | None, ...] | None = None


@dataclass(frozen=True, slots=True)
class Stint:
    """Tyre stint record for a driver in a session."""

    session_key: int
    driver_number: int
    stint_number: int
    compound: str | None = None
    lap_start: int | None = None
    lap_end: int | None = None
    tyre_age_at_start: int | None = None


@dataclass(frozen=True, slots=True)
class PitStop:
    """Pit lane event for a driver on a specific lap."""

    session_key: int
    driver_number: int
    lap_number: int
    recorded_at: datetime | None = None
    pit_duration_s: float | None = None
    lane_duration_s: float | None = None
    stop_duration_s: float | None = None


@dataclass(frozen=True, slots=True)
class CarDataPoint:
    """High-frequency (~3.7 Hz) telemetry sample for a single car."""

    session_key: int
    driver_number: int
    recorded_at: datetime
    speed: int | None = None
    rpm: int | None = None
    n_gear: int | None = None
    throttle: int | None = None
    brake: int | None = None
    drs: int | None = None


@dataclass(frozen=True, slots=True)
class RaceControlEvent:
    """Marshal or race director message with deterministic SHA-256 `event_hash`."""

    session_key: int
    event_hash: str
    recorded_at: datetime
    message: str
    category: str | None = None
    flag: str | None = None
    scope: str | None = None
    sector: int | None = None
    driver_number: int | None = None
    lap_number: int | None = None
    qualifying_phase: int | None = None


@dataclass(frozen=True, slots=True)
class WeatherSample:
    """Track and ambient weather observation."""

    session_key: int
    recorded_at: datetime
    air_temperature_c: float | None = None
    track_temperature_c: float | None = None
    humidity_pct: float | None = None
    pressure_hpa: float | None = None
    wind_speed_ms: float | None = None
    wind_direction_deg: int | None = None
    rainfall: int | None = None


@dataclass(frozen=True, slots=True)
class IngestionRun:
    """Audit record for a single ingestion execution."""

    id: UUID
    status: IngestionStatus
    target_drivers: tuple[str, ...]
    include_car_data: bool
    created_at: datetime
    session_key: int | None = None
    requested_year: int | None = None
    requested_country: str | None = None
    requested_session_name: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    duration_ms: int | None = None
    row_counts: dict[str, int] = field(default_factory=dict)
    retry_count: int = 0
    rate_limit_wait_ms: int = 0
    error_code: str | None = None
    error_message: str | None = None


@dataclass(frozen=True, slots=True)
class ProviderMetrics:
    """Request resilience telemetry collected during a provider session."""

    retry_count: int = 0
    rate_limit_wait_ms: int = 0


def compute_race_control_event_hash(
    *,
    session_key: int,
    recorded_at: datetime,
    category: str | None,
    flag: str | None,
    scope: str | None,
    sector: int | None,
    driver_number: int | None,
    lap_number: int | None,
    qualifying_phase: int | None,
    message: str,
) -> str:
    """Compute the deterministic SHA-256 hex key for a race_control event."""
    recorded_at_utc = (
        recorded_at.astimezone(UTC)
        if recorded_at.tzinfo is not None
        else recorded_at.replace(tzinfo=UTC)
    )
    parts = (
        str(session_key),
        recorded_at_utc.isoformat(timespec="microseconds"),
        "" if category is None else category.strip(),
        "" if flag is None else flag.strip(),
        "" if scope is None else scope.strip(),
        "" if sector is None else str(sector),
        "" if driver_number is None else str(driver_number),
        "" if lap_number is None else str(lap_number),
        "" if qualifying_phase is None else str(qualifying_phase),
        message.strip(),
    )
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class AnalyticsConfig:
    """Explicit parameters passed into pure domain analytics functions."""

    fuel_effect_s_per_kg: float = 0.03
    fuel_burn_kg_per_lap: float = 1.65
    ewma_alpha: float = 0.3
    zscore_window: int = 6
    min_window_samples: int = 4
    z_threshold: float = 2.0


@dataclass(frozen=True, slots=True)
class GatingSummary:
    """Efficiency metrics comparing naive vs context-gated anomaly detection."""

    naive_anomaly_count: int
    gated_anomaly_count: int
    suppressed_count: int


@dataclass(frozen=True, slots=True)
class StintAssignment:
    """Deterministic mapping result from a lap to its owning tyre stint."""

    stint_number: int | None
    compound: str
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class EvaluatedLap:
    """Enriched lap output produced by the pure analytics pipeline."""

    lap: Lap
    stint_number: int | None
    compound: str
    is_clean: bool
    gate_reasons: tuple[GateReason, ...]
    fuel_corrected_s: float | None
    ewma_s: float | None
    ewma_residual_s: float | None
    z_score: float | None
    is_anomaly: bool
    anomaly_direction: AnomalyDirection | None
    anomaly_status: AnomalyStatus


@dataclass(frozen=True, slots=True)
class StintSummary:
    """Aggregated pace and degradation metrics for a single driver stint."""

    driver_number: int
    stint_number: int
    compound: str
    lap_start: int
    lap_end: int
    tyre_age_at_start: int | None
    total_laps: int
    clean_laps: int
    mean_fuel_corrected_s: float | None
    median_fuel_corrected_s: float | None
    best_fuel_corrected_s: float | None
    degradation_slope_s_per_lap: float | None
    anomaly_count: int


@dataclass(frozen=True, slots=True)
class DriverPaceSummary:
    """Full pace breakdown and DNF/data-quality metadata for one driver."""

    driver: Driver
    completed_laps: int
    clean_laps: int
    gated_laps: int
    is_likely_dnf: bool
    best_raw_lap_s: float | None
    best_fuel_corrected_s: float | None
    mean_fuel_corrected_s: float | None
    stints: tuple[StintSummary, ...]
    laps: tuple[EvaluatedLap, ...]
    gating_summary: GatingSummary
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class WeatherSummary:
    """Aggregated ambient and track weather overview for a session."""

    sample_count: int
    air_temp_min_c: float | None = None
    air_temp_max_c: float | None = None
    air_temp_mean_c: float | None = None
    track_temp_min_c: float | None = None
    track_temp_max_c: float | None = None
    track_temp_mean_c: float | None = None
    humidity_mean_pct: float | None = None
    wind_speed_mean_ms: float | None = None
    rainfall_detected: bool = False


@dataclass(frozen=True, slots=True)
class SessionPaceAnalysis:
    """Complete compute-on-read analytics output for a session."""

    session: SessionInfo
    total_race_laps: int
    config: AnalyticsConfig
    gating_summary: GatingSummary
    drivers: tuple[DriverPaceSummary, ...]
    weather_summary: WeatherSummary
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class AnomalyRecord:
    """Detected pace anomaly enriched with stint and nearest weather context."""

    driver: Driver
    lap_number: int
    stint_number: int | None
    compound: str
    raw_lap_duration_s: float | None
    fuel_corrected_s: float | None
    ewma_s: float | None
    ewma_residual_s: float | None
    z_score: float
    direction: AnomalyDirection
    date_start: datetime | None = None
    nearest_weather: WeatherSample | None = None


@dataclass(frozen=True, slots=True)
class SessionCoverageCounts:
    """Row counts per table for an ingested session."""

    drivers_total: int
    drivers_tracked: int
    laps: int
    stints: int
    pit_stops: int
    car_data: int
    race_control: int
    weather: int


@dataclass(frozen=True, slots=True)
class DebriefIncident:
    """Key race control incident selected for a race debrief timeline."""

    recorded_at: datetime
    message: str
    lap_number: int | None = None
    category: str | None = None
    flag: str | None = None
    scope: str | None = None
    sector: int | None = None
    driver_number: int | None = None
    driver_acronym: str | None = None


@dataclass(frozen=True, slots=True)
class DebriefTelemetryHighlight:
    """Compact summary of a sample two-lap distance-aligned telemetry comparison."""

    driver_a: Driver
    lap_a: int
    driver_b: Driver
    lap_b: int
    normalization_mode: NormalizationMode
    reference_distance_m: float
    raw_integrated_distance_a_m: float
    raw_integrated_distance_b_m: float
    sample_count_a: int
    sample_count_b: int
    point_count: int
    delta_start_s: float
    delta_mid_s: float
    delta_end_s: float
    delta_min_s: float
    delta_max_s: float
    max_speed_a_kmh: float | None = None
    max_speed_b_kmh: float | None = None
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class RaceDebrief:
    """Deterministic automatic statistical draft for a race debrief."""

    session: SessionInfo
    total_race_laps: int
    config: AnalyticsConfig
    gating_summary: GatingSummary
    weather_summary: WeatherSummary
    drivers: tuple[DriverPaceSummary, ...]
    top_anomalies: tuple[AnomalyRecord, ...]
    key_incidents: tuple[DebriefIncident, ...]
    telemetry_highlight: DebriefTelemetryHighlight | None
    dnf_or_incomplete_drivers: tuple[str, ...]
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class TelemetryAlignedPoint:
    """Single distance-aligned comparison sample between lap A and lap B."""

    distance_m: float
    elapsed_time_a_s: float
    elapsed_time_b_s: float
    delta_s: float
    speed_a: float | None = None
    speed_b: float | None = None
    rpm_a: float | None = None
    rpm_b: float | None = None
    throttle_a: float | None = None
    throttle_b: float | None = None
    brake_a: int | None = None
    brake_b: int | None = None
    n_gear_a: int | None = None
    n_gear_b: int | None = None
    drs_a: int | None = None
    drs_b: int | None = None


@dataclass(frozen=True, slots=True)
class TelemetryComparison:
    """Full distance-aligned telemetry comparison between two laps."""

    session_key: int
    driver_a: int
    lap_a: int
    driver_b: int
    lap_b: int
    normalization_mode: NormalizationMode
    reference_distance_m: float
    raw_integrated_distance_a_m: float
    raw_integrated_distance_b_m: float
    sample_count_a: int
    sample_count_b: int
    points: tuple[TelemetryAlignedPoint, ...]
    warnings: tuple[str, ...] = ()
