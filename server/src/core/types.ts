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
  inchesPerHour: number;   // how fast the sprinklers put water down
  intakeInPerHour: number; // how fast the soil soaks it up
  maxMinutes: number;      // the longest MPGA will run this zone in a day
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

// ---- commands: what MPGA can ask a sprinkler controller to do -----------------------
// Every command is approved by a person and passes the safety checks in safety.ts.

export type CommandSpec =
  | { kind: "skip_run"; runIds: string[]; zoneIds: string[]; start: number; minutes: number }
  | { kind: "set_zone_minutes"; zoneId: string; minutes: number; from: number }
  | { kind: "run_zone"; zoneId: string; start: number; cycles: number; cycleMinutes: number; soakMinutes: number }
  | { kind: "rain_delay"; hours: number }
  | { kind: "stop_all" };
export type CommandKind = CommandSpec["kind"];
export const COMMAND_KINDS: CommandKind[] = ["skip_run", "set_zone_minutes", "run_zone", "rain_delay", "stop_all"];

export type CommandStatus =
  | "scheduled"     // approved; waits for its start time
  | "blocked"       // the safety checks said no
  | "sent"          // the controller accepted it
  | "failed"        // the controller refused or couldn't be reached
  | "verified"      // the sensors (or the timer's log) show it happened
  | "not_verified"  // it ran, but the soil didn't respond as expected
  | "cancelled";    // a person cancelled it before its time

export interface Command {
  id: string;
  spec: CommandSpec;
  text: string;
  proposalId?: string;
  approvedAt: number;
  sendAt: number;
  status: CommandStatus;
  note?: string;
  history: { t: number; status: CommandStatus; note?: string }[];
}

// ---- recommendations ("MPGA suggests") ------------------------------------------------

export type ProposalKind = "skip" | "water" | "set_minutes" | "delay" | "check_sensor";
export type ProposalReason = "rule" | "wet" | "rain" | "asked" | "thirsty" | "too_long" | "too_short" | "poor_data";

export interface Proposal {
  id: string;
  kind: ProposalKind;
  reason: ProposalReason;
  zoneIds: string[];
  runIds: string[];
  runStart: number;          // when it takes effect
  minutes: number;
  gallons: number;           // water saved; negative when it uses more
  perWeek?: boolean;         // gallons are per week (timer changes)
  text: string;
  command: CommandSpec | null;   // what approving does; null for advice only
  cycles?: { count: number; minutes: number; soakMinutes: number };
  change?: { from: number; to: number };
  confidence?: "high" | "medium" | "low";
  basis?: string;            // what the numbers come from, in plain words
  expires?: number;
}
