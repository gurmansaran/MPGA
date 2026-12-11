// One zone up close: two weeks of moisture, its runs, its problems, and the
// buttons for a test run and for setting "full" on a real sensor.

import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { ChartLegend, MoistureRing, ZoneChart } from "@/components/charts";
import { Banner, Button, Card, Muted, Pill, SectionTitle } from "@/components/ui";
import { FindingCard } from "@/components/yard";
import { getJSON } from "@/lib/api";
import { colors, space, statusInfo } from "@/lib/theme";
import type { History } from "@/lib/types";
import { useYard } from "@/lib/yard";

export default function ZoneScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, server, act, celebrate } = useYard();
  const [history, setHistory] = useState<History | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const zone = state?.zones.find((z) => z.id === id);

  const load = useCallback(async () => {
    try { setHistory(await getJSON<History>(server, `/api/zones/${id}/history?days=14`)); } catch { /* the banner on Yard shows connection problems */ }
  }, [server, id]);
  useEffect(() => { void load(); }, [load, state?.now]);

  if (!zone) return <View style={styles.page}><Muted>Loading…</Muted></View>;
  const s = statusInfo[zone.status];
  const findings = state!.insights.filter((i) => i.zoneId === zone.id);

  const doIt = async (key: string, path: string, done: string) => {
    setBusy(key);
    setMessage(null);
    try { await act(path); setMessage(done); await load(); } catch (e) { setMessage((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: zone.name }} />
      <Card style={styles.hero}>
        <MoistureRing moisture={zone.moisture} full={zone.full} status={zone.status} size={96} />
        <View style={{ flex: 1, gap: 6 }}>
          <Pill label={s.label} color={s.color} soft={s.soft} />
          <Text style={styles.heroText}>
            {zone.status === "thirsty" ? `Below its refill line (${zone.refill}%). It needs water.`
              : zone.status === "soggy" ? `Well above full (${zone.full}%). Roots can rot and water is running off.`
              : zone.status === "wet" ? `At its full line (${zone.full}%). Watering now would waste water.`
              : zone.status === "ok" ? `Between refill (${zone.refill}%) and full (${zone.full}%). Just right.`
              : "No reading yet."}
          </Text>
          {zone.source === "live" ? <Pill label={`LIVE · sensor channel ${zone.channel}`} icon="radio" color={colors.danger} soft={colors.dangerSoft} /> : <Muted>Simulated until a real sensor is on channel {zone.channel ?? "—"}</Muted>}
        </View>
      </Card>

      <SectionTitle>Last two weeks</SectionTitle>
      <Card>
        {history ? <ZoneChart history={history} status={zone.status} /> : <Muted>Loading the chart…</Muted>}
        <ChartLegend />
      </Card>

      {findings.length > 0 && (
        <>
          <SectionTitle>Problems here</SectionTitle>
          <View style={{ gap: space.md }}>{findings.map((f) => <FindingCard key={f.key} insight={f} />)}</View>
        </>
      )}

      <SectionTitle>Try it</SectionTitle>
      <Card style={{ gap: space.md }}>
        <Text style={styles.body}>A test run waters this zone now for {zone.minutes} minutes. Test runs don't count against Fresno's schedule here; real ones should follow it.</Text>
        <Button label={`Test run (${zone.minutes} min)`} icon="water" variant="secondary" busy={busy === "run"}
          onPress={() => doIt("run", `/api/zones/${zone.id}/test-run`, "Running. Watch the chart over the next hour.")} />
        {zone.source === "live" && (
          <>
            <Text style={styles.body}>Every soil reads differently. Water this spot deeply, wait about an hour, then tap below so MPGA learns what "full" means here.</Text>
            <Button label={`This is full (now ${zone.moisture ?? "–"}%)`} icon="flag" variant="secondary" busy={busy === "cal"}
              onPress={async () => { await doIt("cal", `/api/zones/${zone.id}/calibrate`, "Saved. Full and refill lines moved."); celebrate("Calibrated!"); }} />
          </>
        )}
        {message && <Banner text={message} tone="info" />}
      </Card>

      <SectionTitle>Details</SectionTitle>
      <Card style={{ gap: 6 }}>
        <Detail label="Plant" value={zone.plant} />
        <Detail label="Soil" value={zone.soil} />
        <Detail label="Sprinklers" value={`${zone.sprinkler}, ${zone.flowGpm} gal/min`} />
        <Detail label="Full / refill" value={`${zone.full}% / ${zone.refill}%${zone.calibrated ? " (calibrated)" : ""}`} />
        <Detail label="Sensor battery" value={zone.battery !== null ? `${zone.battery.toFixed(2)} V` : "—"} />
        <Detail label="Next run" value={zone.nextRun ? `${zone.nextRun.when}, ${zone.nextRun.minutes} min${zone.nextRun.skipped ? " (skipped)" : ""}` : "None scheduled"} />
      </Card>

      {history && history.runs.length > 0 && (
        <>
          <SectionTitle>Recent runs</SectionTitle>
          <Card style={{ gap: 6 }}>
            {[...history.runs].reverse().slice(0, 6).map((r) => (
              <Detail key={r.id} label={r.when} value={`${r.minutes} min · ${r.gallons} gal${r.source === "manual" ? " · test" : ""}`} />
            ))}
            {history.skipped.slice(-3).map((r) => <Detail key={r.id} label={r.when} value={`skipped · saved ${r.gallons} gal`} />)}
          </Card>
        </>
      )}
    </ScrollView>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  hero: { flexDirection: "row", gap: space.lg, alignItems: "center" },
  heroText: { fontSize: 14, lineHeight: 20, color: colors.ink },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  detail: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  detailLabel: { fontSize: 13, color: colors.muted },
  detailValue: { fontSize: 13, color: colors.ink, fontWeight: "600", flexShrink: 1, textAlign: "right" },
});
