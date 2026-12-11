// Shared shapes for the decision core. Pure data, no I/O.

export interface Reading { t: number; m: number; batt?: number }

export interface Run {
  id: string;
  zoneId: string;
  start: number;
  minutes: number;
  source: "schedule" | "manual";
}

export interface WeatherDay {
  date: string; // YYYY-MM-DD, Fresno time
  rainIn: number;
  et0In: number;
  tMaxF?: number;
  tMinF?: number;
  rainChance?: number;
  source: "sim" | "forecast" | "normal" | "demo";
}

export interface ZoneParams {
  full: number;            // moisture % when the soil is full
  refill: number;          // water again below this
  ptsPerInch: number;      // moisture points per inch of water in the root zone
  kc: number;              // crop coefficient
  responsePerMin: number;  // expected points gained per minute of runtime
}

export type InsightType = "O1" | "O2" | "O3" | "F1" | "F2" | "D1" | "D2" | "D3" | "R1";

export interface Insight {
  key: string;
  type: InsightType;
  zoneId?: string;
  severity: "info" | "warn" | "urgent";
  at: number;
  summary: string;
  evidence: Record<string, unknown>;
  runIds?: string[];
}

export interface Proposal {
  id: string;
  kind: "skip";
  reason: "rule" | "wet" | "rain" | "asked";
  zoneIds: string[];
  runIds: string[];
  runStart: number;
  minutes: number;
  gallons: number;
  text: string;
}
