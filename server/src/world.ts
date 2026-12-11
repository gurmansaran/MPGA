// The running yard: sensor history, runs, quests and XP, kept in memory.
// The simulator and mock timer feed it until real hardware takes over a zone.
// Real probe readings also live in the sensor store (SQLite), so a restart
// loads them back; everything else here starts fresh with each run.

import { MockController } from "./adapters/mockController.js";
import { describeCommand, sendTimeOf, verify } from "./core/commands.js";
import { preferredStart, recommend } from "./core/recommend.js";
import { SAFETY, checkCommand, type SafetyContext } from "./core/safety.js";
import type { GatewayPost } from "./adapters/ecowitt.js";
import type { Content, ZoneConfig } from "./content.js";
import { detect, lastRuleBreak, type ZoneData } from "./core/detectors.js";
import { game, type LedgerEvent } from "./core/game.js";
import type { UpcomingRun } from "./core/planner.js";
import { parityOf, seasonAt, todayRules, type Parity } from "./core/rules.js";
import type { Command, CommandSpec, CommandStatus, Insight, InsightType, Proposal, Reading, Run, WeatherDay } from "./core/types.js";
import { cycleAndSoak, expectedRise, runResponse, statusOf, zoneParams, medianBetween } from "./core/zoneModel.js";
import { STEP_MIN, Simulator } from "./sim/simulator.js";
import { currentSpan, probeSpans, spanAt, spansForZone, type ProbeSpan } from "./sensors/probes.js";
import { QUALITY, coverage, flagSeries, typicalInterval, type FlagKind } from "./sensors/quality.js";
import type { SensorStore } from "./sensors/store.js";
import { DAY, HOUR, MIN, addDaysKey, dateKey, formatDay, formatWhen, keyToMs, possessive } from "./time.js";
import { normalDay, type Weather } from "./weather.js";

export interface ZoneState {
  readings: Reading[];
  runs: Run[];
  source: "sim" | "live";
  lastPostReal?: number;
  battery?: number;
  calibratedFull?: number;
}

export interface Quest {
  id: string;
  type: InsightType;
  zoneId?: string;
  title: string;
  xp: number;
  verifyBonus?: number;
  steps: string[];
  status: "open" | "done" | "verified";
  active: boolean;
  createdAt: number;
  doneAt?: number;
  verifiedAt?: number;
}

export interface WorldOptions {
  weather: Weather;
  store?: SensorStore;    // real readings and calibrations; without it, nothing is saved
  clock?: () => number;   // wall-clock time, for tests
  historyDays?: number;
  seed?: number;
}

const STEP = STEP_MIN * MIN;

function dayTicks(from: number, to: number) {
  const out: { t: number; label: string }[] = [];
  for (let key = addDaysKey(dateKey(from), 1); keyToMs(key) <= to; key = addDaysKey(key, 1)) {
    out.push({ t: keyToMs(key), label: formatDay(keyToMs(key, 12)).split(", ")[1] });
  }
  return out;
}

export class World {
  readonly parity: Parity;
  readonly controller: MockController;
  readonly sim: Simulator;
  readonly weather: Weather;
  readonly historyStart: number;
  offset = 0;
  zones = new Map<string, ZoneState>();
  pastWeather = new Map<string, WeatherDay>();
  skipped: { id: string; zoneId: string; start: number; minutes: number; gallons: number }[] = [];
  trimmed: { zoneId: string; start: number; gallons: number }[] = [];   // water saved by shorter timer runs
  commands: Command[] = [];
  private commandSeq = 0;
  events: LedgerEvent[] = [];
  quests = new Map<string, Quest>();
  declined = new Set<string>();
  asked = new Map<string, Proposal>();
  log: { t: number; text: string }[] = [];
  gateway: { lastPostReal?: number; stationtype?: string; channels: Record<number, { m: number; battery?: number }>; unmapped: number[] } = { channels: {}, unmapped: [] };
  readonly spans: ProbeSpan[];
  readonly store?: SensorStore;
  private t: number;
  private clock: () => number;

  constructor(readonly content: Content, opts: WorldOptions) {
    this.clock = opts.clock ?? Date.now;
    this.weather = opts.weather;
    this.store = opts.store;
    this.spans = probeSpans(content.probes);
    this.parity = parityOf(content.yard.address.number);
    this.controller = new MockController(content.yard);
    this.sim = new Simulator(content.yard.zones, content.plants, opts.seed ?? 15);
    for (const z of content.yard.zones) this.zones.set(z.id, { readings: [], runs: [], source: "sim" });
    this.loadSaved();
    const now = this.now();
    this.t = Math.floor((now - (opts.historyDays ?? 14) * DAY) / STEP) * STEP;
    this.historyStart = this.t;
    this.makePastWeather(opts.seed ?? 15);
    this.advance(now);
  }

  realNow() { return this.clock(); }
  now() { return this.clock() + this.offset; }
  zoneConfig(id: string): ZoneConfig | undefined { return this.content.yard.zones.find((z) => z.id === id); }

  /** Made-up but typical December weather for the simulated history, with one storm. */
  private makePastWeather(seed: number) {
    let s = seed;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const today = dateKey(this.now());
    for (let key = dateKey(this.historyStart); key < today; key = addDaysKey(key, 1)) {
      this.pastWeather.set(key, { ...normalDay(key), et0In: Math.round(normalDay(key).et0In * (0.85 + rand() * 0.3) * 1000) / 1000, source: "sim" });
    }
    // The storm lands the day before a scheduled run, so the history shows the timer ignoring rain.
    const programs = [...new Set(this.controller.upcoming(this.historyStart + 3 * DAY, this.now() - 5 * DAY).map((u) => dateKey(u.programStart)))];
    const stormDay = programs.length ? addDaysKey(programs[0], -1) : undefined;
    const w = stormDay && this.pastWeather.get(stormDay);
    if (w) this.pastWeather.set(stormDay, { ...w, rainIn: 0.35, et0In: 0.02 });
  }

  /** Real readings and calibrations from the store: a zone whose probe has data starts live. */
  private loadSaved() {
    const store = this.store;
    if (!store) return;
    const real = this.realNow();
    for (const zone of this.content.yard.zones) {
      if (!currentSpan(this.spans, zone.id, real)) continue;
      const rows = spansForZone(this.spans, zone.id)
        .flatMap((s) => store.readings({ channel: s.channel, from: Math.max(s.from, real - 35 * DAY), to: Math.min(s.to, real + 1) }))
        .sort((a, b) => a.receivedAt - b.receivedAt);
      if (!rows.length) continue;
      const zs = this.zones.get(zone.id)!;
      zs.source = "live";
      zs.readings = rows.map((r) => ({ t: r.receivedAt, m: r.m, batt: r.battery ?? undefined }));
      zs.lastPostReal = rows[rows.length - 1].receivedAt;
      zs.battery = [...rows].reverse().find((r) => r.battery !== null)?.battery ?? undefined;
    }
    for (const [zoneId, full] of store.calibrations()) {
      const zs = this.zones.get(zoneId);
      if (zs) zs.calibratedFull = full;
    }
    const gw = store.gateways()[0];
    if (gw) {
      this.gateway.lastPostReal = gw.lastSeen;
      this.gateway.stationtype = gw.stationtype ?? gw.model ?? undefined;
    }
    for (const r of store.latestByChannel()) this.gateway.channels[r.channel] = { m: r.m, battery: r.battery ?? undefined };
  }

  /** The channel of the probe in this zone right now, if any. */
  channelOf(zoneId: string) { return currentSpan(this.spans, zoneId, this.realNow())?.channel; }

  weatherFor(key: string): WeatherDay { return this.pastWeather.get(key) ?? this.weather.day(key); }

  /** Run the yard forward to `to`: start or skip timer runs, then step the simulator. */
  advance(to = this.now()) {
    while (this.t + STEP <= to) {
      const t = this.t + STEP;
      const prevKey = dateKey(this.t);
      if (dateKey(t) !== prevKey && !this.pastWeather.has(prevKey)) this.pastWeather.set(prevKey, this.weather.day(prevKey));

      // Approved waterings go to the controller at their start time, after a fresh safety check.
      for (const cmd of this.commands) if (cmd.status === "scheduled" && cmd.sendAt <= t) this.dispatch(cmd, t);
      for (const u of this.controller.upcoming(this.t + 1, t + 1)) this.startOrSkip(u);

      const active: Run[] = [];
      for (const zs of this.zones.values()) {
        for (let i = zs.runs.length - 1; i >= 0 && i >= zs.runs.length - 4; i--) {
          const r = zs.runs[i];
          if (r.start < t && r.start + r.minutes * MIN > t - STEP) active.push(r);
        }
      }
      const readings = this.sim.step(t, this.weatherFor(dateKey(t - 1)), active);
      for (const [id, r] of readings) {
        const zs = this.zones.get(id)!;
        if (zs.source !== "sim") continue;
        zs.readings.push({ t, m: r.m, batt: r.battery });
        zs.battery = r.battery;
      }
      this.t = t;
    }
    const keep = to - 35 * DAY;
    for (const zs of this.zones.values()) if (zs.readings.length && zs.readings[0].t < keep) zs.readings = zs.readings.filter((r) => r.t >= keep);
  }

  private startOrSkip(u: UpcomingRun) {
    const zone = this.zoneConfig(u.zoneId)!;
    if (u.skipped) {
      const gallons = Math.round(u.minutes * zone.flow_gpm);
      this.skipped.push({ id: u.id, zoneId: u.zoneId, start: u.start, minutes: u.minutes, gallons });
      this.note(u.start, `Skipped ${zone.name} (${gallons} gal saved)`);
    } else {
      const source = u.source ?? "schedule";
      this.zones.get(u.zoneId)!.runs.push({ id: u.id, zoneId: u.zoneId, start: u.start, minutes: u.minutes, source });
      this.note(u.start, `${source === "manual" ? "Watered (approved)" : "Ran"} ${zone.name} for ${u.minutes} min`);
      if (source === "schedule" && u.minutes < zone.minutes) {
        this.trimmed.push({ zoneId: u.zoneId, start: u.start, gallons: Math.round((zone.minutes - u.minutes) * zone.flow_gpm) });
      }
    }
  }

  private note(t: number, text: string) {
    this.log.push({ t, text });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
  }

  // ---- inputs from the outside world -------------------------------------------------

  /** A post from the Ecowitt gateway, already parsed (and saved, when there's a store).
   *  Zones whose probe reports switch to live data. */
  ingest(post: GatewayPost) {
    this.advance();
    const now = this.now(), real = this.realNow();
    this.gateway.lastPostReal = real;
    this.gateway.stationtype = post.stationtype ?? post.model;
    this.gateway.unmapped = [];
    const updated: string[] = [];
    for (const [ch, r] of post.channels) {
      this.gateway.channels[ch] = r;
      const zoneId = spanAt(this.spans, ch, real)?.zone;
      const zone = zoneId ? this.zoneConfig(zoneId) : undefined;
      if (!zone) { this.gateway.unmapped.push(ch); continue; }
      const zs = this.zones.get(zone.id)!;
      if (zs.source !== "live") {
        // Don't mix pretend and real numbers in one chart: real data starts fresh.
        zs.source = "live";
        zs.readings = [];
        this.note(now, `${zone.name} is now live from sensor channel ${ch}`);
      }
      zs.readings.push({ t: now, m: r.m, batt: r.battery });
      zs.lastPostReal = real;
      if (r.battery !== undefined) zs.battery = r.battery;
      updated.push(zone.id);
    }
    return { updated, unmapped: this.gateway.unmapped };
  }

  // ---- what people do in the app ------------------------------------------------------

  fastForward(hours: number) {
    this.offset += hours * HOUR;
    this.advance();
    this.note(this.now(), `Jumped ahead ${hours} hours (demo)`);
  }

  testRun(zoneId: string, minutes?: number) {
    const zone = this.zoneConfig(zoneId);
    if (!zone) throw new Error(`No zone "${zoneId}"`);
    this.advance();
    const run = this.controller.runZone(zoneId, minutes ?? zone.minutes, this.now());
    this.zones.get(zoneId)!.runs.push(run);
    this.note(run.start, `Test run: ${zone.name} for ${run.minutes} min`);
    return run;
  }

  calibrate(zoneId: string, full?: number) {
    const zs = this.zones.get(zoneId);
    if (!zs) throw new Error(`No zone "${zoneId}"`);
    const value = full ?? zs.readings[zs.readings.length - 1]?.m;
    if (value === undefined) throw new Error("No reading yet to calibrate with");
    zs.calibratedFull = Math.round(value);
    this.store?.setCalibration(zoneId, zs.calibratedFull, this.realNow());
    return zs.calibratedFull;
  }

  /** A person approved a recommendation: send its command (now, or at its start time). */
  approve(p: Proposal): Command {
    if (!p.command) throw new Error("That suggestion is advice only: there's nothing to approve.");
    this.advance();
    const xp = this.content.badges.xp.approve_skip;
    const what = p.kind === "skip" ? `skip ${formatWhen(p.runStart)} (${p.gallons} gal)` : describeCommand(p.command, (id) => this.zoneConfig(id)?.name ?? id);
    this.events.push({ t: this.now(), kind: "approve", xp, reason: p.reason, text: `Approved: ${what}` });
    this.asked.delete(p.id);
    return this.submit(p.command, p.id);
  }

  /** A command a person asked for directly in the app (stop everything, pause for rain). */
  command(spec: CommandSpec): Command {
    if (spec.kind !== "stop_all" && spec.kind !== "rain_delay") throw new Error("Only 'stop all' and 'pause' can be sent directly; other changes start as suggestions.");
    this.advance();
    return this.submit(spec);
  }

  private submit(spec: CommandSpec, proposalId?: string): Command {
    const now = this.now();
    const cmd: Command = {
      id: `cmd-${this.realNow().toString(36)}-${++this.commandSeq}`,
      spec, proposalId, text: describeCommand(spec, (id) => this.zoneConfig(id)?.name ?? id),
      approvedAt: now, sendAt: Math.max(now, sendTimeOf(spec, now)), status: "scheduled", history: [],
    };
    this.commands.push(cmd);
    this.setStatus(cmd, "scheduled", cmd.sendAt > now ? `Goes to the timer at ${formatWhen(cmd.sendAt)}` : undefined, now);
    this.note(now, `Approved: ${cmd.text}`);
    if (cmd.sendAt <= now) this.dispatch(cmd, now);
    return cmd;
  }

  /** Cancel an approved command that's still waiting for its time. */
  cancel(id: string): Command {
    const cmd = this.commands.find((c) => c.id === id);
    if (!cmd) throw new Error("No such command");
    if (cmd.status !== "scheduled") throw new Error("Only a command that's still waiting can be cancelled.");
    this.setStatus(cmd, "cancelled", "Cancelled in the app", this.now());
    this.note(this.now(), `Cancelled: ${cmd.text}`);
    return cmd;
  }

  private setStatus(cmd: Command, status: CommandStatus, note: string | undefined, t: number) {
    cmd.status = status;
    cmd.note = note;
    cmd.history.push({ t, status, note });
    this.store?.saveCommand(cmd);
  }

  /** Safety check, then hand the command to the controller. */
  private dispatch(cmd: Command, t: number) {
    const verdict = checkCommand(cmd.spec, this.safetyContext(t));
    if (!verdict.ok) {
      this.setStatus(cmd, "blocked", verdict.reason, t);
      this.note(t, `Blocked: ${cmd.text}. ${verdict.reason}`);
      return;
    }
    const sent = this.controller.send(cmd.spec, t, cmd.id);
    if (!sent.ok) {
      this.setStatus(cmd, "failed", sent.error, t);
      this.note(t, `The timer refused: ${cmd.text}. ${sent.error}`);
      return;
    }
    if (cmd.spec.kind === "stop_all") {
      // The valves close: runs in progress end now.
      for (const zs of this.zones.values()) {
        for (const r of zs.runs) if (r.start <= t && r.start + r.minutes * MIN > t) r.minutes = Math.round(((t - r.start) / MIN) * 10) / 10;
      }
    }
    this.setStatus(cmd, "sent", sent.note, t);
    this.note(t, `Sent to the timer: ${cmd.text}`);
  }

  /** Check sent commands against what the sensors and the timer's log show. */
  private verifyCommands(zd: ZoneData[]) {
    const now = this.now();
    for (const cmd of this.commands) {
      if (cmd.status !== "sent") continue;
      const sentAt = cmd.history.find((h) => h.status === "sent")!.t;
      const v = verify(cmd, now, zd, sentAt);
      if (v) this.setStatus(cmd, v.status, v.note, now);
    }
  }

  /** Everything the safety checks need, as things stand at time t. */
  safetyContext(t = this.now(), zd = this.zoneData()): SafetyContext {
    const upcoming = this.controller.upcoming(t - DAY, t + 14 * DAY);
    return {
      now: t, rules: this.content.rules, parity: this.parity, zones: zd,
      controllerName: this.controller.name, capabilities: this.controller.capabilities, upcoming,
      minutesOnDay: (zoneId, day) => {
        const ran = this.zones.get(zoneId)?.runs.filter((r) => dateKey(r.start) === day && r.start <= t).reduce((s, r) => s + r.minutes, 0) ?? 0;
        const coming = upcoming.filter((u) => u.zoneId === zoneId && !u.skipped && u.start > t && dateKey(u.start) === day).reduce((s, u) => s + u.minutes, 0);
        return ran + coming;
      },
      programWith: (zoneId, minutes) => this.controller.withMinutes(zoneId, minutes).upcoming(t - DAY, t + 14 * DAY),
      forecast: this.weather.days(dateKey(t), 9),
    };
  }

  decline(id: string) { this.declined.add(id); this.asked.delete(id); }

  questDone(id: string) {
    const q = this.quests.get(id);
    if (!q) throw new Error(`No quest "${id}"`);
    if (q.status !== "open") return q;
    q.status = "done";
    q.doneAt = this.now();
    this.events.push({ t: q.doneAt, kind: "quest", xp: q.xp, questType: q.type, text: `Quest done: ${q.title}` });
    // In the simulator, finishing the quest is the real-world fix.
    const zs = q.zoneId ? this.zones.get(q.zoneId) : undefined;
    if (q.type === "F1" && q.zoneId && zs?.source === "sim") this.sim.fixHead(q.zoneId);
    if (q.type === "D2" && q.zoneId && zs?.source === "sim") this.sim.replaceBattery(q.zoneId);
    if (q.type === "R1") {
      const season = seasonAt(this.content.rules, this.now());
      const removed = this.controller.keepDays(season.days[this.parity]);
      if (removed.length) this.note(this.now(), `Timer fixed: removed ${removed.join(", ")} from the schedule`);
    }
    return q;
  }

  /** Called by the "Ask" chat: a change that still needs a person to approve it.
   *  Returns the proposal, or why it can't be proposed. */
  propose(req: { action: "skip" | "water" | "pause"; zoneId?: string; minutes?: number; hours?: number }): Proposal | string {
    this.advance();
    const now = this.now();
    const zone = req.zoneId ? this.zoneConfig(req.zoneId) : undefined;
    if (req.action !== "pause" && !zone) return `There's no zone called "${req.zoneId}". Zone ids: ${this.content.yard.zones.map((z) => z.id).join(", ")}`;
    const ctx = this.safetyContext(now);
    let p: Proposal;

    if (req.action === "skip") {
      const next = ctx.upcoming.find((u) => u.zoneId === zone!.id && !u.skipped && u.start > now);
      if (!next) return `${zone!.name} has no run in the next two weeks.`;
      p = {
        id: `ask:${next.id}`, kind: "skip", reason: "asked", zoneIds: [zone!.id], runIds: [next.id],
        runStart: next.start, minutes: next.minutes, gallons: Math.round(next.minutes * zone!.flow_gpm),
        text: `Skip ${zone!.name} on ${formatWhen(next.start)} (suggested in chat).`,
        command: { kind: "skip_run", runIds: [next.id], zoneIds: [zone!.id], start: next.start, minutes: next.minutes },
        expires: next.start,
      };
    } else if (req.action === "water") {
      const zd = ctx.zones.find((z) => z.zone.id === zone!.id)!;
      const last = zd.readings[zd.readings.length - 1];
      const wanted = req.minutes ?? (last ? Math.ceil((zd.params.full - last.m) / zd.params.responsePerMin) : zone!.minutes);
      const total = Math.max(1, Math.min(zd.params.maxMinutes, Math.round(wanted)));
      const cycles = cycleAndSoak(zd.params, total, SAFETY.maxCycles);
      const span = cycles.count * cycles.minutes + (cycles.count - 1) * cycles.soakMinutes;
      const start = preferredStart({ rules: this.content.rules, parity: this.parity }, now + 15 * MIN, span);
      if (start === null) return "There's no allowed watering time in the next two weeks.";
      const command: CommandSpec = { kind: "run_zone", zoneId: zone!.id, start, cycles: cycles.count, cycleMinutes: cycles.minutes, soakMinutes: cycles.soakMinutes };
      const v = checkCommand(command, ctx);
      if (!v.ok) return `MPGA's safety checks won't allow that: ${v.reason}`;
      const minutes = cycles.count * cycles.minutes;
      p = {
        id: `ask-water:${zone!.id}:${start}`, kind: "water", reason: "asked", zoneIds: [zone!.id], runIds: [],
        runStart: start, minutes, gallons: -Math.round(minutes * zone!.flow_gpm),
        text: `Water ${zone!.name} for ${minutes} minutes on ${formatWhen(start)}${cycles.count > 1 ? ` in ${cycles.count} rounds with ${cycles.soakMinutes}-minute soaks` : ""} (suggested in chat).`,
        command, cycles: { count: cycles.count, minutes: cycles.minutes, soakMinutes: cycles.soakMinutes }, expires: start,
      };
    } else {
      const hours = Math.round(req.hours ?? 48);
      const command: CommandSpec = { kind: "rain_delay", hours };
      const v = checkCommand(command, ctx);
      if (!v.ok) return `MPGA's safety checks won't allow that: ${v.reason}`;
      const missed = ctx.upcoming.filter((u) => u.source !== "manual" && !u.skipped && u.start > now && u.start < now + hours * HOUR);
      p = {
        id: `ask-pause:${hours}`, kind: "delay", reason: "asked", zoneIds: [...new Set(missed.map((u) => u.zoneId))], runIds: missed.map((u) => u.id),
        runStart: now, minutes: missed.reduce((s, u) => s + u.minutes, 0),
        gallons: Math.round(missed.reduce((s, u) => s + u.minutes * (this.zoneConfig(u.zoneId)?.flow_gpm ?? 0), 0)),
        text: `Pause the timer for ${hours} hours, which skips ${missed.length ? `${missed.length} run(s)` : "no runs"} (suggested in chat).`,
        command, expires: now + HOUR,
      };
    }
    this.asked.set(p.id, p);
    this.declined.delete(p.id);
    return p;
  }

  // ---- derived state ------------------------------------------------------------------

  zoneData(): ZoneData[] {
    return this.content.yard.zones.map((zone) => {
      const zs = this.zones.get(zone.id)!;
      return {
        zone, params: zoneParams(zone, this.content.plants, zs.calibratedFull),
        readings: zs.readings, runs: zs.runs, live: zs.source === "live", lastPostReal: zs.lastPostReal, battery: zs.battery,
        dataFlags: zs.source === "live" ? this.recentFlags(zs.readings) : undefined,
        dataProblem: zs.source === "live" ? this.dataProblem(zs) : undefined,
      };
    });
  }

  /** Why a real probe's data is too poor to advise on, if it is. */
  private dataProblem(zs: ZoneState): string | undefined {
    const real = this.realNow(), now = this.now();
    if (zs.lastPostReal !== undefined && real - zs.lastPostReal > 30 * MIN) return `it hasn't reported for ${Math.round((real - zs.lastPostReal) / MIN)} minutes`;
    const bad = this.recentFlags(zs.readings).filter((f) => f.kind === "range" || f.kind === "jump" || f.kind === "stuck");
    if (bad.length) {
      const f = bad[bad.length - 1];
      return f.kind === "range" ? `it reads ${f.m}%` : f.kind === "jump" ? "its reading dropped suddenly" : "its reading hasn't changed in 3 days";
    }
    const day = zs.readings.filter((r) => r.t > now - DAY).map((r) => r.t);
    if (day.length && now - day[0] >= 3 * HOUR) {
      const share = coverage(day, typicalInterval(day), day[0], now);
      if (share !== null && share < 0.8) return `only ${Math.round(share * 100)}% of its readings arrived in the last day`;
    }
    return undefined;
  }

  /** Signs a real probe's numbers are wrong: the last 6 hours, judged against the last 4 days. */
  private recentFlags(readings: Reading[]) {
    const now = this.now();
    let i = readings.length;
    while (i > 0 && readings[i - 1].t > now - 4 * DAY) i--;
    const recent = readings.slice(i);
    const flags = flagSeries(recent.map((r) => ({ t: r.t, m: r.m, battery: r.batt })));
    const out: { kind: FlagKind; at: number; m: number }[] = [];
    recent.forEach((r, k) => {
      if (r.t < now - 6 * HOUR) return;
      for (const kind of flags[k]) if (kind !== "lowbatt") out.push({ kind, at: r.t, m: r.m });
    });
    return out;
  }

  pastWeatherList(): WeatherDay[] { return [...this.pastWeather.values()]; }

  insights(zd = this.zoneData()): Insight[] {
    return detect({
      now: this.now(), realNow: this.realNow(), zones: zd, weather: this.pastWeatherList(),
      rules: this.content.rules, parity: this.parity,
    });
  }

  private syncQuests(insights: Insight[], zd: ZoneData[]) {
    const now = this.now();
    const live = new Set(insights.map((i) => i.key));
    for (const ins of insights) {
      if (this.quests.has(ins.key)) continue;
      const tpl = this.content.quests[ins.type];
      if (!tpl) continue;
      const zoneName = ins.zoneId ? this.zoneConfig(ins.zoneId)?.name ?? ins.zoneId : "the yard";
      const fill = (s: string) => s.replaceAll("{zone}", zoneName);
      this.quests.set(ins.key, {
        id: ins.key, type: ins.type, zoneId: ins.zoneId, title: fill(tpl.title), xp: tpl.xp, verifyBonus: tpl.verify_bonus,
        steps: tpl.steps.map(fill), status: "open", active: true, createdAt: now,
      });
    }
    for (const q of this.quests.values()) {
      q.active = live.has(q.id);
      if (q.status !== "done" || !q.verifyBonus) continue;
      const z = zd.find((d) => d.zone.id === q.zoneId);
      if (!z) continue;
      let ok = false;
      if (q.type === "F1") {
        ok = z.runs.some((r) => {
          if (r.start < q.doneAt! || r.start + (r.minutes + 80) * MIN > now) return false;
          const resp = runResponse(z.readings, r);
          return !!resp && resp.rise >= expectedRise(z.params, r.minutes) * 0.5;
        });
      } else if (q.type === "D2") {
        const last = z.readings[z.readings.length - 1];
        ok = !!last && last.t > q.doneAt! && (last.batt ?? 0) >= 1.25;
      } else if (q.type === "F2") {
        ok = !q.active && now - q.doneAt! > DAY;
      }
      if (ok) {
        q.status = "verified";
        q.verifiedAt = now;
        this.events.push({ t: now, kind: "verify", xp: q.verifyBonus, questType: q.type, text: `Verified by the sensors: ${q.title}` });
      }
    }
  }

  /** Everything "MPGA suggests" right now, plus changes proposed in chat that still wait for a person. */
  proposals(zd = this.zoneData(), insights = this.insights(zd)): Proposal[] {
    const now = this.now();
    const upcoming = this.controller.upcoming(now, now + 21 * DAY);
    const planned = recommend({
      now, zones: zd, upcoming, forecast: this.weather.days(dateKey(now), 16),
      rules: this.content.rules, parity: this.parity,
      insights, timerMinutes: (id) => this.controller.timerMinutes(id), safety: this.safetyContext(now, zd),
    });
    const stillOpen = [...this.asked.values()].filter((p) => (p.expires ?? Infinity) > now &&
      (p.kind !== "skip" || upcoming.some((u) => p.runIds.includes(u.id) && !u.skipped)));
    const seen = new Set(planned.flatMap((p) => p.runIds));
    return [...planned, ...stillOpen.filter((p) => !p.runIds.length || !p.runIds.every((id) => seen.has(id)))].filter((p) => !this.declined.has(p.id));
  }

  gallonsSaved() {
    const now = this.now();
    return [...this.skipped, ...this.trimmed].filter((s) => s.start <= now).reduce((sum, s) => sum + s.gallons, 0);
  }

  gameState(zd = this.zoneData()) {
    return game({
      now: this.now(), historyStart: this.historyStart, zones: zd, events: this.events,
      gallonsSaved: this.gallonsSaved(), lastRuleBreak: lastRuleBreak(zd, this.content.rules, this.parity, this.now()),
      config: this.content.badges,
    });
  }

  /** Everything the app's home screen needs, in one response. */
  state() {
    this.advance();
    const now = this.now();
    const zd = this.zoneData();
    const insights = this.insights(zd);
    this.syncQuests(insights, zd);
    this.verifyCommands(zd);
    const upcoming = this.controller.upcoming(now, now + 14 * DAY);
    const { plants, sprinklers, soils } = this.content.plants;
    const y = this.content.yard;

    const zones = zd.map(({ zone, params, readings }) => {
      const zs = this.zones.get(zone.id)!;
      const last = readings[readings.length - 1];
      const next = upcoming.find((u) => u.zoneId === zone.id);
      const spark: (number | null)[] = [];
      for (let h = 47; h >= 0; h--) {
        const m = medianBetween(readings, now - (h + 1) * HOUR, now - h * HOUR);
        spark.push(m === undefined ? null : Math.round(m * 10) / 10);
      }
      return {
        id: zone.id, name: zone.name,
        plant: plants[zone.plant].label, soil: soils[zone.soil].label, sprinkler: sprinklers[zone.sprinkler].label,
        moisture: last?.m ?? null, readingAt: last?.t ?? null, status: statusOf(last?.m, params),
        full: params.full, refill: params.refill, calibrated: zs.calibratedFull !== undefined,
        battery: zs.battery ?? null, source: zs.source, channel: this.channelOf(zone.id) ?? null,
        flowGpm: zone.flow_gpm, minutes: zone.minutes,
        nextRun: next ? { start: next.start, when: formatWhen(next.start), minutes: next.minutes, skipped: next.skipped } : null,
        spark,
        problems: insights.filter((i) => i.zoneId === zone.id).map((i) => i.type),
      };
    });

    return {
      now, nowText: formatWhen(now), demoOffsetHours: Math.round(this.offset / HOUR * 10) / 10,
      yard: { name: y.name, address: `${y.address.number} ${y.address.street}, ${y.address.city}, ${y.address.state}`, parity: this.parity },
      mode: "advise" as const,
      zones,
      rules: todayRules(this.content.rules, this.parity, now),
      insights: insights.map((i) => ({ ...i, when: formatWhen(i.at), questId: this.quests.has(i.key) ? i.key : null })),
      proposals: this.proposals(zd, insights).map((p) => ({ ...p, when: formatWhen(p.runStart) })),
      commands: this.commandList(10),
      quests: [...this.quests.values()].filter((q) => q.active || q.status !== "open").sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || b.createdAt - a.createdAt),
      game: this.gameState(zd),
      forecast: this.weather.days(dateKey(now), 5).map((d) => ({ ...d, label: formatDay(keyToMs(d.date, 12)) })),
      weather: this.weather.status,
      controller: {
        name: this.controller.name, schedule: this.controller.describeSchedule(),
        next: [...new Set(upcoming.map((u) => u.programStart))].slice(0, 4).map((t) => ({
          start: t, when: formatWhen(t),
          zones: upcoming.filter((u) => u.programStart === t).map((u) => ({ zoneId: u.zoneId, minutes: u.minutes, skipped: u.skipped })),
        })),
      },
      gateway: {
        connected: this.gateway.lastPostReal !== undefined && this.realNow() - this.gateway.lastPostReal < 5 * MIN,
        lastPostSecondsAgo: this.gateway.lastPostReal === undefined ? null : Math.round((this.realNow() - this.gateway.lastPostReal) / 1000),
        stationtype: this.gateway.stationtype ?? null, channels: this.gateway.channels, unmapped: this.gateway.unmapped,
      },
    };
  }

  /** The newest commands first, with times in words. */
  commandList(limit = 50) {
    return [...this.commands].reverse().slice(0, limit).map((c) => ({
      id: c.id, kind: c.spec.kind, text: c.text, status: c.status, note: c.note ?? null,
      approvedAt: c.approvedAt, when: formatWhen(c.approvedAt), sendAt: c.sendAt, sendWhen: formatWhen(c.sendAt),
      history: c.history.map((h) => ({ ...h, when: formatWhen(h.t) })),
    }));
  }

  /** Hourly history for one zone's chart. */
  history(zoneId: string, days = 14) {
    this.advance();
    const zd = this.zoneData().find((z) => z.zone.id === zoneId);
    if (!zd) return undefined;
    const now = this.now();
    const from = Math.max(now - days * DAY, zd.readings[0]?.t ?? now);
    const points: { t: number; m: number }[] = [];
    for (let t = Math.floor(from / HOUR) * HOUR; t < now; t += HOUR) {
      const m = medianBetween(zd.readings, t, t + HOUR - 1);
      if (m !== undefined) points.push({ t, m });
    }
    const inRange = (t: number) => t >= from && t <= now;
    return {
      zoneId, name: zd.zone.name, source: this.zones.get(zoneId)!.source,
      full: zd.params.full, refill: zd.params.refill,
      points,
      runs: zd.runs.filter((r) => inRange(r.start)).map((r) => ({ ...r, when: formatWhen(r.start), gallons: Math.round(r.minutes * zd.zone.flow_gpm) })),
      skipped: this.skipped.filter((s) => s.zoneId === zoneId && inRange(s.start)).map((s) => ({ ...s, when: formatWhen(s.start) })),
      rain: this.pastWeatherList().filter((w) => w.rainIn > 0 && keyToMs(w.date) >= from - DAY)
        .map((w) => ({ date: w.date, start: keyToMs(w.date), rainIn: w.rainIn, label: formatDay(keyToMs(w.date, 12)) })),
      // Local midnights, labelled on the server so the app needn't know Fresno's time zone.
      days: dayTicks(from, now),
    };
  }
}
