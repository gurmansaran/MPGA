// Colors and sizes. STUDENTS: change the look of the whole app here.

import type { Severity, Status } from "./types";

export const colors = {
  bg: "#F3F6EE",
  card: "#FFFFFF",
  ink: "#1B2A1F",
  muted: "#5E6B61",
  line: "#E2E8DC",
  brand: "#2E7D32",
  brandDark: "#1B5E20",
  brandSoft: "#E3F1E0",
  water: "#1E88E5",
  waterSoft: "#E3F0FC",
  gold: "#F2A900",
  goldSoft: "#FFF4D6",
  flame: "#F05A28",
  danger: "#C62828",
  dangerSoft: "#FDE7E7",
  warn: "#B26A00",
  warnSoft: "#FFF1DC",
};

export const statusInfo: Record<Status, { label: string; color: string; soft: string }> = {
  thirsty: { label: "Thirsty", color: "#B45309", soft: "#FEF3E2" },
  ok: { label: "Just right", color: "#2E7D32", soft: "#E3F1E0" },
  wet: { label: "Wet", color: "#0277BD", soft: "#E1F2FB" },
  soggy: { label: "Soggy", color: "#4338CA", soft: "#E9E8FB" },
  unknown: { label: "No data", color: "#5E6B61", soft: "#EEF1EC" },
};

export const severityInfo: Record<Severity, { label: string; color: string; soft: string }> = {
  urgent: { label: "Fix soon", color: colors.danger, soft: colors.dangerSoft },
  warn: { label: "Wasting water", color: colors.warn, soft: colors.warnSoft },
  info: { label: "Heads up", color: colors.water, soft: colors.waterSoft },
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 8, md: 14, lg: 20, pill: 999 };
export const shadow = { boxShadow: "0 1px 2px rgba(27, 42, 31, 0.06), 0 2px 8px rgba(27, 42, 31, 0.06)" };
