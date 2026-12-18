"""Race debrief draft endpoints (`GET /api/v1/sessions/{session_key}/debrief`)."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import PlainTextResponse

from app.api.dependencies import RepositoryFactory, get_app_settings, get_repository_factory
from app.api.schemas import RaceDebriefResponse
from app.core.config import Settings
from app.domain.analytics.telemetry_alignment import DEFAULT_YAS_MARINA_DISTANCE_M
from app.domain.models import AnalyticsConfig
from app.services.debrief_service import DebriefService, render_debrief_markdown

router = APIRouter(prefix="/api/v1/sessions", tags=["debrief"])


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


@router.get(
    "/{session_key}/debrief",
    response_model=RaceDebriefResponse,
    status_code=status.HTTP_200_OK,
    responses={
        status.HTTP_200_OK: {
            "content": {
                "application/json": {},
                "text/markdown": {"example": "# Race Debrief Draft: 2026 ..."},
            }
        }
    },
)
async def get_session_debrief(
    session_key: int,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    output_format: Annotated[
        Literal["json", "markdown"],
        Query(alias="format", description="Response format: json or markdown"),
    ] = "json",
    drivers: Annotated[str | None, Query(description="Comma-separated acronyms or numbers")] = None,
    top_anomalies: Annotated[int, Query(ge=1, le=50)] = 10,
    compare_driver_a: Annotated[str | None, Query(min_length=1, max_length=16)] = None,
    compare_lap_a: Annotated[int | None, Query(ge=1)] = None,
    compare_driver_b: Annotated[str | None, Query(min_length=1, max_length=16)] = None,
    compare_lap_b: Annotated[int | None, Query(ge=1)] = None,
    compare_num_points: Annotated[int, Query(ge=50, le=2000)] = 500,
    reference_distance_m: Annotated[float, Query(gt=0.0, le=25000.0)] = (
        DEFAULT_YAS_MARINA_DISTANCE_M
    ),
    fuel_effect_s_per_kg: Annotated[float | None, Query(ge=0.0, le=1.0)] = None,
    fuel_burn_kg_per_lap: Annotated[float | None, Query(gt=0.0, le=10.0)] = None,
    ewma_alpha: Annotated[float | None, Query(gt=0.0, le=1.0)] = None,
    zscore_window: Annotated[int | None, Query(ge=2, le=50)] = None,
    min_window_samples: Annotated[int | None, Query(ge=2, le=50)] = None,
    z_threshold: Annotated[float | None, Query(gt=0.0, le=10.0)] = None,
) -> RaceDebriefResponse | PlainTextResponse:
    """Return an automatic statistical race debrief draft in JSON or Markdown format."""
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

    service = DebriefService(repository=repository_factory(), default_config=base_cfg)
    debrief = await service.generate_debrief(
        session_key,
        driver_filters=_parse_csv_drivers(drivers),
        top_anomalies_limit=top_anomalies,
        compare_driver_a=compare_driver_a,
        compare_lap_a=compare_lap_a,
        compare_driver_b=compare_driver_b,
        compare_lap_b=compare_lap_b,
        compare_num_points=compare_num_points,
        reference_distance_m=reference_distance_m,
        config_override=cfg,
    )

    if output_format == "markdown":
        markdown = render_debrief_markdown(debrief)
        return PlainTextResponse(
            content=markdown,
            status_code=status.HTTP_200_OK,
            media_type="text/markdown; charset=utf-8",
        )

    return RaceDebriefResponse.from_domain(debrief)
