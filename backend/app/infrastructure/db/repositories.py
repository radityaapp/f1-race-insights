"""Idempotent PostgreSQL/TimescaleDB repository implementing `RaceRepository`."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import Table, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from app.core.exceptions import DatabaseError, IngestionAlreadyRunningError
from app.core.logging import get_logger
from app.domain.models import (
    CarDataPoint,
    Driver,
    IngestionRun,
    IngestionStatus,
    Lap,
    PitStop,
    RaceControlEvent,
    SessionCoverageCounts,
    SessionInfo,
    Stint,
    WeatherSample,
)
from app.infrastructure.db.base import Base
from app.infrastructure.db.mappers import (
    car_data_to_domain,
    car_data_to_row,
    compute_safe_batch_size,
    deduplicate_rows,
    driver_to_domain,
    driver_to_row,
    ensure_utc,
    ingestion_run_to_domain,
    iter_batches,
    lap_to_domain,
    lap_to_row,
    pit_stop_to_domain,
    pit_stop_to_row,
    race_control_to_domain,
    race_control_to_row,
    session_to_domain,
    session_to_row,
    stint_to_domain,
    stint_to_row,
    weather_to_domain,
    weather_to_row,
)
from app.infrastructure.db.models import (
    CarDataModel,
    DriverModel,
    IngestionRunModel,
    LapModel,
    PitStopModel,
    RaceControlModel,
    SessionModel,
    StintModel,
    WeatherModel,
)

logger = get_logger(__name__)


def _is_active_session_conflict(exc: IntegrityError) -> bool:
    orig_msg = str(exc.orig) if exc.orig is not None else str(exc)
    return "uq_ingestion_runs_active_session" in orig_msg


class PostgresRaceRepository:
    """Async PostgreSQL/TimescaleDB repository with batch idempotent UPSERTs."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        upsert_batch_size: int = 1000,
    ) -> None:
        self._session_factory = session_factory
        self._upsert_batch_size = max(1, upsert_batch_size)

    async def _batch_upsert(
        self,
        model_cls: type[Base],
        rows: Sequence[dict[str, object]],
        *,
        conflict_keys: tuple[str, ...],
        preserve_non_null_columns: frozenset[str] = frozenset(),
    ) -> int:
        if not rows:
            return 0

        deduped_rows, dropped = deduplicate_rows(rows, conflict_keys)
        if not deduped_rows:
            return 0

        table = cast(Table, model_cls.__table__)
        column_count = len(deduped_rows[0])
        batch_size = compute_safe_batch_size(
            column_count,
            configured_batch_size=self._upsert_batch_size,
        )

        conflict_key_set = set(conflict_keys)
        batches_executed = 0

        try:
            async with self._session_factory() as db_session, db_session.begin():
                for batch in iter_batches(deduped_rows, batch_size):
                    stmt = pg_insert(table).values(list(batch))
                    update_map: dict[str, ColumnElement[Any]] = {}
                    for col_name in batch[0]:
                        if col_name in conflict_key_set:
                            continue
                        if col_name in preserve_non_null_columns:
                            update_map[col_name] = func.coalesce(
                                stmt.excluded[col_name],
                                table.c[col_name],
                            )
                        else:
                            update_map[col_name] = stmt.excluded[col_name]
                    if "ingested_at" in table.c:
                        update_map["ingested_at"] = func.now()

                    upsert_stmt = stmt.on_conflict_do_update(
                        index_elements=list(conflict_keys),
                        set_=update_map,
                    )
                    await db_session.execute(upsert_stmt)
                    batches_executed += 1
        except SQLAlchemyError as exc:
            logger.error(
                "db_batch_upsert_failed",
                table=table.name,
                rows_attempted=len(deduped_rows),
                error_type=type(exc).__name__,
                exc_info=exc,
            )
            msg = f"Failed to upsert rows into '{table.name}'."
            raise DatabaseError(msg, details={"table": table.name}) from exc

        logger.info(
            "db_batch_upserted",
            table=table.name,
            rows_upserted=len(deduped_rows),
            batches=batches_executed,
            deduplicated_dropped=dropped,
        )
        return len(deduped_rows)

    # =========================================================================
    # Reads
    # =========================================================================

    async def get_session(self, session_key: int) -> SessionInfo | None:
        try:
            async with self._session_factory() as db_session:
                row = await db_session.get(SessionModel, session_key)
                return session_to_domain(row) if row is not None else None
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_session", exc_info=exc)
            raise DatabaseError("Failed to query session.") from exc

    async def get_session_coverage(self, session_key: int) -> SessionCoverageCounts:
        try:
            async with self._session_factory() as db_session:
                drivers_total = await db_session.scalar(
                    select(func.count())
                    .select_from(DriverModel)
                    .where(DriverModel.session_key == session_key)
                )
                drivers_tracked = await db_session.scalar(
                    select(func.count())
                    .select_from(DriverModel)
                    .where(
                        DriverModel.session_key == session_key,
                        DriverModel.is_tracked.is_(True),
                    )
                )
                laps_count = await db_session.scalar(
                    select(func.count())
                    .select_from(LapModel)
                    .where(LapModel.session_key == session_key)
                )
                stints_count = await db_session.scalar(
                    select(func.count())
                    .select_from(StintModel)
                    .where(StintModel.session_key == session_key)
                )
                pits_count = await db_session.scalar(
                    select(func.count())
                    .select_from(PitStopModel)
                    .where(PitStopModel.session_key == session_key)
                )
                car_data_count = await db_session.scalar(
                    select(func.count())
                    .select_from(CarDataModel)
                    .where(CarDataModel.session_key == session_key)
                )
                rc_count = await db_session.scalar(
                    select(func.count())
                    .select_from(RaceControlModel)
                    .where(RaceControlModel.session_key == session_key)
                )
                weather_count = await db_session.scalar(
                    select(func.count())
                    .select_from(WeatherModel)
                    .where(WeatherModel.session_key == session_key)
                )
                return SessionCoverageCounts(
                    drivers_total=int(drivers_total or 0),
                    drivers_tracked=int(drivers_tracked or 0),
                    laps=int(laps_count or 0),
                    stints=int(stints_count or 0),
                    pit_stops=int(pits_count or 0),
                    car_data=int(car_data_count or 0),
                    race_control=int(rc_count or 0),
                    weather=int(weather_count or 0),
                )
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_session_coverage", exc_info=exc)
            raise DatabaseError("Failed to query session coverage counts.") from exc

    async def list_sessions(
        self,
        *,
        year: int | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[SessionInfo]:
        try:
            async with self._session_factory() as db_session:
                stmt = select(SessionModel).order_by(SessionModel.date_start.desc())
                if year is not None:
                    stmt = stmt.where(SessionModel.year == year)
                stmt = stmt.limit(limit).offset(offset)
                result = await db_session.scalars(stmt)
                return [session_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="list_sessions", exc_info=exc)
            raise DatabaseError("Failed to list sessions.") from exc

    async def get_drivers(
        self,
        session_key: int,
        *,
        tracked_only: bool = False,
    ) -> list[Driver]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(DriverModel)
                    .where(DriverModel.session_key == session_key)
                    .order_by(DriverModel.driver_number.asc())
                )
                if tracked_only:
                    stmt = stmt.where(DriverModel.is_tracked.is_(True))
                result = await db_session.scalars(stmt)
                return [driver_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_drivers", exc_info=exc)
            raise DatabaseError("Failed to query drivers.") from exc

    async def get_lap(
        self,
        session_key: int,
        driver_number: int,
        lap_number: int,
    ) -> Lap | None:
        try:
            async with self._session_factory() as db_session:
                row = await db_session.get(LapModel, (session_key, driver_number, lap_number))
                return lap_to_domain(row) if row is not None else None
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_lap", exc_info=exc)
            raise DatabaseError("Failed to query lap.") from exc

    async def get_laps(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[Lap]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(LapModel)
                    .where(LapModel.session_key == session_key)
                    .order_by(LapModel.driver_number.asc(), LapModel.lap_number.asc())
                )
                if driver_numbers is not None:
                    stmt = stmt.where(LapModel.driver_number.in_(list(driver_numbers)))
                result = await db_session.scalars(stmt)
                return [lap_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_laps", exc_info=exc)
            raise DatabaseError("Failed to query laps.") from exc

    async def get_stints(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[Stint]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(StintModel)
                    .where(StintModel.session_key == session_key)
                    .order_by(StintModel.driver_number.asc(), StintModel.stint_number.asc())
                )
                if driver_numbers is not None:
                    stmt = stmt.where(StintModel.driver_number.in_(list(driver_numbers)))
                result = await db_session.scalars(stmt)
                return [stint_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_stints", exc_info=exc)
            raise DatabaseError("Failed to query stints.") from exc

    async def get_pit_stops(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[PitStop]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(PitStopModel)
                    .where(PitStopModel.session_key == session_key)
                    .order_by(PitStopModel.driver_number.asc(), PitStopModel.lap_number.asc())
                )
                if driver_numbers is not None:
                    stmt = stmt.where(PitStopModel.driver_number.in_(list(driver_numbers)))
                result = await db_session.scalars(stmt)
                return [pit_stop_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_pit_stops", exc_info=exc)
            raise DatabaseError("Failed to query pit stops.") from exc

    async def get_race_control(
        self,
        session_key: int,
        *,
        category: str | None = None,
        flag: str | None = None,
        lap_start: int | None = None,
        lap_end: int | None = None,
    ) -> list[RaceControlEvent]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(RaceControlModel)
                    .where(RaceControlModel.session_key == session_key)
                    .order_by(RaceControlModel.recorded_at.asc(), RaceControlModel.event_hash.asc())
                )
                if category is not None:
                    stmt = stmt.where(func.lower(RaceControlModel.category) == category.lower())
                if flag is not None:
                    stmt = stmt.where(func.lower(RaceControlModel.flag) == flag.lower())
                if lap_start is not None:
                    stmt = stmt.where(RaceControlModel.lap_number >= lap_start)
                if lap_end is not None:
                    stmt = stmt.where(RaceControlModel.lap_number <= lap_end)
                result = await db_session.scalars(stmt)
                return [race_control_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_race_control", exc_info=exc)
            raise DatabaseError("Failed to query race control events.") from exc

    async def get_weather(self, session_key: int) -> list[WeatherSample]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(WeatherModel)
                    .where(WeatherModel.session_key == session_key)
                    .order_by(WeatherModel.recorded_at.asc())
                )
                result = await db_session.scalars(stmt)
                return [weather_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_weather", exc_info=exc)
            raise DatabaseError("Failed to query weather observations.") from exc

    async def get_car_data_window(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
    ) -> list[CarDataPoint]:
        try:
            async with self._session_factory() as db_session:
                stmt = (
                    select(CarDataModel)
                    .where(
                        CarDataModel.session_key == session_key,
                        CarDataModel.driver_number == driver_number,
                        CarDataModel.recorded_at >= ensure_utc(start_at),
                        CarDataModel.recorded_at <= ensure_utc(end_at),
                    )
                    .order_by(CarDataModel.recorded_at.asc())
                )
                result = await db_session.scalars(stmt)
                return [car_data_to_domain(row) for row in result.all()]
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_car_data_window", exc_info=exc)
            raise DatabaseError("Failed to query car telemetry window.") from exc

    async def get_ingestion_run(self, run_id: UUID) -> IngestionRun | None:
        try:
            async with self._session_factory() as db_session:
                row = await db_session.get(IngestionRunModel, run_id)
                return ingestion_run_to_domain(row) if row is not None else None
        except SQLAlchemyError as exc:
            logger.error("db_read_failed", operation="get_ingestion_run", exc_info=exc)
            raise DatabaseError("Failed to query ingestion run.") from exc

    # =========================================================================
    # Idempotent UPSERT Writes
    # =========================================================================

    async def upsert_session(self, session: SessionInfo) -> int:
        return await self._batch_upsert(
            SessionModel,
            [session_to_row(session)],
            conflict_keys=("session_key",),
            preserve_non_null_columns=frozenset({"total_laps"}),
        )

    async def update_session_total_laps(self, session_key: int, total_laps: int) -> None:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                await db_session.execute(
                    update(SessionModel)
                    .where(SessionModel.session_key == session_key)
                    .values(total_laps=total_laps, ingested_at=func.now())
                )
        except SQLAlchemyError as exc:
            logger.error("db_update_failed", operation="update_session_total_laps", exc_info=exc)
            raise DatabaseError("Failed to update session total_laps.") from exc

    async def upsert_drivers(self, drivers: Sequence[Driver]) -> int:
        return await self._batch_upsert(
            DriverModel,
            [driver_to_row(d) for d in drivers],
            conflict_keys=("session_key", "driver_number"),
        )

    async def upsert_laps(self, laps: Sequence[Lap]) -> int:
        return await self._batch_upsert(
            LapModel,
            [lap_to_row(lap) for lap in laps],
            conflict_keys=("session_key", "driver_number", "lap_number"),
        )

    async def upsert_stints(self, stints: Sequence[Stint]) -> int:
        return await self._batch_upsert(
            StintModel,
            [stint_to_row(stint) for stint in stints],
            conflict_keys=("session_key", "driver_number", "stint_number"),
        )

    async def upsert_pit_stops(self, pit_stops: Sequence[PitStop]) -> int:
        return await self._batch_upsert(
            PitStopModel,
            [pit_stop_to_row(stop) for stop in pit_stops],
            conflict_keys=("session_key", "driver_number", "lap_number"),
        )

    async def upsert_car_data(self, samples: Sequence[CarDataPoint]) -> int:
        return await self._batch_upsert(
            CarDataModel,
            [car_data_to_row(point) for point in samples],
            conflict_keys=("session_key", "driver_number", "recorded_at"),
        )

    async def upsert_race_control(self, events: Sequence[RaceControlEvent]) -> int:
        return await self._batch_upsert(
            RaceControlModel,
            [race_control_to_row(event) for event in events],
            conflict_keys=("session_key", "event_hash"),
        )

    async def upsert_weather(self, samples: Sequence[WeatherSample]) -> int:
        return await self._batch_upsert(
            WeatherModel,
            [weather_to_row(sample) for sample in samples],
            conflict_keys=("session_key", "recorded_at"),
        )

    # =========================================================================
    # Ingestion Run Lifecycle
    # =========================================================================

    async def create_ingestion_run(
        self,
        *,
        run_id: UUID,
        target_drivers: Sequence[str],
        include_car_data: bool,
        session_key: int | None = None,
        requested_year: int | None = None,
        requested_country: str | None = None,
        requested_session_name: str | None = None,
    ) -> IngestionRun:
        now = datetime.now(tz=UTC)
        model = IngestionRunModel(
            id=run_id,
            session_key=session_key,
            requested_year=requested_year,
            requested_country=requested_country,
            requested_session_name=requested_session_name,
            target_drivers=list(target_drivers),
            include_car_data=include_car_data,
            status=IngestionStatus.QUEUED.value,
            created_at=now,
            row_counts={},
            retry_count=0,
            rate_limit_wait_ms=0,
        )
        try:
            async with self._session_factory() as db_session, db_session.begin():
                if session_key is not None:
                    existing_session = await db_session.get(SessionModel, session_key)
                    if existing_session is None:
                        # Session not ingested yet; keep session_key unbound until upserted
                        # so FK constraint is respected, while still checking active conflict.
                        model.session_key = None
                db_session.add(model)
                await db_session.flush()
                return ingestion_run_to_domain(model)
        except IntegrityError as exc:
            if _is_active_session_conflict(exc):
                raise IngestionAlreadyRunningError(
                    "An ingestion run is already queued or running for this session.",
                    details={"session_key": session_key},
                ) from exc
            logger.error("db_create_run_integrity_error", exc_info=exc)
            raise DatabaseError("Failed to create ingestion run record.") from exc
        except SQLAlchemyError as exc:
            logger.error("db_create_run_failed", exc_info=exc)
            raise DatabaseError("Failed to create ingestion run record.") from exc

    async def mark_ingestion_run_running(
        self,
        run_id: UUID,
        *,
        started_at: datetime,
    ) -> None:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                await db_session.execute(
                    update(IngestionRunModel)
                    .where(IngestionRunModel.id == run_id)
                    .values(
                        status=IngestionStatus.RUNNING.value,
                        started_at=ensure_utc(started_at),
                    )
                )
        except SQLAlchemyError as exc:
            logger.error("db_update_run_failed", operation="mark_running", exc_info=exc)
            raise DatabaseError("Failed to mark ingestion run as running.") from exc

    async def bind_ingestion_run_session(
        self,
        run_id: UUID,
        *,
        session_key: int,
    ) -> None:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                await db_session.execute(
                    update(IngestionRunModel)
                    .where(IngestionRunModel.id == run_id)
                    .values(session_key=session_key)
                )
        except IntegrityError as exc:
            if _is_active_session_conflict(exc):
                raise IngestionAlreadyRunningError(
                    "Another ingestion run is already active for this session.",
                    details={"session_key": session_key, "run_id": str(run_id)},
                ) from exc
            logger.error("db_bind_run_integrity_error", exc_info=exc)
            raise DatabaseError("Failed to bind session_key to ingestion run.") from exc
        except SQLAlchemyError as exc:
            logger.error("db_bind_run_failed", exc_info=exc)
            raise DatabaseError("Failed to bind session_key to ingestion run.") from exc

    async def complete_ingestion_run(
        self,
        run_id: UUID,
        *,
        finished_at: datetime,
        duration_ms: int,
        row_counts: Mapping[str, int],
        retry_count: int,
        rate_limit_wait_ms: int,
    ) -> None:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                await db_session.execute(
                    update(IngestionRunModel)
                    .where(IngestionRunModel.id == run_id)
                    .values(
                        status=IngestionStatus.SUCCEEDED.value,
                        finished_at=ensure_utc(finished_at),
                        duration_ms=duration_ms,
                        row_counts=dict(row_counts),
                        retry_count=retry_count,
                        rate_limit_wait_ms=rate_limit_wait_ms,
                        error_code=None,
                        error_message=None,
                    )
                )
        except SQLAlchemyError as exc:
            logger.error("db_complete_run_failed", exc_info=exc)
            raise DatabaseError("Failed to mark ingestion run as succeeded.") from exc

    async def fail_ingestion_run(
        self,
        run_id: UUID,
        *,
        finished_at: datetime,
        duration_ms: int | None,
        row_counts: Mapping[str, int],
        retry_count: int,
        rate_limit_wait_ms: int,
        error_code: str,
        error_message: str,
    ) -> None:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                await db_session.execute(
                    update(IngestionRunModel)
                    .where(IngestionRunModel.id == run_id)
                    .values(
                        status=IngestionStatus.FAILED.value,
                        finished_at=ensure_utc(finished_at),
                        duration_ms=duration_ms,
                        row_counts=dict(row_counts),
                        retry_count=retry_count,
                        rate_limit_wait_ms=rate_limit_wait_ms,
                        error_code=error_code,
                        error_message=error_message,
                    )
                )
        except SQLAlchemyError as exc:
            logger.error("db_fail_run_failed", exc_info=exc)
            raise DatabaseError("Failed to mark ingestion run as failed.") from exc

    async def mark_stale_runs_failed(
        self,
        *,
        finished_at: datetime,
        error_code: str,
        error_message: str,
    ) -> int:
        try:
            async with self._session_factory() as db_session, db_session.begin():
                result = await db_session.execute(
                    update(IngestionRunModel)
                    .where(
                        IngestionRunModel.status.in_(
                            [IngestionStatus.QUEUED.value, IngestionStatus.RUNNING.value]
                        )
                    )
                    .values(
                        status=IngestionStatus.FAILED.value,
                        finished_at=ensure_utc(finished_at),
                        error_code=error_code,
                        error_message=error_message,
                    )
                    .returning(IngestionRunModel.id)
                )
                return len(result.all())
        except SQLAlchemyError as exc:
            logger.error("db_mark_stale_runs_failed", exc_info=exc)
            raise DatabaseError("Failed to mark stale ingestion runs as failed.") from exc
