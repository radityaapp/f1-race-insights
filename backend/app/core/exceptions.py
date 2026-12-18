"""Application exception hierarchy (100% pure Python stdlib).

This module intentionally avoids third-party imports so `app.domain` can safely
import domain exceptions without violating the strict Dependency Rule.
"""


class AppError(Exception):
    """Base error for all expected application and domain failures."""

    default_code: str = "APP_ERROR"

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(message)
        self.code: str = code or self.default_code
        self.message: str = message
        self.details: dict[str, object] = dict(details) if details is not None else {}


class ConfigurationError(AppError):
    """Raised when required application configuration is missing or invalid."""

    default_code: str = "CONFIGURATION_ERROR"


class DomainError(AppError):
    """Base error for pure domain validation or analytics constraints."""

    default_code: str = "DOMAIN_ERROR"


class InvalidAnalyticsInputError(DomainError):
    """Raised when caller-supplied analytics parameters or inputs are invalid."""

    default_code: str = "INVALID_ANALYTICS_INPUT"


class InsufficientDataError(DomainError):
    """Raised when an operation cannot proceed due to missing required data."""

    default_code: str = "INSUFFICIENT_DATA"


class ResourceNotFoundError(AppError):
    """Base error for missing domain resources."""

    default_code: str = "RESOURCE_NOT_FOUND"


class SessionNotFoundError(ResourceNotFoundError):
    """Raised when a requested session does not exist."""

    default_code: str = "SESSION_NOT_FOUND"


class DriverNotFoundError(ResourceNotFoundError):
    """Raised when a requested driver is not found in a session."""

    default_code: str = "DRIVER_NOT_FOUND"


class IngestionRunNotFoundError(ResourceNotFoundError):
    """Raised when an ingestion run ID does not exist."""

    default_code: str = "INGESTION_RUN_NOT_FOUND"


class ConflictError(AppError):
    """Base error for state conflicts."""

    default_code: str = "CONFLICT"


class IngestionAlreadyRunningError(ConflictError):
    """Raised when a queued or running ingestion already exists for a session."""

    default_code: str = "INGESTION_ALREADY_RUNNING"


class ExternalProviderError(AppError):
    """Base error for upstream telemetry provider failures."""

    default_code: str = "EXTERNAL_PROVIDER_ERROR"


class ProviderRateLimitError(ExternalProviderError):
    """Raised when upstream rate-limit retries are exhausted."""

    default_code: str = "PROVIDER_RATE_LIMIT"


class ProviderAuthOrLiveRestrictedError(ExternalProviderError):
    """Raised when free-tier provider access is blocked (e.g. live session lockout)."""

    default_code: str = "PROVIDER_AUTH_OR_LIVE_RESTRICTED"


class ProviderTimeoutError(ExternalProviderError):
    """Raised when upstream requests time out after configured retries."""

    default_code: str = "PROVIDER_TIMEOUT"


class ProviderResponseError(ExternalProviderError):
    """Raised when upstream returns malformed payloads or unrecoverable 5xx responses."""

    default_code: str = "PROVIDER_RESPONSE_ERROR"


class DatabaseError(AppError):
    """Raised when a database connection or query fails unexpectedly."""

    default_code: str = "DATABASE_ERROR"
