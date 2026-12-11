// Commands in plain words, and how MPGA checks afterwards that each one worked.
// The lifecycle: approved by a person → (at its time) safety check → sent to
// the controller → verified by the sensors or the timer's log.

import { HOUR, MIN, andList, formatWhen } from "../time.js";
import type { ZoneData } from "./detectors.js";
import { cycleStarts } from "./safety.js";
import type { Command, CommandSpec, CommandStatus, Run } from "./types.js";
import { expectedRise, medianBetween } from "./zoneModel.js";

export function describeCommand(spec: CommandSpec, zoneName: (id: string) => string): string {
  switch (spec.kind) {
    case "skip_run": return `Skip ${andList([...new Set(spec.zoneIds)].map(zoneName))} on ${formatWhen(spec.start)}`;
    case "set_zone_minutes": return `Set ${zoneName(spec.zoneId)} to ${spec.minutes} min on the timer (was ${spec.from})`;
    case "run_zone": return spec.cycles > 1
      ? `Water ${zoneName(spec.zoneId)} at ${formatWhen(spec.start)}: ${spec.cycles} rounds of ${spec.cycleMinutes} min, ${spec.soakMinutes}-min soaks`
      : `Water ${zoneName(spec.zoneId)} for ${spec.cycleMinutes} min at ${formatWhen(spec.start)}`;
    case "rain_delay": return `Pause the timer for ${spec.hours} hours`;
    case "stop_all": return "Stop all watering";
  }
}

/** When the command goes to the controller: a watering at its start time, everything else right away. */
export const sendTimeOf = (spec: CommandSpec, now: number) => (spec.kind === "run_zone" ? spec.start : now);

/** The id the controller gives each round of a watering. */
export const roundId = (commandId: string, k: number, zoneId: string) => `${commandId}:${k + 1}:${zoneId}`;

export type Verdict = { status: Extract<CommandStatus, "verified" | "not_verified">; note: string } | undefined;

/** Did a sent command do what it should? undefined: too early to tell. */
export function verify(cmd: Command, now: number, zones: ZoneData[], sentAt: number): Verdict {
  const spec = cmd.spec;
  const zd = (id: string) => zones.find((z) => z.zone.id === id);
  switch (spec.kind) {
    case "skip_run": {
      if (now < spec.start + spec.minutes * MIN) return undefined;
      const ran = spec.zoneIds.some((id) => zd(id)?.runs.some((r) => spec.runIds.includes(r.id)));
      return ran ? { status: "not_verified", note: "The timer ran anyway." } : { status: "verified", note: "The timer didn't run." };
    }
    case "set_zone_minutes": {
      const next = zd(spec.zoneId)?.runs.find((r) => r.source === "schedule" && r.start > sentAt);
      if (!next) return undefined;
      return next.minutes === spec.minutes
        ? { status: "verified", note: `The next run lasted ${spec.minutes} minutes.` }
        : { status: "not_verified", note: `The next run lasted ${next.minutes} minutes, not ${spec.minutes}.` };
    }
    case "run_zone": {
      const z = zd(spec.zoneId);
      if (!z) return undefined;
      const starts = cycleStarts(spec);
      const end = starts[starts.length - 1] + spec.cycleMinutes * MIN;
      if (now < end + 80 * MIN) return undefined;
      const rounds = z.runs.filter((r) => r.id.startsWith(`${cmd.id}:`));
      if (!rounds.length) return { status: "not_verified", note: "The controller never started it." };
      const minutes = rounds.reduce((s, r) => s + r.minutes, 0);
      const before = medianBetween(z.readings, spec.start - HOUR, spec.start);
      const after = medianBetween(z.readings, end + 20 * MIN, end + 80 * MIN);
      if (before === undefined || after === undefined) return { status: "not_verified", note: "No probe readings around the watering to check it." };
      const rise = Math.round((after - before) * 10) / 10;
      const expected = Math.round(expectedRise(z.params, minutes) * 10) / 10;
      return rise >= expected * 0.5
        ? { status: "verified", note: `The soil rose ${rise} points (about ${expected} expected).` }
        : { status: "not_verified", note: `The soil rose only ${rise} points (about ${expected} expected): check the sprinklers.` };
    }
    case "rain_delay": {
      const until = sentAt + spec.hours * HOUR;
      if (now < until) return undefined;
      const ran = zones.flatMap((z) => z.runs).filter((r: Run) => r.source === "schedule" && r.start >= sentAt && r.start < until);
      return ran.length ? { status: "not_verified", note: `${ran.length} run(s) happened during the pause.` } : { status: "verified", note: "No runs during the pause." };
    }
    case "stop_all": {
      const running = zones.flatMap((z) => z.runs).filter((r) => r.start <= sentAt && r.start + r.minutes * MIN > sentAt + MIN);
      return running.length ? { status: "not_verified", note: "Something was still running." } : { status: "verified", note: "Nothing is running." };
    }
  }
}
