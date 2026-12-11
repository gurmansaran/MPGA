import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compareRules, templateExplanation } from "../src/ai/claude.js";
import { CONTENT_DIR, ContentError, loadContent } from "../src/content.js";
import { daysFromGrid, hargreaves } from "../src/weather.js";
import { content, makeWorld } from "./helpers.js";

function brokenCopy(file: string, edit: (s: string) => string) {
  const dir = mkdtempSync(path.join(tmpdir(), "mpga-content-"));
  cpSync(CONTENT_DIR, dir, { recursive: true });
  writeFileSync(path.join(dir, file), edit(readFileSync(path.join(dir, file), "utf8")));
  return dir;
}

test("a typo in a student file gives a plain-words error", () => {
  const dir = brokenCopy("yard.yaml", (s) => s.replace("plant: shrubs", "plant: shrub"));
  assert.throws(() => loadContent(dir), (e: Error) => e instanceof ContentError && /plant "shrub" isn't in plants.yaml/.test(e.message));
  const dir2 = brokenCopy("rules/fresno.yaml", (s) => s.replace('from: "11-01"', 'from: "Nov 1"'));
  assert.throws(() => loadContent(dir2), /use MM-DD/);
});

test("Hargreaves gives Fresno's small December evaporation", () => {
  const et = hargreaves(36.72, "2026-12-15", 12.8, 3.3); // 55 °F / 38 °F
  assert.ok(et > 0.03 && et < 0.06, `got ${et}`);
});

test("NWS grid data becomes one record per Fresno day", () => {
  const grid = { properties: {
    quantitativePrecipitation: { values: [
      { validTime: "2026-12-12T18:00:00+00:00/PT6H", value: 5.08 },   // 10 am to 4 pm Saturday
      { validTime: "2026-12-13T00:00:00+00:00/PT6H", value: 2.54 },   // 4 pm to 10 pm Saturday
    ] },
    probabilityOfPrecipitation: { values: [{ validTime: "2026-12-12T12:00:00+00:00/PT12H", value: 80 }] },
    maxTemperature: { values: [{ validTime: "2026-12-12T15:00:00+00:00/PT13H", value: 12 }] },
    minTemperature: { values: [{ validTime: "2026-12-13T03:00:00+00:00/PT14H", value: 4 }] },
  } };
  const days = daysFromGrid(grid, 36.72);
  const sat = days.find((d) => d.date === "2026-12-12")!;
  assert.equal(sat.rainIn, 0.3);
  assert.equal(sat.rainChance, 80);
  assert.equal(sat.tMaxF, 54);
  assert.equal(days.find((d) => d.date === "2026-12-13")!.tMinF, 39);
});

test("rule check compares Claude's reading with fresno.yaml", () => {
  const result = compareRules(content, {
    seasons: [
      { name: "One day", from: "11-01", to: "03-31", odd_days: ["sat"], even_days: ["sun"], banned_from: "10:00", banned_to: "18:00", quote: "" },
      { name: "Three days", from: "04-01", to: "10-31", odd_days: ["tue", "thu", "sat"], even_days: ["wed", "fri", "sun"], banned_from: "10:00", banned_to: "18:00", quote: "" },
    ],
    conflicts: [],
    other_rules: [],
  });
  assert.equal(result[0].differences.length, 1);
  assert.match(result[0].differences[0], /the page says 10 .*; MPGA uses 9 /);
  assert.deepEqual(result[1].differences, []);
});

test("without Claude, a finding is explained with the quest's own words", () => {
  const { world } = makeWorld();
  const f1 = world.insights().find((i) => i.key === "F1:quad-lawn")!;
  const e = templateExplanation(f1, content, "Quad lawn");
  assert.equal(e.headline, "Check the sprinkler heads in Quad lawn");
  assert.equal(e.by, "template");
  assert.ok(e.steps.length >= 2);
});
