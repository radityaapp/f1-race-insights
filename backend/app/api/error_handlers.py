"""Centralized FastAPI exception handlers producing consistent JSON envelopes."""

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.schemas import ErrorDetail, ErrorEnvelope
from app.core.exceptions import (
    AppError,
    ConflictError,
    DatabaseError,
    DomainError,
    ExternalProviderError,
    InsufficientDataError,
    InvalidAnalyticsInputError,
    ProviderAuthOrLiveRestrictedError,
    ProviderRateLimitError,
    ProviderResponseError,
    ProviderTimeoutError,
    ResourceNotFoundError,
)
from app.core.logging import get_logger

logger = get_logger(__name__)

_EXCEPTION_STATUS_MAP: tuple[tuple[type[AppError], int, str], ...] = (
    (InvalidAnalyticsInputError, status.HTTP_422_UNPROCESSABLE_CONTENT, "warning"),
    (InsufficientDataError, status.HTTP_422_UNPROCESSABLE_CONTENT, "info"),
    (DomainError, status.HTTP_422_UNPROCESSABLE_CONTENT, "warning"),
    (ResourceNotFoundError, status.HTTP_404_NOT_FOUND, "info"),
    (ConflictError, status.HTTP_409_CONFLICT, "warning"),
    (ProviderTimeoutError, status.HTTP_504_GATEWAY_TIMEOUT, "error"),
    (ProviderAuthOrLiveRestrictedError, status.HTTP_503_SERVICE_UNAVAILABLE, "warning"),
    (ProviderRateLimitError, status.HTTP_503_SERVICE_UNAVAILABLE, "error"),
    (ProviderResponseError, status.HTTP_502_BAD_GATEWAY, "error"),
    (ExternalProviderError, status.HTTP_502_BAD_GATEWAY, "error"),
    (DatabaseError, status.HTTP_503_SERVICE_UNAVAILABLE, "error"),
)


def _get_request_id(request: Request) -> str | None:
    raw = getattr(request.state, "request_id", None)
    return raw if isinstance(raw, str) else None


def _resolve_app_error_meta(exc: AppError) -> tuple[int, str]:
    for exc_type, http_status, log_level in _EXCEPTION_STATUS_MAP:
        if isinstance(exc, exc_type):
            return http_status, log_level
    return status.HTTP_500_INTERNAL_SERVER_ERROR, "error"


def _build_error_response(
    *,
    http_status: int,
    code: str,
    message: str,
    request_id: str | None,
    details: dict[str, object] | None = None,
) -> JSONResponse:
    envelope = ErrorEnvelope(
        error=ErrorDetail(
            code=code,
            message=message,
            request_id=request_id,
            details=details or {},
        )
    )
    return JSONResponse(status_code=http_status, content=envelope.model_dump())


async def app_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """Translate domain and application AppError subclasses into JSON envelopes."""
    if not isinstance(exc, AppError):
        return await unhandled_exception_handler(request, exc)

    http_status, log_level = _resolve_app_error_meta(exc)
    request_id = _get_request_id(request)
    log_fn = getattr(logger, log_level, logger.error)
    log_fn(
        "application_error",
        error_code=exc.code,
        http_status=http_status,
        path=request.url.path,
        error_type=type(exc).__name__,
    )
    return _build_error_response(
        http_status=http_status,
        code=exc.code,
        message=exc.message,
        request_id=request_id,
        details=exc.details,
    )


async def validation_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """Translate FastAPI request validation failures into the standard error envelope."""
    request_id = _get_request_id(request)
    errors: list[object] = []
    if isinstance(exc, RequestValidationError):
        errors = list(exc.errors())
    logger.warning(
        "request_validation_failed",
        path=request.url.path,
        error_count=len(errors),
    )
    return _build_error_response(
        http_status=status.HTTP_422_UNPROCESSABLE_CONTENT,
        code="REQUEST_VALIDATION_ERROR",
        message="Request parameters or payload failed validation.",
        request_id=request_id,
        details={"errors": errors},
    )


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Translate Starlette/FastAPI HTTPException into the standard error envelope."""
    if not isinstance(exc, StarletteHTTPException):
        return await unhandled_exception_handler(request, exc)

    request_id = _get_request_id(request)
    message = exc.detail if isinstance(exc.detail, str) else "HTTP error occurred."
    logger.info(
        "http_exception",
        http_status=exc.status_code,
        path=request.url.path,
    )
    return _build_error_response(
        http_status=exc.status_code,
        code=f"HTTP_{exc.status_code}",
        message=message,
        request_id=request_id,
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Log unexpected exceptions with full trace while returning a safe generic envelope."""
    request_id = _get_request_id(request)
    logger.error(
        "unhandled_exception",
        path=request.url.path,
        error_type=type(exc).__name__,
        exc_info=exc,
    )
    return _build_error_response(
        http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        code="INTERNAL_SERVER_ERROR",
        message="An unexpected internal error occurred.",
        request_id=request_id,
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Attach all centralized exception handlers to the FastAPI application."""
    app.add_exception_handler(AppError, app_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)
