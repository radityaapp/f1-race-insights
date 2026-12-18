"""Deterministic offline unit tests for DualTokenBucketRateLimiter using a fake clock."""

import pytest

from app.infrastructure.providers.rate_limiter import DualTokenBucketRateLimiter


class _FakeClock:
    def __init__(self, start: float = 100.0) -> None:
        self.now = start
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


@pytest.mark.unit
async def test_rate_limiter_enforces_per_second_limit() -> None:
    """First 3 requests are immediate; 4th waits exactly until 1.0s after request #1."""
    clock = _FakeClock(start=0.0)
    limiter = DualTokenBucketRateLimiter(
        max_per_second=3,
        max_per_minute=30,
        clock=clock,
        sleeper=clock.sleep,
    )

    waits = [await limiter.acquire(endpoint="/laps") for _ in range(4)]

    assert waits[:3] == [0.0, 0.0, 0.0]
    assert waits[3] == pytest.approx(1.0)
    assert clock.sleeps == [pytest.approx(1.0)]
    assert limiter.total_wait_ms == 1000


@pytest.mark.unit
async def test_rate_limiter_enforces_per_minute_limit_without_window_overshoot() -> None:
    """Across 35 requests, never more than 3 in any 1s window or 30 in any 60s window."""
    clock = _FakeClock(start=1000.0)
    limiter = DualTokenBucketRateLimiter(
        max_per_second=3,
        max_per_minute=30,
        clock=clock,
        sleeper=clock.sleep,
    )

    acquired_times: list[float] = []
    for _ in range(35):
        await limiter.acquire(endpoint="/car_data")
        acquired_times.append(clock.now)

    # Check sliding-window invariants for every acquisition
    for idx, t in enumerate(acquired_times):
        in_last_sec = sum(1 for prev in acquired_times[: idx + 1] if t - prev < 1.0 - 1e-9)
        in_last_min = sum(1 for prev in acquired_times[: idx + 1] if t - prev < 60.0 - 1e-9)
        assert in_last_sec <= 3
        assert in_last_min <= 30

    # 30 requests finish at t = 1009.0 (10 bursts of 3 over 9s); 31st waits until t = 1060.0
    assert acquired_times[29] == pytest.approx(1009.0)
    assert acquired_times[30] == pytest.approx(1060.0)
    assert limiter.total_wait_ms == 61000


@pytest.mark.unit
async def test_rate_limiter_reset_metrics_preserves_active_window() -> None:
    """Resetting metrics clears total_wait_ms without discarding consumed tokens."""
    clock = _FakeClock(start=10.0)
    limiter = DualTokenBucketRateLimiter(
        max_per_second=2,
        max_per_minute=10,
        clock=clock,
        sleeper=clock.sleep,
    )

    await limiter.acquire()
    await limiter.acquire()
    await limiter.acquire()
    assert limiter.total_wait_ms == 1000

    limiter.reset_metrics()
    assert limiter.total_wait_ms == 0

    # Active window still tracks acquisitions at t=11.0
    await limiter.acquire()
    waited = await limiter.acquire()
    assert waited == pytest.approx(1.0)
    assert limiter.total_wait_ms == 1000


@pytest.mark.unit
def test_rate_limiter_validates_bounds() -> None:
    """Reject nonsensical bucket bounds eagerly."""
    with pytest.raises(ValueError, match="max_per_minute"):
        DualTokenBucketRateLimiter(max_per_second=5, max_per_minute=3)

    with pytest.raises(ValueError, match="capacity"):
        DualTokenBucketRateLimiter(max_per_second=0, max_per_minute=10)
