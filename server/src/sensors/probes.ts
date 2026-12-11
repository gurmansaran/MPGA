// Which zone a probe's reading belongs to, from the dated lines in
// content/sensors.yaml. Readings are stored by channel only; zones are looked
// up when the data is read, so fixing sensors.yaml fixes the history too.

import type { ProbeConfig } from "../content.js";

export interface ProbeSpan {
  channel: number;
  zone?: string;
  from: number;          // ms
  to: number;            // ms, Infinity while it's still there
  depthIn?: number;
  note?: string;
}

/** Each line lasts until its "until", or until the next line for the same channel. */
export function probeSpans(probes: ProbeConfig[]): ProbeSpan[] {
  const sorted = [...probes].sort((a, b) => a.channel - b.channel || a.since - b.since);
  return sorted.map((p, i) => {
    const next = sorted[i + 1]?.channel === p.channel ? sorted[i + 1].since : Infinity;
    return { channel: p.channel, zone: p.zone, from: p.since, to: Math.min(p.until ?? Infinity, next), depthIn: p.depth_in, note: p.note };
  });
}

/** The line that covered this channel at time t, if any. */
export const spanAt = (spans: ProbeSpan[], channel: number, t: number) =>
  spans.find((s) => s.channel === channel && s.from <= t && t < s.to);

/** Every stretch of time some probe sat in this zone. */
export const spansForZone = (spans: ProbeSpan[], zoneId: string) => spans.filter((s) => s.zone === zoneId);

/** The probe in this zone right now, if any. */
export const currentSpan = (spans: ProbeSpan[], zoneId: string, now: number) =>
  spans.find((s) => s.zone === zoneId && s.from <= now && now < s.to);
