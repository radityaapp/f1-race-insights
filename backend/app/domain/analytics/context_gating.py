"""Context gating for F1 laps using full-session race control and pit events (pure stdlib)."""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from app.domain.models import GateReason, Lap, RaceControlEvent

_UNCLOSED_YELLOW_CAP = timedelta(seconds=120)
_VSC_ENDING_GRACE = timedelta(seconds=20)
_SC_ENDING_GRACE = timedelta(seconds=90)

_TRACK_GATE_PRIORITY: tuple[GateReason, ...] = (
    GateReason.RED_FLAG,
    GateReason.SAFETY_CAR,
    GateReason.VSC,
    GateReason.DOUBLE_YELLOW,
    GateReason.YELLOW_FLAG,
)


@dataclass(frozen=True, slots=True)
class TrackStatusInterval:
    """Active neutralization or flag interval derived from `race_control`."""

    reason: GateReason
    start_at: datetime
    end_at: datetime | None
    lap_start: int | None
    lap_end: int | None


@dataclass(frozen=True, slots=True)
class GatingEvaluation:
    """Result of evaluating a single lap against all context-gating rules."""

    is_clean: bool
    gate_reasons: tuple[GateReason, ...]
    warnings: tuple[str, ...] = ()


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _classify_event_sort_rank(event: RaceControlEvent) -> int:
    """Process CLEAR/GREEN before newly opened flags sharing the exact same timestamp."""
    flag = (event.flag or "").strip().upper()
    if flag in {"CLEAR", "GREEN"}:
        return 0
    return 1


def _is_track_clear(event: RaceControlEvent) -> bool:
    flag = (event.flag or "").strip().upper()
    scope = (event.scope or "").strip().upper()
    msg = event.message.strip().upper()
    if scope == "TRACK" and flag in {"CLEAR", "GREEN"}:
        return True
    return "TRACK CLEAR" in msg


def _is_red_flag_start(event: RaceControlEvent) -> bool:
    flag = (event.flag or "").strip().upper()
    msg = event.message.strip().upper()
    return flag == "RED" or "RED FLAG" in msg


def _is_red_flag_end(event: RaceControlEvent) -> bool:
    flag = (event.flag or "").strip().upper()
    msg = event.message.strip().upper()
    return _is_track_clear(event) or flag == "GREEN" or "SESSION RESUMED" in msg


def _is_vsc_start(event: RaceControlEvent) -> bool:
    msg = event.message.strip().upper()
    return "VSC DEPLOYED" in msg or "VIRTUAL SAFETY CAR DEPLOYED" in msg


def _is_vsc_ending(event: RaceControlEvent) -> bool:
    msg = event.message.strip().upper()
    return "VSC ENDING" in msg or "VIRTUAL SAFETY CAR ENDING" in msg


def _is_sc_start(event: RaceControlEvent) -> bool:
    msg = event.message.strip().upper()
    if "VIRTUAL" in msg or "VSC" in msg:
        return False
    return "SAFETY CAR DEPLOYED" in msg


def _is_sc_ending(event: RaceControlEvent) -> bool:
    msg = event.message.strip().upper()
    if "VIRTUAL" in msg or "VSC" in msg:
        return False
    return "SAFETY CAR IN THIS LAP" in msg


def build_track_status_intervals(
    events: Sequence[RaceControlEvent],
) -> list[TrackStatusInterval]:
    """Convert full-session race control messages into neutralization time intervals."""
    if not events:
        return []

    ordered = sorted(
        events,
        key=lambda ev: (_to_utc(ev.recorded_at), _classify_event_sort_rank(ev), ev.event_hash),
    )

    intervals: list[TrackStatusInterval] = []
    # Active map keyed by (GateReason, scope_key) -> (start_at, lap_start, ending_at)
    active: dict[tuple[GateReason, str], tuple[datetime, int | None, datetime | None]] = {}

    def _close_key(key: tuple[GateReason, str], end_at: datetime, lap_end: int | None) -> None:
        started = active.pop(key, None)
        if started is None:
            return
        start_at, lap_start, _ending = started
        intervals.append(
            TrackStatusInterval(
                reason=key[0],
                start_at=start_at,
                end_at=max(start_at, end_at),
                lap_start=lap_start,
                lap_end=lap_end if lap_end is not None else lap_start,
            )
        )

    def _close_reason(reason: GateReason, end_at: datetime, lap_end: int | None) -> None:
        matching = [k for k in active if k[0] == reason]
        for key in matching:
            _close_key(key, end_at, lap_end)

    for event in ordered:
        ts = _to_utc(event.recorded_at)
        flag = (event.flag or "").strip().upper()
        scope = (event.scope or "").strip().upper()
        lap_num = event.lap_number

        if _is_track_clear(event):
            for key in list(active):
                _close_key(key, ts, lap_num)
            continue

        if flag == "CLEAR" and scope == "SECTOR" and event.sector is not None:
            sector_key = f"SECTOR:{event.sector}"
            _close_key((GateReason.YELLOW_FLAG, sector_key), ts, lap_num)
            _close_key((GateReason.DOUBLE_YELLOW, sector_key), ts, lap_num)
            continue

        if _is_red_flag_end(event) and (GateReason.RED_FLAG, "TRACK") in active:
            _close_reason(GateReason.RED_FLAG, ts, lap_num)

        if _is_red_flag_start(event):
            active.setdefault((GateReason.RED_FLAG, "TRACK"), (ts, lap_num, None))
            continue

        if _is_vsc_start(event):
            active.setdefault((GateReason.VSC, "TRACK"), (ts, lap_num, None))
            continue

        if _is_vsc_ending(event):
            existing = active.get((GateReason.VSC, "TRACK"))
            if existing is not None:
                active[(GateReason.VSC, "TRACK")] = (existing[0], existing[1], ts)
            continue

        if _is_sc_start(event):
            active.setdefault((GateReason.SAFETY_CAR, "TRACK"), (ts, lap_num, None))
            continue

        if _is_sc_ending(event):
            existing = active.get((GateReason.SAFETY_CAR, "TRACK"))
            if existing is not None:
                active[(GateReason.SAFETY_CAR, "TRACK")] = (existing[0], existing[1], ts)
            continue

        if flag in {"YELLOW", "DOUBLE YELLOW"} and scope in {"", "TRACK", "SECTOR"}:
            reason = GateReason.DOUBLE_YELLOW if flag == "DOUBLE YELLOW" else GateReason.YELLOW_FLAG
            scope_key = (
                f"SECTOR:{event.sector}"
                if scope == "SECTOR" and event.sector is not None
                else "TRACK"
            )
            active.setdefault((reason, scope_key), (ts, lap_num, None))

    # Close any intervals that never received an explicit TRACK CLEAR
    for key, (start_at, lap_start, ending_at) in list(active.items()):
        reason = key[0]
        if reason == GateReason.VSC and ending_at is not None:
            fallback_end: datetime | None = ending_at + _VSC_ENDING_GRACE
        elif reason == GateReason.SAFETY_CAR and ending_at is not None:
            fallback_end = ending_at + _SC_ENDING_GRACE
        elif reason in {GateReason.YELLOW_FLAG, GateReason.DOUBLE_YELLOW}:
            fallback_end = start_at + _UNCLOSED_YELLOW_CAP
        else:
            fallback_end = None

        intervals.append(
            TrackStatusInterval(
                reason=reason,
                start_at=start_at,
                end_at=fallback_end,
                lap_start=lap_start,
                lap_end=lap_start,
            )
        )

    intervals.sort(key=lambda iv: iv.start_at)
    return intervals


def _interval_overlaps_window(
    interval: TrackStatusInterval,
    lap_start: datetime,
    lap_end: datetime,
) -> bool:
    if interval.end_at is None:
        return lap_end >= interval.start_at
    return lap_start <= interval.end_at and interval.start_at <= lap_end


def _interval_matches_lap_number(
    interval: TrackStatusInterval,
    lap_number: int,
    *,
    session_start: datetime | None,
) -> bool:
    if session_start is not None:
        session_utc = _to_utc(session_start)
        if interval.end_at is not None and interval.end_at < session_utc:
            return False
    if interval.lap_start is None:
        return False
    lap_end = interval.lap_end if interval.lap_end is not None else interval.lap_start
    return interval.lap_start <= lap_number <= lap_end


def evaluate_lap_gating(
    lap: Lap,
    *,
    pit_lap_numbers: frozenset[int],
    track_intervals: Sequence[TrackStatusInterval],
    session_start: datetime | None = None,
) -> GatingEvaluation:
    """Evaluate a single lap against all context-gating rules in strict priority order."""
    reasons: list[GateReason] = []
    warnings: list[str] = []

    duration = lap.lap_duration_s
    has_valid_duration = False
    if duration is None:
        reasons.append(GateReason.MISSING_DURATION)
    elif not math.isfinite(duration) or duration <= 0.0:
        reasons.append(GateReason.INVALID_DURATION)
    else:
        has_valid_duration = True

    if lap.lap_number == 1:
        reasons.append(GateReason.LAP_1)

    if lap.lap_number in pit_lap_numbers:
        reasons.append(GateReason.PIT_IN_LAP)

    if lap.is_pit_out_lap or (lap.lap_number - 1) in pit_lap_numbers:
        reasons.append(GateReason.PIT_OUT_LAP)

    matched_track_reasons: set[GateReason] = set()
    if track_intervals:
        if lap.date_start is not None and has_valid_duration and duration is not None:
            lap_start_utc = _to_utc(lap.date_start)
            lap_end_utc = lap_start_utc + timedelta(seconds=duration)
            for interval in track_intervals:
                if _interval_overlaps_window(interval, lap_start_utc, lap_end_utc):
                    matched_track_reasons.add(interval.reason)
        else:
            if lap.date_start is None:
                warnings.append("MISSING_LAP_START_FALLBACK_GATING")
            for interval in track_intervals:
                if _interval_matches_lap_number(
                    interval,
                    lap.lap_number,
                    session_start=session_start,
                ):
                    matched_track_reasons.add(interval.reason)

    for priority_reason in _TRACK_GATE_PRIORITY:
        if priority_reason in matched_track_reasons:
            reasons.append(priority_reason)

    deduped_reasons = tuple(dict.fromkeys(reasons))
    return GatingEvaluation(
        is_clean=len(deduped_reasons) == 0,
        gate_reasons=deduped_reasons,
        warnings=tuple(dict.fromkeys(warnings)),
    )
