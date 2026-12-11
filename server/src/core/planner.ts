// Planner: looks at the timer's next runs and proposes skips. It only ever
// proposes less water; a person approves every change in the app.
// (recommend.ts adds the other kinds of advice on top of these skips.)

import type { RulesConfig } from "../content.js";
import { DAY, addDaysKey, andList, dateKey, formatDay, formatWhen, keyToMs, DAY_NAMES, dayOf } from "../time.js";
import type { ZoneData } from "./detectors.js";
import { checkRun, type Parity } from "./rules.js";
import type { Proposal, WeatherDay } from "./types.js";
import { drydownPerDay, rainGain } from "./zoneModel.js";

export interface UpcomingRun {
  id: string;            // stable per zone and start time
  programStart: number;  // when the timer's program begins (zones run one after another)
  zoneId: string;
  start: number;
  minutes: number;
  skipped: boolean;
  source?: "schedule" | "manual";  // manual: a watering a person approved
  skipReason?: "skip" | "rain_delay";
}

export interface PlanInput {
  now: number;
  zones: ZoneData[];
  upcoming: UpcomingRun[];
  forecast: WeatherDay[];  // today and later
  rules: RulesConfig;
  parity: Parity;
  horizonDays?: number;
}

const RAIN_SKIP_IN = 0.2;
const RAIN_CHANCE = 50;

/** Moisture expected at time t with no watering: today's level, minus drying, plus likely rain. */
export function project(zd: ZoneData, now: number, t: number, forecast: WeatherDay[]): number | undefined {
  const last = zd.readings[zd.readings.length - 1];
  if (!last) return undefined;
  const byDay = new Map(forecast.map((w) => [w.date, w]));
  let m = last.m;
  let key = dateKey(now);
  let from = now;
  while (from < t) {
    const dayEnd = keyToMs(addDaysKey(key, 1));
    const until = Math.min(dayEnd, t);
    const w = byDay.get(key);
    const share = (until - from) / DAY;
    m -= drydownPerDay(zd.params, w?.et0In ?? 0.05) * share;
    if (w && (w.rainChance ?? 100) >= RAIN_CHANCE) m += rainGain(zd.params, w.rainIn) * share;
    m = Math.min(m, Math.max(zd.params.full, last.m));
    from = until;
    key = addDaysKey(key, 1);
  }
  return m;
}

export function plan(input: PlanInput): Proposal[] {
  const { now, rules, parity } = input;
  const horizon = now + (input.horizonDays ?? 7) * DAY;
  const zonesById = new Map(input.zones.map((z) => [z.zone.id, z]));
  const timerRuns = input.upcoming.filter((u) => u.source !== "manual");
  const programs = [...new Set(timerRuns.map((u) => u.programStart))].sort((a, b) => a - b);
  const out: Proposal[] = [];

  for (const programStart of programs) {
    if (programStart < now || programStart > horizon) continue;
    const runs = timerRuns.filter((u) => u.programStart === programStart && !u.skipped);
    if (!runs.length) continue;
    const gallonsOf = (rs: typeof runs) => Math.round(rs.reduce((s, r) => s + r.minutes * (zonesById.get(r.zoneId)?.zone.flow_gpm ?? 0), 0));
    const totalMinutes = runs.reduce((s, r) => s + r.minutes, 0);
    const when = formatWhen(programStart);

    // 1. The city rules come first.
    const bad = runs.map((r) => checkRun(rules, parity, r.start, r.minutes)).find((v) => !v.ok);
    if (bad) {
      out.push({
        id: `skip:${programStart}:all`,
        kind: "skip", reason: "rule",
        zoneIds: runs.map((r) => r.zoneId), runIds: runs.map((r) => r.id),
        runStart: programStart, minutes: totalMinutes, gallons: gallonsOf(runs),
        text: `Skip the ${when} run. ${bad.reason}`,
        command: skipCommand(runs, programStart, totalMinutes),
        confidence: "high", basis: "Fresno's watering rules", expires: programStart,
      });
      continue;
    }

    // 2. Rain on the way?
    const runDay = dateKey(programStart);
    const rainDays = input.forecast.filter((w) =>
      (w.date === runDay || w.date === addDaysKey(runDay, -1)) && w.rainIn >= RAIN_SKIP_IN && (w.rainChance ?? 100) >= RAIN_CHANCE);

    // 3. Will each zone still be above its refill line at the next allowed run without this one?
    const nextAllowed = programs.find((p) => p > programStart &&
      timerRuns.filter((u) => u.programStart === p).every((u) => checkRun(rules, parity, u.start, u.minutes).ok));
    const waitUntil = nextAllowed ?? programStart + 7 * DAY;
    const skippable = runs.filter((r) => {
      const zd = zonesById.get(r.zoneId);
      if (!zd || !zd.readings.length || zd.dataProblem) return false;  // never advise from bad data
      const nowM = zd.readings[zd.readings.length - 1].m;
      if (nowM < zd.params.refill) return false;
      const later = project(zd, now, waitUntil, input.forecast);
      return later !== undefined && later >= zd.params.refill;
    });
    if (!skippable.length) continue;

    const names = skippable.map((r) => zonesById.get(r.zoneId)!.zone.name);
    const list = andList(names);
    const which = skippable.length === runs.length ? "" : ` for ${list}`;
    const reason: Proposal["reason"] = rainDays.length ? "rain" : "wet";
    const why = reason === "rain"
      ? `Rain is forecast (${rainDays.map((d) => `${d.rainIn.toFixed(2)} in on ${formatDay(keyToMs(d.date))}`).join(", ")}).`
      : `${skippable.length === runs.length ? "Every zone" : list} will still be above ${skippable.length === 1 ? "its" : "their"} refill line on ${DAY_NAMES[dayOf(waitUntil)]}, ${formatDay(waitUntil).split(", ")[1]} without it.`;
    const live = skippable.every((r) => zonesById.get(r.zoneId)!.live);
    const minutes = skippable.reduce((s, r) => s + r.minutes, 0);
    out.push({
      id: `skip:${programStart}:${skippable.map((r) => r.zoneId).join(",")}`,
      kind: "skip", reason,
      zoneIds: skippable.map((r) => r.zoneId), runIds: skippable.map((r) => r.id),
      runStart: programStart, minutes, gallons: gallonsOf(skippable),
      text: `Skip the ${when} run${which}. ${why}`,
      command: skipCommand(skippable, programStart, minutes),
      confidence: live ? "high" : "medium",
      basis: `${live ? "Probe readings" : "Simulated readings"}${reason === "rain" ? ", the rain forecast" : ""} and expected drying`,
      expires: programStart,
    });
  }
  return out;
}

const skipCommand = (runs: UpcomingRun[], start: number, minutes: number) =>
  ({ kind: "skip_run" as const, runIds: runs.map((r) => r.id), zoneIds: runs.map((r) => r.zoneId), start, minutes });
