"""FastAPI dependency injection providers (wiring layer)."""

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import cast

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.domain.ports import DatabaseHealthChecker, RaceRepository, TelemetryProvider

ProviderContextFactory = Callable[[], AbstractAsyncContextManager[TelemetryProvider]]
RepositoryFactory = Callable[[], RaceRepository]


def get_app_settings(request: Request) -> Settings:
    """Return the validated Settings instance bound to application state."""
    return cast(Settings, request.app.state.settings)


def get_db_health_checker(request: Request) -> DatabaseHealthChecker:
    """Return the DatabaseHealthChecker bound to application state."""
    return cast(DatabaseHealthChecker, request.app.state.health_checker)


def get_db_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    """Return the async SQLAlchemy session factory bound to application state."""
    return cast(async_sessionmaker[AsyncSession], request.app.state.session_factory)


def get_repository_factory(request: Request) -> RepositoryFactory:
    """Return a factory creating fresh RaceRepository instances backed by the async pool."""
    return cast(RepositoryFactory, request.app.state.repository_factory)


def get_provider_context_factory(request: Request) -> ProviderContextFactory:
    """Return a factory opening an async TelemetryProvider context (e.g. OpenF1Client)."""
    return cast(ProviderContextFactory, request.app.state.provider_context_factory)
