// Organised views of the stored sensor data: per probe or per zone, raw or
// averaged, with quality flags, plus the Sensors screen summary and CSV export.

import type { Content } from "../content.js";
import { DAY, TZ, addDaysKey, dateKey, formatWhen } from "../time.js";
import { maskPasskey } from "./ingest.js";
import { spanAt, spansForZone, type ProbeSpan } from "./probes.js";
import { FLAG_TEXT, bucketize, coverage, dailyCoverage, flagSeries, typicalInterval, type Every, type FlagKind } from "./quality.js";
import type { SensorStore, StoredReading } from "./store.js";

export interface SeriesPoint extends StoredReading { zone: string | null; flags: FlagKind[] }

/** Readings for one channel, or for whichever probes sat in a zone over time, oldest first. */
export function series(store: SensorStore, spans: ProbeSpan[], q: { channel?: number; zone?: string; from: number; to: number }): SeriesPoint[] {
  const pieces = q.channel !== undefined
    ? [{ channel: q.channel, from: q.from, to: q.to }]
    : spansForZone(spans, q.zone ?? "").map((s) => ({ channel: s.channel, from: Math.max(s.from, q.from), to: Math.min(s.to, q.to) })).filter((p) => p.to > p.from);
  const out: SeriesPoint[] = [];
  for (const p of pieces) {
    // Flags look back: up to 3 days for "stuck", 10 minutes for "jump".
    const rows = store.readings({ channel: p.channel, from: p.from - 3 * DAY, to: p.to });
    const flags = flagSeries(rows.map((r) => ({ t: r.receivedAt, m: r.m, battery: r.battery, gatewayAt: r.gatewayAt })));
    rows.forEach((r, i) => {
      if (r.receivedAt >= p.from) out.push({ ...r, zone: spanAt(spans, r.channel, r.receivedAt)?.zone ?? null, flags: flags[i] });
    });
  }
  return out.sort((a, b) => a.receivedAt - b.receivedAt || a.channel - b.channel);
}

export const aggregate = (points: SeriesPoint[], every: Exclude<Every, "raw">) =>
  bucketize(points.map((p) => ({ t: p.receivedAt, m: p.m, battery: p.battery })), points.map((p) => p.flags), every);

/** Every channel that has data or a line in sensors.yaml. */
export function knownChannels(store: SensorStore, spans: ProbeSpan[]) {
  return [...new Set([...store.latestByChannel().map((r) => r.channel), ...spans.map((s) => s.channel)])].sort((a, b) => a - b);
}

/** Everything the Sensors screen shows. */
export function overview(store: SensorStore, content: Content, spans: ProbeSpan[], now: number) {
  const allow = content.yard.gateway.allow;
  const gateways = store.gateways().map((g) => {
    const times = store.postTimes(g.id, now - DAY);
    const interval = g.intervalSeconds ? g.intervalSeconds * 1000 : typicalInterval(times);
    return {
      id: g.id, model: g.model, stationtype: g.stationtype, freq: g.freq,
      firstSeen: g.firstSeen, lastSeen: g.lastSeen, lastSeenText: formatWhen(g.lastSeen),
      secondsAgo: Math.round((now - g.lastSeen) / 1000),
      intervalSeconds: interval ? Math.round(interval / 1000) : null,
      posts24h: times.length,
      coverage24h: coverage(times, interval, Math.max(now - DAY, g.firstSeen), now),
      allowed: !allow?.length || allow.includes(g.id),
    };
  });
  const intervalOf = (gatewayId: string) => (gateways.find((g) => g.id === gatewayId)?.intervalSeconds ?? 0) * 1000 || undefined;
  const latest = new Map(store.latestByChannel().map((r) => [r.channel, r]));

  const channels = knownChannels(store, spans).map((channel) => {
    const span = spanAt(spans, channel, now);
    const last = latest.get(channel);
    const week = series(store, spans, { channel, from: now - 7 * DAY, to: now + 1 });
    const times = week.map((p) => p.receivedAt);
    const interval = last ? intervalOf(last.gateway) : undefined;
    const day = week.filter((p) => p.receivedAt >= now - DAY);
    const flagCounts = new Map<FlagKind, { count: number; lastAt: number }>();
    for (const p of day) for (const f of p.flags) flagCounts.set(f, { count: (flagCounts.get(f)?.count ?? 0) + 1, lastAt: p.receivedAt });
    return {
      channel,
      zone: span?.zone ?? null,
      zoneName: span?.zone ? content.yard.zones.find((z) => z.id === span.zone)?.name ?? span.zone : null,
      probe: span ? { since: span.from, sinceText: formatWhen(span.from), depthIn: span.depthIn ?? null, note: span.note ?? null } : null,
      last: last ? {
        t: last.receivedAt, when: formatWhen(last.receivedAt), secondsAgo: Math.round((now - last.receivedAt) / 1000),
        m: last.m, ad: last.ad, battery: last.battery, flags: week.find((p) => p.id === last.id)?.flags ?? [],
      } : null,
      readings24h: day.length,
      coverage24h: last ? coverage(times, interval, Math.max(now - DAY, week[0]?.receivedAt ?? now), now) : null,
      days: dailyCoverage(times, interval, addDaysKey(dateKey(now), -6), dateKey(now), now),
      spark: aggregate(day, "1h").map((b) => ({ t: b.t, m: b.mean })),
      flags: [...flagCounts].map(([kind, v]) => ({ kind, text: FLAG_TEXT[kind], count: v.count, lastAt: v.lastAt, when: formatWhen(v.lastAt) })),
    };
  });

  return {
    now,
    gateways,
    channels,
    posts24h: store.rawCounts(now - DAY),
    allowList: allow ?? null,
  };
}

export function rawPosts(store: SensorStore, limit: number) {
  return store.latestRaw(limit).map((r) => ({ ...r, when: formatWhen(r.receivedAt), body: maskPasskey(r.body) }));
}

// ---- CSV ------------------------------------------------------------------------------

const stampFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
/** "2026-12-14 10:30:00", Fresno time: spreadsheets read this as a date. */
export const fresnoStamp = (ms: number) => stampFmt.format(new Date(ms));
const utcStamp = (ms: number | null) => (ms === null ? "" : new Date(ms).toISOString().replace("T", " ").slice(0, 19));
const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function toCsv(points: SeriesPoint[], every: Every): string {
  if (every === "raw") {
    const head = "time_fresno,time_utc,gateway_time_utc,channel,zone,moisture_pct,soil_ad,battery_v,flags";
    return [head, ...points.map((p) => [fresnoStamp(p.receivedAt), utcStamp(p.receivedAt), utcStamp(p.gatewayAt), p.channel, p.zone, p.m, p.ad, p.battery, p.flags.join(" ")].map(cell).join(","))].join("\n") + "\n";
  }
  // One row per probe per period: averaging two different probes together would hide problems.
  const head = "time_fresno,time_utc,channel,zone,readings,mean_pct,min_pct,max_pct,battery_v,flags";
  const rows: string[] = [];
  for (const channel of [...new Set(points.map((p) => p.channel))].sort((x, y) => x - y)) {
    const mine = points.filter((p) => p.channel === channel);
    for (const b of aggregate(mine, every)) {
      const zone = mine.find((p) => p.receivedAt >= b.t)?.zone ?? null;
      rows.push([fresnoStamp(b.t), utcStamp(b.t), channel, zone, b.count, b.mean, b.min, b.max, b.battery, b.flags.join(" ")].map(cell).join(","));
    }
  }
  return [head, ...rows].join("\n") + "\n";
}
