"""Pydantic DTO schemas for FastAPI endpoints and error envelopes."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.domain.analytics.fuel_correction import sanitize_finite
from app.domain.models import (
    AnalyticsConfig,
    AnomalyDirection,
    AnomalyRecord,
    AnomalyStatus,
    DebriefIncident,
    DebriefTelemetryHighlight,
    Driver,
    DriverPaceSummary,
    EvaluatedLap,
    GateReason,
    GatingSummary,
    IngestionRun,
    IngestionStatus,
    NormalizationMode,
    RaceControlEvent,
    RaceDebrief,
    SessionCoverageCounts,
    SessionInfo,
    SessionPaceAnalysis,
    StintSummary,
    TelemetryAlignedPoint,
    TelemetryComparison,
    WeatherSample,
    WeatherSummary,
)


class HealthResponse(BaseModel):
    """Liveness probe response (`GET /health`)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"]
    service: str
    version: str


class ReadyChecks(BaseModel):
    """Component check statuses returned by `GET /ready`."""

    model_config = ConfigDict(extra="forbid")

    database: Literal["ok", "error"]


class ReadyResponse(BaseModel):
    """Readiness probe response (`GET /ready`)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ready", "not_ready"]
    checks: ReadyChecks


class ErrorDetail(BaseModel):
    """Standard machine-readable error payload."""

    model_config = ConfigDict(extra="forbid")

    code: str
    message: str
    request_id: str | None = None
    details: dict[str, object] = Field(default_factory=dict)


class ErrorEnvelope(BaseModel):
    """Consistent JSON error envelope returned for all 4xx/5xx responses."""

    model_config = ConfigDict(extra="forbid")

    error: ErrorDetail


class IngestSessionRequest(BaseModel):
    """Request payload for `POST /api/v1/ingest/sessions`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int | None = Field(default=None, ge=1)
    year: int | None = Field(default=None, ge=2023, le=2100)
    country_name: str | None = Field(default=None, min_length=1, max_length=100)
    session_name: str | None = Field(default=None, min_length=1, max_length=64)
    drivers: list[str] | None = Field(default=None, min_length=1)
    include_car_data: bool = True

    @model_validator(mode="after")
    def _validate_selector(self) -> "IngestSessionRequest":
        lookup_fields = (self.year, self.country_name, self.session_name)
        has_any_lookup = any(field is not None for field in lookup_fields)
        has_all_lookup = all(field is not None for field in lookup_fields)

        if self.session_key is None and has_any_lookup and not has_all_lookup:
            msg = (
                "When 'session_key' is omitted, provide either all of "
                "'year', 'country_name', and 'session_name', or omit all three to use defaults."
            )
            raise ValueError(msg)
        return self


class IngestAcceptedResponse(BaseModel):
    """Immediate `202 Accepted` response returned when an ingestion run is queued."""

    model_config = ConfigDict(extra="forbid")

    run_id: UUID
    status: IngestionStatus
    session_key: int | None
    created_at: datetime
    status_url: str


class IngestionRunResponse(BaseModel):
    """Detailed ingestion run status returned by `GET /api/v1/ingest/runs/{run_id}`."""

    model_config = ConfigDict(extra="forbid")

    run_id: UUID
    session_key: int | None
    requested_year: int | None
    requested_country: str | None
    requested_session_name: str | None
    target_drivers: list[str]
    include_car_data: bool
    status: IngestionStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    row_counts: dict[str, int]
    retry_count: int
    rate_limit_wait_ms: int
    error_code: str | None
    error_message: str | None

    @classmethod
    def from_domain(cls, run: IngestionRun) -> "IngestionRunResponse":
        return cls(
            run_id=run.id,
            session_key=run.session_key,
            requested_year=run.requested_year,
            requested_country=run.requested_country,
            requested_session_name=run.requested_session_name,
            target_drivers=list(run.target_drivers),
            include_car_data=run.include_car_data,
            status=run.status,
            created_at=run.created_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            duration_ms=run.duration_ms,
            row_counts=dict(run.row_counts),
            retry_count=run.retry_count,
            rate_limit_wait_ms=run.rate_limit_wait_ms,
            error_code=run.error_code,
            error_message=run.error_message,
        )


# =============================================================================
# Sessions, Analytics & Telemetry Read DTOs (Milestone 3)
# =============================================================================


class SessionSummaryDTO(BaseModel):
    """Compact session metadata entry."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    meeting_key: int
    session_name: str
    session_type: str
    date_start: datetime
    date_end: datetime | None
    gmt_offset: str | None
    circuit_key: int | None
    circuit_short_name: str | None
    country_code: str | None
    country_name: str | None
    location: str | None
    year: int
    total_laps: int | None

    @classmethod
    def from_domain(cls, session: SessionInfo) -> "SessionSummaryDTO":
        return cls(
            session_key=session.session_key,
            meeting_key=session.meeting_key,
            session_name=session.session_name,
            session_type=session.session_type,
            date_start=session.date_start,
            date_end=session.date_end,
            gmt_offset=session.gmt_offset,
            circuit_key=session.circuit_key,
            circuit_short_name=session.circuit_short_name,
            country_code=session.country_code,
            country_name=session.country_name,
            location=session.location,
            year=session.year,
            total_laps=session.total_laps,
        )


class DriverDTO(BaseModel):
    """Session driver metadata."""

    model_config = ConfigDict(extra="forbid")

    driver_number: int
    name_acronym: str
    full_name: str
    broadcast_name: str | None
    team_name: str | None
    team_colour: str | None
    country_code: str | None
    is_tracked: bool

    @classmethod
    def from_domain(cls, driver: Driver) -> "DriverDTO":
        return cls(
            driver_number=driver.driver_number,
            name_acronym=driver.name_acronym,
            full_name=driver.full_name,
            broadcast_name=driver.broadcast_name,
            team_name=driver.team_name,
            team_colour=driver.team_colour,
            country_code=driver.country_code,
            is_tracked=driver.is_tracked,
        )


class SessionCoverageDTO(BaseModel):
    """Per-table row counts for a session."""

    model_config = ConfigDict(extra="forbid")

    drivers_total: int
    drivers_tracked: int
    laps: int
    stints: int
    pit_stops: int
    car_data: int
    race_control: int
    weather: int

    @classmethod
    def from_domain(cls, coverage: SessionCoverageCounts) -> "SessionCoverageDTO":
        return cls(
            drivers_total=coverage.drivers_total,
            drivers_tracked=coverage.drivers_tracked,
            laps=coverage.laps,
            stints=coverage.stints,
            pit_stops=coverage.pit_stops,
            car_data=coverage.car_data,
            race_control=coverage.race_control,
            weather=coverage.weather,
        )


class SessionListResponse(BaseModel):
    """Response for `GET /api/v1/sessions`."""

    model_config = ConfigDict(extra="forbid")

    sessions: list[SessionSummaryDTO]
    count: int


class SessionDetailResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}`."""

    model_config = ConfigDict(extra="forbid")

    session: SessionSummaryDTO
    drivers: list[DriverDTO]
    coverage: SessionCoverageDTO


class GatingSummaryDTO(BaseModel):
    """Context-gating efficiency metrics."""

    model_config = ConfigDict(extra="forbid")

    naive_anomaly_count: int
    gated_anomaly_count: int
    suppressed_count: int

    @classmethod
    def from_domain(cls, summary: GatingSummary) -> "GatingSummaryDTO":
        return cls(
            naive_anomaly_count=summary.naive_anomaly_count,
            gated_anomaly_count=summary.gated_anomaly_count,
            suppressed_count=summary.suppressed_count,
        )


class AnalyticsConfigDTO(BaseModel):
    """Echoed analytics parameters used to compute the response."""

    model_config = ConfigDict(extra="forbid")

    fuel_effect_s_per_kg: float
    fuel_burn_kg_per_lap: float
    ewma_alpha: float
    zscore_window: int
    min_window_samples: int
    z_threshold: float

    @classmethod
    def from_domain(cls, cfg: AnalyticsConfig) -> "AnalyticsConfigDTO":
        return cls(
            fuel_effect_s_per_kg=cfg.fuel_effect_s_per_kg,
            fuel_burn_kg_per_lap=cfg.fuel_burn_kg_per_lap,
            ewma_alpha=cfg.ewma_alpha,
            zscore_window=cfg.zscore_window,
            min_window_samples=cfg.min_window_samples,
            z_threshold=cfg.z_threshold,
        )


class EvaluatedLapDTO(BaseModel):
    """Evaluated lap with stint mapping, fuel correction, gating, EWMA, and Z-score."""

    model_config = ConfigDict(extra="forbid")

    driver_number: int
    name_acronym: str
    lap_number: int
    date_start: datetime | None
    stint_number: int | None
    compound: str
    raw_lap_duration_s: float | None
    sector_1_s: float | None
    sector_2_s: float | None
    sector_3_s: float | None
    is_pit_out_lap: bool
    is_clean: bool
    gate_reasons: list[GateReason]
    fuel_corrected_s: float | None
    ewma_s: float | None
    ewma_residual_s: float | None
    z_score: float | None
    is_anomaly: bool
    anomaly_direction: AnomalyDirection | None
    anomaly_status: AnomalyStatus

    @classmethod
    def from_domain(cls, driver: Driver, ev: EvaluatedLap) -> "EvaluatedLapDTO":
        return cls(
            driver_number=driver.driver_number,
            name_acronym=driver.name_acronym,
            lap_number=ev.lap.lap_number,
            date_start=ev.lap.date_start,
            stint_number=ev.stint_number,
            compound=ev.compound,
            raw_lap_duration_s=sanitize_finite(ev.lap.lap_duration_s),
            sector_1_s=sanitize_finite(ev.lap.sector_1_s),
            sector_2_s=sanitize_finite(ev.lap.sector_2_s),
            sector_3_s=sanitize_finite(ev.lap.sector_3_s),
            is_pit_out_lap=ev.lap.is_pit_out_lap,
            is_clean=ev.is_clean,
            gate_reasons=list(ev.gate_reasons),
            fuel_corrected_s=ev.fuel_corrected_s,
            ewma_s=ev.ewma_s,
            ewma_residual_s=ev.ewma_residual_s,
            z_score=ev.z_score,
            is_anomaly=ev.is_anomaly,
            anomaly_direction=ev.anomaly_direction,
            anomaly_status=ev.anomaly_status,
        )


class SessionLapsResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}/laps`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    total_race_laps: int
    count: int
    gating_summary: GatingSummaryDTO
    laps: list[EvaluatedLapDTO]
    warnings: list[str]


class StintSummaryDTO(BaseModel):
    """Stint-level pace and linear degradation summary."""

    model_config = ConfigDict(extra="forbid")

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

    @classmethod
    def from_domain(cls, stint: StintSummary) -> "StintSummaryDTO":
        return cls(
            stint_number=stint.stint_number,
            compound=stint.compound,
            lap_start=stint.lap_start,
            lap_end=stint.lap_end,
            tyre_age_at_start=stint.tyre_age_at_start,
            total_laps=stint.total_laps,
            clean_laps=stint.clean_laps,
            mean_fuel_corrected_s=stint.mean_fuel_corrected_s,
            median_fuel_corrected_s=stint.median_fuel_corrected_s,
            best_fuel_corrected_s=stint.best_fuel_corrected_s,
            degradation_slope_s_per_lap=stint.degradation_slope_s_per_lap,
            anomaly_count=stint.anomaly_count,
        )


class DriverPaceDTO(BaseModel):
    """Per-driver pace breakdown with stints, EWMA series, and gating summary."""

    model_config = ConfigDict(extra="forbid")

    driver: DriverDTO
    completed_laps: int
    clean_laps: int
    gated_laps: int
    is_likely_dnf: bool
    best_raw_lap_s: float | None
    best_fuel_corrected_s: float | None
    mean_fuel_corrected_s: float | None
    gating_summary: GatingSummaryDTO
    stints: list[StintSummaryDTO]
    laps: list[EvaluatedLapDTO]
    warnings: list[str]

    @classmethod
    def from_domain(cls, summary: DriverPaceSummary) -> "DriverPaceDTO":
        return cls(
            driver=DriverDTO.from_domain(summary.driver),
            completed_laps=summary.completed_laps,
            clean_laps=summary.clean_laps,
            gated_laps=summary.gated_laps,
            is_likely_dnf=summary.is_likely_dnf,
            best_raw_lap_s=summary.best_raw_lap_s,
            best_fuel_corrected_s=summary.best_fuel_corrected_s,
            mean_fuel_corrected_s=summary.mean_fuel_corrected_s,
            gating_summary=GatingSummaryDTO.from_domain(summary.gating_summary),
            stints=[StintSummaryDTO.from_domain(s) for s in summary.stints],
            laps=[EvaluatedLapDTO.from_domain(summary.driver, ev) for ev in summary.laps],
            warnings=list(summary.warnings),
        )


class WeatherSummaryDTO(BaseModel):
    """Session-level weather summary."""

    model_config = ConfigDict(extra="forbid")

    sample_count: int
    air_temp_min_c: float | None
    air_temp_max_c: float | None
    air_temp_mean_c: float | None
    track_temp_min_c: float | None
    track_temp_max_c: float | None
    track_temp_mean_c: float | None
    humidity_mean_pct: float | None
    wind_speed_mean_ms: float | None
    rainfall_detected: bool

    @classmethod
    def from_domain(cls, summary: WeatherSummary) -> "WeatherSummaryDTO":
        return cls(
            sample_count=summary.sample_count,
            air_temp_min_c=summary.air_temp_min_c,
            air_temp_max_c=summary.air_temp_max_c,
            air_temp_mean_c=summary.air_temp_mean_c,
            track_temp_min_c=summary.track_temp_min_c,
            track_temp_max_c=summary.track_temp_max_c,
            track_temp_mean_c=summary.track_temp_mean_c,
            humidity_mean_pct=summary.humidity_mean_pct,
            wind_speed_mean_ms=summary.wind_speed_mean_ms,
            rainfall_detected=summary.rainfall_detected,
        )


class SessionPaceResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}/pace`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    total_race_laps: int
    config: AnalyticsConfigDTO
    gating_summary: GatingSummaryDTO
    weather_summary: WeatherSummaryDTO
    drivers: list[DriverPaceDTO]
    warnings: list[str]

    @classmethod
    def from_domain(cls, analysis: SessionPaceAnalysis) -> "SessionPaceResponse":
        return cls(
            session_key=analysis.session.session_key,
            total_race_laps=analysis.total_race_laps,
            config=AnalyticsConfigDTO.from_domain(analysis.config),
            gating_summary=GatingSummaryDTO.from_domain(analysis.gating_summary),
            weather_summary=WeatherSummaryDTO.from_domain(analysis.weather_summary),
            drivers=[DriverPaceDTO.from_domain(d) for d in analysis.drivers],
            warnings=list(analysis.warnings),
        )


class WeatherSampleDTO(BaseModel):
    """Nearest weather observation attached to an anomaly."""

    model_config = ConfigDict(extra="forbid")

    recorded_at: datetime
    air_temperature_c: float | None
    track_temperature_c: float | None
    humidity_pct: float | None
    wind_speed_ms: float | None
    rainfall: int | None

    @classmethod
    def from_domain(cls, sample: WeatherSample) -> "WeatherSampleDTO":
        return cls(
            recorded_at=sample.recorded_at,
            air_temperature_c=sanitize_finite(sample.air_temperature_c),
            track_temperature_c=sanitize_finite(sample.track_temperature_c),
            humidity_pct=sanitize_finite(sample.humidity_pct),
            wind_speed_ms=sanitize_finite(sample.wind_speed_ms),
            rainfall=sample.rainfall,
        )


class AnomalyRecordDTO(BaseModel):
    """Single detected pace anomaly with stint and nearest weather context."""

    model_config = ConfigDict(extra="forbid")

    driver_number: int
    name_acronym: str
    team_name: str | None
    lap_number: int
    stint_number: int | None
    compound: str
    raw_lap_duration_s: float | None
    fuel_corrected_s: float | None
    ewma_s: float | None
    ewma_residual_s: float | None
    z_score: float
    direction: AnomalyDirection
    date_start: datetime | None
    nearest_weather: WeatherSampleDTO | None

    @classmethod
    def from_domain(cls, record: AnomalyRecord) -> "AnomalyRecordDTO":
        return cls(
            driver_number=record.driver.driver_number,
            name_acronym=record.driver.name_acronym,
            team_name=record.driver.team_name,
            lap_number=record.lap_number,
            stint_number=record.stint_number,
            compound=record.compound,
            raw_lap_duration_s=record.raw_lap_duration_s,
            fuel_corrected_s=record.fuel_corrected_s,
            ewma_s=record.ewma_s,
            ewma_residual_s=record.ewma_residual_s,
            z_score=record.z_score,
            direction=record.direction,
            date_start=record.date_start,
            nearest_weather=(
                WeatherSampleDTO.from_domain(record.nearest_weather)
                if record.nearest_weather is not None
                else None
            ),
        )


class SessionAnomaliesResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}/anomalies`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    config: AnalyticsConfigDTO
    gating_summary: GatingSummaryDTO
    count: int
    anomalies: list[AnomalyRecordDTO]
    warnings: list[str]


class TelemetryAlignedPointDTO(BaseModel):
    """Single distance-aligned comparison point between lap A and lap B."""

    model_config = ConfigDict(extra="forbid")

    distance_m: float
    elapsed_time_a_s: float
    elapsed_time_b_s: float
    delta_s: float
    speed_a: float | None
    speed_b: float | None
    rpm_a: float | None
    rpm_b: float | None
    throttle_a: float | None
    throttle_b: float | None
    brake_a: int | None
    brake_b: int | None
    n_gear_a: int | None
    n_gear_b: int | None
    drs_a: int | None
    drs_b: int | None

    @classmethod
    def from_domain(cls, pt: TelemetryAlignedPoint) -> "TelemetryAlignedPointDTO":
        return cls(
            distance_m=pt.distance_m,
            elapsed_time_a_s=pt.elapsed_time_a_s,
            elapsed_time_b_s=pt.elapsed_time_b_s,
            delta_s=pt.delta_s,
            speed_a=pt.speed_a,
            speed_b=pt.speed_b,
            rpm_a=pt.rpm_a,
            rpm_b=pt.rpm_b,
            throttle_a=pt.throttle_a,
            throttle_b=pt.throttle_b,
            brake_a=pt.brake_a,
            brake_b=pt.brake_b,
            n_gear_a=pt.n_gear_a,
            n_gear_b=pt.n_gear_b,
            drs_a=pt.drs_a,
            drs_b=pt.drs_b,
        )


class TelemetryCompareResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}/telemetry/compare`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    driver_a: DriverDTO
    lap_a: int
    driver_b: DriverDTO
    lap_b: int
    normalization_mode: NormalizationMode
    reference_distance_m: float
    raw_integrated_distance_a_m: float
    raw_integrated_distance_b_m: float
    sample_count_a: int
    sample_count_b: int
    point_count: int
    points: list[TelemetryAlignedPointDTO]
    warnings: list[str]

    @classmethod
    def from_domain(
        cls,
        driver_a: Driver,
        driver_b: Driver,
        comparison: TelemetryComparison,
    ) -> "TelemetryCompareResponse":
        return cls(
            session_key=comparison.session_key,
            driver_a=DriverDTO.from_domain(driver_a),
            lap_a=comparison.lap_a,
            driver_b=DriverDTO.from_domain(driver_b),
            lap_b=comparison.lap_b,
            normalization_mode=comparison.normalization_mode,
            reference_distance_m=comparison.reference_distance_m,
            raw_integrated_distance_a_m=comparison.raw_integrated_distance_a_m,
            raw_integrated_distance_b_m=comparison.raw_integrated_distance_b_m,
            sample_count_a=comparison.sample_count_a,
            sample_count_b=comparison.sample_count_b,
            point_count=len(comparison.points),
            points=[TelemetryAlignedPointDTO.from_domain(p) for p in comparison.points],
            warnings=list(comparison.warnings),
        )


class RaceControlEventDTO(BaseModel):
    """Single race control event entry."""

    model_config = ConfigDict(extra="forbid")

    event_hash: str
    recorded_at: datetime
    category: str | None
    flag: str | None
    scope: str | None
    sector: int | None
    driver_number: int | None
    lap_number: int | None
    qualifying_phase: int | None
    message: str

    @classmethod
    def from_domain(cls, event: RaceControlEvent) -> "RaceControlEventDTO":
        return cls(
            event_hash=event.event_hash,
            recorded_at=event.recorded_at,
            category=event.category,
            flag=event.flag,
            scope=event.scope,
            sector=event.sector,
            driver_number=event.driver_number,
            lap_number=event.lap_number,
            qualifying_phase=event.qualifying_phase,
            message=event.message,
        )


class RaceControlListResponse(BaseModel):
    """Response for `GET /api/v1/sessions/{session_key}/race-control`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int
    count: int
    events: list[RaceControlEventDTO]


# =============================================================================
# Race Debrief DTOs (Milestone 4)
# =============================================================================


class DebriefIncidentDTO(BaseModel):
    """Key race control incident entry inside a race debrief."""

    model_config = ConfigDict(extra="forbid")

    recorded_at: datetime
    lap_number: int | None
    category: str | None
    flag: str | None
    scope: str | None
    sector: int | None
    driver_number: int | None
    driver_acronym: str | None
    message: str

    @classmethod
    def from_domain(cls, inc: DebriefIncident) -> "DebriefIncidentDTO":
        return cls(
            recorded_at=inc.recorded_at,
            lap_number=inc.lap_number,
            category=inc.category,
            flag=inc.flag,
            scope=inc.scope,
            sector=inc.sector,
            driver_number=inc.driver_number,
            driver_acronym=inc.driver_acronym,
            message=inc.message,
        )


class DebriefTelemetryHighlightDTO(BaseModel):
    """Summary of the sample distance-aligned telemetry comparison in a debrief."""

    model_config = ConfigDict(extra="forbid")

    driver_a: DriverDTO
    lap_a: int
    driver_b: DriverDTO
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
    max_speed_a_kmh: float | None
    max_speed_b_kmh: float | None
    warnings: list[str]

    @classmethod
    def from_domain(cls, th: DebriefTelemetryHighlight) -> "DebriefTelemetryHighlightDTO":
        return cls(
            driver_a=DriverDTO.from_domain(th.driver_a),
            lap_a=th.lap_a,
            driver_b=DriverDTO.from_domain(th.driver_b),
            lap_b=th.lap_b,
            normalization_mode=th.normalization_mode,
            reference_distance_m=th.reference_distance_m,
            raw_integrated_distance_a_m=th.raw_integrated_distance_a_m,
            raw_integrated_distance_b_m=th.raw_integrated_distance_b_m,
            sample_count_a=th.sample_count_a,
            sample_count_b=th.sample_count_b,
            point_count=th.point_count,
            delta_start_s=th.delta_start_s,
            delta_mid_s=th.delta_mid_s,
            delta_end_s=th.delta_end_s,
            delta_min_s=th.delta_min_s,
            delta_max_s=th.delta_max_s,
            max_speed_a_kmh=sanitize_finite(th.max_speed_a_kmh),
            max_speed_b_kmh=sanitize_finite(th.max_speed_b_kmh),
            warnings=list(th.warnings),
        )


class DebriefDriverSummaryDTO(BaseModel):
    """Compact driver summary (stints + gating metrics without full per-lap dump)."""

    model_config = ConfigDict(extra="forbid")

    driver: DriverDTO
    completed_laps: int
    clean_laps: int
    gated_laps: int
    is_likely_dnf: bool
    best_raw_lap_s: float | None
    best_fuel_corrected_s: float | None
    mean_fuel_corrected_s: float | None
    gating_summary: GatingSummaryDTO
    stints: list[StintSummaryDTO]
    warnings: list[str]

    @classmethod
    def from_domain(cls, summary: DriverPaceSummary) -> "DebriefDriverSummaryDTO":
        return cls(
            driver=DriverDTO.from_domain(summary.driver),
            completed_laps=summary.completed_laps,
            clean_laps=summary.clean_laps,
            gated_laps=summary.gated_laps,
            is_likely_dnf=summary.is_likely_dnf,
            best_raw_lap_s=sanitize_finite(summary.best_raw_lap_s),
            best_fuel_corrected_s=sanitize_finite(summary.best_fuel_corrected_s),
            mean_fuel_corrected_s=sanitize_finite(summary.mean_fuel_corrected_s),
            gating_summary=GatingSummaryDTO.from_domain(summary.gating_summary),
            stints=[StintSummaryDTO.from_domain(s) for s in summary.stints],
            warnings=list(summary.warnings),
        )


class RaceDebriefResponse(BaseModel):
    """Structured JSON draft response for `GET /api/v1/sessions/{session_key}/debrief`."""

    model_config = ConfigDict(extra="forbid")

    session: SessionSummaryDTO
    total_race_laps: int
    config: AnalyticsConfigDTO
    gating_summary: GatingSummaryDTO
    weather_summary: WeatherSummaryDTO
    drivers: list[DebriefDriverSummaryDTO]
    top_anomalies: list[AnomalyRecordDTO]
    key_incidents: list[DebriefIncidentDTO]
    telemetry_highlight: DebriefTelemetryHighlightDTO | None
    dnf_or_incomplete_drivers: list[str]
    warnings: list[str]
    manual_notes_workflow: str

    @classmethod
    def from_domain(cls, debrief: RaceDebrief) -> "RaceDebriefResponse":
        return cls(
            session=SessionSummaryDTO.from_domain(debrief.session),
            total_race_laps=debrief.total_race_laps,
            config=AnalyticsConfigDTO.from_domain(debrief.config),
            gating_summary=GatingSummaryDTO.from_domain(debrief.gating_summary),
            weather_summary=WeatherSummaryDTO.from_domain(debrief.weather_summary),
            drivers=[DebriefDriverSummaryDTO.from_domain(d) for d in debrief.drivers],
            top_anomalies=[AnomalyRecordDTO.from_domain(a) for a in debrief.top_anomalies],
            key_incidents=[DebriefIncidentDTO.from_domain(inc) for inc in debrief.key_incidents],
            telemetry_highlight=(
                DebriefTelemetryHighlightDTO.from_domain(debrief.telemetry_highlight)
                if debrief.telemetry_highlight is not None
                else None
            ),
            dnf_or_incomplete_drivers=list(debrief.dnf_or_incomplete_drivers),
            warnings=list(debrief.warnings),
            manual_notes_workflow=(
                "Export Markdown via format=markdown or `python -m app.cli debrief` and edit "
                "Section 7 directly in debriefs/<year>/ (debrief_notes table is deferred to V2)."
            ),
        )
