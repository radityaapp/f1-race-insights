"""Race debrief orchestration and deterministic Markdown draft rendering."""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from app.core.exceptions import (
    DriverNotFoundError,
    InsufficientDataError,
    InvalidAnalyticsInputError,
)
from app.domain.analytics.telemetry_alignment import DEFAULT_YAS_MARINA_DISTANCE_M
from app.domain.models import (
    AnalyticsConfig,
    DebriefIncident,
    DebriefTelemetryHighlight,
    Driver,
    DriverPaceSummary,
    RaceControlEvent,
    RaceDebrief,
    TelemetryComparison,
)
from app.domain.ports import RaceRepository
from app.services.analytics_service import AnalyticsService
from app.services.telemetry_service import TelemetryService

_DEFAULT_TELEMETRY_PAIR: tuple[str, str] = ("VER", "NOR")
_DEFAULT_TELEMETRY_LAP = 10
_KEY_INCIDENT_FLAGS: frozenset[str] = frozenset(
    {
        "RED",
        "DOUBLE YELLOW",
        "YELLOW",
        "CLEAR",
        "BLACK AND WHITE",
        "CHEQUERED",
    }
)
_PRE_RACE_GRACE = timedelta(minutes=1)


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _select_key_incidents(
    events: Sequence[RaceControlEvent],
    *,
    session_start: datetime,
    drivers_by_number: dict[int, Driver],
) -> tuple[DebriefIncident, ...]:
    """Filter full-session race control events down to meaningful race incidents."""
    cutoff = _to_utc(session_start) - _PRE_RACE_GRACE
    selected: list[DebriefIncident] = []

    for ev in sorted(events, key=lambda item: (_to_utc(item.recorded_at), item.event_hash)):
        ts = _to_utc(ev.recorded_at)
        if ts < cutoff:
            continue

        category = (ev.category or "").strip()
        flag = (ev.flag or "").strip().upper()
        scope = (ev.scope or "").strip().upper()
        msg_upper = ev.message.strip().upper()

        is_safety_car = category.upper() == "SAFETYCAR"
        is_track_clear = scope == "TRACK" and flag == "CLEAR"
        is_incident_flag = flag in _KEY_INCIDENT_FLAGS and not (
            flag == "CLEAR" and scope != "TRACK"
        )
        is_penalty_or_investigation = any(
            keyword in msg_upper
            for keyword in ("PENALTY", "INVESTIGATION", "RETIRED", "STOPPED", "COLLISION")
        )

        if not (is_safety_car or is_track_clear or is_incident_flag or is_penalty_or_investigation):
            continue

        driver_acronym: str | None = None
        if ev.driver_number is not None and ev.driver_number in drivers_by_number:
            driver_acronym = drivers_by_number[ev.driver_number].name_acronym

        selected.append(
            DebriefIncident(
                recorded_at=ts,
                lap_number=ev.lap_number,
                category=ev.category,
                flag=ev.flag,
                scope=ev.scope,
                sector=ev.sector,
                driver_number=ev.driver_number,
                driver_acronym=driver_acronym,
                message=ev.message.strip(),
            )
        )

    return tuple(selected)


def _summarize_telemetry_comparison(
    driver_a: Driver,
    driver_b: Driver,
    comparison: TelemetryComparison,
) -> DebriefTelemetryHighlight:
    pts = comparison.points
    deltas = [p.delta_s for p in pts]
    speeds_a = [p.speed_a for p in pts if p.speed_a is not None]
    speeds_b = [p.speed_b for p in pts if p.speed_b is not None]

    return DebriefTelemetryHighlight(
        driver_a=driver_a,
        lap_a=comparison.lap_a,
        driver_b=driver_b,
        lap_b=comparison.lap_b,
        normalization_mode=comparison.normalization_mode,
        reference_distance_m=comparison.reference_distance_m,
        raw_integrated_distance_a_m=comparison.raw_integrated_distance_a_m,
        raw_integrated_distance_b_m=comparison.raw_integrated_distance_b_m,
        sample_count_a=comparison.sample_count_a,
        sample_count_b=comparison.sample_count_b,
        point_count=len(pts),
        delta_start_s=deltas[0],
        delta_mid_s=deltas[len(deltas) // 2],
        delta_end_s=deltas[-1],
        delta_min_s=min(deltas),
        delta_max_s=max(deltas),
        max_speed_a_kmh=round(max(speeds_a), 2) if speeds_a else None,
        max_speed_b_kmh=round(max(speeds_b), 2) if speeds_b else None,
        warnings=comparison.warnings,
    )


def _pick_default_telemetry_selection(
    drivers: Sequence[DriverPaceSummary],
) -> tuple[str, int, str, int] | None:
    if len(drivers) < 2:
        return None

    by_acronym = {d.driver.name_acronym: d for d in drivers}
    if _DEFAULT_TELEMETRY_PAIR[0] in by_acronym and _DEFAULT_TELEMETRY_PAIR[1] in by_acronym:
        drv_a = by_acronym[_DEFAULT_TELEMETRY_PAIR[0]]
        drv_b = by_acronym[_DEFAULT_TELEMETRY_PAIR[1]]
    else:
        ordered = sorted(
            drivers,
            key=lambda d: (
                d.best_fuel_corrected_s is None,
                d.best_fuel_corrected_s or 9999.0,
                d.driver.driver_number,
            ),
        )
        drv_a, drv_b = ordered[0], ordered[1]

    clean_a = {ev.lap.lap_number for ev in drv_a.laps if ev.is_clean}
    clean_b = {ev.lap.lap_number for ev in drv_b.laps if ev.is_clean}
    shared_clean = sorted(clean_a & clean_b)
    if _DEFAULT_TELEMETRY_LAP in shared_clean:
        chosen_lap = _DEFAULT_TELEMETRY_LAP
    elif shared_clean:
        chosen_lap = shared_clean[0]
    else:
        all_a = {ev.lap.lap_number for ev in drv_a.laps}
        all_b = {ev.lap.lap_number for ev in drv_b.laps}
        shared_any = sorted(all_a & all_b)
        if not shared_any:
            return None
        chosen_lap = shared_any[0]

    return drv_a.driver.name_acronym, chosen_lap, drv_b.driver.name_acronym, chosen_lap


def _fmt_float(value: float | None, *, digits: int = 3, suffix: str = "") -> str:
    if value is None:
        return "-"
    return f"{value:.{digits}f}{suffix}"


def _fmt_signed(value: float | None, *, digits: int = 3, suffix: str = "") -> str:
    if value is None:
        return "-"
    return f"{value:+.{digits}f}{suffix}"


def _escape_md_cell(text: str) -> str:
    return text.replace("|", "/").replace("\n", " ").strip()


def render_debrief_markdown(debrief: RaceDebrief) -> str:
    """Render a deterministic automatic race debrief draft in Markdown (no em/en dashes)."""
    session = debrief.session
    cfg = debrief.config
    gs = debrief.gating_summary
    ws = debrief.weather_summary

    title_country = session.country_name or session.location or "Grand Prix"
    circuit = session.circuit_short_name or session.location or "Unknown Circuit"
    date_iso = _to_utc(session.date_start).strftime("%Y-%m-%d %H:%M UTC")

    lines: list[str] = [
        f"# Race Debrief Draft: {session.year} {title_country} ({session.session_name})",
        "",
        "> Automatic statistical draft generated by `f1-race-insights`. "
        "Add personal analytical justifications in Section 7 directly in this Markdown file.",
        "",
        "## Session Metadata & Analytics Configuration",
        "",
        "| Field | Value |",
        "| --- | --- |",
        f"| Session Key | `{session.session_key}` |",
        f"| Meeting Key | `{session.meeting_key}` |",
        f"| Event | {session.year} {title_country} - {session.session_name} |",
        f"| Circuit | {circuit} |",
        f"| Start Time | {date_iso} |",
        f"| Total Race Laps | {debrief.total_race_laps} |",
        (
            "| Fuel Correction | "
            f"{cfg.fuel_effect_s_per_kg:.3f} s/kg, {cfg.fuel_burn_kg_per_lap:.2f} kg/lap |"
        ),
        (
            "| EWMA / Rolling Z-Score | "
            f"alpha={cfg.ewma_alpha:.2f}, window={cfg.zscore_window}, "
            f"min_samples={cfg.min_window_samples}, threshold={cfg.z_threshold:.2f} |"
        ),
        "",
        "## 1. Executive Pace Summary (Tracked Drivers)",
        "",
        (
            "| Driver | Team | Laps (Clean/Gated) | Best Raw | Best Fuel-Corrected | "
            "Mean Fuel-Corrected | Stints | Anomalies | Likely DNF |"
        ),
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]

    ranked_drivers = sorted(
        debrief.drivers,
        key=lambda d: (
            d.best_fuel_corrected_s is None,
            d.best_fuel_corrected_s if d.best_fuel_corrected_s is not None else 9999.0,
            d.driver.driver_number,
        ),
    )

    for drv in ranked_drivers:
        info = drv.driver
        team = _escape_md_cell(info.team_name or "Unknown")
        dnf_label = "Yes" if drv.is_likely_dnf else "No"
        lines.append(
            f"| `{info.name_acronym}` (#{info.driver_number}) | {team} | "
            f"{drv.completed_laps} ({drv.clean_laps}/{drv.gated_laps}) | "
            f"{_fmt_float(drv.best_raw_lap_s, digits=3, suffix='s')} | "
            f"{_fmt_float(drv.best_fuel_corrected_s, digits=3, suffix='s')} | "
            f"{_fmt_float(drv.mean_fuel_corrected_s, digits=3, suffix='s')} | "
            f"{len(drv.stints)} | {drv.gating_summary.gated_anomaly_count} | {dnf_label} |"
        )

    lines.extend(
        [
            "",
            "## 2. Stint Strategy & Tyre Degradation",
            "",
            (
                "| Driver | Stint | Compound | Lap Range | Tyre Age | Clean/Total | "
                "Mean FC | Median FC | Best FC | Degradation (s/lap) | Anomalies |"
            ),
            "| --- | ---: | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |",
        ]
    )

    for drv in sorted(debrief.drivers, key=lambda d: d.driver.driver_number):
        acronym = drv.driver.name_acronym
        for stint in drv.stints:
            age_str = str(stint.tyre_age_at_start) if stint.tyre_age_at_start is not None else "-"
            lines.append(
                f"| `{acronym}` | {stint.stint_number} | `{stint.compound}` | "
                f"L{stint.lap_start}-L{stint.lap_end} | {age_str} | "
                f"{stint.clean_laps}/{stint.total_laps} | "
                f"{_fmt_float(stint.mean_fuel_corrected_s, digits=3, suffix='s')} | "
                f"{_fmt_float(stint.median_fuel_corrected_s, digits=3, suffix='s')} | "
                f"{_fmt_float(stint.best_fuel_corrected_s, digits=3, suffix='s')} | "
                f"{_fmt_signed(stint.degradation_slope_s_per_lap, digits=4)} | "
                f"{stint.anomaly_count} |"
            )

    lines.extend(
        [
            "",
            "## 3. Context-Gating Efficiency & Top Pace Anomalies",
            "",
            "| Metric | Count |",
            "| --- | ---: |",
            f"| Naive Anomalies (without context gating) | {gs.naive_anomaly_count} |",
            (
                "| Suppressed False Alarms (flagged in naive, excluded by gating) | "
                f"{gs.suppressed_count} |"
            ),
            f"| Gated Anomalies (clean pace spikes after gating) | {gs.gated_anomaly_count} |",
            "",
            (
                "> Note: `suppressed_count` counts naive anomalies eliminated because the lap was "
                "gated (`is_clean = false`). Removing extreme VSC/SC/pit outliers reduces rolling "
                "window variance, which can unmask genuine clean-lap anomalies."
            ),
            "",
        ]
    )

    if debrief.top_anomalies:
        lines.extend(
            [
                (
                    "| Rank | Driver | Lap | Stint / Compound | Raw | Fuel-Corrected | "
                    "EWMA | Residual | Z-Score | Direction | Track Temp |"
                ),
                "| ---: | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |",
            ]
        )
        for idx, anom in enumerate(debrief.top_anomalies, start=1):
            stint_label = (
                f"S{anom.stint_number} `{anom.compound}`"
                if anom.stint_number is not None
                else f"`{anom.compound}`"
            )
            track_temp = (
                _fmt_float(anom.nearest_weather.track_temperature_c, digits=1, suffix="C")
                if anom.nearest_weather is not None
                else "-"
            )
            lines.append(
                f"| {idx} | `{anom.driver.name_acronym}` | {anom.lap_number} | {stint_label} | "
                f"{_fmt_float(anom.raw_lap_duration_s, digits=3, suffix='s')} | "
                f"{_fmt_float(anom.fuel_corrected_s, digits=3, suffix='s')} | "
                f"{_fmt_float(anom.ewma_s, digits=3, suffix='s')} | "
                f"{_fmt_signed(anom.ewma_residual_s, digits=3, suffix='s')} | "
                f"{_fmt_signed(anom.z_score, digits=2)} | `{anom.direction.value}` | "
                f"{track_temp} |"
            )
    else:
        lines.append("No clean pace anomalies exceeded the configured Z-score threshold.")

    lines.extend(
        [
            "",
            "## 4. Weather Context & Key Race Control Incidents",
            "",
            "| Weather Metric | Value |",
            "| --- | --- |",
            f"| Samples | {ws.sample_count} |",
            (
                "| Air Temp (min / mean / max) | "
                f"{_fmt_float(ws.air_temp_min_c, digits=1, suffix='C')} / "
                f"{_fmt_float(ws.air_temp_mean_c, digits=1, suffix='C')} / "
                f"{_fmt_float(ws.air_temp_max_c, digits=1, suffix='C')} |"
            ),
            (
                "| Track Temp (min / mean / max) | "
                f"{_fmt_float(ws.track_temp_min_c, digits=1, suffix='C')} / "
                f"{_fmt_float(ws.track_temp_mean_c, digits=1, suffix='C')} / "
                f"{_fmt_float(ws.track_temp_max_c, digits=1, suffix='C')} |"
            ),
            f"| Humidity (mean) | {_fmt_float(ws.humidity_mean_pct, digits=1, suffix='%')} |",
            f"| Wind Speed (mean) | {_fmt_float(ws.wind_speed_mean_ms, digits=2, suffix=' m/s')} |",
            f"| Rainfall Detected | {'Yes' if ws.rainfall_detected else 'No'} |",
            "",
        ]
    )

    if debrief.key_incidents:
        lines.extend(
            [
                "| Time (UTC) | Lap | Category | Flag | Scope | Driver | Message |",
                "| --- | ---: | --- | --- | --- | --- | --- |",
            ]
        )
        for inc in debrief.key_incidents:
            time_str = _to_utc(inc.recorded_at).strftime("%H:%M:%S")
            lap_str = str(inc.lap_number) if inc.lap_number is not None else "-"
            cat_str = _escape_md_cell(inc.category or "-")
            flag_str = _escape_md_cell(inc.flag or "-")
            scope_str = _escape_md_cell(inc.scope or "-")
            if inc.driver_acronym and inc.driver_number is not None:
                drv_str = f"`{inc.driver_acronym}` (#{inc.driver_number})"
            elif inc.driver_number is not None:
                drv_str = f"#{inc.driver_number}"
            else:
                drv_str = "-"
            lines.append(
                f"| {time_str} | {lap_str} | {cat_str} | {flag_str} | {scope_str} | "
                f"{drv_str} | {_escape_md_cell(inc.message)} |"
            )
    else:
        lines.append("No key race control incidents were recorded during the race window.")

    lines.extend(["", "## 5. Sample Distance-Aligned Telemetry Comparison", ""])
    th = debrief.telemetry_highlight
    if th is not None:
        a_code = th.driver_a.name_acronym
        b_code = th.driver_b.name_acronym
        lines.extend(
            [
                (
                    f"Comparison: **`{a_code}` (Lap {th.lap_a})** vs "
                    f"**`{b_code}` (Lap {th.lap_b})** "
                    f"(`delta_s = elapsed_time_{b_code} - elapsed_time_{a_code}`; "
                    f"positive means `{b_code}` is slower)."
                ),
                "",
                "| Metric | Value |",
                "| --- | --- |",
                f"| Normalization Mode | `{th.normalization_mode.value}` |",
                f"| Reference Distance | {th.reference_distance_m:.1f} m |",
                (
                    f"| Raw Integrated Distance ({a_code} / {b_code}) | "
                    f"{th.raw_integrated_distance_a_m:.2f} m / "
                    f"{th.raw_integrated_distance_b_m:.2f} m |"
                ),
                (
                    f"| Raw Samples ({a_code} / {b_code}) | "
                    f"{th.sample_count_a} / {th.sample_count_b} |"
                ),
                f"| Aligned Grid Points | {th.point_count} |",
                (
                    "| Delta (Start / Mid / End) | "
                    f"{_fmt_signed(th.delta_start_s, digits=4, suffix='s')} / "
                    f"{_fmt_signed(th.delta_mid_s, digits=4, suffix='s')} / "
                    f"{_fmt_signed(th.delta_end_s, digits=4, suffix='s')} |"
                ),
                (
                    "| Delta Range (Min / Max) | "
                    f"{_fmt_signed(th.delta_min_s, digits=4, suffix='s')} / "
                    f"{_fmt_signed(th.delta_max_s, digits=4, suffix='s')} |"
                ),
                (
                    f"| Peak Speed ({a_code} / {b_code}) | "
                    f"{_fmt_float(th.max_speed_a_kmh, digits=1, suffix=' km/h')} / "
                    f"{_fmt_float(th.max_speed_b_kmh, digits=1, suffix=' km/h')} |"
                ),
                (f"| Alignment Warnings | {', '.join(th.warnings) if th.warnings else 'None'} |"),
            ]
        )
    else:
        lines.append("Telemetry comparison unavailable for the selected lap or session.")

    lines.extend(["", "## 6. DNF, Incomplete Laps & Data Quality Notes", ""])
    if debrief.dnf_or_incomplete_drivers:
        dnfs = ", ".join(f"`{code}`" for code in debrief.dnf_or_incomplete_drivers)
        lines.append(f"- **Likely DNF / Incomplete tracked drivers**: {dnfs}")
    else:
        lines.append("- **Likely DNF / Incomplete tracked drivers**: None detected.")

    if debrief.warnings:
        warn_list = ", ".join(f"`{w}`" for w in debrief.warnings)
        lines.append(f"- **Data quality warnings**: {warn_list}")
    else:
        lines.append("- **Data quality warnings**: None.")

    lines.extend(
        [
            "",
            "## 7. Personal Analytical Notes & Justifications",
            "",
            "> V1 workflow: write and edit your personal race-engineering commentary directly in "
            "this Git-versioned Markdown file. Database-backed `debrief_notes` is deferred to V2.",
            "",
            "### Strategy & Undercut/Overcut Evaluation",
            (
                "- *(Add manual analysis of pit timing, VSC opportunities, "
                "and tyre compound trade-offs.)*"
            ),
            "",
            "### Anomaly Root-Cause Notes (Traffic, Lockups, Radio Context)",
            "- *(Add manual notes explaining top clean anomalies from Section 3.)*",
            "",
            "### Telemetry Corner-Phase Takeaways",
            "- *(Add manual observations comparing braking, traction, and speed-trap profiles.)*",
            "",
        ]
    )

    return "\n".join(lines)


class DebriefService:
    """Generates deterministic race debrief drafts from persisted session data."""

    def __init__(
        self,
        *,
        repository: RaceRepository,
        default_config: AnalyticsConfig,
    ) -> None:
        self._repository = repository
        self._analytics = AnalyticsService(repository=repository, default_config=default_config)
        self._telemetry = TelemetryService(repository=repository)

    async def generate_debrief(
        self,
        session_key: int,
        *,
        driver_filters: Sequence[str] | None = None,
        top_anomalies_limit: int = 10,
        compare_driver_a: str | None = None,
        compare_lap_a: int | None = None,
        compare_driver_b: str | None = None,
        compare_lap_b: int | None = None,
        compare_num_points: int = 500,
        reference_distance_m: float = DEFAULT_YAS_MARINA_DISTANCE_M,
        config_override: AnalyticsConfig | None = None,
    ) -> RaceDebrief:
        """Assemble a complete deterministic RaceDebrief from analytics and telemetry services."""
        if top_anomalies_limit < 1 or top_anomalies_limit > 50:
            msg = "top_anomalies_limit must be between 1 and 50."
            raise InvalidAnalyticsInputError(
                msg,
                details={"top_anomalies_limit": top_anomalies_limit},
            )

        explicit_compare_args = (compare_driver_a, compare_lap_a, compare_driver_b, compare_lap_b)
        has_any_compare = any(arg is not None for arg in explicit_compare_args)
        has_all_compare = all(arg is not None for arg in explicit_compare_args)
        if has_any_compare and not has_all_compare:
            msg = (
                "Provide all four of compare_driver_a, compare_lap_a, "
                "compare_driver_b, and compare_lap_b, or omit all four."
            )
            raise InvalidAnalyticsInputError(msg)

        analysis, anomalies = await self._analytics.get_anomalies(
            session_key,
            driver_filters=driver_filters,
            config_override=config_override,
        )
        all_drivers = await self._repository.get_drivers(session_key)
        drivers_by_number = {d.driver_number: d for d in all_drivers}
        race_control = await self._repository.get_race_control(session_key)

        key_incidents = _select_key_incidents(
            race_control,
            session_start=analysis.session.date_start,
            drivers_by_number=drivers_by_number,
        )

        warnings: list[str] = list(analysis.warnings)
        for drv_summary in analysis.drivers:
            for warn in drv_summary.warnings:
                warnings.append(f"{drv_summary.driver.name_acronym}:{warn}")

        telemetry_highlight: DebriefTelemetryHighlight | None = None
        selection: tuple[str, int, str, int] | None
        if (
            has_all_compare
            and compare_driver_a is not None
            and compare_lap_a is not None
            and compare_driver_b is not None
            and compare_lap_b is not None
        ):
            selection = (compare_driver_a, compare_lap_a, compare_driver_b, compare_lap_b)
        else:
            selection = _pick_default_telemetry_selection(analysis.drivers)

        if selection is not None:
            sel_drv_a, sel_lap_a, sel_drv_b, sel_lap_b = selection
            try:
                drv_a, drv_b, comparison = await self._telemetry.compare_laps(
                    session_key,
                    driver_a=sel_drv_a,
                    lap_a=sel_lap_a,
                    driver_b=sel_drv_b,
                    lap_b=sel_lap_b,
                    num_points=compare_num_points,
                    reference_distance_m=reference_distance_m,
                )
                telemetry_highlight = _summarize_telemetry_comparison(drv_a, drv_b, comparison)
            except (InsufficientDataError, DriverNotFoundError):
                if has_all_compare:
                    raise
                warnings.append("TELEMETRY_HIGHLIGHT_UNAVAILABLE")

        dnf_drivers = tuple(
            d.driver.name_acronym
            for d in sorted(analysis.drivers, key=lambda item: item.driver.driver_number)
            if d.is_likely_dnf
        )

        return RaceDebrief(
            session=analysis.session,
            total_race_laps=analysis.total_race_laps,
            config=analysis.config,
            gating_summary=analysis.gating_summary,
            weather_summary=analysis.weather_summary,
            drivers=analysis.drivers,
            top_anomalies=tuple(anomalies[:top_anomalies_limit]),
            key_incidents=key_incidents,
            telemetry_highlight=telemetry_highlight,
            dnf_or_incomplete_drivers=dnf_drivers,
            warnings=tuple(dict.fromkeys(warnings)),
        )
