# GEMINI.md - Engineering Contract (`f1-race-insights`)

Dokumen ini adalah kontrak engineering permanen untuk repositori `f1-race-insights`.
Seluruh kontributor dan AI agent **WAJIB** mematuhi setiap aturan di bawah ini pada setiap sesi dan perubahan kode.

Referensi desain lengkap:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/SPEC_V1.md](docs/SPEC_V1.md)
- [docs/SPEC_V2.md](docs/SPEC_V2.md)

---

## 1. Gambaran Proyek & Scope V1

`f1-race-insights` adalah platform analisis telemetri Formula 1, deteksi anomali pace, dan race debrief dengan arsitektur **Clean Modular Monolith** (FastAPI + SQLAlchemy 2.0 Async + PostgreSQL/TimescaleDB).

### Kontrak Scope V1
- **Event target**: **GP Abu Dhabi (Yas Marina) 2026** - Race (6 Desember 2026, 58 lap).
- **Sumber data**: OpenF1 API v1 (free tier, data historis, tanpa API key).
  - `session_key` dan `meeting_key` **WAJIB** di-resolve secara dinamis melalui endpoint `/v1/sessions` (bukan hardcoded di kode).
- **Data per pembalap (`laps`, `stints`, `pit`, `car_data`)**: difokuskan pada **4 tim teratas / 8 pembalap**:
  | Tim | Kode (`name_acronym`) |
  | --- | --- |
  | Red Bull Racing | `VER`, `HAD` |
  | McLaren | `PIA`, `NOR` |
  | Mercedes | `ANT`, `RUS` |
  | Ferrari | `HAM`, `LEC` |
  > Catatan: Jangan mengasumsikan atau menaruh nomor pembalap statis di kode maupun spesifikasi. `driver_number` **WAJIB** di-resolve secara dinamis penuh dari `/v1/drivers` berdasarkan `name_acronym` saat ingestion.
- **Data sesi penuh (`race_control`, `weather`, dan metadata `/v1/drivers`)**: **WAJIB** ditarik penuh untuk 1 sesi (semua pembalap dan seluruh track event) agar `context_gating` akurat terhadap insiden mobil lain (termasuk DNF/Retired).

---

## 2. Pragmatic Clean Architecture

### 2.1 Dependency Rule (KETAT)

Arah ketergantungan hanya boleh mengarah ke dalam (`api` / `infrastructure` -> `services` -> `domain`).

| Layer | Lokasi | Boleh Mengimpor | Dilarang Keras Mengimpor |
| --- | --- | --- | --- |
| **Domain** | `backend/app/domain/` | Python stdlib, `app.domain.*`, `app.core.exceptions` (hanya jika 100% pure stdlib) | `fastapi`, `starlette`, `sqlalchemy`, `alembic`, `asyncpg`, `httpx`, `requests`, `pydantic`, `pydantic_settings`, `structlog`, `app.services`, `app.infrastructure`, `app.api` |
| **Core** | `backend/app/core/` | Python stdlib, library lintas-layer (`pydantic-settings`, `structlog`) sesuai modul | `app.api`, `app.services`, `app.infrastructure` |
| **Services** | `backend/app/services/` | `app.domain.*`, `app.core.*`, stdlib | `fastapi`, `starlette`, `sqlalchemy`, `asyncpg`, `httpx`, `requests`, `app.api`, `app.infrastructure` |
| **Infrastructure** | `backend/app/infrastructure/` | `app.domain.*`, `app.core.*`, `sqlalchemy`, `asyncpg`, `httpx`, `pydantic`, stdlib | `fastapi`, `starlette`, `app.api`, `app.services` |
| **API** | `backend/app/api/` | `app.services.*`, `app.domain.*`, `app.core.*`, `app.infrastructure.*` (hanya di wiring dependency/lifespan), `fastapi`, `pydantic` | Query SQL mentah, logika analitik, atau pemanggilan HTTP eksternal langsung |

### 2.2 Aturan Struktur Modul
- `backend/app/domain/models.py`: entitas dan value objects menggunakan `@dataclass(frozen=True, slots=True)` dan `Enum`.
- `backend/app/domain/ports.py`: kontrak interface menggunakan `typing.Protocol` (repository & external data provider).
- `backend/app/domain/analytics/`: fungsi analitik murni, deterministik, bebas I/O, dan bebas side effects.
- `backend/app/core/exceptions.py`: **WAJIB** tetap 100% pure Python stdlib agar aman diimpor oleh `domain/`.
- `backend/app/services/`: orkestrasi use case dan koordinasi port.
- `backend/app/infrastructure/db/`: engine async, ORM models, mapper ORM <-> domain, dan repository `UPSERT`.
- `backend/app/infrastructure/providers/openf1_client.py`: client HTTP OpenF1 beserta rate limiter, timeout, dan retry.
- `backend/app/api/`: Pydantic DTO/schema, router FastAPI, dependency injection wiring, dan exception handler terpusat.
- `backend/app/main.py` & `backend/app/cli.py`: composition root tipis (wiring `infrastructure` -> `services` untuk HTTP server dan CLI lokal seperti `python -m app.cli ingest`, tanpa logika bisnis/analitik).
- Mulai Milestone 1, **WAJIB** ada unit test berbasis AST di `backend/tests/unit/` yang memverifikasi `backend/app/domain/` tidak mengimpor modul terlarang.

### 2.3 Anti Over-Engineering & Anti Cutting Corners
- **Anti Over-Engineering**: hindari abstraksi spekulatif yang belum dibutuhkan (misalnya generic CRUD base repository, CQRS/event bus, DI container pihak ketiga, atau microservices). Gunakan `Protocol` hanya pada batas I/O (`domain/ports.py`). Di V1, analitik pace dihitung **on-read** agar tidak ada cache drift.
- **Anti Cutting Corners**: jangan pernah memanggil OpenF1 dari router, menaruh SQL di `services/`, melemparkan ORM model langsung ke `domain/` atau response API, atau melewati `context_gating` demi mempercepat implementasi.

---

## 3. Robust & Defensive Engineering

### 3.1 Error Handling
- **Dilarang keras** menggunakan bare `except:` atau menelan error secara diam-diam (`except Exception: pass`).
- Seluruh custom exception didefinisikan dalam hierarki yang jelas di `backend/app/core/exceptions.py` (berakar pada `AppError`).
- Setiap exception yang tertangkap wajib salah satu dari:
  1. Ditangani secara eksplisit dengan fallback/recovery yang terdokumentasi dan di-log terstruktur, atau
  2. Dibungkus ulang ke custom exception dengan `raise ... from exc` agar traceback terjaga.
- Router FastAPI tidak boleh membocorkan raw stack trace atau detail internal database ke client; gunakan exception handler terpusat dengan envelope JSON yang konsisten.

### 3.2 External Provider (`openf1_client.py`)
- **Dual Token-Bucket Rate Limiter**: wajib menegakkan batas gratis OpenF1 secara bersamaan:
  - Maksimal **3 request / detik**
  - Maksimal **30 request / menit**
  - Nilai batas wajib dapat dikonfigurasi melalui `pydantic-settings`.
- **Timeout eksplisit**: `httpx.AsyncClient` wajib mengonfigurasi timeout `connect`, `read`, `write`, dan `pool` secara eksplisit (tidak boleh `timeout=None`).
- **Retry dengan Exponential Backoff + Full Jitter**:
  - Retry untuk HTTP `429` (hormati header `Retry-After` bila tersedia), HTTP `5xx`, HTTP `408`, dan transient transport errors (`httpx.TimeoutException`, `httpx.ConnectError`, `httpx.RemoteProtocolError`).
  - **Jangan** retry HTTP `4xx` lainnya (400, 401, 403, 404, 422).
  - Tangani pembatasan sesi live OpenF1 (401/403) dengan exception khusus (`ProviderAuthOrLiveRestrictedError`) dan pesan yang jelas.
- **Chunking `car_data`**: karena telemetri berfrekuensi ~3.7 Hz, tarik `car_data` per pembalap dalam window waktu terukur (default 15 menit, configurable) agar payload tidak timeout atau memicu OOM.
- **Dilarang** memakai `time.sleep()` di dalam kode `async`; selalu gunakan `asyncio.sleep()` dan clock monotonik (`time.monotonic()`) untuk rate limiter.

### 3.3 Database Ingestion (100% Idempotent)
- Seluruh penulisan data hasil ingestion wajib menggunakan PostgreSQL `INSERT ... ON CONFLICT (<composite_key>) DO UPDATE SET ...` (`UPSERT`). Re-run ingestion pada sesi yang sama **tidak boleh** membuat baris ganda.
- Batch `UPSERT` wajib dipecah ke ukuran aman agar tidak pernah melampaui batas **32.767 bind parameters** pada `asyncpg` (gunakan `floor(32767 / jumlah_kolom)`, default aman `1000` baris/batch).
- Hypertable TimescaleDB (`car_data`) wajib menyertakan kolom partisi waktu (`recorded_at`) di dalam `PRIMARY KEY` / constraint uniknya.
- `race_control` wajib memakai `event_hash` SHA-256 deterministik pada composite key `(session_key, event_hash)` agar aman dari kolom `NULL` dan dua event dengan timestamp identik.
- Seluruh timestamp wajib **timezone-aware UTC** (`TIMESTAMPTZ` di PostgreSQL, `timezone.utc` di Python). Dilarang memakai `datetime.utcnow()` atau naive datetime.

### 3.4 Algoritma Analitik Defensif
- `fuel_correction`: koreksi default `0.03` s/kg (configurable) untuk menormalkan penurunan bobot bahan bakar sepanjang balapan.
- `context_gating`: wajib menandai dan mengecualikan dari baseline pace: Lap 1, pit in-lap, pit out-lap, Yellow Flag, Double Yellow Flag, VSC, SC, Red Flag, serta lap dengan durasi kosong/tidak valid. Output analitik wajib menyertakan ringkasan efisiensi gating (`naive_anomaly_count`, `gated_anomaly_count`, `suppressed_count`).
- `stint_mapping`: mapping `lap -> stint` wajib menggunakan aturan deterministik eksplisit, termasuk fallback aman saat `stints.lap_end` bernilai `NULL` (kasus DNF/stint terbuka).
- `ewma` & `zscore`: wajib dihitung pada clean fuel-corrected laps dan reset per stint/perubahan compound (EWMA tidak boleh mem-blend lintas pit stop). `zscore` wajib menggunakan **rolling-window Z-score pada EWMA residual** (bukan whole-stint Z-score mentah) agar degradasi ban linear di stint panjang tidak memicu false alarm, dengan guard sampel terlalu sedikit (`n < min_window_samples`) dan varians nol (`std <= 1e-9`).
- `telemetry_alignment`: perbandingan telemetri dua lap wajib menyelaraskan sampel berdasarkan **jarak kumulatif** (integrasi `speed` terhadap waktu, dinormalisasi ke panjang lap/sektor) beserta kurva `delta_s` - 100% pure Python stdlib di `domain/analytics/telemetry_alignment.py`.
- **Graceful Degradation**: wajib menangani `None`/`null`/`NaN`/`inf`, division-by-zero, list kosong, stint pendek, dan pembalap DNF/Retired/DNS tanpa crash. Kembalikan `None` beserta alasan/status eksplisit; **dilarang keras** membocorkan `NaN` atau `Infinity` ke response JSON.

---

## 4. Enterprise-Grade Hygiene, Observability & Quality Gates

### 4.1 Konfigurasi
- Seluruh konfigurasi terpusat dan tervalidasi di `backend/app/core/config.py` menggunakan `pydantic-settings` (`BaseSettings`).
- **Dilarang keras** hardcode secret, password, kredensial DB, atau base URL API di source code Python maupun `backend/alembic.ini`.
- Simpan template variabel environment hanya di `.env.example`; file `.env` tidak boleh di-commit.

### 4.2 Structured Logging (JSON)
- Gunakan `structlog` dengan output JSON terstruktur (timestamp UTC ISO-8601, `level`, `event`, `logger`, plus context seperti `request_id`, `run_id`, `session_key`).
- Event yang **WAJIB** tercatat:
  - Awal/akhir ingestion beserta `duration_ms` dan status.
  - Jumlah baris tersimpan per tabel (`rows_upserted`).
  - Penundaan rate limiter dan setiap retry (`attempt`, `status_code`, `wait_s`, `endpoint`).
  - Error trace untuk kegagalan tak terduga dan kegagalan upstream setelah retry habis.
- Dilarang memakai `print()` untuk logging aplikasi.

### 4.3 Endpoint Operasional & Migrasi
- Endpoint operasional wajib:
  - `GET /health`: liveness probe cepat (tanpa koneksi DB).
  - `GET /ready`: readiness probe yang memverifikasi koneksi DB (`SELECT 1` dengan timeout eksplisit).
- Seluruh perubahan skema database wajib dikelola lewat **Alembic** (`backend/alembic/`). **Dilarang** menggunakan `Base.metadata.create_all()` di runtime aplikasi/production.

### 4.4 Quality Gates & Testing Deterministik
Sebelum menyelesaikan milestone atau merge perubahan, seluruh perintah berikut (dijalankan dari `backend/`) **WAJIB** lulus:

```bash
ruff check .
ruff format --check .
mypy app tests
pytest
```

- **Deterministik & Offline**: seluruh unit test dan integration test di `backend/tests/` **WAJIB** berjalan tanpa koneksi internet menggunakan recorded JSON fixtures di `backend/tests/fixtures/`.
- **Ukuran fixture**: simpan slice JSON yang representatif dan ringkas (jangan commit dump mentah `car_data` berukuran puluhan MB ke Git).
- **GitHub Actions CI** wajib menjalankan seluruh quality gate di atas secara offline (dengan service container PostgreSQL/TimescaleDB untuk integration tests).

---

## 5. Konvensi Kerja Agent

1. **Hormati batas scope**: jangan menambahkan fitur bisnis di luar milestone yang sedang disetujui.
2. **Jangan menebak skema/fakta eksternal**: verifikasi field OpenF1 menggunakan dokumentasi atau recorded fixture sebelum menulis parser.
3. **Verifikasi sebelum melapor selesai**: jalankan command verifikasi yang relevan dan laporkan secara jujur bila ada pengecekan yang belum dapat dijalankan (misalnya dependency/Docker belum aktif).
4. **Bahasa**: identifier kode, docstring, komentar, dan pesan log memakai bahasa Inggris yang ringkas dan jelas; dokumentasi operasional (`docs/`, `GEMINI.md`) dan debrief boleh berbahasa Indonesia dengan istilah teknis Inggris yang baku.

---

## 6. Konvensi Git, Branching & Commit

1. **Branching & PR**:
   - Gunakan **branch per milestone/fitur** dari `main` (mis. `feat/m1-core-foundation`, `feat/m2-openf1-ingestion`, `fix/...`) dan gabungkan melalui **Pull Request ke `main`**.
   - Jaga branch `main` selalu hijau (lulus seluruh quality gate dan CI).
2. **Format Conventional Commits**:
   - Gunakan format `<type>(<scope>): <imperative subject>` dengan panjang subjek **maksimal 72 karakter** (gunakan huruf kecil untuk subjek, tanpa titik di akhir).
   - Jelaskan konteks, alasan, atau detail tambahan pada **commit body** bila diperlukan.
   - **Type yang diizinkan**: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`, `ci`.
   - **Scope proyek**: `repo`, `infra`, `core`, `domain`, `analytics`, `db`, `providers`, `services`, `api`, `cli`, `debrief`, `frontend`, `ui`, `docs`, `ci`.
3. **Atomic Commits & Hygiene**:
   - Satu perubahan logis per commit; hindari menggabungkan perubahan tidak terkait (`and`-chain lintas layer) dalam satu commit.
   - Sertakan unit/integration test bersama modul yang diujinya pada commit yang sama agar setiap commit tetap teruji secara mandiri.
   - **Dilarang keras** men-stage atau meng-commit `.env`, kredensial lokal, dump DB mentah, `node_modules/`, maupun artefak `.venv/`. Selalu verifikasi `git status` sebelum commit.

---

## 7. Standar Frontend V2 (`frontend/`)

Mulai Milestone 5 (V2.0), aplikasi antarmuka interaktif berada di direktori `frontend/` dengan stack **Vite + React + TypeScript + Tailwind CSS + shadcn/ui + Apache ECharts + TanStack Query + `openapi-typescript`**.

### 7.1 Arsitektur, Contract-First & Struktur Folder
- **Contract-First OpenAPI**: seluruh tipe DTO API di `frontend/src/api/schema.d.ts` **WAJIB** di-generate dari skema OpenAPI FastAPI melalui `python -m app.cli export-openapi --output ../frontend/openapi.json` diikuti `npm run api:types`. **Dilarang** mengedit `schema.d.ts` secara manual atau menduplikasi definisi DTO backend secara terpisah.
- **Konfigurasi Environment**: base URL API diatur lewat `VITE_API_BASE_URL` (template di `frontend/.env.example`, default `http://127.0.0.1:8000`). **Dilarang** meng-commit file `.env` lokal atau menaruh kredensial di kode frontend.
- **Struktur Modul Wajib**:
  - `frontend/src/api/`: `schema.d.ts` (generated), `client.ts` (typed HTTP client + parsing `ErrorEnvelope`), dan `queries.ts` (TanStack Query hooks & keys).
  - `frontend/src/components/ui/`: komponen primitif shadcn/ui (`button`, `card`, `badge`, `select`, `tabs`, `skeleton`, `alert`).
  - `frontend/src/components/charts/`: wrapper Apache ECharts reusable (`EChartBox.tsx`) dengan `ResizeObserver`, dispose aman saat unmount, dukungan `group` untuk `echarts.connect()`, dan tema dark pit-wall.
  - `frontend/src/components/layout/`: App Shell, navigasi atas, global Session Selector, dan indikator status API (`/health` + `/ready`).
  - `frontend/src/features/`: modul fitur terpisah (`sessions/`, `pace/`, `anomalies/`, `telemetry/`, `debrief/`, `ingestion/`).
  - `frontend/src/lib/`: utilitas pemformatan (`tabular-nums`, waktu lap/delta/UTC) dan token warna tema pit-wall + palet compound ban F1 resmi.
  - `frontend/src/test/`: setup Vitest/RTL dan recorded JSON fixtures offline.

### 7.2 Ketat TypeScript, UI Pit-Wall & Defensive Rendering
- `tsconfig` **WAJIB** mengaktifkan `"strict": true` dan `"noUncheckedIndexedAccess": true`. **Dilarang** memakai `any` atau `@ts-ignore` untuk melewati error tipe.
- Tema default adalah **dark pit-wall** kontras tinggi dengan `tabular-nums` pada seluruh angka telemetri, lap time, delta, Z-score, dan hitungan baris.
- Warna compound ban **WAJIB** konsisten mengikuti standar F1 (`SOFT` merah, `MEDIUM` kuning, `HARD` putih, `INTERMEDIATE` hijau, `WET` biru).
- Setiap tampilan yang membaca API **WAJIB** menangani state loading (skeleton), empty state, error state (pesan ramah dari `ErrorEnvelope` + tombol retry), serta nilai `null` tanpa pernah menampilkan `NaN` atau `Infinity`.

### 7.3 Quality Gates & Pengujian Offline Frontend
Sebelum menyelesaikan milestone V2 atau merge PR, seluruh perintah berikut (dijalankan dari `frontend/`) **WAJIB** lulus:

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

- **Deterministik & Offline**: seluruh pengujian Vitest + React Testing Library **WAJIB** berjalan tanpa koneksi internet maupun backend aktif menggunakan JSON fixtures ringkas di `frontend/src/test/fixtures/`.
- **GitHub Actions CI**: job `frontend-quality` wajib menjalankan `npm ci`, lint, format check, typecheck, `npm test` (di balik strict offline proxy `HTTP_PROXY`/`HTTPS_PROXY=http://127.0.0.1:9`), dan `npm run build` pada Node.js LTS.

