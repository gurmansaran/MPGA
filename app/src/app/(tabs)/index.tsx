// The Yard: the player's level, today's rule, MPGA's suggestions, every zone,
// and what MPGA has noticed.

import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Commands } from "@/components/Commands";
import { DemoControls } from "@/components/DemoControls";
import { Banner, Card, Muted, SectionTitle } from "@/components/ui";
import { FindingCard, PlayerCard, ProposalCard, ZoneCard } from "@/components/yard";
import { colors, radius, space } from "@/lib/theme";
import type { YardState } from "@/lib/types";
import { useYard } from "@/lib/yard";

export default function YardScreen() {
  const { state, error, refresh } = useYard();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={[styles.page, { paddingTop: insets.top + space.md }]}
      refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} />}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brand}>MPGA</Text>
          <Text style={styles.tagline}>Make Plants Great Again · {state?.yard.name ?? "connecting…"}</Text>
        </View>
        <Pressable onPress={() => router.push("/settings")} hitSlop={12} accessibilityLabel="Settings">
          <Ionicons name="settings-outline" size={24} color={colors.muted} />
        </Pressable>
      </View>

      {error && <Banner text={error} />}
      {!state ? <Muted>Loading the yard…</Muted> : <Yard state={state} />}
      <DemoControls />
    </ScrollView>
  );
}

function Yard({ state }: { state: YardState }) {
  const zoneName = (id?: string) => state.zones.find((z) => z.id === id)?.name;
  const rules = state.rules;
  const tone = rules.allowedNow ? colors.brand : rules.allowedToday ? colors.warn : colors.muted;
  return (
    <>
      <PlayerCard game={state.game} />

      <Pressable onPress={() => router.navigate("/rules")}>
        <Card style={[styles.rule, { borderColor: tone }]}>
          <Ionicons name={rules.allowedNow ? "water" : "ban"} size={26} color={tone} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.ruleHead, { color: tone }]}>{rules.headline}</Text>
            <Text style={styles.ruleSub}>{rules.allowedNow ? rules.detail : `Next allowed: ${rules.nextText ?? "—"}`}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Card>
      </Pressable>

      {(state.ruleWatch?.pending || state.ruleWatch?.problem) ? (
        <Pressable onPress={() => router.navigate("/rules")} accessibilityLabel="Review the city's rules">
          <Card style={styles.cityNote}>
            <Ionicons name={state.ruleWatch.pending ? "megaphone-outline" : "cloud-offline-outline"} size={20} color={colors.warn} />
            <Text style={styles.cityText}>
              {state.ruleWatch.pending
                ? `The city's watering page says something different from MPGA's rules (${state.ruleWatch.pending} to review).`
                : state.ruleWatch.problem}
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Card>
        </Pressable>
      ) : null}

      {state.proposals.length > 0 && (
        <>
          <SectionTitle>MPGA suggests</SectionTitle>
          <View style={styles.stack}>{state.proposals.map((p) => <ProposalCard key={p.id} p={p} />)}</View>
        </>
      )}

      <SectionTitle right={<Muted>{state.nowText}</Muted>}>Zones</SectionTitle>
      <View style={styles.grid}>{state.zones.map((z) => <ZoneCard key={z.id} zone={z} />)}</View>

      <SectionTitle>What MPGA noticed</SectionTitle>
      {state.insights.length === 0 ? (
        <Card><Muted>Nothing to fix. Nice work!</Muted></Card>
      ) : (
        <View style={styles.stack}>{state.insights.map((i) => <FindingCard key={i.key} insight={i} zoneName={zoneName(i.zoneId)} />)}</View>
      )}

      <SectionTitle>Weather</SectionTitle>
      <View style={styles.forecast}>
        {state.forecast.map((d) => (
          <View key={d.date} style={[styles.day, d.source === "demo" && { borderColor: colors.water, borderWidth: 2 }]}>
            <Text style={styles.dayLabel}>{d.label.split(",")[0]}</Text>
            <Ionicons name={d.rainIn >= 0.1 ? "rainy" : (d.rainChance ?? 0) >= 30 ? "cloudy" : "sunny"} size={22} color={d.rainIn >= 0.1 ? colors.water : colors.gold} />
            <Text style={styles.dayTemp}>{d.tMaxF !== undefined ? `${d.tMaxF}°` : "—"}</Text>
            <Text style={styles.dayRain}>{d.rainIn > 0 ? `${d.rainIn.toFixed(2)} in` : `${d.rainChance ?? 0}%`}</Text>
          </View>
        ))}
      </View>
      <Muted style={{ marginTop: 6 }}>
        {state.weather.source === "nws" ? "Forecast from the National Weather Service." : state.weather.source === "saved" ? "Saved forecast (offline)." : "Fresno averages (no forecast available)."}
      </Muted>

      <SectionTitle>Hardware</SectionTitle>
      <Card style={{ gap: 8 }}>
        <Line icon="timer-outline" text={`${state.controller.name}: ${state.controller.schedule}`} />
        <Line
          icon={state.gateway.connected ? "radio" : "radio-outline"}
          color={state.gateway.connected ? colors.brand : colors.muted}
          text={state.gateway.connected
            ? `Gateway online (${state.gateway.stationtype ?? "Ecowitt"}), last reading ${state.gateway.lastPostSecondsAgo}s ago`
            : state.gateway.lastPostSecondsAgo === null ? "No gateway yet: zones show simulated data" : `Gateway quiet for ${Math.round(state.gateway.lastPostSecondsAgo / 60)} min`}
        />
        {state.gateway.unmapped.length > 0 && <Line icon="help-circle-outline" color={colors.warn} text={`Sensor channel ${state.gateway.unmapped.join(", ")} isn't assigned to a zone in sensors.yaml`} />}
        <Line icon="sparkles-outline" color={state.ai.available ? colors.brand : colors.muted} text={state.ai.available ? "Claude is on" : "Claude is off (no API key on the server)"} />
        <View style={styles.divider} />
        <Commands commands={state.commands ?? []} />
        <Pressable onPress={() => router.push("/sensors")} accessibilityRole="button" style={styles.sensorsLink}>
          <Ionicons name="pulse" size={16} color={colors.brandDark} />
          <Text style={styles.sensorsLinkText}>Sensors: gateway, probes and data export</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.brandDark} />
        </Pressable>
      </Card>
    </>
  );
}

function Line({ icon, text, color = colors.muted }: { icon: React.ComponentProps<typeof Ionicons>["name"]; text: string; color?: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <Ionicons name={icon} size={16} color={color} />
      <Text style={{ flex: 1, fontSize: 13, color: colors.ink }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", marginBottom: space.lg },
  brand: { fontSize: 30, fontWeight: "900", color: colors.brandDark, letterSpacing: 1 },
  tagline: { fontSize: 13, color: colors.muted },
  rule: { flexDirection: "row", alignItems: "center", gap: space.md, marginTop: space.md, borderWidth: 2 },
  ruleHead: { fontSize: 16, fontWeight: "800" },
  ruleSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  cityNote: { flexDirection: "row", alignItems: "center", gap: space.md, marginTop: space.sm, backgroundColor: colors.warnSoft },
  cityText: { flex: 1, fontSize: 14, color: colors.ink, lineHeight: 20 },
  stack: { gap: space.md },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  forecast: { flexDirection: "row", gap: space.sm },
  day: { flex: 1, alignItems: "center", gap: 4, backgroundColor: colors.card, borderRadius: radius.sm, paddingVertical: space.sm, borderColor: "transparent", borderWidth: 2 },
  dayLabel: { fontSize: 12, fontWeight: "700", color: colors.muted },
  dayTemp: { fontSize: 14, fontWeight: "800", color: colors.ink },
  dayRain: { fontSize: 11, color: colors.water },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: 4 },
  sensorsLink: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
  sensorsLinkText: { flex: 1, fontSize: 13, fontWeight: "700", color: colors.brandDark },
});
