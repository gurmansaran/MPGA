// A pretend sprinkler timer that follows the schedule in content/yard.yaml.
// Zones run one after another, in the order they're listed. It carries out
// every kind of command, so the whole flow can be tried before the school's
// real controller is known.

import type { YardConfig } from "../content.js";
import { roundId } from "../core/commands.js";
import type { UpcomingRun } from "../core/planner.js";
import { cycleStarts } from "../core/safety.js";
import { COMMAND_KINDS, type CommandSpec, type Run } from "../core/types.js";
import { HOUR, MIN, addDaysKey, clock, dateKey, dayOf, formatWhen, hhmm, keyToMs, listDays, type Day } from "../time.js";
import type { ControllerAdapter, SendResult } from "./controller.js";

export class MockController implements ControllerAdapter {
  readonly name: string;
  readonly capabilities = COMMAND_KINDS;
  private schedule: { days: Day[]; start: string }[];
  private skips = new Set<string>();
  private minutes = new Map<string, number>();   // timer minutes changed by a command
  private queued: UpcomingRun[] = [];            // waterings a person approved
  private pause?: { from: number; until: number };
  private manual = 0;

  constructor(private yard: YardConfig) {
    this.name = yard.controller.name;
    this.schedule = yard.controller.schedule.map((s) => ({ days: [...s.days], start: s.start }));
  }

  /** A copy of this timer with one zone's minutes changed (for the safety checks). */
  withMinutes(zoneId: string, minutes: number): MockController {
    const copy = new MockController(this.yard);
    copy.schedule = this.scheduleEntries;
    copy.minutes = new Map(this.minutes).set(zoneId, minutes);
    return copy;
  }

  timerMinutes(zoneId: string) {
    return this.minutes.get(zoneId) ?? this.yard.zones.find((z) => z.id === zoneId)?.minutes ?? 0;
  }

  upcoming(from: number, to: number): UpcomingRun[] {
    const out: UpcomingRun[] = this.queued.filter((u) => u.start >= from && u.start < to);
    for (let key = addDaysKey(dateKey(from), -1); keyToMs(key) < to; key = addDaysKey(key, 1)) {
      const day = dayOf(keyToMs(key, 12));
      for (const entry of this.schedule) {
        if (!entry.days.includes(day)) continue;
        const startMin = hhmm(entry.start);
        const programStart = keyToMs(key, Math.floor(startMin / 60), startMin % 60);
        let t = programStart;
        for (const zone of this.yard.zones) {
          const id = `${key}T${entry.start}:${zone.id}`;
          const minutes = this.timerMinutes(zone.id);
          const paused = !!this.pause && t >= this.pause.from && t < this.pause.until;
          if (t >= from && t < to) {
            out.push({ id, programStart, zoneId: zone.id, start: t, minutes, skipped: this.skips.has(id) || paused, source: "schedule", skipReason: this.skips.has(id) ? "skip" : paused ? "rain_delay" : undefined });
          }
          t += minutes * MIN;
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }

  setSkip(runIds: string[], skip: boolean) {
    for (const id of runIds) skip ? this.skips.add(id) : this.skips.delete(id);
  }

  send(spec: CommandSpec, at: number, commandId: string): SendResult {
    switch (spec.kind) {
      case "skip_run":
        this.setSkip(spec.runIds, true);
        return { ok: true };
      case "set_zone_minutes":
        this.minutes.set(spec.zoneId, spec.minutes);
        return { ok: true, note: `Timer program updated` };
      case "run_zone":
        cycleStarts(spec).forEach((start, k) => this.queued.push({
          id: roundId(commandId, k, spec.zoneId), programStart: spec.start, zoneId: spec.zoneId,
          start, minutes: spec.cycleMinutes, skipped: false, source: "manual",
        }));
        return { ok: true, note: spec.cycles > 1 ? `${spec.cycles} rounds queued` : "Queued" };
      case "rain_delay":
        this.pause = { from: at, until: at + spec.hours * HOUR };
        return { ok: true, note: `Paused until ${formatWhen(this.pause.until)}` };
      case "stop_all": {
        const cancelled = this.queued.filter((u) => u.start > at).length;
        this.queued = this.queued.filter((u) => u.start <= at);
        return { ok: true, note: cancelled ? `Cancelled ${cancelled} queued round(s)` : undefined };
      }
    }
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
