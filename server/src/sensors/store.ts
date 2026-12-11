// Where sensor data is kept: one SQLite file (Node's built-in node:sqlite, so
// no database server to run). On the laptop it's server/data/mpga.db; on the
// hosted server, /data/mpga.db on a disk that survives restarts.
//
//   raw_posts     every request to the gateway endpoint, exactly as received.
//                 The archive: rows are never edited except for their status.
//   readings      one row per probe per post, parsed from raw_posts.
//                 `npm run rebuild` re-creates this table from raw_posts.
//   gateways      each gateway seen: model, firmware, radio band, first/last post.
//   calibrations  a zone's "full" level, set from the app.
//   commands      every command a person approved, with what happened to it
//                 (the record of what MPGA asked the sprinklers to do).
//   rule_checks   each weekly read of the city's watering pages: what was read.
//   rule_changes  each difference between a city page and MPGA's rules, and
//                 what a person decided about it.

import { DatabaseSync } from "node:sqlite";
import type { Command } from "../core/types.js";
import type { PageCheck, RuleChange } from "../rules/watch.js";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.MPGA_DATA ?? path.resolve(here, "../../data");
export const DB_FILE = path.join(DATA_DIR, "mpga.db");

export type RawStatus = "received" | "ok" | "duplicate" | "rejected" | "error";

export interface RawPost {
  id: number;
  receivedAt: number;
  gateway: string | null;
  dateutc: string | null;
  status: RawStatus;
  reason: string | null;
  body: string;
}

export interface StoredReading {
  id: number;
  rawId: number;
  gateway: string;
  receivedAt: number;
  gatewayAt: number | null;
  channel: number;
  m: number;
  ad: number | null;
  battery: number | null;
}

export interface GatewayRow {
  id: string;
  model: string | null;
  stationtype: string | null;
  freq: string | null;
  intervalSeconds: number | null;
  firstSeen: number;
  lastSeen: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS raw_posts (
  id          INTEGER PRIMARY KEY,
  received_at INTEGER NOT NULL,
  gateway     TEXT,
  dateutc     TEXT,
  status      TEXT NOT NULL,
  reason      TEXT,
  body        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS raw_by_gateway ON raw_posts (gateway, received_at);
CREATE INDEX IF NOT EXISTS raw_by_dateutc ON raw_posts (gateway, dateutc);

CREATE TABLE IF NOT EXISTS readings (
  id          INTEGER PRIMARY KEY,
  raw_id      INTEGER NOT NULL REFERENCES raw_posts (id),
  gateway     TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  gateway_at  INTEGER,
  channel     INTEGER NOT NULL,
  moisture    REAL NOT NULL,
  ad          REAL,
  battery     REAL
);
CREATE INDEX IF NOT EXISTS readings_by_channel ON readings (channel, received_at);

CREATE TABLE IF NOT EXISTS gateways (
  id               TEXT PRIMARY KEY,
  model            TEXT,
  stationtype      TEXT,
  freq             TEXT,
  interval_seconds INTEGER,
  first_seen       INTEGER NOT NULL,
  last_seen        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id          TEXT PRIMARY KEY,
  approved_at INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  status      TEXT NOT NULL,
  json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calibrations (
  zone    TEXT PRIMARY KEY,
  full    REAL NOT NULL,
  set_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_checks (
  id          INTEGER PRIMARY KEY,
  url         TEXT NOT NULL,
  checked_at  INTEGER NOT NULL,
  status      TEXT NOT NULL,
  hash        TEXT,
  json        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rule_checks_url ON rule_checks (url, checked_at);

CREATE TABLE IF NOT EXISTS rule_changes (
  id          INTEGER PRIMARY KEY,
  signature   TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  json        TEXT NOT NULL
);
`;

type Row = Record<string, any>;

const toRaw = (r: Row): RawPost => ({ id: r.id, receivedAt: r.received_at, gateway: r.gateway, dateutc: r.dateutc, status: r.status, reason: r.reason, body: r.body });
const toReading = (r: Row): StoredReading => ({
  id: r.id, rawId: r.raw_id, gateway: r.gateway, receivedAt: r.received_at, gatewayAt: r.gateway_at,
  channel: r.channel, m: r.moisture, ad: r.ad, battery: r.battery,
});
const toGateway = (r: Row): GatewayRow => ({
  id: r.id, model: r.model, stationtype: r.stationtype, freq: r.freq, intervalSeconds: r.interval_seconds,
  firstSeen: r.first_seen, lastSeen: r.last_seen,
});

export class SensorStore {
  readonly db: DatabaseSync;

  /** Pass ":memory:" for a throwaway store (tests). */
  constructor(readonly file = DB_FILE) {
    if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(SCHEMA);
  }

  close() { this.db.close(); }

  /** Run fn inside one transaction: all of it is saved, or none of it. */
  transaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    this.db.exec("BEGIN");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  // ---- raw posts ----------------------------------------------------------------------

  addRaw(p: { receivedAt: number; body: string; status: RawStatus; reason?: string; gateway?: string; dateutc?: string }): number {
    const r = this.db.prepare("INSERT INTO raw_posts (received_at, gateway, dateutc, status, reason, body) VALUES (?, ?, ?, ?, ?, ?)")
      .run(p.receivedAt, p.gateway ?? null, p.dateutc ?? null, p.status, p.reason ?? null, p.body);
    return Number(r.lastInsertRowid);
  }

  setRaw(id: number, p: { status: RawStatus; reason?: string | null; gateway?: string | null; dateutc?: string | null }) {
    this.db.prepare("UPDATE raw_posts SET status = ?, reason = ?, gateway = COALESCE(?, gateway), dateutc = COALESCE(?, dateutc) WHERE id = ?")
      .run(p.status, p.reason ?? null, p.gateway ?? null, p.dateutc ?? null, id);
  }

  /** Why this post repeats an earlier one, or undefined if it's new. */
  duplicateOf(rawId: number, gateway: string, dateutc: string | undefined, receivedAt: number, minGapMs = 10_000): string | undefined {
    if (dateutc && dateutc !== "now") {
      const same = this.db.prepare("SELECT id FROM raw_posts WHERE gateway = ? AND dateutc = ? AND status = 'ok' AND id < ? LIMIT 1").get(gateway, dateutc, rawId) as Row | undefined;
      if (same) return `same gateway time as post ${same.id}`;
    }
    const close = this.db.prepare("SELECT id, received_at FROM raw_posts WHERE gateway = ? AND status = 'ok' AND id < ? AND received_at > ? ORDER BY id DESC LIMIT 1")
      .get(gateway, rawId, receivedAt - minGapMs) as Row | undefined;
    if (close) return `only ${Math.round((receivedAt - close.received_at) / 1000)} s after post ${close.id}`;
    return undefined;
  }

  latestRaw(limit = 50): RawPost[] {
    return (this.db.prepare("SELECT * FROM raw_posts ORDER BY id DESC LIMIT ?").all(limit) as Row[]).map(toRaw);
  }

  allRaw(): RawPost[] {
    return (this.db.prepare("SELECT * FROM raw_posts ORDER BY id").all() as Row[]).map(toRaw);
  }

  rawCounts(since = 0): Record<RawStatus, number> {
    const out: Record<RawStatus, number> = { received: 0, ok: 0, duplicate: 0, rejected: 0, error: 0 };
    for (const r of this.db.prepare("SELECT status, COUNT(*) AS n FROM raw_posts WHERE received_at >= ? GROUP BY status").all(since) as Row[]) out[r.status as RawStatus] = r.n;
    return out;
  }

  /** When this gateway's accepted posts arrived, oldest first. */
  postTimes(gateway: string, from: number, to = Infinity): number[] {
    return (this.db.prepare("SELECT received_at FROM raw_posts WHERE gateway = ? AND status = 'ok' AND received_at >= ? AND received_at <= ? ORDER BY received_at")
      .all(gateway, from, Number.isFinite(to) ? to : Number.MAX_SAFE_INTEGER) as Row[]).map((r) => r.received_at);
  }

  /** Rejected requests (wrong token, not a gateway) have no use after a while: keep the newest few. */
  pruneRejected(keep = 1000) {
    this.db.prepare("DELETE FROM raw_posts WHERE status = 'rejected' AND id NOT IN (SELECT id FROM raw_posts WHERE status = 'rejected' ORDER BY id DESC LIMIT ?)").run(keep);
  }

  // ---- readings -----------------------------------------------------------------------

  addReadings(rows: Omit<StoredReading, "id">[]) {
    const ins = this.db.prepare("INSERT INTO readings (raw_id, gateway, received_at, gateway_at, channel, moisture, ad, battery) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const r of rows) ins.run(r.rawId, r.gateway, r.receivedAt, r.gatewayAt, r.channel, r.m, r.ad, r.battery);
  }

  readings(q: { channel: number; from?: number; to?: number }): StoredReading[] {
    return (this.db.prepare("SELECT * FROM readings WHERE channel = ? AND received_at >= ? AND received_at < ? ORDER BY received_at, id")
      .all(q.channel, q.from ?? 0, q.to === undefined || !Number.isFinite(q.to) ? Number.MAX_SAFE_INTEGER : q.to) as Row[]).map(toReading);
  }

  /** The newest reading on each channel. */
  latestByChannel(): StoredReading[] {
    return (this.db.prepare(`SELECT r.* FROM readings r
      JOIN (SELECT channel, MAX(id) AS id FROM readings GROUP BY channel) last ON last.id = r.id ORDER BY r.channel`).all() as Row[]).map(toReading);
  }

  clearReadings() { this.db.exec("DELETE FROM readings; DELETE FROM gateways;"); }

  // ---- gateways -----------------------------------------------------------------------

  sawGateway(g: { id: string; model?: string; stationtype?: string; freq?: string; intervalSeconds?: number; at: number }) {
    this.db.prepare(`INSERT INTO gateways (id, model, stationtype, freq, interval_seconds, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET model = COALESCE(excluded.model, model), stationtype = COALESCE(excluded.stationtype, stationtype),
        freq = COALESCE(excluded.freq, freq), interval_seconds = COALESCE(excluded.interval_seconds, interval_seconds),
        first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen)`)
      .run(g.id, g.model ?? null, g.stationtype ?? null, g.freq ?? null, g.intervalSeconds ?? null, g.at, g.at);
  }

  gateways(): GatewayRow[] {
    return (this.db.prepare("SELECT * FROM gateways ORDER BY last_seen DESC").all() as Row[]).map(toGateway);
  }

  // ---- commands -----------------------------------------------------------------------

  saveCommand(c: Command) {
    this.db.prepare(`INSERT INTO commands (id, approved_at, kind, status, json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET status = excluded.status, json = excluded.json`).run(c.id, c.approvedAt, c.spec.kind, c.status, JSON.stringify(c));
  }

  savedCommands(limit = 100): Command[] {
    return (this.db.prepare("SELECT json FROM commands ORDER BY approved_at DESC, id DESC LIMIT ?").all(limit) as Row[]).map((r) => JSON.parse(r.json));
  }

  // ---- calibrations -------------------------------------------------------------------

  setCalibration(zone: string, full: number, at: number) {
    this.db.prepare("INSERT INTO calibrations (zone, full, set_at) VALUES (?, ?, ?) ON CONFLICT (zone) DO UPDATE SET full = excluded.full, set_at = excluded.set_at").run(zone, full, at);
  }

  calibrations(): Map<string, number> {
    return new Map((this.db.prepare("SELECT zone, full FROM calibrations").all() as Row[]).map((r) => [r.zone, r.full]));
  }

  // ---- city rule checks ---------------------------------------------------------------

  addRuleCheck(c: Omit<PageCheck, "id">): PageCheck {
    const r = this.db.prepare("INSERT INTO rule_checks (url, checked_at, status, hash, json) VALUES (?, ?, ?, ?, ?)")
      .run(c.url, c.checkedAt, c.status, c.hash ?? null, JSON.stringify(c));
    return { ...c, id: Number(r.lastInsertRowid) };
  }

  /** Newest first. */
  ruleChecks(url?: string, limit = 20): PageCheck[] {
    const rows = (url
      ? this.db.prepare("SELECT id, json FROM rule_checks WHERE url = ? ORDER BY checked_at DESC, id DESC LIMIT ?").all(url, limit)
      : this.db.prepare("SELECT id, json FROM rule_checks ORDER BY checked_at DESC, id DESC LIMIT ?").all(limit)) as Row[];
    return rows.map((r) => ({ ...JSON.parse(r.json), id: r.id }));
  }

  /** The change with this signature, whatever its status. */
  ruleChangeBySignature(signature: string): RuleChange | undefined {
    const r = this.db.prepare("SELECT id, json FROM rule_changes WHERE signature = ?").get(signature) as Row | undefined;
    return r ? { ...JSON.parse(r.json), id: r.id } : undefined;
  }

  addRuleChange(c: Omit<RuleChange, "id">): RuleChange {
    const r = this.db.prepare("INSERT INTO rule_changes (signature, status, created_at, json) VALUES (?, ?, ?, ?)")
      .run(c.signature, c.status, c.createdAt, JSON.stringify(c));
    return { ...c, id: Number(r.lastInsertRowid) };
  }

  saveRuleChange(c: RuleChange) {
    const { id, ...rest } = c;
    this.db.prepare("UPDATE rule_changes SET status = ?, json = ? WHERE id = ?").run(c.status, JSON.stringify(rest), id);
  }

  /** Oldest first, so approved changes apply in the order they were made. */
  ruleChanges(): RuleChange[] {
    return (this.db.prepare("SELECT id, json FROM rule_changes ORDER BY id").all() as Row[]).map((r) => ({ ...JSON.parse(r.json), id: r.id }));
  }
}
