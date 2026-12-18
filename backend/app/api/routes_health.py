"""Operational liveness (`/health`) and readiness (`/ready`) endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse

from app.api.dependencies import get_app_settings, get_db_health_checker
from app.api.schemas import HealthResponse, ReadyChecks, ReadyResponse
from app.core.config import Settings
from app.domain.ports import DatabaseHealthChecker

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse, status_code=status.HTTP_200_OK)
async def health_check(
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> HealthResponse:
    """Fast liveness probe without any external or database I/O."""
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
    )


@router.get(
    "/ready",
    response_model=ReadyResponse,
    responses={
        status.HTTP_200_OK: {"model": ReadyResponse},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ReadyResponse},
    },
)
async def readiness_check(
    health_checker: Annotated[DatabaseHealthChecker, Depends(get_db_health_checker)],
) -> ReadyResponse | JSONResponse:
    """Readiness probe verifying database connectivity within a bounded timeout."""
    db_ok = await health_checker.check_ready()
    if db_ok:
        return ReadyResponse(status="ready", checks=ReadyChecks(database="ok"))

    payload = ReadyResponse(status="not_ready", checks=ReadyChecks(database="error"))
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content=payload.model_dump(),
    )
