// MPGA server: one laptop runs this, the phone app talks to it over Wi-Fi, and
// the Ecowitt gateway posts sensor readings to /e/<token>.

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiAvailable, ask, explain, extractRules, type ChatTurn } from "./ai/claude.js";
import { ContentError, loadContent, type Content } from "./content.js";
import { checkRun } from "./core/rules.js";
import { MIN, addDaysKey, dateKey } from "./time.js";
import { Weather } from "./weather.js";
import { World } from "./world.js";

const PORT = Number(process.env.PORT ?? 8787);
const here = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE = process.env.MPGA_OFFLINE === "1";

let content: Content;
try {
  content = loadContent();
} catch (e) {
  if (e instanceof ContentError) { console.error(`\n${e.message}\n`); process.exit(1); }
  throw e;
}

const { lat, lon } = content.yard.location;
const weather = new Weather(lat, lon, path.resolve(here, "../.cache"), OFFLINE);
await weather.refresh();
let world = new World(content, { weather });
setInterval(() => world.advance(), MIN);
setInterval(() => void weather.refresh(), 3 * 60 * MIN);

/** The request's JSON body, or {} when there isn't one. */
type Body = Record<string, any>;
const readBody = async (c: { req: { json: () => Promise<unknown> } }): Promise<Body> => {
  const b = await c.req.json().catch(() => ({}));
  return b && typeof b === "object" ? (b as Body) : {};
};

const app = new Hono();
app.use("/api/*", cors());
app.onError((err, c) => c.json({ error: err.message }, 400));

app.get("/", (c) => c.text("MPGA server is running. The app reads /api/state."));
app.get("/api/state", (c) => c.json({ ...world.state(), ai: { available: aiAvailable() } }));

app.get("/api/zones/:id/history", (c) => {
  const h = world.history(c.req.param("id"), Number(c.req.query("days") ?? 14));
  return h ? c.json(h) : c.json({ error: "No such zone" }, 404);
});

app.post("/api/zones/:id/calibrate", async (c) => {
  const body = await readBody(c);
  return c.json({ full: world.calibrate(c.req.param("id"), typeof body.full === "number" ? body.full : undefined) });
});

app.post("/api/zones/:id/test-run", async (c) => {
  const body = await readBody(c);
  const run = world.testRun(c.req.param("id"), typeof body.minutes === "number" ? body.minutes : undefined);
  return c.json({ run });
});

app.get("/api/rules", (c) => c.json({ rules: content.rules, sourceText: content.rulesSourceText, today: world.state().rules }));
app.post("/api/rules/check", async (c) => {
  const { start, minutes } = await readBody(c);
  return c.json(checkRun(content.rules, world.parity, Number(start), Number(minutes ?? 15)));
});
app.post("/api/rules/extract", async (c) => {
  const body = await readBody(c);
  return c.json(await extractRules(content, typeof body.text === "string" && body.text.trim() ? body.text : content.rulesSourceText));
});

app.post("/api/proposals/:id/approve", (c) => {
  const p = world.proposals().find((x) => x.id === c.req.param("id"));
  if (!p) return c.json({ error: "That proposal is gone (already handled or out of date)" }, 404);
  world.approve(p);
  return c.json({ ok: true });
});
app.post("/api/proposals/:id/decline", (c) => { world.decline(c.req.param("id")); return c.json({ ok: true }); });

app.post("/api/quests/:id/done", (c) => c.json({ quest: world.questDone(c.req.param("id")) }));

app.get("/api/insights/:key/explain", async (c) => {
  const insight = world.insights().find((i) => i.key === c.req.param("key"));
  if (!insight) return c.json({ error: "No such finding right now" }, 404);
  const zoneName = insight.zoneId ? world.zoneConfig(insight.zoneId)?.name : undefined;
  return c.json(await explain(insight, content, zoneName));
});

app.post("/api/ask", async (c) => {
  const body = await readBody(c);
  const history: ChatTurn[] = Array.isArray(body.history) ? body.history.filter((t: ChatTurn) => (t.role === "user" || t.role === "assistant") && typeof t.text === "string") : [];
  return c.json(await ask(world, String(body.question ?? "").slice(0, 2000), history));
});

app.get("/api/controller/log", (c) => c.json({ log: [...world.log].reverse().slice(0, 100) }));

// Demo controls: time travel, weather and pretend faults.
app.post("/api/demo/:action", async (c) => {
  const body = await readBody(c);
  switch (c.req.param("action")) {
    case "fast-forward": world.fastForward(Math.min(24 * 14, Math.max(1, Number(body.hours ?? 24)))); break;
    case "rain-tomorrow": {
      const key = addDaysKey(dateKey(world.now()), 1);
      weather.override(key, body.off ? null : { rainIn: 0.6, rainChance: 90 });
      break;
    }
    case "break-head": world.sim.breakHead(String(body.zoneId)); break;
    case "fix-head": world.sim.fixHead(String(body.zoneId)); break;
    case "reset": weather.clearOverrides(); world = new World(content, { weather }); break;
    default: return c.json({ error: "Unknown demo action" }, 404);
  }
  return c.json({ ok: true, now: world.now() });
});

// The Ecowitt gateway: Weather Services > Customized > Ecowitt protocol, path /e/<token>.
const gateway = async (c: any) => {
  if (c.req.param("token") !== content.yard.gateway.token) return c.text("wrong token", 403);
  const form = await c.req.parseBody();
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(form)) if (typeof v === "string") fields[k] = v;
  const result = world.ingest(fields);
  console.log(`gateway: ${result.updated.length ? "updated " + result.updated.join(", ") : "no mapped channels"}${result.unmapped.length ? `; unmapped channels ${result.unmapped.join(", ")}` : ""}`);
  return c.text("ok");
};
app.post("/e/:token", gateway);
app.post("/e/:token/", gateway);

serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" }, () => {
  const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);
  console.log(`\nMPGA server on port ${PORT}`);
  for (const ip of ips) console.log(`  App:     http://${ip}:${PORT}\n  Gateway: server ${ip}, port ${PORT}, path /e/${content.yard.gateway.token}`);
  console.log(`  Weather: ${weather.status.source}${weather.status.error ? ` (${weather.status.error})` : ""}`);
  console.log(`  Claude:  ${aiAvailable() ? "on" : "off (set ANTHROPIC_API_KEY to turn on)"}\n`);
});
