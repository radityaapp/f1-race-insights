"""SQLAlchemy 2.0 ORM models for PostgreSQL 16 + TimescaleDB."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Double,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import CHAR, JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.db.base import Base


class SessionModel(Base):
    """F1 session metadata (`sessions`)."""

    __tablename__ = "sessions"
    __table_args__ = (
        Index("ix_sessions_year_country_session", "year", "country_name", "session_name"),
    )

    session_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    meeting_key: Mapped[int] = mapped_column(Integer, nullable=False)
    session_name: Mapped[str] = mapped_column(String(64), nullable=False)
    session_type: Mapped[str] = mapped_column(String(64), nullable=False)
    date_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    date_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    gmt_offset: Mapped[str | None] = mapped_column(String(16), nullable=True)
    circuit_key: Mapped[int | None] = mapped_column(Integer, nullable=True)
    circuit_short_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    country_key: Mapped[int | None] = mapped_column(Integer, nullable=True)
    country_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    country_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    location: Mapped[str | None] = mapped_column(String(100), nullable=True)
    year: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    total_laps: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class DriverModel(Base):
    """Session driver metadata (`drivers`)."""

    __tablename__ = "drivers"
    __table_args__ = (Index("ix_drivers_session_acronym", "session_key", "name_acronym"),)

    session_key: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("sessions.session_key", ondelete="CASCADE"),
        primary_key=True,
    )
    driver_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    name_acronym: Mapped[str] = mapped_column(String(8), nullable=False)
    broadcast_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    full_name: Mapped[str] = mapped_column(String(128), nullable=False)
    first_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    team_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    team_colour: Mapped[str | None] = mapped_column(String(8), nullable=True)
    country_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    headshot_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_tracked: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        server_default=text("false"),
    )
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class LapModel(Base):
    """Driver lap timing records (`laps`)."""

    __tablename__ = "laps"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            ondelete="CASCADE",
        ),
        Index("ix_laps_session_lap_number", "session_key", "lap_number"),
        Index("ix_laps_session_driver_date_start", "session_key", "driver_number", "date_start"),
    )

    session_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    driver_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    lap_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    date_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lap_duration_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    sector_1_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    sector_2_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    sector_3_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    i1_speed: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    i2_speed: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    st_speed: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    is_pit_out_lap: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        server_default=text("false"),
    )
    segments_sector_1: Mapped[list[int | None] | None] = mapped_column(JSONB, nullable=True)
    segments_sector_2: Mapped[list[int | None] | None] = mapped_column(JSONB, nullable=True)
    segments_sector_3: Mapped[list[int | None] | None] = mapped_column(JSONB, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class StintModel(Base):
    """Tyre stints per driver (`stints`)."""

    __tablename__ = "stints"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            ondelete="CASCADE",
        ),
    )

    session_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    driver_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    stint_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    compound: Mapped[str | None] = mapped_column(String(32), nullable=True)
    lap_start: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    lap_end: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    tyre_age_at_start: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class PitStopModel(Base):
    """Pit lane events per driver and lap (`pit_stops`)."""

    __tablename__ = "pit_stops"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            ondelete="CASCADE",
        ),
        Index("ix_pit_stops_session_recorded_at", "session_key", "recorded_at"),
    )

    session_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    driver_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    lap_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pit_duration_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    lane_duration_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    stop_duration_s: Mapped[float | None] = mapped_column(Double, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class CarDataModel(Base):
    """High-frequency car telemetry (`car_data`, TimescaleDB hypertable on `recorded_at`)."""

    __tablename__ = "car_data"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            ondelete="CASCADE",
        ),
    )

    session_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    driver_number: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    speed: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    rpm: Mapped[int | None] = mapped_column(Integer, nullable=True)
    n_gear: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    throttle: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    brake: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    drs: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class RaceControlModel(Base):
    """Full-session race control events (`race_control`) keyed by deterministic SHA-256 hash."""

    __tablename__ = "race_control"
    __table_args__ = (
        Index("ix_race_control_session_recorded_at", "session_key", "recorded_at"),
        Index("ix_race_control_session_lap_number", "session_key", "lap_number"),
    )

    session_key: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("sessions.session_key", ondelete="CASCADE"),
        primary_key=True,
    )
    event_hash: Mapped[str] = mapped_column(CHAR(64), primary_key=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    category: Mapped[str | None] = mapped_column(String(64), nullable=True)
    flag: Mapped[str | None] = mapped_column(String(64), nullable=True)
    scope: Mapped[str | None] = mapped_column(String(32), nullable=True)
    sector: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    driver_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    lap_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    qualifying_phase: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class WeatherModel(Base):
    """Full-session weather samples (`weather`, hypertable-ready composite PK)."""

    __tablename__ = "weather"

    session_key: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("sessions.session_key", ondelete="CASCADE"),
        primary_key=True,
    )
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    air_temperature_c: Mapped[float | None] = mapped_column(Double, nullable=True)
    track_temperature_c: Mapped[float | None] = mapped_column(Double, nullable=True)
    humidity_pct: Mapped[float | None] = mapped_column(Double, nullable=True)
    pressure_hpa: Mapped[float | None] = mapped_column(Double, nullable=True)
    wind_speed_ms: Mapped[float | None] = mapped_column(Double, nullable=True)
    wind_direction_deg: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    rainfall: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class IngestionRunModel(Base):
    """Operational audit log for asynchronous and CLI ingestion runs (`ingestion_runs`)."""

    __tablename__ = "ingestion_runs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed')",
            name="status_valid",
        ),
        Index(
            "uq_ingestion_runs_active_session",
            "session_key",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running') AND session_key IS NOT NULL"),
        ),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True)
    session_key: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("sessions.session_key", ondelete="SET NULL"),
        nullable=True,
    )
    requested_year: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    requested_country: Mapped[str | None] = mapped_column(String(100), nullable=True)
    requested_session_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    target_drivers: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    include_car_data: Mapped[bool] = mapped_column(Boolean, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    row_counts: Mapped[dict[str, int]] = mapped_column(
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
    )
    retry_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        server_default=text("0"),
    )
    rate_limit_wait_ms: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        server_default=text("0"),
    )
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)


ALL_MODELS: tuple[type[Base], ...] = (
    SessionModel,
    DriverModel,
    LapModel,
    StintModel,
    PitStopModel,
    CarDataModel,
    RaceControlModel,
    WeatherModel,
    IngestionRunModel,
)
