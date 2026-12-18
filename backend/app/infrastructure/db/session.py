"""Async SQLAlchemy engine, session factory, and database readiness checker."""

import asyncio

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import Settings
from app.core.logging import get_logger

logger = get_logger(__name__)


def create_async_engine_from_settings(settings: Settings) -> AsyncEngine:
    """Create a configured async SQLAlchemy engine using asyncpg."""
    return create_async_engine(
        settings.database_url_str,
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_timeout=settings.db_pool_timeout_seconds,
        pool_pre_ping=True,
        echo=settings.db_echo,
    )


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Create an async session factory bound to the given engine."""
    return async_sessionmaker(
        bind=engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )


class SqlAlchemyHealthChecker:
    """Readiness probe verifying database connectivity with an explicit timeout."""

    def __init__(self, engine: AsyncEngine, *, timeout_seconds: float) -> None:
        self._engine = engine
        self._timeout_seconds = timeout_seconds

    async def check_ready(self) -> bool:
        """Execute `SELECT 1` within the configured timeout and report readiness."""
        try:
            async with asyncio.timeout(self._timeout_seconds), self._engine.connect() as conn:
                await conn.execute(text("SELECT 1"))
        except (SQLAlchemyError, TimeoutError, OSError) as exc:
            logger.warning(
                "db_readiness_check_failed",
                error_type=type(exc).__name__,
                timeout_seconds=self._timeout_seconds,
            )
            return False
        return True
