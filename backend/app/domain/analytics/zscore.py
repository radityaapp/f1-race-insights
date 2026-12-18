"""Causal rolling-window Z-score on EWMA residuals for sudden-spike detection (pure stdlib)."""

import math
from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass

from app.core.exceptions import InvalidAnalyticsInputError
from app.domain.analytics.fuel_correction import sanitize_finite
from app.domain.models import AnomalyDirection, AnomalyStatus

_ZERO_STD_EPSILON = 1e-9


@dataclass(frozen=True, slots=True)
class ZScorePoint:
    """Rolling-window residual Z-score evaluation for a single lap."""

    z_score: float | None
    is_anomaly: bool
    direction: AnomalyDirection | None
    status: AnomalyStatus


def compute_rolling_residual_zscores(
    residuals: Sequence[float | None],
    *,
    is_eligible: Sequence[bool],
    window: int = 6,
    min_window_samples: int = 4,
    threshold: float = 2.0,
) -> list[ZScorePoint]:
    """Evaluate causal trailing rolling-window Z-scores on one-step-ahead EWMA residuals.

    For each eligible lap `t`, mean and sample standard deviation (`ddof=1`) are computed
    strictly over the prior `[t-W, ..., t-1]` clean residuals so linear tyre degradation
    does not trigger false alarms and a sudden spike does not inflate its own baseline.
    """
    if len(residuals) != len(is_eligible):
        msg = "residuals and is_eligible sequences must have identical lengths."
        raise InvalidAnalyticsInputError(msg)
    if window < 2:
        msg = "zscore_window must be >= 2."
        raise InvalidAnalyticsInputError(msg, details={"zscore_window": window})
    if min_window_samples < 2 or min_window_samples > window:
        msg = "min_window_samples must be in [2, zscore_window]."
        raise InvalidAnalyticsInputError(
            msg,
            details={"min_window_samples": min_window_samples, "zscore_window": window},
        )
    if not math.isfinite(threshold) or threshold <= 0.0:
        msg = "z_threshold must be finite and > 0."
        raise InvalidAnalyticsInputError(msg, details={"z_threshold": threshold})

    history: deque[float] = deque(maxlen=window)
    results: list[ZScorePoint] = []

    for raw_residual, eligible in zip(residuals, is_eligible, strict=True):
        if not eligible:
            results.append(
                ZScorePoint(
                    z_score=None,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.GATED,
                )
            )
            continue

        residual = sanitize_finite(raw_residual)
        if residual is None:
            results.append(
                ZScorePoint(
                    z_score=None,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.INSUFFICIENT_DATA,
                )
            )
            continue

        n = len(history)
        if n < min_window_samples:
            results.append(
                ZScorePoint(
                    z_score=None,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.INSUFFICIENT_DATA,
                )
            )
            history.append(residual)
            continue

        mean = sum(history) / n
        variance = sum((val - mean) ** 2 for val in history) / (n - 1)
        std = math.sqrt(variance) if variance >= 0.0 and math.isfinite(variance) else float("nan")

        if not math.isfinite(std) or std <= _ZERO_STD_EPSILON:
            results.append(
                ZScorePoint(
                    z_score=None,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.ZERO_VARIANCE,
                )
            )
            history.append(residual)
            continue

        z = sanitize_finite((residual - mean) / std)
        if z is None:
            results.append(
                ZScorePoint(
                    z_score=None,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.ZERO_VARIANCE,
                )
            )
        elif z >= threshold:
            results.append(
                ZScorePoint(
                    z_score=z,
                    is_anomaly=True,
                    direction=AnomalyDirection.SLOW,
                    status=AnomalyStatus.EVALUATED,
                )
            )
        elif z <= -threshold:
            results.append(
                ZScorePoint(
                    z_score=z,
                    is_anomaly=True,
                    direction=AnomalyDirection.FAST,
                    status=AnomalyStatus.EVALUATED,
                )
            )
        else:
            results.append(
                ZScorePoint(
                    z_score=z,
                    is_anomaly=False,
                    direction=None,
                    status=AnomalyStatus.EVALUATED,
                )
            )

        history.append(residual)

    return results
