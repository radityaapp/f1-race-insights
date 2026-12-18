"""Read-only v1 endpoints for sessions, laps, pace, anomalies, telemetry, and race control."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from app.api.dependencies import RepositoryFactory, get_app_settings, get_repository_factory
from app.api.schemas import (
    AnalyticsConfigDTO,
    AnomalyRecordDTO,
    DriverDTO,
    EvaluatedLapDTO,
    GatingSummaryDTO,
    RaceControlEventDTO,
    RaceControlListResponse,
    SessionAnomaliesResponse,
    SessionCoverageDTO,
    SessionDetailResponse,
    SessionLapsResponse,
    SessionListResponse,
    SessionPaceResponse,
    SessionSummaryDTO,
    TelemetryCompareResponse,
)
from app.core.config import Settings
from app.domain.analytics.telemetry_alignment import DEFAULT_YAS_MARINA_DISTANCE_M
from app.domain.models import AnalyticsConfig, AnomalyDirection
from app.services.analytics_service import AnalyticsService
from app.services.telemetry_service import TelemetryService

router = APIRouter(prefix="/api/v1/sessions", tags=["sessions"])


def _default_analytics_config(settings: Settings) -> AnalyticsConfig:
    return AnalyticsConfig(
        fuel_effect_s_per_kg=settings.analytics_fuel_effect_seconds_per_kg,
        fuel_burn_kg_per_lap=settings.analytics_fuel_burn_kg_per_lap,
        ewma_alpha=settings.analytics_ewma_alpha,
        zscore_window=settings.analytics_zscore_window,
        min_window_samples=settings.analytics_min_window_samples,
        z_threshold=settings.analytics_zscore_threshold,
    )


def _parse_csv_drivers(raw: str | None) -> list[str] | None:
    if raw is None or not raw.strip():
        return None
    return [part.strip() for part in raw.split(",") if part.strip()]


def _build_analytics_service(
    settings: Settings,
    repository_factory: RepositoryFactory,
) -> AnalyticsService:
    return AnalyticsService(
        repository=repository_factory(),
        default_config=_default_analytics_config(settings),
    )


@router.get("", response_model=SessionListResponse, status_code=status.HTTP_200_OK)
async def list_sessions(
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    year: Annotated[int | None, Query(ge=2023, le=2100)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SessionListResponse:
    """List ingested F1 sessions stored in PostgreSQL/TimescaleDB."""
    service = _build_analytics_service(settings, repository_factory)
    sessions = await service.list_sessions(year=year, limit=limit, offset=offset)
    dtos = [SessionSummaryDTO.from_domain(s) for s in sessions]
    return SessionListResponse(sessions=dtos, count=len(dtos))


@router.get(
    "/{session_key}",
    response_model=SessionDetailResponse,
    status_code=status.HTTP_200_OK,
)
async def get_session_detail(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
) -> SessionDetailResponse:
    """Return session metadata, drivers (including `is_tracked`), and table row counts."""
    service = _build_analytics_service(settings, repository_factory)
    session, drivers, coverage = await service.get_session_detail(session_key)
    return SessionDetailResponse(
        session=SessionSummaryDTO.from_domain(session),
        drivers=[DriverDTO.from_domain(d) for d in drivers],
        coverage=SessionCoverageDTO.from_domain(coverage),
    )


@router.get(
    "/{session_key}/laps",
    response_model=SessionLapsResponse,
    status_code=status.HTTP_200_OK,
)
async def get_session_laps(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    driver: Annotated[str | None, Query(min_length=1, max_length=16)] = None,
    stint_number: Annotated[int | None, Query(ge=1)] = None,
    include_gated: Annotated[bool, Query()] = True,
) -> SessionLapsResponse:
    """Return evaluated laps with stint mapping, fuel correction, and context-gating flags."""
    service = _build_analytics_service(settings, repository_factory)
    analysis, rows = await service.get_evaluated_laps(
        session_key,
        driver_filter=driver,
        stint_number=stint_number,
        include_gated=include_gated,
    )
    lap_dtos = [EvaluatedLapDTO.from_domain(drv, ev) for drv, ev in rows]
    return SessionLapsResponse(
        session_key=analysis.session.session_key,
        total_race_laps=analysis.total_race_laps,
        count=len(lap_dtos),
        gating_summary=GatingSummaryDTO.from_domain(analysis.gating_summary),
        laps=lap_dtos,
        warnings=list(analysis.warnings),
    )


@router.get(
    "/{session_key}/pace",
    response_model=SessionPaceResponse,
    status_code=status.HTTP_200_OK,
)
async def get_session_pace(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    drivers: Annotated[str | None, Query(description="Comma-separated acronyms or numbers")] = None,
    fuel_effect_s_per_kg: Annotated[float | None, Query(ge=0.0, le=1.0)] = None,
    fuel_burn_kg_per_lap: Annotated[float | None, Query(gt=0.0, le=10.0)] = None,
    ewma_alpha: Annotated[float | None, Query(gt=0.0, le=1.0)] = None,
    zscore_window: Annotated[int | None, Query(ge=2, le=50)] = None,
    min_window_samples: Annotated[int | None, Query(ge=2, le=50)] = None,
    z_threshold: Annotated[float | None, Query(gt=0.0, le=10.0)] = None,
) -> SessionPaceResponse:
    """Compute per-driver pace summary, stints, EWMA series, degradation, and weather overlay."""
    base_cfg = _default_analytics_config(settings)
    cfg = AnalyticsConfig(
        fuel_effect_s_per_kg=(
            fuel_effect_s_per_kg
            if fuel_effect_s_per_kg is not None
            else base_cfg.fuel_effect_s_per_kg
        ),
        fuel_burn_kg_per_lap=(
            fuel_burn_kg_per_lap
            if fuel_burn_kg_per_lap is not None
            else base_cfg.fuel_burn_kg_per_lap
        ),
        ewma_alpha=ewma_alpha if ewma_alpha is not None else base_cfg.ewma_alpha,
        zscore_window=zscore_window if zscore_window is not None else base_cfg.zscore_window,
        min_window_samples=(
            min_window_samples if min_window_samples is not None else base_cfg.min_window_samples
        ),
        z_threshold=z_threshold if z_threshold is not None else base_cfg.z_threshold,
    )
    service = _build_analytics_service(settings, repository_factory)
    analysis = await service.analyze_pace(
        session_key,
        driver_filters=_parse_csv_drivers(drivers),
        config_override=cfg,
    )
    return SessionPaceResponse.from_domain(analysis)


@router.get(
    "/{session_key}/anomalies",
    response_model=SessionAnomaliesResponse,
    status_code=status.HTTP_200_OK,
)
async def get_session_anomalies(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    drivers: Annotated[str | None, Query(description="Comma-separated acronyms or numbers")] = None,
    z_threshold: Annotated[float | None, Query(gt=0.0, le=10.0)] = None,
    zscore_window: Annotated[int | None, Query(ge=2, le=50)] = None,
    min_window_samples: Annotated[int | None, Query(ge=2, le=50)] = None,
    direction: Annotated[AnomalyDirection | None, Query()] = None,
) -> SessionAnomaliesResponse:
    """Return rolling-window EWMA-residual pace anomalies with context-gating efficiency metrics."""
    base_cfg = _default_analytics_config(settings)
    cfg = AnalyticsConfig(
        fuel_effect_s_per_kg=base_cfg.fuel_effect_s_per_kg,
        fuel_burn_kg_per_lap=base_cfg.fuel_burn_kg_per_lap,
        ewma_alpha=base_cfg.ewma_alpha,
        zscore_window=zscore_window if zscore_window is not None else base_cfg.zscore_window,
        min_window_samples=(
            min_window_samples if min_window_samples is not None else base_cfg.min_window_samples
        ),
        z_threshold=z_threshold if z_threshold is not None else base_cfg.z_threshold,
    )
    service = _build_analytics_service(settings, repository_factory)
    analysis, anomalies = await service.get_anomalies(
        session_key,
        driver_filters=_parse_csv_drivers(drivers),
        direction=direction,
        config_override=cfg,
    )
    anomaly_dtos = [AnomalyRecordDTO.from_domain(a) for a in anomalies]
    return SessionAnomaliesResponse(
        session_key=analysis.session.session_key,
        config=AnalyticsConfigDTO.from_domain(analysis.config),
        gating_summary=GatingSummaryDTO.from_domain(analysis.gating_summary),
        count=len(anomaly_dtos),
        anomalies=anomaly_dtos,
        warnings=list(analysis.warnings),
    )


@router.get(
    "/{session_key}/telemetry/compare",
    response_model=TelemetryCompareResponse,
    status_code=status.HTTP_200_OK,
)
async def compare_lap_telemetry(
    session_key: int,
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    driver_a: Annotated[str, Query(min_length=1, max_length=16)],
    lap_a: Annotated[int, Query(ge=1)],
    driver_b: Annotated[str, Query(min_length=1, max_length=16)],
    lap_b: Annotated[int, Query(ge=1)],
    num_points: Annotated[int, Query(ge=50, le=2000)] = 500,
    reference_distance_m: Annotated[float, Query(gt=0.0, le=25000.0)] = (
        DEFAULT_YAS_MARINA_DISTANCE_M
    ),
) -> TelemetryCompareResponse:
    """Compare two laps' telemetry aligned by cumulative normalized distance with `delta_s`."""
    service = TelemetryService(repository=repository_factory())
    resolved_a, resolved_b, comparison = await service.compare_laps(
        session_key,
        driver_a=driver_a,
        lap_a=lap_a,
        driver_b=driver_b,
        lap_b=lap_b,
        num_points=num_points,
        reference_distance_m=reference_distance_m,
    )
    return TelemetryCompareResponse.from_domain(resolved_a, resolved_b, comparison)


@router.get(
    "/{session_key}/race-control",
    response_model=RaceControlListResponse,
    status_code=status.HTTP_200_OK,
)
async def get_session_race_control(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    category: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    flag: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    lap_start: Annotated[int | None, Query(ge=1)] = None,
    lap_end: Annotated[int | None, Query(ge=1)] = None,
) -> RaceControlListResponse:
    """Return full-session race control timeline with optional category/flag/lap filters."""
    service = _build_analytics_service(settings, repository_factory)
    events = await service.get_race_control(
        session_key,
        category=category,
        flag=flag,
        lap_start=lap_start,
        lap_end=lap_end,
    )
    dtos = [RaceControlEventDTO.from_domain(ev) for ev in events]
    return RaceControlListResponse(session_key=session_key, count=len(dtos), events=dtos)
