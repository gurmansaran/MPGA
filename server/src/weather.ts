// Weather from the US National Weather Service (api.weather.gov, free, no key).
// Rain and temperatures come from NWS; evaporation (ET0) is worked out from the
// temperatures with the Hargreaves formula. If NWS can't be reached, MPGA uses
// the last saved forecast, then Fresno's monthly averages.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { WeatherDay } from "./core/types.js";
import { HOUR, addDaysKey, dateKey, keyToMs } from "./time.js";

/** Average reference ET for Fresno, inches per day, January to December. */
export const NORMAL_ET0 = [0.05, 0.08, 0.12, 0.17, 0.22, 0.26, 0.28, 0.25, 0.19, 0.13, 0.07, 0.05];

export const normalDay = (key: string): WeatherDay => ({
  date: key, rainIn: 0, et0In: NORMAL_ET0[+key.slice(5, 7) - 1], source: "normal",
});

/** ISO 8601 duration such as PT6H or P1DT12H, in ms. */
function duration(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso);
  if (!m) return HOUR;
  return ((+(m[1] ?? 0)) * 24 + +(m[2] ?? 0)) * HOUR + +(m[3] ?? 0) * 60_000;
}

interface Series { values: { validTime: string; value: number | null }[] }
const intervals = (s: Series | undefined) => (s?.values ?? []).flatMap((v) => {
  if (v.value === null) return [];
  const [start, dur] = v.validTime.split("/");
  const a = Date.parse(start);
  return [{ a, b: a + duration(dur), value: v.value }];
});

/** Hargreaves reference ET (inches/day) from daily max/min temperature (°C). */
export function hargreaves(latDeg: number, key: string, tMaxC: number, tMinC: number): number {
  const doy = Math.floor((keyToMs(key, 12) - keyToMs(`${key.slice(0, 4)}-01-01`, 12)) / (24 * HOUR)) + 1;
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  const ws = Math.acos(-Math.tan(phi) * Math.tan(delta));
  const ra = ((24 * 60) / Math.PI) * 0.082 * dr * (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));
  const mm = 0.0023 * ((tMaxC + tMinC) / 2 + 17.8) * Math.sqrt(Math.max(0, tMaxC - tMinC)) * ra * 0.408;
  return Math.round((mm / 25.4) * 1000) / 1000;
}

/** Turns an NWS gridpoint response into one record per local (Fresno) day. */
export function daysFromGrid(grid: any, latDeg: number): WeatherDay[] {
  const p = grid?.properties ?? {};
  const byDay = new Map<string, { rainMm: number; pop: number; tMax?: number; tMin?: number }>();
  const get = (k: string) => { let d = byDay.get(k); if (!d) byDay.set(k, (d = { rainMm: 0, pop: 0 })); return d; };

  for (const { a, b, value } of intervals(p.quantitativePrecipitation)) {
    for (let t = a; t < b; t += HOUR) get(dateKey(t)).rainMm += value * (Math.min(HOUR, b - t) / (b - a));
  }
  for (const { a, b, value } of intervals(p.probabilityOfPrecipitation)) {
    for (let t = a; t < b; t += HOUR) { const d = get(dateKey(t)); d.pop = Math.max(d.pop, value); }
  }
  for (const { a, b, value } of intervals(p.maxTemperature)) get(dateKey((a + b) / 2)).tMax = value;
  for (const { a, b, value } of intervals(p.minTemperature)) get(dateKey((a + b) / 2)).tMin = value;

  const cToF = (c: number) => Math.round(c * 1.8 + 32);
  return [...byDay.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([date, d]) => ({
    date,
    rainIn: Math.round((d.rainMm / 25.4) * 100) / 100,
    rainChance: Math.round(d.pop),
    et0In: d.tMax !== undefined && d.tMin !== undefined ? hargreaves(latDeg, date, d.tMax, d.tMin) : normalDay(date).et0In,
    tMaxF: d.tMax !== undefined ? cToF(d.tMax) : undefined,
    tMinF: d.tMin !== undefined ? cToF(d.tMin) : undefined,
    source: "forecast" as const,
  }));
}

const UA = "MPGA-school-demo/0.1 (student irrigation project)";

export class Weather {
  private forecast: WeatherDay[] = [];
  private overrides = new Map<string, Partial<WeatherDay>>();
  status: { source: "nws" | "saved" | "normals"; fetchedAt?: number; error?: string } = { source: "normals" };

  constructor(private lat: number, private lon: number, private cacheDir: string, private offline = false) {
    try {
      const saved = JSON.parse(readFileSync(this.cacheFile, "utf8"));
      this.forecast = saved.days;
      this.status = { source: "saved", fetchedAt: saved.fetchedAt };
    } catch { /* no saved forecast yet */ }
  }

  private get cacheFile() { return path.join(this.cacheDir, "nws-forecast.json"); }

  async refresh(): Promise<void> {
    if (this.offline) return;
    try {
      const headers = { "User-Agent": UA, Accept: "application/geo+json" };
      const point = await fetch(`https://api.weather.gov/points/${this.lat.toFixed(4)},${this.lon.toFixed(4)}`, { headers, signal: AbortSignal.timeout(15_000) });
      if (!point.ok) throw new Error(`NWS points: HTTP ${point.status}`);
      const gridUrl = (await point.json()).properties.forecastGridData;
      const grid = await fetch(gridUrl, { headers, signal: AbortSignal.timeout(20_000) });
      if (!grid.ok) throw new Error(`NWS grid: HTTP ${grid.status}`);
      this.forecast = daysFromGrid(await grid.json(), this.lat);
      const fetchedAt = Date.now();
      this.status = { source: "nws", fetchedAt };
      mkdirSync(this.cacheDir, { recursive: true });
      writeFileSync(this.cacheFile, JSON.stringify({ fetchedAt, days: this.forecast }));
    } catch (e) {
      this.status = { ...this.status, error: (e as Error).message };
    }
  }

  /** Weather for one local day: demo override, then forecast, then the monthly normal. */
  day(key: string): WeatherDay {
    const base = this.forecast.find((d) => d.date === key) ?? normalDay(key);
    const o = this.overrides.get(key);
    return o ? { ...base, ...o, source: "demo" } : base;
  }

  days(fromKey: string, n: number): WeatherDay[] {
    return Array.from({ length: n }, (_, i) => this.day(addDaysKey(fromKey, i)));
  }

  override(key: string, w: Partial<WeatherDay> | null) {
    if (w) this.overrides.set(key, w); else this.overrides.delete(key);
  }

  clearOverrides() { this.overrides.clear(); }
}

