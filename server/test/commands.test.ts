import assert from "node:assert/strict";
import { test } from "node:test";
import { MockController } from "../src/adapters/mockController.js";
import type { ZoneData } from "../src/core/detectors.js";
import { waterAdvice, type RecommendInput } from "../src/core/recommend.js";
import { checkCommand } from "../src/core/safety.js";
import type { Proposal } from "../src/core/types.js";
import { cycleAndSoak } from "../src/core/zoneModel.js";
import { SensorStore } from "../src/sensors/store.js";
import { DAY, HOUR, MIN, dateKey, fromLocal } from "../src/time.js";
import { content, makeWorld } from "./helpers.js";

const TUE = fromLocal(2026, 12, 15, 9, 0);   // winter: this even address may water on Sundays only, not 9 am to 6 pm

test("cycle and soak: fast sprinklers on slow soil water in short rounds", () => {
  assert.deepEqual(cycleAndSoak({ inchesPerHour: 1.5, intakeInPerHour: 0.3 }, 20), { count: 4, minutes: 5, soakMinutes: 30 }, "spray on clay loam");
  assert.deepEqual(cycleAndSoak({ inchesPerHour: 1.5, intakeInPerHour: 0.3 }, 60), { count: 6, minutes: 6, soakMinutes: 30 }, "at most 6 rounds");
  assert.deepEqual(cycleAndSoak({ inchesPerHour: 0.5, intakeInPerHour: 0.5 }, 20), { count: 1, minutes: 20, soakMinutes: 0 }, "drip on loam soaks in");
  assert.deepEqual(cycleAndSoak({ inchesPerHour: 1.5, intakeInPerHour: 0.7 }, 12), { count: 1, minutes: 12, soakMinutes: 0 }, "short enough for one round");
});

test("the demo yard suggests shorter runs for the soggy courtyard, and approving it changes the timer", () => {
  const { world } = makeWorld(TUE);
  const p = world.proposals().find((x) => x.kind === "set_minutes")!;
  assert.equal(p.id, "minutes:courtyard:8");
  assert.deepEqual(p.change, { from: 12, to: 8 });
  assert.equal(p.gallons, 32);
  assert.match(p.text, /Change Courtyard shrubs' timer from 12 to 8 minutes/);
  assert.ok(!world.proposals().some((x) => x.kind === "set_minutes" && x.zoneIds.includes("quad-lawn")), "no timer advice for the zone with a broken head");

  const xp = world.gameState().xp;
  const cmd = world.approve(p);
  assert.equal(cmd.status, "sent");
  assert.equal(world.gameState().xp, xp + 10);
  assert.equal(world.controller.timerMinutes("courtyard"), 8);
  assert.ok(!world.proposals().some((x) => x.id === p.id), "the suggestion is done");

  world.fastForward(5 * 24 + 1);                                  // past Sunday's 5 am program
  const run = world.zones.get("courtyard")!.runs.at(-1)!;
  assert.equal(run.minutes, 8);
  const shown = world.state().commands.find((c) => c.id === cmd.id)!;
  assert.equal(shown.status, "verified");
  assert.match(shown.note!, /lasted 8 minutes/);
  assert.ok(world.trimmed.some((t) => t.zoneId === "courtyard" && t.gallons === 32), "shorter runs count as water saved");
});

function dryZone(zd: ZoneData, m: number, now: number): ZoneData {
  return { ...zd, runs: [], readings: Array.from({ length: 24 }, (_, i) => ({ t: now - (23 - i) * HOUR, m })) };
}

function inputFor(world: ReturnType<typeof makeWorld>["world"], zone: ZoneData): RecommendInput {
  const now = world.now();
  const safety = { ...world.safetyContext(now), zones: [zone] };
  return {
    now, zones: [zone], upcoming: safety.upcoming, forecast: world.weather.days(dateKey(now), 16),
    rules: content.rules, parity: world.parity, insights: [], timerMinutes: (id) => world.controller.timerMinutes(id), safety,
  };
}

test("a dry zone with no timer run before Sunday gets a watering at 5 am Sunday, in rounds on clay", () => {
  const { world } = makeWorld(TUE);
  world.controller.keepDays([]);                                  // nothing on the timer
  const zd = dryZone(world.zoneData().find((z) => z.zone.id === "courtyard")!, 20, world.now());
  const p = waterAdvice(zd, inputFor(world, zd), new Set())!;
  assert.ok(p, "expected a watering");
  assert.equal(p.runStart, fromLocal(2026, 12, 20, 5, 0));
  assert.deepEqual(p.cycles, { count: 6, minutes: 6, soakMinutes: 30 });
  assert.equal(p.gallons, -36 * 8);
  assert.match(p.text, /Water Courtyard shrubs for 36 minutes on Sun, Dec 20, 5:00 AM in 6 rounds of 6 minutes with 30-minute soaks/);
  assert.equal(waterAdvice(zd, inputFor(world, zd), new Set(["F1"])), undefined, "not while a sprinkler head is broken");
});

test("in winter, a dry zone the timer waters on Sunday anyway gets no extra watering", () => {
  const { world } = makeWorld(TUE);
  const zd = dryZone(world.zoneData().find((z) => z.zone.id === "garden")!, 20, world.now());
  assert.equal(waterAdvice(zd, inputFor(world, zd), new Set()), undefined);
});

test("safety: city rules, daily limit, full soil, pauses, and what the controller can do", () => {
  const { world } = makeWorld(TUE);
  const ctx = world.safetyContext();
  const run = (zoneId: string, start: number, cycleMinutes: number, cycles = 1) => checkCommand({ kind: "run_zone", zoneId, start, cycles, cycleMinutes, soakMinutes: 30 }, ctx);
  const sunday5 = fromLocal(2026, 12, 20, 5, 0);

  assert.match((run("garden", fromLocal(2026, 12, 16, 5, 0), 10) as any).reason, /isn't allowed: .*only on Sunday/);
  assert.match((run("garden", fromLocal(2026, 12, 20, 10, 0), 10) as any).reason, /isn't allowed/, "banned hours");
  assert.match((run("garden", fromLocal(2026, 12, 20, 7, 30), 30, 3) as any).reason, /isn't allowed/, "a later round runs into 9 am");
  assert.match((run("garden", sunday5, 45) as any).reason, /would run 65 minutes that day; the limit is 60/, "the timer already runs it 20 minutes");
  assert.match((run("courtyard", sunday5, 5) as any).reason, /already reads 41%, at or above full \(36%\)/);
  assert.deepEqual(run("garden", sunday5, 10), { ok: true });
  assert.match((run("garden", TUE + 8 * DAY, 10) as any).reason, /at most 7 days ahead/);

  assert.match((checkCommand({ kind: "rain_delay", hours: 100 }, ctx) as any).reason, /1 to 72 hours/);
  assert.deepEqual(checkCommand({ kind: "rain_delay", hours: 48 }, ctx), { ok: true });
  assert.match((checkCommand({ kind: "set_zone_minutes", zoneId: "garden", minutes: 90, from: 20 }, ctx) as any).reason, /1 to 60 minutes/);
  assert.match((checkCommand({ kind: "skip_run", runIds: ["2026-12-13T05:00:garden"], zoneIds: ["garden"], start: 0, minutes: 20 }, ctx) as any).reason, /already happened/);

  const limited = { ...ctx, capabilities: ["skip_run" as const] };
  assert.match((checkCommand({ kind: "rain_delay", hours: 24 }, limited) as any).reason, /can't do that/);
  assert.deepEqual(checkCommand({ kind: "stop_all" }, { ...limited, capabilities: [] }), { ok: true }, "stopping is always allowed");
});

test("safety: longer timer minutes can't push the next zones into banned hours", () => {
  const yard = structuredClone(content.yard);
  yard.controller.schedule = [{ days: ["sun"], start: "07:30" }];
  const timer = new MockController(yard);
  const { world } = makeWorld(TUE);
  const ctx = { ...world.safetyContext(), upcoming: timer.upcoming(TUE, TUE + 14 * DAY), programWith: (id: string, m: number) => timer.withMinutes(id, m).upcoming(TUE, TUE + 14 * DAY) };
  assert.deepEqual(checkCommand({ kind: "set_zone_minutes", zoneId: "front-lawn", minutes: 20, from: 15 }, ctx), { ok: true });
  assert.match((checkCommand({ kind: "set_zone_minutes", zoneId: "front-lawn", minutes: 60, from: 15 }, ctx) as any).reason, /program would break Fresno's rules/);
});

test("a watering proposed in chat waits for its time, gets a fresh safety check, runs and is verified", () => {
  const { world } = makeWorld(TUE);
  assert.match(world.propose({ action: "water", zoneId: "courtyard" }) as string, /safety checks won't allow that: Courtyard shrubs already reads/);

  const p = world.propose({ action: "water", zoneId: "garden", minutes: 10 }) as Proposal;
  assert.equal(p.runStart, fromLocal(2026, 12, 20, 5, 0), "5 am Sunday, the next allowed morning");
  assert.ok(world.proposals().some((x) => x.id === p.id), "shows up on the Yard screen");
  const cmd = world.approve(p);
  assert.equal(cmd.status, "scheduled");

  world.fastForward(5 * 24 - 4 + 0.5);                            // Sunday 5:30 am
  assert.equal(cmd.status, "sent");
  assert.ok(world.zones.get("garden")!.runs.some((r) => r.id === `${cmd.id}:1:garden` && r.source === "manual"));
  world.fastForward(2);
  world.state();
  assert.equal(cmd.status, "verified", cmd.note);
  assert.match(cmd.note!, /The soil rose/);
  assert.deepEqual(cmd.history.map((h) => h.status), ["scheduled", "sent", "verified"]);
});

test("if the soil fills up before the time comes, the watering is blocked", () => {
  const { world } = makeWorld(TUE);
  const cmd = world.approve(world.propose({ action: "water", zoneId: "garden", minutes: 10 }) as Proposal);
  world.calibrate("garden", 20);                                  // now the garden reads above full
  world.fastForward(5 * 24);
  assert.equal(cmd.status, "blocked");
  assert.match(cmd.note!, /at or above full/);
  assert.ok(!world.zones.get("garden")!.runs.some((r) => r.id.startsWith(cmd.id)));
});

test("a watering on the broken-head lawn runs but isn't verified", () => {
  const { world } = makeWorld(TUE);
  const cmd = world.approve(world.propose({ action: "water", zoneId: "quad-lawn", minutes: 20 }) as Proposal);
  world.fastForward(5 * 24 - 4 + 3);
  world.state();
  assert.equal(cmd.status, "not_verified");
  assert.match(cmd.note!, /check the sprinklers/);
});

test("stop all ends a run in progress; a pause skips the timer and saves water", () => {
  const { world } = makeWorld(TUE);
  const run = world.testRun("front-lawn", 20);
  world.fastForward(0.25);
  const stop = world.command({ kind: "stop_all" });
  assert.equal(stop.status, "sent");
  assert.ok(run.minutes < 20 && run.minutes >= 14, `run cut to ${run.minutes} min`);
  world.state();
  assert.equal(stop.status, "verified");

  const { world: w2 } = makeWorld(fromLocal(2026, 12, 19, 12, 0));   // Saturday noon
  const pause = w2.command({ kind: "rain_delay", hours: 48 });
  assert.equal(pause.status, "sent");
  const sunday = w2.state().zones.map((z) => z.nextRun);
  assert.ok(sunday.every((n) => n?.skipped), "Sunday's runs show as skipped");
  const before = w2.gallonsSaved();
  w2.fastForward(49);
  assert.equal(w2.gallonsSaved() - before, 15 * 14 + 25 * 18 + 12 * 8 + 20 * 3);
  w2.state();
  assert.equal(pause.status, "verified");
  assert.throws(() => w2.command({ kind: "run_zone", zoneId: "garden", start: 0, cycles: 1, cycleMinutes: 5, soakMinutes: 0 }), /start as suggestions/);
});

test("a probe with bad data gets 'check the probe' instead of advice", () => {
  const store = new SensorStore(":memory:");
  const { world } = makeWorld(TUE, store);
  world.ingest({ channels: new Map([[1, { channel: 1, m: 0 }]]), problems: [] });
  const ps = world.proposals();
  const check = ps.find((p) => p.kind === "check_sensor")!;
  assert.match(check.text, /won't give advice on Garden beds until its probe looks right: it reads 0%/);
  assert.equal(check.command, null);
  assert.ok(!ps.some((p) => p.kind !== "check_sensor" && p.reason !== "rule" && p.zoneIds.includes("garden")));
  assert.throws(() => world.approve(check), /advice only/);
});

test("commands are saved with what happened to them", () => {
  const store = new SensorStore(":memory:");
  const { world } = makeWorld(TUE, store);
  world.approve(world.proposals().find((p) => p.reason === "rule")!);
  const saved = store.savedCommands();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].spec.kind, "skip_run");
  assert.equal(saved[0].status, "sent");
  world.fastForward(24);
  world.state();
  assert.equal(store.savedCommands()[0].status, "verified");
});

test("a pause proposed in chat lists the runs it skips", () => {
  const { world } = makeWorld(fromLocal(2026, 12, 19, 12, 0));
  const p = world.propose({ action: "pause", hours: 48 }) as Proposal;
  assert.equal(p.kind, "delay");
  assert.equal(p.runIds.length, 4);
  assert.equal(p.gallons, 15 * 14 + 25 * 18 + 12 * 8 + 20 * 3);
  assert.match(world.propose({ action: "pause", hours: 200 }) as string, /1 to 72 hours/);
});

test("no watering on a freezing day, and a waiting watering can be cancelled", () => {
  const { world, weather } = makeWorld(TUE);
  const p = world.propose({ action: "water", zoneId: "garden", minutes: 10 }) as Proposal;
  weather.override("2026-12-20", { tMinF: 31 });
  assert.match((checkCommand(p.command!, world.safetyContext()) as any).reason, /forecast low that day is 31 °F/);

  weather.clearOverrides();
  const cmd = world.approve(world.propose({ action: "water", zoneId: "garden", minutes: 10 }) as Proposal);
  world.cancel(cmd.id);
  assert.equal(cmd.status, "cancelled");
  world.fastForward(5 * 24);
  assert.equal(cmd.status, "cancelled", "a cancelled watering never goes out");
  assert.ok(!world.zones.get("garden")!.runs.some((r) => r.id.startsWith(cmd.id)));
  assert.throws(() => world.cancel(cmd.id), /still waiting/);
});
