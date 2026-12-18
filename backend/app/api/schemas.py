"""Pydantic DTO schemas for FastAPI endpoints and error envelopes."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.domain.models import IngestionRun, IngestionStatus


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


class IngestSessionRequest(BaseModel):
    """Request payload for `POST /api/v1/ingest/sessions`."""

    model_config = ConfigDict(extra="forbid")

    session_key: int | None = Field(default=None, ge=1)
    year: int | None = Field(default=None, ge=2023, le=2100)
    country_name: str | None = Field(default=None, min_length=1, max_length=100)
    session_name: str | None = Field(default=None, min_length=1, max_length=64)
    drivers: list[str] | None = Field(default=None, min_length=1)
    include_car_data: bool = True

    @model_validator(mode="after")
    def _validate_selector(self) -> "IngestSessionRequest":
        lookup_fields = (self.year, self.country_name, self.session_name)
        has_any_lookup = any(field is not None for field in lookup_fields)
        has_all_lookup = all(field is not None for field in lookup_fields)

        if self.session_key is None and has_any_lookup and not has_all_lookup:
            msg = (
                "When 'session_key' is omitted, provide either all of "
                "'year', 'country_name', and 'session_name', or omit all three to use defaults."
            )
            raise ValueError(msg)
        return self


class IngestAcceptedResponse(BaseModel):
    """Immediate `202 Accepted` response returned when an ingestion run is queued."""

    model_config = ConfigDict(extra="forbid")

    run_id: UUID
    status: IngestionStatus
    session_key: int | None
    created_at: datetime
    status_url: str


class IngestionRunResponse(BaseModel):
    """Detailed ingestion run status returned by `GET /api/v1/ingest/runs/{run_id}`."""

    model_config = ConfigDict(extra="forbid")

    run_id: UUID
    session_key: int | None
    requested_year: int | None
    requested_country: str | None
    requested_session_name: str | None
    target_drivers: list[str]
    include_car_data: bool
    status: IngestionStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    row_counts: dict[str, int]
    retry_count: int
    rate_limit_wait_ms: int
    error_code: str | None
    error_message: str | None

    @classmethod
    def from_domain(cls, run: IngestionRun) -> "IngestionRunResponse":
        return cls(
            run_id=run.id,
            session_key=run.session_key,
            requested_year=run.requested_year,
            requested_country=run.requested_country,
            requested_session_name=run.requested_session_name,
            target_drivers=list(run.target_drivers),
            include_car_data=run.include_car_data,
            status=run.status,
            created_at=run.created_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            duration_ms=run.duration_ms,
            row_counts=dict(run.row_counts),
            retry_count=run.retry_count,
            rate_limit_wait_ms=run.rate_limit_wait_ms,
            error_code=run.error_code,
            error_message=run.error_message,
        )
