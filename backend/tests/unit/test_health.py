"""Offline unit tests for `/health`, `/ready`, request-ID middleware, and error handlers."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import cast

import httpx
import pytest
from pydantic import AnyHttpUrl, SecretStr
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.config import Settings
from app.core.exceptions import (
    DatabaseError,
    IngestionAlreadyRunningError,
    ProviderTimeoutError,
    SessionNotFoundError,
)
from app.infrastructure.db.session import SqlAlchemyHealthChecker
from app.main import create_app


class _FakeHealthChecker:
    """Deterministic in-memory DatabaseHealthChecker for unit tests."""

    def __init__(self, *, ready: bool) -> None:
        self.ready = ready
        self.calls = 0

    async def check_ready(self) -> bool:
        self.calls += 1
        return self.ready


class _FakeAsyncConnection:
    def __init__(self, *, error: Exception | None = None) -> None:
        self._error = error

    async def execute(self, _statement: object) -> None:
        if self._error is not None:
            raise self._error


class _FakeAsyncEngine:
    def __init__(self, *, error: Exception | None = None) -> None:
        self._error = error

    @asynccontextmanager
    async def connect(self) -> AsyncIterator[_FakeAsyncConnection]:
        yield _FakeAsyncConnection(error=self._error)


def _test_settings() -> Settings:
    return Settings(
        _env_file=None,
        app_env="test",
        database_url=SecretStr("postgresql+asyncpg://u:p@127.0.0.1:5432/test_db"),
        openf1_base_url=AnyHttpUrl("https://api.openf1.org/v1"),
        log_format="json",
    )


@pytest.mark.unit
async def test_health_endpoint_returns_ok_without_db_io() -> None:
    """`GET /health` must succeed quickly without touching the database health checker."""
    checker = _FakeHealthChecker(ready=False)
    app = create_app(settings=_test_settings(), health_checker=checker)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health", headers={"X-Request-ID": "req-health-1"})

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "f1-race-insights",
        "version": "0.1.0",
    }
    assert response.headers["X-Request-ID"] == "req-health-1"
    assert checker.calls == 0


@pytest.mark.unit
async def test_ready_endpoint_returns_200_when_db_is_up() -> None:
    """`GET /ready` returns 200 when DatabaseHealthChecker reports healthy."""
    checker = _FakeHealthChecker(ready=True)
    app = create_app(settings=_test_settings(), health_checker=checker)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ready", "checks": {"database": "ok"}}
    assert checker.calls == 1
    assert response.headers["X-Request-ID"]


@pytest.mark.unit
async def test_ready_endpoint_returns_503_when_db_is_down() -> None:
    """`GET /ready` returns 503 when DatabaseHealthChecker reports unavailable."""
    checker = _FakeHealthChecker(ready=False)
    app = create_app(settings=_test_settings(), health_checker=checker)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "not_ready", "checks": {"database": "error"}}
    assert checker.calls == 1


@pytest.mark.unit
async def test_centralized_error_handlers_return_consistent_envelopes() -> None:
    """Verify domain/provider/db exceptions and unexpected crashes map to safe JSON envelopes."""
    checker = _FakeHealthChecker(ready=True)
    app = create_app(settings=_test_settings(), health_checker=checker)

    @app.get("/_test/not-found")
    async def _raise_not_found() -> None:
        raise SessionNotFoundError("Session 9999 was not found.", details={"session_key": 9999})

    @app.get("/_test/conflict")
    async def _raise_conflict() -> None:
        raise IngestionAlreadyRunningError("Ingestion already active.", details={"session_key": 42})

    @app.get("/_test/timeout")
    async def _raise_timeout() -> None:
        raise ProviderTimeoutError("OpenF1 timed out.")

    @app.get("/_test/db-error")
    async def _raise_db_error() -> None:
        raise DatabaseError("Database connection failed.")

    @app.get("/_test/crash")
    async def _raise_crash() -> None:
        msg = "raw secret password=topsecret should never leak"
        raise RuntimeError(msg)

    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res_404 = await client.get("/_test/not-found", headers={"X-Request-ID": "req-404"})
        res_409 = await client.get("/_test/conflict")
        res_504 = await client.get("/_test/timeout")
        res_503 = await client.get("/_test/db-error")
        res_500 = await client.get("/_test/crash", headers={"X-Request-ID": "req-500"})
        res_unknown = await client.get("/does-not-exist")

    assert res_404.status_code == 404
    assert res_404.json() == {
        "error": {
            "code": "SESSION_NOT_FOUND",
            "message": "Session 9999 was not found.",
            "request_id": "req-404",
            "details": {"session_key": 9999},
        }
    }

    assert res_409.status_code == 409
    assert res_409.json()["error"]["code"] == "INGESTION_ALREADY_RUNNING"

    assert res_504.status_code == 504
    assert res_504.json()["error"]["code"] == "PROVIDER_TIMEOUT"

    assert res_503.status_code == 503
    assert res_503.json()["error"]["code"] == "DATABASE_ERROR"

    assert res_500.status_code == 500
    assert res_500.json() == {
        "error": {
            "code": "INTERNAL_SERVER_ERROR",
            "message": "An unexpected internal error occurred.",
            "request_id": "req-500",
            "details": {},
        }
    }
    assert "topsecret" not in res_500.text

    assert res_unknown.status_code == 404
    assert res_unknown.json()["error"]["code"] == "HTTP_404"


@pytest.mark.unit
async def test_sqlalchemy_health_checker_handles_ok_and_errors() -> None:
    """Verify SqlAlchemyHealthChecker returns True on SELECT 1 and False on DB/timeout errors."""
    ok_checker = SqlAlchemyHealthChecker(
        cast(AsyncEngine, _FakeAsyncEngine()),
        timeout_seconds=1.0,
    )
    assert await ok_checker.check_ready() is True

    timeout_checker = SqlAlchemyHealthChecker(
        cast(AsyncEngine, _FakeAsyncEngine(error=TimeoutError("timed out"))),
        timeout_seconds=1.0,
    )
    assert await timeout_checker.check_ready() is False

    db_err = OperationalError("SELECT 1", {}, Exception("connection refused"))
    error_checker = SqlAlchemyHealthChecker(
        cast(AsyncEngine, _FakeAsyncEngine(error=db_err)),
        timeout_seconds=1.0,
    )
    assert await error_checker.check_ready() is False
