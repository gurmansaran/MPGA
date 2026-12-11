// The shapes the MPGA server sends. They mirror server/src/world.ts.

export type Status = "thirsty" | "ok" | "wet" | "soggy" | "unknown";
export type Severity = "info" | "warn" | "urgent";
export type InsightType = "O1" | "O2" | "O3" | "F1" | "F2" | "D1" | "D2" | "R1";

export interface Zone {
  id: string;
  name: string;
  plant: string;
  soil: string;
  sprinkler: string;
  moisture: number | null;
  readingAt: number | null;
  status: Status;
  full: number;
  refill: number;
  calibrated: boolean;
  battery: number | null;
  source: "sim" | "live";
  channel: number | null;
  flowGpm: number;
  minutes: number;
  nextRun: { start: number; when: string; minutes: number; skipped: boolean } | null;
  spark: (number | null)[];
  problems: InsightType[];
}

export interface Insight {
  key: string;
  type: InsightType;
  zoneId?: string;
  severity: Severity;
  at: number;
  when: string;
  summary: string;
  evidence: Record<string, unknown>;
  questId: string | null;
}

export interface Proposal {
  id: string;
  kind: "skip";
  reason: "rule" | "wet" | "rain" | "asked";
  zoneIds: string[];
  runIds: string[];
  runStart: number;
  when: string;
  minutes: number;
  gallons: number;
  text: string;
}

export interface Quest {
  id: string;
  type: InsightType;
  zoneId?: string;
  title: string;
  xp: number;
  verifyBonus?: number;
  steps: string[];
  status: "open" | "done" | "verified";
  active: boolean;
  createdAt: number;
  doneAt?: number;
  verifiedAt?: number;
}

export interface Badge { id: string; name: string; description: string; earned: boolean }

export interface Game {
  xp: number;
  level: { name: string; xp: number; index: number; next: { name: string; xp: number } | null; progress: number };
  badges: Badge[];
  streakDays: number;
  gallonsSaved: number;
  breakdown: { healthyZoneDays: number; fromSoil: number; fromWater: number; fromEvents: number };
  recent: { t: number; kind: string; xp: number; text: string }[];
}

export interface TodayRules {
  season: { id: string; name: string; from: string; to: string };
  allowedToday: boolean;
  allowedNow: boolean;
  headline: string;
  detail: string;
  next: number | null;
  nextText: string | null;
}

export interface ForecastDay {
  date: string;
  label: string;
  rainIn: number;
  rainChance?: number;
  tMaxF?: number;
  tMinF?: number;
  et0In: number;
  source: string;
}

export interface YardState {
  now: number;
  nowText: string;
  demoOffsetHours: number;
  yard: { name: string; address: string; parity: "odd" | "even" };
  mode: "advise";
  zones: Zone[];
  rules: TodayRules;
  insights: Insight[];
  proposals: Proposal[];
  quests: Quest[];
  game: Game;
  forecast: ForecastDay[];
  weather: { source: "nws" | "saved" | "normals"; fetchedAt?: number; error?: string };
  controller: { name: string; schedule: string; next: { start: number; when: string; zones: { zoneId: string; minutes: number; skipped: boolean }[] }[] };
  gateway: { connected: boolean; lastPostSecondsAgo: number | null; stationtype: string | null; channels: Record<string, { m: number; battery?: number }>; unmapped: number[] };
  ai: { available: boolean };
}

export interface History {
  zoneId: string;
  name: string;
  source: "sim" | "live";
  full: number;
  refill: number;
  points: { t: number; m: number }[];
  runs: { id: string; start: number; minutes: number; source: "schedule" | "manual"; when: string; gallons: number }[];
  skipped: { id: string; start: number; minutes: number; gallons: number; when: string }[];
  rain: { date: string; start: number; rainIn: number; label: string }[];
  days: { t: number; label: string }[];
}

export interface Explanation { headline: string; why: string; steps: string[]; by: "claude" | "template"; note?: string }

export interface Season {
  id: string;
  name: string;
  from: string;
  to: string;
  days: { odd: string[]; even: string[] };
  banned_hours: { from: string; to: string };
  source: string;
  quote?: string;
  note?: string;
}

export interface RulesResponse {
  rules: { city: string; state: string; checked: string; applies_to?: string; seasons: Season[] };
  sourceText: string;
  today: TodayRules;
}

export interface ExtractResponse {
  off: boolean;
  message?: string;
  extracted?: { seasons: { name: string; from: string; to: string; odd_days: string[]; even_days: string[]; banned_from: string; banned_to: string; quote: string }[]; conflicts: string[] };
  comparison?: { season: string; matchedRule: string | null; differences: string[] }[];
}
