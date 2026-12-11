// What a zone's soil should do: how full it gets, when it needs water, how much
// a minute of sprinkler should raise it, and how fast it dries.

import type { PlantsConfig, ZoneConfig } from "../content.js";
import { HOUR, MIN } from "../time.js";
import type { Reading, Run, ZoneParams } from "./types.js";

/** calibratedFull: the level someone set with "This is full" in the app, if any. */
export function zoneParams(zone: ZoneConfig, plants: PlantsConfig, calibratedFull?: number): ZoneParams {
  const plant = plants.plants[zone.plant];
  const soil = plants.soils[zone.soil];
  const sprinkler = plants.sprinklers[zone.sprinkler];
  const ptsPerInch = 100 / plant.root_inches;
  const full = calibratedFull ?? soil.full;
  return {
    full,
    refill: full - plant.allowance,
    ptsPerInch,
    kc: plant.kc,
    // Not all water lands in the root zone: some runs off or misses.
    responsePerMin: (sprinkler.inches_per_hour / 60) * ptsPerInch * 0.9,
    inchesPerHour: sprinkler.inches_per_hour,
    intakeInPerHour: soil.intake_in_per_hour,
    maxMinutes: Math.min(60, zone.max_minutes ?? 60),
  };
}

export const SOAK_MINUTES = 30;

/** Split a watering into rounds the soil can soak up. When the sprinklers are
 *  faster than the soil, each round stops at about half an hour's worth of what
 *  the soil absorbs (at least 3 minutes), with 30-minute soaks in between.
 *  At most `maxRounds` rounds: a longer watering is cut short (the next one tops it up). */
export function cycleAndSoak(p: Pick<ZoneParams, "inchesPerHour" | "intakeInPerHour">, totalMinutes: number, maxRounds = 6) {
  const total = Math.max(1, Math.round(totalMinutes));
  if (p.inchesPerHour <= p.intakeInPerHour) return { count: 1, minutes: total, soakMinutes: 0 };
  const maxRound = Math.max(3, Math.floor(30 * (p.intakeInPerHour / p.inchesPerHour) + 1e-9));
  const count = Math.min(maxRounds, Math.ceil(total / maxRound));
  if (count === 1) return { count, minutes: total, soakMinutes: 0 };
  return { count, minutes: Math.min(maxRound, Math.ceil(total / count)), soakMinutes: SOAK_MINUTES };
}

/** Moisture points lost per day for a given reference ET (inches/day). */
export const drydownPerDay = (p: ZoneParams, et0In: number) => p.ptsPerInch * p.kc * et0In;
/** Moisture points gained from rain (inches). Some rain runs off or wets leaves. */
export const rainGain = (p: ZoneParams, rainIn: number) => p.ptsPerInch * rainIn * 0.8;
export const expectedRise = (p: ZoneParams, minutes: number) => p.responsePerMin * minutes;

/** Median of readings between a and b (ms); undefined when there are none. */
export function medianBetween(readings: Reading[], a: number, b: number): number | undefined {
  const xs = readings.filter((r) => r.t >= a && r.t <= b).map((r) => r.m).sort((x, y) => x - y);
  if (!xs.length) return undefined;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

export function latestBefore(readings: Reading[], t: number): Reading | undefined {
  for (let i = readings.length - 1; i >= 0; i--) if (readings[i].t <= t) return readings[i];
  return undefined;
}

/** Moisture just before a run, and how far it rose afterwards. */
export function runResponse(readings: Reading[], run: Run) {
  const end = run.start + run.minutes * MIN;
  const before = medianBetween(readings, run.start - HOUR, run.start);
  const after = medianBetween(readings, end + 20 * MIN, end + 80 * MIN);
  if (before === undefined || after === undefined) return undefined;
  return { before, after, rise: after - before };
}

export type Status = "thirsty" | "ok" | "wet" | "soggy" | "unknown";

export function statusOf(moisture: number | undefined, p: ZoneParams): Status {
  if (moisture === undefined) return "unknown";
  if (moisture < p.refill) return "thirsty";
  if (moisture > p.full + 3) return "soggy";
  if (moisture >= p.full - 2) return "wet";
  return "ok";
}
