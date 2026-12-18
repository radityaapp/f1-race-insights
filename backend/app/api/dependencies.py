"""FastAPI dependency injection providers (wiring layer)."""

from typing import cast

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.domain.ports import DatabaseHealthChecker


def get_app_settings(request: Request) -> Settings:
    """Return the validated Settings instance bound to application state."""
    return cast(Settings, request.app.state.settings)


def get_db_health_checker(request: Request) -> DatabaseHealthChecker:
    """Return the DatabaseHealthChecker bound to application state."""
    return cast(DatabaseHealthChecker, request.app.state.health_checker)


def get_db_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    """Return the async SQLAlchemy session factory bound to application state."""
    return cast(async_sessionmaker[AsyncSession], request.app.state.session_factory)
