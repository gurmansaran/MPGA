// The sprinkler controller interface. The demo uses MockController; a Rachio or
// Hydrawise adapter would implement the same methods against that company's API.
// MPGA only ever calls send() after a person approved the command and the
// safety checks in core/safety.ts passed.

import type { UpcomingRun } from "../core/planner.js";
import type { CommandKind, CommandSpec, Run } from "../core/types.js";

export type SendResult = { ok: true; note?: string } | { ok: false; error: string };

export interface ControllerAdapter {
  readonly name: string;
  /** Which commands this controller can carry out. */
  readonly capabilities: readonly CommandKind[];
  /** Zone runs the controller will start in [from, to), including ones marked to skip. */
  upcoming(from: number, to: number): UpcomingRun[];
  /** Carry out an approved, safety-checked command. `commandId` names the runs it creates. */
  send(spec: CommandSpec, at: number, commandId: string): SendResult;
  /** The timer's current minutes for a zone. */
  timerMinutes(zoneId: string): number;
  /** Start one zone now, for an attended test run. */
  runZone(zoneId: string, minutes: number, at: number): Run;
  /** Human-readable schedule, e.g. "Sunday and Wednesday at 5 am". */
  describeSchedule(): string;
}
