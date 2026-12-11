// Safety checks for every command, in plain code (never AI). They run when a
// command is about to go to the controller, not only when it's approved,
// because things change in between: rain falls, a probe fills up.
//
//   - anything that adds water must fit Fresno's watering days and hours
//   - at most 60 minutes per zone per day, and never more than the zone's max_minutes
//   - no watering a zone whose probe already reads full
//   - no watering on a day the forecast low is below 35 °F (ice on paths and plants)
//   - a pause (rain delay) lasts at most 72 hours
//   - a watering is approved for one time only, at most 7 days ahead
//   - the controller has to be able to do it
//   - "stop all watering" is always allowed

import type { RulesConfig } from "../content.js";
import { DAY, MIN, dateKey, formatWhen, possessive } from "../time.js";
import type { ZoneData } from "./detectors.js";
import type { UpcomingRun } from "./planner.js";
import { checkRun, type Parity } from "./rules.js";
import type { CommandKind, CommandSpec, WeatherDay } from "./types.js";

export const SAFETY = {
  maxMinutesPerZonePerDay: 60,
  maxRainDelayHours: 72,
  maxDaysAhead: 7,
  maxCycles: 6,
  maxSoakMinutes: 120,
  freezeF: 35,
};

export interface SafetyContext {
  now: number;
  rules: RulesConfig;
  parity: Parity;
  zones: ZoneData[];
  controllerName: string;
  capabilities: readonly CommandKind[];
  upcoming: UpcomingRun[];                                       // the controller's next two weeks
  minutesOnDay: (zoneId: string, dayKey: string) => number;      // ran + still to run that day (not skipped)
  programWith: (zoneId: string, minutes: number) => UpcomingRun[]; // the timer's runs if this zone's minutes changed
  forecast?: WeatherDay[];
}

export type SafetyVerdict = { ok: true } | { ok: false; reason: string };

const no = (reason: string): SafetyVerdict => ({ ok: false, reason });

/** When each round of a watering starts. */
export const cycleStarts = (s: { start: number; cycles: number; cycleMinutes: number; soakMinutes: number }) =>
  Array.from({ length: s.cycles }, (_, k) => s.start + k * (s.cycleMinutes + s.soakMinutes) * MIN);

export function checkCommand(spec: CommandSpec, ctx: SafetyContext): SafetyVerdict {
  if (spec.kind === "stop_all") return { ok: true };
  if (!ctx.capabilities.includes(spec.kind)) return no(`${ctx.controllerName} can't do that (${spec.kind.replace("_", " ")}).`);
  const zoneOf = (id: string) => ctx.zones.find((z) => z.zone.id === id);

  switch (spec.kind) {
    case "skip_run": {
      const runs = ctx.upcoming.filter((u) => spec.runIds.includes(u.id) && u.start > ctx.now);
      if (!runs.length) return no("That run has already happened.");
      if (runs.every((u) => u.skipped)) return no("That run is already skipped.");
      return { ok: true };
    }

    case "rain_delay": {
      if (!Number.isInteger(spec.hours) || spec.hours < 1 || spec.hours > SAFETY.maxRainDelayHours) {
        return no(`A pause can last 1 to ${SAFETY.maxRainDelayHours} hours.`);
      }
      return { ok: true };
    }

    case "set_zone_minutes": {
      const zd = zoneOf(spec.zoneId);
      if (!zd) return no(`There's no zone "${spec.zoneId}".`);
      if (!Number.isInteger(spec.minutes) || spec.minutes < 1 || spec.minutes > zd.params.maxMinutes) {
        return no(`${possessive(zd.zone.name)} timer can be set from 1 to ${zd.params.maxMinutes} minutes.`);
      }
      // Longer runs push the zones after this one later: they must still end before the banned hours.
      const timer = (runs: UpcomingRun[]) => runs.filter((u) => u.source !== "manual" && u.start > ctx.now);
      const before = timer(ctx.upcoming);
      const after = timer(ctx.programWith(spec.zoneId, spec.minutes));
      for (const programStart of new Set(after.map((u) => u.programStart))) {
        const wasFine = before.filter((u) => u.programStart === programStart).every((u) => checkRun(ctx.rules, ctx.parity, u.start, u.minutes).ok);
        if (!wasFine) continue;  // that run breaks the rules anyway; the planner proposes skipping it
        const broken = after.filter((u) => u.programStart === programStart).map((u) => checkRun(ctx.rules, ctx.parity, u.start, u.minutes)).find((v) => !v.ok);
        if (broken && !broken.ok) return no(`With ${spec.minutes} minutes, the ${formatWhen(programStart)} program would break Fresno's rules: ${broken.reason}`);
      }
      return { ok: true };
    }

    case "run_zone": {
      const zd = zoneOf(spec.zoneId);
      if (!zd) return no(`There's no zone "${spec.zoneId}".`);
      if (!Number.isInteger(spec.cycles) || spec.cycles < 1 || spec.cycles > SAFETY.maxCycles) return no(`A watering can have 1 to ${SAFETY.maxCycles} rounds.`);
      if (!(spec.cycleMinutes >= 1) || spec.soakMinutes < 0 || spec.soakMinutes > SAFETY.maxSoakMinutes) return no("Each round must be at least a minute, with soaks of up to 2 hours.");
      if (spec.start < ctx.now - 5 * MIN) return no("That watering time has passed. Ask MPGA again for a new time.");
      if (spec.start > ctx.now + SAFETY.maxDaysAhead * DAY) return no(`A watering can be approved at most ${SAFETY.maxDaysAhead} days ahead.`);
      for (const start of cycleStarts(spec)) {
        const v = checkRun(ctx.rules, ctx.parity, start, spec.cycleMinutes);
        if (!v.ok) return no(`Watering at ${formatWhen(start)} isn't allowed: ${v.reason}`);
      }
      const total = spec.cycles * spec.cycleMinutes;
      const cap = Math.min(SAFETY.maxMinutesPerZonePerDay, zd.params.maxMinutes);
      const already = ctx.minutesOnDay(spec.zoneId, dateKey(spec.start));
      if (already + total > cap) {
        return no(`${zd.zone.name} would run ${Math.round(already + total)} minutes that day; the limit is ${cap}.`);
      }
      const day = ctx.forecast?.find((w) => w.date === dateKey(spec.start));
      if (day?.tMinF !== undefined && day.tMinF < SAFETY.freezeF) {
        return no(`The forecast low that day is ${day.tMinF} °F: no watering below ${SAFETY.freezeF} °F, so paths and plants don't ice over.`);
      }
      const last = zd.readings[zd.readings.length - 1];
      if (last && last.m >= zd.params.full) {
        return no(`${zd.zone.name} already reads ${Math.round(last.m)}%, at or above full (${zd.params.full}%).`);
      }
      return { ok: true };
    }
  }
}
