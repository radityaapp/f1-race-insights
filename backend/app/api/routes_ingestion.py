"""Asynchronous OpenF1 ingestion endpoints (`202 Accepted` + run polling)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, status

from app.api.dependencies import (
    ProviderContextFactory,
    RepositoryFactory,
    get_app_settings,
    get_provider_context_factory,
    get_repository_factory,
)
from app.api.schemas import (
    IngestAcceptedResponse,
    IngestionRunResponse,
    IngestSessionRequest,
)
from app.core.config import Settings
from app.core.exceptions import AppError
from app.core.logging import get_logger
from app.services.ingestion_service import IngestionRequest, IngestionService

logger = get_logger(__name__)

router = APIRouter(prefix="/api/v1/ingest", tags=["ingestion"])


async def _execute_background_ingestion(
    *,
    run_id: UUID,
    ingestion_request: IngestionRequest,
    repository_factory: RepositoryFactory,
    provider_context_factory: ProviderContextFactory,
    settings: Settings,
) -> None:
    """Run ingestion in FastAPI BackgroundTasks using a fresh repository and provider lifecycle."""
    repository = repository_factory()
    async with provider_context_factory() as provider:
        service = IngestionService(
            provider=provider,
            repository=repository,
            default_target_drivers=settings.default_target_drivers,
            car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
        )
        try:
            await service.execute_run(run_id, ingestion_request)
        except AppError:
            # Error status and structured logs have already been recorded on `ingestion_runs`.
            return
        except Exception:  # noqa: BLE001
            # Unexpected errors are already logged and recorded on `ingestion_runs`;
            # prevent background worker crash from tearing down the ASGI task group.
            logger.error(
                "background_ingestion_terminated_with_unexpected_error", run_id=str(run_id)
            )


def _to_domain_request(payload: IngestSessionRequest, settings: Settings) -> IngestionRequest:
    if payload.session_key is not None:
        year = payload.year
        country_name = payload.country_name
        session_name = payload.session_name
    elif payload.year is None and payload.country_name is None and payload.session_name is None:
        year = settings.default_season_year
        country_name = settings.default_country_name
        session_name = settings.default_session_name
    else:
        year = payload.year
        country_name = payload.country_name
        session_name = payload.session_name

    target_drivers = tuple(payload.drivers) if payload.drivers else settings.default_target_drivers
    return IngestionRequest(
        session_key=payload.session_key,
        year=year,
        country_name=country_name,
        session_name=session_name,
        target_drivers=target_drivers,
        include_car_data=payload.include_car_data,
    )


@router.post(
    "/sessions",
    response_model=IngestAcceptedResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_session_ingestion(
    payload: IngestSessionRequest,
    background_tasks: BackgroundTasks,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    provider_context_factory: Annotated[
        ProviderContextFactory,
        Depends(get_provider_context_factory),
    ],
) -> IngestAcceptedResponse:
    """Queue an idempotent session ingestion and immediately return `202 Accepted`."""
    domain_request = _to_domain_request(payload, settings)
    repository = repository_factory()

    # Queue run in its own short transaction before returning 202.
    async with provider_context_factory() as provider:
        service = IngestionService(
            provider=provider,
            repository=repository,
            default_target_drivers=settings.default_target_drivers,
            car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
        )
        queued_run = await service.queue_run(domain_request)

    background_tasks.add_task(
        _execute_background_ingestion,
        run_id=queued_run.id,
        ingestion_request=domain_request,
        repository_factory=repository_factory,
        provider_context_factory=provider_context_factory,
        settings=settings,
    )

    return IngestAcceptedResponse(
        run_id=queued_run.id,
        status=queued_run.status,
        session_key=queued_run.session_key,
        created_at=queued_run.created_at,
        status_url=f"/api/v1/ingest/runs/{queued_run.id}",
    )


@router.get(
    "/runs/{run_id}",
    response_model=IngestionRunResponse,
    status_code=status.HTTP_200_OK,
)
async def get_ingestion_run_status(
    run_id: UUID,
    settings: Annotated[Settings, Depends(get_app_settings)],
    repository_factory: Annotated[RepositoryFactory, Depends(get_repository_factory)],
    provider_context_factory: Annotated[
        ProviderContextFactory,
        Depends(get_provider_context_factory),
    ],
) -> IngestionRunResponse:
    """Poll the current status, row counts, and retry metrics for an ingestion run."""
    repository = repository_factory()
    async with provider_context_factory() as provider:
        service = IngestionService(
            provider=provider,
            repository=repository,
            default_target_drivers=settings.default_target_drivers,
            car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
        )
        run = await service.get_run(run_id)
    return IngestionRunResponse.from_domain(run)
