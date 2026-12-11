// The sprinkler controller interface. The demo uses MockController; a Rachio
// adapter would implement the same methods against Rachio's API.

import type { UpcomingRun } from "../core/planner.js";
import type { Run } from "../core/types.js";

export interface ControllerAdapter {
  readonly name: string;
  /** Zone runs the timer will start in [from, to), including ones marked to skip. */
  upcoming(from: number, to: number): UpcomingRun[];
  /** Mark scheduled zone runs to be skipped (or not). */
  setSkip(runIds: string[], skip: boolean): void;
  /** Start one zone now, for a test run. */
  runZone(zoneId: string, minutes: number, at: number): Run;
  /** Human-readable schedule, e.g. "Sunday and Wednesday at 5 am". */
  describeSchedule(): string;
}
