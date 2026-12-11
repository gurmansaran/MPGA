import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedAt, checkRun, nextWindow, parityOf, seasonAt, todayRules } from "../src/core/rules.js";
import { dateKey, fromLocal, local } from "../src/time.js";
import { content } from "./helpers.js";

const rules = content.rules;
const at = (mo: number, d: number, h: number, mi = 0, y = 2026) => fromLocal(y, mo, d, h, mi);

test("the school's address is even", () => {
  assert.equal(parityOf(content.yard.address.number), "even");
  assert.equal(parityOf(541), "odd");
});

test("seasons switch on Nov 1 and Apr 1, across the new year", () => {
  assert.equal(seasonAt(rules, at(10, 31, 12)).id, "summer");
  assert.equal(seasonAt(rules, at(11, 1, 12)).id, "winter");
  assert.equal(seasonAt(rules, at(1, 15, 12, 0, 2027)).id, "winter");
  assert.equal(seasonAt(rules, at(3, 31, 12, 0, 2027)).id, "winter");
  assert.equal(seasonAt(rules, at(4, 1, 12, 0, 2027)).id, "summer");
});

test("winter: even addresses water on Sunday only, never 9 am to 6 pm", () => {
  assert.equal(allowedAt(rules, "even", at(12, 13, 5)).ok, true);        // Sunday 5 am
  assert.equal(allowedAt(rules, "even", at(12, 13, 9)).ok, false);       // Sunday 9 am
  assert.equal(allowedAt(rules, "even", at(12, 13, 18)).ok, true);       // Sunday 6 pm
  const wed = allowedAt(rules, "even", at(12, 16, 5));
  assert.equal(wed.ok, false);
  assert.match(wed.reason!, /Sunday, not Wednesday/);
  assert.equal(allowedAt(rules, "odd", at(12, 12, 5)).ok, true);         // Saturday, odd
  assert.equal(allowedAt(rules, "odd", at(12, 13, 5)).ok, false);
});

test("summer: even addresses water Wed, Fri, Sun; nobody waters Monday", () => {
  assert.equal(allowedAt(rules, "even", at(6, 17, 6)).ok, true);         // Wednesday
  assert.equal(allowedAt(rules, "even", at(6, 15, 6)).ok, false);        // Monday
  assert.equal(allowedAt(rules, "odd", at(6, 15, 6)).ok, false);
  assert.equal(allowedAt(rules, "even", at(6, 17, 9, 30)).ok, true);     // summer ban starts at 10
  assert.equal(allowedAt(rules, "even", at(6, 17, 10)).ok, false);
});

test("a run that crosses into the banned hours is not allowed", () => {
  assert.equal(checkRun(rules, "even", at(12, 13, 8, 30), 25).ok, true);
  assert.equal(checkRun(rules, "even", at(12, 13, 8, 50), 15).ok, false);
});

test("next window from a Tuesday afternoon is the coming Sunday", () => {
  const next = nextWindow(rules, "even", at(12, 15, 14))!;
  assert.equal(dateKey(next), "2026-12-20");
  const t = todayRules(rules, "even", at(12, 15, 14));
  assert.equal(t.allowedToday, false);
  assert.match(t.nextText!, /Sun, Dec 20, before 9 am or after 6 pm/);
});

test("local time survives the daylight-saving switch", () => {
  for (const [y, mo, d] of [[2027, 3, 14], [2026, 11, 1], [2026, 12, 15]]) {
    const l = local(fromLocal(y, mo, d, 5, 0));
    assert.deepEqual([l.y, l.mo, l.d, l.h, l.mi], [y, mo, d, 5, 0]);
  }
});
