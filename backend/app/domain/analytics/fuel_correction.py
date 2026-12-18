"""Fuel-mass lap-time normalization (100% pure Python stdlib)."""

import math

from app.core.exceptions import InvalidAnalyticsInputError


def sanitize_finite(value: float | None) -> float | None:
    """Convert None, NaN, or +/-Infinity safely to None."""
    if value is None or not math.isfinite(value):
        return None
    return value


def compute_fuel_corrected_lap_time(
    lap_duration_s: float | None,
    *,
    lap_number: int,
    total_race_laps: int,
    fuel_effect_s_per_kg: float = 0.03,
    fuel_burn_kg_per_lap: float = 1.65,
) -> float | None:
    """Normalize raw lap duration to a zero-fuel reference at the finish line.

    Formula:
        remaining_laps    = max(0, total_race_laps - lap_number)
        remaining_fuel_kg = remaining_laps * fuel_burn_kg_per_lap
        fuel_corrected_s  = lap_duration_s - (remaining_fuel_kg * fuel_effect_s_per_kg)
    """
    if not math.isfinite(fuel_effect_s_per_kg) or fuel_effect_s_per_kg < 0.0:
        msg = "fuel_effect_s_per_kg must be finite and >= 0."
        raise InvalidAnalyticsInputError(
            msg, details={"fuel_effect_s_per_kg": fuel_effect_s_per_kg}
        )
    if not math.isfinite(fuel_burn_kg_per_lap) or fuel_burn_kg_per_lap <= 0.0:
        msg = "fuel_burn_kg_per_lap must be finite and > 0."
        raise InvalidAnalyticsInputError(
            msg, details={"fuel_burn_kg_per_lap": fuel_burn_kg_per_lap}
        )

    clean_duration = sanitize_finite(lap_duration_s)
    if clean_duration is None or clean_duration <= 0.0:
        return None

    remaining_laps = max(0, total_race_laps - lap_number)
    remaining_fuel_kg = remaining_laps * fuel_burn_kg_per_lap
    corrected = clean_duration - (remaining_fuel_kg * fuel_effect_s_per_kg)
    return sanitize_finite(corrected)
