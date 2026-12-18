"""Unit tests for deterministic event_hash, in-batch deduplication, and safe batch sizing."""

from datetime import UTC, datetime, timedelta, timezone

import pytest

from app.domain.models import compute_race_control_event_hash
from app.infrastructure.db.mappers import (
    ASYNCPG_MAX_BIND_PARAMS,
    compute_safe_batch_size,
    deduplicate_rows,
    iter_batches,
)


@pytest.mark.unit
def test_event_hash_is_timezone_normalized_and_null_safe() -> None:
    """Equivalent timestamps in different offsets yield identical SHA-256 event hashes."""
    utc_dt = datetime(2026, 12, 6, 13, 15, 30, 500000, tzinfo=UTC)
    dubai_tz = timezone(timedelta(hours=4))
    dubai_dt = utc_dt.astimezone(dubai_tz)

    h1 = compute_race_control_event_hash(
        session_key=11436,
        recorded_at=utc_dt,
        category="SafetyCar",
        flag=None,
        scope="Track",
        sector=None,
        driver_number=None,
        lap_number=18,
        qualifying_phase=None,
        message="  SAFETY CAR DEPLOYED  ",
    )
    h2 = compute_race_control_event_hash(
        session_key=11436,
        recorded_at=dubai_dt,
        category="SafetyCar",
        flag=None,
        scope="Track",
        sector=None,
        driver_number=None,
        lap_number=18,
        qualifying_phase=None,
        message="SAFETY CAR DEPLOYED",
    )
    h3 = compute_race_control_event_hash(
        session_key=11436,
        recorded_at=utc_dt,
        category="SafetyCar",
        flag=None,
        scope="Track",
        sector=None,
        driver_number=None,
        lap_number=19,
        qualifying_phase=None,
        message="SAFETY CAR DEPLOYED",
    )

    assert len(h1) == 64
    assert h1 == h2
    assert h1 != h3


@pytest.mark.unit
def test_deduplicate_rows_uses_last_write_wins_and_counts_dropped() -> None:
    """In-batch deduplication prevents PostgreSQL CardinalityViolationError."""
    ts = datetime(2026, 12, 6, 13, 5, 0, tzinfo=UTC)
    rows: list[dict[str, object]] = [
        {"session_key": 11436, "driver_number": 3, "recorded_at": ts, "speed": 280},
        {"session_key": 11436, "driver_number": 3, "recorded_at": ts, "speed": 285},
        {"session_key": 11436, "driver_number": 1, "recorded_at": ts, "speed": 290},
    ]

    deduped, dropped = deduplicate_rows(rows, ("session_key", "driver_number", "recorded_at"))

    assert dropped == 1
    assert len(deduped) == 2
    assert deduped[0]["speed"] == 285
    assert deduped[1]["driver_number"] == 1


@pytest.mark.unit
@pytest.mark.parametrize(
    ("column_count", "configured", "expected"),
    [
        (10, 1000, 1000),
        (10, 5000, 3276),
        (15, 5000, 2184),
        (40000, 1000, 1),
        (0, 1000, 1000),
    ],
)
def test_compute_safe_batch_size_respects_asyncpg_bind_limit(
    column_count: int,
    configured: int,
    expected: int,
) -> None:
    """Batch size never exceeds asyncpg's 32,767 bind-parameter limit."""
    size = compute_safe_batch_size(column_count, configured_batch_size=configured)
    assert size == expected
    if column_count > 0:
        assert size * column_count <= max(ASYNCPG_MAX_BIND_PARAMS, column_count)


@pytest.mark.unit
def test_iter_batches_preserves_all_items() -> None:
    """Batch iterator partitions sequences without dropping or duplicating elements."""
    items = list(range(25))
    batches = list(iter_batches(items, batch_size=10))
    assert [len(b) for b in batches] == [10, 10, 5]
    assert [x for batch in batches for x in batch] == items
