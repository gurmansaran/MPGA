import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN, addDaysKey, dateKey } from "../src/time.js";
import { parseEcowitt } from "../src/adapters/ecowitt.js";
import { makeWorld } from "./helpers.js";

test("planner: skip Wednesday for the city rule, and Sunday for zones that are still wet", () => {
  const { world } = makeWorld();
  const ps = world.proposals();
  const rule = ps.find((p) => p.reason === "rule")!;
  assert.match(rule.text, /Wed, Dec 16/);
  assert.equal(rule.zoneIds.length, 4);
  const wet = ps.find((p) => p.reason === "wet")!;
  assert.ok(wet.zoneIds.includes("front-lawn") && wet.zoneIds.includes("courtyard"));
  assert.ok(!wet.zoneIds.includes("quad-lawn"), "the thirsty zone still runs");
});

test("rain in the forecast turns the Sunday skip into a rain skip", () => {
  const { world, weather } = makeWorld(new Date("2026-12-18T20:00:00Z").getTime()); // Fri Dec 18, noon
  weather.override(addDaysKey(dateKey(world.now()), 1), { rainIn: 0.6, rainChance: 90 });
  const p = world.proposals().find((x) => x.reason === "rain");
  assert.ok(p, "expected a rain skip");
  assert.match(p.text, /Rain is forecast/);
});

test("approving a skip earns XP now and gallons once the run time passes", () => {
  const { world } = makeWorld();
  const before = world.gameState().xp;
  const rule = world.proposals().find((p) => p.reason === "rule")!;
  world.approve(rule);
  assert.equal(world.gameState().xp, before + 10);
  assert.ok(!world.proposals().some((p) => p.id === rule.id));
  world.fastForward(24);
  const g = world.gameState();
  assert.equal(g.gallonsSaved, rule.gallons);
  assert.ok(g.streakDays >= 7 && g.badges.find((b) => b.id === "rule_keeper")!.earned);
  assert.ok(g.badges.find((b) => b.id === "water_saver")!.earned);
});

test("fixing the broken head is verified by the sensors", () => {
  const { world } = makeWorld();
  world.state();
  world.questDone("F1:quad-lawn");
  world.testRun("quad-lawn");
  world.fastForward(2);
  const s = world.state();
  const q = s.quests.find((x) => x.id === "F1:quad-lawn")!;
  assert.equal(q.status, "verified");
  assert.ok(s.game.badges.find((b) => b.id === "leak_hunter")!.earned);
});

test("finishing the schedule quest takes Wednesday off the timer", () => {
  const { world } = makeWorld();
  world.state();
  world.questDone("R1:schedule");
  assert.equal(world.controller.describeSchedule(), "Sunday at 5 am");
  assert.ok(!world.proposals().some((p) => p.reason === "rule"));
});

test("a gateway post makes its zone live, and silence raises D1", () => {
  const { world, tick } = makeWorld();
  const r = world.ingest(parseEcowitt({ PASSKEY: "x", stationtype: "GW1100A", soilmoisture1: "41", soilbatt1: "1.6", soilmoisture9: "12" }));
  assert.deepEqual(r.updated, ["garden"]);
  assert.deepEqual(r.unmapped, [9]);
  let s = world.state();
  const garden = s.zones.find((z) => z.id === "garden")!;
  assert.equal(garden.source, "live");
  assert.equal(garden.moisture, 41);
  assert.ok(!s.insights.some((i) => i.key === "D2:garden"), "new battery reading clears D2");
  world.calibrate("garden");
  assert.equal(world.state().zones.find((z) => z.id === "garden")!.full, 41);
  tick(31 * MIN);
  s = world.state();
  assert.ok(s.insights.some((i) => i.key === "D1:garden"));
});

test("a test run is not counted as breaking the city rules", () => {
  const { world } = makeWorld();
  const before = world.insights().find((i) => i.key === "R1:schedule")!.evidence.runs;
  world.testRun("front-lawn", 5); // Tuesday morning: not a watering day
  world.fastForward(1);
  assert.equal(world.insights().find((i) => i.key === "R1:schedule")!.evidence.runs, before);
  assert.ok(world.log.some((l) => /Test run: Front lawn/.test(l.text)));
});
