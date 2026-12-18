"""Fixtures for offline PostgreSQL/TimescaleDB integration tests using TEST_DATABASE_URL."""

import json
import os
import random
import subprocess
import sys
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import httpx
import pytest
from pydantic import AnyHttpUrl, SecretStr
from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import Settings, get_settings
from app.infrastructure.db.session import create_session_factory
from app.infrastructure.providers.openf1_client import OpenF1Client
from app.infrastructure.providers.rate_limiter import DualTokenBucketRateLimiter

BACKEND_ROOT = Path(__file__).resolve().parents[2]
FIXTURES_DIR = BACKEND_ROOT / "tests" / "fixtures" / "abu_dhabi_2026"


def _resolve_test_database_url() -> str:
    env_url = os.environ.get("TEST_DATABASE_URL")
    if env_url:
        return env_url
    configured = get_settings().test_database_url_str
    if not configured:
        pytest.skip("TEST_DATABASE_URL is not configured for integration tests.")
    return configured


def _assert_safe_test_db_name(db_url: str) -> None:
    db_name = urlparse(db_url).path.lstrip("/")
    if not db_name.endswith("_test"):
        msg = (
            f"Refusing to run destructive integration tests against non-test database '{db_name}'."
        )
        raise RuntimeError(msg)


@pytest.fixture(scope="session")
def test_database_url() -> str:
    """Resolve TEST_DATABASE_URL and ensure Alembic schema is migrated to head once."""
    url = _resolve_test_database_url()
    _assert_safe_test_db_name(url)

    env = os.environ.copy()
    env["DATABASE_URL"] = url
    result = subprocess.run(  # noqa: S603
        [
            sys.executable,
            "-m",
            "alembic",
            "-c",
            str(BACKEND_ROOT / "alembic.ini"),
            "upgrade",
            "head",
        ],
        cwd=str(BACKEND_ROOT),
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        msg = f"Alembic upgrade head failed on TEST_DATABASE_URL:\n{result.stderr}\n{result.stdout}"
        raise RuntimeError(msg)
    return url


@pytest.fixture
def integration_settings(test_database_url: str) -> Settings:
    """Isolated Settings pointing exclusively at TEST_DATABASE_URL."""
    return Settings(
        _env_file=None,
        app_env="test",
        database_url=SecretStr(test_database_url),
        test_database_url=SecretStr(test_database_url),
        openf1_base_url=AnyHttpUrl("https://api.openf1.org/v1"),
        log_format="json",
        ingestion_upsert_batch_size=250,
        openf1_car_data_chunk_minutes=15,
    )


@pytest.fixture
async def db_engine(test_database_url: str) -> AsyncIterator[AsyncEngine]:
    """Provide a clean migrated test database engine with all tables truncated per test."""
    engine = create_async_engine(test_database_url, pool_pre_ping=True)
    try:
        async with engine.begin() as conn:
            await conn.execute(
                text(
                    "TRUNCATE TABLE ingestion_runs, weather, race_control, "
                    "car_data, pit_stops, stints, laps, drivers, sessions CASCADE"
                )
            )
        yield engine
    finally:
        await engine.dispose()


@pytest.fixture
def db_session_factory(db_engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Async session factory bound to the clean test database engine."""
    return create_session_factory(db_engine)


def _parse_iso(raw: str) -> datetime:
    normalized = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
    parsed = datetime.fromisoformat(normalized)
    return parsed.astimezone(UTC) if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _load_fixture_json(filename: str) -> list[dict[str, object]]:
    raw = json.loads((FIXTURES_DIR / filename).read_text(encoding="utf-8"))
    assert isinstance(raw, list)
    return raw


def build_abu_dhabi_fixture_transport() -> httpx.MockTransport:
    """Create an offline httpx.MockTransport serving recorded 2026 Abu Dhabi GP JSON fixtures."""
    datasets: dict[str, list[dict[str, object]]] = {
        "/v1/sessions": _load_fixture_json("sessions.json"),
        "/v1/drivers": _load_fixture_json("drivers.json"),
        "/v1/race_control": _load_fixture_json("race_control.json"),
        "/v1/weather": _load_fixture_json("weather.json"),
        "/v1/laps": _load_fixture_json("laps.json"),
        "/v1/stints": _load_fixture_json("stints.json"),
        "/v1/pit": _load_fixture_json("pit.json"),
        "/v1/car_data": _load_fixture_json("car_data.json"),
    }

    def _handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path not in datasets:
            return httpx.Response(404, json={"detail": "Not found"}, request=request)

        rows = list(datasets[path])
        raw_query = request.url.query.decode("utf-8")

        # Handle OpenF1 comparison operators `date>=...` and `date<...` on /v1/car_data
        date_gte: datetime | None = None
        date_lt: datetime | None = None
        standard_parts: list[str] = []
        for token in raw_query.split("&"):
            if not token:
                continue
            decoded = unquote(token)
            if decoded.startswith("date>="):
                date_gte = _parse_iso(decoded.removeprefix("date>="))
            elif decoded.startswith("date<"):
                date_lt = _parse_iso(decoded.removeprefix("date<"))
            else:
                standard_parts.append(token)

        parsed_params = parse_qs("&".join(standard_parts))
        for key, values in parsed_params.items():
            target = values[0]
            rows = [r for r in rows if str(r.get(key)) == target]

        if date_gte is not None or date_lt is not None:
            filtered: list[dict[str, object]] = []
            for row in rows:
                raw_date = row.get("date")
                if not isinstance(raw_date, str):
                    continue
                dt = _parse_iso(raw_date)
                if date_gte is not None and dt < date_gte:
                    continue
                if date_lt is not None and dt >= date_lt:
                    continue
                filtered.append(row)
            rows = filtered

        if not rows and path in {"/v1/car_data", "/v1/pit"}:
            return httpx.Response(404, json={"detail": "No results found."}, request=request)
        return httpx.Response(200, json=rows, request=request)

    return httpx.MockTransport(_handler)


def build_offline_openf1_client(
    settings: Settings,
    transport: httpx.AsyncBaseTransport | None = None,
) -> OpenF1Client:
    """Create an offline OpenF1Client backed by recorded fixtures with instant fake sleeps."""
    fake_now = 0.0

    def _clock() -> float:
        return fake_now

    async def _sleep(seconds: float) -> None:
        nonlocal fake_now
        fake_now += seconds

    limiter = DualTokenBucketRateLimiter(
        max_per_second=100,
        max_per_minute=1000,
        clock=_clock,
        sleeper=_sleep,
    )
    return OpenF1Client.from_settings(
        settings,
        transport=transport or build_abu_dhabi_fixture_transport(),
        rate_limiter=limiter,
        sleeper=_sleep,
        rng=random.Random(7),  # noqa: S311
    )
