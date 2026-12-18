"""Lightweight stdlib CLI composition root (`python -m app.cli ingest`)."""

import argparse
import asyncio
import sys
from collections.abc import Sequence

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.logging import configure_logging, get_logger
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.infrastructure.db.session import create_async_engine_from_settings, create_session_factory
from app.infrastructure.providers.openf1_client import OpenF1Client
from app.services.ingestion_service import IngestionRequest, IngestionService

logger = get_logger(__name__)


def build_parser() -> argparse.ArgumentParser:
    """Build the CLI argument parser for local operations."""
    parser = argparse.ArgumentParser(
        prog="python -m app.cli",
        description="f1-race-insights local operational CLI.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    ingest_parser = subparsers.add_parser(
        "ingest",
        help="Run an idempotent OpenF1 session ingestion directly into PostgreSQL/TimescaleDB.",
    )
    ingest_parser.add_argument(
        "--session-key",
        type=int,
        default=None,
        help="Explicit OpenF1 session_key (overrides --year/--country/--session).",
    )
    ingest_parser.add_argument(
        "--year",
        type=int,
        default=None,
        help="Season year (defaults to DEFAULT_SEASON_YEAR from configuration).",
    )
    ingest_parser.add_argument(
        "--country",
        type=str,
        default=None,
        help="OpenF1 country_name filter (defaults to DEFAULT_COUNTRY_NAME).",
    )
    ingest_parser.add_argument(
        "--session",
        type=str,
        default=None,
        help="OpenF1 session_name filter (defaults to DEFAULT_SESSION_NAME).",
    )
    ingest_parser.add_argument(
        "--drivers",
        type=str,
        default=None,
        help="Comma-separated driver acronyms (defaults to DEFAULT_TARGET_DRIVERS).",
    )
    ingest_parser.add_argument(
        "--no-car-data",
        action="store_true",
        help="Skip chunked /v1/car_data ingestion.",
    )

    return parser


def _parse_drivers_arg(raw: str | None, default: tuple[str, ...]) -> tuple[str, ...]:
    if raw is None:
        return default
    return tuple(dict.fromkeys(part.strip().upper() for part in raw.split(",") if part.strip()))


async def _run_ingest(args: argparse.Namespace) -> int:
    settings = get_settings()
    configure_logging(
        log_level=settings.log_level,
        log_format=settings.log_format,
        service_name=settings.app_name,
    )

    session_key: int | None = args.session_key
    if session_key is not None:
        year = args.year
        country = args.country
        session_name = args.session
    else:
        year = args.year if args.year is not None else settings.default_season_year
        country = args.country if args.country is not None else settings.default_country_name
        session_name = args.session if args.session is not None else settings.default_session_name

    target_drivers = _parse_drivers_arg(args.drivers, settings.default_target_drivers)
    request = IngestionRequest(
        session_key=session_key,
        year=year,
        country_name=country,
        session_name=session_name,
        target_drivers=target_drivers,
        include_car_data=not bool(args.no_car_data),
    )

    engine = create_async_engine_from_settings(settings)
    session_factory = create_session_factory(engine)
    repository = PostgresRaceRepository(
        session_factory,
        upsert_batch_size=settings.ingestion_upsert_batch_size,
    )

    try:
        async with OpenF1Client.from_settings(settings) as provider:
            service = IngestionService(
                provider=provider,
                repository=repository,
                default_target_drivers=settings.default_target_drivers,
                car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
            )
            run = await service.run_sync(request)
            logger.info(
                "cli_ingest_succeeded",
                run_id=str(run.id),
                session_key=run.session_key,
                duration_ms=run.duration_ms,
                rows_upserted=run.row_counts,
                retry_count=run.retry_count,
                rate_limit_wait_ms=run.rate_limit_wait_ms,
            )
            return 0
    except AppError as exc:
        logger.error("cli_ingest_failed", error_code=exc.code, message=exc.message)
        return 1
    finally:
        await engine.dispose()


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint returning a POSIX exit code."""
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    if args.command == "ingest":
        return asyncio.run(_run_ingest(args))
    return 2


if __name__ == "__main__":
    sys.exit(main())
