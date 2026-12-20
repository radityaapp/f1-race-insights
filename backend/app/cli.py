"""Lightweight stdlib CLI composition root (`python -m app.cli ingest|debrief|export-openapi`)."""

import argparse
import asyncio
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from app.api.schemas import RaceDebriefResponse
from app.core.config import Settings, get_settings
from app.core.exceptions import AppError
from app.core.logging import configure_logging, get_logger
from app.domain.analytics.telemetry_alignment import DEFAULT_YAS_MARINA_DISTANCE_M
from app.domain.models import AnalyticsConfig
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.infrastructure.db.session import create_async_engine_from_settings, create_session_factory
from app.infrastructure.providers.openf1_client import OpenF1Client
from app.main import export_openapi_schema
from app.services.debrief_service import DebriefService, render_debrief_markdown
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

    debrief_parser = subparsers.add_parser(
        "debrief",
        help="Generate an automatic race debrief draft (Markdown or JSON) from ingested data.",
    )
    debrief_parser.add_argument(
        "--session-key",
        type=int,
        required=True,
        help="Ingested OpenF1 session_key to generate the debrief for.",
    )
    debrief_parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help=(
            "Target file path (e.g. ../debriefs/2026/abu-dhabi-gp-2026.md). "
            "Prints to stdout if omitted."
        ),
    )
    debrief_parser.add_argument(
        "--format",
        dest="output_format",
        choices=("markdown", "json"),
        default="markdown",
        help="Output format: markdown (default) or json.",
    )
    debrief_parser.add_argument(
        "--drivers",
        type=str,
        default=None,
        help="Optional comma-separated driver acronyms or numbers (defaults to tracked drivers).",
    )
    debrief_parser.add_argument(
        "--top-anomalies",
        type=int,
        default=10,
        help="Maximum number of top pace anomalies to include (default: 10).",
    )
    debrief_parser.add_argument(
        "--compare-driver-a",
        type=str,
        default=None,
        help="Optional driver A acronym/number for sample telemetry comparison.",
    )
    debrief_parser.add_argument(
        "--compare-lap-a",
        type=int,
        default=None,
        help="Optional lap number for driver A telemetry comparison.",
    )
    debrief_parser.add_argument(
        "--compare-driver-b",
        type=str,
        default=None,
        help="Optional driver B acronym/number for sample telemetry comparison.",
    )
    debrief_parser.add_argument(
        "--compare-lap-b",
        type=int,
        default=None,
        help="Optional lap number for driver B telemetry comparison.",
    )
    debrief_parser.add_argument(
        "--compare-num-points",
        type=int,
        default=500,
        help="Uniform distance grid point count for sample telemetry comparison (default: 500).",
    )
    debrief_parser.add_argument(
        "--reference-distance-m",
        type=float,
        default=DEFAULT_YAS_MARINA_DISTANCE_M,
        help="Circuit reference lap distance in meters (default: 5281.0).",
    )

    openapi_parser = subparsers.add_parser(
        "export-openapi",
        help="Export the FastAPI OpenAPI schema JSON deterministically without DB connectivity.",
    )
    openapi_parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help=(
            "Target JSON file path (e.g. ../frontend/openapi.json). Prints to stdout if omitted."
        ),
    )

    return parser


def _parse_drivers_arg(raw: str | None, default: tuple[str, ...]) -> tuple[str, ...]:
    if raw is None:
        return default
    return tuple(dict.fromkeys(part.strip().upper() for part in raw.split(",") if part.strip()))


def _analytics_config_from_settings(settings: Settings) -> AnalyticsConfig:
    return AnalyticsConfig(
        fuel_effect_s_per_kg=settings.analytics_fuel_effect_seconds_per_kg,
        fuel_burn_kg_per_lap=settings.analytics_fuel_burn_kg_per_lap,
        ewma_alpha=settings.analytics_ewma_alpha,
        zscore_window=settings.analytics_zscore_window,
        min_window_samples=settings.analytics_min_window_samples,
        z_threshold=settings.analytics_zscore_threshold,
    )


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


def _write_output_file(output_path: Path, rendered: str) -> int:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(rendered, encoding="utf-8", newline="\n")
    return len(rendered.encode("utf-8"))


async def _run_debrief(args: argparse.Namespace) -> int:
    settings = get_settings()
    configure_logging(
        log_level=settings.log_level,
        log_format=settings.log_format,
        service_name=settings.app_name,
    )

    driver_filters: list[str] | None = None
    if args.drivers:
        driver_filters = [part.strip() for part in args.drivers.split(",") if part.strip()]

    engine = create_async_engine_from_settings(settings)
    session_factory = create_session_factory(engine)
    repository = PostgresRaceRepository(
        session_factory,
        upsert_batch_size=settings.ingestion_upsert_batch_size,
    )
    service = DebriefService(
        repository=repository,
        default_config=_analytics_config_from_settings(settings),
    )

    try:
        debrief = await service.generate_debrief(
            args.session_key,
            driver_filters=driver_filters,
            top_anomalies_limit=args.top_anomalies,
            compare_driver_a=args.compare_driver_a,
            compare_lap_a=args.compare_lap_a,
            compare_driver_b=args.compare_driver_b,
            compare_lap_b=args.compare_lap_b,
            compare_num_points=args.compare_num_points,
            reference_distance_m=args.reference_distance_m,
        )
        if args.output_format == "json":
            dto = RaceDebriefResponse.from_domain(debrief)
            rendered = json.dumps(dto.model_dump(mode="json"), indent=2, allow_nan=False) + "\n"
        else:
            rendered = render_debrief_markdown(debrief)

        output_path: Path | None = args.output
        if output_path is not None:
            bytes_written = await asyncio.to_thread(_write_output_file, output_path, rendered)
            logger.info(
                "cli_debrief_exported",
                session_key=args.session_key,
                output_format=args.output_format,
                output_path=str(output_path),
                bytes_written=bytes_written,
            )
        else:
            sys.stdout.write(rendered)
        return 0
    except AppError as exc:
        logger.error("cli_debrief_failed", error_code=exc.code, message=exc.message)
        return 1
    finally:
        await engine.dispose()


def _run_export_openapi(args: argparse.Namespace) -> int:
    schema = export_openapi_schema()
    rendered = json.dumps(schema, indent=2, sort_keys=True, allow_nan=False) + "\n"
    output_path: Path | None = args.output
    if output_path is not None:
        _write_output_file(output_path, rendered)
    else:
        sys.stdout.write(rendered)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint returning a POSIX exit code."""
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    if args.command == "ingest":
        return asyncio.run(_run_ingest(args))
    if args.command == "debrief":
        return asyncio.run(_run_debrief(args))
    if args.command == "export-openapi":
        return _run_export_openapi(args)
    return 2


if __name__ == "__main__":
    sys.exit(main())
