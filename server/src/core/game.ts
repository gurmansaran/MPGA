// The game layer: XP, levels, badges and the Rule Keeper streak. XP comes from
// healthy soil, approved skips, finished quests and water saved.

import type { BadgesConfig } from "../content.js";
import { DAY, addDaysKey, dateKey, keyToMs } from "../time.js";
import type { ZoneData } from "./detectors.js";
import type { InsightType, Proposal } from "./types.js";
import { medianBetween } from "./zoneModel.js";

export interface LedgerEvent {
  t: number;
  kind: "approve" | "quest" | "verify";
  xp: number;
  text: string;
  reason?: Proposal["reason"];
  questType?: InsightType;
}

export interface GameInput {
  now: number;
  historyStart: number;
  zones: ZoneData[];
  events: LedgerEvent[];
  gallonsSaved: number;
  lastRuleBreak?: number;
  config: BadgesConfig;
}

/** Zone-days whose median moisture sat between the refill line and just above full. */
export function healthyZoneDays(zones: ZoneData[], historyStart: number, now: number): number {
  let count = 0;
  const today = dateKey(now);
  for (const zd of zones) {
    for (let key = addDaysKey(dateKey(historyStart), 1); key < today; key = addDaysKey(key, 1)) {
      const m = medianBetween(zd.readings, keyToMs(key), keyToMs(addDaysKey(key, 1)) - 1);
      if (m !== undefined && m >= zd.params.refill && m <= zd.params.full + 3) count++;
    }
  }
  return count;
}

export function game(input: GameInput) {
  const { config, events, now } = input;
  const healthy = healthyZoneDays(input.zones, input.historyStart, now);
  const fromSoil = healthy * config.xp.zone_day_in_band;
  const fromWater = Math.floor(input.gallonsSaved / 10) * config.xp.per_10_gallons_saved;
  const fromEvents = events.reduce((s, e) => s + e.xp, 0);
  const xp = fromSoil + fromWater + fromEvents;

  const levels = [...config.levels].sort((a, b) => a.xp - b.xp);
  let i = 0;
  while (i + 1 < levels.length && xp >= levels[i + 1].xp) i++;
  const next = levels[i + 1];
  const progress = next ? (xp - levels[i].xp) / (next.xp - levels[i].xp) : 1;

  const streakDays = Math.floor((now - (input.lastRuleBreak ?? input.historyStart)) / DAY);
  const earned: Record<string, boolean> = {
    rain_skipper: events.some((e) => e.kind === "approve" && e.reason === "rain"),
    water_saver: input.gallonsSaved >= 500,
    leak_hunter: events.some((e) => e.kind === "verify" && (e.questType === "F1" || e.questType === "F2")),
    rule_keeper: streakDays >= 7,
    battery_medic: events.some((e) => e.kind === "quest" && e.questType === "D2"),
    first_quest: events.some((e) => e.kind === "quest"),
  };

  return {
    xp,
    level: { name: levels[i].name, xp: levels[i].xp, index: i, next: next ? { name: next.name, xp: next.xp } : null, progress },
    badges: config.badges.map((b) => ({ ...b, earned: earned[b.id] ?? false })),
    streakDays,
    gallonsSaved: Math.round(input.gallonsSaved),
    breakdown: { healthyZoneDays: healthy, fromSoil, fromWater, fromEvents },
    recent: [...events].sort((a, b) => b.t - a.t).slice(0, 10),
  };
}

export type GameState = ReturnType<typeof game>;
