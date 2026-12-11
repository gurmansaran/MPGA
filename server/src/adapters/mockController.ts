// A pretend sprinkler timer that follows the schedule in content/yard.yaml.
// Zones run one after another, in the order they're listed.

import type { YardConfig } from "../content.js";
import type { UpcomingRun } from "../core/planner.js";
import type { Run } from "../core/types.js";
import { MIN, addDaysKey, clock, dateKey, dayOf, hhmm, keyToMs, listDays, type Day } from "../time.js";
import type { ControllerAdapter } from "./controller.js";

export class MockController implements ControllerAdapter {
  readonly name: string;
  private schedule: { days: Day[]; start: string }[];
  private skips = new Set<string>();
  private manual = 0;

  constructor(private yard: YardConfig) {
    this.name = yard.controller.name;
    this.schedule = yard.controller.schedule.map((s) => ({ days: [...s.days], start: s.start }));
  }

  upcoming(from: number, to: number): UpcomingRun[] {
    const out: UpcomingRun[] = [];
    for (let key = addDaysKey(dateKey(from), -1); keyToMs(key) < to; key = addDaysKey(key, 1)) {
      const day = dayOf(keyToMs(key, 12));
      for (const entry of this.schedule) {
        if (!entry.days.includes(day)) continue;
        const startMin = hhmm(entry.start);
        const programStart = keyToMs(key, Math.floor(startMin / 60), startMin % 60);
        let t = programStart;
        for (const zone of this.yard.zones) {
          const id = `${key}T${entry.start}:${zone.id}`;
          if (t >= from && t < to) out.push({ id, programStart, zoneId: zone.id, start: t, minutes: zone.minutes, skipped: this.skips.has(id) });
          t += zone.minutes * MIN;
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }

  setSkip(runIds: string[], skip: boolean) {
    for (const id of runIds) skip ? this.skips.add(id) : this.skips.delete(id);
  }

  runZone(zoneId: string, minutes: number, at: number): Run {
    return { id: `manual-${++this.manual}:${zoneId}`, zoneId, start: at, minutes, source: "manual" };
  }

  /** Keep only the days in `allowed` (used when the crew fixes the timer). Returns the days removed. */
  keepDays(allowed: Day[]): Day[] {
    const removed = new Set<Day>();
    for (const entry of this.schedule) {
      for (const d of entry.days) if (!allowed.includes(d)) removed.add(d);
      entry.days = entry.days.filter((d) => allowed.includes(d));
    }
    this.schedule = this.schedule.filter((e) => e.days.length);
    return [...removed];
  }

  describeSchedule(): string {
    if (!this.schedule.length) return "No runs scheduled";
    return this.schedule.map((s) => `${listDays(s.days)} at ${clock(s.start)}`).join("; ");
  }

  get scheduleEntries() { return this.schedule.map((s) => ({ ...s, days: [...s.days] })); }
}
