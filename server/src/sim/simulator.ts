// A pretend yard. It stands in for the WH51 probes until they arrive, and for
// the zones that won't have a probe on demo day. Every 5 minutes it dries the
// soil (more by day than by night), soaks in sprinkler water and rain, drains
// soil that's wetter than "full", and reads the result with a little noise.

import type { PlantsConfig, ZoneConfig } from "../content.js";
import type { Run, WeatherDay } from "../core/types.js";
import { MIN, minuteOfDay } from "../time.js";

export const STEP_MIN = 5;
const STEPS_PER_DAY = (24 * 60) / STEP_MIN;

// Share of a day's drying that happens in each 5-minute step: a sine curve from 6 am to 6 pm.
const sun = (mod: number) => Math.max(0, Math.sin((Math.PI * (mod - 360)) / 720));
const SUN_TOTAL = Array.from({ length: STEPS_PER_DAY }, (_, i) => sun(i * STEP_MIN)).reduce((a, b) => a + b, 0);

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimZone {
  id: string;
  m: number;            // true moisture, %
  pending: number;      // water on the surface, still soaking in (moisture points)
  battery: number;      // volts
  brokenHead: boolean;  // delivers a tenth of the water
  poorDrainage: boolean;
  full: number;         // the soil's real "full" level
  ptsPerInch: number;
  kc: number;
  inchesPerMin: number;
}

export class Simulator {
  private zones = new Map<string, SimZone>();
  private rand: () => number;

  constructor(zones: ZoneConfig[], plants: PlantsConfig, seed = 15) {
    this.rand = mulberry32(seed);
    for (const z of zones) {
      const plant = plants.plants[z.plant];
      this.zones.set(z.id, {
        id: z.id,
        m: z.sim?.start ?? plants.soils[z.soil].full - plant.allowance / 2,
        pending: 0,
        battery: z.sim?.battery ?? 1.45 + this.rand() * 0.08,
        brokenHead: z.sim?.broken_head ?? false,
        poorDrainage: z.sim?.poor_drainage ?? false,
        full: plants.soils[z.soil].full,
        ptsPerInch: 100 / plant.root_inches,
        kc: plant.kc,
        inchesPerMin: plants.sprinklers[z.sprinkler].inches_per_hour / 60,
      });
    }
  }

  private gauss() {
    const u = 1 - this.rand(), v = this.rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Advance one 5-minute step ending at t. Returns each zone's sensor reading. */
  step(t: number, weather: WeatherDay, runs: Run[]): Map<string, { m: number; battery: number }> {
    const out = new Map<string, { m: number; battery: number }>();
    const mod = minuteOfDay(t);
    const stepStart = t - STEP_MIN * MIN;
    for (const z of this.zones.values()) {
      // Sprinkler water during this step.
      for (const run of runs) {
        if (run.zoneId !== z.id) continue;
        const overlap = Math.min(t, run.start + run.minutes * MIN) - Math.max(stepStart, run.start);
        if (overlap <= 0) continue;
        z.pending += (overlap / MIN) * z.inchesPerMin * z.ptsPerInch * 0.9 * (z.brokenHead ? 0.1 : 1);
      }
      // Rain falls between noon and midnight on a rainy day.
      if (weather.rainIn > 0 && mod >= 12 * 60) z.pending += (weather.rainIn * z.ptsPerInch * 0.8) / (STEPS_PER_DAY / 2);
      // A quarter of the surface water soaks in each step.
      const soak = z.pending * 0.25;
      z.pending -= soak;
      z.m += soak;
      // Plants and sun dry it out.
      z.m -= (z.ptsPerInch * z.kc * weather.et0In * sun(mod)) / SUN_TOTAL;
      // Water above "full" drains away: in hours normally, over days in poorly drained soil.
      if (z.m > z.full) z.m -= (z.m - z.full) * (1 - Math.exp(-STEP_MIN / (z.poorDrainage ? 240 * 60 : 6 * 60)));
      z.m = Math.max(2, Math.min(60, z.m));
      out.set(z.id, { m: Math.max(0, Math.min(100, Math.round(z.m + this.gauss() * 0.3))), battery: Math.round(z.battery * 100) / 100 });
    }
    return out;
  }

  fixHead(zoneId: string) { const z = this.zones.get(zoneId); if (z) z.brokenHead = false; }
  breakHead(zoneId: string) { const z = this.zones.get(zoneId); if (z) z.brokenHead = true; }
  replaceBattery(zoneId: string) { const z = this.zones.get(zoneId); if (z) z.battery = 1.55; }
  isBroken(zoneId: string) { return this.zones.get(zoneId)?.brokenHead ?? false; }
}
