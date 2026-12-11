// Data-quality checks on probe readings. Pure functions: they work out flags
// whenever the data is read, so changing a threshold here re-judges old data too.
//
//   range    reads 0 or 100: probe out of the soil (in air) or sitting in water
//   jump     fell 15+ points within 10 minutes: soil can't dry that fast, so the
//            probe was likely pulled out or knocked (a quick RISE is fine: that's
//            watering, rain or a pour)
//   stuck    exactly the same value for 3 days: in a Fresno December the soil dries
//            slowly, so a shorter window would flag healthy probes
//   lowbatt  battery under 1.25 V
//   clock    the gateway's clock is more than 5 minutes off the server's

import { DAY, HOUR, MIN, dateKey, keyToMs, addDaysKey } from "../time.js";

export const QUALITY = {
  jumpPoints: 15,
  jumpMinutes: 10,
  stuckHours: 72,
  stuckMinReadings: 20,
  lowBattery: 1.25,
  clockMinutes: 5,
  gapMinutes: 30,      // longer silences don't count when measuring the upload interval
};

export type FlagKind = "range" | "jump" | "stuck" | "lowbatt" | "clock";

export const FLAG_TEXT: Record<FlagKind, string> = {
  range: "reads 0 or 100: out of the soil, or in standing water?",
  jump: "dropped suddenly: was the probe pulled out or knocked?",
  stuck: "the same value for 3 days: is the probe still working?",
  lowbatt: "battery is low",
  clock: "the gateway's clock is off",
};

export interface Sample {
  t: number;                 // when the server received it
  m: number;
  battery?: number | null;
  gatewayAt?: number | null; // the gateway's own time stamp
}

/** Flags that only need the one reading. */
export function readingFlags(s: Sample): FlagKind[] {
  const out: FlagKind[] = [];
  if (s.m <= 0 || s.m >= 100) out.push("range");
  if (s.battery != null && s.battery < QUALITY.lowBattery) out.push("lowbatt");
  if (s.gatewayAt != null && Math.abs(s.t - s.gatewayAt) > QUALITY.clockMinutes * MIN) out.push("clock");
  return out;
}

/** Flags for every reading of one probe, oldest first. */
export function flagSeries(samples: Sample[]): FlagKind[][] {
  const flags = samples.map(readingFlags);

  // jump: the moment of the drop (not the readings that stay low afterwards),
  // compared with every earlier reading in the last 10 minutes.
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].m >= samples[i - 1].m) continue;
    for (let j = i - 1; j >= 0 && samples[i].t - samples[j].t <= QUALITY.jumpMinutes * MIN; j--) {
      if (samples[j].m - samples[i].m >= QUALITY.jumpPoints) { flags[i].push("jump"); break; }
    }
  }

  // stuck: a run of identical values lasting 3 days or more.
  for (let a = 0; a < samples.length;) {
    let b = a;
    while (b + 1 < samples.length && samples[b + 1].m === samples[a].m) b++;
    if (b - a + 1 >= QUALITY.stuckMinReadings && samples[b].t - samples[a].t >= QUALITY.stuckHours * HOUR) {
      for (let k = a; k <= b; k++) flags[k].push("stuck");
    }
    a = b + 1;
  }
  return flags;
}

/** The gateway's upload interval: the typical gap between posts, in ms. */
export function typicalInterval(times: number[]): number | undefined {
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const g = times[i] - times[i - 1];
    if (g > 0 && g <= QUALITY.gapMinutes * MIN) gaps.push(g);
  }
  if (gaps.length < 3) return undefined;
  gaps.sort((x, y) => x - y);
  return gaps[Math.floor(gaps.length / 2)];
}

/** Share of the expected readings that arrived between from and to (0 to 1). */
export function coverage(times: number[], intervalMs: number | undefined, from: number, to: number): number | null {
  if (!intervalMs || to <= from) return null;
  const expected = Math.max(1, Math.floor((to - from) / intervalMs));
  const got = times.filter((t) => t >= from && t < to).length;
  return Math.min(1, got / expected);
}

/** Coverage for each Fresno day from `fromKey` to `toKey`. Today counts up to `now`, and the first day starts at the first reading. */
export function dailyCoverage(times: number[], intervalMs: number | undefined, fromKey: string, toKey: string, now: number) {
  const out: { date: string; coverage: number | null; readings: number }[] = [];
  const first = times[0];
  for (let key = fromKey; key <= toKey; key = addDaysKey(key, 1)) {
    const start = Math.max(keyToMs(key), first ?? Infinity);
    const end = Math.min(keyToMs(addDaysKey(key, 1)), now);
    const readings = times.filter((t) => t >= keyToMs(key) && t < keyToMs(addDaysKey(key, 1))).length;
    out.push({ date: key, coverage: first === undefined || start >= end ? null : coverage(times, intervalMs, start, end), readings });
  }
  return out;
}

export type Every = "raw" | "5m" | "1h" | "1d";
export const EVERY_MS: Record<Exclude<Every, "raw">, number> = { "5m": 5 * MIN, "1h": HOUR, "1d": DAY };

export interface Bucket {
  t: number;
  min: number;
  max: number;
  mean: number;
  count: number;
  battery: number | null;
  flags: FlagKind[];
}

/** Group readings into 5-minute, hourly or daily (Fresno midnight to midnight) buckets. */
export function bucketize(samples: Sample[], flags: FlagKind[][], every: Exclude<Every, "raw">): Bucket[] {
  const startOf = every === "1d" ? (t: number) => keyToMs(dateKey(t)) : (t: number) => Math.floor(t / EVERY_MS[every]) * EVERY_MS[every];
  const out: Bucket[] = [];
  let cur: (Bucket & { sum: number; flagSet: Set<FlagKind> }) | undefined;
  samples.forEach((s, i) => {
    const t = startOf(s.t);
    if (!cur || cur.t !== t) {
      if (cur) out.push(finish(cur));
      cur = { t, min: s.m, max: s.m, mean: 0, count: 0, battery: null, flags: [], sum: 0, flagSet: new Set() };
    }
    cur.min = Math.min(cur.min, s.m);
    cur.max = Math.max(cur.max, s.m);
    cur.sum += s.m;
    cur.count++;
    if (s.battery != null) cur.battery = s.battery;
    for (const f of flags[i] ?? []) cur.flagSet.add(f);
  });
  if (cur) out.push(finish(cur));
  return out;
}

function finish(b: Bucket & { sum: number; flagSet: Set<FlagKind> }): Bucket {
  return { t: b.t, min: b.min, max: b.max, mean: Math.round((b.sum / b.count) * 10) / 10, count: b.count, battery: b.battery, flags: [...b.flagSet] };
}
