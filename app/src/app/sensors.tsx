// Sensors: the gateway, every probe's latest reading and battery, how much of
// the expected data arrived, data-quality warnings, and spreadsheet downloads.

import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Sparkline } from "@/components/charts";
import { Banner, Button, Card, Muted, Pill, ProgressBar, SectionTitle } from "@/components/ui";
import { csvUrl, getJSON } from "@/lib/api";
import { colors, radius, space } from "@/lib/theme";
import type { RawPost, SensorChannel, SensorGateway, SensorsOverview } from "@/lib/types";
import { useYard } from "@/lib/yard";

const POLL_MS = 10_000;
const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];

const ago = (s: number) => (s < 90 ? `${s} s ago` : s < 90 * 60 ? `${Math.round(s / 60)} min ago` : s < 36 * 3600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`);
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const coverageColor = (v: number | null) => (v === null ? colors.line : v >= 0.9 ? colors.brand : v >= 0.6 ? colors.gold : colors.danger);

export default function SensorsScreen() {
  const { server, state } = useYard();
  const [data, setData] = useState<SensorsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await getJSON<SensorsOverview>(server, "/api/sensors")); setError(null); } catch (e) { setError((e as Error).message); }
  }, [server]);

  useEffect(() => {
    void load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {error && <Banner text={`Couldn't load the sensors: ${error}`} />}
      {!data ? <Muted>Loading…</Muted> : (
        <>
          <SectionTitle>Gateway</SectionTitle>
          {data.gateways.length === 0 ? <SetupCard server={server} /> : data.gateways.map((g) => <GatewayCard key={g.id} g={g} />)}
          <Muted style={{ marginTop: 6 }}>
            Last 24 h: {data.posts24h.ok} posts saved · {data.posts24h.duplicate} repeats skipped · {data.posts24h.rejected} turned away · {data.posts24h.error} unreadable
          </Muted>

          <SectionTitle>Probes</SectionTitle>
          <View style={{ gap: space.md }}>
            {data.channels.length === 0 && <Muted>No probes yet. Add them to content/sensors.yaml.</Muted>}
            {data.channels.map((c) => {
              const zone = state?.zones.find((z) => z.id === c.zone);
              return <ProbeCard key={c.channel} c={c} full={zone?.full} refill={zone?.refill} />;
            })}
          </View>

          <SectionTitle>Download the data</SectionTitle>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.body}>A spreadsheet of the last 30 days for every probe, with Fresno times, the zone each reading belongs to, and any warnings.</Text>
            <Button variant="secondary" icon="download-outline" label="Every reading (CSV)" onPress={() => void Linking.openURL(csvUrl(server, `every=raw&from=${Date.now() - 30 * 86400_000}`))} />
            <Button variant="secondary" icon="download-outline" label="Hourly averages (CSV)" onPress={() => void Linking.openURL(csvUrl(server, `every=1h&from=${Date.now() - 30 * 86400_000}`))} />
            <Button variant="secondary" icon="download-outline" label="Daily averages (CSV)" onPress={() => void Linking.openURL(csvUrl(server, `every=1d&from=${Date.now() - 30 * 86400_000}`))} />
          </Card>

          <RawPosts server={server} />
        </>
      )}
    </ScrollView>
  );
}

function SetupCard({ server }: { server: string }) {
  const host = server.replace(/^https?:\/\//, "").split(/[:/]/)[0];
  const port = /:(\d+)/.exec(server.replace(/^https?:\/\//, ""))?.[1] ?? "80";
  return (
    <Card style={{ gap: 6 }}>
      <Text style={styles.cardTitle}>No gateway has posted yet</Text>
      <Text style={styles.body}>In the Ecowitt app (or the gateway's web page): Weather Services → Customized → enable, protocol Ecowitt, then:</Text>
      <Text style={styles.mono}>Server: {host}{"\n"}Port: {port}{"\n"}Path: /e/&lt;gateway token&gt;{"\n"}Upload interval: 60 seconds</Text>
      <Muted>No hardware yet? Run "npm run fake-gateway" on the laptop to send pretend readings.</Muted>
    </Card>
  );
}

function GatewayCard({ g }: { g: SensorGateway }) {
  const online = g.secondsAgo < 5 * 60;
  return (
    <Card style={{ gap: 8 }}>
      <View style={styles.row}>
        <Ionicons name={online ? "radio" : "radio-outline"} size={20} color={online ? colors.brand : colors.muted} />
        <Text style={[styles.cardTitle, { flex: 1 }]}>{g.model ?? "Ecowitt gateway"} · {g.id}</Text>
        <Pill label={online ? "Online" : "Quiet"} color={online ? colors.brand : colors.warn} soft={online ? colors.brandSoft : colors.warnSoft} />
      </View>
      <Text style={styles.body}>Last post {ago(g.secondsAgo)} ({g.lastSeenText}){g.intervalSeconds ? ` · posts every ~${g.intervalSeconds} s` : ""}</Text>
      <Muted>Firmware {g.stationtype ?? "?"} · radio {g.freq ?? "?"} · {g.posts24h} posts in the last 24 h</Muted>
      <Coverage value={g.coverage24h} label="Posts received, last 24 h" />
      {!g.allowed && <Banner tone="warn" text={`Gateway ${g.id} isn't in yard.yaml's allow list, so its posts are turned away.`} />}
    </Card>
  );
}

function ProbeCard({ c, full, refill }: { c: SensorChannel; full?: number; refill?: number }) {
  const batt = c.last?.battery ?? null;
  const lowBatt = batt !== null && batt < 1.25;
  return (
    <Card style={{ gap: 8 }}>
      <View style={styles.row}>
        <View style={styles.chBadge}><Text style={styles.chText}>CH {c.channel}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>{c.zoneName ?? "Not in a zone"}</Text>
          <Muted>{c.probe ? `Since ${c.probe.sinceText}${c.probe.depthIn ? ` · ${c.probe.depthIn} in deep` : ""}` : "Not in sensors.yaml"}</Muted>
        </View>
        <Text style={styles.big}>{c.last ? `${c.last.m}%` : "—"}</Text>
      </View>
      {c.probe?.note ? <Text style={styles.note}>{c.probe.note}</Text> : null}

      {!c.last ? <Muted>No readings yet: it shows up here after its first post.</Muted> : (
        <>
          <Sparkline values={c.spark.map((p) => p.m)} full={full ?? 0} refill={refill ?? 0} status={c.last.flags.length ? "unknown" : "ok"} width={300} height={44} />
          <View style={styles.facts}>
            <Fact icon="time-outline" text={ago(c.last.secondsAgo)} />
            <Fact icon={lowBatt ? "battery-dead" : "battery-half"} color={lowBatt ? colors.danger : colors.muted} text={batt === null ? "battery ?" : `${batt.toFixed(2)} V`} />
            <Fact icon="pulse-outline" text={`raw ${c.last.ad ?? "?"}`} />
            <Fact icon="layers-outline" text={`${c.readings24h} readings / 24 h`} />
          </View>
          <Coverage value={c.coverage24h} label="Readings received, last 24 h" />
          <View style={styles.week}>
            {c.days.map((d) => (
              <View key={d.date} style={styles.dayCol}>
                <View style={[styles.dayBox, { backgroundColor: coverageColor(d.coverage) }]} />
                <Text style={styles.dayLabel}>{WEEKDAY[new Date(`${d.date}T12:00:00Z`).getUTCDay()]}</Text>
              </View>
            ))}
            <Muted style={{ marginLeft: 6, alignSelf: "center" }}>last 7 days</Muted>
          </View>
        </>
      )}
      {c.flags.map((f) => (
        <View key={f.kind} style={styles.flag}>
          <Ionicons name="warning" size={14} color={colors.warn} />
          <Text style={styles.flagText}>{f.text} ({f.kind === "lowbatt" || f.kind === "clock" ? "" : `${f.count}×, `}last {f.when})</Text>
        </View>
      ))}
    </Card>
  );
}

function Coverage({ value, label }: { value: number | null; label: string }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.row}>
        <Text style={[styles.small, { flex: 1 }]}>{label}</Text>
        <Text style={[styles.small, { fontWeight: "800", color: coverageColor(value) }]}>{pct(value)}</Text>
      </View>
      <ProgressBar value={value ?? 0} color={coverageColor(value)} height={8} />
    </View>
  );
}

function Fact({ icon, text, color = colors.muted }: { icon: React.ComponentProps<typeof Ionicons>["name"]; text: string; color?: string }) {
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={14} color={color} />
      <Text style={[styles.small, { color }]}>{text}</Text>
    </View>
  );
}

const STATUS_COLOR: Record<RawPost["status"], [string, string]> = {
  ok: [colors.brand, colors.brandSoft],
  duplicate: [colors.muted, colors.line],
  received: [colors.muted, colors.line],
  rejected: [colors.danger, colors.dangerSoft],
  error: [colors.warn, colors.warnSoft],
};

function RawPosts({ server }: { server: string }) {
  const [open, setOpen] = useState(false);
  const [posts, setPosts] = useState<RawPost[] | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    getJSON<{ posts: RawPost[] }>(server, "/api/sensors/raw?limit=20").then((r) => setPosts(r.posts)).catch(() => setPosts([]));
  }, [open, server]);
  return (
    <>
      <Pressable onPress={() => setOpen(!open)} style={[styles.row, { marginTop: space.xl }]} accessibilityRole="button">
        <Text style={[styles.cardTitle, { flex: 1 }]}>Latest posts, exactly as received</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
      </Pressable>
      {open && (
        <Card style={{ gap: 8, marginTop: space.sm }}>
          {!posts ? <Muted>Loading…</Muted> : posts.length === 0 ? <Muted>Nothing yet.</Muted> : posts.map((p) => (
            <Pressable key={p.id} onPress={() => setShown(shown === p.id ? null : p.id)} style={{ gap: 4 }}>
              <View style={styles.row}>
                <Pill label={p.status} color={STATUS_COLOR[p.status][0]} soft={STATUS_COLOR[p.status][1]} />
                <Text style={[styles.small, { flex: 1 }]}>#{p.id} · {p.when}{p.gateway ? ` · ${p.gateway}` : ""}</Text>
              </View>
              {p.reason ? <Muted>{p.reason}</Muted> : null}
              {shown === p.id && p.body ? <Text style={styles.mono}>{p.body.replaceAll("&", "\n")}</Text> : null}
            </Pressable>
          ))}
          <Muted>Tap a post to see its fields. The PASSKEY is hidden.</Muted>
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "800", color: colors.ink },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  small: { fontSize: 12, color: colors.muted },
  note: { fontSize: 13, color: colors.ink, fontStyle: "italic" },
  big: { fontSize: 26, fontWeight: "900", color: colors.brandDark },
  mono: { fontFamily: "monospace", fontSize: 12, color: colors.ink, backgroundColor: colors.bg, borderRadius: radius.sm, padding: space.sm },
  chBadge: { backgroundColor: colors.brandSoft, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 6 },
  chText: { fontSize: 12, fontWeight: "900", color: colors.brandDark },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  fact: { flexDirection: "row", alignItems: "center", gap: 4 },
  week: { flexDirection: "row", gap: 4 },
  dayCol: { alignItems: "center", gap: 2 },
  dayBox: { width: 18, height: 18, borderRadius: 4 },
  dayLabel: { fontSize: 10, color: colors.muted },
  flag: { flexDirection: "row", gap: 6, alignItems: "center", backgroundColor: colors.warnSoft, borderRadius: radius.sm, padding: 6 },
  flagText: { flex: 1, fontSize: 12, color: colors.warn },
});
