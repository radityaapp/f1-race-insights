import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function formatInteger(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) {
    return "-";
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (!isFiniteNumber(value)) {
    return "-";
  }
  return value.toFixed(decimals);
}

export function formatLapTime(seconds: number | null | undefined): string {
  if (!isFiniteNumber(seconds) || seconds <= 0) {
    return "-";
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  if (mins === 0) {
    return `${rem.toFixed(3)}s`;
  }
  const paddedRem = rem < 10 ? `0${rem.toFixed(3)}` : rem.toFixed(3);
  return `${mins}:${paddedRem}`;
}

export function formatSeconds(seconds: number | null | undefined, decimals = 3): string {
  if (!isFiniteNumber(seconds)) {
    return "-";
  }
  return `${seconds.toFixed(decimals)}s`;
}

export function formatSignedDelta(seconds: number | null | undefined, decimals = 3): string {
  if (!isFiniteNumber(seconds)) {
    return "-";
  }
  const sign = seconds > 0 ? "+" : "";
  return `${sign}${seconds.toFixed(decimals)}s`;
}

export function formatZScore(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) {
    return "-";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}`;
}

export function formatDegradationSlope(slope: number | null | undefined): string {
  if (!isFiniteNumber(slope)) {
    return "-";
  }
  const sign = slope > 0 ? "+" : "";
  return `${sign}${slope.toFixed(4)} s/lap`;
}

export function formatTempC(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) {
    return "-";
  }
  return `${value.toFixed(1)}°C`;
}

export function formatDistanceM(meters: number | null | undefined, decimals = 0): string {
  if (!isFiniteNumber(meters)) {
    return "-";
  }
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(meters)} m`;
}

export function formatSpeedKph(speed: number | null | undefined): string {
  if (!isFiniteNumber(speed)) {
    return "-";
  }
  return `${speed.toFixed(1)} km/h`;
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (!isFiniteNumber(value)) {
    return "-";
  }
  return `${value.toFixed(decimals)}%`;
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

export function formatUtcTimeOnly(iso: string | null | undefined): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${hh}:${min}:${ss}`;
}

export interface WarningCopy {
  readonly code: string;
  readonly title: string;
  readonly description: string;
}

const KNOWN_WARNING_DESCRIPTIONS: Record<string, { title: string; description: string }> = {
  WEATHER_SENSOR_DROPOUT_FILTERED: {
    title: "Weather Sensor Dropout Filtered",
    description:
      "Non-physical 0.0°C track temperature readings were excluded before computing session thermal envelopes.",
  },
  NO_WEATHER_SAMPLES: {
    title: "No Weather Samples",
    description: "No valid weather observations were stored for this session.",
  },
  UNMAPPED_STINT: {
    title: "Unmapped Stint Fallback",
    description:
      "One or more laps fell outside recorded stint ranges and used safe fallback mapping.",
  },
  SECTOR_ANCHOR_FALLBACK: {
    title: "Lap-Length Alignment Fallback",
    description:
      "Sector timestamps were unavailable or inconsistent; distance alignment fell back to full-lap length scaling.",
  },
  TELEMETRY_GAP_DETECTED_A: {
    title: "Telemetry Sampling Gap (Driver A)",
    description:
      "A gap exceeding 1.5s was detected in Driver A car_data; interpolated points across the gap may be smoothed.",
  },
  TELEMETRY_GAP_DETECTED_B: {
    title: "Telemetry Sampling Gap (Driver B)",
    description:
      "A gap exceeding 1.5s was detected in Driver B car_data; interpolated points across the gap may be smoothed.",
  },
  DISTANCE_DISCREPANCY_A: {
    title: "Integrated Distance Variance (Driver A)",
    description:
      "Driver A integrated distance deviated by more than 3% from reference circuit length before normalization.",
  },
  DISTANCE_DISCREPANCY_B: {
    title: "Integrated Distance Variance (Driver B)",
    description:
      "Driver B integrated distance deviated by more than 3% from reference circuit length before normalization.",
  },
};

export function describeDataQualityWarning(code: string): WarningCopy {
  const known = KNOWN_WARNING_DESCRIPTIONS[code];
  if (known) {
    return {
      code,
      title: known.title,
      description: known.description,
    };
  }
  return {
    code,
    title: code.replaceAll("_", " "),
    description: "Analytics engine reported a data-quality safeguard for this session.",
  };
}
