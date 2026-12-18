"""Offline TimescaleDB integration tests for all 7 Milestone 3 FastAPI read endpoints."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.domain.ports import TelemetryProvider
from app.infrastructure.db.repositories import PostgresRaceRepository
from app.main import create_app
from app.services.ingestion_service import IngestionRequest, IngestionService
from tests.integration.conftest import (
    build_abu_dhabi_fixture_transport,
    build_offline_openf1_client,
)


async def _seed_abu_dhabi_fixture(
    settings: Settings,
    session_factory: async_sessionmaker[AsyncSession],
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
                include_car_data=True,
            )
        )


@pytest.mark.integration
async def test_all_session_read_endpoints_on_abu_dhabi_2026_fixtures(
    integration_settings: Settings,
    db_session_factory: async_sessionmaker[AsyncSession],
) -> None:
    """Exercise all 7 v1 read endpoints offline against TimescaleDB seeded with 2026 fixtures."""
    await _seed_abu_dhabi_fixture(integration_settings, db_session_factory)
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
            # 1. GET /api/v1/sessions
            list_res = await client.get("/api/v1/sessions", params={"year": 2026})
            assert list_res.status_code == 200
            list_body = list_res.json()
            assert list_body["count"] == 1
            assert list_body["sessions"][0]["session_key"] == 11436

            empty_year = await client.get("/api/v1/sessions", params={"year": 2025})
            assert empty_year.status_code == 200
            assert empty_year.json()["count"] == 0

            # 2. GET /api/v1/sessions/{session_key}
            detail_res = await client.get("/api/v1/sessions/11436")
            assert detail_res.status_code == 200
            detail = detail_res.json()
            assert detail["session"]["total_laps"] == 58
            assert detail["coverage"] == {
                "drivers_total": 22,
                "drivers_tracked": 8,
                "laps": 464,
                "stints": 22,
                "pit_stops": 14,
                "car_data": 1347,
                "race_control": 163,
                "weather": 31,
            }

            missing_sess = await client.get("/api/v1/sessions/999999")
            assert missing_sess.status_code == 404
            assert missing_sess.json()["error"]["code"] == "SESSION_NOT_FOUND"

            # 3. GET /api/v1/sessions/{session_key}/laps
            laps_all = await client.get("/api/v1/sessions/11436/laps", params={"driver": "VER"})
            assert laps_all.status_code == 200
            laps_all_body = laps_all.json()
            assert laps_all_body["count"] == 58
            assert laps_all_body["laps"][0]["lap_number"] == 1
            assert "LAP_1" in laps_all_body["laps"][0]["gate_reasons"]

            laps_clean = await client.get(
                "/api/v1/sessions/11436/laps",
                params={"driver": "VER", "stint_number": 1, "include_gated": "false"},
            )
            assert laps_clean.status_code == 200
            clean_body = laps_clean.json()
            assert clean_body["count"] > 0
            assert all(lap["is_clean"] for lap in clean_body["laps"])
            assert all(lap["stint_number"] == 1 for lap in clean_body["laps"])

            # 4. GET /api/v1/sessions/{session_key}/pace
            pace_res = await client.get(
                "/api/v1/sessions/11436/pace",
                params={"drivers": "VER,NOR", "fuel_effect_s_per_kg": 0.03, "ewma_alpha": 0.3},
            )
            assert pace_res.status_code == 200
            pace = pace_res.json()
            assert len(pace["drivers"]) == 2
            assert pace["weather_summary"]["sample_count"] == 31
            gs = pace["gating_summary"]
            assert 0 <= gs["suppressed_count"] <= gs["naive_anomaly_count"]
            for drv_pace in pace["drivers"]:
                assert drv_pace["completed_laps"] == 58
                assert len(drv_pace["stints"]) >= 2

            bad_driver = await client.get("/api/v1/sessions/11436/pace", params={"drivers": "ZZZ"})
            assert bad_driver.status_code == 404
            assert bad_driver.json()["error"]["code"] == "DRIVER_NOT_FOUND"

            bad_window = await client.get(
                "/api/v1/sessions/11436/pace",
                params={"zscore_window": 4, "min_window_samples": 6},
            )
            assert bad_window.status_code == 422
            assert bad_window.json()["error"]["code"] == "INVALID_ANALYTICS_INPUT"

            # 5. GET /api/v1/sessions/{session_key}/anomalies
            anom_res = await client.get("/api/v1/sessions/11436/anomalies")
            assert anom_res.status_code == 200
            anom = anom_res.json()
            assert anom["count"] == anom["gating_summary"]["gated_anomaly_count"]
            z_scores = [abs(a["z_score"]) for a in anom["anomalies"]]
            assert z_scores == sorted(z_scores, reverse=True)

            slow_only = await client.get(
                "/api/v1/sessions/11436/anomalies",
                params={"direction": "SLOW"},
            )
            assert slow_only.status_code == 200
            assert all(a["direction"] == "SLOW" for a in slow_only.json()["anomalies"])

            # 6. GET /api/v1/sessions/{session_key}/telemetry/compare (VER vs NOR Lap 10)
            cmp_res = await client.get(
                "/api/v1/sessions/11436/telemetry/compare",
                params={
                    "driver_a": "VER",
                    "lap_a": 10,
                    "driver_b": "NOR",
                    "lap_b": 10,
                    "num_points": 200,
                },
            )
            assert cmp_res.status_code == 200
            cmp_body = cmp_res.json()
            assert cmp_body["driver_a"]["name_acronym"] == "VER"
            assert cmp_body["driver_b"]["name_acronym"] == "NOR"
            assert cmp_body["normalization_mode"] == "sector_anchored"
            assert cmp_body["point_count"] == 200
            assert len(cmp_body["points"]) == 200
            assert cmp_body["points"][0]["distance_m"] == 0.0
            assert cmp_body["points"][-1]["distance_m"] == 5281.0
            assert all(
                pt["n_gear_a"] is None or isinstance(pt["n_gear_a"], int)
                for pt in cmp_body["points"]
            )

            # Lap without recorded car_data in compact fixture -> 422 INSUFFICIENT_DATA
            no_tel = await client.get(
                "/api/v1/sessions/11436/telemetry/compare",
                params={"driver_a": "VER", "lap_a": 40, "driver_b": "NOR", "lap_b": 40},
            )
            assert no_tel.status_code == 422
            assert no_tel.json()["error"]["code"] == "INSUFFICIENT_DATA"

            # 7. GET /api/v1/sessions/{session_key}/race-control
            rc_all = await client.get("/api/v1/sessions/11436/race-control")
            assert rc_all.status_code == 200
            assert rc_all.json()["count"] == 163

            rc_sc = await client.get(
                "/api/v1/sessions/11436/race-control",
                params={"category": "SafetyCar", "lap_start": 38, "lap_end": 39},
            )
            assert rc_sc.status_code == 200
            assert rc_sc.json()["count"] >= 2
            assert any("VSC" in ev["message"] for ev in rc_sc.json()["events"])

            rc_bad = await client.get(
                "/api/v1/sessions/11436/race-control",
                params={"lap_start": 40, "lap_end": 10},
            )
            assert rc_bad.status_code == 422
            assert rc_bad.json()["error"]["code"] == "INVALID_ANALYTICS_INPUT"
