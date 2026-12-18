"""FastAPI application factory and lifespan composition root.

Run locally with:
    uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
"""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from sqlalchemy.ext.asyncio import AsyncEngine

from app.api.error_handlers import register_exception_handlers
from app.api.routes_health import router as health_router
from app.core.config import Settings, get_settings
from app.core.logging import (
    bind_log_context,
    clear_log_context,
    configure_logging,
    get_logger,
)
from app.domain.ports import DatabaseHealthChecker
from app.infrastructure.db.session import (
    SqlAlchemyHealthChecker,
    create_async_engine_from_settings,
    create_session_factory,
)

logger = get_logger(__name__)

_MAX_REQUEST_ID_LENGTH = 128


def _resolve_request_id(request: Request) -> str:
    header_value = request.headers.get("X-Request-ID", "").strip()
    if header_value and len(header_value) <= _MAX_REQUEST_ID_LENGTH:
        return header_value
    return str(uuid4())


def create_app(
    settings: Settings | None = None,
    *,
    health_checker: DatabaseHealthChecker | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application without side effects at import time."""
    resolved_settings = settings or get_settings()
    configure_logging(
        log_level=resolved_settings.log_level,
        log_format=resolved_settings.log_format,
        service_name=resolved_settings.app_name,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine: AsyncEngine | None = None
        app.state.settings = resolved_settings

        if health_checker is not None:
            app.state.health_checker = health_checker
            app.state.engine = None
            app.state.session_factory = None
        else:
            engine = create_async_engine_from_settings(resolved_settings)
            app.state.engine = engine
            app.state.session_factory = create_session_factory(engine)
            app.state.health_checker = SqlAlchemyHealthChecker(
                engine,
                timeout_seconds=resolved_settings.db_ready_check_timeout_seconds,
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
    )
    app.state.settings = resolved_settings
    if health_checker is not None:
        app.state.health_checker = health_checker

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
    return app
