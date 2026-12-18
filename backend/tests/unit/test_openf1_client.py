"""Offline unit tests for OpenF1Client using httpx.MockTransport."""

import random
from datetime import UTC, datetime

import httpx
import pytest

from app.core.exceptions import (
    ProviderAuthOrLiveRestrictedError,
    ProviderRateLimitError,
    ProviderResponseError,
    ProviderTimeoutError,
    SessionNotFoundError,
)
from app.infrastructure.providers.openf1_client import OpenF1Client
from app.infrastructure.providers.rate_limiter import DualTokenBucketRateLimiter


class _InstantClock:
    def __init__(self) -> None:
        self.now = 0.0
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


def _make_client(
    handler: httpx.MockTransport,
    *,
    max_retries: int = 3,
) -> tuple[OpenF1Client, _InstantClock]:
    clock = _InstantClock()
    limiter = DualTokenBucketRateLimiter(
        max_per_second=100,
        max_per_minute=1000,
        clock=clock,
        sleeper=clock.sleep,
    )
    client = OpenF1Client(
        base_url="https://api.openf1.org/v1",
        rate_limiter=limiter,
        timeout=httpx.Timeout(connect=1.0, read=5.0, write=1.0, pool=1.0),
        max_retries=max_retries,
        retry_base_delay_seconds=0.5,
        retry_max_delay_seconds=10.0,
        car_data_chunk_minutes=15,
        transport=handler,
        sleeper=clock.sleep,
        rng=random.Random(42),  # noqa: S311
    )
    return client, clock


@pytest.mark.unit
async def test_retry_429_respects_retry_after_and_succeeds() -> None:
    """HTTP 429 retries honoring Retry-After and records retry_count."""
    calls = 0

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(429, headers={"Retry-After": "2.5"}, request=request)
        return httpx.Response(
            200,
            json=[
                {
                    "session_key": 11436,
                    "meeting_key": 1300,
                    "session_name": "Race",
                    "session_type": "Race",
                    "date_start": "2026-12-06T13:00:00+00:00",
                    "date_end": "2026-12-06T15:00:00+00:00",
                    "year": 2026,
                    "country_name": "United Arab Emirates",
                }
            ],
            request=request,
        )

    client, clock = _make_client(httpx.MockTransport(_handler))
    async with client:
        session = await client.resolve_session(
            year=2026,
            country_name="United Arab Emirates",
            session_name="Race",
        )
        metrics = client.get_metrics()

    assert session.session_key == 11436
    assert calls == 2
    assert metrics.retry_count == 1
    assert any(wait >= 2.5 for wait in clock.sleeps)


@pytest.mark.unit
async def test_retry_429_exhausted_raises_rate_limit_error() -> None:
    """Exhausted 429 retries raise ProviderRateLimitError."""
    calls = 0

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(429, headers={"Retry-After": "0.1"}, request=request)

    client, _ = _make_client(httpx.MockTransport(_handler), max_retries=2)
    async with client:
        with pytest.raises(ProviderRateLimitError):
            await client.fetch_weather(11436)
        assert client.get_metrics().retry_count == 2
    assert calls == 3


@pytest.mark.unit
async def test_retry_5xx_and_transient_errors_recover_or_fail_cleanly() -> None:
    """5xx and transport errors retry; exhausted timeouts raise ProviderTimeoutError."""
    attempts = 0

    def _flaky_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise httpx.ConnectError("temporary reset", request=request)
        if attempts == 2:
            return httpx.Response(503, request=request)
        return httpx.Response(200, json=[], request=request)

    client, _ = _make_client(httpx.MockTransport(_flaky_handler), max_retries=3)
    async with client:
        rows = await client.fetch_weather(11436)
        assert rows == []
        assert client.get_metrics().retry_count == 2
    assert attempts == 3

    def _timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("read timed out", request=request)

    timeout_client, _ = _make_client(httpx.MockTransport(_timeout_handler), max_retries=1)
    async with timeout_client:
        with pytest.raises(ProviderTimeoutError):
            await timeout_client.fetch_weather(11436)
        assert timeout_client.get_metrics().retry_count == 1


@pytest.mark.unit
@pytest.mark.parametrize("status_code", [401, 403])
async def test_live_session_lockout_401_403_never_retries(status_code: int) -> None:
    """HTTP 401/403 must immediately raise ProviderAuthOrLiveRestrictedError without retrying."""
    calls = 0

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(status_code, json={"detail": "Restricted"}, request=request)

    client, _ = _make_client(httpx.MockTransport(_handler), max_retries=3)
    async with client:
        with pytest.raises(ProviderAuthOrLiveRestrictedError):
            await client.fetch_drivers(11436)
        assert client.get_metrics().retry_count == 0
    assert calls == 1


@pytest.mark.unit
async def test_non_retryable_4xx_and_openf1_empty_404_handling() -> None:
    """HTTP 400 fails immediately without retry; OpenF1 empty 404 returns [] gracefully."""
    calls_400 = 0

    def _bad_req(request: httpx.Request) -> httpx.Response:
        nonlocal calls_400
        calls_400 += 1
        return httpx.Response(400, json={"detail": "Bad query"}, request=request)

    client_400, _ = _make_client(httpx.MockTransport(_bad_req), max_retries=3)
    async with client_400:
        with pytest.raises(ProviderResponseError):
            await client_400.fetch_laps(11436, 1)
    assert calls_400 == 1

    calls_empty = 0

    def _empty_404(request: httpx.Request) -> httpx.Response:
        nonlocal calls_empty
        calls_empty += 1
        return httpx.Response(404, json={"detail": "No results found."}, request=request)

    client_empty, _ = _make_client(httpx.MockTransport(_empty_404), max_retries=3)
    async with client_empty:
        pits = await client_empty.fetch_pit_stops(11436, 1)
        assert pits == []
        with pytest.raises(SessionNotFoundError):
            await client_empty.resolve_session(session_key=999999)
    assert calls_empty == 2


@pytest.mark.unit
async def test_iter_car_data_chunks_splits_windows_and_parses_telemetry() -> None:
    """35-minute range splits into 15m + 15m + 5m half-open queries and yields non-empty chunks."""
    requested_queries: list[str] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        requested_queries.append(request.url.query.decode("utf-8"))
        if len(requested_queries) == 2:
            return httpx.Response(200, json=[], request=request)
        return httpx.Response(
            200,
            json=[
                {
                    "session_key": 11436,
                    "driver_number": 3,
                    "date": "2026-12-06T13:01:00.123000+00:00",
                    "speed": 312,
                    "rpm": 11450,
                    "n_gear": 8,
                    "throttle": 100,
                    "brake": 0,
                    "drs": None,
                }
            ],
            request=request,
        )

    client, _ = _make_client(httpx.MockTransport(_handler))
    start = datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC)
    end = datetime(2026, 12, 6, 13, 35, 0, tzinfo=UTC)

    chunks = []
    async with client:
        async for chunk in client.iter_car_data_chunks(11436, 3, start, end, chunk_minutes=15):
            chunks.append(chunk)

    assert len(requested_queries) == 3
    assert (
        "date%3E=2026-12-06T13:00:00.000000Z&date%3C2026-12-06T13:15:00.000000Z"
        in (requested_queries[0])
    )
    assert (
        "date%3E=2026-12-06T13:15:00.000000Z&date%3C2026-12-06T13:30:00.000000Z"
        in (requested_queries[1])
    )
    assert (
        "date%3E=2026-12-06T13:30:00.000000Z&date%3C2026-12-06T13:35:00.000000Z"
        in (requested_queries[2])
    )
    assert len(chunks) == 2
    assert chunks[0][0].speed == 312
    assert chunks[0][0].drs is None


@pytest.mark.unit
async def test_fetch_race_control_generates_deterministic_distinct_hashes() -> None:
    """Two events at the exact same timestamp produce distinct deterministic SHA-256 hashes."""

    def _handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=[
                {
                    "session_key": 11436,
                    "date": "2026-12-06T13:10:00+00:00",
                    "category": "Flag",
                    "flag": "YELLOW",
                    "scope": "Sector",
                    "sector": 2,
                    "driver_number": None,
                    "lap_number": 5,
                    "message": "YELLOW IN TRACK SECTOR 2",
                },
                {
                    "session_key": 11436,
                    "date": "2026-12-06T13:10:00+00:00",
                    "category": "Flag",
                    "flag": "DOUBLE YELLOW",
                    "scope": "Sector",
                    "sector": 3,
                    "driver_number": None,
                    "lap_number": 5,
                    "message": "DOUBLE YELLOW IN TRACK SECTOR 3",
                },
            ],
            request=request,
        )

    client, _ = _make_client(httpx.MockTransport(_handler))
    async with client:
        first_pull = await client.fetch_race_control(11436)
        second_pull = await client.fetch_race_control(11436)

    assert len(first_pull) == 2
    assert first_pull[0].event_hash != first_pull[1].event_hash
    assert len(first_pull[0].event_hash) == 64
    assert [e.event_hash for e in first_pull] == [e.event_hash for e in second_pull]
