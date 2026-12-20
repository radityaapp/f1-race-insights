"""Offline unit tests for CORS middleware and deterministic OpenAPI schema export."""

import json
from pathlib import Path

import httpx
import pytest
from pydantic import AnyHttpUrl, SecretStr

from app.cli import main as cli_main
from app.core.config import Settings
from app.main import create_app, export_openapi_schema


class _FakeHealthChecker:
    async def check_ready(self) -> bool:
        return True


def _cors_settings(
    origins: tuple[str, ...] = ("http://localhost:5173", "http://127.0.0.1:5173"),
) -> Settings:
    return Settings(
        _env_file=None,
        app_env="test",
        database_url=SecretStr("postgresql+asyncpg://u:p@127.0.0.1:5432/test_db"),
        openf1_base_url=AnyHttpUrl("https://api.openf1.org/v1"),
        log_format="json",
        cors_allow_origins=origins,
    )


@pytest.mark.unit
async def test_cors_preflight_allows_configured_origin_and_methods() -> None:
    """Preflight OPTIONS from a configured Vite origin returns CORS allow headers."""
    app = create_app(settings=_cors_settings(), health_checker=_FakeHealthChecker())
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.options(
            "/api/v1/sessions",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Content-Type, X-Request-ID",
            },
        )

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"
    allow_methods = response.headers.get("access-control-allow-methods", "")
    assert "GET" in allow_methods
    assert "POST" in allow_methods
    assert "OPTIONS" in allow_methods


@pytest.mark.unit
async def test_cors_preflight_rejects_disallowed_origin() -> None:
    """Preflight OPTIONS from an untrusted origin does not receive Allow-Origin."""
    app = create_app(settings=_cors_settings(), health_checker=_FakeHealthChecker())
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.options(
            "/api/v1/sessions",
            headers={
                "Origin": "https://untrusted.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.unit
async def test_cors_headers_present_on_get_and_error_envelopes() -> None:
    """Allowed origins receive CORS + exposed X-Request-ID on both 200 and 404 responses."""
    app = create_app(settings=_cors_settings(), health_checker=_FakeHealthChecker())
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        ok_res = await client.get(
            "/health",
            headers={"Origin": "http://127.0.0.1:5173", "X-Request-ID": "req-cors-1"},
        )
        not_found_res = await client.get(
            "/does-not-exist",
            headers={"Origin": "http://127.0.0.1:5173"},
        )

    assert ok_res.status_code == 200
    assert ok_res.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
    assert "X-Request-ID" in ok_res.headers.get("access-control-expose-headers", "")
    assert ok_res.headers.get("X-Request-ID") == "req-cors-1"

    assert not_found_res.status_code == 404
    assert not_found_res.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
    assert not_found_res.json()["error"]["code"] == "HTTP_404"


@pytest.mark.unit
def test_export_openapi_schema_is_deterministic_and_offline(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """OpenAPI export works without env vars/DB and emits identical JSON across runs."""
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("OPENF1_BASE_URL", raising=False)

    schema = export_openapi_schema()
    paths = schema["paths"]
    for expected_path in (
        "/health",
        "/ready",
        "/api/v1/sessions",
        "/api/v1/sessions/{session_key}",
        "/api/v1/sessions/{session_key}/laps",
        "/api/v1/sessions/{session_key}/pace",
        "/api/v1/sessions/{session_key}/anomalies",
        "/api/v1/sessions/{session_key}/telemetry/compare",
        "/api/v1/sessions/{session_key}/race-control",
        "/api/v1/sessions/{session_key}/debrief",
        "/api/v1/ingest/sessions",
        "/api/v1/ingest/runs/{run_id}",
    ):
        assert expected_path in paths

    out_a = tmp_path / "openapi_a.json"
    out_b = tmp_path / "openapi_b.json"
    assert cli_main(["export-openapi", "--output", str(out_a)]) == 0
    assert cli_main(["export-openapi", "--output", str(out_b)]) == 0

    bytes_a = out_a.read_bytes()
    bytes_b = out_b.read_bytes()
    assert bytes_a == bytes_b
    parsed = json.loads(bytes_a.decode("utf-8"))
    assert parsed["info"]["title"] == "f1-race-insights"
    assert "ErrorEnvelope" in parsed["components"]["schemas"]
    assert "SessionDetailResponse" in parsed["components"]["schemas"]
