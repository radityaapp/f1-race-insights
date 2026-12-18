"""Offline TimescaleDB integration tests for idempotent ingestion and async 202 API."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.domain.models import IngestionStatus, SessionInfo
from app.domain.ports import TelemetryProvider
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.main import create_app
from app.services.ingestion_service import IngestionRequest, IngestionService
from tests.integration.conftest import (
    build_abu_dhabi_fixture_transport,
    build_offline_openf1_client,
)

_DATA_TABLES = (
    "sessions",
    "drivers",
    "race_control",
    "weather",
    "laps",
    "stints",
    "pit_stops",
    "car_data",
)


async def _table_counts(engine: AsyncEngine) -> dict[str, int]:
    counts: dict[str, int] = {}
    async with engine.connect() as conn:
        for table in _DATA_TABLES:
            val = await conn.scalar(text(f"SELECT COUNT(*) FROM {table}"))  # noqa: S608
            counts[table] = int(val or 0)
    return counts


@pytest.mark.integration
async def test_double_ingestion_is_100_percent_idempotent(
    integration_settings: Settings,
    db_engine: AsyncEngine,
    db_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """Running full fixture ingestion twice produces identical row counts in every table."""
    repo = PostgresRaceRepository(
        db_session_factory,
        upsert_batch_size=integration_settings.ingestion_upsert_batch_size,
    )
    request = IngestionRequest(
        year=2026,
        country_name="United Arab Emirates",
        session_name="Race",
        target_drivers=integration_settings.default_target_drivers,
        include_car_data=True,
    )

    async with build_offline_openf1_client(integration_settings) as provider:
        service = IngestionService(
            provider=provider,
            repository=repo,
            default_target_drivers=integration_settings.default_target_drivers,
            car_data_chunk_minutes=integration_settings.openf1_car_data_chunk_minutes,
        )
        run1 = await service.run_sync(request)
        counts_after_run1 = await _table_counts(db_engine)

        run2 = await service.run_sync(request)
        counts_after_run2 = await _table_counts(db_engine)

    assert run1.status == IngestionStatus.SUCCEEDED
    assert run2.status == IngestionStatus.SUCCEEDED
    assert run1.session_key == 11436
    assert run2.session_key == 11436

    assert counts_after_run1 == {
        "sessions": 1,
        "drivers": 22,
        "race_control": 163,
        "weather": 31,
        "laps": 464,
        "stints": 22,
        "pit_stops": 14,
        "car_data": 1347,
    }
    assert counts_after_run2 == counts_after_run1

    stored_session = await repo.get_session(11436)
    assert stored_session is not None
    assert stored_session.total_laps == 58

    tracked_drivers = await repo.get_drivers(11436, tracked_only=True)
    assert {d.name_acronym for d in tracked_drivers} == set(
        integration_settings.default_target_drivers
    )


@pytest.mark.integration
async def test_api_post_ingest_returns_202_accepted_and_polls_status(
    integration_settings: Settings,
    db_engine: AsyncEngine,
) -> None:
    """`POST /api/v1/ingest/sessions` returns 202 + run_id and completes via BackgroundTasks."""
    transport_fixture = build_abu_dhabi_fixture_transport()

    @asynccontextmanager
    async def _provider_factory() -> AsyncIterator[TelemetryProvider]:
        async with build_offline_openf1_client(integration_settings, transport_fixture) as client:
            yield client

    app = create_app(
        settings=integration_settings,
        provider_context_factory=_provider_factory,
    )

    async with app.router.lifespan_context(app):
        asgi_transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=asgi_transport, base_url="http://test") as client:
            post_res = await client.post(
                "/api/v1/ingest/sessions",
                json={
                    "year": 2026,
                    "country_name": "United Arab Emirates",
                    "session_name": "Race",
                    "include_car_data": True,
                },
            )
            assert post_res.status_code == 202
            accepted = post_res.json()
            assert accepted["status"] == "queued"
            run_id = accepted["run_id"]
            assert accepted["status_url"] == f"/api/v1/ingest/runs/{run_id}"

            poll_res = await client.get(accepted["status_url"])
            assert poll_res.status_code == 200
            run_payload = poll_res.json()
            assert run_payload["run_id"] == run_id
            assert run_payload["status"] == "succeeded"
            assert run_payload["session_key"] == 11436
            assert run_payload["row_counts"]["laps"] == 464
            assert run_payload["row_counts"]["car_data"] == 1347
            assert run_payload["duration_ms"] >= 0

            missing_res = await client.get(f"/api/v1/ingest/runs/{uuid4()}")
            assert missing_res.status_code == 404
            assert missing_res.json()["error"]["code"] == "INGESTION_RUN_NOT_FOUND"

    counts = await _table_counts(db_engine)
    assert counts["car_data"] == 1347


@pytest.mark.integration
async def test_active_session_conflict_returns_409_and_startup_recovers_stale_runs(
    integration_settings: Settings,
    db_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """Duplicate active session run returns 409; lifespan startup marks stale runs failed."""
    repo = PostgresRaceRepository(db_session_factory)
    await repo.upsert_session(
        SessionInfo(
            session_key=11436,
            meeting_key=1300,
            session_name="Race",
            session_type="Race",
            date_start=datetime(2026, 12, 6, 13, 0, 0, tzinfo=UTC),
            year=2026,
            country_name="United Arab Emirates",
        )
    )
    stale_run_id = uuid4()
    await repo.create_ingestion_run(
        run_id=stale_run_id,
        session_key=11436,
        target_drivers=("VER", "NOR"),
        include_car_data=False,
    )

    # Without lifespan recovery yet, a second queued run for session 11436 triggers 409 Conflict.
    @asynccontextmanager
    async def _provider_factory() -> AsyncIterator[TelemetryProvider]:
        async with build_offline_openf1_client(integration_settings) as client:
            yield client

    app = create_app(
        settings=integration_settings,
        provider_context_factory=_provider_factory,
    )
    app.state.repository_factory = lambda: repo

    asgi_transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=asgi_transport, base_url="http://test") as client:
        conflict_res = await client.post(
            "/api/v1/ingest/sessions",
            json={"session_key": 11436, "include_car_data": False},
        )
        assert conflict_res.status_code == 409
        assert conflict_res.json()["error"]["code"] == "INGESTION_ALREADY_RUNNING"

    # Now run lifespan startup: stale queued run must be marked failed (PROCESS_INTERRUPTED).
    fresh_app = create_app(
        settings=integration_settings,
        provider_context_factory=_provider_factory,
    )
    async with fresh_app.router.lifespan_context(fresh_app):
        recovered = await repo.get_ingestion_run(stale_run_id)
        assert recovered is not None
        assert recovered.status == IngestionStatus.FAILED
        assert recovered.error_code == "PROCESS_INTERRUPTED"
        assert recovered.finished_at is not None


@pytest.mark.integration
async def test_background_ingestion_records_provider_lockout_on_run(
    integration_settings: Settings,
) -> None:
    """When OpenF1 returns 403 in BackgroundTasks, run transitions to failed with error_code."""

    def _forbidden_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"detail": "Live session active"}, request=request)

    @asynccontextmanager
    async def _locked_provider_factory() -> AsyncIterator[TelemetryProvider]:
        async with build_offline_openf1_client(
            integration_settings,
            httpx.MockTransport(_forbidden_handler),
        ) as client:
            yield client

    app = create_app(
        settings=integration_settings,
        provider_context_factory=_locked_provider_factory,
    )

    async with app.router.lifespan_context(app):
        asgi_transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=asgi_transport, base_url="http://test") as client:
            post_res = await client.post(
                "/api/v1/ingest/sessions",
                json={"year": 2026, "country_name": "United Arab Emirates", "session_name": "Race"},
            )
            assert post_res.status_code == 202
            status_url = post_res.json()["status_url"]

            poll_res = await client.get(status_url)
            assert poll_res.status_code == 200
            body = poll_res.json()
            assert body["status"] == "failed"
            assert body["error_code"] == "PROVIDER_AUTH_OR_LIVE_RESTRICTED"
            assert body["finished_at"] is not None
