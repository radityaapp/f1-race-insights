"""Alembic async migration environment for f1-race-insights."""

import asyncio
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import MetaData, pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy.schema import SchemaItem

from app.core.config import get_settings
from app.infrastructure.db.base import Base
from app.infrastructure.db.models import ALL_MODELS

# Ensure all ORM tables are registered on Base.metadata for autogenerate.
_REGISTERED_MODELS = ALL_MODELS

# Indexes created automatically by TimescaleDB's `create_hypertable()`.
_TIMESCALE_MANAGED_INDEXES: frozenset[str] = frozenset({"car_data_recorded_at_idx"})


def _include_object(
    _obj: SchemaItem,
    name: str | None,
    type_: str,
    reflected: bool,
    _compare_to: SchemaItem | None,
) -> bool:
    """Exclude TimescaleDB auto-managed hypertable indexes from autogenerate diffs."""
    return not (type_ == "index" and reflected and name in _TIMESCALE_MANAGED_INDEXES)


# Alembic Config object providing access to values within alembic.ini.
config = context.config

# Configure Python logging from alembic.ini if provided.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata: MetaData = Base.metadata


def get_database_url() -> str:
    """Resolve the async database URL from env or validated pydantic-settings."""
    env_url = os.environ.get("DATABASE_URL")
    if env_url:
        return env_url
    ini_url = config.get_main_option("sqlalchemy.url")
    if ini_url:
        return ini_url
    return get_settings().database_url_str


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    context.configure(
        url=get_database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
        compare_server_default=True,
        include_object=_include_object,
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    """Execute migrations synchronously within an async connection callback."""
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        compare_server_default=True,
        include_object=_include_object,
    )

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    """Create an async engine and run migrations inside a transaction."""
    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = get_database_url()

    connectable = async_engine_from_config(
        configuration,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    try:
        async with connectable.connect() as connection:
            await connection.run_sync(do_run_migrations)
    finally:
        await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
