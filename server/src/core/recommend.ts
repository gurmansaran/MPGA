// Recommendations: everything "MPGA suggests". Each one says what to do, why
// (with the numbers), how sure MPGA is, and the command a person approves.
//
//   skip         a timer run that breaks the rules, or isn't needed (planner.ts)
//   water        a zone will get too dry before its next run: water it N minutes,
//                in rounds with soaks if the soil can't soak it up fast enough
//   set_minutes  the timer's minutes don't fit the weather: change them for good
//   check_sensor the probe's data looks wrong, so MPGA gives no advice for that zone
//
// Nothing here changes anything: approving a recommendation sends its command,
// which passes the safety checks in safety.ts first.

import { DAY, HOUR, MIN, addDaysKey, dateKey, formatDay, formatWhen, keyToMs, possessive } from "../time.js";
import type { ZoneData } from "./detectors.js";
import { plan, project, type PlanInput, type UpcomingRun } from "./planner.js";
import { checkRun, nextWindow, seasonAt } from "./rules.js";
import { SAFETY, checkCommand, type SafetyContext } from "./safety.js";
import type { CommandSpec, Insight, InsightType, Proposal } from "./types.js";
import { cycleAndSoak, drydownPerDay, medianBetween } from "./zoneModel.js";

export interface RecommendInput extends PlanInput {
  insights: Insight[];
  timerMinutes: (zoneId: string) => number;   // the timer's current minutes for a zone
  safety: SafetyContext;
}

export const ADVICE = {
  shortenAbove: 1.25,     // suggest shorter runs when they're 25% or more longer than needed ...
  lengthenBelow: 0.8,     // ... or longer runs when they're 20% or more too short
  minChangeMinutes: 2,
  wateringHour: 5,        // like the timer: early morning, before the wind and the heat
};

export function recommend(input: RecommendInput): Proposal[] {
  const out = plan(input);
  for (const zd of input.zones) {
    if (zd.dataProblem) { out.push(checkSensor(zd)); continue; }
    const problems = new Set<InsightType>(input.insights.filter((i) => i.zoneId === zd.zone.id).map((i) => i.type));
    const water = waterAdvice(zd, input, problems);
    if (water) out.push(water);
    const minutes = minutesAdvice(zd, input, problems);
    if (minutes) out.push(minutes);
  }
  return out;
}

function checkSensor(zd: ZoneData): Proposal {
  return {
    id: `check:${zd.zone.id}`, kind: "check_sensor", reason: "poor_data",
    zoneIds: [zd.zone.id], runIds: [], runStart: 0, minutes: 0, gallons: 0,
    text: `MPGA won't give advice on ${zd.zone.name} until its probe looks right: ${zd.dataProblem}. Open Sensors to check it.`,
    command: null, confidence: "high", basis: "Probe data checks",
  };
}

/** The first allowed time for a watering of `spanMinutes`, moved to 5 am if that's allowed the same day. */
export function preferredStart(input: Pick<RecommendInput, "rules" | "parity">, from: number, spanMinutes: number): number | null {
  const w = nextWindow(input.rules, input.parity, from, spanMinutes);
  if (w === null) return null;
  const fiveAm = keyToMs(dateKey(w), ADVICE.wateringHour);
  return fiveAm >= w && checkRun(input.rules, input.parity, fiveAm, spanMinutes).ok ? fiveAm : w;
}

const confidenceOf = (zd: ZoneData) => (zd.live ? "high" as const : "medium" as const);
const dataWord = (zd: ZoneData) => (zd.live ? "Probe readings" : "Simulated readings");
const allowedTimerRuns = (input: RecommendInput, zoneId: string) =>
  input.upcoming.filter((u) => u.zoneId === zoneId && !u.skipped && u.start > input.now && checkRun(input.rules, input.parity, u.start, u.minutes).ok);

/** Water now and then when a zone will be too dry before its next run. */
export function waterAdvice(zd: ZoneData, input: RecommendInput, problems: Set<InsightType>): Proposal | undefined {
  if (problems.has("F1") || problems.has("F2") || !zd.readings.length) return undefined;  // fix the sprinklers first
  const { now, rules, parity, forecast } = input;
  const p = zd.params;
  const next: UpcomingRun | undefined = allowedTimerRuns(input, zd.zone.id)[0];
  const horizon = Math.min(next?.start ?? Infinity, now + 7 * DAY);

  // When does it drop below the refill line, if nothing waters it?
  let dryAt: number | undefined;
  for (let t = now; t <= horizon; t += 3 * HOUR) {
    const m = project(zd, now, t, forecast);
    if (m !== undefined && m < p.refill) { dryAt = t; break; }
  }
  if (dryAt === undefined) return undefined;

  // Candidate times: 5 am on each day before the next timer run, or the next allowed slot if it's dry already.
  const candidates: number[] = [];
  if (dryAt - now < DAY) {
    const soon = preferredStart(input, now + 15 * MIN, 5);
    if (soon !== null && soon < horizon) candidates.push(soon);
  }
  for (let i = 0; i < 8; i++) {
    const t = keyToMs(addDaysKey(dateKey(now), i), ADVICE.wateringHour);
    if (t >= now + 15 * MIN && t < horizon) candidates.push(t);
  }
  const options = [...new Set(candidates)].sort((a, b) => a - b).flatMap((start) => {
    const m = project(zd, now, start, forecast)!;
    const total = Math.min(p.maxMinutes, Math.ceil((p.full - m) / p.responsePerMin));
    if (total < ADVICE.minChangeMinutes) return [];
    const cycles = cycleAndSoak(p, total, SAFETY.maxCycles);
    const command: CommandSpec = { kind: "run_zone", zoneId: zd.zone.id, start, cycles: cycles.count, cycleMinutes: cycles.minutes, soakMinutes: cycles.soakMinutes };
    return checkCommand(command, input.safety).ok ? [{ start, m, cycles, command }] : [];
  });
  // As late as possible before it gets too dry (less water lost to drying), else the first chance after.
  const pick = [...options].reverse().find((o) => o.start <= dryAt!) ?? options.find((o) => o.start > dryAt!);
  if (!pick) return undefined;

  const { start, m, cycles, command } = pick;
  const minutes = cycles.count * cycles.minutes;
  const rounds = cycles.count > 1 ? ` in ${cycles.count} rounds of ${cycles.minutes} minutes with ${cycles.soakMinutes}-minute soaks, so the water sinks in instead of running off` : "";
  const when = dryAt <= now ? "It's below its refill line now" : `It will drop below its refill line around ${formatDay(dryAt)}`;
  const until = next ? `the timer doesn't water it again until ${formatWhen(next.start)}` : "the timer has no run for it this week";
  return {
    id: `water:${zd.zone.id}:${start}`, kind: "water", reason: "thirsty",
    zoneIds: [zd.zone.id], runIds: [], runStart: start, minutes,
    gallons: -Math.round(minutes * zd.zone.flow_gpm),
    text: `Water ${zd.zone.name} for ${minutes} minutes on ${formatWhen(start)}${rounds}. ${when}, and ${until}.`,
    command, cycles: { count: cycles.count, minutes: cycles.minutes, soakMinutes: cycles.soakMinutes },
    confidence: confidenceOf(zd),
    basis: `${dataWord(zd)} (about ${Math.round(m)}% by then, full is ${p.full}%) and the forecast's drying`,
    expires: start,
  };
}

/** Change the timer's minutes when runs are clearly too long or too short for this season. */
export function minutesAdvice(zd: ZoneData, input: RecommendInput, problems: Set<InsightType>): Proposal | undefined {
  if (problems.has("F1") || problems.has("F2")) return undefined;
  const { now, rules, parity, forecast } = input;
  const p = zd.params;
  const season = seasonAt(rules, now);
  const daysBetween = 7 / Math.max(1, season.days[parity].length);
  const week = forecast.slice(0, 7);
  const et0 = week.length ? week.reduce((s, w) => s + w.et0In, 0) / week.length : 0.05;
  const drying = drydownPerDay(p, et0) * daysBetween;
  const target = Math.max(ADVICE.minChangeMinutes, Math.min(p.maxMinutes, Math.ceil(drying / p.responsePerMin)));
  const current = input.timerMinutes(zd.zone.id);

  let reason: "too_long" | "too_short" | undefined;
  if (current >= target * ADVICE.shortenAbove && current - target >= ADVICE.minChangeMinutes && (problems.has("O1") || problems.has("O2"))) reason = "too_long";
  else if (current <= target * ADVICE.lengthenBelow && target - current >= ADVICE.minChangeMinutes && startsThirsty(zd, now)) reason = "too_short";
  if (!reason) return undefined;

  const command: CommandSpec = { kind: "set_zone_minutes", zoneId: zd.zone.id, minutes: target, from: current };
  if (!checkCommand(command, input.safety).ok) return undefined;
  const runsPerWeek = Math.max(1, allowedTimerRuns(input, zd.zone.id).filter((u) => u.start < now + 7 * DAY).length);
  const span = Math.abs(daysBetween - 7) < 0.01 ? "a week" : `${Math.round(daysBetween * 10) / 10} days`;
  const why = reason === "too_long"
    ? `Its runs keep starting when the soil is already wet. ${target} minutes puts back ${span} of drying in this weather (about ${drying.toFixed(1)} points).`
    : `It keeps getting thirsty before its next run, though its sprinklers work. ${target} minutes puts back ${span} of drying (about ${drying.toFixed(1)} points).`;
  return {
    id: `minutes:${zd.zone.id}:${target}`, kind: "set_minutes", reason,
    zoneIds: [zd.zone.id], runIds: [], runStart: now, minutes: target,
    gallons: Math.round((current - target) * zd.zone.flow_gpm * runsPerWeek), perWeek: true,
    text: `Change ${possessive(zd.zone.name)} timer from ${current} to ${target} minutes. ${why}`,
    command, change: { from: current, to: target },
    confidence: zd.live ? "high" : "medium",
    basis: `${dataWord(zd)}, the last two weeks of runs, and ${et0.toFixed(2)} in/day of evaporation`,
  };
}

/** Two of the last three timer runs started below the refill line. */
function startsThirsty(zd: ZoneData, now: number) {
  const runs = zd.runs.filter((r) => r.source === "schedule" && r.start <= now).slice(-3);
  const thirsty = runs.filter((r) => {
    const before = medianBetween(zd.readings, r.start - HOUR, r.start);
    return before !== undefined && before < zd.params.refill;
  });
  return runs.length >= 2 && thirsty.length >= 2;
}
