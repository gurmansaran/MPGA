// Reads what an Ecowitt gateway (GW1100 / GW2000) posts with its "Customized"
// upload set to the Ecowitt protocol: a form with fields such as
//
//   PASSKEY=…&stationtype=GW1100A_V2.3.4&dateutc=2026-12-14+18:30:00&freq=915M&model=GW1100A
//   &soilmoisture1=38&soilad1=223&soilbatt1=1.5 …
//
// Each WH51 probe shows up as soilmoistureN (percent), soiladN (the probe's raw
// reading; Ecowitt doesn't document its units, so it's kept as-is) and
// soilbattN (volts), where N is its channel, 1 to 16. Everything else the
// gateway sends stays in the raw post the server archives.

export interface ChannelReading { channel: number; m: number; ad?: number; battery?: number }

export interface GatewayPost {
  passkey?: string;
  stationtype?: string;
  model?: string;
  freq?: string;
  dateutc?: string;          // as sent, e.g. "2026-12-14 18:30:00"
  gatewayTime?: number;      // the same, in ms; undefined when it says "now" or can't be read
  intervalSeconds?: number;  // the upload interval, when the gateway says it
  channels: Map<number, ChannelReading>;
  problems: string[];        // fields that were there but couldn't be read
}

/** "2026-12-14 18:30:00" (UTC) → ms. */
export function parseDateutc(s: string | undefined): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T+](\d{2}):(\d{2}):(\d{2})$/.exec((s ?? "").trim());
  if (!m) return undefined;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isFinite(t) ? t : undefined;
}

const num = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : Number(v));

export function parseEcowitt(form: Record<string, string>): GatewayPost {
  const channels = new Map<number, ChannelReading>();
  const problems: string[] = [];
  for (const [k, v] of Object.entries(form)) {
    const match = /^soilmoisture(\d{1,2})$/.exec(k);
    if (!match) continue;
    const ch = +match[1];
    if (ch < 1 || ch > 16) { problems.push(`${k}: channel ${ch} is outside 1 to 16`); continue; }
    const m = num(v);
    if (m === undefined || !Number.isFinite(m)) { problems.push(`${k}="${v}" isn't a number`); continue; }
    const ad = num(form[`soilad${ch}`]);
    const battery = num(form[`soilbatt${ch}`]);
    channels.set(ch, {
      channel: ch, m,
      ad: ad !== undefined && Number.isFinite(ad) ? ad : undefined,
      battery: battery !== undefined && Number.isFinite(battery) ? battery : undefined,
    });
  }
  const interval = num(form.interval);
  return {
    passkey: form.PASSKEY,
    stationtype: form.stationtype,
    model: form.model,
    freq: form.freq,
    dateutc: form.dateutc,
    gatewayTime: parseDateutc(form.dateutc),
    intervalSeconds: interval !== undefined && Number.isFinite(interval) && interval > 0 ? interval : undefined,
    channels,
    problems,
  };
}
