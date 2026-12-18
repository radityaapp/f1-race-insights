"""Use-case orchestration for resilient, idempotent OpenF1 session ingestion."""

from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from time import monotonic
from uuid import UUID, uuid4

from app.core.exceptions import (
    AppError,
    DriverNotFoundError,
    IngestionRunNotFoundError,
    InvalidAnalyticsInputError,
)
from app.core.logging import bind_log_context, clear_log_context, get_logger
from app.domain.models import Driver, IngestionRun, Lap, SessionInfo
from app.domain.ports import RaceRepository, TelemetryProvider

logger = get_logger(__name__)

_CAR_DATA_PRE_BUFFER = timedelta(minutes=2)
_CAR_DATA_POST_BUFFER = timedelta(minutes=5)
_CAR_DATA_FALLBACK_DURATION = timedelta(hours=3)


@dataclass(frozen=True, slots=True)
class IngestionRequest:
    """Validated parameters for triggering a session ingestion."""

    session_key: int | None = None
    year: int | None = None
    country_name: str | None = None
    session_name: str | None = None
    target_drivers: tuple[str, ...] = ()
    include_car_data: bool = True


def _normalize_driver_acronyms(
    requested: tuple[str, ...],
    defaults: tuple[str, ...],
) -> tuple[str, ...]:
    source = requested if requested else defaults
    normalized = tuple(dict.fromkeys(code.strip().upper() for code in source if code.strip()))
    if not normalized:
        msg = "At least one target driver acronym must be specified."
        raise InvalidAnalyticsInputError(msg)
    return normalized


def _resolve_car_data_window(
    session: SessionInfo,
    laps: list[Lap],
) -> tuple[datetime, datetime]:
    start_at = session.date_start - _CAR_DATA_PRE_BUFFER
    if session.date_end is not None and session.date_end > session.date_start:
        return start_at, session.date_end + _CAR_DATA_POST_BUFFER

    latest_lap_end: datetime | None = None
    for lap in laps:
        if lap.date_start is None:
            continue
        candidate = lap.date_start
        if lap.lap_duration_s is not None and lap.lap_duration_s > 0:
            candidate = lap.date_start + timedelta(seconds=lap.lap_duration_s)
        if latest_lap_end is None or candidate > latest_lap_end:
            latest_lap_end = candidate

    if latest_lap_end is not None and latest_lap_end > session.date_start:
        return start_at, latest_lap_end + _CAR_DATA_POST_BUFFER

    return start_at, session.date_start + _CAR_DATA_FALLBACK_DURATION


class IngestionService:
    """Orchestrates OpenF1 ingestion through pure domain ports."""

    def __init__(
        self,
        *,
        provider: TelemetryProvider,
        repository: RaceRepository,
        default_target_drivers: tuple[str, ...],
        car_data_chunk_minutes: int = 15,
    ) -> None:
        self._provider = provider
        self._repository = repository
        self._default_target_drivers = default_target_drivers
        self._car_data_chunk_minutes = car_data_chunk_minutes

    async def queue_run(self, request: IngestionRequest) -> IngestionRun:
        """Create a queued `ingestion_runs` record before asynchronous or CLI execution."""
        if request.session_key is None and not (
            request.year is not None and request.country_name and request.session_name
        ):
            msg = (
                "Provide either 'session_key' or all of 'year', 'country_name', and 'session_name'."
            )
            raise InvalidAnalyticsInputError(msg)

        target_drivers = _normalize_driver_acronyms(
            request.target_drivers,
            self._default_target_drivers,
        )
        run_id = uuid4()
        run = await self._repository.create_ingestion_run(
            run_id=run_id,
            target_drivers=target_drivers,
            include_car_data=request.include_car_data,
            session_key=request.session_key,
            requested_year=request.year,
            requested_country=request.country_name,
            requested_session_name=request.session_name,
        )
        logger.info(
            "ingestion_run_queued",
            run_id=str(run.id),
            session_key=run.session_key,
            requested_year=request.year,
            requested_country=request.country_name,
            requested_session_name=request.session_name,
            target_drivers=list(target_drivers),
            include_car_data=request.include_car_data,
        )
        return run

    async def execute_run(self, run_id: UUID, request: IngestionRequest) -> IngestionRun:
        """Execute a queued ingestion run end-to-end and persist audit metrics."""
        target_drivers = _normalize_driver_acronyms(
            request.target_drivers,
            self._default_target_drivers,
        )
        target_set = set(target_drivers)

        started_at = datetime.now(tz=UTC)
        started_mono = monotonic()
        row_counts: dict[str, int] = {
            "sessions": 0,
            "drivers": 0,
            "race_control": 0,
            "weather": 0,
            "laps": 0,
            "stints": 0,
            "pit_stops": 0,
            "car_data": 0,
        }

        bind_log_context(run_id=str(run_id))
        self._provider.reset_metrics()

        try:
            await self._repository.mark_ingestion_run_running(run_id, started_at=started_at)
            logger.info(
                "ingestion_started",
                requested_session_key=request.session_key,
                requested_year=request.year,
                requested_country=request.country_name,
                requested_session_name=request.session_name,
                target_drivers=list(target_drivers),
                include_car_data=request.include_car_data,
            )

            session = await self._provider.resolve_session(
                session_key=request.session_key,
                year=request.year,
                country_name=request.country_name,
                session_name=request.session_name,
            )
            bind_log_context(session_key=session.session_key)

            row_counts["sessions"] += await self._repository.upsert_session(session)
            await self._repository.bind_ingestion_run_session(
                run_id,
                session_key=session.session_key,
            )

            raw_drivers = await self._provider.fetch_drivers(session.session_key)
            marked_drivers: list[Driver] = []
            tracked_drivers: list[Driver] = []
            found_acronyms: set[str] = set()

            for driver in raw_drivers:
                acronym = driver.name_acronym.upper()
                is_tracked = acronym in target_set
                marked = replace(driver, name_acronym=acronym, is_tracked=is_tracked)
                marked_drivers.append(marked)
                if is_tracked:
                    tracked_drivers.append(marked)
                    found_acronyms.add(acronym)

            missing_acronyms = sorted(target_set - found_acronyms)
            if missing_acronyms:
                logger.warning(
                    "ingestion_target_drivers_missing",
                    missing_acronyms=missing_acronyms,
                    resolved_count=len(tracked_drivers),
                )
            if not tracked_drivers:
                raise DriverNotFoundError(
                    "None of the requested target drivers were found in /v1/drivers.",
                    details={
                        "session_key": session.session_key,
                        "requested_drivers": list(target_drivers),
                    },
                )

            logger.info(
                "ingestion_drivers_resolved",
                total_session_drivers=len(marked_drivers),
                tracked_drivers={d.name_acronym: d.driver_number for d in tracked_drivers},
            )

            row_counts["drivers"] += await self._repository.upsert_drivers(marked_drivers)

            # Full-session context tables (all cars / track events)
            race_control_events = await self._provider.fetch_race_control(session.session_key)
            row_counts["race_control"] += await self._repository.upsert_race_control(
                race_control_events
            )

            weather_samples = await self._provider.fetch_weather(session.session_key)
            row_counts["weather"] += await self._repository.upsert_weather(weather_samples)

            # Tracked-driver per-car tables
            max_lap_number = 0
            all_tracked_laps: list[Lap] = []

            for driver in tracked_drivers:
                driver_laps = await self._provider.fetch_laps(
                    session.session_key,
                    driver.driver_number,
                )
                row_counts["laps"] += await self._repository.upsert_laps(driver_laps)
                all_tracked_laps.extend(driver_laps)
                for lap in driver_laps:
                    max_lap_number = max(max_lap_number, lap.lap_number)

                driver_stints = await self._provider.fetch_stints(
                    session.session_key,
                    driver.driver_number,
                )
                row_counts["stints"] += await self._repository.upsert_stints(driver_stints)

                driver_pits = await self._provider.fetch_pit_stops(
                    session.session_key,
                    driver.driver_number,
                )
                row_counts["pit_stops"] += await self._repository.upsert_pit_stops(driver_pits)

            if max_lap_number > 0:
                await self._repository.update_session_total_laps(
                    session.session_key,
                    max_lap_number,
                )

            if request.include_car_data:
                car_start, car_end = _resolve_car_data_window(session, all_tracked_laps)
                for driver in tracked_drivers:
                    async for chunk in self._provider.iter_car_data_chunks(
                        session.session_key,
                        driver.driver_number,
                        car_start,
                        car_end,
                        chunk_minutes=self._car_data_chunk_minutes,
                    ):
                        row_counts["car_data"] += await self._repository.upsert_car_data(chunk)

            finished_at = datetime.now(tz=UTC)
            duration_ms = round((monotonic() - started_mono) * 1000.0)
            metrics = self._provider.get_metrics()

            await self._repository.complete_ingestion_run(
                run_id,
                finished_at=finished_at,
                duration_ms=duration_ms,
                row_counts=row_counts,
                retry_count=metrics.retry_count,
                rate_limit_wait_ms=metrics.rate_limit_wait_ms,
            )
            logger.info(
                "ingestion_completed",
                status="succeeded",
                duration_ms=duration_ms,
                rows_upserted=row_counts,
                retry_count=metrics.retry_count,
                rate_limit_wait_ms=metrics.rate_limit_wait_ms,
            )
            completed = await self._repository.get_ingestion_run(run_id)
            if completed is None:
                raise IngestionRunNotFoundError(
                    f"Ingestion run {run_id} disappeared after completion.",
                    details={"run_id": str(run_id)},
                )
            return completed

        except AppError as exc:
            finished_at = datetime.now(tz=UTC)
            duration_ms = round((monotonic() - started_mono) * 1000.0)
            metrics = self._provider.get_metrics()
            await self._safe_mark_failed(
                run_id=run_id,
                finished_at=finished_at,
                duration_ms=duration_ms,
                row_counts=row_counts,
                retry_count=metrics.retry_count,
                rate_limit_wait_ms=metrics.rate_limit_wait_ms,
                error_code=exc.code,
                error_message=exc.message,
            )
            logger.error(
                "ingestion_failed",
                status="failed",
                error_code=exc.code,
                duration_ms=duration_ms,
                rows_upserted=row_counts,
                retry_count=metrics.retry_count,
                rate_limit_wait_ms=metrics.rate_limit_wait_ms,
                exc_info=exc,
            )
            raise
        except Exception as exc:
            finished_at = datetime.now(tz=UTC)
            duration_ms = round((monotonic() - started_mono) * 1000.0)
            metrics = self._provider.get_metrics()
            await self._safe_mark_failed(
                run_id=run_id,
                finished_at=finished_at,
                duration_ms=duration_ms,
                row_counts=row_counts,
                retry_count=metrics.retry_count,
                rate_limit_wait_ms=metrics.rate_limit_wait_ms,
                error_code="INTERNAL_SERVER_ERROR",
                error_message=f"Unexpected {type(exc).__name__} during ingestion.",
            )
            logger.error(
                "ingestion_failed_unexpected",
                status="failed",
                error_type=type(exc).__name__,
                duration_ms=duration_ms,
                rows_upserted=row_counts,
                exc_info=exc,
            )
            raise
        finally:
            clear_log_context()

    async def _safe_mark_failed(
        self,
        *,
        run_id: UUID,
        finished_at: datetime,
        duration_ms: int,
        row_counts: dict[str, int],
        retry_count: int,
        rate_limit_wait_ms: int,
        error_code: str,
        error_message: str,
    ) -> None:
        try:
            await self._repository.fail_ingestion_run(
                run_id,
                finished_at=finished_at,
                duration_ms=duration_ms,
                row_counts=row_counts,
                retry_count=retry_count,
                rate_limit_wait_ms=rate_limit_wait_ms,
                error_code=error_code,
                error_message=error_message,
            )
        except AppError as db_exc:
            logger.error(
                "ingestion_fail_status_update_error",
                run_id=str(run_id),
                error_code=db_exc.code,
                exc_info=db_exc,
            )

    async def run_sync(self, request: IngestionRequest) -> IngestionRun:
        """Queue and immediately execute an ingestion run (primary CLI workflow)."""
        queued = await self.queue_run(request)
        return await self.execute_run(queued.id, request)

    async def get_run(self, run_id: UUID) -> IngestionRun:
        """Fetch an ingestion run by ID or raise `IngestionRunNotFoundError`."""
        run = await self._repository.get_ingestion_run(run_id)
        if run is None:
            raise IngestionRunNotFoundError(
                f"Ingestion run {run_id} was not found.",
                details={"run_id": str(run_id)},
            )
        return run
