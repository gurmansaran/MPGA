// What happens to each post from the gateway, in order:
//
//   1. check the token in the path (constant-time, so it can't be guessed bit by bit)
//   2. save the body to raw_posts, untouched, before anything else can go wrong
//   3. parse it; check PASSKEY and dateutc are there, and the gateway is allowed
//   4. skip it if it repeats a post we already have
//   5. save one reading per probe
//
// The gateway only needs "200 OK". A post we can't read is kept with status
// "error" and still answered 200, so the gateway carries on; the Sensors screen
// shows what went wrong, and `npm run rebuild` can re-read it once the parser is fixed.

import { createHash, timingSafeEqual } from "node:crypto";
import { parseEcowitt, type GatewayPost } from "../adapters/ecowitt.js";
import type { RawStatus, SensorStore } from "./store.js";

export const MAX_BODY_BYTES = 32 * 1024;

export interface GatewayRules {
  token: string;        // the secret part of the path, /e/<token>
  allow?: string[];     // gateway ids allowed to post; any gateway if empty
}

export interface IngestResult {
  httpStatus: 200 | 400 | 403 | 413 | 415;
  outcome: RawStatus;
  reason?: string;
  rawId?: number;
  gateway?: string;
  post?: GatewayPost;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** A short, stable id for a gateway: the first 8 hex digits of a hash of its PASSKEY. The PASSKEY itself is never shown. */
export const gatewayId = (passkey: string) => sha256(passkey).toString("hex").slice(0, 8);

/** Compare secrets without leaking how many characters matched. */
export const sameSecret = (given: string, expected: string) => timingSafeEqual(sha256(given), sha256(expected));

/** Hide the PASSKEY in a raw body before showing it to anyone. */
export const maskPasskey = (body: string) => body.replace(/(^|&)PASSKEY=[^&]*/, "$1PASSKEY=•••");

export function receive(store: SensorStore, rules: GatewayRules, req: { token: string; body: string; contentType?: string; receivedAt: number }): IngestResult {
  if (!sameSecret(req.token, rules.token)) {
    const rawId = store.addRaw({ receivedAt: req.receivedAt, body: "", status: "rejected", reason: "wrong token in the path" });
    store.pruneRejected();
    return { httpStatus: 403, outcome: "rejected", reason: "wrong token", rawId };
  }
  if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) {
    const rawId = store.addRaw({ receivedAt: req.receivedAt, body: "", status: "rejected", reason: `body over ${MAX_BODY_BYTES / 1024} KB` });
    return { httpStatus: 413, outcome: "rejected", reason: "too large", rawId };
  }
  if (!/application\/x-www-form-urlencoded/i.test(req.contentType ?? "")) {
    const rawId = store.addRaw({ receivedAt: req.receivedAt, body: "", status: "rejected", reason: `not a form (content type "${(req.contentType ?? "none").slice(0, 80)}")` });
    return { httpStatus: 415, outcome: "rejected", reason: "expected a form", rawId };
  }
  const rawId = store.addRaw({ receivedAt: req.receivedAt, body: req.body, status: "received" });
  return processRaw(store, rules, rawId, req.body, req.receivedAt);
}

/** Steps 3 to 5, for a post already in raw_posts. Also used by `npm run rebuild`. */
export function processRaw(store: SensorStore, rules: GatewayRules, rawId: number, body: string, receivedAt: number): IngestResult {
  const done = (r: IngestResult): IngestResult => {
    store.setRaw(rawId, { status: r.outcome, reason: r.reason ?? null, gateway: r.gateway ?? null, dateutc: r.post?.dateutc ?? null });
    return { ...r, rawId };
  };
  try {
    const form = Object.fromEntries(new URLSearchParams(body));
    if (!form.PASSKEY) return done({ httpStatus: 400, outcome: "rejected", reason: "no PASSKEY: is the gateway set to the Ecowitt protocol?" });
    const gateway = gatewayId(form.PASSKEY);
    const post = parseEcowitt(form);
    if (!form.dateutc) return done({ httpStatus: 400, outcome: "rejected", reason: "no dateutc", gateway, post });
    if (rules.allow?.length && !rules.allow.includes(gateway)) {
      return done({ httpStatus: 403, outcome: "rejected", reason: `gateway ${gateway} isn't in yard.yaml's allow list`, gateway, post });
    }
    const dup = store.duplicateOf(rawId, gateway, post.dateutc, receivedAt);
    if (dup) return done({ httpStatus: 200, outcome: "duplicate", reason: dup, gateway, post });

    store.transaction(() => {
      store.sawGateway({ id: gateway, model: post.model, stationtype: post.stationtype, freq: post.freq, intervalSeconds: post.intervalSeconds, at: receivedAt });
      store.addReadings([...post.channels.values()].map((c) => ({
        rawId, gateway, receivedAt, gatewayAt: post.gatewayTime ?? null,
        channel: c.channel, m: c.m, ad: c.ad ?? null, battery: c.battery ?? null,
      })));
    });
    const reason = [
      post.channels.size ? undefined : "no soil probes in this post",
      ...post.problems,
    ].filter(Boolean).join("; ") || undefined;
    return done({ httpStatus: 200, outcome: "ok", reason, gateway, post });
  } catch (e) {
    return done({ httpStatus: 200, outcome: "error", reason: (e as Error).message });
  }
}

/** Re-read every archived post into the readings table (after the parser or the allow list changes). */
export function rebuild(store: SensorStore, rules: GatewayRules) {
  const counts: Record<RawStatus, number> = { received: 0, ok: 0, duplicate: 0, rejected: 0, error: 0 };
  store.transaction(() => {
    store.clearReadings();
    const raws = store.allRaw();
    // Forget earlier verdicts first, so duplicates are judged again in order.
    for (const raw of raws) if (raw.body) store.setRaw(raw.id, { status: "received" });
    for (const raw of raws) {
      if (!raw.body) { counts[raw.status]++; continue; }  // rejected before it was saved: nothing to re-read
      counts[processRaw(store, rules, raw.id, raw.body, raw.receivedAt).outcome]++;
    }
  });
  return counts;
}
