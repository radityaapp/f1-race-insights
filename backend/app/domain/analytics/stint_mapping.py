"""Deterministic `lap -> stint` mapping with DNF (`lap_end = NULL`) fallback (pure stdlib)."""

from collections.abc import Sequence
from dataclasses import dataclass

from app.domain.models import Lap, Stint, StintAssignment


@dataclass(frozen=True, slots=True)
class EffectiveStint:
    """Normalized stint with guaranteed concrete `[lap_start, lap_end]` bounds."""

    stint_number: int
    compound: str
    lap_start: int
    lap_end: int
    tyre_age_at_start: int | None


def resolve_effective_stints(
    laps: Sequence[Lap],
    stints: Sequence[Stint],
) -> tuple[list[EffectiveStint], tuple[str, ...]]:
    """Resolve concrete `[lap_start, effective_lap_end]` bounds for one driver's stints.

    Rules (SPEC_V1.md Section 3.2):
    1. Sort stints ascending by `stint_number`.
    2. Ignore malformed stints where `lap_start is None` (warning `MALFORMED_STINT`).
    3. Compute `effective_lap_end`:
       - Use `stint.lap_end` if present (clamped to `>= lap_start` with warning if inverted).
       - Else if a subsequent valid stint exists, use `max(lap_start, next.lap_start - 1)`.
       - Else (open final stint / DNF), use `max(max_driver_lap, lap_start)`.
    """
    warnings: list[str] = []
    sorted_stints = sorted(stints, key=lambda s: s.stint_number)
    valid_stints: list[tuple[Stint, int]] = []
    for stint in sorted_stints:
        if stint.lap_start is None:
            warnings.append("MALFORMED_STINT")
            continue
        valid_stints.append((stint, stint.lap_start))

    max_driver_lap = max((lap.lap_number for lap in laps), default=0)
    resolved: list[EffectiveStint] = []

    for idx, (stint, lap_start) in enumerate(valid_stints):
        if stint.lap_end is not None:
            if stint.lap_end < lap_start:
                warnings.append("MALFORMED_STINT")
                effective_end = lap_start
            else:
                effective_end = stint.lap_end
        elif idx + 1 < len(valid_stints):
            next_start = valid_stints[idx + 1][1]
            effective_end = max(lap_start, next_start - 1)
        else:
            effective_end = max(max_driver_lap, lap_start)

        compound = (stint.compound or "UNKNOWN").strip().upper() or "UNKNOWN"
        resolved.append(
            EffectiveStint(
                stint_number=stint.stint_number,
                compound=compound,
                lap_start=lap_start,
                lap_end=effective_end,
                tyre_age_at_start=stint.tyre_age_at_start,
            )
        )

    return resolved, tuple(dict.fromkeys(warnings))


def map_laps_to_stints(
    laps: Sequence[Lap],
    stints: Sequence[Stint],
) -> tuple[dict[int, StintAssignment], list[EffectiveStint], tuple[str, ...]]:
    """Map each lap number of a single driver to its owning stint deterministically.

    - Overlap tie-breaker: pick highest `stint_number` and record `OVERLAPPING_STINT_RANGE`.
    - Gap / unmapped lap: assign `stint_number=None`, `compound="UNKNOWN"`, and record
      `UNMAPPED_STINT_LAP`.
    """
    effective_stints, stint_warnings = resolve_effective_stints(laps, stints)
    all_warnings: list[str] = list(stint_warnings)
    assignments: dict[int, StintAssignment] = {}

    for lap in laps:
        matches = [
            stint
            for stint in effective_stints
            if stint.lap_start <= lap.lap_number <= stint.lap_end
        ]
        if not matches:
            all_warnings.append("UNMAPPED_STINT_LAP")
            assignments[lap.lap_number] = StintAssignment(
                stint_number=None,
                compound="UNKNOWN",
                warnings=("UNMAPPED_STINT_LAP",),
            )
            continue

        if len(matches) > 1:
            all_warnings.append("OVERLAPPING_STINT_RANGE")
            chosen = max(matches, key=lambda s: s.stint_number)
            assignments[lap.lap_number] = StintAssignment(
                stint_number=chosen.stint_number,
                compound=chosen.compound,
                warnings=("OVERLAPPING_STINT_RANGE",),
            )
            continue

        chosen = matches[0]
        assignments[lap.lap_number] = StintAssignment(
            stint_number=chosen.stint_number,
            compound=chosen.compound,
        )

    return assignments, effective_stints, tuple(dict.fromkeys(all_warnings))
