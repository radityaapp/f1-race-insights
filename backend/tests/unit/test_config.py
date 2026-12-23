"""Unit tests for centralized pydantic-settings configuration."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings, clear_settings_cache, get_settings
from app.core.exceptions import ConfigurationError

_VALID_DB_URL = "postgresql+asyncpg://f1_user:super_secret_pw@127.0.0.1:5432/f1_test"
_VALID_OPENF1_URL = "https://api.openf1.org/v1/"


def _build_settings(monkeypatch: pytest.MonkeyPatch, **overrides: str) -> Settings:
    """Create an isolated Settings instance from monkeypatched env vars (ignoring `.env`)."""
    base_env = {
        "DATABASE_URL": _VALID_DB_URL,
        "OPENF1_BASE_URL": _VALID_OPENF1_URL,
    }
    base_env.update(overrides)
    for key, value in base_env.items():
        monkeypatch.setenv(key, value)
    return Settings(_env_file=None)


@pytest.mark.unit
def test_settings_loads_defaults_and_normalizes_values(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify valid env settings normalize casing, strip trailing slashes, and mask secrets."""
    settings = _build_settings(
        monkeypatch,
        LOG_LEVEL="debug",
        LOG_FORMAT="CONSOLE",
        DEFAULT_TARGET_DRIVERS="ver, had, VER, nor, ",
    )

    assert settings.log_level == "DEBUG"
    assert settings.log_format == "console"
    assert settings.default_target_drivers == ("VER", "HAD", "NOR")
    assert settings.openf1_base_url_str == "https://api.openf1.org/v1"
    assert settings.database_url_str == _VALID_DB_URL
    assert "super_secret_pw" not in repr(settings)
    assert settings.analytics_zscore_window == 6
    assert settings.analytics_min_window_samples == 4
    assert settings.openf1_rate_limit_per_second == 3
    assert settings.openf1_rate_limit_per_minute == 30
    assert settings.cors_allow_origins == (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    )


@pytest.mark.unit
def test_settings_parses_cors_origins_csv_and_json_formats(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify CORS_ALLOW_ORIGINS accepts CSV, JSON array, empty string, and strips slashes."""
    csv_settings = _build_settings(
        monkeypatch,
        CORS_ALLOW_ORIGINS="http://localhost:5173/, http://127.0.0.1:5173, http://localhost:5173",
    )
    assert csv_settings.cors_allow_origins == (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    )

    json_settings = _build_settings(
        monkeypatch,
        CORS_ALLOW_ORIGINS='["http://localhost:3000/", "https://pitwall.example.com"]',
    )
    assert json_settings.cors_allow_origins == (
        "http://localhost:3000",
        "https://pitwall.example.com",
    )

    empty_settings = _build_settings(monkeypatch, CORS_ALLOW_ORIGINS="   ")
    assert empty_settings.cors_allow_origins == ()


@pytest.mark.unit
def test_settings_rejects_invalid_cors_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify wildcard or non-HTTP origins and malformed JSON arrays fail validation."""
    with pytest.raises(ValidationError, match="CORS_ALLOW_ORIGINS"):
        _build_settings(monkeypatch, CORS_ALLOW_ORIGINS="*")

    with pytest.raises(ValidationError, match="CORS_ALLOW_ORIGINS"):
        _build_settings(monkeypatch, CORS_ALLOW_ORIGINS="localhost:5173")

    with pytest.raises(ValidationError, match="CORS_ALLOW_ORIGINS"):
        _build_settings(monkeypatch, CORS_ALLOW_ORIGINS='["unclosed')


@pytest.mark.unit
def test_settings_rejects_non_asyncpg_database_url(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify sync PostgreSQL or non-PostgreSQL schemes fail validation."""
    with pytest.raises(ValidationError, match=r"postgresql\+asyncpg://"):
        _build_settings(monkeypatch, DATABASE_URL="postgresql://user:pass@localhost:5432/db")


@pytest.mark.unit
def test_settings_rejects_min_window_greater_than_zscore_window(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify cross-field analytics window constraint is enforced."""
    with pytest.raises(ValidationError, match="ANALYTICS_MIN_WINDOW_SAMPLES"):
        _build_settings(
            monkeypatch,
            ANALYTICS_ZSCORE_WINDOW="4",
            ANALYTICS_MIN_WINDOW_SAMPLES="6",
        )


@pytest.mark.unit
def test_settings_rejects_invalid_retry_delay_bounds(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify retry max delay cannot be lower than retry base delay."""
    with pytest.raises(ValidationError, match="OPENF1_RETRY_MAX_DELAY_SECONDS"):
        _build_settings(
            monkeypatch,
            OPENF1_RETRY_BASE_DELAY_SECONDS="5.0",
            OPENF1_RETRY_MAX_DELAY_SECONDS="1.0",
        )


@pytest.mark.unit
def test_settings_rejects_invalid_rate_limit_bounds(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify per-minute rate limit cannot be lower than per-second rate limit."""
    with pytest.raises(ValidationError, match="OPENF1_RATE_LIMIT_PER_MINUTE"):
        _build_settings(
            monkeypatch,
            OPENF1_RATE_LIMIT_PER_SECOND="10",
            OPENF1_RATE_LIMIT_PER_MINUTE="5",
        )


@pytest.mark.unit
def test_settings_rejects_empty_target_drivers(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify blank DEFAULT_TARGET_DRIVERS fails validation."""
    with pytest.raises(ValidationError, match="DEFAULT_TARGET_DRIVERS"):
        _build_settings(monkeypatch, DEFAULT_TARGET_DRIVERS=" , , ")


@pytest.mark.unit
def test_get_settings_wraps_validation_error_in_configuration_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify `get_settings()` fails fast with `ConfigurationError` on invalid config."""
    clear_settings_cache()
    monkeypatch.setenv("DATABASE_URL", "sqlite:///invalid.db")
    monkeypatch.setenv("OPENF1_BASE_URL", _VALID_OPENF1_URL)

    try:
        with pytest.raises(ConfigurationError) as exc_info:
            get_settings()
        assert exc_info.value.code == "CONFIGURATION_ERROR"
        assert "validation_errors" in exc_info.value.details
    finally:
        clear_settings_cache()
