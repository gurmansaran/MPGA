// The shapes the MPGA server sends. They mirror server/src/world.ts.

export type Status = "thirsty" | "ok" | "wet" | "soggy" | "unknown";
export type Severity = "info" | "warn" | "urgent";
export type InsightType = "O1" | "O2" | "O3" | "F1" | "F2" | "D1" | "D2" | "D3" | "R1";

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

export type ProposalKind = "skip" | "water" | "set_minutes" | "delay" | "check_sensor";
export type ProposalReason = "rule" | "wet" | "rain" | "asked" | "thirsty" | "too_long" | "too_short" | "poor_data";

export interface Proposal {
  id: string;
  kind: ProposalKind;
  reason: ProposalReason;
  zoneIds: string[];
  runIds: string[];
  runStart: number;
  when: string;
  minutes: number;
  gallons: number;            // saved; negative when it uses more water
  perWeek?: boolean;
  text: string;
  command: { kind: CommandKind } | null;
  cycles?: { count: number; minutes: number; soakMinutes: number };
  change?: { from: number; to: number };
  confidence?: "high" | "medium" | "low";
  basis?: string;
}

export type CommandKind = "skip_run" | "set_zone_minutes" | "run_zone" | "rain_delay" | "stop_all";
export type CommandStatus = "scheduled" | "blocked" | "sent" | "failed" | "verified" | "not_verified" | "cancelled";

export interface CommandView {
  id: string;
  kind: CommandKind;
  text: string;
  status: CommandStatus;
  note: string | null;
  approvedAt: number;
  when: string;
  sendAt: number;
  sendWhen: string;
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
  demo?: boolean;
  ruleWatch?: RuleWatchSummary;
  commands: CommandView[];
}

// ---- the Sensors screen (/api/sensors) ----

export type FlagKind = "range" | "jump" | "stuck" | "lowbatt" | "clock";

export interface SensorGateway {
  id: string;
  model: string | null;
  stationtype: string | null;
  freq: string | null;
  lastSeen: number;
  lastSeenText: string;
  secondsAgo: number;
  intervalSeconds: number | null;
  posts24h: number;
  coverage24h: number | null;
  allowed: boolean;
}

export interface SensorChannel {
  channel: number;
  zone: string | null;
  zoneName: string | null;
  probe: { since: number; sinceText: string; depthIn: number | null; note: string | null } | null;
  last: { t: number; when: string; secondsAgo: number; m: number; ad: number | null; battery: number | null; flags: FlagKind[] } | null;
  readings24h: number;
  coverage24h: number | null;
  days: { date: string; coverage: number | null; readings: number }[];
  spark: { t: number; m: number }[];
  flags: { kind: FlagKind; text: string; count: number; lastAt: number; when: string }[];
}

export interface SensorsOverview {
  now: number;
  gateways: SensorGateway[];
  channels: SensorChannel[];
  posts24h: Record<"received" | "ok" | "duplicate" | "rejected" | "error", number>;
  allowList: string[] | null;
}

export interface RawPost {
  id: number;
  when: string;
  gateway: string | null;
  status: "received" | "ok" | "duplicate" | "rejected" | "error";
  reason: string | null;
  body: string;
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
  fileRules?: { seasons: Season[] };
  sourceText: string;
  today: TodayRules;
  watch?: RuleWatchView;
}

/** One difference between a city page and the rules MPGA enforces. */
export interface RuleChangeView {
  id: number;
  url: string;
  season: string;
  field: "odd" | "even" | "banned" | "dates" | "notice";
  text: string;
  quote?: string;
  notes: string[];
  effect: "stricter" | "looser" | "different" | "info";
  approvable: boolean;
  status: "pending" | "approved" | "declined" | "undone" | "withdrawn";
  decidedText?: string;
  stale?: boolean;
}

export interface PageCheckView {
  status: "read" | "unchanged" | "fetch_failed" | "claude_off" | "claude_failed";
  checkedText: string;
  changed?: boolean;
  message?: string;
  conflicts: string[];
  otherRules: string[];
}

export interface RuleWatchView {
  pages: { url: string; title?: string; last?: PageCheckView }[];
  lastCheckedText?: string;
  nextCheckText?: string;
  running: boolean;
  pending: RuleChangeView[];
  applied: RuleChangeView[];
  recent: RuleChangeView[];
}

export interface RuleWatchSummary { pending: number; problem?: string }

export interface ExtractResponse {
  off: boolean;
  message?: string;
  extracted?: { seasons: { name: string; from: string; to: string; odd_days: string[]; even_days: string[]; banned_from: string; banned_to: string; quote: string }[]; conflicts: string[]; other_rules?: string[] };
  comparison?: { season: string; matchedRule: string | null; differences: string[] }[];
}
