// Fresno's watering rules as plain functions. Nothing here talks to AI or the
// network: whether water may run is decided by this code alone.

import type { RulesConfig, Season } from "../content.js";
import { DAY_NAMES, MIN, clock, dayOf, formatDay, formatWhen, hhmm, listDays, local, minuteOfDay } from "../time.js";

export type Parity = "odd" | "even";
export const parityOf = (houseNumber: number): Parity => (houseNumber % 2 === 0 ? "even" : "odd");

const toMMDD = (s: string) => { const [m, d] = s.split("-").map(Number); return m * 100 + d; };

export function seasonAt(rules: RulesConfig, ms: number): Season {
  const l = local(ms);
  const x = l.mo * 100 + l.d;
  for (const s of rules.seasons) {
    const a = toMMDD(s.from), b = toMMDD(s.to);
    if (a <= b ? x >= a && x <= b : x >= a || x <= b) return s;
  }
  return rules.seasons[0];
}

export interface Verdict { ok: boolean; reason?: string; season: Season }

export function allowedAt(rules: RulesConfig, parity: Parity, ms: number): Verdict {
  const season = seasonAt(rules, ms);
  const day = dayOf(ms);
  if (!season.days[parity].includes(day)) {
    return {
      ok: false, season,
      reason: `Fresno's ${season.name.toLowerCase()} schedule lets ${parity}-numbered addresses water only on ${listDays(season.days[parity])}, not ${DAY_NAMES[day]}.`,
    };
  }
  const m = minuteOfDay(ms);
  const { from, to } = season.banned_hours;
  if (m >= hhmm(from) && m < hhmm(to)) {
    return { ok: false, season, reason: `Fresno bans watering between ${clock(from)} and ${clock(to)}.` };
  }
  return { ok: true, season };
}

/** A run is allowed only if every minute of it is allowed. */
export function checkRun(rules: RulesConfig, parity: Parity, start: number, minutes: number): Verdict {
  const end = start + Math.max(1, minutes) * MIN;
  for (let t = start; t < end; t += 5 * MIN) {
    const v = allowedAt(rules, parity, t);
    if (!v.ok) return v;
  }
  const last = allowedAt(rules, parity, end - MIN);
  if (!last.ok) return last;
  return { ok: true, season: seasonAt(rules, start) };
}

/** First start time (on a 15-minute grid) where a run of this length is allowed. */
export function nextWindow(rules: RulesConfig, parity: Parity, from: number, minutes = 15): number | null {
  const step = 15 * MIN;
  let t = Math.ceil(from / step) * step;
  for (let i = 0; i < 15 * 96; i++, t += step) {
    if (checkRun(rules, parity, t, minutes).ok) return t;
  }
  return null;
}

/** "Sun, Dec 20, before 9 am or after 6 pm" when the window opens at midnight, otherwise the exact time. */
function describeWindow(t: number, season: Season): string {
  const { from, to } = season.banned_hours;
  return minuteOfDay(t) === 0 ? `${formatDay(t)}, before ${clock(from)} or after ${clock(to)}` : formatWhen(t);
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

export function todayRules(rules: RulesConfig, parity: Parity, now: number): TodayRules {
  const season = seasonAt(rules, now);
  const day = dayOf(now);
  const allowedToday = season.days[parity].includes(day);
  const nowV = allowedAt(rules, parity, now);
  const next = nextWindow(rules, parity, now, 1);
  const { from, to } = season.banned_hours;
  const headline = allowedToday
    ? nowV.ok ? "Watering is allowed right now" : `Watering is allowed today before ${clock(from)} or after ${clock(to)}`
    : `No watering today (${DAY_NAMES[day]})`;
  const detail = `${season.name}: ${parity}-numbered addresses water on ${listDays(season.days[parity])}, never between ${clock(from)} and ${clock(to)}.`;
  return {
    season: { id: season.id, name: season.name, from: season.from, to: season.to },
    allowedToday, allowedNow: nowV.ok, headline, detail,
    next, nextText: next === null ? null : describeWindow(next, season),
  };
}
