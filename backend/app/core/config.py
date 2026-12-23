"""Centralized, validated application configuration using pydantic-settings."""

import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AnyHttpUrl, Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from app.core.exceptions import ConfigurationError

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_TARGET_DRIVERS: tuple[str, ...] = (
    "VER",
    "HAD",
    "PIA",
    "NOR",
    "ANT",
    "RUS",
    "HAM",
    "LEC",
)
_DEFAULT_CORS_ALLOW_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
)


class Settings(BaseSettings):
    """Validated runtime settings loaded from environment variables and `.env`."""

    model_config = SettingsConfigDict(
        env_file=(_REPO_ROOT / ".env", ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application
    app_name: str = "f1-race-insights"
    app_env: Literal["development", "test", "staging", "production"] = "development"
    app_version: str = "0.1.0"
    app_host: str = "127.0.0.1"
    app_port: int = Field(default=8000, ge=1, le=65535)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    log_format: Literal["json", "console"] = "json"
    cors_allow_origins: Annotated[tuple[str, ...], NoDecode] = _DEFAULT_CORS_ALLOW_ORIGINS

    # Database (PostgreSQL + TimescaleDB) - no hardcoded credentials
    database_url: SecretStr
    test_database_url: SecretStr | None = None
    db_pool_size: int = Field(default=5, ge=1, le=100)
    db_max_overflow: int = Field(default=10, ge=0, le=100)
    db_pool_timeout_seconds: float = Field(default=30.0, gt=0.0)
    db_ready_check_timeout_seconds: float = Field(default=2.0, gt=0.0, le=30.0)
    db_echo: bool = False

    # OpenF1 Provider (Free Tier) - no hardcoded base URL
    openf1_base_url: AnyHttpUrl
    openf1_rate_limit_per_second: int = Field(default=3, ge=1, le=60)
    openf1_rate_limit_per_minute: int = Field(default=30, ge=1, le=600)
    openf1_timeout_connect_seconds: float = Field(default=5.0, gt=0.0)
    openf1_timeout_read_seconds: float = Field(default=30.0, gt=0.0)
    openf1_timeout_write_seconds: float = Field(default=10.0, gt=0.0)
    openf1_timeout_pool_seconds: float = Field(default=5.0, gt=0.0)
    openf1_max_retries: int = Field(default=5, ge=0, le=20)
    openf1_retry_base_delay_seconds: float = Field(default=0.5, gt=0.0)
    openf1_retry_max_delay_seconds: float = Field(default=30.0, gt=0.0)
    openf1_car_data_chunk_minutes: int = Field(default=15, ge=1, le=180)

    # Ingestion Defaults (V1 - 2026 Abu Dhabi GP, Top 4 Teams / 8 Drivers)
    default_season_year: int = Field(default=2026, ge=2023, le=2100)
    default_country_name: str = "United Arab Emirates"
    default_session_name: str = "Race"
    default_target_drivers: Annotated[tuple[str, ...], NoDecode] = _DEFAULT_TARGET_DRIVERS
    ingestion_upsert_batch_size: int = Field(default=1000, ge=1, le=5000)

    # Analytics Defaults
    analytics_fuel_effect_seconds_per_kg: float = Field(default=0.03, ge=0.0, le=1.0)
    analytics_fuel_burn_kg_per_lap: float = Field(default=1.65, gt=0.0, le=10.0)
    analytics_zscore_threshold: float = Field(default=2.0, gt=0.0, le=10.0)
    analytics_zscore_window: int = Field(default=6, ge=2, le=50)
    analytics_min_window_samples: int = Field(default=4, ge=2, le=50)
    analytics_ewma_alpha: float = Field(default=0.3, gt=0.0, le=1.0)

    @field_validator("log_level", mode="before")
    @classmethod
    def _normalize_log_level(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("log_format", mode="before")
    @classmethod
    def _normalize_log_format(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("database_url", "test_database_url")
    @classmethod
    def _validate_asyncpg_url(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return None
        raw = value.get_secret_value().strip()
        if not raw.startswith("postgresql+asyncpg://"):
            msg = "Database URL must use the 'postgresql+asyncpg://' scheme."
            raise ValueError(msg)
        return value

    @field_validator("cors_allow_origins", mode="before")
    @classmethod
    def _parse_cors_allow_origins(cls, value: object) -> object:
        raw_items: list[str]
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return ()
            if stripped.startswith("["):
                try:
                    parsed = json.loads(stripped)
                except json.JSONDecodeError as exc:
                    msg = "CORS_ALLOW_ORIGINS JSON value must be a valid list of origin strings."
                    raise ValueError(msg) from exc
                if not isinstance(parsed, list) or not all(
                    isinstance(item, str) for item in parsed
                ):
                    msg = "CORS_ALLOW_ORIGINS JSON value must be a list of strings."
                    raise ValueError(msg)
                raw_items = [item.strip() for item in parsed if item.strip()]
            else:
                raw_items = [part.strip() for part in stripped.split(",") if part.strip()]
        elif isinstance(value, (list, tuple)):
            raw_items = [str(part).strip() for part in value if str(part).strip()]
        else:
            return value

        normalized: list[str] = []
        for origin in raw_items:
            cleaned = origin.rstrip("/")
            if not cleaned.startswith(("http://", "https://")):
                msg = (
                    "Each origin in CORS_ALLOW_ORIGINS must start with 'http://' or 'https://' "
                    f"(got {origin!r})."
                )
                raise ValueError(msg)
            normalized.append(cleaned)
        return tuple(dict.fromkeys(normalized))

    @field_validator("default_target_drivers", mode="before")
    @classmethod
    def _parse_target_drivers(cls, value: object) -> object:
        items: list[str]
        if isinstance(value, str):
            items = [part.strip().upper() for part in value.split(",") if part.strip()]
        elif isinstance(value, (list, tuple)):
            items = [str(part).strip().upper() for part in value if str(part).strip()]
        else:
            return value
        deduped = tuple(dict.fromkeys(items))
        if not deduped:
            msg = "DEFAULT_TARGET_DRIVERS must contain at least one driver acronym."
            raise ValueError(msg)
        return deduped

    @model_validator(mode="after")
    def _validate_cross_field_constraints(self) -> "Settings":
        if self.analytics_min_window_samples > self.analytics_zscore_window:
            msg = "ANALYTICS_MIN_WINDOW_SAMPLES cannot exceed ANALYTICS_ZSCORE_WINDOW."
            raise ValueError(msg)
        if self.openf1_retry_max_delay_seconds < self.openf1_retry_base_delay_seconds:
            msg = (
                "OPENF1_RETRY_MAX_DELAY_SECONDS cannot be less than "
                "OPENF1_RETRY_BASE_DELAY_SECONDS."
            )
            raise ValueError(msg)
        if self.openf1_rate_limit_per_minute < self.openf1_rate_limit_per_second:
            msg = "OPENF1_RATE_LIMIT_PER_MINUTE cannot be less than OPENF1_RATE_LIMIT_PER_SECOND."
            raise ValueError(msg)
        return self

    @property
    def database_url_str(self) -> str:
        """Return the raw database URL for SQLAlchemy/Alembic engine creation."""
        return self.database_url.get_secret_value()

    @property
    def test_database_url_str(self) -> str | None:
        """Return the raw test database URL when configured."""
        return self.test_database_url.get_secret_value() if self.test_database_url else None

    @property
    def openf1_base_url_str(self) -> str:
        """Return the normalized OpenF1 base URL without trailing slash."""
        return str(self.openf1_base_url).rstrip("/")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Load and cache validated settings; wrap validation errors into ConfigurationError."""
    try:
        return Settings()
    except ValidationError as exc:
        raise ConfigurationError(
            "Invalid or incomplete application configuration.",
            details={"validation_errors": exc.errors(include_url=False)},
        ) from exc


def clear_settings_cache() -> None:
    """Clear the cached Settings instance (useful for isolated tests)."""
    get_settings.cache_clear()
