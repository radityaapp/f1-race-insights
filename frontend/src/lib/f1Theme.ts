import type { ThemeMode } from "@/theme/themeStore";

export type TyreCompoundKey = "SOFT" | "MEDIUM" | "HARD" | "INTERMEDIATE" | "WET" | "UNKNOWN";

export interface TyreCompoundStyle {
  readonly key: TyreCompoundKey;
  readonly label: string;
  readonly shortCode: string;
  readonly hex: string;
  readonly dotCssVar: string;
  readonly badgeClass: string;
}

export const TYRE_COMPOUND_PALETTE: Record<TyreCompoundKey, TyreCompoundStyle> = {
  SOFT: {
    key: "SOFT",
    label: "SOFT",
    shortCode: "S",
    hex: "#E10600",
    dotCssVar: "#E10600",
    badgeClass:
      "border-[var(--tyre-soft-border)] bg-[var(--tyre-soft-bg)] text-[var(--tyre-soft-text)]",
  },
  MEDIUM: {
    key: "MEDIUM",
    label: "MEDIUM",
    shortCode: "M",
    hex: "#FACC15",
    dotCssVar: "#EAB308",
    badgeClass:
      "border-[var(--tyre-medium-border)] bg-[var(--tyre-medium-bg)] text-[var(--tyre-medium-text)]",
  },
  HARD: {
    key: "HARD",
    label: "HARD",
    shortCode: "H",
    hex: "#F8FAFC",
    dotCssVar: "var(--tyre-hard-dot)",
    badgeClass:
      "border-[var(--tyre-hard-border)] bg-[var(--tyre-hard-bg)] text-[var(--tyre-hard-text)]",
  },
  INTERMEDIATE: {
    key: "INTERMEDIATE",
    label: "INTER",
    shortCode: "I",
    hex: "#22C55E",
    dotCssVar: "#22C55E",
    badgeClass:
      "border-[var(--tyre-inter-border)] bg-[var(--tyre-inter-bg)] text-[var(--tyre-inter-text)]",
  },
  WET: {
    key: "WET",
    label: "WET",
    shortCode: "W",
    hex: "#3B82F6",
    dotCssVar: "#3B82F6",
    badgeClass:
      "border-[var(--tyre-wet-border)] bg-[var(--tyre-wet-bg)] text-[var(--tyre-wet-text)]",
  },
  UNKNOWN: {
    key: "UNKNOWN",
    label: "UNKNOWN",
    shortCode: "?",
    hex: "#71717A",
    dotCssVar: "#71717A",
    badgeClass:
      "border-[var(--tyre-unknown-border)] bg-[var(--tyre-unknown-bg)] text-[var(--tyre-unknown-text)]",
  },
};

export function getTyreCompoundStyle(compound: string | null | undefined): TyreCompoundStyle {
  const normalized = (compound ?? "").trim().toUpperCase();
  if (normalized === "SOFT") return TYRE_COMPOUND_PALETTE.SOFT;
  if (normalized === "MEDIUM") return TYRE_COMPOUND_PALETTE.MEDIUM;
  if (normalized === "HARD") return TYRE_COMPOUND_PALETTE.HARD;
  if (normalized === "INTERMEDIATE" || normalized === "INTER") {
    return TYRE_COMPOUND_PALETTE.INTERMEDIATE;
  }
  if (normalized === "WET") return TYRE_COMPOUND_PALETTE.WET;
  return TYRE_COMPOUND_PALETTE.UNKNOWN;
}

function getRelativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Normalize a 6-character F1 team hex color. In light mode, automatically deepens overly bright
 * hues (such as Mercedes teal or white liveries) so traces stay sharp against white daylight grids.
 */
export function normalizeTeamColor(
  rawHex: string | null | undefined,
  theme: ThemeMode = "dark",
): string {
  const cleaned = (rawHex ?? "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return theme === "light" ? "#52525B" : "#71717A";
  }
  const upper = cleaned.toUpperCase();
  if (theme !== "light") {
    return `#${upper}`;
  }

  const r = Number.parseInt(upper.slice(0, 2), 16);
  const g = Number.parseInt(upper.slice(2, 4), 16);
  const b = Number.parseInt(upper.slice(4, 6), 16);
  const lum = getRelativeLuminance(r, g, b);

  if (lum <= 0.42) {
    return `#${upper}`;
  }

  // Deepen pale or near-white liveries cleanly while preserving hue identity.
  const factor = lum > 0.75 ? 0.38 : 0.7;
  const toHex = (val: number) =>
    Math.max(0, Math.min(255, Math.round(val * factor)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const CHART_FONT_SANS = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
export const CHART_FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

export interface ChartThemePalette {
  readonly theme: ThemeMode;
  readonly backgroundColor: "transparent";
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly textFaint: string;
  readonly gridLineColor: string;
  readonly axisLineColor: string;
  readonly axisLabelColor: string;
  readonly axisNameColor: string;
  readonly axisPointerColor: string;
  readonly zeroLineColor: string;
  readonly sectorLineColor: string;
  readonly sectorLabelColor: string;
  readonly legendTextColor: string;
  readonly tooltipBg: string;
  readonly tooltipBorder: string;
  readonly tooltipDivider: string;
  readonly loadingMaskBg: string;
  readonly sliderBg: string;
  readonly sliderBorder: string;
  readonly sliderFiller: string;
  readonly sliderText: string;
  readonly deltaPositiveLine: string;
  readonly deltaPositiveFill: string;
  readonly deltaNegativeLine: string;
  readonly deltaNegativeFill: string;
  readonly slowAnomalyColor: string;
  readonly slowAnomalyBorder: string;
  readonly fastAnomalyColor: string;
  readonly fastAnomalyBorder: string;
  readonly naiveAlarmColor: string;
  readonly naiveAlarmBorder: string;
  readonly trackBandLabelBg: string;
  readonly trackStatus: {
    readonly RED: { readonly fill: string; readonly border: string; readonly text: string };
    readonly SC: { readonly fill: string; readonly border: string; readonly text: string };
    readonly VSC: { readonly fill: string; readonly border: string; readonly text: string };
    readonly YELLOW: { readonly fill: string; readonly border: string; readonly text: string };
  };
  readonly textStyle: {
    readonly color: string;
    readonly fontFamily: string;
    readonly fontSize: number;
  };
  readonly seriesPalette: readonly string[];
}

const DARK_CHART_THEME: ChartThemePalette = {
  theme: "dark",
  backgroundColor: "transparent",
  textPrimary: "#F4F4F5",
  textSecondary: "#D4D4D8",
  textMuted: "#A1A1AA",
  textFaint: "#71717A",
  gridLineColor: "#1D1D22",
  axisLineColor: "#2E2E35",
  axisLabelColor: "#A1A1AA",
  axisNameColor: "#A1A1AA",
  axisPointerColor: "#52525B",
  zeroLineColor: "#52525B",
  sectorLineColor: "#3F3F46",
  sectorLabelColor: "#A1A1AA",
  legendTextColor: "#D4D4D8",
  tooltipBg: "#111114",
  tooltipBorder: "#2E2E35",
  tooltipDivider: "#222227",
  loadingMaskBg: "rgba(9, 9, 11, 0.78)",
  sliderBg: "#09090B",
  sliderBorder: "#222227",
  sliderFiller: "rgba(225, 6, 0, 0.14)",
  sliderText: "#A1A1AA",
  deltaPositiveLine: "#10B981",
  deltaPositiveFill: "rgba(16, 185, 129, 0.18)",
  deltaNegativeLine: "#F59E0B",
  deltaNegativeFill: "rgba(245, 158, 11, 0.18)",
  slowAnomalyColor: "#EF4444",
  slowAnomalyBorder: "#FEF2F2",
  fastAnomalyColor: "#38BDF8",
  fastAnomalyBorder: "#F0F9FF",
  naiveAlarmColor: "#F59E0B",
  naiveAlarmBorder: "#FEF3C7",
  trackBandLabelBg: "rgba(9, 9, 11, 0.88)",
  trackStatus: {
    RED: { fill: "rgba(239, 68, 68, 0.22)", border: "#EF4444", text: "#FCA5A5" },
    SC: { fill: "rgba(249, 115, 22, 0.18)", border: "#F97316", text: "#FDBA74" },
    VSC: { fill: "rgba(245, 158, 11, 0.18)", border: "#F59E0B", text: "#FCD34D" },
    YELLOW: { fill: "rgba(250, 204, 21, 0.11)", border: "#FACC15", text: "#FDE047" },
  },
  textStyle: {
    color: "#F4F4F5",
    fontFamily: CHART_FONT_SANS,
    fontSize: 11,
  },
  seriesPalette: [
    "#38BDF8",
    "#F97316",
    "#22C55E",
    "#E10600",
    "#FACC15",
    "#A855F7",
    "#14B8A6",
    "#F43F5E",
  ],
};

const LIGHT_CHART_THEME: ChartThemePalette = {
  theme: "light",
  backgroundColor: "transparent",
  textPrimary: "#111114",
  textSecondary: "#27272A",
  textMuted: "#52525B",
  textFaint: "#71717A",
  gridLineColor: "#ECECF0",
  axisLineColor: "#D4D4DC",
  axisLabelColor: "#52525B",
  axisNameColor: "#52525B",
  axisPointerColor: "#71717A",
  zeroLineColor: "#71717A",
  sectorLineColor: "#B8B8C4",
  sectorLabelColor: "#52525B",
  legendTextColor: "#27272A",
  tooltipBg: "#FFFFFF",
  tooltipBorder: "#D4D4DC",
  tooltipDivider: "#E2E2E8",
  loadingMaskBg: "rgba(246, 246, 248, 0.82)",
  sliderBg: "#F6F6F8",
  sliderBorder: "#D4D4DC",
  sliderFiller: "rgba(225, 6, 0, 0.12)",
  sliderText: "#52525B",
  deltaPositiveLine: "#059669",
  deltaPositiveFill: "rgba(5, 150, 105, 0.16)",
  deltaNegativeLine: "#D97706",
  deltaNegativeFill: "rgba(217, 119, 6, 0.16)",
  slowAnomalyColor: "#DC2626",
  slowAnomalyBorder: "#FFFFFF",
  fastAnomalyColor: "#0284C7",
  fastAnomalyBorder: "#FFFFFF",
  naiveAlarmColor: "#D97706",
  naiveAlarmBorder: "#FFFFFF",
  trackBandLabelBg: "rgba(255, 255, 255, 0.94)",
  trackStatus: {
    RED: { fill: "rgba(220, 38, 38, 0.12)", border: "#DC2626", text: "#991B1B" },
    SC: { fill: "rgba(234, 88, 12, 0.12)", border: "#EA580C", text: "#9A3412" },
    VSC: { fill: "rgba(217, 119, 6, 0.12)", border: "#D97706", text: "#92400E" },
    YELLOW: { fill: "rgba(202, 138, 4, 0.12)", border: "#CA8A04", text: "#854D0E" },
  },
  textStyle: {
    color: "#111114",
    fontFamily: CHART_FONT_SANS,
    fontSize: 11,
  },
  seriesPalette: [
    "#0284C7",
    "#EA580C",
    "#16A34A",
    "#E10600",
    "#CA8A04",
    "#7E22CE",
    "#0D9488",
    "#E11D48",
  ],
};

export function getChartTheme(theme: ThemeMode = "dark"): ChartThemePalette {
  return theme === "light" ? LIGHT_CHART_THEME : DARK_CHART_THEME;
}

export const PIT_WALL_CHART_DEFAULTS = DARK_CHART_THEME;
