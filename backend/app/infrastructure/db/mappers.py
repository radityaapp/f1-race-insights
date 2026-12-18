"""Bidirectional mappers between SQLAlchemy ORM models and pure domain entities."""

from collections.abc import Iterator, Sequence
from datetime import UTC, datetime

from app.domain.models import (
    CarDataPoint,
    Driver,
    IngestionRun,
    IngestionStatus,
    Lap,
    PitStop,
    RaceControlEvent,
    SessionInfo,
    Stint,
    WeatherSample,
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

ASYNCPG_MAX_BIND_PARAMS = 32767


def ensure_utc(dt: datetime) -> datetime:
    """Normalize a datetime to timezone-aware UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def ensure_optional_utc(dt: datetime | None) -> datetime | None:
    """Normalize an optional datetime to timezone-aware UTC."""
    return ensure_utc(dt) if dt is not None else None


def compute_safe_batch_size(
    column_count: int,
    *,
    configured_batch_size: int = 1000,
    max_bind_params: int = ASYNCPG_MAX_BIND_PARAMS,
) -> int:
    """Compute a safe bulk-UPSERT row batch size under asyncpg's 32,767 bind-parameter cap."""
    safe_columns = max(1, column_count)
    param_limited = max(1, max_bind_params // safe_columns)
    return max(1, min(configured_batch_size, param_limited))


def deduplicate_rows(
    rows: Sequence[dict[str, object]],
    conflict_keys: tuple[str, ...],
) -> tuple[list[dict[str, object]], int]:
    """Deduplicate rows in-memory by composite key (last-write-wins).

    PostgreSQL rejects `INSERT ... ON CONFLICT DO UPDATE` if two rows in the same
    statement share the same conflict key (`CardinalityViolationError`).
    """
    deduped: dict[tuple[object, ...], dict[str, object]] = {}
    for row in rows:
        key = tuple(row[col] for col in conflict_keys)
        deduped[key] = row
    dropped = len(rows) - len(deduped)
    return list(deduped.values()), dropped


def iter_batches[T](items: Sequence[T], batch_size: int) -> Iterator[Sequence[T]]:
    """Yield consecutive slices of length up to `batch_size`."""
    step = max(1, batch_size)
    for idx in range(0, len(items), step):
        yield items[idx : idx + step]


# =============================================================================
# ORM -> Domain
# =============================================================================


def session_to_domain(row: SessionModel) -> SessionInfo:
    return SessionInfo(
        session_key=row.session_key,
        meeting_key=row.meeting_key,
        session_name=row.session_name,
        session_type=row.session_type,
        date_start=ensure_utc(row.date_start),
        date_end=ensure_optional_utc(row.date_end),
        gmt_offset=row.gmt_offset,
        circuit_key=row.circuit_key,
        circuit_short_name=row.circuit_short_name,
        country_key=row.country_key,
        country_code=row.country_code,
        country_name=row.country_name,
        location=row.location,
        year=row.year,
        total_laps=row.total_laps,
    )


def driver_to_domain(row: DriverModel) -> Driver:
    return Driver(
        session_key=row.session_key,
        driver_number=row.driver_number,
        name_acronym=row.name_acronym,
        full_name=row.full_name,
        broadcast_name=row.broadcast_name,
        first_name=row.first_name,
        last_name=row.last_name,
        team_name=row.team_name,
        team_colour=row.team_colour,
        country_code=row.country_code,
        headshot_url=row.headshot_url,
        is_tracked=row.is_tracked,
    )


def lap_to_domain(row: LapModel) -> Lap:
    return Lap(
        session_key=row.session_key,
        driver_number=row.driver_number,
        lap_number=row.lap_number,
        date_start=ensure_optional_utc(row.date_start),
        lap_duration_s=row.lap_duration_s,
        sector_1_s=row.sector_1_s,
        sector_2_s=row.sector_2_s,
        sector_3_s=row.sector_3_s,
        i1_speed=row.i1_speed,
        i2_speed=row.i2_speed,
        st_speed=row.st_speed,
        is_pit_out_lap=row.is_pit_out_lap,
        segments_sector_1=(
            tuple(row.segments_sector_1) if row.segments_sector_1 is not None else None
        ),
        segments_sector_2=(
            tuple(row.segments_sector_2) if row.segments_sector_2 is not None else None
        ),
        segments_sector_3=(
            tuple(row.segments_sector_3) if row.segments_sector_3 is not None else None
        ),
    )


def stint_to_domain(row: StintModel) -> Stint:
    return Stint(
        session_key=row.session_key,
        driver_number=row.driver_number,
        stint_number=row.stint_number,
        compound=row.compound,
        lap_start=row.lap_start,
        lap_end=row.lap_end,
        tyre_age_at_start=row.tyre_age_at_start,
    )


def pit_stop_to_domain(row: PitStopModel) -> PitStop:
    return PitStop(
        session_key=row.session_key,
        driver_number=row.driver_number,
        lap_number=row.lap_number,
        recorded_at=ensure_optional_utc(row.recorded_at),
        pit_duration_s=row.pit_duration_s,
        lane_duration_s=row.lane_duration_s,
        stop_duration_s=row.stop_duration_s,
    )


def car_data_to_domain(row: CarDataModel) -> CarDataPoint:
    return CarDataPoint(
        session_key=row.session_key,
        driver_number=row.driver_number,
        recorded_at=ensure_utc(row.recorded_at),
        speed=row.speed,
        rpm=row.rpm,
        n_gear=row.n_gear,
        throttle=row.throttle,
        brake=row.brake,
        drs=row.drs,
    )


def race_control_to_domain(row: RaceControlModel) -> RaceControlEvent:
    return RaceControlEvent(
        session_key=row.session_key,
        event_hash=row.event_hash,
        recorded_at=ensure_utc(row.recorded_at),
        category=row.category,
        flag=row.flag,
        scope=row.scope,
        sector=row.sector,
        driver_number=row.driver_number,
        lap_number=row.lap_number,
        qualifying_phase=row.qualifying_phase,
        message=row.message,
    )


def weather_to_domain(row: WeatherModel) -> WeatherSample:
    return WeatherSample(
        session_key=row.session_key,
        recorded_at=ensure_utc(row.recorded_at),
        air_temperature_c=row.air_temperature_c,
        track_temperature_c=row.track_temperature_c,
        humidity_pct=row.humidity_pct,
        pressure_hpa=row.pressure_hpa,
        wind_speed_ms=row.wind_speed_ms,
        wind_direction_deg=row.wind_direction_deg,
        rainfall=row.rainfall,
    )


def ingestion_run_to_domain(row: IngestionRunModel) -> IngestionRun:
    return IngestionRun(
        id=row.id,
        session_key=row.session_key,
        requested_year=row.requested_year,
        requested_country=row.requested_country,
        requested_session_name=row.requested_session_name,
        target_drivers=tuple(row.target_drivers),
        include_car_data=row.include_car_data,
        status=IngestionStatus(row.status),
        created_at=ensure_utc(row.created_at),
        started_at=ensure_optional_utc(row.started_at),
        finished_at=ensure_optional_utc(row.finished_at),
        duration_ms=row.duration_ms,
        row_counts=dict(row.row_counts),
        retry_count=row.retry_count,
        rate_limit_wait_ms=row.rate_limit_wait_ms,
        error_code=row.error_code,
        error_message=row.error_message,
    )


# =============================================================================
# Domain -> UPSERT Value Dicts
# =============================================================================


def session_to_row(session: SessionInfo) -> dict[str, object]:
    return {
        "session_key": session.session_key,
        "meeting_key": session.meeting_key,
        "session_name": session.session_name,
        "session_type": session.session_type,
        "date_start": ensure_utc(session.date_start),
        "date_end": ensure_optional_utc(session.date_end),
        "gmt_offset": session.gmt_offset,
        "circuit_key": session.circuit_key,
        "circuit_short_name": session.circuit_short_name,
        "country_key": session.country_key,
        "country_code": session.country_code,
        "country_name": session.country_name,
        "location": session.location,
        "year": session.year,
        "total_laps": session.total_laps,
    }


def driver_to_row(driver: Driver) -> dict[str, object]:
    return {
        "session_key": driver.session_key,
        "driver_number": driver.driver_number,
        "name_acronym": driver.name_acronym,
        "broadcast_name": driver.broadcast_name,
        "full_name": driver.full_name,
        "first_name": driver.first_name,
        "last_name": driver.last_name,
        "team_name": driver.team_name,
        "team_colour": driver.team_colour,
        "country_code": driver.country_code,
        "headshot_url": driver.headshot_url,
        "is_tracked": driver.is_tracked,
    }


def lap_to_row(lap: Lap) -> dict[str, object]:
    return {
        "session_key": lap.session_key,
        "driver_number": lap.driver_number,
        "lap_number": lap.lap_number,
        "date_start": ensure_optional_utc(lap.date_start),
        "lap_duration_s": lap.lap_duration_s,
        "sector_1_s": lap.sector_1_s,
        "sector_2_s": lap.sector_2_s,
        "sector_3_s": lap.sector_3_s,
        "i1_speed": lap.i1_speed,
        "i2_speed": lap.i2_speed,
        "st_speed": lap.st_speed,
        "is_pit_out_lap": lap.is_pit_out_lap,
        "segments_sector_1": (
            list(lap.segments_sector_1) if lap.segments_sector_1 is not None else None
        ),
        "segments_sector_2": (
            list(lap.segments_sector_2) if lap.segments_sector_2 is not None else None
        ),
        "segments_sector_3": (
            list(lap.segments_sector_3) if lap.segments_sector_3 is not None else None
        ),
    }


def stint_to_row(stint: Stint) -> dict[str, object]:
    return {
        "session_key": stint.session_key,
        "driver_number": stint.driver_number,
        "stint_number": stint.stint_number,
        "compound": stint.compound,
        "lap_start": stint.lap_start,
        "lap_end": stint.lap_end,
        "tyre_age_at_start": stint.tyre_age_at_start,
    }


def pit_stop_to_row(pit_stop: PitStop) -> dict[str, object]:
    return {
        "session_key": pit_stop.session_key,
        "driver_number": pit_stop.driver_number,
        "lap_number": pit_stop.lap_number,
        "recorded_at": ensure_optional_utc(pit_stop.recorded_at),
        "pit_duration_s": pit_stop.pit_duration_s,
        "lane_duration_s": pit_stop.lane_duration_s,
        "stop_duration_s": pit_stop.stop_duration_s,
    }


def car_data_to_row(point: CarDataPoint) -> dict[str, object]:
    return {
        "session_key": point.session_key,
        "driver_number": point.driver_number,
        "recorded_at": ensure_utc(point.recorded_at),
        "speed": point.speed,
        "rpm": point.rpm,
        "n_gear": point.n_gear,
        "throttle": point.throttle,
        "brake": point.brake,
        "drs": point.drs,
    }


def race_control_to_row(event: RaceControlEvent) -> dict[str, object]:
    return {
        "session_key": event.session_key,
        "event_hash": event.event_hash,
        "recorded_at": ensure_utc(event.recorded_at),
        "category": event.category,
        "flag": event.flag,
        "scope": event.scope,
        "sector": event.sector,
        "driver_number": event.driver_number,
        "lap_number": event.lap_number,
        "qualifying_phase": event.qualifying_phase,
        "message": event.message,
    }


def weather_to_row(sample: WeatherSample) -> dict[str, object]:
    return {
        "session_key": sample.session_key,
        "recorded_at": ensure_utc(sample.recorded_at),
        "air_temperature_c": sample.air_temperature_c,
        "track_temperature_c": sample.track_temperature_c,
        "humidity_pct": sample.humidity_pct,
        "pressure_hpa": sample.pressure_hpa,
        "wind_speed_ms": sample.wind_speed_ms,
        "wind_direction_deg": sample.wind_direction_deg,
        "rainfall": sample.rainfall,
    }
