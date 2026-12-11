import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { parseEcowitt } from "../src/adapters/ecowitt.js";
import { loadContent, ContentError } from "../src/content.js";
import { gatewayId, maskPasskey, rebuild, receive } from "../src/sensors/ingest.js";
import { probeSpans, spanAt } from "../src/sensors/probes.js";
import { bucketize, coverage, flagSeries, typicalInterval } from "../src/sensors/quality.js";
import { sensorRoutes } from "../src/sensors/routes.js";
import { SensorStore } from "../src/sensors/store.js";
import { series, toCsv } from "../src/sensors/view.js";
import { DAY, HOUR, MIN, fromLocal } from "../src/time.js";
import { content, makeWorld } from "./helpers.js";

const RULES = { token: "edison-demo" };
const PASSKEY = "0123456789ABCDEF0123456789ABCDEF";
const T0 = fromLocal(2026, 12, 15, 9, 0);

/** A form like the one a GW1100 posts. */
function form(at: number, probes: Record<number, [m: number, ad?: number, batt?: number]>, extra: Record<string, string> = {}) {
  const f: Record<string, string> = {
    PASSKEY, stationtype: "GW1100A_V2.3.4", runtime: "4000", dateutc: new Date(at).toISOString().slice(0, 19).replace("T", " "),
    tempinf: "68.4", humidityin: "44", freq: "915M", model: "GW1100A",
  };
  for (const [ch, [m, ad, batt]] of Object.entries(probes)) {
    f[`soilmoisture${ch}`] = String(m);
    if (ad !== undefined) f[`soilad${ch}`] = String(ad);
    if (batt !== undefined) f[`soilbatt${ch}`] = String(batt);
  }
  return new URLSearchParams({ ...f, ...extra }).toString();
}
const FORM = "application/x-www-form-urlencoded";
const post = (store: SensorStore, at: number, body: string, token = "edison-demo") => receive(store, RULES, { token, body, contentType: FORM, receivedAt: at });

test("the parser keeps every soil field the gateway sends", () => {
  const p = parseEcowitt(Object.fromEntries(new URLSearchParams(form(T0, { 1: [38, 223, 1.5], 12: [7, 96, 1.3] }, { soilmoisture3: "n/a", interval: "60" }))));
  assert.deepEqual(p.channels.get(1), { channel: 1, m: 38, ad: 223, battery: 1.5 });
  assert.deepEqual(p.channels.get(12), { channel: 12, m: 7, ad: 96, battery: 1.3 });
  assert.equal(p.channels.has(3), false);
  assert.match(p.problems[0], /soilmoisture3="n\/a" isn't a number/);
  assert.equal(p.gatewayTime, T0);
  assert.equal(p.intervalSeconds, 60);
  assert.equal(p.freq, "915M");
});

test("the endpoint saves the raw post first, then one reading per probe", () => {
  const store = new SensorStore(":memory:");
  const r = post(store, T0, form(T0, { 1: [38, 223, 1.5], 2: [22] }));
  assert.equal(r.httpStatus, 200);
  assert.equal(r.outcome, "ok");
  assert.equal(r.gateway, gatewayId(PASSKEY));
  const raw = store.latestRaw(1)[0];
  assert.equal(raw.status, "ok");
  assert.match(raw.body, /soilad1=223/);
  assert.equal(store.readings({ channel: 1 })[0].ad, 223);
  assert.equal(store.readings({ channel: 2 })[0].battery, null);
  assert.equal(store.gateways()[0].model, "GW1100A");
  assert.match(maskPasskey(raw.body), /^PASSKEY=•••&/);
});

test("wrong token, wrong format, missing fields and unknown gateways are turned away", () => {
  const store = new SensorStore(":memory:");
  assert.equal(post(store, T0, form(T0, { 1: [38] }), "guess").httpStatus, 403);
  assert.equal(store.latestRaw(1)[0].body, "", "a stranger's post isn't kept");
  assert.equal(receive(store, RULES, { token: "edison-demo", body: "{}", contentType: "application/json", receivedAt: T0 }).httpStatus, 415);
  const noKey = post(store, T0, "soilmoisture1=30&dateutc=2026-12-15+17:00:00");
  assert.equal(noKey.httpStatus, 400);
  assert.match(noKey.reason!, /PASSKEY/);
  assert.equal(post(store, T0, `PASSKEY=${PASSKEY}&soilmoisture1=30`).reason, "no dateutc");
  const locked = receive(store, { token: "edison-demo", allow: ["00000000"] }, { token: "edison-demo", body: form(T0, { 1: [30] }), contentType: FORM, receivedAt: T0 });
  assert.equal(locked.httpStatus, 403);
  assert.equal(store.readings({ channel: 1 }).length, 0);
  assert.equal(store.rawCounts().rejected, 5);
});

test("repeated posts are kept in the archive but not counted twice", () => {
  const store = new SensorStore(":memory:");
  post(store, T0, form(T0, { 1: [38] }));
  assert.equal(post(store, T0 + 30_000, form(T0, { 1: [38] })).outcome, "duplicate", "same gateway time");
  assert.equal(post(store, T0 + 5_000, form(T0 + 5_000, { 1: [38] })).outcome, "duplicate", "5 s later");
  assert.equal(post(store, T0 + MIN, form(T0 + MIN, { 1: [37] })).outcome, "ok");
  assert.equal(store.readings({ channel: 1 }).length, 2);
  assert.equal(store.rawCounts().duplicate, 2);
});

test("rebuild re-reads the archive and gets the same readings", () => {
  const store = new SensorStore(":memory:");
  for (let i = 0; i < 5; i++) post(store, T0 + i * MIN, form(T0 + i * MIN, { 1: [30 - i, 200], 2: [40] }));
  post(store, T0 + 5 * MIN, form(T0 + 4 * MIN, { 1: [26] }));   // duplicate
  post(store, T0, "x", "guess");                                 // rejected, nothing to re-read
  const before = store.readings({ channel: 1 }).map((r) => [r.receivedAt, r.m]);
  const counts = rebuild(store, RULES);
  assert.deepEqual(counts, { received: 0, ok: 5, duplicate: 1, rejected: 1, error: 0 });
  assert.deepEqual(store.readings({ channel: 1 }).map((r) => [r.receivedAt, r.m]), before);
});

test("quality flags: out of soil, sudden drops, stuck probes, low battery, gateway clock", () => {
  const s = [
    { t: 0, m: 40, battery: 1.5, gatewayAt: 0 },
    { t: 5 * MIN, m: 60, battery: 1.5, gatewayAt: 5 * MIN },     // a quick rise is watering: fine
    { t: 9 * MIN, m: 30, battery: 1.2, gatewayAt: 20 * MIN },    // fell 30 points in 4 minutes; low battery; clock off
    { t: 60 * MIN, m: 0, battery: 1.5, gatewayAt: 60 * MIN },    // out of the soil
  ];
  assert.deepEqual(flagSeries(s), [[], [], ["lowbatt", "clock", "jump"], ["range"]]);
  const flat = Array.from({ length: 80 }, (_, i) => ({ t: i * HOUR, m: 31 }));
  assert.ok(flagSeries(flat).at(-1)!.includes("stuck"));
  assert.ok(!flagSeries(flat.slice(0, 60)).at(-1)!.includes("stuck"), "2½ days isn't stuck yet");
});

test("coverage and upload interval come from the posts that arrived", () => {
  const times = Array.from({ length: 50 }, (_, i) => i * MIN).filter((t) => t < 20 * MIN || t >= 30 * MIN);
  assert.equal(typicalInterval(times), MIN);
  assert.equal(coverage(times, MIN, 0, 50 * MIN), 40 / 50);
  const days = bucketize([{ t: fromLocal(2026, 12, 14, 23, 50), m: 30 }, { t: fromLocal(2026, 12, 15, 0, 10), m: 40 }, { t: fromLocal(2026, 12, 15, 9), m: 50 }], [[], [], []], "1d");
  assert.deepEqual(days.map((d) => [d.t, d.count, d.mean]), [[fromLocal(2026, 12, 14), 1, 30], [fromLocal(2026, 12, 15), 2, 45]], "days run midnight to midnight, Fresno time");
});

test("a moved probe's old readings stay with its old zone", () => {
  const spans = probeSpans([
    { channel: 1, zone: "garden", since: fromLocal(2026, 12, 14) },
    { channel: 1, zone: "quad-lawn", since: fromLocal(2026, 12, 20, 10, 0), depth_in: 4 },
    { channel: 2, zone: "courtyard", since: fromLocal(2026, 12, 14), until: fromLocal(2026, 12, 16) },
  ]);
  assert.equal(spanAt(spans, 1, fromLocal(2026, 12, 20, 9, 59))?.zone, "garden");
  assert.equal(spanAt(spans, 1, fromLocal(2026, 12, 20, 10, 0))?.zone, "quad-lawn");
  assert.equal(spanAt(spans, 2, fromLocal(2026, 12, 17)), undefined);

  const store = new SensorStore(":memory:");
  for (const day of [15, 19, 21, 22]) { const t = fromLocal(2026, 12, day, 12); post(store, t, form(t, { 1: [day] })); }
  const garden = series(store, spans, { zone: "garden", from: 0, to: Infinity });
  assert.deepEqual(garden.map((p) => p.m), [15, 19]);
  assert.deepEqual(series(store, spans, { zone: "quad-lawn", from: 0, to: Infinity }).map((p) => [p.m, p.zone]), [[21, "quad-lawn"], [22, "quad-lawn"]]);
  const csv = toCsv(garden, "raw").split("\n");
  assert.equal(csv[0], "time_fresno,time_utc,gateway_time_utc,channel,zone,moisture_pct,soil_ad,battery_v,flags");
  assert.match(csv[1], /^2026-12-15 12:00:00,2026-12-15 20:00:00,2026-12-15 20:00:00,1,garden,15,,,$/);
});

test("sensors.yaml mistakes are explained in plain words", async () => {
  const { cpSync, mkdtempSync: mk, readFileSync, writeFileSync } = await import("node:fs");
  const { CONTENT_DIR } = await import("../src/content.js");
  const dir = mk(path.join(tmpdir(), "mpga-content-"));
  cpSync(CONTENT_DIR, dir, { recursive: true });
  const file = path.join(dir, "sensors.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace("zone: courtyard,", "zone: patio,").replace('since: "2026-12-01", depth_in: 6', 'since: "Dec 1", depth_in: 6'));
  assert.throws(() => loadContent(dir), (e: Error) => e instanceof ContentError && /since: use "YYYY-MM-DD"/.test(e.message));
  writeFileSync(file, readFileSync(file, "utf8").replace('since: "Dec 1"', 'since: "2026-12-01 07:30"'));
  assert.throws(() => loadContent(dir), /zone "patio" isn't in yard.yaml/);
});

test("live readings and calibrations survive a restart", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mpga-db-")), "mpga.db");
  let store = new SensorStore(file);
  const a = makeWorld(T0, store);
  for (let i = 0; i < 3; i++) {
    const r = post(store, a.now(), form(a.now(), { 1: [41 + i, 250, 1.6] }));
    a.world.ingest(r.post!);
    a.tick(MIN);
  }
  a.world.calibrate("garden", 44);
  store.close();

  store = new SensorStore(file);
  const b = makeWorld(T0 + 5 * MIN, store);
  const garden = b.world.state().zones.find((z) => z.id === "garden")!;
  assert.equal(garden.source, "live");
  assert.equal(garden.moisture, 43);
  assert.equal(garden.full, 44);
  assert.equal(garden.channel, 1);
  assert.equal(b.world.zones.get("garden")!.readings.length, 3, "no simulated readings mixed in");
  assert.equal(b.world.state().zones.find((z) => z.id === "front-lawn")!.source, "sim");
  store.close();
});

test("a probe pulled out of the soil raises D3", () => {
  const store = new SensorStore(":memory:");
  const { world, now, tick } = makeWorld(T0, store);
  for (const m of [35, 35, 0]) { world.ingest(post(store, now(), form(now(), { 1: [m] })).post!); tick(2 * MIN); }
  const d3 = world.insights().find((i) => i.key === "D3:garden");
  assert.ok(d3, "expected D3");
  assert.match(d3.summary, /reads 0%: is it out of the soil\?/);
  assert.ok(world.state().quests.some((q) => q.id === "D3:garden"));
});

test("the read API serves organised data and a CSV", async () => {
  const store = new SensorStore(":memory:");
  const { world, now, tick } = makeWorld(T0, store);
  const app = new Hono();
  app.onError((err, c) => c.json({ error: err.message }, 400));
  sensorRoutes(app, { store, content, world: () => world, gateway: RULES, realNow: now });

  for (let i = 0; i < 90; i++) {
    const res = await app.request("/e/edison-demo", { method: "POST", headers: { "Content-Type": FORM }, body: form(now(), { 1: [40 - Math.floor(i / 30), 230, 1.5], 9: [12] }) });
    assert.equal(res.status, 200);
    tick(MIN);
  }
  assert.equal((await app.request("/e/nope", { method: "POST", headers: { "Content-Type": FORM }, body: "a=1" })).status, 403);
  assert.equal(world.state().zones.find((z) => z.id === "garden")!.source, "live");

  const s = await (await app.request("/api/sensors")).json() as any;
  assert.equal(s.gateways[0].id, gatewayId(PASSKEY));
  assert.equal(s.gateways[0].intervalSeconds, 60);
  const ch1 = s.channels.find((c: any) => c.channel === 1);
  assert.equal(ch1.zone, "garden");
  assert.equal(ch1.last.m, 38);
  assert.equal(ch1.coverage24h, 1);
  assert.equal(s.channels.find((c: any) => c.channel === 9).zone, null);
  assert.ok(s.channels.some((c: any) => c.channel === 4 && c.last === null), "channels from sensors.yaml are listed before they report");

  const hourly = await (await app.request("/api/sensors/readings?zone=garden&every=1h")).json() as any;
  assert.deepEqual(hourly.points.map((p: any) => p.count), [60, 30]);
  const raw = await (await app.request("/api/sensors/readings?channel=1&every=raw")).json() as any;
  assert.equal(raw.points.length, 90);
  assert.equal((await app.request("/api/sensors/readings?every=week")).status, 400);

  const csv = await app.request("/api/sensors/export.csv?every=1h");
  assert.match(csv.headers.get("content-type")!, /text\/csv/);
  const lines = (await csv.text()).trim().split("\n");
  assert.equal(lines.length, 1 + 2 + 2, "header, then 2 hours each for channels 1 and 9");
  assert.ok(!lines.join().includes(PASSKEY));

  const rawPosts = await (await app.request("/api/sensors/raw?limit=2")).json() as any;
  assert.equal(rawPosts.posts[0].status, "rejected");
  assert.match(rawPosts.posts[1].body, /PASSKEY=•••/);
});
