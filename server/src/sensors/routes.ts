// HTTP routes for sensor data: the gateway's upload endpoint, and the read API
// the app (and students' spreadsheets) use.
//
//   POST /e/<token>                 the gateway posts here (Ecowitt protocol)
//   GET  /api/sensors               gateways and probes: last reading, battery, coverage, flags
//   GET  /api/sensors/readings      ?zone=garden or ?channel=1, &from=&to= (ms or YYYY-MM-DD), &every=raw|5m|1h|1d
//   GET  /api/sensors/export.csv    the same, as a spreadsheet
//   GET  /api/sensors/raw?limit=50  the newest raw posts, PASSKEY hidden (for debugging the gateway)

import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Content } from "../content.js";
import { DAY, addDaysKey, keyToMs } from "../time.js";
import type { World } from "../world.js";
import { MAX_BODY_BYTES, receive, type GatewayRules } from "./ingest.js";
import type { Every } from "./quality.js";
import type { SensorStore } from "./store.js";
import { aggregate, knownChannels, overview, rawPosts, series, toCsv, type SeriesPoint } from "./view.js";

export interface SensorDeps {
  store: SensorStore;
  content: Content;
  world: () => World;          // a function: the demo's "reset" swaps the World
  gateway: GatewayRules;
  realNow?: () => number;
}

const MAX_POINTS = 20_000;
const MAX_CSV_ROWS = 500_000;

/** "1765000000000" or "2026-12-14" (Fresno time; as an end date it includes that whole day). */
function parseTime(v: string | undefined, end: boolean): number | undefined {
  if (!v) return undefined;
  if (/^\d{10,}$/.test(v)) return Number(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return keyToMs(end ? addDaysKey(v, 1) : v);
  throw new Error(`"${v}" isn't a time: use a date like 2026-12-14 or milliseconds`);
}

function query(c: Context, deps: SensorDeps, now: number) {
  const q = c.req.query();
  const every = (q.every ?? "1h") as Every;
  if (!["raw", "5m", "1h", "1d"].includes(every)) throw new Error(`every must be raw, 5m, 1h or 1d`);
  const to = parseTime(q.to, true) ?? now + 1;
  const from = parseTime(q.from, false) ?? to - 7 * DAY;
  if (from >= to) throw new Error("from must be before to");
  let channel: number | undefined;
  if (q.channel !== undefined) {
    channel = Number(q.channel);
    if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new Error("channel must be 1 to 16");
  }
  const zone = q.zone;
  if (zone !== undefined && !deps.content.yard.zones.some((z) => z.id === zone)) throw new Error(`No zone "${zone}"`);
  const spans = deps.world().spans;
  const points: SeriesPoint[] = channel !== undefined || zone !== undefined
    ? series(deps.store, spans, { channel, zone, from, to })
    : knownChannels(deps.store, spans).flatMap((ch) => series(deps.store, spans, { channel: ch, from, to })).sort((a, b) => a.receivedAt - b.receivedAt);
  return { every, from, to, channel: channel ?? null, zone: zone ?? null, points };
}

export function sensorRoutes(app: Hono, deps: SensorDeps) {
  const now = deps.realNow ?? Date.now;

  // ---- the gateway ----
  const upload = async (c: Context) => {
    const result = receive(deps.store, deps.gateway, {
      token: c.req.param("token") ?? "",
      body: await c.req.text(),
      contentType: c.req.header("content-type"),
      receivedAt: now(),
    });
    let note = "";
    if (result.outcome === "ok" && result.post) {
      const r = deps.world().ingest(result.post);
      note = `${r.updated.length ? "updated " + r.updated.join(", ") : "no zone probes"}${r.unmapped.length ? `; channel ${r.unmapped.join(", ")} not in sensors.yaml` : ""}`;
    }
    console.log(`gateway ${result.gateway ?? "?"}: post ${result.rawId} ${result.outcome}${result.reason ? ` (${result.reason})` : ""}${note ? `: ${note}` : ""}`);
    return c.text(result.httpStatus === 200 ? "ok" : (result.reason ?? "rejected"), result.httpStatus);
  };
  const limit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.text("too large", 413) });
  app.post("/e/:token", limit, upload);
  app.post("/e/:token/", limit, upload);

  // ---- organised data ----
  app.get("/api/sensors", (c) => c.json(overview(deps.store, deps.content, deps.world().spans, now())));

  app.get("/api/sensors/readings", (c) => {
    const { points, ...q } = query(c, deps, now());
    if (q.every === "raw") {
      return c.json({
        ...q, truncated: points.length > MAX_POINTS,
        points: points.slice(-MAX_POINTS).map((p) => ({ t: p.receivedAt, gatewayT: p.gatewayAt, channel: p.channel, zone: p.zone, m: p.m, ad: p.ad, battery: p.battery, flags: p.flags })),
      });
    }
    return c.json({ ...q, points: aggregate(points, q.every) });
  });

  app.get("/api/sensors/export.csv", (c) => {
    const q = query(c, deps, now());
    if (q.points.length > MAX_CSV_ROWS) throw new Error(`That's ${q.points.length} readings: pick a shorter time range or every=1h`);
    const name = `mpga-${q.zone ?? (q.channel ? `ch${q.channel}` : "all")}-${q.every}.csv`;
    return c.body(toCsv(q.points, q.every), 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` });
  });

  app.get("/api/sensors/raw", (c) => {
    const n = Math.min(500, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    return c.json({ posts: rawPosts(deps.store, n) });
  });
}
