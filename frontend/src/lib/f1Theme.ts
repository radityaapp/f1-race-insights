export type TyreCompoundKey = "SOFT" | "MEDIUM" | "HARD" | "INTERMEDIATE" | "WET" | "UNKNOWN";

export interface TyreCompoundStyle {
  readonly key: TyreCompoundKey;
  readonly label: string;
  readonly shortCode: string;
  readonly hex: string;
  readonly badgeClass: string;
}

export const TYRE_COMPOUND_PALETTE: Record<TyreCompoundKey, TyreCompoundStyle> = {
  SOFT: {
    key: "SOFT",
    label: "SOFT",
    shortCode: "S",
    hex: "#E10600",
    badgeClass: "border-[#E10600]/60 bg-[#E10600]/12 text-[#FF6B66]",
  },
  MEDIUM: {
    key: "MEDIUM",
    label: "MEDIUM",
    shortCode: "M",
    hex: "#FACC15",
    badgeClass: "border-[#FACC15]/55 bg-[#FACC15]/12 text-[#FDE047]",
  },
  HARD: {
    key: "HARD",
    label: "HARD",
    shortCode: "H",
    hex: "#F8FAFC",
    badgeClass: "border-[#F8FAFC]/45 bg-[#F8FAFC]/10 text-[#F8FAFC]",
  },
  INTERMEDIATE: {
    key: "INTERMEDIATE",
    label: "INTER",
    shortCode: "I",
    hex: "#22C55E",
    badgeClass: "border-[#22C55E]/55 bg-[#22C55E]/12 text-[#4ADE80]",
  },
  WET: {
    key: "WET",
    label: "WET",
    shortCode: "W",
    hex: "#3B82F6",
    badgeClass: "border-[#3B82F6]/55 bg-[#3B82F6]/12 text-[#60A5FA]",
  },
  UNKNOWN: {
    key: "UNKNOWN",
    label: "UNKNOWN",
    shortCode: "?",
    hex: "#71717A",
    badgeClass: "border-[#2E2E35] bg-[#18181C] text-[#A1A1AA]",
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

export function normalizeTeamColor(rawHex: string | null | undefined): string {
  const cleaned = (rawHex ?? "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return "#71717A";
}

export const CHART_FONT_SANS = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
export const CHART_FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

export const PIT_WALL_CHART_DEFAULTS = {
  backgroundColor: "transparent",
  textStyle: {
    color: "#F4F4F5",
    fontFamily: CHART_FONT_SANS,
    fontSize: 11,
  },
  gridLineColor: "#1D1D22",
  axisLineColor: "#2E2E35",
  axisLabelColor: "#A1A1AA",
  tooltipBg: "#111114",
  tooltipBorder: "#2E2E35",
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
} as const;
