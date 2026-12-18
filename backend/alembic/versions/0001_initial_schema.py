"""Initial V1 PostgreSQL and TimescaleDB schema.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-18 00:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0001_initial_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create TimescaleDB extension, all V1 tables, indexes, and car_data hypertable."""
    op.execute("CREATE EXTENSION IF NOT EXISTS timescaledb")

    op.create_table(
        "sessions",
        sa.Column("session_key", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("meeting_key", sa.Integer(), nullable=False),
        sa.Column("session_name", sa.String(length=64), nullable=False),
        sa.Column("session_type", sa.String(length=64), nullable=False),
        sa.Column("date_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("date_end", sa.DateTime(timezone=True), nullable=True),
        sa.Column("gmt_offset", sa.String(length=16), nullable=True),
        sa.Column("circuit_key", sa.Integer(), nullable=True),
        sa.Column("circuit_short_name", sa.String(length=64), nullable=True),
        sa.Column("country_key", sa.Integer(), nullable=True),
        sa.Column("country_code", sa.String(length=8), nullable=True),
        sa.Column("country_name", sa.String(length=100), nullable=True),
        sa.Column("location", sa.String(length=100), nullable=True),
        sa.Column("year", sa.SmallInteger(), nullable=False),
        sa.Column("total_laps", sa.SmallInteger(), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("session_key", name=op.f("pk_sessions")),
    )
    op.create_index(
        "ix_sessions_year_country_session",
        "sessions",
        ["year", "country_name", "session_name"],
        unique=False,
    )

    op.create_table(
        "drivers",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("driver_number", sa.SmallInteger(), nullable=False),
        sa.Column("name_acronym", sa.String(length=8), nullable=False),
        sa.Column("broadcast_name", sa.String(length=64), nullable=True),
        sa.Column("full_name", sa.String(length=128), nullable=False),
        sa.Column("first_name", sa.String(length=64), nullable=True),
        sa.Column("last_name", sa.String(length=64), nullable=True),
        sa.Column("team_name", sa.String(length=128), nullable=True),
        sa.Column("team_colour", sa.String(length=8), nullable=True),
        sa.Column("country_code", sa.String(length=8), nullable=True),
        sa.Column("headshot_url", sa.Text(), nullable=True),
        sa.Column(
            "is_tracked",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key"],
            ["sessions.session_key"],
            name=op.f("fk_drivers_session_key_sessions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("session_key", "driver_number", name=op.f("pk_drivers")),
    )
    op.create_index(
        "ix_drivers_session_acronym",
        "drivers",
        ["session_key", "name_acronym"],
        unique=False,
    )

    op.create_table(
        "laps",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("driver_number", sa.SmallInteger(), nullable=False),
        sa.Column("lap_number", sa.SmallInteger(), nullable=False),
        sa.Column("date_start", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lap_duration_s", sa.Double(), nullable=True),
        sa.Column("sector_1_s", sa.Double(), nullable=True),
        sa.Column("sector_2_s", sa.Double(), nullable=True),
        sa.Column("sector_3_s", sa.Double(), nullable=True),
        sa.Column("i1_speed", sa.SmallInteger(), nullable=True),
        sa.Column("i2_speed", sa.SmallInteger(), nullable=True),
        sa.Column("st_speed", sa.SmallInteger(), nullable=True),
        sa.Column(
            "is_pit_out_lap",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("segments_sector_1", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("segments_sector_2", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("segments_sector_3", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            name=op.f("fk_laps_session_key_driver_number_drivers"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("session_key", "driver_number", "lap_number", name=op.f("pk_laps")),
    )
    op.create_index(
        "ix_laps_session_lap_number", "laps", ["session_key", "lap_number"], unique=False
    )
    op.create_index(
        "ix_laps_session_driver_date_start",
        "laps",
        ["session_key", "driver_number", "date_start"],
        unique=False,
    )

    op.create_table(
        "stints",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("driver_number", sa.SmallInteger(), nullable=False),
        sa.Column("stint_number", sa.SmallInteger(), nullable=False),
        sa.Column("compound", sa.String(length=32), nullable=True),
        sa.Column("lap_start", sa.SmallInteger(), nullable=True),
        sa.Column("lap_end", sa.SmallInteger(), nullable=True),
        sa.Column("tyre_age_at_start", sa.SmallInteger(), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            name=op.f("fk_stints_session_key_driver_number_drivers"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "session_key",
            "driver_number",
            "stint_number",
            name=op.f("pk_stints"),
        ),
    )

    op.create_table(
        "pit_stops",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("driver_number", sa.SmallInteger(), nullable=False),
        sa.Column("lap_number", sa.SmallInteger(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("pit_duration_s", sa.Double(), nullable=True),
        sa.Column("lane_duration_s", sa.Double(), nullable=True),
        sa.Column("stop_duration_s", sa.Double(), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            name=op.f("fk_pit_stops_session_key_driver_number_drivers"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "session_key",
            "driver_number",
            "lap_number",
            name=op.f("pk_pit_stops"),
        ),
    )
    op.create_index(
        "ix_pit_stops_session_recorded_at",
        "pit_stops",
        ["session_key", "recorded_at"],
        unique=False,
    )

    op.create_table(
        "car_data",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("driver_number", sa.SmallInteger(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("speed", sa.SmallInteger(), nullable=True),
        sa.Column("rpm", sa.Integer(), nullable=True),
        sa.Column("n_gear", sa.SmallInteger(), nullable=True),
        sa.Column("throttle", sa.SmallInteger(), nullable=True),
        sa.Column("brake", sa.SmallInteger(), nullable=True),
        sa.Column("drs", sa.SmallInteger(), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key", "driver_number"],
            ["drivers.session_key", "drivers.driver_number"],
            name=op.f("fk_car_data_session_key_driver_number_drivers"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "session_key",
            "driver_number",
            "recorded_at",
            name=op.f("pk_car_data"),
        ),
    )
    op.execute(
        "SELECT create_hypertable('car_data', 'recorded_at', "
        "chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE)"
    )

    op.create_table(
        "race_control",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("event_hash", postgresql.CHAR(length=64), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=True),
        sa.Column("flag", sa.String(length=64), nullable=True),
        sa.Column("scope", sa.String(length=32), nullable=True),
        sa.Column("sector", sa.SmallInteger(), nullable=True),
        sa.Column("driver_number", sa.SmallInteger(), nullable=True),
        sa.Column("lap_number", sa.SmallInteger(), nullable=True),
        sa.Column("qualifying_phase", sa.SmallInteger(), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key"],
            ["sessions.session_key"],
            name=op.f("fk_race_control_session_key_sessions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("session_key", "event_hash", name=op.f("pk_race_control")),
    )
    op.create_index(
        "ix_race_control_session_recorded_at",
        "race_control",
        ["session_key", "recorded_at"],
        unique=False,
    )
    op.create_index(
        "ix_race_control_session_lap_number",
        "race_control",
        ["session_key", "lap_number"],
        unique=False,
    )

    op.create_table(
        "weather",
        sa.Column("session_key", sa.Integer(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("air_temperature_c", sa.Double(), nullable=True),
        sa.Column("track_temperature_c", sa.Double(), nullable=True),
        sa.Column("humidity_pct", sa.Double(), nullable=True),
        sa.Column("pressure_hpa", sa.Double(), nullable=True),
        sa.Column("wind_speed_ms", sa.Double(), nullable=True),
        sa.Column("wind_direction_deg", sa.SmallInteger(), nullable=True),
        sa.Column("rainfall", sa.SmallInteger(), nullable=True),
        sa.Column(
            "ingested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["session_key"],
            ["sessions.session_key"],
            name=op.f("fk_weather_session_key_sessions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("session_key", "recorded_at", name=op.f("pk_weather")),
    )

    op.create_table(
        "ingestion_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("session_key", sa.Integer(), nullable=True),
        sa.Column("requested_year", sa.SmallInteger(), nullable=True),
        sa.Column("requested_country", sa.String(length=100), nullable=True),
        sa.Column("requested_session_name", sa.String(length=64), nullable=True),
        sa.Column("target_drivers", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("include_car_data", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column(
            "row_counts",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("retry_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "rate_limit_wait_ms",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed')",
            name=op.f("ck_ingestion_runs_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["session_key"],
            ["sessions.session_key"],
            name=op.f("fk_ingestion_runs_session_key_sessions"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ingestion_runs")),
    )
    op.create_index(
        "uq_ingestion_runs_active_session",
        "ingestion_runs",
        ["session_key"],
        unique=True,
        postgresql_where=sa.text("status IN ('queued', 'running') AND session_key IS NOT NULL"),
    )


def downgrade() -> None:
    """Drop all V1 tables in reverse dependency order."""
    op.drop_index("uq_ingestion_runs_active_session", table_name="ingestion_runs")
    op.drop_table("ingestion_runs")
    op.drop_table("weather")
    op.drop_index("ix_race_control_session_lap_number", table_name="race_control")
    op.drop_index("ix_race_control_session_recorded_at", table_name="race_control")
    op.drop_table("race_control")
    op.drop_table("car_data")
    op.drop_index("ix_pit_stops_session_recorded_at", table_name="pit_stops")
    op.drop_table("pit_stops")
    op.drop_table("stints")
    op.drop_index("ix_laps_session_driver_date_start", table_name="laps")
    op.drop_index("ix_laps_session_lap_number", table_name="laps")
    op.drop_table("laps")
    op.drop_index("ix_drivers_session_acronym", table_name="drivers")
    op.drop_table("drivers")
    op.drop_index("ix_sessions_year_country_session", table_name="sessions")
    op.drop_table("sessions")
