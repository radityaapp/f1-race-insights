"""Domain boundary contracts using typing.Protocol (100% pure Python stdlib)."""

from collections.abc import AsyncIterator, Mapping, Sequence
from datetime import datetime
from typing import Protocol
from uuid import UUID

from app.domain.models import (
    CarDataPoint,
    Driver,
    IngestionRun,
    Lap,
    PitStop,
    ProviderMetrics,
    RaceControlEvent,
    SessionCoverageCounts,
    SessionInfo,
    Stint,
    WeatherSample,
)


class TelemetryProvider(Protocol):
    """External F1 telemetry data source contract (e.g. OpenF1 API v1)."""

    async def resolve_session(
        self,
        *,
        session_key: int | None = None,
        year: int | None = None,
        country_name: str | None = None,
        session_name: str | None = None,
    ) -> SessionInfo: ...

    async def fetch_drivers(self, session_key: int) -> list[Driver]: ...

    async def fetch_race_control(self, session_key: int) -> list[RaceControlEvent]: ...

    async def fetch_weather(self, session_key: int) -> list[WeatherSample]: ...

    async def fetch_laps(self, session_key: int, driver_number: int) -> list[Lap]: ...

    async def fetch_stints(self, session_key: int, driver_number: int) -> list[Stint]: ...

    async def fetch_pit_stops(self, session_key: int, driver_number: int) -> list[PitStop]: ...

    async def fetch_car_data(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
    ) -> list[CarDataPoint]: ...

    def iter_car_data_chunks(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
        *,
        chunk_minutes: int | None = None,
    ) -> AsyncIterator[list[CarDataPoint]]: ...

    def get_metrics(self) -> ProviderMetrics: ...

    def reset_metrics(self) -> None: ...


class RaceRepository(Protocol):
    """Persistence contract for idempotent race telemetry storage and queries."""

    # Reads
    async def get_session(self, session_key: int) -> SessionInfo | None: ...

    async def get_session_coverage(self, session_key: int) -> SessionCoverageCounts: ...

    async def list_sessions(
        self,
        *,
        year: int | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[SessionInfo]: ...

    async def get_drivers(
        self,
        session_key: int,
        *,
        tracked_only: bool = False,
    ) -> list[Driver]: ...

    async def get_lap(
        self,
        session_key: int,
        driver_number: int,
        lap_number: int,
    ) -> Lap | None: ...

    async def get_laps(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[Lap]: ...

    async def get_stints(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[Stint]: ...

    async def get_pit_stops(
        self,
        session_key: int,
        *,
        driver_numbers: Sequence[int] | None = None,
    ) -> list[PitStop]: ...

    async def get_race_control(
        self,
        session_key: int,
        *,
        category: str | None = None,
        flag: str | None = None,
        lap_start: int | None = None,
        lap_end: int | None = None,
    ) -> list[RaceControlEvent]: ...

    async def get_weather(self, session_key: int) -> list[WeatherSample]: ...

    async def get_car_data_window(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
    ) -> list[CarDataPoint]: ...

    async def get_ingestion_run(self, run_id: UUID) -> IngestionRun | None: ...

    # Idempotent UPSERT writes (return rows affected/upserted)
    async def upsert_session(self, session: SessionInfo) -> int: ...

    async def update_session_total_laps(self, session_key: int, total_laps: int) -> None: ...

    async def upsert_drivers(self, drivers: Sequence[Driver]) -> int: ...

    async def upsert_laps(self, laps: Sequence[Lap]) -> int: ...

    async def upsert_stints(self, stints: Sequence[Stint]) -> int: ...

    async def upsert_pit_stops(self, pit_stops: Sequence[PitStop]) -> int: ...

    async def upsert_car_data(self, samples: Sequence[CarDataPoint]) -> int: ...

    async def upsert_race_control(self, events: Sequence[RaceControlEvent]) -> int: ...

    async def upsert_weather(self, samples: Sequence[WeatherSample]) -> int: ...

    # Ingestion run lifecycle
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
    ) -> IngestionRun: ...

    async def mark_ingestion_run_running(
        self,
        run_id: UUID,
        *,
        started_at: datetime,
    ) -> None: ...

    async def bind_ingestion_run_session(
        self,
        run_id: UUID,
        *,
        session_key: int,
    ) -> None: ...

    async def complete_ingestion_run(
        self,
        run_id: UUID,
        *,
        finished_at: datetime,
        duration_ms: int,
        row_counts: Mapping[str, int],
        retry_count: int,
        rate_limit_wait_ms: int,
    ) -> None: ...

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
    ) -> None: ...

    async def mark_stale_runs_failed(
        self,
        *,
        finished_at: datetime,
        error_code: str,
        error_message: str,
    ) -> int: ...


class DatabaseHealthChecker(Protocol):
    """Readiness probe contract for verifying database connectivity."""

    async def check_ready(self) -> bool: ...
