# Specification V2 - `f1-race-insights` (Interactive Race-Engineering Telemetry Workbench)

This document defines the V2.0 scope, frontend architecture, pit-wall visual design system, five UI modules, contract-first OpenAPI type generation workflow, Milestones 5-8 delivery plan, and frontend quality gates for `f1-race-insights`.

---

## 1. Scope V2.0 (Strict V1 API Contract Alignment)

V2.0 builds an interactive race-engineering workbench in `frontend/` strictly on top of the frozen V1.0.0 FastAPI contract (`backend/app/api/`). V2.0 introduces **no new OpenF1 endpoints** and **no breaking changes** to V1 response schemas.

### 1.1 Consumed V1 Backend Endpoints

| Group | Method & Path | V2 Consumer Module |
| --- | --- | --- |
| Operations | `GET /health` | App Shell API status badge (service + version) |
| Operations | `GET /ready` | App Shell DB readiness indicator (`200 ready` / `503 not_ready`) |
| Sessions | `GET /api/v1/sessions` | Global Session Selector in App Shell |
| Sessions | `GET /api/v1/sessions/{session_key}` | Session Hub (metadata, drivers, table row coverage) |
| Pace & Gating | `GET /api/v1/sessions/{session_key}/pace` | Session Hub (weather summary + warnings), Pace & Context-Gating Explorer |
| Laps | `GET /api/v1/sessions/{session_key}/laps` | Pace & Context-Gating Explorer (clean vs gated lap inspection) |
| Anomalies | `GET /api/v1/sessions/{session_key}/anomalies` | Anomaly Inspector + drill-down links to Telemetry Workbench |
| Telemetry | `GET /api/v1/sessions/{session_key}/telemetry/compare` | 5-Panel Synchronized Telemetry Workbench |
| Race Control | `GET /api/v1/sessions/{session_key}/race-control` | Pace Timeline VSC/SC/Flag overlays + Incident feed |
| Debrief | `GET /api/v1/sessions/{session_key}/debrief` | Race Debrief Viewer (`json` + `markdown` export/download) |
| Ingestion | `POST /api/v1/ingest/sessions` | Ingestion Drawer (`202 Accepted` async job trigger) |
| Ingestion | `GET /api/v1/ingest/runs/{run_id}` | Ingestion Drawer status polling, row counts, and retry metrics |

### 1.2 Minimal Backend Hardening Included in V2.0 (Milestone 5)

- **CORS Hardening**: Add configurable `CORS_ALLOW_ORIGINS` (default `["http://localhost:5173", "http://127.0.0.1:5173"]`) in `backend/app/core/config.py` and mount Starlette `CORSMiddleware` in `backend/app/main.py` allowing `GET`, `POST`, and `OPTIONS` with standard request headers (`Content-Type`, `Accept`, `X-Request-ID`) and exposed `X-Request-ID`.
- **Deterministic Offline OpenAPI Export**: Provide `python -m app.cli export-openapi` so `openapi.json` is exported directly from `create_app()` without requiring a live PostgreSQL connection.

### 1.3 Out of Scope for V2.0 (Deferred to V2.1+ / V3)

- New OpenF1 endpoints (`/v1/intervals`, `/v1/position`, `/v1/team_radio`, `/v1/location`).
- Database-backed CRUD for `debrief_notes` (V2.0 displays generated debriefs and allows Markdown copy/download; personal race-engineer commentary remains Git-versioned in `debriefs/<year>/`).
- Live WebSocket telemetry streaming, user authentication, or multi-tenant permissions.
- Server-Side Rendering (SSR) or separate BFF microservice (Vite SPA communicates directly with FastAPI).

---

## 2. Frontend Technology Stack & Architecture

| Concern | Choice | Rationale |
| --- | --- | --- |
| Build & Bundler | Vite + React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) | Fast local HMR, deterministic static bundle, strict null/index safety |
| Styling & UI Primitives | Tailwind CSS + shadcn/ui style primitives (`button`, `card`, `badge`, `select`, `tabs`, `skeleton`, `alert`) | Composable dark pit-wall UI without runtime CSS-in-JS overhead |
| Telemetry & Analytics Charts | Apache ECharts (`echarts`) via reusable `EChartBox` | High-density canvas rendering, smooth zoom/crosshair, native `echarts.connect()` multi-panel sync |
| Server State | TanStack Query (`@tanstack/react-query`) | Request deduplication across routes, explicit `staleTime`, deterministic retry rules |
| Routing | React Router (`react-router-dom`) | Clean URL-addressable workbench views and deep links (e.g. anomaly -> telemetry compare) |
| API Contract | `openapi-typescript` (`src/api/schema.d.ts`) | Compile-time parity with FastAPI Pydantic DTOs; zero manual DTO duplication |
| Icons | `lucide-react` | Crisp, consistent 16-20px technical iconography |
| Quality & Offline Testing | ESLint, Prettier, `tsc --noEmit`, Vitest + React Testing Library | Fast, 100% offline test suite backed by sanitized Abu Dhabi 2026 JSON fixtures |

### 2.1 Directory Layout (`frontend/`)

```text
frontend/
|-- openapi.json                  # Deterministic OpenAPI 3.1 snapshot exported from FastAPI
|-- package.json                  # Scripts: dev, build, lint, format:check, typecheck, test, api:types
|-- index.html
|-- vite.config.ts
|-- vitest.config.ts
|-- tsconfig.json / tsconfig.app.json / tsconfig.node.json
|-- eslint.config.js
|-- .prettierrc
|-- .env.example                  # VITE_API_BASE_URL=http://127.0.0.1:8000
`-- src/
    |-- main.tsx                  # QueryClientProvider + BrowserRouter root
    |-- App.tsx                   # Route table inside AppShell
    |-- index.css                 # Dark pit-wall CSS variables, Tailwind layer, tabular-nums helpers
    |-- api/
    |   |-- schema.d.ts           # AUTO-GENERATED by openapi-typescript (never hand-edit)
    |   |-- client.ts             # Typed fetch wrapper, ErrorEnvelope parsing, abort/timeout support
    |   `-- queries.ts            # Reusable TanStack Query hooks & query keys
    |-- components/
    |   |-- ui/                   # shadcn/ui primitives (button, card, badge, select, tabs, skeleton, alert)
    |   |-- charts/               # EChartBox.tsx (ResizeObserver, cleanup, group sync, pit-wall theme)
    |   `-- layout/               # AppShell, TopNav, SessionSelector, ApiStatusBadge, PlaceholderView
    |-- features/
    |   |-- sessions/             # Milestone 5: SessionHubPage, WeatherCard, CoverageGrid, DriversTable
    |   |-- pace/                 # Milestone 6: Pace & Context-Gating Explorer
    |   |-- anomalies/            # Milestone 6: Anomaly Inspector
    |   |-- telemetry/            # Milestone 7: 5-Panel Telemetry Workbench
    |   |-- debrief/              # Milestone 8: Race Debrief Viewer
    |   `-- ingestion/            # Milestone 8: Async Ingestion Drawer
    |-- lib/
    |   |-- utils.ts              # cn(), formatLapTime(), formatDelta(), formatUtcDate()
    |   `-- f1Theme.ts            # Official F1 tyre compound colors, pit-wall chart palette
    `-- test/
        |-- setup.ts              # jsdom + jest-dom + ResizeObserver polyfill
        `-- fixtures/             # Sanitized offline JSON snapshots (2026 Abu Dhabi GP)
```

---

## 3. Visual Design System (Dark Pit-Wall Theme)

The workbench targets high-information-density race engineering readability rather than decorative consumer dashboards:

- **Surface Hierarchy (High-Contrast Dark Slate)**:
  - Canvas background: `#090B0F`
  - Primary panel / card: `#11161F`
  - Elevated control / header: `#161D29`
  - Subtle hairline border: `#243042`
  - Primary text: `#F1F5F9` | Secondary label text: `#94A3B8` | Muted telemetry axis text: `#64748B`
- **Numeric Typography**:
  - Every lap time, sector split, speed trap, `delta_s`, EWMA residual, Z-score, temperature, and table row count **MUST** use `font-variant-numeric: tabular-nums` (`tabular-nums` + monospace font stack for aligned columns).
- **Official F1 Tyre Compound Palette (`src/lib/f1Theme.ts`)**:
  - `SOFT`: `#E10600` (Red)
  - `MEDIUM`: `#FACC15` (Yellow)
  - `HARD`: `#F8FAFC` (White / High-contrast off-white)
  - `INTERMEDIATE`: `#22C55E` (Green)
  - `WET`: `#3B82F6` (Blue)
  - `UNKNOWN`: `#64748B` (Slate)
- **Semantic Engineering Signals**:
  - Clean / Healthy / Ready: `#10B981` (Emerald)
  - Warning / Gated / VSC / Data-Quality Alert: `#F59E0B` (Amber)
  - Critical / `SLOW` Anomaly / API Error: `#EF4444` (Red)
  - `FAST` Anomaly / Positive Gain / Active Accent: `#38BDF8` (Cyan)
- **Null & Degradation Safety**:
  - Missing values (`null` / `undefined`) render cleanly as `-` or explicit status badges (`INSUFFICIENT_DATA`, `ZERO_VARIANCE`, `N/A`); never render `NaN`, `Infinity`, or blank collapsed cells.

---

## 4. Five V2.0 UI Modules

### 4.1 Module 1: Session Hub / Overview (`/` - Milestone 5)
- **Data Sources**: `GET /api/v1/sessions/{session_key}` (primary) + `GET /api/v1/sessions/{session_key}/pace` (weather summary, gating efficiency snapshot, and quality warnings).
- **Content**:
  - Session header card: event title, circuit, country/location, UTC start timestamp, `session_key`, `meeting_key`, and total race laps.
  - Data quality warning banner when `warnings` is non-empty (e.g. `WEATHER_SENSOR_DROPOUT_FILTERED` for the filtered `0.0C` IR track sensor dropout).
  - Weather summary card: air temp (min/mean/max), track temp (min/mean/max + cooling delta), mean humidity, mean wind speed, rainfall flag, and sample count.
  - Database coverage card: row counts for `laps`, `stints`, `pit_stops`, `car_data`, `race_control`, `weather`, and `drivers_tracked / drivers_total`.
  - Tracked drivers roster table (sorted deterministically with team color swatch, acronym, driver number, full name, team name, and tracked status) plus toggle/counter for all session drivers.
- **Resilient States**: Skeleton loading state, empty DB state (guiding the user to ingest a session via CLI or Ingestion Drawer), and explicit error state with retry action when the API is unreachable.

### 4.2 Module 2: Pace & Context-Gating Explorer (`/pace` - Milestone 6)
- Interactive multi-driver lap-time and EWMA overlay chart (`EChartBox`) comparing raw vs fuel-corrected lap times.
- Toggleable context-gating overlay (showing excluded Lap 1, pit in/out, Yellow/Double Yellow, VSC/SC/Red Flag markers and `race_control` bands).
- Stint strategy timeline & tyre degradation table color-coded with the official F1 compound palette (`degradation_slope_s_per_lap`, clean/total laps, mean/median/best FC).
- Live analytics parameter controls (`fuel_effect_s_per_kg`, `ewma_alpha`, `zscore_window`, `z_threshold`) backed by on-read `GET /api/v1/sessions/{session_key}/pace`.

### 4.3 Module 3: Anomaly Inspector (`/pace` tab or `/anomalies` view - Milestone 6)
- Context-gating efficiency KPI strip highlighting `naive_anomaly_count`, `suppressed_count`, and `gated_anomaly_count` (illustrating variance unmasking).
- Sortable, filterable anomaly table (`driver`, `direction: SLOW/FAST`, `z_threshold`) showing raw time, fuel-corrected time, EWMA, residual, Z-score, compound, and nearest weather snapshot.
- One-click **Inspect Telemetry** deep link jumping directly to `/telemetry?driverA=...&lapA=...&driverB=...&lapB=...` (comparing the anomalous lap against the driver's adjacent clean baseline lap or another driver).

### 4.4 Module 4: 5-Panel Synchronized Telemetry Workbench (`/telemetry` - Milestone 7)
- Driven by `GET /api/v1/sessions/{session_key}/telemetry/compare`.
- Five vertically stacked `EChartBox` panels sharing a single `echarts.connect("telemetry-workbench")` group over normalized circuit distance (`0 m` to `reference_distance_m`):
  1. **Speed Trace** (`km/h`, Driver A vs Driver B)
  2. **Cumulative Time Delta** (`delta_s = elapsed_time_B - elapsed_time_A`)
  3. **Throttle Application** (`0-100%`)
  4. **Brake Activation** (step trace)
  5. **Gear & RPM** (`n_gear` step trace + optional RPM secondary axis)
- Top alignment metadata strip showing `normalization_mode` (`sector_anchored` vs `lap_length`), raw integrated distances, sample counts, and any alignment `warnings`.

### 4.5 Module 5: Race Debrief Viewer (`/debrief`) & Async Ingestion Drawer (Milestone 8)
- **Race Debrief Viewer**: Fetches `GET /api/v1/sessions/{session_key}/debrief` (JSON for structured pit-wall summary tables + Markdown toggle/copy/download for archival into `debriefs/<year>/`).
- **Async Ingestion Drawer**: Slide-over triggered from the App Shell header; submits `POST /api/v1/ingest/sessions` (`202 Accepted`), polls `GET /api/v1/ingest/runs/{run_id}` until `succeeded` or `failed`, displays per-table `row_counts`, `retry_count`, and `rate_limit_wait_ms`, and invalidates TanStack Query session caches upon completion.

---

## 5. Contract-First OpenAPI Type Generation

To eliminate schema drift between FastAPI and TypeScript:

1. **Export OpenAPI snapshot offline** (from `backend/`, no live database needed):
   ```bash
   python -m app.cli export-openapi --output ../frontend/openapi.json
   ```
2. **Generate TypeScript definitions** (from `frontend/`):
   ```bash
   npm run api:types
   ```
   (`npx openapi-typescript ./openapi.json -o ./src/api/schema.d.ts`)
3. **Rule**: `frontend/src/api/schema.d.ts` is generated output and **must never be manually edited**. All API client responses, request bodies, and query parameter types must derive from `paths` and `components["schemas"]` in `src/api/schema.d.ts`.

---

## 6. Milestone Delivery Plan (V2.0: Milestones 5-8)

| Milestone | Branch | Status | Core Deliverables |
| --- | --- | --- | --- |
| **Milestone 5** | `feat/v2-frontend-foundation` | Completed | `docs/SPEC_V2.md`, `GEMINI.md` frontend contract, backend CORS + OpenAPI CLI export + unit tests, Vite/React/TS/Tailwind/shadcn/ECharts/TanStack Query scaffold, `schema.d.ts` + typed API client, `EChartBox`, App Shell, Session Hub / Overview, offline Vitest/RTL suite, CI `frontend-quality` job |
| **Milestone 6** | `feat/v2-pace-anomalies-ui` | Completed | Pace & Context-Gating Explorer (fuel-corrected + EWMA charts, race control overlays, Gated vs Naive toggle, stint degradation matrix) + Anomaly Inspector with gating KPIs and telemetry deep-link |
| **Milestone 7** | `feat/v2-telemetry-workbench` | Completed | 5-panel synchronized distance-aligned Telemetry Workbench (`echarts.connect`), driver/lap comparison controls, Swap A/B, Self Prev Clean Lap, sector-anchor metadata & warnings UI |
| **Milestone 8** | `feat/v2-debrief-docker-release` | Completed | Race Debrief Viewer (structured + Markdown export), Async `202 Accepted` Ingestion Drawer with polling & cache invalidation, full-stack Dockerfiles + Nginx reverse proxy + `docker-compose.yml`, and V2.0 release documentation |

---

## 7. Frontend Quality Gates & Offline Testing Criteria

Every V2 milestone PR must pass **both** backend and frontend quality gates before merge:

```bash
# Run from frontend/
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

- **Strict Offline Tests**: `npm test` (Vitest + React Testing Library) must run deterministically without any network access or running backend, using sanitized Abu Dhabi 2026 JSON fixtures in `frontend/src/test/fixtures/`. GitHub Actions CI enforces this with `HTTP_PROXY=http://127.0.0.1:9` and `HTTPS_PROXY=http://127.0.0.1:9`.
- **Type Safety**: `tsc --noEmit` must pass with `strict: true` and `noUncheckedIndexedAccess: true`. No `any` casts or `@ts-ignore`.
- **Clean Build**: `npm run build` must emit zero TypeScript or Vite bundling errors.
