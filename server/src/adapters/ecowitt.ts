// Reads what an Ecowitt gateway (GW1100 / GW2000) posts with its "Customized"
// upload set to the Ecowitt protocol. Each WH51 shows up as soilmoistureN
// (percent) and soilbattN (volts), where N is the channel, 1 to 16.

export interface GatewayPost {
  stationtype?: string;
  model?: string;
  channels: Map<number, { m: number; battery?: number }>;
}

export function parseEcowitt(form: Record<string, string>): GatewayPost {
  const channels = new Map<number, { m: number; battery?: number }>();
  for (const [k, v] of Object.entries(form)) {
    const match = /^soilmoisture(\d{1,2})$/.exec(k);
    if (!match) continue;
    const ch = +match[1];
    const m = Number(v);
    if (!Number.isFinite(m) || ch < 1 || ch > 16) continue;
    const batt = Number(form[`soilbatt${ch}`]);
    channels.set(ch, { m: Math.max(0, Math.min(100, m)), battery: Number.isFinite(batt) ? batt : undefined });
  }
  return { stationtype: form.stationtype, model: form.model, channels };
}
