# Specification V1 — `f1-race-insights`

Dokumen ini mendefinisikan scope V1, skema database PostgreSQL/TimescaleDB, spesifikasi algoritma analitik, kontrak endpoint FastAPI, strategi error handling, serta rencana Milestone 1–4.

---

## 1. Scope V1

### 1.1 Target Event & Sumber Data
- **Event**: **2026 Abu Dhabi Grand Prix — Yas Marina Circuit** (Race)
- **Tanggal**: 6 Desember 2026
- **Jarak**: 58 lap × 5,281 km (306,188 km)
- **Provider**: OpenF1 API v1 (`https://api.openf1.org/v1`), free tier (data historis, tanpa API key)
- **Resolusi sesi**: `session_key` dan `meeting_key` tidak di-hardcode; di-resolve secara dinamis melalui `GET /v1/sessions` menggunakan filter `year=2026`, `country_name=United Arab Emirates`, `session_name=Race` (atau menerima `session_key` eksplisit dari request).

### 1.2 Cakupan Pembalap & Endpoint OpenF1
- **Penarikan per pembalap** (`laps`, `stints`, `pit`, `car_data`) — **4 tim teratas / 8 pembalap** (tanpa asumsi nomor pembalap statis; `driver_number` di-resolve dinamis penuh dari `/v1/drivers` berdasarkan `name_acronym`):

| Tim | `name_acronym` | Resolusi `driver_number` |
| --- | --- | --- |
| Red Bull Racing | `VER` | Dinamis dari `/v1/drivers` |
| Red Bull Racing | `HAD` | Dinamis dari `/v1/drivers` |
| McLaren | `PIA` | Dinamis dari `/v1/drivers` |
| McLaren | `NOR` | Dinamis dari `/v1/drivers` |
| Mercedes | `ANT` | Dinamis dari `/v1/drivers` |
| Mercedes | `RUS` | Dinamis dari `/v1/drivers` |
| Ferrari | `HAM` | Dinamis dari `/v1/drivers` |
| Ferrari | `LEC` | Dinamis dari `/v1/drivers` |

- **Penarikan penuh 1 sesi**:
  - `/v1/drivers`: seluruh pembalap dalam sesi (1 request, `is_tracked = true` untuk 8 target driver) agar nama/kode pembalap non-top-4 yang muncul di insiden `race_control` tetap dapat diidentifikasi.
  - `/v1/race_control`: **penuh 1 sesi** (semua bendera, SC, VSC, Red Flag, penalti, insiden, termasuk DNF pembalap lain).
  - `/v1/weather`: **penuh 1 sesi** (suhu lintasan, udara, kelembapan, tekanan, angin, hujan).

### 1.3 Estimasi Budget Rate Limit (Free Tier: 3 req/s & 30 req/min)
| Tahap | Endpoint | Jumlah Request |
| --- | --- | --- |
| Metadata & konteks | `sessions`, `drivers`, `race_control`, `weather` | 4 |
| Ringkasan 8 pembalap | `laps`, `stints`, `pit` (3 × 8) | 24 |
| Telemetri 8 pembalap (chunk 15 menit, ~120 menit sesi) | `car_data` (8 × 8) | ~64 |
| **Total estimasi** | | **~92 request (~3,5–4 menit)** |

### 1.4 Out of Scope V1
- Streaming live/real-time telemetry (memerlukan akun OAuth2 OpenF1).
- Penarikan `car_data` untuk seluruh grid (~22 mobil) atau sesi Practice/Qualifying (meski skema mendukungnya untuk V2).
- Distributed task queue / worker terpisah (Redis/Celery/RQ) — V1 cukup menggunakan CLI lokal (`python -m app.cli ingest`) dan FastAPI `BackgroundTasks`.
- Tabel `debrief_notes` / CRUD catatan debrief di database — dicadangkan untuk tahap UI/V2; pada V1 justifikasi analitis personal ditulis langsung pada file Markdown draft di `debriefs/<year>/`.
- Autentikasi pengguna, RBAC, atau multi-tenancy.
- Model ML black-box (V1 fokus pada analitik statistik yang transparan dan mudah diaudit).
- Frontend dashboard interaktif (direncanakan pasca-Milestone 4 di `frontend/`).

---

## 2. Skema Database (PostgreSQL 16 + TimescaleDB)

Ekstensi wajib pada migrasi awal Alembic:
```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;
```

Seluruh kolom waktu menggunakan `TIMESTAMPTZ` (disimpan dan dibaca sebagai UTC).

```mermaid
erDiagram
    sessions ||--o{ drivers : "has"
    sessions ||--o{ race_control : "has"
    sessions ||--o{ weather : "has"
    sessions |o--o{ ingestion_runs : "tracks"
    drivers ||--o{ laps : "completes"
    drivers ||--o{ stints : "runs"
    drivers ||--o{ pit_stops : "makes"
    drivers ||--o{ car_data : "emits"
```

### 2.1 `sessions` (Regular Table)
- **Primary Key**: `(session_key)`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `meeting_key` `INTEGER NOT NULL`
  - `session_name` `VARCHAR(64) NOT NULL`
  - `session_type` `VARCHAR(64) NOT NULL`
  - `date_start` `TIMESTAMPTZ NOT NULL`
  - `date_end` `TIMESTAMPTZ NULL`
  - `gmt_offset` `VARCHAR(16) NULL`
  - `circuit_key` `INTEGER NULL`
  - `circuit_short_name` `VARCHAR(64) NULL`
  - `country_key` `INTEGER NULL`
  - `country_code` `VARCHAR(8) NULL`
  - `country_name` `VARCHAR(100) NULL`
  - `location` `VARCHAR(100) NULL`
  - `year` `SMALLINT NOT NULL`
  - `total_laps` `SMALLINT NULL` *(diisi dari max `lap_number` / konfigurasi sesi bila tersedia)*
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index**: `(year, country_name, session_name)`.

### 2.2 `drivers` (Regular Table)
- **Primary Key**: `(session_key, driver_number)`
- **Foreign Key**: `(session_key) REFERENCES sessions(session_key) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `driver_number` `SMALLINT NOT NULL`
  - `name_acronym` `VARCHAR(8) NOT NULL`
  - `broadcast_name` `VARCHAR(64) NULL`
  - `full_name` `VARCHAR(128) NOT NULL`
  - `first_name` `VARCHAR(64) NULL`
  - `last_name` `VARCHAR(64) NULL`
  - `team_name` `VARCHAR(128) NULL`
  - `team_colour` `VARCHAR(8) NULL`
  - `country_code` `VARCHAR(8) NULL`
  - `headshot_url` `TEXT NULL`
  - `is_tracked` `BOOLEAN NOT NULL DEFAULT FALSE`
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index**: `(session_key, name_acronym)`.

### 2.3 `laps` (Regular Table)
- **Primary Key**: `(session_key, driver_number, lap_number)`
- **Foreign Key**: `(session_key, driver_number) REFERENCES drivers(session_key, driver_number) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `driver_number` `SMALLINT NOT NULL`
  - `lap_number` `SMALLINT NOT NULL`
  - `date_start` `TIMESTAMPTZ NULL`
  - `lap_duration_s` `DOUBLE PRECISION NULL` *(mapping dari `lap_duration`; sering `null` pada Lap 1 atau lap DNF)*
  - `sector_1_s` `DOUBLE PRECISION NULL` *(mapping dari `duration_sector_1`)*
  - `sector_2_s` `DOUBLE PRECISION NULL` *(mapping dari `duration_sector_2`)*
  - `sector_3_s` `DOUBLE PRECISION NULL` *(mapping dari `duration_sector_3`)*
  - `i1_speed` `SMALLINT NULL`
  - `i2_speed` `SMALLINT NULL`
  - `st_speed` `SMALLINT NULL` *(speed trap km/h)*
  - `is_pit_out_lap` `BOOLEAN NOT NULL DEFAULT FALSE`
  - `segments_sector_1` `JSONB NULL`
  - `segments_sector_2` `JSONB NULL`
  - `segments_sector_3` `JSONB NULL`
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index**: `(session_key, lap_number)`, `(session_key, driver_number, date_start)`.

### 2.4 `stints` (Regular Table)
- **Primary Key**: `(session_key, driver_number, stint_number)`
- **Foreign Key**: `(session_key, driver_number) REFERENCES drivers(session_key, driver_number) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `driver_number` `SMALLINT NOT NULL`
  - `stint_number` `SMALLINT NOT NULL`
  - `compound` `VARCHAR(32) NULL` *(mis. `SOFT`, `MEDIUM`, `HARD`, `INTERMEDIATE`, `WET`, `UNKNOWN`)*
  - `lap_start` `SMALLINT NULL`
  - `lap_end` `SMALLINT NULL`
  - `tyre_age_at_start` `SMALLINT NULL` *(mapping langsung dari `tyre_age_at_start` OpenF1)*
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 2.5 `pit_stops` (Regular Table)
- **Primary Key**: `(session_key, driver_number, lap_number)`
- **Foreign Key**: `(session_key, driver_number) REFERENCES drivers(session_key, driver_number) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `driver_number` `SMALLINT NOT NULL`
  - `lap_number` `SMALLINT NOT NULL`
  - `recorded_at` `TIMESTAMPTZ NULL` *(mapping dari `date`)*
  - `pit_duration_s` `DOUBLE PRECISION NULL` *(mapping dari `pit_duration`)*
  - `lane_duration_s` `DOUBLE PRECISION NULL` *(mapping dari `lane_duration` jika tersedia)*
  - `stop_duration_s` `DOUBLE PRECISION NULL` *(mapping dari `stop_duration` jika tersedia)*
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index**: `(session_key, recorded_at)`.

### 2.6 `car_data` (TimescaleDB Hypertable)
- **Hypertable**: `SELECT create_hypertable('car_data', 'recorded_at', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);`
- **Primary Key**: `(session_key, driver_number, recorded_at)` *(wajib menyertakan kolom partisi `recorded_at`)*
- **Foreign Key**: `(session_key, driver_number) REFERENCES drivers(session_key, driver_number) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `driver_number` `SMALLINT NOT NULL`
  - `recorded_at` `TIMESTAMPTZ NOT NULL` *(mapping dari `date`)*
  - `speed` `SMALLINT NULL` *(km/h)*
  - `rpm` `INTEGER NULL`
  - `n_gear` `SMALLINT NULL` *(mapping dari `n_gear`, 0–8)*
  - `throttle` `SMALLINT NULL` *(0–100)*
  - `brake` `SMALLINT NULL` *(0–100)*
  - `drs` `SMALLINT NULL` *(tetap nullable untuk kompatibilitas regulasi active aero 2026)*
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index**: `(session_key, driver_number, recorded_at DESC)` (otomatis terdukung PK; TimescaleDB juga membuat index pada `recorded_at DESC`).
- **Catatan Kompresi**: Kompresi hypertable (`segmentby = 'session_key, driver_number'`, `orderby = 'recorded_at ASC'`) opsional di pasca-V1 setelah volume lintas beberapa balapan terkumpul.

### 2.7 `race_control` (Regular Table)
- **Primary Key**: `(session_key, event_hash)`
- **Foreign Key**: `(session_key) REFERENCES sessions(session_key) ON DELETE CASCADE` *(sengaja tidak FK ke `drivers` agar pesan yang merujuk nomor mobil non-standar atau `null` tidak menggagalkan ingestion)*
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `event_hash` `CHAR(64) NOT NULL` *(SHA-256 hex deterministik)*
  - `recorded_at` `TIMESTAMPTZ NOT NULL` *(mapping dari `date`)*
  - `category` `VARCHAR(64) NULL`
  - `flag` `VARCHAR(64) NULL`
  - `scope` `VARCHAR(32) NULL`
  - `sector` `SMALLINT NULL`
  - `driver_number` `SMALLINT NULL`
  - `lap_number` `SMALLINT NULL`
  - `qualifying_phase` `SMALLINT NULL`
  - `message` `TEXT NOT NULL`
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Formula `event_hash`** (SHA-256 lowercase hex dari UTF-8):
  ```text
  "{session_key}|{recorded_at_utc_iso}|{category}|{flag}|{scope}|{sector}|{driver_number}|{lap_number}|{qualifying_phase}|{message}"
  ```
  Nilai `None` dinormalisasi menjadi string kosong `""`; `recorded_at_utc_iso` memakai format `isoformat(timespec="microseconds")` dalam UTC (`+00:00`); `message` di-strip whitespace tepi.
- **Index**: `(session_key, recorded_at)`, `(session_key, lap_number)`.

### 2.8 `weather` (Regular Table — Hypertable-Ready)
- **Primary Key**: `(session_key, recorded_at)`
- **Foreign Key**: `(session_key) REFERENCES sessions(session_key) ON DELETE CASCADE`
- **Kolom**:
  - `session_key` `INTEGER NOT NULL`
  - `recorded_at` `TIMESTAMPTZ NOT NULL` *(mapping dari `date`)*
  - `air_temperature_c` `DOUBLE PRECISION NULL`
  - `track_temperature_c` `DOUBLE PRECISION NULL`
  - `humidity_pct` `DOUBLE PRECISION NULL`
  - `pressure_hpa` `DOUBLE PRECISION NULL`
  - `wind_speed_ms` `DOUBLE PRECISION NULL`
  - `wind_direction_deg` `SMALLINT NULL`
  - `rainfall` `SMALLINT NULL` *(0 = kering, 1+ = hujan)*
  - `ingested_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 2.9 `ingestion_runs` (Operational Audit Table)
- **Primary Key**: `(id)`
- **Foreign Key**: `(session_key) REFERENCES sessions(session_key) ON DELETE SET NULL`
- **Kolom**:
  - `id` `UUID NOT NULL`
  - `session_key` `INTEGER NULL` *(nullable jika gagal saat resolve sesi)*
  - `requested_year` `SMALLINT NULL`
  - `requested_country` `VARCHAR(100) NULL`
  - `requested_session_name` `VARCHAR(64) NULL`
  - `target_drivers` `JSONB NOT NULL` *(list `name_acronym`)*
  - `include_car_data` `BOOLEAN NOT NULL`
  - `status` `VARCHAR(16) NOT NULL` *(`queued`, `running`, `succeeded`, `failed`)*
  - `created_at` `TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `started_at` `TIMESTAMPTZ NULL` *(diisi saat worker benar-benar mulai berjalan)*
  - `finished_at` `TIMESTAMPTZ NULL`
  - `duration_ms` `INTEGER NULL` *(dihitung dari `started_at` ke `finished_at`)*
  - `row_counts` `JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `retry_count` `INTEGER NOT NULL DEFAULT 0`
  - `rate_limit_wait_ms` `INTEGER NOT NULL DEFAULT 0`
  - `error_code` `VARCHAR(64) NULL`
  - `error_message` `TEXT NULL`
- **Partial Unique Index**: `UNIQUE (session_key) WHERE status IN ('queued', 'running') AND session_key IS NOT NULL` *(mencegah dua ingestion paralel untuk sesi yang sama di level database)*.

### 2.10 Aturan `UPSERT` & Batch Size
- Semua repository ingestion memakai `sqlalchemy.dialects.postgresql.insert(...).on_conflict_do_update(...)` dengan conflict target = composite PK tabel terkait.
- Setiap batch dideduplikasi in-memory (last-write-wins berdasarkan composite PK) sebelum dieksekusi agar terhindar dari `CardinalityViolationError`.
- Ukuran batch aman: `min(INGESTION_UPSERT_BATCH_SIZE, 32767 // column_count)` (default `INGESTION_UPSERT_BATCH_SIZE=1000`).

---

## 3. Spesifikasi Analitik (`backend/app/domain/analytics/`)

### 3.1 Context Gating
Setiap lap dievaluasi terhadap daftar `gate_reasons` (bisa lebih dari satu; lap dianggap `is_clean = True` hanya jika `gate_reasons` kosong):

| Prioritas | Reason | Kondisi |
| --- | --- | --- |
| 1 | `MISSING_DURATION` | `lap_duration_s is None` |
| 2 | `INVALID_DURATION` | `NaN`, `inf`, atau `lap_duration_s <= 0` |
| 3 | `LAP_1` | `lap_number == 1` |
| 4 | `PIT_IN_LAP` | Ada baris `pit_stops` pada `(driver_number, lap_number)` |
| 5 | `PIT_OUT_LAP` | `laps.is_pit_out_lap is True` atau `(driver_number, lap_number - 1)` ada di `pit_stops` |
| 6 | `RED_FLAG` | Overlap dengan interval `RED` dari `race_control` |
| 7 | `SAFETY_CAR` | Overlap dengan interval `SAFETY CAR DEPLOYED` sampai `IN THIS LAP` / `TRACK CLEAR` |
| 8 | `VSC` | Overlap dengan interval `VIRTUAL SAFETY CAR DEPLOYED` sampai `ENDING` / `TRACK CLEAR` |
| 9 | `DOUBLE_YELLOW` | Overlap dengan `DOUBLE YELLOW` (`scope` `Track` atau `Sector`) sampai `CLEAR` |
| 10 | `YELLOW_FLAG` | Overlap dengan `YELLOW` (`scope` `Track` atau `Sector`) sampai `CLEAR` |

- **Pencocokan jendela waktu**: jika `date_start` dan `lap_duration_s` valid, gunakan interval `[date_start, date_start + lap_duration_s]`. Jika `date_start` kosong (`None`), fallback ke pencocokan `race_control.lap_number == lap.lap_number` dan tambahkan warning kualitas data.

### 3.2 Aturan Eksplisit Mapping `lap -> stint` (`stint_mapping.py`)
Setiap lap seorang pembalap dipetakan ke satu stint secara deterministik:
1. Urutkan daftar `stints` pembalap secara menaik berdasarkan `stint_number`.
2. Abaikan baris stint rusak dengan `lap_start is None` dan catat warning `MALFORMED_STINT`.
3. Tentukan `effective_lap_end` untuk stint ke-`i`:
   - Jika `stint_i.lap_end is not None`: gunakan `stint_i.lap_end`.
   - Else jika terdapat stint berikutnya `stint_{i+1}` yang memiliki `lap_start is not None`: gunakan `stint_{i+1}.lap_start - 1`.
   - Else *(stint terakhir dengan `lap_end = NULL`, misalnya kasus DNF atau record OpenF1 terbuka)*: gunakan `max(lap_number)` dari seluruh lap pembalap tersebut pada sesi itu (sehingga seluruh lap `>= stint_i.lap_start` masuk ke stint terakhir).
4. Lap `L` cocok dengan stint ke-`i` bila `stint_i.lap_start <= L.lap_number <= effective_lap_end`.
5. **Tie-breaker overlap** (jika data mentah OpenF1 memiliki rentang stint tumpang tindih): pilih stint dengan `stint_number` **tertinggi** dan catat warning `OVERLAPPING_STINT_RANGE`.
6. **Fallback lap tanpa stint** (jika `stints` kosong atau ada gap antar rentang): tetapkan `stint_number = None`, `compound = "UNKNOWN"`, catat warning `UNMAPPED_STINT_LAP`, dan kecualikan lap tersebut dari perhitungan EWMA/Z-score lintas lap (`anomaly_status = "UNMAPPED_STINT"`).

### 3.3 Fuel Correction
- Rumus:
  ```text
  remaining_laps    = max(0, total_race_laps - lap_number)
  remaining_fuel_kg = remaining_laps * fuel_burn_kg_per_lap
  fuel_corrected_s  = lap_duration_s - (remaining_fuel_kg * fuel_effect_s_per_kg)
  ```
- Default (configurable):
  - `fuel_effect_s_per_kg = 0.03`
  - `fuel_burn_kg_per_lap = 1.65` *(estimasi engineering untuk 2026; dapat di-override per request/sesi)*
- `total_race_laps` diambil dari `sessions.total_laps`, fallback ke `max(lap_number)` dari seluruh lap sesi yang tersedia. Jika `lap_duration_s` tidak valid/finite, kembalikan `None`.

### 3.4 EWMA (Trend Pace, Residual & Gradual Drift)
- Dihitung pada nilai `fuel_corrected_s` untuk lap `is_clean == True` yang memiliki `stint_number is not None`, **dikelompokkan dan di-reset per `(driver, stint)`**.
- Lap tidak clean dilewati (`ewma_s = None`, `ewma_residual_s = None`) **tanpa** me-reset state EWMA sebelumnya di stint yang sama.
- Rumus (default `alpha = 0.3`, tervalidasi `0 < alpha <= 1`):
  - Lap clean pertama di stint: `ewma_0 = x_0`, `ewma_residual_0 = None`
  - Lap clean ke-`t`:
    ```text
    ewma_residual_t = x_t - ewma_{t-1}
    ewma_t          = alpha * x_t + (1 - alpha) * ewma_{t-1}
    ```
  *(Residual satu-langkah memakai `ewma_{t-1}` agar anomali lap `t` tidak mencemari baseline-nya sendiri.)*
- `ewma_s` bersama `degradation_slope_s_per_lap` (OLS linear sederhana pada clean `fuel_corrected_s` terhadap indeks lap stint bila `n >= 3`, dengan guard denominator `0`) menangkap **gradual drift** / degradasi ban.

### 3.5 Rolling-Window Z-Score pada EWMA Residual (Sudden Spike)
Untuk mencegah degradasi ban linear pada stint panjang memicu false alarm (kelemahan Z-score whole-stint mentah), `z_score` dihitung pada **jendela historis kausal (trailing rolling window) dari `ewma_residual_s`** (hanya lap `is_clean == True` dalam stint yang sama, reset per stint):
- Default parameter (configurable via `core/config.py` / `.env`):
  - `zscore_window = 6` *(maksimal jumlah `ewma_residual` sebelumnya dalam jendela `[t-W, ..., t-1]`, tidak menyertakan lap `t` sendiri agar spike tidak menggembungkan `std`)*
  - `min_window_samples = 4` *(minimum jumlah residual valid pada jendela sebelum Z-score dievaluasi)*
  - `z_threshold = 2.0`
- Guard:
  - Jika lap tidak punya `ewma_residual_s` (mis. lap clean pertama di stint atau lap tidak clean) atau jumlah sampel jendela `< min_window_samples` -> `z_score = None`, `is_anomaly = False`, `status = "INSUFFICIENT_DATA"`.
  - Hitung sample mean dan sample standard deviation (`ddof = 1`) pada jendela prior `[t-W, ..., t-1]`. Jika `not isfinite(std)` atau `std <= 1e-9` -> `z_score = None`, `is_anomaly = False`, `status = "ZERO_VARIANCE"`.
- Klasifikasi & interpretasi **sudden spike vs gradual drift**:
  - `z = (ewma_residual_t - mean_window) / std_window`
  - `z >= z_threshold` -> `is_anomaly = True`, `direction = "SLOW"` *(sudden spike melambat, mis. lockup, trafik mendadak, masalah teknis)*
  - `z <= -z_threshold` -> `is_anomaly = True`, `direction = "FAST"` *(sudden spike lebih cepat, mis. clean air / push lap mendadak)*
  - `|z| < z_threshold` disertai kenaikan konsisten `ewma_s` dan `degradation_slope_s_per_lap > 0` -> **gradual drift** (degradasi ban normal, bukan false-alarm spike).

### 3.6 Ringkasan Efisiensi Context-Gating
Output analitik (`/pace`, `/anomalies`, dan `/debrief`) wajib menyertakan objek `gating_summary` untuk mengukur dampak penyaringan noise:
- `naive_anomaly_count` (`int`): jumlah lap yang ter-flag anomali ketika pipeline EWMA + rolling-window Z-score yang identik dijalankan **tanpa** `context_gating` (hanya mengecualikan `MISSING_DURATION`, `INVALID_DURATION`, dan `UNMAPPED_STINT`).
- `gated_anomaly_count` (`int`): jumlah lap yang ter-flag anomali **setelah** `context_gating` diterapkan (hanya lap `is_clean == True`).
- `suppressed_count` (`int`): jumlah lap yang ter-flag anomali pada mode naive **dan** memiliki `is_clean == False` (false alarm akibat Lap 1/pit/bendera/VSC/SC/Red Flag yang berhasil ditekan oleh gating).
  > *Catatan invarian*: `0 <= suppressed_count <= naive_anomaly_count`. Nilai `suppressed_count` tidak selalu sama persis dengan `naive_anomaly_count - gated_anomaly_count`, karena membuang outlier ekstrem (mis. lap SC) kadang dapat menurunkan `std` jendela dan *meng-unmask* anomali clean yang sebelumnya tertutup.

### 3.7 Telemetry Distance Alignment (`domain/analytics/telemetry_alignment.py`)
Modul murni (100% Python stdlib, tanpa NumPy/SciPy) untuk menyelaraskan `car_data` dua lap (Lap A dan Lap B) berbasis jarak tempuh kumulatif, bukan sekadar downsampling timestamp:
1. **Persiapan sampel**: ambil sampel `car_data` pada jendela `[date_start, date_start + lap_duration_s]` untuk masing-masing lap, urutkan menaik berdasarkan `recorded_at`, dan deduplikasi timestamp identik. Hitung waktu relatif `t_i = (recorded_at_i - t_start).total_seconds()`.
2. **Integrasi jarak kumulatif (trapesium)**: konversi `speed` dari `km/h` ke `m/s` (`v = speed / 3.6`), lalu hitung:
   ```text
   d_0 = 0.0
   d_i = d_{i-1} + 0.5 * (v_{i-1} + v_i) * (t_i - t_{i-1})
   ```
   Lewati sampel dengan `speed is None` atau `dt <= 0`; catat warning `TELEMETRY_TIME_GAP` jika `dt > 1.5` detik. Bila jumlah sampel valid `< 2` atau `d_total <= 0`, lempar `InsufficientDataError` (`422`).
3. **Normalisasi ke panjang lap/sektor**:
   - Gunakan `target_distance_m` dari `reference_distance_m` (default `5281.0` m untuk Yas Marina, atau `1.0` bila mode persentase progres).
   - **Mode `sector_anchored`** (prioritas utama bila `sector_1_s`, `sector_2_s`, `sector_3_s` valid pada kedua lap): tentukan batas waktu kumulatif akhir S1 (`t_s1`) dan akhir S2 (`t_s2`), petakan proporsi jarak terintegrasi masing-masing sektor ke anchor jarak bersama (rata-rata proporsi jarak S1 & S2 kedua lap × `target_distance_m`), lalu skalakan jarak secara piecewise linear per sektor agar drift integrasi speed tidak menumpuk lintas sektor.
   - **Mode `lap_length`** (fallback jika ada durasi sektor yang kosong): `d_norm_i = (d_i / d_total) * target_distance_m`.
4. **Resampling ke grid jarak seragam**:
   - Bangun grid `num_points` titik seragam dari `0.0` hingga `target_distance_m` (default `500`, batas `50..2000`).
   - Channel **kontinu** (`speed`, `rpm`, `throttle`, `elapsed_time_s`): interpolasi linear.
   - Channel **diskrit** (`n_gear`, `brake`, `drs`): interpolasi nearest-neighbor / step (sampel sebelumnya) agar nilai gigi tidak menjadi pecahan.
5. **Kurva `delta_s` & metadata**:
   - `delta_s[k] = elapsed_time_b[k] - elapsed_time_a[k]` (**positif** = `driver_b` lebih lambat dari `driver_a` pada titik jarak `k`; **negatif** = `driver_b` lebih cepat).
   - Sertakan metadata alignment: `normalization_mode`, `reference_distance_m`, `raw_integrated_distance_a_m`, `raw_integrated_distance_b_m`, `sample_count_a`, `sample_count_b`, dan `warnings` (termasuk `DISTANCE_DISCREPANCY` bila selisih jarak mentah terhadap `reference_distance_m` > 3%).

### 3.8 Graceful Degradation (DNF / Data Kotor)
- Pembalap dengan 0 lap, 1 lap, atau DNF di tengah balapan tetap dikembalikan pada summary dengan `completed_laps`, `clean_laps`, `is_likely_dnf` (heuristik: `completed_laps < total_race_laps - 3` atau lap terakhir tanpa durasi, ditandai jelas sebagai indikator non-resmi), serta statistik `None` bila sampel tidak mencukupi.
- Nilai `NaN`/`Infinity` yang lolos dari data mentah wajib dibersihkan menjadi `None` sebelum diproses dan sebelum serialisasi JSON.

---

## 4. Kontrak Endpoint FastAPI

### 4.1 Endpoint Operasional (Unversioned)
| Method | Path | Deskripsi | Response |
| --- | --- | --- | --- |
| `GET` | `/health` | Liveness probe (tanpa I/O DB) | `200 {"status": "ok", "service": "f1-race-insights", "version": "0.1.0"}` |
| `GET` | `/ready` | Readiness probe (`SELECT 1` dengan timeout singkat) | `200 {"status": "ready", "checks": {"database": "ok"}}` atau `503 {"status": "not_ready", "checks": {"database": "error"}}` |

### 4.2 API v1 (`/api/v1`)
| Method | Path | Query / Body Utama | Deskripsi |
| --- | --- | --- | --- |
| `POST` | `/api/v1/ingest/sessions` | JSON: `{session_key? \| (year, country_name, session_name), drivers?, include_car_data?}` | Menjadwalkan ingestion idempotent secara **asynchronous** via FastAPI `BackgroundTasks` dan langsung mengembalikan **`202 Accepted` + `run_id`** (`409` jika sesi sudah `queued`/`running`). |
| `GET` | `/api/v1/ingest/runs/{run_id}` | — | Polling status (`queued`, `running`, `succeeded`, `failed`), durasi, `row_counts`, statistik retry, dan error suatu ingestion run. |
| `GET` | `/api/v1/sessions` | `year?`, `limit?`, `offset?` | Daftar sesi yang sudah tersimpan di DB. |
| `GET` | `/api/v1/sessions/{session_key}` | — | Detail sesi, daftar driver (`is_tracked`), dan jumlah baris per tabel. |
| `GET` | `/api/v1/sessions/{session_key}/laps` | `driver?`, `stint_number?`, `include_gated=true` | Daftar lap beserta mapping stint, `fuel_corrected_s`, `is_clean`, dan `gate_reasons`. |
| `GET` | `/api/v1/sessions/{session_key}/pace` | `drivers?`, `fuel_effect_s_per_kg?`, `fuel_burn_kg_per_lap?`, `ewma_alpha?`, `zscore_window?` | Ringkasan pace per driver/stint, seri EWMA, `degradation_slope_s_per_lap`, `gating_summary`, dan ringkasan cuaca. |
| `GET` | `/api/v1/sessions/{session_key}/anomalies` | `drivers?`, `z_threshold?`, `zscore_window?`, `min_window_samples?`, `direction?` | Daftar anomali rolling-window Z-score pada EWMA residual beserta `gating_summary` (`naive_anomaly_count`, `gated_anomaly_count`, `suppressed_count`) dan konteks lap/stint/cuaca. |
| `GET` | `/api/v1/sessions/{session_key}/telemetry/compare` | `driver_a`, `lap_a`, `driver_b`, `lap_b`, `num_points=500`, `reference_distance_m?` | Perbandingan `car_data` dua lap yang diselaraskan berbasis **jarak kumulatif** (termasuk kurva `delta_s` dan metadata alignment; tidak ada endpoint dump `car_data` tanpa batas). |
| `GET` | `/api/v1/sessions/{session_key}/race-control` | `category?`, `flag?`, `lap_start?`, `lap_end?` | Timeline penuh `race_control` sesi. |
| `GET` | `/api/v1/sessions/{session_key}/debrief` | `format=json\|markdown` | Menghasilkan **draft statistik otomatis** race debrief (ringkasan top-4 tim, strategi stint, anomali utama, `gating_summary`, insiden kunci, catatan DNF/kualitas data, dan placeholder justifikasi manual). |

Contoh response `202 Accepted` dari `POST /api/v1/ingest/sessions`:
```json
{
  "run_id": "0194f3a2-7c9d-7b10-8e4a-123456789abc",
  "status": "queued",
  "session_key": null,
  "created_at": "2026-12-16T07:00:00Z",
  "status_url": "/api/v1/ingest/runs/0194f3a2-7c9d-7b10-8e4a-123456789abc"
}
```

### 4.3 CLI Entrypoint Ringan (`backend/app/cli.py`)
Menggunakan stdlib `argparse` (tanpa dependency tambahan) dan memanggil `services/` yang sama dengan FastAPI. CLI ini adalah **cara utama untuk menjalankan ingestion lokal**:
```bash
# Ingestion lokal penuh (default target dari .env: GP Abu Dhabi 2026, 8 pembalap)
python -m app.cli ingest --year 2026 --country "United Arab Emirates" --session Race

# Opsi cepat tanpa car_data atau menggunakan session_key eksplisit
python -m app.cli ingest --session-key <key> --no-car-data --drivers VER,NOR,LEC,RUS

# Ekspor draft debrief Markdown otomatis ke debriefs/<year>/ (Milestone 4)
python -m app.cli debrief --session-key <key> --output ../debriefs/2026/abu-dhabi-gp-2026.md
```

### 4.4 Alur Debrief & Justifikasi Manual (V1 vs V2)
- **V1**: `GET /api/v1/sessions/{session_key}/debrief` dan `python -m app.cli debrief` menghasilkan **draft statistik otomatis** beserta blok placeholder (mis. `## Personal Analytical Notes & Justifications`) ke file Markdown di `debriefs/<year>/`.
- Justifikasi analitis personal (interpretasi strategi, konteks radio/siaran, trade-off undercut/overcut, evaluasi anomali) **ditulis dan diedit langsung pada file Markdown tersebut** sehingga ter-versioning rapi di Git tanpa perlu tabel atau endpoint CRUD tambahan.
- **V2 (Dicadangkan)**: tabel `debrief_notes` di PostgreSQL dan API/UI penyuntingan catatan baru akan ditambahkan saat tahap antarmuka web (`frontend/`) dibangun agar skema V1 tetap ramping.

### 4.5 Contoh Envelope Error JSON
Seluruh error (`4xx`/`5xx`) mengembalikan format seragam:
```json
{
  "error": {
    "code": "SESSION_NOT_FOUND",
    "message": "Session 9999 was not found.",
    "request_id": "0194f3a2-7c9d-7b10-8e4a-123456789abc",
    "details": {
      "session_key": 9999
    }
  }
}
```

---

## 5. Strategi Error Handling (`backend/app/core/exceptions.py`)

Seluruh class di `core/exceptions.py` **100% pure Python stdlib** (berakar pada `AppError(code, message, details)`).

| Exception Class | Parent | HTTP Status | Retryable (Client) | Log Level |
| --- | --- | --- | --- | --- |
| `ConfigurationError` | `AppError` | *(startup fail-fast)* | Tidak | `critical` |
| `InvalidAnalyticsInputError` | `DomainError` | `422` | Tidak | `warning` |
| `InsufficientDataError` | `DomainError` | `422` | Tidak | `info` |
| `ResourceNotFoundError` (`SessionNotFoundError`, `DriverNotFoundError`, `IngestionRunNotFoundError`) | `AppError` | `404` | Tidak | `info` |
| `IngestionAlreadyRunningError` | `ConflictError` | `409` | Ya (setelah selesai) | `warning` |
| `ProviderRateLimitError` | `ExternalProviderError` | `503` | Ya (dengan backoff) | `error` |
| `ProviderAuthOrLiveRestrictedError` | `ExternalProviderError` | `503` | Ya (setelah sesi live usai) | `warning` |
| `ProviderTimeoutError` | `ExternalProviderError` | `504` | Ya | `error` |
| `ProviderResponseError` | `ExternalProviderError` | `502` | Ya | `error` |
| `DatabaseError` | `AppError` | `503` | Ya | `error` |
| Unhandled `Exception` | — | `500` | Tidak | `error` (dengan `exc_info`, response tetap generik) |

> **Aturan keamanan response**: stack trace, string query SQL, dan `DATABASE_URL` tidak pernah dimasukkan ke field `message` atau `details`.
>
> **Catatan ingestion asynchronous**: karena `POST /api/v1/ingest/sessions` langsung mengembalikan `202 Accepted`, error `ExternalProviderError`/`DatabaseError` yang terjadi di dalam `BackgroundTasks` tidak mengubah status HTTP awal; error direkam pada `ingestion_runs` (`status = "failed"`, `error_code`, `error_message`) untuk dibaca lewat `GET /api/v1/ingest/runs/{run_id}`, sedangkan pada CLI `python -m app.cli ingest` error dicetak sebagai log JSON dan keluar dengan exit code non-zero.

---

## 6. Pembagian Milestone 1–4

### Milestone 0 — Bootstrap *(Selesai di tahap ini)*
- `.gitignore`, `GEMINI.md`, `docs/ARCHITECTURE.md`, `docs/SPEC_V1.md`.
- `docker-compose.yml` (TimescaleDB PG16), `.env.example`, `backend/pyproject.toml`.
- Inisialisasi `__init__.py` dan scaffold async `backend/alembic/`.

### Milestone 1 — Core Foundation, DB Schema, Health Endpoints & CI Dasar
- **Deliverables**:
  - `core/exceptions.py`, `core/config.py` (`pydantic-settings`, termasuk `ANALYTICS_ZSCORE_WINDOW` & `ANALYTICS_MIN_WINDOW_SAMPLES`), `core/logging.py` (`structlog` JSON).
  - `domain/models.py` dan `domain/ports.py`.
  - `infrastructure/db/{base,session,models}.py` + migrasi Alembic pertama (ekstensi `timescaledb`, seluruh 9 tabel, hypertable `car_data`, index).
  - `api/{routes_health,error_handlers,dependencies,schemas}.py` dan `main.py` (`GET /health`, `GET /ready`, `request_id` middleware, lifespan).
  - `tests/unit/test_architecture.py` (AST dependency-rule check) + unit tests config/exceptions/health.
  - `.github/workflows/ci.yml` tahap awal (offline CI: `ruff check .`, `ruff format --check .`, `mypy app tests`, dan `pytest -m unit` termasuk AST boundary test).
- **Definition of Done**:
  - `alembic upgrade head` & `alembic downgrade base` berjalan bersih pada container TimescaleDB.
  - `GET /health` -> `200`, `GET /ready` -> `200` (DB up) / `503` (DB down).
  - `ruff check .`, `ruff format --check .`, `mypy app tests`, `pytest`, dan workflow GitHub Actions CI lulus 100%.

### Milestone 2 — Resilient OpenF1 Provider, Idempotent Ingestion & Integration CI
- **Deliverables**:
  - `infrastructure/providers/rate_limiter.py` (dual token bucket 3/s & 30/min).
  - `infrastructure/providers/openf1_client.py` (timeout eksplisit, exponential backoff + full jitter, `Retry-After`, live-session error handling, chunked `car_data`).
  - `infrastructure/db/{mappers,repositories}.py` (batch `UPSERT`, in-batch deduplication, `event_hash`, `ingestion_runs` tracking + pembersihan stale run `queued`/`running` saat startup).
  - `services/ingestion_service.py` + `api/routes_ingestion.py` (`POST /api/v1/ingest/sessions` mengembalikan **`202 Accepted` + `run_id`** via FastAPI `BackgroundTasks` dengan `AsyncSession` tersendiri, serta `GET /api/v1/ingest/runs/{run_id}`).
  - `app/cli.py` (`python -m app.cli ingest`) sebagai entrypoint utama ingestion lokal.
  - Recorded & sanitized JSON fixtures GP Abu Dhabi 2026 di `backend/tests/fixtures/` (slice ringkas untuk `car_data`).
  - Unit tests (`httpx.MockTransport`: retry 429/5xx, no-retry 404/403, timeout, rate limiter) + integration tests DB yang membuktikan **idempotensi** (ingest 2× -> jumlah baris identik) dan kontrak `202 Accepted` / polling status.
  - Perluasan `.github/workflows/ci.yml`: tambah service container PostgreSQL/TimescaleDB untuk menjalankan migrasi Alembic + `pytest` integration tests secara offline.
- **Definition of Done**:
  - Seluruh unit & integration test berjalan deterministik di lokal dan CI tanpa koneksi internet.
  - Re-run ingestion tidak membuat duplikat pada semua tabel (termasuk `race_control` dan `car_data`).
  - Log JSON mencatat `duration_ms`, `rows_upserted`, dan retry events.

### Milestone 3 — Pure Analytics Engine & Read APIs
- **Deliverables**:
  - `domain/analytics/{context_gating,stint_mapping,fuel_correction,ewma,zscore,telemetry_alignment,pipeline}.py`.
  - `services/{analytics_service,telemetry_service}.py`.
  - `api/routes_sessions.py` (`/sessions`, `/laps`, `/pace`, `/anomalies`, `/telemetry/compare`, `/race-control`).
  - Unit tests menyeluruh: `NaN`/`null`/`inf`, division-by-zero, DNF/DNS, mapping `lap -> stint` dengan `lap_end = NULL` & overlap/gap, Lap 1, pit in/out, Yellow/Double Yellow/VSC/SC/Red Flag, degradasi ban linear (tidak memicu false alarm pada rolling-window Z-score residual), sudden spike vs gradual drift, `gating_summary` (`naive_anomaly_count`, `gated_anomaly_count`, `suppressed_count`), `telemetry_alignment` (integrasi trapesium, `sector_anchored` vs `lap_length`, interpolasi diskrit `n_gear`, tanda `delta_s`), serta validasi strict JSON tanpa `NaN`.
  - Integration tests FastAPI read endpoints memakai fixtures.
- **Definition of Done**:
  - `domain/` tetap 100% pure Python (lulus AST gate).
  - Seluruh edge case analitik terverifikasi dan quality gate (`ruff`, `mypy`, `pytest`) lulus.

### Milestone 4 — Race Debrief & Production Hardening
- **Deliverables**:
  - `services/debrief_service.py` + `api/routes_debrief.py` (`GET /api/v1/sessions/{session_key}/debrief?format=json|markdown`) yang menghasilkan **draft statistik otomatis** beserta section placeholder justifikasi manual.
  - Subcommand CLI `python -m app.cli debrief` untuk mengekspor draft debrief ke `debriefs/2026/abu-dhabi-gp-2026.md` (untuk dilengkapi justifikasi analitis personal langsung di Markdown; `debrief_notes` dicadangkan ke V2).
  - Hardening `.github/workflows/ci.yml` (verifikasi penuh seluruh unit + integration suite, coverage reporting, dan strict offline enforcement).
  - Hardening akhir: verifikasi payload size, `infra/Dockerfile` (opsional jika disetujui), dan run end-to-end GP Abu Dhabi 2026 penuh.
- **Definition of Done**:
  - CI pipeline hijau tanpa akses internet eksternal.
  - Debrief GP Abu Dhabi 2026 dihasilkan, tervalidasi terhadap data sesi, dan seluruh quality gate lulus.
