import { loadContent } from "../src/content.js";
import type { SensorStore } from "../src/sensors/store.js";
import { Weather } from "../src/weather.js";
import { World } from "../src/world.js";
import { fromLocal } from "../src/time.js";

export const content = loadContent();

/** A world on a fixed clock, offline, so every run of the tests sees the same yard. */
export function makeWorld(at = fromLocal(2026, 12, 15, 9, 0), store?: SensorStore) {
  let real = at;
  const weather = new Weather(36.72, -119.79, "/nonexistent-mpga-cache", true);
  const world = new World(content, { weather, store, clock: () => real });
  return { world, weather, now: () => real, tick: (ms: number) => { real += ms; } };
}
