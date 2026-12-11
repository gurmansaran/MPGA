import assert from "node:assert/strict";
import { test } from "node:test";
import { detect, type ZoneData } from "../src/core/detectors.js";
import { zoneParams } from "../src/core/zoneModel.js";
import type { Reading, Run } from "../src/core/types.js";
import { HOUR, MIN, fromLocal } from "../src/time.js";
import { content, makeWorld } from "./helpers.js";

test("the demo yard shows every planned problem", () => {
  const { world } = makeWorld();
  const keys = world.insights().map((i) => i.key);
  for (const k of ["R1:schedule", "F1:quad-lawn", "O2:courtyard", "O1:front-lawn", "D2:garden"]) assert.ok(keys.includes(k), `missing ${k} in ${keys}`);
  assert.ok(keys.some((k) => k.startsWith("O3:")), "missing O3");
  // Garden beds is the healthy zone: only its battery is flagged.
  assert.deepEqual(keys.filter((k) => k.endsWith(":garden")), ["D2:garden"]);
});

test("the demo yard looks the same whichever day the server starts", () => {
  for (const day of [11, 12, 13, 14, 15]) {
    const { world } = makeWorld(fromLocal(2026, 12, day, 13, 0));
    const keys = world.insights().map((i) => i.key);
    for (const k of ["R1:schedule", "F1:quad-lawn", "O2:courtyard", "O1:front-lawn", "D2:garden"]) assert.ok(keys.includes(k), `Dec ${day}: missing ${k}`);
  }
});

/** A lawn zone with flat moisture and hand-made runs. */
function lawn(level: number, runs: Run[], riseAfterRuns = 0): ZoneData {
  const zone = content.yard.zones.find((z) => z.id === "quad-lawn")!;
  const start = fromLocal(2026, 12, 1, 0, 0);
  const readings: Reading[] = [];
  for (let t = start; t <= start + 14 * 24 * HOUR; t += 5 * MIN) {
    const after = runs.filter((r) => r.start + r.minutes * MIN < t).length;
    readings.push({ t, m: level + after * riseAfterRuns, batt: 1.5 });
  }
  return { zone, params: zoneParams(zone, content.plants), readings, runs, live: false, battery: 1.5 };
}

const sundayRuns = (n: number): Run[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, zoneId: "quad-lawn", start: fromLocal(2026, 12, 6 + 7 * i, 5, 0), minutes: 25, source: "schedule" }));

const base = { now: fromLocal(2026, 12, 14, 12, 0), realNow: fromLocal(2026, 12, 14, 12, 0), weather: [], rules: content.rules, parity: "even" as const };

test("F1 fires when runs barely move the soil, and not when they do", () => {
  const broken = detect({ ...base, zones: [lawn(16, sundayRuns(2), 0)] });
  assert.ok(broken.some((i) => i.key === "F1:quad-lawn"));
  const healthy = detect({ ...base, zones: [lawn(14, sundayRuns(2), 4)] });
  assert.ok(!healthy.some((i) => i.type === "F1"));
});

test("F1 doesn't judge runs that start with the soil already full", () => {
  const out = detect({ ...base, zones: [lawn(26, sundayRuns(2), 0)] });
  assert.ok(!out.some((i) => i.type === "F1"));
  assert.ok(out.some((i) => i.key === "O1:quad-lawn"), "but those runs were overwatering");
});

test("D1 fires when a live sensor goes quiet for over 30 minutes", () => {
  const z = { ...lawn(20, []), live: true, lastPostReal: base.realNow - 31 * MIN };
  assert.ok(detect({ ...base, zones: [z] }).some((i) => i.key === "D1:quad-lawn"));
  const fresh = { ...z, lastPostReal: base.realNow - 2 * MIN };
  assert.ok(!detect({ ...base, zones: [fresh] }).some((i) => i.type === "D1"));
});

test("F2 fires when the soil jumps with no run and no rain", () => {
  const z = lawn(20, []);
  const jump = base.now - 3 * HOUR;
  z.readings = z.readings.map((r) => (r.t >= jump ? { ...r, m: 30 } : r));
  assert.ok(detect({ ...base, zones: [z] }).some((i) => i.key === "F2:quad-lawn"));
  const rained = detect({ ...base, zones: [z], weather: [{ date: "2026-12-14", rainIn: 0.4, et0In: 0.03, source: "sim" }] });
  assert.ok(!rained.some((i) => i.type === "F2"));
});
