import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatInteger(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }
  return value.toFixed(decimals);
}

export function formatTempC(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "-";
  }
  return `${value.toFixed(1)}°C`;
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
