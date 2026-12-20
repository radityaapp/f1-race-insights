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
    badgeClass: "border-[#E10600]/60 bg-[#E10600]/15 text-[#FF5C57]",
  },
  MEDIUM: {
    key: "MEDIUM",
    label: "MEDIUM",
    shortCode: "M",
    hex: "#FACC15",
    badgeClass: "border-[#FACC15]/60 bg-[#FACC15]/15 text-[#FDE047]",
  },
  HARD: {
    key: "HARD",
    label: "HARD",
    shortCode: "H",
    hex: "#F8FAFC",
    badgeClass: "border-[#F8FAFC]/50 bg-[#F8FAFC]/15 text-[#F8FAFC]",
  },
  INTERMEDIATE: {
    key: "INTERMEDIATE",
    label: "INTER",
    shortCode: "I",
    hex: "#22C55E",
    badgeClass: "border-[#22C55E]/60 bg-[#22C55E]/15 text-[#4ADE80]",
  },
  WET: {
    key: "WET",
    label: "WET",
    shortCode: "W",
    hex: "#3B82F6",
    badgeClass: "border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#60A5FA]",
  },
  UNKNOWN: {
    key: "UNKNOWN",
    label: "UNKNOWN",
    shortCode: "?",
    hex: "#64748B",
    badgeClass: "border-slate-600/60 bg-slate-800/60 text-slate-300",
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
  return "#64748B";
}

export const PIT_WALL_CHART_DEFAULTS = {
  backgroundColor: "transparent",
  textStyle: {
    color: "#CBD5E1",
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: 11,
  },
  gridLineColor: "#1E293B",
  axisLineColor: "#334155",
  axisLabelColor: "#94A3B8",
  tooltipBg: "#0D131D",
  tooltipBorder: "#334155",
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
