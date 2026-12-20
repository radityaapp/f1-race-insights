"""FastAPI application factory and lifespan composition root.

Run locally with:
    uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
"""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from time import monotonic
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AnyHttpUrl, SecretStr
from sqlalchemy.ext.asyncio import AsyncEngine

from app.api.dependencies import ProviderContextFactory, RepositoryFactory
from app.api.error_handlers import register_exception_handlers
from app.api.routes_debrief import router as debrief_router
from app.api.routes_health import router as health_router
from app.api.routes_ingestion import router as ingestion_router
from app.api.routes_sessions import router as sessions_router
from app.api.schemas import ErrorEnvelope
from app.core.config import Settings, get_settings
from app.core.exceptions import DatabaseError
from app.core.logging import (
    bind_log_context,
    clear_log_context,
    configure_logging,
    get_logger,
)
from app.domain.ports import DatabaseHealthChecker, RaceRepository, TelemetryProvider
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.infrastructure.db.session import (
    SqlAlchemyHealthChecker,
    create_async_engine_from_settings,
    create_session_factory,
)
from app.infrastructure.providers.openf1_client import OpenF1Client

logger = get_logger(__name__)

_MAX_REQUEST_ID_LENGTH = 128


def _resolve_request_id(request: Request) -> str:
    header_value = request.headers.get("X-Request-ID", "").strip()
    if header_value and len(header_value) <= _MAX_REQUEST_ID_LENGTH:
        return header_value
    return str(uuid4())


def _default_provider_context_factory(settings: Settings) -> ProviderContextFactory:
    @asynccontextmanager
    async def _open_provider() -> AsyncIterator[TelemetryProvider]:
        async with OpenF1Client.from_settings(settings) as client:
            yield client

    return _open_provider


def create_app(
    settings: Settings | None = None,
    *,
    health_checker: DatabaseHealthChecker | None = None,
    repository_factory: RepositoryFactory | None = None,
    provider_context_factory: ProviderContextFactory | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application without side effects at import time."""
    resolved_settings = settings or get_settings()
    configure_logging(
        log_level=resolved_settings.log_level,
        log_format=resolved_settings.log_format,
        service_name=resolved_settings.app_name,
    )
    resolved_provider_factory = provider_context_factory or _default_provider_context_factory(
        resolved_settings
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine: AsyncEngine | None = None
        app.state.settings = resolved_settings
        app.state.provider_context_factory = resolved_provider_factory

        if health_checker is not None:
            app.state.health_checker = health_checker
            app.state.engine = None
            app.state.session_factory = None
            app.state.repository_factory = repository_factory
        else:
            engine = create_async_engine_from_settings(resolved_settings)
            session_factory = create_session_factory(engine)
            app.state.engine = engine
            app.state.session_factory = session_factory
            app.state.health_checker = SqlAlchemyHealthChecker(
                engine,
                timeout_seconds=resolved_settings.db_ready_check_timeout_seconds,
            )

            def _make_repo() -> RaceRepository:
                return PostgresRaceRepository(
                    session_factory,
                    upsert_batch_size=resolved_settings.ingestion_upsert_batch_size,
                )

            app.state.repository_factory = repository_factory or _make_repo

        active_repo_factory: RepositoryFactory | None = app.state.repository_factory
        if active_repo_factory is not None:
            try:
                stale_count = await active_repo_factory().mark_stale_runs_failed(
                    finished_at=datetime.now(tz=UTC),
                    error_code="PROCESS_INTERRUPTED",
                    error_message=(
                        "Server restarted while ingestion run was still queued or running."
                    ),
                )
                if stale_count > 0:
                    logger.warning("stale_ingestion_runs_recovered", count=stale_count)
            except DatabaseError as exc:
                logger.warning(
                    "startup_stale_run_cleanup_skipped",
                    error_code=exc.code,
                )

        logger.info(
            "application_started",
            app_env=resolved_settings.app_env,
            version=resolved_settings.app_version,
        )
        try:
            yield
        finally:
            if engine is not None:
                await engine.dispose()
            logger.info("application_stopped")

    app = FastAPI(
        title=resolved_settings.app_name,
        version=resolved_settings.app_version,
        lifespan=lifespan,
        responses={
            400: {"model": ErrorEnvelope, "description": "Bad Request"},
            404: {"model": ErrorEnvelope, "description": "Not Found"},
            422: {"model": ErrorEnvelope, "description": "Validation Error"},
            500: {"model": ErrorEnvelope, "description": "Internal Server Error"},
            503: {"model": ErrorEnvelope, "description": "Service Unavailable"},
        },
    )
    app.state.settings = resolved_settings
    app.state.provider_context_factory = resolved_provider_factory
    if health_checker is not None:
        app.state.health_checker = health_checker
    if repository_factory is not None:
        app.state.repository_factory = repository_factory

    @app.middleware("http")
    async def request_context_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = _resolve_request_id(request)
        request.state.request_id = request_id
        bind_log_context(request_id=request_id)
        started = monotonic()
        try:
            response = await call_next(request)
        finally:
            clear_log_context()
        duration_ms = round((monotonic() - started) * 1000.0, 2)
        response.headers["X-Request-ID"] = request_id
        logger.info(
            "http_request_completed",
            method=request.method,
            path=request.url.path,
            status_code=response.status_code,
            duration_ms=duration_ms,
            request_id=request_id,
        )
        return response

    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(ingestion_router)
    app.include_router(sessions_router)
    app.include_router(debrief_router)

    # Register CORSMiddleware last so it wraps outermost (handles preflight and error responses).
    if resolved_settings.cors_allow_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(resolved_settings.cors_allow_origins),
            allow_credentials=False,
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Accept", "Content-Type", "X-Request-ID"],
            expose_headers=["X-Request-ID"],
        )

    return app


def export_openapi_schema() -> dict[str, Any]:
    """Generate the FastAPI OpenAPI schema offline without requiring a live database."""
    export_settings = Settings(
        _env_file=None,
        app_env="test",
        database_url=SecretStr("postgresql+asyncpg://openapi:openapi@127.0.0.1:5432/openapi"),
        openf1_base_url=AnyHttpUrl("https://api.openf1.org/v1"),
        log_format="json",
    )
    app = create_app(settings=export_settings)
    return app.openapi()
