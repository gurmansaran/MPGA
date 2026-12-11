// The weekly check of the city's watering pages (src/rules/watch.ts), with a
// pretend web site and a pretend Claude, so nothing here uses the network.

import assert from "node:assert/strict";
import { test } from "node:test";
import { loadContent } from "../src/content.js";
import { checkRun } from "../src/core/rules.js";
import { RuleWatch, WEEK, RETRY_AFTER, pageText, type ExtractedRules, type FetchResult } from "../src/rules/watch.js";
import { SensorStore } from "../src/sensors/store.js";
import { HOUR, fromLocal } from "../src/time.js";
import { Weather } from "../src/weather.js";
import { World } from "../src/world.js";

const URL = "https://www.fresno.gov/publicutilities/water-conservation-program/water-schedule/";
const START = fromLocal(2026, 12, 11, 21, 0);
const SUN_930 = fromLocal(2026, 12, 13, 9, 30);   // this even address waters on Sundays in winter

// What the city's page said on Dec 11, 2026: a one-day heading over three days.
const PAGE_DEC11 = `<html><head><title>Outdoor Water Use Schedule – City of Fresno</title><script>var x = 1;</script></head>
<body><nav>Home | Utilities</nav><main>
<h2>One-Day Outdoor Water Use Schedule</h2><p>November 1 &ndash; March 31</p>
<p>Addresses Ending in Odd Numbers (1, 3, 5, 7, 9) &ndash; Tuesday, Thursday, Saturday</p>
<p>Addresses Ending in Even Numbers (0, 2, 4, 6, 8) &ndash; Wednesday, Friday, Sunday</p>
<p>Watering is not allowed on Mondays and NEVER between 10:00 a.m. and 6:00 p.m., on any day.</p>
</main><footer>&copy; City of Fresno</footer></body></html>`;

const READ_DEC11: ExtractedRules = {
  seasons: [{
    name: "One day a week", from: "11-01", to: "03-31", odd_days: ["tue", "thu", "sat"], even_days: ["wed", "fri", "sun"],
    banned_from: "10:00", banned_to: "18:00", quote: "Watering is not allowed on Mondays and NEVER between 10:00 a.m. and 6:00 p.m., on any day.",
  }],
  conflicts: ["The heading says one day a week, but three days are listed for each address."],
  other_rules: [],
};

// The page fixed: one day a week, 10 am to 6 pm.
const PAGE_FIXED = PAGE_DEC11.replace("Tuesday, Thursday, Saturday", "Saturday").replace("Wednesday, Friday, Sunday", "Sunday");
const READ_FIXED: ExtractedRules = {
  ...READ_DEC11,
  seasons: [{ ...READ_DEC11.seasons[0], odd_days: ["sat"], even_days: ["sun"] }],
  conflicts: [],
};

function setup(store = new SensorStore(":memory:")) {
  const content = loadContent();
  let now = START;
  let page: FetchResult = { ok: true, status: 200, html: PAGE_DEC11 };
  let reading: ExtractedRules | undefined = READ_DEC11;
  let ai = true;
  const reads: string[] = [];
  const watch = new RuleWatch({
    store, content,
    fetch: async () => page,
    read: async (text) => { reads.push(text); return reading ? { extracted: reading } : { message: "Claude returned an error (529)." }; },
    aiAvailable: () => ai,
    now: () => now,
  });
  return {
    store, content, watch, reads,
    tick: (ms: number) => { now += ms; },
    setPage: (p: FetchResult) => { page = p; },
    setReading: (r: ExtractedRules | undefined) => { reading = r; },
    setAi: (on: boolean) => { ai = on; },
  };
}

const winter = (rules: { seasons: { id: string; days: { odd: string[]; even: string[] }; banned_hours: { from: string; to: string } }[] }) => rules.seasons.find((s) => s.id === "winter")!;

test("the page's readable text: its main part, without scripts, menus or entities", () => {
  const { title, text } = pageText(PAGE_DEC11);
  assert.equal(title, "Outdoor Water Use Schedule – City of Fresno");
  assert.match(text, /^One-Day Outdoor Water Use Schedule\nNovember 1 – March 31\n/);
  assert.doesNotMatch(text, /var x|Home \| Utilities|©/);
});

test("the first check reads the page with Claude; each difference waits for a person", async () => {
  const { watch, reads, content } = setup();
  assert.equal(watch.due(), true, "never checked");
  const view = await watch.run();
  assert.equal(reads.length, 1);
  assert.equal(view.pages[0].last?.status, "read");
  assert.equal(view.pages[0].title, "Outdoor Water Use Schedule – City of Fresno");
  assert.deepEqual(view.pages[0].last?.conflicts, READ_DEC11.conflicts);

  const byField = Object.fromEntries(view.pending.map((c) => [c.field, c]));
  assert.deepEqual(Object.keys(byField).sort(), ["banned", "even", "odd"]);
  assert.equal(byField.odd.text, "Odd-numbered addresses: the page says Tuesday, Thursday and Saturday; MPGA uses Saturday.");
  assert.equal(byField.odd.effect, "looser");
  assert.equal(byField.banned.text, "No watering: the page says 10 am to 6 pm; MPGA uses 9 am to 6 pm.");
  assert.equal(byField.banned.effect, "looser");
  assert.equal(byField.banned.seasonId, "winter");
  assert.deepEqual(byField.even.notes, READ_DEC11.conflicts, "Claude's notes travel with each change");
  assert.ok(view.pending.every((c) => c.approvable));
  assert.equal(watch.summary().pending, 3);

  // Nothing changed on its own.
  assert.deepEqual(winter(content.rules).days.even, ["sun"]);
  assert.equal(winter(content.rules).banned_hours.from, "09:00");
});

test("an unchanged page isn't sent to Claude again, and the next check is a week later", async () => {
  const { watch, reads, tick } = setup();
  await watch.run();
  assert.equal(watch.due(), false);
  tick(WEEK - HOUR);
  assert.equal(watch.due(), false);
  tick(HOUR);
  assert.equal(watch.due(), true);
  const view = await watch.run();
  assert.equal(reads.length, 1, "same text, so no second Claude call");
  assert.equal(view.pages[0].last?.status, "unchanged");
  assert.equal(view.pending.length, 3, "the same three changes, not six");
});

test("approving a change puts it in the rules MPGA enforces, keeps it after a restart, and can be undone", async () => {
  const { watch, content, store, tick } = setup();
  const view = await watch.run();
  const banned = view.pending.find((c) => c.field === "banned")!;
  assert.equal(checkRun(content.rules, "even", SUN_930, 15).ok, false, "9:30 am is banned under the file's rules");

  tick(HOUR);
  const after = watch.approve(banned.id);
  assert.equal(winter(content.rules).banned_hours.from, "10:00");
  assert.equal(winter(content.fileRules).banned_hours.from, "09:00", "the file's own rules stay as written");
  assert.equal(checkRun(content.rules, "even", SUN_930, 15).ok, true);
  assert.match(content.rules.seasons.find((s) => s.id === "winter")!.note!, /^Changed in the app on 2026-12-11 from the city's page; fresno\.yaml says no watering 9 am to 6 pm\.$/);
  assert.equal(content.rules.seasons.find((s) => s.id === "winter")!.source, URL);
  assert.equal(after.applied.length, 1);
  assert.equal(after.pending.length, 2);

  // A World built on this content uses the approved rules.
  const world = new World(content, { weather: new Weather(36.72, -119.79, "/nonexistent-mpga-cache", true), clock: () => SUN_930 });
  assert.equal(world.state().rules.allowedNow, true);

  // A restart: fresh content from the file, same database.
  const again = setup(store);
  assert.equal(winter(again.content.rules).banned_hours.from, "10:00");

  const undone = watch.undo(banned.id);
  assert.equal(winter(content.rules).banned_hours.from, "09:00");
  assert.equal(undone.applied.length, 0);
  assert.equal(undone.recent[0].status, "undone");
  tick(WEEK);
  const next = await watch.run();
  assert.ok(!next.pending.some((c) => c.field === "banned"), "an undone change isn't offered again");
});

test("a declined change stays declined; a change the page no longer says is withdrawn", async () => {
  const { watch, tick, setPage, setReading, reads } = setup();
  const view = await watch.run();
  const odd = view.pending.find((c) => c.field === "odd")!;
  watch.decline(odd.id);
  assert.throws(() => watch.decline(odd.id), /waiting for a decision/);

  // The city fixes its page: one day a week again.
  tick(WEEK);
  setPage({ ok: true, status: 200, html: PAGE_FIXED });
  setReading(READ_FIXED);
  const fixed = await watch.run();
  assert.equal(reads.length, 2, "the text changed, so Claude reads it");
  assert.equal(fixed.pages[0].last?.changed, true);
  assert.deepEqual(fixed.pending.map((c) => c.field), ["banned"], "the even-days change is withdrawn; only the hours still differ");
  assert.equal(fixed.recent[0].id, odd.id);
  assert.equal(fixed.recent[0].status, "declined");
});

test("season dates and other notices are shown but can't be approved in the app", async () => {
  const { watch, setReading } = setup();
  setReading({
    seasons: [{ ...READ_FIXED.seasons[0], from: "12-1", to: "4-30", banned_from: "10:00", banned_to: "18:00" }],
    conflicts: [],
    other_rules: ["Stage 2 drought: no watering on Saturdays until further notice."],
  });
  const view = await watch.run();
  const dates = view.pending.find((c) => c.field === "dates")!;
  const notice = view.pending.find((c) => c.field === "notice")!;
  assert.equal(dates.from, "12-01");
  assert.match(dates.text, /from Dec 1 to Apr 30 that none of MPGA's seasons matches/);
  assert.equal(notice.text, "Stage 2 drought: no watering on Saturdays until further notice.");
  assert.throws(() => watch.approve(dates.id), /Season dates can't be changed in the app/);
  assert.throws(() => watch.approve(notice.id), /notice/);
  watch.decline(notice.id);
  assert.equal(watch.view().pending.length, 1);
});

test("a failed fetch is retried after 6 hours, and Claude being off is said plainly", async () => {
  const { watch, tick, setPage, setAi, reads } = setup();
  setPage({ ok: false, status: 503, error: "The city's site answered 503." });
  let view = await watch.run();
  assert.equal(view.pages[0].last?.status, "fetch_failed");
  assert.equal(watch.summary().problem, "MPGA couldn't read the city's watering page at its last check.");
  assert.equal(view.nextCheck, START + RETRY_AFTER);

  tick(RETRY_AFTER);
  setPage({ ok: true, status: 200, html: PAGE_DEC11 });
  setAi(false);
  view = await watch.run();
  assert.equal(view.pages[0].last?.status, "claude_off");
  assert.match(view.pages[0].last?.message ?? "", /Claude is off/);
  assert.equal(reads.length, 0);
  assert.equal(view.pending.length, 0);
  assert.equal(watch.summary().problem, undefined);

  // With Claude back, the same text is read (it was never compared).
  tick(WEEK);
  setAi(true);
  view = await watch.run();
  assert.equal(reads.length, 1);
  assert.equal(view.pending.length, 3);
});

test("Claude failing to read is recorded and retried", async () => {
  const { watch, setReading, tick } = setup();
  setReading(undefined);
  const view = await watch.run();
  assert.equal(view.pages[0].last?.status, "claude_failed");
  assert.equal(view.pages[0].last?.message, "Claude returned an error (529).");
  tick(RETRY_AFTER);
  assert.equal(watch.due(), true);
});
