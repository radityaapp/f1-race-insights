"""Use-case orchestration for distance-aligned two-lap telemetry comparison."""

import math
from datetime import datetime, timedelta

from app.core.exceptions import (
    InsufficientDataError,
    SessionNotFoundError,
)
from app.domain.analytics.telemetry_alignment import (
    DEFAULT_YAS_MARINA_DISTANCE_M,
    align_lap_telemetry,
)
from app.domain.models import Driver, Lap, TelemetryComparison
from app.domain.ports import RaceRepository
from app.services.analytics_service import resolve_driver_identifiers


class TelemetryService:
    """Loads bounded lap telemetry windows and runs pure distance alignment."""

    def __init__(self, *, repository: RaceRepository) -> None:
        self._repository = repository

    async def _resolve_lap_window(
        self,
        session_key: int,
        lap: Lap,
        *,
        label: str,
    ) -> tuple[datetime, datetime]:
        if lap.date_start is None:
            msg = f"Lap {label} ({lap.lap_number}) is missing date_start for telemetry lookup."
            raise InsufficientDataError(
                msg,
                details={"lap_label": label, "lap_number": lap.lap_number},
            )
        if (
            lap.lap_duration_s is not None
            and math.isfinite(lap.lap_duration_s)
            and lap.lap_duration_s > 0.0
        ):
            return lap.date_start, lap.date_start + timedelta(seconds=lap.lap_duration_s)

        next_lap = await self._repository.get_lap(
            session_key,
            lap.driver_number,
            lap.lap_number + 1,
        )
        if (
            next_lap is not None
            and next_lap.date_start is not None
            and next_lap.date_start > lap.date_start
        ):
            return lap.date_start, next_lap.date_start

        msg = f"Lap {label} ({lap.lap_number}) has no valid duration to bound telemetry window."
        raise InsufficientDataError(
            msg,
            details={"lap_label": label, "lap_number": lap.lap_number},
        )

    async def compare_laps(
        self,
        session_key: int,
        *,
        driver_a: str,
        lap_a: int,
        driver_b: str,
        lap_b: int,
        num_points: int = 500,
        reference_distance_m: float = DEFAULT_YAS_MARINA_DISTANCE_M,
    ) -> tuple[Driver, Driver, TelemetryComparison]:
        """Compare two laps' `car_data` aligned by cumulative normalized track distance."""
        session = await self._repository.get_session(session_key)
        if session is None:
            raise SessionNotFoundError(
                f"Session {session_key} was not found.",
                details={"session_key": session_key},
            )

        all_drivers = await self._repository.get_drivers(session_key)
        resolved_a = resolve_driver_identifiers(all_drivers, [driver_a], session_key=session_key)[0]
        resolved_b = resolve_driver_identifiers(all_drivers, [driver_b], session_key=session_key)[0]

        lap_obj_a = await self._repository.get_lap(session_key, resolved_a.driver_number, lap_a)
        if lap_obj_a is None:
            raise InsufficientDataError(
                f"Lap {lap_a} for driver {resolved_a.name_acronym} was not found.",
                details={"driver": resolved_a.name_acronym, "lap_number": lap_a},
            )

        lap_obj_b = await self._repository.get_lap(session_key, resolved_b.driver_number, lap_b)
        if lap_obj_b is None:
            raise InsufficientDataError(
                f"Lap {lap_b} for driver {resolved_b.name_acronym} was not found.",
                details={"driver": resolved_b.name_acronym, "lap_number": lap_b},
            )

        start_a, end_a = await self._resolve_lap_window(session_key, lap_obj_a, label="A")
        start_b, end_b = await self._resolve_lap_window(session_key, lap_obj_b, label="B")

        samples_a = await self._repository.get_car_data_window(
            session_key,
            resolved_a.driver_number,
            start_a,
            end_a,
        )
        samples_b = await self._repository.get_car_data_window(
            session_key,
            resolved_b.driver_number,
            start_b,
            end_b,
        )

        comparison = align_lap_telemetry(
            session_key=session_key,
            lap_a=lap_obj_a,
            samples_a=samples_a,
            lap_b=lap_obj_b,
            samples_b=samples_b,
            num_points=num_points,
            reference_distance_m=reference_distance_m,
        )
        return resolved_a, resolved_b, comparison
