"""Resilient async OpenF1 API v1 client with rate limiting, retries, and chunked telemetry."""

import asyncio
import math
import random
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from types import TracebackType
from urllib.parse import quote

import httpx

from app.core.config import Settings
from app.core.exceptions import (
    ProviderAuthOrLiveRestrictedError,
    ProviderRateLimitError,
    ProviderResponseError,
    ProviderTimeoutError,
    SessionNotFoundError,
)
from app.core.logging import get_logger
from app.domain.models import (
    CarDataPoint,
    Driver,
    Lap,
    PitStop,
    ProviderMetrics,
    RaceControlEvent,
    SessionInfo,
    Stint,
    WeatherSample,
    compute_race_control_event_hash,
)
from app.infrastructure.providers.rate_limiter import DualTokenBucketRateLimiter

logger = get_logger(__name__)

SleepFn = Callable[[float], Awaitable[None]]

_RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({408, 429})
_AUTH_OR_LIVE_LOCKOUT_CODES: frozenset[int] = frozenset({401, 403})


def _parse_utc_datetime(raw: object, *, field_name: str) -> datetime:
    """Parse an ISO-8601 timestamp string into a timezone-aware UTC datetime."""
    if not isinstance(raw, str) or not raw.strip():
        msg = f"Missing or invalid timestamp for field '{field_name}'."
        raise ProviderResponseError(msg, details={"field": field_name})
    normalized = raw.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as exc:
        msg = f"Unparseable ISO-8601 timestamp for field '{field_name}'."
        raise ProviderResponseError(msg, details={"field": field_name, "value": raw}) from exc
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _parse_optional_utc_datetime(raw: object, *, field_name: str) -> datetime | None:
    if raw is None:
        return None
    if isinstance(raw, str) and not raw.strip():
        return None
    return _parse_utc_datetime(raw, field_name=field_name)


def _parse_optional_float(raw: object) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if math.isfinite(val) else None
    if isinstance(raw, str) and raw.strip():
        try:
            val = float(raw.strip())
        except ValueError:
            return None
        return val if math.isfinite(val) else None
    return None


def _parse_optional_int(raw: object) -> int | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    if isinstance(raw, float) and math.isfinite(raw):
        return int(raw)
    if isinstance(raw, str) and raw.strip():
        try:
            return int(raw.strip())
        except ValueError:
            return None
    return None


def _parse_required_int(row: dict[str, object], key: str) -> int:
    value = _parse_optional_int(row.get(key))
    if value is None:
        msg = f"Missing required integer field '{key}' in OpenF1 payload."
        raise ProviderResponseError(msg, details={"field": key})
    return value


def _parse_optional_str(raw: object) -> str | None:
    if raw is None:
        return None
    text = str(raw).strip()
    return text if text else None


def _parse_segments(raw: object) -> tuple[int | None, ...] | None:
    if raw is None:
        return None
    if not isinstance(raw, list):
        return None
    return tuple(_parse_optional_int(item) for item in raw)


def _parse_retry_after_seconds(header_value: str | None) -> float | None:
    """Parse HTTP `Retry-After` header (delta-seconds or HTTP-date)."""
    if not header_value:
        return None
    stripped = header_value.strip()
    if not stripped:
        return None
    try:
        seconds = float(stripped)
    except ValueError:
        try:
            retry_dt = parsedate_to_datetime(stripped)
        except (TypeError, ValueError):
            return None
        if retry_dt.tzinfo is None:
            retry_dt = retry_dt.replace(tzinfo=UTC)
        delta = (retry_dt.astimezone(UTC) - datetime.now(tz=UTC)).total_seconds()
        return max(0.0, delta)
    return max(0.0, seconds) if math.isfinite(seconds) else None


def _is_openf1_empty_404(response: httpx.Response) -> bool:
    """Return True if a 404 response is OpenF1's standard 'No results found' empty payload."""
    try:
        payload = response.json()
    except ValueError:
        return False
    if isinstance(payload, dict):
        detail = payload.get("detail")
        if isinstance(detail, str) and "no results found" in detail.lower():
            return True
    return False


def _format_openf1_iso(dt: datetime) -> str:
    utc_dt = dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return utc_dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


class OpenF1Client:
    """Async HTTP client for OpenF1 v1 implementing `TelemetryProvider`."""

    def __init__(
        self,
        *,
        base_url: str,
        rate_limiter: DualTokenBucketRateLimiter,
        timeout: httpx.Timeout,
        max_retries: int = 5,
        retry_base_delay_seconds: float = 0.5,
        retry_max_delay_seconds: float = 30.0,
        car_data_chunk_minutes: int = 15,
        transport: httpx.AsyncBaseTransport | None = None,
        sleeper: SleepFn = asyncio.sleep,
        rng: random.Random | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._rate_limiter = rate_limiter
        self._max_retries = max_retries
        self._retry_base_delay = retry_base_delay_seconds
        self._retry_max_delay = retry_max_delay_seconds
        self._car_data_chunk_minutes = car_data_chunk_minutes
        self._sleeper = sleeper
        self._rng = rng or random.Random()  # noqa: S311
        self._retry_count = 0
        self._client = httpx.AsyncClient(
            base_url=self._base_url,
            timeout=timeout,
            transport=transport,
            headers={"Accept": "application/json", "User-Agent": "f1-race-insights/0.1.0"},
        )

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        rate_limiter: DualTokenBucketRateLimiter | None = None,
        sleeper: SleepFn = asyncio.sleep,
        rng: random.Random | None = None,
    ) -> "OpenF1Client":
        """Construct an OpenF1Client from validated application Settings."""
        limiter = rate_limiter or DualTokenBucketRateLimiter(
            max_per_second=settings.openf1_rate_limit_per_second,
            max_per_minute=settings.openf1_rate_limit_per_minute,
            sleeper=sleeper,
        )
        timeout = httpx.Timeout(
            connect=settings.openf1_timeout_connect_seconds,
            read=settings.openf1_timeout_read_seconds,
            write=settings.openf1_timeout_write_seconds,
            pool=settings.openf1_timeout_pool_seconds,
        )
        return cls(
            base_url=settings.openf1_base_url_str,
            rate_limiter=limiter,
            timeout=timeout,
            max_retries=settings.openf1_max_retries,
            retry_base_delay_seconds=settings.openf1_retry_base_delay_seconds,
            retry_max_delay_seconds=settings.openf1_retry_max_delay_seconds,
            car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
            transport=transport,
            sleeper=sleeper,
            rng=rng,
        )

    async def __aenter__(self) -> "OpenF1Client":
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        """Close the underlying httpx AsyncClient."""
        await self._client.aclose()

    def get_metrics(self) -> ProviderMetrics:
        """Return cumulative retries and rate-limit waits observed by this client."""
        return ProviderMetrics(
            retry_count=self._retry_count,
            rate_limit_wait_ms=self._rate_limiter.total_wait_ms,
        )

    def reset_metrics(self) -> None:
        """Reset per-run retry and wait counters."""
        self._retry_count = 0
        self._rate_limiter.reset_metrics()

    def _compute_backoff_wait(
        self,
        *,
        attempt: int,
        retry_after_header: str | None = None,
    ) -> float:
        cap = min(self._retry_max_delay, self._retry_base_delay * (2**attempt))
        jittered = self._rng.uniform(0.0, cap)
        retry_after = _parse_retry_after_seconds(retry_after_header)
        if retry_after is not None:
            return max(retry_after, jittered)
        return jittered

    async def _get_json_list(
        self,
        endpoint: str,
        *,
        params: dict[str, str | int] | None = None,
        raw_query: str | None = None,
        allow_empty_404: bool = True,
    ) -> list[dict[str, object]]:
        """Execute a rate-limited GET request with exponential backoff + full jitter."""
        url = f"{endpoint}?{raw_query}" if raw_query else endpoint

        for attempt in range(self._max_retries + 1):
            await self._rate_limiter.acquire(endpoint=endpoint)
            try:
                response = await self._client.get(url, params=None if raw_query else params)
            except httpx.TimeoutException as exc:
                if attempt >= self._max_retries:
                    logger.error(
                        "openf1_request_timeout_exhausted",
                        endpoint=endpoint,
                        attempts=attempt + 1,
                        error_type=type(exc).__name__,
                    )
                    msg = f"OpenF1 request to '{endpoint}' timed out after {attempt + 1} attempts."
                    raise ProviderTimeoutError(
                        msg,
                        details={"endpoint": endpoint, "attempts": attempt + 1},
                    ) from exc
                wait_s = self._compute_backoff_wait(attempt=attempt)
                self._retry_count += 1
                logger.warning(
                    "openf1_retry_scheduled",
                    endpoint=endpoint,
                    attempt=attempt + 1,
                    status_code=None,
                    wait_s=round(wait_s, 3),
                    reason=type(exc).__name__,
                )
                await self._sleeper(wait_s)
                continue
            except (
                httpx.ConnectError,
                httpx.RemoteProtocolError,
                httpx.ReadError,
                httpx.WriteError,
            ) as exc:
                if attempt >= self._max_retries:
                    logger.error(
                        "openf1_transport_error_exhausted",
                        endpoint=endpoint,
                        attempts=attempt + 1,
                        error_type=type(exc).__name__,
                    )
                    msg = f"OpenF1 transport failure on '{endpoint}' after {attempt + 1} attempts."
                    raise ProviderResponseError(
                        msg,
                        details={"endpoint": endpoint, "attempts": attempt + 1},
                    ) from exc
                wait_s = self._compute_backoff_wait(attempt=attempt)
                self._retry_count += 1
                logger.warning(
                    "openf1_retry_scheduled",
                    endpoint=endpoint,
                    attempt=attempt + 1,
                    status_code=None,
                    wait_s=round(wait_s, 3),
                    reason=type(exc).__name__,
                )
                await self._sleeper(wait_s)
                continue
            except httpx.HTTPError as exc:
                logger.error(
                    "openf1_http_client_error",
                    endpoint=endpoint,
                    error_type=type(exc).__name__,
                )
                msg = f"Unexpected HTTP error while calling OpenF1 '{endpoint}'."
                raise ProviderResponseError(msg, details={"endpoint": endpoint}) from exc

            status_code = response.status_code

            if status_code in _AUTH_OR_LIVE_LOCKOUT_CODES:
                logger.warning(
                    "openf1_auth_or_live_restricted",
                    endpoint=endpoint,
                    status_code=status_code,
                )
                msg = (
                    "OpenF1 free-tier historical access is currently restricted "
                    "(live session lockout or authorization required)."
                )
                raise ProviderAuthOrLiveRestrictedError(
                    msg,
                    details={"endpoint": endpoint, "status_code": status_code},
                )

            if status_code == 404 and allow_empty_404 and _is_openf1_empty_404(response):
                return []

            if status_code in _RETRYABLE_STATUS_CODES or 500 <= status_code < 600:
                if attempt >= self._max_retries:
                    logger.error(
                        "openf1_http_retries_exhausted",
                        endpoint=endpoint,
                        status_code=status_code,
                        attempts=attempt + 1,
                    )
                    if status_code == 429:
                        msg = (
                            f"OpenF1 rate limit persisted on '{endpoint}' "
                            f"after {attempt + 1} attempts."
                        )
                        raise ProviderRateLimitError(
                            msg,
                            details={
                                "endpoint": endpoint,
                                "status_code": status_code,
                                "attempts": attempt + 1,
                            },
                        )
                    if status_code == 408:
                        msg = f"OpenF1 returned HTTP 408 on '{endpoint}' after retries."
                        raise ProviderTimeoutError(
                            msg,
                            details={
                                "endpoint": endpoint,
                                "status_code": status_code,
                                "attempts": attempt + 1,
                            },
                        )
                    msg = (
                        f"OpenF1 returned HTTP {status_code} on '{endpoint}' "
                        f"after {attempt + 1} attempts."
                    )
                    raise ProviderResponseError(
                        msg,
                        details={
                            "endpoint": endpoint,
                            "status_code": status_code,
                            "attempts": attempt + 1,
                        },
                    )

                retry_after = response.headers.get("Retry-After") if status_code == 429 else None
                wait_s = self._compute_backoff_wait(attempt=attempt, retry_after_header=retry_after)
                self._retry_count += 1
                logger.warning(
                    "openf1_retry_scheduled",
                    endpoint=endpoint,
                    attempt=attempt + 1,
                    status_code=status_code,
                    wait_s=round(wait_s, 3),
                    reason=f"http_{status_code}",
                )
                await self._sleeper(wait_s)
                continue

            if 400 <= status_code < 500:
                logger.error(
                    "openf1_non_retryable_client_error",
                    endpoint=endpoint,
                    status_code=status_code,
                )
                msg = f"OpenF1 rejected request to '{endpoint}' with HTTP {status_code}."
                raise ProviderResponseError(
                    msg,
                    details={"endpoint": endpoint, "status_code": status_code},
                )

            try:
                payload = response.json()
            except ValueError as exc:
                msg = f"OpenF1 returned invalid JSON for '{endpoint}'."
                raise ProviderResponseError(msg, details={"endpoint": endpoint}) from exc

            if not isinstance(payload, list):
                msg = f"Expected JSON list from OpenF1 '{endpoint}', got {type(payload).__name__}."
                raise ProviderResponseError(msg, details={"endpoint": endpoint})

            rows: list[dict[str, object]] = []
            for item in payload:
                if not isinstance(item, dict):
                    msg = f"Unexpected non-object item in OpenF1 '{endpoint}' payload."
                    raise ProviderResponseError(msg, details={"endpoint": endpoint})
                rows.append(item)
            return rows

        msg = f"OpenF1 request loop terminated unexpectedly for '{endpoint}'."
        raise ProviderResponseError(msg, details={"endpoint": endpoint})

    async def resolve_session(
        self,
        *,
        session_key: int | None = None,
        year: int | None = None,
        country_name: str | None = None,
        session_name: str | None = None,
    ) -> SessionInfo:
        """Resolve a single OpenF1 session dynamically via `/sessions`."""
        params: dict[str, str | int] = {}
        if session_key is not None:
            params["session_key"] = session_key
        else:
            if year is not None:
                params["year"] = year
            if country_name:
                params["country_name"] = country_name
            if session_name:
                params["session_name"] = session_name

        if not params:
            msg = "Session lookup requires either session_key or year/country/session_name filters."
            raise SessionNotFoundError(msg)

        rows = await self._get_json_list("/sessions", params=params)
        if not rows:
            raise SessionNotFoundError(
                "No matching OpenF1 session was found.",
                details=dict(params),
            )

        selected = sorted(
            rows,
            key=lambda row: (
                _parse_utc_datetime(row.get("date_start"), field_name="date_start"),
                _parse_required_int(row, "session_key"),
            ),
        )[-1]

        return SessionInfo(
            session_key=_parse_required_int(selected, "session_key"),
            meeting_key=_parse_required_int(selected, "meeting_key"),
            session_name=_parse_optional_str(selected.get("session_name")) or "Unknown",
            session_type=_parse_optional_str(selected.get("session_type")) or "Unknown",
            date_start=_parse_utc_datetime(selected.get("date_start"), field_name="date_start"),
            date_end=_parse_optional_utc_datetime(selected.get("date_end"), field_name="date_end"),
            gmt_offset=_parse_optional_str(selected.get("gmt_offset")),
            circuit_key=_parse_optional_int(selected.get("circuit_key")),
            circuit_short_name=_parse_optional_str(selected.get("circuit_short_name")),
            country_key=_parse_optional_int(selected.get("country_key")),
            country_code=_parse_optional_str(selected.get("country_code")),
            country_name=_parse_optional_str(selected.get("country_name")),
            location=_parse_optional_str(selected.get("location")),
            year=_parse_required_int(selected, "year"),
        )

    async def fetch_drivers(self, session_key: int) -> list[Driver]:
        """Fetch all drivers participating in `session_key`."""
        rows = await self._get_json_list("/drivers", params={"session_key": session_key})
        drivers: list[Driver] = []
        for row in rows:
            driver_number = _parse_required_int(row, "driver_number")
            acronym = (_parse_optional_str(row.get("name_acronym")) or str(driver_number)).upper()
            full_name = _parse_optional_str(row.get("full_name")) or acronym
            drivers.append(
                Driver(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    driver_number=driver_number,
                    name_acronym=acronym,
                    full_name=full_name,
                    broadcast_name=_parse_optional_str(row.get("broadcast_name")),
                    first_name=_parse_optional_str(row.get("first_name")),
                    last_name=_parse_optional_str(row.get("last_name")),
                    team_name=_parse_optional_str(row.get("team_name")),
                    team_colour=_parse_optional_str(row.get("team_colour")),
                    country_code=_parse_optional_str(row.get("country_code")),
                    headshot_url=_parse_optional_str(row.get("headshot_url")),
                )
            )
        return drivers

    async def fetch_race_control(self, session_key: int) -> list[RaceControlEvent]:
        """Fetch all full-session race control events with deterministic SHA-256 `event_hash`."""
        rows = await self._get_json_list("/race_control", params={"session_key": session_key})
        events: list[RaceControlEvent] = []
        for row in rows:
            resolved_session_key = _parse_optional_int(row.get("session_key")) or session_key
            recorded_at = _parse_utc_datetime(row.get("date"), field_name="date")
            category = _parse_optional_str(row.get("category"))
            flag = _parse_optional_str(row.get("flag"))
            scope = _parse_optional_str(row.get("scope"))
            sector = _parse_optional_int(row.get("sector"))
            driver_number = _parse_optional_int(row.get("driver_number"))
            lap_number = _parse_optional_int(row.get("lap_number"))
            qualifying_phase = _parse_optional_int(row.get("qualifying_phase"))
            message = (_parse_optional_str(row.get("message")) or "").strip()
            event_hash = compute_race_control_event_hash(
                session_key=resolved_session_key,
                recorded_at=recorded_at,
                category=category,
                flag=flag,
                scope=scope,
                sector=sector,
                driver_number=driver_number,
                lap_number=lap_number,
                qualifying_phase=qualifying_phase,
                message=message,
            )
            events.append(
                RaceControlEvent(
                    session_key=resolved_session_key,
                    event_hash=event_hash,
                    recorded_at=recorded_at,
                    category=category,
                    flag=flag,
                    scope=scope,
                    sector=sector,
                    driver_number=driver_number,
                    lap_number=lap_number,
                    qualifying_phase=qualifying_phase,
                    message=message,
                )
            )
        return events

    async def fetch_weather(self, session_key: int) -> list[WeatherSample]:
        """Fetch all full-session weather observations."""
        rows = await self._get_json_list("/weather", params={"session_key": session_key})
        samples: list[WeatherSample] = []
        for row in rows:
            samples.append(
                WeatherSample(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    recorded_at=_parse_utc_datetime(row.get("date"), field_name="date"),
                    air_temperature_c=_parse_optional_float(row.get("air_temperature")),
                    track_temperature_c=_parse_optional_float(row.get("track_temperature")),
                    humidity_pct=_parse_optional_float(row.get("humidity")),
                    pressure_hpa=_parse_optional_float(row.get("pressure")),
                    wind_speed_ms=_parse_optional_float(row.get("wind_speed")),
                    wind_direction_deg=_parse_optional_int(row.get("wind_direction")),
                    rainfall=_parse_optional_int(row.get("rainfall")),
                )
            )
        return samples

    async def fetch_laps(self, session_key: int, driver_number: int) -> list[Lap]:
        """Fetch all laps for a single driver in a session."""
        rows = await self._get_json_list(
            "/laps",
            params={"session_key": session_key, "driver_number": driver_number},
        )
        laps: list[Lap] = []
        for row in rows:
            laps.append(
                Lap(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    driver_number=_parse_optional_int(row.get("driver_number")) or driver_number,
                    lap_number=_parse_required_int(row, "lap_number"),
                    date_start=_parse_optional_utc_datetime(
                        row.get("date_start"),
                        field_name="date_start",
                    ),
                    lap_duration_s=_parse_optional_float(row.get("lap_duration")),
                    sector_1_s=_parse_optional_float(row.get("duration_sector_1")),
                    sector_2_s=_parse_optional_float(row.get("duration_sector_2")),
                    sector_3_s=_parse_optional_float(row.get("duration_sector_3")),
                    i1_speed=_parse_optional_int(row.get("i1_speed")),
                    i2_speed=_parse_optional_int(row.get("i2_speed")),
                    st_speed=_parse_optional_int(row.get("st_speed")),
                    is_pit_out_lap=bool(row.get("is_pit_out_lap", False)),
                    segments_sector_1=_parse_segments(row.get("segments_sector_1")),
                    segments_sector_2=_parse_segments(row.get("segments_sector_2")),
                    segments_sector_3=_parse_segments(row.get("segments_sector_3")),
                )
            )
        return laps

    async def fetch_stints(self, session_key: int, driver_number: int) -> list[Stint]:
        """Fetch all tyre stints for a single driver in a session."""
        rows = await self._get_json_list(
            "/stints",
            params={"session_key": session_key, "driver_number": driver_number},
        )
        stints: list[Stint] = []
        for row in rows:
            compound = _parse_optional_str(row.get("compound"))
            stints.append(
                Stint(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    driver_number=_parse_optional_int(row.get("driver_number")) or driver_number,
                    stint_number=_parse_required_int(row, "stint_number"),
                    compound=compound.upper() if compound else None,
                    lap_start=_parse_optional_int(row.get("lap_start")),
                    lap_end=_parse_optional_int(row.get("lap_end")),
                    tyre_age_at_start=_parse_optional_int(row.get("tyre_age_at_start")),
                )
            )
        return stints

    async def fetch_pit_stops(self, session_key: int, driver_number: int) -> list[PitStop]:
        """Fetch all pit stops for a single driver in a session."""
        rows = await self._get_json_list(
            "/pit",
            params={"session_key": session_key, "driver_number": driver_number},
        )
        stops: list[PitStop] = []
        for row in rows:
            stops.append(
                PitStop(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    driver_number=_parse_optional_int(row.get("driver_number")) or driver_number,
                    lap_number=_parse_required_int(row, "lap_number"),
                    recorded_at=_parse_optional_utc_datetime(row.get("date"), field_name="date"),
                    pit_duration_s=_parse_optional_float(row.get("pit_duration")),
                    lane_duration_s=_parse_optional_float(row.get("lane_duration")),
                    stop_duration_s=_parse_optional_float(row.get("stop_duration")),
                )
            )
        return stops

    async def fetch_car_data(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
    ) -> list[CarDataPoint]:
        """Fetch car_data samples for one driver in half-open UTC interval `[start_at, end_at)`."""
        start_encoded = quote(_format_openf1_iso(start_at), safe=":-.TZ")
        end_encoded = quote(_format_openf1_iso(end_at), safe=":-.TZ")
        raw_query = (
            f"session_key={session_key}"
            f"&driver_number={driver_number}"
            f"&date%3E={start_encoded}"
            f"&date%3C{end_encoded}"
        )
        rows = await self._get_json_list("/car_data", raw_query=raw_query)
        points: list[CarDataPoint] = []
        for row in rows:
            points.append(
                CarDataPoint(
                    session_key=_parse_optional_int(row.get("session_key")) or session_key,
                    driver_number=_parse_optional_int(row.get("driver_number")) or driver_number,
                    recorded_at=_parse_utc_datetime(row.get("date"), field_name="date"),
                    speed=_parse_optional_int(row.get("speed")),
                    rpm=_parse_optional_int(row.get("rpm")),
                    n_gear=_parse_optional_int(row.get("n_gear")),
                    throttle=_parse_optional_int(row.get("throttle")),
                    brake=_parse_optional_int(row.get("brake")),
                    drs=_parse_optional_int(row.get("drs")),
                )
            )
        return points

    async def iter_car_data_chunks(
        self,
        session_key: int,
        driver_number: int,
        start_at: datetime,
        end_at: datetime,
        *,
        chunk_minutes: int | None = None,
    ) -> AsyncIterator[list[CarDataPoint]]:
        """Yield `car_data` chunks across `[start_at, end_at)` in bounded time windows."""
        step_minutes = chunk_minutes or self._car_data_chunk_minutes
        if step_minutes < 1:
            msg = "car_data chunk_minutes must be at least 1."
            raise ValueError(msg)
        step = timedelta(minutes=step_minutes)
        cursor = (
            start_at.astimezone(UTC)
            if start_at.tzinfo is not None
            else start_at.replace(tzinfo=UTC)
        )
        limit = end_at.astimezone(UTC) if end_at.tzinfo is not None else end_at.replace(tzinfo=UTC)

        while cursor < limit:
            window_end = min(cursor + step, limit)
            chunk = await self.fetch_car_data(session_key, driver_number, cursor, window_end)
            if chunk:
                yield chunk
            cursor = window_end
