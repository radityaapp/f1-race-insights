# f1-race-insights

Formula 1 telemetry ingestion, pace anomaly detection, distance-aligned lap comparison, and race debrief generation built as a modular Python monolith.

## V1 Scope

- **Target event**: 2026 Abu Dhabi Grand Prix (Yas Marina Circuit, Race, 58 laps).
- **Data source**: [OpenF1 API v1](https://openf1.org/) free tier (historical data, no API key required). Session keys and driver numbers are resolved dynamically via `/v1/sessions` and `/v1/drivers`.
- **Tracked drivers** (`laps`, `stints`, `pit`, `car_data`): top 4 teams / 8 drivers (`VER`, `HAD`, `PIA`, `NOR`, `ANT`, `RUS`, `HAM`, `LEC`).
- **Full-session context**: `drivers`, `race_control`, and `weather` are ingested for the entire session so context gating accounts for flags, VSC, Safety Car, and incidents involving any car.

## Architecture

The backend follows a pragmatic Clean Modular Monolith layout on **FastAPI**, **SQLAlchemy 2.0 (async + `asyncpg`)**, **Alembic**, and **PostgreSQL 16 + TimescaleDB**:

- `backend/app/domain/` — Pure Python standard library only: immutable models, I/O `Protocol` ports, and deterministic analytics (`context_gating`, `stint_mapping`, `fuel_correction`, `ewma`, rolling-window `zscore` on EWMA residuals, and `telemetry_alignment`).
- `backend/app/services/` — Use-case orchestration (`ingestion`, `analytics`, `telemetry`, `debrief`) depending only on domain ports and models.
- `backend/app/infrastructure/` — OpenF1 async client (dual token-bucket rate limiter for 3 req/s & 30 req/min, explicit timeouts, exponential backoff with full jitter, chunked `car_data`) and idempotent PostgreSQL/TimescaleDB batch `UPSERT` repositories.
- `backend/app/api/` — FastAPI routers, Pydantic DTOs, dependency wiring, and centralized error handling (`/health`, `/ready`, `/api/v1/*`).
- `backend/app/cli.py` — Lightweight stdlib `argparse` CLI (`python -m app.cli ingest`) for local ingestion and debrief draft export.

Design and engineering documentation:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Layer boundaries, data flows, ADRs, and failure modes.
- [docs/SPEC_V1.md](docs/SPEC_V1.md) — PostgreSQL/TimescaleDB schema, analytics formulas, API contracts, error hierarchy, and milestone plan.
- [GEMINI.md](GEMINI.md) — Permanent engineering contract and quality gates.

## Local Setup

Requirements: **Python 3.12+** and **Docker** (with Docker Compose v2).

1. Create local environment configuration:
   ```bash
   cp .env.example .env
   ```
   Update `POSTGRES_PASSWORD`, `DATABASE_URL`, and `TEST_DATABASE_URL` in `.env` with your local credentials.

2. Start PostgreSQL 16 + TimescaleDB:
   ```bash
   docker compose up -d
   docker compose ps
   ```

3. Create a virtual environment and install backend dependencies:
   ```bash
   python -m venv backend/.venv
   ```
   Activate it (`backend\.venv\Scripts\Activate.ps1` on PowerShell, or `source backend/.venv/bin/activate` on POSIX), then install:
   ```bash
   pip install -e "./backend[dev]"
   ```

4. Run quality gates (from `backend/`):
   ```bash
   ruff check .
   ruff format --check .
   mypy app tests
   pytest
   ```

## Roadmap

- **Milestone 0 — Bootstrap** *(current)*: Repository layout, engineering contract, architecture & V1 specs, Docker Compose TimescaleDB setup, `pyproject.toml`, and async Alembic scaffold.
- **Milestone 1 — Core Foundation & Base CI**: `core/` (config, exceptions, JSON logging), `domain/` models & ports, SQLAlchemy async models + initial Alembic migration (`car_data` hypertable), `/health` & `/ready`, AST import-boundary test, and offline unit/lint/typing GitHub Actions CI.
- **Milestone 2 — Resilient OpenF1 Ingestion & Integration CI**: Rate-limited/retrying OpenF1 client, idempotent batch `UPSERT` repositories, async `202 Accepted` ingestion endpoint, `python -m app.cli ingest`, sanitized Abu Dhabi 2026 JSON fixtures, and TimescaleDB integration CI.
- **Milestone 3 — Pure Analytics Engine & Read APIs**: Context gating (with naive vs. gated suppression counts), explicit `lap -> stint` mapping (including `lap_end = NULL` DNF fallback), fuel correction, EWMA + rolling-window residual Z-score, distance-aligned telemetry comparison with `delta_s`, and read endpoints.
- **Milestone 4 — Race Debrief & Hardening**: Automatic statistical debrief drafts (JSON and Markdown under `debriefs/<year>/` for manual analytical notes), full CI hardening, and end-to-end 2026 Abu Dhabi GP verification.

## License

Released under the [MIT License](LICENSE).
