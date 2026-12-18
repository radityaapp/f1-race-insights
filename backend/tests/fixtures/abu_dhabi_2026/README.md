# 2026 Abu Dhabi Grand Prix Fixtures (`session_key=11436`)

Compact, sanitized OpenF1 API v1 JSON fixtures recorded from the 2026 Abu Dhabi Grand Prix
Race (Yas Marina Circuit, December 6, 2026, 58 laps) for deterministic offline testing.

## Included Slices
- `sessions.json`: 1 session record (`session_key=11436`).
- `drivers.json`: all 22 session drivers (`headshot_url` sanitized to `null`).
- `race_control.json`: full 163 race control events for accurate context gating.
- `weather.json`: 31 evenly sampled weather readings spanning the entire race.
- `laps.json`: all 464 laps for the 8 tracked drivers (`segments_sector_*` omitted for compact size).
- `stints.json`: all 22 tyre stints for the 8 tracked drivers.
- `pit.json`: all 14 pit stops for the 8 tracked drivers.
- `car_data.json`: 1,347 high-frequency telemetry samples for `VER` and `NOR` across Laps 10–11.
