# Architecture — `f1-race-insights`

Dokumen ini menjelaskan arsitektur tingkat tinggi, batas ketergantungan antar-layer, aliran data utama, dan keputusan arsitektur (ADR) untuk `f1-race-insights`.

---

## 1. Gambaran Umum

`f1-race-insights` dirancang sebagai **Clean Modular Monolith**:
- Satu unit deploy backend (`FastAPI` + `SQLAlchemy 2.0 Async` + `asyncpg`) dengan batas modul internal yang ketat.
- Satu penyimpanan utama **PostgreSQL 16 + TimescaleDB** untuk data relasional sesi/lap dan data time-series telemetri (`car_data` sebagai hypertable).
- Satu klien eksternal **OpenF1 API v1** (free tier historis) yang terisolasi di layer infrastruktur dengan rate limiting, timeout eksplisit, dan retry.
- Artefak draft debrief Markdown otomatis dihasilkan ke `debriefs/<year>/` (untuk dilengkapi justifikasi analitis personal secara manual pada V1), dan antarmuka frontend (opsional/tahap berikutnya) ditempatkan di `frontend/`.

```mermaid
flowchart LR
    OpenF1["OpenF1 API v1 (Free Tier)"] -->|"HTTPS (3/s, 30/min)"| Client["infrastructure/providers/openf1_client.py"]
    Client -->|"Domain Models"| IngestSvc["services/ingestion_service.py"]
    IngestSvc -->|"Repository Port"| Repo["infrastructure/db/repositories.py"]
    Repo -->|"Batch UPSERT (asyncpg)"| DB[("PostgreSQL 16 + TimescaleDB")]

    CLI["cli.py (python -m app.cli ingest)"] -->|"Sync Local Run"| IngestSvc
    API -->|"BackgroundTasks (202 Accepted)"| IngestSvc

    DB -->|"Read Queries"| Repo
    Repo -->|"Domain Models"| AnalyticsSvc["services/analytics_service.py"]
    AnalyticsSvc -->|"Pure Functions"| DomainAnalytics["domain/analytics/"]
    AnalyticsSvc -->|"Domain Results"| API["api/ (FastAPI Routers & DTOs)"]
    IngestSvc -->|"Run Status"| API
    API -->|"JSON / Markdown"| Consumer["Client / Frontend / Debrief"]
```

---

## 2. Struktur Direktori & Tanggung Jawab Layer

File bertanda *(planned)* akan dibuat bertahap pada Milestone 1–4 sesuai [SPEC_V1.md](SPEC_V1.md).

```text
f1-race-insights/
├── .github/workflows/                 # CI offline: lint/type/unit (M1), +TimescaleDB (M2)
├── backend/
│   ├── alembic.ini                    # Konfigurasi Alembic (tanpa kredensial)
│   ├── pyproject.toml                 # Dependency, ruff, mypy, pytest config
│   ├── alembic/
│   │   ├── env.py                     # Async migration runner (baca DATABASE_URL)
│   │   ├── script.py.mako             # Template file revisi migrasi
│   │   └── versions/                  # Migrasi skema terkelola (M1+)
│   ├── app/
│   │   ├── main.py                    # App factory, lifespan, middleware (M1)
│   │   ├── cli.py                     # CLI ringan: ingest lokal & debrief (M2/M4)
│   │   ├── api/                       # Delivery layer FastAPI
│   │   │   ├── dependencies.py        # Wiring service <-> adapter (M1)
│   │   │   ├── error_handlers.py      # Mapping AppError -> JSON envelope (M1)
│   │   │   ├── schemas.py             # Pydantic request/response DTO (M1+)
│   │   │   ├── routes_health.py       # GET /health, GET /ready (M1)
│   │   │   ├── routes_ingestion.py    # Endpoint trigger (202) & status ingest (M2)
│   │   │   ├── routes_sessions.py     # Endpoint laps, pace, anomalies, telemetry (M3)
│   │   │   └── routes_debrief.py      # Endpoint draft JSON/Markdown debrief (M4)
│   │   ├── core/                      # Shared kernel lintas-layer
│   │   │   ├── exceptions.py          # Hierarki AppError (100% pure stdlib) (M1)
│   │   │   ├── config.py              # pydantic-settings tervalidasi (M1)
│   │   │   └── logging.py             # Konfigurasi structlog JSON (M1)
│   │   ├── domain/                    # Inti bisnis: 100% pure Python stdlib
│   │   │   ├── models.py              # Frozen dataclasses & Enum (M1)
│   │   │   ├── ports.py               # typing.Protocol untuk I/O boundary (M1)
│   │   │   └── analytics/             # Logika analitik murni tanpa I/O (M3)
│   │   │       ├── context_gating.py
│   │   │       ├── stint_mapping.py
│   │   │       ├── fuel_correction.py
│   │   │       ├── ewma.py
│   │   │       ├── zscore.py
│   │   │       ├── telemetry_alignment.py
│   │   │       └── pipeline.py
│   │   ├── services/                  # Orkestrasi use case (M2–M4)
│   │   │   ├── ingestion_service.py
│   │   │   ├── analytics_service.py
│   │   │   ├── telemetry_service.py
│   │   │   └── debrief_service.py
│   │   └── infrastructure/            # Adapter eksternal & persistensi
│   │       ├── db/                    # SQLAlchemy 2.0 async + ORM + UPSERT (M1–M2)
│   │       │   ├── base.py
│   │       │   ├── session.py
│   │       │   ├── models.py
│   │       │   ├── mappers.py
│   │       │   └── repositories.py
│   │       └── providers/             # Adapter OpenF1 API (M2)
│   │           ├── rate_limiter.py    # Dual token bucket (3/s & 30/min)
│   │           └── openf1_client.py   # httpx async client + retry + chunking
│   └── tests/
│       ├── fixtures/                  # Recorded JSON fixtures (sanitized/ringkas)
│       ├── unit/                      # Pure Python tests + AST import-boundary test
│       └── integration/               # DB UPSERT & FastAPI tests (offline dari OpenF1)
├── debriefs/                          # Output race debrief Markdown (2025/, 2026/)
├── docs/                              # ARCHITECTURE.md, SPEC_V1.md
├── frontend/                          # Dicadangkan untuk UI web (pasca-core backend)
├── infra/                             # Dicadangkan untuk Dockerfile / script infra
├── docker-compose.yml                 # PostgreSQL 16 + TimescaleDB
├── .env.example                       # Template konfigurasi environment
├── .gitignore
└── GEMINI.md                          # Kontrak engineering permanen
```

---

## 3. Dependency Rule & Penegakannya

```mermaid
flowchart TD
    API["api/ (FastAPI, Pydantic)"] --> Services["services/ (Use Cases)"]
    API -.->|"wiring only"| Infra["infrastructure/ (SQLAlchemy, httpx)"]
    Infra --> Domain["domain/ (Pure Python)"]
    Services --> Domain
    API --> Core["core/ (config, logging, exceptions)"]
    Services --> Core
    Infra --> Core
    Domain -->|"pure stdlib only"| CoreExc["core/exceptions.py"]
```

### Aturan Penegakan
1. **Isolasi `domain/`**: `backend/app/domain/` hanya boleh mengimpor Python standard library, `app.domain.*`, dan `app.core.exceptions`. Modul `app/core/exceptions.py` sendiri dijaga **100% pure stdlib** sehingga tidak menarik `pydantic`, `structlog`, atau `sqlalchemy` ke domain.
2. **Inversi Ketergantungan**: `services/` menerima `TelemetryProvider` dan `RaceRepository` berupa `typing.Protocol` dari `domain/ports.py`. Implementasi konkret (`OpenF1Client`, `PostgresRaceRepository`) disuntikkan hanya di composition root (`api/dependencies.py`, `app/main.py`, dan `app/cli.py`).
3. **Pengujian Otomatis (AST Gate)**: Unit test di `backend/tests/unit/test_architecture.py` (dibuat pada Milestone 1) mem-parse AST seluruh file `.py` di `backend/app/domain/` dan `backend/app/core/exceptions.py`, lalu menggagalkan build jika ditemukan impor terlarang (`fastapi`, `starlette`, `sqlalchemy`, `alembic`, `asyncpg`, `httpx`, `requests`, `pydantic`, `pydantic_settings`, `structlog`, `app.api`, `app.services`, `app.infrastructure`).
4. **Konfigurasi Terpusat**: `domain/analytics/` tidak membaca `Settings` secara langsung; parameter seperti `fuel_effect_s_per_kg`, `z_threshold`, dan `ewma_alpha` diteruskan secara eksplisit sebagai frozen dataclass parameter (`AnalyticsConfig`) oleh `services/`.

---

## 4. Aliran Data Utama

### 4.1 Aliran Ingestion (Resilient, Async & Idempotent)

Terdapat dua jalur masuk yang sama-sama memanggil `IngestionService`:
1. **CLI lokal (jalur utama)**: `python -m app.cli ingest ...` mengeksekusi `IngestionService` langsung hingga selesai di terminal (dengan log JSON real-time dan exit code jelas).
2. **HTTP API (asynchronous)**: `POST /api/v1/ingest/sessions` membuat record `ingestion_runs` berstatus `queued`, mendaftarkan eksekusi ke FastAPI `BackgroundTasks`, dan **langsung mengembalikan `202 Accepted` + `run_id`** agar tidak terkena HTTP timeout selama ~3,5–4 menit proses ingestion.

```mermaid
sequenceDiagram
    participant Caller
    participant API as FastAPI Router
    participant BG as BackgroundTasks Worker
    participant Svc as IngestionService
    participant OpenF1 as OpenF1Client
    participant DB as PostgresRaceRepository

    Caller->>API: POST /api/v1/ingest/sessions
    API->>DB: create_ingestion_run(status="queued")
    API->>BG: enqueue run_ingestion(run_id)
    API-->>Caller: 202 Accepted (run_id, status="queued")

    Note over BG,DB: Worker opens a fresh AsyncSession (never reuses request session)
    BG->>Svc: execute_run(run_id)
    Svc->>DB: mark_run(status="running", started_at)
    Svc->>OpenF1: get_session(year, country, session_name)
    Svc->>DB: upsert_session(session) & bind session_key
    Svc->>OpenF1: get_drivers(session_key)
    Svc->>DB: upsert_drivers(all_session_drivers)
    Svc->>OpenF1: get_race_control(session_key) [full]
    Svc->>DB: upsert_race_control(events + event_hash)
    Svc->>OpenF1: get_weather(session_key) [full]
    Svc->>DB: upsert_weather(samples)
    loop Each of 8 target drivers
        Svc->>OpenF1: get_laps / get_stints / get_pit
        Svc->>DB: batch_upsert(laps, stints, pit_stops)
        opt include_car_data = true
            loop Time window chunks (e.g. 15 min)
                Svc->>OpenF1: get_car_data(session_key, driver, start, end)
                Svc->>DB: deduplicate + batch_upsert(car_data)
            end
        end
    end
    Svc->>DB: complete_ingestion_run(status="succeeded", counts, duration_ms)

    Caller->>API: GET /api/v1/ingest/runs/{run_id}
    API->>DB: get_ingestion_run(run_id)
    API-->>Caller: 200 OK (status, row_counts, duration_ms)
```

> **Catatan Session Lifetime, Atomisitas & Partial Failure**:
> - Task `BackgroundTasks` **wajib** membuat `AsyncSession` dan repository baru dari `async_sessionmaker` (serta mengelola `OpenF1Client` sendiri atau lifecycle client pada `app.state`), karena session milik HTTP request sudah ditutup saat `202 Accepted` dikirim.
> - Setiap batch `UPSERT` di-commit per unit data (session, drivers, race_control, weather, per-driver laps/stints/pit, per-chunk `car_data`) agar transaksi tidak menahan lock terlalu lama dan agar re-run pasca-gangguan tetap aman dan idempotent.
> - Jika terjadi kegagalan di tengah proses, status `ingestion_runs` dicatat sebagai `failed` beserta `row_counts` parsial dan `error_code`. Saat startup lifespan aplikasi, run `queued`/`running` yang tertinggal akibat proses mati mendadak ditandai `failed` (`PROCESS_INTERRUPTED`) agar tidak mengunci sesi secara permanen.

### 4.2 Aliran Analitik (Compute-on-Read V1)

1. `AnalyticsService` mengambil `session`, `drivers`, `laps`, `stints`, `pit_stops`, `race_control`, dan `weather` melalui `RaceRepository`.
2. Jika `session` tidak ditemukan, lempar `SessionNotFoundError` (`404`).
3. Data diproses secara berurutan di `domain/analytics/pipeline.py`:
   - **Stint Mapping**: petakan setiap `lap -> stint` secara deterministik (termasuk fallback saat `stints.lap_end` bernilai `NULL` pada kasus DNF).
   - **Context Gating**: bangun interval bendera/SC/VSC/Red Flag dari `race_control`, cocokkan dengan jendela waktu setiap lap, plus Lap 1 dan pit in/out lap.
   - **Fuel Correction**: normalkan `lap_duration_s` lap yang valid terhadap sisa lap menuju garis finis.
   - **EWMA (Gradual Drift)**: kelompokkan per `(driver, stint)`, reset EWMA di awal stint, lewati lap ter-gate tanpa me-reset state EWMA, hitung residual satu-langkah (`x_t - ewma_{t-1}`).
   - **Rolling-Window Z-Score (Sudden Spike)**: hitung Z-score pada jendela historis kausal (`[t-W, ..., t-1]`) dari `ewma_residual` lap clean per `(driver, stint)` dengan guard `n < min_window_samples` dan `std <= 1e-9` agar degradasi ban linear tidak memicu false alarm.
   - **Efisiensi Context-Gating**: jalankan pembanding mode naive (tanpa `context_gating`, hanya buang durasi `null`/invalid) untuk menghasilkan `naive_anomaly_count`, `gated_anomaly_count`, dan `suppressed_count`.
4. Hasil domain immutable dipetakan menjadi Pydantic DTO dan diserialisasi ketat tanpa `NaN`/`Infinity`.

### 4.3 Aliran Perbandingan Telemetri (Distance Alignment)

Untuk `GET /api/v1/sessions/{session_key}/telemetry/compare`, `TelemetryService` memuat dua jendela `car_data` berdasarkan rentang waktu lap A dan lap B (beserta durasi sektor bila tersedia), lalu meneruskannya ke fungsi murni `domain/analytics/telemetry_alignment.py`:
1. Integrasikan `speed` terhadap waktu relatif (aturan trapesium) menjadi jarak kumulatif.
2. Normalisasikan jarak ke panjang lap/sektor agar drift integrasi speed tidak menggeser tikungan.
3. Resample ke grid jarak seragam (interpolasi linear untuk channel kontinu `speed`/`rpm`/`throttle`/`elapsed_time_s`, nearest/step untuk channel diskrit `n_gear`/`brake`/`drs`).
4. Hitung kurva selisih waktu `delta_s = elapsed_time_b - elapsed_time_a` di setiap titik jarak.

---

## 5. Ringkasan Keputusan Arsitektur (ADR)

| ID | Keputusan | Alasan | Trade-off |
| --- | --- | --- | --- |
| **ADR-001** | Clean Modular Monolith | Tim kecil & scope V1 terfokus; menghindari overhead network, distributed tracing, dan deployment microservices sambil menjaga modularitas. | Scaling independen per komponen ditunda sampai benar-benar dibutuhkan. |
| **ADR-002** | PostgreSQL 16 + TimescaleDB (`car_data` hypertable) | `car_data` (~3.7 Hz) menghasilkan ~200k baris per balapan untuk 8 pembalap dan tumbuh cepat lintas musim; hypertable memberi partisi waktu otomatis. Tabel lain tetap tabel reguler dengan composite PK. | Wajib menyertakan `recorded_at` pada PK `car_data`; tidak bisa membuat FK yang menunjuk *ke* hypertable. |
| **ADR-003** | Pure Python `domain/` + `Protocol` ports | Unit test analitik berjalan dalam milidetik tanpa DB/FastAPI; bebas lock-in framework. | Perlu mapper ringan antara ORM model dan domain dataclass. |
| **ADR-004** | Compute-on-read analytics di V1 | 8 pembalap x 58 lap = 464 lap selesai dihitung dalam < 5 ms. Parameter (`fuel_effect`, `z_threshold`, `ewma_alpha`) bisa langsung diubah per query tanpa cache invalidation. | Jika V2 membutuhkan query agregasi lintas puluhan musim sekaligus, baru tambahkan tabel snapshot/materialized view. |
| **ADR-005** | Dual token bucket (3/s & 30/min) + full-jitter backoff | Memenuhi dua batas rate limit OpenF1 free tier sekaligus; full jitter mencegah retry storm. | Ingestion penuh beserta `car_data` membutuhkan ~3.5–4 menit pada free tier. |
| **ADR-006** | `event_hash` SHA-256 sebagai bagian PK `race_control` | Dua pesan `race_control` dapat memiliki timestamp identik dan banyak kolom opsional (`flag`, `sector`, `driver_number`) bernilai `NULL`. Hash deterministik menjamin idempotensi tanpa jebakan `NULL != NULL`. | Normalisasi field sebelum hashing harus konsisten dan tidak boleh diubah tanpa migrasi ulang. |
| **ADR-007** | Batch `UPSERT` + in-batch deduplication | `asyncpg` membatasi maksimal 32.767 bind parameters per query, dan PostgreSQL menolak `ON CONFLICT DO UPDATE` jika dua baris dalam satu statement berbagi key sama. | Sedikit overhead deduplikasi in-memory per batch (~1.000 baris). |
| **ADR-008** | Offline deterministic tests via JSON fixtures | CI tidak boleh flaky karena rate limit, outage, atau live-session lockout OpenF1. | Fixture perlu direkam ulang secara manual apabila skema API OpenF1 berubah. |
| **ADR-009** | Async `202 Accepted` (`BackgroundTasks`) + CLI `python -m app.cli` | Menghindari HTTP timeout saat ingestion ~3,5–4 menit tanpa menambah broker/worker eksternal (Redis/Celery). CLI stdlib (`argparse`) menjadi jalur utama ingestion lokal yang transparan. | `BackgroundTasks` bersifat in-process (tidak bertahan lintas restart); ditangani dengan pembersihan stale run saat startup dan idempotensi penuh. |
| **ADR-010** | Draft debrief Markdown + justifikasi manual (tunda `debrief_notes` ke V2) | Menjaga skema V1 ramping dan memanfaatkan Git untuk versioning narasi analisis personal pada `debriefs/<year>/`. | Belum ada editing catatan lewat UI/API sampai tabel `debrief_notes` ditambahkan di V2. |

---

## 6. Observabilitas, Operasional & Failure Modes

### 6.1 Structured JSON Logging (`structlog`)
Field standar pada setiap baris log JSON:
- `timestamp` (UTC ISO-8601)
- `level` (`info`, `warning`, `error`)
- `event` (snake_case, mis. `ingestion_completed`, `openf1_retry_scheduled`, `db_batch_upserted`)
- `logger`
- `service` (`f1-race-insights`)
- `request_id` (diikat via `structlog.contextvars` pada middleware HTTP)
- `run_id` / `session_key` (jika berada dalam konteks ingestion)
- `exc_info` (hanya saat terjadi exception)

### 6.2 Matriks Failure Modes & Graceful Degradation

| Skenario Kegagalan | Penanganan Sistem | Dampak ke Caller |
| --- | --- | --- |
| OpenF1 HTTP `429` / `5xx` / timeout | Retry dengan exponential backoff + full jitter (hormati `Retry-After`), log setiap percobaan. | Sukses transparan bila pulih; jika retry habis, `ingestion_runs` ditandai `failed` (`error_code` terlihat di `/ingest/runs/{run_id}`) atau exit non-zero pada CLI. |
| OpenF1 live-session lockout (`401`/`403`) | Jangan retry; lempar `ProviderAuthOrLiveRestrictedError`. | `ingestion_runs` ditandai `failed` dengan pesan jelas bahwa akses historis gratis sedang dibatasi saat sesi live (atau `503` bila dipanggil pada endpoint synchronous). |
| Duplikat key dalam 1 batch `car_data` | Deduplikasi in-memory (last-write-wins) sebelum `INSERT ... ON CONFLICT DO UPDATE`. | Tidak ada crash `CardinalityViolationError`. |
| Pembalap DNF / DNS / `lap_duration = null` | `context_gating` menandai lap tidak valid; driver tetap muncul dengan ringkasan parsial & `dnf_or_incomplete` flag. | Response `200 OK` dengan data akurat tanpa crash. |
| Stint terlalu pendek (`n < min_window_samples`) atau `std == 0` | `z_score = null`, `is_anomaly = false`, `anomaly_status = "INSUFFICIENT_DATA"` / `"ZERO_VARIANCE"`. | Tidak ada `ZeroDivisionError` atau `NaN` di JSON. |
| `stints.lap_end` bernilai `NULL` (DNF/terbuka) atau overlap | Fallback deterministik (`next.lap_start - 1` atau `max_lap_number` driver; overlap pilih `stint_number` tertinggi) + warning kualitas data. | Lap tidak hilang atau menyebabkan crash; stint tetap termapping konsisten. |
| Database tidak dapat dijangkau | `GET /ready` mengembalikan `503` dalam batas `DB_READY_CHECK_TIMEOUT_SECONDS`; endpoint data melempar `DatabaseError` (`503`). | `GET /health` tetap `200 OK` (liveness terpisah dari readiness). |
| Ingestion ganda untuk `session_key` yang sama secara bersamaan | Cek run aktif (`status IN ('queued', 'running')`) + partial unique index di DB; tolak permintaan kedua dengan `IngestionAlreadyRunningError`. | `409 Conflict` (jika `session_key` diketahui saat request) atau run duplikat ditandai `failed` dengan `INGESTION_ALREADY_RUNNING`. |
| Server restart saat `BackgroundTasks` ingestion berjalan | Lifespan startup menandai run lama berstatus `queued`/`running` menjadi `failed` (`PROCESS_INTERRUPTED`). | Caller cukup memicu ulang ingestion secara aman (idempotent). |
