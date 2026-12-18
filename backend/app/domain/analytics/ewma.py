"""Stint-scoped EWMA trend, one-step-ahead residual, and linear degradation slope (pure stdlib)."""

import math
from collections.abc import Sequence
from dataclasses import dataclass

from app.core.exceptions import InvalidAnalyticsInputError
from app.domain.analytics.fuel_correction import sanitize_finite


@dataclass(frozen=True, slots=True)
class EwmaPoint:
    """EWMA trend value and causal one-step-ahead residual for a single lap."""

    ewma_s: float | None
    residual_s: float | None


def compute_stint_ewma(
    values: Sequence[float | None],
    *,
    alpha: float = 0.3,
) -> list[EwmaPoint]:
    """Compute EWMA and one-step-ahead residual within a single `(driver, stint)`.

    - Non-clean / `None` entries emit `(None, None)` WITHOUT resetting EWMA state.
    - First clean value initializes `ewma_0 = x_0` with `residual_0 = None`.
    - Subsequent clean values compute `residual_t = x_t - ewma_{t-1}` first so an
      anomalous lap does not pollute its own baseline, then update
      `ewma_t = alpha * x_t + (1 - alpha) * ewma_{t-1}`.
    """
    if not math.isfinite(alpha) or alpha <= 0.0 or alpha > 1.0:
        msg = "ewma_alpha must be finite and in the range (0, 1]."
        raise InvalidAnalyticsInputError(msg, details={"ewma_alpha": alpha})

    results: list[EwmaPoint] = []
    prev_ewma: float | None = None

    for raw in values:
        x = sanitize_finite(raw)
        if x is None:
            results.append(EwmaPoint(ewma_s=None, residual_s=None))
            continue

        if prev_ewma is None:
            prev_ewma = x
            results.append(EwmaPoint(ewma_s=x, residual_s=None))
            continue

        residual = sanitize_finite(x - prev_ewma)
        ewma = sanitize_finite(alpha * x + (1.0 - alpha) * prev_ewma)
        if ewma is not None:
            prev_ewma = ewma
        results.append(EwmaPoint(ewma_s=ewma, residual_s=residual))

    return results


def compute_degradation_slope(points: Sequence[tuple[int, float]]) -> float | None:
    """Compute OLS linear degradation slope (seconds/lap) for a stint when `n >= 3`.

    Guards against fewer than 3 valid samples, non-finite values, and zero denominator.
    """
    valid: list[tuple[float, float]] = []
    for lap_idx, val in points:
        clean_val = sanitize_finite(val)
        if clean_val is not None:
            valid.append((float(lap_idx), clean_val))

    n = len(valid)
    if n < 3:
        return None

    mean_x = sum(x for x, _ in valid) / n
    mean_y = sum(y for _, y in valid) / n
    denom = sum((x - mean_x) ** 2 for x, _ in valid)
    if not math.isfinite(denom) or denom <= 1e-12:
        return None

    numer = sum((x - mean_x) * (y - mean_y) for x, y in valid)
    return sanitize_finite(numer / denom)
