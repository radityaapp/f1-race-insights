"""Dual token-bucket async rate limiter enforcing per-second and per-minute caps."""

import asyncio
from collections import deque
from collections.abc import Awaitable, Callable
from time import monotonic

from app.core.logging import get_logger

logger = get_logger(__name__)

ClockFn = Callable[[], float]
SleepFn = Callable[[float], Awaitable[None]]


class _WindowTokenBucket:
    """Fixed-capacity token bucket where each consumed token returns after `window_seconds`.

    Unlike a naive continuous-refill bucket (which can emit nearly 2x capacity across a
    boundary window), returning each token exactly `window_seconds` after acquisition
    mathematically guarantees at most `capacity` acquisitions in any rolling window.
    """

    def __init__(self, *, capacity: int, window_seconds: float) -> None:
        if capacity < 1:
            msg = "Token bucket capacity must be at least 1."
            raise ValueError(msg)
        if window_seconds <= 0.0:
            msg = "Token bucket window_seconds must be positive."
            raise ValueError(msg)
        self.capacity = capacity
        self.window_seconds = window_seconds
        self._acquired_at: deque[float] = deque()

    def _replenish(self, now: float) -> None:
        cutoff = now - self.window_seconds
        while self._acquired_at and self._acquired_at[0] <= cutoff:
            self._acquired_at.popleft()

    def time_until_available(self, now: float) -> float:
        """Return seconds to wait before a token is available (0.0 if available now)."""
        self._replenish(now)
        if len(self._acquired_at) < self.capacity:
            return 0.0
        oldest = self._acquired_at[0]
        return max(0.0, (oldest + self.window_seconds) - now)

    def consume(self, now: float) -> None:
        """Record consumption of one token at monotonic timestamp `now`."""
        self._replenish(now)
        self._acquired_at.append(now)


class DualTokenBucketRateLimiter:
    """Async rate limiter enforcing short (per-second) and long (per-minute) limits together."""

    def __init__(
        self,
        *,
        max_per_second: int = 3,
        max_per_minute: int = 30,
        second_window_seconds: float = 1.0,
        minute_window_seconds: float = 60.0,
        clock: ClockFn = monotonic,
        sleeper: SleepFn = asyncio.sleep,
    ) -> None:
        if max_per_minute < max_per_second:
            msg = "max_per_minute cannot be lower than max_per_second."
            raise ValueError(msg)
        self._second_bucket = _WindowTokenBucket(
            capacity=max_per_second,
            window_seconds=second_window_seconds,
        )
        self._minute_bucket = _WindowTokenBucket(
            capacity=max_per_minute,
            window_seconds=minute_window_seconds,
        )
        self._clock = clock
        self._sleeper = sleeper
        self._lock = asyncio.Lock()
        self._total_wait_seconds = 0.0

    @property
    def total_wait_ms(self) -> int:
        """Cumulative time spent sleeping for rate limits in milliseconds."""
        return round(self._total_wait_seconds * 1000.0)

    def reset_metrics(self) -> None:
        """Reset accumulated wait time metrics (does not reset active token windows)."""
        self._total_wait_seconds = 0.0

    async def acquire(self, *, endpoint: str = "") -> float:
        """Wait until both per-second and per-minute buckets allow a request.

        Returns the total number of seconds waited before acquiring a slot.
        """
        waited_total = 0.0
        async with self._lock:
            while True:
                now = self._clock()
                wait_second = self._second_bucket.time_until_available(now)
                wait_minute = self._minute_bucket.time_until_available(now)
                wait_s = max(wait_second, wait_minute)
                if wait_s <= 0.0:
                    self._second_bucket.consume(now)
                    self._minute_bucket.consume(now)
                    return waited_total

                reason = "per_minute_limit" if wait_minute >= wait_second else "per_second_limit"
                logger.info(
                    "openf1_rate_limit_wait",
                    endpoint=endpoint,
                    wait_s=round(wait_s, 3),
                    reason=reason,
                )
                await self._sleeper(wait_s)
                waited_total += wait_s
                self._total_wait_seconds += wait_s
