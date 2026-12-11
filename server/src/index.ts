// MPGA server: runs on a laptop for the demo, or on a hosted machine around the
// clock. The phone app talks to it, and the Ecowitt gateway posts sensor
// readings to /e/<token>.
//
// Settings (environment variables, all optional on a laptop):
//   PORT                 default 8787
//   MPGA_DATA            folder for the sensor database (default server/data)
//   MPGA_GATEWAY_TOKEN   the secret in the gateway's path (default: yard.yaml's gateway.token)
//   MPGA_APP_TOKEN       if set, the app must send it ("Server token" in Settings)
//   MPGA_DEMO=0          turns the demo controls (time travel, pretend faults) off
//   MPGA_OFFLINE=1       no weather download, no weekly check of the city's pages
//   MPGA_RULE_CHECK=0    no weekly check of the city's pages
//   ANTHROPIC_API_KEY    turns Claude on

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiAvailable, ask, explain, extractRules, rulesReader, type ChatTurn } from "./ai/claude.js";
import { ContentError, loadContent, type Content } from "./content.js";
import { checkRun } from "./core/rules.js";
import { RuleWatch } from "./rules/watch.js";
import { sameSecret } from "./sensors/ingest.js";
import { sensorRoutes } from "./sensors/routes.js";
import { SensorStore } from "./sensors/store.js";
import { MIN, addDaysKey, dateKey, formatWhen } from "./time.js";
import { Weather } from "./weather.js";
import { World } from "./world.js";

const PORT = Number(process.env.PORT ?? 8787);
const here = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE = process.env.MPGA_OFFLINE === "1";
const DEMO = process.env.MPGA_DEMO !== "0";
const APP_TOKEN = process.env.MPGA_APP_TOKEN || undefined;

let content: Content;
try {
  content = loadContent();
} catch (e) {
  if (e instanceof ContentError) { console.error(`\n${e.message}\n`); process.exit(1); }
  throw e;
}

const gatewayToken = process.env.MPGA_GATEWAY_TOKEN || content.yard.gateway.token;
const store = new SensorStore();
const { lat, lon } = content.yard.location;
const weather = new Weather(lat, lon, path.resolve(here, "../.cache"), OFFLINE);
await weather.refresh();
// Once a week: read the city's watering pages and show any difference for a person to decide.
// (It also puts changes approved earlier into the rules, so it starts before the World.)
const ruleWatch = new RuleWatch({ store, content, read: rulesReader(content), aiAvailable });
if (!OFFLINE && process.env.MPGA_RULE_CHECK !== "0") ruleWatch.start();
let world = new World(content, { weather, store });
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

// On a hosted server anyone can reach /api, so the app must show the token.
// (The CSV export also takes ?token=, so a browser can download it.)
app.use("/api/*", async (c, next) => {
  if (!APP_TOKEN || c.req.method === "OPTIONS") return next();
  const given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? (c.req.path === "/api/sensors/export.csv" ? c.req.query("token") : undefined) ?? "";
  if (!sameSecret(given, APP_TOKEN)) return c.json({ error: "This server needs its token: add it in Settings" }, 401);
  return next();
});

// Claude costs money per question: at most 30 calls per 10 minutes from one address.
const calls = new Map<string, number[]>();
const claudeLimit = async (c: any, next: () => Promise<void>) => {
  const who = c.req.header("fly-client-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now();
  const recent = (calls.get(who) ?? []).filter((t) => now - t < 10 * MIN);
  if (recent.length >= 30) return c.json({ error: "Too many questions for Claude just now: try again in a few minutes" }, 429);
  recent.push(now);
  calls.set(who, recent);
  return next();
};
app.use("/api/ask", claudeLimit);
app.use("/api/rules/extract", claudeLimit);
app.use("/api/rules/watch/check", claudeLimit);
app.use("/api/insights/:key/explain", claudeLimit);

app.get("/", (c) => c.text("MPGA server is running. The app reads /api/state."));
app.get("/api/state", (c) => c.json({ ...world.state(), ai: { available: aiAvailable() }, demo: DEMO, ruleWatch: ruleWatch.summary() }));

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

app.get("/api/rules", (c) => c.json({ rules: content.rules, fileRules: content.fileRules, sourceText: content.rulesSourceText, today: world.state().rules, watch: ruleWatch.view() }));
app.post("/api/rules/check", async (c) => {
  const { start, minutes } = await readBody(c);
  return c.json(checkRun(content.rules, world.parity, Number(start), Number(minutes ?? 15)));
});
// The weekly check of the city's pages, and what a person decided about each difference.
app.get("/api/rules/watch", (c) => c.json(ruleWatch.view()));
app.post("/api/rules/watch/check", async (c) => c.json(await ruleWatch.run()));
app.post("/api/rules/changes/:id/approve", (c) => c.json(ruleWatch.approve(Number(c.req.param("id")))));
app.post("/api/rules/changes/:id/decline", (c) => c.json(ruleWatch.decline(Number(c.req.param("id")))));
app.post("/api/rules/changes/:id/undo", (c) => c.json(ruleWatch.undo(Number(c.req.param("id")))));
app.post("/api/rules/extract", async (c) => {
  const body = await readBody(c);
  return c.json(await extractRules(content, typeof body.text === "string" && body.text.trim() ? body.text : content.rulesSourceText));
});

// "MPGA suggests": recommendations a person approves. Approving sends the
// recommendation's command through the safety checks to the timer.
const recommendations = () => world.proposals().map((p) => ({ ...p, when: formatWhen(p.runStart) }));
const approveRoute = (c: any) => {
  const p = world.proposals().find((x) => x.id === c.req.param("id"));
  if (!p) return c.json({ error: "That suggestion is gone (already handled or out of date)" }, 404);
  const command = world.approve(p);
  return c.json({ ok: command.status !== "blocked" && command.status !== "failed", command });
};
const declineRoute = (c: any) => { world.decline(c.req.param("id")); return c.json({ ok: true }); };
app.get("/api/recommendations", (c) => c.json({ recommendations: recommendations() }));
app.post("/api/recommendations/:id/approve", approveRoute);
app.post("/api/recommendations/:id/decline", declineRoute);
app.post("/api/proposals/:id/approve", approveRoute);   // older name, kept for the app
app.post("/api/proposals/:id/decline", declineRoute);

// Commands sent to the timer, newest first. A person can also stop everything or pause for rain.
app.get("/api/commands", (c) => c.json({ commands: world.commandList(Number(c.req.query("limit") ?? 50)) }));
app.post("/api/commands/:id/cancel", (c) => c.json({ ok: true, command: world.cancel(c.req.param("id")) }));
app.post("/api/commands", async (c) => {
  const body = await readBody(c);
  const spec = body.kind === "stop_all" ? { kind: "stop_all" as const }
    : body.kind === "rain_delay" ? { kind: "rain_delay" as const, hours: Number(body.hours ?? 48) }
    : undefined;
  if (!spec) return c.json({ error: "Send {kind: 'stop_all'} or {kind: 'rain_delay', hours}" }, 400);
  const command = world.command(spec);
  return c.json({ ok: command.status !== "blocked" && command.status !== "failed", command });
});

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
  if (!DEMO) return c.json({ error: "Demo controls are off on this server (MPGA_DEMO=0)" }, 403);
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
    case "reset": weather.clearOverrides(); world = new World(content, { weather, store }); break;
    default: return c.json({ error: "Unknown demo action" }, 404);
  }
  return c.json({ ok: true, now: world.now() });
});

// The Ecowitt gateway (Weather Services > Customized > Ecowitt protocol, path /e/<token>)
// and the sensor data API.
sensorRoutes(app, { store, content, world: () => world, gateway: { token: gatewayToken, allow: content.yard.gateway.allow } });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => { ruleWatch.stop(); store.close(); process.exit(0); });
}

serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" }, () => {
  const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);
  console.log(`\nMPGA server on port ${PORT}`);
  const shownToken = process.env.MPGA_GATEWAY_TOKEN ? "<MPGA_GATEWAY_TOKEN>" : gatewayToken;
  for (const ip of ips) console.log(`  App:     http://${ip}:${PORT}\n  Gateway: server ${ip}, port ${PORT}, path /e/${shownToken}`);
  console.log(`  Data:    ${store.file}`);
  console.log(`  Demo controls: ${DEMO ? "on" : "off"}; app token: ${APP_TOKEN ? "required" : "not required"}`);
  console.log(`  Weather: ${weather.status.source}${weather.status.error ? ` (${weather.status.error})` : ""}`);
  console.log(`  Claude:  ${aiAvailable() ? "on" : "off (set ANTHROPIC_API_KEY to turn on)"}\n`);
});
