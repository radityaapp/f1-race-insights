# f1-race-insights

Formula 1 telemetry ingestion, pace anomaly detection, distance-aligned lap comparison, race debrief generation, and an interactive pit-wall workbench built as a Clean Modular Monolith (FastAPI + TimescaleDB + React/TypeScript/ECharts).

## Scope & Reference Dataset

- **Reference event**: 2026 Abu Dhabi Grand Prix (Yas Marina Circuit, Race, 58 laps).
- **Data source**: [OpenF1 API v1](https://openf1.org/) free tier (historical data, no API key required). Session keys and driver numbers are resolved dynamically via `/v1/sessions` and `/v1/drivers`.
- **Tracked drivers** (`laps`, `stints`, `pit`, `car_data`): top 4 teams / 8 drivers (`VER`, `HAD`, `PIA`, `NOR`, `ANT`, `RUS`, `HAM`, `LEC`).
- **Full-session context**: `drivers`, `race_control`, and `weather` are ingested across the entire session so context gating accounts for flags, VSC, Safety Car, and incidents involving any car.
- **Annotated V1 race debrief artifact**: [debriefs/2026/abu-dhabi-gp-2026.md](debriefs/2026/abu-dhabi-gp-2026.md).

## Full-Stack Architecture (V2.1)

### Backend (`backend/` - Clean Modular Monolith)
Built on **FastAPI**, **SQLAlchemy 2.0 (async + `asyncpg`)**, **Alembic**, and **PostgreSQL 16 + TimescaleDB**:

- `backend/app/domain/`: 100% pure Python stdlib (enforced by AST tests). Contains immutable models, I/O `Protocol` ports, and deterministic analytics (`context_gating`, `stint_mapping`, `fuel_correction`, `ewma`, rolling-window `zscore` on EWMA residuals, `telemetry_alignment`, and `pipeline`).
- `backend/app/services/`: Use-case orchestration (`ingestion`, `analytics`, `telemetry`, `debrief`) depending strictly on domain contracts.
- `backend/app/infrastructure/`: OpenF1 async provider (dual token-bucket rate limiter for 3 req/s and 30 req/min, explicit timeouts, exponential backoff + full jitter, 15-minute chunked `car_data`) and idempotent batch `UPSERT` repositories.
- `backend/app/api/`: FastAPI routers, Pydantic DTOs, CORS hardening, dependency wiring, and centralized `ErrorEnvelope` handlers (`/health`, `/ready`, `/api/v1/ingest/*`, `/api/v1/sessions/*`).
- `backend/app/cli.py`: Lightweight stdlib CLI (`ingest`, `debrief`, and offline `export-openapi`).

### Frontend (`frontend/` - Swiss Pit-Wall Telemetry Workbench)
Built on **Vite**, **React 19**, **TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)**, **Tailwind CSS**, **shadcn/ui primitives**, **Apache ECharts**, **TanStack Query**, and contract-first **`openapi-typescript`** types (`frontend/src/api/schema.d.ts`):

- **Swiss Pit-Wall Design System**: Unified carbon/graphite visual language across a compact 56px single-row command navbar (with `ApiStatusBadge` and `RouteErrorBoundary`), hairline borders, sharp geometry, and Signal Red (`#E10600`) primary focus accents.
- **Self-Hosted Typography (100% Offline-Safe)**: **Plus Jakarta Sans** for headings, UI controls, and engineering narrative paired with **JetBrains Mono** (`tabular-nums`) strictly for telemetry numbers, lap times, deltas, and Z-scores, bundled locally via Fontsource with zero external CDNs.
- **Dual Theme Mode (`Pit-Wall Dark` & `Swiss Daylight`)**: Dark mode by default plus a high-contrast Swiss Daylight light mode powered by semantic CSS variables (`:root` / `[data-theme="light"]`), synchronous anti-FOUC bootstrap in `index.html`, a *Dark Editorial Hero Anchor* on circuit photo banners, contrast-calibrated tyre compound chips and F1 team colors (luminance deepening for bright liveries on daylight surfaces), and full dark/light adaptation across all Apache ECharts charts.

Workbench routes and tools:

1. **Overview / Session Hub (`/`)**: Dark Editorial Hero circuit banner, Race Pace Timing Tower, context-gating summary, thermal/weather envelope with data-quality warning badges (e.g. `WEATHER_SENSOR_DROPOUT_FILTERED`), Critical Anomaly Spotter with telemetry deep-links, TimescaleDB table coverage counts, and dynamic driver roster (`Tracked` vs `All Drivers`).
2. **Pace & Anomalies (`/pace`)**: Unified control bar and multi-driver fuel-corrected vs raw lap pace + EWMA trend explorer with pit-stop stint breaks, staggered `VSC`/`SC`/`RED`/`YELLOW` race-control overlays, **Gated vs Naive** visual false-alarm toggle, official F1 tyre-compound stint timeline & degradation table, rolling Z-score and EWMA residual Anomaly Inspector (`+/- 2.0 sigma` thresholds, `SLOW`/`FAST` filters, one-click `Inspect Lap` deep-linking), and collapsible Race Control feed.
3. **5-Panel Telemetry Workbench (`/telemetry`)**: Compact 3-row control bar, 4-column hairline KPI strip, and stacked Delta-T (`delta_s` with zero-crossing positive/negative shading), Speed (`km/h`), Throttle (`%`), Brake (step), and Gear (`n_gear` 1-8 step) panels synchronized via `echarts.connect()`, sector boundary markers, alignment metadata, 2026 active-aero DRS schema indicator, `Swap A/B`, and smart `Self Prev Clean Lap` comparison.
4. **Editorial Race Debrief (`/debrief`) & Slide-Over `IngestionDrawer`**: Dark editorial hero header with theme-aware action strip, full-width structured engineering report (`max-w-4xl` Executive Brief narrative) and raw deterministic Markdown viewer (`Copy Markdown`, `Download .md`, `Download .json`), plus a global slide-over `IngestionDrawer` (`POST /api/v1/ingest/sessions` `202 Accepted` with live status polling and automatic session cache invalidation).

Design and engineering contracts:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): Backend layer boundaries, data flows, ADRs, and failure modes.
- [docs/SPEC_V1.md](docs/SPEC_V1.md): Database schema, analytics formulas, and V1 API specification.
- [docs/SPEC_V2.md](docs/SPEC_V2.md): Frontend workbench architecture, pit-wall design system, and OpenAPI contract workflow.
- [GEMINI.md](GEMINI.md): Permanent engineering contract, commit conventions, and backend + frontend quality gates.

## Running with Full-Stack Docker Compose

Requirements: **Docker** (with Docker Compose v2).

1. Prepare `.env` from `.env.example` and set a local `POSTGRES_PASSWORD`:
   ```bash
   cp .env.example .env
   ```
2. Build and launch TimescaleDB (`db`), FastAPI (`backend`), and Nginx/React (`frontend`):
   ```bash
   docker compose up -d --build
   docker compose ps
   ```
3. Open the Pit-Wall Workbench at `http://127.0.0.1:3000` (Nginx reverse-proxies `/api/`, `/health`, and `/ready` to the `backend` container automatically). The FastAPI OpenAPI docs are also reachable at `http://127.0.0.1:8000/docs`.
4. To ingest a session via CLI inside the backend container (or use the in-app **Ingest Session** drawer):
   ```bash
   docker compose exec backend python -m app.cli ingest --year 2026 --country "United Arab Emirates" --session Race
   ```

## Local Development Setup (Without Containerized App)

Requirements: **Python 3.12+**, **Node.js 22 LTS**, and **Docker** (for TimescaleDB).

1. Start only PostgreSQL 16 + TimescaleDB (preserves existing local DB volume on `127.0.0.1:5433`):
   ```bash
   docker compose up -d db
   docker compose ps
   ```
2. Install backend dependencies and run Alembic migrations:
   ```bash
   python -m venv backend/.venv
   # Activate venv (PowerShell: backend\.venv\Scripts\Activate.ps1 | POSIX: source backend/.venv/bin/activate)
   pip install -e "./backend[dev]"
   alembic -c backend/alembic.ini upgrade head
   ```
3. Run FastAPI (from `backend/`):
   ```bash
   uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
   ```
4. Install frontend dependencies and start Vite dev server (from `frontend/`):
   ```bash
   cp .env.example .env
   npm ci
   npm run dev
   ```
   Open `http://localhost:5173`.
5. Refresh OpenAPI TypeScript types whenever backend DTOs change:
   ```bash
   # From backend/
   python -m app.cli export-openapi --output ../frontend/openapi.json
   # From frontend/
   npm run api:types
   ```

## Quality Gates (Offline & Deterministic)

Backend (from `backend/` - 73 unit tests plus TimescaleDB integration tests):
```bash
ruff check .
ruff format --check .
mypy app tests
pytest -m unit
pytest -m integration
```

Frontend (from `frontend/` - 15 test files, 67 strict offline tests including real ECharts SVG renders in Dark and Light modes):
```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

## License

Released under the [MIT License](LICENSE).
