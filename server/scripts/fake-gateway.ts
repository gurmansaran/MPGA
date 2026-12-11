// A pretend Ecowitt gateway, for testing the server before the hardware arrives.
// It posts the same kind of form a GW1100 sends, with slowly drying probes.
//
//   npm run fake-gateway                                   one probe on channel 1, every 60 s, to the laptop
//   npm run fake-gateway -- --channels 1,2 --every 20
//   npm run fake-gateway -- --pour 3                       "water" every probe 3 minutes in
//   npm run fake-gateway -- --url http://mpga-edison.fly.dev/e/<token> --count 5
//
// Options: --url, --channels, --every (seconds), --pour (minutes after start; a
// comma list for several), --count (stop after this many posts), --start
// (starting moisture %), --battery (volts), --passkey.

import { parseArgs } from "node:util";

const { values: o } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:8787/e/edison-demo" },
    channels: { type: "string", default: "1" },
    every: { type: "string", default: "60" },
    pour: { type: "string" },
    count: { type: "string" },
    start: { type: "string", default: "30" },
    battery: { type: "string", default: "1.5" },
    passkey: { type: "string", default: "FAKE0123456789ABCDEF0123456789AB" },
  },
});

const channels = o.channels!.split(",").map(Number).filter((n) => n >= 1 && n <= 16);
const everyMs = Math.max(1, Number(o.every)) * 1000;
const pours = (o.pour ?? "").split(",").filter(Boolean).map((m) => Number(m) * 60_000);
const count = o.count ? Number(o.count) : Infinity;
const startedAt = Date.now();

// Each probe: a true moisture level that dries slowly, read as a whole number like a real WH51.
const probes = channels.map((ch, i) => ({ ch, m: Number(o.start) + i * 4, battery: Number(o.battery) }));
const poured = new Set<number>();

function body(): string {
  const now = new Date();
  const elapsed = now.getTime() - startedAt;
  pours.forEach((at, i) => {
    if (elapsed >= at && !poured.has(i)) { poured.add(i); for (const p of probes) p.m = Math.min(55, p.m + 20); console.log("(pour: +20 points)"); }
  });
  const f: Record<string, string> = {
    PASSKEY: o.passkey!,
    stationtype: "GW1100A_V2.3.4",
    runtime: String(Math.round(elapsed / 1000)),
    heap: "112000",
    dateutc: now.toISOString().slice(0, 19).replace("T", " "),
    tempinf: "68.4",
    humidityin: "44",
    baromrelin: "30.012",
    baromabsin: "29.703",
  };
  for (const p of probes) {
    p.m = Math.max(1, p.m - 0.02 + (Math.random() - 0.5) * 0.2);   // drying, plus a little noise
    p.battery = Math.max(1.0, p.battery - 0.00001);
    const m = Math.round(p.m);
    f[`soilmoisture${p.ch}`] = String(m);
    f[`soilad${p.ch}`] = String(Math.round(70 + m * 3.8));            // made up: real units aren't documented
    f[`soilbatt${p.ch}`] = p.battery.toFixed(1);
  }
  f.freq = "915M";
  f.model = "GW1100A";
  return new URLSearchParams(f).toString();
}

let sent = 0;
async function post() {
  const b = body();
  try {
    const res = await fetch(o.url!, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: b });
    const text = await res.text();
    const readings = probes.map((p) => `ch${p.ch} ${Math.round(p.m)}%`).join(", ");
    console.log(`${new Date().toLocaleTimeString()}  ${res.status} ${text.slice(0, 60)}  ${readings}`);
  } catch (e) {
    console.log(`${new Date().toLocaleTimeString()}  couldn't reach ${o.url}: ${(e as Error).message}`);
  }
  if (++sent >= count) process.exit(0);
}

console.log(`Pretend gateway → ${o.url}, channels ${channels.join(", ")}, every ${everyMs / 1000} s. Ctrl+C to stop.`);
await post();
setInterval(post, everyMs);
