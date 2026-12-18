"""Use-case orchestration for session metadata, pace analysis, and anomaly detection."""

from collections.abc import Sequence

from app.core.exceptions import (
    DriverNotFoundError,
    InvalidAnalyticsInputError,
    SessionNotFoundError,
)
from app.domain.analytics.pipeline import analyze_session_pace, extract_anomalies
from app.domain.models import (
    AnalyticsConfig,
    AnomalyDirection,
    AnomalyRecord,
    Driver,
    EvaluatedLap,
    RaceControlEvent,
    SessionCoverageCounts,
    SessionInfo,
    SessionPaceAnalysis,
)
from app.domain.ports import RaceRepository


def resolve_driver_identifiers(
    all_drivers: Sequence[Driver],
    requested: Sequence[str] | None,
    *,
    session_key: int,
) -> list[Driver]:
    """Resolve driver filters by acronym or number, defaulting to tracked drivers."""
    if not requested:
        tracked = [d for d in all_drivers if d.is_tracked]
        return tracked if tracked else list(all_drivers)

    by_acronym = {d.name_acronym.upper(): d for d in all_drivers}
    by_number = {str(d.driver_number): d for d in all_drivers}

    resolved: list[Driver] = []
    seen_numbers: set[int] = set()
    missing: list[str] = []

    for raw in requested:
        token = raw.strip().upper()
        if not token:
            continue
        match = by_acronym.get(token) or by_number.get(token)
        if match is None:
            missing.append(token)
            continue
        if match.driver_number not in seen_numbers:
            resolved.append(match)
            seen_numbers.add(match.driver_number)

    if missing:
        raise DriverNotFoundError(
            f"Driver(s) not found in session {session_key}: {', '.join(missing)}.",
            details={"session_key": session_key, "missing_drivers": missing},
        )
    if not resolved:
        msg = "Driver filter did not contain any valid driver identifier."
        raise InvalidAnalyticsInputError(msg)
    return resolved


class AnalyticsService:
    """Compute-on-read analytics and session query service using pure domain modules."""

    def __init__(
        self,
        *,
        repository: RaceRepository,
        default_config: AnalyticsConfig,
    ) -> None:
        self._repository = repository
        self._default_config = default_config

    async def list_sessions(
        self,
        *,
        year: int | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[SessionInfo]:
        """List ingested sessions ordered newest-first."""
        return await self._repository.list_sessions(year=year, limit=limit, offset=offset)

    async def get_session_detail(
        self,
        session_key: int,
    ) -> tuple[SessionInfo, list[Driver], SessionCoverageCounts]:
        """Return session metadata, all session drivers, and per-table coverage counts."""
        session = await self._repository.get_session(session_key)
        if session is None:
            raise SessionNotFoundError(
                f"Session {session_key} was not found.",
                details={"session_key": session_key},
            )
        drivers = await self._repository.get_drivers(session_key)
        coverage = await self._repository.get_session_coverage(session_key)
        return session, drivers, coverage

    async def get_race_control(
        self,
        session_key: int,
        *,
        category: str | None = None,
        flag: str | None = None,
        lap_start: int | None = None,
        lap_end: int | None = None,
    ) -> list[RaceControlEvent]:
        """Return filtered full-session race control events."""
        session = await self._repository.get_session(session_key)
        if session is None:
            raise SessionNotFoundError(
                f"Session {session_key} was not found.",
                details={"session_key": session_key},
            )
        if lap_start is not None and lap_end is not None and lap_start > lap_end:
            msg = "lap_start cannot exceed lap_end."
            raise InvalidAnalyticsInputError(
                msg,
                details={"lap_start": lap_start, "lap_end": lap_end},
            )
        return await self._repository.get_race_control(
            session_key,
            category=category,
            flag=flag,
            lap_start=lap_start,
            lap_end=lap_end,
        )

    async def analyze_pace(
        self,
        session_key: int,
        *,
        driver_filters: Sequence[str] | None = None,
        config_override: AnalyticsConfig | None = None,
    ) -> SessionPaceAnalysis:
        """Compute full pace, stint, EWMA, Z-score, and context-gating analysis on read."""
        session = await self._repository.get_session(session_key)
        if session is None:
            raise SessionNotFoundError(
                f"Session {session_key} was not found.",
                details={"session_key": session_key},
            )

        all_drivers = await self._repository.get_drivers(session_key)
        selected_drivers = resolve_driver_identifiers(
            all_drivers,
            driver_filters,
            session_key=session_key,
        )
        driver_numbers = [d.driver_number for d in selected_drivers]

        laps = await self._repository.get_laps(session_key, driver_numbers=driver_numbers)
        stints = await self._repository.get_stints(session_key, driver_numbers=driver_numbers)
        pit_stops = await self._repository.get_pit_stops(session_key, driver_numbers=driver_numbers)
        race_control = await self._repository.get_race_control(session_key)
        weather = await self._repository.get_weather(session_key)

        return analyze_session_pace(
            session=session,
            drivers=selected_drivers,
            laps=laps,
            stints=stints,
            pit_stops=pit_stops,
            race_control=race_control,
            weather=weather,
            config=config_override or self._default_config,
        )

    async def get_evaluated_laps(
        self,
        session_key: int,
        *,
        driver_filter: str | None = None,
        stint_number: int | None = None,
        include_gated: bool = True,
        config_override: AnalyticsConfig | None = None,
    ) -> tuple[SessionPaceAnalysis, list[tuple[Driver, EvaluatedLap]]]:
        """Return evaluated laps with stint mapping, fuel correction, and context-gating flags."""
        filters = [driver_filter] if driver_filter else None
        analysis = await self.analyze_pace(
            session_key,
            driver_filters=filters,
            config_override=config_override,
        )

        rows: list[tuple[Driver, EvaluatedLap]] = []
        for driver_summary in analysis.drivers:
            for ev in driver_summary.laps:
                if stint_number is not None and ev.stint_number != stint_number:
                    continue
                if not include_gated and not ev.is_clean:
                    continue
                rows.append((driver_summary.driver, ev))

        return analysis, rows

    async def get_anomalies(
        self,
        session_key: int,
        *,
        driver_filters: Sequence[str] | None = None,
        direction: AnomalyDirection | None = None,
        config_override: AnalyticsConfig | None = None,
    ) -> tuple[SessionPaceAnalysis, list[AnomalyRecord]]:
        """Detect pace anomalies and enrich each with nearest weather context."""
        analysis = await self.analyze_pace(
            session_key,
            driver_filters=driver_filters,
            config_override=config_override,
        )
        weather = await self._repository.get_weather(session_key)
        anomalies = extract_anomalies(analysis, weather=weather, direction=direction)
        return analysis, anomalies
