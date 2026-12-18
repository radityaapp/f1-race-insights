"""Offline TimescaleDB integration tests for the `/debrief` API and `cli debrief` subcommand."""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.cli import main as cli_main
from app.core.config import Settings, clear_settings_cache
from app.domain.ports import TelemetryProvider
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.main import create_app
from app.services.ingestion_service import IngestionRequest, IngestionService
from tests.integration.conftest import (
    build_abu_dhabi_fixture_transport,
    build_offline_openf1_client,
)


async def _seed_fixture(
    settings: Settings,
    session_factory: async_sessionmaker[AsyncSession],
    *,
    include_car_data: bool = True,
) -> None:
    repo = PostgresRaceRepository(
        session_factory,
        upsert_batch_size=settings.ingestion_upsert_batch_size,
    )
    async with build_offline_openf1_client(settings) as provider:
        service = IngestionService(
            provider=provider,
            repository=repo,
            default_target_drivers=settings.default_target_drivers,
            car_data_chunk_minutes=settings.openf1_car_data_chunk_minutes,
        )
        await service.run_sync(
            IngestionRequest(
                year=2026,
                country_name="United Arab Emirates",
                session_name="Race",
                target_drivers=settings.default_target_drivers,
                include_car_data=include_car_data,
            )
        )


@pytest.mark.integration
async def test_debrief_endpoint_json_and_markdown_on_abu_dhabi_fixtures(
    integration_settings: Settings,
    db_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """`/debrief` returns strict JSON and deterministic Markdown with telemetry highlight."""
    await _seed_fixture(integration_settings, db_session_factory, include_car_data=True)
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
        asgi = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=asgi, base_url="http://test") as client:
            json_res = await client.get("/api/v1/sessions/11436/debrief")
            assert json_res.status_code == 200
            body = json_res.json()
            json.dumps(body, allow_nan=False)

            assert body["session"]["session_key"] == 11436
            assert body["total_race_laps"] == 58
            assert len(body["drivers"]) == 8
            assert body["gating_summary"] == {
                "naive_anomaly_count": 41,
                "gated_anomaly_count": 50,
                "suppressed_count": 20,
            }
            assert len(body["top_anomalies"]) == 10
            assert body["top_anomalies"][0]["name_acronym"] == "HAM"
            assert body["top_anomalies"][0]["lap_number"] == 51
            assert any("VSC DEPLOYED" in inc["message"] for inc in body["key_incidents"])
            assert not any("BLUE FLAG" in inc["message"] for inc in body["key_incidents"])

            th = body["telemetry_highlight"]
            assert th is not None
            assert th["driver_a"]["name_acronym"] == "VER"
            assert th["driver_b"]["name_acronym"] == "NOR"
            assert th["lap_a"] == 10
            assert th["lap_b"] == 10
            assert th["normalization_mode"] == "sector_anchored"
            assert th["point_count"] == 500
            assert th["delta_end_s"] == pytest.approx(0.298, abs=0.001)

            md_res_1 = await client.get(
                "/api/v1/sessions/11436/debrief",
                params={"format": "markdown"},
            )
            md_res_2 = await client.get(
                "/api/v1/sessions/11436/debrief",
                params={"format": "markdown"},
            )
            assert md_res_1.status_code == 200
            assert md_res_1.headers["content-type"].startswith("text/markdown")
            assert md_res_1.text == md_res_2.text
            assert "## 7. Personal Analytical Notes & Justifications" in md_res_1.text
            assert "\u2014" not in md_res_1.text
            assert "\u2013" not in md_res_1.text

            # Error handling cases
            not_found = await client.get("/api/v1/sessions/999999/debrief")
            assert not_found.status_code == 404
            assert not_found.json()["error"]["code"] == "SESSION_NOT_FOUND"

            partial_cmp = await client.get(
                "/api/v1/sessions/11436/debrief",
                params={"compare_driver_a": "VER"},
            )
            assert partial_cmp.status_code == 422
            assert partial_cmp.json()["error"]["code"] == "INVALID_ANALYTICS_INPUT"

            bad_fmt = await client.get(
                "/api/v1/sessions/11436/debrief",
                params={"format": "xml"},
            )
            assert bad_fmt.status_code == 422


@pytest.mark.integration
async def test_debrief_degrades_gracefully_when_session_has_no_car_data(
    integration_settings: Settings,
    db_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """Debrief still succeeds with warning when a session was ingested without car_data."""
    await _seed_fixture(integration_settings, db_session_factory, include_car_data=False)

    app = create_app(settings=integration_settings)
    async with app.router.lifespan_context(app):
        asgi = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=asgi, base_url="http://test") as client:
            res = await client.get("/api/v1/sessions/11436/debrief")
            assert res.status_code == 200
            body = res.json()
            assert body["telemetry_highlight"] is None
            assert "TELEMETRY_HIGHLIGHT_UNAVAILABLE" in body["warnings"]


@pytest.mark.integration
async def test_cli_debrief_exports_markdown_and_json_files(
    integration_settings: Settings,
    db_session_factory: async_sessionmaker[AsyncSession],
    test_database_url: str,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """`python -m app.cli debrief` exports valid deterministic Markdown and JSON artifacts."""
    await _seed_fixture(integration_settings, db_session_factory, include_car_data=True)

    monkeypatch.setenv("DATABASE_URL", test_database_url)
    monkeypatch.setenv("OPENF1_BASE_URL", "https://api.openf1.org/v1")
    clear_settings_cache()

    md_path = tmp_path / "abu-dhabi-gp-2026.md"
    json_path = tmp_path / "abu-dhabi-gp-2026.json"
    try:
        # Run CLI in a thread to avoid nested asyncio.run() inside pytest-asyncio's loop
        import asyncio

        rc_md = await asyncio.to_thread(
            cli_main,
            ["debrief", "--session-key", "11436", "--output", str(md_path)],
        )
        rc_json = await asyncio.to_thread(
            cli_main,
            [
                "debrief",
                "--session-key",
                "11436",
                "--format",
                "json",
                "--output",
                str(json_path),
            ],
        )
        rc_missing = await asyncio.to_thread(
            cli_main,
            ["debrief", "--session-key", "999999"],
        )
    finally:
        clear_settings_cache()

    assert rc_md == 0
    assert rc_json == 0
    assert rc_missing == 1

    md_text = md_path.read_text(encoding="utf-8")
    assert "# Race Debrief Draft: 2026 United Arab Emirates (Race)" in md_text
    assert "\u2014" not in md_text
    assert "\u2013" not in md_text

    parsed_json = json.loads(json_path.read_text(encoding="utf-8"))
    assert parsed_json["session"]["session_key"] == 11436
    assert parsed_json["gating_summary"]["suppressed_count"] == 20
