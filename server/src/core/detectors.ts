// Detectors: pure functions that read sensor history, runs, weather and rules,
// and return findings ("insights"). Each finding keeps the numbers behind it
// (evidence) so Claude, or the fallback text, can explain it honestly.

import type { RulesConfig, ZoneConfig } from "../content.js";
import type { FlagKind } from "../sensors/quality.js";
import { DAY, HOUR, MIN, addDaysKey, dateKey, andList, formatDay, formatWhen, keyToMs, possessive } from "../time.js";
import { checkRun, type Parity } from "./rules.js";
import type { Insight, Reading, Run, WeatherDay, ZoneParams } from "./types.js";
import { expectedRise, latestBefore, runResponse } from "./zoneModel.js";

export interface ZoneData {
  zone: ZoneConfig;
  params: ZoneParams;
  readings: Reading[];      // oldest first
  runs: Run[];              // runs that actually happened, oldest first
  live: boolean;            // readings come from a real WH51
  lastPostReal?: number;    // wall-clock time of the last real reading
  battery?: number;         // volts
  dataFlags?: { kind: FlagKind; at: number; m: number }[];  // recent signs a real probe's numbers are wrong
  dataProblem?: string;     // set when the data is too poor to advise on (see World.dataProblem)
}

export interface DetectInput {
  now: number;
  realNow: number;
  zones: ZoneData[];
  weather: WeatherDay[];    // past days, any order
  rules: RulesConfig;
  parity: Parity;
  windowDays?: number;
}

export const THRESHOLDS = {
  wetMargin: 2,          // O1: a run that starts within 2 points of full
  soggyMargin: 3,        // O2: above full + 3 ...
  soggyHours: 24,        // ... for a day or more ...
  soggyLookbackDays: 3,  // ... in the last 3 days
  rainInches: 0.25,      // O3: a day with this much rain
  brokenFraction: 0.4,   // F1: rose less than 40% of what it should
  minExpectedRise: 2.5,  // F1: only judge runs that should add this many points (the probe reads whole numbers) ...
  roomBelowFull: 5,      // ... that start with room for water
  leakRise: 8,           // F2: points gained in two hours with no water
  staleMinutes: 30,      // D1
  lowBattery: 1.25,      // D2, volts
};

const gallons = (z: ZoneConfig, minutes: number) => Math.round(minutes * z.flow_gpm);

export function detect(input: DetectInput): Insight[] {
  const { now, zones, rules, parity } = input;
  const since = now - (input.windowDays ?? 14) * DAY;
  const out: Insight[] = [];

  for (const zd of zones) {
    const { zone, params: p, readings } = zd;
    const runs = zd.runs.filter((r) => r.start >= since && r.start <= now);

    // O2: soggy for a day or more.
    const look = now - THRESHOLDS.soggyLookbackDays * DAY;
    let soggyMs = 0, peak = -Infinity, peakAt = 0;
    for (let i = 0; i < readings.length; i++) {
      const r = readings[i];
      if (r.t < look || r.t > now) continue;
      if (r.m > p.full + THRESHOLDS.soggyMargin) {
        const next = readings[i + 1]?.t ?? now;
        soggyMs += Math.min(next - r.t, 15 * MIN);
      }
      if (r.m > peak) { peak = r.m; peakAt = r.t; }
    }

    // O1: runs that started when the soil was already full.
    const wetRuns = runs.filter((run) => {
      const before = latestBefore(readings, run.start);
      return before && run.source === "schedule" && before.m >= p.full - THRESHOLDS.wetMargin;
    });

    if (soggyMs >= THRESHOLDS.soggyHours * HOUR) {
      out.push({
        key: `O2:${zone.id}`, type: "O2", zoneId: zone.id, severity: "warn", at: peakAt,
        summary: `${zone.name} has been soggy for ${Math.round(soggyMs / HOUR)} of the last ${THRESHOLDS.soggyLookbackDays * 24} hours.`,
        evidence: {
          zone: zone.name, hoursSoggy: Math.round(soggyMs / HOUR), lookbackHours: THRESHOLDS.soggyLookbackDays * 24,
          highestMoisture: peak, full: p.full, soggyAbove: p.full + THRESHOLDS.soggyMargin,
          runsWhileWet: wetRuns.length, gallonsWhileWet: wetRuns.reduce((s, r) => s + gallons(zone, r.minutes), 0),
        },
        runIds: wetRuns.map((r) => r.id),
      });
    } else if (wetRuns.length >= 2) {
      const total = wetRuns.reduce((s, r) => s + gallons(zone, r.minutes), 0);
      out.push({
        key: `O1:${zone.id}`, type: "O1", zoneId: zone.id, severity: "warn", at: wetRuns[wetRuns.length - 1].start,
        summary: `${zone.name} was watered ${wetRuns.length} times when the soil was already full (${total} gallons).`,
        evidence: {
          zone: zone.name, runsWhileWet: wetRuns.length, gallons: total, full: p.full,
          runs: wetRuns.map((r) => ({ when: formatWhen(r.start), minutes: r.minutes, moistureBefore: latestBefore(readings, r.start)?.m })),
        },
        runIds: wetRuns.map((r) => r.id),
      });
    }

    // F1: the soil barely responds to runs that should have soaked it.
    const judged = runs
      .filter((r) => expectedRise(p, r.minutes) >= THRESHOLDS.minExpectedRise && r.start + (r.minutes + 80) * MIN <= now)
      .map((r) => ({ run: r, resp: runResponse(readings, r) }))
      .filter((x) => x.resp && x.resp.before < p.full - THRESHOLDS.roomBelowFull);
    const lastTwo = judged.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every((x) => x.resp!.rise < expectedRise(p, x.run.minutes) * THRESHOLDS.brokenFraction)) {
      out.push({
        key: `F1:${zone.id}`, type: "F1", zoneId: zone.id, severity: "urgent", at: lastTwo[1].run.start,
        summary: `${possessive(zone.name)} soil barely changed after its last two runs. A head may be broken or blocked.`,
        evidence: {
          zone: zone.name,
          runs: lastTwo.map((x) => ({
            when: formatWhen(x.run.start), minutes: x.run.minutes,
            moistureBefore: x.resp!.before, moistureAfter: x.resp!.after,
            expectedRise: Math.round(expectedRise(p, x.run.minutes) * 10) / 10,
          })),
          gallonsPerRun: gallons(zone, zone.minutes),
        },
        runIds: lastTwo.map((x) => x.run.id),
      });
    }

    // F2: soil got much wetter with no run and no rain.
    const rainByDay = new Map(input.weather.map((w) => [w.date, w.rainIn]));
    for (let i = readings.length - 1; i >= 0; i--) {
      const r = readings[i];
      if (r.t < now - 2 * DAY) break;
      const prev = latestBefore(readings, r.t - 2 * HOUR);
      if (!prev || r.m - prev.m < THRESHOLDS.leakRise) continue;
      const ran = zd.runs.some((run) => run.start <= r.t && run.start + run.minutes * MIN >= r.t - 3 * HOUR);
      const rained = (rainByDay.get(dateKey(r.t)) ?? 0) > 0.05 || (rainByDay.get(addDaysKey(dateKey(r.t), -1)) ?? 0) > 0.05;
      if (ran || rained) continue;
      out.push({
        key: `F2:${zone.id}`, type: "F2", zoneId: zone.id, severity: "urgent", at: r.t,
        summary: `${zone.name} got ${r.m - prev.m} points wetter with no run and no rain. Something may be leaking.`,
        evidence: { zone: zone.name, from: prev.m, to: r.m, when: formatWhen(r.t) },
      });
      break;
    }

    // D1: a real sensor stopped reporting.
    if (zd.live && zd.lastPostReal !== undefined && input.realNow - zd.lastPostReal > THRESHOLDS.staleMinutes * MIN) {
      out.push({
        key: `D1:${zone.id}`, type: "D1", zoneId: zone.id, severity: "info", at: zd.lastPostReal,
        summary: `${possessive(zone.name)} sensor hasn't reported for ${Math.round((input.realNow - zd.lastPostReal) / MIN)} minutes.`,
        evidence: { zone: zone.name, minutesSilent: Math.round((input.realNow - zd.lastPostReal) / MIN) },
      });
    }

    // D3: a real probe's numbers look wrong (see sensors/quality.ts).
    const bad = zd.live ? (zd.dataFlags ?? []).filter((f) => f.kind !== "lowbatt" && f.kind !== "clock") : [];
    if (bad.length) {
      const latest = bad.filter((x) => x.at === bad[bad.length - 1].at);
      const f = latest.find((x) => x.kind === "range") ?? latest.find((x) => x.kind === "jump") ?? latest[0];
      const what = f.kind === "range" ? (f.m <= 0 ? `reads ${f.m}%: is it out of the soil?` : `reads ${f.m}%: is it sitting in water?`)
        : f.kind === "jump" ? `dropped suddenly to ${f.m}%: was it pulled out or knocked?`
        : `has read exactly ${f.m}% for 3 days: is it still working?`;
      out.push({
        key: `D3:${zone.id}`, type: "D3", zoneId: zone.id, severity: "info", at: f.at,
        summary: `${possessive(zone.name)} probe ${what}`,
        evidence: { zone: zone.name, problem: f.kind, reading: f.m, when: formatWhen(f.at) },
      });
    }

    // D2: low battery.
    if (zd.battery !== undefined && zd.battery < THRESHOLDS.lowBattery) {
      out.push({
        key: `D2:${zone.id}`, type: "D2", zoneId: zone.id, severity: "info", at: now,
        summary: `${possessive(zone.name)} sensor battery is low (${zd.battery.toFixed(2)} V).`,
        evidence: { zone: zone.name, volts: zd.battery, replaceBelow: THRESHOLDS.lowBattery },
      });
    }
  }

  // O3: the timer ran the day after real rain.
  const allRuns = zones.flatMap((zd) => zd.runs.filter((r) => r.start >= since && r.start <= now && r.source === "schedule").map((r) => ({ r, zd })));
  const rainyDays = input.weather.filter((w) => w.rainIn >= THRESHOLDS.rainInches && keyToMs(w.date) >= since - DAY).sort((a, b) => a.date.localeCompare(b.date));
  for (const day of rainyDays) {
    const next = addDaysKey(day.date, 1);
    const after = allRuns.filter(({ r }) => dateKey(r.start) === next);
    if (!after.length) continue;
    const total = after.reduce((s, { r, zd }) => s + gallons(zd.zone, r.minutes), 0);
    out.push({
      key: `O3:${day.date}`, type: "O3", severity: "info", at: after[0].r.start,
      summary: `The sprinklers ran on ${formatDay(keyToMs(next))}, the day after ${day.rainIn.toFixed(2)} in of rain (${total} gallons).`,
      evidence: { rainDate: formatDay(keyToMs(day.date)), rainInches: day.rainIn, runDate: formatDay(keyToMs(next)), zones: [...new Set(after.map(({ zd }) => zd.zone.name))], gallons: total },
      runIds: after.map(({ r }) => r.id),
    });
  }

  // R1: scheduled runs the city rules don't allow. Manual test runs aren't counted.
  const broken = allRuns.map(({ r, zd }) => ({ r, zd, v: checkRun(rules, parity, r.start, r.minutes) })).filter((x) => !x.v.ok);
  if (broken.length) {
    const days = [...new Set(broken.map((x) => formatDay(x.r.start).replace(",", "")))];
    const total = broken.reduce((s, x) => s + gallons(x.zd.zone, x.r.minutes), 0);
    out.push({
      key: "R1:schedule", type: "R1", severity: "urgent", at: broken[broken.length - 1].r.start,
      summary: `The timer watered on ${days.length} day${days.length > 1 ? "s" : ""} Fresno doesn't allow: ${andList(days)}.`,
      evidence: { days, reason: broken[broken.length - 1].v.reason, gallons: total, runs: broken.length },
      runIds: broken.map((x) => x.r.id),
    });
  }

  const rank = { urgent: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || b.at - a.at);
}

/** Times a scheduled run broke the rules; used for the Rule Keeper streak. */
export function lastRuleBreak(zones: ZoneData[], rules: RulesConfig, parity: Parity, now: number): number | undefined {
  let last: number | undefined;
  for (const zd of zones) for (const r of zd.runs) {
    if (r.source !== "schedule" || r.start > now) continue;
    if (!checkRun(rules, parity, r.start, r.minutes).ok && (last === undefined || r.start > last)) last = r.start;
  }
  return last;
}
