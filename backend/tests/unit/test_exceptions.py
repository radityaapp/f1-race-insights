"""Unit tests for the pure-stdlib application exception hierarchy."""

import pytest

from app.core.exceptions import (
    AppError,
    ConfigurationError,
    ConflictError,
    DatabaseError,
    DomainError,
    DriverNotFoundError,
    ExternalProviderError,
    IngestionAlreadyRunningError,
    IngestionRunNotFoundError,
    InsufficientDataError,
    InvalidAnalyticsInputError,
    ProviderAuthOrLiveRestrictedError,
    ProviderRateLimitError,
    ProviderResponseError,
    ProviderTimeoutError,
    ResourceNotFoundError,
    SessionNotFoundError,
)


@pytest.mark.unit
@pytest.mark.parametrize(
    ("exc_cls", "parent_cls", "expected_code"),
    [
        (ConfigurationError, AppError, "CONFIGURATION_ERROR"),
        (DomainError, AppError, "DOMAIN_ERROR"),
        (InvalidAnalyticsInputError, DomainError, "INVALID_ANALYTICS_INPUT"),
        (InsufficientDataError, DomainError, "INSUFFICIENT_DATA"),
        (ResourceNotFoundError, AppError, "RESOURCE_NOT_FOUND"),
        (SessionNotFoundError, ResourceNotFoundError, "SESSION_NOT_FOUND"),
        (DriverNotFoundError, ResourceNotFoundError, "DRIVER_NOT_FOUND"),
        (IngestionRunNotFoundError, ResourceNotFoundError, "INGESTION_RUN_NOT_FOUND"),
        (ConflictError, AppError, "CONFLICT"),
        (IngestionAlreadyRunningError, ConflictError, "INGESTION_ALREADY_RUNNING"),
        (ExternalProviderError, AppError, "EXTERNAL_PROVIDER_ERROR"),
        (ProviderRateLimitError, ExternalProviderError, "PROVIDER_RATE_LIMIT"),
        (
            ProviderAuthOrLiveRestrictedError,
            ExternalProviderError,
            "PROVIDER_AUTH_OR_LIVE_RESTRICTED",
        ),
        (ProviderTimeoutError, ExternalProviderError, "PROVIDER_TIMEOUT"),
        (ProviderResponseError, ExternalProviderError, "PROVIDER_RESPONSE_ERROR"),
        (DatabaseError, AppError, "DATABASE_ERROR"),
    ],
)
def test_exception_hierarchy_and_default_codes(
    exc_cls: type[AppError],
    parent_cls: type[Exception],
    expected_code: str,
) -> None:
    """Verify every custom exception inherits properly and sets its stable default code."""
    err = exc_cls("failure message")
    assert isinstance(err, parent_cls)
    assert isinstance(err, AppError)
    assert err.code == expected_code
    assert err.message == "failure message"
    assert str(err) == "failure message"
    assert err.details == {}


@pytest.mark.unit
def test_app_error_copies_details_and_supports_code_override() -> None:
    """Verify custom code override and defensive copying of details dict."""
    raw_details: dict[str, object] = {"session_key": 9999}
    err = SessionNotFoundError(
        "Session 9999 was not found.",
        code="CUSTOM_SESSION_MISSING",
        details=raw_details,
    )
    raw_details["session_key"] = 1111

    assert err.code == "CUSTOM_SESSION_MISSING"
    assert err.details == {"session_key": 9999}
