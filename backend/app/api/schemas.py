"""Pydantic DTO schemas for FastAPI endpoints and error envelopes."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class HealthResponse(BaseModel):
    """Liveness probe response (`GET /health`)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"]
    service: str
    version: str


class ReadyChecks(BaseModel):
    """Component check statuses returned by `GET /ready`."""

    model_config = ConfigDict(extra="forbid")

    database: Literal["ok", "error"]


class ReadyResponse(BaseModel):
    """Readiness probe response (`GET /ready`)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ready", "not_ready"]
    checks: ReadyChecks


class ErrorDetail(BaseModel):
    """Standard machine-readable error payload."""

    model_config = ConfigDict(extra="forbid")

    code: str
    message: str
    request_id: str | None = None
    details: dict[str, object] = Field(default_factory=dict)


class ErrorEnvelope(BaseModel):
    """Consistent JSON error envelope returned for all 4xx/5xx responses."""

    model_config = ConfigDict(extra="forbid")

    error: ErrorDetail
